/**
 * The player's car against traffic, with the real physics (the built WASM) and the real traffic
 * (src/city/Traffic.ts), put together the way src/game/Game.ts does it: 120 physics steps a second,
 * pictures at 60 (or --fps), kinematic boxes for the vehicles, momentum settled after each picture.
 *
 * Checks, by kind of vehicle: rear-ended at rest and on the move, T-boned, then pushed along with the
 * throttle held. A light vehicle flies further than a heavy one, a bus hardly moves, the car loses
 * the speed its share of the momentum says, never leaves the ground, never ends up inside the other
 * one, and pushing goes smoothly.
 *
 * Run: node --import ./scripts/traffic-sim-hooks.mjs scripts/traffic-ram.ts [--fps 60] [--old Traffic.ts]
 * (--old: an older Traffic.ts, driven the way the game used to: boxes placed once per picture, the
 * nearest vehicle blamed for any bump over 2 m/s.)
 */
import { readFileSync } from 'node:fs';
import { RoadGraph, type RawEdge, type WorldJson } from '../src/world/delhi/RoadGraph.ts';
import { SimBridge, S } from '../src/sim/SimBridge.ts';
import { HitMeter, satBoxes } from '../src/city/contacts.ts';

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const FPS = Number(arg('--fps') ?? 60);
const old = arg('--old');
const { Traffic } = (await import(old ? new URL(old, `file://${process.cwd()}/`).href : '../src/city/Traffic.ts')) as typeof import('../src/city/Traffic.ts');
let st = 5;
Math.random = () => {
  st = (st + 0x6d2b79f5) >>> 0;
  let q = Math.imul(st ^ (st >>> 15), 1 | st);
  q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q;
  return ((q ^ (q >>> 14)) >>> 0) / 4294967296;
};

const L = 1200;
const nodes: [number, number, number][] = [[0, 0, -100], [0, L, 0]];
nodes[0] = [0, -100, 0];
const edges: RawEdge[] = [{ a: 0, b: 1, pts: [0, -100, 0, L], y: [0, 0], w: 7, l: 2, o: 1, r: 2, c: 'road', n: '', sl: 2, sr: 2, p: 0 }];
const empty = Buffer.alloc(0).toString('base64');
const g = new RoadGraph({ version: 1, bounds: [-50, -150, 50, L + 50], nodes, edges, areas: [], places: [], buildings: { count: 0, counts: empty, heights: empty, coords: empty } } as unknown as WorldJson);

const wasm = await WebAssembly.compile(readFileSync(new URL('../src/sim/generated/carwala_sim.wasm', import.meta.url)));
const CAR = 1150;
type A = InstanceType<typeof Traffic>['agents'][number];
type Result = { vIn: number; dvCar: number; impact: number; vNpc: number; slid: number; yMax: number; inside: number; jerk: number; spin: number; end: number; vCarEnd: number; tipped: boolean };

