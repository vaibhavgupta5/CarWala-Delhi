/**
 * People on foot at the level crossings: the real crowd (src/city/Crowd.ts), trains and barriers at each
 * crossing with a footpath, seen from 45 m off. When a train is on the road nobody may be on its track;
 * and with the barriers down somebody should be seen waiting.
 *
 * Run: node scripts/crossing-walkers.ts [minutes at each, 12] [--free: nobody heeds the barriers, for comparison]
 *   [--at San (part of a name, or the x of a nameless road)] [--who: lists everyone caught]
 */
import { readFileSync } from 'node:fs';

(globalThis as { realMeshes?: boolean }).realMeshes = true;
await import('./traffic-sim-hooks.mjs');
// (No browser here: whatever paints a picture paints on nothing.)
const nothing: unknown = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'data' ? new Uint8ClampedArray(4) : nothing), apply: () => nothing, set: () => true });
(globalThis as { document?: unknown }).document = { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => nothing, addEventListener() {} }) };
let st = 11;
const random = () => {
  st = (st + 0x6d2b79f5) >>> 0;
  let t = Math.imul(st ^ (st >>> 15), st | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
Math.random = random;
const free = process.argv.includes('--free'), minutes = Number(process.argv.slice(2).find((a) => +a > 0) ?? 12);
const THREE = await import('three/webgpu');
const { RoadGraph } = await import('../src/world/delhi/RoadGraph.ts');
const { Rail } = await import('../src/world/delhi/Rail.ts');
const { Crossings } = await import('../src/world/delhi/Crossings.ts');
const { Crowd } = await import('../src/city/Crowd.ts');
const graph = new RoadGraph(JSON.parse(readFileSync(new URL('../public/maps/delhi/world.json', import.meta.url), 'utf8')));
const sim = new Proxy({}, { get: () => () => 0 }), kit = { mat: null, glow: null, m: new THREE.Matrix4(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), arm: () => new THREE.BufferGeometry() };
const rail = new Rail(graph, sim as never), crossings = new Crossings(graph, rail, sim as never, kit as never);
const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 2200), dt = 1 / 30, at = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
const only = process.argv.includes('--at') ? process.argv[process.argv.indexOf('--at') + 1] : '';
/** Who was there, on what road and doing what. */
const say = (p: unknown, t: number, warn: number) => {
  const q = p as { edge: { id: number; name?: string; cls: string; len: number }; s: number; lat: number; dir: number; crossing: boolean; role: number; flee: number; wait: number; walk: number; age: string; hurt: number };
  console.log(`    ${t.toFixed(0)} s, warned ${warn.toFixed(0)} s: road ${q.edge.id} ${q.edge.cls}, ${q.s.toFixed(0)} of ${q.edge.len.toFixed(0)} m, ${q.lat.toFixed(1)} m aside, dir ${q.dir}, role ${q.role}, flee ${q.flee}, crossing ${q.crossing}, ${q.age}, gate ${JSON.stringify(crossings.footways().filter((r) => r.edge === q.edge.id).map((r) => [r.s0 | 0, r.s1 | 0]))}`);
};
let failed = 0, waits = 0, met = 0;
for (const [i, c] of crossings.list.entries()) {
  if (!rail.trains.some((t) => t.dwell !== Infinity && c.tracks.some((k) => k.line === t.line))) continue;
  if (only && !(c.name || c.x.toFixed(0)).includes(only)) continue;
  const crowd = new Crowd(graph, { bark() {}, hit() {}, thud() {}, carImpulse() {} } as never, random);
  if (!free) crowd.setRails(crossings.footways());
  const px = c.x + 32, pz = c.z + 32, car = { x: px, y: 0, z: pz, yaw: 0, vx: 0, vz: 0, hw: 0.9, hl: 2, mass: 1100 };
  const g = { traffic: { agents: [] }, car, busy: false, bike: false, live: true, bell() {}, smash() {}, toast() {}, pay() {} };
  cam.position.set(px, 2, pz);
  cam.lookAt(c.x, 1, c.z);
  cam.updateMatrixWorld();
  const struck = new Set<unknown>();
  let over = 0, waiting = 0, trains = 0, on = false, near = 0, n = 0;
  const peds = (crowd as unknown as { peds: { x: number; z: number; role: number }[] }).peds, was = new Map<unknown, { x: number; z: number; d: number }>();
  for (let f = 0; f < (minutes * 60) / dt; f++) {
    rail.run(dt);
    crossings.update(dt, px, pz, g as never);
    crowd.update(dt, px, pz, Math.atan2(c.x - px, c.z - pz), 0, 18, 'clear');
    const s = crossings.states()[i], busy = s.cars === 0;
    if (busy && !on) trains++;
    on = busy;
    if (f % 6) continue;
    let still = 0;
    for (const p of peds) {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d > 45) continue;
      near++;
      const old = was.get(p);
      if (old && old.d > 6 && d <= 6) over++;
      if (s.shut && d < 30 && old && Math.hypot(p.x - old.x, p.z - old.z) < 0.02) still++;
      was.set(p, { x: p.x, z: p.z, d });
      if (!busy || f * dt < 20) continue;
      for (const k of c.tracks) {
        if (rail.due(k.line, k.s0, k.s1) > 0) continue;
        for (let q = k.s0; q <= k.s1; q++) if (rail.sample(k.line, q, at) && Math.hypot(at.x - p.x, at.z - p.z) < 1.5 && !struck.has(p)) {
          struck.add(p);
          if (process.argv.includes('--who')) say(p, f * dt, s.warn);
        }
      }
    }
    n++;
    waiting = Math.max(waiting, still);
  }
  met += struck.size;
  waits += waiting;
  console.log(`  ${c.name || `road at ${c.x.toFixed(0)}, ${c.z.toFixed(0)}`}: ${trains} trains in ${minutes} min, ${(near / n).toFixed(1)} people about, ${over} came over, up to ${waiting} waiting, ${struck.size} in front of a train`);
}
if (met) failed++, console.log(`FAIL ${met} people in front of a train`);
if (!waits) failed++, console.log('FAIL nobody was seen waiting');
console.log(failed ? `${failed} failed` : 'All good.');
process.exit(failed ? 1 : 0);
