import { type P, add, sub, scale, dot, norm, perp, dist, obb, cleanRing, positive, centroid, pointInPoly, signedArea } from './geo.ts';
import { MAT, SURF, setSeamClip, type TileWorld, type Tile, type RGB, type V3 } from './mesh.ts';
import {
  Frame, ngon, arcade, prismExcept, fitRect, edges, chhajja, crenellate, domeAt, drum, kiosk, guldasta, measure, landmarkReport, isFar,
  band, cell, courses, coursed, gatehouse, roadClear, eave, flag, stone, RED, WHITE_MARBLE, MARBLE, GOLD, WHITE, type Stone, type Course,
} from './landmarks-kit.ts';
import { vOf } from '../../src/world/delhi/monumentBands.ts';

/**
 * More of Delhi's monuments, each rebuilt from its OpenStreetMap footprint to the real
 * building's proportions (instead of the plain extruded block every other building gets):
 *
 * - Gurdwara Bangla Sahib: white marble, cusped arcades, a ribbed gilded dome over its pavilion, gilded
 *   chhatris, the Nishan Sahib. Gurdwara Sis Ganj Sahib: its brown sandstone street front.
 * - Jantar Mantar: the Samrat Yantra (21.3 m gnomon, 34.7 m long, 3 m thick, its stair and the
 *   two scooped quadrants), the two Ram Yantras, the Jai Prakash bowls and the Misra Yantra, in
 *   red ochre plaster with pale trim.
 * - Lodhi Garden and Nizamuddin: the octagonal Sayyid and Lodi tombs (Muhammad Shah, Sikandar
 *   Lodi, Isa Khan: arcaded verandah, sloping corner buttresses, chhatris, 16-sided drum, dome
 *   with lotus finial), Sabz Burj (22 m, glazed dome on a tiled drum, on its roundabout),
 *   Shisha Gumbad and Bara Gumbad (square Lodi tombs) with the Bara Gumbad mosque.
 * - Hauz Khas: Firoz Shah Tughlaq's tomb and the two arcaded wings of the madrasa with their
 *   domed pavilions.
 */

/** The old tombs' stone, each in its own colour (as they stand today, from photographs). */
const SAYYID = stone(MAT.oldstone, 0xb3a48e), LODI = stone(MAT.oldstone, 0xc4b69c), KHAN = stone(MAT.oldstone, 0xa98b66);
const SHISHA = stone(MAT.oldstone, 0xa3988a), BARA = stone(MAT.oldstone, 0xa08d76), FIROZ = stone(MAT.oldstone, 0xc2a37c), MADRASA = stone(MAT.oldstone, 0x94877a), SABZ = stone(MAT.oldstone, 0xcfb896);
const RED_FRAME = stone(MAT.marble, 0x8d4c3a).color;
/** Shadowed inside of a recess, in the same stone. */
const deep = (s: Stone, k = 0.4): RGB => s.color.map((v) => v * k) as RGB;
/** Sis Ganj's brown-red sandstone. */
const SIS = stone(MAT.marble, 0xa67660);
/** Jantar Mantar's red ochre plaster and pale lime. */
const JM_RED: RGB = stone(MAT.carving, 0xbc6850).carve;
const JM_WHITE: RGB = [0.9, 0.86, 0.8];
/** A face of the instruments: limewash, `w` metres along and `h` up. */
const wash = (w: number, h = 1): [number, number][] => { const [a, b] = vOf('limewash'), u = w / 16, v = a + (b - a) * Math.min(1, h); return [[0, a], [u, a], [u, v], [0, v]]; };
const SAFFRON: RGB = [1, 0.55, 0.12];

interface Way { id: number; tags: Record<string, string>; nodes: number[] }
export interface HeritageCtx<W extends Way = Way> {
  zone: string;
  world: TileWorld;
  sky: TileWorld;
  ways: W[];
  ring: (w: W) => P[];
  closed: (w: W) => boolean;
  net: { edges: { pts: P[]; spec: { name: string; halfW: number } }[]; grid: Parameters<typeof landmarkReport>[1]['grid'] };
  occ: { markPoly(poly: P[], margin?: number): void };
  beyondSeam: (p: P) => boolean;
  /** Multipolygon buildings, and the function that joins their outlines. */
  rels?: { id: number; tags: Record<string, string> }[];
  assemble?: (r: never, role: string) => P[][];
  /** Set per monument: the grounds around it (an enclosing named outline), if any. */
  site?: P[];
}

/** No carriageway within r metres of p? */
function roadFree(ctx: HeritageCtx, p: P, r: number) {
  const nr = ctx.net.grid.nearest(p, r + 15);
  return !nr || nr.d > nr.item.spec.halfW + r;
}

/** Box of a footprint as a frame whose +v side faces `toward` (if given). */
function framed(ring: P[], toward?: P) {
  const b = obb(ring);
  const cands: [P, number, number][] = [[b.u, b.hu, b.hv], [perp(b.u), b.hv, b.hu], [scale(b.u, -1), b.hu, b.hv], [scale(perp(b.u), -1), b.hv, b.hu]];
  let best = cands[0];
  if (toward) {
    const d = norm(sub(toward, b.c));
    for (const c of cands) if (dot(perp(c[0]), d) > dot(perp(best[0]), d)) best = c;
  }
  return { F: new Frame(b.c, best[0]), A: best[1], B: best[2], c: b.c };
}
const rect = (F: Frame, u0: number, u1: number, v0: number, v1: number): P[] => [F.p(u0, v0), F.p(u1, v0), F.p(u1, v1), F.p(u0, v1)];

// --- Gurdwaras ---------------------------------------------------------------------------------
const GILT = { mat: MAT.marble, color: GOLD, kind: 'onion' as const };
const CREAM: RGB = [0.5, 0.45, 0.4];

/** Nishan Sahib: the saffron-clad flagpole, its pennant and the khanda on top. */
function nishan(world: TileWorld, t: Tile, p: P, y: number, h: number, dir: P) {
  const segs = isFar(world) ? 5 : 8;
  world.lathe(t, p[0], p[1], [[1.6, y], [1.6, y + 0.8], [0.45, y + 0.8], [0.32, y + h - 4], [0.2, y + h]], segs, { mat: MAT.marble, color: SAFFRON, collide: SURF.kerb });
  world.lathe(t, p[0], p[1], [[0.25, y + h], [0.7, y + h + 0.6], [0.05, y + h + 2.2]], segs, { mat: MAT.marble, color: GOLD });
  flag(world, t, p, y + h - 3.2, 3.2, 3.4, dir, 'khanda');
}

/**
 * Gurdwara Bangla Sahib: white marble on a plinth, two storeys of cusped arches under bracketed eaves,
 * a square pavilion at the centre carrying the ribbed gilded dome on its lotus, gilded domes at the
 * corners of the roof and little ones along the parapet, a golden canopy over the carpeted steps, and
 * the Nishan Sahib out front.
 */
