/**
 * Run orchestration: gate → pull/matrix → concurrency queue → per-bug worktree + fix session
 * → self-check → commit validation/amend → push + MR/PR → log write → local acceptance merge
 * → run finalized → Feishu summary notification.
 *
 * All dependencies are injected (git / trellis / fixSession / review / notify / getFeishu) so
 * unit tests can replace every subprocess and network call. Mutations go through the registry
 * (serialized, persisted, snapshot watchers notified).
 */
import path from 'node:path';
import { BugDoctorError, NOT_CONFIGURED_MESSAGES } from './errors.js';
import { runGate } from './phases/gate.js';
import { evaluateDefects, planRunFromEntries, bugFromDefect } from './phases/pull.js';
import { validateCommitMessage, normalizeCommitMessage, validateCommitSeries } from './phases/commit.js';
import { isNonProductionOnlyChange } from './phases/change-scope.js';
import { mergeAcceptance } from './phases/merge-accept.js';
import { SESSION_FORK_AFTER_REWORKS } from './phases/fix-session.js';
import { buildFixPrompt, buildMergeConflictPrompt } from './prompts.js';
import { buildLogDoc, joinNotes } from './docbuilder.js';
import { makePhase } from './util/phase.js';
import { formatLocalDate } from './util/rrule-lite.js';
import { retryAsync } from './util/lock.js';
import { normalizeReasonCode, labelForReasonCode } from './decide.js';
import { normalizeSelfCheckPrompt, resolveProjectSelfCheckPrompt } from './self-check.js';
import { attachmentFileExists, attachmentPathFor, storedAttachmentMetadata } from './feedback-attachments.js';

