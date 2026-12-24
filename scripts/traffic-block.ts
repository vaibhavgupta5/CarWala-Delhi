/**
 * Traffic and things in the road: runs the real traffic (src/city/Traffic.ts) round a small ring
 * of roads with obstacles on it and checks that no vehicle ever overlaps one.
 *
 * Run: node --import ./scripts/traffic-sim-hooks.mjs scripts/traffic-block.ts [--density 0.05] [--seed 7] [old Traffic.ts]
 *
 * The ring: four 200 m roads. West is a narrow two-way road (6 m wide) with a ramp over its
 * left half, so northbound traffic has to pass in the oncoming half. North (8 m) has a ramp
 * across the middle with room either side. East (8 m) is blocked right across for the first
 * 90 s (a broken-down truck, say), so traffic must stop and queue behind it, then go on once it
 * is gone. South is clear. A crashed car is also left on the south road for 25 s.
 *
 * Checks, every frame: no vehicle's footprint overlaps an obstacle (or the crashed car), no head-on
 * jam (two vehicles nose to nose, neither moving) lasts over 20 s, nothing
 * stands still for a minute once the road is clear, and the queue behind the block is real (cars
 * stopped behind it while it is there, moving through after).
 */
import { RoadGraph, type RawEdge, type WorldJson } from '../src/world/delhi/RoadGraph.ts';
// A seed makes a run repeatable (every random number in the traffic comes from it): `--seed 7`.
const seedAt = process.argv.indexOf('--seed');
if (seedAt > 0) {
  let st = Number(process.argv.splice(seedAt, 2)[1]) >>> 0 || 1;
  Math.random = () => {
    st = (st + 0x6d2b79f5) >>> 0;
    let q = Math.imul(st ^ (st >>> 15), 1 | st);
    q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q;
    return ((q ^ (q >>> 14)) >>> 0) / 4294967296;
  };
}
const oldPath = process.argv.slice(2).find((v, i, all) => !v.startsWith('--') && all[i - 1] !== '--density');
const { Traffic } = (await import(oldPath ? new URL(oldPath, `file://${process.cwd()}/`).href : '../src/city/Traffic.ts')) as typeof import('../src/city/Traffic.ts');

const S = 200;
const nodes: [number, number, number][] = [[0, 0, 0], [S, 0, 0], [S, S, 0], [0, S, 0]];
const edges: RawEdge[] = [];
const road = (a: number, b: number, hw: number) =>
  edges.push({ a, b, pts: [...nodes[a].slice(0, 2), ...nodes[b].slice(0, 2)], y: [0, 0], w: hw, l: 2, o: 0, r: 2, c: 'road', n: '', sl: 2, sr: 2, p: 0 });
road(0, 1, 4); // south, x 0→200 at z 0
road(1, 2, 4); // east, z 0→200 at x 200
road(3, 2, 4); // north, x 0→200 at z 200
road(0, 3, 3); // west, z 0→200 at x 0 (narrow: 6 m)
const empty = Buffer.alloc(0).toString('base64');
const g = new RoadGraph({
  version: 1, bounds: [-50, -50, 250, 250], nodes, edges, areas: [], places: [],
  buildings: { count: 0, counts: empty, heights: empty, coords: empty },
} as unknown as WorldJson);

let npcs = 0;
const sim = { addNpc: () => ++npcs, removeNpc: () => {}, setNpcPoses: () => {} } as unknown as ConstructorParameters<typeof Traffic>[1];
const t = new Traffic(g, sim, { honk: () => {}, bark: () => {}, nearMiss: () => {}, thelaChase: () => {}, carImpulse: () => {} });
// Dense (default, about six times the game's) or the game's own: `--density 0.05`.
const dAt = process.argv.indexOf('--density');
t.density = dAt > 0 ? Number(process.argv.splice(dAt, 2)[1]) : 0.3;

// Obstacles, in each edge's a→b frame (+ lat = left), like Ramps.obstacles() (s padded by 1 m).
const W = g.edges[3].id, N = g.edges[2].id, E = g.edges[1].id;
const ramps = [
  { edge: W, s0: 95, s1: 105, l0: 0.15, l1: 3 }, // narrow road, left half (3.15 m left beside it, as Ramps.ts allows)
  { edge: N, s0: 95, s1: 105, l0: -1.2, l1: 1.2 }, // middle of the north road
];
const block = { edge: E, s0: 99, s1: 101, l0: -4, l1: 4 }; // right across the east road
t.setObstacles([...ramps, block]);

