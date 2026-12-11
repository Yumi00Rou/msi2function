// Charts tab of each step (2026-12-08). Built only from the step's own output
// files (CONTRACT section 7) plus viz.json, using components/charts.tsx so every
// step looks the same. s6 also reads de_features.tsv of the project's s3 run.
import { useMemo, useState, type ReactNode } from 'react';
import type { Project, StepId } from '../../api/types';
import { useApp } from '../../store/useStore';
import { useJson, useTable, type Table } from '../../store/useResult';
import { VolcanoPlot } from '../../components/VolcanoPlot';
import {
  ChartCard, ChartGrid, Colorbar, Empty, HBars, Histogram, Legend, Lines, MapGrid, Scatter, SpatialMap, SplitBar, Stat, Sticks,
  catVar, useU8, ChartExportCtx,
} from '../../components/charts';
import { slug } from '../../export/figure';

// ------------------------------------------------------------------ text

type Lang = 'zh' | 'en';
const L = {
  zh: {
    loading: '正在读取结果…', noViz: '这次运行没有空间数据（viz.json）。重新运行此步即可生成空间图。',
    pixels: '像素', features: '特征', mzRange: 'm/z 范围', grid: '图像尺寸',
    overview: '数据概览', overviewSub: '读入的数据规模',
    tic: '总离子流（TIC）', ticSub: '每个像素所有离子强度之和', ticNote: '用来看组织轮廓和整体信号是否均匀；空白处是没有采集的像素。',
    ion: '离子图', ionSub: '按平均强度排前 {n} 的离子', ionNote: '强度已按每个像素的 TIC 归一化，并按该离子的 99 分位数缩放。',
    spectrum: '平均质谱', spectrumSub: '每个特征在所有像素上的平均强度', axMz: 'm/z', axMean: '平均强度',
    low: '低', high: '高',
    regionMap: '区域分布', regionMapSub: '标注文件里每个像素所属的区域',
    regionPx: '各区域像素数', reference: '参照区', comparison: '对比区', excluded: '排除', unused: '未使用',
    regionNote: '差异分析按 20 × 20 像素分块配对比较两个区域；每块里两个区域都要至少 30 个像素才计入。',
    deStats: '差异结果', deN: '差异特征', higherIn: '在 {r} 更高', tiles: '配对分块',
    volcano: '火山图', volcanoSub: '横轴为倍数变化，纵轴为显著性',
    topFc: '变化最大的差异特征', topFcSub: '按 |log2FC| 排序，颜色表示在哪个区域更高',
    deMaps: '差异特征的离子图', deMapsSub: '每个方向显著性最高的前 8 个；点击放大',
    ms2Stats: '伪 MS2 概况', precursors: '有伪 MS2 的前体', pairs: '前体-碎片对', perPrec: '平均碎片数', hits: '谱库命中',
    fragsPer: '每个前体的碎片数', fragsPerSub: '碎片 = 与前体空间分布高度相关的其他离子（前 12 个）',
    pseudo: '伪 MS2 谱', pseudoSub: '所选前体的碎片，高度为空间相关系数', axRho: '空间相关 ρ', precursor: '前体',
    rhoHist: '空间相关系数分布', axCount: '数量',
    hitsTop: '谱库命中', hitsTopSub: '按谱熵相似度排序（前 10）',
    noHits: '没有谱库命中。模拟数据只有 MS1 强度，没有真实碎裂，伪 MS2 一般匹配不上谱库；候选代谢物会在第 05 步按 MS1 质量给出。',
    mfcStats: '候选概况', mfcFeat: '有候选的特征', kept: '保留的候选', removed: '排除的候选', perFeat: '每个特征的候选数（中位）',
    source: '证据来源', sourceSub: '保留的候选靠什么证据找到', ms1Only: '仅 MS1 质量', ms2Only: '仅伪 MS2', both: 'MS1 + 伪 MS2',
    adducts: '加合离子', adductsSub: '保留候选的最佳加合形式',
    ppm: 'MS1 质量误差', ppmSub: '保留候选的 ppm 误差', axPpm: 'ppm 误差',
    candPer: '每个特征的候选数', axCands: '候选数', axFeat: '特征数',
    reasons: '排除原因',
    kSel: '选择模块数 k', kSelSub: '轮廓系数与随机打乱后的基线；高亮的是选中的 k', silhouette: '轮廓系数', nullMean: '随机基线', axK: 'k',
    pca: '特征的语义嵌入（PCA）', pcaSub: '每个点是一个特征，颜色是模块；点击一个点或模块卡片只看该模块',
    module: '模块 {m}', nFeat: '{n} 个特征', stability: '稳定性 {v}', sil: '轮廓 {v}',
    modMap: '空间分布', modMapSub: '模块内特征强度的平均',
    dirSplit: '在哪个区域更高', classes: '主要化学类别', pathways: '通路线索', reps: '代表化合物',
    allMods: '全部模块', modulesTitle: '模块说明',
    modNote: '说明由候选化合物的化学类别、空间差异和通路证据自动生成，只提示方向，不是鉴定结论。完整证据见「证据」标签。',
    sentence: '以{sup}为主（邻近化合物中占 {pct}%）{cls}。{dir}{path}',
    clsPart: '，常见类别为 {c}', dirMajor: '{n}/{N} 个特征在 {r} 更高。', dirMixed: '在两个区域中升降各半（{a} / {b}）。', dirNone: '',
    pathPart: '通路线索：{p}。', none: '无',
  },
  en: {
    loading: 'Reading results…', noViz: 'This run has no spatial data (viz.json). Run the step again to get the maps.',
    pixels: 'Pixels', features: 'Features', mzRange: 'm/z range', grid: 'Image size',
    overview: 'Data overview', overviewSub: 'Size of the data that was read',
    tic: 'Total ion current (TIC)', ticSub: 'Sum of all ion intensities per pixel', ticNote: 'Shows the tissue outline and whether signal is even; blank areas were not acquired.',
    ion: 'Ion image', ionSub: 'The {n} ions with the highest mean intensity', ionNote: 'Intensities are TIC-normalised per pixel and scaled to the ion\'s 99th percentile.',
    spectrum: 'Mean spectrum', spectrumSub: 'Mean intensity of each feature over all pixels', axMz: 'm/z', axMean: 'Mean intensity',
    low: 'low', high: 'high',
    regionMap: 'Regions', regionMapSub: 'Region of each pixel from the label file',
    regionPx: 'Pixels per region', reference: 'reference', comparison: 'comparison', excluded: 'excluded', unused: 'unused',
    regionNote: 'Differential analysis compares the two regions in paired 20 × 20 pixel tiles; a tile counts only with at least 30 pixels of each.',
    deStats: 'Differential result', deN: 'Differential features', higherIn: 'higher in {r}', tiles: 'Paired tiles',
    volcano: 'Volcano plot', volcanoSub: 'Fold change against significance',
    topFc: 'Largest changes', topFcSub: 'Sorted by |log2FC|; colour = region where higher',
    deMaps: 'Ion images of differential features', deMapsSub: 'Top 8 per direction by significance; click to enlarge',
    ms2Stats: 'Pseudo-MS2 overview', precursors: 'Precursors with pseudo-MS2', pairs: 'Precursor-fragment pairs', perPrec: 'Mean fragments', hits: 'Library hits',
    fragsPer: 'Fragments per precursor', fragsPerSub: 'Fragment = another ion whose spatial pattern closely follows the precursor (top 12)',
    pseudo: 'Pseudo-MS2 spectrum', pseudoSub: 'Fragments of the chosen precursor; height = spatial correlation', axRho: 'Spatial correlation ρ', precursor: 'precursor',
    rhoHist: 'Spatial correlation', axCount: 'Count',
    hitsTop: 'Library hits', hitsTopSub: 'Sorted by spectral entropy similarity (top 10)',
    noHits: 'No library hits. Simulated data have MS1 intensities only and no real fragmentation, so pseudo-MS2 rarely matches the library; step 05 still proposes candidates from MS1 mass.',
    mfcStats: 'Candidates', mfcFeat: 'Features with candidates', kept: 'Kept candidates', removed: 'Excluded candidates', perFeat: 'Candidates per feature (median)',
    source: 'Evidence source', sourceSub: 'What found each kept candidate', ms1Only: 'MS1 mass only', ms2Only: 'pseudo-MS2 only', both: 'MS1 + pseudo-MS2',
    adducts: 'Adducts', adductsSub: 'Best adduct of kept candidates',
    ppm: 'MS1 mass error', ppmSub: 'ppm error of kept candidates', axPpm: 'ppm error',
    candPer: 'Candidates per feature', axCands: 'Candidates', axFeat: 'Features',
    reasons: 'Why candidates were excluded',
    kSel: 'Choosing the number of modules k', kSelSub: 'Silhouette against a shuffled baseline; the chosen k is shaded', silhouette: 'Silhouette', nullMean: 'Shuffled baseline', axK: 'k',
    pca: 'Semantic embedding of features (PCA)', pcaSub: 'Each point is a feature, coloured by module; click a point or a module card to focus it',
    module: 'Module {m}', nFeat: '{n} features', stability: 'stability {v}', sil: 'silhouette {v}',
    modMap: 'Spatial pattern', modMapSub: 'Mean intensity of the module\'s features',
    dirSplit: 'Where higher', classes: 'Main chemical classes', pathways: 'Pathway hints', reps: 'Representative compounds',
    allMods: 'All modules', modulesTitle: 'What each module is',
    modNote: 'Generated from the chemical classes of candidate compounds, the spatial difference and pathway evidence. A hint, not an identification. Full evidence is under the Evidence tab.',
    sentence: 'Mostly {sup} ({pct}% of library neighbours){cls}. {dir}{path}',
    clsPart: ', often {c}', dirMajor: '{n}/{N} features are higher in {r}. ', dirMixed: 'Split between the two regions ({a} / {b}). ', dirNone: '',
    pathPart: 'Pathway hints: {p}.', none: 'none',
  },
} as const;
type Key = keyof typeof L.zh;
const useTr = () => {
  const { s } = useApp();
  const lang: Lang = s.lang === 'en' ? 'en' : 'zh';
  return { lang, tr: (k: Key, v: Record<string, string | number> = {}) => (L[lang][k] as string).replace(/\{(\w+)\}/g, (_, n) => String(v[n] ?? '')) };
};

