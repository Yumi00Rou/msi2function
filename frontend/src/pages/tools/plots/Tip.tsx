import type { ReactNode } from 'react';

/** In-component hover tooltip, absolutely positioned relative to the nearest positioned ancestor. */
export function Tip({ x, y, cw, children }: { x: number; y: number; cw: number; children: ReactNode }) {
  const flip = x > cw - 180;
  return (
    <div
      role="tooltip"
      style={{
        position: 'absolute', left: x + (flip ? -12 : 12), top: y + 12, transform: flip ? 'translateX(-100%)' : undefined,
        pointerEvents: 'none', zIndex: 5, padding: '5px 8px', borderRadius: 6, whiteSpace: 'nowrap',
        background: 'var(--color-bg)', color: 'var(--color-ink)', border: '1px solid var(--color-line)',
        boxShadow: '0 4px 14px rgba(0,0,0,0.12)', fontSize: 12, lineHeight: 1.5, fontVariantNumeric: 'tabular-nums',
      }}
    >
      {children}
    </div>
  );
}
