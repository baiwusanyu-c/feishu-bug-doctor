import type { MouseEvent, ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useApp } from '../state/AppContext';
import { useI18n } from '../i18n';
import { BugDoctorMark } from './BugDoctorMark';
import { HeaderExternalLinks } from './HeaderExternalLinks';
import { LanguageSwitch } from './LanguageSwitch';
import { ThemeMenu } from './ThemeMenu';

export interface PageHeaderProps {
  /** The current project shown after the home crumb, or the page name for a top-level page. */
  context: string;
  title: string;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}

/**
 * Shared page header: a 40px breadcrumb home link, the current location, and one page-level H1.
 * The project name belongs in the breadcrumb; the H1 always names the page itself.
 */
export function PageHeader({ context, title, subtitle, meta, actions }: PageHeaderProps) {
  const { actions: appActions } = useApp();
  const { t } = useI18n();

  const goHome = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    appActions.goProjects();
  };

  return (
    <header className="fbd-page-head" data-testid="page-header">
      <nav className="fbd-crumbs" aria-label={t('面包屑')}>
        <a className="fbd-crumb-home" href="#/projects" aria-label={t('返回 Bug 医生首页')} onClick={goHome}>
          <BugDoctorMark size={22} className="fbd-crumb-icon" />
          <span>{t('Bug 医生')}</span>
        </a>
        <span className="fbd-crumb-sep" aria-hidden="true">
          <ChevronRight size={15} />
        </span>
        <span className="fbd-crumb-current" title={context}>
          {context}
        </span>
      </nav>

      <div className="fbd-page-head-row">
        <div className="fbd-page-head-copy">
          <h1 className="fbd-page-heading">{title}</h1>
          {subtitle ? <p className="fbd-page-sub">{subtitle}</p> : null}
          {meta ? <div className="meta-line fbd-page-meta">{meta}</div> : null}
        </div>
        <div className="fbd-page-head-actions">
          <ThemeMenu />
          <LanguageSwitch />
          <HeaderExternalLinks />
          {actions}
        </div>
      </div>
    </header>
  );
}
