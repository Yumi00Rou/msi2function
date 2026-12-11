// Typed models shared by the store, the Wails bridge and the mock backend.
// Source of truth: docs/CONTRACT.md (v0 · 2026-12-03). Change the contract first.

export const STEP_IDS = ['s1', 's2', 's3', 's4', 's5', 's6'] as const;
export type StepId = (typeof STEP_IDS)[number];

/** CONTRACT §2 */
export type StepStatus =
  | 'ready'
  | 'running'
  | 'done'
  | 'insufficient'
  | 'stale'
  | 'blocked'
  | 'failed'
  | 'stopped'
  | 'off';

/** CONTRACT §1: run_pipeline stages per step (12 in total). */
export const STEP_STAGES: Record<StepId, string[]> = {
  s1: ['read_msi_data'],
  s2: ['define_roi'],
  s3: ['detect_de_features'],
  s4: ['generate_pseudo_ms2', 'match_spectral_library'],
  s5: ['calculate_mfc'],
  s6: [
    'embed_features',
    'select_k',
    'cluster_features',
    'select_representatives',
    'retrieve_neighbors',
    'build_llm_evidence',
  ],
};

/** CONTRACT §1: value of run_pipeline(to = ...) per step. */
export const STEP_TO: Record<StepId, string> = {
  s1: 'read_msi_data',
  s2: 'define_roi',
  s3: 'detect_de_features',
  s4: 'match_spectral_library',
  s5: 'calculate_mfc',
  s6: 'build_llm_evidence',
};

/** Steps that need the reference resources tool (`ref`). */
export const REF_STEPS: StepId[] = ['s4', 's5', 's6'];

export type IonMode = 'negative' | 'positive';

export interface Region {
  name: string;
  pixels: number;
  /** From the region table (regions/regions.tsv); Go fills both for old projects. */
  labelId?: number;
  color?: string;
}

/** Step 02: how regions are defined. 'he' = H&E registration. */
export type RegionMethod = 'segmentation' | 'import' | 'he';

/** One region edit; applied in order on top of the raw labels (undo = drop the last). */
export interface RegionEdit {
  op: 'rename' | 'merge';
  from: string[];
  to: string;
}

/** Bounding box of the data pixel coordinates. */
export interface DataGrid {
  width: number;
  height: number;
  xmin: number;
  ymin: number;
  pixels: number;
}

/** Segmentation parameters (Tools → Segmentation, msi_tools.R mt_segment). */
export interface SegParams {
  method: 'kmeans' | 'ssc';
  k: number;
  seed: number;
  r: number;
  s: number;
}

/** RegionsInfo(projectId): data grid and the saved segmentation ({params, result}) of step 02. */
export interface RegionsInfo {
  grid: DataGrid | null;
  gridError?: string;
  segmentation: { params: SegParams; result: unknown } | null;
}

// ---- Step 02 H&E registration (Go internal/he, registration.json; CONTRACT §8) ----
/** Affine MSI grid (x - xmin, y - ymin; pixel centres) → original H&E (u, v): u = a·x + b·y + c, v = d·x + e·y + f. */
export type Affine = [[number, number, number], [number, number, number]];
export type Pt = [number, number];
/** One landmark pair; a side is null while only the other was clicked. */
export interface HELandmark { id: number; msi: Pt | null; he: Pt | null }
export interface HERegion { id: string; name: string; color: string }
/** In original H&E pixels. polygon: rings (outline, then holes); brush: points + radius. */
export interface HEShape { id: string; region: string; kind: 'polygon' | 'brush'; rings?: Pt[][]; points?: Pt[]; radius?: number }
export interface HEImage {
  original: string; name: string; width: number; height: number;
  thumb: string; thumbWidth: number; thumbHeight: number; thumbScale: number;
  reg: string; regWidth: number; regHeight: number; regScale: number;
}
export interface HEAutoInfo { affine: Affine; metric: number | null; iterations: number; stop: string; tool: string; version: string; python?: string; init: boolean; msiImage?: string }
export interface HEMsiImageRef { mz: number | null; tol?: number }
/** The part of registration.json the panel edits (undoable). */
export interface HEEdit {
  landmarks: HELandmark[];
  mode: 'landmarks' | 'auto';
  regions: HERegion[];
  shapes: HEShape[];
  geojson: string;
  msiImage: HEMsiImageRef;
}
export interface HERegistration extends HEEdit {
  version: number;
  image: HEImage | null;
  grid: { width: number; height: number; xmin: number; ymin: number } | null;
  affine: Affine | null;
  rms: number | null;
  auto: HEAutoInfo | null;
  tool: string;
  toolVersion: string;
}
export interface HEState { registration: HERegistration | null; thumb: string }
/** values 0–1 row-major, -1 = no pixel. */
export interface HEMsiImage { width: number; height: number; values: number[]; label: string }
export interface HEAutoStatus { available: boolean; python?: string; simpleitk?: string; message?: string; detail?: string }
export interface HEGeoJSON { file: string; regions: HERegion[]; shapes: HEShape[] }

