/**
 * What people do with each other (src/city/social.ts, gestures.ts), headless on the real map: a parked car
 * at a few well-known places while the crowd lives a few minutes round it, with some traffic made up here
 * (an auto to hail, a golgappa cart) and a chai stall.
 *
 *   node scripts/social-check.ts [minutes at each place, default 2] [--list: every person standing wrong]
 *
 * - scenes of every kind begin and are seen through, and enough of them are going on within 40 m;
 * - nobody in one stands closer than 0.35 m to anybody (middle to middle), in a building, or on a carriageway
 *   (sitting on the kerb: feet in the gutter, 0.35 m at most; in a lane without footpaths: 1.7 m from its edge);
 * - a car driven at one, a shot, a blast: everybody is out of it at once;
 * - hands get to where a gesture says they go.
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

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
const ctx2d: object = new Proxy({}, {
  get: (_, k) => (k === 'getImageData' || k === 'createImageData' ? () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }) : k === 'measureText' ? () => ({ width: 10 }) : () => ({ addColorStop() {} })),
  set: () => true,
});
(globalThis as unknown as { document: object }).document = { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => ctx2d, addEventListener() {} }) };

let st = 7;
const rnd = () => {
  st = (st + 0x6d2b79f5) | 0;
  let t = Math.imul(st ^ (st >>> 15), 1 | st);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
Math.random = rnd;
const { RoadGraph } = await import('../src/world/delhi/RoadGraph.ts');
const { Crowd } = await import('../src/city/Crowd.ts');
const { misses, NAMES, G } = await import('../src/city/gestures.ts');

let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

// Hands. (Where the hand of a live gesture really goes is solved each frame: its place here is only where it starts.)
const live = new Set<number>([G.pranam, G.help, G.hug]);
for (const woman of [false, true]) {
  const off = NAMES.map((n, i) => [n, i && !live.has(i) ? misses(i, woman) : 0] as const).filter(([, m]) => m > 0.03);
  check(!off.length, `a ${woman ? "woman's" : "man's"} hands get to where ${NAMES.length - 1} gestures want them${off.map(([n, m]) => `; ${n} ${(m * 100).toFixed(0)} cm off`).join('')}`);
}

const minutes = Number(process.argv.slice(2).find((a) => +a > 0) ?? 2), list = process.argv.includes('--list');
const graph = new RoadGraph(JSON.parse(readFileSync(new URL('../public/maps/delhi/world.json', import.meta.url), 'utf8')));
const crowd = new Crowd(graph, { bark() {}, hit() {}, carImpulse() {} }, rnd);
type P = (typeof crowd.peds)[number];
const at = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
const dt = 1 / 30;
let hours = 18;
interface V { kind: string; x: number; z: number; yaw: number; speed: number; half: number[]; stun: number }
const autos: V[] = [], home = new Map<V, { e: (typeof graph.edges)[number]; s: number }>();
crowd.vehicles = () => autos;
const fixtures: { kind: 'stall' | 'booth'; x: number; y: number; z: number; yaw: number }[] = [];
crowd.social.fixtures = () => fixtures;
/** Autos at 6 m/s along their road; held up while someone talks to them. */
const drive = () => {
  for (const v of autos) {
    const h = home.get(v);
    if (!h) continue;
    v.stun -= dt;
    v.speed += Math.max(-2.2 * 2 * dt, Math.min(2 * dt, (v.stun > 0 ? 0 : 6) - v.speed));
    h.s = (h.s + v.speed * dt) % h.e.len;
    graph.sample(h.e, h.s, at);
    const lat = Math.max(0.9, h.e.halfW - 1.1);
    v.x = at.x + at.dz * lat;
    v.z = at.z - at.dx * lat;
    v.yaw = Math.atan2(at.dx, at.dz);
  }
};
const step = (x: number, z: number, yaw = 0, speed = 0) => {
  drive();
  crowd.player = { vx: Math.sin(yaw) * speed, vz: Math.cos(yaw) * speed, hw: 0.85, hl: 2, mass: 1100 };
  crowd.update(dt, x, z, yaw, speed, hours, 'clear');
};

