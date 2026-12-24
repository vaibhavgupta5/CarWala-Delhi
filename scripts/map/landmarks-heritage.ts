import { type P, add, sub, scale, dot, norm, perp, dist, obb, cleanRing, positive, centroid, pointInPoly, signedArea } from './geo.ts';
import { MAT, SURF, setSeamClip, type TileWorld, type Tile, type RGB, type V3 } from './mesh.ts';
import {
  Frame, ngon, arcade, prismExcept, fitRect, edges, chhajja, crenellate, domeAt, drum, kiosk, guldasta, measure, landmarkReport, isFar,
  MARBLE, GOLD, WHITE,
} from './landmarks-kit.ts';

/**
 * More of Delhi's monuments, each rebuilt from its OpenStreetMap footprint to the real
 * building's proportions (instead of the plain extruded block every other building gets):
 *
 * - Gurdwara Bangla Sahib and Gurdwara Sis Ganj Sahib: white marble, arcaded storeys, a gilded
 *   onion dome on a drum, gilded chhatris, the Nishan Sahib.
 * - Jantar Mantar: the Samrat Yantra (21.3 m gnomon, 34.7 m long, 3 m thick, its stair and the
 *   two scooped quadrants), the two Ram Yantras, the Jai Prakash bowls and the Misra Yantra, in
 *   the salmon-red plaster with white trim.
 * - Lodhi Garden and Nizamuddin: the octagonal Sayyid and Lodi tombs (Muhammad Shah, Sikandar
 *   Lodi, Isa Khan: arcaded verandah, sloping corner buttresses, chhatris, 16-sided drum, dome
 *   with lotus finial), Sabz Burj (22 m, glazed dome on a tiled drum, on its roundabout),
 *   Shisha Gumbad and Bara Gumbad (square Lodi tombs) with the Bara Gumbad mosque.
 * - Hauz Khas: Firoz Shah Tughlaq's tomb and the two arcaded wings of the madrasa with their
 *   domed pavilions.
 */

const PLASTER: RGB = [1, 0.97, 0.9]; // over the grey concrete texture: weathered lime plaster
const JM_RED: RGB = [0.86, 0.47, 0.37]; // Jantar Mantar's salmon-red plaster
const JM_WHITE: RGB = [0.97, 0.95, 0.9];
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
/**
 * A gurdwara in the Delhi manner: white marble on a plinth, two or three arcaded storeys with
 * chhajjas, a square pavilion at the centre carrying a gilded onion dome on a drum, gilded
 * chhatris at its corners and at the corners of the roof, and the Nishan Sahib out front.
 */
