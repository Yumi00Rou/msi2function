// Export icon with a small menu, at the top right of every result card
// (spec §5.1): figures PNG / SVG / PDF, tables CSV / XLSX.
import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { api } from '../api/api';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { captureCard, fileName, pngAt } from './figure';

function Menu({ label, items, busy }: { label: string; items: { key: string; label: string; run: () => Promise<void> }[]; busy?: boolean }) {
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const { t } = useApp();
  return (
    <span style={{ position: 'relative', flex: 'none' }} data-noexport>
      <button className="ibtn" style={{ width: 28, height: 28 }} title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={busy || working} onClick={() => setOpen(!open)}>
        {working ? <Loader2 className="spin" /> : <Download />}
      </button>
      {open && (
        <>
          <button aria-label={t('close')} onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, border: 0, background: 'transparent', cursor: 'default', zIndex: 29 }} />
          <div role="menu" className="menu" style={{ top: 32, right: 0, width: 190 }}>
            {items.map((it) => (
              <button key={it.key} className="mi" role="menuitem" onClick={() => {
                setOpen(false);
                setWorking(true);
                it.run().catch((e) => store.fail(e)).finally(() => setWorking(false));
              }}>{it.label}</button>
            ))}
          </div>
        </>
      )}
    </span>
  );
}

const saved = (path: string) => {
  if (path) store.toast(store.t('toSaved', { n: path }));
};

/** Figure card: PNG 300 / 600 dpi, SVG, PDF. File name <project>_step<NN>_<chart>.<ext>. */
export function FigureExportButton({ card, project, step, name }: { card: () => HTMLElement | null; project: string; step: string; name: string }) {
  const { t } = useApp();
  const fn = (ext: string) => fileName(project, step, name, ext);
  const cap = () => {
    const el = card();
    if (!el) throw new Error('chart not on screen');
    return captureCard(el);
  };
  return (
    <Menu label={t('exFigure')} items={[
      { key: 'png300', label: t('exPng300'), run: async () => store.saveBinary(fn('png'), await pngAt(cap(), 300)) },
      { key: 'png600', label: t('exPng600'), run: async () => store.saveBinary(fn('png'), await pngAt(cap(), 600)) },
      { key: 'svg', label: t('exSvg'), run: async () => store.saveText(fn('svg'), cap().svg) },
      { key: 'pdf', label: t('exPdf'), run: async () => saved(await api.SaveFigurePDF(fn('pdf'), cap().svg)) },
    ]} />
  );
}

/** Table result: the whole file (not only the rows shown) as CSV or XLSX, written by Go. */
export function TableExportButton({ runId, file, project, step }: { runId: string; file: string; project: string; step: string }) {
  const { t } = useApp();
  const fn = (ext: string) => fileName(project, step, file.replace(/\//g, '_'), ext);
  return (
    <Menu label={t('exTable')} items={[
      { key: 'csv', label: t('exCsv'), run: async () => saved(await api.SaveTable(runId, file, 'csv', fn('csv'))) },
      { key: 'xlsx', label: t('exXlsx'), run: async () => saved(await api.SaveTable(runId, file, 'xlsx', fn('xlsx'))) },
    ]} />
  );
}
