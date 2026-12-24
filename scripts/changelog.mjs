#!/usr/bin/env node
/**
 * CHANGELOG.md + GitHub Release notes from Conventional Commits.
 *
 *   node scripts/changelog.mjs --unreleased
 *       Preview what landed since the last v* tag (stdout only).
 *
 *   node scripts/changelog.mjs --to v0.0.1-rc.2 --write --notes "$RUNNER_TEMP/release-notes.md"
 *       Used by .github/workflows/release.yml: prepend/replace the section for this version
 *       in CHANGELOG.md and write the same body for the GitHub Release.
 *
 * The script only depends on git and package.json; the range is explicit (`--to`, optional
 * `--from`), so it runs the same on the tagged commit and on a later main checkout. Re-running
 * for the same version replaces its section instead of duplicating it.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEADER = [
  '# Changelog',
  '',
  'All notable changes to this project are documented in this file. The format is based on',
  '[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to',
  '[Semantic Versioning](https://semver.org/spec/v2.0.0.html).',
  '',
  '',
].join('\n');

/** Conventional type -> section title, in the order sections are rendered. */
const SECTIONS = [
  ['feat', 'Features'],
  ['fix', 'Bug Fixes'],
  ['perf', 'Performance'],
  ['refactor', 'Refactoring'],
  ['docs', 'Documentation'],
  ['test', 'Tests'],
  ['build', 'Build System'],
  ['ci', 'Continuous Integration'],
  ['chore', 'Chores'],
  ['style', 'Styles'],
  ['revert', 'Reverts'],
];
const SECTION_TITLE = new Map([...SECTIONS, ['other', 'Other Changes']]);
const TYPE_ORDER = new Map([...SECTIONS.map(([type], index) => [type, index]), ['other', SECTIONS.length]]);
const CONVENTIONAL_RE = /^(?<type>[a-z]+)(?:\((?<scope>[^()]+)\))?(?<breaking>!)?:\s+(?<subject>.+)$/;

export const USAGE = [
  'Usage: node scripts/changelog.mjs [--unreleased] [--from <ref>] [--to <ref>]',
  '       [--version <label>] [--date YYYY-MM-DD] [--output CHANGELOG.md]',
  '       [--notes <file>] [--write] [--stdout]',
].join('\n');

