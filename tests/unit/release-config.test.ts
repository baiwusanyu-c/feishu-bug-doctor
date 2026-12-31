import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const testWorkflow = parseYaml(read('.github/workflows/test.yml'));
const releaseWorkflow = parseYaml(read('.github/workflows/release.yml'));
const pkg = JSON.parse(read('package.json'));

type Step = {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
};
const stepsOf = (job: { steps?: Step[] }): Step[] => job.steps ?? [];
const runText = (job: { steps?: Step[] }): string =>
  stepsOf(job)
    .map((step) => step.run ?? '')
    .join('\n');

describe('GitHub test workflow', () => {
  it('runs for PRs into main, pushes to main (merged PRs) and as a reusable workflow', () => {
    expect(testWorkflow.on.push.branches).toContain('main');
    expect(testWorkflow.on.pull_request.branches).toContain('main');
    expect(testWorkflow.on).toHaveProperty('workflow_call');
    expect(testWorkflow.permissions).toEqual({ contents: 'read' });
  });

  it('runs unit tests, quality checks and Playwright e2e on install + build prerequisites', () => {
    expect(runText(testWorkflow.jobs.unit)).toContain('pnpm run test:unit');
    expect(runText(testWorkflow.jobs.unit)).toContain('pnpm install --frozen-lockfile');
    expect(runText(testWorkflow.jobs.quality)).toContain('pnpm run typecheck');
    expect(runText(testWorkflow.jobs.quality)).toContain('pnpm run lint');
    expect(runText(testWorkflow.jobs.quality)).toContain('pnpm run format:check');
    const e2e = testWorkflow.jobs.e2e;
    const shards: unknown[] = e2e.strategy?.matrix?.shard ?? [];
    expect(shards.length).toBeGreaterThan(1);
    expect(e2e.strategy?.['fail-fast']).toBe(false);
    // Direct binary, not `pnpm run test:e2e -- --shard=...`: on Linux the latter forwards
    // the `--` too, so Playwright ignores --shard and every shard runs the whole suite.
    expect(runText(e2e)).toContain(`pnpm exec playwright test --shard=\${{ matrix.shard }}/${shards.length}`);
    expect(runText(e2e)).not.toContain('test:e2e -- --shard=');
    expect(e2e.name).toContain(`\${{ matrix.shard }}/${shards.length}`);
    expect(runText(testWorkflow.jobs.e2e)).toContain('playwright install --with-deps chromium');
    const report = stepsOf(e2e).find((step) => step.uses === 'actions/upload-artifact@v7');
    expect(report?.with?.name).toContain('matrix.shard');
    for (const job of ['unit', 'quality', 'e2e']) {
      const uses = stepsOf(testWorkflow.jobs[job]).map((step) => step.uses ?? '');
      expect(uses).toContain('actions/checkout@v7');
      expect(uses).toContain('pnpm/action-setup@v6');
      expect(uses).toContain('actions/setup-node@v7');
    }
  });
});

