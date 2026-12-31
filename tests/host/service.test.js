// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestHost, makeDefect, makeTempDir, waitUntil } from './helpers.js';
import { RPC_METHODS } from '../../src/host/rpc.js';
import { BugDoctorService } from '../../src/host/service.js';

const TZ = 'Asia/Shanghai';

describe('BugDoctorService — empty state & settings', () => {
  it('empty snapshot matches the Snapshot contract: rev, settings, 5 unconfigured credentials', async () => {
    const h = await createTestHost({ seedProject: false });
    const snap = h.service.getSnapshot();
    expect(snap).toMatchObject({
      projects: [],
      requirements: [],
      triggers: [],
      runs: [],
      bugs: [],
      pendingPool: {},
      pendingSyncedAt: {},
    });
    expect(Number.isInteger(snap.rev)).toBe(true);
    expect(typeof snap.generatedAt).toBe('string');
    expect(typeof snap.now).toBe('string');
    expect(snap.settings).toMatchObject({
      concurrency: 5,
      selfCheckMaxRounds: 3,
      doctorLogDir: '.doctor-log',
      dataDir: h.dataDir,
      notifyCard: true,
      requireRequirementId: true,
    });
    expect(Object.keys(snap.settings.credentials).sort()).toEqual(
      ['codeupPat', 'feishuBotSecret', 'feishuBotWebhook', 'feishuMcpToken', 'githubPat'].sort(),
    );
    for (const cred of Object.values(snap.settings.credentials)) {
      expect(cred.configured).toBe(false);
      expect(cred.storageMode).toBe('dsh');
      expect(cred.tail).toBeNull();
    }
    expect(snap.settings.globalImportAvailable).toBe(false);
    expect(snap.health).toEqual({});
    // read methods on empty state
    expect(await h.service.listRuns()).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    expect(await h.service.listBugs()).toEqual([]);
    expect(await h.service.listRequirements('nope')).toEqual([]);
    await expect(h.service.getBug('p:1')).rejects.toMatchObject({ code: 'not_found' });
    await expect(h.service.getRun('nope')).rejects.toMatchObject({ code: 'not_found' });
    await expect(h.service.removeProject('nope')).rejects.toMatchObject({ code: 'not_found' });
    await expect(h.service.deleteTrigger('nope')).rejects.toMatchObject({ code: 'not_found' });
    await expect(h.service.abortFix('nope')).rejects.toMatchObject({ code: 'not_found' });
    await expect(h.service.getRun('')).rejects.toBeTruthy();
  });

  it('setSettings validates ranges / log dir and persists', async () => {
    const h = await createTestHost({ seedProject: false });
    for (const bad of [
      { concurrency: 0 },
      { concurrency: 21 },
      { concurrency: 1.5 },
      { selfCheckMaxRounds: 0 },
      { selfCheckMaxRounds: 11 },
      { doctorLogDir: '../evil' },
      { doctorLogDir: 'a/b' },
      { doctorLogDir: '' },
      { requireRequirementId: 'false' },
    ]) {
      await expect(h.service.setSettings(bad)).rejects.toMatchObject({ code: 'invalid_settings' });
    }
    const updated = await h.service.setSettings({
      concurrency: 3,
      selfCheckMaxRounds: 2,
      doctorLogDir: '.doctor-log-custom',
      notifyCard: false,
      requireRequirementId: false,
    });
    expect(updated).toMatchObject({
      concurrency: 3,
      selfCheckMaxRounds: 2,
      doctorLogDir: '.doctor-log-custom',
      notifyCard: false,
      requireRequirementId: false,
    });
    expect(updated.savedAt).toBeTruthy();
    // persisted across a reload
    const raw = JSON.parse(await fs.readFile(path.join(h.dataDir, 'data', 'registry.json'), 'utf8'));
    expect(raw.settings).toMatchObject({
      concurrency: 3,
      selfCheckMaxRounds: 2,
      doctorLogDir: '.doctor-log-custom',
      notifyCard: false,
      requireRequirementId: false,
    });
    expect((await h.service.getSettings()).concurrency).toBe(3);
  });

  it('unknown invoke method throws unknown_method; watchSnapshot is explicitly unsupported over RPC', async () => {
    const h = await createTestHost({ seedProject: false });
    await expect(h.service.invoke('nope', [])).rejects.toMatchObject({ code: 'unknown_method' });
    await expect(h.service.invoke('watchSnapshot', [])).rejects.toMatchObject({ code: 'unsupported' });
    expect(RPC_METHODS).not.toContain('watchSnapshot');
    // the invoke switch covers every RPC method name (calling with no args must not be unknown_method)
    for (const method of RPC_METHODS) {
      try {
        await h.service.invoke(method, []);
      } catch (error) {
        expect(error?.code).not.toBe('unknown_method');
        expect(error?.code).not.toBe('unsupported');
      }
    }
  });
});