function emitGurdwara(world: TileWorld, ring: P[], ctx: HeritageCtx, toward: P | undefined) {
  const fr = framed(ring, toward), S = WHITE_MARBLE, st = { mat: S.mat, color: S.color, carve: S.carve };
  // Pulled in off any lane the OSM outline brushes.
  const [u0, u1, v0, v1] = fitRect(fr.F, -fr.A, fr.A, -fr.B, fr.B, 12, 0.5);
  const c = fr.F.p((u0 + u1) / 2, (v0 + v1) / 2);
  const F = new Frame(c, fr.F.u);
  const A = (u1 - u0) / 2, B = (v1 - v0) / 2;
  const t = world.tileAt(c[0], c[1]), far = isFar(world);
  const Y = 1.2, tierH = 5.2, H = Y + 2 * tierH;
  F.block(world, t, -A, A, -B, B, 0, Y, S.mat, SURF.kerb, S.color);
  // Steps with the red carpet up them, and the golden canopy (if the street leaves room).
  if (roadFree(ctx, F.p(-A * 0.3, B + 3), 0.3) && roadFree(ctx, F.p(A * 0.3, B + 3), 0.3)) {
    for (let k = 0; k < 4; k++) {
      const y0 = (Y * (k + 1)) / 5;
      F.block(world, t, -A * 0.36, A * 0.36, B, B + 0.6 * (4 - k), 0, y0, S.mat, undefined, S.color);
      F.block(world, t, -1.4, 1.4, B, B + 0.6 * (4 - k) + 0.03, 0, y0 + 0.02, S.mat, undefined, [0.45, 0.03, 0.03]);
    }
    for (const s of [-1, 1]) world.prism(t, ngon(F.p(s * 2, B + 2.2), 0.14, 4, Math.PI / 4), 0, 5, { mat: S.mat, color: GOLD, noTop: true });
    const roof = rect(F, -2.5, 2.5, B - 0.7, B + 2.7);
    chhajja(world, t, roof, 5.5, 0.5, 0.4, S.mat, GOLD);
    world.flat(t, roof, 5, { mat: S.mat, color: GOLD, down: true });
    domeAt(world, t, F.p(0, B + 1), 5.4, 1.2, { ...GILT, melon: 8, finial: 'gold' });
  }
  const body = rect(F, -A + 0.6, A - 0.6, -B + 0.6, B - 0.6);
  world.wallCollider(t, body, Y, H, SURF.kerb);
  for (const [a, b, out] of edges(body)) {
    const L = dist(a, b), n = Math.max(1, Math.round(L / 4.4)), bw = L / n;
    // Ground floor: deep cusped arches. Upper floor: arched windows between carved bands.
    arcade(world, t, a, b, out, Y, Y + tierH - 0.6, n, bw * 0.34, Y + 2.2, 1.6, { ...st, depth: 1.4, back: CREAM, door: 0.6, cusps: 4, boss: 'rosette' });
    band(world, t, a, b, out, Y + tierH - 0.6, Y + tierH, 'bracket', S.carve);
    band(world, t, a, b, out, Y + tierH, Y + tierH + 0.9, 'jali', S.carve);
    band(world, t, a, b, out, Y + tierH + 0.9, H - 0.6, 'window', S.carve, Math.max(1, Math.round(L / 3.4)) / 4);
    band(world, t, a, b, out, H - 0.6, H, 'bracket', S.carve);
  }
  for (let k = 1; k <= 2; k++) chhajja(world, t, body, Y + k * tierH + 0.05, 0.9, 0.35, S.mat, S.color);
  // Parapet with gilded domelets along it and gilded chhatris at the corners.
  coursed(world, t, body, H, [[H + 0.9, 'jali']], S);
  for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) kiosk(world, t, F.p(su * (A - 2.4), sv * (B - 2.4)), H + 0.9, 1.6, { stone: S, sides: 8, height: 2.6, dome: { ...GILT, melon: 10, petals: GOLD } });
  if (!far)
    for (const [a, b, out] of edges(body)) {
      const L = dist(a, b), n = Math.floor(L / 7.5);
      for (let i = 1; i < n; i++) {
        const p = add(add(a, scale(sub(b, a), i / n)), scale(out, -0.4));
        world.prism(t, ngon(p, 0.3, 4, Math.PI / 4), H + 0.9, H + 1.9, { mat: S.mat, color: S.color, uvScale: 0.25 });
        domeAt(world, t, p, H + 1.9, 0.42, { ...GILT, segs: 7, finial: null });
      }
    }
  // Central pavilion, drum and the great gilded dome.
  const a = Math.min(A, B) * 0.46, pc = F.p(0, 0), pav = rect(F, -a, a, -a, a);
  for (const [p, q, out] of edges(pav)) {
    arcade(world, t, p, q, out, H, H + 3.8, 3, (dist(p, q) / 3) * 0.34, H + 1.9, 1.2, { ...st, depth: 0.7, back: CREAM, door: 0.6, cusps: 3 });
    band(world, t, p, q, out, H + 3.8, H + 4.3, 'bracket', S.carve);
  }
  chhajja(world, t, pav, H + 4.35, 0.8, 0.35, S.mat, S.color);
  coursed(world, t, pav, H + 4.3, [[H + 5.1, 'jali']], S);
  for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) kiosk(world, t, F.p(su * (a - 0.9), sv * (a - 0.9)), H + 5.1, 0.85, { stone: S, dome: { ...GILT, segs: 8 } });
  const R = a * 0.72;
  drum(world, t, pc, H + 5.1, H + 7.4, R * 0.92, S.mat, S.color, 24, undefined, { name: 'niche', color: S.carve, n: 3 });
  domeAt(world, t, pc, H + 7.4, R, { ...GILT, melon: 20, petals: GOLD, finial: 'gold' });
  // In the forecourt, clear of the street; failing that, on the roof at a front corner.
  const spots: [P, number][] = [[F.p(A * 0.55, B + 7), 0], [F.p(-A * 0.55, B + 7), 0], [F.p(A + 6, B * 0.5), 0], [F.p(-A - 6, B * 0.5), 0], [F.p(A - 4.5, B - 2.2), H + 0.9]];
  const [fp, fy] = spots.find(([p], i) => i === spots.length - 1 || (roadFree(ctx, p, 2) && !pointInPoly(p, ring) && pointInPoly(p, ctx.site ?? []))) ?? spots[spots.length - 1];
  nishan(world, t, fp, fy, fy ? 18 : 32, F.u);
}

/**
 * Gurdwara Sis Ganj Sahib on Chandni Chowk: a three-storey street front in brown-red sandstone, arched
 * windows in threes between pilasters, bracketed eaves over each floor, jharokha balconies, a darker
 * middle bay with the blue name board, and on the roof white kiosks with ribbed gilded domes either
 * side of the great one.
 */
function emitSisGanj(world: TileWorld, ring: P[], toward: P | undefined) {
  const fr = framed(ring, toward), S = SIS, far = isFar(world);
  const [u0, u1, v0, v1] = fitRect(fr.F, -fr.A + 0.6, fr.A - 0.6, -fr.B + 0.6, fr.B - 0.6, 12, 0.5);
  const F = new Frame(fr.F.p((u0 + u1) / 2, (v0 + v1) / 2), fr.F.u), A = (u1 - u0) / 2, B = (v1 - v0) / 2;
  const t = world.tileAt(F.c[0], F.c[1]);
  const Y = 0.6, f1 = 5.4, f2 = 9.8, f3 = 14.2, W = Math.min(A, 21), cw = 4.4, dark = stone(MAT.marble, 0x7e3d32);
  F.block(world, t, -A, A, -B, B, 0, Y, S.mat, SURF.kerb, S.color);
  world.wallCollider(t, rect(F, -A, A, -B, B), 0, f2, SURF.kerb);
  const o = F.v, vf = B, st = { mat: S.mat, color: S.color, carve: S.carve };
  // Wings two floors high, plain round the back, and the taller main block in front.
  for (const s of [-1, 1]) {
    if (A - W < 2) continue;
    const a = F.p(s > 0 ? A : -W, vf - 1.2), b = F.p(s > 0 ? W : -A, vf - 1.2), n = Math.round((A - W) / 4);
    arcade(world, t, a, b, o, Y, f1 - 0.6, n, 1.4, Y + 2.3, 1.4, { ...st, depth: 1.2, back: deep(S), door: 0.8, cusps: 3 });
    band(world, t, a, b, o, f1 - 0.6, f1, 'bracket', S.carve);
    band(world, t, a, b, o, f1, f2 - 0.5, 'window', S.carve, n / 4);
    band(world, t, a, b, o, f2 - 0.5, f2, 'bracket', S.carve);
  }
  const low = rect(F, -A, A, -B, vf - 1.2);
  prismExcept(world, t, low, Y, f2, (_i, _a, _b, out) => dot(out, o) < 0.7, { mat: S.mat, color: S.color });
  if (A - W >= 2) chhajja(world, t, low, f2, 0.8, 0.3, S.mat, S.color);
  coursed(world, t, low, f2, [[f2 + 0.9, 'jali']], S, { noTop: true });
  const main = rect(F, -W, W, -2, vf);
  prismExcept(world, t, main, f2, f3, (_i, _a, _b, out) => dot(out, o) < 0.7, { mat: S.mat, color: S.color });
  for (const s of [-1, 1]) world.wall(t, F.p(s * W, vf - 1.2), F.p(s * W, vf), Y, f2, scale(F.u, s), { mat: S.mat, color: S.color, uScale: 0.25, vScale: 0.25 });
  // Either side of the middle bay: an arcade below, windows in threes above.
  const nb = Math.max(1, Math.round((W - cw) / 5.5));
  for (const s of [-1, 1]) {
    const a = F.p(s > 0 ? W : -cw, vf), b = F.p(s > 0 ? cw : -W, vf);
    arcade(world, t, a, b, o, Y, f1 - 0.6, nb, 1.9, Y + 2.2, 1.7, { ...st, depth: 1.6, back: deep(S), door: 0.8, cusps: 4, boss: 'rosette' });
    for (const [y0, y1] of [[f1, f2], [f2, f3]]) {
      band(world, t, a, b, o, y0 - 0.6, y0, 'bracket', S.carve);
      band(world, t, a, b, o, y0, y0 + 0.4, 'scroll', S.carve);
      band(world, t, a, b, o, y0 + 0.4, y1 - 0.6, 'window', S.carve, (nb * 3) / 4);
    }
    band(world, t, a, b, o, f3 - 0.6, f3, 'bracket', S.carve);
    // Jharokhas: a balcony with its own little roof on the first floor of every bay.
    for (let i = 0; i < nb; i++) {
      const uc = s * (cw + ((i + 0.5) * (W - cw)) / nb), box = rect(F, uc - 1.15, uc + 1.15, vf, vf + 0.95), back = (q: P) => dot(q, o) < -0.7;
      coursed(world, t, box, f1 - 0.55, [[f1, 'lotus', 0.25], [f1 + 0.95, 'jali', 0.25]], S, { skip: back });
      if (!far) for (const k of [-1, 1]) world.prism(t, ngon(F.p(uc + k, vf + 0.8), 0.13, 4, Math.PI / 4), f1 + 0.95, f1 + 2.9, { mat: S.mat, color: S.color, noTop: true });
      world.flat(t, box, f1 + 2.9, { mat: S.mat, color: deep(S), down: true });
      chhajja(world, t, box, f1 + 3.3, 0.45, 0.35, S.mat, S.color);
      world.lathe(t, F.p(uc, vf + 0.45)[0], F.p(uc, vf + 0.45)[1], [[1.1, f1 + 3.25], [0.95, f1 + 3.7], [0.5, f1 + 4.05], [0.02, f1 + 4.25]], far ? 4 : 8, { mat: S.mat, color: S.color });
    }
  }
  for (const y of [f1, f2, f3]) for (const s of [-1, 1]) chhajja(world, t, rect(F, s > 0 ? cw : -W, s > 0 ? W : -cw, vf - 0.5, vf), y + 0.03, 0.75, 0.3, S.mat, S.color);
  // The middle bay: dark red stone, a tall cusped doorway, the name board, a triple window.
  const m0 = F.p(cw, vf + 0.7), m1 = F.p(-cw, vf + 0.7), dk = { mat: dark.mat, color: dark.color, carve: dark.carve };
  arcade(world, t, m0, m1, o, Y, 7.2, 1, 2.7, Y + 3.1, 2.6, { ...dk, depth: 2, back: [0.25, 0.16, 0.12], door: 0.6, jali: true, cusps: 5, boss: 'rosette', frame: GOLD, alfiz: false });
  world.wall(t, m0, m1, 7.2, 9.6, o, { mat: dark.mat, color: dark.color, uScale: 0.25, vScale: 0.25 });
  { const q = F.p(0, vf + 0.76); cell(world, t, [q[0], 8.4, q[1]], o, 7, 'board', WHITE, 2, 2.1); }
  band(world, t, m0, m1, o, 9.6, 10, 'scroll', dark.carve);
  band(world, t, m0, m1, o, 10, f3 + 0.2, 'window', dark.carve, 0.75);
  band(world, t, m0, m1, o, f3 + 0.2, f3 + 0.8, 'bracket', dark.carve);
  for (const s of [-1, 1]) world.wall(t, F.p(s * cw, vf), F.p(s * cw, vf + 0.7), Y, f3 + 0.8, scale(F.u, s), { mat: dark.mat, color: dark.color, uScale: 0.25, vScale: 0.25 });
  chhajja(world, t, rect(F, -cw, cw, vf - 1.5, vf + 0.7), f3 + 0.85, 0.7, 0.3, S.mat, S.color);
  coursed(world, t, main, f3, [[f3 + 0.95, 'jali']], S);
  // The roof: kiosks in white marble with ribbed gilded domes, the great dome over the shrine.
  const roof = f3 + 0.95, gilt = { ...GILT, melon: 10, petals: GOLD };
  for (const uu of [-W + 2, -W * 0.52, W * 0.52, W - 2]) kiosk(world, t, F.p(uu, vf - 2.2), roof, 1.45, { stone: WHITE_MARBLE, sides: 8, height: 2.6, dome: gilt });
  for (const s of [-1, 1]) kiosk(world, t, F.p(s * (cw - 0.9), vf - 1.4), roof, 0.9, { stone: WHITE_MARBLE, height: 1.9, dome: { ...GILT, melon: 8 } });
  const a = 4.6, pc = F.p(0, vf - a - 3.2), pav = ngon(pc, a / Math.cos(Math.PI / 8), 8, Math.atan2(F.u[1], F.u[0]) + Math.PI / 8);
  for (const [p, q, out] of edges(pav)) arcade(world, t, p, q, out, roof - 0.95, roof + 3.6, 1, 1.2, roof + 1.5, 1.2, { mat: MAT.marble, color: MARBLE, carve: WHITE_MARBLE.carve, depth: 0.7, back: CREAM, door: 0.7, cusps: 3 });
  eave(world, t, pav, roof + 3.7, 0.8, 0.5, WHITE_MARBLE);
  coursed(world, t, pav, roof + 3.6, [[roof + 4.3, 'jali', 0.25]], WHITE_MARBLE);
  drum(world, t, pc, roof + 4.3, roof + 5.6, a * 0.78, MAT.marble, MARBLE, 20, undefined, { name: 'scroll', color: WHITE_MARBLE.carve });
  domeAt(world, t, pc, roof + 5.6, a * 0.84, { ...GILT, melon: 18, petals: GOLD, finial: 'gold' });
  nishan(world, t, F.p(W - 5.5, vf - 4.5), roof, 16, F.u);
}

