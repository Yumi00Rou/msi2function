// Pure mass-calculation helpers for the Mass Calculator tool (no React).
// Monoisotopic masses: most abundant isotope, NIST/AME2016 atomic masses (u).

export const ELECTRON_MASS = 0.000548579909;

export const MONO_MASS: Readonly<Record<string, number>> = {
  H: 1.00782503223,
  B: 11.00930536,
  C: 12,
  N: 14.00307400443,
  O: 15.99491461957,
  F: 18.99840316273,
  Na: 22.989769282,
  Mg: 23.985041697,
  Si: 27.97692653465,
  P: 30.97376199842,
  S: 31.9720711744,
  Cl: 34.968852682,
  K: 38.9637064864,
  Ca: 39.962590863,
  Li: 7.0160034366,
  Mn: 54.93804391,
  Fe: 55.93493633,
  Co: 58.93319429,
  Ni: 57.93534241,
  Cu: 62.92959772,
  Zn: 63.92914201,
  Se: 79.9165218,
  Br: 78.9183376,
  I: 126.9044719,
};

export type Composition = Record<string, number>;

/** Parse a molecular formula, e.g. "C6H12O6", "(CH2)3", "CuSO4.5H2O", "C2H5[OH]". */
export function parseFormula(formula: string): Composition {
  const s = formula.replace(/\s+/g, '');
  if (!s) throw new Error('Empty formula');
  let i = 0;

  const readInt = (): number | null => {
    const m = /^\d+/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return parseInt(m[0], 10);
  };
  const addInto = (dst: Composition, src: Composition, k: number) => {
    for (const [el, n] of Object.entries(src)) dst[el] = (dst[el] ?? 0) + n * k;
  };

  // group := (element count? | '(' group ')' count? | '[' group ']' count?)+
  const parseGroup = (close: string | null): Composition => {
    const out: Composition = {};
    let any = false;
    while (i < s.length) {
      const ch = s[i];
      if (ch === '(' || ch === '[') {
        i++;
        const inner = parseGroup(ch === '(' ? ')' : ']');
        const n = readInt() ?? 1;
        addInto(out, inner, n);
        any = true;
      } else if (ch === ')' || ch === ']') {
        if (ch !== close) throw new Error(`Unexpected '${ch}' at position ${i + 1}`);
        if (!any) throw new Error('Empty parentheses');
        i++;
        return out;
      } else if (/[A-Z]/.test(ch)) {
        let sym = ch;
        if (i + 1 < s.length && /[a-z]/.test(s[i + 1])) sym += s[i + 1];
        if (!(sym in MONO_MASS)) throw new Error(`Unknown element '${sym}'`);
        i += sym.length;
        const n = readInt() ?? 1;
        out[sym] = (out[sym] ?? 0) + n;
        any = true;
      } else if (ch === '.' || ch === '·' || ch === '*') {
        if (close) throw new Error(`Unexpected '${ch}' inside parentheses`);
        break;
      } else {
        throw new Error(`Invalid character '${ch}' at position ${i + 1}`);
      }
    }
    if (close) throw new Error(`Missing '${close}'`);
    if (!any) throw new Error('Empty formula part');
    return out;
  };

  const total: Composition = {};
  let first = true;
  while (i < s.length || first) {
    if (!first) i++; // skip separator
    const coef = readInt() ?? 1;
    addInto(total, parseGroup(null), coef);
    first = false;
  }
  for (const k of Object.keys(total)) if (total[k] === 0) delete total[k];
  return total;
}

/** Monoisotopic neutral mass of a formula string or composition. */
export function monoisotopicMass(formula: string | Composition): number {
  const comp = typeof formula === 'string' ? parseFormula(formula) : formula;
  let m = 0;
  for (const [el, n] of Object.entries(comp)) m += MONO_MASS[el] * n;
  return m;
}

export type Polarity = 'positive' | 'negative';
export type IonModeSel = Polarity | 'both';

export interface Adduct {
  name: string;
  polarity: Polarity;
  /** number of M in the ion */
  mult: number;
  /** signed charge */
  charge: number;
  /** neutral-atom mass added (negative = removed); electrons handled via charge */
  delta: number;
}

const H = MONO_MASS.H;
const H2O = 2 * MONO_MASS.H + MONO_MASS.O;

export const ADDUCTS: readonly Adduct[] = [
  { name: '[M+H]+', polarity: 'positive', mult: 1, charge: 1, delta: H },
  { name: '[M+Na]+', polarity: 'positive', mult: 1, charge: 1, delta: MONO_MASS.Na },
  { name: '[M+K]+', polarity: 'positive', mult: 1, charge: 1, delta: MONO_MASS.K },
  { name: '[M+NH4]+', polarity: 'positive', mult: 1, charge: 1, delta: MONO_MASS.N + 4 * H },
  { name: '[M+H-H2O]+', polarity: 'positive', mult: 1, charge: 1, delta: H - H2O },
  { name: '[M+2H]2+', polarity: 'positive', mult: 1, charge: 2, delta: 2 * H },
  { name: '[M]+', polarity: 'positive', mult: 1, charge: 1, delta: 0 },
  { name: '[M-H]-', polarity: 'negative', mult: 1, charge: -1, delta: -H },
  { name: '[M+Cl]-', polarity: 'negative', mult: 1, charge: -1, delta: MONO_MASS.Cl },
  { name: '[M+HCOO]-', polarity: 'negative', mult: 1, charge: -1, delta: monoisotopicMass({ C: 1, H: 1, O: 2 }) },
  { name: '[M+CH3COO]-', polarity: 'negative', mult: 1, charge: -1, delta: monoisotopicMass({ C: 2, H: 3, O: 2 }) },
  { name: '[M-H-H2O]-', polarity: 'negative', mult: 1, charge: -1, delta: -H - H2O },
  { name: '[M-2H]2-', polarity: 'negative', mult: 1, charge: -2, delta: -2 * H },
];

export function adductsFor(mode: IonModeSel): Adduct[] {
  return ADDUCTS.filter((a) => mode === 'both' || a.polarity === mode);
}

/** Ion m/z = (mult*M + delta - charge*e) / |charge|. */
export function ionMz(M: number, a: Adduct): number {
  return (a.mult * M + a.delta - a.charge * ELECTRON_MASS) / Math.abs(a.charge);
}

/** Neutral monoisotopic mass M implied by an observed m/z for the given adduct. */
export function neutralFromMz(mz: number, a: Adduct): number {
  return (mz * Math.abs(a.charge) - a.delta + a.charge * ELECTRON_MASS) / a.mult;
}

/** (observed - theoretical) / theoretical * 1e6 */
export function ppmError(observed: number, theoretical: number): number {
  return ((observed - theoretical) / theoretical) * 1e6;
}
