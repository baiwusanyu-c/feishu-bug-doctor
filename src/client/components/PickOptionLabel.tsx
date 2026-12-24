import type { ReactNode } from 'react';

/**
 * One-line option label for the board/run-history GlassSelects. It must be a single flex item:
 * when the prefix span and the text node were separate flex children the prefix got squeezed and
 * wrapped vertically in a narrow popup ("需\n求"). The outer span gives the option one ellipsis box.
 */
export function PickOptionLabel({ prefix, children }: { prefix: string; children: ReactNode }) {
  return (
    <span className="fbd-option-label">
      <span className="fbd-pick-prefix">{prefix}</span> {children}
    </span>
  );
}
