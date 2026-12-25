import { FolderOpen, GitBranch, GitMerge, Info, LockKeyhole, RefreshCw, Search, TriangleAlert } from 'lucide-react';
import { ActionButton } from '../components/ActionButton';
import { BugRow } from '../components/BugRow';
import { Chip } from '../components/Chip';
import { EmptyState, SkeletonRows } from '../components/EmptyState';
import { GlassCard } from '../components/liquid-glass/glass-card';
import { GlassSelect } from '../components/liquid-glass/glass-select';
import { AppInput } from '../components/AppInput';
import { PageHeader } from '../components/PageHeader';
import { ProjectTabs } from '../components/ProjectTabs';
import { PickOptionLabel } from '../components/PickOptionLabel';
import { useApp } from '../state/AppContext';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/messages';
import { activeRequirementId, activeRunKey } from '../state/appReducer';
import type { Bug, BugGroupKey, Snapshot } from '../types';
import {
  BUG_GROUPS,
  bugGroupLabel,
  bugGroupOf,
  bugsForGroup,
  formatDuration,
  formatRunTrigger,
  formatRunTitle,
  formatShortDate,
  formatSyncTime,
  groupCounts,
  platformShort,
  runSummaryTitle,
  runsForRequirement,
} from '../lib/format';

const GROUP_EMPTY: Record<BugGroupKey, { title: MessageKey; description: MessageKey }> = {
  fixing: {
    title: '现在没有正在修复的 bug',
    description: '手动诊治或夜间触发开始后，worktree、修复会话和自检进度会实时出现在这里。',
  },
  acceptance: {
    title: '没有等待验收的 bug',
    description: '一轮诊治完成后，已修复并合入本地验收分支的 bug 会落在这里，等你逐个给结论。',
  },
  accepted: {
    title: '还没有已通过的 bug',
    description: '在验收抽屉里选「验收通过」并提交后，bug 会出现在这里。',
  },
  unfixable: {
    title: '没有无法修复的 bug',
    description: '无法复现、无法验证或自检超限的 bug 会带着原因停在这里，可补充说明后重试。',
  },
  ignored: {
    title: '没有被忽略或跳过的 bug',
    description: '被手动忽略，或被自动跳过矩阵拦下的 bug 会留在这一组，不与修复队列混在一起。',
  },
  pending: {
    title: '待修复池是空的',
    description:
      '飞书里「待处理」且尚未开始过任何修复的 bug 会出现在这里；点「刷新待处理」重新从飞书拉一次，不会创建 run。',
  },
};

function PendingSummaryCard({
  pool,
  requirement,
  snapshot,
}: {
  pool: Bug[];
  requirement: { workItemId: string; title: string };
  snapshot: Snapshot;
}) {
  const { t, tp } = useI18n();
  const project = snapshot.projects.find(
    (p) => p.id === snapshot.requirements.find((r) => r.workItemId === requirement.workItemId)?.projectId,
  );
  const pendingStatus = project?.statusMapping.pending ?? t('待处理');
  return (
    <GlassCard
      className="summary-card fbd-summary-card fbd-pending-summary"
      material="clear"
      data-testid="pending-summary"
    >
      <div className="sum-head">
        <div>
          <div className="sum-kicker">{t('需求级实时池 · 不属于任何轮次')}</div>
          <div className="sum-title">{tp('{count} 个 bug 还没有开始修复', pool.length)}</div>
        </div>
        <Chip tone="brand" dot>
          {t('来自飞书 · {status}', { status: pendingStatus })}
        </Chip>
      </div>
      <div className="branch-row">
        <span>{t('筛选：飞书 {status} · 无 worktree · 无诊治日志', { status: pendingStatus })}</span>
        <span>{t('点某行「立即诊治」只修这一个 bug，不启动整轮；夜间自动诊治照常。')}</span>
      </div>
    </GlassCard>
  );
}

