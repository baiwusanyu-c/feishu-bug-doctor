/**
 * Registry — the plugin's persisted state (projects / requirements / triggers / runs / bugs /
 * pendingPool / settings metadata / credential metadata / consumed occurrences).
 *
 * - JSON at `<dataDir>/data/registry.json`, written atomically (tmp + rename)
 * - all mutations serialized through a queue; each bumps `rev` and notifies watchers
 * - corrupt files are moved aside (`.corrupt-<timestamp>.json`) and an empty state is used
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './util/jsonfile.js';
import { createSerialQueue } from './util/lock.js';
import { CREDENTIAL_KINDS, defaultCredentialMeta } from './credentials.js';
import { DEFAULT_CONFIG, isValidDoctorLogDir } from './config.js';
import { normalizeSelfCheckPrompt } from './self-check.js';

export const REGISTRY_SCHEMA_VERSION = 1;

function isoOf(now) {
  return now instanceof Date ? now.toISOString() : new Date(now).toISOString();
}

export function createEmptyState({ config = DEFAULT_CONFIG, now = new Date() } = {}) {
  const at = isoOf(now);
  return {
    schemaVersion: REGISTRY_SCHEMA_VERSION,
    rev: 0,
    createdAt: at,
    updatedAt: at,
    projects: [],
    requirements: [],
    triggers: [],
    runs: [],
    bugs: [],
    pendingPool: {},
    pendingSyncedAt: {},
    settings: {
      concurrency: config.concurrency ?? DEFAULT_CONFIG.concurrency,
      selfCheckMaxRounds: config.selfCheckMaxRounds ?? DEFAULT_CONFIG.selfCheckMaxRounds,
      doctorLogDir: config.doctorLogDir ?? DEFAULT_CONFIG.doctorLogDir,
      requireRequirementId: config.requireRequirementId !== false,
      selfCheckPrompt: null,
      notifyCard: true,
      savedAt: null,
    },
    credentialMeta: defaultCredentialMeta(),
    consumedOccurrences: {},
    health: {},
  };
}

/** Merge persisted state with safe defaults (tolerates older/partial files). */
export function normalizeState(raw, { config = DEFAULT_CONFIG, now = new Date() } = {}) {
  const base = createEmptyState({ config, now });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const state = { ...base, ...raw };
  state.schemaVersion = REGISTRY_SCHEMA_VERSION;
  state.rev = Number.isFinite(Number(raw.rev)) ? Number(raw.rev) : 0;
  for (const key of ['projects', 'requirements', 'triggers', 'runs', 'bugs']) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  for (const key of ['pendingPool', 'pendingSyncedAt', 'consumedOccurrences', 'health']) {
    if (!state[key] || typeof state[key] !== 'object' || Array.isArray(state[key])) state[key] = {};
  }
  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  state.settings = {
    concurrency:
      Number.isInteger(settings.concurrency) && settings.concurrency >= 1 && settings.concurrency <= 20
        ? settings.concurrency
        : (config.concurrency ?? base.settings.concurrency),
    selfCheckMaxRounds:
      Number.isInteger(settings.selfCheckMaxRounds) &&
      settings.selfCheckMaxRounds >= 1 &&
      settings.selfCheckMaxRounds <= 10
        ? settings.selfCheckMaxRounds
        : (config.selfCheckMaxRounds ?? base.settings.selfCheckMaxRounds),
    doctorLogDir: isValidDoctorLogDir(settings.doctorLogDir)
      ? settings.doctorLogDir
      : (config.doctorLogDir ?? base.settings.doctorLogDir),
    requireRequirementId: settings.requireRequirementId !== false,
    selfCheckPrompt: normalizeSelfCheckPrompt(settings.selfCheckPrompt) || null,
    notifyCard: settings.notifyCard !== false,
    savedAt: typeof settings.savedAt === 'string' ? settings.savedAt : null,
  };
  const meta = defaultCredentialMeta();
  if (raw.credentialMeta && typeof raw.credentialMeta === 'object') {
    for (const kind of CREDENTIAL_KINDS) {
      if (raw.credentialMeta[kind] && typeof raw.credentialMeta[kind] === 'object') {
        meta[kind] = { ...meta[kind], ...raw.credentialMeta[kind] };
      }
    }
  }
  state.credentialMeta = meta;
  // Normalise pending pools: every requirement has an array, every bug lives in exactly one place.
  const pool = {};
  for (const req of state.requirements) {
    pool[req.id] = Array.isArray(state.pendingPool[req.id]) ? state.pendingPool[req.id] : [];
  }
  // keep pools for unknown requirement ids? drop them (requirement was removed).
  state.pendingPool = pool;
  state.createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : base.createdAt;
  state.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt;
  return state;
}

