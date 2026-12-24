/**
 * Races against rivals without a browser: the real rivals (src/game/RaceBots.ts), traffic
 * (src/city/Traffic.ts), events and roads of a built map, and the player's car in the real physics
 * (the built WASM, on flat ground), put together the way src/game/Game.ts does it.
 *
 * The player: `race` follows the line, brakes for what's ahead and edges through after a wait, `ram` follows it flat out into
 * anything, `crawl` does 9 km/h down the middle, `park` stops on the line after 60 m, `idle` never leaves the grid.
 *
 * Checks: nobody passes through anybody (player, rivals, traffic), rivals stay out of buildings and
 * on the road, none stands still for long or jumps in view, and they all finish.
 *
 * With gang cars in the field (`--gang`: only races that have them, on Hard unless told otherwise):
 * they barge others and the player, their damage to the player's car stays under the cap, none is stuck
 * over 12 s and they finish.
 *
 * Run: node --import ./scripts/traffic-sim-hooks.mjs scripts/race-bots.ts [--zone starter (an area of the city)] [--level medium]
 *   [--events 4] [--gang] [--player race,ram,crawl,park,idle] [--seed 5]
 * Many at once, with a table of the worst and typical figures: ... scripts/race-bots.ts --seeds 12 [--jobs 8]
 *   [--zone starter,central,lodhi,south] (other options are passed on)
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import * as THREE from 'three/webgpu';
import { RoadGraph } from '../src/world/delhi/RoadGraph.ts';
import { SimBridge, S } from '../src/sim/SimBridge.ts';
import { Traffic } from '../src/city/Traffic.ts';
import { HitMeter, satBoxes, type HitTaker } from '../src/city/contacts.ts';
import { RaceBots, RacePath, rivalCount, GANG_DAMAGE_CAP, gridSlots, startHeading, type BotLevel } from '../src/game/RaceBots.ts';
import { buildEvents, eventZone, gangCars } from '../src/game/events.ts';
import { CARS } from '../src/cars/catalog.ts';

const arg = (n: string, d: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
if (process.argv.includes('--seeds')) await many();
const zone = arg('--zone', 'starter'), gangOnly = process.argv.includes('--gang'), level = arg('--level', gangOnly ? 'hard' : 'medium') as BotLevel;
const modes = arg('--player', 'race').split(',');
const FPS = Number(arg('--fps', '60'));
let st = Number(arg('--seed', '5')) >>> 0;
const seed0 = st;
Math.random = () => {
  st = (st + 0x6d2b79f5) >>> 0;
  let q = Math.imul(st ^ (st >>> 15), 1 | st);
  q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q;
  return ((q ^ (q >>> 14)) >>> 0) / 4294967296;
};
const world = JSON.parse(readFileSync(new URL('../public/maps/delhi/world.json', import.meta.url), 'utf8'));
// The physics ground is a flat plane: lay the roads flat too.
for (const n of world.nodes) n[2] = 0;
for (const e of world.edges) e.y = e.y.map(() => 0);
const graph = new RoadGraph(world);
const EVENTS = buildEvents(graph, undefined, 'delhi').filter((x) => eventZone(x.id) === zone && (x.kind === 'sprint' || x.kind === 'circuit') && (!gangOnly || gangCars(x, level) > 0));
const info = console.info;
let resets = 0, chatty = process.argv.includes('--log');
console.info = (m: string) => {
  if (/unstuck|reset at/.test(m)) {
    resets++;
    if (chatty) info(m);
  } else if (chatty) info(m);
};
const wasm = await WebAssembly.compile(readFileSync(new URL('../src/sim/generated/carwala_sim.wasm', import.meta.url)));
const CAR = CARS.find((c) => c.id === 'baleno') ?? CARS.find((c) => c.style === 'hatch') ?? CARS[0];
const MASS = (CAR.params.mass as number) ?? 1150, HW = CAR.width / 2, HL = CAR.length / 2;
const bad: string[] = [];
const json = process.argv.includes('--json');
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

type M = { n: number; deep: number; max: number };
async function race(id: number, mode: string) {
  const e = EVENTS[id];
  if (!e) return false;
  st = seed0;
  resets = 0;
  const ex = (await WebAssembly.instantiate(wasm, {})).exports as unknown as { sim_init(dt: number): void };
  ex.sim_init(1 / 120);
  const sim = new (SimBridge as unknown as new (e: unknown, dt: number) => SimBridge)(ex, 1 / 120);
  sim.setParam(sim.paramIndex('mass'), MASS);
  // Ground under the whole race (the sim's own slab stops 4 km from the city's origin).
  sim.addBox([3500, 0.5, 3500], [e.start.x, -0.5, e.start.z]);
  const c = sim.curr;
  const yaw = () => Math.atan2(2 * (c[S.quat + 3] * c[S.quat + 1] + c[S.quat] * c[S.quat + 2]), 1 - 2 * (c[S.quat + 1] ** 2 + c[S.quat + 2] ** 2));
  let crashes = 0;
  const traffic = new Traffic(graph, sim, {
    honk: () => {}, bark: () => {}, nearMiss: () => {}, thelaChase: () => {}, crash: () => crashes++,
    carImpulse: (ix, iz, x, z) => sim.applyCarImpulse(ix, 0, iz, x, c[S.pos + 1], z),
  });
  traffic.density = Number(arg('--density', '0.6'));
  const camera = new THREE.PerspectiveCamera(60, 1.7, 0.1, 1000);
  const car = { position: new THREE.Vector3() };
  const hitTakers: HitTaker[] = [];
  const own = { damage: 0 };
  // Damage by gang cars, added up here from the car's own figure (all: whatever hit it).
  let dmgGang = 0, dmgAll = 0, dmgRaw = 0, dmgWas = 0, gangStill = 0, creep = 0;
  const game = {
    save: { data: { current: CAR.id, owned: { [CAR.id]: own } } }, sim, scene: new THREE.Scene(), traffic, camera, car, carYaw: 0, graph, hitTakers,
    env: { lampsOn: false }, postNear: () => false,
  };
  const path = new RacePath(graph, e, 46);
  const n = rivalCount(e, level) + 1, slots = gridSlots(path, n), mine = Math.min(2, n - 1);
  const pose = path.at(slots[mine].s, { x: 0, y: 0, z: 0, tx: 0, tz: 1, lo: 0, hi: 0, i: 0 });
  sim.setSpawn(pose.x + pose.tz * slots[mine].lat, 0.6, pose.z - pose.tx * slots[mine].lat, startHeading(graph, e));
  sim.resetCar();
  const bots = new RaceBots(game as never, e, level, slots, path, mine);
  bots.playerS = slots[mine].s;
  const hits = new HitMeter();
  const vv = { x: 0, y: 0, z: 0 };
  const mk = (): M => ({ n: 0, deep: 0, max: 0 });
  const pb = mk(), bb = mk(), bt = mk(), off = mk();
  const add = (m: M, d: number) => { if (d > 0.05) { m.n++; m.max = Math.max(m.max, d); if (d > 0.35) m.deep++; } };
  let walls = 0, still = 0, tele = 0, slides = 0, hitsYou = 0, hard = 0, rearEarly = 0, ghost = 0, acc = 0, yMax = 0, held = 0, slowBots = 0;
  const eye = new THREE.Frustum(), eyeM = new THREE.Matrix4(), ball = new THREE.Sphere(new THREE.Vector3(), 3);
  const inView = (x: number, y: number, z: number) => {
    const d = Math.hypot(x - camera.position.x, z - camera.position.z);
    eye.setFromProjectionMatrix(eyeM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    ball.center.set(x, y + 1, z);
    return d < 20 || (d < 190 && eye.intersectsSphere(ball));
  };
  const last = new Map<unknown, { x: number; z: number; still: number; slow: number; st: string }>();
  const tp = { x: 0, y: 0, z: 0, tx: 0, tz: 1, lo: 0, hi: 0, i: 0 };
  const dt = 1 / FPS;
  let wedged = 0, backT = 0, patience = 0, nudge = false, t = -1, youFin = 0, cpu = 0, frames = 0;
  const limit = mode === 'race' || mode === 'ram' ? 600 : 150;
  for (; t < limit; t += dt) {
    const go = t >= 0;
    // The player at the wheel.
    const v = c[S.speed], p = car.position;
    const ahead = path.at(Math.min(path.len - 1, bots.playerS + 8 + v * 0.55), tp);
    const err = wrap(Math.atan2(ahead.x - p.x, ahead.z - p.z) - yaw());
    let thr = 0, brk = 0, want = 0;
    if (go) {
      want = 60;
      const i0 = Math.floor(bots.playerS / 2);
      for (let i = i0; i < Math.min(path.n, i0 + 60); i++) want = Math.min(want, Math.sqrt((Math.max(3.5, path.k[i] * 2.0)) ** 2 + 2 * 5 * Math.max(0, i * 2 - bots.playerS)));
      if (mode === 'crawl') want = Math.min(want, 2.5);
      if (mode === 'park' && bots.playerS > path.startS + 60) want = 0;
      if (mode === 'idle') want = 0;
      if (youFin) want = bots.playerS < path.len - 6 ? 8 : 0;
      // Stood behind something for a while: edges on through, as anyone would.
      patience = v < 0.5 && mode === 'race' ? patience + dt : Math.max(0, patience - dt * 2);
      const nudging = patience > 6 || (patience > 0 && nudge);
      nudge = nudging;
      if (mode !== 'ram') {
        const fx = Math.sin(yaw()), fz = Math.cos(yaw());
        const see = (x: number, z: number, vx: number, vz: number, hw: number, hl: number) => {
          const f = (x - p.x) * fx + (z - p.z) * fz, s = (x - p.x) * fz - (z - p.z) * fx, room = f - hl - HL - 1.5;
          if (f > 0 && f < 60 && Math.abs(s) < hw + HW + 0.2) want = Math.min(want, Math.max(0, vx * fx + vz * fz) + Math.max(0, room) * 0.8);
        };
        for (const b of bots.bots) see(b.x, b.z, Math.sin(b.yaw) * b.v, Math.cos(b.yaw) * b.v, b.car.width / 2, b.car.length / 2);
        for (const a of traffic.agents) see(a.x, a.z, Math.sin(a.yaw) * a.speed, Math.cos(a.yaw) * a.speed, a.half[0], a.half[2]);
      }
      if (nudging && !youFin) want = Math.max(want, 2);
      thr = v < want - 0.3 ? 1 : v < want ? 0.4 : 0;
      brk = v > want + 0.8 ? Math.min(1, (v - want) * 0.3) : want === 0 ? 0.4 : 0;
      if (want === 0 && v < 0.3) brk = 0;
    }
    // Wedged: back up a bit, as anyone would.
    wedged = go && v < 0.5 && want > 1 ? wedged + dt : Math.max(0, wedged - dt * 0.2);
    if (wedged > 3) backT = 1.6;
    if (backT > 0) {
      backT -= dt;
      wedged = 0;
      thr = 0;
      brk = 1;
    }
    sim.setInput(thr, brk, Math.max(-1, Math.min(1, err * STEER * (backT > 0 ? -2 : 2))), !go || (want === 0 && v < 0.5));
    acc += dt;
    let impact = 0;
    while (acc > 1 / 240) {
      acc -= 1 / 120;
      for (const h of hitTakers) h.stepBoxes();
      traffic.stepBoxes();
      hits.before(sim);
      sim.step();
      impact = Math.max(impact, c[S.impact]);
      hits.after(sim, c[S.impact]);
    }
    car.position.set(c[S.pos], c[S.pos + 1], c[S.pos + 2]);
    game.carYaw = yaw();
    if (go) yMax = Math.max(yMax, c[S.pos + 1]);
    const P = { ...traffic.player, x: p.x, z: p.z, yaw: game.carYaw };
    const dvx = hits.dvx, dvz = hits.dvz;
    if (impact > 0.1) {
      const left = hits.settle(sim, [...hitTakers, traffic], P, c[S.pos + 1], MASS);
      if (left !== null) impact *= left;
    }
    hits.clear();
    if (impact > 2 && go) {
      hitsYou++;
      hard = Math.max(hard, impact);
      // (As Game.handleImpact.)
      own.damage = Math.min(1, own.damage + (impact * 0.0065 + Math.max(0, impact - 9) * 0.005) / (0.5 + CAR.stats.toughness * 0.1));
      if (t < 6 && dvx * Math.sin(game.carYaw) + dvz * Math.cos(game.carYaw) > 1) rearEarly++;
    }
    const v1 = sim.carVelocity(vv);
    camera.position.set(p.x - Math.sin(game.carYaw) * 6, 2.5, p.z - Math.cos(game.carYaw) * 6);
    camera.lookAt(p.x, 1, p.z);
    camera.updateMatrixWorld();
    traffic.player = { vx: v1.x, vz: v1.z, hw: HW, hl: HL, mass: MASS, push: c[S.throttle] * (c[S.gear] < 0 ? -1 : 1) * MASS * 3.8 * Math.max(0, 1 - Math.abs(v) / 28) };
    traffic.setView(camera);
    traffic.update(dt, p.x, p.z, game.carYaw, v, 12, 'clear');
    let cp = 0;
    while (cp < path.cpS.length && path.cpS[cp] < bots.playerS - 4) cp++;
    if (go) bots.trackPlayer(p.x, p.z, cp);
    const c0 = performance.now();
    bots.update(dt, go ? t : null);
    cpu += performance.now() - c0;
    if (own.damage > dmgWas || impact > 2) {
      const grew = own.damage - dmgWas, thug = bots.bots.some((b) => b.thug && satBoxes(p.x, p.z, game.carYaw, HW + 0.35, HL + 0.35, b.x, b.z, b.yaw, b.hw, b.hl));
      dmgAll += grew;
      if (thug) dmgGang += grew;
      if (thug) dmgRaw += (impact * 0.0065 + Math.max(0, impact - 9) * 0.005) / (0.5 + CAR.stats.toughness * 0.1);
      dmgWas = own.damage;
    }
    frames++;
    if (!youFin && bots.playerS >= path.finishS - 2) youFin = t;
    if (youFin) bots.playerS = Math.max(bots.playerS, path.project(p.x, p.z, bots.playerS - 5, path.len).s);
    if (!go) continue;
    // What went wrong this picture?
    for (let i = 0; i < bots.bots.length; i++) {
      const b = bots.bots[i], w = b.car.width / 2, l = b.car.length / 2;
      if ((b as unknown as { ghost?: number }).ghost! > 0) ghost++;
      if (chatty && frames % 10 === 0) {
        const d = satBoxes(p.x, p.z, game.carYaw, HW, HL, b.x, b.z, b.yaw, w, l)?.depth ?? 0;
        if (d > 0.3) info(`inside ${b.name} ${d.toFixed(2)} at t ${t.toFixed(2)} ${b.state} lat ${b.lat.toFixed(1)}→${b.latTarget.toFixed(1)} [${path.at(b.s, tp).lo.toFixed(1)}, ${tp.hi.toFixed(1)}] v ${b.v.toFixed(1)} o ${b.ox.toFixed(1)},${b.oz.toFixed(1)} yaw ${b.oyaw.toFixed(2)} | you v ${v.toFixed(1)} lat ${((p.x - tp.x) * tp.tz - (p.z - tp.z) * tp.tx).toFixed(1)} ds ${(bots.playerS - b.s).toFixed(1)} up ${c[S.pos + 1].toFixed(2)}`);
      }
      add(pb, satBoxes(p.x, p.z, game.carYaw, HW, HL, b.x, b.z, b.yaw, w, l)?.depth ?? 0);
      for (let j = i + 1; j < bots.bots.length; j++) {
        const o = bots.bots[j];
        add(bb, satBoxes(b.x, b.z, b.yaw, w, l, o.x, o.z, o.yaw, o.car.width / 2, o.car.length / 2)?.depth ?? 0);
      }
      for (const a of traffic.agents) if (Math.abs(a.x - b.x) < 9 && Math.abs(a.z - b.z) < 9 && a.tipTo === 0) add(bt, satBoxes(b.x, b.z, b.yaw, w, l, a.x, a.z, a.yaw, a.half[0], a.half[2])?.depth ?? 0);
      if (frames % 6 === 0) {
        const near = graph.nearest(b.x, b.z, 25, (q) => !q.pedestrian && q.cls !== 'footway');
        if (near) {
          // Past the edge of the road it is on: the nearest one, or the race's own (a wide road with a lane beside it).
          const q = path.at(b.s, tp), l = (b.x - q.x) * q.tz - (b.z - q.z) * q.tx, over = Math.min(near.d + w - near.edge.halfW, Math.max(q.lo - l, l - q.hi) - 0.25);
          add(off, over);
          if (chatty && over > 1.7) info(`off road ${over.toFixed(1)} m: ${b.name} t ${t.toFixed(1)} s ${(b.s - path.startS).toFixed(0)} ${b.state} lat ${b.lat.toFixed(1)}→${b.latTarget.toFixed(1)} [${path.at(b.s, tp).lo.toFixed(1)}, ${tp.hi.toFixed(1)}] v ${b.v.toFixed(1)} o ${b.ox.toFixed(1)},${b.oz.toFixed(1)} near ${near.edge.cls} ${near.edge.halfW.toFixed(1)} at ${near.d.toFixed(1)}`);
        }
        for (const u of [-1, 1]) for (const q of [-1, 1]) if (graph.inBuilding(b.x + Math.sin(b.yaw) * l * 0.9 * u + Math.cos(b.yaw) * w * 0.9 * q, b.z + Math.cos(b.yaw) * l * 0.9 * u - Math.sin(b.yaw) * w * 0.9 * q)) {
          walls++;
          if (chatty) info(`wall ${b.name} t ${t.toFixed(1)} ${b.state} lat ${b.lat.toFixed(1)} [${path.at(b.s, tp).lo.toFixed(1)}, ${tp.hi.toFixed(1)}] o ${b.ox.toFixed(1)},${b.oz.toFixed(1)} yaw ${b.oyaw.toFixed(2)} s ${(b.s - path.startS).toFixed(0)}`);
        }
      }
      const L = last.get(b) ?? { x: b.x, z: b.z, still: 0, slow: 0, st: 'line' };
      const jump = Math.hypot(b.x - L.x, b.z - L.z);
      // (Being put back on the line out of the player's sight is allowed.)
      if (jump > Math.max(b.v, 3) * dt + 0.6 && (inView(b.x, b.y, b.z) || inView(L.x, b.y, L.z))) {
        tele++;
        if (chatty) info(`jump ${b.name} ${jump.toFixed(2)} m at ${t.toFixed(1)}`);
      }
      const state = (b as unknown as { state?: string }).state ?? 'line';
      if (state === 'slide' && L.st !== 'slide') slides++;
      const s = b.v < 1 && b.finished === null && t > 3 && state !== 'slide' ? L.still + dt : 0;
      if (b.finished === null && b.v < 3 && t > 5) slowBots += dt;
      const slow = b.finished === null && b.v < 3 && t > 5 ? L.slow + dt : 0;
      creep = Math.max(creep, slow);
      if (s > still && chatty && Math.floor(s / 4) > Math.floor(still / 4)) info(`still ${b.name} ${s.toFixed(1)} s at ${(b.s - path.startS).toFixed(0)} m, t ${t.toFixed(0)}, ${state}, you ${(bots.playerS - path.startS).toFixed(0)}, ${bots.bots.map((q) => `${q.name[0]}:${q.state} ${q.st.toFixed(0)} g${q.gear} h${q.held.toFixed(0)}`).join(' ')}, seen ${(bots as unknown as { seen(x: number, y: number, z: number): boolean }).seen(b.x, b.y, b.z)} | ${(['around'] as const).map(() => { const q = bots as unknown as { lookAhead(b: unknown, r: number): void; around: { ds: number; lat: number; v: number; hw: number; hl: number; o: { bot?: { name: string }; you?: boolean } }[] }; q.lookAhead(b, 14); return q.around.map((a) => `${a.o.you ? 'YOU' : (a.o.bot?.name ?? 'npc')} ds ${a.ds.toFixed(1)} lat ${a.lat.toFixed(1)} v ${a.v.toFixed(1)} ${a.hw.toFixed(1)}x${a.hl.toFixed(1)}`).join('; '); })} | ${traffic.agents.filter((q) => Math.hypot(q.x - b.x, q.z - b.z) < 7).map((q) => { const k = q as unknown as { idle: number; tip: number; wreck: number; stun: number; cyaw: number; waitT: number; crowded: number }; return `${q.kind}#${q.id} v${q.speed.toFixed(1)} tip${k.tip.toFixed(1)} wreck${k.wreck.toFixed(1)} idle${k.idle.toFixed(0)} crowd${k.crowded.toFixed(0)} cyaw${k.cyaw.toFixed(1)}`; }).join('; ')} | lat ${b.lat.toFixed(1)}→${b.latTarget.toFixed(1)} [${path.at(b.s, tp).lo.toFixed(1)}, ${tp.hi.toFixed(1)}]`);
      still = Math.max(still, s);
      if (b.thug) gangStill = Math.max(gangStill, s);
      last.set(b, { x: b.x, z: b.z, still: s, slow, st: state });
    }
    if (limit < 600) held = bots.bots.filter((b) => b.s > bots.playerS + 5).length;
    if (bots.bots.every((b) => b.finished !== null) && (limit < 600 || youFin)) break;
  }
  const f = (m: M) => `${m.n}/${m.deep}/${m.max.toFixed(2)}`;
  const fin = bots.bots.map((b) => (b.finished === null ? 'DNF' : b.finished.toFixed(0))).join(' ');
  if (json) {
    const times = bots.bots.map((b) => b.finished).filter((x): x is number => x !== null);
    process.stdout.write(`#${JSON.stringify({ zone, id: e.id, mode, seed: seed0, level, you: youFin || null, target: bots.target, first: times.length ? Math.min(...times) : null, last: times.length ? Math.max(...times) : null, dnf: bots.bots.length - times.length, still, creep, slow: slowBots / bots.bots.length, walls, pb: pb.max, bb: bb.max, bbDeep: bb.deep, bt: bt.max, btDeep: bt.deep, off: off.max, offDeep: off.deep, offN: bots.bots.length ? off.n : 0, slides, resets, tele, crashes, us: (cpu / frames) * 1000 })}\n`);
  }
  if (!json) info(`${e.id} ${e.name} (${mode}): you ${youFin ? youFin.toFixed(0) : '-'} s, rivals ${fin} (target ${bots.target.toFixed(0)})\n` +
    `   through (frames/deep/max m): you-rival ${f(pb)}  rival-rival ${f(bb)}  rival-traffic ${f(bt)}  off road ${f(off)}  in walls ${walls}${ghost ? `  ghosting ${ghost}` : ''}\n` +
    `   your hits ${hitsYou} (hardest ${hard.toFixed(1)} m/s, from behind at the start ${rearEarly}), crashes heard ${crashes}, slides ${slides}, longest standstill ${still.toFixed(1)} s, crawling ${slowBots.toFixed(0)} s, resets ${resets}, jumps ${tele}, hop ${yMax.toFixed(2)}` +
    `${limit < 600 ? `, past you ${held}/${bots.bots.length}` : ''}, ${((cpu / frames) * 1000).toFixed(0)} µs a frame`);
  const name = `${e.id} ${mode}`;
  const thugs = bots.bots.filter((b) => b.thug);
  if (thugs.length) {
    const landed = thugs.reduce((n, b) => n + b.thug!.landed, 0), onYou = thugs.reduce((n, b) => n + b.thug!.onYou, 0);
    gangLanded += landed;
    gangRaces++;
    if (!json) info(`   gang ${thugs.map((b) => `${b.name} ${b.finished?.toFixed(0) ?? 'DNF'}`).join(', ')}: barges ${landed} (${onYou} on you), damage by them ${(dmgGang * 100).toFixed(1)}% of ${GANG_DAMAGE_CAP * 100}% (${(dmgRaw * 100).toFixed(1)}% uncapped), in all ${(dmgAll * 100).toFixed(1)}%, standstill ${gangStill.toFixed(1)} s`);
    if (dmgGang > GANG_DAMAGE_CAP + 1e-6 || bots.gangDamage > GANG_DAMAGE_CAP + 1e-6) bad.push(`${name}: a gang did ${(dmgGang * 100).toFixed(1)}% damage`);
    if (gangStill > 12) bad.push(`${name}: a gang car stood still ${gangStill.toFixed(0)} s`);
    if (limit >= 600 && thugs.some((b) => b.finished === null)) bad.push(`${name}: a gang car did not finish`);
  }
  if (pb.max > 0.6) bad.push(`${name}: ${pb.max.toFixed(2)} m inside the player`);
  if (bb.deep > 20 || bt.deep > 20) bad.push(`${name}: rivals pass through things`);
  if (walls > 3) bad.push(`${name}: rivals in walls`);
  if (tele) bad.push(`${name}: ${tele} jumps in view`);
  if (still > 15) bad.push(`${name}: a rival stood still ${still.toFixed(0)} s`);
  if (/DNF/.test(fin) && limit > 1000) bad.push(`${name}: not all finished`);
  if (rearEarly) bad.push(`${name}: rammed at the start`);
  bots.dispose();
  return true;
}
/** Runs this script for each map and seed, several at a time, and adds the figures up. */
async function many() {
  const pass: string[] = [];
  for (let i = 2; i < process.argv.length; i++) {
    if (['--seeds', '--from', '--jobs', '--zone', '--for', '--save'].includes(process.argv[i])) i++;
    else pass.push(process.argv[i]);
  }
  if (!pass.includes('--events')) pass.push('--events', '8');
  const todo: string[][] = [];
  for (let s = Number(arg('--from', '1')); s <= Number(arg('--seeds', '12')); s++) for (const z of arg('--zone', 'starter,central,lodhi,south').split(',')) todo.push(['--zone', z, '--seed', String(s * 11), ...pass, '--json']);
  // `--for`: starts nothing new after that many seconds. `--save`: adds the races to a file, and the table is of the whole file.
  const stopAt = performance.now() + Number(arg('--for', '1e6')) * 1000, save = arg('--save', '');
  type Row = Record<string, number> & { zone: string; id: string; seed: number; mode: string };
  const rows: Row[] = [];
  const work = async () => {
    for (let a; performance.now() < stopAt && (a = todo.shift()); ) {
      const args = a;
      await new Promise<void>((done) => {
        const p = spawn(process.execPath, ['--import', new URL('./traffic-sim-hooks.mjs', import.meta.url).href, process.argv[1], ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '';
        p.stdout.on('data', (d) => (out += d));
        p.stderr.on('data', (d) => (err += d));
        p.on('close', () => {
          const got = out.split('\n').filter((l) => l[0] === '#').map((l) => JSON.parse(l.slice(1)));
          rows.push(...got);
          if (save) appendFileSync(save, got.map((r) => `${JSON.stringify(r)}\n`).join(''));
          if (!got.length) console.log(`no result: ${args.join(' ')}\n${err.slice(0, 400)}`);
          done();
        });
      });
    }
  };
  await Promise.all(Array.from({ length: Number(arg('--jobs', '8')) }, work));
  if (save) {
    const all = new Map(readFileSync(save, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Row).map((r) => [`${r.id} ${r.seed} ${r.mode} ${r.level}`, r]));
    rows.splice(0, rows.length, ...all.values());
    if (todo.length) console.log(`not run: ${todo.map((a) => `${a[1]} ${a[3]}`).join(', ')}`);
  }
  const col = (k: string) => rows.map((r) => r[k] ?? 0).sort((a, b) => a - b), q = (v: number[], f: number) => v[Math.min(v.length - 1, Math.floor(v.length * f))];
  const line = (name: string, k: string, unit: string) => {
    const v = col(k), top = rows.reduce((a, b) => ((b[k] ?? 0) > (a[k] ?? 0) ? b : a));
    console.log(`${name.padEnd(34)} median ${q(v, 0.5).toFixed(2).padStart(7)}   95% ${q(v, 0.95).toFixed(2).padStart(7)}   worst ${v[v.length - 1].toFixed(2).padStart(7)} ${unit.padEnd(3)} (${top.zone} ${top.id} seed ${top.seed} ${top.mode})`);
  };
  console.log(`${rows.length} races`);
  line('longest standstill (<1 m/s)', 'still', 's');
  line('longest hold-up (<3 m/s)', 'creep', 's');
  line('crawling, per rival', 'slow', 's');
  line('past the road edge', 'off', 'm');
  line('corners in a wall (samples)', 'walls', '');
  line('rival inside rival', 'bb', 'm');
  line('  frames over 0.35 m', 'bbDeep', '');
  line('rival inside traffic', 'bt', 'm');
  line('  frames over 0.35 m', 'btDeep', '');
  line('rival inside you', 'pb', 'm');
  line('knocked into a slide', 'slides', '');
  line('CPU', 'us', 'µs');
  const over = (k: string, n: number) => rows.filter((r) => r[k] > n).length, sum = (k: string) => rows.reduce((n, r) => n + (r[k] ?? 0), 0);
  const paced = rows.filter((r) => r.first && r.target).map((r) => r.first / r.target).sort((a, b) => a - b);
  console.log(`races with a standstill over 10 s: ${over('still', 10)}, a hold-up over 10 s: ${over('creep', 10)}, over 1.7 m off the road: ${over('off', 1.7)}, any wall clip: ${over('walls', 0)}, deep rival overlap: ${over('bbDeep', 0)}, deep traffic overlap: ${over('btDeep', 0)}`);
  console.log(`rivals that never finished ${sum('dnf')}, resets ${sum('resets')}, jumps in view ${sum('tele')}, crashes heard ${sum('crashes')}, winner's time over target: median ${paced.length ? q(paced, 0.5).toFixed(2) : '-'}, 95% ${paced.length ? q(paced, 0.95).toFixed(2) : '-'}`);
  process.exit(0);
}
// Which way the wheel turns the car: find out once.
let STEER = 1;
{
  const ex = (await WebAssembly.instantiate(wasm, {})).exports as unknown as { sim_init(dt: number): void };
  ex.sim_init(1 / 120);
  const sim = new (SimBridge as unknown as new (e: unknown, dt: number) => SimBridge)(ex, 1 / 120);
  sim.setInput(0.6, 0, 0.5, false);
  for (let i = 0; i < 360; i++) sim.step();
  STEER = Math.sign(sim.curr[S.pos]) || 1;
}
let gangLanded = 0, gangRaces = 0;
const count = Number(arg('--events', '3')), first = Number(arg('--first', '0'));
for (const m of modes) for (let i = first; i < count; i++) if (!(await race(i, m))) break;
if (gangOnly && !gangLanded) bad.push('no gang car barged anybody');
if (gangRaces) info(`${gangRaces} races with a gang, ${gangLanded} barges landed`);
info(bad.length ? `FAILED\n  ${bad.join('\n  ')}` : 'all checks passed');
process.exit(bad.length ? 1 : 0);
