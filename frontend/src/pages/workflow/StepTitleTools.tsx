// Icons at the right of the step detail title: undo / redo of the step's
// parameter edits (spec v4 §4.1) and the run history popover (§4.2).
import { useEffect, useState } from 'react';
import { History, Redo2, Undo2 } from 'lucide-react';
import { api, toApiError } from '../../api/api';
import type { HistoryEntry, Project, StepId } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { EMPTY_STACKS, isMac, useUndoable, type Undoable } from '../../hooks/useUndoable';
import { Status, fmtDate, fmtDuration } from '../../components/ui';
import { flatChanges, paramLabel, paramValue } from './paramDefs';

/** Undo stacks of the open step, kept in the store per project and step. */
export function useStepUndo(p: Project | null, step: StepId, disabled: boolean): Undoable<unknown> {
  const { s } = useApp();
  const key = p ? `${p.id}:${step}` : '';
  const snap = p ? store.stepSnap(p, step) : null;
  return useUndoable<unknown>(snap, (v) => store.restoreSnap(step, v), {
    stacks: s.undo[key] ?? EMPTY_STACKS,
    setStacks: (st) => key && store.setUndo(key, st),
    disabled: disabled || snap == null,
  });
}

export function UndoButtons({ u }: { u: Pick<Undoable<unknown>, 'undo' | 'redo' | 'canUndo' | 'canRedo'> }) {
  const { t } = useApp();
  const mac = isMac();
  const ut = `${t('undo')} (${mac ? '⌘Z' : 'Ctrl+Z'})`, rt = `${t('redo')} (${mac ? '⇧⌘Z' : 'Ctrl+Y'})`;
  return (
    <>
      <button className="ibtn" title={ut} aria-label={ut} disabled={!u.canUndo} onClick={() => void u.undo()}><Undo2 /></button>
      <button className="ibtn" title={rt} aria-label={rt} disabled={!u.canRedo} onClick={() => void u.redo()}><Redo2 /></button>
    </>
  );
}

function HistoryPopover({ p, step, onClose }: { p: Project; step: StepId; onClose: () => void }) {
  const { s, t } = useApp();
  const [rows, setRows] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rec = p.steps[step];
  useEffect(() => {
    let live = true;
    api.StepHistory(p.id, step)
      .then((r) => live && setRows(r ?? []))
      .catch((e) => live && setError(toApiError(e).message));
    return () => { live = false; };
  }, [p.id, step, rec?.lastRun, rec?.status, JSON.stringify(p.params)]); // eslint-disable-line react-hooks/exhaustive-deps
  const running = !!s.job && s.job.projectId === p.id;
  const keep = s.settings.historyKeep || 3;
  const restore = async (runId: string) => {
    setBusy(true);
    const ok = await store.restoreRun(runId);
    setBusy(false);
    setAsk(null);
    if (ok) onClose();
  };
  return (
    <div role="dialog" aria-label={t('histTitle')} className="menu hist-pop">
      <div className="hist-h">
        <b>{t('histTitle')}</b>
        <span className="mut">{t('histKeep', { n: keep })}</span>
      </div>
      {error && <div className="mut hist-empty">{error}</div>}
      {!error && !rows && <div className="mut hist-empty">{t('loading')}</div>}
      {rows && rows.length === 0 && <div className="mut hist-empty">{t('histNone')}</div>}
      {rows?.map((r) => {
        const ch = flatChanges(r.changed ?? []);
        const canRestore = !r.current && (r.status === 'done' || r.status === 'insufficient');
        return (
          <div key={r.runId} className={`hist-row ${r.current ? 'cur' : ''}`}>
            <div className="flex flex-wrap items-center gap-2">
              <b style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtDate(r.started)}</b>
              <Status status={r.status === 'insufficient' ? 'insufficient' : r.status} t={t} />
              <span className="mut">{fmtDuration(r.durationSec == null ? null : Math.round(r.durationSec))}</span>
              <span style={{ flex: '1 1 auto' }} />
              {r.current && <span className="chip">{t('histCurrent')}</span>}
              {canRestore && ask !== r.runId && <button className="btn sm" disabled={running || busy} onClick={() => setAsk(r.runId)}>{t('histRestore')}</button>}
            </div>
            <div className="hist-ch">
              {ch.length === 0 ? (r.current ? null : <span className="mut">{t('histSame')}</span>) : ch.map((c) => (
                <span key={c.key}>{paramLabel(c.key, t)} <span className="mut">{paramValue(c.key, c.then, t)} → {paramValue(c.key, c.now, t)}</span></span>
              ))}
            </div>
            {ask === r.runId && (
              <div className="hist-ask" role="alertdialog">
                <span>{t('histAsk')}</span>
                <span className="flex gap-2">
                  <button className="btn sm p" disabled={busy} onClick={() => void restore(r.runId)}>{t('histRestore')}</button>
                  <button className="btn sm q" onClick={() => setAsk(null)}>{t('cancel')}</button>
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Title-bar tools of a step: undo, redo, run history. */
export function StepTitleTools({ p, step, u }: { p: Project; step: StepId; u: Undoable<unknown> }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [p.id, step]);
  return (
    <span className="step-tools">
      {store.stepSnap(p, step) != null && <UndoButtons u={u} />}
      <span style={{ position: 'relative' }}>
        <button className={`ibtn ${open ? 'on' : ''}`} title={t('histTitle')} aria-label={t('histTitle')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><History /></button>
        {open && (
          <>
            <button aria-label={t('close')} onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, border: 0, background: 'transparent', cursor: 'default', zIndex: 29 }} />
            <HistoryPopover p={p} step={step} onClose={() => setOpen(false)} />
          </>
        )}
      </span>
    </span>
  );
}
