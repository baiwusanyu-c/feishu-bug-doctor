// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  nextFire,
  occurrencesBetween,
  catchUpOccurrence,
  compileTrigger,
  describeTrigger,
  getZonedParts,
  formatLocalDate,
  TriggerExprError,
} from '../../src/host/util/rrule-lite.js';

const TZ = 'Asia/Shanghai';
const local = (iso) => new Date(iso);

function expectLocal(isoOrDate, { date, hour, minute, weekday }) {
  const parts = getZonedParts(isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate), TZ);
  if (date) expect(parts.dateKey).toBe(date);
  if (hour !== undefined) expect(parts.hour).toBe(hour);
  if (minute !== undefined) expect(parts.minute).toBe(minute);
  if (weekday !== undefined) expect(parts.weekday).toBe(weekday);
}

describe('cron nextFire (Asia/Shanghai)', () => {
  it('每天 01:00：在当天 01:00 之前 → 当天；之后 → 次日', () => {
    const trigger = { mode: 'cron', expr: '0 1 * * *', timezone: TZ, enabled: true };
    const before = nextFire(trigger, local('2026-12-23T00:30:00+08:00'));
    expectLocal(before, { date: '2026-12-23', hour: 1, minute: 0 });
    const after = nextFire(trigger, local('2026-12-23T10:00:00+08:00'));
    expectLocal(after, { date: '2026-12-24', hour: 1, minute: 0 });
    expect(new Date(after).getTime()).toBeGreaterThan(local('2026-12-23T10:00:00+08:00').getTime());
  });

  it('每周一 09:00 `0 9 * * 1`', () => {
    const trigger = { mode: 'cron', expr: '0 9 * * 1', timezone: TZ, enabled: true };
    // 2026-12-23 is a Wednesday (from the fixture date); next Monday is 2026-12-28.
    const from = local('2026-12-23T10:00:00+08:00');
    const next = nextFire(trigger, from);
    expectLocal(next, { hour: 9, minute: 0, weekday: 1 });
    expect(new Date(next).getTime()).toBeGreaterThan(from.getTime());
    expect(new Date(next).getTime() - from.getTime()).toBeLessThan(8 * 86_400_000);
  });

  it('周二/周四 01:00 cron `0 1 * * 2,4`', () => {
    const trigger = { mode: 'cron', expr: '0 1 * * 2,4', timezone: TZ, enabled: true };
    const from = local('2026-12-23T00:30:00+08:00'); // Wednesday
    const next = nextFire(trigger, from);
    const parts = getZonedParts(next, TZ);
    expect([2, 4]).toContain(parts.weekday);
    expect(parts.hour).toBe(1);
    expect(parts.minute).toBe(0);
    expect(new Date(next).getTime()).toBeGreaterThan(from.getTime());
  });

  it('支持范围、步长与列表（分钟/小时）', () => {
    const trigger = { mode: 'cron', expr: '*/15 2-3 * * *', timezone: TZ, enabled: true };
    const from = local('2026-12-23T02:20:00+08:00');
    const next = nextFire(trigger, from);
    expectLocal(next, { hour: 2, minute: 30 });
  });

  it('day-of-month 与 day-of-week 都用 * 时才每天触发；非法表达式抛 TriggerExprError', () => {
    expect(() => compileTrigger({ mode: 'cron', expr: '0 1 * *' })).toThrow(TriggerExprError);
    expect(() => compileTrigger({ mode: 'cron', expr: '99 1 * * *' })).toThrow(TriggerExprError);
    expect(() => compileTrigger({ mode: 'rrule', expr: 'BYHOUR=1' })).toThrow(TriggerExprError);
  });
});