function abortError() {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function isAbort(error) {
  return error?.name === 'AbortError' || error?.code === 'ABORT_ERR';
}

/** Locate a bug in registry state (run bugs first, then pending pools). */
export function findBugInState(state, bugKey) {
  const bug = state.bugs.find((b) => b.bugKey === bugKey);
  if (bug) return { bug, pending: false };
  for (const pool of Object.values(state.pendingPool ?? {})) {
    const pendingBug = (pool ?? []).find((b) => b.bugKey === bugKey);
    if (pendingBug) return { bug: pendingBug, pending: true };
  }
  return null;
}

function hasBugInState(state, bugKey) {
  return Boolean(findBugInState(state, bugKey));
}

export class Runner {
  /**
   * @param {object} deps
   * @param {import('./registry.js').Registry} deps.registry
   * @param {import('./logstore.js').LogStore} deps.logstore
   * @param {object} deps.config
   * @param {() => Date} [deps.now]
   * @param {() => Promise<object|null>} [deps.getFeishu]
   * @param {object} deps.git
   * @param {object} deps.trellis
   * @param {{launch:Function,cancel?:Function}} deps.fixSession
   * @param {{create:Function,checkMerged?:Function}} [deps.review]
   * @param {(payload:object)=>Promise<{ok?:boolean,message?:string}|void>} [deps.notify]
   */
  constructor({
    registry,
    logstore,
    config,
    now = () => new Date(),
    getFeishu = async () => null,
    git,
    trellis,
    fixSession,
    review = null,
    notify = null,
    logger = null,
  }) {
    this.registry = registry;
    this.logstore = logstore;
    this.config = config;
    this.now = now;
    this.getFeishu = getFeishu;
    this.git = git;
    this.trellis = trellis;
    this.fixSession = fixSession;
    this.review = review;
    this.notify = notify;
    this.logger = logger;
    /** @type {Map<string, {runKey:string, controller:AbortController, startedAt:number}>} */
    this.active = new Map();
    /** @type {Map<string, Promise<void>>} */
    this.runsInFlight = new Map();
    this.cancelled = new Set();
    this.shutdownRequested = false;
  }

  /* ----------------------------------------------------------------------- helpers */

  _tz() {
    return this.config.timezone || 'Asia/Shanghai';
  }

  _now() {
    const value = this.now();
    return value instanceof Date ? value : new Date(value);
  }

  _nowIso() {
    return this._now().toISOString();
  }

  _settings() {
    return this.registry.state.settings ?? {};
  }

  _logDirName() {
    return this._settings().doctorLogDir || this.config.doctorLogDir || '.doctor-log';
  }

  _getReq(reqId) {
    return this.registry.state.requirements.find((r) => r.id === reqId) ?? null;
  }

  _getProject(projectId) {
    return this.registry.state.projects.find((p) => p.id === projectId) ?? null;
  }

  _runByKey(runKey) {
    return this.registry.state.runs.find((r) => r.runKey === runKey) ?? null;
  }

  _findBug(bugKey) {
    return findBugInState(this.registry.state, bugKey);
  }

  isInFlight(bugKey) {
    return this.active.has(bugKey);
  }

  _phaseInput(title, detail, tone, at = this._now()) {
    return {
      id: `phase-${at.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at,
      timeZone: this._tz(),
      title,
      detail,
      tone,
    };
  }

  _appendPhase(bug, title, detail = null, tone = 'neutral', extra = {}) {
    const phase = makePhase(this._phaseInput(title, detail, tone, this._now()));
    bug.phases = [...(bug.phases ?? []), { ...phase, ...extra }];
    return phase;
  }

  /** Serialized patch of one bug; returns a structured clone of the patched bug (or null). */
  async _patchBug(bugKey, mutator) {
    return this.registry.mutate((state) => {
      const found = findBugInState(state, bugKey);
      if (!found) return null;
      mutator(found.bug, state);
      found.bug.updatedAt = this._nowIso();
      return structuredClone(found.bug);
    });
  }

  async _appendRunNote(runKey, text) {
    if (!text) return;
    try {
      await this.registry.mutate((state) => {
        const run = state.runs.find((r) => r.runKey === runKey);
        if (run) run.note = joinNotes(run.note, text);
      });
    } catch {
      /* best effort */
    }
  }

  async _writeBugLog(bug, req, project, run, now = this._now()) {
    const date = run?.date ?? formatLocalDate(now, this._tz());
    const doc = buildLogDoc({ bug, requirement: req, project, run, now });
    return this.logstore.write(project.path, date, req.workItemId, bug.bugId, doc, { logDirName: this._logDirName() });
  }

  /**
   * Explicit `baseHead..HEAD` changed-file list for the non-production-only gate.
   * `null` means the git adapter cannot provide a list (legacy scripted fakes, git failure):
   * the gate is then skipped so older flows are never blocked by missing data.
   */
  async _readChangedFiles(worktree, baseHead) {
    if (!this.git || typeof this.git.changedFiles !== 'function') return null;
    try {
      const files = await this.git.changedFiles(worktree, baseHead, 'HEAD');
      if (!Array.isArray(files)) return null;
      const paths = [];
      for (const item of files) {
        if (typeof item === 'string' && item.trim()) paths.push(item);
        else if (item && typeof item.path === 'string' && item.path.trim()) {
          if (typeof item.oldPath === 'string' && item.oldPath.trim()) paths.push(item.oldPath);
          paths.push(item.path);
        }
      }
      return paths;
    } catch {
      return null;
    }
  }

  /* ---------------------------------------------------------------- scheduling entry */

  /**
   * Start one automatic run for a trigger occurrence. Idempotent on the occurrence
   * (`occurrenceAt`): a replay returns the run it already started, while a later occurrence
   * on the same day starts a new sweep and pulls the latest defect list again. The first
   * auto run of a date keeps `<workItemId>@<date>`; later ones get `#auto-<n>`.
   * Returns immediately; use `waitForIdle()` in tests.
   */
  async startAutoRun({ reqId, triggerId = null, occurrenceAt = null, date: dateOverride = null } = {}) {
    const state = this.registry.state;
    const req = state.requirements.find((r) => r.id === reqId);
    if (!req) return null;
    const project = state.projects.find((p) => p.id === req.projectId);
    if (!project) return null;
    const at = occurrenceAt ? new Date(occurrenceAt) : this._now();
    const date = dateOverride || formatLocalDate(at, this._tz());
    const occurrenceIso = occurrenceAt ? at.toISOString() : null;

    if (occurrenceIso) {
      const sameOccurrence = state.runs.find(
        (r) => r.requirementId === req.id && r.trigger === 'auto' && r.occurrenceAt === occurrenceIso,
      );
      if (sameOccurrence) return structuredClone(sameOccurrence);
    }
    let created = null;
    let racedSameOccurrence = null;
    await this.registry.mutate((draft) => {
      if (occurrenceIso) {
        const same = draft.runs.find(
          (r) => r.requirementId === req.id && r.trigger === 'auto' && r.occurrenceAt === occurrenceIso,
        );
        if (same) {
          racedSameOccurrence = same;
          return;
        }
      }
      const runKey = this._nextAutoRunKey(draft.runs, req.workItemId, date);
      const run = this._buildRunRecord({ req, project, runKey, date, trigger: 'auto', totalFetched: 0 });
      run.triggerId = triggerId ?? null;
      run.occurrenceAt = occurrenceIso;
      draft.runs.unshift(run);
      created = run;
    });
    if (!created) {
      return racedSameOccurrence ? structuredClone(racedSameOccurrence) : null;
    }
    const runKey = created.runKey;
    this._trackRun(runKey, this._executeAutoRun(runKey, { reqId, triggerId, occurrenceAt: at.toISOString() }));
    return structuredClone(created);
  }

  /** First auto run of a date is `<workItemId>@<date>`; later same-day sweeps add `#auto-<n>`. */
  _nextAutoRunKey(runs, workItemId, date) {
    const base = `${workItemId}@${date}`;
    if (!runs.some((r) => r.runKey === base)) return base;
    const prefix = `${base}#auto-`;
    let next = 2;
    for (const run of runs) {
      if (!String(run.runKey).startsWith(prefix)) continue;
      const n = Number(run.runKey.slice(prefix.length));
      if (Number.isFinite(n) && n >= next) next = n + 1;
    }
    return `${prefix}${next}`;
  }

  _buildRunRecord({ req, project, runKey, date, trigger, totalFetched = 0 }) {
    const nowIso = this._nowIso();
    return {
      runKey,
      projectId: req.projectId,
      requirementId: req.id,
      requirementTitle: req.title,
      date,
      startedAt: nowIso,
      finishedAt: null,
      durationMs: 0,
      trigger,
      status: 'running',
      counts: { fixed: 0, awaitingAcceptance: 0, notCompleted: 0, skipped: 0, accepted: 0, totalFetched },
      developmentBranch: req.developmentBranch || project.defaultBranch || 'main',
      acceptanceBranch: null,
      mergeSkipped: [],
      gateError: null,
      logDir: this.logstore.runLogDir(date, req.workItemId, this._logDirName()),
      logPath: null,
      note: null,
      pulledCount: totalFetched,
      skippedCount: 0,
    };
  }

  _trackRun(runKey, promise) {
    const tracked = Promise.resolve(promise)
      .catch(async (error) => {
        try {
          await this._failRun(runKey, error instanceof Error ? error.message : String(error));
        } catch {
          /* never surface an unhandled rejection from background work */
        }
      })
      .finally(() => {
        this.runsInFlight.delete(runKey);
      });
    this.runsInFlight.set(runKey, tracked);
    return tracked;
  }

  async waitForIdle() {
    for (let guard = 0; guard < 1000; guard += 1) {
      const pending = [...this.runsInFlight.values()];
      if (!pending.length) return;
      await Promise.allSettled(pending);
    }
  }

  /* ------------------------------------------------------------------- auto pipeline */

  async _executeAutoRun(runKey, { reqId }) {
    const req = this._getReq(reqId);
    if (!req) throw new BugDoctorError('not_found', `需求 ${reqId} 不存在`);
    const project = this._getProject(req.projectId);
    if (!project) throw new BugDoctorError('not_found', '项目不存在');
    const gate = await runGate({ trellis: this.trellis, project });
    const logsMap = await this.logstore.findLatestForRequirement(project.path, req.workItemId, {
      logDirName: this._logDirName(),
    });
    let entries = [];
    let queryError = null;
    try {
      entries = await this._collectAutoEntries({ req, project, logsMap });
    } catch (error) {
      queryError = error;
    }
    if (!gate.ok) {
      await this._handleGateFailure(runKey, req, project, gate.gateError, entries, queryError);
      return;
    }
    if (queryError) throw queryError;
    const plan = await this._applyAutoPlan(runKey, req, project, entries);
    await this._processPlan(runKey, req, project, plan);
    if (this.shutdownRequested) return;
    await this._mergeAndFinalize(runKey, req, project);
  }

  async _collectAutoEntries({ req, project, logsMap }) {
    if (!this.getFeishu) throw new BugDoctorError('not_configured', NOT_CONFIGURED_MESSAGES.feishuMcpToken);
    const feishu = await this.getFeishu();
    if (!feishu) throw new BugDoctorError('not_configured', NOT_CONFIGURED_MESSAGES.feishuMcpToken);
    const pendingStatus = project.statusMapping?.pending || '待处理';
    let defects;
    try {
      defects = await feishu.queryPendingDefects({
        projectKey: req.projectKey,
        requirementWorkItemId: req.workItemId,
        pendingStatus,
      });
    } catch (error) {
      throw error instanceof BugDoctorError
        ? error
        : new BugDoctorError('feishu_query_failed', error instanceof Error ? error.message : String(error));
    }
    if (!Array.isArray(defects)) defects = [];
    const seen = new Set(defects.map((d) => String(d.bugId)));
    // Historical logs: re-check Feishu status so non-pending/awaiting/rejected bugs are seen.
    const historical = [...(logsMap ?? new Map()).keys()].filter((id) => !seen.has(String(id))).slice(0, 15);
    for (const bugId of historical) {
      try {
        if (typeof feishu.fetchDefect !== 'function') break;
        const defect = await feishu.fetchDefect({ bugId, requirement: req });
        if (defect?.status) {
          defects.push({
            bugId: String(bugId),
            title: defect.title || `缺陷 ${bugId}`,
            url: defect.url || '',
            priority: defect.priority ?? null,
            status: defect.status,
          });
        }
      } catch {
        /* unable to re-check this historical bug; skip it for this run */
      }
    }
    const state = this.registry.state;
    const existingBugs = [...state.bugs, ...Object.values(state.pendingPool ?? {}).flat()];
    return evaluateDefects({
      defects,
      existingBugs,
      logsByBug: logsMap,
      pendingStatus,
      projectId: project.id,
      requirementId: req.id,
      now: this._now(),
      timeZone: this._tz(),
    });
  }

  /** Persist the auto-run plan (queued bugs, skipped bug records, counts) and return the plan. */
  async _applyAutoPlan(runKey, req, project, evaluated) {
    const entries = evaluated?.entries ?? [];
    const at = this._now();
    const nowIso = at.toISOString();
    let plan = [];
    let planMeta = new Map();
    await this.registry.mutate((state) => {
      const autoSelfCheckPrompt = resolveProjectSelfCheckPrompt(state, project).prompt;
      // A trigger always pulls the latest defect list, but must not restart a bug that is still
      // being worked on by an in-flight run. Recompute busy bugs inside the serialized mutation:
      // two occurrences landing in the same tick must not both claim the same bug.
      const isBusy = (bugKey) => {
        if (this.active.has(bugKey)) return true;
        const live = findBugInState(state, bugKey)?.bug;
        return Boolean(live && ['queued', 'fixing', 'self_check'].includes(live.status));
      };
      const inFlightKeys = new Set(entries.filter((entry) => isBusy(entry.bugKey)).map((entry) => entry.bugKey));
      plan = planRunFromEntries(entries.filter((entry) => !inFlightKeys.has(entry.bugKey)));
      planMeta = new Map();
      for (const item of plan) {
        planMeta.set(item.bugKey, {
          mode: item.mode,
          feedback: item.feedback ?? null,
          note: item.note ?? null,
          attachments: Array.isArray(item.attachments) ? item.attachments : [],
        });
      }
      const skippedCount = entries.length - plan.length;
      const run = state.runs.find((r) => r.runKey === runKey);
      if (run) {
        run.pulledCount = entries.length;
        run.skippedCount = skippedCount;
        run.counts.totalFetched = entries.length;
        run.counts.skipped = skippedCount;
        run.logPath = run.logDir;
      }
      const removeFromPools = (bugKey) => {
        for (const key of Object.keys(state.pendingPool ?? {})) {
          const pool = state.pendingPool[key];
          if (Array.isArray(pool) && pool.some((b) => b.bugKey === bugKey)) {
            state.pendingPool[key] = pool.filter((b) => b.bugKey !== bugKey);
          }
        }
      };
      const upsertBug = (bug) => {
        const index = state.bugs.findIndex((b) => b.bugKey === bug.bugKey);
        if (index >= 0) state.bugs[index] = bug;
        else state.bugs.push(bug);
      };
      for (const entry of entries) {
        if (inFlightKeys.has(entry.bugKey)) continue;
        const decision = entry.decision;
        if (entry.autoUnignored && entry.existing) {
          const live = state.bugs.find((b) => b.bugKey === entry.bugKey);
          if (live) {
            live.ignored = false;
            live.ignoredAtFeishuState = null;
            live.updatedAt = nowIso;
            live.phases = [
              ...(live.phases ?? []),
              makePhase({
                ...this._phaseInput(
                  '飞书状态变化 · 自动解除忽略',
                  '拉单发现缺陷状态与忽略时不同，重新纳入诊治范围',
                  'ok',
                  at,
                ),
              }),
            ];
          }
        }
        if (decision.action === 'skip') {
          if (!entry.existing) {
            const skipped = bugFromDefect(entry.defect, { project, requirement: req, now: at, timeZone: this._tz() });
            skipped.status = 'skipped_by_matrix';
            skipped.matrixRule = decision.rule;
            skipped.reasonCode = 'other';
            skipped.reason = decision.reason;
            skipped.statusDetail = decision.reason;
            skipped.runKey = runKey;
            skipped.feishuState = {
              from: entry.defect.status,
              to: entry.defect.status,
              transitionedAt: null,
              failed: false,
              message: null,
              attempts: 0,
            };
            skipped.phases = [
              makePhase({
                ...this._phaseInput(`拉单 · 命中跳过矩阵 #${decision.rule}`, decision.reason, 'neutral', at),
              }),
            ];
            skipped.updatedAt = nowIso;
            upsertBug(skipped);
            removeFromPools(skipped.bugKey);
          }
          continue;
        }
        // first-fix / rework => queue it
        let bug;
        if (entry.existing) {
          bug = structuredClone(entry.existing);
        } else {
          bug = bugFromDefect(entry.defect, { project, requirement: req, now: at, timeZone: this._tz() });
        }
        bug.title = entry.defect.title || bug.title;
        bug.url = entry.defect.url || bug.url;
        bug.priority = entry.defect.priority ?? bug.priority ?? null;
        bug.requirementTitle = req.title;
        bug.status = 'queued';
        bug.runKey = runKey;
        bug.developmentBranch = req.developmentBranch;
        bug.matrixRule = decision.rule;
        bug.reasonCode = null;
        bug.reason = null;
        bug.mergeSkipped = false;
        bug.branchMergedIntoAcceptance = false;
        bug.acceptanceBranch = null;
        bug.localAcceptanceReady = false;
        bug.startedAt = nowIso;
        bug.elapsedLabel = '排队中';
        bug.statusDetail = `排队中 · 矩阵 #${decision.rule}`;
        // A scheduled run is unattended: every bug it starts gets the project's current prompt,
        // never a stale bug-level override from an earlier round.
        bug.selfCheckPrompt = autoSelfCheckPrompt;
        const prevLogRework = Number(entry.log?.rework_count ?? 0);
        bug.reworkCount = Math.max(Number(bug.reworkCount ?? 0), prevLogRework);
        if (decision.rule === 6) {
          if (decision.note) bug.supplementNote = decision.note;
          bug.supplementAttachments = storedAttachmentMetadata(decision.supplementAttachments);
          if (Number(bug.reworkCount ?? 0) <= prevLogRework) bug.reworkCount = prevLogRework + 1;
        }
        if (decision.rule === 5) {
          bug.acceptanceFeedback = decision.feedback ?? null;
          bug.acceptanceAttachments = storedAttachmentMetadata(decision.acceptanceAttachments);
        }
        const attachmentCount =
          decision.rule === 5
            ? (decision.acceptanceAttachments?.length ?? 0)
            : decision.rule === 6
              ? (decision.supplementAttachments?.length ?? 0)
              : 0;
        const detail =
          decision.rule === 5
            ? `验收不通过 → 带反馈返工${decision.feedback ? `：「${String(decision.feedback).slice(0, 80)}」` : ''}${attachmentCount ? ` · 附件 ${attachmentCount} 个` : ''}`
            : decision.rule === 6
              ? `补充说明 → 返工${decision.note ? `：「${String(decision.note).slice(0, 80)}」` : ''}${attachmentCount ? ` · 附件 ${attachmentCount} 个` : ''}`
              : decision.reason;
        bug.phases = [
          ...(bug.phases ?? []),
          makePhase({ ...this._phaseInput(`拉单 · 命中矩阵 #${decision.rule}`, detail, 'now', at) }),
        ];
        bug.updatedAt = nowIso;
        removeFromPools(bug.bugKey);
        upsertBug(bug);
      }
    });
    // Enrich the returned plan with the decision's mode/feedback/note (the persisted bug may
    // not distinguish rule 5 feedback from a supplement note).
    return plan.map((item) => ({ ...item, ...(planMeta.get(item.bugKey) ?? {}) }));
  }

  async _processPlan(runKey, req, project, plan) {
    const queue = [...plan];
    const concurrency = Math.max(1, Math.min(20, Number(this._settings().concurrency ?? this.config.concurrency ?? 5)));
    const workerCount = Math.min(concurrency, Math.max(1, queue.length));
    const worker = async () => {
      while (queue.length) {
        const item = queue.shift();
        if (!item) break;
        const current = this._findBug(item.bugKey);
        if (!current) continue;
        if (current.bug.status === 'interrupted') continue;
        if (current.bug.status !== 'queued' && current.bug.status !== 'fixing') continue;
        await this._processBug({ runKey, req, project, item });
      }
    };
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  /**
   * A requirement's local acceptance branch is sticky: reuse the earliest acceptance branch
   * created for it so rework or later-day rounds keep merging into the branch the user already
   * validates locally. Returns null when the requirement has never had an acceptance branch.
   */
  _acceptanceBranchFor(requirementId) {
    const candidates = (this.registry.state.runs ?? [])
      .filter((r) => r.requirementId === requirementId && r.acceptanceBranch)
      .map((r) => ({ branch: r.acceptanceBranch, startedAt: String(r.startedAt ?? '') }))
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    return candidates[0]?.branch ?? null;
  }

  /**
   * A validated local commit is what the local acceptance branch integrates; push/MR creation
   * is an outward-facing follow-up. A failure there must never leave the branch the user opens
   * in the playground stale. Keep this predicate in sync with mergeAcceptance().
   */
  _isAcceptanceMergeable(bug) {
    return Boolean(bug?.branch) && (bug.status === 'completed' || bug.localAcceptanceReady === true);
  }

  _acceptanceCandidates(runKey) {
    return this.registry.state.bugs
      .filter((b) => b.runKey === runKey && this._isAcceptanceMergeable(b))
      .map((b) => structuredClone(b));
  }

  async _mergeAndFinalize(runKey, req, project) {
    const run = this._runByKey(runKey);
    if (!run) return;
    const completed = this._acceptanceCandidates(runKey);
    let merge;
    try {
      merge = await mergeAcceptance({
        git: this.git,
        project,
        requirement: req,
        date: run.date,
        bugs: completed,
        runKey,
        requireRequirementId: this._settings().requireRequirementId !== false,
        acceptanceBranch: this._acceptanceBranchFor(req.id),
      });
    } catch (error) {
      merge = {
        acceptanceBranch: null,
        mergeSkipped: completed.map((b) => b.bugId),
        warnings: [`验收分支合并异常：${error instanceof Error ? error.message : String(error)}`],
        merged: [],
      };
    }
    if (merge.mergeSkipped?.length && merge.acceptanceWorktree) {
      merge = await this._resolveAcceptanceConflicts({ runKey, req, project, run, merge });
    }
    await this._finalizeRun(runKey, { merge });
  }

  /**
   * A merge conflict with the local acceptance branch is not a reason to give up: start an
   * isolated DSH session in the acceptance worktree, ask it to finish the conflicting merge,
   * then verify by retrying mergeAcceptance from git reality. A conflict that persists is still
   * recorded as mergeSkipped (never a fake merge).
   */
  async _resolveAcceptanceConflicts({ runKey, req, project, run, merge }) {
    const skippedIds = new Set((merge.mergeSkipped ?? []).map(String));
    const bugs = this.registry.state.bugs.filter(
      (b) => b.runKey === runKey && this._isAcceptanceMergeable(b) && skippedIds.has(String(b.bugId)),
    );
    if (!bugs.length) return merge;

    const failureWarnings = [];
    let attempted = false;
    for (const bug of bugs) {
      const prompt = buildMergeConflictPrompt({
        bug,
        requirement: req,
        acceptanceBranch: merge.acceptanceBranch,
        acceptanceWorktree: merge.acceptanceWorktree,
        projectPath: project.path,
        commitEmail: project.commitEmail ?? '',
      });
      try {
        await this.fixSession.launch({
          bug: structuredClone(bug),
          requirement: req,
          project,
          worktree: merge.acceptanceWorktree,
          branch: merge.acceptanceBranch,
          prompt,
          mode: 'merge-conflict',
          onSession: async (sessionId) => {
            const at = this._now();
            await this._patchBug(bug.bugKey, (b) => {
              b.phases = [
                ...(b.phases ?? []),
                makePhase({
                  ...this._phaseInput(
                    '启动合并冲突解决会话',
                    `在本地验收分支解决 #${bug.bugId} 的合并冲突 · session ${sessionId}`,
                    'now',
                  ),
                }),
              ];
              b.updatedAt = at.toISOString();
            });
          },
        });
        attempted = true;
      } catch (error) {
        failureWarnings.push(
          `#${bug.bugId} 自动解决验收冲突失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (!attempted) return { ...merge, warnings: [...(merge.warnings ?? []), ...failureWarnings] };

    // Re-run the idempotent merge: branches the agent actually merged now report "already up to
    // date" and count as merged; those still conflicted are aborted and reported as skipped.
    // Include the conflict-skipped bugs even if a host reload reconciled them to `interrupted`
    // while their conflict-resolution session was still running. They were deliverable before
    // the conflict and this retry re-verifies the merge from git reality.
    const completed = this.registry.state.bugs
      .filter((b) => b.runKey === runKey && (this._isAcceptanceMergeable(b) || skippedIds.has(String(b.bugId))))
      .map((b) => {
        const copy = structuredClone(b);
        if (copy.status !== 'completed' && skippedIds.has(String(copy.bugId))) copy.status = 'completed';
        return copy;
      });
    let retried;
    try {
      retried = await mergeAcceptance({
        git: this.git,
        project,
        requirement: req,
        date: run.date,
        bugs: completed,
        runKey,
        requireRequirementId: this._settings().requireRequirementId !== false,
        acceptanceBranch: this._acceptanceBranchFor(req.id),
      });
    } catch (error) {
      return {
        ...merge,
        warnings: [
          ...(merge.warnings ?? []),
          ...failureWarnings,
          `自动解决冲突后重新合入验收分支异常：${error instanceof Error ? error.message : String(error)}`,
        ],
      };
    }
    const mergedNow = new Set((retried.merged ?? []).map(String));
    for (const bug of bugs) {
      if (!mergedNow.has(String(bug.bugId))) continue;
      const at = this._now();
      await this._patchBug(bug.bugKey, (b) => {
        // The merge is the ground truth: the host may have reconciled the run to `interrupted`
        // while the old Runner's conflict-resolution session was still working. Once the
        // conflict is resolved and merged, the bug is deliverable again → awaiting acceptance.
        // A bug that already ended this run as not_completed (for example MR creation failed)
        // stays not_completed: only a host-reconciled in-flight status is restored to awaiting.
        if (b.status !== 'completed' && b.status !== 'not_completed') {
          b.status = 'completed';
          b.acceptanceStatus = null;
          b.acceptanceFeedback = null;
          b.acceptanceAttachments = [];
          b.acceptedAt = null;
          b.rejectedAt = null;
          b.reasonCode = null;
          b.reason = null;
          b.evidence = null;
          b.elapsedLabel = null;
          b.statusDetail = `${b.branch ?? ''} · 待验收`.trim();
        }
        b.branchMergedIntoAcceptance = true;
        b.mergeSkipped = false;
        b.phases = [
          ...(b.phases ?? []),
          makePhase({
            ...this._phaseInput(
              '已自动解决冲突并合入本地验收分支',
              `${merge.acceptanceBranch ?? '验收分支'} · 自动冲突解决会话完成后复核通过`,
              'ok',
            ),
            linkLabel: null,
            linkHref: null,
          }),
        ];
        b.updatedAt = at.toISOString();
      });
    }
    return {
      ...retried,
      warnings: [...(retried.warnings ?? []), ...failureWarnings],
    };
  }

  async _finalizeRun(runKey, { merge = null, gateFailed = false, extraNotes = [] } = {}) {
    const at = this._now();
    const nowIso = at.toISOString();
    await this.registry.mutate((state) => {
      const run = state.runs.find((r) => r.runKey === runKey);
      if (!run) return;
      const bugs = state.bugs.filter((b) => b.runKey === runKey);
      if (merge) {
        run.acceptanceBranch = merge.acceptanceBranch ?? null;
        run.mergeSkipped = [...(merge.mergeSkipped ?? [])];
        for (const bug of bugs) {
          if (!this._isAcceptanceMergeable(bug)) continue;
          bug.acceptanceBranch = run.acceptanceBranch;
          bug.branchMergedIntoAcceptance = Array.isArray(merge.merged) ? merge.merged.includes(bug.bugId) : false;
          bug.mergeSkipped = run.mergeSkipped.includes(bug.bugId);
          bug.updatedAt = nowIso;
        }
        for (const warning of merge.warnings ?? []) run.note = joinNotes(run.note, warning);
      }
      for (const note of extraNotes) run.note = joinNotes(run.note, note);
      run.counts.fixed = bugs.filter((b) => b.status === 'completed').length;
      run.counts.awaitingAcceptance = bugs.filter((b) => b.status === 'completed' && b.acceptanceStatus == null).length;
      run.counts.notCompleted = bugs.filter((b) => b.status === 'not_completed').length;
      run.counts.interrupted = bugs.filter((b) => b.status === 'interrupted').length;
      run.counts.accepted = bugs.filter((b) => b.acceptanceStatus === 'accepted').length;
      run.finishedAt = nowIso;
      run.durationMs = Math.max(0, at.getTime() - (Date.parse(run.startedAt) || at.getTime()));
      run.logPath = run.logDir;
      if (gateFailed || run.gateError) run.status = 'gate_failed';
      else if (run.counts.fixed > 0) run.status = 'ready_for_acceptance';
      else if (run.counts.notCompleted > 0 || (run.counts.interrupted ?? 0) > 0) run.status = 'failed';
      else run.status = 'completed';
    });
    const finalizedRun = this._runByKey(runKey);
    const finalizedReq = finalizedRun ? this._getReq(finalizedRun.requirementId) : null;
    const finalizedProject = finalizedReq ? this._getProject(finalizedReq.projectId) : null;
    if (merge?.acceptanceBranch && finalizedProject && typeof this.git.syncAcceptanceCheckouts === 'function') {
      try {
        const synced = await this.git.syncAcceptanceCheckouts({
          project: finalizedProject,
          branch: merge.acceptanceBranch,
        });
        if (synced && synced.ok === false && synced.message) {
          await this._appendRunNote(runKey, `验收分支 worktree 未自动对齐：${synced.message}`);
        }
      } catch (error) {
        await this._appendRunNote(
          runKey,
          `验收分支 worktree 未自动对齐：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    await this._notifyRun(runKey);
  }

  /* -------------------------------------------------------------------- gate failure */

  async _handleGateFailure(runKey, req, project, gateError, entries = [], queryError = null) {
    const at = this._now();
    const nowIso = at.toISOString();
    const pendingStatus = project.statusMapping?.pending || '待处理';
    const skippedCount = entries.filter((e) => e.decision.action === 'skip').length;
    const notCompletedBugs = [];
    await this.registry.mutate((state) => {
      const run = state.runs.find((r) => r.runKey === runKey);
      if (run) {
        run.gateError = { ...gateError, logPath: run.logDir };
        run.pulledCount = entries.length;
        run.skippedCount = skippedCount;
        run.counts.totalFetched = entries.length;
        run.counts.skipped = skippedCount;
        run.note = joinNotes(run.note, queryError ? `门禁失败且拉单失败：${queryError.message}` : null);
      }
      const removeFromPools = (bugKey) => {
        for (const key of Object.keys(state.pendingPool ?? {})) {
          const pool = state.pendingPool[key];
          if (Array.isArray(pool) && pool.some((b) => b.bugKey === bugKey)) {
            state.pendingPool[key] = pool.filter((b) => b.bugKey !== bugKey);
          }
        }
      };
      for (const entry of entries) {
        if (entry.decision.action === 'skip') {
          if (!entry.existing) {
            const skipped = bugFromDefect(entry.defect, { project, requirement: req, now: at, timeZone: this._tz() });
            skipped.status = 'skipped_by_matrix';
            skipped.matrixRule = entry.decision.rule;
            skipped.reasonCode = 'other';
            skipped.reason = entry.decision.reason;
            skipped.statusDetail = entry.decision.reason;
            skipped.runKey = runKey;
            skipped.updatedAt = nowIso;
            const idx = state.bugs.findIndex((b) => b.bugKey === skipped.bugKey);
            if (idx >= 0) state.bugs[idx] = skipped;
            else state.bugs.push(skipped);
            removeFromPools(skipped.bugKey);
          }
          continue;
        }
        let bug;
        if (entry.existing) bug = structuredClone(entry.existing);
        else bug = bugFromDefect(entry.defect, { project, requirement: req, now: at, timeZone: this._tz() });
        bug.title = entry.defect.title || bug.title;
        bug.url = entry.defect.url || bug.url;
        bug.priority = entry.defect.priority ?? bug.priority ?? null;
        bug.status = 'not_completed';
        bug.runKey = runKey;
        bug.developmentBranch = req.developmentBranch;
        bug.acceptanceStatus = null;
        bug.acceptanceFeedback = null;
        bug.acceptanceAttachments = [];
        bug.reasonCode = 'trellis_missing';
        bug.reason = gateError.message;
        bug.statusDetail = 'Trellis 门禁未通过';
        bug.matrixRule = entry.decision.rule;
        bug.supplementNote = bug.supplementNote ?? (pendingStatus ? null : null);
        bug.reworkCount = Math.max(Number(bug.reworkCount ?? 0), Number(entry.log?.rework_count ?? 0));
        bug.updatedAt = nowIso;
        bug.startedAt = bug.startedAt ?? nowIso;
        bug.phases = [
          ...(bug.phases ?? []),
          makePhase({ ...this._phaseInput('门禁拦截 · 未进入修复', gateError.message, 'bad', at) }),
        ];
        const idx = state.bugs.findIndex((b) => b.bugKey === bug.bugKey);
        if (idx >= 0) state.bugs[idx] = bug;
        else state.bugs.push(bug);
        removeFromPools(bug.bugKey);
        notCompletedBugs.push(structuredClone(bug));
      }
    });
    for (const bug of notCompletedBugs) {
      try {
        await this._writeBugLog(bug, req, project, this._runByKey(runKey), at);
      } catch {
        /* log failure must not mask the gate failure */
      }
    }
    await this._finalizeRun(runKey, { gateFailed: true });
  }

  async _failRun(runKey, message) {
    const at = this._now();
    const nowIso = at.toISOString();
    const interrupted = [];
    await this.registry.mutate((state) => {
      const run = state.runs.find((r) => r.runKey === runKey);
      if (!run) return;
      const bugs = state.bugs.filter((b) => b.runKey === runKey);
      for (const bug of bugs) {
        if (['queued', 'fixing', 'self_check'].includes(bug.status)) {
          bug.status = 'interrupted';
          bug.reasonCode = 'other';
          bug.reason = `运行异常中止：${String(message).slice(0, 300)}`;
          bug.statusDetail = bug.reason;
          bug.updatedAt = nowIso;
          bug.phases = [
            ...(bug.phases ?? []),
            makePhase({ ...this._phaseInput('运行异常中止', bug.reason, 'bad', at) }),
          ];
          interrupted.push(structuredClone(bug));
        }
      }
      run.status = 'failed';
      run.note = joinNotes(run.note, `运行异常：${String(message).slice(0, 500)}`);
      run.finishedAt = nowIso;
      run.durationMs = Math.max(0, at.getTime() - (Date.parse(run.startedAt) || at.getTime()));
      run.counts.fixed = bugs.filter((b) => b.status === 'completed').length;
      run.counts.awaitingAcceptance = bugs.filter((b) => b.status === 'completed' && b.acceptanceStatus == null).length;
      run.counts.notCompleted = bugs.filter((b) => b.status === 'not_completed').length;
      run.counts.interrupted = bugs.filter((b) => b.status === 'interrupted').length;
    });
    const req = (() => {
      const run = this._runByKey(runKey);
      return run ? this._getReq(run.requirementId) : null;
    })();
    const project = req ? this._getProject(req.projectId) : null;
    if (req && project) {
      for (const bug of interrupted) {
        try {
          await this._writeBugLog(bug, req, project, this._runByKey(runKey), at);
        } catch {
          /* best effort */
        }
      }
    }
    await this._notifyRun(runKey);
  }

  /* ------------------------------------------------------------------- single-bug */

  /**
   * Start a single-bug run (manual fix / reject rework / supplement retry). The caller has
   * already checked eligibility and idempotency. Returns the new run + queued bug snapshot.
   */
  async startSingleRun({
    bugKey,
    trigger = 'manual',
    mode = 'first-fix',
    feedback = null,
    note = null,
    selfCheckPrompt = undefined,
    attachments = null,
  } = {}) {
    const state = this.registry.state;
    const found = findBugInState(state, bugKey);
    if (!found) throw new BugDoctorError('not_found', `缺陷 ${bugKey} 不存在`);
    const bug = found.bug;
    const req = state.requirements.find((r) => r.id === bug.requirementId);
    if (!req) throw new BugDoctorError('not_found', '需求不存在');
    const project = state.projects.find((p) => p.id === req.projectId);
    if (!project) throw new BugDoctorError('not_found', '项目不存在');
    const selectedSelfCheckPrompt =
      normalizeSelfCheckPrompt(selfCheckPrompt) || resolveProjectSelfCheckPrompt(state, project).prompt;
    const at = this._now();
    const date = formatLocalDate(at, this._tz());
    const prefix = `${req.workItemId}@${date}#manual-`;
    let nextIndex = 1;
    for (const r of state.runs) {
      if (!r.runKey.startsWith(prefix)) continue;
      const n = Number(r.runKey.slice(prefix.length));
      if (Number.isFinite(n) && n >= nextIndex) nextIndex = n + 1;
    }
    const runKey = `${prefix}${nextIndex}`;
    const nowIso = at.toISOString();
    let queuedBug = null;
    let createdRun = null;
    await this.registry.mutate((draft) => {
      const run = this._buildRunRecord({ req, project, runKey, date, trigger, totalFetched: 1 });
      run.trigger = trigger;
      draft.runs.unshift(run);
      createdRun = run;
      // Look the bug up BEFORE removing it from the pending pool (a pending bug only lives there).
      const live = findBugInState(draft, bugKey)?.bug;
      // remove from pending pools
      for (const key of Object.keys(draft.pendingPool ?? {})) {
        const pool = draft.pendingPool[key];
        if (Array.isArray(pool) && pool.some((b) => b.bugKey === bugKey)) {
          draft.pendingPool[key] = pool.filter((b) => b.bugKey !== bugKey);
        }
      }
      if (!live) return;
      live.status = 'queued';
      live.runKey = runKey;
      live.runTrigger = trigger;
      live.requirementTitle = req.title;
      live.developmentBranch = req.developmentBranch;
      live.reasonCode = null;
      live.reason = null;
      live.mergeSkipped = false;
      live.branchMergedIntoAcceptance = false;
      live.acceptanceBranch = null;
      live.localAcceptanceReady = false;
      live.startedAt = nowIso;
      live.elapsedLabel = '排队中';
      live.statusDetail = '排队中 · 即将准备 worktree 与修复会话';
      live.selfCheckPrompt = selectedSelfCheckPrompt;
      if (mode === 'rework' || trigger === 'rework') {
        if (feedback) live.acceptanceFeedback = feedback;
        if (note) live.supplementNote = note;
      }
      live.branch = live.branch || `fix/bug-${live.bugId}`;
      const attachmentCount = Array.isArray(attachments) ? attachments.length : 0;
      live.phases = [
        ...(live.phases ?? []),
        makePhase({
          ...this._phaseInput(
            trigger === 'rework' ? '验收不通过 · 立即返工' : '立即诊治 · 单 bug 手动触发',
            feedback
              ? `验收反馈：${String(feedback).slice(0, 120)}${attachmentCount ? ` · 附件 ${attachmentCount} 个` : ''}`
              : note
                ? `补充说明：${String(note).slice(0, 120)}${attachmentCount ? ` · 附件 ${attachmentCount} 个` : ''}`
                : attachmentCount
                  ? `反馈附件 ${attachmentCount} 个`
                  : '已创建单 bug 手动轮次',
            'now',
            at,
          ),
        }),
      ];
      live.updatedAt = nowIso;
      const index = draft.bugs.findIndex((b) => b.bugKey === bugKey);
      if (index >= 0) draft.bugs[index] = live;
      else draft.bugs.push(live);
      queuedBug = structuredClone(live);
    });
    this.cancelled.delete(bugKey);
    this._trackRun(
      runKey,
      this._executeSingleRun({ runKey, reqId: req.id, bugKey, mode, feedback, note, attachments }),
    );
    return { run: structuredClone(createdRun), bug: queuedBug, runKey };
  }

  async _executeSingleRun({ runKey, reqId, bugKey, mode, feedback, note, attachments = null }) {
    const req = this._getReq(reqId);
    if (!req) throw new BugDoctorError('not_found', `需求 ${reqId} 不存在`);
    const project = this._getProject(req.projectId);
    if (!project) throw new BugDoctorError('not_found', '项目不存在');
    const gate = await runGate({ trellis: this.trellis, project });
    if (!gate.ok) {
      const found = this._findBug(bugKey);
      if (found && ['queued', 'fixing', 'self_check'].includes(found.bug.status)) {
        const at = this._now();
        const bug = await this._patchBug(bugKey, (b) => {
          b.status = 'not_completed';
          b.acceptanceStatus = null;
          b.acceptanceFeedback = null;
          b.acceptanceAttachments = [];
          b.reasonCode = 'trellis_missing';
          b.reason = gate.gateError.message;
          b.statusDetail = 'Trellis 门禁未通过';
          b.phases = [
            ...(b.phases ?? []),
            makePhase({ ...this._phaseInput('门禁拦截 · 未进入修复', gate.gateError.message, 'bad', at) }),
          ];
        });
        if (bug) {
          try {
            await this._writeBugLog(bug, req, project, this._runByKey(runKey), at);
          } catch {
            /* ignore */
          }
        }
      }
      await this._patchRun(runKey, (run) => {
        run.gateError = { ...gate.gateError, logPath: run.logDir };
      });
      await this._finalizeRun(runKey, { gateFailed: true });
      return;
    }
    await this._processBug({
      runKey,
      req,
      project,
      item: { bugKey, mode, feedback, note, attachments: attachments ?? [] },
    });
    if (this.shutdownRequested) return;
    await this._mergeAndFinalize(runKey, req, project);
  }

  async _patchRun(runKey, mutator) {
    return this.registry.mutate((state) => {
      const run = state.runs.find((r) => r.runKey === runKey);
      if (run) mutator(run);
    });
  }

  /* ---------------------------------------------------------------------- per bug */

  async _processBug({ runKey, req, project, item }) {
    if (this.shutdownRequested) return;
    const bugKey = item.bugKey;
    const started = this._findBug(bugKey);
    if (!started || started.bug.status === 'interrupted') return;
    const bugId = started.bug.bugId;
    const controller = new AbortController();
    this.active.set(bugKey, { runKey, controller, bugId, startedAt: Date.now() });
    const signal = controller.signal;
    const throwIfAborted = () => {
      if (signal.aborted || this.cancelled.has(bugKey)) throw abortError();
    };
    try {
      await this._patchBug(bugKey, (b) => {
        b.status = 'fixing';
        b.runKey = runKey;
        b.startedAt = b.startedAt ?? this._nowIso();
        b.elapsedLabel = '修复中';
        b.developmentBranch = req.developmentBranch;
        b.statusDetail = '正在准备 worktree';
        b.updatedAt = this._nowIso();
      });
      // 1) worktree + baseline HEAD
      const currentBug = this._findBug(bugKey)?.bug;
      if (!currentBug) throw new BugDoctorError('not_found', '缺陷记录不存在');
      const wt = await this.git.ensureWorktree({ project, bug: currentBug, requirement: req });
      const baseHead = await this.git.head(wt.worktree);
      throwIfAborted();
      await this._patchBug(bugKey, (b) => {
        b.worktree = wt.worktree;
        b.branch = wt.branch;
        b.developmentBranch = req.developmentBranch;
        b.statusDetail = `${wt.branch} · ${wt.reused ? '复用已有 worktree' : '新建 worktree'}`;
        b.phases = [
          ...(b.phases ?? []),
          makePhase({
            ...this._phaseInput(
              wt.reused ? '复用 worktree' : '创建 worktree',
              `${wt.worktree} · 分支 ${wt.branch} ← ${wt.baseBranch || req.developmentBranch}`,
              'now',
            ),
          }),
        ];
      });

      // 1b) fixed commit identity: read the company mailbox from the project's local git config
      // and make sure the agent will commit with it (never BUG_DOCTOR / the global personal email).
      let commitIdentity = null;
      if (typeof this.git.ensureWorktreeCommitIdentity === 'function') {
        try {
          commitIdentity = await this.git.ensureWorktreeCommitIdentity({ project, worktree: wt.worktree });
        } catch (error) {
          await this._finishBugNotCompleted(runKey, req, project, bugKey, {
            reasonCode: 'other',
            reason: `提交者邮箱校验未通过，未启动修复会话：${error instanceof Error ? error.message : String(error)}`,
            evidence: { code: error?.code ?? 'git_identity_error' },
          });
          return;
        }
        if (commitIdentity?.email) {
          await this._patchBug(bugKey, (b) => {
            b.phases = [
              ...(b.phases ?? []),
              makePhase({
                ...this._phaseInput(
                  '提交者身份确认',
                  `${commitIdentity.name || commitIdentity.email} <${commitIdentity.email}> · 取自项目 git 配置（作者与提交者）`,
                  'ok',
                ),
              }),
            ];
          });
        }
      }

      // 2) defect details + attachment download (best effort)
      let defect = null;
      let attachments = [];
      try {
        const feishu = this.getFeishu ? await this.getFeishu() : null;
        if (feishu && typeof feishu.fetchDefect === 'function') {
          defect = await feishu.fetchDefect({ bugId, requirement: req });
          attachments = await this._downloadAttachments(feishu, defect, req, bugId);
        }
      } catch {
        defect = null;
      }
      throwIfAborted();
      if (!defect) {
        const live = this._findBug(bugKey)?.bug;
        defect = {
          bugId,
          title: live?.title ?? `缺陷 ${bugId}`,
          url: live?.url ?? '',
          priority: live?.priority ?? null,
          status: '',
          description: '',
          comments: [],
          attachments: [],
        };
      }

      // 3) prompt + fix session
      const mode = item.mode === 'rework' ? 'rework' : 'first-fix';
      const liveBeforePrompt = this._findBug(bugKey)?.bug;
      const selectedSelfCheckPrompt =
        normalizeSelfCheckPrompt(liveBeforePrompt?.selfCheckPrompt) ||
        resolveProjectSelfCheckPrompt(this.registry.state, project).prompt;
      // Feedback attachments: resolve each snapshot entry back to a staged file under
      // <dataDir>/feedback/<bugId>/. Only existing files are forwarded; missing ones are noted.
      const runtimeFeedbackAttachments = [];
      const missingFeedbackAttachments = [];
      for (const attachment of Array.isArray(item.attachments) ? item.attachments : []) {
        if (!attachment || typeof attachment !== 'object') continue;
        const meta = storedAttachmentMetadata([attachment])[0];
        if (!meta) continue;
        const candidates = [];
        if (typeof attachment.path === 'string' && attachment.path) candidates.push(attachment.path);
        const stagedPath = attachmentPathFor({ dataDir: this.config.dataDir, bugId, attachment });
        if (stagedPath && !candidates.includes(stagedPath)) candidates.push(stagedPath);
        const foundPath = candidates.find((candidate) => attachmentFileExists(candidate));
        if (foundPath) runtimeFeedbackAttachments.push({ ...meta, path: foundPath });
        else missingFeedbackAttachments.push(meta);
      }
      const feedbackAttachmentsForPrompt = storedAttachmentMetadata(runtimeFeedbackAttachments);
      const prompt = buildFixPrompt({
        mode,
        bug: liveBeforePrompt,
        requirement: req,
        project,
        defect,
        worktree: wt.worktree,
        branch: wt.branch,
        selfCheckMaxRounds: Number(this._settings().selfCheckMaxRounds ?? this.config.selfCheckMaxRounds ?? 3),
        selfCheckPrompt: selectedSelfCheckPrompt,
        feedback: item.feedback ?? null,
        note: item.note ?? null,
        attachments,
        feedbackAttachments: feedbackAttachmentsForPrompt,
        requireRequirementId: this._settings().requireRequirementId !== false,
        ...(commitIdentity?.email ? { commitName: commitIdentity.name ?? '', commitEmail: commitIdentity.email } : {}),
      });
      if (missingFeedbackAttachments.length) {
        const names = missingFeedbackAttachments
          .map((a) => a.name)
          .join('、')
          .slice(0, 120);
        await this._patchBug(bugKey, (b) => {
          b.phases = [
            ...(b.phases ?? []),
            makePhase({
              ...this._phaseInput(
                '反馈附件暂存文件缺失',
                `${missingFeedbackAttachments.length} 个反馈附件未找到暂存文件，已忽略且不会随本次会话发送：${names}`,
                'warn',
              ),
            }),
          ];
        });
      }
      await this._patchBug(bugKey, (b) => {
        b.status = 'fixing';
        if (!normalizeSelfCheckPrompt(b.selfCheckPrompt)) b.selfCheckPrompt = selectedSelfCheckPrompt;
        b.phases = [
          ...(b.phases ?? []),
          makePhase({
            ...this._phaseInput(
              '启动修复会话',
              `模式：${mode === 'rework' ? '返工' : '首次修复'} · DSH 会话 cwd=${wt.worktree}`,
              'now',
            ),
          }),
        ];
      });
      let launched;
      try {
        launched = await this.fixSession.launch({
          bug: liveBeforePrompt,
          requirement: req,
          project,
          worktree: wt.worktree,
          branch: wt.branch,
          prompt,
          signal,
          mode,
          attachments: runtimeFeedbackAttachments,
          ...(liveBeforePrompt?.sessionId ? { sessionId: liveBeforePrompt.sessionId } : {}),
          onSession: async (sessionId) => {
            await this._patchBug(bugKey, (b) => {
              b.sessionId = sessionId;
            });
          },
        });
      } catch (error) {
        if (isAbort(error) || signal.aborted) throw abortError();
        const message = error instanceof Error ? error.message : String(error);
        const unavailable = error?.code === 'fix_session_unavailable';
        await this._finishBugNotCompleted(runKey, req, project, bugKey, {
          reasonCode: 'other',
          reason: unavailable ? 'DSH 会话服务不可用，未启动修复会话' : `修复会话失败：${message}`,
          evidence: { error: message },
        });
        return;
      }
      throwIfAborted();
      if (launched?.sessionId) {
        const liveNow = this._findBug(bugKey)?.bug;
        if (liveNow && liveNow.sessionId !== launched.sessionId) {
          await this._patchBug(bugKey, (b) => {
            b.sessionId = launched.sessionId;
          });
        }
        // Record what actually happened to the conversation. Reuse is the normal path for
        // rework / continue-fix; only a bug reworked more than 10 times gets a forked session.
        const reworkCount = Number(liveBeforePrompt?.reworkCount ?? 0);
        await this._patchBug(bugKey, (b) => {
          let title = null;
          let detail = `session ${launched.sessionId}`;
          if (launched.sessionReused) {
            title = '复用 DSH 会话';
            detail = `session ${launched.sessionId} · 返工 ×${reworkCount} · 沿用同一会话继续修复`;
          } else if (launched.sessionForked) {
            title = 'DSH 会话已分叉';
            detail = `session ${launched.sessionId} · 基于 session ${launched.forkedFrom ?? '—'} 分叉（返工 ×${reworkCount} > ${SESSION_FORK_AFTER_REWORKS}）`;
          } else if (liveBeforePrompt?.sessionId !== launched.sessionId) {
            title = 'DSH 会话已创建';
          }
          if (title) {
            b.phases = [...(b.phases ?? []), makePhase({ ...this._phaseInput(title, detail, 'neutral') })];
          }
        });
      }
      const delivery = launched?.delivery;
      if (delivery && Number(delivery.total ?? 0) > 0) {
        const nativeCount = Number(delivery.nativeCount ?? 0);
        const fallbackCount = Number(delivery.fallbackCount ?? 0);
        const title =
          fallbackCount === 0
            ? '反馈附件已随会话发送'
            : nativeCount === 0
              ? '反馈附件使用本地路径兜底'
              : '反馈附件部分原生转发';
        await this._patchBug(bugKey, (b) => {
          b.phases = [
            ...(b.phases ?? []),
            makePhase({
              ...this._phaseInput(
                title,
                `原生转发 ${nativeCount} 个 / 本地路径兜底 ${fallbackCount} 个`,
                fallbackCount === 0 ? 'ok' : 'warn',
              ),
            }),
          ];
        });
      }

      // 4) outcome + self-check gate
      // A missing report (`outcome === null`) is tolerated on purpose and falls through to the
      // git-reality checks below (documented prompt fallback). Only an explicit not_completed —
      // or a corrupt/unknown non-empty outcome — stops here as not completed.
      const reportedOutcome = launched?.outcome ?? null;
      const invalidOutcome =
        reportedOutcome !== null && reportedOutcome !== 'completed' && reportedOutcome !== 'not_completed';
      if (reportedOutcome === 'not_completed' || invalidOutcome) {
        await this._finishBugNotCompleted(runKey, req, project, bugKey, {
          reasonCode: invalidOutcome ? 'other' : normalizeReasonCode(launched.reasonCode ?? 'other'),
          reason: invalidOutcome
            ? `doctor_report.outcome 非法（${String(reportedOutcome)}），判定为未完成`
            : launched.reason || '修复会话报告未完成',
          evidence: launched.evidence ?? null,
          fixSummary: launched.fixSummary ?? null,
          selfCheck: launched.selfCheck ?? null,
        });
        return;
      }
      const maxRounds = Number(this._settings().selfCheckMaxRounds ?? this.config.selfCheckMaxRounds ?? 3);
      const selfCheck =
        launched?.selfCheck && typeof launched.selfCheck === 'object'
          ? {
              rounds: Number.isFinite(Number(launched.selfCheck.rounds)) ? Number(launched.selfCheck.rounds) : 0,
              passed: launched.selfCheck.passed === true,
              residual: Array.isArray(launched.selfCheck.residual) ? launched.selfCheck.residual.map(String) : [],
            }
          : null;
      if (selfCheck && selfCheck.passed === false) {
        await this._finishBugNotCompleted(runKey, req, project, bugKey, {
          reasonCode: 'self_check_exhausted',
          reason: `自检未通过${selfCheck.residual.length ? `：${selfCheck.residual.join('；')}` : ''}`,
          selfCheck,
          fixSummary: launched?.fixSummary ?? null,
          evidence: launched?.evidence ?? null,
        });
        return;
      }
      if (selfCheck && selfCheck.rounds > maxRounds) {
        await this._finishBugNotCompleted(runKey, req, project, bugKey, {
          reasonCode: 'self_check_exhausted',
          reason: `自检 ${selfCheck.rounds} 轮，超过上限 ${maxRounds} 轮${selfCheck.residual.length ? `；残留：${selfCheck.residual.join('；')}` : ''}`,
          selfCheck,
          fixSummary: launched?.fixSummary ?? null,
          evidence: launched?.evidence ?? null,
        });
        return;
      }
      await this._patchBug(bugKey, (b) => {
        b.status = 'self_check';
        if (selfCheck) b.selfCheck = selfCheck;
        b.phases = [
          ...(b.phases ?? []),
          makePhase({
            ...this._phaseInput(
              '自检完成',
              selfCheck
                ? `${selfCheck.rounds} 轮 · ${selfCheck.passed ? '通过' : '未通过'}${selfCheck.residual.length ? ` · 残留：${selfCheck.residual.join('；').slice(0, 160)}` : ''}`
                : '未收到结构化自检结果，以 git 实况为准',
              selfCheck ? (selfCheck.passed ? 'ok' : 'warn') : 'warn',
            ),
          }),
        ];
      });
      throwIfAborted();

      // 5) change-scope gate + commit validation + amend fallback (worktree only)
      const info = await this.git.commitInfo(wt.worktree);
      const statusInfo = await this.git.status(wt.worktree);
      const hasNewCommit = Boolean(info.hash && info.hash !== baseHead);
      // A reused worktree can be re-based by the fixing session (for example after the
      // requirement's developmentBranch changes). In that case the pre-session head is no
      // longer an ancestor of HEAD; comparing against it would count hundreds of commits that
      // already belong to the target branch as if this round had authored them. Validate the
      // commits that actually sit on top of the requirement's current remote branch instead.
      let compareBase = baseHead;
      if (typeof this.git.commitsBetween === 'function') {
        try {
          const targetRef = `origin/${req.developmentBranch || project.defaultBranch || 'main'}`;
          await this.git.commitsBetween(wt.worktree, targetRef, 'HEAD');
          compareBase = targetRef;
        } catch {
          /* remote target ref unavailable: fall back to the pre-session base */
        }
      }

      // 5a) Hard gate: when the explicit changed-file list is non-empty and entirely tests /
      // docs / Trellis / doctor-log, there is no production fix to ship. Record cannot_reproduce,
      // keep the local commit untouched (no amend / reset) and never push or create an MR/PR.
      // Only enabled when git returned an explicit list; null (adapter without changedFiles)
      // or [] leaves the existing flow untouched.
      if (hasNewCommit) {
        const changedFiles = await this._readChangedFiles(wt.worktree, compareBase);
        if (changedFiles && changedFiles.length > 0 && isNonProductionOnlyChange(changedFiles)) {
          const reason = '未修改生产代码（仅测试/文档），判定为无法复现';
          await this._patchBug(bugKey, (b) => {
            b.commit = info.subject;
            b.commitHash = info.hash;
            b.phases = [
              ...(b.phases ?? []),
              makePhase({
                ...this._phaseInput(
                  '变更范围门禁 · 未修改生产代码',
                  `仅测试/文档/Trellis 变更，不推送、不创建 MR/PR；保留本地 commit ${info.hash.slice(0, 8)}`,
                  'bad',
                ),
              }),
            ];
          });
          await this._finishBugNotCompleted(runKey, req, project, bugKey, {
            reasonCode: 'cannot_reproduce',
            reason,
            evidence: { changedFiles, baseHead, head: info.hash },
            selfCheck,
            fixSummary: launched?.fixSummary ?? null,
          });
          return;
        }
      }

      if (!hasNewCommit) {
        await this._finishBugNotCompleted(runKey, req, project, bugKey, {
          reasonCode: 'other',
          reason: statusInfo.dirty
            ? '修复会话产生了未提交的改动，未通过提交校验（没有新的 commit）'
            : '修复会话未产生任何提交（未通过提交校验）',
          evidence: { head: info.hash, baseHead, dirty: statusInfo.dirty, diffStat: statusInfo.diffStat },
          selfCheck,
          fixSummary: launched?.fixSummary ?? null,
        });
        return;
      }
      const requireRequirementId = this._settings().requireRequirementId !== false;
      let finalInfo = info;
      let validation = validateCommitMessage({
        subject: info.subject,
        body: info.body,
        requirementId: requireRequirementId ? req.workItemId : undefined,
        requireRequirementId,
      });
      if (!validation.ok) {
        const normalized = normalizeCommitMessage({
          subject: info.subject,
          body: info.body,
          requirementId: req.workItemId,
          bugId,
          requireRequirementId,
        });
        try {
          await this.git.amendCommit({
            worktree: wt.worktree,
            project,
            subject: normalized.subject,
            body: normalized.body,
            ...(commitIdentity ? { identity: commitIdentity } : {}),
          });
        } catch (error) {
          await this._finishBugNotCompleted(runKey, req, project, bugKey, {
            reasonCode: 'other',
            reason: `提交信息不合规，且 amend 兜底失败：${error instanceof Error ? error.message : String(error)}`,
            evidence: { subject: info.subject, problems: validation.problems },
            selfCheck,
          });
          return;
        }
        finalInfo = await this.git.commitInfo(wt.worktree);
        validation = validateCommitMessage({
          subject: finalInfo.subject,
          body: finalInfo.body,
          requirementId: requireRequirementId ? req.workItemId : undefined,
          requireRequirementId,
        });
        if (!validation.ok) {
          await this._finishBugNotCompleted(runKey, req, project, bugKey, {
            reasonCode: 'other',
            reason: `提交信息经 amend 兜底后仍不合规：${validation.problems.join('；')}`,
            evidence: { subject: finalInfo.subject, problems: validation.problems },
            selfCheck,
          });
          return;
        }
        await this._patchBug(bugKey, (b) => {
          b.phases = [
            ...(b.phases ?? []),
            makePhase({
              ...this._phaseInput(
                'amend 兜底补齐提交信息',
                `原提交信息不合规：${validation.problems.join('；')}`,
                'warn',
              ),
            }),
          ];
        });
      }
      // 5c) every pushed commit must use the fixed company mailbox and carry [requirementId].
      // A missing requirement id on HEAD was already amended above; earlier commits are checked
      // too (we cannot rewrite a series safely, so a violation stops before push/MR).
      if (commitIdentity?.email) {
        let commits = [];
        try {
          commits =
            typeof this.git.commitsBetween === 'function'
              ? await this.git.commitsBetween(wt.worktree, compareBase, 'HEAD')
              : [];
        } catch {
          commits = [];
        }
        if (!commits.length) commits = [finalInfo];
        const series = validateCommitSeries(commits, {
          requirementId: req.workItemId,
          email: commitIdentity.email,
          requireRequirementId,
        });
        if (!series.ok) {
          await this._finishBugNotCompleted(runKey, req, project, bugKey, {
            reasonCode: 'other',
            reason: `提交者邮箱 / 需求 ID 校验未通过：${series.problems.join('；')}`,
            evidence: {
              expectedEmail: commitIdentity.email,
              commits: commits.map((c) => ({
                hash: c.hash,
                subject: c.subject,
                authorEmail: c.authorEmail,
                committerEmail: c.committerEmail,
              })),
            },
            selfCheck,
          });
          return;
        }
        await this._patchBug(bugKey, (b) => {
          b.phases = [
            ...(b.phases ?? []),
            makePhase({
              ...this._phaseInput(
                '提交身份校验通过',
                `${commitIdentity.email} · ${commits.length} 个提交${
                  requireRequirementId ? `均携带需求 ID [${req.workItemId}]` : '（未要求需求 ID 后缀）'
                }`,
                'ok',
              ),
            }),
          ];
        });
      }
      await this._patchBug(bugKey, (b) => {
        b.commit = finalInfo.subject;
        b.commitHash = finalInfo.hash;
        b.localAcceptanceReady = true;
        b.phases = [
          ...(b.phases ?? []),
          makePhase({
            ...this._phaseInput('commit 校验通过', `${finalInfo.hash.slice(0, 8)} · ${finalInfo.subject}`, 'ok'),
          }),
        ];
      });
      throwIfAborted();

      // 6) push + review (skip for unsupported platform)
      if (project.platform === 'unsupported') {
        await this._finishBugCompleted(runKey, req, project, bugKey, {
          mr: null,
          fixSummary: launched?.fixSummary ?? '',
          selfCheck,
          mergeSkipped: true,
          extraDetail: '平台不支持 → 仅保留本地 commit，不 push、不建 MR/PR、不合并验收分支',
        });
        return;
      }
      let mr = null;
      try {
        await retryAsync(
          async () => {
            throwIfAborted();
            await this.git.push({ worktree: wt.worktree, project, branch: wt.branch });
          },
          { attempts: 3, delayMs: this.config.retryDelayMs ?? 600 },
        );
        const liveAfterCommit = this._findBug(bugKey)?.bug;
        const existingMr = liveAfterCommit?.mr && liveAfterCommit.mr.url ? liveAfterCommit.mr : null;
        if (existingMr) {
          mr = existingMr;
        } else {
          mr = await retryAsync(
            async () => {
              throwIfAborted();
              return this.review.create({
                project,
                requirement: req,
                bug: {
                  ...liveAfterCommit,
                  commit: finalInfo.subject,
                  commitHash: finalInfo.hash,
                  branch: wt.branch,
                  worktree: wt.worktree,
                },
                fixSummary: launched?.fixSummary ?? '',
              });
            },
            { attempts: 3, delayMs: this.config.retryDelayMs ?? 600 },
          );
        }
      } catch (error) {
        if (isAbort(error) || signal.aborted) throw abortError();
        await this._finishBugNotCompleted(runKey, req, project, bugKey, {
          reasonCode: 'mr_push_failed',
          reason: `推送或创建 MR/PR 失败（已重试 2 次）：${error instanceof Error ? error.message : String(error)}`,
          evidence: { branch: wt.branch, commit: finalInfo.hash },
          selfCheck,
          fixSummary: launched?.fixSummary ?? null,
        });
        return;
      }
      throwIfAborted();
      await this._finishBugCompleted(runKey, req, project, bugKey, {
        mr,
        fixSummary: launched?.fixSummary ?? '',
        selfCheck,
      });
    } catch (error) {
      if (isAbort(error) || signal.aborted) {
        // The plugin is being unloaded/reloaded: the new service instance will reconcile the
        // stale run to interrupted. Do not write a late "user aborted" state from the old one.
        if (!this.shutdownRequested) {
          try {
            await this._finishBugInterrupted(runKey, req, project, bugKey);
          } catch {
            /* ignore */
          }
        }
      } else {
        try {
          const message = error instanceof Error ? error.message : String(error);
          await this._finishBugNotCompleted(runKey, req, project, bugKey, {
            reasonCode: 'other',
            reason: `修复流水线异常：${message}`,
            evidence: { error: message },
          });
        } catch {
          /* never let a cleanup failure escape into unhandled rejection */
        }
      }
    } finally {
      this.active.delete(bugKey);
      this.cancelled.delete(bugKey);
    }
  }

  async _downloadAttachments(feishu, defect, requirement, bugId) {
    const list = Array.isArray(defect?.attachments) ? defect.attachments : [];
    if (!list.length || typeof feishu.downloadAttachment !== 'function') return list;
    const destDir = path.join(this.config.dataDir, 'cache', 'defects', String(bugId));
    const out = [];
    for (const attachment of list.slice(0, 6)) {
      try {
        const saved = await feishu.downloadAttachment(attachment, {
          projectKey: requirement.projectKey,
          bugId,
          destDir,
        });
        out.push({ ...attachment, localPath: saved?.path ?? null });
      } catch {
        out.push({ ...attachment });
      }
    }
    return out;
  }

  /* ----------------------------------------------------------------- finalisers */

  async _finishBugCompleted(
    runKey,
    req,
    project,
    bugKey,
    { mr = null, fixSummary = '', selfCheck = null, mergeSkipped = false, extraDetail = null } = {},
  ) {
    const at = this._now();
    const bug = await this._patchBug(bugKey, (b) => {
      b.status = 'completed';
      b.acceptanceStatus = null;
      b.acceptanceFeedback = null;
      b.acceptanceAttachments = [];
      b.acceptedAt = null;
      b.rejectedAt = null;
      b.reasonCode = null;
      b.reason = null;
      b.evidence = null;
      b.mergeSkipped = Boolean(mergeSkipped);
      b.mr = mr ?? b.mr ?? null;
      b.fixSummary = fixSummary || b.fixSummary || '';
      b.selfCheck = selfCheck ?? b.selfCheck ?? null;
      b.elapsedLabel = null;
      b.statusDetail = extraDetail || `${b.branch ?? ''} · 待验收`.trim();
      b.phases = [
        ...(b.phases ?? []),
        makePhase({
          ...this._phaseInput(
            mr ? '修复完成 · 已创建 MR/PR' : '修复完成 · 本地提交',
            extraDetail || (mr?.url ? `${mr.label ?? 'MR/PR'}：${mr.url}` : `${b.commit ?? 'commit'} 已就绪`),
            'ok',
            at,
          ),
          ...(mr?.url ? { linkLabel: mr.label ?? 'MR/PR', linkHref: mr.url } : {}),
        }),
      ];
    });
    if (!bug) return;
    try {
      await this._writeBugLog(bug, req, project, this._runByKey(runKey), at);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this._patchBug(bugKey, (b) => {
        b.status = 'not_completed';
        b.reasonCode = 'other';
        b.reason = `医生日志写入失败：${message}`;
        b.statusDetail = '医生日志写入失败';
        b.phases = [...(b.phases ?? []), makePhase({ ...this._phaseInput('日志写入失败', message, 'bad', at) })];
      });
    }
  }

  async _finishBugNotCompleted(
    runKey,
    req,
    project,
    bugKey,
    { reasonCode = 'other', reason = '', evidence = null, fixSummary = null, selfCheck = null } = {},
  ) {
    const at = this._now();
    const code = normalizeReasonCode(reasonCode);
    const text = String(reason || labelForReasonCode(code));
    const bug = await this._patchBug(bugKey, (b) => {
      b.status = 'not_completed';
      b.acceptanceStatus = null;
      b.acceptanceFeedback = null;
      b.acceptanceAttachments = [];
      b.acceptedAt = null;
      b.rejectedAt = null;
      b.reasonCode = code;
      b.reason = text;
      b.statusDetail = text;
      b.elapsedLabel = null;
      if (fixSummary) b.fixSummary = fixSummary;
      if (selfCheck) b.selfCheck = selfCheck;
      b.evidence = evidence ?? null;
      b.phases = [
        ...(b.phases ?? []),
        makePhase({ ...this._phaseInput(`无法完成 · ${labelForReasonCode(code)}`, text, 'bad', at) }),
      ];
    });
    if (!bug) return;
    try {
      await this._writeBugLog({ ...bug, evidence }, req, project, this._runByKey(runKey), at);
    } catch {
      /* the bug record still carries the reason even when the log cannot be written */
    }
  }

  async _finishBugInterrupted(runKey, req, project, bugKey) {
    const at = this._now();
    const bug = await this._patchBug(bugKey, (b) => {
      if (b.status === 'interrupted') return;
      if (b.status === 'completed' || b.status === 'not_completed') return;
      b.status = 'interrupted';
      b.reasonCode = 'other';
      b.reason = '用户终止 · 本次 session 已取消';
      b.statusDetail = '用户终止 · 本次 session 已取消';
      b.elapsedLabel = '已终止';
      b.phases = [
        ...(b.phases ?? []),
        makePhase({ ...this._phaseInput('用户终止本次诊治', 'session 已取消 · 未产生提交', 'warn', at) }),
      ];
    });
    if (!bug) return;
    try {
      await this._writeBugLog(bug, req, project, this._runByKey(runKey), at);
    } catch {
      /* best effort */
    }
  }

  /* ------------------------------------------------------------------ abort / cleanup */

  /**
   * Stop every in-flight task owned by this service instance when the plugin unloads. Without
   * this, a reload leaves the old Runner awaiting the DSH session while a new service instance
   * reconciles the same bug; both can finish and create the same MR (云效 then answers 409).
   */
  shutdown() {
    if (this.shutdownRequested) return;
    this.shutdownRequested = true;
    for (const [bugKey, active] of this.active) {
      this.cancelled.add(bugKey);
      try {
        active.controller.abort();
      } catch {
        /* ignore */
      }
      const bug = this._findBug(bugKey)?.bug;
      const sessionId = bug?.sessionId;
      if (sessionId && this.fixSession && typeof this.fixSession.cancel === 'function') {
        try {
          void Promise.resolve(
            this.fixSession.cancel({ bugKey, sessionId, bug: bug ? structuredClone(bug) : null }),
          ).catch(() => {});
        } catch {
          /* best effort */
        }
      }
    }
  }

  async abortFix(bugKey) {
    const found = this._findBug(bugKey);
    if (!found) throw new BugDoctorError('not_found', `缺陷 ${bugKey} 不存在`);
    const bug = found.bug;
    const active = this.active.get(bugKey);
    const isFixing = ['queued', 'fixing', 'self_check'].includes(bug.status);
    if (!active && !isFixing) throw new BugDoctorError('conflict', '当前没有正在进行的修复会话，无法终止。');
    if (active) {
      this.cancelled.add(bugKey);
      try {
        active.controller.abort();
      } catch {
        /* ignore */
      }
    }
    const sessionId = bug.sessionId;
    if (sessionId && this.fixSession && typeof this.fixSession.cancel === 'function') {
      try {
        await this.fixSession.cancel({ bugKey, sessionId, bug: structuredClone(bug) });
      } catch {
        /* best effort */
      }
    }
    const at = this._now();
    const updated = await this._patchBug(bugKey, (b) => {
      if (!['queued', 'fixing', 'self_check'].includes(b.status)) return;
      b.status = 'interrupted';
      b.reasonCode = 'other';
      b.reason = '用户终止 · 本次 session 已取消';
      b.statusDetail = '用户终止 · 本次 session 已取消';
      b.elapsedLabel = '已终止';
      b.phases = [
        ...(b.phases ?? []),
        makePhase({ ...this._phaseInput('用户终止本次诊治', 'session 已取消 · 未产生提交', 'warn', at) }),
      ];
    });
    // If no pipeline task owns this bug (e.g. it was still waiting in the queue), persist the
    // interrupted log now; an active pipeline will write it from _finishBugInterrupted.
    if (!active && updated) {
      const req = this._getReq(updated.requirementId);
      const project = req ? this._getProject(req.projectId) : null;
      if (req && project) {
        try {
          await this._writeBugLog(updated, req, project, this._runByKey(updated.runKey), at);
        } catch {
          /* ignore */
        }
      }
    }
  }

  async cleanupWorktree(bugKey) {
    const found = this._findBug(bugKey);
    if (!found) throw new BugDoctorError('not_found', `缺陷 ${bugKey} 不存在`);
    const bug = found.bug;
    if (bug.acceptanceStatus !== 'accepted') {
      return { ok: false, bugKey, message: '只有验收通过的 bug 才能清理 worktree。' };
    }
    if (this.active.has(bugKey) || ['queued', 'fixing', 'self_check'].includes(bug.status)) {
      return { ok: false, bugKey, message: '缺陷正在修复中，不能清理 worktree。' };
    }
    if (!bug.worktree) {
      return { ok: false, bugKey, message: '该 bug 没有登记 worktree（可能已清理）。' };
    }
    // The local `mr.merged` flag can be stale: the plugin creates the MR/PR, the user merges it
    // outside the UI, and nothing polls that state. Refresh it right here on the cleanup attempt
    // (the UI no longer pre-disables the button on the stale flag).
    if (bug.mr && !bug.mr.merged && this.review && typeof this.review.checkMerged === 'function') {
      try {
        const req = this._getReq(bug.requirementId);
        const project = req ? this._getProject(req.projectId) : null;
        if (req && project) {
          const mergedNow = await this.review.checkMerged({ project, requirement: req, bug });
          if (mergedNow) {
            await this._patchBug(bugKey, (b) => {
              if (b.mr) b.mr = { ...b.mr, merged: true };
            });
            bug.mr = { ...(bug.mr ?? {}), merged: true };
          }
        }
      } catch {
        /* best effort */
      }
    }
    // Cleanup is an explicit, confirmed user action: an unmerged MR does not silently keep the
    // worktree forever. The confirmation dialog warns that the remote branch is removed too.
    const req = this._getReq(bug.requirementId);
    const project = req ? this._getProject(req.projectId) : null;
    if (!project) return { ok: false, bugKey, message: '项目记录不存在，无法清理。' };
    // Only this bug's own branch may be deleted. If the worktree/branch record drifted (e.g. an
    // agent switched branches), refuse before deleting anything instead of touching another branch.
    const expectedBranch = `fix/bug-${bug.bugId}`;
    if (bug.branch && bug.branch !== expectedBranch) {
      return {
        ok: false,
        bugKey,
        message: `缺陷记录的修复分支 ${bug.branch} 不是预期的 ${expectedBranch}，未清理 worktree。`,
      };
    }
    if (typeof this.git.currentBranch === 'function') {
      try {
        const current = await this.git.currentBranch(bug.worktree);
        if (current && current !== expectedBranch) {
          return {
            ok: false,
            bugKey,
            message: `worktree 当前位于分支 ${current}，与修复分支 ${expectedBranch} 不一致，未清理。`,
          };
        }
      } catch {
        /* the git layer re-checks the checkout branch before removing anything */
      }
    }
    const result = await this.git.cleanupWorktree({
      project,
      worktree: bug.worktree,
      branch: expectedBranch,
      expectedBranch,
      deleteBranches: true,
    });
    if (result.ok) {
      await this._patchBug(bugKey, (b) => {
        b.worktree = null;
        b.worktreeCleanedAt = this._nowIso();
        b.phases = [
          ...(b.phases ?? []),
          makePhase({
            ...this._phaseInput('清理 worktree', `${result.message || 'worktree 已清理。'} · MR 记录保留`, 'neutral'),
          }),
        ];
      });
      return { ok: true, bugKey, message: result.message || 'worktree 与本地/远端分支已清理。' };
    }
    if (result.localRemoved) {
      await this._patchBug(bugKey, (b) => {
        b.phases = [
          ...(b.phases ?? []),
          makePhase({
            ...this._phaseInput('清理 worktree 未完成', result.message || '分支清理失败，可重试', 'warn'),
          }),
        ];
      });
    }
    return { ok: false, bugKey, message: result.message || '清理 worktree 失败' };
  }

  /* -------------------------------------------------------------------- reconcile */

  /**
   * Startup reconciliation: running runs become terminal, in-flight bugs become `interrupted`
   * (never auto-replayed). Safe to call when there is nothing to do.
   */
  async reconcile() {
    const at = this._now();
    const nowIso = at.toISOString();
    const touched = [];
    await this.registry.mutate((state) => {
      const activeRunKeys = new Set(state.runs.filter((r) => r.status === 'running').map((r) => r.runKey));
      for (const run of state.runs) {
        if (run.status !== 'running') continue;
        const bugs = state.bugs.filter((b) => b.runKey === run.runKey);
        for (const bug of bugs) {
          if (!['queued', 'fixing', 'self_check'].includes(bug.status)) continue;
          bug.status = 'interrupted';
          bug.reasonCode = 'other';
          bug.reason = '进程重启 · 本次修复会话已中断，可在 UI 补充说明或重试';
          bug.statusDetail = bug.reason;
          bug.elapsedLabel = '已中断';
          bug.updatedAt = nowIso;
          bug.phases = [
            ...(bug.phases ?? []),
            makePhase({ ...this._phaseInput('Host 重启对账', '会话已中断，不自动重放', 'warn', at) }),
          ];
          touched.push(bug.bugId);
        }
        run.status = run.gateError
          ? 'gate_failed'
          : bugs.some((b) => b.status === 'completed')
            ? 'ready_for_acceptance'
            : 'failed';
        run.finishedAt = nowIso;
        run.durationMs = Math.max(0, at.getTime() - (Date.parse(run.startedAt) || at.getTime()));
        run.note = joinNotes(run.note, 'Host 重启后对账：未完成的修复会话已标记为中断，不自动重放');
      }
      for (const bug of state.bugs) {
        if (!['queued', 'fixing', 'self_check'].includes(bug.status)) continue;
        if (bug.runKey && activeRunKeys.has(bug.runKey)) continue;
        bug.status = 'interrupted';
        bug.reasonCode = 'other';
        bug.reason = '进程重启 · 未找到进行中的 run，已标记中断';
        bug.statusDetail = bug.reason;
        bug.updatedAt = nowIso;
        bug.phases = [
          ...(bug.phases ?? []),
          makePhase({ ...this._phaseInput('Host 重启对账', bug.reason, 'warn', at) }),
        ];
        touched.push(bug.bugId);
      }
    });
    return { interrupted: touched };
  }

  /* --------------------------------------------------------------------- notify */

  async _notifyRun(runKey) {
    if (typeof this.notify !== 'function') return;
    try {
      const state = this.registry.state;
      const run = state.runs.find((r) => r.runKey === runKey);
      if (!run) return;
      const req = state.requirements.find((r) => r.id === run.requirementId) ?? null;
      const project = state.projects.find((p) => p.id === run.projectId) ?? null;
      const bugs = state.bugs.filter((b) => b.runKey === runKey);
      const result = await this.notify({
        run: structuredClone(run),
        bugs: structuredClone(bugs),
        requirement: req ? structuredClone(req) : null,
        project: project ? structuredClone(project) : null,
      });
      if (result && result.ok === false) {
        await this._appendRunNote(runKey, `通知发送失败：${result.message ?? '未知错误'}`);
      }
    } catch (error) {
      try {
        await this._appendRunNote(runKey, `通知发送失败：${error instanceof Error ? error.message : String(error)}`);
      } catch {
        /* notification failure never changes the run result */
      }
    }
  }
}

export { hasBugInState };
