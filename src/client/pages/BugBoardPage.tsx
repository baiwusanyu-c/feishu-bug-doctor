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
import { activeRequirementId, activeRunKey } from '../state/appReducer';
import type { Bug, Snapshot } from '../types';
import {
  BUG_GROUPS,
  bugGroupOf,
  bugsForGroup,
  formatDuration,
  formatRunTitle,
  formatShortDate,
  formatSyncTime,
  groupCounts,
  platformShort,
  runSummaryTitle,
  runsForRequirement,
} from '../lib/format';

const GROUP_EMPTY: Record<string, { title: string; description: string }> = {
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
  const project = snapshot.projects.find(
    (p) => p.id === snapshot.requirements.find((r) => r.workItemId === requirement.workItemId)?.projectId,
  );
  const pendingStatus = project?.statusMapping.pending ?? '待处理';
  return (
    <GlassCard
      className="summary-card fbd-summary-card fbd-pending-summary"
      material="clear"
      data-testid="pending-summary"
    >
      <div className="sum-head">
        <div>
          <div className="sum-kicker">需求级实时池 · 不属于任何轮次</div>
          <div className="sum-title">{pool.length} 个 bug 还没有开始修复</div>
        </div>
        <Chip tone="brand" dot>
          来自飞书 · {pendingStatus}
        </Chip>
      </div>
      <div className="branch-row">
        <span>
          筛选：飞书 <b>{pendingStatus}</b> · 无 worktree · 无诊治日志
        </span>
        <span>点某行「立即诊治」只修这一个 bug，不启动整轮；夜间自动诊治照常。</span>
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
  const mergedCount = snapshot.bugs.filter(
    (bug) => bug.runKey === run.runKey && bug.branchMergedIntoAcceptance && bugGroupOf(bug) !== 'ignored',
  ).length;
  const triggerText = run.trigger === 'auto' ? '自动触发' : run.trigger === 'manual' ? '手动触发' : '返工触发';
  return (
    <GlassCard className="summary-card fbd-summary-card" material="clear" data-testid="run-summary">
      <div className="sum-head">
        <div>
          <div className="sum-kicker">
            本轮诊治 · {formatShortDate(run.startedAt, true)} · {triggerText}
          </div>
          <div className="sum-title">{runSummaryTitle(run)}</div>
        </div>
        <div className="sum-stats">
          <div className="sum-stat is-ok">
            <b>{run.counts.fixed}</b>
            <span>已修复</span>
          </div>
          <div className="sum-stat is-warn">
            <b>{run.counts.awaitingAcceptance}</b>
            <span>待验收</span>
          </div>
          <div className="sum-stat is-error">
            <b>{run.counts.notCompleted}</b>
            <span>无法修复</span>
          </div>
          <div className="sum-stat">
            <b>{run.counts.skipped}</b>
            <span>跳过</span>
          </div>
          <div className="sum-stat">
            <span>
              耗时 <span className="dur">{formatDuration(run.durationMs)}</span>
            </span>
          </div>
        </div>
      </div>
      <div className="branch-row">
        <span className="label">
          <GitMerge size={14} aria-hidden /> 验收分支
        </span>
        {run.acceptanceBranch ? (
          <>
            <span className="branch-code">{run.acceptanceBranch}</span>
            <Chip tone="neutral" icon={<LockKeyhole size={11} aria-hidden />}>
              仅本地
            </Chip>
            <span className="caption">
              {mergedCount} 个 bug 分支已合入 · MR 目标 {requirement.developmentBranch}
            </span>
          </>
        ) : (
          <span className="caption">{run.gateError ? '门禁失败，本轮未生成验收分支' : '本轮没有产出可验收的提交'}</span>
        )}
        <span className="right">
          <ActionButton
            tone="clear"
            size="sm"
            icon={<FolderOpen size={13} />}
            onClick={onOpenLog}
            data-testid="open-run-log"
          >
            日志目录
          </ActionButton>
        </span>
      </div>
    </GlassCard>
  );
}

export function BugBoardPage({ projectId }: { projectId: string }) {
  const { state, actions } = useApp();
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
    actions.openLog(project.id, run.logDir, `日志目录 · ${run.runKey}`);
  };

  const showUnfilteredEmpty = group !== 'pending' && !run && primaryBugs.length === 0 && extraUnfixable.length === 0;

  const emptyCopy = GROUP_EMPTY[group] ?? GROUP_EMPTY.acceptance!;

  return (
    <>
      <PageHeader
        context={project.title}
        title="缺陷工作台"
        meta={
          <>
            <span className="path">{project.path}</span>
            <span className="dotsep" />
            {project.trellisOk ? (
              <Chip tone="green" dot>
                Trellis {project.trellisVersion ?? '已集成'}
              </Chip>
            ) : (
              <Chip tone="red" dot>
                Trellis 未初始化
              </Chip>
            )}
            <Chip tone="neutral">{platformShort(project.platform)}</Chip>
            {requirement && <Chip tone="neutral">开发主分支 {requirement.developmentBranch}</Chip>}
          </>
        }
      />

      <ProjectTabs project={project} snapshot={snapshot} active="board" />

      {requirements.length === 0 || !requirement ? (
        <EmptyState
          icon={<GitBranch size={19} aria-hidden />}
          title="还没有关联需求"
          description="缺陷是按需求拉取的。先去「需求与调度」绑定一个飞书需求并选择开发主分支，待处理缺陷才会出现在工作台。"
          action={
            <ActionButton tone="primary" size="md" onClick={() => actions.openProjectTab(project.id, 'requirements')}>
              去添加需求
            </ActionButton>
          }
        />
      ) : (
        <>
          <div className="pickbar fbd-pickbar">
            <div className="fbd-status-select fbd-pick-select fbd-pick-select--wide" data-testid="requirement-picker">
              <GlassSelect
                label="切换需求"
                value={requirement.id}
                options={requirements.map((item) => ({
                  value: item.id,
                  label: (
                    <PickOptionLabel prefix="需求">
                      #{item.workItemId} · {item.title}
                    </PickOptionLabel>
                  ),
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
                  label="切换诊治轮次"
                  value={run?.runKey ?? ''}
                  options={allRuns.map((item) => ({
                    value: item.runKey,
                    label: <PickOptionLabel prefix="轮次">{formatRunTitle(item)}</PickOptionLabel>,
                  }))}
                  onValueChange={(value) => actions.selectRun(requirement.id, value || null)}
                  className="!w-full"
                />
              </div>
            )}

            {group === 'pending' ? (
              <div className="fbd-refresh-btn" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="caption">最近同步 {formatSyncTime(snapshot.pendingSyncedAt[requirement.id])}</span>
                <ActionButton
                  tone="clear"
                  size="sm"
                  icon={<RefreshCw size={13} className={refreshing ? 'animate-spin' : undefined} />}
                  loading={refreshing}
                  onClick={() => actions.refreshPending(requirement.id, true)}
                  data-testid="refresh-pending"
                >
                  刷新待处理
                </ActionButton>
              </div>
            ) : run ? (
              <span className="fbd-pick-caption">
                共拉取 {run.pulledCount ?? run.counts.totalFetched} 个待处理缺陷 · 跳过{' '}
                {run.skippedCount ?? run.counts.skipped}
              </span>
            ) : (
              <span className="fbd-pick-caption">还没有诊治记录</span>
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
                      门禁未通过 · {run.gateError.title}（{run.gateError.code}）
                    </strong>
                    <span>{run.gateError.message}</span>{' '}
                    <button type="button" className="link fbd-plain-btn" onClick={openRunLog}>
                      查看本轮日志 →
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
                  <div className="sum-kicker">需求级实时池 · 不属于任何轮次</div>
                  <div className="sum-title">
                    {counts.pending > 0 ? `${counts.pending} 个 bug 还没有开始修复` : '还没有诊治记录'}
                  </div>
                </div>
                <Chip tone="brand" dot>
                  来自飞书 · {project.statusMapping.pending}
                </Chip>
              </div>
              <div className="branch-row">
                <span>还可以对「待修复」里的单个 bug 点「立即诊治」，只修这一个，不会启动整轮。</span>
                <span className="right">
                  {counts.pending > 0 && (
                    <ActionButton
                      tone="clear"
                      size="sm"
                      onClick={() => actions.setGroup('pending')}
                      data-testid="open-pending-from-summary"
                    >
                      查看待修复
                    </ActionButton>
                  )}
                </span>
              </div>
            </GlassCard>
          )}

          <div className="group-tabs fbd-group-tabs" role="tablist" aria-label="缺陷分组">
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
                  {item.label} <span className="cnt">{counts[item.key]}</span>
                </button>
              );
            })}
            <div className="fbd-search-row">
              <div className="fbd-search fbd-search-wide">
                <AppInput
                  size="sm"
                  aria-label="搜索标题或 bug id"
                  placeholder="搜索标题或 bug id"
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
                <strong>待修复池刷新失败</strong>
                <span>{pendingState.error ?? '请稍后重试。'}</span>{' '}
                <button
                  type="button"
                  className="link fbd-plain-btn"
                  onClick={() => void actions.refreshPending(requirement.id, true)}
                >
                  再试一次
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
              title={emptyCopy.title}
              description={
                group === 'pending' && pendingLoading
                  ? '正在从飞书拉取待处理缺陷…'
                  : group === 'acceptance' && counts.pending > 0
                    ? `待验收组暂时没有 bug；待修复池里还有 ${counts.pending} 个。`
                    : emptyCopy.description
              }
              action={
                group === 'acceptance' && counts.pending > 0 ? (
                  <ActionButton
                    tone="primary"
                    size="sm"
                    onClick={() => actions.setGroup('pending')}
                    data-testid="go-pending-empty"
                  >
                    去待修复（{counts.pending}）
                  </ActionButton>
                ) : showUnfilteredEmpty && allRuns.length === 0 ? (
                  <ActionButton
                    tone="clear"
                    size="sm"
                    onClick={() => actions.openProjectTab(project.id, 'requirements')}
                  >
                    去配置调度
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
                无法修复 <span className="cnt">{extraUnfixable.length}</span>
                <span className="hint">写清原因，可补充说明后重试</span>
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
                「立即诊治」只在待修复行出现：它是一次 bug 级手动诊治，只跑这一个 bug
                的完整流水线；不等同于整轮开跑。已进入队列 / 修复中 / 已完成 / 忽略 / 跳过的 bug 不在这个池里。
              </span>
            </div>
          ) : run ? (
            <div className="note-line">
              <FolderOpen size={14} aria-hidden />
              <span>
                本轮日志：<code>{run.logDir}</code> · 验收结果写回这里；下轮诊治据此决定跳过或返工。
              </span>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