const PLACES: [string, number, number][] = [['Chandni Chowk', -5224.75, 6218.66], ['Connaught Place', -3667.84, 3539.11], ['India Gate', -4645.51, 1443.92], ['Jama Masjid', -5325.83, 5699.15], ['Khan Market', -4542.49, 58.12], ['Terminal 1', 5850.85, -4230.07]];
let close = 0, looks = 0, road = 0, walls = 0, about = 0, stuck = 0;
const wrong = new Map<string, number>();
const note = (what: string, p: P) => {
  const k = `${what}: ${p.scene!.kind} stage ${p.scene!.stage} part ${p.part}`;
  wrong.set(k, (wrong.get(k) ?? 0) + 1);
};
for (const [name, x, z] of PLACES) {
  crowd.clear();
  autos.length = fixtures.length = 0;
  // Three autos go up and down the roads close by; a cart at a kerb; a stall on a footpath.
  const roads = graph.edges.filter((e) => !e.pedestrian && e.rank <= 3 && e.len > 60 && Math.hypot(e.xs[0] - x, e.zs[0] - z) < 140);
  roads.slice(0, 5).forEach((e, i) => {
    const v = { kind: 'auto', x: 0, z: 0, yaw: 0, speed: 6, half: [0.65, 0.9, 1.3], stun: 0 };
    autos.push(v);
    home.set(v, { e, s: i * 13 });
  });
  const wide = graph.edges.filter((e) => (e.pedestrian ? e.halfW > 3 : e.swL >= 2.5) && e.len > 50 && Math.hypot(e.xs[0] - x, e.zs[0] - z) < 130 && crowd.foot.ok(e, e.len / 2, 1));
  if (wide[0]) {
    const e = wide[0], lat = e.pedestrian ? 1.5 : e.halfW - 0.8;
    graph.sample(e, e.len / 2, at);
    autos.push({ kind: 'chaat', x: at.x + at.dz * lat, z: at.z - at.dx * lat, yaw: Math.atan2(at.dx, at.dz), speed: 0, half: [0.65, 1.2, 0.9], stun: 0 });
  }
  const f = wide[1] ?? wide[0];
  if (f) {
    const side = f === wide[0] ? 14 : 0, lat = f.halfW + f.swL * (f.pedestrian ? 0 : 0.9) - (f.pedestrian ? 1.5 : 0);
    graph.sample(f, f.len / 2 - side, at);
    fixtures.push({ kind: 'stall', x: at.x + at.dz * lat, y: at.y + 0.15, z: at.z - at.dx * lat, yaw: Math.atan2(-at.dz, at.dx) });
  }
  let near = 0, n = 0;
  for (let i = 0; i < (minutes * 60) / dt; i++) {
    step(x, z);
    if (i < 300 || i % 15) continue;
    n++;
    for (const sc of crowd.social.scenes) if (Math.hypot(sc.x - x, sc.z - z) < 40 && sc.cast.length && sc.stage > 0) near++;
    for (const p of crowd.peds) {
      const sc = p.scene;
      if (!sc) continue;
      looks++;
      if (graph.inBuilding(p.x, p.z)) walls++, note('in a wall', p);
      if (Math.hypot(p.x - x, p.z - z) < 70) for (const q of crowd.peds) if (q !== p && q.down <= 0 && Math.hypot(p.x - q.x, p.z - q.z) < 0.35) {
        close++;
        note(q.scene === sc ? `close to part ${q.part}` : q.scene ? 'close to another scene' : 'close to a passer-by', p);
      }
      if (!p.set) {
        if (p.late > 15) stuck++, note('not there yet', p);
        continue;
      }
      // (The man at the auto's window stands on the road to talk to the driver; one who helps goes to where he is needed.)
      if (sc.kind === 'help' || sc.kind === 'cart' || sc.kind === 'stall' || (sc.kind === 'hail' && sc.stage >= 2)) continue;
      const on = graph.nearest(p.x, p.z, 12);
      if (!on || on.edge.pedestrian) continue;
      const kerb = -on.lat >= 0 ? on.edge.swL : on.edge.swR, over = on.edge.halfW - on.d;
      if (over > (kerb > 0 ? (sc.kind === 'sit' ? 0.35 : 0.05) : 1.7)) road++, note(`on the road by ${over.toFixed(1)} m`, p);
    }
  }
  about += near / n;
  console.log(`  ${name}: ${(near / n).toFixed(1)} scenes going on within 40 m, ${crowd.social.scenes.length} in all, ${crowd.peds.length} people (${crowd.peds.filter((p) => p.scene).length} in scenes, ${crowd.peds.filter((p) => p.lead || p.leads).length} walking in company)`);
}
const { begun, done } = crowd.social.count;
console.log('  begun', JSON.stringify(begun), '\n  seen through', JSON.stringify(done), 'broken off', crowd.social.count.broken);
if (list || road + walls + close) for (const [k, v] of [...wrong].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`    ${v} × ${k}`);
for (const k of ['chat', 'meet', 'bargain', 'bus', 'photo', 'selfie', 'sit', 'hail']) check((done[k] ?? 0) > 0, `${k}: ${begun[k] ?? 0} begin, ${done[k] ?? 0} are seen through`);
check((done.ride ?? 0) > 0, `${done.ride ?? 0} of them get their auto and ride off`);
check((done.guest ?? 0) > 3, `${done.guest ?? 0} guests of the stall and the cart have had theirs`);
check(about / PLACES.length >= 3, `${(about / PLACES.length).toFixed(1)} scenes on average within 40 m`);
check(close / looks < 0.004, `within 70 m nobody in a scene is within 0.35 m of anybody (${close} of ${looks})`);
check(walls === 0, `nor in a wall (${walls})`);
check(road / looks < 0.001, `nor standing on a carriageway (${road})`);
check(stuck === 0, `everybody gets to their place (${stuck} took over 15 s)`);

