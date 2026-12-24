/**
 * Change-scope classification for the "no production code changed" gate.
 *
 * Why this exists: in run 7195097519@2026-12-24#manual-1 (bug 7240582173) the defect was already
 * fixed / not reproducible, but the fix session still added a regression test + Trellis archive
 * and reported `completed`. The Runner then pushed the branch and tried to open an MR. A diff
 * that only touches tests, docs or Trellis/doctor-log bookkeeping cannot fix a production bug.
 * The Runner records `cannot_reproduce` (not_completed), keeps the local commits untouched and
 * never pushes / opens an MR.
 *
 * The allowlist below is deliberately conservative: anything NOT clearly a test / doc / task
 * metadata file counts as production. When in doubt -> production -> the gate does not fire.
 */

/** Directory segments (matched at any depth, case-insensitive) that never ship to production. */
export const NON_PRODUCTION_DIRS = Object.freeze([
  'tests',
  'test',
  '__tests__',
  '__test__',
  '__mocks__',
  '__snapshots__',
  '__fixtures__',
  'e2e',
  'docs',
  '.trellis',
  '.doctor-log',
]);

const NON_PRODUCTION_DIR_SET = new Set(NON_PRODUCTION_DIRS);

/** File names that are tests/docs regardless of where they live. */
const NON_PRODUCTION_FILE_PATTERNS = [
  /\.(?:test|spec)(?:-d)?\.[^/]+$/i, // foo.test.ts, foo.spec.tsx, foo.test-d.ts
  /\.e2e-spec\.[^/]+$/i, // NestJS e2e spec convention
  /\.snap$/i, // jest / vitest snapshots
  /\.mdx?$/i, // markdown docs (README, *.md, *.mdx)
];

/** Normalise a git path to forward slashes and strip a leading "./". */
export function normalizeRepoPath(input) {
  return String(input ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/{2,}/g, '/');
}

/**
 * True when this single repo-relative path is a test / doc / Trellis / doctor-log file.
 * Unknown or empty paths are treated as production code (fail safe).
 */
export function isNonProductionPath(filePath) {
  const normalized = normalizeRepoPath(filePath);
  if (!normalized || normalized.endsWith('/')) return false;
  const segments = normalized.split('/').filter(Boolean);
  if (!segments.length) return false;
  if (segments.some((segment) => NON_PRODUCTION_DIR_SET.has(segment.toLowerCase()))) return true;
  const name = segments[segments.length - 1];
  return NON_PRODUCTION_FILE_PATTERNS.some((pattern) => pattern.test(name));
}

/**
 * True only when we have an explicit, non-empty changed-file list and EVERY touched path is
 * non-production. Renames: pass `{path, oldPath}` or both paths separately (GitOps.changedFiles
 * returns both names); both sides must be non-production. An empty list, a non-array, or a
 * malformed entry returns false (gate disabled — fail open, never block an unknown case).
 *
 * @param {Array<string|{path:string, oldPath?:string}>} changedFiles
 * @returns {boolean}
 */
export function isNonProductionOnlyChange(changedFiles) {
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) return false;
  return changedFiles.every((entry) => {
    if (typeof entry === 'string') return isNonProductionPath(entry);
    if (!entry || typeof entry !== 'object' || typeof entry.path !== 'string') return false;
    if (!isNonProductionPath(entry.path)) return false;
    return entry.oldPath === undefined || isNonProductionPath(entry.oldPath);
  });
}
