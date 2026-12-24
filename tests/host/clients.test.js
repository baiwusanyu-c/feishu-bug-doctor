// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fetchWithRetry, HttpError } from '../../src/host/clients/http.js';
import {
  computeFeishuSign,
  computeFeishuSignDoc,
  FeishuBotNotifier,
  NotifyError,
} from '../../src/host/clients/feishu-bot.js';
import { buildRunSummary, buildTestNotify } from '../../src/host/summary.js';
import { GithubClient, GithubError } from '../../src/host/clients/github.js';
import { CodeupClient, CodeupError } from '../../src/host/clients/codeup.js';
import { parseRemoteUrl } from '../../src/host/remote-url.js';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function parseBody(init) {
  try {
    return init?.body ? JSON.parse(String(init.body)) : undefined;
  } catch {
    return init?.body;
  }
}

describe('fetchWithRetry', () => {
  it('retries GET on 5xx then succeeds; POST is never retried', async () => {
    let getCalls = 0;
    const getFetch = async () => {
      getCalls += 1;
      return getCalls === 1 ? jsonResponse({ message: 'oops' }, 500) : jsonResponse({ ok: true });
    };
    const result = await fetchWithRetry('https://example.test/x', {
      method: 'GET',
      fetchImpl: getFetch,
      retryDelayMs: 0,
    });
    expect(getCalls).toBe(2);
    expect(result.data).toEqual({ ok: true });

    let postCalls = 0;
    const postFetch = async () => {
      postCalls += 1;
      return jsonResponse({ message: 'oops' }, 500);
    };
    await expect(
      fetchWithRetry('https://example.test/x', { method: 'POST', body: '{}', fetchImpl: postFetch, retryDelayMs: 0 }),
    ).rejects.toBeInstanceOf(HttpError);
    expect(postCalls).toBe(1);
  });

  it('returns HttpError with status/code for 401 and maps timeouts', async () => {
    const authFetch = async () => jsonResponse({ message: 'bad token' }, 401);
    await expect(
      fetchWithRetry('https://example.test/x', { fetchImpl: authFetch, retryDelayMs: 0 }),
    ).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
    const hangingFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    await expect(
      fetchWithRetry('https://example.test/x', {
        fetchImpl: hangingFetch,
        timeoutMs: 20,
        retryDelayMs: 0,
        attempts: 1,
      }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('Feishu bot signature & notifier', () => {
  it('official sign: base64(HMAC-SHA256(key=timestamp+"\\n"+secret, data=""))', () => {
    // independent vector: key = "1700000000\ntest-secret", data = ""
    expect(computeFeishuSign('1700000000', 'test-secret')).toBe('mbm4Y4oluIPQ00qlBIhX8vAZ0EKv3nw0LuTb91jPL84=');
    expect(computeFeishuSignDoc('1700000000', 'test-secret')).toBe('ioThkp939qla5DvK7aF+h4LQRcKvYhihlJbNgHokY3s=');
  });

  it('buildBody: signed interactive card when notifyCard, plain text fallback otherwise', () => {
    const notifier = new FeishuBotNotifier({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxx',
      secret: 'test-secret',
      now: () => 1_700_000_000_000,
    });
    const card = { header: { title: { tag: 'plain_text', content: 't' } }, elements: [] };
    const cardBody = notifier.buildBody({ card, text: 'fallback' });
    expect(cardBody.msg_type).toBe('interactive');
    expect(cardBody.timestamp).toBe('1700000000');
    expect(cardBody.sign).toBe('mbm4Y4oluIPQ00qlBIhX8vAZ0EKv3nw0LuTb91jPL84=');
    expect(cardBody.card).toBe(card);

    const textNotifier = new FeishuBotNotifier({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxx',
      secret: '',
      notifyCard: false,
    });
    const textBody = textNotifier.buildBody({ card, text: 'plain' });
    expect(textBody).toEqual({ msg_type: 'text', content: { text: 'plain' } });
  });

  it('send posts JSON and validates the Feishu response code; errors never expose the webhook URL token', async () => {
    const requests = [];
    const fetchImpl = async (url, init) => {
      requests.push({ url: String(url), body: parseBody(init) });
      return jsonResponse({ code: 0, msg: 'success' });
    };
    const notifier = new FeishuBotNotifier({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/hook-secret-1234',
      fetchImpl,
      now: () => 1_700_000_000_000,
    });
    const result = await notifier.send({ text: 'hello' });
    expect(result).toMatchObject({ ok: true, kind: 'text' });
    expect(requests).toHaveLength(1);
    expect(requests[0].body).toEqual({ msg_type: 'text', content: { text: 'hello' } });

    const failing = new FeishuBotNotifier({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/hook-secret-1234',
      fetchImpl: async () => jsonResponse({ code: 19021, msg: 'sign match fail' }),
    });
    await expect(failing.send({ text: 'x' })).rejects.toBeInstanceOf(NotifyError);
    const err = await failing.send({ text: 'x' }).catch((e) => e);
    expect(err.message).toContain('19021');
    expect(err.message).not.toContain('hook-secret-1234');

    const httpFail = new FeishuBotNotifier({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/hook-secret-1234',
      fetchImpl: async () => jsonResponse({ message: 'server error' }, 500),
      timeoutMs: 500,
    });
    const err2 = await httpFail.send({ text: 'x' }).catch((e) => e);
    expect(err2).toBeInstanceOf(NotifyError);
    expect(err2.message).not.toContain('hook-secret-1234');
  });

  it('sendTest uses the test card payload', async () => {
    const requests = [];
    const notifier = new FeishuBotNotifier({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
      fetchImpl: async (url, init) => {
        requests.push(parseBody(init));
        return jsonResponse({ code: 0 });
      },
    });
    const result = await notifier.sendTest();
    expect(result.ok).toBe(true);
    const body = requests[0];
    expect(body.msg_type).toBe('interactive');
    expect(body.card.header.title.content).toContain('测试通知');
  });
});

describe('run summary card', () => {
  const run = {
    runKey: '712374811@2026-12-23',
    projectId: 'proj-1',
    requirementId: 'req-712374811',
    date: '2026-12-23',
    trigger: 'auto',
    status: 'ready_for_acceptance',
    counts: { fixed: 2, awaitingAcceptance: 2, notCompleted: 2, skipped: 3, accepted: 0, totalFetched: 7 },
    developmentBranch: 'feature/data-panel-2',
    acceptanceBranch: 'fix/2026-12-23_id_712374811',
    mergeSkipped: ['8002'],
    gateError: null,
    logDir: '.doctor-log/2026-12-23_id_712374811/',
    note: '已跳过 3 条',
    skippedCount: 3,
  };
  const bugs = [
    {
      bugId: '8001',
      title: '表格分页错位',
      status: 'completed',
      runKey: run.runKey,
      mr: { label: 'MR !1', url: 'https://example.test/mr/1' },
      acceptanceStatus: null,
      selfCheck: null,
    },
    {
      bugId: '8002',
      title: '暗色模式按钮',
      status: 'completed',
      runKey: run.runKey,
      mr: { label: 'MR !2', url: 'https://example.test/mr/2' },
      acceptanceStatus: null,
      selfCheck: null,
    },
    {
      bugId: '8003',
      title: '无法复现的缺陷',
      status: 'not_completed',
      runKey: run.runKey,
      reasonCode: 'cannot_reproduce',
      reason: '本地未复现',
      acceptanceStatus: null,
      selfCheck: null,
    },
    {
      bugId: '8004',
      title: '另一个无法复现',
      status: 'not_completed',
      runKey: run.runKey,
      reasonCode: 'cannot_reproduce',
      reason: '环境不一致',
      acceptanceStatus: null,
      selfCheck: null,
    },
  ];

  it('interactive card: header, fixed list with MR links, reason groups, local-only acceptance branch, log dir', () => {
    const summary = buildRunSummary({
      run,
      bugs,
      requirement: { workItemId: '712374811', title: '数据面板二期需求' },
      project: { title: 'demo-app' },
    });
    expect(summary.title).toContain('712374811');
    expect(summary.title).toContain('2026-12-23');
    expect(summary.tone).toBe('orange'); // some failed + some fixed
    expect(summary.card.header.template).toBe('orange');
    const json = JSON.stringify(summary.card);
    expect(json).toContain('https://example.test/mr/1');
    expect(json).toContain('无法复现');
    expect(json).toContain('×2'); // grouped by reason code
    expect(json).toContain('fix/2026-12-23_id_712374811');
    expect(json).toContain('仅本地');
    expect(json).toContain('.doctor-log/2026-12-23_id_712374811/');
    expect(json).toContain('8002'); // mergeSkipped noted
    expect(summary.text).toContain('已修复');
    expect(summary.text).toContain('https://example.test/mr/1');
    expect(summary.text).toContain('本地验收分支（仅本地）');
  });

  it('gate failure tone is red and includes the gate message', () => {
    const gateRun = {
      ...run,
      status: 'gate_failed',
      counts: { ...run.counts, fixed: 0, awaitingAcceptance: 0, notCompleted: 2 },
      acceptanceBranch: null,
      gateError: { code: 'trellis_missing', title: 'Trellis 门禁未通过', message: '未找到 .trellis/ 目录' },
      mergeSkipped: [],
    };
    const summary = buildRunSummary({
      run: gateRun,
      bugs: bugs.map((b) => ({ ...b, status: 'not_completed', reasonCode: 'trellis_missing', mr: null })),
      requirement: { workItemId: '712374811', title: '需求' },
    });
    expect(summary.tone).toBe('red');
    expect(summary.card.header.template).toBe('red');
    expect(summary.title).toContain('门禁未通过');
    expect(JSON.stringify(summary.card)).toContain('Trellis 门禁未通过');
  });

  it('buildTestNotify produces a card and fallback text', () => {
    const payload = buildTestNotify({ now: new Date('2026-12-23T03:00:00.000Z') });
    expect(payload.title).toContain('测试通知');
    expect(payload.card.header.title.content).toContain('测试通知');
    expect(payload.text).toContain('不影响诊治结果');
    expect(payload.kind).toBe('card');
  });
});

describe('GitHub client', () => {
  it('verify + createPullRequest (base = developmentBranch) + merged check; headers correct', async () => {
    const requests = [];
    const fetchImpl = async (url, init) => {
      const u = String(url);
      requests.push({ url: u, method: init.method, headers: init.headers, body: parseBody(init) });
      if (u.endsWith('/user')) return jsonResponse({ login: 'acme-bot' });
      if (/\/repos\/acme\/demo-app$/.test(u))
        return jsonResponse({ full_name: 'acme/demo-app', default_branch: 'main' });
      if (init.method === 'POST' && u.endsWith('/repos/acme/demo-app/pulls')) {
        return jsonResponse({ id: 1234, number: 7, html_url: 'https://github.com/acme/demo-app/pull/7' });
      }
      if (u.includes('/repos/acme/demo-app/pulls/7'))
        return jsonResponse({ number: 7, html_url: 'https://github.com/acme/demo-app/pull/7', merged: true });
      return jsonResponse({ message: 'not found' }, 404);
    };
    const client = new GithubClient({ token: 'ghp_test_token_123', fetchImpl, retryDelayMs: 0 });
    const verified = await client.verify({ owner: 'acme', repo: 'demo-app' });
    expect(verified).toMatchObject({ ok: true, login: 'acme-bot' });
    const req0 = requests[0];
    expect(req0.headers.authorization).toBe('Bearer ghp_test_token_123');
    expect(req0.headers['x-github-api-version']).toBe('2022-11-28');

    const pr = await client.createPullRequest({
      owner: 'acme',
      repo: 'demo-app',
      title: 'fix(ui): 修复分页错位[712374811]',
      head: 'fix/bug-8001',
      base: 'feature/data-panel-2',
      body: '## 修复摘要',
    });
    expect(pr).toMatchObject({
      platform: 'github',
      number: 7,
      url: 'https://github.com/acme/demo-app/pull/7',
      merged: false,
    });
    const post = requests.find((r) => r.method === 'POST');
    expect(post.body).toMatchObject({ head: 'fix/bug-8001', base: 'feature/data-panel-2' });
    const merged = await client.getPullRequest({ owner: 'acme', repo: 'demo-app', number: 7 });
    expect(merged.merged).toBe(true);
  });

  it('422 already-exists falls back to the existing open PR; 401 maps to github_auth_failed', async () => {
    let postCount = 0;
    const fetchImpl = async (url, init) => {
      const u = String(url);
      if (init.method === 'POST') {
        postCount += 1;
        return jsonResponse(
          { message: 'Validation Failed', errors: [{ message: 'A pull request already exists for acme:fix/bug-1.' }] },
          422,
        );
      }
      if (u.includes('/pulls?'))
        return jsonResponse([{ id: 44, number: 3, html_url: 'https://github.com/acme/demo-app/pull/3' }]);
      return jsonResponse({ message: 'nope' }, 404);
    };
    const client = new GithubClient({ token: 't', fetchImpl, retryDelayMs: 0 });
    const pr = await client.createPullRequest({
      owner: 'acme',
      repo: 'demo-app',
      title: 't',
      head: 'fix/bug-1',
      base: 'main',
      body: 'b',
    });
    expect(postCount).toBe(1);
    expect(pr.url).toContain('/pull/3');

    const authClient = new GithubClient({
      token: 'bad',
      fetchImpl: async () => jsonResponse({ message: 'Bad credentials' }, 401),
      retryDelayMs: 0,
    });
    const err = await authClient.verify().catch((e) => e);
    expect(err).toBeInstanceOf(GithubError);
    expect(err.code).toBe('github_auth_failed');
  });
});

describe('Codeup client', () => {
  it('verify repository search + createChangeRequest with targetBranch; 401 mapped', async () => {
    const requests = [];
    const fetchImpl = async (url, init) => {
      const u = String(url);
      requests.push({ url: u, method: init.method, headers: init.headers, body: parseBody(init) });
      if (u.includes('/repositories?') && init.method === 'GET') {
        return jsonResponse([
          {
            id: 99,
            name: 'demo-app',
            pathWithNamespace: 'bigdata/Frontend/demo-app',
            webUrl: 'https://codeup.aliyun.com/org-1/bigdata/Frontend/demo-app',
          },
        ]);
      }
      if (u.endsWith('/repositories/99/changeRequests') && init.method === 'POST') {
        return jsonResponse({
          localId: 42,
          webUrl: 'https://codeup.aliyun.com/org-1/bigdata/Frontend/demo-app',
          detailUrl: 'https://codeup.aliyun.com/org-1/bigdata/Frontend/demo-app/change/42',
        });
      }
      if (u.endsWith('/repositories/99/changeRequests/42')) {
        return jsonResponse({ localId: 42, status: 'MERGED' });
      }
      return jsonResponse({ message: 'not found' }, 404);
    };
    const client = new CodeupClient({ token: 'yunxiao_pat_123', fetchImpl, retryDelayMs: 0 });
    const verified = await client.verify({ orgId: 'org-1', repo: 'bigdata/Frontend/demo-app', repoName: 'demo-app' });
    expect(verified.ok).toBe(true);
    expect(verified.repository.id).toBe(99);
    expect(requests[0].headers['x-yunxiao-token']).toBe('yunxiao_pat_123');
    expect(requests[0].url).toContain('/oapi/v1/codeup/organizations/org-1/repositories?search=demo-app');

    const mr = await client.createChangeRequest({
      orgId: 'org-1',
      repo: 'bigdata/Frontend/demo-app',
      repoName: 'demo-app',
      title: 'fix(ui): 修复分页错位[712374811]',
      description: '## 修复摘要',
      sourceBranch: 'fix/bug-8001',
      targetBranch: 'feature/data-panel-2',
    });
    expect(mr).toMatchObject({
      platform: 'yunxiao',
      id: '42',
      number: '42',
      url: 'https://codeup.aliyun.com/org-1/bigdata/Frontend/demo-app/change/42',
      merged: false,
    });
    const post = requests.find((r) => r.method === 'POST');
    expect(post.url).toContain('/oapi/v1/codeup/organizations/org-1/repositories/99/changeRequests');
    expect(post.body).toMatchObject({
      sourceBranch: 'fix/bug-8001',
      targetBranch: 'feature/data-panel-2',
      sourceProjectId: 99,
      targetProjectId: 99,
    });
    expect(post.body).not.toHaveProperty('createFrom');
    const merged = await client.getChangeRequest({
      orgId: 'org-1',
      repo: 'bigdata/Frontend/demo-app',
      repoName: 'demo-app',
      id: '42',
    });
    expect(merged.merged).toBe(true);

    const authClient = new CodeupClient({
      token: 'bad',
      fetchImpl: async () => jsonResponse({ message: 'unauthorized' }, 401),
      retryDelayMs: 0,
    });
    const err = await authClient.verify({ orgId: 'org-1', repo: 'x' }).catch((e) => e);
    expect(err).toBeInstanceOf(CodeupError);
    expect(err.code).toBe('codeup_auth_failed');
  });

  it('MR 链接优先 detailUrl（webUrl 是仓库首页）；status 判定 merged；errorDescription 可读', async () => {
    const requests = [];
    const fetchImpl = async (url, init) => {
      const u = String(url);
      requests.push({ url: u, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      if (u.includes('/repositories?') && init.method === 'GET') {
        return jsonResponse([{ id: 99, name: 'demo-app', pathWithNamespace: 'org/demo-app' }]);
      }
      if (u.endsWith('/repositories/99/changeRequests') && init.method === 'POST') {
        return jsonResponse({
          localId: 77,
          webUrl: 'https://codeup.aliyun.com/org-1/org/demo-app',
          detailUrl: 'https://codeup.aliyun.com/org-1/org/demo-app/change/77',
          status: 'UNDER_REVIEW',
        });
      }
      if (u.endsWith('/repositories/99/changeRequests/77') && init.method === 'GET') {
        return jsonResponse({ localId: 77, status: 'UNDER_REVIEW' });
      }
      return jsonResponse({ message: 'not found' }, 404);
    };
    const client = new CodeupClient({ token: 'tok', fetchImpl, retryDelayMs: 0 });
    const mr = await client.createChangeRequest({
      orgId: 'org-1',
      repo: 'org/demo-app',
      title: 'fix(ui): 修复[712374811]',
      description: 'desc',
      sourceBranch: 'fix/bug-1',
      targetBranch: 'develop',
    });
    expect(mr.url).toBe('https://codeup.aliyun.com/org-1/org/demo-app/change/77');
    expect(mr.merged).toBe(false);
    const post = requests.find((r) => r.method === 'POST');
    expect(post.body).toMatchObject({ sourceProjectId: 99, targetProjectId: 99 });
    expect(post.body).not.toHaveProperty('createFrom');
    const detail = await client.getChangeRequest({ orgId: 'org-1', repo: 'org/demo-app', id: '77' });
    expect(detail.merged).toBe(false);

    const failing = new CodeupClient({
      token: 'tok',
      retryDelayMs: 0,
      fetchImpl: async () =>
        jsonResponse(
          {
            code: 400,
            errorCode: 'BAD_REQUEST',
            errorDescription: 'No enum constant CodeReviewCreateFromEnum.BUG_DOCTOR',
            errorMessage: '400 BAD_REQUEST - No enum constant CodeReviewCreateFromEnum.BUG_DOCTOR',
          },
          400,
        ),
    });
    const err = await failing.verify({ orgId: 'org-1', repo: 'org/demo-app', repoName: 'demo-app' }).catch((e) => e);
    expect(err).toBeInstanceOf(CodeupError);
    expect(err.code).toBe('codeup_api_error');
    expect(err.status).toBe(400);
    expect(err.message).toContain('No enum constant CodeReviewCreateFromEnum.BUG_DOCTOR');
    expect(err.message).toContain('HTTP 400');
    expect(err.message).not.toContain('"errorCode"');
  });
});

describe('parseRemoteUrl', () => {
  it('routes codeup / github / unsupported and strips credentials', () => {
    const codeup = parseRemoteUrl(
      'https://codeup.aliyun.com/6489c0a1d2963c5649be4bc5/bigdata/Frontend/panda-claw-web.git',
    );
    expect(codeup).toMatchObject({
      host: 'codeup.aliyun.com',
      platform: 'yunxiao',
      orgId: '6489c0a1d2963c5649be4bc5',
      repo: 'bigdata/Frontend/panda-claw-web',
      repoName: 'panda-claw-web',
    });
    const ssh = parseRemoteUrl('git@github.com:baiwusanyu-c/liquid-verre-rs.git');
    expect(ssh).toMatchObject({
      host: 'github.com',
      platform: 'github',
      owner: 'baiwusanyu-c',
      repoName: 'liquid-verre-rs',
      repo: 'baiwusanyu-c/liquid-verre-rs',
    });
    expect(parseRemoteUrl('https://gitlab.com/a/b.git').platform).toBe('unsupported');
    expect(parseRemoteUrl('').platform).toBe('unsupported');
    const withCreds = parseRemoteUrl('https://user:secret-token@github.com/acme/demo.git');
    expect(withCreds.remoteUrl).not.toContain('secret-token');
    expect(withCreds.remoteUrl).not.toContain('user:');
    expect(withCreds.platform).toBe('github');
  });
});
