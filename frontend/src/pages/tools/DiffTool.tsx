import { useEffect, useMemo, useRef, useState } from 'react';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Seg } from '../../components/ui';
import { pixelsInShape, IonImage, type Roi } from './plots/IonImage';
import { Volcano } from './plots/Volcano';
import { Heatmap } from './plots/Heatmap';
import { BoxPlot } from './plots/BoxPlot';
import { toCSV } from './plots/export';
import type { PlotHandle } from './plots/types';
import { ToolFrame, useDemoDefaults, useToolRun } from './ToolFrame';
import type { IonResult } from './IonImageTool';
import type { SegResult } from './SegmentTool';
import { fill, toolText } from './text';

type Row = { mz: number; log2fc: number; p: number; padj: number; mean_a: number; mean_b: number; direction: 'up' | 'down' | 'ns' };
type DiffResult = { table: Row[]; n_a: number; n_b: number; method: string; heat: { mz: number[]; matrix: number[][]; n_a: number; n_b: number } };
type GroupVals = { name: string; stats: { min: number; q1: number; median: number; q3: number; max: number; n: number }; points: number[] }[];

export function DiffTool() {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const ds = s.tds;
  const rois = (s.tResults.rois as Roi[] | undefined) ?? [];
  const seg = s.tResults.segment as SegResult | undefined;
  const handed = s.tGroups;
  const [source, setSource] = useState<'roi' | 'segment'>(handed?.source ?? (rois.length >= 2 ? 'roi' : 'segment'));
  const groups = useMemo(() => {
    if (!ds) return { names: [] as string[], cells: [] as number[][] };
    if (handed && handed.source === source) return handed;
    if (source === 'roi') return { names: rois.map((r) => r.name), cells: rois.map((r) => pixelsInShape(r.shape, ds.width, ds.height)) };
    if (seg) return { names: seg.sizes.map((_, i) => `${tt.cls} ${i + 1}`), cells: seg.cells };
    return { names: [], cells: [] };
  }, [ds, handed, source, rois, seg, tt.cls]);
  const [a, setA] = useState(0);
  const [b, setB] = useState(1);
  const [method, setMethod] = useState<'wilcoxon' | 't'>('wilcoxon');
  const [fc, setFc] = useState('1');
  const [pthr, setPthr] = useState('0.05');
  const [topN, setTopN] = useState('30');
  const saved = s.tResults.diff as { res: DiffResult; a: string; b: string; fc: number; p: number } | undefined;
  const [sel, setSel] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ mz: number; img: IonResult; box: GroupVals } | null>(null);
  const { run, error, last } = useToolRun();
  const vol = useRef<PlotHandle>(null);
  // Demo dataset: group A / B from the example ROIs (Cortex vs Medulla) and the default test.
  const demo = useDemoDefaults();
  useEffect(() => {
    if (!demo || source !== 'roi') return;
    const g = demo.rois?.groups;
    if (g) {
      const ia = groups.names.indexOf(g.a), ib = groups.names.indexOf(g.b);
      if (ia >= 0 && ib >= 0) { setA(ia); setB(ib); }
    }
    const d = demo.defaults?.differential;
    if (d) { setMethod(d.method); setFc(String(d.fc)); setPthr(String(d.padj)); }
  }, [demo, source, groups.names.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const res = saved?.res ?? null;
  const ok = groups.names.length >= 2 && a !== b && a < groups.names.length && b < groups.names.length && Number(fc) >= 0 && Number(pthr) > 0 && Number(pthr) <= 1;

  const go = async () => {
    const p = { cells_a: groups.cells[a], cells_b: groups.cells[b], method, fc: Number(fc), padj: Number(pthr), top_n: Number(topN) || 30 };
    const out = await run<DiffResult>('diff', p);
    if (out) {
      setSel(null);
      setDetail(null);
      store.setToolResult('diff', { res: out, a: groups.names[a], b: groups.names[b], fc: Number(fc), p: Number(pthr) });
    }
  };
  const pick = async (mz: number) => {
    setSel(mz);
    // Linked views; they do not replace the comparison as the run shown under </>.
    try {
      const img = await store.toolsRun<IonResult>('ion_image', { mz: [mz], tol: 10, unit: 'ppm', normalize: 'tic', upper: 0.99 });
      const box = await store.toolsRun<GroupVals>('group_values', { mz, groups: [{ name: saved?.a ?? 'A', cells: groups.cells[a] }, { name: saved?.b ?? 'B', cells: groups.cells[b] }], tol: 10, unit: 'ppm', normalize: 'tic' });
      setDetail({ mz, img, box });
    } catch (e) {
      store.fail(e);
    }
  };
  const nSig = res ? res.table.filter((r) => r.direction !== 'ns').length : 0;
  const sigRows = res ? [...res.table].filter((r) => r.direction !== 'ns').sort((x, y) => x.padj - y.padj).slice(0, 200) : [];

  const params = (
    <>
      <div className="fl"><span>{tt.groupsFrom}</span>
        <Seg value={source} options={[{ v: 'roi', label: tt.fromRois }, { v: 'segment', label: tt.fromSeg }]} onChange={(v) => { setSource(v); setA(0); setB(1); }} label={tt.groupsFrom} />
      </div>
      {groups.names.length < 2 ? (
        <div className="mut" style={{ fontSize: 13, marginBottom: 14 }}>{tt.noGroups}</div>
      ) : (
        <>
          <label className="fl"><span>{tt.groupA}</span>
            <select className="fld" style={{ maxWidth: 240 }} value={a} onChange={(e) => setA(Number(e.target.value))}>{groups.names.map((n, i) => <option key={i} value={i}>{n}</option>)}</select>
          </label>
          <label className="fl"><span>{tt.groupB}</span>
            <select className={`fld ${a === b ? 'bad' : ''}`} style={{ maxWidth: 240 }} value={b} onChange={(e) => setB(Number(e.target.value))}>{groups.names.map((n, i) => <option key={i} value={i}>{n}</option>)}</select>
            {a === b && <span style={{ fontSize: 12, color: 'var(--color-err)' }}>{tt.sameGroup}</span>}
          </label>
        </>
      )}
      <div className="fl"><span>{tt.test}</span>
        <Seg value={method} options={[{ v: 'wilcoxon', label: tt.wilcoxon }, { v: 't', label: tt.ttest }]} onChange={setMethod} label={tt.test} />
      </div>
      <label className="fl"><span>{tt.fcThr}</span><input className="fld num" inputMode="decimal" value={fc} onChange={(e) => setFc(e.target.value)} /></label>
      <label className="fl"><span>{tt.pThr}</span><input className="fld num" inputMode="decimal" value={pthr} onChange={(e) => setPthr(e.target.value)} /></label>
      <label className="fl"><span>{tt.topN}</span><input className="fld num" inputMode="numeric" value={topN} onChange={(e) => setTopN(e.target.value)} /></label>
    </>
  );

  return (
    <ToolFrame
      title={tt.t_diff}
      params={params}
      canRun={ok}
      onRun={() => void go()}
      last={last}
      error={error}
      exports={res ? {
        name: `differential_${saved?.b}_vs_${saved?.a}`.replace(/\s+/g, '_'),
        png: () => vol.current!.toPNG(),
        svg: () => vol.current!.toSVG(),
        csv: () => toCSV([['mz', 'log2FC', 'p', 'adj.p', 'direction', `mean_${saved?.a}`, `mean_${saved?.b}`],
          ...res.table.map((r) => [r.mz, r.log2fc, r.p, r.padj, r.direction === 'up' ? `higher in ${saved?.b}` : r.direction === 'down' ? `higher in ${saved?.a}` : 'ns', r.mean_a, r.mean_b])]),
      } : null}
    >
      {res && saved && (
        <>
          <div className="mut" style={{ fontSize: 12.5, marginBottom: 6 }}>
            {saved.b} ({res.n_b.toLocaleString()}) / {saved.a} ({res.n_a.toLocaleString()}) · {nSig} {tt.significant}
          </div>
          <div className="tool-two">
            <div className="min-w-0">
              <Volcano ref={vol} rows={res.table} fcThr={saved.fc} pThr={saved.p} selected={sel} onSelect={(m) => void pick(m)}
                labels={{ up: fill(tt.higherIn, { g: saved.b }), down: fill(tt.higherIn, { g: saved.a }) }} />
            </div>
            <div className="min-w-0">
              {detail && (
                <>
                  <div className="mut" style={{ fontSize: 12.5, marginBottom: 6 }}>{tt.selectedMz} {detail.mz.toFixed(4)}</div>
                  <IonImage width={detail.img.width} height={detail.img.height} layers={[{ values: detail.img.layers[0].values, label: `m/z ${detail.mz.toFixed(4)}`, lo: detail.img.layers[0].lo, hi: detail.img.layers[0].hi }]} cmap="viridis" pixelSize={detail.img.pixel_size ?? undefined} maxHeight={260} />
                  <BoxPlot groups={detail.box.map((g, i) => ({ label: g.name, color: i === 0 ? 'var(--color-pri)' : 'var(--color-acc)', stats: g.stats, points: g.points }))} yLabel={tt.intensity} height={220} />
                </>
              )}
            </div>
          </div>
          {res.heat.mz.length > 0 && (
            <section style={{ marginTop: 16 }}>
              <div className="sec"><h2>{tt.heatmap}</h2></div>
              <Heatmap rowLabels={res.heat.mz.map((m) => m.toFixed(4))} matrix={res.heat.matrix}
                columnGroups={[{ label: saved.a, start: 0, end: res.heat.n_a }, { label: saved.b, start: res.heat.n_a, end: res.heat.n_a + res.heat.n_b }]} />
            </section>
          )}
          <section style={{ marginTop: 16 }}>
            <div className="sec"><h2>{tt.table}</h2></div>
            <div className="tool-table" role="table">
              <div className="tr th" role="row" style={{ gridTemplateColumns: '1.1fr repeat(3, 1fr) 1.4fr' }}><span>m/z</span><span style={{ textAlign: 'right' }}>log2FC</span><span style={{ textAlign: 'right' }}>p</span><span style={{ textAlign: 'right' }}>adj.p</span><span /></div>
              {sigRows.map((r) => (
                <div key={r.mz} className={`tr ${sel === r.mz ? 'on' : ''}`} role="row" style={{ gridTemplateColumns: '1.1fr repeat(3, 1fr) 1.4fr', fontVariantNumeric: 'tabular-nums' }}>
                  <button className="plink" onClick={() => void pick(r.mz)}>{r.mz.toFixed(4)}</button>
                  <span style={{ textAlign: 'right' }}>{r.log2fc.toFixed(2)}</span>
                  <span style={{ textAlign: 'right' }}>{r.p.toExponential(2)}</span>
                  <span style={{ textAlign: 'right' }}>{r.padj.toExponential(2)}</span>
                  <span className="ell" style={{ textAlign: 'right', color: r.direction === 'up' ? 'var(--color-acc)' : 'var(--color-pri)' }}>{fill(tt.higherIn, { g: r.direction === 'up' ? saved.b : saved.a })}</span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </ToolFrame>
  );
}
