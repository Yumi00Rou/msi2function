import { useMemo, useState } from 'react';
import { STEP_TO, type Manifest, type Project, type StepId } from '../../api/types';
import { store, type ResultEntry } from '../../store/store';
import { useResult } from '../../store/useResult';
export { useResult };
import { useApp } from '../../store/useStore';
import { ResultTable } from '../../components/ResultTable';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { StepCharts } from './StepCharts';

function Loading({ entry }: { entry?: ResultEntry }) {
  const { t } = useApp();
  if (entry?.state === 'error') return <div style={{ padding: '20px 18px', color: 'var(--color-err)' }}>{t('resultErr')} <span className="mut">{entry.error.message}</span></div>;
  return <div className="mut" style={{ padding: '36px 18px', textAlign: 'center' }}>{t('loading')}</div>;
}

function TableFile({ runId, name }: { runId: string; name: string }) {
  const { t } = useApp();
  const e = useResult(runId, name);
  if (e?.state !== 'ok' || e.data.kind !== 'table') return <Loading entry={e} />;
  return <ResultTable columns={e.data.columns} rows={e.data.rows} total={e.data.total} t={t} />;
}

function Evidence({ runId, names }: { runId: string; names: string[] }) {
  const [pick, setPick] = useState(names[0]);
  const e = useResult(runId, pick);
  return (
    <div style={{ padding: '12px 18px 16px' }} className="flex flex-col gap-2.5">
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        {names.map((n) => <button key={n} className={n === pick ? 'on' : ''} onClick={() => setPick(n)}>{n.replace('evidence/', '').replace('.json', '')}</button>)}
      </div>
      {e?.state === 'ok' && e.data.kind === 'json' ? (
        <pre className="log" style={{ margin: 0, padding: '12px 14px', background: 'var(--color-soft)', borderRadius: 8, color: 'var(--color-ink-2)' }}>{JSON.stringify(e.data.data, null, 2)}</pre>
      ) : (
        <Loading entry={e} />
      )}
    </div>
  );
}

function configPreview(p: Project, step: StepId) {
  const cfg = {
    step,
    to: STEP_TO[step],
    cache_dir: `<root>/projects/${p.id}/cache`,
    pipeline: {
      input: { path: `<abs>/${p.data?.files[0]?.replace(/^data\//, '') ?? '[file]'}`, format: p.data?.format ?? 'imzml', mz: null },
      labels: `<abs>/${p.labels?.file.replace(/^data\//, '') ?? '[labels].tsv'}`,
      de: { regions: [p.params.s2.reference, p.params.s2.comparison], exclude: p.params.s2.exclude },
      ion_mode: p.params.s4.ionMode,
      spectral: { workers: p.params.s4.workers },
      vector_library: '<reference root>/vector_library',
      evidence: { hmdb_pathways: '<abs>', reactome_mapping: '<abs>' },
      resources: null,
    },
    versions: { tool: 'msidataset 0.2.1.9000', reference: '2026.12' },
  };
  return JSON.stringify(cfg, null, 2);
}

