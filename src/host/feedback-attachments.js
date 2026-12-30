/**
 * 验收不通过 / 补充说明的反馈附件：校验、落盘、路径还原与元数据裁剪。
 *
 * 契约（与 Client 定稿）：
 *   input 附件元素 { name, mediaType, kind: 'image'|'file', size, dataBase64 }
 *   dataBase64 允许纯 base64 或 data URL（data:<mime>;base64,<data>）
 *   单文件 ≤ 25MB、单次 ≤ 8 个、总大小 ≤ 50MB
 *
 * 落盘位置：<dataDir>/feedback/<bugId>/<随机id>__<清洗后文件名>
 * 快照只保存 [{ id, name, mediaType, kind, size }]，绝不保存 base64 或绝对路径。
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { BugDoctorError } from './errors.js';
import { safeFileToken } from './util/ids.js';

export const FEEDBACK_ATTACHMENT_LIMITS = Object.freeze({
  maxCount: 8,
  maxFileBytes: 25 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
});

const MAX_FILE_NAME_LENGTH = 120;

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.avif',
  '.heic',
  '.heif',
  '.ico',
  '.tif',
  '.tiff',
]);

const MIME_BY_EXTENSION = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.ico': 'image/x-icon',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.log': 'text/plain',
  '.csv': 'text/csv',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
});

/** Human-readable byte size used by prompts, phases and error messages. */
export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return '未知大小';
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Strip directory components and characters that are unsafe in a filename (Windows + POSIX).
 * Prevents path traversal: only a single basename ever survives.
 */
export function sanitizeAttachmentName(raw, fallback = 'attachment') {
  let name = String(raw ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .pop();
  name = String(name ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!name || name === '.' || name === '..') name = fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name)) name = `_${name}`;
  if (name.length > MAX_FILE_NAME_LENGTH) {
    const ext = path.extname(name).slice(0, 20);
    name = `${name.slice(0, MAX_FILE_NAME_LENGTH - ext.length)}${ext}`;
  }
  return name;
}

function normalizeMediaType(value) {
  if (typeof value !== 'string') return null;
  const mediaType = value.split(';')[0].trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(mediaType) ? mediaType : null;
}

function parseBase64Payload(raw, displayName) {
  let payload = String(raw ?? '').trim();
  if (!payload) {
    throw new BugDoctorError('invalid_args', `附件「${displayName}」缺少内容（dataBase64）。`);
  }
  let dataUrlMediaType = null;
  if (/^data:/i.test(payload)) {
    const comma = payload.indexOf(',');
    if (comma < 0) {
      throw new BugDoctorError('invalid_args', `附件「${displayName}」的 data URL 格式不正确。`);
    }
    const header = payload.slice(5, comma);
    const parts = header.split(';');
    const declared = normalizeMediaType(parts[0]);
    if (declared) dataUrlMediaType = declared;
    if (!parts.some((part) => part.trim().toLowerCase() === 'base64')) {
      throw new BugDoctorError('invalid_args', `附件「${displayName}」的 data URL 必须是 base64 编码。`);
    }
    payload = payload.slice(comma + 1);
  }
  payload = payload.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
    throw new BugDoctorError('invalid_args', `附件「${displayName}」的 base64 数据不合法。`);
  }
  const data = Buffer.from(payload, 'base64');
  if (!data.length) {
    throw new BugDoctorError('invalid_args', `附件「${displayName}」内容为空。`);
  }
  return { data, dataUrlMediaType };
}

/**
 * Validate + decode raw attachments from the Client.
 * @returns {Array<{name:string, mediaType:string, kind:'image'|'file', size:number, data:Buffer}>}
 */
