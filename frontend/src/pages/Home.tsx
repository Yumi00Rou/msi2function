import { Activity, ArrowRight, BookOpen, Check, ChevronRight, FlaskConical, FolderOpen, Microscope, Plus, Play, Users } from 'lucide-react';
import { STEP_IDS, type Project } from '../api/types';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { PageHead, Status, fmtBytes, fmtDate, stepNo } from '../components/ui';

export function projectStatus(p: Project): string {
  const s = store.state;
  if (s.job?.projectId === p.id) return 'running';
  const sts = STEP_IDS.map((id) => store.stepStatus(p, id));
  if (sts.includes('failed')) return 'failed';
  if (sts.includes('stale')) return 'stale';
  if (STEP_IDS.every((id) => p.steps[id]?.status === 'done')) return 'done';
  return 'ready';
}

/** Overview: what MSI2Function is, how to start, and a four-step guide (TidyMass "Overview" layout). */
export function Home() {
  const { s, t } = useApp();
  const msiOk = !!store.tool('msi')?.installed;
  const refOk = !!store.tool('ref')?.installed;
  const withData = s.projects.some((p) => p.data && p.labels);
  const anyDone = s.projects.some((p) => STEP_IDS.every((id) => p.steps[id]?.status === 'done'));
  const cur = store.current;
  const recent = [...s.projects].sort((a, b) => (a.id === s.currentId ? -1 : b.id === s.currentId ? 1 : (b.created ?? '').localeCompare(a.created ?? ''))).slice(0, 4);

  const guide = [
    { n: 1, done: msiOk, title: t('g1T'), desc: t('g1D'), act: { label: t('gOpenTools'), run: () => { store.set({ toolPick: 'msi' }); store.go('tools'); } } },
    { n: 2, done: refOk, title: t('g2T'), desc: t('g2D'), act: { label: t('gOpenTools'), run: () => { store.set({ toolPick: 'ref' }); store.go('tools'); } } },
    { n: 3, done: withData, title: t('g3T'), desc: t('g3D'), act: { label: t('gNewProject'), run: () => store.set({ dialog: { kind: 'new' } }) } },
    { n: 4, done: anyDone, title: t('g4T'), desc: t('g4D'), act: { label: t('gOpenWorkflow'), run: () => store.go('workflow') } },
  ];
  const next = guide.find((g) => !g.done)?.n;

  return (
    <>
      <PageHead eyebrow={t('ebHome')} title={t('homeH1')} sub={t('homeLead')}>
        <button className="btn" onClick={() => store.set({ dialog: { kind: 'folder' } })}><FolderOpen />{t('openFolder')}</button>
        <button className="btn p" onClick={() => store.set({ dialog: { kind: 'new' } })}><Plus />{t('newProject')}</button>
      </PageHead>

      <section>
        <div className="sec"><h2>{t('homeAboutT')}</h2></div>
        <p className="sub" style={{ marginTop: 0, maxWidth: '82ch' }}>{t('homeAboutD')}</p>
      </section>

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <button className="tcard" onClick={() => store.set({ dialog: { kind: 'new' } })}>
          <div className="flex w-full items-center justify-between"><span className="tile-ic"><Activity /></span><span className="pill red">{t('workflow')} · 01–06</span></div>
          <h3>{t('cardWfT')}</h3>
          <p>{t('cardWfD')}</p>
          <div className="cfoot"><span>{t('cardWfFoot')}</span><span className="rarrow" aria-hidden="true"><ArrowRight /></span></div>
        </button>
        <button className="tcard" disabled={s.demoBusy} onClick={() => void store.createDemoProject()}>
          <div className="flex w-full items-center justify-between"><span className="tile-ic red"><Microscope /></span><span className="pill">{t('demo')}</span></div>
          <h3>{t('cardDemoT')}</h3>
          <p>{s.demoBusy ? t('demoBusy') : t('cardDemoD')}</p>
          <div className="cfoot"><span>{t('cardDemoFoot')}</span><span className="rarrow" aria-hidden="true"><Play /></span></div>
        </button>
      </div>

      <section>
        <div className="eyebrow">{t('guideEb')}</div>
        <div className="sec"><h2>{t('guideT')}</h2></div>
        <div className="rlist">
          {guide.map((g) => (
            <div key={g.n} className="ri" style={{ alignItems: 'flex-start' }}>
              <span className={`gnum ${g.done ? 'done' : ''}`} style={g.done || g.n === next ? undefined : { background: 'var(--color-side)', color: 'var(--color-mute)', border: '1px solid var(--color-line)' }}>
                {g.done ? <Check /> : g.n}
              </span>
              <span className="min-w-0" style={{ flex: '1 1 auto' }}>
                <strong>{g.title}</strong>
                <small style={{ lineHeight: 1.7, fontSize: 13.5 }}>{g.desc}</small>
              </span>
              {g.done ? (
                <span className="st done" style={{ marginTop: 4 }}><i />{t('gDone')}</span>
              ) : (
                <button className={`btn sm ${g.n === next ? 'p' : ''}`} onClick={g.act.run}>{g.act.label}<ChevronRight /></button>
              )}
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="eyebrow">{t('pipeEb')}</div>
        <div className="sec"><h2>{t('pipeT')}</h2><span>{t('pipeNote')}</span></div>
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
          {STEP_IDS.map((id) => (
            <button key={id} className="tcard" style={{ padding: 16 }} onClick={() => (cur ? store.openStep(cur.id, id) : store.go('workflow'))}>
              <span className="pill" style={id === 's4' || id === 's5' || id === 's6' ? undefined : { color: 'var(--color-mute)' }}>{stepNo(id)}</span>
              <h3 style={{ margin: '12px 0 6px', fontSize: 15 }}>{t(id)}</h3>
              <p style={{ fontSize: 13, lineHeight: 1.65 }}>{t(`${id}d` as 's1d')}</p>
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="sec"><h2>{t('recentProjects')}</h2><button className="tbtn" onClick={() => store.go('projects')}>{t('allProjects')}<ArrowRight /></button></div>
        {recent.length ? (
          <div className="rlist">
            {recent.map((p) => (
              <button key={p.id} className="ri" onClick={() => store.openProject(p.id, 'workflow')}>
                <FolderOpen />
                <span className="min-w-0" style={{ flex: '1 1 auto' }}>
                  <strong className="ell">{p.name}{p.id === s.currentId ? <span className="mut" style={{ fontWeight: 'normal', fontSize: 12.5 }}> · {t('current')}</span> : null}</strong>
                  <small className="ell">{p.data ? `${t('nFiles', { n: p.data.files.length })} · ${fmtBytes(p.data.bytes)}` : t('noData')} · {t('stepsDone', { a: STEP_IDS.filter((id) => p.steps[id]?.status === 'done').length, b: 6 })}</small>
                </span>
                <Status status={projectStatus(p)} t={t} />
                <span className="mut" style={{ fontSize: 13, minWidth: 90, textAlign: 'right' }}>{fmtDate(p.created)}</span>
                <ChevronRight style={{ width: 16, height: 16, color: 'var(--color-mute)' }} />
              </button>
            ))}
          </div>
        ) : (
          <div className="card mut" style={{ padding: '28px 20px', textAlign: 'center', borderStyle: 'dashed', background: 'var(--color-side)' }}>{t('noRecent')}</div>
        )}
      </section>

      <div className="divider" style={{ margin: '8px 0' }} />

      <section>
        <div className="eyebrow">{t('resEb')}</div>
        <div className="sec"><h2>{t('resT')}</h2></div>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          <button className="tcard" onClick={() => store.go('help')}>
            <span className="tile-ic"><BookOpen /></span>
            <h3>{t('gettingStarted')}</h3>
            <p>{t('resHelpD')}</p>
          </button>
          <button className="tcard" onClick={() => store.go('tools')}>
            <span className="tile-ic"><FlaskConical /></span>
            <h3>{t('toolsH1')}</h3>
            <p>{t('g1D')}</p>
          </button>
          <button className="tcard" onClick={() => store.go('about')}>
            <span className="tile-ic red"><Users /></span>
            <h3>{t('aboutLab')}</h3>
            <p>{t('resLabD')}</p>
          </button>
        </div>
      </section>
    </>
  );
}
