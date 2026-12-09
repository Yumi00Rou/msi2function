import { ChevronRight, Search } from 'lucide-react';
import { store, type PageId } from '../store/store';
import { useApp } from '../store/useStore';
import type { TKey } from '../i18n';

const PAGE_KEY: Record<PageId, TKey> = {
  home: 'home', projects: 'projects', workflow: 'workflow', tools: 'tools', runs: 'runs', shiny: 'shiny', about: 'about', help: 'help',
};

/** Top bar: breadcrumb on the left; search and language on the right. Drags the window. */
export function Header() {
  const { s, t } = useApp();
  const mac = s.env?.platform === 'darwin';
  const cur = store.current;
  const inProject = s.page === 'workflow' && s.wfProject && cur;
  return (
    <header className="topbar drag">
      <nav className="crumb" aria-label="Breadcrumb">
        <button className="tbtn" style={{ color: 'var(--color-mute)' }} onClick={() => store.go('home')}>{t('workspace')}</button>
        <ChevronRight />
        {inProject ? (
          <>
            <button className="tbtn" style={{ color: 'var(--color-mute)' }} onClick={() => store.closeProject()}>{t('workflow')}</button>
            <ChevronRight />
            <b className="ell" title={cur.name}>{cur.name}</b>
          </>
        ) : (
          <b className="ell">{t(PAGE_KEY[s.page])}</b>
        )}
      </nav>
      <span style={{ flex: '1 1 auto' }} />
      <button className="ibtn" title={`${t('search')} (${mac ? '⌘K' : 'Ctrl K'})`} aria-label={t('search')} onClick={() => store.set({ palette: true, projMenu: false })}>
        <Search />
      </button>
      <div className="seg" role="group" aria-label="Language">
        <button className={s.lang === 'en' ? 'on' : ''} aria-pressed={s.lang === 'en'} onClick={() => store.setLang('en')}>EN</button>
        <button className={s.lang === 'zh' ? 'on' : ''} aria-pressed={s.lang === 'zh'} onClick={() => store.setLang('zh')}>中</button>
      </div>
    </header>
  );
}
