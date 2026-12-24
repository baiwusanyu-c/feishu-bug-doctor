/**
 * Tiny atomic JSON file helpers. Node built-ins only.
 *
 * - readJsonSafe: missing file => undefined; corrupt file => renamed aside, returns undefined
 * - writeJsonAtomic: temp file in the same directory + rename (atomic on the same volume)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export async function pathExists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

/**
 * Read a JSON file. Never throws for missing or corrupt content.
 * @returns {Promise<{data: any, missing: boolean, corrupt: boolean, backupPath?: string, error?: string}>}
 */
export async function readJsonSafe(file, { backupCorrupt = true } = {}) {
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return { data: undefined, missing: true, corrupt: false };
    throw error;
  }
  if (!text || !text.trim()) return { data: undefined, missing: true, corrupt: false };
  try {
    return { data: JSON.parse(text), missing: false, corrupt: false };
  } catch (error) {
    let backupPath;
    if (backupCorrupt) {
      try {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        backupPath = `${file}.corrupt-${stamp}.json`;
        await fs.writeFile(backupPath, text, 'utf8');
      } catch {
        backupPath = undefined;
      }
    }
    return {
      data: undefined,
      missing: false,
      corrupt: true,
      backupPath,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Write JSON atomically: temp file in the target directory, then rename over the target.
 * On Windows a rename over an existing file can transiently fail (AV / indexer); retry a few
 * times and finally fall back to unlink + rename.
 */
export async function writeJsonAtomic(file, data, { mode } = {}) {
  const dir = path.dirname(file);
  await ensureDir(dir);
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`,
  );
  const text = `${JSON.stringify(data, null, 2)}\n`;
  try {
    await fs.writeFile(tmp, text, { encoding: 'utf8', ...(mode ? { mode } : {}) });
    let lastError;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await fs.rename(tmp, file);
        return;
      } catch (error) {
        lastError = error;
        if (!['EPERM', 'EACCES', 'EBUSY', 'EEXIST'].includes(error?.code)) break;
        await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
      }
    }
    // Last resort on Windows: remove the target then rename (short non-atomic window).
    try {
      await fs.unlink(file);
    } catch {
      /* target may not exist */
    }
    try {
      await fs.rename(tmp, file);
      return;
    } catch (error) {
      lastError = error;
    }
    throw lastError;
  } finally {
    try {
      await fs.unlink(tmp);
    } catch {
      /* rename succeeded or tmp never existed */
    }
  }
}

export async function writeTextAtomic(file, text, { mode } = {}) {
  const dir = path.dirname(file);
  await ensureDir(dir);
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`,
  );
  try {
    await fs.writeFile(tmp, text, { encoding: 'utf8', ...(mode ? { mode } : {}) });
    await fs.rename(tmp, file);
  } finally {
    try {
      await fs.unlink(tmp);
    } catch {
      /* ignore */
    }
  }
}
