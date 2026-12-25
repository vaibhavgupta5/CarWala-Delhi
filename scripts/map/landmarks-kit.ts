import { writeFileSync, mkdirSync } from 'node:fs';
import { type P, add, sub, scale, norm, perp } from './geo.ts';
import { MAT, PROP, type TileWorld, type Tile, type RGB, type V3 } from './mesh.ts';
import { BAND, CELL, vOf, type Band } from '../../src/world/delhi/monumentBands.ts';

/**
 * Building kit for the hero monuments (landmarks.ts, landmarks-heritage.ts): real arched bays
 * (pointed or round arches with jambs, soffits and a recess, framed in marble the Mughal way),
 * dome profiles, chhatris and pinnacles, plus the build-time bookkeeping: triangles per
 * monument, a check that no monument collider stands in a carriageway, and an optional OBJ dump
 * (LANDMARK_OBJ=<dir>) for offline renders.
 *
 * Carving that doesn't show in outline (friezes, calligraphy, brackets, jalis, rows of niches, the
 * ribs and stains of domes) comes from one trim sheet, MAT.carving: `band` lays one of its bands
 * along a wall and `cell` one of its single pictures.
 *
 * The skyline copy of each monument (render-only, always loaded, seen from afar) is built with
 * the far flag: arcades fall back to the flat arcade texture and curves get fewer segments.
 */

export const WHITE: RGB = [1, 1, 1];
export const MARBLE: RGB = [0.96, 0.95, 0.92];
/** Shadowed inside of a recess. */
export const SHADOW: RGB = [0.34, 0.27, 0.24];
/** Gilded copper. */
export const GOLD: RGB = [1, 0.62, 0.16];

// --- Stones ------------------------------------------------------------------------------------
/** Mean colour of the textures that take a tint (sRGB). */
const BASE: Record<number, [number, number, number]> = { [MAT.redstone]: [159, 91, 71], [MAT.marble]: [232, 228, 220], [MAT.carving]: [193, 188, 181], [MAT.oldstone]: [179, 173, 165] };
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** The tint that makes a material come out in a given colour (0xrrggbb, as seen in a photo). */
export const tint = (mat: number, hex: number): RGB => {
  const c = [16, 8, 0].map((b, i) => lin((hex >> b) & 255) / lin(BASE[mat][i]));
  // (Paler than the texture itself: as pale as it goes, in the same hue.)
  const m = Math.max(1, ...c);
  return c.map((v) => v / m) as RGB;
};
/** (Props store their tint as an sRGB colour, meshes as a linear multiplier.) */
const srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/** One building stone: its walls, and the tint that brings carving and merlons to the same colour. */
export interface Stone { mat: number; color: RGB; carve: RGB; merlon: RGB; hex: number }
export const stone = (mat: number, hex: number): Stone => ({ mat, color: tint(mat, hex), carve: tint(MAT.carving, hex), merlon: tint(MAT.oldstone, hex).map(srgb) as RGB, hex });
/** Dholpur red sandstone, white Makrana marble. */
export const RED = stone(MAT.redstone, 0x9f5b47), WHITE_MARBLE = stone(MAT.marble, 0xeae6de);

// --- Far (skyline) copies ----------------------------------------------------------------
const FAR = new WeakSet<TileWorld>();
/** Marks the skyline world: monuments built into it use the simpler far geometry. */
export function markSkyline(w: TileWorld) {
  FAR.add(w);
}
export const isFar = (w: TileWorld) => FAR.has(w);

// --- Local frames -----------------------------------------------------------------------------
/** Local frame: origin c, u axis (unit), v = perp(u). */
export class Frame {
  readonly v: P;
  readonly c: P;
  readonly u: P;
  constructor(c: P, u: P, flipV = false) {
    this.c = c;
    this.u = u;
    this.v = flipV ? scale(perp(u), -1) : perp(u);
  }
  p(u: number, v: number): P {
    return add(this.c, add(scale(this.u, u), scale(this.v, v)));
  }
  /** World direction of a local direction. */
  dir(u: number, v: number): P {
    return norm(add(scale(this.u, u), scale(this.v, v)));
  }
  /** Axis-aligned block in the local frame. */
  block(world: TileWorld, t: Tile, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number, mat: number, collide?: number, color?: RGB, top?: number, noTop = false) {
    const ring = [this.p(u0, v0), this.p(u1, v0), this.p(u1, v1), this.p(u0, v1)];
    world.prism(t, ring, y0, y1, { mat, collide, color, top, uvScale: 0.25, noTop });
  }
}

/** Regular polygon (n sides) of circumradius r around c, first vertex at angle a0. */
export function ngon(c: P, r: number, n: number, a0 = 0): P[] {
  return Array.from({ length: n }, (_, i) => {
    const a = a0 + (i / n) * Math.PI * 2;
    return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r] as P;
  });
}

// --- Arches --------------------------------------------------------------------------------
/**
 * Arch intrados from the left springing over the crown to the right, relative to the arch's
 * centre at springing level: [x, y]. rise = w is a round arch; rise > w a pointed (two-centred)
 * arch, the Islamic form. n points per side.
 */
export function archCurve(w: number, rise: number, n: number): [number, number][] {
  const out: [number, number][] = [];
  if (rise <= w * 1.001) {
    for (let i = 0; i <= 2 * n; i++) {
      const a = Math.PI - (i / (2 * n)) * Math.PI;
      out.push([Math.cos(a) * w, Math.sin(a) * rise]);
    }
    return out;
  }
  // Left arc centred at (c, 0) with radius R, through (-w, 0) and (0, rise).
  const R = (w * w + rise * rise) / (2 * w), c = R - w;
  const a1 = Math.atan2(rise, -c);
  const left: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = Math.PI + (a1 - Math.PI) * (i / n);
    left.push([c + Math.cos(a) * R, Math.sin(a) * R]);
  }
  left[n] = [0, rise];
  for (const p of left) out.push(p);
  for (let i = n - 1; i >= 0; i--) out.push([-left[i][0], left[i][1]]);
  return out;
}

