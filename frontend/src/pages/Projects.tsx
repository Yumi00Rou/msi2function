import { useState } from 'react';
import { ChevronRight, FolderOpen, Plus, Search } from 'lucide-react';
import { STEP_IDS } from '../api/types';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Kv, PageHead, Status, fmtBytes, fmtDate } from '../components/ui';
import { projectStatus } from './Home';

/** Projects in the TidyMass layout: search, a list of projects, details on the right. */
export function Projects() {
  const { s, t } = useApp();
  const [q, setQ] = useState('');
  const rows = s.projects.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const pickId = s.projPick ?? s.currentId;
  const sel = s.projects.find((p) => p.id === pickId);
  const root = s.settings.dataRoot || s.env?.dataRoot || '';
  const sep = root.includes('\\') ? '\\' : '/';
  return (
    <>
      <PageHead eyebrow={t('ebProjects')} title={t('projects')} sub={t('projectsSub')}>
        <button className="btn" onClick={() => store.set({ dialog: { kind: 'folder' } })}><FolderOpen />{t('openFolder')}</button>
        <button className="btn p" onClick={() => store.set({ dialog: { kind: 'new' } })}><Plus />{t('newProject')}</button>
      </PageHead>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <label className="search" style={{ flex: '0 1 520px' }}>
          <Search />
          <input type="search" aria-label={t('searchProjects')} placeholder={t('searchProjects')} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <span className="mut" style={{ fontSize: 13 }}>{t('nProjects', { n: s.projects.length })}</span>
      </div>
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0" style={{ flex: '999 1 520px' }}>
          {rows.length ? (
            <div className="rlist">
              {rows.map((p) => {
                const done = STEP_IDS.filter((id) => p.steps[id]?.status === 'done').length;
                return (
                  <button key={p.id} className={`ri ${p.id === pickId ? 'on' : ''}`} aria-pressed={p.id === pickId} onClick={() => store.set({ projPick: p.id })} onDoubleClick={() => store.openProject(p.id, 'workflow')}>
                    <FolderOpen />
                    <span className="min-w-0" style={{ flex: '1 1 auto' }}>
                      <strong className="ell">{p.name}{p.id === s.currentId ? <span className="mut" style={{ fontWeight: 'normal', fontSize: 12.5 }}> · {t('current')}</span> : null}</strong>
                      <small className="ell">{p.desc || (p.data ? `${t('nFiles', { n: p.data.files.length })} · ${fmtBytes(p.data.bytes)}` : t('noData'))}</small>
                      <small className="ell">{t('stepsDone', { a: done, b: 6 })}</small>
                    </span>
                    <Status status={projectStatus(p)} t={t} />
                    <span className="mut" style={{ fontSize: 13, minWidth: 90, textAlign: 'right' }}>{fmtDate(p.created)}</span>
                    <ChevronRight style={{ width: 16, height: 16, color: 'var(--color-mute)' }} />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="card mut" style={{ padding: '28px 20px', textAlign: 'center', borderStyle: 'dashed', background: 'var(--color-side)' }}>{s.projects.length ? t('noMatch') : t('noRecent')}</div>
          )}
          <p className="mut" style={{ fontSize: 13, margin: '14px 2px 0' }}>{t('dblClickOpen')}</p>
        </div>
        {sel && (
          <aside className="card" style={{ flex: '1 1 300px', maxWidth: 400 }}>
            <div className="ch"><div className="flex min-w-0 flex-col"><span className="mut" style={{ fontSize: 12 }}>{t('details')}</span><span className="h2 ell" style={{ fontSize: 15 }}>{sel.name}</span></div></div>
            <Kv k={t('cDesc')}>{sel.desc || '—'}</Kv>
            <Kv k={t('cData')}>{sel.data ? `${sel.data.files.map((f) => f.replace(/^data\//, '')).join(', ')} · ${fmtBytes(sel.data.bytes)}` : t('noData')}</Kv>
            <Kv k={t('cRegions')}>{sel.labels ? sel.labels.regions.map((r) => r.name).join('、') : '—'}</Kv>
            <Kv k={t('cStatus')}><Status status={projectStatus(sel)} t={t} /></Kv>
            <Kv k={t('location')}><span style={{ wordBreak: 'break-all' }}>{`${root}${sep}projects${sep}${sel.id}`}</span></Kv>
            <Kv k={t('cCreated')}>{fmtDate(sel.created)}</Kv>
            <div className="flex flex-wrap gap-2" style={{ padding: '16px 20px 18px' }}>
              <button className="btn p" onClick={() => store.openProject(sel.id, 'workflow')}>{t('open')}</button>
              <button className="btn" title={t('projectFolderT')} onClick={() => void store.openProjectFolder(sel.id)}><FolderOpen />{t('projectFolder')}</button>
              <button className="btn" onClick={() => store.set({ dialog: { kind: 'rename', id: sel.id } })}>{t('rename')}</button>
              <button className="btn q" style={{ color: 'var(--color-err)' }} onClick={() => store.set({ dialog: { kind: 'delete', id: sel.id } })}>{t('del')}</button>
            </div>
          </aside>
        )}
      </div>
    </>
  );
}
