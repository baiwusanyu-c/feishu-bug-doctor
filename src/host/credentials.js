/**
 * Credential storage for the plugin.
 *
 * Two mutually exclusive modes per credential kind:
 *   - dsh  : DSH credential store via ctx.credentials records (default, system-encrypted)
 *            key format `feishu-bug-doctor/<id>`, record `{ kind: 'api-key', key: value }`
 *   - file : user-chosen JSON file written with restrictive permissions where the OS allows
 *            (`{ kind, value, <kind>: value }` shape — the extra top-level fields make a shared
 *            file usable for several kinds while still matching the documented `{kind,value}`).
 *
 * The registry stores only non-secret metadata: configured, tail (last 4), storageMode, filePath,
 * verify fields. Secret values are never written into the registry, logs, error messages or config.
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { BugDoctorError } from './errors.js';
import { writeJsonAtomic } from './util/jsonfile.js';

export const CREDENTIAL_KINDS = Object.freeze([
  'feishuMcpToken',
  'codeupPat',
  'githubPat',
  'feishuBotWebhook',
  'feishuBotSecret',
]);

export const CREDENTIAL_LABELS = Object.freeze({
  feishuMcpToken: '飞书项目 MCP Token',
  codeupPat: '云效 Codeup PAT',
  githubPat: 'GitHub PAT',
  feishuBotWebhook: '飞书机器人 Webhook',
  feishuBotSecret: '飞书机器人签名密钥',
});

const DSH_KEY_BY_KIND = Object.freeze({
  feishuMcpToken: 'feishu-bug-doctor/feishu-mcp',
  codeupPat: 'feishu-bug-doctor/codeup-pat',
  githubPat: 'feishu-bug-doctor/github-pat',
  feishuBotWebhook: 'feishu-bug-doctor/feishu-bot-webhook',
  feishuBotSecret: 'feishu-bug-doctor/feishu-bot-secret',
});

export function isCredentialKind(kind) {
  return CREDENTIAL_KINDS.includes(kind);
}

export function assertCredentialKind(kind) {
  if (!isCredentialKind(kind)) {
    throw new BugDoctorError('invalid_credential', `未知的凭证类型：${String(kind)}`);
  }
  return kind;
}

export function defaultCredentialState() {
  return {
    configured: false,
    tail: null,
    storageMode: 'dsh',
    filePath: null,
    verifiedAt: null,
    verifyStatus: 'unknown',
    verifyMessage: null,
    spacesCount: null,
  };
}

export function defaultCredentialMeta() {
  const out = {};
  for (const kind of CREDENTIAL_KINDS) out[kind] = defaultCredentialState();
  return out;
}

export function credentialTail(value) {
  const text = String(value ?? '');
  return text.length ? text.slice(-4) : null;
}

function resolvePlaceholder(raw, secrets, env) {
  const text = String(raw ?? '').trim();
  const m = /^\$\{(?:secret|env):([^}]+)\}$/.exec(text);
  if (!m) return text;
  const name = m[1].trim();
  if (text.startsWith('${env:')) return String(env?.[name] ?? '').trim();
  if (secrets && typeof secrets === 'object') {
    if (typeof secrets[name] === 'string') return secrets[name].trim();
    if (secrets.secrets && typeof secrets.secrets[name] === 'string') return secrets.secrets[name].trim();
  }
  return '';
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * Extract the Feishu MCP token from global config objects. Exported for tests.
 * @returns {{token:string, source:string}|null}
 */
export function extractGlobalFeishuToken({ servers, secrets, env = {} }) {
  const envToken = firstString(env.FEISHU_MCP_TOKEN, env.FEISHU_BUG_DOCTOR_FEISHU_TOKEN, env.FEISHU_BUG_DOCTOR_TOKEN);
  if (envToken) return { token: envToken, source: 'env' };

  const secretObj = secrets && typeof secrets === 'object' ? secrets : {};
  const findSecret = (name) => {
    const direct = name.startsWith('secret:') ? name.slice('secret:'.length) : name;
    if (typeof secretObj[direct] === 'string' && secretObj[direct].trim()) return secretObj[direct].trim();
    if (secretObj.secrets && typeof secretObj.secrets[direct] === 'string' && secretObj.secrets[direct].trim())
      return secretObj.secrets[direct].trim();
    return '';
  };

  const candidates = [];
  if (servers && typeof servers === 'object') {
    if (servers.servers && typeof servers.servers === 'object') candidates.push(...Object.entries(servers.servers));
    if (servers.mcpServers && typeof servers.mcpServers === 'object')
      candidates.push(...Object.entries(servers.mcpServers));
    if (Array.isArray(servers.servers)) candidates.push(...servers.servers.map((s) => [s.name ?? s.id ?? '', s]));
  }
  let headerToken = '';
  for (const [name, cfg] of candidates) {
    if (!cfg || typeof cfg !== 'object') continue;
    if (!/feishu|meego/i.test(String(name)) && !/project\.feishu\.cn/i.test(String(cfg.url ?? ''))) continue;
    const headers = cfg.headers;
    let raw = '';
    if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
      for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === 'x-mcp-token') raw = String(value ?? '');
      }
    } else if (Array.isArray(headers)) {
      for (const item of headers) {
        if (item && /^x-mcp-token$/i.test(String(item.name ?? ''))) raw = String(item.value ?? '');
      }
    } else if (typeof headers === 'string') {
      const m = /x-mcp-token\s*[:=]\s*([^\s,}]+)/i.exec(headers);
      if (m) raw = m[1];
    }
    if (!raw && typeof cfg.token === 'string') raw = cfg.token;
    if (!raw) continue;
    const resolved = resolvePlaceholder(raw, secretObj, env);
    if (resolved && resolved.length >= 8) {
      headerToken = resolved;
      break;
    }
  }
  if (headerToken) return { token: headerToken, source: 'global-mcp' };

  for (const name of ['feishuMcpToken', 'feishu_mcp_token', 'FEISHU_MCP_TOKEN']) {
    const value = findSecret(name);
    if (value && value.length >= 8) return { token: value, source: 'secrets' };
  }
  return null;
}

