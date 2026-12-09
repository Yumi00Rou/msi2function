import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, BarChart3, Check, ChevronDown, ChevronRight, FileCode2, FolderOpen, LayoutGrid, Loader2, Lock, Pencil, Play, Plus, RotateCcw, Square } from 'lucide-react';
import type { TKey } from '../../i18n';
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

/** Step 01 "Use demo data": a small menu with the two bundled demos (copied into the project). */
function DemoButton({ disabled }: { disabled: boolean }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: 'relative' }}>
      <button className="btn q" disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{t('useDemoData')}<ChevronDown /></button>
      {open && (
        <>
          <button aria-label={t('close')} onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, border: 0, background: 'transparent', cursor: 'default', zIndex: 29 }} />
          <div role="menu" className="menu" style={{ top: 38, left: 0, width: 220 }}>
            <button className="mi" role="menuitem" onClick={() => { setOpen(false); void store.useDemoData('neg'); }}>{t('startDemoNeg')}</button>
            <button className="mi" role="menuitem" onClick={() => { setOpen(false); void store.useDemoData('pos'); }}>{t('startDemoPos')}</button>
          </div>
        </>
      )}
    </span>
  );
}

/** Status messages and the inputs of steps 01–02, between the metrics and the result tabs. */
function StepInputs({ p, step, onLog }: { p: Project; step: StepId; onLog: () => void }) {
  const { s, t } = useApp();
  const st = store.stepStatus(p, step);
  const rec = p.steps[step];
  const needRef = store.needsRef(step) && !store.tool('ref')?.installed;
  const noMsi = !store.tool('msi')?.installed;
  const imp = s.imports[p.id];
  const { reference, comparison } = p.params.s2;
  const errMsg = st === 'failed' ? errorLine(s.job?.projectId === p.id ? s.jobLog : rec?.lastRun ? (s.runLogs[rec.lastRun] ?? []) : []) : null;

  // Only notes that need an action stay; why a step cannot run is the Run button's tooltip.
  let note: string | null = null;
  let fix: { label: string; run: () => void } | null = null;
  if (st === 'running' || st === 'failed' || st === 'insufficient' || needRef) note = null;
  else if (noMsi) { note = t('ntTool'); fix = { label: t('openComponents'), run: () => store.set({ dialog: { kind: 'prefs', tab: 'components' } }) }; }
  else if (step !== 's1' && p.data && !p.labels) { note = t('ntNeedLabels'); fix = { label: t('importLabels'), run: () => void store.importLabels() }; }
  else if (st === 'stale') note = t('ntStale');

  return (
    <div className="step-inputs">
      {st === 'running' && s.job && <RunningBox p={p} step={step} />}
      {st === 'failed' && (
        <div className="alert" role="alert">
          <b style={{ color: 'var(--color-err)' }}>{t('ntFailed', { n: t(step) })}</b>
          <span>{errMsg ?? t('errFallback')}</span>
          <div className="flex flex-wrap gap-2" style={{ paddingTop: 6 }}>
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
                <span className="flex flex-wrap items-center justify-center gap-2">
                  <button className="btn" disabled={!!s.job} onClick={() => void store.addData()}>{t('addData')}…</button>
                  <DemoButton disabled={!!s.job} />
                </span>
              </>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1" style={{ flex: '1 1 260px' }}>
            <div className="flex gap-2.5"><span className="mut" style={{ fontSize: 12 }}>{t('dataInProject')}</span><span style={{ flex: '1 1 auto' }} /><span className="mut" style={{ fontSize: 12 }}>{(p.data?.files.length ?? 0) === 1 ? t('nFile1') : t('nFiles', { n: p.data?.files.length ?? 0 })}</span></div>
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
              <h3 className="ell" style={{ maxWidth: '100%' }} title={p.name}>{p.name}</h3>
              {s.job?.projectId === p.id && <span className="st running" style={{ position: 'absolute', top: 22, right: 22 }}><i />{t('st_running')}</span>}
              <p>{t('modifiedAt', { d: fmtDate(p.modified ?? p.created) })} · {t('stepsDone', { a: done, b: 6 })}</p>
            </button>
          );
        })}
      </div>
    </>
  );
}

