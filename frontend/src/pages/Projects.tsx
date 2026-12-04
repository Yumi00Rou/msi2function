import { useState } from 'react';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Kv, PageHead, Status, fmtBytes, fmtDate } from '../components/ui';
import { projectStatus } from './Home';

export function Projects() {
  const { s, t } = useApp();
  const [q, setQ] = useState('');
  const rows = s.projects.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const pickId = s.projPick ?? s.currentId;
  const sel = s.projects.find((p) => p.id === pickId);
  const root = s.settings.dataRoot || s.env?.dataRoot || '[data root]';
  const sep = root.includes('\\') ? '\\' : '/';
  const cols = 'minmax(0, 1.6fr) minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr)';
  return (
    <>
      <PageHead title={t('projects')} sub={t('projectsSub')}>
        <button className="btn" onClick={() => store.set({ dialog: { kind: 'folder' } })}>{t('openFolder')}</button>
        <button className="btn p" onClick={() => store.set({ dialog: { kind: 'new' } })}>{t('newProject')}</button>
      </PageHead>
      <div className="flex flex-wrap items-start gap-4">
        <section className="card" style={{ flex: '999 1 520px' }}>
          <div className="ch">
            <input className="fld" type="search" style={{ maxWidth: 280 }} aria-label={t('filter')} placeholder={t('filter')} value={q} onChange={(e) => setQ(e.target.value)} />
            <span style={{ flex: '1 1 auto' }} />
            <span className="mut" style={{ fontSize: 12 }}>{t('nProjects', { n: s.projects.length })}</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 620 }}>
              <div className="tr th" style={{ gridTemplateColumns: cols }}><span>{t('cName')}</span><span>{t('cDesc')}</span><span>{t('cData')}</span><span>{t('cStatus')}</span></div>
              {rows.map((p) => (
                <div key={p.id} className={`tr ${p.id === pickId ? 'on' : ''}`} style={{ gridTemplateColumns: cols }}>
                  <button className="rb" aria-pressed={p.id === pickId} onClick={() => store.set({ projPick: p.id })} onDoubleClick={() => store.openProject(p.id, 'workflow')}>
                    <b className="ell">{p.name}</b><span className="mut" style={{ fontSize: 12 }}>{p.id === s.currentId ? t('current') : ''}</span>
                  </button>
                  <span className="mut ell">{p.desc || '—'}</span>
                  <span className="mut">{p.data ? fmtBytes(p.data.bytes) : t('noData')}</span>
                  <Status status={projectStatus(p)} t={t} />
                </div>
              ))}
            </div>
          </div>
          {!rows.length && <div className="mut" style={{ padding: '20px 18px' }}>{t('noMatch')}</div>}
        </section>
        {sel && (
          <aside className="card" style={{ flex: '1 1 300px', maxWidth: 380 }}>
            <div className="ch"><div className="flex min-w-0 flex-col"><span className="mut" style={{ fontSize: 12 }}>{t('details')}</span><span className="h2 ell">{sel.name}</span></div></div>
            <Kv k={t('cDesc')}>{sel.desc || '—'}</Kv>
            <Kv k={t('cData')}>{sel.data ? `${sel.data.files.map((f) => f.replace(/^data\//, '')).join(', ')} · ${fmtBytes(sel.data.bytes)}` : t('noData')}</Kv>
            <Kv k={t('cRegions')}>{sel.labels ? sel.labels.regions.map((r) => r.name).join('、') : '—'}</Kv>
            <Kv k={t('cStatus')}><Status status={projectStatus(sel)} t={t} /></Kv>
            <Kv k={t('location')}><span style={{ wordBreak: 'break-all' }}>{`${root}${sep}projects${sep}${sel.id}`}</span></Kv>
            <Kv k={t('cCreated')}>{fmtDate(sel.created)}</Kv>
            <div className="flex flex-wrap gap-2" style={{ padding: '14px 18px 16px' }}>
              <button className="btn p" onClick={() => store.openProject(sel.id, 'workflow')}>{t('open')}</button>
              <button className="btn" onClick={() => store.set({ dialog: { kind: 'rename', id: sel.id } })}>{t('rename')}</button>
              <button className="btn" onClick={() => store.toast(t('toRevealed'))}>{t('showInFolder')}</button>
              <button className="btn q" style={{ color: 'var(--color-err)' }} onClick={() => store.set({ dialog: { kind: 'delete', id: sel.id } })}>{t('del')}</button>
            </div>
          </aside>
        )}
      </div>
    </>
  );
}
