import { useEffect, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, BarChart3, Calculator, Database, Image, ScanSearch, Shapes, Sparkles, SquareDashedMousePointer } from 'lucide-react';
import { api } from '../api/api';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Bar, PageHead, pctText } from '../components/ui';
import { MassCalculator } from './tools/MassCalculator';
import { IonImageTool } from './tools/IonImageTool';
import { SpectrumTool } from './tools/SpectrumTool';
import { SegmentTool } from './tools/SegmentTool';
import { RoiTool } from './tools/RoiTool';
import { DiffTool } from './tools/DiffTool';
import type { Roi } from './tools/plots/IonImage';
import { toolText, type ToolText } from './tools/text';

type Key = 'ion' | 'spec' | 'seg' | 'roi' | 'diff' | 'mass';
const TOOLS: { key: Key; icon: ReactNode; data: boolean }[] = [
  { key: 'ion', icon: <Image />, data: true },
  { key: 'spec', icon: <BarChart3 />, data: true },
  { key: 'seg', icon: <Shapes />, data: true },
  { key: 'roi', icon: <SquareDashedMousePointer />, data: true },
  { key: 'diff', icon: <ScanSearch />, data: true },
  { key: 'mass', icon: <Calculator />, data: false },
];

/** Shared dataset: file, pixels, m/z range, ion mode; load or change it here. */
function DatasetBar({ tt }: { tt: ToolText }) {
  const { s } = useApp();
  const ds = s.tds;
  const load = s.tLoad;
  const name = (p: string) => p.split(/[\\/]/).pop() ?? p;
  return (
    <section className="ds-bar" aria-label={tt.dataset}>
      <Database />
      {load ? (
        <div className="min-w-0" style={{ flex: '1 1 auto' }}>
          <b className="ell" title={s.tdsPath}>{name(s.tdsPath)}</b>
          <div className="flex items-center gap-2.5" style={{ marginTop: 6 }}>
            <Bar pct={load.fraction * 100} width={220} />
            <span className="mut" style={{ fontSize: 12.5 }}>{pctText(load.fraction)} · {tt[`stage_${load.stage}` as keyof ToolText] ?? load.stage}</span>
          </div>
        </div>
      ) : ds ? (
        <div className="min-w-0" style={{ flex: '1 1 auto' }}>
          <b className="ell" title={ds.path}>{name(ds.path)}</b>
          <span className="ds-meta">
            <span>{ds.width} × {ds.height} · {ds.pixels.toLocaleString()} {tt.pixels}</span>
            <span>m/z {ds.mz_min.toFixed(2)}–{ds.mz_max.toFixed(2)} · {ds.peaks.toLocaleString()} {tt.peaks}</span>
            <span>{tt.ionMode}: {tt[ds.ion_mode]}</span>
          </span>
        </div>
      ) : (
        <span className="mut" style={{ flex: '1 1 auto' }}>{tt.noData}</span>
      )}
      <button className={`btn ${ds ? '' : 'p'}`} disabled={!!load || !!s.tBusy} onClick={() => void store.toolsChooseAndLoad()}>{ds ? tt.changeData : tt.loadData}</button>
    </section>
  );
}

/** Stand-alone tools: no project needed. Card grid, then one tool page. */
export function Tools() {
  const { s, t } = useApp();
  const tt = toolText(s.lang);
  const open = s.tOpen as Key | null;
  const shiny = s.tools.filter((x) => x.kind === 'shiny');

  // ROIs come back with the dataset.
  const path = s.tds?.path;
  useEffect(() => {
    if (!path) return;
    api.ToolsLoadROIs(path).then((r) => store.setToolResult('rois', Array.isArray(r) ? (r as Roi[]) : [])).catch(() => {});
  }, [path]);

  if (open) {
    const view = { ion: <IonImageTool />, spec: <SpectrumTool />, seg: <SegmentTool />, roi: <RoiTool />, diff: <DiffTool />, mass: <MassCalculator lang={s.lang} /> }[open];
    const meta = TOOLS.find((x) => x.key === open);
    return (
      <>
        <div className="flex items-center gap-2">
          <button className="ibtn" title={tt.back} aria-label={tt.back} onClick={() => store.set({ tOpen: null })}><ArrowLeft /></button>
          <h1 className="h1" style={{ fontSize: 24 }}>{tt[`t_${open}` as keyof ToolText]}</h1>
        </div>
        {meta?.data && <DatasetBar tt={tt} />}
        {view}
      </>
    );
  }

  return (
    <>
      <PageHead eyebrow={t('ebTools')} title={t('tools')} />
      <DatasetBar tt={tt} />
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
        {TOOLS.map((x) => (
          <button key={x.key} className="tcard" onClick={() => store.set({ tOpen: x.key })}>
            <span className="tile-ic">{x.icon}</span>
            <h3>{tt[`t_${x.key}` as keyof ToolText]}</h3>
            <p>{tt[`d_${x.key}` as keyof ToolText]}</p>
            <div className="cfoot"><span /><span className="rarrow" aria-hidden="true"><ArrowRight /></span></div>
          </button>
        ))}
      </div>
      {shiny.length > 0 && (
        <section>
          <div className="sec" style={{ marginTop: 8 }}><h2>{t('shiny')}</h2></div>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
            {shiny.map((x) => (
              <button key={x.id} className="tcard" onClick={() => { store.set({ shiny: { ...s.shiny, pick: x.id } }); store.go('shiny'); }}>
                <span className="tile-ic red"><Sparkles /></span>
                <h3>{t(`tool_${x.id}`)}</h3>
                <p>{t('aboutTool_shiny')}</p>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
