#!/usr/bin/env node
/**
 * Release preflight: the git tag, package.json version and npm dist-tag must agree.
 *
 * Local (bumpp runs this through `execute` after bumping, before commit/tag):
 *   node scripts/release-verify.mjs
 *
 * CI (release.yml, checked out at the pushed tag):
 *   node scripts/release-verify.mjs --tag v0.0.1-rc.1 --require-main --github-output
 *
 * npm dist-tag: every release, including `-rc.N`, is published under `latest`. The project is
 * still a release candidate and both `dsh plugin add feishu-bug-doctor` (without a version)
 * and the awesome-dsh-plugin/dsh-market npm probe resolve `dist-tags.latest`; publishing an
 * rc only under `next` would make the default install and the market's npm mapping point at
 * nothing. Pin `feishu-bug-doctor@<version>` when a specific build is needed.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import semver from 'semver';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = 'Usage: node scripts/release-verify.mjs [--tag <vX.Y.Z>] [--require-main] [--github-output]';

/** Strip a `refs/tags/` prefix and surrounding whitespace from a tag name. */
export function normalizeTag(tag) {
  return String(tag ?? '')
    .trim()
    .replace(/^refs\/tags\//, '');
}

/** The only tag this version may be released under. */
export function releaseTagFor(version) {
  return `v${version}`;
}

/** Compare the pushed tag with package.json's version without throwing. */
export function checkReleaseTag(version, tag) {
  const normalized = normalizeTag(tag);
  const expected = releaseTagFor(version);
  return { ok: normalized === expected, normalized, expected };
}

/**
 * The npm dist-tag a version is published under. Intentionally always `latest` for now:
 * `dsh plugin add <name>` and dsh-market's npm probe both read dist-tags.latest, and this
 * pre-1.0 project only ships release candidates (see the file header).
 */
export function npmDistTag() {
  return 'latest';
}

/**
 * `bumpp` 12 bumps from whatever is in the working tree without checking it. `release:verify`
 * runs as bumpp's `execute` hook after the bump, so exactly one change — the unstaged
 * package.json bump — is expected; anything else would ship untested/uncommitted code.
 * Returns the porcelain lines that are not that single allowed change.
 */
export function unexpectedWorkingTreeLines(statusOutput) {
  return String(statusOutput ?? '')
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((line) => !/^ M package\.json$/.test(line));
}

export function parseArgs(argv) {
  const options = { tag: undefined, requireMain: false, githubOutput: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--tag') options.tag = argv[++index];
    else if (arg.startsWith('--tag=')) options.tag = arg.slice('--tag='.length);
    else if (arg === '--require-main') options.requireMain = true;
    else if (arg === '--github-output') options.githubOutput = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = manifest.version;
  if (typeof version !== 'string' || !semver.valid(version)) {
    throw new Error(`package.json has no valid SemVer version (got ${JSON.stringify(version)})`);
  }

  const fromEnv = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined;
  const wantedTag = options.tag ?? fromEnv;
  let tag = releaseTagFor(version);

  if (!wantedTag) {
    // Local preflight (also executed by bumpp after it bumps package.json, before commit/tag).
    let status = '';
    try {
      status = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
    } catch {
      /* not a git checkout — nothing to check */
    }
    const unexpected = unexpectedWorkingTreeLines(status);
    if (unexpected.length > 0) {
      throw new Error(
        `working tree has changes outside the package.json bump: ${unexpected.slice(0, 8).join(', ')}${
          unexpected.length > 8 ? ` (+${unexpected.length - 8} more)` : ''
        }. Commit or stash them before releasing; CI only accepts the committed code.`,
      );
    }
    let branch = '';
    try {
      branch = execFileSync('git', ['branch', '--show-current'], { cwd: ROOT, encoding: 'utf8' }).trim();
    } catch {
      /* ignore */
    }
    if (branch !== 'main') {
      console.warn(
        `[release] warning: current branch is "${branch || 'detached HEAD'}", not main — release from main.`,
      );
    }
  }

  if (wantedTag) {
    const check = checkReleaseTag(version, wantedTag);
    if (!check.ok) {
      throw new Error(
        `tag "${check.normalized}" does not match package.json version "${version}" (expected "${check.expected}")`,
      );
    }
    tag = check.normalized;
  }

  if (options.requireMain) {
    if (!wantedTag) throw new Error('--require-main needs a tag (--tag or a tag push environment)');
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/main'], { cwd: ROOT, stdio: 'ignore' });
    } catch {
      throw new Error(`tag ${tag} does not point to a commit reachable from origin/main — merge it to main first`);
    }
  }

  const prerelease = semver.prerelease(version) !== null;
  const npmTag = npmDistTag(version);
  const facts = { version, tag, prerelease: String(prerelease), npm_tag: npmTag };

  if (options.githubOutput) {
    if (!process.env.GITHUB_OUTPUT) throw new Error('--github-output requires GITHUB_OUTPUT to be set');
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `${Object.entries(facts)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')}\n`,
    );
  }

  console.log(`[release] ${manifest.name ?? 'package'}@${version}`);
  console.log(
    `[release] tag ${tag} matches package.json${options.requireMain ? ' and is reachable from origin/main' : ''}`,
  );
  console.log(`[release] npm dist-tag: ${npmTag}${prerelease ? ' (prerelease)' : ''}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[release] ✗ ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exit(1);
  }
}
