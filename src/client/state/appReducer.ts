import type { Bug, BugGroupKey, Snapshot, SnapshotFrame, Trigger } from '../types';
import type { AppRoute } from '../lib/route';
import { latestRunForRequirement } from '../lib/format';

export type PendingRefreshStatus = 'idle' | 'loading' | 'done' | 'error';

export type ConfirmAction =
  | { type: 'removeProject'; projectId: string }
  | { type: 'removeRequirement'; requirementId: string }
  | { type: 'abortFix'; bugKey: string }
  | { type: 'cleanupWorktree'; bugKey: string }
  | { type: 'deleteTrigger'; triggerId: string };

export type DialogState =
  | { kind: 'add-project'; prefill?: string }
  | { kind: 'add-requirement'; projectId: string }
  | { kind: 'load-requirements'; projectId: string }
  | { kind: 'trigger'; reqId: string; trigger?: Trigger }
  | {
      kind: 'confirm';
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'default';
      action: ConfirmAction;
    }
  | { kind: 'log'; projectId: string; relPath: string; title: string }
  | { kind: 'info'; title: string; message: string };

export type SettingsSection = 'feishu' | 'platform' | 'notify' | 'defaults';

export interface AppState {
  snapshot: Snapshot | null;
  rev: number;
  loading: boolean;
  streamError: string | null;
  route: AppRoute;
  selectedReqByProject: Record<string, string>;
  /** Explicit run selection per requirement; undefined means "latest run". */
  selectedRunByReq: Record<string, string | null | undefined>;
  group: BugGroupKey;
  search: string;
  drawerBugKey: string | null;
  pendingRefresh: Record<string, { status: PendingRefreshStatus; error?: string | null }>;
  busy: Record<string, boolean>;
  dialog: DialogState | null;
  settingsSection: SettingsSection;
  /** Bumped by controllers to request a stale re-read (guarded by snapshot rev). */
  staleToastAt: number | null;
}

export type AppAction =
  | { type: 'snapshot'; frame: SnapshotFrame }
  | { type: 'stream-error'; message: string }
  | { type: 'stream-ready' }
  | { type: 'navigate'; route: AppRoute }
  | { type: 'select-requirement'; projectId: string; reqId: string }
  | { type: 'select-run'; reqId: string; runKey: string | null }
  | { type: 'set-group'; group: BugGroupKey }
  | { type: 'set-search'; search: string }
  | { type: 'open-bug'; bugKey: string }
  | { type: 'close-bug' }
  | { type: 'pending-status'; reqId: string; status: PendingRefreshStatus; error?: string | null }
  | { type: 'open-dialog'; dialog: DialogState }
  | { type: 'close-dialog' }
  | { type: 'set-busy'; key: string; busy: boolean }
  | { type: 'set-settings-section'; section: SettingsSection }
  | { type: 'stale' };

export function createInitialState(options: {
  route: AppRoute;
  snapshot?: Snapshot | null;
  dialog?: DialogState | null;
}): AppState {
  const { route, snapshot = null, dialog = null } = options;
  const selectedReqByProject: Record<string, string> = {};
  const selectedRunByReq: Record<string, string | null | undefined> = {};
  let group: BugGroupKey = 'acceptance';
  let drawerBugKey: string | null = null;
  if (route.page === 'project') {
    if (route.reqId) selectedReqByProject[route.projectId] = route.reqId;
    if (route.group) group = route.group;
    if (route.bugKey) drawerBugKey = route.bugKey;
    if (route.reqId && route.runKey) selectedRunByReq[route.reqId] = route.runKey;
    if (route.runKey && !route.reqId && snapshot) {
      const run = snapshot.runs.find((r) => r.runKey === route.runKey);
      if (run) {
        selectedRunByReq[run.requirementId] = route.runKey;
        selectedReqByProject[route.projectId] = run.requirementId;
      }
    }
  }
  return {
    snapshot,
    rev: snapshot?.rev ?? 0,
    loading: snapshot === null,
    streamError: null,
    route,
    selectedReqByProject,
    selectedRunByReq,
    group,
    search: '',
    drawerBugKey,
    pendingRefresh: {},
    busy: {},
    dialog,
    settingsSection: 'feishu',
    staleToastAt: null,
  };
}

function bugExists(snapshot: Snapshot, bugKey: string): boolean {
  if (snapshot.bugs.some((b) => b.bugKey === bugKey)) return true;
  return Object.values(snapshot.pendingPool).some((list) => list.some((b) => b.bugKey === bugKey));
}

