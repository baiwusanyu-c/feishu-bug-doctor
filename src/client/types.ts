/**
 * Client-visible data contract for feishu-bug-doctor.
 *
 * The shape mirrors the Host snapshot (`watchSnapshot`) and the 35 RPC methods in
 * docs/02-技术设计文档.md §6. UI labels live under `src/client/i18n`; enum values remain
 * stable ASCII identifiers shared with `.doctor-log` files.
 */

export type Platform = 'yunxiao' | 'github' | 'unsupported';
export type RunTrigger = 'auto' | 'manual' | 'rework';
export type RunPhase = 'running' | 'ready_for_acceptance' | 'gate_failed' | 'completed' | 'failed';
export type TriggerMode = 'preset' | 'cron' | 'rrule';
export type TriggerPreset = 'daily' | 'weekly';
export type BugStatus =
  | 'discovered'
  | 'queued'
  | 'fixing'
  | 'self_check'
  | 'completed'
  | 'not_completed'
  | 'interrupted'
  | 'skipped_by_matrix';
export type AcceptanceStatus = 'accepted' | 'rejected' | null;
export type BugGroupKey = 'pending' | 'fixing' | 'acceptance' | 'accepted' | 'unfixable' | 'ignored';
export type ChipTone = 'green' | 'amber' | 'red' | 'blue' | 'neutral' | 'outline' | 'brand' | 'orange';
export type PhaseTone = 'ok' | 'bad' | 'warn' | 'now' | 'neutral';
export type CredentialKind = 'feishuMcpToken' | 'codeupPat' | 'githubPat' | 'feishuBotWebhook' | 'feishuBotSecret';
export type StorageMode = 'dsh' | 'file';

export interface StatusMapping {
  pending: string;
  processing: string;
  verifying: string;
}

