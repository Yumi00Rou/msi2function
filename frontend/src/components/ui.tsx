import type { CSSProperties, ReactNode } from 'react';
import type { StepStatus } from '../api/types';
import type { T } from '../i18n';

export function Status({ status, label, t, className = '', style }: { status: StepStatus | string; label?: string; t?: T; className?: string; style?: CSSProperties }) {
  const text = label ?? (t ? t(`st_${status}` as Parameters<T>[0]) : status);
  return (
    <span className={`st ${status} ${className}`} style={style}>
      <i />
      {text}
    </span>
  );
}

/** Progress bar; pct < 0 means "unknown" (Go sends fraction -1) and shows a moving bar. */
export function Bar({ pct, width, cached }: { pct: number; width?: number | string; cached?: boolean }) {
  const ind = pct < 0;
  return (
    <span className={`bar ${cached ? 'cached' : ''} ${ind ? 'ind' : ''}`} style={{ width, display: 'block' }} role="progressbar" aria-valuenow={ind ? undefined : Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </span>
  );
}

/** "42%" for a known fraction, "…" while it is unknown (< 0). */
export const pctText = (fraction: number) => (fraction < 0 ? '…' : `${Math.round(fraction * 100)}%`);

/** Page heading in the TidyMass layout: eyebrow (red dot), large title, muted subtitle, actions on the right. */
export function PageHead({ title, sub, eyebrow, children }: { title: ReactNode; sub?: ReactNode; eyebrow?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-4" style={{ marginBottom: 14 }}>
      <div className="min-w-0" style={{ flex: '1 1 360px' }}>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className="h1">{title}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Kv({ k, children }: { k: ReactNode; children: ReactNode }) {
  return (
    <div className="kv">
      <span>{k}</span>
      <span className="min-w-0" style={{ wordBreak: 'break-word' }}>{children}</span>
    </div>
  );
}

export function Seg<V extends string>({ value, options, onChange, label, disabled }: { value: V; options: { v: V; label: string; disabled?: boolean; title?: string }[]; onChange: (v: V) => void; label?: string; disabled?: boolean }) {
  return (
    <div className="seg" role="group" aria-label={label} style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
      {options.map((o) => (
        <button type="button" key={o.v} className={o.v === value ? 'on' : ''} aria-pressed={o.v === value} disabled={disabled || o.disabled} title={o.title} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const fmtBytes = (b?: number | null) => {
  if (b == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let x = b;
  while (x >= 1024 && i < u.length - 1) {
    x /= 1024;
    i++;
  }
  return `${x >= 10 || i === 0 ? Math.round(x) : x.toFixed(1)} ${u[i]}`;
};

export const fmtDuration = (sec?: number | null) => {
  if (sec == null) return '—';
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60);
  return `${m} min ${sec % 60} s`;
};

export const fmtDate = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export const stepNo = (id: string) => `0${id.slice(1)}`;
