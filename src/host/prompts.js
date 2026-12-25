/**
 * Prompt templates for the per-bug fix session.
 * Templates live beside this file in `prompts/*.md`; `{{var}}` placeholders are filled here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  feedback = null,
  note = null,
  attachments = [],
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
    attachments: formatAttachments(attachments),
    selfCheckChecklist: getSelfCheckChecklist(),
    trellisStatus: '通过（请按项目 .trellis 状态机执行：创建任务 + PRD → 读规范 → 实现 → 自检 → 归档）',
    reworkModeLabel: feedback ? '验收不通过反馈' : note ? '补充说明' : '未提供说明',
    reworkNote: feedback || note || '（无）',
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
