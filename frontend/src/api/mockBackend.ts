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
  type ExportOptions,
  type ParamStep,
  type Project,
  type RunRecord,
  type Script,
  type StepId,
  type StepStatus,
  type ToolId,
  type ToolPhase,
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
      projects = projects.filter((p) => p.id !== id);
      runs = runs.filter((r) => r.projectId !== id);
      return later(undefined, 200);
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
      const regions = p.labels?.regions ?? [
        { name: 'cortex', pixels: 1830 },
        { name: 'medulla', pixels: 1215 },
        { name: 'background', pixels: 640 },
      ];
      p.labels = { file: p.labels?.file ?? 'data/labels.tsv', regions };
      p.params.s2 = { reference: regions[0].name, comparison: regions[1]?.name ?? '', exclude: regions.slice(2).map((r) => r.name) };
      markStale(p, 's1');
      settle(p);
      return later(p, 300);
    },
    SaveParams: (projectId, stepId: ParamStep | 'plan', params) => {
      const p = findP(projectId);
      if (!p) return fail(err('This project no longer exists.', projectId));
      if (job?.projectId === projectId) return fail(err('Parameters cannot change while a step is running.', 'mock: job running'));
      if (stepId === 'plan') {
        p.plan = STEP_IDS.filter((s) => (params as { plan: StepId[] }).plan.includes(s));
      } else if (stepId === 's2') {
        const next = params as Project['params']['s2'];
        const changed = JSON.stringify(next) !== JSON.stringify(p.params.s2);
        p.params.s2 = next;
        if (changed) markStale(p, 's1'); // CONTRACT §2 / guide 8.3
      } else if (stepId === 's4') {
        const next = params as Project['params']['s4'];
        const changed = next.ionMode !== p.params.s4.ionMode;
        p.params.s4 = next;
        if (changed) markStale(p, 's1');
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
  mfc_output_dir = file.path(work, "mfc")
)
`;
  const calls = steps.map((st) => (steps.length > 1 ? `\n# Step ${st.slice(1)}\n` : '\n') + `res <- msidataset::run_pipeline(pipeline, to = "${STEP_TO_MOCK[st]}", cache_dir = cache_dir)\n`).join('');
  return { name: steps.length === 1 ? STEP_FILE[steps[0]] : 'pipeline.R', code: head + calls, source: ran ? 'run' : 'draft' };
}
