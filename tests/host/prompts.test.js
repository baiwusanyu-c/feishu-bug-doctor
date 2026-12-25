// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildFixPrompt } from '../../src/host/prompts.js';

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