export interface ArchStyle {
  /** Face material and colour. */
  mat: number;
  color?: RGB;
  /** Recess depth (m); 0 = blind panel only. */
  depth: number;
  /** Open right through (a passage): no back wall. */
  through?: boolean;
  /** Back wall colour (the shadowed recess). */
  back?: RGB;
  /** Marble outline round the arch and a rectangular frame (alfiz) round that. */
  frame?: RGB | null;
  /** Rectangular frame too (default true when framed). */
  alfiz?: boolean;
  /** Door or window opening drawn on the back wall: fraction of the opening width. */
  door?: number;
  /** Points per side of the arch curve. */
  n?: number;
  /** Cusps per side: a multifoil arch (Shah Jahan's and the gurdwaras'). */
  cusps?: number;
  /** Flats to a lobe (2; 3 where it is seen large). */
  lobe?: number;
  /** Tint of the carving in the bay (needed by the next three, and by far copies). */
  carve?: RGB;
  /** A carved boss either side over the arch. */
  boss?: 'rosette' | 'star' | 'disc';
  /** Pierced screen in the head of the recess, over the door. */
  jali?: boolean;
  /** Far copies: red sandstone arches outlined in white, or plain niches. */
  far?: Band;
}

/** Points of a cusped arch lying inside the pointed arch (w, rise): k lobes a side of `seg` flats each. */
function cusped(w: number, rise: number, k: number, seg: number): [number, number][] {
  const at = archCurve(w, rise, k * seg), dip = seg > 2 ? 0.93 : 0.92;
  // The lobes lie on the arch and the cusps between them inside it (but for the feet and the crown).
  return at.map(([x, y], i) => { const q = i % seg || i === 0 || i === at.length - 1 || i === k * seg ? 1 : dip; return [x * q, y * q]; });
}

/**
 * One band of the trim sheet along the wall a→b from y0 to y1. `n`: how many times the band's whole
 * width repeats (by default at its natural proportions).
 */
export function band(world: TileWorld, t: Tile, a: P, b: P, o: P, y0: number, y1: number, name: Band, color: RGB = WHITE, n?: number) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), B = BAND[name], [v0, v1] = vOf(name);
  if (L < 0.05) return;
  // (Runs carry on over corners: whole quarters of the band.)
  const u = n ?? Math.max(0.25, Math.round((L * B.r * 4) / (B.m * (y1 - y0))) / 4);
  world.wall(t, a, b, y0, y1, o, { mat: MAT.carving, color, uScale: u / L, v0, vScale: (v1 - v0) / (y1 - y0) });
}

/** A wall in courses from the ground up: [top, band or null for plain stone, repeats?]. */
export type Course = [y1: number, name: Band | null, n?: number, color?: RGB];
export function courses(world: TileWorld, t: Tile, a: P, b: P, o: P, y0: number, rows: Course[], s: Stone) {
  let y = y0;
  for (const [y1, name, n, color] of rows) {
    if (y1 - y > 1e-3) {
      if (name) band(world, t, a, b, o, y, y1, name, color ?? s.carve, n);
      else world.wall(t, a, b, y, y1, o, { mat: s.mat, color: color ?? s.color, uScale: 0.25, vScale: 0.25, v0: y * 0.25 });
    }
    y = y1;
  }
}
/** The same courses round a closed ring (sides that `skip` picks are left out), and its top. */
export function coursed(world: TileWorld, t: Tile, poly: P[], y0: number, rows: Course[], s: Stone, o: { skip?: (out: P) => boolean; noTop?: boolean; top?: number } = {}) {
  for (const [a, b, out] of edges(poly)) if (!o.skip?.(out)) courses(world, t, a, b, out, y0, rows, s);
  if (!o.noTop) world.flat(t, poly, rows[rows.length - 1][0], { mat: o.top ?? s.mat, color: o.top === undefined ? s.color : undefined, uvScale: 0.25 });
}

/** One picture of the sheet's last band, `size` across, centred at p on a wall facing o. `wide`: columns it takes. */
export function cell(world: TileWorld, t: Tile, p: V3, o: P, size: number, name: keyof typeof CELL, color: RGB = WHITE, wide = 1, h = size) {
  const d: P = [-o[1], o[0]], [v0, v1] = vOf('cells'), u0 = CELL[name] / 8 + 0.002, u1 = (CELL[name] + wide) / 8 - 0.002;
  const q = (s: number, y: number): V3 => [p[0] + (d[0] * s * size) / 2, p[1] + (y * h) / 2, p[2] + (d[1] * s * size) / 2];
  // Seen from outside, d runs to the right when it is o turned a quarter clockwise from above.
  const r = o[0] * d[1] - o[1] * d[0] > 0 ? -1 : 1;
  world.face(t, [q(-r, -1), q(r, -1), q(r, 1), q(-r, 1)], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], { mat: MAT.carving, color, normal: [o[0], 0, o[1]] });
}

/** A pole with a flag flying from it (both sides, in three waves). */
export function flag(world: TileWorld, t: Tile, c: P, y: number, h: number, w: number, dir: P, name: 'flag' | 'khanda' = 'flag') {
  world.lathe(t, c[0], c[1], [[0.09, y], [0.05, y + h]], 5, { mat: MAT.marble, color: [0.75, 0.75, 0.75] });
  const [v0, v1] = vOf('cells'), u0 = CELL[name] / 8 + 0.002, du = 1 / 8 - 0.004, n = isFar(world) ? 1 : 4, H = w * 0.66, s = perp(dir);
  const at = (i: number, y2: number): V3 => { const k = i / n, q = Math.sin(k * 5.2) * 0.1 * w * k; return [c[0] + dir[0] * w * k + s[0] * q, y2 - k * k * H * 0.12, c[1] + dir[1] * w * k + s[1] * q]; };
  for (let i = 0; i < n; i++)
    for (const g of [1, -1]) world.face(t, [at(i, y + h - H), at(i + 1, y + h - H), at(i + 1, y + h), at(i, y + h)], [[u0 + (du * i) / n, v0], [u0 + (du * (i + 1)) / n, v0], [u0 + (du * (i + 1)) / n, v1], [u0 + (du * i) / n, v1]], { mat: MAT.carving, normal: [s[0] * g, 0, s[1] * g] });
}

/** Points in a wall's frame: s along a→b, height y, depth into the wall. */
class WallFrame {
  readonly a: P;
  readonly d: P;
  readonly o: P;
  constructor(a: P, b: P, o: P) {
    this.a = a;
    this.d = norm(sub(b, a));
    this.o = o;
  }
  p(s: number, y: number, depth = 0): V3 {
    const q = add(add(this.a, scale(this.d, s)), scale(this.o, -depth));
    return [q[0], y, q[1]];
  }
}

/**
 * A wall a→b (facing `o`) between y0 and y1, divided into `n` equal bays, each with a central
 * arch of half width `w` (fraction of the bay's half width if <= 1... given in metres here),
 * springing at `spring` (absolute height) with the given rise. Render-only: give the mass its
 * collider separately. In far mode the whole wall is one quad of the arcade texture.
 */
