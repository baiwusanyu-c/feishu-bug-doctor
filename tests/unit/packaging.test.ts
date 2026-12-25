import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const pkg = JSON.parse(read('package.json'));

describe('packaging identity', () => {
  it('publishes under a public npm identity instead of the local placeholder', () => {
    expect(pkg.name).toBe('feishu-bug-doctor');
    expect(pkg.private).not.toBe(true);
    expect(pkg.publishConfig).toMatchObject({
      access: 'public',
      provenance: true,
      registry: 'https://registry.npmjs.org/',
    });
    // The awesome-dsh-plugin npm probe links an npm package to a repository only through this field.
    expect(pkg.repository?.url).toContain('github.com/baiwusanyu-c/feishu-bug-doctor');
    expect(pkg.keywords).toContain('dsh-plugin');
  });

  it('keeps the package.json name in sync with the cordis patch row that inserts the host plugin', () => {
    expect(typeof pkg.name).toBe('string');
    expect(pkg.name?.trim()).toBeTruthy();
    // Loader resolves this row's module by package specifier; clientModules only accepts the
    // manifest whose name equals that specifier. A rename must update both together.
    const patch = read('cordis.patch.yml');
    const rowName = patch.match(/^\s*name:\s*['"]?([^'"\s]+)['"]?\s*$/m)?.[1];
    expect(rowName).toBe(pkg.name);
  });

  it('declares a DSH bundle and web client whose entry points are shipped', () => {
    expect(pkg.dsh?.bundle?.patch).toBe('./cordis.patch.yml');
    expect(existsSync(path.join(ROOT, pkg.dsh.bundle.patch))).toBe(true);
    expect(pkg.dsh?.client?.platform).toBe('web');
    expect(pkg.dsh?.client?.inject).toEqual([
      '@deepseek-ai/dsh-client-ui-layout',
      '@deepseek-ai/dsh-client-ui-sidebar',
      '@deepseek-ai/dsh-client-ui-workspace',
      '@deepseek-ai/dsh-client-locale',
      '@deepseek-ai/dsh-client-ui-theme',
    ]);
    expect(pkg.main).toBe('index.js');
    expect(pkg.exports['.']).toBe('./index.js');
    expect(pkg.exports['./client']).toBe('./dist/client.js');
    expect(pkg.exports['./icon']).toBe('./icon.svg');
    expect(pkg.exports['./locale/*.json']).toBe('./locale/*.json');
    expect(pkg.engines?.dsh).toBe('^0.3.0-rc.4');
  });

  it('ships every runtime file through files[] and drops directories that do not exist', () => {
    const files: string[] = pkg.files;
    for (const required of [
      'index.js',
      'cordis.patch.yml',
      'dist/client.js',
      'locale/*.json',
      'icon.svg',
      'src/host',
    ]) {
      expect(files).toContain(required);
    }
    for (const entry of files) {
      // dist/client.js is a build output produced by `prepack`; `pnpm run pack:verify` checks
      // that the real tarball contains it. It does not exist yet on a clean CI checkout when
      // unit tests run before any build.
      if (entry === 'dist/client.js') continue;
      // A glob such as locale/*.json is valid when its directory exists.
      const probe = entry.includes('*') ? path.join(ROOT, path.dirname(entry)) : path.join(ROOT, entry);
      expect(existsSync(probe), `files[] entry "${entry}" must resolve to a real path`).toBe(true);
    }
    expect(files).not.toContain('docs');
    expect(files).not.toContain('src/shared');
    expect(files).not.toContain('src/client/styles');
  });

  it('derives the browser module id from package.json instead of a hardcoded @local name', () => {
    const buildScript = read('scripts/build-client.mjs');
    expect(buildScript).toContain('package.json');
    expect(buildScript).not.toMatch(/const PACKAGE_NAME = ['"]@local\/feishu-bug-doctor['"]/);
    expect(buildScript).toContain('JSON.stringify(PACKAGE_NAME)');
  });

  it('leaves no old @local identity in the files that reach the published bundle', () => {
    for (const file of ['package.json', 'cordis.patch.yml', 'scripts/build-client.mjs', 'vite.client.config.ts']) {
      expect(read(file), `${file} still mentions @local/`).not.toContain('@local/');
    }
  });

  it('keeps the release tooling wired into package scripts', () => {
    expect(pkg.scripts.release).toBe('bumpp');
    expect(pkg.scripts.prepack).toBe('pnpm run build:client');
    expect(pkg.scripts['release:verify']).toBe('node scripts/release-verify.mjs');
    expect(pkg.scripts['pack:verify']).toBe('node scripts/verify-package.mjs');
    expect(pkg.scripts['deps:check']).toBe('taze');
    expect(pkg.scripts['deps:update']).toContain('taze');
    expect(pkg.devDependencies.bumpp).toBeTruthy();
    expect(pkg.devDependencies.taze).toBeTruthy();
  });
});
