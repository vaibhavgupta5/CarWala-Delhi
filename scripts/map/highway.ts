/**
 * What makes an expressway look and drive like one: steel crash barriers along its edges and
 * overhead gantries with green direction boards across the carriageway. Barriers stop wherever a
 * slip road or another carriageway joins, so nothing ever stands in a lane.
 */
import { type P, add, at, dist, perp, scale } from './geo.ts';
import { MAT, SURF, type TileWorld, type V3, type RGB } from './mesh.ts';
import { ROAD_Y, carriagewaysNear, type Edge, type RoadNet } from './roads.ts';

const RAIL: RGB = [0.66, 0.68, 0.7], POST: RGB = [0.42, 0.44, 0.46];
/** Barrier pieces and the gap kept to any other carriageway (m). */
const PIECE = 8, CLEAR = 1.6;
/** Metres between gantries on one road. */
const GANTRY_EVERY = 900;

export interface Gantry {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Foot of the board above y, and its size against a roadside board (3 x 1.5 m). */
  up: number;
  size: number;
  lines: [string, string][];
}

const isExpress = (e: Edge) => e.spec.cls === 'motorway' || (e.spec.cls === 'trunk' && e.spec.oneway && e.spec.lanesTotal >= 3);

export function emitHighway(world: TileWorld, net: RoadNet, inBuilding: (p: P) => boolean, aheadOf: (p: P, dir: P) => [string, string][]) {
  const stats = { barrier: 0, gantries: 0 };
  const signs: Gantry[] = [];
  for (const e of net.edges) {
    if (!isExpress(e) || e.len < 20) continue;
    const offset = e.spec.halfW + 0.45;
    const elev = (d: number) => {
      let i = 1;
      while (i < e.cum.length - 1 && e.cum[i] < d) i++;
      const f = (d - e.cum[i - 1]) / (e.cum[i] - e.cum[i - 1] || 1);
      return e.elev[i - 1] + (e.elev[i] - e.elev[i - 1]) * Math.max(0, Math.min(1, f));
    };
    for (const side of [1, -1] as const) {
      const spot = (d: number): { p: P; y: number; ok: boolean } => {
        const { p, dir } = at(e.pts, e.cum, d);
        const q = add(p, scale(perp(dir), offset * side)), y = elev(d) + ROAD_Y;
        // (Decks have parapets of their own.)
        let ok = elev(d) < 0.5 && !inBuilding(q);
        if (ok) carriagewaysNear(net, q, CLEAR, (o, _gap, ry) => {
          if (o !== e && ry > y - 2 && ry < y + 2) ok = false;
        });
        return { p: q, y, ok };
      };
      const end = e.len - e.cutB - 1;
      let a = spot(e.cutA + 1);
      for (let d = e.cutA + 1 + PIECE; d <= end; d += PIECE) {
        const b = spot(d);
        if (a.ok && b.ok && dist(a.p, b.p) > 1) {
          const t = world.tileAt((a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2);
          const L = dist(a.p, b.p), n: P = [(b.p[1] - a.p[1]) / L, -(b.p[0] - a.p[0]) / L];
          const quad = (y0: number, y1: number, off: number): V3[] => {
            const o = (q: P, y: number): V3 => [q[0] + n[0] * off, y, q[1] + n[1] * off];
            return [o(a.p, a.y + y0), o(b.p, b.y + y0), o(b.p, b.y + y1), o(a.p, a.y + y1)];
          };
          const uv: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
          // The rail: both faces, with a lip on top.
          for (const f of [1, -1]) world.face(t, quad(0.42, 0.78, 0.05 * f), uv, { mat: MAT.steel, color: RAIL, normal: [n[0] * f, 0, n[1] * f] });
          const l = quad(0, 0.78, 0.05), r = quad(0, 0.78, -0.05);
          world.face(t, [l[3], l[2], r[2], r[3]], uv, { mat: MAT.steel, color: RAIL, normal: [0, 1, 0] });
          world.box(t, [a.p[0], a.y + 0.36, a.p[1]], [0.05, 0.36, 0.05], Math.atan2(b.p[0] - a.p[0], b.p[1] - a.p[1]), { mat: MAT.steel, color: POST, noBottom: true });
          world.solid(t, quad(-0.1, 0.95, 0), SURF.kerb);
          stats.barrier += L;
        }
        a = b;
      }
    }
  }
  // Gantries, each road direction in turn, spaced out over the whole part.
  const placed: { p: P; yaw: number }[] = [];
  for (const e of [...net.edges].filter((q) => isExpress(q) && q.spec.oneway && q.len > 90).sort((p, q) => q.len - p.len)) {
    for (let d = 45; d < e.len - 30; d += GANTRY_EVERY / 3) {
      const { p, dir } = at(e.pts, e.cum, d);
      const y = elevAtStart(e, d) + ROAD_Y;
      if (y > 0.6 || Math.abs(p[0]) > 1e6) continue;
      const yaw = Math.atan2(-dir[0], -dir[1]);
      if (placed.some((q) => Math.cos(q.yaw - yaw) > 0.5 && dist(q.p, p) < GANTRY_EVERY)) continue;
      const lines = aheadOf(p, dir);
      if (!lines.length) continue;
      const left = perp(dir), out = e.spec.halfW + 1.3;
      const feet = [add(p, scale(left, out)), add(p, scale(left, -out))];
      let ok = feet.every((q) => !inBuilding(q));
      for (const q of feet) carriagewaysNear(net, q, 0.6, (o) => {
        if (o !== e) ok = false;
      });
      // Nothing overhead for it to poke into (a flyover crossing here).
      carriagewaysNear(net, p, 16, (_o, _g, ry) => {
        if (ry > y + 3) ok = false;
      });
      if (!ok) continue;
      const t = world.tileAt(p[0], p[1]);
      for (const q of feet) world.box(t, [q[0], y + 4.4, q[1]], [0.16, 4.4, 0.16], yaw, { mat: MAT.steel, color: POST, noBottom: true, collide: SURF.kerb });
      for (const h of [6.2, 8.6]) world.box(t, [p[0], y + h, p[1]], [out, 0.12, 0.12], yaw, { mat: MAT.steel, color: POST });
      const size = 1.9, up = 6.0;
      // Its back (the face is painted at runtime, just in front).
      const f: P = [Math.sin(yaw), Math.cos(yaw)], across: P = [Math.cos(yaw), -Math.sin(yaw)];
      const c = add(p, scale(f, 0.14)), w = 1.5 * size;
      const corner = (k: number, h: number): V3 => [c[0] + across[0] * w * k, y + h, c[1] + across[1] * w * k];
      world.face(t, [corner(-1, up), corner(1, up), corner(1, up + w), corner(-1, up + w)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.steel, color: [0.5, 0.52, 0.55], normal: [-f[0], 0, -f[1]] });
      signs.push({ x: +(p[0] + f[0] * 0.14).toFixed(2), y: +y.toFixed(2), z: +(p[1] + f[1] * 0.14).toFixed(2), yaw: +yaw.toFixed(4), up, size, lines });
      placed.push({ p, yaw });
      stats.gantries++;
    }
  }
  stats.barrier = Math.round(stats.barrier);
  return { signs, stats };
}

function elevAtStart(e: Edge, d: number) {
  let i = 1;
  while (i < e.cum.length - 1 && e.cum[i] < d) i++;
  return Math.max(e.elev[i - 1], e.elev[i]);
}
