import { useMemo, useRef, useState } from 'react';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Spectrum } from './plots/Spectrum';
import { pixelsInShape, type Roi } from './plots/IonImage';
import { toCSV } from './plots/export';
import type { PlotHandle } from './plots/types';
import { ToolFrame, useToolRun } from './ToolFrame';
import { toolText } from './text';

export type SpecResult = { mz: number[]; intensity: number[]; n_pixels: number; peaks: { mz: number; intensity: number }[] };

/** Aligned peaks drawn as sticks: (mz, 0) (mz, I) (mz, 0) for every peak. */
export function sticks(mz: number[], intensity: number[]) {
  const x: number[] = [], y: number[] = [];
  mz.forEach((m, i) => { x.push(m, m, m); y.push(0, intensity[i], 0); });
  return { mz: x, intensity: y };
}

export function SpectrumTool() {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const rois = (s.tResults.rois as Roi[] | undefined) ?? [];
  const saved = s.tResults.spec as { res: SpecResult; scope: string } | undefined;
  const [scope, setScope] = useState<string>(saved?.scope ?? '');
  const [nPeaks, setNPeaks] = useState('100');
  const { run, error, last } = useToolRun();
  const plot = useRef<PlotHandle>(null);
  const res = saved?.res ?? null;
  const st = useMemo(() => (res ? sticks(res.mz, res.intensity) : null), [res]);

  const go = async () => {
    const roi = rois.find((r) => r.id === scope);
    const p: Record<string, unknown> = { n_peaks: Number(nPeaks) || 100 };
    if (roi && s.tds) p.cells = pixelsInShape(roi.shape, s.tds.width, s.tds.height);
    const r = await run<SpecResult>('mean_spectrum', p);
    if (r) store.setToolResult('spec', { res: r, scope });
  };
  const toIon = (mz: number) => store.set({ tIonMz: mz, tOpen: 'ion' });

  const params = (
    <>
      <label className="fl"><span>{tt.scope}</span>
        <select className="fld" style={{ maxWidth: 240 }} value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="">{tt.allPixels}</option>
          {rois.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      <label className="fl"><span>{tt.nPeaks}</span>
        <input className="fld num" inputMode="numeric" value={nPeaks} onChange={(e) => setNPeaks(e.target.value)} />
      </label>
    </>
  );

  return (
    <ToolFrame
      title={tt.t_spec}
      params={params}
      canRun={Number(nPeaks) > 0}
      onRun={() => void go()}
      last={last}
      error={error}
      exports={res ? {
        name: 'mean_spectrum',
        png: () => plot.current!.toPNG(),
        svg: () => plot.current!.toSVG(),
        csv: () => toCSV([['mz', 'mean_intensity'], ...res.peaks.map((p) => [p.mz, p.intensity])]),
      } : null}
    >
      {res && st && (
        <>
          <div className="mut" style={{ fontSize: 12.5, marginBottom: 6 }}>{tt.pixelsN.replace('{n}', res.n_pixels.toLocaleString())}</div>
          <Spectrum ref={plot} mz={st.mz} intensity={st.intensity} peaks={res.peaks} onPeakClick={toIon} label={tt.t_spec} />
          <div className="tool-table" role="table">
            <div className="tr th" role="row" style={{ gridTemplateColumns: '1fr 1fr' }}><span>m/z</span><span style={{ textAlign: 'right' }}>{tt.intensity}</span></div>
            {res.peaks.slice(0, 200).map((p) => (
              <div key={p.mz} className="tr" role="row" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <button className="plink" onClick={() => toIon(p.mz)} title={tt.t_ion}>{p.mz.toFixed(4)}</button>
                <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{Number(p.intensity.toPrecision(4)).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </ToolFrame>
  );
}
