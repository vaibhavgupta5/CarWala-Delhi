import { type P, add, sub, scale, dot, norm, perp, dist, at, cleanRing, positive, signedArea, centroid, pointInPoly, mulberry32 } from './geo.ts';
import { MAT, SURF, PROP, type TileWorld, type RGB } from './mesh.ts';
import type { RoadNet } from './roads.ts';

/** Coarse occupancy raster used to keep generated buildings off roads, parks and each other. */
export class Occupancy {
  readonly w: number;
  readonly h: number;
  readonly cells: Uint8Array;
  readonly x0: number;
  readonly z0: number;
  readonly cell: number;
  constructor(x0: number, z0: number, x1: number, z1: number, cell = 1.5) {
    this.x0 = x0;
    this.z0 = z0;
    this.cell = cell;
    this.w = Math.ceil((x1 - x0) / cell);
    this.h = Math.ceil((z1 - z0) / cell);
    this.cells = new Uint8Array(this.w * this.h);
  }
  private range(minX: number, minZ: number, maxX: number, maxZ: number) {
    const c = this.cell;
    return {
      i0: Math.max(0, Math.floor((minX - this.x0) / c)), i1: Math.min(this.w - 1, Math.floor((maxX - this.x0) / c)),
      j0: Math.max(0, Math.floor((minZ - this.z0) / c)), j1: Math.min(this.h - 1, Math.floor((maxZ - this.z0) / c)),
    };
  }
  private center(i: number, j: number): P {
    return [this.x0 + (i + 0.5) * this.cell, this.z0 + (j + 0.5) * this.cell];
  }
  /** Marks cells inside `poly` or within `margin` of its edges. */
  markPoly(poly: P[], margin = 0) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of poly) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    const r = this.range(minX - margin, minZ - margin, maxX + margin, maxZ + margin);
    for (let j = r.j0; j <= r.j1; j++)
      for (let i = r.i0; i <= r.i1; i++) {
        const c = this.center(i, j);
        if (pointInPoly(c, poly) || (margin > 0 && edgeDist(c, poly) <= margin)) this.cells[j * this.w + i] = 1;
      }
  }
  /** Marks a thick segment (capsule) of half width hw. */
  markSegment(a: P, b: P, hw: number) {
    const r = this.range(Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw);
    for (let j = r.j0; j <= r.j1; j++)
      for (let i = r.i0; i <= r.i1; i++) if (segDist(this.center(i, j), a, b) <= hw) this.cells[j * this.w + i] = 1;
  }
  /** True if every cell whose centre lies inside the convex quad is free. */
  free(quad: P[]) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of quad) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    if (minX < this.x0 || minZ < this.z0 || maxX > this.x0 + this.w * this.cell || maxZ > this.z0 + this.h * this.cell) return false;
    const r = this.range(minX, minZ, maxX, maxZ);
    for (let j = r.j0; j <= r.j1; j++)
      for (let i = r.i0; i <= r.i1; i++) if (this.cells[j * this.w + i] && pointInPoly(this.center(i, j), quad)) return false;
    return true;
  }
}

function segDist(p: P, a: P, b: P) {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  return dist(p, add(a, scale(ab, t)));
}
function edgeDist(p: P, poly: P[]) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
}

/** Old Delhi palette: limewash, ochre, salmon, mint, sky blue, terracotta, grey, mustard, pink. */
const PALETTE: RGB[] = [
  [0.94, 0.9, 0.8], [0.91, 0.75, 0.5], [0.89, 0.67, 0.62], [0.78, 0.86, 0.75], [0.72, 0.81, 0.9],
  [0.96, 0.95, 0.91], [0.8, 0.53, 0.42], [0.72, 0.7, 0.66], [0.93, 0.83, 0.58], [0.88, 0.72, 0.82],
];

export type Style = 'plaster' | 'brick' | 'sandstone' | 'marble';

export interface BuildingDef {
  id: number;
  poly: P[];
  height: number;
  style: Style;
  /** Shop shutters on ground-floor walls that face a road. */
  shops: boolean;
  color?: RGB;
  tank?: boolean;
}

const GROUND = 3.6;
const STOREY = 3.2;

export const buildingStats = { walls: 0, shopWalls: 0, noRoad: 0, far: 0, notParallel: 0, notFacing: 0 };

