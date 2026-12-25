/**
 * Stage 5 — merge completed bug branches into the local acceptance branch (FR-651/652, D7 rev).
 *
 * The acceptance branch is `fix/<date>_id_<requirementWorkItemId>` and is NEVER pushed and has
 * no umbrella MR. A merge conflict is aborted and recorded in `mergeSkipped`; the run continues.
 */
export async function mergeAcceptance({
  git,
  project,
  requirement,
  date,
  bugs = [],
  runKey = null,
  requireRequirementId = true,
}) {
  const completed = bugs.filter((b) => b.status === 'completed' && b.branch);
  const candidates = completed.filter((b) => !b.mergeSkipped);
  if (!completed.length) {
    return { acceptanceBranch: null, mergeSkipped: [], warnings: [], merged: [], acceptanceWorktree: null };
  }
  if (!candidates.length) {
    // e.g. unsupported platform: the pipeline stops at stage 3 (no review, no acceptance merge).
    return {
      acceptanceBranch: null,
      mergeSkipped: completed.map((b) => b.bugId),
      warnings: [],
      merged: [],
      acceptanceWorktree: null,
    };
  }
  let acceptance;
  try {
    acceptance = await git.ensureAcceptanceWorktree({ project, requirement, date, runKey });
  } catch (error) {
    return {
      acceptanceBranch: null,
      mergeSkipped: completed.map((b) => b.bugId),
      warnings: [`本地验收分支创建失败：${error instanceof Error ? error.message : String(error)}`],
      merged: [],
      acceptanceWorktree: null,
    };
  }
  const merged = [];
  const mergeSkipped = [];
  const warnings = [];
  for (const bug of completed) {
    if (bug.mergeSkipped) {
      mergeSkipped.push(bug.bugId);
      continue;
    }
    try {
      const result = await git.mergeIntoAcceptance({
        project,
        acceptance,
        bugBranch: bug.branch,
        bugId: bug.bugId,
        requirementId: requireRequirementId ? requirement.workItemId : undefined,
      });
      if (result.merged) {
        merged.push(bug.bugId);
      } else {
        mergeSkipped.push(bug.bugId);
        warnings.push(`#${bug.bugId} 合入验收分支冲突，已 abort 并跳过${result.message ? `：${result.message}` : ''}`);
      }
    } catch (error) {
      mergeSkipped.push(bug.bugId);
      warnings.push(`#${bug.bugId} 合入验收分支失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return {
    acceptanceBranch: acceptance.branch,
    mergeSkipped,
    warnings,
    merged,
    acceptanceWorktree: acceptance.worktree,
  };
}
