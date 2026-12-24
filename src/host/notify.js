/**
 * NotifyChannel registry (D12). The first (and currently only) channel is the Feishu group
 * bot. Additional channels (DSH in-app notification, email, ...) can register here later
 * without touching the runner.
 */
import { FeishuBotNotifier } from './clients/feishu-bot.js';

export class NotifyRegistry {
  constructor() {
    this.channels = new Map();
  }

  /** @param {string} name @param {{send:(payload:object)=>Promise<object>}} channel */
  register(name, channel) {
    if (!name || !channel || typeof channel.send !== 'function') throw new Error('NotifyChannel 需要 name 与 send()');
    this.channels.set(name, channel);
    return () => {
      if (this.channels.get(name) === channel) this.channels.delete(name);
    };
  }

  list() {
    return [...this.channels.keys()];
  }

  unregister(name) {
    this.channels.delete(name);
  }

  /**
   * Fan out to every registered channel; failures are returned, never thrown, so notification
   * can never change a run outcome (FR-903).
   */
  async sendAll(payload) {
    const results = [];
    for (const [name, channel] of [...this.channels]) {
      try {
        const result = await channel.send(payload);
        results.push({ name, ok: true, result });
      } catch (error) {
        results.push({ name, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return results;
  }
}

/** FeishuBotChannel: wraps the low-level notifier behind the NotifyChannel interface. */
export class FeishuBotChannel {
  /**
   * @param {object} options
   * @param {() => ({webhookUrl:string, secret?:string, notifyCard?:boolean}|null)} options.resolveConfig
   *        reads the current credentials/settings at send time (so new credentials apply immediately)
   * @param {typeof fetch} [options.fetchImpl]
   * @param {() => number} [options.now]
   */
  constructor({ resolveConfig, fetchImpl = globalThis.fetch, now = () => Date.now(), signMode = 'official' } = {}) {
    this.resolveConfig = resolveConfig;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.signMode = signMode;
  }

  name() {
    return 'feishu-bot';
  }

  async send({ card, text } = {}) {
    const cfg = this.resolveConfig?.() ?? null;
    if (!cfg?.webhookUrl) throw new Error('飞书机器人 Webhook 未配置');
    const notifier = new FeishuBotNotifier({
      webhookUrl: cfg.webhookUrl,
      secret: cfg.secret ?? '',
      notifyCard: cfg.notifyCard !== false,
      fetchImpl: this.fetchImpl,
      now: this.now,
      signMode: this.signMode,
    });
    return notifier.send({ card, text });
  }

  async sendTest() {
    const cfg = this.resolveConfig?.() ?? null;
    if (!cfg?.webhookUrl) throw new Error('飞书机器人 Webhook 未配置');
    const notifier = new FeishuBotNotifier({
      webhookUrl: cfg.webhookUrl,
      secret: cfg.secret ?? '',
      notifyCard: cfg.notifyCard !== false,
      fetchImpl: this.fetchImpl,
      now: this.now,
      signMode: this.signMode,
    });
    return notifier.sendTest();
  }
}

export { FeishuBotNotifier };
