import { useEffect, useRef } from 'react';
import type { T } from '../i18n';

const colour = (l: string) => {
  if (/error|cannot|failed/i.test(l)) return 'var(--color-err)';
  if (/##PROGRESS .* cached /.test(l) || /##PROGRESS cached/.test(l)) return 'var(--color-faint)';
  if (/##PROGRESS/.test(l)) return 'var(--color-run)';
  return 'var(--color-ink-2)';
};

/** Shows the last lines of a run log (the store keeps at most 2000). Auto-scrolls while following. */
export function LogPanel({ lines, t, title, path, bare }: { lines: string[]; t: T; title?: string; path?: string; bare?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  if (bare) {
    return (
      <div ref={box} className="log" style={{ padding: '10px 18px 14px', maxHeight: 280, overflowY: 'auto' }}>
        {path && <div className="mut" style={{ fontFamily: 'var(--font-sans)', paddingBottom: 6 }}>{path}</div>}
        {lines.length === 0 && <div className="mut" style={{ fontFamily: 'var(--font-sans)' }}>{t('logEmpty')}</div>}
        {lines.map((l, i) => <div key={i} style={{ color: colour(l) }}>{l}</div>)}
      </div>
    );
  }
  return (
    <section className="card">
      <div className="ch">
        <span className="h2">{title ?? t('log')}</span>
        <span style={{ flex: '1 1 auto' }} />
        {path && <span className="mut ell" style={{ fontSize: 12 }}>{path}</span>}
        <span className="mut" style={{ fontSize: 12 }}>{t('logLines', { n: lines.length })}</span>
      </div>
      <div ref={box} className="log" style={{ padding: '10px 18px 14px', maxHeight: 260, overflowY: 'auto' }}>
        {lines.length === 0 && <div className="mut" style={{ fontFamily: 'var(--font-sans)' }}>{t('logEmpty')}</div>}
        {lines.map((l, i) => <div key={i} style={{ color: colour(l) }}>{l}</div>)}
      </div>
    </section>
  );
}
