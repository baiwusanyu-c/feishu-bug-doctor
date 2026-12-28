/**
 * Self-check prompt resolution and project storage.
 *
 * Three levels resolve through one explicit chain:
 *   project override (<project>/.doctor/self-check.md) → global custom → built-in template.
 *
 * The project file is a regular repository file: we never add it to .gitignore and never commit it.
 * The caller writes only the prompt itself; whether to track it in Git is the user's decision.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { getSelfCheckChecklist } from './prompts.js';
import { writeTextAtomic } from './util/jsonfile.js';

export const PROJECT_SELF_CHECK_DIR = '.doctor';
export const PROJECT_SELF_CHECK_FILE = 'self-check.md';
export const PROJECT_SELF_CHECK_RELATIVE_PATH = `${PROJECT_SELF_CHECK_DIR}/${PROJECT_SELF_CHECK_FILE}`;

/** Normalize prompt text without changing meaningful internal formatting. */
export function normalizeSelfCheckPrompt(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();
}

export function getBuiltinSelfCheckPrompt() {
  return normalizeSelfCheckPrompt(getSelfCheckChecklist());
}

export function getGlobalSelfCheckPrompt(state) {
  return normalizeSelfCheckPrompt(state?.settings?.selfCheckPrompt) || getBuiltinSelfCheckPrompt();
}

export function isGlobalSelfCheckPromptCustom(state) {
  return normalizeSelfCheckPrompt(state?.settings?.selfCheckPrompt).length > 0;
}

export function projectSelfCheckPromptPath(projectPath) {
  return path.join(projectPath, PROJECT_SELF_CHECK_DIR, PROJECT_SELF_CHECK_FILE);
}

/**
 * Read a project override. Missing (or unreadable) files mean "inherit"; a broken file must not
 * crash snapshot building or block a run. A caller that edits the prompt uses updateProjectConfig,
 * which reports write errors to the user instead.
 */
export function readProjectSelfCheckPrompt(projectPath) {
  if (!projectPath) return null;
  try {
    return normalizeSelfCheckPrompt(fs.readFileSync(projectSelfCheckPromptPath(projectPath), 'utf8')) || null;
  } catch {
    return null;
  }
}

/**
 * Resolve the effective prompt for a project and whether it is a project-local override.
 * An explicit project override wins; otherwise custom global text wins; otherwise the built-in
 * template is the last fallback.
 */
export function resolveProjectSelfCheckPrompt(state, project) {
  const override = readProjectSelfCheckPrompt(project?.path);
  if (override) return { prompt: override, isCustom: true };
  return { prompt: getGlobalSelfCheckPrompt(state), isCustom: false };
}

/** Persist an explicit project override. Throws for empty text; the server validates first. */
export async function writeProjectSelfCheckPrompt(projectPath, prompt) {
  const normalized = normalizeSelfCheckPrompt(prompt);
  if (!normalized) throw new Error('Self-check prompt cannot be empty');
  await writeTextAtomic(projectSelfCheckPromptPath(projectPath), `${normalized}\n`);
}

/** Remove a project override. A missing file (already inheriting) is a successful no-op. */
export async function removeProjectSelfCheckPrompt(projectPath) {
  try {
    await fsp.unlink(projectSelfCheckPromptPath(projectPath));
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
}
