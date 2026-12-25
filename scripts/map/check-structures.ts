/**
 * Headless checks over built maps (public/maps/<zone>/): street lights, electricity poles and
 * viaduct / flyover piers must stand clear of the lanes, and elevated railways must clear the roads
 * they cross.
 *
 *   node scripts/map/check-structures.ts [zone ...]     (all built zones by default)
 *
 * Reads the tiles' props (street lights and poles), world.json (roads with their heights, rail lines)
 * and, if present, data/debug/<zone>.structures.json (the piers the build placed; without it, the
 * piers are rebuilt from world.json the way the build used to place them). Exits 1 on any failure.
 *
 *   - pole-in-lane: a street light or pole stands inside a carriageway, at any height it spans
 *     (on a deck, on the road under a deck, or through a deck above it).
 *   - pier-in-lane: a pier's footprint reaches into a carriageway running under or past it.
 *   - rail-low: an elevated or ramping railway is over a road with less than 5 m under its deck.
 *   - metro-at-grade: a metro line runs at road level inside a carriageway.
 *   - rail-on-road: a railway crosses a road on the level where OpenStreetMap has no level crossing
 *     (there the track and the road share a point) and it isn't one of LEVELLED, the bridges the map
 *     is known to lay flat. Needs data/osm/<zone>.json.
 */
import { parseTile } from '../../src/world/delhi/tileFormat.ts';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { Projection } from './geo.ts';
import { ZONES } from './zones.ts';

const MAPS = 'public/maps';
const zones = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(MAPS).filter((z: string) => z !== 'delhi' && existsSync(`${MAPS}/${z}/world.json`));

interface Road { pts: number[]; y: number[]; w: number; n: string; c: string; box: [number, number, number, number] }
interface Pier { x: number; z: number; yaw: number; hx: number; hz: number; top: number; kind: string }

const PROP_LIGHT = 3, PROP_POLE = 4;
/** How tall each prop stands (m), for the heights it occupies. */
const PROP_H: Record<number, number> = { [PROP_LIGHT]: 9.5, [PROP_POLE]: 8 };
/**
 * Street furniture at junctions and on footpaths (scripts/map/streets.ts, roads.ts, furniture.ts):
 * name, height and footprint radius. None may reach into a carriageway at its height.
 */
const FURNITURE: Record<number, { name: string; h: number; r: number }> = {
  9: { name: 'traffic signal', h: 3.6, r: 0.08 },
  10: { name: 'bollard', h: 0.8, r: 0.1 },
  11: { name: 'police booth', h: 3.2, r: 0.7 },
  12: { name: 'chai stall', h: 2.4, r: 0.9 },
  13: { name: 'tree guard', h: 1.4, r: 0.4 },
};
/** Clearance under a bridge deck (Indian road standard is 5.5 m; a metre less is a fail). */
const MIN_CLEAR = 5;
/** Rail deck: depth below the rail and half-width. */
const RAIL_DECK = { depth: 1.4, half: 2.4 };

/**
 * Short bridges the map lays flat, as level crossings (emitRailways in areas.ts for the railway's,
 * isFlyover in roads.ts for the road's), by part, in the part's own metres.
 */
const LEVELLED: Record<string, [number, number, string][]> = {
  central: [[-37, 1629, 'Vivekanand Marg, under the railway in OSM']],
  link: [
    [2434, 810, 'a tertiary road, under the railway in OSM'],
    [2849, 864, 'Vinay Marg Underpass, under the railway in OSM'],
  ],
  highway: [
    [-1171, 2826, 'Sardar Patel Marg, over the railway in OSM'],
    [-1587, 2241, 'San Martin Marg, over the railway in OSM'],
    [-986, 2984, 'Upper Ridge Road, over the railway in OSM'],
    [-904, 3054, 'Upper Ridge Road, over the railway in OSM'],
    [-2642, 1505, 'Shanti Path, over the railway in OSM'],
  ],
};

