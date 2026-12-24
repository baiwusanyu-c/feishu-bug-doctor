import { StrictMode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Toaster } from '@ui-sdk/react/toast';

/**
 * DSH reloads a plugin's client bundle through HMR in the same page (also after removing and
 * reinstalling it). The UI SDK's default `toast` is a globalThis singleton, but the bookkeeping
 * `<ToastRegion>` uses to read a toaster is a module-local WeakMap. A fresh bundle copy that
 * inherits the previous copy's globalThis toaster throws "Expected a toaster from createToaster()."
 *
 * Seed globalThis with a stale toaster from "an earlier module copy" before App is imported, then
 * check that our page still mounts and its own toaster can show a toast.
 */
describe('client toaster after a bundle reload in the same page', () => {
  it('renders and shows toasts even when globalThis holds a stale toaster from another copy', async () => {
    const key = Symbol.for('ui-sdk.toast@1');
    const holder = globalThis as unknown as Record<symbol, unknown>;
    const previous = holder[key];
    const stale = Object.assign(() => 'stale-toast', {
      success: () => 'stale-toast',
      error: () => 'stale-toast',
      info: () => 'stale-toast',
      warning: () => 'stale-toast',
      loading: () => 'stale-toast',
      promise: () => 'stale-toast',
      dismiss: () => {},
      subscribe: () => () => {},
      toasts: () => [],
    }) as unknown as Toaster;

    holder[key] = stale;
    try {
      const { BugDoctorApp } = await import('../../src/client/App');
      const { toast } = await import('../../src/client/toast');
      const { createDemoSnapshot } = await import('../../src/client/lib/fixtures');
      const { MockBugDoctorApi } = await import('../../src/client/lib/mockApi');
      const snapshot = createDemoSnapshot();
      const api = new MockBugDoctorApi(snapshot);

      render(
        <StrictMode>
          <BugDoctorApp api={api} initialSnapshot={snapshot} initialRoute={{ page: 'projects' }} syncHash={false} />
        </StrictMode>,
      );

      expect(await screen.findByRole('heading', { name: 'Bug 医生' })).toBeInTheDocument();

      await act(async () => {
        toast.success('热重载后仍然可以通知');
      });
      expect(await screen.findByText('热重载后仍然可以通知')).toBeInTheDocument();
    } finally {
      if (previous === undefined) delete holder[key];
      else holder[key] = previous;
    }
  });
});
