import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DshFixSessionDriver, buildBugSessionTitle } from '../../src/host/phases/fix-session.js';
import { makeTempDir } from './helpers.js';

function makeReport() {
  return {
    outcome: 'completed',
    fixSummary: 'ok',
    selfCheck: { rounds: 1, passed: true, residual: [] },
    reasonCode: null,
    reason: null,
    evidence: null,
  };
}

function makeController(ids = ['session-ws', 'session-cwd']) {
  const queue = [...ids];
  const calls = { create: [], prompt: [], wait: [], cancel: [], resolveAgent: [], fork: [], rename: [] };
  return {
    calls,
    async create(args) {
      calls.create.push(args);
      return { sessionId: queue.shift() ?? `session-${calls.create.length}` };
    },
    async resolveAgent(sessionId) {
      calls.resolveAgent.push(sessionId);
      return { agent: { id: sessionId } };
    },
    async prompt(args) {
      calls.prompt.push(args);
      return { accepted: true };
    },
    async wait(args) {
      calls.wait.push(args);
      return { reason: 'idle', state: {}, output: { records: [] } };
    },
    async cancel(args) {
      calls.cancel.push(args);
      return { accepted: true };
    },
    async fork(args) {
      calls.fork.push(args);
      return { sessionId: 'session-forked' };
    },
    async rename(args) {
      calls.rename.push(args);
      return { title: args.title, seq: 1 };
    },
  };
}

function makeDriver({ controller, workspaceRegistry, workingDirectory, report, fileUploads } = {}) {
  return new DshFixSessionDriver({
    getSessionController: () => controller,
    getWorkspaceRegistry: () => workspaceRegistry,
    getWorkingDirectory: () => workingDirectory,
    getFileUploads: () => fileUploads,
    reportStore: { get: () => report ?? makeReport() },
    waitTimeoutMs: 10,
    inputRetryDelayMs: 1,
  });
}

const project = { id: 'proj-af462de2', title: 'panda-claw-web', path: 'D:/chapanda-project/panda-claw-web' };
const worktree = 'D:/chapanda-project/.fbd-worktrees/panda-claw-web/wt-bug-7240582173';
const bug = { bugId: '7240582173', title: 'CLI 授权状态没有同步变更' };