let failures = 0;
for (const zone of zones) {
  const dir = `${MAPS}/${zone}`;
  const manifest = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));
  const world = JSON.parse(readFileSync(`${dir}/world.json`, 'utf8'));
  const [minX, minZ, maxX, maxZ] = manifest.bounds as number[];
  const inMap = (x: number, z: number) => x > minX && x < maxX && z > minZ && z < maxZ;

  const roads: Road[] = world.edges.map((e: { pts: number[]; y: number[]; w: number; n: string; c: string }) => {
    const xs = e.pts.filter((_, i) => i % 2 === 0), zs = e.pts.filter((_, i) => i % 2 === 1);
    return { ...e, box: [Math.min(...xs) - e.w, Math.min(...zs) - e.w, Math.max(...xs) + e.w, Math.max(...zs) + e.w] };
  });
  const CELL = 32;
  const grid = new Map<string, Road[]>();
  for (const r of roads) {
    for (let gx = Math.floor(r.box[0] / CELL); gx <= Math.floor(r.box[2] / CELL); gx++)
      for (let gz = Math.floor(r.box[1] / CELL); gz <= Math.floor(r.box[3] / CELL); gz++) {
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k)!.push(r);
      }
  }
  /** Roads whose carriageway is within `pad` of (x, z): distance past the kerb (<0 inside) and height there. */
  function roadsAt(x: number, z: number, pad = 0) {
    const out: { r: Road; d: number; y: number }[] = [];
    const seen = new Set<Road>();
    for (const r of grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      if (seen.has(r)) continue;
      seen.add(r);
      let best = Infinity, by = 0;
      for (let i = 0; i < r.pts.length / 2 - 1; i++) {
        const ax = r.pts[i * 2], az = r.pts[i * 2 + 1], bx = r.pts[i * 2 + 2], bz = r.pts[i * 2 + 3];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
        if (d < best) { best = d; by = r.y[i] + (r.y[i + 1] - r.y[i]) * t; }
      }
      if (best - r.w < pad) out.push({ r, d: best - r.w, y: by });
    }
    return out;
  }
  const where = (x: number, z: number) => `(${x.toFixed(0)}, ${z.toFixed(0)})`;
  const report: Record<string, string[]> = { 'pole-in-lane': [], 'pier-in-lane': [], 'furniture-in-lane': [], 'rail-low': [], 'metro-at-grade': [], 'rail-on-road': [] };
  const fail = (k: string, msg: string) => report[k].push(msg);

  // --- Street lights and poles (tile props) ---
  let props = 0, furniture = 0;
  for (const t of manifest.tiles as { file: string }[]) {
    const buf = readFileSync(`${dir}/${t.file}`);
    const { header, buffer: ab, base } = parseTile(t.file, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
    for (const p of header.props as { kind: number; count: number; data: number }[]) {
      const fu = FURNITURE[p.kind];
      if (fu) {
        const f = new Float32Array(ab, base + p.data, p.count * 8);
        for (let i = 0; i < p.count; i++) {
          const x = f[i * 8], y = f[i * 8 + 1], z = f[i * 8 + 2];
          furniture++;
          for (const { r, d, y: ry } of roadsAt(x, z, fu.r - 0.05)) {
            if (ry > y - 1 && ry < y + fu.h) {
              fail('furniture-in-lane', `${fu.name} at ${where(x, z)} y ${y.toFixed(1)}: ${(fu.r - d).toFixed(2)} m into ${r.n || r.c}`);
              break;
            }
          }
        }
        continue;
      }
      if (p.kind !== PROP_LIGHT && p.kind !== PROP_POLE) continue;
      const f = new Float32Array(ab, base + p.data, p.count * 8);
      for (let i = 0; i < p.count; i++) {
        const x = f[i * 8], y = f[i * 8 + 1], z = f[i * 8 + 2];
        props++;
        const h = PROP_H[p.kind] * f[i * 8 + 5];
        for (const { r, d, y: ry } of roadsAt(x, z, -0.05)) {
          // The road is within the heights the post spans (deck above it or road it stands on).
          if (ry > y - 1 && ry < y + h) {
            fail('pole-in-lane', `${p.kind === PROP_LIGHT ? 'street light' : 'pole'} at ${where(x, z)} y ${y.toFixed(1)}: ${(-d).toFixed(1)} m into ${r.n || r.c} (road y ${ry.toFixed(1)})`);
            break;
          }
        }
      }
    }
  }

  // --- Piers ---
  const side = `data/debug/${zone}.structures.json`;
  let piers: Pier[];
  let pierSrc: string;
  if (existsSync(side)) {
    piers = JSON.parse(readFileSync(side, 'utf8')).piers;
    pierSrc = side;
  } else {
    piers = oldPiers(world, roads);
    pierSrc = 'rebuilt from world.json (old placement rules)';
  }
  for (const pr of piers) {
    if (!inMap(pr.x, pr.z)) continue;
    const cs = Math.cos(pr.yaw), sn = Math.sin(pr.yaw);
    const ax = [cs, -sn], az = [sn, cs];
    const samples: [number, number][] = [];
    for (const u of [-1, -0.5, 0, 0.5, 1]) for (const v of [-1, 0, 1]) samples.push([pr.x + ax[0] * pr.hx * u + az[0] * pr.hz * v, pr.z + ax[1] * pr.hx * u + az[1] * pr.hz * v]);
    let hit: string | null = null;
    for (const [sx, sz] of samples) {
      for (const { r, d, y } of roadsAt(sx, sz, -0.1)) {
        // A road under the deck the pier holds up (or beside it at the same level), not the deck itself.
        if (y < pr.top - 2.5) { hit = `${(-d).toFixed(1)} m into ${r.n || r.c} (road y ${y.toFixed(1)})`; break; }
      }
      if (hit) break;
    }
    if (hit) fail('pier-in-lane', `${pr.kind} pier at ${where(pr.x, pr.z)} (top ${pr.top.toFixed(1)}): ${hit}`);
  }

  // --- Rail clearance over roads, metro at grade in roads, and tracks across roads that have no level crossing ---
  const crossings = levelCrossings(zone);
  for (const l of world.rails as { n: string; m: number; pts: number[]; y: number[] }[]) {
    if (l.y[0] < -1) continue; // underground
    let lastBad = -1e9;
    let s = 0;
    for (let i = 0; i < l.pts.length / 2 - 1; i++) {
      const ax = l.pts[i * 2], az = l.pts[i * 2 + 1], bx = l.pts[i * 2 + 2], bz = l.pts[i * 2 + 3];
      const L = Math.hypot(bx - ax, bz - az);
      for (let d = 0; d < L; d += 2, s += 2) {
        const t = d / L, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = l.y[i] + (l.y[i + 1] - l.y[i]) * t;
        if (!inMap(x, z) || s - lastBad < 40) continue;
        for (const { r, y: ry } of roadsAt(x, z, y > 0.3 ? RAIL_DECK.half : 0)) {
          const clear = y - RAIL_DECK.depth - ry;
          if (y > 0.3 && clear < MIN_CLEAR && y - ry > -3) {
            fail('rail-low', `${l.m ? 'metro' : 'rail'} ${l.n || '(unnamed)'} at ${where(x, z)}: rail y ${y.toFixed(1)} over ${r.n || r.c} (y ${ry.toFixed(1)}), ${clear.toFixed(1)} m clear`);
            lastBad = s;
            break;
          }
          if (y <= 0.3 && l.m && Math.abs(ry) < 1) {
            fail('metro-at-grade', `metro ${l.n} at ${where(x, z)} at road level in ${r.n || r.c}`);
            lastBad = s;
            break;
          }
          if (y <= 0.3 && !l.m && Math.abs(ry) < 1 && crossings && !crossings.some(([cx, cz, reach]) => Math.hypot(cx - x, cz - z) < reach)) {
            fail('rail-on-road', `railway ${l.n || '(unnamed)'} at ${where(x, z)} crosses ${r.n || r.c} on the level: no level crossing there in OSM`);
            lastBad = s;
            break;
          }
        }
      }
    }
  }

  console.log(`== ${zone}: ${props} street lights and poles, ${furniture} street furniture, ${piers.length} piers (${pierSrc})`);
  for (const [k, list] of Object.entries(report)) {
    console.log(`  ${k}: ${list.length}`);
    for (const m of list.slice(0, Number(process.env.SHOW ?? 12))) console.log(`    ${m}`);
    if (list.length > Number(process.env.SHOW ?? 12)) console.log(`    … ${list.length - Number(process.env.SHOW ?? 12)} more`);
    failures += list.length;
  }
}
console.log(failures ? `FAIL: ${failures} problems` : 'OK');
process.exit(failures ? 1 : 0);

