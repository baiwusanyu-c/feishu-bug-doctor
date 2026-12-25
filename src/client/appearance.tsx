import { createContext, useContext, type ReactNode } from 'react';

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