export function arcade(world: TileWorld, t: Tile, a: P, b: P, o: P, y0: number, y1: number, n: number, w: number, spring: number, rise: number, st: ArchStyle) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 0.5 || y1 - y0 < 0.3) return;
  if (isFar(world)) {
    band(world, t, a, b, o, y0, y1, st.far ?? 'niche', st.far === 'arcade' ? WHITE : st.carve ?? RED.carve, n / 4);
    return;
  }
  const F = new WallFrame(a, b, o);
  const bw = L / n;
  for (let i = 0; i < n; i++) bay(world, t, F, i * bw, (i + 1) * bw, y0, y1, Math.min(w, bw / 2 - 0.15), spring, rise, st);
}

/** Plain wall quad in a wall frame (s0..s1, y0..y1) at a depth, facing the frame's outward. */
function quad(world: TileWorld, t: Tile, F: WallFrame, s0: number, s1: number, y0: number, y1: number, depth: number, mat: number, color: RGB) {
  if (s1 - s0 < 1e-3 || y1 - y0 < 1e-3) return;
  world.face(t, [F.p(s0, y0, depth), F.p(s1, y0, depth), F.p(s1, y1, depth), F.p(s0, y1, depth)],
    [[s0 * 0.25, y0 * 0.25], [s1 * 0.25, y0 * 0.25], [s1 * 0.25, y1 * 0.25], [s0 * 0.25, y1 * 0.25]], { mat, color, normal: [F.o[0], 0, F.o[1]] });
}

/** One bay s0..s1 of a wall with an arch centred in it. */
function bay(world: TileWorld, t: Tile, F: WallFrame, s0: number, s1: number, y0: number, y1: number, w: number, spring: number, rise: number, st: ArchStyle) {
  const col = st.color ?? WHITE;
  const c = (s0 + s1) / 2;
  const top = Math.min(y1, spring + rise);
  rise = top - spring;
  const n = st.n ?? 5;
  const smooth = archCurve(w, rise, n).map(([x, y]) => [c + x, spring + y] as [number, number]);
  const curve = st.cusps ? cusped(w, rise, st.cusps, st.lobe ?? 2).map(([x, y]) => [c + x, spring + y] as [number, number]) : smooth;
  // Piers either side and the spandrel over the arch.
  quad(world, t, F, s0, c - w, y0, y1, 0, st.mat, col);
  quad(world, t, F, c + w, s1, y0, y1, 0, st.mat, col);
  const up: V3 = [F.o[0], 0, F.o[1]];
  for (let i = 0; i < curve.length - 1; i++) {
    const [xa, ya] = curve[i], [xb, yb] = curve[i + 1];
    if (y1 - Math.max(ya, yb) < 1e-3) continue;
    world.face(t, [F.p(xa, ya), F.p(xb, yb), F.p(xb, y1), F.p(xa, y1)],
      [[xa * 0.25, ya * 0.25], [xb * 0.25, yb * 0.25], [xb * 0.25, y1 * 0.25], [xa * 0.25, y1 * 0.25]], { mat: st.mat, color: col, normal: up });
  }
  const D = st.depth;
  if (D <= 0) {
    // Blind arch: the panel itself, in the recess colour, flush.
    const poly: V3[] = [F.p(c - w, y0, 0.01), F.p(c + w, y0, 0.01), ...curve.slice().reverse().map(([x, y]) => F.p(x, y, 0.01))];
    world.face(t, poly, poly.map((_, i) => [i * 0.1, 0]), { mat: st.mat, color: st.back ?? SHADOW, normal: up });
  } else {
    // Jambs.
    for (const [x, sgn] of [[c - w, 1], [c + w, -1]] as const) {
      world.face(t, [F.p(x, y0, 0), F.p(x, y0, D), F.p(x, spring, D), F.p(x, spring, 0)], [[0, y0 * 0.25], [D * 0.25, y0 * 0.25], [D * 0.25, spring * 0.25], [0, spring * 0.25]],
        { mat: st.mat, color: col, normal: [F.d[0] * sgn, 0, F.d[1] * sgn] });
    }
    // Soffit, facing in and down towards the opening.
    let acc = 0;
    for (let i = 0; i < curve.length - 1; i++) {
      const [xa, ya] = curve[i], [xb, yb] = curve[i + 1];
      const dx = xb - xa, dy = yb - ya, l = Math.hypot(dx, dy) || 1;
      const nx = dy / l, ny = -dx / l;
      world.face(t, [F.p(xa, ya, 0), F.p(xb, yb, 0), F.p(xb, yb, D), F.p(xa, ya, D)], [[acc * 0.25, 0], [(acc + l) * 0.25, 0], [(acc + l) * 0.25, D * 0.25], [acc * 0.25, D * 0.25]],
        { mat: st.mat, color: col, normal: [F.d[0] * nx, ny, F.d[1] * nx] });
      acc += l;
    }
    if (!st.through) {
      // Back wall in shadow, with a darker door or window.
      const back = st.back ?? SHADOW;
      const poly: V3[] = [F.p(c - w, y0, D), F.p(c + w, y0, D), ...curve.slice().reverse().map(([x, y]) => F.p(x, y, D))];
      world.face(t, poly, poly.map((_, i) => [i * 0.1, 0]), { mat: st.mat, color: back, normal: up });
      if (st.door) {
        const dw = w * st.door, dh = y0 + (spring - y0) * 0.75;
        quad(world, t, F, c - dw, c + dw, y0, dh, D - 0.03, st.mat, [back[0] * 0.3, back[1] * 0.3, back[2] * 0.3]);
        // A pierced screen over the door.
        if (st.jali && spring - dh > 0.6) {
          const [v0, v1] = vOf('jali'), jh = Math.min(spring - dh - 0.2, dw * 1.1), jy = dh + 0.15;
          world.face(t, [F.p(c - dw, jy, D - 0.03), F.p(c + dw, jy, D - 0.03), F.p(c + dw, jy + jh, D - 0.03), F.p(c - dw, jy + jh, D - 0.03)], [[0, v0], [0.25, v0], [0.25, v1], [0, v1]], { mat: MAT.carving, color: st.carve ?? WHITE, normal: up });
        }
      }
    }
  }
  // Bosses in the spandrels.
  if (st.boss) {
    const z = Math.min(w * 0.4, rise * 0.42), x = w * 0.9, y = spring + rise * 0.92;
    for (const k of [-1, 1]) if (c + k * x - z / 2 > s0 && c + k * x + z / 2 < s1 && y + z / 2 < y1) cell(world, t, F.p(c + k * x, y, -0.035), F.o, z, st.boss, st.boss === 'star' ? WHITE : st.carve ?? WHITE);
  }
  // Marble outline round the arch, and the rectangular frame round it.
  if (st.frame) {
    const fw = Math.min(0.55, Math.max(0.15, w * 0.1));
    for (let i = 0; i < smooth.length - 1; i++) {
      const [xa, ya] = smooth[i], [xb, yb] = smooth[i + 1];
      const off = (k: number): [number, number] => {
        const p = smooth[k], q = smooth[Math.min(smooth.length - 1, k + 1)], r = smooth[Math.max(0, k - 1)];
        const dx = q[0] - r[0], dy = q[1] - r[1], l = Math.hypot(dx, dy) || 1;
        return [p[0] - (dy / l) * fw, p[1] + (dx / l) * fw];
      };
      const [xc, yc] = off(i + 1), [xd, yd] = off(i);
      if (Math.max(yc, yd) > y1) continue;
      world.face(t, [F.p(xa, ya, -0.03), F.p(xb, yb, -0.03), F.p(xc, yc, -0.03), F.p(xd, yd, -0.03)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.marble, color: st.frame, normal: up });
    }
    if (st.alfiz !== false) {
      const g = fw * 1.6, xl = c - w - g - fw, xr = c + w + g, yt = Math.min(y1 - 0.05, spring + rise + g + fw);
      if (xl > s0 && xr + fw < s1 && yt > spring + rise + g) {
        quad(world, t, F, xl, xl + fw, y0, yt, -0.03, MAT.marble, st.frame);
        quad(world, t, F, xr, xr + fw, y0, yt, -0.03, MAT.marble, st.frame);
        quad(world, t, F, xl + fw, xr, yt - fw, yt, -0.03, MAT.marble, st.frame);
      }
    }
  }
}

