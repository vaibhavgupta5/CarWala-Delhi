import { type P, add, sub, scale, dot, norm, perp, dist, obb, cleanRing, positive, centroid } from './geo.ts';
import { MAT, SURF, PROP, type TileWorld, type Tile, type RGB, type V3 } from './mesh.ts';
import {
  Frame, ngon, arcade, portal, prismExcept, edges, chhajja, crenellate, gatehouse, domeAt, drum, kiosk, guldasta, measure, isFar, roadClear,
  MARBLE, BUFF, SHADOW, WHITE,
} from './landmarks-kit.ts';

/**
 * Hero landmarks, built procedurally from their OSM footprints to the real buildings'
 * proportions (see the README's monuments section for the figures used):
 * the Red Fort's gates (Lahori Gate: pishtaq, octagonal towers with chhatris, the screen of seven
 * chhatris) and walls, Shahjahanabad's city gates, the Jama Masjid, India Gate and its canopy,
 * and Humayun's Tomb. More monuments are in landmarks-heritage.ts; the shared kit (arches,
 * domes, chhatris, gatehouses) is in landmarks-kit.ts.
 */

const SAND: RGB = [1, 1, 1];
/** Grey-buff quartzite with lime pointing (the city gates). */
const GATE_STONE: RGB = [1, 0.95, 0.86];
const RED_TRIM: RGB = [0.72, 0.38, 0.3];

/** A frame at c whose +v axis is `vDir`. */
const frameV = (c: P, vDir: P) => new Frame(c, [vDir[1], -vDir[0]]);

/** Small domed pavilion (chhatri): four columns, a slab, an onion dome. */
export function chhatri(world: TileWorld, t: Tile, c: P, y: number, s: number, stone: number = MAT.redstone) {
  kiosk(world, t, c, y, s, { stone, color: SAND, dome: { kind: 'onion', mat: MAT.marble, color: MARBLE } });
}

/** Mughal onion dome on a short drum, white marble with dark ribs, plus finial. */
export function dome(world: TileWorld, t: Tile, c: P, y: number, r: number, segs = 20, collide = false) {
  domeAt(world, t, c, y, r, { kind: 'onion', mat: MAT.dome, color: MARBLE, segs, ribs: Math.max(8, Math.round(segs * 1.2)), collide: collide ? SURF.kerb : undefined, finial: 'gold' });
}

function octTower(world: TileWorld, t: Tile, c: P, r: number, h: number, mat: number, collide = true) {
  world.lathe(t, c[0], c[1], [[r, 0], [r * 0.93, h], [r * 1.12, h], [r * 1.12, h + 0.6], [0.01, h + 0.6]], 8, { mat, uWraps: 4, collide: collide ? SURF.kerb : undefined });
}

// --- Gates ------------------------------------------------------------------------------------
/**
 * Monumental gate in an OSM footprint. `outward` points away from the fort/city. Big footprints
 * (the Red Fort's Lahori and Delhi gates) get the fort gate; small ones (Shahjahanabad's Delhi,
 * Turkman and Ajmeri gates) the city gate.
 */
export function emitGate(world: TileWorld, footprint: P[], outward: P, H: number) {
  const box = obb(positive(cleanRing(footprint)));
  // u along the wall (long side); v through the gate, pointing outward.
  let u = box.u;
  let v = perp(u);
  if (dot(v, outward) < 0) {
    u = scale(u, -1);
    v = perp(u);
  }
  const f = new Frame(box.c, u);
  const at = `${Math.round(box.c[0])},${Math.round(box.c[1])}`;
  if (box.hu < 13) measure(world, `City gate @${at}`, () => cityGate(world, f, box.hu, box.hv));
  else if (H >= 19) measure(world, H >= 24 ? 'Red Fort: Lahori Gate' : `Red Fort gate @${at}`, () => fortGate(world, f, box.hu, Math.max(box.hv, 7)));
  else measure(world, `Mughal gateway @${at}`, () => gardenGate(world, f, box.hu, Math.max(box.hv, 6)));
}

/**
 * Mughal garden gateway (the gates of Humayun's Tomb, 16 m high): a two-storey red sandstone
 * gatehouse with a marble-framed pishtaq on both faces, two tiers of niches either side, and
 * chhatris on the roof.
 */
function gardenGate(world: TileWorld, f: Frame, hu: number, hv: number) {
  const t = world.tileAt(f.c[0], f.c[1]);
  const H = 15;
  const half = Math.min(hu * 0.42, 8.5);
  gatehouse(world, t, {
    F: f, u0: -hu, u1: hu, v0: -hv, v1: hv, y0: 0, H,
    pass: { w: 4.2, spring: 5.6, rise: 3.6 },
    portal: { w: Math.min(5, half - 1.6), spring: 9.4, rise: 3.8, depth: Math.min(2.4, hv * 0.3), half }, sideTiers: 2, both: true,
    mat: MAT.redstone, color: SAND, frame: MARBLE, collide: SURF.kerb, colInset: 0.6,
  });
  const top = [f.p(-hu, -hv), f.p(hu, -hv), f.p(hu, hv), f.p(-hu, hv)];
  world.prism(t, top, H, H + 0.9, { mat: MAT.redstone, color: SAND, uvScale: 0.25 });
  crenellate(world, t, top, H + 0.9, 1.5, 0.4);
  for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) chhatri(world, t, f.p(su * (hu - 2), sv * (hv - 2)), H + 0.9, 1.5);
  for (const su of [-1, 1]) chhatri(world, t, f.p(su * half * 0.5, hv - 1.6), H + 0.9, 1.0, MAT.marble);
}

