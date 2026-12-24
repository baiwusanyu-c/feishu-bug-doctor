// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  isNonProductionOnlyChange,
  isNonProductionPath,
  normalizeRepoPath,
} from '../../src/host/phases/change-scope.js';

describe('change-scope: 识别未修改生产代码的变更', () => {
  it('复刻 7240582173：回归测试 + Trellis 归档/workspace 文件全部属于非生产', () => {
    const files = [
      'src/components/settings/__test__/FeishuChannelCardCliAuthSync.test.tsx',
      '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/check.jsonl',
      '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/implement.jsonl',
      '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/prd.md',
      '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/research/01-findings.md',
      '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/research/7240582173-screenshot.jpg',
      '.trellis/tasks/archive/2026-12/12-24-bug-7240582173/task.json',
      '.trellis/workspace/chenzhihui/index.md',
      '.trellis/workspace/chenzhihui/journal-6.md',
    ];
    expect(files.every((f) => isNonProductionPath(f))).toBe(true);
    expect(isNonProductionOnlyChange(files)).toBe(true);
  });

  it('测试文件名（*.test.* / *.spec.*）与测试目录（tests/ __test__/ __tests__/ 等）', () => {
    for (const file of [
      'src/a.test.ts',
      'src/a.test.tsx',
      'src/a.spec.js',
      'src/a.test.mjs',
      'src/a.spec.mts',
      'src/a.test-d.ts',
      'src/a.e2e-spec.ts',
      'src/a.snap',
      'tests/host/flow.test.js',
      'test/helpers.js',
      'src/components/__test__/Card.tsx',
      'src/components/__tests__/Card.tsx',
      'e2e/login.cy.ts',
      'src/__mocks__/api.ts',
      'src/__snapshots__/Card.snap',
      'src/__fixtures__/data.json',
      'src/__snapshots__/foo.json',
    ]) {
      expect(isNonProductionPath(file), file).toBe(true);
    }
  });

  it('文档 / Trellis / doctor-log 文件属于非生产', () => {
    for (const file of [
      'README.md',
      'AGENTS.md',
      'CHANGELOG.MD',
      'src/components/README.md',
      'docs/guide.md',
      'docs/images/diagram.png',
      'docs/architecture.json',
      '.trellis/tasks/x/task.json',
      '.trellis/spec/backend/index.md',
      '.doctor-log/2026-12-24_id_7195097519/not-completed/bug_id_7240582173.json',
    ]) {
      expect(isNonProductionPath(file), file).toBe(true);
    }
  });

  it('边界：名字里含 test/spec/docs 但不是测试/文档的文件仍是生产代码', () => {
    for (const file of [
      'src/a.ts',
      'src/latest.ts',
      'src/contest.ts',
      'src/a.testing.ts',
      'src/test-utils.ts',
      'src/tests-helpers.ts',
      'src/docs-utils/render.ts',
      'src/trellis.ts',
      '.trellisrc',
      '.doctor-log-config.json',
      'tests-backup/app.ts',
      'guidelines/guide.ts',
      'README',
      'src/foo.stories.tsx',
    ]) {
      expect(isNonProductionPath(file), file).toBe(false);
    }
  });

  it('任何生产文件混入 → 不触发门禁（只有全部非生产才 true）', () => {
    expect(isNonProductionOnlyChange(['tests/a.test.js', 'src/app.ts'])).toBe(false);
    expect(isNonProductionOnlyChange(['docs/guide.md', 'package.json'])).toBe(false);
    expect(isNonProductionOnlyChange(['src/app.ts'])).toBe(false);
    expect(isNonProductionOnlyChange(['.trellis/tasks/x/prd.md', 'vite.config.ts'])).toBe(false);
  });

  it('空列表 / null / 非法条目 → false（拿不到明确列表时 fail open）', () => {
    expect(isNonProductionOnlyChange([])).toBe(false);
    expect(isNonProductionOnlyChange(null)).toBe(false);
    expect(isNonProductionOnlyChange(undefined)).toBe(false);
    expect(isNonProductionOnlyChange('tests/a.test.js')).toBe(false);
    expect(isNonProductionOnlyChange([null, 42, {}, { path: 1 }])).toBe(false);
    expect(isNonProductionPath('')).toBe(false);
    expect(isNonProductionPath('   ')).toBe(false);
    expect(isNonProductionPath('tests/')).toBe(false);
  });

  it('rename：新旧两侧都要是非生产；生产文件移入测试目录仍算生产变更', () => {
    expect(isNonProductionOnlyChange([{ path: 'tests/new.test.ts', oldPath: 'tests/old.test.ts' }])).toBe(true);
    expect(isNonProductionOnlyChange([{ path: 'tests/new.test.ts', oldPath: 'src/old.ts' }])).toBe(false);
    expect(isNonProductionOnlyChange([{ path: 'src/renamed.ts', oldPath: 'src/old.ts' }])).toBe(false);
    // both names as separate strings (GitOps.changedFiles flattens renames)
    expect(isNonProductionOnlyChange(['src/old.ts', 'tests/new.test.ts'])).toBe(false);
    expect(isNonProductionOnlyChange(['tests/old.test.ts', 'tests/new.test.ts'])).toBe(true);
  });

  it('反斜杠路径与 ./ 前缀归一化', () => {
    expect(normalizeRepoPath('.\\tests\\host\\flow.test.js')).toBe('tests/host/flow.test.js');
    expect(normalizeRepoPath('./docs/a.md')).toBe('docs/a.md');
    expect(normalizeRepoPath('src//a.ts')).toBe('src/a.ts');
    expect(isNonProductionPath('src\\components\\__test__\\a.ts')).toBe(true);
    expect(isNonProductionPath('./docs/a.md')).toBe(true);
    expect(isNonProductionPath('src\\app.ts')).toBe(false);
  });
});