// --- Jantar Mantar -----------------------------------------------------------------------------
/** The Samrat Yantra: the great sundial. u points north (the gnomon rises to the north). */
function emitSamrat(world: TileWorld, c: P, k = 1) {
  const F = new Frame(c, [0, 1]); // u north, v = perp = east (x is west)
  const t = world.tileAt(c[0], c[1]);
  const L = 34.7 * k, H = 21.3 * k, T = 1.5 * k, y0 = 1.0 * k; // half thickness 1.5 m: 10 ft wall
  const far = isFar(world);
  const hyp = (u: number) => y0 + ((H - y0) * (u + L / 2)) / L;
  // Side faces of the gnomon (triangles, raised 0.5 m above the stair for the parapets).
  for (const s of [1, -1]) {
    const a = F.p(-L / 2, s * T), b = F.p(L / 2, s * T);
    const pts: V3[] = [[a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], H + 0.5 * k, b[1]], [a[0], y0 + 0.5 * k, a[1]]];
    world.face(t, pts, (() => { const [a, b] = vOf('limewash'); return [[0, a], [L / 16, a], [L / 16, b], [0, a + ((b - a) * y0) / H]] as [number, number][]; })(), { mat: MAT.carving, color: JM_RED, normal: [F.v[0] * s, 0, F.v[1] * s] });
  }
  // North face and the south end.
  world.wall(t, F.p(L / 2, -T), F.p(L / 2, T), 0, H + 0.5 * k, F.u, { mat: MAT.carving, color: JM_RED, uScale: 1 / 16, v0: vOf('limewash')[0], vScale: 0.07 / H });
  world.wall(t, F.p(-L / 2, T), F.p(-L / 2, -T), 0, y0 + 0.5 * k, scale(F.u, -1), { mat: MAT.carving, color: JM_RED, uScale: 1 / 16, v0: vOf('limewash')[0], vScale: 0.07 / H });
  // Arched openings through the gnomon's wall, taller to the north.
  if (!far)
    for (const s of [1, -1])
      for (let i = 0; i < 4; i++) {
        const uc = L * (-0.02 + i * 0.135), w = 1.15 * k, h = hyp(uc) * 0.5, y1 = 1.4 * k;
        const at = (x: number, y: number): V3 => { const p = F.p(uc + x * w, s * (T + 0.04)); return [p[0], y, p[1]]; };
        world.face(t, [at(-1, y1), at(1, y1), at(1, h), at(0.7, h + 0.9 * w), at(0, h + 1.5 * w), at(-0.7, h + 0.9 * w), at(-1, h)], [[0, 0], [0.5, 0], [0.5, 1], [0.4, 1.2], [0.25, 1.4], [0.1, 1.2], [0, 1]], { mat: MAT.marble, color: [0.09, 0.05, 0.04], normal: [F.v[0] * s, 0, F.v[1] * s] });
      }
  // Parapets each side of the stair, white along the top (the graduated edge).
  const pw = 0.3 * k;
  for (const s of [1, -1]) {
    const v0 = s * (T - pw), v1 = s * T;
    const q = (u: number, v: number, dy: number): V3 => { const p = F.p(u, v); return [p[0], hyp(u) + dy, p[1]]; };
    world.face(t, [q(-L / 2, v0, 0.5 * k), q(L / 2, v0, 0.5 * k), q(L / 2, v1, 0.5 * k), q(-L / 2, v1, 0.5 * k)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.marble, color: JM_WHITE, normal: [0, 1, 0] });
    world.face(t, [q(-L / 2, v0, 0), q(L / 2, v0, 0), q(L / 2, v0, 0.5 * k), q(-L / 2, v0, 0.5 * k)], wash(3, 0.6), { mat: MAT.carving, color: JM_RED, normal: [-F.v[0] * s, 0, -F.v[1] * s] });
  }
  // The stair up the hypotenuse.
  const n = far ? 1 : Math.round(44 * k);
  for (let i = 0; i < n; i++) {
    const ua = -L / 2 + (i * L) / n, ub = -L / 2 + ((i + 1) * L) / n, ya = hyp(ua), yb = hyp(ub);
    const w = T - pw;
    if (far) {
      const q = (u: number, v: number): V3 => { const p = F.p(u, v); return [p[0], hyp(u), p[1]]; };
      world.face(t, [q(ua, -w), q(ub, -w), q(ub, w), q(ua, w)], wash(3, 0.6), { mat: MAT.carving, color: JM_RED, normal: [0, 1, 0] });
      continue;
    }
    const A = F.p(ua, -w), B2 = F.p(ua, w), C = F.p(ub, w), D = F.p(ub, -w);
    world.face(t, [[A[0], ya, A[1]], [B2[0], ya, B2[1]], [B2[0], yb, B2[1]], [A[0], yb, A[1]]], wash(3, 0.6), { mat: MAT.carving, color: JM_RED.map((v) => v * 0.8) as RGB, normal: [-F.u[0], 0, -F.u[1]] });
    world.face(t, [[A[0], yb, A[1]], [B2[0], yb, B2[1]], [C[0], yb, C[1]], [D[0], yb, D[1]]], wash(3, 0.6), { mat: MAT.carving, color: JM_RED, normal: [0, 1, 0] });
  }
  world.wallCollider(t, rect(F, -L / 2, L / 2, -T, T), 0, H, SURF.kerb);
  // The two quadrants: quarter-circle scoops either side, their axis parallel to the gnomon's
  // edge (the Earth's axis), white graduated surface, solid masonry under it.
  const R = 11.5 * k, hc = 13.2 * k, band = 5 * k;
  const uc = -L / 2 + ((hc - y0) * L) / (H - y0), slope = (H - y0) / L;
  const segs = far ? 4 : 10;
  for (const s of [1, -1]) {
    // Profile in (v, y) at u = uc: arc from the bottom (next to the gnomon) out to the rim.
    const arc: [number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const a = (Math.PI / 2) * (1 - i / segs);
      arc.push([T + R * Math.cos(a), hc - R * Math.sin(a)]);
    }
    const u0 = uc - band / 2, u1 = uc + band / 2;
    const P3 = (u: number, v: number, y: number, shear = true): V3 => { const p = F.p(u, s * v); return [p[0], y + (shear ? slope * (u - uc) : 0), p[1]]; };
    for (let i = 0; i < arc.length - 1; i++) {
      const [va, ya] = arc[i], [vb, yb] = arc[i + 1];
      // Concave measuring surface (faces up and in, towards the axis).
      const dv = vb - va, dy = yb - ya, l = Math.hypot(dv, dy) || 1;
      const nv = -dy / l, ny = dv / l;
      world.face(t, [P3(u0, va, ya), P3(u1, va, ya), P3(u1, vb, yb), P3(u0, vb, yb)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.marble, color: JM_WHITE, normal: [F.v[0] * s * nv, ny, F.v[1] * s * nv] });
      // End faces: the masonry between the arc and the ground.
      for (const [u, sg] of [[u0, -1], [u1, 1]] as const)
        world.face(t, [P3(u, va, ya), P3(u, vb, yb), P3(u, vb, 0, false), P3(u, va, 0, false)], wash(3, 0.6), { mat: MAT.carving, color: JM_RED, normal: [F.u[0] * sg, 0, F.u[1] * sg] });
    }
    // Rim wall on the outside, with its white lip.
    const vr = T + R, vo = vr + 0.9 * k;
    world.face(t, [P3(u0, vo, 0, false), P3(u1, vo, 0, false), P3(u1, vo, hc + 0.3 * k), P3(u0, vo, hc + 0.3 * k)], wash(3, 0.6), { mat: MAT.carving, color: JM_RED, normal: [F.v[0] * s, 0, F.v[1] * s] });
    world.face(t, [P3(u0, vr, hc), P3(u1, vr, hc), P3(u1, vr, hc + 0.3 * k), P3(u0, vr, hc + 0.3 * k)], wash(3, 0.6), { mat: MAT.carving, color: JM_RED, normal: [-F.v[0] * s, 0, -F.v[1] * s] });
    world.face(t, [P3(u0, vr, hc + 0.3 * k), P3(u1, vr, hc + 0.3 * k), P3(u1, vo, hc + 0.3 * k), P3(u0, vo, hc + 0.3 * k)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.marble, color: JM_WHITE, normal: [0, 1, 0] });
    for (const [u, sg] of [[u0, -1], [u1, 1]] as const)
      world.face(t, [P3(u, vr, 0, false), P3(u, vo, 0, false), P3(u, vo, hc + 0.3 * k), P3(u, vr, hc + 0.3 * k)], wash(3, 0.6), { mat: MAT.carving, color: JM_RED, normal: [F.u[0] * sg, 0, F.u[1] * sg] });
    const cr = [F.p(u0, s * T), F.p(u1, s * T), F.p(u1, s * vo), F.p(u0, s * vo)];
    world.wallCollider(t, cr, 0, hc, SURF.kerb);
  }
}

