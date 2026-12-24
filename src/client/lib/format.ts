import type { Bug, BugGroupKey, ChipTone, RunCounts, RunSummary, RunTrigger, Snapshot, Trigger } from '../types';

const SHANGHAI = 'Asia/Shanghai';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

function safeDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `HH:mm` in the project's display timezone. Intl keeps DST-free Asia/Shanghai exact. */
export function formatTime(value: string | number | Date | null | undefined, timeZone = SHANGHAI): string {
  const date = safeDate(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** `MM-DD` or `MM-DD HH:mm` in Asia/Shanghai, matching the Artideck boards. */
export function formatShortDate(
  value: string | number | Date | null | undefined,
  withTime = false,
  timeZone = SHANGHAI,
): string {
  const date = safeDate(value);
  if (!date) return '—';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    month: '2-digit',
    day: '2-digit',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const month = byType.month ?? '';
  const day = byType.day ?? '';
  if (!withTime) return `${month}-${day}`;
  return `${month}-${day} ${byType.hour ?? '00'}:${byType.minute ?? '00'}`;
}

/** Human duration used in the summary strip and runs table. 2h41m / 12m / 48s. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`;
  const totalMinutes = Math.round(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h${String(minutes).padStart(2, '0')}m`;
}

export function formatRelativeMinutes(iso: string | null | undefined, nowIso: string): string {
  const start = safeDate(iso);
  const now = safeDate(nowIso);
  if (!start || !now) return '—';
  const mins = Math.max(0, Math.round((now.getTime() - start.getTime()) / 60_000));
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`;
}

export function formatSyncTime(iso: string | null | undefined): string {
  return iso ? formatTime(iso) : '尚未同步';
}

export function formatTriggerTime(iso: string | null | undefined): string {
  return iso ? formatShortDate(iso, true) : '未排期';
}

export function formatRunTrigger(trigger: RunTrigger): string {
  if (trigger === 'manual') return '手动';
  if (trigger === 'rework') return '返工';
  return '自动';
}

export function platformShort(platform: 'yunxiao' | 'github' | 'unsupported'): string {
  if (platform === 'github') return 'GitHub';
  if (platform === 'yunxiao') return '云效';
  return '仅本地提交';
}

export function formatRunTitle(run: RunSummary): string {
  return `${formatShortDate(run.startedAt, true)} · ${formatRunTrigger(run.trigger)}`;
}

export function formatRunInputTitle(run: RunSummary): string {
  return `${formatShortDate(run.startedAt, true)} · ${formatRunTrigger(run.trigger)}`;
}

export const TRIGGER_WEEKDAYS: Record<number, string> = {
  0: '日',
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
};

/** Parse the tiny RRULE preset shape the Host writes for editable triggers. */
export function describeTrigger(trigger: Trigger): { title: string; subtitle: string } {
  if (trigger.label) {
    return { title: trigger.label, subtitle: trigger.description ?? trigger.timezone };
  }
  const expr = trigger.expr.trim();
  const cron = /^(\d+)\s+(\d+)\s+\*\s+\*\s+(\*|[0-6](?:,[0-6])*)$/.exec(expr);
  if (trigger.mode === 'preset' && (trigger.preset === 'daily' || expr === 'FREQ=DAILY;BYHOUR=1;BYMINUTE=0')) {
    return { title: '每天 01:00', subtitle: `${trigger.timezone} · 自定义 cron` };
  }
  if (trigger.mode === 'preset' && trigger.preset === 'weekly' && expr.toUpperCase().includes('BYDAY=TU,TH')) {
    return { title: '每周二、四 01:00', subtitle: 'RRULE · 每周 2 次' };
  }
  if (cron) {
    const minute = Number(cron[1]);
    const hour = Number(cron[2]);
    const days = cron[3] ?? '*';
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    if (days === '*') {
      return { title: `每天 ${hh}:${mm}`, subtitle: `${trigger.timezone} · 自定义 cron` };
    }
    const names = days
      .split(',')
      .map((day) => TRIGGER_WEEKDAYS[Number(day)] ?? day)
      .join('、');
    return { title: `每周${names} ${hh}:${mm}`, subtitle: `${trigger.timezone} · 自定义 cron` };
  }
  const rrule = /FREQ=WEEKLY;BYDAY=([A-Z,]+);BYHOUR=(\d+);BYMINUTE=(\d+)/i.exec(expr);
  if (rrule) {
    const dayNames: Record<string, string> = { MO: '一', TU: '二', WE: '三', TH: '四', FR: '五', SA: '六', SU: '日' };
    const names = (rrule[1] ?? '')
      .split(',')
      .map((d) => dayNames[d.toUpperCase()] ?? d)
      .join('、');
    return {
      title: `每周${names} ${String(Number(rrule[2])).padStart(2, '0')}:${String(Number(rrule[3])).padStart(2, '0')}`,
      subtitle: 'RRULE',
    };
  }
  return { title: expr || '自定义触发', subtitle: trigger.timezone };
}

export function formatTriggerNext(trigger: Trigger): string {
  if (!trigger.enabled) return '已暂停';
  if (!trigger.nextFire) return '待计算';
  return `下次 ${formatShortDate(trigger.nextFire, true)}`;
}

/**
 * Friendly next-run copy for project cards. A daily run that lands in the small hours of the
 * next calendar day reads "今晚 HH:mm" exactly like the design; weekly runs keep their cadence.
 */
export function friendlyNextRun(trigger: Trigger, nowIso: string): string {
  if (!trigger.nextFire) return '未配置触发时间';
  const next = safeDate(trigger.nextFire);
  const now = safeDate(nowIso);
  if (!next || !now) return formatShortDate(trigger.nextFire, true);
  const { title } = describeTrigger(trigger);
  if (title.startsWith('每周')) return title.replace(/^每/, '');
  const nextDay = new Intl.DateTimeFormat('en-CA', { timeZone: SHANGHAI }).format(next);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: SHANGHAI }).format(now);
  const nextDate = safeDate(`${nextDay}T00:00:00+08:00`);
  const todayDate = safeDate(`${today}T00:00:00+08:00`);
  const diffDays = nextDate && todayDate ? Math.round((nextDate.getTime() - todayDate.getTime()) / 86_400_000) : 99;
  const time = formatTime(trigger.nextFire);
  if (diffDays === 0) return `今天 ${time}`;
  if (diffDays === 1) return `今晚 ${time}`;
  return formatShortDate(trigger.nextFire, true);
}

