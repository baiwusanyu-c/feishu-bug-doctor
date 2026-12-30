import { useReducer } from 'react';
import { ActionButton } from './ActionButton';
import { FeedbackComposer, useFeedbackDraft } from './FeedbackComposer';
import { GlassTabs } from './liquid-glass/glass-tabs';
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

/**
 * A rejection may carry text, files, or both. The last two parameters let the controlled
 * composer supply the live draft without duplicating its state in the reducer.
 */
export function acceptFormCanSubmit(state: AcceptFormState, attachmentCount = 0, feedback = state.feedback): boolean {
  if (state.submitting) return false;
  if (state.choice === null) return false;
  if (state.choice === 'rejected' && feedback.trim().length === 0 && attachmentCount === 0) return false;
  return true;
}

export interface AcceptFormProps {
  onAccept: () => Promise<boolean>;
  onReject: (feedback: string, files: File[]) => Promise<boolean>;
  disabled?: boolean;
}

/**
 * D14 acceptance area: the two-way conclusion is a real Liquid Glass GlassTabs (UI SDK
 * radiogroup, keyboard + ARIA included); rejection opens the agent-style feedback composer.
 * There is intentionally no accept/reject button pair — one submit action.
 */
export function AcceptForm({ onAccept, onReject, disabled = false }: AcceptFormProps) {
  const { t } = useI18n();
  const [form, dispatch] = useReducer(acceptFormReducer, initialAcceptFormState);
  const draft = useFeedbackDraft();
  const canSubmit = acceptFormCanSubmit(form, draft.attachments.length, draft.text) && !disabled;

  const submit = async (): Promise<void> => {
    if (!acceptFormCanSubmit(form, draft.attachments.length, draft.text) || disabled) return;
    if (form.choice === 'accepted') {
      dispatch({ type: 'submit' });
      const ok = await onAccept();
      if (ok) dispatch({ type: 'done' });
      else dispatch({ type: 'failed', message: t('提交没有成功，请查看提示后重试。') });
    } else if (form.choice === 'rejected') {
      const feedback = draft.text.trim();
      if (!feedback && draft.attachments.length === 0) return;
      dispatch({ type: 'submit' });
      const ok = await onReject(feedback, draft.files);
      if (ok) {
        dispatch({ type: 'done' });
      } else {
        dispatch({ type: 'failed', message: t('提交没有成功，请查看提示后重试。') });
      }
    }
  };

  const rejectedHelp = t('填写反馈或上传附件，返工次数 +1，立即复用当前 worktree 返工');
  const acceptedHelp = t('写回日志 accepted；飞书 待处理 → 处理中 → 待验证；随后由你在 MR/PR 合入开发主分支');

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

      <div className="fbd-accept-choice-wrap">
        <GlassTabs<Exclude<AcceptanceChoice, null>>
          aria-label={t('验收结论')}
          size="lg"
          surface="liquid"
          className="fbd-accept-tabs"
          value={form.choice}
          onValueChange={(choice) => dispatch({ type: 'choose', choice })}
          options={[
            { value: 'accepted', label: t('验收通过') },
            { value: 'rejected', label: t('验收不通过') },
          ]}
        />
        {form.choice && (
          <p className="accept-hint fbd-accept-choice-desc" data-testid="accept-choice-desc">
            {form.choice === 'accepted' ? acceptedHelp : rejectedHelp}
          </p>
        )}
      </div>

      {form.choice === 'rejected' && (
        <>
          <p className="accept-hint fbd-composer-note">{t('可只上传附件；返工会把附件一起发送到修复会话。')}</p>
          <FeedbackComposer
            draft={draft}
            testId="accept"
            textareaTestId="accept-feedback"
            label={t('验收反馈（可只上传附件）')}
            placeholder={t('比如：分页第 2 页列头仍然错位；A4 打印时右侧被裁掉 8px。')}
            disabled={form.submitting || disabled}
            onSubmit={() => {
              void submit();
            }}
          />
        </>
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
            : form.choice === 'rejected' && !draft.canSubmit
              ? t('选择「验收不通过」时必须填写反馈或上传附件')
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
