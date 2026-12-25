import { vOf } from '../../src/world/delhi/monumentBands.ts';
import { type P, add, sub, scale, dot, norm, perp, dist, obb, cleanRing, positive, centroid } from './geo.ts';
import { MAT, SURF, PROP, type TileWorld, type Tile, type RGB, type V3 } from './mesh.ts';
import {
  Frame, ngon, arcade, portal, prismExcept, edges, crenellate, gatehouse, domeAt, drum, kiosk, guldasta, measure, floodlit, isFar, roadClear,
  band, cell, coursed, courses, eave, flag, domelet, fitRect, stone, tint, RED, WHITE_MARBLE, MARBLE, SHADOW, WHITE, type Course, type Stone,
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
/** Rubble of grey Delhi quartzite (the city gates' bastions). */
const RUBBLE = stone(MAT.oldstone, 0x9c8a78);
/** India Gate's buff Bharatpur sandstone, pinkish in most light. */
const BUFF = stone(MAT.marble, 0xc6a48a);
const BUFF_DEEP: RGB = [BUFF.color[0] * 0.42, BUFF.color[1] * 0.36, BUFF.color[2] * 0.32];
/** Domes of the fort's chhatris: sandstone, a little paler than the walls. */
const RED_DOME: RGB = [1, 0.95, 0.9];
/** Shadowed back of a recess in red sandstone. */
/** Red sandstone where the frame round an arch, cut from the pale slabs, is to be red. */
const RED_FRAME: RGB = tint(MAT.marble, 0x8d4c3a);
const RED_BACK: RGB = [0.42, 0.36, 0.34];

/** A frame at c whose +v axis is `vDir`. */
const frameV = (c: P, vDir: P) => new Frame(c, [vDir[1], -vDir[0]]);

const onion = (color: RGB = MARBLE, mat: number = MAT.marble) => ({ kind: 'onion' as const, mat, color });
/** Small domed pavilion (chhatri): four columns, a bracketed eave, an onion dome. */
export function chhatri(world: TileWorld, t: Tile, c: P, y: number, s: number, st: Stone = RED, dome = onion()) {
  kiosk(world, t, c, y, s, { stone: st, dome });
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
 * gatehouse outlined in marble, a deep pishtaq on both faces, two tiers of niches either side, a star
 * frieze under the battlements and chhatris on the roof.
 */
function gardenGate(world: TileWorld, f: Frame, hu: number, hv: number) {
  const t = world.tileAt(f.c[0], f.c[1]);
  const H = 15;
  const half = Math.min(hu * 0.42, 8.5);
  gatehouse(world, t, {
    F: f, u0: -hu, u1: hu, v0: -hv, v1: hv, y0: 0, H,
    pass: { w: 4.2, spring: 5.6, rise: 3.6 },
    portal: { w: Math.min(5, half - 1.6), spring: 9.4, rise: 3.8, depth: Math.min(2.4, hv * 0.3), half }, sideTiers: 2, both: true,
    s: RED, frame: MARBLE, arch: { boss: 'star', far: 'arcade' }, collide: SURF.kerb, colInset: 0.6,
  });
  const top = [f.p(-hu, -hv), f.p(hu, -hv), f.p(hu, hv), f.p(-hu, hv)];
  coursed(world, t, top, H, [[H + 0.9, 'star']], RED);
  crenellate(world, t, top, H + 0.9, 1.5, 0.55);
  for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) chhatri(world, t, f.p(su * (hu - 2), sv * (hv - 2)), H + 0.9, 1.5);
  for (const su of [-1, 1]) chhatri(world, t, f.p(su * half * 0.5, hv - 1.6), H + 0.9, 1.0, WHITE_MARBLE);
}

/**
 * Shahjahanabad's city gates (1638-49; Delhi, Turkman and Ajmeri Gate are about 18 x 14 m): a high
 * pointed archway in a front of dressed red sandstone, between stout round bastions of grey rubble,
 * all under one row of tall pointed merlons.
 */
function cityGate(world: TileWorld, f: Frame, hu: number, hv: number) {
  const t = world.tileAt(f.c[0], f.c[1]);
  const H = 12.5, half = 4.9, far = isFar(world);
  const sides: Course[] = [[0.7, null], [1.1, 'scroll'], [H - 2, 'niche', 0.25], [H - 1.5, 'scroll'], [H, null]];
  gatehouse(world, t, {
    F: f, u0: -half, u1: half, v0: -hv + 0.5, v1: hv - 0.5, y0: 0, H,
    pass: { w: 3.0, spring: 4.6, rise: 3.0 },
    portal: { w: 3.9, spring: 5.8, rise: 3.9, depth: 1.3, half }, both: true, sides,
    over: { from: 10.3, rows: [[10.7, 'scroll'], [H, 'panel', 1]] },
    s: RED, frame: tint(MAT.marble, 0x9c8a78), arch: { alfiz: false, boss: 'rosette' }, collide: SURF.kerb, colInset: 1,
  });
  // The bastions: round-ended, battered, with string courses; the wall between their fronts stands back.
  const r = (hu - half) / 2, n = far ? 4 : 7;
  for (const s of [-1, 1]) {
    const uc = s * (half + r), ring: P[] = [];
    for (const e of [1, -1]) for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI; ring.push(f.p(uc + Math.cos(a) * r * e, e * (hv - r) + Math.sin(a) * r * e)); }
    const [c0, c1, d0, d1] = fitRect(f, uc - r + (s > 0 ? 0 : 0.6), uc + r - (s > 0 ? 0.6 : 0), -hv + 0.8, hv - 0.8, 4);
    coursed(world, t, ring, 0, [[1.2, null], [1.5, 'scroll', 0.25], [7.4, null], [7.8, 'scroll', 0.25], [H, null]], RUBBLE);
    world.wallCollider(t, [f.p(c0, d0), f.p(c1, d0), f.p(c1, d1), f.p(c0, d1)], 0, H, SURF.kerb);
    if (!far) for (const [a, b, o] of edges(ring)) { const m = add(scale(add(a, b), 0.5), scale(o, -0.3)); if (dist(a, b) < 3) world.prop(t, PROP.merlon, m[0], H, m[1], Math.atan2(b[0] - a[0], b[1] - a[1]) + Math.PI / 2, 0.5, 0.8, 0.25, RUBBLE.merlon); }
    // A slit of a window with its sill, over the string course.
    for (const e of [1, -1]) band(world, t, f.p(uc - 0.7 * e, e * (hv + 0.05)), f.p(uc + 0.7 * e, e * (hv + 0.05)), scale(f.v, e), 8.4, 10.6, 'window', RUBBLE.carve, 0.25);
  }
  crenellate(world, t, [f.p(-half, -hv + 0.5), f.p(half, -hv + 0.5), f.p(half, hv - 0.5), f.p(-half, hv - 0.5)], H, 1.3, 0.6, 0.3);
}

