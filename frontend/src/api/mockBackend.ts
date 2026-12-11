// In-browser stand-in for the Go App. Implements the same Backend interface and pushes the
// same events (CONTRACT §8) with realistic timing, so the store cannot tell the difference.

import {
  REF_STEPS,
  STEP_IDS,
  STEP_STAGES,
  type ApiError,
  type Backend,
  type HFTokenInfo,
  type EventMap,
  type EventName,
  type DataGrid,
  type ExportOptions,
  type ParamStep,
  type Project,
  type Region,
  type RegionEdit,
  type S2Params,
  type HistoryEntry,
  type ParamChange,
  type SegParams,
  type RunRecord,
  type Script,
  type StepId,
  type StepStatus,
  type ToolId,
  type ToolPhase,
  ADDUCTS,
  DEFAULT_S3,
  DEFAULT_S5,
  DEFAULT_S6,
} from './types';
import {
  MOCK_REF_VERSION,
  MOCK_TOOL_VERSION,
  mockEnv,
  mockProjects,
  mockResult,
  mockRuns,
  mockSettings,
  mockStageLog,
  mockTools,
  unresolvedRegions,
} from '../mock/data';
import { CATEGORICAL } from '../pages/tools/plots/colormaps';
import { createMockHE } from './mockHE';

type Handler<K extends EventName> = (p: EventMap[K]) => void;

const clone = <T,>(x: T): T => (x === undefined ? x : (JSON.parse(JSON.stringify(x)) as T));
const err = (message: string, detail: string): ApiError => ({ message, detail });
const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d = new Date()) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const clock = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

const FINISHED: StepStatus[] = ['done', 'insufficient', 'failed', 'stopped'];

/** Recompute ready / blocked for steps that have no result of their own. */
function settle(p: Project) {
  STEP_IDS.forEach((id, i) => {
    const cur = p.steps[id]?.status;
    if (cur && cur !== 'ready' && cur !== 'blocked') return;
    let ok: boolean;
    if (i === 0) ok = true;
    else {
      const prev = p.steps[STEP_IDS[i - 1]]?.status;
      ok = prev === 'done' || prev === 'stale';
    }
    p.steps[id] = { ...(p.steps[id] ?? {}), status: ok ? 'ready' : 'blocked' };
  });
}

function markStale(p: Project, from: StepId) {
  const start = STEP_IDS.indexOf(from);
  STEP_IDS.forEach((id, i) => {
    const st = p.steps[id];
    if (i >= start && st && FINISHED.includes(st.status)) p.steps[id] = { ...st, status: 'stale' };
  });
}

const trash = new Map<string, Project>();

// ---- steps 03-06 parameters and run history (mirror Go params36.go / runner/history.go)
function badRange(name: string, v: number, lo: number, hi: number, loOpen = false, int = false): ApiError | null {
  if (!Number.isFinite(v) || v < lo || v > hi || (loOpen && v === lo) || (int && !Number.isInteger(v))) {
    return err(loOpen ? `Parameter ${name} must be larger than ${lo} and at most ${hi}.` : `Parameter ${name} must be between ${lo} and ${hi}.`, `mock: ${name} = ${v}`);
  }
  return null;
}
function checkParams(step: string, v: Record<string, unknown>): ApiError | null {
  const n = (k: string) => Number(v[k]);
  const checks: [string, number, number, number, boolean?, boolean?][] =
    step === 's3' ? [['log2fc', n('log2fc'), 0, 20], ['fdr', n('fdr'), 0, 1, true], ['tilePixels', n('tilePixels'), 2, 500, false, true], ['regionMinPixels', n('regionMinPixels'), 1, 100000, false, true]]
    : step === 's4' ? [['workers', n('workers'), 1, 64, false, true], ['minRho', n('minRho'), 0, 1, true], ['minMzGap', n('minMzGap'), 0, 500, true], ['precursorPpm', n('precursorPpm'), 0, 1000, true], ['fragmentPpm', n('fragmentPpm'), 0, 1000, true], ['minMatchedPeaks', n('minMatchedPeaks'), 1, 100, false, true]]
    : step === 's5' ? [['ms1Ppm', n('ms1Ppm'), 0, 1000, true], ['minPriorityScore', n('minPriorityScore'), 0, 1], ...Object.entries((v.weights ?? {}) as Record<string, number>).map(([k, x]) => [`weights.${k}`, x, 0, 100] as [string, number, number, number])]
    : step === 's6' ? [['kMin', n('kMin'), 2, 15, false, true], ['kMax', n('kMax'), 2, 15, false, true], ['k', n('k'), 2, 15, false, true], ['minModuleSize', n('minModuleSize'), 1, 1000, false, true]]
    : [];
  for (const c of checks) {
    const e = badRange(c[0], c[1], c[2], c[3], c[4], c[5]);
    if (e) return e;
  }
  if (step === 's3' && !['BH', 'bonferroni', 'holm'].includes(String(v.pAdjust))) return err('The p-value correction must be BH, Bonferroni or Holm.', 'mock');
  if (step === 's5') {
    const w = v.weights as Record<string, number>;
    if (w.pseudo + w.spatial + w.cluster <= 0) return err('Pseudo-MS2, spatial and cluster weights cannot all be 0.', 'mock');
  }
  if (step === 's6' && n('kMin') > n('kMax')) return err('The k range must satisfy 2 ≤ min ≤ max ≤ 15.', 'mock');
  return null;
}
/** Parameters of one step as a flat map (s4 without workers), like Go stepParams. */
function stepParamsOf(ps: Partial<Project['params']> | undefined, step: StepId): Record<string, unknown> {
  if (!ps) return {};
  const v = step === 's3' ? ps.s3 ?? DEFAULT_S3 : step === 's5' ? ps.s5 ?? DEFAULT_S5 : step === 's6' ? ps.s6 ?? DEFAULT_S6 : step === 's2' ? ps.s2 : step === 's4' ? ps.s4 : undefined;
  if (!v) return {};
  const out = clone(v) as unknown as Record<string, unknown>;
  if (step === 's4') {
    delete out.workers;
    if (Array.isArray(out.adducts) && !out.adducts.length) delete out.adducts;
  }
  return out;
}
function diffParams(then: Record<string, unknown>, now: Record<string, unknown>, step: StepId): ParamChange[] {
  const keys = [...new Set([...Object.keys(then), ...Object.keys(now)])].sort();
  return keys.filter((k) => JSON.stringify(then[k]) !== JSON.stringify(now[k])).map((k) => ({ key: `${step}.${k}`, then: then[k] ?? null, now: now[k] ?? null }));
}