/**
 * Shahjahanabad's city gates (1638-49; Delhi, Turkman and Ajmeri Gate are about 18 x 14 m):
 * a squat block of grey quartzite dressed in red sandstone, a pointed archway through it inside
 * a deep pishtaq on both faces, two tiers of niches either side and a battlemented parapet.
 */
function cityGate(world: TileWorld, f: Frame, hu: number, hv: number) {
  const t = world.tileAt(f.c[0], f.c[1]);
  const H = 12.5;
  gatehouse(world, t, {
    F: f, u0: -hu, u1: hu, v0: -hv, v1: hv, y0: 0, H,
    pass: { w: 3.0, spring: 5.2, rise: 3.6 },
    portal: { w: 4.1, spring: 6.4, rise: 4.6, depth: 1.3, half: hu * 0.58 }, sideTiers: 2, both: true,
    mat: MAT.concrete, color: GATE_STONE, frame: RED_TRIM, collide: SURF.kerb, colInset: 1,
  });
  const top = [f.p(-hu, -hv), f.p(hu, -hv), f.p(hu, hv), f.p(-hu, hv)];
  world.prism(t, top, H, H + 1, { mat: MAT.concrete, color: GATE_STONE, uvScale: 0.25 });
  chhajja(world, t, top, H, 0.5, 0.3, MAT.redstone, SAND);
  crenellate(world, t, top, H + 1, 1.5, 0.45);
}

/**
 * Red Fort gate (Lahori Gate, 1639): a three-storey red sandstone gatehouse with a great
 * marble-framed pishtaq, the passage at its back; half-octagonal towers either side crowned by
 * open octagonal chhatris; over the gate a screen of seven small marble-domed chhatris between
 * two slender minarets. Main block 21 m, towers 23.5 m, chhatri tops about 33 m.
 */
function fortGate(world: TileWorld, f: Frame, hu: number, hv: number) {
  const t = world.tileAt(f.c[0], f.c[1]);
  const cw = hu * 0.49, rt = (hu - cw) / 2, H = 21;
  gatehouse(world, t, {
    F: f, u0: -cw, u1: cw, v0: -hv, v1: hv, y0: 0, H,
    pass: { w: 4.4, spring: 8.2, rise: 4.8 },
    portal: { w: Math.min(6.4, cw * 0.5), spring: 13.4, rise: 5.6, depth: 3.2, half: cw * 0.68 }, sideTiers: 3,
    mat: MAT.redstone, color: SAND, frame: MARBLE, collide: SURF.kerb, colInset: 0.5,
  });
  const top = [f.p(-cw, -hv), f.p(cw, -hv), f.p(cw, hv), f.p(-cw, hv)];
  world.prism(t, top, H, H + 1.2, { mat: MAT.redstone, color: SAND, uvScale: 0.25 });
  crenellate(world, t, top, H + 1.2, 1.5, 0.45);
  // The screen of seven chhatris over the gate, between two slender minarets.
  for (let i = 0; i < 7; i++) chhatri(world, t, f.p(-cw * 0.72 + (i * cw * 1.44) / 6, hv - 1.6), H + 1.2, 0.95);
  for (const s of [-1, 1]) guldasta(world, t, f.p(s * (cw - 0.6), hv - 0.6), H, 7.5, 0.55, MAT.redstone, SAND);
  // Half-octagonal towers, arcaded in three tiers on their outer faces.
  for (const s of [-1, 1]) {
    const c = f.p(s * (cw + rt), hv - rt);
    const oct = ngon(c, rt / Math.cos(Math.PI / 8), 8, Math.atan2(f.u[1], f.u[0]) + Math.PI / 8);
    const TH = H + 2.5;
    prismExcept(world, t, oct, 0, TH, (_i, _a, _b, out) => dot(out, f.v) < -0.3, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
    for (const [a, b, out] of edges(oct)) {
      if (dot(out, f.v) < -0.3) continue;
      for (let k = 0; k < 3; k++) {
        const y0 = (k * TH) / 3, y1 = ((k + 1) * TH) / 3;
        arcade(world, t, a, b, out, y0, y1, 1, dist(a, b) * 0.28, y0 + (y1 - y0) * 0.45, (y1 - y0) * 0.33, { mat: MAT.redstone, color: SAND, depth: 0.7, frame: MARBLE, alfiz: false, n: 3 });
      }
    }
    world.prism(t, oct, TH, TH + 1.1, { mat: MAT.redstone, color: SAND, uvScale: 0.25 });
    crenellate(world, t, oct, TH + 1.1, 1.4, 0.4);
    kiosk(world, t, c, TH + 1.1, rt * 0.52, { stone: MAT.redstone, color: SAND, sides: 8, height: 3.9, domeK: 0.62, dome: { kind: 'onion', mat: MAT.marble, color: MARBLE } });
  }
}

/** Merlons (battlement teeth) along a polyline at height y. */
function merlons(world: TileWorld, t: Tile, a: P, b: P, y: number, inset: P, mat: number) {
  const L = dist(a, b);
  const d = norm(sub(b, a));
  const yaw = Math.atan2(d[0], d[1]) + Math.PI / 2;
  for (let s = 1.3; s < L - 0.6; s += 2.6) {
    const p = add(add(a, scale(d, s)), inset);
    world.prop(t, PROP.merlon, p[0], y, p[1], yaw, 0.7, 0.8, 0.35);
  }
  void mat;
}

/** Wall mapped as a footprint polygon: extrude, crenellate the rim. */
export function emitWallPoly(world: TileWorld, ring: P[], H: number) {
  const r = positive(cleanRing(ring));
  if (r.length < 3) return;
  const c = centroid(r);
  const t = world.tileAt(c[0], c[1]);
  world.prism(t, r, 0, H, { mat: MAT.redstone, collide: SURF.kerb, uvScale: 0.25 });
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    if (dist(a, b) < 3) continue;
    const out = norm([b[1] - a[1], -(b[0] - a[0])]);
    merlons(world, t, a, b, H, scale(out, -0.4), MAT.redstone);
  }
}

