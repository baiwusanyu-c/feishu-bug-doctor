/**
 * Stable error type for the feishu-bug-doctor Host.
 *
 * `code` is part of the RPC contract with the Client (`BugDoctorApiError.code`), while
 * `message` is always a user-readable Chinese sentence. Never put a secret, authorization
 * header or raw credential value in either field.
 */
export class BugDoctorError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{cause?: unknown, details?: Record<string, unknown>}} [options]
   */
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'BugDoctorError';
    this.code = code || 'error';
    if (options && options.cause !== undefined) this.cause = options.cause;
    if (options && options.details) this.details = options.details;
  }
}

/** Shared user-facing messages for missing credentials. */
export const NOT_CONFIGURED_MESSAGES = Object.freeze({
  feishuMcpToken: '尚未配置飞书项目 MCP Token，请先在设置页粘贴，或从全局 MCP 配置导入。',
  codeupPat: '尚未配置云效个人访问令牌（PAT），请先在设置页保存并验证。',
  githubPat: '尚未配置 GitHub PAT，请先在设置页保存并验证。',
  feishuBotWebhook: '尚未配置飞书机器人 Webhook，请先在设置页保存并验证。',
});

/**
 * Strip obviously secret-looking material from a message before it crosses the RPC boundary.
 * This is a last line of defence: callers must not interpolate tokens in the first place.
 */
export function sanitizeMessage(message, extraSecrets = []) {
  let text = String(message ?? '');
  for (const secret of extraSecrets) {
    if (typeof secret === 'string' && secret.length >= 6) {
      text = text.split(secret).join('***');
    }
  }
  // Bearer / token headers that a misbehaving upstream might echo.
  text = text.replace(/(x-mcp-token|x-yunxiao-token|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1: ***');
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ***');
  return text.length > 800 ? `${text.slice(0, 800)}…` : text;
}
