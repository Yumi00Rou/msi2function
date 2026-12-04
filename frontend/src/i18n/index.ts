import en, { type Dict } from './en';
import zh from './zh';

export type Lang = 'en' | 'zh';
export type TKey = keyof Dict;
export const DICTS: Record<Lang, Dict> = { en, zh };

/** Fill {name} placeholders. */
export function fmt(s: string, vars?: Record<string, string | number>): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] != null ? String(vars[k]) : m));
}

export function translator(lang: Lang) {
  const d = DICTS[lang];
  return (key: TKey, vars?: Record<string, string | number>) => fmt(d[key] ?? key, vars);
}
export type T = ReturnType<typeof translator>;
