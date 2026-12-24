/**
 * Headless checks of the lines where the parts of the city meet (scripts/map/zones.ts SEAMS), over
 * the built parts in public/maps/<part>/ and the city put together from them (public/maps/delhi/).
 *
 *   node scripts/map/check-seams.ts [part ...]     (only the seams touching these parts)
 *
 * For each seam, both parts in the city's coordinates; `hi` is the part on the larger z (north) or
 * x (west) side, `u` runs along the line and `v` across it:
 *   - road-gap: a road reaches the line on one side and nothing meets it on the other.
 *   - road-step: the two halves meet at different heights or widths (a lip, or a kerb in the road).
 *   - geometry-past-line: road, ground or prop geometry from one part reaching past the line into
 *     the other (it would be drawn twice and z-fight there). Buildings are exempt: each goes whole
 *     to the part holding its centre.
 *   - building-overlap: a building of one part overlapping one of the other's near the line.
 *   - rail-gap / rail-step: the same as the roads, for rail lines crossing the line.
 *   - not-tied: a road that meets its other half, but still ends at the line in the city.
 * Exits 1 on any failure.
 */
import { existsSync, readFileSync } from 'node:fs';
import { SEAMS } from './zones.ts';
import { parseTile } from '../../src/world/delhi/tileFormat.ts';
import { toWorld } from '../../src/world/zones.ts';

type Pt = [number, number];
const json = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
const city = { manifest: json('public/maps/delhi/manifest.json'), world: json('public/maps/delhi/world.json') };
const load = (z: string) => ({
  manifest: json(`public/maps/${z}/manifest.json`),
  world: json(`public/maps/${z}/world.json`),
  offset: city.manifest.parts.find((p: { id: string }) => p.id === z).offset as Pt,
});
const only = process.argv.slice(2);

let failures = 0;
const MAT_NAMES = ['asphalt', 'paving', 'sandstonePave', 'paint', 'concrete', 'shutters', 'facadeA', 'facadeB', 'roof', 'tank', 'grass', 'water', 'ballast', 'steel', 'redstone', 'marble', 'arches', 'stripes', 'kerb', 'dome', 'cable', 'grime'];
/** Flat, map-wide materials that must stop exactly at the line. */
const CUT_MATS = new Set([0, 1, 2, 3, 10, 11, 12, 18, 21]);

