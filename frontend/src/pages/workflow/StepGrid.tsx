import { S6_K_RANGE, STEP_IDS, type Project } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Status, stepNo } from '../../components/ui';

const LEGEND = ['ready', 'running', 'done', 'insufficient', 'stale', 'blocked', 'failed', 'stopped', 'off'] as const;

export function StepGrid({ p }: { p: Project }) {
  const { s, t } = useApp();
  const sel = store.selectedStep(p.id);
  const locked = !!s.job && s.job.projectId === p.id;
  const ion = p.params.s4.ionMode === 'positive' ? t('posMode') : t('negMode');
  const regionsOk = !!p.labels && p.params.s2.reference && p.params.s2.comparison && p.params.s2.reference !== p.params.s2.comparison;
  return (
    <section aria-label={t('runPlan')} className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="h2">{t('runPlan')}</span>
        <span className="mut" style={{ fontSize: 12.5 }}>{t('runPlanHint')}</span>
        <span style={{ flex: '1 1 auto' }} />
        <button className="btn q" aria-expanded={s.legend} onClick={() => store.set({ legend: !s.legend })}>{t('statusKey')}</button>
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        {STEP_IDS.map((id) => {
          const st = store.stepStatus(p, id);
          let read = 'msidataset';
          if (id === 's1') read = p.data ? p.data.files.find((f) => !f.endsWith('.ibd'))?.replace(/^data\//, '') ?? '' : t('noData');
          if (id === 's2' || id === 's3') read = regionsOk ? `${p.params.s2.comparison} / ${p.params.s2.reference}` : t('noLabelsShort');
          if (id === 's4' || id === 's5') read = ion;
          if (id === 's6') read = `k ${S6_K_RANGE[0]}–${S6_K_RANGE[1]}`;
          if (st === 'running' && s.job) read = `${Math.round(s.job.fraction * 100)}%`;
          return (
            <div key={id} className={`step ${id === sel ? 'sel' : ''} ${st === 'off' ? 'off' : ''}`}>
              <button className="stepb" aria-current={id === sel ? 'step' : undefined} onClick={() => store.selectStep(id)}>
                <span className="no">{stepNo(id)}</span>
                <b className="ell" style={{ maxWidth: 'calc(100% - 18px)' }}>{t(id)}</b>
                <span className="mut ell" style={{ fontSize: 12, maxWidth: '100%' }}>{read}</span>
                <Status status={st} t={t} />
              </button>
              <label className="chk" title={t('inPlan')}>
                <input type="checkbox" aria-label={`${t('inPlan')} · ${t(id)}`} checked={p.plan.includes(id)} disabled={locked} onChange={() => void store.togglePlan(id)} />
              </label>
            </div>
          );
        })}
      </div>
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
    </section>
  );
}
