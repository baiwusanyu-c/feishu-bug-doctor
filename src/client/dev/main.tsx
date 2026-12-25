import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BugDoctorApp } from '../App';
import { translate, type UiLocale } from '../i18n';
import { MockBugDoctorApi } from '../lib/mockApi';
import { createDemoSnapshot } from '../lib/fixtures';
import { parseRoute } from '../lib/route';
import type { Snapshot } from '../types';
import '../styles/styles.css';
import './dev.css';

const LOCALE_STORAGE_KEY = 'feishuBugDoctor.locale';

function initialLocale(): UiLocale {
  const query = new URLSearchParams(window.location.search).get('lang');
  if (query === 'en' || query === 'zh') return query;
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored === 'en' || stored === 'zh') return stored;
  } catch {
    // Storage can be disabled in privacy modes; the preview still works without persistence.
  }
  return 'zh';
}

/**
 * Standalone preview used by `pnpm dev` and Playwright. It mounts the exact production App with
 * the same 35-method contract implemented in memory. `?state=empty` exercises the first-run UI.
 */
function buildSnapshot(): Snapshot {
  const snapshot = createDemoSnapshot();
  const params = new URLSearchParams(window.location.search);
  if (params.get('state') === 'empty') {
    return {
      ...snapshot,
      rev: 2,
      projects: [],
      requirements: [],
      triggers: [],
      runs: [],
      bugs: [],
      pendingPool: {},
      pendingSyncedAt: {},
      health: {},
    };
  }
  if (params.get('state') === 'invalid-token') {
    return {
      ...snapshot,
      rev: 3,
      health: {
        feishuTokenInvalid: true,
        message: translate(
          initialLocale(),
          '飞书项目 MCP 返回 401：Token 可能已过期。请到设置重新粘贴或从全局 MCP 导入。',
        ),
        updatedAt: snapshot.generatedAt,
      },
    };
  }
  return snapshot;
}

const snapshot = buildSnapshot();
const api = new MockBugDoctorApi(snapshot);
const hash = window.location.hash || '#/projects';
const route = parseRoute(hash);
if (!window.location.hash) window.history.replaceState(null, '', hash);

/**
 * Preview stand-in for DSH's native chooser. `?pick=<absolute path>` makes Playwright/e2e
 * deterministic; a manual preview gets a visible prompt instead of a dead button.
 */
async function devPickDirectory(): Promise<string | null> {
  const fromQuery = new URLSearchParams(window.location.search).get('pick');
  if (fromQuery) return fromQuery;
  const locale: UiLocale = document.documentElement.lang.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  const answer = window.prompt(
    translate(locale, '（预览环境）输入要选择的项目文件夹绝对路径；真实 DSH 会打开系统文件夹选择器。'),
    'D:\\chapanda-project\\panda-claw-web',
  );
  return answer?.trim() || null;
}

function DevApp() {
  const [locale, setLocale] = useState<UiLocale>(initialLocale);
  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    document.title = translate(locale, 'Bug 医生') + ' · feishu-bug-doctor';
    const url = new URL(window.location.href);
    if (url.searchParams.get('lang') !== locale) {
      url.searchParams.set('lang', locale);
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // See initialLocale.
    }
  }, [locale]);
  return (
    <BugDoctorApp
      api={api}
      initialSnapshot={snapshot}
      initialRoute={route}
      syncHash
      pickDirectory={devPickDirectory}
      locale={locale}
      onLocaleChange={setLocale}
    />
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(
  <StrictMode>
    <DevApp />
  </StrictMode>,
);
