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
import fs from 'node:fs/promises';
import { randomRequestId } from '../util/ids.js';
import { formatBytes } from '../feedback-attachments.js';

/**
 * Reuse the bug's DSH session for rework / continue-fix. Only once a bug has been reworked
 * more than this many times do we fork the previous session into a fresh branch instead of
 * appending even more turns to the same conversation.
 */
export const SESSION_FORK_AFTER_REWORKS = 10;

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

function extractSessionId(value) {
  return String(value?.sessionId ?? value?.session_id ?? value?.value?.sessionId ?? value?.id ?? '').trim();
}

async function* streamOnce(bytes) {
  yield new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function receiptIdOf(result) {
  const id = result?.receiptId ?? result?.receipt?.receiptId ?? '';
  return String(id ?? '').trim();
}

/**
 * Deterministic, bug-id-first session title. Rework reuses the same conversation, so the title
 * deliberately has no rework marker and never changes between attempts.
 */
export function buildBugSessionTitle(bug) {
  const bugId = String(bug?.bugId ?? '').trim();
  const title = String(bug?.title ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!bugId) return title || 'Bug doctor';
  return title ? `#${bugId} · ${title}` : `#${bugId}`;
}

export class DshFixSessionDriver {
  /**
   * @param {object} options
   * @param {() => object|undefined} options.getSessionController  resolves ctx.sessionController lazily
   * @param {() => object|undefined} [options.getWorkspaceRegistry] resolves ctx.workspaceRegistry lazily
   * @param {() => object|undefined} [options.getWorkingDirectory] resolves ctx.workingDirectory lazily
   * @param {() => object|undefined} [options.getFileUploads] resolves ctx.fileUploads lazily
   * @param {import('../report.js').ReportStore} options.reportStore
   * @param {string} [options.timeZone]
   * @param {number} [options.waitTimeoutMs]  per-wait poll window (loops until idle)
   * @param {number} [options.maxInputRounds] how many `input-required` polls before giving up
   * @param {number} [options.forkAfterReworks] fork the reused session after this many reworks
   * @param {object} [options.logger]
   */
  constructor({
    getSessionController,
    getWorkspaceRegistry,
    getWorkingDirectory,
    getFileUploads,
    reportStore,
    timeZone = 'Asia/Shanghai',
    waitTimeoutMs = 60_000,
    maxInputRounds = 5,
    inputRetryDelayMs = 2_000,
    forkAfterReworks = SESSION_FORK_AFTER_REWORKS,
    logger = null,
  } = {}) {
    this.getSessionController = getSessionController ?? (() => undefined);
    this.getWorkspaceRegistry = getWorkspaceRegistry ?? (() => undefined);
    this.getWorkingDirectory = getWorkingDirectory ?? (() => undefined);
    this.getFileUploads = getFileUploads ?? (() => undefined);
    this.reportStore = reportStore;
    this.timeZone = timeZone;
    this.waitTimeoutMs = waitTimeoutMs;
    this.maxInputRounds = maxInputRounds;
    this.inputRetryDelayMs = inputRetryDelayMs;
    this.forkAfterReworks = forkAfterReworks;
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

  async _resolveAgent(controller, sessionId) {
    if (!sessionId || typeof controller.resolveAgent !== 'function') return null;
    try {
      const resolved = await controller.resolveAgent(sessionId);
      return resolved?.agent ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Keep an existing session pointed at this bug's worktree. Reused sessions already live in the
   * project workspace; setting the projected working directory again is idempotent and protects
   * against a stale/moved worktree. A deployment without the workingDirectory service can still
   * reuse sessions (their cwd was the worktree when they were created).
   */
  async _bindWorkingDirectory(agent, worktree, signal) {
    const workingDirectory = this._service(this.getWorkingDirectory);
    if (!workingDirectory || typeof workingDirectory.set !== 'function') return true;
    try {
      await workingDirectory.set(agent, worktree, signal);
      return true;
    } catch {
      if (signal?.aborted) throw abortError();
      return false;
    }
  }

  /** Best-effort stable title; the title service may not be mounted in every profile. */
  async _renameSession(controller, sessionId, title) {
    if (!title || typeof controller.rename !== 'function') return false;
    try {
      await controller.rename({ sessionId, title });
      return true;
    } catch (error) {
      try {
        this.logger?.warn?.(
          `feishu-bug-doctor: 会话标题设置失败（不影响修复）：${error instanceof Error ? error.message : String(error)}`,
        );
      } catch {
        /* logging is best effort */
      }
      return false;
    }
  }

  /**
   * Forward feedback attachments through the official DSH attachment pipeline:
   *   - image → ctx.fileUploads.uploadImageStream (falls back to uploadStream as a normal file)
   *   - other → ctx.fileUploads.uploadStream
   * Receipts become `{ type: 'file', receiptId }` content parts appended after the text part.
   * Any attachment that cannot be uploaded (service missing / upload error / read error) is left
   * for the runner to reference by absolute local path in the prompt text.
   */
  async _deliverAttachments({ sessionId, attachments, signal }) {
    const list = Array.isArray(attachments) ? attachments : [];
    const contentParts = [];
    const native = [];
    const fallback = [];
    const fallbackDetails = [];
    if (!list.length) {
      return {
        contentParts,
        fallbackSection: '',
        delivery: { mode: 'none', total: 0, nativeCount: 0, fallbackCount: 0, native: [], fallback: [] },
      };
    }
    const fileUploads = this._service(this.getFileUploads);
    const canUpload = Boolean(fileUploads && typeof fileUploads.uploadStream === 'function');
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const filePath = typeof raw.path === 'string' ? raw.path.trim() : '';
      const name =
        String(raw.name ?? '').trim() || (filePath ? filePath.split(/[\\/]/).filter(Boolean).pop() : '') || '附件';
      const mediaType = String(raw.mediaType || 'application/octet-stream').trim() || 'application/octet-stream';
      const kind = raw.kind === 'image' ? 'image' : 'file';
      const size = Number.isFinite(Number(raw.size)) ? Number(raw.size) : 0;
      const base = { name, mediaType, kind, path: filePath, size };
      const fail = (reason) => {
        fallback.push(base);
        fallbackDetails.push({ ...base, reason: String(reason || '上传失败') });
      };
      if (!filePath) {
        fail('缺少本地文件路径');
        continue;
      }
      let bytes;
      try {
        bytes = await fs.readFile(filePath);
      } catch (error) {
        if (signal?.aborted) throw abortError();
        fail(error instanceof Error ? error.message : String(error));
        continue;
      }
      if (signal?.aborted) throw abortError();
      const upload = async (mode) => {
        if (mode === 'image') {
          if (!fileUploads || typeof fileUploads.uploadImageStream !== 'function') {
            throw new Error('uploadImageStream 不可用');
          }
          return fileUploads.uploadImageStream({
            sessionId,
            data: streamOnce(bytes),
            mediaType,
            name,
            signal,
          });
        }
        if (!fileUploads || typeof fileUploads.uploadStream !== 'function') {
          throw new Error('uploadStream 不可用');
        }
        return fileUploads.uploadStream({ sessionId, data: streamOnce(bytes), name, signal });
      };
      let receiptId = '';
      let lastError = null;
      const tryUpload = async (mode) => {
        try {
          receiptId = receiptIdOf(await upload(mode));
          if (!receiptId) {
            lastError = new Error('上传服务未返回 receiptId');
            receiptId = '';
          }
        } catch (error) {
          if (signal?.aborted) throw abortError();
          lastError = error;
          receiptId = '';
        }
      };
      if (kind === 'image') {
        await tryUpload('image');
        if (!receiptId && canUpload) await tryUpload('file');
      } else if (!canUpload) {
        lastError = new Error('DSH fileUploads 服务不可用');
      } else {
        await tryUpload('file');
      }
      if (receiptId) {
        native.push(base);
        contentParts.push({ type: 'file', receiptId });
      } else {
        fail(lastError instanceof Error ? lastError.message : (lastError ?? '上传失败'));
      }
    }
    const fallbackSection = fallbackDetails.length
      ? [
          '## 反馈附件（本地路径兜底）',
          '',
          '会话原生附件转发不可用或上传失败，以下反馈附件已保存在本机，请直接读取对应文件：',
          ...fallbackDetails.map(
            (item) =>
              `- \`${String(item.name).replace(/[`\r\n]+/g, ' ')}\`（${item.mediaType}，${formatBytes(item.size)}）：\`${item.path}\``,
          ),
        ].join('\n')
      : '';
    const allPathsSection = list.length
      ? [
          '## 反馈附件（本地路径）',
          '',
          '原生会话附件未能被接收，以下反馈附件已保存在本机，请直接读取对应文件：',
          ...list.map((item) => {
            const raw = item && typeof item === 'object' ? item : {};
            const name = String(raw.name ?? '未命名附件').replace(/[`\r\n]+/g, ' ');
            const mediaType = String(raw.mediaType || 'application/octet-stream');
            const size = Number.isFinite(Number(raw.size)) ? formatBytes(Number(raw.size)) : '未知大小';
            const filePath = typeof raw.path === 'string' ? raw.path.trim() : '';
            return `- \`${name}\`（${mediaType}，${size}）：\`${filePath || '缺少本地文件路径'}\``;
          }),
        ].join('\n')
      : '';
    const mode = fallback.length === 0 ? (native.length ? 'native' : 'none') : native.length ? 'mixed' : 'fallback';
    return {
      contentParts,
      fallbackSection,
      allPathsSection,
      delivery: {
        mode,
        total: native.length + fallback.length,
        nativeCount: native.length,
        fallbackCount: fallback.length,
        native: native.map((item) => item.name),
        fallback: fallback.map((item) => item.name),
        ...(fallbackDetails.length
          ? { fallbackReasons: fallbackDetails.map((item) => ({ name: item.name, reason: item.reason })) }
          : {}),
      },
    };
  }

  /**
   * For rework / continue-fix (and an automatic retry of a bug that already has a session),
   * reuse the bug's existing DSH session. Once the bug has been reworked more than
   * `forkAfterReworks` times, fork the previous session first (same event history prefix, new
   * session id) and keep working in the fork. Any failure in reuse/fork falls back to a freshly
   * created session, so a lost/archived session never blocks a retry.
   */
  async _reuseOrForkSession({ controller, bug, worktree, priorSessionId, signal }) {
    if (!priorSessionId) return null;
    const reworkCount = Number(bug?.reworkCount ?? 0);
    if (reworkCount > this.forkAfterReworks && typeof controller.fork === 'function') {
      try {
        const forked = await controller.fork({ sessionId: priorSessionId });
        const forkedId = extractSessionId(forked);
        if (forkedId) {
          const agent = await this._resolveAgent(controller, forkedId);
          if (agent && (await this._bindWorkingDirectory(agent, worktree, signal))) {
            return { sessionId: forkedId, sessionReused: false, sessionForked: true, forkedFrom: priorSessionId };
          }
          // A fork without a bound agent must not receive the prompt in the wrong directory.
          try {
            if (typeof controller.cancel === 'function') await controller.cancel({ sessionId: forkedId });
          } catch {
            /* best effort */
          }
        }
      } catch (error) {
        if (signal?.aborted) throw abortError();
        try {
          this.logger?.warn?.(
            `feishu-bug-doctor: 返工会话分叉失败，回退复用原会话：${error instanceof Error ? error.message : String(error)}`,
          );
        } catch {
          /* logging is best effort */
        }
      }
    }
    const agent = await this._resolveAgent(controller, priorSessionId);
    if (agent && (await this._bindWorkingDirectory(agent, worktree, signal))) {
      return { sessionId: priorSessionId, sessionReused: true, sessionForked: false, forkedFrom: null };
    }
    return null;
  }

  /** Create a session in the project workspace (then move it to the worktree), or fall back to cwd. */
  async _createSession({ controller, project, worktree, signal }) {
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
        const boundId = extractSessionId(created);
        if (!boundId) throw new Error('DSH sessionController.create 未返回 sessionId');
        const resolved = await controller.resolveAgent(boundId);
        const agent = resolved?.agent;
        if (!agent) throw new Error('DSH 无法解析刚创建的会话 Agent');
        await workingDirectory.set(agent, worktree, signal);
      } catch {
        // Never run the fix prompt in the project root: cancel the half-bound session and fall
        // back to creating a plain cwd=worktree session.
        try {
          const failedId = extractSessionId(created);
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
    const sessionId = extractSessionId(created);
    if (!sessionId) throw new Error('DSH sessionController.create 未返回 sessionId');
    return sessionId;
  }

  /**
   * Reuse (or create/fork) the DSH session in the worktree, prompt it and wait for idle.
   * @returns {Promise<{sessionId:string, sessionReused:boolean, sessionForked:boolean, forkedFrom:string|null, outcome:string|null, report:object|null, fixSummary:string, selfCheck:object|null, reasonCode:string|null, reason:string|null, evidence:any, delivery:object}>}
   */
  async launch({
    bug,
    project,
    worktree,
    prompt,
    signal,
    onSession,
    mode = 'first-fix',
    sessionId,
    attachments = [],
  } = {}) {
    const controller = this._controller();
    if (!worktree) throw new FixSessionUnavailableError('缺少 worktree，无法创建修复会话');
    if (signal?.aborted) throw abortError();
    const controllerSignal = signal ?? new AbortController().signal;

    const priorSessionId = String(sessionId ?? bug?.sessionId ?? '').trim();
    const isMergeConflict = mode === 'merge-conflict';
    const reused = isMergeConflict
      ? null
      : await this._reuseOrForkSession({
          controller,
          bug,
          worktree,
          priorSessionId,
          signal: controllerSignal,
        });
    let resolvedSessionId;
    let sessionReused = false;
    let sessionForked = false;
    let forkedFrom = null;
    if (reused) {
      resolvedSessionId = reused.sessionId;
      sessionReused = reused.sessionReused;
      sessionForked = reused.sessionForked;
      forkedFrom = reused.forkedFrom;
    } else {
      resolvedSessionId = await this._createSession({
        controller,
        project,
        worktree,
        signal: controllerSignal,
      });
    }
    // A stable bug-id title is set explicitly (before the prompt) so auto title generation cannot
    // replace it with a generic summary; reusing a session keeps the same name without a rework tag.
    // Merge-conflict sessions stay untouched so they do not overwrite the bug's fix-session title.
    if (!isMergeConflict) await this._renameSession(controller, resolvedSessionId, buildBugSessionTitle(bug));

    if (typeof onSession === 'function') {
      try {
        await onSession(resolvedSessionId);
      } catch {
        /* progress callback errors must not break the session */
      }
    }
    // Upload feedback attachments against the final session id (after reuse/fork/create), then
    // append their receipts after the text part. Failures degrade to local paths in the text.
    const attachmentDelivery = await this._deliverAttachments({
      sessionId: resolvedSessionId,
      attachments,
      signal: controllerSignal,
    });
    const promptText = attachmentDelivery.fallbackSection
      ? `${String(prompt ?? '')}${String(prompt ?? '').trim() ? '\n\n' : ''}${attachmentDelivery.fallbackSection}`
      : String(prompt ?? '');
    const submitPrompt = async (content) =>
      controller.prompt(
        {
          requestId: randomRequestId(),
          sessionId: resolvedSessionId,
          mode: 'queue',
          content,
          clientTimeZone: this.timeZone,
        },
        controllerSignal,
      );
    try {
      await submitPrompt([{ type: 'text', text: promptText }, ...attachmentDelivery.contentParts]);
    } catch (error) {
      if (controllerSignal.aborted) throw abortError();
      // A model without image input rejects the whole prompt with session/attachment-invalid
      // before anything is queued. Retry once as text + local attachment paths so the rework
      // still reaches the conversation instead of failing the run.
      const attachmentRejected =
        error?.code === 'session/attachment-invalid' || /attachment-invalid/i.test(String(error?.message ?? ''));
      if (attachmentDelivery.contentParts.length > 0 && attachmentRejected && attachmentDelivery.allPathsSection) {
        const retryText = `${promptText}${promptText.trim() ? '\n\n' : ''}${attachmentDelivery.allPathsSection}`;
        try {
          await submitPrompt([{ type: 'text', text: retryText }]);
        } catch (retryError) {
          if (controllerSignal.aborted) throw abortError();
          throw new Error(
            `提交修复提示词失败：${retryError instanceof Error ? retryError.message : String(retryError)}`,
            {
              cause: retryError,
            },
          );
        }
        const delivery = attachmentDelivery.delivery;
        delivery.mode = 'fallback';
        delivery.native = [];
        delivery.fallback = (Array.isArray(attachments) ? attachments : []).map((item) =>
          String(item?.name ?? '未命名附件'),
        );
        delivery.nativeCount = 0;
        delivery.fallbackCount = delivery.total;
        attachmentDelivery.fallbackSection = attachmentDelivery.allPathsSection;
      } else {
        throw new Error(`提交修复提示词失败：${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
    }

    // Wait for quiescence. A session with no timeout (D9) may take a long time; we loop on
    // `timeout` polls until idle, or until the runner aborts (UI "终止本次诊治" / cancel).
    let inputRounds = 0;
    for (;;) {
      if (controllerSignal.aborted) throw abortError();
      let result;
      try {
        result = await controller.wait(
          { sessionId: resolvedSessionId, timeoutMs: this.waitTimeoutMs, maxMessages: 30 },
          controllerSignal,
        );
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
            sessionId: resolvedSessionId,
            sessionReused,
            sessionForked,
            forkedFrom,
            outcome: 'not_completed',
            report,
            fixSummary: report?.fixSummary ?? '',
            selfCheck: report?.selfCheck ?? null,
            reasonCode: 'other',
            reason: '修复会话在等待人工审批/输入，已安全结束本次等待（未自动拒绝；可在 UI 重试或人工介入）',
            evidence: null,
            delivery: attachmentDelivery.delivery,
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
      sessionId: resolvedSessionId,
      sessionReused,
      sessionForked,
      forkedFrom,
      outcome: report?.outcome ?? null,
      report,
      fixSummary: report?.fixSummary ?? '',
      selfCheck: report?.selfCheck ?? null,
      reasonCode: report?.reasonCode ?? null,
      reason: report?.reason ?? null,
      evidence: report?.evidence ?? null,
      delivery: attachmentDelivery.delivery,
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