export function StepResult({ p, step }: { p: Project; step: StepId }) {
  const { s, t } = useApp();
  const st = store.stepStatus(p, step);
  const runId = p.steps[step]?.lastRun;
  const hasResult = st !== 'running' && !!runId && ['done', 'stale', 'insufficient'].includes(p.steps[step]?.status ?? '');
  const mEntry = useResult(hasResult ? runId : undefined, 'manifest.json');
  const manifest = mEntry?.state === 'ok' && mEntry.data.kind === 'json' ? (mEntry.data.data as Manifest) : null;
  const adv = s.settings.advanced;

  const tabs = useMemo(() => {
    const out: { k: string; label: string }[] = [];
    if (!manifest) return out;
    out.push({ k: 'charts', label: t('charts') });
    manifest.files.filter((f) => f.kind === 'table').forEach((f) => {
      out.push({ k: `table:${f.name}`, label: manifest.files.filter((x) => x.kind === 'table').length > 1 ? f.name : t('resultTable') });
    });
    if (manifest.files.some((f) => f.kind === 'json' && f.name.startsWith('evidence/'))) out.push({ k: 'evidence', label: t('evidence') });
    out.push({ k: 'files', label: t('outputFiles') });
    if (adv) out.push({ k: 'config', label: 'config.json' });
    return out;
  }, [manifest, step, adv, t]);

  const tabKey = `${p.id}:${step}`;
  const want = s.outTab[tabKey];
  const tab = tabs.find((x) => x.k === want || x.k === `table:${want}`)?.k ?? tabs[0]?.k;

  if (!hasResult) {
    return (
      <div style={{ borderTop: '1px solid var(--color-line-2)' }}>
        <div className="mut" style={{ padding: '40px 18px 44px', textAlign: 'center' }}>{st === 'running' ? t('previewRunning') : t('previewEmpty')}</div>
      </div>
    );
  }
  if (!manifest) return <div style={{ borderTop: '1px solid var(--color-line-2)' }}><Loading entry={mEntry} /></div>;

  const note = step === 's3' || step === 's2' ? t('deNote', { a: p.params.s2.reference, b: p.params.s2.comparison }) : step === 's4' || step === 's5' ? (p.params.s4.ionMode === 'positive' ? t('posMode') : t('negMode')) : '';

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2.5" style={{ padding: '10px 18px', borderTop: '1px solid var(--color-line-2)' }}>
        <div className="seg" role="tablist" aria-label={t('stepOutput')} style={{ flexWrap: 'wrap' }}>
          {tabs.map((x) => (
            <button key={x.k} role="tab" aria-selected={x.k === tab} className={x.k === tab ? 'on' : ''} onClick={() => store.setOutTab(p.id, step, x.k)}>{x.label}</button>
          ))}
        </div>
        <span style={{ flex: '1 1 auto' }} />
        <span className="mut" style={{ fontSize: 12.5 }}>{note}</span>
        {adv && <span className="mut" style={{ fontSize: 12 }}>runs/{runId}/outputs</span>}
      </div>
      <ErrorBoundary resetKey={`${runId}|${tab}`} title={t('viewErr')} hint={t('viewErrHint')}>
      {tab === 'charts' && <StepCharts step={step} runId={runId!} p={p} evidenceNames={manifest.files.filter((f) => f.name.startsWith('evidence/')).map((f) => f.name)} />}
      {tab?.startsWith('table:') && <TableFile runId={runId!} name={tab.slice(6)} />}
      {tab === 'evidence' && <Evidence runId={runId!} names={manifest.files.filter((f) => f.name.startsWith('evidence/')).map((f) => f.name)} />}
      {tab === 'files' && (
        <div>
          <div className="tr th" style={{ gridTemplateColumns: 'minmax(0, 2fr) repeat(3, minmax(0, 1fr))' }}><span>{t('cFile')}</span><span>{t('cShownAs')}</span><span>{t('cSize')}</span><span>Rows</span></div>
          {[{ name: 'manifest.json', kind: 'json' as const, rows: undefined }, ...manifest.files].map((f) => (
            <div key={f.name} className="tr" style={{ gridTemplateColumns: 'minmax(0, 2fr) repeat(3, minmax(0, 1fr))' }}>
              <span className="ell">{f.name}</span>
              <span className="mut">{f.kind === 'table' ? t('asTable') : f.kind === 'plot' ? t('asPlot') : f.kind === 'viz' ? t('charts') : f.kind === 'json' ? t('asJson') : t('asFile')}</span>
              <span className="mut">[size]</span>
              <span className="mut">{f.rows?.toLocaleString() ?? '—'}</span>
            </div>
          ))}
        </div>
      )}
      {tab === 'config' && (
        <pre className="log" style={{ margin: 0, padding: '16px 18px', color: 'var(--color-ink-2)', background: 'var(--color-soft)', borderRadius: '0 0 12px 12px' }}>{configPreview(p, step)}</pre>
      )}
      </ErrorBoundary>
    </div>
  );
}
