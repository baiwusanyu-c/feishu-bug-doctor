// @vitest-environment node
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { GitOps, GitError, parseNameStatusZ } from '../../src/host/git.js';
import { validateCommitMessage, normalizeCommitMessage, CO_AUTHOR_TRAILER } from '../../src/host/phases/commit.js';
import { BugDoctorError } from '../../src/host/errors.js';
import { makeTempDir } from './helpers.js';

/** Build a fake execFileImpl from ordered route rules. */
function createExec(routes) {
  const calls = [];
  const exec = async (file, args, options) => {
    calls.push({ file, args, options });
    const key = args.join(' ');
    for (const route of routes) {
      const matched =
        typeof route.match === 'function'
          ? route.match({ file, args, key })
          : route.match instanceof RegExp
            ? route.match.test(key)
            : key.includes(route.match);
      if (!matched) continue;
      if (route.fail) {
        const error = new Error(route.stderr || 'command failed');
        error.code = route.code ?? 1;
        error.stdout = route.stdout ?? '';
        error.stderr = route.stderr ?? 'command failed';
        throw error;
      }
      return { stdout: route.stdout ?? '', stderr: route.stderr ?? '' };
    }
    const error = new Error(`unexpected exec: ${file} ${key}`);
    error.stderr = error.message;
    error.code = 127;
    throw error;
  };
  return { exec, calls };
}

describe('commit message validation & amend fallback', () => {
  const trailer = CO_AUTHOR_TRAILER;
  it('accepts a compliant subject + trailer', () => {
    const result = validateCommitMessage({
      subject: 'fix(report): 修复表格分页错位[712374811]',
      body: `修复说明\n\n${trailer}`,
      requirementId: '712374811',
    });
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({ subjectOk: true, trailerOk: true, requirementIdOk: true, problems: [] });
  });

  it('rejects missing requirement id, wrong scope format, missing trailer, and wrong requirement id', () => {
    expect(
      validateCommitMessage({
        subject: 'fix(report): 修复分页[712374811]',
        body: 'no trailer',
        requirementId: '712374811',
      }).ok,
    ).toBe(false);
    expect(
      validateCommitMessage({ subject: 'fix(report): 修复分页', body: trailer, requirementId: '712374811' }).ok,
    ).toBe(false);
    expect(validateCommitMessage({ subject: 'feat(report): x[712374811]', body: trailer }).ok).toBe(false);
    expect(
      validateCommitMessage({ subject: 'fix(report): 修复[700000000]', body: trailer, requirementId: '712374811' }).ok,
    ).toBe(false);
    expect(validateCommitMessage({ subject: 'fix: x[712374811]', body: trailer }).ok).toBe(false);
    const wrongReq = validateCommitMessage({
      subject: 'fix(ui): 修复[700000000]',
      body: trailer,
      requirementId: '712374811',
    });
    expect(wrongReq.ok).toBe(false);
    expect(wrongReq.problems.join(' ')).toContain('712374811');
  });

  it('normalizeCommitMessage fixes the subject and appends the trailer / requirement id', () => {
    const fixed = normalizeCommitMessage({
      subject: '修复了一些问题',
      body: '随手备注',
      requirementId: '712374811',
      bugId: '8001',
    });
    expect(fixed.subject).toBe('fix(bug): 修复了一些问题[712374811]');
    expect(fixed.body.endsWith(trailer)).toBe(true);
    expect(validateCommitMessage({ ...fixed, requirementId: '712374811' }).ok).toBe(true);

    const replaced = normalizeCommitMessage({
      subject: 'fix(ui): 修复表格[700000000]',
      body: `说明\n\n${trailer}`,
      requirementId: '712374811',
    });
    expect(replaced.subject).toBe('fix(ui): 修复表格[712374811]');
    // trailer was already present; it stays the final line exactly once
    expect(replaced.body.endsWith(trailer)).toBe(true);
    expect(replaced.body.split(trailer).length - 1).toBe(1);

    const empty = normalizeCommitMessage({ subject: '', body: '', requirementId: '712374811', bugId: '8001' });
    expect(empty.subject).toBe('fix(bug): 修复缺陷 #8001[712374811]');
    expect(validateCommitMessage({ ...empty, requirementId: '712374811' }).ok).toBe(true);
  });
});

