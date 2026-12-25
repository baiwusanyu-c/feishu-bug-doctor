import { useReducer } from 'react';
import { ActionButton } from './ActionButton';
import { useI18n } from '../i18n';

interface SupplementState {
  note: string;
  submitting: boolean;
  error: string | null;
}

type SupplementAction =
  { type: 'note'; value: string } | { type: 'submit' } | { type: 'failed'; message: string } | { type: 'done' };

function supplementReducer(state: SupplementState, action: SupplementAction): SupplementState {
  switch (action.type) {
    case 'note':
      return { ...state, note: action.value, error: null };
    case 'submit':
      return { ...state, submitting: true, error: null };
    case 'failed':
      return { ...state, submitting: false, error: action.message };
    case 'done':
      return { ...state, submitting: false, error: null };
    default:
      return state;
  }
}

export interface SupplementFormProps {
  initialNote?: string;
  onRetry: (note: string) => Promise<boolean>;
}

/**
 * not-completed / interrupted path. A supplement is required for this path; it becomes part of
 * the rework prompt and the bug moves back to 修复中 on submit.
 */
export function SupplementForm({ initialNote = '', onRetry }: SupplementFormProps) {
  const { t } = useI18n();
  const [state, dispatch] = useReducer(supplementReducer, { note: initialNote, submitting: false, error: null });
  const canSubmit = state.note.trim().length > 0 && !state.submitting;
  const submit = async (): Promise<void> => {
    const note = state.note.trim();
    if (!note || state.submitting) return;
    dispatch({ type: 'submit' });
    const ok = await onRetry(note);
    if (ok) dispatch({ type: 'done' });
    else dispatch({ type: 'failed', message: t('保存没有成功，请查看提示后重试。') });
  };
  return (
    <section className="accept-box fbd-accept-box" aria-labelledby="fbd-supplement-title" data-testid="supplement-form">
      <div className="ab-head">
        <div>
          <div className="ab-title" id="fbd-supplement-title">
            {t('补充说明后重试')}
          </div>
          <p className="accept-hint">
            {t(
              '无法复现或无法验证时，把新的线索写清楚：复现环境、账号 / 数据、期望结果。会随返工一起交给修复会话，并复用原 worktree。',
            )}
          </p>
        </div>
      </div>
      <div className="feedback-box fbd-feedback-box">
        <label htmlFor="fbd-supplement-note">{t('补充说明（必填）')}</label>
        <textarea
          id="fbd-supplement-note"
          placeholder={t(
            '比如：在 Chrome 1440 宽度 + 50 条/页的情况下，第 2 页列头与数据错位；附件第二张截图里有复现路径。',
          )}
          value={state.note}
          onChange={(event) => dispatch({ type: 'note', value: event.target.value })}
          disabled={state.submitting}
          data-testid="supplement-note"
        />
      </div>
      <div className="accept-submit-row fbd-accept-submit-row">
        <ActionButton
          tone="primary"
          size="md"
          onClick={submit}
          disabled={!canSubmit}
          loading={state.submitting}
          data-testid="supplement-submit"
        >
          {t('保存并重试')}
        </ActionButton>
        <span className="caption">{t('保存后返工次数 +1，进入「修复中」；不会创建新的 worktree。')}</span>
      </div>
      {state.error && (
        <div className="fbd-dialog-error" role="alert" style={{ marginTop: 6 }}>
          {state.error}
        </div>
      )}
      {state.note.trim() && !state.submitting && (
        <div className="sr-only" aria-live="polite">
          {t('已输入补充说明，可以保存并重试。')}
        </div>
      )}
    </section>
  );
}
