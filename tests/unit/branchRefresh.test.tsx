import { StrictMode, type ReactNode } from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BugDoctorApp } from '../../src/client/App';
import { createDemoSnapshot, DEMO_PROJECT_ID } from '../../src/client/lib/fixtures';
import { MockBugDoctorApi } from '../../src/client/lib/mockApi';
import { I18nProvider } from '../../src/client/i18n';
import { useAppController } from '../../src/client/state/useAppController';
import { BugDoctorApiError, type Project } from '../../src/client/types';

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider>{children}</I18nProvider>;

function controllerFor(api: MockBugDoctorApi, snapshot: ReturnType<typeof createDemoSnapshot>) {
  return renderHook(
    () =>
      useAppController(api, {
        initialSnapshot: snapshot,
        initialRoute: { page: 'project', projectId: DEMO_PROJECT_ID, tab: 'requirements' },
        syncHash: false,
      }),
    { wrapper },
  );
}

describe('development branch list refresh', () => {
  it('auto-refreshes once when entering requirements and exposes dev-v2.8 from the fresh remote list', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    render(
      <StrictMode>
        <BugDoctorApp
          api={api}
          initialSnapshot={snapshot}
          initialRoute={{ page: 'project', projectId: DEMO_PROJECT_ID, tab: 'requirements' }}
          syncHash={false}
        />
      </StrictMode>,
    );

    await waitFor(() => expect(api.branchRefreshCount).toBe(1));
    // StrictMode's double effect must not trigger a second remote read.
    expect(api.branchRefreshCount).toBe(1);
    expect(await screen.findByRole('heading', { name: '需求与调度' })).toBeInTheDocument();
    expect(api.getCurrentSnapshot().projects.find((p) => p.id === DEMO_PROJECT_ID)?.branches).toContain('dev-v2.8');
  });

  it('skips auto refreshes inside the TTL window and forces a remote read for manual updates', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    const { result } = controllerFor(api, snapshot);

    await waitFor(() => expect(api.branchRefreshCount).toBe(1));
    await act(async () => {
      const ok = await result.current.actions.refreshProjectBranches(DEMO_PROJECT_ID, { silent: true });
      expect(ok).toBe(true);
    });
    expect(api.branchRefreshCount).toBe(1);

    let ok = false;
    await act(async () => {
      ok = await result.current.actions.refreshProjectBranches(DEMO_PROJECT_ID, { force: true });
    });
    expect(ok).toBe(true);
    expect(api.branchRefreshCount).toBe(2);
    await waitFor(() =>
      expect(result.current.state.snapshot?.projects.find((p) => p.id === DEMO_PROJECT_ID)?.branches).toContain(
        'dev-v2.8',
      ),
    );
  });

  it('keeps the cached branches when automatic and manual refreshes fail', async () => {
    class FailingBranchApi extends MockBugDoctorApi {
      calls = 0;
      override async refreshProjectBranches(): Promise<Project> {
        this.calls += 1;
        throw new BugDoctorApiError('branch_refresh_failed', '远端不可达');
      }
    }
    const snapshot = createDemoSnapshot();
    const api = new FailingBranchApi(snapshot);
    const { result } = controllerFor(api, snapshot);

    await waitFor(() => expect(api.calls).toBe(1));
    // A failed automatic refresh is silent and leaves the cached list intact.
    expect(result.current.state.snapshot?.projects.find((p) => p.id === DEMO_PROJECT_ID)?.branches).toEqual([
      'main',
      'feature/data-panel-2',
      'feature/mobile-adapt',
      'release/v1.4',
    ]);

    let ok = true;
    await act(async () => {
      ok = await result.current.actions.refreshProjectBranches(DEMO_PROJECT_ID, { force: true });
    });
    expect(ok).toBe(false);
    expect(api.calls).toBe(2);
    expect(result.current.state.snapshot?.projects.find((p) => p.id === DEMO_PROJECT_ID)?.branches).toEqual([
      'main',
      'feature/data-panel-2',
      'feature/mobile-adapt',
      'release/v1.4',
    ]);
  });
});
