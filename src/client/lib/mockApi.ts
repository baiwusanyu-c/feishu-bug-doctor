import {
  type AcceptResult,
  type AcceptanceStatus,
  type Bug,
  type BugDoctorApi,
  BugDoctorApiError,
  type BugStatus,
  type CleanupResult,
  type CredentialKind,
  type DoctorLogResult,
  type FeedbackAttachmentMeta,
  type ListBugsFilter,
  type ListRunsResult,
  type LoadRunsQuery,
  type Project,
  type ProjectConfigPatch,
  type ProjectProbe,
  type RefreshPendingResult,
  type RemoteRequirement,
  type Requirement,
  type RunSummary,
  type RunTrigger,
  type SettingsPatch,
  type SettingsView,
  type Snapshot,
  type SnapshotFrame,
  type StartFixResult,
  type StorageMode,
  type Trigger,
  type TriggerInput,
  type UpdateRequirementInput,
  type VerifyResult,
} from '../types';
import { bugGroupOf, describeTrigger } from './format';
import { checkFeedbackFiles, kindOf, mediaTypeOf } from './feedbackAttachments';
import { normalizeSelfCheckPrompt } from './selfCheckPrompt';
import {
  createDemoSnapshot,
  DEMO_BRANCHES,
  DEMO_BUILTIN_SELF_CHECK_PROMPT,
  DEMO_NOW,
  DEMO_PROJECT_ID,
  DEMO_REQ_ID,
  DEMO_REMOTE_REQUIREMENTS,
  DEMO_RUN_KEY,
} from './fixtures';

type FrameListener = (frame: SnapshotFrame) => void;

function nowIso(): string {
  return new Date().toISOString();
}