describe('requirement-id suffix toggle', () => {
  const trailer = CO_AUTHOR_TRAILER;

  it('accepts a plain fix(<scope>): subject only when requireRequirementId is off', () => {
    const body = `修复说明\n\n${trailer}`;
    const plain = 'fix(report): 修复表格分页错位';
    expect(validateCommitMessage({ subject: plain, body, requirementId: '712374811' }).ok).toBe(false);
    const off = validateCommitMessage({
      subject: plain,
      body,
      requirementId: '712374811',
      requireRequirementId: false,
    });
    expect(off.ok).toBe(true);
    expect(off).toMatchObject({ subjectOk: true, trailerOk: true, requirementIdOk: true, problems: [] });
    expect(validateCommitMessage({ subject: plain, body: 'no trailer', requireRequirementId: false }).ok).toBe(false);
    expect(validateCommitMessage({ subject: 'feat(report): x', body, requireRequirementId: false }).ok).toBe(false);
  });

  it('does not append or replace the requirement-id suffix while the toggle is off', () => {
    const fixed = normalizeCommitMessage({
      subject: '修复了一些问题',
      body: '',
      requirementId: '712374811',
      bugId: '8001',
      requireRequirementId: false,
    });
    expect(fixed.subject).toBe('fix(bug): 修复了一些问题');
    expect(fixed.body.endsWith(trailer)).toBe(true);
    expect(validateCommitMessage({ ...fixed, requirementId: '712374811', requireRequirementId: false }).ok).toBe(true);

    const kept = normalizeCommitMessage({
      subject: 'fix(ui): 修复表格[700000000]',
      body: `说明\n\n${trailer}`,
      requirementId: '712374811',
      requireRequirementId: false,
    });
    expect(kept.subject).toBe('fix(ui): 修复表格[700000000]');
  });
});

