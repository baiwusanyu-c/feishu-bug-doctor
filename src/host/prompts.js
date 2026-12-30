/**
 * Prompt templates for the per-bug fix session.
 * Templates live beside this file in `prompts/*.md`; `{{var}}` placeholders are filled here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatBytes } from './feedback-attachments.js';

const PROMPT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts');
const templateCache = new Map();

export function loadTemplate(name) {
  if (templateCache.has(name)) return templateCache.get(name);
  const text = fs.readFileSync(path.join(PROMPT_DIR, name), 'utf8');
  templateCache.set(name, text);
  return text;
}

export function renderTemplate(text, vars = {}) {
  return String(text).replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (match, key) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return match;
    const value = vars[key];
    return value === undefined || value === null ? '' : String(value);
  });
}

export function getSelfCheckChecklist() {
  return loadTemplate('self-check.md').trim();
}

/**
 * Prompt for a dedicated merge-conflict session: the acceptance branch merge was aborted because
 * it conflicted with a completed bug branch. The agent resolves it in the acceptance worktree and
 * makes the merge commit; the runner then verifies by retrying the same merge.
 */
export function buildMergeConflictPrompt({
  bug,
  requirement,
  acceptanceBranch,
  acceptanceWorktree,
  projectPath,
  commitEmail,
}) {
  const requirementId = requirement?.workItemId ?? '';
  const bugId = bug?.bugId ?? '';
  const bugBranch = bug?.branch ?? `fix/bug-${bugId}`;
  const subject = `merge(acceptance): 合入 fix/bug-${bugId}[${requirementId}]`;
  return [
    `# Bug 医生 · 本地验收分支合并冲突解决会话`,
    '',
    `本地验收分支 \`${acceptanceBranch}\` 合入缺陷 #${bugId} 的修复分支 \`${bugBranch}\` 时发生冲突（Runner 已 abort，没有留下半合并状态）。`,
    '请在这里把这次合并做完；**只处理合并冲突，不要重做缺陷修复**。',
    '',
    '## 工作区',
    '',
    `- 验收 worktree：\`${acceptanceWorktree}\`（所有读写只允许在此目录）`,
    `- 验收分支：\`${acceptanceBranch}\`（当前已检出）`,
    `- 待合入的修复分支：\`${bugBranch}\``,
    `- 项目主检出：\`${projectPath ?? ''}\`（**禁止修改**）`,
    `- 提交身份：${commitEmail || '当前仓库 git 配置'}`,
    `- 提交标题必须是：\`${subject}\``,
    '',
    '## 要做的事',
    '',
    `1. 在验收 worktree 执行 \`git merge --no-ff ${bugBranch}\`。`,
    '2. 逐个解决冲突：**同时保留验收分支已有的其它修复与这个 bug 分支的修复意图**；不要简单整文件选一边，也不要用 reset/checkout 丢掉已有提交。',
    '3. 如项目有相关单测/类型检查，做一次针对性验证。',
    '4. 提交这次 merge：标题用上面的固定标题；正文最后一行：`Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`。',
    '5. 确认 `git status` 干净，且没有残留的合并冲突。',
    '',
    '## 边界',
    '',
    '- 不 push、不创建或修改 MR/PR、不切到别的 worktree、不修改项目主检出。',
    '- 这是单独的冲突解决会话，**不要调用 doctor_report**，也不要改动原 bug 的提交。',
    '- 如果实在无法解决，保持工作区可清理并说明原因，不要制造假合并。',
  ].join('\n');
}

function clip(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max)}…（已截断）` : value;
}

/** Format the fetched defect (description, comments, attachments) for the prompt. */
export function formatDefectDetails(defect) {
  if (!defect)
    return '（未能从飞书获取缺陷详情，请依据缺陷标题与链接自行判断；如无法获取线索请以 not_completed 收尾并说明。）';
  const lines = [];
  lines.push(`- 缺陷 ID：#${defect.bugId}`);
  lines.push(`- 标题：${defect.title ?? ''}`);
  lines.push(
    `- 状态：${defect.status || '未知'} · 优先级：${defect.priority ?? '—'} · 严重程度：${defect.severity ?? '—'}`,
  );
  lines.push(`- 链接：${defect.url ?? ''}`);
  if (defect.linkedStory) lines.push(`- 关联需求工作项 ID：${defect.linkedStory}`);
  lines.push('');
  lines.push('### 缺陷描述');
  lines.push(defect.description && String(defect.description).trim() ? clip(defect.description, 12_000) : '（无描述）');
  const comments = Array.isArray(defect.comments) ? defect.comments : [];
  if (comments.length) {
    lines.push('');
    lines.push(`### 评论（${comments.length} 条）`);
    for (const comment of comments.slice(0, 15)) {
      const author = comment.author ? `${comment.author}` : '匿名';
      const when = comment.createdAt ? ` · ${comment.createdAt}` : '';
      lines.push(`- ${author}${when}：${clip(comment.content, 2_000)}`);
    }
  }
  return lines.join('\n');
}

