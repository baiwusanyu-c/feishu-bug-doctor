<p>
  <img src="icon.svg" alt="Bug 医生图标" width="96">
</p>

# Bug 医生

**把飞书项目缺陷放到夜里修，第二天早上集中验收。**

[English](README.md) | 简体中文 | [贡献指南](CONTRIBUTING.zh-CN.md) | [Contributing](CONTRIBUTING.md) | [MIT 许可证](LICENSE)

> 早期版本：`0.0.1-rc.3`。目前只在 Windows 上开发并验证，建议先在低风险仓库试用。

Bug 医生是 DeepSeek Harness 插件。把本地 Git 仓库和一个飞书项目（Meego）需求关联起来，它就会按计划拉取分配给你的待处理缺陷，在独立的 worktree 里修复，并留下可评审的 MR/PR 和本地验收分支。

## 界面截图

| 项目                                            | 需求与调度                                            |
| ----------------------------------------------- | ----------------------------------------------------- |
| ![项目总览](assets/screenshots/projects.png)    | ![需求与调度](assets/screenshots/requirements.png)    |
| **缺陷工作台**                                  | **验收抽屉**                                          |
| ![缺陷工作台](assets/screenshots/bug-board.png) | ![验收抽屉](assets/screenshots/acceptance-drawer.png) |

截图来自 `pnpm dev` 的演示数据。

## 能做什么

- 按计划运行，也能单个触发。触发规则支持每天 01:00、周二/周四 01:00、cron 和 RRULE；待修复行上的「立即诊治」只修复这一个 bug。
- 每个 bug 都有自己的 worktree 和 `fix/bug-<id>` 分支，返工也复用它。
- 返工和「继续修复」会复用原来的 DSH 会话；返工超过 10 次后才基于原会话分叉新会话。会话名以 `#<bugId> · <缺陷标题>` 开头，不附带「返工」标记。
- 「验收不通过」或「补充说明」的反馈支持文字、资源管理器选择文件、粘贴截图或拖入文件；Host 会把附件按 DSH 原生附件管线转发到修复会话（位图截图直接给模型，其他文件保存为只读句柄），原生转发不可用时回退为提示词里的本地绝对路径。
- 启动一个 DSH agent 会话，按项目的 Trellis 流程修复并自检，最后用 `doctor_report` 回传结果。
- 按 `fix(<scope>): <描述>[<需求id>]` 提交，推送分支，并向需求配置的开发主分支创建云效 MR 或 GitHub PR。
- 把修完的 bug 分支合入本地验收分支，第二天一次看完一批结果。同一需求沿用同一条本地验收分支：首次创建后，跨天与返工都继续合入它，不再按日期另建。
- 每次尝试都写进 `.doctor-log/`；配置飞书群机器人后，还会收到一轮摘要。

## 一次诊治怎么走

1. **检查项目。** 项目必须是初始化过 Trellis 的 Git 仓库：有 `.trellis/`、可运行的 `.trellis/scripts/task.py`、`trellis-start` 技能视图和 `trellis` CLI。缺少必要项时整轮停止，缺陷记为 `not_completed`。
2. **拉单并判断。** 拉取各需求下分配给你的待处理缺陷，再对照 `.doctor-log/`。已忽略、已通过、待验收或不再处于待处理状态的会被跳过；验收不通过和带补充说明的 `not_completed` 会进入返工。
3. **修复并自检。** 创建或复用 worktree，在里面启动 DSH agent 会话。默认最多自检三轮；无法复现、无法验证或不宜修改时，会话返回 `not_completed` 和原因。
4. **提交并创建审批。** 按带需求 id 的格式提交，推送分支，创建云效 MR 或 GitHub PR。PAT 需要有创建权限。
5. **验收分支与日志。** 完成的分支会合入本地验收分支；合并不了的分支会被跳过并记录。每个 bug 在 `.doctor-log/<日期>_id_<需求id>/` 下有自己的 JSON 记录。

到项目的 **运行历史** 看一轮结果。验收时打开 **缺陷工作台 → 待验收**，在抽屉里选「验收通过」或「验收不通过」，再点「提交验收」。不通过必须写反馈或至少上传一个附件，会直接返工；通过后按项目配置的状态名推进飞书状态。MR/PR 仍要你自己合并。合并后可在已通过的行或抽屉里点「清理 worktree…」，确认后删除本地 worktree、本地分支和远端 `fix/bug-<id>` 分支（MR 记录与日志保留）；「已通过」页签顶部还提供「清理全部 worktree（N）」，可一次清理当前列表里所有仍保留 worktree 的已通过 bug。时间线里超过 500 字的节点会先折叠，点「展开全部」才渲染全文。

## 环境要求

- DeepSeek Harness `0.4.0-rc.1` 或之后的 `0.4.x`。
- Node.js `>=22.19.0`、pnpm `11.5.1`、Git，以及 `PATH` 中的 Python（Trellis 会用到）。
- 初始化过 Trellis 的 Git 项目，带 `trellis-start` 技能视图。期望 Trellis CLI `0.6.17`，其他版本只警告。
- 对应 `https://project.feishu.cn/mcp_server/v1` 的飞书项目 MCP Token。
- 有代码库和 MR 权限的云效 PAT，或有目标仓库 `contents: write`、`pull_requests: write` 权限的 GitHub fine-grained PAT。
- 可选：飞书群机器人 Webhook 和签名密钥，用来接收摘要。

目前只验证了 Windows。

## 安装

