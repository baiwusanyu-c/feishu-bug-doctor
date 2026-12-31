import type {
  Bug,
  BugGroupKey,
  ChipTone,
  Requirement,
  RunCounts,
  RunSummary,
  RunTrigger,
  Snapshot,
  Trigger,
} from '../types';
import { createPluralTranslator, createTranslator, type UiLocale } from '../i18n';
import type { MessageKey } from '../i18n/messages';

const SHANGHAI = 'Asia/Shanghai';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

function safeDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function intlLocale(locale: UiLocale): string {
  return locale === 'en' ? 'en-US' : 'zh-CN';
}

/** `HH:mm` in the project's display timezone. Intl keeps DST-free Asia/Shanghai exact. */
export function formatTime(
  value: string | number | Date | null | undefined,
  timeZone = SHANGHAI,
  locale: UiLocale = 'zh',
): string {
  const date = safeDate(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** `MM-DD` / `MM-DD HH:mm` in Chinese, `Dec 23` / `Dec 23, 01:00` in English. */
export function formatShortDate(
  value: string | number | Date | null | undefined,
  withTime = false,
  timeZone = SHANGHAI,
  locale: UiLocale = 'zh',
): string {
  const date = safeDate(value);
  if (!date) return '—';
  if (locale === 'en') {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
    }).format(date);
  }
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

export function formatRelativeMinutes(iso: string | null | undefined, nowIso: string, locale: UiLocale = 'zh'): string {
  const t = createTranslator(locale);
  const start = safeDate(iso);
  const now = safeDate(nowIso);
  if (!start || !now) return '—';
  const mins = Math.max(0, Math.round((now.getTime() - start.getTime()) / 60_000));
  if (mins < 1) return t('刚刚');
  if (mins < 60) return t('{mins} 分钟', { mins });
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  return rest === 0 ? t('{hours} 小时', { hours }) : t('{hours} 小时 {rest} 分钟', { hours, rest });
}

export function formatSyncTime(iso: string | null | undefined, locale: UiLocale = 'zh'): string {
  return iso ? formatTime(iso, SHANGHAI, locale) : createTranslator(locale)('尚未同步');
}

export function formatTriggerTime(iso: string | null | undefined, locale: UiLocale = 'zh'): string {
  return iso ? formatShortDate(iso, true, SHANGHAI, locale) : createTranslator(locale)('未排期');
}

export function formatRunTrigger(trigger: RunTrigger, locale: UiLocale = 'zh'): string {
  const t = createTranslator(locale);
  if (trigger === 'manual') return t('手动');
  if (trigger === 'rework') return t('返工');
  return t('自动');
}

export function platformShort(platform: 'yunxiao' | 'github' | 'unsupported', locale: UiLocale = 'zh'): string {
  if (platform === 'github') return 'GitHub';
  if (platform === 'yunxiao') return createTranslator(locale)('云效');
  return createTranslator(locale)('仅本地提交');
}

export function formatRunTitle(run: RunSummary, locale: UiLocale = 'zh'): string {
  return `${formatShortDate(run.startedAt, true, SHANGHAI, locale)} · ${formatRunTrigger(run.trigger, locale)}`;
}

export function formatRunInputTitle(run: RunSummary, locale: UiLocale = 'zh'): string {
  return formatRunTitle(run, locale);
}

const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];
const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function weekdayLabel(day: number, locale: UiLocale): string {
  return (locale === 'en' ? WEEKDAY_EN : WEEKDAY_ZH)[day] ?? String(day);
}

function weekdayList(days: string[], locale: UiLocale): string {
  if (locale === 'zh') return days.join('、');
  if (days.length <= 2) return days.join(' & ');
  return days.join(', ');
}

type TriggerCadence = 'daily' | 'weekly' | 'custom';

interface TriggerDescription extends TriggerCopy {
  cadence: TriggerCadence;
}

interface TriggerCopy {
  title: string;
  subtitle: string;
}

