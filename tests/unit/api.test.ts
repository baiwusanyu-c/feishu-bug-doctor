import { describe, expect, it, vi } from 'vitest';
import { createHttpBugDoctorApi } from '../../src/client/api';
import { BugDoctorApiError } from '../../src/client/types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('createHttpBugDoctorApi', () => {
  it('calls the authenticated RPC route with the positional contract and unwraps value', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return jsonResponse({ ok: true, value: { path: 'D:\\x', trellisOk: true } });
    }) as unknown as typeof fetch;
    const api = createHttpBugDoctorApi({ fetchImpl });
    const probe = await api.probeProject('D:\\x');
    expect(probe.trellisOk).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/feishu-bug-doctor/rpc');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.credentials).toBe('same-origin');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ method: 'probeProject', args: ['D:\\x'] });
  });

  it('passes positional optional args through for updateRequirement and accept', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ok: true, value: { ok: true } })) as unknown as typeof fetch;
    const calls: unknown[] = [];
    const spy = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(JSON.parse(String(init?.body)));
      return jsonResponse({ ok: true, value: { id: 'req-1', developmentBranch: 'feature/x' } });
    }) as unknown as typeof fetch;
    const api = createHttpBugDoctorApi({ fetchImpl: spy });
    await api.updateRequirement('req-1', { developmentBranch: 'feature/x' });
    expect(calls[0]).toEqual({ method: 'updateRequirement', args: ['req-1', { developmentBranch: 'feature/x' }] });
    expect(typeof fetchImpl).toBe('function');
  });

  it('calls refreshProjectBranches through the RPC route and returns the refreshed project', async () => {
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return jsonResponse({ ok: true, value: { id: 'proj-1', branches: ['main', 'dev-v2.8'] } });
    }) as unknown as typeof fetch;
    const api = createHttpBugDoctorApi({ fetchImpl });
    const project = await api.refreshProjectBranches('proj-1');
    expect(project.branches).toEqual(['main', 'dev-v2.8']);
    expect(bodies).toEqual([{ method: 'refreshProjectBranches', args: ['proj-1'] }]);
  });

  it('passes self-check prompt edits through the existing positional RPC methods', async () => {
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return jsonResponse({ ok: true, value: {} });
    }) as unknown as typeof fetch;
    const api = createHttpBugDoctorApi({ fetchImpl });
    await api.updateProjectConfig('proj-1', { selfCheckPrompt: '项目清单' });
    await api.startManualFix('proj-1:1', undefined, '手动清单');
    await api.reject('proj-1:1', '需调整', '返工清单');
    await api.addSupplement('proj-1:1', '继续', '续修清单');
    expect(bodies).toEqual([
      { method: 'updateProjectConfig', args: ['proj-1', { selfCheckPrompt: '项目清单' }] },
      { method: 'startManualFix', args: ['proj-1:1', null, '手动清单'] },
      { method: 'reject', args: ['proj-1:1', '需调整', '返工清单'] },
      { method: 'addSupplement', args: ['proj-1:1', '继续', '续修清单'] },
    ]);
  });

  it('turns ok:false and HTTP errors into BugDoctorApiError with the host code', async () => {
    const fail = vi.fn(async () =>
      jsonResponse({ ok: false, error: { code: 'branch_not_found', message: '远端分支不存在' } }),
    ) as unknown as typeof fetch;
    const api = createHttpBugDoctorApi({ fetchImpl: fail });
    await expect(api.updateRequirement('r', { developmentBranch: 'nope' })).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BugDoctorApiError && error.code === 'branch_not_found' && error.message.includes('不存在'),
    );

    const httpFail = vi.fn(async () => new Response('nope', { status: 502 })) as unknown as typeof fetch;
    const api2 = createHttpBugDoctorApi({ fetchImpl: httpFail });
    await expect(api2.getSettings()).rejects.toMatchObject({ code: 'http_502' });
  });

  it('parses SSE snapshot frames and resolves after aborting from the first frame', async () => {
    const encoder = new TextEncoder();
    const fetchImpl = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: {"type":"snapshot","rev":2,"at":"2026-12-23T00:00:00Z","snapshot":{"rev":2}}\n\n'),
          );
          controller.enqueue(encoder.encode(': keep-alive\n\n'));
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }) as unknown as typeof fetch;
    const api = createHttpBugDoctorApi({ fetchImpl });
    const received: number[] = [];
    const controller = new AbortController();
    await api.watchSnapshot(controller.signal, (frame) => {
      received.push(frame.rev);
      controller.abort();
    });
    expect(received).toEqual([2]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls[0]!;
    expect(init.method).toBe('GET');
    expect(init.signal).toBe(controller.signal);
  });
});