function emitGurdwara(world: TileWorld, ring: P[], ctx: HeritageCtx, toward: P | undefined, o: { tiers: number; domeFwd: number; dome: number; inset?: number; frontOnly?: boolean }) {
  const fr = framed(ring, toward);
  // Pulled in off any lane the OSM outline brushes.
  const k0 = o.inset ?? 0;
  const [u0, u1, v0, v1] = fitRect(fr.F, -fr.A + k0, fr.A - k0, -fr.B + k0, fr.B - k0, 12, 0.5);
  const c = fr.F.p((u0 + u1) / 2, (v0 + v1) / 2);
  const F = new Frame(c, fr.F.u);
  const A = (u1 - u0) / 2, B = (v1 - v0) / 2;
  const t = world.tileAt(c[0], c[1]);
  const Y = 1.2, tierH = 5.2, H = Y + o.tiers * tierH;
  // Plinth with steps on the front (if the street leaves room).
  F.block(world, t, -A, A, -B, B, 0, Y, MAT.marble, SURF.kerb, MARBLE);
  if (roadFree(ctx, F.p(-A * 0.3, B + 1.8), 0.3) && roadFree(ctx, F.p(A * 0.3, B + 1.8), 0.3))
    for (let k = 0; k < 3; k++) F.block(world, t, -A * 0.3, A * 0.3, B, B + 0.6 * (3 - k), 0, (Y * (k + 1)) / 4, MAT.marble, undefined, MARBLE);
  const body = rect(F, -A + 0.6, A - 0.6, -B + 0.6, B - 0.6);
  // Hemmed in by the bazaar (Sis Ganj), only the street front is arcaded.
  const arcaded = (out: P) => !o.frontOnly || dot(out, F.v) > 0.7;
  prismExcept(world, t, body, Y, H, (_i, _a, _b, out) => !arcaded(out), { mat: MAT.marble, color: MARBLE, collide: SURF.kerb });
  for (const [a, b, out] of edges(body)) {
    if (!arcaded(out)) continue;
    const L = dist(a, b);
    for (let k = 0; k < o.tiers; k++) {
      const y0 = Y + k * tierH, n = Math.max(1, Math.round(L / (k ? 3.6 : 4.4)));
      const bw = L / n;
      arcade(world, t, a, b, out, y0, y0 + tierH, n, bw * (k ? 0.26 : 0.32), y0 + tierH * 0.5, tierH * 0.3, { mat: MAT.marble, color: MARBLE, depth: k ? 0.8 : 1.4, back: [0.42, 0.36, 0.3], door: k ? 0 : 0.6, n: 3 });
    }
  }
  for (let k = 1; k <= o.tiers; k++) chhajja(world, t, body, Y + k * tierH, 0.8, 0.35, MAT.marble, MARBLE);
  // Parapet with gilded domelets along it and chhatris at the corners.
  world.prism(t, body, H, H + 0.9, { mat: MAT.marble, color: MARBLE, uvScale: 0.25 });
  const gilt = { mat: MAT.steel, color: GOLD, kind: 'onion' as const };
  for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) kiosk(world, t, F.p(su * (A - 2.2), sv * (B - 2.2)), H + 0.9, 1.4, { stone: MAT.marble, color: MARBLE, dome: gilt });
  if (!isFar(world))
    for (const [a, b, out] of edges(body)) {
      const L = dist(a, b), n = Math.floor(L / 7.5);
      for (let i = 1; i < n; i++) {
        const p = add(add(a, scale(sub(b, a), i / n)), scale(out, -0.4));
        world.prism(t, ngon(p, 0.3, 4, Math.PI / 4), H + 0.9, H + 2.2, { mat: MAT.marble, color: MARBLE, uvScale: 0.25 });
        domeAt(world, t, p, H + 2.2, 0.4, { kind: 'onion', mat: MAT.steel, color: GOLD, segs: 6, finial: null });
      }
    }
  // Central pavilion, drum and the great gilded dome.
  const a = Math.min(A, B) * 0.44, cv = o.domeFwd * (B - a - 2);
  const pc = F.p(0, cv);
  const pav = rect(F, -a, a, cv - a, cv + a);
  prismExcept(world, t, pav, H, H + 4.2, () => false, { mat: MAT.marble, color: MARBLE });
  for (const [p, q, out] of edges(pav)) arcade(world, t, p, q, out, H, H + 4.2, 3, (dist(p, q) / 3) * 0.3, H + 2, 1.4, { mat: MAT.marble, color: MARBLE, depth: 0.7, back: [0.42, 0.36, 0.3], n: 4 });
  chhajja(world, t, pav, H + 4.2, 0.6, 0.3, MAT.marble, MARBLE);
  world.prism(t, pav, H + 4.2, H + 4.9, { mat: MAT.marble, color: MARBLE, uvScale: 0.25 });
  for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) kiosk(world, t, F.p(su * (a - 0.9), cv + sv * (a - 0.9)), H + 4.9, 0.9, { stone: MAT.marble, color: MARBLE, dome: gilt });
  const R = a * o.dome;
  drum(world, t, pc, H + 4.9, H + 7.4, R * 0.92, MAT.marble, MARBLE, 24);
  // A ring of lotus petals at the dome's foot, then the dome itself.
  world.lathe(t, pc[0], pc[1], [[R * 1.0, H + 7.4], [R * 1.08, H + 7.9], [R * 0.9, H + 8.1]], isFar(world) ? 12 : 24, { mat: MAT.steel, color: GOLD });
  domeAt(world, t, pc, H + 7.9, R, { kind: 'onion', mat: MAT.steel, color: GOLD, segs: 28, finial: 'gold' });
  // Nishan Sahib: the saffron-clad flagpole with the khanda on top.
  // In the forecourt, clear of the street; failing that, on the roof at a front corner.
  const spots: [P, number][] = [[F.p(A * 0.55, B + 7), 0], [F.p(-A * 0.55, B + 7), 0], [F.p(A + 6, B * 0.5), 0], [F.p(-A - 6, B * 0.5), 0], [F.p(A - 4.5, B - 2.2), H + 0.9]];
  const [fp, fy] = spots.find(([p], i) => i === spots.length - 1 || (roadFree(ctx, p, 2) && !pointInPoly(p, ring) && pointInPoly(p, ctx.site ?? []))) ?? spots[spots.length - 1];
  const segs = isFar(world) ? 5 : 8;
  const fh = fy ? 18 : 32;
  world.lathe(t, fp[0], fp[1], [[1.6, fy], [1.6, fy + 0.8], [0.45, fy + 0.8], [0.32, fy + fh - 4], [0.2, fy + fh]], segs, { mat: MAT.marble, color: SAFFRON, collide: SURF.kerb });
  world.lathe(t, fp[0], fp[1], [[0.25, fy + fh], [0.7, fy + fh + 0.6], [0.05, fy + fh + 2.2]], segs, { mat: MAT.steel, color: GOLD });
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
    world.face(t, pts, [[0, 0], [L * 0.25, 0], [L * 0.25, H * 0.25], [0, y0 * 0.25]], { mat: MAT.tank, color: JM_RED, normal: [F.v[0] * s, 0, F.v[1] * s] });
  }
  // North face and the south end.
  world.wall(t, F.p(L / 2, -T), F.p(L / 2, T), 0, H + 0.5 * k, F.u, { mat: MAT.tank, color: JM_RED });
  world.wall(t, F.p(-L / 2, T), F.p(-L / 2, -T), 0, y0 + 0.5 * k, scale(F.u, -1), { mat: MAT.tank, color: JM_RED });
  // Parapets each side of the stair, white along the top (the graduated edge).
  const pw = 0.3 * k;
  for (const s of [1, -1]) {
    const v0 = s * (T - pw), v1 = s * T;
    const q = (u: number, v: number, dy: number): V3 => { const p = F.p(u, v); return [p[0], hyp(u) + dy, p[1]]; };
    world.face(t, [q(-L / 2, v0, 0.5 * k), q(L / 2, v0, 0.5 * k), q(L / 2, v1, 0.5 * k), q(-L / 2, v1, 0.5 * k)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.marble, color: JM_WHITE, normal: [0, 1, 0] });
    world.face(t, [q(-L / 2, v0, 0), q(L / 2, v0, 0), q(L / 2, v0, 0.5 * k), q(-L / 2, v0, 0.5 * k)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: JM_RED, normal: [-F.v[0] * s, 0, -F.v[1] * s] });
  }
  // The stair up the hypotenuse.
  const n = far ? 1 : Math.round(44 * k);
  for (let i = 0; i < n; i++) {
    const ua = -L / 2 + (i * L) / n, ub = -L / 2 + ((i + 1) * L) / n, ya = hyp(ua), yb = hyp(ub);
    const w = T - pw;
    if (far) {
      const q = (u: number, v: number): V3 => { const p = F.p(u, v); return [p[0], hyp(u), p[1]]; };
      world.face(t, [q(ua, -w), q(ub, -w), q(ub, w), q(ua, w)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: JM_RED, normal: [0, 1, 0] });
      continue;
    }
    const A = F.p(ua, -w), B2 = F.p(ua, w), C = F.p(ub, w), D = F.p(ub, -w);
    world.face(t, [[A[0], ya, A[1]], [B2[0], ya, B2[1]], [B2[0], yb, B2[1]], [A[0], yb, A[1]]], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: [0.8, 0.42, 0.33], normal: [-F.u[0], 0, -F.u[1]] });
    world.face(t, [[A[0], yb, A[1]], [B2[0], yb, B2[1]], [C[0], yb, C[1]], [D[0], yb, D[1]]], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: JM_RED, normal: [0, 1, 0] });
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
        world.face(t, [P3(u, va, ya), P3(u, vb, yb), P3(u, vb, 0, false), P3(u, va, 0, false)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: JM_RED, normal: [F.u[0] * sg, 0, F.u[1] * sg] });
    }
    // Rim wall on the outside, with its white lip.
    const vr = T + R, vo = vr + 0.9 * k;
    world.face(t, [P3(u0, vo, 0, false), P3(u1, vo, 0, false), P3(u1, vo, hc + 0.3 * k), P3(u0, vo, hc + 0.3 * k)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: JM_RED, normal: [F.v[0] * s, 0, F.v[1] * s] });
    world.face(t, [P3(u0, vr, hc), P3(u1, vr, hc), P3(u1, vr, hc + 0.3 * k), P3(u0, vr, hc + 0.3 * k)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: JM_RED, normal: [-F.v[0] * s, 0, -F.v[1] * s] });
    world.face(t, [P3(u0, vr, hc + 0.3 * k), P3(u1, vr, hc + 0.3 * k), P3(u1, vo, hc + 0.3 * k), P3(u0, vo, hc + 0.3 * k)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.marble, color: JM_WHITE, normal: [0, 1, 0] });
    for (const [u, sg] of [[u0, -1], [u1, 1]] as const)
      world.face(t, [P3(u, vr, 0, false), P3(u, vo, 0, false), P3(u, vo, hc + 0.3 * k), P3(u, vr, hc + 0.3 * k)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: JM_RED, normal: [F.u[0] * sg, 0, F.u[1] * sg] });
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
    world.prism(t, pier, 0, H, { mat: MAT.tank, color: JM_RED, collide: SURF.kerb });
    // Graduated sector floor between the piers, at sill height.
    if (!far) {
      const b0 = a1, b1 = ((i + 1) / n) * Math.PI * 2;
      const sec: P[] = [add(c, [Math.cos(b0) * r, Math.sin(b0) * r]), add(c, [Math.cos(b1) * r, Math.sin(b1) * r]), add(c, [Math.cos(b1) * 1.2, Math.sin(b1) * 1.2]), add(c, [Math.cos(b0) * 1.2, Math.sin(b0) * 1.2])];
      world.prism(t, sec, 0, 1.1, { mat: MAT.tank, color: JM_WHITE });
    }
  }
  // Ring beams at mid height and at the top, and the gnomon pillar.
  const ring = (y0: number, y1: number) => world.lathe(t, c[0], c[1], [[r + 0.05, y0], [r + 0.05, y1], [r - 0.95, y1], [r - 0.95, y0]], far ? 12 : 24, { mat: MAT.tank, color: JM_RED });
  ring(3.6, 4.1);
  ring(H - 0.5, H);
  world.lathe(t, c[0], c[1], [[r + 0.15, H], [r + 0.15, H + 0.15], [r - 1.05, H + 0.15]], far ? 12 : 24, { mat: MAT.marble, color: JM_WHITE });
  world.lathe(t, c[0], c[1], [[0.6, 0], [0.6, H], [0.01, H + 0.2]], 8, { mat: MAT.tank, color: JM_WHITE, collide: SURF.kerb });
}

