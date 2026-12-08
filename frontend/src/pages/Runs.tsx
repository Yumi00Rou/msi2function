import { useState } from 'react';
import { STEP_TO } from '../api/types';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Kv, PageHead, Seg, Status, fmtDate, fmtDuration, stepNo } from '../components/ui';
import { LogPanel } from '../components/LogPanel';

export function Runs() {
  const { s, t } = useApp();
  const [showLog, setShowLog] = useState(false);
  const scope = s.currentId ? s.runScope : 'all';
  const list = s.runs.filter((r) => scope === 'all' || r.projectId === s.currentId);
  const sel = list.find((r) => r.id === s.runPick) ?? list[0];
  const pname = (id: string) => s.projects.find((p) => p.id === id)?.name ?? id;
  const cols = 'minmax(0, 1.8fr) minmax(0, 1.1fr) minmax(0, 1.2fr) minmax(0, 1.2fr) minmax(0, 0.8fr)';
  const canOpen = !!sel && ['done', 'insufficient'].includes(sel.status);
  const log = sel ? s.runLogs[sel.id] : undefined;
  return (
    <>
      <PageHead eyebrow={t('ebRuns')} title={t('runs')} sub={t('runsSub')}>
        <Seg value={scope} options={[{ v: 'this', label: t('thisProject'), disabled: !s.currentId }, { v: 'all', label: t('allProjects') }]} onChange={(v) => store.set({ runScope: v, runPick: null })} />
        <button className="btn p" disabled={!canOpen} onClick={() => sel && store.openStep(sel.projectId, sel.stepId)}>{t('openResults')}</button>
      </PageHead>
      <div className="flex flex-wrap items-start gap-4">
        <section className="card" style={{ flex: '999 1 520px' }}>
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 620 }}>
              <div className="tr th" style={{ gridTemplateColumns: cols }}><span>{t('cStep')}</span><span>{t('cStatus')}</span><span>{t('cProject')}</span><span>{t('cDate')}</span><span>{t('cDuration')}</span></div>
              {list.map((r) => (
                <div key={r.id} className={`tr ${r.id === sel?.id ? 'on' : ''}`} style={{ gridTemplateColumns: cols }}>
                  <button className="rb" aria-pressed={r.id === sel?.id} onClick={() => { store.set({ runPick: r.id }); setShowLog(false); }} onDoubleClick={() => store.openStep(r.projectId, r.stepId)}>
                    <span className="no">{stepNo(r.stepId)}</span><span className="ell">{t(r.stepId)}</span>
                  </button>
                  <Status status={r.status} t={t} />
                  <span className="ell">{pname(r.projectId)}</span>
                  <span className="mut">{fmtDate(r.started)}</span>
                  <span className="mut">{fmtDuration(r.durationSec)}</span>
                </div>
              ))}
            </div>
          </div>
          {!list.length && (
            <div className="flex flex-col items-start gap-2.5" style={{ padding: '36px 18px' }}>
              <b>{t('noRunsT')}</b><span className="mut">{t('runsSub')}</span>
              <button className="btn p" onClick={() => store.go('workflow')}>{t('workflow')}</button>
            </div>
          )}
        </section>
        <aside className="card" style={{ flex: '1 1 300px', maxWidth: 380 }} aria-label={t('runDetails')}>
          {!sel && <div className="mut" style={{ padding: '22px 18px' }}>{t('pickRun')}</div>}
          {sel && (
            <>
              <div className="ch">
                <div className="flex min-w-0 flex-col" style={{ flex: '1 1 auto' }}><span className="mut" style={{ fontSize: 12 }}>{t('runDetails')}</span><span className="h2 ell">{`${stepNo(sel.stepId)} · ${t(sel.stepId)}`}</span></div>
                <Status status={sel.status} t={t} />
              </div>
              <Kv k={t('cProject')}>{pname(sel.projectId)}</Kv>
              <Kv k={t('cDate')}>{fmtDate(sel.started)}</Kv>
              <Kv k={t('cDuration')}>{fmtDuration(sel.durationSec)}</Kv>
              <Kv k={t('cVersion')}>{sel.versions ? `${sel.versions.tool}${sel.versions.reference ? ` · ref ${sel.versions.reference}` : ''}` : '—'}</Kv>
              <div className="sh" style={{ paddingLeft: 18 }}>{t('parameters')}</div>
              {sel.params?.s2 && (sel.stepId === 's2' || sel.stepId === 's3') && <Kv k={t('compare')}>{`${sel.params.s2.comparison} / ${sel.params.s2.reference}`}</Kv>}
              {sel.params?.s4 && (sel.stepId === 's4' || sel.stepId === 's5') && <Kv k={t('ionMode')}>{`${sel.params.s4.ionMode === 'positive' ? t('posMode') : t('negMode')} · ${t('workers')} ${sel.params.s4.workers}`}</Kv>}
              {!(sel.params?.s2 && ['s2', 's3'].includes(sel.stepId)) && !(sel.params?.s4 && ['s4', 's5'].includes(sel.stepId)) && <div className="mut" style={{ padding: '6px 18px' }}>{t('noParams')}</div>}
              {s.settings.advanced && (
                <>
                  <Kv k={t('cRunId')}>{`runs/${sel.id}`}</Kv>
                  <Kv k="to">{STEP_TO[sel.stepId]}</Kv>
                  <Kv k={t('exitCode')}>{sel.exit ?? '—'}</Kv>
                </>
              )}
              <div className="flex flex-wrap gap-2" style={{ padding: '14px 18px 16px' }}>
                <button className="btn p" disabled={!canOpen} onClick={() => store.openStep(sel.projectId, sel.stepId)}>{t('openResults')}</button>
                <button className="btn" onClick={() => { store.openStep(sel.projectId, sel.stepId); store.toast(t('toRerun')); }}>{t('rerun')}</button>
                <button className="btn q" onClick={() => { if (!showLog) void store.loadRunLog(sel.id, true); setShowLog(!showLog); }}>{showLog ? t('hideLog') : t('viewLog')}</button>
              </div>
            </>
          )}
        </aside>
      </div>
      {sel && showLog && <LogPanel lines={log ?? []} t={t} path={`runs/${sel.id}/run.log`} />}
    </>
  );
}
