import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BugDoctorService } from '../../src/host/service.js';
import { BugDoctorError } from '../../src/host/errors.js';

export const silentLogger = { info() {}, warn() {}, error() {} };

export async function makeTempDir(prefix = 'fbd-test-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export class FakeGitOps {
  constructor({ root }) {
    this.root = root;
    this.calls = [];
    this.commits = new Map();
    this.heads = new Map();
    this.worktrees = new Set();
    this.seq = 0;
    this.probeResult = null;
    this.remoteBranchExistsResult = true;
    /** `lsRemoteHeads` result for branch-list refreshes; tests mutate it between calls. */
    this.lsRemoteHeadsResult = ['main', 'feature/x'];
    this.lsRemoteHeadsError = null;
    this.mergeResult = { merged: true, conflict: false, message: '' };
    this.failPush = 0;
    this.failAmend = false;
    this.cleanupResult = { ok: true, message: 'worktree 已清理，本地与远端分支已删除。' };
    /** Set to a string[] to enable the Runner's non-production-only change gate. */
    this.changedFilesResult = null;
    this.changedFilesError = null;
  }

  setCommit(worktree, { subject, body }) {
    this.seq += 1;
    const hash = `commit${String(this.seq).padStart(4, '0')}`;
    this.heads.set(worktree, hash);
    this.commits.set(worktree, { hash, subject, body });
    return hash;
  }

  async probe() {
    this.calls.push(['probe']);
    if (!this.probeResult) throw new BugDoctorError('not_git_repo', '不是 Git 仓库（fake）');
    return { ...this.probeResult, branches: [...(this.probeResult.branches ?? [])] };
  }

  async ensureWorktree({ project, bug, requirement }) {
    const wt = path.join(this.root, project.title || 'project', `wt-bug-${bug.bugId}`);
    const branch = bug.branch || `fix/bug-${bug.bugId}`;
    const reused = this.worktrees.has(wt);
    this.worktrees.add(wt);
    if (!this.heads.has(wt)) this.heads.set(wt, 'base0000');
    this.calls.push(['ensureWorktree', { worktree: wt, branch, reused, baseBranch: requirement.developmentBranch }]);
    return { worktree: wt, branch, reused, baseBranch: requirement.developmentBranch };
  }

  async head(wt) {
    return this.heads.get(wt) ?? 'base0000';
  }

  async commitInfo(wt) {
    return this.commits.get(wt) ?? { hash: this.heads.get(wt) ?? 'base0000', subject: 'chore: base', body: '' };
  }

  async status() {
    return { dirty: false, porcelain: '', diffStat: '' };
  }

  async changedFiles(worktree, baseHead, head = 'HEAD') {
    this.calls.push(['changedFiles', { worktree, baseHead, head }]);
    if (this.changedFilesError) throw this.changedFilesError;
    return this.changedFilesResult;
  }

  async amendCommit({ worktree, subject, body }) {
    this.calls.push(['amendCommit', { worktree, subject, body }]);
    if (this.failAmend) throw new Error('amend failed (fake)');
    this.setCommit(worktree, { subject, body });
    return this.commitInfo(worktree);
  }

  async push({ worktree, branch }) {
    this.calls.push(['push', { worktree, branch }]);
    if (this.failPush > 0) {
      this.failPush -= 1;
      throw new Error('push rejected (fake)');
    }
    return true;
  }

  async ensureAcceptanceWorktree({ project, requirement, date, acceptanceBranch = null }) {
    const targetBranch = acceptanceBranch || `fix/${date}_id_${requirement.workItemId}`;
    const suffix = targetBranch.replace(/^fix\//, '');
    const wt = path.join(this.root, project.title || 'project', `acc-${suffix}`);
    this.calls.push(['ensureAcceptanceWorktree', { worktree: wt, branch: targetBranch, date }]);
    return { worktree: wt, branch: targetBranch, reused: false };
  }

  async mergeIntoAcceptance({ acceptance, bugBranch, bugId, requirementId }) {
    this.calls.push(['mergeIntoAcceptance', { bugBranch, bugId, requirementId, acceptance }]);
    return { ...this.mergeResult };
  }

  async syncAcceptanceCheckouts({ project, branch }) {
    this.calls.push(['syncAcceptanceCheckouts', { project, branch }]);
    return { ok: true, message: `验收分支 worktree 已是最新` };
  }

  async cleanupWorktree({ worktree, branch = null, deleteBranches = false }) {
    this.calls.push(['cleanupWorktree', { worktree, branch, deleteBranches }]);
    this.worktrees.delete(worktree);
    return { ...this.cleanupResult };
  }

  async remoteBranchExists(_projectPath, branch) {
    this.calls.push(['remoteBranchExists', branch]);
    return this.remoteBranchExistsResult;
  }

  async lsRemoteHeads(_repoPath, branch = null) {
    this.calls.push(['lsRemoteHeads', branch]);
    if (this.lsRemoteHeadsError) throw this.lsRemoteHeadsError;
    const heads = [...this.lsRemoteHeadsResult];
    return branch ? heads.filter((name) => name === branch) : heads;
  }
}

export class FakeTrellis {
  constructor(result) {
    this.result = result ?? {
      ok: true,
      version: '0.6.17',
      versionMatches: true,
      warnings: [],
      missing: [],
      checks: { trellisDir: true, startSkill: true, finishSkill: true, taskHelp: true, cli: true },
    };
    this.calls = 0;
  }

  async probe() {
    this.calls += 1;
    return this.result;
  }

  async gate() {
    this.calls += 1;
    return this.result;
  }
}

export class FakeFeishu {
  constructor() {
    this.defects = [];
    this.defectDetails = new Map();
    this.calls = [];
    this.queryError = null;
    this.transitionResult = {
      ok: true,
      from: '待处理',
      to: '待验证',
      message: '已流转至「待验证」',
      steps: ['处理中', '待验证'],
    };
    this.transitionError = null;
    this.spaces = [
      { id: 'chapanda_project', name: '国内专属云空间', simpleName: 'chapanda_project' },
      { id: '6791b5de6c4a6b6275d749cf', name: '国内共享云空间', simpleName: 'saas-customized' },
    ];
    this.requirements = [
      {
        workItemId: '712374811',
        requirementId: '712374811',
        projectKey: 'chapanda_project',
        title: '数据面板二期需求',
        url: 'https://project.feishu.cn/chapanda_project/story/detail/712374811',
        status: '进行中',
      },
    ];
  }

  async verify() {
    this.calls.push(['verify']);
    return { ok: true, spaces: this.spaces, statuses: [] };
  }

  async loadMyRequirements() {
    this.calls.push(['loadMyRequirements']);
    return this.requirements.map((r) => ({ ...r }));
  }

  async findRequirement({ workItemId, url }) {
    this.calls.push(['findRequirement', workItemId, url]);
    const id = String(workItemId ?? '712374811');
    const known = this.requirements.find((r) => r.workItemId === id);
    if (known) return { ...known };
    return {
      workItemId: id,
      requirementId: id,
      projectKey: 'chapanda_project',
      title: `需求 ${id}`,
      url: url || `https://project.feishu.cn/chapanda_project/story/detail/${id}`,
      status: '进行中',
    };
  }

  async queryPendingDefects(params) {
    this.calls.push(['queryPendingDefects', params]);
    if (this.queryError) throw this.queryError;
    return this.defects.map((d) => ({ ...d }));
  }

  async fetchDefect({ bugId }) {
    this.calls.push(['fetchDefect', bugId]);
    const known = this.defectDetails.get(String(bugId));
    if (known) return { ...known };
    return {
      bugId: String(bugId),
      title: `缺陷 ${bugId}`,
      url: `https://project.feishu.cn/chapanda_project/issue/detail/${bugId}`,
      status: '待处理',
      priority: 'P2',
      description: '缺陷描述',
      linkedStory: '712374811',
      comments: [],
      attachments: [],
      fields: [],
      fieldMap: {},
    };
  }

  async downloadAttachment() {
    throw new Error('download not stubbed');
  }

  async transitionBug(params) {
    this.calls.push(['transitionBug', params]);
    if (this.transitionError) throw this.transitionError;
    return { ...this.transitionResult };
  }
}

export class FakeReview {
  constructor() {
    this.calls = [];
    this.checkMergedCalls = [];
    this.checkMergedResult = false;
  }

  async create(ctx) {
    this.calls.push(ctx);
    return {
      platform: ctx.project?.platform === 'yunxiao' ? 'yunxiao' : 'github',
      id: `mr-${this.calls.length}`,
      number: this.calls.length,
      url: `https://example.test/mr/${this.calls.length}`,
      label: `MR #${this.calls.length}`,
      merged: false,
    };
  }

  async checkMerged(args) {
    this.checkMergedCalls.push(args);
    return this.checkMergedResult;
  }
}

/**
 * Scripted fix-session driver. A "script" is:
 *   { commit?: boolean, subject?, body?, outcome?, selfCheck?, fixSummary?, reasonCode?, reason?, onLaunch? }
 * By default it creates a compliant commit in the fake git worktree, then reports completed.
 */
export function makeFakeFixDriver(fakeGit) {
  const state = {
    calls: [],
    cancels: [],
    script: null,
    /** @type {null | (() => Promise<void>)} */
    blocker: null,
  };
  const driver = {
    state,
    setScript(next) {
      state.script = next;
    },
    async launch(input) {
      state.calls.push(input);
      if (typeof input.onSession === 'function') await input.onSession('fake-session-1');
      if (state.blocker) await state.blocker(input);
      const script = typeof state.script === 'function' ? await state.script(input) : (state.script ?? {});
      if (script.onLaunch) await script.onLaunch(input);
      if (script.outcome === 'not_completed') {
        return {
          sessionId: 'fake-session-1',
          outcome: 'not_completed',
          fixSummary: script.fixSummary ?? '',
          selfCheck: script.selfCheck ?? null,
          reasonCode: script.reasonCode ?? 'other',
          reason: script.reason ?? 'scripted not_completed',
          evidence: script.evidence ?? null,
          report: null,
          ...(script.delivery ? { delivery: script.delivery } : {}),
        };
      }
      if (script.commit !== false) {
        fakeGit.setCommit(input.worktree, {
          subject: script.subject ?? `fix(ui): 修复缺陷 #${input.bug?.bugId ?? ''}[${input.requirement.workItemId}]`,
          body: script.body ?? 'Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>',
        });
      }
      return {
        sessionId: 'fake-session-1',
        outcome: 'completed',
        fixSummary:
          script.fixSummary ??
          '现象：按钮错位\n根因：样式缺少 flex\n修法：补充样式\n影响面：仅缺陷组件\n自测：单测通过',
        selfCheck: script.selfCheck ?? { rounds: 1, passed: true, residual: [] },
        reasonCode: null,
        reason: null,
        evidence: script.evidence ?? null,
        report: null,
        ...(script.delivery ? { delivery: script.delivery } : {}),
      };
    },
    async cancel(input) {
      state.cancels.push(input);
      return true;
    },
  };
  return driver;
}

export class FakeDshCredentials {
  constructor() {
    this.map = new Map();
    this.calls = [];
  }

  async readRecord(key) {
    this.calls.push(['readRecord', key]);
    return this.map.get(key);
  }

  async modifyRecord(key, mutate) {
    this.calls.push(['modifyRecord', key]);
    const current = this.map.get(key);
    const next = await mutate(current);
    if (next !== undefined) this.map.set(key, next);
    return next ?? current;
  }

  async deleteRecord(key) {
    this.calls.push(['deleteRecord', key]);
    this.map.delete(key);
  }

  async describeRecord(key) {
    const rec = this.map.get(key);
    return { configured: Boolean(rec), kind: rec?.kind, writable: true };
  }

  async listRecords() {
    return [...this.map.entries()].map(([key, rec]) => ({ key, kind: rec.kind }));
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Build a service wired with fakes + a temp dataDir. With `seedProject: true` it adds a GitHub
 * project (`acme/demo-app`) and the requirement 712374811 through the real RPC methods.
 */
export async function createTestHost({
  seedProject = true,
  trellisResult = null,
  config = {},
  withFeishu = true,
  ctx = null,
  overrides = {},
} = {}) {
  const base = await makeTempDir('fbd-host-');
  const dataDir = path.join(base, 'data-root');
  const repoDir = path.join(base, 'demo-app');
  await fs.mkdir(repoDir, { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });
  const git = new FakeGitOps({ root: path.join(base, 'worktrees') });
  git.probeResult = {
    path: repoDir,
    toplevel: repoDir,
    title: 'demo-app',
    defaultBranch: 'main',
    remoteUrl: 'https://github.com/acme/demo-app.git',
    remoteHost: 'github.com',
    platform: 'github',
    orgId: null,
    repo: 'acme/demo-app',
    branches: ['main', 'feature/x'],
    warnings: [],
  };
  const trellis = new FakeTrellis(trellisResult ?? undefined);
  const feishu = new FakeFeishu();
  const review = new FakeReview();
  const driver = makeFakeFixDriver(git);
  const dshCredentials = new FakeDshCredentials();
  const notifications = [];
  const notify = async (payload) => {
    notifications.push(payload);
    return { ok: true };
  };
  const service = new BugDoctorService({
    config: {
      dataDir,
      retryDelayMs: 0,
      timezone: 'Asia/Shanghai',
      tickIntervalMs: 60000,
      watchHeartbeatMs: 30,
      // keep tests independent from the machine's real global MCP config
      globalMcpServersFile: path.join(base, 'no-such-global-servers.json'),
      globalSecretsFile: path.join(base, 'no-such-global-secrets.json'),
      ...config,
    },
    ctx,
    credentials: dshCredentials,
    logger: silentLogger,
    overrides: {
      git,
      trellis,
      ...(withFeishu ? { feishuClient: feishu } : {}),
      fixDriver: driver,
      review,
      notify,
      env: {},
      ...overrides,
    },
  });
  await service.init();
  let project = null;
  let requirement = null;
  if (seedProject) {
    project = await service.addProject(repoDir);
    requirement = await service.importRequirement(project.id, { workItemId: '712374811' });
  }
  return {
    service,
    base,
    dataDir,
    repoDir,
    git,
    trellis,
    feishu,
    review,
    driver,
    dshCredentials,
    notifications,
    project,
    requirement,
  };
}

/** Poll until the predicate returns truthy or the timeout elapses. */
export async function waitUntil(predicate, { timeoutMs = 8000, intervalMs = 10 } = {}) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timed out');
    await sleep(intervalMs);
  }
}

export function makeDefect(bugId, overrides = {}) {
  return {
    bugId: String(bugId),
    title: `缺陷 ${bugId}`,
    url: `https://project.feishu.cn/chapanda_project/issue/detail/${bugId}`,
    priority: 'P2',
    status: '待处理',
    ...overrides,
  };
}
