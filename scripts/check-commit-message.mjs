#!/usr/bin/env node
/**
 * Commit message check for the `commit-msg` hook and `pnpm run commit:check`.
 *
 * Usage:
 *   node scripts/check-commit-message.mjs [path-to-COMMIT_EDITMSG]
 *
 * With no argument the message file is resolved through Git, so this also works
 * from linked worktrees and when the simple-git-hooks wrapper does not forward
 * Git's `$1`.
 *
 * chapanda-project 约定（在这里说明，但本脚本不强制，避免阻断人工提交）：
 *   - 标题末尾可紧跟用户明确提供的需求 ID，如 `fix(doctor): 修复 xxx[74013258315]`；
 *   - AI 发起的提交须在正文末行加 `Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`；
 *   - 是否允许提交、需求 ID 是否已提供，仍由 AGENTS.md 的提交红线约束。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const COMMIT_MESSAGE_RE =
  /^(revert: )?(update|optimizate|feat|fix|docs|dx|style|refactor|perf|test|workflow|build|ci|chore|types|wip|release)(\(.+\))?: .{1,50}/;

function resolveMessagePath() {
  if (process.argv[2]) return path.resolve(process.argv[2]);
  try {
    const gitPath = execFileSync('git', ['rev-parse', '--git-path', 'COMMIT_EDITMSG'], { encoding: 'utf8' }).trim();
    return path.resolve(gitPath);
  } catch {
    return path.resolve('.git/COMMIT_EDITMSG');
  }
}

let message;
try {
  message = readFileSync(resolveMessagePath(), 'utf8');
} catch (error) {
  console.error(`[commit-msg] cannot read the commit message: ${error.message}`);
  process.exit(1);
}

const firstLine = message.trim().split(/\r?\n/, 1)[0].trim();

if (!COMMIT_MESSAGE_RE.test(firstLine)) {
  console.error(
    [
      '[commit-msg] 提交信息格式不符合规范。',
      '格式: <type>(<scope>): <subject>（subject 1–50 字）',
      'type: feat|fix|docs|style|refactor|perf|test|build|ci|chore|types|wip|release|update|dx|workflow',
      `实际: ${firstLine || '(empty)'}`,
    ].join('\n'),
  );
  process.exit(1);
}

console.log(`[commit-msg] ok: ${firstLine}`);
