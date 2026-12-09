import { Fragment, useState, type ReactNode } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { store } from '../store/store';
import { useApp } from '../store/useStore';

const KEYWORDS = new Set(['library', 'require', 'function', 'if', 'else', 'for', 'in', 'while', 'return', 'TRUE', 'FALSE', 'NULL', 'NA', 'Inf']);

/** Tokenises one line of R into spans (comment, string, number, keyword, call, operator). */
function highlight(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\b\d+(?:\.\d+)?L?\b)|([A-Za-z_.][A-Za-z0-9_.]*(?:::[A-Za-z_.][A-Za-z0-9_.]*)?)(\s*\()?|(<-|%in%|==|!=|\$)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index));
    if (m[1]) out.push(<span key={k++} className="rc-c">{m[1]}</span>);
    else if (m[2]) out.push(<span key={k++} className="rc-s">{m[2]}</span>);
    else if (m[3]) out.push(<span key={k++} className="rc-n">{m[3]}</span>);
    else if (m[4]) {
      const cls = KEYWORDS.has(m[4]) ? 'rc-k' : m[5] ? 'rc-f' : '';
      out.push(cls ? <span key={k++} className={cls}>{m[4]}</span> : m[4]);
      if (m[5]) out.push(m[5]);
    } else if (m[6]) out.push(<span key={k++} className="rc-o">{m[6]}</span>);
    last = re.lastIndex;
    if (m[0] === '') re.lastIndex++;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

/** Read-only R script with line numbers and icon-only copy / download. */
export function RCode({ code, name, note }: { code: string; name: string; note?: string }) {
  const { t } = useApp();
  const [copied, setCopied] = useState(false);
  const lines = code.replace(/\n$/, '').split('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      store.copy(code);
    }
  };
  return (
    <div className="rcode">
      <div className="rcode-bar">
        <span className="ell" style={{ fontFamily: 'var(--font-mono, Consolas, monospace)' }}>{name}</span>
        {note && <span className="mut ell">{note}</span>}
        <span style={{ flex: '1 1 auto' }} />
        <button className="ibtn" title={t('copy')} aria-label={`${t('copy')} · ${name}`} onClick={() => void copy()}>{copied ? <Check /> : <Copy />}</button>
        <button className="ibtn" title={t('download')} aria-label={`${t('download')} · ${name}`} onClick={() => void store.saveText(name, code)}><Download /></button>
      </div>
      <pre className="rcode-body">
        <code>
          {lines.map((l, i) => (
            <Fragment key={i}>
              <span className="ln" aria-hidden="true">{i + 1}</span>
              <span className="lc">{highlight(l)}{'\n'}</span>
            </Fragment>
          ))}
        </code>
      </pre>
    </div>
  );
}
