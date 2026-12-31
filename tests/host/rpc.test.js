// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  createRpcHandler,
  createWatchHandler,
  ROUTES,
  RPC_METHODS,
  CONTRACT_METHODS,
  parseSseFrames,
} from '../../src/host/rpc.js';
import { BugDoctorError } from '../../src/host/errors.js';

function makeStubService() {
  const listeners = new Set();
  const calls = [];
  let rev = 1;
  const snapshot = {
    rev: 1,
    generatedAt: '2026-12-23T00:00:00.000Z',
    now: '2026-12-23T00:00:00.000Z',
    projects: [],
    requirements: [],
    triggers: [],
    runs: [],
    bugs: [],
    pendingPool: {},
    pendingSyncedAt: {},
    settings: {
      concurrency: 5,
      selfCheckMaxRounds: 3,
      doctorLogDir: '.doctor-log',
      dataDir: '/tmp/x',
      notifyCard: true,
      credentials: {},
    },
    health: {},
  };
  return {
    calls,
    listenerCount: () => listeners.size,
    getSnapshot: () => structuredClone(snapshot),
    getRev: () => rev,
    whenReady: async () => {},
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit(mutator) {
      mutator(snapshot);
      rev += 1;
      snapshot.rev = rev;
      for (const fn of [...listeners]) fn(structuredClone(snapshot));
    },
    logger: { error() {} },
    async invoke(method, args) {
      calls.push([method, args]);
      if (method === 'getSettings') return structuredClone(snapshot.settings);
      if (method === 'getBug') throw new BugDoctorError('not_found', '缺陷 nope 不存在');
      if (method === 'probeProject') return { path: args[0], toplevel: args[0] };
      if (method === 'addProject') throw new Error('upstream said x-mcp-token: super-secret-token-123');
      throw new BugDoctorError('invalid_args', 'bad args');
    },
  };
}

