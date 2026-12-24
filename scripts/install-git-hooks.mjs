#!/usr/bin/env node
/**
 * Install the simple-git-hooks hooks for this checkout.
 *
 * simple-git-hooks assumes `<root>/.git` is a directory, which is false in a linked Git
 * worktree (`.git` is a file). Git shares one hooks directory across every worktree, so a
 * linked worktree does not need its own install — skip it instead of failing `pnpm install`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

try {
  const gitDir = path.resolve(ROOT, git(['rev-parse', '--git-dir']));
  const commonDir = path.resolve(ROOT, git(['rev-parse', '--git-common-dir']));
  if (gitDir !== commonDir) {
    console.log('[hooks] linked worktree — hooks are shared with the main checkout; skipping simple-git-hooks.');
    process.exit(0);
  }
} catch {
  // Not a git checkout (e.g. a freshly unpacked npm tarball): let simple-git-hooks report it.
}

const cli = path.join(ROOT, 'node_modules', 'simple-git-hooks', 'cli.js');
if (!fs.existsSync(cli)) {
  console.error('[hooks] simple-git-hooks is not installed yet; run pnpm install first.');
  process.exit(1);
}

const result = spawnSync(process.execPath, [cli], { cwd: ROOT, stdio: 'inherit' });
process.exit(result.status ?? 1);
