# 参与贡献 Bug 医生（feishu-bug-doctor）

[English](CONTRIBUTING.md) | 简体中文

感谢你愿意改进 Bug 医生。无论缺陷报告、测试、文档还是聚焦的代码改动，都欢迎提交。

## 提交 Issue 与提案

- 新建 Issue 前，请先搜索是否已有相同问题。
- 报告缺陷时，请附上插件版本、DSH 版本、Node.js 与 pnpm 版本、操作系统、复现步骤、期望结果、实际结果，以及相关的非敏感输出。界面或运行时间线的截图也很有帮助。
- **不要粘贴访问令牌、Webhook URL、Cookie 或私有仓库数据。** 分享日志前请先脱敏。
- 较大的改动或新增外部平台接入，请先开 Issue 讨论范围，再动手实现。小修复与文档修改可以直接提交 PR。

## 本地开发

环境要求：Node.js `>=22.19.0`、pnpm `11.5.1` 和 Git。要在 DSH 宿主内验证插件需要安装 DSH；大部分 Host 逻辑和界面工作不需要 DSH 也能测试。

```bash
git clone https://github.com/baiwusanyu-c/feishu-bug-doctor.git
cd feishu-bug-doctor
pnpm install
```

`pnpm install` 会执行 `prepare` 脚本并安装 `simple-git-hooks` 钩子。如果钩子没有生效，请运行 `pnpm run hooks:install`。在 linked Git worktree 中安装钩子会被跳过：Git 与主 checkout 共享同一份 hooks 目录。

| 命令                                | 作用                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `pnpm dev`                          | 在 `http://127.0.0.1:4173` 启动使用模拟数据的独立 UI 预览，不会触碰真实项目     |
| `pnpm storybook`                    | 在 `http://127.0.0.1:6006` 启动组件故事                                         |
| `pnpm test`                         | Vitest：Host 与单元测试                                                         |
| `pnpm test:e2e`                     | Playwright 端到端界面测试；会自动启动预览服务器                                 |
| `pnpm lint`                         | ESLint                                                                          |
| `pnpm typecheck`                    | TypeScript 类型检查，不产出文件                                                 |
| `pnpm format` / `pnpm format:check` | 使用 Prettier 格式化 / 检查格式                                                 |
| `pnpm build:client`                 | 生成由 DSH 加载的 Client bundle `dist/client.js`                                |
| `pnpm gate`                         | 依次执行 format:check、lint、typecheck、测试，以及 Client 与 Storybook 构建     |
| `pnpm verify`                       | 执行 gate，再运行 Playwright 测试                                               |
| `pnpm pack:verify`                  | 构建、`npm pack`、校验 tarball 内容并写出 `dist/*.tgz` + `.sha256`              |
| `pnpm changelog`                    | 预览上一个 tag 以来的 changelog 章节                                            |
| `pnpm release`                      | 维护者发版：bumpp 升级版本、提交、打 tag `v<version>` 并推送，触发发布 workflow |
| `pnpm deps:check` / `deps:update`   | 用 taze 检查 / 更新依赖                                                         |

E2E 访问 `http://127.0.0.1:4173`。在 Windows 上，Playwright 默认使用已安装的 Chrome；如果要改用 Playwright 自带的 Chromium，请设置 `PW_CHANNEL=chromium`（并先执行 `pnpm exec playwright install chromium` 安装浏览器）。

## 项目结构与约定

- `src/host/` 是 DSH Host 侧代码，使用纯 ESM JavaScript，包含服务契约、调度器、Runner、阶段实现、日志存储与平台客户端。
- `src/client/` 是 React 19 + TypeScript 界面、组件故事与独立预览。
- `tests/host/`、`tests/unit/` 与 `tests/scripts/` 是 Vitest 测试；`tests/e2e/` 是 Playwright 测试。
- `scripts/` 包含 Client bundle 构建、提交信息检查、打包校验、changelog 与 dsh-market 辅助脚本。
- `cordis.patch.yml` 声明 DSH bundle 与启动默认配置；`bump.config.ts` 配置 `pnpm release`。
- `.github/workflows/test.yml` 在 PR 与 push 到 `main` 时跑单元、质量与 e2e 检查；`release.yml` 发布 `v*` tag。

请保持改动聚焦，并遵循周边代码风格：使用 Prettier（2 空格缩进、单引号、尾随逗号、LF 换行）。

行为逻辑的改动需要补充或更新测试。修 bug 时，先写一个在旧代码上会失败的回归测试。纯文案或样式改动可以用 Storybook 或针对性的端到端测试覆盖。测试中不要调用真实的飞书、云效、GitHub 或 Webhook 端点，请使用 fake 和 fixture。

不要提交或手工修改生成物（如 `dist/`、`storybook-static/`、`playwright-report/`、`test-results/`），也不要提交密钥或个人绝对路径。修改 `.doctor-log` 的 schema 时，保持向后兼容，只增量加字段。

### Liquid Glass 组件

`src/client/components/liquid-glass/` 是从 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)（MIT）原样引入的第三方代码。不要修改、重构或重排玻璃引擎与 shader；只通过公开 props、`className` 或 `--glass-tint` 调整样式。该目录已被 ESLint 与 Prettier 忽略。引擎问题请先反馈给上游。

## 提交信息

`pnpm install` 会安装 `commit-msg` 钩子，执行 `scripts/check-commit-message.mjs`。提交信息需要以下列格式开头：

```text
<type>(<scope>): <subject>
```

`<scope>` 可省略。可接受的类型包括 `feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`、`types`、`wip`、`release`、`update`、`dx` 和 `workflow`。subject 请保持简短（1–50 个字符），例如：

```text
fix(host): reuse worktree on rework
```

可以运行 `pnpm run commit:check` 手动执行同样的检查。发布提交由 `pnpm release` 生成；changelog 章节也正是从这些提交信息归纳而来。

## 发布

维护者执行 `pnpm release`（或 `pnpm release:rc|patch|minor|major`）发版：升级 `package.json`、提交、
打 `v<version>` tag 并推送。tag 会触发 `.github/workflows/release.yml`：测试、tarball 校验、npm
发布、changelog + GitHub Release、dsh-market 收录，以及一次真实的 `dsh plugin add` 冒烟安装。一次
性 Secret 与完整流程见 [RELEASE.zh-CN.md](RELEASE.zh-CN.md)（[English](RELEASE.md)）。

## Pull Request 检查清单

- [ ] 改动聚焦，PR 中说明了问题与解决方案。
- [ ] 行为改动配有测试，且这些测试在修复前会失败。
- [ ] `pnpm gate` 通过；涉及 E2E 时，`pnpm verify` 也通过。
- [ ] 改动清单、bundle、构建或 `files` 时，`pnpm pack:verify` 通过。
- [ ] 界面改动附有 Storybook 故事和/或前后对比截图。
- [ ] 行为或配置变化时，同步更新了面向用户的文档和两种语言的 README。
- [ ] 没有包含密钥、私有数据或生成物。

## 安全报告

请勿在公开 Issue 中附带可利用细节、有效 Token 或私有仓库信息。若本仓库启用了 GitHub 的私密漏洞报告功能，请使用该功能；否则请通过 GitHub 私下联系维护者。

## 许可证

你提交贡献，即表示同意以本项目的 [MIT 许可证](LICENSE) 发布该贡献。
