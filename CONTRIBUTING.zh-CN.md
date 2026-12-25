# 参与贡献 Bug 医生

[English](CONTRIBUTING.md) | 简体中文

欢迎报告缺陷、补测试、改文档，也欢迎小而明确的代码改动。

## 先看这里

- 提 issue 前先搜索有没有同类问题。报告 bug 时写清插件版本、DSH 和 Node 版本、系统、复现步骤和实际结果；界面截图或运行日志会很有帮助。
- 贴日志前先删掉 Token、Webhook URL、Cookie 和私有仓库信息。
- 较大的改动或新增外部平台接入，请先开 issue 讨论方案。小修复和文档修改可以直接提 PR。

## 本地开发

需要 Node.js `>=22.19.0`、pnpm `11.5.1` 和 Git。要在 DSH 里验证才需要装 DSH；大部分 Host 逻辑和界面测试不依赖它。

```bash
git clone https://github.com/baiwusanyu-c/feishu-bug-doctor.git
cd feishu-bug-doctor
pnpm install
```

`pnpm install` 会顺带安装 git hooks。没有装上时运行 `pnpm run hooks:install`。linked worktree 和主 checkout 共用 hooks，所以那边会跳过安装。

| 命令                                | 作用                                                      |
| ----------------------------------- | --------------------------------------------------------- |
| `pnpm dev`                          | 在 `http://127.0.0.1:4173` 启动带模拟数据的独立预览       |
| `pnpm storybook`                    | 在 `http://127.0.0.1:6006` 看组件故事                     |
| `pnpm test`                         | Vitest：Host 与单元测试                                   |
| `pnpm test:e2e`                     | Playwright 测试（会自己启动预览服务）                     |
| `pnpm lint` / `pnpm typecheck`      | ESLint 与 TypeScript 检查                                 |
| `pnpm format` / `pnpm format:check` | 用 Prettier 写入 / 检查格式                               |
| `pnpm build:client`                 | 生成 DSH 使用的 `dist/client.js`                          |
| `pnpm gate`                         | 格式、lint、类型检查、测试，以及 Client 和 Storybook 构建 |
| `pnpm verify`                       | `gate` 加 Playwright 测试                                 |
| `pnpm pack:verify`                  | 构建并校验 npm tarball 的内容                             |

提 PR 前先跑 `pnpm gate`。改动涉及界面时再跑 `pnpm verify`；改了 manifest、构建或发布文件时跑 `pnpm pack:verify`。Windows 上 Playwright 默认用已安装的 Chrome；想改用它自带的 Chromium，设置 `PW_CHANNEL=chromium`（先执行 `pnpm exec playwright install chromium`）。

## 代码与测试

- `src/host/` 是纯 ESM JavaScript 的 DSH Host 代码；`src/client/` 是 React 19 + TypeScript 界面。测试分别在 `tests/host/`、`tests/unit/`、`tests/scripts/` 和 `tests/e2e/`。
- 改动尽量聚焦，沿用周围的写法。格式交给 Prettier（2 空格、单引号、尾随逗号、LF）。
- 行为改动要有测试。修 bug 先写一个能复现问题的失败测试；纯文案或样式改动可以用 story 或一条针对性的 E2E 覆盖。
- 测试里不要调用真实的飞书、云效、GitHub 或 Webhook 接口，用 fake 和 fixture。
- 不要提交生成物（`dist/`、`storybook-static/`、`playwright-report/`、`test-results/`）。修改 `.doctor-log` 结构时只加字段，保持向后兼容。
- `src/client/components/liquid-glass/` 是从 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) 引入的 MIT 代码。不要重排格式，也不要动引擎和 shader；需要改外观时用公开 props、`className` 或 `--glass-tint`。引擎问题请先反馈上游。

## 界面文案与语言

界面支持中英文。文案在 `src/client/i18n/messages.ts`：中文原文就是键，`en` 放英文翻译。新增文案时一次补齐两种语言；需要区分英文单复数时用 `tp()`。不要在组件里另写一份界面文字。

DSH 里使用共享的 locale 服务，跟随当前语言切换。独立预览可以用界面上的语言按钮，或在地址里加 `/?lang=en`、`/?lang=zh`。`tests/e2e/i18n.spec.ts` 覆盖了切换和英文界面。

## 提交信息

`pnpm install` 会装好 `commit-msg` hook，标题格式如下：

```text
<type>(<scope>): <subject>
```

`<scope>` 可省略。允许的类型有 `feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`、`types`、`wip`、`release`、`update`、`dx`、`workflow`。标题控制在 50 个字符以内，例如 `fix(host): reuse worktree on rework`。

## Pull Request

- 用几句话说明问题和解决方式。
- 新功能补测试，修 bug 补回归测试。
- 跑过 `pnpm gate`；相关时也跑 `pnpm verify` 和 `pnpm pack:verify`。
- 行为或配置变了，记得同步更新中英文 README 和其他面向用户的文档。
- 检查改动里没有密钥、私有数据或生成物。

维护者用 `pnpm release` 发版，完整流程见 [RELEASE.zh-CN.md](RELEASE.zh-CN.md)。

## 安全问题

不要在公开 issue 里贴可利用细节、有效 Token 或私有仓库信息。仓库启用了 GitHub 私密漏洞报告时请走该入口；否则在 GitHub 上私下联系维护者。

## 许可证

提交贡献即表示你同意以本项目的 [MIT 许可证](LICENSE) 发布这些改动。
