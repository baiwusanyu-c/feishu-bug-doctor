import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BugDoctorApp } from '../../src/client/App';
import { createDemoSnapshot, DEMO_PROJECT_ID, DEMO_REQ_ID, DEMO_RUN_KEY } from '../../src/client/lib/fixtures';
import { isRequirementBound, resolveRequirement, unboundRequirements } from '../../src/client/lib/format';
import { MockBugDoctorApi } from '../../src/client/lib/mockApi';
import { activeRequirementId, createInitialState } from '../../src/client/state/appReducer';

function snapshotWithoutRequirement(reqId: string): ReturnType<typeof createDemoSnapshot> {
  const snapshot = createDemoSnapshot();
  snapshot.requirements = snapshot.requirements.filter((req) => req.id !== reqId);
  snapshot.triggers = snapshot.triggers.filter((trigger) => trigger.reqId !== reqId);
  delete snapshot.pendingPool[reqId];
  snapshot.rev += 1;
  return snapshot;
}

describe('unbound requirement history', () => {
  it('reconstructs a historical requirement view from its runs', () => {
    const snapshot = snapshotWithoutRequirement(DEMO_REQ_ID);
    expect(isRequirementBound(snapshot, DEMO_REQ_ID)).toBe(false);
    expect(unboundRequirements(snapshot, DEMO_PROJECT_ID).map((req) => req.id)).toContain(DEMO_REQ_ID);
    expect(resolveRequirement(snapshot, DEMO_REQ_ID)).toMatchObject({
      id: DEMO_REQ_ID,
      projectId: DEMO_PROJECT_ID,
      workItemId: '712374811',
      title: '数据面板二期需求',
      developmentBranch: 'feature/data-panel-2',
    });
    expect(resolveRequirement(snapshot, 'req-missing')).toBeNull();
  });

  it('keeps a routed historical requirement active, then falls back without the route', () => {
    const snapshot = snapshotWithoutRequirement('req-712374900');
    const routed = createInitialState({
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board', reqId: 'req-712374900' },
      snapshot,
    });
    expect(activeRequirementId(routed, DEMO_PROJECT_ID)).toBe('req-712374900');
    const routeOnly = createInitialState({
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board' },
      snapshot,
    });
    expect(activeRequirementId(routeOnly, DEMO_PROJECT_ID)).toBe(DEMO_REQ_ID);

    // With no bound requirement left, the latest historical run supplies the board's context.
    const noBound = snapshotWithoutRequirement('req-712374900');
    noBound.requirements = noBound.requirements.filter((req) => req.projectId !== DEMO_PROJECT_ID);
    const historicalOnly = createInitialState({
      route: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board' },
      snapshot: noBound,
    });
    expect(activeRequirementId(historicalOnly, DEMO_PROJECT_ID)).toBe(DEMO_REQ_ID);
  });

  it('opens an unlinked requirement run in a read-only board instead of a dead click', async () => {
    const snapshot = snapshotWithoutRequirement(DEMO_REQ_ID);
    const api = new MockBugDoctorApi(snapshot);
    render(
      <BugDoctorApp
        api={api}
        initialSnapshot={snapshot}
        initialRoute={{ page: 'project', projectId: DEMO_PROJECT_ID, tab: 'runs' }}
        syncHash={false}
      />,
    );
    expect(await screen.findByRole('heading', { name: '运行历史' })).toBeInTheDocument();

    // The run stays listed for the unlinked requirement and is marked as historical.
    const row = screen.getByTestId(`run-row-${DEMO_RUN_KEY}`);
    expect(row).toHaveTextContent('已解绑');

    fireEvent.click(screen.getByTestId(`open-run-${DEMO_RUN_KEY}`));
    expect(await screen.findByRole('heading', { name: '缺陷工作台' })).toBeInTheDocument();
    expect(await screen.findByTestId('unbound-requirement-banner')).toBeInTheDocument();
    expect(screen.getByTestId('bug-row-7897944646')).toBeInTheDocument();
    // The historical view must not refresh the pending pool of an unlinked requirement.
    await waitFor(() => expect(api.pendingRefreshCount).toBe(0));
    expect(screen.queryByTestId('go-accept-7897944646')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '忽略' })).not.toBeInTheDocument();

    // Fixing rows stay visible but even "stop" is hidden in the strictly read-only history.
    fireEvent.click(screen.getByRole('radio', { name: /修复中/ }));
    expect(await screen.findByTestId('bug-row-7897944820')).toBeInTheDocument();
    expect(screen.queryByTestId('abort-7897944820')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('顶部菜单在 1366 宽度下换行'));
    expect(await screen.findByTestId('drawer-unbound-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('drawer-abort')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('bug-drawer')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('radio', { name: /已通过/ }));
    expect(screen.queryByTestId('cleanup-all-worktrees')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /待验收/ }));
    // The drawer stays viewable but hides the acceptance form.
    fireEvent.click(await screen.findByText('报表分页错位'));
    const drawer = await screen.findByTestId('bug-drawer');
    expect(drawer).toHaveTextContent('需求已解绑');
    expect(screen.getByTestId('drawer-unbound-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('accept-submit')).not.toBeInTheDocument();
  });
});
