import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Check, Copy } from 'lucide-react';
import { adductsFor, ionMz, monoisotopicMass, neutralFromMz, ppmError, type IonModeSel } from './massCalc';

const L = {
  zh: {
    title: '质量计算器',
    byFormula: '分子式',
    byMz: 'm/z',
    formula: '分子式',
    obsMz: '观测 m/z',
    tol: 'ppm 容差',
    cand: '候选分子式',
    ionMode: '离子模式',
    pos: '正离子',
    neg: '负离子',
    both: '全部',
    results: '结果',
    neutral: '中性单同位素质量',
    adduct: '加合离子',
    mz: '理论 m/z',
    neutralM: '中性质量 M',
    ppm: 'ppm 误差',
    copy: '复制为 TSV',
    copied: '已复制',
    badMz: '无效 m/z',
    byPpm: 'ppm 误差',
    thMz: '理论 m/z',
    deltaDa: 'Δ m/z (Da)',
    item: '项目',
    value: '数值',
    empty: '—',
  },
  en: {
    title: 'Mass calculator',
    byFormula: 'Formula',
    byMz: 'm/z',
    formula: 'Formula',
    obsMz: 'Observed m/z',
    tol: 'ppm tolerance',
    cand: 'Candidate formula',
    ionMode: 'Ion mode',
    pos: 'Positive',
    neg: 'Negative',
    both: 'Both',
    results: 'Results',
    neutral: 'Neutral monoisotopic mass',
    adduct: 'Adduct',
    mz: 'Theoretical m/z',
    neutralM: 'Neutral mass M',
    ppm: 'ppm error',
    copy: 'Copy as TSV',
    copied: 'Copied',
    badMz: 'Invalid m/z',
    byPpm: 'ppm error',
    thMz: 'Theoretical m/z',
    deltaDa: 'Δ m/z (Da)',
    item: 'Quantity',
    value: 'Value',
    empty: '—',
  },
} as const;

type Mode = 'formula' | 'mz' | 'ppm';
const num: CSSProperties = { fontVariantNumeric: 'tabular-nums' };
const f6 = (x: number) => x.toFixed(6);
const fppm = (x: number) => (x >= 0 ? '+' : '') + x.toFixed(2);