describe('projects & requirements', () => {
  it('probeProject / addProject / duplicate / updateProjectConfig', async () => {
    const h = await createTestHost({ seedProject: false });
    const probe = await h.service.probeProject(h.repoDir);
    expect(probe).toMatchObject({
      toplevel: h.repoDir,
      title: 'demo-app',
      defaultBranch: 'main',
      remoteHost: 'github.com',
      platform: 'github',
      repo: 'acme/demo-app',
      trellisOk: true,
      trellisVersion: '0.6.17',
      existingProjectId: null,
    });
    expect(probe.branches).toEqual(['main', 'feature/x']);
    await expect(h.service.probeProject('relative/path')).rejects.toMatchObject({ code: 'invalid_path' });

    const project = await h.service.addProject(h.repoDir);
    expect(project.id).toMatch(/^proj-/);
    expect(project.statusMapping).toEqual({ pending: '待处理', processing: '处理中', verifying: '待验证' });
    expect(project.trellisWarnings).toEqual([]);
    await expect(h.service.addProject(h.repoDir)).rejects.toMatchObject({ code: 'duplicate' });
    const probeAgain = await h.service.probeProject(h.repoDir);
    expect(probeAgain.existingProjectId).toBe(project.id);

    // .gitignore got the .doctor-log rule (D8)
    expect(await fs.readFile(path.join(h.repoDir, '.gitignore'), 'utf8')).toContain('.doctor-log/');

    const patched = await h.service.updateProjectConfig(project.id, {
      statusMapping: { pending: '待修复', verifying: '待验证中' },
    });
    expect(patched.statusMapping).toEqual({ pending: '待修复', processing: '处理中', verifying: '待验证中' });
    await expect(h.service.updateProjectConfig(project.id, { statusMapping: { pending: '' } })).rejects.toMatchObject({
      code: 'invalid_args',
    });
    await expect(h.service.updateProjectConfig('nope', {})).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refreshProjectBranches replaces the stale cached list with fresh remote heads, and keeps it when git fails', async () => {
    const h = await createTestHost();
    expect(h.project.branches).toEqual(['main', 'feature/x']);
    expect(h.project.branchesSyncedAt).toBeTruthy();

    // The remote gained dev-v2.8 and dropped feature/x after the project was linked.
    h.git.lsRemoteHeadsResult = ['main', 'dev-v2.8', 'develop'];
    const refreshed = await h.service.invoke('refreshProjectBranches', [h.project.id]);
    expect(refreshed.branches).toEqual(['main', 'dev-v2.8', 'develop']);
    expect(refreshed.branchesSyncedAt).toBeTruthy();
    expect(h.service.getSnapshot().projects.find((p) => p.id === h.project.id).branches).toEqual([
      'main',
      'dev-v2.8',
      'develop',
    ]);

    h.git.lsRemoteHeadsError = new Error('network down');
    await expect(h.service.refreshProjectBranches(h.project.id)).rejects.toMatchObject({
      code: 'branch_refresh_failed',
    });
    // A failed refresh must not wipe the list the UI is showing.
    expect(h.service.getSnapshot().projects.find((p) => p.id === h.project.id).branches).toEqual([
      'main',
      'dev-v2.8',
      'develop',
    ]);
    await expect(h.service.refreshProjectBranches('nope')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refreshProjectBranches validates the id, normalizes heads and shares one in-flight ls-remote', async () => {
    const h = await createTestHost();
    await expect(h.service.refreshProjectBranches('')).rejects.toMatchObject({ code: 'invalid_args' });
    await expect(h.service.refreshProjectBranches('   ')).rejects.toMatchObject({ code: 'invalid_args' });
    await expect(h.service.refreshProjectBranches(undefined)).rejects.toMatchObject({ code: 'invalid_args' });

    h.git.lsRemoteHeadsResult = [' main ', 'main', ' dev-v2.8 ', '', 'dev-v2.8'];
    const original = h.git.lsRemoteHeads.bind(h.git);
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let calls = 0;
    h.git.lsRemoteHeads = async (...args) => {
      calls += 1;
      await gate;
      return original(...args);
    };

    const first = h.service.refreshProjectBranches(h.project.id);
    const second = h.service.invoke('refreshProjectBranches', [h.project.id]);
    await waitUntil(() => calls === 1);
    expect(calls).toBe(1);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a.branches).toEqual(['main', 'dev-v2.8']);
    expect(b.branches).toEqual(['main', 'dev-v2.8']);
    expect(calls).toBe(1);

    // The in-flight entry is cleared once settled, so a later refresh reaches git again.
    const third = await h.service.refreshProjectBranches(h.project.id);
    expect(third.branches).toEqual(['main', 'dev-v2.8']);
    expect(calls).toBe(2);
  });

  it('refreshProjectBranches sanitizes git errors and does not leak tokens', async () => {
    const h = await createTestHost();
    const secret = 'glpat-super-secret-token';
    h.git.lsRemoteHeadsError = new Error(`fatal: unable to access origin (Bearer ${secret})`);
    await expect(h.service.refreshProjectBranches(h.project.id)).rejects.toMatchObject({
      code: 'branch_refresh_failed',
      message: expect.stringContaining('刷新远端分支失败'),
    });
    const raw = await h.service.refreshProjectBranches(h.project.id).catch((error) => error);
    expect(raw.message).not.toContain(secret);
    expect(raw.message).toContain('Bearer ***');
    expect(h.service.getSnapshot().projects.find((p) => p.id === h.project.id).branches).toEqual(['main', 'feature/x']);
  });

  it('refreshProjectBranches does not resurrect a project removed while ls-remote is in flight', async () => {
    const h = await createTestHost();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const original = h.git.lsRemoteHeads.bind(h.git);
    let calls = 0;
    h.git.lsRemoteHeads = async (...args) => {
      calls += 1;
      await gate;
      return original(...args);
    };

    const pending = h.service.refreshProjectBranches(h.project.id);
    await waitUntil(() => calls === 1);
    await h.service.removeProject(h.project.id);
    release();
    await expect(pending).rejects.toMatchObject({ code: 'not_found' });
    expect(h.service.getSnapshot().projects.some((project) => project.id === h.project.id)).toBe(false);
  });

  it('importRequirement: workItemId or URL, duplicate / invalid handling, loadMyRequirements alreadyImported', async () => {
    const h = await createTestHost();
    expect(h.requirement).toMatchObject({
      projectId: h.project.id,
      workItemId: '712374811',
      title: '数据面板二期需求',
      projectKey: 'chapanda_project',
      developmentBranch: 'main',
    });
    expect(h.requirement.url).toBe('https://project.feishu.cn/chapanda_project/story/detail/712374811');
    await expect(h.service.importRequirement(h.project.id, { workItemId: '712374811' })).rejects.toMatchObject({
      code: 'duplicate',
    });
    await expect(h.service.importRequirement(h.project.id, { workItemId: 'abc' })).rejects.toMatchObject({
      code: 'invalid_requirement',
    });
    await expect(h.service.importRequirement('nope', { workItemId: '12345678' })).rejects.toMatchObject({
      code: 'not_found',
    });

    const viaUrl = await h.service.importRequirement(h.project.id, {
      url: 'https://project.feishu.cn/chapanda_project/story/detail/712374900',
    });
    expect(viaUrl.workItemId).toBe('712374900');
    expect(viaUrl.url).toContain('/story/detail/712374900');
    expect(viaUrl.developmentBranch).toBe('main');
    expect((await h.service.listRequirements(h.project.id)).map((r) => r.workItemId)).toEqual([
      '712374811',
      '712374900',
    ]);
    expect(h.service.getSnapshot().pendingPool[viaUrl.id]).toEqual([]);

    h.feishu.requirements.push({
      workItemId: '712374955',
      requirementId: '712374955',
      projectKey: 'chapanda_project',
      title: '第三个需求',
      url: 'https://project.feishu.cn/chapanda_project/story/detail/712374955',
      status: '进行中',
    });
    h.feishu.requirements.push({
      workItemId: '712374900',
      requirementId: '712374900',
      projectKey: 'chapanda_project',
      title: '需求 712374900',
      url: 'https://project.feishu.cn/chapanda_project/story/detail/712374900',
      status: '进行中',
    });
    const remote = await h.service.loadMyRequirements(h.project.id);
    const byId = Object.fromEntries(remote.map((r) => [r.workItemId, r]));
    expect(byId['712374811'].alreadyImported).toBe(true);
    expect(byId['712374900'].alreadyImported).toBe(true);
    expect(byId['712374955'].alreadyImported).toBe(false);
  });

  it('updateRequirement validates branch against cached list and remote ls-remote', async () => {
    const h = await createTestHost();
    const reqId = h.requirement.id;
    await expect(h.service.updateRequirement(reqId, { developmentBranch: '' })).rejects.toMatchObject({
      code: 'invalid_args',
    });
    h.git.remoteBranchExistsResult = false;
    await expect(h.service.updateRequirement(reqId, { developmentBranch: 'no-such-branch' })).rejects.toMatchObject({
      code: 'branch_not_found',
    });

    // a branch not in the cached list passes only when the remote check says it exists
    h.git.remoteBranchExistsResult = true;
    const updated = await h.service.updateRequirement(reqId, { developmentBranch: 'feature/remote-only' });
    expect(updated.developmentBranch).toBe('feature/remote-only');
    expect(h.git.calls.some(([n, b]) => n === 'remoteBranchExists' && b === 'feature/remote-only')).toBe(true);

    // cached branch but remote says it no longer exists => reject
    h.git.remoteBranchExistsResult = false;
    await expect(h.service.updateRequirement(reqId, { developmentBranch: 'feature/x' })).rejects.toMatchObject({
      code: 'branch_not_found',
    });
    expect((await h.service.getBug('nope').catch((e) => e)).code).toBe('not_found');
  });

  it('removeRequirement removes triggers/pool but keeps runs & bugs; removeProject clears everything of that project', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('8001')];
    await h.service.refreshPending(h.requirement.id);
    const trigger = await h.service.upsertTrigger(h.requirement.id, {
      mode: 'cron',
      preset: 'daily',
      expr: '0 1 * * *',
      timezone: TZ,
      enabled: true,
    });
    const bugKey = `${h.project.id}:8001`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    const runKey = (await h.service.getBug(bugKey)).runKey;
    expect(runKey).toBeTruthy();

    await h.service.removeRequirement(h.requirement.id);
    const snap = h.service.getSnapshot();
    expect(snap.requirements).toEqual([]);
    expect(snap.triggers).toEqual([]);
    expect(snap.pendingPool[h.requirement.id]).toBeUndefined();
    // historical runs/bugs survive requirement unbinding
    expect(snap.runs.some((r) => r.runKey === runKey)).toBe(true);
    expect(snap.bugs.some((b) => b.bugKey === bugKey)).toBe(true);
    await expect(h.service.deleteTrigger(trigger.id)).rejects.toMatchObject({ code: 'not_found' });

    await h.service.removeProject(h.project.id);
    const after = h.service.getSnapshot();
    expect(after.projects).toEqual([]);
    expect(after.runs).toEqual([]);
    expect(after.bugs).toEqual([]);
    expect(after.requirements).toEqual([]);
  });
});