function rpcRequest(body, method = 'POST') {
  return new Request('http://dsh.internal/api/feishu-bug-doctor/rpc', {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}

describe('RPC route contract', () => {
  it('exposes exactly the 36 contract methods (35 RPC + watchSnapshot) and the two routes', () => {
    expect(RPC_METHODS).toHaveLength(35);
    expect(CONTRACT_METHODS).toHaveLength(36);
    expect(new Set(CONTRACT_METHODS).size).toBe(36);
    expect(CONTRACT_METHODS).toContain('watchSnapshot');
    expect(CONTRACT_METHODS).toContain('refreshProjectBranches');
    expect(ROUTES.rpc).toBe('/api/feishu-bug-doctor/rpc');
    expect(ROUTES.watch).toBe('/api/feishu-bug-doctor/watch');
  });

  it('success => HTTP 200 {ok:true,value}, JSON + no-store headers', async () => {
    const stub = makeStubService();
    const handle = createRpcHandler(stub);
    const res = await handle(rpcRequest({ method: 'getSettings', args: [] }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.value.concurrency).toBe(5);
    expect(stub.calls).toEqual([['getSettings', []]]);
  });

  it('domain error => HTTP 200 {ok:false,error:{code,message}}', async () => {
    const stub = makeStubService();
    const handle = createRpcHandler(stub);
    const res = await handle(rpcRequest({ method: 'getBug', args: ['nope'] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, error: { code: 'not_found', message: '缺陷 nope 不存在' } });
  });

  it('unknown method => HTTP 400 unknown_method; watchSnapshot via RPC => 200 unsupported', async () => {
    const stub = makeStubService();
    const handle = createRpcHandler(stub);
    const unknown = await handle(rpcRequest({ method: 'deleteEverything', args: [] }));
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error.code).toBe('unknown_method');

    const watch = await handle(rpcRequest({ method: 'watchSnapshot', args: [] }));
    expect(watch.status).toBe(200);
    const payload = await watch.json();
    expect(payload.ok).toBe(false);
    expect(payload.error.code).toBe('unsupported');
    expect(stub.calls).toHaveLength(0);
  });

  it('malformed body / missing method / non-array args => HTTP 400 bad_request', async () => {
    const stub = makeStubService();
    const handle = createRpcHandler(stub);
    for (const bad of [
      'not json',
      '[]',
      '{}',
      JSON.stringify({ method: '', args: [] }),
      JSON.stringify({ method: 'getSettings', args: 'x' }),
    ]) {
      const res = await handle(rpcRequest(bad));
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('bad_request');
    }
  });

  it('unexpected errors => HTTP 200 internal, sanitized (no token, no stack)', async () => {
    const stub = makeStubService();
    const logged = [];
    const handle = createRpcHandler(stub, { logger: { error: (...args) => logged.push(args) } });
    const res = await handle(rpcRequest({ method: 'addProject', args: ['D:/x'] }));
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('internal');
    expect(text).not.toContain('super-secret-token-123');
    expect(text).not.toContain('    at '); // no stack frames
    expect(body.error.message).toContain('***');
    expect(logged).toHaveLength(1);
  });

  it('handles a GET to the RPC route as 405 (route table already restricts to POST)', async () => {
    const stub = makeStubService();
    const handle = createRpcHandler(stub);
    const res = await handle(new Request('http://x/api/feishu-bug-doctor/rpc', { method: 'GET' }));
    expect(res.status).toBe(405);
    expect((await res.json()).error.code).toBe('method_not_allowed');
  });
});

function makeFrameReader(reader) {
  const decoder = new TextDecoder();
  let buffer = '';
  return async function nextFrame(predicate = () => true, timeoutMs = 3000) {
    const started = Date.now();
    for (;;) {
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        let frame;
        try {
          frame = JSON.parse(data);
        } catch {
          continue;
        }
        if (predicate(frame)) return frame;
      }
      if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for SSE frame');
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  };
}

describe('SSE watch route', () => {
  it('sends an immediate snapshot, pushes on mutation, sends heartbeat, closes on abort', async () => {
    const stub = makeStubService();
    const handle = createWatchHandler(stub, { heartbeatMs: 30 });
    const ac = new AbortController();
    const res = await handle(new Request('http://x/api/feishu-bug-doctor/watch', { signal: ac.signal }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toContain('no-cache');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(res.body).toBeTruthy();

    const reader = res.body.getReader();
    const nextFrame = makeFrameReader(reader);
    const first = await nextFrame((f) => f.type === 'snapshot');
    expect(first.rev).toBe(1);
    expect(first.snapshot.projects).toEqual([]);
    expect(typeof first.at).toBe('string');
    expect(stub.listenerCount()).toBe(1);

    stub.emit((snap) => snap.bugs.push({ bugKey: 'p:1', bugId: '1' }));
    const second = await nextFrame((f) => f.type === 'snapshot' && f.rev === 2);
    expect(second.snapshot.bugs).toHaveLength(1);
    expect(second.rev).toBe(2);

    const heartbeat = await nextFrame((f) => f.type === 'heartbeat');
    expect(heartbeat.rev).toBe(2);

    ac.abort();
    const tail = await nextFrame(() => true, 2000).catch(() => null);
    // after abort the stream closes (reader may resolve done/null or the pending frame is null)
    expect(tail === null || tail === undefined || tail.type !== 'snapshot').toBe(true);
    // allow the abort listener a tick to unsubscribe
    await new Promise((r) => setTimeout(r, 20));
    expect(stub.listenerCount()).toBe(0);
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
  });

  it('supports multiple concurrent watchers; all receive each mutation', async () => {
    const stub = makeStubService();
    const handle = createWatchHandler(stub, { heartbeatMs: 5000 });
    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const [r1, r2] = await Promise.all([
      handle(new Request('http://x/api/feishu-bug-doctor/watch', { signal: ac1.signal })),
      handle(new Request('http://x/api/feishu-bug-doctor/watch', { signal: ac2.signal })),
    ]);
    const n1 = makeFrameReader(r1.body.getReader());
    const n2 = makeFrameReader(r2.body.getReader());
    const [f1, f2] = await Promise.all([n1((f) => f.type === 'snapshot'), n2((f) => f.type === 'snapshot')]);
    expect(f1.rev).toBe(1);
    expect(f2.rev).toBe(1);
    expect(stub.listenerCount()).toBe(2);

    stub.emit((snap) => snap.runs.push({ runKey: 'r1' }));
    const [g1, g2] = await Promise.all([
      n1((f) => f.type === 'snapshot' && f.rev === 2),
      n2((f) => f.type === 'snapshot' && f.rev === 2),
    ]);
    expect(g1.snapshot.runs).toHaveLength(1);
    expect(g2.snapshot.runs).toHaveLength(1);

    ac1.abort();
    await new Promise((r) => setTimeout(r, 20));
    expect(stub.listenerCount()).toBe(1);
    stub.emit((snap) => snap.runs.push({ runKey: 'r2' }));
    const g2b = await n2((f) => f.type === 'snapshot' && f.rev === 3);
    expect(g2b.snapshot.runs).toHaveLength(2);
    ac2.abort();
    await new Promise((r) => setTimeout(r, 20));
    expect(stub.listenerCount()).toBe(0);
  });

  it('does not throw when a watcher unsubscribes mid-broadcast', async () => {
    const stub = makeStubService();
    const handle = createWatchHandler(stub, { heartbeatMs: 5000 });
    const ac = new AbortController();
    const res = await handle(new Request('http://x/api/feishu-bug-doctor/watch', { signal: ac.signal }));
    const reader = res.body.getReader();
    const nextFrame = makeFrameReader(reader);
    await nextFrame((f) => f.type === 'snapshot');
    ac.abort();
    await new Promise((r) => setTimeout(r, 20));
    expect(() => stub.emit((snap) => snap.runs.push({ runKey: 'x' }))).not.toThrow();
    expect(stub.listenerCount()).toBe(0);
    await reader.cancel().catch(() => {});
  });

  it('parseSseFrames parses concatenated data frames', () => {
    const text = 'data: {"type":"snapshot","rev":1}\n\ndata: {"type":"heartbeat","rev":1}\n\n';
    expect(parseSseFrames(text).map((f) => f.type)).toEqual(['snapshot', 'heartbeat']);
    expect(parseSseFrames('garbage')).toEqual([]);
  });
});
