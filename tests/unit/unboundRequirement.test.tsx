import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BugDoctorApp } from '../../src/client/App';
import { createDemoSnapshot, DEMO_PROJECT_ID, DEMO_REQ_ID, DEMO_RUN_KEY } from '../../src/client/lib/fixtures';
import { isRequirementBound, resolveRequirement, unboundRequirements } from '../../src/client/lib/format';
import { MockBugDoctorApi } from '../../src/client/lib/mockApi';
import { activeRequirementId, createInitialState } from '../../src/client/state/appReducer';

function snapshotWithoutRequirement(reqId: string): ReturnType<typeof createDemoSnapshot> {
  return snapshotWithoutRequirements([reqId]);
}

function snapshotWithoutRequirements(reqIds: string[]): ReturnType<typeof createDemoSnapshot> {
  const snapshot = createDemoSnapshot();
  const removed = new Set(reqIds);
  snapshot.requirements = snapshot.requirements.filter((req) => !removed.has(req.id));
  snapshot.triggers = snapshot.triggers.filter((trigger) => !removed.has(trigger.reqId));
  for (const reqId of reqIds) delete snapshot.pendingPool[reqId];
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
    expect(within(screen.getByTestId('bug-row-7897944646')).getByRole('button', { name: /查看/ })).toBeInTheDocument();

    // Fixing rows stay visible but even "stop" is hidden in the strictly read-only history.
    fireEvent.click(screen.getByRole('radio', { name: /修复中/ }));
    const fixingRow = await screen.findByTestId('bug-row-7897944820');
    expect(fixingRow).toBeInTheDocument();
    expect(screen.queryByTestId('abort-7897944820')).not.toBeInTheDocument();
    expect(within(fixingRow).getByRole('button', { name: /查看/ })).toBeInTheDocument();
    fireEvent.click(screen.getByText('顶部菜单在 1366 宽度下换行'));
    const fixingDrawer = await screen.findByTestId('bug-drawer');
    expect(await screen.findByTestId('drawer-unbound-notice')).toBeInTheDocument();
    expect(within(fixingDrawer).queryByTestId('drawer-abort')).not.toBeInTheDocument();
    expect(fixingDrawer).toHaveTextContent('需求已解绑，仅可查看历史记录；重新绑定后可继续处理。');
    expect(within(fixingDrawer).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(fixingDrawer).queryByTestId('drawer-cleanup')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('bug-drawer')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('radio', { name: /已通过/ }));
    expect(screen.queryByTestId('cleanup-all-worktrees')).not.toBeInTheDocument();
    const failedAcceptedRow = screen.getByTestId('bug-row-7897944702');
    expect(within(failedAcceptedRow).queryByTestId('retry-transition-7897944702')).not.toBeInTheDocument();
    expect(within(failedAcceptedRow).queryByTestId('cleanup-7897944702')).not.toBeInTheDocument();
    expect(within(failedAcceptedRow).getByRole('button', { name: /查看/ })).toBeInTheDocument();
    fireEvent.click(within(failedAcceptedRow).getByRole('button', { name: '空表格提示文案缺失' }));
    const acceptedDrawer = await screen.findByTestId('bug-drawer');
    expect(within(acceptedDrawer).queryByRole('button', { name: /重试流转/ })).not.toBeInTheDocument();
    expect(within(acceptedDrawer).queryByTestId('drawer-cleanup')).not.toBeInTheDocument();
    expect(within(acceptedDrawer).queryByRole('switch')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('bug-drawer')).not.toBeInTheDocument());

    // Unfixable rows lose supplement / retry / ignore, and the drawer loses its supplement form.
    fireEvent.click(screen.getByRole('radio', { name: /无法修复/ }));
    const unfixableRow = await screen.findByTestId('bug-row-7897944901');
    expect(within(unfixableRow).queryByTestId('supplement-7897944901')).not.toBeInTheDocument();
    expect(within(unfixableRow).queryByTestId('retry-fix-7897944901')).not.toBeInTheDocument();
    expect(within(unfixableRow).queryByRole('button', { name: '忽略' })).not.toBeInTheDocument();
    expect(within(unfixableRow).getByRole('button', { name: /查看/ })).toBeInTheDocument();
    fireEvent.click(within(unfixableRow).getByRole('button', { name: '图表导出空白' }));
    const unfixableDrawer = await screen.findByTestId('bug-drawer');
    expect(within(unfixableDrawer).queryByTestId('supplement-form')).not.toBeInTheDocument();
    expect(within(unfixableDrawer).queryByTestId('drawer-cleanup')).not.toBeInTheDocument();
    expect(within(unfixableDrawer).queryByRole('switch')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('bug-drawer')).not.toBeInTheDocument());

    // Ignored rows swap the switch for "查看 →"; the drawer loses its un-ignore control.
    fireEvent.click(screen.getByRole('radio', { name: /已忽略/ }));
    const ignoredRow = await screen.findByTestId('bug-row-7897944602');
    expect(within(ignoredRow).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(ignoredRow).getByRole('button', { name: /查看/ })).toBeInTheDocument();
    fireEvent.click(within(ignoredRow).getByRole('button', { name: '暗色模式按钮不可见' }));
    const ignoredDrawer = await screen.findByTestId('bug-drawer');
    expect(within(ignoredDrawer).getByTestId('drawer-unbound-notice')).toBeInTheDocument();
    expect(within(ignoredDrawer).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(ignoredDrawer).queryByRole('button', { name: /取消忽略/ })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('bug-drawer')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('radio', { name: /待验收/ }));
    // The drawer stays viewable but hides the acceptance form.
    fireEvent.click(await screen.findByText('报表分页错位'));
    const drawer = await screen.findByTestId('bug-drawer');
    expect(drawer).toHaveTextContent('需求已解绑');
    expect(screen.getByTestId('drawer-unbound-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('accept-submit')).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(drawer).queryByTestId('drawer-cleanup')).not.toBeInTheDocument();
  });

  it('hides continue-fix for an interrupted historical bug', async () => {
    const snapshot = snapshotWithoutRequirement(DEMO_REQ_ID);
    const interrupted = snapshot.bugs.find((bug) => bug.bugId === '7897944820')!;
    interrupted.status = 'interrupted';
    interrupted.statusDetail = null;
    snapshot.rev += 1;
    const api = new MockBugDoctorApi(snapshot);
    render(
      <BugDoctorApp
        api={api}
        initialSnapshot={snapshot}
        initialRoute={{
          page: 'project',
          projectId: DEMO_PROJECT_ID,
          tab: 'board',
          reqId: DEMO_REQ_ID,
          group: 'fixing',
        }}
        syncHash={false}
      />,
    );

    const row = await screen.findByTestId('bug-row-7897944820');
    expect(within(row).queryByTestId('continue-7897944820')).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: /查看/ })).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: '顶部菜单在 1366 宽度下换行' }));
    const drawer = await screen.findByTestId('bug-drawer');
    expect(within(drawer).getByTestId('interrupted-panel')).toBeInTheDocument();
    expect(within(drawer).queryByTestId('continue-fix')).not.toBeInTheDocument();
    expect(drawer).toHaveTextContent('需求已解绑，仅可查看历史记录；重新绑定后可继续修复。');
    expect(within(drawer).queryByRole('switch')).not.toBeInTheDocument();
  });

  it('opens the latest historical run from a project card once every requirement is unlinked', async () => {
    const snapshot = snapshotWithoutRequirements([DEMO_REQ_ID, 'req-712374900']);
    const api = new MockBugDoctorApi(snapshot);
    render(<BugDoctorApp api={api} initialSnapshot={snapshot} initialRoute={{ page: 'projects' }} syncHash={false} />);

    const card = await screen.findByTestId('project-card-panda-claw-web');
    fireEvent.click(within(card).getByRole('button', { name: /进入工作台/ }));
    expect(await screen.findByRole('heading', { name: '缺陷工作台' })).toBeInTheDocument();
    expect(await screen.findByTestId('unbound-requirement-banner')).toBeInTheDocument();
    expect(screen.getByTestId('time-picker')).toHaveTextContent('12-23 01时');
    expect(screen.getByTestId('bug-row-7897944646')).toBeInTheDocument();
  });

  it('lists historical requirements in the board picker and switches between read-only and bound boards', async () => {
    const snapshot = snapshotWithoutRequirement(DEMO_REQ_ID);
    const api = new MockBugDoctorApi(snapshot);
    render(
      <BugDoctorApp
        api={api}
        initialSnapshot={snapshot}
        initialRoute={{ page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board' }}
        syncHash={false}
      />,
    );

    expect(await screen.findByRole('heading', { name: '缺陷工作台' })).toBeInTheDocument();
    expect(screen.queryByTestId('unbound-requirement-banner')).not.toBeInTheDocument();
    const openPicker = (): void => {
      const combo = within(screen.getByTestId('requirement-picker')).getByRole('combobox');
      fireEvent.pointerDown(combo, { button: 0, pointerType: 'mouse', clientX: 0, clientY: 0 });
    };

    openPicker();
    fireEvent.click(await screen.findByRole('option', { name: /#712374811.*已解绑/, hidden: true }));
    expect(await screen.findByTestId('unbound-requirement-banner')).toBeInTheDocument();
    expect(screen.getByTestId('requirement-picker')).toHaveTextContent('数据面板二期需求');
    expect(screen.queryByRole('radio', { name: /待修复/ })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /待验收/ })).toHaveAttribute('aria-checked', 'true');

    openPicker();
    fireEvent.click(await screen.findByRole('option', { name: /#712374900.*移动端适配专项/, hidden: true }));
    await waitFor(() => expect(screen.queryByTestId('unbound-requirement-banner')).not.toBeInTheDocument());
    expect(screen.getByTestId('requirement-picker')).toHaveTextContent('移动端适配专项');
    expect(screen.getByRole('radio', { name: /待修复/ })).toBeInTheDocument();
  });

  it('treats a deep-linked pending group as read-only acceptance history and links back to re-bind', async () => {
    const snapshot = snapshotWithoutRequirement(DEMO_REQ_ID);
    const api = new MockBugDoctorApi(snapshot);
    render(
      <BugDoctorApp
        api={api}
        initialSnapshot={snapshot}
        initialRoute={{
          page: 'project',
          projectId: DEMO_PROJECT_ID,
          tab: 'board',
          reqId: DEMO_REQ_ID,
          group: 'pending',
        }}
        syncHash={false}
      />,
    );

    expect(await screen.findByTestId('unbound-requirement-banner')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /待修复/ })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /待验收/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('bug-row-7897944646')).toBeInTheDocument();
    expect(screen.queryByTestId('bug-row-7897944726')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /去重新绑定/ }));
    expect(await screen.findByRole('heading', { name: '需求与调度' })).toBeInTheDocument();
    expect(screen.queryByTestId('requirement-card-712374811')).not.toBeInTheDocument();
    expect(screen.getByTestId('requirement-card-712374900')).toBeInTheDocument();
  });
});
