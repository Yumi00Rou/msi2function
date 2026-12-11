// Figure export (spec §5.1): turns a rendered result card into a standalone SVG.
// Every chart is drawn as SVG, canvas (spatial maps) or plain HTML (bars,
// legends, stats); this walks the card body and rebuilds it as one SVG:
// SVG charts are copied with their computed styles inlined, canvases become
// <image> elements, HTML boxes become rects and HTML text becomes <text>.
// PNG is the SVG rasterised at the chosen dpi; PDF is made from the SVG in Go.
import { LIGHT, esc, svgDoc, svgToPngDataURL } from '../pages/tools/plots/export';

export interface Captured {
  svg: string;
  w: number;
  h: number;
}

const SVG_PROPS = [
  'fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin',
  'opacity', 'fill-opacity', 'stroke-opacity', 'font-size', 'font-weight', 'font-family', 'text-anchor',
];

const n = (v: number) => String(Math.round(v * 100) / 100);
const px = (v: string) => parseFloat(v) || 0;
const visible = (c: string) => !!c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c);

/** Runs fn with the light-theme palette set on el, so exports never carry dark-mode colours. */
export function withLight<T>(el: HTMLElement, fn: () => T): T {
  const prev = Object.keys(LIGHT).map((k) => [k, el.style.getPropertyValue(k)] as const);
  for (const [k, v] of Object.entries(LIGHT)) el.style.setProperty(k, v);
  try {
    return fn();
  } finally {
    for (const [k, v] of prev) {
      if (v) el.style.setProperty(k, v);
      else el.style.removeProperty(k);
    }
  }
}

/** Applies the light palette permanently (off-screen render hosts). */
export function setLight(el: HTMLElement) {
  for (const [k, v] of Object.entries(LIGHT)) el.style.setProperty(k, v);
}