const SUPER_ZH: Record<string, string> = {
  'Lipids and lipid-like molecules': '脂质及类脂分子',
  'Organic acids and derivatives': '有机酸及其衍生物',
  'Organoheterocyclic compounds': '有机杂环化合物',
  Benzenoids: '苯类化合物',
  'Organic oxygen compounds': '有机含氧化合物',
  'Organic nitrogen compounds': '有机含氮化合物',
  'Nucleosides, nucleotides, and analogues': '核苷、核苷酸及类似物',
  'Phenylpropanoids and polyketides': '苯丙素和聚酮类',
  'Alkaloids and derivatives': '生物碱及其衍生物',
  'Lignans, neolignans and related compounds': '木脂素类',
  'Organosulfur compounds': '有机含硫化合物',
  'Hydrocarbons': '烃类',
};

// ------------------------------------------------------------------ shared

interface VizImage { id: string; mz: number; label?: string | null; data: string }
interface Viz {
  width: number; height: number; x0: number; y0: number;
  tic?: string;
  spectrum?: { mz: number[]; mean: number[]; id: string[] };
  images?: VizImage[];
  regions?: { data: string; legend: { name: string; pixels: number; role: string }[] };
  modules?: Record<string, { n: number; data: string }>;
}

const ROLE_COLOR: Record<string, string> = { reference: '--c1', comparison: '--c2', excluded: '--c8', unused: '--color-dis' };
const roleVar = (role: string) => `var(${ROLE_COLOR[role] ?? '--color-dis'})`;
const fmtN = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const median = (a: number[]) => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) / 2)] : NaN; };
const countBy = (a: string[]) => { const m = new Map<string, number>(); a.forEach((k) => m.set(k, (m.get(k) ?? 0) + 1)); return [...m.entries()].sort((x, y) => y[1] - x[1]); };

