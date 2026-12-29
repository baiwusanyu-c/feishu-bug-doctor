/**
 * feishu-bug-doctor — Host half (Cordis plugin, plain ESM, Node 24).
 *
 * Registers authenticated exact Fetch routes on the DSH connection:
 *   POST /api/feishu-bug-doctor/rpc
 *   GET  /api/feishu-bug-doctor/watch   (SSE: snapshot on connect, on each mutation, heartbeat)
 *
 * The browser calls these same-origin paths; DSH's authenticated `/api` carrier enforces the
 * owner session. On apply we construct the service, load the persisted registry, reconcile
 * interrupted runs and begin the 60s scheduler tick. Everything is registered as effects, so
 * disabling/removing the bundle removes routes, timers and tools.
 */
import { BugDoctorService } from './src/host/service.js';
import { createRpcHandler, createWatchHandler, ROUTES } from './src/host/rpc.js';
import { registerDoctorTools } from './src/host/tools.js';
import { DEFAULT_CONFIG } from './src/host/config.js';

export const name = 'feishu-bug-doctor';
export const inject = ['connection', 'credentials', 'std:timer'];

/**
 * Cordis entry point.
 * @param {object} ctx  Cordis context (connection, credentials, std:timer, optional tools/sessionController)
 * @param {object} [config] patch config (merged with defaults)
 */
export function apply(ctx, config = {}) {
  const service = new BugDoctorService({
    config,
    ctx,
    credentials: ctx?.credentials ?? null,
  });

  // Start loading the registry + reconciling immediately; routes await `service.whenReady()`.
  void service.init().catch((error) => {
    try {
      service.logger?.error?.('[feishu-bug-doctor] init failed', error);
    } catch {
      /* ignore */
    }
  });

  const rpcHandler = createRpcHandler(service);
  const watchHandler = createWatchHandler(service, {
    heartbeatMs: service.config.watchHeartbeatMs ?? DEFAULT_CONFIG.watchHeartbeatMs,
  });

  // RPC route (buffered JSON request body).
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTES.rpc,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: rpcHandler,
      }),
    'feishu-bug-doctor: POST /api/feishu-bug-doctor/rpc',
  );

  // SSE watch route (the route table requires requestBody even for GET; it is unused).
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTES.watch,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: watchHandler,
      }),
    'feishu-bug-doctor: GET /api/feishu-bug-doctor/watch (SSE)',
  );

  // Scheduler tick every 60s; the disposer clears the interval.
  // DSH 0.4 moved the timer service from `timer` to `std:timer` (ctx.get is the supported accessor).
  const timer = ctx.get?.('std:timer') ?? ctx.std?.timer;
  if (timer && typeof timer.interval === 'function') {
    ctx.effect(() => {
      const stop = timer.interval(() => {
        void service.tick().catch((error) => {
          try {
            service.logger?.warn?.('[feishu-bug-doctor] scheduler tick failed', error?.message ?? error);
          } catch {
            /* ignore */
          }
        });
      }, service.config.tickIntervalMs ?? 60_000);
      return () => {
        try {
          stop?.();
        } catch {
          /* already cleared */
        }
      };
    }, 'feishu-bug-doctor: scheduler tick (60s)');
  }

  // Optional `doctor_report` / `doctor_status` tools (best effort; no-op if tools is absent).
  const tryRegisterTools = (scope) => {
    try {
      registerDoctorTools(scope, service);
    } catch (error) {
      try {
        service.logger?.warn?.('[feishu-bug-doctor] register tools failed', error?.message ?? error);
      } catch {
        /* ignore */
      }
    }
  };
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['tools'], (toolsCtx) => tryRegisterTools(toolsCtx));
    } else if (ctx.tools) {
      tryRegisterTools(ctx);
    }
  } catch {
    /* optional tools service unavailable */
  }

  // Clear watcher subscriptions when the plugin unloads.
  ctx.effect(
    () => () => {
      try {
        service.dispose?.();
      } catch {
        /* ignore */
      }
    },
    'feishu-bug-doctor: dispose service',
  );

  return service;
}

export { BugDoctorService, ROUTES, createRpcHandler, createWatchHandler };
export { DEFAULT_CONFIG } from './src/host/config.js';
