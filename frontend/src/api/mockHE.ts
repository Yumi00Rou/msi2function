// Mock of the step-02 H&E registration (Go app_he.go / internal/he) for the in-browser backend.
import type { Affine, ApiError, Backend, DataGrid, HEEdit, HERegistration, HEShape, Project, Pt, Region } from './types';
import { apply, fitAffine, invert, residuals, rms } from '../pages/workflow/he/affine';

interface Deps {
  grid: DataGrid;
  mask: () => boolean[];
  findP: (id: string) => Project | undefined;
  later: <T>(v: T, delay?: number) => Promise<T>;
  fail: (e: ApiError) => Promise<never>;
  ms: (x: number) => number;
  setRegions: (p: Project, regions: Region[], extra: Partial<NonNullable<Project['labels']>>) => void;
}

type HEMethods = Pick<Backend, 'HELoad' | 'HEChooseImage' | 'HESave' | 'HEMsiImage' | 'HEAutoStatus' | 'HEAuto' | 'HECancelAuto' | 'HEImportGeoJSON' | 'HEApply'>;

const err = (message: string, detail: string): ApiError => ({ message, detail });
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

// The "true" registration of the mock section: × 10, rotated 8°, shifted.
const th = (8 * Math.PI) / 180;
const TRUE: Affine = [[10 * Math.cos(th), -10 * Math.sin(th), 110], [10 * Math.sin(th), 10 * Math.cos(th), 40]];
const W = 740, H = 580;

function inRings(u: number, v: number, rings: Pt[][]) {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if ((r[i][1] > v) !== (r[j][1] > v) && u < ((r[j][0] - r[i][0]) * (v - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
    }
  }
  return inside;
}
function nearPath(u: number, v: number, pts: Pt[], r: number) {
  if (pts.length === 1) return Math.hypot(u - pts[0][0], v - pts[0][1]) <= r;
  for (let k = 1; k < pts.length; k++) {
    const [ax, ay] = pts[k - 1], dx = pts[k][0] - ax, dy = pts[k][1] - ay, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / l2)) : 0;
    if (Math.hypot(u - ax - t * dx, v - ay - t * dy) <= r) return true;
  }
  return false;
}
const contains = (s: HEShape, u: number, v: number) => (s.kind === 'polygon' ? inRings(u, v, s.rings ?? []) : nearPath(u, v, s.points ?? [], s.radius ?? 0));

