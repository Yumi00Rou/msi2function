import type { Cell } from '../api/types';
import type { T } from '../i18n';

const show = (v: Cell) => {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (v !== 0 && (Math.abs(v) < 1e-3 || Math.abs(v) >= 1e6)) return v.toExponential(2);
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 10000) / 10000);
  }
  return v;
};

export function ResultTable({ columns, rows, total, t, max = 50 }: { columns: string[]; rows: Cell[][]; total: number; t: T; max?: number }) {
  const shown = (rows ?? []).slice(0, max);
  if (!shown.length) {
    return <div className="mut" style={{ padding: '36px 18px', textAlign: 'center' }}>{t('emptyTable')}</div>;
  }
  const tpl = `repeat(${columns.length}, minmax(0, 1fr))`;
  return (
    <div>
      <div style={{ overflowX: 'auto' }}>
        <div style={{ minWidth: Math.max(560, columns.length * 110) }}>
          <div className="tr th" style={{ gridTemplateColumns: tpl }}>
            {columns.map((c) => <span key={c} className="ell" title={c}>{c}</span>)}
          </div>
          <div style={{ maxHeight: 420, overflowY: 'auto' }}>
            {shown.map((r, i) => (
              <div key={i} className="tr" style={{ gridTemplateColumns: tpl, minHeight: 34 }}>
                {r.map((c, j) => (
                  <span key={j} className={`ell ${j === 0 ? '' : 'mut'}`} style={typeof c === 'number' ? { fontVariantNumeric: 'tabular-nums' } : undefined} title={String(c ?? '')}>
                    {show(c)}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mut" style={{ padding: '8px 18px 12px', fontSize: 12 }}>{t('showingRows', { n: shown.length, t: total.toLocaleString() })}</div>
    </div>
  );
}
