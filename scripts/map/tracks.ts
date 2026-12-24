import { type P, add, scale, perp, cumulative, at, mulberry32 } from './geo.ts';
import { MAT, PROP, SURF, type TileWorld, type V3, type RGB } from './mesh.ts';
import { carriagewaysNear, type OsmWay, type RoadNet } from './roads.ts';
import type { Occupancy } from './buildings.ts';

/**
 * Kachcha tracks: OSM highway=track (the golf course's cart tracks, farm and nursery tracks) and
 * unpaved paths through parks and the ridge forest (surface dirt, gravel, ground, compacted). They
 * are drivable dirt (SURF.dirt) with worn tyre ruts and a grassy hump, grass verges, stones and
 * bushes along them and the odd puddle in a rut. Not part of the road graph (no traffic on them).
 */

const UNPAVED = new Set(['dirt', 'earth', 'ground', 'gravel', 'fine_gravel', 'compacted', 'unpaved', 'sand', 'mud', 'grass', 'pebblestone']);
const ROCK: RGB[] = [[0.55, 0.5, 0.44], [0.48, 0.43, 0.37], [0.62, 0.56, 0.47], [0.5, 0.47, 0.45]];
const BUSH: RGB[] = [[0.3, 0.4, 0.18], [0.36, 0.42, 0.2], [0.42, 0.44, 0.24], [0.27, 0.36, 0.16]];

export function trackWidth(t: Record<string, string>) {
  if (t.highway === 'track') return 3.6;
  if ((t.highway === 'path' || t.highway === 'footway' || t.highway === 'bridleway') && UNPAVED.has(t.surface ?? '')) return 2.6;
  return 0;
}

