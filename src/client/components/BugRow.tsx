import {
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  GitBranch,
  GitMerge,
  MessageSquare,
  Play,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { ActionButton, TextButton } from './ActionButton';
import { Chip } from './Chip';
import { Switch } from './liquid-glass/controls/Switch';
import { useApp } from '../state/AppContext';
import { useI18n } from '../i18n';
import type { Bug, BugGroupKey } from '../types';
import {
  bugChip,
  bugGroupOf,
  bugSubChip,
  bugSubtitle,
  cn,
  formatShortDate,
  isBugTitleStruck,
  isRequirementBound,
  skipRuleDescription,
} from '../lib/format';

function MetaLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      className="link fbd-bug-meta-link"
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </a>
  );
}

function BugMeta({ bug, group }: { bug: Bug; group: BugGroupKey }) {
  const { t, tp, locale } = useI18n();
  if (group === 'pending') {
    return (
      <div className="bug-meta fbd-bug-meta">
        <span>{t('飞书 {status}', { status: bug.feishuState?.from ?? t('待处理') })}</span>
        <span className="sep">·</span>
        <span>{t('尚未尝试修复')}</span>
        <span className="sep">·</span>
        <span>{t('无 worktree / 无日志')}</span>
        <span className="sep">·</span>
        <span>{t('拉单 {date}', { date: formatShortDate(bug.updatedAt, true, 'Asia/Shanghai', locale) })}</span>
        <MetaLink href={bug.url}>
          <ExternalLink size={12} aria-hidden /> {t('飞书缺陷')}
        </MetaLink>
      </div>
    );
  }
  if (group === 'fixing') {
    if (bug.status === 'interrupted') {
      return (
        <div className="bug-meta fbd-bug-meta">
          {bug.branch && (
            <span>
              <GitBranch size={12} aria-hidden /> {bug.branch}
            </span>
          )}
          <span>{bug.reason ?? bug.statusDetail ?? t('已终止')}</span>
        </div>
      );
    }
    return (
      <>
        <div className="bug-meta fbd-bug-meta">
          {bug.branch && (
            <span>
              <GitBranch size={12} aria-hidden /> {bug.branch}
            </span>
          )}
          <span>{bug.elapsedLabel ?? bug.statusDetail ?? t('修复会话运行中')}</span>
        </div>
        <div className="fbd-fix-progress" aria-label={t('诊治进行中')}>
          <div className="fbd-progress-track">
            <div className="fbd-progress-fill" />
          </div>
          <span className="sr-only" aria-live="polite">
            {bug.status === 'self_check' ? t('第 2 轮自检 · 自检子代理运行中') : t('修复会话运行中')}
          </span>
        </div>
      </>
    );
  }
  if (group === 'acceptance') {
    return (
      <div className="bug-meta fbd-bug-meta">
        {bug.branch && (
          <span>
            <GitBranch size={12} aria-hidden /> {bug.branch}
          </span>
        )}
        {bug.selfCheck?.passed && (
          <span>
            <CheckCircle2 size={12} aria-hidden /> {tp('自检 {rounds} 轮通过', bug.selfCheck.rounds)}
          </span>
        )}
        {bug.branchMergedIntoAcceptance && (
          <span>
            <GitMerge size={12} aria-hidden /> {t('已合入验收分支')}
          </span>
        )}
        {bug.mr && (
          <MetaLink href={bug.mr.url ?? bug.url}>
            <ExternalLink size={12} aria-hidden /> {bug.mr.label ?? `MR !${bug.mr.number ?? bug.mr.id}`}
          </MetaLink>
        )}
      </div>
    );
  }
  if (group === 'accepted') {
    return (
      <div className="bug-meta fbd-bug-meta">
        {bug.feishuState?.failed ? (
          <>
            <span>
              {t('飞书流转失败 · 状态仍为 {status}', {
                status: bug.feishuState.from ?? t('待处理'),
              })}
            </span>
            {bug.feishuState.message && <span className="sep">·</span>}
            {bug.feishuState.message && <span>{bug.feishuState.message}</span>}
          </>
        ) : (
          <span>
            {t('验收反馈：通过 · 飞书 → {status}', {
              status: bug.feishuState?.to ?? t('待验证'),
            })}
          </span>
        )}
        {bug.acceptanceFeedback && <span>「{bug.acceptanceFeedback}」</span>}
      </div>
    );
  }
  if (group === 'unfixable') {
    const interrupted = bug.status === 'interrupted';
    return (
      <div className="bug-meta fbd-bug-meta">
        <span>{bug.reason ?? bug.statusDetail ?? t('本次诊治未完成')}</span>
        {bug.supplementNote && (
          <>
            <span className="sep">·</span>
            <span>{t('补充：{note}', { note: bug.supplementNote })}</span>
          </>
        )}
        {bug.elapsedLabel && (
          <>
            <span className="sep">·</span>
            <span>{bug.elapsedLabel}</span>
          </>
        )}
        {interrupted && (
          <span className="fbd-meta-badge">
            <ShieldAlert size={12} aria-hidden /> {t('已终止')}
          </span>
        )}
      </div>
    );
  }
  // ignored / skipped
  return (
    <div className="bug-meta fbd-bug-meta">
      {bug.ignored ? (
        <>
          <span>{t('忽略时状态：{status}', { status: bug.ignoredAtFeishuState ?? t('待处理') })}</span>
          <span className="sep">·</span>
          <span>{t('飞书状态变化后会自动解除')}</span>
        </>
      ) : (
        <>
          <span>
            {t('矩阵 #{rule}：{description}', {
              rule: bug.matrixRule ?? '—',
              description: skipRuleDescription(bug.matrixRule, locale),
            })}
          </span>
          <span className="sep">·</span>
          <span>{t('本轮不修改')}</span>
        </>
      )}
      <MetaLink href={bug.url}>
        <ExternalLink size={12} aria-hidden /> {t('飞书缺陷')}
      </MetaLink>
    </div>
  );
}