describe('GitHub release workflow', () => {
  it('triggers only on v* tags and reuses the test workflow', () => {
    expect(releaseWorkflow.on.push.tags).toEqual(['v*']);
    expect(releaseWorkflow.jobs.test.uses).toBe('./.github/workflows/test.yml');
  });

  it('verifies the tag against package.json and main before building', () => {
    const preflight = releaseWorkflow.jobs.preflight;
    expect(runText(preflight)).toContain('scripts/release-verify.mjs');
    expect(runText(preflight)).toContain('--require-main');
    expect(runText(preflight)).toContain('--github-output');
    expect(preflight.outputs.version).toContain('steps.verify.outputs.version');
    expect(preflight.outputs.npm_tag).toContain('steps.verify.outputs.npm_tag');
    expect(releaseWorkflow.jobs.pack.needs).toEqual(expect.arrayContaining(['test', 'preflight']));
  });

  it('builds and validates the tarball, then publishes it to npm with provenance', () => {
    expect(runText(releaseWorkflow.jobs.pack)).toContain('pnpm run pack:verify');
    const upload = stepsOf(releaseWorkflow.jobs.pack).find((step) => step.uses === 'actions/upload-artifact@v7');
    expect(upload?.with?.path).toContain('dist/*.tgz');
    expect(upload?.with?.path).toContain('dist/*.sha256');

    const publish = releaseWorkflow.jobs['publish-npm'];
    expect(publish.needs).toEqual(expect.arrayContaining(['preflight', 'pack']));
    expect(publish.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
    const publishStep = stepsOf(publish).find((step) => step.run?.includes('pnpm publish'));
    expect(publishStep?.run).toContain('pnpm publish --no-git-checks --access public --provenance');
    expect(publishStep?.run).toContain('needs.preflight.outputs.npm_tag');
    expect(publishStep?.env?.NODE_AUTH_TOKEN).toContain('secrets.NPM_TOKEN');
    expect(runText(publish)).toContain('npm view "feishu-bug-doctor@${VERSION}" version');
  });

  it('updates CHANGELOG.md on main and creates the GitHub Release with the tarball', () => {
    const release = releaseWorkflow.jobs['release-notes'];
    expect(release.needs).toEqual(expect.arrayContaining(['preflight', 'pack', 'publish-npm']));
    expect(release.permissions).toEqual({ contents: 'write' });
    const text = runText(release);
    expect(text).toContain('scripts/changelog.mjs');
    expect(text).toContain('--write');
    expect(text).toContain('--notes');
    expect(text).toContain('git push origin HEAD:main');
    expect(text).toContain('gh release create');
    expect(text).toContain('gh release edit');
    expect(text).toContain('gh pr create');
  });

  it('verifies a real `dsh plugin add` against the published version and syncs dsh-market', () => {
    const dsh = releaseWorkflow.jobs['verify-dsh-install'];
    expect(dsh.needs).toEqual(expect.arrayContaining(['preflight', 'publish-npm']));
    const dshText = runText(dsh);
    expect(dshText).toContain('npm install --global @deepseek-ai/dsh@0.4.0-rc.1');
    expect(dshText).toContain('dsh plugin --profile release-smoke add "feishu-bug-doctor@${VERSION}"');
    expect(dshText).toContain('dsh --profile release-smoke --dump-config');

    const market = releaseWorkflow.jobs['dsh-market'];
    expect(market.needs).toEqual(expect.arrayContaining(['preflight', 'publish-npm']));
    expect(runText(market)).toContain('scripts/dsh-market.mjs submit');
    expect(stepsOf(market).some((step) => step.env?.DSH_MARKET_TOKEN)).toBe(true);
  });
});

describe('local release tooling', () => {
  it('wires bumpp, taze and the release scripts into package.json', () => {
    expect(pkg.scripts.release).toBe('bumpp');
    expect(pkg.scripts['release:rc']).toContain('--release prerelease');
    expect(pkg.scripts['deps:check']).toBe('taze');
    expect(pkg.scripts['deps:update']).toContain('taze major -w');
    expect(pkg.scripts['dsh:market:check']).toContain('dsh-market.mjs status');
    expect(pkg.scripts['dsh:market:submit']).toContain('dsh-market.mjs submit');
    expect(pkg.devDependencies.bumpp).toBe('12.3.0');
    expect(pkg.devDependencies.taze).toBe('21.4.0');
  });

  it('configures bumpp to commit, tag and push v{version} after release:verify passes', () => {
    const config = read('bump.config.ts');
    expect(config).toContain("commit: 'chore(release): v{version}'");
    expect(config).toContain("tag: 'v{version}'");
    expect(config).toContain('push: true');
    expect(config).toContain("execute: 'pnpm run release:verify'");
  });

  it('ships the dsh-market metadata files referenced by the catalog entry', () => {
    const screenshots = JSON.parse(read('screenshots.json')) as string[];
    expect(screenshots.length).toBeGreaterThanOrEqual(1);
    expect(screenshots.length).toBeLessThanOrEqual(8);
    for (const screenshot of screenshots) {
      expect(screenshot.startsWith('/')).toBe(false);
      expect(screenshot).not.toContain('..');
      expect(existsSync(path.join(ROOT, screenshot)), `${screenshot} must exist`).toBe(true);
    }
    const icon = readFileSync(path.join(ROOT, 'assets/icon-180.png'));
    expect(icon.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    // The market card renders this raster at ~96px; the DSH icon resource is the SVG the
    // catalog icon is generated from. Both must be square and the SVG must stay under the
    // plugin-manager icon limit (256 KiB).
    expect(icon.readUInt32BE(16)).toBe(180);
    expect(icon.readUInt32BE(20)).toBe(180);
    const svg = read('icon.svg');
    expect(svg).toContain('<svg');
    expect(Buffer.byteLength(svg, 'utf8')).toBeLessThanOrEqual(256 * 1024);
    expect(existsSync(path.join(ROOT, '.github/dsh-market/entry.yml'))).toBe(true);
  });
});