/** Ram Yantra: an open-topped cylinder of piers with a central pillar; r is its radius. */
function emitRamYantra(world: TileWorld, c: P, r: number) {
  const t = world.tileAt(c[0], c[1]);
  const H = 7.6, n = 12, far = isFar(world);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 0.42) / n) * Math.PI * 2;
    const pier: P[] = [
      add(c, [Math.cos(a0) * r, Math.sin(a0) * r]), add(c, [Math.cos(a1) * r, Math.sin(a1) * r]),
      add(c, [Math.cos(a1) * (r - 0.9), Math.sin(a1) * (r - 0.9)]), add(c, [Math.cos(a0) * (r - 0.9), Math.sin(a0) * (r - 0.9)]),
    ];
    for (const [a, b, out] of edges(pier)) band(world, t, a, b, out, 0, H, 'limewash', JM_RED, 0.25);
    world.wallCollider(t, pier, 0, H, SURF.kerb);
    // Graduated sector floor between the piers, at sill height.
    if (!far) {
      const b0 = a1, b1 = ((i + 1) / n) * Math.PI * 2;
      const sec: P[] = [add(c, [Math.cos(b0) * r, Math.sin(b0) * r]), add(c, [Math.cos(b1) * r, Math.sin(b1) * r]), add(c, [Math.cos(b1) * 1.2, Math.sin(b1) * 1.2]), add(c, [Math.cos(b0) * 1.2, Math.sin(b0) * 1.2])];
      world.prism(t, sec, 0, 1.1, { mat: MAT.marble, color: JM_WHITE });
    }
  }
  // Ring beams at mid height and at the top, and the gnomon pillar.
  const ring = (y0: number, y1: number) => world.lathe(t, c[0], c[1], [[r + 0.05, y0], [r + 0.05, y1], [r - 0.95, y1], [r - 0.95, y0]], far ? 12 : 24, { mat: MAT.carving, color: JM_RED, uWraps: 4, vRange: vOf('limewash') });
  ring(3.6, 4.1);
  ring(H - 0.5, H);
  world.lathe(t, c[0], c[1], [[r + 0.15, H], [r + 0.15, H + 0.15], [r - 1.05, H + 0.15]], far ? 12 : 24, { mat: MAT.marble, color: JM_WHITE });
  world.lathe(t, c[0], c[1], [[0.6, 0], [0.6, H], [0.01, H + 0.2]], 8, { mat: MAT.marble, color: JM_WHITE, collide: SURF.kerb });
}

/** Jai Prakash Yantra: a concave hemispherical bowl in a ring wall with radial walkways. */
function emitJaiPrakash(world: TileWorld, c: P, r: number) {
  const t = world.tileAt(c[0], c[1]);
  const far = isFar(world), segs = far ? 10 : 24, H = 2.6;
  world.lathe(t, c[0], c[1], [[r, 0], [r, H], [r - 0.5, H]], segs, { mat: MAT.carving, color: JM_RED, uWraps: 2, vRange: vOf('limewash'), collide: SURF.kerb });
  // The bowl, white with its markings, seen from above.
  const prof: [number, number][] = [];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * (Math.PI / 2);
    prof.push([(r - 0.5) * Math.cos(a), H - (H - 0.3) * Math.sin(a)]);
  }
  prof[6][0] = 0.01;
  world.lathe(t, c[0], c[1], prof, segs, { mat: MAT.marble, color: JM_WHITE, uWraps: 6 });
  if (!far)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2, d: P = [Math.cos(a), Math.sin(a)], q = perp(d);
      const w: P[] = [add(c, add(scale(d, 1.2), scale(q, -0.3))), add(c, add(scale(d, r - 0.5), scale(q, -0.3))), add(c, add(scale(d, r - 0.5), scale(q, 0.3))), add(c, add(scale(d, 1.2), scale(q, 0.3)))];
      world.prism(t, w, 0.3, H, { mat: MAT.oldstone, color: stone(MAT.oldstone, 0xbc6850).color });
    }
}

// --- Sayyid and Lodi tombs -------------------------------------------------------------------
/**
 * Octagonal tomb (Muhammad Shah Sayyid 1444, Sikandar Lodi 1517, Isa Khan 1547): a low plinth,
 * an arcaded verandah of three arches a side with sloping buttresses at the corners and a deep
 * bracketed chhajja, optionally a chhatri over each side, then the central chamber, a 16-sided drum
 * and a dome with a lotus finial, black with rain. `tile`: glazed bands and tiled chhatri domes.
 */
function emitOctTomb(world: TileWorld, ring: P[], o: { s: Stone; chhatris: boolean; tile?: RGB; dome: RGB }) {
  const b = obb(ring), S = o.s;
  const t = world.tileAt(b.c[0], b.c[1]);
  const ap = Math.min(b.hu, b.hv); // apothem of the plinth
  const a0 = Math.atan2(b.u[1], b.u[0]) + Math.PI / 8;
  const oct = (apo: number) => ngon(b.c, apo / Math.cos(Math.PI / 8), 8, a0);
  const st = { mat: S.mat, color: S.color, carve: S.carve };
  const Y = 1.0, av = ap - 1.3, H1 = Y + 6.4;
  world.prism(t, oct(ap), 0, Y, { mat: S.mat, color: S.color, collide: SURF.kerb, uvScale: 0.25 });
  const ver = oct(av);
  world.wallCollider(t, ver, Y, H1, SURF.kerb);
  for (const [a, c, out] of edges(ver)) {
    const L = dist(a, c);
    arcade(world, t, a, c, out, Y, H1 - 0.7, 3, (L / 3) * 0.35, Y + 3.1, 2, { ...st, depth: 2.4, back: deep(S), door: 0.5, jali: true, boss: 'rosette', n: 4 });
  }
  // Sloping buttresses at the corners.
  for (const p of ver) world.lathe(t, p[0], p[1], [[1.05, Y], [0.62, H1 + 0.9], [0.4, H1 + 1.2], [0.05, H1 + 1.6]], isFar(world) ? 4 : 8, { mat: S.mat, color: S.color, uWraps: 2, vRange: [0, 2.2] });
  eave(world, t, ver, H1, 1.0, 0.7, S);
  coursed(world, t, ver, H1, [[H1 + 0.9, 'scroll']], S);
  crenellate(world, t, ver, H1 + 0.9, 1.3, 0.5, 0.3, S.merlon);
  if (o.chhatris)
    for (const [a, c, out] of edges(ver)) {
      const m = add(scale(add(a, c), 0.5), scale(out, -1.7));
      kiosk(world, t, m, H1 + 0.9, 1.05, { stone: S, sides: 8, height: 2.3, dome: { kind: 'lodi', segs: 12, ...(o.tile ? { mat: MAT.marble, color: o.tile } : { skin: 'oldDome' as const, color: o.dome }), finial: 'kalash', finialColor: S.color } });
    }
  // Central chamber rising over the verandah, the drum and the dome.
  const ac = ap * 0.6, H2 = H1 + 3.4;
  coursed(world, t, oct(ac), H1 + 0.9, [[H2, 'niche', 0.75]], S, { noTop: true });
  coursed(world, t, oct(ac + 0.2), H2, [[H2 + 0.45, 'lotus']], S);
  crenellate(world, t, oct(ac), H2 + 0.45, 1.1, 0.42, 0.2, S.merlon);
  drum(world, t, b.c, H2 + 0.45, H2 + 2.2, ac * 0.9, S.mat, S.color, 16, undefined, { name: o.tile ? 'tile' : 'niche', color: o.tile ? WHITE : S.carve, n: o.tile ? undefined : 4 });
  domeAt(world, t, b.c, H2 + 2.2, ac * 0.88, { kind: 'lodi', skin: 'oldDome', color: o.dome, segs: 24, finial: 'kalash', finialColor: S.color, collide: SURF.kerb, petals: S.carve });
}

