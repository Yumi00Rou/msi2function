import { useEffect, useState, type ReactNode } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { Components } from './Components';
import { api } from '../api/api';
import type { DiskUsage, Project } from '../api/types';
import type { T } from '../i18n';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Kv, Seg, fmtBytes } from './ui';

function Shell({ title, width = 480, bare, children }: { title: string; width?: number; bare?: boolean; children: ReactNode }) {
  const { t } = useApp();
  return (
    <div className="ov" onKeyDown={(e) => e.key === 'Escape' && store.set({ dialog: null })}>
      <div role="dialog" aria-modal="true" aria-label={title} style={{ width, maxWidth: '100%', background: 'var(--color-bg)', borderRadius: 12, border: '1px solid var(--color-line)', boxShadow: '0 16px 48px rgba(0,0,0,.14)', overflow: 'hidden' }}>
        {!bare && (
          <div className="flex items-center gap-2.5" style={{ padding: '12px 12px 12px 18px', borderBottom: '1px solid var(--color-line-2)' }}>
            <b style={{ fontSize: 15 }}>{title}</b>
            <span style={{ flex: '1 1 auto' }} />
            <button className="ibtn" title={t('close')} aria-label={t('close')} onClick={() => store.set({ dialog: null })}><X /></button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

function Foot({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2" style={{ padding: '14px 18px', borderTop: '1px solid var(--color-line-2)' }}>
      <span style={{ flex: '1 1 auto' }} />
      {children}
    </div>
  );
}

const LAST_LOC = 'm2f.lastLocation';
const norm = (p: string) => p.trim().replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
const samePath = (a: string, b: string) => norm(a) === norm(b);
const parentOf = (dir: string) => dir.replace(/[\\/]+[^\\/]*[\\/]*$/, '');

/** A one-line reason the name cannot be used, or null. */
function nameProblem(name: string, location: string, projects: Project[], selfId: string | undefined, t: T): string | null {
  const n = name.trim();
  if (!n) return null;
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(n) || /[. ]$/.test(n)) return t('nameBadChars');
  const dup = projects.some((p) => p.id !== selfId && p.name.trim().toLowerCase() === n.toLowerCase() && !!p.dir && samePath(parentOf(p.dir), location));
  return dup ? t('nameExists') : null;
}

function NameDialog({ mode, id }: { mode: 'new' | 'rename'; id?: string }) {
  const { s, t } = useApp();
  const target = s.projects.find((p) => p.id === id);
  const root = s.settings.dataRoot || s.env?.dataRoot || '';
  const sep = root.includes('\\') ? '\\' : '/';
  const [name, setName] = useState(target?.name ?? '');
  const defLoc = root ? `${root}${sep}projects` : '';
  const [busy, setBusy] = useState(false);
  const [loc, setLoc] = useState(() => {
    try {
      return localStorage.getItem(LAST_LOC) || defLoc;
    } catch {
      return defLoc;
    }
  });
  const nameErr = nameProblem(name, mode === 'new' ? loc : parentOf(target?.dir ?? ''), s.projects, id, t);
  const ok = name.trim().length > 0 && !nameErr && (mode === 'rename' || loc.trim().length > 0);
  const submit = () => {
    if (!ok) return;
    if (mode === 'new') {
      try {
        localStorage.setItem(LAST_LOC, loc.trim());
      } catch {
        /* per-viewer convenience only */
      }
      setBusy(true);
      void store.createProject(name.trim(), samePath(loc, defLoc) ? '' : loc.trim()).finally(() => setBusy(false));
    } else if (id) void store.renameProject(id, name.trim());
  };
  const browse = async () => {
    const dir = await store.chooseFolder(t('cLocation'));
    if (dir) setLoc(dir);
  };
  return (
    <Shell title={mode === 'new' ? t('newProject') : t('renameProject')}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="flex flex-col gap-1" style={{ padding: '8px 0' }}>
        <label className="fl"><span>{t('cName')}</span>
          <input className={`fld ${nameErr ? 'bad' : ''}`} autoFocus value={name} aria-invalid={!!nameErr} onChange={(e) => setName(e.target.value)} />
          {nameErr && <span role="alert" style={{ fontSize: 12.5, color: 'var(--color-err)' }}>{nameErr}</span>}
        </label>
        {mode === 'new' && (
          <label className="fl"><span>{t('cLocation')}</span>
            <span className="flex gap-1.5">
              <input className="fld" value={loc} spellCheck={false} onChange={(e) => setLoc(e.target.value)} />
              <button type="button" className="btn" style={{ width: 38, padding: 0, justifyContent: 'center' }} title={t('browse')} aria-label={t('browse')} onClick={() => void browse()}><FolderOpen /></button>
            </span>
          </label>
        )}
        <button type="submit" hidden />
      </form>
      <Foot>
        <button className="btn" onClick={() => store.set({ dialog: null })}>{t('cancel')}</button>
        <button className="btn p" disabled={!ok || busy} onClick={submit}>{mode === 'new' ? t('create') : t('rename')}</button>
      </Foot>
    </Shell>
  );
}

/** Every delete: one line, Cancel and a red Delete. */
function Confirm({ text, action, run }: { text: string; action: string; run: () => void }) {
  const { t } = useApp();
  return (
    <Shell title={action} width={420} bare>
      <div style={{ padding: '22px 22px 6px', fontSize: 15 }}>{text}</div>
      <Foot>
        <button className="btn" autoFocus onClick={() => store.set({ dialog: null })}>{t('cancel')}</button>
        <button className="btn danger" onClick={run}>{action}</button>
      </Foot>
    </Shell>
  );
}

function PrefsDialog() {
  const { s, t } = useApp();
  const [tab, setTab] = useState<'general' | 'components' | 'data'>(s.dialog?.kind === 'prefs' && s.dialog.tab ? s.dialog.tab : 'general');
  const [tok, setTok] = useState('');
  const [tokBusy, setTokBusy] = useState(false);
  const hf = s.hfToken;
  const saveTok = async (v: string) => {
    setTokBusy(true);
    const user = await store.saveHFToken(v);
    setTokBusy(false);
    if (user !== null) setTok('');
  };
  const st = s.settings;
  const save = (patch: Partial<typeof st>) => void store.saveSettings({ ...st, ...patch });
  const [usage, setUsage] = useState<DiskUsage | null>(null);
  const [refSrc, setRefSrc] = useState(st.referenceSource ?? '');
  useEffect(() => setRefSrc(st.referenceSource ?? ''), [st.referenceSource]);
  useEffect(() => {
    if (tab !== 'data') return;
    let live = true;
    api.DiskUsage().then((u) => live && setUsage(u)).catch(() => live && setUsage(null));
    return () => { live = false; };
  }, [tab]);
  return (
    <Shell title={t('prefs')} width={660}>
      <div className="flex flex-wrap" style={{ minHeight: 300 }}>
        <div role="tablist" aria-orientation="vertical" className="flex flex-col gap-0.5" style={{ flex: '0 0 190px', padding: '12px 10px', borderRight: '1px solid var(--color-line-2)' }}>
          {(['general', 'components', 'data'] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} className={`nav ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{t(k)}</button>
          ))}
        </div>
        <div className="flex min-w-0 flex-col gap-1" style={{ flex: '1 1 280px', padding: '10px 0' }}>
          {tab === 'general' && (
            <>
              <div className="fl"><span>{t('lang')}</span>
                <Seg value={s.lang} options={[{ v: 'en', label: 'English' }, { v: 'zh', label: '中文' }]} onChange={(v) => void store.setLang(v)} />
                <span className="mut" style={{ fontSize: 12 }}>{t('langHint')}</span>
              </div>
              <div className="fl"><span>{t('theme')}</span>
                <Seg value={st.theme ?? 'system'} options={[{ v: 'system', label: t('themeSystem') }, { v: 'light', label: t('themeLight') }, { v: 'dark', label: t('themeDark') }]} onChange={(v) => void store.setTheme(v)} label={t('theme')} />
                <span className="mut" style={{ fontSize: 12 }}>{t('themeHint')}</span>
              </div>
              <label className="fl" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                <input type="checkbox" checked={st.advanced} onChange={(e) => save({ advanced: e.target.checked })} style={{ marginTop: 3 }} />
                <span className="flex flex-col gap-0.5"><span style={{ color: 'var(--color-ink)' }}>{t('adv')}</span><span className="mut" style={{ fontSize: 12 }}>{t('advHint')}</span></span>
              </label>
              <label className="fl" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <input type="checkbox" checked={st.notify} onChange={(e) => save({ notify: e.target.checked })} /><span style={{ color: 'var(--color-ink)' }}>{t('notify')}</span>
              </label>
              <label className="fl" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <input type="checkbox" checked={st.restoreLast} onChange={(e) => save({ restoreLast: e.target.checked })} /><span style={{ color: 'var(--color-ink)' }}>{t('restore')}</span>
              </label>
            </>
          )}
          {tab === 'components' && <Components />}
          {tab === 'data' && (
            <>
              <div className="fl"><span>{t('root')}</span>
                <span className="flex gap-1.5"><input className="fld" value={st.dataRoot} readOnly /><button className="btn" disabled>{t('browse')}</button></span>
                <span className="mut" style={{ fontSize: 12 }}>{t('rootHint')}</span>
              </div>
              <label className="fl" style={{ maxWidth: 260 }}><span>{t('defWorkers')}</span>
                <input className="fld" type="number" min={1} max={64} value={st.workers} onChange={(e) => save({ workers: Math.max(1, Number(e.target.value) || 1) })} />
              </label>
              <label className="fl" style={{ maxWidth: 420 }}><span>{t('historyKeep')}</span>
                <input className="fld" type="number" min={1} max={20} step={1} style={{ maxWidth: 120 }} value={st.historyKeep || 3}
                  onChange={(e) => save({ historyKeep: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 3)) })} />
                <span className="mut" style={{ fontSize: 12 }}>{t('historyKeepHint')}</span>
              </label>
              <div className="fl"><span>{t('refSource')}</span>
                <span className="flex gap-1.5">
                  <input className="fld" value={refSrc} placeholder={t('notSet')} onChange={(e) => setRefSrc(e.target.value)} onBlur={() => refSrc.trim() !== (st.referenceSource ?? '') && save({ referenceSource: refSrc.trim() })} />
                  <button className="btn" onClick={() => void store.chooseReferencePack()}>{t('chooseFile')}</button>
                </span>
                <span className="mut" style={{ fontSize: 12 }}>{t('refSourceHint')}</span>
              </div>
              <div className="fl"><span>{t('hfToken')}</span>
                <span className="mut" style={{ fontSize: 12.5 }}>{hf?.set ? `${t(`hfFrom_${hf.source || 'app'}` as 'hfFrom_app')} · ${hf.hint}${hf.user ? ` · ${hf.user}` : ''}` : t('hfNone')}</span>
                <span className="flex gap-1.5">
                  <input className="fld" type="password" autoComplete="off" spellCheck={false} value={tok} placeholder="hf_…" onChange={(e) => setTok(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && tok.trim() && void saveTok(tok)} />
                  <button className="btn" disabled={!tok.trim() || tokBusy} onClick={() => void saveTok(tok)}>{tokBusy ? t('checking') : t('save')}</button>
                  {hf?.set && hf.source === 'app' && <button className="btn q" disabled={tokBusy} onClick={() => void saveTok('')}>{t('remove')}</button>}
                </span>
                <span className="mut" style={{ fontSize: 12 }}>{t('hfTokenHint')}</span>
              </div>
              <Kv k={t('toolsAndEnvs')}>{usage ? fmtBytes(usage.tools) : t('computing')}</Kv>
              <Kv k={t('projects')}>{usage ? fmtBytes(usage.projects) : t('computing')}</Kv>
            </>
          )}
        </div>
      </div>
      <Foot>
        <button className="btn p" onClick={() => store.set({ dialog: null })}>{t('done')}</button>
      </Foot>
    </Shell>
  );
}

export function Dialogs() {
  const { s, t } = useApp();
  const d = s.dialog;
  if (!d) return null;
  switch (d.kind) {
    case 'new':
      return <NameDialog mode="new" />;
    case 'rename':
      return <NameDialog mode="rename" id={d.id} key={d.id} />;
    case 'delete': {
      const p = s.projects.find((x) => x.id === d.id);
      return p ? <Confirm text={t('deleteQ', { n: p.name })} action={t('del')} run={() => void store.deleteProject(p.id)} /> : null;
    }
    case 'uninstall':
      return <Confirm text={t('uninstallQ', { n: t(`tool_${d.toolId}` as const) })} action={t('uninstall')} run={() => void store.uninstallTool(d.toolId)} />;
    case 'prefs':
      return <PrefsDialog />;
  }
}

export function ToastView() {
  const { s, t } = useApp();
  const toast = s.toast;
  if (!toast) return null;
  return (
    <div role="status" className="flex items-center gap-3" style={{ position: 'fixed', right: 20, bottom: 20, zIndex: 60, maxWidth: 460, padding: '10px 10px 10px 16px', background: toast.error ? 'var(--color-err-2)' : 'var(--color-ink)', color: 'var(--color-bg)', borderRadius: 10, fontSize: 13, boxShadow: '0 8px 24px rgba(0,0,0,.18)' }}>
      <span>{toast.text}</span>
      {toast.action && (
        <button className="btn" style={{ height: 28, background: 'transparent', color: 'var(--color-bg)', borderColor: 'var(--color-faint)' }} onClick={() => { toast.action!.run(); store.set({ toast: null }); }}>{toast.action.label}</button>
      )}
      <button className="btn q" style={{ height: 28, color: 'var(--color-bd)' }} onClick={() => store.set({ toast: null })}>{t('dismiss')}</button>
    </div>
  );
}
