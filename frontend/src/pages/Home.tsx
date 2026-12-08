import { STEP_IDS, type Project } from '../api/types';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Bar, Kv, PageHead, Status, fmtBytes, stepNo } from '../components/ui';

export function projectStatus(p: Project): string {
  const s = store.state;
  if (s.job?.projectId === p.id) return 'running';
  const sts = STEP_IDS.map((id) => store.stepStatus(p, id));
  if (sts.includes('failed')) return 'failed';
  if (sts.includes('stale')) return 'stale';
  if (STEP_IDS.every((id) => p.steps[id]?.status === 'done')) return 'done';
  return 'ready';
}

export function Home() {
  const { s, t } = useApp();
  const p = store.current;
  const doneN = p ? STEP_IDS.filter((id) => p.steps[id]?.status === 'done').length : 0;
  const installed = s.tools.filter((x) => x.installed).length;
  return (
    <>
      <PageHead title="MSI2Function" sub={t('homeSub')} />
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <button className="tile" onClick={() => store.set({ dialog: { kind: 'new' } })}><b>{t('newProject')}</b><span className="mut">{t('newProjectD')}</span></button>
        <button className="tile" onClick={() => store.set({ dialog: { kind: 'folder' } })}><b>{t('openFolder')}</b><span className="mut">{t('openFolderD')}</span></button>
        <button className="tile" disabled={!p || !!s.job} onClick={() => { store.selectStep('s1'); store.go('workflow'); void store.addData(); }}><b>{t('addData')}</b><span className="mut">{t('addDataD')}</span></button>
        <button className="tile" disabled={s.demoBusy} onClick={() => void store.createDemoProject()}><b>{t('demo')}</b><span className="mut">{s.demoBusy ? t('demoBusy') : t('demoD')}</span></button>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <section className="card" style={{ flex: '2 1 420px' }}>
          <div className="ch"><span className="h2">{t('curProj')}</span><span style={{ flex: '1 1 auto' }} />{p && <Status status={projectStatus(p)} t={t} />}</div>
          <div className="flex flex-col gap-2.5" style={{ padding: '16px 18px' }}>
            <div style={{ fontSize: 18, fontWeight: 'bold' }}>{p?.name ?? t('noProject')}</div>
            <div className="mut">{p ? `${p.data ? `${t('nFiles', { n: p.data.files.length })} · ${fmtBytes(p.data.bytes)}` : t('noData')} · ${t('stepsDone', { a: doneN, b: 6 })}` : t('noProjectD')}</div>
            <Bar pct={(doneN / 6) * 100} />
          </div>
          {p && (
            <>
              <div style={{ padding: '0 8px 8px' }}>
                {STEP_IDS.map((id) => (
                  <button key={id} className="mi" style={{ minHeight: 38 }} onClick={() => store.openStep(p.id, id)}>
                    <span className="no">{stepNo(id)}</span>
                    <span className="ell" style={{ flex: '1 1 auto' }}>{t(id)}</span>
                    <Status status={store.stepStatus(p, id)} t={t} />
                  </button>
                ))}
              </div>
              <div style={{ padding: '6px 18px 18px' }}><button className="btn p" onClick={() => store.go('workflow')}>{t('continueWorkflow')}</button></div>
            </>
          )}
        </section>
        <section className="card" style={{ flex: '1 1 280px' }}>
          <div className="ch"><span className="h2">{t('system')}</span></div>
          <Kv k={t('envLabel')}>
            {s.tools.find((x) => x.id === 'msi')?.installed ? <Status status="done" label={`msidataset ${s.tools.find((x) => x.id === 'msi')?.version ?? ''}`} /> : <Status status="off" t={t} label={t('notInstalled')} />}
          </Kv>
          <Kv k={t('tools')}>{t('toolsInstalled', { n: installed, m: s.tools.length })}</Kv>
          <Kv k={t('runs')}>{s.job ? <Status status="running" label={t('oneRunning', { n: t(s.job.stepId) })} /> : t('noTasks')}</Kv>
          <Kv k={t('platform')}>{s.env?.platform ?? '—'}</Kv>
          <Kv k={t('memory')}>{fmtBytes(s.env?.memoryBytes)}</Kv>
          <Kv k={t('dataRoot')}>{s.settings.dataRoot || s.env?.dataRoot || '—'}</Kv>
          <div className="mut" style={{ padding: '12px 18px 16px' }}>{t('localLine')}</div>
        </section>
      </div>
      <section className="card">
        <div className="ch"><span className="h2">{t('recentProjects')}</span><span style={{ flex: '1 1 auto' }} /><button className="btn q" onClick={() => store.go('projects')}>{t('allProjects')}</button></div>
        <div className="tr th" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1.2fr) minmax(0, 1fr) 90px' }}><span>{t('cName')}</span><span>{t('cData')}</span><span>{t('cStatus')}</span><span /></div>
        {s.projects.map((x) => (
          <div key={x.id} className="tr" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1.2fr) minmax(0, 1fr) 90px' }}>
            <span className="ell"><b>{x.name}</b> <span className="mut" style={{ fontSize: 12 }}>{x.id === s.currentId ? t('current') : ''}</span></span>
            <span className="mut">{x.data ? `${t('nFiles', { n: x.data.files.length })} · ${fmtBytes(x.data.bytes)}` : t('noData')}</span>
            <Status status={projectStatus(x)} t={t} />
            <span><button className="btn" onClick={() => store.openProject(x.id, 'workflow')}>{t('open')}</button></span>
          </div>
        ))}
      </section>
    </>
  );
}
