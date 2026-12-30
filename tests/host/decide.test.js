// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  decide,
  shouldAutoUnignore,
  normalizeReasonCode,
  labelForReasonCode,
  countDecisionRules,
  REASON_CODES,
  SKIP_RULE_DESCRIPTIONS,
} from '../../src/host/decide.js';
import { planRunFromEntries } from '../../src/host/phases/pull.js';

const PENDING = '待处理';
const completed = (extra = {}) => ({
  status: 'completed',
  acceptance_status: null,
  acceptance_feedback: null,
  ...extra,
});

describe('decide — 自动跳过矩阵 7 条规则', () => {
  it('规则 1：用户已忽略且飞书状态未变化 → 跳过', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: { ignored: true, ignoredAtFeishuState: PENDING },
      log: completed(),
    });
    expect(result.action).toBe('skip');
    expect(result.rule).toBe(1);
    expect(result.manualIgnored).toBe(true);
    expect(result.reason).toContain('已忽略');
  });

  it('规则 1 失效：忽略后飞书状态变化 → 不再按规则 1 跳过（D4 自动解除）', () => {
    const expiredToFix = decide({
      feishuStatus: PENDING,
      bug: { ignored: true, ignoredAtFeishuState: '处理中' },
      log: null,
    });
    expect(expiredToFix.action).toBe('first-fix');
    expect(expiredToFix.rule).toBe(7);
    expect(expiredToFix.ignoreExpired).toBe(true);
    expect(shouldAutoUnignore({ ignored: true, ignoredAtFeishuState: '处理中' }, PENDING)).toBe(true);
    expect(shouldAutoUnignore({ ignored: true, ignoredAtFeishuState: PENDING }, PENDING)).toBe(false);

    const expiredToSkip = decide({
      feishuStatus: '待验证',
      bug: { ignored: true, ignoredAtFeishuState: '待处理' },
      log: completed(),
    });
    expect(expiredToSkip.action).toBe('skip');
    expect(expiredToSkip.rule).toBe(2);
    expect(expiredToSkip.ignoreExpired).toBe(true);
  });

  it('规则 2：飞书状态已不是待处理 → 跳过', () => {
    const result = decide({ feishuStatus: '处理中', bug: {}, log: null });
    expect(result.action).toBe('skip');
    expect(result.rule).toBe(2);
    expect(result.reason).toContain('处理中');
  });

  it('规则 3：最新一轮 completed 且验收尚未回填 → 跳过（不重修）', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: {},
      log: completed({ acceptance_status: null }),
    });
    expect(result.action).toBe('skip');
    expect(result.rule).toBe(3);
  });

  it('规则 4：验收已通过但飞书仍待处理 → 跳过（流转失败兜底）', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: {},
      log: completed({ acceptance_status: 'accepted' }),
    });
    expect(result.action).toBe('skip');
    expect(result.rule).toBe(4);
  });

  it('规则 5：验收不通过且有反馈 → 带反馈返工', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: {},
      log: completed({ acceptance_status: 'rejected', acceptance_feedback: '按钮还是错位' }),
    });
    expect(result.action).toBe('rework');
    expect(result.rule).toBe(5);
    expect(result.feedback).toBe('按钮还是错位');
  });

  it('规则 5 在日志 stored snake_case 与 bug.acceptanceFeedback 间都能拿到反馈', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: { acceptanceFeedback: '反馈来自 bug' },
      log: { status: 'completed', acceptance_status: 'rejected', acceptance_feedback: null },
    });
    expect(result.action).toBe('rework');
    expect(result.rule).toBe(5);
    expect(result.feedback).toBe('反馈来自 bug');
  });

  it('规则 6：最新一轮 not_completed 且有补充说明 → 带说明返工', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: { supplementNote: '把 DOM 结构一起贴上了' },
      log: { status: 'not_completed', acceptance_status: null, supplement_note: null },
    });
    expect(result.action).toBe('rework');
    expect(result.rule).toBe(6);
    expect(result.note).toBe('把 DOM 结构一起贴上了');
  });

  it('规则 6 可使用日志里的 supplement_note', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: {},
      log: { status: 'not_completed', supplement_note: '日志补充' },
    });
    expect(result.action).toBe('rework');
    expect(result.rule).toBe(6);
    expect(result.note).toBe('日志补充');
  });

  it('规则 5：只有验收反馈附件也能返工，并带出裁剪后的元数据', () => {
    const attachment = {
      id: 'att-1',
      name: 'shot.png',
      mediaType: 'image/png',
      kind: 'image',
      size: 12,
      // Snapshot metadata must never leak storage details into the decision.
      path: 'D:/secret/data/feedback/9001/att-1__shot.png',
      dataBase64: 'c2VjcmV0',
    };
    const result = decide({
      feishuStatus: PENDING,
      bug: {},
      log: completed({
        acceptance_status: 'rejected',
        acceptance_feedback: null,
        acceptance_attachments: [attachment],
      }),
    });
    expect(result.action).toBe('rework');
    expect(result.rule).toBe(5);
    expect(result.feedback).toBeNull();
    expect(result.acceptanceAttachments).toEqual([
      { id: 'att-1', name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 12 },
    ]);
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain('dataBase64');
  });

  it('规则 5：日志未带附件时回退 bug.acceptanceAttachments', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: {
        acceptanceAttachments: [{ id: 'a2', name: 'console.log', mediaType: 'text/plain', kind: 'file', size: 8 }],
      },
      log: { status: 'completed', acceptance_status: 'rejected', acceptance_feedback: null },
    });
    expect(result.rule).toBe(5);
    expect(result.action).toBe('rework');
    expect(result.acceptanceAttachments).toEqual([
      { id: 'a2', name: 'console.log', mediaType: 'text/plain', kind: 'file', size: 8 },
    ]);
  });

  it('规则 6：只有补充附件（无补充文字）也能返工，并带出 supplementAttachments', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: {
        supplementAttachments: [{ id: 'a3', name: 'trace.zip', mediaType: 'application/zip', kind: 'file', size: 20 }],
      },
      log: { status: 'not_completed', acceptance_status: null, supplement_note: null },
    });
    expect(result.action).toBe('rework');
    expect(result.rule).toBe(6);
    expect(result.note).toBeNull();
    expect(result.supplementAttachments).toEqual([
      { id: 'a3', name: 'trace.zip', mediaType: 'application/zip', kind: 'file', size: 20 },
    ]);
  });

  it('规则 6：日志里的 supplement_attachments 同样能触发返工', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: {},
      log: {
        status: 'not_completed',
        acceptance_status: null,
        supplement_note: null,
        supplement_attachments: [{ id: 'a4', name: 'log.txt', mediaType: 'text/plain', kind: 'file', size: 3 }],
      },
    });
    expect(result.rule).toBe(6);
    expect(result.supplementAttachments).toEqual([
      { id: 'a4', name: 'log.txt', mediaType: 'text/plain', kind: 'file', size: 3 },
    ]);
  });

  it('planRunFromEntries 把规则 5/6 的附件元数据带进返工计划', () => {
    const acceptanceAttachment = { id: 'a1', name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 5 };
    const supplementAttachment = { id: 'a2', name: 'log.txt', mediaType: 'text/plain', kind: 'file', size: 6 };
    const plan = planRunFromEntries([
      {
        bugKey: 'p:1',
        decision: {
          action: 'rework',
          rule: 5,
          feedback: null,
          acceptanceAttachments: [acceptanceAttachment],
        },
      },
      {
        bugKey: 'p:2',
        decision: { action: 'rework', rule: 6, note: null, supplementAttachments: [supplementAttachment] },
      },
      { bugKey: 'p:3', decision: { action: 'first-fix', rule: 7 } },
    ]);
    expect(plan.map((item) => item.attachments)).toEqual([[acceptanceAttachment], [supplementAttachment], []]);
    expect(plan.map((item) => item.mode)).toEqual(['rework', 'rework', 'first-fix']);
  });

  it('规则 7：无日志（首次）→ 首次诊治', () => {
    const result = decide({ feishuStatus: PENDING, bug: {}, log: null });
    expect(result.action).toBe('first-fix');
    expect(result.rule).toBe(7);
  });

  it('规则 7：not_completed 且无补充说明 → 仍然首次/再次诊治', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: {},
      log: { status: 'not_completed', acceptance_status: null, supplement_note: null },
    });
    expect(result.action).toBe('first-fix');
    expect(result.rule).toBe(7);
  });

  it('按顺序先命中先决定：rejected 优先于 completed 待验收判断', () => {
    const result = decide({
      feishuStatus: PENDING,
      bug: { ignored: false },
      log: completed({ acceptance_status: 'rejected', acceptance_feedback: 'x' }),
    });
    expect(result.rule).toBe(5);
    expect(result.action).toBe('rework');
  });

  it('自定义 pending 状态名时规则 2 使用该名称', () => {
    expect(decide({ feishuStatus: '待处理', bug: {}, log: null, pendingStatus: '待修复' }).rule).toBe(2);
    expect(decide({ feishuStatus: '待修复', bug: {}, log: null, pendingStatus: '待修复' }).rule).toBe(7);
  });
});

describe('reason codes', () => {
  it('枚举完整且未知值归为 other', () => {
    expect(REASON_CODES).toContain('trellis_missing');
    expect(REASON_CODES).toContain('mr_push_failed');
    expect(normalizeReasonCode('cannot_reproduce')).toBe('cannot_reproduce');
    expect(normalizeReasonCode('nonsense')).toBe('other');
    expect(normalizeReasonCode(undefined)).toBe('other');
    expect(labelForReasonCode('self_check_exhausted')).toContain('自检');
    expect(labelForReasonCode('what')).toBe(labelForReasonCode('other'));
  });

  it('countDecisionRules 统计规则命中次数', () => {
    const counts = countDecisionRules([{ rule: 1 }, { rule: 1 }, { rule: 7 }]);
    expect(counts).toEqual({ 1: 2, 7: 1 });
    expect(SKIP_RULE_DESCRIPTIONS[3]).toContain('待验收');
  });
});
