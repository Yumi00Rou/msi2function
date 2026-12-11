import { useEffect, useState } from 'react';
import { Combine, Pencil, Play, Undo2, Upload } from 'lucide-react';
import type { Project, Region, RegionMethod, SegParams } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Bar, Seg, Status } from '../../components/ui';
import { SegParamFields, SegResultView, segForm, segParams, segValid, type SegForm, type SegResult } from '../tools/SegmentTool';
import { toolText } from '../tools/text';

const pct = (x: number) => `${(x * 100).toFixed(x > 0 && x < 0.1 ? 1 : 0)} %`;

/** Step 02 Segmentation: the Tools segmentation (same parameters, same result view) on the project's data. */
function SegmentationPane({ p }: { p: Project }) {
  const { s, t } = useApp();
  const tt = toolText(s.lang);
  const info = s.regions[p.id];
  const saved = info?.segmentation ?? null;
  const [form, setForm] = useState<SegForm>(() => segForm(p.labels?.segParams ?? saved?.params ?? {}));
  useEffect(() => {
    if (saved?.params) setForm(segForm(saved.params));
  }, [saved?.params]); // eslint-disable-line react-hooks/exhaustive-deps
  const running = s.regionSeg === p.id;
  const otherBusy = !running && (!!s.tBusy || !!s.tLoad);
  const job = !!s.job && s.job.projectId === p.id;
  const noMsi = !store.tool('msi')?.installed;
  const why = !p.data ? t('ntNeedData') : noMsi ? t('ntTool') : otherBusy ? t('segToolsBusy') : job ? t('st_running') : !segValid(form) ? t('segBad') : null;
  const replaces = p.labels && p.labels.method !== 'segmentation' ? t('segReplaces', { s: p.labels.source ?? p.labels.file }) : null;
  return (
    <div className="rg-pane">
      <p className="mut rg-intro">{t('segIntro')}</p>
      <div className="rg-segform">
        <SegParamFields v={form} set={setForm} disabled={running} />
      </div>
      <div className="flex flex-wrap items-center gap-3" style={{ padding: '4px 21px 14px' }}>
        <span title={why ?? t('segToolsNote')}>
          <button className="btn p" disabled={!!why || running} onClick={() => void store.segmentProject(segParams(form) as SegParams)}><Play />{t('runSeg')}</button>
        </span>
        {running && s.tBusy ? (
          <span className="flex items-center gap-2.5">
            <Bar pct={s.tBusy.fraction * 100} width={180} />
            <span className="mut" style={{ fontSize: 12.5 }}>{s.tBusy.stage ? (tt[`stage_${s.tBusy.stage}` as keyof typeof tt] ?? s.tBusy.stage) : t('segRunning')}</span>
            <button className="btn q" onClick={() => void store.toolsCancel()}>{t('cancel')}</button>
          </span>
        ) : (
          replaces && <span className="mut" style={{ fontSize: 12.5 }}>{replaces}</span>
        )}
      </div>
      {saved && p.labels?.method === 'segmentation' && (
        <div className="rg-result" aria-label={t('segLast')}>
          <SegResultView res={saved.result as SegResult} />
        </div>
      )}
    </div>
  );
}

function ImportPane({ p }: { p: Project }) {
  const { s, t } = useApp();
  const g = s.regions[p.id]?.grid;
  const busy = !!s.job && s.job.projectId === p.id;
  return (
    <div className="rg-pane">
      <p className="mut rg-intro">{g ? t('importIntro', { w: g.width, h: g.height }) : t('importIntroNoGrid')}</p>
      <div className="flex flex-wrap items-center gap-2.5" style={{ padding: '0 21px 14px' }}>
        <span title={!p.data ? t('ntNeedData') : undefined}>
          <button className="btn p" disabled={!p.data || busy} onClick={() => void store.importLabels()}><Upload />{t('importLabels')}</button>
        </span>
        {p.labels?.method === 'import' && p.labels.source && <span className="mut" style={{ fontSize: 12.5 }}>{t('labelsFile', { f: p.labels.source })}</span>}
      </div>
    </div>
  );
}