/** Jai Prakash Yantra: a concave hemispherical bowl in a ring wall with radial walkways. */
function emitJaiPrakash(world: TileWorld, c: P, r: number) {
  const t = world.tileAt(c[0], c[1]);
  const far = isFar(world), segs = far ? 10 : 24, H = 2.6;
  world.lathe(t, c[0], c[1], [[r, 0], [r, H], [r - 0.5, H]], segs, { mat: MAT.tank, color: JM_RED, collide: SURF.kerb });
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
      world.prism(t, w, 0.3, H, { mat: MAT.tank, color: JM_RED });
    }
}

// --- Sayyid and Lodi tombs -------------------------------------------------------------------
/**
 * Octagonal tomb (Muhammad Shah Sayyid 1444, Sikandar Lodi 1517, Isa Khan 1547): a low plinth,
 * an arcaded verandah of three arches a side with sloping buttresses at the corners and a deep
 * chhajja, optionally a chhatri over each side, then the central chamber, a 16-sided drum and a
 * dome with a lotus finial. Lime-plastered grey quartzite.
 */
function emitOctTomb(world: TileWorld, ring: P[], o: { chhatris: boolean; tile?: RGB }) {
  const b = obb(ring);
  const t = world.tileAt(b.c[0], b.c[1]);
  const ap = Math.min(b.hu, b.hv); // apothem of the plinth
  const a0 = Math.atan2(b.u[1], b.u[0]) + Math.PI / 8;
  const oct = (apo: number) => ngon(b.c, apo / Math.cos(Math.PI / 8), 8, a0);
  const st = { mat: MAT.concrete, color: PLASTER };
  const Y = 1.0, av = ap - 1.3, H1 = Y + 6.4;
  world.prism(t, oct(ap), 0, Y, { mat: MAT.concrete, color: PLASTER, collide: SURF.kerb, uvScale: 0.25 });
  const ver = oct(av);
  prismExcept(world, t, ver, Y, H1, () => false, { ...st, collide: SURF.kerb });
  for (const [a, c, out] of edges(ver)) {
    const L = dist(a, c);
    arcade(world, t, a, c, out, Y, H1, 3, (L / 3) * 0.33, Y + 3.4, 2.2, { ...st, depth: 2.4, back: [0.42, 0.4, 0.36], door: 0.5, n: 4 });
  }
  // Sloping buttresses at the corners.
  for (const p of ver) world.lathe(t, p[0], p[1], [[0.95, Y], [0.62, H1 + 0.9], [0.4, H1 + 1.2], [0.05, H1 + 1.6]], isFar(world) ? 4 : 8, { mat: MAT.concrete, color: PLASTER });
  chhajja(world, t, ver, H1, 0.9, 0.5, MAT.concrete, PLASTER);
  world.prism(t, ver, H1, H1 + 0.9, { mat: MAT.concrete, color: PLASTER, uvScale: 0.25 });
  crenellate(world, t, ver, H1 + 0.9, 1.4, 0.35);
  if (o.chhatris)
    for (const [a, c, out] of edges(ver)) {
      const m = add(scale(add(a, c), 0.5), scale(out, -1.7));
      kiosk(world, t, m, H1 + 0.9, 1.05, { stone: MAT.concrete, color: PLASTER, sides: 8, height: 2.3, dome: { kind: 'lodi', mat: MAT.marble, color: o.tile ?? [0.8, 0.77, 0.7], finial: 'kalash', finialColor: [0.8, 0.77, 0.7] } });
    }
  // Central chamber rising over the verandah, the drum and the dome.
  const ac = ap * 0.6, H2 = H1 + 3.4;
  world.prism(t, oct(ac), H1 + 0.9, H2, { mat: MAT.concrete, color: PLASTER, uvScale: 0.25 });
  if (!isFar(world))
    for (const [a, c, out] of edges(oct(ac))) arcade(world, t, add(a, scale(out, 0.02)), add(c, scale(out, 0.02)), out, H1 + 1.2, H2 - 0.3, 1, dist(a, c) * 0.18, H1 + 1.2 + 1.2, 0.9, { ...st, depth: 0, back: [0.55, 0.52, 0.47], n: 3 });
  world.prism(t, oct(ac + 0.25), H2, H2 + 0.4, { mat: MAT.concrete, color: PLASTER, uvScale: 0.25 });
  crenellate(world, t, oct(ac), H2 + 0.4, 1.2, 0.3, 0.2);
  // 16-sided drum (the flat-shaded lathe gives the facets).
  world.lathe(t, b.c[0], b.c[1], [[ac * 0.9, H2 + 0.4], [ac * 0.9, H2 + 2.0], [ac * 0.95, H2 + 2.2]], 16, { mat: MAT.concrete, color: PLASTER });
  domeAt(world, t, b.c, H2 + 2.2, ac * 0.86, { kind: 'lodi', mat: MAT.marble, color: [0.8, 0.77, 0.7], segs: 24, finial: 'kalash', finialColor: [0.8, 0.77, 0.7], collide: SURF.kerb });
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
  const st = { mat: MAT.concrete, color: [0.98, 0.93, 0.84] as RGB };
  const Y = 0.6, H = 9.6;
  F.block(world, t, -s - 0.6, s + 0.6, -s - 0.6, s + 0.6, 0, Y, MAT.redstone, SURF.kerb, WHITE, MAT.sandstonePave);
  prismExcept(world, t, body, Y, H, () => false, { ...st, collide: SURF.kerb });
  edges(body).forEach(([a, c, out], i) => {
    const L = dist(a, c);
    if (i % 2 === 0) arcade(world, t, a, c, out, Y, H, 1, L * 0.3, Y + 4.6, 3.2, { ...st, depth: 1.6, back: [0.45, 0.42, 0.38], door: 0.55, frame: [0.85, 0.7, 0.55], n: 5 });
    else for (const [y0, y1] of [[Y, Y + 4.4], [Y + 4.4, H]]) arcade(world, t, a, c, out, y0, y1, 1, L * 0.26, y0 + 2.2, 1.5, { ...st, depth: 0.5, back: [0.5, 0.45, 0.4], n: 3 });
  });
  world.prism(t, body, H, H + 0.7, { mat: MAT.concrete, color: st.color, uvScale: 0.25 });
  crenellate(world, t, body, H + 0.7, 1.3, 0.3, 0.25);
  // Tall tiled drum: plaster base, then dark blue, turquoise and white bands.
  const R = s * 0.6;
  world.lathe(t, b.c[0], b.c[1], [[R * 1.04, H + 0.7], [R * 1.04, H + 1.6]], 16, { mat: MAT.concrete, color: st.color });
  world.lathe(t, b.c[0], b.c[1], [[R, H + 1.6], [R, H + 2.8]], 16, { mat: MAT.marble, color: [0.18, 0.3, 0.55] });
  world.lathe(t, b.c[0], b.c[1], [[R, H + 2.8], [R, H + 4.0]], 16, { mat: MAT.marble, color: [0.25, 0.6, 0.62] });
  world.lathe(t, b.c[0], b.c[1], [[R, H + 4.0], [R * 1.05, H + 4.3], [R * 1.05, H + 4.6], [R * 0.98, H + 4.7]], 16, { mat: MAT.marble, color: [0.9, 0.9, 0.85] });
  domeAt(world, t, b.c, H + 4.7, R * 0.98, { kind: 'onion', mat: MAT.marble, color: [0.2, 0.5, 0.58], segs: 24, finial: 'kalash', finialColor: [0.25, 0.6, 0.62], collide: SURF.kerb });
}