describe('triggers', () => {
  it('upsertTrigger computes nextFire from cron/RRULE, validates, edits, toggles, deletes', async () => {
    const h = await createTestHost();
    const reqId = h.requirement.id;
    const daily = await h.service.upsertTrigger(reqId, {
      mode: 'cron',
      preset: 'daily',
      expr: '0 1 * * *',
      timezone: TZ,
      enabled: true,
      label: '每天 01:00',
    });
    expect(daily.id).toMatch(/^trg-/);
    expect(daily.enabled).toBe(true);
    expect(daily.nextFire).toBeTruthy();
    const next = new Date(daily.nextFire);
    expect(next.getTime()).toBeGreaterThan(Date.now() - 1000);
    expect(daily.label).toBe('每天 01:00');

    const weekly = await h.service.upsertTrigger(reqId, {
      mode: 'rrule',
      preset: 'weekly',
      expr: 'FREQ=WEEKLY;BYDAY=TU,TH;BYHOUR=1;BYMINUTE=0',
      timezone: TZ,
      enabled: true,
      label: '每周二、四 01:00',
    });
    expect(weekly.nextFire).toBeTruthy();
    expect(weekly.description || '').toBeTruthy();

    const custom = await h.service.upsertTrigger(reqId, {
      mode: 'cron',
      expr: '0 9 * * 1',
      timezone: TZ,
      enabled: true,
    });
    expect(custom.label).toBe('每周一 09:00');
    expect(custom.nextFire).toBeTruthy();

    for (const bad of [
      { mode: 'cron', expr: 'not a cron' },
      { mode: 'cron', expr: '0 1 * *' },
      { mode: 'rrule', expr: 'BYHOUR=1' },
      { mode: 'rrule', expr: 'FREQ=NOPE;BYHOUR=1' },
      { mode: 'weird', expr: '0 1 * * *' },
      { mode: 'cron', expr: '' },
    ]) {
      await expect(h.service.upsertTrigger(reqId, { ...bad, timezone: TZ, enabled: true })).rejects.toMatchObject({
        code: 'invalid_trigger',
      });
    }
    await expect(h.service.upsertTrigger('nope', { mode: 'cron', expr: '0 1 * * *' })).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      h.service.upsertTrigger(reqId, { id: 'trg-missing', mode: 'cron', expr: '0 1 * * *', timezone: TZ }),
    ).rejects.toMatchObject({ code: 'not_found' });

    const edited = await h.service.upsertTrigger(reqId, {
      id: daily.id,
      mode: 'cron',
      preset: null,
      expr: '30 2 * * *',
      timezone: TZ,
      enabled: true,
    });
    expect(edited.id).toBe(daily.id);
    expect(edited.expr).toBe('30 2 * * *');
    expect(new Date(edited.nextFire).getTime()).not.toBe(new Date(daily.nextFire).getTime());

    const off = await h.service.toggleTrigger(daily.id, false);
    expect(off.enabled).toBe(false);
    expect(off.nextFire).toBeNull();
    const on = await h.service.toggleTrigger(daily.id, true);
    expect(on.enabled).toBe(true);
    expect(on.nextFire).toBeTruthy();
    await expect(h.service.toggleTrigger('nope', true)).rejects.toMatchObject({ code: 'not_found' });

    expect(h.service.getSnapshot().triggers).toHaveLength(3);
    await h.service.deleteTrigger(weekly.id);
    expect(h.service.getSnapshot().triggers.map((t) => t.id)).not.toContain(weekly.id);
  });
});