export function triggerSummaryLabel(trigger: Trigger): string {
  return describeTrigger(trigger).title;
}

export interface NextRunInfo {
  label: string;
  hint: string | null;
  trigger: Trigger | null;
}

/** Pick the earliest next fire among a requirement's enabled triggers. */
export function nextRunForTriggers(triggers: Trigger[], nowIso: string): NextRunInfo {
  const enabled = triggers
    .filter((t) => t.enabled && t.nextFire)
    .sort((a, b) => Date.parse(a.nextFire ?? '') - Date.parse(b.nextFire ?? ''));
  const trigger = enabled[0] ?? null;
  if (!trigger) return { label: '未配置触发时间', hint: null, trigger: null };
  const { title } = describeTrigger(trigger);
  const hint = title.startsWith('每天') ? '每天' : null;
  return { label: friendlyNextRun(trigger, nowIso), hint, trigger };
}

export function linkedTriggerCount(triggers: Trigger[]): number {
  return triggers.length;
}

/* ------------------------------------------------------------------- runs */

export function runResult(run: RunSummary): { label: string; tone: ChipTone } {
  if (run.status === 'gate_failed') return { label: '整轮失败', tone: 'red' };
  if (run.counts.awaitingAcceptance > 0) return { label: `待验收 ${run.counts.awaitingAcceptance}`, tone: 'amber' };
  if (run.counts.accepted > 0 && run.counts.notCompleted === 0)
    return { label: `已通过 ${run.counts.accepted}`, tone: 'green' };
  if (run.counts.fixed > 0 && run.counts.notCompleted === 0)
    return { label: `已修复 ${run.counts.fixed}`, tone: 'green' };
  if (run.counts.notCompleted > 0 && run.counts.fixed === 0)
    return { label: `无法修复 ${run.counts.notCompleted}`, tone: 'red' };
  if (run.status === 'running') return { label: '诊治中', tone: 'blue' };
  if (run.counts.totalFetched === 0) return { label: '无待处理缺陷', tone: 'neutral' };
  return { label: run.counts.fixed > 0 ? '已完成' : '已跳过', tone: 'neutral' };
}

