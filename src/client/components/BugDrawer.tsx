import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  Bug as BugIcon,
  ExternalLink,
  GitBranch,
  GitMerge,
  LockKeyhole,
  MessageSquare,
  RotateCcw,
  TriangleAlert,
  X,
} from 'lucide-react';
import { ActionButton } from './ActionButton';
import { AcceptForm } from './AcceptForm';
import { Chip } from './Chip';
import { FixSummary } from './FixSummary';
import { PhaseTimeline } from './PhaseTimeline';
import { SupplementForm } from './SupplementForm';
import { Switch } from './liquid-glass/controls/Switch';
import { useApp } from '../state/AppContext';
import { useI18n } from '../i18n';
import { findBugInState } from '../state/appReducer';
import type { Bug } from '../types';
import { bugChip, bugGroupOf, formatShortDate, isRequirementBound, platformShort } from '../lib/format';

function Missing({ children = '—' }: { children?: ReactNode }) {
  return <span className="caption">{children}</span>;
}

function CodeValue({ children }: { children: ReactNode }) {
  return <span className="code fbd-code">{children}</span>;
}

function ProgressPanel({ bug, onAbort, readOnly }: { bug: Bug; onAbort: () => void; readOnly: boolean }) {
  const { t } = useI18n();
  return (
    <section className="accept-box fbd-accept-box" aria-label={t('诊治进行中')}>
      <div className="ab-head">
        <div>
          <div className="ab-title">{bug.status === 'self_check' ? t('自检子代理运行中') : t('修复会话运行中')}</div>
          <p className="accept-hint">
            {bug.elapsedLabel ?? bug.statusDetail ?? t('正在修复与自检；这里会随会话进度实时更新，不需要刷新页面。')}
          </p>
        </div>
        <Chip tone="blue" dot>
          {bug.status === 'self_check' ? t('自检中') : t('修复中')}
        </Chip>
      </div>
      <div className="fbd-fix-progress" style={{ maxWidth: '100%', marginTop: 12 }} aria-label={t('诊治不定进度')}>
        <div className="fbd-progress-track">
          <div className="fbd-progress-fill" />
        </div>
      </div>
      {readOnly ? (
        <span className="caption">{t('需求已解绑，仅可查看历史记录；重新绑定后可继续处理。')}</span>
      ) : (
        <div className="fbd-accept-submit-row">
          <ActionButton tone="clear" size="sm" onClick={onAbort} data-testid="drawer-abort">
            {t('终止本次诊治')}
          </ActionButton>
          <span className="caption">{t('终止后该 bug 标为「中断」，可稍后补充说明再试。')}</span>
        </div>
      )}
    </section>
  );
}

function AcceptedPanel({ bug, readOnly }: { bug: Bug; readOnly: boolean }) {
  const { state, actions } = useApp();
  const { t, locale } = useI18n();
  const busy = Boolean(state.busy[`accept:${bug.bugKey}`]);
  const failed = Boolean(bug.feishuState?.failed);
  return (
    <section
      className={`fbd-accept-box fbd-accepted-panel${failed ? ' is-warn' : ''}`}
      aria-label={t('验收结果')}
      data-testid="accept-result"
    >
      <div className="ab-head">
        <div>
          <div className="ab-title">{failed ? t('验收通过，但飞书流转失败') : t('验收通过')}</div>
          <p className="accept-hint">
            {failed
              ? (bug.feishuState?.message ?? t('飞书状态没有更新成功。本地日志已写回 accepted，不影响验收结果。'))
              : t('已写回日志 accepted · 飞书状态已到「{status}」。请到 MR/PR 把该 bug 分支合入开发主分支。', {
                  status: bug.feishuState?.to ?? t('待验证'),
                })}
          </p>
        </div>
        <Chip tone={failed ? 'amber' : 'green'} dot>
          {failed ? t('待重试') : t('已通过')}
        </Chip>
      </div>
      {failed && !readOnly && (
        <div className="fbd-accept-submit-row">
          <ActionButton
            tone="clear"
            size="sm"
            icon={<RotateCcw size={13} />}
            loading={busy}
            onClick={() => actions.retryTransition(bug.bugKey)}
            data-testid="drawer-retry-transition"
          >
            {t('重试流转')}
          </ActionButton>
          <span className="caption">{t('只重试飞书状态流转，不会重复写本地日志。')}</span>
        </div>
      )}
      {bug.acceptedAt && (
        <div className="caption" style={{ marginTop: 8 }}>
          {t('提交于 {date} · 分支保留待 MR/PR 合并', {
            date: formatShortDate(bug.acceptedAt, true, undefined, locale),
          })}
        </div>
      )}
    </section>
  );
}