function randomId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function parseRequirementId(raw: string): string | null {
  const trimmed = raw.trim();
  const match = /(\d{6,})/.exec(trimmed);
  return match?.[1] ?? null;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

/** Compute a next-fire instant for the tiny trigger subset the dialog can create. */
function nextFireFor(trigger: Pick<Trigger, 'mode' | 'preset' | 'expr' | 'enabled'>, from = new Date()): string | null {
  if (!trigger.enabled) return null;
  const shanghaiMs = from.getTime() + 8 * 60 * 60 * 1000;
  const local = new Date(shanghaiMs);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  const hh = local.getUTCHours();
  const mm = local.getUTCMinutes();
  const build = (dayOffset: number, hour: number, minute: number): string => {
    const utc = Date.UTC(y, m, d + dayOffset, hour - 8, minute, 0, 0);
    return new Date(utc).toISOString();
  };
  if (trigger.mode === 'preset' && trigger.preset === 'daily')
    return build(hh < 1 || (hh === 1 && mm < 0) ? 0 : 1, 1, 0);
  if (trigger.mode === 'preset' && trigger.preset === 'weekly') {
    const weekday = local.getUTCDay();
    const hours = local.getUTCHours();
    const days = [0, 2, 4, 7]; // Sunday, Tuesday, Thursday, next Sunday
    const offset = days.find((x) => x > weekday || (x === weekday && hours < 1)) ?? 7;
    return build(offset, 1, 0);
  }
  const weekly = /BYDAY=([A-Z,]+);BYHOUR=(\d+);BYMINUTE=(\d+)/i.exec(trigger.expr);
  if (weekly) {
    const names: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
    const targets = (weekly[1] ?? '')
      .split(',')
      .map((n) => names[n.toUpperCase()] ?? 1)
      .sort((a, b) => a - b);
    const nowDay = local.getUTCDay();
    const targetHour = Number(weekly[2]);
    const targetMinute = Number(weekly[3]);
    let offset = 7;
    for (const target of targets) {
      const delta = (target - nowDay + 7) % 7;
      if (delta === 0) {
        if (hh < targetHour || (hh === targetHour && mm < targetMinute)) {
          offset = 0;
          break;
        }
      } else if (delta > 0) {
        offset = Math.min(offset, delta);
      }
    }
    return build(offset, targetHour, targetMinute);
  }
  const cron = /^(\d+)\s+(\d+)\s+\*\s+\*\s+(\*|[0-6](?:,[0-6])*)$/.exec(trigger.expr.trim());
  if (cron) {
    const minute = Number(cron[1]);
    const hour = Number(cron[2]);
    const days = cron[3] ?? '*';
    if (days === '*') {
      const after = hh < hour || (hh === hour && mm < minute);
      return build(after ? 0 : 1, hour, minute);
    }
    const targets = days
      .split(',')
      .map(Number)
      .sort((a, b) => a - b);
    const nowDay = local.getUTCDay();
    let offset = 7;
    for (const target of targets) {
      const delta = (target - nowDay + 7) % 7;
      if (delta === 0) {
        if (hh < hour || (hh === hour && mm < minute)) {
          offset = 0;
          break;
        }
      } else if (delta > 0) {
        offset = Math.min(offset, delta);
      }
    }
    return build(offset, hour, minute);
  }
  // Unknown expression: schedule a safe next hour so the UI can still show a countdown.
  return new Date(from.getTime() + 60 * 60 * 1000).toISOString();
}

function normalizeBranchError(branch: string): never {
  throw new BugDoctorApiError('branch_not_found', `远端分支 origin/${branch} 不存在，请先推送该分支或换一个分支。`);
}

function mockAttachmentMeta(files?: File[]): FeedbackAttachmentMeta[] {
  if (!files || files.length === 0) return [];
  const { accepted, error } = checkFeedbackFiles([], files);
  if (error) {
    if (error.code === 'empty') throw new BugDoctorApiError('attachment_invalid', '空文件不能作为附件。');
    if (error.code === 'too_many')
      throw new BugDoctorApiError('attachment_invalid', `最多添加 ${error.limit} 个附件。`);
    if (error.code === 'too_large') {
      throw new BugDoctorApiError('attachment_invalid', `单个附件不能超过 ${error.limitMb}MB：${error.name}`);
    }
    throw new BugDoctorApiError('attachment_invalid', `附件总大小不能超过 ${error.limitMb}MB`);
  }
  const stamp = Date.now().toString(36);
  return accepted.map((file, index) => ({
    id: `mock-${stamp}-${index}`,
    name: file.name || `attachment-${index + 1}`,
    mediaType: mediaTypeOf(file),
    kind: kindOf(file),
    size: file.size,
  }));
}

/**
 * Stateful in-memory implementation of the 36-method UI contract. Used by Storybook, the
 * standalone preview used by Playwright, and component tests. It models the user-visible
 * state machine (accept / reject / rework / ignore / manual fix) without any network or disk.
 */
export class MockBugDoctorApi implements BugDoctorApi {
  private snapshot: Snapshot;
  private readonly listeners = new Set<FrameListener>();
  private pendingRefreshCalls = 0;
  private branchRefreshCalls = 0;
  private readonly builtinSelfCheckPrompt = normalizeSelfCheckPrompt(DEMO_BUILTIN_SELF_CHECK_PROMPT);

  constructor(initial?: Snapshot) {
    this.snapshot = initial ? clone(initial) : createDemoSnapshot();
  }

  /** Test/Storybook helper: read the current immutable snapshot without subscribing. */
  getCurrentSnapshot(): Snapshot {
    return clone(this.snapshot);
  }

  watchSnapshot(signal: AbortSignal, onFrame: (frame: SnapshotFrame) => void): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    this.listeners.add(onFrame);
    onFrame({ type: 'snapshot', rev: this.snapshot.rev, at: nowIso(), snapshot: clone(this.snapshot) });
    const onAbort = (): void => {
      this.listeners.delete(onFrame);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    return Promise.resolve();
  }

  private emit(at = nowIso()): void {
    this.snapshot.rev += 1;
    this.snapshot.generatedAt = at;
    const frame: SnapshotFrame = {
      type: 'snapshot',
      rev: this.snapshot.rev,
      at,
      snapshot: clone(this.snapshot),
    };
    for (const listener of [...this.listeners]) listener(frame);
  }

  private requirementById(id: string): Requirement {
    const req = this.snapshot.requirements.find((r) => r.id === id);
    if (!req) throw new BugDoctorApiError('not_found', `需求 ${id} 不存在`);
    return req;
  }

  private allBugs(): Bug[] {
    const pending = Object.values(this.snapshot.pendingPool).flat();
    return [...this.snapshot.bugs, ...pending];
  }

  private findBug(bugKey: string): { bug: Bug; pending: boolean } {
    const pendingBug = Object.values(this.snapshot.pendingPool)
      .flat()
      .find((b) => b.bugKey === bugKey);
    if (pendingBug) return { bug: pendingBug, pending: true };
    const bug = this.snapshot.bugs.find((b) => b.bugKey === bugKey);
    if (!bug) throw new BugDoctorApiError('not_found', `缺陷 ${bugKey} 不存在`);
    return { bug, pending: false };
  }

  private mutateBug(bugKey: string, mutate: (bug: Bug) => void): Bug {
    const found = this.findBug(bugKey);
    mutate(found.bug);
    found.bug.updatedAt = nowIso();
    return found.bug;
  }

  private newManualRun(reqId: string, trigger: Exclude<RunTrigger, 'auto'>): RunSummary {
    const req = this.requirementById(reqId);
    const date = new Date().toISOString().slice(0, 10);
    const prefix = `${req.workItemId}@${date}#manual-`;
    const count = this.snapshot.runs.filter((r) => r.runKey.startsWith(prefix)).length + 1;
    const runKey = `${prefix}${count}`;
    const run: RunSummary = {
      runKey,
      projectId: req.projectId,
      requirementId: req.id,
      requirementTitle: req.title,
      date,
      startedAt: nowIso(),
      finishedAt: null,
      durationMs: 0,
      trigger,
      status: 'running',
      counts: { fixed: 0, awaitingAcceptance: 0, notCompleted: 0, skipped: 0, accepted: 0, totalFetched: 1 },
      developmentBranch: req.developmentBranch,
      acceptanceBranch: null,
      mergeSkipped: [],
      gateError: null,
      logDir: `.doctor-log/${date}_id_${req.workItemId}/`,
      pulledCount: 1,
      skippedCount: 0,
    };
    this.snapshot.runs.unshift(run);
    return run;
  }

  private worktreeFor(bug: Bug): string {
    const project = this.snapshot.projects.find((p) => p.id === bug.projectId);
    return `D:\\chapanda-project\\.fbd-worktrees\\${project?.title ?? 'project'}\\wt-bug-${bug.bugId}`;
  }

  private resolveBugSelfCheckPrompt(value: string | undefined, fallback: string): string {
    if (value === undefined) return normalizeSelfCheckPrompt(fallback);
    const normalized = normalizeSelfCheckPrompt(value);
    if (!normalized) throw new BugDoctorApiError('invalid_settings', '自检提示词不能为空。');
    return normalized;
  }

  // ---------------------------------------------------------------- projects

  async probeProject(path: string): Promise<ProjectProbe> {
    const trimmed = path.trim();
    if (!trimmed) throw new BugDoctorApiError('invalid_path', '请输入项目文件夹的绝对路径。');
    if (!/^[A-Za-z]:\\/.test(trimmed) && !trimmed.startsWith('/')) {
      throw new BugDoctorApiError('invalid_path', '请输入绝对路径，例如 D:\\chapanda-project\\panda-claw-web。');
    }
    const normalized = trimmed.replace(/[\\/]+$/, '');
    const existing = this.snapshot.projects.find((p) => p.path.toLowerCase() === normalized.toLowerCase());
    const known =
      existing ?? this.snapshot.projects.find((p) => normalized.toLowerCase().includes(p.title.toLowerCase()));
    const title = known?.title ?? normalized.split(/[\\/]/).filter(Boolean).at(-1) ?? 'project';
    const looksGithub =
      normalized.toLowerCase().includes('github-project') || normalized.toLowerCase().includes('liquid-verre');
    const trellisOk = known ? known.trellisOk : !normalized.toLowerCase().includes('web-monitor');
    return {
      path: normalized,
      toplevel: normalized,
      title,
      defaultBranch: known?.defaultBranch ?? 'main',
      remoteUrl:
        known?.remoteUrl ??
        (looksGithub
          ? `https://github.com/baiwusanyu-c/${title}.git`
          : `https://codeup.aliyun.com/6489c0a1d2963c5649be4bc5/bigdata/Frontend/${title}.git`),
      remoteHost: looksGithub ? 'github.com' : 'codeup.aliyun.com',
      platform: looksGithub ? 'github' : 'yunxiao',
      orgId: looksGithub ? null : '6489c0a1d2963c5649be4bc5',
      repo: looksGithub ? `baiwusanyu-c/${title}` : `bigdata/Frontend/${title}`,
      trellisOk,
      trellisVersion: trellisOk ? (known?.trellisVersion ?? '0.6.17') : null,
      trellisWarnings: trellisOk ? [] : ['未找到 .trellis/skills/trellis-start'],
      branches: known?.branches ?? ['main'],
      warnings: trellisOk ? [] : ['项目缺少 Trellis 生成视图，调度会被门禁拦截'],
      existingProjectId: existing?.id ?? null,
    };
  }

  async addProject(path: string, title?: string): Promise<Project> {
    const probe = await this.probeProject(path);
    if (probe.existingProjectId) throw new BugDoctorApiError('duplicate', `项目「${probe.title}」已经关联。`);
    const now = nowIso();
    const project: Project = {
      id: randomId('proj'),
      title: title?.trim() || probe.title,
      path: probe.toplevel,
      defaultBranch: probe.defaultBranch,
      remoteUrl: probe.remoteUrl,
      platform: probe.platform,
      orgId: probe.orgId ?? null,
      repo: probe.repo ?? null,
      trellisOk: probe.trellisOk,
      trellisVersion: probe.trellisVersion ?? null,
      trellisWarnings: probe.trellisWarnings ?? [],
      branches: probe.branches ?? ['main'],
      branchesSyncedAt: now,
      statusMapping: { pending: '待处理', processing: '处理中', verifying: '待验证' },
      selfCheckPrompt: this.snapshot.settings.globalSelfCheckPrompt,
      selfCheckPromptIsCustom: false,
      createdAt: now,
      updatedAt: now,
    };
    this.snapshot.projects.push(project);
    this.emit();
    return clone(project);
  }

  async refreshProjectBranches(projectId: string): Promise<Project> {
    const project = this.snapshot.projects.find((p) => p.id === projectId);
    if (!project) throw new BugDoctorApiError('not_found', '项目不存在。');
    this.branchRefreshCalls += 1;
    // The demo remote has moved on since the fixture snapshot was cached: dev-v2.8 was created
    // later, exactly like a branch pushed to origin after the project was linked.
    if (project.id === DEMO_PROJECT_ID) {
      project.branches = Array.from(new Set([...(project.branches ?? [project.defaultBranch]), 'dev-v2.8']));
    }
    const now = nowIso();
    project.branchesSyncedAt = now;
    project.updatedAt = now;
    this.emit();
    return clone(project);
  }

  async removeProject(id: string): Promise<void> {
    const exists = this.snapshot.projects.some((p) => p.id === id);
    if (!exists) throw new BugDoctorApiError('not_found', '项目不存在或已移出。');
    const reqIds = new Set(this.snapshot.requirements.filter((r) => r.projectId === id).map((r) => r.id));
    this.snapshot.projects = this.snapshot.projects.filter((p) => p.id !== id);
    this.snapshot.requirements = this.snapshot.requirements.filter((r) => r.projectId !== id);
    this.snapshot.triggers = this.snapshot.triggers.filter((t) => !reqIds.has(t.reqId));
    this.snapshot.runs = this.snapshot.runs.filter((r) => r.projectId !== id);
    this.snapshot.bugs = this.snapshot.bugs.filter((b) => b.projectId !== id);
    for (const reqId of reqIds) delete this.snapshot.pendingPool[reqId];
    this.emit();
  }

  async updateProjectConfig(id: string, patch: ProjectConfigPatch): Promise<Project> {
    const project = this.snapshot.projects.find((p) => p.id === id);
    if (!project) throw new BugDoctorApiError('not_found', '项目不存在。');
    if (patch.statusMapping) {
      project.statusMapping = { ...project.statusMapping, ...patch.statusMapping };
    }
    if (patch.selfCheckPrompt !== undefined) {
      if (patch.selfCheckPrompt === null) {
        project.selfCheckPromptIsCustom = false;
        project.selfCheckPrompt = this.snapshot.settings.globalSelfCheckPrompt;
      } else {
        const normalized = normalizeSelfCheckPrompt(patch.selfCheckPrompt);
        if (!normalized) throw new BugDoctorApiError('invalid_settings', '自检提示词不能为空。');
        project.selfCheckPrompt = normalized;
        project.selfCheckPromptIsCustom = true;
      }
    }
    project.updatedAt = nowIso();
    this.emit();
    return clone(project);
  }

  // ------------------------------------------------------------ requirements

  async listRequirements(projectId: string): Promise<Requirement[]> {
    return clone(this.snapshot.requirements.filter((r) => r.projectId === projectId));
  }

  async importRequirement(projectId: string, input: { url?: string; workItemId?: string }): Promise<Requirement> {
    const project = this.snapshot.projects.find((p) => p.id === projectId);
    if (!project) throw new BugDoctorApiError('not_found', '项目不存在。');
    const workItemId = parseRequirementId(input.workItemId ?? input.url ?? '');
    if (!workItemId)
      throw new BugDoctorApiError('invalid_requirement', '没有识别到需求 ID，请粘贴飞书需求链接或输入数字 ID。');
    if (this.snapshot.requirements.some((r) => r.workItemId === workItemId)) {
      throw new BugDoctorApiError('duplicate', `需求 #${workItemId} 已经关联到本项目。`);
    }
    const known = DEMO_REMOTE_REQUIREMENTS.find((r) => r.workItemId === workItemId);
    const now = nowIso();
    const requirement: Requirement = {
      id: `req-${workItemId}`,
      projectId,
      projectKey: known?.projectKey ?? 'chapanda',
      workItemId,
      title: known?.title ?? `飞书需求 ${workItemId}`,
      url: known?.url ?? `https://project.feishu.cn/chapanda/story/detail/${workItemId}`,
      status: known?.status ?? '待处理',
      developmentBranch: project.defaultBranch,
      linkedWorkItemCount: 0,
      pendingDefectCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.snapshot.requirements.push(requirement);
    this.snapshot.pendingSyncedAt[requirement.id] = now;
    this.snapshot.pendingPool[requirement.id] = [];
    this.emit();
    return clone(requirement);
  }

  async loadMyRequirements(projectId: string): Promise<RemoteRequirement[]> {
    const existing = new Set(
      this.snapshot.requirements.filter((r) => r.projectId === projectId).map((r) => r.workItemId),
    );
    return clone(
      DEMO_REMOTE_REQUIREMENTS.filter((r) => r.projectKey === 'chapanda').map((r) => ({
        ...r,
        alreadyImported: existing.has(r.workItemId),
      })),
    );
  }

  async removeRequirement(id: string): Promise<void> {
    if (!this.snapshot.requirements.some((r) => r.id === id)) throw new BugDoctorApiError('not_found', '需求不存在。');
    this.snapshot.requirements = this.snapshot.requirements.filter((r) => r.id !== id);
    this.snapshot.triggers = this.snapshot.triggers.filter((t) => t.reqId !== id);
    delete this.snapshot.pendingPool[id];
    this.emit();
  }

  async updateRequirement(id: string, input: UpdateRequirementInput): Promise<Requirement> {
    const req = this.requirementById(id);
    const branch = input.developmentBranch.trim();
    if (!branch) throw new BugDoctorApiError('invalid_branch', '开发主分支不能为空。');
    const project = this.snapshot.projects.find((p) => p.id === req.projectId);
    if (project && project.branches && project.branches.length > 0 && !project.branches.includes(branch)) {
      normalizeBranchError(branch);
    }
    req.developmentBranch = branch;
    req.updatedAt = nowIso();
    // Future/queued worktrees for this requirement inherit the new branch.
    for (const bug of this.snapshot.bugs) {
      if (bug.requirementId === id && bug.status === 'queued') bug.developmentBranch = branch;
    }
    this.emit();
    return clone(req);
  }

  // ---------------------------------------------------------------- triggers

  async upsertTrigger(reqId: string, input: TriggerInput & { id?: string }): Promise<Trigger> {
    this.requirementById(reqId);
    const existing = input.id ? this.snapshot.triggers.find((t) => t.id === input.id) : undefined;
    if (input.id && !existing) throw new BugDoctorApiError('not_found', '触发规则不存在。');
    const enabled = input.enabled ?? existing?.enabled ?? true;
    const mode = input.mode;
    const preset = input.preset ?? null;
    const expr = input.expr.trim();
    if (!expr) throw new BugDoctorApiError('invalid_trigger', '请填写 cron 或 RRULE 表达式。');
    if (mode === 'cron' && expr.split(/\s+/).length !== 5) {
      throw new BugDoctorApiError('invalid_trigger', 'cron 表达式需要 5 段，例如 0 1 * * *。');
    }
    if (mode === 'rrule' && !/^FREQ=/.test(expr.toUpperCase())) {
      throw new BugDoctorApiError('invalid_trigger', 'RRULE 需要以 FREQ= 开头，例如 FREQ=DAILY;BYHOUR=1;BYMINUTE=0。');
    }
    const description = describeTrigger({ id: '', reqId, mode, preset, expr, timezone: input.timezone, enabled });
    const nextTrigger: Trigger = {
      id: existing?.id ?? randomId('trg'),
      reqId,
      mode,
      preset,
      expr,
      timezone: input.timezone || 'Asia/Shanghai',
      enabled,
      nextFire: nextFireFor({ mode, preset, expr, enabled }),
      lastRunAt: existing?.lastRunAt ?? null,
      label: input.label ?? description.title,
      description: input.description ?? description.subtitle,
    };
    if (existing) {
      const index = this.snapshot.triggers.findIndex((t) => t.id === existing.id);
      this.snapshot.triggers[index] = nextTrigger;
    } else {
      this.snapshot.triggers.push(nextTrigger);
    }
    this.emit();
    return clone(nextTrigger);
  }

  async deleteTrigger(id: string): Promise<void> {
    if (!this.snapshot.triggers.some((t) => t.id === id)) throw new BugDoctorApiError('not_found', '触发规则不存在。');
    this.snapshot.triggers = this.snapshot.triggers.filter((t) => t.id !== id);
    this.emit();
  }

  async toggleTrigger(id: string, on: boolean): Promise<Trigger> {
    const trigger = this.snapshot.triggers.find((t) => t.id === id);
    if (!trigger) throw new BugDoctorApiError('not_found', '触发规则不存在。');
    trigger.enabled = on;
    trigger.nextFire = on ? nextFireFor({ ...trigger, enabled: true }) : null;
    this.emit();
    return clone(trigger);
  }

  // ------------------------------------------------------------ pending pool

  async refreshPending(reqId: string): Promise<RefreshPendingResult> {
    this.requirementById(reqId);
    this.pendingRefreshCalls += 1;
    const syncedAt = nowIso();
    this.snapshot.now = syncedAt;
    this.snapshot.pendingSyncedAt[reqId] = syncedAt;
    const existing = this.snapshot.pendingPool[reqId] ?? [];
    // A refresh never creates a run and never resurrects a bug that already entered a run/log.
    this.snapshot.pendingPool[reqId] = existing.filter((b) => !b.ignored && !b.runKey && b.status === 'discovered');
    this.emit(syncedAt);
    return { reqId, pending: clone(this.snapshot.pendingPool[reqId] ?? []), syncedAt, skipped: 0 };
  }

  // -------------------------------------------------------------------- runs

  async listRuns(query: LoadRunsQuery = {}): Promise<ListRunsResult> {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.max(1, Math.min(50, query.pageSize ?? 20));
    const filtered = this.snapshot.runs
      .filter(
        (run) =>
          (!query.projectId || run.projectId === query.projectId) &&
          (!query.reqId || run.requirementId === query.reqId),
      )
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    const start = (page - 1) * pageSize;
    return { items: clone(filtered.slice(start, start + pageSize)), total: filtered.length, page, pageSize };
  }

  async getRun(runKey: string): Promise<RunSummary> {
    const run = this.snapshot.runs.find((r) => r.runKey === runKey);
    if (!run) throw new BugDoctorApiError('not_found', '运行记录不存在。');
    return clone(run);
  }

  async listBugs(filter: ListBugsFilter = {}): Promise<Bug[]> {
    const needle = filter.text?.trim().toLowerCase() ?? '';
    return clone(
      this.allBugs().filter((bug) => {
        if (filter.runKey && bug.runKey !== filter.runKey) return false;
        if (filter.status && bug.status !== filter.status) return false;
        if (filter.acceptance !== undefined && bug.acceptanceStatus !== filter.acceptance) return false;
        if (needle && !bug.title.toLowerCase().includes(needle) && !bug.bugId.includes(needle)) return false;
        return true;
      }),
    );
  }

  async getBug(bugKey: string): Promise<Bug> {
    return clone(this.findBug(bugKey).bug);
  }

  // ------------------------------------------------------------------- fixes

  async startManualFix(bugKey: string, note?: string, selfCheckPrompt?: string): Promise<StartFixResult> {
    const found = this.findBug(bugKey);
    const bug = found.bug;
    if (bugGroupOf(bug) === 'fixing') {
      return { runKey: bug.runKey ?? null, bugKey, status: bug.status, reusedRunKey: bug.runKey ?? null };
    }
    if (
      !found.pending &&
      bug.status !== 'not_completed' &&
      bug.status !== 'interrupted' &&
      bug.status !== 'completed'
    ) {
      throw new BugDoctorApiError('conflict', '该缺陷当前不在可诊治状态。');
    }
    const req = this.requirementById(bug.requirementId);
    const project = this.snapshot.projects.find((p) => p.id === bug.projectId);
    bug.selfCheckPrompt = this.resolveBugSelfCheckPrompt(
      selfCheckPrompt,
      project?.selfCheckPrompt ?? this.snapshot.settings.globalSelfCheckPrompt,
    );
    const run = this.newManualRun(
      req.id,
      bug.status === 'not_completed' || bug.status === 'interrupted' ? 'manual' : 'manual',
    );
    if (found.pending) {
      this.snapshot.pendingPool[req.id] = (this.snapshot.pendingPool[req.id] ?? []).filter((b) => b.bugKey !== bugKey);
      this.snapshot.bugs.push(bug);
    }
    bug.runKey = run.runKey;
    bug.status = 'fixing';
    bug.acceptanceStatus = null;
    bug.startedAt = nowIso();
    bug.elapsedLabel = '刚刚开始';
    bug.developmentBranch = req.developmentBranch;
    bug.branch = bug.branch ?? `fix/bug-${bug.bugId}`;
    bug.worktree = bug.worktree ?? this.worktreeFor(bug);
    bug.statusDetail = `${bug.branch} · 刚启动 · 正在复用 worktree`;
    bug.phases = [
      ...bug.phases,
      {
        id: `${bug.bugId}-manual-${this.pendingRefreshCalls}-${bug.phases.length}`,
        timeLabel: new Intl.DateTimeFormat('zh-CN', {
          timeZone: 'Asia/Shanghai',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date()),
        title: '立即诊治 · 单 bug 手动触发',
        detail: note ? `补充说明：${note}` : '已创建单 bug 手动轮次 · 正在准备 worktree 与修复会话',
        tone: 'now',
      },
    ];
    if (note?.trim()) bug.supplementNote = note.trim();
    this.emit();
    return { runKey: run.runKey, bugKey, status: bug.status };
  }

  async abortFix(bugKey: string): Promise<void> {
    this.mutateBug(bugKey, (bug) => {
      bug.status = 'interrupted';
      bug.acceptanceStatus = null;
      bug.reasonCode = 'other';
      bug.reason = '用户终止 · 本次 session 已取消';
      bug.statusDetail = '用户终止 · 本次 session 已取消';
      bug.elapsedLabel = '已终止';
      bug.phases.push({
        id: `${bug.bugId}-abort-${bug.phases.length}`,
        timeLabel: '现在',
        title: '用户终止本次诊治',
        detail: 'session 已取消 · 未产生提交',
        tone: 'warn',
      });
    });
    this.emit();
  }

  async cleanupWorktree(bugKey: string): Promise<CleanupResult> {
    const bug = this.findBug(bugKey).bug;
    if (bug.acceptanceStatus !== 'accepted') {
      return { ok: false, bugKey, message: '只有验收通过的 bug 才能清理 worktree。' };
    }
    if (!bug.worktree) {
      return { ok: false, bugKey, message: '该 bug 没有登记 worktree（可能已清理）。' };
    }
    bug.worktree = null;
    bug.phases.push({
      id: `${bug.bugId}-cleanup-${bug.phases.length}`,
      timeLabel: '现在',
      title: '清理 worktree',
      detail: '已删除本地 worktree、本地与远端分支（MR 记录保留）。',
      tone: 'neutral',
    });
    bug.updatedAt = nowIso();
    this.emit();
    return { ok: true, bugKey, message: 'worktree 已清理，本地与远端分支已删除。' };
  }

  // -------------------------------------------------------------- acceptance

  async accept(bugKey: string): Promise<AcceptResult> {
    const bug = this.findBug(bugKey).bug;
    if (bug.acceptanceStatus === 'rejected') {
      throw new BugDoctorApiError('conflict', '该缺陷已进入返工，请等待返工完成后再验收。');
    }
    if (bug.status !== 'completed' && bug.status !== 'not_completed') {
      throw new BugDoctorApiError('conflict', '只有待验收的缺陷可以提交验收通过。');
    }
    const wasAccepted = bug.acceptanceStatus === 'accepted';
    const wasAwaiting = bug.status === 'completed' && !wasAccepted;
    const now = nowIso();
    bug.acceptanceStatus = 'accepted';
    bug.acceptedAt = now;
    bug.rejectedAt = null;
    bug.acceptanceFeedback = null;
    bug.status = 'completed';
    bug.updatedAt = now;
    const wasFailed = Boolean(bug.feishuState?.failed);
    const project = this.snapshot.projects.find((p) => p.id === bug.projectId);
    const from = project?.statusMapping.pending ?? '待处理';
    const to = project?.statusMapping.verifying ?? '待验证';
    // The mock cannot reach Feishu; the second attempt models the retry path and succeeds.
    bug.feishuState = {
      from,
      to,
      transitionedAt: now,
      failed: false,
      message: wasFailed ? '重试流转成功 · 已进入待验证' : null,
      attempts: (bug.feishuState?.attempts ?? 0) + 1,
    };
    if (wasAwaiting && !wasFailed) bug.feishuState.failed = false;
    bug.phases.push({
      id: `${bug.bugId}-accept-${bug.phases.length}`,
      timeLabel: '现在',
      title: wasFailed ? '重试流转 · 验收通过' : '验收通过',
      detail: wasFailed
        ? `写回 accepted · 重试飞书流转 ${from} → ${to} 成功`
        : `写回 accepted · 飞书 ${from} → 处理中 → ${to}`,
      tone: 'ok',
    });
    if (wasAwaiting) {
      const run = this.snapshot.runs.find((r) => r.runKey === bug.runKey);
      if (run) {
        run.counts.awaitingAcceptance = Math.max(0, run.counts.awaitingAcceptance - 1);
        run.counts.accepted += 1;
      }
    }
    this.emit();
    return {
      bug: clone(bug),
      transition: { ok: true, message: `已流转至 ${to}`, from, to },
    };
  }

  async reject(bugKey: string, feedback: string, selfCheckPrompt?: string, files?: File[]): Promise<Bug> {
    const trimmed = feedback.trim();
    const attachments = mockAttachmentMeta(files);
    if (!trimmed && attachments.length === 0) {
      throw new BugDoctorApiError('invalid_feedback', '验收不通过时必须填写验收反馈或上传附件。');
    }
    const bug = this.findBug(bugKey).bug;
    if (bug.acceptanceStatus === 'accepted') throw new BugDoctorApiError('conflict', '已通过的验收不能改为不通过。');
    const project = this.snapshot.projects.find((p) => p.id === bug.projectId);
    const previousPrompt = normalizeSelfCheckPrompt(bug.selfCheckPrompt);
    const selectedPrompt = this.resolveBugSelfCheckPrompt(
      selfCheckPrompt,
      previousPrompt || (project?.selfCheckPrompt ?? this.snapshot.settings.globalSelfCheckPrompt),
    );
    bug.selfCheckPrompt = selectedPrompt;
    const wasAwaiting = bug.status === 'completed' && bug.acceptanceStatus === null;
    bug.acceptanceStatus = 'rejected';
    bug.acceptanceFeedback = trimmed;
    bug.acceptanceAttachments = attachments;
    bug.rejectedAt = nowIso();
    bug.reworkCount += 1;
    bug.status = 'fixing';
    bug.acceptanceBranch = bug.acceptanceBranch ?? null;
    bug.phases.push({
      id: `${bug.bugId}-reject-${bug.phases.length}`,
      timeLabel: '现在',
      title: '验收不通过',
      detail: `${trimmed ? `「${trimmed}」` : '仅附件'}${attachments.length ? ` · 附件 ${attachments.length} 个` : ''} · 返工 ×${bug.reworkCount} · 立即复用当前 worktree 返工`,
      tone: 'bad',
    });
    if (wasAwaiting) {
      const run = this.snapshot.runs.find((r) => r.runKey === bug.runKey);
      if (run) run.counts.awaitingAcceptance = Math.max(0, run.counts.awaitingAcceptance - 1);
    }
    // Immediately start a manual rework run so the bug is visibly 返工中.
    const run = this.newManualRun(bug.requirementId, 'rework');
    bug.runKey = run.runKey;
    bug.acceptanceBranch = null;
    bug.branchMergedIntoAcceptance = false;
    bug.elapsedLabel = '返工中 · 刚启动';
    bug.updatedAt = nowIso();
    this.emit();
    return clone(bug);
  }

  async addSupplement(bugKey: string, note: string, selfCheckPrompt?: string, files?: File[]): Promise<Bug> {
    const trimmed = note.trim();
    const attachments = mockAttachmentMeta(files);
    if (!trimmed && attachments.length === 0) {
      throw new BugDoctorApiError('invalid_note', '补充说明或附件至少填写一项。');
    }
    const bug = this.findBug(bugKey).bug;
    if (bug.status !== 'not_completed' && bug.status !== 'interrupted') {
      throw new BugDoctorApiError('conflict', '只有无法修复或已中断的缺陷可以补充说明后重试。');
    }
    const project = this.snapshot.projects.find((p) => p.id === bug.projectId);
    const previousPrompt = normalizeSelfCheckPrompt(bug.selfCheckPrompt);
    const fallbackPrompt = previousPrompt || (project?.selfCheckPrompt ?? this.snapshot.settings.globalSelfCheckPrompt);
    bug.selfCheckPrompt = this.resolveBugSelfCheckPrompt(selfCheckPrompt, fallbackPrompt);
    bug.supplementNote = trimmed;
    bug.supplementAttachments = attachments;
    bug.reworkCount += 1;
    bug.status = 'fixing';
    bug.reasonCode = null;
    bug.acceptanceStatus = null;
    bug.elapsedLabel = '返工中 · 刚启动';
    bug.phases.push({
      id: `${bug.bugId}-supplement-${bug.phases.length}`,
      timeLabel: '现在',
      title: '补充说明后重试',
      detail: `${trimmed ? `补充说明：${trimmed}` : '仅附件'}${attachments.length ? ` · 附件 ${attachments.length} 个` : ''} · 复用原 worktree 与分支`,
      tone: 'ok',
    });
    const run = this.newManualRun(bug.requirementId, 'manual');
    bug.runKey = run.runKey;
    bug.updatedAt = nowIso();
    this.emit();
    return clone(bug);
  }

  async setIgnore(bugKey: string, on: boolean): Promise<Bug> {
    const found = this.findBug(bugKey);
    const bug = found.bug;
    if (on) {
      if (bug.acceptanceStatus === 'accepted') throw new BugDoctorApiError('conflict', '验收已通过的缺陷无需忽略。');
      bug.ignored = true;
      bug.ignoredAtFeishuState = bug.feishuState?.from ?? '待处理';
      bug.phases.push({
        id: `${bug.bugId}-ignore-${bug.phases.length}`,
        timeLabel: '现在',
        title: '已忽略',
        detail: `忽略时状态：${bug.ignoredAtFeishuState} · 飞书状态变化后自动解除`,
        tone: 'warn',
      });
      if (found.pending) {
        const reqId = bug.requirementId;
        this.snapshot.pendingPool[reqId] = (this.snapshot.pendingPool[reqId] ?? []).filter((b) => b.bugKey !== bugKey);
        if (!this.snapshot.bugs.some((b) => b.bugKey === bugKey)) this.snapshot.bugs.push(bug);
      }
    } else {
      bug.ignored = false;
      bug.ignoredAtFeishuState = null;
      bug.phases.push({
        id: `${bug.bugId}-unignore-${bug.phases.length}`,
        timeLabel: '现在',
        title: '取消忽略',
        detail: '用户显式取消忽略 · 重新纳入诊治范围',
        tone: 'ok',
      });
      if (bug.status === 'discovered') {
        this.snapshot.bugs = this.snapshot.bugs.filter((b) => b.bugKey !== bugKey);
        const pool = this.snapshot.pendingPool[bug.requirementId] ?? [];
        if (!pool.some((b) => b.bugKey === bugKey)) pool.push(bug);
        this.snapshot.pendingPool[bug.requirementId] = pool;
      }
    }
    bug.updatedAt = nowIso();
    this.emit();
    return clone(bug);
  }

  // ------------------------------------------------------- settings & secrets

  async getSettings(): Promise<SettingsView> {
    return clone(this.snapshot.settings);
  }

  async setSettings(patch: SettingsPatch): Promise<SettingsView> {
    const settings = this.snapshot.settings;
    if (patch.concurrency !== undefined) {
      if (!Number.isInteger(patch.concurrency) || patch.concurrency < 1 || patch.concurrency > 20) {
        throw new BugDoctorApiError('invalid_settings', '夜间并发上限需要是 1–20 的整数。');
      }
      settings.concurrency = patch.concurrency;
    }
    if (patch.selfCheckMaxRounds !== undefined) {
      if (
        !Number.isInteger(patch.selfCheckMaxRounds) ||
        patch.selfCheckMaxRounds < 1 ||
        patch.selfCheckMaxRounds > 10
      ) {
        throw new BugDoctorApiError('invalid_settings', '自检最大轮次需要是 1–10 的整数。');
      }
      settings.selfCheckMaxRounds = patch.selfCheckMaxRounds;
    }
    if (patch.doctorLogDir !== undefined) {
      const dir = patch.doctorLogDir.trim();
      if (!dir || dir.includes('..') || /[\\/:*?"<>|]/.test(dir)) {
        throw new BugDoctorApiError('invalid_settings', '.doctor-log 目录名不能包含路径分隔符或 ..。');
      }
      settings.doctorLogDir = dir;
    }
    if (patch.notifyCard !== undefined) settings.notifyCard = patch.notifyCard;
    if (patch.requireRequirementId !== undefined) {
      if (typeof patch.requireRequirementId !== 'boolean') {
        throw new BugDoctorApiError('invalid_settings', '「提交标题附带需求 ID」开关需要布尔值。');
      }
      settings.requireRequirementId = patch.requireRequirementId;
    }
    if (patch.globalSelfCheckPrompt !== undefined) {
      if (patch.globalSelfCheckPrompt === null) {
        settings.globalSelfCheckPrompt = this.builtinSelfCheckPrompt;
        settings.globalSelfCheckPromptIsCustom = false;
      } else if (typeof patch.globalSelfCheckPrompt !== 'string') {
        throw new BugDoctorApiError('invalid_settings', '全局自检提示词必须是文本或 null。');
      } else {
        const normalized = normalizeSelfCheckPrompt(patch.globalSelfCheckPrompt);
        if (!normalized) throw new BugDoctorApiError('invalid_settings', '全局自检提示词不能为空。');
        const isDefault = normalized === this.builtinSelfCheckPrompt;
        settings.globalSelfCheckPrompt = isDefault ? this.builtinSelfCheckPrompt : normalized;
        settings.globalSelfCheckPromptIsCustom = !isDefault;
      }
      for (const project of this.snapshot.projects) {
        if (!project.selfCheckPromptIsCustom) {
          project.selfCheckPrompt = settings.globalSelfCheckPrompt;
        }
      }
    }
    settings.savedAt = nowIso();
    this.emit();
    return clone(settings);
  }

  async saveCredential(
    kind: CredentialKind,
    value: string,
    storageMode: StorageMode,
    filePath?: string,
  ): Promise<SettingsView> {
    if (storageMode === 'file' && (!filePath || !/^[A-Za-z]:\\|^\//.test(filePath.trim()))) {
      throw new BugDoctorApiError('invalid_settings', '自定义保存位置需要填写绝对路径的 JSON 文件。');
    }
    const cred = this.snapshot.settings.credentials[kind];
    const trimmed = value.trim();
    if (!trimmed && !cred.configured) {
      throw new BugDoctorApiError('invalid_credential', '凭证不能为空。');
    }
    if (trimmed) {
      cred.configured = true;
      cred.tail = trimmed.slice(-4);
      cred.verifyStatus = 'unverified';
      cred.verifyMessage = null;
      cred.verifiedAt = null;
      cred.spacesCount = null;
    }
    cred.storageMode = storageMode;
    cred.filePath = storageMode === 'file' ? (filePath ?? null) : null;
    this.snapshot.settings.savedAt = nowIso();
    this.emit();
    return clone(this.snapshot.settings);
  }

  async clearCredential(kind: CredentialKind): Promise<SettingsView> {
    const cred = this.snapshot.settings.credentials[kind];
    cred.configured = false;
    cred.tail = null;
    cred.verifiedAt = null;
    cred.verifyStatus = 'unknown';
    cred.verifyMessage = null;
    cred.spacesCount = null;
    this.emit();
    return clone(this.snapshot.settings);
  }

  async importFeishuTokenFromGlobal(): Promise<VerifyResult> {
    const cred = this.snapshot.settings.credentials.feishuMcpToken;
    cred.configured = true;
    cred.tail = 'ab12';
    cred.storageMode = 'dsh';
    cred.verifyStatus = 'unverified';
    cred.verifyMessage = null;
    this.emit();
    return {
      ok: true,
      message: '已从全局 MCP 配置导入 Token，不会写进插件配置。',
      at: nowIso(),
    };
  }

  async verifyFeishu(): Promise<VerifyResult> {
    const cred = this.snapshot.settings.credentials.feishuMcpToken;
    if (!cred.configured) {
      return { ok: false, code: 'not_configured', message: '尚未配置飞书项目 MCP Token，请先粘贴或从全局 MCP 导入。' };
    }
    const at = nowIso();
    cred.verifyStatus = 'connected';
    cred.verifiedAt = at;
    cred.spacesCount = 3;
    cred.verifyMessage = '可见 3 个空间 · 待处理、处理中、待验证 状态名可用';
    this.snapshot.settings.savedAt = at;
    this.emit();
    return {
      ok: true,
      message: '连接成功：可见 3 个空间，状态名「待处理 → 处理中 → 待验证」可用。',
      at,
      spaces: [
        { id: 'chapanda', name: 'chapanda 项目空间' },
        { id: 'liquid-verre', name: 'liquid-verre' },
        { id: 'common', name: '公共空间' },
      ],
      statuses: ['待处理', '处理中', '待验证'],
    };
  }

  async verifyCodeup(projectId?: string): Promise<VerifyResult> {
    const cred = this.snapshot.settings.credentials.codeupPat;
    if (!cred.configured) return { ok: false, code: 'not_configured', message: '尚未配置云效个人访问令牌（PAT）。' };
    const at = nowIso();
    cred.verifyStatus = 'connected';
    cred.verifiedAt = at;
    cred.verifyMessage = '组织 6489c0a1d2963c5649be4bc5 可达 · 仓库与合并请求 API 可用';
    const project = this.snapshot.projects.find((p) => p.id === projectId);
    cred.verifyMessage = project ? `仓库 ${project.title} 可达 · 合并请求 API 可用` : cred.verifyMessage;
    this.emit();
    return { ok: true, message: cred.verifyMessage, at };
  }

  async verifyGithub(projectId?: string): Promise<VerifyResult> {
    const cred = this.snapshot.settings.credentials.githubPat;
    if (!cred.configured) return { ok: false, code: 'not_configured', message: '尚未配置 GitHub PAT。' };
    const at = nowIso();
    cred.verifyStatus = 'connected';
    cred.verifiedAt = at;
    const project = this.snapshot.projects.find((p) => p.id === projectId);
    cred.verifyMessage = project ? `已认证 baiwusanyu-c · ${project.title} 可达` : '已认证 baiwusanyu-c · 仓库可达';
    this.emit();
    return { ok: true, message: cred.verifyMessage, at };
  }

  async sendTestNotify(): Promise<VerifyResult> {
    const webhook = this.snapshot.settings.credentials.feishuBotWebhook;
    if (!webhook.configured) return { ok: false, code: 'not_configured', message: '尚未配置飞书机器人 Webhook。' };
    const at = nowIso();
    webhook.verifiedAt = at;
    webhook.verifyStatus = 'connected';
    const kind = this.snapshot.settings.notifyCard ? '消息卡片' : '纯文本';
    webhook.verifyMessage = `已发送测试消息（${kind}） · 请到飞书群查看`;
    this.emit();
    return { ok: true, message: `已发送测试消息（${kind}）到飞书群（仅发给配置的机器人，不会影响诊治结果）。`, at };
  }

  // --------------------------------------------------------------- log viewer

  async readDoctorLog(projectId: string, relPath: string): Promise<DoctorLogResult> {
    const normalized = relPath.replace(/\\/g, '/');
    const run = this.snapshot.runs
      .filter((r) => r.projectId === projectId)
      .find((r) => normalized.startsWith(r.logDir.replace(/\\/g, '/')));
    if (normalized.endsWith('.json')) {
      const bugId = /bug_id_(\d+)/.exec(normalized)?.[1];
      const bug = bugId ? this.allBugs().find((b) => b.bugId === bugId) : undefined;
      const doc = {
        schemaVersion: 1,
        bug_id: bug?.bugId ?? bugId ?? 'unknown',
        defect_url: bug?.url ?? '',
        requirement_id: run?.requirementId.replace('req-', '') ?? DEMO_REQ_ID.replace('req-', ''),
        project: this.snapshot.projects.find((p) => p.id === projectId)?.path ?? '',
        development_branch: bug?.developmentBranch ?? run?.developmentBranch ?? 'feature/data-panel-2',
        worktree: bug?.worktree ?? '',
        branch: bug?.branch ?? '',
        acceptance_branch: bug?.acceptanceBranch ?? run?.acceptanceBranch ?? '',
        commit: bug?.commit ?? '',
        mr: bug?.mr ? { platform: bug.mr.platform, url: bug.mr.url } : null,
        self_check: bug?.selfCheck ?? null,
        session_id: bug?.sessionId ?? null,
        acceptance_status: bug?.acceptanceStatus ?? null,
        acceptance_feedback: bug?.acceptanceFeedback ?? null,
        rework_count: bug?.reworkCount ?? 0,
        ignored: bug?.ignored ?? false,
        feishu_state: bug?.feishuState ?? null,
        fix_summary: bug?.fixSummary ?? null,
        status: bug?.status ?? 'completed',
        reason_code: bug?.reasonCode ?? null,
        reason: bug?.reason ?? null,
        finished_at: bug?.updatedAt ?? new Date().toISOString(),
      };
      return { path: relPath, content: JSON.stringify(doc, null, 2), format: 'json' };
    }
    const entries = (run ? this.snapshot.bugs.filter((b) => b.runKey === run.runKey) : []).slice(0, 20).map((bug) => ({
      name: `bug_id_${bug.bugId}.json`,
      path: `${run?.logDir ?? normalized}${bug.status === 'not_completed' ? 'not-completed' : 'completed'}/bug_id_${bug.bugId}.json`,
      kind: 'file' as const,
    }));
    const summary = {
      schemaVersion: 1,
      directory: relPath,
      run_key: run?.runKey ?? null,
      note: run?.note ?? null,
      entries,
      hint: '只读视图 · 验收状态以这里的事实源为准',
    };
    return {
      path: relPath,
      content: JSON.stringify(summary, null, 2),
      format: 'json',
      isDirectory: true,
      entries,
    };
  }

  /** Storybook helper: expose whether refreshPending has been called since mount. */
  get pendingRefreshCount(): number {
    return this.pendingRefreshCalls;
  }

  /** Test helper: how many times the branch list was refreshed since mount. */
  get branchRefreshCount(): number {
    return this.branchRefreshCalls;
  }

  /** Test helper: a stable bug for assertions. */
  findDemoBug(bugId: string): Bug | undefined {
    return this.allBugs().find((b) => b.bugId === bugId);
  }
}

/** Make the type checker verify that the mock and every story/test use the complete contract. */
export const MOCK_API_IMPLEMENTS_CONTRACT: BugDoctorApi = new MockBugDoctorApi();

export { DEMO_BRANCHES, DEMO_NOW, DEMO_PROJECT_ID, DEMO_REQ_ID, DEMO_RUN_KEY };
export type { AcceptanceStatus, BugStatus, RunSummary };
