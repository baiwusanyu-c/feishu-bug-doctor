/**
 * App-owned toast queue for the Bug 医生 client bundle.
 *
 * The UI SDK's default `toast` is a globalThis singleton, while the bookkeeping that
 * `<ToastRegion>` uses to recognize a toaster is a module-local WeakMap. When DSH hot-reloads
 * this bundle in the same page (install / enable / reinstall), the previous copy's toaster stays
 * on globalThis and the new copy's `<ToastRegion>` throws "Expected a toaster from createToaster()".
 *
 * Keep one toaster inside this bundle, hand it to `<GlassToaster>`, and call it from our actions.
 */
import { createToaster } from './components/liquid-glass/glass-toast';

export const toast = createToaster();