/** Copy of a live <svg> with computed styles inlined (classes do not survive export). */
function inlineSvg(src: SVGSVGElement, x: number, y: number, w: number, h: number): string {
  const clone = src.cloneNode(true) as SVGSVGElement;
  const a = [src, ...Array.from(src.querySelectorAll('*'))];
  const b = [clone, ...Array.from(clone.querySelectorAll('*'))];
  a.forEach((el, i) => {
    const t = b[i];
    const cs = getComputedStyle(el);
    for (const p of SVG_PROPS) {
      let v = cs.getPropertyValue(p).trim();
      if (!v) continue;
      if (p === 'stroke-width' || p === 'font-size') v = String(px(v));
      t.setAttribute(p, v);
    }
    t.removeAttribute('class');
    t.removeAttribute('style');
  });
  clone.querySelectorAll('title, desc, [data-noexport]').forEach((e) => e.remove());
  const xs = new XMLSerializer();
  const inner = Array.from(clone.childNodes).map((c) => xs.serializeToString(c)).join('')
    .replace(/ xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
  const vb = src.getAttribute('viewBox') ?? `0 0 ${n(w)} ${n(h)}`;
  const par = src.getAttribute('preserveAspectRatio');
  return `<svg x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" viewBox="${esc(vb)}"${par ? ` preserveAspectRatio="${esc(par)}"` : ''} overflow="visible">${inner}</svg>`;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function measure(text: string, font: string): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

/** One SVG <text> per rendered line of an HTML text node. */
function textNode(t: Text, R: DOMRect, out: string[]) {
  const raw = t.data.replace(/\s+/g, ' ');
  if (!raw.trim()) return;
  const el = t.parentElement;
  if (!el) return;
  const cs = getComputedStyle(el);
  if (!visible(cs.color)) return;
  const fs = px(cs.fontSize) || 12;
  const weight = cs.fontWeight;
  const family = cs.fontFamily;
  const font = `${weight} ${fs}px ${family}`;
  const range = document.createRange();
  range.selectNodeContents(t);
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
  if (!rects.length) return;
  // Group characters by line when the text wraps.
  let lines: { text: string; left: number; bottom: number; top: number }[];
  if (rects.length === 1) {
    // Start at the first visible character: a leading space has width on screen.
    const k = t.data.search(/\S/);
    let left = rects[0].left;
    if (k > 0) {
      range.setStart(t, k);
      range.setEnd(t, k + 1);
      left = range.getBoundingClientRect().left;
    }
    lines = [{ text: raw.trim(), left, bottom: rects[0].bottom, top: rects[0].top }];
  } else {
    lines = [];
    let cur: (typeof lines)[number] | null = null;
    for (let i = 0; i < t.data.length; i++) {
      range.setStart(t, i);
      range.setEnd(t, i + 1);
      const r = range.getBoundingClientRect();
      const ch = t.data[i];
      if (!r.width) {
        if (cur && /\s/.test(ch)) cur.text += ' ';
        continue;
      }
      if (!cur || Math.abs(r.top - cur.top) > fs * 0.5) {
        cur = { text: '', left: r.left, bottom: r.bottom, top: r.top };
        lines.push(cur);
      }
      if (!cur.text.trim()) cur.left = r.left; // first visible character of the line
      cur.text += /\s/.test(ch) ? ' ' : ch;
      cur.bottom = Math.max(cur.bottom, r.bottom);
    }
  }
  // Text cut with an ellipsis on screen is cut the same way in the export.
  const clip = cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1 ? el.getBoundingClientRect() : null;
  for (const l of lines) {
    let s = l.text.trim();
    if (!s) continue;
    if (clip) {
      const room = clip.right - l.left;
      if (measure(s, font) > room) {
        while (s.length > 1 && measure(s + '…', font) > room) s = s.slice(0, -1);
        s += '…';
      }
    }
    const h = l.bottom - l.top;
    const y = l.bottom - R.top - Math.max(0, (h - fs) / 2) - fs * 0.2;
    out.push(`<text x="${n(l.left - R.left)}" y="${n(y)}" font-size="${n(fs)}" font-weight="${esc(weight)}" font-family="${esc(family)}" fill="${esc(cs.color)}" xml:space="preserve">${esc(s)}</text>`);
  }
}

function boxRect(x: number, y: number, w: number, h: number, cs: CSSStyleDeclaration, fill: string, out: string[]) {
  const rx = Math.min(px(cs.borderTopLeftRadius), w / 2, h / 2);
  out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${rx ? ` rx="${n(rx)}"` : ''} fill="${esc(fill)}"/>`);
}

/** Horizontal CSS gradients (colour bars) become thin stripes. */
function gradient(x: number, y: number, w: number, h: number, bg: string, out: string[]) {
  const cols = bg.match(/rgba?\([^)]*\)/g);
  if (!cols || cols.length < 2) return;
  const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const stops = cols.map(parse);
  const N = 48;
  for (let i = 0; i < N; i++) {
    const t = (i / (N - 1)) * (stops.length - 1);
    const a = Math.floor(t), b = Math.min(stops.length - 1, a + 1), f = t - a;
    const c = [0, 1, 2].map((k) => Math.round(stops[a][k] + (stops[b][k] - stops[a][k]) * f));
    out.push(`<rect x="${n(x + (w * i) / N)}" y="${n(y)}" width="${n(w / N + 0.4)}" height="${n(h)}" fill="rgb(${c.join(',')})"/>`);
  }
}

function canvasURL(c: HTMLCanvasElement): string {
  try {
    return c.toDataURL('image/png');
  } catch {
    return '';
  }
}

function imgURL(img: HTMLImageElement): string {
  if (img.src.startsWith('data:')) return img.src;
  try {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')?.drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  } catch {
    return '';
  }
}

function walk(el: Element, R: DOMRect, out: string[]) {
  if (el.hasAttribute('data-noexport')) return;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return;
  const r = el.getBoundingClientRect();
  if (cs.position === 'absolute' && r.width <= 1 && r.height <= 1) return; // sr-only
  const x = r.left - R.left, y = r.top - R.top;
  if (r.width > 0 && r.height > 0 && !(el instanceof SVGElement)) {
    if (visible(cs.backgroundColor)) boxRect(x, y, r.width, r.height, cs, cs.backgroundColor, out);
    if (cs.backgroundImage.includes('gradient')) gradient(x, y, r.width, r.height, cs.backgroundImage, out);
    const sides: [string, string, number, number, number, number][] = [
      ['Top', cs.borderTopColor, x, y, x + r.width, y],
      ['Bottom', cs.borderBottomColor, x, y + r.height, x + r.width, y + r.height],
      ['Left', cs.borderLeftColor, x, y, x, y + r.height],
      ['Right', cs.borderRightColor, x + r.width, y, x + r.width, y + r.height],
    ];
    const uniform = sides.every((s) => px(cs.getPropertyValue(`border-${s[0].toLowerCase()}-width`)) === px(cs.borderTopWidth) && s[1] === cs.borderTopColor);
    const bw = px(cs.borderTopWidth);
    if (uniform && bw > 0 && visible(cs.borderTopColor) && cs.borderTopStyle !== 'none') {
      const rx = Math.min(px(cs.borderTopLeftRadius), r.width / 2, r.height / 2);
      out.push(`<rect x="${n(x + bw / 2)}" y="${n(y + bw / 2)}" width="${n(r.width - bw)}" height="${n(r.height - bw)}"${rx ? ` rx="${n(rx)}"` : ''} fill="none" stroke="${esc(cs.borderTopColor)}" stroke-width="${n(bw)}"/>`);
    } else {
      for (const [side, color, x1, y1, x2, y2] of sides) {
        const w = px(cs.getPropertyValue(`border-${side.toLowerCase()}-width`));
        if (w > 0 && visible(color) && cs.getPropertyValue(`border-${side.toLowerCase()}-style`) !== 'none') {
          out.push(`<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${esc(color)}" stroke-width="${n(w)}"/>`);
        }
      }
    }
  }
  if (el instanceof SVGSVGElement) {
    if (r.width > 0 && r.height > 0) out.push(inlineSvg(el, x, y, r.width, r.height));
    return;
  }
  if (el instanceof HTMLCanvasElement) {
    const url = canvasURL(el);
    if (url) out.push(`<image x="${n(x)}" y="${n(y)}" width="${n(r.width)}" height="${n(r.height)}" preserveAspectRatio="none" style="image-rendering:pixelated" image-rendering="pixelated" href="${url}"/>`);
    return;
  }
  if (el instanceof HTMLImageElement) {
    const url = imgURL(el);
    if (url) out.push(`<image x="${n(x)}" y="${n(y)}" width="${n(r.width)}" height="${n(r.height)}" preserveAspectRatio="xMidYMid meet" href="${url}"/>`);
    return;
  }
  if (el instanceof HTMLSelectElement) {
    const opt = el.selectedOptions[0];
    if (opt) {
      const fs = px(cs.fontSize) || 12;
      out.push(`<text x="${n(x + 8)}" y="${n(y + r.height / 2 + fs * 0.35)}" font-size="${n(fs)}" font-family="${esc(cs.fontFamily)}" fill="${esc(cs.color)}">${esc(opt.text)}</text>`);
    }
    return;
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
  for (const c of Array.from(el.childNodes)) {
    if (c.nodeType === Node.TEXT_NODE) textNode(c as Text, R, out);
    else if (c.nodeType === Node.ELEMENT_NODE) walk(c as Element, R, out);
  }
}