export function emitBuilding(world: TileWorld, b: BuildingDef, roads: RoadNet) {
  const ring = positive(cleanRing(b.poly));
  if (ring.length < 3 || Math.abs(signedArea(ring)) < 6) return;
  const rnd = mulberry32(b.id * 2654435761);
  const c = centroid(ring);
  const t = world.tileAt(c[0], c[1]);
  const shade = 0.82 + rnd() * 0.18;
  const base = b.color ?? PALETTE[Math.floor(rnd() * PALETTE.length)];
  const color: RGB = [base[0] * shade, base[1] * shade, base[2] * shade];
  const H = b.height;
  const upperMat = b.style === 'brick' ? MAT.facadeB : b.style === 'sandstone' ? MAT.redstone : b.style === 'marble' ? MAT.marble : MAT.facadeA;
  const historic = b.style === 'sandstone' || b.style === 'marble';
  // Which walls face a nearby road (shop shutters on the ground floor).
  const shopWall = ring.map((a, i) => {
    const bb = ring[(i + 1) % ring.length];
    const L = dist(a, bb);
    if (!b.shops || historic || H < GROUND + 1 || L < 2.5) return false;
    const out = norm([bb[1] - a[1], -(bb[0] - a[0])]);
    const mid: P = [(a[0] + bb[0]) / 2, (a[1] + bb[1]) / 2];
    buildingStats.walls++;
    const near = roads.grid.nearest(add(mid, scale(out, 1)), 14);
    if (!near) return (buildingStats.noRoad++, false);
    const s = near.item.spec;
    const reach = s.halfW + Math.max(s.swL, s.swR) + 5;
    const segDir = norm(sub(near.b, near.a));
    if (near.d >= reach) return (buildingStats.far++, false);
    if (Math.abs(dot(segDir, norm(sub(bb, a)))) <= 0.75) return (buildingStats.notParallel++, false);
    if (dot(norm(sub(near.q, mid)), out) <= 0.5) return (buildingStats.notFacing++, false);
    buildingStats.shopWalls++;
    return true;
  });
  if (historic) {
    // Landmark-grade buildings: per-face quads with normals.
    let u = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], bb = ring[(i + 1) % ring.length];
      const L = dist(a, bb);
      if (L < 0.05) continue;
      const out = norm([bb[1] - a[1], -(bb[0] - a[0])]);
      world.wall(t, a, bb, 0, H, out, { mat: upperMat, color, u0: u / 4, uScale: 1 / 4, vScale: 1 / 4 });
      u += L;
    }
  } else if (shopWall.some(Boolean)) {
    let u = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], bb = ring[(i + 1) % ring.length];
      const L = dist(a, bb);
      if (L < 0.05) continue;
      const out = norm([bb[1] - a[1], -(bb[0] - a[0])]);
      if (shopWall[i]) {
        // Shop atlas: 8 x 3 m fronts per row, 4 rows; each wall takes one row from a random shop.
        const row = Math.floor(rnd() * 4);
        world.wall(t, a, bb, 0, GROUND, out, { mat: MAT.shutters, color: [1, 1, 1], u0: Math.floor(rnd() * 8) / 8 + u / 24, uScale: 1 / 24, v0: row / 4, vScale: 1 / (GROUND * 4) });
        shopfrontProps(world, t, a, bb, out, rnd, roomToRoad(a, bb, roads));
      }
      else world.wall(t, a, bb, 0, GROUND, out, { mat: upperMat, color, u0: u / 14, uScale: 1 / 14, v0: 0, vScale: 1 / (2 * STOREY) });
      u += L;
    }
    world.wallRing(t, ring, GROUND, H, { mat: upperMat, color, uScale: 1 / 14, v0: 0, vScale: 1 / (2 * STOREY) });
  } else {
    world.wallRing(t, ring, 0, H, { mat: upperMat, color, uScale: 1 / 14, v0: 0, vScale: 1 / (2 * STOREY) });
  }
  // Street-facing upper floors: a chhajja (slab edge) at every floor line, and split ACs.
  if (!historic && H > GROUND + 1) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], bb = ring[(i + 1) % ring.length];
      const L = dist(a, bb);
      if (L < 2.5 || !(shopWall[i] || facesRoad(a, bb, roads))) continue;
      const out = norm([bb[1] - a[1], -(bb[0] - a[0])]);
      const dir = norm(sub(bb, a));
      const yaw = Math.atan2(out[0], out[1]);
      const mid: P = [(a[0] + bb[0]) / 2, (a[1] + bb[1]) / 2];
      const dark: RGB = [color[0] * 0.86, color[1] * 0.86, color[2] * 0.86];
      const depth = 0.45 + rnd() * 0.3;
      for (let y = GROUND; y < H - 1; y += STOREY) {
        const c = add(mid, scale(out, depth / 2));
        world.prop(t, PROP.ledge, c[0], y - 0.11, c[1], yaw, L + 0.1, 0.11, depth, dark);
      }
      for (let y = GROUND + 1.9; y < H - 1; y += STOREY)
        for (let d = 1 + rnd() * 2; d < L - 1; d += 3.5 + rnd() * 4) {
          if (rnd() > 0.35) continue;
          const p = add(add(a, scale(dir, d)), scale(out, 0.2));
          world.prop(t, PROP.ac, p[0], y - 0.6 + rnd() * 0.3, p[1], yaw, 1, 1, 1);
        }
    }
  }
  // Car-height wall collider; roofs aren't reachable.
  world.wallCollider(t, ring, -0.5, Math.min(H, 8), SURF.asphalt);
  world.flat(t, ring, H, { mat: historic ? upperMat : MAT.roof, color: historic ? color : [shade, shade, shade], uvScale: 1 / 6 });
  // Parapet lip on mapped buildings (generated ones skip it to save vertices).
  if (!historic && H > 5 && b.id < 1_000_000) {
    world.wallRing(t, ring, H, H + 0.8, { mat: upperMat, color, uScale: 1 / 14, v0: 0.02, vScale: 0.005 });
  }
  // Black plastic water tanks: the Delhi skyline signature (instanced at runtime).
  if (b.tank && !historic && H >= 6 && Math.abs(signedArea(ring)) > 25 && pointInPoly(c, ring)) {
    const n = rnd() < 0.3 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const p = add(c, [(rnd() - 0.5) * 2, (rnd() - 0.5) * 2]);
      if (!pointInPoly(p, ring)) continue;
      const r = 0.55 + rnd() * 0.25, h = 1.1 + rnd() * 0.5;
      const tone: RGB = rnd() < 0.8 ? [0.09, 0.09, 0.1] : [0.85, 0.85, 0.82];
      world.prop(t, PROP.tank, p[0], H, p[1], rnd() * 6.28, r, h, r, tone);
    }
  }
}

