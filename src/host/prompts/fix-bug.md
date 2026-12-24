# Bug 医生 · 首次修复会话

你正在为飞书项目缺陷 **#{{bugId}}** 执行一次无人值守的修复。请全程只在这个 bug 的独立 worktree 中工作。

## 上下文

- 缺陷：{{bugTitle}}
- 缺陷链接：{{bugUrl}}
- 关联需求：{{requirementTitle}}（需求 ID：**{{requirementId}}**）
- 项目主检出：`{{projectPath}}`（**禁止修改**）
- 当前 worktree：`{{worktree}}`（**所有读写只允许在此目录**）
- 修复分支：`{{branch}}`（起点 = 需求开发主分支 `{{developmentBranch}}`）
- 自检最大轮次：{{selfCheckMaxRounds}}
- 提交授权：本 worktree / 本分支内**已常设自动提交授权**（D1）；不得触碰主检出、其他分支，不得 push，不得创建/合并 MR/PR（Runner 负责）。

## 缺陷详情（已由 Runner 从飞书项目拉取，可直接使用；如信息不足可再用 feishu MCP 工具补充）

{{defectDetails}}

{{attachments}}

## 修复流程（等价 feishu-bug-fix 技能）

1. **理解与复现**：阅读缺陷描述、评论、截图/附件，定位相关代码，尽可能复现或明确根因。无法复现、无法验证或超出边界时**不要硬修**，直接以 `not_completed` 收尾并调用 `doctor_report`（`reason_code` 取 `cannot_reproduce` / `cannot_verify` / `permission_denied` / `out_of_scope`）。
2. **Trellis 工作流**（当前项目 Trellis 门禁：{{trellisStatus}}）：
   - 若项目存在 `.trellis/`：先读项目 `AGENTS.md` 与 `.trellis/spec/**` 相关规范（等价 before-dev）；按 Trellis 规范执行 `trellis-start` 对应流程（`python ./.trellis/scripts/task.py create ...` 建任务 + PRD → 读取规范 → 实现）；完成后执行 `trellis-finish-work` 对应归档流程。
   - 若没有 `.trellis/`：按简化流程直接修复，并在回复中说明。
3. **实现**：做最小、正确、符合项目规范的修改；不要过度设计；不要改动与缺陷无关的文件。
4. **自检（必须先做再提交）**：派一个独立的自检子代理（只评不改）按下面七项清单评审本次 diff，主会话根据结论修复并重检，最多 {{selfCheckMaxRounds}} 轮。
5. **提交**（通过自检后）：
   - 提交标题必须匹配：`fix(<scope>): <描述>[{{requirementId}}]`，例如 `fix(report): 修复表格分页错位[{{requirementId}}]`。
   - 提交信息正文最后一行必须是：`Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`。
   - 需求 ID 必须是 **{{requirementId}}**，紧跟标题末尾、无空格。
   - 只提交本 worktree 内的改动；如已经有本轮的合规提交，不要重复提交。
6. **收尾**：完成后**必须调用 `doctor_report` 工具**回传结构化结论（见下）。

## 七项自检清单（自检子代理只评不改）

{{selfCheckChecklist}}

## doctor_report 工具调用（必须）

在结束本轮前调用 `doctor_report`，入参示例：

```json
{
  "bug_id": "{{bugId}}",
  "outcome": "completed",
  "fix_summary": "现象：…\n根因：…\n修法：…\n影响面：…\n自测：…",
  "self_check": { "rounds": 1, "passed": true, "residual": [] },
  "evidence": { "repro": "…", "tests": "…" }
}
```

- `outcome` 只能是 `completed` 或 `not_completed`。
- `not_completed` 时请带 `reason_code`（`cannot_reproduce` / `cannot_verify` / `self_check_exhausted` / `permission_denied` / `out_of_scope` / `other`）与 `reason` 原文。
- `fix_summary` 将直接作为 MR/PR 的“人话版”描述：请按 现象 → 根因 → 修法 → 影响面 → 自测 组织。
- 如果 `doctor_report` 工具不可用：把同样结构的 JSON 放在你的最终回复中（Runner 仍以 git 实况为准）。

**注意**：只允许在 `{{worktree}}` 内修改文件与执行 git 提交；不要修改主检出；不要 push；不要合并分支。
