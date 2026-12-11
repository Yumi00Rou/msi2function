import { useEffect, useRef, useState } from 'react';
import { MousePointer2, Pencil, Square as SquareIcon, Spline, Trash2 } from 'lucide-react';
import { api } from '../../api/api';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { IonImage, pixelsInShape, type Roi, type RoiShape } from './plots/IonImage';
import { Spectrum } from './plots/Spectrum';
import { catColor } from './plots/colormaps';
import { toCSV } from './plots/export';
import type { PlotHandle } from './plots/types';
import { ToolFrame, useDemoDefaults, useToolRun } from './ToolFrame';
import type { IonResult } from './IonImageTool';
import { sticks } from './SpectrumTool';
import { toolText } from './text';
import { useUndoable } from '../../hooks/useUndoable';
import { UndoButtons } from '../workflow/StepTitleTools';

type RoiStat = {
  name: string;
  n_pixels: number;
  spectrum: { mz: number[]; intensity: number[] };
  top_peaks: { mz: number; intensity: number }[];
  stats: { mean: number; median: number; sd: number } | null;
};

/** Saves the ROI list for this dataset (restored on the next load). */
export function saveRois(rois: Roi[]) {
  store.setToolResult('rois', rois);
  const path = store.state.tds?.path;
  if (path) void api.ToolsSaveROIs(path, rois).catch((e) => store.fail(e));
}

