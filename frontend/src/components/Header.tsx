import { store } from '../store/store';
import { useApp } from '../store/useStore';

export function Header() {
  const { s, t } = useApp();
  const mac = s.env?.platform === 'darwin';
  const cur = store.current;
  return (
    <header className="drag flex flex-wrap items-center gap-2.5" style={{ minHeight: 52, padding: '8px 20px', borderBottom: '1px solid var(--color-hl)', position: 'sticky', top: 0, background: 'var(--color-bg)', zIndex: 20 }}>
      <div style={{ position: 'relative' }}>
        <button className="btn q" aria-haspopup="menu" aria-expanded={s.projMenu} title={t('switchProject')} onClick={() => store.set({ projMenu: !s.projMenu })}>
          <span className="mut">{t('project')}</span>
          <b>{cur?.name ?? t('noProject')}</b>
          <span className="mut" aria-hidden="true">▾</span>
        </button>
        {s.projMenu && (
          <>
            <button aria-label={t('close')} onClick={() => store.set({ projMenu: false })} style={{ position: 'fixed', inset: 0, border: 0, background: 'transparent', cursor: 'default', zIndex: 29 }} />
            <div role="menu" style={{ position: 'absolute', top: 38, left: 0, zIndex: 30, width: 260, padding: 6, background: 'var(--color-bg)', border: '1px solid var(--color-line)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.08)' }}>
              {s.projects.map((p) => (
                <button key={p.id} className="mi" role="menuitem" onClick={() => store.openProject(p.id)}>
                  <span className="ell" style={{ flex: '1 1 auto' }}>{p.name}</span>
                  <span className="mut" style={{ fontSize: 12 }}>{p.id === s.currentId ? t('current') : ''}</span>
                </button>
              ))}
              <div style={{ height: 1, background: 'var(--color-line-2)', margin: '6px 0' }} />
              <button className="mi" role="menuitem" onClick={() => store.set({ dialog: { kind: 'new' }, projMenu: false })}>{t('newProject')}…</button>
              <button className="mi" role="menuitem" onClick={() => store.go('projects')}>{t('allProjects')}</button>
            </div>
          </>
        )}
      </div>
      <span style={{ flex: '1 1 0' }} />
      <button className="btn" style={{ width: 340, maxWidth: '100%', justifyContent: 'space-between', color: 'var(--color-mute)', background: 'var(--color-soft)' }} onClick={() => store.set({ palette: true, projMenu: false })}>
        <span className="ell">{t('search')}</span>
        <span className="kbd">{mac ? '⌘K' : 'Ctrl K'}</span>
      </button>
      <span style={{ flex: '1 1 0' }} />
      <span className="mut" style={{ fontSize: 12 }}>MSI2Function {s.env?.version ?? ''}</span>
      <div className="seg" role="group" aria-label="Language">
        <button className={s.lang === 'en' ? 'on' : ''} aria-pressed={s.lang === 'en'} onClick={() => store.setLang('en')}>EN</button>
        <button className={s.lang === 'zh' ? 'on' : ''} aria-pressed={s.lang === 'zh'} onClick={() => store.setLang('zh')}>中</button>
      </div>
    </header>
  );
}
