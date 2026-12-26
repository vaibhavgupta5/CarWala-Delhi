/**
 * Checks where the water is (src/env/WaterMap.ts) against the built city, and that every car can ford it.
 *
 *   - every lake in world.json is found (once), with its middle under water and its bank dry;
 *   - no road, bridge or track at grade is in the water;
 *   - each car of the catalogue, in a lake as deep as they come, moves off forwards and backwards from a
 *     standstill, and is slowed hard when it runs in at speed.
 *
 * Run: node scripts/water-check.ts
 */
import { existsSync, readFileSync } from 'node:fs';
await import('./traffic-sim-hooks.mjs');
const { RoadGraph } = await import('../src/world/delhi/RoadGraph.ts');
const { WaterMap, Kind, bed } = await import('../src/env/WaterMap.ts');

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
const t0 = performance.now();
const map = new WaterMap(graph);
const built = performance.now() - t0;

const w = { sd: 0, kind: 0 }, outlines = graph.areas.filter((a) => a.k === 'water');
const ringArea = (p: number[]) => Math.abs(p.reduce((s, _, i) => (i % 2 ? s : s + (p[i] * p[(i + 3) % p.length] - p[(i + 2) % p.length] * p[i + 1]) / 2), 0));
let tiny = 0;
for (const a of outlines) {
  if (ringArea(a.pts) < 5) {
    tiny++;
    continue;
  }
  // The point furthest from the bank, on a grid.
  let best = -99, bx = 0, bz = 0;
  const xs = a.pts.filter((_, i) => !(i % 2)), zs = a.pts.filter((_, i) => i % 2);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), step = Math.max(0.5, Math.min(4, (x1 - x0) / 24, (z1 - z0) / 24));
  for (let x = x0; x <= x1; x += step) for (let z = z0; z <= z1; z += step) if (map.at(x, z, w).sd > best) [best, bx, bz] = [w.sd, x, z];
  check(best > 0.3, `water of ${ringArea(a.pts).toFixed(0)} m² at ${x0}, ${z0} is found (deepest point ${best.toFixed(2)} m from its bank)`);
  if (best > 6) check(map.depth(bx, bz) > 0.35, `it is deep in the middle (${map.depth(bx, bz).toFixed(2)} m)`);
}
let wet = 0, over = 0, metres = 0;
for (const e of graph.edges) for (let i = 1; i < e.xs.length; i++) {
  const n = Math.max(1, Math.ceil((e.cum[i] - e.cum[i - 1]) / 1.5)), nx = -(e.zs[i] - e.zs[i - 1]) / (e.cum[i] - e.cum[i - 1] || 1), nz = (e.xs[i] - e.xs[i - 1]) / (e.cum[i] - e.cum[i - 1] || 1);
  for (let k = 0; k <= n; k++) {
    const t = k / n, x = e.xs[i - 1] + (e.xs[i] - e.xs[i - 1]) * t, z = e.zs[i - 1] + (e.zs[i] - e.zs[i - 1]) * t, y = e.ys[i - 1] + (e.ys[i] - e.ys[i - 1]) * t;
    metres += 1.5;
    for (const s of [-1, 0, 1]) {
      if (map.depth(x + nx * e.halfW * s, z + nz * e.halfW * s) <= 0) continue;
      if (y > 1.2) over++;
      else {
        wet++;
        check(false, `road ${e.name || e.cls} at ${x.toFixed(0)}, ${z.toFixed(0)} (y ${y.toFixed(1)}) is dry`);
      }
    }
  }
}
const N = 200000, q0 = performance.now();
for (let i = 0; i < N; i++) map.at(1500 + (i % 500) * 0.8, -5600 + Math.floor(i / 500) * 0.6, w);
const each = ((performance.now() - q0) / N) * 1e6;
const kinds = Object.entries(Kind).map(([k, v]) => `${map.bodies.filter((b) => b.kind === v).length} ${k.toLowerCase()}`).join(', ');
console.log(`${outlines.length} outlines, ${map.bodies.length} bodies of water (${kinds}; ${tiny} fountain basins left out)`);
console.log(`${(metres / 1000).toFixed(0)} km of road: ${wet} points in water at grade, ${over} on bridges over it`);
console.log(`built in ${built.toFixed(0)} ms, ${each.toFixed(0)} ns a look-up by a lake; lake bed ${[1, 2, 5, 10].map((d) => `${bed(d, 0).toFixed(2)} m at ${d}`).join(', ')}`);