export interface ProjectData {
  format: 'imzml' | 'csv';
  files: string[];
  bytes: number;
  /** Polarity declared in the imzML; the import copies it to step 04's ion mode. */
  polarity?: 'negative' | 'positive';
}

/** Step 02 regions: one label per data pixel in `file` (regions/labels.tsv; old projects data/labels.tsv). */
export interface ProjectLabels {
  file: string;
  regions: Region[];
  method?: RegionMethod;
  /** Imported file name, or e.g. "kmeans · k = 4". */
  source?: string;
  /** regions/labels_raw.tsv and its regions (before edits). */
  raw?: string;
  rawRegions?: Region[];
  edits?: RegionEdit[];
  /** Data pixels without a label ("unassigned"), of `total`. */
  unassigned?: number;
  total?: number;
  unassignedFraction?: number;
  segParams?: SegParams;
}

export interface S2Params {
  reference: string;
  comparison: string;
  exclude: string[];
  /** View setting only (never makes a step stale). Go fills it in every view. */
  method?: RegionMethod;
}
/** Step 03 (msidataset config$params$de). Go: internal/project/params36.go. */
export interface S3Params {
  /** |log2FC| > log2fc */
  log2fc: number;
  /** adjusted p < fdr */
  fdr: number;
  pAdjust: 'BH' | 'bonferroni' | 'holm';
  /** Spatial tile edge in pixels (tiles are the pseudo-replicates). */
  tilePixels: number;
  /** Pixels of each region a tile needs to count. */
  regionMinPixels: number;
}
export interface S4Params {
  ionMode: IonMode;
  workers: number;
  /** Subset of ADDUCTS[ionMode]; empty / missing = all. */
  adducts?: string[];
  minRho: number;
  minMzGap: number;
  precursorPpm: number;
  fragmentPpm: number;
  minMatchedPeaks: number;
}
export interface MFCWeights {
  pseudo: number;
  ms1: number;
  spatial: number;
  cluster: number;
}
export interface S5Params {
  ms1Ppm: number;
  minPriorityScore: number;
  weights: MFCWeights;
}
export interface S6Params {
  kMode: 'auto' | 'fixed';
  kMin: number;
  kMax: number;
  /** Used when kMode = fixed. */
  k: number;
  minModuleSize: number;
}
/** Adducts msidataset uses per ion mode (Go project.AdductsFor). */
export const ADDUCTS: Record<IonMode, string[]> = { positive: ['[M+H]+', '[M+Na]+', '[M+K]+'], negative: ['[M-H]-', '[M+Cl]-'] };
/** Defaults (msidataset 0.2.1.9002), same as Go params36.go. */
export const DEFAULT_S3: S3Params = { log2fc: 0.25, fdr: 0.05, pAdjust: 'BH', tilePixels: 20, regionMinPixels: 30 };
export const DEFAULT_S4: Omit<S4Params, 'ionMode' | 'workers'> = { adducts: [], minRho: 0.8, minMzGap: 10, precursorPpm: 10, fragmentPpm: 15, minMatchedPeaks: 2 };
export const DEFAULT_S5: S5Params = { ms1Ppm: 10, minPriorityScore: 0, weights: { pseudo: 0.7, ms1: 0.1, spatial: 0.2, cluster: 0.1 } };
export const DEFAULT_S6: S6Params = { kMode: 'auto', kMin: 2, kMax: 8, k: 5, minModuleSize: 5 };
/** Default k search range of step 06. */
export const S6_K_RANGE = [DEFAULT_S6.kMin, DEFAULT_S6.kMax] as const;
export interface ProjectParams {
  s2: S2Params;
  s3: S3Params;
  s4: S4Params;
  s5: S5Params;
  s6: S6Params;
}
export type ParamStep = keyof ProjectParams;