for (const seam of SEAMS) {
  const across = 'lat' in seam;
  const [hi, lo] = across ? [seam.north, seam.south] : [seam.west, seam.east];
  if (only.length && !only.includes(hi) && !only.includes(lo)) continue;
  if (![hi, lo].every((z) => existsSync(`public/maps/${z}/world.json`) && city.manifest.parts.some((p: { id: string }) => p.id === z))) {
    console.log(`== ${hi} / ${lo}: not built, skipped`);
    continue;
  }
  const N = load(hi), S = load(lo);
  /** Which coordinate runs across the line (v), and which along it (u). */
  const V = across ? 1 : 0, U = 1 - V;
  const at = across ? toWorld(seam.lat, 77.18).z : toWorld(28.6, seam.lon).x;
  const report: Record<string, string[]> = { 'road-gap': [], 'road-step': [], 'geometry-past-line': [], 'building-overlap': [], 'rail-gap': [], 'rail-step': [], 'not-tied': [] };
  const fail = (k: string, m: string) => report[k].push(m);
  const span = [Math.max(...[N, S].map((q) => q.manifest.bounds[U] + q.offset[U])), Math.min(...[N, S].map((q) => q.manifest.bounds[U + 2] + q.offset[U]))] as [number, number];

  // --- Roads meeting at the line ---
  interface End { x: number; y: number; w: number; name: string; dx: number }
  const ends = (world: { edges: { pts: number[]; y: number[]; w: number; n: string; c: string }[] }, off: Pt) => {
    const out: End[] = [];
    for (const e of world.edges) {
      const n = e.pts.length / 2;
      for (const k of [0, n - 1]) {
        const x = e.pts[k * 2 + U] + off[U], z = e.pts[k * 2 + V] + off[V];
        if (Math.abs(z - at) > 0.5 || x < span[0] - 1 || x > span[1] + 1) continue;
        // Direction across the line (to match carriageways by where they cross, not just touch).
        const j = k === 0 ? 1 : n - 2;
        const vx = e.pts[j * 2 + U] + off[U] - x, vz = e.pts[j * 2 + V] + off[V] - z;
        out.push({ x, y: e.y[k], w: e.w, name: e.n || e.c, dx: vx / (Math.abs(vz) || 1) });
      }
    }
    return out;
  };
  const en = ends(N.world, N.offset), es = ends(S.world, S.offset);
  const match = (a: End[], b: End[], sideA: string, sideB: string) => {
    for (const p of a) {
      let best: End | null = null, bd = Infinity;
      for (const q of b) {
        const d = Math.abs(q.x - p.x);
        if (d < bd) { bd = d; best = q; }
      }
      if (!best || bd > 0.6) fail('road-gap', `${p.name} reaches the line at x ${p.x.toFixed(1)} from ${sideA}; nothing meets it from ${sideB} (nearest ${best ? bd.toFixed(1) + ' m off' : 'none'})`);
      else if (sideA === hi) {
        if (Math.abs(best.y - p.y) > 0.05) fail('road-step', `${p.name} at x ${p.x.toFixed(1)}: ${p.y.toFixed(2)} m in ${hi}, ${best.y.toFixed(2)} m in ${lo}`);
        if (Math.abs(best.w - p.w) > 0.15) fail('road-step', `${p.name} at x ${p.x.toFixed(1)}: ${(p.w * 2).toFixed(1)} m wide in ${hi}, ${(best.w * 2).toFixed(1)} m in ${lo}`);
      }
    }
  };
  match(en, es, hi, lo);
  match(es, en, lo, hi);

  // --- Rails ---
  const railEnds = (world: { rails: { n: string; pts: number[]; y: number[] }[] }, off: Pt) => {
    const out: { x: number; y: number; name: string }[] = [];
    for (const r of world.rails) {
      if (r.y[0] < -1) continue;
      for (let i = 0; i < r.pts.length / 2 - 1; i++) {
        const az = r.pts[i * 2 + V] + off[V], bz = r.pts[i * 2 + 2 + V] + off[V];
        // Crossing the line, or (cut there, as they are now) ending on it.
        const onA = Math.abs(az - at) < 0.12 && i === 0, onB = Math.abs(bz - at) < 0.12 && i === r.pts.length / 2 - 2;
        if ((az - at) * (bz - at) > 0 && !onA && !onB) continue;
        const f = onA ? 0 : onB ? 1 : (at - az) / (bz - az || 1);
        const x = r.pts[i * 2 + U] + off[U] + (r.pts[i * 2 + 2 + U] - r.pts[i * 2 + U]) * f;
        if (x < span[0] || x > span[1]) continue;
        out.push({ x, y: r.y[i] + (r.y[i + 1] - r.y[i]) * f, name: r.n || '(unnamed)' });
      }
    }
    return out;
  };
  const rn = railEnds(N.world, N.offset), rs = railEnds(S.world, S.offset);
  for (const p of rn) {
    const q = rs.reduce<{ x: number; y: number } | null>((b, c) => (!b || Math.abs(c.x - p.x) < Math.abs(b.x - p.x) ? c : b), null);
    if (!q || Math.abs(q.x - p.x) > 0.6) fail('rail-gap', `rail ${p.name} crosses the line at x ${p.x.toFixed(1)} in ${hi} only`);
    else if (Math.abs(q.y - p.y) > 0.05) fail('rail-step', `rail ${p.name} at x ${p.x.toFixed(1)}: ${p.y.toFixed(2)} / ${q.y.toFixed(2)} m`);
  }
  for (const p of rs) if (!rn.some((q) => Math.abs(q.x - p.x) < 0.6)) fail('rail-gap', `rail ${p.name} crosses the line at x ${p.x.toFixed(1)} in ${lo} only`);

  // --- Tile geometry past the line ---
  const past = (z: string, man: { tiles: { file: string; min: number[]; max: number[] }[] }, keepNorth: boolean, off: Pt) => {
    const counts = new Map<number, { n: number; worst: number; x: number }>();
    for (const t of man.tiles) {
      // (Only tiles that reach the line: the rest can't be past it.)
      const reach = keepNorth ? at - (t.min[V * 2] + off[V]) : t.max[V * 2] + off[V] - at;
      if (reach < 0.05) continue;
      const buf = readFileSync(`public/maps/${z}/${t.file}`);
      const { header: h, buffer: ab, base } = parseTile(t.file, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, off);
      for (const m of h.meshes as { mat: number; verts: number; pos: number }[]) {
        if (!CUT_MATS.has(m.mat)) continue;
        const pos = new Float32Array(ab, base + m.pos, m.verts * 3);
        for (let i = 0; i < m.verts; i++) {
          const over = keepNorth ? at - pos[i * 3 + V * 2] : pos[i * 3 + V * 2] - at;
          if (over > 0.05) {
            const c = counts.get(m.mat) ?? { n: 0, worst: 0, x: 0 };
            c.n++;
            if (over > c.worst) { c.worst = over; c.x = pos[i * 3 + U * 2]; }
            counts.set(m.mat, c);
          }
        }
      }
      for (const p of h.props as { kind: number; count: number; data: number }[]) {
        const f = new Float32Array(ab, base + p.data, p.count * 8);
        for (let i = 0; i < p.count; i++) {
          const over = keepNorth ? at - f[i * 8 + V * 2] : f[i * 8 + V * 2] - at;
          if (over > 0.05 && p.kind !== 0 && p.kind !== 5 && p.kind !== 6 && p.kind !== 7) {
            // (Rooftop tanks, awnings, AC units and ledges go with their building.)
            const c = counts.get(100 + p.kind) ?? { n: 0, worst: 0, x: 0 };
            c.n++;
            if (over > c.worst) { c.worst = over; c.x = f[i * 8 + U * 2]; }
            counts.set(100 + p.kind, c);
          }
        }
      }
    }
    for (const [mat, c] of counts) fail('geometry-past-line', `${z}: ${c.n} ${mat >= 100 ? `prop kind ${mat - 100}` : MAT_NAMES[mat]} vertices past the line, up to ${c.worst.toFixed(2)} m (at x ${c.x.toFixed(0)})`);
  };
  past(hi, N.manifest, true, N.offset);
  past(lo, S.manifest, false, S.offset);

  // --- Buildings near the line ---
  const polys = (world: { buildings: { counts: string; coords: string } }, off: Pt) => {
    const counts = Buffer.from(world.buildings.counts, 'base64');
    const cb = Buffer.from(world.buildings.coords, 'base64');
    const coords = new Int16Array(cb.buffer, cb.byteOffset, cb.byteLength / 2);
    const out: Pt[][] = [];
    let k = 0;
    for (const n of counts) {
      const poly: Pt[] = [];
      for (let i = 0; i < n; i++, k++) poly.push([coords[k * 2] / 4 + off[0], coords[k * 2 + 1] / 4 + off[1]]);
      if (poly.some((p) => Math.abs(p[V] - at) < 60)) out.push(poly);
    }
    return out;
  };
  const bn = polys(N.world, N.offset), bs = polys(S.world, S.offset);
  const inPoly = (p: Pt, poly: Pt[]) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  };
  for (const a of bn) {
    const ax = a.map((p) => p[0]), az = a.map((p) => p[1]);
    for (const b of bs) {
      const bx = b.map((p) => p[0]), bz = b.map((p) => p[1]);
      if (Math.max(...ax) < Math.min(...bx) || Math.min(...ax) > Math.max(...bx) || Math.max(...az) < Math.min(...bz) || Math.min(...az) > Math.max(...bz)) continue;
      // Overlap by more than a sliver: sample a's interior.
      let hits = 0;
      const x0 = Math.min(...ax), x1 = Math.max(...ax), z0 = Math.min(...az), z1 = Math.max(...az);
      for (let x = x0 + 0.5; x < x1; x += 1) for (let z = z0 + 0.5; z < z1; z += 1) if (inPoly([x, z], a) && inPoly([x, z], b)) hits++;
      // (Slivers under ~10 m² are the occupancy raster's 1.5 m cells, as anywhere in a map.)
      if (hits >= 10) fail('building-overlap', `buildings overlap by ~${hits} m² at (${x0.toFixed(0)}, ${z0.toFixed(0)})`);
    }
  }

  // --- One road in the city ---
  const deg = new Map<number, number>();
  for (const e of city.world.edges) for (const n of [e.a, e.b]) deg.set(n, (deg.get(n) ?? 0) + 1);
  city.world.nodes.forEach((n: number[], i: number) => {
    if (deg.get(i) !== 1 || Math.abs(n[V] - at) > 0.4 || n[U] < span[0] || n[U] > span[1]) return;
    if (en.some((p) => Math.abs(p.x - n[U]) < 0.6) && es.some((p) => Math.abs(p.x - n[U]) < 0.6)) fail('not-tied', `the road at ${n[0].toFixed(1)}, ${n[1].toFixed(1)} still ends at the line`);
  });

  console.log(`== seam ${hi} / ${lo} at ${across ? 'z' : 'x'} ${at.toFixed(1)}, along ${span[0].toFixed(0)}..${span[1].toFixed(0)}: ${en.length} / ${es.length} road ends, ${rn.length} / ${rs.length} rail crossings, ${bn.length} / ${bs.length} buildings near`);
  for (const [k, list] of Object.entries(report)) {
    console.log(`  ${k}: ${list.length}`);
    for (const m of list.slice(0, Number(process.env.SHOW ?? 12))) console.log(`    ${m}`);
    if (list.length > Number(process.env.SHOW ?? 12)) console.log(`    … ${list.length - Number(process.env.SHOW ?? 12)} more`);
    failures += list.length;
  }
}
console.log(failures ? `FAIL: ${failures} problems` : 'OK');
process.exit(failures ? 1 : 0);
