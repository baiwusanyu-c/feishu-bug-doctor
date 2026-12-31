import { beforeEach, describe, expect, it } from 'vitest';
import { MockBugDoctorApi } from '../../src/client/lib/mockApi';
import {
  createDemoSnapshot,
  DEMO_BUG_SELF_CHECK_PROMPT,
  DEMO_BUG_KEY,
  DEMO_BUILTIN_SELF_CHECK_PROMPT,
  DEMO_PROJECT_ID,
  DEMO_PROJECT_SELF_CHECK_PROMPT,
  DEMO_REQ_ID,
  DEMO_RUN_KEY,
} from '../../src/client/lib/fixtures';
import { BugDoctorApiError } from '../../src/client/types';

describe('MockBugDoctorApi (the stateful contract used by Storybook/Playwright)', () => {
  let api: MockBugDoctorApi;
  beforeEach(() => {
    api = new MockBugDoctorApi();
  });

  it('emits the current snapshot on subscribe and stops after abort', async () => {
    const controller = new AbortController();
    const frames: number[] = [];
    await api.watchSnapshot(controller.signal, (frame) => frames.push(frame.rev));
    expect(frames).toEqual([1]);
    controller.abort();
    await api.refreshPending(DEMO_REQ_ID);
    expect(frames).toEqual([1]);
  });

  it('refreshPending refreshes the pool without creating a run', async () => {
    const before = api.getCurrentSnapshot();
    const result = await api.refreshPending(DEMO_REQ_ID);
    expect(result.pending.map((bug) => bug.bugId)).toEqual(['7897944705', '7897944713', '7897944726']);
    expect(result.syncedAt).toBeTruthy();
    const after = api.getCurrentSnapshot();
    expect(after.runs).toHaveLength(before.runs.length);
    expect(after.pendingPool[DEMO_REQ_ID]).toHaveLength(3);
    expect(after.rev).toBeGreaterThan(before.rev);
  });

  it('startManualFix takes a pending bug out of the pool, creates a manual run and moves it to fixing', async () => {
    const result = await api.startManualFix('proj-panda:7897944705');
    expect(result.runKey).toMatch(/^712374811@\d{4}-\d{2}-\d{2}#manual-1$/);
    expect(result.status).toBe('fixing');
    const snap = api.getCurrentSnapshot();
    expect(snap.pendingPool[DEMO_REQ_ID]?.map((bug) => bug.bugId)).toEqual(['7897944713', '7897944726']);
    const bug = snap.bugs.find((item) => item.bugId === '7897944705')!;
    expect(bug.status).toBe('fixing');
    expect(bug.runKey).toBe(result.runKey);
    expect(bug.worktree).toContain('wt-bug-7897944705');
    expect(bug.branch).toBe('fix/bug-7897944705');
    const run = snap.runs.find((item) => item.runKey === result.runKey)!;
    expect(run.trigger).toBe('manual');
    expect(run.requirementId).toBe(DEMO_REQ_ID);
    expect(run.counts.totalFetched).toBe(1);
  });

  it('accept writes accepted, increments accepted counts and simulates the Feishu transition', async () => {
    const before = api.getCurrentSnapshot();
    const beforeRun = before.runs.find((run) => run.runKey === DEMO_RUN_KEY)!;
    const result = await api.accept(DEMO_BUG_KEY);
    expect(result.bug.acceptanceStatus).toBe('accepted');
    expect(result.bug.status).toBe('completed');
    expect(result.bug.feishuState?.to).toBe('待验证');
    expect(result.transition?.ok).toBe(true);
    const afterRun = api.getCurrentSnapshot().runs.find((run) => run.runKey === DEMO_RUN_KEY)!;
    expect(afterRun.counts.awaitingAcceptance).toBe(beforeRun.counts.awaitingAcceptance - 1);
    expect(afterRun.counts.accepted).toBe(beforeRun.counts.accepted + 1);
    const after = await api.getBug(DEMO_BUG_KEY);
    expect(after.acceptedAt).toBeTruthy();
    expect(after.phases.at(-1)?.title).toBe('验收通过');
  });

  it('retrying a failed Feishu transition succeeds without accepting twice', async () => {
    const bug402 = 'proj-panda:7897944702';
    const before = await api.getBug(bug402);
    expect(before.feishuState?.failed).toBe(true);
    const beforeRun = api.getCurrentSnapshot().runs.find((run) => run.runKey === DEMO_RUN_KEY)!;
    const result = await api.accept(bug402);
    expect(result.bug.feishuState?.failed).toBe(false);
    expect(result.bug.acceptanceStatus).toBe('accepted');
    const afterRun = api.getCurrentSnapshot().runs.find((run) => run.runKey === DEMO_RUN_KEY)!;
    expect(afterRun.counts.accepted).toBe(beforeRun.counts.accepted);
    expect(afterRun.counts.awaitingAcceptance).toBe(beforeRun.counts.awaitingAcceptance);
  });

  it('reject requires feedback, bumps rework_count and starts a manual rework run', async () => {
    const bugKey = 'proj-panda:7897944788';
    await expect(api.reject(bugKey, '   ')).rejects.toMatchObject({ code: 'invalid_feedback' });
    const before = await api.getBug(bugKey);
    const bug = await api.reject(bugKey, 'A4 打印右侧被裁掉');
    expect(bug.acceptanceStatus).toBe('rejected');
    expect(bug.acceptanceFeedback).toBe('A4 打印右侧被裁掉');
    expect(bug.status).toBe('fixing');
    expect(bug.reworkCount).toBe(before.reworkCount + 1);
    expect(bug.runKey).toContain('#manual-');
    const snap = api.getCurrentSnapshot();
    const run = snap.runs.find((item) => item.runKey === bug.runKey)!;
    expect(run.trigger).toBe('rework');
    expect(await api.getBug(bugKey)).toMatchObject({ acceptanceStatus: 'rejected', status: 'fixing' });
  });

  it('addSupplement reuses the worktree, increments rework and clears not_completed state', async () => {
    const bugKey = 'proj-panda:7897944901';
    await expect(api.addSupplement(bugKey, '')).rejects.toMatchObject({ code: 'invalid_note' });
    const before = await api.getBug(bugKey);
    const bug = await api.addSupplement(bugKey, '在 Chrome 1440 下可复现');
    expect(bug.status).toBe('fixing');
    expect(bug.reworkCount).toBe(before.reworkCount + 1);
    expect(bug.supplementNote).toBe('在 Chrome 1440 下可复现');
    expect(bug.worktree).toBe(before.worktree);
    expect(bug.reasonCode).toBeNull();
    expect(api.getCurrentSnapshot().runs[0]?.trigger).toBe('manual');
  });

  it('ignore moves a pending bug out of the pool and unignore puts it back', async () => {
    const bugKey = 'proj-panda:7897944713';
    const ignored = await api.setIgnore(bugKey, true);
    expect(ignored.ignored).toBe(true);
    expect(api.getCurrentSnapshot().pendingPool[DEMO_REQ_ID]?.map((bug) => bug.bugId)).not.toContain('7897944713');
    expect(api.getCurrentSnapshot().bugs.find((bug) => bug.bugId === '7897944713')?.ignored).toBe(true);
    const restored = await api.setIgnore(bugKey, false);
    expect(restored.ignored).toBe(false);
    expect(api.getCurrentSnapshot().pendingPool[DEMO_REQ_ID]?.map((bug) => bug.bugId)).toContain('7897944713');
    expect(api.getCurrentSnapshot().bugs.some((bug) => bug.bugId === '7897944713')).toBe(false);
  });

  it('cleanupWorktree is gated on accepted and works even when the local merged flag is stale', async () => {
    const waiting = await api.cleanupWorktree(DEMO_BUG_KEY);
    expect(waiting.ok).toBe(false);
    const acceptedStale = 'proj-panda:7897944701';
    const snapshot = createDemoSnapshot();
    const acceptedBug = snapshot.bugs.find((bug) => bug.bugKey === acceptedStale);
    if (!acceptedBug?.mr) throw new Error('fixture bug has no MR');
    acceptedBug.mr = { ...acceptedBug.mr, merged: false };
    const staleApi = new MockBugDoctorApi(snapshot);
    const before = await staleApi.getBug(acceptedStale);
    const result = await staleApi.cleanupWorktree(acceptedStale);
    expect(result.ok).toBe(true);
    const after = await staleApi.getBug(acceptedStale);
    expect(after.worktree).toBeNull();
    expect(after.branch).toBe(before.branch);
  });

  it('validates and updates the requirement development branch', async () => {
    await expect(api.updateRequirement(DEMO_REQ_ID, { developmentBranch: 'feature/does-not-exist' })).rejects.toSatisfy(
      (error: unknown) => error instanceof BugDoctorApiError && error.code === 'branch_not_found',
    );
    const req = await api.updateRequirement(DEMO_REQ_ID, { developmentBranch: 'release/v1.4' });
    expect(req.developmentBranch).toBe('release/v1.4');
    expect(
      (await api.getCurrentSnapshot()).requirements.find((item) => item.id === DEMO_REQ_ID)?.developmentBranch,
    ).toBe('release/v1.4');
  });

  it('refreshProjectBranches discovers a newly created remote branch and emits a snapshot', async () => {
    const before = api.getCurrentSnapshot();
    expect(before.projects.find((p) => p.id === DEMO_PROJECT_ID)?.branches).not.toContain('dev-v2.8');

    const refreshed = await api.refreshProjectBranches(DEMO_PROJECT_ID);
    expect(refreshed.branches).toContain('dev-v2.8');
    expect(refreshed.branchesSyncedAt).toBeTruthy();
    expect(api.branchRefreshCount).toBe(1);
    expect(api.getCurrentSnapshot().projects.find((p) => p.id === DEMO_PROJECT_ID)?.branches).toContain('dev-v2.8');
    await expect(api.refreshProjectBranches('missing')).rejects.toMatchObject({ code: 'not_found' });

    // Only the demo project's remote fixture gains dev-v2.8; other projects just refresh metadata.
    const other = await api.refreshProjectBranches('proj-data');
    expect(other.branches).toEqual(['main', 'feature/report-filter']);
    expect(other.branchesSyncedAt).toBeTruthy();
    expect(api.branchRefreshCount).toBe(2);
  });

  it('imports demands from URL or ID and rejects duplicates / bad input', async () => {
    await expect(api.importRequirement(DEMO_PROJECT_ID, { url: 'no id here' })).rejects.toMatchObject({
      code: 'invalid_requirement',
    });
    const created = await api.importRequirement(DEMO_PROJECT_ID, {
      url: 'https://project.feishu.cn/chapanda/story/detail/712374966',
    });
    expect(created.workItemId).toBe('712374966');
    expect(created.developmentBranch).toBe('main');
    await expect(api.importRequirement(DEMO_PROJECT_ID, { workItemId: '712374966' })).rejects.toMatchObject({
      code: 'duplicate',
    });
    const remote = await api.loadMyRequirements(DEMO_PROJECT_ID);
    expect(remote.find((item) => item.workItemId === '712374966')?.alreadyImported).toBe(true);
    expect(remote.find((item) => item.workItemId === '712374977')?.alreadyImported).toBe(false);
  });

  it('creates, toggles and deletes trigger rules', async () => {
    const trigger = await api.upsertTrigger(DEMO_REQ_ID, {
      mode: 'cron',
      expr: '30 2 * * *',
      timezone: 'Asia/Shanghai',
      enabled: true,
    });
    expect(trigger.nextFire).toBeTruthy();
    expect(trigger.id).toMatch(/^trg-/);
    const paused = await api.toggleTrigger(trigger.id, false);
    expect(paused.enabled).toBe(false);
    expect(paused.nextFire).toBeNull();
    await api.deleteTrigger(trigger.id);
    expect((await api.getCurrentSnapshot()).triggers.some((item) => item.id === trigger.id)).toBe(false);
    await expect(
      api.upsertTrigger(DEMO_REQ_ID, { mode: 'cron', expr: 'bad', timezone: 'Asia/Shanghai' }),
    ).rejects.toMatchObject({
      code: 'invalid_trigger',
    });
  });

  it('saves credentials without echoing values and verifies configured ones', async () => {
    const settings = await api.saveCredential('feishuMcpToken', 'secret-value-9876', 'dsh');
    expect(settings.credentials.feishuMcpToken).toMatchObject({
      configured: true,
      tail: '9876',
      verifyStatus: 'unverified',
    });
    expect(JSON.stringify(api.getCurrentSnapshot())).not.toContain('secret-value-9876');
    const verified = await api.verifyFeishu();
    expect(verified.ok).toBe(true);
    expect(verified.spaces?.length).toBe(3);
    const cleared = await api.clearCredential('feishuMcpToken');
    expect(cleared.credentials.feishuMcpToken.configured).toBe(false);
    expect((await api.verifyFeishu()).ok).toBe(false);
  });

  it('validates settings and persists them', async () => {
    await expect(api.setSettings({ concurrency: 99 })).rejects.toMatchObject({ code: 'invalid_settings' });
    await expect(api.setSettings({ doctorLogDir: '../escape' })).rejects.toMatchObject({ code: 'invalid_settings' });
    const next = await api.setSettings({ concurrency: 8, selfCheckMaxRounds: 4, doctorLogDir: '.bug-log' });
    expect(next).toMatchObject({ concurrency: 8, selfCheckMaxRounds: 4, doctorLogDir: '.bug-log' });
    expect((await api.getSettings()).concurrency).toBe(8);
  });

  it('mock self-check prompts follow the same inheritance and snapshot rules as the host', async () => {
    const initial = api.getCurrentSnapshot();
    expect(initial.settings).toMatchObject({
      globalSelfCheckPrompt: DEMO_BUILTIN_SELF_CHECK_PROMPT,
      globalSelfCheckPromptIsCustom: false,
    });
    expect(initial.projects.find((p) => p.id === DEMO_PROJECT_ID)).toMatchObject({
      selfCheckPrompt: DEMO_PROJECT_SELF_CHECK_PROMPT,
      selfCheckPromptIsCustom: true,
    });
    expect(initial.projects.find((p) => p.id === 'proj-data')).toMatchObject({
      selfCheckPrompt: DEMO_BUILTIN_SELF_CHECK_PROMPT,
      selfCheckPromptIsCustom: false,
    });

    await api.setSettings({ globalSelfCheckPrompt: '全局新清单' });
    let snap = api.getCurrentSnapshot();
    expect(snap.projects.find((p) => p.id === 'proj-data')?.selfCheckPrompt).toBe('全局新清单');
    expect(snap.projects.find((p) => p.id === DEMO_PROJECT_ID)?.selfCheckPrompt).toBe(DEMO_PROJECT_SELF_CHECK_PROMPT);

    const custom = await api.updateProjectConfig('proj-data', { selfCheckPrompt: '项目新清单' });
    expect(custom).toMatchObject({ selfCheckPrompt: '项目新清单', selfCheckPromptIsCustom: true });
    const inherited = await api.updateProjectConfig('proj-data', { selfCheckPrompt: null });
    expect(inherited).toMatchObject({ selfCheckPrompt: '全局新清单', selfCheckPromptIsCustom: false });
    await expect(api.updateProjectConfig('proj-data', { selfCheckPrompt: '   ' })).rejects.toMatchObject({
      code: 'invalid_settings',
    });

    await api.startManualFix('proj-panda:7897944705', undefined, '手动新清单');
    let bug = await api.getBug('proj-panda:7897944705');
    expect(bug.selfCheckPrompt).toBe('手动新清单');

    await api.reject('proj-panda:7897944788', '再改一版');
    bug = await api.getBug('proj-panda:7897944788');
    expect(bug.selfCheckPrompt).toBe(DEMO_BUG_SELF_CHECK_PROMPT);

    const interruptedBug = 'proj-panda:7897944812';
    await api.startManualFix(interruptedBug, undefined, '中断快照');
    await api.abortFix(interruptedBug);
    await api.setSettings({ globalSelfCheckPrompt: '项目之外的全局新值' });
    await api.updateProjectConfig(DEMO_PROJECT_ID, { selfCheckPrompt: '项目后来改的值' });
    bug = await api.addSupplement(interruptedBug, '继续');
    expect(bug.selfCheckPrompt).toBe('中断快照');
    snap = api.getCurrentSnapshot();
    expect(snap.runs.length).toBeGreaterThan(initial.runs.length);
  });

  it('mock not_completed retry reuses the last bug snapshot instead of the project prompt', async () => {
    const snapshot = createDemoSnapshot();
    snapshot.bugs.find((bug) => bug.bugId === '7897944901')!.selfCheckPrompt = '旧无法修复快照';
    snapshot.projects.find((project) => project.id === DEMO_PROJECT_ID)!.selfCheckPrompt = '项目后来改的清单';
    const local = new MockBugDoctorApi(snapshot);
    const bug = await local.addSupplement('proj-panda:7897944901', '补充真机复现步骤');
    expect(bug.selfCheckPrompt).toBe('旧无法修复快照');
  });

  it('serves structured doctor logs from the same snapshot', async () => {
    const result = await api.readDoctorLog(
      DEMO_PROJECT_ID,
      '.doctor-log/2026-12-23_id_712374811/completed/bug_id_7897944646.json',
    );
    const parsed = JSON.parse(result.content) as Record<string, unknown>;
    expect(parsed.bug_id).toBe('7897944646');
    expect(parsed.development_branch).toBe('feature/data-panel-2');
    expect(parsed.acceptance_status).toBeNull();
    const dir = await api.readDoctorLog(DEMO_PROJECT_ID, '.doctor-log/2026-12-23_id_712374811/');
    expect(dir.isDirectory).toBe(true);
    expect(dir.entries?.length).toBeGreaterThan(0);
  });
});