export function runSummaryTitle(run: RunSummary): string {
  if (run.status === 'gate_failed') return '本轮诊治被门禁拦截';
  if (run.counts.awaitingAcceptance > 0) {
    return `${run.counts.fixed} 个已修复，${run.counts.awaitingAcceptance} 个等你验收`;
  }
  if (run.counts.accepted > 0) return `${run.counts.fixed} 个已修复，${run.counts.accepted} 个已通过`;
  if (run.counts.fixed === 0 && run.counts.notCompleted > 0) return `${run.counts.notCompleted} 个缺陷未能修复`;
  if (run.counts.fixed === 0 && run.counts.notCompleted === 0) return '没有需要处理的待处理缺陷';
  return `${run.counts.fixed} 个已修复`;
}

export function emptyCounts(): RunCounts {
  return { fixed: 0, awaitingAcceptance: 0, notCompleted: 0, skipped: 0, accepted: 0, totalFetched: 0 };
}

/* ---------------------------------------------------------- bug presentation */

export const REASON_CODE_LABELS: Record<string, string> = {
  trellis_missing: '未集成 Trellis',
  cannot_reproduce: '无法复现',
  cannot_verify: '无法验证',
  self_check_exhausted: '自检超限',
  mr_push_failed: 'MR 推送失败',
  permission_denied: '权限不足',
  out_of_scope: '超出边界',
  other: '其他',
};

export function reasonCodeLabel(code: string | null | undefined): string {
  if (!code) return '其他';
  return REASON_CODE_LABELS[code] ?? code;
}

export function bugGroupOf(bug: Bug): BugGroupKey {
  if (bug.ignored || bug.status === 'skipped_by_matrix') return 'ignored';
  if (bug.status === 'not_completed' || bug.status === 'interrupted') return 'unfixable';
  if (bug.status === 'completed' || bug.status === 'queued' || bug.status === 'fixing' || bug.status === 'self_check') {
    if (bug.acceptanceStatus === 'accepted') return 'accepted';
    if (bug.acceptanceStatus === 'rejected') return 'fixing';
    if (bug.status === 'completed') return 'acceptance';
    return 'fixing';
  }
  if (bug.acceptanceStatus === 'accepted') return 'accepted';
  if (bug.acceptanceStatus === 'rejected') return 'fixing';
  return 'pending';
}

export interface BugChip {
  label: string;
  tone: ChipTone;
}

export function bugChip(bug: Bug): BugChip {
  if (bug.ignored) return { label: '已忽略', tone: 'neutral' };
  if (bug.status === 'skipped_by_matrix') return { label: '已跳过', tone: 'neutral' };
  if (bug.status === 'interrupted') return { label: '中断', tone: 'orange' };
  if (bug.status === 'not_completed') return { label: '无法修复', tone: 'red' };
  if (bug.acceptanceStatus === 'accepted') return { label: '已通过', tone: 'green' };
  if (bug.acceptanceStatus === 'rejected') return { label: '返工中', tone: 'blue' };
  if (bug.status === 'fixing') return { label: '修复中', tone: 'blue' };
  if (bug.status === 'self_check') return { label: '自检中', tone: 'blue' };
  if (bug.status === 'queued') return { label: '排队', tone: 'blue' };
  if (bug.status === 'completed') return { label: '待验收', tone: 'amber' };
  return { label: '待修复', tone: 'blue' };
}

