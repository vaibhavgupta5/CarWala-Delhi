import type { RoadGraph } from '../world/delhi/RoadGraph';
import { lineColour } from '../world/delhi/Rail';
import { indexed, paint, type Indexed, type MapSource } from './mapPaint';
import type { PaintJob } from './mapPaint.worker';

/** Pixels per metre of the radar's tiles: the unit every picture is placed in. */
export const SCALE = 1.25;
/** Pixels per metre of each level of tiles, far to near. */
const LEVELS = [0.15625, 0.3125, 0.625, 1.25, 2.5];
export const RADAR_LEVEL = LEVELS.indexOf(SCALE);
/** The whole city in one small picture, always there: what shows until a tile is painted. */
const COARSE = 0.1;
const TILE = 512;
/** Extra pixels round a tile, so turned and scaled ones show no seams. */
const PAD = 2;
/** Tiles kept, over all levels: about 41 MB (and the whole-city picture 10 MB). */
const KEEP = 38;
/** The most tiles one view may take; past it a coarser level is used. */
const VIEW_MAX = 28;

type Picture = CanvasImageSource & { width: number; height: number; close?: () => void };
interface Tile {
  pic: Picture;
  used: number;
}

/** What to paint of a road graph. `land`: where there is ground (the rest of the picture stays clear). */
export function sourceOf(graph: RoadGraph, land: MapSource['land']): MapSource {
  const edges = [...graph.edges].sort((a, b) => a.rank - b.rank);
  const roadN = new Uint16Array(edges.length), roadW = new Float32Array(edges.length);
  const roadRank = new Uint8Array(edges.length), roadPed = new Uint8Array(edges.length);
  const roadXZ = new Float32Array(edges.reduce((n, e) => n + e.xs.length * 2, 0));
  let o = 0;
  edges.forEach((e, i) => {
    roadN[i] = e.xs.length;
    roadW[i] = e.halfW;
    roadRank[i] = Math.max(0, e.rank);
    roadPed[i] = e.pedestrian ? 1 : 0;
    for (let k = 0; k < e.xs.length; k++) {
      roadXZ[o++] = e.xs[k];
      roadXZ[o++] = e.zs[k];
    }
  });
  return {
    bounds: graph.bounds, land, roadN, roadXZ, roadW, roadRank, roadPed,
    houseN: graph.buildingCounts, houseH: graph.buildingHeights, houseXZ: graph.buildingCoords,
    areas: graph.areas.map((a) => ({ k: a.k, pts: Float32Array.from(a.pts) })),
    rails: graph.rails.map((r) => ({ metro: !!r.m, under: (r.y[0] ?? 0) < -1, colour: lineColour(r), pts: Float32Array.from(r.pts) })),
    stations: graph.stations.filter((s) => !s.e).map((s) => ({ x: s.x, z: s.z, metro: !!s.m })),
  };
}

/**
 * The city's map picture, in 512 px tiles at five zoom levels, painted when a view first needs
 * them and dropped when they haven't been looked at for longest. Painting happens in a worker, so
 * driving and panning never wait for it; the whole-city picture stands in until a tile arrives.
 */
export class MapTiles {
  private maxX: number;
  private maxZ: number;
  private w: number;
  private h: number;
  private coarse: Picture | null = null;
  private tiles = new Map<string, Tile>();
  /** Painted, waiting to be shown: a new picture goes to the graphics chip on first use, so one a frame. */
  private landed: { key: string; pic: Picture }[] = [];
  private wants: { key: string; level: number; i: number; j: number; d: number }[] = [];
  private painting = new Set<string>();
  private frame = 0;
  private worker: Worker | null = null;
  /** Without a worker: the picture being painted on the page, a slice at a time. */
  private job: { key: string; gen: Generator<void, void, void>; canvas: HTMLCanvasElement; g: CanvasRenderingContext2D } | null = null;
  private queue: PaintJob[] = [];
  private local: Indexed | null = null;
  private waiting: (() => void)[] = [];

