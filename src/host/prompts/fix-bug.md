# Bug 医生 · 首次修复会话

你正在为飞书项目缺陷 **#{{bugId}}** 执行一次无人值守的修复。请全程只在这个 bug 的独立 worktree 中工作。

## 先判定：当前代码是否已修复 / 能否复现（最高优先级）

动手前先确认缺陷在当前分支（`{{branch}}`，基于 `{{developmentBranch}}`）上是否仍然存在：阅读缺陷描述、评论、截图/附件，定位相关代码，尽可能复现或明确根因。

**如果当前代码已经包含修复，或按缺陷描述/步骤无法复现：**

- **不要**修改任何生产代码；
- **不要**新增回归测试（`*.test.*` / `*.spec.*` / `__test__/` 等也不行）；
- **不要**创建 Trellis 任务、写 PRD、归档任务或提交 journal；
- **不要** `git add` / `git commit`；
- **不要** push、不要创建 MR/PR；
- **直接**调用 `doctor_report`：`outcome: "not_completed"`、`reason_code: "cannot_reproduce"`，在 `reason` 里写明"当前代码已修复 / 无法复现"的证据（相关文件、行号、git 历史或复现步骤），然后结束本轮。

**只新增测试、只写文档或只做 Trellis 归档，不算修复，不允许作为 `outcome: "completed"`。** Runner 会检查 `baseHead..HEAD` 的变更文件：若全部是测试/文档/Trellis 等非生产文件，会强制判为 `cannot_reproduce`（not_completed），不 push、不创建 MR/PR。若无法复现、无法验证或超出边界，同样不要硬修，直接以 `not_completed` 收尾（`reason_code` 取 `cannot_reproduce` / `cannot_verify` / `permission_denied` / `out_of_scope`）。

## 上下文

- 缺陷：{{bugTitle}}
- 缺陷链接：{{bugUrl}}
- 关联需求：{{requirementTitle}}（需求 ID：**{{requirementId}}**）
- 项目主检出：`{{projectPath}}`（**禁止修改**）
- 当前 worktree：`{{worktree}}`（**所有读写只允许在此目录**）
- 修复分支：`{{branch}}`（起点 = 需求开发主分支 `{{developmentBranch}}`）
- 提交者身份：**{{commitIdentity}}**（项目 git 配置的固定云效邮箱；作者与提交者都必须用它，不能是 `BUG_DOCTOR` 或全局个人邮箱）
- 自检最大轮次：{{selfCheckMaxRounds}}
- 提交授权：本 worktree / 本分支内**已常设自动提交授权**（D1）；不得触碰主检出、其他分支，不得 push，不得创建/合并 MR/PR（Runner 负责）。

## 缺陷详情（已由 Runner 从飞书项目拉取，可直接使用；如信息不足可再用 feishu MCP 工具补充）

{{defectDetails}}

{{attachments}}

## 修复流程（等价 feishu-bug-fix 技能；仅适用于确认缺陷可复现且需要修改生产代码的情况）

1. **确认与复现**：再次确认缺陷仍可复现，记录复现步骤与根因证据（写入 `doctor_report.evidence`）。若判定已修复或无法复现，回到上一节直接收尾，不要进入后续步骤。
2. **Trellis 工作流**（当前项目 Trellis 门禁：{{trellisStatus}}）：
   - 仅在确认要修改生产代码时才创建 Trellis 任务：若项目存在 `.trellis/`，先读项目 `AGENTS.md` 与 `.trellis/spec/**` 相关规范（等价 before-dev）；按 Trellis 规范执行 `trellis-start` 对应流程（`python ./.trellis/scripts/task.py create ...` 建任务 + PRD → 读取规范 → 实现）；完成后执行 `trellis-finish-work` 对应归档流程。
   - 若没有 `.trellis/`：按简化流程直接修复，并在回复中说明。
3. **实现**：做最小、正确、符合项目规范的修改；不要过度设计；不要改动与缺陷无关的文件。
4. **自检（必须先做再提交）**：派一个独立的自检子代理（只评不改）按下面七项清单评审本次 diff，主会话根据结论修复并重检，最多 {{selfCheckMaxRounds}} 轮。
5. **提交**（通过自检后，且确实修改了生产代码）：
   - 提交标题必须匹配：`fix(<scope>): <描述>[{{requirementId}}]`，例如 `fix(report): 修复表格分页错位[{{requirementId}}]`。
   - 提交信息正文最后一行必须是：`Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`。
   - 需求 ID 必须是 **{{requirementId}}**，紧跟标题末尾、无空格。
   - 作者与提交者邮箱必须是 **{{commitEmail}}**（`{{commitIdentity}}`）；不要在命令里用 `--author` / `-c user.email` 改成其他地址，也不要使用 `BUG_DOCTOR` 之类的占位身份。
   - 只提交本 worktree 内的改动；如已经有本轮的合规提交，不要重复提交。
   - 只加测试 / 文档 / Trellis 归档时**不要提交**：改为按上一节直接 `doctor_report` 报 `not_completed`。
6. **收尾**：完成后**必须调用 `doctor_report` 工具**回传结构化结论（见下）。

## 七项自检清单（自检子代理只评不改）

{{selfCheckChecklist}}

## doctor_report 工具调用（必须）

在结束本轮前调用 `doctor_report`。**修复完成**时入参示例：

```json
{
  "bug_id": "{{bugId}}",
  "outcome": "completed",
  "fix_summary": "现象：…\n根因：…\n修法：…\n影响面：…\n自测：…",
  "self_check": { "rounds": 1, "passed": true, "residual": [] },
  "evidence": { "repro": "…", "tests": "…" }
}
```

**当前代码已修复 / 无法复现**时入参示例（无需任何代码改动或提交）：

```json
{
  "bug_id": "{{bugId}}",
  "outcome": "not_completed",
  "reason_code": "cannot_reproduce",
  "reason": "当前 develop 已包含修复（相关文件/行号/commit），按步骤无法复现；未修改代码、未新增测试、未创建 Trellis 任务。",
  "evidence": { "repro": "…", "conclusion": "already_fixed" }
}
```

- `outcome` 只能是 `completed` 或 `not_completed`。
- 只有"缺陷可复现、确实修改了生产代码、自检通过、已有合规 commit"时才能传 `completed`；**只新增测试、文档或 Trellis 归档不算修复，不得传 `completed`**。
- 当前代码已修复或无法复现时：`outcome: "not_completed"` + `reason_code: "cannot_reproduce"`，并且不要新增测试、不要创建 Trellis 任务、不要 commit、不要归档。
- `not_completed` 时请带 `reason_code`（`cannot_reproduce` / `cannot_verify` / `self_check_exhausted` / `permission_denied` / `out_of_scope` / `other`）与 `reason` 原文。
- `fix_summary` 将直接作为 MR/PR 的“人话版”描述：请按 现象 → 根因 → 修法 → 影响面 → 自测 组织。
- 如果 `doctor_report` 工具不可用：把同样结构的 JSON 放在你的最终回复中（Runner 仍以 git 实况为准）。

**注意**：只允许在 `{{worktree}}` 内修改文件与执行 git 提交；不要修改主检出；不要 push；不要合并分支。
