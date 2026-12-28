/**
 * Git subprocess wrapper — array arguments only, never a shell.
 *
 * All write operations (amend / merge / worktree remove / push) first assert that their cwd is
 * inside the plugin-managed worktrees root of a registered project, so the main checkout can
 * never be modified by accident (D1 safety boundary). Read-only inspection of the main repo
 * uses `git -C <repo>`.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BugDoctorError } from './errors.js';
import { parseRemoteUrl } from './remote-url.js';
import { safeFileToken } from './util/ids.js';

const defaultExecFile = promisify(execFile);

export class GitError extends Error {
  constructor(message, { code = 'git_failed', args = [], cwd = '', exitCode = null, stderr = '', stdout = '' } = {}) {
    super(message);
    this.name = 'GitError';
    this.code = code;
    this.args = args;
    this.cwd = cwd;
    this.exitCode = exitCode;
    this.stderr = stderr;
    this.stdout = stdout;
  }
}

function samePath(a, b) {
  const ra = path.resolve(String(a));
  const rb = path.resolve(String(b));
  if (process.platform === 'win32') return ra.toLowerCase() === rb.toLowerCase();
  return ra === rb;
}

function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Parse `git diff --name-status -z` output into `{status, path, oldPath?}` entries.
 * With `-z`, records are NUL-separated and paths are not quoted; rename/copy records carry
 * both the old and the new path. Exported for unit tests.
 */
export function parseNameStatusZ(output) {
  const tokens = String(output ?? '').split('\0');
  const entries = [];
  let i = 0;
  while (i < tokens.length) {
    const status = String(tokens[i] ?? '')
      .replace(/^\n+/, '')
      .trim();
    i += 1;
    if (!status) continue;
    const code = status[0].toUpperCase();
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[i];
      const newPath = tokens[i + 1];
      i += 2;
      if (!oldPath || !newPath) break;
      entries.push({ status, path: newPath, oldPath });
    } else {
      const filePath = tokens[i];
      i += 1;
      if (!filePath) continue;
      entries.push({ status, path: filePath });
    }
  }
  return entries;
}

function sanitizeSegment(value) {
  return (
    String(value ?? '')
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'project'
  );
}

function gitFailureText(result) {
  return (result?.stderr || result?.stdout || '').trim().split('\n').slice(-2).join(' ').slice(0, 300);
}