describe('GitOps probe', () => {
  it('parses toplevel, remote URL, default branch, branches, and routes the platform', async () => {
    const repoDir = await makeTempDir('fbd-git-');
    const { exec, calls } = createExec([
      { match: 'rev-parse --show-toplevel', stdout: `${repoDir}\n` },
      {
        match: 'remote get-url origin',
        stdout: 'https://codeup.aliyun.com/6489c0a1d2963c5649be4bc5/bigdata/Frontend/demo-app.git\n',
      },
      { match: 'ls-remote --heads origin', stdout: 'abc\trefs/heads/main\ndef\trefs/heads/feature/x\n' },
      { match: 'symbolic-ref --quiet --short refs/remotes/origin/HEAD', stdout: 'origin/main\n' },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    const probe = await git.probe(repoDir);
    expect(probe).toMatchObject({
      path: path.resolve(repoDir),
      toplevel: path.resolve(repoDir),
      title: path.basename(repoDir),
      defaultBranch: 'main',
      remoteHost: 'codeup.aliyun.com',
      platform: 'yunxiao',
      orgId: '6489c0a1d2963c5649be4bc5',
      repo: 'bigdata/Frontend/demo-app',
    });
    expect(probe.branches).toEqual(['main', 'feature/x']);
    expect(calls.some((c) => c.args.includes('ls-remote'))).toBe(true);
  });

  it('non-git directory -> not_git_repo; missing path -> invalid_path', async () => {
    const repoDir = await makeTempDir('fbd-git-');
    const { exec } = createExec([
      { match: 'rev-parse --is-inside-work-tree', fail: true, stderr: 'not a git repository' },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    await expect(git.probe(repoDir)).rejects.toMatchObject({ code: 'not_git_repo' });
    await expect(git.probe(path.join(repoDir, 'nope'))).rejects.toMatchObject({ code: 'invalid_path' });
  });

  it('lsRemoteHeads / remoteBranchExists / defaultBranch fallback via ls-remote --symref', async () => {
    const repoDir = await makeTempDir('fbd-git-');
    const { exec } = createExec([
      { match: 'ls-remote --heads origin refs/heads/feature/x', stdout: 'abc\trefs/heads/feature/x\n' },
      { match: 'ls-remote --heads origin refs/heads/missing', stdout: '' },
      { match: 'symbolic-ref --quiet --short refs/remotes/origin/HEAD', fail: true },
      { match: 'ls-remote --symref origin HEAD', stdout: 'ref: refs/heads/develop\tHEAD\nabc\tHEAD\n' },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    expect(await git.remoteBranchExists(repoDir, 'feature/x')).toBe(true);
    expect(await git.remoteBranchExists(repoDir, 'missing')).toBe(false);
    expect(await git.defaultBranchOf(repoDir)).toBe('develop');
  });

  it('lsRemoteHeads lists every head for the branch-refresh path, trimming ref names', async () => {
    const repoDir = await makeTempDir('fbd-git-');
    const { exec } = createExec([
      {
        match: 'ls-remote --heads origin',
        stdout: 'aaa\trefs/heads/main\nbbb\trefs/heads/dev-v2.8 \nccc\trefs/heads/feature/x\n',
      },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    expect(await git.lsRemoteHeads(repoDir)).toEqual(['main', 'dev-v2.8', 'feature/x']);
  });
});

describe('GitOps worktrees (fake exec, never shells out)', () => {
  it('ensureWorktree creates fix/bug-<id> from origin/<developmentBranch> via array args', async () => {
    const base = await makeTempDir('fbd-git-');
    const repoDir = path.join(base, 'demo-app');
    const root = path.join(base, '.fbd-worktrees');
    const wt = path.join(root, 'demo-app', 'wt-bug-8001');
    const { exec, calls } = createExec([
      { match: 'worktree prune', stdout: '' },
      { match: 'show-ref --verify --quiet refs/heads/fix/bug-8001', fail: true },
      { match: 'ls-remote --heads origin refs/heads/fix/bug-8001', stdout: '' },
      { match: 'fetch origin feature/x', stdout: '' },
      { match: 'show-ref --verify --quiet refs/remotes/origin/feature/x', stdout: '' },
      {
        match: (m) =>
          m.key.includes('worktree add') && m.key.includes('fix/bug-8001') && m.key.includes('origin/feature/x'),
        stdout: '',
      },
    ]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });
    const project = { path: repoDir, title: 'demo-app', defaultBranch: 'main' };
    const requirement = { developmentBranch: 'feature/x', workItemId: '712374811' };
    const result = await git.ensureWorktree({ project, bug: { bugId: '8001' }, requirement });
    expect(result).toMatchObject({ worktree: wt, branch: 'fix/bug-8001', reused: false, baseBranch: 'feature/x' });
    const addCall = calls.find((c) => c.args.includes('worktree') && c.args.includes('add'));
    expect(addCall.args).toEqual(['-C', repoDir, 'worktree', 'add', wt, '-b', 'fix/bug-8001', 'origin/feature/x']);
    expect(addCall.file).toBe('git');
    // never a shell string: every arg is a distinct array element
    expect(addCall.args.every((a) => typeof a === 'string')).toBe(true);
  });

  it('ensureWorktree reuses an existing worktree (no add call)', async () => {
    const base = await makeTempDir('fbd-git-');
    const repoDir = path.join(base, 'demo-app');
    const root = path.join(base, '.fbd-worktrees');
    const wt = path.join(root, 'demo-app', 'wt-bug-8001');
    const fs = await import('node:fs/promises');
    await fs.mkdir(wt, { recursive: true });
    const { exec, calls } = createExec([
      { match: (m) => m.key.includes(wt) && m.key.includes('rev-parse --show-toplevel'), stdout: `${wt}\n` },
      { match: (m) => m.key.includes(wt) && m.key.includes('rev-parse --abbrev-ref HEAD'), stdout: 'fix/bug-8001\n' },
    ]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });
    const result = await git.ensureWorktree({
      project: { path: repoDir, title: 'demo-app' },
      bug: { bugId: '8001', worktree: wt },
      requirement: { developmentBranch: 'feature/x' },
    });
    expect(result).toMatchObject({ worktree: wt, branch: 'fix/bug-8001', reused: true });
    expect(calls.some((c) => c.args.includes('add'))).toBe(false);
  });

  it('ensureWorktree refuses to adopt a different checked-out branch when reusing a worktree', async () => {
    const base = await makeTempDir('fbd-git-');
    const repoDir = path.join(base, 'demo-app');
    const root = path.join(base, '.fbd-worktrees');
    const wt = path.join(root, 'demo-app', 'wt-bug-8001');
    const fs = await import('node:fs/promises');
    await fs.mkdir(wt, { recursive: true });
    const { exec } = createExec([
      { match: (m) => m.key.includes(wt) && m.key.includes('rev-parse --show-toplevel'), stdout: `${wt}\n` },
      { match: (m) => m.key.includes(wt) && m.key.includes('rev-parse --abbrev-ref HEAD'), stdout: 'fix/bug-9999\n' },
    ]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });
    await expect(
      git.ensureWorktree({
        project: { path: repoDir, title: 'demo-app' },
        bug: { bugId: '8001', worktree: wt },
        requirement: { developmentBranch: 'feature/x' },
      }),
    ).rejects.toMatchObject({ code: 'worktree_branch_mismatch' });
  });

  it('write guards: amendCommit/merge refuse cwd outside the plugin worktrees root', async () => {
    const base = await makeTempDir('fbd-git-');
    const repoDir = path.join(base, 'demo-app');
    const root = path.join(base, '.fbd-worktrees');
    const { exec, calls } = createExec([]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });
    const project = { path: repoDir, title: 'demo-app' };
    await expect(git.amendCommit({ worktree: repoDir, project, subject: 'x', body: 'y' })).rejects.toBeInstanceOf(
      BugDoctorError,
    );
    await expect(git.amendCommit({ worktree: repoDir, project, subject: 'x', body: 'y' })).rejects.toMatchObject({
      code: 'unsafe_cwd',
    });
    await expect(
      git.mergeIntoAcceptance({
        project,
        acceptance: { worktree: path.join(base, 'escaped-acc') },
        bugBranch: 'fix/bug-1',
        bugId: '1',
        requirementId: '712374811',
      }),
    ).rejects.toMatchObject({ code: 'unsafe_cwd' });
    expect(calls).toHaveLength(0);
    // a proper worktree path is accepted
    const goodWt = path.join(root, 'demo-app', 'wt-bug-1');
    expect(git.assertWorktreeCwd(goodWt, project)).toBe(path.resolve(goodWt));
  });

  it('mergeIntoAcceptance runs --no-ff and aborts on conflict', async () => {
    const base = await makeTempDir('fbd-git-');
    const root = path.join(base, '.fbd-worktrees');
    const project = { path: path.join(base, 'demo-app'), title: 'demo-app' };
    const acceptance = {
      worktree: path.join(root, 'demo-app', 'acc-2026-12-23_id_712374811'),
      branch: 'fix/2026-12-23_id_712374811',
    };
    const { exec, calls } = createExec([
      { match: 'merge --no-ff fix/bug-8001', fail: true, stderr: 'CONFLICT (content): Merge conflict in src/a.ts' },
      { match: 'merge --abort', stdout: '' },
    ]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });
    const result = await git.mergeIntoAcceptance({
      project,
      acceptance,
      bugBranch: 'fix/bug-8001',
      bugId: '8001',
      requirementId: '712374811',
    });
    expect(result.merged).toBe(false);
    expect(result.conflict).toBe(true);
    expect(result.message).toContain('CONFLICT');
    const mergeCall = calls.find((c) => c.args.includes('--no-ff'));
    expect(mergeCall.args).toEqual([
      '-C',
      acceptance.worktree,
      'merge',
      '--no-ff',
      'fix/bug-8001',
      '-m',
      'merge(acceptance): 合入 fix/bug-8001[712374811]',
      '-m',
      'Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>',
    ]);
    expect(mergeCall.options.env.SKIP_SIMPLE_GIT_HOOKS).toBe('1');
    expect(calls.some((c) => c.args.includes('--abort'))).toBe(true);
  });

  it('syncAcceptanceCheckouts aligns stale worktrees on the acceptance branch only, without switching branches', async () => {
    const base = await makeTempDir('fbd-git-');
    const main = path.join(base, 'demo-app');
    const acc = path.join(base, 'acc');
    const other = path.join(base, 'other');
    const branch = 'fix/2026-12-25_id_712374811';
    const porcelain = [
      `worktree ${main}`,
      'HEAD aaa',
      `branch refs/heads/${branch}`,
      '',
      `worktree ${acc}`,
      'HEAD aaa',
      `branch refs/heads/${branch}`,
      '',
      `worktree ${other}`,
      'HEAD bbb',
      'branch refs/heads/dev-bigscreen',
      '',
    ].join('\n');
    const routesFor = (mainRoutes) => [
      { match: (m) => m.args.includes('worktree') && m.args.includes('list'), stdout: porcelain },
      ...mainRoutes,
      { match: (m) => m.args[1] === acc && m.args.includes('--cached'), stdout: '' },
      { match: (m) => m.args[1] === acc && m.args.includes('diff'), stdout: '' },
    ];
    const clean = createExec(
      routesFor([
        { match: (m) => m.args[1] === main && m.args.includes('--cached') && m.args.includes('HEAD'), fail: true },
        { match: (m) => m.args[1] === main && m.args.includes('diff') && !m.args.includes('--cached'), stdout: '' },
        { match: (m) => m.args[1] === main && m.args.includes('rev-list'), stdout: 'abc1234\n' },
        { match: (m) => m.args[1] === main && m.args.includes('--cached'), stdout: '' },
        { match: (m) => m.args[1] === main && m.args.includes('reset'), stdout: 'HEAD is now at aaa\n' },
      ]),
    );
    const git = new GitOps({ execFileImpl: clean.exec });
    const result = await git.syncAcceptanceCheckouts({ project: { path: main }, branch });
    expect(result).toMatchObject({ ok: true, aligned: 1 });
    expect(clean.calls.some((c) => c.args.includes('reset'))).toBe(true);
    expect(clean.calls.some((c) => c.args.includes('checkout'))).toBe(false);
    expect(clean.calls.some((c) => c.args[1] === other)).toBe(false);
    expect(clean.calls.some((c) => c.args.includes('reset') && c.args[1] === acc)).toBe(false);

    const dirty = createExec(
      routesFor([
        { match: (m) => m.args[1] === main && m.args.includes('--cached'), fail: true },
        { match: (m) => m.args[1] === main && m.args.includes('diff'), fail: true },
      ]),
    );
    const git2 = new GitOps({ execFileImpl: dirty.exec });
    const refused = await git2.syncAcceptanceCheckouts({ project: { path: main }, branch });
    expect(refused.ok).toBe(false);
    expect(refused.message).toContain('未提交改动');
    expect(dirty.calls.some((c) => c.args.includes('reset'))).toBe(false);
    expect(dirty.calls.some((c) => c.args.includes('checkout'))).toBe(false);

    const staged = createExec(
      routesFor([
        { match: (m) => m.args[1] === main && m.args.includes('--cached') && m.args.includes('HEAD'), fail: true },
        { match: (m) => m.args[1] === main && m.args.includes('diff') && !m.args.includes('--cached'), stdout: '' },
        { match: (m) => m.args[1] === main && m.args.includes('rev-list'), stdout: 'abc1234\n' },
        { match: (m) => m.args[1] === main && m.args.includes('--cached'), fail: true },
      ]),
    );
    const git3 = new GitOps({ execFileImpl: staged.exec });
    const stagedResult = await git3.syncAcceptanceCheckouts({ project: { path: main }, branch });
    expect(stagedResult.ok).toBe(false);
    expect(stagedResult.message).toContain('已暂存');
    expect(staged.calls.some((c) => c.args.includes('reset'))).toBe(false);
  });

  it('ensureAcceptanceWorktree reuses a named acceptance branch and aligns its stale checkout first', async () => {
    const base = await makeTempDir('fbd-git-');
    const project = { path: path.join(base, 'demo-app'), title: 'demo-app' };
    const root = path.join(base, '.fbd-worktrees');
    const requirement = { workItemId: '712374811', developmentBranch: 'main' };
    const branch = 'fix/2026-12-25_id_712374811';
    const acc = path.join(root, 'demo-app', 'acc-2026-12-25_id_712374811');
    const fsp = await import('node:fs/promises');
    await fsp.mkdir(acc, { recursive: true });
    const { exec, calls } = createExec([
      { match: 'rev-parse --show-toplevel', stdout: `${acc}\n` },
      { match: 'rev-parse --abbrev-ref HEAD', stdout: `${branch}\n` },
      { match: 'diff --cached --quiet HEAD', fail: true },
      { match: 'diff --quiet', stdout: '' },
      { match: 'rev-list -20 HEAD', stdout: 'abc1234\n' },
      { match: 'diff --cached --quiet abc1234', stdout: '' },
      { match: 'reset --hard HEAD', stdout: 'HEAD is now at aaa\n' },
    ]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });
    const result = await git.ensureAcceptanceWorktree({
      project,
      requirement,
      date: '2026-12-28',
      acceptanceBranch: branch,
    });
    expect(result).toEqual({ worktree: acc, branch, reused: true });
    expect(calls.some((c) => c.args.includes('reset'))).toBe(true);
    expect(calls.some((c) => c.args.includes('add'))).toBe(false);
  });

  it('ensureAcceptanceWorktree refuses an existing acceptance worktree checked out on another branch', async () => {
    const base = await makeTempDir('fbd-git-');
    const project = { path: path.join(base, 'demo-app'), title: 'demo-app' };
    const root = path.join(base, '.fbd-worktrees');
    const requirement = { workItemId: '712374811', developmentBranch: 'main' };
    const branch = 'fix/2026-12-25_id_712374811';
    const acc = path.join(root, 'demo-app', 'acc-2026-12-25_id_712374811');
    const fsp = await import('node:fs/promises');
    await fsp.mkdir(acc, { recursive: true });
    const { exec, calls } = createExec([
      { match: 'rev-parse --show-toplevel', stdout: `${acc}\n` },
      { match: 'rev-parse --abbrev-ref HEAD', stdout: 'fix/2026-12-20_id_712374811\n' },
    ]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });

    await expect(
      git.ensureAcceptanceWorktree({ project, requirement, date: '2026-12-28', acceptanceBranch: branch }),
    ).rejects.toMatchObject({ code: 'worktree_branch_mismatch' });
    expect(calls.some((c) => c.args.includes('reset'))).toBe(false);
    expect(calls.some((c) => c.args.includes('add'))).toBe(false);
  });

  it('syncAcceptanceCheckouts returns a no-op when no worktree checks out the acceptance branch', async () => {
    const base = await makeTempDir('fbd-git-');
    const main = path.join(base, 'demo-app');
    const branch = 'fix/2026-12-25_id_712374811';
    const porcelain = [`worktree ${main}`, 'HEAD aaa', 'branch refs/heads/main', ''].join('\n');
    const { exec, calls } = createExec([
      { match: (m) => m.args.includes('worktree') && m.args.includes('list'), stdout: porcelain },
    ]);
    const git = new GitOps({ execFileImpl: exec });

    const result = await git.syncAcceptanceCheckouts({ project: { path: main }, branch });
    expect(result).toMatchObject({ ok: true, aligned: 0, skipped: 0 });
    expect(result.message).toContain('没有本地 worktree 检出');
    expect(calls).toHaveLength(1);
  });

  it('cleanupWorktree removes (fallback --force) and prunes; amend commit runs only in worktree', async () => {
    const base = await makeTempDir('fbd-git-');
    const root = path.join(base, '.fbd-worktrees');
    const project = { path: path.join(base, 'demo-app'), title: 'demo-app' };
    const wt = path.join(root, 'demo-app', 'wt-bug-8001');
    const fs = await import('node:fs/promises');
    await fs.mkdir(wt, { recursive: true });
    const { exec, calls } = createExec([
      { match: (m) => m.key.includes(wt) && m.key.includes('rev-parse --abbrev-ref HEAD'), stdout: 'fix/bug-8001\n' },
      { match: 'worktree remove', stdout: '' },
      { match: 'worktree prune', stdout: '' },
      { match: (m) => m.key.includes('commit --amend'), stdout: '' },
      {
        match: 'log -1 --format=%H%x1f%s%x1f%an%x1f%ae%x1f%cn%x1f%ce%x1f%B',
        stdout:
          'hash1\x1ffix(ui): 修复[712374811]\x1f陈智辉\x1fchenzhihui@chabaidao.com\x1f陈智辉\x1fchenzhihui@chabaidao.com\x1fbody\nCo-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>\n',
      },
    ]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });
    const cleaned = await git.cleanupWorktree({ project, worktree: wt });
    expect(cleaned.ok).toBe(true);
    expect(calls.some((c) => c.args.includes('remove'))).toBe(true);
    expect(calls.some((c) => c.args.includes('prune'))).toBe(true);

    const info = await git.commitInfo(wt);
    expect(info).toEqual({
      hash: 'hash1',
      subject: 'fix(ui): 修复[712374811]',
      authorName: '陈智辉',
      authorEmail: 'chenzhihui@chabaidao.com',
      committerName: '陈智辉',
      committerEmail: 'chenzhihui@chabaidao.com',
      body: 'body\nCo-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>',
    });
    const amended = await git.amendCommit({ worktree: wt, project, subject: 'fix(ui): 修复[712374811]', body: 'body' });
    expect(amended.hash).toBe('hash1');
    const amendCall = calls.find((c) => c.args.includes('--amend'));
    expect(amendCall.args).toEqual(['-C', wt, 'commit', '--amend', '-m', 'fix(ui): 修复[712374811]', '-m', 'body']);
  });

  it('cleanupWorktree with deleteBranches removes the worktree, local branch, and remote fix branch', async () => {
    const base = await makeTempDir('fbd-git-');
    const root = path.join(base, '.fbd-worktrees');
    const repoDir = path.join(base, 'demo-app');
    const project = { path: repoDir, title: 'demo-app' };
    const wt = path.join(root, 'demo-app', 'wt-bug-8001');
    const fs = await import('node:fs/promises');
    await fs.mkdir(wt, { recursive: true });
    const { exec, calls } = createExec([
      { match: 'worktree remove', stdout: '' },
      { match: 'worktree prune', stdout: '' },
      { match: 'show-ref --verify --quiet refs/heads/fix/bug-8001', stdout: '' },
      { match: 'branch -D fix/bug-8001', stdout: 'Deleted branch fix/bug-8001\n' },
      { match: 'remote get-url origin', stdout: 'https://github.com/acme/demo-app.git\n' },
      { match: 'ls-remote --heads origin refs/heads/fix/bug-8001', stdout: 'abc123\trefs/heads/fix/bug-8001\n' },
      { match: 'push origin --delete fix/bug-8001', stdout: '' },
    ]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });
    const cleaned = await git.cleanupWorktree({
      project,
      worktree: wt,
      branch: 'fix/bug-8001',
      deleteBranches: true,
    });
    expect(cleaned).toMatchObject({
      ok: true,
      localRemoved: true,
      localBranchDeleted: true,
      remoteBranchDeleted: true,
      remoteBranchFound: true,
    });
    expect(cleaned.message).toContain('本地与远端分支');
    expect(calls.some((c) => c.args.join(' ') === `-C ${repoDir} branch -D fix/bug-8001`)).toBe(true);
    const deleteCall = calls.find((c) => c.args.includes('--delete'));
    expect(deleteCall.args).toEqual(['-C', repoDir, 'push', 'origin', '--delete', 'fix/bug-8001']);
  });

  it('cleanupWorktree treats an already-absent remote branch as success and reports remote failure for retry', async () => {
    const base = await makeTempDir('fbd-git-');
    const root = path.join(base, '.fbd-worktrees');
    const repoDir = path.join(base, 'demo-app');
    const project = { path: repoDir, title: 'demo-app' };
    const wt = path.join(root, 'demo-app', 'wt-bug-8002');
    const fs = await import('node:fs/promises');
    await fs.mkdir(wt, { recursive: true });
    const absent = createExec([
      { match: (m) => m.key.includes(wt) && m.key.includes('rev-parse --abbrev-ref HEAD'), stdout: 'fix/bug-8002\n' },
      { match: 'worktree remove', stdout: '' },
      { match: 'worktree prune', stdout: '' },
      { match: 'show-ref --verify --quiet refs/heads/fix/bug-8002', fail: true },
      { match: 'remote get-url origin', stdout: 'https://github.com/acme/demo-app.git\n' },
      { match: 'ls-remote --heads origin refs/heads/fix/bug-8002', stdout: '' },
    ]);
    const cleaned = await new GitOps({ execFileImpl: absent.exec, worktreesRoot: root }).cleanupWorktree({
      project,
      worktree: wt,
      branch: 'fix/bug-8002',
      deleteBranches: true,
    });
    expect(cleaned).toMatchObject({
      ok: true,
      localRemoved: true,
      localBranchDeleted: false,
      remoteBranchDeleted: false,
      remoteBranchFound: false,
    });
    expect(absent.calls.some((c) => c.args.includes('--delete'))).toBe(false);

    const wt2 = path.join(root, 'demo-app', 'wt-bug-8003');
    await fs.mkdir(wt2, { recursive: true });
    const failed = createExec([
      { match: (m) => m.key.includes(wt2) && m.key.includes('rev-parse --abbrev-ref HEAD'), stdout: 'fix/bug-8003\n' },
      { match: 'worktree remove', stdout: '' },
      { match: 'worktree prune', stdout: '' },
      { match: 'show-ref --verify --quiet refs/heads/fix/bug-8003', stdout: '' },
      { match: 'branch -D fix/bug-8003', stdout: '' },
      { match: 'remote get-url origin', stdout: 'https://github.com/acme/demo-app.git\n' },
      { match: 'ls-remote --heads origin refs/heads/fix/bug-8003', stdout: 'abc\trefs/heads/fix/bug-8003\n' },
      { match: 'push origin --delete fix/bug-8003', fail: true, stderr: 'fatal: unable to access remote' },
    ]);
    const partial = await new GitOps({ execFileImpl: failed.exec, worktreesRoot: root }).cleanupWorktree({
      project,
      worktree: wt2,
      branch: 'fix/bug-8003',
      deleteBranches: true,
    });
    expect(partial).toMatchObject({ ok: false, localRemoved: true, remoteBranchDeleted: false });
    expect(partial.message).toContain('分支清理未完成');
    expect(partial.message).toContain('可再次点击重试');
  });

  it('cleanupWorktree refuses to delete a branch that is not a plugin bug branch', async () => {
    const base = await makeTempDir('fbd-git-');
    const root = path.join(base, '.fbd-worktrees');
    const repoDir = path.join(base, 'demo-app');
    const project = { path: repoDir, title: 'demo-app' };
    const wt = path.join(root, 'demo-app', 'wt-bug-8004');
    const fs = await import('node:fs/promises');
    await fs.mkdir(wt, { recursive: true });
    const { exec, calls } = createExec([
      { match: 'worktree remove', stdout: '' },
      { match: 'worktree prune', stdout: '' },
    ]);
    const cleaned = await new GitOps({ execFileImpl: exec, worktreesRoot: root }).cleanupWorktree({
      project,
      worktree: wt,
      branch: 'main',
      deleteBranches: true,
    });
    expect(cleaned.ok).toBe(false);
    expect(cleaned.message).toContain('不是当前 bug 的 fix/bug-* 分支，未删除 worktree');
    expect(cleaned.localRemoved).toBe(false);
    expect(calls.some((c) => c.args.includes('remove'))).toBe(false);
    expect(calls.some((c) => c.args.includes('branch'))).toBe(false);
    expect(calls.some((c) => c.args.includes('push'))).toBe(false);
  });

  it('cleanupWorktree refuses before removal when the worktree branch or expected branch does not match', async () => {
    const base = await makeTempDir('fbd-git-');
    const root = path.join(base, '.fbd-worktrees');
    const repoDir = path.join(base, 'demo-app');
    const project = { path: repoDir, title: 'demo-app' };
    const wt = path.join(root, 'demo-app', 'wt-bug-8005');
    const fs = await import('node:fs/promises');
    await fs.mkdir(wt, { recursive: true });
    const { exec, calls } = createExec([
      { match: (m) => m.key.includes(wt) && m.key.includes('rev-parse --abbrev-ref HEAD'), stdout: 'fix/bug-9999\n' },
    ]);
    const cleaned = await new GitOps({ execFileImpl: exec, worktreesRoot: root }).cleanupWorktree({
      project,
      worktree: wt,
      branch: 'fix/bug-8005',
      expectedBranch: 'fix/bug-8005',
      deleteBranches: true,
    });
    expect(cleaned).toMatchObject({ ok: false, localRemoved: false });
    expect(cleaned.message).toContain('与待清理分支 fix/bug-8005 不一致');
    expect(calls.some((c) => c.args.includes('remove'))).toBe(false);
    expect(calls.some((c) => c.args.includes('branch'))).toBe(false);
    expect(calls.some((c) => c.args.includes('push'))).toBe(false);

    const mismatchExec = createExec([]);
    const mismatch = await new GitOps({ execFileImpl: mismatchExec.exec, worktreesRoot: root }).cleanupWorktree({
      project,
      worktree: wt,
      branch: 'fix/bug-8005',
      expectedBranch: 'fix/bug-8006',
      deleteBranches: true,
    });
    expect(mismatch).toMatchObject({ ok: false, localRemoved: false });
    expect(mismatch.message).toContain('不是当前 bug 的 fix/bug-* 分支');
    expect(mismatchExec.calls).toHaveLength(0);
  });

  it('cleanupWorktree refuses deleteBranches without a branch name before touching git', async () => {
    const base = await makeTempDir('fbd-git-');
    const root = path.join(base, '.fbd-worktrees');
    const project = { path: path.join(base, 'demo-app'), title: 'demo-app' };
    const wt = path.join(root, 'demo-app', 'wt-bug-8007');
    const fsp = await import('node:fs/promises');
    await fsp.mkdir(wt, { recursive: true });
    const { exec, calls } = createExec([]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });

    const result = await git.cleanupWorktree({ project, worktree: wt, deleteBranches: true });
    expect(result).toMatchObject({
      ok: false,
      localRemoved: false,
      localBranchDeleted: false,
      remoteBranchDeleted: false,
    });
    expect(result.message).toContain('缺少要清理的修复分支名');
    expect(calls).toHaveLength(0);
  });

  it('cleanupWorktree stops at a local branch deletion failure without touching the remote', async () => {
    const base = await makeTempDir('fbd-git-');
    const root = path.join(base, '.fbd-worktrees');
    const project = { path: path.join(base, 'demo-app'), title: 'demo-app' };
    const wt = path.join(root, 'demo-app', 'wt-bug-8008');
    const fsp = await import('node:fs/promises');
    await fsp.mkdir(wt, { recursive: true });
    const { exec, calls } = createExec([
      { match: (m) => m.key.includes(wt) && m.key.includes('rev-parse --abbrev-ref HEAD'), stdout: 'fix/bug-8008\n' },
      { match: 'worktree remove', stdout: '' },
      { match: 'worktree prune', stdout: '' },
      { match: 'show-ref --verify --quiet refs/heads/fix/bug-8008', stdout: '' },
      { match: 'branch -D fix/bug-8008', fail: true, stderr: 'fatal: cannot delete branch' },
    ]);
    const git = new GitOps({ execFileImpl: exec, worktreesRoot: root });

    const result = await git.cleanupWorktree({
      project,
      worktree: wt,
      branch: 'fix/bug-8008',
      deleteBranches: true,
    });
    expect(result).toMatchObject({
      ok: false,
      localRemoved: true,
      localBranchDeleted: false,
      remoteBranchDeleted: false,
    });
    expect(result.message).toContain('本地分支 fix/bug-8008 删除失败');
    expect(calls.some((c) => c.args.includes('get-url'))).toBe(false);
    expect(calls.some((c) => c.args.includes('--delete'))).toBe(false);
  });

  it('default worktrees root is <project parent>/.fbd-worktrees/<project title>/wt-bug-<id>', () => {
    // Use an absolute path for the current platform: path.resolve() on POSIX would treat a
    // "D:/..." literal as a relative path, which made this test fail only on Linux CI.
    const root = path.parse(process.cwd()).root;
    const base = path.join(root, 'work', 'demo-app');
    const git = new GitOps({ execFileImpl: async () => ({ stdout: '', stderr: '' }) });
    const project = { path: base, title: 'demo-app' };
    expect(git.worktreePath(project, '8001')).toBe(
      path.join(root, 'work', '.fbd-worktrees', 'demo-app', 'wt-bug-8001'),
    );
    expect(git.acceptanceWorktreePath(project, '2026-12-23', '712374811')).toBe(
      path.join(root, 'work', '.fbd-worktrees', 'demo-app', 'acc-2026-12-23_id_712374811'),
    );
  });

  it('GitError carries args/stderr for failures', async () => {
    const repoDir = await makeTempDir('fbd-git-');
    const { exec } = createExec([
      { match: 'ls-remote --heads origin', fail: true, stderr: 'fatal: could not read Username' },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    const err = await git.lsRemoteHeads(repoDir).catch((e) => e);
    expect(err).toBeInstanceOf(GitError);
    expect(err.stderr).toContain('could not read Username');
    expect(err.code).toBe('git_failed');
  });
});

