/**
 * Shared fetch wrapper for all outbound HTTP: 30s timeout, error normalisation and
 * idempotent-only retries.
 *
 * Retry policy: only `GET` requests (and explicitly marked `idempotent: true` requests such as
 * MCP tools/list / initialize) are retried. POSTs that create resources (MR/PR, webhook,
 * tools/call) are NEVER retried here; domain callers may retry them at a higher level.
 */

export class HttpError extends Error {
  constructor(message, { status = 0, code = 'http_error', body = '', url = '', retryable = false, cause } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.body = body;
    this.url = url;
    this.retryable = retryable;
    if (cause !== undefined) this.cause = cause;
  }
}

export function isAuthStatus(status) {
  return status === 401 || status === 403;
}

function shortBody(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function errorFromBody(bodyText, fallback) {
  const text = String(bodyText ?? '');
  if (!text.trim()) return fallback;
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj === 'object') {
      const candidate =
        obj.message ??
        obj.msg ??
        obj.errorDescription ??
        obj.error_description ??
        obj.errorMessage ??
        obj.error?.message ??
        obj.error ??
        obj.StatusMessage ??
        obj.Message;
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().slice(0, 300);
    }
  } catch {
    /* not JSON */
  }
  return shortBody(text) || fallback;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

/**
 * Fetch with timeout + optional (idempotent-only) retries.
 *
 * @param {string} url
 * @param {object} [options]
 * @param {'GET'|'POST'|'PUT'|'DELETE'} [options.method]
 * @param {Record<string,string>} [options.headers]
 * @param {string|Uint8Array} [options.body]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.attempts]          total attempts; defaults 2 for GET, 1 otherwise
 * @param {boolean} [options.idempotent]       explicitly allow retry for a non-GET request
 * @param {number} [options.retryDelayMs]
 * @param {'text'|'json'|'arrayBuffer'} [options.responseType]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<{status:number, headers:Headers, data:any}>}
 */
export async function fetchWithRetry(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 30_000,
    attempts,
    idempotent = false,
    retryDelayMs = 400,
    responseType = 'json',
    fetchImpl = globalThis.fetch,
    signal,
  } = options;
  const verb = String(method).toUpperCase();
  const allowRetry = verb === 'GET' || idempotent === true;
  const totalAttempts = Math.max(1, attempts ?? (allowRetry ? 2 : 1));
  let lastError;
  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    let timeoutSignal;
    try {
      timeoutSignal = AbortSignal.timeout(timeoutMs);
    } catch {
      timeoutSignal = undefined;
    }
    let combined = timeoutSignal;
    if (signal) {
      try {
        combined = timeoutSignal ? AbortSignal.any([signal, timeoutSignal]) : signal;
      } catch {
        combined = signal;
      }
    }
    let response;
    try {
      response = await fetchImpl(url, {
        method: verb,
        headers,
        ...(body !== undefined ? { body } : {}),
        ...(combined ? { signal: combined } : {}),
      });
    } catch (error) {
      const abortedExternally = Boolean(signal?.aborted);
      const isTimeout =
        error?.name === 'TimeoutError' ||
        error?.name === 'AbortError' ||
        /timeout|aborted/i.test(String(error?.message ?? ''));
      const message = abortedExternally
        ? '请求已取消'
        : isTimeout
          ? `请求超时（${Math.round(timeoutMs / 1000)}s）：${new URL(url).host}`
          : `网络请求失败（${new URL(url).host}）：${error instanceof Error ? error.message : String(error)}`;
      lastError = new HttpError(message, {
        code: abortedExternally ? 'aborted' : isTimeout ? 'timeout' : 'network',
        url,
        retryable: true,
        cause: error,
      });
      if (allowRetry && attempt < totalAttempts && !abortedExternally) {
        await sleep(retryDelayMs * attempt);
        continue;
      }
      throw lastError;
    }

    let rawText = '';
    let parsed;
    try {
      if (responseType === 'arrayBuffer') {
        parsed = await response.arrayBuffer();
      } else {
        rawText = await response.text();
        if (responseType === 'json') {
          if (rawText.trim()) {
            try {
              parsed = JSON.parse(rawText);
            } catch {
              parsed = undefined;
            }
          }
        } else {
          parsed = rawText;
        }
      }
    } catch (error) {
      lastError = new HttpError(`读取响应失败：${error instanceof Error ? error.message : String(error)}`, {
        status: response.status,
        code: 'read_failed',
        url,
        retryable: true,
        cause: error,
      });
      if (allowRetry && attempt < totalAttempts) {
        await sleep(retryDelayMs * attempt);
        continue;
      }
      throw lastError;
    }

    if (!response.ok) {
      const extracted = errorFromBody(rawText, `HTTP ${response.status}`);
      const code = response.status === 401 ? 'unauthorized' : response.status === 403 ? 'forbidden' : 'http_error';
      lastError = new HttpError(`${extracted}（HTTP ${response.status}）`, {
        status: response.status,
        code,
        body: rawText,
        url,
        retryable: response.status >= 500 || response.status === 429 || response.status === 408,
      });
      if (allowRetry && attempt < totalAttempts && lastError.retryable) {
        await sleep(retryDelayMs * attempt);
        continue;
      }
      throw lastError;
    }

    if (responseType === 'json' && rawText.trim() && parsed === undefined) {
      lastError = new HttpError(`响应不是合法 JSON（${new URL(url).host}）`, {
        status: response.status,
        code: 'invalid_json',
        body: rawText,
        url,
      });
      if (allowRetry && attempt < totalAttempts) {
        await sleep(retryDelayMs * attempt);
        continue;
      }
      throw lastError;
    }
    return { status: response.status, headers: response.headers, data: parsed };
  }
  throw lastError ?? new HttpError('请求失败', { url });
}
