import { defineConfig } from 'bumpp';

/**
 * Local release entry point: `pnpm release` (or `pnpm release:rc|patch|minor|major`).
 *
 * bumpp bumps `package.json`, then runs `release:verify` (no tag mismatch can be committed),
 * creates `chore(release): v<version>` and the annotated tag `v<version>`, and pushes both to
 * origin. Pushing the tag triggers `.github/workflows/release.yml`, which runs the tests,
 * builds and packs the plugin, publishes to npm, updates CHANGELOG.md / the GitHub Release and
 * keeps the dsh-market catalog entry in sync.
 *
 * bumpp 12 does not check the working tree in a normal bump, so `release:verify` refuses one
 * that has changes other than the package.json bump it just made; the release commit only
 * carries `package.json`.
 */
export default defineConfig({
  files: ['package.json'],
  release: 'prompt',
  preid: 'rc',
  confirm: true,
  noGitCheck: false,
  push: true,
  commit: 'chore(release): v{version}',
  tag: 'v{version}',
  execute: 'pnpm run release:verify',
});