/** One go: the car at `v` m/s into a `kind` doing `vn` m/s; `side`: T-bone; `off`: sideways offset; `hold`: throttle kept down. */
async function run(kind: string, v: number, vn: number, opt: { side?: boolean; off?: number; hold?: boolean; secs?: number } = {}): Promise<Result> {
  const ex = (await WebAssembly.instantiate(wasm, {})).exports as unknown as { sim_init(dt: number): void };
  ex.sim_init(1 / 120);
  const sim = new (SimBridge as unknown as new (e: unknown, dt: number) => SimBridge)(ex, 1 / 120);
  sim.setParam(sim.paramIndex('mass'), CAR);
  const c = sim.curr;
  const kicks: number[] = [];
  const t = new Traffic(g, sim, {
    honk: () => {}, bark: () => {}, nearMiss: () => {}, thelaChase: () => {}, crash: () => {},
    carImpulse: (ix, iz, x, z, dv) => { sim.applyCarImpulse(ix, 0, iz, x, c[S.pos + 1], z); kicks.push(dv); },
  });
  t.density = 0;
  const yaw = () => Math.atan2(2 * (c[S.quat + 3] * c[S.quat + 1] + c[S.quat] * c[S.quat + 2]), 1 - 2 * (c[S.quat + 1] ** 2 + c[S.quat + 2] ** 2));
  for (let i = 0; i < 120; i++) sim.step();
  sim.setInput(1, 0, 0, false);
  for (let i = 0; i < 3000 && c[S.speed] < v; i++) sim.step();
  sim.setInput(opt.hold ? 1 : 0, 0, 0, false);
  const T = t as unknown as { make(g: RoadGraph, x: number, z: number, e: unknown, s: number, kind: string): void; target(): number };
  T.target = () => 0;
  T.make(g, 0, 0, g.edges[0], 100 + c[S.pos + 2] + 2.1 + 12, kind);
  const a = t.agents[0] as A & Record<string, number>;
  a.vmax = vn;
  a.speed = vn;
  a.mean = false;
  // On the car's line (sideways for a T-bone: standing across the road).
  const x0 = c[S.pos] + (opt.off ?? 0);
  a.lat = a.latHome = a.latTarget = x0 * a.dir;
  if (!vn) {
    a.stun = 99;
    a.cyaw = opt.side ? Math.PI / 2 : 0;
  }
  const hits = new HitMeter();
  const r: Result = { vIn: 0, dvCar: 0, impact: 0, vNpc: 0, slid: 0, yMax: -9, inside: 0, jerk: 0, spin: 0, end: 0, vCarEnd: 0, tipped: false };
  let touched = -1, ax = 0, az = 0, y0 = c[S.pos + 1];
  const vz: number[] = [];
  let acc = 0;
  const vv = { x: 0, y: 0, z: 0 };
  const frames = Math.round((opt.secs ?? 6) * FPS);
  let vBefore = v;
  for (let f = 0; f < frames; f++) {
    let impact = 0;
    acc += 1 / FPS;
    while (acc > 1 / 240) {
      acc -= 1 / 120;
      if (!old) t.stepBoxes();
      hits.before(sim);
      sim.step();
      impact = Math.max(impact, c[S.impact]);
      hits.after(sim, c[S.impact]);
    }
    const body = { x: c[S.pos], z: c[S.pos + 2], yaw: yaw(), vx: 0, vz: 0, hw: 0.88, hl: 2.05, mass: CAR };
    if (!old) {
      if (impact > 0.1) {
        const left = hits.settle(sim, [t], body, c[S.pos + 1], CAR);
        if (left !== null) impact *= left;
      }
    } else if (impact > 2) t.playerImpact(body.x, body.z, impact);
    hits.clear();
    const v1 = sim.carVelocity(vv);
    const speed = c[S.speed];
    t.player = { vx: v1.x, vz: v1.z, hw: 0.88, hl: 2.05, mass: CAR, push: c[S.throttle] * (c[S.gear] < 0 ? -1 : 1) * CAR * 3.8 * Math.max(0, 1 - Math.abs(speed) / 28) };
    t.update(1 / FPS, body.x, body.z, body.yaw, speed, 12, 'clear');
    const kv = a.knock > 0 ? Math.hypot(a.kvx, a.kvz) : a.speed;
    const v2 = sim.carVelocity(vv);
    if (touched < 0) {
      if (impact > 0.3 || kicks.length) {
        touched = f;
        ax = a.x;
        az = a.z;
        r.vIn = vBefore;
        y0 = c[S.pos + 1];
      } else vBefore = v2.z;
    }
    if (touched >= 0) {
      r.impact = Math.max(r.impact, impact, ...kicks);
      if (f < touched + FPS * 0.35) {
        r.dvCar = Math.max(r.dvCar, vBefore - v2.z);
        r.vNpc = Math.max(r.vNpc, kv);
        r.spin = Math.max(r.spin, Math.abs(a.kspin));
      }
      r.yMax = Math.max(r.yMax, c[S.pos + 1] - y0);
      const o = satBoxes(body.x, body.z, body.yaw, 0.88, 2.05, a.x, a.z, a.yaw, a.half[0], a.half[2]);
      if (o && a.tipTo === 0) r.inside = Math.max(r.inside, o.depth);
      if (a.tipTo !== 0) r.tipped = true;
      if (f > touched + FPS) vz.push(v2.z);
      r.slid = Math.hypot(a.x - ax, a.z - az);
    }
    r.end = a.knock > 0 ? Math.hypot(a.kvx, a.kvz) : a.speed;
    r.vCarEnd = v2.z;
    if (process.env.DBG === kind && touched >= 0 && (f - touched) % 6 === 0) console.log(`   ${((f - touched) / FPS).toFixed(2)}s car ${v2.z.toFixed(2)} npc ${kv.toFixed(2)} gap ${(a.z - body.z - a.half[2] - 2.05).toFixed(2)} knock ${a.knock.toFixed(2)} lean ${a.lean} impact ${impact.toFixed(2)}`);
  }
  // Judder while pushing: how much the car's speed jumps between pictures beyond a steady pull.
  for (let i = 2; i < vz.length; i++) r.jerk = Math.max(r.jerk, Math.abs(vz[i] - 2 * vz[i - 1] + vz[i - 2]));
  return r;
}