/**
 * Sabz Burj (early Mughal, c. 1530s), 22 m high on the roundabout at Nizamuddin: an
 * octagonalised square (long sides with tall arched recesses, short sides with two tiers of
 * niches), a tall drum in glazed tile and a high bulbous dome in blue-green glazed tiles.
 */
function emitSabzBurj(world: TileWorld, ring: P[]) {
  const b = obb(ring);
  const t = world.tileAt(b.c[0], b.c[1]);
  const F = new Frame(b.c, b.u);
  const s = Math.min(b.hu, b.hv) - 0.2, k = s * 0.3;
  const body: P[] = [[-s + k, -s], [s - k, -s], [s, -s + k], [s, s - k], [s - k, s], [-s + k, s], [-s, s - k], [-s, -s + k]].map(([u, v]) => F.p(u, v));
  const S = SABZ, st = { mat: S.mat, color: S.color, carve: S.carve };
  const Y = 0.6, H = 9.6;
  F.block(world, t, -s - 0.6, s + 0.6, -s - 0.6, s + 0.6, 0, Y, MAT.redstone, SURF.kerb, WHITE, MAT.sandstonePave);
  world.wallCollider(t, body, Y, H, SURF.kerb);
  edges(body).forEach(([a, c, out], i) => {
    const L = dist(a, c);
    // Incised plaster: a niche frieze over the tall arches, two tiers of niches on the corners.
    if (i % 2 === 0) arcade(world, t, a, c, out, Y, H - 0.8, 1, L * 0.32, Y + 4.3, 3.1, { ...st, depth: 1.6, back: deep(S), door: 0.55, jali: true, frame: RED_FRAME, n: 5 });
    else for (const [y0, y1] of [[Y, Y + 4.2], [Y + 4.2, H - 0.8]]) arcade(world, t, a, c, out, y0, y1, 1, L * 0.28, y0 + 2.1, 1.4, { ...st, depth: 0.5, back: deep(S, 0.6), n: 4 });
    band(world, t, a, c, out, H - 0.8, H, 'scroll', S.carve);
  });
  coursed(world, t, body, H, [[H + 0.7, 'panel', 0.5]], S);
  crenellate(world, t, body, H + 0.7, 1.2, 0.45, 0.25, S.merlon);
  // Tall drum in glazed tile, blue, green and yellow in two registers, under a white band.
  const R = s * 0.6, ringOf = (r0: number, y0: number, r1: number, y1: number, name: 'tile' | 'scroll' | 'lotus', n: number, color: RGB) => world.lathe(t, b.c[0], b.c[1], [[r0, y0], [r1, y1]], 16, { mat: MAT.carving, color, uWraps: n, vRange: vOf(name) });
  ringOf(R * 1.04, H + 0.7, R * 1.04, H + 1.5, 'scroll', 3, S.carve);
  ringOf(R, H + 1.5, R, H + 2.9, 'tile', 3, WHITE);
  ringOf(R, H + 2.9, R, H + 4.3, 'tile', 3, [0.75, 1, 0.9]);
  ringOf(R, H + 4.3, R * 1.07, H + 4.75, 'lotus', 3, WHITE);
  domeAt(world, t, b.c, H + 4.7, R * 0.98, { kind: 'onion', mat: MAT.marble, color: [0.05, 0.3, 0.42], segs: 24, finial: 'kalash', finialColor: [0.05, 0.3, 0.42], collide: SURF.kerb });
}

/**
 * Square Lodi tomb (Shisha Gumbad, Bara Gumbad): from outside two storeys of niches either side of a
 * tall central arch on each face, string courses, a parapet of merlons with corner turrets, a low
 * 16-sided drum and the dome. Firoz Shah's (plain) is bare plaster with one arch and a red frieze.
 */
function emitSquareTomb(world: TileWorld, c: P, u: P, s: number, H: number, o: { s: Stone; dome: RGB; tile?: boolean; plain?: boolean; y0?: number; domeK?: number }) {
  const F = new Frame(c, u), S = o.s;
  const t = world.tileAt(c[0], c[1]);
  const st = { mat: S.mat, color: S.color, carve: S.carve };
  const Y = (o.y0 ?? 0) + 0.8;
  F.block(world, t, -s - 0.8, s + 0.8, -s - 0.8, s + 0.8, o.y0 ?? 0, Y, S.mat, SURF.kerb, S.color);
  const body = rect(F, -s, s, -s, s);
  world.wallCollider(t, body, Y, H, SURF.kerb);
  const p = s * (o.plain ? 0.36 : 0.4), top = H - 1.2;
  for (const [a, b, out] of edges(body)) {
    const d = norm(sub(b, a));
    const at = (x: number) => add(a, scale(d, x));
    const L = dist(a, b);
    for (const [x0, x1] of [[0, s - p], [s + p, L]] as const) {
      // (Firoz Shah's lime plaster, stained by the rains.)
      if (o.plain) { band(world, t, at(x0), at(x1), out, Y, top, 'limewash', S.carve, 0.35); continue; }
      const mid = (Y + top) / 2;
      for (const [y0, y1] of [[Y, mid - 0.35], [mid, top]]) arcade(world, t, at(x0), at(x1), out, y0, y1, 1, (s - p) * 0.28, y0 + (y1 - y0) * 0.45, (y1 - y0) * 0.3, { ...st, depth: 0.6, back: deep(S, 0.55), n: 3 });
      band(world, t, at(x0), at(x1), out, mid - 0.35, mid, 'scroll', S.carve);
    }
    arcade(world, t, at(s - p), at(s + p), out, Y, top, 1, p - 0.9, Y + (top - Y) * 0.52, (top - Y) * 0.34, { ...st, depth: 1.5, back: deep(S), door: 0.5, jali: true, boss: 'rosette', frame: o.plain ? RED_FRAME : null, alfiz: false, n: 5 });
    if (o.tile) band(world, t, a, b, out, top, top + 0.5, 'tile', WHITE);
    else band(world, t, a, b, out, top, top + 0.5, o.plain ? 'star' : 'scroll', o.plain ? [0.8, 0.7, 0.6] : S.carve);
    band(world, t, a, b, out, top + 0.5, H, 'bracket', S.carve);
  }
  world.prism(t, body, H, H + 0.6, { mat: S.mat, color: S.color, uvScale: 0.25 });
  crenellate(world, t, body, H + 0.6, 1.3, 0.55, 0.3, S.merlon);
  if (!o.plain) for (const q of body) guldasta(world, t, q, Y, H - Y + 2.6, 0.55, S);
  const R = s * (o.domeK ?? 0.72);
  if (o.plain) world.lathe(t, c[0], c[1], [[R * 1.02, H + 0.3], [R * 1.02, H + 1.7], [R * 1.05, H + 1.9]], 16, { mat: S.mat, color: S.color, uWraps: 6 });
  else drum(world, t, c, H + 0.3, H + 1.9, R * 1.01, S.mat, S.color, 16, undefined, { name: 'niche', color: S.carve, n: 4 });
  domeAt(world, t, c, H + 1.9, R, { kind: 'lodi', skin: 'oldDome', color: o.dome, segs: 24, finial: 'kalash', finialColor: S.color, collide: SURF.kerb, petals: o.plain ? undefined : S.carve });
}

/**
 * Bara Gumbad (1490) and its mosque on their raised platform: the great domed square gateway
 * tomb on the east, the five-arched mosque with three domes on the west (facing Mecca at its back).
 */
function emitBaraGumbad(world: TileWorld, ring: P[]) {
  const b = obb(ring);
  const t = world.tileAt(b.c[0], b.c[1]);
  const east: P = [-1, 0];
  const cands = [b.u, perp(b.u), scale(b.u, -1), scale(perp(b.u), -1)];
  const u = cands.reduce((best, c) => (dot(c, east) > dot(best, east) ? c : best));
  const along = Math.abs(dot(u, b.u)) > 0.5;
  const A = along ? b.hu : b.hv, B = along ? b.hv : b.hu;
  const F = new Frame(b.c, u); // u east
  const Yp = 1.6, S = BARA;
  F.block(world, t, -A, A, -B, B, 0, Yp, S.mat, SURF.kerb, S.color, MAT.sandstonePave);
  const s = Math.min(9.6, A * 0.42);
  emitSquareTomb(world, F.p(A - s - 1.2, 0), u, s, Yp + 13.5, { s: S, dome: [0.42, 0.38, 0.33], y0: Yp, domeK: 0.78 });
  // Mosque along the west edge, its five arches facing east.
  const u0 = -A + 0.6, u1 = -A + 9, hw = Math.min(B - 1, 16);
  const m = rect(F, u0, u1, -hw, hw);
  prismExcept(world, t, m, Yp, Yp + 8, (_i, _a, _b, out) => dot(out, u) < 0.9, { mat: S.mat, color: S.color, collide: SURF.kerb });
  band(world, t, F.p(u1, -hw), F.p(u1, hw), u, Yp + 6.9, Yp + 7.4, 'scroll', S.carve);
  band(world, t, F.p(u1, -hw), F.p(u1, hw), u, Yp + 7.4, Yp + 8, 'bracket', S.carve);
  arcade(world, t, F.p(u1, -hw), F.p(u1, hw), u, Yp, Yp + 6.9, 5, (2 * hw / 5) * 0.32, Yp + 3.6, 2.6, { mat: S.mat, color: S.color, carve: S.carve, depth: 1.8, back: deep(S), frame: RED_FRAME, door: 0.55, jali: true, boss: 'rosette', n: 4 });
  crenellate(world, t, m, Yp + 8, 1.3, 0.5, 0.3, S.merlon);
  for (const vv of [-hw * 0.6, 0, hw * 0.6]) {
    const dc = F.p((u0 + u1) / 2, vv);
    world.lathe(t, dc[0], dc[1], [[3, Yp + 8], [3, Yp + 8.8]], 12, { mat: S.mat, color: S.color });
    domeAt(world, t, dc, Yp + 8.8, vv === 0 ? 3.4 : 2.8, { kind: 'lodi', skin: 'oldDome', color: [0.5, 0.45, 0.38], segs: 16, finial: 'kalash', finialColor: S.color });
  }
}

