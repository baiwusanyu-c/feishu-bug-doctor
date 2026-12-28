// @vitest-environment node
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTestHost, makeDefect, makeTempDir, waitUntil } from './helpers.js';
import { getSelfCheckChecklist } from '../../src/host/prompts.js';
import {
  PROJECT_SELF_CHECK_RELATIVE_PATH,
  getGlobalSelfCheckPrompt,
  isGlobalSelfCheckPromptCustom,
  normalizeSelfCheckPrompt,
  projectSelfCheckPromptPath,
  readProjectSelfCheckPrompt,
  removeProjectSelfCheckPrompt,
  resolveProjectSelfCheckPrompt,
  writeProjectSelfCheckPrompt,
} from '../../src/host/self-check.js';

const builtin = getSelfCheckChecklist();

describe('self-check prompt helpers', () => {
  it('normalizes the prompt while keeping a built-in fallback', () => {
    expect(PROJECT_SELF_CHECK_RELATIVE_PATH).toBe('.doctor/self-check.md');
    expect(normalizeSelfCheckPrompt(' \r\n  自定义清单 \r\n第二行  \r\n')).toBe('自定义清单\n第二行');
    expect(normalizeSelfCheckPrompt(undefined)).toBe('');
    expect(getGlobalSelfCheckPrompt({ settings: { selfCheckPrompt: null } })).toBe(builtin);
    expect(getGlobalSelfCheckPrompt({ settings: { selfCheckPrompt: '  全局自定义  ' } })).toBe('全局自定义');
    expect(isGlobalSelfCheckPromptCustom({ settings: { selfCheckPrompt: '全局自定义' } })).toBe(true);
    expect(isGlobalSelfCheckPromptCustom({ settings: { selfCheckPrompt: null } })).toBe(false);
  });

  it('reads, writes and removes the project override at <root>/.doctor/self-check.md', async () => {
    const root = await makeTempDir('fbd-self-check-file-');
    const file = projectSelfCheckPromptPath(root);
    expect(file).toBe(path.join(root, '.doctor', 'self-check.md'));
    expect(readProjectSelfCheckPrompt(root)).toBeNull();

    await writeProjectSelfCheckPrompt(root, '  项目补充：重点看 1024 宽度  \n');
    expect(readProjectSelfCheckPrompt(root)).toBe('项目补充：重点看 1024 宽度');
    expect((await fs.readFile(file, 'utf8')).trim()).toBe('项目补充：重点看 1024 宽度');
    await expect(fs.access(path.join(root, '.gitignore'))).rejects.toMatchObject({ code: 'ENOENT' });

    await removeProjectSelfCheckPrompt(root);
    await removeProjectSelfCheckPrompt(root);
    expect(readProjectSelfCheckPrompt(root)).toBeNull();
  });

  it('resolves project override → global custom → built-in', async () => {
    const root = await makeTempDir('fbd-self-check-resolve-');
    const project = { path: root };
    expect(resolveProjectSelfCheckPrompt({ settings: { selfCheckPrompt: null } }, project)).toEqual({
      prompt: builtin,
      isCustom: false,
    });
    expect(resolveProjectSelfCheckPrompt({ settings: { selfCheckPrompt: '  全局自定义  ' } }, project)).toEqual({
      prompt: '全局自定义',
      isCustom: false,
    });
    await writeProjectSelfCheckPrompt(root, '项目自定义');
    expect(resolveProjectSelfCheckPrompt({ settings: { selfCheckPrompt: '全局自定义' } }, project)).toEqual({
      prompt: '项目自定义',
      isCustom: true,
    });
  });
});

