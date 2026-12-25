// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  FeishuMcpClient,
  FeishuMcpError,
  buildPendingDefectsMql,
  decodeMqlResponse,
  parseToolResult,
} from '../../src/host/clients/feishu-mcp.js';
import { makeTempDir } from './helpers.js';

/**
 * Minimal fake Feishu MCP server: JSON-RPC over HTTP with a session header.
 * `handlers[name](args)` returns a value (encoded as a text JSON block), or `{ raw: result }`.
 */
function createMcpFetch(handlers = {}) {
  const calls = [];
  let initializeCount = 0;
  let notified = 0;
  const fetchImpl = async (url, init = {}) => {
    if (init.method === 'GET') {
      // file download
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    const body = JSON.parse(String(init.body));
    calls.push({ method: body.method, params: body.params, headers: init.headers, id: body.id });
    if (body.method === 'initialize') {
      initializeCount += 1;
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'fake', version: '1' } },
        }),
        { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 'session-abc' } },
      );
    }
    if (body.method === 'notifications/initialized') {
      notified += 1;
      return new Response(null, { status: 202 });
    }
    if (body.method === 'tools/list') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (body.method === 'tools/call') {
      const { name, arguments: args } = body.params;
      const handler = handlers[name];
      if (!handler) {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { isError: true, content: [{ type: 'text', text: `unknown tool ${name}` }] },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      let value;
      try {
        value = typeof handler === 'function' ? await handler(args, { call: calls.length }) : handler;
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { isError: true, content: [{ type: 'text', text }] } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (value && value.__sse) {
        const payload = JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { content: [{ type: 'text', text: JSON.stringify(value.__sse) }] },
        });
        return new Response(`event: message\ndata: ${payload}\n\n`, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }
      if (value && value.__isError) {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { isError: true, content: [{ type: 'text', text: String(value.__isError) }] },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      const result =
        value && value.__raw
          ? value.__raw
          : {
              content: [
                { type: 'text', text: JSON.stringify(value) },
                { type: 'text', text: 'log_id: x' },
              ],
            };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 400 });
  };
  return { fetchImpl, calls, stats: () => ({ initializeCount, notified }) };
}

const SPACES = {
  projects: [
    { project_key: '673da2055b6df89d4cecc1ce', name: '国内专属云空间', simple_name: 'chapanda_project' },
    { project_key: '6791b5de6c4a6b6275d749cf', name: '国内共享云空间', simple_name: 'saas-customized' },
  ],
};

function mqlField(key, value) {
  return { key, value };
}

function wrapRows(rows, count = rows.length) {
  return {
    list: [{ group_infos: [{ group_name: '未知分组', group_id: '1' }], count }],
    session_id: 'mql-session-1',
    data: { 1: rows.map((row) => ({ moql_field_list: row })) },
  };
}

function sampleRow(bugId, { status = 'OPEN', statusLabel = '待处理', story = '712374811', title = '缺陷标题' } = {}) {
  return [
    mqlField('work_item_id', { long_value: bugId }),
    mqlField('name', { string_value: title }),
    mqlField('work_item_status', { key_label_value_list: [{ key: status, label: statusLabel }] }),
    mqlField('current_status_operator', { user_value_list: [{ user_key: 'u1', name_cn: '陈智辉', email: 'a@b.c' }] }),
    mqlField('_field_linked_story', { key_label_value: { key: story, label: '需求' } }),
    mqlField('priority', { key_label_value: { key: '2', label: '中' } }),
  ];
}

