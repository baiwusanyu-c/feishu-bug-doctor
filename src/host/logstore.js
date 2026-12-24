/**
 * `.doctor-log` persistence — the source of truth for diagnosis results and acceptance.
 *
 * Layout (per D8 / FR-661):
 *   <project>/.doctor-log/<YYYY-MM-DD>_id_<requirementWorkItemId>/
 *       completed/bug_id_<bugId>.json
 *       not-completed/bug_id_<bugId>.json
 *
 * Files are JSON with `schemaVersion: 1`. Acceptance / ignore / rework fields written by the
 * UI are persisted back into the same document; the registry bug record mirrors the document.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { BugDoctorError } from './errors.js';

export const LOG_SCHEMA_VERSION = 1;
export const LOG_BUCKETS = Object.freeze(['completed', 'not-completed']);

export class LogValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LogValidationError';
    this.code = 'invalid_log';
  }
}

function addMs(dateStr) {
  const ms = Date.parse(String(dateStr ?? ''));
  return Number.isNaN(ms) ? 0 : ms;
}

function safeBugId(bugId) {
  return String(bugId ?? '').replace(/[^A-Za-z0-9_-]/g, '_');
}

function bucketForStatus(status) {
  return status === 'not_completed' || status === 'interrupted' ? 'not-completed' : 'completed';
}

/**
 * Validate a doctor-log document. Throws LogValidationError with a readable list.
 * Accepts both snake_case (persisted schema) and a few camelCase aliases for convenience.
 */
export function validateLogDoc(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new LogValidationError('医生日志必须是 JSON 对象');
  }
  const errors = [];
  const bugId = doc.bug_id ?? doc.bugId;
  if (bugId === undefined || bugId === null || !/^[A-Za-z0-9_-]+$/.test(String(bugId))) {
    errors.push('bug_id 缺失或包含非法字符');
  }
  const requirementId = doc.requirement_id ?? doc.requirementId;
  if (requirementId === undefined || requirementId === null || String(requirementId).trim() === '') {
    errors.push('requirement_id 缺失');
  }
  if (!['completed', 'not_completed'].includes(doc.status)) {
    errors.push('status 必须是 completed 或 not_completed');
  }
  const acceptance = doc.acceptance_status;
  if (acceptance !== undefined && acceptance !== null && acceptance !== 'accepted' && acceptance !== 'rejected') {
    errors.push('acceptance_status 只能是 accepted / rejected / null');
  }
  if (
    doc.rework_count !== undefined &&
    (typeof doc.rework_count !== 'number' || Number.isNaN(doc.rework_count) || doc.rework_count < 0)
  ) {
    errors.push('rework_count 必须是非负数字');
  }
  if (doc.self_check !== undefined && doc.self_check !== null) {
    if (typeof doc.self_check !== 'object' || Array.isArray(doc.self_check))
      errors.push('self_check 必须是对象或 null');
    else if (doc.self_check.residual !== undefined && !Array.isArray(doc.self_check.residual))
      errors.push('self_check.residual 必须是数组');
  }
  if (doc.mr !== undefined && doc.mr !== null && (typeof doc.mr !== 'object' || Array.isArray(doc.mr))) {
    errors.push('mr 必须是对象或 null');
  }
  if (doc.reason_code !== undefined && doc.reason_code !== null && typeof doc.reason_code !== 'string') {
    errors.push('reason_code 必须是字符串或 null');
  }
  if (errors.length) throw new LogValidationError(`医生日志校验失败：${errors.join('；')}`);
  return true;
}

/** Fill schema defaults without clobbering fields. */
export function normalizeLogDoc(doc, { requirementId, projectPath, date } = {}) {
  const next = { ...doc };
  next.schemaVersion = LOG_SCHEMA_VERSION;
  if (next.bug_id === undefined && next.bugId !== undefined) next.bug_id = next.bugId;
  if (next.requirement_id === undefined && requirementId !== undefined) next.requirement_id = requirementId;
  if (next.project === undefined && projectPath !== undefined) next.project = projectPath;
  if (next.acceptance_status === undefined) next.acceptance_status = null;
  if (next.acceptance_feedback === undefined) next.acceptance_feedback = null;
  if (next.rework_count === undefined) next.rework_count = 0;
  if (next.ignored === undefined) next.ignored = false;
  if (next.reason_code === undefined) next.reason_code = null;
  if (next.reason === undefined) next.reason = null;
  if (next.supplement_note === undefined) next.supplement_note = null;
  if (next.feishu_state === undefined) next.feishu_state = null;
  if (next.fix_summary === undefined) next.fix_summary = null;
  if (next.self_check === undefined) next.self_check = null;
  if (next.mr === undefined) next.mr = null;
  if (next.date === undefined && date !== undefined) next.date = date;
  return next;
}

