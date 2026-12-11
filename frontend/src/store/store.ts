// All UI state and every action. Pages read state through useAppState() and call store.<action>().
// Backend calls go through src/api/api.ts only; Go events are written into state with store.set().

import { api, isMock, onEvent, setErrorLang, toApiError } from '../api/api';
import {

  STEP_IDS,
  type ApiError,
  type Env,
  type HFTokenInfo,
  type StorageInfo,
  type ToolCmd,
  type ToolsDataset,
  type ToolsDemoInfo,
  type ShinyApp,
  type Project,
  type ProjectParams,
  type RegionEdit,
  type RegionMethod,
  type RegionsInfo,
  type SegParams,
  type ResultPayload,
  type RunRecord,
  type Settings,
  type Theme,
  type StepId,
  type StepStatus,
  type Tool,
  type ToolId,
  type ToolPhase,
} from '../api/types';
import { translator, type Lang, type T } from '../i18n';
import { DEFAULT_S3, DEFAULT_S4, DEFAULT_S5, DEFAULT_S6 } from '../api/types';
import type { UndoStacks } from '../hooks/useUndoable';

/** Parameter steps saved with SaveParams besides s2 (step 03–06 panels). */
export type NumStep = 's3' | 's4' | 's5' | 's6';

/** Only Hugging Face URLs get the token (mirrors Go hftoken.IsHFURL). */
export function isHFURL(u: string): boolean {
  try {
    const h = new URL(u);
    return h.protocol === 'https:' && (h.hostname === 'huggingface.co' || h.hostname === 'hf.co' || h.hostname.endsWith('.huggingface.co'));
  } catch {
    return false;
  }
}

export type PageId = 'home' | 'projects' | 'workflow' | 'tools' | 'runs' | 'shiny' | 'about' | 'help';
export const PAGES: PageId[] = ['home', 'projects', 'workflow', 'tools', 'runs', 'shiny', 'about', 'help'];

export type Dialog =
  | { kind: 'new' }
  | { kind: 'rename'; id: string }
  | { kind: 'delete'; id: string }
  | { kind: 'uninstall'; toolId: ToolId }
  | { kind: 'prefs'; tab?: 'general' | 'components' | 'data' };

export interface Job {
  jobId: string;
  projectId: string;
  stepId: StepId;
  queue: StepId[];
  fraction: number;
  stage: string;
  event: 'cached' | 'start' | 'done' | 'queued';
  cached: string[];
}

export interface ToolJob {
  kind: 'install' | 'uninstall';
  phase: ToolPhase | null;
  fraction: number;
}

export interface Toast {
  text: string;
  error?: boolean;
  action?: { label: string; run: () => void };
}

export type ResultEntry = { state: 'loading' } | { state: 'ok'; data: ResultPayload } | { state: 'error'; error: ApiError };

export interface AppState {
  booted: boolean;
  bootError: ApiError | null;
  env: Env | null;
  settings: Settings;
  lang: Lang;
  page: PageId;
  projects: Project[];
  currentId: string | null;
  selStep: Record<string, StepId>;
  outTab: Record<string, string>; // key `${projectId}:${stepId}`
  tools: Tool[];
  toolJobs: Partial<Record<ToolId, ToolJob>>;
  runs: RunRecord[];
  job: Job | null;
  jobLog: string[];
  runLogs: Record<string, string[]>;
  imports: Record<string, { copied: number; total: number }>;
  results: Record<string, ResultEntry>;
  staleWarn: Record<string, boolean>;
  /** Shiny apps and the one shown embedded (null = card grid). */
  shinyApps: ShinyApp[];
  shinyView: string | null;
  palette: boolean;
  dialog: Dialog | null;
  toast: Toast | null;
  legend: boolean;
  projMenu: boolean;
  toolPick: ToolId;
  runPick: string | null;
  runScope: 'this' | 'all';
  helpTopic: string;
  projPick: string | null;
  /** Hugging Face token state (null until loaded). */
  hfToken: HFTokenInfo | null;
  /** Sidebar storage block and project sizes (null until computed). */
  storage: StorageInfo | null;
  /** Workflow shows the open project (true) or the project cards (false). The open
   *  project and any running job stay in memory either way. */
  wfProject: boolean;
  /** Tools demo presets once "Load demo" was used (null otherwise). */
  tDemo: ToolsDemoInfo | null;
  /** Tools: shared dataset, load progress, running tool and cross-tool hand-offs. */
  tds: ToolsDataset | null;
  tdsPath: string;
  tLoad: { fraction: number; stage: string } | null;
  tBusy: { cmd: string; fraction: number; stage: string } | null;
  tOpen: string | null;
  /** m/z handed to Ion Image from another tool. */
  tIonMz: number | null;
  /** Groups handed to Differential markers (from Segmentation or ROI statistics). */
  tGroups: { source: 'segment' | 'roi'; names: string[]; cells: number[][] } | null;
  /** Results kept per tool while the dataset stays the same. */
  tResults: Record<string, unknown>;
  /** Step 02 per project: data grid and saved segmentation (RegionsInfo). */
  regions: Record<string, RegionsInfo>;
  /** Project whose step-02 segmentation is running in the Tools worker (null = none). */
  regionSeg: string | null;
  /** Undo / redo stacks of the step panels, key `${projectId}:${stepId}` (cleared when the project closes or changes). */
  undo: Record<string, UndoStacks<unknown>>;
}

