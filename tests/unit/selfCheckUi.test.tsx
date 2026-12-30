import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BugDoctorApp } from '../../src/client/App';
import { resolveSelfCheckDialogInfo } from '../../src/client/components/SelfCheckPromptDialog';
import {
  createDemoSnapshot,
  DEMO_BUG_SELF_CHECK_PROMPT,
  DEMO_BUILTIN_SELF_CHECK_PROMPT,
  DEMO_PROJECT_ID,
  DEMO_PROJECT_SELF_CHECK_PROMPT,
  DEMO_REQ_ID,
} from '../../src/client/lib/fixtures';
import { MockBugDoctorApi } from '../../src/client/lib/mockApi';
import type { AppRoute } from '../../src/client/lib/route';

const board = (group: 'pending' | 'fixing' | 'acceptance'): Extract<AppRoute, { page: 'project' }> => ({
  page: 'project',
  projectId: DEMO_PROJECT_ID,
  tab: 'board',
  reqId: DEMO_REQ_ID,
  group,
});

function renderApp(api: MockBugDoctorApi, snapshot: ReturnType<typeof createDemoSnapshot>, route: AppRoute) {
  return render(<BugDoctorApp api={api} initialSnapshot={snapshot} initialRoute={route} syncHash={false} />);
}

describe('self-check dialog default resolution', () => {
  it('uses the project prompt for manual, the last bug snapshot for rework/continue, and only then falls back to the project prompt', () => {
    const snapshot = createDemoSnapshot();
    const project = snapshot.projects.find((item) => item.id === DEMO_PROJECT_ID)!;
    project.selfCheckPrompt = '项目当前值';
    const bug = snapshot.bugs.find((item) => item.bugId === '7897944820')!;
    bug.selfCheckPrompt = '中断前快照';

    expect(resolveSelfCheckDialogInfo(snapshot, { kind: 'manual', bugKey: bug.bugKey })?.initialPrompt).toBe(
      '项目当前值',
    );
    expect(
      resolveSelfCheckDialogInfo(snapshot, { kind: 'rework', bugKey: bug.bugKey, feedback: '还不行' })?.initialPrompt,
    ).toBe('中断前快照');
    expect(
      resolveSelfCheckDialogInfo(snapshot, { kind: 'continue', bugKey: bug.bugKey, note: '继续' })?.initialPrompt,
    ).toBe('中断前快照');

    bug.selfCheckPrompt = null;
    expect(
      resolveSelfCheckDialogInfo(snapshot, { kind: 'rework', bugKey: bug.bugKey, feedback: '还不行' })?.initialPrompt,
    ).toBe('项目当前值');
  });
});

