import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BugDoctorApp } from '../../src/client/App';
import { createDemoSnapshot, DEMO_PROJECT_ID } from '../../src/client/lib/fixtures';
import { MockBugDoctorApi } from '../../src/client/lib/mockApi';
import { BugDoctorApiError, type Project } from '../../src/client/types';

function renderRequirements(api: MockBugDoctorApi, snapshot: ReturnType<typeof createDemoSnapshot>) {
  render(
    <BugDoctorApp
      api={api}
      initialSnapshot={snapshot}
      initialRoute={{ page: 'project', projectId: DEMO_PROJECT_ID, tab: 'requirements' }}
      syncHash={false}
    />,
  );
}

describe('requirements branch picker', () => {
  it('always includes the project default branch and the requirement branch, without duplicates', async () => {
    const snapshot = createDemoSnapshot();
    const project = snapshot.projects.find((item) => item.id === DEMO_PROJECT_ID)!;
    project.defaultBranch = 'trunk';
    project.branches = ['release/v1.4', 'release/v1.4'];
    snapshot.rev += 1;
    const api = new MockBugDoctorApi(snapshot);
    renderRequirements(api, snapshot);

    const card = await screen.findByTestId('requirement-card-712374811');
    fireEvent.pointerDown(within(card).getByRole('combobox'), {
      button: 0,
      pointerType: 'mouse',
      clientX: 0,
      clientY: 0,
    });
    for (const branch of ['trunk', 'release/v1.4', 'feature/data-panel-2']) {
      expect(await screen.findByRole('option', { name: branch, hidden: true })).toBeInTheDocument();
    }
    const labels = screen
      .getAllByRole('option', { hidden: true })
      .map((option) => option.textContent?.trim())
      .filter((label): label is string => Boolean(label));
    expect(labels.filter((label) => label === 'trunk')).toHaveLength(1);
    expect(labels.filter((label) => label === 'release/v1.4')).toHaveLength(1);
    expect(labels.filter((label) => label === 'feature/data-panel-2')).toHaveLength(1);
  });

  it('refreshes when the dropdown opens and forces a remote read from the footer action', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    renderRequirements(api, snapshot);
    await waitFor(() => expect(api.branchRefreshCount).toBe(1));

    const card = await screen.findByTestId('requirement-card-712374811');
    const combo = within(card).getByRole('combobox');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 20_000);
    try {
      fireEvent.pointerDown(combo, { button: 0, pointerType: 'mouse', clientX: 0, clientY: 0 });
      await waitFor(() => expect(api.branchRefreshCount).toBe(2));
      expect(await screen.findByRole('option', { name: 'dev-v2.8', hidden: true })).toBeInTheDocument();
      // Automatic and open-triggered refreshes stay silent; only the manual action toasts.
      expect(screen.queryByText('分支列表已更新', { exact: true })).not.toBeInTheDocument();

      const refresh = screen.getByTestId(`refresh-branches-${DEMO_PROJECT_ID}`);
      expect(refresh).toHaveAttribute('aria-label', '手动更新分支列表');
      expect(refresh).toHaveTextContent('手动更新');
      fireEvent.click(refresh);
      await waitFor(() => expect(api.branchRefreshCount).toBe(3));
      expect(await screen.findByText('分支列表已更新', { exact: true })).toBeInTheDocument();
      expect(await screen.findByText('已同步 5 个远端分支。', { exact: true })).toBeInTheDocument();
    } finally {
      clock.mockRestore();
    }
  });

  it('shows the refreshing state and disables the footer action while a refresh is in flight', async () => {
    class GatedBranchApi extends MockBugDoctorApi {
      release!: () => void;
      gate = new Promise<void>((resolve) => {
        this.release = resolve;
      });
      override async refreshProjectBranches(projectId: string): Promise<Project> {
        await this.gate;
        return super.refreshProjectBranches(projectId);
      }
    }
    const snapshot = createDemoSnapshot();
    const api = new GatedBranchApi(snapshot);
    renderRequirements(api, snapshot);

    const card = await screen.findByTestId('requirement-card-712374811');
    fireEvent.pointerDown(within(card).getByRole('combobox'), {
      button: 0,
      pointerType: 'mouse',
      clientX: 0,
      clientY: 0,
    });
    const refresh = screen.getByTestId(`refresh-branches-${DEMO_PROJECT_ID}`);
    await waitFor(() => expect(refresh).toBeDisabled());
    expect(refresh).toHaveTextContent('更新中…');

    await act(async () => {
      api.release();
      await Promise.resolve();
    });
    await waitFor(() => expect(refresh).not.toBeDisabled());
    expect(refresh).toHaveTextContent('手动更新');
  });

  it('keeps automatic refresh failures silent and surfaces manual failures while keeping the cached list', async () => {
    class FailingBranchApi extends MockBugDoctorApi {
      calls = 0;
      override async refreshProjectBranches(): Promise<Project> {
        this.calls += 1;
        throw new BugDoctorApiError('branch_refresh_failed', '远端不可达');
      }
    }
    const snapshot = createDemoSnapshot();
    const api = new FailingBranchApi(snapshot);
    renderRequirements(api, snapshot);
    await waitFor(() => expect(api.calls).toBe(1));
    expect(screen.queryByText('刷新分支列表失败')).not.toBeInTheDocument();

    const card = await screen.findByTestId('requirement-card-712374811');
    fireEvent.pointerDown(within(card).getByRole('combobox'), {
      button: 0,
      pointerType: 'mouse',
      clientX: 0,
      clientY: 0,
    });
    const refresh = screen.getByTestId(`refresh-branches-${DEMO_PROJECT_ID}`);
    fireEvent.click(refresh);
    await waitFor(() => expect(api.calls).toBe(2));
    expect(await screen.findByText('刷新分支列表失败')).toBeInTheDocument();
    expect(screen.getByText('远端不可达')).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'release/v1.4', hidden: true })).toBeInTheDocument();
  });
});
