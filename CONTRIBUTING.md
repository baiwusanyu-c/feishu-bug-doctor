# Contributing to Bug doctor

English | [简体中文](CONTRIBUTING.zh-CN.md)

Thank you for taking the time to improve Bug doctor. Bug reports, tests, documentation, and focused code changes are all welcome.

## Issues and proposals

- Search existing issues before opening a new one.
- For a bug report, include the plugin version, DSH version, Node.js and pnpm versions, OS, steps to reproduce, expected and actual behavior, and any relevant non-sensitive output. Screenshots from the UI or run timeline are useful.
- **Do not paste access tokens, webhook URLs, cookies, or private repository data.** Redact logs before sharing them.
- For a large change or a new external integration, open an issue first so the scope can be agreed before you write code. Small fixes and documentation updates can go straight to a pull request.

## Local development

Requirements: Node.js `>=22.19.0`, pnpm `11.5.1`, and Git. A DSH installation is needed to exercise the plugin inside the host; most host logic and UI work can be tested without it.

```bash
git clone https://github.com/baiwusanyu-c/feishu-bug-doctor.git
cd feishu-bug-doctor
pnpm install
```

`pnpm install` runs the `prepare` script and installs the `simple-git-hooks` hooks. If they are missing, run `pnpm run hooks:install`. In a linked Git worktree the installer is skipped: Git shares one hooks directory with the main checkout.

| Command                             | What it does                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                          | Standalone UI preview with seeded mock data at `http://127.0.0.1:4173`; it does not touch real projects |
| `pnpm storybook`                    | Component stories at `http://127.0.0.1:6006`                                                            |
| `pnpm test`                         | Vitest: host and unit suites                                                                            |
| `pnpm test:e2e`                     | Playwright end-to-end UI suite; it starts the preview server itself                                     |
| `pnpm lint`                         | ESLint                                                                                                  |
| `pnpm typecheck`                    | TypeScript check, no emit                                                                               |
| `pnpm format` / `pnpm format:check` | Format / verify formatting with Prettier                                                                |
| `pnpm build:client`                 | Build `dist/client.js`, the client bundle loaded by DSH                                                 |
| `pnpm gate`                         | Run format:check, lint, typecheck, tests, and the client and Storybook builds                           |
| `pnpm verify`                       | Run the gate plus the Playwright suite                                                                  |
| `pnpm pack:verify`                  | Build, `npm pack`, validate the tarball contents and write `dist/*.tgz` + `.sha256`                     |
| `pnpm changelog`                    | Preview the changelog section for commits since the last tag                                            |
| `pnpm release`                      | Maintainers: bump with bumpp, commit, tag `v<version>` and push — triggers the release workflow         |
| `pnpm deps:check` / `deps:update`   | Check / update dependencies with taze                                                                   |

E2E runs against `http://127.0.0.1:4173`. On Windows Playwright is configured to use the installed Chrome by default; set `PW_CHANNEL=chromium` to use Playwright's Chromium instead (install it with `pnpm exec playwright install chromium`).

## Project layout and conventions

- `src/host/` contains the DSH Host half in plain ESM JavaScript: service contract, scheduler, runner, phases, log store, and platform clients.
- `src/client/` contains the React 19 + TypeScript UI, its stories, and the standalone preview.
- `tests/host/`, `tests/unit/` and `tests/scripts/` contain Vitest suites; `tests/e2e/` contains Playwright tests.
- `scripts/` contains the client bundle builder, commit-message check, packaging validation, changelog and dsh-market helpers.
- `cordis.patch.yml` declares the DSH bundle and its startup defaults; `bump.config.ts` configures `pnpm release`.
- `.github/workflows/test.yml` runs unit, quality and e2e checks for PRs and pushes to `main`; `release.yml` publishes a `v*` tag.

Keep changes focused. Follow the surrounding code style and run Prettier (2 spaces, single quotes, trailing commas, LF line endings).

For behavior changes, add or update tests. Write a regression test that fails on the old behavior before fixing a bug. Copy and styling changes can be covered by Storybook or a focused end-to-end test instead. Never call real Feishu, Codeup, GitHub, or webhook endpoints from tests — use fakes and fixtures.

Do not edit generated output such as `dist/`, `storybook-static/`, `playwright-report/`, or `test-results/`. Do not commit secrets or personal absolute paths. Keep `.doctor-log` records additive and backward-compatible when changing their schema.

### Liquid Glass components

`src/client/components/liquid-glass/` is a vendored copy of [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) (MIT). Do not change, refactor, or reformat the glass engine and shaders; adjust appearance only through public props, `className`, or `--glass-tint`. The directory is excluded from ESLint and Prettier. Send engine fixes upstream first.

## Commit messages

`pnpm install` installs a `commit-msg` hook that runs `scripts/check-commit-message.mjs`. The message must start with:

```text
<type>(<scope>): <subject>
```

`<scope>` is optional. Accepted types are `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `types`, `wip`, `release`, `update`, `dx`, and `workflow`. Keep the subject short (1–50 characters), for example:

```text
fix(host): reuse worktree on rework
```

You can run the same check manually with `pnpm run commit:check`. Release commits are generated by `pnpm release`; their changelog sections come from these messages.

## Releases

Maintainers cut a release with `pnpm release` (or `pnpm release:rc|patch|minor|major`), which bumps
`package.json`, commits, tags `v<version>` and pushes. The tag starts `.github/workflows/release.yml`:
tests, tarball validation, npm publish, changelog + GitHub Release, dsh-market listing and a real
`dsh plugin add` smoke install. The one-time secrets and the full flow are in
[RELEASE.md](RELEASE.md) ([简体中文](RELEASE.zh-CN.md)).

## Pull request checklist

- [ ] The change is focused and the pull request explains the problem and solution.
- [ ] Behavior changes include tests that failed before the fix.
- [ ] `pnpm gate` passes; `pnpm verify` passes when E2E tests are affected.
- [ ] `pnpm pack:verify` passes when the manifest, bundle, build or files list changes.
- [ ] UI changes include a story and/or before/after screenshots.
- [ ] User-visible docs and both README languages are updated when behavior or configuration changes.
- [ ] No secrets, private data, or generated artifacts are included.

## Security reports

Please do not open a public issue containing a live exploit, token, or private repository details. Use GitHub's private vulnerability reporting for this repository if it is enabled, or contact the maintainer privately via GitHub.

## License

By contributing, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
