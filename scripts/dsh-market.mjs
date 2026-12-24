#!/usr/bin/env node
/**
 * dsh-market listing helper.
 *
 * dsh-market does not have a publish API: it installs only plugins listed in the curated
 * awesome-dsh-plugin catalog, and the catalog accepts one YAML file per plugin through a pull
 * request. This script keeps the entry in .github/dsh-market/entry.yml and automates that PR:
 *
 *   pnpm run dsh:market:check      # is baiwusanyu-c/feishu-bug-doctor listed yet?
 *   pnpm run dsh:market:submit     # fork -> branch -> entry file -> PR (needs a classic PAT)
 *   node scripts/dsh-market.mjs submit --dry-run   # validate the entry and print the plan
 *
 * Token: --token <pat>, DSH_MARKET_TOKEN or GH_TOKEN. It needs a classic PAT with `public_repo`
 * (the Actions GITHUB_TOKEN is scoped to this repository and cannot open a PR elsewhere).
 * Re-running is safe: a listed plugin is a no-op, an existing open PR is reused.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UPSTREAM = 'awesome-dsh-plugin/awesome-dsh-plugin';
const REPO_URL = 'https://github.com/baiwusanyu-c/feishu-bug-doctor';
const ENTRY_FILE = path.join(ROOT, '.github', 'dsh-market', 'entry.yml');
const BRANCH = 'add-feishu-bug-doctor';
const API_BASE = process.env.GITHUB_API_URL || 'https://api.github.com';
const ALLOWED_KEYS = new Set(['url', 'name', 'category', 'description', 'icon', 'tarball']);
const CATEGORIES = new Set([
  'agi',
  'ui',
  'usage',
  'theme',
  'model',
  'identity',
  'session',
  'memory',
  'tools',
  'wsl',
  'browser',
  'vision',
  'voice',
  'docs',
  'skill',
  'workflow',
  'git',
  'notify',
  'dev',
  'security',
  'remote',
  'market',
  'fun',
]);

export const USAGE = [
  'Usage: node scripts/dsh-market.mjs <status|submit> [--token <pat>] [--dry-run]',
  '  status   check whether the plugin is listed in awesome-dsh-plugin',
  '  submit   open (or reuse) the catalog PR adding the plugin',
  '  --dry-run  validate entry.yml and print the plan without calling GitHub',
].join('\n');

export function parseArgs(argv) {
  const options = { command: undefined, token: undefined, dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!options.command && !arg.startsWith('-')) options.command = arg;
    else if (arg === '--token') options.token = argv[++index];
    else if (arg.startsWith('--token=')) options.token = arg.slice('--token='.length);
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

/** data/plugins/<owner>__<repo>.yml, or the `--<sub path>` form for a monorepo subpackage. */
export function entrySlug(repoUrl) {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\/tree\/[^/]+\/(.+))?\/?$/.exec(
    String(repoUrl ?? '').trim(),
  );
  if (!match) return null;
  const [, owner, repo, sub] = match;
  return `${owner}__${repo}${sub ? `--${sub.replaceAll('/', '-')}` : ''}.yml`;
}