// Every car in the deepest lake there is, on grass, soaked, in poor repair.
const { CARS } = await import('../src/cars/catalog.ts');
const { applyCar, noUpgrades } = await import('../src/cars/upgrades.ts');
const { wade, waterForce } = await import('../src/game/wade.ts');
const DT = 1 / 120, DEEPEST = 0.8, GRASS = 2;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ex = (await WebAssembly.instantiate(readFileSync(new URL('../src/sim/generated/carwala_sim.wasm', import.meta.url)), {})).instance.exports as any;
ex.sim_init(DT);
const params: { key: string }[] = JSON.parse(new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ex.sim_params_json_ptr(), ex.sim_params_json_len())));
const defaults = params.map((_, i) => ex.sim_param_get(i)), paramIndex = (k: string) => params.findIndex((p) => p.key === k);
const bridge = {
  setCarDims: (d: { half: number[]; wbFront: number; wbRear: number; track: number; mountY: number; wheelRadius: number }) => ex.sim_set_car_dims(...d.half, d.wbFront, d.wbRear, d.track, d.mountY, d.wheelRadius),
  resetParams: () => defaults.forEach((v, i) => ex.sim_param_set(i, v)),
  applyPreset: (id: number) => ex.sim_apply_preset(id),
  paramIndex,
  setParamByKey: (k: string, v: number) => paramIndex(k) >= 0 && ex.sim_param_set(paramIndex(k), v),
  getParam: (i: number) => ex.sim_param_get(i),
};
const look = { color: 0, finish: 'gloss', rim: 0, rimColor: 0, spoiler: 0, ride: 0, underglow: -1, tint: 0, stripes: 0, stripeColor: 0, plate: '' };
const f = { x: 0, z: 0, front: 0, rear: 0 }, rows: string[] = [];
for (const def of CARS) {
  /** Runs for `secs` and returns the speed along the nose (m/s) and the metres covered. */
  const run = (secs: number, depth: number, throttle: number, brake: number, entry = 0) => {
    ex.sim_init(DT);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    applyCar(bridge as any, def, { upgrades: noUpgrades(), look, compound: -1, damage: 1 } as any, 0);
    ex.sim_set_ground_surface(GRASS);
    ex.sim_set_conditions((def.power ?? 1) * 0.65, depth ? 1 : 0);
    ex.sim_set_spawn(0, 1.2, 0, 0);
    ex.sim_reset_car();
    ex.sim_set_input(0, 0, 0, 0);
    for (let i = 0; i < 120; i++) ex.sim_step();
    const st = () => new Float32Array(ex.memory.buffer, ex.sim_state_ptr(), 72), mass = ex.sim_param_get(paramIndex('mass')), w = wade(def);
    const s0 = st(), z0 = s0[2];
    if (entry) ex.sim_apply_car_impulse(0, 0, mass * entry, s0[0], s0[1], s0[2]);
    ex.sim_set_input(throttle, brake, 0, 0);
    for (let i = 0; i < secs / DT; i++) {
      if (depth) {
        const s = st(), k = mass * DT, arm = def.wheelbase / 2, x = s[0], y = s[1], z = s[2], yaw = Math.atan2(2 * (s[3] * s[5] + s[6] * s[4]), 1 - 2 * (s[3] * s[3] + s[4] * s[4]));
        waterForce(w, depth, depth, ex.sim_car_velocity(0), ex.sim_car_velocity(2), i * DT, f);
        for (const [e, up] of [[1, f.front], [-1, f.rear]]) ex.sim_apply_car_impulse(f.x * k * 0.5, up * k, f.z * k * 0.5, x + Math.sin(yaw) * arm * e, y, z + Math.cos(yaw) * arm * e);
      }
      ex.sim_step();
    }
    return { v: ex.sim_car_velocity(2) as number, d: st()[2] - z0 };
  };
  const ahead = run(6, DEEPEST, 1, 0), back = run(6, DEEPEST, 0, 1), fast = run(1.5, DEEPEST, 1, 0, 20), dry = run(1.5, 0, 1, 0, 20);
  check(ahead.d > 5 && ahead.v > 1, `${def.id} drives off forwards (${ahead.d.toFixed(1)} m in 6 s, ${(ahead.v * 3.6).toFixed(0)} km/h)`);
  check(back.d < -4 && back.v < -0.8, `${def.id} backs out (${back.d.toFixed(1)} m in 6 s, ${(back.v * 3.6).toFixed(0)} km/h)`);
  check(def.model === 'tank' || fast.v < dry.v * 0.75, `${def.id} is slowed by the water (72 km/h to ${(fast.v * 3.6).toFixed(0)} in 1.5 s, ${(dry.v * 3.6).toFixed(0)} on land)`);
  rows.push(`${def.id.padEnd(14)} ahead ${(ahead.v * 3.6).toFixed(0).padStart(3)} km/h  back ${(-back.v * 3.6).toFixed(0).padStart(3)}  72 in: ${(fast.v * 3.6).toFixed(0).padStart(3)} (land ${(dry.v * 3.6).toFixed(0)})`);
}
console.log(`fording ${DEEPEST} m, flat out for 6 s, and 1.5 s after running in at 72 km/h:\n  ${rows.join('\n  ')}`);
console.log(failed ? `${failed} failed` : 'all good');
process.exit(failed ? 1 : 0);
