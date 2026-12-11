// Step 06 "k – criterion" curve (k_selection.tsv): silhouette minus the
// permutation baseline per k. Filled points = eligible k, the selected k is
// highlighted. Clicking another k offers to switch to Fixed k and run step 06 again.
import { useState } from 'react';
import type { Project } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Axes, Empty, Legend, frame, ticks, useWidth } from '../../components/charts';
import type { Table } from '../../store/useResult';

const isTrue = (v: string) => v.toLowerCase() === 'true';

export function KCurve({ ks, p }: { ks: Table; p: Project }) {
  const { s, t } = useApp();
  const [ref, width] = useWidth();
  const [pick, setPick] = useState<number | null>(null);
  const x = ks.num('k');
  const diff = ks.has('difference') ? ks.num('difference') : ks.num('silhouette').map((v, i) => v - (ks.num('null_mean')[i] ?? 0));
  const elig = ks.has('eligible') ? ks.str('eligible').map(isTrue) : x.map(() => true);
  const selIdx = ks.str('selected').findIndex(isTrue);
  const sel = selIdx >= 0 ? x[selIdx] : undefined;
  const ys = diff.filter(Number.isFinite);
  if (!x.length || !ys.length) return <Empty>—</Empty>;
  const lo = Math.min(0, ...ys), hi = Math.max(0, ...ys);
  const pad = (hi - lo) * 0.12 || 0.1;
  const f = frame([Math.min(...x) - 0.5, Math.max(...x) + 0.5], [lo - (lo < 0 ? pad : 0), hi + pad], { W: width, H: Math.min(260, Math.max(200, width * 0.55)) });
  const busy = !!s.job;
  const fixedK = p.params.s6.kMode === 'fixed' ? p.params.s6.k : undefined;
  const yt = ticks(f.y[0], f.y[1], 4);
  const run = async () => {
    if (pick == null) return;
    const ok = await store.saveStep('s6', { ...p.params.s6, kMode: 'fixed', k: pick });
    setPick(null);
    if (ok) {
      store.selectStep('s6');
      await store.runSteps(['s6']);
    }
  };
  return (
    <div ref={ref} className="flex flex-col gap-2">
      <Axes f={f} xLabel="k" yLabel={t('kCrit')} label={t('kCurve')} xTicks={x} yTicks={yt}>
        <line x1={f.L} x2={f.W - f.R} y1={f.sy(0)} y2={f.sy(0)} stroke="var(--color-faint)" strokeDasharray="3 3" />
        {sel != null && <rect x={f.sx(sel - 0.5)} width={f.sx(sel + 0.5) - f.sx(sel - 0.5)} y={f.T} height={f.H - f.B - f.T} fill="var(--color-hl)" opacity={0.7} />}
        {fixedK != null && fixedK !== sel && <line x1={f.sx(fixedK)} x2={f.sx(fixedK)} y1={f.T} y2={f.H - f.B} stroke="var(--c2)" strokeDasharray="4 3" />}
        <polyline points={x.map((k, i) => `${f.sx(k)},${f.sy(diff[i])}`).join(' ')} fill="none" stroke="var(--c1)" strokeWidth={1.8} />
        {x.map((k, i) => Number.isFinite(diff[i]) && (
          <g key={k} className="kpt" style={{ cursor: busy ? 'default' : 'pointer' }} onClick={() => !busy && k !== sel && setPick(k)}>
            <circle cx={f.sx(k)} cy={f.sy(diff[i])} r={12} fill="transparent" />
            <circle cx={f.sx(k)} cy={f.sy(diff[i])} r={k === sel ? 6 : k === pick ? 5 : 3.8}
              fill={elig[i] ? 'var(--c1)' : 'var(--color-bg)'} stroke={k === pick ? 'var(--c2)' : 'var(--c1)'} strokeWidth={k === sel || k === pick ? 2.5 : 1.5} />
            <title>{`k = ${k} · ${diff[i].toFixed(4)} · ${elig[i] ? t('kEligible') : t('kIneligible')}${k === sel ? ` · ${t('kSelected')}` : ''}`}</title>
          </g>
        ))}
        {sel != null && <text x={f.sx(sel)} y={f.T + 12} textAnchor="middle" className="vtk" style={{ fontWeight: 600 }}>{t('kSelected')}</text>}
      </Axes>
      <Legend items={[{ label: t('kEligible'), color: 'var(--c1)' }, { label: t('kIneligible'), color: 'var(--c1)', shape: 'ring' }, ...(sel != null ? [{ label: `${t('kSelected')}: k = ${sel}`, color: 'var(--color-hl)', shape: 'square' as const }] : [])]} />
      {pick != null ? (
        <div className="msg" role="alertdialog" style={{ margin: 0, flexWrap: 'wrap', gap: 10 }}>
          <span style={{ flex: '1 1 240px' }}>{t('kPickAsk', { k: pick })}{!elig[x.indexOf(pick)] ? ` ${t('kPickInelig')}` : ''}</span>
          <button className="btn sm p" disabled={busy} onClick={() => void run()}>{t('kPickRun', { k: pick })}</button>
          <button className="btn sm q" onClick={() => setPick(null)}>{t('cancel')}</button>
        </div>
      ) : (
        <span className="mut" style={{ fontSize: 12 }}>{t('kPickHint')}</span>
      )}
    </div>
  );
}
