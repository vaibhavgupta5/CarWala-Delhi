/**
 * The big map's stitched Delhi: where each map (zone) sits relative to the one being driven.
 * Pure maths, no DOM (tested by scripts/bigmap-check.ts).
 *
 * Every map is a local tangent-plane projection (scripts/map/geo.ts): x = −(lon − lon0)·mLon,
 * z = (lat − lat0)·mLat, the metres-per-degree taken at `scaleLat`. Old Delhi, Central Delhi and
 * Lodhi Road share one scale, so going from one to another is a pure shift (the manifests' link
 * offsets); Hauz Khas has its own, so it goes through latitude and longitude, which puts it in
 * its true place, some 1.8 km south of Lodhi Road with the unmapped gap between.
 */

/** The scale latitude shared by the three joined maps (JOINED_SCALE in scripts/map/zones.ts). */
export const JOINED_SCALE_LAT = (28.6065 + 28.637) / 2;

export interface ZoneGeo {
  id: string;
  lat0: number;
  lon0: number;
  mLat: number;
  mLon: number;
  /** [minX, minZ, maxX, maxZ] in the map's own metres. */
  bounds: [number, number, number, number];
}

/** The fields of a manifest the geometry needs. */
export interface ManifestGeo {
  lat0: number;
  lon0: number;
  bounds: [number, number, number, number];
  scaleLat?: number;
  links?: unknown[];
}

/** Metres per degree of latitude and longitude at `lat` (the same series as scripts/map/geo.ts). */
export function metresPerDeg(lat: number) {
  const φ = (lat * Math.PI) / 180;
  return {
    mLat: 111132.92 - 559.82 * Math.cos(2 * φ) + 1.175 * Math.cos(4 * φ),
    mLon: 111412.84 * Math.cos(φ) - 93.5 * Math.cos(3 * φ),
  };
}

/** A map's projection from its manifest. Joined maps (with seams) use the shared scale. */
export function geoOf(id: string, m: ManifestGeo): ZoneGeo {
  const scaleLat = m.scaleLat ?? (m.links?.length ? JOINED_SCALE_LAT : m.lat0);
  return { id, lat0: m.lat0, lon0: m.lon0, ...metresPerDeg(scaleLat), bounds: m.bounds };
}

export function toLatLon(g: ZoneGeo, x: number, z: number): [number, number] {
  return [g.lat0 + z / g.mLat, g.lon0 - x / g.mLon];
}

export function fromLatLon(g: ZoneGeo, lat: number, lon: number): [number, number] {
  return [-(lon - g.lon0) * g.mLon, (lat - g.lat0) * g.mLat];
}

/** x' = ax·x + bx, z' = az·z + bz. */
export interface Affine {
  ax: number;
  bx: number;
  az: number;
  bz: number;
}

export const IDENTITY: Affine = { ax: 1, bx: 0, az: 1, bz: 0 };

/** Takes `from`'s coordinates into `to`'s (exact: both projections are axis-aligned). */
export function zoneToZone(from: ZoneGeo, to: ZoneGeo): Affine {
  if (from === to) return IDENTITY;
  return {
    ax: to.mLon / from.mLon,
    bx: -(from.lon0 - to.lon0) * to.mLon,
    az: to.mLat / from.mLat,
    bz: (from.lat0 - to.lat0) * to.mLat,
  };
}

export function apply(a: Affine, x: number, z: number): [number, number] {
  return [a.ax * x + a.bx, a.az * z + a.bz];
}

export function invert(a: Affine): Affine {
  return { ax: 1 / a.ax, bx: -a.bx / a.ax, az: 1 / a.az, bz: -a.bz / a.az };
}

/** A map's bounds taken into another map's coordinates. */
export function boundsIn(a: Affine, b: [number, number, number, number]): [number, number, number, number] {
  const [x0, z0] = apply(a, b[0], b[1]), [x1, z1] = apply(a, b[2], b[3]);
  return [Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)];
}

/** The first map whose bounds (in the driven map's coordinates) hold (x, z), or null. */
export function zoneAt<T extends { bounds: [number, number, number, number] }>(zones: readonly T[], x: number, z: number): T | null {
  for (const zn of zones) {
    const b = zn.bounds;
    if (x >= b[0] && x <= b[2] && z >= b[1] && z <= b[3]) return zn;
  }
  return null;
}

/** The union of some bounds. */
export function unionBounds(list: readonly [number, number, number, number][]): [number, number, number, number] {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const b of list) {
    x0 = Math.min(x0, b[0]); z0 = Math.min(z0, b[1]); x1 = Math.max(x1, b[2]); z1 = Math.max(z1, b[3]);
  }
  return [x0, z0, x1, z1];
}

/**
 * Unmapped gaps between maps stacked north–south: for each map, the nearest one wholly north of
 * it that overlaps it east–west, if the gap is wider than `min` metres. `x` is the middle of the
 * overlap, `z0`/`z1` the gap's south and north edges.
 */
export function gaps<T extends { id: string; bounds: [number, number, number, number] }>(zones: readonly T[], min = 100) {
  const out: { south: string; north: string; x: number; z0: number; z1: number; width: number }[] = [];
  for (const s of zones) {
    let best: T | null = null, bd = Infinity;
    for (const n of zones) {
      if (n === s) continue;
      const d = n.bounds[1] - s.bounds[3];
      const overlap = Math.min(s.bounds[2], n.bounds[2]) - Math.max(s.bounds[0], n.bounds[0]);
      if (d >= -1 && overlap > 0 && d < bd) {
        bd = d;
        best = n;
      }
    }
    if (best && bd > min) {
      const lo = Math.max(s.bounds[0], best.bounds[0]), hi = Math.min(s.bounds[2], best.bounds[2]);
      out.push({ south: s.id, north: best.id, x: (lo + hi) / 2, z0: s.bounds[3], z1: best.bounds[1], width: bd });
    }
  }
  return out;
}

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
 * Screen ↔ map for the big map: the view is centred on (cx, cz) of the driven map, at `k` screen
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