/** Format attachment list (local paths when downloaded, otherwise URLs). */
export function formatAttachments(attachments = []) {
  if (!Array.isArray(attachments) || !attachments.length) return '';
  const lines = ['## 缺陷附件'];
  for (const item of attachments) {
    if (item?.localPath) lines.push(`- 本地文件：\`${item.localPath}\`（来源：${item.url}）`);
    else if (item?.url) lines.push(`- 远程 URL：${item.url}`);
  }
  return lines.join('\n');
}

/** Format the user's feedback attachments list (name / media type / size). Empty => no section. */
export function formatFeedbackAttachments(feedbackAttachments = [], { precededByBlock = false } = {}) {
  if (!Array.isArray(feedbackAttachments) || !feedbackAttachments.length) return '';
  const lines = [
    '## 验收反馈附件',
    '',
    '以下附件随本条消息一并发送（验收反馈 / 补充说明的反馈附件），请结合附件内容处理：',
  ];
  for (const item of feedbackAttachments) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name ?? '未命名附件')
      .replace(/[`\r\n]+/g, ' ')
      .trim();
    const mediaType = String(item.mediaType ?? 'application/octet-stream');
    const size = Number.isFinite(Number(item.size)) ? formatBytes(Number(item.size)) : '未知大小';
    lines.push(`- \`${name}\`（类型：${mediaType}，大小：${size}）`);
  }
  if (lines.length === 3) return '';
  return `${precededByBlock ? '\n' : ''}${lines.join('\n')}`;
}

/**
 * Build the prompt for a first-fix or rework session.
 * @param {object} input
 */
export function buildFixPrompt({
  mode = 'first-fix',
  bug,
  requirement,
  project,
  defect = null,
  worktree,
  branch,
  selfCheckMaxRounds = 3,
  selfCheckPrompt = null,
  feedback = null,
  note = null,
  attachments = [],
  feedbackAttachments = [],
  commitName = '',
  commitEmail = '',
  requireRequirementId = true,
} = {}) {
  const isRework = mode === 'rework' || mode === 'manual-rework';
  const commitIdentity = commitEmail ? `${commitName || commitEmail.split('@')[0]} <${commitEmail}>` : '';
  const requirementId = requirement?.workItemId ?? '';
  const commitSubjectFormat =
    requireRequirementId && requirementId ? `fix(<scope>): <描述>[${requirementId}]` : 'fix(<scope>): <描述>';
  const commitSubjectExample =
    requireRequirementId && requirementId
      ? `fix(report): 修复表格分页错位[${requirementId}]`
      : 'fix(report): 修复表格分页错位';
  const requirementIdCommitRule =
    requireRequirementId && requirementId
      ? `- 需求 ID 必须是 **${requirementId}**，紧跟标题末尾、无空格。`
      : '- 已关闭「提交标题附带需求 ID」：不要给提交标题追加 [需求id] 后缀。';
  const defectAttachmentsBlock = formatAttachments(attachments);
  const feedbackAttachmentsBlock = formatFeedbackAttachments(feedbackAttachments, {
    precededByBlock: Boolean(defectAttachmentsBlock),
  });
  const hasFeedbackAttachments = Boolean(feedbackAttachmentsBlock);
  const vars = {
    bugId: bug?.bugId ?? '',
    bugTitle: bug?.title ?? '',
    bugUrl: bug?.url ?? defect?.url ?? '',
    requirementId,
    requirementTitle: requirement?.title ?? '',
    projectPath: project?.path ?? '',
    worktree: worktree ?? bug?.worktree ?? '',
    branch: branch ?? bug?.branch ?? '',
    developmentBranch: requirement?.developmentBranch ?? project?.defaultBranch ?? 'main',
    selfCheckMaxRounds: String(selfCheckMaxRounds),
    defectDetails: formatDefectDetails(defect),
    attachments: defectAttachmentsBlock,
    feedbackAttachments: feedbackAttachmentsBlock,
    selfCheckChecklist:
      typeof selfCheckPrompt === 'string' && selfCheckPrompt.trim() ? selfCheckPrompt.trim() : getSelfCheckChecklist(),
    reworkModeLabel: feedback
      ? '验收不通过反馈'
      : note
        ? '补充说明'
        : hasFeedbackAttachments
          ? '验收反馈附件'
          : '未提供说明',
    reworkNote: feedback || note || (hasFeedbackAttachments ? '详见下方「验收反馈附件」' : '（无）'),
    reworkCount: String(bug?.reworkCount ?? 0),
    commitName: commitName || (commitEmail ? commitEmail.split('@')[0] : ''),
    commitEmail: commitEmail || '',
    commitIdentity,
    commitSubjectFormat,
    commitSubjectExample,
    requirementIdCommitRule,
  };
  const template = loadTemplate(isRework ? 'rework.md' : 'fix-bug.md');
  return renderTemplate(template, vars);
}
