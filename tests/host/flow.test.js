// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestHost, makeDefect, silentLogger, waitUntil } from './helpers.js';
import { Registry } from '../../src/host/registry.js';

async function hostWithDefects(defects = []) {
  const h = await createTestHost();
  h.feishu.defects = defects;
  return h;
}

describe('待修复池 → 单 bug 手动诊治 → 验收闭环', () => {
  it('refreshPending 只建池不建 run；startManualFix 幂等；修复后写日志/MR/验收分支；accept 写回日志并流转飞书；cleanup 需 accepted 并清理本地/远端分支', async () => {
    const h = await hostWithDefects([makeDefect('9001'), makeDefect('9002')]);
    const reqId = h.requirement.id;
    const before = h.service.getSnapshot().runs.length;
    const refreshed = await h.service.refreshPending(reqId);
    expect(before).toBe(0);
    expect(h.service.getSnapshot().runs.length).toBe(0); // refresh never creates a run
    expect(refreshed.pending.map((b) => b.bugId)).toEqual(['9001', '9002']);
    expect(refreshed.skipped).toBe(0);
    const snap = h.service.getSnapshot();
    expect(snap.pendingPool[reqId]).toHaveLength(2);
    expect(snap.pendingSyncedAt[reqId]).toBe(refreshed.syncedAt);
    expect(snap.requirements.find((r) => r.id === reqId).pendingDefectCount).toBe(2);

    const bugKey = `${h.project.id}:9001`;
    const first = await h.service.startManualFix(bugKey);
    expect(first.runKey).toMatch(/#manual-1$/);
    expect(first.status).toBe('queued');
    // idempotent while in flight: same bug returns the existing run, no new run
    const second = await h.service.startManualFix(bugKey);
    expect(second.reusedRunKey).toBe(first.runKey);
    expect(second.runKey).toBe(first.runKey);
    expect(h.service.getSnapshot().runs.filter((r) => r.runKey === first.runKey)).toHaveLength(1);

    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(bug.acceptanceStatus).toBeNull();
    expect(bug.branch).toBe('fix/bug-9001');
    expect(bug.worktree).toContain('wt-bug-9001');
    expect(bug.sessionId).toBe('fake-session-1');
    expect(bug.commit).toMatch(/\[712374811\]$/);
    expect(bug.commitHash).toBeTruthy();
    expect(bug.mr.url).toContain('/mr/1');
    expect(bug.selfCheck).toEqual({ rounds: 1, passed: true, residual: [] });
    expect(bug.fixSummary).toContain('现象');
    expect(bug.acceptanceBranch).toBeTruthy();

    const run = await h.service.getRun(first.runKey);
    expect(run.trigger).toBe('manual');
    expect(run.status).toBe('ready_for_acceptance');
    expect(run.counts).toMatchObject({
      fixed: 1,
      awaitingAcceptance: 1,
      notCompleted: 0,
      accepted: 0,
      totalFetched: 1,
    });
    expect(run.acceptanceBranch).toMatch(/^fix\/\d{4}-\d{2}-\d{2}_id_712374811$/);
    expect(run.mergeSkipped).toEqual([]);
    expect(run.logDir).toBe(`.doctor-log/${run.date}_id_712374811/`);
    expect(h.notifications.length).toBeGreaterThanOrEqual(1);
    expect(h.review.calls).toHaveLength(1);
    expect(h.review.calls[0].requirement.developmentBranch).toBe('main');
    expect(h.git.calls.some(([name]) => name === 'mergeIntoAcceptance')).toBe(true);
    expect(h.git.calls.some(([name]) => name === 'syncAcceptanceCheckouts')).toBe(true);

    // log written in completed bucket with the documented schema
    const logPath = path.join(h.repoDir, run.logDir, 'completed', 'bug_id_9001.json');
    const log = JSON.parse(await fs.readFile(logPath, 'utf8'));
    expect(log.schemaVersion).toBe(1);
    expect(log.bug_id).toBe('9001');
    expect(log.requirement_id).toBe('712374811');
    expect(log.status).toBe('completed');
    expect(log.acceptance_status).toBeNull();
    expect(log.commit).toContain('[712374811]');
    expect(log.mr.url).toContain('/mr/1');
    expect(log.self_check.passed).toBe(true);

    // readDoctorLog: file + directory view
    const fileView = await h.service.readDoctorLog(h.project.id, `${run.logDir}completed/bug_id_9001.json`);
    expect(fileView.format).toBe('json');
    expect(JSON.parse(fileView.content).bug_id).toBe('9001');
    const dirView = await h.service.readDoctorLog(h.project.id, run.logDir);
    expect(dirView.isDirectory).toBe(true);
    expect(dirView.entries.some((e) => e.kind === 'file' && e.path.endsWith('completed/bug_id_9001.json'))).toBe(true);
    await expect(h.service.readDoctorLog(h.project.id, '.doctor-log/../../package.json')).rejects.toMatchObject({
      code: 'invalid_path',
    });

    // pending pool no longer contains the fixed bug
    expect(h.service.getSnapshot().pendingPool[reqId].some((b) => b.bugId === '9001')).toBe(false);

    // Before acceptance cleanup is refused (the worktree may still be needed for rework).
    const blockedBeforeAccept = await h.service.cleanupWorktree(bugKey);
    expect(blockedBeforeAccept.ok).toBe(false);
    expect(blockedBeforeAccept.message).toContain('验收通过');

    // accept: log → feishu transition (best effort) → counts
    h.feishu.calls.length = 0;
    const accepted = await h.service.accept(bugKey);
    expect(accepted.bug.acceptanceStatus).toBe('accepted');
    expect(accepted.bug.acceptedAt).toBeTruthy();
    expect(accepted.transition.ok).toBe(true);
    expect(accepted.transition.to).toBe('待验证');
    const transCall = h.feishu.calls.find(([name]) => name === 'transitionBug');
    expect(transCall).toBeTruthy();
    expect(transCall[1]).toMatchObject({ projectKey: h.requirement.projectKey, bugId: '9001' });
    expect(transCall[1].targets).toEqual(['处理中', '待验证']);

    const logAccepted = JSON.parse(await fs.readFile(logPath, 'utf8'));
    expect(logAccepted.acceptance_status).toBe('accepted');
    expect(logAccepted.accepted_at).toBeTruthy();
    expect(logAccepted.feishu_state.to).toBe('待验证');
    const runAfterAccept = await h.service.getRun(first.runKey);
    expect(runAfterAccept.status).toBe('completed');
    expect(runAfterAccept.counts).toMatchObject({ accepted: 1, awaitingAcceptance: 0 });

    // Once accepted, cleanup is an explicit confirmed action. It does NOT stay blocked on the
    // local (often stale) mr.merged flag: the live check below may still report false, and the
    // cleanup still removes the worktree and both branches.
    expect(accepted.bug.mr.merged).toBe(false);
    const cleaned = await h.service.cleanupWorktree(bugKey);
    expect(cleaned.ok).toBe(true);
    expect(h.review.checkMergedCalls).toHaveLength(1);
    const cleanupCall = h.git.calls.find(([name]) => name === 'cleanupWorktree');
    expect(cleanupCall).toBeTruthy();
    expect(cleanupCall[1]).toMatchObject({ branch: 'fix/bug-9001', deleteBranches: true });
    expect((await h.service.getBug(bugKey)).worktree).toBeNull();
    expect(
      h.service
        .getSnapshot()
        .bugs.find((b) => b.bugKey === bugKey)
        .phases.some((p) => p.title === '清理 worktree'),
    ).toBe(true);
  });

  it('cleanup refreshes a stale mr.merged flag and removes the local worktree plus local/remote branches', async () => {
    const h = await hostWithDefects([makeDefect('9005')]);
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9005`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    await h.service.accept(bugKey);
    let bug = await h.service.getBug(bugKey);
    expect(bug.acceptanceStatus).toBe('accepted');
    expect(bug.mr.merged).toBe(false); // the plugin-created MR starts unmerged; the user merges it elsewhere
    expect(bug.worktree).toBeTruthy();

    h.review.checkMergedResult = true;
    const result = await h.service.cleanupWorktree(bugKey);
    expect(result.ok).toBe(true);
    expect(h.review.checkMergedCalls).toHaveLength(1);
    expect(h.review.checkMergedCalls[0].bug).toMatchObject({ bugKey, bugId: '9005' });
    expect(h.review.checkMergedCalls[0].requirement).toMatchObject({
      workItemId: h.requirement.workItemId,
      projectId: h.project.id,
    });
    bug = await h.service.getBug(bugKey);
    expect(bug.mr.merged).toBe(true); // refreshed and persisted for the UI/log
    expect(bug.worktree).toBeNull();
    expect(bug.branch).toBe('fix/bug-9005');
    expect(bug.worktreeCleanedAt).toBeTruthy();
    const cleanupCall = h.git.calls.find(([name]) => name === 'cleanupWorktree');
    expect(cleanupCall[1]).toMatchObject({
      branch: 'fix/bug-9005',
      deleteBranches: true,
    });
    expect(cleanupCall[1].worktree).toContain('wt-bug-9005');
    const cleanupPhase = bug.phases.find((p) => p.title === '清理 worktree');
    expect(cleanupPhase.detail).toContain('本地与远端分支');
    expect(cleanupPhase.detail).toContain('MR 记录保留');
  });

  it('keeps the worktree address for retry when local cleanup succeeds but remote branch deletion fails', async () => {
    const h = await hostWithDefects([makeDefect('9006')]);
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9006`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    await h.service.accept(bugKey);
    await h.service.registry.mutate((state) => {
      const b = state.bugs.find((x) => x.bugKey === bugKey);
      b.mr = { ...b.mr, merged: true };
    });
    h.git.cleanupResult = {
      ok: false,
      localRemoved: true,
      message: '本地 worktree 已清理，但分支清理未完成：远端分支删除失败。可再次点击重试。',
    };
    const failed = await h.service.cleanupWorktree(bugKey);
    expect(failed.ok).toBe(false);
    expect(failed.message).toContain('可再次点击重试');
    let bug = await h.service.getBug(bugKey);
    expect(bug.worktree).toBeTruthy();
    expect(bug.phases.some((p) => p.title === '清理 worktree 未完成')).toBe(true);

    h.git.cleanupResult = { ok: true, message: 'worktree 已清理，本地与远端分支 fix/bug-9006 已删除。' };
    const retried = await h.service.cleanupWorktree(bugKey);
    expect(retried.ok).toBe(true);
    bug = await h.service.getBug(bugKey);
    expect(bug.worktree).toBeNull();
  });

  it('refuses cleanup before touching git when the recorded branch belongs to another bug', async () => {
    const h = await hostWithDefects([makeDefect('9007')]);
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9007`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    await h.service.accept(bugKey);
    await h.service.registry.mutate((state) => {
      const b = state.bugs.find((x) => x.bugKey === bugKey);
      b.branch = 'fix/bug-9999';
    });
    const before = h.git.calls.filter(([name]) => name === 'cleanupWorktree').length;
    const result = await h.service.cleanupWorktree(bugKey);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('不是预期的 fix/bug-9007');
    expect(h.git.calls.filter(([name]) => name === 'cleanupWorktree')).toHaveLength(before);
    const bug = await h.service.getBug(bugKey);
    expect(bug.worktree).toBeTruthy();
    expect(bug.worktreeCleanedAt).toBeUndefined();
  });

  it('cleanup refuses while the bug is still active or in a busy status', async () => {
    const h = await hostWithDefects([makeDefect('9008')]);
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9008`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    await h.service.accept(bugKey);
    const cleanupCalls = () => h.git.calls.filter(([name]) => name === 'cleanupWorktree').length;
    const before = cleanupCalls();

    h.service.runner.active.set(bugKey, {
      runKey: 'in-flight',
      controller: new AbortController(),
      bugId: '9008',
      startedAt: Date.now(),
    });
    const activeResult = await h.service.cleanupWorktree(bugKey);
    h.service.runner.active.delete(bugKey);
    expect(activeResult.ok).toBe(false);
    expect(activeResult.message).toContain('缺陷正在修复中，不能清理 worktree');
    expect(cleanupCalls()).toBe(before);

    await h.service.registry.mutate((state) => {
      state.bugs.find((b) => b.bugKey === bugKey).status = 'fixing';
    });
    const busyResult = await h.service.cleanupWorktree(bugKey);
    expect(busyResult.ok).toBe(false);
    expect(busyResult.message).toContain('缺陷正在修复中，不能清理 worktree');
    expect(cleanupCalls()).toBe(before);
    expect((await h.service.getBug(bugKey)).worktree).toBeTruthy();
  });

  it('cleanup refuses before calling git when the worktree is checked out on another branch', async () => {
    const h = await hostWithDefects([makeDefect('9009')]);
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9009`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    await h.service.accept(bugKey);
    const before = h.git.calls.filter(([name]) => name === 'cleanupWorktree').length;
    h.git.currentBranch = async () => 'fix/bug-9999';

    const result = await h.service.cleanupWorktree(bugKey);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('worktree 当前位于分支 fix/bug-9999');
    expect(h.git.calls.filter(([name]) => name === 'cleanupWorktree')).toHaveLength(before);
    expect((await h.service.getBug(bugKey)).worktree).toBeTruthy();
  });

  it('accept 时飞书流转失败不会回滚本地验收；再次 accept 会重试流转', async () => {
    const h = await hostWithDefects([makeDefect('9101')]);
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9101`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    h.feishu.transitionError = new Error('飞书接口暂时不可用');
    const first = await h.service.accept(bugKey);
    expect(first.bug.acceptanceStatus).toBe('accepted'); // local acceptance kept
    expect(first.transition.ok).toBe(false);
    expect(first.bug.feishuState.failed).toBe(true);
    expect(first.bug.feishuState.attempts).toBe(1);
    const log = await h.service.logstore.findLatest(h.repoDir, '9101');
    expect(log.doc.acceptance_status).toBe('accepted');
    expect(log.doc.feishu_state.failed).toBe(true);

    h.feishu.transitionError = null;
    const retry = await h.service.accept(bugKey);
    expect(retry.transition.ok).toBe(true);
    expect(retry.bug.feishuState.failed).toBe(false);
    expect(retry.bug.feishuState.attempts).toBe(2);
    expect(retry.bug.acceptanceStatus).toBe('accepted');
  });

  it('reject → 立即返工（复用 worktree），返工成功后 acceptance 清空、rework_count=1、旧 run 计数回落', async () => {
    const h = await hostWithDefects([makeDefect('9002')]);
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9002`;
    const first = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    const before = await h.service.getBug(bugKey);
    expect(before.status).toBe('completed');

    const rejected = await h.service.reject(bugKey, '按钮颜色仍然不对');
    expect(rejected.acceptanceStatus).toBe('rejected');
    expect(rejected.acceptanceFeedback).toBe('按钮颜色仍然不对');
    expect(rejected.reworkCount).toBe(1);
    expect(rejected.status).toBe('queued');
    expect(rejected.runKey).not.toBe(first.runKey);
    expect(rejected.runKey).toMatch(/#manual-2$/);
    const oldRunAfterReject = await h.service.getRun(first.runKey);
    expect(oldRunAfterReject.counts.awaitingAcceptance).toBe(0);

    await h.service.runner.waitForIdle();
    const after = await h.service.getBug(bugKey);
    expect(after.status).toBe('completed');
    expect(after.acceptanceStatus).toBeNull();
    expect(after.acceptanceFeedback).toBeNull();
    expect(after.reworkCount).toBe(1);
    expect(after.commitHash).not.toBe(before.commitHash);
    const reworkRun = await h.service.getRun(rejected.runKey);
    expect(reworkRun.trigger).toBe('rework');
    expect(reworkRun.status).toBe('ready_for_acceptance');
    expect(reworkRun.counts.fixed).toBe(1);

    const ensures = h.git.calls.filter(([name]) => name === 'ensureWorktree').map(([, v]) => v);
    expect(ensures).toHaveLength(2);
    expect(ensures[1].reused).toBe(true);
    expect(ensures[1].worktree).toBe(ensures[0].worktree);
    // the rework prompt carries the acceptance feedback and the rework template
    const reworkPrompt = h.driver.state.calls[h.driver.state.calls.length - 1].prompt;
    expect(reworkPrompt).toContain('按钮颜色仍然不对');
    expect(reworkPrompt).toContain('返工');
    // latest log: completed, acceptance null, rework_count 1
    const latest = await h.service.logstore.findLatest(h.repoDir, '9002');
    expect(latest.doc.status).toBe('completed');
    expect(latest.doc.acceptance_status).toBeNull();
    expect(latest.doc.rework_count).toBe(1);
  });

  it('rejected rework interrupted by user keeps acceptanceStatus/feedback for 继续修复', async () => {
    const h = await hostWithDefects([makeDefect('9014')]);
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9014`;
    const first = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await gate;
    };
    const rejected = await h.service.reject(bugKey, '虚线颜色不对');
    await waitUntil(() => h.driver.state.calls.length === 2);
    await h.service.abortFix(bugKey);
    release();
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('interrupted');
    expect(bug.acceptanceStatus).toBe('rejected');
    expect(bug.acceptanceFeedback).toBe('虚线颜色不对');
    const run = await h.service.getRun(rejected.runKey);
    expect(run.counts.notCompleted).toBe(0);
    expect(run.counts.interrupted).toBe(1);
    expect(first.runKey).not.toBe(rejected.runKey);
  });

  it('not_completed → addSupplement → 返工成功', async () => {
    const h = await hostWithDefects([makeDefect('9003')]);
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9003`;
    h.driver.setScript({ outcome: 'not_completed', reasonCode: 'cannot_reproduce', reason: '按步骤在本地未能复现' });
    const first = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    let bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('cannot_reproduce');
    expect(bug.reason).toContain('未能复现');
    const failedRun = await h.service.getRun(first.runKey);
    expect(failedRun.status).toBe('failed');
    expect(failedRun.counts.notCompleted).toBe(1);
    const ncLogPath = path.join(h.repoDir, failedRun.logDir, 'not-completed', 'bug_id_9003.json');
    const ncLog = JSON.parse(await fs.readFile(ncLogPath, 'utf8'));
    expect(ncLog.status).toBe('not_completed');
    expect(ncLog.reason_code).toBe('cannot_reproduce');

    h.driver.setScript({});
    const supplemented = await h.service.addSupplement(bugKey, '补充：先切换到详情页再点导出');
    expect(supplemented.supplementNote).toContain('先切换到详情页');
    expect(supplemented.reworkCount).toBe(1);
    expect(supplemented.status).toBe('queued');
    // the log remains not_completed until the new run completes
    const midLog = await h.service.logstore.findLatest(h.repoDir, '9003');
    expect(midLog.doc.status).toBe('not_completed');
    expect(midLog.doc.supplement_note).toContain('先切换到详情页');

    await h.service.runner.waitForIdle();
    bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(bug.reworkCount).toBe(1);
    const reworkRun = await h.service.getRun(bug.runKey);
    expect(reworkRun.trigger).toBe('manual');
    expect(reworkRun.status).toBe('ready_for_acceptance');
    const prompt = h.driver.state.calls[h.driver.state.calls.length - 1].prompt;
    expect(prompt).toContain('补充：先切换到详情页');
    const finalLog = await h.service.logstore.findLatest(h.repoDir, '9003');
    expect(finalLog.doc.status).toBe('completed');
    expect(finalLog.doc.acceptance_status).toBeNull();
    expect(finalLog.doc.rework_count).toBe(1);
  });
});

describe('跨天返工沿用同一条本地验收分支', () => {
  it('第二天返工时复用需求已有的验收分支，不再按新日期另建一条', async () => {
    const h = await hostWithDefects([makeDefect('9016')]);
    const reqId = h.requirement.id;
    await h.service.refreshPending(reqId);
    const bugKey = `${h.project.id}:9016`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    const first = await h.service.getBug(bugKey);
    const firstBranch = first.acceptanceBranch;
    expect(firstBranch).toBeTruthy();

    const nextDay = () => new Date('2027-01-01T02:00:00.000Z');
    h.service.now = nextDay;
    h.service.runner.now = nextDay;
    h.service.scheduler.now = nextDay;

    await h.service.reject(bugKey, '第二天继续返工');
    await h.service.runner.waitForIdle();

    const second = await h.service.getBug(bugKey);
    expect(second.status).toBe('completed');
    expect(second.acceptanceBranch).toBe(firstBranch);
    const run = await h.service.getRun(second.runKey);
    expect(run.date).toBe('2027-01-01');
    expect(run.acceptanceBranch).toBe(firstBranch);
    const ensures = h.git.calls.filter(([name]) => name === 'ensureAcceptanceWorktree');
    expect(ensures).toHaveLength(2);
    expect(ensures[1][1].branch).toBe(firstBranch);
  });

  it('第二天同一需求的新 bug 也合入同一条验收分支', async () => {
    const h = await hostWithDefects([makeDefect('9017'), makeDefect('9018')]);
    const reqId = h.requirement.id;
    await h.service.refreshPending(reqId);
    const bugA = `${h.project.id}:9017`;
    await h.service.startManualFix(bugA);
    await h.service.runner.waitForIdle();
    const firstBranch = (await h.service.getBug(bugA)).acceptanceBranch;
    expect(firstBranch).toBeTruthy();

    const nextDay = () => new Date('2027-01-02T02:00:00.000Z');
    h.service.now = nextDay;
    h.service.runner.now = nextDay;
    h.service.scheduler.now = nextDay;

    const bugB = `${h.project.id}:9018`;
    await h.service.startManualFix(bugB);
    await h.service.runner.waitForIdle();

    const b = await h.service.getBug(bugB);
    expect(b.status).toBe('completed');
    expect(b.acceptanceBranch).toBe(firstBranch);
    expect(b.branchMergedIntoAcceptance).toBe(true);
    expect(b.mergeSkipped).toBe(false);
    const ensures = h.git.calls.filter(([name]) => name === 'ensureAcceptanceWorktree');
    expect(ensures).toHaveLength(2);
    expect(ensures[1][1].branch).toBe(firstBranch);
  });

  it('_acceptanceBranchFor 取同一需求最早 startedAt 的验收分支，忽略其他需求和空分支', async () => {
    const h = await hostWithDefects([]);
    const reqId = h.requirement.id;
    await h.service.registry.mutate((state) => {
      state.runs.push(
        {
          requirementId: reqId,
          startedAt: '2026-12-28T02:00:00.000Z',
          acceptanceBranch: 'fix/2026-12-28_id_712374811',
        },
        {
          requirementId: reqId,
          startedAt: '2026-12-26T02:00:00.000Z',
          acceptanceBranch: 'fix/2026-12-26_id_712374811',
        },
        { requirementId: reqId, startedAt: '2026-12-20T02:00:00.000Z', acceptanceBranch: null },
        {
          requirementId: 'another-req',
          startedAt: '2026-12-01T02:00:00.000Z',
          acceptanceBranch: 'fix/2026-12-01_id_999999999',
        },
      );
    });

    expect(h.service.runner._acceptanceBranchFor(reqId)).toBe('fix/2026-12-26_id_712374811');
    expect(h.service.runner._acceptanceBranchFor('missing-requirement')).toBeNull();
  });
});

describe('gate failure & pipeline failure branches', () => {
  it('Trellis 门禁失败：整轮 gate_failed，bug 写 not-completed（trellis_missing），不建 worktree/不启动会话', async () => {
    const trellisResult = {
      ok: false,
      version: null,
      versionMatches: false,
      warnings: [],
      missing: ['未找到 .trellis/ 目录（Trellis 尚未初始化）'],
      checks: {},
    };
    const h = await createTestHost({ trellisResult });
    h.feishu.defects = [makeDefect('9201'), makeDefect('9202')];
    const refreshed = await h.service.refreshPending(h.requirement.id);
    expect(refreshed.pending).toHaveLength(2);
    const bugKey = `${h.project.id}:9201`;
    const started = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('trellis_missing');
    expect(bug.worktree).toBeNull();
    expect(h.driver.state.calls).toHaveLength(0);
    expect(h.git.calls.some(([name]) => name === 'ensureWorktree')).toBe(false);
    const run = await h.service.getRun(started.runKey);
    expect(run.status).toBe('gate_failed');
    expect(run.gateError.code).toBe('trellis_missing');
    expect(run.gateError.logPath).toBe(run.logDir);
    const logPath = path.join(h.repoDir, run.logDir, 'not-completed', 'bug_id_9201.json');
    const log = JSON.parse(await fs.readFile(logPath, 'utf8'));
    expect(log.status).toBe('not_completed');
    expect(log.reason_code).toBe('trellis_missing');
  });

  it('推送持续失败（重试 2 次后）→ not_completed mr_push_failed，保留本地 commit；日志落 not-completed', async () => {
    const h = await hostWithDefects([makeDefect('9301')]);
    await h.service.refreshPending(h.requirement.id);
    h.git.failPush = 3;
    const bugKey = `${h.project.id}:9301`;
    const started = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('mr_push_failed');
    expect(bug.worktree).toBeTruthy();
    expect(bug.commitHash).toBeTruthy();
    expect(bug.mr).toBeNull();
    const pushCalls = h.git.calls.filter(([name]) => name === 'push');
    expect(pushCalls).toHaveLength(3); // 1 + 2 retries
    const run = await h.service.getRun(started.runKey);
    expect(run.status).toBe('failed');
    expect(run.counts.notCompleted).toBe(1);
    const log = await h.service.logstore.findLatest(h.repoDir, '9301');
    expect(log.bucket).toBe('not-completed');
    expect(log.doc.reason_code).toBe('mr_push_failed');
  });

  it('推送失败但本地 commit 已通过校验：仍合入验收分支并标记已合并', async () => {
    const h = await hostWithDefects([makeDefect('9302')]);
    await h.service.refreshPending(h.requirement.id);
    h.git.failPush = 3;
    const bugKey = `${h.project.id}:9302`;
    const started = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('mr_push_failed');
    expect(bug.commitHash).toBeTruthy();
    expect(bug.branchMergedIntoAcceptance).toBe(true);
    expect(bug.mergeSkipped).toBe(false);
    expect(bug.acceptanceBranch).toMatch(/^fix\/\d{4}-\d{2}-\d{2}_id_712374811$/);
    const run = await h.service.getRun(started.runKey);
    expect(run.acceptanceBranch).toBe(bug.acceptanceBranch);
    expect(run.mergeSkipped).toEqual([]);
    expect(h.git.calls.some(([name, args]) => name === 'mergeIntoAcceptance' && args.bugId === '9302')).toBe(true);
    expect(h.git.calls.some(([name]) => name === 'syncAcceptanceCheckouts')).toBe(true);
  });

  it('创建 MR 返回 409 时本地 commit 仍合入验收分支', async () => {
    const h = await hostWithDefects([makeDefect('9303')]);
    await h.service.refreshPending(h.requirement.id);
    h.service.runner.config.retryDelayMs = 0;
    let attempts = 0;
    h.review.create = async (ctx) => {
      h.review.calls.push(ctx);
      attempts += 1;
      throw new Error('HTTP 409：存在进行中的合并请求');
    };
    const bugKey = `${h.project.id}:9303`;
    const started = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    expect(attempts).toBe(3);
    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('mr_push_failed');
    expect(bug.branchMergedIntoAcceptance).toBe(true);
    expect(bug.mergeSkipped).toBe(false);
    const run = await h.service.getRun(started.runKey);
    expect(run.acceptanceBranch).toBe(bug.acceptanceBranch);
    expect(h.git.calls.some(([name, args]) => name === 'mergeIntoAcceptance' && args.bugId === '9303')).toBe(true);
  });

  it('提交信息不合规时自动 amend 补齐：[需求id] + Co-Authored-By 尾注', async () => {
    const h = await hostWithDefects([makeDefect('9401')]);
    await h.service.refreshPending(h.requirement.id);
    h.driver.setScript({ subject: '修复了一些问题', body: '随手备注' });
    const bugKey = `${h.project.id}:9401`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(bug.commit).toMatch(/^fix\([^)]+\): .+\[712374811\]$/);
    expect(bug.commit).toContain('修复了一些问题');
    expect(h.git.calls.some(([name]) => name === 'amendCommit')).toBe(true);
    const info = await h.git.commitInfo(bug.worktree);
    expect(info.body).toContain('Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>');
    expect(bug.selfCheck.passed).toBe(true);
  });

  it('自检未通过/超轮次 → not_completed self_check_exhausted，不进入 commit/review', async () => {
    const h = await hostWithDefects([makeDefect('9501')]);
    await h.service.refreshPending(h.requirement.id);
    h.driver.setScript({ selfCheck: { rounds: 4, passed: false, residual: ['边界条件没处理'] } });
    const bugKey = `${h.project.id}:9501`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('self_check_exhausted');
    expect(bug.reason).toContain('边界条件没处理');
    expect(h.review.calls).toHaveLength(0);
    expect(h.git.calls.some(([name]) => name === 'push')).toBe(false);
  });

  it('修复会话未产生任何提交 → not_completed（不会创建 MR 或验收分支）', async () => {
    const h = await hostWithDefects([makeDefect('9601')]);
    await h.service.refreshPending(h.requirement.id);
    h.driver.setScript({ commit: false });
    const bugKey = `${h.project.id}:9601`;
    const started = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('other');
    expect(bug.reason).toContain('提交');
    expect(h.review.calls).toHaveLength(0);
    const run = await h.service.getRun(started.runKey);
    expect(run.acceptanceBranch).toBeNull();
    expect(run.status).toBe('failed');
  });

  it('abortFix：等待中的会话被取消，bug=interrupted；不覆盖为 completed', async () => {
    const h = await hostWithDefects([makeDefect('9701')]);
    await h.service.refreshPending(h.requirement.id);
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await gate;
    };
    const bugKey = `${h.project.id}:9701`;
    const started = await h.service.startManualFix(bugKey);
    await waitUntil(() => h.driver.state.calls.length === 1);
    await h.service.abortFix(bugKey);
    release();
    await h.service.runner.waitForIdle();
    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('interrupted');
    expect(bug.acceptanceStatus).toBeNull();
    expect(bug.reasonCode).toBe('other');
    expect(bug.reason).toContain('用户终止');
    expect(h.driver.state.cancels.length).toBe(1);
    const run = await h.service.getRun(started.runKey);
    expect(run.status).toBe('failed');
    const log = await h.service.logstore.findLatest(h.repoDir, '9701');
    expect(log.bucket).toBe('not-completed');
    expect(log.doc.status).toBe('not_completed');
  });

  it('插件卸载后旧 Runner 的在途会话被取消，不能继续创建 MR', async () => {
    const h = await hostWithDefects([makeDefect('9702')]);
    await h.service.refreshPending(h.requirement.id);
    let release;
    const hold = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await hold;
    };
    const bugKey = `${h.project.id}:9702`;
    await h.service.startManualFix(bugKey);
    await waitUntil(() => h.driver.state.calls.length === 1);

    h.service.dispose();
    await waitUntil(() => h.driver.state.cancels.length === 1, { timeoutMs: 500 });
    expect(h.service.runner.isInFlight(bugKey)).toBe(true);

    release();
    await h.service.runner.waitForIdle();
    expect(h.review.calls).toHaveLength(0);
    expect(h.git.calls.some(([name]) => name === 'push')).toBe(false);
    expect((await h.service.getBug(bugKey)).status).not.toBe('completed');
    expect(h.service.runner.isInFlight(bugKey)).toBe(false);
  });

  it('在途 bug 即使被对账改成 interrupted，补充说明也不会再启动一层并发修复', async () => {
    const h = await hostWithDefects([makeDefect('9703')]);
    await h.service.refreshPending(h.requirement.id);
    let release;
    const hold = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await hold;
    };
    const bugKey = `${h.project.id}:9703`;
    await h.service.startManualFix(bugKey);
    await waitUntil(() => h.driver.state.calls.length === 1);
    await h.service.registry.mutate((state) => {
      state.bugs.find((b) => b.bugId === '9703').status = 'interrupted';
    });

    await expect(h.service.addSupplement(bugKey, '再起一轮')).rejects.toMatchObject({ code: 'conflict' });
    expect(h.driver.state.calls).toHaveLength(1);
    release();
    await h.service.runner.waitForIdle();
  });
});

describe('未修改生产代码门禁（cannot_reproduce）', () => {
  const historicalFiles = [
    'src/components/settings/__test__/FeishuChannelCardCliAuthSync.test.tsx',
    '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/check.jsonl',
    '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/implement.jsonl',
    '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/prd.md',
    '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/research/01-findings.md',
    '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/research/7240582173-screenshot.jpg',
    '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/task.json',
    '.trellis/workspace/chenzhihui/index.md',
    '.trellis/workspace/chenzhihui/journal-6.md',
  ];

  it('复刻 7240582173：只新增回归测试 + Trellis 文件 → cannot_reproduce，不 push/不建 MR，保留本地 commit 不改写', async () => {
    const h = await hostWithDefects([makeDefect('7240582173')]);
    await h.service.refreshPending(h.requirement.id);
    h.git.changedFilesResult = [...historicalFiles];
    // Message is deliberately non-compliant: the gate must run BEFORE commit validation/amend,
    // so the existing local commit must be preserved verbatim (no amend, no reset).
    h.driver.setScript({ subject: '补充飞书 CLI 授权刷新回归测试', body: '随手备注' });
    const bugKey = `${h.project.id}:7240582173`;
    const started = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('cannot_reproduce');
    expect(bug.reason).toBe('未修改生产代码（仅测试/文档），判定为无法复现');
    expect(bug.acceptanceStatus).toBeNull();
    expect(bug.mr).toBeNull();
    expect(h.review.calls).toHaveLength(0);
    expect(h.git.calls.some(([name]) => name === 'push')).toBe(false);
    expect(h.git.calls.some(([name]) => name === 'amendCommit')).toBe(false);

    // local commit still exists and was NOT rewritten by the commit-message validator
    const info = await h.git.commitInfo(bug.worktree);
    expect(info.subject).toBe('补充飞书 CLI 授权刷新回归测试');
    expect(bug.commitHash).toBe(info.hash);
    expect(bug.commit).toBe(info.subject);
    expect(bug.phases.some((p) => p.title === '变更范围门禁 · 未修改生产代码')).toBe(true);
    const changedCall = h.git.calls.find(([name]) => name === 'changedFiles');
    expect(changedCall?.[1].baseHead).toBe('base0000');

    const run = await h.service.getRun(started.runKey);
    expect(run.status).toBe('failed');
    expect(run.counts.notCompleted).toBe(1);
    expect(run.acceptanceBranch).toBeNull();

    const log = await h.service.logstore.findLatest(h.repoDir, '7240582173');
    expect(log.bucket).toBe('not-completed');
    expect(log.doc.reason_code).toBe('cannot_reproduce');
    expect(log.doc.reason).toBe('未修改生产代码（仅测试/文档），判定为无法复现');
    expect(log.doc.evidence.changedFiles).toEqual(historicalFiles);
    expect(log.doc.evidence.baseHead).toBe('base0000');
    expect(log.doc.evidence.head).toBe(info.hash);
  });

  it('含生产代码的混合变更 → 门禁不触发，照常 push 并创建 MR/PR', async () => {
    const h = await hostWithDefects([makeDefect('7240582174')]);
    await h.service.refreshPending(h.requirement.id);
    h.git.changedFilesResult = [
      'src/components/settings/FeishuChannelCard.tsx',
      'src/components/settings/__test__/FeishuChannelCardCliAuthSync.test.tsx',
      '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/prd.md',
    ];
    const bugKey = `${h.project.id}:7240582174`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(bug.reasonCode).toBeNull();
    expect(bug.mr).toBeTruthy();
    expect(h.review.calls).toHaveLength(1);
    expect(h.git.calls.some(([name]) => name === 'push')).toBe(true);
    const log = await h.service.logstore.findLatest(h.repoDir, '7240582174');
    expect(log.doc.status).toBe('completed');
  });

  it('旧脚本化 fake git 没有 changedFiles 方法 → 门禁跳过，旧流程不受影响', async () => {
    const h = await hostWithDefects([makeDefect('7240582175')]);
    await h.service.refreshPending(h.requirement.id);
    delete h.git.changedFiles;
    const bugKey = `${h.project.id}:7240582175`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(h.review.calls).toHaveLength(1);
  });

  it('git 读取变更列表失败 → 门禁不启用，不误伤原流程', async () => {
    const h = await hostWithDefects([makeDefect('7240582176')]);
    await h.service.refreshPending(h.requirement.id);
    h.git.changedFilesError = new Error('git diff failed (fake)');
    const bugKey = `${h.project.id}:7240582176`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(h.review.calls).toHaveLength(1);
  });

  it('doctor_report.outcome 非法（非 completed/not_completed）→ 按未完成处理，不 push/不建 MR', async () => {
    const h = await hostWithDefects([makeDefect('9801')]);
    await h.service.refreshPending(h.requirement.id);
    const originalLaunch = h.driver.launch.bind(h.driver);
    h.driver.launch = async (input) => ({ ...(await originalLaunch(input)), outcome: 'approved' });
    const bugKey = `${h.project.id}:9801`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('other');
    expect(bug.reason).toContain('doctor_report.outcome 非法');
    expect(h.review.calls).toHaveLength(0);
    expect(h.git.calls.some(([name]) => name === 'push')).toBe(false);
  });

  it('提交者邮箱取自项目 git 配置：注入 prompt，且提交作者/提交者与需求 ID 校验通过后才 push', async () => {
    const identity = { name: '陈智辉', email: 'chenzhihui@chabaidao.com' };
    const h = await hostWithDefects([makeDefect('9901')]);
    await h.service.refreshPending(h.requirement.id);
    h.git.ensureWorktreeCommitIdentity = async ({ worktree }) => {
      h.git.calls.push(['ensureWorktreeCommitIdentity', { worktree }]);
      return identity;
    };
    h.git.commitsBetween = async (worktree) => {
      const info = await h.git.commitInfo(worktree);
      return [{ hash: info.hash, subject: info.subject, authorEmail: identity.email, committerEmail: identity.email }];
    };
    const bugKey = `${h.project.id}:9901`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(h.git.calls.some(([name]) => name === 'ensureWorktreeCommitIdentity')).toBe(true);
    expect(h.driver.state.calls[0].prompt).toContain('chenzhihui@chabaidao.com');
    expect(h.driver.state.calls[0].prompt).toContain('陈智辉');
    expect(bug.phases.map((p) => p.title)).toEqual(expect.arrayContaining(['提交者身份确认', '提交身份校验通过']));
    expect(h.review.calls).toHaveLength(1);
  });

  it('会话把分支切到最新开发分支后，只校验 origin/<开发分支>..HEAD 的提交，不把旧基线历史算进来', async () => {
    const identity = { name: '陈智辉', email: 'chenzhihui@chabaidao.com' };
    const h = await hostWithDefects([makeDefect('9903')]);
    await h.service.refreshPending(h.requirement.id);
    h.git.ensureWorktreeCommitIdentity = async () => identity;
    const bases = [];
    h.git.commitsBetween = async (worktree, baseRef) => {
      bases.push(baseRef);
      const info = await h.git.commitInfo(worktree);
      if (baseRef === 'origin/main') {
        return [
          { hash: info.hash, subject: info.subject, authorEmail: identity.email, committerEmail: identity.email },
        ];
      }
      return [
        {
          hash: 'old0001',
          subject: 'chore: old history from another author',
          authorEmail: 'someone@example.com',
          committerEmail: 'someone@example.com',
        },
        { hash: info.hash, subject: info.subject, authorEmail: identity.email, committerEmail: identity.email },
      ];
    };
    const bugKey = `${h.project.id}:9903`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(h.review.calls).toHaveLength(1);
    expect(bases).toContain('origin/main');
    expect(h.git.calls.some(([name]) => name === 'push')).toBe(true);
  });

  it('提交作者/提交者不是固定云效邮箱 → not_completed，且不 push、不建 MR', async () => {
    const identity = { name: '陈智辉', email: 'chenzhihui@chabaidao.com' };
    const h = await hostWithDefects([makeDefect('9902')]);
    await h.service.refreshPending(h.requirement.id);
    h.git.ensureWorktreeCommitIdentity = async () => identity;
    h.git.commitsBetween = async (worktree) => {
      const info = await h.git.commitInfo(worktree);
      return [
        {
          hash: info.hash,
          subject: info.subject,
          authorEmail: 'czh740132583@gmail.com',
          committerEmail: 'BUG_DOCTOR',
        },
      ];
    };
    const bugKey = `${h.project.id}:9902`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('not_completed');
    expect(bug.reasonCode).toBe('other');
    expect(bug.reason).toContain('提交者邮箱 / 需求 ID 校验未通过');
    expect(bug.reason).toContain('czh740132583@gmail.com');
    expect(bug.reason).toContain('BUG_DOCTOR');
    expect(h.review.calls).toHaveLength(0);
    expect(h.git.calls.some(([name]) => name === 'push')).toBe(false);
  });
});

describe('提交标题附带需求 ID 开关', () => {
  it('关闭后接受普通 fix(<scope>) 标题，不再 amend，验收合并标题也不带后缀', async () => {
    const h = await hostWithDefects([makeDefect('9011')]);
    const off = await h.service.setSettings({ requireRequirementId: false });
    expect(off.requireRequirementId).toBe(false);
    await h.service.refreshPending(h.requirement.id);
    h.driver.setScript({ subject: 'fix(ui): 修复缺陷 #9011' });
    const bugKey = `${h.project.id}:9011`;
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(bug.commit).toBe('fix(ui): 修复缺陷 #9011');
    expect(h.git.calls.some(([name]) => name === 'amendCommit')).toBe(false);
    const merge = h.git.calls.find(([name]) => name === 'mergeIntoAcceptance');
    expect(merge?.[1]?.requirementId).toBeUndefined();
    expect(h.driver.state.calls.at(-1).prompt).toContain('不要给提交标题追加 [需求id] 后缀');
  });
});

describe('本地验收分支合并冲突自动交给 agent 解决', () => {
  it('冲突后会在验收 worktree 启动冲突解决会话，重试合并成功后不再 mergeSkipped', async () => {
    const h = await hostWithDefects([makeDefect('9012')]);
    const reqId = h.requirement.id;
    await h.service.refreshPending(reqId);
    h.git.mergeResult = { merged: false, conflict: true, message: 'CONFLICT (content): README.md' };
    h.driver.setScript(async (input) => {
      if (input.worktree.includes('acc-')) {
        // The conflict-resolution session finishes the merge in git; fake the outcome.
        h.git.mergeResult = { merged: true, conflict: false, message: '' };
        return {
          commit: false,
          outcome: 'completed',
          selfCheck: { rounds: 1, passed: true, residual: [] },
          fixSummary: '已解决验收分支合并冲突',
        };
      }
      return {};
    });
    const bugKey = `${h.project.id}:9012`;
    const started = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    expect(h.driver.state.calls).toHaveLength(2);
    const conflictCall = h.driver.state.calls[1];
    expect(conflictCall.worktree).toContain('acc-');
    expect(conflictCall.prompt).toContain('git merge --no-ff fix/bug-9012');
    expect(conflictCall.prompt).toContain('Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>');
    expect(conflictCall.prompt).toContain('[712374811]');
    expect(h.git.calls.filter(([name]) => name === 'mergeIntoAcceptance')).toHaveLength(2);

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(bug.branchMergedIntoAcceptance).toBe(true);
    expect(bug.mergeSkipped).toBe(false);
    expect(bug.phases.map((p) => p.title)).toEqual(
      expect.arrayContaining(['启动合并冲突解决会话', '已自动解决冲突并合入本地验收分支']),
    );
    const run = await h.service.getRun(started.runKey);
    expect(run.mergeSkipped).toEqual([]);
    expect(run.status).toBe('ready_for_acceptance');
  });

  it('冲突解决期间 bug 被重载对账标为中断，合入成功后仍应恢复为待验收', async () => {
    const h = await hostWithDefects([makeDefect('9013')]);
    const reqId = h.requirement.id;
    await h.service.refreshPending(reqId);
    h.git.mergeResult = { merged: false, conflict: true, message: 'CONFLICT (content): README.md' };
    h.driver.setScript(async (input) => {
      if (input.worktree.includes('acc-')) {
        // Simulate a host reload: reconcile() marked the in-flight bug as interrupted while the
        // conflict-resolution session was still running.
        await h.service.registry.mutate((state) => {
          const bug = state.bugs.find((b) => b.bugId === '9013');
          bug.status = 'interrupted';
          bug.reasonCode = 'other';
          bug.reason = '进程重启 · 本次修复会话已中断，可在 UI 补充说明或重试';
          bug.statusDetail = bug.reason;
          bug.elapsedLabel = '已中断';
        });
        h.git.mergeResult = { merged: true, conflict: false, message: '' };
        return {
          commit: false,
          outcome: 'completed',
          selfCheck: { rounds: 1, passed: true, residual: [] },
          fixSummary: '已解决验收分支合并冲突',
        };
      }
      return {};
    });
    const bugKey = `${h.project.id}:9013`;
    const started = await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(bug.acceptanceStatus).toBeNull();
    expect(bug.reason).toBeNull();
    expect(bug.branchMergedIntoAcceptance).toBe(true);
    expect(bug.mergeSkipped).toBe(false);
    expect(bug.acceptanceBranch).toBeTruthy();
    const run = await h.service.getRun(started.runKey);
    expect(run.status).toBe('ready_for_acceptance');
    expect(run.counts.fixed).toBe(1);
    expect(run.counts.awaitingAcceptance).toBe(1);
  });

  it('重载后仍持旧快照的新实例写入时，不会把已恢复的待验收状态覆盖回中断', async () => {
    const h = await hostWithDefects([makeDefect('9014')]);
    await h.service.refreshPending(h.requirement.id);
    h.git.mergeResult = { merged: false, conflict: true, message: 'CONFLICT (content): README.md' };
    const bugKey = `${h.project.id}:9014`;
    const started = await h.service.startManualFix(bugKey);
    // A plugin reload creates a fresh service/registry from the state on disk while the old
    // Runner keeps waiting on its DSH session.
    const reloaded = new Registry({ dataDir: h.dataDir, config: h.service.registry.config, logger: silentLogger });
    await reloaded.load();
    h.driver.setScript(async (input) => {
      if (input.worktree.includes('acc-')) {
        await reloaded.mutate((state) => {
          const bug = state.bugs.find((b) => b.bugId === '9014');
          bug.status = 'interrupted';
          bug.reasonCode = 'other';
          bug.reason = '进程重启 · 本次修复会话已中断，可在 UI 补充说明或重试';
          bug.statusDetail = bug.reason;
        });
        h.git.mergeResult = { merged: true, conflict: false, message: '' };
        return {
          commit: false,
          outcome: 'completed',
          selfCheck: { rounds: 1, passed: true, residual: [] },
          fixSummary: '已解决验收分支合并冲突',
        };
      }
      return {};
    });
    await h.service.runner.waitForIdle();

    // The reloaded instance's later mutation (e.g. refreshPending) must not write its old
    // snapshot back over the newer completed state.
    await reloaded.mutate((state) => {
      state.settings.notifyCard = true;
    });

    const bug = await h.service.getBug(bugKey);
    expect(bug.status).toBe('completed');
    expect(bug.acceptanceStatus).toBeNull();
    expect(bug.branchMergedIntoAcceptance).toBe(true);
    expect(bug.acceptanceBranch).toBeTruthy();
    const run = await h.service.getRun(started.runKey);
    expect(run.status).toBe('ready_for_acceptance');
    const raw = JSON.parse(await fs.readFile(path.join(h.dataDir, 'data', 'registry.json'), 'utf8'));
    expect(raw.bugs.find((b) => b.bugId === '9014').status).toBe('completed');
  });
});