/**
 * Red Fort gate (Lahori Gate, 1639), all of it red sandstone: a front with a great cusped arch, the
 * passage inside it, sunk panels over it; half-octagonal towers of three tiers of niches between
 * string courses, crowned by open octagonal chhatris; over the gate a screen of seven small white
 * marble domes on open arches between two slender minarets, and the flag. Main block 21 m, towers
 * 23.5 m, chhatri tops about 33 m.
 */
function fortGate(world: TileWorld, f: Frame, hu: number, hv: number) {
  const t = world.tileAt(f.c[0], f.c[1]);
  const cw = hu * 0.49, rt = (hu - cw) / 2, H = 21, half = 8.2;
  // Tiers of the towers and of the piers beside the arch, at the same heights.
  const tiers = (n: number, top: number): Course[] => [[1.0, null], [1.4, 'lotus'], [7.0, 'niche', n], [7.5, 'bracket'], [7.8, null], [13.4, 'niche', n], [13.8, 'scroll'], [19.4, 'niche', n], [19.9, 'scroll'], [top, null]];
  gatehouse(world, t, {
    F: f, u0: -cw, u1: cw, v0: -hv, v1: hv, y0: 0, H,
    pass: { w: 4.2, spring: 5.2, rise: 3.0 },
    portal: { w: 6.2, spring: 8.4, rise: 5.2, depth: 3.2, half },
    sides: tiers(0.25, H), over: { from: 14.6, rows: [[15.1, 'scroll'], [17.9, 'panel', 1], [18.5, 'bracket'], [18.8, null], [H, 'panel', 1.5]] },
    s: RED, frame: RED_FRAME, arch: { cusps: 5, lobe: 3, boss: 'rosette' }, collide: SURF.kerb, colInset: 0.5,
  });
  const top = [f.p(-cw, -hv), f.p(cw, -hv), f.p(cw, hv), f.p(-cw, hv)];
  coursed(world, t, top, H, [[H + 0.5, 'lotus'], [H + 1.2, null]], RED);
  crenellate(world, t, top, H + 1.2, 1.7, 0.75);
  // The screen of seven domes over the gate: an open arcade, a dome over each arch.
  const sw = cw * 0.74, sy = H + 1.2, sv = hv - 1.7, sd = 1.3, sh = 3.2;
  for (const [e, v] of [[1, sv], [-1, sv - sd]] as const)
    arcade(world, t, f.p(-sw * e, v), f.p(sw * e, v), scale(f.v, e), sy, sy + sh, 7, (sw / 7) * 0.7, sy + 1.5, 0.95, { mat: MAT.redstone, color: SAND, carve: RED.carve, depth: e > 0 ? sd : 0.02, through: true, n: 3 });
  world.flat(t, [f.p(-sw, sv - sd), f.p(sw, sv - sd), f.p(sw, sv), f.p(-sw, sv)], sy + sh, { mat: MAT.redstone, uvScale: 0.25 });
  for (const s of [-1, 1]) world.wall(t, f.p(s * sw, sv - sd), f.p(s * sw, sv), sy, sy + sh, scale(f.u, s), { mat: MAT.redstone, uScale: 0.25, vScale: 0.25 });
  for (let i = 0; i < 7; i++) domeAt(world, t, f.p(-sw + ((i + 0.5) * 2 * sw) / 7, sv - sd / 2), sy + sh, 0.86, { ...onion(), segs: 10, finial: 'gold' });
  for (const s of [-1, 1]) {
    const p = f.p(s * (sw + 1.0), sv - sd / 2);
    world.lathe(t, p[0], p[1], [[0.62, H], [0.5, sy + 6], [0.85, sy + 6.2], [0.85, sy + 6.45]], isFar(world) ? 5 : 8, { mat: MAT.redstone, uWraps: 1, vRange: [0, 2] });
    kiosk(world, t, p, sy + 6.4, 0.55, { sides: 6, height: 1.5, dome: onion() });
  }
  flag(world, t, f.p(0, sv - sd - 1.2), H + 1.2, 13, 4.2, f.u);
  // Half-octagonal towers.
  for (const s of [-1, 1]) {
    const c = f.p(s * (cw + rt), hv - rt);
    const oct = ngon(c, rt / Math.cos(Math.PI / 8), 8, Math.atan2(f.u[1], f.u[0]) + Math.PI / 8);
    const TH = H + 2.5;
    prismExcept(world, t, oct, 0, TH, (_i, _a, _b, out) => dot(out, f.v) < -0.3, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
    coursed(world, t, oct, 0, [...tiers(0.5, TH - 1.6), [TH - 0.6, 'panel', 0.5], [TH, 'bracket']], RED, { skip: (out) => dot(out, f.v) < -0.3, noTop: true });
    // The ledge over the first tier, and the walk round the top.
    if (!isFar(world)) eave(world, t, oct, 7.6, 0.55, 0.5, RED, (out) => dot(out, f.v) < -0.3);
    world.prism(t, ngon(c, rt / Math.cos(Math.PI / 8) + 0.35, 8, Math.atan2(f.u[1], f.u[0]) + Math.PI / 8), TH, TH + 0.8, { mat: MAT.redstone, color: SAND, uvScale: 0.25 });
    crenellate(world, t, oct, TH + 0.8, 1.6, 0.7, 0.1);
    kiosk(world, t, c, TH + 0.8, rt * 0.5, { sides: 8, height: 4, domeK: 0.66, dome: { ...onion(RED_DOME, MAT.redstone), segs: 20, petals: RED.carve, finial: 'kalash', finialColor: MARBLE } });
  }
}

/** Merlons (battlement teeth) along a polyline at height y. */
function merlons(world: TileWorld, t: Tile, a: P, b: P, y: number, inset: P) {
  const L = dist(a, b);
  const d = norm(sub(b, a));
  const yaw = Math.atan2(d[0], d[1]) + Math.PI / 2;
  const n = Math.floor((L - 0.6) / 2.6);
  for (let i = 0; i < n; i++) {
    const p = add(add(a, scale(d, ((i + 0.5) * L) / n)), inset);
    world.prop(t, PROP.merlon, p[0], y, p[1], yaw, 1.08, 1.05, 0.35, RED.merlon);
  }
}

/** The fort's curtain: dressed stone with a row of blind niches under the battlements. (Lower walls, and far copies, are plain.) */
const curtain = (H: number, far: boolean): Course[] => (far || H < 12 ? [[H, null]] : [[H - 2.8, null], [H - 0.7, 'niche'], [H, null]]);

/** Wall mapped as a footprint polygon: extrude, crenellate the rim. */
export function emitWallPoly(world: TileWorld, ring: P[], H: number) {
  const r = positive(cleanRing(ring));
  if (r.length < 3) return;
  const c = centroid(r);
  const t = world.tileAt(c[0], c[1]);
  floodlit(world, () => {
    coursed(world, t, r, 0, curtain(H, isFar(world)), RED);
    world.wallCollider(t, r, 0, H, SURF.kerb);
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      if (dist(a, b) < 3) continue;
      merlons(world, t, a, b, H, scale(norm([b[1] - a[1], -(b[0] - a[0])]), -0.4));
    }
  });
}

