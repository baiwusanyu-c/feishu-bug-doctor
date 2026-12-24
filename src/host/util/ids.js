import { createHash, randomBytes } from 'node:crypto';

export function randomId(prefix = 'id') {
  return `${prefix}-${randomBytes(4).toString('hex')}`;
}

export function randomRequestId() {
  return `fbd-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

/** Filesystem-safe token (used for acceptance worktree directory names). */
export function safeFileToken(value, fallback = 'run') {
  const token = String(value ?? '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (token || fallback).slice(0, 120);
}

export function sha1Hex(value) {
  return createHash('sha1').update(String(value)).digest('hex');
}

/** Extract the first numeric work-item id (>= 6 digits) from a URL or raw string. */
export function parseWorkItemId(raw) {
  if (raw === null || raw === undefined) return null;
  const match = /(\d{6,})/.exec(String(raw).trim());
  return match ? match[1] : null;
}

/** Extract `<projectKey>/<type>/detail/<id>` or `<projectKey>/issue/detail/<id>` style URL fields. */
export function parseFeishuWorkItemUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const id = parseWorkItemId(text);
  if (!id) return null;
  let projectKey = null;
  let journey = 'story';
  try {
    const url = new URL(text);
    const segments = url.pathname.split('/').filter(Boolean);
    // https://project.feishu.cn/<project>/<journey>/detail/<id>
    const detailIndex = segments.findIndex((s) => s === 'detail');
    if (detailIndex > 0) {
      projectKey = decodeURIComponent(segments[0]);
      if (detailIndex >= 2) journey = decodeURIComponent(segments[detailIndex - 1]);
    } else if (segments.length > 0) {
      projectKey = decodeURIComponent(segments[0]);
    }
  } catch {
    /* raw numeric ID; nothing to parse */
  }
  return { workItemId: id, projectKey, journey };
}

export function basenameOfPath(p) {
  const parts = String(p ?? '')
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}