function tryMass(formula: string): { mass?: number; error?: string } {
  if (!formula.trim()) return {};
  try {
    return { mass: monoisotopicMass(formula) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export type MassDemo = { formula: string; observed_mz: number; theoretical_mz: number; ion_mode?: 'positive' | 'negative' };

export function MassCalculator({ lang, demo, onLoadDemo, loadDemoLabel }: { lang: 'zh' | 'en'; demo?: MassDemo | null; onLoadDemo?: () => void; loadDemoLabel?: string }) {
  const l = L[lang];
  const [mode, setMode] = useState<Mode>('formula');
  const [ion, setIon] = useState<IonModeSel>('both');
  const [formula, setFormula] = useState('');
  const [mzText, setMzText] = useState('');
  const [tolText, setTolText] = useState('5');
  const [cand, setCand] = useState('');
  const [thText, setThText] = useState('');
  const [copied, setCopied] = useState(false);
  // Demo (tools/demo/tools/mass_examples.json): an example formula and an observed m/z for it.
  useEffect(() => {
    if (!demo) return;
    setFormula(demo.formula);
    setCand(demo.formula);
    setMzText(String(demo.observed_mz));
    setThText(String(demo.theoretical_mz));
    setMode('mz');
    if (demo.ion_mode) setIon(demo.ion_mode);
  }, [demo]);

  const adducts = useMemo(() => adductsFor(ion), [ion]);
  const fm = useMemo(() => tryMass(formula), [formula]);
  const cm = useMemo(() => tryMass(cand), [cand]);
  const obs = mzText.trim() ? Number(mzText) : NaN;
  const obsOk = Number.isFinite(obs) && obs > 0;
  const tol = Number(tolText);
  const tolOk = Number.isFinite(tol) && tol >= 0;
  const th = thText.trim() ? Number(thText) : NaN;
  const thOk = Number.isFinite(th) && th > 0;

  // header + rows as plain strings (shared by the table and the TSV copy)
  const table = useMemo((): { head: string[]; rows: { cells: string[]; hit?: boolean }[] } | null => {
    if (mode === 'formula') {
      if (fm.mass === undefined) return null;
      const M = fm.mass;
      return { head: [l.adduct, l.mz], rows: adducts.map((a) => ({ cells: [a.name, f6(ionMz(M, a))] })) };
    }
    if (mode === 'ppm') {
      if (!obsOk || !thOk) return null;
      return { head: [l.item, l.value], rows: [{ cells: [l.ppm, fppm(ppmError(obs, th))] }, { cells: [l.deltaDa, (obs - th >= 0 ? '+' : '') + (obs - th).toFixed(6)] }] };
    }
    if (!obsOk) return null;
    const M = cm.mass;
    if (M === undefined) {
      return { head: [l.adduct, l.neutralM], rows: adducts.map((a) => ({ cells: [a.name, f6(neutralFromMz(obs, a))] })) };
    }
    return {
      head: [l.adduct, l.neutralM, l.mz, l.ppm],
      rows: adducts.map((a) => {
        const th = ionMz(M, a);
        const p = ppmError(obs, th);
        return { cells: [a.name, f6(neutralFromMz(obs, a)), f6(th), fppm(p)], hit: tolOk && Math.abs(p) <= tol };
      }),
    };
  }, [mode, fm.mass, cm.mass, obs, obsOk, th, thOk, tol, tolOk, adducts, l]);

  const neutral = mode === 'formula' ? fm.mass : mode === 'mz' ? cm.mass : undefined;
  const cols = table ? (table.head.length === 2 ? 'minmax(120px,1fr) minmax(120px,1fr)' : 'minmax(110px,1fr) repeat(2,minmax(110px,1fr)) minmax(80px,0.7fr)') : '';

  const copy = async () => {
    if (!table) return;
    const tsv = [table.head, ...table.rows.map((r) => r.cells)].map((r) => r.join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard unavailable */
    }
  };

  const err = (msg?: string) => (msg ? <span style={{ color: 'var(--color-err)' }}>{msg}</span> : null);

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
      <div className="card" style={{ flex: '1 1 300px', paddingBottom: 8 }}>
        <div className="ch">
          <h2 className="h2">{l.title}</h2>
          <div className="seg" style={{ marginLeft: 'auto' }}>
            <button className={mode === 'formula' ? 'on' : ''} onClick={() => setMode('formula')}>
              {l.byFormula}
            </button>
            <button className={mode === 'mz' ? 'on' : ''} onClick={() => setMode('mz')}>
              {l.byMz}
            </button>
            <button className={mode === 'ppm' ? 'on' : ''} onClick={() => setMode('ppm')}>
              {l.byPpm}
            </button>
          </div>
        </div>

        {mode === 'formula' ? (
          <label className="fl">
            {l.formula}
            <input
              className={'fld' + (fm.error ? ' bad' : '')}
              value={formula}
              onChange={(e) => setFormula(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            {err(fm.error)}
          </label>
        ) : mode === 'ppm' ? (
          <>
            <label className="fl">
              {l.obsMz}
              <input className={'fld num' + (mzText.trim() && !obsOk ? ' bad' : '')} style={num} inputMode="decimal" value={mzText} onChange={(e) => setMzText(e.target.value)} autoComplete="off" />
              {err(mzText.trim() && !obsOk ? l.badMz : undefined)}
            </label>
            <label className="fl">
              {l.thMz}
              <input className={'fld num' + (thText.trim() && !thOk ? ' bad' : '')} style={num} inputMode="decimal" value={thText} onChange={(e) => setThText(e.target.value)} autoComplete="off" />
              {err(thText.trim() && !thOk ? l.badMz : undefined)}
            </label>
          </>
        ) : (
          <>
            <label className="fl">
              {l.obsMz}
              <input
                className={'fld' + (mzText.trim() && !obsOk ? ' bad' : '')}
                style={num}
                inputMode="decimal"
                value={mzText}
                onChange={(e) => setMzText(e.target.value)}
                autoComplete="off"
              />
              {err(mzText.trim() && !obsOk ? l.badMz : undefined)}
            </label>
            <label className="fl">
              {l.tol}
              <input
                className={'fld' + (tolOk ? '' : ' bad')}
                style={num}
                inputMode="decimal"
                value={tolText}
                onChange={(e) => setTolText(e.target.value)}
                autoComplete="off"
              />
            </label>
            <label className="fl">
              {l.cand}
              <input
                className={'fld' + (cm.error ? ' bad' : '')}
                value={cand}
                onChange={(e) => setCand(e.target.value)}
                spellCheck={false}
                autoComplete="off"
              />
              {err(cm.error)}
            </label>
          </>
        )}

        {mode !== 'ppm' && <div className="fl">
          {l.ionMode}
          <div className="seg" style={{ alignSelf: 'flex-start' }}>
            <button className={ion === 'positive' ? 'on' : ''} onClick={() => setIon('positive')}>
              {l.pos}
            </button>
            <button className={ion === 'negative' ? 'on' : ''} onClick={() => setIon('negative')}>
              {l.neg}
            </button>
            <button className={ion === 'both' ? 'on' : ''} onClick={() => setIon('both')}>
              {l.both}
            </button>
          </div>
        </div>}
      </div>

      <div className="card" style={{ flex: '999 1 580px' }}>
        <div className="ch">
          <h2 className="h2">{l.results}</h2>
          <button
            className="ibtn"
            style={{ marginLeft: 'auto', color: copied ? 'var(--color-pri)' : undefined }}
            title={copied ? l.copied : l.copy}
            aria-label={l.copy}
            disabled={!table}
            onClick={copy}
          >
            {copied ? <Check /> : <Copy />}
          </button>
        </div>
        {mode !== 'ppm' && <div className="kv" style={{ alignItems: 'baseline' }}>
          <span>{l.neutral}</span>
          <span style={{ ...num, fontWeight: 600 }}>{neutral !== undefined ? f6(neutral) : l.empty}</span>
        </div>}
        {table ? (
          <div role="table">
            <div className="tr th" role="row" style={{ gridTemplateColumns: cols }}>
              {table.head.map((h, i) => (
                <span key={h} role="columnheader" style={i > 0 ? { textAlign: 'right' } : undefined}>
                  {h}
                </span>
              ))}
            </div>
            {table.rows.map((r) => (
              <div key={r.cells[0]} className="tr" role="row" style={{ gridTemplateColumns: cols }}>
                {r.cells.map((c, i) => (
                  <span
                    key={i}
                    role="cell"
                    style={
                      i === 0
                        ? undefined
                        : {
                            ...num,
                            textAlign: 'right',
                            color: i === 3 ? (r.hit ? 'var(--color-pri)' : 'var(--color-mute)') : undefined,
                            fontWeight: i === 3 && r.hit ? 600 : undefined,
                          }
                    }
                  >
                    {c}
                  </span>
                ))}
              </div>
            ))}
          </div>
        ) : onLoadDemo && !formula.trim() && !mzText.trim() ? (
          <div className="tool-empty"><button className="btn p" onClick={onLoadDemo}>{loadDemoLabel ?? 'Load demo'}</button></div>
        ) : (
          <div className="tr mut">{l.empty}</div>
        )}
      </div>
    </div>
  );
}
