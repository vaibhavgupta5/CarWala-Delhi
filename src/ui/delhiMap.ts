/**
 * The maths behind the big map: screen and map coordinates, hit-testing, which labels fit, and how
 * the places are grouped in its list. No DOM (tested by scripts/bigmap-check.ts).
 */
import { AREAS, areaAt, areaRect, type Area } from '../world/zones';

export type Rect = [number, number, number, number];

/** Each area's colour on the map and in its list: the rim colour of its menu palette (style.css). */
export const AREA_COLOUR: Record<string, string> = {
  starter: '#ff4fa3', central: '#3fd0ff', lodhi: '#ffc85a', link: '#b996ff', south: '#7dffcf', highway: '#ff8250', airport: '#d4f25a',
};

/** The hover/click target under a point: the nearest one within its radius plus `slop` px. */
export function pickHit<T extends { x: number; y: number; r: number }>(hits: readonly T[], px: number, py: number, slop = 4): T | null {
  let best: T | null = null, bd = Infinity;
  for (const t of hits) {
    const d = Math.hypot(t.x - px, t.y - py);
    if (d < t.r + slop && d < bd) {
      bd = d;
      best = t;
    }
  }
  return best;
}

/**
 * Screen ↔ map for the big map: the view is centred on (cx, cz), at `k` screen
 * px per metre, north up, and x grows to the west (so it runs right to left on screen).
 */
export interface View {
  cx: number;
  cz: number;
  k: number;
  w: number;
  h: number;
}

export function worldToScreen(v: View, x: number, z: number): [number, number] {
  return [v.w / 2 + (v.cx - x) * v.k, v.h / 2 + (v.cz - z) * v.k];
}

export function screenToWorld(v: View, sx: number, sy: number): [number, number] {
  return [v.cx - (sx - v.w / 2) / v.k, v.cz - (sy - v.h / 2) / v.k];
}

/** The view centre that keeps the world point under (sx, sy) there after zooming to `k`. */
export function zoomAbout(v: View, sx: number, sy: number, k: number): { cx: number; cz: number } {
  const [x, z] = screenToWorld(v, sx, sy);
  return { cx: x + (sx - v.w / 2) / k, cz: z + (sy - v.h / 2) / k };
}

/** The scale (px per metre) and centre that fit `b` into a w × h screen with `pad` px round it. */
export function fit(b: [number, number, number, number], w: number, h: number, pad = 60) {
  const k = Math.min((w - pad * 2) / Math.max(1, b[2] - b[0]), (h - pad * 2) / Math.max(1, b[3] - b[1]));
  return { cx: (b[0] + b[2]) / 2, cz: (b[1] + b[3]) / 2, k };
}

/** The square round `b`: the big map's own shape, whatever parts of it are built. */
export function squareOf(b: Rect): Rect {
  const r = (Math.max(b[2] - b[0], b[3] - b[1]) / 2) * 1.04, x = (b[0] + b[2]) / 2, z = (b[1] + b[3]) / 2;
  return [x - r, z - r, x + r, z + r];
}

/** The middle of the widest open space in `all` that none of `land` covers, and how far it is clear. */
export function openSpace(all: Rect, land: readonly Rect[]) {
  let best = { x: 0, z: 0, r: 0 };
  const step = (all[2] - all[0]) / 60;
  for (let x = all[0]; x <= all[2]; x += step)
    for (let z = all[1]; z <= all[3]; z += step) {
      const r = Math.min(x - all[0], all[2] - x, z - all[1], all[3] - z, ...land.map((l) => toRect(l, x, z)));
      if (r > best.r) best = { x, z, r };
    }
  return best;
}

/** A distance as a driving game shows it: "40 m", "850 m", "1.2 km", "12 km". */
export function fmtDist(m: number) {
  if (!Number.isFinite(m) || m < 0) return '–';
  if (m < 995) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  const km = m / 1000;
  return km < 9.95 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/** Length of a route polyline (x, z pairs) from the point on it nearest (px, pz) to its end. */
export function routeLeft(r: ArrayLike<number>, px: number, pz: number) {
  const n = r.length / 2;
  if (n < 2) return n ? Math.hypot(r[0] - px, r[1] - pz) : 0;
  let bi = 0, bt = 0, bd = Infinity;
  for (let i = 0; i < n - 1; i++) {
    const ax = r[i * 2], az = r[i * 2 + 1], vx = r[i * 2 + 2] - ax, vz = r[i * 2 + 3] - az;
    const l2 = vx * vx + vz * vz || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / l2));
    const d = Math.hypot(ax + vx * t - px, az + vz * t - pz);
    if (d < bd) {
      bd = d;
      bi = i;
      bt = t;
    }
  }
  let len = bd + Math.hypot(r[bi * 2 + 2] - r[bi * 2], r[bi * 2 + 3] - r[bi * 2 + 1]) * (1 - bt);
  for (let i = bi + 1; i < n - 1; i++) len += Math.hypot(r[i * 2 + 2] - r[i * 2], r[i * 2 + 3] - r[i * 2 + 1]);
  return len;
}


// --- Labels that fit ------------------------------------------------------------------------------

/** Keeps labels and icons off each other: the first to ask for a space gets it. */
export class Declutter {
  /** Boxes by 160 px cell, so a whole city's labels are placed in a couple of ms. */
  private cells = new Map<number, number[]>();

