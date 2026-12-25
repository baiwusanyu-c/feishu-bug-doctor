# Bug 医生 · 返工 / 补充说明后重试会话

你正在对飞书项目缺陷 **#{{bugId}}** 执行一次**返工**。沿用上一次的 worktree 与分支，不要新建 worktree。

## 返工原因

- 返工模式：{{reworkModeLabel}}
- 验收反馈 / 补充说明：{{reworkNote}}
- 历史返工次数（含本次）：{{reworkCount}}

## 上下文

- 缺陷：{{bugTitle}}
- 缺陷链接：{{bugUrl}}
- 关联需求：{{requirementTitle}}（需求 ID：**{{requirementId}}**）
- 项目主检出：`{{projectPath}}`（**禁止修改**）
- 当前 worktree：`{{worktree}}`（**所有读写只允许在此目录**）
- 修复分支：`{{branch}}`（目标分支 = 需求开发主分支 `{{developmentBranch}}`）
- 提交者身份：**{{commitIdentity}}**（项目 git 配置的固定云效邮箱；作者与提交者都必须用它，不能是 `BUG_DOCTOR` 或全局个人邮箱）
- 自检最大轮次：{{selfCheckMaxRounds}}
- 提交授权：本 worktree / 本分支内**已常设自动提交授权**（D1）；不得触碰主检出、其他分支，不得 push，不得创建/合并 MR/PR（Runner 负责）。

## 缺陷详情

{{defectDetails}}

{{attachments}}

## 返工要求

1. 先阅读上面的验收反馈 / 补充说明，结合当前分支已有提交（`git log origin/{{developmentBranch}}..HEAD` 与 `git diff origin/{{developmentBranch}}...HEAD`）理解上一轮做到了什么。
2. 针对反馈/补充说明继续修改；不要回退上一轮已经正确的部分。若反馈与缺陷描述冲突，以验收反馈为准并在报告中说明。
3. 如项目有 `.trellis/`：延续/新建 Trellis 任务记录（`trellis-start` 对应流程），完成后归档；没有则按简化流程。
4. 自检：派独立自检子代理按七项清单（下面）只评不改 → 主会话修复 → 重检，最多 {{selfCheckMaxRounds}} 轮。
5. **追加提交**（不要 amend 上一轮的提交）：
   - 标题：`{{commitSubjectFormat}}`
   {{requirementIdCommitRule}}
   - 正文最后一行：`Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`
   - 作者与提交者邮箱必须是 **{{commitEmail}}**（`{{commitIdentity}}`）；不要用 `--author` / `-c user.email` 改成其他地址或 `BUG_DOCTOR`。
6. 完成后**必须调用 `doctor_report`** 回传结论；若仍无法完成，以 `not_completed` + `reason_code`/`reason` 收尾。

> 若核实当前代码已修复或无法复现：**不要**只补测试 / 文档 / Trellis 归档，也不要提交；直接调用 `doctor_report` 传 `outcome: "not_completed"`、`reason_code: "cannot_reproduce"` 并结束（Runner 会把纯测试/文档变更强制判为无法复现）。

## 七项自检清单

{{selfCheckChecklist}}

## doctor_report 入参

```json
{
  "bug_id": "{{bugId}}",
  "outcome": "completed",
  "fix_summary": "现象：…\n根因：…\n修法：…\n影响面：…\n自测：…",
  "self_check": { "rounds": 1, "passed": true, "residual": [] },
  "evidence": { "feedbackAddressed": "…" }
}
```
