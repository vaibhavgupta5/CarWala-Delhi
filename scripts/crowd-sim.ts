/**
 * Runs the real crowd (src/city/Crowd.ts) on a real map, headless, with a car
 * driving the streets and a chase camera behind it, and measures what the
 * player would see.
 *
 *   node scripts/crowd-sim.ts            every map, seeds 1–3 (one process each, each run twice)
 *   node scripts/crowd-sim.ts central 7  one map, one seed
 *
 * Frame times: the machine is shared, so one slow frame can be someone else's
 * work. Each run is repeated (CROWD_REPEAT, default 2) and a frame counts as
 * slow only if it was slow every time (the runs are identical, so the crowd's
 * own work is the same each time). CROWD_PROFILE=1 lists what the slowest
 * frames spent their time on.
 *
 * Every random number comes from the seed (the crowd's and the car's route;
 * Math.random throws), so a failing run can be repeated exactly.
 *
 * - Pop-in / pop-out: a person in view (in the camera's frustum, no building in
 *   the way) whose drawn opacity jumps by more than 0.25 in one frame, appearing
 *   or vanishing. Should be zero.
 * - Density: people alive over the run (should hold near the target).
 * - Inside buildings: people standing inside a footprint (should be ~0).
 * - Wandering in the road: walkers on the carriageway of a road with
 *   footpaths who aren't crossing it or doing something else on purpose.
 * - Fights: a street fight is forced, then broken up with the horn; a road-rage
 *   fight comes in through startFight() and the drivers go back to their cars.
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// The game's sources import without extensions (Vite resolves them); do the same here.
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx);
    } catch (e) {
      if (!spec.startsWith('.') || /\.[a-z]+$/.test(spec)) throw e;
      try {
        return next(`${spec}.ts`, ctx);
      } catch {
        return next(`${spec}/index.ts`, ctx);
      }
    }
  },
});

// The car models (imported via the crowd's meshes) paint canvas textures when they load: a do-nothing canvas.
const ctx2d: object = new Proxy({}, {
  get: (_, k) =>
    k === 'getImageData' || k === 'createImageData'
      ? (...a: number[]) => ({ data: new Uint8ClampedArray(Math.max(1, (a[2] ?? a[0]) * (a[3] ?? a[1])) * 4), width: a[2] ?? a[0], height: a[3] ?? a[1] })
      : k === 'measureText'
        ? () => ({ width: 10 })
        : () => ({ addColorStop() {} }),
  set: () => true,
});
(globalThis as unknown as { document: object }).document = {
  createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => ctx2d, addEventListener() {} }),
};

// No zone: run every map with seeds 1–3, each in its own process, and sum up.
if (!process.argv[2]) {
  const { execFile } = await import('node:child_process');
  const { availableParallelism } = await import('node:os');
  const repeat = Math.max(1, Number(process.env.CROWD_REPEAT ?? 2));
  const runs = ['central', 'lodhi', 'south', 'starter'].flatMap((z) => [1, 2, 3].flatMap((seed) => Array.from({ length: repeat }, () => ({ z, seed }))));
  // A few at a time (the timings are per process, so not too many at once).
  const width = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
  const outs: { out: string; ok: boolean }[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < runs.length) {
        const i = next++;
        outs[i] = await new Promise((res) =>
          execFile(process.execPath, [new URL(import.meta.url).pathname, runs[i].z, String(runs[i].seed)], { encoding: 'utf8', maxBuffer: 1 << 26, env: { ...process.env, CROWD_FRAMES: '1' } }, (err, stdout) =>
            res({ out: stdout, ok: !err }),
          ),
        );
      }
    }),
  );
  let bad = 0, worstAll = 0, slowAll = 0, sumAll = 0, nAll = 0;
  for (let i = 0; i < runs.length; i += repeat) {
    const { z, seed } = runs[i];
    const group = outs.slice(i, i + repeat);
    if (group.some((g) => !g.ok)) bad++;
    const out = group[0].out;
    const line = (k: string) => out.split('\n').find((l) => l.includes(k))?.trim() ?? '';
    // Per frame, the quickest of the repeats.
    const best = new Map<number, number>();
    group.forEach((g, k) => {
      const f = g.out.split('\n').find((l) => l.startsWith('frames:'))?.slice(7).trim() ?? '';
      const seen = new Map<number, number>();
      for (const it of f.split(' ')) {
        if (!it) continue;
        const [a, b] = it.split(':');
        seen.set(Number(a), Number(b));
      }
      if (k === 0) for (const [a, b] of seen) best.set(a, b);
      else for (const [a, b] of best) best.set(a, Math.min(b, seen.get(a) ?? 0));
    });
    const times = [...best.values()];
    const worst = times.length ? Math.max(...times) : 0;
    const slow = times.filter((x) => x > 2).length;
    const mean = Number(out.match(/crowd\.update: ([0-9.]+) ms/)?.[1] ?? 0);
    worstAll = Math.max(worstAll, worst);
    slowAll += slow;
    sumAll += mean;
    nAll++;
    console.log(`${z.padEnd(8)} seed ${seed}: ${line('people:')} | ${line('pops in view')} | ${line('walking in the road').replace(/.*walking/, 'walking')}`);
    console.log(`                  update ${mean.toFixed(2)} ms mean, worst ${worst.toFixed(1)} ms, ${slow} frames over 2 ms (slow in all ${repeat} repeats); ${line('allocates').replace(/.*allocates/, 'allocates')}`);
    for (const l of out.split('\n')) if (l.startsWith('FAIL')) console.log(`   ${l}`);
  }
  console.log(`\ncrowd.update over all runs: ${(sumAll / nAll).toFixed(2)} ms mean, worst frame ${worstAll.toFixed(1)} ms, ${slowAll} frames over 2 ms in ${nAll} runs (about 15,000 frames each)`);
  console.log(bad ? `${bad} of ${nAll} runs failed` : `all ${nAll} runs passed`);
  process.exit(bad ? 1 : 0);
}

// Seeded random numbers (mulberry32). Inside the crowd Math.random is off limits, so nothing escapes
// the seed; three.js still gets numbers for its object ids, from a second seeded stream.
const seed = Number(process.argv[3] ?? 1);
const mulberry = (s0: number) => {
  let st = s0 | 0;
  return () => {
    st = (st + 0x6d2b79f5) | 0;
    let t = Math.imul(st ^ (st >>> 15), 1 | st);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const rnd = mulberry(seed * 0x9e3779b9);
/** The car has its own, so that a change in the crowd does not send it down other streets. */
const route = mulberry(seed * 0x85ebca6b + 1);
const ids = mulberry(seed + 12345);
let inCrowd = false;
Math.random = () => {
  if (inCrowd) throw new Error('Math.random used in the crowd: use its seeded rnd');
  return ids();
};

