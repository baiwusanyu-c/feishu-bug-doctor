/**
 * A small, dependency-free schedule engine.
 *
 * Supports:
 *   - preset: daily 01:00 / Tue+Thu 01:00 (expanded to a cron or RRULE expression)
 *   - classic 5-field cron (minute hour day-of-month month day-of-week):
 *     `*`, single values, comma lists, ranges `a-b`, steps `* /n` and `a-b/n`
 *   - an RRULE subset: FREQ=DAILY|WEEKLY|MONTHLY|HOURLY, INTERVAL, BYHOUR, BYMINUTE,
 *     BYDAY (with optional ordinal), BYMONTHDAY, BYMONTH, DTSTART, UNTIL
 *
 * All computation happens in the trigger's IANA time zone (Asia/Shanghai by default) using
 * Intl.DateTimeFormat; no external dependency. COUNT is accepted but ignored (the plugin only
 * needs "next fire" and "most recent missed occurrence", never a finite occurrence list).
 *
 * Time zone math: a local wall-clock tuple is converted to an instant with the standard
 * two-pass offset fix; Asia/Shanghai has no DST, other zones are handled best-effort.
 */

export class TriggerExprError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TriggerExprError';
    this.code = 'invalid_trigger';
  }
}

export const DEFAULT_TIMEZONE = 'Asia/Shanghai';
export const PRESET_EXPRESSIONS = Object.freeze({
  daily: 'FREQ=DAILY;BYHOUR=1;BYMINUTE=0',
  weekly: 'FREQ=WEEKLY;BYDAY=TU,TH;BYHOUR=1;BYMINUTE=0',
});
export const PRESET_CRON = Object.freeze({
  daily: '0 1 * * *',
  weekly: '0 1 * * 2,4',
});

const WEEKDAY_LABELS = { SU: '日', MO: '一', TU: '二', WE: '三', TH: '四', FR: '五', SA: '六' };
const WEEKDAY_NAMES = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const TRIGGER_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

const formatterCache = new Map();
function formatterFor(timeZone) {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

/**
 * @param {Date|number|string} input
 * @param {string} timeZone
 * @returns {{year:number, month:number, day:number, hour:number, minute:number, second:number, weekday:number, dayNumber:number, dateKey:string}}
 */
export function getZonedParts(input, timeZone = DEFAULT_TIMEZONE) {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) throw new TriggerExprError('无效的时间');
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  try {
    for (const part of formatterFor(timeZone).formatToParts(date)) {
      if (part.type === 'year') year = Number(part.value);
      else if (part.type === 'month') month = Number(part.value);
      else if (part.type === 'day') day = Number(part.value);
      else if (part.type === 'hour') hour = Number(part.value);
      else if (part.type === 'minute') minute = Number(part.value);
      else if (part.type === 'second') second = Number(part.value);
    }
  } catch {
    // Invalid time zone name: fall back to UTC rather than throwing deep inside scheduling.
    const d = date;
    year = d.getUTCFullYear();
    month = d.getUTCMonth() + 1;
    day = d.getUTCDate();
    hour = d.getUTCHours();
    minute = d.getUTCMinutes();
    second = d.getUTCSeconds();
  }
  if (hour === 24) hour = 0;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const dayNumber = Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
  const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, hour, minute, second, weekday, dayNumber, dateKey };
}

function offsetMsAt(instantMs, timeZone) {
  const p = getZonedParts(new Date(instantMs), timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instantMs / 1000) * 1000;
}

/** Convert a local wall-clock tuple in `timeZone` to a UTC Date. */
export function zonedToUtc({ year, month, day, hour = 0, minute = 0, second = 0 }, timeZone = DEFAULT_TIMEZONE) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const off1 = offsetMsAt(guess, timeZone);
  let ts = guess - off1;
  const off2 = offsetMsAt(ts, timeZone);
  if (off2 !== off1) ts = guess - off2;
  return new Date(ts);
}

