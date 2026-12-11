// All fake data lives here. The mock backend (src/api/mockBackend.ts) serves it through the
// same Backend interface Go implements, so pages never import this file directly.
// Values in [brackets] are unknown facts, not real measurements.

import type {
  Cell,
  Env,
  IonMode,
  Manifest,
  Project,
  ProjectParams,
  Region,
  ResultPayload,
  RunRecord,
  Settings,
  StepId,
  Tool,
} from '../api/types';
import { DEFAULT_S3, DEFAULT_S4, DEFAULT_S5, DEFAULT_S6 } from '../api/types';

export const MOCK_TOOL_VERSION = 'msidataset 0.2.1.9000';
export const MOCK_REF_VERSION = '2026.12.1';

const params = (ref: string, cmp: string, exclude: string[], ion: IonMode = 'negative'): ProjectParams => ({
  s2: { reference: ref, comparison: cmp, exclude },
  s3: { ...DEFAULT_S3 },
  s4: { ...DEFAULT_S4, ionMode: ion, workers: 4 },
  s5: { ...DEFAULT_S5, weights: { ...DEFAULT_S5.weights } },
  s6: { ...DEFAULT_S6 },
});

const LIVER: Region[] = [
  { name: 'periportal', pixels: 1200 },
  { name: 'pericentral', pixels: 1104 },
  { name: 'VESSEL', pixels: 310 },
];
const BRAIN: Region[] = [
  { name: 'cortex', pixels: 2410 },
  { name: 'striatum', pixels: 1630 },
  { name: 'background', pixels: 880 },
];

export function mockProjects(): Project[] {
  return [
    {
      id: 'liver-demo',
      name: 'Liver demo',
      desc: 'Example data that ships with MSI2Function',
      created: '2026-12-03T10:00:00Z',
      data: { format: 'imzml', files: ['data/sample.imzML', 'data/sample.ibd'], bytes: 1_284_000_000 },
      labels: { file: 'data/labels.tsv', regions: LIVER },
      params: params('periportal', 'pericentral', ['VESSEL']),
      steps: {
        s1: { status: 'done', lastRun: '20261203-101500-s1', exit: 0 },
        s2: { status: 'done', lastRun: '20261203-101620-s2', exit: 0 },
        s3: { status: 'done', lastRun: '20261203-101845-s3', exit: 0 },
        s4: { status: 'ready' },
        s5: { status: 'blocked' },
        s6: { status: 'blocked' },
      },
      plan: ['s1', 's2', 's3', 's4', 's5', 's6'],
    },
    {
      id: 'brain-b',
      name: 'Brain section B',
      desc: '',
      created: '2026-12-01T09:12:00Z',
      data: { format: 'imzml', files: ['data/brain_01.imzML', 'data/brain_01.ibd'], bytes: 2_050_000_000 },
      labels: { file: 'data/regions.tsv', regions: BRAIN },
      params: params('cortex', 'striatum', ['background']),
      steps: {
        s1: { status: 'done', lastRun: '20261201-093000-s1', exit: 0 },
        s2: { status: 'done', lastRun: '20261201-093210-s2', exit: 0 },
        s3: { status: 'done', lastRun: '20261201-093600-s3', exit: 0 },
        s4: { status: 'done', lastRun: '20261201-101100-s4', exit: 0 },
        s5: { status: 'insufficient', lastRun: '20261201-101530-s5', exit: 3, note: 'INSUFFICIENT_FEATURES' },
        s6: { status: 'blocked' },
      },
      plan: ['s1', 's2', 's3', 's4', 's5', 's6'],
    },
    {
      id: 'kidney-c',
      name: 'Kidney pilot',
      desc: '',
      created: '2026-12-02T15:40:00Z',
      data: null,
      labels: null,
      params: params('', '', []),
      steps: {},
      plan: ['s1', 's2', 's3', 's4', 's5', 's6'],
    },
  ];
}

export function mockTools(): Tool[] {
  return [
    { id: 'msi', kind: 'analysis', installed: true, version: '0.2.1.9000', bytes: 1_900_000_000 },
    {
      id: 'ref',
      kind: 'reference',
      installed: true,
      version: MOCK_REF_VERSION,
      bytes: 640_000_000,
      // Matches reference pack 2026.12.1, which carries positive-mode resources (positive/resources.yaml).
      resources: { negative: true, positive: true },
    },
  ];
}

