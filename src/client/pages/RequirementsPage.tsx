import { useReducer } from 'react';
import {
  ArrowRight,
  ChevronDown,
  Clock,
  CloudUpload,
  ExternalLink,
  GitBranch,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { ActionButton, TextButton } from '../components/ActionButton';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/EmptyState';
import { AppInput } from '../components/AppInput';
import { GlassSelect } from '../components/liquid-glass/glass-select';
import { Switch } from '../components/liquid-glass/controls/Switch';
import { PageHeader } from '../components/PageHeader';
import { ProjectTabs } from '../components/ProjectTabs';
import { RowMenu } from '../components/RowMenu';
import { useApp } from '../state/AppContext';
import { useI18n } from '../i18n';
import type { Project, Requirement, Snapshot, StatusMapping, Trigger } from '../types';
import {
  describeTrigger,
  formatShortDate,
  formatTriggerNext,
  latestRunForRequirement,
  platformShort,
  runSummaryTitle,
} from '../lib/format';

interface AddReqForm {
  value: string;
  submitting: boolean;
  error: string | null;
}

type AddReqAction =
  | { type: 'change'; value: string }
  | { type: 'submit' }
  | { type: 'error'; message: string }
  | { type: 'done' }
  | { type: 'clear-error' };

function addReqReducer(state: AddReqForm, action: AddReqAction): AddReqForm {
  switch (action.type) {
    case 'change':
      return { ...state, value: action.value, error: null };
    case 'submit':
      return { ...state, submitting: true, error: null };
    case 'error':
      return { ...state, submitting: false, error: action.message };
    case 'done':
      return { value: '', submitting: false, error: null };
    case 'clear-error':
      return { ...state, error: null };
    default:
      return state;
  }
}

const STATUS_OPTIONS_BASE = ['待处理', '处理中', '待验证', '已完成', '已关闭', '已拒绝'];

function statusOptions(current: string): string[] {
  return STATUS_OPTIONS_BASE.includes(current) ? STATUS_OPTIONS_BASE : [current, ...STATUS_OPTIONS_BASE];
}

function TriggerRow({ trigger, project, busy }: { trigger: Trigger; project: Project; busy: boolean }) {
  const { actions } = useApp();
  const { t, locale } = useI18n();
  const info = describeTrigger(trigger, locale);
  const switchLabel = trigger.enabled
    ? t('暂停触发规则：{title}', { title: info.title })
    : t('启用触发规则：{title}', { title: info.title });
  return (
    <div className="trigger-row fbd-trigger-row" data-testid={`trigger-row-${trigger.id}`}>
      <span className="tr-icon">
        <Clock size={15} aria-hidden />
      </span>
      <div className="tr-main">
        <span className="tr-title">{info.title}</span>
        <span className="tr-sub">{info.subtitle}</span>
      </div>
      <span className="tr-next">{formatTriggerNext(trigger, locale)}</span>
      <span className="fbd-switch-only">
        <Switch
          label={switchLabel}
          size="sm"
          checked={trigger.enabled}
          disabled={busy || !project.trellisOk}
          onChange={(next) => {
            void actions.toggleTrigger(trigger.id, next);
          }}
        />
      </span>
      <RowMenu
        ariaLabel={t('触发规则 {title} 的更多操作', { title: info.title })}
        items={[
          {
            label: t('编辑规则'),
            icon: <Pencil size={14} aria-hidden />,
            onSelect: () => actions.openTriggerDialog(trigger.reqId, trigger),
          },
          {
            label: t('删除规则'),
            icon: <Trash2 size={14} aria-hidden />,
            destructive: true,
            separatorBefore: true,
            onSelect: () => actions.requestDeleteTrigger(trigger.id),
          },
        ]}
      />
    </div>
  );
}

function RequirementCard({
  requirement,
  project,
  snapshot,
}: {
  requirement: Requirement;
  project: Project;
  snapshot: Snapshot;
}) {
  const { state, actions } = useApp();
  const { t, locale } = useI18n();
  const triggers = snapshot.triggers.filter((t) => t.reqId === requirement.id);
  const run = latestRunForRequirement(snapshot, requirement.id);
  const branches = Array.from(
    new Set([project.defaultBranch, ...(project.branches ?? []), requirement.developmentBranch]),
  );
  const branchBusy = Boolean(state.busy[`branch:${requirement.id}`]);
  const branchesRefreshing = Boolean(state.busy[`branches:${project.id}`]);
  const pendingLoading = state.pendingRefresh[requirement.id]?.status === 'loading';
  const scheduleDisabled = !project.trellisOk;
  const lastRunText = run
    ? t('上次运行 {date}', { date: formatShortDate(run.startedAt, true, undefined, locale) })
    : t('尚未运行 · 等待首次触发');
  const pullPending = async (): Promise<void> => {
    await actions.refreshPending(requirement.id, true);
    actions.openBoard(requirement.id, { group: 'pending' });
  };
  return (
    <article className="card req-card fbd-req-card" data-testid={`requirement-card-${requirement.workItemId}`}>
      <div className="req-top">
        <div className="fbd-req-main">
          <div className="req-title-row">
            <span className="req-id">#{requirement.workItemId}</span>
            <h2 className="req-title">{requirement.title}</h2>
            <Chip tone="blue">{requirement.status}</Chip>
          </div>
          <div className="req-sub">
            {t('关联工作项 {linked} 个 · 我负责的待处理缺陷 {pending} 个', {
              linked: requirement.linkedWorkItemCount,
              pending: requirement.pendingDefectCount,
            })}
          </div>
          <div className="req-branch fbd-req-branch">
            <span className="fbd-branch-label">
              <GitBranch size={13} aria-hidden /> {t('开发主分支')}
            </span>
            <div className="fbd-branch-select fbd-select-wrap">
              <GlassSelect
                label={t('开发主分支：{title}', { title: requirement.title })}
                options={branches.map((branch) => ({ value: branch, label: <span className="mono">{branch}</span> }))}
                value={requirement.developmentBranch}
                onValueChange={(branch) => {
                  if (branch && branch !== requirement.developmentBranch) {
                    void actions.updateRequirementBranch(requirement.id, branch);
                  }
                }}
                onOpenChange={(open) => {
                  if (open) void actions.refreshProjectBranches(project.id, { silent: true });
                }}
                footer={
                  <button
                    type="button"
                    data-testid={`refresh-branches-${project.id}`}
                    aria-label={t('手动更新分支列表')}
                    disabled={branchesRefreshing}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      void actions.refreshProjectBranches(project.id, { force: true });
                    }}
                    className="fbd-branch-refresh-btn flex h-9 w-full cursor-pointer items-center gap-2 rounded-2xl px-3.5 text-left text-[13px] font-medium outline-none hover:bg-black/8 focus-visible:ring-2 focus-visible:ring-[#3291FF] disabled:cursor-default disabled:opacity-50 dark:hover:bg-white/12"
                  >
                    <RefreshCw size={14} aria-hidden className={branchesRefreshing ? 'animate-spin' : undefined} />
                    <span>{branchesRefreshing ? t('更新中…') : t('手动更新')}</span>
                  </button>
                }
                className="!w-full"
              />
            </div>
            <span className="caption">{t('MR / PR 的目标分支')}</span>
          </div>
        </div>
        <div className="req-actions">
          <a className="link" href={requirement.url} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
            {t('飞书')} <ExternalLink size={13} aria-hidden />
          </a>
          <TextButton onClick={() => actions.requestRemoveRequirement(requirement.id)}>{t('解绑')}</TextButton>
        </div>
      </div>

      {triggers.length === 0 ? (
        <div className="trigger-list fbd-trigger-list">
          <div className="fbd-trigger-empty">
            <Clock size={14} aria-hidden /> {t('还没有触发规则；添加一条后，到点会自动拉取待处理缺陷。')}
          </div>
        </div>
      ) : (
        <div className="trigger-list fbd-trigger-list">
          {triggers.map((trigger) => (
            <TriggerRow
              key={trigger.id}
              trigger={trigger}
              project={project}
              busy={Boolean(state.busy[`trigger:${trigger.id}`])}
            />
          ))}
        </div>
      )}

      <div className="req-foot fbd-req-foot">
        <div className="req-runline">
          {run ? (
            <>
              <span>{lastRunText}</span>
              <span className="sep">·</span>
              <span className="ok">{t('修复 {count}', { count: run.counts.fixed })}</span>
              <span className="sep">·</span>
              <span className="bad">{t('无法修复 {count}', { count: run.counts.notCompleted })}</span>
              <span className="sep">·</span>
              <span>{t('跳过 {count}', { count: run.counts.skipped })}</span>
              <button
                type="button"
                className="link fbd-plain-btn"
                style={{ marginLeft: 4 }}
                onClick={() => actions.openRun(run)}
              >
                {t('查看本轮 →')}
              </button>
            </>
          ) : (
            <span className="caption">{lastRunText}</span>
          )}
        </div>
        <div className="fbd-req-foot-actions">
          <ActionButton
            tone="clear"
            size="sm"
            icon={<RefreshCw size={13} className={pendingLoading ? 'animate-spin' : undefined} />}
            loading={pendingLoading}
            onClick={() => void pullPending()}
            data-testid={`manual-pull-${requirement.workItemId}`}
          >
            {t('手动拉取')}
          </ActionButton>
          <ActionButton
            tone="clear"
            size="sm"
            icon={<Plus size={13} />}
            disabled={scheduleDisabled || branchBusy}
            onClick={() => actions.openTriggerDialog(requirement.id)}
          >
            {t('添加触发规则')}
          </ActionButton>
        </div>
      </div>
      {scheduleDisabled && (
        <div className="fbd-req-disabled-note">
          <TriangleAlert size={13} aria-hidden /> {t('该项目的 Trellis 未初始化，触发规则暂不可编辑。')}
        </div>
      )}
      {run && <span className="sr-only">{t('最近一轮：{summary}', { summary: runSummaryTitle(run, locale) })}</span>}
    </article>
  );
}