export function normalizeFeedbackAttachments(attachments, { limits = FEEDBACK_ATTACHMENT_LIMITS } = {}) {
  if (attachments === undefined || attachments === null) return [];
  const effectiveLimits = { ...FEEDBACK_ATTACHMENT_LIMITS, ...(limits ?? {}) };
  if (!Array.isArray(attachments)) {
    throw new BugDoctorError('invalid_args', '反馈附件参数必须是数组。');
  }
  if (attachments.length > effectiveLimits.maxCount) {
    throw new BugDoctorError(
      'invalid_args',
      `单次最多上传 ${effectiveLimits.maxCount} 个反馈附件（当前 ${attachments.length} 个）。`,
    );
  }
  const normalized = [];
  let totalBytes = 0;
  for (let index = 0; index < attachments.length; index += 1) {
    const entry = attachments[index];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new BugDoctorError('invalid_args', `第 ${index + 1} 个反馈附件格式不正确。`);
    }
    const safeName = sanitizeAttachmentName(entry.name, `附件-${index + 1}`);
    const { data, dataUrlMediaType } = parseBase64Payload(entry.dataBase64, safeName);
    if (data.length > effectiveLimits.maxFileBytes) {
      throw new BugDoctorError(
        'invalid_args',
        `附件「${safeName}」大小 ${formatBytes(data.length)}（${data.length} 字节），超过单文件 ${formatBytes(effectiveLimits.maxFileBytes)} 上限。`,
      );
    }
    totalBytes += data.length;
    if (totalBytes > effectiveLimits.maxTotalBytes) {
      throw new BugDoctorError(
        'invalid_args',
        `反馈附件总大小 ${formatBytes(totalBytes)}（${totalBytes} 字节），超过单次 ${formatBytes(effectiveLimits.maxTotalBytes)} 上限。`,
      );
    }
    const ext = path.extname(safeName).toLowerCase();
    const providedMime = normalizeMediaType(entry.mediaType);
    const fromExt = MIME_BY_EXTENSION[ext] ?? null;
    const mediaType = dataUrlMediaType ?? providedMime ?? fromExt ?? 'application/octet-stream';
    const genericMime = !providedMime || providedMime === 'application/octet-stream';
    const imageByMime = mediaType.startsWith('image/');
    const imageByExt = IMAGE_EXTENSIONS.has(ext);
    // kind 以 mediaType / 扩展名为准；仅在没有任何媒体线索时才信任 Client 传入的 kind。
    const isImage =
      imageByMime || (imageByExt && genericMime) || (entry.kind === 'image' && genericMime && !ext && !fromExt);
    normalized.push({
      name: safeName,
      mediaType,
      kind: isImage ? 'image' : 'file',
      size: data.length,
      data,
    });
  }
  return normalized;
}

/** Keep only snapshot-safe metadata: no base64, no absolute path. */
export function storedAttachmentMetadata(attachments = []) {
  if (!Array.isArray(attachments)) return [];
  const out = [];
  for (const item of attachments) {
    if (!item || typeof item !== 'object') continue;
    const name = sanitizeAttachmentName(item.name, 'attachment');
    const mediaType = normalizeMediaType(item.mediaType) ?? 'application/octet-stream';
    const size = Number(item.size);
    out.push({
      ...(item.id !== undefined && item.id !== null && String(item.id).trim() ? { id: String(item.id).trim() } : {}),
      name,
      mediaType,
      kind: item.kind === 'image' ? 'image' : 'file',
      size: Number.isFinite(size) && size >= 0 ? size : 0,
    });
  }
  return out;
}

function feedbackDirFor(dataDir, bugId) {
  return path.resolve(String(dataDir), 'feedback', safeFileToken(String(bugId ?? ''), 'bug'));
}

/**
 * Write already-normalized attachments under <dataDir>/feedback/<bugId>/.
 * @returns {{attachments: Array<object>, metadata: Array<{id:string,name:string,mediaType:string,kind:string,size:number}>}}
 */