/** Commit identities are a real mailbox; BUG_DOCTOR / local placeholders must never be used. */
export function isValidCommitEmail(value) {
  const email = String(value ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return false;
  return !/bug[-_\s]?doctor/i.test(email);
}

/** `git -c user.name=... -c user.email=...` prefix for host-created commits. */
function identityArgs(identity) {
  if (!identity?.email || !isValidCommitEmail(identity.email)) return [];
  return ['-c', `user.name=${identity.name || identity.email}`, '-c', `user.email=${identity.email}`];
}

export class GitOps {
  /**
   * @param {object} [options]
   * @param {Function} [options.execFileImpl] async (file, args, options) => {stdout, stderr}
   * @param {string} [options.gitExecutable]
   * @param {string|null} [options.worktreesRoot] explicit root; default <project parent>/.fbd-worktrees
   */
  constructor({
    execFileImpl = defaultExecFile,
    gitExecutable = 'git',
    worktreesRoot = null,
    logger = null,
    fsImpl = fs,
  } = {}) {
    this.exec = execFileImpl;
    this.git = gitExecutable || 'git';
    this.worktreesRoot = worktreesRoot ? path.resolve(worktreesRoot) : null;
    this.logger = logger;
    this.fs = fsImpl;
  }

  async _run(args, { cwd, allowFail = false, timeoutMs = 120_000, env = null } = {}) {
    const options = {
      cwd,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      encoding: 'utf8',
      timeout: timeoutMs,
      ...(env ? { env } : {}),
    };
    try {
      const result = await this.exec(this.git, args, options);
      const stdout = String(result?.stdout ?? '').replace(/\r\n/g, '\n');
      const stderr = String(result?.stderr ?? '').replace(/\r\n/g, '\n');
      return { ok: true, stdout, stderr, exitCode: 0 };
    } catch (error) {
      const stdout = String(error?.stdout ?? '').replace(/\r\n/g, '\n');
      const stderr = String(error?.stderr ?? error?.message ?? '').replace(/\r\n/g, '\n');
      const exitCode = typeof error?.code === 'number' ? error.code : null;
      if (allowFail) return { ok: false, stdout, stderr, exitCode };
      throw new GitError(`git ${args.join(' ')} 失败：${stderr.trim().split('\n').slice(-3).join(' ').slice(0, 600)}`, {
        args,
        cwd: cwd ?? '',
        exitCode,
        stderr,
        stdout,
      });
    }
  }

  async _git(cwd, args, opts = {}) {
    return this._run(['-C', cwd, ...args], { cwd: cwd ?? undefined, ...opts });
  }

  /* ------------------------------------------------------------------ read / probe */

  async isGitRepo(dir) {
    const res = await this._git(dir, ['rev-parse', '--is-inside-work-tree'], { allowFail: true });
    return res.ok && res.stdout.trim() === 'true';
  }

  async toplevel(dir) {
    const res = await this._git(dir, ['rev-parse', '--show-toplevel'], { allowFail: true });
    if (!res.ok || !res.stdout.trim()) return null;
    return path.resolve(res.stdout.trim());
  }

  async remoteUrlOf(repoPath) {
    let res = await this._git(repoPath, ['remote', 'get-url', 'origin'], { allowFail: true });
    if (res.ok && res.stdout.trim()) return res.stdout.trim().split('\n')[0].trim();
    res = await this._git(repoPath, ['config', '--get', 'remote.origin.url'], { allowFail: true });
    if (res.ok && res.stdout.trim()) return res.stdout.trim();
    res = await this._git(repoPath, ['remote', '-v'], { allowFail: true });
    if (res.ok && res.stdout.trim()) {
      const line = res.stdout.split('\n').find((l) => /\s\(fetch\)\s*$/.test(l)) ?? res.stdout.split('\n')[0];
      return line?.replace(/\s+\(fetch\)\s*$/, '').split(/\s+/)[1] ?? '';
    }
    return '';
  }

  async lsRemoteHeads(repoPath, branch = null) {
    const args = ['ls-remote', '--heads', 'origin'];
    if (branch) args.push(`refs/heads/${branch}`);
    const res = await this._git(repoPath, args, { allowFail: false, timeoutMs: 60_000 });
    const names = [];
    for (const line of res.stdout.split('\n')) {
      const m = /\trefs\/heads\/(.+)$/.exec(line.trim()) ?? /refs\/heads\/(.+)$/.exec(line);
      if (m) names.push(m[1].trim());
    }
    return names;
  }

  async listRemoteBranches(repoPath) {
    try {
      return await this.lsRemoteHeads(repoPath);
    } catch {
      const res = await this._git(repoPath, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], {
        allowFail: true,
      });
      return res.ok
        ? res.stdout
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    }
  }

  async remoteBranchExists(repoPath, branch) {
    const names = await this.lsRemoteHeads(repoPath, branch);
    return names.includes(branch);
  }

  async defaultBranchOf(repoPath) {
    const sym = await this._git(repoPath, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], {
      allowFail: true,
    });
    if (sym.ok && sym.stdout.trim()) return sym.stdout.trim().replace(/^origin\//, '');
    const ls = await this._git(repoPath, ['ls-remote', '--symref', 'origin', 'HEAD'], {
      allowFail: true,
      timeoutMs: 60_000,
    });
    if (ls.ok) {
      const m = /^ref:\s+refs\/heads\/([^\s]+)\s+HEAD/m.exec(ls.stdout);
      if (m) return m[1];
    }
    const branches = await this.listRemoteBranches(repoPath);
    if (branches.includes('main')) return 'main';
    if (branches.includes('master')) return 'master';
    return branches[0] ?? 'main';
  }

  async probe(projectPath) {
    const abs = path.resolve(String(projectPath ?? ''));
    try {
      const stat = await this.fs.stat(abs);
      if (!stat.isDirectory())
        throw new BugDoctorError('invalid_path', '这个路径不是文件夹，请输入本地 Git 仓库的绝对路径。');
    } catch (error) {
      if (error instanceof BugDoctorError) throw error;
      throw new BugDoctorError('invalid_path', `项目路径不存在或不可读：${abs}`);
    }
    const top = await this.toplevel(abs);
    if (!top) throw new BugDoctorError('not_git_repo', `不是 Git 仓库（git rev-parse --show-toplevel 失败）：${abs}`);
    const rawRemote = await this.remoteUrlOf(top);
    const parsed = parseRemoteUrl(rawRemote);
    const branches = await this.listRemoteBranches(top);
    const defaultBranch = await this.defaultBranchOf(top);
    const warnings = [];
    if (!rawRemote) warnings.push('仓库没有 origin 远端；无法 push 或创建 MR/PR');
    if (parsed.platform === 'unsupported' && rawRemote) warnings.push(`不支持的远端主机：${parsed.host || '未知'}`);
    return {
      path: abs,
      toplevel: top,
      title: path.basename(top),
      defaultBranch,
      remoteUrl: parsed.remoteUrl,
      remoteHost: parsed.host,
      platform: parsed.platform,
      orgId: parsed.orgId,
      repo: parsed.repo,
      branches,
      warnings,
    };
  }

  /* -------------------------------------------------------------------- worktrees */

  worktreesRootFor(project) {
    if (this.worktreesRoot) return this.worktreesRoot;
    const projectPath = project?.path ?? project;
    return path.join(path.dirname(path.resolve(String(projectPath))), '.fbd-worktrees');
  }

  worktreePath(project, bugId) {
    const title = sanitizeSegment(project?.title || path.basename(project?.path ?? 'project'));
    return path.join(this.worktreesRootFor(project), title, `wt-bug-${safeFileToken(bugId, 'bug')}`);
  }

  acceptanceWorktreePath(project, date, reqWorkItemId) {
    return this.acceptanceWorktreePathForBranch(project, `fix/${date}_id_${reqWorkItemId}`);
  }

  /** Worktree path for an acceptance branch (date-based names keep the historical path). */
  acceptanceWorktreePathForBranch(project, branch) {
    const suffix = String(branch ?? '').replace(/^fix\//, '');
    const title = sanitizeSegment(project?.title || path.basename(project?.path ?? 'project'));
    return path.join(this.worktreesRootFor(project), title, `acc-${safeFileToken(suffix)}`);
  }

  /** Throws unless `cwd` is strictly inside the plugin-managed worktrees root of the project. */
  assertWorktreeCwd(cwd, project) {
    const root = this.worktreesRootFor(project);
    const resolved = path.resolve(String(cwd ?? ''));
    if (!isInside(root, resolved)) {
      throw new BugDoctorError(
        'unsafe_cwd',
        `拒绝在非插件 worktree 目录执行写操作：${resolved}（worktree 根 ${root}）`,
      );
    }
    if (project?.path && samePath(project.path, resolved)) {
      throw new BugDoctorError('unsafe_cwd', '拒绝在主检出目录执行写操作。');
    }
    return resolved;
  }

  async _isWorktreeAt(wtPath) {
    const res = await this._git(wtPath, ['rev-parse', '--show-toplevel'], { allowFail: true });
    return res.ok && samePath(res.stdout.trim(), wtPath);
  }

  async _branchExistsLocal(repoPath, branch) {
    const res = await this._git(repoPath, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
      allowFail: true,
    });
    return res.ok;
  }

  async _dirExists(dir) {
    try {
      const stat = await this.fs.stat(dir);
      return stat.isDirectory();
    } catch {
      return false;
    }
  }

  /**
   * Ensure the per-bug worktree exists (reuse first, never recreate). Never touches the main
   * checkout. Branch = `fix/bug-<id>`; base = requirement.developmentBranch.
   * @returns {Promise<{worktree:string, branch:string, reused:boolean, baseBranch:string}>}
   */
  async ensureWorktree({ project, bug, requirement }) {
    const repo = project.path;
    const bugId = bug.bugId;
    const branch = bug.branch || `fix/bug-${bugId}`;
    const devBranch = requirement?.developmentBranch || project.defaultBranch || 'main';
    const wtPath = bug.worktree || this.worktreePath(project, bugId);
    if (await this._dirExists(wtPath)) {
      if (await this._isWorktreeAt(wtPath)) {
        const cur = await this._git(wtPath, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true });
        const currentBranch = cur.ok ? cur.stdout.trim() : '';
        if (currentBranch && currentBranch !== branch) {
          throw new GitError(
            `worktree 当前位于分支 ${currentBranch}，与 bug 的修复分支 ${branch} 不一致；请先切回该分支，未自动继续。`,
            { code: 'worktree_branch_mismatch', cwd: wtPath },
          );
        }
        return { worktree: wtPath, branch, reused: true, baseBranch: devBranch };
      }
      throw new GitError(`worktree 路径已存在但不是有效 git worktree：${wtPath}`, {
        code: 'worktree_invalid',
        cwd: wtPath,
      });
    }
    await this._git(repo, ['worktree', 'prune'], { allowFail: true });
    if (await this._branchExistsLocal(repo, branch)) {
      await this._git(repo, ['worktree', 'add', wtPath, branch]);
      return { worktree: wtPath, branch, reused: false, baseBranch: devBranch };
    }
    // Branch missing locally: try the remote fix branch first (recreate from log), then base.
    let remoteFix;
    try {
      remoteFix = await this.lsRemoteHeads(repo, branch);
    } catch {
      remoteFix = [];
    }
    if (remoteFix.includes(branch)) {
      await this._git(repo, ['fetch', 'origin', branch], { allowFail: true, timeoutMs: 120_000 });
      const add = await this._git(repo, ['worktree', 'add', wtPath, '-b', branch, `origin/${branch}`], {
        allowFail: true,
      });
      if (add.ok) return { worktree: wtPath, branch, reused: false, baseBranch: devBranch };
    }
    await this._git(repo, ['fetch', 'origin', devBranch], { allowFail: true, timeoutMs: 120_000 });
    const hasOriginBase = await this._git(
      repo,
      ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${devBranch}`],
      { allowFail: true },
    );
    const startRef = hasOriginBase.ok ? `origin/${devBranch}` : devBranch;
    try {
      await this._git(repo, ['worktree', 'add', wtPath, '-b', branch, startRef]);
    } catch (error) {
      // last chance: local base branch (offline)
      if (startRef !== devBranch) {
        await this._git(repo, ['worktree', 'add', wtPath, '-b', branch, devBranch]);
      } else {
        throw error;
      }
    }
    return { worktree: wtPath, branch, reused: false, baseBranch: devBranch };
  }

  async head(worktree) {
    const res = await this._git(worktree, ['rev-parse', 'HEAD']);
    return res.stdout.trim();
  }

  async commitInfo(worktree) {
    const res = await this._git(worktree, ['log', '-1', '--format=%H%x1f%s%x1f%an%x1f%ae%x1f%cn%x1f%ce%x1f%B']);
    const parts = res.stdout.split('\x1f');
    return {
      hash: (parts[0] ?? '').trim(),
      subject: (parts[1] ?? '').trim(),
      authorName: (parts[2] ?? '').trim(),
      authorEmail: (parts[3] ?? '').trim(),
      committerName: (parts[4] ?? '').trim(),
      committerEmail: (parts[5] ?? '').trim(),
      body: (parts.slice(6).join('\x1f') ?? '').trim(),
    };
  }

  /**
   * Read the fixed commit identity from the project repository's *local* git config.
   * Deliberately never falls back to the machine-global identity: on this machine the global
   * email is a personal Gmail, while 云效 commits must use the configured company mailbox
   * (e.g. `chenzhihui@chabaidao.com`). `BUG_DOCTOR` / non-mailbox values are rejected.
   * @returns {Promise<{name:string,email:string}>}
   */
  async readCommitIdentity(projectPath) {
    const emailRes = await this._git(projectPath, ['config', '--local', '--get', 'user.email'], { allowFail: true });
    const nameRes = await this._git(projectPath, ['config', '--local', '--get', 'user.name'], { allowFail: true });
    const email = (emailRes.stdout || '').trim();
    const name = (nameRes.stdout || '').trim();
    if (!email) {
      throw new GitError(
        '项目未配置本地提交者邮箱（git config user.email）。请在项目仓库设置云效账号邮箱，例如：git config user.email chenzhihui@chabaidao.com；不会使用全局 git 身份。',
        { code: 'git_identity_missing' },
      );
    }
    if (!isValidCommitEmail(email)) {
      throw new GitError(
        `项目提交者邮箱不合法：${email}。请配置为云效账号邮箱（例如 chenzhihui@chabaidao.com），不能使用 BUG_DOCTOR 之类的占位值。`,
        {
          code: 'git_identity_invalid',
        },
      );
    }
    return { name: name || email.split('@')[0], email };
  }

  /**
   * Ensure the bug worktree will author/commit with the project identity *before* the agent runs.
   * Normally the worktree already inherits the project's local config; if a worktree-specific
   * override differs we rewrite it (only where `extensions.worktreeConfig` is enabled); otherwise
   * fail loudly instead of letting the agent commit with a personal/global identity.
   * @returns {Promise<{name:string,email:string}>}
   */
  async ensureWorktreeCommitIdentity({ project, worktree }) {
    this.assertWorktreeCwd(worktree, project);
    const identity = await this.readCommitIdentity(project.path);
    const readEffective = async () => {
      const email = (await this._git(worktree, ['config', '--get', 'user.email'], { allowFail: true })).stdout.trim();
      const name = (await this._git(worktree, ['config', '--get', 'user.name'], { allowFail: true })).stdout.trim();
      return { name, email };
    };
    let effective = await readEffective();
    const sameEmail = effective.email.toLowerCase() === identity.email.toLowerCase();
    if (!sameEmail || effective.name !== identity.name) {
      const worktreeConfig = await this._git(worktree, ['config', '--get', 'extensions.worktreeConfig'], {
        allowFail: true,
      });
      if ((worktreeConfig.stdout || '').trim().toLowerCase() === 'true') {
        await this._git(worktree, ['config', '--worktree', 'user.name', identity.name]);
        await this._git(worktree, ['config', '--worktree', 'user.email', identity.email]);
        effective = await readEffective();
      }
    }
    if (effective.email.toLowerCase() !== identity.email.toLowerCase()) {
      throw new GitError(
        `worktree 的提交者邮箱是「${effective.email || '空'}」，与项目配置的「${identity.email}」不一致；拒绝启动修复会话，避免用错误身份提交到云效。`,
        { code: 'git_identity_mismatch' },
      );
    }
    return identity;
  }

  /**
   * All commits added between baseRef and headRef (oldest→newest), with their author/committer
   * identities, for the Runner's “fixed email + requirement id in every commit” check.
   * @returns {Promise<Array<{hash:string,subject:string,authorEmail:string,committerEmail:string}>>}
   */
  async commitsBetween(worktree, baseRef, headRef = 'HEAD') {
    if (!baseRef) throw new GitError('commitsBetween 需要 baseRef', { code: 'git_invalid_args' });
    const res = await this._git(worktree, [
      'log',
      '--reverse',
      '--format=%H%x1f%s%x1f%ae%x1f%ce',
      `${baseRef}..${headRef || 'HEAD'}`,
    ]);
    return res.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [hash = '', subject = '', authorEmail = '', committerEmail = ''] = line.split('\x1f');
        return {
          hash: hash.trim(),
          subject: subject.trim(),
          authorEmail: authorEmail.trim(),
          committerEmail: committerEmail.trim(),
        };
      });
  }

  async status(worktree) {
    const porcelain = await this._git(worktree, ['status', '--porcelain']);
    let diffStat;
    try {
      diffStat = (await this._git(worktree, ['diff', '--stat'])).stdout.trim();
    } catch {
      diffStat = '';
    }
    return { dirty: porcelain.stdout.trim().length > 0, porcelain: porcelain.stdout.trim(), diffStat };
  }

  async currentBranch(worktree) {
    const res = await this._git(worktree, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true });
    return res.ok ? res.stdout.trim() : '';
  }

  async diffAgainst(worktree, ref) {
    const res = await this._git(worktree, ['diff', '--stat', `${ref}...HEAD`], { allowFail: true });
    return res.ok ? res.stdout.trim() : '';
  }

  /**
   * List every path touched between `baseRef` and `headRef` (default HEAD), used by the Runner's
   * "no production code changed" gate. Renames include BOTH sides (old and new path) so a
   * production file renamed into tests/ is still treated as a production change.
   * @returns {Promise<string[]>} unique repo-relative paths
   */
  async changedFiles(worktree, baseRef, headRef = 'HEAD') {
    if (!baseRef) throw new GitError('changedFiles 需要 baseRef', { code: 'git_invalid_args' });
    const range = `${baseRef}..${headRef || 'HEAD'}`;
    const res = await this._git(worktree, ['diff', '--name-status', '-M', '-z', range]);
    const seen = new Set();
    const paths = [];
    for (const entry of parseNameStatusZ(res.stdout)) {
      for (const value of [entry.oldPath, entry.path]) {
        if (typeof value !== 'string' || !value || seen.has(value)) continue;
        seen.add(value);
        paths.push(value);
      }
    }
    return paths;
  }

  /* ------------------------------------------------------------------ write actions */

  async amendCommit({ worktree, project, subject, body, identity }) {
    this.assertWorktreeCwd(worktree, project);
    if (!subject || !String(subject).trim()) throw new GitError('amend 需要提交标题', { code: 'git_invalid_args' });
    const message = String(body ?? '').trim();
    // Keep the same fixed identity the agent was told to use; git keeps the original author on
    // amend, so pass `--reset-author` as well when the host fixes the message.
    const args = [
      ...identityArgs(identity),
      '-C',
      worktree,
      'commit',
      '--amend',
      ...(identity ? ['--reset-author'] : []),
      '-m',
      String(subject).trim(),
    ];
    if (message) args.push('-m', message);
    await this._run(args, { cwd: worktree });
    return this.commitInfo(worktree);
  }

  async commitAll({ worktree, project, subject, body, identity }) {
    this.assertWorktreeCwd(worktree, project);
    await this._git(worktree, ['add', '-A']);
    const args = [...identityArgs(identity), '-C', worktree, 'commit', '-m', String(subject).trim()];
    if (body && String(body).trim()) args.push('-m', String(body).trim());
    await this._run(args, { cwd: worktree });
    return this.commitInfo(worktree);
  }

  async push({ worktree, project, branch }) {
    this.assertWorktreeCwd(worktree, project);
    await this._git(worktree, ['push', '-u', 'origin', branch], { timeoutMs: 180_000 });
    return true;
  }

  /**
   * Create/reuse the local acceptance integration branch (never pushed — D7 revised).
   * @returns {Promise<{worktree:string, branch:string, reused:boolean}>}
   */
  async ensureAcceptanceWorktree({ project, requirement, date, acceptanceBranch = null }) {
    const repo = project.path;
    const branch = String(acceptanceBranch ?? '').trim() || `fix/${date}_id_${requirement.workItemId}`;
    const devBranch = requirement.developmentBranch || project.defaultBranch || 'main';
    const accPath = this.acceptanceWorktreePathForBranch(project, branch);
    if (await this._dirExists(accPath)) {
      if (await this._isWorktreeAt(accPath)) {
        const current = await this._git(accPath, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true });
        const currentBranch = current.ok ? current.stdout.trim() : '';
        if (currentBranch && currentBranch !== branch) {
          throw new GitError(`验收 worktree 当前位于分支 ${currentBranch}，与验收分支 ${branch} 不一致；未自动继续。`, {
            code: 'worktree_branch_mismatch',
            cwd: accPath,
          });
        }
        // The same branch may have been advanced from another checkout (for example a manual
        // merge in the main checkout). Git then leaves this worktree with an old index while
        // HEAD moved on; align the safe stale-index case before merging.
        const aligned = await this._alignStaleCheckout(accPath);
        if (!aligned.ok) {
          this.logger?.warn?.(`[feishu-bug-doctor] 验收 worktree 未对齐：${aligned.message}`);
        }
        return { worktree: accPath, branch, reused: true };
      }
      throw new GitError(`验收分支 worktree 路径已存在但不是有效 worktree：${accPath}`, {
        code: 'worktree_invalid',
        cwd: accPath,
      });
    }
    await this._git(repo, ['worktree', 'prune'], { allowFail: true });
    if (await this._branchExistsLocal(repo, branch)) {
      await this._git(repo, ['worktree', 'add', accPath, branch]);
      return { worktree: accPath, branch, reused: false };
    }
    await this._git(repo, ['fetch', 'origin', devBranch], { allowFail: true, timeoutMs: 120_000 });
    const hasOriginBase = await this._git(
      repo,
      ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${devBranch}`],
      { allowFail: true },
    );
    const startRef = hasOriginBase.ok ? `origin/${devBranch}` : devBranch;
    try {
      await this._git(repo, ['worktree', 'add', accPath, '-b', branch, startRef]);
    } catch (error) {
      if (startRef !== devBranch) await this._git(repo, ['worktree', 'add', accPath, '-b', branch, devBranch]);
      else throw error;
    }
    return { worktree: accPath, branch, reused: false };
  }

  /**
   * Align a worktree whose branch ref advanced in another worktree (git leaves worktree ==
   * index but that index equal to an older commit tree). Never resets real edits or a staged
   * change that is not an older commit tree.
   * @returns {Promise<{ok:boolean, aligned?:boolean, message?:string}>}
   */
  async _alignStaleCheckout(worktree) {
    const worktreeMatchesIndex = await this._git(worktree, ['diff', '--quiet'], { allowFail: true });
    const indexMatchesHead = await this._git(worktree, ['diff', '--cached', '--quiet', 'HEAD'], {
      allowFail: true,
    });
    if (worktreeMatchesIndex.ok && indexMatchesHead.ok) return { ok: true, aligned: false };
    if (!worktreeMatchesIndex.ok) return { ok: false, message: `${worktree} 有未提交改动` };
    const revs = await this._git(worktree, ['rev-list', '-20', 'HEAD'], { allowFail: true });
    let staleIndex = false;
    if (revs.ok) {
      for (const rev of revs.stdout.split(/\s+/).filter(Boolean)) {
        const same = await this._git(worktree, ['diff', '--cached', '--quiet', rev], { allowFail: true });
        if (same.ok) {
          staleIndex = true;
          break;
        }
      }
    }
    if (!staleIndex) return { ok: false, message: `${worktree} 有已暂存改动` };
    const res = await this._git(worktree, ['reset', '--hard', 'HEAD'], { allowFail: true });
    if (res.ok) return { ok: true, aligned: true };
    return {
      ok: false,
      message: `${worktree} 对齐失败：${(res.stderr || res.stdout || '').trim().slice(0, 200)}`,
    };
  }

  /**
   * `git merge --no-ff <bugBranch>` inside the acceptance worktree. On conflict the merge is
   * aborted and `{merged:false, conflict:true}` is returned so the run can continue with the
   * remaining bugs (FR-651).
   */
  async mergeIntoAcceptance({ project, acceptance, bugBranch, bugId, requirementId }) {
    this.assertWorktreeCwd(acceptance.worktree, project);
    const suffix =
      requirementId === undefined || requirementId === null || String(requirementId).trim() === ''
        ? ''
        : `[${String(requirementId).trim()}]`;
    const subject = `merge(acceptance): 合入 fix/bug-${bugId}${suffix}`;
    const trailer = 'Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>';
    const res = await this._git(acceptance.worktree, ['merge', '--no-ff', bugBranch, '-m', subject, '-m', trailer], {
      allowFail: true,
      timeoutMs: 180_000,
      // An acceptance worktree is a fresh checkout without node_modules; the project's
      // simple-git-hooks (lint-staged / commit-msg) cannot run there. The acceptance merge
      // commit is generated by the plugin with its own requirement id and trailer, so skip
      // those project hooks for this one command.
      env: { ...process.env, SKIP_SIMPLE_GIT_HOOKS: '1', HUSKY: '0' },
    });
    if (res.ok) return { merged: true, conflict: false, message: res.stdout.trim() };
    await this._git(acceptance.worktree, ['merge', '--abort'], { allowFail: true });
    return {
      merged: false,
      conflict: true,
      message: (res.stderr || res.stdout || 'merge 冲突').trim().split('\n').slice(-3).join(' ').slice(0, 400),
    };
  }

  /**
   * After a round merged its bugs into the local acceptance branch, align every local worktree
   * that already checks out that branch. Merging in the acceptance worktree advances the shared
   * branch ref, but another worktree that has the same branch checked out keeps its old index
   * and files until Git is told to catch up. This is generic: it never switches branches and
   * never touches worktrees on other branches. Only a clean worktree whose index is an older
   * commit tree (the stale-index lag) is reset; uncommitted edits are never overwritten.
   */
  async syncAcceptanceCheckouts({ project, branch }) {
    const repo = project?.path;
    if (!repo || !branch) return { ok: false, message: '缺少项目路径或验收分支' };
    const worktrees = await this.listWorktrees(repo);
    const checkouts = worktrees.filter((w) => w.branch === branch);
    if (!checkouts.length) {
      return { ok: true, aligned: 0, skipped: 0, message: `没有本地 worktree 检出 ${branch}` };
    }
    let aligned = 0;
    const skipped = [];
    for (const wt of checkouts) {
      const res = await this._alignStaleCheckout(wt.path);
      if (!res.ok) skipped.push(res.message);
      else if (res.aligned) aligned += 1;
    }
    if (skipped.length) {
      return {
        ok: false,
        aligned,
        skipped: skipped.length,
        message: `部分验收分支 worktree 未自动对齐：${skipped.join('；')}`,
      };
    }
    return {
      ok: true,
      aligned,
      skipped: 0,
      message: aligned ? `已对齐 ${aligned} 个验收分支 worktree` : '验收分支 worktree 已是最新',
    };
  }

  /**
   * Remove a worktree. Tries a clean remove, then force; always prunes.
   *
   * With `deleteBranches: true` this also deletes the bug branch locally and on `origin` (the
   * remote side of the worktree). The plugin only ever owns `fix/bug-*` branches, so any other
   * branch name is refused before anything is removed. `expectedBranch` (when supplied) must match
   * the target as well, and a worktree checked out on a different branch is never removed.
   * Missing worktrees / already-deleted branches are treated as success, which makes a partially
   * failed cleanup safe to retry. MR records are never touched here.
   */
  async cleanupWorktree({ project, worktree, branch = null, deleteBranches = false, expectedBranch = null }) {
    const resolved = path.resolve(String(worktree ?? ''));
    this.assertWorktreeCwd(resolved, project);
    const exists = await this._dirExists(resolved);
    const branchName = String(branch ?? '').trim();
    if (deleteBranches) {
      const expected = String(expectedBranch ?? branchName).trim();
      if (!branchName) {
        return {
          ok: false,
          message: '缺少要清理的修复分支名，未删除 worktree。',
          localRemoved: false,
          localBranchDeleted: false,
          remoteBranchDeleted: false,
        };
      }
      if (!branchName.startsWith('fix/bug-') || (expected && branchName !== expected)) {
        return {
          ok: false,
          message: `拒绝清理：分支 ${branchName} 不是当前 bug 的 fix/bug-* 分支，未删除 worktree。`,
          localRemoved: false,
          localBranchDeleted: false,
          remoteBranchDeleted: false,
        };
      }
      if (exists) {
        const cur = await this._git(resolved, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true });
        if (cur.ok) {
          const currentBranch = cur.stdout.trim();
          if (currentBranch !== branchName) {
            const shown = currentBranch === 'HEAD' ? 'detached HEAD' : currentBranch || '未知分支';
            return {
              ok: false,
              message: `worktree 当前位于 ${shown}，与待清理分支 ${branchName} 不一致，未删除 worktree。`,
              localRemoved: false,
              localBranchDeleted: false,
              remoteBranchDeleted: false,
            };
          }
        }
      }
    }
    let ok = true;
    let message = 'worktree 已清理，分支保留。';
    let localRemoved = false;
    if (exists) {
      let res = await this._git(project.path, ['worktree', 'remove', resolved], {
        allowFail: true,
        timeoutMs: 120_000,
      });
      if (!res.ok) {
        res = await this._git(project.path, ['worktree', 'remove', '--force', resolved], {
          allowFail: true,
          timeoutMs: 120_000,
        });
      }
      if (!res.ok) {
        ok = false;
        message = `git worktree remove 失败：${gitFailureText(res)}`;
      } else {
        localRemoved = true;
      }
    }
    await this._git(project.path, ['worktree', 'prune'], { allowFail: true });
    if (!ok || !deleteBranches) {
      return { ok, message, localRemoved, localBranchDeleted: false, remoteBranchDeleted: false };
    }

    let localBranchDeleted = false;
    let remoteBranchDeleted = false;
    let remoteBranchFound = false;

    if (await this._branchExistsLocal(project.path, branchName)) {
      const del = await this._git(project.path, ['branch', '-D', branchName], { allowFail: true });
      if (del.ok) localBranchDeleted = true;
      else {
        return {
          ok: false,
          message: `本地 worktree 已清理，但本地分支 ${branchName} 删除失败：${gitFailureText(del)}；未删除远端分支，可处理后重试。`,
          localRemoved,
          localBranchDeleted: false,
          remoteBranchDeleted: false,
        };
      }
    }

    const failures = [];
    const origin = await this._git(project.path, ['remote', 'get-url', 'origin'], { allowFail: true });
    if (origin.ok) {
      let remoteHeads = null;
      try {
        remoteHeads = await this.lsRemoteHeads(project.path, branchName);
      } catch (error) {
        failures.push(
          `无法查询远端分支 origin/${branchName}：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (remoteHeads) {
        remoteBranchFound = remoteHeads.includes(branchName);
        if (remoteBranchFound) {
          const del = await this._git(project.path, ['push', 'origin', '--delete', branchName], {
            allowFail: true,
            timeoutMs: 120_000,
          });
          if (del.ok) remoteBranchDeleted = true;
          else failures.push(`远端分支 origin/${branchName} 删除失败：${gitFailureText(del)}`);
        }
      }
    }

    if (failures.length) {
      return {
        ok: false,
        message: `本地 worktree 已清理，但分支清理未完成：${failures.join('；')}。可再次点击重试。`,
        localRemoved,
        localBranchDeleted,
        remoteBranchDeleted,
      };
    }
    return {
      ok: true,
      message:
        localBranchDeleted || remoteBranchFound
          ? `worktree 已清理，本地与远端分支 ${branchName} 已删除。`
          : `worktree 已清理；分支 ${branchName} 已不存在。`,
      localRemoved,
      localBranchDeleted,
      remoteBranchDeleted,
      remoteBranchFound,
    };
  }

  async listWorktrees(projectPath) {
    const res = await this._git(projectPath, ['worktree', 'list', '--porcelain'], { allowFail: true });
    if (!res.ok) return [];
    const entries = [];
    let current = null;
    for (const line of res.stdout.split('\n')) {
      if (line.startsWith('worktree ')) {
        current = { path: line.slice('worktree '.length).trim(), branch: null, head: null };
        entries.push(current);
      } else if (current && line.startsWith('branch '))
        current.branch = line.slice('branch '.length).replace('refs/heads/', '');
      else if (current && line.startsWith('HEAD ')) current.head = line.slice('HEAD '.length).trim();
    }
    return entries;
  }
}

export function createGitOps(options = {}) {
  return new GitOps(options);
}

export { samePath, isInside };