// ---- step 02 regions (mirrors Go internal/regions) -------------------------
const MOCK_GRID: DataGrid = { width: 57, height: 41, xmin: 3, ymin: 3, pixels: 0 };

/** Tissue mask of the mock grid: an ellipse, like the kidney demo section. */
function mockMask(): boolean[] {
  const { width: w, height: h } = MOCK_GRID;
  return Array.from({ length: w * h }, (_, i) => {
    const x = (i % w) / (w - 1) - 0.5;
    const y = Math.floor(i / w) / (h - 1) - 0.5;
    return (x * x) / 0.25 + (y * y) / 0.23 <= 1;
  });
}
MOCK_GRID.pixels = mockMask().filter(Boolean).length;

/** A plausible segmentation result (same shape as msi_tools.R mt_segment). */
function mockSegment(params: SegParams) {
  const { width: w, height: h } = MOCK_GRID;
  const k = params.k;
  let seed = params.seed * 9301 + 49297;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const mask = mockMask();
  const classes = mask.map((on, i) => {
    if (!on) return null;
    const x = (i % w) / (w - 1) - 0.5;
    const y = Math.floor(i / w) / (h - 1) - 0.5;
    const r = Math.sqrt((x * x) / 0.25 + (y * y) / 0.23); // 0 centre … 1 edge
    const band = Math.min(k - 1, Math.floor(Math.pow(1 - r, 0.8) * k + (rnd() - 0.5) * 0.35));
    return Math.max(0, band);
  });
  const sizes = Array.from({ length: k }, (_, c) => classes.filter((v) => v === c).length);
  const cells = Array.from({ length: k }, (_, c) => classes.flatMap((v, i) => (v === c ? [i] : [])));
  const umap = classes.flatMap((v, i) => {
    if (v == null || i % 2) return [];
    const a = (v / k) * Math.PI * 2;
    return [{ x: Math.cos(a) * 6 + (rnd() - 0.5) * 3, y: Math.sin(a) * 6 + (rnd() - 0.5) * 3, c: v, cell: i }];
  });
  return { width: w, height: h, pixel_size: 50, method: params.method, k, classes, sizes, n_features: 300, umap, cells };
}

/** Go regions.ApplyEdits: final regions (merged = place / id / colour of the first member) and raw → final names. */
function applyEdits(raw: Region[], edits: RegionEdit[]): { regions: Region[]; mapping: Record<string, string> } {
  let cur = raw.map((r, i) => ({ ...r, labelId: r.labelId ?? i + 1, color: r.color ?? CATEGORICAL[i % CATEGORICAL.length] }));
  const mapping = Object.fromEntries(raw.map((r) => [r.name, r.name]));
  edits.forEach((e, n) => {
    const to = e.to.trim();
    if (!to) throw err('The region name cannot be empty.', 'mock');
    if (to.toLowerCase() === 'unassigned') throw err('"unassigned" is reserved for unassigned pixels. Choose another name.', 'mock');
    for (const f of e.from) if (!cur.some((r) => r.name === f)) throw err(`Edit ${n + 1}: there is no region "${f}".`, 'mock');
    if (cur.some((r) => r.name === to) && !e.from.includes(to)) throw err(`A region named "${to}" already exists. To combine two regions, use Merge.`, 'mock');
    if (e.op === 'rename') cur = cur.map((r) => (r.name === e.from[0] ? { ...r, name: to } : r));
    else {
      if (e.from.length < 2) throw err('Merge needs at least two regions.', 'mock');
      const first = cur.find((r) => r.name === e.from[0])!;
      const merged = { ...first, name: to, pixels: cur.filter((r) => e.from.includes(r.name)).reduce((a, r) => a + r.pixels, 0) };
      cur = cur.flatMap((r) => (r === first ? [merged] : e.from.includes(r.name) ? [] : [r]));
    }
    for (const k of Object.keys(mapping)) if (e.from.includes(mapping[k])) mapping[k] = to;
  });
  return { regions: cur, mapping };
}

/** Go regions.ReconcileS2: carry reference / comparison / exclude over to the new names. */
function reconcileS2(s2: S2Params, before: Record<string, string>, after: Record<string, string>, final: Region[]): S2Params {
  const targets: Record<string, Set<string>> = {};
  for (const [raw, old] of Object.entries(before)) (targets[old] ??= new Set()).add(after[raw]);
  const exists = new Set(final.map((r) => r.name));
  const conv = (old: string) => (!old ? '' : targets[old]?.size === 1 ? [...targets[old]][0] : exists.has(old) ? old : '');
  const reference = conv(s2.reference);
  let comparison = conv(s2.comparison);
  if (comparison === reference) comparison = '';
  const exclude = [...new Set(s2.exclude.map(conv))].filter((n) => n && n !== reference && n !== comparison);
  return { ...s2, reference, comparison, exclude };
}

/** New raw regions (import or segmentation): edits start empty, s2 kept when its regions still exist. */
function setRegions(p: Project, regions: Region[], extra: Partial<NonNullable<Project['labels']>>) {
  const total = MOCK_GRID.pixels;
  const unassigned = Math.max(0, total - regions.reduce((a, r) => a + r.pixels, 0));
  p.labels = { file: 'regions/labels.tsv', regions, raw: 'regions/labels_raw.tsv', rawRegions: regions, edits: [], unassigned, total, unassignedFraction: unassigned / total, ...extra };
  const names = new Set(regions.map((r) => r.name));
  const s2 = p.params.s2;
  if (!s2 || !names.has(s2.reference) || !names.has(s2.comparison)) {
    const big = [...regions].sort((a, b) => b.pixels - a.pixels);
    p.params.s2 = { reference: big[0]?.name ?? '', comparison: big[1]?.name ?? '', exclude: big.slice(2).map((r) => r.name), method: extra.method };
  } else p.params.s2 = { ...s2, method: extra.method };
  markStale(p, 's2'); // regions feed define_roi (step 02) onwards
  settle(p);
}

