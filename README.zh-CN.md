<p>
  <img src="icon.svg" alt="Bug 医生图标" width="96">
</p>

# Bug 医生（feishu-bug-doctor）

**面向飞书项目缺陷的「夜间自动诊治、次日验收」DeepSeek Harness 插件。**

[English](README.md) | 简体中文 | [贡献指南](CONTRIBUTING.zh-CN.md) | [Contributing](CONTRIBUTING.md) | [MIT 许可证](LICENSE)

> **项目状态：** `0.0.1-rc.1` 候选发布版。目前只在 Windows 上开发与验证，行为和配置仍可能调整。建议先在低风险仓库试用，再用于无人值守的自动化流程。

Bug 医生（`feishu-bug-doctor`）把本地 Git 仓库与一个飞书项目（Meego）需求关联起来。它会在计划时间（或在待修复行点击「立即诊治」）拉取分配给你的待处理缺陷，为每个缺陷启动隔离的修复会话，并在第二天早上留下可验收的改动。

## 页面截图

**项目总览**

![Bug 医生项目总览](assets/screenshots/projects.png)

**需求与调度**

![Bug 医生需求与调度](assets/screenshots/requirements.png)

**缺陷工作台**

![Bug 医生缺陷工作台](assets/screenshots/bug-board.png)

**验收抽屉**

![Bug 医生验收抽屉](assets/screenshots/acceptance-drawer.png)

截图均来自独立开发预览（`pnpm dev`），使用内置演示数据。

## 能做什么

- **定时与手动都能跑。** 可为需求配置一条或多条触发规则（每天 01:00、周二/周四 01:00、cron 或 RRULE）；也可以打开待修复池，对单个缺陷点「立即诊治」，无需启动整轮。
- **每个缺陷一个可复用的 worktree。** 分支 `fix/bug-<id>` 从需求配置的开发主分支切出。返工继续复用同一个 worktree，不会重复创建。
- **遵循 Trellis 的修复会话。** DSH agent 会话在 worktree 内运行，按项目的 Trellis 流程实施并自检，通过 `doctor_report` 回传结构化结果。
- **可评审的改动。** 自检通过后，Bug 医生按带需求 id 的提交格式提交，推送分支，并向云效 Codeup 或 GitHub 创建目标为需求 `developmentBranch` 的 MR/PR。
- **本地验收分支。** 已完成的缺陷分支会合并到 `fix/<YYYY-MM-DD>_id_<需求id>`，供次日验收；它不会推送到远端，也不会创建汇总 MR。
- **验收闭环。** 选择「验收通过」会按配置逐级流转飞书状态（默认 待处理 → 处理中 → 待验证）；选择「验收不通过」并填写反馈，会在同一 worktree 内返工；对 `not-completed` 缺陷填写补充说明会触发重试。
- **审计与通知。** 每次尝试都会写入 `.doctor-log/`；也可以配置飞书群机器人接收本轮摘要。

## 一次诊治如何运行

1. **门禁。** 项目必须是已初始化 Trellis 的 Git 仓库：存在 `.trellis/`、可运行的 `.trellis/scripts/task.py`、`trellis-start` 技能视图和 `trellis` CLI。缺少任何硬性门禁条件时，整轮失败，所有缺陷记为 `not_completed` / `trellis_missing`。Trellis 版本不是 `0.6.17` 时只给出警告。
2. **拉单与判定。** Bug 医生向飞书项目查询该需求下分配给你的缺陷，并与 `.doctor-log/` 交叉对照。已忽略、已通过验收、待验收，或已不在配置的「待处理」状态中的缺陷会被跳过；验收不通过及带补充说明的 `not-completed` 缺陷进入返工队列。
3. **Worktree 与修复会话。** 插件创建或复用该缺陷的 worktree，并在其中启动一次 DSH agent 会话。如果无法复现、无法验证或不宜修复，会话会回传 `not_completed`，而不是强行修改代码。
4. **自检。** 默认最多三轮；超出轮次会生成 `self_check_exhausted` 的 `not_completed` 记录。
5. **提交、推送、创建审批。** 提交信息形如 `fix(<scope>): <描述>[<需求id>]`；随后推送分支，并向需求开发主分支创建云效 Codeup 的 MR 或 GitHub 的 PR。PAT 需要具备相应权限。
6. **本地验收分支。** 已完成的缺陷分支会合并进验收分支；无法自动解决的冲突会被跳过并记录在摘要中。
7. **日志与通知。** 每个缺陷在 `.doctor-log/<日期>_id_<需求id>/{completed,not-completed}/bug_id_<bugId>.json` 留下一条 JSON 记录。Bug 医生会把 `.doctor-log/` 加入项目的 `.gitignore`；如已配置，还会发送飞书摘要卡片。

