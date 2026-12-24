/**
 * Stage 4 — create the per-bug MR (云效) / PR (GitHub).
 *
 * Target/base is always the requirement-level `developmentBranch` (D13), never the project
 * default branch. The runner pushes the bug branch and retries the whole create twice before
 * recording `mr_push_failed`. `platform === 'unsupported'` skips review entirely.
 */
import { parseRemoteUrl } from '../remote-url.js';

export function buildReviewBody({ bug, requirement, fixSummary = '' } = {}) {
  const summary = String(fixSummary ?? '').trim() || `完成缺陷 #${bug?.bugId ?? ''} 的修复并通过自检。`;
  const selfCheck = bug?.selfCheck;
  const lines = [];
  lines.push('## 修复摘要（人话版）');
  lines.push('');
  lines.push(summary);
  lines.push('');
  lines.push('## 关联');
  lines.push(`- 缺陷：[#${bug?.bugId ?? ''} ${bug?.title ?? ''}](${bug?.url ?? ''})`);
  lines.push(`- 需求：[#${requirement?.workItemId ?? ''} ${requirement?.title ?? ''}](${requirement?.url ?? ''})`);
  lines.push(`- 修复分支：\`${bug?.branch ?? ''}\` → \`${requirement?.developmentBranch ?? ''}\``);
  if (bug?.acceptanceBranch) lines.push(`- 本地验收分支：\`${bug.acceptanceBranch}\`（仅本地，不 push）`);
  lines.push('');
  lines.push('## 自检');
  if (selfCheck) {
    lines.push(`- 轮次：${selfCheck.rounds ?? 0} · 通过：${selfCheck.passed ? '是' : '否'}`);
    if (Array.isArray(selfCheck.residual) && selfCheck.residual.length) {
      lines.push('- 残留问题：');
      for (const item of selfCheck.residual) lines.push(`  - ${item}`);
    }
  } else {
    lines.push('- 未收到结构化自检结果（以 git 实况为准）');
  }
  lines.push('');
  lines.push('> 本 MR/PR 由 feishu-bug-doctor 自动创建；验收通过后请人工合并到需求开发主分支（插件不自动 merge）。');
  return lines.join('\n');
}

export class ReviewService {
  /**
   * @param {object} options
   * @param {() => Promise<object>} options.getCodeupClient
   * @param {() => Promise<object>} options.getGithubClient
   */
  constructor({ getCodeupClient, getGithubClient, logger = null } = {}) {
    this.getCodeupClient = getCodeupClient;
    this.getGithubClient = getGithubClient;
    this.logger = logger;
  }

  _route(project) {
    const parsed = parseRemoteUrl(project?.remoteUrl ?? '');
    const platform = project?.platform ?? parsed.platform;
    const orgId = project?.orgId ?? parsed.orgId;
    const repo = project?.repo ?? parsed.repo;
    const owner = parsed.owner;
    const repoName = parsed.repoName;
    return { platform, orgId, repo, owner, repoName };
  }

  /** @returns {Promise<{platform:'yunxiao'|'github', id:string, number?:string|number, url?:string, label?:string, merged:boolean}>} */
  async create({ project, requirement, bug, fixSummary = '' }) {
    const route = this._route(project);
    const title = String(
      bug?.commit || `fix(bug): 修复缺陷 #${bug?.bugId ?? ''}[${requirement?.workItemId ?? ''}]`,
    ).trim();
    const body = buildReviewBody({ bug, requirement, fixSummary });
    if (route.platform === 'github') {
      if (!route.owner || !route.repoName) throw new Error('无法从 remote 解析 GitHub owner/repo');
      const client = await this.getGithubClient();
      const mr = await client.createPullRequest({
        owner: route.owner,
        repo: route.repoName,
        title,
        head: bug.branch,
        base: requirement.developmentBranch,
        body,
      });
      return { ...mr, platform: 'github', merged: Boolean(mr.merged) };
    }
    if (route.platform === 'yunxiao') {
      if (!route.orgId || !route.repo) throw new Error('无法从 remote 解析云效组织/仓库');
      const client = await this.getCodeupClient();
      const mr = await client.createChangeRequest({
        orgId: route.orgId,
        repo: route.repo,
        repoName: route.repoName,
        title,
        description: body,
        sourceBranch: bug.branch,
        targetBranch: requirement.developmentBranch,
      });
      return { ...mr, platform: 'yunxiao', merged: Boolean(mr.merged) };
    }
    throw new Error(`不支持的代码平台：${route.platform}`);
  }

  /** Best-effort merged check used by cleanupWorktree (returns false on any error). */
  async checkMerged({ project, bug }) {
    if (!bug?.mr) return false;
    if (bug.mr.merged === true) return true;
    const route = this._route(project);
    try {
      if (route.platform === 'github' && route.owner && route.repoName) {
        const client = await this.getGithubClient();
        const number = bug.mr.number ?? bug.mr.id;
        const res = await client.getPullRequest({ owner: route.owner, repo: route.repoName, number });
        return Boolean(res?.merged);
      }
      if (route.platform === 'yunxiao' && route.orgId && route.repo) {
        const client = await this.getCodeupClient();
        const res = await client.getChangeRequest({
          orgId: route.orgId,
          repo: route.repo,
          repoName: route.repoName,
          id: bug.mr.id,
        });
        return Boolean(res?.merged);
      }
    } catch {
      return false;
    }
    return false;
  }
}
