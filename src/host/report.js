/**
 * `doctor_report` intake + DSH tool definitions (FR §5.9).
 *
 * The fix-session prompt asks the agent to call `doctor_report` before finishing. The tool
 * handler writes into a `ReportStore`; the DshFixSessionDriver reads the report for the bug
 * after the session goes idle. Git reality is always cross-checked by the runner.
 */
import { normalizeReasonCode, REASON_CODES } from './decide.js';

export class ReportStore {
  constructor() {
    this.byBug = new Map();
    this.bySession = new Map();
    this.history = [];
  }

  /**
   * Validate and record one report. Throws Error with a user-readable message on bad input.
   */
  submit(args) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('doctor_report 参数必须是对象');
    const bugId = String(args.bug_id ?? args.bugId ?? '').trim();
    if (!bugId) throw new Error('doctor_report 需要 bug_id');
    const outcomeRaw = String(args.outcome ?? '').trim();
    if (outcomeRaw !== 'completed' && outcomeRaw !== 'not_completed') {
      throw new Error('doctor_report.outcome 只能是 completed 或 not_completed');
    }
    const selfCheckRaw = args.self_check ?? args.selfCheck ?? null;
    let selfCheck = null;
    if (selfCheckRaw && typeof selfCheckRaw === 'object') {
      selfCheck = {
        rounds: Number.isFinite(Number(selfCheckRaw.rounds)) ? Number(selfCheckRaw.rounds) : 0,
        passed: selfCheckRaw.passed === true,
        residual: Array.isArray(selfCheckRaw.residual) ? selfCheckRaw.residual.map((v) => String(v)) : [],
      };
    }
    const report = {
      bugId,
      outcome: outcomeRaw,
      fixSummary: String(args.fix_summary ?? args.fixSummary ?? '').trim(),
      selfCheck,
      reasonCode: outcomeRaw === 'not_completed' ? normalizeReasonCode(args.reason_code ?? args.reasonCode) : null,
      reason: args.reason === undefined || args.reason === null ? null : String(args.reason).slice(0, 4000),
      evidence: args.evidence ?? null,
      sessionId: args.session_id ?? args.sessionId ?? null,
      receivedAt: new Date().toISOString(),
      raw: args,
    };
    this.byBug.set(bugId, report);
    if (report.sessionId) this.bySession.set(String(report.sessionId), report);
    this.history.push(report);
    if (this.history.length > 200) this.history.splice(0, this.history.length - 200);
    return report;
  }

  get(bugId) {
    return this.byBug.get(String(bugId)) ?? null;
  }

  clear(bugId) {
    this.byBug.delete(String(bugId));
  }

  clearAll() {
    this.byBug.clear();
    this.bySession.clear();
  }
}

/**
 * Build the `doctor_report` ToolDefinition compatible with DSH's ctx.tools.register.
 * Shape verified via cordis_inspect Service `tools`: {name, description, parameters,
 * output:{schema, render}, execute(args, exec)}.
 */
export function buildDoctorReportTool({ reportStore } = {}) {
  const store = reportStore ?? new ReportStore();
  return {
    name: 'doctor_report',
    description:
      'Bug 医生修复会话专用：回传本次缺陷修复的结构化结论（outcome、fix_summary、self_check、evidence）。完成后必须调用。仅当确实修改了生产代码并通过自检时才传 outcome=completed；若当前代码已修复 / 无法复现，必须传 outcome=not_completed、reason_code=cannot_reproduce，且不要新增测试、不要写 Trellis 任务、不要 commit、不要归档。只新增测试/文档/Trellis 归档不算修复。',
    parameters: {
      type: 'object',
      properties: {
        bug_id: { type: 'string', description: '缺陷 ID（本次修复的 bug_id）。' },
        outcome: {
          type: 'string',
          enum: ['completed', 'not_completed'],
          description:
            '是否完成了生产代码修复：只有修改了生产代码并通过自检才是 completed；当前代码已修复或无法复现时用 not_completed（不可只加测试/文档充当 completed）。',
        },
        fix_summary: {
          type: 'string',
          description: '人话版修复摘要：现象 → 根因 → 修法 → 影响面 → 自测。会用于 MR/PR 描述。',
        },
        self_check: {
          type: 'object',
          properties: {
            rounds: { type: 'number' },
            passed: { type: 'boolean' },
            residual: { type: 'array', items: { type: 'string' } },
          },
          description: '自检结果：轮次、是否通过、残留问题。',
        },
        reason_code: {
          type: 'string',
          enum: REASON_CODES,
          description: 'outcome=not_completed 时的原因码；当前代码已修复 / 无法复现用 cannot_reproduce。',
        },
        reason: { type: 'string', description: 'outcome=not_completed 时的原因原文（写明已修复/无法复现的证据）。' },
        evidence: { type: 'object', description: '复现 / 测试 / 浏览器验证等证据。' },
        session_id: { type: 'string', description: '可选：当前会话 ID。' },
      },
      required: ['bug_id', 'outcome'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          bug_id: { type: 'string' },
          outcome: { type: 'string' },
          recorded_at: { type: 'string' },
        },
      },
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }];
      },
    },
    isConcurrencySafe() {
      return true;
    },
    async execute(args) {
      const report = store.submit(args);
      return { ok: true, bug_id: report.bugId, outcome: report.outcome, recorded_at: report.receivedAt };
    },
  };
}

/**
 * `doctor_status` — read-only status lookup for any agent session.
 * @param {{service: object}} input
 */
export function buildDoctorStatusTool({ service } = {}) {
  return {
    name: 'doctor_status',
    description: '查询 Bug 医生的 run / bug 状态（最近运行、正在修复、待验收数量）。可传 bug_id 查看单个缺陷。',
    parameters: {
      type: 'object',
      properties: {
        bug_id: { type: 'string', description: '可选：只看这个缺陷。' },
        run_key: { type: 'string', description: '可选：只看这一轮 run。' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }];
      },
    },
    isConcurrencySafe() {
      return true;
    },
    async execute(args = {}) {
      if (!service || typeof service.doctorStatus !== 'function')
        return { ok: false, error: 'BugDoctorService 不可用' };
      return service.doctorStatus(args ?? {});
    },
  };
}
