# Bug 医生 · 返工 / 继续修复会话

对缺陷 **#{{bugId}}**「{{bugTitle}}」返工（{{bugUrl}}）；沿用上一轮 worktree/分支，不新建。

## 返工原因

{{reworkModeLabel}} · 第 {{reworkCount}} 次 · {{reworkNote}}

## 上下文与边界

- 需求：{{requirementTitle}}（需求 ID：**{{requirementId}}**）
- 主检出 `{{projectPath}}`（禁改）；worktree `{{worktree}}`（仅在此读写）；不切/建分支、不 push、不建/合 MR/PR（Runner 负责）
- 提交身份：**{{commitIdentity}}**（作者/提交者均用，禁 `BUG_DOCTOR`/个人邮箱）；本 worktree 已常设自动提交授权

## 缺陷详情

{{defectDetails}}

{{attachments}}{{feedbackAttachments}}

## 返工要求

1. 读反馈，并用 `git log origin/{{developmentBranch}}..HEAD`、`git diff origin/{{developmentBranch}}...HEAD` 了解上一轮：不回退正确部分，只改反馈处；与描述冲突以反馈为准并说明。
2. 若已修复/无法复现：**不要**只补测试/文档/Trellis 归档，不提交、不建任务；直接 `doctor_report` 传 `outcome: "not_completed"` + `reason_code: "cannot_reproduce"` 并写证据（纯测试/文档会被判无法复现）。
3. 有 `.trellis/` 则读 `AGENTS.md`/`.trellis/spec/**`，延续/新建任务 + PRD 并归档；否则简化流程。改动最小，不碰无关文件。
4. 派独立子代理按自检清单只评不改；主会话修复并重检，最多 {{selfCheckMaxRounds}} 轮，通过前不提交。
5. **追加提交**（勿 amend）：
   - 标题：`{{commitSubjectFormat}}`
   {{requirementIdCommitRule}}
   - 正文末行：`Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`。
   - 身份用上文；勿用 `--author` / `-c user.email` 改地址或 `BUG_DOCTOR`。
6. 结束前**必须调用 `doctor_report`**（`bug_id`={{bugId}}）：传 `fix_summary`（五段式）、`self_check`（rounds/passed/residual）、`evidence`（反馈处理/测试）；`outcome` 仅 `completed` / `not_completed`（仅改了生产代码且自检通过才 `completed`）；未完成加 `reason_code` + `reason`；工具不可用则同结构 JSON 放回复。

## 自检清单

{{selfCheckChecklist}}