/**
 * Square Lodi tomb (Shisha Gumbad, Bara Gumbad; Firoz Shah's at Hauz Khas): from outside two
 * storeys of niches either side of a tall central arch on each face, a tile band, a parapet of
 * merlons with corner turrets, a low 16-sided drum and the dome.
 */
function emitSquareTomb(world: TileWorld, c: P, u: P, s: number, H: number, o: { tile?: RGB; y0?: number; domeK?: number } = {}) {
  const F = new Frame(c, u);
  const t = world.tileAt(c[0], c[1]);
  const st = { mat: MAT.concrete, color: PLASTER };
  const Y = (o.y0 ?? 0) + 0.8;
  F.block(world, t, -s - 0.8, s + 0.8, -s - 0.8, s + 0.8, o.y0 ?? 0, Y, MAT.concrete, SURF.kerb, PLASTER);
  const body = rect(F, -s, s, -s, s);
  prismExcept(world, t, body, Y, H, () => false, { ...st, collide: SURF.kerb });
  const p = s * 0.4;
  for (const [a, b, out] of edges(body)) {
    const d = norm(sub(b, a));
    const at = (x: number) => add(a, scale(d, x));
    const L = dist(a, b);
    for (const [x0, x1] of [[0, s - p], [s + p, L]] as const)
      for (const [y0, y1] of [[Y, (Y + H) / 2], [(Y + H) / 2, H]]) arcade(world, t, at(x0), at(x1), out, y0, y1, 1, (s - p) * 0.26, y0 + (y1 - y0) * 0.45, (y1 - y0) * 0.3, { ...st, depth: 0.6, back: [0.48, 0.45, 0.4], n: 3 });
    arcade(world, t, at(s - p), at(s + p), out, Y, H, 1, p - 0.9, Y + (H - Y) * 0.5, (H - Y) * 0.32, { ...st, depth: 1.5, back: [0.42, 0.4, 0.36], door: 0.5, n: 5 });
    if (o.tile) world.wall(t, add(a, scale(out, 0.04)), add(b, scale(out, 0.04)), H - 1.25, H - 0.85, out, { mat: MAT.marble, color: o.tile });
  }
  world.prism(t, body, H, H + 0.9, { mat: MAT.concrete, color: PLASTER, uvScale: 0.25 });
  crenellate(world, t, body, H + 0.9, 1.4, 0.35);
  for (const q of body) guldasta(world, t, q, Y, H - Y + 2.6, 0.55, MAT.concrete, PLASTER);
  const R = s * (o.domeK ?? 0.72);
  world.lathe(t, c[0], c[1], [[R * 1.02, H + 0.3], [R * 1.02, H + 1.7], [R * 1.06, H + 1.9]], 16, { mat: MAT.concrete, color: PLASTER });
  domeAt(world, t, c, H + 1.9, R, { kind: 'lodi', mat: MAT.marble, color: [0.8, 0.77, 0.7], segs: 24, finial: 'kalash', finialColor: [0.8, 0.77, 0.7], collide: SURF.kerb });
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
  const Yp = 1.6;
  F.block(world, t, -A, A, -B, B, 0, Yp, MAT.concrete, SURF.kerb, PLASTER, MAT.sandstonePave);
  const s = Math.min(9.6, A * 0.42);
  emitSquareTomb(world, F.p(A - s - 1.2, 0), u, s, Yp + 13.5, { y0: Yp, domeK: 0.78 });
  // Mosque along the west edge, its five arches facing east.
  const u0 = -A + 0.6, u1 = -A + 9, hw = Math.min(B - 1, 16);
  const m = rect(F, u0, u1, -hw, hw);
  prismExcept(world, t, m, Yp, Yp + 8, (_i, _a, _b, out) => dot(out, u) < 0.9, { mat: MAT.concrete, color: PLASTER, collide: SURF.kerb });
  arcade(world, t, F.p(u1, -hw), F.p(u1, hw), u, Yp, Yp + 8, 5, (2 * hw / 5) * 0.32, Yp + 3.6, 2.6, { mat: MAT.concrete, color: PLASTER, depth: 1.8, back: [0.62, 0.5, 0.4], frame: [0.66, 0.36, 0.28], door: 0.55, n: 4 });
  crenellate(world, t, m, Yp + 8, 1.3, 0.3);
  for (const vv of [-hw * 0.6, 0, hw * 0.6]) {
    const dc = F.p((u0 + u1) / 2, vv);
    world.lathe(t, dc[0], dc[1], [[3, Yp + 8], [3, Yp + 8.8]], 12, { mat: MAT.concrete, color: PLASTER });
    domeAt(world, t, dc, Yp + 8.8, vv === 0 ? 3.4 : 2.8, { kind: 'lodi', mat: MAT.marble, color: [0.8, 0.77, 0.7], segs: 16, finial: 'kalash', finialColor: [0.8, 0.77, 0.7] });
  }
}

