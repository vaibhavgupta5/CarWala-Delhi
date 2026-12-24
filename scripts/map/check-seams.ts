/**
 * Headless checks of the seams between joined maps (scripts/map/zones.ts SEAMS), over the built
 * maps in public/maps/<zone>/.
 *
 *   node scripts/map/check-seams.ts
 *
 * For each seam, with the southern map moved into the northern one's coordinates (the manifest's
 * link offset):
 *   - road-gap: a road reaches the line on one side and nothing meets it on the other.
 *   - road-step: the two halves meet at different heights or widths (a lip, or a kerb in the road).
 *   - geometry-past-line: road, ground or prop geometry from one map reaching past the line into
 *     the other (it would be drawn twice and z-fight there). Buildings are exempt: each goes whole
 *     to the map holding its centre.
 *   - building-overlap: a building of one map overlapping one of the other's near the line.
 *   - rail-gap / rail-step: the same as the roads, for rail lines crossing the line.
 * Exits 1 on any failure.
 */
import { readFileSync } from 'node:fs';
import { SEAMS } from './zones.ts';

type Pt = [number, number];
const load = (z: string) => ({
  manifest: JSON.parse(readFileSync(`public/maps/${z}/manifest.json`, 'utf8')),
  world: JSON.parse(readFileSync(`public/maps/${z}/world.json`, 'utf8')),
});

let failures = 0;
const MAT_NAMES = ['asphalt', 'paving', 'sandstonePave', 'paint', 'concrete', 'shutters', 'facadeA', 'facadeB', 'roof', 'tank', 'grass', 'water', 'ballast', 'steel', 'redstone', 'marble', 'arches', 'stripes', 'kerb', 'dome', 'cable', 'grime'];
/** Flat, map-wide materials that must stop exactly at the line. */
const CUT_MATS = new Set([0, 1, 2, 3, 10, 11, 12, 18, 21]);