运行结束后，在 **Bug 医生 → 项目 → 运行历史** 查看本轮记录。在验收抽屉里选择「验收通过」或「验收不通过」，再点击「提交验收」。验收结果同时驱动配置的飞书状态流转。MR/PR 仍需你自行合入开发主分支，插件不会自动合并。

## 环境要求

- **DeepSeek Harness（DSH）** `0.3.0-rc.4` 或之后的 `0.3.x`；本包声明 `engines.dsh: ^0.3.0-rc.4`。
- **Node.js** `>=22.19.0`、**pnpm** `11.5.1` 和 **Git**。
- `PATH` 中可用的 **Python**，供 Trellis 的 `.trellis/scripts/task.py` 使用。
- 已初始化 **Trellis** 的 Git 项目，并存在 `trellis-start` 技能视图。期望 `trellis` CLI 版本为 `0.6.17`，其他版本只给出警告。
- 一个 **飞书项目 MCP Token**，对应端点 `https://project.feishu.cn/mcp_server/v1`。
- 如需创建审批：具备代码库与合并请求读写权限的 **云效 Codeup PAT**，或具备目标仓库 `contents: write` 与 `pull_requests: write` 权限的 **GitHub fine-grained PAT**。
- 可选：用于接收摘要的 **飞书群机器人 Webhook** 与签名密钥。

目前只在 Windows 上做过开发和验证，其他平台尚未验证。

## 安装