function IgnoredPanel({ bug, readOnly }: { bug: Bug; readOnly: boolean }) {
  const { actions } = useApp();
  const { t } = useI18n();
  const isSkipped = bug.status === 'skipped_by_matrix';
  return (
    <section className="fbd-accept-box fbd-accept-box-muted" aria-label={t('忽略状态')} data-testid="ignored-panel">
      <div className="ab-head">
        <div>
          <div className="ab-title">{isSkipped ? t('本轮按矩阵跳过') : t('已忽略这个缺陷')}</div>
          <p className="accept-hint">
            {isSkipped
              ? t('命中自动跳过矩阵 #{rule}：{reason}。', {
                  rule: bug.matrixRule ?? '—',
                  reason: bug.reason ?? t('本轮不进入修复队列'),
                })
              : t('忽略时飞书状态为「{status}」。夜间自动诊治会跳过它；飞书状态变化后会自动解除。', {
                  status: bug.ignoredAtFeishuState ?? t('待处理'),
                })}
          </p>
        </div>
        <Chip tone="neutral" dot>
          {isSkipped ? t('已跳过') : t('已忽略')}
        </Chip>
      </div>
      {!isSkipped && !readOnly && (
        <div className="fbd-accept-submit-row">
          <ActionButton
            tone="clear"
            size="sm"
            onClick={() => actions.setIgnore(bug.bugKey, false)}
            data-testid="drawer-unignore"
          >
            {t('取消忽略')}
          </ActionButton>
          <span className="caption">{t('显式取消忽略 = 状态变化，会重新纳入诊治范围。')}</span>
        </div>
      )}
    </section>
  );
}

