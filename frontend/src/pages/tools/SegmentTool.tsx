import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Seg } from '../../components/ui';
import { IonImage } from './plots/IonImage';
import { Scatter } from './plots/Scatter';
import { toCSV } from './plots/export';
import type { PlotHandle } from './plots/types';
import { ToolFrame, useDemoDefaults, useToolRun } from './ToolFrame';
import { toolText } from './text';

export type SegResult = {
  width: number;
  height: number;
  pixel_size: number | null;
  method: 'kmeans' | 'ssc';
  k: number;
  classes: (number | null)[];
  sizes: number[];
  n_features: number;
  umap: { x: number; y: number; c: number; cell: number }[] | null;
  cells: number[][];
};

const Hint = ({ text }: { text: string }) => (
  <span className="hint" tabIndex={0} role="img" title={text} aria-label={text}><Info /></span>
);

export function SegmentTool() {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const saved = s.tResults.segment as SegResult | undefined;
  const [method, setMethod] = useState<'kmeans' | 'ssc'>(saved?.method ?? 'kmeans');
  const [k, setK] = useState(String(saved?.k ?? 4));
  const [seed, setSeed] = useState('1');
  const [r, setR] = useState('1');
  const [sh, setSh] = useState('3');
  const [hi, setHi] = useState<number | null>(null);
  const { run, error, last } = useToolRun();
  const map = useRef<PlotHandle>(null);
  // Demo dataset: the recommended method and k.
  const demo = useDemoDefaults();
  useEffect(() => {
    const d = demo?.defaults?.segmentation;
    if (!d || saved) return;
    setMethod(d.method);
    setK(String(d.k));
    setR(String(d.r));
    setSeed(String(d.seed));
  }, [demo]); // eslint-disable-line react-hooks/exhaustive-deps
  const res = saved ?? null;
  const names = res ? res.sizes.map((n, i) => `${tt.cls} ${i + 1} (${n})`) : [];
  const ok = Number.isInteger(Number(k)) && Number(k) >= 2 && Number(k) <= 12 && Number.isInteger(Number(seed)) && Number(r) >= 0 && Number(r) <= 5 && Number(sh) >= 0;

  const go = async () => {
    const p = { method, k: Number(k), seed: Number(seed), r: Number(r), s: Number(sh) };
    const out = await run<SegResult>('segment', p);
    if (out) {
      setHi(null);
      store.setToolResult('segment', out);
    }
  };

  const params = (
    <>
      <div className="fl"><span>{tt.method}</span>
        <Seg value={method} options={[{ v: 'kmeans', label: tt.kmeans }, { v: 'ssc', label: tt.ssc }]} onChange={setMethod} label={tt.method} />
      </div>
      <label className="fl"><span>{tt.k}</span><input className="fld num" type="number" min={2} max={12} value={k} onChange={(e) => setK(e.target.value)} /></label>
      <label className="fl"><span className="plabel">{tt.radius}<Hint text={tt.radiusHint} /></span><input className="fld num" type="number" min={0} max={5} value={r} onChange={(e) => setR(e.target.value)} /></label>
      {method === 'ssc' && <label className="fl"><span className="plabel">{tt.shrink}<Hint text={tt.shrinkHint} /></span><input className="fld num" type="number" min={0} value={sh} onChange={(e) => setSh(e.target.value)} /></label>}
      <label className="fl"><span>{tt.seed}</span><input className="fld num" type="number" value={seed} onChange={(e) => setSeed(e.target.value)} /></label>
    </>
  );

  return (
    <ToolFrame
      title={tt.t_seg}
      params={params}
      canRun={ok}
      onRun={() => void go()}
      last={last}
      error={error}
      exports={res ? {
        name: `segmentation_${res.method}_k${res.k}`,
        png: () => map.current!.toPNG(),
        svg: () => map.current!.toSVG(),
        csv: () => {
          const rows: (string | number | null)[][] = [['x', 'y', 'class']];
          res.classes.forEach((c, i) => { if (c != null) rows.push([(i % res.width) + 1, Math.floor(i / res.width) + 1, c + 1]); });
          return toCSV(rows);
        },
      } : null}
    >
      {res && (
        <>
          <div className="flex flex-col gap-4">
            <div className="min-w-0">
              <IonImage ref={map} width={res.width} height={res.height} layers={[]} cmap="viridis" pixelSize={res.pixel_size ?? undefined}
                classes={{ values: res.classes, names, highlight: hi }} onClassClick={(i) => setHi(hi === i ? null : i)} title={`${res.method === 'ssc' ? tt.ssc : tt.kmeans} · k = ${res.k}`} />
            </div>
            {res.umap && (
              <div className="min-w-0" style={{ maxWidth: 640 }}>
                <Scatter points={res.umap} names={names} highlight={hi} onClassClick={(i) => setHi(hi === i ? null : i)} />
              </div>
            )}
          </div>
          <div style={{ marginTop: 14 }}>
            <button className="btn" onClick={() => store.set({ tGroups: { source: 'segment', names: res.sizes.map((_, i) => `${tt.cls} ${i + 1}`), cells: res.cells }, tOpen: 'diff' })}>{tt.useAsGroups}</button>
          </div>
        </>
      )}
    </ToolFrame>
  );
}
