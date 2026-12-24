// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { LogStore, LogValidationError, validateLogDoc, LOG_SCHEMA_VERSION } from '../../src/host/logstore.js';
import { BugDoctorError } from '../../src/host/errors.js';
import { makeTempDir } from './helpers.js';

const REQ = '712374811';
const DATE = '2026-12-23';

function doc(overrides = {}) {
  return {
    bug_id: '7897944646',
    requirement_id: REQ,
    project: 'D:/demo/project',
    status: 'completed',
    defect_url: 'https://project.feishu.cn/chapanda_project/issue/detail/7897944646',
    development_branch: 'feature/data-panel-2',
    commit: `fix(ui): 修复分页错位[${REQ}]`,
    commit_hash: 'abc123',
    mr: { platform: 'github', id: '1', url: 'https://github.com/acme/demo/pull/1' },
    self_check: { rounds: 1, passed: true, residual: [] },
    acceptance_status: null,
    acceptance_feedback: null,
    rework_count: 0,
    ignored: false,
    finished_at: '2026-12-23T02:41:00.000Z',
    ...overrides,
  };
}

describe('LogStore paths & schema', () => {
  it('writes to .doctor-log/<date>_id_<reqId>/{completed,not-completed}/bug_id_<id>.json', async () => {
    const project = await makeTempDir('fbd-log-');
    const store = new LogStore();
    const written = await store.write(project, DATE, REQ, '7897944646', doc());
    expect(written.relPath).toBe(`.doctor-log/${DATE}_id_${REQ}/completed/bug_id_7897944646.json`);
    expect(written.absPath).toBe(
      path.join(project, '.doctor-log', `${DATE}_id_${REQ}`, 'completed', 'bug_id_7897944646.json'),
    );
    const parsed = JSON.parse(await fs.readFile(written.absPath, 'utf8'));
    expect(parsed.schemaVersion).toBe(LOG_SCHEMA_VERSION);
    expect(parsed.bug_id).toBe('7897944646');
    expect(parsed.status).toBe('completed');

    // not_completed goes to the other bucket
    const nc = await store.write(
      project,
      DATE,
      REQ,
      '7897944647',
      doc({ bug_id: '7897944647', status: 'not_completed', reason_code: 'cannot_reproduce', reason: '无法复现' }),
    );
    expect(nc.relPath).toContain('/not-completed/');
    expect(nc.bucket).toBe('not-completed');
  });

  it('acceptance write-back persists and is read as latest', async () => {
    const project = await makeTempDir('fbd-log-');
    const store = new LogStore();
    await store.write(project, DATE, REQ, '7897944646', doc());
    const updated = await store.updateLatest(project, '7897944646', {
      acceptance_status: 'accepted',
      acceptance_feedback: null,
      accepted_at: '2026-12-24T09:00:00.000Z',
    });
    expect(updated.doc.acceptance_status).toBe('accepted');
    const latest = await store.findLatest(project, '7897944646');
    expect(latest.doc.acceptance_status).toBe('accepted');
    expect(latest.date).toBe(DATE);
  });

  it('writing the opposite bucket removes the stale counterpart for the same date', async () => {
    const project = await makeTempDir('fbd-log-');
    const store = new LogStore();
    await store.write(project, DATE, REQ, '7897944646', doc({ status: 'not_completed', reason_code: 'other' }));
    await store.write(project, DATE, REQ, '7897944646', doc({ status: 'completed' }));
    await expect(
      fs.access(path.join(project, '.doctor-log', `${DATE}_id_${REQ}`, 'not-completed', 'bug_id_7897944646.json')),
    ).rejects.toThrow();
    const latest = await store.findLatest(project, '7897944646');
    expect(latest.bucket).toBe('completed');
    expect(latest.doc.status).toBe('completed');
  });

  it('findLatestForRequirement picks the newest finished_at across dates', async () => {
    const project = await makeTempDir('fbd-log-');
    const store = new LogStore();
    await store.write(
      project,
      '2026-12-23',
      REQ,
      '7897944646',
      doc({ finished_at: '2026-12-23T02:00:00.000Z', acceptance_status: 'rejected', acceptance_feedback: '旧反馈' }),
    );
    await store.write(
      project,
      '2026-12-24',
      REQ,
      '7897944646',
      doc({ finished_at: '2026-12-24T02:00:00.000Z', acceptance_status: null }),
    );
    await store.write(
      project,
      '2026-12-24',
      REQ,
      '1111111111',
      doc({
        bug_id: '1111111111',
        status: 'not_completed',
        reason_code: 'other',
        finished_at: '2026-12-24T02:30:00.000Z',
      }),
    );
    const map = await store.findLatestForRequirement(project, REQ);
    expect(map.size).toBe(2);
    expect(map.get('7897944646').date).toBe('2026-12-24');
    expect(map.get('7897944646').doc.acceptance_status).toBeNull();
    expect(map.get('1111111111').bucket).toBe('not-completed');
    // other requirement is not included
    const other = await store.findLatestForRequirement(project, '999999999');
    expect(other.size).toBe(0);
  });

  it('validateLogDoc rejects structurally invalid documents', async () => {
    expect(() => validateLogDoc({ status: 'completed', requirement_id: REQ })).toThrow(LogValidationError);
    expect(() => validateLogDoc(doc({ status: 'weird' }))).toThrow(LogValidationError);
    expect(() => validateLogDoc(doc({ bug_id: '../escape' }))).toThrow(LogValidationError);
    expect(() => validateLogDoc(doc({ acceptance_status: 'maybe' }))).toThrow(LogValidationError);
    expect(() => validateLogDoc(doc({ self_check: { residual: 'x' } }))).toThrow(LogValidationError);
    const store = new LogStore();
    const project = await makeTempDir('fbd-log-');
    await expect(store.write(project, DATE, REQ, '1', doc({ bug_id: '1', status: 'bad' }))).rejects.toThrow(
      LogValidationError,
    );
  });

  it('findLatestForRequirement tolerates corrupt JSON files without throwing', async () => {
    const project = await makeTempDir('fbd-log-');
    const store = new LogStore();
    await store.write(project, DATE, REQ, '7897944646', doc());
    const bad = path.join(project, '.doctor-log', `${DATE}_id_${REQ}`, 'completed', 'bug_id_9999999999.json');
    await fs.writeFile(bad, '{ not json', 'utf8');
    const map = await store.findLatestForRequirement(project, REQ);
    expect(map.has('7897944646')).toBe(true);
    expect(map.has('9999999999')).toBe(false);
  });
});

