import { openExternal } from '../api/api';
import type { ToolId } from '../api/types';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Bar, Kv, PageHead, Status } from '../components/ui';

const APPS: ToolId[] = ['sha', 'shb', 'shc'];

export function Shiny() {
  const { s, t } = useApp();
  const sh = s.shiny;
  const sel = s.tools.find((x) => x.id === sh.pick);
  const live = sh.active ? t(`tool_${sh.active}`) : '';
  const status = (id: ToolId): [string, string] => {
    const inst = s.tools.find((x) => x.id === id)?.installed;
    if (sh.active === id) return ['running', sh.phase === 'starting' ? t('starting') : t('st_running')];
    return inst ? ['ready', t('installed')] : ['off', t('notInstalled')];
  };
  const canLaunch = !!sel?.installed && sh.active !== sel.id;
  return (
    <>
      <PageHead eyebrow={t('ebShiny')} title={t('shiny')} sub={t('shinySub')}>
        <button className="btn" onClick={() => store.go('tools')}>{t('tools')}</button>
        <button className="btn" disabled={!sh.url} onClick={() => { if (sh.url) { openExternal(sh.url); store.toast(t('toBrowser')); } }}>{t('openBrowser')}</button>
        <button className="btn" disabled={!sh.active} onClick={() => void store.stopShiny()}>{t('stop')}</button>
        <button className="btn p" disabled={!canLaunch} onClick={() => sel && void store.launchShiny(sel.id)}>{t('launch')}</button>
      </PageHead>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex flex-col gap-4" style={{ flex: '1 1 280px', maxWidth: 340 }}>
          <section className="card">
            <div className="ch"><span className="h2">{t('shiny')}</span></div>
            {APPS.map((id) => (
              <div key={id} className={`tr ${id === sh.pick ? 'on' : ''}`} style={{ gridTemplateColumns: 'minmax(0, 1fr)', minHeight: 58 }}>
                <button className="rb" aria-pressed={id === sh.pick} onClick={() => store.set({ shiny: { ...sh, pick: id } })} onDoubleClick={() => void store.launchShiny(id)}>
                  <span className="flex min-w-0 flex-col gap-0.5"><b className="ell">{t(`tool_${id}`)}</b><Status status={status(id)[0]} label={status(id)[1]} /></span>
                </button>
              </div>
            ))}
          </section>
          {sel && (
            <section className="card">
              <div className="ch"><div className="flex min-w-0 flex-col"><span className="mut" style={{ fontSize: 12 }}>{t('details')}</span><span className="h2 ell">{t(`tool_${sel.id}`)}</span></div></div>
              <Kv k={t('about')}>{t('aboutTool_shiny')}</Kv>
              <Kv k={t('cStatus')}><Status status={status(sel.id)[0]} label={status(sel.id)[1]} /></Kv>
              <Kv k={t('cVersion')}>{sel.version ?? '—'}</Kv>
              {s.settings.advanced && <Kv k={t('address')}>{sh.active === sel.id && sh.url ? sh.url : '—'}</Kv>}
            </section>
          )}
        </div>
        <section className="card flex flex-col" style={{ flex: '999 1 520px', minHeight: 520 }} aria-label="App">
          {sh.active && sh.phase === 'running' && (
            <>
              <div className="ch"><Status status="running" t={t} /><b className="ell">{live}</b><span className="mut" style={{ fontSize: 12 }}>{sh.url}</span><span style={{ flex: '1 1 auto' }} /><button className="btn q" onClick={() => store.toast(t('reload'))}>{t('reload')}</button></div>
              {store.isMock || !sh.url ? (
                <div className="flex items-center justify-center" style={{ flex: '1 1 auto', margin: 18, minHeight: 420, borderRadius: 8, background: 'var(--color-soft)', color: 'var(--color-mute)', textAlign: 'center', padding: 16 }}>{t('appBody')}</div>
              ) : (
                <iframe title={live} src={sh.url} style={{ flex: '1 1 auto', minHeight: 460, border: 0, borderRadius: '0 0 12px 12px' }} />
              )}
            </>
          )}
          {sh.active && sh.phase === 'starting' && (
            <div className="flex w-full flex-col items-start justify-center gap-3" style={{ flex: '1 1 auto', padding: 40, maxWidth: 420, margin: '0 auto' }}>
              <Status status="running" label={t('starting')} />
              <b style={{ fontSize: 20 }}>{live}</b>
              <Bar pct={60} />
              <span className="mut">{t('startingD')}</span>
            </div>
          )}
          {!sh.active && (
            <div className="flex w-full flex-col items-start justify-center gap-2.5" style={{ flex: '1 1 auto', padding: 40, maxWidth: 440, margin: '0 auto' }}>
              <b style={{ fontSize: 20 }}>{t('noAppT')}</b>
              <span className="mut">{t('noAppD')}</span>
              <button className="btn p" style={{ marginTop: 6 }} disabled={!canLaunch} onClick={() => sel && void store.launchShiny(sel.id)}>{`${t('launch')} ${sel ? t(`tool_${sel.id}`) : ''}`}</button>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