/** Parse the tiny RRULE preset shape the Host writes for editable triggers. */
function deriveTrigger(trigger: Trigger, locale: UiLocale): TriggerDescription {
  const t = createTranslator(locale);
  const tz = trigger.timezone ?? SHANGHAI;
  const expr = trigger.expr.trim();
  const cron = /^(\d+)\s+(\d+)\s+\*\s+\*\s+(\*|[0-6](?:,[0-6])*)$/.exec(expr);

  if (trigger.preset === 'weekly' && expr.toUpperCase().includes('BYDAY=TU,TH')) {
    return {
      title: t('每周{days} {time}', {
        days: weekdayList([weekdayLabel(2, locale), weekdayLabel(4, locale)], locale),
        time: '01:00',
      }),
      subtitle: t('RRULE · 每周 2 次'),
      cadence: 'weekly',
    };
  }
  if (cron) {
    const minute = Number(cron[1]);
    const hour = Number(cron[2]);
    const days = cron[3] ?? '*';
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    if (days === '*') {
      return {
        title: t('每天 {time}', { time: `${hh}:${mm}` }),
        subtitle: t('{timezone} · 自定义 cron', { timezone: tz }),
        cadence: 'daily',
      };
    }
    const names = days
      .split(',')
      .map((day) => weekdayLabel(Number(day), locale))
      .join(locale === 'zh' ? '、' : ', ');
    return {
      title: t('每周{days} {time}', { days: names, time: `${hh}:${mm}` }),
      subtitle: t('{timezone} · 自定义 cron', { timezone: tz }),
      cadence: 'weekly',
    };
  }
  const rrule = /FREQ=WEEKLY;BYDAY=([A-Z,]+);BYHOUR=(\d+);BYMINUTE=(\d+)/i.exec(expr);
  if (rrule) {
    const dayNumbers: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
    const days = (rrule[1] ?? '')
      .split(',')
      .map((d) => weekdayLabel(dayNumbers[d.toUpperCase()] ?? -1, locale))
      .join(locale === 'zh' ? '、' : ', ');
    return {
      title: t('每周{days} {time}', {
        days,
        time: `${String(Number(rrule[2])).padStart(2, '0')}:${String(Number(rrule[3])).padStart(2, '0')}`,
      }),
      subtitle: 'RRULE',
      cadence: 'weekly',
    };
  }
  const dailyRrule = /^FREQ=DAILY;BYHOUR=(\d+);BYMINUTE=(\d+)$/i.exec(expr);
  if (dailyRrule) {
    return {
      title: t('每天 {time}', {
        time: `${String(Number(dailyRrule[1])).padStart(2, '0')}:${String(Number(dailyRrule[2])).padStart(2, '0')}`,
      }),
      subtitle: 'RRULE',
      cadence: 'daily',
    };
  }
  return { title: expr || t('自定义触发'), subtitle: tz, cadence: 'custom' };
}

/**
 * Prefer a localized label derived from a known expression. Stored labels and descriptions
 * remain useful for triggers outside the common patterns (and for custom host annotations).
 */
function describeTriggerInternal(trigger: Trigger, locale: UiLocale): TriggerDescription {
  const derived = deriveTrigger(trigger, locale);
  const defaultZh = deriveTrigger(trigger, 'zh');
  const label = trigger.label?.trim();
  const description = trigger.description?.trim();
  if (label && label !== defaultZh.title) {
    return {
      title: label,
      subtitle: description || trigger.timezone || SHANGHAI,
      cadence: derived.cadence,
    };
  }
  if (description && description !== defaultZh.subtitle) {
    return { ...derived, subtitle: description };
  }
  return derived;
}

/** User-facing description of a trigger; labels follow the active UI locale. */
export function describeTrigger(trigger: Trigger, locale: UiLocale = 'zh'): TriggerCopy {
  const { title, subtitle } = describeTriggerInternal(trigger, locale);
  return { title, subtitle };
}

