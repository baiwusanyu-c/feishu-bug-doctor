import { describe, expect, it, vi } from 'vitest';
import { DshFixSessionDriver } from '../../src/host/phases/fix-session.js';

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
  const calls = { create: [], prompt: [], wait: [], cancel: [], resolveAgent: [] };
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
  };
}

function makeDriver({ controller, workspaceRegistry, workingDirectory, report } = {}) {
  return new DshFixSessionDriver({
    getSessionController: () => controller,
    getWorkspaceRegistry: () => workspaceRegistry,
    getWorkingDirectory: () => workingDirectory,
    reportStore: { get: () => report ?? makeReport() },
    waitTimeoutMs: 10,
    inputRetryDelayMs: 1,
  });
}

const project = { id: 'proj-af462de2', title: 'panda-claw-web', path: 'D:/chapanda-project/panda-claw-web' };
const worktree = 'D:/chapanda-project/.fbd-worktrees/panda-claw-web/wt-bug-7240582173';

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
});
