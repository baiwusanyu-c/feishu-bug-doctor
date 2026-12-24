import { formatTimeLabel } from './rrule-lite.js';
import { randomBytes } from 'node:crypto';

/** Build a BugPhase timeline entry with a local HH:mm label in the configured time zone. */
export function makePhase({
  id,
  at = new Date(),
  timeZone = 'Asia/Shanghai',
  title,
  detail = null,
  tone = 'neutral',
  who = null,
  linkLabel = null,
  linkHref = null,
} = {}) {
  const date = at instanceof Date ? at : new Date(at);
  const iso = Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
  const suffix = randomBytes(2).toString('hex');
  return {
    id: id ?? `phase-${suffix}`,
    at: iso,
    timeLabel: formatTimeLabel(iso, timeZone),
    dateLabel: null,
    title,
    detail,
    who,
    tone,
    linkLabel,
    linkHref,
  };
}