describe('DshFixSessionDriver — project workspace binding', () => {
  it('creates the session with workspaceId (not cwd), then moves its working directory to the worktree', async () => {
    const controller = makeController();
    const workspaceRegistry = {
      resolveByPath: vi.fn(async (path) => ({ id: 'ws-panda', path, title: 'panda-claw-web' })),
      create: vi.fn(async () => ({ id: 'ws-created' })),
    };
    const workingDirectory = { set: vi.fn(async () => worktree) };
    const onSession = vi.fn();
    const driver = makeDriver({ controller, workspaceRegistry, workingDirectory });

    const result = await driver.launch({
      bug: { bugId: '7240582173' },
      project,
      worktree,
      prompt: 'fix it',
      onSession,
    });

    expect(workspaceRegistry.resolveByPath).toHaveBeenCalledWith(project.path);
    expect(workspaceRegistry.create).not.toHaveBeenCalled();
    expect(controller.calls.create).toEqual([{ workspaceId: 'ws-panda' }]);
    expect(controller.calls.create[0]).not.toHaveProperty('cwd');
    expect(controller.calls.resolveAgent).toEqual(['session-ws']);
    expect(workingDirectory.set).toHaveBeenCalledTimes(1);
    expect(workingDirectory.set.mock.calls[0][0]).toEqual({ id: 'session-ws' });
    expect(workingDirectory.set.mock.calls[0][1]).toBe(worktree);
    expect(controller.calls.cancel).toEqual([]);
    expect(controller.calls.prompt).toHaveLength(1);
    expect(controller.calls.prompt[0].sessionId).toBe('session-ws');
    expect(onSession).toHaveBeenCalledTimes(1);
    expect(onSession).toHaveBeenCalledWith('session-ws');
    expect(result.sessionId).toBe('session-ws');
  });

  it('creates the project workspace when the directory has none yet', async () => {
    const controller = makeController();
    const workspaceRegistry = {
      resolveByPath: vi.fn(async () => undefined),
      create: vi.fn(async () => ({ id: 'ws-new', path: project.path, title: project.title })),
    };
    const workingDirectory = { set: vi.fn(async () => worktree) };
    const driver = makeDriver({ controller, workspaceRegistry, workingDirectory });

    await driver.launch({ bug: { bugId: '1' }, project, worktree, prompt: 'fix' });

    expect(workspaceRegistry.create).toHaveBeenCalledWith(project.path, project.title);
    expect(controller.calls.create).toEqual([{ workspaceId: 'ws-new' }]);
    expect(workingDirectory.set.mock.calls[0][1]).toBe(worktree);
  });

  it('cancels a failed workspace bind and falls back to a cwd=worktree session (never runs in project root)', async () => {
    const controller = makeController(['session-bad', 'session-good']);
    const workspaceRegistry = {
      resolveByPath: vi.fn(async () => ({ id: 'ws-panda' })),
      create: vi.fn(),
    };
    const workingDirectory = {
      set: vi.fn(async () => {
        throw new Error('set refused');
      }),
    };
    const onSession = vi.fn();
    const driver = makeDriver({ controller, workspaceRegistry, workingDirectory });

    const result = await driver.launch({ bug: { bugId: '1' }, project, worktree, prompt: 'fix', onSession });

    expect(controller.calls.create).toEqual([{ workspaceId: 'ws-panda' }, { cwd: worktree }]);
    expect(controller.calls.cancel).toEqual([{ sessionId: 'session-bad' }]);
    expect(controller.calls.resolveAgent).toEqual(['session-bad']);
    expect(controller.calls.prompt).toHaveLength(1);
    expect(controller.calls.prompt[0].sessionId).toBe('session-good');
    expect(onSession).toHaveBeenCalledTimes(1);
    expect(onSession).toHaveBeenCalledWith('session-good');
    expect(result.sessionId).toBe('session-good');
  });

  it('falls back to cwd=worktree when the Agent cannot be resolved (no prompt in the wrong directory)', async () => {
    const controller = makeController(['session-bad', 'session-good']);
    controller.resolveAgent = async (sessionId) => {
      controller.calls.resolveAgent.push(sessionId);
      return { error: { code: 'session/agent-busy' } };
    };
    const workspaceRegistry = { resolveByPath: vi.fn(async () => ({ id: 'ws-panda' })), create: vi.fn() };
    const workingDirectory = { set: vi.fn(async () => worktree) };
    const driver = makeDriver({ controller, workspaceRegistry, workingDirectory });

    await driver.launch({ bug: { bugId: '1' }, project, worktree, prompt: 'fix' });

    expect(workingDirectory.set).not.toHaveBeenCalled();
    expect(controller.calls.cancel).toEqual([{ sessionId: 'session-bad' }]);
    expect(controller.calls.create).toEqual([{ workspaceId: 'ws-panda' }, { cwd: worktree }]);
    expect(controller.calls.prompt[0].sessionId).toBe('session-good');
  });

  it('uses the legacy cwd=worktree path when workspace/working-directory services are unavailable', async () => {
    const controller = makeController();
    const driver = makeDriver({ controller });
    const onSession = vi.fn();

    await driver.launch({ bug: { bugId: '1' }, project, worktree, prompt: 'fix', onSession });

    expect(controller.calls.create).toEqual([{ cwd: worktree }]);
    expect(controller.calls.resolveAgent).toEqual([]);
    expect(controller.calls.prompt[0].sessionId).toBe('session-ws');
    expect(onSession).toHaveBeenCalledWith('session-ws');
  });

  it('uses the legacy path when the project has no path or workspace lookup throws', async () => {
    const controller = makeController();
    const workspaceRegistry = {
      resolveByPath: vi.fn(async () => {
        throw new Error('realpath failed');
      }),
      create: vi.fn(),
    };
    const workingDirectory = { set: vi.fn(async () => worktree) };
    const driver = makeDriver({ controller, workspaceRegistry, workingDirectory });

    await driver.launch({ bug: { bugId: '1' }, project: { ...project, path: '' }, worktree, prompt: 'fix' });
    await driver.launch({ bug: { bugId: '1' }, project, worktree, prompt: 'fix' });

    expect(controller.calls.create).toEqual([{ cwd: worktree }, { cwd: worktree }]);
    expect(workingDirectory.set).not.toHaveBeenCalled();
  });

  it('names a new session after the bug id (no rework marker) and keeps callbacks compatible', async () => {
    const controller = makeController(['session-new']);
    const driver = makeDriver({ controller });
    const onSession = vi.fn();

    const result = await driver.launch({ bug, project, worktree, prompt: 'fix it', onSession });

    expect(controller.calls.rename).toEqual([
      { sessionId: 'session-new', title: '#7240582173 · CLI 授权状态没有同步变更' },
    ]);
    expect(controller.calls.rename[0].title).not.toContain('返工');
    expect(onSession).toHaveBeenCalledWith('session-new');
    expect(result.sessionReused).toBe(false);
    expect(result.sessionForked).toBe(false);
  });
});

