import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BugDoctorApp } from '../../src/client/App';
import { createDemoSnapshot, DEMO_PROJECT_ID, DEMO_REQ_ID } from '../../src/client/lib/fixtures';
import { MockBugDoctorApi } from '../../src/client/lib/mockApi';

describe('worktree cleanup entry points', () => {
  it('enables cleanup on an accepted bug even when the local merged flag is stale, and asks for confirmation', async () => {
    const snapshot = createDemoSnapshot();
    const bug = snapshot.bugs.find((item) => item.bugId === '7897944701');
    if (!bug?.mr) throw new Error('fixture bug 7897944701 has no MR');
    bug.mr = { ...bug.mr, merged: false };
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
          group: 'accepted',
        }}
        syncHash={false}
      />,
    );

    const row = await screen.findByTestId('bug-row-7897944701');
    const rowCleanup = within(row).getByTestId('cleanup-7897944701');
    expect(rowCleanup).not.toBeDisabled();

    fireEvent.click(rowCleanup);
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog).toHaveTextContent('清理 worktree');
    expect(dialog).toHaveTextContent('远端');
    expect(dialog).toHaveTextContent('fix/bug-7897944701');
    expect(dialog).toHaveTextContent('请确认 MR 已合并');
    expect(dialog).toHaveTextContent('操作不可撤销');

    fireEvent.click(within(dialog).getByTestId('cancel-confirm'));
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());

    fireEvent.click(row);
    const drawer = await screen.findByTestId('bug-drawer');
    expect(within(drawer).getByTestId('drawer-cleanup')).not.toBeDisabled();
    expect(within(drawer).getByTestId('drawer-cleanup')).toHaveTextContent('清理 worktree');
  });

  it('cleans every accepted worktree after one bulk confirmation', async () => {
    const snapshot = createDemoSnapshot();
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
          group: 'accepted',
        }}
        syncHash={false}
      />,
    );

    const bulkButton = await screen.findByTestId('cleanup-all-worktrees');
    expect(bulkButton).toHaveTextContent('清理全部 worktree（2）');
    fireEvent.click(bulkButton);

    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog).toHaveTextContent('清理全部 worktree');
    expect(dialog).toHaveTextContent('2 个已通过 bug');
    expect(dialog).toHaveTextContent('操作不可撤销');
    fireEvent.click(within(dialog).getByTestId('confirm-dialog-action'));

    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByTestId('cleanup-all-worktrees')).not.toBeInTheDocument());
    expect(screen.queryByTestId('cleanup-7897944701')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cleanup-7897944702')).not.toBeInTheDocument();
    await expect(api.getBug('proj-panda:7897944701')).resolves.toMatchObject({ worktree: null });
    await expect(api.getBug('proj-panda:7897944702')).resolves.toMatchObject({ worktree: null });
  });

  it('continues bulk cleanup after one failure and leaves the failed worktree retryable', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    const originalCleanup = api.cleanupWorktree.bind(api);
    api.cleanupWorktree = async (bugKey) => {
      if (bugKey.endsWith(':7897944701')) {
        return { ok: false, bugKey, message: '模拟：worktree 分支不一致' };
      }
      return originalCleanup(bugKey);
    };
    render(
      <BugDoctorApp
        api={api}
        initialSnapshot={snapshot}
        initialRoute={{
          page: 'project',
          projectId: DEMO_PROJECT_ID,
          tab: 'board',
          reqId: DEMO_REQ_ID,
          group: 'accepted',
        }}
        syncHash={false}
      />,
    );

    fireEvent.click(await screen.findByTestId('cleanup-all-worktrees'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('confirm-dialog-action'));

    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByTestId('cleanup-7897944702')).not.toBeInTheDocument());
    expect(screen.getByTestId('cleanup-7897944701')).toBeInTheDocument();
    expect(screen.getByTestId('cleanup-all-worktrees')).toHaveTextContent('清理全部 worktree（1）');
    await expect(api.getBug('proj-panda:7897944701')).resolves.toMatchObject({ worktree: expect.any(String) });
    await expect(api.getBug('proj-panda:7897944702')).resolves.toMatchObject({ worktree: null });
  });
});