const THREE = await import('three/webgpu');
const { RoadGraph } = await import('../src/world/delhi/RoadGraph.ts');
const { Crowd } = await import('../src/city/Crowd.ts');
const { lineBlocked, distanceFade } = await import('../src/city/crowdLogic.ts');

const zone = process.argv[2] ?? 'central';
const graph = new RoadGraph(JSON.parse(readFileSync(new URL(`../public/maps/${zone}/world.json`, import.meta.url), 'utf8')));
let barks = 0, thuds = 0;
const said: Record<string, number> = {};
const crowd = new Crowd(graph, {
  bark: (ev) => {
    barks++;
    said[ev] = (said[ev] ?? 0) + 1;
  },
  hit: () => {},
  thud: () => thuds++,
  carImpulse: () => {},
}, rnd);
// CROWD_PROFILE=1: time the crowd's parts each frame, and list what the slowest frames spent their time on.
const prof: Record<string, number> = {};
const worst: { ms: number; at: number; parts: string }[] = [];
if (process.env.CROWD_PROFILE) {
  const proto = Object.getPrototypeOf(crowd) as Record<string, (...a: unknown[]) => unknown>;
  for (const name of (process.env.CROWD_PROFILE === 'all' ? ['spawn', 'scan', 'updateFights', 'seekFight', 'recruit', 'begin', 'endFight', 'walk', 'freeMove', 'motion', 'render', 'updateBits', 'fly', 'stumble', 'visible', 'poseFor'] : ['spawn', 'scan', 'updateFights', 'seekFight', 'recruit', 'begin', 'endFight', 'render', 'updateBits', 'rejoin', 'planTurn', 'probe', 'dodgeNow', 'thrown', 'shove'])) {
    const f = proto[name];
    if (!f) continue;
    proto[name] = function (this: unknown, ...a: unknown[]) {
      const t0 = performance.now();
      try {
        return f.apply(this, a);
      } finally {
        prof[name] = (prof[name] ?? 0) + performance.now() - t0;
      }
    };
  }
}

