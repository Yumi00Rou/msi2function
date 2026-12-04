import type { Cell } from '../api/types';
import type { T } from '../i18n';

const FDR_CUT = 0.05;
const FC_CUT = 0.25;

/** Volcano plot drawn as SVG from de_features rows (feature, mz, log2fc, p, fdr, direction, is_de). */
export function VolcanoPlot({ columns, rows, reference, comparison, t }: { columns: string[]; rows: Cell[][]; reference: string; comparison: string; t: T }) {
  const ix = (n: string) => columns.indexOf(n);
  const iFc = ix('log2fc');
  const iFdr = ix('fdr');
  const iF = ix('feature');
  const pts = rows
    .map((r) => {
      const fc = Number(r[iFc]);
      const fdr = Math.max(Number(r[iFdr]), 1e-300);
      return { fc, y: -Math.log10(fdr), fdr, id: String(r[iF]) };
    })
    .filter((p) => Number.isFinite(p.fc) && Number.isFinite(p.y));

  const W = 620, H = 340, L = 52, R = 14, T = 12, B = 40;
  const pw = W - L - R, ph = H - T - B;
  const xMax = Math.max(1, Math.ceil(Math.max(...pts.map((p) => Math.abs(p.fc))) * 2) / 2);
  const yMax = Math.max(2, Math.ceil(Math.max(...pts.map((p) => p.y))));
  const sx = (v: number) => L + ((v + xMax) / (2 * xMax)) * pw;
  const sy = (v: number) => T + ph - (v / yMax) * ph;
  const xTicks = [-xMax, -xMax / 2, 0, xMax / 2, xMax];
  const yStep = yMax > 10 ? Math.ceil(yMax / 5) : yMax > 5 ? 2 : 1;
  const yTicks = Array.from({ length: Math.floor(yMax / yStep) + 1 }, (_, i) => i * yStep);

  const sig = (p: (typeof pts)[number]) => p.fdr < FDR_CUT && Math.abs(p.fc) > FC_CUT;
  const ns = pts.filter((p) => !sig(p));
  const up = pts.filter((p) => sig(p) && p.fc > 0);
  const dn = pts.filter((p) => sig(p) && p.fc < 0);

  return (
    <div className="flex flex-col items-center gap-3.5" style={{ padding: '20px 18px 18px' }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('volcano')} style={{ width: '100%', maxWidth: W, height: 'auto', fontFamily: 'inherit' }}>
        {/* axes */}
        <line x1={L} y1={T + ph} x2={L + pw} y2={T + ph} stroke="var(--color-ink)" />
        <line x1={L} y1={T} x2={L} y2={T + ph} stroke="var(--color-ink)" />
        {xTicks.map((v) => (
          <g key={`x${v}`}>
            <line x1={sx(v)} y1={T + ph} x2={sx(v)} y2={T + ph + 4} stroke="var(--color-ink)" />
            <text x={sx(v)} y={T + ph + 16} fontSize={11} textAnchor="middle" fill="var(--color-ink-3)">{v}</text>
          </g>
        ))}
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line x1={L - 4} y1={sy(v)} x2={L} y2={sy(v)} stroke="var(--color-ink)" />
            <text x={L - 7} y={sy(v) + 4} fontSize={11} textAnchor="end" fill="var(--color-ink-3)">{v}</text>
          </g>
        ))}
        {/* thresholds */}
        <line x1={L} x2={L + pw} y1={sy(-Math.log10(FDR_CUT))} y2={sy(-Math.log10(FDR_CUT))} stroke="var(--color-faint)" strokeDasharray="4 3" />
        <line x1={sx(-FC_CUT)} x2={sx(-FC_CUT)} y1={T} y2={T + ph} stroke="var(--color-faint)" strokeDasharray="4 3" />
        <line x1={sx(FC_CUT)} x2={sx(FC_CUT)} y1={T} y2={T + ph} stroke="var(--color-faint)" strokeDasharray="4 3" />
        {/* points */}
        {ns.map((p) => <circle key={p.id} cx={sx(p.fc)} cy={sy(p.y)} r={2.6} fill="none" stroke="var(--color-dis)" strokeWidth={0.9} />)}
        {dn.map((p) => <rect key={p.id} x={sx(p.fc) - 3.5} y={sy(p.y) - 3.5} width={7} height={7} rx={1} fill="var(--color-ink-2)" stroke="var(--color-bg)" strokeWidth={1}><title>{`${p.id} · log2FC ${p.fc}`}</title></rect>)}
        {up.map((p) => <circle key={p.id} cx={sx(p.fc)} cy={sy(p.y)} r={4} fill="var(--color-run)" stroke="var(--color-bg)" strokeWidth={1}><title>{`${p.id} · log2FC ${p.fc}`}</title></circle>)}
        <text x={L + pw / 2} y={H - 4} fontSize={12} textAnchor="middle" fill="var(--color-ink-3)">{`log2FC (${comparison} / ${reference})`}</text>
        <text x={14} y={T + ph / 2} fontSize={12} textAnchor="middle" fill="var(--color-ink-3)" transform={`rotate(-90 14 ${T + ph / 2})`}>{t('axP')}</text>
      </svg>
      <div className="flex flex-wrap items-center justify-center" style={{ gap: '8px 20px', fontSize: 12.5, color: 'var(--color-ink-3)' }}>
        <span className="inline-flex items-center gap-2"><span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--color-run)' }} />{t('higherIn', { r: comparison })} · {up.length}</span>
        <span className="inline-flex items-center gap-2"><span style={{ width: 10, height: 10, background: 'var(--color-ink-2)', borderRadius: 1 }} />{t('higherIn', { r: reference })} · {dn.length}</span>
        <span className="inline-flex items-center gap-2"><span style={{ width: 8, height: 8, borderRadius: '50%', border: '1px solid var(--color-dis)' }} />{t('notSig')} · {ns.length}</span>
      </div>
      <span className="mut" style={{ fontSize: 12 }}>{t('volNote', { n: rows.length })}</span>
    </div>
  );
}
