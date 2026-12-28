import { useId, useMemo, useState } from 'react';
import type { BugPhase } from '../types';
import { cn } from '../lib/format';
import { useI18n } from '../i18n';

const TONE_CLASS: Record<NonNullable<BugPhase['tone']>, string> = {
  ok: 'is-ok',
  bad: 'is-bad',
  warn: 'is-warn',
  now: 'is-now',
  neutral: '',
};

/** Collapsed timeline details keep at most this many Unicode code points. */
const DETAIL_LIMIT = 500;
const DETAIL_ELLIPSIS = '…';

export interface PhaseTimelineProps {
  phases: BugPhase[];
  onOpenLog?: () => void;
}

/** Clip a long detail by code point so a surrogate pair (e.g. an emoji) is never split in half. */
export function truncateTimelineDetail(detail: string, limit = DETAIL_LIMIT): { text: string; truncated: boolean } {
  const chars = Array.from(detail);
  if (chars.length <= limit) return { text: detail, truncated: false };
  return { text: `${chars.slice(0, limit).join('')}${DETAIL_ELLIPSIS}`, truncated: true };
}

/**
 * Renders a phase detail with a 500-code-point collapsed state. The full text only ever enters
 * the DOM after the user expands it; it is not hidden with CSS or stashed in an attribute.
 */
function PhaseDetail({ phaseId, detail }: { phaseId: string; detail: string }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const { text, truncated } = useMemo(() => truncateTimelineDetail(detail), [detail]);
  return (
    <>
      <div id={bodyId} className="tl-desc fbd-tl-desc" data-testid={`timeline-detail-${phaseId}`}>
        {truncated && !expanded ? text : detail}
      </div>
      {truncated && (
        <button
          type="button"
          className="fbd-tl-toggle"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? t('收起') : t('展开全部')}
        </button>
      )}
    </>
  );
}

/** The vertical branch-inspired timeline from the drawer; each phase is a real event record. */
export function PhaseTimeline({ phases, onOpenLog }: PhaseTimelineProps) {
  const { t } = useI18n();
  if (phases.length === 0) {
    return (
      <div className="fbd-timeline-empty">
        {t('还没有阶段记录。拉单只完成了发现；开始诊治后会按 worktree → 会话 → 自检 → 提交 → MR 依次出现。')}
      </div>
    );
  }
  return (
    <div className="timeline fbd-timeline" role="list" aria-label={t('诊治时间线')}>
      {phases.map((phase) => (
        <div
          key={phase.id}
          className={cn('tl-item fbd-tl-item', phase.tone && TONE_CLASS[phase.tone])}
          role="listitem"
          data-testid={`timeline-item-${phase.id}`}
        >
          <div className="tl-time fbd-tl-time">{phase.timeLabel ?? '—'}</div>
          <div className="tl-rail fbd-tl-rail" aria-hidden>
            <span className="tl-dot fbd-tl-dot" />
          </div>
          <div className="tl-body fbd-tl-body">
            <div className="tl-title fbd-tl-title">
              {phase.title}
              {phase.dateLabel && <span className="who">{phase.dateLabel}</span>}
              {phase.who && <span className="who">{phase.who}</span>}
            </div>
            {phase.detail && <PhaseDetail phaseId={phase.id} detail={phase.detail} />}
            {phase.linkLabel && onOpenLog && (
              <button type="button" className="fbd-tl-session-link" onClick={onOpenLog}>
                {phase.linkLabel}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