export class LogStore {
  constructor({ doctorLogDir = '.doctor-log', logger } = {}) {
    this.defaultLogDir = doctorLogDir || '.doctor-log';
    this.logger = logger;
  }

  logDirName(logDirName) {
    return logDirName || this.defaultLogDir;
  }

  /** Absolute `.doctor-log` root for a project. */
  logRoot(projectPath, logDirName) {
    return path.join(projectPath, this.logDirName(logDirName));
  }

  /** Relative run dir shown in the UI (forward slashes + trailing slash), e.g. `.doctor-log/2026-12-23_id_712374811/`. */
  runLogDir(date, workItemId, logDirName) {
    return `${this.logDirName(logDirName)}/${date}_id_${workItemId}/`;
  }

  dateDirName(date, workItemId) {
    return `${date}_id_${workItemId}`;
  }

  absPathFor(projectPath, date, workItemId, bugId, status, logDirName) {
    const bucket = bucketForStatus(status);
    return path.join(
      this.logRoot(projectPath, logDirName),
      this.dateDirName(date, workItemId),
      bucket,
      `bug_id_${safeBugId(bugId)}.json`,
    );
  }

  relPathFor(date, workItemId, bugId, status, logDirName) {
    const bucket = bucketForStatus(status);
    return `${this.logDirName(logDirName)}/${this.dateDirName(date, workItemId)}/${bucket}/bug_id_${safeBugId(bugId)}.json`;
  }