/** One parameter of a past run that differs from now (key "s3.log2fc"). */
export interface ParamChange {
  key: string;
  then: unknown;
  now: unknown;
}
/** StepHistory(projectId, stepId): kept runs of a step, newest first. */
export interface HistoryEntry {
  runId: string;
  started: string;
  status: RunStatus;
  durationSec: number | null;
  /** The run the step shows now. */
  current: boolean;
  changed: ParamChange[] | null;
}

export interface StepState {
  status: StepStatus;
  lastRun?: string;
  exit?: number;
  /** res$status for exit code 3, e.g. INSUFFICIENT_FEATURES (not in CONTRACT §4 yet; optional). */
  note?: string;
}

/** CONTRACT §4 project.json */
export interface Project {
  id: string;
  name: string;
  desc: string;
  created: string;
  data: ProjectData | null;
  labels: ProjectLabels | null;
  params: ProjectParams;
  steps: Partial<Record<StepId, StepState>>;
  plan: StepId[];
  /** Filled in by the app: project folder and when project.json last changed. */
  dir?: string;
  modified?: string;
}

/** Sidebar storage block: App = data root + projects kept elsewhere. */
export interface StorageInfo {
  app: number;
  diskTotal: number;
  diskUsed: number;
  projects: Record<string, number>;
}


/** One Shiny app: registry entry + state. error is R's message, or "timeout:<s>" / "exit:<code>". */
export interface ShinyApp {
  id: string;
  name: string;
  icon: string;
  package: string;
  min_version: string;
  source: string;
  launch: string;
  description_en: string;
  description_zh: string;
  state: 'not_installed' | 'installing' | 'stopped' | 'starting' | 'running' | 'failed';
  version: string;
  outdated: boolean;
  url: string;
  error: string;
}

/** Tools demo (<demo_data_dir>/demo_data_tools): dataset path and presets. */
export interface ToolsDemoInfo {
  path: string;
  rois: { rois: { id: string; name: string; color: string; shape: { kind: 'rect' | 'polygon' | 'free'; points: [number, number][] } }[]; groups: { a: string; b: string } } | null;
  defaults: {
    ion_image: { mz: number; tol: number; unit: 'ppm' | 'da'; normalize: 'none' | 'tic' | 'rms'; cmap: string };
    segmentation: { method: 'kmeans' | 'ssc'; k: number; r: number; seed: number };
    differential: { method: 'wilcoxon' | 't'; fc: number; padj: number };
  } | null;
  mass: { formula: string; observed_mz: number; theoretical_mz: number; ion_mode?: 'positive' | 'negative' } | null;
}

/** Tools: the dataset held by the R worker (tools_worker.R "load"). */
export interface ToolsDataset {
  path: string;
  width: number;
  height: number;
  pixels: number;
  mz_min: number;
  mz_max: number;
  peaks: number;
  ion_mode: 'positive' | 'negative' | 'unknown';
  pixel_size: number | null;
  centroided: boolean;
}
export type ToolCmd = 'ion_image' | 'mean_spectrum' | 'segment' | 'roi_stats' | 'diff' | 'group_values';

/** Workflow → R Code. source "run" = parameters of the last finished run; "draft" = current settings. */
export interface Script {
  name: string;
  code: string;
  source: 'run' | 'draft';
}

/** CONTRACT §7 manifest.json */
export type ManifestKind = 'table' | 'plot' | 'json' | 'viz' | 'file';
export interface ManifestFile {
  name: string;
  kind: ManifestKind;
  rows?: number;
  title?: string;
}
export interface Manifest {
  step: StepId;
  /** null = normal; a stage status such as UNRESOLVED_REGIONS / INSUFFICIENT_FEATURES (exit 3); or "ERROR". */
  status: string | null;
  files: ManifestFile[];
  to?: string;
  skipped?: { name: string; reason: string }[];
  counts?: { de_features?: number; [k: string]: number | undefined };
  details?: { missing_regions?: string[]; [k: string]: unknown };
  versions?: Record<string, string>;
  error?: string;
}

export type Cell = string | number | boolean | null;

