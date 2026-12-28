// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Registry, createEmptyState } from '../../src/host/registry.js';
import { resolveConfig } from '../../src/host/config.js';
import { silentLogger, makeTempDir } from './helpers.js';

async function freshRegistry() {
  const dir = await makeTempDir('fbd-registry-');
  const config = resolveConfig({ dataDir: dir });
  const registry = new Registry({ dataDir: dir, config, logger: silentLogger });
  await registry.load();
  return { dir, config, registry };
}

describe('Registry persistence', () => {
  it('starts empty with safe default settings and credential metadata', async () => {
    const { registry, config } = await freshRegistry();
    expect(registry.state.schemaVersion).toBe(1);
    expect(registry.state.rev).toBe(0);
    expect(registry.state.projects).toEqual([]);
    expect(registry.state.settings).toMatchObject({
      concurrency: config.concurrency,
      selfCheckMaxRounds: config.selfCheckMaxRounds,
      doctorLogDir: config.doctorLogDir,
      notifyCard: true,
    });
    expect(registry.state.credentialMeta.feishuMcpToken.configured).toBe(false);
    expect(registry.state.pendingPool).toEqual({});
  });

  it('mutate bumps rev, persists atomically and reloads from disk', async () => {
    const { dir, config, registry } = await freshRegistry();
    await registry.mutate((state) => {
      state.projects.push({ id: 'p1', title: 'demo', path: 'D:/demo', platform: 'github' });
    });
    expect(registry.state.rev).toBe(1);
    const file = path.join(dir, 'data', 'registry.json');
    const raw = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(raw.rev).toBe(1);
    expect(raw.projects).toHaveLength(1);
    expect(raw.settings.concurrency).toBe(config.concurrency);
    // no temp file left behind
    const files = await fs.readdir(path.dirname(file));
    expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([]);

    const reloaded = new Registry({ dataDir: dir, config, logger: silentLogger });
    await reloaded.load();
    expect(reloaded.state.rev).toBe(1);
    expect(reloaded.state.projects[0]).toMatchObject({ id: 'p1', title: 'demo' });
    expect(reloaded.loadedFromDisk).toBe(true);
  });

  it('serializes concurrent mutations: 20 increments => rev +20 and counter === 20', async () => {
    const { registry, dir } = await freshRegistry();
    await registry.mutate((state) => {
      state.counter = 0;
    });
    const baseRev = registry.state.rev;
    await Promise.all(
      Array.from({ length: 20 }, () =>
        registry.mutate((state) => {
          state.counter += 1;
        }),
      ),
    );
    expect(registry.state.counter).toBe(20);
    expect(registry.state.rev).toBe(baseRev + 20);
    const raw = JSON.parse(await fs.readFile(path.join(dir, 'data', 'registry.json'), 'utf8'));
    expect(raw.counter).toBe(20);
    expect(raw.rev).toBe(baseRev + 20);
  });

  it('notifies listeners once per mutation with fresh state', async () => {
    const { registry } = await freshRegistry();
    const seen = [];
    const off = registry.onChange((state) => seen.push(state.rev));
    await registry.mutate((state) => {
      state.x = 1;
    });
    await registry.mutate((state) => {
      state.x = 2;
    });
    off();
    await registry.mutate((state) => {
      state.x = 3;
    });
    expect(seen).toEqual([1, 2]);
  });

  it('a stale Registry instance reloads newer disk state before mutating (no lost updates)', async () => {
    const { registry, dir } = await freshRegistry();
    const config = resolveConfig({ dataDir: dir });
    const other = new Registry({ dataDir: dir, config, logger: silentLogger });
    await other.load();
    await registry.mutate((state) => {
      state.firstWriter = 'kept';
    });
    // `other` still has the pre-mutation snapshot in memory. Its next mutation must not write
    // that stale snapshot back over the newer state on disk.
    await other.mutate((state) => {
      state.secondWriter = 'also-kept';
    });
    const raw = JSON.parse(await fs.readFile(path.join(dir, 'data', 'registry.json'), 'utf8'));
    expect(raw.firstWriter).toBe('kept');
    expect(raw.secondWriter).toBe('also-kept');
    expect(registry.state.firstWriter).toBe('kept');
  });

  it('failed mutator does not bump rev or persist', async () => {
    const { registry } = await freshRegistry();
    await expect(
      registry.mutate((state) => {
        state.projects.push({ id: 'half' });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(registry.state.rev).toBe(0);
    await expect(fs.access(path.join(registry.file))).rejects.toThrow();
    // queue stays usable after a failure
    await registry.mutate((state) => {
      state.ok = true;
    });
    expect(registry.state.rev).toBe(1);
    expect(registry.state.ok).toBe(true);
  });

  it('corrupt registry.json is backed up and ignored; empty state is used', async () => {
    const dir = await makeTempDir('fbd-registry-');
    const config = resolveConfig({ dataDir: dir });
    const file = path.join(dir, 'data', 'registry.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '{ this is not json', 'utf8');
    const registry = new Registry({ dataDir: dir, config, logger: silentLogger });
    await registry.load();
    expect(registry.corruptBackup).toBeTruthy();
    expect(registry.corruptBackup).toContain('.corrupt-');
    expect(await fs.readFile(registry.corruptBackup, 'utf8')).toBe('{ this is not json');
    expect(registry.state.projects).toEqual([]);
    expect(registry.state.rev).toBe(0);
    // still usable afterwards
    await registry.mutate((state) => {
      state.projects.push({ id: 'p1' });
    });
    expect(JSON.parse(await fs.readFile(file, 'utf8')).projects).toHaveLength(1);
  });

  it('normalizes partial / older state: fills settings, credentialMeta and pendingPool per requirement', async () => {
    const dir = await makeTempDir('fbd-registry-');
    const config = resolveConfig({ dataDir: dir, concurrency: 4, selfCheckMaxRounds: 2 });
    const file = path.join(dir, 'data', 'registry.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(
      file,
      JSON.stringify({
        rev: 7,
        requirements: [{ id: 'req-1', projectId: 'p1' }],
        pendingPool: { 'req-1': [{ bugKey: 'p1:1', bugId: '1' }] },
        settings: { concurrency: 9, doctorLogDir: '../evil' },
        credentialMeta: { feishuMcpToken: { configured: true, tail: 'wxyz' } },
      }),
      'utf8',
    );
    const registry = new Registry({ dataDir: dir, config, logger: silentLogger });
    await registry.load();
    expect(registry.state.rev).toBe(7);
    expect(registry.state.settings.concurrency).toBe(9); // valid persisted value wins
    expect(registry.state.settings.doctorLogDir).toBe('.doctor-log'); // invalid -> default
    expect(registry.state.credentialMeta.feishuMcpToken).toMatchObject({
      configured: true,
      tail: 'wxyz',
      storageMode: 'dsh',
    });
    expect(registry.state.credentialMeta.githubPat.configured).toBe(false);
    expect(registry.state.pendingPool['req-1']).toHaveLength(1);
  });
});

describe('createEmptyState', () => {
  it('has isolated arrays/objects per instance', () => {
    const a = createEmptyState();
    const b = createEmptyState();
    a.projects.push({ id: 'x' });
    a.credentialMeta.feishuMcpToken.configured = true;
    expect(b.projects).toEqual([]);
    expect(b.credentialMeta.feishuMcpToken.configured).toBe(false);
  });
});
