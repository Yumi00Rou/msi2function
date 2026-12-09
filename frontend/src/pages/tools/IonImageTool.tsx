import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Seg } from '../../components/ui';
import { IonImage, type IonHoverInfo } from './plots/IonImage';
import type { Cmap } from './plots/colormaps';
import { toCSV } from './plots/export';
import type { PlotHandle } from './plots/types';
import { ToolFrame, useDemoDefaults, useToolRun } from './ToolFrame';
import { toolText } from './text';

export type IonResult = {
  width: number;
  height: number;
  pixel_size: number | null;
  layers: { mz: number; values: (number | null)[]; lo: number; hi: number; max: number }[];
};

export type IonParams = { mz: number[]; tol: number; unit: 'ppm' | 'da'; normalize: 'none' | 'tic' | 'rms'; upper: number };

const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

export function IonImageTool() {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const saved = s.tResults.ion as { res: IonResult; p: IonParams; cmap: Cmap } | undefined;
  const [mzs, setMzs] = useState<string[]>(saved ? saved.p.mz.map(String) : ['']);
  const [tol, setTol] = useState(String(saved?.p.tol ?? 10));
  const [unit, setUnit] = useState<'ppm' | 'da'>(saved?.p.unit ?? 'ppm');
  const [norm, setNorm] = useState<'none' | 'tic' | 'rms'>(saved?.p.normalize ?? 'none');
  const [upper, setUpper] = useState(String((saved?.p.upper ?? 0.99) * 100));
  const [cmap, setCmap] = useState<Cmap>(saved?.cmap ?? 'viridis');
  const [hover, setHover] = useState<IonHoverInfo | null>(null);
  const { run, error, last } = useToolRun();
  const plot = useRef<PlotHandle>(null);
  const res = saved?.res ?? null;

  const vals = mzs.map(num);
  const ok = vals.every((v) => Number.isFinite(v) && v > 0) && Number(tol) > 0 && Number(upper) > 0 && Number(upper) <= 100;
  const go = async (override?: number[]) => {
    const p: IonParams = { mz: override ?? vals, tol: Number(tol), unit, normalize: norm, upper: Number(upper) / 100 };
    const r = await run<IonResult>('ion_image', p);
    if (r) store.setToolResult('ion', { res: r, p, cmap });
  };

  // Demo dataset: an m/z with a clear cortex / medulla difference, ready to run.
  const demo = useDemoDefaults();
  useEffect(() => {
    const d = demo?.defaults?.ion_image;
    if (!d || saved || mzs.some((m) => m.trim())) return;
    setMzs([String(d.mz)]);
    setTol(String(d.tol));
    setUnit(d.unit);
    setNorm(d.normalize);
    setCmap(d.cmap as Cmap);
  }, [demo]); // eslint-disable-line react-hooks/exhaustive-deps

  // An m/z handed over from Mean spectrum / Differential markers runs straight away.
  useEffect(() => {
    const m = s.tIonMz;
    if (m == null || !s.tds) return;
    store.set({ tIonMz: null });
    setMzs([String(m)]);
    void go([m]);
  }, [s.tIonMz]); // eslint-disable-line react-hooks/exhaustive-deps

  const layers = res ? res.layers.map((l) => ({ values: l.values, label: `m/z ${l.mz}`, lo: l.lo, hi: l.hi })) : [];
  const csv = () => {
    if (!res) return '';
    const rows: (string | number | null)[][] = [['x', 'y', ...res.layers.map((l) => `mz_${l.mz}`)]];
    for (let i = 0; i < res.width * res.height; i++) {
      if (res.layers[0].values[i] == null) continue;
      rows.push([(i % res.width) + 1, Math.floor(i / res.width) + 1, ...res.layers.map((l) => l.values[i])]);
    }
    return toCSV(rows);
  };

  const params = (
    <>
      {mzs.map((m, i) => (
        <label key={i} className="fl">
          <span>{tt.mz}{mzs.length > 1 ? ` · ${'RGB'[i]}` : ''}</span>
          <span className="flex gap-1.5">
            <input className={`fld num ${m && !(num(m) > 0) ? 'bad' : ''}`} inputMode="decimal" value={m} autoFocus={i === 0} onChange={(e) => setMzs(mzs.map((x, j) => (j === i ? e.target.value : x)))} onKeyDown={(e) => e.key === 'Enter' && ok && void go()} />
            {i > 0 && <button className="ibtn" title={tt.removeMz} aria-label={tt.removeMz} onClick={() => setMzs(mzs.filter((_, j) => j !== i))}><Minus /></button>}
          </span>
        </label>
      ))}
      {mzs.length < 3 && <button className="tbtn" style={{ fontSize: 13, marginBottom: 14 }} onClick={() => setMzs([...mzs, ''])}><Plus />{tt.addMz}</button>}
      <div className="fl"><span>{tt.tolerance}</span>
        <span className="flex items-center gap-2">
          <input className="fld num" inputMode="decimal" value={tol} onChange={(e) => setTol(e.target.value)} />
          <Seg value={unit} options={[{ v: 'ppm', label: 'ppm' }, { v: 'da', label: 'Da' }]} onChange={setUnit} label={tt.tolerance} />
        </span>
      </div>
      <label className="fl"><span>{tt.colormap}</span>
        <select className="fld" style={{ maxWidth: 200 }} value={cmap} disabled={mzs.length > 1} onChange={(e) => { const c = e.target.value as Cmap; setCmap(c); if (saved) store.setToolResult('ion', { ...saved, cmap: c }); }}>
          {(['viridis', 'magma', 'inferno', 'gray'] as const).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <div className="fl"><span>{tt.normalize}</span>
        <Seg value={norm} options={[{ v: 'none', label: tt.none }, { v: 'tic', label: 'TIC' }, { v: 'rms', label: 'RMS' }]} onChange={setNorm} label={tt.normalize} />
      </div>
      <label className="fl"><span>{tt.upper}</span>
        <input className="fld num" inputMode="decimal" value={upper} onChange={(e) => setUpper(e.target.value)} />
      </label>
    </>
  );

  return (
    <ToolFrame
      title={tt.t_ion}
      params={params}
      canRun={ok}
      onRun={() => void go()}
      last={last}
      error={error}
      exports={res ? { name: `ion_image_${res.layers.map((l) => l.mz).join('_')}`, png: () => plot.current!.toPNG(), svg: () => plot.current!.toSVG(), csv } : null}
    >
      {res && (
        <>
          <IonImage
            ref={plot}
            width={res.width}
            height={res.height}
            layers={layers}
            cmap={cmap}
            pixelSize={res.pixel_size ?? undefined}
            onHover={setHover}
            title={layers.map((l) => l.label).join(' · ')}
          />
          <div className="mut tool-hover">{hover ? `x ${hover.x} · y ${hover.y} · ${hover.values.map((v) => (v == null ? '—' : Number(v.toPrecision(4)))).join(' / ')}` : ' '}</div>
        </>
      )}
    </ToolFrame>
  );
}