describe('GitOps changedFiles (baseHead..HEAD)', () => {
  it('runs diff --name-status -M -z and includes both names of a rename', async () => {
    const wt = 'D:/work/.fbd-worktrees/demo-app/wt-bug-8001';
    const zOutput = 'M\0src/a.ts\0A\0tests/a.test.ts\0R100\0src/old.ts\0tests/old.test.ts\0D\0src/removed.ts\0';
    const { exec, calls } = createExec([{ match: 'diff --name-status -M -z base123..HEAD', stdout: zOutput }]);
    const git = new GitOps({ execFileImpl: exec });
    const files = await git.changedFiles(wt, 'base123');
    expect(files).toEqual(['src/a.ts', 'tests/a.test.ts', 'src/old.ts', 'tests/old.test.ts', 'src/removed.ts']);
    expect(calls[0].args).toEqual(['-C', wt, 'diff', '--name-status', '-M', '-z', 'base123..HEAD']);
  });

  it('uses an explicit head ref and de-duplicates paths', async () => {
    const wt = 'D:/work/.fbd-worktrees/demo-app/wt-bug-8001';
    const { exec, calls } = createExec([
      { match: 'diff --name-status -M -z base123..abc999', stdout: 'M\0docs/a.md\0M\0docs/a.md\0' },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    expect(await git.changedFiles(wt, 'base123', 'abc999')).toEqual(['docs/a.md']);
    expect(calls[0].args.at(-1)).toBe('base123..abc999');
  });

  it('parseNameStatusZ keeps spaces in paths and handles rename/copy/unusual statuses', () => {
    const zOutput =
      'A\0docs/a file with space.md\0R087\0src/old name.ts\0tests/new name.ts\0C100\0src/base.ts\0src/copy.ts\0M\0src/中文.ts\0';
    expect(parseNameStatusZ(zOutput)).toEqual([
      { status: 'A', path: 'docs/a file with space.md' },
      { status: 'R087', path: 'tests/new name.ts', oldPath: 'src/old name.ts' },
      { status: 'C100', path: 'src/copy.ts', oldPath: 'src/base.ts' },
      { status: 'M', path: 'src/中文.ts' },
    ]);
    expect(parseNameStatusZ('')).toEqual([]);
    expect(parseNameStatusZ('M\0')).toEqual([]);
    expect(parseNameStatusZ('R100\0only-old\0')).toEqual([]);
  });
});
