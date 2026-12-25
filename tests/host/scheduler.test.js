// @vitest-environment node
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { Registry } from '../../src/host/registry.js';
import { Scheduler } from '../../src/host/scheduler.js';
import { DEFAULT_CONFIG, resolveConfig } from '../../src/host/config.js';
import { nextFire, getZonedParts } from '../../src/host/util/rrule-lite.js';
import { makeTempDir, sleep } from './helpers.js';

const TZ = 'Asia/Shanghai';

async function makeRegistry(clockRef, { trigger, runs = [] } = {}) {
  const dir = await makeTempDir('fbd-scheduler-');
  const config = resolveConfig({ dataDir: dir });
  const registry = new Registry({ dataDir: dir, config });
  await registry.load();
  await registry.mutate((state) => {
    state.requirements.push({
      id: 'req-1',
      projectId: 'proj-1',
      projectKey: 'chapanda_project',
      workItemId: '712374811',
      title: '数据面板二期需求',
      url: 'https://project.feishu.cn/chapanda_project/story/detail/712374811',
      status: '进行中',
      developmentBranch: 'feature/x',
      linkedWorkItemCount: 0,
      pendingDefectCount: 0,
      createdAt: clockRef.value.toISOString(),
      updatedAt: clockRef.value.toISOString(),
    });
    if (trigger) state.triggers.push(trigger);
    if (runs.length) state.runs.push(...runs);
  });
  return { dir, registry, config };
}

function makeTrigger(clock, overrides = {}) {
  const base = {
    id: 'trg-1',
    reqId: 'req-1',
    mode: 'cron',
    preset: 'daily',
    expr: '0 1 * * *',
    timezone: TZ,
    enabled: true,
    nextFire: null,
    lastRunAt: null,
    label: '每天 01:00',
    description: 'Asia/Shanghai · 自定义 cron',
    ...overrides,
  };
  base.nextFire = overrides.nextFire ?? nextFire(base, clock);
  return base;
}

