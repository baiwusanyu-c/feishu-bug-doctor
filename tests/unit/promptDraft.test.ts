import { describe, expect, it } from 'vitest';
import {
  createPromptDraftState,
  isPromptDraftDirty,
  promptDraftReducer,
  promptStats,
} from '../../src/client/state/promptDraft';
import { normalizeSelfCheckPrompt } from '../../src/client/lib/selfCheckPrompt';

describe('prompt draft reducer', () => {
  it('mirrors the host normalizer for CRLF and trailing spaces', () => {
    expect(normalizeSelfCheckPrompt(' 第一行 \r\n第二行\t\r\n')).toBe('第一行\n第二行');
  });

  it('starts clean, becomes dirty on edit and clears the error-like submitting flag on failure', () => {
    const initial = createPromptDraftState('全局默认');
    expect(isPromptDraftDirty(initial)).toBe(false);
    const edited = promptDraftReducer(initial, { type: 'edit', value: '改过的项目提示词' });
    expect(edited.draft).toBe('改过的项目提示词');
    expect(isPromptDraftDirty(edited)).toBe(true);
    const submitting = promptDraftReducer(edited, { type: 'submit' });
    expect(submitting.submitting).toBe(true);
    expect(promptDraftReducer(submitting, { type: 'failed' })).toMatchObject({
      submitting: false,
      draft: '改过的项目提示词',
      baseline: '全局默认',
    });
  });

  it('saving commits a new baseline and restores are draft-only replacements', () => {
    const initial = createPromptDraftState('old');
    const restored = promptDraftReducer(initial, { type: 'replace', value: '项目当前值' });
    expect(restored.draft).toBe('项目当前值');
    expect(restored.baseline).toBe('old');
    expect(isPromptDraftDirty(restored)).toBe(true);

    const saved = promptDraftReducer(initial, { type: 'saved', value: '新值' });
    expect(saved).toEqual({ draft: '新值', baseline: '新值', submitting: false });
    expect(isPromptDraftDirty(saved)).toBe(false);
  });

  it('counts trimmed lines and characters consistently', () => {
    expect(promptStats(' 第一行 \r\n第二行\r\n')).toEqual({ lines: 2, chars: 7 });
    expect(promptStats('   ')).toEqual({ lines: 0, chars: 0 });
  });

  it('syncs external saved values while keeping an unsaved draft visibly dirty against the new baseline', () => {
    const clean = promptDraftReducer(createPromptDraftState('旧全局'), { type: 'sync', value: '另一处保存的新全局' });
    expect(clean).toEqual(createPromptDraftState('另一处保存的新全局'));

    const dirty = promptDraftReducer(createPromptDraftState('旧全局'), { type: 'edit', value: '正在编辑的草稿' });
    const afterSync = promptDraftReducer(dirty, { type: 'sync', value: '另一处保存的新全局' });
    expect(afterSync.draft).toBe('正在编辑的草稿');
    expect(afterSync.baseline).toBe('另一处保存的新全局');
    expect(isPromptDraftDirty(afterSync)).toBe(true);
    expect(promptDraftReducer(afterSync, { type: 'sync', value: '另一处保存的新全局' })).toBe(afterSync);
  });
});
