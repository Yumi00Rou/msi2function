import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileJson, ImageUp, Play, Plus, Trash2, Wand } from 'lucide-react';
import { api } from '../../api/api';
import type { Affine, HEAutoStatus, HEEdit, HELandmark, HEMsiImage, HEMsiImageRef, HERegistration, HEShape, Project, Pt } from '../../api/types';
import { store } from '../../store/store';
import { useApp } from '../../store/useStore';
import { Bar, Seg } from '../../components/ui';
import { useUndoable } from '../../hooks/useUndoable';
import { UndoButtons } from './StepTitleTools';
import { CATEGORICAL, cmapRGB } from '../tools/plots/colormaps';
import { apply, complete, cssMatrix, fitAffine, invert, residuals, rms } from './he/affine';
import { MsiCanvas, ZoomPane, type PaneEvent } from './he/ZoomPane';

type Stage = 'register' | 'preview' | 'draw';
type Tool = 'polygon' | 'brush' | 'pan';
type T = ReturnType<typeof useApp>['t'];

const EMPTY: HEEdit = { landmarks: [], mode: 'landmarks', regions: [], shapes: [], geojson: '', msiImage: { mz: null } };
const uid = () => Math.random().toString(36).slice(2, 9);
const pairColor = (id: number) => CATEGORICAL[(id - 1) % CATEGORICAL.length];
const viridis = (v: number) => cmapRGB('viridis', v);
const fmt1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const PANE_H = 430;
const CELL = 12;

function editOf(r: HERegistration): HEEdit {
  return { landmarks: r.landmarks ?? [], mode: r.mode ?? 'landmarks', regions: r.regions ?? [], shapes: r.shapes ?? [], geojson: r.geojson ?? '', msiImage: r.msiImage ?? { mz: null } };
}

/** Landmark edits: after Auto, the affine stays the Auto result until the landmarks alone define one (≥ 3 pairs). */
function withLandmarks(d: HEEdit, landmarks: HELandmark[]): HEEdit {
  return { ...d, landmarks, mode: d.mode === 'auto' && fitAffine(landmarks) ? 'landmarks' : d.mode };
}

/** The affine in use: Auto result in mode auto, else the landmark fit. */
function affineOf(d: HEEdit, reg: HERegistration | null): Affine | null {
  if (d.mode === 'auto' && reg?.auto) return reg.auto.affine;
  return fitAffine(d.landmarks);
}

