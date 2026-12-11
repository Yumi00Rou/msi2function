// Undo / redo for one editable value (spec v4 §4.1).
//
//   const u = useUndoable(value, onCommit, opts?)
//   u.commit(next)   records `value` and applies `next` through onCommit
//   u.undo() / u.redo(), u.canUndo / u.canRedo
//   <div tabIndex={-1} onKeyDown={u.onKeyDown}>  Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y (⌘Z, ⌘⇧Z on a Mac)
//
// onCommit applies a value (save it, send it to Go, ...). Returning false (or
// throwing) means it was not applied: undo / redo then leave the stacks as they were.
// By default the stacks live in component state; pass `stacks` + `setStacks` to keep
// them elsewhere (the workflow keeps one pair per project and step in the store, so
// they survive switching steps). Values are compared with JSON, so keep them plain data.

import { useCallback, useRef, useState, type KeyboardEvent } from 'react';

export interface UndoStacks<T> {
  past: T[];
  future: T[];
}

export const EMPTY_STACKS: UndoStacks<never> = { past: [], future: [] };

export interface UndoOptions<T> {
  stacks?: UndoStacks<T>;
  setStacks?: (s: UndoStacks<T>) => void;
  /** Most steps kept (default 50). */
  limit?: number;
  /** Nothing can be undone or redone (e.g. while a step runs). */
  disabled?: boolean;
}

export interface Undoable<T> {
  commit: (next: T) => Promise<boolean>;
  /** Records `prev` as one undo step for a change already applied elsewhere (e.g. typing then blur). */
  record: (prev: T) => void;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
  canUndo: boolean;
  canRedo: boolean;
  clear: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Text fields keep their own undo; the panel's shortcut stays out of their way. */
export function hasOwnUndo(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(el.type);
  return false;
}

/** 'undo' | 'redo' | null for a key event (platform modifiers). */
export function undoKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }, mac = isMac()): 'undo' | 'redo' | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y' && !mac && !e.shiftKey) return 'redo';
  return null;
}

export function useUndoable<T>(value: T, onCommit: (v: T) => unknown, opts: UndoOptions<T> = {}): Undoable<T> {
  const [local, setLocal] = useState<UndoStacks<T>>({ past: [], future: [] });
  const external = !!opts.setStacks;
  const stacks = external ? (opts.stacks ?? (EMPTY_STACKS as UndoStacks<T>)) : local;
  const limit = opts.limit ?? 50;
  // Refs so the callbacks always see the latest value and stacks (async onCommit).
  const ref = useRef({ value, stacks, onCommit, setStacks: external ? opts.setStacks! : setLocal });
  ref.current = { value, stacks, onCommit, setStacks: external ? opts.setStacks! : setLocal };
  const busy = useRef(false);

  const apply = useCallback(async (v: T): Promise<boolean> => {
    try {
      return (await ref.current.onCommit(v)) !== false;
    } catch {
      return false;
    }
  }, []);

  const commit = useCallback(async (next: T) => {
    const { value: cur, stacks: st, setStacks } = ref.current;
    if (same(cur, next)) return true;
    if (!(await apply(next))) return false;
    setStacks({ past: [...st.past, cur].slice(-limit), future: [] });
    return true;
  }, [apply, limit]);

  const record = useCallback((prev: T) => {
    const { value: cur, stacks: st, setStacks } = ref.current;
    if (same(cur, prev)) return;
    setStacks({ past: [...st.past, prev].slice(-limit), future: [] });
  }, [limit]);

  const move = useCallback(async (dir: 'undo' | 'redo') => {
    if (busy.current) return false;
    const { value: cur, stacks: st, setStacks } = ref.current;
    const from = dir === 'undo' ? st.past : st.future;
    if (!from.length) return false;
    const target = from[from.length - 1];
    const rest = from.slice(0, -1);
    const next: UndoStacks<T> = dir === 'undo' ? { past: rest, future: [...st.future, cur] } : { past: [...st.past, cur], future: rest };
    busy.current = true;
    setStacks(next);
    const ok = await apply(target);
    busy.current = false;
    if (!ok) setStacks(st);
    return ok;
  }, [apply]);

  const undo = useCallback(() => move('undo'), [move]);
  const redo = useCallback(() => move('redo'), [move]);
  const clear = useCallback(() => ref.current.setStacks({ past: [], future: [] }), []);

  const disabled = !!opts.disabled;
  const onKeyDown = useCallback((e: KeyboardEvent) => {
    const k = undoKey(e);
    if (!k || hasOwnUndo(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) void move(k);
  }, [move, disabled]);

  return { commit, record, undo, redo, canUndo: !disabled && stacks.past.length > 0, canRedo: !disabled && stacks.future.length > 0, clear, onKeyDown };
}