/** A single framed arched bay filling the whole wall a→b (a pishtaq or a gateway face). */
export function portal(world: TileWorld, t: Tile, a: P, b: P, o: P, y0: number, y1: number, w: number, spring: number, rise: number, st: ArchStyle) {
  arcade(world, t, a, b, o, y0, y1, 1, w, spring, rise, st);
}

/** Outward normal of edge a→b of a positive (counter-clockwise) ring. */
export const outN = (a: P, b: P): P => norm([b[1] - a[1], -(b[0] - a[0])]);

/**
 * Prism whose walls are drawn only where `keep(i, a, b, out)` says so (the others are built as
 * arcades by the caller), plus the top. Walls-only collider when `collide` is given.
 */
export function prismExcept(world: TileWorld, t: Tile, poly: P[], y0: number, y1: number, keep: (i: number, a: P, b: P, out: P) => boolean, o: { mat: number; color?: RGB; top?: number; collide?: number; noTop?: boolean }) {
  const ring = poly.slice();
  let area = 0;
  for (let i = 0; i < ring.length; i++) area += ring[i][0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * ring[i][1];
  if (area < 0) ring.reverse();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], out = outN(a, b);
    if (keep(i, a, b, out)) world.wall(t, a, b, y0, y1, out, { mat: o.mat, color: o.color, uScale: 0.25, vScale: 0.25, v0: y0 * 0.25 });
  }
  if (!o.noTop) world.flat(t, ring, y1, { mat: o.top ?? o.mat, color: o.color, uvScale: 0.25 });
  if (o.collide !== undefined) world.wallCollider(t, ring, y0, y1, o.collide);
  return ring;
}

/** Each edge of a ring as [a, b, outward] (ring made positive first). */
export function edges(poly: P[]): [P, P, P][] {
  let area = 0;
  for (let i = 0; i < poly.length; i++) area += poly[i][0] * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * poly[i][1];
  const r = area < 0 ? poly.slice().reverse() : poly;
  return r.map((a, i) => [a, r[(i + 1) % r.length], outN(a, r[(i + 1) % r.length])]);
}

/** Sloping chhajja (eave) round a ring at height y, projecting `out` metres, `h` deep. */
export function chhajja(world: TileWorld, t: Tile, poly: P[], y: number, out: number, h: number, mat: number, color: RGB) {
  const n = poly.length;
  const c = poly.reduce((s, p) => add(s, scale(p, 1 / n)), [0, 0] as P);
  const grow = (p: P, k: number): P => {
    const d = sub(p, c), l = Math.hypot(d[0], d[1]) || 1;
    return add(p, scale(d, k / l));
  };
  for (const [a, b, o] of edges(poly)) {
    const a0 = grow(a, out), b0 = grow(b, out);
    world.face(t, [[a0[0], y - h, a0[1]], [b0[0], y - h, b0[1]], [b[0], y, b[1]], [a[0], y, a[1]]], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat, color, normal: [o[0], 0.7, o[1]] });
    world.face(t, [[a0[0], y - h - 0.12, a0[1]], [b0[0], y - h - 0.12, b0[1]], [b0[0], y - h, b0[1]], [a0[0], y - h, a0[1]]], [[0, 0], [1, 0], [1, 0.1], [0, 0.1]], { mat, color, normal: [o[0], 0, o[1]] });
  }
}

/** An eave on brackets: a course of corbels `h` deep under a chhajja. */
export function eave(world: TileWorld, t: Tile, poly: P[], y: number, out: number, h: number, s: Stone, skip?: (o: P) => boolean) {
  if (!isFar(world)) for (const [a, b, o] of edges(poly)) if (!skip?.(o)) band(world, t, add(a, scale(o, 0.12)), add(b, scale(o, 0.12)), o, y - h, y - 0.02, 'bracket', s.carve);
  chhajja(world, t, poly, y, out, Math.min(0.5, out * 0.45), s.mat, s.color);
}

/** Merlons (kanguras) along each edge of a ring at height y (instanced props). */
export function crenellate(world: TileWorld, t: Tile, poly: P[], y: number, step = 1.6, size = 0.45, inset = 0.3, color: RGB = RED.merlon) {
  if (isFar(world)) return;
  for (const [a, b, o] of edges(poly)) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const d = norm(sub(b, a));
    const yaw = Math.atan2(d[0], d[1]) + Math.PI / 2;
    const n = Math.floor(L / step);
    for (let i = 0; i < n; i++) {
      const p = add(add(a, scale(d, (i + 0.5) * (L / n))), scale(o, -inset));
      world.prop(t, PROP.merlon, p[0], y, p[1], yaw, size, size * 1.15, size * 0.4, color);
    }
  }
}