/** Validate the entry against the fields awesome-dsh-plugin accepts (unknown keys fail its gate). */
export function validateMarketEntry(text) {
  const errors = [];
  const lines = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const topLevelKeys = lines
    .filter((line) => /^[a-z][a-z0-9_-]*:/.test(line))
    .map((line) => line.slice(0, line.indexOf(':')));
  for (const key of topLevelKeys) {
    if (!ALLOWED_KEYS.has(key)) errors.push(`unknown entry key "${key}" (allowed: ${[...ALLOWED_KEYS].join(', ')})`);
  }
  for (const required of ['url', 'name', 'category', 'description']) {
    if (!topLevelKeys.includes(required)) errors.push(`missing required key "${required}"`);
  }
  const field = (name) => text.match(new RegExp(`^${name}:\\s*(.+?)\\s*$`, 'm'))?.[1]?.replace(/^['"]|['"]$/g, '');
  if (field('url') !== REPO_URL) errors.push(`url must be ${REPO_URL}`);
  if (field('name') !== 'baiwusanyu-c/feishu-bug-doctor') errors.push('name must be baiwusanyu-c/feishu-bug-doctor');
  if (!CATEGORIES.has(field('category') ?? ''))
    errors.push(`category "${field('category')}" is not a known catalog category`);
  const enIndex = lines.findIndex((line) => /^\s+en:/.test(line));
  if (enIndex === -1) errors.push('description.en is required');
  else {
    const en = lines[enIndex].replace(/^\s+en:\s*/, '').replace(/^['"]|['"]$/g, '');
    if (!en || en.length < 10) errors.push('description.en must be a one-line description');
    if (!en.endsWith('.')) errors.push('description.en must end with a period');
  }
  const icon = field('icon');
  if (icon && (!/^https:\/\//.test(icon) || !/\.(png|jpe?g|webp)$/i.test(icon))) {
    errors.push('icon must be a GitHub-hosted raster image URL (png/jpg/jpeg/webp)');
  }
  return errors;
}

class GitHubError extends Error {
  constructor(method, endpoint, status, body) {
    super(`GitHub ${method} ${endpoint} -> HTTP ${status}: ${body?.message ?? JSON.stringify(body).slice(0, 300)}`);
    this.name = 'GitHubError';
    this.status = status;
  }
}

async function github(method, endpoint, { token, body, allow404 = false } = {}) {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'feishu-bug-doctor-release-script',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text.slice(0, 300) };
  }
  if (response.status === 404 && allow404) return null;
  if (!response.ok) throw new GitHubError(method, endpoint, response.status, data);
  return data;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function catalogEntryExists() {
  const url = `https://raw.githubusercontent.com/${UPSTREAM}/main/data/plugins/${entrySlug(REPO_URL)}`;
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'feishu-bug-doctor-release-script' } });
      if (response.status === 404) return { listed: false, url };
      if (!response.ok) throw new Error(`reading ${url} failed with HTTP ${response.status}`);
      return { listed: true, url };
    } catch (error) {
      lastError = error; // transient network failures happen; retry before failing the release job
      if (attempt < 3) await sleep(1500 * attempt);
    }
  }
  throw new Error(`reading ${url} failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function submit({ token, dryRun }) {
  const entry = fs.readFileSync(ENTRY_FILE, 'utf8');
  const errors = validateMarketEntry(entry);
  if (errors.length > 0) throw new Error(`invalid ${path.relative(ROOT, ENTRY_FILE)}:\n- ${errors.join('\n- ')}`);
  const filename = entrySlug(REPO_URL);
  const target = `data/plugins/${filename}`;
  const branch = BRANCH;

  if (dryRun) {
    console.log(`[market] entry valid: ${path.relative(ROOT, ENTRY_FILE)} -> ${UPSTREAM}:${target}`);
    console.log(`[market] dry run: would fork ${UPSTREAM} (if needed), push branch "${branch}" and open/reuse a PR.`);
    return;
  }

  const status = await catalogEntryExists();
  if (status.listed) {
    console.log(`[market] already listed: ${target}`);
    console.log(`[market] ${status.url}`);
    return;
  }
  if (!token) {
    throw new Error('no token: pass --token, DSH_MARKET_TOKEN or GH_TOKEN (classic PAT with public_repo)');
  }

  const user = await github('GET', '/user', { token });
  const login = user.login;
  console.log(`[market] not listed yet; submitting as @${login}`);

  const contentsEndpoint = `/repos/${login}/awesome-dsh-plugin/contents/${target}`;
  const existingPulls = await github('GET', `/repos/${UPSTREAM}/pulls?state=open&head=${login}:${branch}`, { token });
  const existing = Array.isArray(existingPulls) ? existingPulls[0] : null;
  if (existing) {
    // Never reset a branch that already has an open PR: that could empty the PR diff. Update
    // the entry in place with its current blob sha instead.
    const existingFile = await github('GET', `${contentsEndpoint}?ref=${encodeURIComponent(branch)}`, {
      token,
      allow404: true,
    });
    const currentText = existingFile?.content ? Buffer.from(existingFile.content, 'base64').toString('utf8') : null;
    if (currentText === entry) {
      console.log(`[market] open PR already up to date: ${existing.html_url}`);
      return;
    }
    await github('PUT', contentsEndpoint, {
      token,
      body: {
        message: 'Add baiwusanyu-c/feishu-bug-doctor',
        content: Buffer.from(entry, 'utf8').toString('base64'),
        branch,
        ...(existingFile?.sha ? { sha: existingFile.sha } : {}),
      },
    });
    console.log(`[market] updated the catalog PR: ${existing.html_url}`);
    return;
  }

  // Make sure a fork exists and is based on the latest upstream main.
  let fork = await github('GET', `/repos/${login}/awesome-dsh-plugin`, { token, allow404: true });
  if (!fork) {
    console.log(`[market] forking ${UPSTREAM} -> ${login}/awesome-dsh-plugin`);
    await github('POST', `/repos/${UPSTREAM}/forks`, { token, body: { default_branch_only: true } });
    for (let attempt = 1; attempt <= 12 && !fork; attempt += 1) {
      await sleep(5000);
      fork = await github('GET', `/repos/${login}/awesome-dsh-plugin`, { token, allow404: true });
    }
    if (!fork) throw new Error(`fork ${login}/awesome-dsh-plugin did not become ready in time; re-run later`);
  }
  try {
    await github('POST', `/repos/${login}/awesome-dsh-plugin/merge-upstream`, { token, body: { branch: 'main' } });
  } catch (error) {
    console.log(`[market] could not fast-forward the fork (${error.message}); continuing with its main branch`);
  }
  const mainRef = await github('GET', `/repos/${login}/awesome-dsh-plugin/git/ref/heads/main`, { token });
  const mainSha = mainRef.object.sha;
  try {
    await github('POST', `/repos/${login}/awesome-dsh-plugin/git/refs`, {
      token,
      body: { ref: `refs/heads/${branch}`, sha: mainSha },
    });
  } catch (error) {
    if (!(error instanceof GitHubError) || error.status !== 422) throw error;
    await github('PATCH', `/repos/${login}/awesome-dsh-plugin/git/refs/heads/${branch}`, {
      token,
      body: { sha: mainSha, force: true },
    });
  }

  // A stale branch may still carry the file from an old run; PUT needs its blob sha to replace it.
  const staleFile = await github('GET', `${contentsEndpoint}?ref=${encodeURIComponent(branch)}`, {
    token,
    allow404: true,
  });
  await github('PUT', contentsEndpoint, {
    token,
    body: {
      message: 'Add baiwusanyu-c/feishu-bug-doctor',
      content: Buffer.from(entry, 'utf8').toString('base64'),
      branch,
      ...(staleFile?.sha ? { sha: staleFile.sha } : {}),
    },
  });

  const pr = await github('POST', `/repos/${UPSTREAM}/pulls`, {
    token,
    body: {
      title: 'Add baiwusanyu-c/feishu-bug-doctor',
      head: `${login}:${branch}`,
      base: 'main',
      body: [
        'Adds `baiwusanyu-c/feishu-bug-doctor` to the catalog.',
        '',
        '- `package.json` declares `dsh.bundle` (`./cordis.patch.yml`) and the web `dsh.client` half.',
        '- Published on npm as `feishu-bug-doctor` (repository points back at this repo) with a release tarball attached to GitHub Releases.',
        '- Category `workflow`: overnight triage and next-morning acceptance for Feishu Project defects.',
        '- The repository has the `dsh-plugin` topic, a raster icon, and product screenshots declared in `screenshots.json`.',
        '',
        'This PR adds one file: `data/plugins/baiwusanyu-c__feishu-bug-doctor.yml`. READMEs are left to the generator.',
      ].join('\n'),
    },
  });
  console.log(`[market] opened catalog PR: ${pr.html_url}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || !options.command) {
    console.log(USAGE);
    return;
  }
  if (options.command === 'status') {
    const status = await catalogEntryExists();
    console.log(status.listed ? `[market] listed: ${status.url}` : '[market] not listed in awesome-dsh-plugin yet');
    return;
  }
  if (options.command === 'submit') {
    const token = options.token || process.env.DSH_MARKET_TOKEN || process.env.GH_TOKEN;
    await submit({ token, dryRun: options.dryRun });
    return;
  }
  throw new Error(`unknown command "${options.command}" (expected status or submit)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[market] ✗ ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