// Garbage collections (their times line up with performance.now()), to tell a slow frame of the
// crowd's own work from one where the collector ran; and the bytes each update allocates.
const { PerformanceObserver } = await import('node:perf_hooks');
const v8 = await import('node:v8');
const gcs: { start: number; end: number }[] = [];
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) gcs.push({ start: e.startTime, end: e.startTime + e.duration });
}).observe({ entryTypes: ['gc'] });
const slowFrames: { t0: number; t1: number; at: number; ms: number }[] = [];
const frameTimes: string[] = [];
let allocated = 0, allocN = 0, merged = 0, looks = 0;

// Private state, for measuring.
type P = { x: number; y: number; z: number; alpha: number; slot: number; role: number; crossing: boolean; wait: number; dodge: number; flee: number; home: unknown; chase: number; down: number; stagger: number; lat: number; edge: { halfW: number; swL: number; swR: number; pedestrian: boolean }; act: number; removed: boolean };
const C = crowd as unknown as { peds: P[]; fights: { stage: number; watchers: P[]; kind: string; a: P; b: P | null }[]; director: { wait: number } };

// The car drives the network at 11 m/s, turning at random at junctions.
let edge = graph.edges.filter((e) => e.rank <= 2 && e.len > 80)[7];
let s = 5, dir = 1;
const t = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 2500);
const frustum = new THREE.Frustum();
const m = new THREE.Matrix4();
const sphere = new THREE.Sphere(new THREE.Vector3(), 1.3);
const dt = 1 / 60;
let speed = 11;
const seen = new Map<number, { p: P; a: number; vis: boolean }>();
let upd = 0, updN = 0, updMax = 0, slow = 0;
let pops = 0, popOuts = 0, frames = 0, inside = 0, roadWander = 0, samples = 0, minN = 1e9, maxN = 0, sumN = 0;
const popWhere: string[] = [];

function drive() {
  s += dir * speed * dt;
  if (s < 0 || s > edge.len) {
    const node = dir > 0 ? edge.b : edge.a;
    const opts = graph.adj[node].map((id: number) => graph.edges[id]).filter((e: typeof edge) => e !== edge && e.rank <= 3 && e.len > 20);
    if (opts.length) {
      edge = opts[Math.floor(route() * opts.length)];
      dir = edge.a === node ? 1 : -1;
      s = dir > 0 ? 0 : edge.len;
    } else dir = -dir;
  }
  graph.sample(edge, s, t);
  return { x: t.x - t.dz * edge.halfW * 0.4 * dir, z: t.z + t.dx * edge.halfW * 0.4 * dir, yaw: Math.atan2(t.dx * dir, t.dz * dir), y: t.y };
}