export function formatLocalDate(input, timeZone = DEFAULT_TIMEZONE) {
  return getZonedParts(input, timeZone).dateKey;
}

export function formatTimeLabel(input, timeZone = DEFAULT_TIMEZONE) {
  const p = getZonedParts(input, timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function addLocalDays(parts, offset) {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offset));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function weekdayOf(parts) {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

function parseIntStrict(token, label) {
  if (!/^[+-]?\d+$/.test(token)) throw new TriggerExprError(`${label}「${token}」不是整数`);
  return Number(token);
}

function parseNumberList(raw, { min, max, label, allowNegative = false }) {
  const values = new Set();
  for (const token of String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const n = parseIntStrict(token, label);
    const v = allowNegative ? n : n;
    if (v < min || v > max) throw new TriggerExprError(`${label}「${token}」超出范围 ${min}–${max}`);
    values.add(v);
  }
  if (!values.size) throw new TriggerExprError(`${label}不能为空`);
  return [...values].sort((a, b) => a - b);
}

/* ------------------------------------------------------------------------------- cron */

function parseCronField(token, { min, max, label, names }) {
  const out = new Set();
  const raw = token.trim();
  if (!raw) throw new TriggerExprError(`${label}不能为空`);
  for (const piece of raw.split(',')) {
    const [rangePart, stepPart, ...rest] = piece.split('/');
    if (rest.length) throw new TriggerExprError(`cron 的${label}「${piece}」格式不支持`);
    let step = 1;
    if (stepPart !== undefined) {
      step = Number(stepPart);
      if (!Number.isInteger(step) || step <= 0) throw new TriggerExprError(`cron 的${label}步长「${stepPart}」无效`);
    }
    let lo;
    let hi;
    if (rangePart === '*') {
      lo = min;
      hi = max;
    } else if (names && Object.prototype.hasOwnProperty.call(names, rangePart.toUpperCase())) {
      lo = names[rangePart.toUpperCase()];
      hi = stepPart !== undefined ? max : lo;
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-');
      lo = parseIntStrict(a, label);
      hi = parseIntStrict(b, label);
      if (lo > hi) throw new TriggerExprError(`cron 的${label}范围「${rangePart}」无效`);
    } else {
      lo = parseIntStrict(rangePart, label);
      hi = stepPart !== undefined ? max : lo;
    }
    if (lo < min || hi > max || lo > hi) {
      throw new TriggerExprError(`cron 的${label}「${piece}」超出范围 ${min}–${max}`);
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  if (!out.size) throw new TriggerExprError(`cron 的${label}没有可用值`);
  return out;
}

/** Parse a 5-field cron expression. */
export function parseCron(expr) {
  const tokens = String(expr ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length !== 5) throw new TriggerExprError('cron 表达式需要 5 段，例如 0 1 * * *。');
  const [minuteTok, hourTok, domTok, monthTok, dowTok] = tokens;
  const minutes = parseCronField(minuteTok, { min: 0, max: 59, label: '分钟' });
  const hours = parseCronField(hourTok, { min: 0, max: 23, label: '小时' });
  const doms = parseCronField(domTok, { min: 1, max: 31, label: '日期' });
  const months = parseCronField(monthTok, { min: 1, max: 12, label: '月份' });
  const dowRaw = parseCronField(dowTok, { min: 0, max: 7, label: '星期', names: WEEKDAY_NAMES });
  const dows = new Set([...dowRaw].map((v) => (v === 7 ? 0 : v)));
  return {
    kind: 'cron',
    expr: tokens.join(' '),
    minutes: [...minutes].sort((a, b) => a - b),
    hours: [...hours].sort((a, b) => a - b),
    doms: [...doms].sort((a, b) => a - b),
    months: [...months].sort((a, b) => a - b),
    dows: [...dows].sort((a, b) => a - b),
    domWild: domTok.trim() === '*',
    dowWild: dowTok.trim() === '*',
  };
}

function nextFromCron(parsed, from, timeZone) {
  const start = getZonedParts(from, timeZone);
  const startUtcDay = Date.UTC(start.year, start.month - 1, start.day);
  const maxDays = 366 * 5;
  const monthSet = new Set(parsed.months);
  const domSet = new Set(parsed.doms);
  const dowSet = new Set(parsed.dows);
  for (let offset = 0; offset <= maxDays; offset += 1) {
    const date = new Date(startUtcDay + offset * 86_400_000);
    const y = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const wd = date.getUTCDay();
    if (!monthSet.has(month)) continue;
    if (parsed.domWild && parsed.dowWild) {
      /* every day */
    } else if (parsed.domWild) {
      if (!dowSet.has(wd)) continue;
    } else if (parsed.dowWild) {
      if (!domSet.has(day)) continue;
    } else if (!domSet.has(day) && !dowSet.has(wd)) {
      continue;
    }
    for (const hour of parsed.hours) {
      for (const minute of parsed.minutes) {
        const candidate = zonedToUtc({ year: y, month, day, hour, minute, second: 0 }, timeZone);
        if (candidate.getTime() > from.getTime()) return candidate;
      }
    }
  }
  throw new TriggerExprError('cron 表达式在未来 5 年内没有可触发时间，请检查日期与月份。');
}

/* ------------------------------------------------------------------------------ rrule */

function parseByDay(raw) {
  const entries = [];
  for (const token of String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const match = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(token);
    if (!match) throw new TriggerExprError(`RRULE 的 BYDAY「${token}」无效`);
    entries.push({
      weekday: WEEKDAY_NAMES[match[2].toUpperCase()],
      ordinal: match[1] === undefined ? null : Number(match[1]),
    });
  }
  if (!entries.length) throw new TriggerExprError('RRULE 的 BYDAY 不能为空');
  return entries;
}

function parseDtstart(raw, timeZone) {
  const text = String(raw).trim();
  if (/^\d{8}$/.test(text)) {
    return zonedToUtc(
      { year: Number(text.slice(0, 4)), month: Number(text.slice(4, 6)), day: Number(text.slice(6, 8)) },
      timeZone,
    );
  }
  if (/^\d{8}T\d{6}Z?$/i.test(text)) {
    const y = Number(text.slice(0, 4));
    const mo = Number(text.slice(4, 6));
    const d = Number(text.slice(6, 8));
    const h = Number(text.slice(9, 11));
    const mi = Number(text.slice(11, 13));
    const s = Number(text.slice(13, 15));
    if (/Z$/i.test(text)) return new Date(Date.UTC(y, mo - 1, d, h, mi, s));
    return zonedToUtc({ year: y, month: mo, day: d, hour: h, minute: mi, second: s }, timeZone);
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) throw new TriggerExprError(`RRULE 的 DTSTART「${text}」无法解析`);
  return parsed;
}

export function parseRrule(expr) {
  let text = String(expr ?? '').trim();
  if (/^RRULE:/i.test(text)) text = text.slice(6);
  if (!text) throw new TriggerExprError('RRULE 不能为空，例如 FREQ=DAILY;BYHOUR=1;BYMINUTE=0。');
  const map = {};
  for (const part of text
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const eq = part.indexOf('=');
    if (eq <= 0) throw new TriggerExprError(`RRULE 片段「${part}」无效`);
    map[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim();
  }
  const freq = String(map.FREQ ?? '').toUpperCase();
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'HOURLY'].includes(freq)) {
    throw new TriggerExprError('RRULE 需要 FREQ=DAILY/WEEKLY/MONTHLY/HOURLY（当前支持的子集）。');
  }
  const interval = map.INTERVAL === undefined ? 1 : Number(map.INTERVAL);
  if (!Number.isInteger(interval) || interval < 1 || interval > 366) {
    throw new TriggerExprError('RRULE 的 INTERVAL 需要是 1–366 的整数。');
  }
  const byhour = map.BYHOUR !== undefined ? parseNumberList(map.BYHOUR, { min: 0, max: 23, label: 'BYHOUR' }) : null;
  const byminute =
    map.BYMINUTE !== undefined ? parseNumberList(map.BYMINUTE, { min: 0, max: 59, label: 'BYMINUTE' }) : null;
  const byday = map.BYDAY !== undefined ? parseByDay(map.BYDAY) : null;
  const bymonthday =
    map.BYMONTHDAY !== undefined
      ? parseNumberList(map.BYMONTHDAY, { min: -31, max: 31, label: 'BYMONTHDAY', allowNegative: true }).filter(
          (d) => d !== 0,
        )
      : null;
  const bymonth =
    map.BYMONTH !== undefined ? parseNumberList(map.BYMONTH, { min: 1, max: 12, label: 'BYMONTH' }) : null;
  let until = null;
  if (map.UNTIL !== undefined) {
    until = parseDtstart(map.UNTIL, DEFAULT_TIMEZONE);
    // UNTIL in UTC is by far the common form (`...Z`); non-UTC forms are rare for our subset.
    if (/^\d{8}$/.test(map.UNTIL))
      until = new Date(`${map.UNTIL.slice(0, 4)}-${map.UNTIL.slice(4, 6)}-${map.UNTIL.slice(6, 8)}T23:59:59Z`);
  }
  return {
    kind: 'rrule',
    expr: text,
    freq,
    interval,
    byhour,
    byminute,
    byday,
    bymonthday,
    bymonth,
    dtstart: map.DTSTART !== undefined ? parseDtstart(map.DTSTART, DEFAULT_TIMEZONE) : null,
    until,
  };
}

function matchesByDay(parts, byday) {
  if (!byday || !byday.length) return true;
  const wd = weekdayOf(parts);
  const dim = daysInMonth(parts.year, parts.month);
  for (const entry of byday) {
    if (entry.weekday !== wd) continue;
    if (entry.ordinal === null || entry.ordinal === undefined) return true;
    let ordinal = entry.ordinal;
    if (ordinal > 0) {
      if (Math.floor((parts.day - 1) / 7) + 1 === ordinal) return true;
    } else {
      // Negative ordinal counts from the end of the month.
      const fromEnd = -Math.floor((dim - parts.day) / 7) - 1;
      if (fromEnd === ordinal) return true;
      // A day can also be the -ordinal-th from the end only when enough days follow.
    }
  }
  return false;
}

function matchesMonthDay(parts, bymonthday) {
  if (!bymonthday) return true;
  const dim = daysInMonth(parts.year, parts.month);
  for (const value of bymonthday) {
    const day = value > 0 ? value : dim + 1 + value;
    if (day === parts.day) return true;
  }
  return false;
}

function candidateOk(candidate, from, parsed) {
  if (candidate.getTime() <= from.getTime()) return false;
  if (parsed.dtstart && candidate.getTime() < parsed.dtstart.getTime()) return false;
  if (parsed.until && candidate.getTime() > parsed.until.getTime()) return false;
  return true;
}

function candidateTimes(day, hours, minutes, timeZone) {
  const out = [];
  for (const hour of hours) {
    for (const minute of minutes) {
      out.push(zonedToUtc({ year: day.year, month: day.month, day: day.day, hour, minute, second: 0 }, timeZone));
    }
  }
  return out;
}

function nextFromRrule(parsed, from, timeZone) {
  const anchorSource = parsed.dtstart && parsed.dtstart.getTime() > from.getTime() ? parsed.dtstart : from;
  const anchor = getZonedParts(parsed.dtstart ?? from, timeZone);
  const startDay = getZonedParts(anchorSource, timeZone);
  const hours = parsed.byhour ?? [anchor.hour];
  const minutes = parsed.byminute ?? [anchor.minute];
  const maxDays = 366 * 5 + 7;

  if (parsed.freq === 'HOURLY') {
    const startHourInstant = zonedToUtc({ ...anchor, minute: 0, second: 0 }, timeZone);
    const stepMs = parsed.interval * 3600_000;
    const maxSteps = Math.ceil((maxDays * 24) / parsed.interval);
    for (let k = 0; k <= maxSteps; k += 1) {
      const local = getZonedParts(new Date(startHourInstant.getTime() + k * stepMs), timeZone);
      if (parsed.bymonth && !parsed.bymonth.includes(local.month)) continue;
      if (!matchesByDay(local, parsed.byday)) continue;
      if (!matchesMonthDay(local, parsed.bymonthday)) continue;
      for (const minute of minutes) {
        const candidate = zonedToUtc({ ...local, minute, second: 0 }, timeZone);
        if (candidateOk(candidate, from, parsed)) return candidate;
      }
    }
    if (parsed.until) return null;
    throw new TriggerExprError('RRULE 在未来 5 年内没有可触发时间。');
  }

  if (parsed.freq === 'DAILY') {
    for (let offset = 0; offset <= maxDays; offset += 1) {
      if (offset % parsed.interval !== 0) continue;
      const day = addLocalDays(anchor, offset);
      if (parsed.bymonth && !parsed.bymonth.includes(day.month)) continue;
      const parts = { ...day, weekday: weekdayOf(day) };
      if (!matchesMonthDay(parts, parsed.bymonthday)) continue;
      if (parsed.byday && !parsed.byday.some((b) => b.weekday === parts.weekday)) continue;
      for (const candidate of candidateTimes(parts, hours, minutes, timeZone)) {
        if (candidateOk(candidate, from, parsed)) return candidate;
      }
    }
    if (parsed.until) return null;
    throw new TriggerExprError('RRULE 在未来 5 年内没有可触发时间。');
  }

  if (parsed.freq === 'WEEKLY') {
    const allowed = parsed.byday ?? [{ weekday: anchor.weekday, ordinal: null }];
    // Align INTERVAL week buckets to the Monday of the anchor week (WKST=MO).
    const anchorWeekStart = anchor.dayNumber - ((weekdayOf(anchor) + 6) % 7);
    for (let offset = 0; offset <= maxDays; offset += 1) {
      const rawDay = addLocalDays(startDay, offset);
      const day = {
        ...rawDay,
        weekday: weekdayOf(rawDay),
        dayNumber: Math.floor(Date.UTC(rawDay.year, rawDay.month - 1, rawDay.day) / 86_400_000),
      };
      const weekIndex = Math.floor((day.dayNumber - anchorWeekStart) / 7);
      if (weekIndex < 0) continue;
      if (weekIndex % parsed.interval !== 0) continue;
      const parts = { ...day };
      if (parsed.bymonth && !parsed.bymonth.includes(day.month)) continue;
      if (!matchesByDay(parts, allowed)) continue;
      if (!matchesMonthDay(parts, parsed.bymonthday)) continue;
      for (const candidate of candidateTimes(parts, hours, minutes, timeZone)) {
        if (candidateOk(candidate, from, parsed)) return candidate;
      }
    }
    if (parsed.until) return null;
    throw new TriggerExprError('RRULE 在未来 5 年内没有可触发时间。');
  }

  // MONTHLY
  const anchorMonthIndex = anchor.year * 12 + (anchor.month - 1);
  const maxMonths = 12 * 10;
  for (let mOff = 0; mOff <= maxMonths; mOff += 1) {
    if (mOff % parsed.interval !== 0) continue;
    const monthIndex = anchorMonthIndex + mOff;
    const year = Math.floor(monthIndex / 12);
    const month = (monthIndex % 12) + 1;
    if (parsed.bymonth && !parsed.bymonth.includes(month)) continue;
    const dim = daysInMonth(year, month);
    let days;
    if (parsed.byday) {
      days = [];
      for (let d = 1; d <= dim; d += 1) {
        const parts = { year, month, day: d, weekday: new Date(Date.UTC(year, month - 1, d)).getUTCDay() };
        if (matchesByDay(parts, parsed.byday) && matchesMonthDay(parts, parsed.bymonthday)) days.push(d);
      }
    } else if (parsed.bymonthday) {
      days = parsed.bymonthday.map((v) => (v > 0 ? v : dim + 1 + v)).filter((d) => d >= 1 && d <= dim);
    } else {
      days = [Math.min(anchor.day, dim)];
    }
    days = [...new Set(days)].sort((a, b) => a - b);
    for (const day of days) {
      const parts = { year, month, day };
      for (const candidate of candidateTimes(parts, hours, minutes, timeZone)) {
        if (candidateOk(candidate, from, parsed)) return candidate;
      }
    }
  }
  if (parsed.until) return null;
  throw new TriggerExprError('RRULE 在未来 10 年内没有可触发时间。');
}

/* ------------------------------------------------------------------------- compile API */

/**
 * Compile a trigger spec into a concrete schedule. Throws TriggerExprError on invalid input.
 * @param {{mode?:string, preset?:string|null, expr?:string}} trigger
 */
export function compileTrigger(trigger) {
  const mode = trigger?.mode ?? 'cron';
  const preset = trigger?.preset ?? null;
  let expr = String(trigger?.expr ?? '').trim();
  if (!expr && mode === 'preset' && preset && PRESET_EXPRESSIONS[preset]) {
    expr = PRESET_EXPRESSIONS[preset];
  }
  if (!expr) throw new TriggerExprError('请填写 cron 或 RRULE 表达式。');
  let kind;
  if (mode === 'cron') kind = 'cron';
  else if (mode === 'rrule') kind = 'rrule';
  else if (mode === 'preset') kind = /^FREQ=/i.test(expr) ? 'rrule' : 'cron';
  else throw new TriggerExprError(`不支持的触发方式：「${mode}」`);
  if (kind === 'cron') {
    if (/^FREQ=/i.test(expr)) throw new TriggerExprError('cron 模式需要 5 段表达式，例如 0 1 * * *。');
    return { ...parseCron(expr), timezone: trigger?.timezone || DEFAULT_TIMEZONE, mode, preset };
  }
  if (!/^FREQ=/i.test(expr)) {
    throw new TriggerExprError('RRULE 需要以 FREQ= 开头，例如 FREQ=DAILY;BYHOUR=1;BYMINUTE=0。');
  }
  return { ...parseRrule(expr), timezone: trigger?.timezone || DEFAULT_TIMEZONE, mode, preset };
}

/**
 * Next fire instant strictly after `from`.
 * @returns {string|null} ISO string, or null when the trigger is disabled.
 */
export function nextFire(trigger, from = new Date()) {
  const base = from instanceof Date ? from : new Date(from);
  if (trigger?.enabled === false) return null;
  const compiled = compileTrigger(trigger);
  const tz = compiled.timezone || DEFAULT_TIMEZONE;
  const next = compiled.kind === 'cron' ? nextFromCron(compiled, base, tz) : nextFromRrule(compiled, base, tz);
  return next ? next.toISOString() : null;
}

/**
 * All fire instants in (from, to], used for "catch up only the most recent missed occurrence".
 * Returns Date[] ascending; capped to `limit` most recent by scanning from the first after
 * `from` chronologically (callers pass a bounded window, e.g. the last year).
 */
export function occurrencesBetween(trigger, from, to, { limit = 500 } = {}) {
  const out = [];
  let cursor = from instanceof Date ? from : new Date(from);
  const end = to instanceof Date ? to : new Date(to);
  const compiled = compileTrigger({ ...trigger, enabled: true });
  const tz = compiled.timezone || DEFAULT_TIMEZONE;
  for (let i = 0; i < limit; i += 1) {
    let next;
    try {
      next = compiled.kind === 'cron' ? nextFromCron(compiled, cursor, tz) : nextFromRrule(compiled, cursor, tz);
    } catch {
      break;
    }
    if (!next || next.getTime() > end.getTime()) break;
    out.push(next);
    cursor = next;
  }
  return out;
}

/**
 * The single occurrence to catch up for a trigger that is overdue at `now`.
 * If several occurrences were missed, only the most recent one is returned (D11/FR-502).
 * @returns {{occurrence: Date, nextFire: string|null}|null}
 */
export function catchUpOccurrence(trigger, now = new Date(), { earliest } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  if (trigger?.enabled === false) return null;
  const compiled = compileTrigger(trigger);
  const tz = compiled.timezone || DEFAULT_TIMEZONE;
  const previous = trigger?.nextFire ? new Date(trigger.nextFire) : null;
  const windowStart =
    previous && !Number.isNaN(previous.getTime())
      ? new Date(previous.getTime() - 1)
      : new Date(nowDate.getTime() - 366 * 86_400_000);
  const start = earliest && earliest.getTime() > windowStart.getTime() ? earliest : windowStart;
  const due = occurrencesBetween(trigger, start, nowDate, { limit: 1000 });
  let occurrence = due.length ? due[due.length - 1] : null;
  if (!occurrence && previous && !Number.isNaN(previous.getTime()) && previous.getTime() <= nowDate.getTime()) {
    occurrence = previous;
  }
  if (!occurrence) return null;
  let next;
  try {
    next = compiled.kind === 'cron' ? nextFromCron(compiled, nowDate, tz) : nextFromRrule(compiled, nowDate, tz);
  } catch {
    next = null;
  }
  return { occurrence, nextFire: next ? next.toISOString() : null };
}

/**
 * Human description mirroring the Client's `describeTrigger` (so a trigger created without an
 * explicit label still shows the same copy in the UI).
 * @returns {{title:string, subtitle:string}}
 */
export function describeTrigger(trigger) {
  if (trigger?.label) {
    return { title: trigger.label, subtitle: trigger.description ?? trigger.timezone ?? DEFAULT_TIMEZONE };
  }
  const expr = String(trigger?.expr ?? '').trim();
  const tz = trigger?.timezone ?? DEFAULT_TIMEZONE;
  const cronMatch = /^(\d+)\s+(\d+)\s+\*\s+\*\s+(\*|[0-6](?:,[0-6])*)$/.exec(expr);
  if (trigger?.mode === 'preset' && trigger.preset === 'daily' && (!expr || trigger.preset === 'daily')) {
    return { title: '每天 01:00', subtitle: `${tz} · 自定义 cron` };
  }
  if (trigger?.mode === 'preset' && trigger.preset === 'weekly') {
    return { title: '每周二、四 01:00', subtitle: 'RRULE · 每周 2 次' };
  }
  if (cronMatch) {
    const minute = Number(cronMatch[1]);
    const hour = Number(cronMatch[2]);
    const days = cronMatch[3] ?? '*';
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    if (days === '*') return { title: `每天 ${hh}:${mm}`, subtitle: `${tz} · 自定义 cron` };
    const names = days
      .split(',')
      .map((day) => TRIGGER_WEEKDAYS[Number(day)] ?? day)
      .join('、');
    return { title: `每周${names} ${hh}:${mm}`, subtitle: `${tz} · 自定义 cron` };
  }
  const rrule = /FREQ=WEEKLY;BYDAY=([A-Z,]+);BYHOUR=(\d+);BYMINUTE=(\d+)/i.exec(expr);
  if (rrule) {
    const names = (rrule[1] ?? '')
      .split(',')
      .map((d) => WEEKDAY_LABELS[d.toUpperCase()] ?? d)
      .join('、');
    return {
      title: `每周${names} ${String(Number(rrule[2])).padStart(2, '0')}:${String(Number(rrule[3])).padStart(2, '0')}`,
      subtitle: 'RRULE',
    };
  }
  const dailyRrule = /^FREQ=DAILY;BYHOUR=(\d+);BYMINUTE=(\d+)$/i.exec(expr);
  if (dailyRrule) {
    return {
      title: `每天 ${String(Number(dailyRrule[1])).padStart(2, '0')}:${String(Number(dailyRrule[2])).padStart(2, '0')}`,
      subtitle: 'RRULE',
    };
  }
  return { title: expr || '自定义触发', subtitle: tz };
}