export interface GateSpec {
  F: Frame;
  /** Across the passage (u0 < u1) and along it (v0 inner face, v1 outer face). */
  u0: number; u1: number; v0: number; v1: number;
  y0: number; H: number;
  /** The passage arch (heights absolute). */
  pass: { w: number; spring: number; rise: number };
  /** A pishtaq on the outer face: a deep arched recess with the passage at its back. */
  portal?: { w: number; spring: number; rise: number; depth: number; half: number };
  /** Tiers of blind arched niches beside the pishtaq on the outer face. */
  sideTiers?: number;
  /** The same pishtaq on the inner face too. */
  both?: boolean;
  s: Stone; frame?: RGB | null;
  /** Bay and passage arches: cusps, bosses. */
  arch?: Partial<ArchStyle>;
  /** Courses over the portal's bay, from the bay's top to H (the bay then ends at the first `from`). */
  over?: { from: number; rows: Course[] };
  /** Courses of the walls beside the portal (instead of sideTiers' modelled niches). */
  sides?: Course[];
  collide?: number;
  /** Colliders this far inside the outline (an OSM footprint brushing a carriageway). */
  colInset?: number;
}

/**
 * Gatehouse with a passage you can drive through: piers, a vaulted passage, an optional
 * pishtaq (deep framed arch) on the outer face with blind niches beside it, and a flat roof.
 */
export function gatehouse(world: TileWorld, t: Tile, g: GateSpec) {
  const { F, u0, u1, v0, v1, y0, H, pass } = g;
  const st = { mat: g.s.mat, color: g.s.color, carve: g.s.carve, ...g.arch };
  const plain = { mat: g.s.mat, color: g.s.color };
  const vOut = F.v, vIn = scale(F.v, -1);
  // Passage between the backs of the recesses (or the faces where there is none).
  const dOut = g.portal ? g.portal.depth : 0, dIn = g.portal && g.both ? g.portal.depth : 0;
  const passLen = v1 - dOut - (v0 + dIn);
  const face = (outer: boolean) => {
    const v = outer ? v1 : v0;
    const o = outer ? vOut : vIn;
    // Walking along the face with the face on the left: symmetric about u = 0.
    const at = (u: number, vv = v): P => F.p(outer ? u : -u, vv);
    const P0 = g.portal && (outer || g.both) ? g.portal : null;
    const passDepth = outer ? passLen : 0.02;
    if (!P0) {
      arcade(world, t, at(u0), at(u1), o, y0, H, 1, pass.w, pass.spring, pass.rise, { ...st, depth: passDepth, through: true, frame: g.frame, n: 6 });
      return;
    }
    const half = P0.half;
    const tiers = g.sideTiers ?? 0;
    for (const [a, b] of [[u0, -half], [half, u1]] as const) {
      if (b - a < 0.5) continue;
      const A = at(a), B = at(b);
      if (g.sides) courses(world, t, A, B, o, y0, g.sides, g.s);
      else if (!tiers) world.wall(t, A, B, y0, H, o, { ...plain, uScale: 0.25, vScale: 0.25 });
      else {
        const th = (H - y0) / tiers;
        for (let k = 0; k < tiers; k++) {
          const ya = y0 + k * th, yb = ya + th;
          const nb = Math.max(1, Math.round((b - a) / Math.max(3, th * 0.75)));
          const bw = (b - a) / nb;
          arcade(world, t, A, B, o, ya, yb, nb, bw * 0.3, ya + th * 0.5, th * 0.32, { ...st, depth: 0.6, frame: g.frame, alfiz: false, n: 3 });
        }
      }
    }
    // The pishtaq: a recess open through to the passage behind it.
    const bt = g.over?.from ?? H;
    if (g.over) courses(world, t, at(-half), at(half), o, bt, g.over.rows, g.s);
    portal(world, t, at(-half), at(half), o, y0, bt, P0.w, P0.spring, P0.rise, { ...st, depth: P0.depth, through: true, frame: g.frame, n: 6 });
    // Back of the recess above the springing, and the wall with the passage below it.
    const vb = outer ? v - P0.depth : v + P0.depth;
    const poly: V3[] = archCurve(P0.w, P0.rise, 6).slice().reverse().map(([x, y]) => { const p = at(x, vb); return [p[0], P0.spring + y, p[1]]; });
    world.face(t, poly, poly.map(() => [0, 0] as [number, number]), { ...plain, normal: [o[0], 0, o[1]] });
    arcade(world, t, at(-P0.w, vb), at(P0.w, vb), o, y0, P0.spring, 1, pass.w, pass.spring, pass.rise, { ...st, boss: undefined, cusps: undefined, depth: passDepth, through: true, n: 6 });
  };
  face(true);
  face(false);
  // Side walls and the roof.
  world.wall(t, F.p(u0, v1), F.p(u0, v0), y0, H, scale(F.u, -1), { ...plain, uScale: 0.25, vScale: 0.25 });
  world.wall(t, F.p(u1, v0), F.p(u1, v1), y0, H, F.u, { ...plain, uScale: 0.25, vScale: 0.25 });
  world.flat(t, [F.p(u0, v0), F.p(u1, v0), F.p(u1, v1), F.p(u0, v1)], H, { ...plain, uvScale: 0.25 });
  if (g.collide !== undefined) {
    const pw = g.portal ? Math.min(g.portal.w, pass.w) : pass.w, k = g.colInset ?? 0;
    for (const [a, b] of [[u0 + k, -pw], [pw, u1 - k]]) {
      const [c0, c1, d0, d1] = fitRect(F, a, b, v0 + k, v1 - k, 4);
      if (c1 - c0 > 0.5 && d1 - d0 > 0.5) world.wallCollider(t, [F.p(c0, d0), F.p(c1, d0), F.p(c1, d1), F.p(c0, d1)], y0, H, g.collide);
    }
  }
}

