import { describe, expect, it } from 'vitest';
import {
  ALL_TIME_BUCKET,
  BUG_GROUPS,
  bugChip,
  bugGroupOf,
  bugsForGroup,
  countAwaitingAcceptance,
  describeTrigger,
  formatDuration,
  formatRunTitle,
  friendlyNextRun,
  groupCounts,
  isRequirementBound,
  latestRunForRequirement,
  nextRunForTriggers,
  projectStats,
  projectsWithUpcomingRuns,
  reasonCodeLabel,
  resolveRequirement,
  runResult,
  runSummaryTitle,
  skipRuleDescription,
  timeBucketLabel,
  timeBucketOf,
  timeBucketsForRuns,
  unboundRequirements,
} from '../../src/client/lib/format';
import {
  createDemoSnapshot,
  DEMO_NOW,
  DEMO_PROJECT_ID,
  DEMO_REQ_ID,
  DEMO_RUN_KEY,
  DEMO_TRIGGERS,
  DEMO_BUG_KEY,
} from '../../src/client/lib/fixtures';

const snapshot = createDemoSnapshot();

describe('format helpers', () => {
  it('formats durations used by the summary bar', () => {
    expect(formatDuration(2 * 60 * 60 * 1000 + 41 * 60 * 1000)).toBe('2h41m');
    expect(formatDuration(12 * 60 * 1000)).toBe('12m');
    expect(formatDuration(-1)).toBe('—');
  });

  it('describes preset and custom triggers in the board vocabulary', () => {
    expect(describeTrigger(DEMO_TRIGGERS[0]!)).toEqual({
      title: '每天 01:00',
      subtitle: 'Asia/Shanghai · 自定义 cron',
    });
    expect(describeTrigger(DEMO_TRIGGERS[1]!)).toEqual({
      title: '每周二、四 01:00',
      subtitle: 'RRULE · 每周 2 次',
    });
    expect(
      describeTrigger({
        id: 't',
        reqId: 'r',
        mode: 'cron',
        expr: '30 9 * * 1,3',
        timezone: 'Asia/Shanghai',
        enabled: true,
      }),
    ).toMatchObject({ title: '每周一、三 09:30' });
    expect(
      describeTrigger({
        id: 't',
        reqId: 'r',
        mode: 'rrule',
        expr: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=8;BYMINUTE=5',
        timezone: 'Asia/Shanghai',
        enabled: true,
      }).title,
    ).toBe('每周一 08:05');
  });

  it('picks the earliest enabled trigger and renders relative next-run copy', () => {
    expect(friendlyNextRun(DEMO_TRIGGERS[0]!, DEMO_NOW)).toBe('今晚 01:00');
    expect(friendlyNextRun(DEMO_TRIGGERS[1]!, DEMO_NOW)).toBe('周二、四 01:00');
    const next = nextRunForTriggers(
      snapshot.triggers.filter((trigger) => trigger.reqId === DEMO_REQ_ID),
      DEMO_NOW,
    );
    expect(next.label).toBe('今晚 01:00');
    expect(next.hint).toBe('每天');
    expect(projectsWithUpcomingRuns(snapshot)).toBe(2);
  });

  it('groups bugs into the six board groups (pending comes from the requirement-level pool)', () => {
    const counts = groupCounts(snapshot, DEMO_REQ_ID, DEMO_RUN_KEY);
    expect(counts).toEqual({ pending: 3, fixing: 2, acceptance: 3, accepted: 2, unfixable: 2, ignored: 7 });
    expect(BUG_GROUPS.map((group) => group.key)).toEqual([
      'pending',
      'fixing',
      'acceptance',
      'accepted',
      'unfixable',
      'ignored',
    ]);
  });

  it('orders waiting bugs by bug id and keeps the unfixable copy in its own group', () => {
    const acceptance = bugsForGroup(snapshot, DEMO_REQ_ID, DEMO_RUN_KEY, 'acceptance', '');
    expect(acceptance.map((bug) => bug.bugId)).toEqual(['7897944646', '7897944788', '7897944812']);
    const unfixable = bugsForGroup(snapshot, DEMO_REQ_ID, DEMO_RUN_KEY, 'unfixable', '');
    expect(unfixable.map((bug) => bug.reasonCode)).toEqual(['cannot_reproduce', 'cannot_verify']);
    expect(bugsForGroup(snapshot, DEMO_REQ_ID, DEMO_RUN_KEY, 'acceptance', 'excel').map((bug) => bug.bugId)).toEqual([
      '7897944788',
    ]);
    expect(bugsForGroup(snapshot, DEMO_REQ_ID, DEMO_RUN_KEY, 'fixing', '')).toHaveLength(2);
    expect(bugsForGroup(snapshot, DEMO_REQ_ID, DEMO_RUN_KEY, 'pending', 'PDF').map((bug) => bug.bugId)).toEqual([
      '7897944726',
    ]);
  });

  it('derives the single bug group from status, acceptance and ignore flags', () => {
    const waiting = snapshot.bugs.find((bug) => bug.bugId === '7897944646');
    const accepted = snapshot.bugs.find((bug) => bug.bugId === '7897944701');
    expect(waiting && bugGroupOf(waiting)).toBe('acceptance');
    expect(accepted && bugGroupOf(accepted)).toBe('accepted');
    expect(waiting && bugChip(waiting)).toEqual({ label: '待验收', tone: 'amber' });
    expect(accepted && bugChip(accepted)).toEqual({ label: '已通过', tone: 'green' });

    const fixing = snapshot.bugs.find((bug) => bug.bugId === '7897944820')!;
    expect(bugGroupOf(fixing)).toBe('fixing');
    expect(bugChip(fixing).label).toBe('修复中');
    const selfCheck = snapshot.bugs.find((bug) => bug.bugId === '7897944833')!;
    expect(bugChip(selfCheck).label).toBe('自检中');

    const failed = snapshot.bugs.find((bug) => bug.bugId === '7897944901')!;
    expect(bugGroupOf(failed)).toBe('unfixable');
    expect(bugChip(failed).label).toBe('无法修复');
    expect(reasonCodeLabel(failed.reasonCode)).toBe('无法复现');

    const ignored = snapshot.bugs.find((bug) => bug.ignored)!;
    expect(bugGroupOf(ignored)).toBe('ignored');
    expect(bugChip(ignored)).toEqual({ label: '已忽略', tone: 'neutral' });
    const skipped = snapshot.bugs.find((bug) => bug.status === 'skipped_by_matrix')!;
    expect(bugGroupOf(skipped)).toBe('ignored');
    expect(bugChip(skipped)).toEqual({ label: '已跳过', tone: 'neutral' });

    expect(bugGroupOf({ ...waiting!, status: 'fixing', acceptanceStatus: 'rejected' })).toBe('fixing');
    expect(bugGroupOf({ ...waiting!, status: 'interrupted' })).toBe('fixing');
    expect(bugChip({ ...waiting!, status: 'interrupted' })).toEqual({ label: '中断', tone: 'orange' });
  });

  it('summarises project and acceptance counts', () => {
    expect(countAwaitingAcceptance(snapshot)).toBe(4);
    expect(countAwaitingAcceptance(snapshot, DEMO_PROJECT_ID)).toBe(3);
    expect(projectStats(snapshot, DEMO_PROJECT_ID)).toMatchObject({
      awaiting: 3,
      fixing: 2,
      unfixable: 2,
      requirements: 2,
    });
    expect(latestRunForRequirement(snapshot, DEMO_REQ_ID)?.runKey).toBe(DEMO_RUN_KEY);
    expect(latestRunForRequirement(snapshot, 'missing')).toBeNull();
  });

  it('maps run summaries to the five result chips in the design', () => {
    expect(runResult(snapshot.runs[0]!).label).toBe('待验收 3');
    expect(runResult(snapshot.runs[1]!).label).toBe('已通过 1');
    expect(runResult(snapshot.runs[2]!)).toEqual({ label: '整轮失败', tone: 'red' });
    expect(runResult(snapshot.runs[3]!).label).toBe('已通过 2');
    expect(runResult(snapshot.runs[4]!).label).toBe('无待处理缺陷');
    expect(formatRunTitle(snapshot.runs[0]!)).toBe('12-23 01:00 · 自动');
    expect(runSummaryTitle(snapshot.runs[0]!)).toBe('5 个已修复，3 个等你验收');
    expect(skipRuleDescription(2)).toContain('不是「待处理」');
    expect(skipRuleDescription(99)).toBe('自动跳过');
    expect(snapshot.bugs.some((bug) => bug.bugKey === DEMO_BUG_KEY)).toBe(true);
  });

  it('reports interrupted runs separately from unfixable runs', () => {
    const run = {
      ...snapshot.runs[0]!,
      status: 'failed' as const,
      counts: {
        fixed: 0,
        awaitingAcceptance: 0,
        notCompleted: 0,
        skipped: 0,
        accepted: 0,
        totalFetched: 1,
        interrupted: 1,
      },
    };
    expect(runResult(run)).toEqual({ label: '已中断 1', tone: 'orange' });
    expect(runSummaryTitle(run)).toBe('1 个已中断，待继续');
  });

  it('buckets run start times by Shanghai date and hour, newest first', () => {
    expect(timeBucketOf('2026-12-25T06:35:00.000Z')).toBe('2026-12-25T14');
    expect(timeBucketOf('2026-12-25T16:00:00.000Z')).toBe('2026-12-26T00');
    expect(timeBucketOf(null)).toBe('');
    const buckets = timeBucketsForRuns(snapshot.runs.filter((run) => run.requirementId === DEMO_REQ_ID));
    expect(buckets.map((bucket) => [bucket.value, bucket.runCount])).toEqual([
      ['2026-12-23T01', 1],
      ['2026-12-22T21', 1],
      ['2026-12-22T01', 1],
      ['2026-12-20T01', 1],
    ]);
    expect(timeBucketLabel('2026-12-23T01')).toBe('12-23 01时');
    expect(timeBucketLabel(ALL_TIME_BUCKET)).toBe('全部时间');
  });

  it('filters board counts and lists by a set of run keys for an hour bucket', () => {
    const demoTimes = new Set([DEMO_RUN_KEY]);
    expect(groupCounts(snapshot, DEMO_REQ_ID, demoTimes)).toEqual(groupCounts(snapshot, DEMO_REQ_ID, DEMO_RUN_KEY));
    expect(groupCounts(snapshot, DEMO_REQ_ID, null)).toEqual(groupCounts(snapshot, DEMO_REQ_ID, DEMO_RUN_KEY));
    const manualBucket = new Set(['712374811@2026-12-22#manual-1']);
    expect(groupCounts(snapshot, DEMO_REQ_ID, manualBucket)).toEqual({
      pending: 3,
      fixing: 0,
      acceptance: 0,
      accepted: 0,
      unfixable: 0,
      ignored: 0,
    });
    expect(bugsForGroup(snapshot, DEMO_REQ_ID, manualBucket, 'acceptance', '')).toEqual([]);
    expect(bugsForGroup(snapshot, DEMO_REQ_ID, demoTimes, 'acceptance', '').map((bug) => bug.bugId)).toEqual([
      '7897944646',
      '7897944788',
      '7897944812',
    ]);
  });

  it('reconstructs an unlinked requirement from its latest run, ignoring bound and other-project runs', () => {
    const custom = createDemoSnapshot();
    custom.requirements = custom.requirements.filter((req) => req.id !== DEMO_REQ_ID);
    const baseRun = custom.runs.find((run) => run.runKey === DEMO_RUN_KEY)!;
    custom.runs = [
      {
        ...baseRun,
        runKey: 'req-latest',
        startedAt: '2026-12-25T01:00:00+08:00',
        requirementTitle: '  最新运行标题  ',
        developmentBranch: 'feature/fresh',
      },
      {
        ...baseRun,
        runKey: 'req-older',
        startedAt: '2026-12-24T01:00:00+08:00',
        requirementTitle: '旧标题',
        developmentBranch: 'feature/old',
      },
      {
        ...baseRun,
        runKey: 'other-project',
        projectId: 'proj-data',
        requirementId: 'req-other',
        startedAt: '2026-12-26T01:00:00+08:00',
        requirementTitle: '其他项目需求',
      },
    ];

    expect(isRequirementBound(custom, DEMO_REQ_ID)).toBe(false);
    expect(isRequirementBound(custom, null)).toBe(false);
    expect(isRequirementBound(null, DEMO_REQ_ID)).toBe(false);
    expect(isRequirementBound(snapshot, DEMO_REQ_ID)).toBe(true);

    const pandaHistory = unboundRequirements(custom, DEMO_PROJECT_ID);
    expect(pandaHistory.map((req) => req.id)).toEqual([DEMO_REQ_ID]);
    expect(pandaHistory[0]).toMatchObject({
      id: DEMO_REQ_ID,
      projectId: DEMO_PROJECT_ID,
      workItemId: '712374811',
      title: '最新运行标题',
      developmentBranch: 'feature/fresh',
      projectKey: '',
      url: '',
      status: '',
      linkedWorkItemCount: 0,
      pendingDefectCount: 0,
      createdAt: '2026-12-25T01:00:00+08:00',
      updatedAt: '2026-12-25T01:00:00+08:00',
    });
    expect(pandaHistory.some((req) => req.id === 'req-712374900')).toBe(false);
    expect(pandaHistory.some((req) => req.id === 'req-other')).toBe(false);
    expect(unboundRequirements(custom, 'proj-data').map((req) => req.id)).toEqual(['req-other']);
    expect(unboundRequirements(null, DEMO_PROJECT_ID)).toEqual([]);

    const resolved = resolveRequirement(custom, DEMO_REQ_ID);
    expect(resolved).toMatchObject({ id: DEMO_REQ_ID, title: '最新运行标题' });
    expect(resolveRequirement(custom, 'req-missing')).toBeNull();
    expect(resolveRequirement(null, DEMO_REQ_ID)).toBeNull();
    expect(resolveRequirement(custom, null)).toBeNull();
    expect(resolveRequirement(snapshot, DEMO_REQ_ID)).toBe(snapshot.requirements.find((req) => req.id === DEMO_REQ_ID));
  });

  it('orders unlinked requirements by newest run and falls back to the log dir / requirement id', () => {
    const custom = createDemoSnapshot();
    custom.requirements = [];
    const baseRun = custom.runs.find((run) => run.runKey === DEMO_RUN_KEY)!;
    custom.runs = [
      {
        ...baseRun,
        runKey: 'custom-id',
        requirementId: 'custom-id',
        requirementTitle: '   ',
        logDir: '.doctor-log/2026-12-21_id_900001/',
        startedAt: '2026-12-21T01:00:00+08:00',
      },
      {
        ...baseRun,
        runKey: 'no-digits',
        requirementId: 'no-digits',
        requirementTitle: '',
        logDir: '.doctor-log/plain/',
        startedAt: '2026-12-22T01:00:00+08:00',
      },
      {
        ...baseRun,
        runKey: 'req-777',
        requirementId: 'req-777',
        requirementTitle: '',
        logDir: '.doctor-log/2026-12-24_id_777/',
        startedAt: '2026-12-24T01:00:00+08:00',
      },
      {
        ...baseRun,
        runKey: 'custom-id-newer',
        requirementId: 'custom-id',
        requirementTitle: '后续标题',
        logDir: '.doctor-log/2026-12-23_id_900001/',
        startedAt: '2026-12-23T01:00:00+08:00',
      },
    ];

    const list = unboundRequirements(custom, DEMO_PROJECT_ID);
    expect(list.map((req) => req.id)).toEqual(['req-777', 'custom-id', 'no-digits']);
    expect(list[0]).toMatchObject({ workItemId: '777', title: '#777', updatedAt: '2026-12-24T01:00:00+08:00' });
    expect(list[1]).toMatchObject({ workItemId: '900001', title: '后续标题', updatedAt: '2026-12-23T01:00:00+08:00' });
    expect(list[2]).toMatchObject({ workItemId: '', title: 'no-digits' });
  });
});
