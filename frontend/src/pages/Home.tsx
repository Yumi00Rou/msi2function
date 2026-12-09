import { ArrowRight, Boxes, Code2, FileStack, FolderPlus, Layers, Microscope, Play, ScanSearch, Upload } from 'lucide-react';
import { STEP_IDS, type Project } from '../api/types';
import { APP_NAME } from '../appName';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { stepNo } from '../components/ui';

export function projectStatus(p: Project): string {
  const s = store.state;
  if (s.job?.projectId === p.id) return 'running';
  const sts = STEP_IDS.map((id) => store.stepStatus(p, id));
  if (sts.includes('failed')) return 'failed';
  if (sts.includes('stale')) return 'stale';
  if (STEP_IDS.every((id) => p.steps[id]?.status === 'done')) return 'done';
  return 'ready';
}

/** Stylised ion image of a tissue section: a pixel grid clipped to the section
 *  outline, two annotated regions and one spectrum. Deterministic (no data). */
function HeroArt() {
  const W = 26, H = 20, S = 14;
  const cells: { x: number; y: number; v: number }[] = [];
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const a = Math.exp(-((i - 8) ** 2 + (j - 8) ** 2) / 30);
      const b = 0.8 * Math.exp(-((i - 18) ** 2 + (j - 12) ** 2) / 22);
      const n = 0.12 * Math.sin(i * 1.7 + j * 0.9) * Math.cos(i * 0.6 - j * 1.3);
      cells.push({ x: i, y: j, v: Math.max(0, Math.min(1, a + b + 0.15 + n)) });
    }
  }
  const ramp = (v: number) => {
    const stops = [[24, 28, 98], [58, 70, 184], [215, 20, 64], [242, 179, 61], [255, 236, 170]];
    const k = v * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(k)), f = k - i;
    const c = stops[i].map((x, n) => Math.round(x + (stops[i + 1][n] - x) * f));
    return `rgb(${c.join(',')})`;
  };
  const tissue = 'M70 26C130 2 236 4 300 30c52 21 74 70 62 124-11 50-50 98-120 116-66 17-150 10-196-34C14 206 6 140 18 96 27 62 40 38 70 26z';
  return (
    <svg viewBox="0 0 420 330" className="hero-art" role="img" aria-label="Ion image of a tissue section">
      <defs>
        <clipPath id="hero-tissue"><path d={tissue} transform="translate(22 14)" /></clipPath>
      </defs>
      <rect x="0" y="0" width="420" height="330" rx="16" fill="#12153f" />
      <g clipPath="url(#hero-tissue)">
        {cells.map((c) => <rect key={`${c.x}-${c.y}`} x={22 + c.x * S} y={14 + c.y * S} width={S - 1} height={S - 1} fill={ramp(c.v)} />)}
      </g>
      <path d={tissue} transform="translate(22 14)" fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth="2" />
      <circle cx="134" cy="128" r="46" fill="none" stroke="#fff" strokeDasharray="5 4" strokeWidth="1.6" />
      <circle cx="274" cy="186" r="40" fill="none" stroke="#b4bbff" strokeDasharray="5 4" strokeWidth="1.6" />
      <text x="134" y="68" fill="#fff" fontSize="12" textAnchor="middle" fontFamily="inherit">ROI A</text>
      <text x="274" y="136" fill="#b4bbff" fontSize="12" textAnchor="middle" fontFamily="inherit">ROI B</text>
      <g transform="translate(250 252)">
        <rect width="150" height="62" rx="8" fill="#fff" fillOpacity=".95" />
        <path d="M10 50h22l4-26 4 26h18l3-14 3 14h20l4-36 4 36h14l3-10 3 10h24" fill="none" stroke="#D71440" strokeWidth="1.8" strokeLinejoin="round" />
        <text x="10" y="14" fontSize="10" fill="#25262b" fontFamily="inherit">m/z 885.55</text>
      </g>
    </svg>
  );
}

