// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildFixPrompt, getSelfCheckChecklist } from '../../src/host/prompts.js';

const baseInput = {
  bug: { bugId: '7240582173', title: 'CLI 授权状态没有同步变更', url: 'https://example.test/issue/7240582173' },
  requirement: {
    workItemId: '7195097519',
    title: '需求',
    url: 'https://example.test/story/7195097519',
    developmentBranch: 'develop',
  },
  project: { path: 'D:/chapanda-project/panda-claw-web', defaultBranch: 'develop' },
  defect: null,
  worktree: 'D:/chapanda-project/.fbd-worktrees/panda-claw-web/wt-bug-7240582173',
  branch: 'fix/bug-7240582173',
};

/**
 * 精简前基线（HEAD 0f55aab，同一 fixture：首次修复带提交身份；返工带 feedback；自检清单原文）。
 * 这些是防反弹的预算上限，不是要求把提示词继续压到某个字数。
 */
const BASELINE_CHARS = { firstFix: 4886, rework: 2708, selfCheck: 818 };

const optimizedInput = {
  ...baseInput,
  commitName: '陈智辉',
  commitEmail: 'chenzhihui@chabaidao.com',
};

const firstFixPrompt = buildFixPrompt({ ...baseInput, mode: 'first-fix' });
const reworkPrompt = buildFixPrompt({ ...baseInput, mode: 'rework', feedback: '仍有问题' });

describe('fix-bug prompt: 已修复/无法复现时的硬约束', () => {
  const prompt = buildFixPrompt({ ...baseInput, mode: 'first-fix' });

  it('明确要求：不要改代码/补测试/建 Trellis/commit/归档，改用 not_completed + cannot_reproduce', () => {
    expect(prompt).toContain('先判定：当前代码是否已修复 / 能否复现');
    expect(prompt).toContain('当前代码已经包含修复');
    expect(prompt).toContain('不要**新增回归测试');
    expect(prompt).toContain('不要**创建 Trellis 任务');
    expect(prompt).toContain('不要** `git add` / `git commit`');
    expect(prompt).toContain('outcome: "not_completed"');
    expect(prompt).toContain('reason_code: "cannot_reproduce"');
    expect(prompt).toContain('只新增测试、只写文档或只做 Trellis 归档，不算修复');
    expect(prompt).toContain('不允许作为 `outcome: "completed"`');
  });

  it('渲染掉占位符，返工模板也带同类约束', () => {
    expect(prompt).not.toContain('{{bugId}}');
    expect(prompt).toContain('7240582173');
    const rework = buildFixPrompt({ ...baseInput, mode: 'rework', feedback: '仍有问题' });
    expect(rework).toContain('cannot_reproduce');
    expect(rework).toContain('不要**只补测试');
  });

  it('prompt 注入固定的云效提交者邮箱与需求 ID 提交格式，并明确禁止 BUG_DOCTOR', () => {
    const withIdentity = buildFixPrompt({
      ...baseInput,
      mode: 'first-fix',
      commitName: '陈智辉',
      commitEmail: 'chenzhihui@chabaidao.com',
    });
    expect(withIdentity).toContain('陈智辉 <chenzhihui@chabaidao.com>');
    expect(withIdentity).toContain('chenzhihui@chabaidao.com');
    expect(withIdentity).toContain('fix(<scope>): <描述>[7195097519]');
    expect(withIdentity).toContain('BUG_DOCTOR');
    expect(withIdentity).not.toContain('{{commitEmail}}');
    expect(withIdentity).not.toContain('{{commitIdentity}}');
  });

  it('关闭 requireRequirementId 后，首次修复与返工提示词都不再要求 [需求id] 后缀', () => {
    const off = buildFixPrompt({ ...baseInput, mode: 'first-fix', requireRequirementId: false });
    expect(off).toContain('fix(<scope>): <描述>');
    expect(off).toContain('不要给提交标题追加 [需求id] 后缀');
    expect(off).not.toContain('紧跟标题末尾、无空格');
    expect(off).not.toContain('[7195097519]`，例如');
    expect(off).not.toContain('{{');
    const reworkOff = buildFixPrompt({ ...baseInput, mode: 'rework', requireRequirementId: false });
    expect(reworkOff).toContain('标题：`fix(<scope>): <描述>`');
    expect(reworkOff).not.toContain('标题：`fix(<scope>): <描述>[7195097519]`');
    expect(reworkOff).not.toContain('{{');
  });
});

