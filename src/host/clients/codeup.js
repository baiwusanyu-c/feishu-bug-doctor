/**
 * Yunxiao Codeup openapi-rdc client (MR creation + connectivity check).
 *
 * The change-request endpoints follow the documented openapi-rdc shape
 * (`/oapi/v1/codeup/organizations/{orgId}/repositories/{repoId}/changeRequests`). On 2026-12-24
 * the request payload was probed live with a real PAT using a NON-EXISTENT source branch (no
 * real MR created): `createFrom` is not part of the documented body and the backend enum rejects
 * BUG_DOCTOR; `sourceProjectId` / `targetProjectId` are required. All request construction is
 * isolated here so field-name tweaks stay in one file. Never log the PAT.
 */
import { fetchWithRetry, HttpError } from './http.js';

export class CodeupError extends Error {
  constructor(message, { code = 'codeup_api_error', status = 0, cause } = {}) {
    super(message);
    this.name = 'CodeupError';
    this.code = code;
    this.status = status;
    if (cause !== undefined) this.cause = cause;
  }
}

const DEFAULT_BASE = 'https://openapi-rdc.aliyuncs.com';

function asList(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['result', 'data', 'items', 'list', 'repositories']) {
    if (Array.isArray(data[key])) return data[key];
    if (data[key] && typeof data[key] === 'object') {
      const nested = asList(data[key]);
      if (nested.length) return nested;
    }
  }
  return [];
}

function unwrap(data) {
  if (data && typeof data === 'object' && data.result !== undefined && data.result !== null) return data.result;
  if (data && typeof data === 'object' && data.data !== undefined && data.data !== null && !Array.isArray(data.data))
    return data.data;
  return data;
}

function normalizeRepo(repo) {
  if (!repo || typeof repo !== 'object') return null;
  return {
    id: repo.id ?? repo.repositoryId ?? repo.repoId ?? repo.repository_id ?? null,
    name: repo.name ?? repo.repositoryName ?? null,
    pathWithNamespace: repo.pathWithNamespace ?? repo.path_with_namespace ?? repo.fullPath ?? repo.webUrl ?? null,
    webUrl: repo.webUrl ?? repo.web_url ?? repo.htmlUrl ?? null,
    defaultBranch: repo.defaultBranch ?? repo.default_branch ?? null,
    raw: repo,
  };
}

/** Coerce a repository id to the positive integer the change-request body expects. */
function asPositiveInt(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  return null;
}

/**
 * Live GetChangeRequest returns `status` (MERGED / UNDER_REVIEW / CLOSED ...), the list endpoint
 * returns `state`; older payloads may carry `merged` / `isMerged`. Prefer the explicit flag and
 * the MR `status`, then fall back to `state`.
 */
function isMergedChangeRequest(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.merged === true || data.isMerged === true) return true;
  const status = String(data.status ?? data.state ?? data.mergeStatus ?? '').toUpperCase();
  return status === 'MERGED' || status.includes('已合并');
}

function mapHttpError(error) {
  if (!(error instanceof HttpError)) {
    return new CodeupError(`云效请求失败：${error instanceof Error ? error.message : String(error)}`, {
      code: 'codeup_network_error',
      cause: error,
    });
  }
  if (error.status === 401 || error.status === 403) {
    return new CodeupError('云效 PAT 无效或无权限，请检查令牌及其代码库/合并请求 scope。', {
      code: 'codeup_auth_failed',
      status: error.status,
      cause: error,
    });
  }
  if (error.status === 404) {
    return new CodeupError('云效接口或仓库不存在（404），请确认组织 ID、仓库名及 PAT 权限。', {
      code: 'codeup_not_found',
      status: error.status,
      cause: error,
    });
  }
  return new CodeupError(`云效 API 调用失败：${error.message}`, {
    code: 'codeup_api_error',
    status: error.status,
    cause: error,
  });
}

export class CodeupClient {
  constructor({
    token,
    baseUrl = DEFAULT_BASE,
    fetchImpl = globalThis.fetch,
    timeoutMs = 30_000,
    retryDelayMs = 500,
  } = {}) {
    this.token = String(token ?? '');
    this.baseUrl = String(baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.retryDelayMs = retryDelayMs;
    this._repoCache = new Map();
  }

  _headers(extra = {}) {
    return {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-yunxiao-token': this.token,
      ...extra,
    };
  }

  async _request(method, endpoint, { query, body, attempts } = {}) {
    let url = `${this.baseUrl}${endpoint}`;
    if (query && Object.keys(query).length) {
      const qs = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
      }
      const q = qs.toString();
      if (q) url += `?${q}`;
    }
    try {
      const res = await fetchWithRetry(url, {
        method,
        headers: this._headers(),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        timeoutMs: this.timeoutMs,
        retryDelayMs: this.retryDelayMs,
        responseType: 'json',
        attempts: attempts ?? (method === 'GET' ? 2 : 1),
        idempotent: method === 'GET',
        fetchImpl: this.fetchImpl,
      });
      return res.data;
    } catch (error) {
      throw mapHttpError(error);
    }
  }

  /** GET repositories?search=<repoName>; returns a normalized list. */
  async listRepositories(orgId, search = '') {
    const data = await this._request('GET', `/oapi/v1/codeup/organizations/${encodeURIComponent(orgId)}/repositories`, {
      query: { search, perPage: 20, page: 1 },
    });
    return asList(data).map(normalizeRepo).filter(Boolean);
  }