const run = (
  id: string,
  projectId: string,
  stepId: StepId,
  status: RunRecord['status'],
  durationSec: number,
  exit: number,
  p?: Partial<ProjectParams>,
): RunRecord => ({
  id,
  projectId,
  stepId,
  status,
  started: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(9, 11)}:${id.slice(11, 13)}:${id.slice(13, 15)}`,
  durationSec,
  exit,
  params: p,
  versions: { tool: MOCK_TOOL_VERSION, reference: ['s4', 's5', 's6'].includes(stepId) ? MOCK_REF_VERSION : null },
});

export function mockRuns(): RunRecord[] {
  const lp = params('periportal', 'pericentral', ['VESSEL']);
  const bp = params('cortex', 'striatum', ['background']);
  return [
    run('20261203-101845-s3', 'liver-demo', 's3', 'done', 74, 0, { s2: lp.s2, s3: lp.s3 }),
    run('20261203-095210-s3', 'liver-demo', 's3', 'done', 71, 0, { s2: lp.s2, s3: { ...lp.s3, log2fc: 0.5, pAdjust: 'holm' } }),
    run('20261203-101620-s2', 'liver-demo', 's2', 'done', 21, 0, { s2: lp.s2 }),
    run('20261203-101500-s1', 'liver-demo', 's1', 'done', 52, 0),
    run('20261201-101530-s5', 'brain-b', 's5', 'insufficient', 33, 3, { s4: bp.s4 }),
    run('20261201-101100-s4', 'brain-b', 's4', 'done', 241, 0, { s4: bp.s4 }),
    run('20261201-100200-s4', 'brain-b', 's4', 'failed', 18, 1, { s4: { ...DEFAULT_S4, ionMode: 'negative', workers: 16 } }),
    run('20261201-093600-s3', 'brain-b', 's3', 'done', 88, 0, { s2: bp.s2 }),
    run('20261201-093210-s2', 'brain-b', 's2', 'done', 19, 0, { s2: bp.s2 }),
    run('20261201-093000-s1', 'brain-b', 's1', 'done', 61, 0),
  ];
}

export function mockSettings(): Settings {
  return { lang: 'zh', dataRoot: 'C:\\MSI2Function', workers: 4, advanced: false, notify: true, restoreLast: true, theme: 'system', referenceSource: HF_REF_URL };
}

/** Same default as Go settings.DefaultReferenceSource. */
export const HF_REF_URL = 'https://huggingface.co/datasets/NanyangTechnologicalUniversity/msi2function/resolve/main/reference/msidataset-reference-2026.12.1.tar.gz';

export function mockEnv(): Env {
  return { platform: 'windows', version: '0.1.0-preview', dataRoot: 'C:\\MSI2Function', memoryBytes: 32 * 1024 ** 3 };
}

// ---------------------------------------------------------------------------
// Deterministic fake results

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}
function gauss(r: () => number) {
  const u = Math.max(r(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const r4 = (x: number) => Math.round(x * 10000) / 10000;

export function mockManifest(step: StepId, project?: Project): Manifest {
  const files: Record<StepId, Manifest['files']> = {
    s1: [{ name: 'summary.json', kind: 'json', title: 'Dataset summary' }],
    s2: [{ name: 'regions.tsv', kind: 'table', rows: 3, title: 'Regions' }],
    s3: [
      { name: 'de_features.tsv', kind: 'table', rows: 3391, title: 'Differential features' },
      { name: 'volcano.png', kind: 'plot', title: 'Volcano plot' },
    ],
    s4: [
      { name: 'pseudo_ms2_pairs.tsv', kind: 'table', rows: 5820, title: 'Pseudo-MS2 pairs' },
      { name: 'spectral_hits.tsv', kind: 'table', rows: 412, title: 'Library hits' },
    ],
    s5: [{ name: 'mfc_candidates.tsv', kind: 'table', rows: 268, title: 'Candidates' }],
    s6: [
      { name: 'k_selection.tsv', kind: 'table', rows: 11, title: 'k selection' },
      { name: 'modules.tsv', kind: 'table', rows: 412, title: 'Modules' },
      { name: 'neighbors.tsv', kind: 'table', rows: 2060, title: 'Neighbors' },
      { name: 'evidence/M1.json', kind: 'json', title: 'Evidence · M1' },
      { name: 'evidence/M2.json', kind: 'json', title: 'Evidence · M2' },
      { name: 'evidence/M3.json', kind: 'json', title: 'Evidence · M3' },
    ],
  };
  const st = project?.steps[step];
  const m: Manifest = { step, status: null, files: files[step], to: step, skipped: [], counts: {}, details: {}, versions: { tool: MOCK_TOOL_VERSION } };
  if (['s3', 's4', 's5'].includes(step)) m.counts = { de_features: 412 };
  if (st?.exit === 3) {
    m.status = st.note ?? 'INSUFFICIENT_FEATURES';
    if (m.status === 'UNRESOLVED_REGIONS') {
      m.details = { missing_regions: unresolvedRegions(project!) };
      m.files = [];
    }
  }
  return m;
}

/** Mock rule: a region with fewer than 400 pixels cannot fill the paired 20 x 20 blocks. */
export function unresolvedRegions(p: Project): string[] {
  const { reference, comparison } = p.params.s2;
  return (p.labels?.regions ?? []).filter((r) => (r.name === reference || r.name === comparison) && r.pixels < 400).map((r) => r.name);
}

const ROWS = 200; // GetResult returns at most the first N rows

function table(name: string, columns: string[], rows: Cell[][], total?: number): ResultPayload {
  return { kind: 'table', name, columns, rows: rows.slice(0, ROWS), total: total ?? rows.length };
}

const ADDUCTS: Record<IonMode, string[]> = {
  negative: ['[M-H]-', '[M+Cl]-'],
  positive: ['[M+H]+', '[M+Na]+', '[M+K]+'],
};
const COMPOUNDS = [
  ['HMDB0000122', 'D-Glucose'],
  ['HMDB0000148', 'L-Glutamic acid'],
  ['HMDB0000220', 'Palmitic acid'],
  ['HMDB0000207', 'Oleic acid'],
  ['HMDB0000067', 'Cholesterol'],
  ['HMDB0000094', 'Citric acid'],
  ['HMDB0000125', 'Glutathione'],
  ['HMDB0000538', 'ATP'],
  ['HMDB0001015', 'Taurocholic acid'],
  ['HMDB0000564', 'Phosphocholine'],
];

/** de_features rows: feature, mz, log2fc, p, fdr, direction, is_de */
export function mockDeRows(project: Project, n = 420): Cell[][] {
  const r = rng(hash(project.id + project.params.s2.reference + project.params.s2.comparison));
  const { reference, comparison } = project.params.s2;
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const effect = r() < 0.2 ? gauss(r) * 1.4 : gauss(r) * 0.18;
    const z = Math.abs(effect) * (6 + r() * 6) + Math.abs(gauss(r)) * 0.8;
    const p = Math.min(1, Math.exp(-z * 1.15));
    const fdr = Math.min(1, p * (1.6 + r() * 2));
    const mz = 100 + r() * 900;
    const isDe = fdr < 0.05 && Math.abs(effect) > 0.25;
    rows.push([
      `F${String(i + 1).padStart(4, '0')}`,
      r4(mz),
      r4(effect),
      Number(p.toExponential(3)),
      Number(fdr.toExponential(3)),
      effect >= 0 ? comparison : reference,
      isDe,
    ]);
  }
  rows.sort((a, b) => (a[4] as number) - (b[4] as number));
  return rows;
}

export function mockResult(project: Project, step: StepId, name: string): ResultPayload {
  const r = rng(hash(project.id + name));
  const ion = project.params.s4.ionMode;
  if (name === 'manifest.json') return { kind: 'json', name, data: mockManifest(step, project) };
  switch (name) {
    case 'summary.json':
      return {
        kind: 'json',
        name,
        data: { pixels: 2614, features: 3391, mz_min: 100.0021, mz_max: 999.8764, mz_axis: 'aligned', width: 64, height: 44 },
      };
    case 'regions.tsv': {
      const { reference, comparison } = project.params.s2;
      const rows = (project.labels?.regions ?? []).map((g) => [
        g.name,
        g.pixels,
        g.name === reference ? 'reference' : g.name === comparison ? 'comparison' : 'excluded',
      ]);
      return table(name, ['region', 'pixels', 'role'], rows);
    }
    case 'de_features.tsv':
      return table(name, ['feature', 'mz', 'log2fc', 'p', 'fdr', 'direction', 'is_de'], mockDeRows(project), 3391);
    case 'pseudo_ms2_pairs.tsv': {
      const rows: Cell[][] = Array.from({ length: 60 }, (_, i) => {
        const pre = 200 + r() * 700;
        return [`F${String(1 + Math.floor(r() * 400)).padStart(4, '0')}`, r4(pre), r4(pre - 18 - r() * 150), r4(0.6 + r() * 0.38), i % 3 === 0 ? 'block' : 'global'];
      });
      return table(name, ['precursor', 'precursor_mz', 'fragment_mz', 'spearman_rho', 'scope'], rows, 5820);
    }
    case 'spectral_hits.tsv': {
      const rows: Cell[][] = Array.from({ length: 40 }, () => {
        const c = COMPOUNDS[Math.floor(r() * COMPOUNDS.length)];
        return [`F${String(1 + Math.floor(r() * 400)).padStart(4, '0')}`, r4(150 + r() * 700), c[0], c[1], ADDUCTS[ion][Math.floor(r() * ADDUCTS[ion].length)], r4(0.5 + r() * 0.48)];
      }).sort((a, b) => (b[5] as number) - (a[5] as number));
      return table(name, ['feature', 'precursor_mz', 'hmdb_id', 'name', 'adduct', 'score'], rows, 412);
    }
    case 'mfc_candidates.tsv': {
      const rows: Cell[][] = Array.from({ length: 50 }, (_, i) => {
        const c = COMPOUNDS[Math.floor(r() * COMPOUNDS.length)];
        const kept = i % 4 !== 3;
        return [`F${String(1 + Math.floor(r() * 400)).padStart(4, '0')}`, c[0], c[1], ADDUCTS[ion][i % ADDUCTS[ion].length], r4(r()), kept ? 'kept' : 'excluded', kept ? '' : ['mass error > 5 ppm', 'no pseudo-MS2 support', 'duplicate adduct'][i % 3]];
      }).sort((a, b) => (b[4] as number) - (a[4] as number));
      return table(name, ['feature', 'hmdb_id', 'name', 'adduct', 'mfc', 'decision', 'reason'], rows, 268);
    }
    case 'k_selection.tsv': {
      // Same columns as msidataset select_k(): difference = silhouette - null_mean.
      const s6 = project.params.s6 ?? DEFAULT_S6;
      const [kMin, kMax] = s6.kMode === 'fixed' ? [s6.k, s6.k] : [s6.kMin, s6.kMax];
      const rows: Cell[][] = [];
      for (let k: number = kMin; k <= kMax; k++) {
        const sil = r4(0.35 + 0.3 * Math.exp(-((k - 6) ** 2) / 8) + r() * 0.04);
        const nul = r4(0.22 + 0.02 * k + r() * 0.02);
        const minSize = Math.max(1, Math.round(60 / k - k + r() * 3));
        rows.push([k, sil, nul, r4(sil - nul), minSize, minSize >= s6.minModuleSize, false]);
      }
      const elig = rows.filter((x) => x[5]);
      const best = (elig.length ? elig : rows).reduce((a, b) => ((b[3] as number) > (a[3] as number) ? b : a), rows[0]);
      if (best) best[6] = true;
      return table(name, ['k', 'silhouette', 'null_mean', 'difference', 'min_cluster_size', 'eligible', 'selected'], rows);
    }
    case 'modules.tsv': {
      const rows: Cell[][] = Array.from({ length: 48 }, (_, i) => [`M${1 + (i % 6)}`, `F${String(1 + Math.floor(r() * 400)).padStart(4, '0')}`, r4(0.55 + r() * 0.44)]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      return table(name, ['module', 'feature', 'stability'], rows, 412);
    }
    case 'neighbors.tsv': {
      const rows: Cell[][] = Array.from({ length: 40 }, (_, i) => {
        const c = COMPOUNDS[Math.floor(r() * COMPOUNDS.length)];
        return [`F${String(1 + Math.floor(r() * 400)).padStart(4, '0')}`, (i % 5) + 1, c[0], c[1], r4(0.7 + r() * 0.29)];
      });
      return table(name, ['feature', 'rank', 'hmdb_id', 'name', 'cosine'], rows, 2060);
    }
    default:
      if (name.startsWith('evidence/')) {
        const mod = name.replace('evidence/', '').replace('.json', '');
        return {
          kind: 'json',
          name,
          data: {
            module: mod,
            n_features: 40 + Math.floor(r() * 60),
            representatives: [0, 1, 2].map(() => `F${String(1 + Math.floor(r() * 400)).padStart(4, '0')}`),
            top_candidates: [0, 1, 2].map(() => COMPOUNDS[Math.floor(r() * COMPOUNDS.length)][1]),
            pathways: ['[pathway A]', '[pathway B]'],
            direction: project.params.s2.comparison,
          },
        };
      }
      if (name === 'volcano.png') return { kind: 'image', name, path: '' };
      throw { message: 'This result file does not exist.', detail: `mock: no generator for ${name}` };
  }
}

/** A smooth synthetic ion image (lobule-like pattern), values 0–1, row-major. Mock-only. */
export function mockIonImage(width: number, height: number, mzIndex: number): Float32Array {
  const out = new Float32Array(width * height);
  const r = rng(97 + mzIndex * 13);
  const centres = Array.from({ length: 7 }, () => [r() * width, r() * height]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = ((x - width / 2) / (width * 0.48)) ** 2 + ((y - height / 2) / (height * 0.47)) ** 2 < 1;
      if (!inside) continue;
      let d = Infinity;
      for (const [cx, cy] of centres) d = Math.min(d, Math.hypot(x - cx, y - cy));
      const v = mzIndex % 2 === 0 ? Math.exp(-d / 6) : 1 - Math.exp(-d / 5);
      out[y * width + x] = Math.max(0, Math.min(1, v * 0.85 + r() * 0.15));
    }
  }
  return out;
}

export const MOCK_ION_MZ = [255.2330, 303.2330, 885.5499];

/** Realistic log lines for a stage. Mock-only wording. */
export function mockStageLog(stage: string, project: Project): string[] {
  const p = project.params;
  const L: Record<string, string[]> = {
    read_msi_data: [`Reading ${project.data?.files[0] ?? 'data'} (${project.data?.format ?? 'imzml'})`, 'Parsed 2614 pixels, 3391 m/z bins (aligned axis)'],
    define_roi: [`Labels: ${project.labels?.file ?? '[labels].tsv'}`, `Reference = ${p.s2.reference}, comparison = ${p.s2.comparison}, excluded = ${p.s2.exclude.join(', ') || 'none'}`],
    detect_de_features: [`Paired ${p.s3?.tilePixels ?? 20} x ${p.s3?.tilePixels ?? 20} pixel blocks: 38 usable`, `412 features with adjusted p < ${p.s3?.fdr ?? 0.05} and |log2FC| > ${p.s3?.log2fc ?? 0.25}`],
    generate_pseudo_ms2: ['Correlating ion images of 412 DE features', '5820 precursor-fragment pairs (Spearman rho >= 0.6)'],
    match_spectral_library: [`Ion mode ${p.s4.ionMode}, workers = ${p.s4.workers}`, 'Matched 412 pseudo-MS2 spectra against the library'],
    calculate_mfc: ['Scoring metabolite-feature candidates', '268 candidates kept, 97 excluded'],
    embed_features: ['Embedding 412 features'],
    select_k: [`Testing k = ${p.s6?.kMin ?? 2}..${p.s6?.kMax ?? 8}`, 'Selected k = 6'],
    cluster_features: ['Clustering into 6 modules (100 bootstrap rounds)'],
    select_representatives: ['3 representatives per module'],
    retrieve_neighbors: ['Retrieving 5 nearest library entries per feature'],
    build_llm_evidence: ['Writing evidence/M1.json … evidence/M6.json'],
  };
  return L[stage] ?? [];
}