/** Project title with a switch menu; each entry shows when it was last modified. */
function ProjectSwitch({ p }: { p: Project }) {
  const { s, t } = useApp();
  return (
    <div style={{ position: 'relative', minWidth: 0 }}>
      <button className="pswitch" aria-haspopup="menu" aria-expanded={s.projMenu} title={p.name} onClick={() => store.set({ projMenu: !s.projMenu })}>
        <span className="ell">{p.name}</span>
        <ChevronDown />
      </button>
      {s.projMenu && (
        <>
          <button aria-label={t('close')} onClick={() => store.set({ projMenu: false })} style={{ position: 'fixed', inset: 0, border: 0, background: 'transparent', cursor: 'default', zIndex: 29 }} />
          <div role="menu" className="menu" style={{ top: 46, left: 0, width: 320 }}>
            {[...s.projects].sort((a, b) => (b.modified ?? b.created).localeCompare(a.modified ?? a.created)).map((x) => (
              <button key={x.id} className="mi two" role="menuitem" title={x.name} onClick={() => { store.set({ projMenu: false }); store.openProject(x.id); }}>
                <span className="min-w-0" style={{ flex: '1 1 auto' }}>
                  <span className="ell" style={{ display: 'block' }}>{x.name}</span>
                  <small>{t('modifiedAt', { d: fmtDate(x.modified ?? x.created) })}</small>
                </span>
                {x.id === p.id && <Check style={{ width: 14, height: 14, flex: 'none' }} />}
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

/** Visual state of a step in the flow bar (colour plus icon, never colour alone). */
function flowState(st: string): { cls: string; icon: ReactNode | null; key: TKey } {
  switch (st) {
    case 'done': return { cls: 'done', icon: <Check />, key: 'st_done' };
    case 'insufficient': return { cls: 'done', icon: <Check />, key: 'st_insufficient' };
    case 'failed': return { cls: 'bad', icon: <AlertTriangle />, key: 'st_failed' };
    case 'running': return { cls: 'run', icon: <Loader2 className="spin" />, key: 'st_running' };
    case 'ready': return { cls: 'ready', icon: null, key: 'st_ready' };
    case 'stale': return { cls: 'ready', icon: <RotateCcw />, key: 'st_stale' };
    case 'stopped': return { cls: 'wait', icon: null, key: 'st_stopped' };
    default: return { cls: 'wait', icon: null, key: 'flowWaiting' };
  }
}

/** Horizontal flow: six nodes joined by arrows; click any node to open it. */
function FlowBar({ p, step }: { p: Project; step: StepId }) {
  const { s, t } = useApp();
  return (
    <nav className="flowbar" aria-label={t('workflow')}>
      <ol>
        {STEP_IDS.map((id, i) => {
          const st = store.stepStatus(p, id);
          const f = flowState(st);
          const label = st === 'running' && s.job ? `${t('st_running')} ${Math.round(s.job.fraction * 100)}%` : t(f.key);
          return (
            <li key={id} className={`${f.cls} ${id === step ? 'on' : ''}`}>
              <button aria-current={id === step ? 'step' : undefined} title={`${stepNo(id)} ${t(id)} · ${label}`} onClick={() => store.selectStep(id)}>
                <span className="node">{f.icon ?? i + 1}</span>
                <b className="ell">{t(id)}</b>
                <small className="ell">{label}</small>
              </button>
              {i < STEP_IDS.length - 1 && <span className="link" aria-hidden="true"><ArrowRight /></span>}
            </li>
          );
        })}
      </ol>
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

/** Workflow: picker when no project is open, otherwise top row, flow bar and step detail. */
export function Workflow() {
  const { s, t } = useApp();
  const p = store.current;
  const step = store.selectedStep();
  const lastRun = p?.steps[step]?.lastRun;
  const [tab, setTab] = useState<'params' | 'code'>('params');
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [resOpen, setResOpen] = useState<Record<string, boolean>>({});
  const [openLog, setOpenLog] = useState(false);
  const [dl, setDl] = useState(false);
  useEffect(() => {
    if (lastRun) void store.loadRunLog(lastRun);
  }, [lastRun]);

  if (!p || !s.wfProject) return <ProjectPicker />;

  const job = s.job && s.job.projectId === p.id ? s.job : null;
  const st = store.stepStatus(p, step);
  const ran = ['done', 'insufficient'].includes(st);
  const hasResult = ['done', 'insufficient', 'stale'].includes(p.steps[step]?.status ?? '');
  const ekey = `${p.id}:${step}`;
  const readOnly = ran && !editing[ekey];
  const runBlocker = store.blocker(p, step);
  const isDone = ['done', 'stale', 'failed', 'insufficient', 'stopped'].includes(st);
  const stale = s.staleWarn[p.id] && STEP_IDS.some((id) => p.steps[id]?.status === 'stale');
  const logLines = job ? s.jobLog : lastRun ? (s.runLogs[lastRun] ?? []) : [];
  const mac = s.env?.platform === 'darwin';
  const allList = STEP_IDS.filter((id) => p.steps[id]?.status !== 'done');
  const allBlocker = allList.length ? store.blocker(p, allList[0], { allowBlocked: true }) : t('allDone');
  const openRes = resOpen[ekey] ?? hasResult;
  const fullScript = async () => {
    setDl(true);
    try {
      const sc = await api.PipelineScript(p.id);
      await store.saveText(sc.name, sc.code);
    } catch (e) {
      store.fail(e);
    } finally {
      setDl(false);
    }
  };

  return (
    <>
      <div className="wf-head">
        <ProjectSwitch p={p} />
        <span style={{ flex: '1 1 auto' }} />
        <button className="ibtn" title={t('projectFolderT')} aria-label={t('projectFolderT')} onClick={() => void store.openProjectFolder(p.id)}><FolderOpen /></button>
        {job ? (
          <button className="btn" onClick={() => void store.stopRun()}><Square />{t('stop')}</button>
        ) : (
          <button className="btn" disabled={!!allBlocker} title={allBlocker && allBlocker !== 'busy' ? allBlocker : `${t('runAll')} (${mac ? '⇧⌘R' : 'Ctrl F5'})`} onClick={() => void store.runAll()}><Play />{t('runAll')}</button>
        )}
        <button className="ibtn" disabled={dl || !p.data} title={p.data ? t('dlPipelineT') : t('ntNeedData')} aria-label={t('dlPipelineT')} onClick={() => void fullScript()}><FileCode2 /></button>
      </div>

      <FlowBar p={p} step={step} />

      {stale && (
        <div className="note" style={{ margin: 0, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }} role="status">
          <span style={{ flex: '1 1 300px' }}>{t('staleWarn')}</span>
          <button className="btn" disabled={!!s.job || !!store.blocker(p, 's1')} onClick={() => void store.runAll(true)}>{t('rerunFrom01')}</button>
        </div>
      )}

      <section className="wf-detail" aria-label={t(step)}>
        <div className="wf-detail-h">
          <div className="min-w-0">
            <div className="eyebrow">{t('step')} {stepNo(step)}</div>
            <h1>{t(step)}<Status status={st} t={t} /></h1>
          </div>
          <span title={runBlocker && runBlocker !== 'busy' ? runBlocker : mac ? '⌘R' : 'F5'}>
            <button className="btn p" disabled={!!runBlocker} onClick={() => void store.runSteps([step])}>
              <Play />{st === 'running' ? t('st_running') : isDone ? t('rerunStep') : t('runStep')}
            </button>
          </span>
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
        <Fold title={t('results')} open={openRes} onToggle={() => setResOpen((r) => ({ ...r, [ekey]: !openRes }))}>
          {hasResult || st === 'running' ? <StepResult p={p} step={step} /> : <div className="res-empty" aria-label={t('results')}><BarChart3 /></div>}
        </Fold>
        <Fold title={t('log')} open={openLog} onToggle={() => setOpenLog(!openLog)} extra={<span className="mut" style={{ fontSize: 12 }}>{t('logLines', { n: logLines.length })}</span>}>
          <LogPanel lines={logLines} t={t} bare path={s.settings.advanced && (job || lastRun) ? `runs/${lastRun ?? '[run-id]'}/run.log` : undefined} />
        </Fold>
      </section>
    </>
  );
}
