import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowRight, Check, Database, FolderOpen, FolderPlus, Play, Square, SlidersHorizontal, Terminal } from 'lucide-react';
import { STEP_IDS, STEP_STAGES, type Project, type StepId } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Bar, PageHead, Status, fmtBytes, pctText, stepNo } from '../../components/ui';
import { LogPanel } from '../../components/LogPanel';
import { ParamPanel } from './ParamPanel';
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
            <button className="btn q" onClick={() => { store.set({ toolPick: 'ref' }); store.go('tools'); }}>{t('openTools')}</button>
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
  else if (noMsi) { note = t('ntTool'); fix = { label: t('openTools'), run: () => { store.set({ toolPick: 'msi' }); store.go('tools'); } }; }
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
              <div className="mut" style={{ padding: '12px 18px 8px', fontSize: 12.5 }}>{t('regionsHint')}</div>
            </>
          ) : (
            <div className="mut" style={{ padding: '8px 18px 22px' }}>{t('noLabels')}</div>
          )}
        </div>
      )}
    </div>
  );
}

const PANEL_MIN = 280;
const PANEL_MAX = 520;
const readPref = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const writePref = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

/** Drag handle between the results and the settings panel (TidyMass PanelResize). */
function PanelResize({ width, onChange }: { width: number; onChange: (n: number) => void }) {
  const { t } = useApp();
  const clamp = (n: number) => Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(n)));
  return (
    <div
      className="panel-resize"
      role="separator"
      aria-label={t('resizeSettings')}
      aria-orientation="vertical"
      aria-valuemin={PANEL_MIN}
      aria-valuemax={PANEL_MAX}
      aria-valuenow={width}
      tabIndex={0}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        onChange(e.key === 'Home' ? PANEL_MIN : e.key === 'End' ? PANEL_MAX : clamp(width + (e.key === 'ArrowLeft' ? 20 : -20)));
      }}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        onChange(clamp(e.currentTarget.parentElement!.getBoundingClientRect().right - e.clientX));
      }}
      onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
    >
      <span />
    </div>
  );
}

const LEGEND = ['ready', 'running', 'done', 'insufficient', 'stale', 'blocked', 'failed', 'stopped', 'off'] as const;

/** Guide strip: the six steps as pills (with their Run-all tick boxes) and "Continue to". */
function WorkflowGuide({ p, step }: { p: Project; step: StepId }) {
  const { s, t } = useApp();
  const locked = !!s.job && s.job.projectId === p.id;
  const idx = STEP_IDS.indexOf(step);
  const next = idx < STEP_IDS.length - 1 && ['done', 'insufficient'].includes(store.stepStatus(p, step)) ? STEP_IDS[idx + 1] : null;
  return (
    <>
      <section className="wf-guide" aria-label={t('runPlan')}>
        <div>
          <strong>{t('wfName')}</strong>
          <p>{t('runPlanHint')}</p>
        </div>
        <div className="analysis-actions">
          {next && <button className="btn sm" onClick={() => store.selectStep(next)}>{t('continueTo', { s: t(next) })}<ArrowRight /></button>}
          <button className="tbtn" style={{ fontSize: 13 }} aria-expanded={s.legend} onClick={() => store.set({ legend: !s.legend })}>{t('statusKey')}</button>
        </div>
        <div className="wf-progress">
          {STEP_IDS.map((id, i) => {
            const st = store.stepStatus(p, id);
            const cls = st === 'done' ? 'done' : st === 'running' ? 'running' : st === 'failed' ? 'failed' : '';
            return (
              <span key={id} className={`wf-pill ${cls} ${id === step ? 'chosen' : ''} ${st === 'off' ? 'off' : ''}`}>
                <button aria-current={id === step ? 'step' : undefined} title={t(`st_${st}` as 'st_done')} onClick={() => store.selectStep(id)}>
                  <span className="n">{st === 'done' ? <Check /> : i + 1}</span>
                  {t(id)}
                </button>
                <label title={t('inPlan')}>
                  <input type="checkbox" aria-label={`${t('inPlan')} · ${t(id)}`} checked={p.plan.includes(id)} disabled={locked} onChange={() => void store.togglePlan(id)} />
                </label>
              </span>
            );
          })}
        </div>
      </section>
      {s.legend && (
        <div className="card grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '10px 24px', padding: '16px 18px' }}>
          {LEGEND.map((k) => (
            <span key={k} className="flex gap-2.5">
              <Status status={k} t={t} style={{ width: 120 }} />
              <span className="mut">{t(`lg_${k}`)}</span>
            </span>
          ))}
        </div>
      )}
    </>
  );
}

/** Workflow page in the TidyMass analysis layout: guide strip, step heading,
 *  results panel (dataset bar, metrics, tabs) beside a resizable settings panel, task bar. */
