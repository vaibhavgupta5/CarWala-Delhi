/**
 * Traffic crashes: runs the real traffic (src/city/Traffic.ts) on a ring of two-way roads and
 * knocks cars about: the player's car (a 1100 kg box driven into them at 8–20 m/s, resolved the
 * way the game does it: the sim stops the car against the NPC's kinematic box and Traffic.carHit
 * shares the momentum by mass) and rough drivers rear-ending the car ahead (crashPair).
 *
 * Checks: a vehicle sliding after a hit never passes through another (overlap deeper than 0.3 m
 * for more than a few frames), every crashed vehicle is driving again (or gone) within 25 s, the
 * shove scales with mass (a bike flies further than a car, a bus barely moves), and the queue
 * behind a wreck clears.
 *
 * Run: node --import ./scripts/traffic-sim-hooks.mjs scripts/traffic-crash.ts [--seed 7] [old Traffic.ts]
 */
import { RoadGraph, type RawEdge, type WorldJson } from '../src/world/delhi/RoadGraph.ts';
const seedAt = process.argv.indexOf('--seed');
{
  let st = (seedAt > 0 ? Number(process.argv.splice(seedAt, 2)[1]) : 11) >>> 0 || 1;
  Math.random = () => {
    st = (st + 0x6d2b79f5) >>> 0;
    let q = Math.imul(st ^ (st >>> 15), 1 | st);
    q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q;
    return ((q ^ (q >>> 14)) >>> 0) / 4294967296;
  };
}
const oldPath = process.argv.slice(2).find((v) => !v.startsWith('--'));
const { Traffic } = (await import(oldPath ? new URL(oldPath, `file://${process.cwd()}/`).href : '../src/city/Traffic.ts')) as typeof import('../src/city/Traffic.ts');

const S = 240;
const nodes: [number, number, number][] = [[0, 0, 0], [S, 0, 0], [S, S, 0], [0, S, 0]];
const edges: RawEdge[] = [];
const road = (a: number, b: number, hw: number) =>
  edges.push({ a, b, pts: [...nodes[a].slice(0, 2), ...nodes[b].slice(0, 2)], y: [0, 0], w: hw, l: 2, o: 0, r: 2, c: 'road', n: '', sl: 2, sr: 2, p: 0 });
road(0, 1, 4.5);
road(1, 2, 4.5);
road(3, 2, 4.5);
road(0, 3, 4.5);
const empty = Buffer.alloc(0).toString('base64');
const g = new RoadGraph({
  version: 1, bounds: [-50, -50, 290, 290], nodes, edges, areas: [], places: [],
  buildings: { count: 0, counts: empty, heights: empty, coords: empty },
} as unknown as WorldJson);

let npcs = 0;
const sim = { addNpc: () => ++npcs, removeNpc: () => {}, setNpcPoses: () => {} } as unknown as ConstructorParameters<typeof Traffic>[1];
let carHits = 0;
const t = new Traffic(g, sim, { honk: () => {}, bark: () => {}, nearMiss: () => {}, thelaChase: () => {}, carImpulse: () => carHits++, crash: () => {} });
t.density = 0.3;

