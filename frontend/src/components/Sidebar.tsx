import appIcon from '../assets/appicon.svg';
import labLogo from '../assets/shenlab_logo.png';
import { store, type PageId } from '../store/store';
import { useApp } from '../store/useStore';
import type { TKey } from '../i18n';

const NAV: { id: PageId; key: TKey }[] = [
  { id: 'home', key: 'home' },
  { id: 'projects', key: 'projects' },
  { id: 'workflow', key: 'workflow' },
  { id: 'tools', key: 'tools' },
  { id: 'runs', key: 'runs' },
  { id: 'shiny', key: 'shiny' },
  { id: 'about', key: 'about' },
  { id: 'help', key: 'help' },
];

export function Sidebar() {
  const { s, t } = useApp();
  const mac = s.env?.platform === 'darwin';
  const cur = store.current;
  const item = (n: (typeof NAV)[number]) => (
    <button key={n.id} className={`nav ${s.page === n.id ? 'on' : ''}`} aria-current={s.page === n.id ? 'page' : undefined} onClick={() => store.go(n.id)}>
      <span className="ell" style={{ flex: '1 1 auto' }}>{t(n.key)}</span>
      {n.id === 'workflow' && s.job && <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-run)', flex: 'none' }} />}
      {n.id === 'tools' && Object.keys(s.toolJobs).length > 0 && <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-run)', flex: 'none' }} />}
    </button>
  );
  const runningStep = s.job ? t(s.job.stepId) : null;
  return (
    <nav
      aria-label="Main"
      className="flex flex-col gap-0.5"
      style={{ flex: '0 0 232px', width: 232, height: '100vh', overflowY: 'auto', padding: `${mac ? 28 + 8 : 12}px 10px 12px`, background: 'var(--color-side)', borderRight: '1px solid var(--color-line)' }}
    >
      <button className="nav" style={{ minHeight: 48, marginBottom: 6 }} title="MSI2Function" onClick={() => store.go('home')}>
        <img src={appIcon} alt="" style={{ width: 30, height: 30, flex: 'none', borderRadius: 7 }} />
        <span className="flex min-w-0 flex-col" style={{ lineHeight: 1.25 }}>
          <b style={{ fontSize: 15, color: 'var(--color-ink)' }}>MSI2Function</b>
          <span className="mut" style={{ fontSize: 11.5 }}>v{s.env?.version ?? '0.1.0'}</span>
        </span>
      </button>
      {NAV.slice(0, 2).map(item)}
      <div className="sh">{t('curProj')}</div>
      <div className="ell" style={{ padding: '0 10px 6px', fontSize: 13, fontWeight: 'bold' }} title={cur?.name}>
        {cur?.name ?? <span className="mut" style={{ fontWeight: 'normal' }}>{t('noProject')}</span>}
      </div>
      {NAV.slice(2, 5).map(item)}
      <div className="sh">{t('labTools')}</div>
      {NAV.slice(5, 6).map(item)}
      <span style={{ flex: '1 1 auto', minHeight: 8 }} />
      <div className="flex flex-col gap-0.5" style={{ padding: 10, marginBottom: 6, borderTop: '1px solid var(--color-line)', fontSize: 12 }}>
        <span className={`st ${s.job ? 'running' : 'done'}`}>
          <i />
          <span className="ell">{runningStep ? t('stepRunning', { n: runningStep }) : t('ready')}</span>
        </span>
        <span className="mut">{t('local')}</span>
        {store.isMock && <span className="mut" style={{ fontSize: 11.5 }}>{t('mockBadge')} · ?mock=1</span>}
      </div>
      {NAV.slice(6).map(item)}
      <button className="nav" onClick={() => store.set({ dialog: { kind: 'prefs' } })}>
        <span className="ell">{t('prefs')}</span>
      </button>
      <button
        className="nav"
        style={{ margin: '10px 0 0', minHeight: 40, justifyContent: 'flex-start' }}
        title={`${t('aboutLab')} · Shen Lab`}
        onClick={() => store.go('about')}
      >
        <img className="logo" src={labLogo} alt="Shen Lab · Omics for Health" style={{ width: 150, height: 'auto', display: 'block' }} />
      </button>
    </nav>
  );
}