describe('RRULE subset', () => {
  it('FREQ=WEEKLY;BYDAY=TU,TH;BYHOUR=1;BYMINUTE=0', () => {
    const trigger = {
      mode: 'rrule',
      expr: 'FREQ=WEEKLY;BYDAY=TU,TH;BYHOUR=1;BYMINUTE=0',
      timezone: TZ,
      enabled: true,
    };
    const from = local('2026-12-23T00:30:00+08:00');
    const next = nextFire(trigger, from);
    const parts = getZonedParts(next, TZ);
    expect([2, 4]).toContain(parts.weekday);
    expect(parts.hour).toBe(1);
    expect(parts.minute).toBe(0);
    expect(next).toBe('2026-12-23T17:00:00.000Z'); // 2026-12-24 01:00 +08:00
  });

  it('FREQ=DAILY;INTERVAL=2 按间隔从锚点日起跳', () => {
    const trigger = { mode: 'rrule', expr: 'FREQ=DAILY;INTERVAL=2;BYHOUR=1;BYMINUTE=0', timezone: TZ, enabled: true };
    const from = local('2026-01-01T10:00:00+08:00');
    const next = nextFire(trigger, from);
    expectLocal(next, { date: '2026-01-03', hour: 1, minute: 0 });
  });

  it('FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=9;BYMINUTE=30', () => {
    const trigger = {
      mode: 'rrule',
      expr: 'FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=9;BYMINUTE=30',
      timezone: TZ,
      enabled: true,
    };
    const next = nextFire(trigger, local('2026-01-20T10:00:00+08:00'));
    expectLocal(next, { date: '2026-02-15', hour: 9, minute: 30 });
  });

  it('UNTIL 之后的下一轮为 null', () => {
    // 2026-12-24T16:00:00Z == 2026-12-25 00:00 +08:00; the next candidate (Dec 25 01:00 +08)
    // is after UNTIL, so there is no next fire.
    const trigger = {
      mode: 'rrule',
      expr: 'FREQ=DAILY;BYHOUR=1;BYMINUTE=0;UNTIL=20261224T160000Z',
      timezone: TZ,
      enabled: true,
    };
    const next = nextFire(trigger, local('2026-12-24T10:00:00+08:00'));
    expect(next).toBeNull();
    // ...and the same trigger before its last allowed occurrence still returns it.
    const before = nextFire(trigger, local('2026-12-23T10:00:00+08:00'));
    expectLocal(before, { date: '2026-12-24', hour: 1, minute: 0 });
  });

  it('disabled trigger returns null', () => {
    expect(nextFire({ mode: 'cron', expr: '0 1 * * *', timezone: TZ, enabled: false })).toBeNull();
  });

  it('无时区偏移错误：UTC 输入映射到上海本地次日', () => {
    const trigger = { mode: 'cron', expr: '0 1 * * *', timezone: TZ, enabled: true };
    // 2026-12-23T17:30Z == 2026-12-24 01:30 Shanghai -> next is 2026-12-25 01:00 Shanghai
    const next = nextFire(trigger, new Date('2026-12-23T17:30:00Z'));
    expectLocal(next, { date: '2026-12-25', hour: 1, minute: 0 });
  });
});

describe('catch-up / occurrences', () => {
  it('occurrencesBetween lists each instant in (from, to]', () => {
    const trigger = { mode: 'cron', expr: '0 1 * * *', timezone: TZ, enabled: true };
    const list = occurrencesBetween(trigger, local('2026-12-20T01:00:00+08:00'), local('2026-12-23T10:00:00+08:00'));
    expect(list.length).toBe(3);
    expect(list.map((d) => formatLocalDate(d, TZ))).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
  });

  it('错过多天只补最近一次 occurrence（而不是最早的一次）', () => {
    const trigger = {
      mode: 'cron',
      expr: '0 1 * * *',
      timezone: TZ,
      enabled: true,
      nextFire: local('2026-12-20T01:00:00+08:00').toISOString(),
    };
    const caught = catchUpOccurrence(trigger, local('2026-12-24T10:00:00+08:00'));
    expect(formatLocalDate(caught.occurrence, TZ)).toBe('2026-12-24');
    expect(caught.occurrence.getTime()).toBe(local('2026-12-24T01:00:00+08:00').getTime());
    expectLocal(caught.nextFire, { date: '2026-12-25', hour: 1, minute: 0 });
  });

  it('未到 nextFire 时没有可补的 occurrence', () => {
    const trigger = {
      mode: 'cron',
      expr: '0 1 * * *',
      timezone: TZ,
      enabled: true,
      nextFire: local('2026-12-25T01:00:00+08:00').toISOString(),
    };
    expect(catchUpOccurrence(trigger, local('2026-12-24T10:00:00+08:00'))).toBeNull();
  });
});

describe('describeTrigger / compileTrigger', () => {
  it('preset 与 cron / rrule 的展示文案', () => {
    expect(describeTrigger({ mode: 'cron', preset: 'daily', expr: '0 1 * * *', timezone: TZ }).title).toBe(
      '每天 01:00',
    );
    expect(describeTrigger({ mode: 'cron', expr: '0 9 * * 1', timezone: TZ }).title).toBe('每周一 09:00');
    expect(
      describeTrigger({ mode: 'rrule', expr: 'FREQ=WEEKLY;BYDAY=TU,TH;BYHOUR=1;BYMINUTE=0', timezone: TZ }).title,
    ).toBe('每周二、四 01:00');
    expect(describeTrigger({ mode: 'rrule', expr: 'FREQ=DAILY;BYHOUR=1;BYMINUTE=0', timezone: TZ }).title).toBe(
      '每天 01:00',
    );
  });

  it('显式 label 优先', () => {
    expect(describeTrigger({ label: '自定义', description: '说明', timezone: TZ })).toEqual({
      title: '自定义',
      subtitle: '说明',
    });
  });

  it('preset 空表达式会回退到预设表达式', () => {
    const compiled = compileTrigger({ mode: 'preset', preset: 'daily', expr: '' });
    expect(compiled.kind).toBe('rrule');
    expect(compiled.expr).toContain('FREQ=DAILY');
  });
});