// --- Domes and finials ------------------------------------------------------------------------
export type DomeKind = 'onion' | 'mughal' | 'lodi' | 'chhatri' | 'shallow';
/** Dome profile [radius, height above base] for a base radius r. */
export function domeProfile(kind: DomeKind, r: number): [number, number][] {
  switch (kind) {
    case 'onion': // Shah Jahan's bulbous dome with a waist (Jama Masjid, gurdwaras).
      return [[r * 0.9, 0], [r * 0.92, r * 0.12], [r * 1.05, r * 0.42], [r * 1.05, r * 0.7], [r * 0.9, r * 1.0], [r * 0.6, r * 1.27], [r * 0.3, r * 1.45], [r * 0.12, r * 1.55], [r * 0.04, r * 1.62]];
    case 'mughal': // Humayun's: a stilted hemisphere, barely bulging.
      return [[r, 0], [r * 1.02, r * 0.25], [r * 1.0, r * 0.5], [r * 0.92, r * 0.75], [r * 0.76, r * 1.0], [r * 0.52, r * 1.2], [r * 0.26, r * 1.33], [r * 0.06, r * 1.38]];
    case 'lodi': // Sayyid and Lodi: a plain hemisphere on its drum.
      return [[r, 0], [r * 0.97, r * 0.26], [r * 0.87, r * 0.5], [r * 0.71, r * 0.71], [r * 0.5, r * 0.87], [r * 0.26, r * 0.97], [r * 0.04, r * 1.0]];
    case 'chhatri':
      return [[r * 0.95, 0], [r, r * 0.25], [r * 0.9, r * 0.6], [r * 0.6, r * 0.92], [r * 0.25, r * 1.1], [r * 0.04, r * 1.18]];
    case 'shallow':
      return [[r, 0], [r * 0.9, r * 0.25], [r * 0.6, r * 0.42], [r * 0.04, r * 0.5]];
  }
}

export interface DomeOpts {
  kind: DomeKind;
  mat?: number;
  color?: RGB;
  segs?: number;
  /** Painted skin: marble gores with black ribs, or old blackened plaster (tinted). */
  skin?: 'gores' | 'oldDome';
  /** Number of dark lines round a 'gores' dome (a multiple of 4). */
  ribs?: number;
  /** Modelled ribs (melon dome): two segments each. */
  melon?: number;
  /** A ring of lotus petals at the foot, in this tint. */
  petals?: RGB;
  collide?: number;
  /** Finial: 'kalash' (lotus and pot) or 'gold' (Mughal brass finial), or none. */
  finial?: 'kalash' | 'gold' | null;
  finialColor?: RGB;
}

/** Ribbed surface of revolution: the valleys between the ribs lie deeper and darker. */
function melon(world: TileWorld, t: Tile, c: P, prof: [number, number][], ribs: number, mat: number, color: RGB) {
  const m = t.mesh(mat), n = ribs * 2, dark = color.map((v) => v * 0.5) as RGB, rows: number[][] = [];
  prof.forEach(([r, y], j) => {
    const p = prof[Math.max(0, j - 1)], q = prof[Math.min(prof.length - 1, j + 1)], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    rows.push(Array.from({ length: n + 1 }, (_, i) => {
      const a = (i / n) * Math.PI * 2, k = i % 2 ? 0.94 : 1, nr = (q[1] - p[1]) / l;
      const v: V3 = [c[0] + Math.cos(a) * r * k, y, c[1] + Math.sin(a) * r * k];
      t.grow(v);
      return m.vert(v, [Math.cos(a) * nr, -(q[0] - p[0]) / l, Math.sin(a) * nr], (i / n) * 4, j / 4, i % 2 ? dark : color);
    }));
  });
  for (let j = 0; j < prof.length - 1; j++) for (let i = 0; i < n; i++) m.idx.push(rows[j][i], rows[j + 1][i], rows[j + 1][i + 1], rows[j][i], rows[j + 1][i + 1], rows[j][i + 1]);
}

/** A dome of base radius r at height y; returns the height of its tip. */
export function domeAt(world: TileWorld, t: Tile, c: P, y: number, r: number, o: DomeOpts) {
  const far = isFar(world);
  const prof = domeProfile(o.kind, r).map(([a, b]) => [a, y + b] as [number, number]);
  const mat = o.skin ? MAT.carving : (o.mat ?? MAT.marble), color = o.color ?? MARBLE;
  if (o.melon) melon(world, t, c, prof, far ? Math.min(8, o.melon) : o.melon, mat, color);
  else {
    const segs = Math.max(6, Math.round((o.segs ?? 20) * (far ? 0.5 : 1)));
    world.lathe(t, c[0], c[1], prof, segs, { mat, color, uWraps: o.skin === 'gores' ? (o.ribs ?? 16) / 4 : o.skin ? Math.max(1, Math.round(r / 3)) : Math.max(1, Math.round(r * 1.6)), vRange: o.skin ? vOf(o.skin) : [0, r * 0.4], collide: o.collide });
  }
  if (o.petals && !far) world.lathe(t, c[0], c[1], [[prof[0][0] * 1.02, y - 0.02], [prof[1][0] * 1.05 + 0.04, y + Math.max(0.25, r * 0.12)]], Math.max(8, Math.round((o.segs ?? 20) * 0.8)), { mat: MAT.carving, color: o.petals, uWraps: Math.max(1, Math.round(r * 0.5)), vRange: vOf('lotus') });
  const tip = prof[prof.length - 1][1];
  if (o.finial === null || (far && r < 3)) return tip;
  const fc = o.finialColor ?? GOLD;
  const k = Math.max(0.35, r * 0.12), fs = far || r < 2.5 ? 5 : 8;
  if (o.finial === 'kalash') {
    // Inverted lotus, pot and spike (the Lodi and Sayyid finial, in stone).
    world.lathe(t, c[0], c[1], [[k * 0.9, tip - k * 0.15], [k * 1.1, tip + k * 0.2], [k * 0.3, tip + k * 0.5], [k * 0.7, tip + k * 0.9], [k * 0.25, tip + k * 1.3], [0.01, tip + k * 2.2]], fs, { mat: MAT.marble, color: fc });
    return tip + k * 2.2;
  }
  world.lathe(t, c[0], c[1], [[k * 0.5, tip - k * 0.1], [k * 0.8, tip + k * 0.4], [k * 0.3, tip + k * 0.9], [k * 0.55, tip + k * 1.4], [k * 0.2, tip + k * 1.9], [k * 0.4, tip + k * 2.3], [0.01, tip + k * 3.4]], fs, { mat: MAT.marble, color: fc });
  return tip + k * 3.4;
}

/** Round drum of radius r from y0 to y1 with a moulded rim, or with a carved band round it. */
export function drum(world: TileWorld, t: Tile, c: P, y0: number, y1: number, r: number, mat: number, color: RGB, segs = 20, collide?: number, carved?: { name: Band; color: RGB; n?: number }) {
  const s = isFar(world) ? Math.max(6, segs >> 1) : segs;
  if (carved) {
    const h = (y1 - y0) * 0.62, B = BAND[carved.name];
    world.lathe(t, c[0], c[1], [[r, y0], [r, y0 + h]], s, { mat: MAT.carving, color: carved.color, uWraps: carved.n ?? Math.max(1, Math.round((Math.PI * 2 * r * B.r) / (B.m * h))), vRange: vOf(carved.name) });
    world.lathe(t, c[0], c[1], [[r * 1.06, y0 + h], [r * 1.06, y1 - 0.15], [r * 0.98, y1]], s, { mat, color, uWraps: Math.max(2, Math.round(r)), collide });
    return;
  }
  world.lathe(t, c[0], c[1], [[r, y0], [r, y1 - 0.5], [r * 1.06, y1 - 0.3], [r * 1.06, y1], [r * 0.98, y1]], s, { mat, color, uWraps: Math.max(2, Math.round(r)), collide });
}