describe('refreshPending & ignore (D4/D16)', () => {
  it('refreshPending never creates a run; fills pool/syncedAt; ignores are excluded and can be toggled back', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9001'), makeDefect('9002')];
    const first = await h.service.refreshPending(h.requirement.id);
    expect(first.pending.map((b) => b.bugId)).toEqual(['9001', '9002']);
    expect(first.skipped).toBe(0);
    expect(h.service.getSnapshot().runs).toEqual([]);
    expect(h.service.getSnapshot().pendingSyncedAt[h.requirement.id]).toBe(first.syncedAt);

    const bugKey = `${h.project.id}:9001`;
    const ignored = await h.service.setIgnore(bugKey, true);
    expect(ignored.ignored).toBe(true);
    expect(ignored.ignoredAtFeishuState).toBe('待处理');
    let snap = h.service.getSnapshot();
    expect(snap.pendingPool[h.requirement.id].map((b) => b.bugId)).toEqual(['9002']);
    expect(snap.bugs.find((b) => b.bugKey === bugKey).ignored).toBe(true);

    // refreshing again: the ignored bug is not in the pool (rule 1), stays in bugs
    const afterIgnore = await h.service.refreshPending(h.requirement.id);
    expect(afterIgnore.pending.map((b) => b.bugId)).toEqual(['9002']);
    expect(afterIgnore.skipped).toBeGreaterThanOrEqual(1);
    expect(afterIgnore.pending.some((b) => b.bugKey === bugKey)).toBe(false);

    const unignored = await h.service.setIgnore(bugKey, false);
    expect(unignored.ignored).toBe(false);
    expect(unignored.ignoredAtFeishuState).toBeNull();
    snap = h.service.getSnapshot();
    expect(snap.pendingPool[h.requirement.id].map((b) => b.bugId).sort()).toEqual(['9001', '9002']);
    expect(snap.bugs.some((b) => b.bugKey === bugKey)).toBe(false);
  });

  it('飞书状态变化会自动解除忽略（D4）：新状态非待处理跳过；回到待处理重新入池', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9001'), makeDefect('9002')];
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9001`;
    await h.service.setIgnore(bugKey, true);

    // Feishu status changed -> auto-unignore on refresh (and rule 2 skip because not pending)
    h.feishu.defects = [makeDefect('9001', { status: '处理中' }), makeDefect('9002')];
    const refreshed = await h.service.refreshPending(h.requirement.id);
    expect(refreshed.pending.map((b) => b.bugId)).toEqual(['9002']);
    let bug = (await h.service.listBugs({})).find((b) => b.bugKey === bugKey);
    expect(bug).toBeTruthy();
    expect(bug.ignored).toBe(false);
    expect(bug.ignoredAtFeishuState).toBeNull();
    expect(bug.phases.some((p) => p.title.includes('自动解除忽略'))).toBe(true);

    // Back to pending -> first-fix again -> re-enters the pool, no duplicate bug records
    h.feishu.defects = [makeDefect('9001'), makeDefect('9002')];
    const back = await h.service.refreshPending(h.requirement.id);
    expect(back.pending.map((b) => b.bugId).sort()).toEqual(['9001', '9002']);
    const all = await h.service.listBugs({});
    expect(all.filter((b) => b.bugKey === bugKey)).toHaveLength(1);
    expect(all.find((b) => b.bugKey === bugKey).status).toBe('discovered');
  });

  it('refreshPending throws not_configured when no Feishu token is configured, and surfaces query errors', async () => {
    const h = await createTestHost({ withFeishu: false });
    await expect(h.service.refreshPending(h.requirement.id)).rejects.toMatchObject({ code: 'not_configured' });

    const h2 = await createTestHost();
    h2.feishu.queryError = new Error('MQL boom');
    await expect(h2.service.refreshPending(h2.requirement.id)).rejects.toThrow('MQL boom');
  });
});

describe('credentials, verification, global import', () => {
  it('saveCredential (dsh) stores secret in DSH store, snapshot only has tail; verifyFeishu updates verify state', async () => {
    const h = await createTestHost();
    const secret = 'feishu-super-secret-token-ab12';
    const settings = await h.service.saveCredential('feishuMcpToken', secret, 'dsh');
    expect(settings.credentials.feishuMcpToken).toMatchObject({
      configured: true,
      tail: 'ab12',
      storageMode: 'dsh',
      verifyStatus: 'unverified',
    });
    expect(h.dshCredentials.map.get('feishu-bug-doctor/feishu-mcp')).toEqual({ kind: 'api-key', key: secret });
    // no secret in the snapshot
    const snapText = JSON.stringify(h.service.getSnapshot());
    expect(snapText).not.toContain(secret);
    expect(snapText).toContain('ab12');

    const verified = await h.service.verifyFeishu();
    expect(verified).toMatchObject({ ok: true, spaces: expect.any(Array) });
    expect(verified.spaces.length).toBe(2);
    let snap = h.service.getSnapshot();
    expect(snap.settings.credentials.feishuMcpToken).toMatchObject({
      configured: true,
      verifyStatus: 'connected',
      spacesCount: 2,
    });
    expect(snap.settings.credentials.feishuMcpToken.verifiedAt).toBeTruthy();
    expect(snap.health.feishuTokenInvalid).toBe(false);
    expect(JSON.stringify(snap)).not.toContain(secret);

    // failed verification (401-like) flips health + verifyStatus, still no secret leak
    h.feishu.verify = async () => {
      const error = new Error('飞书 token 已过期');
      error.code = 'feishu_token_invalid';
      error.status = 401;
      throw error;
    };
    const failed = await h.service.verifyFeishu();
    expect(failed.ok).toBe(false);
    expect(failed.code).toBe('feishu_token_invalid');
    snap = h.service.getSnapshot();
    expect(snap.health.feishuTokenInvalid).toBe(true);
    expect(snap.settings.credentials.feishuMcpToken.verifyStatus).toBe('failed');

    const cleared = await h.service.clearCredential('feishuMcpToken');
    expect(cleared.credentials.feishuMcpToken.configured).toBe(false);
    expect(cleared.credentials.feishuMcpToken.tail).toBeNull();
    expect(h.dshCredentials.map.has('feishu-bug-doctor/feishu-mcp')).toBe(false);
  });

  it('file-mode credentials: {kind,value} written, tail in snapshot, cleared; path validation', async () => {
    const h = await createTestHost();
    const dir = await makeTempDir('fbd-secret-');
    const file = path.join(dir, 'secret.json');
    await expect(h.service.saveCredential('feishuMcpToken', 'x', 'file', 'relative.json')).rejects.toMatchObject({
      code: 'invalid_settings',
    });
    await expect(h.service.saveCredential('feishuMcpToken', '', 'dsh')).rejects.toMatchObject({
      code: 'invalid_credential',
    });
    await expect(h.service.saveCredential('nope', 'x', 'dsh')).rejects.toMatchObject({ code: 'invalid_credential' });

    const settings = await h.service.saveCredential('codeupPat', 'codeup-secret-9f2c', 'file', file);
    expect(settings.credentials.codeupPat).toMatchObject({
      configured: true,
      tail: '9f2c',
      storageMode: 'file',
      filePath: file,
    });
    const raw = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(raw).toMatchObject({ kind: 'codeupPat', value: 'codeup-secret-9f2c', codeupPat: 'codeup-secret-9f2c' });
    expect(JSON.stringify(h.service.getSnapshot())).not.toContain('codeup-secret-9f2c');

    const cleared = await h.service.clearCredential('codeupPat');
    expect(cleared.credentials.codeupPat.configured).toBe(false);
    const after = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(after.codeupPat).toBeUndefined();
  });

  it('verifyCodeup / verifyGithub / sendTestNotify use injected clients and update verify metadata', async () => {
    const h = await createTestHost();
    // make the project look like a yunxiao project for verifyCodeup
    await h.service.registry.mutate((state) => {
      const p = state.projects[0];
      p.platform = 'yunxiao';
      p.orgId = 'org-1';
      p.repo = 'bigdata/Frontend/demo-app';
    });
    h.service.overrides.codeupClient = { verify: async () => ({ ok: true, repositories: [], repository: { id: 1 } }) };
    await h.service.saveCredential('codeupPat', 'yunxiao-pat-secret-1234', 'dsh');
    const codeup = await h.service.verifyCodeup(h.project.id);
    expect(codeup.ok).toBe(true);
    expect(codeup.message).toContain('demo-app');

    h.service.overrides.githubClient = { verify: async () => ({ ok: true, login: 'acme-bot', repository: null }) };
    await h.service.saveCredential('githubPat', 'github-pat-secret-5678', 'dsh');
    const github = await h.service.verifyGithub();
    expect(github.ok).toBe(true);
    expect(github.message).toContain('acme-bot');

    // notify: no webhook -> not_configured
    const none = await h.service.sendTestNotify();
    expect(none).toMatchObject({ ok: false, code: 'not_configured' });
    const sent = [];
    h.service.overrides.notifier = {
      sendTest: async () => {
        sent.push(true);
        return { ok: true };
      },
    };
    await h.service.saveCredential('feishuBotWebhook', 'https://open.feishu.cn/open-apis/bot/v2/hook/abcd-1234', 'dsh');
    const ok = await h.service.sendTestNotify();
    expect(ok.ok).toBe(true);
    expect(sent).toHaveLength(1);
    const snap = h.service.getSnapshot();
    expect(snap.settings.credentials.feishuBotWebhook.verifyStatus).toBe('connected');
    expect(JSON.stringify(snap)).not.toContain('hook/abcd-1234');

    h.feishu.verify = async () => ({ ok: true, spaces: [], statuses: [] });
    // verifyFeishu with no token configured (cleared) -> not_configured
    await h.service.clearCredential('feishuMcpToken');
    delete h.service.overrides.feishuClient; // drop the test seam so the real credential lookup applies
    const noToken = await h.service.verifyFeishu();
    expect(noToken).toMatchObject({ ok: false, code: 'not_configured' });
  });

  it('importFeishuTokenFromGlobal copies from global servers/secrets into the DSH store; missing files are a readable error', async () => {
    const dir = await makeTempDir('fbd-global-');
    const serversFile = path.join(dir, 'servers.json');
    const secretsFile = path.join(dir, 'secrets.json');
    const h = await createTestHost({ config: { globalMcpServersFile: serversFile, globalSecretsFile: secretsFile } });
    expect(h.service.getSnapshot().settings.globalImportAvailable).toBe(false);
    const missing = await h.service.importFeishuTokenFromGlobal();
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('not_available');
    expect(missing.message).toContain('feishuMcpToken');

    await fs.writeFile(
      serversFile,
      JSON.stringify({
        servers: {
          'feishu-project': {
            url: 'https://project.feishu.cn/mcp_server/v1',
            headers: { 'X-Mcp-Token': '${secret:feishuMcpToken}' },
          },
        },
      }),
      'utf8',
    );
    await fs.writeFile(secretsFile, JSON.stringify({ feishuMcpToken: 'imported-token-zzzz9876' }), 'utf8');
    expect(h.service.getSnapshot().settings.globalImportAvailable).toBe(true);
    const result = await h.service.importFeishuTokenFromGlobal();
    expect(result.ok).toBe(true);
    expect(result.message).toContain('已从全局 MCP 配置导入 Token');
    expect(result.message).not.toContain('9876');
    expect(h.dshCredentials.map.get('feishu-bug-doctor/feishu-mcp')).toEqual({
      kind: 'api-key',
      key: 'imported-token-zzzz9876',
    });
    expect(JSON.stringify(h.service.getSnapshot())).not.toContain('imported-token-zzzz9876');
    expect(h.service.getSnapshot().settings.credentials.feishuMcpToken).toMatchObject({
      configured: true,
      tail: '9876',
      storageMode: 'dsh',
    });
  });
});

/**
 * Live shape observed on 2026-12-23 for the reported manual-pull bug:
 *   - `get_workitem_brief` rejects `work_item_id` without `project_key` ("project_key is empty")
 *   - importing a bare numeric id used to persist projectKey "unknown", title "飞书需求 <id>"
 *     and url "https://project.feishu.cn/unknown/story/detail/<id>", so refreshPending queried a
 *     space named "unknown" and returned an empty pool while the bug really existed.
 *   - issue 7240582173 (待处理, 陈智辉) links `_field_linked_story` to 7195097519, NOT 7227882784.
 *   - 7195097519 is a story titled Data Copilot… / 待验收; 7227882784 is 供应链经营管理大屏V1.0 / 排期中.
 */
const LIVE_REQ_7195097519 = {
  workItemId: '7195097519',
  requirementId: '7195097519',
  projectKey: 'chapanda_project',
  title: 'Data Copilot: 定时任务成果交付规范、Cube DSL 切换SQL API模式',
  url: 'https://project.feishu.cn/chapanda_project/story/detail/7195097519',
  status: '待验收',
  workItemType: 'story',
  workItemTypeName: '需求',
};

const LIVE_REQ_7227882784 = {
  workItemId: '7227882784',
  requirementId: '7227882784',
  projectKey: 'chapanda_project',
  title: '供应链经营管理大屏V1.0',
  url: 'https://project.feishu.cn/chapanda_project/story/detail/7227882784',
  status: '排期中',
  workItemType: 'story',
  workItemTypeName: '需求',
};

const LIVE_BUG_7240582173 = {
  bugId: '7240582173',
  title: '【别动，czh测试用】【智能问数】修改配置的飞书appid后，页面CLI授权状态没有同步变更',
  url: 'https://project.feishu.cn/chapanda_project/issue/detail/7240582173',
  priority: '中',
  status: '待处理',
  linkedStory: '7195097519',
};

describe('live-data regressions — numeric requirement import & legacy metadata heal', () => {
  it('importRequirement: numeric-only input resolves projectKey/title/url (manual dialog and list import)', async () => {
    const h = await createTestHost();
    h.feishu.requirements.push(LIVE_REQ_7195097519, LIVE_REQ_7227882784);

    // The dialog sends BOTH url and workItemId as the raw numeric string.
    const manual = await h.service.importRequirement(h.project.id, {
      url: '7195097519',
      workItemId: '7195097519',
    });
    expect(manual).toMatchObject({
      workItemId: '7195097519',
      projectKey: 'chapanda_project',
      title: LIVE_REQ_7195097519.title,
      url: 'https://project.feishu.cn/chapanda_project/story/detail/7195097519',
      status: '待验收',
    });
    const manualCall = h.feishu.calls.filter((c) => c[0] === 'findRequirement').at(-1);
    expect(manualCall[1]).toBe('7195097519');
    expect(manualCall[2]).toBeUndefined();

    // "从飞书加载我的需求" only sends { workItemId }.
    const fromList = await h.service.importRequirement(h.project.id, { workItemId: '7227882784' });
    expect(fromList).toMatchObject({
      workItemId: '7227882784',
      projectKey: 'chapanda_project',
      title: '供应链经营管理大屏V1.0',
      url: 'https://project.feishu.cn/chapanda_project/story/detail/7227882784',
      status: '排期中',
    });
    expect(h.service.getSnapshot().requirements.every((r) => r.projectKey !== 'unknown')).toBe(true);
    expect(h.service.getSnapshot().requirements.some((r) => r.title.startsWith('飞书需求 '))).toBe(false);
  });

  it('importRequirement: rejects a defect URL / defect id instead of binding a bug as a requirement', async () => {
    const h = await createTestHost();
    const before = h.service.getSnapshot().requirements.length;

    await expect(
      h.service.importRequirement(h.project.id, {
        url: 'https://project.feishu.cn/chapanda_project/issue/detail/7240582173',
        workItemId: '7240582173',
      }),
    ).rejects.toMatchObject({ code: 'invalid_requirement' });
    expect(h.service.getSnapshot().requirements).toHaveLength(before);

    // Numeric id only: no journey in the input, so the guard relies on workItemType from brief.
    h.feishu.requirements.push({
      ...LIVE_BUG_7240582173,
      workItemId: '7240582173',
      requirementId: '7240582173',
      projectKey: 'chapanda_project',
      workItemType: 'issue',
      workItemTypeName: '缺陷',
    });
    await expect(h.service.importRequirement(h.project.id, { workItemId: '7240582173' })).rejects.toMatchObject({
      code: 'invalid_requirement',
    });
    expect(h.service.getSnapshot().requirements).toHaveLength(before);
  });

  it('refreshPending: heals a legacy unknown-projectKey requirement and pulls the real bug 7240582173', async () => {
    const h = await createTestHost();
    h.feishu.requirements.push(LIVE_REQ_7195097519);
    const req = await h.service.importRequirement(h.project.id, { workItemId: '7195097519' });
    expect(req.projectKey).toBe('chapanda_project');

    // Reproduce the broken registry row left by the old numeric-id import.
    await h.service.registry.mutate((state) => {
      const live = state.requirements.find((r) => r.id === req.id);
      Object.assign(live, {
        projectKey: 'unknown',
        title: '飞书需求 7195097519',
        url: 'https://project.feishu.cn/unknown/story/detail/7195097519',
        status: '待处理',
      });
    });
    h.feishu.defects = [{ ...LIVE_BUG_7240582173 }];

    const refreshed = await h.service.refreshPending(req.id);
    expect(refreshed.pending.map((b) => b.bugId)).toEqual(['7240582173']);
    expect(refreshed.pending[0]).toMatchObject({
      url: 'https://project.feishu.cn/chapanda_project/issue/detail/7240582173',
      status: 'discovered',
      priority: '中',
    });

    const snap = h.service.getSnapshot();
    expect(snap.requirements.find((r) => r.id === req.id)).toMatchObject({
      projectKey: 'chapanda_project',
      title: LIVE_REQ_7195097519.title,
      url: 'https://project.feishu.cn/chapanda_project/story/detail/7195097519',
      status: '待验收',
    });
    expect(snap.pendingSyncedAt[req.id]).toBe(refreshed.syncedAt);
    // Healthy requirements must not trigger an extra lookup on refresh.
    const lookupsAfterHeal = h.feishu.calls.filter((c) => c[0] === 'findRequirement').length;
    await h.service.refreshPending(req.id);
    expect(h.feishu.calls.filter((c) => c[0] === 'findRequirement').length).toBe(lookupsAfterHeal);
  });

  it('importRequirement: re-submitting a legacy placeholder requirement repairs it instead of reporting duplicate', async () => {
    const h = await createTestHost();
    h.feishu.requirements.push(LIVE_REQ_7195097519);
    const req = await h.service.importRequirement(h.project.id, { workItemId: '7195097519' });
    await h.service.registry.mutate((state) => {
      const live = state.requirements.find((r) => r.id === req.id);
      Object.assign(live, {
        projectKey: 'unknown',
        title: '飞书需求 7195097519',
        url: 'https://project.feishu.cn/unknown/story/detail/7195097519',
        status: '待处理',
      });
    });

    const repaired = await h.service.importRequirement(h.project.id, { workItemId: '7195097519' });
    expect(repaired).toMatchObject({
      id: req.id,
      projectKey: 'chapanda_project',
      title: LIVE_REQ_7195097519.title,
      url: 'https://project.feishu.cn/chapanda_project/story/detail/7195097519',
      status: '待验收',
    });
    expect(h.service.getSnapshot().requirements.filter((r) => r.workItemId === '7195097519')).toHaveLength(1);
    // Once healthy, the same import is a duplicate again.
    await expect(h.service.importRequirement(h.project.id, { workItemId: '7195097519' })).rejects.toMatchObject({
      code: 'duplicate',
    });
  });

  it('init: repairs legacy placeholder requirement rows before the first snapshot (飞书 link becomes usable)', async () => {
    const h = await createTestHost();
    h.feishu.requirements.push(LIVE_REQ_7195097519);
    const req = await h.service.importRequirement(h.project.id, { workItemId: '7195097519' });
    await h.service.registry.mutate((state) => {
      const live = state.requirements.find((r) => r.id === req.id);
      Object.assign(live, {
        projectKey: 'unknown',
        title: '飞书需求 7195097519',
        url: 'https://project.feishu.cn/unknown/story/detail/7195097519',
        status: '待处理',
      });
    });

    const restarted = new BugDoctorService({
      config: { dataDir: h.dataDir, timezone: 'Asia/Shanghai' },
      overrides: { feishuClient: h.feishu },
      logger: { info() {}, warn() {}, error() {} },
    });
    await restarted.init();
    expect(restarted.getSnapshot().requirements.find((r) => r.id === req.id)).toMatchObject({
      projectKey: 'chapanda_project',
      title: LIVE_REQ_7195097519.title,
      url: 'https://project.feishu.cn/chapanda_project/story/detail/7195097519',
      status: '待验收',
    });
    restarted.dispose();
  });
});