function Wait({ entry }: { entry?: { state: string; error?: { message: string } } }) {
  const { tr } = useTr();
  if (entry?.state === 'error') return <Empty>{entry.error?.message}</Empty>;
  return <Empty>{tr('loading')}</Empty>;
}

function StatRow({ children }: { children: ReactNode }) {
  return <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>{children}</div>;
}

function Spatial({ viz, b64, label, mode, colors, maxWidth }: { viz: Viz; b64?: string; label: string; mode?: 'intensity' | 'categorical'; colors?: string[]; maxWidth?: number }) {
  const data = useU8(b64);
  if (!data) return <Empty>—</Empty>;
  return <SpatialMap grid={viz} data={data} label={label} mode={mode} colors={colors} maxWidth={maxWidth} />;
}

function DecodedGrid({ viz, items, pick, onPick, size }: { viz: Viz; items: { key: string; b64: string; title: ReactNode; sub?: ReactNode; accent?: string }[]; pick?: string; onPick?: (k: string) => void; size?: number }) {
  const decoded = useMemo(() => items.map((i) => ({ ...i, data: Uint8Array.from(atob(i.b64), (c) => c.charCodeAt(0)) })), [items]);
  return <MapGrid grid={viz} items={decoded} pick={pick} onPick={onPick} size={size} />;
}

// ------------------------------------------------------------------ s1

function S1({ runId }: { runId: string }) {
  const { tr } = useTr();
  const { j: sum, entry } = useJson<{ pixels: number; features: number; mz_min: number; mz_max: number }>(runId, 'summary.json');
  const { j: viz } = useJson<Viz>(runId, 'viz.json');
  const [pick, setPick] = useState(0);
  if (!sum) return <Wait entry={entry} />;
  const img = viz?.images?.[pick];
  return (
    <ChartGrid>
      <ChartCard title={tr('overview')} sub={tr('overviewSub')}>
        <StatRow>
          <Stat k={tr('pixels')} v={sum.pixels.toLocaleString()} />
          <Stat k={tr('features')} v={sum.features.toLocaleString()} />
          <Stat k={tr('mzRange')} v={<span style={{ fontSize: 15 }}>{`${fmtN(sum.mz_min, 1)} – ${fmtN(sum.mz_max, 1)}`}</span>} />
          {viz && <Stat k={tr('grid')} v={<span style={{ fontSize: 15 }}>{`${viz.width} × ${viz.height}`}</span>} />}
        </StatRow>
        {!viz && <span className="mut" style={{ fontSize: 12 }}>{tr('noViz')}</span>}
      </ChartCard>
      {viz?.tic && (
        <ChartCard title={tr('tic')} sub={tr('ticSub')} note={tr('ticNote')}>
          <Spatial viz={viz} b64={viz.tic} label={tr('tic')} />
          <Colorbar lo={tr('low')} hi={tr('high')} />
        </ChartCard>
      )}
      {viz?.images?.length ? (
        <ChartCard title={tr('ion')} sub={tr('ionSub', { n: viz.images.length })} note={tr('ionNote')}
          action={<select className="fld" style={{ width: 170, height: 28 }} value={pick} onChange={(e) => setPick(Number(e.target.value))} aria-label="m/z">
            {viz.images.map((im, i) => <option key={im.id} value={i}>{`${im.id} · m/z ${im.mz.toFixed(4)}`}</option>)}
          </select>}>
          <Spatial viz={viz} b64={img?.data} label={`m/z ${img?.mz}`} />
          <Colorbar lo={tr('low')} hi={tr('high')} />
        </ChartCard>
      ) : null}
      {viz?.spectrum && (
        <ChartCard wide title={tr('spectrum')} sub={tr('spectrumSub')}>
          <Sticks mz={viz.spectrum.mz} y={viz.spectrum.mean} ids={viz.spectrum.id} xLabel={tr('axMz')} yLabel={tr('axMean')} label={tr('spectrum')}
            mark={img ? { mz: img.mz, label: img.id } : undefined} />
        </ChartCard>
      )}
    </ChartGrid>
  );
}