export function RequirementsPage({ projectId }: { projectId: string }) {
  const { state, actions } = useApp();
  const { t, tp, locale } = useI18n();
  const snapshot = state.snapshot;
  const [form, formDispatch] = useReducer(addReqReducer, { value: '', submitting: false, error: null });
  if (!snapshot) return null;
  const project = snapshot.projects.find((p) => p.id === projectId);
  if (!project) return null;
  const requirements = snapshot.requirements.filter((r) => r.projectId === project.id);
  const fetchingRemote = Boolean(state.busy[`import-remote:${project.id}`]);
  const submitting = Boolean(state.busy[`import-req:${project.id}`]) || form.submitting;
  const requireRequirementId = snapshot.settings.requireRequirementId !== false;

  const submit = async (): Promise<void> => {
    const value = form.value.trim();
    if (!value || submitting) return;
    formDispatch({ type: 'submit' });
    const req = await actions.importRequirement(project.id, value);
    if (req) formDispatch({ type: 'done' });
    else formDispatch({ type: 'error', message: t('没有识别到需求 ID，或该需求已经关联。') });
  };

  const mapping: StatusMapping = project.statusMapping;
  const updateMapping = (patch: Partial<StatusMapping>): void => {
    void actions.updateStatusMapping(project.id, { ...mapping, ...patch });
  };

  return (
    <>
      <PageHeader
        context={project.title}
        title={t('需求与调度')}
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
        actions={
          <ActionButton
            tone="danger"
            size="md"
            icon={<Trash2 size={13} />}
            onClick={() => actions.requestRemoveProject(project.id)}
            data-testid="remove-project-button"
          >
            {t('移出项目')}
          </ActionButton>
        }
      />

      <ProjectTabs project={project} snapshot={snapshot} active="requirements" />

      {!project.trellisOk && (
        <div className="fbd-warn-banner" role="alert">
          <TriangleAlert size={16} aria-hidden />
          <div className="fbd-banner-text">
            <strong>{t('调度已停用：项目缺少 Trellis 生成视图')}</strong>
            <div>
              {t('未找到 {path}，夜间诊治会被门禁拦截。', { path: '.trellis/skills/trellis-start' })}
              <button
                type="button"
                className="link fbd-plain-btn"
                onClick={() =>
                  actions.openInfo(
                    t('修复 Trellis 集成'),
                    t(
                      '在项目根目录执行 trellis init，确认 .trellis/skills/trellis-start 与 .dsh/skills/trellis-start、.dsh/skills/trellis-finish-work 存在。修复后回到本页重新关联项目或重新体检，再启用调度。',
                    ),
                  )
                }
              >
                {t('查看修复指引 →')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="section-head" style={{ marginTop: 0 }}>
        <div>
          <div className="section-title">
            {t('关联需求')}{' '}
            <span className="caption" style={{ fontWeight: 400 }}>
              · {requirements.length}
            </span>
          </div>
          <p>
            {requireRequirementId
              ? t('缺陷按需求拉取；提交标题的 [需求id]、MR/PR 目标分支（开发主分支）都在这里设。')
              : t('缺陷按需求拉取；MR/PR 目标分支（开发主分支）在这里设。')}
          </p>
        </div>
        <button
          type="button"
          className="link fbd-plain-btn"
          style={{ fontSize: 12 }}
          onClick={() => actions.openLog(project.id, `${snapshot.settings.doctorLogDir}/`, t('日志目录'))}
        >
          {t('查看日志目录 →')}
        </button>
      </div>

      {requirements.length === 0 ? (
        <EmptyState
          icon={<CloudUpload size={19} aria-hidden />}
          title={t('添加第一个需求')}
          description={t(
            '粘贴飞书项目需求链接或输入需求 ID；也可以从「我参与的需求」里勾选导入。一个需求可以配多条触发规则。',
          )}
          action={
            <ActionButton
              tone="primary"
              size="md"
              icon={<Plus size={15} />}
              onClick={() => actions.openAddRequirement(project.id)}
            >
              {t('添加需求')}
            </ActionButton>
          }
        />
      ) : (
        <div className="req-list">
          {requirements.map((requirement) => (
            <RequirementCard key={requirement.id} requirement={requirement} project={project} snapshot={snapshot} />
          ))}
        </div>
      )}

      <div className="card add-req-bar fbd-add-req-bar" data-testid="add-requirement-bar">
        <div className="add-input fbd-add-input">
          <AppInput
            aria-label={t('飞书需求链接或需求 ID')}
            placeholder={t('粘贴飞书需求链接，或输入需求 ID')}
            size="md"
            clearable={false}
            start={<Link2 size={15} aria-hidden />}
            value={form.value}
            onValueChange={(value) => formDispatch({ type: 'change', value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void submit();
              }
            }}
            className="!w-full"
          />
        </div>
        <div className="fbd-add-actions">
          <ActionButton
            tone="primary"
            size="md"
            icon={<Plus size={15} />}
            disabled={!form.value.trim() || submitting}
            onClick={submit}
            data-testid="add-requirement-submit"
          >
            {t('添加需求')}
          </ActionButton>
          <ActionButton
            tone="clear"
            size="md"
            icon={fetchingRemote ? <RefreshCw size={15} className="animate-spin" /> : <CloudUpload size={15} />}
            onClick={() => actions.openLoadRequirements(project.id)}
            data-testid="load-requirements"
          >
            {t('从飞书加载我的需求')}
          </ActionButton>
        </div>
      </div>
      {form.error && (
        <div className="fbd-dialog-error" role="alert" style={{ marginTop: 6 }}>
          {form.error}
        </div>
      )}

      <section className="card status-map fbd-status-map" data-testid="status-map">
        <div className="sm-head">
          <div>
            <h3>{t('状态名映射')}</h3>
            <div className="sm-desc">
              {t('按你们空间的工作流来改。拉单入口是「待处理」；验收通过后按 ① → ② 依次流转。')}
            </div>
          </div>
          <Chip tone="neutral">{t('项目级')}</Chip>
        </div>
        <div className="map-flow">
          <div className="map-item">
            <span className="map-key">{t('拉单入口')}</span>
            <div className="fbd-status-select">
              <GlassSelect
                label={t('拉单入口状态名')}
                value={mapping.pending}
                disabled={Boolean(state.busy[`status-map:${project.id}`])}
                options={statusOptions(mapping.pending).map((option) => ({ value: option, label: option }))}
                onValueChange={(value) => {
                  if (value) updateMapping({ pending: value });
                }}
                className="!w-full"
              />
            </div>
          </div>
          <ArrowRight size={15} aria-hidden style={{ color: 'var(--dsw-alias-label-caption)' }} />
          <div className="map-item">
            <span className="map-key">{t('验收通过 ①')}</span>
            <div className="fbd-status-select">
              <GlassSelect
                label={t('验收通过第一步目标状态名')}
                value={mapping.processing}
                disabled={Boolean(state.busy[`status-map:${project.id}`])}
                options={statusOptions(mapping.processing).map((option) => ({ value: option, label: option }))}
                onValueChange={(value) => {
                  if (value) updateMapping({ processing: value });
                }}
                className="!w-full"
              />
            </div>
          </div>
          <ArrowRight size={15} aria-hidden style={{ color: 'var(--dsw-alias-label-caption)' }} />
          <div className="map-item">
            <span className="map-key">{t('验收通过 ②')}</span>
            <div className="fbd-status-select">
              <GlassSelect
                label={t('验收通过第二步目标状态名')}
                value={mapping.verifying}
                disabled={Boolean(state.busy[`status-map:${project.id}`])}
                options={statusOptions(mapping.verifying).map((option) => ({ value: option, label: option }))}
                onValueChange={(value) => {
                  if (value) updateMapping({ verifying: value });
                }}
                className="!w-full"
              />
            </div>
          </div>
        </div>
        <div className="map-note">{t('状态名不匹配时会中止该次流转并在缺陷上提示，本地日志与验收结果不受影响。')}</div>
      </section>

      <div className="sr-only" aria-live="polite">
        {requirements.length > 0 ? tp('已关联 {count} 个需求。', requirements.length) : t('还没有关联需求。')}
        <ChevronDown size={12} aria-hidden />
        <Link2 size={12} aria-hidden />
      </div>
    </>
  );
}
