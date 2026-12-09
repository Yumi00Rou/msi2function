import { useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, FileDown, FolderOpen, LayoutGrid, Loader2, Lock, Pencil, Play, Plus, RotateCcw, Square, X } from 'lucide-react';
import { STEP_IDS, STEP_STAGES, type Project, type Script, type StepId } from '../../api/types';
import { api, toApiError } from '../../api/api';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Bar, PageHead, Status, fmtDate, pctText, stepNo } from '../../components/ui';
import { LogPanel } from '../../components/LogPanel';
import { RCode } from '../../components/RCode';
import { ParamFields } from './ParamPanel';
import { StepResult, useResult } from './StepResult';
import type { Manifest } from '../../api/types';

/** Last stderr line "ERROR: …" from the run log (CONTRACT §6), else null. */
function errorLine(lines: string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /ERROR:\s*(.+)$/.exec(lines[i]);
    if (m) return m[1];
  }
  return null;
}

/** Reads manifest.json of the step's last run to explain exit 3 and counts.de_features = 0. */
function ManifestNotes({ p, step }: { p: Project; step: StepId }) {
  const { t } = useApp();
  const rec = p.steps[step];
  const ok = !!rec?.lastRun && ['done', 'insufficient', 'stale'].includes(rec.status);
  const e = useResult(ok ? rec!.lastRun : undefined, 'manifest.json');
  const m = e?.state === 'ok' && e.data.kind === 'json' ? (e.data.data as Manifest) : null;
  if (rec?.status === 'insufficient') {
    const status = m?.status ?? rec.note ?? 'exit 3';
    const missing = m?.details?.missing_regions ?? [];
    return (
      <div className="note">
        <span className="st insufficient"><i />{status === 'UNRESOLVED_REGIONS' ? t('unresolvedT') : t('st_insufficient')}</span>
        <span className="mut">{status === 'UNRESOLVED_REGIONS' ? t('unresolvedD', { r: missing.join(', ') || '—' }) : t('ntInsufficient', { r: status })}</span>
        {status === 'UNRESOLVED_REGIONS' && <div><button className="btn" onClick={() => store.selectStep('s2')}>{t('s2')}</button></div>}
      </div>
    );
  }
  if (m && ['s3', 's4', 's5'].includes(step) && m.counts?.de_features === 0) {
    return <div className="note"><span className="mut">{t('noDeHint')}</span></div>;
  }
  return null;
}

function RunningBox({ p, step }: { p: Project; step: StepId }) {
  const { s, t } = useApp();
  const job = s.job!;
  const all = STEP_IDS.slice(0, STEP_IDS.indexOf(step) + 1).flatMap((id) => STEP_STAGES[id]);
  const i = Math.max(0, all.indexOf(job.stage));
  const pct = Math.round(job.fraction * 100);
  return (
    <div className="msg" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div className="flex flex-wrap items-center gap-3">
        <b style={{ color: 'var(--color-run)' }}>{t('st_running')}</b>
        <Bar pct={pct} width={220} />
        <span className="mut" style={{ fontVariantNumeric: 'tabular-nums' }}>{pct}%</span>
        <span>{job.stage ? t('stageOf', { i: i + 1, n: all.length, s: job.stage }) : '…'}</span>
        <span style={{ flex: '1 1 auto' }} />
        <button className="btn" onClick={() => void store.stopRun()}>{t('stop')}</button>
      </div>
      {job.cached.length > 0 && (
        <div className="mut flex flex-wrap items-center gap-2" style={{ fontSize: 12.5 }}>
          <span>{t('cachedN', { n: job.cached.length })}:</span>
          {job.cached.map((c) => (
            <span key={c} style={{ padding: '1px 8px', borderRadius: 10, background: 'var(--color-hl)', color: 'var(--color-ink-3)' }}>{c} · {t('cachedReused')}</span>
          ))}
        </div>
      )}
      {job.queue.length > 1 && (
        <div className="mut" style={{ fontSize: 12.5 }}>{t('runAll')}: {job.queue.map((x) => stepNo(x)).join(' → ')}</div>
      )}
      <span className="sr-only">{p.name}</span>
    </div>
  );
}

