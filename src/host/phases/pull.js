/**
 * Stage 1 helpers — turn Feishu defects + existing logs into a bug pool / run plan using the
 * pure `decide` matrix. No I/O here; the service/runner supplies data.
 */
import { decide, shouldAutoUnignore } from '../decide.js';
import { makePhase } from '../util/phase.js';

export function bugKeyOf(projectId, bugId) {
  return `${projectId}:${bugId}`;
}

export function toBugMap(bugs) {
  if (bugs instanceof Map) return bugs;
  const map = new Map();
  for (const bug of bugs ?? []) if (bug?.bugKey) map.set(bug.bugKey, bug);
  return map;
}

export function toLogMap(logs) {
  if (logs instanceof Map) {
    const map = new Map();
    for (const [bugId, value] of logs) map.set(String(bugId), value?.doc ?? value ?? null);
    return map;
  }
  const map = new Map();
  for (const [bugId, value] of Object.entries(logs ?? {})) map.set(String(bugId), value?.doc ?? value ?? null);
  return map;
}

/** Build a fresh BugRecord for a discovered defect (pending pool shape). */
export function bugFromDefect(defect, { project, requirement, now = new Date(), timeZone = 'Asia/Shanghai' } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const iso = at.toISOString();
  return {
    bugKey: bugKeyOf(project.id, defect.bugId),
    bugId: String(defect.bugId),
    projectId: project.id,
    requirementId: requirement.id,
    requirementTitle: requirement.title,
    title: defect.title || `缺陷 ${defect.bugId}`,
    url: defect.url || '',
    priority: defect.priority ?? null,
    status: 'discovered',
    acceptanceStatus: null,
    acceptanceFeedback: null,
    acceptanceAttachments: [],
    acceptedAt: null,
    rejectedAt: null,
    reworkCount: 0,
    ignored: false,
    ignoredAtFeishuState: null,
    reasonCode: null,
    reason: null,
    supplementNote: null,
    supplementAttachments: [],
    worktree: null,
    branch: null,
    branchMergedIntoAcceptance: false,
    developmentBranch: requirement.developmentBranch,
    acceptanceBranch: null,
    commit: null,
    commitHash: null,
    mr: null,
    selfCheck: null,
    sessionId: null,
    fixSummary: null,
    phases: [
      makePhase({
        id: `${defect.bugId}-discovered-${at.getTime().toString(36)}`,
        at,
        timeZone,
        title: '进入待修复池',
        detail: '刷新待处理缺陷时发现，尚未开始修复',
        tone: 'neutral',
      }),
    ],
    runKey: null,
    createdAt: iso,
    updatedAt: iso,
  };
}

/**
 * Evaluate every defect through the 7-rule matrix against the latest log and existing bug.
 * @param {object} input
 * @param {Array} input.defects
 * @param {Array|Map} [input.existingBugs]
 * @param {Array|Map|object} [input.logsByBug]  logs keyed by bugId (entry or doc)
 * @param {string} [input.pendingStatus]
 * @param {string} [input.projectId]
 * @param {string} [input.requirementId]
 */
export function evaluateDefects({
  defects = [],
  existingBugs = [],
  logsByBug = new Map(),
  pendingStatus = '待处理',
  projectId,
} = {}) {
  const bugMap = toBugMap(existingBugs);
  const logMap = toLogMap(logsByBug);
  const entries = [];
  for (const defect of defects) {
    if (!defect?.bugId) continue;
    const bugKey = bugKeyOf(projectId, defect.bugId);
    const existing = bugMap.get(bugKey) ?? bugMap.get(String(defect.bugId)) ?? null;
    const logRecord = logMap.get(String(defect.bugId)) ?? null;
    const log = logRecord?.doc ?? logRecord ?? null;
    const status = String(defect.status ?? pendingStatus);
    const decision = decide({ feishuStatus: status, bug: existing ?? {}, log, pendingStatus });
    const autoUnignored = Boolean(existing?.ignored && decision.ignoreExpired === true);
    entries.push({
      defect: { ...defect, status },
      bugKey,
      existing,
      log,
      decision,
      autoUnignored,
    });
  }
  const skipped = entries.filter((e) => e.decision.action === 'skip').length;
  const toProcess = entries.filter((e) => e.decision.action !== 'skip');
  return { entries, skipped, toProcess };
}