describe('self-check prompt dialogs', () => {
  it('project dialog prefills the global prompt, enables saving only after an edit, and persists a project override', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    render(
      <BugDoctorApp
        api={api}
        initialSnapshot={snapshot}
        initialRoute={{ page: 'projects' }}
        initialDialog={{ kind: 'self-check', target: { kind: 'project', projectId: 'proj-data' } }}
        syncHash={false}
      />,
    );
    const dialog = await screen.findByTestId('project-self-check-dialog');
    expect(dialog).toHaveTextContent('继承全局');
    const textarea = within(dialog).getByTestId('self-check-textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe(DEMO_BUILTIN_SELF_CHECK_PROMPT);
    const save = within(dialog).getByTestId('save-project-self-check');
    expect(save).toBeDisabled();

    const edited = `${DEMO_BUILTIN_SELF_CHECK_PROMPT}\n\n8. 项目补充：检查导出页。`;
    fireEvent.change(textarea, { target: { value: edited } });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    await waitFor(() => expect(screen.queryByTestId('project-self-check-dialog')).not.toBeInTheDocument());
    expect(api.getCurrentSnapshot().projects.find((p) => p.id === 'proj-data')).toMatchObject({
      selfCheckPrompt: edited,
      selfCheckPromptIsCustom: true,
    });
  });

  it('custom project dialog can restore global inheritance', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    render(
      <BugDoctorApp
        api={api}
        initialSnapshot={snapshot}
        initialRoute={{ page: 'projects' }}
        initialDialog={{ kind: 'self-check', target: { kind: 'project', projectId: DEMO_PROJECT_ID } }}
        syncHash={false}
      />,
    );
    const dialog = await screen.findByTestId('project-self-check-dialog');
    expect(dialog).toHaveTextContent('项目自定义');
    expect((within(dialog).getByTestId('self-check-textarea') as HTMLTextAreaElement).value).toBe(
      DEMO_PROJECT_SELF_CHECK_PROMPT,
    );
    fireEvent.click(within(dialog).getByTestId('restore-project-self-check'));
    await waitFor(() => expect(screen.queryByTestId('project-self-check-dialog')).not.toBeInTheDocument());
    expect(api.getCurrentSnapshot().projects.find((p) => p.id === DEMO_PROJECT_ID)).toMatchObject({
      selfCheckPrompt: DEMO_BUILTIN_SELF_CHECK_PROMPT,
      selfCheckPromptIsCustom: false,
    });
  });

  it('manual fix opens the prompt dialog first, then starts with the edited prompt', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    renderApp(api, snapshot, board('pending'));
    fireEvent.click(await screen.findByTestId('start-fix-7897944705'));
    const dialog = await screen.findByTestId('bug-self-check-dialog');
    const textarea = within(dialog).getByTestId('self-check-textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe(DEMO_PROJECT_SELF_CHECK_PROMPT);
    expect(dialog).toHaveTextContent('立即诊治');
    expect(dialog).toHaveTextContent('默认：项目自检 · 当前生效');

    fireEvent.change(textarea, { target: { value: '手动修改后的自检提示词' } });
    fireEvent.click(within(dialog).getByTestId('confirm-self-check'));

    await waitFor(() => expect(screen.queryByTestId('bug-self-check-dialog')).not.toBeInTheDocument());
    const snap = api.getCurrentSnapshot();
    const bug = [...snap.bugs, ...Object.values(snap.pendingPool).flat()].find((b) => b.bugId === '7897944705');
    expect(bug).toMatchObject({ status: 'fixing', selfCheckPrompt: '手动修改后的自检提示词' });
  });

  it('rejection feedback opens the rework dialog and confirms with the edited prompt', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    renderApp(api, snapshot, {
      ...board('acceptance'),
      bugKey: 'proj-panda:7897944646',
    });
    const acceptForm = await screen.findByTestId('accept-form');
    fireEvent.click(within(acceptForm).getByRole('radio', { name: '验收不通过' }));
    fireEvent.change(within(acceptForm).getByTestId('accept-feedback'), { target: { value: '仍然错位' } });
    fireEvent.click(within(acceptForm).getByTestId('accept-submit'));

    const dialog = await screen.findByTestId('bug-self-check-dialog');
    expect(dialog).toHaveTextContent('返工');
    expect(dialog).toHaveTextContent('仍然错位');
    expect(dialog).toHaveTextContent('默认：上一次的 Bug 自检提示词');
    expect((within(dialog).getByTestId('self-check-textarea') as HTMLTextAreaElement).value).toBe(
      DEMO_BUG_SELF_CHECK_PROMPT,
    );
    fireEvent.change(within(dialog).getByTestId('self-check-textarea'), { target: { value: '返工专用提示词' } });
    fireEvent.click(within(dialog).getByTestId('confirm-self-check'));

    await waitFor(() => expect(screen.queryByTestId('bug-self-check-dialog')).not.toBeInTheDocument());
    await expect(api.getBug('proj-panda:7897944646')).resolves.toMatchObject({
      status: 'fixing',
      acceptanceStatus: 'rejected',
      selfCheckPrompt: '返工专用提示词',
    });
  });

  it('interrupted bug continues with its pre-interruption snapshot and allows switching to the project value', async () => {
    const snapshot = createDemoSnapshot();
    const bug = snapshot.bugs.find((item) => item.bugId === '7897944820')!;
    bug.status = 'interrupted';
    bug.statusDetail = '用户终止';
    bug.selfCheckPrompt = '中断前保存的 bug 快照';
    snapshot.projects.find((p) => p.id === DEMO_PROJECT_ID)!.selfCheckPrompt = '项目现在的新值';
    const api = new MockBugDoctorApi(snapshot);
    renderApp(api, snapshot, {
      ...board('fixing'),
      bugKey: bug.bugKey,
    });
    fireEvent.click(await screen.findByTestId('continue-fix'));
    const dialog = await screen.findByTestId('bug-self-check-dialog');
    const textarea = within(dialog).getByTestId('self-check-textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('中断前保存的 bug 快照');
    expect(dialog).toHaveTextContent('上一次保存的 Bug 自检快照');

    fireEvent.click(within(dialog).getByTestId('use-project-current-self-check'));
    expect(textarea.value).toBe('项目现在的新值');
    fireEvent.change(textarea, { target: { value: '续修修改后的提示词' } });
    fireEvent.click(within(dialog).getByTestId('confirm-self-check'));
    await waitFor(() => expect(screen.queryByTestId('bug-self-check-dialog')).not.toBeInTheDocument());
    await expect(api.getBug(bug.bugKey)).resolves.toMatchObject({
      status: 'fixing',
      selfCheckPrompt: '续修修改后的提示词',
    });
  });

  it('settings section edits and restores the global prompt', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    renderApp(api, snapshot, { page: 'settings' });
    const card = await screen.findByTestId('settings-card-self-check');
    const textarea = within(card).getByTestId('global-self-check-prompt') as HTMLTextAreaElement;
    expect(textarea.value).toBe(DEMO_BUILTIN_SELF_CHECK_PROMPT);
    expect(within(card).getByTestId('restore-builtin-self-check')).toBeDisabled();

    fireEvent.change(textarea, { target: { value: '全局自定义自检提示词' } });
    fireEvent.click(within(card).getByTestId('save-global-self-check'));
    await waitFor(() => expect(api.getCurrentSnapshot().settings.globalSelfCheckPrompt).toBe('全局自定义自检提示词'));
    expect(api.getCurrentSnapshot().settings.globalSelfCheckPromptIsCustom).toBe(true);
    expect(within(card).getByTestId('restore-builtin-self-check')).toBeEnabled();

    fireEvent.click(within(card).getByTestId('restore-builtin-self-check'));
    await waitFor(() => expect(api.getCurrentSnapshot().settings.globalSelfCheckPromptIsCustom).toBe(false));
    expect((within(card).getByTestId('global-self-check-prompt') as HTMLTextAreaElement).value).toBe(
      DEMO_BUILTIN_SELF_CHECK_PROMPT,
    );
  });

  it('global editor follows another saved value while clean, but keeps a dirty draft', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    renderApp(api, snapshot, { page: 'settings' });
    const card = await screen.findByTestId('settings-card-self-check');
    const textarea = within(card).getByTestId('global-self-check-prompt') as HTMLTextAreaElement;

    await api.setSettings({ globalSelfCheckPrompt: '另一端保存的全局提示词' });
    await waitFor(() => expect(textarea.value).toBe('另一端保存的全局提示词'));

    fireEvent.change(textarea, { target: { value: '本地尚未保存的草稿' } });
    await api.setSettings({ globalSelfCheckPrompt: '另一边又保存了一版' });
    await waitFor(() => expect(api.getCurrentSnapshot().settings.globalSelfCheckPrompt).toBe('另一边又保存了一版'));
    expect(textarea.value).toBe('本地尚未保存的草稿');
  });

  it('keeps a just-saved global prompt when the saved RPC returns before its snapshot frame arrives', async () => {
    const snapshot = createDemoSnapshot();
    const base = new MockBugDoctorApi(snapshot);
    type Listener = Parameters<MockBugDoctorApi['watchSnapshot']>[1];
    let holding = false;
    let sink: Listener | null = null;
    const pending: Parameters<Listener>[0][] = [];
    const delayed = new Proxy(base, {
      get(target, property) {
        if (property === 'watchSnapshot') {
          return (signal: AbortSignal, onFrame: Listener) =>
            target.watchSnapshot(signal, (frame) => {
              sink = onFrame;
              if (holding) pending.push(frame);
              else onFrame(frame);
            });
        }
        if (property === 'setSettings') {
          return async (patch: Parameters<MockBugDoctorApi['setSettings']>[0]) => {
            holding = true;
            try {
              return await target.setSettings(patch);
            } finally {
              holding = false;
            }
          };
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as MockBugDoctorApi;

    renderApp(delayed, snapshot, { page: 'settings' });
    const card = await screen.findByTestId('settings-card-self-check');
    const textarea = within(card).getByTestId('global-self-check-prompt') as HTMLTextAreaElement;
    const savedText = 'RPC 已保存但快照还在路上的全局提示词';
    fireEvent.change(textarea, { target: { value: savedText } });
    fireEvent.click(within(card).getByTestId('save-global-self-check'));
    await screen.findByText('全局自检提示词已保存');
    expect(textarea.value).toBe(savedText);
    expect(pending.length).toBeGreaterThan(0);

    act(() => {
      for (const frame of pending.splice(0)) sink?.(frame);
    });
    await waitFor(() => expect(textarea.value).toBe(savedText));
    expect(delayed.getCurrentSnapshot().settings.globalSelfCheckPrompt).toBe(savedText);
  });
});