/** Where a railway may cross a road on the level: OSM's crossings (a point shared by a track and a road) and LEVELLED, with how far each reaches (m). */
function levelCrossings(zone: string): [number, number, number][] | null {
  const file = `data/osm/${zone}.json`, spec = Object.values(ZONES).find((z) => z.id === zone);
  if (!spec || !existsSync(file)) return null;
  const proj = new Projection(spec.origin[0], spec.origin[1], spec.scaleLat);
  const ways = (JSON.parse(readFileSync(file, 'utf8')).elements as { type: string; tags?: Record<string, string>; nodes?: number[]; geometry?: { lat: number; lon: number }[] }[]).filter((e) => e.type === 'way' && e.tags && e.nodes && e.geometry);
  const onRail = new Set<number>();
  for (const w of ways) if (/^(rail|narrow_gauge|light_rail)$/.test(w.tags!.railway ?? '')) for (const n of w.nodes!) onRail.add(n);
  const out: [number, number, number][] = (LEVELLED[zone] ?? []).map(([x, z]) => [x, z, 45]);
  for (const w of ways) {
    if (!w.tags!.highway) continue;
    w.nodes!.forEach((n, i) => {
      if (!onRail.has(n) || !w.geometry![i]) return;
      const [x, z] = proj.project(w.geometry![i].lat, w.geometry![i].lon);
      out.push([x, z, 20]);
    });
  }
  return out;
}

