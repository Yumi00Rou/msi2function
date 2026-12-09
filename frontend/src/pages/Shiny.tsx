import { useEffect, useState, type ReactNode } from 'react';
import { AppWindow, ArrowLeft, ExternalLink, Loader2, Network, Play, Square, Download, X } from 'lucide-react';
import { api, openExternal } from '../api/api';
import type { ShinyApp } from '../api/types';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { PageHead } from '../components/ui';

const ICONS: Record<string, ReactNode> = { network: <Network />, app: <AppWindow /> };

function stateLabel(a: ShinyApp, t: ReturnType<typeof useApp>['t']): string {
  return {
    not_installed: t('shNotInstalled'), installing: t('shInstalling'), stopped: t('shStopped'),
    starting: t('shStarting'), running: t('shRunning'), failed: t('shFailed'),
  }[a.state];
}

/** R's message, or a translated code from the Go side. */
function errorText(e: string, t: ReturnType<typeof useApp>['t']): string {
  const m = /^(timeout|exit):(\d+)$/.exec(e);
  if (!m) return e;
  return m[1] === 'timeout' ? t('shTimeout', { n: m[2] }) : t('shExited', { n: m[2] });
}

function LogModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useApp();
  const [log, setLog] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api.ShinyLog(id).then((l) => live && setLog(l)).catch(() => live && setLog(''));
    void load();
    const timer = setInterval(load, 2000); // the install log grows while it runs
    return () => { live = false; clearInterval(timer); };
  }, [id]);
  return (
    <div className="ov" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('viewLog')} className="code-modal">
        <div className="flex items-center gap-2.5" style={{ padding: '10px 12px 10px 18px', borderBottom: '1px solid var(--color-line-2)' }}>
          <b>{t('viewLog')}</b>
          <span style={{ flex: '1 1 auto' }} />
          <button className="ibtn" autoFocus title={t('close')} aria-label={t('close')} onClick={onClose}><X /></button>
        </div>
        <pre className="log" style={{ margin: 0, padding: '14px 18px', maxHeight: '70vh', overflow: 'auto', background: 'var(--color-soft)' }}>{log === null ? '…' : log || '—'}</pre>
      </div>
    </div>
  );
}

/** The opened app, embedded below a slim toolbar. App.tsx keeps it mounted (hidden on
 *  other pages) so the Shiny session survives page switches. */
export function ShinyEmbed() {
  const { s, t } = useApp();
  const [logId, setLogId] = useState<string | null>(null);
  const view = s.shinyApps.find((a) => a.id === s.shinyView) ?? null;
  if (!view) return null;
    return (
      <div className="shiny-embed">
        <div className="shiny-bar">
          <button className="ibtn" title={t('shBack')} aria-label={t('shBack')} onClick={() => store.set({ shinyView: null })}><ArrowLeft /></button>
          <b className="ell">{view.name}</b>
          <span className={`st ${view.state === 'running' ? 'done' : view.state === 'failed' ? 'failed' : 'running'}`}><i />{stateLabel(view, t)}</span>
          <span style={{ flex: '1 1 auto' }} />
          <button className="ibtn" title={t('shOpenBrowser')} aria-label={t('shOpenBrowser')} disabled={!view.url} onClick={() => openExternal(view.url)}><ExternalLink /></button>
          <button className="ibtn del" title={t('stop')} aria-label={t('stop')} disabled={view.state !== 'running' && view.state !== 'starting'} onClick={() => void store.shinyStop(view.id)}><Square /></button>
        </div>
        {view.state === 'running' && view.url ? (
          <iframe className="shiny-frame" title={view.name} src={view.url} sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups" />
        ) : view.state === 'failed' ? (
          <div className="shiny-msg">
            <span className="shiny-err">{errorText(view.error, t)}</span>
            <button className="btn" onClick={() => setLogId(view.id)}>{t('viewLog')}</button>
          </div>
        ) : view.state === 'starting' ? (
          <div className="shiny-msg"><Loader2 className="spin" /><span>{t('shStarting')}</span></div>
        ) : (
          <div className="shiny-msg"><button className="btn p" onClick={() => void store.shinyOpen(view.id)}><Play />{t('shStart')}</button></div>
        )}
        {logId && <LogModal id={logId} onClose={() => setLogId(null)} />}
      </div>
    );
}

/** Shiny: one card per registered app; an opened app is embedded below a slim toolbar. */
export function Shiny() {
  const { s, t } = useApp();
  const [logId, setLogId] = useState<string | null>(null);
  useEffect(() => { void store.refreshShiny(); }, []);

  return (
    <>
      <PageHead eyebrow={t('ebShiny')} title={t('shiny')} />
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
        {s.shinyApps.map((a) => {
          const desc = s.lang === 'zh' ? a.description_zh : a.description_en;
          const busy = a.state === 'installing' || a.state === 'starting';
          return (
            <div key={a.id} className="tcard static shiny-card">
              <div className="flex w-full items-center justify-between">
                <span className="tile-ic">{ICONS[a.icon] ?? <AppWindow />}</span>
                <span className={`st ${a.state === 'running' ? 'done' : a.state === 'failed' ? 'failed' : busy ? 'running' : 'off'}`}><i />{stateLabel(a, t)}</span>
              </div>
              <h3>{a.name}</h3>
              <p>{desc}</p>
              <div className="mut" style={{ fontSize: 12.5, marginTop: 8 }}>
                {a.package} {a.version ? `· ${a.version}` : ''}{a.outdated ? ` · ${t('shOutdated', { v: a.min_version })}` : ''}
              </div>
              {a.state === 'failed' && a.error && <div className="shiny-err ell" title={errorText(a.error, t)} style={{ marginTop: 8 }}>{errorText(a.error, t)}</div>}
              <div className="flex w-full flex-wrap items-center gap-2" style={{ marginTop: 'auto', paddingTop: 18 }}>
                {a.state === 'not_installed' || a.outdated || (a.state === 'failed' && !a.version) ? (
                  <button className="btn p" disabled={busy} onClick={() => void store.shinyInstall(a.id)}><Download />{a.outdated ? t('update') : t('install')}</button>
                ) : a.state === 'installing' ? (
                  <button className="btn" disabled><Loader2 className="spin" />{t('shInstalling')}</button>
                ) : (
                  <button className="btn p" onClick={() => void store.shinyOpen(a.id)}>{a.state === 'running' ? <AppWindow /> : <Play />}{a.state === 'running' ? t('shOpen') : t('shStart')}</button>
                )}
                {(a.state === 'running' || a.state === 'starting') && (
                  <button className="btn" onClick={() => void store.shinyStop(a.id)}><Square />{t('stop')}</button>
                )}
                <span style={{ flex: '1 1 auto' }} />
                <button className="tbtn" style={{ fontSize: 13 }} onClick={() => setLogId(a.id)}>{t('viewLog')}</button>
              </div>
            </div>
          );
        })}
      </div>
      {logId && <LogModal id={logId} onClose={() => setLogId(null)} />}
    </>
  );
}