function frame(car: { x: number; z: number; yaw: number; y: number }, horn = false) {
  const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
  camera.position.set(car.x - fx * 6.5, car.y + 2.6, car.z - fz * 6.5);
  camera.lookAt(car.x + fx * 4, car.y + 1, car.z + fz * 4);
  camera.updateMatrixWorld();
  m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  crowd.view.setFromProjectionMatrix(m);
  frustum.setFromProjectionMatrix(m);
  crowd.eye.copy(camera.position);
  crowd.cull = frames > 0;
  crowd.player = { vx: fx * speed, vz: fz * speed, hw: 0.85, hl: 2, mass: 1100 };
  inCrowd = true;
  if (horn) crowd.honk(car.x, car.z);
  const h0 = v8.getHeapStatistics().used_heap_size;
  const t0 = performance.now();
  crowd.update(dt, car.x, car.z, car.yaw, speed, 18, 'clear');
  const t1 = performance.now();
  const ms = t1 - t0;
  const h1 = v8.getHeapStatistics().used_heap_size;
  // (A collection during the update makes the difference negative: skip that frame.)
  if (frames > 600 && h1 >= h0) {
    allocated += h1 - h0;
    allocN++;
  }
  if (frames > 600 && ms > 2) slowFrames.push({ t0, t1, at: frames, ms });
  if (frames > 600 && ms > 0.8) frameTimes.push(`${frames}:${ms.toFixed(2)}`);
  inCrowd = false;
  if (frames > 600) {
    upd += ms;
    updN++;
    updMax = Math.max(updMax, ms);
    if (ms > 2) slow++;
  }
  if (process.env.CROWD_PROFILE && frames > 600) {
    if (worst.length < 8 || ms > worst[worst.length - 1].ms) {
      // Nested parts (visible inside spawn, poseFor inside render) are counted in both.
      const parts = Object.entries(prof).filter(([, v]) => v > 0.05).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ');
      worst.push({ ms, at: frames, parts });
      worst.sort((x, y) => y.ms - x.ms);
      worst.length = Math.min(worst.length, 8);
    }
  }
  for (const k in prof) prof[k] = 0;
  frames++;
  // Drawn opacity of everyone now, and whether the camera can see them (in view, no building in the way).
  // A pop: someone in view who wasn't there last frame (or was much fainter), or who was there and is gone.
  // Walking out from behind a building isn't one.
  const now = new Map<number, { p: P; a: number; vis: boolean }>();
  for (const p of C.peds) {
    const d = Math.hypot(p.x - car.x, p.z - car.z);
    const a = p.alpha * distanceFade(d, 150, 16);
    sphere.center.set(p.x, p.y + 0.9, p.z);
    const vis = frustum.intersectsSphere(sphere) && !lineBlocked(camera.position.x, camera.position.z, p.x, p.z, (x, z) => graph.inBuilding(x, z), 2.5);
    now.set(p.slot, { p, a, vis });
  }
  if (frames > 120) {
    for (const [slot, n] of now) {
      if (!n.vis) continue;
      const before = seen.get(slot);
      const was = before && before.p === n.p ? before.a : 0;
      if (n.a - was > 0.25) {
        pops++;
        if (popWhere.length < 6) popWhere.push(`in  d=${Math.hypot(n.p.x - car.x, n.p.z - car.z).toFixed(0)} m role=${n.p.role} alpha=${n.p.alpha.toFixed(2)}`);
      }
    }
    for (const [slot, b] of seen) {
      const n = now.get(slot);
      if (b.vis && (!n || n.p !== b.p) && b.a > 0.25) {
        popOuts++;
        if (popWhere.length < 6) popWhere.push(`out d=${Math.hypot(b.p.x - car.x, b.p.z - car.z).toFixed(0)} m role=${b.p.role}`);
      }
    }
  }
  seen.clear();
  for (const [k, v] of now) seen.set(k, v);
  if (frames % 30 === 0) {
    const n = C.peds.length;
    if (frames > 600) {
      minN = Math.min(minN, n);
      maxN = Math.max(maxN, n);
      sumN += n;
      samples++;
    }
    // (Two people within 35 cm of each other, near enough to the camera to see it.)
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
      const p = C.peds[i], q = C.peds[j];
      if (p.role || q.role || p.down > 0 || q.down > 0) continue;
      if (Math.hypot(p.x - q.x, p.z - q.z) < 0.35 && Math.hypot(p.x - car.x, p.z - car.z) < 60) merged++;
    }
    looks++;
    for (const p of C.peds) {
      if (graph.inBuilding(p.x, p.z)) inside++;
      const e = p.edge;
      const busy = p.role || p.crossing || p.wait > 0 || p.dodge > 0 || p.flee > 0 || p.home || p.chase > 0 || p.down > 0 || p.stagger > 0;
      if (!busy && !e.pedestrian && (e.swL > 0 || e.swR > 0) && Math.abs(p.lat) < e.halfW - 0.6) roadWander++;
    }
  }
}

