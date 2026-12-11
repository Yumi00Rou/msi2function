// The only place that talks to Go. When the Wails bridge (window.go.main.App) is present and
// the URL has no ?mock=1, calls go to Go and events come from window.runtime.EventsOn.
// Otherwise an in-browser mock backend serves the same interface and events.

import { DEFAULT_S3, DEFAULT_S4, DEFAULT_S5, DEFAULT_S6, type ApiError, type Backend, type EventMap, type EventName } from './types';
import { createMockBackend } from './mockBackend';

type WailsApp = Record<string, (...args: unknown[]) => Promise<unknown>>;
interface WailsWindow {
  go?: { main?: { App?: WailsApp } };
  runtime?: {
    EventsOn?: (name: string, cb: (...data: unknown[]) => void) => (() => void) | void;
    EventsOff?: (name: string) => void;
    BrowserOpenURL?: (url: string) => void;
  };
}

const w = window as unknown as WailsWindow;
const query = new URLSearchParams(window.location.search);

export const isMock: boolean = query.get('mock') === '1' || !w.go?.main?.App;

/** Turn whatever Go (or the mock) rejected with into {message, detail}. */
let errLang: 'zh' | 'en' = 'zh';
/** Go errors carry message (Chinese) and messageEn; the store sets the interface language here. */
export function setErrorLang(lang: 'zh' | 'en') {
  errLang = lang;
}

/** Parses Go's {"message","messageEn","detail"} JSON (a string, or an Error whose message is that string). */
function fromJson(text: string): ApiError | null {
  const s = text.trim();
  if (!s.startsWith('{')) return null;
  try {
    const o = JSON.parse(s) as { message?: unknown; messageEn?: unknown; detail?: unknown };
    if (typeof o.message !== 'string') return null;
    const msg = errLang === 'en' && typeof o.messageEn === 'string' && o.messageEn ? o.messageEn : o.message;
    return { message: msg, detail: typeof o.detail === 'string' ? o.detail : '' };
  } catch {
    return null;
  }
}

export function toApiError(e: unknown): ApiError {
  if (e && typeof e === 'object' && 'message' in e) {
    const o = e as { message: unknown; detail?: unknown };
    const inner = fromJson(String(o.message));
    if (inner) return inner;
    return { message: String(o.message), detail: o.detail == null ? '' : String(o.detail) };
  }
  if (typeof e === 'string') return fromJson(e) ?? { message: e, detail: e };
  return { message: errLang === 'en' ? 'Something went wrong.' : '出了点问题。', detail: String(e) };
}

/** A new project has no s2 yet; old backends may omit params. The UI always gets both objects. */
function normProject<T>(v: T): T {
  const p = v as unknown as Record<string, unknown> | null;
  if (!p || typeof p !== 'object' || !('steps' in p) || !('id' in p)) return v;
  const params = (p.params ?? {}) as Record<string, unknown>;
  const s2 = (params.s2 ?? {}) as Record<string, unknown>;
  const s4 = (params.s4 ?? {}) as Record<string, unknown>;
  p.params = {
    ...params,
    s2: {
      reference: s2.reference ?? '', comparison: s2.comparison ?? '', exclude: s2.exclude ?? [],
      method: s2.method ?? ((p.labels as { method?: string } | null)?.method ?? (p.labels ? 'import' : 'segmentation')),
    },
    s3: { ...DEFAULT_S3, ...(params.s3 as object | undefined) },
    s4: { ...DEFAULT_S4, ...s4, ionMode: s4.ionMode ?? 'negative', workers: s4.workers ?? 4, adducts: (s4.adducts as string[] | undefined) ?? [] },
    s5: { ...DEFAULT_S5, ...(params.s5 as object | undefined) },
    s6: { ...DEFAULT_S6, ...(params.s6 as object | undefined) },
  };
  p.steps ??= {};
  p.plan ??= ['s1', 's2', 's3', 's4', 's5', 's6'];
  return v;
}
const normResult = <T,>(v: T): T => (Array.isArray(v) ? (v.map(normProject) as T) : normProject(v));

const METHODS = [
  'ListProjects', 'GetProject', 'CreateProject', 'ToolsDemo', 'RenameProject', 'DeleteProject', 'UndoDeleteProject', 'OpenProjectFolder', 'ChooseFolder', 'StorageInfo', 'StepScript', 'PipelineScript', 'SaveTextFile', 'SaveBinaryFile', 'ToolsChooseData', 'ToolsLoad', 'ToolsCurrent', 'ToolsRun', 'ToolsCancel', 'ToolsLog', 'ToolsCode', 'ToolsLoadROIs', 'ToolsSaveROIs', 'AddData', 'ImportLabels',
  'RegionsInfo', 'SegmentProject', 'SetRegionEdits', 'ToolsMatchingProjects', 'ToolsSendSegmentation',
  'HELoad', 'HEChooseImage', 'HESave', 'HEMsiImage', 'HEAutoStatus', 'HEAuto', 'HECancelAuto', 'HEImportGeoJSON', 'HEApply',
  'ExportBegin', 'ExportFigure', 'ExportFinish', 'ExportCancel', 'ExportChooseZip', 'ShowPath', 'SaveFigurePDF', 'SaveTable',
  'SaveParams', 'RunSteps', 'StepHistory', 'RestoreRun', 'StopRun', 'ListTools', 'InstallTool', 'UninstallTool', 'CancelToolJob', 'ChooseReferencePack', 'DiskUsage', 'HFTokenStatus', 'SaveHFToken', 'ShinyList', 'ShinyInstall', 'ShinyStart', 'ShinyStop', 'ShinyLog',
  'ListRuns', 'GetRunLog', 'GetResult', 'GetSettings', 'SaveSettings', 'Env',
] as const satisfies readonly (keyof Backend)[];

function wailsBackend(app: WailsApp): Backend {
  const out = {} as Record<string, unknown>;
  for (const m of METHODS) {
    out[m] = async (...args: unknown[]) => {
      const fn = app[m];
      if (!fn) throw { message: 'This version of the app is missing a function the interface needs.', detail: `window.go.main.App.${m} is undefined` };
      try {
        return normResult(await fn(...args));
      } catch (e) {
        throw toApiError(e);
      }
    };
  }
  return out as unknown as Backend;
}

const mock = isMock ? createMockBackend({ speed: Number(query.get('speed')) || 1 }) : null;

export const api: Backend = mock ? wrapBackend(mock) : wailsBackend(w.go!.main!.App!);

/** The mock goes through the same project normalisation as Go results. */
function wrapBackend(b: Backend): Backend {
  const out = {} as Record<string, unknown>;
  for (const [k, fn] of Object.entries(b)) out[k] = async (...args: unknown[]) => normResult(await (fn as (...a: unknown[]) => Promise<unknown>)(...args));
  return out as unknown as Backend;
}

/** Subscribe to a Go event. Returns an unsubscribe function. */
export function onEvent<K extends EventName>(name: K, cb: (payload: EventMap[K]) => void): () => void {
  if (mock) return mock.on(name, cb);
  const off = w.runtime?.EventsOn?.(name, (data: unknown) => cb(data as EventMap[K]));
  return typeof off === 'function' ? off : () => w.runtime?.EventsOff?.(name);
}

export function openExternal(url: string) {
  if (!isMock && w.runtime?.BrowserOpenURL) w.runtime.BrowserOpenURL(url);
  else window.open(url, '_blank', 'noopener');
}
