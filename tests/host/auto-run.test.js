// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestHost, makeDefect, waitUntil } from './helpers.js';
import { formatLocalDate } from '../../src/host/util/rrule-lite.js';

const TZ = 'Asia/Shanghai';

async function dueTrigger(h) {
  const trigger = await h.service.upsertTrigger(h.requirement.id, {
    mode: 'cron',
    preset: 'daily',
    expr: '0 1 * * *',
    timezone: TZ,
    enabled: true,
    label: '每天 01:00',
  });
  // Pretend nextFire was persisted two days ago (Host was down / trigger is overdue).
  await h.service.registry.mutate((state) => {
    const t = state.triggers.find((x) => x.id === trigger.id);
    t.nextFire = new Date(Date.now() - 2 * 86_400_000).toISOString();
  });
  return trigger;
}

describe('auto run through Scheduler.tick → Runner (fake git/feishu/driver/review)', () => {
  it('tick fires one auto run; pulls pending defects; fixes them in parallel; writes logs; merges acceptance; notifies', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9001'), makeDefect('9002')];
    const trigger = await dueTrigger(h);
    const result = await h.service.tick();
    expect(result.errors).toEqual([]);
    expect(result.fired).toHaveLength(1);
    expect(result.fired[0].triggerId).toBe(trigger.id);
    expect(result.fired[0].runKey).toMatch(/^712374811@\d{4}-\d{2}-\d{2}$/);
    await h.service.runner.waitForIdle();

    const runKey = result.fired[0].runKey;
    const run = await h.service.getRun(runKey);
    expect(run.trigger).toBe('auto');
    expect(run.status).toBe('ready_for_acceptance');
    expect(run.counts).toMatchObject({
      fixed: 2,
      awaitingAcceptance: 2,
      notCompleted: 0,
      accepted: 0,
      totalFetched: 2,
      skipped: 0,
    });
    expect(run.pulledCount).toBe(2);
    expect(run.skippedCount).toBe(0);
    expect(run.acceptanceBranch).toMatch(/^fix\/\d{4}-\d{2}-\d{2}_id_712374811$/);
    expect(run.mergeSkipped).toEqual([]);
    expect(run.date).toBe(formatLocalDate(new Date(), TZ));
    expect(h.driver.state.calls).toHaveLength(2);
    expect(h.review.calls).toHaveLength(2);
    expect(h.review.calls.every((c) => c.requirement.developmentBranch === 'main')).toBe(true);
    const merges = h.git.calls.filter(([n]) => n === 'mergeIntoAcceptance');
    expect(merges).toHaveLength(2);
    expect(merges.map(([, v]) => v.bugBranch).sort()).toEqual(['fix/bug-9001', 'fix/bug-9002']);

    const bugs = await h.service.listBugs({ runKey });
    expect(bugs.map((b) => b.status)).toEqual(['completed', 'completed']);
    expect(bugs.every((b) => b.acceptanceStatus === null)).toBe(true);
    expect(h.notifications).toHaveLength(1);
    expect(h.notifications[0].run.runKey).toBe(runKey);
    expect(h.notifications[0].bugs).toHaveLength(2);
    // logs exist for both completed bugs and pending pool was consumed
    const dir = path.join(h.repoDir, run.logDir, 'completed');
    expect((await fs.readdir(dir)).sort()).toEqual(['bug_id_9001.json', 'bug_id_9002.json']);
    expect(h.service.getSnapshot().pendingPool[h.requirement.id]).toEqual([]);
    // trigger advanced and the consumed occurrence is recorded
    const t = h.service.getSnapshot().triggers.find((x) => x.id === trigger.id);
    expect(new Date(t.nextFire).getTime()).toBeGreaterThan(Date.now());
    expect(h.service.registry.state.consumedOccurrences[trigger.id]).toHaveLength(1);

    // ticking again at the same time does nothing
    const again = await h.service.tick();
    expect(again.fired).toEqual([]);
    expect(again.errors).toEqual([]);
    expect(h.driver.state.calls).toHaveLength(2);
  });

  it('next auto run: completed-but-unaccepted bugs hit matrix rule 3 → skipped, no new worktree/session', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9001'), makeDefect('9002')];
    await dueTrigger(h);
    const first = await h.service.tick();
    await h.service.runner.waitForIdle();
    expect(first.fired).toHaveLength(1);
    const sessionCallsAfterFirst = h.driver.state.calls.length;
    const worktreeCallsAfterFirst = h.git.calls.filter(([n]) => n === 'ensureWorktree').length;

    // A new date occurrence (manual startAutoRun with tomorrow's date) runs another automatic sweep.
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    const second = await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      occurrenceAt: tomorrow,
      triggerId: 'manual-test',
    });
    await h.service.runner.waitForIdle();
    const run = await h.service.getRun(second.runKey);
    expect(run.trigger).toBe('auto');
    expect(run.counts).toMatchObject({ totalFetched: 2, skipped: 2, fixed: 0, awaitingAcceptance: 0, notCompleted: 0 });
    expect(run.skippedCount).toBe(2);
    expect(run.status).toBe('completed'); // nothing to do
    expect(h.driver.state.calls.length).toBe(sessionCallsAfterFirst);
    expect(h.git.calls.filter(([n]) => n === 'ensureWorktree').length).toBe(worktreeCallsAfterFirst);
    // old bug records were not overwritten with skipped_by_matrix; they remain awaiting acceptance
    const bugs = await h.service.listBugs({});
    expect(bugs.filter((b) => b.bugKey.startsWith(`${h.project.id}:`)).every((b) => b.status === 'completed')).toBe(
      true,
    );
  });

  it('historical log re-check: a bug whose Feishu status is no longer 待处理 is skipped by rule 2', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9001')];
    await dueTrigger(h);
    const first = await h.service.tick();
    await h.service.runner.waitForIdle();
    expect(first.fired).toHaveLength(1);
    const callsBefore = h.driver.state.calls.length;

    // Next day: no pending defects in the query, but 9001 (with a log) is now 处理中 on Feishu.
    h.feishu.defects = [];
    const baseDetail = await h.feishu.fetchDefect({ bugId: '9001' });
    h.feishu.defectDetails.set('9001', { ...baseDetail, status: '处理中' });
    const second = await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      occurrenceAt: new Date(Date.now() + 86_400_000).toISOString(),
      triggerId: 'manual-test',
    });
    await h.service.runner.waitForIdle();
    const run = await h.service.getRun(second.runKey);
    // the historical bug was evaluated (rule 2 skip) rather than re-fixed
    expect(run.counts.skipped).toBe(1);
    expect(run.skippedCount).toBe(1);
    expect(run.counts.fixed).toBe(0);
    expect(h.driver.state.calls.length).toBe(callsBefore);
    const bug = await h.service.getBug(`${h.project.id}:9001`);
    expect(bug.status).toBe('completed'); // untouched by the skip
    expect(bug.runKey).toBe(first.fired[0].runKey);
  });

  it('new first-fix + rule 5 rework in the same auto plan: rework reuses the existing worktree and carries feedback', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9001')];
    await dueTrigger(h);
    const first = await h.service.tick();
    await h.service.runner.waitForIdle();
    expect(first.fired).toHaveLength(1);

    // Simulate a persisted rejected log without an active rework run (e.g. crash after reject).
    const bugKey = `${h.project.id}:9001`;
    const bug = await h.service.getBug(bugKey);
    const oldRun = await h.service.getRun(bug.runKey);
    await h.service.registry.mutate((state) => {
      const b = state.bugs.find((x) => x.bugKey === bugKey);
      b.acceptanceStatus = 'rejected';
      b.acceptanceFeedback = '字体颜色不对';
      b.status = 'completed';
      b.reworkCount = 1;
    });
    await h.service.logstore.updateLatest(h.repoDir, '9001', {
      acceptance_status: 'rejected',
      acceptance_feedback: '字体颜色不对',
      rejected_at: new Date().toISOString(),
      rework_count: 1,
    });

    h.feishu.defects = [makeDefect('9001'), makeDefect('9003')];
    const second = await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      occurrenceAt: new Date(Date.now() + 86_400_000).toISOString(),
      triggerId: 'manual-test',
    });
    await h.service.runner.waitForIdle();
    const run = await h.service.getRun(second.runKey);
    expect(run.counts).toMatchObject({ fixed: 2, awaitingAcceptance: 2, notCompleted: 0, totalFetched: 2, skipped: 0 });
    const reworked = await h.service.getBug(bugKey);
    expect(reworked.status).toBe('completed');
    expect(reworked.reworkCount).toBe(1); // rule 5 keeps the reject-incremented rework count (no double bump)
    expect(reworked.worktree).toBe(bug.worktree);
    const ensures = h.git.calls.filter(([n]) => n === 'ensureWorktree').map(([, v]) => v);
    expect(ensures.filter((v) => v.worktree === bug.worktree).length).toBe(2);
    expect(ensures.filter((v) => v.worktree === bug.worktree)[1].reused).toBe(true);
    const reworkCall = h.driver.state.calls.find((c) => c.bug?.bugId === '9001' && c.mode === 'rework');
    expect(reworkCall).toBeTruthy();
    expect(reworkCall.prompt).toContain('字体颜色不对');
    expect(oldRun.runKey).not.toBe(second.runKey);
  });

  it('同一天再次到点：重新拉取最新缺陷列表并创建新的 auto 轮次（不按日期跳过）', async () => {
    const h = await createTestHost();
    h.feishu.defects = [];
    await dueTrigger(h);

    const first = await h.service.tick();
    await h.service.runner.waitForIdle();
    expect(first.fired).toHaveLength(1);
    const firstRunKey = first.fired[0].runKey;
    const firstRun = await h.service.getRun(firstRunKey);
    expect(firstRun.counts.totalFetched).toBe(0);

    // 同一天晚些时候才出现新的待处理缺陷，第二次到点必须重新拉单
    h.feishu.defects = [makeDefect('9001')];
    const occurrenceAt = new Date().toISOString();
    const second = await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      triggerId: 'trg-same-day',
      occurrenceAt,
    });
    await h.service.runner.waitForIdle();

    const debug = JSON.stringify({
      firstRunOccurrenceAt: firstRun.occurrenceAt,
      occurrenceAt,
      runs: h.service.getSnapshot().runs.map((r) => ({
        runKey: r.runKey,
        occurrenceAt: r.occurrenceAt,
        status: r.status,
      })),
    });
    expect(second.runKey, debug).toBe(`${firstRunKey}#auto-2`);
    const secondRun = await h.service.getRun(second.runKey);
    expect(secondRun.trigger).toBe('auto');
    expect(secondRun.counts.totalFetched).toBe(1);
    expect(secondRun.counts.fixed).toBe(1);
    expect(h.driver.state.calls).toHaveLength(1);
    expect(h.feishu.calls.filter(([name]) => name === 'queryPendingDefects')).toHaveLength(2);

    // 同一个 occurrence 重放：幂等，不新增 run，也不重复拉单
    const replay = await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      triggerId: 'trg-same-day',
      occurrenceAt,
    });
    expect(replay.runKey).toBe(second.runKey);
    expect(h.feishu.calls.filter(([name]) => name === 'queryPendingDefects')).toHaveLength(2);
    expect(h.driver.state.calls).toHaveLength(1);
  });

  it('上一轮还在修时到点仍会重新拉最新列表：修着的不重复开，只修新增的', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9001')];
    await dueTrigger(h);
    let releaseBlocker;
    h.driver.state.blocker = (input) =>
      input.bug?.bugId === '9001' ? new Promise((resolve) => (releaseBlocker = resolve)) : Promise.resolve();

    const first = await h.service.tick();
    expect(first.fired).toHaveLength(1);
    const firstRunKey = first.fired[0].runKey;
    await waitUntil(() => typeof releaseBlocker === 'function');
    expect(h.service.getSnapshot().runs[0].status).toBe('running');

    // 同一天再次到点：新增了 9002，9001 还在上一轮修复中
    h.feishu.defects = [makeDefect('9001'), makeDefect('9002')];
    const second = await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      triggerId: 'trg-same-day',
      occurrenceAt: new Date().toISOString(),
    });
    expect(second.runKey).toBe(`${firstRunKey}#auto-2`);
    await waitUntil(() => {
      const run = h.service.getSnapshot().runs.find((r) => r.runKey === second.runKey);
      return run && run.status !== 'running';
    });

    const secondRun = await h.service.getRun(second.runKey);
    expect(secondRun.status).toBe('ready_for_acceptance');
    expect(secondRun.counts).toMatchObject({ totalFetched: 2, skipped: 1, fixed: 1, awaitingAcceptance: 1 });
    expect(h.feishu.calls.filter(([name]) => name === 'queryPendingDefects')).toHaveLength(2);
    expect(h.driver.state.calls.map((c) => c.bug?.bugId)).toEqual(['9001', '9002']);
    const bug1 = await h.service.getBug(`${h.project.id}:9001`);
    expect(bug1.status).toBe('fixing');
    expect(bug1.runKey).toBe(firstRunKey);
    const bug2 = await h.service.getBug(`${h.project.id}:9002`);
    expect(bug2.status).toBe('completed');
    expect(bug2.runKey).toBe(second.runKey);

    releaseBlocker();
    await h.service.runner.waitForIdle();
    expect(h.service.getSnapshot().runs).toHaveLength(2);
    expect(h.driver.state.calls.map((c) => c.bug?.bugId)).toEqual(['9001', '9002']);
    expect((await h.service.getRun(firstRunKey)).counts.fixed).toBe(1);
  });

  it('同一 tick 补两条不同 occurrence：都会拉单，但只修一次、不重复开会话', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9001')];
    const firstTrigger = await dueTrigger(h);
    const secondTrigger = await h.service.upsertTrigger(h.requirement.id, {
      mode: 'cron',
      expr: '0 13 * * *',
      timezone: TZ,
      enabled: true,
      label: '每天 13:00',
    });
    await h.service.registry.mutate((state) => {
      const t1 = state.triggers.find((t) => t.id === firstTrigger.id);
      const t2 = state.triggers.find((t) => t.id === secondTrigger.id);
      t2.nextFire = t1.nextFire;
    });

    const result = await h.service.tick();
    expect(result.fired).toHaveLength(2);
    await h.service.runner.waitForIdle();

    expect(h.driver.state.calls).toHaveLength(1);
    expect(h.feishu.calls.filter(([name]) => name === 'queryPendingDefects')).toHaveLength(2);
    const runs = h.service.getSnapshot().runs;
    expect(runs).toHaveLength(2);
    expect(runs.filter((r) => r.counts.fixed === 1)).toHaveLength(1);
    expect((await h.service.getBug(`${h.project.id}:9001`)).status).toBe('completed');
  });
});