let fails = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

// 0. Small pieces: the posts query people step round, and the women's fight lines.
{
  const { Breakables } = await import('../src/world/delhi/Breakables.ts');
  const grid = new Map<number, { x: number; z: number; r: number; broken: boolean }[]>();
  const put = (x: number, z: number, r: number, broken = false) => {
    const k = (Math.floor(x / 24) + 4096) * 8192 + (Math.floor(z / 24) + 4096);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push({ x, z, r, broken });
  };
  put(10, 10, 0.14);
  put(23.9, 5, 0.13); // right at a cell's edge
  put(40, 40, 0.2, true);
  const near = (x: number, z: number, pad: number) => Breakables.prototype.standingNear.call({ grid } as never, x, z, pad);
  check(near(10.4, 10, 0.3) && !near(10.6, 10, 0.3), 'standingNear: a pole 0.4 m off counts, 0.6 m does not (pad 0.3)');
  check(near(24.2, 5, 0.3), 'standingNear: finds a pole across a cell edge');
  check(!near(40, 40, 0.5), 'standingNear: a knocked-down pole does not count');
  const { feminine } = await import('../src/city/Barks.ts');
  const [l1, h1] = feminine('Abe ruk! Tujhe toh main dekhta hoon!', 'अबे रुक! तुझे तो मैं देखता हूँ!', false);
  const [l2] = feminine('Abe aankh dikhata hai?', 'अबे आँख दिखाता है?', true);
  const [l3] = feminine('Abe aankh dikhata hai?', 'अबे आँख दिखाता है?', false);
  check(l1 === 'Abe ruk! Tujhe toh main dekhti hoon!' && h1 === 'अबे रुक! तुझे तो मैं देखती हूँ!', `a woman says "${l1}"`);
  check(l2 === 'Abe aankh dikhati hai?' && l3 === 'Abe aankh dikhata hai?', 'and "dikhati hai" only to another woman');
}

// 1. Three minutes of driving about.
C.director.wait = 1e9;
for (let i = 0; i < 60 * 180; i++) frame(drive());
const people = samples ? sumN / samples : 0;
console.log(`\n${zone} (seed ${seed}): ${frames} frames driving at ${speed} m/s`);
console.log(`  people: ${minN}–${maxN} (mean ${people.toFixed(0)}; target 210)`);
console.log(`  pops in view: ${pops} appearing, ${popOuts} vanishing`);
if (popWhere.length) console.log(`    ${popWhere.join('\n    ')}`);
console.log(`  inside a building: ${inside} of ${(samples * people).toFixed(0)} samples; walking in the road: ${roadWander} (${((100 * roadWander) / Math.max(1, samples * people)).toFixed(2)}%)`);
console.log(`  pairs standing inside each other within 60 m: ${(merged / looks).toFixed(2)} at a time`);
// (Some brush past each other in narrow lanes; before they made room it was 7 to 10.)
check(merged / looks < 3, 'people keep out of each other');
check(pops === 0 && popOuts === 0, 'nobody appears or vanishes in plain view');
check(minN > 150, 'density holds (never under 150 of 210 after the first 10 s)');
check(inside / Math.max(1, samples * people) < 0.002, 'people stay out of buildings');
check(roadWander / Math.max(1, samples * people) < 0.01, 'walkers keep off the carriageway unless crossing');

