/**
 * Feishu group custom-bot webhook notifier (D12 / FR-902).
 *
 * Official signing algorithm (飞书开放平台 自定义机器人 签名校验):
 *   stringToSign = `${timestamp}\n${secret}`
 *   sign = base64(HMAC-SHA256(key=stringToSign, data=""))   // timestamp is seconds
 *
 * NOTE (Ruling): the tech design doc §4.4 wrote the formula with key=secret and
 * data=stringToSign. The official Feishu algorithm uses `timestamp + "\n" + secret` as the
 * HMAC key over an empty message. We follow the official algorithm because a bot configured
 * with "签名校验" would otherwise reject every message. `signMode: 'doc'` is kept only for
 * local experiments with the design-doc formula.
 *
 * The webhook URL embeds a secret token, so it is never interpolated into error messages.
 */
import { createHmac } from 'node:crypto';
import { fetchWithRetry, HttpError } from './http.js';

export class NotifyError extends Error {
  constructor(message, { code = 'notify_failed', status = 0, cause } = {}) {
    super(message);
    this.name = 'NotifyError';
    this.code = code;
    this.status = status;
    if (cause !== undefined) this.cause = cause;
  }
}

/** Official Feishu custom-bot signature. */
export function computeFeishuSign(timestampSeconds, secret) {
  const stringToSign = `${timestampSeconds}\n${secret}`;
  return createHmac('sha256', stringToSign).update('').digest('base64');
}

/** Legacy formula from the tech design doc (kept for tests only). */
export function computeFeishuSignDoc(timestampSeconds, secret) {
  const stringToSign = `${timestampSeconds}\n${secret}`;
  return createHmac('sha256', secret).update(stringToSign).digest('base64');
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'webhook';
  }
}

export class FeishuBotNotifier {
  /**
   * @param {object} options
   * @param {string} options.webhookUrl
   * @param {string} [options.secret]
   * @param {boolean} [options.notifyCard]
   * @param {'official'|'doc'} [options.signMode]
   */
  constructor({
    webhookUrl,
    secret = '',
    notifyCard = true,
    fetchImpl = globalThis.fetch,
    timeoutMs = 15_000,
    signMode = 'official',
    now = () => Date.now(),
  } = {}) {
    this.webhookUrl = String(webhookUrl ?? '');
    this.secret = String(secret ?? '');
    this.notifyCard = notifyCard !== false;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.signMode = signMode === 'doc' ? 'doc' : 'official';
    this.now = now;
  }

  /** Build the JSON body (exported-ish for tests). */
  buildBody({ card, text } = {}) {
    const body = {};
    if (this.secret) {
      const timestamp = String(Math.floor(this.now() / 1000));
      body.timestamp = timestamp;
      body.sign =
        this.signMode === 'doc'
          ? computeFeishuSignDoc(timestamp, this.secret)
          : computeFeishuSign(timestamp, this.secret);
    }
    if (this.notifyCard && card) {
      body.msg_type = 'interactive';
      body.card = card;
    } else {
      body.msg_type = 'text';
      body.content = { text: String(text ?? '') };
    }
    return body;
  }

  /**
   * Send one message. Throws NotifyError on failure (callers decide whether it is fatal).
   * @returns {Promise<{ok:true, kind:'card'|'text', at:string}>}
   */
  async send({ card, text } = {}) {
    if (!this.webhookUrl) throw new NotifyError('尚未配置飞书机器人 Webhook', { code: 'not_configured' });
    if (!/^https?:\/\//i.test(this.webhookUrl)) {
      throw new NotifyError('飞书机器人 Webhook 不是合法的 http(s) URL', { code: 'invalid_webhook' });
    }
    const body = this.buildBody({ card, text });
    const kind = body.msg_type === 'interactive' ? 'card' : 'text';
    let response;
    try {
      response = await fetchWithRetry(this.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
        timeoutMs: this.timeoutMs,
        attempts: 1,
        responseType: 'json',
        fetchImpl: this.fetchImpl,
      });
    } catch (error) {
      if (error instanceof HttpError) {
        throw new NotifyError(`飞书机器人发送失败（${hostOf(this.webhookUrl)}）：${error.message}`, {
          code: 'notify_failed',
          status: error.status,
          cause: error,
        });
      }
      throw new NotifyError(`飞书机器人发送失败：${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
    const data = response.data ?? {};
    const code = data.code ?? data.StatusCode ?? data.status_code;
    const ok = code === undefined || code === null || Number(code) === 0;
    if (!ok) {
      const msg = data.msg ?? data.StatusMessage ?? data.message ?? '未知错误';
      throw new NotifyError(`飞书机器人返回错误：${String(msg).slice(0, 200)}（code ${code}）`, {
        code: 'notify_rejected',
      });
    }
    return { ok: true, kind, at: new Date(this.now()).toISOString() };
  }

  async sendTest() {
    const { buildTestNotify } = await import('../summary.js');
    const payload = buildTestNotify({ now: new Date(this.now()), notifyCard: this.notifyCard });
    return this.send({ card: payload.card, text: payload.text });
  }
}
