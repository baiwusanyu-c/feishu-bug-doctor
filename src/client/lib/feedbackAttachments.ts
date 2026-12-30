import type { FeedbackAttachmentKind, FeedbackAttachmentPayload } from '../types';

/** Mirrors the Host-side limits so the composer can explain a refusal before reading bytes. */
export const MAX_FEEDBACK_FILES = 8;
export const MAX_FEEDBACK_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FEEDBACK_TOTAL_BYTES = 50 * 1024 * 1024;

export const RASTER_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

const IMAGE_TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  log: 'text/plain',
  json: 'application/json',
  csv: 'text/csv',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export type FeedbackFilesError =
  | { code: 'empty'; name: string }
  | { code: 'too_many'; limit: number }
  | { code: 'too_large'; name: string; limitMb: number }
  | { code: 'total_too_large'; limitMb: number };

export interface FeedbackFilesCheck {
  accepted: File[];
  error: FeedbackFilesError | null;
}

/** One file waiting in the composer; `previewUrl` exists only for raster images. */
export interface PendingFeedbackFile {
  id: string;
  file: File;
  name: string;
  size: number;
  mediaType: string;
  kind: FeedbackAttachmentKind;
  previewUrl?: string;
}

export function fileExtension(name: string): string {
  const clean = String(name ?? '')
    .trim()
    .toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 && dot < clean.length - 1 ? clean.slice(dot + 1) : '';
}

/** Declared MIME first; fall back to the extension so clipboard files without a type still work. */
export function mediaTypeOf(file: Pick<File, 'name' | 'type'>): string {
  const declared = String(file.type ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (declared) return declared === 'image/jpg' ? 'image/jpeg' : declared;
  return IMAGE_TYPE_BY_EXTENSION[fileExtension(file.name)] ?? 'application/octet-stream';
}

export function isRasterImage(mediaType: string): boolean {
  return (RASTER_IMAGE_TYPES as readonly string[]).includes(mediaType);
}

export function kindOf(file: Pick<File, 'name' | 'type'>): FeedbackAttachmentKind {
  return isRasterImage(mediaTypeOf(file)) ? 'image' : 'file';
}

export function formatAttachmentSize(bytes: number): string {
  const value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function createPendingFeedbackFile(file: File): PendingFeedbackFile {
  const mediaType = mediaTypeOf(file);
  const kind: FeedbackAttachmentKind = isRasterImage(mediaType) ? 'image' : 'file';
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  const name = file.name?.trim() || `attachment-${id.slice(0, 8)}`;
  let previewUrl: string | undefined;
  if (kind === 'image' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      previewUrl = URL.createObjectURL(file);
    } catch {
      previewUrl = undefined;
    }
  }
  return { id, file, name, size: file.size, mediaType, kind, previewUrl };
}

export function releasePendingFeedbackFile(attachment: PendingFeedbackFile): void {
  if (!attachment.previewUrl) return;
  try {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(attachment.previewUrl);
    }
  } catch {
    /* object URLs are best effort */
  }
}

/** Accept as many files as the limits allow; report the first refusal instead of throwing. */
export function checkFeedbackFiles(existing: readonly File[], additions: readonly File[]): FeedbackFilesCheck {
  let count = existing.length;
  let total = existing.reduce((sum, file) => sum + Math.max(0, file.size), 0);
  const accepted: File[] = [];
  let error: FeedbackFilesError | null = null;

  for (const file of additions) {
    if (file.size <= 0) {
      error ??= { code: 'empty', name: file.name || 'file' };
      continue;
    }
    if (count >= MAX_FEEDBACK_FILES) {
      error ??= { code: 'too_many', limit: MAX_FEEDBACK_FILES };
      break;
    }
    if (file.size > MAX_FEEDBACK_FILE_BYTES) {
      error ??= { code: 'too_large', name: file.name || 'file', limitMb: 25 };
      continue;
    }
    if (total + file.size > MAX_FEEDBACK_TOTAL_BYTES) {
      error ??= { code: 'total_too_large', limitMb: 50 };
      continue;
    }
    accepted.push(file);
    count += 1;
    total += file.size;
  }
  return { accepted, error };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

export async function fileToBase64(file: Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  return bytesToBase64(new Uint8Array(buffer));
}

/** Read browser Files into the Host wire payload. Limit refusals throw before any read. */
export async function serializeFeedbackFiles(files: readonly File[] = []): Promise<FeedbackAttachmentPayload[]> {
  const { accepted, error } = checkFeedbackFiles([], files);
  if (error) {
    if (error.code === 'empty') throw new Error(`空文件不能作为附件：${error.name}`);
    if (error.code === 'too_many') throw new Error(`最多添加 ${error.limit} 个附件`);
    if (error.code === 'too_large') throw new Error(`单个附件不能超过 ${error.limitMb}MB：${error.name}`);
    throw new Error(`附件总大小不能超过 ${error.limitMb}MB`);
  }
  const payloads: FeedbackAttachmentPayload[] = [];
  for (const file of accepted) {
    const mediaType = mediaTypeOf(file);
    payloads.push({
      name: file.name || `attachment-${payloads.length + 1}`,
      mediaType,
      kind: isRasterImage(mediaType) ? 'image' : 'file',
      size: file.size,
      dataBase64: await fileToBase64(file),
    });
  }
  return payloads;
}