export function bugSubChip(bug: Bug): BugChip | null {
  if (bug.status === 'not_completed') return { label: reasonCodeLabel(bug.reasonCode), tone: 'outline' };
  if (bug.status === 'skipped_by_matrix' && bug.matrixRule)
    return { label: `矩阵 #${bug.matrixRule}`, tone: 'outline' };
  if (bug.status === 'interrupted') return { label: '已终止', tone: 'outline' };
  return null;
}

export function isBugTitleStruck(bug: Bug): boolean {
  return bug.ignored;
}

export function bugSubtitle(bug: Bug): string {
  if (bug.status === 'not_completed' || bug.status === 'interrupted') {
    return bug.reason || bug.statusDetail || '';
  }
  if (bug.ignored) return bug.ignoredAtFeishuState ? `忽略时状态：${bug.ignoredAtFeishuState}` : '已忽略';
  if (bug.status === 'skipped_by_matrix') return skipRuleDescription(bug.matrixRule);
  return '';
}

export function skipRuleDescription(rule: number | null | undefined): string {
  switch (rule) {
    case 1:
      return '已忽略，且飞书状态未变化';
    case 2:
      return '飞书缺陷已不是「待处理」';
    case 3:
      return '待验收 / 已通过 → 不重修';
    case 4:
      return '验收已通过，飞书状态滞留待处理';
    case 5:
      return '验收不通过 → 带反馈返工';
    case 6:
      return '未完成且有补充说明 → 返工';
    case 7:
      return '首次诊治';
    default:
      return '自动跳过';
  }
}

/* -------------------------------------------------------------- group helpers */

export const BUG_GROUPS: Array<{ key: BugGroupKey; label: string; warn?: boolean; countLabel?: string }> = [
  { key: 'pending', label: '待修复' },
  { key: 'fixing', label: '修复中' },
  { key: 'acceptance', label: '待验收' },
  { key: 'accepted', label: '已通过' },
  { key: 'unfixable', label: '无法修复', warn: true },
  { key: 'ignored', label: '已忽略 / 跳过' },
];

export function groupCounts(
  snapshot: Snapshot,
  reqId: string | null | undefined,
  runKey: string | null | undefined,
): Record<BugGroupKey, number> {
  const counts: Record<BugGroupKey, number> = {
    pending: reqId ? (snapshot.pendingPool[reqId]?.length ?? 0) : 0,
    fixing: 0,
    acceptance: 0,
    accepted: 0,
    unfixable: 0,
    ignored: 0,
  };
  if (!reqId) return counts;
  for (const bug of snapshot.bugs) {
    if (bug.requirementId !== reqId) continue;
    if (runKey && bug.runKey && bug.runKey !== runKey) continue;
    counts[bugGroupOf(bug)] += 1;
  }
  return counts;
}

export function bugsForGroup(
  snapshot: Snapshot,
  reqId: string | null | undefined,
  runKey: string | null | undefined,
  group: BugGroupKey,
  search: string,
): Bug[] {
  if (!reqId) return [];
  const needle = search.trim().toLowerCase();
  const match = (bug: Bug): boolean => {
    if (!needle) return true;
    return (
      bug.title.toLowerCase().includes(needle) ||
      bug.bugId.toLowerCase().includes(needle) ||
      (bug.branch ?? '').toLowerCase().includes(needle)
    );
  };
  if (group === 'pending') {
    return (snapshot.pendingPool[reqId] ?? []).filter(match);
  }
  const byGroup = snapshot.bugs.filter((bug) => {
    if (bug.requirementId !== reqId) return false;
    if (bugGroupOf(bug) !== group) return false;
    if (runKey && bug.runKey && bug.runKey !== runKey) return false;
    return match(bug);
  });
  if (group === 'fixing') {
    byGroup.sort((a, b) => a.bugId.localeCompare(b.bugId));
  } else if (group === 'acceptance') {
    byGroup.sort((a, b) => a.bugId.localeCompare(b.bugId));
  } else if (group === 'ignored') {
    byGroup.sort((a, b) => Number(b.ignored) - Number(a.ignored) || a.bugId.localeCompare(b.bugId));
  } else {
    byGroup.sort((a, b) => a.bugId.localeCompare(b.bugId));
  }
  return byGroup;
}

