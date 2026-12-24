/** Pure UI-state helpers shared by the settings page and its tests. */

/** What a configured credential field shows while it is not being edited. */
export const SECRET_MASK = '••••••••••••';

/**
 * A configured credential is rendered as filled password dots until the user focuses it.
 * While editing (or when unconfigured), the typed draft is shown.
 */
export function secretFieldValue(options: { configured: boolean; editing: boolean; draft: string }): string {
  return options.configured && !options.editing ? SECRET_MASK : options.draft;
}

/**
 * Compute the inner scroller's target `scrollTop` for a section, relative to the scroller itself.
 * Settings navigation must never call `scrollIntoView` because that also scrolls DSH's
 * overflow-hidden ancestors and leaves the plugin panel blank below.
 */
export function scrollTopForSection(
  scroller: { scrollTop: number; top: number },
  targetTop: number,
  offset = 16,
): number {
  return Math.max(0, scroller.scrollTop + targetTop - scroller.top - offset);
}