export function createMockBackend(opts: { speed?: number } = {}): Backend & {
  on<K extends EventName>(name: K, cb: Handler<K>): () => void;
} {
  const speed = opts.speed && opts.speed > 0 ? opts.speed : 1;
  const ms = (x: number) => Math.round(x / speed);

  let projects = mockProjects();
  projects.forEach(settle);
  projects.forEach((p, i) => { p.dir ??= `C:\\MSI2Function\\projects\\${p.id}`; p.modified ??= ['2026-12-08T16:20:00Z', '2026-12-05T11:02:00Z', '2026-12-02T23:40:00Z'][i] ?? p.created; });
  let tools = mockTools();
  let runs = mockRuns();
  let settings = mockSettings();
  const env = mockEnv();
  const runLogs = new Map<string, string[]>();
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const toolTimers = new Map<ToolId, number>();
  let job: { id: string; projectId: string; timers: number[]; current: { stepId: StepId; runId: string } | null } | null = null;
  let jobSeq = 0;
  const segs = new Map<string, { params: SegParams; result: unknown }>();

  const emit = <K extends EventName>(name: K, payload: EventMap[K]) => {
    listeners.get(name)?.forEach((cb) => cb(payload));
  };
  const later = <T,>(value: T, delay = 60) => new Promise<T>((res) => setTimeout(() => res(clone(value)), ms(delay)));
  const fail = (e: ApiError) => new Promise<never>((_, rej) => setTimeout(() => rej(e), ms(60)));
  const findP = (id: string) => projects.find((p) => p.id === id);
  const exportsMock = new Map<string, { path: string; files: number; opts: ExportOptions }>();
  const toolOf = (id: ToolId) => tools.find((t) => t.id === id)!;

  // ---- run simulation ------------------------------------------------------
  function runQueue(projectId: string, queue: StepId[]) {
    if (!job) return;
    const p = findP(projectId);
    const stepId = queue[0];
    if (!p || !stepId) {
      job = null;
      return;
    }
    const runId = `${stamp()}-${stepId}`;
    const jobId = job.id;
    job.current = { stepId, runId };
    const log: string[] = [];
    runLogs.set(runId, log);
    const record: RunRecord = {
      id: runId,
      projectId,
      stepId,
      status: 'running',
      started: new Date().toISOString(),
      durationSec: null,
      exit: null,
      params: clone(p.params),
      versions: { tool: MOCK_TOOL_VERSION, reference: REF_STEPS.includes(stepId) ? MOCK_REF_VERSION : null },
    };
    runs = [record, ...runs];
    p.steps[stepId] = { ...(p.steps[stepId] ?? {}), status: 'running' };

    const idx = STEP_IDS.indexOf(stepId);
    const stages: { stage: string; step: StepId; cached: boolean }[] = [];
    STEP_IDS.slice(0, idx + 1).forEach((sid) => {
      const cached = sid !== stepId && p.steps[sid]?.status === 'done';
      STEP_STAGES[sid].forEach((stage) => stages.push({ stage, step: sid, cached }));
    });
    const n = stages.length;
    const line = (text: string) => {
      const l = `[${clock()}] ${text}`;
      log.push(l);
      emit('run:log', { jobId, line: l });
    };
    const insufficient = p.id === 'brain-b' && stepId === 's5';
    const unresolved = stepId === 's3' ? unresolvedRegions(p) : [];
    const failing = stepId === 's4' && p.params.s4.workers > 12;

    let t = 0;
    const at = (delay: number, fn: () => void) => job!.timers.push(window.setTimeout(fn, ms((t += delay))));
    at(80, () => {
      line(`Rscript run_stage.R --config runs/${runId}/config.json --outdir runs/${runId}/outputs`);
      line(`${MOCK_TOOL_VERSION} · reference ${REF_STEPS.includes(stepId) ? MOCK_REF_VERSION : '-'} · to = ${stages[n - 1].stage}`);
    });
    stages.forEach((s, i) => {
      const before = Number((i / n).toFixed(3));
      const after = Number(((i + 1) / n).toFixed(3));
      if (s.cached) {
        at(120, () => {
          line(`##PROGRESS ${after.toFixed(3)} cached ${s.stage}`);
          emit('run:progress', { jobId, stepId, fraction: after, stage: s.stage, event: 'cached' });
        });
        return;
      }
      at(200, () => {
        line(`##PROGRESS ${before.toFixed(3)} start ${s.stage}`);
        emit('run:progress', { jobId, stepId, fraction: before, stage: s.stage, event: 'start' });
      });
      mockStageLog(s.stage, p).forEach((l) => at(650, () => line(`${s.stage}: ${l}`)));
      const lastOwn = i === n - 1;
      if (lastOwn && failing) {
        at(700, () => {
          line(`${s.stage}: Error in mclapply(...): cannot allocate memory (workers = ${p.params.s4.workers})`);
          line(`ERROR: Library matching ran out of memory with ${p.params.s4.workers} workers. Lower the matching workers and run again.`);
          finish('failed', 1);
        });
        return;
      }
      at(700, () => {
        line(`##PROGRESS ${after.toFixed(3)} done ${s.stage}`);
        emit('run:progress', { jobId, stepId, fraction: after, stage: s.stage, event: 'done' });
        if (s.step !== stepId) {
          const st = p.steps[s.step] ?? { status: 'ready' as StepStatus };
          if (s.stage === STEP_STAGES[s.step][STEP_STAGES[s.step].length - 1]) p.steps[s.step] = { ...st, status: 'done' };
        }
      });
    });
    at(250, () => {
      if (unresolved.length) {
        line(`res$status = UNRESOLVED_REGIONS: ${unresolved.join(', ')} has too few pixels per 20 x 20 block`);
        finish('insufficient', 3, 'UNRESOLVED_REGIONS');
      } else if (insufficient) {
        line('res$status = INSUFFICIENT_FEATURES: fewer than 5 candidates kept after MFC filtering');
        finish('insufficient', 3);
      } else finish('done', 0);
    });

    function finish(status: 'done' | 'failed' | 'insufficient', exit: number, stageStatus = 'INSUFFICIENT_FEATURES') {
      const prev = p!.steps[stepId] ?? { status: 'ready' as StepStatus };
      if (status === 'done') markStale(p!, STEP_IDS[Math.min(idx + 1, 5)] as StepId);
      p!.steps[stepId] = { ...prev, status, lastRun: runId, exit, note: status === 'insufficient' ? stageStatus : undefined };
      STEP_IDS.slice(idx + 1).forEach((sid) => {
        const s = p!.steps[sid];
        if (s && (s.status === 'ready' || s.status === 'blocked')) p!.steps[sid] = { ...s, status: 'blocked' };
      });
      settle(p!);
      record.status = status;
      record.exit = exit;
      record.durationSec = Math.round((Date.now() - Date.parse(record.started)) / 1000);
      // Keep the last historyKeep runs of this step (never one a step shows).
      const keep = settings.historyKeep || 3;
      const shown = new Set(Object.values(p!.steps).map((x) => x?.lastRun));
      const mine = runs.filter((x) => x.projectId === projectId && x.stepId === stepId && x.status !== 'running');
      const drop = new Set(mine.slice(keep).filter((x) => !shown.has(x.id)).map((x) => x.id));
      if (drop.size) runs = runs.filter((x) => !drop.has(x.id));
      line(status === 'done' ? 'Finished (exit 0)' : `Finished with exit ${exit}`);
      emit('run:done', { jobId, stepId, status, exit });
      const rest = queue.slice(1);
      if (status === 'done' && rest.length && job) {
        job.timers = [];
        runQueue(projectId, rest);
      } else job = null;
    }
  }

  // ---- tool jobs -----------------------------------------------------------
  function toolJob(id: ToolId, kind: 'install' | 'uninstall') {
    const phases: ToolPhase[] = kind === 'install' ? ['download', 'extract', 'verify', 'trial'] : ['extract'];
    let f = 0;
    const timer = window.setInterval(() => {
      f += kind === 'install' ? 0.025 : 0.2;
      if (f >= 1) {
        clearInterval(timer);
        toolTimers.delete(id);
        const t = toolOf(id);
        if (kind === 'install') {
          Object.assign(t, { installed: true, updateAvailable: false, version: t.id === 'ref' ? MOCK_REF_VERSION : t.id === 'msi' ? '0.2.1.9000' : '[version]', bytes: 500_000_000 });
          if (t.id === 'ref') t.resources = { negative: true, positive: false };
        } else {
          Object.assign(t, { installed: false, updateAvailable: false, version: undefined, bytes: undefined, resources: undefined });
        }
        emit('tool:done', { toolId: id, ok: true, error: null });
        return;
      }
      const phase = phases[Math.min(phases.length - 1, Math.floor(f * phases.length))];
      emit('tool:progress', { toolId: id, phase, fraction: Number(f.toFixed(3)) });
    }, ms(120));
    toolTimers.set(id, timer);
  }

  // ---- Backend -------------------------------------------------------------
  let hf: HFTokenInfo = { set: false, source: '', hint: '' };
  return {
    on(name, cb) {
      const set = listeners.get(name) ?? new Set();
      set.add(cb as (p: unknown) => void);
      listeners.set(name, set);
      return () => set.delete(cb as (p: unknown) => void);
    },

    ListProjects: () => later(projects),
    GetProject: (id) => {
      const p = findP(id);
      return p ? later(p) : fail(err('This project no longer exists.', `mock: project ${id} not found`));
    },
    ToolsDemo: () => fail(err('The Tools need the desktop app.', 'mock: no R worker')),
    ChooseFolder: async () => 'D:\\Research\\MSI projects',
    StorageInfo: () =>
      later({
        app: tools.reduce((a, t) => a + (t.bytes ?? 0), 0) + projects.reduce((a, p) => a + (p.data?.bytes ?? 0) * 1.4, 0),
        diskTotal: 512e9,
        diskUsed: 301e9,
        projects: Object.fromEntries(projects.map((p) => [p.id, Math.round((p.data?.bytes ?? 2e5) * 1.4)])),
      }, 300),
    StepScript: (id, step) => {
      const p = findP(id);
      if (!p) return fail(err('This project no longer exists.', `mock: ${id}`));
      return later(mockScript(p, [step]), 80);
    },
    PipelineScript: (id) => {
      const p = findP(id);
      if (!p) return fail(err('This project no longer exists.', `mock: ${id}`));
      return later(mockScript(p, [...STEP_IDS]), 80);
    },
    SaveBinaryFile: async (name) => `C:\\Users\\you\\Downloads\\${name}`,
    // Export (spec §5): same session flow as Go; files are only counted.
    ExportBegin: async (id, opts) => {
      const p = findP(id);
      if (!p) return fail(err('This project no longer exists.', `mock: ${id}`));
      const d = new Date();
      const st = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
      const safe = p.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^[_-]+|[_-]+$/g, '') || 'project';
      const isZip = /\.zip$/i.test(opts.dest);
      const base = opts.dest ? (isZip ? opts.dest : `${opts.dest}\\${safe}_${st}`) : `${p.dir ?? `C:\\MSI2Function\\projects\\${p.id}`}\\exports\\${st}`;
      const path = opts.zip && !isZip ? `${base}.zip` : base;
      const sid = `exp-${Date.now().toString(36)}`;
      exportsMock.set(sid, { path, files: 0, opts });
      return { id: sid, path };
    },
    ExportFigure: async (sid, fig) => {
      const e = exportsMock.get(sid);
      if (!e) return fail(err('The export has ended or was cancelled.', `mock: ${sid}`));
      if (e.opts.steps[fig.step]?.figures) e.files += (e.opts.png ? 1 : 0) + (e.opts.svg ? 1 : 0) + (e.opts.pdf ? 1 : 0);
    },
    ExportFinish: async (sid) => {
      const e = exportsMock.get(sid);
      if (!e) return fail(err('The export has ended or was cancelled.', `mock: ${sid}`));
      const stages = ['step:s1', 'step:s2', 'step:s3', 'step:s4', 'step:s5', 'step:s6', 'repro', 'report', 'close'];
      for (let i = 0; i < stages.length; i++) {
        if (!exportsMock.has(sid)) return fail(err('Export cancelled.', 'mock'));
        emit('export:progress', { id: sid, fraction: i / stages.length, stage: stages[i] });
        await new Promise((r) => setTimeout(r, ms(140)));
      }
      emit('export:progress', { id: sid, fraction: 1, stage: 'done' });
      exportsMock.delete(sid);
      const extra = Object.values(e.opts.steps).reduce((a, x) => a + (x ? Number(x.tables) * 2 + Number(x.code) + Number(x.params) + Number(x.logs) : 0), 0);
      return { path: e.path, files: e.files + extra + (e.opts.repro ? 5 : 0) + (e.opts.report ? 1 : 0) };
    },
    ExportCancel: async (sid) => { exportsMock.delete(sid); },
    ExportChooseZip: async (name) => `C:\\Users\\you\\Downloads\\${name}`,
    ShowPath: async () => {},
    SaveFigurePDF: async (name) => `C:\\Users\\you\\Downloads\\${name}`,
    SaveTable: async (_run, _name, _fmt, fileName) => `C:\\Users\\you\\Downloads\\${fileName}`,
    ToolsChooseData: () => fail(err('The Tools need the desktop app.', 'mock: no R worker')),
    ToolsLoad: () => fail(err('The Tools need the desktop app.', 'mock: no R worker')),
    ToolsCurrent: async () => ({ path: '', info: null }),
    ToolsRun: () => fail(err('The Tools need the desktop app.', 'mock: no R worker')),
    ToolsCancel: async () => {},
    ToolsLog: async () => [],
    ToolsCode: () => fail(err('The Tools need the desktop app.', 'mock: no R worker')),
    ToolsLoadROIs: async () => [],
    ToolsSaveROIs: async () => {},
    SaveTextFile: async (name) => `C:\\Users\\you\\Downloads\\${name}`,
    CreateProject: (name, location) => {
      const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
      let id = base;
      for (let i = 2; findP(id); i++) id = `${base}-${i}`;
      const p: Project = {
        id,
        name: name.trim(),
        desc: '',
        created: new Date().toISOString(),
        dir: `${location || 'C:\\MSI2Function\\projects'}\\${id}`,
        modified: new Date().toISOString(),
        data: null,
        labels: null,
        // Like Go's project.json: a new project has no s2 yet (api.ts normalises it; Mac test 2026-12-08).
        params: { s4: { ionMode: 'negative', workers: settings.workers } } as Project['params'],
        steps: {},
        plan: [...STEP_IDS],
      };
      settle(p);
      projects = [...projects, p];
      return later(p, 200);
    },
    RenameProject: (id, name) => {
      const p = findP(id);
      if (!p) return fail(err('This project no longer exists.', `mock: ${id}`));
      p.name = name.trim();
      return later(p);
    },
    OpenProjectFolder: async () => {},
    DeleteProject: (id) => {
      if (job?.projectId === id) return fail(err('Stop the running step before deleting this project.', 'mock: job running'));
      const gone = projects.find((p) => p.id === id);
      projects = projects.filter((p) => p.id !== id);
      runs = runs.filter((r) => r.projectId !== id);
      const tok = `del-${Date.now()}`;
      if (gone) trash.set(tok, gone);
      return later(tok, 200);
    },
    UndoDeleteProject: (token) => {
      const p = trash.get(token);
      if (!p) return fail(err('The undo time is over; the project is in the recycle bin.', 'mock: expired'));
      trash.delete(token);
      projects = [...projects, p];
      return later(p, 100);
    },
    AddData: (projectId) =>
      new Promise((resolve, reject) => {
        const p = findP(projectId);
        if (!p) return reject(err('This project no longer exists.', projectId));
        const total = 1_180_000_000;
        let copied = 0;
        const timer = window.setInterval(() => {
          copied = Math.min(total, copied + total / 14);
          emit('import:progress', { projectId, copied: Math.round(copied), total });
          if (copied >= total) {
            clearInterval(timer);
            const stem = p.data ? `section_${pad(p.data.files.length / 2 + 1)}` : 'section_01';
            p.data = { format: 'imzml', files: [...(p.data?.files ?? []), `data/${stem}.imzML`, `data/${stem}.ibd`], bytes: (p.data?.bytes ?? 0) + total };
            markStale(p, 's1');
            settle(p);
            resolve(clone(p));
          }
        }, ms(110));
      }),
    ImportLabels: (projectId) => {
      const p = findP(projectId);
      if (!p) return fail(err('This project no longer exists.', projectId));
      if (!p.data) return fail(err('Add the MSI data before importing region labels.', 'mock: no data'));
      // The mock "file": a label table with three regions on the 57 × 41 grid; 57 data pixels stay unassigned.
      const regions: Region[] = [
        { name: 'cortex', pixels: 880, labelId: 1, color: CATEGORICAL[0] },
        { name: 'medulla', pixels: 610, labelId: 2, color: CATEGORICAL[1] },
        { name: 'pelvis', pixels: MOCK_GRID.pixels - 880 - 610 - 57, labelId: 3, color: CATEGORICAL[2] },
      ];
      setRegions(p, regions, { method: 'import', source: 'kidney_labels.csv' });
      return later(p, 300);
    },
    RegionsInfo: (projectId) => {
      const p = findP(projectId);
      if (!p) return fail(err('This project no longer exists.', projectId));
      const seg = p.labels?.method === 'segmentation' ? segs.get(projectId) ?? null : null;
      return later({ grid: p.data ? { ...MOCK_GRID } : null, segmentation: seg }, 80);
    },
    SegmentProject: (projectId, params) =>
      new Promise((resolve, reject) => {
        const p = findP(projectId);
        if (!p) return reject(err('This project no longer exists.', projectId));
        if (!p.data) return reject(err('Add data in step 01 first.', 'mock: no data'));
        if (job?.projectId === projectId) return reject(err('This project has an analysis running. Stop it first.', 'mock: job running'));
        const stages = ['read', 'index', 'peaks', 'matrix', 'done'];
        stages.forEach((stage, i) => setTimeout(() => emit('tools:progress', { fraction: (i + 1) / (stages.length + 2), stage, cmd: 'load' }), ms(180 * (i + 1))));
        setTimeout(() => {
          const result = mockSegment(params);
          segs.set(projectId, { params, result });
          const regions: Region[] = result.sizes.map((n, i) => ({ name: `cluster_${i + 1}`, pixels: n, labelId: i + 1, color: CATEGORICAL[i % CATEGORICAL.length] }));
          setRegions(p, regions, { method: 'segmentation', source: `${params.method} · k = ${params.k}`, segParams: params });
          resolve(clone(p));
        }, ms(180 * (stages.length + 2)));
      }),
    SetRegionEdits: (projectId, edits) => {
      const p = findP(projectId);
      if (!p?.labels) return fail(err('There are no regions to edit yet.', projectId));
      const raw = p.labels.rawRegions ?? p.labels.regions;
      try {
        const before = applyEdits(raw, p.labels.edits ?? []).mapping;
        const { regions, mapping } = applyEdits(raw, edits);
        p.labels = { ...p.labels, file: 'regions/labels.tsv', raw: p.labels.raw ?? p.labels.file, rawRegions: raw, regions, edits: clone(edits) };
        p.params.s2 = reconcileS2(p.params.s2, before, mapping, regions);
      } catch (e) {
        return fail(e as ApiError);
      }
      markStale(p, 's2');
      settle(p);
      return later(p, 120);
    },
    ToolsMatchingProjects: async () => [],
    ToolsSendSegmentation: () => fail(err('The Tools need the desktop app.', 'mock: no R worker')),
    ...createMockHE({ grid: MOCK_GRID, mask: mockMask, findP, later, fail, ms, setRegions }),
    SaveParams: (projectId, stepId: ParamStep | 'plan', params) => {
      const p = findP(projectId);
      if (!p) return fail(err('This project no longer exists.', projectId));
      if (job?.projectId === projectId) return fail(err('Parameters cannot change while a step is running.', 'mock: job running'));
      if (stepId === 'plan') {
        p.plan = STEP_IDS.filter((s) => (params as { plan: StepId[] }).plan.includes(s));
      } else if (stepId === 's2') {
        const next = { ...(params as Project['params']['s2']) };
        next.method ??= p.params.s2?.method;
        const strip = (v?: S2Params) => JSON.stringify({ ...v, method: undefined });
        const changed = strip(next) !== strip(p.params.s2);
        p.params.s2 = next;
        if (changed) markStale(p, 's2'); // regions feed define_roi (step 02) onwards; the method is a view setting
      } else if (stepId === 's4') {
        const next = { ...(params as Project['params']['s4']) };
        const bad = checkParams('s4', next as unknown as Record<string, unknown>);
        if (bad) return fail(bad);
        const all = ADDUCTS[next.ionMode];
        next.adducts = (next.adducts ?? []).filter((a) => all.includes(a));
        if (next.adducts.length === all.length) next.adducts = [];
        const changed = JSON.stringify(stepParamsOf({ s4: next }, 's4')) !== JSON.stringify(stepParamsOf(p.params, 's4'));
        p.params.s4 = next;
        if (changed) markStale(p, 's4'); // workers alone change nothing
      } else if (stepId === 's3' || stepId === 's5' || stepId === 's6') {
        const bad = checkParams(stepId, params as Record<string, unknown>);
        if (bad) return fail(bad);
        const changed = JSON.stringify(params) !== JSON.stringify(p.params[stepId]);
        (p.params as unknown as Record<string, unknown>)[stepId] = clone(params);
        if (changed) markStale(p, stepId);
      }
      settle(p);
      return later(p);
    },
    RunSteps: (projectId, stepIds) => {
      if (job) return fail(err('Another step is already running. Only one workflow task runs at a time.', 'mock: busy'));
      const p = findP(projectId);
      if (!p) return fail(err('This project no longer exists.', projectId));
      const queue = STEP_IDS.filter((s) => stepIds.includes(s));
      if (!queue.length) return fail(err('Nothing to run.', 'mock: empty step list'));
      const id = `job-${++jobSeq}`;
      job = { id, projectId, timers: [], current: null };
      setTimeout(() => runQueue(projectId, queue), 0);
      return later(id, 10);
    },
    StepHistory: (projectId, stepId) => {
      const p = findP(projectId);
      if (!p) return fail(err('This project no longer exists.', projectId));
      const cur = p.steps[stepId]?.lastRun;
      const now = stepParamsOf(p.params, stepId);
      const out: HistoryEntry[] = runs.filter((r) => r.projectId === projectId && r.stepId === stepId && r.status !== 'running')
        .map((r) => ({ runId: r.id, started: r.started, status: r.status, durationSec: r.durationSec, current: r.id === cur, changed: diffParams(stepParamsOf(r.params, stepId), now, stepId) }));
      return later(out, 120);
    },
    RestoreRun: (projectId, runId) => {
      const p = findP(projectId);
      const r = runs.find((x) => x.id === runId);
      if (!p || !r) return fail(err('This run is no longer kept.', runId));
      if (job?.projectId === projectId) return fail(err('Parameters cannot change while a step is running.', 'mock: job running'));
      if (r.status !== 'done' && r.status !== 'insufficient') return fail(err('Only runs that finished can be restored.', r.status));
      const step = r.stepId;
      const src = r.params as Partial<Project['params']> | undefined;
      if (src) {
        if (step === 's4' && src.s4) p.params.s4 = { ...p.params.s4, ...clone(src.s4), workers: p.params.s4.workers };
        else if (step === 's2' && src.s2) p.params.s2 = { ...clone(src.s2), method: p.params.s2.method };
        else if (step === 's3' || step === 's5' || step === 's6') (p.params as unknown as Record<string, unknown>)[step] = clone(src[step]) ?? clone({ s3: DEFAULT_S3, s5: DEFAULT_S5, s6: DEFAULT_S6 }[step]);
      }
      let status: StepStatus = r.status;
      for (const id of STEP_IDS.slice(0, STEP_IDS.indexOf(step))) {
        if (src && diffParams(stepParamsOf(src, id), stepParamsOf(p.params, id), id).length) status = 'stale';
      }
      markStale(p, step);
      p.steps[step] = { status, lastRun: runId, exit: r.exit ?? 0, note: r.status === 'insufficient' ? 'INSUFFICIENT_FEATURES' : undefined };
      settle(p);
      return later(p, 120);
    },
    StopRun: (jobId) => {
      if (!job || job.id !== jobId) return later(undefined);
      job.timers.forEach((t) => clearTimeout(t));
      const cur = job.current;
      const p = findP(job.projectId);
      if (cur && p) {
        const rec = runs.find((r) => r.id === cur.runId);
        if (rec) Object.assign(rec, { status: 'stopped', exit: 143, durationSec: Math.round((Date.now() - Date.parse(rec.started)) / 1000) });
        p.steps[cur.stepId] = { ...(p.steps[cur.stepId] ?? {}), status: 'stopped', lastRun: cur.runId, exit: 143 };
        runLogs.get(cur.runId)?.push(`[${clock()}] Stopped by user (process group killed)`);
        emit('run:log', { jobId, line: `[${clock()}] Stopped by user (process group killed)` });
        settle(p);
        emit('run:done', { jobId, stepId: cur.stepId, status: 'stopped', exit: 143 });
      }
      job = null;
      return later(undefined);
    },
    ListTools: () => later(tools),
    InstallTool: (id) => {
      if (toolTimers.has(id)) return fail(err('This tool is already being installed.', id));
      toolJob(id, 'install');
      return later(undefined, 10);
    },
    UninstallTool: (id) => {
      if (toolTimers.has(id)) return fail(err('Wait for the current job on this tool to finish.', id));
      toolJob(id, 'uninstall');
      return later(undefined, 10);
    },
    ChooseReferencePack: () => {
      settings = { ...settings, referenceSource: '/Users/demo/Downloads/msidataset-reference-2026.12.1.tar.gz' };
      return later(settings.referenceSource!, 200);
    },
    HFTokenStatus: () => later({ ...hf }),
    SaveHFToken: (token) => {
      if (!token.trim()) {
        hf = { set: false, source: '', hint: '' };
        return later({ ...hf });
      }
      if (!token.startsWith('hf_')) return fail(err('Hugging Face rejected this token. Check that it was copied in full and has not been deleted.', 'mock: 401'));
      hf = { set: true, source: 'app', hint: `…${token.slice(-4)}` };
      return later({ ...hf, user: 'mock-user' }, 400);
    },
    DiskUsage: () => later({ tools: tools.reduce((a, t) => a + (t.bytes ?? 0), 0), projects: 2_480_000_000 }, 150),
    CancelToolJob: (id) => {
      const t = toolTimers.get(id);
      if (t) clearInterval(t);
      toolTimers.delete(id);
      emit('tool:done', { toolId: id, ok: false, error: 'Cancelled' });
      return later(undefined);
    },
    // Shiny apps need R: the mock only lists the registry entry.
    ShinyList: () => later([{ id: 'mapa', name: 'MAPA', icon: 'network', package: 'mapashiny', min_version: '1.1.0', source: 'github:jaspershen-lab/mapashiny', launch: 'run_mapa_shiny',
      description_en: 'Modular Analysis and Phenotype-informed Annotation: turns gene, protein or metabolite lists and enriched pathways into functional modules interpreted with large language models.',
      description_zh: '模块化分析与表型导向注释：把基因、蛋白或代谢物列表及富集通路整合成功能模块，并用大模型解读。',
      state: 'not_installed' as const, version: '', outdated: false, url: '', error: '' }]),
    ShinyInstall: () => fail(err('Shiny apps need the desktop app.', 'mock: no R')),
    ShinyStart: () => fail(err('Shiny apps need the desktop app.', 'mock: no R')),
    ShinyStop: async () => {},
    ShinyLog: async () => '',
    ListRuns: (projectId) => later(projectId ? runs.filter((r) => r.projectId === projectId) : runs),
    GetRunLog: (runId) => {
      const live = runLogs.get(runId);
      if (live) return later(live);
      const r = runs.find((x) => x.id === runId);
      if (!r) return fail(err('This run no longer exists.', runId));
      const p = findP(r.projectId);
      const lines = [`Rscript run_stage.R --config runs/${runId}/config.json --outdir runs/${runId}/outputs`];
      const idx = STEP_IDS.indexOf(r.stepId);
      STEP_IDS.slice(0, idx).forEach((sid) => STEP_STAGES[sid].forEach((s) => lines.push(`##PROGRESS cached ${s}`)));
      STEP_STAGES[r.stepId].forEach((s) => {
        lines.push(`##PROGRESS start ${s}`);
        if (p) mockStageLog(s, p).forEach((l) => lines.push(`${s}: ${l}`));
        lines.push(`##PROGRESS done ${s}`);
      });
      if (r.status === 'failed') lines.push('Error in mclapply(...): cannot allocate memory (workers = 16)', 'ERROR: Library matching ran out of memory with 16 workers. Lower the matching workers and run again.');
      if (r.status === 'insufficient') lines.push('res$status = INSUFFICIENT_FEATURES');
      lines.push(`Finished with exit ${r.exit ?? '-'}`);
      return later(lines);
    },
    GetResult: (runId, name) => {
      const r = runs.find((x) => x.id === runId);
      const p = r && findP(r.projectId);
      if (!r || !p) return fail(err('This result is no longer available.', runId));
      try {
        return later(mockResult(p, r.stepId, name), 150);
      } catch (e) {
        return fail(e as ApiError);
      }
    },
    GetSettings: () => later(settings),
    SaveSettings: (s) => {
      settings = clone(s);
      return later(settings);
    },
    Env: () => later(env, 10),
  };
}

