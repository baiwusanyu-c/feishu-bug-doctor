# Releasing Bug doctor

English | [简体中文](RELEASE.zh-CN.md)

Bug doctor is both an npm package and a DeepSeek Harness (DSH) bundle. This page explains how
the package is put together, the one-time repository setup, and what happens after
`pnpm release` pushes a tag.

## How packaging works

| Piece               | Where it lives                                                  | Why it matters                                                                                                                         |
| ------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| npm name            | `package.json` `name` = `feishu-bug-doctor`                     | It is also the Loader row name in `cordis.patch.yml` and the browser module id inside `dist/client.js`; all three must stay equal.     |
| DSH bundle manifest | `dsh.bundle.patch` → `cordis.patch.yml`                         | `dsh plugin add` only activates a package that declares a bundle patch; the patch inserts the Host row.                                |
| Browser half        | `dsh.client` + `exports["./client"]` → `dist/client.js`         | `scripts/build-client.mjs` builds the Vite bundle and registers it under the package name from `package.json`.                         |
| Host half           | `index.js` + `src/host/**`                                      | Shipped as plain ESM; `src/host/prompts/*.md` are runtime files, so `files` must include all of `src/host`.                            |
| Display metadata    | `locale/en.json`, `locale/zh.json`, `icon.svg`, `README.md`     | Read by Plugin Manager; npm always includes the README in the tarball.                                                                 |
| DSH compatibility   | `engines.dsh` = `^0.3.0-rc.4`                                   | DSH checks it at install and boot. It covers 0.3.0 prereleases and 0.3.x stable; a future 0.3.x prerelease needs another range branch. |
| dsh-market listing  | `.github/dsh-market/entry.yml`, `screenshots.json`, `assets/**` | awesome-dsh-plugin accepts one YAML entry per plugin; dsh-market installs only catalogued plugins.                                     |
| npm ↔ repo mapping  | `repository`, `homepage`, `bugs`, `publishConfig`               | awesome-dsh-plugin links an npm package to the repository only when `repository` points back to this repo.                             |

`files` is a strict allow-list: `index.js`, `cordis.patch.yml`, `dist/client.js`, `locale/*.json`,
`icon.svg`, and `src/host`. `scripts/verify-package.mjs` runs `npm pack` and compares the real
tarball against that list, rejects leaked tests/sources/maps/archives, checks the client module
id and the patch row name, and writes `dist/<name>-<version>.tgz` plus a `.sha256` file.

## One-time setup

1. **npm token.** Create the `NPM_TOKEN` repository secret (npmjs.com → Access Tokens; a granular
   token with read/write access to `feishu-bug-doctor`, or an automation token). The very first
   publish cannot use OIDC trusted publishing because the package does not exist yet. After that,
   you may configure a Trusted Publisher for `baiwusanyu-c/feishu-bug-doctor` + `release.yml` on
   npmjs.com and drop the secret; the workflow already sets `id-token: write` and `--provenance`.
2. **GitHub repository.**
   - Add the topic: `gh repo edit baiwusanyu-c/feishu-bug-doctor --add-topic dsh-plugin`.
   - The awesome-dsh-plugin gate also requires the repository to be at least one day old; open the
     catalog PR after that (a PR opened earlier gets re-checked automatically, or re-run the
     `dsh-market` job).
   - The changelog job pushes a `docs(changelog): v<version>` commit to `main` with the job's
     `contents: write` token. If `main` is protected, allow GitHub Actions to bypass the rule or
     the workflow opens a small `changelog/v<version>` pull request instead.
3. **dsh-market (optional secret).** `DSH_MARKET_TOKEN` is a classic PAT with `public_repo`. It
   lets the release workflow open the awesome-dsh-plugin catalog pull request the first time the
   plugin is not listed. Without it, run `pnpm run dsh:market:submit` locally once. After the
   catalog PR is merged, every new npm release is picked up automatically — no per-release PR.
4. **Catalog metadata.** `screenshots.json` and `assets/icon-180.png` are read straight from
   `main` by the catalog/site; update them with a normal commit. The icon is a raster screenshot
   of `icon.svg` at 180 px (the catalog does not accept SVG icons).

## Cut a release

```bash
git switch main
git pull --ff-only
pnpm install
pnpm run verify   # or pnpm run gate; CI runs unit + e2e again before publishing
pnpm release      # interactive; or: pnpm release:rc | release:patch | release:minor | release:major
```

`pnpm release` runs [bumpp](https://github.com/antfu-collective/bumpp) (configuration in
`bump.config.ts`) and, in one step:

1. bumps `package.json` (for example `0.0.1-rc.1` → `0.0.1-rc.2`);
2. runs `pnpm run release:verify` before committing — it refuses a dirty working tree (bumpp 12
   does not check one itself), validates the version and warns when you are not on `main`;