/** Region name: click the pencil (or double-click) to rename in place. */
function RegionName({ r, disabled }: { r: Region; disabled: boolean }) {
  const { t } = useApp();
  const [edit, setEdit] = useState<string | null>(null);
  const commit = async () => {
    const v = edit?.trim();
    if (v && v !== r.name && !(await store.renameRegion(r.name, v))) return; // keep the field on error
    setEdit(null);
  };
  if (edit != null) {
    return (
      <input className="fld rg-name-in" autoFocus aria-label={t('rgRename', { n: r.name })} value={edit}
        onChange={(e) => setEdit(e.target.value)} onBlur={() => void commit()}
        onKeyDown={(e) => { if (e.key === 'Enter') void commit(); if (e.key === 'Escape') setEdit(null); }} />
    );
  }
  return (
    <span className="rg-name" onDoubleClick={() => !disabled && setEdit(r.name)}>
      <b className="ell" title={r.name}>{r.name}</b>
      {!disabled && <button className="ibtn sm" title={t('rgRename', { n: r.name })} aria-label={t('rgRename', { n: r.name })} onClick={() => setEdit(r.name)}><Pencil /></button>}
    </span>
  );
}

/** Region table (any method): colour, id, name (rename), pixels, share, role; select ≥ 2 to merge; undo the last edit. */
function RegionTable({ p }: { p: Project }) {
  const { s, t } = useApp();
  const l = p.labels!;
  const { reference, comparison } = p.params.s2;
  const busy = !!s.job && s.job.projectId === p.id;
  const [sel, setSel] = useState<string[]>([]);
  const [mergeTo, setMergeTo] = useState('');
  const names = l.regions.map((r) => r.name).join('|');
  useEffect(() => setSel([]), [names]);
  const total = l.total || l.regions.reduce((a, r) => a + r.pixels, 0) + (l.unassigned ?? 0);
  const edits = l.edits ?? [];
  const cols = '28px minmax(0, 0.5fr) minmax(0, 1.6fr) minmax(0, 0.8fr) minmax(0, 0.6fr) minmax(0, 1fr)';
  const toggle = (n: string) => setSel((x) => (x.includes(n) ? x.filter((y) => y !== n) : [...x, n]));
  const merge = async () => {
    const order = l.regions.map((r) => r.name).filter((n) => sel.includes(n));
    if (await store.mergeRegions(order, mergeTo)) setMergeTo('');
  };
  return (
    <div className="rg-table">
      <div className="rg-bar">
        <b>{t('nRegions', { n: l.regions.length })}</b>
        <span className={`mut ${l.unassigned ? 'rg-unassigned' : ''}`}>{t('unassignedShare', { p: pct((l.unassigned ?? 0) / Math.max(1, total)) })}</span>
        {l.source && <span className="mut ell" style={{ maxWidth: 260 }} title={l.source}>· {t('regionsFrom', { s: l.source })}</span>}
        <span style={{ flex: '1 1 auto' }} />
        {edits.length > 0 && <span className="mut" style={{ fontSize: 12 }}>{edits.length === 1 ? t('rgEdit1') : t('rgEdits', { n: edits.length })}</span>}
        {edits.length > 0 && <button className="btn q" disabled={busy} onClick={() => void store.undoRegionEdit()}><Undo2 />{t('rgUndo')}</button>}
      </div>
      {sel.length >= 2 && (
        <div className="rg-merge" role="group" aria-label={t('rgMerge')}>
          <span>{t('rgMergeN', { n: sel.length })}</span>
          <input className="fld" style={{ maxWidth: 220, height: 32 }} placeholder={t('rgMergeTo')} aria-label={t('rgMergeTo')} value={mergeTo}
            onChange={(e) => setMergeTo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && mergeTo.trim() && void merge()} />
          <button className="btn p" disabled={!mergeTo.trim() || busy} onClick={() => void merge()}><Combine />{t('rgMerge')}</button>
          <button className="btn q" onClick={() => setSel([])}>{t('cancel')}</button>
        </div>
      )}
      <div className="tr th" style={{ gridTemplateColumns: cols, borderTop: '1px solid var(--color-line-2)' }}>
        <span />
        <span>{t('cId')}</span><span>{t('cRegion')}</span><span>{t('cPixels')}</span><span>{t('cShare')}</span><span>{t('cRole')}</span>
      </div>
      {l.regions.map((r, i) => {
        const role = r.name === reference ? ['done', t('roleRef')] : r.name === comparison ? ['running', t('roleCmp')] : ['off', t('roleExcl')];
        return (
          <div key={r.name} className={`tr ${sel.includes(r.name) ? 'on' : ''}`} style={{ gridTemplateColumns: cols }}>
            <input type="checkbox" className="rg-chk" checked={sel.includes(r.name)} disabled={busy} aria-label={t('selectRegion', { n: r.name })} onChange={() => toggle(r.name)} />
            <span className="flex items-center gap-2">
              <i className="rg-sw" style={{ background: r.color ?? 'var(--color-hl)' }} aria-hidden="true" />
              <span className="mut">{r.labelId ?? i + 1}</span>
            </span>
            <RegionName r={r} disabled={busy} />
            <span className="mut">{r.pixels.toLocaleString()}</span>
            <span className="mut">{pct(r.pixels / Math.max(1, total))}</span>
            <Status status={role[0]} label={role[1]} />
          </div>
        );
      })}
      {(l.unassigned ?? 0) > 0 && (
        <div className="tr rg-un" style={{ gridTemplateColumns: cols }}>
          <span />
          <span className="flex items-center gap-2"><i className="rg-sw" style={{ background: 'transparent', border: '1px dashed var(--color-bd2)' }} aria-hidden="true" /><span className="mut">0</span></span>
          <span className="mut">unassigned</span>
          <span className="mut">{(l.unassigned ?? 0).toLocaleString()}</span>
          <span className="mut">{pct((l.unassigned ?? 0) / Math.max(1, total))}</span>
          <Status status="off" label={t('roleExcl')} />
        </div>
      )}
    </div>
  );
}