export class CredentialStore {
  /**
   * @param {object} options
   * @param {object|null} [options.dshCredentials] ctx.credentials adapter (readRecord/modifyRecord/deleteRecord)
   * @param {object} [options.meta] credentialMeta object owned by the registry (mutated by service)
   * @param {string} [options.globalMcpServersFile]
   * @param {string} [options.globalSecretsFile]
   * @param {Record<string,string|undefined>} [options.env]
   */
  constructor({
    dshCredentials = null,
    meta = null,
    globalMcpServersFile = 'D:/common-ai/global/mcp/servers.json',
    globalSecretsFile = 'D:/common-ai/local/secrets.json',
    env = process.env,
    fsImpl = fs,
    fsSyncImpl = fsSync,
  } = {}) {
    this.dsh = dshCredentials;
    this.meta = meta ?? defaultCredentialMeta();
    this.globalMcpServersFile = globalMcpServersFile;
    this.globalSecretsFile = globalSecretsFile;
    this.env = env;
    this.fs = fsImpl;
    this.fsSync = fsSyncImpl;
  }

  metaFor(kind) {
    assertCredentialKind(kind);
    if (!this.meta[kind]) this.meta[kind] = defaultCredentialState();
    return this.meta[kind];
  }

  _requireDsh() {
    if (!this.dsh || typeof this.dsh.readRecord !== 'function' || typeof this.dsh.modifyRecord !== 'function') {
      throw new BugDoctorError(
        'credentials_unavailable',
        'DSH 凭据库不可用：当前 Host 没有提供 ctx.credentials 服务，请改用自定义文件存储。',
      );
    }
    return this.dsh;
  }

  async _readDsh(kind) {
    if (!this.dsh || typeof this.dsh.readRecord !== 'function') return null;
    try {
      const record = await this.dsh.readRecord(DSH_KEY_BY_KIND[kind]);
      if (!record) return null;
      if (record.kind === 'api-key' && typeof record.key === 'string' && record.key.trim()) return record.key;
      return null;
    } catch {
      return null;
    }
  }

  async _writeDsh(kind, value) {
    const dsh = this._requireDsh();
    const key = DSH_KEY_BY_KIND[kind];
    await dsh.modifyRecord(key, async () => ({ kind: 'api-key', key: value }));
  }

  async _deleteDsh(kind) {
    if (!this.dsh || typeof this.dsh.deleteRecord !== 'function') return;
    try {
      await this.dsh.deleteRecord(DSH_KEY_BY_KIND[kind]);
    } catch {
      /* already absent */
    }
  }

  async _readFileValue(kind, filePath) {
    if (!filePath) return null;
    let text;
    try {
      text = await this.fs.readFile(filePath, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT') return null;
      throw new BugDoctorError(
        'credential_read_failed',
        `读取凭证文件失败：${filePath}（${error?.code ?? '未知错误'}）`,
      );
    }
    let obj;
    try {
      obj = JSON.parse(text);
    } catch {
      throw new BugDoctorError('credential_read_failed', `凭证文件不是合法 JSON：${filePath}`);
    }
    if (!obj || typeof obj !== 'object') return null;
    if (typeof obj[kind] === 'string' && obj[kind].trim()) return obj[kind];
    if (obj.kind === kind && typeof obj.value === 'string' && obj.value.trim()) return obj.value;
    if (
      obj.credentials &&
      typeof obj.credentials === 'object' &&
      typeof obj.credentials[kind] === 'string' &&
      obj.credentials[kind].trim()
    ) {
      return obj.credentials[kind];
    }
    if (obj.kind === undefined && typeof obj.value === 'string' && obj.value.trim()) return obj.value;
    return null;
  }

  async _writeFileValue(kind, value, filePath) {
    let existing = {};
    try {
      const text = await this.fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) existing = parsed;
    } catch {
      existing = {};
    }
    if (existing.credentials && typeof existing.credentials === 'object') {
      existing.credentials = { ...existing.credentials, [kind]: value };
      delete existing.kind;
      delete existing.value;
      // Keep the top-level shape too so consumers looking for {kind,value} keep working.
      existing.kind = kind;
      existing.value = value;
    } else {
      existing = { ...existing, kind, value, [kind]: value };
    }
    await writeJsonAtomic(filePath, existing, { mode: 0o600 });
    try {
      await this.fs.chmod(filePath, 0o600);
    } catch {
      /* Windows / restricted FS: best effort only */
    }
  }