3. commits `chore(release): v<version>`, creates the `v<version>` tag and pushes both.

Pushing the tag starts `.github/workflows/release.yml`. Do not create or push the tag by hand
unless you are reproducing a failed run; the tag must point at a commit reachable from
`origin/main`.

## What the release workflow does

```
test (unit + quality + e2e) ─┐
preflight (tag == version) ──┼─> pack (build, npm pack, validate) ─> publish-npm
                              │                                         ├─> verify-dsh-install
                              │                                         ├─> release-notes
                              │                                         └─> dsh-market
```

| Job                  | What it proves / does                                                                                                                                                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test`               | Calls `test.yml`: Vitest unit/host tests, typecheck + lint + format check, and the Playwright e2e suite.                                                                                                                                      |
| `preflight`          | `scripts/release-verify.mjs --tag … --require-main` — tag equals `package.json` version and the tagged commit is an ancestor of `origin/main`; emits `version`, `tag`, `prerelease`, `npm_tag`.                                               |
| `pack`               | `pnpm run pack:verify` builds `dist/client.js`, runs `npm pack`, validates the file list and bundle id, and uploads `dist/*.tgz` + `dist/*.sha256` as an artifact.                                                                            |
| `publish-npm`        | `pnpm publish --no-git-checks --access public --provenance --tag latest`; skips when that exact version is already on npm; then waits until `npm view` resolves it.                                                                           |
| `verify-dsh-install` | Installs `@deepseek-ai/dsh@0.3.0-rc.4`, runs `dsh plugin --profile release-smoke add feishu-bug-doctor@<version>` into a throwaway `DSH_HOME`, and checks `--dump-config` contains the composed layer.                                        |
| `release-notes`      | `scripts/changelog.mjs` builds the section from Conventional Commits between the previous tag and this tag, updates `CHANGELOG.md` on `main` (or opens a PR), creates/updates the GitHub Release with notes + tgz + checksum.                 |
| `dsh-market`         | If the plugin is not in awesome-dsh-plugin and `DSH_MARKET_TOKEN` is set, `scripts/dsh-market.mjs` forks the catalog, adds `data/plugins/baiwusanyu-c__feishu-bug-doctor.yml` on a branch and opens/reuses the PR; otherwise prints a notice. |

## npm dist-tags

Every release, including `0.0.1-rc.N`, is published under **`latest`** on purpose:
`dsh plugin add feishu-bug-doctor` (no version) and dsh-market both install `name@latest`, and the
catalog's npm probe reads `dist-tags.latest`. If you release an rc after a stable version and do
not want it on `latest`, change `npmDistTag()` in `scripts/release-verify.mjs` together with the
install docs. To test a fresh release immediately, name the version — pnpm holds releases younger
than 24 hours by default:

```bash
dsh plugin --profile web add feishu-bug-doctor@0.0.1-rc.1
```

## Installing what you built

- **DSH:** Desktop → **Plugins → Add plugin** → `feishu-bug-doctor`; CLI → `dsh plugin --profile web add feishu-bug-doctor`.
- **dsh-market:** install the dsh-market plugin, open **Plugins → Plugin Market**, search **Bug doctor**.
- **Tarball (any profile):** `dsh plugin --profile web add ./dist/feishu-bug-doctor-0.0.1-rc.1.tgz`.

## Verify locally without publishing

```bash
pnpm run pack:verify                     # build + npm pack + tarball assertions
pnpm run changelog                       # preview commits since the last tag (stdout only)
pnpm run dsh:market:check                # is the catalog entry live?
node scripts/release-verify.mjs --tag v0.0.1-rc.1   # tag/version consistency (tag must exist)
```

To exercise a real DSH install without touching your main profile, point `DSH_HOME` at a
throwaway directory and install the tarball:

```bash
export DSH_HOME="$(mktemp -d)"
dsh plugin --profile smoke add ./dist/feishu-bug-doctor-0.0.1-rc.1.tgz
dsh --profile smoke --dump-config | grep feishu-bug-doctor
```

## When something fails

- **Re-run the failed jobs** from the tag's workflow run. The publish step skips a version that is
  already on npm; the changelog script replaces its own section instead of duplicating it; the
  GitHub Release step updates an existing release; the dsh-market step reuses an existing PR.
- Never delete and re-publish an npm version — bump a new version instead.
- `CHANGELOG.md` is generated from Conventional Commits (see `CONTRIBUTING.md`); do not hand-edit
  a release section, fix the commit history and re-run the workflow.
- A tag that is not reachable from `origin/main` fails `preflight` before anything is published.

## Dependency updates

`pnpm run deps:check` runs [taze](https://github.com/antfu/taze); `pnpm run deps:update` writes
major updates. Run `pnpm install`, review the lockfile diff, and use the normal PR flow. Do not
run `taze` inside CI.