export class Registry {
  constructor({ dataDir, config = DEFAULT_CONFIG, now = () => new Date(), logger = null }) {
    this.dataDir = dataDir;
    this.config = config;
    this.now = now;
    this.logger = logger;
    this.file = path.join(dataDir, 'data', 'registry.json');
    this.state = createEmptyState({ config, now: now() });
    this.listeners = new Set();
    this.snapshotBuilder = null;
    this._enqueue = createSerialQueue();
    this.corruptBackup = null;
    this.loadedFromDisk = false;
    this._diskStamp = null;
  }

  /** Cheap fingerprint of the persisted file used to notice writes by another instance. */
  async _fileStamp() {
    try {
      const stat = await fs.stat(this.file);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return null;
    }
  }

  /**
   * A plugin reload can leave an old service instance running while a new one loads the same
   * registry. Before mutating, refresh from disk when another instance has written since our
   * last load/save, so a stale in-memory snapshot cannot overwrite newer progress.
   */
  async _reloadIfStale() {
    const stamp = await this._fileStamp();
    if (stamp === null || stamp === this._diskStamp) return false;
    await this.load();
    return true;
  }

  async load() {
    const result = await readJsonSafe(this.file);
    if (result.corrupt) {
      this.corruptBackup = result.backupPath ?? null;
      if (this.logger && typeof this.logger.warn === 'function') {
        this.logger.warn(
          `[feishu-bug-doctor] registry.json 损坏，已备份到 ${result.backupPath ?? '(备份失败)'}，使用空状态`,
        );
      }
      this.state = createEmptyState({ config: this.config, now: this.now() });
      this.loadedFromDisk = false;
      this._diskStamp = await this._fileStamp();
      return this;
    }
    if (result.data && typeof result.data === 'object') {
      this.state = normalizeState(result.data, { config: this.config, now: this.now() });
      this.loadedFromDisk = true;
    } else {
      this.state = createEmptyState({ config: this.config, now: this.now() });
      this.loadedFromDisk = false;
    }
    this._diskStamp = await this._fileStamp();
    return this;
  }

  get rev() {
    return this.state.rev;
  }

  onChange(listener) {
    if (typeof listener !== 'function') return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _notify() {
    for (const listener of [...this.listeners]) {
      try {
        listener(this.state);
      } catch (error) {
        if (this.logger && typeof this.logger.warn === 'function')
          this.logger.warn('[feishu-bug-doctor] snapshot listener failed', error?.message ?? error);
      }
    }
  }

  /**
   * Serialized read-modify-write. The mutator receives the live state; after it resolves the
   * revision is bumped, the state is written atomically and watchers are notified.
   */
  mutate(mutator) {
    return this._enqueue(async () => {
      await this._reloadIfStale();
      const result = await mutator(this.state);
      this.state.rev = (Number(this.state.rev) || 0) + 1;
      this.state.updatedAt = isoOf(this.now());
      await this.persist();
      this._notify();
      return result;
    });
  }

  async persist() {
    await writeJsonAtomic(this.file, this.state);
    this._diskStamp = await this._fileStamp();
  }

  /** Build a client-safe snapshot via the service's builder. */
  snapshot() {
    return typeof this.snapshotBuilder === 'function' ? this.snapshotBuilder(this.state) : null;
  }
}
