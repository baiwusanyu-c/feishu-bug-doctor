# Contributing to Bug doctor

English | [简体中文](CONTRIBUTING.zh-CN.md)

Bug reports, tests, documentation fixes, and small focused patches are welcome.

## Before you start

- Search existing issues first. For a bug report, include the plugin version, DSH and Node versions, your OS, steps to reproduce, and the actual result. Screenshots or run logs help.
- Remove tokens, webhook URLs, cookies, and private repository data before posting logs.
- Open an issue before a large change or a new external integration. Small fixes and docs can go straight to a PR.

## Local setup

You need Node.js `>=22.19.0`, pnpm `11.5.1`, and Git. You only need DSH installed to test inside the host; most host and UI work runs without it.

```bash
git clone https://github.com/baiwusanyu-c/feishu-bug-doctor.git
cd feishu-bug-doctor
pnpm install
```

`pnpm install` also installs the git hooks. If they are missing, run `pnpm run hooks:install`. Linked worktrees share the main checkout's hooks, so the installer skips them.

| Command                             | What it does                                                      |
| ----------------------------------- | ----------------------------------------------------------------- |
| `pnpm dev`                          | Standalone preview with mock data at `http://127.0.0.1:4173`      |
| `pnpm storybook`                    | Component stories at `http://127.0.0.1:6006`                      |
| `pnpm test`                         | Vitest: host and unit suites                                      |
| `pnpm test:e2e`                     | Playwright tests; this starts the preview server                  |
| `pnpm lint` / `pnpm typecheck`      | ESLint and TypeScript                                             |
| `pnpm format` / `pnpm format:check` | Prettier write / check                                            |
| `pnpm build:client`                 | Builds `dist/client.js` for DSH                                   |
| `pnpm gate`                         | Format check, lint, typecheck, tests, client and Storybook builds |
| `pnpm verify`                       | `gate` plus the Playwright suite                                  |
| `pnpm pack:verify`                  | Build, `npm pack`, and validate the tarball contents              |

Run `pnpm gate` before opening a PR. Run `pnpm verify` when your change touches the UI, and `pnpm pack:verify` when you change the manifest, build, or published files. On Windows, Playwright uses the installed Chrome; set `PW_CHANNEL=chromium` to use Playwright's Chromium instead (run `pnpm exec playwright install chromium` once).

## Code and tests

- `src/host/` is the DSH host half in plain ESM JavaScript. `src/client/` is the React 19 + TypeScript UI. Tests live in `tests/host/`, `tests/unit/`, `tests/scripts/`, and `tests/e2e/`.
- Keep changes focused and follow the surrounding style. Prettier handles formatting (2 spaces, single quotes, trailing commas, LF).
- Add or update tests for behavior changes. Reproduce a bug with a failing test first. Copy and visual changes can be covered by a story or a focused E2E test.
- Never call the real Feishu, Codeup, GitHub, or webhook endpoints from tests; use fakes and fixtures.
- Do not edit generated files such as `dist/`, `storybook-static/`, `playwright-report/`, or `test-results/`. Keep `.doctor-log` records additive and backward-compatible.
- `src/client/components/liquid-glass/` is vendored code from [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) (MIT). Do not reformat or change the engine or shaders; change appearance through its public props, `className`, or `--glass-tint`. Send engine fixes upstream first.

## UI copy and language

The UI supports Chinese and English. Copy lives in `src/client/i18n/messages.ts`: the Chinese string is the key and `en` holds its English translation. Add both languages in one change, and use `tp()` for English plural forms. Do not hardcode new interface text in a component.

In DSH the active language comes from the shared locale service. In the preview, use the language switch or add `/?lang=en` / `/?lang=zh` to the URL. The E2E tests in `tests/e2e/i18n.spec.ts` cover switching and English copy.

## Commit messages

`pnpm install` adds a `commit-msg` hook. A subject must match:

```text
<type>(<scope>): <subject>
```

`<scope>` is optional. Accepted types are `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `types`, `wip`, `release`, `update`, `dx`, and `workflow`. Keep the subject under 50 characters.

## Pull requests

- Explain the problem and the proposed fix in a few lines.
- Include tests for new behavior, and a regression test for bug fixes.
- Run `pnpm gate`, plus `pnpm verify` / `pnpm pack:verify` when relevant.
- Update the READMEs (both languages) and other user-facing docs when behavior or configuration changes.
- Check that no secrets, private data, or generated files are included.

Maintainers cut releases with `pnpm release`. See [RELEASE.md](RELEASE.md) for the full flow.

## Security

Do not report a vulnerability in a public issue with an exploitable detail, live token, or private repository content. Use GitHub's private vulnerability reporting if it is enabled, or contact the maintainer privately through GitHub.

## License

By contributing, you agree that your changes are licensed under the [MIT License](LICENSE).