const kinds = ['bike', 'auto', 'hatch', 'car', 'suv', 'tempo', 'bus'];
const n = (v: number, w = 6) => v.toFixed(1).padStart(w);
const bad: string[] = [];
const table = async (title: string, v: number, vn: number, opt: Parameters<typeof run>[3] = {}) => {
  console.log(`${title}\n  kind    car in  car Δv  impact  npc m/s  slid m  spin  hop cm  inside cm`);
  const out: Record<string, Result> = {};
  for (const k of kinds) {
    const r = (out[k] = await run(k, v, vn, opt));
    console.log(`  ${k.padEnd(6)}${n(r.vIn)}${n(r.dvCar, 8)}${n(r.impact, 8)}${n(r.vNpc, 9)}${n(r.slid, 8)}${n(r.spin)}${n(r.yMax * 100, 8)}${n(r.inside * 100, 9)}${r.tipped ? '  (over)' : ''}`);
    if (r.yMax > 0.35) bad.push(`${title}: car hops ${r.yMax.toFixed(2)} m off a ${k}`);
    if (r.inside > 0.6) bad.push(`${title}: ${r.inside.toFixed(2)} m inside a ${k}`);
  }
  if (!(out.auto.vNpc > out.car.vNpc && out.car.vNpc - vn > (out.bus.vNpc - vn) * 3)) bad.push(`${title}: shove doesn't fall with weight`);
  if (!(out.auto.dvCar < out.suv.dvCar && out.suv.dvCar < out.bus.dvCar)) bad.push(`${title}: the car's own loss doesn't grow with the other's weight`);
  return out;
};
await table('Rear-ended at rest, 15 m/s', 15, 0);
const mv = await table('Rear-ended doing 9 m/s, by a car doing 15', 15, 9);
if (mv.car.dvCar > 5.5) bad.push(`moving car: ${mv.car.dvCar.toFixed(1)} m/s lost on a 6 m/s closing speed`);
await table('Offset rear-end at rest, 15 m/s', 15, 0, { off: 0.9 });
await table('T-boned at rest, 15 m/s', 15, 0, { side: true });
console.log('Pushed along, throttle held (from a 4 m/s touch, 6 s)\n  kind   moved m  npc m/s  car m/s  judder');
for (const k of ['auto', 'hatch', 'car', 'suv', 'tempo', 'bus']) {
  const r = await run(k, 4, 0, { hold: true, secs: 8 });
  console.log(`  ${k.padEnd(6)}${n(r.slid, 7)}${n(r.end, 9)}${n(r.vCarEnd, 9)}${r.jerk.toFixed(2).padStart(8)}`);
  if (k !== 'auto' && r.jerk > 0.6) bad.push(`pushing a ${k}: judder ${r.jerk.toFixed(2)} m/s between pictures`);
  if (k === 'hatch' && r.slid < 6) bad.push(`pushing a hatch: stuck (${r.slid.toFixed(1)} m in 7 s)`);
  if (k === 'bus' && r.slid > 6) bad.push(`pushing a bus: ${r.slid.toFixed(1)} m`);
}
console.log(bad.length ? `FAILED\n  ${bad.join('\n  ')}` : 'all checks passed');
process.exit(bad.length ? 1 : 0);
