import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BugDoctorApp } from '../../src/client/App';
import { createDemoSnapshot, DEMO_PROJECT_ID, DEMO_REQ_ID } from '../../src/client/lib/fixtures';
import { MockBugDoctorApi } from '../../src/client/lib/mockApi';

describe('<BugDoctorApp /> smoke', () => {
  it('renders the board from a snapshot and auto-refreshes the pending pool exactly once under StrictMode', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    render(
      <StrictMode>
        <BugDoctorApp
          api={api}
          initialSnapshot={snapshot}
          initialRoute={{ page: 'project', projectId: DEMO_PROJECT_ID, tab: 'board', reqId: DEMO_REQ_ID }}
          syncHash={false}
        />
      </StrictMode>,
    );

    expect(await screen.findByRole('heading', { name: '缺陷工作台' })).toBeInTheDocument();
    await waitFor(() => expect(api.pendingRefreshCount).toBe(1));
    expect(screen.getByTestId('bug-row-7897944646')).toBeInTheDocument();
    expect(screen.getByText('5 个已修复，3 个等你验收')).toBeInTheDocument();
    expect(screen.getByTestId('group-tab-acceptance')).toHaveAttribute('aria-selected', 'true');

    // A row click opens the acceptance drawer with the native radio group, default unselected.
    fireEvent.click(screen.getByText('报表分页错位'));
    const drawer = await screen.findByTestId('bug-drawer');
    expect(drawer).toBeInTheDocument();
    expect(screen.getByTestId('accept-submit')).toBeDisabled();
    expect(screen.getByTestId('accept-radio-accepted')).not.toBeChecked();
    expect(screen.getByTestId('accept-radio-rejected')).not.toBeChecked();
  });

  it('renders the project list and opens a project board via its title button', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    render(
      <StrictMode>
        <BugDoctorApp api={api} initialSnapshot={snapshot} initialRoute={{ page: 'projects' }} syncHash={false} />
      </StrictMode>,
    );
    expect(await screen.findByRole('heading', { name: 'Bug 医生' })).toBeInTheDocument();
    expect(screen.getByTestId('project-card-panda-claw-web')).toBeInTheDocument();
    expect(screen.getByTestId('project-card-web-monitor')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'panda-claw-web' }));
    expect(await screen.findByRole('heading', { name: '缺陷工作台' })).toBeInTheDocument();
    await waitFor(() => expect(api.pendingRefreshCount).toBe(1));
  });
});
