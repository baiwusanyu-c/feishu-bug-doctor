# 发布 Bug 医生

[English](RELEASE.md) | 简体中文

Bug 医生既是一个 npm 包，也是一个 DeepSeek Harness（DSH）bundle。本页说明打包方式、一次性
仓库配置，以及 `pnpm release` 推送 tag 之后会发生什么。

## 打包方式

| 组成            | 位置                                                            | 为什么重要                                                                                              |
| --------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| npm 包名        | `package.json` 的 `name` = `feishu-bug-doctor`                  | 它同时是 `cordis.patch.yml` 里 Loader 行的 `name` 与 `dist/client.js` 内的浏览器模块 id，三者必须一致。 |
| DSH bundle 清单 | `dsh.bundle.patch` → `cordis.patch.yml`                         | `dsh plugin add` 只会激活声明了 bundle patch 的包；patch 负责插入 Host 行。                             |
| 浏览器端        | `dsh.client` + `exports["./client"]` → `dist/client.js`         | `scripts/build-client.mjs` 用 Vite 打包，并按 `package.json` 的包名注册模块。                           |
| Host 端         | `index.js` + `src/host/**`                                      | 纯 ESM；`src/host/prompts/*.md` 是运行时文件，所以 `files` 必须包含整个 `src/host`。                    |
| 展示元数据      | `locale/en.json`、`locale/zh.json`、`icon.svg`、`README.md`     | 插件管理器会读取；npm 会自动把 README 打进 tarball。                                                    |
| DSH 兼容性      | `engines.dsh` = `^0.3.0-rc.4`                                   | DSH 在安装与启动时校验。覆盖 0.3.0 预发布与 0.3.x 正式版；未来 0.3.x 的新预发布需要补一条 `             |     | ` 范围。 |
| dsh-market 收录 | `.github/dsh-market/entry.yml`、`screenshots.json`、`assets/**` | awesome-dsh-plugin 每个插件只收一个 YAML 条目；dsh-market 只能安装目录里已收录的插件。                  |
| npm ↔ 仓库映射  | `repository`、`homepage`、`bugs`、`publishConfig`               | 只有 `repository` 指回本仓库，awesome-dsh-plugin 才会把 npm 包与仓库关联起来。                          |

`files` 是严格白名单：`index.js`、`cordis.patch.yml`、`dist/client.js`、`locale/*.json`、
`icon.svg`、`src/host`。`scripts/verify-package.mjs` 会真的跑一次 `npm pack`，按清单核对产物、
拒绝混入的测试/源码/map/压缩包，检查 client 模块 id 与 patch 行名，并生成
`dist/<name>-<version>.tgz` 与 `.sha256`。

## 一次性配置

1. **npm token。** 在 npmjs.com 创建 Access Token（对 `feishu-bug-doctor` 有读写权限的 granular
   token，或 automation token），添加为仓库 Secret `NPM_TOKEN`。首次发布时包还不存在，无法用
   OIDC Trusted Publishing，必须先有 token。发布成功后，可在 npmjs.com 为该包配置 Trusted
   Publisher（仓库 `baiwusanyu-c/feishu-bug-doctor`、workflow `release.yml`），之后可以移除该
   Secret；workflow 已声明 `id-token: write` 并传入 `--provenance`。
2. **GitHub 仓库。**
   - 添加 topic：`gh repo edit baiwusanyu-c/feishu-bug-doctor --add-topic dsh-plugin`。
   - awesome-dsh-plugin 的自动 gate 还要求仓库创建满 1 天；满 1 天后再提交目录 PR（更早提交的
     PR 会被自动重检，也可以重跑 `dsh-market` 任务）。
   - changelog 任务会用 job 级 `contents: write` 把 `docs(changelog): v<version>` 提交推到
     `main`。若 `main` 有分支保护，请允许 GitHub Actions 绕过，否则 workflow 会退化为开一个
     `changelog/v<version>` 的小 PR。
3. **dsh-market（可选 Secret）。** `DSH_MARKET_TOKEN` 需要带 `public_repo` 的 classic PAT。首次
   尚未收录时，发布 workflow 会用它向 awesome-dsh-plugin 提收录 PR。没有该 Secret 也可以：
   本地执行一次 `pnpm run dsh:market:submit`。收录 PR 合并后，npm 的每次新版本会被市场自动
   感知，无需再逐版本提 PR。
4. **目录元数据。** `screenshots.json` 与 `assets/icon-180.png` 会被目录站直接从 `main` 读取，
   普通提交更新即可；图标是 `icon.svg` 的 180px 位图截图（目录不接受 SVG 图标）。

## 本地发版

```bash
git switch main
git pull --ff-only
pnpm install
pnpm run verify   # 或 pnpm run gate；CI 在发布前还会再跑 unit + e2e
pnpm release      # 交互式；或 pnpm release:rc | release:patch | release:minor | release:major
```

