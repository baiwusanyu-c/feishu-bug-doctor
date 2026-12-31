import { ArrowRight, ChevronRight, Clock, FileCheck2, FolderPlus, Plus, Settings, TriangleAlert } from 'lucide-react';
import { ActionButton } from '../components/ActionButton';
import { BugDoctorMark } from '../components/BugDoctorMark';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/EmptyState';
import { HeaderExternalLinks } from '../components/HeaderExternalLinks';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { ThemeMenu } from '../components/ThemeMenu';
import { useApp } from '../state/AppContext';
import { useI18n } from '../i18n';
import type { Project, Snapshot } from '../types';
import {
  countAwaitingAcceptance,
  formatShortDate,
  formatSyncTime,
  nextRunForTriggers,
  platformShort,
  projectRuns,
  projectStats,
  projectsWithUpcomingRuns,
} from '../lib/format';

function ProjectSelfCheckRow({ project, onOpen }: { project: Project; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <div
      className={`pc-prompt fbd-pc-prompt${project.selfCheckPromptIsCustom ? ' is-custom' : ''}`}
      data-testid={`project-self-check-${project.id}`}
    >
      <span className="pc-prompt-ico">
        <FileCheck2 size={14} aria-hidden />
      </span>
      <span className="pc-prompt-title">{t('自检提示词')}</span>
      <span className="pc-prompt-state">
        <span className="dot" aria-hidden />
        {project.selfCheckPromptIsCustom ? t('项目自定义') : t('继承全局')}
      </span>
      <button
        type="button"
        className="pc-prompt-set"
        aria-label={t('设置 {project} 的自检提示词', { project: project.title })}
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        {t('设置')}
        <ChevronRight size={12} aria-hidden />
      </button>
    </div>
  );
}

function ProjectCard({ project, snapshot }: { project: Project; snapshot: Snapshot }) {
  const { actions } = useApp();
  const { t, locale } = useI18n();
  const stats = projectStats(snapshot, project.id);
  const reqIds = new Set(snapshot.requirements.filter((r) => r.projectId === project.id).map((r) => r.id));
  const triggers = snapshot.triggers.filter((t) => reqIds.has(t.reqId));
  const next = nextRunForTriggers(triggers, snapshot.now, locale);
  const runs = projectRuns(snapshot, project.id);
  const latestRun = runs[0] ?? null;
  const firstReq = snapshot.requirements.find((r) => r.projectId === project.id) ?? null;
  const boardAction = (): void => {
    if (firstReq) actions.openBoard(firstReq.id);
    else if (latestRun) actions.openRun(latestRun);
    else actions.openProjectTab(project.id, 'requirements');
  };
  return (
    <article
      className={`card project-card fbd-project-card${project.trellisOk ? '' : ' fbd-card-danger'}`}
      data-testid={`project-card-${project.title}`}
      onClick={() => actions.openProject(project.id)}
    >
      <div className="pc-head">
        <h2 className="pc-name">
          <button
            type="button"
            className="fbd-plain-btn"
            onClick={(event) => {
              event.stopPropagation();
              actions.openProject(project.id);
            }}
          >
            {project.title}
          </button>
        </h2>
        {project.trellisOk ? (
          <Chip tone="green" dot>
            Trellis {project.trellisVersion ?? t('已集成')}
          </Chip>
        ) : (
          <Chip tone="red" dot>
            {t('Trellis 未初始化')}
          </Chip>
        )}
      </div>
      <div className="pc-path" title={project.path}>
        {project.path}
      </div>
      <div className="pc-chips">
        <Chip tone="neutral">{platformShort(project.platform, locale)}</Chip>
        <Chip tone="neutral">{t('默认分支 {branch}', { branch: project.defaultBranch })}</Chip>
        <Chip tone="outline">{t('需求 {count}', { count: stats.requirements })}</Chip>
        {!project.trellisOk && <Chip tone="red">{t('调度已停用')}</Chip>}
      </div>
      {project.trellisOk ? (
        next.trigger ? (
          <div className="pc-run">
            <Clock size={14} aria-hidden /> {t('下次运行')} <b>{next.label}</b>
            {next.hint && <span className="muted">· {next.hint}</span>}
          </div>
        ) : (
          <div className="pc-run">
            <Clock size={14} aria-hidden /> {t('未配置触发时间')}
          </div>
        )
      ) : (
        <div className="pc-alert">
          <TriangleAlert size={14} aria-hidden />
          <span>
            {t('未找到 {path}。夜间诊治会被门禁拦截，整轮记入 not-completed。', {
              path: '.trellis/skills/trellis-start',
            })}
          </span>
        </div>
      )}
      {project.trellisOk ? (
        runs.length > 0 ? (
          <div className="pc-stats">
            <div className="stat is-warn">
              <b>{stats.awaiting}</b>
              <span>{t('待验收')}</span>
            </div>
            <div className="stat is-info">
              <b>{stats.fixing}</b>
              <span>{t('修复中')}</span>
            </div>
            <div className="stat is-error">
              <b>{stats.unfixable}</b>
              <span>{t('无法修复')}</span>
            </div>
          </div>
        ) : (
          <div className="pc-stats fbd-pc-stats-empty">{t('还没有诊治记录 · 配一个触发时间，今晚就能开始')}</div>
        )
      ) : null}
      <ProjectSelfCheckRow project={project} onOpen={() => actions.openProjectSelfCheck(project.id)} />
      <div className="pc-foot">
        <span className="caption">
          {project.trellisOk
            ? latestRun
              ? t('最近运行 {date}', {
                  date: formatShortDate(latestRun.startedAt, true, undefined, locale),
                })
              : t('已关联项目，尚无运行')
            : t('修复 Trellis 集成后再启用调度')}
        </span>
        {project.trellisOk ? (
          runs.length > 0 ? (
            <button
              type="button"
              className="link fbd-plain-btn"
              onClick={(event) => {
                event.stopPropagation();
                boardAction();
              }}
            >
              {t('进入工作台 →')}
            </button>
          ) : (
            <button
              type="button"
              className="link fbd-plain-btn"
              onClick={(event) => {
                event.stopPropagation();
                actions.openProjectTab(project.id, 'requirements');
              }}
            >
              {t('配置调度 →')}
            </button>
          )
        ) : (
          <button
            type="button"
            className="link fbd-plain-btn"
            onClick={(event) => {
              event.stopPropagation();
              actions.openInfo(
                t('修复 Trellis 集成'),
                t(
                  '在项目根目录执行 trellis init，确认 .trellis/skills/trellis-start、.dsh/skills/trellis-start 与 .dsh/skills/trellis-finish-work 存在，并且 trellis --version 可运行。完成后回到本页，右键体检或重新关联项目即可启用调度。',
                ),
              );
            }}
          >
            {t('查看修复指引 →')}
          </button>
        )}
      </div>
    </article>
  );
}