/** Return value of GetResult(runId, name). Tables are truncated to the first N rows by Go. */
export type ResultPayload =
  | { kind: 'table'; name: string; columns: string[]; rows: Cell[][]; total: number }
  | { kind: 'json'; name: string; data: unknown }
  | { kind: 'image'; name: string; path: string };

export type ToolId = 'msi' | 'ref' | 'sha' | 'shb' | 'shc';
export type ToolKind = 'analysis' | 'reference' | 'shiny';

export interface Tool {
  id: ToolId;
  kind: ToolKind;
  installed: boolean;
  version?: string;
  bytes?: number;
  updateAvailable?: boolean;
  /** Only for `ref`: which ion-mode resources the installed pack contains. */
  resources?: { negative: boolean; positive: boolean };
}

export type RunStatus = 'done' | 'failed' | 'stopped' | 'insufficient' | 'running';

export interface RunRecord {
  id: string; // YYYYMMDD-HHMMSS-<stepId>
  projectId: string;
  stepId: StepId;
  status: RunStatus;
  started: string; // ISO time
  durationSec: number | null;
  exit: number | null;
  /** Snapshot of the params used for this run (from config.json). */
  params?: Partial<ProjectParams>;
  versions?: { tool: string; reference: string | null };
}

export interface Settings {
  lang: 'en' | 'zh';
  dataRoot: string;
  workers: number;
  advanced: boolean;
  notify: boolean;
  restoreLast: boolean;
  /** Appearance: follow the OS, or force light / dark. Missing = 'system'. */
  theme?: Theme;
  /** Reference pack source: https URL or local path of msidataset-reference-<ver>.tar.gz. */
  referenceSource?: string;
  /** Runs kept per step for Restore (1–20; 0 / missing = 3). */
  historyKeep?: number;
}

/** Hugging Face token state; the token itself never leaves Go. */
export interface HFTokenInfo {
  set: boolean;
  source: '' | 'app' | 'env' | 'hf-cli';
  hint: string;
  user?: string;
}

export interface DiskUsage {
  tools: number;
  projects: number;
}

export type Theme = 'system' | 'light' | 'dark';

export interface Env {
  platform: 'darwin' | 'windows' | 'linux';
  version: string;
  dataRoot: string;
  memoryBytes: number;
}

// ---- export (spec §5, CONTRACT §8 "Export") ----
/** What to export for one step. */
export interface ExportParts {
  figures: boolean;
  tables: boolean;
  code: boolean;
  params: boolean;
  logs: boolean;
}
export interface ExportOptions {
  /** Steps left out are not exported. */
  steps: Partial<Record<StepId, ExportParts>>;
  /** PNG dpi (300 / 600); 0 = no PNG. */
  png: number;
  svg: boolean;
  pdf: boolean;
  /** csv: one file per table; xlsx: one workbook, one sheet per table. */
  table: 'csv' | 'xlsx';
  /** Reproducibility bundle: pipeline.R, params.yaml, sessionInfo, sha256 of the data, tool versions. */
  repro: boolean;
  /** Self-contained HTML summary report. */
  report: boolean;
  /** "" = <project>/exports/<YYYYMMDD_HHMM>; a folder gets <project>_<YYYYMMDD_HHMM> inside; a .zip path is used as is. */
  dest: string;
  zip: boolean;
  /** No step sub-folders (one-step export). */
  flat?: boolean;
}
/** One chart drawn in the browser: SVG always, PNG (base64 at options.png dpi) when PNG is on. */
export interface ExportFigure {
  step: StepId;
  name: string;
  title: string;
  svg: string;
  png: string;
}
export interface ExportSession {
  id: string;
  path: string;
}
export interface ExportResult {
  path: string;
  files: number;
}
export interface ExportProgress {
  id: string;
  fraction: number;
  stage: string;
}

/** CONTRACT §8: all errors are {message, detail}. */
export interface ApiError {
  message: string;
  detail: string;
}