export function RoiTool() {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const ds = s.tds;
  const rois = (s.tResults.rois as Roi[] | undefined) ?? [];
  const bg = s.tResults.roiBg as { res: IonResult; mz: number } | undefined;
  const stats = s.tResults.roiStats as { rows: RoiStat[]; mz: number | null } | undefined;
  const ionMz = (s.tResults.ion as { p: { mz: number[] } } | undefined)?.p.mz[0];
  const [mz, setMz] = useState(String(bg?.mz ?? ionMz ?? ''));
  const [mode, setMode] = useState<'none' | 'rect' | 'polygon' | 'free'>('rect');
  const [sel, setSel] = useState<string | null>(null);
  const { run, error, last } = useToolRun();
  const plot = useRef<PlotHandle>(null);
  // Demo dataset: the statistics m/z (the example ROIs arrive with the dataset).
  const demo = useDemoDefaults();
  useEffect(() => {
    const d = demo?.defaults?.ion_image;
    if (d && !mz) setMz(String(d.mz));
  }, [demo]); // eslint-disable-line react-hooks/exhaustive-deps
  const spec = useRef<PlotHandle>(null);
  const mzOk = Number(mz) > 0;
  // Undo / redo of ROI drawing, renaming and deleting (spec v4 §4.1).
  const u = useUndoable<Roi[]>(rois, (v) => saveRois(v));
  const nameStart = useRef<Roi[] | null>(null);
  const { clear } = u;
  useEffect(() => clear(), [ds?.path, clear]);

  const showImage = async () => {
    const r = await run<IonResult>('ion_image', { mz: [Number(mz)], tol: 10, unit: 'ppm', normalize: 'tic', upper: 0.99 });
    if (r) store.setToolResult('roiBg', { res: r, mz: Number(mz) });
  };
  const go = async () => {
    if (!ds) return;
    if (!bg || bg.mz !== Number(mz)) await showImage();
    const list = rois.map((r) => ({ name: r.name, cells: pixelsInShape(r.shape, ds.width, ds.height) }));
    const out = await run<RoiStat[]>('roi_stats', { rois: list, mz: mzOk ? Number(mz) : null, tol: 10, unit: 'ppm', normalize: 'tic' });
    if (out) store.setToolResult('roiStats', { rows: out, mz: mzOk ? Number(mz) : null });
  };
  const add = (shape: RoiShape) => {
    const n = rois.length + 1;
    const id = `roi-${Date.now().toString(36)}`;
    void u.commit([...rois, { id, name: `ROI ${n}`, color: catColor(rois.length), shape }]);
    setSel(id);
  };

  const modes = [
    { v: 'none' as const, icon: <MousePointer2 />, label: tt.select },
    { v: 'rect' as const, icon: <SquareIcon />, label: tt.rect },
    { v: 'polygon' as const, icon: <Spline />, label: tt.polygon },
    { v: 'free' as const, icon: <Pencil />, label: tt.free },
  ];

  const params = (
    <>
      <label className="fl"><span>{tt.statsMz}</span>
        <span className="flex gap-1.5">
          <input className={`fld num ${mz && !mzOk ? 'bad' : ''}`} inputMode="decimal" value={mz} onChange={(e) => setMz(e.target.value)} />
          <button className="btn" disabled={!mzOk || !ds || !!s.tBusy} onClick={() => void showImage()}>{tt.showImage}</button>
        </span>
      </label>
      <div className="fl"><span>{tt.draw}</span>
        <span className="flex items-center gap-1">
          <span className="seg" role="group" aria-label={tt.draw}>
            {modes.map((m) => (
              <button key={m.v} className={mode === m.v ? 'on' : ''} aria-pressed={mode === m.v} title={m.label} aria-label={m.label} onClick={() => setMode(m.v)} style={{ display: 'inline-flex', alignItems: 'center' }}>{m.icon}</button>
            ))}
          </span>
          <span style={{ flex: '1 1 auto' }} />
          <UndoButtons u={u} />
        </span>
      </div>
      <div className="fl"><span>{tt.rois}</span>
        {rois.length === 0 && <span className="mut" style={{ fontSize: 13 }}>{tt.noRois}</span>}
        {rois.map((r) => (
          <span key={r.id} className={`roi-row ${sel === r.id ? 'on' : ''}`}>
            <i style={{ background: r.color }} />
            <input className="fld" aria-label={tt.roiName} value={r.name} onFocus={() => { setSel(r.id); nameStart.current = rois; }}
              onBlur={() => { if (nameStart.current) u.record(nameStart.current); nameStart.current = null; }}
              onChange={(e) => saveRois(rois.map((x) => (x.id === r.id ? { ...x, name: e.target.value } : x)))} />
            <button className="ibtn del" title={tt.delRoi} aria-label={`${tt.delRoi} · ${r.name}`} onClick={() => void u.commit(rois.filter((x) => x.id !== r.id))}><Trash2 /></button>
          </span>
        ))}
      </div>
      {rois.length >= 2 && (
        <button className="tbtn" style={{ fontSize: 13 }} onClick={() => ds && store.set({ tGroups: { source: 'roi', names: rois.map((r) => r.name), cells: rois.map((r) => pixelsInShape(r.shape, ds.width, ds.height)) }, tOpen: 'diff' })}>{tt.useAsGroups}</button>
      )}
    </>
  );

  return (
    <div className="undo-scope" tabIndex={-1} onKeyDown={u.onKeyDown}>
    <ToolFrame
      title={tt.t_roi}
      params={params}
      canRun={rois.length > 0}
      onRun={() => void go()}
      last={last}
      error={error}
      exports={bg ? {
        name: 'roi_statistics',
        png: () => plot.current!.toPNG(),
        svg: () => plot.current!.toSVG(),
        csv: stats ? () => toCSV([['roi', 'pixels', `mean_mz_${stats.mz ?? ''}`, 'median', 'sd'], ...stats.rows.map((r) => [r.name, r.n_pixels, r.stats?.mean ?? null, r.stats?.median ?? null, r.stats?.sd ?? null])]) : undefined,
      } : null}
    >
      {bg && ds && (
        <IonImage
          ref={plot}
          width={bg.res.width}
          height={bg.res.height}
          layers={[{ values: bg.res.layers[0].values, label: `m/z ${bg.mz}`, lo: bg.res.layers[0].lo, hi: bg.res.layers[0].hi }]}
          cmap="gray"
          pixelSize={bg.res.pixel_size ?? undefined}
          drawing={{ mode, rois, selectedId: sel, onCreate: add, onSelect: setSel }}
          title={`m/z ${bg.mz}`}
        />
      )}
      {stats && (
        <>
          <div className="tool-table" role="table" style={{ marginTop: 14 }}>
            <div className="tr th" role="row" style={{ gridTemplateColumns: '1.4fr repeat(4, 1fr)' }}>
              <span>{tt.rois}</span><span style={{ textAlign: 'right' }}>{tt.pixels}</span><span style={{ textAlign: 'right' }}>{tt.mean}</span><span style={{ textAlign: 'right' }}>{tt.median}</span><span style={{ textAlign: 'right' }}>{tt.sd}</span>
            </div>
            {stats.rows.map((r) => (
              <div key={r.name} className="tr" role="row" style={{ gridTemplateColumns: '1.4fr repeat(4, 1fr)', fontVariantNumeric: 'tabular-nums' }}>
                <span className="ell">{r.name}</span>
                <span style={{ textAlign: 'right' }}>{r.n_pixels.toLocaleString()}</span>
                {[r.stats?.mean, r.stats?.median, r.stats?.sd].map((v, i) => <span key={i} style={{ textAlign: 'right' }}>{v == null ? '—' : Number(v.toPrecision(4)).toLocaleString()}</span>)}
              </div>
            ))}
          </div>
          {stats.rows.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <Spectrum
                ref={spec}
                {...sticks(stats.rows[0].spectrum.mz, stats.rows[0].spectrum.intensity)}
                series={stats.rows.slice(1).map((r, i) => ({ label: r.name, color: rois[i + 1]?.color ?? catColor(i + 1), ...sticks(r.spectrum.mz, r.spectrum.intensity) }))}
                label={stats.rows[0].name}
                onPeakClick={(m) => store.set({ tIonMz: m, tOpen: 'ion' })}
              />
            </div>
          )}
        </>
      )}
    </ToolFrame>
    </div>
  );
}
