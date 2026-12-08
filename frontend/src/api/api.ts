// The only place that talks to Go. When the Wails bridge (window.go.main.App) is present and
// the URL has no ?mock=1, calls go to Go and events come from window.runtime.EventsOn.
// Otherwise an in-browser mock backend serves the same interface and events.

import type { ApiError, Backend, EventMap, EventName } from './types';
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
export function toApiError(e: unknown): ApiError {
  if (e && typeof e === 'object' && 'message' in e) {
    const o = e as { message: unknown; detail?: unknown };
    return { message: String(o.message), detail: o.detail == null ? '' : String(o.detail) };
  }
  if (typeof e === 'string') {
    try {
      const parsed = JSON.parse(e) as Partial<ApiError>;
      if (parsed && typeof parsed.message === 'string') return { message: parsed.message, detail: parsed.detail ?? '' };
    } catch {
      /* plain string from Go */
    }
    return { message: e, detail: e };
  }
  return { message: 'Something went wrong.', detail: String(e) };
}

const METHODS = [
  'ListProjects', 'GetProject', 'CreateProject', 'CreateDemoProject', 'RenameProject', 'DeleteProject', 'AddData', 'ImportLabels',
  'SaveParams', 'RunSteps', 'StopRun', 'ListTools', 'InstallTool', 'UninstallTool', 'CancelToolJob', 'LaunchShiny',
  'StopShiny', 'ListRuns', 'GetRunLog', 'GetResult', 'GetSettings', 'SaveSettings', 'Env',
] as const satisfies readonly (keyof Backend)[];

function wailsBackend(app: WailsApp): Backend {
  const out = {} as Record<string, unknown>;
  for (const m of METHODS) {
    out[m] = async (...args: unknown[]) => {
      const fn = app[m];
      if (!fn) throw { message: 'This version of the app is missing a function the interface needs.', detail: `window.go.main.App.${m} is undefined` };
      try {
        return await fn(...args);
      } catch (e) {
        throw toApiError(e);
      }
    };
  }
  return out as unknown as Backend;
}

const mock = isMock ? createMockBackend({ speed: Number(query.get('speed')) || 1 }) : null;

export const api: Backend = mock ?? wailsBackend(w.go!.main!.App!);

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