function NeedRef() {
  const { s, t } = useApp();
  const tj = s.toolJobs.ref;
  return (
    <div className="note">
      <b>{t('needRef')}</b>
      <span className="mut">{t('needRefD')}</span>
      <div className="flex flex-wrap items-center gap-2.5" style={{ paddingTop: 6 }}>
        {tj ? (
          <>
            <span className="st running"><i />{tj.phase ? t(`phase_${tj.phase}`) : t('installing')}</span>
            <Bar pct={tj.fraction * 100} width={180} />
            <span className="mut">{pctText(tj.fraction)}</span>
            <button className="btn q" onClick={() => void store.cancelToolJob('ref')}>{t('cancel')}</button>
          </>
        ) : (
          <>
            <button className="btn p" onClick={() => void store.installTool('ref')}>{t('installRef')}</button>
            <button className="btn q" onClick={() => store.set({ dialog: { kind: 'prefs', tab: 'components' } })}>{t('openComponents')}</button>
          </>
        )}
      </div>
    </div>
  );
}

/** Status messages and the inputs of steps 01–02, between the metrics and the result tabs. */
function StepInputs({ p, step, onLog }: { p: Project; step: StepId; onLog: () => void }) {
  const { s, t } = useApp();
  const st = store.stepStatus(p, step);
  const idx = STEP_IDS.indexOf(step);
  const rec = p.steps[step];
  const needRef = store.needsRef(step) && !store.tool('ref')?.installed;
  const noMsi = !store.tool('msi')?.installed;
  const imp = s.imports[p.id];
  const { reference, comparison } = p.params.s2;
  const regionsOk = !!p.labels && !!reference && !!comparison && reference !== comparison;
  const errMsg = st === 'failed' ? errorLine(s.job?.projectId === p.id ? s.jobLog : rec?.lastRun ? (s.runLogs[rec.lastRun] ?? []) : []) : null;

  let note: string | null = null;
  let fix: { label: string; run: () => void } | null = null;
  if (st === 'running' || st === 'failed' || st === 'insufficient') note = null;
  else if (noMsi) { note = t('ntTool'); fix = { label: t('openComponents'), run: () => store.set({ dialog: { kind: 'prefs', tab: 'components' } }) }; }
  else if (needRef) note = null;
  else if (st === 'off') note = t('ntOff');
  else if (st === 'stopped') note = t('ntStopped');
  else if (step === 's1') note = p.data ? (st === 'done' ? t('ntDone') : st === 'stale' ? t('ntStale') : t('ntReady')) : t('ntNeedData');
  else if (!p.labels) { note = t('ntNeedLabels'); fix = { label: t('importLabels'), run: () => void store.importLabels() }; }
  else if (!regionsOk) note = t('sameRegion');
  else if (st === 'blocked') note = s.job?.projectId === p.id ? t('lg_blocked') : t('ntWait', { n: stepNo(STEP_IDS[idx - 1]) });
  else if (st === 'stale') note = t('ntStale');
  else if (st === 'done') note = (step === 's2' || step === 's3' ? `${t('ntRegions', { a: reference, b: comparison })} ` : '') + t('ntDone');
  else note = (step === 's2' || step === 's3' ? `${t('ntRegions', { a: reference, b: comparison })} ` : '') + t('ntReady');

  return (
    <div className="step-inputs">
      {st === 'running' && s.job && <RunningBox p={p} step={step} />}
      {st === 'failed' && (
        <div className="alert" role="alert">
          <b style={{ color: 'var(--color-err)' }}>{t('ntFailed', { n: t(step) })}</b>
          <span>{errMsg ?? t('errFallback')}</span>
          <span className="mut">{t('ntFailedD')}{rec?.exit != null ? ` · ${t('exitCode')} ${rec.exit}` : ''}</span>
          <div className="flex flex-wrap gap-2" style={{ paddingTop: 6 }}>
            <button className="btn" disabled={!!store.blocker(p, step)} onClick={() => void store.runSteps([step])}>{t('rerunStep')}</button>
            <button className="btn q" onClick={() => store.copy(`${t(step)} · run ${rec?.lastRun ?? ''} · exit ${rec?.exit ?? ''}
ERROR: ${errMsg ?? ''}`)}>{t('copyError')}</button>
            <button className="btn q" onClick={onLog}>{t('viewLog')}</button>
          </div>
        </div>
      )}
      {(st === 'insufficient' || st === 'done' || st === 'stale') && <ManifestNotes p={p} step={step} />}
      {needRef && st !== 'running' && <NeedRef />}
      {note && (
        <div className="msg">
          <span>{note}</span>
          <span style={{ flex: '1 1 auto' }} />
          {fix && <button className="btn" onClick={fix.run}>{fix.label}</button>}
        </div>
      )}

      {step === 's1' && (
        <div className="flex flex-wrap gap-5" style={{ padding: '0 21px 18px' }}>
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); void store.addData(); }}
            className="flex flex-col items-center justify-center gap-2.5"
            style={{ flex: '1 1 260px', minHeight: 130, padding: 12, border: '1px dashed var(--color-bd2)', borderRadius: 10, color: 'var(--color-mute)', textAlign: 'center' }}
          >
            {imp ? (
              <>
                <span>{t('importing', { p: Math.round((imp.copied / Math.max(1, imp.total)) * 100) })}</span>
                <Bar pct={(imp.copied / Math.max(1, imp.total)) * 100} width={200} />
              </>
            ) : (
              <>
                <span>{t('dropHere')}</span>
                <button className="btn" disabled={!!s.job} onClick={() => void store.addData()}>{t('addData')}…</button>
              </>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1" style={{ flex: '1 1 260px' }}>
            <div className="flex gap-2.5"><span className="mut" style={{ fontSize: 12 }}>{t('dataInProject')}</span><span style={{ flex: '1 1 auto' }} /><span className="mut" style={{ fontSize: 12 }}>{t('nFiles', { n: p.data?.files.length ?? 0 })}</span></div>
            <div style={{ maxHeight: 150, overflow: 'auto', borderTop: '1px solid var(--color-hov)' }}>
              {(p.data?.files ?? []).map((f) => (
                <div key={f} className="flex gap-2.5" style={{ padding: '7px 0', borderBottom: '1px solid var(--color-hov)', fontSize: 12.5 }}>
                  <span className="ell" style={{ flex: '1 1 auto' }}>{f.replace(/^data\//, '')}</span>
                  <span className="mut">{f.split('.').pop()}</span>
                </div>
              ))}
            </div>
            {!p.data && <span className="mut">{t('noDataYet')}</span>}
          </div>
        </div>
      )}

      {step === 's2' && (
        <div>
          <div className="flex flex-wrap items-center gap-2.5" style={{ padding: '0 21px 12px' }}>
            <button className="btn" disabled={!p.data || (!!s.job && s.job.projectId === p.id)} onClick={() => void store.importLabels()}>{t('importLabels')}</button>
            {p.labels && <span className="mut" style={{ fontSize: 12.5 }}>{t('labelsFile', { f: p.labels.file.replace(/^data\//, '') })}</span>}
          </div>
          {p.labels ? (
            <>
              <div className="tr th" style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1.2fr)', borderTop: '1px solid var(--color-line-2)' }}><span>{t('cRegion')}</span><span>{t('cPixels')}</span><span>{t('cRole')}</span></div>
              {p.labels.regions.map((r) => {
                const role = r.name === reference ? ['done', t('roleRef')] : r.name === comparison ? ['running', t('roleCmp')] : ['off', t('roleExcl')];
                return (
                  <div key={r.name} className="tr" style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1.2fr)' }}>
                    <b className="ell">{r.name}</b>
                    <span className="mut">{r.pixels.toLocaleString()}</span>
                    <Status status={role[0]} label={role[1]} />
                  </div>
                );
              })}
            </>
          ) : (
            <div className="mut" style={{ padding: '8px 18px 22px' }}>{t('noLabels')}</div>
          )}
        </div>
      )}
    </div>
  );
}

/** Project picker shown when no project is open: "+ New project" then one card per project. */
function ProjectPicker() {
  const { s, t } = useApp();
  const rows = [...s.projects].sort((a, b) => (b.modified ?? b.created ?? '').localeCompare(a.modified ?? a.created ?? ''));
  return (
    <>
      <PageHead eyebrow={t('ebWorkflow')} title={t('workflow')} />
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))' }}>
        <button className="tcard newcard" onClick={() => store.set({ dialog: { kind: 'new' } })}>
          <span className="tile-ic"><Plus /></span>
          <h3>{t('newProject')}</h3>
        </button>
        {rows.map((p) => {
          const done = STEP_IDS.filter((id) => p.steps[id]?.status === 'done').length;
          return (
            <button key={p.id} className="tcard" onClick={() => store.openProject(p.id, 'workflow')}>
              <div className="pthumb" aria-hidden="true">
                {STEP_IDS.map((id) => {
                  const st = store.stepStatus(p, id);
                  return <i key={id} className={st === 'done' ? 'done' : st === 'failed' ? 'bad' : st === 'running' ? 'run' : ''} />;
                })}
              </div>
              <h3 className="ell" style={{ maxWidth: '100%' }}>{p.name}</h3>
              <p>{t('modifiedAt', { d: fmtDate(p.modified ?? p.created) })} · {t('stepsDone', { a: done, b: 6 })}</p>
            </button>
          );
        })}
      </div>
    </>
  );
}

/** Project title with a switch menu. */
function ProjectSwitch({ p }: { p: Project }) {
  const { s, t } = useApp();
  return (
    <div style={{ position: 'relative' }}>
      <button className="pswitch" aria-haspopup="menu" aria-expanded={s.projMenu} title={t('switchProject')} onClick={() => store.set({ projMenu: !s.projMenu })}>
        <span className="ell">{p.name}</span>
        <ChevronDown />
      </button>
      {s.projMenu && (
        <>
          <button aria-label={t('close')} onClick={() => store.set({ projMenu: false })} style={{ position: 'fixed', inset: 0, border: 0, background: 'transparent', cursor: 'default', zIndex: 29 }} />
          <div role="menu" className="menu" style={{ top: 44, left: 0 }}>
            {s.projects.map((x) => (
              <button key={x.id} className="mi" role="menuitem" onClick={() => { store.set({ projMenu: false }); store.openProject(x.id); }}>
                <span className="ell" style={{ flex: '1 1 auto' }}>{x.name}</span>
                {x.id === p.id && <Check style={{ width: 14, height: 14 }} />}
              </button>
            ))}
            <div style={{ height: 1, background: 'var(--color-line-2)', margin: '6px 0' }} />
            <button className="mi" role="menuitem" onClick={() => store.set({ dialog: { kind: 'new' }, projMenu: false })}><Plus style={{ width: 14, height: 14 }} />{t('newProject')}</button>
            <button className="mi" role="menuitem" onClick={() => store.closeProject()}><LayoutGrid style={{ width: 14, height: 14 }} />{t('allProjects')}</button>
          </div>
        </>
      )}
    </div>
  );
}

const STEP_ICON: Record<string, ReactNode> = {
  done: <Check />, failed: <X />, running: <Loader2 className="spin" />, insufficient: <Check />, stale: <RotateCcw />,
};

/** Vertical stepper 1 → 6 with Run all and the full script at the bottom. */
function Stepper({ p, step }: { p: Project; step: StepId }) {
  const { s, t } = useApp();
  const locked = !!s.job && s.job.projectId === p.id;
  const runAllList = store.runAllList(p);
  const allBlocker = runAllList.length ? store.blocker(p, runAllList[0], { allowBlocked: true }) : 'nothing';
  const mac = s.env?.platform === 'darwin';
  const [busy, setBusy] = useState(false);
  const fullScript = async () => {
    setBusy(true);
    try {
      const sc = await api.PipelineScript(p.id);
      await store.saveText(sc.name, sc.code);
    } catch (e) {
      store.fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <nav className="stepper" aria-label={t('runPlan')}>
      <ol>
        {STEP_IDS.map((id, i) => {
          const st = store.stepStatus(p, id);
          const cls = st === 'done' || st === 'insufficient' ? 'done' : st === 'running' ? 'run' : st === 'failed' ? 'bad' : st === 'stale' ? 'stale' : st === 'off' ? 'off' : '';
          return (
            <li key={id} className={`${cls} ${id === step ? 'on' : ''}`}>
              <button className="sbtn" aria-current={id === step ? 'step' : undefined} onClick={() => store.selectStep(id)}>
                <span className="node">{STEP_ICON[st] ?? i + 1}</span>
                <span className="min-w-0">
                  <b className="ell">{t(id)}</b>
                  <small>{st === 'running' && s.job ? `${t('st_running')} · ${Math.round(s.job.fraction * 100)}%` : t(`st_${st}` as 'st_done')}</small>
                </span>
              </button>
              <label className="inplan" title={t('inPlan')}>
                <input type="checkbox" aria-label={`${t('inPlan')} · ${t(id)}`} checked={p.plan.includes(id)} disabled={locked} onChange={() => void store.togglePlan(id)} />
              </label>
            </li>
          );
        })}
      </ol>
      <div className="stepper-foot">
        {s.job && s.job.projectId === p.id ? (
          <button className="btn" onClick={() => void store.stopRun()}><Square />{t('stop')}</button>
        ) : (
          <button className="btn" disabled={!!allBlocker} title={allBlocker && allBlocker !== 'busy' && allBlocker !== 'nothing' ? allBlocker : `${t('runAll')} (${mac ? '⇧⌘R' : 'Ctrl F5'})`} onClick={() => void store.runAll()}><Play />{t('runAll')}</button>
        )}
        <button className="btn" disabled={busy || !p.data} title={p.data ? t('dlPipelineT') : t('ntNeedData')} onClick={() => void fullScript()}><FileDown />pipeline.R</button>
      </div>
    </nav>
  );
}

/** R Code tab: the script for the step, regenerated whenever the parameters or the last run change. */
function StepCode({ p, step }: { p: Project; step: StepId }) {
  const { t } = useApp();
  const [sc, setSc] = useState<{ key: string; script?: Script; error?: string } | null>(null);
  const rec = p.steps[step];
  const key = `${p.id}|${step}|${rec?.status ?? ''}|${rec?.lastRun ?? ''}|${JSON.stringify(p.params)}|${p.data?.files.join(',') ?? ''}|${p.labels?.file ?? ''}`;
  useEffect(() => {
    let live = true;
    api.StepScript(p.id, step)
      .then((script) => live && setSc({ key, script }))
      .catch((e) => live && setSc({ key, error: toApiError(e).message }));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sc || sc.key !== key) return <div className="mut" style={{ padding: 20 }}>{t('loading')}</div>;
  if (sc.error) return <div className="mut" style={{ padding: 20 }}>{sc.error}</div>;
  const s = sc.script!;
  return <RCode code={s.code} name={s.name} note={s.source === 'run' ? t('codeFromRun', { r: rec?.lastRun ?? '' }) : t('codeDraft')} />;
}

/** Collapsible block under the tabs (results, log). */
function Fold({ title, open, onToggle, extra, children }: { title: string; open: boolean; onToggle: () => void; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="fold">
      <button className="fold-h" aria-expanded={open} onClick={onToggle}>
        <ChevronRight className={open ? 'rot' : ''} />
        <b>{title}</b>
        <span style={{ flex: '1 1 auto' }} />
        {extra}
      </button>
      {open && <div className="fold-b">{children}</div>}
    </section>
  );
}

/** Workflow: picker when no project is open, otherwise stepper + step detail. */
export function Workflow() {
  const { s, t } = useApp();
  const p = store.current;
  const step = store.selectedStep();
  const lastRun = p?.steps[step]?.lastRun;
  const [tab, setTab] = useState<'params' | 'code'>('params');
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [openRes, setOpenRes] = useState(true);
  const [openLog, setOpenLog] = useState(false);
  useEffect(() => {
    if (lastRun) void store.loadRunLog(lastRun);
  }, [lastRun]);

  if (!p) return <ProjectPicker />;

  const job = s.job && s.job.projectId === p.id ? s.job : null;
  const st = store.stepStatus(p, step);
  const ran = ['done', 'insufficient'].includes(st);
  const ekey = `${p.id}:${step}`;
  const readOnly = ran && !editing[ekey];
  const runBlocker = store.blocker(p, step);
  const isDone = ['done', 'stale', 'failed', 'insufficient', 'stopped'].includes(st);
  const stale = s.staleWarn[p.id] && STEP_IDS.some((id) => p.steps[id]?.status === 'stale');
  const logLines = job ? s.jobLog : lastRun ? (s.runLogs[lastRun] ?? []) : [];
  const mac = s.env?.platform === 'darwin';

  return (
    <>
      <div className="wf-head">
        <ProjectSwitch p={p} />
        <span style={{ flex: '1 1 auto' }} />
        <button className="ibtn" title={t('projectFolderT')} aria-label={t('projectFolderT')} onClick={() => void store.openProjectFolder(p.id)}><FolderOpen /></button>
      </div>

      {stale && (
        <div className="note" style={{ margin: 0, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }} role="status">
          <span style={{ flex: '1 1 300px' }}>{t('staleWarn')}</span>
          <button className="btn" disabled={!!s.job || !!store.blocker(p, 's1')} onClick={() => void store.runAll(true)}>{t('rerunFrom01')}</button>
        </div>
      )}

      <div className="wf-layout">
        <Stepper p={p} step={step} />
        <section className="wf-detail" aria-label={t(step)}>
          <div className="wf-detail-h">
            <div className="min-w-0">
              <div className="eyebrow">{t('step')} {stepNo(step)}</div>
              <h1>{t(step)}<Status status={st} t={t} /></h1>
            </div>
            <button className="btn p" disabled={!!runBlocker} title={runBlocker && runBlocker !== 'busy' ? runBlocker : mac ? '⌘R' : 'F5'} onClick={() => void store.runSteps([step])}>
              <Play />{st === 'running' ? t('st_running') : isDone ? t('rerunStep') : t('runStep')}
            </button>
          </div>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'params'} className={tab === 'params' ? 'chosen' : ''} onClick={() => setTab('params')}>{t('parameters')}</button>
            <button role="tab" aria-selected={tab === 'code'} className={tab === 'code' ? 'chosen' : ''} onClick={() => setTab('code')}>{t('rCode')}</button>
            <span className="tabs-spacer" />
            {tab === 'params' && ran && (
              readOnly ? (
                <button className="ibtn" title={t('editParams')} aria-label={t('editParams')} disabled={!!job} onClick={() => setEditing((e) => ({ ...e, [ekey]: true }))}><Pencil /></button>
              ) : (
                <button className="ibtn" title={t('lockParams')} aria-label={t('lockParams')} onClick={() => setEditing((e) => ({ ...e, [ekey]: false }))}><Lock /></button>
              )
            )}
          </div>
          {tab === 'params' ? (
            <div className="wf-tab">
              <StepInputs p={p} step={step} onLog={() => setOpenLog(true)} />
              <ParamFields p={p} step={step} readOnly={readOnly} />
            </div>
          ) : (
            <div className="wf-tab code"><StepCode p={p} step={step} /></div>
          )}
          <Fold title={t('results')} open={openRes} onToggle={() => setOpenRes(!openRes)}>
            <StepResult p={p} step={step} />
          </Fold>
          <Fold title={t('log')} open={openLog} onToggle={() => setOpenLog(!openLog)} extra={<span className="mut" style={{ fontSize: 12 }}>{t('logLines', { n: logLines.length })}</span>}>
            <LogPanel lines={logLines} t={t} bare path={s.settings.advanced && (job || lastRun) ? `runs/${lastRun ?? '[run-id]'}/run.log` : undefined} />
          </Fold>
        </section>
      </div>
    </>
  );
}