export function createMockHE(d: Deps): HEMethods {
  const regs = new Map<string, { reg: HERegistration; thumb: string }>();
  let autoTimer = 0;
  let autoReject: ((e: ApiError) => void) | null = null;
  const band = (i: number) => {
    const { width: w, height: h } = d.grid;
    const x = (i % w) / (w - 1) - 0.5, y = Math.floor(i / w) / (h - 1) - 0.5;
    return Math.sqrt((x * x) / 0.25 + (y * y) / 0.23);
  };

  function drawSection(): string {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f7f4f6';
    g.fillRect(0, 0, W, H);
    const mask = d.mask();
    const { width: w } = d.grid;
    g.setTransform(TRUE[0][0], TRUE[1][0], TRUE[0][1], TRUE[1][1], TRUE[0][2], TRUE[1][2]);
    mask.forEach((on, i) => {
      if (!on) return;
      const r = band(i);
      g.fillStyle = r > 0.62 ? '#d98fb8' : r > 0.3 ? '#e7b3cf' : '#c77aa9';
      g.fillRect((i % w) - 0.52, Math.floor(i / w) - 0.52, 1.04, 1.04);
    });
    g.setTransform(1, 0, 0, 1, 0, 0);
    let seed = 7;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    const inv = invert(TRUE)!;
    for (let k = 0; k < 2600; k++) {
      const u = rnd() * W, v = rnd() * H;
      const [x, y] = apply(inv, [u, v]);
      const gx = Math.round(x), gy = Math.round(y);
      if (gx < 0 || gy < 0 || gx >= w || gy >= d.grid.height || !mask[gy * w + gx]) continue;
      g.fillStyle = band(gy * w + gx) > 0.3 ? 'rgba(90,40,130,0.75)' : 'rgba(70,30,120,0.85)';
      g.beginPath();
      g.arc(u, v, 1.2 + rnd() * 1.6, 0, Math.PI * 2);
      g.fill();
    }
    return c.toDataURL('image/jpeg', 0.88);
  }

  function finish(reg: HERegistration) {
    const A = reg.mode === 'auto' && reg.auto ? reg.auto.affine : fitAffine(reg.landmarks);
    reg.affine = A;
    reg.rms = A ? rms(residuals(A, reg.landmarks)) : null;
    [reg.tool, reg.toolVersion] = reg.mode === 'auto' && reg.auto ? ['SimpleITK', reg.auto.version] : ['least squares affine (SpatialMetabo)', '0.1.0'];
  }

  return {
    HELoad: (pid) => {
      if (!d.findP(pid)) return d.fail(err('This project no longer exists.', pid));
      const e = regs.get(pid);
      return d.later({ registration: e ? e.reg : null, thumb: e?.thumb ?? '' }, 120);
    },
    HEChooseImage: (pid) => {
      const p = d.findP(pid);
      if (!p?.data) return d.fail(err('Add data in step 01 first.', 'mock: no data'));
      const thumb = drawSection();
      const reg: HERegistration = {
        version: 1,
        image: { original: 'kidney_HE.jpg', name: 'kidney_HE.jpg', width: W, height: H, thumb: 'he_thumb.jpg', thumbWidth: W, thumbHeight: H, thumbScale: 1, reg: 'he_registration.png', regWidth: W, regHeight: H, regScale: 1 },
        grid: { width: d.grid.width, height: d.grid.height, xmin: d.grid.xmin, ymin: d.grid.ymin },
        msiImage: { mz: null }, landmarks: [], mode: 'landmarks', affine: null, rms: null, auto: null, regions: [], shapes: [], geojson: '', tool: '', toolVersion: '',
      };
      regs.set(pid, { reg, thumb });
      return d.later({ registration: reg, thumb }, 400);
    },
    HESave: (pid, edit: HEEdit) => {
      const e = regs.get(pid);
      if (!e) return d.fail(err('Upload an H&E image first.', pid));
      Object.assign(e.reg, clone(edit));
      if (e.reg.mode === 'auto' && !e.reg.auto) e.reg.mode = 'landmarks';
      finish(e.reg);
      return d.later(e.reg, 60);
    },
    HEMsiImage: (pid, mz) => {
      if (!d.findP(pid)) return d.fail(err('This project no longer exists.', pid));
      const values = d.mask().map((on, i) => {
        if (!on) return -1;
        const r = band(i);
        const v = mz == null ? 0.35 + 0.6 * (1 - r) + 0.05 * Math.sin(i) : Math.exp(-((r - 0.45) ** 2) / 0.02);
        return Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
      });
      return d.later({ width: d.grid.width, height: d.grid.height, values, label: mz == null ? 'TIC' : `m/z ${mz.toFixed(4)}` }, 500);
    },
    HEAutoStatus: async () => ({ available: true, python: '3.12.4', simpleitk: '2.5.8' }),
    HEAuto: (pid) =>
      new Promise((resolve, reject) => {
        const e = regs.get(pid);
        if (!e) return reject(err('Upload an H&E image first.', pid));
        autoReject = reject;
        autoTimer = window.setTimeout(() => {
          autoReject = null;
          const n = () => (Math.random() - 0.5) * 0.02;
          const affine: Affine = [[TRUE[0][0] + n(), TRUE[0][1] + n(), TRUE[0][2] + n() * 40], [TRUE[1][0] + n(), TRUE[1][1] + n(), TRUE[1][2] + n() * 40]];
          e.reg.auto = { affine, metric: -0.912, iterations: 143, stop: 'mock', tool: 'SimpleITK', version: '2.5.8', python: '3.12.4', init: !!fitAffine(e.reg.landmarks), msiImage: 'TIC' };
          e.reg.mode = 'auto';
          finish(e.reg);
          resolve(clone(e.reg));
        }, d.ms(1800));
      }),
    HECancelAuto: async () => {
      window.clearTimeout(autoTimer);
      autoReject?.(err('Cancelled.', 'mock: cancelled'));
      autoReject = null;
    },
    HEImportGeoJSON: () => {
      const poly = (x0: number, y0: number, x1: number, y1: number): Pt[] => ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Pt[]).map((q) => apply(TRUE, q));
      return d.later({
        file: 'qupath_annotations.geojson',
        regions: [{ id: 'gj1', name: 'Tumor', color: '#C80000' }, { id: 'gj2', name: 'Stroma', color: '#3C8C3C' }],
        shapes: [
          { id: 'gjs1', region: 'gj1', kind: 'polygon', rings: [poly(8, 8, 26, 22)] },
          { id: 'gjs2', region: 'gj2', kind: 'polygon', rings: [poly(30, 18, 50, 34)] },
        ],
      }, 300);
    },
    HEApply: (pid) => {
      const p = d.findP(pid);
      const e = regs.get(pid);
      if (!p || !e) return d.fail(err('Upload an H&E image first.', pid));
      finish(e.reg);
      const A = e.reg.affine;
      if (!A) return d.fail(err('Not registered yet: place at least 3 landmark pairs or run automatic registration.', 'mock'));
      const counts = new Map<string, number>();
      const { width: w } = d.grid;
      d.mask().forEach((on, i) => {
        if (!on) return;
        const [u, v] = apply(A, [i % w, Math.floor(i / w)]);
        for (let k = e.reg.shapes.length - 1; k >= 0; k--) {
          const s = e.reg.shapes[k];
          if (contains(s, u, v)) {
            counts.set(s.region, (counts.get(s.region) ?? 0) + 1);
            break;
          }
        }
      });
      const regions: Region[] = e.reg.regions.filter((r) => counts.get(r.id)).map((r, i) => ({ name: r.name, pixels: counts.get(r.id)!, labelId: i + 1, color: r.color }));
      if (!regions.length) return d.fail(err('The drawn regions cover no data pixel. Check the registration.', 'mock'));
      d.setRegions(p, regions, { method: 'he', source: `H&E ${e.reg.image?.name} · ${e.reg.mode}` });
      return d.later(p, 300);
    },
  };
}
