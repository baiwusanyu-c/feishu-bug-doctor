/**
 * Feishu Project (Meego) MCP client — streamable HTTP JSON-RPC.
 *
 * Verified against the live endpoint on 2026-12-23 (DSH 0.3.0-rc.4 machine):
 *   POST https://project.feishu.cn/mcp_server/v1
 *   headers: content-type: application/json, accept: application/json, text/event-stream,
 *            X-Mcp-Token: <token>, Mcp-Session-Id: <returned by initialize>
 *   initialize -> notifications/initialized -> tools/call
 *   tools/call result: { content: [{type:'text', text:'<json>'}, ...], structuredContent? }
 *
 * Tool names / field keys used below were probed from the real server:
 *   search_project_info {} -> {projects:[{project_key, name, simple_name}]}
 *   list_todo {action:'todo', todo_scope:'all'} -> {total, list:[{work_item_info:{work_item_id,
 *       work_item_type_key, work_item_name}, project_key, project_name, ...}]}
 *   search_by_mql -> {list:[{group_infos:[{group_id}], count}], session_id,
 *       data:{ "<group>": [{moql_field_list:[{key, value:{long_value|string_value|
 *       user_value_list|key_label_value|key_label_value_list}}]}]}}
 *   get_workitem_brief {work_item_id, fields:['_all']} -> {work_item_attribute:{...},
 *       work_item_fields:[{key,name,value}], pagination}
 *   get_transitable_states -> {state_key, state_name, transition:[{id,state_key,state_name,...}]}
 *   get_download_url -> {download_url, sign, is_multipart}
 *
 * Defect relationship fields in the chapanda_project space: status `work_item_status`,
 * current owner `current_status_operator`, linked requirement `_field_linked_story`.
 * `queryPendingDefects` reads `list_workitem_field_config` only as a fallback hint; if a space
 * uses different field keys it falls back to list_todo + brief re-check.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchWithRetry, HttpError } from './http.js';
import { parseFeishuWorkItemUrl, parseWorkItemId } from '../util/ids.js';

export class FeishuMcpError extends Error {
  constructor(message, { code = 'feishu_mcp_error', status = 0, tool = null, cause } = {}) {
    super(message);
    this.name = 'FeishuMcpError';
    this.code = code;
    this.status = status;
    this.tool = tool;
    if (cause !== undefined) this.cause = cause;
  }
}

const MCP_PROTOCOL_VERSION = '2025-03-26';
const DEFAULT_ENDPOINT = 'https://project.feishu.cn/mcp_server/v1';

/* ------------------------------------------------------------------ parsing helpers */

function parseRpcMessages(text, contentType) {
  const messages = [];
  const raw = String(text ?? '');
  if (!raw.trim()) return messages;
  if (String(contentType ?? '').includes('text/event-stream')) {
    for (const block of raw.replace(/\r\n/g, '\n').split('\n\n')) {
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (!data) continue;
      try {
        messages.push(JSON.parse(data));
      } catch {
        /* ignore keep-alive / malformed frame */
      }
    }
    return messages;
  }
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) messages.push(...parsed);
    else messages.push(parsed);
  } catch {
    /* not JSON */
  }
  return messages;
}

/**
 * Parse a `tools/call` result into a JS value.
 * structuredContent wins when present; otherwise the first JSON text block; otherwise text.
 */
export function parseToolResult(result) {
  if (result === undefined || result === null) return null;
  if (typeof result === 'object' && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const content = Array.isArray(result?.content) ? result.content : [];
  const texts = content.filter((b) => b && typeof b.text === 'string').map((b) => b.text);
  for (const text of texts) {
    try {
      const parsed = JSON.parse(text);
      if (parsed !== null && parsed !== undefined) return parsed;
    } catch {
      /* plain text block (log id etc.) */
    }
  }
  if (texts.length) return texts.join('\n');
  if (result && typeof result === 'object' && !Array.isArray(result.content)) {
    if ('content' in result || 'isError' in result) return null;
    return result;
  }
  return null;
}

function toolErrorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const texts = content.filter((b) => b && typeof b.text === 'string').map((b) => b.text);
  const joined = texts.join(' ').replace(/\s+/g, ' ').trim();
  if (!joined) return '飞书项目工具调用失败';
  // Sometimes the error text is itself a JSON error envelope.
  try {
    const parsed = JSON.parse(texts[0]);
    if (parsed?.error) return typeof parsed.error === 'string' ? parsed.error : (parsed.error.message ?? joined);
    if (parsed?.message) return String(parsed.message);
  } catch {
    /* plain text */
  }
  return joined.slice(0, 500);
}

function decodeMqlValue(field) {
  const value = field?.value;
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return value;
  if ('long_value' in value) return value.long_value === null ? null : Number(value.long_value);
  if ('string_value' in value) return value.string_value;
  if ('bool_value' in value) return value.bool_value;
  if ('double_value' in value) return value.double_value;
  if ('user_value_list' in value) {
    return (value.user_value_list ?? []).map((u) => ({
      key: u.user_key ?? u.key ?? '',
      name: u.name_cn ?? u.name_en ?? u.name ?? '',
      email: u.email ?? '',
    }));
  }
  if ('key_label_value' in value) {
    const item = value.key_label_value;
    return item ? { key: item.key, label: item.label } : null;
  }
  if ('key_label_value_list' in value) {
    return (value.key_label_value_list ?? []).map((item) => ({ key: item.key, label: item.label }));
  }
  if ('text_value' in value) return value.text_value;
  // Unknown shape: return the first primitive we can find.
  const first = Object.values(value)[0];
  return first === undefined ? null : first;
}

/**
 * Decode a search_by_mql response into flat row objects.
 * @returns {{rows: object[], count: number, sessionId: string|null, groupId: string|null}}
 */
