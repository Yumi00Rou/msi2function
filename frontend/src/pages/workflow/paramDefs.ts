// Numeric parameters of steps 03–06: label, explanation, range. Ranges are the
// same as Go's validation (internal/project/params36.go); the panel refuses
// out-of-range values before they are saved. The labels also name the
// parameters in the run history ("log2FC threshold 0.5 → 0.25").

import type { TKey } from '../../i18n';
import type { T } from '../../i18n';

export interface NumDef {
  /** Path inside the step's parameter object, e.g. "log2fc" or "weights.pseudo". */
  key: string;
  label: TKey;
  hint: TKey;
  min: number;
  max: number;
  /** min itself is not allowed (value must be > min). */
  loOpen?: boolean;
  int?: boolean;
  unit?: string;
}

export const NUM: Record<'s3' | 's4' | 's5' | 's6', Record<string, NumDef>> = {
  s3: {
    log2fc: { key: 'log2fc', label: 'pLog2fc', hint: 'pLog2fcH', min: 0, max: 20 },
    fdr: { key: 'fdr', label: 'pFdr', hint: 'pFdrH', min: 0, max: 1, loOpen: true },
    tilePixels: { key: 'tilePixels', label: 'pTile', hint: 'pTileH', min: 2, max: 500, int: true, unit: 'px' },
    regionMinPixels: { key: 'regionMinPixels', label: 'pRegionMin', hint: 'pRegionMinH', min: 1, max: 100000, int: true, unit: 'px' },
  },
  s4: {
    precursorPpm: { key: 'precursorPpm', label: 'pPrecPpm', hint: 'pPrecPpmH', min: 0, max: 1000, loOpen: true, unit: 'ppm' },
    fragmentPpm: { key: 'fragmentPpm', label: 'pFragPpm', hint: 'pFragPpmH', min: 0, max: 1000, loOpen: true, unit: 'ppm' },
    minMatchedPeaks: { key: 'minMatchedPeaks', label: 'pMinPeaks', hint: 'pMinPeaksH', min: 1, max: 100, int: true },
    minRho: { key: 'minRho', label: 'pMinRho', hint: 'pMinRhoH', min: 0, max: 1, loOpen: true },
    minMzGap: { key: 'minMzGap', label: 'pMzGap', hint: 'pMzGapH', min: 0, max: 500, loOpen: true, unit: 'Da' },
    workers: { key: 'workers', label: 'workers', hint: 'workersHint', min: 1, max: 64, int: true },
  },
  s5: {
    minPriorityScore: { key: 'minPriorityScore', label: 'pMinScore', hint: 'pMinScoreH', min: 0, max: 1 },
    ms1Ppm: { key: 'ms1Ppm', label: 'pMs1Ppm', hint: 'pMs1PpmH', min: 0, max: 1000, loOpen: true, unit: 'ppm' },
    'weights.pseudo': { key: 'weights.pseudo', label: 'pWPseudo', hint: 'pWeightsH', min: 0, max: 100 },
    'weights.ms1': { key: 'weights.ms1', label: 'pWMs1', hint: 'pWeightsH', min: 0, max: 100 },
    'weights.spatial': { key: 'weights.spatial', label: 'pWSpatial', hint: 'pWeightsH', min: 0, max: 100 },
    'weights.cluster': { key: 'weights.cluster', label: 'pWCluster', hint: 'pWeightsH', min: 0, max: 100 },
  },
  s6: {
    kMin: { key: 'kMin', label: 'pKMin', hint: 'pKRangeH', min: 2, max: 15, int: true },
    kMax: { key: 'kMax', label: 'pKMax', hint: 'pKRangeH', min: 2, max: 15, int: true },
    k: { key: 'k', label: 'pK', hint: 'pKH', min: 2, max: 15, int: true },
    minModuleSize: { key: 'minModuleSize', label: 'pMinModule', hint: 'pMinModuleH', min: 1, max: 1000, int: true },
  },
};

/** Error text for a typed value, or null when it can be saved. */
export function numError(d: NumDef, raw: string, t: T): string | null {
  const s = raw.trim();
  const n = Number(s);
  if (!s || !Number.isFinite(n)) return t('vNumber');
  if (d.int && !Number.isInteger(n)) return t('vInteger');
  if (n > d.max || n < d.min || (d.loOpen && n === d.min)) return t(d.loOpen ? 'vRangeOpen' : 'vRange', { a: d.min, b: d.max });
  return null;
}

/** Labels of the other parameters, for the run history (key = "<step>.<path>"). */
const OTHER: Record<string, TKey> = {
  's2.reference': 'refRegion', 's2.comparison': 'cmpRegion', 's2.exclude': 'exclRegions', 's2.method': 'rmLabel',
  's3.pAdjust': 'pPAdjust', 's4.ionMode': 'ionMode', 's4.adducts': 'adducts', 's6.kMode': 'pKMode',
};

export function paramLabel(key: string, t: T): string {
  const [step, ...rest] = key.split('.');
  const path = rest.join('.');
  const d = (NUM as Record<string, Record<string, NumDef>>)[step]?.[path];
  if (d) return t(d.label);
  if (OTHER[key]) return t(OTHER[key]);
  return path || key;
}

/** Human value for the history list. */
export function paramValue(key: string, v: unknown, t: T): string {
  if (v == null) return '—';
  if (key === 's4.adducts') return Array.isArray(v) && v.length ? v.join(', ') : t('allAdducts');
  if (key === 's4.ionMode') return v === 'positive' ? t('posMode') : t('negMode');
  if (key === 's6.kMode') return v === 'fixed' ? t('kModeFixed') : t('kModeAuto');
  if (key === 's3.pAdjust') return v === 'bonferroni' ? 'Bonferroni' : v === 'holm' ? 'Holm' : 'BH';
  if (Array.isArray(v)) return v.length ? v.join(', ') : t('none_');
  return String(v);
}

/** Flattens object values (s5 weights) so each sub-parameter gets its own line. */
export function flatChanges(changed: { key: string; then: unknown; now: unknown }[] | null): { key: string; then: unknown; now: unknown }[] {
  const out: { key: string; then: unknown; now: unknown }[] = [];
  for (const c of changed ?? []) {
    const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
    if (isObj(c.then) || isObj(c.now)) {
      const a = isObj(c.then) ? c.then : {}, b = isObj(c.now) ? c.now : {};
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push({ key: `${c.key}.${k}`, then: a[k], now: b[k] });
      }
    } else out.push(c);
  }
  return out;
}
