import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

describe('DSH engine range', () => {
  it('accepts DSH 0.4.0-rc.1 and the 0.4 line', () => {
    expect(semver.satisfies('0.4.0-rc.1', pkg.engines.dsh)).toBe(true);
    expect(semver.satisfies('0.4.0-rc.2', pkg.engines.dsh)).toBe(true);
    expect(semver.satisfies('0.4.0', pkg.engines.dsh)).toBe(true);
    expect(semver.satisfies('0.4.99', pkg.engines.dsh)).toBe(true);
    expect(semver.satisfies('0.5.0-rc.1', pkg.engines.dsh)).toBe(false);
  });
});