// ---- Geometry: footprints as oriented boxes (centre, unit forward, half width, half length).
type Box = { x: number; z: number; fx: number; fz: number; hw: number; hl: number };
const tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
function obsBox(o: { edge: number; s0: number; s1: number; l0: number; l1: number }): Box {
  const e = g.edges[o.edge];
  const p = g.sample(e, (o.s0 + o.s1) / 2, tmp);
  const lat = (o.l0 + o.l1) / 2;
  // (the 1 m padding at each end is not the ramp)
  return { x: p.x + p.dz * lat, z: p.z - p.dx * lat, fx: p.dx, fz: p.dz, hw: (o.l1 - o.l0) / 2, hl: (o.s1 - o.s0) / 2 - 1 };
}
function overlap(a: Box, b: Box) {
  // Separating axis test on the four box axes.
  const axes = [[a.fx, a.fz], [a.fz, -a.fx], [b.fx, b.fz], [b.fz, -b.fx]];
  const dx = b.x - a.x, dz = b.z - a.z;
  let depth = Infinity;
  for (const [ux, uz] of axes) {
    const ra = a.hl * Math.abs(a.fx * ux + a.fz * uz) + a.hw * Math.abs(a.fz * ux - a.fx * uz);
    const rb = b.hl * Math.abs(b.fx * ux + b.fz * uz) + b.hw * Math.abs(b.fz * ux - b.fx * uz);
    const d = ra + rb - Math.abs(dx * ux + dz * uz);
    if (d <= 0) return 0;
    depth = Math.min(depth, d);
  }
  return depth;
}
const carBox = (a: { x: number; z: number; yaw: number; half: ArrayLike<number> }): Box => ({
  x: a.x, z: a.z, fx: Math.sin(a.yaw), fz: Math.cos(a.yaw), hw: a.half[0], hl: a.half[2],
});