/** True when a road runs close and parallel in front of the wall a→b. */
function facesRoad(a: P, b: P, roads: RoadNet) {
  const out = norm([b[1] - a[1], -(b[0] - a[0])]);
  const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const near = roads.grid.nearest(add(mid, scale(out, 1)), 14);
  if (!near) return false;
  const s = near.item.spec;
  if (near.d >= s.halfW + Math.max(s.swL, s.swR) + 5) return false;
  if (Math.abs(dot(norm(sub(near.b, near.a)), norm(sub(b, a)))) <= 0.75) return false;
  return dot(norm(sub(near.q, mid)), out) > 0.5;
}

/** Awning colours: galvanised tin, blue/green/orange tarps, faded polycarbonate. */
const AWNINGS: RGB[] = [[0.62, 0.64, 0.66], [0.55, 0.56, 0.57], [0.16, 0.34, 0.66], [0.2, 0.48, 0.32], [0.86, 0.45, 0.14], [0.78, 0.72, 0.5], [0.7, 0.18, 0.16]];

/** How far the wall a→b stands back from the edge of the carriageway in front of it. */
function roomToRoad(a: P, b: P, roads: RoadNet) {
  const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const near = roads.grid.nearest(mid, 14);
  return near ? Math.max(0, near.d - near.item.spec.halfW) : 14;
}

/**
 * Sunshades over the shop openings, one per ~3 m front, some missing. They stop short of the
 * carriageway (`room` m away), so narrow lanes don't get a tin roof over the traffic.
 */
function shopfrontProps(world: TileWorld, t: ReturnType<TileWorld['tileAt']>, a: P, b: P, out: P, rnd: () => number, room = 14) {
  const L = dist(a, b);
  const dir = norm(sub(b, a));
  const yaw = Math.atan2(out[0], out[1]);
  const n = Math.max(1, Math.round(L / 3));
  const seg = L / n;
  for (let k = 0; k < n; k++) {
    if (rnd() < 0.3) continue;
    const p = add(a, scale(dir, seg * (k + 0.5)));
    const depth = Math.min(0.7 + rnd() * 0.8, room - 0.4);
    if (depth < 0.4) continue;
    world.prop(t, PROP.awning, p[0], 2.55 + rnd() * 0.15, p[1], yaw + (rnd() - 0.5) * 0.04, seg - 0.12, 1, depth, AWNINGS[Math.floor(rnd() * AWNINGS.length)]);
  }
}

