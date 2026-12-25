import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { en, pluralForms, zh, type MessageKey } from './messages';

export type UiLocale = 'zh' | 'en';

export type TranslateParams = Record<string, unknown>;

/** Translate a UI string. Keys are the Simplified Chinese source copy. */
export type Translate = (key: MessageKey, params?: TranslateParams) => string;

/** Plural-aware translate: English picks the one/other form, Chinese keeps the base copy. */
export type TranslatePlural = (key: MessageKey, count: number, params?: TranslateParams) => string;

function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params && params[name] !== undefined ? String(params[name]) : match,
  );
}

export function createTranslator(locale: UiLocale): Translate {
  return (key, params) => interpolate(locale === 'en' ? (en[key] ?? key) : (zh[key] ?? key), params);
}

export function translate(locale: UiLocale, key: MessageKey, params?: TranslateParams): string {
  return createTranslator(locale)(key, params);
}

export function translatePlural(locale: UiLocale, key: MessageKey, count: number, params?: TranslateParams): string {
  const values = { ...params, count };
  if (locale === 'en') {
    const forms = pluralForms[key];
    if (forms) return interpolate(count === 1 ? forms.one : forms.other, values);
    return interpolate(en[key] ?? key, values);
  }
  return interpolate(zh[key] ?? key, values);
}

export function createPluralTranslator(locale: UiLocale): TranslatePlural {
  return (key, count, params) => translatePlural(locale, key, count, params);
}

/** Map a DSH/browser language tag to the two languages this bundle ships. */
export function normalizeUiLocale(tag: string | null | undefined): UiLocale {
  return tag?.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export const dictionaries = { zh, en } as const;

interface I18nContextValue {
  locale: UiLocale;
  t: Translate;
  tp: TranslatePlural;
  setLocale: (locale: UiLocale) => void;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'zh',
  t: createTranslator('zh'),
  tp: createPluralTranslator('zh'),
  setLocale: () => undefined,
});

export interface I18nProviderProps {
  /** A controlled locale, e.g. the active language from DSH's locale service. */
  locale?: UiLocale;
  /** Translate through DSH's bound locale function; defaults to the local dictionary. */
  translate?: Translate;
  onLocaleChange?: (locale: UiLocale) => void;
  children: ReactNode;
}

export function I18nProvider({
  locale: controlledLocale,
  translate: boundTranslate,
  onLocaleChange,
  children,
}: I18nProviderProps) {
  const [localLocale, setLocalLocale] = useState<UiLocale>(controlledLocale ?? 'zh');
  const locale = controlledLocale ?? localLocale;
  const t = useMemo(() => boundTranslate ?? createTranslator(locale), [boundTranslate, locale]);
  const tp = useMemo(() => createPluralTranslator(locale), [locale]);
  const setLocale = useCallback(
    (next: UiLocale) => {
      if (controlledLocale === undefined) setLocalLocale(next);
      onLocaleChange?.(next);
    },
    [controlledLocale, onLocaleChange],
  );
  const value = useMemo<I18nContextValue>(() => ({ locale, t, tp, setLocale }), [locale, t, tp, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Access the UI language. Components outside a provider keep the Chinese default. */
export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