// ---- events (CONTRACT §8) ----
export interface ImportProgress {
  projectId: string;
  copied: number;
  total: number;
}
export type ProgressEvent = 'cached' | 'start' | 'done';
export interface RunProgress {
  jobId: string;
  stepId: StepId;
  fraction: number;
  stage: string;
  event: ProgressEvent;
}
export interface RunLog {
  jobId: string;
  line: string;
}
export interface RunDone {
  jobId: string;
  stepId: StepId;
  status: 'done' | 'failed' | 'stopped' | 'insufficient';
  exit: number;
}
export type ToolPhase = 'download' | 'extract' | 'verify' | 'trial';
export interface ToolProgress {
  toolId: ToolId;
  phase: ToolPhase;
  fraction: number;
}
export interface ToolDone {
  toolId: ToolId;
  ok: boolean;
  error: string | null;
}

export interface EventMap {
  'import:progress': ImportProgress;
  'run:progress': RunProgress;
  'run:log': RunLog;
  'run:done': RunDone;
  'tool:progress': ToolProgress;
  'tool:done': ToolDone;
  'shiny:status': ShinyApp;
  'tools:progress': { fraction: number; stage: string; cmd: string };
  'export:progress': ExportProgress;
}
export type EventName = keyof EventMap;

/**
 * CONTRACT §8 binding methods. Argument lists beyond the method names are this
 * frontend's proposal (see README "待定"); Go should match or the contract should be amended.
 */
