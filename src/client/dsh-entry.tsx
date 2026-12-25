import { useEffect, useState, useSyncExternalStore } from 'react';
import { Stethoscope } from 'lucide-react';
import { BugDoctorApp } from './App';
import type { AppearancePreference, AppearanceState } from './appearance';
import { createHttpBugDoctorApi } from './api';
import { createDirectoryPicker, desktopDirectoryPicker, type PickDirectory } from './directory-picker';
import { dictionaries, normalizeUiLocale, type Translate } from './i18n';
import { countAwaitingAcceptance } from './lib/format';
import cssText from './styles/styles.css?inline';
import type { Snapshot } from './types';

const NS = 'feishuBugDoctor';
let api = createHttpBugDoctorApi();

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

export const inject = ['slots', 'locale', 'uiWorkspace', 'theme'];

/** The slice of DSH's ThemeSnapshot that the plugin consumes. */
interface ThemeSnapshotLike {
  preference: string;
  active: { colorScheme: 'light' | 'dark' };
}

interface ClientContext {
  effect(callback: () => (() => void) | void, label?: string): void;
  slots: {
    inject(name: string, callback: () => (() => void) | void): (() => void) | void;
    register(options: Record<string, unknown>, component: unknown): () => void;
  };
  locale: {
    register(ns: string, dicts: Record<string, Record<string, string>>): () => void;
    bind(ns: string): (key: string, params?: Record<string, unknown>) => string;
    getSnapshot(): { active: string };
    subscribe(listener: () => void): () => void;
    setLocale(id: string): void;
  };
  /** DSH's shared theme preference owner (light / dark / system). */
  theme: {
    getTheme(): ThemeSnapshotLike;
    setTheme(id: string): void;
  };
  on(event: 'theme/change', listener: (snapshot: ThemeSnapshotLike) => void): () => void;
  /** Built-in workspace UI service from @deepseek-ai/dsh-client-ui-workspace. */
  uiWorkspace: {
    pickDirectory(): Promise<string | null>;
  };
}

export function apply(ctx: ClientContext): void {
  const subscribeLocale = (onChange: () => void): (() => void) => ctx.locale.subscribe(onChange);
  const getLocaleSnapshot = () => ctx.locale.getSnapshot();
  ctx.effect(() => ctx.locale.register(NS, dictionaries), 'feishu-bug-doctor: dictionaries');
  const t = ctx.locale.bind(NS);
  // The same shared preference DSH Settings → General → Appearance owns; subscribing to its
  // change event also carries `system` flips from prefers-color-scheme into the plugin page.
  const appearanceListeners = new Set<() => void>();
  const subscribeAppearance = (onChange: () => void): (() => void) => {
    appearanceListeners.add(onChange);
    return () => {
      appearanceListeners.delete(onChange);
    };
  };
  const getAppearanceSnapshot = () => ctx.theme.getTheme();
  ctx.effect(
    () =>
      ctx.on('theme/change', () => {
        for (const listener of appearanceListeners) listener();
      }),
    'feishu-bug-doctor: theme',
  );
  // Same chooser as DSH's own "Add workspace": the Electron preload bridge when the local
  // Desktop surface exposes it, otherwise the Host-native picker through uiWorkspace.
  const pickDirectory: PickDirectory = createDirectoryPicker(
    {
      desktop: desktopDirectoryPicker(),
      uiWorkspace: ctx.uiWorkspace,
    },
    t('当前环境没有可用的系统文件夹选择器，请直接输入项目文件夹的绝对路径。'),
  );

  ctx.effect(() => {
    const style = document.createElement('style');
    style.setAttribute('data-feishu-bug-doctor-style', '');
    style.textContent = cssText;
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, 'feishu-bug-doctor: styles');

  const translate = t as Translate;
  api = createHttpBugDoctorApi({ translate: t });

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: 'feishu-bug-doctor',
        order: 36,
        locale: NS,
        label: () => t('Bug 医生'),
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
        const locale = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, getLocaleSnapshot);
        const theme = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getAppearanceSnapshot);
        const appearance: AppearanceState = {
          preference: theme.preference,
          scheme: theme.active.colorScheme,
          setPreference: (next: AppearancePreference) => ctx.theme.setTheme(next),
        };
        return (
          <BugDoctorApp
            api={api}
            pickDirectory={pickDirectory}
            locale={normalizeUiLocale(locale.active)}
            translate={translate}
            onLocaleChange={(next) => ctx.locale.setLocale(next)}
            appearance={appearance}
          />
        );
      },
    ),
  );
}

/** For tests: expose the raw snapshot type and the shared API instance (never used by DSH). */
export type { Snapshot };
export { api as bugDoctorApi };