export function formatTriggerNext(trigger: Trigger, locale: UiLocale = 'zh'): string {
  const t = createTranslator(locale);
  if (!trigger.enabled) return t('已暂停');
  if (!trigger.nextFire) return t('待计算');
  return t('下次 {date}', { date: formatShortDate(trigger.nextFire, true, SHANGHAI, locale) });
}

/**
 * Friendly next-run copy for project cards. A daily run that lands in the small hours of the
 * next calendar day reads "今晚 HH:mm" in Chinese and "Tomorrow at HH:mm" in English.
 */
export function friendlyNextRun(trigger: Trigger, nowIso: string, locale: UiLocale = 'zh'): string {
  const t = createTranslator(locale);
  if (!trigger.nextFire) return t('未配置触发时间');
  const next = safeDate(trigger.nextFire);
  const now = safeDate(nowIso);
  if (!next || !now) return formatShortDate(trigger.nextFire, true, SHANGHAI, locale);
  const info = describeTriggerInternal(trigger, locale);
  if (info.cadence === 'weekly') {
    return locale === 'zh' ? info.title.replace(/^每/, '') : info.title.replace(/^Every /, '');
  }
  const nextDay = new Intl.DateTimeFormat('en-CA', { timeZone: SHANGHAI }).format(next);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: SHANGHAI }).format(now);
  const nextDate = safeDate(`${nextDay}T00:00:00+08:00`);
  const todayDate = safeDate(`${today}T00:00:00+08:00`);
  const diffDays = nextDate && todayDate ? Math.round((nextDate.getTime() - todayDate.getTime()) / 86_400_000) : 99;
  const time = formatTime(trigger.nextFire, SHANGHAI, locale);
  if (diffDays === 0) return t('今天 {time}', { time });
  if (diffDays === 1) return t('今晚 {time}', { time });
  return formatShortDate(trigger.nextFire, true, SHANGHAI, locale);
}

export function triggerSummaryLabel(trigger: Trigger, locale: UiLocale = 'zh'): string {
  return describeTrigger(trigger, locale).title;
}

export interface NextRunInfo {
  label: string;
  hint: string | null;
  trigger: Trigger | null;
}

/** Pick the earliest next fire among a requirement's enabled triggers. */
export function nextRunForTriggers(triggers: Trigger[], nowIso: string, locale: UiLocale = 'zh'): NextRunInfo {
  const t = createTranslator(locale);
  const enabled = triggers
    .filter((item) => item.enabled && item.nextFire)
    .sort((a, b) => Date.parse(a.nextFire ?? '') - Date.parse(b.nextFire ?? ''));
  const trigger = enabled[0] ?? null;
  if (!trigger) return { label: t('未配置触发时间'), hint: null, trigger: null };
  const info = describeTriggerInternal(trigger, locale);
  return {
    label: friendlyNextRun(trigger, nowIso, locale),
    hint: info.cadence === 'daily' ? t('每天') : null,
    trigger,
  };
}

export function linkedTriggerCount(triggers: Trigger[]): number {
  return triggers.length;
}

/* ------------------------------------------------------------------- runs */

export function runResult(run: RunSummary, locale: UiLocale = 'zh'): { label: string; tone: ChipTone } {
  const t = createTranslator(locale);
  if (run.status === 'gate_failed') return { label: t('整轮失败'), tone: 'red' };
  if (run.counts.awaitingAcceptance > 0) {
    return { label: t('待验收 {count}', { count: run.counts.awaitingAcceptance }), tone: 'amber' };
  }
  if (run.counts.accepted > 0 && run.counts.notCompleted === 0) {
    return { label: t('已通过 {count}', { count: run.counts.accepted }), tone: 'green' };
  }
  if (run.counts.fixed > 0 && run.counts.notCompleted === 0) {
    return { label: t('已修复 {count}', { count: run.counts.fixed }), tone: 'green' };
  }
  if (run.counts.notCompleted > 0 && run.counts.fixed === 0) {
    return { label: t('无法修复 {count}', { count: run.counts.notCompleted }), tone: 'red' };
  }
  if ((run.counts.interrupted ?? 0) > 0 && run.counts.fixed === 0) {
    return { label: t('已中断 {count}', { count: run.counts.interrupted ?? 0 }), tone: 'orange' };
  }
  if (run.status === 'running') return { label: t('诊治中'), tone: 'blue' };
  if (run.counts.totalFetched === 0) return { label: t('无待处理缺陷'), tone: 'neutral' };
  return { label: run.counts.fixed > 0 ? t('已完成') : t('已跳过'), tone: 'neutral' };
}