describe('首次修复提示词：流程与边界约束', () => {
  const prompt = firstFixPrompt;

  it('仅确认可复现且需改生产代码才进入 Trellis 流程；无 .trellis 时走简化流程', () => {
    expect(prompt).toContain('确认可复现且需改代码才进入');
    expect(prompt).toContain('有 `.trellis/` 时读 `AGENTS.md` 与 `.trellis/spec/**`');
    expect(prompt).toContain('trellis-start');
    expect(prompt).toContain('python ./.trellis/scripts/task.py create');
    expect(prompt).toContain('trellis-finish-work');
    expect(prompt).toContain('无则简化流程');
  });

  it('限定 worktree 边界、禁改主检出与 Runner 职责（不 push / 不建合 MR）', () => {
    expect(prompt).toContain('主检出');
    expect(prompt).toContain('（禁改）');
    expect(prompt).toContain('（仅在此读写）');
    expect(prompt).toContain('不切/建分支、不 push、不建/合 MR/PR（Runner 负责）');
    expect(prompt).toContain('只提交本 worktree 改动');
    expect(prompt).toContain('已有本轮合规提交则勿重复');
  });

  it('要求独立自检（只评不改）、通过后提交，并注入轮次上限与尾注', () => {
    expect(prompt).toContain('派独立子代理（只评不改）');
    expect(prompt).toContain('最多 3 轮');
    expect(prompt).toContain('通过前不提交');
    expect(prompt).toContain('正文末行');
    expect(prompt).toContain('Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>');
    expect(prompt).toContain('身份用上文');
    expect(prompt).toContain('--author');
    expect(prompt).toContain('-c user.email');
  });

  it('doctor_report 覆盖两种 outcome、五段式 fix_summary、self_check 与工具不可用回退', () => {
    for (const field of ['bug_id', 'outcome', 'fix_summary', 'self_check', 'evidence', 'reason_code', 'reason']) {
      expect(prompt).toContain(`"${field}"`);
    }
    expect(prompt).toContain('"outcome": "completed"');
    expect(prompt).toContain('"outcome": "not_completed"');
    expect(prompt).toContain('现象：…\\n根因：…\\n修法：…\\n影响面：…\\n自测：…');
    expect(prompt).toContain('"rounds": 1, "passed": true, "residual": []');
    expect(prompt).toContain('工具不可用时同结构 JSON 放最终回复');
    expect(prompt).toContain('cannot_reproduce` / `cannot_verify` / `self_check_exhausted`');
    expect(prompt).toContain('`permission_denied` / `out_of_scope` / `other`');
  });
});

describe('返工提示词：继续修复约束', () => {
  const rework = buildFixPrompt({ ...baseInput, mode: 'rework', feedback: '仍有问题' });

  it('要求先结合反馈与 git log/diff 理解上一轮，不回退正确部分，冲突以反馈为准', () => {
    expect(rework).toContain('沿用上一轮 worktree/分支，不新建');
    expect(rework).toContain('git log origin/develop..HEAD');
    expect(rework).toContain('git diff origin/develop...HEAD');
    expect(rework).toContain('不回退正确部分');
    expect(rework).toContain('以反馈为准');
    expect(rework).toContain('验收不通过反馈');
    expect(rework).toContain('仍有问题');
  });

  it('要求追加提交（勿 amend），并保留身份、尾注与需求 ID 规则', () => {
    const withIdentity = buildFixPrompt({
      ...baseInput,
      mode: 'rework',
      feedback: '仍有问题',
      commitName: '陈智辉',
      commitEmail: 'chenzhihui@chabaidao.com',
    });
    expect(withIdentity).toContain('**追加提交**（勿 amend）');
    expect(withIdentity).toContain('标题：`fix(<scope>): <描述>[7195097519]`');
    expect(withIdentity).toContain('Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>');
    expect(withIdentity).toContain('陈智辉 <chenzhihui@chabaidao.com>');
    expect(withIdentity).toContain('BUG_DOCTOR');
    expect(withIdentity).not.toContain('{{');
  });

  it('Trellis 与独立自检流程延续同一套约束', () => {
    expect(rework).toContain('有 `.trellis/` 则读 `AGENTS.md`/`.trellis/spec/**`');
    expect(rework).toContain('延续/新建任务 + PRD 并归档');
    expect(rework).toContain('派独立子代理按自检清单只评不改');
    expect(rework).toContain('最多 3 轮');
    expect(rework).toContain('通过前不提交');
    expect(rework).toContain('doctor_report');
    expect(rework).toContain('fix_summary');
    expect(rework).toContain('self_check');
    expect(rework).toContain('evidence');
    expect(rework).toContain('reason_code');
    expect(rework).toContain('工具不可用则同结构 JSON 放回复');
    expect(rework).toContain('`bug_id`=7240582173');
  });

  it('限定与首次修复一致的 worktree 边界与 Runner 职责', () => {
    expect(rework).toContain('主检出');
    expect(rework).toContain('（禁改）');
    expect(rework).toContain('（仅在此读写）');
    expect(rework).toContain('不切/建分支、不 push、不建/合 MR/PR（Runner 负责）');
  });
});

