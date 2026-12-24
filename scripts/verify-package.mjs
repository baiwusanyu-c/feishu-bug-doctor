#!/usr/bin/env node
/**
 * Build the npm tarball and validate what a DSH user will actually install.
 *
 * `npm pack` runs the `prepack` hook (scripts/build-client.mjs), so the tarball always carries
 * a freshly built dist/client.js. We then inspect npm's JSON file list instead of trusting the
 * `files` array: it proves the runtime files (Host modules, prompt templates, locale files,
 * icon, client bundle) are present and that source/tests/CI files stayed out of the package.
 *
 * Output: dist/<name>-<version>.tgz plus a sibling .sha256 file.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Prefixes that must never be shipped inside the npm tarball. */
const FORBIDDEN_PREFIXES = [
  '.github/',
  '.worktrees/',
  'docs/',
  'node_modules/',
  'playwright-report/',
  'scripts/',
  'src/client/',
  'storybook-static/',
  'test-results/',
  'tests/',
  'dist-tmp-client/',
];

/** Source/config files that must not leak into the package either. */
const FORBIDDEN_SUFFIXES = ['.map', '.tgz', '.ts', '.tsx'];

/** Runtime files a package consumer cannot do without. */
const REQUIRED_FILES = [
  'LICENSE',
  'README.md',
  'cordis.patch.yml',
  'dist/client.js',
  'icon.svg',
  'index.js',
  'locale/en.json',
  'locale/zh.json',
  'package.json',
  'src/host/prompts/fix-bug.md',
  'src/host/prompts/rework.md',
  'src/host/prompts/self-check.md',
  'src/host/service.js',
];

/** Extract npm's JSON summary even when lifecycle logs (including pnpm output) share stdout. */
export function parsePackOutput(stdout) {
  let index = stdout.lastIndexOf('\n[');
  while (index >= 0) {
    try {
      const parsed = JSON.parse(stdout.slice(index + 1));
      if (Array.isArray(parsed) && parsed[0] && typeof parsed[0].filename === 'string') return parsed[0];
    } catch {
      /* not the JSON payload — keep scanning backwards */
    }
    index = stdout.lastIndexOf('\n[', index - 1);
  }
  throw new Error('could not find npm pack JSON in stdout');
}

/** Files that must be in the tarball, derived from this checkout so new Host modules cannot be missed. */
export function listRuntimeFiles(root = ROOT) {
  const hostDir = path.join(root, 'src', 'host');
  const hostFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else hostFiles.push(path.relative(root, absolute).replaceAll('\\', '/'));
    }
  };
  walk(hostDir);
  const localeDir = path.join(root, 'locale');
  const locales = fs
    .readdirSync(localeDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => `locale/${name}`);
  return [...new Set([...REQUIRED_FILES, ...hostFiles, ...locales])].sort();
}

export function validatePackedFiles(paths, requiredFiles = []) {
  const errors = [];
  const set = new Set(paths);
  for (const file of requiredFiles) {
    if (!set.has(file)) errors.push(`missing required runtime file: ${file}`);
  }
  for (const file of paths) {
    if (FORBIDDEN_PREFIXES.some((prefix) => file.startsWith(prefix))) {
      errors.push(`non-runtime path leaked into the tarball: ${file}`);
    }
    if (FORBIDDEN_SUFFIXES.some((suffix) => file.endsWith(suffix))) {
      errors.push(`source/map/archive file leaked into the tarball: ${file}`);
    }
  }
  return errors;
}

export function validateClientBundle(source, packageName) {
  const errors = [];
  if (!source.includes('window.__ModuleLoader__.load(')) {
    errors.push('dist/client.js is not wrapped in the DSH module-loader envelope');
  }
  if (!source.includes(`id: ${JSON.stringify(packageName)},`)) {
    errors.push(`dist/client.js does not register the package name "${packageName}" as its module id`);
  }
  if (source.includes('@local/')) {
    errors.push('dist/client.js still mentions the old @local package identity');
  }
  return errors;
}

export function validatePatch(patchText, packageName) {
  const errors = [];
  let rows;
  try {
    rows = parseYaml(patchText);
  } catch (error) {
    return [`cordis.patch.yml is not valid YAML: ${error.message}`];
  }
  if (!Array.isArray(rows)) {
    return ['cordis.patch.yml must be a YAML array of patch operations'];
  }
  const inserted = rows.flatMap((row) => (row && Array.isArray(row.insert) ? row.insert : []));
  if (inserted.length === 0) errors.push('cordis.patch.yml inserts no plugin rows');
  for (const row of inserted) {
    if (row && row.name !== packageName) {
      errors.push(`cordis.patch.yml row name "${row?.name ?? ''}" does not equal package.json name "${packageName}"`);
    }
  }
  return errors;
}

function runNpmPack(root) {
  const result = spawnSync('npm', ['pack', '--json', '--pack-destination=dist'], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`npm pack failed (exit ${result.status})\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const stdout = runNpmPack(ROOT);
  const packed = parsePackOutput(stdout);
  const paths = packed.files.map((file) => file.path.replace(/^package\//, ''));

  const errors = [
    ...validatePackedFiles(paths, listRuntimeFiles(ROOT)),
    ...validateClientBundle(fs.readFileSync(path.join(ROOT, 'dist', 'client.js'), 'utf8'), manifest.name),
    ...validatePatch(fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8'), manifest.name),
  ];

  const tarball = path.join(ROOT, 'dist', path.basename(packed.filename));
  if (!fs.existsSync(tarball)) errors.push(`npm pack did not write ${tarball}`);
  if (errors.length > 0) {
    for (const error of errors) console.error(`[pack] ✗ ${error}`);
    process.exit(1);
  }

  const checksum = createHash('sha256').update(fs.readFileSync(tarball)).digest('hex');
  const checksumFile = `${tarball}.sha256`;
  fs.writeFileSync(checksumFile, `${checksum}  ${path.basename(tarball)}\n`, 'utf8');

  console.log(`[pack] ✓ ${path.relative(ROOT, tarball)}`);
  console.log(
    `[pack]   ${paths.length} files, ${(packed.size / 1024).toFixed(1)} KiB tarball, ${(packed.unpackedSize / 1024).toFixed(1)} KiB unpacked`,
  );
  console.log(`[pack]   sha256 ${checksum}`);
  console.log(`[pack]   ${path.relative(ROOT, checksumFile)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[pack] ✗ ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
