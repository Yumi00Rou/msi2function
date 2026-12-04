import { useEffect, useRef } from 'react';

/** Draws a single-channel ion image (values 0–1, row-major) on a canvas, greyscale, scaled with pixelated rendering. */
export function IonImage({ data, width, height, scale = 6, label }: { data: Float32Array; width: number; height: number; scale?: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const img = ctx.createImageData(width, height);
    for (let i = 0; i < width * height; i++) {
      const v = data[i];
      const g = Math.round(255 - v * 235); // white background, dark = high intensity
      img.data[i * 4] = g;
      img.data[i * 4 + 1] = g;
      img.data[i * 4 + 2] = g;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [data, width, height]);
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      role="img"
      aria-label={label}
      className="pixelated"
      style={{ width: width * scale, height: height * scale, maxWidth: '100%', border: '1px solid var(--color-line)', borderRadius: 4, imageRendering: 'pixelated' }}
    />
  );
}