// ------------------------------------------------------------------ s2

function S2({ runId }: { runId: string }) {
  const { tr } = useTr();
  const { t, entry } = useTable(runId, 'regions.tsv');
  const { j: viz } = useJson<Viz>(runId, 'viz.json');
  const roleName = (r: string) => (['reference', 'comparison', 'excluded', 'unused'].includes(r) ? tr(r as Key) : r);
  if (!t) return <Wait entry={entry} />;
  const reg = t.str('region').map((name, i) => ({ name, pixels: t.num('pixels')[i], role: t.str('role')[i] }));
  const legend = viz?.regions?.legend ?? reg;
  return (
    <ChartGrid>
      {viz?.regions && (
        <ChartCard title={tr('regionMap')} sub={tr('regionMapSub')} note={tr('regionNote')}>
          <Spatial viz={viz} b64={viz.regions.data} label={tr('regionMap')} mode="categorical" colors={legend.map((l) => ROLE_COLOR[l.role] ?? '--color-dis')} />
          <Legend items={legend.map((l) => ({ label: <>{l.name} · {roleName(l.role)}</>, color: roleVar(l.role), shape: 'square' as const }))} />
        </ChartCard>
      )}
      <ChartCard title={tr('regionPx')} note={viz?.regions ? undefined : tr('noViz')}>
        <HBars items={reg.map((r) => ({ label: <>{r.name} <span className="mut">· {roleName(r.role)}</span></>, value: r.pixels, color: roleVar(r.role) }))} />
      </ChartCard>
    </ChartGrid>
  );
}

// ------------------------------------------------------------------ s3

function S3({ runId, p }: { runId: string; p: Project }) {
  const { tr } = useTr();
  const { t: tt } = useApp();
  const { t, entry } = useTable(runId, 'de_features.tsv');
  const { j: viz } = useJson<Viz>(runId, 'viz.json');
  const [pick, setPick] = useState<string | undefined>();
  if (!t) return <Wait entry={entry} />;
  const { reference: ref, comparison: cmp } = p.params.s2;
  const isDe = t.str('is_de').map((v) => v === 'TRUE' || v === 'true');
  const dir = t.str('direction'), fc = t.num('log2fc'), feat = t.str('feature'), mz = t.num('mz');
  const nCmp = dir.filter((d, i) => isDe[i] && d === cmp).length, nRef = dir.filter((d, i) => isDe[i] && d === ref).length;
  const top = feat.map((f, i) => ({ f, i })).filter((x) => isDe[x.i]).sort((a, b) => Math.abs(fc[b.i]) - Math.abs(fc[a.i])).slice(0, 10);
  const colorOf = (d: string) => (d === ref ? 'var(--c1)' : d === cmp ? 'var(--c2)' : 'var(--color-dis)');
  const imgs = viz?.images ?? [];
  const sel = imgs.find((x) => x.id === pick) ?? imgs[0];
  return (
    <ChartGrid>
      <ChartCard title={tr('deStats')}>
        <StatRow>
          <Stat k={tr('deN')} v={`${nCmp + nRef}`} sub={`/ ${t.total}`} />
          <Stat k={tr('higherIn', { r: ref })} v={nRef} />
          <Stat k={tr('higherIn', { r: cmp })} v={nCmp} />
          <Stat k={tr('tiles')} v={Number.isFinite(t.num('n_tiles')[0]) ? t.num('n_tiles')[0] : '—'} />
        </StatRow>
        <SplitBar parts={[{ label: tr('higherIn', { r: ref }), value: nRef, color: 'var(--c1)' }, { label: tr('higherIn', { r: cmp }), value: nCmp, color: 'var(--c2)' }]} />
      </ChartCard>
      <ChartCard title={tr('topFc')} sub={tr('topFcSub')}>
        <HBars items={top.map(({ f, i }) => ({ label: <>{f} <span className="mut">· {fmtN(mz[i], 4)}</span></>, value: Math.abs(fc[i]), color: colorOf(dir[i]), title: `log2FC ${fmtN(fc[i], 3)}` }))} fmtV={(v) => v.toFixed(2)} />
      </ChartCard>
      <ChartCard wide title={tr('volcano')} sub={tr('volcanoSub')}>
        <VolcanoPlot columns={t.columns} rows={t.rows} reference={ref} comparison={cmp} t={tt} />
      </ChartCard>
      {imgs.length > 0 && viz && (
        <ChartCard wide title={tr('deMaps')} sub={tr('deMapsSub')}>
          <div className="flex flex-wrap gap-4">
            <div className="flex flex-col gap-2" style={{ flex: '1 1 260px', maxWidth: 380 }}>
              <span style={{ fontSize: 12.5 }}><b>{sel.id}</b> <span className="mut">· m/z {sel.mz.toFixed(4)} · {tr('higherIn', { r: sel.label ?? '' })}</span></span>
              <Spatial viz={viz} b64={sel.data} label={sel.id} />
              <Colorbar lo={tr('low')} hi={tr('high')} />
            </div>
            <div style={{ flex: '2 1 360px', minWidth: 0 }}>
              <DecodedGrid viz={viz} size={104} pick={sel.id} onPick={setPick}
                items={imgs.map((im) => ({ key: im.id, b64: im.data, title: `${im.id} · ${im.mz.toFixed(2)}`, accent: colorOf(im.label ?? '') }))} />
            </div>
          </div>
          <Legend items={[{ label: tr('higherIn', { r: ref }), color: 'var(--c1)' }, { label: tr('higherIn', { r: cmp }), color: 'var(--c2)' }]} />
        </ChartCard>
      )}
    </ChartGrid>
  );
}