export function Workflow() {
  const { s, t } = useApp();
  const p = store.current;
  const mac = s.env?.platform === 'darwin';
  const step = store.selectedStep();
  const lastRun = p?.steps[step]?.lastRun;
  const [showLog, setShowLog] = useState(false);
  const [collapsed, setCollapsed] = useState(() => readPref('m2f.wf.collapsed', '0') === '1');
  const [width, setWidth] = useState(() => Math.min(PANEL_MAX, Math.max(PANEL_MIN, Number(readPref('m2f.wf.width', '320')) || 320)));
  useEffect(() => {
    if (lastRun) void store.loadRunLog(lastRun);
  }, [lastRun]);
  const toggle = () => { writePref('m2f.wf.collapsed', collapsed ? '0' : '1'); setCollapsed(!collapsed); };
  const resize = (n: number) => { setWidth(n); writePref('m2f.wf.width', String(n)); };

  if (!p) {
    return (
      <>
        <PageHead eyebrow={t('ebWorkflow')} title={t('workflow')} sub={t('noProjectD')} />
        <section className="card flex flex-col items-start gap-2.5" style={{ padding: '40px 32px' }}>
          <span style={{ fontSize: 18, fontWeight: 'bold' }}>{t('noProjectT')}</span>
          <p className="sub" style={{ margin: 0 }}>{t('noProjectD')}</p>
          <div className="flex gap-2" style={{ paddingTop: 6 }}>
            <button className="btn p" onClick={() => store.set({ dialog: { kind: 'new' } })}>{t('newProject')}</button>
            <button className="btn" onClick={() => store.set({ dialog: { kind: 'folder' } })}>{t('openFolder')}</button>
          </div>
        </section>
      </>
    );
  }

  const job = s.job && s.job.projectId === p.id ? s.job : null;
  const doneN = STEP_IDS.filter((id) => p.steps[id]?.status === 'done').length;
  const runAllList = store.runAllList(p);
  const st = store.stepStatus(p, step);
  const allBlocker = runAllList.length ? store.blocker(p, runAllList[0], { allowBlocked: true }) : 'nothing';
  const stale = s.staleWarn[p.id] && STEP_IDS.some((id) => p.steps[id]?.status === 'stale');
  const logLines = job ? s.jobLog : lastRun ? (s.runLogs[lastRun] ?? []) : [];
  const msiOk = !!store.tool('msi')?.installed;
  const regions = p.labels?.regions ?? [];
  const pixels = regions.reduce((a, r) => a + r.pixels, 0);
  const { reference, comparison } = p.params.s2;
  const dataLine = p.data
    ? [p.data.files.map((f) => f.replace(/^data\//, '')).join(', '), p.data.format === 'imzml' ? 'imzML' : 'CSV', reference && comparison ? `${comparison} / ${reference}` : ''].filter(Boolean).join(' · ')
    : t('dsNone');

  return (
    <>
      <WorkflowGuide p={p} step={step} />

      {stale && (
        <div className="note" style={{ margin: 0, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, borderColor: 'var(--color-bd2)' }} role="status">
          <span className="st stale"><i /></span>
          <span style={{ flex: '1 1 300px' }}>{t('staleWarn')}</span>
          <button className="btn" disabled={!!s.job || !!store.blocker(p, 's1')} onClick={() => void store.runAll(true)}>{t('rerunFrom01')}</button>
        </div>
      )}

      <div className="analysis-heading">
        <div className="min-w-0">
          <div className="eyebrow">{t('wfName')} <span className="slash">/</span> {stepNo(step)}</div>
          <h1>{t(step)}<Status status={st} t={t} /></h1>
          <p>{t(`${step}d` as 's1d')} {t('everyRunSaved')}</p>
        </div>
        <div className="analysis-actions">
          <button className="btn sm" aria-expanded={!collapsed} onClick={toggle}><SlidersHorizontal />{collapsed ? t('showSettings') : t('hideSettings')}</button>
          <button className="btn sm" title={t('projectFolderT')} onClick={() => void store.openProjectFolder(p.id)}><FolderOpen />{t('projectFolder')}</button>
          <button className="btn sm" disabled={!!job} onClick={() => { store.selectStep('s1'); void store.addData(); }}><FolderPlus />{t('addData')}</button>
          <button className="btn sm" disabled={!!allBlocker} title={allBlocker && allBlocker !== 'busy' && allBlocker !== 'nothing' ? allBlocker : undefined} onClick={() => void store.runAll()}>
            <Play />{t('runAll')}<span style={{ opacity: 0.55, fontSize: 11 }}>{mac ? '⇧⌘R' : 'Ctrl F5'}</span>
          </button>
        </div>
      </div>

      <div className={`analysis-layout ${collapsed ? 'collapsed' : ''}`} style={{ '--panel-width': `${width}px` } as CSSProperties}>
        <section className="results-panel">
          <div className="dataset-bar">
            <Database />
            <div className="min-w-0">
              <strong className="ell">{t('dsTitle')}</strong>
              <span className="ell">{dataLine}</span>
            </div>
            {p.data && <span className="pill">{t('savedLocally')}</span>}
          </div>
          <div className="metrics">
            <div><span>{t('mPixels')}</span><strong>{pixels ? pixels.toLocaleString() : '—'}</strong></div>
            <div><span>{t('mRegions')}</span><strong>{regions.length || '—'}</strong></div>
            <div><span>{t('mSize')}</span><strong>{p.data ? fmtBytes(p.data.bytes) : '—'}</strong></div>
            <div><span>{t('mSteps')}</span><strong>{doneN}<em>/ 6</em></strong></div>
          </div>
          <StepInputs p={p} step={step} onLog={() => setShowLog(true)} />
          <StepResult p={p} step={step} />
        </section>
        {!collapsed && <PanelResize width={width} onChange={resize} />}
        {!collapsed && <ParamPanel p={p} step={step} />}
      </div>

      <div className="taskbar">
        <span><span className={`sdot ${job ? 'pulsing' : msiOk ? '' : 'off'}`} />{job ? t('engineBusy') : msiOk ? t('engineReady') : t('engineMissing')}</span>
        <button aria-expanded={showLog} onClick={() => setShowLog(!showLog)}><Terminal />{showLog ? t('hideLog') : t('showLog')}</button>
        {s.job && <button className="cancel" onClick={() => void store.stopRun()}><Square />{t('cancelTask')}</button>}
        <span style={{ flex: '1 1 auto' }} />
        <span>{t('localExec')}</span>
      </div>
      {showLog && <LogPanel lines={logLines} t={t} path={s.settings.advanced && (job || lastRun) ? `runs/${lastRun ?? '[run-id]'}/run.log` : undefined} />}
    </>
  );
}