export interface BugRowProps {
  bug: Bug;
  /** Group is passed explicitly so pending rows (not part of snapshot.bugs) render consistently. */
  group?: BugGroupKey;
}

/**
 * One bug row. Row body opens the acceptance drawer; the quick actions deliberately exclude
 * accept/reject so those decisions exist only in the drawer's radio + submit flow (D14).
 */
export function BugRow({ bug, group: forcedGroup }: BugRowProps) {
  const { state, actions } = useApp();
  const { t, locale } = useI18n();
  const group = forcedGroup ?? bugGroupOf(bug);
  const chip = bugChip(bug, locale);
  const sub = bugSubChip(bug, locale);
  const busyKey =
    group === 'pending' || group === 'unfixable'
      ? `fix:${bug.bugKey}`
      : group === 'accepted'
        ? `accept:${bug.bugKey}`
        : null;
  const busy = busyKey ? Boolean(state.busy[busyKey]) : false;
  const open = (): void => actions.openBug(bug.bugKey);
  // Bugs of an unlinked requirement stay readable, but every action except stopping a live fix
  // would fail on the Host (it requires the requirement), so the row becomes view-only.
  const readOnly = !isRequirementBound(state.snapshot, bug.requirementId);
  const reworkChip = bug.reworkCount > 0 && group !== 'ignored' && group !== 'pending';
  return (
    <article
      className={cn('card bug-row fbd-bug-row', group === 'unfixable' && 'is-unfixable')}
      data-testid={`bug-row-${bug.bugId}`}
      data-bug-key={bug.bugKey}
      data-group={group}
      onClick={open}
    >
      <div className="bug-id">#{bug.bugId}</div>
      <div className="bug-main">
        <div className="bug-title">
          <button
            type="button"
            className="fbd-bug-title-btn"
            onClick={(event) => {
              event.stopPropagation();
              open();
            }}
          >
            <h3 className={cn(isBugTitleStruck(bug) && 'fbd-bug-title-strike')}>{bug.title}</h3>
          </button>
          <Chip tone={chip.tone} dot>
            {chip.label}
          </Chip>
          {sub && <Chip tone={sub.tone}>{sub.label}</Chip>}
          {reworkChip && <Chip tone="neutral">{t('返工 ×{count}', { count: bug.reworkCount })}</Chip>}
        </div>
        <BugMeta bug={bug} group={group} />
        {group === 'ignored' && bug.status === 'skipped_by_matrix' && bug.reason && (
          <div className="fbd-bug-extra">{bugSubtitle(bug, locale)}</div>
        )}
      </div>

      <div className="bug-actions fbd-bug-actions" onClick={(event) => event.stopPropagation()}>
        {group === 'pending' &&
          (readOnly ? (
            <TextButton onClick={open}>{t('查看 →')}</TextButton>
          ) : (
            <>
              <ActionButton
                tone="primary"
                size="sm"
                icon={<Play size={13} />}
                loading={busy}
                onClick={() => actions.requestManualFix(bug.bugKey)}
                data-testid={`start-fix-${bug.bugId}`}
              >
                {t('立即诊治')}
              </ActionButton>
              <TextButton
                onClick={() => {
                  void actions.setIgnore(bug.bugKey, true);
                }}
                disabled={Boolean(state.busy[`ignore:${bug.bugKey}`])}
              >
                {t('忽略')}
              </TextButton>
            </>
          ))}

        {group === 'fixing' &&
          bug.status === 'interrupted' &&
          (readOnly ? (
            <TextButton onClick={open}>{t('查看 →')}</TextButton>
          ) : (
            <ActionButton
              tone="primary"
              size="sm"
              icon={<RotateCcw size={13} />}
              loading={Boolean(state.busy[`supplement:${bug.bugKey}`])}
              onClick={() =>
                void actions.requestContinueFix(
                  bug.bugKey,
                  bug.supplementNote?.trim() || bug.acceptanceFeedback?.trim() || '继续完成被中断的修复',
                )
              }
              data-testid={`continue-${bug.bugId}`}
            >
              {t('继续修复')}
            </ActionButton>
          ))}

        {group === 'fixing' &&
          bug.status !== 'interrupted' &&
          (readOnly ? (
            <TextButton onClick={open}>{t('查看 →')}</TextButton>
          ) : (
            <>
              <ActionButton
                tone="clear"
                size="sm"
                onClick={() => actions.requestAbort(bug.bugKey)}
                data-testid={`abort-${bug.bugId}`}
              >
                {t('终止')}
              </ActionButton>
              {bug.statusDetail && <span className="caption fbd-fix-caption">{t('不定进度')}</span>}
            </>
          ))}

        {group === 'acceptance' &&
          (readOnly ? (
            <TextButton onClick={open}>{t('查看 →')}</TextButton>
          ) : (
            <>
              <ActionButton
                tone="primary"
                size="sm"
                icon={<ChevronRight size={13} />}
                iconPosition="end"
                onClick={open}
                data-testid={`go-accept-${bug.bugId}`}
              >
                {t('去验收')}
              </ActionButton>
              <TextButton
                onClick={() => {
                  void actions.setIgnore(bug.bugKey, true);
                }}
                disabled={Boolean(state.busy[`ignore:${bug.bugKey}`])}
              >
                {t('忽略')}
              </TextButton>
            </>
          ))}

        {group === 'accepted' &&
          (readOnly ? (
            <TextButton onClick={open}>{t('查看 →')}</TextButton>
          ) : (
            <>
              {bug.feishuState?.failed && (
                <ActionButton
                  tone="clear"
                  size="sm"
                  icon={<RotateCcw size={13} />}
                  loading={busy}
                  onClick={() => actions.retryTransition(bug.bugKey)}
                  data-testid={`retry-transition-${bug.bugId}`}
                >
                  {t('重试流转')}
                </ActionButton>
              )}
              {bug.worktree && (
                <ActionButton
                  tone="clear"
                  size="sm"
                  onClick={() => actions.requestCleanup(bug.bugKey)}
                  data-testid={`cleanup-${bug.bugId}`}
                >
                  {t('清理 worktree…')}
                </ActionButton>
              )}
              {!bug.feishuState?.failed && <TextButton onClick={open}>{t('查看 →')}</TextButton>}
            </>
          ))}

        {group === 'unfixable' &&
          (readOnly ? (
            <TextButton onClick={open}>{t('查看 →')}</TextButton>
          ) : (
            <>
              <ActionButton
                tone="primary"
                size="sm"
                icon={<MessageSquare size={13} />}
                onClick={open}
                data-testid={`supplement-${bug.bugId}`}
              >
                {t('补充说明…')}
              </ActionButton>
              <ActionButton
                tone="clear"
                size="sm"
                loading={busy}
                onClick={() => actions.requestManualFix(bug.bugKey)}
                data-testid={`retry-fix-${bug.bugId}`}
              >
                {t('重试')}
              </ActionButton>
              <TextButton
                onClick={() => {
                  void actions.setIgnore(bug.bugKey, true);
                }}
                disabled={Boolean(state.busy[`ignore:${bug.bugKey}`])}
              >
                {t('忽略')}
              </TextButton>
            </>
          ))}

        {group === 'ignored' &&
          (readOnly ? (
            <TextButton onClick={open}>{t('查看 →')}</TextButton>
          ) : (
            <span className="fbd-switch-only">
              <Switch
                label={
                  bug.ignored ? t('取消忽略：{title}', { title: bug.title }) : t('忽略：{title}', { title: bug.title })
                }
                size="sm"
                checked={bug.ignored}
                disabled={Boolean(state.busy[`ignore:${bug.bugKey}`])}
                onChange={(next) => {
                  void actions.setIgnore(bug.bugKey, next);
                }}
              />
            </span>
          ))}
      </div>
    </article>
  );
}