  /**
   * Write a per-bug JSON document. Removes a stale counterpart in the opposite bucket for the
   * same run date so "latest log" never sees two contradictory statuses for the same run.
   * @returns {Promise<{absPath:string, relPath:string, bucket:string}>}
   */
  async write(projectPath, date, workItemId, bugId, doc, { logDirName } = {}) {
    const normalized = normalizeLogDoc(doc, { requirementId: String(workItemId), projectPath, date });
    if (String(normalized.bug_id) !== String(bugId)) normalized.bug_id = String(bugId);
    validateLogDoc(normalized);
    const bucket = bucketForStatus(normalized.status);
    const absPath = this.absPathFor(projectPath, date, workItemId, bugId, normalized.status, logDirName);
    const relPath = this.relPathFor(date, workItemId, bugId, normalized.status, logDirName);
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    const tmp = `${absPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
    await fs.rename(tmp, absPath).catch(async (error) => {
      try {
        await fs.unlink(absPath);
      } catch {
        /* ignore */
      }
      await fs.rename(tmp, absPath);
      if (error && error.code && !['EPERM', 'EACCES', 'EBUSY', 'EEXIST'].includes(error.code)) throw error;
    });
    // Remove the opposite bucket for the same run date (e.g. not-completed -> completed).
    const otherBucket = bucket === 'completed' ? 'not-completed' : 'completed';
    const otherPath = path.join(path.dirname(path.dirname(absPath)), otherBucket, path.basename(absPath));
    try {
      await fs.unlink(otherPath);
    } catch {
      /* no counterpart */
    }
    return { absPath, relPath, bucket };
  }

  async readDoc(absPath) {
    try {
      const text = await fs.readFile(absPath, 'utf8');
      const doc = JSON.parse(text);
      return { doc, text, absPath };
    } catch (error) {
      if (error && error.code === 'ENOENT') return null;
      return { doc: null, text: null, absPath, error };
    }
  }

  /** Read the latest log across all dates for one bug. */
  async findLatest(projectPath, bugId, { logDirName } = {}) {
    return (
      (await this.findLatestForRequirement(projectPath, null, { logDirName, bugIds: new Set([String(bugId)]) })).get(
        String(bugId),
      ) ?? null
    );
  }

  /**
   * Scan `.doctor-log/*_id_<workItemId>/` for a requirement (or all requirements when null) and
   * return the newest document per bugId. Newest = finished_at, then date dir name.
   * @returns {Promise<Map<string, {doc:object, absPath:string, relPath:string, bucket:string, date:string, workItemId:string}>>}
   */
  async findLatestForRequirement(projectPath, workItemId, { logDirName, bugIds } = {}) {
    const root = this.logRoot(projectPath, logDirName);
    const latest = new Map();
    let dirs;
    try {
      dirs = await fs.readdir(root, { withFileTypes: true });
    } catch (error) {
      if (error && error.code === 'ENOENT') return latest;
      throw error;
    }
    const suffix = workItemId ? `_id_${workItemId}` : null;
    for (const dirent of dirs) {
      if (!dirent.isDirectory()) continue;
      if (suffix && !dirent.name.endsWith(suffix)) continue;
      const match = /^(\d{4}-\d{2}-\d{2})_id_(.+)$/.exec(dirent.name);
      if (!match) continue;
      const date = match[1];
      const reqId = match[2];
      for (const bucket of LOG_BUCKETS) {
        const bucketDir = path.join(root, dirent.name, bucket);
        let files;
        try {
          files = await fs.readdir(bucketDir);
        } catch {
          continue;
        }
        for (const file of files) {
          if (!/^bug_id_.+\.json$/.test(file)) continue;
          const bugId = file.slice('bug_id_'.length, -'.json'.length);
          if (bugIds && !bugIds.has(bugId)) continue;
          const absPath = path.join(bucketDir, file);
          const read = await this.readDoc(absPath);
          if (!read || !read.doc) continue;
          const candidate = {
            doc: read.doc,
            absPath,
            relPath: `${this.logDirName(logDirName)}/${dirent.name}/${bucket}/${file}`,
            bucket,
            date,
            workItemId: reqId,
          };
          const prev = latest.get(bugId);
          if (!prev || this._isNewer(candidate, prev)) latest.set(bugId, candidate);
        }
      }
    }
    return latest;
  }

  _isNewer(a, b) {
    const ta = addMs(a.doc.finished_at ?? a.doc.updated_at);
    const tb = addMs(b.doc.finished_at ?? b.doc.updated_at);
    if (ta !== tb) return ta > tb;
    if (a.date !== b.date) return a.date > b.date;
    if (a.bucket !== b.bucket) return a.bucket === bucketForStatus(a.doc.status);
    return a.absPath > b.absPath;
  }

  /**
   * Update an existing log document (acceptance / feedback / ignore / supplement).
   * Finds the latest document for the bug, merges `patch`, validates and writes it back.
   * If no document exists yet, `fallback` can be supplied to create one.
   */
  async updateLatest(projectPath, bugId, patch, { logDirName, fallback } = {}) {
    const found = await this.findLatest(projectPath, bugId, { logDirName });
    const base = found?.doc ?? fallback ?? null;
    if (!base) return null;
    const next = { ...base, ...patch, schemaVersion: LOG_SCHEMA_VERSION };
    if (next.bug_id === undefined) next.bug_id = String(bugId);
    if (found) {
      validateLogDoc(next);
      const bucket = bucketForStatus(next.status);
      const absPath = path.join(path.dirname(path.dirname(found.absPath)), bucket, path.basename(found.absPath));
      await fs.mkdir(path.dirname(absPath), { recursive: true });
      await fs.writeFile(absPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
      if (bucket !== found.bucket) {
        try {
          await fs.unlink(found.absPath);
        } catch {
          /* ignore */
        }
      }
      return { ...found, doc: next, absPath, bucket };
    }
    const date = patch.date ?? new Date().toISOString().slice(0, 10);
    const reqId = String(next.requirement_id ?? '');
    const result = await this.write(projectPath, date, reqId, bugId, next, { logDirName });
    return { doc: next, ...result };
  }

  /** List all log files for a requirement, newest first (used by tests / tooling). */
  async list(projectPath, workItemId, { logDirName } = {}) {
    const map = await this.findLatestForRequirement(projectPath, workItemId ?? null, { logDirName });
    return [...map.values()].sort((a, b) => addMs(b.doc.finished_at) - addMs(a.doc.finished_at));
  }

  /**
   * Ensure `<doctorLogDir>/` is present in the project's `.gitignore` (D8). Idempotent.
   * @returns {Promise<{changed:boolean, reason:string}>}
   */
  async ensureGitignore(projectPath, logDirName) {
    const dir = this.logDirName(logDirName).replace(/\/+$/, '');
    const ignorePath = path.join(projectPath, '.gitignore');
    let text = '';
    try {
      text = await fs.readFile(ignorePath, 'utf8');
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
    const lines = text.split(/\r?\n/).map((line) => line.trim());
    const normalized = new Set(lines.map((line) => line.replace(/^\/+|\/+$/g, '')));
    if (normalized.has(dir)) return { changed: false, reason: 'already-ignored' };
    const addition = `${dir}/`;
    const next = text.length === 0 ? `${addition}\n` : `${text}${text.endsWith('\n') ? '' : '\n'}${addition}\n`;
    await fs.writeFile(ignorePath, next, 'utf8');
    return { changed: true, reason: 'appended' };
  }

  /**
   * Safe read for the UI log viewer (`readDoctorLog`). Only files under `<project>/<doctorLogDir>`
   * are reachable; traversal, absolute paths and symlink escapes are rejected.
   * @returns {Promise<{path:string, content:string, format:'json'|'text', isDirectory?:boolean, entries?:Array<{name:string,path:string,kind:'file'|'dir'}>}>}
   */
  async readForApi(projectPath, relPath, { logDirName } = {}) {
    const dirName = this.logDirName(logDirName);
    const raw = String(relPath ?? '')
      .replace(/\\/g, '/')
      .trim();
    if (raw.includes('\0') || raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || raw.split('/').includes('..')) {
      throw new BugDoctorError('invalid_path', '日志路径不能是绝对路径，也不能包含 ..。');
    }
    const normalized = raw.replace(/^\.\//, '').replace(/\/+$/, '');
    if (normalized !== dirName && !normalized.startsWith(`${dirName}/`)) {
      throw new BugDoctorError('invalid_path', `只能读取项目内的 ${dirName}/ 日志目录。`);
    }
    const logRootAbs = path.resolve(projectPath, dirName);
    const abs = path.resolve(projectPath, normalized);
    if (abs !== logRootAbs && !abs.startsWith(logRootAbs + path.sep)) {
      throw new BugDoctorError('invalid_path', '日志路径越出了 .doctor-log 目录。');
    }
    let stat;
    try {
      stat = await fs.stat(abs);
    } catch {
      throw new BugDoctorError('not_found', `日志不存在：${normalized}`);
    }
    // Resolve symlinks and re-check the real target stays under the log root.
    try {
      const [realRoot, realTarget] = await Promise.all([fs.realpath(logRootAbs), fs.realpath(abs)]);
      if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
        throw new BugDoctorError('invalid_path', '日志路径越出了 .doctor-log 目录。');
      }
    } catch (error) {
      if (error instanceof BugDoctorError) throw error;
      // realpath fails only if the log root is missing; stat succeeded above, so ignore.
    }
    if (stat.isDirectory()) {
      const entries = [];
      const walk = async (currentAbs, depth) => {
        let names;
        try {
          names = await fs.readdir(currentAbs, { withFileTypes: true });
        } catch {
          return;
        }
        names.sort((a, b) => a.name.localeCompare(b.name));
        for (const dirent of names) {
          if (entries.length >= 200) return;
          const childAbs = path.join(currentAbs, dirent.name);
          const relFromProject = path.relative(projectPath, childAbs).split(path.sep).join('/');
          if (dirent.isDirectory()) {
            entries.push({ name: dirent.name, path: relFromProject, kind: 'dir' });
            if (depth < 3) await walk(childAbs, depth + 1);
          } else {
            entries.push({ name: dirent.name, path: relFromProject, kind: 'file' });
          }
        }
      };
      await walk(abs, 0);
      const summary = {
        schemaVersion: LOG_SCHEMA_VERSION,
        directory: `${normalized}/`,
        entries,
        hint: '只读视图 · 验收状态以这里的事实源为准',
      };
      return {
        path: `${normalized}/`,
        content: JSON.stringify(summary, null, 2),
        format: 'json',
        isDirectory: true,
        entries,
      };
    }
    const text = await fs.readFile(abs, 'utf8');
    return {
      path: normalized,
      content: text,
      format: normalized.toLowerCase().endsWith('.json') ? 'json' : 'text',
      isDirectory: false,
    };
  }
}

export { bucketForStatus, safeBugId };
