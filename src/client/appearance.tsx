import { createContext, useContext, useEffect, type ReactNode } from 'react';

/** Built-in DSH theme preferences; `system` resolves through the OS colour scheme. */
export type AppearancePreference = 'light' | 'dark' | 'system';
export type AppearanceScheme = 'light' | 'dark';

export const APPEARANCE_PREFERENCES: readonly AppearancePreference[] = ['light', 'dark', 'system'];

export function isAppearancePreference(value: string): value is AppearancePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

/**
 * Resolve the painted theme from a persisted preference and the OS preference.
 * Unknown ids (a custom DSH theme) fall through to the system scheme so the
 * plugin never paints a blank/light-only surface for them.
 */
export function resolveAppearance(preference: string, systemPrefersDark: boolean): AppearanceScheme {
  if (preference === 'dark' || preference === 'light') return preference;
  return systemPrefersDark ? 'dark' : 'light';
}

export interface AppearanceState {
  /** The DSH theme preference (`light` / `dark` / `system`, or a registered theme id). */
  preference: string;
  /** The scheme the host is actually painting now. */
  scheme: AppearanceScheme;
  /** Present only when the current surface can change the shared preference. */
  setPreference?: (preference: AppearancePreference) => void;
}

const AppearanceContext = createContext<AppearanceState | null>(null);

export function AppearanceProvider({ value, children }: { value: AppearanceState | null; children: ReactNode }) {
  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance(): AppearanceState | null {
  return useContext(AppearanceContext);
}

/**
 * Bridge DSH's resolved scheme to the attributes the official Liquid Glass kit reads.
 *
 * The kit resolves dark mode from the nearest `[data-theme]` (or `html.dark`); DSH itself paints
 * with `body[data-ds-dark-theme]`. Writing `data-theme` on `<html>` keeps every glass surface —
 * including portals — aligned with the host, and restoring the previous values on unmount leaves
 * a shared page untouched. Returns a disposer so it can be tested without React.
 */
export function syncDocumentTheme(scheme: AppearanceScheme): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const html = document.documentElement;
  const previousTheme = html.getAttribute('data-theme');
  const previousAppearance = html.getAttribute('data-appearance');
  const previousColorScheme = html.style.colorScheme;
  html.setAttribute('data-theme', scheme);
  html.setAttribute('data-appearance', scheme);
  html.style.colorScheme = scheme;
  return () => {
    if (previousTheme === null) html.removeAttribute('data-theme');
    else html.setAttribute('data-theme', previousTheme);
    if (previousAppearance === null) html.removeAttribute('data-appearance');
    else html.setAttribute('data-appearance', previousAppearance);
    html.style.colorScheme = previousColorScheme;
  };
}

/** Keep the document-level theme attributes in sync while an AppearanceProvider is active. */
export function useDocumentTheme(appearance: AppearanceState | null | undefined): void {
  const scheme = appearance?.scheme;
  useEffect(() => {
    if (!scheme) return undefined;
    return syncDocumentTheme(scheme);
  }, [scheme]);
}