/**
 * One wing of the Hauz Khas madrasa (1352): two storeys down to the lake, a lower one of rough rubble
 * with deep arches, an upper one of stained plaster between columns with jharokha windows, and domed
 * pavilions on its roof.
 */
function emitMadrasaWing(world: TileWorld, ring: P[]) {
  const b = obb(ring), S = MADRASA;
  const t = world.tileAt(b.c[0], b.c[1]);
  const F = new Frame(b.c, b.u);
  const A = b.hu, B = Math.max(3, b.hv), H = 7.4, mid = 3.5;
  const hall = rect(F, -A, A, -B, B), st = { mat: S.mat, color: S.color, carve: S.carve };
  prismExcept(world, t, hall, 0, H, (_i, a, c) => dist(a, c) < B * 2.5, { ...st, collide: SURF.kerb });
  for (const [a, c, out] of edges(hall)) {
    const L = dist(a, c);
    if (L < B * 2.5) continue;
    const n = Math.round(L / 4);
    band(world, t, a, c, out, 0, mid - 0.3, 'niche', S.carve, n / 4);
    band(world, t, a, c, out, mid - 0.3, mid, 'scroll', S.carve);
    arcade(world, t, a, c, out, mid, H - 0.6, n, (L / n) * 0.36, mid + 1.7, 1.2, { ...st, depth: 2.2, back: deep(S, 0.5), door: 0.4, n: 3 });
    band(world, t, a, c, out, H - 0.6, H, 'bracket', S.carve);
    // Jharokhas hung out over the lake.
    const nj = Math.max(1, Math.round(L / 24));
    for (let i = 0; i < nj; i++) {
      const m = add(a, scale(norm(sub(c, a)), ((Math.floor(((i + 0.5) * n) / nj) + 0.5) * L) / n)), J = new Frame(m, perp(out)), sg = dot(J.v, out) > 0 ? 1 : -1;
      const box = [J.p(-1.2, 0), J.p(1.2, 0), J.p(1.2, sg * 0.9), J.p(-1.2, sg * 0.9)];
      coursed(world, t, box, mid - 0.7, [[mid, 'bracket', 0.25], [mid + 0.9, 'jali', 0.25]], S, { skip: (q) => dot(q, out) < -0.7 });
      chhajja(world, t, box, mid + 3, 0.4, 0.35, S.mat, S.color);
      world.flat(t, box, mid + 2.7, { ...st, color: deep(S), down: true });
    }
  }
  chhajja(world, t, hall, H, 0.7, 0.3, S.mat, S.color);
  world.prism(t, hall, H, H + 0.6, { ...st, uvScale: 0.25 });
  const n = Math.max(1, Math.round((2 * A) / 22));
  for (let i = 0; i < n; i++) {
    const uu = -A + ((i + 0.5) * 2 * A) / n;
    kiosk(world, t, F.p(uu, 0), H + 0.6, Math.min(2.4, B * 0.62), { stone: S, sides: 8, height: 3, dome: { kind: 'lodi', skin: 'oldDome', color: [0.5, 0.45, 0.4], finial: 'kalash', finialColor: S.color } });
  }
}

// --- New Delhi, and Fatehpuri ------------------------------------------------------------------
const LUTYENS = stone(MAT.marble, 0xcbb294), CP_WHITE = stone(MAT.marble, 0xe6e1d6);

/**
 * Connaught Place (R. T. Russell, 1929-33): the white two-storey colonnade round the Inner Circle, put
 * in front of every block's face to the park: round columns, a deep verandah, a gallery over it.
 */
function emitConnaught(world: TileWorld, c: P, rings: P[][]) {
  const S = CP_WHITE, st = { mat: S.mat, color: S.color }, D = 3.2, y1 = 4.3, y2 = 4.9, y3 = 8.2, y4 = 9.3;
  for (const ring of rings)
    for (const [a, b, o] of edges(ring)) {
      const m = scale(add(a, b), 0.5), L = dist(a, b), r = dist(m, c);
      if (L < 1.5 || r < 135 || r > 178 || dot(o, norm(sub(c, m))) < 0.75) continue;
      const t = world.tileAt(m[0], m[1]), d = norm(sub(b, a)), at = (x: number, k: number): P => add(add(a, scale(d, x)), scale(o, k));
      if (!roadClear(at(0, D), 0.6) || !roadClear(at(L, D), 0.6) || !roadClear(at(L / 2, D), 0.6)) continue;
      const A = at(0, D), B = at(L, D), slab = [a, b, B, A];
      band(world, t, at(0, 0.05), at(L, 0.05), o, y2, y3, 'window', S.carve);
      world.wall(t, A, B, y1, y2, o, { ...st, uScale: 0.25, vScale: 0.25 });
      world.wall(t, A, B, y3, y4, o, { ...st, uScale: 0.25, vScale: 0.25 });
      for (const [y, down] of [[y1, true], [y3, true], [y4, false]] as const) world.flat(t, slab, y, { ...st, uvScale: 0.25, down });
      const n = Math.max(1, Math.round(L / 4.4));
      for (let i = 0; i < n; i++) {
        const p = at(((i + 0.5) * L) / n, D - 0.42);
        world.lathe(t, p[0], p[1], [[0.42, 0], [0.36, y1]], 5, { ...st, uWraps: 1, vRange: [0, 1] });
        world.lathe(t, p[0], p[1], [[0.3, y2], [0.26, y3]], 4, { ...st, uWraps: 1, vRange: [0, 1] });
        world.wallCollider(t, ngon(p, 0.4, 4), 0, y1, SURF.kerb);
      }
    }
}

/**
 * National War Memorial (2019), east of India Gate: a 15.5 m granite obelisk with the four lions and
 * the eternal flame at its foot, in rings of low walls that carry the names, and a covered gallery.
 */
function emitWarMemorial(world: TileWorld, c: P) {
  const t = world.tileAt(c[0], c[1]), far = isFar(world), red = RED, buff = LUTYENS;
  for (const [r, y] of [[8, 0.35], [6.6, 0.7], [5.2, 1.05]] as const) world.lathe(t, c[0], c[1], [[r, 0], [r, y], [0.01, y]], far ? 10 : 24, { mat: MAT.redstone, uWraps: Math.round(r * 1.6), vRange: [0, 2] });
  world.wallCollider(t, ngon(c, 5.2, 8), 0, 1.05, SURF.kerb);
  const sq = (r: number) => ngon(c, r * Math.SQRT2, 4, Math.PI / 4);
  for (const [a, b, o] of edges(sq(1.5))) {
    const inn = (p: P): P => add(c, scale(sub(p, c), 0.62)), a1 = inn(a), b1 = inn(b);
    world.face(t, [[a[0], 1.05, a[1]], [b[0], 1.05, b[1]], [b1[0], 13.6, b1[1]], [a1[0], 13.6, a1[1]]], [[0, 0], [0.75, 0], [0.62, 3.1], [0.13, 3.1]], { mat: buff.mat, color: buff.color, normal: [o[0], 0.05, o[1]] });
  }
  world.wallCollider(t, sq(1.5), 0, 8, SURF.kerb);
  // The lion capital: abacus, four lions back to back.
  world.lathe(t, c[0], c[1], [[0.7, 13.6], [1.15, 14.1], [1.15, 14.45], [0.8, 14.5]], far ? 6 : 12, { mat: buff.mat, color: buff.color });
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2, p: P = [c[0] + Math.cos(a) * 0.42, c[1] + Math.sin(a) * 0.42]; world.lathe(t, p[0], p[1], [[0.4, 14.45], [0.42, 15.2], [0.5, 15.6], [0.3, 16.0], [0.02, 16.1]], far ? 4 : 6, { mat: buff.mat, color: buff.color }); }
  // The flame.
  const fl = add(c, [2.6, 0]);
  world.lathe(t, fl[0], fl[1], [[0.6, 1.05], [0.75, 1.6], [0.3, 1.62]], 8, { mat: MAT.marble, color: [0.06, 0.06, 0.06] });
  world.lathe(t, fl[0], fl[1], [[0.2, 1.6], [0.26, 1.9], [0.02, 2.6]], 6, { mat: MAT.marble, color: [1, 0.4, 0.06] });
  // Rings of name walls, staggered like the old chakravyuh, and the gallery behind.
  const arc = (r: number, n: number, k: number, off: number, h: number, w: number, s: Stone) => {
    for (let i = 0; i < n; i++) {
      const at = (q: number, e: number): P => { const a = ((i + off + q * k) / n) * Math.PI * 2; return [c[0] + Math.cos(a) * e, c[1] + Math.sin(a) * e]; };
      const poly = [at(0, r), at(1, r), at(1, r - w), at(0, r - w)];
      if (poly.some((p) => !roadClear(p, 1))) continue;
      coursed(world, t, poly, 0, [[h, 'panel', 0.5]], s);
      world.wallCollider(t, poly, 0, h, SURF.kerb);
    }
  };
  if (!far) {
    arc(13, 12, 0.62, 0, 1.6, 0.5, red);
    arc(17.5, 16, 0.62, 0.4, 1.6, 0.5, red);
    arc(22, 20, 0.62, 0.1, 1.6, 0.5, red);
  }
  arc(28, 16, 0.86, 0.3, 3.4, 2.6, buff);
}

/**
 * Fatehpuri Masjid (1650) at the west end of Chandni Chowk: a red sandstone mosque round a court,
 * the prayer hall on the west with a high cusped iwan between seven-arched wings, one great dome with
 * dark ribs, a minaret at either end of the front, and arcaded ranges with a gate towards the street.
 */
