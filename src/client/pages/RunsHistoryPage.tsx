import { useMemo, useReducer } from 'react';
import { Clock, Search, TriangleAlert } from 'lucide-react';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/EmptyState';
import { AppInput } from '../components/AppInput';
import { GlassSelect } from '../components/liquid-glass/glass-select';
import { PageHeader } from '../components/PageHeader';
import { ProjectTabs } from '../components/ProjectTabs';
import { PickOptionLabel } from '../components/PickOptionLabel';
import { useApp } from '../state/AppContext';
import { useI18n, type UiLocale } from '../i18n';
import type { RunSummary, RunTrigger } from '../types';
import { formatRunTrigger, formatShortDate, platformShort, projectRuns, runResult } from '../lib/format';

interface RunFilters {
  trigger: 'all' | RunTrigger;
  reqId: 'all' | string;
  query: string;
}

type RunFilterAction =
  | { type: 'trigger'; value: RunFilters['trigger'] }
  | { type: 'req'; value: RunFilters['reqId'] }
  | { type: 'query'; value: string };

function runFiltersReducer(state: RunFilters, action: RunFilterAction): RunFilters {
  switch (action.type) {
    case 'trigger':
      return { ...state, trigger: action.value };
    case 'req':
      return { ...state, reqId: action.value };
    case 'query':
      return { ...state, query: action.value };
    default:
      return state;
  }
}

function matchesRun(
  run: RunSummary,
  requirementTitle: string,
  requirementWorkItemId: string,
  query: string,
  locale: UiLocale,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    run.requirementTitle ?? requirementTitle,
    requirementWorkItemId,
    run.runKey,
    formatShortDate(run.startedAt, true, undefined, locale),
    formatRunTrigger(run.trigger, locale),
    runResult(run, locale).label,
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(needle);
}

