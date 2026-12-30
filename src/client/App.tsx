import { RefreshCw, TriangleAlert } from 'lucide-react';
import { AppearanceProvider, useAppearance, useDocumentTheme, type AppearanceState } from './appearance';
import { BugDrawer } from './components/BugDrawer';
import { DialogHost } from './components/Dialogs';
import { EmptyState, SkeletonPage } from './components/EmptyState';
import { GlassToaster } from './components/liquid-glass/glass-toast';
import { toast as appToaster } from './toast';
import { ActionButton } from './components/ActionButton';
import { AppProvider, useApp } from './state/AppContext';
import { useAppController, type UseAppControllerOptions } from './state/useAppController';
import { I18nProvider, useI18n, type Translate, type UiLocale } from './i18n';
import { ProjectsPage } from './pages/ProjectsPage';
import { RequirementsPage } from './pages/RequirementsPage';
import { BugBoardPage } from './pages/BugBoardPage';
import { RunsHistoryPage } from './pages/RunsHistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import type { BugDoctorApi } from './types';
import type { AppRoute } from './lib/route';
import type { AppState, DialogState } from './state/appReducer';
import type { PickDirectory } from './directory-picker';

export interface BugDoctorAppProps {
  api: BugDoctorApi;
  /** Deterministic first paint for Storybook / component tests; the live DSH page streams it. */
  initialSnapshot?: UseAppControllerOptions['initialSnapshot'];
  initialRoute?: AppRoute;
  initialGroup?: AppState['group'] | null;
  /** Storybook/test hatch: open a dialog on first paint (e.g. the add-project picker states). */
  initialDialog?: DialogState | null;
  /** Native folder chooser from DSH (or a deterministic stub in previews). */
  pickDirectory?: PickDirectory;
  /** Hash routing is on in the real page and Playwright; Storybook turns it off. */
  syncHash?: boolean;
  /** Controlled UI locale (DSH's locale snapshot); omitted for an internal default. */
  locale?: UiLocale;
  /** Optional DSH-bound translator. Standalone previews use the bundled dictionary. */
  translate?: Translate;
  onLocaleChange?: (locale: UiLocale) => void;
  /** The shared DSH appearance preference (light / dark / system), when the host exposes it. */
  appearance?: AppearanceState;
}

