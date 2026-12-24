import { describe, expect, it } from 'vitest';
import {
  parseArgs as parseChangelogArgs,
  parseCommit,
  renderReleaseSection,
  repositorySlug,
  upsertChangelogSection,
} from '../../scripts/changelog.mjs';
import {
  checkReleaseTag,
  normalizeTag,
  npmDistTag,
  unexpectedWorkingTreeLines,
} from '../../scripts/release-verify.mjs';
import {
  parsePackOutput,
  validateClientBundle,
  validatePackedFiles,
  validatePatch,
} from '../../scripts/verify-package.mjs';

describe('release-verify', () => {
  it('accepts v-prefixed tags and refs/tags/ form only when they match package.json', () => {
    expect(normalizeTag('refs/tags/v1.2.3')).toBe('v1.2.3');
    expect(checkReleaseTag('1.2.3', 'v1.2.3')).toMatchObject({ ok: true, expected: 'v1.2.3' });
    expect(checkReleaseTag('1.2.3', 'refs/tags/v1.2.3').ok).toBe(true);
    expect(checkReleaseTag('1.2.3', '1.2.3').ok).toBe(false);
    expect(checkReleaseTag('1.2.3', 'v1.2.4').ok).toBe(false);
  });

  it('publishes release candidates to latest so dsh and dsh-market default installs resolve', () => {
    expect(npmDistTag('0.0.1-rc.1')).toBe('latest');
    expect(npmDistTag('1.0.0')).toBe('latest');
  });

  it('allows only the package.json bump in the local preflight, as bumpp 12 does not check the tree', () => {
    expect(unexpectedWorkingTreeLines('')).toEqual([]);
    expect(unexpectedWorkingTreeLines(' M package.json\n')).toEqual([]);
    expect(unexpectedWorkingTreeLines(' M package.json\n')).toEqual([]);
    expect(
      unexpectedWorkingTreeLines(' M package.json\n?? scripts/release-verify.mjs\n M src/host/service.js\n'),
    ).toEqual(['?? scripts/release-verify.mjs', ' M src/host/service.js']);
    expect(unexpectedWorkingTreeLines('M  package.json\n')).toEqual(['M  package.json']);
  });
});

