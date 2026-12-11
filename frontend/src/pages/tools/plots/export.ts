// Export helpers shared by the plot components. Exports always use light-theme
// colours on a white background, whatever theme the app is showing.

export const FONT = 'Segoe UI, Helvetica, Arial, sans-serif';

export const LIGHT: Record<string, string> = {
  '--color-pri': '#181c62', '--color-pri-2': '#282d7a', '--color-acc': '#d71440', '--color-ink': '#25262b',
  '--color-ink-2': '#33343a', '--color-ink-3': '#4a4c55', '--color-mute': '#626571', '--color-faint': '#8a8d98',
  '--color-line': '#dcdde4', '--color-line-2': '#ececf5', '--color-line-3': '#f1f1f5', '--color-side': '#f6f6f8',
  '--color-soft': '#f6f6f8', '--color-run': '#3a43b8', '--color-err': '#c9123c', '--color-bg': '#fff',
  '--color-hl': '#ececf5', '--color-hov': '#f1f1f5', '--color-bd': '#dcdde4', '--color-bd2': '#c3c5d0', '--color-dis': '#a3a6b2', '--color-ok': '#1f8a4c',
  '--c1': '#2f6fdb', '--c2': '#d9822b', '--c3': '#2a9d8f', '--c4': '#8e5bd6', '--c5': '#c2452d', '--c6': '#6b8e23', '--c7': '#c0559a', '--c8': '#5c6b7a',
};

/** Replace var(--x) references with concrete light-theme colours. */
export function resolveVars(s: string): string {
  return s.replace(/var\((--[\w-]+)\s*(?:,\s*([^)]+))?\)/g, (_m, n: string, fb?: string) => {
    if (LIGHT[n]) return LIGHT[n];
    const live = typeof document !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue(n).trim() : '';
    return live || fb?.trim() || '#888';
  });
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Serialized children of a live <svg>, without [data-noexport] nodes, CSS vars resolved. */
export function svgInner(el: SVGSVGElement): string {
  const c = el.cloneNode(true) as SVGSVGElement;
  c.querySelectorAll('[data-noexport]').forEach((n) => n.remove());
  const xs = new XMLSerializer();
  return resolveVars(Array.from(c.childNodes).map((n) => xs.serializeToString(n)).join(''));
}

/** Wrap SVG markup into a standalone document with a white background. */
export function svgDoc(w: number, h: number, inner: string): string {
  const W = Math.ceil(w), H = Math.ceil(h);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}"><rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>${inner}</svg>`;
}

/** PNG data URL of a canvas, upscaled by an integer factor with nearest-neighbour sampling. */
export function rasterURL(src: HTMLCanvasElement, k = 1): string {
  if (k <= 1) return src.toDataURL('image/png');
  const c = document.createElement('canvas');
  c.width = src.width * k;
  c.height = src.height * k;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

/** <image> element string for embedding a raster in exported SVG. */
export const svgImage = (href: string, x: number, y: number, w: number, h: number) =>
  `<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none" image-rendering="pixelated" style="image-rendering:pixelated" href="${href}" xlink:href="${href}"/>`;

/** Rasterise an SVG document string to a PNG data URL (white background). */
export function svgToPngDataURL(svg: string, w: number, h: number, scale = 2): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      const ctx = c.getContext('2d');
      if (!ctx) return reject(new Error('2D canvas unavailable'));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('SVG rasterisation failed'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

/** PNG (2x) for an SVG document string produced by svgDoc. */
export function pngFromSvg(svg: string): Promise<string> {
  const w = /width="([\d.]+)"/.exec(svg), h = /height="([\d.]+)"/.exec(svg);
  return svgToPngDataURL(svg, w ? Number(w[1]) : 800, h ? Number(h[1]) : 600, 2);
}

/** File name like "ion_image_20261209-1432.png". */
export function downloadName(base: string, ext: string): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  const b = base.trim().replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || 'plot';
  return `${b}_${stamp}.${ext.replace(/^\./, '')}`;
}

/** RFC 4180 CSV (CRLF line endings, fields quoted when needed, null as empty). */
export function toCSV(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    if (v == null) return '';
    const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : v;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