export function runSummaryTitle(run: RunSummary, locale: UiLocale = 'zh'): string {
  const t = createTranslator(locale);
  const tp = createPluralTranslator(locale);
  if (run.status === 'gate_failed') return t('本轮诊治被门禁拦截');
  if (run.counts.awaitingAcceptance > 0) {
    return t('{fixed} 个已修复，{awaiting} 个等你验收', {
      fixed: run.counts.fixed,
      awaiting: run.counts.awaitingAcceptance,
    });
  }
  if (run.counts.accepted > 0) {
    return t('{fixed} 个已修复，{accepted} 个已通过', {
      fixed: run.counts.fixed,
      accepted: run.counts.accepted,
    });
  }
  if (run.counts.fixed === 0 && (run.counts.interrupted ?? 0) > 0) {
    return t('{count} 个已中断，待继续', { count: run.counts.interrupted ?? 0 });
  }
  if (run.counts.fixed === 0 && run.counts.notCompleted > 0) {
    return tp('{count} 个缺陷未能修复', run.counts.notCompleted);
  }
  if (run.counts.fixed === 0 && run.counts.notCompleted === 0) return t('没有需要处理的待处理缺陷');
  return t('{count} 个已修复', { count: run.counts.fixed });
}

export function emptyCounts(): RunCounts {
  return { fixed: 0, awaitingAcceptance: 0, notCompleted: 0, skipped: 0, accepted: 0, totalFetched: 0 };
}

/* ---------------------------------------------------------- bug presentation */

const REASON_CODE_KEYS: Record<string, MessageKey> = {
  trellis_missing: '未集成 Trellis',
  cannot_reproduce: '无法复现',
  cannot_verify: '无法验证',
  self_check_exhausted: '自检超限',
  mr_push_failed: 'MR 推送失败',
  permission_denied: '权限不足',
  out_of_scope: '超出边界',
  other: '其他',
};

export const REASON_CODES = Object.keys(REASON_CODE_KEYS);

export function reasonCodeLabel(code: string | null | undefined, locale: UiLocale = 'zh'): string {
  const t = createTranslator(locale);
  if (!code) return t('其他');
  return t(REASON_CODE_KEYS[code] ?? '其他');
}

