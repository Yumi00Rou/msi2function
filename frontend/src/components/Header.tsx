import { ChevronDown, ChevronRight, CircleHelp, Search } from 'lucide-react';
import { store, type PageId } from '../store/store';
import { useApp } from '../store/useStore';
import type { TKey } from '../i18n';

const PAGE_KEY: Record<PageId, TKey> = {
  home: 'home', projects: 'projects', workflow: 'workflow', tools: 'tools', runs: 'runs', shiny: 'shiny', about: 'about', help: 'gettingStarted',
};

/** Top bar in the TidyMass layout: breadcrumb on the left; project switcher,
 *  search, language, "on your computer" and help on the right. Drags the window. */
export function Header() {
  const { s, t } = useApp();
  const mac = s.env?.platform === 'darwin';
  const cur = store.current;
  const inProject = (s.page === 'workflow' || s.page === 'runs') && cur;
  return (
    <header className="topbar drag">
      <nav className="crumb" aria-label="Breadcrumb">
        <button className="tbtn" style={{ color: 'var(--color-mute)' }} onClick={() => store.go('home')}>{t('workspace')}</button>
        <ChevronRight />
        {inProject ? (
          <>
            <button className="tbtn" style={{ color: 'var(--color-mute)' }} onClick={() => store.go('projects')}>{t('projects')}</button>
            <ChevronRight />
            <span className="ell" style={{ maxWidth: 240 }} title={cur.name}>{cur.name}</span>
            <ChevronRight />
            <b className="ell">{t(PAGE_KEY[s.page])}</b>
          </>
        ) : (
          <b className="ell">{t(PAGE_KEY[s.page])}</b>
        )}
      </nav>
      <span style={{ flex: '1 1 auto' }} />
      <div style={{ position: 'relative' }}>
        <button className="btn q sm" aria-haspopup="menu" aria-expanded={s.projMenu} title={t('switchProject')} onClick={() => store.set({ projMenu: !s.projMenu })}>
          <span className="mut">{t('project')}</span>
          <b className="ell" style={{ maxWidth: 180, fontWeight: 550 }}>{cur?.name ?? t('noProject')}</b>
          <ChevronDown />
        </button>
        {s.projMenu && (
          <>
            <button aria-label={t('close')} onClick={() => store.set({ projMenu: false })} style={{ position: 'fixed', inset: 0, border: 0, background: 'transparent', cursor: 'default', zIndex: 29 }} />
            <div role="menu" style={{ position: 'absolute', top: 38, right: 0, zIndex: 30, width: 270, padding: 6, background: 'var(--color-bg)', border: '1px solid var(--color-line)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.08)' }}>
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
      <button className="ibtn" title={`${t('search')} (${mac ? '⌘K' : 'Ctrl K'})`} aria-label={t('search')} onClick={() => store.set({ palette: true, projMenu: false })}>
        <Search />
      </button>
      <div className="seg" role="group" aria-label="Language">
        <button className={s.lang === 'en' ? 'on' : ''} aria-pressed={s.lang === 'en'} onClick={() => store.setLang('en')}>EN</button>
        <button className={s.lang === 'zh' ? 'on' : ''} aria-pressed={s.lang === 'zh'} onClick={() => store.setLang('zh')}>中</button>
      </div>
      <span className="local-label"><span className="sdot" />{t('onComputer')}</span>
      <button className="ibtn" title={t('help')} aria-label={t('help')} onClick={() => store.go('help')}>
        <CircleHelp />
      </button>
    </header>
  );
}
