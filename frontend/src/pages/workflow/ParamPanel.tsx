import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, Info } from 'lucide-react';
import { ADDUCTS, type Project, type ProjectParams, type StepId } from '../../api/types';
import { store, type NumStep } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Seg, fmtBytes } from '../../components/ui';
import { fmt } from '../../i18n';
import { NUM, numError, type NumDef } from './paramDefs';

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
const Err = ({ children }: { children: ReactNode }) => <span className="perr" role="alert">{children}</span>;

const getPath = (o: unknown, path: string): number => path.split('.').reduce<unknown>((a, k) => (a as Record<string, unknown>)?.[k], o) as number;
function setPath<O>(o: O, path: string, v: number): O {
  const [k, ...rest] = path.split('.');
  const src = o as Record<string, unknown>;
  return { ...src, [k]: rest.length ? setPath(src[k], rest.join('.'), v) : v } as O;
}

/** Number input: commits on blur / Enter when valid; otherwise shows the error and saves nothing. */
function NumberInput({ def, value, disabled, onCommit, extra }: { def: NumDef; value: number; disabled?: boolean; onCommit: (v: number) => void; extra?: (v: number) => string | null }) {
  const { t } = useApp();
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const err = numError(def, v, t) ?? extra?.(Number(v)) ?? null;
  const commit = () => {
    if (!err && Number(v) !== value) onCommit(Number(v));
  };
  return (
    <>
      <span className="flex items-center gap-2">
        <input
          className={`fld num ${err ? 'bad' : ''}`}
          type="number"
          aria-label={t(def.label)}
          aria-invalid={!!err}
          min={def.min}
          max={def.max}
          step={def.int ? 1 : 'any'}
          value={v}
          disabled={disabled}
          onChange={(e) => setV(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setV(String(value));
          }}
        />
        {def.unit && <span className="mut" style={{ fontSize: 12.5 }}>{def.unit}</span>}
      </span>
      {err && <Err>{err}</Err>}
    </>
  );
}

/** One numeric parameter of steps 03–06, saved through store.saveStep (undo records it). */
function NumField<K extends NumStep>({ p, step, k, locked, extra, label }: { p: Project; step: K; k: string; locked: boolean; extra?: (v: number) => string | null; label?: string }) {
  const { t } = useApp();
  const def = NUM[step][k];
  const cur = p.params[step] as ProjectParams[K];
  return (
    <Field label={label ?? t(def.label)} hint={t(def.hint)}>
      <NumberInput def={def} value={getPath(cur, def.key)} disabled={locked} extra={extra} onCommit={(v) => void store.saveStep(step, setPath(cur, def.key, v))} />
    </Field>
  );
}

/** Basic parameters are always open; Advanced is collapsed until opened (per step, for this session). */
const advOpen: Record<string, boolean> = {};
function Advanced({ id, children }: { id: string; children: ReactNode }) {
  const { t } = useApp();
  const [open, setOpen] = useState(!!advOpen[id]);
  return (
    <section className={`pgroup adv ${open ? 'open' : ''}`}>
      <button type="button" className="pgroup-h" aria-expanded={open} onClick={() => { advOpen[id] = !open; setOpen(!open); }}>
        <ChevronRight className={open ? 'rot' : ''} />
        {t('pAdvanced')}
      </button>
      {open && <div className="pgroup-b">{children}</div>}
    </section>
  );
}
function Basic({ children }: { children: ReactNode }) {
  const { t } = useApp();
  return (
    <section className="pgroup">
      <div className="pgroup-h static">{t('pBasic')}</div>
      <div className="pgroup-b">{children}</div>
    </section>
  );
}

