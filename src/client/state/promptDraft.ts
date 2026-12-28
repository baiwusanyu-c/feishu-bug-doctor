/**
 * Local editor state for the self-check prompt dialogs/settings.
 *
 * `baseline` is the value the current editor started from (or last saved). Keeping it in the
 * reducer makes "unchanged inherits global" a pure derived check instead of an effect or extra
 * snapshot field. No effect is needed to synchronize the editor: every transition is an event.
 */
import { normalizeSelfCheckPrompt } from '../lib/selfCheckPrompt';

export interface PromptDraftState {
  draft: string;
  baseline: string;
  submitting: boolean;
}

export type PromptDraftAction =
  | { type: 'edit'; value: string }
  | { type: 'submit' }
  | { type: 'failed' }
  | { type: 'saved'; value: string }
  | { type: 'replace'; value: string }
  | { type: 'sync'; value: string };

export function createPromptDraftState(value: string): PromptDraftState {
  return { draft: value, baseline: value, submitting: false };
}

export function promptDraftReducer(state: PromptDraftState, action: PromptDraftAction): PromptDraftState {
  switch (action.type) {
    case 'edit':
      return state.draft === action.value ? state : { ...state, draft: action.value };
    case 'submit':
      return state.submitting ? state : { ...state, submitting: true };
    case 'failed':
      return state.submitting ? { ...state, submitting: false } : state;
    case 'saved':
      return createPromptDraftState(action.value);
    case 'replace':
      return state.draft === action.value ? state : { ...state, draft: action.value };
    case 'sync':
      // The saved value is the new baseline. A clean editor follows it; a dirty draft is never
      // overwritten, but its baseline advances so it stays visibly dirty against the new value.
      if (state.submitting || state.baseline === action.value) return state;
      if (isPromptDraftDirty(state)) return { ...state, baseline: action.value };
      return createPromptDraftState(action.value);
    default:
      return state;
  }
}

export function isPromptDraftDirty(state: PromptDraftState): boolean {
  return normalizeSelfCheckPrompt(state.draft) !== normalizeSelfCheckPrompt(state.baseline);
}

export function promptStats(text: string): { lines: number; chars: number } {
  const normalized = normalizeSelfCheckPrompt(text);
  if (!normalized) return { lines: 0, chars: 0 };
  return { lines: normalized.split('\n').length, chars: normalized.length };
}