/**
 * Chhatri: an open pavilion of `sides` pillars on a base, a chhajja (sloping eave) and a dome.
 * s is the half width. Returns the tip height.
 */
export function kiosk(world: TileWorld, t: Tile, c: P, y: number, s: number, o: { stone?: Stone; dome?: Partial<DomeOpts>; sides?: number; height?: number; rot?: number; domeK?: number } = {}) {
  const S = o.stone ?? RED, st = { mat: S.mat, color: S.color };
  const far = isFar(world);
  const sides = o.sides ?? 4;
  const h = o.height ?? 1.6 * s;
  const rot = o.rot ?? (sides === 4 ? Math.PI / 4 : Math.PI / sides);
  const R = sides === 4 ? s * Math.SQRT2 : s / Math.cos(Math.PI / sides);
  // Base.
  world.prism(t, ngon(c, R * 1.08, sides, rot), y, y + 0.12 * s, { ...st, uvScale: 0.25 });
  const top = y + h - 0.16 * s;
  if (!far) {
    for (const p of ngon(c, R * 0.86, sides, rot)) world.prism(t, ngon(p, 0.11 * s + 0.05, 4, Math.PI / 4), y + 0.12 * s, top, { ...st, uvScale: 0.25, noTop: true });
    // Lintel on brackets.
    for (const [a, b, out] of edges(ngon(c, R * 0.95, sides, rot))) band(world, t, a, b, out, top - 0.1 * s, y + h + 0.05 * s, 'bracket', S.carve, 0.25);
  } else {
    // Far away the open pavilion reads as a dark core under its eave.
    world.prism(t, ngon(c, R * 0.7, sides, rot), y + 0.12 * s, y + h, { mat: S.mat, color: SHADOW, uvScale: 0.25, noTop: true });
  }
  // Chhajja: a sloping eave, wider at the bottom.
  const e0 = ngon(c, R * 1.32, sides, rot), e1 = ngon(c, R * 0.95, sides, rot);
  for (let i = 0; i < sides; i++) {
    const a0 = e0[i], b0 = e0[(i + 1) % sides], a1 = e1[i], b1 = e1[(i + 1) % sides];
    const out = outN(a1, b1);
    world.face(t, [[a0[0], y + h, a0[1]], [b0[0], y + h, b0[1]], [b1[0], y + h + 0.28 * s, b1[1]], [a1[0], y + h + 0.28 * s, a1[1]]], [[0, 0], [1, 0], [1, 0.4], [0, 0.4]], { ...st, normal: [out[0], 0.6, out[1]] });
  }
  world.prism(t, e1, y + h + 0.28 * s, y + h + 0.45 * s, { ...st, uvScale: 0.25 });
  const d = o.dome ?? {};
  return domeAt(world, t, c, y + h + 0.45 * s, R * (o.domeK ?? 0.82), { kind: 'chhatri', segs: sides >= 8 ? 16 : 12, mat: MAT.marble, color: MARBLE, finial: 'gold', ...d });
}

/** A small solid turret with a domelet: the rows of little domes along a parapet. */
export function domelet(world: TileWorld, t: Tile, c: P, y: number, r: number, h: number, s: Stone, dome: RGB = MARBLE) {
  world.prism(t, ngon(c, r * 0.95, 4, Math.PI / 4), y, y + h, { mat: s.mat, color: s.color, uvScale: 0.25, noTop: true });
  world.lathe(t, c[0], c[1], [[r * 1.15, y + h], [r * 0.85, y + h + r * 0.15], [r * 1.02, y + h + r * 0.6], [r * 0.6, y + h + r * 1.2], [r * 0.12, y + h + r * 1.6], [0.01, y + h + r * 2.2]], isFar(world) ? 4 : 7, { mat: MAT.marble, color: dome });
}

/** Slender corner pinnacle (guldasta): a thin shaft with a little bud on top. */
export function guldasta(world: TileWorld, t: Tile, c: P, y0: number, h: number, r: number, { mat, color }: Stone) {
  const segs = isFar(world) ? 4 : 8;
  world.lathe(t, c[0], c[1], [[r, y0], [r * 0.9, y0 + h * 0.8], [r * 1.4, y0 + h * 0.82], [r * 1.5, y0 + h * 0.9], [r * 0.7, y0 + h * 0.97], [0.01, y0 + h]], segs, { mat, color, uWraps: 2 });
}

// --- Keeping clear of the roads -------------------------------------------------------------
let ROADS: NetLike | null = null;
/** The zone's road network, so monuments can keep their colliders off the carriageways. */
export function setLandmarkRoads(net: NetLike) {
  ROADS = net;
}
/** No street-level carriageway within r metres of p? */
export function roadClear(p: P, r = 0.3) {
  if (!ROADS) return true;
  const nr = ROADS.grid.nearest(p, r + 15);
  return !nr || nr.d > nr.item.spec.halfW + r || Math.min(...nr.item.elev) > 4.5;
}
/**
 * Pulls each edge of the rectangle [u0, u1] x [v0, v1] (in frame F) inwards until the whole
 * edge is clear of carriageways, by up to `max` metres. OSM footprints often brush the road.
 */
export function fitRect(F: Frame, u0: number, u1: number, v0: number, v1: number, max = 5, r = 0.3): [number, number, number, number] {
  const b = [u0, u1, v0, v1];
  const clear = (k: number) => {
    const alongU = k >= 2, at = b[k];
    const [a0, a1] = alongU ? [b[0], b[1]] : [b[2], b[3]];
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0)));
    for (let i = 0; i <= n; i++) {
      const s2 = a0 + ((a1 - a0) * i) / n;
      if (!roadClear(alongU ? F.p(s2, at) : F.p(at, s2), r)) return false;
    }
    return true;
  };
  for (let it = 0; it < 4 * max; it++) {
    let moved = false;
    for (let k = 0; k < 4; k++) {
      if (clear(k)) continue;
      const lim = k % 2 === 0 ? Math.abs(b[k] - [u0, u1, v0, v1][k]) < max : Math.abs(b[k] - [u0, u1, v0, v1][k]) < max;
      if (!lim) continue;
      b[k] += k % 2 === 0 ? 0.25 : -0.25;
      moved = true;
    }
    if (!moved) break;
  }
  return [b[0], b[1], b[2], b[3]];
}