export function BugDrawer() {
  const { state, actions } = useApp();
  const { t, tp, locale } = useI18n();
  const snapshot = state.snapshot;
  const bug = findBugInState(snapshot, state.drawerBugKey);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        actions.closeBug();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const previous = restoreRef.current;
      if (previous && previous.isConnected) previous.focus();
    };
  }, [actions]);

  if (!snapshot || !bug) return null;
  const group = bugGroupOf(bug);
  const interrupted = bug.status === 'interrupted';
  const run = snapshot.runs.find((r) => r.runKey === bug.runKey) ?? null;
  const requirement = snapshot.requirements.find((r) => r.id === bug.requirementId) ?? null;
  const readOnly = !isRequirementBound(snapshot, bug.requirementId);
  const chip = bugChip(bug, locale);
  const logPath = run
    ? `${run.logDir}${group === 'unfixable' || bug.status === 'not_completed' ? 'not-completed' : 'completed'}/bug_id_${bug.bugId}.json`
    : `${snapshot.settings.doctorLogDir}/completed/bug_id_${bug.bugId}.json`;
  const openLog = (): void => actions.openLog(bug.projectId, logPath, t('修复日志 · #{id}', { id: bug.bugId }));
  const ignoredBusy = Boolean(state.busy[`ignore:${bug.bugKey}`]);
  // Do not pre-disable on the local `mr.merged` flag: it goes stale after the user merges the
  // MR/PR outside the plugin. Cleanup is an explicit confirmed action; the Host still refreshes
  // the live merge state when it is attempted so the record stays accurate.
  const canCleanup = group === 'accepted' && Boolean(bug.worktree);
  return (
    <div className="fbd-drawer-overlay" data-testid="bug-drawer-overlay">
      <button
        type="button"
        className="scrim"
        aria-label={t('关闭验收抽屉')}
        onClick={() => actions.closeBug()}
        tabIndex={-1}
      />
      <aside
        className="drawer fbd-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fbd-drawer-title"
        aria-describedby="fbd-drawer-summary"
        data-testid="bug-drawer"
        data-bug-key={bug.bugKey}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="drawer-head fbd-drawer-head">
          <div className="dh-top">
            <span className="dh-id">
              <BugIcon size={13} aria-hidden /> {t('缺陷 #{id}', { id: bug.bugId })}
            </span>
            <div className="btn-row">
              <a className="link" style={{ fontSize: 12 }} href={bug.url} target="_blank" rel="noreferrer">
                {t('飞书缺陷')} <ExternalLink size={12} aria-hidden />
              </a>
              <button
                ref={closeRef}
                type="button"
                className="fbd-drawer-close"
                aria-label={t('关闭验收抽屉')}
                onClick={() => actions.closeBug()}
              >
                <X size={17} aria-hidden />
              </button>
            </div>
          </div>
          <h2 className="drawer-title" id="fbd-drawer-title">
            {bug.title}
          </h2>
          <div className="dh-chips">
            <Chip tone={chip.tone} dot>
              {chip.label}
            </Chip>
            {bug.reworkCount > 0 && <Chip tone="neutral">{t('返工 ×{count}', { count: bug.reworkCount })}</Chip>}
            {bug.selfCheck && (
              <Chip tone="outline">
                {tp('自检 {rounds} 轮{result}', bug.selfCheck.rounds, {
                  result: bug.selfCheck.passed ? t('通过') : t('进行中'),
                })}
              </Chip>
            )}
            {run && (
              <span className="caption" style={{ marginLeft: 4 }}>
                {t('来自 {date} 轮次', {
                  date: formatShortDate(run.startedAt, true, undefined, locale),
                })}
              </span>
            )}
            {!readOnly && (
              <span className="fbd-drawer-ignore">
                {t('忽略')}
                <span className="fbd-switch-only">
                  <Switch
                    label={
                      bug.ignored
                        ? t('取消忽略：{title}', { title: bug.title })
                        : t('忽略：{title}', { title: bug.title })
                    }
                    size="sm"
                    checked={bug.ignored}
                    disabled={group === 'accepted' || ignoredBusy}
                    onChange={(next) => {
                      void actions.setIgnore(bug.bugKey, next);
                    }}
                  />
                </span>
              </span>
            )}
          </div>
          <div id="fbd-drawer-summary" className="sr-only">
            {chip.label}
            {bug.reason ? `，${bug.reason}` : ''}。
            {requirement ? `${t('关联需求')} #${requirement.workItemId} ${requirement.title}。` : ''}
          </div>
        </div>

        <div className="drawer-body fbd-drawer-body">
          {readOnly && (
            <div className="fbd-warn-banner" role="status" data-testid="drawer-unbound-notice">
              <TriangleAlert size={14} aria-hidden />
              <span>
                {t('需求已解绑：历史时间线与日志仍可查看；验收、忽略、补充说明等操作需重新绑定需求后再进行。')}
              </span>
            </div>
          )}
          <section className="dsec">
            <h4>{t('交付物')}</h4>
            <dl className="kv-grid">
              <dt>{t('需求')}</dt>
              <dd>
                {requirement ? (
                  <>
                    #{requirement.workItemId} · {requirement.title}
                  </>
                ) : (
                  <Missing>{t('需求已解绑')}</Missing>
                )}
              </dd>
              <dt>{t('开发主分支')}</dt>
              <dd>
                {bug.developmentBranch || requirement?.developmentBranch ? (
                  <>
                    <CodeValue>{bug.developmentBranch ?? requirement?.developmentBranch}</CodeValue>{' '}
                    <span className="caption">{t('← MR/PR 目标')}</span>
                  </>
                ) : (
                  <Missing>{t('尚未确定')}</Missing>
                )}
              </dd>
              <dt>{t('worktree')}</dt>
              <dd>
                {bug.worktree ? (
                  <CodeValue>{bug.worktree}</CodeValue>
                ) : group === 'pending' ? (
                  <Missing>{t('尚未创建 · 点「立即诊治」后再建')}</Missing>
                ) : (
                  <Missing>{t('已清理或尚未创建')}</Missing>
                )}
              </dd>
              <dt>{t('分支')}</dt>
              <dd>
                {bug.branch ? (
                  <CodeValue>
                    <GitBranch size={11} aria-hidden /> {bug.branch}
                  </CodeValue>
                ) : (
                  <Missing>—</Missing>
                )}
              </dd>
              <dt>{t('commit')}</dt>
              <dd>{bug.commit ? <CodeValue>{bug.commit}</CodeValue> : <Missing>{t('还没有提交')}</Missing>}</dd>
              <dt>{t('MR')}</dt>
              <dd className="with-link">
                {bug.mr ? (
                  <>
                    <span>
                      {bug.mr.label ?? `${platformShort(bug.mr.platform, locale)} !${bug.mr.number ?? bug.mr.id}`}
                    </span>{' '}
                    {bug.mr.merged && <Chip tone="green">{t('已合并')}</Chip>}{' '}
                    {bug.mr.url && (
                      <a className="link" style={{ fontSize: 11.5 }} href={bug.mr.url} target="_blank" rel="noreferrer">
                        {t('打开')} <ExternalLink size={11} aria-hidden />
                      </a>
                    )}
                  </>
                ) : (
                  <Missing>{t('尚未创建 MR / PR')}</Missing>
                )}
              </dd>
              <dt>{t('验收分支')}</dt>
              <dd className="with-link">
                {bug.acceptanceBranch ? (
                  <>
                    <CodeValue>{bug.acceptanceBranch}</CodeValue>{' '}
                    <Chip tone="green" icon={<GitMerge size={11} aria-hidden />}>
                      {t('已合入')}
                    </Chip>{' '}
                    <Chip tone="neutral" icon={<LockKeyhole size={11} aria-hidden />}>
                      {t('仅本地')}
                    </Chip>
                  </>
                ) : (
                  <Missing>
                    {group === 'accepted'
                      ? t('已合入验收分支')
                      : group === 'fixing'
                        ? t('返工完成后重新合入')
                        : t('尚未合入验收分支')}
                  </Missing>
                )}
              </dd>
            </dl>
          </section>

          {bug.fixSummary && (
            <section className="dsec">
              <h4>
                {t('修复说明')} <span style={{ fontWeight: 400 }}>{t(' · 与 MR 描述同源')}</span>
              </h4>
              <FixSummary summary={bug.fixSummary} />
            </section>
          )}

          <section className="dsec">
            <h4 style={{ display: 'flex', alignItems: 'center' }}>
              {t('时间线')}
              <button
                type="button"
                className="link fbd-plain-btn"
                style={{ fontWeight: 400, marginLeft: 'auto', fontSize: 11.5 }}
                onClick={openLog}
              >
                {t('查看修复日志原文')}
              </button>
            </h4>
            <PhaseTimeline phases={bug.phases} onOpenLog={openLog} />
          </section>

          {group === 'acceptance' && !readOnly && (
            <AcceptForm
              key={bug.bugKey}
              onAccept={() => actions.acceptBug(bug.bugKey)}
              onReject={(feedback, files) => actions.requestRework(bug.bugKey, feedback, files)}
            />
          )}
          {group === 'unfixable' && !readOnly && (
            <SupplementForm
              key={bug.bugKey}
              initialNote={bug.supplementNote ?? ''}
              onRetry={(note, files) => actions.addSupplement(bug.bugKey, note, undefined, files)}
            />
          )}
          {group === 'fixing' && interrupted && (
            <section className="accept-box fbd-accept-box" aria-label={t('修复已中断')} data-testid="interrupted-panel">
              <div className="ab-head">
                <div>
                  <div className="ab-title">{t('修复已中断')}</div>
                  <p className="accept-hint">{bug.reason ?? bug.statusDetail ?? t('本次诊治未完成')}</p>
                </div>
                <Chip tone="orange" dot>
                  {t('中断')}
                </Chip>
              </div>
              {readOnly ? (
                <span className="caption">{t('需求已解绑，仅可查看历史记录；重新绑定后可继续修复。')}</span>
              ) : (
                <div className="accept-submit-row fbd-accept-submit-row">
                  <ActionButton
                    tone="primary"
                    size="sm"
                    icon={<RotateCcw size={13} aria-hidden />}
                    onClick={() => {
                      void actions.requestContinueFix(
                        bug.bugKey,
                        bug.supplementNote?.trim() || bug.acceptanceFeedback?.trim() || '继续完成被中断的修复',
                      );
                    }}
                    data-testid="continue-fix"
                  >
                    {t('继续修复')}
                  </ActionButton>
                  <span className="caption">{t('沿用原 worktree 与分支；已产生的提交保留。')}</span>
                </div>
              )}
            </section>
          )}
          {group === 'fixing' && !interrupted && (
            <ProgressPanel bug={bug} onAbort={() => actions.requestAbort(bug.bugKey)} readOnly={readOnly} />
          )}
          {group === 'accepted' && <AcceptedPanel bug={bug} readOnly={readOnly} />}
          {group === 'ignored' && <IgnoredPanel bug={bug} readOnly={readOnly} />}
          {group === 'pending' && !readOnly && (
            <section className="accept-box fbd-accept-box fbd-accept-box-muted" aria-label={t('待修复')}>
              <div className="ab-head">
                <div>
                  <div className="ab-title">{t('还没有开始修复')}</div>
                  <p className="accept-hint">
                    {t(
                      '这是需求级待修复池里的 bug：飞书状态「待处理」，没有 worktree、没有诊治日志。关闭抽屉后，点它所在行的「立即诊治」只修这一个 bug，不启动整轮。',
                    )}
                  </p>
                </div>
                <Chip tone="blue" dot>
                  {t('待修复')}
                </Chip>
              </div>
            </section>
          )}

          {bug.worktree && !readOnly && (
            <div className="danger-zone fbd-danger-zone">
              <span>
                {group === 'accepted'
                  ? t(
                      '清理会删除本地 worktree、本地分支与远端 fix/bug-{id} 分支，MR 记录保留；请确认 MR 已合并，操作不可撤销。',
                      {
                        id: bug.bugId,
                      },
                    )
                  : t('验收通过后可清理本地 worktree 与本地/远端 fix/bug-{id} 分支；清理前会再次确认。', {
                      id: bug.bugId,
                    })}
              </span>
              <ActionButton
                tone="clear"
                size="sm"
                disabled={!canCleanup}
                onClick={() => actions.requestCleanup(bug.bugKey)}
                data-testid="drawer-cleanup"
              >
                {t('清理 worktree…')}
              </ActionButton>
            </div>
          )}
          <div className="note-line" style={{ marginTop: 0 }}>
            {bug.status === 'not_completed' && <MessageSquare size={13} aria-hidden />}
            {bug.status === 'not_completed' && (
              <span>{t('无法修复的记录已写入 not-completed；补充说明后会用同一 worktree 重试。')}</span>
            )}
          </div>
          {bug.feishuState?.failed && group !== 'accepted' && (
            <div className="fbd-warn-banner" style={{ marginBottom: 0 }}>
              <TriangleAlert size={14} aria-hidden />
              <span>
                {t('上次飞书流转没有成功：{message}。本地日志不受影响。', {
                  message: bug.feishuState.message ?? t('状态名与空间工作流不匹配'),
                })}
              </span>
            </div>
          )}
          {run?.logDir && (
            <div className="note-line" style={{ marginTop: 0 }}>
              <span>
                {t('本轮日志：{path} · 验收结果写回这里；下轮诊治据此决定跳过或返工。', {
                  path: run.logDir,
                })}
              </span>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