/** Wall mapped as a line: thick battlemented wall with bastions at the turns. */
export function emitWallLine(world: TileWorld, pts: P[], hw: number, H: number) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const L = dist(a, b);
    if (L < 0.5) continue;
    const d = norm(sub(b, a)), n = perp(d);
    const n2 = Math.max(1, Math.ceil(L / 40));
    for (let k = 0; k < n2; k++) {
      const p = add(a, scale(d, (L * k) / n2)), q = add(a, scale(d, (L * (k + 1)) / n2));
      const t = world.tileAt((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
      const ring: P[] = [add(p, scale(n, -hw)), add(q, scale(n, -hw)), add(q, scale(n, hw)), add(p, scale(n, hw))];
      world.prism(t, ring, 0, H, { mat: MAT.redstone, collide: SURF.kerb, uvScale: 0.25 });
      merlons(world, t, add(p, scale(n, hw)), add(q, scale(n, hw)), H, scale(n, -0.4), MAT.redstone);
      merlons(world, t, add(p, scale(n, -hw)), add(q, scale(n, -hw)), H, scale(n, 0.4), MAT.redstone);
    }
  }
  // Bastions where the wall turns, and at the ends.
  for (let i = 0; i < pts.length; i++) {
    let turn = 1;
    if (i > 0 && i < pts.length - 1) {
      const d0 = norm(sub(pts[i], pts[i - 1])), d1 = norm(sub(pts[i + 1], pts[i]));
      turn = 1 - dot(d0, d1);
    }
    if (turn < 0.06) continue;
    const t = world.tileAt(pts[i][0], pts[i][1]);
    // As wide as the road beside it leaves room for (it flares by 12% at the top); none at all where
    // even one just thicker than the wall would stand in the carriageway.
    const r = [2.2, 1.8, 1.45, 1.15].map((k) => hw * k).find((q) => roadClear(pts[i], q * 1.12 + 0.4));
    if (!r) continue;
    octTower(world, t, pts[i], r, H + 2, MAT.redstone);
    if (i % 2 === 0) chhatri(world, t, pts[i], H + 2.6, 2.2);
  }
}

// --- Jama Masjid ------------------------------------------------------------------------------
/**
 * Jama Masjid (1656) from its OSM multipolygon (outer = plinth, inner = courtyard). Local frame:
 * u points east (towards the main gate), v north. The prayer hall (61 x 27 m in reality) faces
 * east across the courtyard, Mecca at its back: eleven arches with the tall central pishtaq,
 * three white marble domes striped in black, two 41 m minarets striped in marble with three
 * balconies; three gatehouses (the east one the grandest) up long flights of steps.
 */
export function emitJamaMasjid(world: TileWorld, outer: P[]) {
  measure(world, 'Jama Masjid', () => jamaMasjid(world, outer));
}