describe('LogStore.ensureGitignore (D8)', () => {
  it('creates .gitignore with .doctor-log/ then is idempotent', async () => {
    const project = await makeTempDir('fbd-log-');
    const store = new LogStore();
    const first = await store.ensureGitignore(project, '.doctor-log');
    expect(first.changed).toBe(true);
    expect(await fs.readFile(path.join(project, '.gitignore'), 'utf8')).toBe('.doctor-log/\n');
    const second = await store.ensureGitignore(project, '.doctor-log');
    expect(second.changed).toBe(false);
    const text = await fs.readFile(path.join(project, '.gitignore'), 'utf8');
    expect(text.match(/\.doctor-log/g)).toHaveLength(1);
  });

  it('appends to existing .gitignore without a trailing newline, skips when already ignored', async () => {
    const project = await makeTempDir('fbd-log-');
    const store = new LogStore();
    await fs.writeFile(path.join(project, '.gitignore'), 'node_modules/').catch(() => undefined);
    await fs.writeFile(path.join(project, '.gitignore'), 'node_modules/', 'utf8');
    const first = await store.ensureGitignore(project, '.doctor-log');
    expect(first.changed).toBe(true);
    expect(await fs.readFile(path.join(project, '.gitignore'), 'utf8')).toBe('node_modules/\n.doctor-log/\n');

    const project2 = await makeTempDir('fbd-log-');
    await fs.writeFile(path.join(project2, '.gitignore'), 'node_modules/\n.doctor-log\n', 'utf8');
    const second = await store.ensureGitignore(project2, '.doctor-log');
    expect(second.changed).toBe(false);
    expect(second.reason).toBe('already-ignored');
  });
});

describe('LogStore.readForApi (readDoctorLog)', () => {
  it('reads a log file, a directory view, and rejects traversal / outside paths', async () => {
    const project = await makeTempDir('fbd-log-');
    const store = new LogStore();
    await store.write(project, DATE, REQ, '7897944646', doc());
    await store.write(
      project,
      DATE,
      REQ,
      '7897944647',
      doc({ bug_id: '7897944647', status: 'not_completed', reason_code: 'other' }),
    );

    const file = await store.readForApi(project, `.doctor-log/${DATE}_id_${REQ}/completed/bug_id_7897944646.json`);
    expect(file.format).toBe('json');
    expect(JSON.parse(file.content).bug_id).toBe('7897944646');

    const dir = await store.readForApi(project, `.doctor-log/${DATE}_id_${REQ}/`);
    expect(dir.isDirectory).toBe(true);
    expect(dir.format).toBe('json');
    const summary = JSON.parse(dir.content);
    expect(summary.entries.length).toBeGreaterThanOrEqual(2);
    expect(dir.entries.some((e) => e.kind === 'file' && e.path.includes('completed/bug_id_7897944646.json'))).toBe(
      true,
    );
    expect(dir.entries.some((e) => e.kind === 'dir' && e.name === 'completed')).toBe(true);

    const rootDir = await store.readForApi(project, '.doctor-log');
    expect(rootDir.isDirectory).toBe(true);

    for (const bad of [
      '../package.json',
      '.doctor-log/../../etc/passwd',
      'D:/Windows/win.ini',
      'package.json',
      '.git/config',
      '.doctor-log/../package.json',
    ]) {
      await expect(store.readForApi(project, bad)).rejects.toBeInstanceOf(BugDoctorError);
    }
    await expect(store.readForApi(project, '.doctor-log/no-such-dir')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('rejects backslash traversal and supports backslash paths inside the log root', async () => {
    const project = await makeTempDir('fbd-log-');
    const store = new LogStore();
    await store.write(project, DATE, REQ, '7897944646', doc());
    const result = await store.readForApi(project, `.doctor-log\\${DATE}_id_${REQ}\\completed\\bug_id_7897944646.json`);
    expect(result.format).toBe('json');
    await expect(store.readForApi(project, '..\\secret.txt')).rejects.toMatchObject({ code: 'invalid_path' });
  });
});