export type MockBackend = ReturnType<typeof createMockBackend>;

const STEP_TO_MOCK: Record<StepId, string> = {
  s1: 'read_msi_data', s2: 'define_roi', s3: 'detect_de_features', s4: 'match_spectral_library', s5: 'calculate_mfc', s6: 'build_llm_evidence',
};
const STEP_FILE: Record<StepId, string> = {
  s1: 'step1_import_data.R', s2: 'step2_regions.R', s3: 'step3_region_differences.R',
  s4: 'step4_pseudoms2_library_matching.R', s5: 'step5_candidate_metabolites.R', s6: 'step6_modules_evidence.R',
};
/** Step 02 preamble, like Go's regionsScript (shortened: the real one copies the msi_tools.R functions). */
function mockRegionsScript(p: Project, dir: string): string {
  const l = p.labels;
  if (!l) return '\n# ---- Regions ----\n# No regions yet: choose Segmentation or Import labels in step 02.\n';
  const q = (rel: string) => JSON.stringify(`${dir}/${rel}`.replace(/\\/g, '/'));
  const out = ['', '# ---- Regions ----'];
  if (l.method === 'segmentation') {
    const sp = l.segParams ?? { method: 'kmeans', k: 4, seed: 1, r: 1, s: 3 };
    out.push('# Regions come from the Tools segmentation (tools/msidataset/msi_tools.R), run on', "# this project's data with the parameters below.", '# (mt_load, mt_grid and mt_segment are copied here from msi_tools.R)',
      `ds <- mt_load(${q(p.data?.files[0] ?? 'data/[file]')})`,
      `res <- mt_segment(ds, method = "${sp.method}", k = ${sp.k}L, seed = ${sp.seed}L, r = ${sp.r}, s = ${sp.s})`,
      'cls <- res$classes[ds$cell + 1L]',
      'labels <- data.frame(x = ds$cell %% ds$width + ds$xmin, y = ds$cell %/% ds$width + ds$ymin,',
      '                     region = ifelse(is.na(cls), "unassigned", paste0("cluster_", cls + 1L)))');
  } else {
    out.push(`# Regions come from imported labels (${l.source ?? l.file}). The app matched their x, y to the data`, '# pixels, labelled pixels without a row "unassigned" and wrote one row per data', '# pixel, in data order (columns x, y, region):',
      `labels <- read.delim(${q(l.edits?.length && l.raw ? l.raw : l.file)}, stringsAsFactors = FALSE)`);
  }
  if (l.edits?.length) {
    out.push('', '# Region edits, in order');
    for (const e of l.edits) out.push(e.op === 'merge' ? `labels$region[labels$region %in% c(${e.from.map((f) => JSON.stringify(f)).join(', ')})] <- ${JSON.stringify(e.to)}` : `labels$region[labels$region == ${JSON.stringify(e.from[0])}] <- ${JSON.stringify(e.to)}`);
  }
  out.push('table(labels$region)');
  if (l.method === 'segmentation' || l.edits?.length) out.push(`write.table(labels, ${q(l.file)}, sep = "\\t", quote = FALSE, row.names = FALSE)`);
  out.push('', '# ---- Pipeline ----');
  return out.join('\n');
}