/** Standalone SVG (white background) of an element as rendered right now. */
export function captureElement(el: HTMLElement, pad = 8): Captured {
  return withLight(el, () => {
    const R0 = el.getBoundingClientRect();
    const R = new DOMRect(R0.left - pad, R0.top - pad, R0.width + 2 * pad, R0.height + 2 * pad);
    const out: string[] = [];
    for (const c of Array.from(el.childNodes)) {
      if (c.nodeType === Node.TEXT_NODE) textNode(c as Text, R, out);
      else if (c.nodeType === Node.ELEMENT_NODE) walk(c as Element, R, out);
    }
    const w = Math.ceil(R.width), h = Math.ceil(R.height);
    return { svg: svgDoc(w, h, out.join('')), w, h };
  });
}

/** The body of a result card (`.vc` → `.vcb`). */
export function captureCard(card: HTMLElement): Captured {
  const body = card.querySelector<HTMLElement>('.vcb') ?? card;
  return captureElement(body);
}

/** PNG data URL of a captured figure at dpi (1 CSS px = 1/96 in), with the dpi stored in the file. */
export async function pngAt(c: Captured, dpi: number): Promise<string> {
  const url = await svgToPngDataURL(c.svg, c.w, c.h, dpi / 96);
  return setPngDpi(url, dpi);
}

// ---- pHYs chunk (dpi) for PNG data URLs ----

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Inserts a pHYs chunk after IHDR (canvas PNGs have none). */
export function setPngDpi(dataUrl: string, dpi: number): string {
  const b64 = dataUrl.replace(/^data:[^,]*,/, '');
  const bin = atob(b64);
  const src = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) src[i] = bin.charCodeAt(i);
  const ihdrEnd = 8 + 8 + 13 + 4; // signature + IHDR chunk
  if (src.length < ihdrEnd || String.fromCharCode(...src.slice(12, 16)) !== 'IHDR') return dataUrl;
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  dv.setUint32(8, ppm);
  dv.setUint32(12, ppm);
  chunk[16] = 1;
  dv.setUint32(17, crc32(chunk.subarray(4, 17)));
  const out = new Uint8Array(src.length + 21);
  out.set(src.subarray(0, ihdrEnd), 0);
  out.set(chunk, ihdrEnd);
  out.set(src.subarray(ihdrEnd), ihdrEnd + 21);
  let s = '';
  for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
  return 'data:image/png;base64,' + btoa(s);
}

// ---- file names (same rules as Go internal/exporter/naming.go) ----

export const STEP_FOLDERS: Record<string, string> = {
  s1: '01_import', s2: '02_regions', s3: '03_differences', s4: '04_pseudo_ms2', s5: '05_candidates', s6: '06_modules',
};

export function safeName(s: string, fallback = 'project'): string {
  const out = s.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/_+/g, '_').replace(/^[_-]+|[_-]+$/g, '');
  const r = Array.from(out);
  const cut = r.length > 60 ? r.slice(0, 60).join('').replace(/[_-]+$/, '') : out;
  return cut || fallback;
}

export function slug(s: string, fallback = 'file'): string {
  const i = s.lastIndexOf('.');
  if (i > 0 && s.length - i <= 5) s = s.slice(0, i);
  const out = s
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
    .replace(/_+$/, '');
  return out || fallback;
}

/** <project>_step<NN>_<content>.<ext>, e.g. kidney_neg_step03_volcano.pdf. */
export function fileName(project: string, step: string, content: string, ext: string): string {
  const nn = step.replace(/^s/, '').padStart(2, '0');
  return `${safeName(project)}${step ? `_step${nn}` : ''}_${slug(content)}.${ext.replace(/^\./, '')}`;
}
