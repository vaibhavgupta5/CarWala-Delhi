import { indexed, paint, type Indexed, type MapSource } from './mapPaint';

/** Paints map pictures off the page's thread: first the city, then one picture per message. */
let src: Indexed | null = null;

export interface PaintJob {
  key: string;
  left: number;
  top: number;
  scale: number;
  w: number;
  h: number;
}

self.onmessage = (e: MessageEvent<{ source: MapSource } | PaintJob>) => {
  const m = e.data;
  if ('source' in m) {
    src = indexed(m.source);
    return;
  }
  // Painted on the CPU: the graphics chip has the game to draw.
  const c = new OffscreenCanvas(m.w, m.h);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  for (const _ of paint(g, src!, m.left, m.top, m.scale, m.w, m.h));
  const picture = c.transferToImageBitmap();
  (self as unknown as Worker).postMessage({ key: m.key, picture }, [picture]);
};