describe('DshFixSessionDriver — rework / continue-fix session reuse', () => {
  const oldSessionId = 'session-existing';

  it('reuses the existing session for rework instead of creating a new one', async () => {
    const controller = makeController(['session-should-not-be-created']);
    const workingDirectory = { set: vi.fn(async () => worktree) };
    const driver = makeDriver({ controller, workingDirectory });
    const onSession = vi.fn();

    const result = await driver.launch({
      bug: { ...bug, sessionId: oldSessionId, reworkCount: 1 },
      project,
      worktree,
      prompt: 'rework prompt',
      mode: 'rework',
      sessionId: oldSessionId,
      onSession,
    });

    expect(result.sessionId).toBe(oldSessionId);
    expect(result.sessionReused).toBe(true);
    expect(result.sessionForked).toBe(false);
    expect(controller.calls.create).toEqual([]);
    expect(controller.calls.fork).toEqual([]);
    expect(controller.calls.resolveAgent).toEqual([oldSessionId]);
    expect(workingDirectory.set.mock.calls[0][0]).toEqual({ id: oldSessionId });
    expect(workingDirectory.set.mock.calls[0][1]).toBe(worktree);
    expect(controller.calls.prompt).toHaveLength(1);
    expect(controller.calls.prompt[0].sessionId).toBe(oldSessionId);
    expect(onSession).toHaveBeenCalledWith(oldSessionId);
    // The reused session keeps its stable bug-id title; rework is not added to the name.
    expect(controller.calls.rename).toEqual([
      { sessionId: oldSessionId, title: '#7240582173 · CLI 授权状态没有同步变更' },
    ]);
    expect(controller.calls.rename[0].title).not.toContain('返工');
  });

  it('reuses at exactly 10 reworks and forks only when the count is greater than 10', async () => {
    const atTen = makeController(['never']);
    await makeDriver({ controller: atTen }).launch({
      bug: { ...bug, sessionId: oldSessionId, reworkCount: 10 },
      project,
      worktree,
      prompt: 'rework 10',
      mode: 'rework',
      sessionId: oldSessionId,
    });
    expect(atTen.calls.fork).toEqual([]);
    expect(atTen.calls.create).toEqual([]);
    expect(atTen.calls.prompt[0].sessionId).toBe(oldSessionId);

    const atEleven = makeController(['never']);
    const workingDirectory = { set: vi.fn(async () => worktree) };
    const result = await makeDriver({ controller: atEleven, workingDirectory }).launch({
      bug: { ...bug, sessionId: oldSessionId, reworkCount: 11 },
      project,
      worktree,
      prompt: 'rework 11',
      mode: 'rework',
      sessionId: oldSessionId,
    });
    expect(atEleven.calls.fork).toEqual([{ sessionId: oldSessionId }]);
    expect(atEleven.calls.create).toEqual([]);
    expect(atEleven.calls.prompt[0].sessionId).toBe('session-forked');
    expect(result.sessionId).toBe('session-forked');
    expect(result.sessionForked).toBe(true);
    expect(result.sessionReused).toBe(false);
    expect(result.forkedFrom).toBe(oldSessionId);
    expect(workingDirectory.set.mock.calls[0][0]).toEqual({ id: 'session-forked' });
    expect(workingDirectory.set.mock.calls[0][1]).toBe(worktree);
    expect(atEleven.calls.rename).toEqual([
      { sessionId: 'session-forked', title: '#7240582173 · CLI 授权状态没有同步变更' },
    ]);
  });

  it('reuses the existing session for a non-rework retry (auto rule 7 first-fix / continue-fix)', async () => {
    const controller = makeController(['never']);
    const result = await makeDriver({ controller }).launch({
      bug: { ...bug, sessionId: oldSessionId, reworkCount: 0 },
      project,
      worktree,
      prompt: 'retry after not_completed',
      mode: 'first-fix',
      sessionId: oldSessionId,
    });
    expect(result.sessionReused).toBe(true);
    expect(controller.calls.create).toEqual([]);
    expect(controller.calls.prompt[0].sessionId).toBe(oldSessionId);
  });

  it('falls back to a fresh session when the old session cannot be resolved', async () => {
    const controller = makeController(['session-fallback']);
    controller.resolveAgent = async (sessionId) => {
      controller.calls.resolveAgent.push(sessionId);
      return { error: { code: 'session/not-found' } };
    };
    const driver = makeDriver({ controller });

    const result = await driver.launch({
      bug: { ...bug, sessionId: oldSessionId, reworkCount: 1 },
      project,
      worktree,
      prompt: 'rework',
      mode: 'rework',
      sessionId: oldSessionId,
    });

    expect(result.sessionId).toBe('session-fallback');
    expect(result.sessionReused).toBe(false);
    expect(controller.calls.create).toEqual([{ cwd: worktree }]);
    expect(controller.calls.prompt[0].sessionId).toBe('session-fallback');
  });

  it('falls back to the old session for rework when forking fails', async () => {
    const controller = makeController(['never']);
    controller.fork = async (args) => {
      controller.calls.fork.push(args);
      throw new Error('session/fork-unavailable');
    };
    const result = await makeDriver({ controller }).launch({
      bug: { ...bug, sessionId: oldSessionId, reworkCount: 11 },
      project,
      worktree,
      prompt: 'rework',
      mode: 'rework',
      sessionId: oldSessionId,
    });

    expect(result.sessionId).toBe(oldSessionId);
    expect(result.sessionReused).toBe(true);
    expect(result.sessionForked).toBe(false);
    expect(controller.calls.create).toEqual([]);
    expect(controller.calls.prompt[0].sessionId).toBe(oldSessionId);
  });
});

