/**
 * Pure auto-skip matrix (FR-603 / D11) and reason-code mapping.
 *
 * Rules, first match wins:
 *   1. user ignored and the Feishu status has not changed          -> skip
 *   2. Feishu status is not the configured "pending" status        -> skip
 *   3. latest log completed, acceptance still null (awaiting)      -> skip
 *   4. latest log acceptance = accepted (Feishu stuck on pending)  -> skip
 *   5. latest log acceptance = rejected (feedback and/or attachments) -> rework
 *   6. latest log not_completed and a supplement note/attachment exists -> rework
 *   7. no log, or not_completed without supplement                 -> first-fix
 */
import { storedAttachmentMetadata } from './feedback-attachments.js';

export const MATRIX_ACTIONS = Object.freeze({
  SKIP: 'skip',
  REWORK: 'rework',
  FIRST_FIX: 'first-fix',
});

export const REASON_CODES = Object.freeze([
  'trellis_missing',
  'cannot_reproduce',
  'cannot_verify',
  'self_check_exhausted',
  'mr_push_failed',
  'permission_denied',
  'out_of_scope',
  'other',
]);

export const REASON_CODE_LABELS = Object.freeze({
  trellis_missing: 'Trellis 门禁未通过',
  cannot_reproduce: '无法复现',
  cannot_verify: '无法验证',
  self_check_exhausted: '自检超过最大轮次',
  mr_push_failed: '推送或创建 MR/PR 失败',
  permission_denied: '权限不足',
  out_of_scope: '超出修复范围',
  other: '其他原因',
});

export function normalizeReasonCode(code, fallback = 'other') {
  if (typeof code === 'string' && REASON_CODES.includes(code)) return code;
  return fallback;
}

export function labelForReasonCode(code) {
  return REASON_CODE_LABELS[code] ?? REASON_CODE_LABELS.other;
}

function fieldOf(log, snake, camel) {
  if (!log || typeof log !== 'object') return undefined;
  if (log[snake] !== undefined) return log[snake];
  if (camel && log[camel] !== undefined) return log[camel];
  return undefined;
}

/**
 * Apply the 7-rule matrix to one bug.
 *
 * @param {object} input
 * @param {string} input.feishuStatus   current Feishu status label (e.g. 待处理)
 * @param {object} [input.bug]          BugRecord-like object (ignored / ignoredAtFeishuState / supplementNote / acceptanceFeedback)
 * @param {object|null} [input.log]     latest .doctor-log document for this bug (snake_case fields)
 * @param {string} [input.pendingStatus] configured pending status name (default 待处理)
 * @returns {{action:'skip'|'rework'|'first-fix', rule:number, reason:string, feedback?:string|null, note?:string|null, ignoreExpired?:boolean}}
 */
