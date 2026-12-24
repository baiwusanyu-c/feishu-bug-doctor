// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CredentialStore,
  extractGlobalFeishuToken,
  defaultCredentialMeta,
  CREDENTIAL_KINDS,
  credentialTail,
} from '../../src/host/credentials.js';
import { BugDoctorError } from '../../src/host/errors.js';
import { FakeDshCredentials, makeTempDir } from './helpers.js';

describe('CredentialStore — DSH credential store mode', () => {
  it('writes an api-key record under feishu-bug-doctor/<id>, reads it back, clears it', async () => {
    const dsh = new FakeDshCredentials();
    const meta = defaultCredentialMeta();
    const store = new CredentialStore({ dshCredentials: dsh, meta, env: {} });
    await store.write('feishuMcpToken', 'tok-abc-123456', 'dsh');
    const key = 'feishu-bug-doctor/feishu-mcp';
    expect(dsh.map.get(key)).toEqual({ kind: 'api-key', key: 'tok-abc-123456' });
    expect(await store.read('feishuMcpToken')).toBe('tok-abc-123456');
    // each kind has its own key
    await store.write('githubPat', 'ghp_abcdef123456', 'dsh');
    expect(dsh.map.get('feishu-bug-doctor/github-pat')).toEqual({ kind: 'api-key', key: 'ghp_abcdef123456' });
    expect(await store.read('feishuMcpToken')).toBe('tok-abc-123456');

    await store.clear('feishuMcpToken');
    expect(await store.read('feishuMcpToken')).toBeNull();
    expect(dsh.map.has(key)).toBe(false);
    expect(await store.read('githubPat')).toBe('ghp_abcdef123456');
  });

  it('missing credentials store fails with a readable error for DSH mode', async () => {
    const store = new CredentialStore({ dshCredentials: null, meta: defaultCredentialMeta(), env: {} });
    await expect(store.write('codeupPat', 'x', 'dsh')).rejects.toMatchObject({ code: 'credentials_unavailable' });
    expect(await store.read('codeupPat')).toBeNull();
  });

  it('all five kinds are enumerated and tails are only the last 4 characters', () => {
    expect([...CREDENTIAL_KINDS].sort()).toEqual(
      ['codeupPat', 'feishuBotSecret', 'feishuBotWebhook', 'feishuMcpToken', 'githubPat'].sort(),
    );
    expect(credentialTail('abcdefghijkl')).toBe('ijkl');
    expect(credentialTail('')).toBeNull();
    const meta = defaultCredentialMeta();
    expect(Object.keys(meta).sort()).toEqual([...CREDENTIAL_KINDS].sort());
    expect(meta.feishuMcpToken).toMatchObject({ configured: false, storageMode: 'dsh', verifyStatus: 'unknown' });
  });
});

describe('CredentialStore — custom file mode', () => {
  it('writes {kind,value} JSON (plus per-kind field), reads it, restricts permissions best-effort', async () => {
    const dir = await makeTempDir('fbd-cred-');
    const file = path.join(dir, 'secret.json');
    const dsh = new FakeDshCredentials();
    const store = new CredentialStore({ dshCredentials: dsh, meta: defaultCredentialMeta(), env: {} });
    metaFor(store, 'codeupPat', { storageMode: 'file', filePath: file });
    await store.write('codeupPat', 'pat-secret-9999', 'file', file);
    const raw = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(raw.kind).toBe('codeupPat');
    expect(raw.value).toBe('pat-secret-9999');
    expect(raw.codeupPat).toBe('pat-secret-9999');
    expect(await store.read('codeupPat')).toBe('pat-secret-9999');
    // dsh store was not touched in file mode
    expect(dsh.map.size).toBe(0);

    await store.clear('codeupPat');
    const after = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(after.codeupPat).toBeUndefined();
    expect(after.kind).toBeUndefined();
    expect(await store.read('codeupPat')).toBeNull();
  });

  it('a shared file can hold several kinds and clearing one leaves the others intact', async () => {
    const dir = await makeTempDir('fbd-cred-');
    const file = path.join(dir, 'shared.json');
    const store = new CredentialStore({ meta: defaultCredentialMeta(), env: {} });
    metaFor(store, 'feishuMcpToken', { storageMode: 'file', filePath: file });
    metaFor(store, 'githubPat', { storageMode: 'file', filePath: file });
    await store.write('feishuMcpToken', 'feishu-token-1111', 'file', file);
    await store.write('githubPat', 'github-token-2222', 'file', file);
    expect(await store.read('feishuMcpToken')).toBe('feishu-token-1111');
    expect(await store.read('githubPat')).toBe('github-token-2222');
    await store.clear('feishuMcpToken');
    expect(await store.read('feishuMcpToken')).toBeNull();
    expect(await store.read('githubPat')).toBe('github-token-2222');
  });

  it('rejects relative file paths and empty values', async () => {
    const store = new CredentialStore({ meta: defaultCredentialMeta(), env: {} });
    await expect(store.write('codeupPat', 'x', 'file', 'relative/secret.json')).rejects.toMatchObject({
      code: 'invalid_settings',
    });
    await expect(store.write('codeupPat', '   ', 'dsh')).rejects.toMatchObject({ code: 'invalid_credential' });
    await expect(store.write('not-a-kind', 'x', 'dsh')).rejects.toMatchObject({ code: 'invalid_credential' });
  });
});