// ------------------------------------------------------------------ s4

function S4({ runId }: { runId: string }) {
  const { tr } = useTr();
  const { t: pairs, entry } = useTable(runId, 'pseudo_ms2_pairs.tsv');
  const { t: hits } = useTable(runId, 'spectral_hits.tsv');
  const [pick, setPick] = useState<string | undefined>();
  const groups = useMemo(() => {
    if (!pairs) return [];
    const pid = pairs.str('precursor_feature_id'), pmz = pairs.num('precursor_mz'), fmz = pairs.num('fragment_mz'), rho = pairs.num('spearman_rho'), fid = pairs.str('fragment_feature_id');
    const m = new Map<string, { id: string; mz: number; frags: { mz: number; rho: number; id: string }[] }>();
    pid.forEach((id, i) => {
      if (!m.has(id)) m.set(id, { id, mz: pmz[i], frags: [] });
      m.get(id)!.frags.push({ mz: fmz[i], rho: rho[i], id: fid[i] });
    });
    return [...m.values()].sort((a, b) => b.frags.length - a.frags.length);
  }, [pairs]);
  if (!pairs) return <Wait entry={entry} />;
  const g = groups.find((x) => x.id === pick) ?? groups[0];
  const nHits = hits?.total ?? 0;
  const score = hits?.has('entropy_S') ? hits.num('entropy_S') : [];
  const hitTop = hits && nHits ? hits.str('candidate_name').map((n, i) => ({ n: n || hits.str('metabolite_name')[i], s: score[i], f: hits.str('anchor_feature_id')[i] })).sort((a, b) => b.s - a.s).slice(0, 10) : [];
  return (
    <ChartGrid>
      <ChartCard title={tr('ms2Stats')}>
        <StatRow>
          <Stat k={tr('precursors')} v={groups.length} />
          <Stat k={tr('pairs')} v={pairs.total.toLocaleString()} />
          <Stat k={tr('perPrec')} v={groups.length ? (pairs.rows.length / groups.length).toFixed(1) : '—'} />
          <Stat k={tr('hits')} v={nHits} />
        </StatRow>
      </ChartCard>
      <ChartCard title={tr('fragsPer')} sub={tr('fragsPerSub')}>
        <HBars items={groups.slice(0, 12).map((x) => ({ label: <>{x.id} <span className="mut">· {fmtN(x.mz, 4)}</span></>, value: x.frags.length }))} />
      </ChartCard>
      {g && (
        <ChartCard wide title={tr('pseudo')} sub={tr('pseudoSub')}
          action={<select className="fld" style={{ width: 190, height: 28 }} value={g.id} onChange={(e) => setPick(e.target.value)} aria-label={tr('precursor')}>
            {groups.map((x) => <option key={x.id} value={x.id}>{`${x.id} · m/z ${fmtN(x.mz, 4)} · ${x.frags.length}`}</option>)}
          </select>}>
          <Sticks mz={g.frags.map((f) => f.mz)} y={g.frags.map((f) => f.rho)} ids={g.frags.map((f) => f.id)} xLabel="m/z" yLabel={tr('axRho')} label={tr('pseudo')}
            mark={{ mz: g.mz, label: `${tr('precursor')} ${g.id}` }} />
        </ChartCard>
      )}
      <ChartCard title={tr('rhoHist')}>
        <Histogram values={pairs.num('spearman_rho')} xLabel={tr('axRho')} yLabel={tr('axCount')} label={tr('rhoHist')} />
      </ChartCard>
      <ChartCard title={tr('hitsTop')} sub={nHits ? tr('hitsTopSub') : undefined}>
        {nHits ? <HBars items={hitTop.map((h) => ({ label: <>{h.n} <span className="mut">· {h.f}</span></>, value: h.s }))} fmtV={(v) => v.toFixed(2)} color="var(--c3)" /> : <Empty>{tr('noHits')}</Empty>}
      </ChartCard>
    </ChartGrid>
  );
}

