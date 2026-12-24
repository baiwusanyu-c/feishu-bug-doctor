/**
 * Stage 1/2 — fix session driver.
 *
 * `FixSessionDriver` is the injectable seam used by tests. The default implementation uses the
 * DSH `sessionController` service (verified API, cordis_inspect 2026-12-23):
 *   create({cwd}) -> {sessionId}
 *   prompt({requestId, sessionId, mode:'queue', content:[{type:'text', text}], clientTimeZone}, signal)
 *   wait({sessionId, timeoutMs}, signal) -> {reason:'idle'|'input-required'|'timeout', state, output}
 *   cancel({sessionId}) -> {accepted:true}
 *   resolveAgent(sessionId) -> {agent} | {error}
 *
 * The fix session is prompt-driven; results come back through the `doctor_report` tool. If the
 * service is missing (or no session controller is wired), `launch` throws
 * FixSessionUnavailableError and the runner records a clear `not_completed` — it never crashes.
 */
import { randomRequestId } from '../util/ids.js';

export class FixSessionUnavailableError extends Error {
  constructor(message = 'DSH sessionController 服务不可用，无法启动修复会话') {
    super(message);
    this.name = 'FixSessionUnavailableError';
    this.code = 'fix_session_unavailable';
  }
}

function abortError() {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

export class DshFixSessionDriver {
  /**
   * @param {object} options
   * @param {() => object|undefined} options.getSessionController  resolves ctx.sessionController lazily
   * @param {() => object|undefined} [options.getWorkspaceRegistry] resolves ctx.workspaceRegistry lazily
   * @param {() => object|undefined} [options.getWorkingDirectory] resolves ctx.workingDirectory lazily
   * @param {import('../report.js').ReportStore} options.reportStore
   * @param {string} [options.timeZone]
   * @param {number} [options.waitTimeoutMs]  per-wait poll window (loops until idle)
   * @param {number} [options.maxInputRounds] how many `input-required` polls before giving up
   * @param {object} [options.logger]
   */
  constructor({
    getSessionController,
    getWorkspaceRegistry,
    getWorkingDirectory,
    reportStore,
    timeZone = 'Asia/Shanghai',
    waitTimeoutMs = 60_000,
    maxInputRounds = 5,
    inputRetryDelayMs = 2_000,
    logger = null,
  } = {}) {
    this.getSessionController = getSessionController ?? (() => undefined);
    this.getWorkspaceRegistry = getWorkspaceRegistry ?? (() => undefined);
    this.getWorkingDirectory = getWorkingDirectory ?? (() => undefined);
    this.reportStore = reportStore;
    this.timeZone = timeZone;
    this.waitTimeoutMs = waitTimeoutMs;
    this.maxInputRounds = maxInputRounds;
    this.inputRetryDelayMs = inputRetryDelayMs;
    this.logger = logger;
  }

  _controller() {
    let controller;
    try {
      controller = this.getSessionController();
    } catch {
      controller = undefined;
    }
    if (!controller || typeof controller.create !== 'function' || typeof controller.prompt !== 'function') {
      throw new FixSessionUnavailableError();
    }
    return controller;
  }

  _service(getter) {
    try {
      return getter?.();
    } catch {
      return undefined;
    }
  }

  /**
   * Resolve (or create) the DSH Workspace that owns the requirement's project directory.
   *
   * DSH groups conversations by the immutable Session header `cwd`, and `workspace.attachSession`
   * only accepts a session whose canonical cwd equals the workspace path. Our fix session has to
   * work in the bug worktree, so we cannot create it with `cwd=worktree` and attach it afterwards.
   * Instead: create it against the project workspace (header cwd = project root, attached to the
   * workspace), then move its *working directory* to the worktree via `workingDirectory.set`.
   * The working directory is a Session projection; the header keeps the original project.
   */
  async _projectWorkspace(project) {
    if (!project?.path) return null;
    const registry = this._service(this.getWorkspaceRegistry);
    if (!registry || typeof registry.resolveByPath !== 'function' || typeof registry.create !== 'function') {
      return null;
    }
    try {
      const existing = await registry.resolveByPath(project.path);
      if (existing?.id) return existing;
      const created = await registry.create(project.path, project.title || undefined);
      return created?.id ? created : null;
    } catch {
      return null;
    }
  }

  /**
   * Create a DSH session in the worktree, prompt it with the fix template and wait for idle.
   * @returns {Promise<{sessionId:string, outcome:string|null, report:object|null, fixSummary:string, selfCheck:object|null, reasonCode:string|null, reason:string|null, evidence:any}>}
   */
  async launch({ bug, project, worktree, prompt, signal, onSession } = {}) {
    const controller = this._controller();
    if (!worktree) throw new FixSessionUnavailableError('缺少 worktree，无法创建修复会话');
    if (signal?.aborted) throw abortError();
    const controllerSignal = signal ?? new AbortController().signal;
    // Preferred path: create the conversation in the associated project workspace, then move its
    // working directory into the worktree. If any part of this is unavailable/fails, fall back to
    // the legacy cwd-only session (which DSH shows under “未分组” but still runs in the worktree).
    const workspace = await this._projectWorkspace(project);
    const workingDirectory = this._service(this.getWorkingDirectory);
    const canBindWorkspace =
      Boolean(workspace?.id) &&
      typeof controller.resolveAgent === 'function' &&
      Boolean(workingDirectory) &&
      typeof workingDirectory.set === 'function';

    let created;
    if (canBindWorkspace) {
      try {
        created = await controller.create({ workspaceId: workspace.id });
        const boundId = String(
          created?.sessionId ?? created?.session_id ?? created?.value?.sessionId ?? created?.id ?? '',
        );
        if (!boundId) throw new Error('DSH sessionController.create 未返回 sessionId');
        const resolved = await controller.resolveAgent(boundId);
        const agent = resolved?.agent;
        if (!agent) throw new Error('DSH 无法解析刚创建的会话 Agent');
        await workingDirectory.set(agent, worktree, controllerSignal);
      } catch {
        // Never run the fix prompt in the project root: cancel the half-bound session and fall
        // back to creating a plain cwd=worktree session.
        try {
          const failedId = String(
            created?.sessionId ?? created?.session_id ?? created?.value?.sessionId ?? created?.id ?? '',
          );
          if (failedId && typeof controller.cancel === 'function') await controller.cancel({ sessionId: failedId });
        } catch {
          /* best effort */
        }
        created = undefined;
      }
    }
    if (!created) {
      try {
        created = await controller.create({ cwd: worktree });
      } catch (error) {
        throw new Error(`创建 DSH 修复会话失败：${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
    }
    const sessionId = String(
      created?.sessionId ?? created?.session_id ?? created?.value?.sessionId ?? created?.id ?? '',
    );
    if (!sessionId) throw new Error('DSH sessionController.create 未返回 sessionId');
    if (typeof onSession === 'function') {
      try {
        await onSession(sessionId);
      } catch {
        /* progress callback errors must not break the session */
      }
    }
    try {
      await controller.prompt(
        {
          requestId: randomRequestId(),
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: String(prompt ?? '') }],
          clientTimeZone: this.timeZone,
        },
        controllerSignal,
      );
    } catch (error) {
      if (controllerSignal.aborted) throw abortError();
      throw new Error(`提交修复提示词失败：${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }

    // Wait for quiescence. A session with no timeout (D9) may take a long time; we loop on
    // `timeout` polls until idle, or until the runner aborts (UI "终止本次诊治" / cancel).
    let inputRounds = 0;
    for (;;) {
      if (controllerSignal.aborted) throw abortError();
      let result;
      try {
        result = await controller.wait({ sessionId, timeoutMs: this.waitTimeoutMs, maxMessages: 30 }, controllerSignal);
      } catch (error) {
        if (controllerSignal.aborted) throw abortError();
        throw new Error(`等待修复会话结束失败：${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
      const reason = result?.reason ?? 'idle';
      if (reason === 'timeout') continue;
      if (reason === 'idle') break;
      if (reason === 'input-required') {
        inputRounds += 1;
        if (inputRounds > this.maxInputRounds) {
          const report = this.reportStore?.get?.(bug?.bugId) ?? null;
          return {
            sessionId,
            outcome: 'not_completed',
            report,
            fixSummary: report?.fixSummary ?? '',
            selfCheck: report?.selfCheck ?? null,
            reasonCode: 'other',
            reason: '修复会话在等待人工审批/输入，已安全结束本次等待（未自动拒绝；可在 UI 重试或人工介入）',
            evidence: null,
          };
        }
        await sleep(this.inputRetryDelayMs, controllerSignal);
        continue;
      }
      // Unknown state: stop waiting.
      break;
    }

    const report = this.reportStore?.get?.(String(bug?.bugId ?? '')) ?? null;
    return {
      sessionId,
      outcome: report?.outcome ?? null,
      report,
      fixSummary: report?.fixSummary ?? '',
      selfCheck: report?.selfCheck ?? null,
      reasonCode: report?.reasonCode ?? null,
      reason: report?.reason ?? null,
      evidence: report?.evidence ?? null,
    };
  }

  /** Cancel the running session (best effort). */
  async cancel({ sessionId } = {}) {
    if (!sessionId) return false;
    try {
      const controller = this._controller();
      if (typeof controller.cancel === 'function') {
        await controller.cancel({ sessionId });
        return true;
      }
    } catch {
      /* best effort */
    }
    return false;
  }
}

/** A driver that always throws `FixSessionUnavailableError` — useful in profiles without sessions. */
export class UnavailableFixSessionDriver {
  async launch() {
    throw new FixSessionUnavailableError();
  }

  async cancel() {
    return false;
  }
}

/**
 * Minimal fake driver for tests / smoke scripts: completes immediately with the given report.
 */
export function createScriptedFixSessionDriver(scripts = []) {
  const calls = [];
  let index = 0;
  return {
    calls,
    async launch(input) {
      const script = scripts[index++] ??
        scripts[scripts.length - 1] ?? {
          outcome: 'completed',
          selfCheck: { rounds: 1, passed: true, residual: [] },
          fixSummary: 'scripted',
        };
      calls.push(input);
      if (typeof script.onLaunch === 'function') await script.onLaunch(input);
      return { sessionId: script.sessionId ?? `fake-session-${index}`, ...script };
    },
    async cancel(input) {
      calls.push({ cancel: input });
      return true;
    },
  };
}
