import type { BugGroupKey } from '../types';

export type ProjectTab = 'requirements' | 'board' | 'runs';

export type AppRoute =
  | { page: 'projects' }
  | { page: 'settings' }
  | {
      page: 'project';
      projectId: string;
      tab: ProjectTab;
      /** Optional deep-link state for the board; only read on initial navigation. */
      reqId?: string;
      runKey?: string;
      group?: BugGroupKey;
      bugKey?: string;
    };

const GROUPS: readonly BugGroupKey[] = ['pending', 'fixing', 'acceptance', 'accepted', 'unfixable', 'ignored'];
const TABS: readonly ProjectTab[] = ['requirements', 'board', 'runs'];

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseRoute(hash: string | null | undefined): AppRoute {
  const raw = (hash ?? '').replace(/^#/, '').replace(/^\/+/, '');
  if (!raw) return { page: 'projects' };
  const [pathPart = '', queryPart = ''] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean).map(safeDecode);
  if (segments[0] === 'settings') return { page: 'settings' };
  if (segments[0] !== 'projects' || segments.length < 2) return { page: 'projects' };
  const projectId = segments[1] ?? '';
  const maybeTab = segments[2];
  const tab = TABS.includes(maybeTab as ProjectTab) ? (maybeTab as ProjectTab) : 'requirements';
  if (tab !== 'board') return { page: 'project', projectId, tab };
  const params = new URLSearchParams(queryPart);
  const reqId = params.get('req') ?? undefined;
  const runKey = params.get('run') ?? undefined;
  const bugKey = params.get('bug') ?? undefined;
  const groupParam = params.get('group') as BugGroupKey | null;
  const group = groupParam && GROUPS.includes(groupParam) ? groupParam : undefined;
  return {
    page: 'project',
    projectId,
    tab,
    ...(reqId ? { reqId } : {}),
    ...(runKey ? { runKey } : {}),
    ...(group ? { group } : {}),
    ...(bugKey ? { bugKey } : {}),
  };
}

export function routeToHash(route: AppRoute): string {
  if (route.page === 'projects') return '#/projects';
  if (route.page === 'settings') return '#/settings';
  const base = `#/projects/${encodeURIComponent(route.projectId)}/${route.tab}`;
  if (route.tab !== 'board') return base;
  const params = new URLSearchParams();
  if (route.reqId) params.set('req', route.reqId);
  if (route.runKey) params.set('run', route.runKey);
  if (route.group) params.set('group', route.group);
  if (route.bugKey) params.set('bug', route.bugKey);
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

export function currentHash(): string {
  if (typeof window === 'undefined') return '#/projects';
  return window.location.hash || '#/projects';
}

export function readInitialRoute(): AppRoute {
  if (typeof window === 'undefined') return { page: 'projects' };
  return parseRoute(window.location.hash);
}

export const TAB_LABELS: Record<ProjectTab, string> = {
  requirements: '需求与调度',
  board: '缺陷工作台',
  runs: '运行历史',
};