// ---- Run: 4 minutes, player standing in the middle of the ring.
const DT = 1 / 60, PX = 100, PZ = 100;
let time = 0, overlaps = 0, worst = 0, frames = 0;
const byObs = new Map<string, number>();
let queuedMax = 0, throughAfter = 0, wreckOverlaps = 0, wreckPassed = 0;
const still = new Map<number, number>();
// Head-on jams: two vehicles nose to nose, neither moving. Longest, and how often one backed up.
const jam = new Map<number, number>();
let jamMax = 0, backedUp = 0;
const wasRev = new Map<number, number>();
let stuckLong = 0;
let wreck: (typeof t.agents)[number] | null = null;
const passedWreck = new Set<number>();
const lastEastS = new Map<number, number>(), lastWestS = new Map<number, number>();
let pastRampNorth = 0;
for (let f = 0; f < 240 * 60; f++) {
  time += DT;
  if (Math.abs(time - 90) < DT / 2) t.setObstacles(ramps);
  // At 30 s: the first car on the south road crashes and is left there for 25 s.
  if (!wreck && time > 30) {
    wreck = t.agents.find((a) => a.edge === g.edges[0] && a.s > 60 && a.s < 140 && !['cow', 'dog'].includes(a.kind)) ?? null;
    if (wreck) {
      const w = wreck as unknown as { crashed: boolean; wreck: number; speed: number };
      w.crashed = true;
      w.wreck = 25;
      w.speed = 0;
    }
  }
  t.update(DT, PX, PZ, 0, 0, 12, 'clear');
  frames++;
  const live = new Set<number>();
  let queued = 0;
  for (const a of t.agents) {
    live.add(a.id);
    const q = a as unknown as { knock: number; edge: { id: number }; s: number; dir: number };
    const box = carBox(a);
    for (const o of time < 90 ? [...ramps, block] : ramps) {
      const d = overlap(box, obsBox(o));
      // (Not counting a vehicle thrown there in a crash, or while it's sliding.)
      if (d > 0.02 && q.knock <= 0 && !(a as unknown as { crashed: boolean }).crashed) {
        overlaps++;
        worst = Math.max(worst, d);
        const k = o === block ? 'east block' : o.edge === W ? 'narrow-road ramp' : 'north ramp';
        byObs.set(k, (byObs.get(k) ?? 0) + 1);
      }
    }
    if (wreck && a !== wreck && (wreck as unknown as { wreck: number }).wreck > 0) {
      const d = overlap(box, carBox(wreck));
      if (d > 0.05 && q.knock <= 0) wreckOverlaps++;
      if (a.edge === wreck.edge && Math.abs(a.s - wreck.s) < 1) passedWreck.add(a.id);
    }
    // Queue behind the east block: stopped on the east road within 40 m before it.
    if (q.edge.id === E && time < 90) {
      const before = (block.s0 - a.s) * q.dir;
      if (before > 0 && before < 40 && a.speed < 0.3) queued++;
    }
    if (q.edge.id === E && time > 90) {
      const prev = lastEastS.get(a.id);
      if (prev !== undefined && (prev - 100) * (a.s - 100) < 0) throughAfter++;
      lastEastS.set(a.id, a.s);
    }
    // Nose to nose with something coming the other way, both standing.
    {
      const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
      let jammed = false;
      if (Math.abs(a.speed) < 0.3)
        for (const o of t.agents) {
          if (o === a || Math.abs(o.speed) >= 0.3) continue;
          const dx = o.x - a.x, dz = o.z - a.z, f = dx * fx + dz * fz;
          if (f <= 0 || f > 6 + a.half[2] + o.half[2]) continue;
          if (Math.abs(dx * fz - dz * fx) > a.half[0] + o.half[0] + 0.25) continue;
          if (Math.sin(o.yaw) * fx + Math.cos(o.yaw) * fz > -0.3) continue;
          jammed = true;
          break;
        }
      const j = jammed ? (jam.get(a.id) ?? 0) + DT : 0;
      jam.set(a.id, j);
      jamMax = Math.max(jamMax, j);
      const r = (a as unknown as { rev: number }).rev ?? 0;
      if (r === 1 && wasRev.get(a.id) !== 1) backedUp++;
      wasRev.set(a.id, r);
    }
    // Northbound past the ramp on the narrow road (in the other half).
    if (q.edge.id === W) {
      const prev = lastWestS.get(a.id);
      if (q.dir > 0 && prev !== undefined && prev < 100 && a.s >= 100) pastRampNorth++;
      lastWestS.set(a.id, a.s);
    }
    // Standing still for a minute once the road is clear (not wrecks, rows, animals or stalls).
    const busy = a === wreck || ['cow', 'dog', 'chaat'].includes(a.kind) || (a as unknown as { rage: number }).rage > 0;
    if (time > 90 && a.speed < 0.2 && !busy) {
      const s = (still.get(a.id) ?? 0) + DT;
      still.set(a.id, s);
      if (s > 60 && s < 60 + DT * 1.5) stuckLong++;
    } else still.set(a.id, 0);
  }
  queuedMax = Math.max(queuedMax, queued);
}
wreckPassed = passedWreck.size;

console.log(`traffic vs obstacles: 4 min, ${t.agents.length} vehicles at the end`);
console.log(`  overlapping an obstacle: ${overlaps} vehicle-frames (worst ${worst.toFixed(2)} m)${[...byObs].map(([k, v]) => `; ${k} ${v}`).join('')}`);
console.log(`  overlapping the crashed car: ${wreckOverlaps}; ${wreckPassed} went round it`);
console.log(`  queue behind the east block: up to ${queuedMax} stopped; ${throughAfter} drove through once it was gone`);
console.log(`  northbound past the narrow-road ramp (in the oncoming half): ${pastRampNorth}`);
console.log(`  head-on jams: longest ${jamMax.toFixed(1)} s; ${backedUp} times one backed up to let the other by`);
console.log(`  standing still a minute once clear: ${stuckLong}`);
// Queues and passes are only expected in the dense traffic. There, a long wait (behind a chaat
// stall or the ramp on the narrow road, for a gap in a steady stream the other way) is reported
// but doesn't fail the run; at the game's density it does.
const dense = t.density >= 0.2;
const ok = overlaps === 0 && wreckOverlaps === 0 && jamMax <= 20 && (dense ? queuedMax >= 2 && throughAfter >= 3 && pastRampNorth >= 3 : stuckLong === 0);
console.log(ok ? 'all checks passed' : 'FAILED');
process.exit(ok ? 0 : 1);
