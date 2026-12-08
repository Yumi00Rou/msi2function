import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api/api';
import type { DiskUsage } from '../api/types';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Kv, Seg, fmtBytes } from './ui';

function Shell({ title, width = 480, children }: { title: string; width?: number; children: ReactNode }) {
  const { t } = useApp();
  return (
    <div className="ov" onKeyDown={(e) => e.key === 'Escape' && store.set({ dialog: null })}>
      <div role="dialog" aria-modal="true" aria-label={title} style={{ width, maxWidth: '100%', background: 'var(--color-bg)', borderRadius: 12, border: '1px solid var(--color-line)', boxShadow: '0 16px 48px rgba(0,0,0,.14)', overflow: 'hidden' }}>
        <div className="flex items-center gap-2.5" style={{ padding: '14px 18px', borderBottom: '1px solid var(--color-line-2)' }}>
          <b style={{ fontSize: 15 }}>{title}</b>
          <span style={{ flex: '1 1 auto' }} />
          <button className="btn q" onClick={() => store.set({ dialog: null })}>{t('close')}</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Foot({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div className="flex items-center gap-2" style={{ padding: '14px 18px', borderTop: '1px solid var(--color-line-2)' }}>
      <span className="mut" style={{ fontSize: 12 }}>{hint}</span>
      <span style={{ flex: '1 1 auto' }} />
      {children}
    </div>
  );
}

function NameDialog({ mode, id }: { mode: 'new' | 'rename'; id?: string }) {
  const { s, t } = useApp();
  const target = s.projects.find((p) => p.id === id);
  const [name, setName] = useState(target?.name ?? '');
  const [desc, setDesc] = useState('');
  const ok = name.trim().length > 0;
  const submit = () => {
    if (!ok) return;
    if (mode === 'new') void store.createProject(name.trim(), desc.trim());
    else if (id) void store.renameProject(id, name.trim());
  };
  const root = s.settings.dataRoot || s.env?.dataRoot || '[data root]';
  return (
    <Shell title={mode === 'new' ? t('newProject') : t('renameProject')}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="flex flex-col gap-1" style={{ padding: '8px 0' }}>
        <label className="fl"><span>{t('cName')}</span><input className="fld" autoFocus placeholder="Project_name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        {mode === 'new' && (
          <>
            <label className="fl"><span>{t('cDescOpt')}</span><input className="fld" value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
            <div className="fl"><span>{t('location')}</span><span className="mut" style={{ wordBreak: 'break-all' }}>{`${root}${root.includes('\\') ? '\\' : '/'}projects${root.includes('\\') ? '\\' : '/'}${t('autoId')}`}</span><span className="mut" style={{ fontSize: 12 }}>{t('locationHint')}</span></div>
          </>
        )}
      </form>
      <Foot hint={mode === 'new' ? t('createHint') : ''}>
        <button className="btn" onClick={() => store.set({ dialog: null })}>{t('cancel')}</button>
        <button className="btn p" disabled={!ok} onClick={submit}>{mode === 'new' ? t('create') : t('rename')}</button>
      </Foot>
    </Shell>
  );
}

function FolderDialog() {
  const { t } = useApp();
  const [folder, setFolder] = useState('');
  return (
    <Shell title={t('openFolder')}>
      <div className="flex flex-col gap-1" style={{ padding: '12px 0 8px' }}>
        <p className="mut" style={{ margin: 0, padding: '0 18px' }}>{t('openFolderLong')}</p>
        <div className="fl"><span>{t('folder')}</span>
          <span className="flex gap-1.5"><input className="fld" placeholder={t('folderPh')} value={folder} onChange={(e) => setFolder(e.target.value)} /><button className="btn" onClick={() => setFolder('[folder]\\Imported_project')}>{t('browse')}</button></span>
        </div>
      </div>
      <Foot>
        <button className="btn" onClick={() => store.set({ dialog: null })}>{t('cancel')}</button>
        <button className="btn p" disabled={!folder.trim()} onClick={() => { const parts = folder.replace(/[\\/]+$/, '').split(/[\\/]/); void store.createProject(parts[parts.length - 1] || 'Imported_project', ''); }}>{t('open')}</button>
      </Foot>
    </Shell>
  );
}

function DeleteDialog({ id }: { id: string }) {
  const { s, t } = useApp();
  const p = s.projects.find((x) => x.id === id);
  const [confirm, setConfirm] = useState('');
  if (!p) return null;
  return (
    <Shell title={t('deleteProject')}>
      <div className="flex flex-col gap-2.5" style={{ padding: '16px 18px' }}>
        <b style={{ fontSize: 15 }}>{t('deleteQ', { n: p.name })}</b>
        {[t('delA'), t('delB'), t('delC')].map((l) => <span key={l} style={{ color: 'var(--color-ink-3)' }}>· {l}</span>)}
        <label className="flex flex-col gap-1.5" style={{ fontSize: 12.5, color: 'var(--color-ink-3)', paddingTop: 4 }}>
          <span>{t('typeName')}</span>
          <input className="fld" autoFocus placeholder={p.name} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
      </div>
      <Foot>
        <button className="btn" onClick={() => store.set({ dialog: null })}>{t('cancel')}</button>
        <button className="btn w" disabled={confirm !== p.name} onClick={() => void store.deleteProject(p.id)}>{t('deleteProject')}</button>
      </Foot>
    </Shell>
  );
}

function UninstallDialog({ toolId }: { toolId: Parameters<typeof store.uninstallTool>[0] }) {
  const { t } = useApp();
  const name = t(`tool_${toolId}` as const);
  return (
    <Shell title={t('uninstall')}>
      <div className="flex flex-col gap-2.5" style={{ padding: '16px 18px' }}>
        <b style={{ fontSize: 15 }}>{t('uninstallQ', { n: name })}</b>
        {[t('unA'), t('unB'), t('unC')].map((l) => <span key={l} style={{ color: 'var(--color-ink-3)' }}>· {l}</span>)}
      </div>
      <Foot>
        <button className="btn" onClick={() => store.set({ dialog: null })}>{t('cancel')}</button>
        <button className="btn w" onClick={() => void store.uninstallTool(toolId)}>{t('uninstall')}</button>
      </Foot>
    </Shell>
  );
}

function PrefsDialog() {
  const { s, t } = useApp();
  const [tab, setTab] = useState<'general' | 'data'>(s.dialog?.kind === 'prefs' && s.dialog.tab ? s.dialog.tab : 'general');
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
          {(['general', 'data'] as const).map((k) => (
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
          {tab === 'data' && (
            <>
              <div className="fl"><span>{t('root')}</span>
                <span className="flex gap-1.5"><input className="fld" value={st.dataRoot} readOnly /><button className="btn" disabled>{t('browse')}</button></span>
                <span className="mut" style={{ fontSize: 12 }}>{t('rootHint')}</span>
              </div>
              <label className="fl" style={{ maxWidth: 260 }}><span>{t('defWorkers')}</span>
                <input className="fld" type="number" min={1} max={64} value={st.workers} onChange={(e) => save({ workers: Math.max(1, Number(e.target.value) || 1) })} />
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
  const { s } = useApp();
  const d = s.dialog;
  if (!d) return null;
  switch (d.kind) {
    case 'new':
      return <NameDialog mode="new" />;
    case 'rename':
      return <NameDialog mode="rename" id={d.id} key={d.id} />;
    case 'folder':
      return <FolderDialog />;
    case 'delete':
      return <DeleteDialog id={d.id} key={d.id} />;
    case 'uninstall':
      return <UninstallDialog toolId={d.toolId} />;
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