function metaFor(store, kind, patch) {
  store.meta[kind] = { ...store.meta[kind], ...patch };
}

describe('global Feishu token import', () => {
  const servers = {
    version: 1,
    servers: {
      'feishu-project': {
        transport: 'streamable-http',
        url: 'https://project.feishu.cn/mcp_server/v1',
        headers: { 'X-Mcp-Token': '${secret:feishuMcpToken}' },
      },
    },
  };
  const secrets = { feishuMcpToken: 'global-token-abcd1234' };

  it('extractGlobalFeishuToken resolves ${secret:...} from secrets.json', () => {
    const found = extractGlobalFeishuToken({ servers, secrets, env: {} });
    expect(found).toEqual({ token: 'global-token-abcd1234', source: 'global-mcp' });
  });

  it('supports env override, direct secrets fallback and literal headers', () => {
    expect(extractGlobalFeishuToken({ servers, secrets, env: { FEISHU_MCP_TOKEN: 'env-token-99999999' } }).source).toBe(
      'env',
    );
    expect(extractGlobalFeishuToken({ servers: null, secrets, env: {} })).toEqual({
      token: 'global-token-abcd1234',
      source: 'secrets',
    });
    expect(
      extractGlobalFeishuToken({
        servers: { servers: { feishu: { headers: { 'x-mcp-token': 'literal-token-1234' } } } },
        secrets: {},
        env: {},
      }),
    ).toEqual({ token: 'literal-token-1234', source: 'global-mcp' });
    expect(extractGlobalFeishuToken({ servers, secrets: {}, env: {} })).toBeNull();
  });

  it('readGlobalFeishuToken reads temp config files; env wins; missing files produce a readable error', async () => {
    const dir = await makeTempDir('fbd-global-');
    const serversFile = path.join(dir, 'servers.json');
    const secretsFile = path.join(dir, 'secrets.json');
    await fs.writeFile(serversFile, JSON.stringify(servers), 'utf8');
    await fs.writeFile(secretsFile, JSON.stringify(secrets), 'utf8');
    const store = new CredentialStore({
      meta: defaultCredentialMeta(),
      globalMcpServersFile: serversFile,
      globalSecretsFile: secretsFile,
      env: {},
    });
    expect(store.globalImportAvailable()).toBe(true);
    expect((await store.readGlobalFeishuToken()).token).toBe('global-token-abcd1234');

    const envStore = new CredentialStore({
      meta: defaultCredentialMeta(),
      globalMcpServersFile: serversFile,
      globalSecretsFile: secretsFile,
      env: { FEISHU_MCP_TOKEN: 'env-token-99999999' },
    });
    expect((await envStore.readGlobalFeishuToken()).source).toBe('env');

    const missing = new CredentialStore({
      meta: defaultCredentialMeta(),
      globalMcpServersFile: path.join(dir, 'nope.json'),
      globalSecretsFile: path.join(dir, 'nope2.json'),
      env: {},
    });
    expect(missing.globalImportAvailable()).toBe(false);
    await expect(missing.readGlobalFeishuToken()).rejects.toBeInstanceOf(BugDoctorError);
    await expect(missing.readGlobalFeishuToken()).rejects.toMatchObject({ code: 'not_available' });
  });

  it('global import copies the token into the DSH store (not into config)', async () => {
    const dir = await makeTempDir('fbd-global-');
    const serversFile = path.join(dir, 'servers.json');
    const secretsFile = path.join(dir, 'secrets.json');
    await fs.writeFile(serversFile, JSON.stringify(servers), 'utf8');
    await fs.writeFile(secretsFile, JSON.stringify(secrets), 'utf8');
    const dsh = new FakeDshCredentials();
    const store = new CredentialStore({
      dshCredentials: dsh,
      meta: defaultCredentialMeta(),
      globalMcpServersFile: serversFile,
      globalSecretsFile: secretsFile,
      env: {},
    });
    const found = await store.readGlobalFeishuToken();
    await store.write('feishuMcpToken', found.token, 'dsh');
    expect(dsh.map.get('feishu-bug-doctor/feishu-mcp')).toEqual({ kind: 'api-key', key: 'global-token-abcd1234' });
  });
});
