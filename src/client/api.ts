import {
  type AcceptResult,
  type Bug,
  type BugDoctorApi,
  BugDoctorApiError,
  type CleanupResult,
  type CredentialKind,
  type DoctorLogResult,
  type ListBugsFilter,
  type ListRunsResult,
  type LoadRunsQuery,
  type Project,
  type ProjectProbe,
  type RefreshPendingResult,
  type RemoteRequirement,
  type Requirement,
  type RunSummary,
  type SettingsPatch,
  type SettingsView,
  type Snapshot,
  type SnapshotFrame,
  type StartFixResult,
  type StorageMode,
  type Trigger,
  type TriggerInput,
  type UpdateRequirementInput,
  type VerifyResult,
} from './types';
import { createTranslator } from './i18n';
import { serializeFeedbackFiles } from './lib/feedbackAttachments';

const DEFAULT_BASE = '/api/feishu-bug-doctor';

interface RpcEnvelope {
  ok: boolean;
  value?: unknown;
  error?: { code?: string; message?: string };
}

export interface HttpBugDoctorApiOptions {
  basePath?: string;
  fetchImpl?: typeof fetch;
  /** DSH's bound translator; defaults to the bundle's Chinese source copy. */
  translate?: (key: string, params?: Record<string, unknown>) => string;
}

function abortError(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function parseSseChunk(buffer: string, onData: (payload: string) => void): string {
  const normalized = buffer.replace(/\r\n/g, '\n');
  let start = 0;
  let index = normalized.indexOf('\n\n', start);
  while (index !== -1) {
    const block = normalized.slice(start, index);
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length > 0) onData(dataLines.join('\n'));
    start = index + 2;
    index = normalized.indexOf('\n\n', start);
  }
  return normalized.slice(start);
}

/**
 * Client transport used by the DSH plugin. Every one of the 36 methods is an authenticated
 * same-origin Host Fetch call; `watchSnapshot` consumes the Host's push stream (SSE) and
 * reconnects with capped backoff when the carrier drops. The method names and payloads are
 * exactly those of the UI↔Host contract in docs/02 §6.
 */