export function parseArgs(argv) {
  const options = {
    unreleased: false,
    from: undefined,
    to: undefined,
    version: undefined,
    date: undefined,
    output: 'CHANGELOG.md',
    notes: undefined,
    write: false,
    stdout: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => argv[++index];
    if (arg === '--unreleased') options.unreleased = true;
    else if (arg === '--from') options.from = next();
    else if (arg.startsWith('--from=')) options.from = arg.slice('--from='.length);
    else if (arg === '--to') options.to = next();
    else if (arg.startsWith('--to=')) options.to = arg.slice('--to='.length);
    else if (arg === '--version') options.version = next();
    else if (arg.startsWith('--version=')) options.version = arg.slice('--version='.length);
    else if (arg === '--date') options.date = next();
    else if (arg.startsWith('--date=')) options.date = arg.slice('--date='.length);
    else if (arg === '--output') options.output = next();
    else if (arg.startsWith('--output=')) options.output = arg.slice('--output='.length);
    else if (arg === '--notes') options.notes = next();
    else if (arg.startsWith('--notes=')) options.notes = arg.slice('--notes='.length);
    else if (arg === '--write') options.write = true;
    else if (arg === '--stdout') options.stdout = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function git(args, { allowFailure = false } = {}) {
  try {
    // Capture stderr so `git describe` failing on the first release does not print a scary
    // "No names found" into the release log; the caller reports the fallback itself.
    return execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trimEnd();
  } catch (error) {
    if (allowFailure) return null;
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`git ${args.join(' ')} failed: ${message}`, { cause: error });
  }
}

/** `owner/repo` extracted from a package.json `repository` field. */
export function repositorySlug(repository) {
  const url = typeof repository === 'string' ? repository : (repository?.url ?? '');
  const match = String(url)
    .replace(/^git\+/, '')
    .match(/github\.com[:/]([^/]+)\/([^/#]+?)(?:\.git)?(?:[#/].*)?$/i);
  return match ? `${match[1]}/${match[2]}` : null;
}

/** Turn one commit into a conventional entry, or null when it is not a digestible commit. */
export function parseCommit(commit) {
  const subject = String(commit?.subject ?? '').trim();
  const match = CONVENTIONAL_RE.exec(subject);
  if (!match?.groups) return null;
  const type = match.groups.type;
  const scope = match.groups.scope?.trim() || '';
  // Internal requirement ids such as `[4008823823]` are commit-hook metadata, not public changelog copy.
  const text = match.groups.subject.trim().replace(/\s*\[\d{6,}\]\s*$/, '');
  if (type === 'chore' && scope === 'release') return null;
  if (type === 'docs' && scope === 'changelog') return null;
  return {
    hash: String(commit.hash ?? ''),
    type: SECTION_TITLE.has(type) ? type : 'other',
    scope,
    subject: text,
    breaking: Boolean(match.groups.breaking) || /BREAKING[ -]CHANGE:/.test(String(commit.body ?? '')),
    author: commit.author ?? '',
    date: commit.date ?? '',
  };
}

function sortEntries(entries) {
  if (entries.some((entry) => !/^[0-9a-f]{7,40}$/i.test(entry.hash))) return entries;
  return [...entries].sort((a, b) => {
    const typeDelta = TYPE_ORDER.get(a.type) - TYPE_ORDER.get(b.type);
    if (typeDelta !== 0) return typeDelta;
    const scopeDelta = (a.scope || '').localeCompare(b.scope || '');
    return scopeDelta !== 0 ? scopeDelta : 0;
  });
}

/** Render the Markdown for one release section. */
export function renderReleaseSection({ version, date, fromTag, toTag, commits = [], repository }) {
  const entries = commits.map(parseCommit).filter(Boolean);
  const lines = [];
  if (version === 'Unreleased') {
    const compare = fromTag ? `https://github.com/${repository}/compare/${fromTag}...HEAD` : null;
    lines.push(compare ? `## [Unreleased](${compare})` : '## Unreleased');
  } else if (fromTag && repository && toTag) {
    lines.push(`## [${version}](https://github.com/${repository}/compare/${fromTag}...${toTag}) (${date})`);
  } else {
    lines.push(`## ${version} (${date})`);
  }
  lines.push('');

  const breaking = sortEntries(entries.filter((entry) => entry.breaking));
  if (breaking.length > 0) {
    lines.push('### Breaking Changes', '');
    for (const entry of breaking) lines.push(bullet(entry, repository));
    lines.push('');
  }

  for (const [type, title] of SECTIONS) {
    const group = sortEntries(entries.filter((entry) => entry.type === type));
    if (group.length === 0) continue;
    lines.push(`### ${title}`, '');
    for (const entry of group) lines.push(bullet(entry, repository));
    lines.push('');
  }

  const other = sortEntries(entries.filter((entry) => entry.type === 'other'));
  if (other.length > 0) {
    lines.push('### Other Changes', '');
    for (const entry of other) lines.push(bullet(entry, repository));
    lines.push('');
  }

  if (entries.length === 0) {
    lines.push('_No conventional commits in this release._', '');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

function bullet(entry, repository) {
  const scope = entry.scope ? `**${entry.scope}:** ` : '';
  const short = entry.hash.slice(0, 7);
  const link =
    entry.hash && repository
      ? ` ([${short}](https://github.com/${repository}/commit/${entry.hash}))`
      : entry.hash
        ? ` (${short})`
        : '';
  return `- ${scope}${entry.subject}${link}`;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Insert (or replace) the section for `version` in an existing CHANGELOG.md body. */
export function upsertChangelogSection(existing, section, version) {
  const body = String(existing ?? '').replace(/\r\n/g, '\n');
  const trimmed = section.trimEnd();
  if (!body.trim()) return `${HEADER}${trimmed}\n`;
  const startRe = new RegExp(`^## (?:\\[?v?${escapeRegExp(version)}\\]?)(?:\\s|\\(|$)`, 'm');
  const match = startRe.exec(body);
  if (match) {
    const start = match.index;
    const rest = body.slice(start);
    const next = rest.indexOf('\n## ', 3);
    const end = next === -1 ? body.length : start + next + 1;
    return `${body.slice(0, start)}${trimmed}\n${next === -1 ? '' : `\n${body.slice(end)}`}`.replace(/\n{3,}/g, '\n\n');
  }
  const firstSection = body.indexOf('\n## ');
  if (firstSection !== -1) {
    return `${body.slice(0, firstSection + 1)}${trimmed}\n\n${body.slice(firstSection + 1)}`.replace(/\n{3,}/g, '\n\n');
  }
  return `${body.trimEnd()}\n\n${trimmed}\n`;
}

export function collectCommits({ from, to }) {
  const format = '%H%x1f%s%x1f%an%x1f%ad%x1f%b%x1e';
  const range = from ? `${from}..${to}` : to;
  const raw = git(['log', '--first-parent', `--format=${format}`, '--date=short', range]);
  return raw
    .split('\x1e')
    .map((record) => record.replace(/^\n+/, ''))
    .filter(Boolean)
    .map((record) => {
      const [hash, subject, author, date, ...body] = record.split('\x1f');
      return { hash, subject, author, date, body: body.join('\x1f') };
    });
}

function previousTagFor(to) {
  return git(['describe', '--tags', '--abbrev=0', '--match', 'v*', `${to}^`], { allowFailure: true });
}

function commitDate(ref) {
  return git(['log', '-1', '--format=%ad', '--date=short', ref], { allowFailure: true });
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const repository = repositorySlug(manifest.repository) ?? 'baiwusanyu-c/feishu-bug-doctor';

  const to = options.to ?? (options.unreleased ? 'HEAD' : `v${manifest.version}`);
  const version = options.version ?? (options.unreleased ? 'Unreleased' : to.replace(/^v/, ''));
  const from = options.from === undefined ? previousTagFor(to) : options.from || null;
  const date = options.date ?? (options.unreleased ? today() : (commitDate(to) ?? today()));
  const commits = collectCommits({ from, to });
  const section = renderReleaseSection({ version, date, fromTag: from, toTag: to, commits, repository });

  if (options.write) {
    const target = path.resolve(ROOT, options.output);
    const existing = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    const next = upsertChangelogSection(existing, section, version);
    if (next === existing) {
      console.log(`[changelog] ${options.output} already up to date for ${version}`);
    } else {
      fs.writeFileSync(target, next, 'utf8');
      console.log(
        `[changelog] updated ${options.output} — ${version} (${commits.length} commits, from ${from ?? 'the beginning'})`,
      );
    }
  }
  if (options.notes) {
    fs.mkdirSync(path.dirname(path.resolve(ROOT, options.notes)), { recursive: true });
    fs.writeFileSync(path.resolve(ROOT, options.notes), section, 'utf8');
    console.log(`[changelog] wrote release notes ${options.notes}`);
  }
  if (options.stdout || (!options.write && !options.notes)) process.stdout.write(section);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[changelog] ✗ ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exit(1);
  }
}
