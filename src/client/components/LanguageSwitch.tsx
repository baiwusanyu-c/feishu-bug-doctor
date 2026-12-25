import { Languages } from 'lucide-react';
import { ActionButton } from './ActionButton';
import { useI18n } from '../i18n';

/**
 * Switch between the two UI languages this bundle carries. In DSH the same write also changes
 * the shared locale preference, so the rest of DSH follows without a reload.
 */
export function LanguageSwitch() {
  const { locale, t, setLocale } = useI18n();
  const next = locale === 'zh' ? 'en' : 'zh';
  return (
    <ActionButton
      tone="clear"
      size="md"
      icon={<Languages size={14} />}
      aria-label={t(locale === 'zh' ? '切换为英文' : '切换为中文')}
      title={t('切换界面语言')}
      onClick={() => setLocale(next)}
      data-testid="language-switch"
    >
      {locale === 'zh' ? 'English' : '中文'}
    </ActionButton>
  );
}