function AppShell({ pickDirectory }: { pickDirectory?: PickDirectory }) {
  const { state, actions } = useApp();
  const { t } = useI18n();
  const appearance = useAppearance();
  if (!state.snapshot) {
    if (state.streamError) {
      return (
        <div className="fbd-root" data-theme={appearance?.scheme} data-appearance={appearance?.scheme}>
          <div className="fbd-scroll">
            <main className="main">
              <div className="content">
                <EmptyState
                  icon={<TriangleAlert size={19} aria-hidden />}
                  title={t('无法读取 Bug 医生的数据')}
                  description={
                    <>
                      {t('Host 侧暂时没有响应：{error}。请确认 DSH 仍在运行，然后重试；已有日志不受影响。', {
                        error: state.streamError,
                      })}
                    </>
                  }
                  action={
                    <ActionButton
                      tone="primary"
                      size="md"
                      icon={<RefreshCw size={14} />}
                      onClick={() => {
                        if (typeof window !== 'undefined') window.location.reload();
                      }}
                    >
                      {t('重新连接')}
                    </ActionButton>
                  }
                />
              </div>
            </main>
          </div>
        </div>
      );
    }
    return <SkeletonPage title={t('Bug 医生')} />;
  }

  const drawerOpen = state.drawerBugKey !== null;
  const route = state.route;
  let page = null;
  if (route.page === 'projects') {
    page = <ProjectsPage />;
  } else if (route.page === 'settings') {
    page = <SettingsPage />;
  } else if (route.tab === 'requirements') {
    page = <RequirementsPage projectId={route.projectId} />;
  } else if (route.tab === 'board') {
    page = <BugBoardPage projectId={route.projectId} />;
  } else if (route.tab === 'runs') {
    page = <RunsHistoryPage projectId={route.projectId} />;
  }

  const projectMissing =
    route.page === 'project' && !state.snapshot.projects.some((project) => project.id === route.projectId);

  return (
    <div
      className="fbd-root"
      data-testid="bug-doctor-app"
      data-route-page={route.page}
      data-route-tab={route.page === 'project' ? route.tab : undefined}
      data-theme={appearance?.scheme}
      data-appearance={appearance?.scheme}
    >
      <div
        id="fbd-scroll"
        className="fbd-scroll"
        inert={drawerOpen ? true : undefined}
        aria-hidden={drawerOpen ? true : undefined}
      >
        <main className="main">
          <div className="content">
            {state.streamError && (
              <div className="fbd-error-banner" role="alert">
                <TriangleAlert size={15} aria-hidden />
                <div className="fbd-banner-text">
                  <strong>{t('实时数据连接中断')}</strong>
                  <span>
                    {t('{error} · 当前展示的是最近一次快照，界面仍可继续操作。', {
                      error: state.streamError,
                    })}
                  </span>{' '}
                  <button
                    type="button"
                    className="link fbd-plain-btn"
                    onClick={() => {
                      if (typeof window !== 'undefined') window.location.reload();
                    }}
                  >
                    {t('重新连接 →')}
                  </button>
                </div>
              </div>
            )}
            {projectMissing ? (
              <EmptyState
                icon={<TriangleAlert size={19} aria-hidden />}
                title={t('这个项目已不在关联列表里')}
                description={t('它可能刚被移出，或者链接已经过期。回到项目列表重新进入即可。')}
                action={
                  <ActionButton tone="primary" size="sm" onClick={() => actions.goProjects()}>
                    {t('回到项目列表')}
                  </ActionButton>
                }
              />
            ) : (
              page
            )}
            <div className="sr-only" aria-live="polite" data-testid="route-announcer">
              {route.page === 'projects'
                ? t('项目列表')
                : route.page === 'settings'
                  ? t('设置')
                  : route.tab === 'requirements'
                    ? t('需求与调度')
                    : route.tab === 'board'
                      ? t('缺陷工作台')
                      : t('运行历史')}
            </div>
          </div>
        </main>
      </div>
      <BugDrawer />
      <DialogHost pickDirectory={pickDirectory} />
      {/* DSH's desktop window controls sit at the top-right; keep notifications clear of them. */}
      <GlassToaster toaster={appToaster} title={t('通知')} offset={72} />
    </div>
  );
}

/**
 * Root of the Bug 医生 page. The same component is mounted by the DSH `main` slot and by
 * Storybook / Playwright (with the stateful in-memory API), so previews exercise production UI.
 */
export function BugDoctorApp({
  api,
  initialSnapshot,
  initialRoute,
  initialGroup,
  initialDialog,
  pickDirectory,
  syncHash = true,
  locale,
  translate,
  onLocaleChange,
  appearance,
}: BugDoctorAppProps) {
  useDocumentTheme(appearance);
  return (
    <AppearanceProvider value={appearance ?? null}>
      <I18nProvider locale={locale} translate={translate} onLocaleChange={onLocaleChange}>
        <BugDoctorAppInner
          api={api}
          initialSnapshot={initialSnapshot}
          initialRoute={initialRoute}
          initialGroup={initialGroup}
          initialDialog={initialDialog}
          pickDirectory={pickDirectory}
          syncHash={syncHash}
        />
      </I18nProvider>
    </AppearanceProvider>
  );
}

function BugDoctorAppInner({
  api,
  initialSnapshot,
  initialRoute,
  initialGroup,
  initialDialog,
  pickDirectory,
  syncHash = true,
}: Omit<BugDoctorAppProps, 'locale' | 'translate' | 'onLocaleChange' | 'appearance'>) {
  const controller = useAppController(api, {
    initialSnapshot,
    initialRoute,
    initialGroup,
    initialDialog,
    syncHash,
  });
  return (
    <AppProvider controller={controller}>
      <AppShell pickDirectory={pickDirectory} />
    </AppProvider>
  );
}

export default BugDoctorApp;
