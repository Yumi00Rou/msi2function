import { useEffect, useState, type ReactNode } from 'react';
import { Code2, FileImage, FileSpreadsheet, FileType, Loader2, Play, Square, X } from 'lucide-react';
import { api, toApiError } from '../../api/api';
import type { Script, ToolCmd } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { RCode } from '../../components/RCode';
import { toolText } from './text';

export type Exports = {
  name: string;
  png?: () => Promise<string>;
  svg?: () => string;
  csv?: () => string;
};

/** Demo presets, only while the demo dataset is the loaded one. */
export function useDemoDefaults() {
  const { s } = useApp();
  return s.tDemo && s.tds && s.tds.path === s.tDemo.path ? s.tDemo : null;
}

/** Empty result area: one centred Load demo button, nothing else. */
export function LoadDemo() {
  const { t } = useApp();
  return (
    <div className="tool-empty">
      <button className="btn p" onClick={() => void store.toolsLoadDemo()}>{t('loadDemo')}</button>
    </div>
  );
}

/** The last request a tool ran (for the R code view). */
export type LastRun = { cmd: ToolCmd; params: unknown } | null;

/** Runs a tool and keeps its error message and last request. */
export function useToolRun() {
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<LastRun>(null);
  async function run<R>(cmd: ToolCmd, params: unknown): Promise<R | null> {
    setError(null);
    try {
      const r = await store.toolsRun<R>(cmd, params);
      setLast({ cmd, params });
      return r;
    } catch (e) {
      setError(toApiError(e).message);
      return null;
    }
  }
  return { run, error, last, setError };
}

function CodeModal({ last, onClose }: { last: NonNullable<LastRun>; onClose: () => void }) {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const [sc, setSc] = useState<Script | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.ToolsCode(last.cmd, last.params).then(setSc).catch((e) => setErr(toApiError(e).message));
  }, [last]);
  return (
    <div className="ov" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={tt.viewCode} className="code-modal">
        <div className="flex items-center gap-2.5" style={{ padding: '10px 12px 10px 18px', borderBottom: '1px solid var(--color-line-2)' }}>
          <b>{tt.viewCode}</b>
          <span style={{ flex: '1 1 auto' }} />
          <button className="ibtn" autoFocus title={s.lang === 'zh' ? '关闭' : 'Close'} aria-label={s.lang === 'zh' ? '关闭' : 'Close'} onClick={onClose}><X /></button>
        </div>
        {sc ? <RCode code={sc.code} name={sc.name} /> : <div className="mut" style={{ padding: 20 }}>{err ?? '…'}</div>}
      </div>
    </div>
  );
}

/** Left: parameters with Run at the bottom. Right: results with export icons. */
export function ToolFrame({
  title, params, canRun, onRun, exports, last, error, children,
}: {
  title: string;
  params: ReactNode;
  canRun: boolean;
  onRun: () => void;
  exports?: Exports | null;
  last: LastRun;
  error: string | null;
  children: ReactNode;
}) {
  const { s } = useApp();
  const tt = toolText(s.lang);
  const busy = s.tBusy;
  const [code, setCode] = useState(false);
  const [log, setLog] = useState<string[] | null>(null);
  const noData = !s.tds;
  const save = async (kind: 'png' | 'svg' | 'csv') => {
    if (!exports) return;
    try {
      if (kind === 'png' && exports.png) await store.saveBinary(`${exports.name}.png`, await exports.png());
      if (kind === 'svg' && exports.svg) await store.saveText(`${exports.name}.svg`, exports.svg());
      if (kind === 'csv' && exports.csv) await store.saveText(`${exports.name}.csv`, exports.csv());
    } catch (e) {
      store.fail(e);
    }
  };
  const icon = (label: string, node: ReactNode, onClick: () => void, disabled: boolean) => (
    <button className="ibtn" title={label} aria-label={label} disabled={disabled} onClick={onClick}>{node}</button>
  );
  return (
    <div className="tool-layout">
      <aside className="tool-params" aria-label={title}>
        <div className="tool-params-body">{params}</div>
        <div className="tool-params-foot">
          {busy ? (
            <button className="btn" onClick={() => void store.toolsCancel()}><Square />{tt.cancel}</button>
          ) : (
            <span title={noData ? tt.needData : undefined} style={{ display: 'block' }}>
              <button className="btn p" disabled={!canRun || noData} onClick={onRun}><Play />{tt.run}</button>
            </span>
          )}
        </div>
      </aside>
      <section className="tool-result">
        <div className="tool-result-h">
          <b className="ell">{title}</b>
          <span style={{ flex: '1 1 auto' }} />
          {icon(tt.exportPNG, <FileImage />, () => void save('png'), !exports?.png || !!busy)}
          {icon(tt.exportSVG, <FileType />, () => void save('svg'), !exports?.svg || !!busy)}
          {icon(tt.exportCSV, <FileSpreadsheet />, () => void save('csv'), !exports?.csv || !!busy)}
          {icon(tt.viewCode, <Code2 />, () => setCode(true), !last)}
        </div>
        <div className="tool-result-b">
          {busy && (
            <div className="tool-busy" role="status">
              <Loader2 className="spin" />
              <span>{busy.stage ? (tt[`stage_${busy.stage}` as keyof typeof tt] ?? busy.stage) : tt.running}</span>
            </div>
          )}
          {error && (
            <div className="tool-err" role="alert">
              <span>{error}</span>
              <button className="tbtn" style={{ fontSize: 13 }} onClick={async () => setLog(log ? null : await api.ToolsLog().catch(() => []))}>{log ? tt.hideLog : tt.showLog}</button>
            </div>
          )}
          {error && log && <pre className="log tool-log">{log.join('\n') || '—'}</pre>}
          {noData && !s.tLoad ? <LoadDemo /> : children}
        </div>
      </section>
      {code && last && <CodeModal last={last} onClose={() => setCode(false)} />}
    </div>
  );
}
