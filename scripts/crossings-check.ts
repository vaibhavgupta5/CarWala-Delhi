/**
 * Checks the level crossings on the built city: where they are, that none is under or over a bridge,
 * that every train closes its barriers in good time and that no train ever stands across a road. Then
 * the traffic (src/city/Traffic.ts) drives through every crossing and toll plaza: it must wait at the
 * line, keep off the tracks, go on again, and pass between the booths.
 *
 * Run: node scripts/crossings-check.ts [part of a place's name] [minutes at each, 5] [--seed 7]
 * The seed is printed: with it, a place does the same again, alone or among the others.
 */
import { existsSync, readFileSync } from 'node:fs';
await import('./traffic-sim-hooks.mjs');
const args = process.argv.slice(2), seedAt = args.indexOf('--seed');
const seed = (seedAt >= 0 ? Number(args.splice(seedAt, 2)[1]) : Math.floor(Math.random() * 1e6)) >>> 0;
let st = 0;
const reseed = (n: number) => (st = (Math.imul(n + 1, 0x9e3779b1) ^ 0x5bd1e995) >>> 0);
Math.random = () => {
  st = (st + 0x6d2b79f5) >>> 0;
  let t = Math.imul(st ^ (st >>> 15), st | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
reseed(seed);
console.log(`seed ${seed}`);
// (No browser here: whatever paints a picture paints on nothing.)
const nothing: unknown = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => nothing, set: () => true });
(globalThis as { document?: unknown }).document = { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => nothing, addEventListener() {} }) };
const { RoadGraph } = await import('../src/world/delhi/RoadGraph.ts');
const { Rail, NOTICE } = await import('../src/world/delhi/Rail.ts');
const { findCrossings } = await import('../src/world/delhi/Crossings.ts');

const file = new URL('../public/maps/delhi/world.json', import.meta.url);
if (!existsSync(file)) {
  console.log('public/maps/delhi is not built: run scripts/map/merge.ts first.');
  process.exit(1);
}
let failed = 0;
const check = (ok: boolean, what: string) => {
  if (ok) return;
  failed++;
  console.log(`FAIL ${what}`);
};
const graph = new RoadGraph(JSON.parse(readFileSync(file, 'utf8')));
const sim = new Proxy({}, { get: () => () => 0 });
const rail = new Rail(graph, sim as never);
const before = rail.trains.length, list = findCrossings(graph, rail.lines);
const at = new Map<(typeof rail.lines)[number], number[]>();
for (const c of list) for (const t of c.tracks) at.set(t.line, [...(at.get(t.line) ?? []), t.s0, t.s1]);
for (const [l, s] of at) rail.keepClear(l, s);
rail.guard(list);
console.log(`${list.length} level crossings; ${rail.trains.length} trains (${before} before the lines were kept clear)`);
for (const c of list) {
  const trains = rail.trains.filter((t) => c.tracks.some((k) => k.line === t.line)).length;
  console.log(`  ${c.name || '(no name)'} at ${c.x.toFixed(0)}, ${c.z.toFixed(0)}: ${c.strands.length} road${c.strands.length > 1 ? 's' : ''} ${c.strands.map((s) => `${(s.hw * 2).toFixed(1)} m${s.oneway ? ' one-way' : ''} over ${(s.u1 - s.u0).toFixed(0)} m`).join(', ')}; ${c.tracks.length} tracks, ${trains} trains`);
  check(c.strands.length > 0, 'a crossing has a road');
  for (const s of c.strands) check(s.u1 - s.u0 < 80 && s.u1 > s.u0, `tracks across ${c.name} span ${(s.u1 - s.u0).toFixed(0)} m`);
  for (const t of c.tracks) check(!t.line.metro && !t.line.underground, `${c.name}: a mainline track`);
}
check(list.length > 0, 'there are crossings');
// Two hours of trains: the warning before each, and how long the road stays shut.
const now = list.map(() => ({ shut: -1, clear: 0, down: 0, due: Infinity, on: 0, long: 0, n: 0, warned: 0, least: Infinity }));
const DT = 0.25;
for (let t = 0; t < 7200; t += DT) {
  rail.run(DT);
  list.forEach((c, i) => {
    let due = Infinity;
    for (const k of c.tracks) due = Math.min(due, rail.due(k.line, k.s0, k.s1));
    const s = now[i];
    if (due === 0) {
      if (!s.on) {
        s.n++;
        // (Not the ones already on their way when this began.)
        if (t > 30) s.least = Math.min(s.least, s.warned);
      }
      s.on += DT;
      s.long = Math.max(s.long, s.on);
    } else s.on = 0;
    s.warned = due < NOTICE ? s.warned + DT : 0;
    // How long the barriers stay down (they open again as Crossings.ts does it).
    if (due < NOTICE) {
      s.shut = Math.max(0, s.shut);
      s.clear = 0;
    } else if (s.shut >= 0) s.clear += DT;
    if (s.shut >= 0) s.down = Math.max(s.down, (s.shut += DT));
    if (s.shut >= 0 && s.clear > 1.6 && due > NOTICE + 6) s.shut = -1;
  });
}
list.forEach((c, i) => {
  const s = now[i];
  console.log(`  ${c.name || '(no name)'}: ${s.n} trains in two hours, longest ${s.long.toFixed(0)} s on the road, barriers down for ${s.down.toFixed(0)} s at most, least warning ${s.n ? s.least.toFixed(0) : '-'} s`);
  if (s.n) check(s.least >= 15, `${c.name}: the barriers have time to close (${s.least} s)`);
  check(s.down <= 65, `${c.name}: the road is not shut for long (${s.down.toFixed(0)} s)`);
  check(s.long < 90, `${c.name}: no train stands on the road (${s.long} s)`);
});