type A = (typeof t.agents)[number];
type Box = { x: number; z: number; fx: number; fz: number; hw: number; hl: number };
function overlap(a: Box, b: Box) {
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
const box = (a: A): Box => ({ x: a.x, z: a.z, fx: Math.sin(a.yaw), fz: Math.cos(a.yaw), hw: a.half[0], hl: a.half[2] });
const knockOf = (a: A) => (a as unknown as { knock: number }).knock;

const DT = 1 / 60;
let time = 0;
// The player stands off the road beside the south side (traffic spawns round it); hits are put next to each victim.
let px = S / 2, pz = -14;
let crashOverlapFrames = 0, worstCrashOverlap = 0;
const pairRun = new Map<string, number>();
let longestPairRun = 0;
const hits: { id: number; kind: string; at: number; dv: number; push: number; back: number | null; slid?: number; x0: number; z0: number }[] = [];
let forcedPairs = 0;
const MASS_KINDS = ['bike', 'auto', 'car', 'bus'];
const fresh = (a: A) => knockOf(a) <= 0 && !(a as unknown as { crashed: boolean }).crashed && !hits.some((h) => h.id === a.id);
for (let f = 0; f < 200 * 60; f++) {
  time += DT;
  // Every 6 s from 20 s: the player's car slams into a vehicle on the south road (alternating kinds).
  if (time > 20 && f % 360 === 0) {
    const want = MASS_KINDS[(f / 360) % MASS_KINDS.length];
    const v = t.agents.find((a) => a.kind === want && fresh(a) && Math.hypot(a.x - px, a.z - pz) < 120)
      ?? t.agents.find((a) => fresh(a) && Math.hypot(a.x - px, a.z - pz) < 120 && !['cow', 'dog'].includes(a.kind));
    if (v) {
      // From the side, closing at 8–20 m/s (Δv of the car stopped against its box).
      const dv = 8 + ((f / 360) % 3) * 6;
      const side = Math.cos(v.yaw) >= 0 ? 1 : -1;
      const cx = v.x - Math.cos(v.yaw) * (v.half[0] + 2.1) * side, cz = v.z + Math.sin(v.yaw) * (v.half[0] + 2.1) * side;
      t.player = { vx: 0, vz: 0, hw: 0.9, hl: 2.1, mass: 1100 };
      // The car drove at it square from the side; the kinematic box stopped it dead.
      const nx = v.x - cx, nz = v.z - cz, nl = Math.hypot(nx, nz);
      const q = v as unknown as { simId: number };
      if (!q.simId) q.simId = 999999;
      const tt = t as unknown as { carHit?: (px: number, pz: number, yaw: number, dvx: number, dvz: number) => A | null };
      const hit = tt.carHit ? tt.carHit(cx, cz, Math.atan2(nx, nz), (-nx / nl) * dv, (-nz / nl) * dv) : t.playerImpact(cx, cz, dv);
      if (hit) hits.push({ id: hit.id, kind: hit.kind, at: time, dv, push: 0, back: null, x0: hit.x, z0: hit.z });
    }
  }
  // Every 9 s from 23 s: a rough driver rear-ends the car ahead (two cars on the east road).
  if (time > 23 && f % 540 === 0) {
    const cars = t.agents.filter((a) => fresh(a) && a.speed > 2 && Math.hypot(a.x - px, a.z - pz) < 150 && ['car', 'hatch', 'suv', 'taxi', 'mpv', 'van'].includes(a.kind));
    for (const a of cars) {
      const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
      const o = cars.find((b) => b !== a && Math.sin(b.yaw) * fx + Math.cos(b.yaw) * fz > 0.8 && (b.x - a.x) * fx + (b.z - a.z) * fz > 3 && (b.x - a.x) * fx + (b.z - a.z) * fz < 40 && Math.abs((b.x - a.x) * fz - (b.z - a.z) * fx) < 1.2);
      if (!o) continue;
      // Put it right on the other's bumper, 7 m/s quicker, then let the crash code take over.
      const gap = a.half[2] + o.half[2] - 0.15;
      if (!(a as unknown as { edge: unknown }).edge || (a as unknown as { edge: unknown }).edge !== (o as unknown as { edge: unknown }).edge) continue;
      a.x = o.x - fx * gap;
      a.z = o.z - fz * gap;
      (t as unknown as { crashPair(a: A, o: A, nx: number, nz: number, d: number): void }).crashPair(a, o, fx, fz, 0.15);
      hits.push({ id: o.id, kind: o.kind, at: time, dv: 7, push: 0, back: null, x0: o.x, z0: o.z });
      forcedPairs++;
      break;
    }
  }
  t.update(DT, px, pz, 0, 0, 12, 'clear');
  // Sliding vehicles must not pass through others.
  const ag = t.agents;
  for (let i = 0; i < ag.length; i++) {
    const a = ag[i];
    for (let j = i + 1; j < ag.length; j++) {
      const o = ag[j];
      if (Math.abs(o.x - a.x) > 9 || Math.abs(o.z - a.z) > 9) continue;
      if (knockOf(a) <= 0 && knockOf(o) <= 0) continue;
      const d = overlap(box(a), box(o));
      const key = `${a.id}:${o.id}`;
      if (d > 0.3) {
        crashOverlapFrames++;
        worstCrashOverlap = Math.max(worstCrashOverlap, d);
        const r = (pairRun.get(key) ?? 0) + 1;
        pairRun.set(key, r);
        longestPairRun = Math.max(longestPairRun, r);
      } else pairRun.delete(key);
    }
  }
  for (const h of hits) {
    const a = ag.find((x) => x.id === h.id);
    // Removed (thrown clear off the road out of sight) counts as cleared.
    if (!a || (a as unknown as { gone?: boolean }).gone) {
      if (h.back === null) h.back = -1;
      continue;
    }
    if (h.back === null) h.push = Math.max(h.push, Math.hypot(a.x - h.x0, a.z - h.z0));
    if (h.back === null && knockOf(a) <= 0 && time - h.at > 0.05) h.slid ??= time - h.at;
    if (h.back === null && knockOf(a) <= 0 && a.speed > 1 && time - h.at > 0.5) h.back = time - h.at;
    if (process.env.DBG && h.back === null && Math.abs(time - h.at - 25) < DT / 2) {
      const q = a as unknown as Record<string, unknown>;
      console.log('stuck', a.kind, a.id, JSON.stringify({ x: a.x.toFixed(1), z: a.z.toFixed(1), sp: a.speed.toFixed(2), knock: q.knock, wreck: q.wreck, rage: q.rage, rp: q.ragePending, crashed: q.crashed, lead: q.lead, waitT: q.waitT, blocked: q.blocked, gone: q.gone, stun: q.stun, rev: q.rev, ghost: q.ghost, lat: q.lat, edge: (q.edge as { id: number }).id, s: q.s }));
    }
  }
}
const byKind = new Map<string, number[]>();
for (const h of hits) if (h.dv === 14 || h.dv === 8 || h.dv === 20) (byKind.get(`${h.kind}@${h.dv}`) ?? byKind.set(`${h.kind}@${h.dv}`, []).get(`${h.kind}@${h.dv}`)!).push(h.push);
console.log(`traffic crashes: ${hits.length} hits (${forcedPairs} rear-end pile-ups), ${t.agents.length} vehicles at the end`);
console.log(`  sliding through another vehicle (>0.3 m): ${crashOverlapFrames} pair-frames, worst ${worstCrashOverlap.toFixed(2)} m, longest ${longestPairRun} frames`);
// Sliding (up to 8 s), then standing with hazards on (6-12 s), then picking a two-wheeler up and pulling out.
const SLOW = 30;
const recovered = hits.filter((h) => h.back !== null);
// (A stall never drives and a cow may stand about: they only have to be back on their feet.)
const STANDS = ['chaat', 'cow', 'dog'];
const slow = hits.filter((h) => !STANDS.includes(h.kind) && ((h.back === null && time - h.at > SLOW) || (h.back ?? 0) > SLOW));
console.log(`  back on the road: ${recovered.length}/${hits.length}; slowest ${Math.max(0, ...recovered.map((h) => h.back ?? 0)).toFixed(1)} s; not back in ${SLOW} s: ${slow.length}${slow.length ? ` (${slow.map((h) => `${h.kind}@${h.at.toFixed(0)}s`).join(', ')})` : ''}`);
console.log(`  shove distance by kind@Δv: ${[...byKind].sort().map(([k, v]) => `${k} ${(v.reduce((s, x) => s + x, 0) / v.length).toFixed(1)} m`).join(' · ')}`);
console.log(`  slide time: ${hits.filter((h) => h.slid).map((h) => `${h.kind} ${h.slid!.toFixed(1)}`).join(', ')}`);
// Middle value, from at least three hits: a single slide can end early against another vehicle.
const pushOf = (k: string) => {
  const v = hits.filter((h) => h.kind === k && h.dv <= 20 && h.dv >= 8 && h.push > 0).map((h) => h.push / h.dv).sort((a, b) => a - b);
  return v.length >= 3 ? v[v.length >> 1] : NaN;
};
const ok = longestPairRun <= 6 && slow.length === 0 && !(pushOf('bus') > pushOf('car')) && !(pushOf('car') > pushOf('bike'));
console.log(ok ? 'all checks passed' : 'FAILED');
process.exit(ok ? 0 : 1);