function jamaMasjid(world: TileWorld, outer: P[]) {
  const box = obb(positive(cleanRing(outer)));
  // Pick the box axis closest to east (-x in our frame).
  const east: P = [-1, 0];
  const cands = [box.u, perp(box.u), scale(box.u, -1), scale(perp(box.u), -1)];
  const u = cands.reduce((best, c) => (dot(c, east) > dot(best, east) ? c : best));
  const along = Math.abs(dot(u, box.u)) > 0.5;
  const A = along ? box.hu : box.hv; // half extent east-west
  const B = along ? box.hv : box.hu; // half extent north-south
  const f = new Frame(box.c, u);
  // v = perp(u); flip it via vs so +v is north.
  const vs = dot(perp(u), [0, 1]) >= 0 ? 1 : -1;
  const P2 = (uu: number, vv: number) => f.p(uu, vv * vs);
  const D2 = (du: number, dv: number) => norm(sub(P2(du, dv), P2(0, 0)));
  const t = world.tileAt(box.c[0], box.c[1]);
  const Y = 5.5; // plinth height
  const blk = (u0: number, u1: number, v0: number, v1: number, y0: number, y1: number, mat: number, collide?: number, color?: RGB, top?: number) => {
    const ring = [P2(u0, v0), P2(u1, v0), P2(u1, v1), P2(u0, v1)];
    world.prism(t, ring, y0, y1, { mat, collide, color, top, uvScale: 0.25 });
  };
  const rect2 = (u0: number, u1: number, v0: number, v1: number) => [P2(u0, v0), P2(u1, v0), P2(u1, v1), P2(u0, v1)];
  const red = { mat: MAT.redstone, color: SAND };
  const eU = A - 7; // east edge of plinth core (gates protrude beyond)
  const nV = B - 5;
  // Plinth and courtyard floor.
  blk(-A, eU, -nV, nV, 0, Y, MAT.redstone, SURF.kerb, SAND, MAT.sandstonePave);
  // Gate bases.
  blk(eU, A, -14, 14, 0, Y, MAT.redstone, SURF.kerb, SAND, MAT.sandstonePave);
  blk(-16, 8, nV, B, 0, Y, MAT.redstone, SURF.kerb, SAND, MAT.sandstonePave);
  blk(-16, 8, -B, -nV, 0, Y, MAT.redstone, SURF.kerb, SAND, MAT.sandstonePave);

  // Prayer hall on the west side: its east face is an arcade of five arches either side of the
  // central pishtaq, marble-framed, under a marble band.
  const hallE = -A + 25, hw = 37;
  const eastO = D2(1, 0);
  prismExcept(world, t, rect2(-A, hallE, -hw, hw), Y, Y + 15, (_i, _a, _b, out) => dot(out, eastO) < 0.9, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
  for (const [v0, v1] of [[-hw, -11], [11, hw]]) {
    arcade(world, t, P2(hallE, v0), P2(hallE, v1), eastO, Y, Y + 12.6, 5, 1.85, Y + 6.8, 3.4, { ...red, depth: 2.4, back: [0.36, 0.26, 0.22], door: 0.55, frame: MARBLE, n: 5 });
    world.wall(t, P2(hallE, v0), P2(hallE, v1), Y + 12.6, Y + 13.4, eastO, { mat: MAT.marble, color: MARBLE });
    world.wall(t, P2(hallE, v0), P2(hallE, v1), Y + 13.4, Y + 15, eastO, { mat: MAT.redstone, color: SAND, uScale: 0.25, vScale: 0.25 });
  }
  chhajja(world, t, rect2(-A, hallE, -hw, hw), Y + 12.6, 0.9, 0.4, MAT.redstone, SAND);
  // Central pishtaq standing proud of the facade, with slender minarets at its corners.
  prismExcept(world, t, rect2(hallE - 1, hallE + 2.5, -11, 11), Y, Y + 21, (_i, _a, _b, out) => Math.abs(dot(out, eastO)) < 0.5, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
  portal(world, t, P2(hallE + 2.5, -11), P2(hallE + 2.5, 11), eastO, Y, Y + 21, 7, Y + 10.5, 7.5, { ...red, depth: 3.4, back: [0.4, 0.3, 0.25], door: 0.5, frame: MARBLE, n: 7 });
  world.wall(t, P2(hallE + 2.5, -11), P2(hallE + 2.5, 11), Y + 19.6, Y + 20.4, eastO, { mat: MAT.marble, color: MARBLE, u0: 0 });
  for (const vv of [-11, 11]) guldasta(world, t, P2(hallE + 2.3, vv), Y, 24, 0.75, MAT.marble, MARBLE);
  // Three domes on drums, white marble striped in black.
  const dU = -A + 12.5;
  for (const [vv, r] of [[0, 10.5], [-21, 7.5], [21, 7.5]] as const) {
    const c = P2(dU, vv);
    drum(world, t, c, Y + 15, Y + 19, r * 0.95, MAT.redstone, SAND, 24);
    domeAt(world, t, c, Y + 19, r, { kind: 'onion', mat: MAT.dome, color: MARBLE, segs: 28, ribs: vv === 0 ? 36 : 28, collide: SURF.kerb, finial: 'gold' });
  }
  // Minarets at the front corners of the hall: striped, three balconies, chhatri crown.
  for (const vv of [-40, 40]) {
    const c = P2(hallE - 2, vv);
    const H = 40;
    world.lathe(t, c[0], c[1], [[2.6, Y], [2.3, Y + H * 0.35], [2.0, Y + H * 0.68], [1.7, Y + H]], isFar(world) ? 8 : 12, { mat: MAT.stripes, uWraps: 10, vRange: [0, 6], collide: SURF.kerb });
    for (const k of [0.35, 0.68, 0.98]) {
      const y = Y + H * k;
      world.lathe(t, c[0], c[1], [[0.5, y - 0.6], [3.3, y - 0.1], [3.3, y + 0.35], [0.5, y + 0.4]], isFar(world) ? 8 : 16, { mat: MAT.marble, color: MARBLE });
    }
    kiosk(world, t, c, Y + H + 0.4, 1.7, { stone: MAT.marble, color: MARBLE, sides: 8, dome: { kind: 'onion', mat: MAT.marble, color: MARBLE } });
  }
  // Cloisters round the courtyard (N, S, E), arcaded towards it.
  const cl = (u0: number, u1: number, v0: number, v1: number, inward: P) => {
    const w = D2(inward[0], inward[1]);
    const ring = prismExcept(world, t, rect2(u0, u1, v0, v1), Y, Y + 7, (_i, _a, _b, out) => dot(out, w) < 0.9, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
    for (const [a, b, out] of edges(ring)) {
      if (dot(out, w) < 0.9) continue;
      const n = Math.max(1, Math.round(dist(a, b) / 4.6));
      arcade(world, t, a, b, out, Y, Y + 7, n, (dist(a, b) / n) * 0.3, Y + 3.6, 2.4, { ...red, depth: 2.2, back: [0.38, 0.28, 0.24], frame: MARBLE, alfiz: false, n: 3 });
    }
    crenellate(world, t, ring, Y + 7, 1.6, 0.4);
  };
  const cN = nV - 7, cE = eU - 8;
  cl(hallE, -16, cN, nV, [0, -1]);
  cl(8, cE, cN, nV, [0, -1]);
  cl(hallE, -16, -nV, -cN, [0, 1]);
  cl(8, cE, -nV, -cN, [0, 1]);
  cl(cE, eU, -nV, -14, [-1, 0]);
  cl(cE, eU, 14, nV, [-1, 0]);
  // Chhatris at the courtyard's corners.
  for (const [uu, vv] of [[hallE + 2, cN], [hallE + 2, -cN], [cE, cN], [cE, -cN]]) kiosk(world, t, P2(uu, vv), Y + 7, 2.1, { stone: MAT.redstone, color: SAND, dome: { kind: 'onion', mat: MAT.marble, color: MARBLE } });

  // Gatehouses with drive-through passages: east (main, three storeys), north and south.
  const gate = (cu: number, cv: number, out: P, half: number, len: number, H: number, big: boolean) => {
    const o = D2(out[0], out[1]);
    const F = frameV(P2(cu, cv), o);
    gatehouse(world, t, {
      F, u0: -half, u1: half, v0: -len / 2, v1: len / 2, y0: Y, H: Y + H,
      pass: { w: 3.6, spring: Y + 5.6, rise: 3.3 },
      portal: { w: big ? 6.2 : 5.2, spring: Y + (big ? 9 : 8.6), rise: big ? 5.6 : 4, depth: 2.4, half: big ? 8.5 : 7 }, sideTiers: big ? 3 : 2, both: true,
      mat: MAT.redstone, color: SAND, frame: MARBLE, collide: SURF.kerb,
    });
    const roof = [F.p(-half, -len / 2), F.p(half, -len / 2), F.p(half, len / 2), F.p(-half, len / 2)];
    world.prism(t, roof, Y + H, Y + H + 0.8, { mat: MAT.redstone, color: SAND, uvScale: 0.25 });
    crenellate(world, t, roof, Y + H + 0.8, 1.5, 0.4);
    for (const uu of [-half + 2.2, -half * 0.35, half * 0.35, half - 2.2]) chhatri(world, t, F.p(uu, len / 2 - 2), Y + H + 0.8, big ? 1.4 : 1.2, MAT.marble);
    for (const s of [-1, 1]) guldasta(world, t, F.p(s * (half - 0.5), len / 2 - 0.5), Y, H + 5, 0.6, MAT.redstone, SAND);
    dome(world, t, F.p(0, 0), Y + H + 0.8, big ? 4.5 : 3.8, 16);
  };
  gate((eU - 8 + A) / 2, 0, [1, 0], 14, A - (eU - 8), 16, true);
  gate(-4, (nV - 8 + B) / 2, [0, 1], 12, B - (nV - 8), 13, false);
  gate(-4, -(nV - 8 + B) / 2, [0, -1], 12, B - (nV - 8), 13, false);

  // Grand staircases down to the street; the collider is a smooth ramp.
  const stairs = (dir: 'e' | 'n' | 's', w0: number, w1: number, start: number, run: number) => {
    const steps = isFar(world) ? 1 : 22;
    for (let i = 0; i < steps; i++) {
      const y = Y - (i * Y) / steps;
      const a = start + (i * run) / steps, b = start + ((i + 1) * run) / steps;
      if (dir === 'e') blk(a, b, w0, w1, 0, y, MAT.redstone, undefined, SAND, MAT.sandstonePave);
      else if (dir === 'n') blk(w0, w1, a, b, 0, y, MAT.redstone, undefined, SAND, MAT.sandstonePave);
      else blk(w0, w1, -b, -a, 0, y, MAT.redstone, undefined, SAND, MAT.sandstonePave);
    }
    const q = (uu: number, vv: number, y: number): [number, number, number] => {
      const p = P2(uu, vv);
      return [p[0], y, p[1]];
    };
    if (dir === 'e') world.solid(t, [q(start, w0, Y), q(start, w1, Y), q(start + run, w1, 0.02), q(start + run, w0, 0.02)], SURF.kerb);
    else if (dir === 'n') world.solid(t, [q(w0, start, Y), q(w1, start, Y), q(w1, start + run, 0.02), q(w0, start + run, 0.02)], SURF.kerb);
    else world.solid(t, [q(w0, -start, Y), q(w1, -start, Y), q(w1, -start - run, 0.02), q(w0, -start - run, 0.02)], SURF.kerb);
  };
  stairs('e', -11, 11, A, 22);
  stairs('n', -13, 5, B, 20);
  stairs('s', -13, 5, B, 20);
  // Ablution tank in the middle of the courtyard (17 x 15 m).
  const pu = (hallE + cE) / 2;
  blk(pu - 8.5, pu + 8.5, -7.5, 7.5, Y, Y + 0.5, MAT.marble, SURF.kerb, MARBLE);
  blk(pu - 7.8, pu + 7.8, -6.8, 6.8, Y + 0.45, Y + 0.52, MAT.water);
}

export { SAND, MARBLE };

// --- India Gate --------------------------------------------------------------------------------
/** Raised block letters on a face: strokes as quads in (x along the face, y) metres. */
function letters(world: TileWorld, t: Tile, a: P, d: P, o: P, y0: number, text: string, h: number, color: RGB) {
  if (isFar(world)) return;
  const w = h * 0.62, sw = h * 0.16, gap = h * 0.32;
  const GLYPH: Record<string, [number, number][][]> = {
    I: [[[0.35, 0], [0.65, 0], [0.65, 1], [0.35, 1]]],
    N: [[[0, 0], [0.25, 0], [0.25, 1], [0, 1]], [[0.75, 0], [1, 0], [1, 1], [0.75, 1]], [[0.25, 1], [0.25, 0.72], [0.75, 0], [0.75, 0.28]]],
    D: [[[0, 0], [0.25, 0], [0.25, 1], [0, 1]], [[0.25, 0], [0.7, 0], [0.7, 0.18], [0.25, 0.18]], [[0.25, 0.82], [0.7, 0.82], [0.7, 1], [0.25, 1]], [[0.7, 0], [1, 0.25], [1, 0.75], [0.7, 1]]],
    A: [[[0, 0], [0.25, 0], [0.62, 1], [0.38, 1]], [[0.75, 0], [1, 0], [0.62, 1], [0.38, 1]], [[0.2, 0.3], [0.8, 0.3], [0.75, 0.46], [0.25, 0.46]]],
  };
  void sw;
  const total = text.length * w + (text.length - 1) * gap;
  let x = -total / 2;
  for (const ch of text) {
    for (const q of GLYPH[ch] ?? []) {
      const pts: V3[] = q.map(([gx, gy]) => {
        const p = add(add(a, scale(d, x + gx * w)), scale(o, 0.06));
        return [p[0], y0 + gy * h, p[1]];
      });
      world.face(t, pts, [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.marble, color, normal: [o[0], 0, o[1]] });
    }
    x += w + gap;
  }
}

/**
 * India Gate (Lutyens, 1931): the 42 m war-memorial arch at the east end of Kartavya Path, in
 * buff Bharatpur sandstone on a stepped red base (OSM footprint 27.3 x 17.8 m). One great round
 * arch 9.1 m wide (crown at 26 m) through two piers 23 m across and 12.6 m deep, smaller arches in
 * the short faces, a frieze and deep cornice at 29-31 m, the attic carrying INDIA, two stepped
 * stages and the shallow bowl on top. `axis` is the direction of the path through the arch.
 */
export function emitIndiaGate(world: TileWorld, c: P, axis: P) {
  measure(world, 'India Gate', () => indiaGate(world, c, axis));
}

function indiaGate(world: TileWorld, c: P, axis: P) {
  const f = new Frame(c, perp(axis)); // u across the arch, v along the path
  const t = world.tileAt(c[0], c[1]);
  const hu = 11.6, hv = 6.3; // half width and half depth of the body
  const ow = 4.55, spring = 21.7, Ya = 28.5;
  // Red sandstone base in three steps.
  f.block(world, t, -13.65, 13.65, -8.9, 8.9, 0, 0.5, MAT.redstone, SURF.kerb);
  f.block(world, t, -12.9, 12.9, -8.0, 8.0, 0.5, 1.0, MAT.redstone, SURF.kerb);
  f.block(world, t, -12.2, 12.2, -7.1, 7.1, 1.0, 1.5, MAT.redstone, SURF.kerb);
  const Y = 1.5;
  const st = { mat: MAT.marble, color: BUFF };
  // The great arch through both faces.
  arcade(world, t, f.p(-hu, hv), f.p(hu, hv), f.v, Y, Ya, 1, ow, spring, ow, { ...st, depth: 2 * hv, through: true, n: 9 });
  arcade(world, t, f.p(hu, -hv), f.p(-hu, -hv), scale(f.v, -1), Y, Ya, 1, ow, spring, ow, { ...st, depth: 0.02, through: true, n: 9 });
  // Short faces: a smaller arch, blocked below by a doorway.
  for (const s of [-1, 1]) {
    const o = scale(f.u, s);
    arcade(world, t, f.p(s * hu, s > 0 ? -hv : hv), f.p(s * hu, s > 0 ? hv : -hv), o, Y, Ya, 1, 2.3, 12.2, 2.3, { ...st, depth: 1.4, back: [0.5, 0.42, 0.33], door: 0.75, n: 6 });
  }
  world.wallCollider(t, [f.p(-hu, -hv), f.p(-ow, -hv), f.p(-ow, hv), f.p(-hu, hv)], 0, Ya, SURF.kerb);
  world.wallCollider(t, [f.p(ow, -hv), f.p(hu, -hv), f.p(hu, hv), f.p(ow, hv)], 0, Ya, SURF.kerb);
  // Plinth course round the piers and the impost moulding at the springing (outer faces only).
  for (const s of [-1, 1]) {
    const ring = [f.p(s > 0 ? ow : -hu - 0.3, -hv - 0.3), f.p(s > 0 ? hu + 0.3 : -ow, -hv - 0.3), f.p(s > 0 ? hu + 0.3 : -ow, hv + 0.3), f.p(s > 0 ? ow : -hu - 0.3, hv + 0.3)];
    prismExcept(world, t, ring, Y, Y + 2.2, (_i, _a, _b, out) => dot(out, f.u) * s > -0.9, { ...st });
    const imp = [f.p(s > 0 ? ow : -hu - 0.25, -hv - 0.25), f.p(s > 0 ? hu + 0.25 : -ow, -hv - 0.25), f.p(s > 0 ? hu + 0.25 : -ow, hv + 0.25), f.p(s > 0 ? ow : -hu - 0.25, hv + 0.25)];
    prismExcept(world, t, imp, spring - 0.6, spring, (_i, _a, _b, out) => dot(out, f.u) * s > -0.9, { ...st });
  }
  // Frieze and the great cornice.
  f.block(world, t, -hu, hu, -hv, hv, Ya, Ya + 1.1, MAT.marble, undefined, BUFF);
  f.block(world, t, -hu - 0.7, hu + 0.7, -hv - 0.7, hv + 0.7, Ya + 1.1, Ya + 2.3, MAT.marble, undefined, BUFF);
  world.flat(t, [f.p(-hu - 0.7, -hv - 0.7), f.p(hu + 0.7, -hv - 0.7), f.p(hu + 0.7, hv + 0.7), f.p(-hu - 0.7, hv + 0.7)], Ya + 1.1, { mat: MAT.marble, color: BUFF, down: true });
  // Attic with the inscription, a second cornice, two stepped stages and the bowl.
  const y1 = Ya + 2.3;
  f.block(world, t, -hu + 1.2, hu - 1.2, -hv + 1.0, hv - 1.0, y1, y1 + 4.8, MAT.marble, undefined, BUFF);
  for (const s of [1, -1]) {
    const o = scale(f.v, s);
    letters(world, t, f.p(0, s * (hv - 1.0)), scale(f.u, s), o, y1 + 1.4, 'INDIA', 1.9, [0.5, 0.4, 0.3]);
  }
  f.block(world, t, -hu + 0.8, hu - 0.8, -hv + 0.6, hv - 0.6, y1 + 4.8, y1 + 5.5, MAT.marble, undefined, BUFF);
  f.block(world, t, -hu + 3.2, hu - 3.2, -hv + 1.8, hv - 1.8, y1 + 5.5, y1 + 7.6, MAT.marble, undefined, BUFF);
  f.block(world, t, -hu + 5.2, hu - 5.2, -hv + 2.6, hv - 2.6, y1 + 7.6, y1 + 8.8, MAT.marble, undefined, BUFF);
  const yb = y1 + 8.8;
  world.lathe(t, c[0], c[1], [[2.6, yb], [2.6, yb + 0.8], [3.6, yb + 1.5], [3.9, yb + 2.1], [3.3, yb + 2.4], [0.01, yb + 2.0]], isFar(world) ? 10 : 20, { mat: MAT.marble, color: BUFF, uWraps: 6 });
  // The cenotaph under the arch.
  f.block(world, t, -1.6, 1.6, -1.6, 1.6, Y, Y + 0.5, MAT.marble, undefined, [0.25, 0.24, 0.24]);
}

/**
 * The canopy (chhatri) 150 m east of India Gate: 22 m (73 ft) high, four corner piers each of four
 * columns, an entablature and chhajja, a ribbed cupola; Netaji's 8.5 m (28 ft) granite statue under it.
 */
export function emitCanopy(world: TileWorld, c: P) {
  measure(world, 'India Gate canopy', () => canopy(world, c));
}

function canopy(world: TileWorld, c: P) {
  const t = world.tileAt(c[0], c[1]);
  const f = new Frame(c, [1, 0]);
  f.block(world, t, -8, 8, -8, 8, 0, 0.5, MAT.redstone, SURF.kerb);
  f.block(world, t, -7, 7, -7, 7, 0.5, 1.0, MAT.redstone, SURF.kerb);
  f.block(world, t, -6.3, 6.3, -6.3, 6.3, 1.0, 1.6, MAT.marble, SURF.kerb, BUFF);
  const Y = 1.6, Yc = 12.0;
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const pc = f.p(a * 4.6, b * 4.6);
    world.box(t, [pc[0], Y + 0.4, pc[1]], [1.3, 0.4, 1.3], 0, { mat: MAT.marble, color: BUFF, noBottom: true, collide: SURF.kerb });
    for (const [da, db] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const q = add(pc, [da * 0.62, db * 0.62]);
      world.box(t, [q[0], (Y + 0.8 + Yc) / 2, q[1]], [0.3, (Yc - Y - 0.8) / 2, 0.3], 0, { mat: MAT.marble, color: BUFF, noBottom: true });
    }
    world.box(t, [pc[0], Yc + 0.3, pc[1]], [1.35, 0.3, 1.35], 0, { mat: MAT.marble, color: BUFF });
    world.wallCollider(t, [f.p(a * 4.6 - 1, b * 4.6 - 1), f.p(a * 4.6 + 1, b * 4.6 - 1), f.p(a * 4.6 + 1, b * 4.6 + 1), f.p(a * 4.6 - 1, b * 4.6 + 1)], Y, Yc, SURF.kerb);
  }
  // Entablature (with its soffit), chhajja, attic with corner pinnacles, cupola.
  const ent = [f.p(-6, -6), f.p(6, -6), f.p(6, 6), f.p(-6, 6)];
  world.prism(t, ent, Yc + 0.6, Yc + 2.2, { mat: MAT.marble, color: BUFF, uvScale: 0.25 });
  world.flat(t, ent, Yc + 0.6, { mat: MAT.marble, color: BUFF, down: true });
  chhajja(world, t, ent, Yc + 2.2, 0.9, 0.45, MAT.marble, BUFF);
  f.block(world, t, -5.2, 5.2, -5.2, 5.2, Yc + 2.2, Yc + 3.6, MAT.marble, undefined, BUFF);
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) guldasta(world, t, f.p(a * 5.0, b * 5.0), Yc + 3.6, 2.4, 0.35, MAT.marble, BUFF);
  domeAt(world, t, c, Yc + 3.6, 5.0, { kind: 'chhatri', mat: MAT.marble, color: BUFF, segs: 16, finial: 'kalash', finialColor: BUFF });
  // Netaji's statue on its pedestal.
  f.block(world, t, -1.3, 1.3, -1.3, 1.3, Y, Y + 1.4, MAT.redstone, SURF.kerb);
  const s0 = Y + 1.4;
  const fig: [number, number][] = [[0.62, 0], [0.55, 0.6], [0.58, 2.2], [0.78, 3.4], [0.82, 5.4], [1.05, 6.2], [0.4, 6.55], [0.34, 6.75], [0.5, 7.2], [0.47, 7.9], [0.36, 8.3], [0.01, 8.45]];
  world.lathe(t, c[0], c[1], fig.map(([r, y]) => [r, s0 + y] as [number, number]), isFar(world) ? 6 : 10, { mat: MAT.marble, color: [0.2, 0.19, 0.19] });
}

// --- Humayun's Tomb ---------------------------------------------------------------------------
/**
 * Humayun's Tomb (1570): a broad red sandstone plinth ringed by 17 arched cells a side (OSM maps
 * it, 98 x 96 m), and on it the chamfered square mausoleum, about 47 m across: a marble-framed
 * pishtaq in each face, two storeys of framed arched recesses either side and on the chamfers,
 * four octagonal chhatris, and the white marble double dome on its high drum, 47 m to the top of
 * the brass finial.
 */
export function emitMughalTomb(world: TileWorld, footprint: P[]) {
  measure(world, "Humayun's Tomb", () => mughalTomb(world, footprint));
}

function mughalTomb(world: TileWorld, footprint: P[]) {
  const box = obb(positive(cleanRing(footprint)));
  const f = new Frame(box.c, box.u);
  const t = world.tileAt(box.c[0], box.c[1]);
  const A = box.hu, B = box.hv, Y = 6.5;
  const red = { mat: MAT.redstone, color: SAND };
  // Plinth: solid core, arcaded on all four sides, paved on top.
  const plinth = prismExcept(world, t, [f.p(-A, -B), f.p(A, -B), f.p(A, B), f.p(-A, B)], 0, Y, () => false, { mat: MAT.redstone, color: SAND, top: MAT.sandstonePave });
  world.prism(t, plinth, 0, Y, { mat: MAT.redstone, color: SAND, collide: SURF.kerb, noTop: true, uvScale: 0.25 });
  for (const [a, b, out] of edges(plinth)) {
    const aa = add(a, scale(out, 0.02)), bb = add(b, scale(out, 0.02));
    arcade(world, t, aa, bb, out, 0, Y, 17, 1.75, 3.4, 2.4, { ...red, depth: 1.8, back: [0.36, 0.26, 0.22], door: 0.5, frame: MARBLE, n: 3 });
  }
  world.prism(t, plinth, Y, Y + 0.5, { mat: MAT.redstone, color: SAND, top: MAT.sandstonePave, uvScale: 0.25 });
  // Stair up the west face, where visitors come in.
  const west = Math.abs(f.u[0]) > Math.abs(f.v[0]) ? (f.u[0] > 0 ? 'u' : '-u') : f.v[0] > 0 ? 'v' : '-v';
  const sgn = west === 'u' || west === 'v' ? 1 : -1, alongU = west === 'u' || west === '-u';
  const E = alongU ? A : B, run = 12, steps = isFar(world) ? 1 : 16;
  const Q = (along: number, across: number): P => (alongU ? f.p(sgn * along, across) : f.p(across, sgn * along));
  for (let i = 0; i < steps; i++) {
    const a0 = E + (i * run) / steps, a1 = E + ((i + 1) * run) / steps, y = Y + 0.5 - ((i + 0.5) * (Y + 0.5)) / steps;
    world.prism(t, [Q(a0, -5), Q(a1, -5), Q(a1, 5), Q(a0, 5)], 0, y, { mat: MAT.redstone, color: SAND, top: MAT.sandstonePave, uvScale: 0.25 });
  }
  const q3 = (al: number, ac: number, y: number): V3 => { const p = Q(al, ac); return [p[0], y, p[1]]; };
  world.solid(t, [q3(E, -5, Y + 0.5), q3(E, 5, Y + 0.5), q3(E + run, 5, 0.02), q3(E + run, -5, 0.02)], SURF.kerb);

  // Mausoleum: square with chamfered corners.
  const y0 = Y + 0.5, S = Math.min(A, B) * 0.48, k = S * 0.3, H = y0 + 16;
  const oct: P[] = [[-S + k, -S], [S - k, -S], [S, -S + k], [S, S - k], [S - k, S], [-S + k, S], [-S, S - k], [-S, -S + k]].map(([u, v]) => f.p(u, v));
  prismExcept(world, t, oct, y0, H, () => false, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
  const pw = S * 0.42, mid = y0 + 8;
  const bayStyle = { ...red, depth: 1.5, back: [0.34, 0.25, 0.22] as RGB, door: 0.5, frame: MARBLE, n: 4 };
  for (const [a, b, out] of edges(oct)) {
    const L = dist(a, b), d = norm(sub(b, a));
    const main = L > 2 * pw + 1;
    // Chamfers: two storeys of framed recesses. Main faces: the same either side of the pishtaq.
    const spans: [number, number][] = main ? [[0, (L - 2 * pw) / 2], [(L + 2 * pw) / 2, L]] : [[0, L]];
    for (const [s0, s1] of spans) {
      const A0 = add(a, scale(d, s0)), B0 = add(a, scale(d, s1)), w = (s1 - s0) * 0.3;
      arcade(world, t, A0, B0, out, y0, mid, 1, w, y0 + 4.2, 2.8, bayStyle);
      arcade(world, t, A0, B0, out, mid, H, 1, w, mid + 4, 2.8, bayStyle);
    }
    if (!main) continue;
    // The pishtaq, standing 1.6 m proud and 3 m above the roof line.
    const m = scale(add(a, b), 0.5), n0 = add(m, scale(d, -pw)), n1 = add(m, scale(d, pw));
    const ring = [add(n0, scale(out, -0.6)), add(n1, scale(out, -0.6)), add(n1, scale(out, 1.6)), add(n0, scale(out, 1.6))];
    prismExcept(world, t, ring, y0, H + 3, (_i, _a, _b, o2) => Math.abs(dot(o2, out)) < 0.5, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
    portal(world, t, add(n0, scale(out, 1.6)), add(n1, scale(out, 1.6)), out, y0, H + 3, pw - 2.4, y0 + 9.5, 7, { ...red, depth: 3.4, back: [0.32, 0.24, 0.2], door: 0.45, frame: MARBLE, n: 7 });
    for (const p of [add(n0, scale(out, 1.4)), add(n1, scale(out, 1.4))]) guldasta(world, t, p, H + 3, 3.4, 0.45, MAT.marble, MARBLE);
  }
  world.prism(t, oct.map((p) => add(box.c, scale(sub(p, box.c), 1.01))), H, H + 0.8, { mat: MAT.marble, color: MARBLE, uvScale: 0.25 });
  crenellate(world, t, oct, H + 0.8, 1.6, 0.35);
  // Four octagonal chhatris round the dome.
  for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) kiosk(world, t, f.p(su * S * 0.64, sv * S * 0.64), H + 0.8, 2.4, { stone: MAT.redstone, color: SAND, sides: 8, height: 3.6, dome: { kind: 'onion', mat: MAT.marble, color: MARBLE } });
  // High drum, then the great white marble dome and its brass finial.
  const R = S * 0.46;
  drum(world, t, box.c, H + 0.8, H + 5.5, R * 1.04, MAT.marble, MARBLE, 28, SURF.kerb);
  domeAt(world, t, box.c, H + 5.5, R, { kind: 'mughal', mat: MAT.marble, color: MARBLE, segs: 32, collide: SURF.kerb, finial: 'gold' });
}

export { ngon, WHITE, SHADOW };