export function emitTracks(world: TileWorld, ways: OsmWay[], pos: Map<number, P>, net: RoadNet, occ: Occupancy, building: (p: P) => boolean) {
  const stats = { tracks: 0, metres: 0, rocks: 0, bushes: 0, puddles: 0 };
  let wi = 0;
  for (const w of ways) {
    const W = trackWidth(w.tags);
    if (!W || w.tags.area === 'yes' || w.tags.tunnel === 'yes' || w.tags.bridge === 'yes') continue;
    const raw = w.nodes.map((id) => pos.get(id)).filter((p): p is P => !!p);
    if (raw.length < 2) continue;
    const cum0 = cumulative(raw);
    const L = cum0[cum0.length - 1];
    if (L < 25) continue;
    // Every 2 m; a sample is usable off the roads (and their footpaths) and outside buildings.
    const n = Math.ceil(L / 2);
    const samples: { p: P; ok: boolean }[] = [];
    for (let k = 0; k <= n; k++) {
      const { p } = at(raw, cum0, (L * k) / n);
      let ok = !building(p);
      if (ok) carriagewaysNear(net, p, W / 2 + 0.6, () => (ok = false));
      samples.push({ p, ok });
    }
    const y = 0.022 + (wi++ % 6) * 0.0006;
    const rnd = mulberry32(w.id % 2147483647);
    let run: P[] = [];
    const flush = () => {
      if (run.length >= 4) emitRun(run);
      run = [];
    };
    const emitRun = (pts: P[]) => {
      const cum = cumulative(pts);
      const len = cum[cum.length - 1];
      stats.tracks++;
      stats.metres += len;
      for (let i = 0; i < pts.length - 1; i++) occ.markSegment(pts[i], pts[i + 1], W / 2 + 1);
      // Chunks of ~40 m so each bins into one tile.
      for (let a = 0; a < pts.length - 1; a += 20) {
        const b = Math.min(pts.length - 1, a + 20);
        const part = pts.slice(a, b + 1), pc = cum.slice(a, b + 1);
        const mid = part[part.length >> 1];
        const t = world.tileAt(mid[0], mid[1]);
        const nrm = part.map((_, i) => {
          const p0 = part[Math.max(0, i - 1)], p1 = part[Math.min(part.length - 1, i + 1)];
          const dx = p1[0] - p0[0], dz = p1[1] - p0[1], l = Math.hypot(dx, dz) || 1;
          return perp([dx / l, dz / l]);
        });
        const off = (o: number, yy: number) => part.map((p, i) => [p[0] + nrm[i][0] * o, yy, p[1] + nrm[i][1] * o] as V3);
        world.strip(t, off(W / 2, y), off(-W / 2, y), pc.map((v) => [0, v / 4]), pc.map((v) => [1, v / 4]), { mat: MAT.dirt, collide: SURF.dirt });
        // Grass verges, a shade darker and lusher than the lawns.
        for (const sd of [1, -1]) {
          const inner = off((sd * W) / 2, y - 0.002), outer = off(sd * (W / 2 + 1.1), y - 0.004);
          world.strip(t, sd > 0 ? outer : inner, sd > 0 ? inner : outer, pc.map((v) => [0, v / 6]), pc.map((v) => [0.18, v / 6]), { mat: MAT.grass, color: [0.86, 0.95, 0.8], collide: SURF.dirt });
        }
      }
      // Stones, bushes and puddles.
      for (let d = 3 + rnd() * 6; d < len - 2; d += 5 + rnd() * 9) {
        const { p, dir } = at(pts, cum, d);
        const side = rnd() < 0.5 ? 1 : -1;
        const nn = perp(dir);
        const r = rnd();
        if (r < 0.45) {
          const q = add(p, scale(nn, side * (W / 2 + 0.6 + rnd() * 2.2)));
          if (building(q)) continue;
          let ok = true;
          carriagewaysNear(net, q, 1.2, () => (ok = false));
          if (!ok) continue;
          const s = 0.25 + rnd() ** 2 * 0.75;
          world.prop(world.tileAt(q[0], q[1]), PROP.rock, q[0], 0, q[1], rnd() * 6.28, s * (0.9 + rnd() * 0.5), s * (0.5 + rnd() * 0.4), s, ROCK[Math.floor(rnd() * ROCK.length)]);
          if (s > 0.6) {
            // Big ones stop a car.
            const tt = world.tileAt(q[0], q[1]), rr = s * 0.5;
            const c: P[] = [[q[0] - rr, q[1] - rr], [q[0] + rr, q[1] - rr], [q[0] + rr, q[1] + rr], [q[0] - rr, q[1] + rr]];
            for (let i = 0; i < 4; i++) {
              const a2 = c[i], b2 = c[(i + 1) % 4];
              world.solid(tt, [[a2[0], -0.3, a2[1]], [b2[0], -0.3, b2[1]], [b2[0], s * 0.45, b2[1]], [a2[0], s * 0.45, a2[1]]], SURF.kerb);
            }
          }
          stats.rocks++;
        } else if (r < 0.85) {
          const q = add(p, scale(nn, side * (W / 2 + 1.0 + rnd() * 2.5)));
          if (building(q)) continue;
          let ok = true;
          carriagewaysNear(net, q, 1.5, () => (ok = false));
          if (!ok) continue;
          const s = 0.7 + rnd() * 0.8;
          world.prop(world.tileAt(q[0], q[1]), PROP.shrub, q[0], 0, q[1], rnd() * 6.28, s, s * (0.8 + rnd() * 0.5), s, BUSH[Math.floor(rnd() * BUSH.length)]);
          stats.bushes++;
        } else if (r < 0.93) {
          // A puddle along one rut (the ruts are 0.55 m either side of the middle).
          const c = add(p, scale(nn, side * 0.55 * (W / 3.6)));
          const t = world.tileAt(c[0], c[1]);
          const hl = 0.8 + rnd() * 1.4, hw = 0.25 + rnd() * 0.25;
          const ring: P[] = [];
          for (let k = 0; k < 12; k++) {
            const a2 = (k / 12) * Math.PI * 2, wob = 0.8 + rnd() * 0.3;
            ring.push(add(c, add(scale(dir, Math.cos(a2) * hl * wob), scale(nn, Math.sin(a2) * hw * wob))));
          }
          world.flat(t, ring, y + 0.008, { mat: MAT.water, uvScale: 1 / 3, color: [0.75, 0.7, 0.6] });
          stats.puddles++;
        }
      }
    };
    for (const s of samples) {
      if (s.ok) run.push(s.p);
      else flush();
    }
    flush();
  }
  stats.metres = Math.round(stats.metres);
  return stats;
}