export function decodeMqlResponse(data) {
  const out = { rows: [], count: 0, sessionId: null, groupId: null };
  if (!data || typeof data !== 'object') return out;
  out.sessionId = data.session_id ?? null;
  const list = Array.isArray(data.list) ? data.list : [];
  if (list.length) {
    const first = list[0] ?? {};
    const groupInfos = Array.isArray(first.group_infos) ? first.group_infos : [];
    if (groupInfos.length) out.groupId = String(groupInfos[0].group_id ?? groupInfos[0].id ?? '');
    const count = first.count ?? groupInfos[0]?.count ?? 0;
    out.count = Number(count) || 0;
  }
  const dataObj = data.data && typeof data.data === 'object' ? data.data : {};
  for (const groupRows of Object.values(dataObj)) {
    if (!Array.isArray(groupRows)) continue;
    for (const row of groupRows) {
      const fields = row?.moql_field_list ?? row?.field_list ?? [];
      const obj = {};
      for (const field of fields) {
        if (!field || !field.key) continue;
        obj[field.key] = decodeMqlValue(field);
      }
      out.rows.push(obj);
    }
  }
  return out;
}

function labelOf(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.length ? labelOf(value[0]) : '';
  if (typeof value === 'object') return String(value.label ?? value.name ?? value.value ?? value.key ?? '');
  return '';
}

function keyOf(value) {
  if (!value) return '';
  if (Array.isArray(value)) return keyOf(value[0]);
  if (typeof value === 'object') return String(value.key ?? value.id ?? value.value ?? '');
  return String(value);
}

function toList(data, keys = []) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of keys) if (Array.isArray(data[key])) return data[key];
  return [];
}

function normalizeSpaces(data) {
  const list = toList(data, ['projects', 'spaces', 'list', 'items']);
  return list
    .map((item) => ({
      id: String(item.project_key ?? item.id ?? item.key ?? item.simple_name ?? ''),
      name: item.name ?? item.project_name ?? undefined,
      simpleName: item.simple_name ?? item.simpleName ?? null,
    }))
    .filter((s) => s.id);
}