// --- Races: nobody can stop a race for a train, so none with rivals goes over the tracks ------------
const { buildEvents } = await import('../src/game/events.ts');
const { RacePath } = await import('../src/game/RaceBots.ts');
for (const e of buildEvents(graph, undefined, 'delhi')) {
  if (e.kind !== 'sprint' && e.kind !== 'circuit') continue;
  const q = new RacePath(graph, e as never, 46);
  for (const c of list) {
    let d = Infinity;
    for (let i = 0; i < q.n; i++) d = Math.min(d, Math.hypot(q.x[i] - c.x, q.z[i] - c.z));
    check(d > 15, `${e.id} keeps off the tracks at ${c.name || 'the crossing'} (${d.toFixed(0)} m)`);
  }
}

// --- Traffic, with the player parked 45 m off -----------------------------------------------------
const THREE = await import('three/webgpu');
const { Traffic } = await import('../src/city/Traffic.ts');
const { RoadGates } = await import('../src/world/delhi/Toll.ts');
const kit = { mat: null, glow: null, m: new THREE.Matrix4(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), arm: () => new THREE.BufferGeometry() };
const city = new RoadGraph(JSON.parse(readFileSync(file, 'utf8'))), line = new Rail(city, sim as never);
const gates = new RoadGates(city, line, sim as never, kit as never);
const quiet = { honk() {}, bark() {}, nearMiss() {}, thelaChase() {}, carImpulse() {}, crash() {} };
const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 2200);
const only = args[0], minutes = Number(args[1] ?? 5), dt = 1 / 30;
const places = [
  ...gates.crossings.list.map((c, i) => ({ kind: 'crossing', i, x: c.x, z: c.z, name: c.name || `road at ${c.x.toFixed(0)}, ${c.z.toFixed(0)}` })),
  ...gates.tolls.list.map((c, i) => ({ kind: 'toll', i, x: c.x, z: c.z, name: `${c.name} toll` })),
];
console.log(`${gates.tolls.list.length} toll plazas: ${gates.tolls.list.map((t) => `${t.name} at ${t.x.toFixed(0)}, ${t.z.toFixed(0)} (${t.lanes} lanes)`).join('; ')}`);
check(gates.tolls.list.length === 2, 'both toll plazas found their road');
const trains0 = line.trains.map((k) => ({ ...k }));
for (const [n, p] of places.entries()) {
  if (only && !p.name.toLowerCase().includes(only.toLowerCase())) continue;
  // Every place starts with the same trains and its own run of chances.
  reseed(seed * 100 + n);
  line.trains.forEach((k, i) => Object.assign(k, { s: trains0[i].s, dir: trains0[i].dir, v: trains0[i].v, dwell: trains0[i].dwell, clear: trains0[i].clear }));
  line.guard(gates.crossings.list);
  const t = new Traffic(city, sim as never, quiet as never);
  gates.play({ traffic: t, hooks: { frame: [] }, hud: {}, city: {}, car: { position: p } } as never, () => false, () => {});
  const px = p.x + 45, pz = p.z + 45, car = { x: px, y: 0, z: pz, yaw: 0, vx: 0, vz: 0, hw: 0.9, hl: 2, mass: 1100 };
  const g = { traffic: t, car, busy: false, bike: false, live: true, bell() {}, smash() {}, toast() {}, pay() {} };
  const c = p.kind === 'crossing' ? gates.crossings.list[p.i] : null, w = c ? null : gates.tolls.states()[p.i].ways;
  const near = (a: { x: number; z: number }) => (a.x - p.x) ** 2 + (a.z - p.z) ** 2 < 60 * 60;
  let passed = 0, longest = 0, waiting = 0, inBooth = 0, fast = 0, shutFor = 0, longShut = 0, struck = 0, boom = 0;
  const came = new Map<number, { from: number; at: number; warn: number }>();
  const still = new Map<number, number>(), was = new Map<number, number>(), bad = new Set<number>();
  for (let f = 0; f < (minutes * 60) / dt; f++) {
    line.run(dt);
    t.setView(cam);
    t.update(dt, px, pz, 0, 0, 10, 'clear');
    gates.crossings.update(dt, px, pz, g as never);
    gates.tolls.update(dt, px, pz, g as never);
    const shut = c ? gates.crossings.states()[p.i].shut : false;
    shutFor = shut ? shutFor + dt : 0;
    longShut = Math.max(longShut, shutFor);
    for (const a of t.agents) {
      if (!near(a)) continue;
      still.set(a.id, a.speed < 0.3 ? (still.get(a.id) ?? 0) + dt : 0);
      if (a.idle > 1e6) continue;
      // (A cow or a dog lies where it likes.)
      if (a.kind !== 'cow' && a.kind !== 'dog') longest = Math.max(longest, still.get(a.id)!);
      if (c) {
        // (When it got onto the tracks, from which road, and how the barriers stood.)
        if (a.overTracks > 0 !== came.has(a.id)) {
          if (a.overTracks > 0) came.set(a.id, { from: a.edge.id, at: f * dt, warn: gates.crossings.states()[p.i].warn });
          else came.delete(a.id);
        }
        if (shut && a.speed < 0.3) waiting = Math.max(waiting, 1);
        // On the rails with a train on that track? (Not in the first seconds: a train may be there as the traffic appears.)
        for (const k of c.tracks) {
          if (line.due(k.line, k.s0, k.s1) > 0) continue;
          const at = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
          for (let s = k.s0; s <= k.s1; s += 1) if (line.sample(k.line, s, at) && f * dt > 20 && Math.hypot(at.x - a.x, at.z - a.z) < 1.6 && !bad.has(a.id)) {
            bad.add(a.id);
            struck++;
            const on = came.get(a.id), o = t.agents.find((q) => q.id === a.lead), say = (q: typeof a) => `${q.kind} ${q.id} on road ${q.edge.id} (${(q.dir > 0 ? q.s : q.edge.len - q.s).toFixed(0)} of ${q.edge.len.toFixed(0)} m${q.edge.oneway && q.dir < 0 ? ', wrong way' : ''}) at ${q.x.toFixed(0)}, ${q.z.toFixed(0)}, ${q.speed.toFixed(1)} m/s`;
            console.log(`    ${(f * dt).toFixed(0)} s: ${say(a)}; ${on ? `on the tracks for ${(f * dt - on.at).toFixed(0)} s, from road ${on.from}, warning then ${on.warn.toFixed(0)} s` : 'never passed a gate'}; still for ${still.get(a.id)!.toFixed(0)} s behind ${o ? say(o) : 'nobody'}; warning now ${gates.crossings.states()[p.i].warn.toFixed(0)} s; ${a.knock > 0 ? 'knocked ' : ''}${a.crashed ? 'crashed ' : ''}${a.rage > 0 ? 'in a row ' : ''}${a.rev ? `backing up ${a.rev} ` : ''}ends ${a.endKind}, turning ${a.ut.toFixed(1)}; trains in ${c.tracks.map((q) => line.due(q.line, q.s0, q.s1).toFixed(0)).join(', ')} s`);
          }
        }
      } else {
        for (const q of w!) {
          const dx = a.x - q.x, dz = a.z - q.z, z = dx * q.fx + dz * q.fz, x = dx * q.fz - dz * q.fx;
          if (Math.abs(x) > q.hw) continue;
          const old = was.get(a.id);
          if (old !== undefined && old < 0 && z >= 0) {
            passed++;
            if (a.speed > 8) fast++;
          }
          was.set(a.id, z);
          if (z > -10 && z < 8 && !bad.has(a.id)) {
            // Its sides against the islands (the lane it is in).
            const l = q.lanes.reduce((m, o) => (Math.abs(o.x - x) < Math.abs(m.x - x) ? o : m)), half = (q.hw * 2 - (q.lanes.length - 1) * 1.7) / q.lanes.length / 2;
            if (Math.abs(x - l.x) + a.half[0] > half + 0.05) { bad.add(a.id); inBooth++; }
            // Through a closed boom?
            const now = gates.tolls.states()[p.i].ways.find((o) => o.x === q.x)!.lanes.find((o) => o.x === l.x)!;
            if (Math.abs(z - 2.6) < a.half[2] && now.up < 0.7) { bad.add(a.id); boom++; }
          }
        }
      }
    }
    if (c) for (const a of t.agents) {
      const d = Math.hypot(a.x - p.x, a.z - p.z), old = was.get(a.id);
      if (d < 9 && old !== undefined && old >= 9) passed++;
      was.set(a.id, d);
    }
  }
  console.log(`  ${p.name}: ${passed} vehicles through in ${minutes} min, longest standing ${longest.toFixed(0)} s${c ? `, longest shut ${longShut.toFixed(0)} s, queue seen: ${waiting ? 'yes' : 'no'}, on the rails under a train: ${struck}` : `, against an island: ${inBooth}, through a closed boom: ${boom}, faster than 8 m/s: ${fast}`}`);
  if (c) check(struck === 0, `${p.name}: nobody is on the rails when a train is`);
  else {
    check(passed > 0, `${p.name}: traffic goes through`);
    check(inBooth === 0 && boom === 0, `${p.name}: traffic keeps to the lanes`);
  }
}
console.log(failed ? `${failed} failed` : 'All good.');
process.exit(failed ? 1 : 0);