export function heightFor(tags: Record<string, string>, id: number, area: number): number {
  const h = parseFloat(tags.height ?? '');
  if (h > 2 && h < 150) return h;
  const lv = parseFloat(tags['building:levels'] ?? '');
  if (lv > 0 && lv < 40) return GROUND + (lv - 1) * STOREY + 0.4;
  const rnd = mulberry32(id);
  switch (tags.building) {
    case 'mosque': return 14;
    case 'temple': return 11;
    case 'train_station': return 11;
    case 'hospital': return 18;
    case 'stadium': return 16;
    case 'school': case 'public': return 12;
    case 'commercial': case 'office': case 'retail': return 12 + rnd() * 8;
    case 'apartments': return 15 + rnd() * 9;
    case 'roof': case 'toilets': case 'service': return 3.4;
  }
  if (area < 30) return GROUND + Math.floor(rnd() * 2) * STOREY;
  return GROUND + (1 + Math.floor(rnd() * rnd() * 4)) * STOREY;
}

/**
 * Fills empty street frontage with narrow, deep lots (Old Delhi's havelis
 * and shophouses): up to three rows back from each road, skipping anything
 * the occupancy raster already holds.
 */
/**
 * `sparse`: New Delhi style instead of Old Delhi: one row of larger, lower
 * buildings set back behind gardens, with gaps for lawns and compounds.
 */
export function infill(world: TileWorld, roads: RoadNet, occ: Occupancy, emit: (b: BuildingDef) => void, sparse = false) {
  let id = 1;
  let placed = 0;
  for (const e of roads.edges) {
    const s = e.spec;
    if (e.elev.some((v) => v > 0.3) || s.cls.endsWith('_link')) continue;
    const rnd = mulberry32(e.id * 7919 + 17);
    const major = s.rank >= 2;
    for (const side of [1, -1]) {
      const sw = side > 0 ? s.swL : s.swR;
      for (let row = 0; row < (sparse ? 1 : 3); row++) {
        let d = (side > 0 ? e.cutA : e.cutA) + 1.5 + rnd() * 2;
        const end = e.len - e.cutB - 1.5;
        while (d < end - 3) {
          // Narrow shophouses on the street; bigger havelis/blocks further back.
          const W = sparse ? 14 + rnd() * 14 : row ? 8 + rnd() * 9 : major ? 5 + rnd() * 7 : 3.5 + rnd() * 4.5;
          const D = sparse ? 12 + rnd() * 9 : row ? 12 + rnd() * 6 : (major ? 11 : 8) + rnd() * 7;
          const d1 = Math.min(d + W, end);
          if (d1 - d < 3) break;
          const p0 = at(e.pts, e.cum, d).p, p1 = at(e.pts, e.cum, d1).p;
          const dir = norm(sub(p1, p0));
          const n = scale(perp(dir), side);
          const setback = s.halfW + sw + 0.25 + row * 15.5 + (row ? rnd() * 2 : 0) + (sparse ? 7 + rnd() * 8 : 0);
          if (sparse && rnd() < 0.45) {
            // A lawn, compound or car park instead of a building.
            d = d1 + 4 + rnd() * 10;
            continue;
          }
          // Front row falls back to shallow shop strips built out in front of
          // set-back buildings, as Old Delhi's bazaars are.
          let placedHere = false;
          for (const depth of row || sparse ? [D, D * 0.6] : [D, D * 0.6, 6, 4]) {
            const f0 = add(p0, scale(n, setback)), f1 = add(p1, scale(n, setback));
            const quad: P[] = [f0, f1, add(f1, scale(n, depth)), add(f0, scale(n, depth))];
            if (occ.free(quad)) {
              occ.markPoly(quad, 0.2);
              const lv = sparse ? 1 + Math.floor(rnd() * (major ? 4 : 2)) : major ? 2 + Math.floor(rnd() * 4) : 1 + Math.floor(rnd() * 4);
              emit({
                id: 1_000_000 + id++, poly: quad, height: GROUND + lv * STOREY + 0.4,
                style: rnd() < (sparse ? 0.15 : 0.3) ? 'brick' : 'plaster',
                shops: row === 0 && rnd() < (sparse ? (major ? 0.35 : 0) : major ? 0.95 : 0.7), tank: rnd() < (sparse ? 0.3 : 0.6),
              });
              placed++;
              placedHere = true;
              break;
            }
          }
          d = placedHere ? d1 + (sparse ? 3 + rnd() * 8 : rnd() < 0.12 ? 1 + rnd() * 3 : 0) : d + 1.5;
        }
      }
    }
  }
  return placed;
}
