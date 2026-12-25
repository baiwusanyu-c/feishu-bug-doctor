import { describe, expect, it } from 'vitest';
import { validateCommitSeries } from '../../src/host/phases/commit.js';

const email = 'chenzhihui@chabaidao.com';
const validCommit = {
  hash: '08f7f95e1234567890',
  subject: 'fix(settings): 记录飞书 CLI 授权刷新回归验证会话[7195097519]',
  authorEmail: email,
  committerEmail: email,
};

describe('validateCommitSeries — 云效提交者邮箱与需求 ID', () => {
  it('accepts the real 云效 commit subject with the fixed company mailbox', () => {
    const result = validateCommitSeries([validCommit], { requirementId: '7195097519', email });
    expect(result).toEqual({ ok: true, problems: [] });
  });

  it('rejects BUG_DOCTOR / global personal email as author or committer', () => {
    const badAuthor = validateCommitSeries(
      [{ ...validCommit, authorEmail: 'BUG_DOCTOR', committerEmail: 'czh740132583@gmail.com' }],
      { requirementId: '7195097519', email },
    );
    expect(badAuthor.ok).toBe(false);
    expect(badAuthor.problems.join('\n')).toContain('作者邮箱不是项目配置的');
    expect(badAuthor.problems.join('\n')).toContain('提交者邮箱不是项目配置的');
    expect(badAuthor.problems.join('\n')).toContain('BUG_DOCTOR');
  });

  it('compares the email case-insensitively', () => {
    const result = validateCommitSeries([{ ...validCommit, authorEmail: email.toUpperCase() }], {
      requirementId: '7195097519',
      email,
    });
    expect(result.ok).toBe(true);
  });

  it('requires every commit subject to end with [requirementId] (including non-HEAD commits)', () => {
    const result = validateCommitSeries(
      [
        { ...validCommit, hash: 'aaaa1111', subject: 'fix(settings): 补充回归测试[7195097519]' },
        { ...validCommit, hash: 'bbbb2222', subject: 'fix(settings): 归档任务（漏了需求 ID）' },
        { ...validCommit, hash: 'cccc3333', subject: 'fix(settings): 用错需求 ID[7227882784]' },
      ],
      { requirementId: '7195097519', email },
    );
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(2);
    expect(result.problems.join('\n')).toContain('bbbb2222');
    expect(result.problems.join('\n')).toContain('cccc3333');
    expect(result.problems.join('\n')).toContain('[7195097519]');
  });

  it('skips the requirement-id suffix check when the setting is off (email checks stay on)', () => {
    const plain = [{ ...validCommit, subject: 'fix(settings): 归档任务' }];
    expect(validateCommitSeries(plain, { requirementId: '7195097519', email, requireRequirementId: false }).ok).toBe(
      true,
    );
    const badEmail = validateCommitSeries(
      [{ ...validCommit, subject: 'fix(settings): 归档任务', authorEmail: 'BUG_DOCTOR' }],
      { requirementId: '7195097519', email, requireRequirementId: false },
    );
    expect(badEmail.ok).toBe(false);
    expect(badEmail.problems.join('\n')).toContain('作者邮箱不是项目配置的');
  });

  it('returns ok for an empty list (no commits to push yet — other gates handle that)', () => {
    expect(validateCommitSeries([], { requirementId: '7195097519', email }).ok).toBe(true);
  });
});