  async _removeFileValue(kind, filePath) {
    if (!filePath) return;
    let text;
    try {
      text = await this.fs.readFile(filePath, 'utf8');
    } catch {
      return;
    }
    let obj;
    try {
      obj = JSON.parse(text);
    } catch {
      return;
    }
    if (!obj || typeof obj !== 'object') return;
    let changed = false;
    if (Object.prototype.hasOwnProperty.call(obj, kind)) {
      delete obj[kind];
      changed = true;
    }
    if (
      obj.credentials &&
      typeof obj.credentials === 'object' &&
      Object.prototype.hasOwnProperty.call(obj.credentials, kind)
    ) {
      delete obj.credentials[kind];
      changed = true;
    }
    if (obj.kind === kind) {
      delete obj.kind;
      delete obj.value;
      changed = true;
    }
    if (changed) await writeJsonAtomic(filePath, obj, { mode: 0o600 });
  }

  /** Read the secret for a kind according to its persisted storage mode. */
  async read(kind, metaOverride = null) {
    assertCredentialKind(kind);
    const meta = metaOverride ?? this.metaFor(kind);
    if (meta.storageMode === 'file' && meta.filePath) {
      try {
        return await this._readFileValue(kind, meta.filePath);
      } catch {
        return null;
      }
    }
    return this._readDsh(kind);
  }

  /**
   * Store a secret. Validates the target path for file mode.
   * @returns {Promise<{storageMode:'dsh'|'file', filePath:string|null}>}
   */
  async write(kind, value, storageMode = 'dsh', filePath = null) {
    assertCredentialKind(kind);
    const secret = String(value ?? '').trim();
    if (!secret) throw new BugDoctorError('invalid_credential', '凭证不能为空。');
    if (storageMode === 'file') {
      const target = String(filePath ?? '').trim();
      if (!target || !path.isAbsolute(target)) {
        throw new BugDoctorError('invalid_settings', '自定义保存位置需要填写绝对路径的 JSON 文件。');
      }
      await this._writeFileValue(kind, secret, target);
      return { storageMode: 'file', filePath: target };
    }
    if (storageMode !== 'dsh') {
      throw new BugDoctorError('invalid_settings', '凭证保存方式只能是 dsh 或 file。');
    }
    await this._writeDsh(kind, secret);
    return { storageMode: 'dsh', filePath: null };
  }

  /** Remove the secret from every backing location we know about. */
  async clear(kind) {
    assertCredentialKind(kind);
    const meta = this.metaFor(kind);
    await this._deleteDsh(kind);
    if (meta.filePath) await this._removeFileValue(kind, meta.filePath);
  }

  /** Whether the global Feishu MCP config appears importable (cheap existence check). */
  globalImportAvailable() {
    if (this.env.FEISHU_MCP_TOKEN || this.env.FEISHU_BUG_DOCTOR_FEISHU_TOKEN) return true;
    try {
      return Boolean(
        (this.globalMcpServersFile && fsSync.existsSync(this.globalMcpServersFile)) ||
        (this.globalSecretsFile && fsSync.existsSync(this.globalSecretsFile)),
      );
    } catch {
      return false;
    }
  }

  /** Read the global Feishu MCP token (env override + global servers/secrets). */
  async readGlobalFeishuToken() {
    const envToken = firstString(
      this.env.FEISHU_MCP_TOKEN,
      this.env.FEISHU_BUG_DOCTOR_FEISHU_TOKEN,
      this.env.FEISHU_BUG_DOCTOR_TOKEN,
    );
    if (envToken) return { token: envToken, source: 'env' };
    let servers;
    let secrets;
    try {
      servers = JSON.parse(await this.fs.readFile(this.globalMcpServersFile, 'utf8'));
    } catch {
      servers = null;
    }
    try {
      secrets = JSON.parse(await this.fs.readFile(this.globalSecretsFile, 'utf8'));
    } catch {
      secrets = null;
    }
    const found = extractGlobalFeishuToken({ servers, secrets, env: this.env });
    if (found) return found;
    throw new BugDoctorError(
      'not_available',
      '未能从全局 MCP 配置（servers.json / local/secrets.json）找到 feishuMcpToken；请在设置页手动粘贴 Token。',
    );
  }
}

export { DSH_KEY_BY_KIND };