export function createHttpBugDoctorApi(options: HttpBugDoctorApiOptions = {}): BugDoctorApi {
  const base = (options.basePath ?? DEFAULT_BASE).replace(/\/$/, '');
  const fetchImpl = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const zh = createTranslator('zh');
  const translate =
    options.translate ??
    ((key: string, params?: Record<string, unknown>) => zh(key as Parameters<typeof zh>[0], params));

  async function call<T>(method: string, args: unknown[] = [], signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ method, args }),
        credentials: 'same-origin',
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new BugDoctorApiError('network', error instanceof Error ? error.message : String(error));
    }
    let envelope: RpcEnvelope | null;
    try {
      envelope = (await response.json()) as RpcEnvelope;
    } catch {
      envelope = null;
    }
    if (!response.ok) {
      const error = envelope?.error;
      throw new BugDoctorApiError(
        error?.code ?? `http_${response.status}`,
        error?.message ?? translate('Host 返回 HTTP {status}', { status: response.status }),
      );
    }
    if (!envelope || envelope.ok !== true) {
      throw new BugDoctorApiError(
        envelope?.error?.code ?? 'rpc_failed',
        envelope?.error?.message ?? translate('Host RPC 返回了无法识别的结果'),
      );
    }
    return envelope.value as T;
  }

  async function consumeSnapshotStream(
    body: ReadableStream<Uint8Array>,
    signal: AbortSignal,
    onFrame: (frame: SnapshotFrame) => void,
  ): Promise<boolean> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let received = false;
    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer = parseSseChunk(buffer + decoder.decode(value, { stream: true }), (data) => {
          try {
            const frame = JSON.parse(data) as SnapshotFrame;
            if (frame && (frame.type === 'snapshot' || frame.type === 'heartbeat')) {
              received = true;
              onFrame(frame);
            }
          } catch {
            // Ignore a malformed keep-alive; the next snapshot frame will re-sync the view.
          }
        });
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // already released by abort
      }
    }
    return received;
  }

  return {
    async watchSnapshot(signal, onFrame) {
      let attempt = 0;
      let everReceived = false;
      while (!signal.aborted) {
        try {
          const response = await fetchImpl(`${base}/watch`, {
            method: 'GET',
            headers: { accept: 'text/event-stream', 'cache-control': 'no-cache' },
            credentials: 'same-origin',
            cache: 'no-store',
            signal,
          });
          if (!response.ok) {
            throw new Error(`watch route returned HTTP ${response.status}`);
          }
          if (!response.body) throw new Error('watch route returned no stream');
          attempt = 0;
          const gotFrame = await consumeSnapshotStream(response.body, signal, (frame) => {
            everReceived = true;
            onFrame(frame);
          });
          if (gotFrame) everReceived = true;
          if (signal.aborted) break;
          // Normal end means the Host restarted or the carrier closed; reconnect after a short gap.
          if (!everReceived) attempt += 1;
          await sleep(guestDelay(attempt), signal);
        } catch (error) {
          if (signal.aborted) break;
          attempt += 1;
          if (!everReceived && attempt >= 4) {
            throw new BugDoctorApiError(
              'stream_unavailable',
              translate('无法连接 Host 实时流：{error}', {
                error: error instanceof Error ? error.message : String(error),
              }),
            );
          }
          await sleep(guestDelay(attempt), signal).catch(() => undefined);
        }
      }
    },

    probeProject: (path) => call<ProjectProbe>('probeProject', [path]),
    addProject: (path, title) => call<Project>('addProject', [path, title]),
    refreshProjectBranches: (projectId) => call<Project>('refreshProjectBranches', [projectId]),
    removeProject: async (id) => {
      await call<void>('removeProject', [id]);
    },
    updateProjectConfig: (id, patch) => call<Project>('updateProjectConfig', [id, patch]),

    listRequirements: (projectId) => call<Requirement[]>('listRequirements', [projectId]),
    importRequirement: (projectId, input) => call<Requirement>('importRequirement', [projectId, input]),
    loadMyRequirements: (projectId) => call<RemoteRequirement[]>('loadMyRequirements', [projectId]),
    removeRequirement: async (id) => {
      await call<void>('removeRequirement', [id]);
    },
    updateRequirement: (id, input: UpdateRequirementInput) => call<Requirement>('updateRequirement', [id, input]),

    upsertTrigger: (reqId, trigger: TriggerInput & { id?: string }) => call<Trigger>('upsertTrigger', [reqId, trigger]),
    deleteTrigger: async (id) => {
      await call<void>('deleteTrigger', [id]);
    },
    toggleTrigger: (id, on) => call<Trigger>('toggleTrigger', [id, on]),

    refreshPending: (reqId) => call<RefreshPendingResult>('refreshPending', [reqId]),

    listRuns: (query?: LoadRunsQuery) => call<ListRunsResult>('listRuns', [query ?? {}]),
    getRun: (runKey) => call<RunSummary>('getRun', [runKey]),
    listBugs: (filter?: ListBugsFilter) => call<Bug[]>('listBugs', [filter ?? {}]),
    getBug: (bugKey) => call<Bug>('getBug', [bugKey]),

    startManualFix: (bugKey, note?: string, selfCheckPrompt?: string) =>
      call<StartFixResult>('startManualFix', [bugKey, note, selfCheckPrompt]),
    abortFix: async (bugKey) => {
      await call<void>('abortFix', [bugKey]);
    },
    cleanupWorktree: (bugKey) => call<CleanupResult>('cleanupWorktree', [bugKey]),

    accept: (bugKey) => call<AcceptResult>('accept', [bugKey]),
    reject: async (bugKey, feedback, selfCheckPrompt?: string, files?: File[]) => {
      let attachments;
      try {
        attachments = await serializeFeedbackFiles(files);
      } catch (error) {
        throw new BugDoctorApiError('attachment_invalid', error instanceof Error ? error.message : String(error));
      }
      const args: unknown[] = [bugKey, feedback, selfCheckPrompt];
      if (attachments.length) args.push(attachments);
      return call<Bug>('reject', args);
    },
    addSupplement: async (bugKey, note, selfCheckPrompt?: string, files?: File[]) => {
      let attachments;
      try {
        attachments = await serializeFeedbackFiles(files);
      } catch (error) {
        throw new BugDoctorApiError('attachment_invalid', error instanceof Error ? error.message : String(error));
      }
      const args: unknown[] = [bugKey, note, selfCheckPrompt];
      if (attachments.length) args.push(attachments);
      return call<Bug>('addSupplement', args);
    },
    setIgnore: (bugKey, on) => call<Bug>('setIgnore', [bugKey, on]),

    getSettings: () => call<SettingsView>('getSettings'),
    setSettings: (patch: SettingsPatch) => call<SettingsView>('setSettings', [patch]),
    saveCredential: (kind: CredentialKind, value: string, storageMode: StorageMode, filePath?: string) =>
      call<SettingsView>('saveCredential', [kind, value, storageMode, filePath]),
    clearCredential: (kind) => call<SettingsView>('clearCredential', [kind]),
    importFeishuTokenFromGlobal: () => call<VerifyResult>('importFeishuTokenFromGlobal'),
    verifyFeishu: () => call<VerifyResult>('verifyFeishu'),
    verifyCodeup: (projectId?: string) => call<VerifyResult>('verifyCodeup', [projectId]),
    verifyGithub: (projectId?: string) => call<VerifyResult>('verifyGithub', [projectId]),
    sendTestNotify: () => call<VerifyResult>('sendTestNotify'),
    readDoctorLog: (projectId, relPath) => call<DoctorLogResult>('readDoctorLog', [projectId, relPath]),
  };
}

function guestDelay(attempt: number): number {
  return Math.min(8_000, 400 * 2 ** Math.min(attempt, 5)) + Math.floor(Math.random() * 200);
}

/** Read a snapshot once for non-streaming surfaces (e.g. the sidebar trailing badge). */
export function readSnapshotViaRpc(api: BugDoctorApi): Promise<Snapshot> {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    let settled = false;
    void Promise.resolve(
      api.watchSnapshot(controller.signal, (frame) => {
        if (!settled && frame.type === 'snapshot' && frame.snapshot) {
          settled = true;
          controller.abort();
          resolve(frame.snapshot);
        }
      }),
    ).catch((error: unknown) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}