describe('Scheduler', () => {
  it('到点触发一次：消费 occurrence、推进 nextFire、写 lastRunAt；重复 tick 幂等', async () => {
    const clockRef = { value: new Date('2026-12-23T00:30:00+08:00') };
    const trigger = makeTrigger(clockRef.value);
    expect(trigger.nextFire).toBe(new Date('2026-12-23T01:00:00+08:00').toISOString());
    const { registry } = await makeRegistry(clockRef, { trigger });
    const runner = {
      calls: [],
      async startAutoRun(opts) {
        this.calls.push(opts);
      },
    };
    const scheduler = new Scheduler({ registry, runner, now: () => clockRef.value, timezone: TZ });

    const early = await scheduler.tick();
    expect(early.fired).toEqual([]);
    expect(runner.calls).toHaveLength(0);

    clockRef.value = new Date('2026-12-23T01:00:30+08:00');
    const due = await scheduler.tick();
    expect(due.fired).toHaveLength(1);
    expect(due.fired[0]).toMatchObject({ reqId: 'req-1', triggerId: 'trg-1', runKey: '712374811@2026-12-23' });
    expect(due.fired[0].occurrence).toBe(new Date('2026-12-23T01:00:00+08:00').toISOString());
    expect(runner.calls).toHaveLength(1);
    expect(runner.calls[0]).toMatchObject({
      reqId: 'req-1',
      triggerId: 'trg-1',
      occurrenceAt: new Date('2026-12-23T01:00:00+08:00').toISOString(),
      date: '2026-12-23',
    });
    const t = registry.state.triggers[0];
    expect(getZonedParts(t.nextFire, TZ).dateKey).toBe('2026-12-24');
    expect(getZonedParts(t.nextFire, TZ).hour).toBe(1);
    expect(t.lastRunAt).toBe(new Date('2026-12-23T01:00:00+08:00').toISOString());
    expect(registry.state.consumedOccurrences['trg-1']).toHaveLength(1);

    // ticking again at the same instant must not fire twice
    const again = await scheduler.tick();
    expect(again.fired).toEqual([]);
    expect(runner.calls).toHaveLength(1);
    expect(registry.state.consumedOccurrences['trg-1']).toHaveLength(1);
  });

  it('宕机补跑只补最近一次 occurrence（不是最早一次）', async () => {
    const clockRef = { value: new Date('2026-12-24T10:00:00+08:00') };
    // nextFire was persisted at 2026-12-20 01:00; the Host was down for days.
    const trigger = makeTrigger(clockRef.value, { nextFire: new Date('2026-12-20T01:00:00+08:00').toISOString() });
    const { registry } = await makeRegistry(clockRef, { trigger });
    const runner = {
      calls: [],
      async startAutoRun(opts) {
        this.calls.push(opts);
      },
    };
    const scheduler = new Scheduler({ registry, runner, now: () => clockRef.value, timezone: TZ });

    const result = await scheduler.tick();
    expect(result.fired).toHaveLength(1);
    expect(result.fired[0].runKey).toBe('712374811@2026-12-24');
    expect(result.fired[0].occurrence).toBe(new Date('2026-12-24T01:00:00+08:00').toISOString());
    expect(runner.calls[0].date).toBe('2026-12-24');
    const t = registry.state.triggers[0];
    expect(getZonedParts(t.nextFire, TZ).dateKey).toBe('2026-12-25');
    expect(registry.state.consumedOccurrences['trg-1']).toHaveLength(1);
  });

  it('同一天已有 run 后，到点的下一次 occurrence 仍然触发新的自动诊治（不按日期吞掉）', async () => {
    const clockRef = { value: new Date('2026-12-24T10:00:00+08:00') };
    const trigger = makeTrigger(clockRef.value, { nextFire: new Date('2026-12-24T01:00:00+08:00').toISOString() });
    const existingRun = {
      runKey: '712374811@2026-12-24',
      projectId: 'proj-1',
      requirementId: 'req-1',
      date: '2026-12-24',
      status: 'completed',
      startedAt: '2026-12-24T01:00:00.000Z',
      counts: { fixed: 0, awaitingAcceptance: 0, notCompleted: 0, skipped: 0, accepted: 0, totalFetched: 0 },
      logDir: '.doctor-log/2026-12-24_id_712374811/',
    };
    const { registry } = await makeRegistry(clockRef, { trigger, runs: [existingRun] });
    const runner = {
      calls: [],
      async startAutoRun(opts) {
        this.calls.push(opts);
        return { runKey: '712374811@2026-12-24#auto-2' };
      },
    };
    const scheduler = new Scheduler({ registry, runner, now: () => clockRef.value, timezone: TZ });
    const result = await scheduler.tick();
    expect(result.fired).toHaveLength(1);
    expect(result.fired[0]).toMatchObject({
      reqId: 'req-1',
      triggerId: 'trg-1',
      runKey: '712374811@2026-12-24#auto-2',
      occurrence: new Date('2026-12-24T01:00:00+08:00').toISOString(),
    });
    expect(runner.calls).toHaveLength(1);
    expect(runner.calls[0]).toMatchObject({
      reqId: 'req-1',
      triggerId: 'trg-1',
      occurrenceAt: new Date('2026-12-24T01:00:00+08:00').toISOString(),
      date: '2026-12-24',
    });
    expect(registry.state.triggers[0].lastRunAt).toBe(new Date('2026-12-24T01:00:00+08:00').toISOString());
    expect(registry.state.consumedOccurrences['trg-1']).toHaveLength(1);
    // 同一 occurrence 已消费：再 tick 一次不会再触发
    expect((await scheduler.tick()).fired).toEqual([]);
    expect(runner.calls).toHaveLength(1);
  });

  it('已消费的 occurrence 重放不会再次触发（即使 nextFire 被回拨）', async () => {
    const clockRef = { value: new Date('2026-12-24T10:00:00+08:00') };
    const trigger = makeTrigger(clockRef.value, {
      nextFire: new Date('2026-12-24T01:00:00+08:00').toISOString(),
    });
    const { registry } = await makeRegistry(clockRef, { trigger });
    await registry.mutate((state) => {
      state.consumedOccurrences['trg-1'] = [new Date('2026-12-24T01:00:00+08:00').toISOString()].map(
        (iso) => `trg-1@${iso}`,
      );
    });
    const runner = {
      calls: [],
      async startAutoRun(opts) {
        this.calls.push(opts);
      },
    };
    const scheduler = new Scheduler({ registry, runner, now: () => clockRef.value, timezone: TZ });
    const result = await scheduler.tick();
    expect(result.fired).toEqual([]);
    expect(runner.calls).toHaveLength(0);
    // nextFire was still advanced past now
    expect(getZonedParts(registry.state.triggers[0].nextFire, TZ).dateKey).toBe('2026-12-25');
  });

  it('disabled trigger 不被评估；第一次 tick 会为缺 nextFire 的 enabled trigger 计算 nextFire', async () => {
    const clockRef = { value: new Date('2026-12-23T10:00:00+08:00') };
    const trigger = { ...makeTrigger(clockRef.value), nextFire: null };
    const disabled = { ...makeTrigger(clockRef.value, { id: 'trg-off' }), enabled: false, nextFire: null };
    const { registry } = await makeRegistry(clockRef, { trigger: disabled });
    await registry.mutate((state) => state.triggers.push(trigger));
    const runner = {
      calls: [],
      async startAutoRun(opts) {
        this.calls.push(opts);
      },
    };
    const scheduler = new Scheduler({ registry, runner, now: () => clockRef.value, timezone: TZ });
    const result = await scheduler.tick();
    expect(result.evaluated).toBe(1);
    expect(result.fired).toEqual([]);
    const live = registry.state.triggers.find((t) => t.id === 'trg-1');
    expect(getZonedParts(live.nextFire, TZ).dateKey).toBe('2026-12-24');
    expect(registry.state.triggers.find((t) => t.id === 'trg-off').nextFire).toBeNull();
  });

  it('runner.startAutoRun 抛错被捕获到 errors，不影响后续 trigger', async () => {
    const clockRef = { value: new Date('2026-12-24T10:00:00+08:00') };
    const trigger = makeTrigger(clockRef.value, { nextFire: new Date('2026-12-24T01:00:00+08:00').toISOString() });
    const { registry } = await makeRegistry(clockRef, { trigger });
    const runner = {
      calls: 0,
      async startAutoRun() {
        this.calls += 1;
        throw new Error('runner exploded');
      },
    };
    const scheduler = new Scheduler({ registry, runner, now: () => clockRef.value, timezone: TZ });
    const result = await scheduler.tick();
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain('runner exploded');
    expect(registry.state.consumedOccurrences['trg-1']).toHaveLength(1);
  });

  it('并发 tick 不会重叠执行', async () => {
    const clockRef = { value: new Date('2026-12-24T10:00:00+08:00') };
    const trigger = makeTrigger(clockRef.value, { nextFire: new Date('2026-12-24T01:00:00+08:00').toISOString() });
    const { registry } = await makeRegistry(clockRef, { trigger });
    let calls = 0;
    const runner = {
      async startAutoRun() {
        calls += 1;
        await sleep(30);
      },
    };
    const scheduler = new Scheduler({ registry, runner, now: () => clockRef.value, timezone: TZ });
    const [a, b] = await Promise.all([scheduler.tick(), scheduler.tick()]);
    expect(calls).toBe(1);
    expect(Boolean(a.skipped) || Boolean(b.skipped)).toBe(true);
  });
});

describe('DEFAULT_CONFIG sanity', () => {
  it('默认值来自产品需求：并发 5 / 自检 3 / .doctor-log / Asia/Shanghai / 数据目录', () => {
    expect(DEFAULT_CONFIG.concurrency).toBe(5);
    expect(DEFAULT_CONFIG.selfCheckMaxRounds).toBe(3);
    expect(DEFAULT_CONFIG.doctorLogDir).toBe('.doctor-log');
    expect(DEFAULT_CONFIG.timezone).toBe('Asia/Shanghai');
    expect(DEFAULT_CONFIG.dataDir).toBe('D:/dsh-default-workspace/feishu-bug-doctor');
    expect(path.basename(DEFAULT_CONFIG.dataDir)).toBe('feishu-bug-doctor');
  });
});