`pnpm release` 调用 [bumpp](https://github.com/antfu-collective/bumpp)（配置在 `bump.config.ts`），
一次完成：

1. 升级 `package.json`（例如 `0.0.1-rc.1` → `0.0.1-rc.2`）；
2. 提交前执行 `pnpm run release:verify`：拒绝脏工作区（bumpp 12 自身不做该检查）、校验版本，
   不在 `main` 上时给出警告；
3. 提交 `chore(release): v<version>`，创建 tag `v<version>`，把两者推送到远端。

推送 tag 会触发 `.github/workflows/release.yml`。除非在重跑失败流程，否则不要手工创建或推送
tag；tag 必须指向 `origin/main` 可达的提交。

## 发布 workflow 做什么

```
test（unit + quality + e2e）─┐
preflight（tag == version）──┼─> pack（构建、npm pack、校验）─> publish-npm
                              │                                 ├─> verify-dsh-install
                              │                                 ├─> release-notes
                              │                                 └─> dsh-market
```

| Job                  | 证明 / 做了什么                                                                                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test`               | 复用 `test.yml`：Vitest 单元/Host 测试、typecheck + lint + format 检查、Playwright e2e。                                                                                                  |
| `preflight`          | `scripts/release-verify.mjs --tag … --require-main`：tag 必须等于 `package.json` 版本，且 tag 提交是 `origin/main` 的祖先；输出 `version`、`tag`、`prerelease`、`npm_tag`。               |
| `pack`               | `pnpm run pack:verify` 构建 `dist/client.js`、执行 `npm pack`、校验文件清单与 bundle id，上传 `dist/*.tgz` + `dist/*.sha256` 产物。                                                       |
| `publish-npm`        | `pnpm publish --no-git-checks --access public --provenance --tag latest`；该版本已存在时跳过；随后等待 `npm view` 能解析到它。                                                            |
| `verify-dsh-install` | 安装 `@deepseek-ai/dsh@0.3.0-rc.4`，用临时 `DSH_HOME` 执行 `dsh plugin --profile release-smoke add feishu-bug-doctor@<version>`，并检查 `--dump-config` 中出现组合后的层。                |
| `release-notes`      | `scripts/changelog.mjs` 根据上一个 tag 到当前 tag 的 Conventional Commits 生成章节，更新 `main` 上的 `CHANGELOG.md`（被保护则开 PR），并创建/更新 GitHub Release（正文 + tgz + sha256）。 |
| `dsh-market`         | 尚未收录且配置了 `DSH_MARKET_TOKEN` 时，`scripts/dsh-market.mjs` fork 目录仓库、在分支上新增 `data/plugins/baiwusanyu-c__feishu-bug-doctor.yml` 并开/复用 PR；否则打印提示。              |

## npm dist-tag 策略

包括 `0.0.1-rc.N` 在内，所有版本都有意发布到 **`latest`**：不带版本号的
`dsh plugin add feishu-bug-doctor` 与 dsh-market 安装的都是 `name@latest`，目录的 npm 探测也读取
`dist-tags.latest`。若以后在稳定版之后发 rc 且不想覆盖 `latest`，请同时修改
`scripts/release-verify.mjs` 的 `npmDistTag()` 与安装文档。想马上试用刚发布的版本，请写明版本号
（pnpm 默认会等待发布满 24 小时）：

```bash
dsh plugin --profile web add feishu-bug-doctor@0.0.1-rc.1
```

## 安装构建产物

- **DSH：** Desktop 里 **插件 → 添加插件** 输入 `feishu-bug-doctor`；CLI 用 `dsh plugin --profile web add feishu-bug-doctor`。
- **dsh-market：** 安装 dsh-market 插件后，**插件 → 插件市场** 搜索 **Bug 医生**。
- **Tarball（任意 profile）：** `dsh plugin --profile web add ./dist/feishu-bug-doctor-0.0.1-rc.1.tgz`。

## 本地验证（不发布）

```bash
pnpm run pack:verify                     # 构建 + npm pack + tarball 断言
pnpm run changelog                       # 预览上一个 tag 以来的变更（仅 stdout）
pnpm run dsh:market:check                # 目录是否已收录
node scripts/release-verify.mjs --tag v0.0.1-rc.1   # tag 与版本一致性（需 tag 已存在）
```

想做一次真正的 DSH 安装验证而不影响主 profile，可把 `DSH_HOME` 指向临时目录再装 tarball：

```bash
export DSH_HOME="$(mktemp -d)"
dsh plugin --profile smoke add ./dist/feishu-bug-doctor-0.0.1-rc.1.tgz
dsh --profile smoke --dump-config | grep feishu-bug-doctor
```

## 失败时怎么办

- 在对应 tag 的 workflow run 里 **Re-run failed jobs**。发布步骤会跳过 npm 上已存在的版本，
  changelog 会替换自己生成的章节而不是重复追加，GitHub Release 会更新既有 release，
  dsh-market 会复用已有 PR。
- 不要删除并重发同一个 npm 版本，直接升级到新版本。
- `CHANGELOG.md` 由 Conventional Commits 生成（类型见 `CONTRIBUTING.zh-CN.md`）；不要手改某个发布
  章节，修正提交历史后重跑 workflow。
- tag 不在 `origin/main` 可达范围时，`preflight` 会在任何发布动作前失败。

## 依赖更新

`pnpm run deps:check` 运行 [taze](https://github.com/antfu/taze)，`pnpm run deps:update` 写入
major 更新。之后执行 `pnpm install`，审阅 lockfile diff，走正常 PR 流程；不要在 CI 里跑 taze。
