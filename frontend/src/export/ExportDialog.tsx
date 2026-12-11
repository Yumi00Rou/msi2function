// Project export card (spec §5.2): content tree by step, formats, extras,
// output folder or zip. Remembers the last settings; shows progress while
// figures are drawn and Go writes the files.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { STEP_IDS, type ExportOptions, type ExportParts, type Project, type StepId } from '../api/types';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Bar, stepNo } from '../components/ui';
import type { TKey } from '../i18n';
import { safeName } from './figure';
import { DEFAULT_PREFS, doneToast, hasResult, loadPrefs, runExport, savePrefs, type ExportPrefs, type Progress } from './run';

type PartKey = keyof ExportParts;
const PARTS: { k: PartKey; label: TKey; needsRun: boolean }[] = [
  { k: 'figures', label: 'exFigures', needsRun: true },
  { k: 'tables', label: 'exTables', needsRun: true },
  { k: 'code', label: 'exCode', needsRun: false },
  { k: 'params', label: 'exParams', needsRun: false },
  { k: 'logs', label: 'exLogs', needsRun: true },
];

type Sel = Record<StepId, ExportParts>;

function initialSel(p: Project, prefs: ExportPrefs): Sel {
  const out = {} as Sel;
  for (const id of STEP_IDS) {
    const has = hasResult(p, id);
    out[id] = {
      figures: has && prefs.parts.figures, tables: has && prefs.parts.tables, code: prefs.parts.code,
      params: prefs.parts.params, logs: has && prefs.parts.logs,
    };
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = () => {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
};

function Check({ checked, mixed, disabled, onChange, children }: { checked: boolean; mixed?: boolean; disabled?: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="ex-chk" data-disabled={disabled || undefined}>
      <input type="checkbox" checked={checked} disabled={disabled} ref={(el) => { if (el) el.indeterminate = !!mixed; }} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export function ExportDialog({ p, onClose }: { p: Project; onClose: () => void }) {
  const { s, t } = useApp();
  const prefs0 = useMemo(loadPrefs, []);
  const [sel, setSel] = useState<Sel>(() => initialSel(p, prefs0));
  const [png, setPng] = useState(prefs0.png);
  const [svg, setSvg] = useState(prefs0.svg);
  const [pdf, setPdf] = useState(prefs0.pdf);
  const [table, setTable] = useState(prefs0.table);
  const [repro, setRepro] = useState(prefs0.repro);
  const [report, setReport] = useState(prefs0.report);
  const [dest, setDest] = useState(prefs0.dest);
  const [zip, setZip] = useState(prefs0.zip);
  const [prog, setProg] = useState<Progress | null>(null);
  const cancel = useRef(false);

  const sep = (p.dir ?? '').includes('\\') ? '\\' : '/';
  const st = stamp();
  const where = dest
    ? `${dest}${sep}${safeName(p.name)}_${st}${zip ? '.zip' : sep}`
    : `${p.dir ?? '<project>'}${sep}exports${sep}${st}${zip ? '.zip' : sep}`;

  const any = STEP_IDS.some((id) => Object.values(sel[id]).some(Boolean)) || repro || report;
  const anyFig = STEP_IDS.some((id) => sel[id].figures);
  const fmtMissing = anyFig && !png && !svg && !pdf;
  const running = !!prog;

  const setPart = (id: StepId, k: PartKey, v: boolean) => setSel((x) => ({ ...x, [id]: { ...x[id], [k]: v } }));
  const setStep = (id: StepId, v: boolean) => {
    const has = hasResult(p, id);
    setSel((x) => ({ ...x, [id]: { figures: v && has, tables: v && has, code: v, params: v, logs: v && has } }));
  };
  const quick = (mode: 'all' | 'figtab' | 'none') => {
    const next = {} as Sel;
    for (const id of STEP_IDS) {
      const has = hasResult(p, id);
      next[id] = mode === 'all'
        ? { figures: has, tables: has, code: true, params: true, logs: has }
        : { figures: mode === 'figtab' && has, tables: mode === 'figtab' && has, code: false, params: false, logs: false };
    }
    setSel(next);
    if (mode === 'all') { setRepro(true); setReport(true); }
    if (mode !== 'all') { setRepro(false); setReport(false); }
  };

  const go = async () => {
    if (!any) return store.toast(t('exNothing'), { error: true });
    if (fmtMissing) return store.toast(t('exNoFmt'), { error: true });
    // Remember: which parts were on (over steps with results), formats and output.
    const avail = (k: PartKey) => STEP_IDS.some((id) => hasResult(p, id) || !PARTS.find((x) => x.k === k)!.needsRun);
    const on = (k: PartKey) => (avail(k) ? STEP_IDS.some((id) => sel[id][k]) : prefs0.parts[k]);
    savePrefs({ parts: { figures: on('figures'), tables: on('tables'), code: on('code'), params: on('params'), logs: on('logs') }, png, svg, pdf, table, repro, report, dest, zip });
    const steps: ExportOptions['steps'] = {};
    for (const id of STEP_IDS) if (Object.values(sel[id]).some(Boolean)) steps[id] = sel[id];
    const opts: ExportOptions = { steps, png, svg, pdf, table, repro, report, dest, zip };
    cancel.current = false;
    setProg({ fraction: 0, label: '…' });
    try {
      const res = await runExport(p, opts, setProg, () => cancel.current);
      if (res) {
        onClose();
        doneToast(res);
      } else store.toast(t('exCancelled'));
    } catch (e) {
      store.fail(e);
    } finally {
      setProg(null);
    }
  };

  const browse = async () => {
    const dir = await store.chooseFolder(t('exOutput'));
    if (dir) setDest(dir);
  };

  return (
    <div className="ov" onKeyDown={(e) => e.key === 'Escape' && !running && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('exTitle')} className="ex-card">
        <div className="flex items-center gap-2.5" style={{ padding: '12px 12px 12px 18px', borderBottom: '1px solid var(--color-line-2)' }}>
          <b style={{ fontSize: 15 }}>{t('exTitle')}</b>
          <span className="mut ell" style={{ fontSize: 12.5, minWidth: 0 }}>{p.name}</span>
          <span style={{ flex: '1 1 auto' }} />
          <button className="ibtn" title={t('close')} aria-label={t('close')} disabled={running} onClick={onClose}><X /></button>
        </div>
        <div className="ex-body">
          <section className="ex-sec">
            <div className="ex-h">
              <b>{t('exContent')}</b>
              <span style={{ flex: '1 1 auto' }} />
              <div className="seg">
                <button onClick={() => quick('all')} disabled={running}>{t('exAll')}</button>
                <button onClick={() => quick('figtab')} disabled={running}>{t('exFigTab')}</button>
                <button onClick={() => quick('none')} disabled={running}>{t('exClear')}</button>
              </div>
            </div>
            <div className="ex-tree" role="tree">
              {STEP_IDS.map((id) => {
                const has = hasResult(p, id);
                const vals = PARTS.filter((x) => has || !x.needsRun).map((x) => sel[id][x.k]);
                const all = vals.every(Boolean), some = vals.some(Boolean);
                return (
                  <div key={id} className="ex-step" role="treeitem" aria-expanded="true">
                    <Check checked={all} mixed={some && !all} disabled={running} onChange={(v) => setStep(id, v)}>
                      <b>{stepNo(id)} {t(id)}</b>{!has && <small>{t('exNoResult')}</small>}
                    </Check>
                    <div className="ex-parts" role="group">
                      {PARTS.map((x) => (
                        <Check key={x.k} checked={sel[id][x.k]} disabled={running || (x.needsRun && !has)} onChange={(v) => setPart(id, x.k, v)}>{t(x.label)}</Check>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="ex-sec">
            <div className="ex-h"><b>{t('exFormats')}</b></div>
            <div className="ex-row">
              <span className="ex-lab">{t('exFigures')}</span>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="flex items-center gap-2">
                  <Check checked={png > 0} disabled={running} onChange={(v) => setPng(v ? 300 : 0)}>{t('exPngRes')}</Check>
                  <div className="seg" aria-label="dpi">
                    {[300, 600].map((d) => <button key={d} className={png === d ? 'on' : ''} disabled={running || !png} onClick={() => setPng(d)}>{d} dpi</button>)}
                  </div>
                </span>
                <Check checked={svg} disabled={running} onChange={setSvg}>SVG</Check>
                <Check checked={pdf} disabled={running} onChange={setPdf}>PDF</Check>
              </div>
            </div>
            {fmtMissing && <div className="ex-row"><span className="ex-lab" /><span style={{ color: 'var(--color-err)', fontSize: 12.5 }}>{t('exNoFmt')}</span></div>}
            <div className="ex-row">
              <span className="ex-lab">{t('exTables')}</span>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                <label className="ex-chk"><input type="radio" name="ex-table" checked={table === 'csv'} disabled={running} onChange={() => setTable('csv')} /><span>{t('exCsvD')}</span></label>
                <label className="ex-chk"><input type="radio" name="ex-table" checked={table === 'xlsx'} disabled={running} onChange={() => setTable('xlsx')} /><span>{t('exXlsxD')}</span></label>
              </div>
            </div>
          </section>

          <section className="ex-sec">
            <div className="ex-h"><b>{t('exExtras')}</b></div>
            <div className="flex flex-col gap-2.5">
              <Check checked={repro} disabled={running} onChange={setRepro}><span>{t('exRepro')}<small className="ex-d">{t('exReproD')}</small></span></Check>
              <Check checked={report} disabled={running} onChange={setReport}><span>{t('exReport')}<small className="ex-d">{t('exReportD')}</small></span></Check>
            </div>
          </section>

          <section className="ex-sec">
            <div className="ex-h">
              <b>{t('exOutput')}</b>
              <span style={{ flex: '1 1 auto' }} />
              <div className="seg">
                <button className={!zip ? 'on' : ''} disabled={running} onClick={() => setZip(false)}>{t('exFolder')}</button>
                <button className={zip ? 'on' : ''} disabled={running} onClick={() => setZip(true)}>{t('exZip')}</button>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <code className="ex-path ell" title={where}>{where}</code>
              <button className="btn" disabled={running} onClick={() => void browse()}><FolderOpen />{t('exChange')}</button>
              {dest && <button className="btn q" disabled={running} onClick={() => setDest(DEFAULT_PREFS.dest)}>{t('exUseDefault')}</button>}
            </div>
          </section>
        </div>
        <div className="flex items-center gap-3" style={{ padding: '12px 18px', borderTop: '1px solid var(--color-line-2)' }}>
          {prog ? (
            <>
              <Bar pct={prog.fraction * 100} width={180} />
              <span className="mut ell" style={{ fontSize: 12.5, minWidth: 0, flex: '1 1 auto' }} role="status">{prog.label}</span>
              <button className="btn" onClick={() => { cancel.current = true; }}>{t('cancel')}</button>
            </>
          ) : (
            <>
              <span style={{ flex: '1 1 auto' }} />
              <button className="btn" onClick={onClose}>{t('cancel')}</button>
              <button className="btn p" disabled={!any || fmtMissing || !!s.bootError} onClick={() => void go()}>{t('exGo')}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