  constructor(graph: RoadGraph, land: MapSource['land']) {
    const [x0, z0, x1, z1] = graph.bounds;
    this.maxX = x1;
    this.maxZ = z1;
    this.w = x1 - x0;
    this.h = z1 - z0;
    const source = sourceOf(graph, land);
    if (typeof OffscreenCanvas !== 'undefined' && typeof OffscreenCanvas.prototype.transferToImageBitmap === 'function') {
      this.worker = new Worker(new URL('./mapPaint.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<{ key: string; picture: ImageBitmap }>) => this.land(e.data.key, e.data.picture);
      this.worker.postMessage({ source });
    } else this.local = indexed(source);
    this.send({ key: 'city', left: x1, top: z1, scale: COARSE, w: Math.ceil(this.w * COARSE), h: Math.ceil(this.h * COARSE) });
  }

  /** The whole-city picture is painted. */
  get ready() {
    return !!this.coarse;
  }
  whenReady() {
    return this.ready ? Promise.resolve() : new Promise<void>((r) => this.waiting.push(r));
  }

  /** Bytes of map pictures held just now. */
  get bytes() {
    let n = this.coarse ? this.coarse.width * this.coarse.height * 4 : 0;
    for (const t of this.tiles.values()) n += t.pic.width * t.pic.height * 4;
    for (const t of this.landed) n += t.pic.width * t.pic.height * 4;
    return n;
  }
  /** Every tile the last view asked for is in (for the checks). */
  get settled() {
    return this.ready && !this.painting.size && !this.landed.length && !this.wants.length;
  }

  private send(job: PaintJob) {
    this.painting.add(job.key);
    if (this.worker) this.worker.postMessage(job);
    else this.queue.push(job);
  }

  private land(key: string, pic: Picture) {
    this.painting.delete(key);
    if (key === 'city') {
      this.coarse = pic;
      for (const f of this.waiting.splice(0)) f();
    } else this.landed.push({ key, pic });
  }

  /** The level to show at `k` device pixels per metre on a view w × h device pixels. */
  levelFor(k: number, w: number, h: number) {
    let l = LEVELS.findIndex((s) => s >= k / 1.3);
    if (l < 0) l = LEVELS.length - 1;
    while (l > 0 && Math.ceil(((w / k) * LEVELS[l]) / TILE + 1) * Math.ceil(((h / k) * LEVELS[l]) / TILE + 1) > VIEW_MAX) l--;
    return l;
  }

  /** Once a drawn frame, before drawing: shows a tile that has landed and sends for the next. */
  begin(budgetMs = 1.5) {
    this.frame++;
    const got = this.landed.shift();
    if (got) {
      this.tiles.set(got.key, { pic: got.pic, used: this.frame });
      while (this.tiles.size > KEEP) {
        let old = '', at = this.frame;
        for (const [k, t] of this.tiles) if (t.used < at) (at = t.used), (old = k);
        if (!old) break;
        this.tiles.get(old)!.pic.close?.();
        this.tiles.delete(old);
      }
    }
    this.wants.sort((a, b) => a.d - b.d);
    for (const q of this.wants) {
      if (this.painting.size + this.landed.length >= 3) break;
      if (this.painting.has(q.key)) continue;
      const s = LEVELS[q.level];
      this.send({ key: q.key, left: this.maxX - (q.i * TILE - PAD) / s, top: this.maxZ - (q.j * TILE - PAD) / s, scale: s, w: TILE + PAD * 2, h: TILE + PAD * 2 });
    }
    this.wants.length = 0;
    if (this.local) this.slice(budgetMs);
  }

  /** Paints on the page for about `budgetMs` (browsers without a worker canvas). */
  slice(budgetMs: number) {
    const t0 = performance.now();
    while (this.local && performance.now() - t0 < budgetMs) {
      if (!this.job) {
        const q = this.queue.shift();
        if (!q) return;
        const canvas = document.createElement('canvas');
        canvas.width = q.w;
        canvas.height = q.h;
        const g = canvas.getContext('2d', { willReadFrequently: true })!;
        this.job = { key: q.key, canvas, g, gen: paint(g, this.local, q.left, q.top, q.scale, q.w, q.h) };
      }
      const { key, gen, canvas, g } = this.job;
      const done = gen.next().done;
      // A canvas draws lazily: reading a pixel keeps each batch's work in its own slice.
      g.getImageData(0, 0, 1, 1);
      if (done) {
        this.job = null;
        this.land(key, canvas);
      }
    }
  }

  /**
   * Draws the picture over the rect (x, y, w, h), all in pixels of the SCALE picture from its top
   * left corner (g's transform takes those to the screen). `ahead`: tiles round it to paint early.
   */
  draw(g: CanvasRenderingContext2D, level: number, x: number, y: number, w: number, h: number, ahead = 0) {
    const r = SCALE / LEVELS[level], T = TILE * r;
    const cols = Math.ceil((this.w * LEVELS[level]) / TILE), rows = Math.ceil((this.h * LEVELS[level]) / TILE);
    const i0 = Math.floor(x / T), i1 = Math.floor((x + w) / T), j0 = Math.floor(y / T), j1 = Math.floor((y + h) / T);
    const cx = (x + w / 2) / T - 0.5, cy = (y + h / 2) / T - 0.5;
    for (let j = Math.max(0, j0 - ahead); j <= Math.min(rows - 1, j1 + ahead); j++)
      for (let i = Math.max(0, i0 - ahead); i <= Math.min(cols - 1, i1 + ahead); i++) {
        const key = `${level}/${i}/${j}`, t = this.tiles.get(key), seen = i >= i0 && i <= i1 && j >= j0 && j <= j1;
        if (t) {
          t.used = this.frame;
          if (seen) g.drawImage(t.pic, i * T - PAD * r, j * T - PAD * r, T + PAD * 2 * r, T + PAD * 2 * r);
          continue;
        }
        if (!this.landed.some((q) => q.key === key)) this.wants.push({ key, level, i, j, d: Math.hypot(i - cx, j - cy) + (seen ? 0 : 50) });
        if (seen) this.standIn(g, level, i, j, T);
      }
  }

  /** A missing tile: the same ground from a coarser tile that is in, or from the whole-city picture. */
  private standIn(g: CanvasRenderingContext2D, level: number, i: number, j: number, T: number) {
    for (let up = 1; up <= level; up++) {
      const n = 1 << up, t = this.tiles.get(`${level - up}/${i >> up}/${j >> up}`);
      if (!t) continue;
      t.used = this.frame;
      const s = TILE / n;
      g.drawImage(t.pic, PAD + (i % n) * s, PAD + (j % n) * s, s, s, i * T, j * T, T, T);
      return;
    }
    const c = this.coarse;
    if (!c) return;
    const k = COARSE / SCALE, sx = i * T * k, sy = j * T * k;
    const sw = Math.min(c.width - sx, T * k), sh = Math.min(c.height - sy, T * k);
    if (sw > 0 && sh > 0) g.drawImage(c, sx, sy, sw, sh, i * T, j * T, sw / k, sh / k);
  }
}
