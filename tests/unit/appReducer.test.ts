import { describe, expect, it } from 'vitest';
import {
  activeRequirementId,
  activeTimeBucket,
  appReducer,
  createInitialState,
  findBugInState,
  type AppState,
} from '../../src/client/state/appReducer';
import {
  createDemoSnapshot,
  DEMO_BUG_KEY,
  DEMO_PROJECT_ID,
  DEMO_REQ_ID,
  DEMO_RUN_KEY,
} from '../../src/client/lib/fixtures';
import type { AppRoute } from '../../src/client/lib/route';
import type { SnapshotFrame } from '../../src/client/types';

const snapshot = createDemoSnapshot();
const projectsRoute: AppRoute = { page: 'projects' };

function stateWith(route: AppRoute = projectsRoute): AppState {
  return createInitialState({ route, snapshot });
}

function frame(snap = snapshot, rev = snap.rev): SnapshotFrame {
  return { type: 'snapshot', rev, at: snap.generatedAt, snapshot: { ...snap, rev } };
}

describe('appReducer', () => {
  it('starts in loading state without an initial snapshot, then applies the first snapshot', () => {
    const initial = createInitialState({ route: projectsRoute });
    expect(initial.loading).toBe(true);
    expect(initial.snapshot).toBeNull();
    const next = appReducer(initial, { type: 'snapshot', frame: frame(snapshot, 1) });
    expect(next.loading).toBe(false);
    expect(next.snapshot?.rev).toBe(1);
    expect(next.rev).toBe(1);
    expect(next.streamError).toBeNull();
  });

  it('can open with an initial dialog (Storybook dialog stories) and defaults to no dialog', () => {
    const dialog = { kind: 'add-project' as const, prefill: 'D:\\chapanda-project\\picked-project' };
    const initial = createInitialState({ route: projectsRoute, snapshot, dialog });
    expect(initial.dialog).toEqual(dialog);
    expect(createInitialState({ route: projectsRoute, snapshot }).dialog).toBeNull();
  });

  it('ignores stale snapshots so a slow response cannot roll the UI back', () => {
    const initial = stateWith();
    const fresh = appReducer(initial, { type: 'snapshot', frame: frame(snapshot, 5) });
    const old = appReducer(fresh, { type: 'snapshot', frame: frame(snapshot, 2) });
    expect(old).toBe(fresh);
  });

  it('navigates to the board and defaults the group to acceptance', () => {
    const initial = stateWith();
    const next = appReducer(initial, {
      type: 'navigate',
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board' },
    });
    expect(next.route).toMatchObject({ page: 'project', tab: 'board' });
    expect(next.group).toBe('acceptance');
    expect(activeRequirementId(next, DEMO_PROJECT_ID)).toBe(DEMO_REQ_ID);
    expect(activeTimeBucket(next, DEMO_REQ_ID)).toBe('all');
    expect(next.drawerBugKey).toBeNull();
  });

  it('honours deep-linked group, requirement, run and bug on first navigation', () => {
    const initial = stateWith();
    const next = appReducer(initial, {
      type: 'navigate',
      route: {
        page: 'project',
        projectId: DEMO_PROJECT_ID,
        tab: 'board',
        reqId: DEMO_REQ_ID,
        runKey: DEMO_RUN_KEY,
        group: 'pending',
        bugKey: DEMO_BUG_KEY,
      },
    });
    expect(next.group).toBe('pending');
    expect(next.drawerBugKey).toBe(DEMO_BUG_KEY);
    expect(next.selectedReqByProject[DEMO_PROJECT_ID]).toBe(DEMO_REQ_ID);
    expect(next.selectedTimeByReq[DEMO_REQ_ID]).toBe('2026-12-23T01');
    expect(findBugInState(next.snapshot, DEMO_BUG_KEY)?.bugId).toBe('7897944646');
  });

  it('switching requirement resets group/drawer/search but keeps the default all-time filter', () => {
    let state = stateWith();
    state = appReducer(state, {
      type: 'navigate',
      route: {
        page: 'project',
        projectId: DEMO_PROJECT_ID,
        tab: 'board',
        reqId: DEMO_REQ_ID,
        group: 'unfixable',
        bugKey: DEMO_BUG_KEY,
      },
    });
    state = appReducer(state, { type: 'set-search', search: '分页' });
    state = appReducer(state, { type: 'select-requirement', projectId: DEMO_PROJECT_ID, reqId: 'req-712374900' });
    expect(state.group).toBe('acceptance');
    expect(state.drawerBugKey).toBeNull();
    expect(state.search).toBe('');
    expect(state.selectedReqByProject[DEMO_PROJECT_ID]).toBe('req-712374900');
  });

  it('select-time-bucket stores a date-hour filter and closes the drawer', () => {
    let state = stateWith();
    state = appReducer(state, { type: 'open-bug', bugKey: DEMO_BUG_KEY });
    const next = appReducer(state, { type: 'select-time-bucket', reqId: DEMO_REQ_ID, bucket: '2026-12-22T21' });
    expect(next.selectedTimeByReq[DEMO_REQ_ID]).toBe('2026-12-22T21');
    expect(activeTimeBucket(next, DEMO_REQ_ID)).toBe('2026-12-22T21');
    expect(next.drawerBugKey).toBeNull();
    const all = appReducer(next, { type: 'select-time-bucket', reqId: DEMO_REQ_ID, bucket: null });
    expect(all.selectedTimeByReq[DEMO_REQ_ID]).toBeUndefined();
    expect(activeTimeBucket(all, DEMO_REQ_ID)).toBe('all');
  });

  it('apply-bug applies the accept response immediately without waiting for an SSE snapshot', () => {
    const state = stateWith();
    const bug = state.snapshot!.bugs.find((item) => item.bugKey === DEMO_BUG_KEY)!;
    const next = appReducer(state, {
      type: 'apply-bug',
      bug: { ...bug, acceptanceStatus: 'accepted', acceptedAt: '2026-12-25T08:40:29.546Z' },
    });
    const updated = next.snapshot!.bugs.find((item) => item.bugKey === DEMO_BUG_KEY)!;
    expect(updated.acceptanceStatus).toBe('accepted');
    expect(updated.acceptedAt).toBe('2026-12-25T08:40:29.546Z');
    expect(next.snapshot!.bugs).toHaveLength(state.snapshot!.bugs.length);
  });

  it('closes the drawer and cleans route query when a bug disappears from the new snapshot', () => {
    let state = stateWith();
    state = appReducer(state, {
      type: 'navigate',
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board', bugKey: DEMO_BUG_KEY },
    });
    const nextSnapshot = createDemoSnapshot();
    nextSnapshot.bugs = nextSnapshot.bugs.filter((bug) => bug.bugKey !== DEMO_BUG_KEY);
    nextSnapshot.rev = 7;
    const next = appReducer(state, { type: 'snapshot', frame: frame(nextSnapshot, 7) });
    expect(next.drawerBugKey).toBeNull();
  });

  it('drops a stale time bucket when no run exists in it anymore', () => {
    let state = stateWith();
    state = appReducer(state, { type: 'select-time-bucket', reqId: DEMO_REQ_ID, bucket: '2099-01-01T00' });
    expect(activeTimeBucket(state, DEMO_REQ_ID)).toBe('all');
    const next = appReducer(state, { type: 'snapshot', frame: frame(createDemoSnapshot(), 1) });
    expect(next.selectedTimeByReq[DEMO_REQ_ID]).toBeUndefined();
  });

  it('tracks pending refresh, busy keys, dialogs and stream errors with identity on no-ops', () => {
    let state = stateWith();
    state = appReducer(state, { type: 'pending-status', reqId: DEMO_REQ_ID, status: 'loading' });
    expect(state.pendingRefresh[DEMO_REQ_ID]?.status).toBe('loading');
    expect(appReducer(state, { type: 'pending-status', reqId: DEMO_REQ_ID, status: 'loading' })).toBe(state);
    state = appReducer(state, { type: 'set-busy', key: 'fix:a', busy: true });
    expect(state.busy['fix:a']).toBe(true);
    expect(appReducer(state, { type: 'set-busy', key: 'fix:a', busy: true })).toBe(state);
    state = appReducer(state, {
      type: 'open-dialog',
      dialog: {
        kind: 'confirm',
        title: 'x',
        description: 'y',
        confirmLabel: 'ok',
        action: { type: 'abortFix', bugKey: DEMO_BUG_KEY },
      },
    });
    expect(state.dialog?.kind).toBe('confirm');
    expect(appReducer(state, { type: 'close-dialog' }).dialog).toBeNull();
    expect(appReducer(state, { type: 'stream-error', message: 'offline' }).streamError).toBe('offline');
    expect(appReducer(state, { type: 'stream-ready' }).streamError).toBeNull();
  });

  it('falls back to the first project requirement when the selected one is removed', () => {
    let state = stateWith();
    state = appReducer(state, { type: 'select-requirement', projectId: DEMO_PROJECT_ID, reqId: 'req-712374900' });
    const nextSnapshot = createDemoSnapshot();
    nextSnapshot.requirements = nextSnapshot.requirements.filter((req) => req.id !== 'req-712374900');
    nextSnapshot.rev = 9;
    const next = appReducer(state, { type: 'snapshot', frame: frame(nextSnapshot, 9) });
    expect(activeRequirementId(next, DEMO_PROJECT_ID)).toBe(DEMO_REQ_ID);
  });

  it('only keeps an explicit historical selection while the board route points at it', () => {
    const unbound = createDemoSnapshot();
    unbound.requirements = unbound.requirements.filter((req) => req.id !== 'req-712374900');
    unbound.rev = 3;
    let state = createInitialState({
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board', reqId: 'req-712374900' },
      snapshot: unbound,
    });
    expect(activeRequirementId(state, DEMO_PROJECT_ID)).toBe('req-712374900');

    // Leaving the board keeps the selection, but the fallback wins when the route no longer names it.
    state = appReducer(state, {
      type: 'navigate',
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'requirements' },
    });
    expect(activeRequirementId(state, DEMO_PROJECT_ID)).toBe(DEMO_REQ_ID);
    state = appReducer(state, {
      type: 'navigate',
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board' },
    });
    expect(activeRequirementId(state, DEMO_PROJECT_ID)).toBe(DEMO_REQ_ID);

    // A route pointing at an unlinked id with no run history cannot be resolved.
    const noRuns = createDemoSnapshot();
    noRuns.requirements = noRuns.requirements.filter((req) => req.id !== 'req-712374900');
    noRuns.runs = noRuns.runs.filter((run) => run.requirementId !== 'req-712374900');
    noRuns.rev = 3;
    const routedMissingRun = createInitialState({
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board', reqId: 'req-712374900' },
      snapshot: noRuns,
    });
    expect(activeRequirementId(routedMissingRun, DEMO_PROJECT_ID)).toBe(DEMO_REQ_ID);
  });

  it('ignores an explicit selection that belongs to another project and falls back past empty state', () => {
    const state = createInitialState({
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board' },
      snapshot,
    });
    const foreign = appReducer(state, {
      type: 'select-requirement',
      projectId: DEMO_PROJECT_ID,
      reqId: 'req-712374955',
    });
    expect(activeRequirementId(foreign, DEMO_PROJECT_ID)).toBe(DEMO_REQ_ID);

    const empty = createDemoSnapshot();
    empty.requirements = empty.requirements.filter((req) => req.projectId !== DEMO_PROJECT_ID);
    empty.runs = empty.runs.filter((run) => run.projectId !== DEMO_PROJECT_ID);
    const emptyState = createInitialState({
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board' },
      snapshot: empty,
    });
    expect(activeRequirementId(emptyState, DEMO_PROJECT_ID)).toBeNull();
    expect(activeRequirementId(createInitialState({ route: { page: 'projects' } }), DEMO_PROJECT_ID)).toBeNull();
  });
});