export function ProjectsPage() {
  const { state, actions } = useApp();
  const { t, tp, locale } = useI18n();
  const snapshot = state.snapshot;
  if (!snapshot) return null;
  const awaiting = countAwaitingAcceptance(snapshot);
  const upcoming = projectsWithUpcomingRuns(snapshot);
  const health = snapshot.health;
  return (
    <div className="fbd-home-page">
      <header className="fbd-home-hero" aria-label={t('Bug 医生首页')}>
        <div className="fbd-home-top">
          <div className="fbd-home-brand">
            <BugDoctorMark size={64} className="fbd-home-icon" />
            <div>
              <h1 className="fbd-home-title">{t('Bug 医生')}</h1>
              <p className="fbd-home-tagline">{t('夜间自动诊治，早上逐条验收。')}</p>
            </div>
          </div>
          <div className="fbd-home-actions">
            <ThemeMenu />
            <LanguageSwitch />
            <HeaderExternalLinks />
            <ActionButton
              tone="clear"
              size="md"
              icon={<Settings size={15} />}
              onClick={() => actions.goSettings()}
              data-testid="open-settings"
            >
              {t('设置')}
            </ActionButton>
            <ActionButton
              tone="primary"
              size="md"
              icon={<Plus size={15} />}
              onClick={() => actions.openAddProject()}
              data-testid="add-project"
            >
              {t('关联项目')}
            </ActionButton>
          </div>
        </div>
        <div className="fbd-home-brief">
          <div className="fbd-home-metrics" data-testid="home-metrics">
            <span className="fbd-home-metric">
              <b>{snapshot.projects.length}</b>
              <span> {t('个项目')}</span>
            </span>
            <span className="fbd-home-metric">
              <span className="fbd-home-metric-pre">{t('今晚')} </span>
              <b>{upcoming}</b>
              <span> {t('个自动诊治')}</span>
            </span>
            <span className="fbd-home-metric fbd-home-metric-attn" data-testid="home-awaiting-metric">
              <span className="fbd-home-metric-dot" aria-hidden="true" />
              <b>{awaiting}</b>
              <span> {t('个待验收')}</span>
            </span>
          </div>
          <span className="fbd-home-last-sync">
            {t('最后同步 {time}', { time: formatSyncTime(snapshot.generatedAt, locale) })}
          </span>
        </div>
      </header>

      {health.feishuTokenInvalid && (
        <div className="fbd-error-banner" role="alert">
          <TriangleAlert size={16} aria-hidden />
          <div className="fbd-banner-text">
            <strong>{t('飞书项目凭证已失效')}</strong>
            <span>{health.message ?? t('上一次调用返回了 401 / 403，拉单与验收流转会暂停。')}</span>{' '}
            <button type="button" className="link fbd-plain-btn" onClick={() => actions.goSettings('feishu')}>
              {t('去设置重新验证 →')}
            </button>
          </div>
        </div>
      )}

      {snapshot.projects.length === 0 ? (
        <EmptyState
          className="fbd-projects-empty"
          icon={<FolderPlus size={19} aria-hidden />}
          title={t('还没有关联项目')}
          description={t(
            '关联一个本地 Git 项目，绑定飞书需求后就能按时间表自动诊治；每个 bug 的诊断都会写进项目根的 .doctor-log。',
          )}
          action={
            <ActionButton tone="primary" size="md" icon={<Plus size={15} />} onClick={() => actions.openAddProject()}>
              {t('关联第一个项目')}
            </ActionButton>
          }
        />
      ) : (
        <section aria-labelledby="fbd-projects-heading">
          <div className="fbd-home-list-head">
            <h2 id="fbd-projects-heading">{t('项目')}</h2>
            <span>{tp('{count} 个项目', snapshot.projects.length)}</span>
            <span className="fbd-home-list-rule" aria-hidden="true" />
          </div>
          <div className="project-grid">
            {snapshot.projects.map((project) => (
              <ProjectCard key={project.id} project={project} snapshot={snapshot} />
            ))}
          </div>
        </section>
      )}

      <div className="sr-only" aria-live="polite">
        {awaiting > 0 ? tp('当前共有 {count} 个 bug 等待验收。', awaiting) : t('当前没有等待验收的 bug。')}
        <ArrowRight size={12} aria-hidden />
      </div>
    </div>
  );
}