function emitFatehpuri(world: TileWorld, ring: P[]) {
  const b = obb(ring), t = world.tileAt(b.c[0], b.c[1]), far = isFar(world), east: P = [-1, 0];
  const u = [b.u, perp(b.u), scale(b.u, -1), scale(perp(b.u), -1)].reduce((q, c) => (dot(c, east) > dot(q, east) ? c : q));
  const along = Math.abs(dot(u, b.u)) > 0.5, F = new Frame(b.c, u), S = RED, st = { mat: S.mat, color: S.color, carve: S.carve };
  const [u0, u1, v0, v1] = fitRect(F, -(along ? b.hu : b.hv), along ? b.hu : b.hv, -(along ? b.hv : b.hu), along ? b.hv : b.hu, 6, 0.6);
  const H = 7.6, w = 6.5, back = deep(S, 0.42), cv = (v0 + v1) / 2;
  F.block(world, t, u0, u1, v0, v1, 0, 0.12, MAT.sandstonePave, undefined, WHITE);
  // The ranges round the court: shops and an upper floor outside, cusped arches inside.
  const range = (a0: number, a1: number, b0: number, b1: number, inner: P) => {
    const box = rect(F, a0, a1, b0, b1), inn = F.dir(inner[0], inner[1]);
    world.wallCollider(t, box, 0, H, SURF.kerb);
    for (const [p, q, o] of edges(box)) {
      const L = dist(p, q), n = Math.max(1, Math.round(L / 5));
      if (dot(o, inn) > 0.9) { band(world, t, p, q, o, 0, H - 0.6, 'arcade', WHITE, n / 4); band(world, t, p, q, o, H - 0.6, H, 'bracket', S.carve); }
      else if (dot(o, inn) < -0.9) coursedWall(world, t, p, q, o, [[3.6, 'niche', n / 4], [4.1, 'bracket'], [H - 0.5, 'window', n / 4], [H, 'scroll']], S);
      else world.wall(t, p, q, 0, H, o, { mat: S.mat, color: S.color, uScale: 0.25, vScale: 0.25 });
    }
    world.flat(t, box, H, { mat: S.mat, color: S.color, uvScale: 0.25 });
  };
  const hu = u0 + 15, gate = 5.5;
  range(hu, u1, v0, v0 + w, [0, 1]);
  range(hu, u1, v1 - w, v1, [0, -1]);
  range(u1 - w, u1, v0 + w, cv - gate, [-1, 0]);
  range(u1 - w, u1, cv + gate, v1 - w, [-1, 0]);
  // The gate to the street.
  gatehouse(world, t, {
    F: new Frame(F.p(u1 - w / 2, cv), perp(scale(F.u, -1))), u0: -gate, u1: gate, v0: -w / 2 - 0.4, v1: w / 2, y0: 0, H: 11,
    pass: { w: 2.7, spring: 3.6, rise: 2 }, portal: { w: 3.6, spring: 5.2, rise: 3.2, depth: 1.4, half: gate }, both: true,
    over: { from: 9, rows: [[10.4, 'panel', 0.75], [11, 'bracket']] }, s: S, frame: MARBLE, arch: { alfiz: false, cusps: 4, boss: 'rosette' }, collide: SURF.kerb,
  });
  for (const s of [-1, 1]) kiosk(world, t, F.p(u1 - 1.6, cv + s * (gate - 1.4)), 11, 1.0, {});
  // The prayer hall.
  const hall = rect(F, u0, hu, v0, v1), HH = 9.5, iw = 6.5, o = F.u;
  prismExcept(world, t, hall, 0, HH, (_i, _a, _b, q) => dot(q, o) < 0.9, { mat: S.mat, color: S.color, collide: SURF.kerb });
  for (const s of [-1, 1]) {
    const p = F.p(hu, s < 0 ? v0 : cv + iw), q = F.p(hu, s < 0 ? cv - iw : v1), n = 7;
    arcade(world, t, p, q, o, 0, HH - 2, n, (dist(p, q) / n) * 0.37, 3.6, 2.6, { ...st, depth: 2, back, door: 0.5, cusps: 4, boss: 'rosette', far: 'arcade' });
    coursedWall(world, t, p, q, o, [[HH - 1.6, 'scroll'], [HH - 0.6, 'panel'], [HH, 'bracket']], S, HH - 2);
  }
  const iwan = rect(F, hu - 1, hu + 1.6, cv - iw, cv + iw);
  prismExcept(world, t, iwan, 0, 15, (_i, _a, _b, q) => Math.abs(dot(q, o)) < 0.5, { mat: S.mat, color: S.color, collide: SURF.kerb });
  const i0 = F.p(hu + 1.6, cv - iw), i1 = F.p(hu + 1.6, cv + iw);
  arcade(world, t, i0, i1, o, 0, 13, 1, 4.4, 6.4, 5.2, { ...st, depth: 2.6, back, door: 0.5, jali: true, cusps: 5, lobe: 3, boss: 'rosette', frame: MARBLE, far: 'arcade' });
  coursedWall(world, t, i0, i1, o, [[14.4, 'panel', 1], [15, 'bracket']], S, 13);
  crenellate(world, t, iwan, 15, 1.2, 0.5);
  const dc = F.p(u0 + 7.5, cv);
  drum(world, t, dc, HH, HH + 4.5, 5.9, S.mat, S.color, 20, undefined, { name: 'niche', color: S.carve, n: 4 });
  domeAt(world, t, dc, HH + 4.5, 6.2, { kind: 'onion', skin: 'gores', color: [0.9, 0.84, 0.76], segs: 24, ribs: 24, finial: 'gold', petals: S.carve });
  for (const s of [-1, 1]) {
    const p = F.p(hu - 1.8, s < 0 ? v0 + 1.8 : v1 - 1.8);
    world.lathe(t, p[0], p[1], [[1.7, 0], [1.3, 22]], far ? 6 : 12, { mat: S.mat, color: S.color, uWraps: 2, vRange: [0, 5.5] });
    world.lathe(t, p[0], p[1], [[1.35, 21.4], [2.1, 22], [2.1, 22.7], [0.9, 22.7]], far ? 6 : 12, { mat: S.mat, color: S.color });
    kiosk(world, t, p, 22.7, 1.1, { sides: 8, dome: { kind: 'onion' } });
  }
}
const coursedWall = (world: TileWorld, t: Tile, a: P, b: P, o: P, rows: Course[], s: Stone, y0 = 0) => courses(world, t, a, b, o, y0, rows, s);

/** Old Parliament House (Baker, 1927): the great buff drum in its ring of 144 columns, on a red plinth. */
function emitOldParliament(world: TileWorld, ring: P[]) {
  // The drum's middle, its porches left out of the fit; and as wide as the drive round it allows.
  const o = obb(ring).c, near = ring.filter((p) => dist(p, o) < 93), c = middle(near.length > 8 ? near : ring);
  const t = world.tileAt(c[0], c[1]), far = isFar(world), S = LUTYENS, st = { mat: S.mat, color: S.color }, n = far ? 24 : 48;
  let R = 86;
  while (R > 76 && !ngon(c, R, 96).every((p) => roadClear(p, 0.8))) R--;
  const wrap = (r: number) => Math.round((r * Math.PI * 2) / 4);
  world.lathe(t, c[0], c[1], [[R, 0], [R, 3.4], [R - 5, 3.4]], n, { mat: MAT.redstone, uWraps: wrap(R), vRange: [0, 2], collide: SURF.kerb });
  // The wall behind the columns, two floors of windows, then entablature, attic and roof.
  world.lathe(t, c[0], c[1], [[R - 5, 3.4], [R - 5, 12.4]], n, { mat: MAT.carving, color: S.carve, uWraps: 24, vRange: vOf('window') });
  world.lathe(t, c[0], c[1], [[R - 5, 12.4], [R, 12.4], [R, 13.6], [R + 1, 13.8], [R + 1, 14.4], [R - 5, 14.6], [R - 5, 18.6], [R - 5.6, 18.6], [R - 5.6, 17.8]], n, { ...st, uWraps: wrap(R), vRange: [0, 5] });
  world.flat(t, ngon(c, R - 5.6, n), 17.8, { ...st, uvScale: 0.25 });
  if (!far) for (let i = 0; i < 144; i++) { const a = (i / 144) * Math.PI * 2, p: P = [c[0] + Math.cos(a) * (R - 1), c[1] + Math.sin(a) * (R - 1)]; world.lathe(t, p[0], p[1], [[0.58, 3.4], [0.48, 12.4]], 5, { ...st, uWraps: 1, vRange: [0, 2] }); }
  // The central hall's low dome.
  world.lathe(t, c[0], c[1], [[19, 17.8], [19, 23], [17.5, 23.4], [13, 27], [7, 29], [0.05, 29.8]], far ? 12 : 28, { ...st, uWraps: 28, vRange: [0, 5] });
  flag(world, t, F0(c, 0, R - 8), 18.6, 10, 4, [1, 0]);
}
/** A ring's own rectangle, `k` times its size. */
const obbRing = (ring: P[], k: number): P[] => { const b = obb(ring), v = perp(b.u); return ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as P[]).map(([i, j]) => add(b.c, add(scale(b.u, i * b.hu * k), scale(v, j * b.hv * k)))); };
const F0 = (c: P, x: number, z: number): P => [c[0] + x, c[1] + z];

