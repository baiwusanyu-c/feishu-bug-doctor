import type { ReactNode } from 'react';
import { cn } from '../lib/format';
import { useI18n } from '../i18n';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('fbd-empty', className)} role="status">
      {icon && <div className="fbd-empty-icon">{icon}</div>}
      <div className="fbd-empty-title">{title}</div>
      {description && <div className="fbd-empty-desc">{description}</div>}
      {action && <div className="fbd-empty-action">{action}</div>}
    </div>
  );
}

export function SkeletonPage({ title }: { title?: string }) {
  const { t } = useI18n();
  return (
    <div aria-busy="true" aria-live="polite" className="fbd-root">
      <div className="fbd-scroll">
        <main className="main">
          <div className="content" data-testid="page-loading">
            {title && <span className="sr-only">{t('正在加载{title}…', { title })}</span>}
            <div className="fbd-skeleton fbd-skeleton-title" style={{ width: 280, height: 30, marginBottom: 12 }} />
            <div className="fbd-skeleton fbd-skeleton-title" style={{ width: 420, height: 14, marginBottom: 24 }} />
            <div className="project-grid">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="fbd-skeleton fbd-skeleton-card" />
              ))}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <div className="fbd-skeleton-rows" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="fbd-skeleton fbd-skeleton-row" style={{ marginBottom: 8 }} />
      ))}
    </div>
  );
}