export interface Backend {
  ListProjects(): Promise<Project[]>;
  GetProject(id: string): Promise<Project>;
  /** location "" = the default projects folder; start "neg" / "pos" copies that demo in, "" = empty. */
  CreateProject(name: string, location: string): Promise<Project>;
  /** Copies a bundled demo into the project and fills in steps 01-02 and the ion mode. */
  ToolsDemo(): Promise<ToolsDemoInfo>;
  /** Native folder picker; "" = cancelled. */
  ChooseFolder(title: string): Promise<string>;
  StorageInfo(): Promise<StorageInfo>;
  StepScript(projectId: string, stepId: StepId): Promise<Script>;
  PipelineScript(projectId: string): Promise<Script>;
  /** Save dialog, then writes content; resolves to the path ("" = cancelled). */
  SaveTextFile(name: string, content: string): Promise<string>;
  SaveBinaryFile(name: string, base64: string): Promise<string>;
  /** Export: open a session, stream browser figures, then finish (progress as export:progress). */
  ExportBegin(projectId: string, opts: ExportOptions): Promise<ExportSession>;
  ExportFigure(id: string, fig: ExportFigure): Promise<void>;
  ExportFinish(id: string): Promise<ExportResult>;
  ExportCancel(id: string): Promise<void>;
  /** Save dialog for a .zip ("" = cancelled). */
  ExportChooseZip(name: string): Promise<string>;
  /** Shows a folder, or the folder holding a file, in Explorer / Finder. */
  ShowPath(path: string): Promise<void>;
  /** SVG -> vector PDF in Go, then a save dialog ("" = cancelled). */
  SaveFigurePDF(name: string, svg: string): Promise<string>;
  /** The whole table file (not only the rows shown) as CSV or XLSX, via a save dialog. */
  SaveTable(runId: string, name: string, format: 'csv' | 'xlsx', fileName: string): Promise<string>;
  /** Tools: native .imzML picker ("" = cancelled). */
  ToolsChooseData(): Promise<string>;
  ToolsLoad(path: string): Promise<ToolsDataset>;
  ToolsCurrent(): Promise<{ path: string; info: ToolsDataset | null }>;
  ToolsRun(cmd: ToolCmd, params: unknown): Promise<unknown>;
  ToolsCancel(): Promise<void>;
  ToolsLog(): Promise<string[]>;
  ToolsCode(cmd: ToolCmd, params: unknown): Promise<Script>;
  ToolsLoadROIs(dataset: string): Promise<unknown>;
  ToolsSaveROIs(dataset: string, rois: unknown): Promise<void>;
  /** Creates a project from the bundled negative-ion demo (data, labels, params filled). */
  RenameProject(id: string, name: string): Promise<Project>;
  /** Takes the project out of the list; returns a token for UndoDeleteProject (8 s, then the folder goes to the recycle bin). */
  DeleteProject(id: string): Promise<string>;
  UndoDeleteProject(token: string): Promise<Project>;
  /** Shows the project's folder in Explorer / Finder. */
  OpenProjectFolder(id: string): Promise<void>;
  /** Opens a native file picker in Go; copy progress arrives as import:progress. Resolves to the updated project when copied === total. */
  AddData(projectId: string): Promise<Project>;
  /** Label table (CSV/TSV: x, y, label|region) or label image (PNG/TIFF) → step-02 regions. Cancel = unchanged project. */
  ImportLabels(projectId: string): Promise<Project>;
  /** Data grid and the saved segmentation of step 02. */
  RegionsInfo(projectId: string): Promise<RegionsInfo>;
  /** Runs the Tools segmentation on the project's data (loads it into the Tools worker) and makes the clusters the regions. */
  SegmentProject(projectId: string, params: SegParams): Promise<Project>;
  /** Replaces the whole region edit list (rename / merge). */
  SetRegionEdits(projectId: string, edits: RegionEdit[]): Promise<Project>;
  /** Projects whose data is the file loaded in Tools. */
  ToolsMatchingProjects(): Promise<{ id: string; name: string }[]>;
  /** Tools Segmentation → "Send to project": the result becomes that project's step-02 regions. */
  ToolsSendSegmentation(projectId: string, params: SegParams, result: unknown): Promise<Project>;
  /** Step 02 H&E: saved registration + thumbnail (data URL); registration null before an image is uploaded. */
  HELoad(projectId: string): Promise<HEState>;
  /** File dialog for the H&E (JPG / PNG / TIFF); a new image starts a new registration. Cancel = unchanged. */
  HEChooseImage(projectId: string): Promise<HEState>;
  /** Saves the panel's edits; Go recomputes affine / rms / tool. */
  HESave(projectId: string, edit: HEEdit): Promise<HERegistration>;
  /** TIC (mz null) or one ion image of the project data (Tools worker). */
  HEMsiImage(projectId: string, mz: number | null, tol: number): Promise<HEMsiImage>;
  HEAutoStatus(): Promise<HEAutoStatus>;
  /** Runs tools/he/he_register.py (landmark affine as init when ≥ 3 pairs); mode becomes auto. */
  HEAuto(projectId: string): Promise<HERegistration>;
  HECancelAuto(): Promise<void>;
  /** QuPath GeoJSON → regions and shapes for the panel (file "" = cancelled). */
  HEImportGeoJSON(projectId: string): Promise<HEGeoJSON>;
  /** Maps every data pixel centre through the affine and makes the drawn regions the step-02 regions. */
  HEApply(projectId: string): Promise<Project>;
  /** stepId 'plan' stores the run plan ({plan: StepId[]}). Returns the project with downstream steps marked stale. */
  SaveParams(projectId: string, stepId: ParamStep | 'plan', params: unknown): Promise<Project>;
  RunSteps(projectId: string, stepIds: StepId[]): Promise<string>;
  /** Kept runs of one step (newest first) with the parameters that differ from now. */
  StepHistory(projectId: string, stepId: StepId): Promise<HistoryEntry[]>;
  /** Makes a kept run the step's current result again (its parameters come back; later steps become Outdated). */
  RestoreRun(projectId: string, runId: string): Promise<Project>;
  StopRun(jobId: string): Promise<void>;
  ListTools(): Promise<Tool[]>;
  InstallTool(id: ToolId): Promise<void>;
  UninstallTool(id: ToolId): Promise<void>;
  CancelToolJob(id: ToolId): Promise<void>;
  /** Native picker for a local reference pack; stores it as settings.referenceSource. "" = cancelled. */
  ChooseReferencePack(): Promise<string>;
  DiskUsage(): Promise<DiskUsage>;
  HFTokenStatus(): Promise<HFTokenInfo>;
  /** Checks the token with Hugging Face, then saves it ("" removes the saved token). */
  SaveHFToken(token: string): Promise<HFTokenInfo>;
  /** Registered Shiny apps (tools/shiny/shiny_apps.json); changes arrive as "shiny:status". */
  ShinyList(): Promise<ShinyApp[]>;
  ShinyInstall(id: string): Promise<void>;
  ShinyStart(id: string): Promise<ShinyApp>;
  ShinyStop(id: string): Promise<void>;
  ShinyLog(id: string): Promise<string>;
  ListRuns(projectId: string): Promise<RunRecord[]>;
  GetRunLog(runId: string): Promise<string[]>;
  GetResult(runId: string, name: string): Promise<ResultPayload>;
  GetSettings(): Promise<Settings>;
  SaveSettings(s: Settings): Promise<Settings>;
  Env(): Promise<Env>;
}
