/**
 * BugDoctorService — the 36-method UI ↔ Host contract (35 RPC + watchSnapshot over SSE).
 *
 * Constructed by `index.js` with the running Cordis context; tests can construct it directly
 * with a temp dataDir and injected fakes (`overrides`).
 */
import path from 'node:path';
import { BugDoctorError, NOT_CONFIGURED_MESSAGES, sanitizeMessage } from './errors.js';
import { resolveConfig, isValidDoctorLogDir, defaultSecretFilePath } from './config.js';
import { Registry } from './registry.js';
import { LogStore } from './logstore.js';
import {
  CredentialStore,
  CREDENTIAL_KINDS,
  defaultCredentialState,
  credentialTail,
  assertCredentialKind,
} from './credentials.js';
import { GitOps, samePath } from './git.js';
import { TrellisProbe } from './trellis.js';
import { FeishuMcpClient } from './clients/feishu-mcp.js';
import { CodeupClient } from './clients/codeup.js';
import { GithubClient } from './clients/github.js';
import { FeishuBotNotifier } from './clients/feishu-bot.js';
import { ReviewService } from './phases/review.js';
import { ReportStore } from './report.js';
import { DshFixSessionDriver } from './phases/fix-session.js';
import { Runner, findBugInState as findBugInStateUtil } from './runner.js';
import { Scheduler } from './scheduler.js';
import {
  nextFire as computeNextFire,
  compileTrigger,
  describeTrigger,
  TriggerExprError,
  PRESET_EXPRESSIONS,
  formatLocalDate,
} from './util/rrule-lite.js';
import { makePhase } from './util/phase.js';
import { randomId, parseWorkItemId, parseFeishuWorkItemUrl } from './util/ids.js';
import { evaluateDefects, selectPendingPool } from './phases/pull.js';
import { shouldAutoUnignore } from './decide.js';
import { buildLogDoc } from './docbuilder.js';
import { buildRunSummary } from './summary.js';
import { parseRemoteUrl } from './remote-url.js';
import {
  normalizeFeedbackAttachments,
  removeSavedAttachments,
  saveNormalizedFeedbackAttachments,
} from './feedback-attachments.js';
import {
  getBuiltinSelfCheckPrompt,
  getGlobalSelfCheckPrompt,
  isGlobalSelfCheckPromptCustom,
  normalizeSelfCheckPrompt,
  removeProjectSelfCheckPrompt,
  resolveProjectSelfCheckPrompt,
  writeProjectSelfCheckPrompt,
} from './self-check.js';

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function nowIsoOf(now) {
  const d = now instanceof Date ? now : new Date(now);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function requireString(value, message) {
  if (typeof value !== 'string' || !value.trim()) throw new BugDoctorError('invalid_args', message);
  return value.trim();
}

/** Optional free-form text (feedback / supplement): undefined/null/blank => ''; non-string is invalid. */
function optionalText(value, label) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new BugDoctorError('invalid_args', `${label}必须是文本。`);
  return value.trim();
}

function requireObject(value, message) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BugDoctorError('invalid_args', message);
  return value;
}

