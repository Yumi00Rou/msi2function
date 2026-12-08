import { Activity, CircleHelp, Clock3, FlaskConical, Folder, FolderOpen, Info, Layers3, ShieldCheck, SlidersHorizontal, Sparkles, Terminal } from 'lucide-react';
import type { ReactNode } from 'react';
import appIcon from '../assets/appicon.svg';
import labLogo from '../assets/shenlab_logo.png';
import { STEP_IDS, type StepId } from '../api/types';
import { store, type PageId } from '../store/store';
import { useApp } from '../store/useStore';
import { stepNo } from './ui';

/** Sidebar in the TidyMass Desktop layout: brand, workspace navigation (with the
 *  open project's six steps under "Workflow"), then appearance / environment / help
 *  and the lab logo at the bottom. */
export function Sidebar() {
  const { s, t } = useApp();
  const mac = s.env?.platform === 'darwin';
  const cur = store.current;
  const nav = (id: PageId, icon: ReactNode, label: string, extra?: ReactNode) => (
    <button key={id} className={`nav ${s.page === id ? 'on' : ''}`} aria-current={s.page === id ? 'page' : undefined} onClick={() => store.go(id)}>
      {icon}
      <span className="ell" style={{ flex: '1 1 auto' }}>{label}</span>
      {extra}
    </button>
  );
  const installed = s.tools.filter((x) => x.installed && x.kind !== 'shiny').length;
  const coreTools = s.tools.filter((x) => x.kind !== 'shiny').length;
  const shinyN = s.tools.filter((x) => x.kind === 'shiny' && x.installed).length;
  const msiOk = !!store.tool('msi')?.installed;
  const busyTools = Object.keys(s.toolJobs).length > 0;
  const sel = store.selectedStep();

  const stepItem = (id: StepId) => {
    if (!cur) return null;
    const st = store.stepStatus(cur, id);
    const cls = st === 'done' ? 'done' : st === 'running' ? 'run' : st === 'failed' ? 'bad' : '';
    const on = s.page === 'workflow' && sel === id;
    return (
      <button key={id} className={`sitem ${on ? 'on' : ''}`} aria-current={on ? 'step' : undefined} onClick={() => store.openStep(cur.id, id)} title={t(`st_${st}` as 'st_done')}>
        <span className={`snum ${cls}`}>{st === 'done' ? '✓' : Number(stepNo(id))}</span>
        <span className="ell" style={{ flex: '1 1 auto' }}>{t(id)}</span>
        {st === 'running' && <span className="adot run" aria-hidden="true" />}
        {(st === 'failed' || st === 'stale') && <span className="adot" aria-hidden="true" />}
      </button>
    );
  };

  return (
    <nav
      aria-label="Main"
      className="flex flex-col"
      style={{ flex: '0 0 250px', width: 250, height: '100vh', overflowY: 'auto', padding: `${mac ? 40 : 24}px 14px 14px`, background: 'var(--color-side)', borderRight: '1px solid var(--color-line-2)' }}
    >
      <button className="brand" title="MSI2Function" onClick={() => store.go('home')}>
        <img src={appIcon} alt="" style={{ width: 34, height: 34, flex: 'none', borderRadius: 8 }} />
        <span>MSI2Function<span className="dot">.</span></span>
      </button>

      <div className="sh">{t('wsLabel')}</div>
      {nav('home', <Layers3 />, t('home'))}
      {nav('projects', <Folder />, t('projects'), <span className="count">{s.projects.length}</span>)}
      {nav('workflow', <Activity />, t('workflow'), s.job ? <span className="adot run" aria-hidden="true" /> : null)}
      {cur && (
        <>
          <button className="pnav" title={cur.name} onClick={() => store.go('workflow')}>
            <FolderOpen />
            <span className="ell">{cur.name}</span>
          </button>
          <div className="slist">{STEP_IDS.map(stepItem)}</div>
        </>
      )}
      {nav('tools', <FlaskConical />, t('tools'), busyTools ? <span className="adot run" aria-hidden="true" /> : <span className="count">{`${installed}/${coreTools}`}</span>)}
      {nav('runs', <Clock3 />, t('runs'), <span className="count">{s.runs.length}</span>)}
      {nav('shiny', <Sparkles />, t('shiny'), <span className="count">{shinyN}</span>)}

      <span style={{ flex: '1 1 auto', minHeight: 20 }} />
      <div style={{ height: 1, background: 'var(--color-line)', margin: '0 8px 12px' }} />
      <div className="badge-local" style={{ marginBottom: 6 }}>
        <span className={`st ${s.job ? 'running' : 'done'}`} style={{ fontSize: 13 }}><i /></span>
        <span className="ell">{s.job ? t('stepRunning', { n: t(s.job.stepId) }) : t('ready')}</span>
      </div>
      <button className="nav" onClick={() => store.set({ dialog: { kind: 'prefs' } })}>
        <SlidersHorizontal />
        <span className="ell">{t('appearance')} · {t('prefs')}</span>
      </button>
      <div className="badge-local">
        <span className="sdot" />
        <span>{t('localWs')}</span>
        <ShieldCheck />
      </div>
      <button className="nav" onClick={() => { store.set({ toolPick: 'msi' }); store.go('tools'); }}>
        <Terminal />
        <span className="ell" style={{ flex: '1 1 auto' }}>{t('analysisEnv')}</span>
        <span className="sdot" style={{ background: msiOk ? 'var(--color-pri)' : 'var(--color-acc)' }} title={msiOk ? t('installed') : t('notInstalled')} />
      </button>
      {nav('help', <CircleHelp />, t('gettingStarted'))}
      {nav('about', <Info />, t('about'))}
      {store.isMock && <span className="mut" style={{ fontSize: 11.5, padding: '4px 12px' }}>{t('mockBadge')} · ?mock=1</span>}
      <button className="nav" style={{ margin: '12px 0 0', minHeight: 44 }} title={`${t('aboutLab')} · Shen Lab`} onClick={() => store.go('about')}>
        <img className="logo" src={labLogo} alt="Shen Lab · Omics for Health" style={{ width: 170, height: 'auto', display: 'block' }} />
      </button>
    </nav>
  );
}