  reset() {
    this.cells.clear();
  }
  /** Runs `f` on each cell the box touches, until one returns false. */
  private static each(x0: number, y0: number, x1: number, y1: number, f: (key: number) => boolean) {
    for (let i = Math.floor(x0 / 160); i <= Math.floor(x1 / 160); i++)
      for (let j = Math.floor(y0 / 160); j <= Math.floor(y1 / 160); j++) if (!f(i * 65536 + j)) return false;
    return true;
  }
  /** Is the box (centre x, y, size w × h) clear of everything placed so far? */
  free(x: number, y: number, w: number, h: number) {
    const x0 = x - w / 2, x1 = x + w / 2, y0 = y - h / 2, y1 = y + h / 2;
    return Declutter.each(x0, y0, x1, y1, (key) => {
      const b = this.cells.get(key);
      if (b) for (let i = 0; i < b.length; i += 4) if (x0 < b[i + 2] && x1 > b[i] && y0 < b[i + 3] && y1 > b[i + 1]) return false;
      return true;
    });
  }
  /** Takes the box if it is clear. */
  take(x: number, y: number, w: number, h: number) {
    if (!this.free(x, y, w, h)) return false;
    const x0 = x - w / 2, x1 = x + w / 2, y0 = y - h / 2, y1 = y + h / 2;
    return Declutter.each(x0, y0, x1, y1, (key) => {
      const b = this.cells.get(key);
      if (b) b.push(x0, y0, x1, y1);
      else this.cells.set(key, [x0, y0, x1, y1]);
      return true;
    });
  }
}

export interface StreetLabel {
  name: string;
  x: number;
  z: number;
  /** Screen angle, never upside down. */
  angle: number;
  /** Length of the straight it sits on, metres. */
  len: number;
  rank: number;
}

/** Where to write street names: the middle of each street's longest pieces, well apart. */
export function streetLabels(edges: readonly { xs: ArrayLike<number>; zs: ArrayLike<number>; len: number; rank: number; name: string; pedestrian: boolean }[]) {
  const named = edges.filter((e) => e.name && e.len > 45).sort((a, b) => b.len - a.len);
  const at = new Map<string, StreetLabel[]>();
  for (const e of named) {
    const n = e.xs.length, i = Math.max(1, n >> 1);
    const x = (e.xs[i - 1] + e.xs[i]) / 2, z = (e.zs[i - 1] + e.zs[i]) / 2;
    let list = at.get(e.name);
    if (!list) at.set(e.name, (list = []));
    const gap = e.rank >= 3 ? 900 : 450;
    if (list.some((l) => Math.hypot(l.x - x, l.z - z) < gap)) continue;
    // (x grows to the left of the screen and z up it.)
    let a = Math.atan2(-(e.zs[i] - e.zs[i - 1]), -(e.xs[i] - e.xs[i - 1]));
    if (a > Math.PI / 2) a -= Math.PI;
    else if (a <= -Math.PI / 2) a += Math.PI;
    list.push({ name: e.name, x, z, angle: a, len: e.len, rank: e.rank });
  }
  return [...at.values()].flat().sort((a, b) => b.rank - a.rank || b.len - a.len);
}
/** How far in (px per metre) a street of each rank gets its name. */
export const STREET_K = [1.5, 1.2, 0.75, 0.42, 0.24, 0.2];

// --- The list of places ---------------------------------------------------------------------------

export interface Spot {
  name: string;
  x: number;
  z: number;
  area?: string;
}
export interface PlaceRow {
  /** Index into the spots. */
  i: number;
  name: string;
  dist: number;
}
export interface PlaceGroup {
  area: Area;
  /** From the car to the area's nearest edge (0 inside it). */
  dist: number;
  /** The best-known places (the first few of the area's own order), nearest first; and the rest. */
  main: PlaceRow[];
  more: PlaceRow[];
}

const MAIN = 5;
export const spotArea = (s: Spot) => s.area ?? areaAt(s.x, s.z).id;

/** Metres from a point to a rect (0 inside). */
export const toRect = ([x0, z0, x1, z1]: Rect, x: number, z: number) => Math.hypot(Math.max(0, x0 - x, x - x1), Math.max(0, z0 - z, z - z1));

/** The places by area, nearest area first; each area's best-known places come before the rest. */
export function placeGroups(spots: readonly Spot[], x: number, z: number): PlaceGroup[] {
  const near = (a: PlaceRow, b: PlaceRow) => a.dist - b.dist;
  return AREAS.map((area) => {
    const rows = spots.flatMap((s, i) => (spotArea(s) === area.id ? [{ i, name: s.name, dist: Math.hypot(s.x - x, s.z - z) }] : []));
    // (A "1 more" row would take the space of the place it hides.)
    const cut = rows.length <= MAIN + 1 ? rows.length : MAIN;
    return { area, dist: toRect(areaRect(area.id), x, z), main: rows.slice(0, cut).sort(near), more: rows.slice(cut).sort(near) };
  })
    .filter((g) => g.main.length)
    .sort((a, b) => a.dist - b.dist);
}

export const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '').toLowerCase();

/** Places whose name (or area) has the typed words, best match first, then nearest. */
export function findPlaces(spots: readonly Spot[], typed: string, x: number, z: number, max = 8) {
  const words = plain(typed).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return spots
    .map((s, i) => {
      const name = plain(s.name), area = plain(AREAS.find((a) => a.id === spotArea(s))?.name ?? '');
      if (!words.every((w) => name.includes(w) || area.includes(w))) return null;
      const score = name.startsWith(words[0]) ? 0 : name.includes(` ${words[0]}`) ? 1 : name.includes(words[0]) ? 2 : 3;
      return { i, name: s.name, dist: Math.hypot(s.x - x, s.z - z), score };
    })
    .filter((r) => r !== null)
    .sort((a, b) => a.score - b.score || a.dist - b.dist)
    .slice(0, max);
}
