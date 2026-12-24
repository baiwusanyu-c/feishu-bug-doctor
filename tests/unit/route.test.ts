import { describe, expect, it } from 'vitest';
import { parseRoute, routeToHash } from '../../src/client/lib/route';

describe('hash route codec', () => {
  it('defaults empty or unknown hashes to the project list', () => {
    expect(parseRoute('')).toEqual({ page: 'projects' });
    expect(parseRoute('#/')).toEqual({ page: 'projects' });
    expect(parseRoute('#/nowhere')).toEqual({ page: 'projects' });
  });

  it('round-trips settings and project tabs', () => {
    expect(parseRoute('#/settings')).toEqual({ page: 'settings' });
    for (const tab of ['requirements', 'board', 'runs'] as const) {
      const route = { page: 'project' as const, projectId: 'proj-panda', tab };
      expect(parseRoute(routeToHash(route))).toEqual(route);
    }
  });

  it('round-trips board deep links and ignores invalid group values', () => {
    const route = {
      page: 'project' as const,
      projectId: 'proj-panda',
      tab: 'board' as const,
      reqId: 'req-712374811',
      runKey: '712374811@2026-12-23#manual-2',
      group: 'pending' as const,
      bugKey: 'proj-panda:7897944646',
    };
    const hash = routeToHash(route);
    expect(hash).toContain('#/projects/proj-panda/board?');
    expect(parseRoute(hash)).toEqual(route);
    expect(parseRoute('#/projects/proj-panda/board?group=bogus')).toMatchObject({ page: 'project', tab: 'board' });
    expect(parseRoute('#/projects/proj-panda/board?group=bogus')).not.toHaveProperty('group');
  });

  it('decodes project ids safely', () => {
    const route = { page: 'project' as const, projectId: 'a b/c', tab: 'requirements' as const };
    expect(parseRoute(routeToHash(route))).toEqual(route);
  });
});
