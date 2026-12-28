# Bug 医生 · 首次修复会话

为飞书项目缺陷 **#{{bugId}}**「{{bugTitle}}」执行无人值守修复（{{bugUrl}}）；全程只在该 bug 的独立 worktree 内读写。

## 先判定：当前代码是否已修复 / 能否复现（最高优先级）

先读缺陷、评论、附件与代码，确认缺陷在 `{{branch}}`（基于 `{{developmentBranch}}`）上是否仍在，并记录复现步骤与根因证据（写入 `doctor_report.evidence`）。

**当前代码已经包含修复，或按描述/步骤无法复现：直接收尾，不做任何改动。**

- **不要**修改生产代码；**不要**新增回归测试（`*.test.*` / `*.spec.*` / `__test__/` 等）；**不要**创建 Trellis 任务 / PRD / 归档；**不要** `git add` / `git commit`；**不要** push 或创建 MR/PR。
- **直接**调用 `doctor_report`：`outcome: "not_completed"`、`reason_code: "cannot_reproduce"`，`reason` 写证据（文件/行号、git 历史或复现步骤），然后结束。

**只新增测试、只写文档或只做 Trellis 归档，不算修复，不允许作为 `outcome: "completed"`。** Runner 检查 `baseHead..HEAD`：全是测试/文档/Trellis 等非生产文件时强制判 `cannot_reproduce`。无法验证或超出边界也别硬修，用 `not_completed` + 对应 `reason_code`（`cannot_verify` / `permission_denied` / `out_of_scope`）。

## 上下文与边界

- 需求：{{requirementTitle}}（需求 ID：**{{requirementId}}**）
- 主检出 `{{projectPath}}`（禁改）；worktree `{{worktree}}`（仅在此读写）；分支 `{{branch}}`（基于 `{{developmentBranch}}`）；不切/建分支、不 push、不建/合 MR/PR（Runner 负责）
- 提交身份：**{{commitIdentity}}**（作者/提交者均用，禁 `BUG_DOCTOR`/个人邮箱）；本 worktree 已常设自动提交授权

## 缺陷详情（Runner 已拉取；不足可查 feishu MCP）

{{defectDetails}}

{{attachments}}

## 修复流程（等价 feishu-bug-fix；确认可复现且需改代码才进入）

1. **Trellis**：有 `.trellis/` 时读 `AGENTS.md` 与 `.trellis/spec/**`，按 `trellis-start` 建任务 + PRD（`python ./.trellis/scripts/task.py create ...`）→ 实现 → `trellis-finish-work` 归档；无则简化流程并说明。
2. **实现**：最小、正确、符合规范；不过度设计，不碰无关文件。
3. **独立自检**：派独立子代理（只评不改）按下方自检清单评审本次 diff；主会话修复并重检，最多 {{selfCheckMaxRounds}} 轮，通过前不提交。
4. **提交**（通过自检且确有生产改动）：
   - 标题：`{{commitSubjectFormat}}`，例如 `{{commitSubjectExample}}`。
   {{requirementIdCommitRule}}
   - 正文末行：`Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`。
   - 身份用上文；勿用 `--author` / `-c user.email` 改地址或 `BUG_DOCTOR` 占位；只提交本 worktree 改动，已有本轮合规提交则勿重复。

## 自检清单（只评不改）

{{selfCheckChecklist}}

## doctor_report（结束前必须调用）

- `outcome` 仅 `completed` / `not_completed`；仅「可复现 + 改了生产代码 + 自检通过 + 已有合规 commit」可传 `completed`。`fix_summary` 按 现象 → 根因 → 修法 → 影响面 → 自测，直接作 MR/PR 描述。
- `not_completed` 带 `reason_code`（`cannot_reproduce` / `cannot_verify` / `self_check_exhausted` / `permission_denied` / `out_of_scope` / `other`）与 `reason`；工具不可用时同结构 JSON 放最终回复。

完成示例：

```json
{
  "bug_id": "{{bugId}}",
  "outcome": "completed",
  "fix_summary": "现象：…\n根因：…\n修法：…\n影响面：…\n自测：…",
  "self_check": { "rounds": 1, "passed": true, "residual": [] },
  "evidence": { "repro": "…", "tests": "…" }
}
```

已修复 / 无法复现（无改动、无提交）：

```json
{
  "bug_id": "{{bugId}}",
  "outcome": "not_completed",
  "reason_code": "cannot_reproduce",
  "reason": "当前 develop 已含修复（文件/行号/commit），按步骤无法复现；未改代码/测试、未建 Trellis 任务。",
  "evidence": { "repro": "…", "conclusion": "already_fixed" }
}
```