Bug 医生已发布到 npm：[`feishu-bug-doctor`](https://www.npmjs.com/package/feishu-bug-doctor)，也收录在 [dsh-market](https://github.com/dsh-market/dsh-market) 社区目录。

- **DSH Desktop：** 打开 **插件 → 添加插件**，输入 `feishu-bug-doctor`，然后点 **安装**、**立即启用**。
- **DSH CLI：** 运行 `dsh plugin --profile web add feishu-bug-doctor`（把 `web` 换成你的 profile）。
- **从源码安装：** 执行 `pnpm install && pnpm build:client`，再从 **插件 → 添加插件** 选择仓库目录，或运行 `dsh plugin --profile web add .`。

安装后从左侧导航打开 **Bug 医生**。

默认值在 [`cordis.patch.yml`](cordis.patch.yml) 和 [`src/host/config.js`](src/host/config.js) 里。默认 `dataDir` 指向作者机器上的 Windows 路径，首次运行前请改成你这边可写的目录。

## 配置与使用

打开 **Bug 医生 → 设置**：

1. 填好 **飞书项目 MCP Token** 并验证连接。也可以从全局 MCP 配置导入。默认存进 DSH 凭据库；选择自定义文件时以明文保存。
2. 按项目使用的平台添加 **云效 PAT** 或 **GitHub PAT**，运行一次连接检查。
3. 可选：填 **飞书机器人通知** 的 Webhook 和签名密钥，然后发一条测试消息。
4. 在 **项目** 里点 **关联项目**，选择本地仓库。关联前会先检查 Trellis。
5. 到 **需求与调度** 添加需求（链接、ID 或从飞书加载），选择开发主分支，再配一条或多条触发规则。
6. 等触发时间到，或打开 **缺陷工作台 → 待修复**，点 **刷新待处理**，再对某个 bug 点 **立即诊治**。
7. 自检提示词分三层：**设置 → 自检提示词** 改全局默认；项目卡片里的 **自检提示词 → 设置** 可覆盖本项目（保存到项目根 `.doctor/self-check.md`，不会自动加入 `.gitignore`，是否提交由你决定）；**手动诊治**弹窗默认取项目当前生效值，**返工**和**中断续修**弹窗默认沿用该 bug 上一次保存的自检提示词，修改后成为下一轮的默认值；夜间任务不弹窗，使用项目当前生效值并写入该 bug 的快照。

记得在项目里设置 **状态名映射**。拉单入口默认是「待处理」，验收通过后按配置的两个目标状态依次流转。

插件会写这些地方：

- `<项目>/.doctor-log/`：验收记录（会自动加入 `.gitignore`）。
- `<项目>/.doctor/self-check.md`：项目自检提示词，只在你为该项目保存过覆盖版本后存在；不自动加入 `.gitignore`，也不自动提交。
- `<dataDir>/`：注册表、运行历史、锁和下载的附件。
- `<dataDir>/feedback/<bugId>/`：验收不通过 / 补充说明随反馈上传的附件；元数据存进 bug 快照，文件保留下来供返工和自动重试复用。
- `<项目父目录>/.fbd-worktrees/`：缺陷和验收 worktree，清理前会一直保留。

## 界面语言

界面支持 **简体中文** 和 **English**。在 DSH 里，点 Bug 医生里的语言按钮，或改 **设置 → 通用 → 语言**，插件会跟随 DSH 的当前语言并立即切换。

独立预览（`pnpm dev`）里也能用同一个按钮，或在地址中加 `/?lang=en`、`/?lang=zh`。预览会把选择记在浏览器本地存储里。

## 外观与主题

界面支持 **浅色 / 深色 / 跟随系统**，使用 DSH 自身的主题偏好（**设置 → 通用 → 外观**）。Bug 医生页头的主题菜单会同步修改这个偏好；独立预览可用 `/?theme=light|dark|system` 或同一菜单。

改色前请先读 [DESIGN.md](DESIGN.md)，并修改 `src/client/styles/artideck-tokens.css` 的语义 token；不要在组件里写死色值。

**提交标题附带需求 ID** 默认开启，可在 **设置 → 诊治默认值** 关闭。关闭后，修复提交和验收合并提交都不再要求、也不会补 `[需求id]` 后缀；提交格式仍是 `fix(<scope>): <描述>`（并保留 `Co-Authored-By` 尾注）。

## 边界

- 验收分支只存在于本地。Bug 医生不会推送它，也不会创建汇总 MR；单个 bug 的 MR/PR 同样要你手动合并。
- 源码修改只发生在插件管理的 worktree 中。在 worktree 之外，只会写项目根的 `.doctor-log/`、你主动保存的项目自检 `.doctor/self-check.md`，以及 `dataDir` 下的文件。
- 对飞书的写操作很克制：验收时只按项目配置的状态名推进缺陷状态。
- 凭证留在本机，错误信息会脱敏。不要把 Token 或 Webhook 密钥写进 issue 或日志。
- 现在还是早期候选版。无人值守前，请先在低风险项目上验证。

## 开发

```bash
pnpm install
pnpm dev          # 使用模拟数据的独立界面预览 —— http://127.0.0.1:4173
pnpm test         # Vitest：Host 与单元测试
pnpm typecheck
pnpm gate         # 格式、lint、类型检查、测试、Client 与 Storybook 构建
pnpm verify       # gate + Playwright 端到端测试
```

Host 侧是 `src/host/` 下的纯 ESM JavaScript。界面在 `src/client/`，用 React 19 + TypeScript；界面文案集中在 `src/client/i18n/messages.ts`。

完整开发流程和 PR 检查项见 [贡献指南](CONTRIBUTING.zh-CN.md)，发布流程见 [RELEASE.zh-CN.md](RELEASE.zh-CN.md)。

## 致谢

`src/client/components/liquid-glass/` 下的玻璃控件来自 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) v4.0.7（MIT 许可证，逐字节原样引入）。修改时请把它当第三方代码看待。

## 许可证

[MIT](LICENSE) © 2026 baiwusanyu-c
