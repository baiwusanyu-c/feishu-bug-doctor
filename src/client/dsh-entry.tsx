import { useEffect, useState } from 'react';
import { Stethoscope } from 'lucide-react';
import { BugDoctorApp } from './App';
import { createHttpBugDoctorApi } from './api';
import { createDirectoryPicker, desktopDirectoryPicker, type PickDirectory } from './directory-picker';
import { countAwaitingAcceptance } from './lib/format';
import cssText from './styles/styles.css?inline';
import type { Snapshot } from './types';

const NS = 'feishuBugDoctor';
const api = createHttpBugDoctorApi();

const DICTS = {
  zh: { panel: 'Bug 医生' },
  en: { panel: 'Bug doctor' },
};

function BugDoctorIcon({ size = 18 }: { size?: number; active?: boolean }) {
  return (
    <span
      className="fbd-nav-icon"
      aria-hidden
      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <Stethoscope size={size} strokeWidth={1.9} />
    </span>
  );
}

/**
 * Sidebar trailing is rendered inside the navigation row's <button>, so everything here is
 * non-interactive and aria-hidden. It shows the global awaiting-acceptance count while > 0.
 */
function BugDoctorTrailing({ wide = true }: { wide?: boolean; active?: boolean }) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    void Promise.resolve(
      api.watchSnapshot(controller.signal, (frame) => {
        if (alive && frame.type === 'snapshot' && frame.snapshot) {
          setCount(countAwaitingAcceptance(frame.snapshot));
        }
      }),
    ).catch(() => undefined);
    return () => {
      alive = false;
      controller.abort();
    };
  }, []);
  if (!count) return null;
  if (!wide) {
    return <span className="fbd-nav-dot" aria-hidden data-testid="fbd-nav-dot" />;
  }
  return (
    <span className="fbd-nav-badge" aria-hidden data-testid="fbd-nav-badge">
      {count}
    </span>
  );
}

export const inject = ['slots', 'locale', 'uiWorkspace'];

interface ClientContext {
  effect(callback: () => (() => void) | void, label?: string): void;
  slots: {
    inject(name: string, callback: () => (() => void) | void): (() => void) | void;
    register(options: Record<string, unknown>, component: unknown): () => void;
  };
  locale: {
    register(ns: string, dicts: Record<string, Record<string, string>>): () => void;
    bind(ns: string): (key: string) => string;
  };
  /** Built-in workspace UI service from @deepseek-ai/dsh-client-ui-workspace. */
  uiWorkspace: {
    pickDirectory(): Promise<string | null>;
  };
}

export function apply(ctx: ClientContext): void {
  // Same chooser as DSH's own "Add workspace": the Electron preload bridge when the local
  // Desktop surface exposes it, otherwise the Host-native picker through uiWorkspace.
  const pickDirectory: PickDirectory = createDirectoryPicker({
    desktop: desktopDirectoryPicker(),
    uiWorkspace: ctx.uiWorkspace,
  });

  ctx.effect(() => {
    const style = document.createElement('style');
    style.setAttribute('data-feishu-bug-doctor-style', '');
    style.textContent = cssText;
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, 'feishu-bug-doctor: styles');

  ctx.effect(
    () =>
      ctx.locale.register(NS, {
        zh: DICTS.zh,
        en: DICTS.en,
      }),
    'feishu-bug-doctor: dictionaries',
  );
  const t = ctx.locale.bind(NS);

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: 'feishu-bug-doctor',
        order: 36,
        locale: NS,
        label: () => t('panel'),
      },
      BugDoctorIcon,
    ),
  );
  ctx.slots.inject('sidebar.panellist.trailing', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist.trailing',
        id: 'feishu-bug-doctor',
        order: 0,
      },
      BugDoctorTrailing,
    ),
  );
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: 'feishu-bug-doctor',
        locale: NS,
      },
      function BugDoctorPage() {
        return <BugDoctorApp api={api} pickDirectory={pickDirectory} />;
      },
    ),
  );
}

/** For tests: expose the raw snapshot type and the shared API instance (never used by DSH). */
export type { Snapshot };
export { api as bugDoctorApi };