export function countAwaitingAcceptance(snapshot: Snapshot, projectId?: string): number {
  return snapshot.bugs.filter(
    (bug) =>
      bugGroupOf(bug) === 'acceptance' && !bug.ignored && (projectId === undefined || bug.projectId === projectId),
  ).length;
}

export function projectStats(
  snapshot: Snapshot,
  projectId: string,
): {
  awaiting: number;
  fixing: number;
  unfixable: number;
  requirements: number;
  runs: number;
} {
  const bugs = snapshot.bugs.filter((b) => b.projectId === projectId && !b.ignored);
  return {
    awaiting: bugs.filter((b) => bugGroupOf(b) === 'acceptance').length,
    fixing: bugs.filter((b) => bugGroupOf(b) === 'fixing').length,
    unfixable: bugs.filter((b) => bugGroupOf(b) === 'unfixable').length,
    requirements: snapshot.requirements.filter((r) => r.projectId === projectId).length,
    runs: snapshot.runs.filter((r) => r.projectId === projectId).length,
  };
}

/** Project the latest run per requirement when a board has no explicit run selection. */
export function latestRunForRequirement(
  snapshot: Snapshot | null | undefined,
  reqId: string | null | undefined,
): RunSummary | null {
  if (!snapshot || !reqId) return null;
  return (
    snapshot.runs
      .filter((r) => r.requirementId === reqId)
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0] ?? null
  );
}

export function runsForRequirement(
  snapshot: Snapshot | null | undefined,
  reqId: string | null | undefined,
): RunSummary[] {
  if (!snapshot || !reqId) return [];
  return snapshot.runs
    .filter((r) => r.requirementId === reqId)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function projectRuns(snapshot: Snapshot, projectId: string): RunSummary[] {
  return snapshot.runs
    .filter((r) => r.projectId === projectId)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function projectsWithUpcomingRuns(snapshot: Snapshot): number {
  const enabled = snapshot.triggers.filter((t) => t.enabled && t.nextFire);
  const now = Date.parse(snapshot.now);
  if (!Number.isFinite(now)) return 0;
  const nextDay = now + 24 * 60 * 60 * 1000;
  const reqIds = new Set(
    enabled
      .filter((t) => {
        const at = Date.parse(t.nextFire ?? '');
        return Number.isFinite(at) && at >= now && at <= nextDay;
      })
      .map((t) => t.reqId),
  );
  return snapshot.requirements.filter((r) => reqIds.has(r.id)).length;
}

export function isDueTonight(iso: string | null | undefined, nowIso: string): boolean {
  if (!iso) return false;
  const at = Date.parse(iso);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(at) || !Number.isFinite(now)) return false;
  return at >= now && at - now <= 24 * 60 * 60 * 1000;
}

export function firstEnabledTrigger(triggers: Trigger[]): Trigger | null {
  return triggers.find((t) => t.enabled) ?? triggers[0] ?? null;
}

export function sumRunCounts(runs: RunSummary[]): RunCounts {
  return runs.reduce<RunCounts>(
    (acc, run) => ({
      fixed: acc.fixed + run.counts.fixed,
      awaitingAcceptance: acc.awaitingAcceptance + run.counts.awaitingAcceptance,
      notCompleted: acc.notCompleted + run.counts.notCompleted,
      skipped: acc.skipped + run.counts.skipped,
      accepted: acc.accepted + run.counts.accepted,
      totalFetched: acc.totalFetched + run.counts.totalFetched,
    }),
    emptyCounts(),
  );
}
