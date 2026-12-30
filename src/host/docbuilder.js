/**
 * Convert a BugRecord into the persisted `.doctor-log` schema (snake_case, schemaVersion 1).
 */
import { storedAttachmentMetadata } from './feedback-attachments.js';

export function buildLogDoc({ bug, requirement, project, run = null, now = new Date(), statusOverride = null } = {}) {
  const iso = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  const computedStatus =
    bug?.status === 'not_completed' || bug?.status === 'interrupted' ? 'not_completed' : 'completed';
  const status = statusOverride === 'completed' || statusOverride === 'not_completed' ? statusOverride : computedStatus;
  const feishu = bug?.feishuState ?? null;
  return {
    schemaVersion: 1,
    bug_id: String(bug?.bugId ?? ''),
    title: bug?.title ?? '',
    defect_url: bug?.url ?? '',
    requirement_id: String(requirement?.workItemId ?? ''),
    requirement_url: requirement?.url ?? '',
    project: project?.path ?? '',
    development_branch: bug?.developmentBranch || requirement?.developmentBranch || project?.defaultBranch || 'main',
    worktree: bug?.worktree ?? null,
    branch: bug?.branch ?? null,
    acceptance_branch: bug?.acceptanceBranch ?? null,
    commit: bug?.commit ?? null,
    commit_hash: bug?.commitHash ?? null,
    mr: bug?.mr
      ? {
          platform: bug.mr.platform,
          id: bug.mr.id,
          number: bug.mr.number ?? null,
          url: bug.mr.url ?? '',
          label: bug.mr.label ?? '',
          merged: Boolean(bug.mr.merged),
        }
      : null,
    self_check: bug?.selfCheck ?? null,
    session_id: bug?.sessionId ?? null,
    acceptance_status: bug?.acceptanceStatus ?? null,
    acceptance_feedback: bug?.acceptanceFeedback ?? null,
    acceptance_attachments: storedAttachmentMetadata(bug?.acceptanceAttachments),
    accepted_at: bug?.acceptedAt ?? null,
    rejected_at: bug?.rejectedAt ?? null,
    rework_count: bug?.reworkCount ?? 0,
    ignored: Boolean(bug?.ignored),
    ignored_at_feishu_state: bug?.ignoredAtFeishuState ?? null,
    feishu_state: feishu
      ? {
          from: feishu.from ?? null,
          to: feishu.to ?? null,
          transitioned_at: feishu.transitionedAt ?? null,
          failed: Boolean(feishu.failed),
          message: feishu.message ?? null,
          attempts: feishu.attempts ?? 0,
        }
      : null,
    fix_summary: bug?.fixSummary ?? null,
    status,
    reason_code: bug?.reasonCode ?? null,
    reason: bug?.reason ?? null,
    evidence: bug?.evidence ?? null,
    supplement_note: bug?.supplementNote ?? null,
    supplement_attachments: storedAttachmentMetadata(bug?.supplementAttachments),
    phases: bug?.phases ?? [],
    run_key: run?.runKey ?? bug?.runKey ?? null,
    trigger: run?.trigger ?? null,
    date: run?.date ?? null,
    started_at: bug?.startedAt ?? null,
    finished_at: iso,
    updated_at: iso,
    ...(bug?.mergeSkipped === true ? { merge_skipped: true } : {}),
  };
}

/** Join note fragments without duplicating exact repeats. */
export function joinNotes(existing, addition) {
  const parts = [existing, addition]
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    if (seen.has(part)) continue;
    seen.add(part);
    out.push(part);
  }
  return out.join('；');
}
