/**
 * GitHub REST client: PAT verification, PR creation and merged check.
 * Documented, stable endpoints:
 *   GET  /user
 *   GET  /repos/{owner}/{repo}
 *   GET  /repos/{owner}/{repo}/pulls?state=open&head={owner}:{branch}&base={base}
 *   POST /repos/{owner}/{repo}/pulls
 *   GET  /repos/{owner}/{repo}/pulls/{number}
 */
import { fetchWithRetry, HttpError } from './http.js';

export class GithubError extends Error {
  constructor(message, { code = 'github_api_error', status = 0, cause } = {}) {
    super(message);
    this.name = 'GithubError';
    this.code = code;
    this.status = status;
    if (cause !== undefined) this.cause = cause;
  }
}

const DEFAULT_BASE = 'https://api.github.com';

function mapHttpError(error) {
  if (!(error instanceof HttpError)) {
    return new GithubError(`GitHub 请求失败：${error instanceof Error ? error.message : String(error)}`, {
      code: 'github_network_error',
      cause: error,
    });
  }
  if (error.status === 401 || error.status === 403) {
    return new GithubError('GitHub PAT 无效或权限不足（需要 contents:write + pull_requests:write）。', {
      code: 'github_auth_failed',
      status: error.status,
      cause: error,
    });
  }
  if (error.status === 404) {
    return new GithubError('GitHub 仓库或接口不存在（404），请确认 owner/repo 与 PAT 授权范围。', {
      code: 'github_not_found',
      status: error.status,
      cause: error,
    });
  }
  return new GithubError(`GitHub API 调用失败：${error.message}`, {
    code: 'github_api_error',
    status: error.status,
    cause: error,
  });
}

function normalizePull(pull) {
  if (!pull || typeof pull !== 'object') return null;
  const number = pull.number ?? pull.id;
  return {
    platform: 'github',
    id: String(pull.id ?? number),
    number: number !== undefined ? Number(number) : undefined,
    url: String(pull.html_url ?? pull.url ?? ''),
    label: `GitHub PR #${number}`,
    merged: Boolean(pull.merged),
  };
}

export class GithubClient {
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
  }

  _headers(extra = {}) {
    return {
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      authorization: `Bearer ${this.token}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'feishu-bug-doctor',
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

  /** GET /user and, when provided, GET /repos/{owner}/{repo}. */
  async verify({ owner, repo } = {}) {
    const user = await this._request('GET', '/user');
    let repository = null;
    if (owner && repo) {
      repository = await this._request('GET', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
    }
    return {
      ok: true,
      login: user?.login ?? null,
      repository: repository
        ? { fullName: repository.full_name, defaultBranch: repository.default_branch, private: repository.private }
        : null,
    };
  }

  async findOpenPull({ owner, repo, head, base }) {
    try {
      const pulls = await this._request(
        'GET',
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
        {
          query: { state: 'open', head: `${owner}:${head}`, base },
        },
      );
      if (Array.isArray(pulls) && pulls.length) return normalizePull(pulls[0]);
    } catch {
      /* lookup is best effort */
    }
    return null;
  }

  /**
   * Create a PR; if GitHub answers 422 "already exists" (e.g. rework after a previous PR was
   * kept), return the existing open PR instead of failing.
   */
  async createPullRequest({ owner, repo, title, head, base, body }) {
    if (!owner || !repo) throw new GithubError('GitHub 仓库信息缺失（owner/repo）', { code: 'github_repo_missing' });
    try {
      const pull = await this._request(
        'POST',
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
        {
          body: { title, head, base, body },
          attempts: 1,
        },
      );
      return normalizePull(pull);
    } catch (error) {
      // 422 usually means "A pull request already exists for owner:branch" (e.g. rework after
      // a previous PR was kept). Try to return that existing open PR instead of failing.
      if (error instanceof GithubError && error.status === 422) {
        const existing = await this.findOpenPull({ owner, repo, head, base });
        if (existing) return existing;
      }
      throw error;
    }
  }

  async getPullRequest({ owner, repo, number }) {
    try {
      const pull = await this._request(
        'GET',
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${encodeURIComponent(String(number))}`,
      );
      return { merged: Boolean(pull?.merged ?? pull?.merged_at), raw: pull };
    } catch {
      return { merged: false, raw: null };
    }
  }
}