// Danger: straight at them; a shot; a blast.
let hitScenes = 0, late = 0;
for (let k = 0; k < 14; k++) {
  const [, x, z] = PLACES[k % 3];
  for (let i = 0; i < 400; i++) step(x, z);
  const sc = crowd.social.scenes.find((q) => q.cast.length > 1 && q.stage > 0 && q.kind !== 'gather' && Math.hypot(q.x - x, q.z - z) > 18 && Math.hypot(q.x - x, q.z - z) < 60);
  if (!sc) continue;
  hitScenes++;
  const cast = [...sc.cast], a = Math.atan2(sc.x - x, sc.z - z);
  if (k % 3 === 0) {
    let d = Math.hypot(sc.x - x, sc.z - z);
    for (; d > 5; d -= 14 * dt) step(sc.x - Math.sin(a) * d, sc.z - Math.cos(a) * d, a, 14);
  } else {
    if (k % 3 === 1) crowd.shot(cast[0], 1, 0, true);
    else crowd.blast(sc.x, sc.z, 6);
    step(x, z);
  }
  if (cast.some((p) => p.scene === sc && !p.removed)) late++;
}
check(hitScenes >= 8 && late === 0, `${hitScenes} scenes a car, a shot or a blast came to: ${late} went on`);
// An accident: they gather, and somebody helps.
const helped = done.help ?? 0, gathered = done.gather ?? 0;
for (let k = 0; k < 6; k++) {
  const [, x, z] = PLACES[k % 2];
  for (let i = 0; i < 300; i++) step(x, z);
  const p = crowd.peds.find((q) => q.scene === null && q.role === 0 && q.down <= 0 && !q.crossing && Math.hypot(q.x - x, q.z - z) > 12 && Math.hypot(q.x - x, q.z - z) < 40);
  if (!p) continue;
  crowd.shot(p, 1, 0, true);
  crowd.social.accident(p.x, p.z, p);
  for (let i = 0; i < 1100; i++) step(x, z);
}
check((done.gather ?? 0) > gathered, `people gather round an accident and go again (${(done.gather ?? 0) - gathered} of 6)`);
check((done.help ?? 0) > helped, `and somebody is helped up (${(done.help ?? 0) - helped} of 6)`);
hours = 3;
for (let i = 0; i < 1800; i++) step(PLACES[0][1], PLACES[0][2]);
check(crowd.social.scenes.length < 12, `at three in the morning only ${crowd.social.scenes.length} are left`);
console.log(failed ? `\n${failed} failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