describe('buildBugSessionTitle', () => {
  it('leads with the bug id, normalizes whitespace, and never adds a rework marker', () => {
    expect(buildBugSessionTitle({ bugId: '7240582173', title: '  CLI  授权\n状态  ' })).toBe(
      '#7240582173 · CLI 授权 状态',
    );
    expect(buildBugSessionTitle({ bugId: '7240582173' })).toBe('#7240582173');
    expect(buildBugSessionTitle({ bugId: '1', title: 'x', reworkCount: 20 })).not.toContain('返工');
  });
});

async function collectUpload(iterable) {
  const chunks = [];
  for await (const chunk of iterable) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function makeFakeFileUploads({ failImage = false, failUpload = false } = {}) {
  const calls = { uploadStream: [], uploadImageStream: [] };
  let seq = 0;
  return {
    calls,
    async uploadImageStream(args) {
      const bytes = await collectUpload(args.data);
      calls.uploadImageStream.push({ ...args, bytes });
      if (failImage) throw new Error('image upload failed');
      seq += 1;
      return { receiptId: `img-${seq}`, image: { id: `img-${seq}` } };
    },
    async uploadStream(args) {
      const bytes = await collectUpload(args.data);
      calls.uploadStream.push({ ...args, bytes });
      if (failUpload) throw new Error('file upload failed');
      seq += 1;
      return { receiptId: `file-${seq}`, file: { id: `file-${seq}` } };
    },
  };
}

async function stageFeedbackFiles() {
  const dir = await makeTempDir('fbd-fix-att-');
  const imagePath = path.join(dir, 'shot.png');
  const filePath = path.join(dir, 'console.log');
  await fs.writeFile(imagePath, 'png-bytes');
  await fs.writeFile(filePath, 'log-bytes');
  return { dir, imagePath, filePath };
}

describe('DshFixSessionDriver — feedback attachments', () => {
  const oldSessionId = 'session-existing';

  it('uploads image/file against the resolved session id and appends receipts after the text part', async () => {
    const { imagePath, filePath } = await stageFeedbackFiles();
    const controller = makeController(['never']);
    const fileUploads = makeFakeFileUploads();
    const driver = makeDriver({ controller, fileUploads });

    const result = await driver.launch({
      bug: { ...bug, sessionId: oldSessionId, reworkCount: 1 },
      project,
      worktree,
      prompt: 'rework prompt',
      mode: 'rework',
      sessionId: oldSessionId,
      attachments: [
        { name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 9, path: imagePath },
        { name: 'console.log', mediaType: 'text/plain', kind: 'file', size: 9, path: filePath },
      ],
    });

    // Reused session: uploads must target the resolved id, not a freshly created one.
    expect(controller.calls.create).toEqual([]);
    expect(fileUploads.calls.uploadImageStream).toHaveLength(1);
    expect(fileUploads.calls.uploadStream).toHaveLength(1);
    const imageCall = fileUploads.calls.uploadImageStream[0];
    expect(imageCall.sessionId).toBe(oldSessionId);
    expect(imageCall.name).toBe('shot.png');
    expect(imageCall.mediaType).toBe('image/png');
    expect(imageCall.bytes.toString()).toBe('png-bytes');
    const fileCall = fileUploads.calls.uploadStream[0];
    expect(fileCall.sessionId).toBe(oldSessionId);
    expect(fileCall.name).toBe('console.log');
    expect(fileCall.bytes.toString()).toBe('log-bytes');

    const promptCall = controller.calls.prompt[0];
    expect(promptCall.sessionId).toBe(oldSessionId);
    expect(promptCall.content[0]).toEqual({ type: 'text', text: 'rework prompt' });
    expect(promptCall.content.slice(1)).toEqual([
      { type: 'file', receiptId: 'img-1' },
      { type: 'file', receiptId: 'file-2' },
    ]);
    expect(promptCall.content[0].text).not.toContain(imagePath);
    expect(result.delivery).toEqual({
      mode: 'native',
      total: 2,
      nativeCount: 2,
      fallbackCount: 0,
      native: ['shot.png', 'console.log'],
      fallback: [],
    });
  });

  it('falls back from uploadImageStream to uploadStream for images and still delivers natively', async () => {
    const { imagePath } = await stageFeedbackFiles();
    const controller = makeController();
    const fileUploads = makeFakeFileUploads({ failImage: true });
    const driver = makeDriver({ controller, fileUploads });

    const result = await driver.launch({
      bug: { ...bug },
      project,
      worktree,
      prompt: 'rework with image',
      mode: 'rework',
      attachments: [{ name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 9, path: imagePath }],
    });

    expect(fileUploads.calls.uploadImageStream).toHaveLength(1);
    expect(fileUploads.calls.uploadStream).toHaveLength(1);
    expect(fileUploads.calls.uploadStream[0].name).toBe('shot.png');
    expect(fileUploads.calls.uploadStream[0].bytes.toString()).toBe('png-bytes');
    const promptCall = controller.calls.prompt[0];
    expect(promptCall.content[0]).toEqual({ type: 'text', text: 'rework with image' });
    expect(promptCall.content[1]).toEqual({ type: 'file', receiptId: 'file-1' });
    expect(result.delivery).toMatchObject({
      mode: 'native',
      total: 1,
      nativeCount: 1,
      fallbackCount: 0,
      native: ['shot.png'],
      fallback: [],
    });
  });

  it('retries as text + local paths when the model rejects native image parts before admission', async () => {
    const { imagePath, filePath } = await stageFeedbackFiles();
    const controller = makeController(['session-reject-image']);
    let promptAttempts = 0;
    controller.prompt = async (args) => {
      promptAttempts += 1;
      controller.calls.prompt.push(args);
      if (args.content.some((part) => part.type === 'file')) {
        const error = new Error('Model does not support image input');
        error.code = 'session/attachment-invalid';
        throw error;
      }
      return { accepted: true };
    };
    const fileUploads = makeFakeFileUploads();
    const driver = makeDriver({ controller, fileUploads });

    const result = await driver.launch({
      bug: { ...bug, sessionId: 'session-existing', reworkCount: 1 },
      project,
      worktree,
      prompt: 'rework with image and log',
      mode: 'rework',
      sessionId: 'session-existing',
      attachments: [
        { name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 9, path: imagePath },
        { name: 'console.log', mediaType: 'text/plain', kind: 'file', size: 9, path: filePath },
      ],
    });

    // Native upload succeeded, the prompt was rejected before admission, then one text-only retry.
    expect(fileUploads.calls.uploadImageStream).toHaveLength(1);
    expect(fileUploads.calls.uploadStream).toHaveLength(1);
    expect(promptAttempts).toBe(2);
    expect(controller.calls.prompt[0].content.some((part) => part.type === 'file')).toBe(true);
    const retry = controller.calls.prompt[1];
    expect(retry.content).toHaveLength(1);
    expect(retry.content[0].type).toBe('text');
    expect(retry.content[0].text).toContain(imagePath);
    expect(retry.content[0].text).toContain(filePath);
    expect(result.delivery).toEqual({
      mode: 'fallback',
      total: 2,
      nativeCount: 0,
      fallbackCount: 2,
      native: [],
      fallback: ['shot.png', 'console.log'],
    });
  });

  it('appends absolute local paths to the prompt when the fileUploads service is unavailable', async () => {
    const { imagePath, filePath } = await stageFeedbackFiles();
    const controller = makeController();
    const driver = makeDriver({ controller });

    const result = await driver.launch({
      bug: { ...bug },
      project,
      worktree,
      prompt: 'rework prompt',
      mode: 'rework',
      attachments: [
        { name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 9, path: imagePath },
        { name: 'console.log', mediaType: 'text/plain', kind: 'file', size: 9, path: filePath },
      ],
    });

    const promptCall = controller.calls.prompt[0];
    expect(promptCall.content).toHaveLength(1);
    const text = promptCall.content[0].text;
    expect(text.startsWith('rework prompt')).toBe(true);
    expect(text).toContain('## 反馈附件（本地路径兜底）');
    expect(text).toContain(imagePath);
    expect(text).toContain(filePath);
    expect(text.indexOf('rework prompt')).toBeLessThan(text.indexOf('## 反馈附件'));
    expect(result.delivery).toMatchObject({
      mode: 'fallback',
      total: 2,
      nativeCount: 0,
      fallbackCount: 2,
      native: [],
      fallback: ['shot.png', 'console.log'],
    });
  });

  it('mixes native receipts with local-path fallback for failed uploads and missing files', async () => {
    const { imagePath, filePath, dir } = await stageFeedbackFiles();
    const missingPath = path.join(dir, 'gone.png');
    const controller = makeController();
    const fileUploads = makeFakeFileUploads({ failUpload: true });
    const driver = makeDriver({ controller, fileUploads });

    const result = await driver.launch({
      bug: { ...bug },
      project,
      worktree,
      prompt: 'rework prompt',
      mode: 'rework',
      attachments: [
        { name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 9, path: imagePath },
        { name: 'console.log', mediaType: 'text/plain', kind: 'file', size: 9, path: filePath },
        { name: 'gone.png', mediaType: 'image/png', kind: 'image', size: 9, path: missingPath },
      ],
    });

    const promptCall = controller.calls.prompt[0];
    const text = promptCall.content[0].text;
    expect(text).toContain(filePath);
    expect(text).toContain(missingPath);
    expect(text).not.toContain(imagePath);
    expect(promptCall.content.slice(1)).toEqual([{ type: 'file', receiptId: 'img-1' }]);
    expect(result.delivery).toMatchObject({
      mode: 'mixed',
      total: 3,
      nativeCount: 1,
      fallbackCount: 2,
      native: ['shot.png'],
      fallback: ['console.log', 'gone.png'],
    });
  });

  it('keeps a single text part and delivery mode none when no attachments are passed', async () => {
    const controller = makeController();
    const driver = makeDriver({ controller });
    const result = await driver.launch({ bug: { ...bug }, project, worktree, prompt: 'fix it' });
    expect(controller.calls.prompt[0].content).toEqual([{ type: 'text', text: 'fix it' }]);
    expect(result.delivery).toEqual({
      mode: 'none',
      total: 0,
      nativeCount: 0,
      fallbackCount: 0,
      native: [],
      fallback: [],
    });
  });
});
