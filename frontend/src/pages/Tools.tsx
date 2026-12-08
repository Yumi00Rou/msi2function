import { useState } from 'react';
import { Database, FileArchive, KeyRound, RefreshCw, Sparkles, Terminal } from 'lucide-react';
import type { Tool } from '../api/types';
import { isHFURL, store } from '../store/store';
import { useApp } from '../store/useStore';
import { Bar, PageHead, Seg, Status, fmtBytes, pctText } from '../components/ui';
import type { T } from '../i18n';

const usedBy = (x: Tool, t: T) => (x.id === 'msi' ? t('wf0106') : x.id === 'ref' ? t('wf0406') : t('shiny'));
const resText = (x: Tool, t: T) =>
  x.resources ? [x.resources.negative && t('resNeg'), x.resources.positive && t('resPos')].filter(Boolean).join(' · ') || '—' : '—';
const meta = (x: Tool, t: T) =>
  x.id === 'msi'
    ? { icon: <Terminal />, by: 'micromamba · R', tags: t('tagsMsi'), about: t('aboutTool_msi') }
    : x.id === 'ref'
      ? { icon: <Database />, by: 'msidataset', tags: t('tagsRef'), about: t('aboutTool_ref') }
      : { icon: <Sparkles />, by: 'Shiny', tags: t('tagsShiny'), about: t('aboutTool_shiny') };

/** Tools in the TidyMass "Analysis tools" layout: one card per tool. */
export function Tools() {
  const { s, t } = useApp();
  const [filter, setFilter] = useState<'all' | 'inst' | 'not'>('all');
  const rows = s.tools.filter((x) => filter === 'all' || (filter === 'inst') === x.installed);
  const status = (x: Tool): [string, string] => {
    const j = s.toolJobs[x.id];
    if (j) return ['running', j.kind === 'uninstall' ? t('removing') : j.phase ? t(`phase_${j.phase}`) : t('installing')];
    if (!x.installed) return ['off', t('notInstalled')];
    if (x.updateAvailable) return ['ready', t('updateAvail')];
    return ['done', t('installed')];
  };
  const total = s.tools.reduce((a, x) => a + (x.bytes ?? 0), 0);
  const src = s.settings.referenceSource ?? '';
  const hf = s.hfToken;

  const card = (x: Tool) => {
    const j = s.toolJobs[x.id];
    const [cls, label] = status(x);
    const m = meta(x, t);
    const picked = s.toolPick === x.id;
    return (
      <div key={x.id} className="tcard" style={picked ? { borderColor: 'var(--color-pri)' } : undefined}>
        <div className="flex w-full items-center justify-between gap-3">
          <span className="tile-ic">{m.icon}</span>
          <Status status={cls} label={label} />
        </div>
        <span className="pill" style={{ marginTop: 18 }}>{t('poweredBy', { x: m.by })}</span>
        <h3>{t(`tool_${x.id}`)}</h3>
        <p>{m.about}</p>
        <div className="tags">{m.tags.split('|').map((g) => <span key={g}>{g}</span>)}</div>
        <div className="mut" style={{ fontSize: 13, lineHeight: 1.8 }}>
          <div>{t('cVersion')}：{x.installed ? (x.version ?? '—') : '—'} · {t('cSize')}：{fmtBytes(x.bytes)}</div>
          <div>{t('usedBy')}：{usedBy(x, t)}</div>
          {x.id === 'ref' && x.installed && <div>{t('resources')}：{resText(x, t)}</div>}
          {x.id === 'ref' && !x.installed && (
            <div className="flex flex-col gap-1" style={{ marginTop: 6 }}>
              <span className="flex items-center gap-1.5"><FileArchive style={{ width: 14, height: 14 }} />{src ? (isHFURL(src) ? 'Hugging Face' : src.split(/[\\/]/).pop()) : t('notSet')}</span>
              {isHFURL(src) && <span className="flex items-center gap-1.5"><KeyRound style={{ width: 14, height: 14 }} />{hf?.set ? `${t('hfToken')} ${hf.hint}` : `${t('hfToken')}：${t('hfNone')}`}</span>}
              <span className="flex flex-wrap gap-3">
                <button className="tbtn" style={{ fontSize: 13 }} onClick={() => void store.chooseReferencePack()}>{t('chooseFile')}</button>
                <button className="tbtn" style={{ fontSize: 13 }} onClick={() => store.set({ dialog: { kind: 'prefs', tab: 'data' } })}>{t('openPrefs')}</button>
              </span>
            </div>
          )}
        </div>
        <div className="flex w-full flex-wrap items-center gap-2" style={{ marginTop: 'auto', paddingTop: 20 }}>
          {j ? (
            <>
              {j.kind === 'install' && <><Bar pct={j.fraction * 100} width={140} /><span className="mut" style={{ fontSize: 12.5, width: 36 }}>{pctText(j.fraction)}</span></>}
              {j.kind === 'install' && <button className="btn q sm" onClick={() => void store.cancelToolJob(x.id)}>{t('cancel')}</button>}
            </>
          ) : x.installed ? (
            <>
              {x.updateAvailable && <button className="btn p" onClick={() => void store.installTool(x.id)}>{t('update')}</button>}
              <button className="btn" onClick={() => store.set({ dialog: { kind: 'uninstall', toolId: x.id } })}>{t('uninstall')}</button>
            </>
          ) : (
            <button className="btn p" onClick={() => void store.installTool(x.id)}>{t('install')}</button>
          )}
        </div>
      </div>
    );
  };

  const core = rows.filter((x) => x.kind !== 'shiny');
  const shiny = rows.filter((x) => x.kind === 'shiny');
  return (
    <>
      <PageHead eyebrow={t('ebTools')} title={t('toolsH1')} sub={t('toolsSub')}>
        <Seg value={filter} options={[{ v: 'all', label: t('all') }, { v: 'inst', label: t('installed') }, { v: 'not', label: t('notInstalled') }]} onChange={setFilter} />
        <button className="btn" onClick={() => { void store.refreshTools(); store.toast(t('toUpToDate')); }}><RefreshCw />{t('checkUpdates')}</button>
      </PageHead>
      {core.length > 0 && <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>{core.map(card)}</div>}
      {shiny.length > 0 && (
        <section>
          <div className="sec" style={{ marginTop: 10 }}><h2>{t('shiny')}</h2></div>
          <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>{shiny.map(card)}</div>
        </section>
      )}
      {!rows.length && <div className="card mut" style={{ padding: '28px 20px', textAlign: 'center' }}>{t('noToolsMatch')}</div>}
      <div className="flex flex-wrap items-center" style={{ gap: '8px 22px', padding: '0 2px', fontSize: 13 }}>
        <span className="mut">{t('diskUse')}</span>
        <span>{t('toolsAndEnvs')} {fmtBytes(total)}</span>
      </div>
    </>
  );
}
