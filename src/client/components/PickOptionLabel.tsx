import type { ReactNode } from 'react';

/**
 * One-line option label for the board/run-history GlassSelects.
 *
 * IMPORTANT: call this as a plain helper (`PickOptionLabel('需求', text)`), never as
 * `<PickOptionLabel>`. The UI SDK learns an option's display label by walking the React
 * elements passed to SelectItem and reading their children *props* — it does not render
 * function components. A function component hides the prefix span inside its render output,
 * so the closed trigger showed the text without `需求` and then grew the prefix (and width)
 * on hover, when the SDK re-learnt the label from the mounted option. Returning a plain
 * `<span>` element makes the learned label equal at rest, on hover and inside the popup.
 */
export function PickOptionLabel(prefix: string, children: ReactNode) {
  return (
    <span className="fbd-option-label">
      <span className="fbd-pick-prefix">{prefix}</span> {children}
    </span>
  );
}

export default PickOptionLabel;
