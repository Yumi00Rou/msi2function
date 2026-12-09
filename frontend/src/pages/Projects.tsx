import { FolderOpen, Trash2 } from 'lucide-react';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { PageHead, fmtBytes, fmtDate } from '../components/ui';

/** Projects: one full-width table. Click a name to open it in Workflow. */
export function Projects() {
  const { s, t } = useApp();
  const rows = [...s.projects].sort((a, b) => (b.modified ?? b.created ?? '').localeCompare(a.modified ?? a.created ?? ''));
  const size = (id: string) => (s.storage ? fmtBytes(s.storage.projects[id] ?? 0) : '…');
  return (
    <>
      <PageHead eyebrow={t('ebProjects')} title={t('projects')} />
      <div className="ptable" role="table" aria-label={t('projects')}>
        <div className="pr th" role="row">
          <span role="columnheader">{t('cName')}</span>
          <span role="columnheader">{t('cLocation')}</span>
          <span role="columnheader">{t('cCreated')}</span>
          <span role="columnheader">{t('cModified')}</span>
          <span role="columnheader" style={{ textAlign: 'right' }}>{t('cSize')}</span>
          <span role="columnheader" className="sr-only">{t('actions')}</span>
        </div>
        {rows.map((p) => (
          <div key={p.id} className="pr" role="row">
            <span role="cell" className="min-w-0">
              <button className="plink ell" title={p.name} onClick={() => store.openProject(p.id, 'workflow')}>{p.name}</button>
            </span>
            <span role="cell" className="mut ell" title={p.dir}>{p.dir ?? '—'}</span>
            <span role="cell" className="mut">{fmtDate(p.created)}</span>
            <span role="cell" className="mut">{p.modified ? fmtDate(p.modified) : '—'}</span>
            <span role="cell" className="mut" style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{size(p.id)}</span>
            <span role="cell" className="flex justify-end gap-0.5">
              <button className="ibtn" title={t('projectFolderT')} aria-label={`${t('projectFolderT')} · ${p.name}`} onClick={() => void store.openProjectFolder(p.id)}><FolderOpen /></button>
              <button className="ibtn del" title={t('del')} aria-label={`${t('del')} · ${p.name}`} disabled={s.job?.projectId === p.id} onClick={() => store.set({ dialog: { kind: 'delete', id: p.id } })}><Trash2 /></button>
            </span>
          </div>
        ))}
        {!rows.length && <div className="mut" style={{ padding: '28px 20px', textAlign: 'center' }}>{t('noProjects')}</div>}
      </div>
    </>
  );
}