// ------------------------------------------------------------------ s5

function S5({ runId }: { runId: string }) {
  const { tr } = useTr();
  const { t, entry } = useTable(runId, 'mfc_candidates.tsv');
  if (!t) return <Wait entry={entry} />;
  const kept = t.str('kept').map((v) => v === 'TRUE' || v === 'true');
  const feat = t.str('feature_id');
  const keptFeat = feat.filter((_, i) => kept[i]);
  const per = countBy(keptFeat).map(([, n]) => n);
  const src = countBy(t.str('evidence_source').filter((_, i) => kept[i]));
  const srcLabel = (s: string) => (s === 'ms1_only' ? tr('ms1Only') : s === 'pseudo_ms2_only' || s === 'ms2_only' ? tr('ms2Only') : s === 'both' || s === 'ms1_and_pseudo_ms2' ? tr('both') : s || '—');
  const add = countBy(t.str('best_adduct').filter((_, i) => kept[i]));
  const ppm = t.num('best_ms1_ppm_error').filter((_, i) => kept[i]);
  const reasons = countBy(t.str('filter_reason').filter((r, i) => !kept[i] && r));
  return (
    <ChartGrid>
      <ChartCard title={tr('mfcStats')}>
        <StatRow>
          <Stat k={tr('mfcFeat')} v={new Set(keptFeat).size} />
          <Stat k={tr('kept')} v={keptFeat.length} />
          <Stat k={tr('removed')} v={kept.filter((k) => !k).length} />
          <Stat k={tr('perFeat')} v={Number.isFinite(median(per)) ? median(per) : '—'} />
        </StatRow>
      </ChartCard>
      <ChartCard title={tr('source')} sub={tr('sourceSub')}>
        <SplitBar parts={src.map(([s, n], i) => ({ label: srcLabel(s), value: n, color: catVar(i) }))} />
      </ChartCard>
      <ChartCard title={tr('adducts')} sub={tr('adductsSub')}>
        <HBars items={add.map(([a, n], i) => ({ label: a || '—', value: n, color: catVar(i) }))} />
      </ChartCard>
      <ChartCard title={tr('ppm')} sub={tr('ppmSub')}>
        <Histogram values={ppm} xLabel={tr('axPpm')} yLabel={tr('axCount')} label={tr('ppm')} color="var(--c3)" />
      </ChartCard>
      <ChartCard title={tr('candPer')}>
        <Histogram values={per} bins={Math.min(20, Math.max(5, Math.max(...per, 1)))} xLabel={tr('axCands')} yLabel={tr('axFeat')} label={tr('candPer')} color="var(--c4)" />
      </ChartCard>
      {reasons.length > 0 && (
        <ChartCard title={tr('reasons')}>
          <HBars items={reasons.slice(0, 8).map(([r, n]) => ({ label: r, value: n, color: 'var(--color-dis)' }))} />
        </ChartCard>
      )}
    </ChartGrid>
  );
}

// ------------------------------------------------------------------ s6

interface Evidence {
  cluster_id: string;
  n_members: number;
  representatives?: { feature_id: string; mz: number; direction?: string; candidates?: { name: string; adduct?: string; score?: number }[] }[];
  functional_support?: { classes?: { name: string; feature_coverage?: number }[]; pathways?: { name: string; weighted_support?: number; source?: string }[] };
  cluster_semantics?: { classes?: { label: string; count: number }[] };
}