function RunSummaryCard({
  run,
  requirement,
  snapshot,
  onOpenLog,
}: {
  run: Snapshot['runs'][number];
  requirement: { workItemId: string; title: string; developmentBranch: string };
  snapshot: Snapshot;
  onOpenLog: () => void;
}) {
  const { t, tp, locale } = useI18n();
  const mergedCount = snapshot.bugs.filter(
    (bug) => bug.runKey === run.runKey && bug.branchMergedIntoAcceptance && bugGroupOf(bug) !== 'ignored',
  ).length;
  const triggerText = formatRunTrigger(run.trigger, locale);
  return (
    <GlassCard className="summary-card fbd-summary-card" material="clear" data-testid="run-summary">
      <div className="sum-head">
        <div>
          <div className="sum-kicker">
            {t('本轮诊治 · {date} · {trigger}', {
              date: formatShortDate(run.startedAt, true, undefined, locale),
              trigger: triggerText,
            })}
          </div>
          <div className="sum-title">{runSummaryTitle(run, locale)}</div>
        </div>
        <div className="sum-stats">
          <div className="sum-stat is-ok">
            <b>{run.counts.fixed}</b>
            <span>{t('已修复')}</span>
          </div>
          <div className="sum-stat is-warn">
            <b>{run.counts.awaitingAcceptance}</b>
            <span>{t('待验收')}</span>
          </div>
          <div className="sum-stat is-error">
            <b>{run.counts.notCompleted}</b>
            <span>{t('无法修复')}</span>
          </div>
          <div className="sum-stat">
            <b>{run.counts.skipped}</b>
            <span>{t('跳过')}</span>
          </div>
          <div className="sum-stat">
            <span>
              {t('耗时')} <span className="dur">{formatDuration(run.durationMs)}</span>
            </span>
          </div>
        </div>
      </div>
      <div className="branch-row">
        <span className="label">
          <GitMerge size={14} aria-hidden /> {t('验收分支')}
        </span>
        {run.acceptanceBranch ? (
          <>
            <span className="branch-code">{run.acceptanceBranch}</span>
            <Chip tone="neutral" icon={<LockKeyhole size={11} aria-hidden />}>
              {t('仅本地')}
            </Chip>
            <span className="caption">
              {tp('{count} 个 bug 分支已合入 · MR 目标 {branch}', mergedCount, {
                branch: requirement.developmentBranch,
              })}
            </span>
          </>
        ) : (
          <span className="caption">
            {run.gateError ? t('门禁失败，本轮未生成验收分支') : t('本轮没有产出可验收的提交')}
          </span>
        )}
        <span className="right">
          <ActionButton
            tone="clear"
            size="sm"
            icon={<FolderOpen size={13} />}
            onClick={onOpenLog}
            data-testid="open-run-log"
          >
            {t('日志目录')}
          </ActionButton>
        </span>
      </div>
    </GlassCard>
  );
}