Bug 医生已发布到 npm：[`feishu-bug-doctor`](https://www.npmjs.com/package/feishu-bug-doctor)，并收录在驱动 [dsh-market](https://github.com/dsh-market/dsh-market) 的社区插件目录中。

- **dsh-market（DSH Desktop 推荐）：** 先安装 [dsh-market](https://github.com/dsh-market/dsh-market) 插件，打开 **插件 → 插件市场**，搜索 **Bug 医生**，点击 **安装**。
- **DSH Desktop：** 打开 **插件 → 添加插件**，输入 `feishu-bug-doctor`，点击 **安装** 后 **立即启用**。
- **DSH CLI：** 运行 `dsh plugin --profile web add feishu-bug-doctor`（把 `web` 换成你的 profile）。pnpm 默认会等待发布满 24 小时；想立刻试用刚发布的版本，可写明版本号：`dsh plugin --profile web add feishu-bug-doctor@0.0.1-rc.1`。
- **从源码安装：** 克隆仓库后执行 `pnpm install && pnpm build:client`，再在 **插件 → 添加插件** 中选择该目录（含 `package.json` 的目录），或运行 `dsh plugin --profile web add .`。

安装完成后，从左侧导航打开 **Bug 医生**。

启动默认值定义在 [`cordis.patch.yml`](cordis.patch.yml) 和 [`src/host/config.js`](src/host/config.js) 中。默认 `dataDir` 指向作者机器上的 Windows 路径，请在首次运行前改为你这台机器上可写的路径：

| 配置项                   | 默认值                                       | 用途                                         |
| ------------------------ | -------------------------------------------- | -------------------------------------------- |
| `dataDir`                | `D:/dsh-default-workspace/feishu-bug-doctor` | 插件注册表、运行记录、缓存和锁文件           |
| `concurrency`            | `5`                                          | 同时处理的缺陷数量上限                       |
| `selfCheckMaxRounds`     | `3`                                          | 自检轮次上限；超出后缺陷记为 `not_completed` |
| `doctorLogDir`           | `.doctor-log`                                | 相对于项目根目录的日志目录                   |
| `timezone`               | `Asia/Shanghai`                              | 触发规则使用的时区                           |
| `feishuMcpEndpoint`      | `https://project.feishu.cn/mcp_server/v1`    | 飞书项目 MCP 端点                            |
| `expectedTrellisVersion` | `0.6.17`                                     | 期望的 Trellis 版本；不一致仅警告            |

## 配置与使用

打开 **Bug 医生 → 设置**：

1. 保存 **飞书项目 MCP Token** 并执行连接检查。若本机已有 MCP 配置，可通过导入操作复制 Token。Token 默认保存在 DSH 凭据库中；也可改选自定义 JSON 文件，但该方式为明文存储。
2. 按项目远端平台添加 **云效 Codeup PAT** 或 **GitHub PAT**，并在同一页面执行平台连接检查。
3. 可选：填写 **飞书群机器人 Webhook** 与签名密钥，并发送测试消息。
4. 添加 **项目**——一个已正确初始化 Trellis 的本地 Git 仓库。为每个需求选择 **开发主分支**；它是 worktree 基线、MR/PR 目标分支，也是验收分支的基线。
5. 通过 URL、需求 id 或飞书待办列表添加 **需求**，然后为需求添加一条或多条 **触发规则**。
6. 让调度器按计划运行；或打开 **待修复** Tab，点击 **刷新待处理**，再对单个缺陷点击 **立即诊治**。

结果与生成文件的位置：

- `<项目>/.doctor-log/` —— 验收记录，适合保留在本地，并已由插件加入 `.gitignore`。
- `<dataDir>/` —— 插件注册表、运行历史、锁文件和下载的缺陷附件。
- `<项目父目录>/.fbd-worktrees/` —— 默认的缺陷与验收 worktree 根目录；在你清理之前，worktree 会一直保留。

## 重要边界

- 验收分支只存在于**本地**。Bug 医生不会推送它，也不会创建汇总 MR；同时不会替你合并单个缺陷的 MR/PR。
- 源码修改与修复提交只发生在插件管理的 worktree 内。worktree 之外，插件只会写入项目根目录的 `.doctor-log/`（及其 `.gitignore` 条目）和 `dataDir` 下的文件。
- 对飞书的写操作有意保持克制：验收通过时，按项目配置的状态名推进缺陷状态。
- 不要把 Token 或 Webhook 密钥写进 issue 或日志。Bug 医生会在错误信息中脱敏，并把凭据存放在仓库之外。
- 当前是候选发布版。建议先在低风险项目验证，再启用无人值守的定时诊治。

## 开发

```bash
pnpm install
pnpm dev              # 使用模拟数据的独立 UI 预览 —— http://127.0.0.1:4173
pnpm storybook        # 组件故事 —— http://127.0.0.1:6006
pnpm test             # Vitest：Host 与单元测试
pnpm test:e2e         # Playwright 端到端测试
pnpm typecheck
pnpm lint
pnpm build:client     # 生成 DSH 使用的 dist/client.js
pnpm gate             # format:check + lint + typecheck + test + Client 与 Storybook 构建
pnpm verify           # gate + e2e
pnpm pack:verify      # 构建、npm pack 并校验可发布的 tarball（dist/*.tgz）
pnpm release          # bumpp：升级版本、提交、打 tag v<version>、推送并触发 GitHub 发布
pnpm deps:check       # taze：检查依赖更新
pnpm changelog       # 预览上一个 tag 以来的 Conventional Commits
```

`src/host/` 是 DSH Host 侧代码，使用纯 ESM JavaScript，包含服务契约、调度器、Runner、门禁、判定逻辑、日志存储与平台客户端。`src/client/` 是 React 19 + TypeScript 界面。`tests/` 包含 Vitest 与 Playwright 测试。`scripts/` 放置 Client bundle 构建、提交信息检查、打包校验、changelog 与 dsh-market 辅助脚本。

欢迎贡献。开发流程与 PR 检查清单见 [贡献指南](CONTRIBUTING.zh-CN.md)（或 [英文版](CONTRIBUTING.md)）。版本如何发布到 npm、收录到 dsh-market，以及如何用 `dsh plugin add` 验证，见 [RELEASE.zh-CN.md](RELEASE.zh-CN.md)（[English](RELEASE.md)）。

## 致谢

`src/client/components/liquid-glass/` 下的玻璃控件来自 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)，保留了上游的 MIT 声明。修改时请把该目录当作第三方 vendored 代码。

## 许可证

[MIT](LICENSE) © 2026 baiwusanyu-c
