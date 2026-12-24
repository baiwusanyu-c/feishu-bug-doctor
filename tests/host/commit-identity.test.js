// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GitOps } from '../../src/host/git.js';

const project = { path: 'D:/work/demo-app', title: 'demo-app' };
const worktree = 'D:/work/.fbd-worktrees/demo-app/wt-bug-8001';
const email = 'chenzhihui@chabaidao.com';
const name = '陈智辉';

function makeExec(routes) {
  const calls = [];
  const exec = async (file, args) => {
    calls.push(args);
    const key = args.join(' ');
    for (const route of routes) {
      const matched = typeof route.match === 'function' ? route.match({ key, args }) : key.includes(route.match);
      if (!matched) continue;
      if (route.fail) {
        const error = new Error(route.stderr || 'failed');
        error.code = 1;
        error.stdout = route.stdout ?? '';
        error.stderr = route.stderr ?? 'failed';
        throw error;
      }
      const stdout = typeof route.stdout === 'function' ? route.stdout({ key, args }) : (route.stdout ?? '');
      return { stdout, stderr: '' };
    }
    return { stdout: '', stderr: '' };
  };
  return { exec, calls };
}

const localIdentityRoutes = [
  { match: ({ key }) => key.includes('config --local --get user.email'), stdout: `${email}\n` },
  { match: ({ key }) => key.includes('config --local --get user.name'), stdout: `${name}\n` },
];

describe('GitOps fixed commit identity (云效邮箱，非 BUG_DOCTOR / 非全局 gmail)', () => {
  it('reads user.name / user.email from the project repo local config and returns the fixed mailbox', async () => {
    const { exec, calls } = makeExec(localIdentityRoutes);
    const git = new GitOps({ execFileImpl: exec });
    await expect(git.readCommitIdentity(project.path)).resolves.toEqual({ name, email });
    expect(calls[0].join(' ')).toContain('config --local --get user.email');
    expect(calls[1].join(' ')).toContain('config --local --get user.name');
  });

  it('rejects a missing local email instead of falling back to the global identity', async () => {
    const { exec } = makeExec([]);
    const git = new GitOps({ execFileImpl: exec });
    await expect(git.readCommitIdentity(project.path)).rejects.toMatchObject({ code: 'git_identity_missing' });
  });

  it('rejects BUG_DOCTOR / non-mailbox placeholders', async () => {
    const { exec } = makeExec([
      { match: ({ key }) => key.includes('config --local --get user.email'), stdout: 'BUG_DOCTOR\n' },
      { match: ({ key }) => key.includes('config --local --get user.name'), stdout: 'Bug Doctor\n' },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    await expect(git.readCommitIdentity(project.path)).rejects.toMatchObject({ code: 'git_identity_invalid' });
  });

  it('accepts a worktree that already inherits the project company mailbox', async () => {
    const { exec, calls } = makeExec([
      ...localIdentityRoutes,
      { match: ({ key }) => key.includes('config --get user.email') && !key.includes('--local'), stdout: `${email}\n` },
      { match: ({ key }) => key.includes('config --get user.name') && !key.includes('--local'), stdout: `${name}\n` },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    await expect(git.ensureWorktreeCommitIdentity({ project, worktree })).resolves.toEqual({ name, email });
    expect(calls.some((args) => args.includes('--worktree'))).toBe(false);
  });

  it('rewrites a worktree-specific override to the project mailbox when extensions.worktreeConfig is enabled', async () => {
    let effectiveEmail = 'czh740132583@gmail.com';
    let effectiveName = '白雾三语';
    const { exec, calls } = makeExec([
      ...localIdentityRoutes,
      {
        match: ({ key }) => key.includes('config --get extensions.worktreeConfig'),
        stdout: 'true\n',
      },
      {
        match: ({ key }) => key.includes('config --worktree user.email'),
        stdout: () => {
          effectiveEmail = email;
          return '';
        },
      },
      {
        match: ({ key }) => key.includes('config --worktree user.name'),
        stdout: () => {
          effectiveName = name;
          return '';
        },
      },
      {
        match: ({ key }) => key.includes('config --get user.email') && !key.includes('--local'),
        stdout: () => `${effectiveEmail}\n`,
      },
      {
        match: ({ key }) => key.includes('config --get user.name') && !key.includes('--local'),
        stdout: () => `${effectiveName}\n`,
      },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    await expect(git.ensureWorktreeCommitIdentity({ project, worktree })).resolves.toEqual({ name, email });
    expect(calls.some((args) => args.includes('--worktree') && args.includes(email))).toBe(true);
    expect(calls.some((args) => args.includes('--worktree') && args.includes(name))).toBe(true);
  });

  it('fails loudly when the worktree identity differs and cannot be rewritten', async () => {
    const { exec } = makeExec([
      ...localIdentityRoutes,
      {
        match: ({ key }) => key.includes('config --get user.email') && !key.includes('--local'),
        stdout: 'czh740132583@gmail.com\n',
      },
      { match: ({ key }) => key.includes('config --get user.name') && !key.includes('--local'), stdout: '白雾三语\n' },
      { match: ({ key }) => key.includes('config --get extensions.worktreeConfig'), stdout: '\n' },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    await expect(git.ensureWorktreeCommitIdentity({ project, worktree })).rejects.toMatchObject({
      code: 'git_identity_mismatch',
    });
  });

  it('amendCommit uses the explicit identity + --reset-author when supplied', async () => {
    const { exec, calls } = makeExec([
      { match: ({ key }) => key.includes('commit --amend'), stdout: '' },
      {
        match: ({ key }) => key.includes('log -1'),
        stdout: `hash1\x1ffix(ui): 修复[712374811]\x1f${name}\x1f${email}\x1f${name}\x1f${email}\x1fbody`,
      },
    ]);
    const git = new GitOps({ execFileImpl: exec });
    await git.amendCommit({
      worktree,
      project,
      subject: 'fix(ui): 修复[712374811]',
      body: 'body',
      identity: { name, email },
    });
    const amendCall = calls.find((args) => args.includes('--amend'));
    expect(amendCall.join(' ')).toContain(`-c user.name=${name} -c user.email=${email}`);
    expect(amendCall).toContain('--reset-author');
  });
});