function escapeMql(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

/**
 * Build the MQL used to pull "my pending defects linked to this requirement".
 * Exported for tests.
 */
export function buildPendingDefectsMql({ spaceName, pendingStatus, requirementWorkItemId }) {
  return [
    'SELECT `work_item_id`, `name`, `work_item_status`, `current_status_operator`, `_field_linked_story`, `priority`',
    `FROM \`${escapeMql(spaceName)}\`.\`缺陷\``,
    `WHERE \`work_item_status\` = '${escapeMql(pendingStatus)}'`,
    `AND \`_field_linked_story\` = '<id:${escapeMql(requirementWorkItemId)}>'`,
    'AND array_contains(`current_status_operator`, current_login_user())',
  ].join(' ');
}

function feishuUrl(projectKey, journey, workItemId) {
  const key = projectKey || 'project';
  return `https://project.feishu.cn/${encodeURIComponent(String(key))}/${journey}/detail/${workItemId}`;
}

function fileNameFromUrl(url, fallback = 'attachment') {
  try {
    const pathname = new URL(url).pathname;
    const base = pathname.split('/').filter(Boolean).pop() ?? fallback;
    return decodeURIComponent(base).slice(0, 120) || fallback;
  } catch {
    return fallback;
  }
}

function extractAttachmentUrls(description) {
  const text = String(description ?? '');
  const urls = [];
  const seen = new Set();
  const push = (url, kind, label) => {
    const clean = String(url ?? '').replace(/[)>.,;]+$/, '');
    if (!/^https?:\/\//i.test(clean) || seen.has(clean)) return;
    seen.add(clean);
    urls.push({ kind, url: clean, name: label || fileNameFromUrl(clean) });
  };
  for (const m of text.matchAll(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) push(m[2], 'image', m[1]);
  for (const m of text.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
    if (!m[2].includes('project.feishu.cn')) continue;
    push(m[2], 'link', m[1]);
  }
  return urls;
}

function normalizeComments(data) {
  const list = toList(data, ['comments', 'list', 'items']);
  return list.map((c, index) => {
    const rawContent = c?.content ?? c?.comment_content ?? c?.text ?? c?.comment ?? '';
    let content = rawContent;
    if (rawContent && typeof rawContent === 'object') content = JSON.stringify(rawContent);
    const author =
      c?.creator?.name ??
      c?.creator_name ??
      c?.author?.name ??
      c?.author_name ??
      c?.user?.name ??
      c?.created_by?.name ??
      '';
    const createdAt = c?.created_at ?? c?.createdAt ?? c?.create_time ?? c?.created_time ?? '';
    return {
      id: String(c?.id ?? c?.comment_id ?? index),
      author: String(author ?? ''),
      content: String(content ?? ''),
      createdAt:
        createdAt === '' ? '' : typeof createdAt === 'number' ? new Date(createdAt).toISOString() : String(createdAt),
      raw: c,
    };
  });
}

/* ----------------------------------------------------------------------- client */

export class FeishuMcpClient {
  /**
   * @param {object} options
   * @param {string} options.token
   * @param {string} [options.endpoint]
   * @param {typeof fetch} [options.fetchImpl]
   */
  constructor({
    token,
    endpoint = DEFAULT_ENDPOINT,
    fetchImpl = globalThis.fetch,
    timeoutMs = 30_000,
    retryDelayMs = 500,
    maxPages = 6,
  } = {}) {
    this.token = String(token ?? '');
    this.endpoint = endpoint || DEFAULT_ENDPOINT;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.retryDelayMs = retryDelayMs;
    this.maxPages = maxPages;
    this.sessionId = null;
    this.initialized = false;
    this._initPromise = null;
    this._nextId = 1;
    this._spacesCache = null;
  }

  _headers(extra = {}) {
    return {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-mcp-token': this.token,
      ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
      ...extra,
    };
  }

  async _post(payload, { attempts = 1, idempotent = false } = {}) {
    let response;
    try {
      response = await fetchWithRetry(this.endpoint, {
        method: 'POST',
        headers: this._headers(),
        body: JSON.stringify(payload),
        timeoutMs: this.timeoutMs,
        retryDelayMs: this.retryDelayMs,
        responseType: 'text',
        attempts,
        idempotent,
        fetchImpl: this.fetchImpl,
      });
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.status === 401 || error.status === 403) {
          throw new FeishuMcpError('飞书项目 MCP Token 无效或已过期，请重新保存并验证 Token。', {
            code: 'feishu_token_invalid',
            status: error.status,
            cause: error,
          });
        }
        throw new FeishuMcpError(`飞书项目 MCP 请求失败：${error.message}`, {
          code: 'feishu_mcp_http_error',
          status: error.status,
          cause: error,
        });
      }
      throw new FeishuMcpError(`飞书项目 MCP 请求失败：${error instanceof Error ? error.message : String(error)}`, {
        code: 'feishu_mcp_network_error',
        cause: error,
      });
    }
    const sessionId = response.headers?.get?.('mcp-session-id') ?? null;
    if (sessionId) this.sessionId = sessionId;
    const messages = parseRpcMessages(response.data, response.headers?.get?.('content-type') ?? '');
    return { status: response.status, messages };
  }

  async _initialize() {
    const { messages } = await this._post(
      {
        jsonrpc: '2.0',
        id: this._nextId++,
        method: 'initialize',
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'feishu-bug-doctor', version: '1.0.0' },
        },
      },
      { attempts: 2, idempotent: true },
    );
    const response = messages.find((m) => m && m.id !== undefined && m.id !== null) ?? messages[0];
    if (!response)
      throw new FeishuMcpError('飞书项目 MCP initialize 未返回结果', { code: 'feishu_mcp_protocol_error' });
    if (response.error) {
      throw new FeishuMcpError(
        `飞书项目 MCP initialize 失败：${response.error.message ?? JSON.stringify(response.error)}`,
        {
          code: 'feishu_mcp_protocol_error',
        },
      );
    }
    // notifications/initialized — a notification (no id); the server normally answers 202.
    try {
      await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { attempts: 1 });
    } catch (error) {
      // Some MCP servers reject the notification body when a session is not required; tolerate.
      if (!(error instanceof FeishuMcpError && error.status === 400)) throw error;
    }
    this.initialized = true;
  }

  async ensureSession() {
    if (this.initialized) return;
    if (!this._initPromise) {
      this._initPromise = this._initialize().catch((error) => {
        this._initPromise = null;
        this.initialized = false;
        throw error;
      });
    }
    await this._initPromise;
  }

  _resetSession() {
    this.initialized = false;
    this._initPromise = null;
    this.sessionId = null;
  }

  async _rpc(method, params, { idempotent = false, allowSessionRetry = true } = {}) {
    await this.ensureSession();
    const id = this._nextId++;
    const { messages } = await this._post(
      { jsonrpc: '2.0', id, method, params },
      { attempts: idempotent ? 2 : 1, idempotent },
    );
    const response = messages.find((m) => m && m.id === id) ?? messages.find((m) => m && m.id !== undefined) ?? null;
    if (!response) {
      // A session may have expired; re-initialize once and retry.
      if (allowSessionRetry && this.sessionId) {
        this._resetSession();
        return this._rpc(method, params, { idempotent, allowSessionRetry: false });
      }
      throw new FeishuMcpError(`飞书项目 MCP ${method} 未返回有效响应`, { code: 'feishu_mcp_protocol_error' });
    }
    if (response.error) {
      const message = response.error.message ?? JSON.stringify(response.error);
      if (allowSessionRetry && /session/i.test(String(message))) {
        this._resetSession();
        return this._rpc(method, params, { idempotent, allowSessionRetry: false });
      }
      throw new FeishuMcpError(`飞书项目 MCP ${method} 失败：${message}`, { code: 'feishu_mcp_protocol_error' });
    }
    return response.result;
  }

  /**
   * Call an MCP tool and return its decoded payload.
   * Throws FeishuMcpError when the tool reports isError or the JSON-RPC layer fails.
   */
  async callTool(name, args = {}) {
    let result;
    try {
      result = await this._rpc('tools/call', { name, arguments: args });
    } catch (error) {
      if (error instanceof FeishuMcpError) throw error;
      throw new FeishuMcpError(
        `飞书项目工具 ${name} 调用失败：${error instanceof Error ? error.message : String(error)}`,
        {
          code: 'feishu_tool_error',
          tool: name,
          cause: error,
        },
      );
    }
    if (result && result.isError) {
      const message = toolErrorText(result);
      const code = /401|403|token|unauthor/i.test(message) ? 'feishu_token_invalid' : 'feishu_tool_error';
      throw new FeishuMcpError(`飞书项目工具 ${name} 返回错误：${message}`, { code, tool: name });
    }
    return parseToolResult(result);
  }

  /* ----------------------------------------------------------- domain: spaces / verify */

  async listSpaces() {
    const data = await this.callTool('search_project_info', {});
    let spaces = normalizeSpaces(data);
    if (!spaces.length) {
      // Some deployments return {data: {...}}; try one level of nesting.
      spaces = normalizeSpaces(data?.data);
    }
    this._spacesCache = spaces;
    return spaces;
  }

  async verify() {
    const spaces = await this.listSpaces();
    return { ok: true, spaces, statuses: [] };
  }

  async resolveSpace(projectKey) {
    const key = String(projectKey ?? '');
    if (!key) return null;
    let spaces = this._spacesCache;
    if (!spaces) {
      try {
        spaces = await this.listSpaces();
      } catch {
        spaces = [];
      }
    }
    return (
      spaces.find((s) => s.id === key) ??
      spaces.find((s) => s.simpleName && s.simpleName === key) ??
      spaces.find((s) => s.name && s.name === key) ??
      null
    );
  }

  /* -------------------------------------------------------- domain: my requirements */

  async _listTodoAll() {
    const items = [];
    let total = Infinity;
    for (let page = 1; page <= this.maxPages; page += 1) {
      const data = await this.callTool('list_todo', { action: 'todo', todo_scope: 'all', page_num: page });
      const list = toList(data, ['list', 'items', 'todos']);
      items.push(...list);
      total = Number(data?.total ?? data?.count ?? total);
      if (list.length < 50 || items.length >= total) break;
    }
    return items;
  }

  /** Fallback when list_todo is unavailable: query stories I participate in via MQL. */
  async _loadMyRequirementsViaMql() {
    const spaces = await this.listSpaces();
    const rows = [];
    for (const space of spaces.slice(0, 3)) {
      const spaceName = space.name || space.simpleName || space.id;
      const mql = `SELECT \`work_item_id\`, \`name\`, \`work_item_status\` FROM \`${escapeMql(spaceName)}\`.\`需求\` WHERE array_contains(all_participate_persons(), current_login_user())`;
      try {
        const data = await this.searchByMqlAll({ projectKey: space.id, mql, maxPages: 2 });
        for (const row of data.rows) {
          rows.push({
            workItemId: String(row.work_item_id ?? ''),
            projectKey: space.simpleName || space.id,
            title: String(row.name ?? ''),
            url: feishuUrl(space.simpleName || space.id, 'story', String(row.work_item_id ?? '')),
            status: labelOf(row.work_item_status) || '进行中',
          });
        }
      } catch {
        /* try the next space */
      }
    }
    return rows.filter((r) => r.workItemId);
  }

  /**
   * "我参与/指派给我的需求" list. Prefers list_todo (verified) and falls back to MQL.
   * @returns {Promise<Array<{workItemId:string, requirementId:string, projectKey:string, title:string, url:string, status:string}>>}
   */
  async loadMyRequirements() {
    let items;
    try {
      items = await this._listTodoAll();
    } catch (error) {
      // list_todo unavailable -> fall back to MQL; if that also fails, surface the original error.
      try {
        return await this._loadMyRequirementsViaMql();
      } catch {
        throw error;
      }
    }
    let spaces;
    try {
      spaces = await this.listSpaces();
    } catch {
      spaces = [];
    }
    const seen = new Set();
    const out = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const info = item.work_item_info ?? item.workItemInfo ?? item;
      const type = String(
        info.work_item_type_key ?? info.type_key ?? info.work_item_type ?? item.work_item_type_key ?? '',
      );
      if (type && type !== 'story') continue;
      const workItemId = String(info.work_item_id ?? info.id ?? item.work_item_id ?? '');
      if (!workItemId || workItemId === 'undefined') continue;
      const projectKeyRaw = String(item.project_key ?? info.project_key ?? info.projectKey ?? '');
      const space = spaces.find(
        (s) => s.id === projectKeyRaw || s.simpleName === projectKeyRaw || s.name === projectKeyRaw,
      );
      const projectKey = space?.simpleName || space?.id || projectKeyRaw;
      const dedupeKey = `${projectKey}:${workItemId}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const status =
        labelOf(item.state_info?.end_state_key_name) ||
        labelOf(item.state_info?.start_state_key_name) ||
        labelOf(item.work_item_status_name) ||
        labelOf(item.status) ||
        '进行中';
      const title = String(
        info.work_item_name ?? info.name ?? item.work_item_name ?? item.name ?? `需求 ${workItemId}`,
      );
      out.push({
        workItemId,
        requirementId: workItemId,
        projectKey,
        title,
        url: feishuUrl(projectKey, 'story', workItemId),
        status,
      });
    }
    return out;
  }

  /**
   * Fetch a work item brief even when the caller only has its numeric id.
   *
   * Live `get_workitem_brief` requires `project_key` when called with `work_item_id`
   * (`error=MCPGatewayRequestMissing,message=project_key is empty`). Requirement records
   * imported before numeric-id lookup was fixed can carry the placeholder projectKey `unknown`;
   * try the explicit space first, then every space visible to the token.
   */
  async _findWorkItemBrief({ url, workItemId, projectKey } = {}) {
    const fields = ['_all'];
    const errors = [];
    const seen = new Set();
    const tryBrief = async (args) => {
      const sig = JSON.stringify(args);
      if (seen.has(sig)) return null;
      seen.add(sig);
      try {
        return await this.callTool('get_workitem_brief', args);
      } catch (error) {
        if (error instanceof FeishuMcpError && error.code === 'feishu_token_invalid') throw error;
        errors.push(error);
        return null;
      }
    };

    const requestUrl = typeof url === 'string' ? url.trim() : '';
    const httpUrl = /^https?:\/\//i.test(requestUrl) ? requestUrl : '';
    const idText = String(workItemId ?? '').trim() || parseWorkItemId(httpUrl || requestUrl) || '';
    const explicitProjectKey = String(projectKey ?? '').trim();

    if (httpUrl) {
      // get_workitem_brief parses project_key / work_item_type / work_item_id out of the URL.
      const brief = await tryBrief({ fields, url: httpUrl });
      if (brief) return brief;
    }
    if (idText && explicitProjectKey && explicitProjectKey !== 'unknown') {
      const brief = await tryBrief({ fields, work_item_id: idText, project_key: explicitProjectKey });
      if (brief) return brief;
    }
    if (!idText) {
      throw (
        errors[errors.length - 1] ?? new FeishuMcpError('未从飞书项目解析到工作项 ID', { code: 'feishu_parse_error' })
      );
    }

    let spaces = this._spacesCache;
    if (!spaces) {
      try {
        spaces = await this.listSpaces();
      } catch (error) {
        if (error instanceof FeishuMcpError && error.code === 'feishu_token_invalid') throw error;
        errors.push(error);
        spaces = [];
      }
    }
    for (const space of spaces ?? []) {
      if (!space?.id) continue;
      const brief = await tryBrief({ fields, work_item_id: idText, project_key: space.id });
      if (brief) return brief;
    }
    throw errors[errors.length - 1] ?? new FeishuMcpError(`未找到工作项 ${idText}`, { code: 'feishu_not_found' });
  }

  /** Resolve a work item by URL or numeric id into a requirement-shaped record. */
  async findRequirement({ url, workItemId, projectKey } = {}) {
    const requestUrl = typeof url === 'string' ? url.trim() : '';
    const brief = await this._findWorkItemBrief({ url: requestUrl, workItemId, projectKey });
    const attr = brief?.work_item_attribute ?? {};
    const fields = toList(brief?.work_item_fields, ['work_item_fields', 'fields']);
    const fieldMap = new Map();
    for (const f of fields) if (f && f.key) fieldMap.set(f.key, f.value);
    const fallbackId = String(workItemId ?? '').trim() || parseWorkItemId(requestUrl) || '';
    const id = String(attr.work_item_id ?? fallbackId);
    if (!id) throw new FeishuMcpError('未从飞书项目解析到工作项 ID', { code: 'feishu_parse_error' });
    const owned = attr.owned_project ?? {};
    const resolvedProjectKey = String(owned.simple_name ?? owned.key ?? projectKey ?? '');
    const typeKey = String(attr.work_item_type?.key ?? fieldMap.get('work_item_type_key') ?? '').trim();
    const title = String(attr.work_item_name ?? fieldMap.get('name') ?? `需求 ${id}`);
    const status = labelOf(attr.work_item_status) || '进行中';
    const parsed = requestUrl ? parseFeishuWorkItemUrl(requestUrl) : null;
    const givenUrlMatches =
      /^https?:\/\//i.test(requestUrl) &&
      parsed &&
      String(parsed.workItemId) === id &&
      (parsed.projectKey === owned.simple_name || parsed.projectKey === owned.key || parsed.projectKey === projectKey);
    return {
      workItemId: id,
      requirementId: id,
      projectKey: resolvedProjectKey,
      projectName: owned.name ?? null,
      title,
      url: givenUrlMatches ? requestUrl : feishuUrl(resolvedProjectKey, typeKey || 'story', id),
      status,
      workItemType: typeKey || null,
      workItemTypeName: attr.work_item_type?.name ?? null,
    };
  }

  /* ---------------------------------------------------------------- domain: MQL search */

  /**
   * Run a search_by_mql query and follow its session pagination.
   * @returns {Promise<{rows: object[], count: number, totalRows: number}>}
   */
  async searchByMqlAll({ projectKey, mql, maxPages = this.maxPages }) {
    const firstData = await this.callTool('search_by_mql', { project_key: projectKey, mql });
    const first = decodeMqlResponse(firstData);
    const rows = [...first.rows];
    const pages = Math.min(maxPages, Math.max(1, Math.ceil((first.count || 0) / 50)));
    if (first.sessionId && first.groupId !== null && pages > 1) {
      for (let page = 2; page <= pages; page += 1) {
        try {
          const nextData = await this.callTool('search_by_mql', {
            project_key: projectKey,
            session_id: first.sessionId,
            group_pagination_list: [{ group_id: first.groupId, page_num: page }],
          });
          const next = decodeMqlResponse(nextData);
          rows.push(...next.rows);
        } catch {
          break;
        }
      }
    }
    return { rows, count: first.count, totalRows: rows.length };
  }

  /** Map one decoded MQL row to a pending-defect candidate. */
  _rowToDefect(row, projectKey, fallbackStatus) {
    const bugId = String(row.work_item_id ?? row.id ?? '');
    if (!bugId) return null;
    return {
      bugId,
      title: String(row.name ?? row.work_item_name ?? `缺陷 ${bugId}`),
      url: feishuUrl(projectKey, 'issue', bugId),
      priority: labelOf(row.priority) || null,
      status: labelOf(row.work_item_status) || fallbackStatus,
      linkedStory: keyOf(row._field_linked_story) || null,
      owners: Array.isArray(row.current_status_operator) ? row.current_status_operator : [],
    };
  }

  /**
   * Resolve the MCP space for a requirement. Requirement records saved before numeric-id lookup
   * worked can carry the placeholder projectKey `unknown`; recover by looking up the linked work
   * item itself instead of trusting that placeholder.
   */
  async _resolveRequirementSpace({ projectKey, requirementWorkItemId }) {
    const direct = await this.resolveSpace(projectKey);
    if (direct) return { space: direct, projectKey: direct.simpleName || direct.id || projectKey };
    if (requirementWorkItemId) {
      try {
        const found = await this.findRequirement({ workItemId: requirementWorkItemId });
        if (found?.projectKey && found.projectKey !== 'unknown') {
          return { space: await this.resolveSpace(found.projectKey), projectKey: found.projectKey };
        }
      } catch {
        /* fall through to the raw project key */
      }
    }
    return { space: null, projectKey: projectKey || '' };
  }

  /**
   * Pull my pending defects linked to a requirement.
   * @param {{projectKey:string, requirementWorkItemId:string, pendingStatus?:string, projectTitle?:string}} params
   * @returns {Promise<Array<{bugId:string,title:string,url:string,priority:string|null,status:string}>>}
   */
  async queryPendingDefects({ projectKey, requirementWorkItemId, pendingStatus = '待处理' }) {
    const resolved = await this._resolveRequirementSpace({ projectKey, requirementWorkItemId });
    const space = resolved.space;
    const spaceKey = resolved.projectKey || projectKey;
    const spaceName = space?.name || space?.simpleName || space?.id || spaceKey;
    let rows = null;
    let lastError = null;
    // Two select variants: with priority first, then the minimal verified column set.
    const variants = [
      buildPendingDefectsMql({ spaceName, pendingStatus, requirementWorkItemId }),
      `SELECT \`work_item_id\`, \`name\`, \`work_item_status\`, \`current_status_operator\`, \`_field_linked_story\` FROM \`${escapeMql(spaceName)}\`.\`缺陷\` WHERE \`work_item_status\` = '${escapeMql(pendingStatus)}' AND \`_field_linked_story\` = '<id:${escapeMql(requirementWorkItemId)}>' AND array_contains(\`current_status_operator\`, current_login_user())`,
    ];
    for (const mql of variants) {
      try {
        const data = await this.searchByMqlAll({ projectKey: space?.id || spaceKey, mql });
        rows = data.rows;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (rows) {
      const defects = [];
      for (const row of rows) {
        const defect = this._rowToDefect(row, space?.simpleName || spaceKey, pendingStatus);
        if (!defect) continue;
        if (defect.status !== pendingStatus) continue;
        if (defect.linkedStory && String(defect.linkedStory) !== String(requirementWorkItemId)) continue;
        defects.push(defect);
      }
      return defects;
    }
    // MQL failed: fall back to list_todo + per-item brief re-check (tech doc §4.1 degradation).
    try {
      return await this._queryPendingDefectsViaTodo({
        projectKey: spaceKey,
        requirementWorkItemId,
        pendingStatus,
        space,
      });
    } catch {
      if (lastError) throw lastError;
      throw new FeishuMcpError('拉取待处理缺陷失败', { code: 'feishu_query_failed' });
    }
  }

  async _queryPendingDefectsViaTodo({ projectKey, requirementWorkItemId, pendingStatus, space }) {
    const items = await this._listTodoAll();
    const bugItems = items.filter((item) => {
      const info = item?.work_item_info ?? item ?? {};
      const type = String(info.work_item_type_key ?? item?.work_item_type_key ?? '');
      const pk = String(item?.project_key ?? '');
      return type === 'issue' && (!pk || pk === projectKey || pk === space?.id || pk === space?.simpleName);
    });
    const defects = [];
    for (const item of bugItems.slice(0, 30)) {
      const info = item.work_item_info ?? item;
      const bugId = String(info.work_item_id ?? '');
      if (!bugId) continue;
      try {
        const defect = await this.fetchDefect({ bugId, requirement: { projectKey: space?.id || projectKey } });
        if (defect.status !== pendingStatus) continue;
        if (defect.linkedStory && String(defect.linkedStory) !== String(requirementWorkItemId)) continue;
        defects.push({
          bugId: defect.bugId,
          title: defect.title,
          url: defect.url,
          priority: defect.priority ?? null,
          status: defect.status,
        });
      } catch {
        /* skip an unreadable item */
      }
    }
    return defects;
  }

  /* ------------------------------------------------------------ domain: defect detail */

  async fetchDefect({ bugId, requirement }) {
    const projectKey = requirement?.projectKey ?? '';
    const workItemId = String(bugId);
    const brief = await this._findWorkItemBrief({ workItemId, projectKey });
    const attr = brief?.work_item_attribute ?? {};
    const owned = attr.owned_project ?? {};
    const fields = toList(brief?.work_item_fields, ['work_item_fields', 'fields']).slice();
    const pageArgs = { fields: ['_all'], work_item_id: workItemId };
    const pageProjectKey =
      String(owned.key ?? owned.simple_name ?? '').trim() || (projectKey && projectKey !== 'unknown' ? projectKey : '');
    if (pageProjectKey) pageArgs.project_key = pageProjectKey;
    let pagination = brief?.pagination ?? {};
    let guard = 0;
    while (pagination && pagination.has_more && pagination.next_page_token && guard < 5) {
      guard += 1;
      try {
        const more = await this.callTool('get_workitem_brief', {
          ...pageArgs,
          page_token: pagination.next_page_token,
        });
        fields.push(...toList(more?.work_item_fields, ['work_item_fields', 'fields']));
        pagination = more?.pagination ?? {};
      } catch {
        break;
      }
    }
    const fieldMap = new Map();
    for (const f of fields) if (f && f.key) fieldMap.set(f.key, f.value);
    const resolvedProjectKey = String(owned.simple_name ?? owned.key ?? projectKey);
    const id = String(attr.work_item_id ?? workItemId);
    const description = typeof fieldMap.get('description') === 'string' ? fieldMap.get('description') : '';
    const linkedRaw = fieldMap.get('_field_linked_story');
    const linkedStory =
      linkedRaw && typeof linkedRaw === 'object'
        ? String(linkedRaw.id ?? linkedRaw.key ?? '')
        : String(linkedRaw ?? '');
    let comments;
    try {
      const commentData = await this.callTool('list_workitem_comments', {
        project_key: resolvedProjectKey || projectKey,
        work_item_id: workItemId,
        page_num: 1,
      });
      comments = normalizeComments(commentData);
    } catch {
      comments = [];
    }
    const attachments = extractAttachmentUrls(description);
    return {
      bugId: id,
      title: String(attr.work_item_name ?? fieldMap.get('name') ?? `缺陷 ${id}`),
      url: feishuUrl(resolvedProjectKey, 'issue', id),
      status: labelOf(attr.work_item_status) || labelOf(fieldMap.get('work_item_status')) || '',
      priority: labelOf(fieldMap.get('priority')) || null,
      severity: labelOf(fieldMap.get('severity')) || null,
      description,
      linkedStory: linkedStory || null,
      fields,
      fieldMap: Object.fromEntries(fieldMap),
      comments,
      attachments,
      raw: brief,
    };
  }

  /**
   * Download an image/attachment via get_download_url + X-Meego-File-Sign.
   * Multipart downloads: we honour `part_index`/`part_number` replacement when the server
   * exposes them, but the endpoint's multi-part shape has not been observed in our probes —
   * treat that branch as best-effort (documented in the Host README).
   */
  async downloadAttachment(attachment, { projectKey, bugId, destDir, maxBytes = 12 * 1024 * 1024 } = {}) {
    const fileUrl = typeof attachment === 'string' ? attachment : attachment?.url;
    if (!fileUrl) throw new FeishuMcpError('附件缺少 URL', { code: 'invalid_attachment' });
    const data = await this.callTool('get_download_url', {
      project_key: projectKey,
      work_item_id: String(bugId),
      file_url: fileUrl,
    });
    const downloadUrl = data?.download_url ?? data?.downloadUrl ?? data?.url;
    const sign = data?.sign ?? data?.file_sign ?? '';
    if (!downloadUrl) throw new FeishuMcpError('get_download_url 未返回 download_url', { code: 'feishu_parse_error' });
    let finalUrl = String(downloadUrl);
    if (data?.is_multipart && data?.part_number !== undefined && data?.part_index !== undefined) {
      finalUrl = finalUrl.replace(String(data.part_number), String(data.part_index));
    }
    const response = await fetchWithRetry(finalUrl, {
      method: 'GET',
      headers: sign ? { 'X-Meego-File-Sign': String(sign) } : {},
      timeoutMs: Math.max(this.timeoutMs, 60_000),
      attempts: 2,
      responseType: 'arrayBuffer',
      fetchImpl: this.fetchImpl,
    });
    const buffer = Buffer.from(response.data ?? new ArrayBuffer(0));
    if (buffer.byteLength > maxBytes) throw new FeishuMcpError('附件超过大小上限', { code: 'attachment_too_large' });
    await fs.mkdir(destDir, { recursive: true });
    const baseName = attachment?.name || fileNameFromUrl(fileUrl);
    const safe =
      String(baseName)
        .replace(/[\\/:*?"<>|\0]+/g, '_')
        .slice(0, 120) || 'attachment';
    const outPath = path.join(destDir, safe);
    await fs.writeFile(outPath, buffer);
    return { path: outPath, bytes: buffer.byteLength, contentType: response.headers?.get?.('content-type') ?? '' };
  }

  /* -------------------------------------------------------------- domain: transitions */

  async getTransitableStates({ projectKey, bugId, workItemType = 'issue' }) {
    const data = await this.callTool('get_transitable_states', {
      project_key: projectKey,
      work_item_id: String(bugId),
      work_item_type: workItemType,
    });
    const stateName = String(data?.state_name ?? data?.stateName ?? '');
    const stateKey = String(data?.state_key ?? data?.stateKey ?? '');
    const transitionsRaw = toList(data, ['transition', 'transitions', 'list']);
    const transitions = transitionsRaw.map((t) => ({
      id: t.id ?? t.transition_id ?? t.transitionId,
      stateKey: String(t.state_key ?? t.stateKey ?? ''),
      stateName: String(t.state_name ?? t.stateName ?? ''),
      confirmForm: t.confirm_form ?? t.confirmForm ?? [],
    }));
    return { stateName, stateKey, transitions, raw: data };
  }

  /** Best-effort node-flow fallback (untested against a live node-flow template). */
  async _transitionNodeFlow({ projectKey, bugId, targets }) {
    let detail;
    try {
      detail = await this.callTool('get_node_detail', { project_key: projectKey, work_item_id: String(bugId) });
    } catch (error) {
      return { ok: false, from: null, to: null, message: `节点流转查询失败：${error.message}`, steps: [] };
    }
    const nodeLists = [
      detail?.nodes,
      detail?.node_list,
      detail?.nodeList,
      detail?.data?.nodes,
      detail?.node_info?.nodes,
    ].filter(Array.isArray);
    const nodes = nodeLists.flat();
    let current = '';
    for (const node of nodes) {
      const name = String(node?.node_name ?? node?.name ?? node?.state_name ?? '');
      const status = String(node?.state ?? node?.status ?? node?.node_status ?? '').toLowerCase();
      if (name && /doing|progress|进行中|处理中|active/.test(status)) current = name;
    }
    const from = current;
    let cursor = current;
    for (const target of targets) {
      if (cursor === target) continue;
      const node = nodes.find((n) => String(n?.node_name ?? n?.name ?? '') === target);
      if (!node) return { ok: false, from, to: cursor || null, message: `未找到节点「${target}」`, steps: [] };
      const nodeId = String(node.node_id ?? node.state_key ?? node.id ?? '');
      if (!nodeId) return { ok: false, from, to: cursor || null, message: `节点「${target}」缺少 node_id`, steps: [] };
      try {
        await this.callTool('transition_node', {
          project_key: projectKey,
          work_item_id: String(bugId),
          node_id: nodeId,
          action: 'confirm',
        });
        cursor = target;
      } catch (error) {
        return {
          ok: false,
          from,
          to: cursor || null,
          message: `节点「${target}」流转失败：${error.message}`,
          steps: [],
        };
      }
    }
    return {
      ok: true,
      from,
      to: cursor || null,
      message: cursor ? `已流转至「${cursor}」` : '节点流转完成',
      steps: targets,
    };
  }

  /**
   * Advance a defect through configured status names (e.g. 待处理 -> 处理中 -> 待验证).
   * Stops at the first unavailable hop and reports a readable message; local acceptance is
   * never rolled back because of a Feishu transition failure.
   */
  async transitionBug({ projectKey, bugId, workItemType = 'issue', targets, now = new Date() }) {
    const chain = (Array.isArray(targets) ? targets : [targets?.processing, targets?.verifying]).filter(Boolean);
    if (!chain.length) return { ok: false, from: null, to: null, message: '未配置状态流转目标名', steps: [] };
    let states;
    try {
      states = await this.getTransitableStates({ projectKey, bugId, workItemType });
    } catch (error) {
      // The work item may use a node flow template rather than a state flow.
      const fallback = await this._transitionNodeFlow({ projectKey, bugId, targets: chain });
      if (fallback.ok || fallback.from !== null || fallback.to !== null) return fallback;
      return { ok: false, from: null, to: null, message: `读取可流转状态失败：${error.message}`, steps: [] };
    }
    let current = states.stateName;
    let from = states.stateName;
    const steps = [];
    if (current === chain[chain.length - 1]) {
      return { ok: true, from, to: current, message: `当前已是「${current}」`, steps };
    }
    const startIndex = chain.indexOf(current);
    const remaining = startIndex >= 0 ? chain.slice(startIndex + 1) : chain;
    for (const target of remaining) {
      if (current === target) continue;
      const transition = states.transitions.find(
        (t) => t.stateName === target || (t.stateKey && t.stateKey === target),
      );
      if (!transition || transition.id === undefined || transition.id === null) {
        return {
          ok: false,
          from,
          to: current || null,
          message: `当前状态「${current || '未知'}」无法流转到「${target}」（空间状态名不匹配或缺少可用流转）`,
          steps,
        };
      }
      try {
        await this.callTool('transition_state', {
          project_key: projectKey,
          work_item_id: String(bugId),
          transition_id: String(transition.id),
        });
      } catch (error) {
        const firstMessage = error instanceof Error ? error.message : String(error);
        if (!/ErrFieldRequired|必填/.test(firstMessage)) {
          return { ok: false, from, to: current || null, message: `流转到「${target}」失败：${firstMessage}`, steps };
        }
        // The target state's confirm form may require project-specific fields that a freshly
        // created bug does not have yet (this space asks for 计划修复日期 / 估分 / 排期 when
        // entering 处理中). Fill the safe runtime-derived defaults once, then retry the hop.
        const filled = await this._fillTransitionRequiredFields({
          projectKey,
          bugId,
          transition,
          target,
          now,
        });
        if (!filled.ok) {
          return {
            ok: false,
            from,
            to: current || null,
            message: `流转到「${target}」失败：${firstMessage}；${filled.message}`,
            steps,
          };
        }
        try {
          await this.callTool('transition_state', {
            project_key: projectKey,
            work_item_id: String(bugId),
            transition_id: String(transition.id),
          });
        } catch (retryError) {
          const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
          return { ok: false, from, to: current || null, message: `流转到「${target}」失败：${retryMessage}`, steps };
        }
      }
      steps.push(target);
      current = target;
      try {
        states = await this.getTransitableStates({ projectKey, bugId, workItemType });
        if (states.stateName) current = states.stateName;
      } catch {
        /* keep the target name we just transitioned to */
      }
    }
    return {
      ok: true,
      from,
      to: current || chain[chain.length - 1],
      message: `已流转至「${current || chain[chain.length - 1]}」`,
      steps,
    };
  }

  /**
   * Read the confirm-form requirements for the next state and fill only the defaults that can
   * be derived from the run itself: today's date for 计划修复日期 / 排期 and 0.5 人天 for 估分.
   * An unknown required field is never guessed — the message tells the user what to fill in
   * Feishu and retry.
   */
  async _fillTransitionRequiredFields({ projectKey, bugId, transition, target, now = new Date() }) {
    let required;
    try {
      required = await this.callTool('get_transition_required', {
        project_key: projectKey,
        work_item_id: String(bugId),
        state_key: transition.stateKey || target,
      });
    } catch (error) {
      return { ok: false, message: `查询流转必填项失败：${error instanceof Error ? error.message : String(error)}` };
    }
    const items = Array.isArray(required?.form_items) ? required.form_items : [];
    const missing = items.filter((item) => item && item.class === 'field' && item.finished === false);
    if (!missing.length) return { ok: true, fields: [] };

    const nameByKey = new Map(
      (Array.isArray(transition.confirmForm) ? transition.confirmForm : [])
        .filter((item) => item && item.key)
        .map((item) => [String(item.key), String(item.name ?? '')]),
    );
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now instanceof Date ? now : new Date(now));
    const start = Date.parse(`${date}T00:00:00+08:00`);
    const end = Date.parse(`${date}T23:59:59.999+08:00`);

    const fields = [];
    for (const item of missing) {
      const key = String(item.key ?? '');
      const name = nameByKey.get(key) ?? key;
      let value;
      if (/计划修复日期/.test(name)) value = start;
      else if (/估分/.test(name)) value = 0.5;
      else if (/实际工时/.test(name)) value = 0.5;
      else if (name === '排期' || name === '计划排期') value = [start, end];
      if (value === undefined) {
        return {
          ok: false,
          message: `飞书流转还有必填项「${name}」需要填写，请到飞书项目补齐后点「重试流转」。`,
        };
      }
      // This MCP's update_field schema requires field_value as a string; the gateway parses
      // it back by the field type (date/number/schedule).
      fields.push({ field_key: key, field_value: Array.isArray(value) ? JSON.stringify(value) : String(value) });
    }
    try {
      await this.updateField({ projectKey, bugId, fields });
    } catch (error) {
      return {
        ok: false,
        message: `自动补齐流转必填项失败：${error instanceof Error ? error.message : String(error)}`,
      };
    }
    return { ok: true, fields };
  }

  /** Optional: update a single field (diagnostic fallback only). */
  async updateField({ projectKey, bugId, fields }) {
    return this.callTool('update_field', {
      project_key: projectKey,
      work_item_id: String(bugId),
      fields,
    });
  }
}

export { normalizeSpaces, labelOf, decodeMqlValue };
