/**
 * Stage 3 — commit message validation and amend fallback (FR-632/633).
 *
 * Required subject (default): `fix(<scope>): <描述>[<requirementId>]` (requirement id >= 6 digits).
 * When the `requireRequirementId` setting is off, `fix(<scope>): <描述>` is enough.
 * Required trailer somewhere in the body: `Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`
 *
 * The runner only ever calls `git commit --amend` inside the bug worktree; the original message
 * is preserved, and (unless the setting is off) the requirement id / trailer are appended when missing.
 */
export const CO_AUTHOR_TRAILER = 'Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>';
export const COMMIT_SUBJECT_RE = /^fix\([^)]+\): .+\[\d{6,}\]$/;
export const COMMIT_SUBJECT_BASE_RE = /^fix\([^)]+\): .+$/;
export const CO_AUTHOR_RE = /Co-Authored-By:\s*Claude Opus 4\.7\s*<noreply@anthropic\.com>/;

/**
 * @param {{subject?:string, body?:string, requirementId?:string, requireRequirementId?:boolean}} input
 * @returns {{ok:boolean, subjectOk:boolean, trailerOk:boolean, requirementIdOk:boolean, problems:string[]}}
 */
export function validateCommitMessage({ subject, body, requirementId, requireRequirementId = true } = {}) {
  const s = String(subject ?? '').trim();
  const b = String(body ?? '');
  const subjectOk = requireRequirementId ? COMMIT_SUBJECT_RE.test(s) : COMMIT_SUBJECT_BASE_RE.test(s);
  const trailerOk = CO_AUTHOR_RE.test(b);
  const reqOk =
    !requireRequirementId || requirementId === undefined || requirementId === null || requirementId === ''
      ? true
      : s.endsWith(`[${requirementId}]`);
  const problems = [];
  if (!subjectOk)
    problems.push(
      requireRequirementId
        ? '提交标题不符合 fix(<scope>): <描述>[<需求id>] 格式'
        : '提交标题不符合 fix(<scope>): <描述> 格式',
    );
  else if (!reqOk) problems.push(`提交标题末尾不是需求 ID [${requirementId}]`);
  if (!trailerOk) problems.push('提交信息缺少 Co-Authored-By 尾注');
  return { ok: subjectOk && trailerOk && reqOk, subjectOk, trailerOk, requirementIdOk: reqOk, problems };
}

/**
 * Build a compliant subject/body from a non-compliant one (used for `--amend` fallback).
 * Original wording is kept; only the prefix / trailing requirement id / trailer are adjusted.
 */
export function normalizeCommitMessage({ subject, body, requirementId, bugId, requireRequirementId = true } = {}) {
  let nextSubject = String(subject ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!nextSubject) nextSubject = `fix(bug): 修复缺陷 #${bugId ?? ''}`.trim();
  // Replace any trailing [digits] with the authoritative requirement id (or append it).
  let base = nextSubject;
  const trailing = /\[\d{6,}\]\s*$/.exec(base);
  if (trailing) base = base.slice(0, trailing.index).trim();
  if (!/^fix\([^)]+\):\s*.+/.test(base)) {
    base = `fix(bug): ${base}`;
  }
  base = base.replace(/^fix\(([^)]+)\):\s*/, 'fix($1): ');
  if (requireRequirementId && requirementId !== undefined && requirementId !== null && String(requirementId).trim()) {
    nextSubject = `${base}[${String(requirementId).trim()}]`;
  } else {
    nextSubject = `${base}${trailing ? trailing[0] : ''}`;
  }
  let nextBody = String(body ?? '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!CO_AUTHOR_RE.test(nextBody)) {
    nextBody = nextBody ? `${nextBody}\n\n${CO_AUTHOR_TRAILER}` : CO_AUTHOR_TRAILER;
  } else if (!nextBody.endsWith(CO_AUTHOR_TRAILER)) {
    // Ensure the trailer is the final line (keep any earlier occurrence harmless).
    nextBody = `${nextBody}\n\n${CO_AUTHOR_TRAILER}`;
  }
  return { subject: nextSubject, body: nextBody };
}

/** Convenience: validate after normalise (used by the runner after amend). */
export function isCompliantCommit(info, requirementId, requireRequirementId = true) {
  return validateCommitMessage({
    subject: info?.subject,
    body: info?.body,
    requirementId,
    requireRequirementId,
  });
}

/**
 * 云效 branch rules that apply to *every* commit being pushed, not just HEAD:
 *  - author and committer email must be the project's fixed company mailbox (never BUG_DOCTOR
 *    or the machine-global personal address);
 *  - the subject must end with the requirement id, e.g.
 *    `fix(settings): 记录飞书 CLI 授权刷新回归验证会话[7195097519]`.
 *
 * @param {Array<{hash?:string,subject?:string,authorEmail?:string,committerEmail?:string}>} commits
 * @param {{requirementId?:string|number,email?:string}} rules
 * @returns {{ok:boolean, problems:string[]}}
 */
export function validateCommitSeries(commits, { requirementId, email, requireRequirementId = true } = {}) {
  const list = Array.isArray(commits) ? commits : [];
  const expectedEmail = String(email ?? '')
    .trim()
    .toLowerCase();
  const requirementSuffix =
    requirementId === undefined || requirementId === null || requirementId === ''
      ? ''
      : `[${String(requirementId).trim()}]`;
  const problems = [];
  for (const commit of list) {
    const hash = String(commit?.hash ?? '').slice(0, 8) || '(unknown)';
    if (expectedEmail) {
      if (
        String(commit?.authorEmail ?? '')
          .trim()
          .toLowerCase() !== expectedEmail
      ) {
        problems.push(`提交 ${hash} 的作者邮箱不是项目配置的 ${email}（实际：${commit?.authorEmail || '空'}）`);
      }
      if (
        String(commit?.committerEmail ?? '')
          .trim()
          .toLowerCase() !== expectedEmail
      ) {
        problems.push(`提交 ${hash} 的提交者邮箱不是项目配置的 ${email}（实际：${commit?.committerEmail || '空'}）`);
      }
    }
    if (
      requireRequirementId &&
      requirementSuffix &&
      !String(commit?.subject ?? '')
        .trim()
        .endsWith(requirementSuffix)
    ) {
      problems.push(
        `提交 ${hash} 的标题缺少需求 ID 后缀 ${requirementSuffix}：${String(commit?.subject ?? '').slice(0, 80)}`,
      );
    }
  }
  return { ok: problems.length === 0, problems };
}
