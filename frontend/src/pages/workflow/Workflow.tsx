import { useEffect } from 'react';
import { STEP_IDS, STEP_STAGES, type Project, type StepId } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Bar, PageHead, Status, pctText, stepNo } from '../../components/ui';
import { LogPanel } from '../../components/LogPanel';
import { StepGrid } from './StepGrid';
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

function StepCard({ p, step }: { p: Project; step: StepId }) {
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
    <section className="card">
      <div className="flex items-start gap-3" style={{ padding: '18px 18px 14px' }}>
        <div className="min-w-0" style={{ flex: '1 1 auto' }}>
          <div className="mut" style={{ fontSize: 12 }}>{`${t('step')} ${stepNo(step)} · ${STEP_STAGES[step].join(', ')}`}</div>
          <h2 style={{ margin: '2px 0', fontSize: 20 }}>{t(step)}</h2>
          <div className="mut">{t(`${step}d` as 's1d')}</div>
        </div>
        <Status status={st} t={t} />
      </div>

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
        <div className="flex flex-wrap gap-5" style={{ padding: '0 18px 18px' }}>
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
          <div className="flex flex-wrap items-center gap-2.5" style={{ padding: '0 18px 12px' }}>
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

      <StepResult p={p} step={step} />
    </section>
  );
}

export function Workflow() {
  const { s, t } = useApp();
  const p = store.current;
  const mac = s.env?.platform === 'darwin';
  const step = store.selectedStep();
  const lastRun = p?.steps[step]?.lastRun;
  useEffect(() => {
    if (lastRun) void store.loadRunLog(lastRun);
  }, [lastRun]);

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
  const runBlocker = store.blocker(p, step);
  const allBlocker = runAllList.length ? store.blocker(p, runAllList[0], { allowBlocked: true }) : 'nothing';
  const stale = s.staleWarn[p.id] && STEP_IDS.some((id) => p.steps[id]?.status === 'stale');
  const isDone = ['done', 'stale', 'failed', 'insufficient', 'stopped'].includes(st);
  const logLines = job ? s.jobLog : lastRun ? (s.runLogs[lastRun] ?? []) : [];

  return (
    <>
      <PageHead eyebrow={`${t('ebWorkflow')} · ${t('stepsDone', { a: doneN, b: 6 })}`} title={p.name}>
        <button className="btn" disabled={!!job} onClick={() => { store.selectStep('s1'); void store.addData(); }}>{t('addData')}</button>
        <button className="btn" disabled={!s.job} onClick={() => void store.stopRun()}>{t('stop')}</button>
        <button className="btn" disabled={!!allBlocker} title={allBlocker && allBlocker !== 'busy' && allBlocker !== 'nothing' ? allBlocker : undefined} onClick={() => void store.runAll()}>{t('runAll')}</button>
        <button className="btn p" disabled={!!runBlocker} title={runBlocker && runBlocker !== 'busy' ? runBlocker : undefined} onClick={() => void store.runSteps([step])}>
          {st === 'running' ? t('st_running') : isDone ? t('rerunStep') : t('runStep')}
          <span style={{ opacity: 0.6, fontSize: 11 }}>{mac ? '⌘R' : 'F5'}</span>
        </button>
      </PageHead>

      {stale && (
        <div className="note" style={{ margin: 0, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, borderColor: 'var(--color-bd2)' }} role="status">
          <span className="st stale"><i /></span>
          <span style={{ flex: '1 1 300px' }}>{t('staleWarn')}</span>
          <button className="btn" disabled={!!s.job || !!store.blocker(p, 's1')} onClick={() => void store.runAll(true)}>{t('rerunFrom01')}</button>
        </div>
      )}

      <StepGrid p={p} />

      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-col gap-4" style={{ flex: '999 1 520px' }}>
          <StepCard p={p} step={step} />
          <LogPanel lines={logLines} t={t} path={s.settings.advanced && (job || lastRun) ? `runs/${lastRun ?? '[run-id]'}/run.log` : undefined} />
        </div>
        <ParamPanel p={p} step={step} />
      </div>
    </>
  );
}
