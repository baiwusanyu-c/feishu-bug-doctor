import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { entrySlug, parseArgs, validateMarketEntry } from '../../scripts/dsh-market.mjs';

const ENTRY = readFileSync(path.resolve(process.cwd(), '.github/dsh-market/entry.yml'), 'utf8');

describe('dsh-market catalog entry', () => {
  it('derives the awesome-dsh-plugin file name from the repository URL', () => {
    expect(entrySlug('https://github.com/baiwusanyu-c/feishu-bug-doctor')).toBe('baiwusanyu-c__feishu-bug-doctor.yml');
    expect(entrySlug('https://github.com/owner/repo/tree/main/packages/demo')).toBe('owner__repo--packages-demo.yml');
    expect(entrySlug('https://gitlab.com/owner/repo')).toBeNull();
  });

  it('accepts the checked-in entry: one URL, name, category, icon and bilingual descriptions', () => {
    expect(validateMarketEntry(ENTRY)).toEqual([]);
    expect(ENTRY).toContain('url: https://github.com/baiwusanyu-c/feishu-bug-doctor');
    expect(ENTRY).toContain('name: baiwusanyu-c/feishu-bug-doctor');
    expect(ENTRY).toContain('category: workflow');
    expect(ENTRY).toContain(
      'icon: https://raw.githubusercontent.com/baiwusanyu-c/feishu-bug-doctor/main/assets/icon-180.png',
    );
  });

  it('rejects fields and values the awesome-dsh-plugin gate rejects', () => {
    expect(validateMarketEntry(`${ENTRY}\nnpm: feishu-bug-doctor\n`).join('\n')).toMatch(/unknown entry key "npm"/);
    expect(validateMarketEntry(ENTRY.replace('category: workflow', 'category: nonsense')).join('\n')).toMatch(
      /not a known catalog category/,
    );
    expect(validateMarketEntry(ENTRY.replace('feishu-bug-doctor\n', '')).join('\n')).toMatch(/url must be/);
    expect(validateMarketEntry(ENTRY.replace(/^\s+en:.*$/m, '')).join('\n')).toMatch(/description\.en is required/);
    expect(validateMarketEntry(ENTRY.replace(/en: '(.*)\.'/, "en: '$1'")).join('\n')).toMatch(/must end with a period/);
    expect(validateMarketEntry(ENTRY.replace(/icon: .*/, 'icon: https://example.com/icon.svg')).join('\n')).toMatch(
      /raster image/,
    );
  });

  it('parses status / submit options, including the dry run flag', () => {
    expect(parseArgs(['status'])).toMatchObject({ command: 'status', dryRun: false });
    expect(parseArgs(['submit', '--token', 'abc', '--dry-run'])).toMatchObject({
      command: 'submit',
      token: 'abc',
      dryRun: true,
    });
    expect(parseArgs(['submit', '--token=abc'])).toMatchObject({ token: 'abc' });
  });
});