/**
 * Derive the requirement-level pending pool from evaluated entries.
 * Only `first-fix` bugs that have never started (no worktree, no runKey, no log) qualify.
 * @returns {{pool: object[], skippedCount: number, clearedIgnores: Array<{bugKey:string, existing:object}>}}
 */
export function selectPendingPool({
  entries = [],
  project,
  requirement,
  now = new Date(),
  timeZone = 'Asia/Shanghai',
} = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const iso = at.toISOString();
  const pool = [];
  const clearedIgnores = [];
  for (const entry of entries) {
    if (entry.autoUnignored && entry.existing) clearedIgnores.push({ bugKey: entry.bugKey, existing: entry.existing });
    if (entry.decision.action !== 'first-fix') continue;
    const existing = entry.existing;
    // Never resurrect a bug that already entered a run / has a worktree / has a log.
    if (entry.log) continue;
    if (
      existing &&
      (existing.worktree ||
        existing.runKey ||
        existing.status === 'skipped_by_matrix' ||
        existing.status === 'completed')
    )
      continue;
    if (existing?.ignored && !entry.autoUnignored) continue;
    let bug;
    if (existing) {
      bug = JSON.parse(JSON.stringify(existing));
      bug.title = entry.defect.title || bug.title;
      bug.url = entry.defect.url || bug.url;
      bug.priority = entry.defect.priority ?? bug.priority ?? null;
      bug.requirementTitle = requirement.title;
      bug.status = 'discovered';
      bug.acceptanceStatus = null;
      bug.acceptanceFeedback = null;
      bug.acceptanceAttachments = [];
      bug.reasonCode = null;
      bug.reason = null;
      bug.runKey = null;
      bug.developmentBranch = requirement.developmentBranch;
      if (entry.autoUnignored) {
        bug.ignored = false;
        bug.ignoredAtFeishuState = null;
        bug.phases = [
          ...(bug.phases ?? []),
          makePhase({
            id: `${bug.bugId}-unignore-${at.getTime().toString(36)}`,
            at,
            timeZone,
            title: '飞书状态变化 · 自动解除忽略',
            detail: '拉单发现缺陷状态与忽略时不同，重新纳入待修复池',
            tone: 'ok',
          }),
        ];
      }
      bug.updatedAt = iso;
    } else {
      bug = bugFromDefect(entry.defect, { project, requirement, now: at, timeZone });
    }
    pool.push(bug);
  }
  return { pool, skippedCount: entries.length - pool.length, clearedIgnores };
}

/**
 * Convert evaluated entries into the run's work list (first-fix + rework), applying the
 * decision's feedback / supplement note to the in-memory plan (caller persists BugRecords).
 */
export function planRunFromEntries(entries = []) {
  return entries
    .filter((e) => e.decision.action === 'first-fix' || e.decision.action === 'rework')
    .map((entry) => {
      const isRework = entry.decision.action === 'rework';
      const attachments = !isRework
        ? []
        : entry.decision.rule === 5
          ? (entry.decision.acceptanceAttachments ?? [])
          : (entry.decision.supplementAttachments ?? []);
      return {
        ...entry,
        mode: isRework ? 'rework' : 'first-fix',
        feedback: isRework ? (entry.decision.feedback ?? null) : null,
        note: isRework ? (entry.decision.note ?? null) : null,
        attachments: Array.isArray(attachments) ? attachments : [],
      };
    });
}

export { decide, shouldAutoUnignore };