// --- Bookkeeping ----------------------------------------------------------------------------
interface Snap { mesh: Map<string, number>; col: Map<string, number> }
function snap(world: TileWorld): Snap {
  const mesh = new Map<string, number>(), col = new Map<string, number>();
  for (const [k, t] of world.tiles) {
    for (const [m, part] of t.meshes) mesh.set(`${k}|${m}`, part.idx.length);
    for (const [s, part] of t.colliders) col.set(`${k}|${s}`, part.idx.length);
  }
  return { mesh, col };
}

interface Rec { name: string; far: boolean; tris: number; colTris: number; colliders: V3[][]; mesh: { mat: number; tri: V3[]; col: RGB }[] }
const records: Rec[] = [];

/**
 * Marks what fn builds as floodlit at night: its texture v is moved up by 64 whole repeats, which tells
 * the monuments' stone from the same stone on ordinary buildings (see floodlight in monumentTextures.ts).
 */
export function floodlit(world: TileWorld, fn: () => void) {
  const mats = [MAT.redstone, MAT.marble, MAT.carving, MAT.oldstone], from = new Map<string, number>();
  for (const [k, t] of world.tiles) for (const m of mats) from.set(`${k}|${m}`, t.meshes.get(m)?.uv.length ?? 0);
  fn();
  for (const [k, t] of world.tiles)
    for (const m of mats) {
      const uv = t.meshes.get(m)?.uv;
      if (uv) for (let i = (from.get(`${k}|${m}`) ?? 0) + 1; i < uv.length; i += 2) uv[i] += 64;
    }
}

/** Runs fn (which builds one monument into world) and records what it added. */
export function measure(world: TileWorld, name: string, fn: () => void) {
  const before = snap(world);
  floodlit(world, fn);
  const rec: Rec = { name, far: isFar(world), tris: 0, colTris: 0, colliders: [], mesh: [] };
  const dump = !!process.env.LANDMARK_OBJ && !rec.far;
  for (const [k, t] of world.tiles) {
    for (const [m, part] of t.meshes) {
      const from = before.mesh.get(`${k}|${m}`) ?? 0;
      rec.tris += (part.idx.length - from) / 3;
      if (dump)
        for (let i = from; i < part.idx.length; i += 3) {
          const tri = [0, 1, 2].map((j) => { const v = part.idx[i + j]; return [part.pos[v * 3], part.pos[v * 3 + 1], part.pos[v * 3 + 2]] as V3; });
          const v0 = part.idx[i];
          rec.mesh.push({ mat: m, tri, col: [part.col[v0 * 3], part.col[v0 * 3 + 1], part.col[v0 * 3 + 2]] });
        }
    }
    for (const [s, part] of t.colliders) {
      const from = before.col.get(`${k}|${s}`) ?? 0;
      rec.colTris += (part.idx.length - from) / 3;
      for (let i = from; i < part.idx.length; i += 3) rec.colliders.push([0, 1, 2].map((j) => { const v = part.idx[i + j]; return [part.pos[v * 3], part.pos[v * 3 + 1], part.pos[v * 3 + 2]] as V3; }));
    }
  }
  records.push(rec);
}

interface NetLike { grid: { nearest(p: P, r: number): { d: number; item: { spec: { halfW: number; name: string }; elev: number[] } } | null } }

/**
 * Prints triangles per monument (near / skyline copy) and checks that no collider of a monument
 * stands in a carriageway at street level. Writes OBJ files when LANDMARK_OBJ is set.
 */
export function landmarkReport(zone: string, net: NetLike) {
  const near = records.filter((r) => !r.far);
  if (!near.length) return;
  const rows: string[] = [];
  for (const r of near) {
    const far = records.find((q) => q.far && q.name === r.name);
    let bad = 0;
    const where = new Set<string>();
    for (const tri of r.colliders) {
      const pts: V3[] = [...tri, [(tri[0][0] + tri[1][0] + tri[2][0]) / 3, (tri[0][1] + tri[1][1] + tri[2][1]) / 3, (tri[0][2] + tri[1][2] + tri[2][2]) / 3]];
      for (let k = 0; k < 3; k++) pts.push([(tri[k][0] + tri[(k + 1) % 3][0]) / 2, (tri[k][1] + tri[(k + 1) % 3][1]) / 2, (tri[k][2] + tri[(k + 1) % 3][2]) / 2]);
      for (const p of pts) {
        if (p[1] > 4) continue;
        const nr = net.grid.nearest([p[0], p[2]], 12);
        if (!nr || nr.d >= nr.item.spec.halfW - 0.3) continue;
        // A flyover passing overhead is no clash.
        if (Math.min(...nr.item.elev) > 4.5) continue;
        bad++;
        where.add(nr.item.spec.name || '(unnamed)');
        if (process.env.LANDMARK_DEBUG) console.log(`      clash ${r.name} at ${p.map((v) => v.toFixed(1)).join(',')} d ${nr.d.toFixed(2)} halfW ${nr.item.spec.halfW} ${nr.item.spec.name}`);
        break;
      }
    }
    rows.push(`    ${r.name.padEnd(34)} ${String(r.tris).padStart(6)} tris near, ${String(far?.tris ?? 0).padStart(5)} far, ${String(r.colTris).padStart(4)} collider tris${bad ? `  !! ${bad} collider tris on roads: ${[...where].slice(0, 4).join(', ')}` : ''}`);
    if (process.env.LANDMARK_OBJ) writeObj(`${process.env.LANDMARK_OBJ}/${zone}-${r.name.replace(/\W+/g, '_')}.obj`, r);
  }
  console.log(`  landmarks (${near.length}):\n${rows.join('\n')}`);
}

function writeObj(file: string, r: Rec) {
  mkdirSync(file.replace(/\/[^/]+$/, ''), { recursive: true });
  const out: string[] = [`# ${r.name}: ${r.tris} triangles`];
  let n = 0;
  for (const m of r.mesh) {
    for (const v of m.tri) out.push(`v ${v[0].toFixed(3)} ${v[1].toFixed(3)} ${v[2].toFixed(3)} ${m.col.map((c) => c.toFixed(3)).join(' ')} ${m.mat}`);
    out.push(`f ${n + 1} ${n + 2} ${n + 3}`);
    n += 3;
  }
  writeFileSync(file, out.join('\n'));
}
