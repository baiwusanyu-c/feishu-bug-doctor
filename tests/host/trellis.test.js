// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { TrellisProbe } from '../../src/host/trellis.js';
import { runGate, buildGateError } from '../../src/host/phases/gate.js';
import { makeTempDir } from './helpers.js';

async function makeProject({
  trellisDir = true,
  dshStart = true,
  dshFinish = true,
  trellisStartView = false,
  taskScript = true,
} = {}) {
  const dir = await makeTempDir('fbd-trellis-');
  if (trellisDir) {
    await fs.mkdir(path.join(dir, '.trellis', 'scripts'), { recursive: true });
    if (taskScript) await fs.writeFile(path.join(dir, '.trellis', 'scripts', 'task.py'), 'print("usage")', 'utf8');
  }
  if (dshStart) await fs.mkdir(path.join(dir, '.dsh', 'skills', 'trellis-start'), { recursive: true });
  if (dshFinish) await fs.mkdir(path.join(dir, '.dsh', 'skills', 'trellis-finish-work'), { recursive: true });
  if (trellisStartView) await fs.mkdir(path.join(dir, '.trellis', 'skills', 'trellis-start'), { recursive: true });
  return dir;
}

function fakeExec({ version = '0.6.17', cliFails = false, taskFails = false } = {}) {
  const calls = [];
  const exec = async (file, args, options) => {
    calls.push({ file, args, options });
    if (file === 'trellis' && args[0] === '--version') {
      if (cliFails) {
        const error = new Error('trellis not found');
        error.code = 'ENOENT';
        throw error;
      }
      return { stdout: `${version}\n`, stderr: '' };
    }
    if (file === 'python' && args.some((a) => a.endsWith('task.py')) && args.includes('--help')) {
      if (taskFails) {
        const error = new Error('task.py error');
        error.stderr = 'SyntaxError: invalid syntax';
        throw error;
      }
      return { stdout: 'usage: task.py ...', stderr: '' };
    }
    const error = new Error(`unexpected exec: ${file} ${args.join(' ')}`);
    error.stderr = error.message;
    throw error;
  };
  return { exec, calls };
}

describe('TrellisProbe gate', () => {
  it('passes with .trellis, .dsh/skills views, runnable task.py and trellis 0.6.17', async () => {
    const dir = await makeProject();
    const { exec, calls } = fakeExec();
    const probe = new TrellisProbe({ execFileImpl: exec });
    const result = await probe.probe(dir);
    expect(result.ok).toBe(true);
    expect(result.version).toBe('0.6.17');
    expect(result.versionMatches).toBe(true);
    expect(result.missing).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.checks).toEqual({ trellisDir: true, startSkill: true, finishSkill: true, taskHelp: true, cli: true });
    expect(calls.some((c) => c.file === 'trellis' && c.args[0] === '--version')).toBe(true);
    expect(calls.some((c) => c.file === 'python' && c.args.some((a) => a.endsWith('task.py')))).toBe(true);
    expect((await probe.gate(dir)).ok).toBe(true);
  });

  it('missing trellis-start view or .trellis fails the gate with trellis_missing', async () => {
    const noStart = await makeProject({ dshStart: false });
    const probe = new TrellisProbe({ execFileImpl: fakeExec().exec });
    const r1 = await probe.probe(noStart);
    expect(r1.ok).toBe(false);
    expect(r1.missing.join(' ')).toContain('trellis-start');

    const noTrellis = await makeProject({ trellisDir: false });
    const r2 = await probe.probe(noTrellis);
    expect(r2.ok).toBe(false);
    expect(r2.missing.join(' ')).toContain('.trellis');

    const gate = await runGate({ trellis: probe, project: { path: noStart } });
    expect(gate.ok).toBe(false);
    expect(gate.gateError).toMatchObject({ code: 'trellis_missing', title: 'Trellis 门禁未通过' });
    expect(gate.gateError.message).toContain('trellis-start');
    expect(buildGateError({ ok: true })).toBeNull();
  });

  it('.trellis/skills/trellis-start also satisfies start visibility (alternate generated view)', async () => {
    const dir = await makeProject({ dshStart: false, trellisStartView: true });
    const probe = new TrellisProbe({ execFileImpl: fakeExec().exec });
    const result = await probe.probe(dir);
    expect(result.checks.startSkill).toBe(true);
    expect(result.ok).toBe(true);
  });

  it('missing finish-work is only a warning; version mismatch is a warning, not a failure', async () => {
    const dir = await makeProject({ dshFinish: false });
    const probe = new TrellisProbe({ execFileImpl: fakeExec({ version: '0.5.0' }).exec });
    const result = await probe.probe(dir);
    expect(result.ok).toBe(true);
    expect(result.version).toBe('0.5.0');
    expect(result.versionMatches).toBe(false);
    expect(result.warnings.join(' ')).toContain('0.5.0');
    expect(result.warnings.join(' ')).toContain('0.6.17');
    expect(result.warnings.join(' ')).toContain('trellis-finish-work');
  });

  it('missing trellis CLI fails the gate', async () => {
    const dir = await makeProject();
    const probe = new TrellisProbe({ execFileImpl: fakeExec({ cliFails: true }).exec });
    const result = await probe.probe(dir);
    expect(result.ok).toBe(false);
    expect(result.checks.cli).toBe(false);
    expect(result.missing.join(' ')).toContain('trellis CLI');
  });

  it('task.py --help failure fails the gate with a readable reason', async () => {
    const dir = await makeProject();
    const probe = new TrellisProbe({ execFileImpl: fakeExec({ taskFails: true }).exec });
    const result = await probe.probe(dir);
    expect(result.ok).toBe(false);
    expect(result.checks.taskHelp).toBe(false);
    expect(result.missing.join(' ')).toContain('task.py');
  });

  it('probe never throws on a missing directory; reports missing everything', async () => {
    const dir = path.join(await makeTempDir('fbd-trellis-'), 'does-not-exist');
    const probe = new TrellisProbe({ execFileImpl: fakeExec({ cliFails: true }).exec });
    const result = await probe.probe(dir);
    expect(result.ok).toBe(false);
    expect(result.checks.trellisDir).toBe(false);
    expect(result.checks.startSkill).toBe(false);
  });

  it('runGate converts trellis probe exceptions into a trellis_missing gate error', async () => {
    const gate = await runGate({
      trellis: {
        gate: async () => {
          throw new Error('gate exploded');
        },
      },
      project: { path: 'D:/nope' },
    });
    expect(gate.ok).toBe(false);
    expect(gate.gateError.code).toBe('trellis_missing');
    expect(gate.gateError.message).toContain('gate exploded');
  });
});