/** Same shape as Go's runner.StepScript (mock only: paths are illustrative). */
function mockScript(p: Project, steps: StepId[]): Script {
  const dir = p.dir ?? `C:/MSI2Function/projects/${p.id}`;
  const s2 = p.params.s2 ?? { reference: '', comparison: '', exclude: [] };
  const q = (v: string) => JSON.stringify(v.replace(/\\/g, '/'));
  const vec = (v: string[]) => (v.length ? `c(${v.map((x) => JSON.stringify(x)).join(', ')})` : 'character(0)');
  const ran = steps.length === 1 && p.steps[steps[0]]?.status === 'done';
  const head = `# SpatialMetabo · ${steps.length === 1 ? `Step ${steps[0].slice(1)}` : 'Full pipeline'}
# Parameters: ${ran ? `run ${p.steps[steps[0]]?.lastRun}.` : 'current settings (not run yet).'}
# Tool: msidataset 0.2.1.9000 · Reference: 2026.12.1
# Same pipeline list and run_pipeline() call as the app (tools/msidataset/run_stage.R),
# without the app's progress reporting and result export.

library(msidataset)
${steps.length === 1 && steps[0] === 's2' ? mockRegionsScript(p, dir) : ''}
cache_dir <- ${q(dir + '/cache')}
work <- file.path(cache_dir, "work")
for (d in file.path(work, c("spectral", "mfc", "evidence"))) dir.create(d, recursive = TRUE, showWarnings = FALSE)

pipeline <- list(
  input = list(path = ${q(`${dir}/${p.data?.files[0] ?? 'data/[file]'}`)}, format = ${JSON.stringify(p.data?.format ?? 'imzml')}, mz = NULL),
  labels = ${p.labels ? q(`${dir}/${p.labels.file}`) : 'NULL'},
  de = list(regions = ${vec([s2.reference, s2.comparison].filter(Boolean))}, exclude = ${vec(s2.exclude)}),
  ion_mode = ${JSON.stringify(p.params.s4.ionMode)},
  spectral = list(workers = ${p.params.s4.workers}L, output_dir = file.path(work, "spectral")),
  vector_library = "C:/MSI2Function/reference/2026.12.1/vector_library",
  evidence = list(hmdb_pathways = "C:/MSI2Function/reference/2026.12.1/pathways/hmdb_pathways.tsv", reactome_mapping = "C:/MSI2Function/reference/2026.12.1/pathways/hmdb_reactome.tsv", output_dir = file.path(work, "evidence")),
  resources = NULL,
${mockParamsR(p)}  mfc_output_dir = file.path(work, "mfc")
)
`;
  const calls = steps.map((st) => (steps.length > 1 ? `\n# Step ${st.slice(1)}\n` : '\n') + `res <- msidataset::run_pipeline(pipeline, to = "${STEP_TO_MOCK[st]}", cache_dir = cache_dir)\n`).join('');
  return { name: steps.length === 1 ? STEP_FILE[steps[0]] : 'pipeline.R', code: head + calls, source: ran ? 'run' : 'draft' };
}