  _pickRepository(list, repo) {
    if (!list.length) return null;
    const wanted = String(repo ?? '')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.git$/i, '');
    const repoName = wanted.split('/').filter(Boolean).pop() ?? wanted;
    return (
      list.find((r) => r.pathWithNamespace && String(r.pathWithNamespace).toLowerCase() === wanted.toLowerCase()) ??
      list.find((r) => r.webUrl && wanted && String(r.webUrl).toLowerCase().includes(wanted.toLowerCase())) ??
      list.find((r) => r.name && String(r.name).toLowerCase() === repoName.toLowerCase()) ??
      list[0]
    );
  }

  /**
   * Verify the PAT + repository reachability.
   * @returns {Promise<{ok:boolean, repositories:object[], repository:object|null}>}
   */
  async verify({ orgId, repo = '', repoName = '' } = {}) {
    if (!orgId) throw new CodeupError('无法从 remote 解析云效组织 ID', { code: 'codeup_org_missing' });
    const search = repoName || String(repo).split('/').filter(Boolean).pop() || '';
    const list = await this.listRepositories(orgId, search);
    const matched = this._pickRepository(list, repo);
    if (matched?.id !== undefined && matched?.id !== null) this._repoCache.set(`${orgId}:${repo}`, matched);
    return { ok: true, repositories: list, repository: matched };
  }

  async resolveRepository({ orgId, repo, repoName }) {
    const cacheKey = `${orgId}:${repo}`;
    if (this._repoCache.has(cacheKey)) return this._repoCache.get(cacheKey);
    const result = await this.verify({ orgId, repo, repoName });
    if (!result.repository) {
      throw new CodeupError(`云效组织 ${orgId} 下未找到仓库 ${repo || repoName}（或 PAT 无权访问）。`, {
        code: 'codeup_repo_not_found',
      });
    }
    this._repoCache.set(cacheKey, result.repository);
    return result.repository;
  }

  /**
   * Create (or re-use) a change request in the requirement's development branch.
   * @returns {Promise<{platform:'yunxiao', id:string, number:string, url:string, label:string, merged:boolean}>}
   */
  async createChangeRequest({ orgId, repo, repoName, title, description, sourceBranch, targetBranch }) {
    if (!orgId || !repo) throw new CodeupError('云效仓库信息缺失（orgId / repo）', { code: 'codeup_repo_missing' });
    const repository = await this.resolveRepository({ orgId, repo, repoName });
    const repoId = repository.id ?? repo;
    const projectId = asPositiveInt(repository.id);
    if (projectId === null) {
      throw new CodeupError('云效仓库缺少数字 ID，无法构造合并请求所需的 sourceProjectId / targetProjectId。', {
        code: 'codeup_repo_id_missing',
      });
    }
    const data = await this._request(
      'POST',
      `/oapi/v1/codeup/organizations/${encodeURIComponent(orgId)}/repositories/${encodeURIComponent(String(repoId))}/changeRequests`,
      {
        body: {
          title,
          description,
          sourceBranch,
          targetBranch,
          // Do NOT send createFrom: the documented CreateChangeRequest body has no such field
          // and the backend enum only accepts WEB / COMMAND_LINE (live probe 2026-12-24:
          // BUG_DOCTOR / API / web are rejected with "No enum constant ..."; COMMAND_LINE takes
          // a CLI path that needs a source commit). Omitting it is accepted by the API.
          sourceProjectId: projectId,
          targetProjectId: projectId,
        },
        attempts: 1,
      },
    );
    const d = unwrap(data) ?? {};
    const localId = d.localId ?? d.local_id ?? d.id ?? d.changeRequestId ?? d.change_request_id ?? d.number;
    // Live responses: `webUrl` is the repo root, `detailUrl` is the MR page (/change/<localId>).
    // Prefer detailUrl; keep the other aliases for API variants / mocks.
    const webUrl = d.detailUrl ?? d.detail_url ?? d.webUrl ?? d.web_url ?? d.url ?? d.htmlUrl ?? '';
    if (localId === undefined || localId === null) {
      throw new CodeupError('云效创建合并请求成功但响应缺少 localId，无法定位 MR。', { code: 'codeup_parse_error' });
    }
    return {
      platform: 'yunxiao',
      id: String(localId),
      number: String(localId),
      url: String(webUrl || ''),
      label: `云效合并请求 !${localId}`,
      merged: isMergedChangeRequest(d),
    };
  }

  /** Best-effort MR merged check (endpoint shape unverified; returns false on any error). */
  async getChangeRequest({ orgId, repo, repoName, id }) {
    try {
      const repository = await this.resolveRepository({ orgId, repo, repoName });
      const repoId = repository.id ?? repo;
      const data = await this._request(
        'GET',
        `/oapi/v1/codeup/organizations/${encodeURIComponent(orgId)}/repositories/${encodeURIComponent(String(repoId))}/changeRequests/${encodeURIComponent(String(id))}`,
      );
      const d = unwrap(data) ?? {};
      return { merged: isMergedChangeRequest(d), raw: d };
    } catch {
      return { merged: false, raw: null };
    }
  }
}