function reconcileAfterSnapshot(state: AppState, snapshot: Snapshot): AppState {
  let drawerBugKey = state.drawerBugKey;
  if (drawerBugKey && !bugExists(snapshot, drawerBugKey)) drawerBugKey = null;

  const selectedRunByReq = { ...state.selectedRunByReq };
  for (const [reqId, runKey] of Object.entries(selectedRunByReq)) {
    if (runKey && !snapshot.runs.some((r) => r.runKey === runKey)) selectedRunByReq[reqId] = undefined;
  }

  let route = state.route;
  if (state.route.page === 'project') {
    const current = state.route;
    const project = snapshot.projects.find((p) => p.id === current.projectId);
    if (!project && !state.loading) {
      route = { page: 'projects' };
    } else if (current.tab === 'board' && !state.selectedReqByProject[current.projectId]) {
      const reqs = snapshot.requirements.filter((r) => r.projectId === current.projectId);
      if (reqs.length > 0) {
        // Do not force a requirement into the map; selectors fall back to the first one.
        // Keeping the map empty lets a newly added requirement become active if none existed.
        void reqs;
      }
    }
  }
  return {
    ...state,
    snapshot,
    rev: snapshot.rev,
    loading: false,
    streamError: null,
    route,
    drawerBugKey,
    selectedRunByReq,
  };
}

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'snapshot': {
      const frame = action.frame;
      if (frame.type !== 'snapshot' || !frame.snapshot) {
        return { ...state, rev: Math.max(state.rev, frame.rev) };
      }
      if (frame.snapshot.rev < state.rev && state.snapshot) {
        return state;
      }
      return reconcileAfterSnapshot(state, frame.snapshot);
    }
    case 'stream-error':
      return { ...state, loading: false, streamError: action.message };
    case 'stream-ready':
      return state.streamError ? { ...state, streamError: null } : state;
    case 'navigate': {
      const route = action.route;
      if (route.page !== 'project') {
        return { ...state, route, drawerBugKey: null, dialog: null };
      }
      if (route.tab !== 'board') {
        return { ...state, route, drawerBugKey: null, dialog: null };
      }
      const selectedReqByProject = { ...state.selectedReqByProject };
      if (route.reqId) selectedReqByProject[route.projectId] = route.reqId;
      const selectedRunByReq = { ...state.selectedRunByReq };
      const reqId =
        route.reqId ??
        selectedReqByProject[route.projectId] ??
        state.snapshot?.requirements.find((r) => r.projectId === route.projectId)?.id;
      if (reqId && route.runKey) selectedRunByReq[reqId] = route.runKey;
      return {
        ...state,
        route,
        selectedReqByProject,
        selectedRunByReq,
        group: route.group ?? 'acceptance',
        drawerBugKey: route.bugKey ?? null,
        search: '',
        dialog: null,
      };
    }
    case 'select-requirement': {
      const selectedReqByProject = { ...state.selectedReqByProject, [action.projectId]: action.reqId };
      const selectedRunByReq = { ...state.selectedRunByReq };
      if (selectedRunByReq[action.reqId] === undefined) {
        selectedRunByReq[action.reqId] = latestRunForRequirement(state.snapshot, action.reqId)?.runKey ?? null;
      }
      const route = state.route.page === 'project' ? { ...state.route, reqId: action.reqId } : state.route;
      return {
        ...state,
        route,
        selectedReqByProject,
        selectedRunByReq,
        group: 'acceptance',
        drawerBugKey: null,
        search: '',
      };
    }
    case 'select-run': {
      return {
        ...state,
        selectedRunByReq: { ...state.selectedRunByReq, [action.reqId]: action.runKey },
        drawerBugKey: null,
      };
    }
    case 'set-group':
      return { ...state, group: action.group, drawerBugKey: null };
    case 'set-search':
      return { ...state, search: action.search };
    case 'open-bug':
      return { ...state, drawerBugKey: action.bugKey };
    case 'close-bug':
      return {
        ...state,
        drawerBugKey: null,
        route:
          state.route.page === 'project' && state.route.bugKey ? { ...state.route, bugKey: undefined } : state.route,
      };
    case 'pending-status': {
      const previous = state.pendingRefresh[action.reqId];
      const nextError = action.error ?? null;
      if (previous?.status === action.status && (previous.error ?? null) === nextError) return state;
      return {
        ...state,
        pendingRefresh: {
          ...state.pendingRefresh,
          [action.reqId]: { status: action.status, error: nextError },
        },
      };
    }
    case 'open-dialog':
      return { ...state, dialog: action.dialog };
    case 'close-dialog':
      return { ...state, dialog: null };
    case 'set-busy': {
      if (Boolean(state.busy[action.key]) === action.busy) return state;
      return { ...state, busy: { ...state.busy, [action.key]: action.busy } };
    }
    case 'set-settings-section':
      return { ...state, settingsSection: action.section };
    case 'stale':
      return { ...state, staleToastAt: Date.now() };
    default:
      return state;
  }
}

/* ------------------------------------------------------------------ helpers */

/** Select the active requirement for a project (explicit choice → first requirement). */
export function activeRequirementId(state: AppState, projectId: string): string | null {
  const explicit = state.selectedReqByProject[projectId];
  if (explicit && state.snapshot?.requirements.some((r) => r.id === explicit)) return explicit;
  return state.snapshot?.requirements.find((r) => r.projectId === projectId)?.id ?? null;
}

/** Select the run shown in the board: explicit → route → latest for the requirement. */
export function activeRunKey(state: AppState, reqId: string | null): string | null {
  if (!reqId || !state.snapshot) return null;
  const explicit = state.selectedRunByReq[reqId];
  if (explicit !== undefined) return explicit;
  if (state.route.page === 'project' && state.route.reqId === reqId && state.route.runKey) return state.route.runKey;
  return latestRunForRequirement(state.snapshot, reqId)?.runKey ?? null;
}

export function findBugInState(snapshot: Snapshot | null, bugKey: string | null): Bug | null {
  if (!snapshot || !bugKey) return null;
  const direct = snapshot.bugs.find((b) => b.bugKey === bugKey);
  if (direct) return direct;
  for (const list of Object.values(snapshot.pendingPool)) {
    const hit = list.find((b) => b.bugKey === bugKey);
    if (hit) return hit;
  }
  return null;
}
