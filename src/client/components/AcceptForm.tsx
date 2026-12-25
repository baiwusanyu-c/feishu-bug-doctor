import { useReducer } from 'react';
import { ActionButton } from './ActionButton';
import { useI18n } from '../i18n';

export type AcceptanceChoice = 'accepted' | 'rejected' | null;

export interface AcceptFormState {
  choice: AcceptanceChoice;
  feedback: string;
  submitting: boolean;
  error: string | null;
}

export type AcceptFormAction =
  | { type: 'choose'; choice: AcceptanceChoice }
  | { type: 'feedback'; value: string }
  | { type: 'submit' }
  | { type: 'failed'; message: string }
  | { type: 'done' };

export const initialAcceptFormState: AcceptFormState = {
  choice: null,
  feedback: '',
  submitting: false,
  error: null,
};

/** Pure form state machine: choosing a conclusion never triggers acceptance by itself. */
export function acceptFormReducer(state: AcceptFormState, action: AcceptFormAction): AcceptFormState {
  switch (action.type) {
    case 'choose':
      return { ...state, choice: action.choice, error: null };
    case 'feedback':
      return { ...state, feedback: action.value, error: null };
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

export function acceptFormCanSubmit(state: AcceptFormState): boolean {
  if (state.submitting) return false;
  if (state.choice === null) return false;
  if (state.choice === 'rejected' && state.feedback.trim().length === 0) return false;
  return true;
}

export interface AcceptFormProps {
  onAccept: () => Promise<boolean>;
  onReject: (feedback: string) => Promise<boolean>;
  disabled?: boolean;
}

/**
 * D14 acceptance area: a native radio group (one of two), an optional feedback textarea,
 * and one submit button. There is intentionally no accept/reject button pair.
 */
export function AcceptForm({ onAccept, onReject, disabled = false }: AcceptFormProps) {
  const { t } = useI18n();
  const [form, dispatch] = useReducer(acceptFormReducer, initialAcceptFormState);
  const canSubmit = acceptFormCanSubmit(form) && !disabled;
  const submit = async (): Promise<void> => {
    if (!acceptFormCanSubmit(form) || disabled) return;
    if (form.choice === 'accepted') {
      dispatch({ type: 'submit' });
      const ok = await onAccept();
      if (ok) dispatch({ type: 'done' });
      else dispatch({ type: 'failed', message: t('提交没有成功，请查看提示后重试。') });
    } else if (form.choice === 'rejected') {
      const feedback = form.feedback.trim();
      if (!feedback) return;
      dispatch({ type: 'submit' });
      const ok = await onReject(feedback);
      if (ok) dispatch({ type: 'done' });
      else dispatch({ type: 'failed', message: t('提交没有成功，请查看提示后重试。') });
    }
  };

  return (
    <section className="accept-box fbd-accept-box" aria-labelledby="fbd-accept-title" data-testid="accept-form">
      <div className="ab-head">
        <div>
          <div className="ab-title" id="fbd-accept-title">
            {t('你的验收')}
          </div>
          <p className="accept-hint">
            {t('选一个结论，再点「提交验收」。通过后请到 MR/PR 把该 bug 分支合入开发主分支。')}
          </p>
        </div>
      </div>

      <div className="accept-radio-group fbd-accept-radio-group" role="radiogroup" aria-label={t('验收结论')}>
        <label className="accept-choice fbd-accept-choice">
          <input
            type="radio"
            name="accept-decision"
            value="accepted"
            checked={form.choice === 'accepted'}
            onChange={() => dispatch({ type: 'choose', choice: 'accepted' })}
            disabled={form.submitting || disabled}
            data-testid="accept-radio-accepted"
          />
          <span className="fbd-radio-dot" aria-hidden />
          <span>
            <b>{t('验收通过')}</b>
            <span className="ac-desc">
              {t('写回日志 accepted；飞书 待处理 → 处理中 → 待验证；随后由你在 MR/PR 合入开发主分支')}
            </span>
          </span>
        </label>
        <label className="accept-choice fbd-accept-choice">
          <input
            type="radio"
            name="accept-decision"
            value="rejected"
            checked={form.choice === 'rejected'}
            onChange={() => dispatch({ type: 'choose', choice: 'rejected' })}
            disabled={form.submitting || disabled}
            data-testid="accept-radio-rejected"
          />
          <span className="fbd-radio-dot" aria-hidden />
          <span>
            <b>{t('验收不通过')}</b>
            <span className="ac-desc">{t('必须填写验收反馈，返工次数 +1，立即复用当前 worktree 返工')}</span>
          </span>
        </label>
      </div>

      {form.choice === 'rejected' && (
        <div className="feedback-box fbd-feedback-box">
          <label htmlFor="fbd-reject-feedback">{t('验收反馈（选「验收不通过」时必填）')}</label>
          <textarea
            id="fbd-reject-feedback"
            placeholder={t('比如：分页第 2 页列头仍然错位；A4 打印时右侧被裁掉 8px。')}
            value={form.feedback}
            onChange={(event) => dispatch({ type: 'feedback', value: event.target.value })}
            disabled={form.submitting}
            data-testid="accept-feedback"
            aria-required="true"
            aria-invalid={form.feedback.trim().length === 0 && form.choice === 'rejected' ? undefined : undefined}
          />
        </div>
      )}

      <div className="accept-submit-row fbd-accept-submit-row">
        <ActionButton
          tone="primary"
          size="md"
          onClick={submit}
          disabled={!canSubmit}
          loading={form.submitting}
          data-testid="accept-submit"
        >
          {t('提交验收')}
        </ActionButton>
        <span className="caption">
          {form.choice === null
            ? t('未选择时禁用')
            : form.choice === 'rejected' && form.feedback.trim().length === 0
              ? t('选择「验收不通过」时必须填写反馈')
              : t('提交后立即写入 .doctor-log 并推进状态')}
        </span>
      </div>
      {form.error && (
        <div className="fbd-dialog-error" role="alert" style={{ marginTop: 6 }}>
          {form.error}
        </div>
      )}
    </section>
  );
}