export function decide({ feishuStatus, bug = {}, log = null, pendingStatus = '待处理' } = {}) {
  const status = String(feishuStatus ?? '').trim();
  const ignored = bug?.ignored === true;
  const ignoredAt = bug?.ignoredAtFeishuState ?? bug?.ignored_at_feishu_state ?? null;

  // Rule 1 — manual ignore, unless the Feishu status moved (D4 auto-unignore).
  if (ignored) {
    if (ignoredAt == null || String(ignoredAt) === status) {
      return {
        action: MATRIX_ACTIONS.SKIP,
        rule: 1,
        reason: '已忽略，且飞书状态未变化',
        manualIgnored: true,
      };
    }
    // ignore expired: fall through to rules 2-7 (the caller clears the flag).
  }
  const ignoreExpired = ignored && ignoredAt != null && String(ignoredAt) !== status;

  // Rule 2 — no longer pending.
  if (!status || status !== pendingStatus) {
    return {
      action: MATRIX_ACTIONS.SKIP,
      rule: 2,
      reason: `飞书状态为「${status || '未知'}」，不是「${pendingStatus}」`,
      ...(ignoreExpired ? { ignoreExpired: true } : {}),
    };
  }

  const acceptance = fieldOf(log, 'acceptance_status', 'acceptanceStatus') ?? null;
  const logStatus = log ? String(fieldOf(log, 'status', 'status') ?? '') : null;

  // Rule 3 — completed and awaiting acceptance; do not re-fix before a verdict.
  if (log && logStatus === 'completed' && acceptance == null) {
    return {
      action: MATRIX_ACTIONS.SKIP,
      rule: 3,
      reason: '最新一轮已修复，等待验收（未回填验收结果）',
      ...(ignoreExpired ? { ignoreExpired: true } : {}),
    };
  }

  // Rule 4 — accepted, but Feishu is still pending (transition failure fallback).
  if (log && acceptance === 'accepted') {
    return {
      action: MATRIX_ACTIONS.SKIP,
      rule: 4,
      reason: '验收已通过，飞书状态仍滞留在待处理；请关注状态流转',
      ...(ignoreExpired ? { ignoreExpired: true } : {}),
    };
  }

  // Rule 5 — rejected with feedback and/or feedback attachments => rework.
  if (log && acceptance === 'rejected') {
    const feedback = String(
      fieldOf(log, 'acceptance_feedback', 'acceptanceFeedback') ?? bug?.acceptanceFeedback ?? '',
    ).trim();
    const fromLog = storedAttachmentMetadata(fieldOf(log, 'acceptance_attachments', 'acceptanceAttachments'));
    const fromBug = storedAttachmentMetadata(bug?.acceptanceAttachments);
    const acceptanceAttachments = fromLog.length ? fromLog : fromBug;
    return {
      action: MATRIX_ACTIONS.REWORK,
      rule: 5,
      reason: '验收不通过 → 带验收反馈返工',
      feedback: feedback || null,
      acceptanceAttachments,
      ...(ignoreExpired ? { ignoreExpired: true } : {}),
    };
  }

  const supplement = String(bug?.supplementNote ?? fieldOf(log, 'supplement_note', 'supplementNote') ?? '').trim();
  const supplementFromLog = storedAttachmentMetadata(fieldOf(log, 'supplement_attachments', 'supplementAttachments'));
  const supplementFromBug = storedAttachmentMetadata(bug?.supplementAttachments);
  const supplementAttachments = supplementFromLog.length ? supplementFromLog : supplementFromBug;

  // Rule 6 — not completed, but the user added a supplement note and/or attachments => rework.
  if (log && logStatus === 'not_completed' && (supplement || supplementAttachments.length)) {
    return {
      action: MATRIX_ACTIONS.REWORK,
      rule: 6,
      reason: '上一轮未完成，且用户补充了说明 → 返工',
      note: supplement || null,
      supplementAttachments,
      ...(ignoreExpired ? { ignoreExpired: true } : {}),
    };
  }

  // Rule 7 — first fix, or not_completed without a supplement.
  return {
    action: MATRIX_ACTIONS.FIRST_FIX,
    rule: 7,
    reason: log ? '上一轮未完成且没有补充说明 → 首次/再次诊治' : '首次诊治',
    ...(ignoreExpired ? { ignoreExpired: true } : {}),
  };
}

/** True when an ignored bug should auto-unignore because its Feishu status changed (D4). */
export function shouldAutoUnignore(bug, feishuStatus) {
  if (!bug || bug.ignored !== true) return false;
  const at = bug.ignoredAtFeishuState;
  if (at == null) return false;
  return String(at) !== String(feishuStatus ?? '').trim();
}

/**
 * Order-independent summary used by logs / run notes: {rule: count}.
 */
export function countDecisionRules(decisions) {
  const counts = {};
  for (const d of decisions ?? []) {
    const key = String(d?.rule ?? 'unknown');
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export const SKIP_RULE_DESCRIPTIONS = Object.freeze({
  1: '已忽略，且飞书状态未变化',
  2: '飞书缺陷已不是「待处理」',
  3: '待验收 / 已通过 → 不重修',
  4: '验收已通过，飞书状态滞留待处理',
  5: '验收不通过 → 带反馈返工',
  6: '未完成且有补充说明 → 返工',
  7: '首次诊治',
});
