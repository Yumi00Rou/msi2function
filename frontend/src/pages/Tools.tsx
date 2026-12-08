import { useState } from 'react';
import type { Tool } from '../api/types';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Bar, Kv, PageHead, Seg, Status, fmtBytes, pctText } from '../components/ui';
import type { T } from '../i18n';

const kindLabel = (k: Tool['kind'], t: T) => (k === 'analysis' ? t('kAnalysis') : k === 'reference' ? t('kRef') : t('kShiny'));
const usedBy = (x: Tool, t: T) => (x.id === 'msi' ? t('wf0106') : x.id === 'ref' ? t('wf0406') : t('shiny'));
const resText = (x: Tool, t: T) =>
  x.resources ? [x.resources.negative && t('resNeg'), x.resources.positive && t('resPos')].filter(Boolean).join(' · ') || '—' : '—';

export function Tools() {
  const { s, t } = useApp();
  const [filter, setFilter] = useState<'all' | 'inst' | 'not'>('all');
  const rows = s.tools.filter((x) => filter === 'all' || (filter === 'inst') === x.installed);
  const sel = s.tools.find((x) => x.id === s.toolPick) ?? s.tools[0];
  const status = (x: Tool): [string, string] => {
    const j = s.toolJobs[x.id];
    if (j) return ['running', j.kind === 'uninstall' ? t('removing') : j.phase ? t(`phase_${j.phase}`) : t('installing')];
    if (!x.installed) return ['off', t('notInstalled')];
    if (x.updateAvailable) return ['ready', t('updateAvail')];
    return ['done', t('installed')];
  };
  const total = s.tools.reduce((a, x) => a + (x.bytes ?? 0), 0);
  return (
    <>
      <PageHead title={t('tools')} sub={t('toolsSub')}>
        <Seg value={filter} options={[{ v: 'all', label: t('all') }, { v: 'inst', label: t('installed') }, { v: 'not', label: t('notInstalled') }]} onChange={setFilter} />
        <button className="btn" onClick={() => { void store.refreshTools(); store.toast(t('toUpToDate')); }}>{t('checkUpdates')}</button>
      </PageHead>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-col gap-3" style={{ flex: '999 1 520px' }}>
          <section className="card">
            {rows.map((x) => {
              const j = s.toolJobs[x.id];
              const [cls, label] = status(x);
              return (
                <div key={x.id} className={`tr ${x.id === sel?.id ? 'on' : ''}`} style={{ gridTemplateColumns: 'minmax(0, 1fr) auto auto', minHeight: 60 }}>
                  <button className="rb" aria-pressed={x.id === sel?.id} onClick={() => store.set({ toolPick: x.id })}>
                    <span className="flex min-w-0 flex-col">
                      <b className="ell">{t(`tool_${x.id}`)}</b>
                      <span className="mut ell" style={{ fontSize: 12 }}>{kindLabel(x.kind, t)} · {x.installed ? `${x.version ?? '—'} · ${fmtBytes(x.bytes)}` : '—'}{x.id === 'ref' && x.installed ? ` · ${t('resources')}: ${resText(x, t)}` : ''}</span>
                    </span>
                  </button>
                  <Status status={cls} label={label} style={{ minWidth: 110 }} />
                  <span className="flex items-center justify-end gap-2" style={{ minWidth: 160 }}>
                    {j ? (
                      <>
                        {j.kind === 'install' && <><Bar pct={j.fraction * 100} width={90} /><span className="mut" style={{ fontSize: 12, width: 34 }}>{pctText(j.fraction)}</span></>}
                        {j.kind === 'install' && <button className="btn q" onClick={() => void store.cancelToolJob(x.id)}>{t('cancel')}</button>}
                      </>
                    ) : x.installed ? (
                      <>
                        {x.updateAvailable && <button className="btn p" onClick={() => void store.installTool(x.id)}>{t('update')}</button>}
                        <button className="btn" onClick={() => store.set({ dialog: { kind: 'uninstall', toolId: x.id } })}>{t('uninstall')}</button>
                      </>
                    ) : (
                      <button className="btn p" onClick={() => void store.installTool(x.id)}>{t('install')}</button>
                    )}
                  </span>
                </div>
              );
            })}
            {!rows.length && <div className="mut" style={{ padding: '20px 18px' }}>{t('noToolsMatch')}</div>}
          </section>
          <div className="flex flex-wrap items-center" style={{ gap: '8px 22px', padding: '0 4px', fontSize: 13 }}>
            <span className="mut">{t('disk')}</span>
            <span>{t('toolsAndEnvs')} {fmtBytes(total)}</span>
          </div>
        </div>
        {sel && (
          <aside className="card" style={{ flex: '1 1 300px', maxWidth: 380 }} aria-label={t('toolDetails')}>
            <div className="ch">
              <div className="flex min-w-0 flex-col" style={{ flex: '1 1 auto' }}><span className="mut" style={{ fontSize: 12 }}>{t('toolDetails')}</span><span className="h2 ell">{t(`tool_${sel.id}`)}</span></div>
              <Status status={status(sel)[0]} label={status(sel)[1]} />
            </div>
            <Kv k={t('about')}>{t(sel.kind === 'shiny' ? 'aboutTool_shiny' : sel.id === 'ref' ? 'aboutTool_ref' : 'aboutTool_msi')}</Kv>
            <Kv k={t('cType')}>{kindLabel(sel.kind, t)}</Kv>
            <Kv k={t('cVersion')}>{sel.installed ? (sel.version ?? '—') : '—'}</Kv>
            <Kv k={t('cSize')}>{fmtBytes(sel.bytes)}</Kv>
            {sel.id === 'ref' && <Kv k={t('resources')}>{resText(sel, t)}</Kv>}
            <Kv k={t('usedBy')}>{usedBy(sel, t)}</Kv>
            {s.settings.advanced && <Kv k="ID">{sel.id}</Kv>}
          </aside>
        )}
      </div>
    </>
  );
}