function ModuleCard({ id, idx, ev, viz, dirs, stab, sil, regions, on, onClick }: { id: string; idx: number; ev: Evidence | null; viz: Viz | null; dirs: string[]; stab: number; sil: number; regions: [string, string]; on: boolean; onClick: () => void }) {
  const { tr, lang } = useTr();
  // cluster_semantics mixes taxonomy levels; prefer HMDB super classes, never the kingdom.
  const semAll = (ev?.cluster_semantics?.classes ?? []).filter((c) => !/^(Organic|Inorganic) compounds$/.test(c.label));
  const semSup = semAll.filter((c) => c.label in SUPER_ZH);
  const sem = semSup.length ? semSup : semAll;
  const semTot = sem.reduce((a, c) => a + c.count, 0) || 1;
  const topSup = sem[0];
  const supName = (l: string) => (lang === 'zh' ? SUPER_ZH[l] ?? l : l.toLowerCase());
  const cls = ev?.functional_support?.classes?.[0]?.name?.split(' > ')[2];
  const paths = (ev?.functional_support?.pathways ?? []).slice(0, 3);
  const [ref, cmp] = regions;
  const nRef = dirs.filter((d) => d === ref).length, nCmp = dirs.filter((d) => d === cmp).length, N = dirs.length;
  const dirText = !N ? tr('dirNone') : Math.max(nRef, nCmp) / N >= 0.7 ? tr('dirMajor', { n: Math.max(nRef, nCmp), N, r: nRef >= nCmp ? ref : cmp }) : tr('dirMixed', { a: `${ref} ${nRef}`, b: `${cmp} ${nCmp}` });
  const sentence = topSup
    ? tr('sentence', { sup: supName(topSup.label), pct: Math.round((topSup.count / semTot) * 100), cls: cls ? tr('clsPart', { c: cls }) : '', dir: dirText, path: paths.length ? tr('pathPart', { p: paths.map((x) => x.name).join(lang === 'zh' ? '、' : ', ') }) : '' })
    : dirText;
  const reps = (ev?.representatives ?? []).map((r) => r.candidates?.[0]?.name).filter(Boolean).slice(0, 4) as string[];
  const map = viz?.modules?.[id]?.data;
  return (
    <div className={`mcard ${on ? 'on' : ''}`} onClick={onClick} style={{ cursor: 'pointer' }}>
      <div className="flex flex-wrap items-center gap-2">
        <span style={{ width: 12, height: 12, borderRadius: '50%', background: catVar(idx), flex: 'none' }} />
        <b style={{ fontSize: 14 }}>{tr('module', { m: id })}</b>
        <span style={{ flex: '1 1 auto' }} />
        <span className="chip">{tr('nFeat', { n: N || ev?.n_members || 0 })}</span>
        {Number.isFinite(stab) && <span className="chip">{tr('stability', { v: stab.toFixed(2) })}</span>}
        {Number.isFinite(sil) && <span className="chip">{tr('sil', { v: sil.toFixed(2) })}</span>}
      </div>
      <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.6, color: 'var(--color-ink-2)' }}>{sentence}</p>
      <div className="flex flex-wrap gap-3.5">
        {map && viz && (
          <div className="flex flex-col gap-1.5" style={{ flex: '1 1 180px', maxWidth: 260 }}>
            <span className="mut" style={{ fontSize: 11.5 }}>{tr('modMap')}</span>
            <Spatial viz={viz} b64={map} label={tr('modMap')} />
            <Colorbar lo={tr('low')} hi={tr('high')} />
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-3" style={{ flex: '1 1 220px' }}>
          {N > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="mut" style={{ fontSize: 11.5 }}>{tr('dirSplit')}</span>
              <SplitBar height={8} parts={[{ label: ref, value: nRef, color: 'var(--c1)' }, { label: cmp, value: nCmp, color: 'var(--c2)' }]} />
            </div>
          )}
          {sem.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="mut" style={{ fontSize: 11.5 }}>{tr('classes')}</span>
              <HBars items={sem.slice(0, 4).map((c) => ({ label: supName(c.label), value: Math.round((c.count / semTot) * 100), color: catVar(idx), title: c.label }))} max={100} fmtV={(v) => `${v}%`} />
            </div>
          )}
        </div>
      </div>
      {(paths.length > 0 || reps.length > 0) && (
        <div className="flex flex-wrap gap-4" style={{ fontSize: 12 }}>
          {paths.length > 0 && (
            <div className="flex min-w-0 flex-col gap-1" style={{ flex: '1 1 200px' }}>
              <span className="mut" style={{ fontSize: 11.5 }}>{tr('pathways')}</span>
              {paths.map((x) => <span key={x.name} className="ell" title={x.name}>{x.name} <span className="mut">· {x.source ?? ''} {Number.isFinite(x.weighted_support) ? x.weighted_support!.toFixed(2) : ''}</span></span>)}
            </div>
          )}
          {reps.length > 0 && (
            <div className="flex min-w-0 flex-col gap-1" style={{ flex: '1 1 200px' }}>
              <span className="mut" style={{ fontSize: 11.5 }}>{tr('reps')}</span>
              {reps.map((n, i) => <span key={i} className="ell" title={n}>{n}</span>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function EvidenceLoader({ runId, ids, children }: { runId: string; ids: string[]; children: (ev: Record<string, Evidence | null>) => ReactNode }) {
  // Fixed-length hook list: one useJson per module id (ids do not change for a run).
  const out: Record<string, Evidence | null> = {};
  for (const id of ids) {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    out[id] = useJson<Evidence>(runId, `evidence/${id}.json`).j;
  }
  return <>{children(out)}</>;
}

function S6({ runId, p, evidenceNames }: { runId: string; p: Project; evidenceNames: string[] }) {
  const { tr } = useTr();
  const { t: ks } = useTable(runId, 'k_selection.tsv');
  const { t: mods, entry } = useTable(runId, 'modules.tsv');
  const { j: viz } = useJson<Viz>(runId, 'viz.json');
  const { t: de } = useTable(p.steps.s3?.lastRun, 'de_features.tsv');
  const [focus, setFocus] = useState<number | null>(null);
  const modIds = useMemo(() => (mods ? [...new Set(mods.str('module'))].sort((a, b) => Number(a) - Number(b)) : []), [mods]);
  if (!mods) return <Wait entry={entry} />;
  const regions: [string, string] = [p.params.s2.reference, p.params.s2.comparison];
  const dirOf = new Map<string, string>();
  if (de) { const f = de.str('feature'), d = de.str('direction'), is = de.str('is_de'); f.forEach((x, i) => is[i] === 'TRUE' && dirOf.set(x, d[i])); }
  const mm = mods.str('module'), mf = mods.str('feature'), pc1 = mods.num('PC1'), pc2 = mods.num('PC2'), st = mods.num('stability'), sl = mods.num('silhouette');
  const gi = (m: string) => modIds.indexOf(m);
  const pts = mf.map((f, i) => ({ id: f, x: pc1[i], y: pc2[i], g: gi(mm[i]), title: `${f} · ${tr('module', { m: mm[i] })}` }));
  const kx = ks ? ks.num('k') : [];
  const kSelected = ks ? kx[ks.str('selected').findIndex((v) => v === 'TRUE')] : undefined;
  const evIds = evidenceNames.map((n) => n.replace('evidence/', '').replace('.json', ''));
  return (
    <ChartGrid min={360}>
      {ks && (
        <ChartCard title={tr('kSel')} sub={tr('kSelSub')}>
          <Lines x={kx} series={[{ name: tr('silhouette'), y: ks.num('silhouette'), color: 'var(--c1)' }, { name: tr('nullMean'), y: ks.num('null_mean'), color: 'var(--color-faint)', dash: true }]}
            xLabel={tr('axK')} yLabel={tr('silhouette')} label={tr('kSel')} mark={kSelected} />
        </ChartCard>
      )}
      <ChartCard title={tr('pca')} sub={tr('pcaSub')}
        action={focus != null ? <button className="btn sm q" onClick={() => setFocus(null)}>{tr('allMods')}</button> : undefined}>
        <Scatter pts={pts} xLabel="PC1" yLabel="PC2" label={tr('pca')} highlight={focus} onPick={(g) => setFocus(g === focus ? null : g)} />
        <Legend items={modIds.map((m, i) => ({ label: `${tr('module', { m })} · ${mm.filter((x) => x === m).length}`, color: catVar(i) }))} />
      </ChartCard>
      <ChartCard wide title={tr('modulesTitle')} note={tr('modNote')}>
        <EvidenceLoader runId={runId} ids={evIds}>
          {(ev) => (
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 420px), 1fr))' }}>
              {modIds.filter((_m, i) => focus == null || i === focus).map((m) => {
                const i = gi(m);
                const members = mf.filter((_, k) => mm[k] === m);
                const first = mm.indexOf(m);
                const sils = sl.filter((_, k) => mm[k] === m && Number.isFinite(sl[k]));
                return (
                  <ModuleCard key={m} id={m} idx={i} ev={ev[m] ?? null} viz={viz} regions={regions}
                    dirs={members.map((f) => dirOf.get(f) ?? '').filter(Boolean)} stab={st[first]} sil={sils.length ? sils.reduce((a, b) => a + b, 0) / sils.length : NaN}
                    on={focus === i} onClick={() => setFocus(focus === i ? null : i)} />
                );
              })}
            </div>
          )}
        </EvidenceLoader>
      </ChartCard>
    </ChartGrid>
  );
}

// ------------------------------------------------------------------ entry

/** Text shown while a chart's data loads (the off-screen export waits for it to go away). */
export const CHART_LOADING = [L.zh.loading, L.en.loading];

/** Content part of a chart's export file name: the text key of its title ("regionMap" -> region_map). */
const TITLE_KEY = new Map<string, string>();
for (const lang of ['en', 'zh'] as const) for (const [k, v] of Object.entries(L[lang])) if (!TITLE_KEY.has(v)) TITLE_KEY.set(v, k);
export const chartSlug = (title: string) => slug(TITLE_KEY.get(title) ?? title, 'figure');

export function StepCharts(props: { step: StepId; runId: string; p: Project; evidenceNames: string[] }) {
  const ctx = useMemo(() => ({ project: props.p.name, step: props.step, slug: chartSlug }), [props.p.name, props.step]);
  return <ChartExportCtx.Provider value={ctx}><StepChartsBody {...props} /></ChartExportCtx.Provider>;
}

function StepChartsBody({ step, runId, p, evidenceNames }: { step: StepId; runId: string; p: Project; evidenceNames: string[] }) {
  switch (step) {
    case 's1': return <S1 runId={runId} />;
    case 's2': return <S2 runId={runId} />;
    case 's3': return <S3 runId={runId} p={p} />;
    case 's4': return <S4 runId={runId} />;
    case 's5': return <S5 runId={runId} />;
    case 's6': return <S6 runId={runId} p={p} evidenceNames={evidenceNames} />;
  }
}

export type { Table };