export function bugGroupOf(bug: Bug): BugGroupKey {
  if (bug.ignored || bug.status === 'skipped_by_matrix') return 'ignored';
  if (bug.status === 'not_completed') return 'unfixable';
  // An interruption is not a failed fix verdict: keep it in the rework flow so it can be
  // continued from its existing worktree / branch instead of disappearing into "unfixable".
  if (bug.status === 'interrupted') return 'fixing';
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

export function bugChip(bug: Bug, locale: UiLocale = 'zh'): BugChip {
  const t = createTranslator(locale);
  if (bug.ignored) return { label: t('已忽略'), tone: 'neutral' };
  if (bug.status === 'skipped_by_matrix') return { label: t('已跳过'), tone: 'neutral' };
  if (bug.status === 'interrupted') return { label: t('中断'), tone: 'orange' };
  if (bug.status === 'not_completed') return { label: t('无法修复'), tone: 'red' };
  if (bug.acceptanceStatus === 'accepted') return { label: t('已通过'), tone: 'green' };
  if (bug.acceptanceStatus === 'rejected') return { label: t('返工中'), tone: 'blue' };
  if (bug.status === 'fixing') return { label: t('修复中'), tone: 'blue' };
  if (bug.status === 'self_check') return { label: t('自检中'), tone: 'blue' };
  if (bug.status === 'queued') return { label: t('排队'), tone: 'blue' };
  if (bug.status === 'completed') return { label: t('待验收'), tone: 'amber' };
  return { label: t('待修复'), tone: 'blue' };
}

export function bugSubChip(bug: Bug, locale: UiLocale = 'zh'): BugChip | null {
  const t = createTranslator(locale);
  if (bug.status === 'not_completed') return { label: reasonCodeLabel(bug.reasonCode, locale), tone: 'outline' };
  if (bug.status === 'skipped_by_matrix' && bug.matrixRule) {
    return { label: t('矩阵 #{rule}', { rule: bug.matrixRule }), tone: 'outline' };
  }
  if (bug.status === 'interrupted') return { label: t('已终止'), tone: 'outline' };
  return null;
}

export function isBugTitleStruck(bug: Bug): boolean {
  return bug.ignored;
}

export function bugSubtitle(bug: Bug, locale: UiLocale = 'zh'): string {
  const t = createTranslator(locale);
  if (bug.status === 'not_completed' || bug.status === 'interrupted') {
    return bug.reason || bug.statusDetail || '';
  }
  if (bug.ignored) {
    return bug.ignoredAtFeishuState ? t('忽略时状态：{status}', { status: bug.ignoredAtFeishuState }) : t('已忽略');
  }
  if (bug.status === 'skipped_by_matrix') return skipRuleDescription(bug.matrixRule, locale);
  return '';
}

export function skipRuleDescription(rule: number | null | undefined, locale: UiLocale = 'zh'): string {
  const t = createTranslator(locale);
  switch (rule) {
    case 1:
      return t('已忽略，且飞书状态未变化');
    case 2:
      return t('飞书缺陷已不是「待处理」');
    case 3:
      return t('待验收 / 已通过 → 不重修');
    case 4:
      return t('验收已通过，飞书状态滞留待处理');
    case 5:
      return t('验收不通过 → 带反馈返工');
    case 6:
      return t('未完成且有补充说明 → 返工');
    case 7:
      return t('首次诊治');
    default:
      return t('自动跳过');
  }
}

const BUG_GROUP_KEYS: Record<BugGroupKey, MessageKey> = {
  pending: '待修复',
  fixing: '修复中',
  acceptance: '待验收',
  accepted: '已通过',
  unfixable: '无法修复',
  ignored: '已忽略 / 跳过',
};

export function bugGroupLabel(group: BugGroupKey, locale: UiLocale = 'zh'): string {
  return createTranslator(locale)(BUG_GROUP_KEYS[group]);
}

export const BUG_GROUPS: Array<{ key: BugGroupKey; warn?: boolean }> = [
  { key: 'pending' },
  { key: 'fixing' },
  { key: 'acceptance' },
  { key: 'accepted' },
  { key: 'unfixable', warn: true },
  { key: 'ignored' },
];

/** A board can be filtered by one runKey or by every runKey in a date-hour bucket. */
export type RunScope = string | ReadonlySet<string> | null | undefined;

function inRunScope(bug: Bug, scope: RunScope): boolean {
  if (!scope) return true;
  if (!bug.runKey) return true;
  return typeof scope === 'string' ? bug.runKey === scope : scope.has(bug.runKey);
}

export function groupCounts(
  snapshot: Snapshot,
  reqId: string | null | undefined,
  runScope: RunScope,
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
    if (!inRunScope(bug, runScope)) continue;
    counts[bugGroupOf(bug)] += 1;
  }
  return counts;
}