export async function saveNormalizedFeedbackAttachments({ dataDir, bugId, attachments = [] } = {}) {
  const list = Array.isArray(attachments) ? attachments : [];
  if (!list.length) return { attachments: [], metadata: [] };
  if (typeof dataDir !== 'string' || !dataDir.trim()) {
    throw new BugDoctorError('invalid_args', '缺少数据目录，无法保存反馈附件。');
  }
  const baseDir = feedbackDirFor(dataDir, bugId);
  await fs.mkdir(baseDir, { recursive: true });
  const saved = [];
  try {
    for (let index = 0; index < list.length; index += 1) {
      const entry = list[index];
      const data = entry?.data;
      if (!data || typeof data.length !== 'number') {
        throw new BugDoctorError('invalid_args', `第 ${index + 1} 个反馈附件缺少二进制内容。`);
      }
      const id = randomBytes(6).toString('hex');
      const safeName = sanitizeAttachmentName(entry.name, `附件-${index + 1}`);
      const filePath = path.resolve(baseDir, `${id}__${safeName}`);
      if (path.dirname(filePath) !== baseDir) {
        throw new BugDoctorError('invalid_args', `附件「${safeName}」文件名不合法。`);
      }
      await fs.writeFile(filePath, data);
      saved.push({
        id,
        name: safeName,
        mediaType: entry.mediaType ?? 'application/octet-stream',
        kind: entry.kind === 'image' ? 'image' : 'file',
        size: Number.isFinite(Number(entry.size)) ? Number(entry.size) : data.length,
        path: filePath,
      });
    }
  } catch (error) {
    await removeSavedAttachments(saved);
    if (error instanceof BugDoctorError) throw error;
    throw new BugDoctorError(
      'attachment_save_failed',
      `保存反馈附件失败：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  return { attachments: saved, metadata: storedAttachmentMetadata(saved) };
}

/** Normalize + save raw Client attachments. */
export async function saveFeedbackAttachments({ dataDir, bugId, attachments, limits } = {}) {
  const normalized = normalizeFeedbackAttachments(attachments, { limits });
  return saveNormalizedFeedbackAttachments({ dataDir, bugId, attachments: normalized });
}

/** Deterministic stored path for one metadata entry: <dataDir>/feedback/<bugId>/<id>__<name>. */
export function attachmentPathFor({ dataDir, bugId, attachment } = {}) {
  if (typeof dataDir !== 'string' || !dataDir.trim() || !attachment || typeof attachment !== 'object') return null;
  const id = String(attachment.id ?? '').trim();
  if (!id) return null;
  const baseDir = feedbackDirFor(dataDir, bugId);
  const fileName = `${safeFileToken(id, 'att')}__${sanitizeAttachmentName(attachment.name, 'attachment')}`;
  const filePath = path.resolve(baseDir, fileName);
  return path.dirname(filePath) === baseDir ? filePath : null;
}

function isRegularFile(filePath) {
  if (!filePath) return false;
  try {
    return fsSync.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolve snapshot metadata back to staged files for an automatic rework.
 * Missing files are reported separately so the runner can ignore them and note it in a phase.
 */
export function resolveStoredAttachments({ dataDir, bugId, attachments = [] } = {}) {
  const existing = [];
  const missing = [];
  for (const item of storedAttachmentMetadata(attachments)) {
    const filePath = attachmentPathFor({ dataDir, bugId, attachment: item });
    if (isRegularFile(filePath)) existing.push({ ...item, path: filePath });
    else missing.push(item);
  }
  return { existing, missing };
}

/** Best-effort cleanup (registry mutation failure / partial write rollback). */
export async function removeSavedAttachments(attachments = []) {
  for (const item of Array.isArray(attachments) ? attachments : []) {
    const filePath = typeof item?.path === 'string' ? item.path : null;
    if (!filePath) continue;
    try {
      await fs.unlink(filePath);
    } catch {
      /* best effort */
    }
  }
}

/** True when a file exists at the deterministic staged path (used by the runner). */
export function attachmentFileExists(filePath) {
  return isRegularFile(filePath);
}
