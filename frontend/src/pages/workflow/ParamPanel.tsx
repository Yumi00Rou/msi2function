import { useEffect, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { S6_K_RANGE, type Project, type StepId } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Seg, fmtBytes } from '../../components/ui';
import { fmt } from '../../i18n';

const ADDUCTS = { negative: '[M−H]⁻、[M+Cl]⁻', positive: '[M+H]⁺、[M+Na]⁺、[M+K]⁺' };

/** Parameter label with an optional ⓘ whose tooltip carries the explanation. */
function Label({ text, hint }: { text: string; hint?: string }) {
  return (
    <span className="plabel">
      {text}
      {hint && (
        <span className="hint" tabIndex={0} role="img" title={hint} aria-label={hint}>
          <Info />
        </span>
      )}
    </span>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="fl">
      <Label text={label} hint={hint} />
      {children}
    </div>
  );
}

const Val = ({ children }: { children: ReactNode }) => <span style={{ color: 'var(--color-ink)' }}>{children}</span>;

function NumberField({ value, min, max, disabled, label, onCommit }: { value: number; min: number; max: number; disabled?: boolean; label: string; onCommit: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const n = Number(v);
  const bad = !Number.isInteger(n) || n < min || n > max;
  return (
    <input
      className={`fld num ${bad ? 'bad' : ''}`}
      type="number"
      aria-label={label}
      min={min}
      max={max}
      value={v}
      disabled={disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => (!bad && n !== value ? onCommit(n) : setV(String(value)))}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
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
  const same = !!reference && reference === comparison;
  const ion = p.params.s4.ionMode;

  return (
    <div className="pfields">
      {step === 's1' && (
        <>
          <Field label={t('dataFormat')}><Val>{p.data ? (p.data.format === 'imzml' ? 'imzML + ibd' : 'CSV') : '—'}</Val></Field>
          <Field label={t('cData')} hint={t('s1Hint')}><Val>{p.data ? `${p.data.files.length} · ${fmtBytes(p.data.bytes)}` : '—'}</Val></Field>
        </>
      )}

      {step === 's2' && p.labels && (
        <>
          <label className="fl"><Label text={t('refRegion')} />
            <select className="fld" style={{ maxWidth: 320 }} value={reference} disabled={locked} onChange={(e) => void store.saveRegions({ reference: e.target.value, comparison, exclude })}>
              {!reference && <option value="">{t('pick')}</option>}
              {names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="fl"><Label text={t('cmpRegion')} hint={t('deNote', { a: reference || '—', b: comparison || '—' })} />
            <select className={`fld ${same ? 'bad' : ''}`} style={{ maxWidth: 320 }} value={comparison} disabled={locked} onChange={(e) => void store.saveRegions({ reference, comparison: e.target.value, exclude })}>
              {!comparison && <option value="">{t('pick')}</option>}
              {names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            {same && <span style={{ fontSize: 12, color: 'var(--color-err)' }}>{t('sameRegion')}</span>}
          </label>
          <Field label={t('exclRegions')}><Val>{exclude.length ? exclude.join('、') : t('none_')}</Val></Field>
        </>
      )}

      {step === 's3' && (
        <>
          <Field label={t('compare')} hint={t('compareHint')}><Val>{reference && comparison ? `${comparison} / ${reference}` : '—'}</Val></Field>
          <Field label={t('deRule')} hint={t('tileHint')}><Val>FDR &lt; 0.05 · |log2FC| &gt; 0.25</Val></Field>
        </>
      )}

      {step === 's4' && (
        <>
          <Field label={t('ionMode')} hint={[ion === 'positive' ? t('posHint') : t('negHint'), posOk ? '' : t('posMissing')].filter(Boolean).join(' ')}>
            <Seg
              label={t('ionMode')}
              value={ion}
              disabled={locked}
              options={[
                { v: 'negative', label: t('negMode') },
                { v: 'positive', label: t('posMode'), disabled: !posOk && ion !== 'positive', title: posOk ? undefined : t('posMissing') },
              ]}
              onChange={(v) => void store.saveS4({ ...p.params.s4, ionMode: v })}
            />
            <Val>{t('adducts')}：{ADDUCTS[ion]}</Val>
            {p.data?.polarity && (
              <span className="mut" style={{ fontSize: 12.5 }}>
                {fmt(t(p.data.polarity === ion ? 'ionDetected' : 'ionOverridden'), { m: p.data.polarity === 'positive' ? t('posMode') : t('negMode') })}
              </span>
            )}
          </Field>
          <Field label={t('workers')} hint={t('workersHint')}>
            <NumberField label={t('workers')} value={p.params.s4.workers} min={1} max={64} disabled={locked} onCommit={(v) => void store.saveS4({ ...p.params.s4, workers: v })} />
          </Field>
        </>
      )}

      {step === 's5' && (
        <Field label={t('ionMode')} hint={t('ionInherit')}><Val>{(ion === 'positive' ? t('posMode') : t('negMode')) + ' · ' + ADDUCTS[ion]}</Val></Field>
      )}

      {step === 's6' && (
        <>
          <Field label={t('kRange')} hint={t('kHint')}><Val>{t('kFixed', { a: S6_K_RANGE[0], b: S6_K_RANGE[1] })}</Val></Field>
          <Field label={t('pathways')} hint="hmdb_pathways · reactome_mapping"><Val>{t('bundled')}</Val></Field>
        </>
      )}

      {['s2', 's4'].includes(step) && !locked && <button className="tbtn" style={{ fontSize: 13 }} onClick={() => void store.resetParams(step)}>{t('resetDefaults')}</button>}
    </div>
  );
}