export const LOG_LIMIT = 2000;
const pushLines = (arr: string[], lines: string[]) => {
  const next = arr.concat(lines);
  return next.length > LOG_LIMIT ? next.slice(next.length - LOG_LIMIT) : next;
};

const DEFAULT_SETTINGS: Settings = { lang: 'zh', dataRoot: '', workers: 4, advanced: false, notify: true, restoreLast: true, theme: 'system' };

function pageFromHash(): PageId {
  const h = window.location.hash.replace(/^#\/?/, '').split(/[?/]/)[0] as PageId;
  return PAGES.includes(h) ? h : 'home';
}

export class AppStore {
  state: AppState = {
    booted: false,
    bootError: null,
    env: null,
    settings: DEFAULT_SETTINGS,
    lang: 'zh',
    page: pageFromHash(),
    projects: [],
    currentId: null,
    selStep: {},
    outTab: {},
    tools: [],
    toolJobs: {},
    runs: [],
    job: null,
    jobLog: [],
    runLogs: {},
    imports: {},
    results: {},
    staleWarn: {},
    shinyApps: [],
    shinyView: null,
    palette: false,
    dialog: null,
    toast: null,
    legend: false,
    projMenu: false,
    toolPick: 'msi',
    runPick: null,
    runScope: 'this',
    helpTopic: 'start',
    projPick: null,
    hfToken: null,
    storage: null,
    wfProject: false,
    tds: null,
    tDemo: null,
    tdsPath: '',
    tLoad: null,
    tBusy: null,
    tOpen: null,
    tIonMz: null,
    tGroups: null,
    tResults: {},
    regions: {},
    regionSeg: null,
    undo: {},
  };

  private listeners = new Set<() => void>();
  private toastTimer = 0;
  private started = false;

  readonly isMock = isMock;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = () => this.state;

  set(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
    const p = typeof patch === 'function' ? patch(this.state) : patch;
    this.state = { ...this.state, ...p };
    if (p.lang) setErrorLang(p.lang);
    this.listeners.forEach((l) => l());
  }

  get t(): T {
    return translator(this.state.lang);
  }

  // ---------------------------------------------------------------- boot
  async init() {
    if (this.started) return;
    this.started = true;
    window.addEventListener('hashchange', () => this.set({ page: pageFromHash(), palette: false, projMenu: false }));
    this.wireEvents();
    try {
      const [env, settings, projects, tools, runs] = await Promise.all([
        api.Env(),
        api.GetSettings(),
        api.ListProjects(),
        api.ListTools(),
        api.ListRuns(''),
      ]);
      const q = new URLSearchParams(window.location.search);
      const lang = (q.get('lang') as Lang) || settings.lang || 'zh';
      const currentId = q.get('project') ?? (settings.restoreLast ? projects[0]?.id ?? null : null);
      this.set({ env, settings, lang, projects, tools, runs, currentId, booted: true });
      void this.refreshHFToken();
      void this.refreshStorage();
      void this.refreshShiny();
      this.applyTheme((q.get('theme') as Theme) || settings.theme || 'system');
      document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
      await this.applyDemo(q);
    } catch (e) {
      this.set({ booted: true, bootError: toApiError(e) });
    }
  }

  /** URL switches for screenshots and design review: ?step=s3&tab=volcano&demo=running|noref|stale */
  private async applyDemo(q: URLSearchParams) {
    const pid = this.state.currentId;
    if (!pid) return;
    const step = q.get('step') as StepId | null;
    if (step && STEP_IDS.includes(step)) this.selectStep(step);
    const tab = q.get('tab');
    if (tab && step) this.set((s) => ({ outTab: { ...s.outTab, [`${pid}:${step}`]: tab } }));
    const demo = q.get('demo');
    if (demo === 'running') {
      const target = step ?? 's4';
      this.selectStep(target);
      await this.runSteps([target]);
    } else if (demo === 'noref') {
      this.set((s) => ({ tools: s.tools.map((t) => (t.id === 'ref' ? { ...t, installed: false, resources: undefined } : t)) }));
    } else if (demo === 'unresolved') {
      // Mock rule: a region under 400 pixels cannot fill the paired blocks -> UNRESOLVED_REGIONS (exit 3).
      const p = this.current;
      const small = p?.labels?.regions.find((r) => r.pixels < 400);
      if (p && small) {
        await this.saveRegions({ ...p.params.s2, comparison: small.name });
        this.selectStep('s3');
        await this.runSteps(['s3']);
      }
    } else if (demo === 'stale') {
      const p = this.current;
      if (p) await this.saveRegions({ ...p.params.s2, reference: p.params.s2.comparison, comparison: p.params.s2.reference });
    }
  }

  private wireEvents() {
    onEvent('run:progress', (e) =>
      this.set((s) => {
        if (!s.job || s.job.jobId !== e.jobId) return {};
        const sameStep = s.job.stepId === e.stepId;
        return {
          job: {
            ...s.job,
            stepId: e.stepId,
            fraction: e.fraction,
            stage: e.stage,
            event: e.event,
            cached: e.event === 'cached' ? [...(sameStep ? s.job.cached : []), e.stage] : sameStep ? s.job.cached : [],
          },
        };
      }),
    );
    onEvent('run:log', (e) => this.set((s) => (s.job && s.job.jobId === e.jobId ? { jobLog: pushLines(s.jobLog, [e.line]) } : {})));
    onEvent('run:done', async (e) => {
      const job = this.state.job;
      if (!job || job.jobId !== e.jobId) return;
      const queue = job.queue.filter((x) => x !== e.stepId);
      const continues = e.status === 'done' && queue.length > 0;
      this.set({
        job: continues ? { ...job, queue, stepId: queue[0], fraction: 0, stage: '', event: 'queued', cached: [] } : null,
      });
      const t = this.t;
      const name = t(e.stepId);
      const key = e.status === 'done' ? 'toFinished' : e.status === 'insufficient' ? 'toInsufficient' : e.status === 'failed' ? 'toFailed' : 'toStopped';
      this.toast(t(key, { n: name }), {
        error: e.status === 'failed',
        action: e.status === 'stopped' ? undefined : { label: t('openResults'), run: () => this.openStep(job.projectId, e.stepId) },
      });
      if (e.status === 'done' && !continues) this.set((s) => ({ staleWarn: { ...s.staleWarn, [job.projectId]: false } }));
      await Promise.all([this.refreshProject(job.projectId), this.refreshRuns()]);
      if (!continues) void this.refreshStorage();
    });
    onEvent('tools:progress', (e) =>
      this.set((s) => (s.tLoad ? { tLoad: { fraction: e.fraction, stage: e.stage } } : s.tBusy ? { tBusy: { ...s.tBusy, fraction: e.fraction, stage: e.stage } } : {})),
    );
    onEvent('shiny:status', (e) => this.set((s) => ({ shinyApps: s.shinyApps.some((a) => a.id === e.id) ? s.shinyApps.map((a) => (a.id === e.id ? e : a)) : [...s.shinyApps, e] })));
    onEvent('import:progress', (e) => this.set((s) => ({ imports: { ...s.imports, [e.projectId]: { copied: e.copied, total: e.total } } })));
    onEvent('tool:progress', (e) =>
      this.set((s) => ({ toolJobs: { ...s.toolJobs, [e.toolId]: { kind: s.toolJobs[e.toolId]?.kind ?? 'install', phase: e.phase, fraction: e.fraction } } })),
    );
    onEvent('tool:done', async (e) => {
      const kind = this.state.toolJobs[e.toolId]?.kind ?? 'install';
      this.set((s) => {
        const next = { ...s.toolJobs };
        delete next[e.toolId];
        return { toolJobs: next };
      });
      const t = this.t;
      const name = t(`tool_${e.toolId}` as const);
      if (e.ok) this.toast(t(kind === 'uninstall' ? 'toRemoved' : 'toInstalled', { n: name }));
      else {
        const cancelled = !e.error || e.error === 'Cancelled' || /context canceled/i.test(e.error);
        const msg = cancelled ? t('cancelled') : toApiError(e.error).message;
        this.toast(t('toToolFail', { n: name, e: msg }), { error: !cancelled });
        if (!cancelled && e.error) console.warn('[MSI2Function]', toApiError(e.error).detail);
      }
      await this.refreshTools();
    });
  }

  // ---------------------------------------------------------------- helpers
  get current(): Project | null {
    return this.state.projects.find((p) => p.id === this.state.currentId) ?? null;
  }
  tool(id: ToolId): Tool | undefined {
    return this.state.tools.find((t) => t.id === id);
  }
  selectedStep(pid: string | null = this.state.currentId): StepId {
    return (pid && this.state.selStep[pid]) || 's1';
  }

  /** Status shown in the UI: backend status + running job + run plan. */
  stepStatus(p: Project, id: StepId): StepStatus {
    const job = this.state.job;
    if (job && job.projectId === p.id) {
      if (job.stepId === id) return 'running';
      if (job.queue.includes(id)) return 'blocked';
    }
    if (!p.plan.includes(id)) return 'off';
    return p.steps[id]?.status ?? 'blocked';
  }

  /** Why a step cannot run right now (null = can run). */
  blocker(p: Project, id: StepId, opts: { allowBlocked?: boolean } = {}): string | null {
    const t = this.t;
    if (this.state.job) return 'busy';
    if (!this.tool('msi')?.installed) return t('ntTool');
    // Only steps 04–06 need the reference pack (CONTRACT §9.6, revised 2026-12-08).
    if (this.needsRef(id) && !this.tool('ref')?.installed) return t('needRef');
    if (!p.data) return t('ntNeedData');
    if (id !== 's1') {
      if (!p.labels) return t('ntNeedLabels');
      const { reference, comparison } = p.params.s2;
      if (!reference || !comparison || reference === comparison) return t('sameRegion');
    }
    if (id === 's4' && p.params.s4.ionMode === 'positive' && !this.tool('ref')?.resources?.positive) return t('posMissing');
    const st = this.stepStatus(p, id);
    // A blocked step can still be started: unfinished upstream steps are queued first (Go RunSteps does the same).
    if (st === 'blocked' && opts.allowBlocked === false) return t('ntWait', { n: `0${STEP_IDS.indexOf(id)}` });
    return null;
  }

  /** Steps 04–06 read the reference pack. */
  needsRef(id: StepId): boolean {
    return id === 's4' || id === 's5' || id === 's6';
  }

  /** Without the reference pack, "Run all" runs the steps that do not need it (01–03). */
  runAllList(p: Project): StepId[] {
    const ref = !!this.tool('ref')?.installed;
    // Run all starts at the first step that is not done (the first Outdated one after a
    // change); the done and valid steps before it are not run again.
    const i = STEP_IDS.findIndex((id) => p.steps[id]?.status !== 'done');
    return i < 0 ? [] : STEP_IDS.slice(i).filter((id) => ref || !this.needsRef(id));
  }

  /** First Outdated step of a project (null = none). */
  firstStale(p: Project): StepId | null {
    return STEP_IDS.find((id) => p.steps[id]?.status === 'stale') ?? null;
  }

  toast(text: string, opts: { error?: boolean; action?: Toast['action']; ms?: number } = {}) {
    clearTimeout(this.toastTimer);
    const { ms, ...rest } = opts;
    this.set({ toast: { text, ...rest } });
    this.toastTimer = window.setTimeout(() => this.set({ toast: null }), ms ?? (opts.error ? 7000 : 4200));
  }
  fail(e: unknown) {
    const err = toApiError(e);
    this.toast(err.message, { error: true });
    if (err.detail) console.warn('[MSI2Function]', err.detail);
  }

  // ---------------------------------------------------------------- navigation
  go(page: PageId) {
    if (window.location.hash !== `#/${page}`) window.location.hash = `#/${page}`;
    // Workflow always opens on the project cards; openProject/openStep then show the project.
    this.set(page === 'workflow' ? { page, palette: false, projMenu: false, wfProject: false } : { page, palette: false, projMenu: false });
  }
  selectStep(id: StepId) {
    const pid = this.state.currentId;
    if (!pid) return;
    this.set((s) => ({ selStep: { ...s.selStep, [pid]: id } }));
    const lr = this.current?.steps[id]?.lastRun;
    if (lr) void this.loadRunLog(lr);
  }
  openStep(projectId: string, id: StepId) {
    if (projectId !== this.state.currentId) this.set({ undo: {} });
    this.set((s) => ({ currentId: projectId, selStep: { ...s.selStep, [projectId]: id } }));
    this.go('workflow');
    this.set({ wfProject: true });
    const lr = this.current?.steps[id]?.lastRun;
    if (lr) void this.loadRunLog(lr);
  }
  setOutTab(pid: string, step: StepId, tab: string) {
    this.set((s) => ({ outTab: { ...s.outTab, [`${pid}:${step}`]: tab } }));
  }
  openProject(id: string, page?: PageId) {
    const p = this.state.projects.find((x) => x.id === id);
    if (!p) return;
    if (id !== this.state.currentId) this.set({ undo: {} });
    this.set({ currentId: id, projMenu: false, palette: false });
    if (page) this.go(page);
    this.set({ wfProject: true });
  }
  // ---------------------------------------------------------------- appearance
  private themeMq: MediaQueryList | null = null;
  /** Sets <html data-theme="light|dark">; "system" follows prefers-color-scheme live. */
  applyTheme(theme: Theme) {
    const mq = (this.themeMq ??= window.matchMedia('(prefers-color-scheme: dark)'));
    const resolve = () => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      // Native title bar / scrollbars on Windows (no-op elsewhere and in a browser).
      const rt = (window as unknown as { runtime?: Record<string, () => void> }).runtime;
      if (this.state.env?.platform === 'windows' && rt) {
        (theme === 'system' ? rt.WindowSetSystemDefaultTheme : dark ? rt.WindowSetDarkTheme : rt.WindowSetLightTheme)?.();
      }
    };
    mq.onchange = theme === 'system' ? resolve : null;
    resolve();
  }
  async setTheme(theme: Theme) {
    this.applyTheme(theme);
    await this.saveSettings({ ...this.state.settings, theme });
  }
  async setLang(lang: Lang) {
    this.set({ lang });
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    await this.saveSettings({ ...this.state.settings, lang });
  }
  async saveSettings(s: Settings) {
    this.set({ settings: s });
    try {
      this.set({ settings: await api.SaveSettings(s) });
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------------------------------------------------------------- refresh
  async refreshProject(id: string) {
    try {
      const p = await api.GetProject(id);
      this.set((s) => ({ projects: s.projects.map((x) => (x.id === id ? p : x)) }));
      const lr = p.steps[this.selectedStep(id)]?.lastRun;
      if (lr) void this.loadRunLog(lr, true);
    } catch (e) {
      this.fail(e);
    }
  }
  private replaceProject(p: Project) {
    this.set((s) => ({ projects: s.projects.some((x) => x.id === p.id) ? s.projects.map((x) => (x.id === p.id ? p : x)) : [...s.projects, p] }));
  }
  async refreshRuns() {
    try {
      this.set({ runs: await api.ListRuns('') });
    } catch (e) {
      this.fail(e);
    }
  }
  async refreshTools() {
    try {
      this.set({ tools: await api.ListTools() });
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------------------------------------------------------------- projects
  /** Sizes are walked in Go; the UI keeps working while this runs. */
  async refreshStorage() {
    try {
      this.set({ storage: await api.StorageInfo() });
    } catch {
      /* the storage block simply stays as it was */
    }
  }
  // ---------------------------------------------------------------- tools
  /** Loads demo_data_tools (read in place) and keeps its presets for the tools. */
  async toolsLoadDemo() {
    let demo: ToolsDemoInfo;
    try {
      demo = await api.ToolsDemo();
    } catch (e) {
      this.fail(e);
      return;
    }
    this.set({ tDemo: demo });
    await this.toolsLoad(demo.path);
    if (this.state.tds?.path && demo.rois && !((this.state.tResults.rois as unknown[] | undefined)?.length)) {
      this.setToolResult('rois', demo.rois.rois);
    }
  }
  async toolsChooseAndLoad() {
    let path = '';
    try {
      path = await api.ToolsChooseData();
    } catch (e) {
      this.fail(e);
      return;
    }
    if (path) await this.toolsLoad(path);
  }
  async toolsLoad(path: string) {
    this.set({ tLoad: { fraction: 0, stage: 'read' }, tdsPath: path });
    try {
      const ds = await api.ToolsLoad(path);
      this.set({ tds: ds, tLoad: null, tResults: {}, tGroups: null, tIonMz: null });
    } catch (e) {
      this.set({ tLoad: null });
      this.fail(e);
    }
  }
  /** Runs one tool; resolves to its result, or throws the API error (shown by the tool). */
  async toolsRun<R>(cmd: ToolCmd, params: unknown): Promise<R> {
    this.set({ tBusy: { cmd, fraction: -1, stage: '' } });
    try {
      return (await api.ToolsRun(cmd, params)) as R;
    } finally {
      this.set({ tBusy: null });
    }
  }
  async toolsCancel() {
    try {
      await api.ToolsCancel();
    } catch (e) {
      this.fail(e);
    }
  }
  setToolResult(key: string, value: unknown) {
    this.set((s) => ({ tResults: { ...s.tResults, [key]: value } }));
  }
  async saveBinary(name: string, dataUrl: string) {
    try {
      const path = await api.SaveBinaryFile(name, dataUrl.replace(/^data:[^,]*,/, ''));
      if (path) this.toast(this.t('toSaved', { n: path }));
    } catch (e) {
      this.fail(e);
    }
  }

  /** Workflow overview (project cards). The open project and a running job are kept. */
  closeProject() {
    this.set({ projMenu: false, undo: {} });
    this.go('workflow');
  }
  async chooseFolder(title: string): Promise<string> {
    try {
      return await api.ChooseFolder(title);
    } catch (e) {
      this.fail(e);
      return '';
    }
  }
  async saveText(name: string, content: string) {
    try {
      const path = await api.SaveTextFile(name, content);
      if (path) this.toast(this.t('toSaved', { n: path }));
    } catch (e) {
      this.fail(e);
    }
  }
  async createProject(name: string, location: string) {
    try {
      const p = await api.CreateProject(name, location);
      this.set((s) => ({ projects: [...s.projects, p], currentId: p.id, dialog: null, projPick: p.id, selStep: { ...s.selStep, [p.id]: 's1' } }));
      this.go('workflow');
      this.set({ wfProject: true });
      void this.refreshStorage();
    } catch (e) {
      this.fail(e);
    }
  }
  async renameProject(id: string, name: string) {
    try {
      this.replaceProject(await api.RenameProject(id, name));
      this.set({ dialog: null });
      this.toast(this.t('toRenamed'));
    } catch (e) {
      this.fail(e);
    }
  }
  async deleteProject(id: string) {
    try {
      const token = await api.DeleteProject(id);
      const wasCurrent = this.state.currentId === id;
      this.set((s) => {
        const projects = s.projects.filter((p) => p.id !== id);
        return {
          projects,
          runs: s.runs.filter((r) => r.projectId !== id),
          currentId: s.currentId === id ? (projects[0]?.id ?? null) : s.currentId,
          undo: s.currentId === id ? {} : s.undo,
          projPick: null,
          dialog: null,
        };
      });
      // 8 s to undo; after that Go moves the folder to the system recycle bin.
      this.toast(this.t('toDeleted'), {
        ms: 8000,
        action: {
          label: this.t('undo'),
          run: () => {
            void api.UndoDeleteProject(token).then((p) => {
              this.set((s) => ({ projects: [...s.projects.filter((q) => q.id !== p.id), p], currentId: wasCurrent ? p.id : s.currentId }));
              this.toast(this.t('toRestored'));
              void this.refreshStorage();
            }, (e) => this.fail(e));
          },
        },
      });
      void this.refreshStorage();
    } catch (e) {
      this.fail(e);
    }
  }
  async addData() {
    const p = this.current;
    if (!p) return;
    try {
      this.set((s) => ({ imports: { ...s.imports, [p.id]: { copied: 0, total: 1 } } }));
      const next = await api.AddData(p.id);
      this.replaceProject(next);
      this.toast(this.t('toAdded'));
    } catch (e) {
      this.fail(e);
    } finally {
      this.set((s) => {
        const imports = { ...s.imports };
        delete imports[p.id];
        return { imports };
      });
    }
  }
  async importLabels() {
    const p = this.current;
    if (!p) return;
    try {
      const next = await api.ImportLabels(p.id);
      if (JSON.stringify(next.labels) === JSON.stringify(p.labels)) return; // dialog cancelled
      this.regionsChanged(next);
      this.clearUndo(p.id, 's2');
      if (next.labels) this.toast(this.t('toLabels', { f: next.labels.source ?? next.labels.file.replace(/^(data|regions)\//, ''), n: next.labels.regions.length }));
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------------------------------------------------------------- step 02 regions
  /** New regions or edits arrived: store the project, warn about stale steps, refresh RegionsInfo. */
  private regionsChanged(next: Project) {
    this.replaceProject(next);
    if (STEP_IDS.some((id) => next.steps[id]?.status === 'stale')) this.set((s) => ({ staleWarn: { ...s.staleWarn, [next.id]: true } }));
    void this.loadRegions(next.id);
  }
  async loadRegions(pid: string) {
    try {
      const info = await api.RegionsInfo(pid);
      this.set((s) => ({ regions: { ...s.regions, [pid]: info } }));
    } catch {
      /* the panel shows what the project has */
    }
  }
  async setRegionMethod(method: RegionMethod) {
    const p = this.current;
    if (!p || p.params.s2.method === method) return;
    await this.saveParams('s2', { ...p.params.s2, method }, false);
  }
  /** Step 02 Segmentation: the Tools segmentation on the project's data (the Tools worker loads it). */
  async segmentProject(params: SegParams) {
    const p = this.current;
    if (!p || this.state.tBusy || this.state.tLoad) return;
    this.set({ tBusy: { cmd: 'segment', fraction: -1, stage: '' }, regionSeg: p.id });
    try {
      const next = await api.SegmentProject(p.id, params);
      this.regionsChanged(next);
      this.clearUndo(p.id, 's2');
      this.toast(this.t('toSegmented', { n: next.labels?.regions.length ?? 0 }));
    } catch (e) {
      this.fail(e);
    } finally {
      this.set({ tBusy: null, regionSeg: null });
      await this.syncToolsDataset();
    }
  }
  /** The Tools worker may now hold another dataset (a project's data): show it on the Tools page. */
  async syncToolsDataset() {
    try {
      const cur = await api.ToolsCurrent();
      if (cur.path !== (this.state.tds?.path ?? '')) {
        this.set({ tds: cur.info, tdsPath: cur.path, tResults: {}, tGroups: null, tIonMz: null });
      }
    } catch {
      /* keep the Tools page as it is */
    }
  }
  async setRegionEdits(edits: RegionEdit[]) {
    const p = this.current;
    if (!p) return false;
    try {
      this.regionsChanged(await api.SetRegionEdits(p.id, edits));
      this.recordUndo(p);
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }
  renameRegion(from: string, to: string) {
    const p = this.current;
    to = to.trim();
    if (!p?.labels || !to || to === from) return Promise.resolve(false);
    return this.setRegionEdits([...(p.labels.edits ?? []), { op: 'rename', from: [from], to }]);
  }
  mergeRegions(from: string[], to: string) {
    const p = this.current;
    if (!p?.labels || from.length < 2 || !to.trim()) return Promise.resolve(false);
    return this.setRegionEdits([...(p.labels.edits ?? []), { op: 'merge', from, to: to.trim() }]);
  }
  undoRegionEdit() {
    const edits = this.current?.labels?.edits ?? [];
    if (!edits.length) return Promise.resolve(false);
    return this.setRegionEdits(edits.slice(0, -1));
  }
  /** Step 02 H&E: map the regions drawn on the registered H&E to the data pixels (HEApply). */
  async heApply(pid: string) {
    try {
      const next = await api.HEApply(pid);
      this.regionsChanged(next);
      this.toast(this.t('toHEApplied', { n: next.labels?.regions.length ?? 0 }));
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }
  /** Tools Segmentation → Send to project. */
  async sendSegmentation(pid: string, params: SegParams, result: unknown) {
    try {
      const next = await api.ToolsSendSegmentation(pid, params, result);
      this.regionsChanged(next);
      this.clearUndo(pid, 's2');
      this.toast(this.t('toSentSeg', { p: next.name }), { action: { label: this.t('openStep2'), run: () => this.openStep(pid, 's2') } });
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------------------------------------------------------------- params
  private async saveParams(step: keyof ProjectParams | 'plan', params: unknown, staleAll: boolean, msg?: string) {
    const p = this.current;
    if (!p) return;
    try {
      const next = await api.SaveParams(p.id, step, params);
      this.replaceProject(next);
      this.recordUndo(p);
      const newlyStale = STEP_IDS.some((id) => next.steps[id]?.status === 'stale' && p.steps[id]?.status !== 'stale');
      if (staleAll || newlyStale) this.set((s) => ({ staleWarn: { ...s.staleWarn, [p.id]: true } }));
      if (msg) this.toast(msg);
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }
  /** Steps 03–06 (s4 through saveS4 for the ion-mode message). */
  saveStep<K extends NumStep>(step: K, v: ProjectParams[K]) {
    if (step === 's4') return this.saveS4(v as ProjectParams['s4']);
    return this.saveParams(step, v, false);
  }
  async saveRegions(s2: ProjectParams['s2']) {
    const p = this.current;
    if (!p) return;
    const names = p.labels?.regions.map((r) => r.name) ?? [];
    const next = { ...s2, exclude: names.filter((n) => n !== s2.reference && n !== s2.comparison) };
    const changed = JSON.stringify(next) !== JSON.stringify(p.params.s2);
    return this.saveParams('s2', next, changed && this.hasResults(p), changed ? this.t('regionsChanged') : undefined);
  }
  async saveS4(s4: ProjectParams['s4']) {
    const p = this.current;
    if (!p) return;
    const ionChanged = s4.ionMode !== p.params.s4.ionMode;
    return this.saveParams('s4', s4, ionChanged && this.hasResults(p), ionChanged ? this.t('ionChanged') : undefined);
  }
  async togglePlan(id: StepId) {
    const p = this.current;
    if (!p) return;
    const plan = p.plan.includes(id) ? p.plan.filter((x) => x !== id) : STEP_IDS.filter((x) => p.plan.includes(x) || x === id);
    await this.saveParams('plan', { plan }, false);
  }
  async resetParams(step: StepId) {
    const p = this.current;
    if (!p) return;
    let ok: boolean | undefined = true;
    if (step === 's4') ok = await this.saveS4({ ...DEFAULT_S4, ionMode: p.data?.polarity ?? 'negative', workers: this.state.settings.workers || 4 });
    else if (step === 's3') ok = await this.saveStep('s3', DEFAULT_S3);
    else if (step === 's5') ok = await this.saveStep('s5', DEFAULT_S5);
    else if (step === 's6') ok = await this.saveStep('s6', DEFAULT_S6);
    else if (step === 's2' && p.labels) {
      const r = p.labels.regions;
      ok = await this.saveRegions({ reference: r[0]?.name ?? '', comparison: r[1]?.name ?? '', exclude: [] });
    }
    if (ok) this.toast(this.t('toReset'));
  }

  // ---------------------------------------------------------------- undo (spec v4 §4.1)
  private noRecord = false;
  /** What the undo stack of a step panel holds: the parameters that panel edits. */
  stepSnap(p: Project, step: StepId): unknown {
    const { reference, comparison } = p.params.s2;
    switch (step) {
      case 's2': return { reference, comparison, edits: p.labels?.edits ?? [] };
      case 's3': return { reference, comparison, s3: p.params.s3 };
      case 's4': case 's5': case 's6': return p.params[step];
      default: return null;
    }
  }
  /** Applies an undo / redo snapshot of a step panel (not recorded itself). */
  async restoreSnap(step: StepId, snap: unknown): Promise<boolean> {
    const p = this.current;
    if (!p || snap == null || this.state.job?.projectId === p.id) return false;
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    this.noRecord = true;
    try {
      const v = snap as { reference?: string; comparison?: string; edits?: RegionEdit[]; s3?: ProjectParams['s3'] };
      if (step === 's2' && v.edits && !same(v.edits, p.labels?.edits ?? [])) {
        if (!(await this.setRegionEdits(v.edits))) return false;
      }
      if (step === 's2' || step === 's3') {
        const cur = this.current!.params.s2;
        if (v.reference !== cur.reference || v.comparison !== cur.comparison) {
          if (!(await this.saveRegions({ ...cur, reference: v.reference ?? '', comparison: v.comparison ?? '' }))) return false;
        }
        if (step === 's3' && v.s3 && !same(v.s3, this.current!.params.s3)) return !!(await this.saveStep('s3', v.s3));
        return true;
      }
      if (step === 's4' || step === 's5' || step === 's6') return !!(await this.saveStep(step, snap as never));
      return false;
    } finally {
      this.noRecord = false;
    }
  }
  /** After a change made while `before` was current: push its snapshot for the open step. */
  private recordUndo(before: Project) {
    const after = this.state.projects.find((x) => x.id === before.id);
    if (this.noRecord || !after) return;
    const step = this.selectedStep(before.id);
    const a = this.stepSnap(before, step), b = this.stepSnap(after, step);
    if (a == null || JSON.stringify(a) === JSON.stringify(b)) return;
    const key = `${before.id}:${step}`;
    this.set((s) => {
      const st = s.undo[key] ?? { past: [], future: [] };
      return { undo: { ...s.undo, [key]: { past: [...st.past, a].slice(-50), future: [] } } };
    });
  }
  setUndo(key: string, st: UndoStacks<unknown>) {
    this.set((s) => ({ undo: { ...s.undo, [key]: st } }));
  }
  clearUndo(pid: string, step: StepId) {
    this.set((s) => {
      const undo = { ...s.undo };
      delete undo[`${pid}:${step}`];
      return { undo };
    });
  }

  // ---------------------------------------------------------------- run history (spec v4 §4.2)
  async restoreRun(runId: string): Promise<boolean> {
    const p = this.current;
    if (!p) return false;
    try {
      const next = await api.RestoreRun(p.id, runId);
      this.replaceProject(next);
      if (STEP_IDS.some((id) => next.steps[id]?.status === 'stale')) this.set((s) => ({ staleWarn: { ...s.staleWarn, [p.id]: true } }));
      const lr = next.steps[this.selectedStep(p.id)]?.lastRun;
      if (lr) void this.loadRunLog(lr);
      this.toast(this.t('toRunRestored', { r: runId }));
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }
  private hasResults(p: Project) {
    return STEP_IDS.some((id) => ['done', 'insufficient', 'stale', 'failed', 'stopped'].includes(p.steps[id]?.status ?? ''));
  }

  // ---------------------------------------------------------------- runs
  async runSteps(ids: StepId[]) {
    const p = this.current;
    if (!p || !ids.length || this.state.job) return;
    const first = STEP_IDS.find((x) => ids.includes(x))!;
    // Queue unfinished upstream steps before the first requested one, as Go's RunSteps does.
    const upstream = STEP_IDS.slice(0, STEP_IDS.indexOf(first)).filter((x) => p.steps[x]?.status !== 'done' && p.steps[x]?.status !== 'insufficient');
    const ordered = STEP_IDS.filter((x) => ids.includes(x) || upstream.includes(x));
    const why = this.blocker(p, ordered[0]);
    if (why) {
      if (why !== 'busy') this.toast(why, { error: true });
      return;
    }
    try {
      this.set({ jobLog: [] });
      const jobId = await api.RunSteps(p.id, ordered);
      this.set((s) => ({
        job: s.job?.jobId === jobId ? s.job : { jobId, projectId: p.id, stepId: ordered[0], queue: ordered, fraction: 0, stage: '', event: 'queued', cached: [] },
      }));
    } catch (e) {
      this.fail(e);
    }
  }
  runAll() {
    const p = this.current;
    if (!p) return;
    return this.runSteps(this.runAllList(p));
  }
  async stopRun() {
    const job = this.state.job;
    if (!job) return;
    try {
      await api.StopRun(job.jobId);
    } catch (e) {
      this.fail(e);
    }
  }
  async loadRunLog(runId: string, force = false) {
    if (!force && this.state.runLogs[runId]) return;
    try {
      const lines = await api.GetRunLog(runId);
      this.set((s) => ({ runLogs: { ...s.runLogs, [runId]: lines.slice(-LOG_LIMIT) } }));
    } catch {
      /* the log panel shows "not run yet" */
    }
  }
  async loadResult(runId: string, name: string) {
    const key = `${runId}|${name}`;
    if (this.state.results[key]) return;
    this.set((s) => ({ results: { ...s.results, [key]: { state: 'loading' } } }));
    try {
      const data = await api.GetResult(runId, name);
      if (data.kind === 'table') {
        // Header-only tables used to arrive without rows (white screen, 2026-12-08).
        data.columns ??= [];
        data.rows ??= [];
        data.total ??= data.rows.length;
      }
      this.set((s) => ({ results: { ...s.results, [key]: { state: 'ok', data } } }));
    } catch (e) {
      this.set((s) => ({ results: { ...s.results, [key]: { state: 'error', error: toApiError(e) } } }));
    }
  }

  // ---------------------------------------------------------------- tools
  async installTool(id: ToolId) {
    if (this.state.toolJobs[id]) return;
    if (id === 'ref') {
      const src = this.state.settings.referenceSource ?? '';
      if (!src) {
        // No source at all: ask for the local .tar.gz first.
        if (!(await this.chooseReferencePack())) return;
      } else if (isHFURL(src)) {
        // The default source is the private Hugging Face repo: it needs a token.
        const hf = this.state.hfToken ?? (await this.refreshHFToken());
        if (!hf?.set) {
          const t = this.t;
          this.toast(t('needHFToken'), { error: true, action: { label: t('openPrefs'), run: () => this.set({ dialog: { kind: 'prefs', tab: 'data' } }) } });
          return;
        }
      }
    }
    this.set((s) => ({ toolJobs: { ...s.toolJobs, [id]: { kind: 'install', phase: 'download', fraction: 0 } } }));
    try {
      await api.InstallTool(id);
    } catch (e) {
      this.clearToolJob(id);
      this.fail(e);
    }
  }
  async refreshHFToken(): Promise<HFTokenInfo | null> {
    try {
      const hf = await api.HFTokenStatus();
      this.set({ hfToken: hf });
      return hf;
    } catch {
      return null;
    }
  }
  /** Checks and saves a Hugging Face token ("" removes it). Returns the user name, or null on error. */
  async saveHFToken(token: string): Promise<string | null> {
    try {
      const hf = await api.SaveHFToken(token);
      this.set({ hfToken: hf });
      if (token.trim()) this.toast(this.t('hfSaved', { u: hf.user ?? '' }));
      return hf.user ?? '';
    } catch (e) {
      this.fail(e);
      return null;
    }
  }
  /** Pick a local reference pack file; returns false when cancelled. */
  async openProjectFolder(id: string) {
    try {
      await api.OpenProjectFolder(id);
    } catch (e) {
      this.fail(e);
    }
  }
  async chooseReferencePack(): Promise<boolean> {
    try {
      const path = await api.ChooseReferencePack();
      if (!path) return false;
      this.set({ settings: await api.GetSettings() });
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }
  async uninstallTool(id: ToolId) {
    this.set((s) => ({ dialog: null, toolJobs: { ...s.toolJobs, [id]: { kind: 'uninstall', phase: null, fraction: 0 } } }));
    try {
      await api.UninstallTool(id);
    } catch (e) {
      this.clearToolJob(id);
      this.fail(e);
    }
  }
  async cancelToolJob(id: ToolId) {
    try {
      await api.CancelToolJob(id);
    } catch (e) {
      this.fail(e);
    }
  }
  private clearToolJob(id: ToolId) {
    this.set((s) => {
      const next = { ...s.toolJobs };
      delete next[id];
      return { toolJobs: next };
    });
  }

  // ---------------------------------------------------------------- shiny
  async refreshShiny() {
    try {
      this.set({ shinyApps: await api.ShinyList() });
    } catch (e) {
      this.fail(e);
    }
  }
  async shinyInstall(id: string) {
    try {
      await api.ShinyInstall(id);
    } catch (e) {
      this.fail(e);
    }
  }
  /** Starts the app if needed and shows it embedded once it runs. */
  async shinyOpen(id: string) {
    this.set({ shinyView: id });
    const app = this.state.shinyApps.find((a) => a.id === id);
    if (app && (app.state === 'running' || app.state === 'starting')) return;
    try {
      const st = await api.ShinyStart(id);
      this.set((s) => ({ shinyApps: s.shinyApps.map((a) => (a.id === id ? st : a)) }));
    } catch (e) {
      this.set({ shinyView: null });
      this.fail(e);
    }
  }
  async shinyStop(id: string) {
    try {
      await api.ShinyStop(id);
    } catch (e) {
      this.fail(e);
    }
  }

  copy(text: string) {
    navigator.clipboard?.writeText(text).catch(() => undefined);
    this.toast(this.t('toCopied'));
  }
}

export const store = new AppStore();