function isAbsolutePath(p) {
  return typeof p === 'string' && (/^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\'));
}

/** Optional prompt argument: undefined means "use the caller-selected default", blank is invalid. */
function resolvePromptArg(value, fallback) {
  if (value === undefined || value === null) return fallback;
  const normalized = normalizeSelfCheckPrompt(value);
  if (!normalized) throw new BugDoctorError('invalid_settings', '自检提示词不能为空。');
  return normalized;
}

function isPlaceholderRequirementTitle(title, workItemId) {
  const text = String(title ?? '').trim();
  return !text || text === `飞书需求 ${workItemId}`;
}

/** True when a requirement record still carries placeholder metadata from a failed lookup. */
function requirementMetadataLooksBroken(req) {
  if (!req) return true;
  const key = String(req.projectKey ?? '').trim();
  const url = String(req.url ?? '').trim();
  return (
    !key ||
    key === 'unknown' ||
    !/^https?:\/\//i.test(url) ||
    url.includes('/unknown/') ||
    isPlaceholderRequirementTitle(req.title, req.workItemId)
  );
}

function getCtxService(ctx, name) {
  if (!ctx) return undefined;
  try {
    if (typeof ctx.get === 'function') {
      const found = ctx.get(name);
      if (found) return found;
    }
  } catch {
    /* ignore */
  }
  try {
    return ctx[name];
  } catch {
    return undefined;
  }
}

const defaultLogger = {
  info: (...args) => console.log('[feishu-bug-doctor]', ...args),
  warn: (...args) => console.warn('[feishu-bug-doctor]', ...args),
  error: (...args) => console.error('[feishu-bug-doctor]', ...args),
};

export class BugDoctorService {
  /**
   * @param {object} [options]
   * @param {object} [options.config]        raw plugin config (merged with defaults)
   * @param {object|null} [options.ctx]      Cordis context (optional services resolved lazily)
   * @param {object|null} [options.credentials] ctx.credentials adapter (readRecord/modifyRecord/deleteRecord)
   * @param {() => Date} [options.now]
   * @param {Function} [options.fetchImpl]
   * @param {Function} [options.execFileImpl]
   * @param {object} [options.overrides]     test seams: git, trellis, feishuClient, codeupClient, githubClient,
   *                                         fixDriver, review, notify, getSessionController, notifier, env
   * @param {object} [options.logger]
   */
  constructor({
    config = {},
    ctx = null,
    credentials = null,
    now = () => new Date(),
    fetchImpl = null,
    execFileImpl = null,
    overrides = {},
    logger = null,
  } = {}) {
    this.config = resolveConfig(config);
    this.ctx = ctx;
    this.credentials = credentials ?? null;
    this.now = now;
    this.fetchImpl = fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.execFileImpl = execFileImpl;
    this.overrides = overrides ?? {};
    this.logger = logger ?? defaultLogger;
    this.registry = null;
    this.logstore = null;
    this.credStore = null;
    this.gitOps = null;
    this.trellisProbe = null;
    this.reportStore = new ReportStore();
    this.fixDriver = null;
    this.review = null;
    this.runner = null;
    this.scheduler = null;
    this.watchers = new Set();
    /** In-flight branch-list refreshes keyed by project id, so concurrent callers share one ls-remote. */
    this._branchRefreshes = new Map();
    this.initError = null;
    this._initPromise = null;
    this._resolveReady = null;
    this.ready = new Promise((resolve) => {
      this._resolveReady = resolve;
    });
  }

  /* -------------------------------------------------------------------- lifecycle */

  async init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = (async () => {
      try {
        this.registry = new Registry({
          dataDir: this.config.dataDir,
          config: this.config,
          now: this.now,
          logger: this.logger,
        });
        this.registry.snapshotBuilder = (state) => this.buildSnapshot(state);
        await this.registry.load();
        this.logstore = new LogStore({
          doctorLogDir: this.registry.state.settings.doctorLogDir || this.config.doctorLogDir,
          logger: this.logger,
        });
        this.credStore = new CredentialStore({
          dshCredentials: this.credentials ?? null,
          meta: this.registry.state.credentialMeta,
          globalMcpServersFile: this.config.globalMcpServersFile,
          globalSecretsFile: this.config.globalSecretsFile,
          env: this.overrides.env ?? process.env,
        });
        this.gitOps =
          this.overrides.git ??
          new GitOps({
            execFileImpl: this.execFileImpl ?? undefined,
            worktreesRoot: this.config.worktreesRoot ?? null,
            logger: this.logger,
          });
        this.trellisProbe =
          this.overrides.trellis ??
          new TrellisProbe({
            execFileImpl: this.execFileImpl ?? undefined,
            expectedVersion: this.config.expectedTrellisVersion,
            logger: this.logger,
          });
        this.reportStore = this.reportStore ?? new ReportStore();
        const getSessionController =
          this.overrides.getSessionController ?? (() => getCtxService(this.ctx, 'sessionController'));
        const getWorkspaceRegistry =
          this.overrides.getWorkspaceRegistry ?? (() => getCtxService(this.ctx, 'workspaceRegistry'));
        const getWorkingDirectory =
          this.overrides.getWorkingDirectory ?? (() => getCtxService(this.ctx, 'workingDirectory'));
        const getFileUploads = this.overrides.getFileUploads ?? (() => getCtxService(this.ctx, 'fileUploads'));
        this.fixDriver =
          this.overrides.fixDriver ??
          new DshFixSessionDriver({
            getSessionController,
            getWorkspaceRegistry,
            getWorkingDirectory,
            getFileUploads,
            reportStore: this.reportStore,
            timeZone: this.config.timezone,
            logger: this.logger,
          });
        this.review =
          this.overrides.review ??
          new ReviewService({
            getCodeupClient: () => this.getCodeupClient(),
            getGithubClient: () => this.getGithubClient(),
            logger: this.logger,
          });
        this.runner = new Runner({
          registry: this.registry,
          logstore: this.logstore,
          config: this.config,
          now: this.now,
          getFeishu: () => this.getFeishuClient(),
          git: this.gitOps,
          trellis: this.trellisProbe,
          fixSession: this.fixDriver,
          review: this.review,
          notify: this.overrides.notify ?? ((payload) => this.notifyRun(payload)),
          logger: this.logger,
        });
        this.scheduler = new Scheduler({
          registry: this.registry,
          runner: this.runner,
          now: this.now,
          timezone: this.config.timezone,
          logger: this.logger,
        });
        this.registry.onChange(() => this._broadcastSnapshot());
        await this.runner.reconcile();
        // Repair legacy placeholder requirement rows before the first snapshot so the 飞书 link
        // and title are usable without waiting for a manual refresh.
        await this._healBrokenRequirements();
        this._broadcastSnapshot();
      } catch (error) {
        this.initError = error instanceof Error ? error.message : String(error);
        if (this.logger && typeof this.logger.error === 'function') {
          this.logger.error('[feishu-bug-doctor] init failed:', error);
        }
      } finally {
        if (this._resolveReady) this._resolveReady();
      }
    })();
    return this._initPromise;
  }

  async whenReady() {
    await this.ready;
    return this;
  }

  /** Drop live SSE watcher subscriptions (called when the plugin is unloaded). */
  dispose() {
    this.watchers.clear();
    try {
      this.runner?.shutdown?.();
    } catch {
      /* best effort */
    }
  }

  /** Called by index.js on the 60s timer. */
  async tick() {
    await this.whenReady();
    if (!this.scheduler) return { evaluated: 0, fired: [], errors: [] };
    return this.scheduler.tick();
  }

  /* ---------------------------------------------------------------------- snapshot */

  buildSettingsView(state) {
    const credentials = {};
    for (const kind of CREDENTIAL_KINDS) {
      const meta = state.credentialMeta?.[kind] ?? defaultCredentialState();
      credentials[kind] = {
        configured: Boolean(meta.configured),
        tail: meta.tail ?? null,
        storageMode: meta.storageMode === 'file' ? 'file' : 'dsh',
        filePath: meta.filePath ?? null,
        verifiedAt: meta.verifiedAt ?? null,
        verifyStatus: meta.verifyStatus ?? 'unknown',
        verifyMessage: meta.verifyMessage ?? null,
        spacesCount: meta.spacesCount ?? null,
      };
    }
    let globalImportAvailable;
    try {
      globalImportAvailable = Boolean(this.credStore?.globalImportAvailable?.());
    } catch {
      globalImportAvailable = false;
    }
    const firstYunxiao = (state.projects ?? []).find((p) => p.platform === 'yunxiao' && p.orgId);
    const firstGithub = (state.projects ?? []).find((p) => p.platform === 'github' && p.repo);
    const githubOwner = firstGithub?.repo ? String(firstGithub.repo).split('/')[0] : null;
    return {
      concurrency: state.settings.concurrency,
      selfCheckMaxRounds: state.settings.selfCheckMaxRounds,
      doctorLogDir: state.settings.doctorLogDir,
      dataDir: this.config.dataDir,
      notifyCard: state.settings.notifyCard !== false,
      requireRequirementId: state.settings.requireRequirementId !== false,
      globalSelfCheckPrompt: getGlobalSelfCheckPrompt(state),
      globalSelfCheckPromptIsCustom: isGlobalSelfCheckPromptCustom(state),
      credentials,
      globalImportAvailable,
      codeupOrgHint: firstYunxiao?.orgId ?? null,
      githubAccountHint: githubOwner ? `${githubOwner} · fine-grained PAT` : null,
      secretFilePathDefault: this.config.secretFilePathDefault ?? defaultSecretFilePath(),
      savedAt: state.settings.savedAt ?? null,
      workspaceHint: '凭证仅保存在本机 · 数据目录不在项目里',
    };
  }

  buildSnapshot(state = this.registry.state) {
    const pendingPool = {};
    for (const req of state.requirements ?? []) {
      pendingPool[req.id] = state.pendingPool?.[req.id] ?? [];
    }
    // Any stray pool entries not attached to a current requirement are kept too.
    for (const [key, value] of Object.entries(state.pendingPool ?? {})) {
      if (!pendingPool[key]) pendingPool[key] = value;
    }
    return {
      rev: Number(state.rev) || 0,
      generatedAt: nowIsoOf(this.now()),
      now: nowIsoOf(this.now()),
      projects: (state.projects ?? []).map((project) => this._projectView(project, state)),
      requirements: clone(state.requirements ?? []),
      triggers: clone(state.triggers ?? []),
      runs: clone(state.runs ?? []),
      bugs: clone(state.bugs ?? []),
      pendingPool: clone(pendingPool),
      pendingSyncedAt: clone(state.pendingSyncedAt ?? {}),
      settings: this.buildSettingsView(state),
      health: clone(state.health ?? {}),
    };
  }

  /** Project payload shown by the UI: effective prompt + whether the project file overrides it. */
  _projectView(project, state = this.registry.state) {
    const resolved = resolveProjectSelfCheckPrompt(state, project);
    return {
      ...clone(project),
      selfCheckPrompt: resolved.prompt,
      selfCheckPromptIsCustom: resolved.isCustom,
    };
  }

  getSnapshot() {
    if (!this.registry)
      return this.buildSnapshot({
        rev: 0,
        projects: [],
        requirements: [],
        triggers: [],
        runs: [],
        bugs: [],
        pendingPool: {},
        pendingSyncedAt: {},
        settings: {
          concurrency: this.config.concurrency,
          selfCheckMaxRounds: this.config.selfCheckMaxRounds,
          doctorLogDir: this.config.doctorLogDir,
          notifyCard: true,
          requireRequirementId: this.config.requireRequirementId !== false,
          selfCheckPrompt: null,
          savedAt: null,
        },
        credentialMeta: null,
        health: {},
      });
    return this.buildSnapshot(this.registry.state);
  }

  getRev() {
    return this.registry?.state?.rev ?? 0;
  }

  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    this.watchers.add(listener);
    return () => this.watchers.delete(listener);
  }

  _broadcastSnapshot() {
    if (!this.watchers.size) return;
    let snapshot;
    try {
      snapshot = this.getSnapshot();
    } catch (error) {
      if (this.logger && typeof this.logger.warn === 'function')
        this.logger.warn('build snapshot failed', error?.message ?? error);
      return;
    }
    for (const listener of [...this.watchers]) {
      try {
        listener(snapshot);
      } catch {
        /* a broken watcher must not break others */
      }
    }
  }

  /* ---------------------------------------------------------------- base helpers */

  _state() {
    return this.registry.state;
  }

  _requireProject(id) {
    const project = this._state().projects.find((p) => p.id === id);
    if (!project) throw new BugDoctorError('not_found', '项目不存在或已移出。');
    return project;
  }

  _requireRequirement(id) {
    const req = this._state().requirements.find((r) => r.id === id);
    if (!req) throw new BugDoctorError('not_found', `需求 ${id} 不存在`);
    return req;
  }

  _requireBug(bugKey) {
    const found = findBugInStateUtil(this._state(), bugKey);
    if (!found) throw new BugDoctorError('not_found', `缺陷 ${bugKey} 不存在`);
    return found;
  }

  _allBugs() {
    const state = this._state();
    return [...state.bugs, ...Object.values(state.pendingPool ?? {}).flat()];
  }

  _logDirName() {
    return this.registry.state.settings.doctorLogDir || this.config.doctorLogDir || '.doctor-log';
  }

  _findRunForBug(bug) {
    if (!bug?.runKey) return null;
    return this._state().runs.find((r) => r.runKey === bug.runKey) ?? null;
  }

  async _writeLogFromBug(bug, requirement, project, { statusOverride = null } = {}) {
    if (!bug || !requirement || !project) return null;
    const run = this._findRunForBug(bug);
    // A pending/discovered bug without a run has no log yet.
    if (!run && !bug.runKey) return null;
    const date = run?.date ?? formatLocalDate(this.now(), this.config.timezone);
    const doc = buildLogDoc({ bug, requirement, project, run, now: this.now(), statusOverride });
    try {
      return await this.logstore.write(project.path, date, requirement.workItemId, bug.bugId, doc, {
        logDirName: this._logDirName(),
      });
    } catch (error) {
      if (this.logger && typeof this.logger.warn === 'function') {
        this.logger.warn('[feishu-bug-doctor] 写医生日志失败:', error?.message ?? error);
      }
      return null;
    }
  }

  /* -------------------------------------------------------------- state transitions */

  /**
   * Accept a bug (radio "验收通过" + submit). Local log/registry is written first; the Feishu
   * transition is best effort and never rolls back the local acceptance. Calling again retries
   * a failed transition.
   */
  async accept(bugKey) {
    const found = this._requireBug(bugKey);
    const bug = found.bug;
    if (bug.acceptanceStatus === 'rejected') {
      throw new BugDoctorError('conflict', '该缺陷已进入返工，请等待返工完成后再验收。');
    }
    if (bug.status !== 'completed' && bug.status !== 'not_completed') {
      throw new BugDoctorError('conflict', '只有待验收的缺陷可以提交验收通过。');
    }
    const wasAccepted = bug.acceptanceStatus === 'accepted';
    const wasAwaiting = bug.status === 'completed' && !wasAccepted;
    const wasFailed = Boolean(bug.feishuState?.failed);
    const req = this._requireRequirement(bug.requirementId);
    const project = this._requireProject(req.projectId);
    const at = this.now();
    const now = at.toISOString();
    const from = bug.feishuState?.from ?? project.statusMapping?.pending ?? '待处理';
    const to = project.statusMapping?.verifying ?? '待验证';
    await this.registry.mutate((state) => {
      const live = findBugInStateUtil(state, bugKey)?.bug;
      if (!live) return;
      live.acceptanceStatus = 'accepted';
      live.acceptedAt = live.acceptedAt ?? now;
      live.rejectedAt = null;
      live.acceptanceFeedback = null;
      live.acceptanceAttachments = [];
      live.status = 'completed';
      live.updatedAt = now;
      live.phases = [
        ...(live.phases ?? []),
        makePhase({
          ...this._phaseInput(
            wasFailed || wasAccepted ? '重试流转 · 验收通过' : '验收通过',
            wasFailed ? `写回 accepted · 重试飞书流转 ${from} → ${to}` : `写回 accepted · 飞书 ${from} → ${to}`,
            'ok',
            at,
          ),
        }),
      ];
      const run = state.runs.find((r) => r.runKey === live.runKey);
      if (run) {
        if (wasAwaiting) {
          run.counts.awaitingAcceptance = Math.max(0, (run.counts.awaitingAcceptance ?? 0) - 1);
          run.counts.accepted = (run.counts.accepted ?? 0) + 1;
        }
        const runBugs = state.bugs.filter((b) => b.runKey === run.runKey);
        if (runBugs.length && runBugs.every((b) => b.acceptanceStatus === 'accepted')) {
          run.status = 'completed';
        }
      }
    });
    let latest = this._findBugForService(bugKey) ?? bug;
    await this._writeLogFromBug(latest, req, project);

    // Feishu transition (best effort; local acceptance never rolled back)
    let transition;
    try {
      const feishu = await this.getFeishuClient();
      const targets = [project.statusMapping?.processing, project.statusMapping?.verifying].filter(Boolean);
      const res = await feishu.transitionBug({
        projectKey: req.projectKey,
        bugId: latest.bugId,
        workItemType: 'issue',
        targets,
        now: at,
      });
      transition = {
        ok: Boolean(res?.ok),
        message: res?.message ?? null,
        from: res?.from ?? from,
        to: res?.to ?? (res?.ok ? to : from),
      };
      const attempts = (latest.feishuState?.attempts ?? 0) + 1;
      await this.registry.mutate((state) => {
        const live = findBugInStateUtil(state, bugKey)?.bug;
        if (!live) return;
        live.feishuState = {
          from: transition.from ?? from,
          to: transition.to ?? (transition.ok ? to : from),
          transitionedAt: transition.ok ? now : null,
          failed: !transition.ok,
          message: transition.ok ? (wasFailed ? '重试流转成功 · 已进入待验证' : null) : transition.message,
          attempts,
        };
        live.updatedAt = this.now().toISOString();
      });
      latest = this._findBugForService(bugKey) ?? latest;
      await this._writeLogFromBug(latest, req, project);
    } catch (error) {
      const message =
        error?.code === 'not_configured'
          ? '未配置飞书 Token，未执行状态流转'
          : sanitizeMessage(error instanceof Error ? error.message : String(error));
      transition = { ok: false, message, from, to: null };
      await this.registry.mutate((state) => {
        const live = findBugInStateUtil(state, bugKey)?.bug;
        if (!live) return;
        live.feishuState = {
          from: live.feishuState?.from ?? from,
          to: live.feishuState?.to ?? live.feishuState?.from ?? from,
          transitionedAt: live.feishuState?.transitionedAt ?? null,
          failed: true,
          message,
          attempts: (live.feishuState?.attempts ?? 0) + 1,
        };
        live.updatedAt = this.now().toISOString();
      });
      latest = this._findBugForService(bugKey) ?? latest;
      await this._writeLogFromBug(latest, req, project);
    }
    return { bug: clone(latest), transition };
  }

  _findBugForService(bugKey) {
    const found = findBugInStateUtil(this._state(), bugKey);
    return found ? found.bug : null;
  }

  /** Reject acceptance with feedback and/or attachments → log/registry rejected + immediate rework run. */
  async reject(bugKey, feedback, selfCheckPrompt, attachments) {
    const trimmed = optionalText(feedback, '验收反馈');
    const normalizedAttachments = normalizeFeedbackAttachments(attachments);
    if (!trimmed && !normalizedAttachments.length) {
      throw new BugDoctorError('invalid_args', '验收不通过时必须填写验收反馈或上传反馈附件。');
    }
    const found = this._requireBug(bugKey);
    const bug = found.bug;
    if (bug.acceptanceStatus === 'accepted') throw new BugDoctorError('conflict', '已通过的验收不能改为不通过。');
    if (bug.status !== 'completed' && bug.status !== 'not_completed') {
      throw new BugDoctorError('conflict', '只有待验收的缺陷可以提交验收不通过。');
    }
    const req = this._requireRequirement(bug.requirementId);
    const project = this._requireProject(req.projectId);
    const previousPrompt = normalizeSelfCheckPrompt(bug.selfCheckPrompt);
    const prompt = resolvePromptArg(
      selfCheckPrompt,
      previousPrompt || resolveProjectSelfCheckPrompt(this._state(), project).prompt,
    );
    const saved = await saveNormalizedFeedbackAttachments({
      dataDir: this.config.dataDir,
      bugId: bug.bugId,
      attachments: normalizedAttachments,
    });
    const at = this.now();
    const now = at.toISOString();
    const wasAwaiting = bug.status === 'completed' && bug.acceptanceStatus == null;
    const oldRunKey = bug.runKey;
    const attachmentCount = saved.metadata.length;
    try {
      await this.registry.mutate((state) => {
        const live = findBugInStateUtil(state, bugKey)?.bug;
        if (!live) return;
        live.acceptanceStatus = 'rejected';
        live.acceptanceFeedback = trimmed || null;
        live.acceptanceAttachments = saved.metadata;
        live.rejectedAt = now;
        live.reworkCount = (live.reworkCount ?? 0) + 1;
        live.status = 'fixing';
        live.acceptanceBranch = null;
        live.branchMergedIntoAcceptance = false;
        live.mergeSkipped = false;
        live.updatedAt = now;
        const summary = trimmed ? `「${trimmed.slice(0, 120)}」` : '仅反馈附件';
        live.phases = [
          ...(live.phases ?? []),
          makePhase({
            ...this._phaseInput(
              '验收不通过',
              `${summary}${attachmentCount ? ` · 附件 ${attachmentCount} 个` : ''} · 返工 ×${live.reworkCount} · 立即复用当前 worktree 返工`,
              'bad',
              at,
            ),
          }),
        ];
        const oldRun = state.runs.find((r) => r.runKey === oldRunKey);
        if (oldRun && wasAwaiting) {
          oldRun.counts.awaitingAcceptance = Math.max(0, (oldRun.counts.awaitingAcceptance ?? 0) - 1);
        }
      });
    } catch (error) {
      await removeSavedAttachments(saved.attachments);
      throw error;
    }
    const updated = this._findBugForService(bugKey);
    await this._writeLogFromBug(updated, req, project);
    await this.runner.startSingleRun({
      bugKey,
      trigger: 'rework',
      mode: 'rework',
      feedback: trimmed || null,
      selfCheckPrompt: prompt,
      attachments: saved.attachments,
    });
    return clone(this._findBugForService(bugKey) ?? updated);
  }

  /** Add a supplement note and/or attachments to a not_completed/interrupted bug and retry. */
  async addSupplement(bugKey, note, selfCheckPrompt, attachments) {
    const trimmed = optionalText(note, '补充说明');
    const normalizedAttachments = normalizeFeedbackAttachments(attachments);
    if (!trimmed && !normalizedAttachments.length) {
      throw new BugDoctorError('invalid_args', '补充说明不能为空，请填写说明或上传反馈附件。');
    }
    const found = this._requireBug(bugKey);
    const bug = found.bug;
    if (this.runner?.isInFlight?.(bugKey)) {
      throw new BugDoctorError('conflict', '该缺陷仍在修复中，不能重复开始。');
    }
    if (bug.status !== 'not_completed' && bug.status !== 'interrupted') {
      throw new BugDoctorError('conflict', '只有无法修复或已中断的缺陷可以补充说明后重试。');
    }
    const req = this._requireRequirement(bug.requirementId);
    const project = this._requireProject(req.projectId);
    const existingSnapshot = normalizeSelfCheckPrompt(bug.selfCheckPrompt);
    const prompt = resolvePromptArg(
      selfCheckPrompt,
      existingSnapshot || resolveProjectSelfCheckPrompt(this._state(), project).prompt,
    );
    const saved = await saveNormalizedFeedbackAttachments({
      dataDir: this.config.dataDir,
      bugId: bug.bugId,
      attachments: normalizedAttachments,
    });
    const at = this.now();
    const now = at.toISOString();
    const attachmentCount = saved.metadata.length;
    try {
      await this.registry.mutate((state) => {
        const live = findBugInStateUtil(state, bugKey)?.bug;
        if (!live) return;
        live.supplementNote = trimmed || null;
        live.supplementAttachments = saved.metadata;
        live.reworkCount = (live.reworkCount ?? 0) + 1;
        live.status = 'fixing';
        live.reasonCode = null;
        live.reason = null;
        live.acceptanceStatus = null;
        live.acceptanceFeedback = null;
        live.acceptanceAttachments = [];
        live.acceptedAt = null;
        live.rejectedAt = null;
        live.elapsedLabel = '返工中 · 刚启动';
        live.updatedAt = now;
        live.phases = [
          ...(live.phases ?? []),
          makePhase({
            ...this._phaseInput(
              '补充说明后重试',
              `${trimmed ? `补充说明：${trimmed.slice(0, 160)}` : '仅补充附件'}${attachmentCount ? ` · 附件 ${attachmentCount} 个` : ''} · 复用原 worktree 与分支`,
              'ok',
              at,
            ),
          }),
        ];
      });
    } catch (error) {
      await removeSavedAttachments(saved.attachments);
      throw error;
    }
    const updated = this._findBugForService(bugKey);
    // The last recorded outcome is still `not_completed`; the new run is only being queued.
    await this._writeLogFromBug(updated, req, project, { statusOverride: 'not_completed' });
    await this.runner.startSingleRun({
      bugKey,
      trigger: 'manual',
      mode: 'rework',
      note: trimmed || null,
      selfCheckPrompt: prompt,
      attachments: saved.attachments,
    });
    return clone(this._findBugForService(bugKey) ?? updated);
  }

  /** Ignore / unignore (D4: manual unignore; Feishu state change auto-clears on next pull). */
  async setIgnore(bugKey, on) {
    const found = this._requireBug(bugKey);
    const bug = found.bug;
    const req = this._requireRequirement(bug.requirementId);
    const project = this._requireProject(req.projectId);
    const at = this.now();
    const now = at.toISOString();
    let priorLogStatus;
    try {
      const priorLog = await this.logstore.findLatest(project.path, bug.bugId, { logDirName: this._logDirName() });
      priorLogStatus = priorLog?.doc?.status ?? null;
    } catch {
      priorLogStatus = null;
    }
    if (on) {
      if (bug.acceptanceStatus === 'accepted') throw new BugDoctorError('conflict', '验收已通过的缺陷无需忽略。');
      const ignoredAt = bug.feishuState?.from ?? project.statusMapping?.pending ?? '待处理';
      await this.registry.mutate((state) => {
        const live = findBugInStateUtil(state, bugKey)?.bug;
        if (!live) return;
        live.ignored = true;
        live.ignoredAtFeishuState = ignoredAt;
        live.updatedAt = now;
        live.phases = [
          ...(live.phases ?? []),
          makePhase({
            ...this._phaseInput('已忽略', `忽略时状态：${ignoredAt} · 飞书状态变化后自动解除`, 'warn', at),
          }),
        ];
        if (found.pending) {
          for (const key of Object.keys(state.pendingPool ?? {})) {
            const pool = state.pendingPool[key];
            if (Array.isArray(pool)) state.pendingPool[key] = pool.filter((b) => b.bugKey !== bugKey);
          }
          if (!state.bugs.some((b) => b.bugKey === bugKey)) state.bugs.push(live);
        }
      });
    } else {
      await this.registry.mutate((state) => {
        const live = findBugInStateUtil(state, bugKey)?.bug;
        if (!live) return;
        live.ignored = false;
        live.ignoredAtFeishuState = null;
        live.updatedAt = now;
        live.phases = [
          ...(live.phases ?? []),
          makePhase({ ...this._phaseInput('取消忽略', '用户显式取消忽略 · 重新纳入诊治范围', 'ok', at) }),
        ];
        if (live.status === 'discovered') {
          state.bugs = state.bugs.filter((b) => b.bugKey !== bugKey);
          const pool = state.pendingPool[live.requirementId] ?? [];
          if (!pool.some((b) => b.bugKey === bugKey)) pool.push(live);
          state.pendingPool[live.requirementId] = pool;
        }
      });
    }
    const latest = this._findBugForService(bugKey) ?? bug;
    if (!found.pending || on === false) {
      await this._writeLogFromBug(latest, req, project, { statusOverride: priorLogStatus });
    }
    return clone(latest);
  }

  /* ------------------------------------------------------------------ project APIs */

  async probeProject(rawPath) {
    const input = requireString(rawPath, '请输入项目文件夹的绝对路径。');
    if (!isAbsolutePath(input))
      throw new BugDoctorError('invalid_path', '请输入绝对路径，例如 D:\\chapanda-project\\panda-claw-web。');
    const probe = await this.gitOps.probe(input);
    let trellis;
    try {
      trellis = await this.trellisProbe.probe(probe.toplevel);
    } catch (error) {
      trellis = {
        ok: false,
        version: null,
        versionMatches: false,
        warnings: [],
        missing: [`Trellis 体检失败：${error instanceof Error ? error.message : String(error)}`],
        checks: {},
      };
    }
    const existing = this._state().projects.find((p) => samePath(p.path, probe.toplevel));
    const trellisWarnings = [...(trellis.missing ?? []), ...(trellis.warnings ?? [])];
    return {
      path: probe.path,
      toplevel: probe.toplevel,
      title: probe.title,
      defaultBranch: probe.defaultBranch,
      remoteUrl: probe.remoteUrl,
      remoteHost: probe.remoteHost,
      platform: probe.platform,
      orgId: probe.orgId ?? null,
      repo: probe.repo ?? null,
      trellisOk: Boolean(trellis.ok),
      trellisVersion: trellis.version ?? null,
      trellisWarnings,
      branches: probe.branches ?? [],
      warnings: probe.warnings ?? [],
      existingProjectId: existing?.id ?? null,
    };
  }

  async addProject(rawPath, title) {
    const probe = await this.probeProject(rawPath);
    const dup = this._state().projects.find((p) => samePath(p.path, probe.toplevel));
    if (dup) throw new BugDoctorError('duplicate', `项目「${dup.title}」已经关联。`);
    const at = this.now();
    const now = at.toISOString();
    const project = {
      id: randomId('proj'),
      title: typeof title === 'string' && title.trim() ? title.trim() : probe.title,
      path: probe.toplevel,
      defaultBranch: probe.defaultBranch || 'main',
      remoteUrl: probe.remoteUrl || '',
      platform: probe.platform,
      orgId: probe.orgId ?? null,
      repo: probe.repo ?? null,
      trellisOk: Boolean(probe.trellisOk),
      trellisVersion: probe.trellisVersion ?? null,
      trellisWarnings: probe.trellisWarnings ?? [],
      branches: probe.branches ?? [],
      branchesSyncedAt: now,
      statusMapping: { pending: '待处理', processing: '处理中', verifying: '待验证' },
      createdAt: now,
      updatedAt: now,
    };
    await this.registry.mutate((state) => {
      state.projects.push(project);
    });
    try {
      await this.logstore.ensureGitignore(project.path, this._logDirName());
    } catch (error) {
      if (this.logger && typeof this.logger.warn === 'function')
        this.logger.warn('[feishu-bug-doctor] 追加 .gitignore 失败:', error?.message ?? error);
    }
    return this._projectView(project);
  }

  /**
   * Re-read `refs/heads/*` from origin and replace the cached list. On failure the cached list is
   * kept so the dropdown keeps working; the client shows the error only for manual refreshes.
   */
  async refreshProjectBranches(rawId) {
    const id = requireString(rawId, '缺少项目 id');
    const project = this._requireProject(id);
    const inflight = this._branchRefreshes.get(id);
    if (inflight) return inflight;
    const task = this._performBranchRefresh(project).finally(() => {
      this._branchRefreshes.delete(id);
    });
    this._branchRefreshes.set(id, task);
    return task;
  }

  async _performBranchRefresh(project) {
    let names;
    try {
      names = await this.gitOps.lsRemoteHeads(project.path);
    } catch (error) {
      throw new BugDoctorError(
        'branch_refresh_failed',
        `刷新远端分支失败：${sanitizeMessage(error instanceof Error ? error.message : String(error))}`,
      );
    }
    const branches = [
      ...new Set((Array.isArray(names) ? names : []).map((name) => String(name).trim()).filter(Boolean)),
    ];
    const now = this.now().toISOString();
    await this.registry.mutate((state) => {
      const live = state.projects.find((p) => p.id === project.id);
      if (!live) return;
      live.branches = branches;
      live.branchesSyncedAt = now;
      live.updatedAt = now;
    });
    return this._projectView(this._requireProject(project.id));
  }

  async removeProject(id) {
    requireString(id, '缺少项目 id');
    if (!this._state().projects.some((p) => p.id === id)) throw new BugDoctorError('not_found', '项目不存在或已移出。');
    await this.registry.mutate((state) => {
      const reqIds = new Set(state.requirements.filter((r) => r.projectId === id).map((r) => r.id));
      const triggerIds = new Set(state.triggers.filter((t) => reqIds.has(t.reqId)).map((t) => t.id));
      state.projects = state.projects.filter((p) => p.id !== id);
      state.requirements = state.requirements.filter((r) => r.projectId !== id);
      state.triggers = state.triggers.filter((t) => !reqIds.has(t.reqId));
      state.runs = state.runs.filter((r) => r.projectId !== id);
      state.bugs = state.bugs.filter((b) => b.projectId !== id);
      for (const reqId of reqIds) {
        delete state.pendingPool[reqId];
        delete state.pendingSyncedAt[reqId];
      }
      for (const triggerId of triggerIds) delete state.consumedOccurrences?.[triggerId];
    });
  }

  async updateProjectConfig(id, patch) {
    const project = this._requireProject(requireString(id, '缺少项目 id'));
    const input = requireObject(patch, '补丁必须是对象');
    const mapping = input.statusMapping;
    if (mapping !== undefined) {
      if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
        throw new BugDoctorError('invalid_args', 'statusMapping 必须是对象');
      }
      for (const key of ['pending', 'processing', 'verifying']) {
        if (mapping[key] !== undefined && (typeof mapping[key] !== 'string' || !mapping[key].trim())) {
          throw new BugDoctorError('invalid_args', `statusMapping.${key} 必须是非空字符串`);
        }
      }
    }
    let promptUpdate;
    if (input.selfCheckPrompt !== undefined) {
      if (input.selfCheckPrompt === null) {
        promptUpdate = null;
      } else {
        const normalized = normalizeSelfCheckPrompt(input.selfCheckPrompt);
        if (!normalized) throw new BugDoctorError('invalid_settings', '自检提示词不能为空。');
        promptUpdate = normalized;
      }
      try {
        if (promptUpdate === null) await removeProjectSelfCheckPrompt(project.path);
        else await writeProjectSelfCheckPrompt(project.path, promptUpdate);
      } catch (error) {
        throw new BugDoctorError(
          'self_check_write_failed',
          `保存项目自检提示词失败：${sanitizeMessage(error instanceof Error ? error.message : String(error))}`,
        );
      }
    }
    await this.registry.mutate((state) => {
      const live = state.projects.find((p) => p.id === project.id);
      if (!live) return;
      if (mapping) {
        live.statusMapping = {
          ...live.statusMapping,
          ...(mapping.pending !== undefined ? { pending: mapping.pending.trim() } : {}),
          ...(mapping.processing !== undefined ? { processing: mapping.processing.trim() } : {}),
          ...(mapping.verifying !== undefined ? { verifying: mapping.verifying.trim() } : {}),
        };
      }
      live.updatedAt = this.now().toISOString();
    });
    return this._projectView(this._requireProject(project.id));
  }

  /* -------------------------------------------------------------- requirement APIs */

  async listRequirements(projectId) {
    return clone(this._state().requirements.filter((r) => r.projectId === projectId));
  }

  async importRequirement(projectId, input) {
    const project = this._requireProject(requireString(projectId, '缺少项目 id'));
    const inp = requireObject(input, '需求导入参数必须是 {url?, workItemId?}');
    const raw = String(inp.workItemId ?? inp.url ?? '').trim();
    const workItemId = parseWorkItemId(raw) ?? parseWorkItemId(inp.url ?? '');
    if (!workItemId)
      throw new BugDoctorError('invalid_requirement', '没有识别到需求 ID，请粘贴飞书需求链接或输入数字 ID。');
    const existingRequirement = this._state().requirements.find((r) => r.workItemId === workItemId);
    if (existingRequirement) {
      // Re-submitting a legacy placeholder row (saved before numeric-id lookup worked) repairs
      // it in place instead of failing with a duplicate error.
      if (requirementMetadataLooksBroken(existingRequirement)) {
        try {
          const feishu = await this.getFeishuClientIfConfigured();
          if (feishu) {
            const before = JSON.stringify([
              existingRequirement.projectKey,
              existingRequirement.title,
              existingRequirement.url,
              existingRequirement.status,
            ]);
            const healed = await this._healRequirementMetadata(existingRequirement, feishu);
            const after = JSON.stringify([healed.projectKey, healed.title, healed.url, healed.status]);
            if (after !== before) return clone(healed);
          }
        } catch {
          /* fall through to the normal duplicate error */
        }
      }
      throw new BugDoctorError('duplicate', `需求 #${workItemId} 已经关联到本项目。`);
    }
    const rawUrl = typeof inp.url === 'string' ? inp.url.trim() : '';
    const httpUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
    const parsedUrl = parseFeishuWorkItemUrl(httpUrl);
    if (parsedUrl?.journey === 'issue') {
      throw new BugDoctorError(
        'invalid_requirement',
        `#${workItemId} 是缺陷链接，不是需求链接；请粘贴需求链接或输入需求 ID。`,
      );
    }
    let remote;
    try {
      const feishu = await this.getFeishuClientIfConfigured();
      if (feishu) {
        // Live `get_workitem_brief` requires project_key with work_item_id. Pass the numeric id
        // even when the user typed it into the "url" field, and only forward a real http URL.
        remote = await feishu.findRequirement({
          workItemId,
          ...(httpUrl ? { url: httpUrl } : {}),
          ...(parsedUrl?.projectKey ? { projectKey: parsedUrl.projectKey } : {}),
        });
      }
    } catch {
      remote = null;
    }
    if (remote?.workItemType && remote.workItemType !== 'story') {
      throw new BugDoctorError(
        'invalid_requirement',
        `#${workItemId} 是「${remote.workItemTypeName || remote.workItemType}」，不是需求；请粘贴需求链接或输入需求 ID。`,
      );
    }
    const at = this.now();
    const now = at.toISOString();
    const projectKey = remote?.projectKey || parsedUrl?.projectKey || 'unknown';
    const title = remote?.title || `飞书需求 ${workItemId}`;
    const url = httpUrl || remote?.url || `https://project.feishu.cn/${projectKey}/story/detail/${workItemId}`;
    let id = `req-${workItemId}`;
    if (this._state().requirements.some((r) => r.id === id)) id = randomId('req');
    const requirement = {
      id,
      projectId: project.id,
      projectKey,
      workItemId,
      title,
      url,
      status: remote?.status || '待处理',
      developmentBranch: project.defaultBranch || 'main',
      linkedWorkItemCount: 0,
      pendingDefectCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.registry.mutate((state) => {
      state.requirements.push(requirement);
      state.pendingPool[requirement.id] = [];
      state.pendingSyncedAt[requirement.id] = now;
    });
    return clone(requirement);
  }

  async loadMyRequirements(projectId) {
    this._requireProject(requireString(projectId, '缺少项目 id'));
    const feishu = await this.getFeishuClient();
    const list = await feishu.loadMyRequirements();
    const existing = new Set(
      this._state()
        .requirements.filter((r) => r.projectId === projectId)
        .map((r) => r.workItemId),
    );
    return (Array.isArray(list) ? list : []).map((r) => ({
      ...r,
      alreadyImported: existing.has(String(r.workItemId)),
    }));
  }

  async removeRequirement(id) {
    requireString(id, '缺少需求 id');
    if (!this._state().requirements.some((r) => r.id === id)) throw new BugDoctorError('not_found', '需求不存在。');
    await this.registry.mutate((state) => {
      const triggerIds = new Set(state.triggers.filter((t) => t.reqId === id).map((t) => t.id));
      state.requirements = state.requirements.filter((r) => r.id !== id);
      state.triggers = state.triggers.filter((t) => t.reqId !== id);
      delete state.pendingPool[id];
      delete state.pendingSyncedAt[id];
      for (const triggerId of triggerIds) delete state.consumedOccurrences?.[triggerId];
    });
  }

  async updateRequirement(id, input) {
    const req = this._requireRequirement(requireString(id, '缺少需求 id'));
    const inp = requireObject(input, '参数必须是 {developmentBranch}');
    const branch = requireString(inp.developmentBranch, '开发主分支不能为空。');
    const project = this._requireProject(req.projectId);
    let remoteChecked = false;
    try {
      const exists = await this.gitOps.remoteBranchExists(project.path, branch);
      remoteChecked = true;
      if (!exists)
        throw new BugDoctorError('branch_not_found', `远端分支 origin/${branch} 不存在，请先推送该分支或换一个分支。`);
    } catch (error) {
      if (error instanceof BugDoctorError) throw error;
      // Network/git failure: allow when the cached branch list already lists the branch.
      if (!(Array.isArray(project.branches) && project.branches.includes(branch))) {
        throw new BugDoctorError(
          'branch_check_failed',
          `无法校验远端分支 origin/${branch}：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (!remoteChecked && Array.isArray(project.branches) && project.branches.includes(branch)) {
      /* allow cached */
    }
    const now = this.now().toISOString();
    await this.registry.mutate((state) => {
      const live = state.requirements.find((r) => r.id === id);
      if (!live) return;
      live.developmentBranch = branch;
      live.updatedAt = now;
      for (const bug of state.bugs) {
        if (bug.requirementId === id && ['queued', 'discovered'].includes(bug.status)) bug.developmentBranch = branch;
      }
      const proj = state.projects.find((p) => p.id === live.projectId);
      if (proj && Array.isArray(proj.branches) && proj.branches.length && !proj.branches.includes(branch))
        proj.branches.push(branch);
    });
    return clone(this._requireRequirement(id));
  }

  /* ------------------------------------------------------------------ trigger APIs */

  async upsertTrigger(reqId, input) {
    const req = this._requireRequirement(requireString(reqId, '缺少需求 id'));
    const inp = requireObject(input, '触发规则参数必须是对象');
    const state = this._state();
    const existing = inp.id ? state.triggers.find((t) => t.id === inp.id) : undefined;
    if (inp.id && !existing) throw new BugDoctorError('not_found', '触发规则不存在。');
    const mode = inp.mode;
    if (!['preset', 'cron', 'rrule'].includes(mode))
      throw new BugDoctorError('invalid_trigger', '触发方式只能是 preset / cron / rrule。');
    const enabled = inp.enabled ?? existing?.enabled ?? true;
    const preset = inp.preset ?? null;
    let expr = String(inp.expr ?? '').trim();
    if (!expr && mode === 'preset' && preset && PRESET_EXPRESSIONS[preset]) expr = PRESET_EXPRESSIONS[preset];
    if (!expr) throw new BugDoctorError('invalid_trigger', '请填写 cron 或 RRULE 表达式。');
    const timezone =
      typeof inp.timezone === 'string' && inp.timezone.trim()
        ? inp.timezone.trim()
        : (existing?.timezone ?? this.config.timezone ?? 'Asia/Shanghai');
    let next;
    try {
      compileTrigger({ mode, preset, expr, timezone });
      next = enabled ? computeNextFire({ mode, preset, expr, timezone, enabled: true }, this.now()) : null;
    } catch (error) {
      throw new BugDoctorError(
        'invalid_trigger',
        error instanceof TriggerExprError ? error.message : error instanceof Error ? error.message : String(error),
      );
    }
    const sameExpr = existing && existing.mode === mode && existing.expr === expr;
    const described = describeTrigger({ mode, preset, expr, timezone, enabled });
    const trigger = {
      id: existing?.id ?? randomId('trg'),
      reqId: req.id,
      mode,
      preset: preset ?? null,
      expr,
      timezone,
      enabled: Boolean(enabled),
      nextFire: next,
      lastRunAt: existing?.lastRunAt ?? null,
      label:
        typeof inp.label === 'string' && inp.label.trim()
          ? inp.label.trim()
          : sameExpr && existing?.label
            ? existing.label
            : described.title,
      description:
        typeof inp.description === 'string' && inp.description.trim()
          ? inp.description.trim()
          : sameExpr && existing?.description
            ? existing.description
            : described.subtitle,
    };
    await this.registry.mutate((draft) => {
      const index = draft.triggers.findIndex((t) => t.id === trigger.id);
      if (index >= 0) draft.triggers[index] = trigger;
      else draft.triggers.push(trigger);
    });
    return clone(trigger);
  }

  async deleteTrigger(id) {
    requireString(id, '缺少触发规则 id');
    if (!this._state().triggers.some((t) => t.id === id)) throw new BugDoctorError('not_found', '触发规则不存在。');
    await this.registry.mutate((state) => {
      state.triggers = state.triggers.filter((t) => t.id !== id);
      delete state.consumedOccurrences?.[id];
    });
  }

  async toggleTrigger(id, on) {
    const trigger = this._state().triggers.find((t) => t.id === id);
    if (!trigger) throw new BugDoctorError('not_found', '触发规则不存在。');
    const enabled = on === true;
    let next = null;
    if (enabled) {
      try {
        next = computeNextFire({ ...trigger, enabled: true }, this.now());
      } catch (error) {
        throw new BugDoctorError('invalid_trigger', error instanceof Error ? error.message : String(error));
      }
    }
    await this.registry.mutate((state) => {
      const live = state.triggers.find((t) => t.id === id);
      if (!live) return;
      live.enabled = enabled;
      live.nextFire = next;
    });
    return clone(this._state().triggers.find((t) => t.id === id));
  }

  /* ------------------------------------------------------------------ pending pool */

  /**
   * Repair placeholder requirement metadata left behind by the old numeric-id import path
   * (projectKey `unknown`, `/unknown/...` url, `飞书需求 <id>` title). Existing records then
   * recover on 手动拉取 / 刷新待处理 without unbinding and re-adding the requirement.
   */
  async _healRequirementMetadata(req, feishu) {
    if (!req || !feishu || typeof feishu.findRequirement !== 'function') return req;
    if (!requirementMetadataLooksBroken(req)) return req;
    let remote;
    try {
      remote = await feishu.findRequirement({
        workItemId: String(req.workItemId),
        ...(req.projectKey && req.projectKey !== 'unknown' ? { projectKey: req.projectKey } : {}),
      });
    } catch {
      return req;
    }
    if (!remote || !remote.projectKey || remote.projectKey === 'unknown') return req;
    // Never rewrite a record that turns out to point at a non-requirement (e.g. a bug URL).
    if (remote.workItemType && remote.workItemType !== 'story') return req;
    const patch = {};
    if (remote.projectKey !== req.projectKey) patch.projectKey = remote.projectKey;
    if (remote.title && isPlaceholderRequirementTitle(req.title, req.workItemId)) patch.title = remote.title;
    const currentUrl = String(req.url ?? '').trim();
    const urlBroken = !/^https?:\/\//i.test(currentUrl) || currentUrl.includes('/unknown/');
    if (urlBroken && remote.url && /^https?:\/\//i.test(remote.url)) patch.url = remote.url;
    if (remote.status && remote.status !== req.status) patch.status = remote.status;
    if (!Object.keys(patch).length) return req;
    patch.updatedAt = this.now().toISOString();
    await this.registry.mutate((state) => {
      const live = state.requirements.find((r) => r.id === req.id);
      if (live) Object.assign(live, patch);
    });
    return this._state().requirements.find((r) => r.id === req.id) ?? req;
  }

  /** Best-effort startup repair for legacy placeholder requirements (never throws). */
  async _healBrokenRequirements() {
    try {
      const broken = this._state().requirements.filter((r) => requirementMetadataLooksBroken(r));
      if (!broken.length) return;
      const feishu = await this.getFeishuClientIfConfigured();
      if (!feishu) return;
      for (const req of broken) {
        try {
          await this._healRequirementMetadata(req, feishu);
        } catch {
          /* best-effort; refreshPending retries the lookup */
        }
      }
    } catch {
      /* token not configured / network issue: leave the records untouched */
    }
  }

  async refreshPending(reqId) {
    let req = this._requireRequirement(requireString(reqId, '缺少需求 id'));
    const project = this._requireProject(req.projectId);
    const feishu = await this.getFeishuClient();
    // Records saved before numeric-id lookup worked carry placeholder projectKey/title/url.
    req = await this._healRequirementMetadata(req, feishu);
    const settings = this.registry.state.settings;
    const pendingStatus = project.statusMapping?.pending || '待处理';
    const defects = await feishu.queryPendingDefects({
      projectKey: req.projectKey,
      requirementWorkItemId: req.workItemId,
      pendingStatus,
    });
    const logsMap = await this.logstore.findLatestForRequirement(project.path, req.workItemId, {
      logDirName: settings.doctorLogDir,
    });
    const state = this.registry.state;
    const existingBugs = [...state.bugs, ...Object.values(state.pendingPool ?? {}).flat()];
    const at = this.now();
    const evaluated = evaluateDefects({
      defects: Array.isArray(defects) ? defects : [],
      existingBugs,
      logsByBug: logsMap,
      pendingStatus,
      projectId: project.id,
      requirementId: req.id,
      now: at,
      timeZone: this.config.timezone,
    });
    const selection = selectPendingPool({
      entries: evaluated.entries,
      project,
      requirement: req,
      now: at,
      timeZone: this.config.timezone,
    });
    // Auto-unignore: ignored bugs whose Feishu status changed but which were not in the query.
    const candidateIds = new Set((defects ?? []).map((d) => String(d.bugId)));
    const extraCleared = [];
    for (const bug of state.bugs.filter((b) => b.requirementId === req.id && b.ignored)) {
      if (candidateIds.has(bug.bugId)) continue;
      try {
        const defect = await feishu.fetchDefect({ bugId: bug.bugId, requirement: req });
        if (defect?.status && shouldAutoUnignore(bug, defect.status)) {
          extraCleared.push({ bugKey: bug.bugKey, status: defect.status });
        }
      } catch {
        /* skip */
      }
    }
    const syncedAt = at.toISOString();
    await this.registry.mutate((draft) => {
      draft.pendingPool[req.id] = selection.pool;
      draft.pendingSyncedAt[req.id] = syncedAt;
      // A bug lives either in the pending pool or in state.bugs — never in both. When an
      // ignored bug is auto-unignored and becomes pool-eligible again, drop its old bug copy.
      const poolKeys = new Set(selection.pool.map((b) => b.bugKey));
      if (poolKeys.size) draft.bugs = draft.bugs.filter((b) => !poolKeys.has(b.bugKey));
      const liveReq = draft.requirements.find((r) => r.id === req.id);
      if (liveReq) {
        liveReq.pendingDefectCount = (defects ?? []).length;
        liveReq.linkedWorkItemCount = (defects ?? []).length;
        liveReq.updatedAt = syncedAt;
      }
      const cleared = new Map();
      for (const item of selection.clearedIgnores ?? []) cleared.set(item.bugKey, item);
      for (const item of extraCleared) cleared.set(item.bugKey, item);
      for (const [bugKey, item] of cleared) {
        const live = draft.bugs.find((b) => b.bugKey === bugKey);
        if (!live || !live.ignored) continue;
        live.ignored = false;
        live.ignoredAtFeishuState = null;
        live.updatedAt = syncedAt;
        live.phases = [
          ...(live.phases ?? []),
          makePhase({
            ...this._phaseInput(
              '飞书状态变化 · 自动解除忽略',
              `当前飞书状态：${item.status ?? '未知'}，重新纳入诊治范围`,
              'ok',
              at,
            ),
          }),
        ];
      }
    });
    return {
      reqId: req.id,
      pending: clone(this._state().pendingPool[req.id] ?? []),
      syncedAt,
      skipped: selection.skippedCount,
    };
  }

  /* ------------------------------------------------------------------- run/bug reads */

  async listRuns(query = {}) {
    const q = query && typeof query === 'object' ? query : {};
    const page = Math.max(1, Math.trunc(Number(q.page) || 1));
    const pageSize = Math.max(1, Math.min(50, Math.trunc(Number(q.pageSize) || 20)));
    const filtered = this._state()
      .runs.filter(
        (run) => (!q.projectId || run.projectId === q.projectId) && (!q.reqId || run.requirementId === q.reqId),
      )
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    const start = (page - 1) * pageSize;
    return { items: clone(filtered.slice(start, start + pageSize)), total: filtered.length, page, pageSize };
  }

  async getRun(runKey) {
    const run = this._state().runs.find((r) => r.runKey === runKey);
    if (!run) throw new BugDoctorError('not_found', '运行记录不存在。');
    return clone(run);
  }

  async listBugs(filter = {}) {
    const f = filter && typeof filter === 'object' ? filter : {};
    const needle = typeof f.text === 'string' ? f.text.trim().toLowerCase() : '';
    return clone(
      this._allBugs().filter((bug) => {
        if (f.runKey && bug.runKey !== f.runKey) return false;
        if (f.status && bug.status !== f.status) return false;
        if (f.acceptance !== undefined && bug.acceptanceStatus !== f.acceptance) return false;
        if (
          needle &&
          !String(bug.title ?? '')
            .toLowerCase()
            .includes(needle) &&
          !String(bug.bugId).includes(needle)
        )
          return false;
        return true;
      }),
    );
  }

  async getBug(bugKey) {
    return clone(this._requireBug(bugKey).bug);
  }

  /* ------------------------------------------------------------------------ fixes */

  async startManualFix(bugKey, note, selfCheckPrompt) {
    const found = this._requireBug(requireString(bugKey, '缺少 bugKey'));
    const bug = found.bug;
    const inFlight = this.runner?.isInFlight(bugKey) || ['queued', 'fixing', 'self_check'].includes(bug.status);
    if (inFlight) {
      return { runKey: bug.runKey ?? null, bugKey, status: bug.status, reusedRunKey: bug.runKey ?? null };
    }
    if (!found.pending && !['not_completed', 'interrupted', 'completed'].includes(bug.status)) {
      throw new BugDoctorError('conflict', '该缺陷当前不在可诊治状态。');
    }
    const noteText = typeof note === 'string' ? note.trim() : '';
    const mode = bug.status === 'not_completed' || bug.status === 'interrupted' ? 'rework' : 'first-fix';
    const req = this._requireRequirement(bug.requirementId);
    const project = this._requireProject(req.projectId);
    const prompt = resolvePromptArg(selfCheckPrompt, resolveProjectSelfCheckPrompt(this._state(), project).prompt);
    const started = await this.runner.startSingleRun({
      bugKey,
      trigger: 'manual',
      mode,
      note: noteText || null,
      selfCheckPrompt: prompt,
    });
    const latest = this._findBugForService(bugKey);
    return {
      runKey: started.runKey,
      bugKey,
      status: latest?.status ?? started.bug?.status ?? 'queued',
      ...(started.runKey ? {} : { reusedRunKey: null }),
    };
  }

  async abortFix(bugKey) {
    await this.runner.abortFix(requireString(bugKey, '缺少 bugKey'));
  }

  async cleanupWorktree(bugKey) {
    return this.runner.cleanupWorktree(requireString(bugKey, '缺少 bugKey'));
  }

  /* ------------------------------------------------------------ settings/credentials */

  async getSettings() {
    return clone(this.buildSettingsView(this._state()));
  }

  async setSettings(patch) {
    const inp = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
    const next = {};
    if (inp.concurrency !== undefined) {
      if (!Number.isInteger(inp.concurrency) || inp.concurrency < 1 || inp.concurrency > 20) {
        throw new BugDoctorError('invalid_settings', '夜间并发上限需要是 1–20 的整数。');
      }
      next.concurrency = inp.concurrency;
    }
    if (inp.selfCheckMaxRounds !== undefined) {
      if (!Number.isInteger(inp.selfCheckMaxRounds) || inp.selfCheckMaxRounds < 1 || inp.selfCheckMaxRounds > 10) {
        throw new BugDoctorError('invalid_settings', '自检最大轮次需要是 1–10 的整数。');
      }
      next.selfCheckMaxRounds = inp.selfCheckMaxRounds;
    }
    if (inp.doctorLogDir !== undefined) {
      const dir = typeof inp.doctorLogDir === 'string' ? inp.doctorLogDir.trim() : '';
      if (!isValidDoctorLogDir(dir)) {
        throw new BugDoctorError('invalid_settings', '.doctor-log 目录名不能包含路径分隔符或 ..。');
      }
      next.doctorLogDir = dir;
    }
    if (inp.notifyCard !== undefined) next.notifyCard = Boolean(inp.notifyCard);
    if (inp.requireRequirementId !== undefined) {
      if (typeof inp.requireRequirementId !== 'boolean') {
        throw new BugDoctorError('invalid_settings', '「提交标题附带需求 ID」开关需要布尔值。');
      }
      next.requireRequirementId = inp.requireRequirementId;
    }
    if (inp.globalSelfCheckPrompt !== undefined) {
      if (inp.globalSelfCheckPrompt === null) {
        next.selfCheckPrompt = null;
      } else if (typeof inp.globalSelfCheckPrompt !== 'string') {
        throw new BugDoctorError('invalid_settings', '全局自检提示词必须是文本或 null。');
      } else {
        const normalized = normalizeSelfCheckPrompt(inp.globalSelfCheckPrompt);
        if (!normalized) throw new BugDoctorError('invalid_settings', '全局自检提示词不能为空。');
        next.selfCheckPrompt = normalized === getBuiltinSelfCheckPrompt() ? null : normalized;
      }
    }
    const now = this.now().toISOString();
    await this.registry.mutate((state) => {
      state.settings = { ...state.settings, ...next, savedAt: now };
    });
    return this.getSettings();
  }

  async saveCredential(kind, value, storageMode, filePath) {
    assertCredentialKind(kind);
    const mode = storageMode === 'file' ? 'file' : storageMode === 'dsh' || storageMode === undefined ? 'dsh' : null;
    if (!mode) throw new BugDoctorError('invalid_settings', '凭证保存方式只能是 dsh 或 file。');
    const meta = this.registry.state.credentialMeta[kind] ?? defaultCredentialState();
    let secret = typeof value === 'string' ? value.trim() : '';
    if (!secret) {
      if (!meta.configured) throw new BugDoctorError('invalid_credential', '凭证不能为空。');
      secret = (await this.credStore.read(kind, meta)) ?? '';
      if (!secret) throw new BugDoctorError('invalid_credential', '凭证不能为空。');
    }
    let target = null;
    if (mode === 'file') {
      target = typeof filePath === 'string' ? filePath.trim() : '';
      if (!target || !path.isAbsolute(target)) {
        throw new BugDoctorError('invalid_settings', '自定义保存位置需要填写绝对路径的 JSON 文件。');
      }
    }
    let stored;
    try {
      stored = await this.credStore.write(kind, secret, mode, target);
    } catch (error) {
      if (error instanceof BugDoctorError) throw error;
      throw new BugDoctorError(
        'credential_write_failed',
        `凭证保存失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const now = this.now().toISOString();
    const tail = credentialTail(secret);
    await this.registry.mutate((state) => {
      state.credentialMeta[kind] = {
        ...defaultCredentialState(),
        configured: true,
        tail,
        storageMode: stored.storageMode,
        filePath: stored.filePath ?? null,
        verifyStatus: 'unverified',
        savedAt: now,
      };
      state.settings.savedAt = now;
    });
    return this.getSettings();
  }

  async clearCredential(kind) {
    assertCredentialKind(kind);
    try {
      await this.credStore.clear(kind);
    } catch (error) {
      if (error instanceof BugDoctorError) throw error;
    }
    const now = this.now().toISOString();
    await this.registry.mutate((state) => {
      const prev = state.credentialMeta[kind] ?? defaultCredentialState();
      state.credentialMeta[kind] = {
        ...defaultCredentialState(),
        configured: false,
        tail: null,
        storageMode: prev.storageMode ?? 'dsh',
        filePath: prev.filePath ?? null,
        verifyStatus: 'unknown',
      };
      state.settings.savedAt = now;
    });
    return this.getSettings();
  }

  async importFeishuTokenFromGlobal() {
    const at = () => this.now().toISOString();
    try {
      const found = await this.credStore.readGlobalFeishuToken();
      const token = found.token;
      await this.credStore.write('feishuMcpToken', token, 'dsh', null);
      const tail = credentialTail(token);
      const now = at();
      await this.registry.mutate((state) => {
        state.credentialMeta.feishuMcpToken = {
          ...defaultCredentialState(),
          configured: true,
          tail,
          storageMode: 'dsh',
          filePath: null,
          verifyStatus: 'unverified',
        };
        state.settings.savedAt = now;
      });
      return {
        ok: true,
        message: '已从全局 MCP 配置导入 Token，不会写进插件配置。',
        at: now,
      };
    } catch (error) {
      const code = error instanceof BugDoctorError ? error.code : 'import_failed';
      const message =
        error instanceof BugDoctorError
          ? error.message
          : `导入全局 Token 失败：${sanitizeMessage(error instanceof Error ? error.message : String(error))}`;
      return { ok: false, code, message, at: at() };
    }
  }

  async _setCredentialMeta(kind, patch) {
    await this.registry.mutate((state) => {
      state.credentialMeta[kind] = { ...(state.credentialMeta[kind] ?? defaultCredentialState()), ...patch };
      if (patch.savedAt === undefined) state.settings.savedAt = this.now().toISOString();
    });
  }

  async verifyFeishu() {
    const at = () => this.now().toISOString();
    let client;
    try {
      client = await this.getFeishuClient();
    } catch (error) {
      if (error?.code === 'not_configured') {
        return { ok: false, code: 'not_configured', message: NOT_CONFIGURED_MESSAGES.feishuMcpToken, at: at() };
      }
      return { ok: false, code: 'verify_failed', message: sanitizeMessage(error?.message ?? String(error)), at: at() };
    }
    try {
      const result = await client.verify();
      const spaces = Array.isArray(result?.spaces) ? result.spaces : [];
      const now = at();
      const message = `连接成功：可见 ${spaces.length} 个空间`;
      await this._setCredentialMeta('feishuMcpToken', {
        configured: true,
        verifyStatus: 'connected',
        verifiedAt: now,
        verifyMessage: `可见 ${spaces.length} 个空间`,
        spacesCount: spaces.length,
      });
      await this.registry.mutate((state) => {
        state.health = { ...(state.health ?? {}), feishuTokenInvalid: false, message: null, updatedAt: now };
      });
      return { ok: true, message, at: now, spaces: spaces.map((s) => ({ id: s.id, name: s.name })) };
    } catch (error) {
      const now = at();
      const code = error?.code ?? 'verify_failed';
      const message = sanitizeMessage(error instanceof Error ? error.message : String(error));
      const authInvalid = code === 'feishu_token_invalid' || error?.status === 401 || error?.status === 403;
      await this._setCredentialMeta('feishuMcpToken', {
        verifyStatus: 'failed',
        verifiedAt: now,
        verifyMessage: message.slice(0, 300),
      });
      await this.registry.mutate((state) => {
        state.health = {
          ...(state.health ?? {}),
          feishuTokenInvalid: authInvalid,
          message: message.slice(0, 300),
          updatedAt: now,
        };
      });
      return { ok: false, code, message, at: now };
    }
  }

  async verifyCodeup(projectId) {
    const at = () => this.now().toISOString();
    const state = this._state();
    const project =
      (projectId && state.projects.find((p) => p.id === projectId)) ||
      state.projects.find((p) => p.platform === 'yunxiao');
    if (!project) {
      return { ok: false, code: 'no_project', message: '请先关联一个云效项目，再验证云效连接自检。', at: at() };
    }
    const route = parseRemoteUrl(project.remoteUrl || '');
    const orgId = project.orgId || route.orgId;
    const repo = project.repo || route.repo;
    if (!orgId || !repo) {
      return {
        ok: false,
        code: 'codeup_org_missing',
        message: '无法从项目 remote 解析云效组织/仓库，请检查 origin URL。',
        at: at(),
      };
    }
    try {
      const client = await this.getCodeupClient();
      const repoName = String(repo).split('/').filter(Boolean).pop() || '';
      await client.verify({ orgId, repo, repoName });
      const now = at();
      const message = `仓库 ${project.title} 可达 · 合并请求 API 可用`;
      await this._setCredentialMeta('codeupPat', {
        verifyStatus: 'connected',
        verifiedAt: now,
        verifyMessage: message,
      });
      return { ok: true, message, at: now };
    } catch (error) {
      const now = at();
      const code = error?.code ?? 'codeup_verify_failed';
      const message = sanitizeMessage(error instanceof Error ? error.message : String(error));
      await this._setCredentialMeta('codeupPat', {
        verifyStatus: 'failed',
        verifiedAt: now,
        verifyMessage: message.slice(0, 300),
      });
      return { ok: false, code, message, at: now };
    }
  }

  async verifyGithub(projectId) {
    const at = () => this.now().toISOString();
    const state = this._state();
    const project =
      (projectId && state.projects.find((p) => p.id === projectId)) ||
      state.projects.find((p) => p.platform === 'github');
    let owner = null;
    let repo = null;
    if (project) {
      const route = parseRemoteUrl(project.remoteUrl || '');
      owner = route.owner;
      repo = route.repoName;
      if (project.repo) {
        const parts = String(project.repo).split('/');
        owner = owner || parts[0] || null;
        repo = repo || parts[1] || null;
      }
    }
    try {
      const client = await this.getGithubClient();
      const result = await client.verify(owner && repo ? { owner, repo } : {});
      const now = at();
      const login = result?.login ? `已认证 ${result.login}` : '已认证 GitHub 账号';
      const message = project ? `${login} · ${project.title} 可达` : `${login} · 仓库可达`;
      await this._setCredentialMeta('githubPat', {
        verifyStatus: 'connected',
        verifiedAt: now,
        verifyMessage: message,
      });
      return { ok: true, message, at: now };
    } catch (error) {
      const now = at();
      const code = error?.code ?? 'github_verify_failed';
      const message = sanitizeMessage(error instanceof Error ? error.message : String(error));
      await this._setCredentialMeta('githubPat', {
        verifyStatus: 'failed',
        verifiedAt: now,
        verifyMessage: message.slice(0, 300),
      });
      return { ok: false, code, message, at: now };
    }
  }

  async sendTestNotify() {
    const at = () => this.now().toISOString();
    let webhook;
    try {
      webhook = await this.credStore.read('feishuBotWebhook');
    } catch {
      webhook = null;
    }
    if (!webhook)
      return { ok: false, code: 'not_configured', message: NOT_CONFIGURED_MESSAGES.feishuBotWebhook, at: at() };
    let secret;
    try {
      secret = (await this.credStore.read('feishuBotSecret')) ?? '';
    } catch {
      secret = '';
    }
    const notifyCard = this._state().settings.notifyCard !== false;
    try {
      const notifier =
        this.overrides.notifier ??
        new FeishuBotNotifier({
          webhookUrl: webhook,
          secret,
          notifyCard,
          fetchImpl: this.fetchImpl,
          timeoutMs: this.config.webhookTimeoutMs,
          signMode: this.config.feishuBotSignMode ?? 'official',
          now: () => this.now().getTime(),
        });
      await notifier.sendTest();
      const now = at();
      const kind = notifyCard ? '消息卡片' : '纯文本';
      const message = `已发送测试消息（${kind}）到飞书群（仅发给配置的机器人，不会影响诊治结果）。`;
      await this._setCredentialMeta('feishuBotWebhook', {
        verifyStatus: 'connected',
        verifiedAt: now,
        verifyMessage: `已发送测试消息（${kind}） · 请到飞书群查看`,
      });
      return { ok: true, message, at: now };
    } catch (error) {
      const now = at();
      const message = sanitizeMessage(error instanceof Error ? error.message : String(error));
      await this._setCredentialMeta('feishuBotWebhook', {
        verifyStatus: 'failed',
        verifyMessage: message.slice(0, 300),
      });
      return { ok: false, code: 'notify_failed', message: `发送测试消息失败：${message}`, at: now };
    }
  }

  /* ---------------------------------------------------------------------- log view */

  async readDoctorLog(projectId, relPath) {
    const project = this._requireProject(requireString(projectId, '缺少项目 id'));
    if (typeof relPath !== 'string') throw new BugDoctorError('invalid_args', '缺少日志路径');
    return this.logstore.readForApi(project.path, relPath, { logDirName: this._logDirName() });
  }

  /* --------------------------------------------------------------- client factories */

  async getFeishuClient() {
    const override = this.overrides.feishuClient;
    if (override) return typeof override === 'function' ? override() : override;
    const token = await this.credStore.read('feishuMcpToken');
    if (!token) throw new BugDoctorError('not_configured', NOT_CONFIGURED_MESSAGES.feishuMcpToken);
    return new FeishuMcpClient({
      token,
      endpoint: this.config.feishuMcpEndpoint,
      fetchImpl: this.fetchImpl,
      retryDelayMs: this.config.retryDelayMs,
    });
  }

  async getFeishuClientIfConfigured() {
    if (this.overrides.feishuClient) return this.getFeishuClient();
    const token = await this.credStore.read('feishuMcpToken');
    if (!token) return null;
    return this.getFeishuClient();
  }

  async getCodeupClient() {
    const override = this.overrides.codeupClient;
    if (override) return typeof override === 'function' ? override() : override;
    const token = await this.credStore.read('codeupPat');
    if (!token) throw new BugDoctorError('not_configured', NOT_CONFIGURED_MESSAGES.codeupPat);
    return new CodeupClient({ token, fetchImpl: this.fetchImpl, retryDelayMs: this.config.retryDelayMs });
  }

  async getGithubClient() {
    const override = this.overrides.githubClient;
    if (override) return typeof override === 'function' ? override() : override;
    const token = await this.credStore.read('githubPat');
    if (!token) throw new BugDoctorError('not_configured', NOT_CONFIGURED_MESSAGES.githubPat);
    return new GithubClient({ token, fetchImpl: this.fetchImpl, retryDelayMs: this.config.retryDelayMs });
  }

  /* ----------------------------------------------------------------------- notify */

  async notifyRun({ run, bugs, requirement, project }) {
    let webhook;
    try {
      webhook = await this.credStore.read('feishuBotWebhook');
    } catch {
      webhook = null;
    }
    if (!webhook) return { ok: true, skipped: true, message: '未配置飞书机器人 Webhook（通知已跳过）' };
    let secret;
    try {
      secret = (await this.credStore.read('feishuBotSecret')) ?? '';
    } catch {
      secret = '';
    }
    const notifyCard = this._state().settings.notifyCard !== false;
    const summary = buildRunSummary({ run, bugs, requirement, project });
    try {
      const notifier =
        this.overrides.notifier ??
        new FeishuBotNotifier({
          webhookUrl: webhook,
          secret,
          notifyCard,
          fetchImpl: this.fetchImpl,
          timeoutMs: this.config.webhookTimeoutMs,
          signMode: this.config.feishuBotSignMode ?? 'official',
          now: () => this.now().getTime(),
        });
      await notifier.send({ card: summary.card, text: summary.text });
      return { ok: true, kind: notifyCard ? 'card' : 'text' };
    } catch (error) {
      return { ok: false, message: sanitizeMessage(error instanceof Error ? error.message : String(error)) };
    }
  }

  /* ----------------------------------------------------------------------- tools */

  async doctorStatus(args = {}) {
    const state = this._state();
    const bugs = this._allBugs();
    const out = {
      ok: true,
      generatedAt: nowIsoOf(this.now()),
      counts: {
        runs: state.runs.length,
        bugs: bugs.length,
        fixing: bugs.filter((b) => ['queued', 'fixing', 'self_check'].includes(b.status)).length,
        awaitingAcceptance: bugs.filter((b) => b.status === 'completed' && b.acceptanceStatus == null).length,
        notCompleted: bugs.filter((b) => b.status === 'not_completed').length,
        interrupted: bugs.filter((b) => b.status === 'interrupted').length,
        accepted: bugs.filter((b) => b.acceptanceStatus === 'accepted').length,
      },
      runs: state.runs.slice(0, 6).map((r) => ({
        runKey: r.runKey,
        requirementId: r.requirementId,
        status: r.status,
        trigger: r.trigger,
        startedAt: r.startedAt,
        counts: r.counts,
        acceptanceBranch: r.acceptanceBranch ?? null,
      })),
    };
    if (args?.bug_id) {
      const bug = bugs.find((b) => String(b.bugId) === String(args.bug_id));
      out.bug = bug ? clone(bug) : null;
    }
    if (args?.run_key) {
      out.run = clone(state.runs.find((r) => r.runKey === args.run_key) ?? null);
    }
    return out;
  }

  /* ---------------------------------------------------------------------- dispatch */

  /**
   * Invoke one UI-contract method by name (used by the RPC route and tests).
   */
  async invoke(method, args = []) {
    const a = Array.isArray(args) ? args : [];
    switch (method) {
      case 'probeProject':
        return this.probeProject(a[0]);
      case 'addProject':
        return this.addProject(a[0], a[1]);
      case 'refreshProjectBranches':
        return this.refreshProjectBranches(a[0]);
      case 'removeProject':
        return this.removeProject(a[0]);
      case 'updateProjectConfig':
        return this.updateProjectConfig(a[0], a[1]);
      case 'listRequirements':
        return this.listRequirements(a[0]);
      case 'importRequirement':
        return this.importRequirement(a[0], a[1]);
      case 'loadMyRequirements':
        return this.loadMyRequirements(a[0]);
      case 'removeRequirement':
        return this.removeRequirement(a[0]);
      case 'updateRequirement':
        return this.updateRequirement(a[0], a[1]);
      case 'upsertTrigger':
        return this.upsertTrigger(a[0], a[1]);
      case 'deleteTrigger':
        return this.deleteTrigger(a[0]);
      case 'toggleTrigger':
        return this.toggleTrigger(a[0], a[1]);
      case 'refreshPending':
        return this.refreshPending(a[0]);
      case 'listRuns':
        return this.listRuns(a[0] ?? {});
      case 'getRun':
        return this.getRun(a[0]);
      case 'listBugs':
        return this.listBugs(a[0] ?? {});
      case 'getBug':
        return this.getBug(a[0]);
      case 'startManualFix':
        return this.startManualFix(a[0], a[1], a[2]);
      case 'abortFix':
        return this.abortFix(a[0]);
      case 'cleanupWorktree':
        return this.cleanupWorktree(a[0]);
      case 'accept':
        return this.accept(a[0]);
      case 'reject':
        return this.reject(a[0], a[1], a[2], a[3]);
      case 'addSupplement':
        return this.addSupplement(a[0], a[1], a[2], a[3]);
      case 'setIgnore':
        return this.setIgnore(a[0], a[1]);
      case 'getSettings':
        return this.getSettings();
      case 'setSettings':
        return this.setSettings(a[0]);
      case 'saveCredential':
        return this.saveCredential(a[0], a[1], a[2], a[3]);
      case 'clearCredential':
        return this.clearCredential(a[0]);
      case 'importFeishuTokenFromGlobal':
        return this.importFeishuTokenFromGlobal();
      case 'verifyFeishu':
        return this.verifyFeishu();
      case 'verifyCodeup':
        return this.verifyCodeup(a[0]);
      case 'verifyGithub':
        return this.verifyGithub(a[0]);
      case 'sendTestNotify':
        return this.sendTestNotify();
      case 'readDoctorLog':
        return this.readDoctorLog(a[0], a[1]);
      case 'watchSnapshot':
        throw new BugDoctorError('unsupported', 'watchSnapshot 请使用 GET /api/feishu-bug-doctor/watch（SSE）');
      default:
        throw new BugDoctorError('unknown_method', `未知的 RPC 方法：${String(method)}`);
    }
  }

  /* ----------------------------------------------------------------- phase helpers */

  _phaseInput(title, detail, tone, at) {
    return {
      id: `phase-${at.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at,
      timeZone: this.config.timezone,
      title,
      detail,
      tone,
    };
  }
}
