import { createContext, useContext, type ReactNode } from 'react';
import type { AppController } from './useAppController';

const AppContext = createContext<AppController | null>(null);

export function AppProvider({ controller, children }: { controller: AppController; children: ReactNode }) {
  return <AppContext.Provider value={controller}>{children}</AppContext.Provider>;
}

/** Access the reducer state, dispatch and the single controller-owned action surface. */
export function useApp(): AppController {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside <AppProvider>');
  return value;
}
