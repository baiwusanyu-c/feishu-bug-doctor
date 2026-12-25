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

export interface PhaseTimelineProps {
  phases: BugPhase[];
  onOpenLog?: () => void;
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
            {phase.detail && <div className="tl-desc fbd-tl-desc">{phase.detail}</div>}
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