export function BugBoardPage({ projectId }: { projectId: string }) {
  const { state, actions } = useApp();
  const { t, tp, locale } = useI18n();
  const snapshot = state.snapshot;
  if (!snapshot) return null;
  const project = snapshot.projects.find((p) => p.id === projectId);
  if (!project) return null;
  const requirements = snapshot.requirements.filter((r) => r.projectId === project.id);
  const reqId = activeRequirementId(state, project.id);
  const requirement = requirements.find((r) => r.id === reqId) ?? null;
  const allRuns = runsForRequirement(snapshot, reqId);
  const runKey = activeRunKey(state, reqId);
  const run = allRuns.find((r) => r.runKey === runKey) ?? null;
  const group = state.group;
  const counts = groupCounts(snapshot, reqId, runKey);
  const pendingPool = reqId ? (snapshot.pendingPool[reqId] ?? []) : [];

  const primaryBugs = bugsForGroup(snapshot, reqId, runKey, group, state.search);
  const extraUnfixable = group === 'acceptance' ? bugsForGroup(snapshot, reqId, runKey, 'unfixable', state.search) : [];
  const pendingState = reqId ? state.pendingRefresh[reqId] : undefined;
  const pendingLoading = pendingState?.status === 'loading';
  const refreshing = pendingLoading;

  const openRunLog = (): void => {
    if (!run) return;
    actions.openLog(project.id, run.logDir, `${t('日志目录')} · ${run.runKey}`);
  };

  const showUnfilteredEmpty = group !== 'pending' && !run && primaryBugs.length === 0 && extraUnfixable.length === 0;

  const emptyCopy = GROUP_EMPTY[group] ?? GROUP_EMPTY.acceptance!;

  return (
    <>
      <PageHeader
        context={project.title}
        title={t('缺陷工作台')}
        meta={
          <>
            <span className="path">{project.path}</span>
            <span className="dotsep" />
            {project.trellisOk ? (
              <Chip tone="green" dot>
                Trellis {project.trellisVersion ?? t('已集成')}
              </Chip>
            ) : (
              <Chip tone="red" dot>
                {t('Trellis 未初始化')}
              </Chip>
            )}
            <Chip tone="neutral">{platformShort(project.platform, locale)}</Chip>
            {requirement && (
              <Chip tone="neutral">
                {t('开发主分支')} {requirement.developmentBranch}
              </Chip>
            )}
          </>
        }
      />

      <ProjectTabs project={project} snapshot={snapshot} active="board" />

      {requirements.length === 0 || !requirement ? (
        <EmptyState
          icon={<GitBranch size={19} aria-hidden />}
          title={t('还没有关联需求')}
          description={t(
            '缺陷是按需求拉取的。先去「需求与调度」绑定一个飞书需求并选择开发主分支，待处理缺陷才会出现在工作台。',
          )}
          action={
            <ActionButton tone="primary" size="md" onClick={() => actions.openProjectTab(project.id, 'requirements')}>
              {t('去添加需求')}
            </ActionButton>
          }
        />
      ) : (
        <>
          <div className="pickbar fbd-pickbar">
            <div className="fbd-status-select fbd-pick-select fbd-pick-select--wide" data-testid="requirement-picker">
              <GlassSelect
                label={t('切换需求')}
                value={requirement.id}
                options={requirements.map((item) => ({
                  value: item.id,
                  label: PickOptionLabel(t('需求'), `#${item.workItemId} · ${item.title}`),
                }))}
                onValueChange={(value) => {
                  if (value) actions.selectRequirement(value);
                }}
                className="!w-full"
              />
            </div>

            {group !== 'pending' && allRuns.length > 0 && (
              <div className="fbd-status-select fbd-pick-select" data-testid="run-picker">
                <GlassSelect
                  label={t('切换诊治轮次')}
                  value={run?.runKey ?? ''}
                  options={allRuns.map((item) => ({
                    value: item.runKey,
                    label: PickOptionLabel(t('轮次'), formatRunTitle(item, locale)),
                  }))}
                  onValueChange={(value) => actions.selectRun(requirement.id, value || null)}
                  className="!w-full"
                />
              </div>
            )}

            {group === 'pending' ? (
              <div className="fbd-refresh-btn" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="caption">
                  {t('最近同步 {time}', {
                    time: formatSyncTime(snapshot.pendingSyncedAt[requirement.id], locale),
                  })}
                </span>
                <ActionButton
                  tone="clear"
                  size="sm"
                  icon={<RefreshCw size={13} className={refreshing ? 'animate-spin' : undefined} />}
                  loading={refreshing}
                  onClick={() => actions.refreshPending(requirement.id, true)}
                  data-testid="refresh-pending"
                >
                  {t('刷新待处理')}
                </ActionButton>
              </div>
            ) : run ? (
              <span className="fbd-pick-caption">
                {tp('共拉取 {count} 个待处理缺陷 · 跳过 {skipped}', run.pulledCount ?? run.counts.totalFetched, {
                  skipped: run.skippedCount ?? run.counts.skipped,
                })}
              </span>
            ) : (
              <span className="fbd-pick-caption">{t('还没有诊治记录')}</span>
            )}
          </div>

          {group === 'pending' ? (
            <PendingSummaryCard pool={pendingPool} requirement={requirement} snapshot={snapshot} />
          ) : run ? (
            <>
              {run.gateError && (
                <div className="fbd-error-banner" role="alert" data-testid="gate-error-banner">
                  <TriangleAlert size={16} aria-hidden />
                  <div className="fbd-banner-text">
                    <strong>
                      {t('门禁未通过 · {title}（{code}）', {
                        title: run.gateError.title,
                        code: run.gateError.code,
                      })}
                    </strong>
                    <span>{run.gateError.message}</span>{' '}
                    <button type="button" className="link fbd-plain-btn" onClick={openRunLog}>
                      {t('查看本轮日志 →')}
                    </button>
                  </div>
                </div>
              )}
              <RunSummaryCard run={run} requirement={requirement} snapshot={snapshot} onOpenLog={openRunLog} />
            </>
          ) : (
            <GlassCard className="summary-card fbd-summary-card" material="clear">
              <div className="sum-head">
                <div>
                  <div className="sum-kicker">{t('需求级实时池 · 不属于任何轮次')}</div>
                  <div className="sum-title">
                    {counts.pending > 0 ? tp('{count} 个 bug 还没有开始修复', counts.pending) : t('还没有诊治记录')}
                  </div>
                </div>
                <Chip tone="brand" dot>
                  {t('来自飞书 · {status}', { status: project.statusMapping.pending })}
                </Chip>
              </div>
              <div className="branch-row">
                <span>{t('还可以对「待修复」里的单个 bug 点「立即诊治」，只修这一个，不会启动整轮。')}</span>
                <span className="right">
                  {counts.pending > 0 && (
                    <ActionButton
                      tone="clear"
                      size="sm"
                      onClick={() => actions.setGroup('pending')}
                      data-testid="open-pending-from-summary"
                    >
                      {t('查看待修复')}
                    </ActionButton>
                  )}
                </span>
              </div>
            </GlassCard>
          )}

          <div className="group-tabs fbd-group-tabs" role="tablist" aria-label={t('缺陷分组')}>
            {BUG_GROUPS.map((item) => {
              const selected = group === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`gtab${selected ? ' is-active' : ''}${item.warn ? ' is-warn' : ''}`}
                  onClick={() => actions.setGroup(item.key)}
                  data-testid={`group-tab-${item.key}`}
                  data-count={counts[item.key]}
                >
                  {bugGroupLabel(item.key, locale)} <span className="cnt">{counts[item.key]}</span>
                </button>
              );
            })}
            <div className="fbd-search-row">
              <div className="fbd-search fbd-search-wide">
                <AppInput
                  size="sm"
                  aria-label={t('搜索标题或 bug id')}
                  placeholder={t('搜索标题或 bug id')}
                  start={<Search size={14} aria-hidden />}
                  clearable={false}
                  value={state.search}
                  onValueChange={(value) => actions.setSearch(value)}
                  className="!w-full"
                />
              </div>
            </div>
          </div>

          {pendingState?.status === 'error' && group === 'pending' && (
            <div className="fbd-error-banner" role="alert">
              <TriangleAlert size={15} aria-hidden />
              <div className="fbd-banner-text">
                <strong>{t('待修复池刷新失败')}</strong>
                <span>{pendingState.error ?? t('请稍后重试。')}</span>{' '}
                <button
                  type="button"
                  className="link fbd-plain-btn"
                  onClick={() => void actions.refreshPending(requirement.id, true)}
                >
                  {t('再试一次')}
                </button>
              </div>
            </div>
          )}

          {group === 'pending' && pendingLoading && primaryBugs.length === 0 ? (
            <SkeletonRows count={3} />
          ) : primaryBugs.length === 0 && extraUnfixable.length === 0 ? (
            <EmptyState
              className="fbd-board-empty"
              icon={<GitBranch size={19} aria-hidden />}
              title={t(emptyCopy.title)}
              description={
                group === 'pending' && pendingLoading
                  ? t('正在从飞书拉取待处理缺陷…')
                  : group === 'acceptance' && counts.pending > 0
                    ? t('待验收组暂时没有 bug；待修复池里还有 {count} 个。', {
                        count: counts.pending,
                      })
                    : t(emptyCopy.description)
              }
              action={
                group === 'acceptance' && counts.pending > 0 ? (
                  <ActionButton
                    tone="primary"
                    size="sm"
                    onClick={() => actions.setGroup('pending')}
                    data-testid="go-pending-empty"
                  >
                    {t('去待修复（{count}）', { count: counts.pending })}
                  </ActionButton>
                ) : showUnfilteredEmpty && allRuns.length === 0 ? (
                  <ActionButton
                    tone="clear"
                    size="sm"
                    onClick={() => actions.openProjectTab(project.id, 'requirements')}
                  >
                    {t('去配置调度')}
                  </ActionButton>
                ) : null
              }
            />
          ) : (
            <div className="bug-list">
              {primaryBugs.map((bug) => (
                <BugRow key={bug.bugKey} bug={bug} group={group} />
              ))}
            </div>
          )}

          {group === 'acceptance' && extraUnfixable.length > 0 && (
            <>
              <div className="zone-title fbd-zone-title">
                <TriangleAlert size={14} aria-hidden style={{ color: 'var(--dsw-alias-state-warn-primary)' }} />
                {t('无法修复')} <span className="cnt">{extraUnfixable.length}</span>
                <span className="hint">{t('写清原因，可补充说明后重试')}</span>
              </div>
              <div className="bug-list">
                {extraUnfixable.map((bug) => (
                  <BugRow key={bug.bugKey} bug={bug} group="unfixable" />
                ))}
              </div>
            </>
          )}

          {group === 'pending' ? (
            <div className="note-line">
              <Info size={14} aria-hidden />
              <span>
                {t(
                  '「立即诊治」只在待修复行出现：它是一次 bug 级手动诊治，只跑这一个 bug 的完整流水线；不等同于整轮开跑。已进入队列 / 修复中 / 已完成 / 忽略 / 跳过的 bug 不在这个池里。',
                )}
              </span>
            </div>
          ) : run ? (
            <div className="note-line">
              <FolderOpen size={14} aria-hidden />
              <span>
                {t('本轮日志：{path} · 验收结果写回这里；下轮诊治据此决定跳过或返工。', {
                  path: run.logDir,
                })}
              </span>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