describe('changelog', () => {
  const repository = 'baiwusanyu-c/feishu-bug-doctor';
  const commits = [
    { hash: '1111111aaaaaaa', subject: 'feat(host): add nightly scheduler', body: '' },
    { hash: '2222222bbbbbbb', subject: 'fix(ui): keep drawer open after accept', body: '' },
    { hash: '3333333ccccccc', subject: 'feat!: drop node 20', body: '' },
    { hash: '4444444ddddddd', subject: 'chore(release): v0.0.1-rc.1', body: '' },
    { hash: '5555555eeeeeee', subject: 'docs(changelog): v0.0.1-rc.1', body: '' },
    { hash: '6666666fffffff', subject: 'Merge pull request #12 from someone/feature', body: '' },
    { hash: '7777777ggggggg', subject: 'chore(deps): bump vitest', body: '' },
  ];

  it('extracts owner/repo from the package.json repository field', () => {
    expect(repositorySlug({ type: 'git', url: 'git+https://github.com/baiwusanyu-c/feishu-bug-doctor.git' })).toBe(
      repository,
    );
    expect(repositorySlug('https://github.com/baiwusanyu-c/feishu-bug-doctor')).toBe(repository);
    expect(repositorySlug('https://gitlab.com/a/b')).toBeNull();
  });

  it('parses conventional commits and skips release/changelog/merge noise', () => {
    expect(parseCommit(commits[0])).toMatchObject({ type: 'feat', scope: 'host', breaking: false });
    expect(parseCommit(commits[1])).toMatchObject({
      type: 'fix',
      scope: 'ui',
      subject: 'keep drawer open after accept',
    });
    expect(parseCommit(commits[2])).toMatchObject({ type: 'feat', breaking: true });
    expect(parseCommit(commits[3])).toBeNull();
    expect(parseCommit(commits[4])).toBeNull();
    expect(parseCommit(commits[5])).toBeNull();
    expect(parseCommit(commits[6])).toMatchObject({ type: 'chore', scope: 'deps' });
    expect(
      parseCommit({
        hash: 'a',
        subject: 'fix: honour BREAKING CHANGE: in body',
        body: 'BREAKING CHANGE: config moved',
      }),
    ).toMatchObject({
      type: 'fix',
      breaking: true,
    });
    expect(parseCommit({ hash: 'b', subject: 'wip: odd type' })).toMatchObject({ type: 'other' });
    expect(
      parseCommit({ hash: 'c', subject: 'docs: add README, CONTRIBUTING, and license[4008823823]' }),
    ).toMatchObject({
      subject: 'add README, CONTRIBUTING, and license',
    });
  });

  it('renders grouped sections with a compare link, breaking changes and commit links', () => {
    const section = renderReleaseSection({
      version: '0.0.2',
      date: '2026-12-24',
      fromTag: 'v0.0.1',
      toTag: 'v0.0.2',
      commits,
      repository,
    });
    expect(section).toContain(
      '## [0.0.2](https://github.com/baiwusanyu-c/feishu-bug-doctor/compare/v0.0.1...v0.0.2) (2026-12-24)',
    );
    expect(section).toContain('### Breaking Changes');
    expect(section).toContain('- drop node 20');
    expect(section).toContain('### Features');
    expect(section).toContain('- **host:** add nightly scheduler');
    expect(section).toContain('### Bug Fixes');
    expect(section).toContain('[1111111](https://github.com/baiwusanyu-c/feishu-bug-doctor/commit/1111111aaaaaaa)');
    expect(section).toContain('### Chores');
    expect(section).not.toContain('chore(release)');
    expect(section).not.toContain('Merge pull request');
  });

  it('renders an initial release without a previous tag and an Unreleased preview', () => {
    const initial = renderReleaseSection({
      version: '0.0.1-rc.1',
      date: '2026-12-24',
      fromTag: null,
      toTag: null,
      commits: [commits[0]],
      repository,
    });
    expect(initial).toContain('## 0.0.1-rc.1 (2026-12-24)');
    expect(initial).not.toContain('compare/');
    const unreleased = renderReleaseSection({
      version: 'Unreleased',
      date: '2026-12-24',
      fromTag: 'v0.0.1',
      toTag: 'HEAD',
      commits: [],
      repository,
    });
    expect(unreleased).toContain(
      '## [Unreleased](https://github.com/baiwusanyu-c/feishu-bug-doctor/compare/v0.0.1...HEAD)',
    );
    expect(unreleased).toContain('_No conventional commits in this release._');
  });

  it('creates a CHANGELOG with a header and inserts new sections newest first', () => {
    const section = renderReleaseSection({
      version: '0.0.2',
      date: '2026-12-24',
      fromTag: 'v0.0.1',
      toTag: 'v0.0.2',
      commits: [commits[0]],
      repository,
    });
    const created = upsertChangelogSection('', section, '0.0.2');
    expect(created.startsWith('# Changelog\n')).toBe(true);
    expect(created).toContain('Keep a Changelog');
    expect(created).toContain('## [0.0.2]');
    const next = upsertChangelogSection(created, section, '0.0.2');
    expect(next).toBe(created);
    const newer = renderReleaseSection({
      version: '0.0.3',
      date: '2026-12-25',
      fromTag: 'v0.0.2',
      toTag: 'v0.0.3',
      commits: [commits[1]],
      repository,
    });
    const prepended = upsertChangelogSection(created, newer, '0.0.3');
    expect(prepended.indexOf('## [0.0.3]')).toBeLessThan(prepended.indexOf('## [0.0.2]'));
    expect(prepended).toContain('### Bug Fixes');
    expect(prepended.match(/## \[0\.0\.2\]/g)).toHaveLength(1);
  });

  it('replaces an existing version section in place instead of duplicating it', () => {
    const older = renderReleaseSection({
      version: '0.0.1',
      date: '2026-12-20',
      fromTag: null,
      toTag: null,
      commits: [commits[0]],
      repository,
    });
    const current = renderReleaseSection({
      version: '0.0.2',
      date: '2026-12-24',
      fromTag: 'v0.0.1',
      toTag: 'v0.0.2',
      commits: [commits[1]],
      repository,
    });
    const first = upsertChangelogSection(upsertChangelogSection('', older, '0.0.1'), current, '0.0.2');
    const regenerated = renderReleaseSection({
      version: '0.0.2',
      date: '2026-12-24',
      fromTag: 'v0.0.1',
      toTag: 'v0.0.2',
      commits: [commits[0], commits[1], commits[6]],
      repository,
    });
    const replaced = upsertChangelogSection(first, regenerated, '0.0.2');
    expect(replaced).toContain('### Features');
    expect(replaced.match(/## \[0\.0\.2\]/g)).toHaveLength(1);
    expect(replaced).toContain('## 0.0.1 (2026-12-20)');
    expect(replaced).toContain('### Chores');
  });

  it('keeps the default CLI invocation read-only and accepts the release flags', () => {
    expect(parseChangelogArgs([])).toMatchObject({ write: false, stdout: false, output: 'CHANGELOG.md' });
    expect(parseChangelogArgs(['--unreleased'])).toMatchObject({ unreleased: true });
    expect(parseChangelogArgs(['--to', 'v0.0.2', '--write', '--notes', 'notes.md'])).toMatchObject({
      to: 'v0.0.2',
      write: true,
      notes: 'notes.md',
    });
  });
});

describe('verify-package', () => {
  it('finds npm pack JSON after lifecycle log noise', () => {
    const stdout = [
      'Lockfile is up to date',
      '[build-client] wrote dist/client.js',
      '[',
      '  { "filename": "feishu-bug-doctor-0.0.1-rc.1.tgz", "size": 1, "unpackedSize": 2, "files": [{ "path": "index.js" }] }',
      ']',
      '',
    ].join('\n');
    expect(parsePackOutput(stdout)).toMatchObject({ filename: 'feishu-bug-doctor-0.0.1-rc.1.tgz' });
    expect(() => parsePackOutput('no json here')).toThrow(/npm pack JSON/);
  });

  it('requires runtime files and rejects source, tests, maps and archives', () => {
    expect(validatePackedFiles(['index.js', 'dist/client.js'], ['index.js', 'dist/client.js'])).toEqual([]);
    expect(validatePackedFiles(['index.js'], ['index.js', 'src/host/service.js'])).toContain(
      'missing required runtime file: src/host/service.js',
    );
    const errors = validatePackedFiles([
      'index.js',
      'tests/host/flow.test.js',
      'src/client/App.tsx',
      'dist/client.js.map',
      'debug.tgz',
    ]);
    expect(errors.some((line) => line.includes('tests/host/flow.test.js'))).toBe(true);
    expect(errors.some((line) => line.includes('src/client/App.tsx'))).toBe(true);
    expect(errors.some((line) => line.includes('dist/client.js.map'))).toBe(true);
    expect(errors.some((line) => line.includes('debug.tgz'))).toBe(true);
  });

  it('verifies the client bundle module id equals the package name', () => {
    const good = '/* x */\nwindow.__ModuleLoader__.load({\n  id: "feishu-bug-doctor",\n  factory(require) {}\n});';
    expect(validateClientBundle(good, 'feishu-bug-doctor')).toEqual([]);
    expect(validateClientBundle('export const x = 1', 'feishu-bug-doctor').length).toBeGreaterThan(0);
    expect(
      validateClientBundle(good.replace('feishu-bug-doctor', 'other'), 'feishu-bug-doctor').length,
    ).toBeGreaterThan(0);
    expect(validateClientBundle(`${good}\n/* @local/feishu-bug-doctor */`, 'feishu-bug-doctor').length).toBeGreaterThan(
      0,
    );
  });

  it('parses the cordis patch and checks its row name against the package name', () => {
    const patch = "- insert:\n    - id: feishu-bug-doctor\n      name: 'feishu-bug-doctor'\n";
    expect(validatePatch(patch, 'feishu-bug-doctor')).toEqual([]);
    expect(validatePatch(patch, 'other-name').join('\n')).toMatch(/does not equal package\.json name/);
    expect(validatePatch('not: [valid', 'feishu-bug-doctor').join('\n')).toMatch(/not valid YAML/);
    expect(validatePatch('- insert: []', 'feishu-bug-doctor').join('\n')).toMatch(/inserts no plugin rows/);
  });
});
