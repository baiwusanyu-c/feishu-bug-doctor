import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

describe('packaging identity', () => {
  it('keeps the package.json name in sync with the cordis patch row that inserts the host plugin', () => {
    const pkg = JSON.parse(read('package.json')) as { name?: string };
    expect(typeof pkg.name).toBe('string');
    expect(pkg.name?.trim()).toBeTruthy();
    // Loader resolves this row's module by package specifier; clientModules only accepts the
    // manifest whose name equals that specifier. A rename must update both together.
    const patch = read('cordis.patch.yml');
    const rowName = patch.match(/^\s*name:\s*['"]?([^'"\s]+)['"]?\s*$/m)?.[1];
    expect(rowName).toBe(pkg.name);
  });

  it('derives the browser module id from package.json instead of a hardcoded @local name', () => {
    const buildScript = read('scripts/build-client.mjs');
    expect(buildScript).toContain('package.json');
    expect(buildScript).not.toMatch(/const PACKAGE_NAME = ['"]@local\/feishu-bug-doctor['"]/);
    expect(buildScript).toContain('JSON.stringify(PACKAGE_NAME)');
  });
});
