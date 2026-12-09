import { Activity, AppWindow, CircleHelp, FlaskConical, Folder, Info, Layers3, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import appIcon from '../assets/appicon.svg';
import labLogo from '../assets/shenlab_logo.png';
import { APP_NAME } from '../appName';
import { store, type PageId } from '../store/store';
import { useApp } from '../store/useStore';
import { fmtBytes } from './ui';

/** Storage block: app data + projects / disk size, with disk use underneath. */
function Storage() {
  const { s, t } = useApp();
  const u = s.storage;
  const pct = (n: number) => (u && u.diskTotal > 0 ? Math.min(100, (n / u.diskTotal) * 100) : 0);
  return (
    <div className="storage" title={u ? t('storageTip', { a: fmtBytes(u.app), d: fmtBytes(u.diskUsed), t: fmtBytes(u.diskTotal) }) : undefined}>
      <div className="flex items-baseline justify-between gap-2">
        <span>{t('storage')}</span>
        <span className="num">{u ? `${fmtBytes(u.app)} / ${fmtBytes(u.diskTotal)}` : '…'}</span>
      </div>
      <div className="sbar" role="img" aria-label={u ? t('storageTip', { a: fmtBytes(u.app), d: fmtBytes(u.diskUsed), t: fmtBytes(u.diskTotal) }) : t('storage')}>
        <i className="used" style={{ width: `${pct(u?.diskUsed ?? 0)}%` }} />
        <i className="app" style={{ width: `${Math.max(u && u.app > 0 ? 1.5 : 0, pct(u?.app ?? 0))}%` }} />
      </div>
    </div>
  );
}

/** Four entries only; never scrolls at 720 px and up. */
export function Sidebar() {
  const { s, t } = useApp();
  const nav = (id: PageId, icon: ReactNode, label: string, extra?: ReactNode) => (
    <button key={id} className={`nav ${s.page === id ? 'on' : ''}`} aria-current={s.page === id ? 'page' : undefined} onClick={() => store.go(id)}>
      {icon}
      <span className="ell" style={{ flex: '1 1 auto' }}>{label}</span>
      {extra}
    </button>
  );
  const mac = s.env?.platform === 'darwin';
  const job = s.job;
  const jobProject = job ? s.projects.find((p) => p.id === job.projectId) : null;
  return (
    <aside className="side flex flex-col" aria-label={APP_NAME} style={{ paddingTop: mac ? 40 : 24 }}>
      <button className="brand" title={APP_NAME} onClick={() => store.go('home')}>
        <img src={appIcon} alt="" />
        <span>{APP_NAME}<span className="dot">.</span></span>
      </button>
      <nav className="flex flex-col gap-1" style={{ padding: '6px 14px 0' }}>
        {nav('home', <Layers3 />, t('home'))}
        {nav('projects', <Folder />, t('projects'), s.projects.length ? <span className="count">{s.projects.length}</span> : null)}
        {nav('workflow', <Activity />, t('workflow'), job ? <span className="adot run" aria-label={t('st_running')} /> : null)}
        {nav('tools', <FlaskConical />, t('tools'))}
        {nav('shiny', <AppWindow />, 'Shiny', s.shinyApps.some((a) => a.state === 'running') ? <span className="adot run" aria-label={t('shRunning')} /> : null)}
      </nav>
      <span style={{ flex: '1 1 auto' }} />
      {job && jobProject && (
        <button className="side-job" onClick={() => store.openStep(job.projectId, job.stepId)}>
          <span className="adot run" aria-hidden="true" />
          <span className="ell">{jobProject.name} · {t(job.stepId)}</span>
        </button>
      )}
      <Storage />
      <div className="side-icons">
        <button className="ibtn" title={t('prefs')} aria-label={t('prefs')} onClick={() => store.set({ dialog: { kind: 'prefs' } })}><Settings /></button>
        <button className="ibtn" title={t('help')} aria-label={t('help')} onClick={() => store.go('help')}><CircleHelp /></button>
        <button className="ibtn" title={t('about')} aria-label={t('about')} onClick={() => store.go('about')}><Info /></button>
      </div>
      <img src={labLogo} alt="Shen Lab · Omics For Health" className="lablogo" />
    </aside>
  );
}
