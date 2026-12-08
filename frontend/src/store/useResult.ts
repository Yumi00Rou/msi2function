import { useEffect, useMemo } from 'react';
import { store, type ResultEntry } from './store';
import { useApp } from './useStore';
import type { Cell } from '../api/types';

/** Ensures a result file is requested and returns its cache entry. */
export function useResult(runId: string | undefined, name: string | undefined): ResultEntry | undefined {
  const { s } = useApp();
  useEffect(() => {
    if (runId && name) void store.loadResult(runId, name);
  }, [runId, name]);
  return runId && name ? s.results[`${runId}|${name}`] : undefined;
}

export interface Table {
  columns: string[];
  rows: Cell[][];
  total: number;
  has: (c: string) => boolean;
  /** Column values (raw). */
  col: (c: string) => Cell[];
  /** Column values as numbers (NaN for NA / missing). */
  num: (c: string) => number[];
  str: (c: string) => string[];
}

/** A table result with column helpers; null while loading or when missing. */
export function useTable(runId: string | undefined, name: string | undefined): { t: Table | null; entry?: ResultEntry } {
  const entry = useResult(runId, name);
  const t = useMemo(() => {
    if (entry?.state !== 'ok' || entry.data.kind !== 'table') return null;
    const { columns, rows, total } = entry.data;
    const ix = (c: string) => columns.indexOf(c);
    const col = (c: string) => { const i = ix(c); return i < 0 ? rows.map(() => null) : rows.map((r) => r[i]); };
    return {
      columns, rows, total, has: (c: string) => ix(c) >= 0, col,
      num: (c: string) => col(c).map((v) => (v === null || v === '' || v === 'NA' ? NaN : Number(v))),
      str: (c: string) => col(c).map((v) => (v === null || v === 'NA' ? '' : String(v))),
    } satisfies Table;
  }, [entry]);
  return { t, entry };
}

/** A JSON result; null while loading or when missing. */
export function useJson<J>(runId: string | undefined, name: string | undefined): { j: J | null; entry?: ResultEntry } {
  const entry = useResult(runId, name);
  return { j: entry?.state === 'ok' && entry.data.kind === 'json' ? (entry.data.data as J) : null, entry };
}