/** params = list(...) as Go runner.pipelineR writes it (config$params of msidataset 0.2.1.9002). */
function mockParamsR(p: Project): string {
  const num = (v: number) => (Number.isInteger(v) ? `${v}L` : String(v));
  const s3 = p.params.s3 ?? DEFAULT_S3, s4 = p.params.s4, s5 = p.params.s5 ?? DEFAULT_S5, s6 = p.params.s6 ?? DEFAULT_S6;
  const rows = [
    `de = list(log2fc = ${num(s3.log2fc)}, fdr = ${num(s3.fdr)}, p_adjust = "${s3.pAdjust}", tile_pixels = ${num(s3.tilePixels)}, region_min_pixels = ${num(s3.regionMinPixels)})`,
    `pseudo_ms2 = list(min_rho = ${num(s4.minRho)}, min_mz_gap = ${num(s4.minMzGap)})`,
    `spectral = list(precursor_ppm = ${num(s4.precursorPpm)}, fragment_ppm = ${num(s4.fragmentPpm)}, min_matched_peaks = ${num(s4.minMatchedPeaks)})`,
  ];
  if (s4.adducts?.length) rows.push(`adducts = c(${s4.adducts.map((a) => JSON.stringify(a)).join(', ')})`);
  if (JSON.stringify(s5) !== JSON.stringify(DEFAULT_S5)) {
    const w = s5.weights;
    rows.push(`mfc = list(\n      ms1_ppm = ${num(s5.ms1Ppm)},\n      min_priority_score = ${num(s5.minPriorityScore)},\n      weights = list(pseudo = ${num(w.pseudo)}, ms1 = ${num(w.ms1)}, spatial = ${num(w.spatial)}, cluster = ${num(w.cluster)})\n    )`);
  }
  rows.push(`modules = list(k_min = ${num(s6.kMin)}, k_max = ${num(s6.kMax)}${s6.kMode === 'fixed' ? `, k = ${num(s6.k)}` : ''}, min_module_size = ${num(s6.minModuleSize)})`);
  return `  params = list(\n    ${rows.join(',\n    ')}\n  ),\n`;
}