export function bugsForGroup(
  snapshot: Snapshot,
  reqId: string | null | undefined,
  runScope: RunScope,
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
    if (!inRunScope(bug, runScope)) return false;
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

/** True while the requirement is still bound to a project in the current snapshot. */
export function isRequirementBound(snapshot: Snapshot | null | undefined, reqId: string | null | undefined): boolean {
  if (!snapshot || !reqId) return false;
  return snapshot.requirements.some((req) => req.id === reqId);
}

function workItemIdFromRun(run: RunSummary): string {
  const fromId = /^req-(\d+)$/.exec(run.requirementId);
  if (fromId) return fromId[1] ?? '';
  const fromLog = /_id_(\d+)/.exec(run.logDir ?? '');
  return fromLog?.[1] ?? '';
}

/** Build a requirement-shaped view from the latest run when the original was unlinked. */
function requirementFromRun(run: RunSummary): Requirement {
  const workItemId = workItemIdFromRun(run);
  return {
    id: run.requirementId,
    projectId: run.projectId,
    projectKey: '',
    workItemId,
    title: run.requirementTitle?.trim() || (workItemId ? `#${workItemId}` : run.requirementId),
    url: '',
    status: '',
    developmentBranch: run.developmentBranch,
    linkedWorkItemCount: 0,
    pendingDefectCount: 0,
    createdAt: run.startedAt,
    updatedAt: run.startedAt,
  };
}

/**
 * Requirements that are no longer bound but still have runs in this project. Their history stays
 * readable after unlinking; the returned order is newest run first.
 */
export function unboundRequirements(snapshot: Snapshot | null | undefined, projectId: string): Requirement[] {
  if (!snapshot) return [];
  const bound = new Set(snapshot.requirements.map((req) => req.id));
  const latestByReq = new Map<string, RunSummary>();
  for (const run of snapshot.runs) {
    if (run.projectId !== projectId || bound.has(run.requirementId)) continue;
    const current = latestByReq.get(run.requirementId);
    if (!current || Date.parse(run.startedAt) > Date.parse(current.startedAt)) {
      latestByReq.set(run.requirementId, run);
    }
  }
  return [...latestByReq.values()]
    .map(requirementFromRun)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** Resolve a bound requirement, falling back to run history when it was unlinked. */
export function resolveRequirement(
  snapshot: Snapshot | null | undefined,
  reqId: string | null | undefined,
): Requirement | null {
  if (!snapshot || !reqId) return null;
  const bound = snapshot.requirements.find((req) => req.id === reqId);
  if (bound) return bound;
  const latest = latestRunForRequirement(snapshot, reqId);
  return latest ? requirementFromRun(latest) : null;
}

export const ALL_TIME_BUCKET = 'all';

export interface TimeBucketSummary {
  /** `YYYY-MM-DDTHH` in Asia/Shanghai; the unit the board filters by. */
  value: string;
  date: string;
  hour: string;
  runCount: number;
}

/** The local date + hour a run started in, e.g. `2026-12-25T15`. */
export function timeBucketOf(iso: string | number | Date | null | undefined): string {
  const date = safeDate(iso);
  if (!date) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHANGHAI,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}T${byType.hour}`;
}

/** Distinct date-hour buckets for a run list, newest first, with their run counts. */
export function timeBucketsForRuns(runs: RunSummary[]): TimeBucketSummary[] {
  const map = new Map<string, TimeBucketSummary>();
  for (const run of runs) {
    const value = timeBucketOf(run.startedAt);
    if (!value) continue;
    const [date, hour] = value.split('T');
    const existing = map.get(value);
    if (existing) existing.runCount += 1;
    else if (date && hour) map.set(value, { value, date, hour, runCount: 1 });
  }
  return [...map.values()].sort((a, b) => b.value.localeCompare(a.value));
}

export function timeBucketLabel(value: string, locale: UiLocale = 'zh'): string {
  if (value === ALL_TIME_BUCKET) return createTranslator(locale)('全部时间');
  const [date, hour] = value.split('T');
  if (!date || hour === undefined) return value;
  const monthDay = formatShortDate(`${date}T00:00:00+08:00`, false, SHANGHAI, locale);
  return locale === 'en' ? `${monthDay} · ${hour}:00` : `${monthDay} ${hour}时`;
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