/** Overview: what the app is, what it does, how a project runs, what data it reads. */
export function Home() {
  const { s, t } = useApp();
  const caps = [
    { icon: <Microscope />, title: t('capIonT'), desc: t('capIonD') },
    { icon: <ScanSearch />, title: t('capDeT'), desc: t('capDeD') },
    { icon: <Boxes />, title: t('capModT'), desc: t('capModD') },
    { icon: <Code2 />, title: t('capCodeT'), desc: t('capCodeD') },
  ];
  const quick = [
    { icon: <FolderPlus />, title: t('qs1T'), desc: t('qs1D') },
    { icon: <Upload />, title: t('qs2T'), desc: t('qs2D') },
    { icon: <Play />, title: t('qs3T'), desc: t('qs3D') },
  ];
  return (
    <div className="ov-page">
      <section className="hero">
        <div className="min-w-0">
          <div className="eyebrow">{t('heroEb')}</div>
          <h1>{APP_NAME}</h1>
          <p className="tagline">{t('heroTag')}</p>
          <p className="sub">{t('heroSub')}</p>
          <div className="flex flex-wrap gap-2.5" style={{ marginTop: 26 }}>
            <button className="btn p lg" onClick={() => store.go('workflow')}>{t('getStarted')}<ArrowRight /></button>
            <button className="btn lg" onClick={() => store.go('tools')}>{t('tools')}</button>
          </div>
        </div>
        <HeroArt />
      </section>

      <section>
        <div className="eyebrow">{t('capEb')}</div>
        <div className="sec"><h2>{t('capT')}</h2></div>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))' }}>
          {caps.map((c, i) => (
            <div key={c.title} className="tcard static">
              <span className={`tile-ic ${i % 2 ? 'red' : ''}`}>{c.icon}</span>
              <h3>{c.title}</h3>
              <p>{c.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="eyebrow">{t('flowEb')}</div>
        <div className="sec"><h2>{t('flowT')}</h2></div>
        <ol className="flow">
          {STEP_IDS.map((id) => (
            <li key={id}>
              <span className="fn">{stepNo(id)}</span>
              <b>{t(id)}</b>
              <span>{t(`${id}d` as 's1d')}</span>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <div className="eyebrow">{t('dataEb')}</div>
        <div className="sec"><h2>{t('dataT')}</h2></div>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          <div className="tcard static">
            <span className="tile-ic"><FileStack /></span>
            <h3>{t('dataFmtT')}</h3>
            <ul className="dlist">
              <li><b>imzML + ibd</b><span>{t('dataImzml')}</span></li>
              <li><b>CSV</b><span>{t('dataCsv')}</span></li>
              <li><b>TSV</b><span>{t('dataLabels')}</span></li>
            </ul>
          </div>
          <div className="tcard static">
            <span className="tile-ic red"><Layers /></span>
            <h3>{t('dataAcqT')}</h3>
            <ul className="dlist">
              <li><b>MALDI · DESI</b><span>{t('dataInstr')}</span></li>
              <li><b>{t('negMode')}</b><span>[M−H]⁻ · [M+Cl]⁻</span></li>
              <li><b>{t('posMode')}</b><span>[M+H]⁺ · [M+Na]⁺ · [M+K]⁺</span></li>
            </ul>
          </div>
        </div>
      </section>

      <section>
        <div className="eyebrow">{t('qsEb')}</div>
        <div className="sec"><h2>{t('qsT')}</h2></div>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))' }}>
          {quick.map((q, i) => (
            <button key={q.title} className="tcard" onClick={() => (i === 0 ? store.set({ dialog: { kind: 'new' } }) : store.go('workflow'))}>
              <div className="flex w-full items-center justify-between"><span className="tile-ic">{q.icon}</span><span className="qn">{i + 1}</span></div>
              <h3>{q.title}</h3>
              <p>{q.desc}</p>
            </button>
          ))}
        </div>
      </section>

      <footer className="ov-foot">
        <span>{APP_NAME} {s.env?.version ?? ''}</span>
        <span>{t('footBuilt')}</span>
        <button className="tbtn" style={{ fontSize: 13 }} onClick={() => store.go('help')}>{t('help')}</button>
        <button className="tbtn" style={{ fontSize: 13 }} onClick={() => store.go('about')}>{t('about')}</button>
      </footer>
    </div>
  );
}