describe('global and project self-check prompt settings', () => {
  it('global prompt defaults to the built-in text, persists in global config and can be restored', async () => {
    const h = await createTestHost({ seedProject: false });
    const initial = await h.service.getSettings();
    expect(initial.globalSelfCheckPrompt).toBe(builtin);
    expect(initial.globalSelfCheckPromptIsCustom).toBe(false);

    const custom = '# 全局自定义\n\n只检查回归风险。';
    const saved = await h.service.setSettings({ globalSelfCheckPrompt: custom });
    expect(saved.globalSelfCheckPrompt).toBe(custom);
    expect(saved.globalSelfCheckPromptIsCustom).toBe(true);
    const raw = JSON.parse(await fs.readFile(path.join(h.dataDir, 'data', 'registry.json'), 'utf8'));
    expect(raw.settings.selfCheckPrompt).toBe(custom);

    // Saving exactly the built-in text means "use the built-in default", not a custom override.
    const sameAsBuiltin = await h.service.setSettings({ globalSelfCheckPrompt: `  ${builtin}\r\n` });
    expect(sameAsBuiltin.globalSelfCheckPrompt).toBe(builtin);
    expect(sameAsBuiltin.globalSelfCheckPromptIsCustom).toBe(false);

    await h.service.setSettings({ globalSelfCheckPrompt: custom });
    const restored = await h.service.setSettings({ globalSelfCheckPrompt: null });
    expect(restored.globalSelfCheckPrompt).toBe(builtin);
    expect(restored.globalSelfCheckPromptIsCustom).toBe(false);

    await expect(h.service.setSettings({ globalSelfCheckPrompt: '   ' })).rejects.toMatchObject({
      code: 'invalid_settings',
    });
    await expect(h.service.setSettings({ globalSelfCheckPrompt: 42 })).rejects.toMatchObject({
      code: 'invalid_settings',
    });
  });

  it('project prompt lives in .doctor, is used as override, follows global while inherited, and never edits .gitignore', async () => {
    const h = await createTestHost();
    const projectId = h.project.id;
    const file = path.join(h.repoDir, '.doctor', 'self-check.md');
    const gitignorePath = path.join(h.repoDir, '.gitignore');
    const initialGitignore = await fs.readFile(gitignorePath, 'utf8');
    const inherited = h.service.getSnapshot().projects.find((p) => p.id === projectId);
    expect(inherited.selfCheckPrompt).toBe(builtin);
    expect(inherited.selfCheckPromptIsCustom).toBe(false);
    await expect(fs.access(file)).rejects.toMatchObject({ code: 'ENOENT' });

    const globalCustom = '全局自定义清单';
    await h.service.setSettings({ globalSelfCheckPrompt: globalCustom });
    expect(h.service.getSnapshot().projects.find((p) => p.id === projectId)).toMatchObject({
      selfCheckPrompt: globalCustom,
      selfCheckPromptIsCustom: false,
    });

    const projectCustom = '项目自定义清单：检查 1024 宽度';
    const saved = await h.service.updateProjectConfig(projectId, { selfCheckPrompt: projectCustom });
    expect(saved).toMatchObject({ selfCheckPrompt: projectCustom, selfCheckPromptIsCustom: true });
    expect((await fs.readFile(file, 'utf8')).trim()).toBe(projectCustom);
    expect(await fs.readFile(gitignorePath, 'utf8')).toBe(initialGitignore);
    expect(h.service.getSnapshot().projects.find((p) => p.id === projectId)).toMatchObject({
      selfCheckPrompt: projectCustom,
      selfCheckPromptIsCustom: true,
    });

    // An explicit project override does not follow later global changes.
    await h.service.setSettings({ globalSelfCheckPrompt: '全局再次修改' });
    expect(h.service.getSnapshot().projects.find((p) => p.id === projectId).selfCheckPrompt).toBe(projectCustom);

    await expect(h.service.updateProjectConfig(projectId, { selfCheckPrompt: '   ' })).rejects.toMatchObject({
      code: 'invalid_settings',
    });
    expect((await fs.readFile(file, 'utf8')).trim()).toBe(projectCustom);

    // Clearing the project override falls back to the current global value and removes the file.
    const restored = await h.service.updateProjectConfig(projectId, { selfCheckPrompt: null });
    expect(restored.selfCheckPrompt).toBe('全局再次修改');
    expect(restored.selfCheckPromptIsCustom).toBe(false);
    await expect(fs.access(file)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await fs.readFile(gitignorePath, 'utf8')).toBe(initialGitignore);
  });
});