/** Step 02 detail: method switch (Segmentation | Import labels | H&E registration), the method's pane, then the region table. */
export function RegionsPanel({ p }: { p: Project }) {
  const { s, t } = useApp();
  const method: RegionMethod = p.params.s2.method ?? (p.labels ? 'import' : 'segmentation');
  const g = s.regions[p.id]?.grid;
  useEffect(() => {
    void store.loadRegions(p.id);
  }, [p.id, p.data?.files.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="rg">
      <div className="flex flex-wrap items-center gap-3" style={{ padding: '0 21px 12px' }}>
        <Seg<RegionMethod> label={t('rmLabel')} value={method} onChange={(m) => void store.setRegionMethod(m)}
          options={[{ v: 'segmentation', label: t('rmSeg') }, { v: 'import', label: t('rmImport') }, { v: 'he', label: t('rmHE') }]} />
        {g && <span className="mut" style={{ fontSize: 12 }}>{t('gridInfo', { w: g.width, h: g.height, x: g.xmin, y: g.ymin, n: g.pixels.toLocaleString() })}</span>}
        {s.regions[p.id]?.gridError && <span style={{ fontSize: 12, color: 'var(--color-err)' }}>{s.regions[p.id]!.gridError}</span>}
      </div>
      {method === 'segmentation' && <SegmentationPane p={p} />}
      {method === 'import' && <ImportPane p={p} />}
      {/* Extension point: H&E registration (later update) renders its pane here and,
          like the other methods, ends by writing labels through the Go backend. */}
      {method === 'he' && <div className="msg" role="note">{t('heSoon')}</div>}
      {p.labels ? <RegionTable p={p} /> : <div className="mut" style={{ padding: '8px 21px 22px' }}>{t('noLabels')}</div>}
    </div>
  );
}