describe('FeishuMcpClient — protocol', () => {
  it('initialize -> notifications/initialized -> tools/call, carries X-Mcp-Token and Mcp-Session-Id', async () => {
    const mcp = createMcpFetch({ search_project_info: SPACES });
    const client = new FeishuMcpClient({
      token: 'x-mcp-token-value',
      endpoint: 'https://mcp.test/v1',
      fetchImpl: mcp.fetchImpl,
    });
    const result = await client.verify();
    expect(result.ok).toBe(true);
    expect(result.spaces).toEqual([
      { id: '673da2055b6df89d4cecc1ce', name: '国内专属云空间', simpleName: 'chapanda_project' },
      { id: '6791b5de6c4a6b6275d749cf', name: '国内共享云空间', simpleName: 'saas-customized' },
    ]);
    expect(mcp.stats()).toEqual({ initializeCount: 1, notified: 1 });
    expect(mcp.calls.map((c) => c.method)).toEqual(['initialize', 'notifications/initialized', 'tools/call']);
    expect(mcp.calls[0].headers['x-mcp-token']).toBe('x-mcp-token-value');
    expect(mcp.calls[0].headers.accept).toContain('text/event-stream');
    expect(mcp.calls[2].headers['mcp-session-id']).toBe('session-abc');
    expect(mcp.calls[2].params).toEqual({ name: 'search_project_info', arguments: {} });

    // second tool call reuses the session (no second initialize)
    await client.verify();
    expect(mcp.stats().initializeCount).toBe(1);
    expect(mcp.calls.filter((c) => c.method === 'tools/call')).toHaveLength(2);
  });

  it('parses text JSON, structuredContent and SSE data lines', async () => {
    const mcp = createMcpFetch({
      search_project_info: SPACES,
      test_sse: { __sse: { ok: true, fromSse: 1 } },
      test_structured: {
        __raw: { structuredContent: { structured: true }, content: [{ type: 'text', text: 'ignored' }] },
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    expect(await client.callTool('test_sse', {})).toEqual({ ok: true, fromSse: 1 });
    expect(await client.callTool('test_structured', {})).toEqual({ structured: true });
    expect(parseToolResult({ content: [{ type: 'text', text: 'plain text only' }] })).toBe('plain text only');
    expect(parseToolResult({ content: [] })).toBeNull();
  });

  it('tool isError => FeishuMcpError(feishu_tool_error); HTTP 401 => feishu_token_invalid', async () => {
    const mcp = createMcpFetch({
      search_project_info: SPACES,
      bad_tool: { __isError: 'attribute not found: 负责人' },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const err = await client.callTool('bad_tool', {}).catch((e) => e);
    expect(err).toBeInstanceOf(FeishuMcpError);
    expect(err.code).toBe('feishu_tool_error');
    expect(err.message).toContain('attribute not found');

    const authFail = new FeishuMcpClient({
      token: 'bad',
      endpoint: 'https://mcp.test/v1',
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: 'unauthorized' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    });
    const authErr = await authFail.verify().catch((e) => e);
    expect(authErr).toBeInstanceOf(FeishuMcpError);
    expect(authErr.code).toBe('feishu_token_invalid');
    expect(authErr.message).not.toContain('bad');
  });
});

describe('MQL decoding & pending defects', () => {
  it('decodeMqlResponse flattens moql_field_list values into row objects', () => {
    const decoded = decodeMqlResponse(
      wrapRows([
        sampleRow(7132935893, { title: '执行过程突然不展示内容' }),
        sampleRow(7132940000, { status: 'IN PROGRESS', statusLabel: '处理中' }),
      ]),
    );
    expect(decoded.count).toBe(2);
    expect(decoded.sessionId).toBe('mql-session-1');
    expect(decoded.groupId).toBe('1');
    expect(decoded.rows).toHaveLength(2);
    expect(decoded.rows[0]).toMatchObject({
      work_item_id: 7132935893,
      name: '执行过程突然不展示内容',
      work_item_status: [{ key: 'OPEN', label: '待处理' }],
      _field_linked_story: { key: '712374811', label: '需求' },
      priority: { key: '2', label: '中' },
    });
    expect(decoded.rows[0].current_status_operator[0]).toMatchObject({ key: 'u1', name: '陈智辉', email: 'a@b.c' });
    expect(decoded.rows[1].work_item_status[0].label).toBe('处理中');
    expect(decodeMqlResponse(null)).toEqual({ rows: [], count: 0, sessionId: null, groupId: null });
  });

  it('buildPendingDefectsMql filters by status, linked story and current user; escapes quotes', () => {
    const mql = buildPendingDefectsMql({
      spaceName: "国内'专属云空间",
      pendingStatus: '待处理',
      requirementWorkItemId: '712374811',
    });
    expect(mql).toContain("FROM `国内\\'专属云空间`.`缺陷`");
    expect(mql).toContain("`work_item_status` = '待处理'");
    expect(mql).toContain("`_field_linked_story` = '<id:712374811>'");
    expect(mql).toContain('array_contains(`current_status_operator`, current_login_user())');
    expect(mql).toContain(
      '`work_item_id`, `name`, `work_item_status`, `current_status_operator`, `_field_linked_story`, `priority`',
    );
  });

  it('queryPendingDefects: resolves the space display name, decodes rows, keeps only pending+linked defects', async () => {
    const mqlCalls = [];
    const mcp = createMcpFetch({
      search_project_info: SPACES,
      search_by_mql: (args) => {
        mqlCalls.push(args);
        return wrapRows([
          sampleRow(7132935893, { title: '执行过程突然不展示内容' }),
          sampleRow(7132940000, { status: 'IN PROGRESS', statusLabel: '处理中' }),
          sampleRow(7132940001, { story: '999999999' }),
        ]);
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const defects = await client.queryPendingDefects({
      projectKey: 'chapanda_project',
      requirementWorkItemId: '712374811',
      pendingStatus: '待处理',
    });
    expect(defects).toHaveLength(1);
    expect(defects[0]).toMatchObject({
      bugId: '7132935893',
      title: '执行过程突然不展示内容',
      url: 'https://project.feishu.cn/chapanda_project/issue/detail/7132935893',
      priority: '中',
      status: '待处理',
    });
    expect(mqlCalls[0].project_key).toBe('673da2055b6df89d4cecc1ce');
    expect(mqlCalls[0].mql).toContain('FROM `国内专属云空间`.`缺陷`');
  });

  it('searchByMqlAll follows session pagination when count > 50', async () => {
    const mcp = createMcpFetch({
      search_by_mql: (args) => {
        if (args.session_id) {
          return wrapRows([sampleRow(7000000051)], 51);
        }
        return wrapRows(
          Array.from({ length: 50 }, (_, i) => sampleRow(7000000000 + i)),
          51,
        );
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const result = await client.searchByMqlAll({ projectKey: 'pk', mql: 'SELECT `work_item_id` FROM `x`.`缺陷`' });
    expect(result.rows).toHaveLength(51);
    expect(result.count).toBe(51);
    const pageCalls = mcp.calls.filter((c) => c.method === 'tools/call' && c.params.name === 'search_by_mql');
    expect(pageCalls).toHaveLength(2);
    expect(pageCalls[1].params.arguments).toMatchObject({
      project_key: 'pk',
      session_id: 'mql-session-1',
      group_pagination_list: [{ group_id: '1', page_num: 2 }],
    });
    expect(pageCalls[1].params.arguments.mql).toBeUndefined();
  });
});

describe('loadMyRequirements / findRequirement / fetchDefect / download / transitions', () => {
  it('loadMyRequirements filters to stories, dedupes and builds URLs with the space simple name', async () => {
    const mcp = createMcpFetch({
      search_project_info: SPACES,
      list_todo: {
        total: 3,
        list: [
          {
            work_item_info: {
              work_item_id: 7195097519,
              work_item_type_key: 'story',
              work_item_name: 'Data Copilot 需求',
            },
            project_key: '673da2055b6df89d4cecc1ce',
          },
          {
            work_item_info: {
              work_item_id: 7195097519,
              work_item_type_key: 'story',
              work_item_name: 'Data Copilot 需求',
            },
            project_key: '673da2055b6df89d4cecc1ce',
          },
          {
            work_item_info: { work_item_id: 7239361675, work_item_type_key: 'issue', work_item_name: '一个缺陷' },
            project_key: '673da2055b6df89d4cecc1ce',
          },
        ],
      },
      get_workitem_brief: {
        work_item_attribute: {
          owned_project: { key: '673da2055b6df89d4cecc1ce', simple_name: 'chapanda_project', name: '国内专属云空间' },
          work_item_id: '7195097519',
          work_item_name: 'Data Copilot 需求',
          work_item_status: { key: 'state_6', name: '进行中' },
        },
        work_item_fields: [],
        pagination: {},
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const list = await client.loadMyRequirements();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      workItemId: '7195097519',
      projectKey: 'chapanda_project',
      title: 'Data Copilot 需求',
      url: 'https://project.feishu.cn/chapanda_project/story/detail/7195097519',
    });

    const req = await client.findRequirement({
      url: 'https://project.feishu.cn/chapanda_project/story/detail/7195097519',
    });
    expect(req).toMatchObject({ workItemId: '7195097519', projectKey: 'chapanda_project', title: 'Data Copilot 需求' });
  });

  it('fetchDefect normalizes brief fields, comments and description attachments', async () => {
    const mcp = createMcpFetch({
      get_workitem_brief: {
        work_item_attribute: {
          owned_project: { key: '673da2055b6df89d4cecc1ce', simple_name: 'chapanda_project' },
          work_item_id: '7239361675',
          work_item_name: '员工管理-添加pos账号实习员工',
          work_item_status: { key: 'OPEN', name: '待处理' },
        },
        work_item_fields: [
          {
            key: 'description',
            name: '描述',
            value: '重现步骤：…\n\n![截图](https://project.feishu.cn/goapi/v5/platform/file/stream/download/f1abc)',
          },
          { key: '_field_linked_story', name: '关联需求', value: { id: 7162922235, name: '需求' } },
          { key: 'priority', name: '优先级', value: { value: '2', label: '中' } },
          { key: 'severity', name: '严重程度', value: { value: '4', label: 'P3-轻微' } },
        ],
        pagination: { has_more: false },
      },
      list_workitem_comments: {
        comments: [
          { id: 'c1', content: '补充：仅测试环境', creator: { name: '郭香' }, created_at: '2026-12-23T06:00:00.000Z' },
        ],
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const defect = await client.fetchDefect({ bugId: '7239361675', requirement: { projectKey: 'chapanda_project' } });
    expect(defect).toMatchObject({
      bugId: '7239361675',
      title: '员工管理-添加pos账号实习员工',
      status: '待处理',
      priority: '中',
      severity: 'P3-轻微',
      linkedStory: '7162922235',
      url: 'https://project.feishu.cn/chapanda_project/issue/detail/7239361675',
    });
    expect(defect.description).toContain('重现步骤');
    expect(defect.comments).toHaveLength(1);
    expect(defect.comments[0]).toMatchObject({ author: '郭香', content: '补充：仅测试环境' });
    expect(defect.attachments).toEqual([
      { kind: 'image', url: 'https://project.feishu.cn/goapi/v5/platform/file/stream/download/f1abc', name: '截图' },
    ]);
  });

  it('downloadAttachment calls get_download_url and sends X-Meego-File-Sign on the binary GET', async () => {
    let downloadRequest = null;
    const mcp = createMcpFetch({
      get_download_url: { download_url: 'https://files.test/download/f1', sign: 'sig-1', is_multipart: false },
      list_workitem_comments: { comments: [] },
    });
    const baseFetch = mcp.fetchImpl;
    const fetchImpl = async (url, init) => {
      if (String(url).startsWith('https://files.test/')) {
        downloadRequest = { url: String(url), headers: init.headers };
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return baseFetch(url, init);
    };
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl });
    const dir = await makeTempDir('fbd-attach-');
    const saved = await client.downloadAttachment(
      { url: 'https://project.feishu.cn/goapi/.../file/stream/download/f1', name: 'shot.png' },
      { projectKey: 'chapanda_project', bugId: '7239361675', destDir: dir },
    );
    expect(downloadRequest.headers['X-Meego-File-Sign']).toBe('sig-1');
    expect(saved.path).toBe(path.join(dir, 'shot.png'));
    expect(saved.bytes).toBe(4);
    expect(await fs.readFile(saved.path)).toEqual(Buffer.from([1, 2, 3, 4]));
  });

  it('transitionBug walks 待处理 → 处理中 → 待验证 via get_transitable_states/transition_state', async () => {
    let stateCalls = 0;
    const transitions = [];
    const mcp = createMcpFetch({
      get_transitable_states: () => {
        stateCalls += 1;
        if (stateCalls === 1) {
          return {
            state_key: 'OPEN',
            state_name: '待处理',
            transition: [
              { id: 41341878, state_key: 'IN PROGRESS', state_name: '处理中' },
              { id: 41341879, state_key: 'REOPENED', state_name: '已拒绝' },
            ],
          };
        }
        if (stateCalls === 2) {
          return {
            state_key: 'IN PROGRESS',
            state_name: '处理中',
            transition: [{ id: 41341890, state_key: 'RESOLVED', state_name: '待验证' }],
          };
        }
        return { state_key: 'RESOLVED', state_name: '待验证', transition: [] };
      },
      transition_state: (args) => {
        transitions.push(args);
        return { ok: true };
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const result = await client.transitionBug({
      projectKey: 'chapanda_project',
      bugId: '7239361675',
      targets: ['处理中', '待验证'],
    });
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({ from: '待处理', to: '待验证' });
    expect(result.steps).toEqual(['处理中', '待验证']);
    expect(transitions).toEqual([
      { project_key: 'chapanda_project', work_item_id: '7239361675', transition_id: '41341878' },
      { project_key: 'chapanda_project', work_item_id: '7239361675', transition_id: '41341890' },
    ]);

    // mismatched status names -> ok false with a readable message, no throw
    const mismatchMcp = createMcpFetch({
      get_transitable_states: {
        state_key: 'OPEN',
        state_name: '待处理',
        transition: [{ id: 1, state_name: '已拒绝' }],
      },
    });
    const c2 = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mismatchMcp.fetchImpl });
    const bad = await c2.transitionBug({ projectKey: 'pk', bugId: '1', targets: ['处理中', '待验证'] });
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('无法流转');
    expect(bad.from).toBe('待处理');
  });

  it('transitionBug 遇到必填字段错误时，自动补齐计划修复日期/估分/排期并重试成功', async () => {
    let stateCalls = 0;
    let transitionCalls = 0;
    let requiredArgs = null;
    const updates = [];
    const mcp = createMcpFetch({
      get_transitable_states: () => {
        stateCalls += 1;
        if (stateCalls === 1) {
          return {
            state_key: 'OPEN',
            state_name: '待处理',
            transition: [
              {
                id: 41341878,
                state_key: 'IN PROGRESS',
                state_name: '处理中',
                confirm_form: [
                  { class: 'field', name: '计划修复日期', key: 'field_62310b' },
                  { class: 'field', name: '估分（人天）', key: 'field_45b491' },
                  { class: 'field', name: '排期', key: 'field_0c58d6' },
                ],
              },
            ],
          };
        }
        if (stateCalls === 2) {
          return {
            state_key: 'IN PROGRESS',
            state_name: '处理中',
            transition: [{ id: 41341890, state_key: 'RESOLVED', state_name: '待验证' }],
          };
        }
        return { state_key: 'RESOLVED', state_name: '待验证', transition: [] };
      },
      transition_state: () => {
        transitionCalls += 1;
        if (transitionCalls === 1) {
          throw new Error(
            'error=ErrFieldRequired,message={field_name}({field_key}) 必填,计划修复日期(field_62310b) 必填,retriable=false',
          );
        }
        return { ok: true };
      },
      get_transition_required: (args) => {
        requiredArgs = args;
        return {
          form_items: [
            { class: 'field', key: 'field_62310b', finished: false, field_type_key: 'date' },
            { class: 'field', key: 'field_45b491', finished: false, field_type_key: 'number' },
            { class: 'field', key: 'field_0c58d6', finished: false, field_type_key: 'schedule' },
            { class: 'role', key: 'role_test', finished: true, field_type_key: '' },
          ],
        };
      },
      update_field: (args) => {
        updates.push(args);
        return { ok: true };
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const result = await client.transitionBug({
      projectKey: 'chapanda_project',
      bugId: '7246113309',
      targets: ['处理中', '待验证'],
      now: new Date('2026-12-25T08:33:00.000Z'),
    });
    expect(result.ok).toBe(true);
    expect(result.steps).toEqual(['处理中', '待验证']);
    expect(requiredArgs).toMatchObject({ state_key: 'IN PROGRESS', work_item_id: '7246113309' });
    expect(updates).toHaveLength(1);
    expect(updates[0].fields).toEqual([
      { field_key: 'field_62310b', field_value: '1798128000000' },
      { field_key: 'field_45b491', field_value: '0.5' },
      { field_key: 'field_0c58d6', field_value: '[1798128000000,1798214399999]' },
    ]);
    expect(transitionCalls).toBe(3);
  });

  it('进入待验证时也会自动补齐 实际工时（人天）并重试', async () => {
    let transitionCalls = 0;
    const updates = [];
    const mcp = createMcpFetch({
      get_transitable_states: {
        state_key: 'IN PROGRESS',
        state_name: '处理中',
        transition: [
          {
            id: 41341881,
            state_key: 'RESOLVED',
            state_name: '待验证',
            confirm_form: [{ class: 'field', name: '实际工时（人天）', key: 'field_11e0ba' }],
          },
        ],
      },
      transition_state: () => {
        transitionCalls += 1;
        if (transitionCalls === 1) {
          throw new Error('error=ErrFieldRequired,message=实际工时（人天）(field_11e0ba) 必填,retriable=false');
        }
        return { ok: true };
      },
      get_transition_required: {
        form_items: [{ class: 'field', key: 'field_11e0ba', finished: false, field_type_key: 'number' }],
      },
      update_field: (args) => {
        updates.push(args);
        return { ok: true };
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const result = await client.transitionBug({
      projectKey: 'chapanda_project',
      bugId: '7246113309',
      targets: ['待验证'],
      now: new Date('2026-12-25T08:33:00.000Z'),
    });
    expect(result.ok).toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0].fields).toEqual([{ field_key: 'field_11e0ba', field_value: '0.5' }]);
    expect(transitionCalls).toBe(2);
  });
});

/**
 * Live shapes captured from Chapanda's real space on 2026-12-23 (read-only MCP probes):
 *   search_project_info -> [{project_key:'673da2055b6df89d4cecc1ce', name:'国内专属云空间',
 *                            simple_name:'chapanda_project'}, ...]
 *   get_workitem_brief({work_item_id}) without project_key -> MCPGatewayRequestMissing
 *   issue 7240582173: 待处理 / 陈智辉 / `_field_linked_story` = 7195097519
 *   story 7195097519: Data Copilot… / 待验收  (linked bug is NOT 7227882784)
 *   story 7227882784: 供应链经营管理大屏V1.0 / 排期中 (no linked bugs)
 */
const CHAPANDA_SPACE = {
  project_key: '673da2055b6df89d4cecc1ce',
  name: '国内专属云空间',
  simple_name: 'chapanda_project',
};
const SHARED_SPACE = {
  project_key: '6791b5de6c4a6b6275d749cf',
  name: '国内共享云空间',
  simple_name: 'saas-customized',
};

function storyBrief(id) {
  if (id === '7195097519') {
    return {
      work_item_attribute: {
        owned_project: { key: CHAPANDA_SPACE.project_key, simple_name: 'chapanda_project', name: '国内专属云空间' },
        work_item_id: '7195097519',
        work_item_name: 'Data Copilot: 定时任务成果交付规范、Cube DSL 切换SQL API模式',
        work_item_type: { key: 'story', name: '需求' },
        work_item_status: { key: 'sub_stage_1655361328202', name: '待验收' },
      },
      work_item_fields: [],
      pagination: { page_size: 200, has_more: false, total: 41 },
    };
  }
  return {
    work_item_attribute: {
      owned_project: { key: CHAPANDA_SPACE.project_key, simple_name: 'chapanda_project', name: '国内专属云空间' },
      work_item_id: '7227882784',
      work_item_name: '供应链经营管理大屏V1.0',
      work_item_type: { key: 'story', name: '需求' },
      work_item_status: { key: '3pz9istbb', name: '排期中' },
    },
    work_item_fields: [],
    pagination: { page_size: 200, has_more: false, total: 31 },
  };
}

const BUG_7240582173_BRIEF = {
  work_item_attribute: {
    owned_project: { key: CHAPANDA_SPACE.project_key, simple_name: 'chapanda_project', name: '国内专属云空间' },
    work_item_id: '7240582173',
    work_item_name: '【别动，czh测试用】【智能问数】修改配置的飞书appid后，页面CLI授权状态没有同步变更',
    work_item_type: { key: 'issue', name: '缺陷' },
    work_item_status: { key: 'OPEN', name: '待处理' },
  },
  work_item_fields: [
    {
      key: '_field_linked_story',
      name: '关联需求',
      value: { id: 7195097519, name: 'Data Copilot: 定时任务成果交付规范、Cube DSL 切换SQL API模式' },
    },
    { key: 'priority', name: '优先级', value: { value: '2', label: '中' } },
    {
      key: 'current_status_operator',
      name: '当前负责人',
      value: [{ key: '7251426698749640706', name: '陈智辉', email: 'chenzhihui@chabaidao.com' }],
    },
    {
      key: 'description',
      name: '描述',
      value: '修改配置的飞书appid，点击保存配置后，页面没有更新CLI授权状态',
    },
  ],
  pagination: { page_size: 200, has_more: false, total: 62 },
};

describe('live-data regressions — chapanda_project (bug 7240582173 / requirements 7195097519, 7227882784)', () => {
  it('findRequirement: numeric id only probes visible spaces instead of calling brief without project_key', async () => {
    const briefCalls = [];
    const mcp = createMcpFetch({
      // Put the unrelated space first so the fallback loop must actually skip it.
      search_project_info: { projects: [SHARED_SPACE, CHAPANDA_SPACE] },
      get_workitem_brief: (args) => {
        briefCalls.push(args);
        if (args.project_key === CHAPANDA_SPACE.project_key && args.work_item_id)
          return storyBrief(String(args.work_item_id));
        if (args.project_key === SHARED_SPACE.project_key) {
          return { __isError: 'error=ProjectNotFound,message=project: not found' };
        }
        return { __isError: 'error=MCPGatewayRequestMissing,message=project_key is empty' };
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });

    const req = await client.findRequirement({ workItemId: '7195097519' });
    expect(req).toMatchObject({
      workItemId: '7195097519',
      requirementId: '7195097519',
      projectKey: 'chapanda_project',
      projectName: '国内专属云空间',
      title: 'Data Copilot: 定时任务成果交付规范、Cube DSL 切换SQL API模式',
      url: 'https://project.feishu.cn/chapanda_project/story/detail/7195097519',
      status: '待验收',
      workItemType: 'story',
      workItemTypeName: '需求',
    });
    // Every brief call carried a real project_key — the empty-project_key call from the old code is gone.
    expect(briefCalls.length).toBeGreaterThan(0);
    expect(briefCalls.every((a) => a.project_key && a.project_key !== 'unknown')).toBe(true);
    expect(briefCalls.some((a) => a.project_key === SHARED_SPACE.project_key)).toBe(true);
    expect(briefCalls.some((a) => a.project_key === CHAPANDA_SPACE.project_key)).toBe(true);

    const other = await client.findRequirement({ workItemId: '7227882784' });
    expect(other).toMatchObject({
      workItemId: '7227882784',
      projectKey: 'chapanda_project',
      title: '供应链经营管理大屏V1.0',
      url: 'https://project.feishu.cn/chapanda_project/story/detail/7227882784',
      status: '排期中',
      workItemType: 'story',
    });
  });

  it('findRequirement: an issue URL returns workItemType issue so callers can reject it as a requirement', async () => {
    const mcp = createMcpFetch({
      get_workitem_brief: (args) => {
        if (args.url === 'https://project.feishu.cn/chapanda_project/issue/detail/7240582173') {
          return BUG_7240582173_BRIEF;
        }
        return { __isError: 'error=ProjectNotFound' };
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const req = await client.findRequirement({
      url: 'https://project.feishu.cn/chapanda_project/issue/detail/7240582173',
    });
    expect(req).toMatchObject({
      workItemId: '7240582173',
      projectKey: 'chapanda_project',
      workItemType: 'issue',
      workItemTypeName: '缺陷',
      url: 'https://project.feishu.cn/chapanda_project/issue/detail/7240582173',
      status: '待处理',
    });
  });

  it('queryPendingDefects: legacy projectKey "unknown" recovers the space from the requirement, then finds 7240582173', async () => {
    const mqlCalls = [];
    const mcp = createMcpFetch({
      search_project_info: { projects: [SHARED_SPACE, CHAPANDA_SPACE] },
      get_workitem_brief: (args) => {
        if (args.work_item_id === '7195097519' && args.project_key === CHAPANDA_SPACE.project_key) {
          return storyBrief('7195097519');
        }
        if (args.project_key === SHARED_SPACE.project_key) return { __isError: 'error=ProjectNotFound' };
        return { __isError: 'error=MCPGatewayRequestMissing,message=project_key is empty' };
      },
      search_by_mql: (args) => {
        mqlCalls.push(args);
        if (args.project_key !== CHAPANDA_SPACE.project_key) {
          return { __isError: 'error=ErrMetadataError,message=space not found' };
        }
        return wrapRows([
          sampleRow(7240582173, {
            story: '7195097519',
            title: '【别动，czh测试用】【智能问数】修改配置的飞书appid后，页面CLI授权状态没有同步变更',
          }),
        ]);
      },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const defects = await client.queryPendingDefects({
      projectKey: 'unknown',
      requirementWorkItemId: '7195097519',
      pendingStatus: '待处理',
    });
    expect(defects).toHaveLength(1);
    expect(defects[0]).toMatchObject({
      bugId: '7240582173',
      url: 'https://project.feishu.cn/chapanda_project/issue/detail/7240582173',
      priority: '中',
      status: '待处理',
      linkedStory: '7195097519',
    });
    expect(mqlCalls.length).toBeGreaterThan(0);
    expect(mqlCalls.every((c) => c.project_key === CHAPANDA_SPACE.project_key)).toBe(true);
    expect(mqlCalls[0].mql).toContain('FROM `国内专属云空间`.`缺陷`');
    expect(mqlCalls[0].mql).toContain("`work_item_status` = '待处理'");
    expect(mqlCalls[0].mql).toContain("`_field_linked_story` = '<id:7195097519>'");
    expect(mqlCalls[0].mql).toContain('array_contains(`current_status_operator`, current_login_user())');
  });

  it('fetchDefect: legacy requirement with projectKey "unknown" still resolves 7240582173 and its linked requirement', async () => {
    const briefCalls = [];
    const mcp = createMcpFetch({
      search_project_info: { projects: [SHARED_SPACE, CHAPANDA_SPACE] },
      get_workitem_brief: (args) => {
        briefCalls.push(args);
        if (args.work_item_id === '7240582173' && args.project_key === CHAPANDA_SPACE.project_key) {
          return BUG_7240582173_BRIEF;
        }
        return { __isError: 'error=ProjectNotFound' };
      },
      list_workitem_comments: { comments: [] },
    });
    const client = new FeishuMcpClient({ token: 't', endpoint: 'https://mcp.test/v1', fetchImpl: mcp.fetchImpl });
    const defect = await client.fetchDefect({
      bugId: '7240582173',
      requirement: { projectKey: 'unknown' },
    });
    expect(defect).toMatchObject({
      bugId: '7240582173',
      title: '【别动，czh测试用】【智能问数】修改配置的飞书appid后，页面CLI授权状态没有同步变更',
      status: '待处理',
      priority: '中',
      linkedStory: '7195097519',
      url: 'https://project.feishu.cn/chapanda_project/issue/detail/7240582173',
    });
    expect(briefCalls.every((a) => a.project_key !== 'unknown')).toBe(true);
  });
});