/** One wing of the Hauz Khas madrasa: a long arcaded hall with domed pavilions on its roof. */
function emitMadrasaWing(world: TileWorld, ring: P[]) {
  const b = obb(ring);
  const t = world.tileAt(b.c[0], b.c[1]);
  const F = new Frame(b.c, b.u);
  const A = b.hu, B = Math.max(3, b.hv), H = 6.4;
  const hall = rect(F, -A, A, -B, B);
  prismExcept(world, t, hall, 0, H, (_i, a, c) => dist(a, c) < B * 2.5, { mat: MAT.concrete, color: PLASTER, collide: SURF.kerb });
  for (const [a, c, out] of edges(hall)) {
    const L = dist(a, c);
    if (L < B * 2.5) continue;
    const n = Math.round(L / 3.6);
    arcade(world, t, a, c, out, 0, H, n, (L / n) * 0.34, 3.2, 1.9, { mat: MAT.concrete, color: PLASTER, depth: 2.2, back: [0.45, 0.42, 0.38], n: 4 });
  }
  chhajja(world, t, hall, H, 0.6, 0.3, MAT.concrete, PLASTER);
  world.prism(t, hall, H, H + 0.8, { mat: MAT.concrete, color: PLASTER, uvScale: 0.25 });
  const n = Math.max(1, Math.round((2 * A) / 22));
  for (let i = 0; i < n; i++) {
    const uu = -A + ((i + 0.5) * 2 * A) / n;
    kiosk(world, t, F.p(uu, 0), H + 0.8, Math.min(2.2, B * 0.6), { stone: MAT.concrete, color: PLASTER, sides: 8, height: 3, dome: { kind: 'lodi', mat: MAT.marble, color: [0.8, 0.77, 0.7], finial: 'kalash', finialColor: [0.8, 0.77, 0.7] } });
  }
}

