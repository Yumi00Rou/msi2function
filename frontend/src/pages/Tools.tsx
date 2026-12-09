import { useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Calculator, Sparkles } from 'lucide-react';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { PageHead } from '../components/ui';
import { MassCalculator } from './tools/MassCalculator';
import type { TKey } from '../i18n';

type ToolKey = 'mass';
// Only tools that run for real are listed. Ion image, mean spectrum, segmentation, ROI statistics and
// differential markers wait for the msidataset functions they need (see the v2 report).
const TOOLS: { key: ToolKey; icon: ReactNode }[] = [{ key: 'mass', icon: <Calculator /> }];

/** Stand-alone tools: no project, no workflow. Card grid, then one tool page. */
export function Tools() {
  const { s, t } = useApp();
  const [open, setOpen] = useState<ToolKey | null>(null);
  const shiny = s.tools.filter((x) => x.kind === 'shiny');

  if (open === 'mass') {
    return (
      <>
        <div className="flex items-center gap-2">
          <button className="ibtn" title={t('tools')} aria-label={t('tools')} onClick={() => setOpen(null)}><ArrowLeft /></button>
          <span className="mut" style={{ fontSize: 13 }}>{t('tools')}</span>
        </div>
        <PageHead title={t('tool_mass_T')} />
        <MassCalculator lang={s.lang} />
      </>
    );
  }

  return (
    <>
      <PageHead eyebrow={t('ebTools')} title={t('tools')} />
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
        {TOOLS.map((x) => (
          <button key={x.key} className="tcard" onClick={() => setOpen(x.key)}>
            <span className="tile-ic">{x.icon}</span>
            <h3>{t(`tool_${x.key}_T` as TKey)}</h3>
            <p>{t(`tool_${x.key}_D` as TKey)}</p>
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