/** Reference and comparison pickers (s2 params, shown in steps 02 and 03). */
function RegionPickers({ p, locked, inline }: { p: Project; locked: boolean; inline?: boolean }) {
  const { t } = useApp();
  const { reference, comparison, exclude } = p.params.s2;
  const names = p.labels?.regions.map((r) => r.name) ?? [];
  const same = !!reference && reference === comparison;
  const pick = (value: string, onChange: (v: string) => void, label: string, bad = false) => (
    <select className={`fld ${bad ? 'bad' : ''}`} style={{ maxWidth: inline ? 200 : 320 }} aria-label={label} value={value} disabled={locked} onChange={(e) => onChange(e.target.value)}>
      {!value && <option value="">{t('pick')}</option>}
      {names.map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  );
  const setRef = (v: string) => void store.saveRegions({ reference: v, comparison, exclude });
  const setCmp = (v: string) => void store.saveRegions({ reference, comparison: v, exclude });
  if (inline) {
    return (
      <Field label={t('compare')} hint={t('compareHint3')}>
        <span className="flex flex-wrap items-center gap-2">
          {pick(comparison, setCmp, t('cmpRegion'), same)}
          <span className="mut">vs</span>
          {pick(reference, setRef, t('refRegion'), same)}
        </span>
        {same && <Err>{t('sameRegion')}</Err>}
      </Field>
    );
  }
  return (
    <>
      <label className="fl"><Label text={t('refRegion')} />{pick(reference, setRef, t('refRegion'))}</label>
      <label className="fl"><Label text={t('cmpRegion')} hint={t('deNote', { a: reference || '—', b: comparison || '—' })} />
        {pick(comparison, setCmp, t('cmpRegion'), same)}
        {same && <Err>{t('sameRegion')}</Err>}
      </label>
      <Field label={t('exclRegions')}><Val>{exclude.length ? exclude.join('、') : t('none_')}</Val></Field>
    </>
  );
}

function AdductPicker({ p, locked }: { p: Project; locked: boolean }) {
  const { t } = useApp();
  const s4 = p.params.s4;
  const all = ADDUCTS[s4.ionMode];
  const chosen = s4.adducts?.length ? s4.adducts.filter((a) => all.includes(a)) : all;
  const [err, setErr] = useState(false);
  const toggle = (a: string) => {
    const next = chosen.includes(a) ? chosen.filter((x) => x !== a) : all.filter((x) => chosen.includes(x) || x === a);
    if (!next.length) return setErr(true);
    setErr(false);
    void store.saveStep('s4', { ...s4, adducts: next.length === all.length ? [] : next });
  };
  return (
    <Field label={t('adducts')} hint={t('pAdductsH')}>
      <span className="flex flex-wrap gap-3" role="group" aria-label={t('adducts')}>
        {all.map((a) => (
          <label key={a} className="pchk">
            <input type="checkbox" checked={chosen.includes(a)} disabled={locked} onChange={() => toggle(a)} />
            <span>{a}</span>
          </label>
        ))}
      </span>
      {err && <Err>{t('vAdduct')}</Err>}
    </Field>
  );
}

/** Parameter form of one step; readOnly shows what the last run used. */
export function ParamFields({ p, step, readOnly }: { p: Project; step: StepId; readOnly?: boolean }) {
  const { s, t } = useApp();
  const busy = !!s.job && s.job.projectId === p.id;
  const locked = busy || !!readOnly;
  const ref = store.tool('ref');
  const posOk = !!ref?.installed && !!ref.resources?.positive;
  const ion = p.params.s4.ionMode;
  const ionText = (ion === 'positive' ? t('posMode') : t('negMode')) + ' · ' + ADDUCTS[ion].join(', ');
  const { s5, s6 } = p.params;
  const wSum = s5.weights.pseudo + s5.weights.spatial + s5.weights.cluster;

  return (
    <div className="pfields">
      {step === 's1' && (
        <>
          <Field label={t('dataFormat')}><Val>{p.data ? (p.data.format === 'imzml' ? 'imzML + ibd' : 'CSV') : '—'}</Val></Field>
          <Field label={t('cData')} hint={t('s1Hint')}><Val>{p.data ? `${p.data.files.length} · ${fmtBytes(p.data.bytes)}` : '—'}</Val></Field>
        </>
      )}

      {step === 's2' && p.labels && <RegionPickers p={p} locked={locked} />}

      {step === 's3' && (
        <>
          <Basic>
            {p.labels ? <RegionPickers p={p} locked={locked} inline /> : <Field label={t('compare')} hint={t('compareHint3')}><Val>—</Val></Field>}
            <Field label={t('pTest')} hint={t('pTestH')}><Val>{t('pTestV')}</Val></Field>
            <NumField p={p} step="s3" k="log2fc" locked={locked} />
            <NumField p={p} step="s3" k="fdr" locked={locked} />
          </Basic>
          <Advanced id="s3">
            <Field label={t('pPAdjust')} hint={t('pPAdjustH')}>
              <Seg label={t('pPAdjust')} value={p.params.s3.pAdjust} disabled={locked}
                options={[{ v: 'BH', label: 'BH' }, { v: 'bonferroni', label: 'Bonferroni' }, { v: 'holm', label: 'Holm' }]}
                onChange={(v) => void store.saveStep('s3', { ...p.params.s3, pAdjust: v })} />
            </Field>
            <p className="pnote">{t('pTileNote')}</p>
            <NumField p={p} step="s3" k="tilePixels" locked={locked} />
            <NumField p={p} step="s3" k="regionMinPixels" locked={locked} />
          </Advanced>
        </>
      )}

      {step === 's4' && (
        <>
          <Basic>
            <Field label={t('ionMode')} hint={[ion === 'positive' ? t('posHint') : t('negHint'), posOk ? '' : t('posMissing')].filter(Boolean).join(' ')}>
              <Seg
                label={t('ionMode')}
                value={ion}
                disabled={locked}
                options={[
                  { v: 'negative', label: t('negMode') },
                  { v: 'positive', label: t('posMode'), disabled: !posOk && ion !== 'positive', title: posOk ? undefined : t('posMissing') },
                ]}
                onChange={(v) => void store.saveS4({ ...p.params.s4, ionMode: v, adducts: [] })}
              />
              {p.data?.polarity && (
                <span className="mut" style={{ fontSize: 12.5 }}>
                  {fmt(t(p.data.polarity === ion ? 'ionDetected' : 'ionOverridden'), { m: p.data.polarity === 'positive' ? t('posMode') : t('negMode') })}
                </span>
              )}
            </Field>
            <AdductPicker p={p} locked={locked} />
            <NumField p={p} step="s4" k="precursorPpm" locked={locked} />
            <Field label={t('pLibrary')} hint={t('pLibraryH')}><Val>{t('pLibraryV')}</Val></Field>
          </Basic>
          <Advanced id="s4">
            <NumField p={p} step="s4" k="fragmentPpm" locked={locked} />
            <NumField p={p} step="s4" k="minMatchedPeaks" locked={locked} />
            <Field label={t('pCorr')} hint={t('pCorrH')}><Val>Spearman</Val></Field>
            <NumField p={p} step="s4" k="minRho" locked={locked} />
            <NumField p={p} step="s4" k="minMzGap" locked={locked} />
            <NumField p={p} step="s4" k="workers" locked={locked} />
            <span className="mut" style={{ fontSize: 12, marginTop: -12, display: 'block', paddingBottom: 14 }}>{t('pWorkersNote')}</span>
          </Advanced>
        </>
      )}

      {step === 's5' && (
        <>
          <Basic>
            <Field label={t('ionMode')} hint={t('ionInherit')}><Val>{ionText}</Val></Field>
            <NumField p={p} step="s5" k="minPriorityScore" locked={locked} />
          </Basic>
          <Advanced id="s5">
            <NumField p={p} step="s5" k="ms1Ppm" locked={locked} />
            <Field label={t('pWeights')} hint={t('pWeightsH')}>
              <div className="pweights">
                {(['pseudo', 'ms1', 'spatial', 'cluster'] as const).map((w) => {
                  const k = `weights.${w}`;
                  const others = wSum - (w === 'ms1' ? 0 : s5.weights[w]);
                  return (
                    <div key={w} className="flex flex-col gap-1">
                      <span className="mut" style={{ fontSize: 12 }}>{t(NUM.s5[k].label)}</span>
                      <NumberInput def={NUM.s5[k]} value={s5.weights[w]} disabled={locked}
                        extra={(v) => (w !== 'ms1' && others + v <= 0 ? t('vWeights') : null)}
                        onCommit={(v) => void store.saveStep('s5', { ...s5, weights: { ...s5.weights, [w]: v } })} />
                    </div>
                  );
                })}
              </div>
              <span className="mut" style={{ fontSize: 12 }}>{t('pWeightsNote')}</span>
            </Field>
          </Advanced>
        </>
      )}

      {step === 's6' && (
        <>
          <Basic>
            <Field label={t('pKMode')} hint={t('pKModeH')}>
              <Seg label={t('pKMode')} value={s6.kMode} disabled={locked}
                options={[{ v: 'auto', label: t('kModeAuto') }, { v: 'fixed', label: t('kModeFixed') }]}
                onChange={(v) => void store.saveStep('s6', { ...s6, kMode: v })} />
            </Field>
            {s6.kMode === 'auto' ? (
              <>
                <div className="flex flex-wrap gap-x-6">
                  <NumField p={p} step="s6" k="kMin" locked={locked} extra={(v) => (v > s6.kMax ? t('vKRange') : null)} />
                  <NumField p={p} step="s6" k="kMax" locked={locked} extra={(v) => (v < s6.kMin ? t('vKRange') : null)} />
                </div>
                <Field label={t('pKCrit')} hint={t('pKCritH')}><Val>{t('pKCritV')}</Val></Field>
              </>
            ) : (
              <NumField p={p} step="s6" k="k" locked={locked} />
            )}
            <Field label={t('pathways')} hint="hmdb_pathways · reactome_mapping"><Val>{t('bundled')}</Val></Field>
          </Basic>
          <Advanced id="s6">
            <NumField p={p} step="s6" k="minModuleSize" locked={locked} />
          </Advanced>
        </>
      )}

      {['s2', 's3', 's4', 's5', 's6'].includes(step) && !locked && <button className="tbtn" style={{ fontSize: 13 }} onClick={() => void store.resetParams(step)}>{t('resetDefaults')}</button>}
    </div>
  );
}
