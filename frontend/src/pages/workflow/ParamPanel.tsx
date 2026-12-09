import { useEffect, useState } from 'react';
import { S6_K_RANGE, type Project, type StepId } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Seg, fmtBytes } from '../../components/ui';

const ADDUCTS = { negative: '[M−H]⁻、[M+Cl]⁻', positive: '[M+H]⁺、[M+Na]⁺、[M+K]⁺' };

function NumberField({ label, value, min, max, disabled, onCommit }: { label: string; value: number; min: number; max: number; disabled?: boolean; onCommit: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const n = Number(v);
  const bad = !Number.isInteger(n) || n < min || n > max;
  return (
    <label className="flex flex-col gap-1.5" style={{ flex: '1 1 0' }}>
      <span>{label}</span>
      <input
        className={`fld ${bad ? 'bad' : ''}`}
        type="number"
        min={min}
        max={max}
        value={v}
        disabled={disabled}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => (!bad && n !== value ? onCommit(n) : setV(String(value)))}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
}

/** Parameter form of one step; readOnly shows what the last run used. */
export function ParamFields({ p, step, readOnly }: { p: Project; step: StepId; readOnly?: boolean }) {
  const { s, t } = useApp();
  const busy = !!s.job && s.job.projectId === p.id;
  const locked = busy || !!readOnly;
  const ref = store.tool('ref');
  const posOk = !!ref?.installed && !!ref.resources?.positive;
  const { reference, comparison, exclude } = p.params.s2;
  const names = p.labels?.regions.map((r) => r.name) ?? [];
  const mut = { fontSize: 12 } as const;

  return (
    <div className="pfields">
      {busy && <div className="info-note" role="status">{t('paramsLocked')}</div>}

      {step === 's1' && (
        <>
          <div className="fl"><span>{t('dataFormat')}</span><span style={{ color: 'var(--color-ink)' }}>{p.data ? (p.data.format === 'imzml' ? 'imzML + ibd' : 'CSV') : '—'}</span></div>
          <div className="fl"><span>{t('cData')}</span><span style={{ color: 'var(--color-ink)' }}>{p.data ? `${p.data.files.length} · ${fmtBytes(p.data.bytes)}` : '—'}</span></div>
          <div className="mut" style={{ fontSize: 13, lineHeight: 1.7 }}>{t('s1Hint')}</div>
        </>
      )}

      {step === 's2' && (
        <>
          {!p.labels && <div className="mut" style={{ fontSize: 13 }}>{t('ntNeedLabels')}</div>}
          {p.labels && (
            <>
              <label className="fl"><span>{t('refRegion')}</span>
                <select className="fld" value={reference} disabled={locked} onChange={(e) => void store.saveRegions({ reference: e.target.value, comparison, exclude })}>
                  {!reference && <option value="">{t('pick')}</option>}
                  {names.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <label className="fl"><span>{t('cmpRegion')}</span>
                <select className={`fld ${reference && reference === comparison ? 'bad' : ''}`} value={comparison} disabled={locked} onChange={(e) => void store.saveRegions({ reference, comparison: e.target.value, exclude })}>
                  {!comparison && <option value="">{t('pick')}</option>}
                  {names.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <span style={{ fontSize: 12, color: reference && reference === comparison ? 'var(--color-err)' : 'var(--color-mute)' }}>
                  {reference && reference === comparison ? t('sameRegion') : t('deNote', { a: reference || '—', b: comparison || '—' })}
                </span>
              </label>
              <div className="fl"><span>{t('exclRegions')}</span><span style={{ color: 'var(--color-ink)' }}>{exclude.length ? exclude.join('、') : t('none_')}</span></div>
            </>
          )}
        </>
      )}

      {step === 's3' && (
        <>
          <div className="fl"><span>{t('compare')}</span><span style={{ color: 'var(--color-ink)' }}>{reference && comparison ? `${comparison} / ${reference}` : '—'}</span><span className="mut" style={mut}>{t('compareHint')}</span></div>
          <div className="fl"><span>{t('deRule')}</span><span style={{ color: 'var(--color-ink)' }}>FDR &lt; 0.05 · |log2FC| &gt; 0.25</span><span className="mut" style={mut}>{t('tileHint')}</span></div>
        </>
      )}

      {step === 's4' && (
        <>
          <div className="fl"><span>{t('ionMode')}</span>
            <Seg
              label={t('ionMode')}
              value={p.params.s4.ionMode}
              disabled={locked}
              options={[
                { v: 'negative', label: t('negMode') },
                { v: 'positive', label: t('posMode'), disabled: !posOk && p.params.s4.ionMode !== 'positive', title: posOk ? undefined : t('posMissing') },
              ]}
              onChange={(v) => void store.saveS4({ ...p.params.s4, ionMode: v })}
            />
            <span style={{ color: 'var(--color-ink)' }}>{t('adducts')}：{ADDUCTS[p.params.s4.ionMode]}</span>
            <span className="mut" style={mut}>{p.params.s4.ionMode === 'positive' ? t('posHint') : t('negHint')}</span>
            {!posOk && <span className="mut" style={mut}>{t('posMissing')}</span>}
          </div>
          <div className="fl">
            <NumberField label={t('workers')} value={p.params.s4.workers} min={1} max={64} disabled={locked} onCommit={(v) => void store.saveS4({ ...p.params.s4, workers: v })} />
            <span className="mut" style={mut}>{t('workersHint')}</span>
          </div>
        </>
      )}

      {step === 's5' && (
        <div className="fl"><span>{t('ionMode')}</span><span style={{ color: 'var(--color-ink)' }}>{(p.params.s4.ionMode === 'positive' ? t('posMode') : t('negMode')) + ' · ' + ADDUCTS[p.params.s4.ionMode]}</span><span className="mut" style={mut}>{t('ionInherit')}</span></div>
      )}

      {step === 's6' && (
        <>
          <div className="fl"><span>{t('kRange')}</span><span style={{ color: 'var(--color-ink)' }}>{t('kFixed', { a: S6_K_RANGE[0], b: S6_K_RANGE[1] })}</span><span className="mut" style={mut}>{t('kHint')}</span></div>
          <div className="fl"><span>{t('pathways')}</span><span style={{ color: 'var(--color-ink)' }}>{t('bundled')}</span><span className="mut" style={mut}>hmdb_pathways · reactome_mapping</span></div>
        </>
      )}

      {['s2', 's4'].includes(step) && !locked && <button className="tbtn" style={{ fontSize: 13 }} onClick={() => void store.resetParams(step)}>{t('resetDefaults')}</button>}
    </div>
  );
}
