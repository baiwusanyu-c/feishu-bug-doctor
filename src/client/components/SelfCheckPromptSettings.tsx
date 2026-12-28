import { CheckCircle2, FileCheck2, Globe, LoaderCircle, RotateCcw, Save } from 'lucide-react';
import { useEffect, useId, useReducer } from 'react';
import { ActionButton } from './ActionButton';
import { Chip } from './Chip';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import { createPromptDraftState, isPromptDraftDirty, promptDraftReducer, promptStats } from '../state/promptDraft';
import { formatSyncTime } from '../lib/format';
import { normalizeSelfCheckPrompt } from '../lib/selfCheckPrompt';

/**
 * The global self-check prompt editor. State is local and event-driven; the one small effect
 * only lets a clean editor follow an external saved value (never an unsaved draft). A successful
 * save commits the server's canonical text as the new baseline.
 */
export function SelfCheckPromptSettings() {
  const { state, actions } = useApp();
  const { t, locale } = useI18n();
  const settings = state.snapshot?.settings;
  const initialPrompt = settings?.globalSelfCheckPrompt ?? '';
  const isCustom = Boolean(settings?.globalSelfCheckPromptIsCustom);
  const fieldId = useId();
  const [form, dispatch] = useReducer(promptDraftReducer, createPromptDraftState(initialPrompt));
  const normalized = normalizeSelfCheckPrompt(form.draft);
  const stats = promptStats(form.draft);
  const dirty = isPromptDraftDirty(form);
  const canSave = normalized.length > 0 && !form.submitting;

  useEffect(() => {
    dispatch({ type: 'sync', value: initialPrompt });
  }, [initialPrompt]);

  const save = async (): Promise<void> => {
    if (!canSave) return;
    dispatch({ type: 'submit' });
    const saved = await actions.saveGlobalSelfCheckPrompt(normalized);
    if (saved) dispatch({ type: 'saved', value: saved.globalSelfCheckPrompt });
    else dispatch({ type: 'failed' });
  };

  const restore = async (): Promise<void> => {
    if (!isCustom || form.submitting) return;
    dispatch({ type: 'submit' });
    const saved = await actions.saveGlobalSelfCheckPrompt(null);
    if (saved) dispatch({ type: 'saved', value: saved.globalSelfCheckPrompt });
    else dispatch({ type: 'failed' });
  };

  return (
    <>
      <section
        id="fbd-settings-self-check"
        className="card settings-card fbd-settings-card"
        data-testid="settings-card-self-check"
      >
        <div className="sh">
          <div>
            <h3>
              <span className="sh-ico">
                <FileCheck2 size={14} aria-hidden />
              </span>
              {t('自检提示词')}
            </h3>
            <p>{t('给独立自检子代理的评审清单。这里是全局默认值。')}</p>
          </div>
          <Chip tone="blue" dot>
            {t('全局配置')}
          </Chip>
        </div>

        <div className="fbd-selfcheck-scope">
          <Globe size={15} aria-hidden />
          <span>
            <strong>{t('全局默认')}</strong> · {t('没有项目覆盖时，下一次启动的诊治会取这里的内容。')}
          </span>
        </div>

        <div className="fbd-selfcheck-settings-head">
          <label htmlFor={fieldId}>{t('全局自检提示词')}</label>
          <span>{isCustom ? t('当前：已自定义 · 保存后读取新值') : t('当前：内置默认 · 保存后读取新值')}</span>
        </div>
        <textarea
          id={fieldId}
          className="fbd-selfcheck-settings-textarea"
          value={form.draft}
          onChange={(event) => dispatch({ type: 'edit', value: event.target.value })}
          aria-label={t('全局自检提示词')}
          aria-invalid={normalized.length === 0 ? true : undefined}
          spellCheck={false}
          disabled={form.submitting}
          data-testid="global-self-check-prompt"
        />
        {normalized.length === 0 ? (
          <div className="fbd-dialog-error" role="alert">
            {t('自检提示词不能为空。')}
          </div>
        ) : (
          <div className="fbd-selfcheck-meta">
            <span>Markdown</span>
            <span className="sep" aria-hidden />
            <span>{t('{lines} 行 · {chars} 字符', { lines: stats.lines, chars: stats.chars })}</span>
            <span className="fbd-selfcheck-meta-right">{t('保存后，下一次启动的诊治使用新内容')}</span>
          </div>
        )}

        <div className="fbd-settings-card-divider" />
        <div className="foot-line fbd-selfcheck-settings-foot">
          <div className="foot-note fbd-selfcheck-save-line">
            <span className="fbd-save-state">
              {form.submitting ? (
                <>
                  <LoaderCircle size={11} className="animate-spin" aria-hidden />
                  {t('保存中…')}
                </>
              ) : (
                <>
                  <CheckCircle2 size={11} aria-hidden />
                  {dirty ? t('有未保存修改') : t('已保存')}
                  {!dirty && settings?.savedAt ? ` · ${formatSyncTime(settings.savedAt, locale)}` : ''}
                </>
              )}
            </span>
            <span>{t('已自定义的项目不受影响；已启动的 bug 用启动时快照。')}</span>
          </div>
          <div className="btn-row">
            <ActionButton
              tone="clear"
              size="sm"
              icon={<RotateCcw size={13} aria-hidden />}
              onClick={() => void restore()}
              disabled={!isCustom || form.submitting}
              data-testid="restore-builtin-self-check"
            >
              {t('恢复内置默认')}
            </ActionButton>
            <ActionButton
              tone="primary"
              size="sm"
              icon={<Save size={13} aria-hidden />}
              loading={form.submitting}
              disabled={!canSave}
              onClick={() => void save()}
              data-testid="save-global-self-check"
            >
              {t('保存全局自检')}
            </ActionButton>
          </div>
        </div>
      </section>

      <div className="fbd-selfcheck-settings-footnote">
        <FileCheck2 size={14} aria-hidden />
        <span>
          {t(
            '写入全局配置，不进入项目仓库。项目自检去项目卡片「自检提示词 · 设置」；项目一旦保存自己的版本，就会覆盖这里的全局值。',
          )}
        </span>
      </div>
    </>
  );
}
