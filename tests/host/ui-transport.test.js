// @vitest-environment node
/**
 * The real Client transport (`src/client/api.ts`) paired with the real Host RPC + SSE handlers.
 * This closes the gap between "client API tested with a fake fetch" and "host routes tested with a
 * fake Request": a single test drives the exact JSON envelope and SSE framing end to end.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpBugDoctorApi } from '../../src/client/api.ts';
import { createRpcHandler, createWatchHandler, ROUTES } from '../../src/host/rpc.js';
import { BugDoctorApiError } from '../../src/client/types.ts';
import { createTestHost, waitUntil } from './helpers.js';

const hosts = [];

afterEach(async () => {
  while (hosts.length > 0) {
    const host = hosts.pop();
    try {
      await host?.service?.dispose?.();
    } catch {
      /* already disposed */
    }
  }
});

function transportFor(service) {
  const rpc = createRpcHandler(service);
  const watch = createWatchHandler(service, { heartbeatMs: 10_000 });
  return async function fetchImpl(input, init = {}) {
    const url = new URL(String(input), 'http://dsh.internal');
    if (url.pathname === ROUTES.rpc) {
      return rpc(
        new Request(url, {
          method: init.method ?? 'POST',
          headers: init.headers,
          body: init.body,
          signal: init.signal,
        }),
      );
    }
    if (url.pathname === ROUTES.watch) {
      return watch(new Request(url, { method: 'GET', headers: init.headers, signal: init.signal }));
    }
    return new Response('unexpected route', { status: 404 });
  };
}

describe('Client API ↔ Host RPC/SSE integration', () => {
  it('runs addProject → importRequirement → getSettings through the real envelope', async () => {
    const host = await createTestHost({ seedProject: false, withFeishu: true });
    hosts.push(host);
    const api = createHttpBugDoctorApi({ fetchImpl: transportFor(host.service) });

    const settings = await api.getSettings();
    expect(settings.dataDir).toBe(host.dataDir);
    expect(settings.credentials.feishuMcpToken.configured).toBe(false);

    const project = await api.addProject(host.repoDir);
    expect(project.title).toBe('demo-app');
    expect(project.platform).toBe('github');
    expect(project.trellisOk).toBe(true);

    const req = await api.importRequirement(project.id, { workItemId: '712374811' });
    expect(req.workItemId).toBe('712374811');
    expect(req.developmentBranch).toBe('main');

    const list = await api.listRequirements(project.id);
    expect(list).toHaveLength(1);
    const runs = await api.listRuns({ projectId: project.id });
    expect(runs).toMatchObject({ total: 0, items: [] });
  });

  it('maps host domain errors to BugDoctorApiError with a stable code', async () => {
    const host = await createTestHost({ seedProject: false });
    hosts.push(host);
    const api = createHttpBugDoctorApi({ fetchImpl: transportFor(host.service) });
    const error = await api.getBug('missing-bug').catch((reason) => reason);
    expect(error).toBeInstanceOf(BugDoctorApiError);
    expect(error.code).toBe('not_found');
    expect(error.message).toContain('missing-bug');
  });

  it('refreshes project branches through the real envelope and pushes the fresh list over SSE', async () => {
    const host = await createTestHost();
    hosts.push(host);
    host.git.lsRemoteHeadsResult = ['main', 'dev-v2.8'];
    const api = createHttpBugDoctorApi({ fetchImpl: transportFor(host.service) });
    const snapshots = [];
    const controller = new AbortController();
    const watching = Promise.resolve(
      api.watchSnapshot(controller.signal, (frame) => {
        if (frame.type === 'snapshot' && frame.snapshot) snapshots.push(frame.snapshot);
      }),
    );
    await waitUntil(() => snapshots.length >= 1, { timeoutMs: 4000 });

    const project = await api.refreshProjectBranches(host.project.id);
    expect(project.branches).toEqual(['main', 'dev-v2.8']);
    expect(project.branchesSyncedAt).toBeTruthy();
    await waitUntil(
      () =>
        snapshots.some((snapshot) =>
          snapshot.projects.find((item) => item.id === host.project.id)?.branches?.includes('dev-v2.8'),
        ),
      { timeoutMs: 4000 },
    );
    controller.abort();
    await watching;
  });

  it('streams the initial snapshot and a fresh snapshot after a mutation over SSE, then aborts cleanly', async () => {
    const host = await createTestHost({ seedProject: false });
    hosts.push(host);
    const api = createHttpBugDoctorApi({ fetchImpl: transportFor(host.service) });
    const controller = new AbortController();
    const snapshots = [];
    const watching = Promise.resolve(
      api.watchSnapshot(controller.signal, (frame) => {
        if (frame.type === 'snapshot' && frame.snapshot) snapshots.push(frame.snapshot);
      }),
    );
    await waitUntil(() => snapshots.length >= 1, { timeoutMs: 4000 });
    expect(snapshots[0].settings.concurrency).toBe(5);
    expect(snapshots[0].projects).toEqual([]);

    await api.setSettings({ concurrency: 7 });
    await waitUntil(() => snapshots.some((snapshot) => snapshot.settings.concurrency === 7), {
      timeoutMs: 4000,
    });
    expect(snapshots.at(-1).rev).toBeGreaterThan(snapshots[0].rev);
    expect(snapshots.at(-1).settings.concurrency).toBe(7);

    controller.abort();
    await watching;
  });
});