describe('prompt resolution and lifecycle snapshots', () => {
  it('manual fix injects the chosen bug prompt and snapshots it on the bug', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9801')];
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9801`;
    const manualPrompt = '# 手动自定义\n\n只处理 9801 的回归。';
    await h.service.updateProjectConfig(h.project.id, { selfCheckPrompt: manualPrompt });

    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls).toHaveLength(1);
    expect(h.driver.state.calls[0].prompt).toContain(manualPrompt);
    expect(h.driver.state.calls[0].prompt).not.toContain(builtin);
    const bug = await h.service.getBug(bugKey);
    expect(bug.selfCheckPrompt).toBe(manualPrompt);
  });

  it('rework defaults to the last bug snapshot: first the manual prompt, then the previous rework edit', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9802')];
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9802`;
    const projectPrompt = '# 项目清单\n\n默认核对数据库回归。';
    const bugPrompt = '# 手动覆盖\n\n这次额外核对空值。';
    const reworkPrompt = '# 返工清单\n\n重新检查打印布局。';
    await h.service.updateProjectConfig(h.project.id, { selfCheckPrompt: projectPrompt });

    await h.service.startManualFix(bugKey, undefined, bugPrompt);
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain(bugPrompt);
    expect(h.driver.state.calls.at(-1).prompt).not.toContain(projectPrompt);
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe(bugPrompt);

    await h.service.reject(bugKey, '右侧仍被裁掉');
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain(bugPrompt);
    expect(h.driver.state.calls.at(-1).prompt).not.toContain(projectPrompt);
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe(bugPrompt);

    await h.service.reject(bugKey, '还需要再看一版', reworkPrompt);
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain(reworkPrompt);
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe(reworkPrompt);

    await h.service.reject(bugKey, '第三轮仍要返工');
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain(reworkPrompt);
    expect(h.driver.state.calls.at(-1).prompt).not.toContain(projectPrompt);
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe(reworkPrompt);
  });

  it('an interrupted bug keeps its snapshot; continuing defaults to it even after the project prompt changes', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9803')];
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9803`;
    const snapshotPrompt = '# 中断前快照\n\n保留这一版。';
    const newerProjectPrompt = '# 项目后来改了\n\n不应被中断续修默认采用。';
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await gate;
    };
    await h.service.startManualFix(bugKey, undefined, snapshotPrompt);
    await waitUntil(() => h.driver.state.calls.length === 1);
    await h.service.abortFix(bugKey);
    release();
    await h.service.runner.waitForIdle();
    expect((await h.service.getBug(bugKey)).status).toBe('interrupted');
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe(snapshotPrompt);

    await h.service.updateProjectConfig(h.project.id, { selfCheckPrompt: newerProjectPrompt });
    h.driver.state.blocker = null;
    await h.service.addSupplement(bugKey, '继续把剩余工作做完');
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain(snapshotPrompt);
    expect(h.driver.state.calls.at(-1).prompt).not.toContain(newerProjectPrompt);
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe(snapshotPrompt);

    // A user-edited prompt in the continue dialog replaces the snapshot used from now on.
    let releaseSecond;
    const secondGate = new Promise((resolve) => {
      releaseSecond = resolve;
    });
    h.driver.state.blocker = async () => {
      await secondGate;
    };
    await h.service.reject(bugKey, '下一轮验收不通过');
    await waitUntil(() => h.driver.state.calls.length === 3);
    expect(h.driver.state.calls.at(-1).prompt).toContain(snapshotPrompt);
    expect(h.driver.state.calls.at(-1).prompt).not.toContain(newerProjectPrompt);
    await h.service.abortFix(bugKey);
    releaseSecond();
    await h.service.runner.waitForIdle();
    h.driver.state.blocker = null;
    const edited = '# 续修改过\n\n只核对这一项。';
    await h.service.addSupplement(bugKey, '继续修复', edited);
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain(edited);
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe(edited);

    // The next interruption works from the prompt saved by that continue, not from the old
    // snapshot and not from the project prompt.
    let releaseThird;
    const thirdGate = new Promise((resolve) => {
      releaseThird = resolve;
    });
    h.driver.state.blocker = async () => {
      await thirdGate;
    };
    await h.service.reject(bugKey, '继续改完后又被拒绝');
    await waitUntil(() => h.driver.state.calls.length === 4);
    await h.service.abortFix(bugKey);
    releaseThird();
    await h.service.runner.waitForIdle();
    h.driver.state.blocker = null;
    await h.service.addSupplement(bugKey, '再次继续修复');
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain(edited);
    expect(h.driver.state.calls.at(-1).prompt).not.toContain(newerProjectPrompt);
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe(edited);
  });

  it('night auto-run resolves the current project prompt at run start (no dialog) and snapshots it', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9804')];
    const inheritedPrompt = '# 全局夜间清单\n\n主线回归。';
    const projectPrompt = '# 项目夜间清单\n\n检查导出页。';
    await h.service.setSettings({ globalSelfCheckPrompt: inheritedPrompt });

    await h.service.runner.startAutoRun({ reqId: h.requirement.id });
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain(inheritedPrompt);
    expect((await h.service.getBug(`${h.project.id}:9804`)).selfCheckPrompt).toBe(inheritedPrompt);

    await h.service.updateProjectConfig(h.project.id, { selfCheckPrompt: projectPrompt });
    h.feishu.defects = [makeDefect('9805')];
    await h.service.runner.startAutoRun({ reqId: h.requirement.id, occurrenceAt: '2027-01-02T01:00:00.000Z' });
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain(projectPrompt);
    expect((await h.service.getBug(`${h.project.id}:9805`)).selfCheckPrompt).toBe(projectPrompt);
  });

  it('the RPC invoke switch forwards the third selfCheckPrompt argument for all three bug actions', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9806')];
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9806`;

    await h.service.invoke('startManualFix', [bugKey, undefined, '# invoke 手动清单']);
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain('# invoke 手动清单');
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe('# invoke 手动清单');

    await h.service.invoke('reject', [bugKey, '请再调整', '# invoke 返工清单']);
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain('# invoke 返工清单');
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe('# invoke 返工清单');

    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await gate;
    };
    await h.service.invoke('reject', [bugKey, '中途打断', '# invoke 中断前快照']);
    await waitUntil(() => h.driver.state.calls.length === 3);
    await h.service.abortFix(bugKey);
    release();
    await h.service.runner.waitForIdle();
    h.driver.state.blocker = null;

    await h.service.invoke('addSupplement', [bugKey, '继续完成', '# invoke 续修改过']);
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain('# invoke 续修改过');
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe('# invoke 续修改过');
  });

  it('auto plan reworks reload the project prompt and replace an old bug snapshot', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9807')];
    await h.service.runner.startAutoRun({ reqId: h.requirement.id });
    await h.service.runner.waitForIdle();
    const bugKey = `${h.project.id}:9807`;
    const first = await h.service.getBug(bugKey);
    await h.service.registry.mutate((state) => {
      const bug = state.bugs.find((item) => item.bugKey === bugKey);
      bug.acceptanceStatus = 'rejected';
      bug.acceptanceFeedback = '请重新返工';
      bug.status = 'completed';
      bug.reworkCount = 1;
      bug.selfCheckPrompt = '# 上一次旧快照';
    });
    await h.service.logstore.updateLatest(h.repoDir, '9807', {
      acceptance_status: 'rejected',
      acceptance_feedback: '请重新返工',
      rejected_at: new Date().toISOString(),
      rework_count: 1,
    });
    const projectPrompt = '# 夜间返工项目当前清单';
    await h.service.updateProjectConfig(h.project.id, { selfCheckPrompt: projectPrompt });
    h.feishu.defects = [makeDefect('9807')];
    await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      occurrenceAt: new Date(Date.now() + 86_400_000).toISOString(),
      triggerId: 'manual-self-check-test',
    });
    await h.service.runner.waitForIdle();
    const prompt = h.driver.state.calls.at(-1).prompt;
    expect(prompt).toContain(projectPrompt);
    expect(prompt).not.toContain('# 上一次旧快照');
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe(projectPrompt);
    expect(first.selfCheckPrompt).toContain('七项评审清单');
  });

  it('a not_completed supplement retry keeps the last bug snapshot', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9808')];
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9808`;
    await h.service.updateProjectConfig(h.project.id, { selfCheckPrompt: '# 当前项目清单' });
    h.driver.setScript({ outcome: 'not_completed', reasonCode: 'cannot_reproduce', reason: '复现失败' });
    await h.service.startManualFix(bugKey, undefined, '# 首次手动快照');
    await h.service.runner.waitForIdle();
    expect((await h.service.getBug(bugKey)).status).toBe('not_completed');
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe('# 首次手动快照');

    h.driver.setScript({});
    await h.service.addSupplement(bugKey, '补充线索后重试');
    await h.service.runner.waitForIdle();
    expect(h.driver.state.calls.at(-1).prompt).toContain('# 首次手动快照');
    expect(h.driver.state.calls.at(-1).prompt).not.toContain('# 当前项目清单');
    expect((await h.service.getBug(bugKey)).selfCheckPrompt).toBe('# 首次手动快照');
  });
});