describe('自检清单：七项覆盖、只评不改与输出要求', () => {
  const checklist = getSelfCheckChecklist();

  it('保留七项检查项、技术栈限定与「结论 + 证据 + 建议」输出', () => {
    for (const item of [
      '无过度设计',
      '无新逻辑 bug',
      'React 19 最佳实践',
      'Vue 3 最佳实践',
      'PC/移动端布局',
      '文档规范同步',
      '测试与 Storybook',
    ]) {
      expect(checklist).toContain(item);
    }
    expect(checklist).toContain('（React 项目时）');
    expect(checklist).toContain('（Vue 项目时）');
    expect(checklist).toContain('不改任何文件');
    expect(checklist).toContain('输出：结论');
    expect(checklist).toContain('证据');
    expect(checklist).toContain('建议');
  });

  it('由首次修复与返工提示词共同注入，且任务要求独立子代理', () => {
    expect(firstFixPrompt).toContain(checklist);
    expect(reworkPrompt).toContain(checklist);
    expect(firstFixPrompt).toContain('派独立子代理（只评不改）按下方自检清单评审本次 diff');
    expect(reworkPrompt).toContain('派独立子代理按自检清单只评不改');
  });

  it('injects the resolved self-check prompt instead of the built-in checklist when provided', () => {
    const custom = '# 本次自检\n\n只核对表格分页和 1024 宽度。';
    const first = buildFixPrompt({ ...baseInput, selfCheckPrompt: custom });
    const rework = buildFixPrompt({ ...baseInput, mode: 'rework', feedback: '仍需调整', selfCheckPrompt: custom });
    expect(first).toContain(custom);
    expect(rework).toContain(custom);
    expect(first).not.toContain(checklist);
    expect(rework).not.toContain(checklist);
  });
});

describe('返工提示词：验收反馈附件清单', () => {
  it('feedbackAttachments 非空时渲染名称、类型、大小，并说明随本条消息发送', () => {
    const prompt = buildFixPrompt({
      ...baseInput,
      mode: 'rework',
      feedback: '按钮错位',
      feedbackAttachments: [
        { name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 2048 },
        { name: 'console.log', mediaType: 'text/plain', kind: 'file', size: 512 },
      ],
    });
    expect(prompt).toContain('## 验收反馈附件');
    expect(prompt).toContain('随本条消息一并发送');
    expect(prompt).toContain('`shot.png`（类型：image/png，大小：2.0 KB）');
    expect(prompt).toContain('`console.log`（类型：text/plain，大小：512 B）');
    expect(prompt).toContain('按钮错位');
    expect(prompt).not.toContain('{{');
  });

  it('为空时不渲染该区块；纯附件反馈仍给出准确标签而不是「无说明」', () => {
    const plain = buildFixPrompt({ ...baseInput, mode: 'rework', feedback: '仍有问题' });
    expect(plain).not.toContain('验收反馈附件');
    const attachmentsOnly = buildFixPrompt({
      ...baseInput,
      mode: 'rework',
      feedbackAttachments: [{ name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 10 }],
    });
    expect(attachmentsOnly).toContain('验收反馈附件 · 第');
    expect(attachmentsOnly).toContain('详见下方「验收反馈附件」');
    expect(attachmentsOnly).not.toContain('未提供说明');
    expect(attachmentsOnly).not.toContain('（无）');
    expect(attachmentsOnly).not.toContain('{{');
  });

  it('与缺陷附件同时存在时两个区块都保留，反馈附件在缺陷附件之后', () => {
    const prompt = buildFixPrompt({
      ...baseInput,
      mode: 'rework',
      feedback: '看截图',
      attachments: [{ url: 'https://example.test/defect-shot.png' }],
      feedbackAttachments: [{ name: 'feedback.png', mediaType: 'image/png', kind: 'image', size: 20 }],
    });
    expect(prompt).toContain('## 缺陷附件');
    expect(prompt).toContain('## 验收反馈附件');
    expect(prompt.indexOf('## 缺陷附件')).toBeLessThan(prompt.indexOf('## 验收反馈附件'));
  });
});

describe('提示词长度回归：克制重复，不反弹', () => {
  it('首次修复较精简前至少缩短 30%', () => {
    const prompt = buildFixPrompt({ ...optimizedInput, mode: 'first-fix' });
    expect(prompt.length, `首次修复渲染 ${prompt.length} 字符，基线 ${BASELINE_CHARS.firstFix}`).toBeLessThanOrEqual(
      Math.floor(BASELINE_CHARS.firstFix * 0.7),
    );
  });

  it('返工较精简前至少缩短 25%', () => {
    const rework = buildFixPrompt({ ...optimizedInput, mode: 'rework', feedback: '仍有问题' });
    expect(rework.length, `返工渲染 ${rework.length} 字符，基线 ${BASELINE_CHARS.rework}`).toBeLessThanOrEqual(
      Math.floor(BASELINE_CHARS.rework * 0.75),
    );
  });

  it('共用的七项自检清单本身也明显精简', () => {
    const checklist = getSelfCheckChecklist();
    expect(checklist.length, `自检清单 ${checklist.length} 字符，基线 ${BASELINE_CHARS.selfCheck}`).toBeLessThanOrEqual(
      Math.floor(BASELINE_CHARS.selfCheck * 0.75),
    );
  });
});
