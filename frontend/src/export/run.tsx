// Project and step export (spec §5.1–5.2). The browser draws every chart once
// more off-screen, captures each card as SVG (+ PNG at the chosen dpi) and
// streams them to a Go export session, which writes everything else.
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { api, onEvent } from '../api/api';
import { STEP_IDS, type ExportOptions, type ExportParts, type ExportResult, type Manifest, type Project, type StepId } from '../api/types';
import { store } from '../store/store';
import { StepCharts, CHART_LOADING } from '../pages/workflow/StepCharts';
import { captureCard, pngAt, safeName, setLight, STEP_FOLDERS, type Captured } from './figure';

/** A step has results to export (figures, tables, log). */
export function hasResult(p: Project, step: StepId): boolean {
  const r = p.steps[step];
  return !!r?.lastRun && ['done', 'insufficient', 'stale'].includes(r.status);
}

// ---- remembered settings (per user; localStorage is a convenience only) ----

export interface ExportPrefs {
  parts: Record<keyof ExportParts, boolean>;
  png: number; // 0 = off
  svg: boolean;
  pdf: boolean;
  table: 'csv' | 'xlsx';
  repro: boolean;
  report: boolean;
  dest: string; // "" = default
  zip: boolean;
}

const PREFS_KEY = 'm2f.export.v1';
export const DEFAULT_PREFS: ExportPrefs = {
  parts: { figures: true, tables: true, code: true, params: true, logs: true },
  png: 300, svg: false, pdf: true, table: 'csv', repro: true, report: true, dest: '', zip: false,
};

export function loadPrefs(): ExportPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const v = JSON.parse(raw) as Partial<ExportPrefs>;
    return { ...DEFAULT_PREFS, ...v, parts: { ...DEFAULT_PREFS.parts, ...(v.parts ?? {}) } };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(p: ExportPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* private mode or blocked storage: the card still works */
  }
}

// ---- off-screen chart rendering ----

export interface Card {
  name: string;
  title: string;
  cap: Captured;
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Renders a step's charts off-screen (light theme, 1100 px wide) and captures every card. */
export async function harvestStep(p: Project, step: StepId, cancelled: () => boolean): Promise<Card[]> {
  const runId = p.steps[step]?.lastRun;
  if (!runId) return [];
  let evidence: string[] = [];
  try {
    const m = await api.GetResult(runId, 'manifest.json');
    if (m.kind === 'json') evidence = ((m.data as Manifest).files ?? []).filter((f) => f.name.startsWith('evidence/')).map((f) => f.name);
  } catch {
    /* charts still render without the evidence list */
  }
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-30000px;top:0;width:1100px;pointer-events:none;background:#fff;color:#25262b';
  setLight(host);
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<StepCharts step={step} runId={runId} p={p} evidenceNames={evidence} />));
    // Ready when cards exist, nothing says "loading" and the count is stable.
    let last = -1, stable = 0;
    for (let i = 0; i < 160 && !cancelled(); i++) {
      await tick(i < 4 ? 60 : 150);
      const txt = host.textContent ?? '';
      const n = host.querySelectorAll('.vc').length;
      const loading = CHART_LOADING.some((s) => txt.includes(s));
      stable = !loading && n === last ? stable + 1 : 0;
      last = n;
      if (stable >= 2 && (n > 0 || i > 20)) break;
    }
    await tick(80); // canvases paint in effects
    const out: Card[] = [];
    host.querySelectorAll<HTMLElement>('.vc').forEach((el, i) => {
      out.push({ name: el.dataset.exportName || `figure_${i + 1}`, title: el.dataset.exportTitle || '', cap: captureCard(el) });
    });
    return out;
  } finally {
    root.unmount();
    host.remove();
  }
}

// ---- the export itself ----

export interface Progress {
  fraction: number;
  label: string;
}

/** Runs an export; throws on error, returns null when cancelled. */
export async function runExport(p: Project, opts: ExportOptions, onProgress: (pr: Progress) => void, cancelled: () => boolean): Promise<ExportResult | null> {
  const t = store.t;
  const ses = await api.ExportBegin(p.id, opts);
  const off = onEvent('export:progress', (e) => {
    if (e.id !== ses.id) return;
    const key = e.stage === 'repro' ? 'exStage_repro' : e.stage === 'report' ? 'exStage_report' : e.stage === 'close' || e.stage === 'done' ? 'exStage_close' : 'exWriting';
    onProgress({ fraction: 0.7 + 0.3 * e.fraction, label: t(key) });
  });
  try {
    const steps = STEP_IDS.filter((id) => opts.steps[id] && (opts.steps[id]!.figures || opts.report) && hasResult(p, id));
    for (let i = 0; i < steps.length; i++) {
      if (cancelled()) break;
      const step = steps[i];
      onProgress({ fraction: (0.7 * i) / steps.length, label: t('exRendering', { s: step.slice(1).padStart(2, '0'), i: i + 1, n: steps.length }) });
      const cards = await harvestStep(p, step, cancelled);
      const wantPng = opts.png > 0 && !!opts.steps[step]?.figures;
      for (let k = 0; k < cards.length && !cancelled(); k++) {
        const c = cards[k];
        const png = wantPng ? await pngAt(c.cap, opts.png) : '';
        await api.ExportFigure(ses.id, { step, name: c.name, title: c.title, svg: c.cap.svg, png });
        onProgress({ fraction: (0.7 * (i + (k + 1) / cards.length)) / steps.length, label: t('exRendering', { s: step.slice(1).padStart(2, '0'), i: i + 1, n: steps.length }) });
        await tick(0); // keep the window responsive between figures
      }
    }
    if (cancelled()) {
      await api.ExportCancel(ses.id);
      return null;
    }
    onProgress({ fraction: 0.7, label: t('exWriting') });
    // Cancel also works while Go writes (it cancels the session's context).
    const watch = window.setInterval(() => { if (cancelled()) void api.ExportCancel(ses.id).catch(() => undefined); }, 300);
    try {
      return await api.ExportFinish(ses.id);
    } catch (e) {
      if (cancelled()) return null;
      throw e;
    } finally {
      clearInterval(watch);
    }
  } catch (e) {
    await api.ExportCancel(ses.id).catch(() => undefined);
    throw e;
  } finally {
    off();
  }
}

/** Toast with "Open folder" after a finished export. */
export function doneToast(res: ExportResult) {
  const t = store.t;
  store.toast(t('exDone', { n: res.files, p: res.path }), { action: { label: t('exOpen'), run: () => void api.ShowPath(res.path).catch((e) => store.fail(e)) } });
}

/** Step-panel export: one zip with the step's results, params.yaml, R code and log. */
export async function exportStep(p: Project, step: StepId): Promise<void> {
  const prefs = loadPrefs();
  const zip = await api.ExportChooseZip(`${safeName(p.name)}_step${step.slice(1).padStart(2, '0')}_${STEP_FOLDERS[step].slice(3)}.zip`);
  if (!zip) return;
  const has = hasResult(p, step);
  const noFmt = !prefs.png && !prefs.svg && !prefs.pdf;
  const opts: ExportOptions = {
    steps: { [step]: { figures: has, tables: has, code: true, params: true, logs: has } },
    png: noFmt ? 300 : prefs.png, svg: prefs.svg, pdf: prefs.pdf, table: prefs.table,
    repro: false, report: false, dest: zip, zip: true, flat: true,
  };
  const res = await runExport(p, opts, () => undefined, () => false);
  if (res) doneToast(res);
}
