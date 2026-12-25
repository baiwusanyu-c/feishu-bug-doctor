/**
 * Plugin configuration defaults and normalisation.
 *
 * Values in `cordis.patch.yml` are the source for the initial defaults. Runtime-editable
 * (non-secret) settings such as concurrency / doctorLogDir live in the registry so the UI
 * can change them without editing the profile patch. Secrets never live here.
 */
import path from 'node:path';
import os from 'node:os';

export const DEFAULT_DATA_DIR = 'D:/dsh-default-workspace/feishu-bug-doctor';
export const DEFAULT_FEISHU_MCP_ENDPOINT = 'https://project.feishu.cn/mcp_server/v1';
export const DEFAULT_GLOBAL_MCP_SERVERS = 'D:/common-ai/global/mcp/servers.json';
export const DEFAULT_GLOBAL_SECRETS = 'D:/common-ai/local/secrets.json';
export const DEFAULT_TZ = 'Asia/Shanghai';
export const EXPECTED_TRELLIS_VERSION = '0.6.17';

export const DEFAULT_CONFIG = Object.freeze({
  dataDir: DEFAULT_DATA_DIR,
  concurrency: 5,
  selfCheckMaxRounds: 3,
  doctorLogDir: '.doctor-log',
  requireRequirementId: true,
  timezone: DEFAULT_TZ,
  feishuMcpEndpoint: DEFAULT_FEISHU_MCP_ENDPOINT,
  globalMcpServersFile: DEFAULT_GLOBAL_MCP_SERVERS,
  globalSecretsFile: DEFAULT_GLOBAL_SECRETS,
  expectedTrellisVersion: EXPECTED_TRELLIS_VERSION,
  // Runtime knobs (not exposed in the Settings UI).
  tickIntervalMs: 60_000,
  watchHeartbeatMs: 15_000,
  retryDelayMs: 600,
  webhookTimeoutMs: 15_000,
  maxConcurrentRuns: 1,
});

function toInt(value, fallback, min, max) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  const i = Math.trunc(n);
  if (i < min || i > max) return fallback;
  return i;
}

function toStr(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

/**
 * Resolve plugin config (possibly partial / undefined) into a complete structure.
 * Invalid scalar values fall back to defaults so a bad patch row cannot break activation.
 */
export function resolveConfig(raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const cfg = {
    ...DEFAULT_CONFIG,
    dataDir: toStr(input.dataDir, DEFAULT_DATA_DIR),
    concurrency: toInt(input.concurrency, DEFAULT_CONFIG.concurrency, 1, 20),
    selfCheckMaxRounds: toInt(input.selfCheckMaxRounds, DEFAULT_CONFIG.selfCheckMaxRounds, 1, 10),
    doctorLogDir: toStr(input.doctorLogDir, DEFAULT_CONFIG.doctorLogDir),
    requireRequirementId: input.requireRequirementId !== false,
    timezone: toStr(input.timezone, DEFAULT_TZ),
    feishuMcpEndpoint: toStr(input.feishuMcpEndpoint, DEFAULT_FEISHU_MCP_ENDPOINT),
    globalMcpServersFile: toStr(input.globalMcpServersFile, DEFAULT_GLOBAL_MCP_SERVERS),
    globalSecretsFile: toStr(input.globalSecretsFile, DEFAULT_GLOBAL_SECRETS),
    expectedTrellisVersion: toStr(input.expectedTrellisVersion, EXPECTED_TRELLIS_VERSION),
    tickIntervalMs: toInt(input.tickIntervalMs, DEFAULT_CONFIG.tickIntervalMs, 1_000, 24 * 3600 * 1000),
    watchHeartbeatMs: toInt(input.watchHeartbeatMs, DEFAULT_CONFIG.watchHeartbeatMs, 10, 3600 * 1000),
    retryDelayMs: toInt(input.retryDelayMs, DEFAULT_CONFIG.retryDelayMs, 0, 60_000),
    webhookTimeoutMs: toInt(input.webhookTimeoutMs, DEFAULT_CONFIG.webhookTimeoutMs, 1000, 120_000),
    maxConcurrentRuns: toInt(input.maxConcurrentRuns, DEFAULT_CONFIG.maxConcurrentRuns, 1, 10),
  };
  if (!isValidDoctorLogDir(cfg.doctorLogDir)) cfg.doctorLogDir = DEFAULT_CONFIG.doctorLogDir;
  // Optional overrides used by deployment/tests; not part of the UI contract.
  for (const key of [
    'worktreesRoot',
    'secretFilePathDefault',
    'feishuBotSignMode',
    'gitExecutable',
    'trellisExecutable',
    'pythonExecutable',
  ]) {
    if (typeof input[key] === 'string' && input[key].trim()) cfg[key] = input[key].trim();
  }
  return cfg;
}

export function isValidDoctorLogDir(dir) {
  if (typeof dir !== 'string') return false;
  const trimmed = dir.trim();
  if (!trimmed || trimmed.includes('..')) return false;
  if (/[\\/:*?"<>|]/.test(trimmed)) return false;
  return true;
}

export function defaultSecretFilePath() {
  return path.join(os.homedir(), '.dsh', 'credentials', 'feishu-bug-doctor.json');
}