// --- Hook -------------------------------------------------------------------------------------
type Build = (w: TileWorld, ring: P[], ctx: HeritageCtx) => void;
const SPECS: { zone: string; name: string; re: RegExp; all?: boolean; build: Build }[] = [
  { zone: 'starter', name: 'Gurdwara Sis Ganj Sahib', re: /^Gurdwara Sis Ganj Sahib$/i, build: (w, r, x) => emitGurdwara(w, r, x, roadNear(x, r, /^Chandni Chowk$/i), { tiers: 3, domeFwd: 0.55, dome: 0.62, inset: 0.6, frontOnly: true }) },
  { zone: 'central', name: 'Gurdwara Bangla Sahib', re: /^Gurdwara Bangla Sahib|^Gurudwara Bangla Sahib/i, build: (w, r, x) => emitGurdwara(w, r, x, roadNear(x, r, /^Ashoka Road$/i), { tiers: 2, domeFwd: 0, dome: 0.82 }) },
  { zone: 'central', name: 'Jantar Mantar: Samrat Yantra', re: /^Samrat Yantra$/i, build: (w, r) => emitSamrat(w, centroid(r)) },
  { zone: 'central', name: 'Jantar Mantar: Ram Yantra', re: /^Ram Yantra$/i, all: true, build: (w, r) => emitRamYantra(w, centroid(r), Math.min(obb(r).hu, obb(r).hv) - 0.1) },
  { zone: 'central', name: 'Jantar Mantar: Jai Prakash Yantra', re: /^Jai Prakash Yantra$/i, all: true, build: (w, r) => emitJaiPrakash(w, centroid(r), Math.min(obb(r).hu, obb(r).hv)) },
  { zone: 'central', name: 'Jantar Mantar: Misra Yantra', re: /^Misra Yantra$/i, build: (w, r) => emitSamrat(w, centroid(r), 0.36) },
  { zone: 'lodhi', name: 'Tomb of Muhammad Shah Sayyid', re: /^Tomb of Muhammad Shah/i, build: (w, r) => emitOctTomb(w, r, { chhatris: true }) },
  { zone: 'lodhi', name: 'Tomb of Sikandar Lodi', re: /^Tomb of Sikandar Lodh?i$/i, build: (w, r) => emitOctTomb(w, r, { chhatris: false }) },
  { zone: 'lodhi', name: "Isa Khan's Tomb", re: /^Isa Khan.?s Tomb$/i, build: (w, r) => emitOctTomb(w, r, { chhatris: true, tile: [0.55, 0.68, 0.72] }) },
  { zone: 'lodhi', name: 'Sabz Burj', re: /^Sabz Burj$/i, build: (w, r) => emitSabzBurj(w, r) },
  { zone: 'lodhi', name: 'Shisha Gumbad', re: /^Shi?sh[a]? Gumbad$/i, build: (w, r) => { const b = obb(r); emitSquareTomb(w, b.c, b.u, Math.min(b.hu, b.hv) - 0.8, 10.6, { tile: [0.25, 0.45, 0.7] }); } },
  { zone: 'lodhi', name: 'Bara Gumbad', re: /^Bara Gumbad$/i, build: (w, r) => emitBaraGumbad(w, r) },
  { zone: 'south', name: "Firoz Shah Tughlaq's Tomb", re: /^Feroz Shah Tughlaq.?s Tomb$/i, build: (w, r) => { const b = obb(r); emitSquareTomb(w, b.c, b.u, Math.min(7, b.hv - 0.8), 11.5, { domeK: 0.74 }); } },
  { zone: 'south', name: 'Hauz Khas Madrasa', re: /^Hauz Khas Madrasa (West|North) Wing$/i, all: true, build: (w, r) => emitMadrasaWing(w, r) },
];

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
    const found = ctx.ways.filter((w) => ctx.closed(w) && (sp.re.test(nameOf(w.tags)) || sp.re.test(w.tags.name ?? '')) && !w.tags.highway);
    for (const w of sp.all ? found : found.slice(0, 1)) {
      const r = positive(cleanRing(ctx.ring(w)));
      if (r.length < 3 || ctx.beyondSeam(centroid(r))) continue;
      const c = centroid(r), a0 = Math.abs(signedArea(r));
      let site: P[] | undefined, sa = Infinity;
      for (const o of ctx.ways) {
        if (o === w || !ctx.closed(o) || o.tags.highway || o.tags.building) continue;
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
    }
  }
  landmarkReport(ctx.zone, ctx.net);
  return used;
}

export type { Tile };