// --- Distances, crossings and edge guidance -------------------------------------------------------

/** A distance as a driving game shows it: "40 m", "850 m", "1.2 km", "12 km". */
export function fmtDist(m: number) {
  if (!Number.isFinite(m) || m < 0) return '–';
  if (m < 995) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  const km = m / 1000;
  return km < 9.95 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/** A seam as the guidance needs it (ZoneLink's fields). */
export interface SeamLine {
  zone: string;
  side: 'north' | 'south';
  at: number;
  span: [number, number];
}

/** Where a road carries on into the next map: a group of road ends on a seam (both carriageways). */
export interface Crossing {
  zone: string;
  x: number;
  z: number;
  /** The biggest road's rank and name there. */
  rank: number;
  name: string;
  /**
   * Where a GPS route can end to cross here: the end of a road you may drive out along (not
   * the inbound carriageway of a one-way pair). Absent if the ends didn't say.
   */
  goal?: { x: number; z: number; rank: number };
}

/**
 * Groups road ends on the seams (points within `merge` m of each other on the same seam become
 * one crossing, at their middle). `ends`: the graph's seam nodes with their road's rank and name.
 */
export function crossingsOf(links: readonly SeamLine[], ends: readonly { x: number; z: number; rank: number; name: string; out?: boolean }[], merge = 40): Crossing[] {
  const out: (Crossing & { n: number; sx: number })[] = [];
  const sorted = [...ends].sort((a, b) => a.x - b.x);
  for (const e of sorted) {
    const l = links.find((q) => Math.abs(e.z - q.at) < 1.5 && e.x >= q.span[0] - 2 && e.x <= q.span[1] + 2);
    if (!l) continue;
    const last = out.length ? out[out.length - 1] : null;
    if (last && last.zone === l.zone && e.x - last.x <= merge) {
      last.sx += e.x;
      last.n++;
      last.x = last.sx / last.n;
      if (e.rank > last.rank || (!last.name && e.name)) {
        last.rank = Math.max(last.rank, e.rank);
        last.name = e.name || last.name;
      }
      if (e.out && (!last.goal || e.rank > last.goal.rank)) last.goal = { x: e.x, z: e.z, rank: e.rank };
    } else out.push({ zone: l.zone, x: e.x, z: l.at, rank: e.rank, name: e.name, n: 1, sx: e.x, goal: e.out ? { x: e.x, z: e.z, rank: e.rank } : undefined });
  }
  return out.map(({ zone, x, z, rank, name, goal }) => (goal ? { zone, x, z, rank, name, goal } : { zone, x, z, rank, name }));
}

/** The map edge nearest (x, z) of `bounds`: which side, how far, and the seam open there (if any). */
export function nearestEdge(bounds: readonly number[], links: readonly SeamLine[], x: number, z: number) {
  const [x0, z0, x1, z1] = bounds;
  // x grows to the west on these maps.
  const sides = [
    { side: 'south' as const, d: z - z0 },
    { side: 'north' as const, d: z1 - z },
    { side: 'east' as const, d: x - x0 },
    { side: 'west' as const, d: x1 - x },
  ].sort((a, b) => a.d - b.d);
  const s = sides[0];
  const open = s.side === 'north' || s.side === 'south' ? links.find((l) => l.side === s.side && x >= l.span[0] && x <= l.span[1]) ?? null : null;
  return { side: s.side, dist: Math.max(0, s.d), open };
}

/** Maps reachable by road from `from`, in order of crossings: the zones on the way to `to` (empty if none). */
export function zonePath(from: string, to: string, linksOf: (id: string) => readonly string[]): string[] {
  if (from === to) return [from];
  const prev = new Map<string, string>([[from, '']]);
  const q = [from];
  while (q.length) {
    const z = q.shift()!;
    for (const n of linksOf(z)) {
      if (prev.has(n)) continue;
      prev.set(n, z);
      if (n === to) {
        const path = [n];
        for (let c = z; c; c = prev.get(c)!) path.unshift(c);
        return path;
      }
      q.push(n);
    }
  }
  return [];
}

/**
 * The crossing to drive to for a target beyond this map: the one on the seam to `next` (the next
 * map on the way) that makes the trip shortest as the crow flies (car → crossing → target).
 * Big roads win ties (a gali to the seam is no quicker in a straight line, and much slower).
 */
export function viaCrossing(crossings: readonly Crossing[], next: string | null, px: number, pz: number, tx: number, tz: number) {
  let best: Crossing | null = null, bd = Infinity;
  for (const c of crossings) {
    if (next && c.zone !== next) continue;
    // Only crossings a route can end on, when the ends said which those are.
    if (c.goal === undefined && crossings.some((q) => q.goal)) continue;
    const d = (Math.hypot(c.x - px, c.z - pz) + Math.hypot(tx - c.x, tz - c.z)) * (1 + (5 - Math.min(5, c.rank)) * 0.04);
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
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

/** An arrow for a compass direction from (dx, dz) in map metres (x grows west, z north). */
export function arrowOf(dx: number, dz: number) {
  // Screen angle: east is +screen x = −dx, north is −screen y.
  const a = Math.atan2(-dx, dz); // 0 = north, clockwise to the east
  const i = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
  return ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][i];
}