// 2. A street fight, allowed to start now: cruise slowly until one breaks out in view, then stop to watch.
/** Rolls along at walking pace until a fight starts; returns the frames it took (or -1), and leaves the car stopped. */
function cruiseToFight() {
  speed = 3;
  let car = drive();
  for (let i = 0; i < 60 * 120; i++) {
    frame(car);
    if (C.fights.length) {
      speed = 0;
      return { at: i, car };
    }
    car = drive();
  }
  speed = 0;
  return { at: -1, car };
}
C.director.wait = 0;
const first = cruiseToFight();
const parked = first.car;
let peakWatch = 0, filming = 0;
const stages = new Set<number>();
check(first.at >= 0, `a street fight starts in view (after ${(first.at / 60).toFixed(1)} s)`);
const f = C.fights[0];
for (let i = 0; i < 60 * 30 && C.fights.length; i++) {
  frame(parked);
  if (C.fights[0]) {
    stages.add(C.fights[0].stage);
    peakWatch = Math.max(peakWatch, C.fights[0].watchers.length);
    filming = Math.max(filming, C.fights[0].watchers.filter((w) => w.act === 1).length);
  }
}
console.log(`  stages seen: ${[...stages].join(', ')}; onlookers up to ${peakWatch} (${filming} filming); ${thuds} blows landed; shouts: ${JSON.stringify(said)}`);
check(!C.fights.length, 'it breaks up by itself within 30 s');
check(stages.has(1) && stages.has(2) && stages.has(3), 'face-off, brawl and being pulled apart all happen');
check(peakWatch >= 3, 'a ring of onlookers gathers');
check(thuds > 0, 'shoves and punches land');
check(!!f && f.a.role === 0 && (!f.b || f.b.role === 0), 'everyone goes back to normal afterwards');

// 3. Another, broken up by the horn: everyone scatters.
C.director.wait = 0;
const second = cruiseToFight();
for (let i = 0; i < 60 * 4; i++) frame(second.car);
const g = C.fights[0];
const crowdAround = g ? [g.a, g.b, ...g.watchers].filter(Boolean) as P[] : [];
frame(second.car, true);
const fled = crowdAround.filter((p) => p.flee > 0).length;
check(!!g && !C.fights.length && fled >= Math.min(3, crowdAround.length), `a honk scatters the fight (${fled} of ${crowdAround.length} run)`);

// 4. Road rage through the API: two drivers out of their cars beside the road (once the horn has faded).
for (let i = 0; i < 60 * 3; i++) frame(second.car);
graph.sample(edge, Math.min(edge.len, s + 25 * dir), t);
const spots = [
  { x: t.x + t.dz * 2, z: t.z - t.dx * 2, yaw: 0 },
  { x: t.x + t.dz * 2 + t.dx * 6, z: t.z - t.dx * 2 + t.dz * 6, yaw: Math.PI },
];
const before = C.peds.length;
inCrowd = true;
crowd.startFight(spots, 'roadrage');
inCrowd = false;
const rr = C.fights.find((x) => x.kind === 'roadrage');
check(!!rr && C.peds.length === before + 2, 'startFight() puts two drivers on the road');
let back = -1, brawl = false;
for (let i = 0; i < 60 * 30; i++) {
  frame(second.car);
  if (rr && C.fights.includes(rr) && rr.stage === 2) brawl = true;
  if (rr && back < 0 && rr.a.removed && rr.b?.removed) back = i;
}
check(brawl && back > 0 && back < 60 * 22, `the drivers fight, then get back in their cars inside the traffic's 22 s (${(back / 60).toFixed(1)} s)`);
await new Promise((r) => setTimeout(r, 50));
const withGc = slowFrames.filter((f) => gcs.some((g) => g.end > f.t0 && g.start < f.t1)).length;
if (process.env.CROWD_FRAMES) console.log(`frames: ${frameTimes.join(' ')}`);
if (process.env.CROWD_SLOW) console.log('  slow frames:', slowFrames.map((f) => `${f.at}:${f.ms.toFixed(1)}${gcs.some((g) => g.end > f.t0 && g.start < f.t1) ? 'gc' : ''}`).join(' '));
console.log(`  crowd.update: ${(upd / updN).toFixed(2)} ms a frame on average, worst ${updMax.toFixed(1)} ms, ${slow} frames over 2 ms (of ${updN}; ${withGc} of them during a garbage collection; CPU, this machine); allocates ${(allocated / Math.max(1, allocN) / 1024).toFixed(1)} KB a frame`);
if (process.env.CROWD_PROFILE) {
  console.log('\nslowest frames (ms: parts):');
  for (const w of worst) console.log(`  ${w.ms.toFixed(2)} at frame ${w.at}: ${w.parts}`);
}
console.log(`\n${barks} shouts in all`);
console.log(fails ? `${fails} check(s) failed` : 'all checks passed');
if (fails) process.exit(1);
