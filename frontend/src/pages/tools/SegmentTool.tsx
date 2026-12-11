import { useEffect, useRef, useState, type RefObject } from 'react';
import { Info, Send } from 'lucide-react';
import { api, toApiError } from '../../api/api';
import type { SegParams } from '../../api/types';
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

/** Segmentation form values as typed (strings) — shared by Tools and Workflow step 02. */
export type SegForm = { method: 'kmeans' | 'ssc'; k: string; seed: string; r: string; s: string };

export const SEG_DEFAULTS: SegParams = { method: 'kmeans', k: 4, seed: 1, r: 1, s: 3 };

export function segForm(p: Partial<SegParams> = {}): SegForm {
  const v = { ...SEG_DEFAULTS, ...p };
  return { method: v.method, k: String(v.k), seed: String(v.seed), r: String(v.r), s: String(v.s) };
}

export function segValid(f: SegForm): boolean {
  const k = Number(f.k);
  return Number.isInteger(k) && k >= 2 && k <= 12 && Number.isInteger(Number(f.seed)) && Number(f.r) >= 0 && Number(f.r) <= 5 && Number(f.s) >= 0;
}

export function segParams(f: SegForm): SegParams {
  return { method: f.method, k: Number(f.k), seed: Number(f.seed), r: Number(f.r), s: Number(f.s) };
}

/** The Segmentation parameters (method, k, radius, shrinkage, seed). */
export function SegParamFields({ v, set, disabled }: { v: SegForm; set: (f: SegForm) => void; disabled?: boolean }) {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const up = (k: keyof SegForm) => (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value });
  return (
    <>
      <div className="fl"><span>{tt.method}</span>
        <Seg value={v.method} disabled={disabled} options={[{ v: 'kmeans', label: tt.kmeans }, { v: 'ssc', label: tt.ssc }]} onChange={(m) => set({ ...v, method: m })} label={tt.method} />
      </div>
      <label className="fl"><span>{tt.k}</span><input className="fld num" type="number" min={2} max={12} value={v.k} disabled={disabled} onChange={up('k')} /></label>
      <label className="fl"><span className="plabel">{tt.radius}<Hint text={tt.radiusHint} /></span><input className="fld num" type="number" min={0} max={5} value={v.r} disabled={disabled} onChange={up('r')} /></label>
      {v.method === 'ssc' && <label className="fl"><span className="plabel">{tt.shrink}<Hint text={tt.shrinkHint} /></span><input className="fld num" type="number" min={0} value={v.s} disabled={disabled} onChange={up('s')} /></label>}
      <label className="fl"><span>{tt.seed}</span><input className="fld num" type="number" value={v.seed} disabled={disabled} onChange={up('seed')} /></label>
    </>
  );
}

/** Class map plus the linked UMAP of a segmentation result. */
export function SegResultView({ res, mapRef }: { res: SegResult; mapRef?: RefObject<PlotHandle | null> }) {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const [hi, setHi] = useState<number | null>(null);
  useEffect(() => setHi(null), [res]);
  const names = res.sizes.map((n, i) => `${tt.cls} ${i + 1} (${n})`);
  return (
    <div className="flex flex-col gap-4">
      <div className="min-w-0">
        <IonImage ref={mapRef} width={res.width} height={res.height} layers={[]} cmap="viridis" pixelSize={res.pixel_size ?? undefined}
          classes={{ values: res.classes, names, highlight: hi }} onClassClick={(i) => setHi(hi === i ? null : i)} title={`${res.method === 'ssc' ? tt.ssc : tt.kmeans} · k = ${res.k}`} />
      </div>
      {res.umap && (
        <div className="min-w-0" style={{ maxWidth: 640 }}>
          <Scatter points={res.umap} names={names} highlight={hi} onClassClick={(i) => setHi(hi === i ? null : i)} />
        </div>
      )}
    </div>
  );
}

/** "Send to project": the projects whose data is the Tools dataset; picking one makes the result its step-02 regions. */
function SendToProject({ params, res }: { params: SegParams; res: SegResult }) {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const toggle = async () => {
    if (open) return setOpen(false);
    setOpen(true);
    setList(null);
    setErr(null);
    try {
      setList(await api.ToolsMatchingProjects());
    } catch (e) {
      setErr(toApiError(e).message);
    }
  };
  return (
    <span style={{ position: 'relative', display: 'inline-block' }}>
      <button className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => void toggle()}><Send />{tt.sendToProject}</button>
      {open && (
        <>
          <button aria-label={tt.cancel} onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, border: 0, background: 'transparent', cursor: 'default', zIndex: 29 }} />
          <div role="menu" className="menu" style={{ bottom: 40, left: 0, width: 340 }}>
            {err ? <div className="mut" style={{ padding: '8px 12px' }}>{err}</div>
              : !list ? <div className="mut" style={{ padding: '8px 12px' }}>…</div>
              : list.length === 0 ? <div className="mut" style={{ padding: '8px 12px', fontSize: 12.5, lineHeight: 1.5 }}>{tt.sendNone}</div>
              : (
                <>
                  <div className="mut" style={{ padding: '6px 12px', fontSize: 12 }}>{tt.sendPick}</div>
                  {list.map((p) => (
                    <button key={p.id} className="mi" role="menuitem" onClick={() => { setOpen(false); void store.sendSegmentation(p.id, params, res); }}>
                      <span className="ell">{p.name}</span>
                    </button>
                  ))}
                </>
              )}
          </div>
        </>
      )}
    </span>
  );
}

export function SegmentTool() {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const saved = s.tResults.segment as SegResult | undefined;
  const savedParams = s.tResults.segmentParams as SegParams | undefined;
  const [form, setForm] = useState<SegForm>(segForm(savedParams ?? (saved ? { method: saved.method, k: saved.k } : {})));
  const { run, error, last } = useToolRun();
  const map = useRef<PlotHandle>(null);
  // Demo dataset: the recommended method and k.
  const demo = useDemoDefaults();
  useEffect(() => {
    const d = demo?.defaults?.segmentation;
    if (!d || saved) return;
    setForm(segForm({ method: d.method, k: d.k, r: d.r, seed: d.seed }));
  }, [demo]); // eslint-disable-line react-hooks/exhaustive-deps
  const res = saved ?? null;
  const ok = segValid(form);

  const go = async () => {
    const p = segParams(form);
    const out = await run<SegResult>('segment', p);
    if (out) {
      store.setToolResult('segment', out);
      store.setToolResult('segmentParams', p);
    }
  };

  return (
    <ToolFrame
      title={tt.t_seg}
      params={<SegParamFields v={form} set={setForm} />}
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
          <SegResultView res={res} mapRef={map} />
          <div className="flex flex-wrap gap-2.5" style={{ marginTop: 14 }}>
            <button className="btn" onClick={() => store.set({ tGroups: { source: 'segment', names: res.sizes.map((_, i) => `${tt.cls} ${i + 1}`), cells: res.cells }, tOpen: 'diff' })}>{tt.useAsGroups}</button>
            <SendToProject params={savedParams ?? { ...segParams(form), method: res.method, k: res.k }} res={res} />
          </div>
        </>
      )}
    </ToolFrame>
  );
}