export function RunsHistoryPage({ projectId }: { projectId: string }) {
  const { state, actions } = useApp();
  const { t, locale } = useI18n();
  const snapshot = state.snapshot;
  const [filters, dispatch] = useReducer(runFiltersReducer, { trigger: 'all', reqId: 'all', query: '' });
  const allRuns = snapshot ? projectRuns(snapshot, projectId) : [];
  const latestRunKey = allRuns[0]?.runKey;
  const requirements = useMemo(
    () => (snapshot ? snapshot.requirements.filter((r) => r.projectId === projectId) : []),
    [snapshot, projectId],
  );
  if (!snapshot) return null;
  const project = snapshot.projects.find((p) => p.id === projectId);
  if (!project) return null;

  const reqById = new Map(requirements.map((r) => [r.id, r]));
  const filtered = allRuns.filter((run) => {
    if (filters.trigger !== 'all' && run.trigger !== filters.trigger) return false;
    if (filters.reqId !== 'all' && run.requirementId !== filters.reqId) return false;
    const req = reqById.get(run.requirementId);
    return matchesRun(
      run,
      run.requirementTitle ?? '',
      req?.workItemId ?? run.requirementId.replace('req-', ''),
      filters.query,
      locale,
    );
  });
  const gateErrors = filtered.filter((run) => run.gateError);
  const hasFilters = filters.trigger !== 'all' || filters.reqId !== 'all' || filters.query.trim() !== '';

  return (
    <>
      <PageHeader
        context={project.title}
        title={t('运行历史')}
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
            <Chip tone="neutral">{t('默认分支 {branch}', { branch: project.defaultBranch })}</Chip>
          </>
        }
      />

      <ProjectTabs project={project} snapshot={snapshot} active="runs" />

      <div className="runs-toolbar fbd-runs-toolbar">
        <div
          className={`fbd-status-select fbd-pick-select${filters.trigger !== 'all' ? ' is-active' : ''}`}
          data-testid="trigger-filter"
        >
          <GlassSelect
            label={t('按触发方式筛选运行历史')}
            value={filters.trigger}
            options={[
              { value: 'all', label: PickOptionLabel(t('触发'), t('全部')) },
              { value: 'auto', label: PickOptionLabel(t('触发'), t('自动')) },
              { value: 'manual', label: PickOptionLabel(t('触发'), t('手动')) },
              { value: 'rework', label: PickOptionLabel(t('触发'), t('返工')) },
            ]}
            onValueChange={(value) => {
              if (value) dispatch({ type: 'trigger', value: value as RunFilters['trigger'] });
            }}
            className="!w-full"
          />
        </div>
        <div
          className={`fbd-status-select fbd-pick-select fbd-pick-select--wide${filters.reqId !== 'all' ? ' is-active' : ''}`}
          data-testid="requirement-filter"
        >
          <GlassSelect
            label={t('按需求筛选运行历史')}
            value={filters.reqId}
            options={[
              { value: 'all', label: PickOptionLabel(t('需求'), t('全部')) },
              ...requirements.map((req) => ({
                value: req.id,
                label: PickOptionLabel(t('需求'), `#${req.workItemId} · ${req.title}`),
              })),
              ...allRuns
                .filter((run) => !requirements.some((req) => req.id === run.requirementId))
                .filter((run, index, list) => list.findIndex((r) => r.requirementId === run.requirementId) === index)
                .map((run) => ({
                  value: run.requirementId,
                  label: PickOptionLabel(t('需求'), `${run.requirementTitle ?? run.requirementId} · ${t('已解绑')}`),
                })),
            ]}
            onValueChange={(value) => {
              if (value) dispatch({ type: 'req', value });
            }}
            className="!w-full"
          />
        </div>
        <div className="fbd-search fbd-search-wide">
          <AppInput
            size="sm"
            aria-label={t('搜索需求或日期')}
            placeholder={t('搜索需求或日期')}
            start={<Search size={14} aria-hidden />}
            clearable={false}
            value={filters.query}
            onValueChange={(value) => dispatch({ type: 'query', value })}
            className="!w-full"
          />
        </div>
      </div>

      {allRuns.length === 0 ? (
        <EmptyState
          icon={<Clock size={19} aria-hidden />}
          title={t('还没有运行历史')}
          description={t(
            '配一条触发规则后，夜间自动诊治每次都会在这里留下一条记录；也可以在待修复池里对单个 bug 点「立即诊治」，手动轮次同样会记录在这里。',
          )}
          action={
            <button
              type="button"
              className="link fbd-plain-btn"
              onClick={() => actions.openProjectTab(project.id, 'requirements')}
            >
              {t('去配置调度 →')}
            </button>
          }
        />
      ) : (
        <>
          <section className="card runs-card fbd-runs-card" aria-label={t('运行历史列表')}>
            <table className="runs-table fbd-runs-table">
              <thead>
                <tr>
                  <th scope="col">{t('时间')}</th>
                  <th scope="col">{t('触发')}</th>
                  <th scope="col">{t('需求')}</th>
                  <th scope="col">{t('修复')}</th>
                  <th scope="col">{t('无法修复')}</th>
                  <th scope="col">{t('跳过')}</th>
                  <th scope="col">{t('结果')}</th>
                  <th scope="col">
                    <span className="sr-only">{t('操作')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((run) => {
                  const result = runResult(run, locale);
                  const req = reqById.get(run.requirementId);
                  const workItemId = req?.workItemId ?? run.requirementId.replace('req-', '');
                  const requirementTitle = req?.title ?? run.requirementTitle ?? '';
                  const isLatest = run.runKey === latestRunKey;
                  return (
                    <tr key={run.runKey} data-testid={`run-row-${run.runKey}`} data-run-key={run.runKey}>
                      <td className="t-time">{formatShortDate(run.startedAt, true, undefined, locale)}</td>
                      <td>
                        <Chip tone={run.trigger === 'auto' ? 'neutral' : run.trigger === 'manual' ? 'brand' : 'blue'}>
                          {formatRunTrigger(run.trigger, locale)}
                        </Chip>
                      </td>
                      <td className="t-req">
                        <span className="fbd-req-num">#{workItemId}</span> · {requirementTitle}
                        {!req && (
                          <>
                            {' '}
                            <Chip tone="neutral">{t('已解绑')}</Chip>
                          </>
                        )}
                      </td>
                      <td className="t-nums num-ok">{run.counts.fixed}</td>
                      <td className="t-nums num-bad">{run.counts.notCompleted}</td>
                      <td className="t-nums">{run.counts.skipped}</td>
                      <td>
                        <Chip tone={result.tone} dot={result.tone !== 'neutral'}>
                          {result.label}
                        </Chip>
                      </td>
                      <td className="t-link">
                        <button
                          type="button"
                          className="link fbd-plain-btn"
                          onClick={() => actions.openRun(run)}
                          data-testid={`open-run-${run.runKey}`}
                        >
                          {isLatest ? t('进入工作台 →') : t('查看 →')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <EmptyState
                className="fbd-runs-empty"
                icon={<Search size={18} aria-hidden />}
                title={t('没有符合筛选条件的记录')}
                description={t('换一个触发方式、需求或搜索词试试。')}
                action={
                  hasFilters ? (
                    <button
                      type="button"
                      className="link fbd-plain-btn"
                      onClick={() => {
                        dispatch({ type: 'trigger', value: 'all' });
                        dispatch({ type: 'req', value: 'all' });
                        dispatch({ type: 'query', value: '' });
                      }}
                    >
                      {t('清空筛选')}
                    </button>
                  ) : null
                }
              />
            )}
          </section>

          {gateErrors.map((run) => (
            <div
              className="run-error fbd-run-error"
              role="alert"
              key={run.runKey}
              data-testid={`gate-error-${run.runKey}`}
            >
              <TriangleAlert size={16} aria-hidden />
              <div>
                <div className="he-title">
                  {formatShortDate(run.startedAt, true, undefined, locale)} ·{' '}
                  {t('门禁未通过 · {title}', { title: run.gateError?.title ?? '' })}
                </div>
                <div className="he-text">
                  {run.gateError?.message}
                  <br />
                  <button
                    type="button"
                    className="link fbd-plain-btn"
                    onClick={() =>
                      actions.openLog(
                        project.id,
                        run.gateError?.logPath ?? run.logDir,
                        t('本轮日志 · {runKey}', { runKey: run.runKey }),
                      )
                    }
                  >
                    {t('查看本轮日志 →')}
                  </button>
                </div>
              </div>
            </div>
          ))}

          <div className="note-line">
            <Clock size={14} aria-hidden />
            <span>{t('每轮一条记录；调度为插件内置（非模型回合）。错过触发时间只补最近一次，不会重复补跑历史。')}</span>
          </div>
        </>
      )}
    </>
  );
}