/** Wall mapped as a line: thick battlemented wall with bastions at the turns. */
export function emitWallLine(world: TileWorld, pts: P[], hw: number, H: number) {
  floodlit(world, () => wallLine(world, pts, hw, H));
}

function wallLine(world: TileWorld, pts: P[], hw: number, H: number) {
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
      // Carved along both faces; the ends, inside the next length or a bastion, stay plain.
      coursed(world, t, ring, 0, curtain(H, isFar(world)), RED, { skip: (o) => Math.abs(dot(o, d)) > 0.7 });
      world.wallCollider(t, ring, 0, H, SURF.kerb);
      if (k === 0) world.wall(t, ring[3], ring[0], 0, H, scale(d, -1), { mat: MAT.redstone, uScale: 0.25, vScale: 0.25 });
      if (k === n2 - 1) world.wall(t, ring[1], ring[2], 0, H, d, { mat: MAT.redstone, uScale: 0.25, vScale: 0.25 });
      merlons(world, t, add(p, scale(n, hw)), add(q, scale(n, hw)), H, scale(n, -0.4));
      merlons(world, t, add(p, scale(n, -hw)), add(q, scale(n, -hw)), H, scale(n, 0.4));
    }
  }
  // Bastions where the wall turns, and at the ends.
  for (let i = 0; i < pts.length; i++) {
    let turn = 1, nv: P = [1, 0];
    if (i > 0 && i < pts.length - 1) {
      const d0 = norm(sub(pts[i], pts[i - 1])), d1 = norm(sub(pts[i + 1], pts[i]));
      turn = 1 - dot(d0, d1);
      nv = d0;
    } else nv = norm(sub(pts[i ? i : 1], pts[i ? i - 1 : 0]));
    if (turn < 0.06) continue;
    const t = world.tileAt(pts[i][0], pts[i][1]);
    // As wide as the road beside it leaves room for (it flares by 12% at the top); none at all where
    // even one just thicker than the wall would stand in the carriageway.
    const r = [2.2, 1.8, 1.45, 1.15].map((k) => hw * k).find((q) => roadClear(pts[i], q * 1.12 + 0.4));
    if (!r) continue;
    const a0 = Math.atan2(nv[1], nv[0]) + Math.PI / 8, oct = ngon(pts[i], r, 8, a0), T = H + 2;
    world.wallCollider(t, oct, 0, T, SURF.kerb);
    if (isFar(world)) {
      world.lathe(t, pts[i][0], pts[i][1], [[r, 0], [r, T], [r * 1.08, T + 0.6], [0.01, T + 0.6]], 8, { mat: MAT.redstone, uWraps: 4, vRange: [0, T / 4] });
    } else {
      coursed(world, t, oct, 0, H < 12 ? [[T, null]] : [[T - 5, null], [T - 1.9, 'niche', 0.5], [T, null]], RED, { noTop: true });
      world.prism(t, ngon(pts[i], r * 1.08, 8, a0), T, T + 0.6, { mat: MAT.redstone, uvScale: 0.25 });
      crenellate(world, t, oct, T + 0.6, 1.9, 0.8, 0.2);
    }
    // Domed kiosks on the fort's own bastions only.
    if (H >= 12 && i % 2 === 0) kiosk(world, t, pts[i], T + 0.6, Math.min(2.6, r * 0.45), { sides: 6, height: 3.4, dome: { ...onion(RED_DOME, MAT.redstone), finial: 'kalash', finialColor: MARBLE } });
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

  // Prayer hall on the west side: its east face is an arcade of five cusped arches either side of the
  // central pishtaq, under ten marble panels of black calligraphy.
  const hallE = -A + 25, hw = 37;
  const eastO = D2(1, 0);
  prismExcept(world, t, rect2(-A, hallE, -hw, hw), Y, Y + 15, (_i, _a, _b, out) => dot(out, eastO) < 0.9, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
  for (const [v0, v1] of [[-hw, -11], [11, hw]]) {
    arcade(world, t, P2(hallE, v0), P2(hallE, v1), eastO, Y, Y + 11, 5, 1.95, Y + 5.9, 3.3, { ...red, carve: RED.carve, depth: 2.4, back: RED_BACK, door: 0.55, jali: true, frame: MARBLE, cusps: 4, boss: 'rosette', far: 'arcade' });
    courses(world, t, P2(hallE, v0), P2(hallE, v1), eastO, Y + 11, [[Y + 11.4, 'scroll'], [Y + 13.6, 'callig', 2.5, WHITE], [Y + 14.3, 'bracket'], [Y + 15, null]], RED);
  }
  // Merlons along the front.
  merlons(world, t, P2(hallE, -hw), P2(hallE, hw), Y + 15, scale(eastO, -0.4));
  // Central pishtaq standing proud of the facade: faced in white marble edged in red, a great cusped
  // arch, calligraphy over it, two rows of merlons, slender turrets with lantern domes at the corners.
  prismExcept(world, t, rect2(hallE - 1, hallE + 2.5, -11, 11), Y, Y + 21, (_i, _a, _b, out) => Math.abs(dot(out, eastO)) < 0.5, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
  const pe = hallE + 2.5;
  for (const s of [-1, 1]) courses(world, t, P2(pe, s < 0 ? -11 : 9.4), P2(pe, s < 0 ? -9.4 : 11), eastO, Y, [[Y + 1.2, null], [Y + 7.4, 'niche', 0.25], [Y + 13.6, 'niche', 0.25], [Y + 19.8, 'niche', 0.25], [Y + 21, null]], RED);
  portal(world, t, P2(pe, -9.4), P2(pe, 9.4), eastO, Y, Y + 17.6, 6.6, Y + 9.2, 7.4, { mat: MAT.marble, color: MARBLE, carve: WHITE_MARBLE.carve, depth: 3.4, back: RED_BACK.map((v) => v * 1.2) as RGB, door: 0.5, jali: true, frame: RED_FRAME, alfiz: false, cusps: 6, lobe: 3, boss: 'rosette', far: 'niche' });
  courses(world, t, P2(pe, -9.4), P2(pe, 9.4), eastO, Y + 17.6, [[Y + 19.6, 'callig', 1, WHITE], [Y + 20.2, 'scroll'], [Y + 21, null]], RED);
  crenellate(world, t, rect2(hallE - 1, pe, -11, 11), Y + 21, 1.4, 0.6, 0.3, WHITE_MARBLE.merlon);
  for (const vv of [-11, 11]) {
    const p = P2(hallE + 2.3, vv);
    world.lathe(t, p[0], p[1], [[0.85, Y], [0.7, Y + 22]], isFar(world) ? 5 : 8, { mat: MAT.carving, uWraps: 1, vRange: vOf('flute') });
    world.lathe(t, p[0], p[1], [[0.7, Y + 22], [1.1, Y + 22.3], [1.1, Y + 22.6]], isFar(world) ? 5 : 8, { mat: MAT.marble, color: MARBLE });
    kiosk(world, t, p, Y + 22.6, 0.75, { stone: WHITE_MARBLE, sides: 6, height: 1.9, dome: onion() });
  }
  // Three domes on drums, white marble striped in black.
  const dU = -A + 12.5;
  for (const [vv, r] of [[0, 10.5], [-21, 7.5], [21, 7.5]] as const) {
    const c = P2(dU, vv);
    drum(world, t, c, Y + 15, Y + 19, r * 0.95, MAT.redstone, SAND, 24, undefined, { name: 'arcade', color: WHITE, n: vv === 0 ? 5 : 4 });
    domeAt(world, t, c, Y + 19, r, { kind: 'onion', skin: 'gores', segs: 28, ribs: vv === 0 ? 28 : 24, collide: SURF.kerb, finial: 'gold', petals: WHITE_MARBLE.carve });
  }
  // Minarets at the front corners of the hall: striped, three balconies on brackets, chhatri crown.
  for (const vv of [-40, 40]) {
    const c = P2(hallE - 2, vv);
    const H = 40;
    world.lathe(t, c[0], c[1], [[2.6, Y], [2.3, Y + H * 0.35], [2.0, Y + H * 0.68], [1.7, Y + H]], isFar(world) ? 8 : 16, { mat: MAT.carving, uWraps: 3, vRange: vOf('flute'), collide: SURF.kerb });
    for (const k of [0.35, 0.68, 0.98]) {
      const y = Y + H * k, r0 = 2.75 - k;
      if (!isFar(world)) world.lathe(t, c[0], c[1], [[r0, y - 1.1], [3.1 - k * 0.5, y]], 16, { mat: MAT.carving, color: RED.carve, uWraps: 2, vRange: vOf('bracket') });
      world.lathe(t, c[0], c[1], [[r0, y - 0.2], [3.4 - k * 0.5, y], [3.4 - k * 0.5, y + 0.9], [r0 - 0.4, y + 0.9]], isFar(world) ? 8 : 16, { mat: MAT.marble, color: MARBLE });
    }
    kiosk(world, t, c, Y + H + 0.4, 1.7, { stone: WHITE_MARBLE, sides: 8, dome: onion() });
  }
  // Cloisters round the courtyard (N, S, E), arcaded towards it.
  const cl = (u0: number, u1: number, v0: number, v1: number, inward: P) => {
    const w = D2(inward[0], inward[1]);
    const ring = prismExcept(world, t, rect2(u0, u1, v0, v1), Y, Y + 7, (_i, _a, _b, out) => dot(out, w) < 0.9, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
    for (const [a, b, out] of edges(ring)) {
      if (dot(out, w) < 0.9) continue;
      const n = Math.max(1, Math.round(dist(a, b) / 4.6));
      band(world, t, a, b, out, Y + 6.3, Y + 7, 'bracket', RED.carve);
      arcade(world, t, a, b, out, Y, Y + 6.3, n, (dist(a, b) / n) * 0.34, Y + 3.2, 2, { ...red, carve: RED.carve, depth: 2.2, back: RED_BACK, cusps: 3 });
    }
    crenellate(world, t, ring, Y + 7, 1.6, 0.6);
  };
  const cN = nV - 7, cE = eU - 8;
  cl(hallE, -16, cN, nV, [0, -1]);
  cl(8, cE, cN, nV, [0, -1]);
  cl(hallE, -16, -nV, -cN, [0, 1]);
  cl(8, cE, -nV, -cN, [0, 1]);
  cl(cE, eU, -nV, -14, [-1, 0]);
  cl(cE, eU, 14, nV, [-1, 0]);
  // Chhatris at the courtyard's corners.
  for (const [uu, vv] of [[hallE + 2, cN], [hallE + 2, -cN], [cE, cN], [cE, -cN]]) kiosk(world, t, P2(uu, vv), Y + 7, 2.1, { dome: onion() });

  // Gatehouses with drive-through passages: east (main, three storeys), north and south.
  const gate = (cu: number, cv: number, out: P, half: number, len: number, H: number, big: boolean) => {
    const o = D2(out[0], out[1]);
    const F = frameV(P2(cu, cv), o);
    const tier = (H - 1.4) / (big ? 3 : 2), sides: Course[] = [[Y + 0.8, null]];
    for (let k = 1; k <= (big ? 3 : 2); k++) sides.push([Y + 0.8 + k * tier - 0.4, 'niche', 0.25 * Math.max(1, Math.round((half - (big ? 7.4 : 6.4)) / tier))], [Y + 0.8 + k * tier, 'scroll']);
    sides.push([Y + H, null]);
    const pw = big ? 5.6 : 4.8, ps = Y + (big ? 7.6 : 6.6), pr = big ? 4.8 : 4;
    gatehouse(world, t, {
      F, u0: -half, u1: half, v0: -len / 2, v1: len / 2, y0: Y, H: Y + H,
      pass: { w: 3.6, spring: Y + 4.2, rise: 2.4 },
      portal: { w: pw, spring: ps, rise: pr, depth: 2.4, half: big ? 7.4 : 6.4 }, sides, both: true,
      over: { from: ps + pr + 0.7, rows: [[Y + H - 0.9, 'panel', 1], [Y + H, 'bracket']] },
      s: RED, frame: MARBLE, arch: { alfiz: false, cusps: 5, lobe: 3, boss: 'rosette' }, collide: SURF.kerb,
    });
    const roof = [F.p(-half, -len / 2), F.p(half, -len / 2), F.p(half, len / 2), F.p(-half, len / 2)];
    world.prism(t, roof, Y + H, Y + H + 0.6, { mat: MAT.redstone, color: SAND, uvScale: 0.25 });
    crenellate(world, t, roof, Y + H + 0.6, 1.4, 0.55);
    // A row of small white domes over the arch on both fronts, thin turrets with a marble dome at the corners.
    const nd = big ? 9 : 7, dw2 = big ? 6.6 : 5.6;
    for (const s of [-1, 1]) for (let i = 0; i < nd; i++) domelet(world, t, F.p(-dw2 + (2 * dw2 * i) / (nd - 1), s * (len / 2 - 1.1)), Y + H + 0.6, 0.62, 1.5, RED);
    for (const s of [-1, 1]) for (const e of [-1, 1]) {
      const p = F.p(s * (half - 0.6), e * (len / 2 - 0.6));
      world.lathe(t, p[0], p[1], [[0.75, Y], [0.6, Y + H + 2.4], [0.95, Y + H + 2.7]], isFar(world) ? 5 : 8, { mat: MAT.redstone, color: SAND, uWraps: 1, vRange: [0, 4] });
      domelet(world, t, p, Y + H + 2.6, 0.72, 1.4, RED);
    }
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
/** Inscribed letters on a face: strokes as quads in (x along the face, y) metres. */
function letters(world: TileWorld, t: Tile, a: P, d: P, o: P, y0: number, text: string, h: number, color: RGB, dx = 0) {
  if (isFar(world)) return;
  const w = h * 0.66, gap = h * 0.26;
  const GLYPH: Record<string, [number, number][][]> = {
    I: [[[0.38, 0], [0.62, 0], [0.62, 1], [0.38, 1]]],
    N: [[[0, 0], [0.2, 0], [0.2, 1], [0, 1]], [[0.8, 0], [1, 0], [1, 1], [0.8, 1]], [[0.2, 1], [0.2, 0.72], [0.8, 0], [0.8, 0.28]]],
    D: [[[0, 0], [0.2, 0], [0.2, 1], [0, 1]], [[0.2, 0], [0.7, 0], [0.7, 0.15], [0.2, 0.15]], [[0.2, 0.85], [0.7, 0.85], [0.7, 1], [0.2, 1]], [[0.7, 0], [1, 0.25], [1, 0.75], [0.7, 1]]],
    A: [[[0, 0], [0.22, 0], [0.61, 1], [0.39, 1]], [[0.78, 0], [1, 0], [0.61, 1], [0.39, 1]], [[0.2, 0.3], [0.8, 0.3], [0.75, 0.43], [0.25, 0.43]]],
    M: [[[0, 0], [0.18, 0], [0.18, 1], [0, 1]], [[0.82, 0], [1, 0], [1, 1], [0.82, 1]], [[0.18, 1], [0.18, 0.7], [0.5, 0.2], [0.5, 0.5]], [[0.82, 1], [0.82, 0.7], [0.5, 0.2], [0.5, 0.5]]],
    C: [[[0, 0.1], [0.22, 0.1], [0.22, 0.9], [0, 0.9]], [[0.1, 0], [0.95, 0], [0.95, 0.17], [0.1, 0.17]], [[0.1, 0.83], [0.95, 0.83], [0.95, 1], [0.1, 1]]],
    X: [[[0, 0], [0.24, 0], [1, 1], [0.76, 1]], [[0.76, 0], [1, 0], [0.24, 1], [0, 1]]],
    V: [[[0, 1], [0.24, 1], [0.6, 0], [0.4, 0]], [[0.76, 1], [1, 1], [0.6, 0], [0.4, 0]]],
  };
  const total = text.length * w + (text.length - 1) * gap;
  let x = dx - total / 2;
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
  const st = { mat: MAT.marble, color: BUFF.color, carve: BUFF.carve, far: 'panel' as const };
  // The great arch through both faces.
  arcade(world, t, f.p(-hu, hv), f.p(hu, hv), f.v, Y, Ya, 1, ow, spring, ow, { ...st, depth: 2 * hv, through: true, n: 9 });
  arcade(world, t, f.p(hu, -hv), f.p(-hu, -hv), scale(f.v, -1), Y, Ya, 1, ow, spring, ow, { ...st, depth: 0.02, through: true, n: 9 });
  // Short faces: a smaller arch, blocked below by a doorway.
  for (const s of [-1, 1]) {
    const o = scale(f.u, s);
    arcade(world, t, f.p(s * hu, s > 0 ? -hv : hv), f.p(s * hu, s > 0 ? hv : -hv), o, Y, Ya, 1, 2.3, 12.2, 2.3, { ...st, depth: 1.4, back: BUFF_DEEP, door: 0.75, n: 6 });
  }
  world.wallCollider(t, [f.p(-hu, -hv), f.p(-ow, -hv), f.p(-ow, hv), f.p(-hu, hv)], 0, Ya, SURF.kerb);
  world.wallCollider(t, [f.p(ow, -hv), f.p(hu, -hv), f.p(hu, hv), f.p(ow, hv)], 0, Ya, SURF.kerb);
  if (!isFar(world))
    for (const e of [1, -1]) for (const s of [-1, 1]) {
      // A sun disc high on each pier, over a sunk panel, and a moulded frame round the great arch's foot.
      const o = scale(f.v, e), q = f.p(s * 8.1, e * (hv + 0.04));
      cell(world, t, [q[0], 25.2, q[1]], o, 3.2, 'disc', BUFF.carve);
    }
  // Plinth course round the piers and the impost moulding at the springing (outer faces only).
  for (const s of [-1, 1]) {
    const ring = [f.p(s > 0 ? ow : -hu - 0.3, -hv - 0.3), f.p(s > 0 ? hu + 0.3 : -ow, -hv - 0.3), f.p(s > 0 ? hu + 0.3 : -ow, hv + 0.3), f.p(s > 0 ? ow : -hu - 0.3, hv + 0.3)];
    prismExcept(world, t, ring, Y, Y + 2.2, (_i, _a, _b, out) => dot(out, f.u) * s > -0.9, { ...st });
    const imp = [f.p(s > 0 ? ow : -hu - 0.25, -hv - 0.25), f.p(s > 0 ? hu + 0.25 : -ow, -hv - 0.25), f.p(s > 0 ? hu + 0.25 : -ow, hv + 0.25), f.p(s > 0 ? ow : -hu - 0.25, hv + 0.25)];
    prismExcept(world, t, imp, spring - 0.6, spring, (_i, _a, _b, out) => dot(out, f.u) * s > -0.9, { ...st });
  }
  // Frieze of imperial suns and the great cornice on its dentils.
  const box = (k: number, l: number) => [f.p(-hu - k, -hv - l), f.p(hu + k, -hv - l), f.p(hu + k, hv + l), f.p(-hu - k, hv + l)];
  coursed(world, t, box(0, 0), Ya, [[Ya + 0.35, 'scroll'], [Ya + 1.1, null]], BUFF, { noTop: true });
  coursed(world, t, box(0.35, 0.35), Ya + 1.1, [[Ya + 1.6, 'bracket']], BUFF, { noTop: true });
  world.prism(t, box(0.9, 0.9), Ya + 1.6, Ya + 2.3, { ...st, uvScale: 0.25 });
  world.flat(t, box(0.9, 0.9), Ya + 1.6, { ...st, down: true, uvScale: 0.25 });
  if (!isFar(world))
    for (const e of [1, -1]) for (let i = 0; i < 6; i++) { const q = f.p(-9.6 + (i * 19.2) / 5, e * (hv + 0.04)); cell(world, t, [q[0], Ya + 0.72, q[1]], scale(f.v, e), 0.74, 'disc', BUFF.carve); }
  // Attic with the inscription (the war's years either side of INDIA, in wreaths), a second cornice,
  // two stepped stages and the bowl.
  const y1 = Ya + 2.3;
  coursed(world, t, box(-1.2, -1), y1, [[y1 + 0.8, null], [y1 + 4.8, null]], BUFF);
  for (const s of [1, -1]) {
    const o = scale(f.v, s), m = f.p(0, s * (hv - 1.0)), d = scale(f.u, s);
    letters(world, t, m, d, o, y1 + 1.4, 'INDIA', 2.1, BUFF_DEEP);
    for (const [x, year] of [[-7.6, 'XIV'], [7.6, 'XIX']] as const) {
      letters(world, t, m, d, o, y1 + 2.65, 'MCM', 0.8, BUFF_DEEP, x);
      letters(world, t, m, d, o, y1 + 1.45, year, 0.8, BUFF_DEEP, x);
    }
  }
  coursed(world, t, box(-0.8, -0.6), y1 + 4.8, [[y1 + 5.5, 'scroll']], BUFF);
  world.prism(t, box(-3.2, -1.8), y1 + 5.5, y1 + 7.6, { ...st, uvScale: 0.25 });
  world.prism(t, box(-5.2, -2.6), y1 + 7.6, y1 + 8.8, { ...st, uvScale: 0.25 });
  const yb = y1 + 8.8;
  world.lathe(t, c[0], c[1], [[2.6, yb], [2.6, yb + 0.8], [3.6, yb + 1.5], [3.9, yb + 2.1], [3.3, yb + 2.4], [0.01, yb + 2.0]], isFar(world) ? 10 : 20, { mat: MAT.marble, color: BUFF.color, uWraps: 6 });
  // The cenotaph under the arch.
  f.block(world, t, -1.6, 1.6, -1.6, 1.6, Y, Y + 0.5, MAT.marble, undefined, [0.25, 0.24, 0.24]);
}

/**
 * The canopy (chhatri, Lutyens 1936) 150 m east of India Gate: 22 m (73 ft) high, slender paired
 * columns at the corners carrying a round arch on each side, a deep red chhajja, a stepped attic and
 * a small dome; under it Netaji's 8.5 m (28 ft) black granite statue, saluting.
 */
export function emitCanopy(world: TileWorld, c: P) {
  measure(world, 'India Gate canopy', () => canopy(world, c));
}

function canopy(world: TileWorld, c: P) {
  const t = world.tileAt(c[0], c[1]), far = isFar(world);
  const f = new Frame(c, [1, 0]);
  f.block(world, t, -8, 8, -8, 8, 0, 0.5, MAT.redstone, SURF.kerb);
  f.block(world, t, -7, 7, -7, 7, 0.5, 1.0, MAT.redstone, SURF.kerb);
  f.block(world, t, -5.6, 5.6, -5.6, 5.6, 1.0, 1.8, MAT.redstone, SURF.kerb);
  const Y = 1.8, Yc = 10.2, Yt = 15.2, a = 4.7, st = { mat: MAT.marble, color: BUFF.color };
  const four = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  for (const [su, sv] of four) {
    const pc = f.p(su * (a - 0.75), sv * (a - 0.75));
    world.box(t, [pc[0], Y + 0.5, pc[1]], [0.95, 0.5, 0.95], 0, { ...st, noBottom: true });
    // Four columns to a corner, so that each side shows a pair, under one capital.
    for (const [da, db] of four) world.lathe(t, pc[0] + da * 0.45, pc[1] + db * 0.45, [[0.33, Y + 1], [0.27, Yc - 0.5]], far ? 4 : 8, { ...st, uWraps: 1, vRange: [0, 2] });
    coursed(world, t, [f.p(su * a - su * 1.6, sv * a - sv * 1.6), f.p(su * a, sv * a - sv * 1.6), f.p(su * a, sv * a), f.p(su * a - su * 1.6, sv * a)], Yc - 0.5, [[Yc, 'lotus', 0.25]], BUFF, { noTop: true });
    world.wallCollider(t, [f.p(su * a, sv * a), f.p(su * (a - 1.6), sv * a), f.p(su * (a - 1.6), sv * (a - 1.6)), f.p(su * a, sv * (a - 1.6))], 0, Yc, SURF.kerb);
  }
  // The round arches: outer faces, and the inner faces seen through from the other side.
  const ent = [f.p(-a, -a), f.p(a, -a), f.p(a, a), f.p(-a, a)], b = a - 1.4;
  if (!far) {
    for (const [p, q, o] of edges(ent)) arcade(world, t, p, q, o, Yc, Yt, 1, 3.0, Yc + 0.4, 3.0, { ...st, depth: 1.4, through: true, n: 5 });
    for (const [p, q, o] of edges([f.p(-b, -b), f.p(b, -b), f.p(b, b), f.p(-b, b)])) arcade(world, t, p, q, scale(o, -1), Yc, Yt, 1, 3.0, Yc + 0.4, 3.0, { ...st, color: BUFF.color.map((v) => v * 0.7) as RGB, depth: 0.02, through: true, n: 5 });
  } else world.prism(t, ent, Yc + 3, Yt, { ...st, uvScale: 0.25 });
  world.flat(t, ent, Yt - 0.02, { ...st, color: BUFF_DEEP, down: true });
  // Frieze, the red chhajja on brackets, stepped attic, small dome.
  coursed(world, t, ent, Yt, [[Yt + 0.5, 'scroll'], [Yt + 0.9, 'bracket']], BUFF, { noTop: true });
  const lip = [f.p(-a - 1.3, -a - 1.3), f.p(a + 1.3, -a - 1.3), f.p(a + 1.3, a + 1.3), f.p(-a - 1.3, a + 1.3)];
  world.flat(t, lip, Yt + 0.75, { mat: MAT.redstone, down: true, uvScale: 0.25 });
  world.prism(t, lip, Yt + 0.75, Yt + 0.95, { mat: MAT.redstone, uvScale: 0.25 });
  for (const [k, y0, y1] of [[a - 0.5, 0.95, 2.1], [a - 1.2, 2.1, 2.9]] as const) f.block(world, t, -k, k, -k, k, Yt + y0, Yt + y1, MAT.marble, undefined, BUFF.color);
  drum(world, t, c, Yt + 2.9, Yt + 3.9, 2.9, MAT.marble, BUFF.color, 16);
  domeAt(world, t, c, Yt + 3.9, 2.8, { kind: 'chhatri', mat: MAT.marble, color: BUFF.color, segs: 16, finial: 'kalash', finialColor: BUFF.color });
  // Netaji: boots, long coat, cap, the right hand raised in salute. He looks west, down the path.
  const G: RGB = [0.05, 0.048, 0.05], dark = { mat: MAT.marble, color: G }, y = Y + 1.2;
  f.block(world, t, -1.3, 1.3, -1.3, 1.3, Y, y, MAT.redstone, SURF.kerb);
  const part = (dx: number, dz: number, prof: [number, number][], n = 8) => world.lathe(t, c[0] + dx, c[1] + dz, prof.map(([r, h]) => [r, y + h] as [number, number]), far ? 5 : n, dark);
  for (const s of [-1, 1]) part(0, s * 0.38, [[0.36, 0], [0.33, 1.9], [0.42, 3.2]], 6);
  part(0, 0, [[0.95, 2.7], [0.78, 4.0], [0.72, 4.6], [0.95, 5.9], [0.92, 6.4], [0.3, 6.75], [0.27, 7.0]]);
  part(0.05, 0, [[0.3, 6.9], [0.45, 7.3], [0.42, 7.8], [0.5, 7.85], [0.4, 8.3], [0.01, 8.4]]);
  if (!far) {
    const limb = (p: V3, q: V3, w: number) => {
      const o = norm([q[2] - p[2] || 1e-3, -(q[0] - p[0])]), up = (v: V3, k: number, h: number): V3 => [c[0] + v[0] + o[0] * w * k, y + v[1] + h * w, c[1] + v[2] + o[1] * w * k];
      const A: V3[] = [up(p, -1, -1), up(p, 1, -1), up(p, 1, 1), up(p, -1, 1)], B2: V3[] = [up(q, -1, -1), up(q, 1, -1), up(q, 1, 1), up(q, -1, 1)];
      const m: V3 = [c[0] + (p[0] + q[0]) / 2, y + (p[1] + q[1]) / 2, c[1] + (p[2] + q[2]) / 2];
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4, k = [A[i], A[j], B2[j], B2[i]]; const e: V3 = [0, 1, 2].map((n) => k.reduce((s2, v) => s2 + v[n], 0) / 4 - m[n]) as V3; world.face(t, k, [[0, 0], [1, 0], [1, 1], [0, 1]], { ...dark, normal: e }); }
    };
    // (Facing +x, his right is +z.)
    limb([0, 6.2, 0.85], [0.5, 5.6, 1.75], 0.24);
    limb([0.5, 5.6, 1.75], [0.55, 7.7, 0.55], 0.19);
    limb([0, 6.2, -0.9], [0, 3.6, -1.15], 0.24);
  }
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
    arcade(world, t, aa, bb, out, 0, Y, 17, 1.85, 3.2, 2.5, { ...red, far: 'arcade', depth: 1.8, back: [1, 1, 0.95], door: 0.42, frame: MARBLE, boss: 'star', n: 3 });
  }
  coursed(world, t, plinth, Y, [[Y + 0.5, 'scroll']], RED, { top: MAT.sandstonePave });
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
  const bayStyle = { ...red, carve: RED.carve, depth: 1.5, back: RED_BACK, door: 0.55, jali: true, frame: MARBLE, boss: 'star' as const, far: 'arcade' as const, n: 4 };
  for (const [a, b, out] of edges(oct)) {
    const L = dist(a, b), d = norm(sub(b, a));
    const main = L > 2 * pw + 1;
    // Chamfers: two storeys of framed recesses. Main faces: the same either side of the pishtaq.
    const spans: [number, number][] = main ? [[0, (L - 2 * pw) / 2], [(L + 2 * pw) / 2, L]] : [[0, L]];
    for (const [s0, s1] of spans) {
      const A0 = add(a, scale(d, s0)), B0 = add(a, scale(d, s1)), w = (s1 - s0) * 0.3;
      arcade(world, t, A0, B0, out, y0, mid, 1, w, y0 + 4.2, 2.8, bayStyle);
      arcade(world, t, A0, B0, out, mid, H - 1, 1, w, mid + 3.4, 2.8, bayStyle);
      band(world, t, A0, B0, out, H - 1, H, 'star', WHITE);
    }
    if (!main) continue;
    // The pishtaq, standing 1.6 m proud and 3 m above the roof line.
    const m = scale(add(a, b), 0.5), n0 = add(m, scale(d, -pw)), n1 = add(m, scale(d, pw));
    const ring = [add(n0, scale(out, -0.6)), add(n1, scale(out, -0.6)), add(n1, scale(out, 1.6)), add(n0, scale(out, 1.6))];
    prismExcept(world, t, ring, y0, H + 3, (_i, _a, _b, o2) => Math.abs(dot(o2, out)) < 0.5, { mat: MAT.redstone, color: SAND, collide: SURF.kerb });
    portal(world, t, add(n0, scale(out, 1.6)), add(n1, scale(out, 1.6)), out, y0, H + 2, pw - 2.4, y0 + 9, 6.6, { ...red, carve: RED.carve, depth: 3.4, back: RED_BACK, door: 0.45, jali: true, frame: MARBLE, boss: 'star', far: 'arcade', n: 7 });
    band(world, t, add(n0, scale(out, 1.6)), add(n1, scale(out, 1.6)), out, H + 2, H + 3, 'star', WHITE);
    crenellate(world, t, ring, H + 3, 1.3, 0.5, 0.25);
    for (const p of [add(n0, scale(out, 1.4)), add(n1, scale(out, 1.4))]) guldasta(world, t, p, H + 3, 3.6, 0.42, WHITE_MARBLE);
  }
  world.prism(t, oct.map((p) => add(box.c, scale(sub(p, box.c), 1.01))), H, H + 0.8, { mat: MAT.marble, color: MARBLE, uvScale: 0.25 });
  crenellate(world, t, oct, H + 0.8, 1.5, 0.55);
  // Four octagonal chhatris round the dome.
  for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) kiosk(world, t, f.p(su * S * 0.64, sv * S * 0.64), H + 0.8, 2.4, { sides: 8, height: 3.6, dome: { ...onion([0.42, 0.52, 0.58]), petals: WHITE_MARBLE.carve } });
  // High drum, then the great white marble dome and its brass finial.
  const R = S * 0.46;
  drum(world, t, box.c, H + 0.8, H + 5.5, R * 1.04, MAT.redstone, SAND, 28, SURF.kerb, { name: 'arcade', color: WHITE, n: 4 });
  domeAt(world, t, box.c, H + 5.5, R, { kind: 'mughal', mat: MAT.marble, color: MARBLE, segs: 32, collide: SURF.kerb, finial: 'gold', petals: WHITE_MARBLE.carve });
}

export { ngon, WHITE, SHADOW };