for (const seam of SEAMS) {
  const N = load(seam.north), S = load(seam.south);
  const link = N.manifest.links.find((l: { zone: string }) => l.zone === seam.south);
  const back = S.manifest.links.find((l: { zone: string }) => l.zone === seam.north);
  const report: Record<string, string[]> = { 'road-gap': [], 'road-step': [], 'geometry-past-line': [], 'building-overlap': [], 'rail-gap': [], 'rail-step': [] };
  const fail = (k: string, m: string) => report[k].push(m);
  if (!link || !back) {
    console.log(`== ${seam.north} / ${seam.south}: no link in the manifests`);
    failures++;
    continue;
  }
  const [ox, oz] = link.offset as number[];
  const at = link.at as number;
  const span = link.span as [number, number];
  if (Math.abs(back.at + oz - at) > 0.01) fail('road-gap', `the line is at z ${at} in ${seam.north} but ${back.at + oz} from ${seam.south}`);

  // --- Roads meeting at the line ---
  interface End { x: number; y: number; w: number; name: string; dx: number }
  const ends = (world: { edges: { pts: number[]; y: number[]; w: number; n: string; c: string }[] }, dx: number, dz: number) => {
    const out: End[] = [];
    for (const e of world.edges) {
      const n = e.pts.length / 2;
      for (const k of [0, n - 1]) {
        const x = e.pts[k * 2] + dx, z = e.pts[k * 2 + 1] + dz;
        if (Math.abs(z - at) > 0.5 || x < span[0] - 1 || x > span[1] + 1) continue;
        // Direction across the line (to match carriageways by where they cross, not just touch).
        const j = k === 0 ? 1 : n - 2;
        const vx = e.pts[j * 2] + dx - x, vz = e.pts[j * 2 + 1] + dz - z;
        out.push({ x, y: e.y[k], w: e.w, name: e.n || e.c, dx: vx / (Math.abs(vz) || 1) });
      }
    }
    return out;
  };
  const en = ends(N.world, 0, 0), es = ends(S.world, ox, oz);
  const match = (a: End[], b: End[], sideA: string, sideB: string) => {
    for (const p of a) {
      let best: End | null = null, bd = Infinity;
      for (const q of b) {
        const d = Math.abs(q.x - p.x);
        if (d < bd) { bd = d; best = q; }
      }
      if (!best || bd > 0.6) fail('road-gap', `${p.name} reaches the line at x ${p.x.toFixed(1)} from ${sideA}; nothing meets it from ${sideB} (nearest ${best ? bd.toFixed(1) + ' m off' : 'none'})`);
      else if (sideA === seam.north) {
        if (Math.abs(best.y - p.y) > 0.05) fail('road-step', `${p.name} at x ${p.x.toFixed(1)}: ${p.y.toFixed(2)} m in ${seam.north}, ${best.y.toFixed(2)} m in ${seam.south}`);
        if (Math.abs(best.w - p.w) > 0.05) fail('road-step', `${p.name} at x ${p.x.toFixed(1)}: ${(p.w * 2).toFixed(1)} m wide in ${seam.north}, ${(best.w * 2).toFixed(1)} m in ${seam.south}`);
      }
    }
  };
  match(en, es, seam.north, seam.south);
  match(es, en, seam.south, seam.north);

  // --- Rails ---
  const railEnds = (world: { rails: { n: string; pts: number[]; y: number[] }[] }, dx: number, dz: number) => {
    const out: { x: number; y: number; name: string }[] = [];
    for (const r of world.rails) {
      if (r.y[0] < -1) continue;
      for (let i = 0; i < r.pts.length / 2 - 1; i++) {
        const az = r.pts[i * 2 + 1] + dz, bz = r.pts[i * 2 + 3] + dz;
        // Crossing the line, or (cut there, as they are now) ending on it.
        const onA = Math.abs(az - at) < 0.12 && i === 0, onB = Math.abs(bz - at) < 0.12 && i === r.pts.length / 2 - 2;
        if ((az - at) * (bz - at) > 0 && !onA && !onB) continue;
        const f = onA ? 0 : onB ? 1 : (at - az) / (bz - az || 1);
        const x = r.pts[i * 2] + dx + (r.pts[i * 2 + 2] - r.pts[i * 2]) * f;
        if (x < span[0] || x > span[1]) continue;
        out.push({ x, y: r.y[i] + (r.y[i + 1] - r.y[i]) * f, name: r.n || '(unnamed)' });
      }
    }
    return out;
  };
  const rn = railEnds(N.world, 0, 0), rs = railEnds(S.world, ox, oz);
  for (const p of rn) {
    const q = rs.reduce<{ x: number; y: number } | null>((b, c) => (!b || Math.abs(c.x - p.x) < Math.abs(b.x - p.x) ? c : b), null);
    if (!q || Math.abs(q.x - p.x) > 0.6) fail('rail-gap', `rail ${p.name} crosses the line at x ${p.x.toFixed(1)} in ${seam.north} only`);
    else if (Math.abs(q.y - p.y) > 0.05) fail('rail-step', `rail ${p.name} at x ${p.x.toFixed(1)}: ${p.y.toFixed(2)} / ${q.y.toFixed(2)} m`);
  }
  for (const p of rs) if (!rn.some((q) => Math.abs(q.x - p.x) < 0.6)) fail('rail-gap', `rail ${p.name} crosses the line at x ${p.x.toFixed(1)} in ${seam.south} only`);

  // --- Tile geometry past the line ---
  const past = (z: string, man: { tiles: { file: string; ix: number; iz: number }[] }, keepNorth: boolean, dz: number) => {
    const counts = new Map<number, { n: number; worst: number; x: number }>();
    for (const t of man.tiles) {
      const buf = readFileSync(`public/maps/${z}/${t.file}`);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const dv = new DataView(ab);
      const len = dv.getUint32(4, true);
      const h = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 8, len)));
      const base = 8 + len;
      for (const m of h.meshes as { mat: number; verts: number; pos: number }[]) {
        if (!CUT_MATS.has(m.mat)) continue;
        const pos = new Float32Array(ab, base + m.pos, m.verts * 3);
        for (let i = 0; i < m.verts; i++) {
          const over = keepNorth ? at - (pos[i * 3 + 2] + dz) : pos[i * 3 + 2] + dz - at;
          if (over > 0.05) {
            const c = counts.get(m.mat) ?? { n: 0, worst: 0, x: 0 };
            c.n++;
            if (over > c.worst) { c.worst = over; c.x = pos[i * 3]; }
            counts.set(m.mat, c);
          }
        }
      }
      for (const p of h.props as { kind: number; count: number; data: number }[]) {
        const f = new Float32Array(ab, base + p.data, p.count * 8);
        for (let i = 0; i < p.count; i++) {
          const over = keepNorth ? at - (f[i * 8 + 2] + dz) : f[i * 8 + 2] + dz - at;
          if (over > 0.05 && p.kind !== 0 && p.kind !== 5 && p.kind !== 6 && p.kind !== 7) {
            // (Rooftop tanks, awnings, AC units and ledges go with their building.)
            const c = counts.get(100 + p.kind) ?? { n: 0, worst: 0, x: 0 };
            c.n++;
            if (over > c.worst) { c.worst = over; c.x = f[i * 8]; }
            counts.set(100 + p.kind, c);
          }
        }
      }
    }
    for (const [mat, c] of counts) fail('geometry-past-line', `${z}: ${c.n} ${mat >= 100 ? `prop kind ${mat - 100}` : MAT_NAMES[mat]} vertices past the line, up to ${c.worst.toFixed(2)} m (at x ${c.x.toFixed(0)})`);
  };
  past(seam.north, N.manifest, true, 0);
  past(seam.south, S.manifest, false, oz);

  // --- Buildings near the line ---
  const polys = (world: { buildings: { counts: string; coords: string } }, dx: number, dz: number) => {
    const counts = Buffer.from(world.buildings.counts, 'base64');
    const cb = Buffer.from(world.buildings.coords, 'base64');
    const coords = new Int16Array(cb.buffer, cb.byteOffset, cb.byteLength / 2);
    const out: Pt[][] = [];
    let k = 0;
    for (const n of counts) {
      const poly: Pt[] = [];
      for (let i = 0; i < n; i++, k++) poly.push([coords[k * 2] / 4 + dx, coords[k * 2 + 1] / 4 + dz]);
      if (poly.some((p) => Math.abs(p[1] - at) < 60)) out.push(poly);
    }
    return out;
  };
  const bn = polys(N.world, 0, 0), bs = polys(S.world, ox, oz);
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
      if (hits >= 10) fail('building-overlap', `buildings overlap by ~${hits} m² at (${x0.toFixed(0)}, ${z0.toFixed(0)}) in ${seam.north}'s frame`);
    }
  }

  console.log(`== seam ${seam.north} / ${seam.south} at z ${at.toFixed(1)} (${seam.north}), open x ${span[0].toFixed(0)}..${span[1].toFixed(0)}: ${en.length} / ${es.length} road ends, ${rn.length} / ${rs.length} rail crossings, ${bn.length} / ${bs.length} buildings near`);
  for (const [k, list] of Object.entries(report)) {
    console.log(`  ${k}: ${list.length}`);
    for (const m of list.slice(0, Number(process.env.SHOW ?? 12))) console.log(`    ${m}`);
    if (list.length > Number(process.env.SHOW ?? 12)) console.log(`    … ${list.length - Number(process.env.SHOW ?? 12)} more`);
    failures += list.length;
  }
}
console.log(failures ? `FAIL: ${failures} problems` : 'OK');
process.exit(failures ? 1 : 0);