/** Step 02 H&E registration: upload, register (landmarks / auto), preview, draw regions, map to MSI pixels. */
export function HEPane({ p }: { p: Project }) {
  const { s, t } = useApp();
  const panel = useRef<HTMLDivElement>(null);
  const [reg, setReg] = useState<HERegistration | null>(null);
  const [thumb, setThumb] = useState('');
  const [loaded, setLoaded] = useState(false);
  // The editable registration (landmarks, mode, regions, shapes) with undo / redo (hooks/useUndoable).
  const [d, setD] = useState<HEEdit>(EMPTY);
  const [ver, setVer] = useState(0); // user changes: triggers saving
  const u = useUndoable<HEEdit>(d, (v) => { setD(v); setVer((n) => n + 1); }, { limit: 200 });
  const liveBase = useRef<HEEdit | null>(null);
  const dRef = useRef(d);
  dRef.current = d;
  const doc: Doc = {
    set: (fn) => void u.commit(fn(dRef.current)),
    setLive: (fn) => {
      if (!liveBase.current) liveBase.current = d;
      setD(fn);
    },
    commit: () => {
      const base = liveBase.current;
      liveBase.current = null;
      if (base) { u.record(base); setVer((n) => n + 1); }
    },
  };
  const reset = (v: HEEdit) => { setD(v); u.clear(); };
  const [msiRef, setMsiRef] = useState<HEMsiImageRef>({ mz: null });
  const [msi, setMsi] = useState<HEMsiImage | null>(null);
  const [msiBusy, setMsiBusy] = useState(false);
  const [msiErr, setMsiErr] = useState('');
  const [mzText, setMzText] = useState('');
  const [stage, setStage] = useState<Stage>('register');
  const [auto, setAuto] = useState<HEAutoStatus | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [busyImg, setBusyImg] = useState(false);

  // ---- load / save
  useEffect(() => {
    let live = true;
    setLoaded(false);
    api.HELoad(p.id).then((st) => {
      if (!live) return;
      setReg(st.registration);
      setThumb(st.thumb);
      reset(st.registration ? editOf(st.registration) : EMPTY);
      const ref = st.registration?.msiImage ?? { mz: null };
      setMsiRef(ref);
      setMzText(ref.mz != null ? String(ref.mz) : '');
      setLoaded(true);
    }).catch((e) => { store.fail(e); setLoaded(true); });
    api.HEAutoStatus().then((a) => live && setAuto(a)).catch(() => undefined);
    return () => { live = false; };
  }, [p.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveTimer = useRef(0);
  const pending = useRef<Promise<unknown> | null>(null);
  const save = useCallback(async (edit: HEEdit) => {
    const job = api.HESave(p.id, edit).then(setReg).catch((e) => store.fail(e));
    pending.current = job;
    await job;
  }, [p.id]);
  const latest = useRef<HEEdit>(d);
  latest.current = { ...d, msiImage: msiRef };
  useEffect(() => {
    if (!loaded || !reg || ver === 0) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void save(latest.current), 450);
  }, [ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const flush = async () => {
    window.clearTimeout(saveTimer.current);
    if (reg) await save(latest.current);
  };

  // ---- MSI image (TIC or an m/z) from the Tools worker
  const loadMsi = useCallback(async (ref: HEMsiImageRef) => {
    setMsiBusy(true);
    setMsiErr('');
    try {
      setMsi(await api.HEMsiImage(p.id, ref.mz, ref.tol ?? 10));
      setMsiRef(ref);
      setVer((n) => n + 1); // the MSI image choice is saved too (not undoable)
    } catch (e) {
      const err = e as { message?: string };
      setMsiErr(err.message ?? String(e));
    } finally {
      setMsiBusy(false);
      void store.syncToolsDataset();
    }
  }, [p.id]);
  useEffect(() => {
    if (loaded && reg?.image && !msi && !msiBusy && !msiErr) void loadMsi(msiRef);
  }, [loaded, reg?.image]); // eslint-disable-line react-hooks/exhaustive-deps

  const A = affineOf(d, reg);
  const res = useMemo(() => (A ? residuals(A, d.landmarks) : d.landmarks.map(() => null)), [A, d.landmarks]);
  const err = rms(res);
  const nPairs = complete(d.landmarks).length;
  const busy = !!s.job && s.job.projectId === p.id;
  const img = reg?.image ?? null;

  const chooseImage = async () => {
    await flush();
    setBusyImg(true);
    try {
      const st = await api.HEChooseImage(p.id);
      const same = (r: HERegistration | null) => JSON.stringify([r?.image, r?.landmarks, r?.shapes]);
      if (st.thumb !== thumb || same(st.registration) !== same(reg)) {
        setReg(st.registration);
        setThumb(st.thumb);
        reset(st.registration ? editOf(st.registration) : EMPTY);
        setStage('register');
      }
    } catch (e) {
      store.fail(e);
    } finally {
      setBusyImg(false);
    }
  };
  const runAuto = async () => {
    await flush();
    setAutoBusy(true);
    try {
      const r = await api.HEAuto(p.id);
      setReg(r);
      doc.set((x) => ({ ...x, mode: 'auto' }));
      store.toast(t('heAutoDone', { m: r.auto?.metric != null ? r.auto.metric.toFixed(3) : '–' }));
    } catch (e) {
      store.fail(e);
    } finally {
      setAutoBusy(false);
    }
  };
  const applyRegions = async () => {
    await flush();
    await pending.current;
    setApplying(true);
    await store.heApply(p.id);
    setApplying(false);
  };

  if (!loaded) return <div className="rg-pane"><p className="mut rg-intro">{t('loading')}</p></div>;
  const grid = s.regions[p.id]?.grid;
  if (!p.data || !grid) return <div className="rg-pane"><p className="mut rg-intro">{t('heNeedData')}</p></div>;

  return (
    <div className="rg-pane he" ref={panel} tabIndex={-1} onKeyDown={u.onKeyDown}>
      <div className="he-head">
        <b>{t('heTitle')}</b>
        {img && <span className="mut ell" title={img.name}>{t('heImageInfo', { n: img.name, w: img.width, h: img.height })}</span>}
        <span style={{ flex: '1 1 auto' }} />
        <UndoButtons u={u} />
      </div>
      {!img ? (
        <>
          <p className="mut rg-intro">{t('heIntro')}</p>
          <div style={{ padding: '0 21px 14px' }}>
            <button className="btn p" disabled={busyImg || busy} onClick={() => void chooseImage()}><ImageUp />{t('heUpload')}</button>
          </div>
        </>
      ) : (
        <>
          <div className="he-bar">
            <Seg<Stage> label={t('heStage')} value={stage} onChange={setStage}
              options={[{ v: 'register', label: t('heStRegister') }, { v: 'preview', label: t('heStPreview'), disabled: !A }, { v: 'draw', label: t('heStDraw'), disabled: !A }]} />
            <MsiPicker t={t} busy={msiBusy} label={msi?.label} mzText={mzText} setMzText={setMzText}
              onTic={() => void loadMsi({ mz: null })} onMz={(mz) => void loadMsi({ mz, tol: 10 })} />
            <button className="btn q" disabled={busyImg || busy} onClick={() => void chooseImage()}><ImageUp />{t('heReplace')}</button>
          </div>
          {msiErr && <div className="msg" role="alert" style={{ margin: '0 21px 10px' }}>{msiErr}</div>}
          {stage === 'register' && (
            <RegisterStage t={t} d={d} doc={doc} reg={reg!} thumb={thumb} msi={msi} A={A} res={res} err={err} nPairs={nPairs}
              auto={auto} autoBusy={autoBusy} onAuto={() => void runAuto()} />
          )}
          {stage === 'preview' && A && <PreviewStage t={t} thumb={thumb} reg={reg!} msi={msi} A={A} />}
          {stage === 'draw' && A && <DrawStage t={t} d={d} doc={doc} reg={reg!} thumb={thumb} msi={msi} A={A} pid={p.id} />}
          <div className="he-apply">
            <span title={!A ? t('heNeedAffine') : !d.shapes.length ? t('heNeedShapes') : undefined}>
              <button className="btn p" disabled={!A || !d.shapes.length || applying || busy} onClick={() => void applyRegions()}><Play />{t('heApply')}</button>
            </span>
            <span className="mut" style={{ fontSize: 12.5 }}>
              {A ? t(d.mode === 'auto' && reg?.auto ? 'heUsingAuto' : 'heUsingLm', { n: nPairs, e: err != null ? fmt1(err) : '–' }) : t('heNeedAffine')}
              {' · '}{t('heShapesN', { n: d.shapes.length, r: d.regions.length })}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

function MsiPicker({ t, busy, label, mzText, setMzText, onTic, onMz }: { t: T; busy: boolean; label?: string; mzText: string; setMzText: (v: string) => void; onTic: () => void; onMz: (mz: number) => void }) {
  const mz = Number(mzText);
  const ok = mzText.trim() !== '' && Number.isFinite(mz) && mz > 0;
  return (
    <div className="he-msi" role="group" aria-label={t('heMsiImage')}>
      <span className="mut">{t('heMsiImage')}</span>
      <button className={`btn q ${label === 'TIC' ? 'on' : ''}`} disabled={busy} onClick={onTic}>TIC</button>
      <input className="fld" style={{ width: 110, height: 32 }} inputMode="decimal" placeholder="m/z" aria-label="m/z" value={mzText}
        onChange={(e) => setMzText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok && onMz(mz)} />
      <button className="btn q" disabled={busy || !ok} onClick={() => onMz(mz)}>{t('heShow')}</button>
      {busy ? <Bar pct={-1} width={80} /> : label && <span className="mut" style={{ fontSize: 12 }}>{label}</span>}
    </div>
  );
}

/** Edits of the H&E document: set = one undo step; setLive … commit = one undo step for a drag. */
interface Doc {
  set: (fn: (d: HEEdit) => HEEdit) => void;
  setLive: (fn: (d: HEEdit) => HEEdit) => void;
  commit: () => void;
}

// ---------------------------------------------------------------- landmarks

function RegisterStage({ t, d, doc, reg, thumb, msi, A, res, err, nPairs, auto, autoBusy, onAuto }: {
  t: T; d: HEEdit; doc: Doc; reg: HERegistration; thumb: string; msi: HEMsiImage | null; A: Affine | null;
  res: (number | null)[]; err: number | null; nPairs: number; auto: HEAutoStatus | null; autoBusy: boolean; onAuto: () => void;
}) {
  const img = reg.image!;
  const ts = img.thumbScale;
  const g = reg.grid!;
  const [sel, setSel] = useState<number | null>(null);
  const drag = useRef<{ id: number; side: 'msi' | 'he'; moved: boolean } | null>(null);
  const click = useRef<{ p: Pt; side: 'msi' | 'he' } | null>(null);
  const zt = { in: t('heZoomIn'), out: t('heZoomOut'), fit: t('heZoomFit') };

  // display <-> data: H&E pane in thumbnail px (u * ts); MSI pane in grid cells (x + 0.5)
  // MSI pane content: CELL display units per grid cell (tiny SVG geometry renders badly when scaled up)
  const toDisp = (side: 'msi' | 'he', q: Pt): Pt => (side === 'he' ? [q[0] * ts, q[1] * ts] : [(q[0] + 0.5) * CELL, (q[1] + 0.5) * CELL]);
  const toData = (side: 'msi' | 'he', q: Pt): Pt => (side === 'he' ? [q[0] / ts, q[1] / ts] : [q[0] / CELL - 0.5, q[1] / CELL - 0.5]);

  const hit = (side: 'msi' | 'he', ev: PaneEvent) => {
    const tol = 10 / ev.k;
    let best: number | null = null, bd = tol;
    for (const l of d.landmarks) {
      const q = l[side];
      if (!q) continue;
      const [x, y] = toDisp(side, q);
      const dd = Math.hypot(x - ev.p[0], y - ev.p[1]);
      if (dd <= bd) { bd = dd; best = l.id; }
    }
    return best;
  };
  const addPoint = (side: 'msi' | 'he', q: Pt) => {
    doc.set((x) => {
      const ls = x.landmarks.map((l) => ({ ...l }));
      const open = [...ls].reverse().find((l) => l[side] == null);
      if (open) {
        open[side] = q;
        setSel(open.id);
      } else {
        const id = Math.max(0, ...ls.map((l) => l.id)) + 1;
        const M = affineOf(x, reg);
        let other: Pt | null = null;
        if (M) {
          const inv = side === 'he' ? invert(M) : M;
          if (inv) other = apply(inv, q);
        }
        ls.push(side === 'msi' ? { id, msi: q, he: other } : { id, msi: other, he: q });
        setSel(id);
      }
      return withLandmarks(x, ls);
    });
  };
  const remove = (id: number) => doc.set((x) => withLandmarks(x, x.landmarks.filter((l) => l.id !== id)));
  const handlers = (side: 'msi' | 'he') => ({
    onDown: (ev: PaneEvent) => {
      const id = hit(side, ev);
      if (id != null) {
        drag.current = { id, side, moved: false };
        setSel(id);
      } else click.current = { p: ev.p, side };
    },
    onMove: (ev: PaneEvent) => {
      const dr = drag.current;
      if (!dr) return;
      dr.moved = true;
      const q = toData(side, ev.p);
      doc.setLive((x) => withLandmarks(x, x.landmarks.map((l) => (l.id === dr.id ? { ...l, [dr.side]: q } : l))));
    },
    onUp: (ev: PaneEvent) => {
      if (drag.current) {
        if (drag.current.moved) doc.commit();
        drag.current = null;
        return;
      }
      const c = click.current;
      click.current = null;
      if (c && Math.hypot(c.p[0] - ev.p[0], c.p[1] - ev.p[1]) * ev.k < 4) addPoint(side, toData(side, ev.p));
    },
    onContext: (ev: PaneEvent) => {
      const id = hit(side, ev);
      if (id != null) remove(id);
    },
  });
  const marks = (side: 'msi' | 'he') => (k: number) => d.landmarks.map((l) => {
    const q = l[side];
    if (!q) return null;
    const [x, y] = toDisp(side, q);
    const r = (sel === l.id ? 8 : 6.5) / k;
    const col = pairColor(l.id);
    const done = !!l.msi && !!l.he;
    return (
      <g key={l.id}>
        <circle cx={x} cy={y} r={r} fill={done ? col : 'white'} fillOpacity={done ? 0.85 : 0.9} stroke={done ? 'white' : col} strokeWidth={2 / k} />
        <text x={x + r * 1.2} y={y - r * 1.1} fontSize={13 / k} fontWeight={700} fill={col} stroke="white" strokeWidth={3 / k} paintOrder="stroke">{l.id}</text>
      </g>
    );
  });
  const autoNote = !auto ? t('heAutoChecking') : !auto.available ? auto.message ?? t('heAutoMissing') : null;
  return (
    <>
      <p className="mut rg-intro">{t('heLmIntro')}</p>
      <div className="he-two">
        <figure>
          <figcaption>{t('heHE')}</figcaption>
          <ZoomPane w={img.thumbWidth} h={img.thumbHeight} height={PANE_H} label={t('heHE')} zoomText={zt} overlay={marks('he')} {...handlers('he')}>
            <img src={thumb} alt="" draggable={false} width={img.thumbWidth} height={img.thumbHeight} className="he-img" />
          </ZoomPane>
        </figure>
        <figure>
          <figcaption>{t('heMSI')} {msi ? `· ${msi.label}` : ''}</figcaption>
          <ZoomPane w={g.width * CELL} h={g.height * CELL} height={PANE_H} label={t('heMSI')} zoomText={zt} overlay={marks('msi')} {...handlers('msi')}>
            {msi ? <MsiCanvas img={msi} colormap={viridis} className="he-img" style={{ width: g.width * CELL, height: g.height * CELL }} /> : <div className="he-img he-ph" style={{ width: g.width * CELL, height: g.height * CELL }} />}
          </ZoomPane>
        </figure>
      </div>
      <div className="he-lm">
        <div className="he-lm-bar">
          <b>{t('heLmN', { n: nPairs })}</b>
          <span className={`mut ${err != null && err > 2 ? 'he-warn' : ''}`}>{err != null ? t('heRms', { e: fmt1(err) }) : nPairs < 3 ? t('heNeed3') : ''}</span>
          <span style={{ flex: '1 1 auto' }} />
          {reg.auto && (
            <Seg<'landmarks' | 'auto'> label={t('heAffineFrom')} value={d.mode} onChange={(m) => doc.set((x) => ({ ...x, mode: m }))}
              options={[{ v: 'landmarks', label: t('heRefineLm'), disabled: nPairs < 3, title: t('heRefineLmTip') }, { v: 'auto', label: t('heUseAuto') }]} />
          )}
          <span title={autoNote ?? t('heAutoTip')}>
            <button className="btn q" disabled={!auto?.available || autoBusy} onClick={onAuto}><Wand />{t('heAuto')}</button>
          </span>
          {autoBusy && (
            <span className="flex items-center gap-2">
              <Bar pct={-1} width={110} />
              <button className="btn q" onClick={() => void api.HECancelAuto()}>{t('cancel')}</button>
            </span>
          )}
        </div>
        {autoNote && auto && !auto.available && <p className="mut he-note">{autoNote}</p>}
        <p className="mut he-note">{t('heModeRule')}</p>
        {d.landmarks.length > 0 && (
          <div className="he-lm-table" role="table" aria-label={t('heLandmarks')}>
            <div className="tr th" role="row"><span>#</span><span>{t('heMSIxy')}</span><span>{t('heHEuv')}</span><span>{t('heResid')}</span><span /></div>
            {d.landmarks.map((l, i) => (
              <div key={l.id} role="row" className={`tr ${sel === l.id ? 'on' : ''}`} onClick={() => setSel(l.id)}>
                <span><i className="rg-sw" style={{ background: pairColor(l.id), borderRadius: 99 }} /> {l.id}</span>
                <span className="mut">{l.msi ? `${fmt1(l.msi[0])}, ${fmt1(l.msi[1])}` : t('heClickMSI')}</span>
                <span className="mut">{l.he ? `${Math.round(l.he[0])}, ${Math.round(l.he[1])}` : t('heClickHE')}</span>
                <span className="mut">{res[i] != null ? fmt1(res[i]!) : '–'}</span>
                <button type="button" className="ibtn sm del" title={t('heDelPair', { n: l.id })} aria-label={t('heDelPair', { n: l.id })} onClick={(e) => { e.stopPropagation(); remove(l.id); }}><Trash2 /></button>
              </div>
            ))}
          </div>
        )}
        {A && <p className="mut he-note" style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 11.5 }}>u = {A[0][0].toFixed(3)}·x + {A[0][1].toFixed(3)}·y + {A[0][2].toFixed(1)} · v = {A[1][0].toFixed(3)}·x + {A[1][1].toFixed(3)}·y + {A[1][2].toFixed(1)}</p>}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- overlay preview

function Overlay({ msi, A, ts, opacity }: { msi: HEMsiImage; A: Affine; ts: number; opacity: number }) {
  return <MsiCanvas img={msi} colormap={viridis} className="he-ov" style={{ width: msi.width, height: msi.height, transform: cssMatrix(A, ts), opacity }} />;
}

function PreviewStage({ t, thumb, reg, msi, A }: { t: T; thumb: string; reg: HERegistration; msi: HEMsiImage | null; A: Affine }) {
  const img = reg.image!;
  const [op, setOp] = useState(0.55);
  return (
    <>
      <div className="he-ctl">
        <label className="flex items-center gap-2">{t('heOpacity')}
          <input type="range" min={0} max={1} step={0.05} value={op} onChange={(e) => setOp(Number(e.target.value))} aria-label={t('heOpacity')} />
          <span className="mut">{Math.round(op * 100)} %</span>
        </label>
        <span className="mut" style={{ fontSize: 12.5 }}>{t('hePreviewTip')}</span>
      </div>
      <div style={{ padding: '0 21px 12px' }}>
        <ZoomPane w={img.thumbWidth} h={img.thumbHeight} height={PANE_H + 60} label={t('heStPreview')} cursor="grab" pan zoomText={{ in: t('heZoomIn'), out: t('heZoomOut'), fit: t('heZoomFit') }}>
          <img src={thumb} alt="" draggable={false} width={img.thumbWidth} height={img.thumbHeight} className="he-img" />
          {msi && <Overlay msi={msi} A={A} ts={img.thumbScale} opacity={op} />}
        </ZoomPane>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- drawing

function shapePath(s: HEShape, ts: number) {
  return (s.rings ?? []).map((r) => 'M' + r.map((q) => `${q[0] * ts},${q[1] * ts}`).join('L') + 'Z').join('');
}

function DrawStage({ t, d, doc, reg, thumb, msi, A, pid }: { t: T; d: HEEdit; doc: Doc; reg: HERegistration; thumb: string; msi: HEMsiImage | null; A: Affine; pid: string }) {
  const img = reg.image!;
  const ts = img.thumbScale;
  const [tool, setTool] = useState<Tool>('polygon');
  const [cur, setCur] = useState<string>(d.regions[0]?.id ?? '');
  const [draft, setDraft] = useState<Pt[]>([]); // polygon in progress, thumbnail px
  const [brush, setBrush] = useState(12); // thumbnail px
  const [op, setOp] = useState(0.3);
  const [hover, setHover] = useState<string | null>(null);
  const stroke = useRef<string | null>(null);
  useEffect(() => {
    if (!d.regions.some((r) => r.id === cur)) setCur(d.regions[0]?.id ?? '');
  }, [d.regions, cur]);
  const color = (rid: string) => d.regions.find((r) => r.id === rid)?.color ?? '#888';

  /** The current region, creating region_1 when there is none. */
  const ensureRegion = (x: HEEdit): [HEEdit, string] => {
    if (x.regions.some((r) => r.id === cur)) return [x, cur];
    if (x.regions.length) return [x, x.regions[0].id];
    const id = uid();
    setCur(id);
    return [{ ...x, regions: [{ id, name: 'region_1', color: CATEGORICAL[0] }] }, id];
  };
  const closeDraft = () => {
    if (draft.length < 3) return setDraft([]);
    const ring = draft.map((q): Pt => [q[0] / ts, q[1] / ts]);
    doc.set((x) => {
      const [y, rid] = ensureRegion(x);
      return { ...y, shapes: [...y.shapes, { id: uid(), region: rid, kind: 'polygon', rings: [ring] }] };
    });
    setDraft([]);
  };
  const addRegion = () => doc.set((x) => {
    const n = x.regions.length;
    let name = `region_${n + 1}`;
    for (let i = n + 2; x.regions.some((r) => r.name === name); i++) name = `region_${i}`;
    const id = uid();
    setCur(id);
    return { ...x, regions: [...x.regions, { id, name, color: CATEGORICAL[n % CATEGORICAL.length] }] };
  });
  const rename = (id: string, name: string) => {
    const v = name.trim();
    if (!v || v.toLowerCase() === 'unassigned' || d.regions.some((r) => r.id !== id && r.name === v)) {
      store.toast(t('heBadName'), { error: true });
      return false;
    }
    doc.set((x) => ({ ...x, regions: x.regions.map((r) => (r.id === id ? { ...r, name: v } : r)) }));
    return true;
  };
  const importGeo = async () => {
    try {
      const g = await api.HEImportGeoJSON(pid);
      if (!g.file) return;
      doc.set((x) => {
        const regions = [...x.regions];
        const map: Record<string, string> = {};
        for (const r of g.regions) {
          const same = regions.find((q) => q.name === r.name);
          if (same) map[r.id] = same.id;
          else {
            const id = uid();
            map[r.id] = id;
            regions.push({ ...r, id });
          }
        }
        return { ...x, regions, geojson: g.file, shapes: [...x.shapes, ...g.shapes.map((sh) => ({ ...sh, id: uid(), region: map[sh.region] }))] };
      });
      store.toast(t('heGeoDone', { n: g.shapes.length, f: g.file }));
    } catch (e) {
      store.fail(e);
    }
  };

  const onDown = (ev: PaneEvent) => {
    if (tool === 'polygon') {
      const last = draft[draft.length - 1];
      if (draft.length >= 3 && Math.hypot(ev.p[0] - draft[0][0], ev.p[1] - draft[0][1]) * ev.k < 9) return closeDraft();
      if (last && Math.hypot(ev.p[0] - last[0], ev.p[1] - last[1]) * ev.k < 3) return;
      setDraft([...draft, ev.p]);
    } else if (tool === 'brush') {
      const id = uid();
      stroke.current = id;
      const q: Pt = [ev.p[0] / ts, ev.p[1] / ts];
      doc.setLive((x) => {
        const [y, rid] = ensureRegion(x);
        return { ...y, shapes: [...y.shapes, { id, region: rid, kind: 'brush', points: [q], radius: brush / ts }] };
      });
    }
  };
  const onMove = (ev: PaneEvent) => {
    const id = stroke.current;
    if (!id) return;
    const q: Pt = [ev.p[0] / ts, ev.p[1] / ts];
    doc.setLive((x) => ({
      ...x,
      shapes: x.shapes.map((sh) => {
        if (sh.id !== id) return sh;
        const pts = sh.points ?? [];
        const last = pts[pts.length - 1];
        return last && Math.hypot(q[0] - last[0], q[1] - last[1]) < (sh.radius ?? 1) * 0.25 ? sh : { ...sh, points: [...pts, q] };
      }),
    }));
  };
  const onUp = () => {
    if (stroke.current) {
      stroke.current = null;
      doc.commit();
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (tool !== 'polygon' || !draft.length) return;
    if (e.key === 'Enter') { e.preventDefault(); closeDraft(); }
    if (e.key === 'Escape') setDraft([]);
    if (e.key === 'Backspace') { e.preventDefault(); setDraft(draft.slice(0, -1)); }
  };
  const overlay = (k: number) => (
    <>
      {d.shapes.map((sh) => {
        const col = color(sh.region);
        const hi = hover === sh.id;
        return sh.kind === 'polygon' ? (
          <path key={sh.id} d={shapePath(sh, ts)} fill={col} fillOpacity={hi ? 0.5 : 0.3} fillRule="evenodd" stroke={col} strokeWidth={(hi ? 3 : 1.6) / k} />
        ) : (
          <polyline key={sh.id} points={(sh.points ?? []).map((q) => `${q[0] * ts},${q[1] * ts}`).join(' ')} fill="none" stroke={col} strokeOpacity={hi ? 0.65 : 0.45}
            strokeWidth={2 * (sh.radius ?? 1) * ts} strokeLinecap="round" strokeLinejoin="round" />
        );
      })}
      {draft.length > 0 && (
        <>
          <polyline points={draft.map((q) => q.join(',')).join(' ')} fill="none" stroke={color(cur)} strokeWidth={2 / k} strokeDasharray={`${5 / k} ${3 / k}`} />
          {draft.map((q, i) => <circle key={i} cx={q[0]} cy={q[1]} r={(i === 0 ? 5 : 3.5) / k} fill="white" stroke={color(cur)} strokeWidth={1.5 / k} />)}
        </>
      )}
    </>
  );
  return (
    <>
      <div className="he-ctl">
        <Seg<Tool> label={t('heTool')} value={tool} onChange={(v) => { setTool(v); setDraft([]); }}
          options={[{ v: 'polygon', label: t('hePolygon') }, { v: 'brush', label: t('heBrush') }, { v: 'pan', label: t('hePan') }]} />
        {tool === 'brush' && (
          <label className="flex items-center gap-2">{t('heBrushSize')}
            <input type="range" min={2} max={80} value={brush} onChange={(e) => setBrush(Number(e.target.value))} aria-label={t('heBrushSize')} />
          </label>
        )}
        <label className="flex items-center gap-2">{t('heMsiOpacity')}
          <input type="range" min={0} max={1} step={0.05} value={op} onChange={(e) => setOp(Number(e.target.value))} aria-label={t('heMsiOpacity')} />
        </label>
        <button className="btn q" onClick={() => void importGeo()}><FileJson />{t('heGeo')}</button>
      </div>
      <p className="mut rg-intro">{tool === 'polygon' ? t('hePolyTip') : tool === 'brush' ? t('heBrushTip') : t('hePanTip')}</p>
      <div className="he-draw" onKeyDown={onKey}>
        <ZoomPane w={img.thumbWidth} h={img.thumbHeight} height={PANE_H + 40} label={t('heStDraw')} pan={tool === 'pan'}
          cursor={tool === 'brush' ? 'cell' : 'crosshair'} overlay={overlay} onDown={onDown} onMove={onMove} onUp={onUp}
          onDouble={() => tool === 'polygon' && closeDraft()} zoomText={{ in: t('heZoomIn'), out: t('heZoomOut'), fit: t('heZoomFit') }}>
          <img src={thumb} alt="" draggable={false} width={img.thumbWidth} height={img.thumbHeight} className="he-img" />
          {msi && op > 0 && <Overlay msi={msi} A={A} ts={ts} opacity={op} />}
        </ZoomPane>
        <aside className="he-side" aria-label={t('heRegions')}>
          <div className="he-side-h"><b>{t('heRegions')}</b><button className="btn q" onClick={addRegion}><Plus />{t('heAddRegion')}</button></div>
          {d.regions.length === 0 && <p className="mut" style={{ fontSize: 12.5 }}>{t('heNoRegions')}</p>}
          {d.regions.map((r) => (
            <div key={r.id} className={`he-reg ${cur === r.id ? 'on' : ''}`} onClick={() => setCur(r.id)}>
              <input type="radio" name="he-cur" checked={cur === r.id} onChange={() => setCur(r.id)} aria-label={t('heCurRegion', { n: r.name })} />
              <input type="color" value={r.color} aria-label={t('heColor', { n: r.name })} onChange={(e) => doc.set((x) => ({ ...x, regions: x.regions.map((q) => (q.id === r.id ? { ...q, color: e.target.value } : q)) }))} />
              <NameField key={r.name} name={r.name} label={t('rgRename', { n: r.name })} onCommit={(v) => rename(r.id, v)} />
              <span className="mut" style={{ fontSize: 12 }}>{d.shapes.filter((sh) => sh.region === r.id).length}</span>
              <button type="button" className="ibtn sm del" title={t('heDelRegion', { n: r.name })} aria-label={t('heDelRegion', { n: r.name })}
                onClick={(e) => { e.stopPropagation(); doc.set((x) => ({ ...x, regions: x.regions.filter((q) => q.id !== r.id), shapes: x.shapes.filter((sh) => sh.region !== r.id) })); }}><Trash2 /></button>
            </div>
          ))}
          {d.shapes.length > 0 && <div className="he-side-h" style={{ marginTop: 10 }}><b>{t('heShapes')}</b></div>}
          <div className="he-shapes">
            {d.shapes.map((sh, i) => (
              <div key={sh.id} className="he-shape" onMouseEnter={() => setHover(sh.id)} onMouseLeave={() => setHover(null)}>
                <i className="rg-sw" style={{ background: color(sh.region) }} />
                <span className="ell">{i + 1}. {sh.kind === 'polygon' ? t('hePolygon') : t('heBrush')} · {d.regions.find((r) => r.id === sh.region)?.name}</span>
                <button type="button" className="ibtn sm del" title={t('heDelShape')} aria-label={t('heDelShape')} onClick={() => doc.set((x) => ({ ...x, shapes: x.shapes.filter((q) => q.id !== sh.id) }))}><Trash2 /></button>
              </div>
            ))}
          </div>
          {d.geojson && <p className="mut" style={{ fontSize: 12 }}>{t('heGeoFrom', { f: d.geojson })}</p>}
        </aside>
      </div>
    </>
  );
}

function NameField({ name, label, onCommit }: { name: string; label: string; onCommit: (v: string) => boolean }) {
  const [v, setV] = useState(name);
  const commit = () => {
    if (v.trim() === name) return;
    if (!onCommit(v)) setV(name);
  };
  return <input className="fld he-name" value={v} aria-label={label} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setV(name); }} />;
}