/** New Parliament House (2023): a three-cornered block in buff stone over red, tall fins between its windows. */
function emitNewParliament(world: TileWorld, ring: P[]) {
  const S = LUTYENS, c = centroid(ring), t = world.tileAt(c[0], c[1]), inn = (k: number) => ring.map((p) => add(c, scale(sub(p, c), k)));
  if (isFar(world)) {
    coursed(world, t, ring, 0, [[4.2, null, undefined, stone(MAT.marble, 0x9f5b47).color], [11, 'window'], [20.6, 'window']], S);
    coursed(world, t, obbRing(ring, 0.62), 20.6, [[28.2, null]], S);
    world.lathe(t, c[0], c[1], [[2.4, 28.2], [2.4, 39], [0.05, 39.7]], 5, { mat: MAT.marble, color: [0.45, 0.28, 0.1] });
    return;
  }
  coursed(world, t, ring, 0, [[4.2, null, undefined, stone(MAT.marble, 0x9f5b47).color], [4.7, 'lotus'], [11, 'window'], [11.6, 'scroll'], [18, 'window'], [18.6, 'bracket'], [19.6, null], [20.6, 'jali']], S);
  world.wallCollider(t, ring, 0, 19.6, SURF.kerb);
  coursed(world, t, inn(0.62), 20.6, [[26.5, 'niche'], [27.2, 'bracket'], [28.2, null]], S);
  coursed(world, t, inn(0.2), 28.2, [[31, 'jali'], [31.8, null]], S);
  // The national emblem on the roof.
  world.lathe(t, c[0], c[1], [[2.6, 31.8], [1.6, 32.6], [1.6, 34], [2.4, 34.8], [2.2, 37.4], [2.6, 38.6], [1.2, 39.6], [0.05, 39.7]], isFar(world) ? 6 : 12, { mat: MAT.marble, color: [0.45, 0.28, 0.1] });
}

// --- Hook -------------------------------------------------------------------------------------
type Build = (w: TileWorld, ring: P[], ctx: HeritageCtx) => void;
const SPECS: { zone: string; name: string; re: RegExp; all?: boolean; also?: number[]; build: Build }[] = [
  { zone: 'starter', name: 'Gurdwara Sis Ganj Sahib', re: /^Gurdwara Sis Ganj Sahib$/i, build: (w, r, x) => emitSisGanj(w, r, roadNear(x, r, /^Chandni Chowk$/i)) },
  { zone: 'central', name: 'Gurdwara Bangla Sahib', re: /^Gurdwara Bangla Sahib|^Gurudwara Bangla Sahib/i, build: (w, r, x) => emitGurdwara(w, r, x, roadNear(x, r, /^Ashoka Road$/i)) },
  { zone: 'central', name: 'Jantar Mantar: Samrat Yantra', re: /^Samrat Yantra$/i, build: (w, r) => emitSamrat(w, centroid(r)) },
  { zone: 'central', name: 'Jantar Mantar: Ram Yantra', re: /^Ram Yantra$/i, all: true, build: (w, r) => emitRamYantra(w, centroid(r), Math.min(obb(r).hu, obb(r).hv) - 0.1) },
  { zone: 'central', name: 'Jantar Mantar: Jai Prakash Yantra', re: /^Jai Prakash Yantra$/i, all: true, build: (w, r) => emitJaiPrakash(w, centroid(r), Math.min(obb(r).hu, obb(r).hv)) },
  { zone: 'central', name: 'Jantar Mantar: Misra Yantra', re: /^Misra Yantra$/i, build: (w, r) => emitSamrat(w, centroid(r), 0.36) },
  { zone: 'lodhi', name: 'Tomb of Muhammad Shah Sayyid', re: /^Tomb of Muhammad Shah/i, build: (w, r) => emitOctTomb(w, r, { s: SAYYID, chhatris: true, dome: [0.3, 0.28, 0.26] }) },
  { zone: 'lodhi', name: 'Tomb of Sikandar Lodi', re: /^Tomb of Sikandar Lodh?i$/i, build: (w, r) => emitOctTomb(w, r, { s: LODI, chhatris: false, dome: [0.72, 0.66, 0.56] }) },
  { zone: 'lodhi', name: "Isa Khan's Tomb", re: /^Isa Khan.?s Tomb$/i, build: (w, r) => emitOctTomb(w, r, { s: KHAN, chhatris: true, tile: [0.1, 0.32, 0.42], dome: [0.42, 0.4, 0.38] }) },
  { zone: 'lodhi', name: 'Sabz Burj', re: /^Sabz Burj$/i, build: (w, r) => emitSabzBurj(w, r) },
  { zone: 'lodhi', name: 'Shisha Gumbad', re: /^Shi?sh[a]? Gumbad$/i, build: (w, r) => { const b = obb(r); emitSquareTomb(w, b.c, b.u, Math.min(b.hu, b.hv) - 0.8, 10.6, { s: SHISHA, dome: [0.5, 0.47, 0.43], tile: true }); } },
  { zone: 'lodhi', name: 'Bara Gumbad', re: /^Bara Gumbad$/i, build: (w, r) => emitBaraGumbad(w, r) },
  { zone: 'starter', name: 'Fatehpuri Masjid', re: /^Fatehpuri Masjid$/i, build: (w, r) => emitFatehpuri(w, r), also: [12283238] },
  { zone: 'central', name: 'National War Memorial', re: /^National War Memorial$/i, build: (w, r) => emitWarMemorial(w, centroid(r)) },
  { zone: 'central', name: 'Old Parliament House', re: /^Old Parliament House$/i, build: (w, r) => emitOldParliament(w, r) },
  { zone: 'central', name: 'New Parliament House', re: /^New Parliament House$/i, build: (w, r) => emitNewParliament(w, r) },
  { zone: 'south', name: "Firoz Shah Tughlaq's Tomb", re: /^Feroz Shah Tughlaq.?s Tomb$/i, build: (w, r) => { const b = obb(r); emitSquareTomb(w, b.c, b.u, Math.min(7, b.hv - 0.8), 11.5, { s: FIROZ, dome: [0.85, 0.72, 0.55], plain: true, domeK: 0.74 }); } },
  { zone: 'south', name: 'Hauz Khas Madrasa', re: /^Hauz Khas Madrasa (West|North) Wing$/i, all: true, build: (w, r) => emitMadrasaWing(w, r) },
];

const middle = (r: P[]): P => [0, 1].map((k) => (Math.min(...r.map((p) => p[k])) + Math.max(...r.map((p) => p[k]))) / 2) as P;
/** Connaught Place's own blocks (not kiosks, roofs or the metro). */
const isBlock = (t: Record<string, string>) => /^(yes|commercial|retail|office)$/.test(t.building ?? '') && parseInt(t['building:levels'] ?? '3', 10) >= 3;

/** The point of a road named `re` nearest the footprint (for which way a building faces). */
function roadNear(ctx: HeritageCtx, ring: P[], re: RegExp): P | undefined {
  const c = centroid(ring);
  let best: P | undefined, bd = 250;
  for (const e of ctx.net.edges) {
    if (!re.test(e.spec.name)) continue;
    for (let i = 0; i < e.pts.length - 1; i++) {
      const a = e.pts[i], ab = sub(e.pts[i + 1], a);
      const k = Math.max(0, Math.min(1, dot(sub(c, a), ab) / (dot(ab, ab) || 1)));
      const p = add(a, scale(ab, k));
      if (dist(p, c) < bd) { bd = dist(p, c); best = p; }
    }
  }
  return best;
}

/**
 * Builds this zone's heritage monuments into the tiles and the skyline, keeps generated
 * buildings off them, prints the landmark report, and returns the OSM ids it built (so they are
 * not built again as plain buildings).
 */
export function emitHeritage<W extends Way>(ctx: HeritageCtx<W>): Set<number> {
  const used = new Set<number>();
  const nameOf = (t: Record<string, string>) => t['name:en'] ?? t.name ?? '';
  for (const sp of SPECS) {
    if (sp.zone !== ctx.zone) continue;
    const named = (t: Record<string, string>) => (sp.re.test(nameOf(t)) || sp.re.test(t.name ?? '')) && !t.highway;
    const found: { id: number; outline: P[] }[] = ctx.ways.filter((w) => ctx.closed(w) && named(w.tags)).map((w) => ({ id: w.id, outline: ctx.ring(w) }));
    for (const r of ctx.rels ?? []) if (r.tags.building && named(r.tags)) found.push({ id: r.id, outline: ctx.assemble!(r as never, 'outer')[0] ?? [] });
    for (const w of sp.all ? found : found.slice(0, 1)) {
      const r = positive(cleanRing(w.outline));
      if (r.length < 3 || ctx.beyondSeam(centroid(r))) continue;
      const c = centroid(r), a0 = Math.abs(signedArea(r));
      let site: P[] | undefined, sa = Infinity;
      for (const o of ctx.ways) {
        if (o.id === w.id || !ctx.closed(o) || o.tags.highway || o.tags.building) continue;
        const or = ctx.ring(o);
        const a = Math.abs(signedArea(or));
        if (a > a0 * 1.5 && a < sa && a < 400_000 && pointInPoly(c, or)) { sa = a; site = or; }
      }
      ctx.site = site;
      setSeamClip(false);
      for (const wd of [ctx.world, ctx.sky]) measure(wd, sp.name, () => sp.build(wd, r, ctx as unknown as HeritageCtx));
      setSeamClip(true);
      ctx.occ.markPoly(r, 6);
      used.add(w.id);
      for (const id of sp.also ?? []) used.add(id);
    }
  }
  const circle = ctx.zone === 'central' && ctx.ways.find((w) => w.tags.highway && w.tags.name === 'Inner Circle');
  if (circle) {
    const c = middle(ctx.ring(circle)), rings = ctx.ways.filter((w) => ctx.closed(w) && isBlock(w.tags)).map((w) => ctx.ring(w));
    for (const r of ctx.rels ?? []) if (isBlock(r.tags)) rings.push(...ctx.assemble!(r as never, 'outer'));
    const near = rings.map((r) => positive(cleanRing(r))).filter((r) => r.length > 2 && dist(centroid(r), c) < 340);
    setSeamClip(false);
    measure(ctx.world, 'Connaught Place colonnade', () => emitConnaught(ctx.world, c, near));
    setSeamClip(true);
  }
  landmarkReport(ctx.zone, ctx.net);
  return used;
}

export type { Tile };