/** Piers as the build placed them before data/debug/*.structures.json existed (approximate). */
function oldPiers(world: { edges: { pts: number[]; y: number[]; w: number }[]; rails: { pts: number[]; y: number[] }[] }, _roads: Road[]): Pier[] {
  const out: Pier[] = [];
  const walk = (pts: number[], ys: number[], start: number, step: number, end: number, cb: (x: number, z: number, y: number, yaw: number) => void) => {
    const cum = [0];
    for (let i = 1; i < pts.length / 2; i++) cum.push(cum[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]));
    const L = cum[cum.length - 1];
    for (let d = start; d < L - end; d += step) {
      let i = 1;
      while (i < cum.length - 1 && cum[i] < d) i++;
      const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
      const dx = pts[i * 2] - pts[i * 2 - 2], dz = pts[i * 2 + 1] - pts[i * 2 - 1];
      cb(pts[i * 2 - 2] + dx * t, pts[i * 2 - 1] + dz * t, ys[i - 1] + (ys[i] - ys[i - 1]) * t, Math.atan2(dx, dz));
    }
  };
  for (const e of world.edges) {
    if (!e.y.some((v) => v > 0.3)) continue;
    walk(e.pts, e.y, 12, 28, 6, (x, z, y, yaw) => y >= 3 && out.push({ x, z, yaw, hx: Math.min(e.w * 1.2, 7) / 2, hz: 0.8, top: y - 1, kind: 'flyover' }));
  }
  for (const r of world.rails) {
    if (r.y[0] < -1) continue;
    walk(r.pts, r.y, 10, 30, 5, (x, z, y, yaw) => y >= 3 && out.push({ x, z, yaw, hx: 1.6, hz: 1.0, top: y - 1.4, kind: 'rail' }));
  }
  return out;
}