export interface Project {
  id: string;
  title: string;
  path: string;
  defaultBranch: string;
  remoteUrl: string;
  platform: Platform;
  orgId?: string | null;
  repo?: string | null;
  trellisOk: boolean;
  trellisVersion?: string | null;
  trellisWarnings?: string[];
  branches?: string[];
  /** When the cached branch list was last read from origin (ISO timestamp). */
  branchesSyncedAt?: string;
  statusMapping: StatusMapping;
  /** Effective project self-check prompt: project override, otherwise global/built-in. */
  selfCheckPrompt: string;
  /** True only when <project>/.doctor/self-check.md overrides the global prompt. */
  selfCheckPromptIsCustom: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Requirement {
  id: string;
  projectId: string;
  projectKey: string;
  workItemId: string;
  title: string;
  url: string;
  status: string;
  developmentBranch: string;
  linkedWorkItemCount: number;
  pendingDefectCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Trigger {
  id: string;
  reqId: string;
  mode: TriggerMode;
  preset?: TriggerPreset | null;
  expr: string;
  timezone: string;
  enabled: boolean;
  nextFire?: string | null;
  lastRunAt?: string | null;
  label?: string | null;
  description?: string | null;
}

export interface TriggerInput {
  mode: TriggerMode;
  preset?: TriggerPreset | null;
  expr: string;
  timezone: string;
  enabled?: boolean;
  label?: string | null;
  description?: string | null;
}

export interface MrLink {
  platform: 'yunxiao' | 'github';
  id: string;
  number?: string | number;
  url?: string;
  /** Present when the platform reports the MR merged; the plugin never merges automatically. */
  merged?: boolean;
  label?: string;
}

export interface BugPhase {
  id: string;
  /** Full ISO instant when available; boards mostly render the timeLabel/dateLabel pair. */
  at?: string;
  /** Local clock time for timeline rows, e.g. "01:03"; may include a date badge in `sub`. */
  timeLabel?: string;
  dateLabel?: string | null;
  title: string;
  detail?: string | null;
  who?: string | null;
  tone?: PhaseTone;
  linkLabel?: string | null;
  linkHref?: string | null;
}

export type FeedbackAttachmentKind = 'image' | 'file';

/** Metadata of a feedback attachment persisted by the Host; never carries bytes or host paths. */
export interface FeedbackAttachmentMeta {
  id: string;
  name: string;
  mediaType: string;
  kind: FeedbackAttachmentKind;
  size: number;
}

/** Wire payload sent to the Host when a review/supplement note is submitted. */
export interface FeedbackAttachmentPayload {
  name: string;
  mediaType: string;
  kind: FeedbackAttachmentKind;
  size: number;
  dataBase64: string;
}

export interface Bug {
  bugKey: string;
  bugId: string;
  projectId: string;
  requirementId: string;
  requirementTitle?: string;
  title: string;
  url: string;
  priority?: string | null;
  status: BugStatus;
  acceptanceStatus?: AcceptanceStatus;
  acceptanceFeedback?: string | null;
  acceptanceAttachments?: FeedbackAttachmentMeta[];
  acceptedAt?: string | null;
  rejectedAt?: string | null;
  reworkCount: number;
  ignored: boolean;
  ignoredAtFeishuState?: string | null;
  reasonCode?: string | null;
  reason?: string | null;
  supplementNote?: string | null;
  supplementAttachments?: FeedbackAttachmentMeta[];
  worktree?: string | null;
  branch?: string | null;
  branchMergedIntoAcceptance?: boolean;
  developmentBranch?: string | null;
  acceptanceBranch?: string | null;
  commit?: string | null;
  commitHash?: string | null;
  mr?: MrLink | null;
  selfCheck?: { rounds: number; passed: boolean; residual: string[] } | null;
  /** Bug-level prompt snapshot for the current repair lifecycle (survives interruption/continue). */
  selfCheckPrompt?: string | null;
  sessionId?: string | null;
  fixSummary?: string | null;
  phases: BugPhase[];
  runKey?: string | null;
  createdAt: string;
  updatedAt: string;
  feishuState?: {
    from?: string | null;
    to?: string | null;
    transitionedAt?: string | null;
    failed?: boolean;
    message?: string | null;
    attempts?: number;
  } | null;
  /** One-line failure/last event summary used in the unfixable row meta. */
  statusDetail?: string | null;
  /** Absorbed into the run acceptance branch; false for merge skipped or in progress. */
  mergeSkipped?: boolean;
  /** For fixing rows: ISO start time; used to show elapsed time. */
  startedAt?: string | null;
  elapsedLabel?: string | null;
  /** For skipped rows: the auto-skip matrix rule number (1..7). */
  matrixRule?: number | null;
}

export interface RunCounts {
  fixed: number;
  awaitingAcceptance: number;
  notCompleted: number;
  interrupted?: number;
  skipped: number;
  accepted: number;
  totalFetched: number;
}

export interface RunGateError {
  code: string;
  title: string;
  message: string;
  logPath?: string | null;
}

export interface RunSummary {
  runKey: string;
  projectId: string;
  requirementId: string;
  requirementTitle?: string;
  date: string;
  startedAt: string;
  finishedAt?: string | null;
  durationMs: number;
  trigger: RunTrigger;
  status: RunPhase;
  counts: RunCounts;
  developmentBranch: string;
  acceptanceBranch?: string | null;
  mergeSkipped: string[];
  gateError?: RunGateError | null;
  logDir: string;
  logPath?: string | null;
  note?: string | null;
  pulledCount?: number;
  skippedCount?: number;
}

export interface CredentialState {
  configured: boolean;
  tail?: string | null;
  storageMode: StorageMode;
  filePath?: string | null;
  verifiedAt?: string | null;
  verifyStatus?: 'connected' | 'failed' | 'unknown' | 'unverified';
  verifyMessage?: string | null;
  spacesCount?: number | null;
}

export type CredentialSummary = Record<CredentialKind, CredentialState>;

export interface SettingsView {
  concurrency: number;
  selfCheckMaxRounds: number;
  doctorLogDir: string;
  dataDir: string;
  notifyCard: boolean;
  /** Whether commit messages generated by a fix must end with `[<requirementId>]`. */
  requireRequirementId: boolean;
  /** Effective global self-check prompt (custom or built-in). */
  globalSelfCheckPrompt: string;
  globalSelfCheckPromptIsCustom: boolean;
  credentials: CredentialSummary;
  globalImportAvailable?: boolean;
  codeupOrgHint?: string | null;
  githubAccountHint?: string | null;
  /** Default location offered when a credential switches to "custom file" storage. */
  secretFilePathDefault?: string | null;
  savedAt?: string;
  workspaceHint?: string | null;
}

export interface HealthView {
  feishuTokenInvalid?: boolean;
  message?: string | null;
  updatedAt?: string;
}

export interface Snapshot {
  rev: number;
  generatedAt: string;
  now: string;
  projects: Project[];
  requirements: Requirement[];
  triggers: Trigger[];
  runs: RunSummary[];
  bugs: Bug[];
  pendingPool: Record<string, Bug[]>;
  pendingSyncedAt: Record<string, string>;
  settings: SettingsView;
  health: HealthView;
}

export interface SnapshotFrame {
  type: 'snapshot' | 'heartbeat';
  rev: number;
  at: string;
  snapshot?: Snapshot;
}

export interface ProjectProbe {
  path: string;
  toplevel: string;
  title: string;
  defaultBranch: string;
  remoteUrl: string;
  remoteHost: string;
  platform: Platform;
  orgId?: string | null;
  repo?: string | null;
  trellisOk: boolean;
  trellisVersion?: string | null;
  trellisWarnings?: string[];
  branches?: string[];
  warnings?: string[];
  existingProjectId?: string | null;
}

export interface RemoteRequirement {
  workItemId: string;
  requirementId?: string;
  projectKey: string;
  title: string;
  url: string;
  status: string;
  alreadyImported?: boolean;
}

export interface VerifyResult {
  ok: boolean;
  message: string;
  detail?: string | null;
  code?: string | null;
  at?: string;
  spaces?: Array<{ id: string; name?: string }>;
  statuses?: string[];
}

export interface DoctorLogResult {
  path: string;
  content: string;
  format: 'json' | 'text';
  isDirectory?: boolean;
  entries?: Array<{ name: string; path: string; kind: 'file' | 'dir' }>;
}

export interface RefreshPendingResult {
  reqId: string;
  pending: Bug[];
  syncedAt: string;
  skipped?: number;
}

export interface StartFixResult {
  runKey: string | null;
  bugKey: string;
  status: BugStatus;
  reusedRunKey?: string | null;
}

export interface CleanupResult {
  ok: boolean;
  message: string;
  bugKey: string;
}

export interface SaveCredentialInput {
  kind: CredentialKind;
  value: string;
  storageMode: StorageMode;
  filePath?: string | null;
}

export interface UpdateRequirementInput {
  developmentBranch: string;
}

export interface LoadRunsQuery {
  projectId?: string;
  reqId?: string;
  page?: number;
  pageSize?: number;
}

export interface ListRunsResult {
  items: RunSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ListBugsFilter {
  runKey?: string;
  status?: BugStatus;
  acceptance?: AcceptanceStatus;
  text?: string;
}

export interface AcceptResult {
  bug: Bug;
  transition?: {
    ok: boolean;
    message?: string | null;
    from?: string | null;
    to?: string | null;
  };
}

export interface SettingsPatch {
  concurrency?: number;
  selfCheckMaxRounds?: number;
  doctorLogDir?: string;
  notifyCard?: boolean;
  requireRequirementId?: boolean;
  /** Custom global prompt, or null to restore the built-in checklist. */
  globalSelfCheckPrompt?: string | null;
}

export interface ProjectConfigPatch extends Partial<Pick<Project, 'statusMapping'>> {
  /** Project override prompt, or null to inherit the global prompt again. */
  selfCheckPrompt?: string | null;
}

/**
 * The 36-method UI↔Host contract. The DSH build implements this over authenticated same-origin
 * Host Fetch routes (the browser-side equivalent of `ctx.remote.bugDoctor.*`); Storybook and
 * Playwright run the same interface against a stateful in-memory implementation.
 */
export interface BugDoctorApi {
  watchSnapshot(signal: AbortSignal, onFrame: (frame: SnapshotFrame) => void): Promise<void> | void;

  probeProject(path: string): Promise<ProjectProbe>;
  addProject(path: string, title?: string): Promise<Project>;
  refreshProjectBranches(projectId: string): Promise<Project>;
  removeProject(id: string): Promise<void>;
  updateProjectConfig(id: string, patch: ProjectConfigPatch): Promise<Project>;

  listRequirements(projectId: string): Promise<Requirement[]>;
  importRequirement(projectId: string, input: { url?: string; workItemId?: string }): Promise<Requirement>;
  loadMyRequirements(projectId: string): Promise<RemoteRequirement[]>;
  removeRequirement(id: string): Promise<void>;
  updateRequirement(id: string, input: UpdateRequirementInput): Promise<Requirement>;

  upsertTrigger(reqId: string, trigger: TriggerInput & { id?: string }): Promise<Trigger>;
  deleteTrigger(id: string): Promise<void>;
  toggleTrigger(id: string, on: boolean): Promise<Trigger>;

  refreshPending(reqId: string): Promise<RefreshPendingResult>;

  listRuns(query?: LoadRunsQuery): Promise<ListRunsResult>;
  getRun(runKey: string): Promise<RunSummary>;
  listBugs(filter?: ListBugsFilter): Promise<Bug[]>;
  getBug(bugKey: string): Promise<Bug>;

  startManualFix(bugKey: string, note?: string, selfCheckPrompt?: string): Promise<StartFixResult>;
  abortFix(bugKey: string): Promise<void>;
  cleanupWorktree(bugKey: string): Promise<CleanupResult>;

  accept(bugKey: string): Promise<AcceptResult>;
  reject(bugKey: string, feedback: string, selfCheckPrompt?: string, files?: File[]): Promise<Bug>;
  addSupplement(bugKey: string, note: string, selfCheckPrompt?: string, files?: File[]): Promise<Bug>;
  setIgnore(bugKey: string, on: boolean): Promise<Bug>;

  getSettings(): Promise<SettingsView>;
  setSettings(patch: SettingsPatch): Promise<SettingsView>;
  saveCredential(
    kind: CredentialKind,
    value: string,
    storageMode: StorageMode,
    filePath?: string,
  ): Promise<SettingsView>;
  clearCredential(kind: CredentialKind): Promise<SettingsView>;
  importFeishuTokenFromGlobal(): Promise<VerifyResult>;
  verifyFeishu(): Promise<VerifyResult>;
  verifyCodeup(projectId?: string): Promise<VerifyResult>;
  verifyGithub(projectId?: string): Promise<VerifyResult>;
  sendTestNotify(): Promise<VerifyResult>;
  readDoctorLog(projectId: string, relPath: string): Promise<DoctorLogResult>;
}

/** Every API failure is surfaced with a stable code and a user-readable message. */
export class BugDoctorApiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'BugDoctorApiError';
    this.code = code;
  }
}

export type { Bug as PendingBug };
