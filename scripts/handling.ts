/**
 * Headless handling test: every car in the catalogue, set up exactly as the game does
 * (src/cars/upgrades.ts applyCar, Arcade assists, stock parts), driven through the WASM
 * sim with keyboard-style inputs over a set of manoeuvres. Prints one row per car and
 * flags the ones that spin, wobble, bounce, flip, or are too twitchy or too dead.
 *
 * Run: node scripts/handling.ts [--wasm path/to/carwala_sim.wasm] [--json out.json] [--legacy-ramp] [--car id]
 *
 * Manoeuvres (all on flat asphalt at 120 Hz, keyboard steering ramp as in Input.ts):
 *   step     full-lock step steer at 80 km/h (or 85% of top speed), speed held
 *   slalom   full-lock left/right every 0.8 s at 65 km/h
 *   lane     lane change at 120 km/h: right 0.3 s, left 0.3 s, then hands off
 *   brake    full brake from 100 km/h; and braking in a 0.3-steer bend at 80
 *   bump     the game's speed breaker (2.2 m, 8.5 cm) at 50 and 80 km/h
 *   kerb     an 18 cm kerb hit at 25° at 45 km/h
 *   hbrake   handbrake turn at 60 km/h (full lock + handbrake 0.7 s), then hands off
 *   drift    handbrake kick at 75 km/h, then held on throttle + countersteer aiming for 25° for 3 s,
 *            then let go: drift angle held (mean / sd / min / max), speed kept, recovery time
 *   hbstop   handbrake alone from 15 km/h: stopping distance and time (park)
 *   ramp     the game's stunt ramp (6.2 m slopes, 1.35 m) at 60, 90 and 120 km/h, and 8° off-line at 90
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { CARS, type CarDef } from '../src/cars/catalog.ts';
import { applyCar, noUpgrades, type OwnedCar } from '../src/cars/upgrades.ts';
import { rampCollider } from '../src/world/delhi/rampShape.ts';

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const wasmPath = opt('--wasm') ?? new URL('../src/sim/generated/carwala_sim.wasm', import.meta.url).pathname;
const jsonOut = opt('--json');
const onlyCar = opt('--car');
const legacyRamp = args.includes('--legacy-ramp');

const DT = 1 / 120;
const STATE_LEN = 72;
const S = { pos: 0, quat: 3, steer: 7, speed: 8, contacts: 13, esc: 16, slip: 18, yaw: 19, impact: 23 };

const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), {});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ex0 = instance.exports as any;
const replay: unknown[][] = [];
const ex: any = {};
for (const k of Object.keys(ex0)) {
  const v = ex0[k];
  ex[k] = typeof v === 'function' && process.env.TRACE ? (...a: number[]) => {
    if (k === 'sim_init') replay.length = 0;
    if (k !== 'sim_scratch' && !k.endsWith('_ptr') && !k.endsWith('_len') && k !== 'sim_car_velocity' && k !== 'sim_add_trimesh') replay.push([k, ...a]);
    try { return v(...a); } catch (e) {
      console.error('fail', k, a);
      writeFileSync(process.env.TRACE!, JSON.stringify(replay));
      throw e;
    }
  } : v;
}

/** The subset of SimBridge that applyCar uses, over the raw exports. */
let view = new Float32Array(1);

class Bridge {
  params: { key: string }[] = [];
  defaults: number[] = [];
  init() {
    ex.sim_init(DT);
    // A new Sim lives at a new address: drop the old state view.
    view = new Float32Array(1);
    if (!this.params.length) {
      const json = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ex.sim_params_json_ptr(), ex.sim_params_json_len()));
      this.params = JSON.parse(json);
      this.defaults = this.params.map((_, i) => ex.sim_param_get(i));
    }
  }
  setCarDims(d: { half: number[]; wbFront: number; wbRear: number; track: number; mountY: number; wheelRadius: number }) {
    ex.sim_set_car_dims(d.half[0], d.half[1], d.half[2], d.wbFront, d.wbRear, d.track, d.mountY, d.wheelRadius);
  }
  resetParams() {
    this.defaults.forEach((v, i) => ex.sim_param_set(i, v));
  }
  applyPreset(id: number) {
    ex.sim_apply_preset(id);
  }
  paramIndex(key: string) {
    return this.params.findIndex((p) => p.key === key);
  }
  setParamByKey(key: string, v: number) {
    const i = this.paramIndex(key);
    if (i >= 0) ex.sim_param_set(i, v);
  }
  getParam(i: number) {
    return ex.sim_param_get(i);
  }
}
const bridge = new Bridge();

const st = () => {
  if (view.buffer !== ex.memory.buffer || view.length !== STATE_LEN) view = new Float32Array(ex.memory.buffer, ex.sim_state_ptr(), STATE_LEN);
  return view;
};
const kmh = () => st()[S.speed] * 3.6;
/** Car's forward and up axes from its quaternion. */
function axes() {
  const s = st();
  const [x, y, z, w] = [s[S.quat], s[S.quat + 1], s[S.quat + 2], s[S.quat + 3]];
  const fwd = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
  const up = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
  const left = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)];
  return { fwd, up, left };
}
const heading = () => {
  const f = axes().fwd;
  return Math.atan2(f[0], f[2]);
};
const pitchDeg = () => (Math.asin(Math.max(-1, Math.min(1, axes().fwd[1]))) * 180) / Math.PI;
const rollDeg = () => (Math.asin(Math.max(-1, Math.min(1, axes().left[1]))) * 180) / Math.PI;
const deg = (r: number) => (r * 180) / Math.PI;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Keyboard steering as Input.ts: ramps 5/s turning in, 8/s back to centre. */
let steer = 0;
function keySteer(target: number) {
  const rate = target === 0 || Math.sign(target) !== Math.sign(steer) ? 8 : 5;
  const d = target - steer;
  steer += Math.sign(d) * Math.min(Math.abs(d), rate * DT);
  return steer;
}
let thr = 0, brk = 0, hb = false;
function step(target = 0) {
  ex.sim_set_input(thr, brk, keySteer(target), hb ? 1 : 0);
  ex.sim_step();
}
function hold(v: number) {
  const e = v - kmh();
  thr = Math.max(0, Math.min(1, e * 0.15));
  brk = Math.max(0, Math.min(1, -e * 0.1));
}

const look = { color: 0, finish: 'gloss', rim: 0, rimColor: 0, spoiler: 0, ride: 0, underglow: -1, tint: 0, stripes: 0, stripeColor: 0, plate: '' };
/** Fresh world with this car parked at (x, z) facing yaw. */
function setup(def: CarDef, x = 0, z = 0, yaw = 0) {
  if (process.env.TRACE) console.error("setup", new Error().stack?.split("\n")[2]?.trim());
  bridge.init();
  const owned: OwnedCar = { upgrades: noUpgrades(), look: look as OwnedCar['look'], compound: -1, damage: 0 };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  applyCar(bridge as any, def, owned, 0);
  // Tuning experiments: PARAMS="spring_f=40000,damp_rebound=5000" overrides after the car's own.
  for (const kv of (process.env.PARAMS ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    bridge.setParamByKey(k, +v);
  }
  ex.sim_set_conditions(def.power ?? 1, 0);
  ex.sim_set_spawn(x, 1.2, z, yaw);
  ex.sim_reset_car();
  steer = thr = brk = 0;
  hb = false;
  for (let i = 0; i < 120; i++) step();
}
/** Accelerates to v (km/h) on a straight, holds it 0.5 s. Returns the speed reached. */
function getUpTo(v: number) {
  for (let i = 0; i < 40 / DT; i++) {
    hold(v);
    step();
    if (Math.abs(kmh() - v) < 1) break;
  }
  for (let i = 0; i < 60; i++) {
    hold(v);
    step();
  }
  return kmh();
}

type Row = Record<string, number | string>;

function topSpeed(def: CarDef) {
  setup(def);
  thr = 1;
  let t100 = NaN;
  for (let i = 0; i < 45 / DT; i++) {
    step();
    if (process.env.TOPLOG && i % 120 === 0) console.error(i, Array.from(st().slice(0, 14)).map((v) => v.toFixed(2)).join(' '));
    if (Number.isNaN(t100) && kmh() >= 100) t100 = i * DT;
  }
  return { vmax: kmh(), t100 };
}

/** Full-lock step steer at speed v, held 3 s. */
function stepSteer(def: CarDef, v: number) {
  setup(def, 0, -400);
  getUpTo(v);
  let peak = 0, slip = 0, spun = 0;
  const yawLog: number[] = [];
  for (let i = 0; i < 3 / DT; i++) {
    hold(v);
    step(1);
    const s = st();
    if (process.env.STEPLOG && i % 6 === 0) console.error(`t=${(i * DT).toFixed(2)} roll=${deg(Math.asin(2 * (s[S.quat] * s[S.quat + 1] + s[S.quat + 3] * s[S.quat + 2]))).toFixed(1)} yaw=${s[S.yaw].toFixed(3)} slip=${deg(s[S.slip]).toFixed(1)} v=${kmh().toFixed(0)} steer=${deg(s[S.steer]).toFixed(1)} esc=${s[S.esc]} sn=${[0, 1, 2, 3].map((w) => s[24 + w * 12 + 10].toFixed(2)).join(",")} load=${[0, 1, 2, 3].map((w) => s[24 + w * 12 + 3].toFixed(0)).join(",")}`);
    yawLog.push(Math.abs(s[S.yaw]));
    peak = Math.max(peak, Math.abs(s[S.yaw]));
    slip = Math.max(slip, Math.abs(s[S.slip]));
    if (Math.abs(s[S.slip]) > 0.6) spun = 1;
  }
  const steady = yawLog.slice(-120).reduce((a, b) => a + b, 0) / 120;
  // Lateral g at steady state: v·ω.
  const latG = (Math.abs(st()[S.speed]) * steady) / 9.81;
  return { overshoot: peak / Math.max(1e-3, steady), latG, slipDeg: deg(slip), spun, yawRate: steady };
}

function slalom(def: CarDef, v: number) {
  setup(def, 0, -400);
  getUpTo(v);
  let slip = 0, spun = 0, esc = 0;
  const x0 = st()[0];
  let xmin = x0, xmax = x0;
  for (let i = 0; i < 6.4 / DT; i++) {
    hold(v);
    const k = Math.floor((i * DT) / 0.8);
    step(k % 2 ? -1 : 1);
    const s = st();
    slip = Math.max(slip, Math.abs(s[S.slip]));
    if (Math.abs(s[S.slip]) > 0.6) spun = 1;
    esc += s[S.esc] * DT;
    xmin = Math.min(xmin, s[0]);
    xmax = Math.max(xmax, s[0]);
  }
  return { slipDeg: deg(slip), spun, sway: xmax - xmin, esc };
}

/** Lane change: right 0.3 s, left 0.3 s, hands off; how long the car takes to settle. */
function laneChange(def: CarDef, v: number) {
  setup(def, 0, -600);
  getUpTo(v);
  let slip = 0, spun = 0;
  const h0 = heading();
  let settle = NaN, quiet = 0, flips = 0, lastSign = 0, peakAfter = 0;
  for (let i = 0; i < 5 / DT; i++) {
    hold(v);
    const t = i * DT;
    step(t < 0.3 ? 1 : t < 0.6 ? -1 : 0);
    const s = st();
    slip = Math.max(slip, Math.abs(s[S.slip]));
    if (Math.abs(s[S.slip]) > 0.6) spun = 1;
    if (t > 0.9) {
      const w = s[S.yaw];
      peakAfter = Math.max(peakAfter, Math.abs(w));
      if (Math.abs(w) > 0.03) {
        const sg = Math.sign(w);
        if (lastSign && sg !== lastSign) flips++;
        lastSign = sg;
      }
      quiet = Math.abs(w) < 0.03 ? quiet + DT : 0;
      if (Number.isNaN(settle) && quiet > 0.4) settle = t - 0.4 - 0.6;
    }
  }
  return { slipDeg: deg(slip), spun, settle: Number.isNaN(settle) ? 9 : settle, wobble: flips, peakAfter, headingDeg: deg(wrap(heading() - h0)) };
}

function braking(def: CarDef, v: number) {
  setup(def, 0, -600);
  getUpTo(v);
  const z0 = st()[2], h0 = heading();
  thr = 0;
  brk = 1;
  let pitch = 0, yaw = 0;
  for (let i = 0; i < 15 / DT && st()[S.speed] > 0.3; i++) {
    step();
    pitch = Math.max(pitch, Math.abs(pitchDeg()));
    yaw = Math.max(yaw, Math.abs(st()[S.yaw]));
  }
  const dist = ((st()[2] - z0) * 100 * 100) / (v * v); // scaled to a 100 km/h stop
  // Braking in a bend: steer 0.3 at 80, then full brake.
  setup(def, 0, -400);
  getUpTo(Math.min(80, v));
  for (let i = 0; i < 1.2 / DT; i++) {
    hold(Math.min(80, v));
    step(0.3);
  }
  thr = 0;
  brk = 1;
  let slip = 0;
  for (let i = 0; i < 4 / DT && st()[S.speed] > 0.5; i++) {
    step(0.3);
    slip = Math.max(slip, Math.abs(st()[S.slip]));
  }
  return { dist100: dist, pitchDeg: pitch, yawDrift: yaw, bendSlipDeg: deg(slip) };
}

/** Speed breaker as StreetFeatures builds it, across a 12 m road at z = 0. */
function bumpMesh() {
  const L = 2.2, H = 0.085, hw = 6, N = 10;
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N, z = (u - 0.5) * L, h = H * Math.pow(Math.sin(Math.PI * u), 1.4);
    pos.push(-hw, 0.0 + h, z, hw, 0.0 + h, z);
    if (i < N) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}
function addMesh(m: { pos: Float32Array; idx: Uint32Array }, surface = 0) {
  const ptr = ex.sim_scratch((m.pos.length + m.idx.length) * 4);
  new Float32Array(ex.memory.buffer, ptr, m.pos.length).set(m.pos);
  new Uint32Array(ex.memory.buffer, ptr + m.pos.length * 4, m.idx.length).set(m.idx);
  if (process.env.TRACE) replay.push(['trimesh', Array.from(m.pos), Array.from(m.idx), surface]);
  return ex.sim_add_trimesh(m.pos.length / 3, m.idx.length / 3, surface);
}

/** Wheel-off spells, pitch kick and vertical bounce over a feature at z ≈ 0. */
function overFeature(v: number, until: number) {
  let maxOff = 0, off = 0, pitch = 0, vy = 0, kick = 0, rise = 0;
  let prevVz = NaN;
  const y0 = st()[1];
  const p0 = pitchDeg();
  for (let i = 0; i < until / DT; i++) {
    hold(v);
    step();
    const s = st();
    off = s[S.contacts] < 4 ? off + DT : 0;
    maxOff = Math.max(maxOff, off);
    pitch = Math.max(pitch, Math.abs(pitchDeg() - p0));
    rise = Math.max(rise, s[1] - y0);
    const vz = ex.sim_car_velocity(1);
    vy = Math.max(vy, Math.abs(vz));
    if (!Number.isNaN(prevVz)) kick = Math.max(kick, Math.abs(vz - prevVz) / DT / 9.81);
    prevVz = vz;
  }
  return { maxOff, pitch, vy, kick, rise };
}
function speedBump(def: CarDef, v: number) {
  setup(def, 0, -700);
  addMesh(bumpMesh());
  // Up to speed on the run-up, then 2.5 s from 12 m before the bump.
  for (let i = 0; i < 60 / DT && st()[2] < -12; i++) {
    hold(v);
    step();
  }
  const r = overFeature(v, 2.5);
  return { offS: r.maxOff, pitchDeg: r.pitch, rise: r.rise, peakG: r.kick };
}

/** 18 cm kerb (a long box), hit at 25° at v. */
function kerb(def: CarDef, v: number) {
  // A long run-up heading 25° off the kerb's normal, straight at it.
  const a = -0.436, run = 700;
  setup(def, -Math.sin(a) * run, -Math.cos(a) * run, a);
  // Kerb runs along x at z = 0..8 (top 0.18 m): the car drives up onto it at an angle.
  ex.sim_add_box(60, 0.09, 4, 0, 0.09, 4, 0, 0, 0, 1, 4);
  for (let i = 0; i < 60 / DT && st()[2] < -4; i++) {
    hold(v);
    step();
  }
  const h0 = heading();
  let roll = 0, yawKick = 0, maxOff = 0, off = 0, impact = 0, flip = 0;
  const vHit = kmh();
  for (let i = 0; i < 2.5 / DT; i++) {
    hold(v);
    step();
    const s = st();
    roll = Math.max(roll, Math.abs(rollDeg()));
    yawKick = Math.max(yawKick, Math.abs(s[S.yaw]));
    off = s[S.contacts] < 4 ? off + DT : 0;
    maxOff = Math.max(maxOff, off);
    impact = Math.max(impact, s[S.impact]);
    if (axes().up[1] < 0.4) flip = 1;
  }
  return { vHit, rollDeg: roll, yawKick, headingDeg: deg(wrap(heading() - h0)), offS: maxOff, impact, flip };
}

/** Handbrake turn at 60 km/h, then hands off with a little throttle: does it recover? */
function handbrake(def: CarDef, v: number) {
  setup(def, 0, -400);
  getUpTo(v);
  const h0 = heading();
  let turned = 0, prevH = heading();
  for (let i = 0; i < 0.7 / DT; i++) {
    thr = 0;
    hb = true;
    step(1);
    const h = heading();
    turned += wrap(h - prevH);
    prevH = h;
  }
  hb = false;
  thr = 0.4;
  let recover = NaN, quiet = 0, maxSlip = 0, spun = 0;
  for (let i = 0; i < 5 / DT; i++) {
    step(0);
    const s = st(), h = heading();
    turned += wrap(h - prevH);
    prevH = h;
    maxSlip = Math.max(maxSlip, Math.abs(s[S.slip]));
    const ok = Math.abs(s[S.slip]) < 0.1 && Math.abs(s[S.yaw]) < 0.15;
    if (process.env.HBLOG && i % 12 === 0) console.error(`t=${(i * DT).toFixed(2)} slip=${deg(s[S.slip]).toFixed(0)} yaw=${s[S.yaw].toFixed(2)} v=${kmh().toFixed(0)} turned=${deg(turned).toFixed(0)}`);
    quiet = ok ? quiet + DT : 0;
    if (Number.isNaN(recover) && quiet > 0.3) recover = i * DT - 0.3;
  }
  if (Math.abs(turned) > 4.7) spun = 1;
  void h0;
  return { turnDeg: Math.abs(deg(turned)), recoverS: Number.isNaN(recover) ? 9 : recover, spun };
}

/**
 * Handbrake drift: at v, a full-lock handbrake pull (0.35 s) kicks the rear out; then the
 * "player" holds the slide on the throttle and countersteers to keep ~25° of drift angle for
 * 3 s (keyboard-rate steering, a proportional hand on the wheel), then lets go (steer 0,
 * light throttle). Measures the angle held, how steady it was, speed kept, and recovery time.
 */
function hbDrift(def: CarDef, v: number, goalDeg = 25) {
  setup(def, 0, -500);
  getUpTo(v);
  const v0 = kmh();
  for (let i = 0; i < 0.35 / DT; i++) {
    thr = 0.3;
    brk = 0;
    hb = true;
    step(1);
  }
  hb = false;
  // Drift direction: the way the car is rotating (step(+1) steers right: yaw < 0).
  const D = Math.sign(st()[S.yaw]) || -1;
  const goal = (goalDeg * Math.PI) / 180;
  let sum = 0, sum2 = 0, n = 0, maxA = 0, spun = 0, minA = 9;
  const hold = 3;
  for (let i = 0; i < hold / DT; i++) {
    const s = st();
    const A = -s[S.slip] * D; // drift angle, + = tail out
    // Into the turn when the angle is short of the goal, countersteer when it's past it.
    const u = Math.max(-1, Math.min(1, (goal - A) / 0.2 + 0.15));
    thr = 0.75;
    brk = 0;
    step(-D * u);
    if (i * DT > 1) {
      sum += A;
      sum2 += A * A;
      n++;
      maxA = Math.max(maxA, A);
      minA = Math.min(minA, A);
    }
    if (Math.abs(st()[S.slip]) > 1.6) spun = 1;
  }
  const vHold = kmh();
  thr = 0.3;
  let recover = NaN, quiet = 0;
  for (let i = 0; i < 5 / DT; i++) {
    step(0);
    const s = st();
    if (Math.abs(s[S.slip]) > 1.6) spun = 1;
    quiet = Math.abs(s[S.slip]) < 0.1 && Math.abs(s[S.yaw]) < 0.15 ? quiet + DT : 0;
    if (Number.isNaN(recover) && quiet > 0.3) recover = i * DT - 0.3;
  }
  const mean = n ? sum / n : 0;
  const sd = n ? Math.sqrt(Math.max(0, sum2 / n - mean * mean)) : 0;
  return { angleDeg: deg(mean), sdDeg: deg(sd), minDeg: deg(minA), maxDeg: deg(maxA), keep: vHold / Math.max(1, v0), recoverS: Number.isNaN(recover) ? 9 : recover, spun };
}

/** Handbrake at a crawl: the car stops (parks) instead of sliding. */
function hbStop(def: CarDef, v = 15) {
  setup(def, 0, -300);
  getUpTo(v);
  thr = 0;
  brk = 0;
  hb = true;
  const z0 = st()[2];
  let t = 0;
  for (let i = 0; i < 6 / DT && st()[S.speed] > 0.2; i++) {
    step(0);
    t += DT;
  }
  const dist = st()[2] - z0;
  for (let i = 0; i < 120; i++) step(0);
  hb = false;
  return { stopS: t, stopM: dist, creep: Math.abs(st()[S.speed]) };
}

/** Legacy ramp profile (before Dec 2026): t^1.7 climbs, no road grade. */
function legacyRampMesh(x: number, y: number, z: number, yaw: number, L: number, W: number, H: number) {
  const TOP = 0.8, deck = (t: number) => Math.pow(t, 1.7);
  const prof = (zz: number) => {
    const slope = (L - TOP) / 2, a = Math.abs(zz);
    return a <= TOP / 2 ? H : deck(Math.max(0, (L / 2 - a) / slope)) * H;
  };
  const N = 24, c = Math.cos(yaw), s = Math.sin(yaw), pos: number[] = [];
  const put = (px: number, py: number, pz: number) => pos.push(x + px * c + pz * s, y + py, z - px * s + pz * c);
  for (let i = 0; i <= N; i++) {
    const zz = -L / 2 + (i / N) * L, yy = Math.max(0.005, prof(zz));
    put(-W / 2, yy, zz);
    put(W / 2, yy, zz);
    put(-W / 2, -0.2, zz);
    put(W / 2, -0.2, zz);
  }
  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = i * 4, b = (i + 1) * 4;
    idx.push(a, b, a + 1, a + 1, b, b + 1, a, a + 2, b, b, a + 2, b + 2, a + 1, b + 1, a + 3, a + 3, b + 1, b + 3, a + 2, a + 3, b + 2, b + 2, a + 3, b + 3);
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

/** Ramp jump: the full-size ramp centred at z = 0, approached along +z (yaw off-line by `angle`). */
function ramp(def: CarDef, v: number, angle = 0, latOff = 0) {
  const L = 2 * 6.2 + 0.8, W = 3.3, H = 1.35;
  setup(def, latOff - Math.sin(angle) * 700, -Math.cos(angle) * 700, angle);
  const m = legacyRamp ? legacyRampMesh(0, 0.0, 0, 0, L, W, H) : rampCollider({ x: 0, y: 0.0, z: 0, yaw: 0, grade: 0, len: L, width: W, height: H });
  addMesh(m, legacyRamp ? 0 : 0x100);
  // Drive on, holding speed, until well past the landing.
  let air = 0, maxAir = 0, flew = false, landed = false, landPitch = 0, landRoll = 0, airPitch = 0, airRoll = 0;
  let postOff = 0, maxPostOff = 0, bounces = 0, wasOff = false, flip = 0, impact = 0, landZ = 0, maxY = 0, maxRoll = 0, t = 0;
  const h0 = heading();
  let afterLand = 0;
  for (let i = 0; i < 70 / DT; i++) {
    const s = st();
    if (s[2] < -12) {
      hold(v);
      step();
      continue;
    }
    if (s[2] < -8) hold(v);
    else {
      thr = 0.5;
      brk = 0;
    }
    step();
    const c = st()[S.contacts];
    if (process.env.RAMPLOG && i % (process.env.RAMPLOG === '2' ? 1 : 6) === 0) console.error(`t=${(i * DT).toFixed(2)} z=${st()[2].toFixed(2)} y=${st()[1].toFixed(2)} v=${kmh().toFixed(0)} p=${pitchDeg().toFixed(1)} r=${rollDeg().toFixed(1)} c=${c} imp=${st()[S.impact].toFixed(2)} vy=${(process.env.RAMPLOG === '2' ? [0, 1, 2, 3].map((w) => st()[24 + w * 12].toFixed(3) + '/' + st()[24 + w * 12 + 3].toFixed(0)).join(' ') : '')}`);
    maxY = Math.max(maxY, st()[1]);
    maxRoll = Math.max(maxRoll, Math.abs(rollDeg()));
    t += DT;
    // Glancing blows may never fly: stop 6 s after reaching the ramp.
    if (!flew && t > 6) break;
    impact = Math.max(impact, st()[S.impact]);
    if (axes().up[1] < 0.3) flip = 1;
    if (c === 0) {
      air += DT;
      if (air > 0.15) flew = true;
      if (flew && !landed) {
        airPitch = Math.max(airPitch, Math.abs(pitchDeg()));
        airRoll = Math.max(airRoll, Math.abs(rollDeg()));
      }
    } else {
      if (flew && !landed) {
        landed = true;
        landPitch = pitchDeg();
        landRoll = rollDeg();
        landZ = st()[2];
        maxAir = air;
      }
      air = 0;
    }
    if (landed) {
      afterLand += DT;
      if (afterLand < 2) {
        const off = c < 4;
        postOff = off ? postOff + DT : 0;
        maxPostOff = Math.max(maxPostOff, postOff);
        if (off && !wasOff && afterLand > 0.05) bounces++;
        wasOff = off;
      }
    }
    if (landed && afterLand > 3) break;
  }
  return {
    airS: maxAir, dist: landZ, airPitch, airRoll, landPitch, landRoll, bounceS: maxPostOff, bounces, flip, impact, heightM: maxY,
    headingDeg: deg(wrap(heading() - h0)), maxRoll,
  };
}

const f = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : String(v));
const rows: Row[] = [];
const flagsAll: string[] = [];
for (const def of CARS) {
  if (onlyCar && def.id !== onlyCar) continue;
  const t0 = performance.now();
  if (process.env.TRACE) console.error("car", def.id);
  if (process.env.STEPLOG) {
    console.error(JSON.stringify(stepSteer(def, +process.env.STEPLOG)));
    continue;
  }
  if (process.env.RAMPV) {
    console.error(JSON.stringify(ramp(def, +process.env.RAMPV, +(process.env.RAMPA ?? 0) * Math.PI / 180, +(process.env.RAMPX ?? 0))));
    continue;
  }
  const { vmax, t100 } = topSpeed(def);
  const vs = Math.min(80, vmax * 0.85), vl = Math.min(120, vmax * 0.85);
  const ss = stepSteer(def, vs);
  const sl = slalom(def, Math.min(65, vmax * 0.8));
  const lc = laneChange(def, vl);
  const br = braking(def, Math.min(100, vmax * 0.85));
  const b50 = speedBump(def, Math.min(50, vmax * 0.8));
  const b80 = speedBump(def, Math.min(80, vmax * 0.85));
  const kb = kerb(def, Math.min(45, vmax * 0.7));
  const hbt = handbrake(def, Math.min(60, vmax * 0.8));
  const hd = hbDrift(def, Math.min(75, vmax * 0.8));
  const hs = hbStop(def);
  const r60 = ramp(def, Math.min(60, vmax * 0.8));
  const r90 = ramp(def, Math.min(90, vmax * 0.85));
  const r120 = ramp(def, Math.min(120, vmax * 0.9));
  const rAng = ramp(def, Math.min(90, vmax * 0.85), (8 * Math.PI) / 180);
  // One side on the ramp, one off (centre line on its edge), and a 35° hit into its side.
  const rEdge = ramp(def, Math.min(70, vmax * 0.8), 0, 1.65);
  const rSide = ramp(def, Math.min(40, vmax * 0.6), (35 * Math.PI) / 180);
  const row: Row = {
    car: def.id,
    vmax: f(vmax, 0), t100: f(t100),
    step_over: f(ss.overshoot, 2), step_g: f(ss.latG, 2), step_slip: f(ss.slipDeg), step_spin: ss.spun,
    slal_slip: f(sl.slipDeg), slal_spin: sl.spun, slal_sway: f(sl.sway),
    lane_slip: f(lc.slipDeg), lane_spin: lc.spun, lane_settle: f(lc.settle, 2), lane_wobble: lc.wobble,
    brake_m: f(br.dist100), brake_pitch: f(br.pitchDeg), bend_brake_slip: f(br.bendSlipDeg),
    bump50_off: f(b50.offS, 2), bump50_g: f(b50.peakG, 1), bump80_off: f(b80.offS, 2), bump80_pitch: f(b80.pitchDeg), bump80_g: f(b80.peakG, 1),
    kerb_roll: f(kb.rollDeg), kerb_yaw: f(kb.yawKick, 2), kerb_off: f(kb.offS, 2), kerb_flip: kb.flip,
    hb_turn: f(hbt.turnDeg, 0), hb_recover: f(hbt.recoverS, 2), hb_spin: hbt.spun,
    drift_ang: f(hd.angleDeg), drift_sd: f(hd.sdDeg), drift_min: f(hd.minDeg), drift_max: f(hd.maxDeg), drift_keep: f(hd.keep, 2), drift_recover: f(hd.recoverS, 2), drift_spin: hd.spun,
    hbstop_m: f(hs.stopM), hbstop_s: f(hs.stopS, 2),
    r60_air: f(r60.airS, 2), r60_dist: f(r60.dist, 0), r60_landP: f(r60.landPitch), r60_bounce: f(r60.bounceS, 2), r60_flip: r60.flip,
    r90_air: f(r90.airS, 2), r90_dist: f(r90.dist, 0), r90_airP: f(r90.airPitch), r90_landP: f(r90.landPitch), r90_bounce: f(r90.bounceS, 2), r90_hits: r90.bounces, r90_flip: r90.flip,
    r120_dist: f(r120.dist, 0), r120_landP: f(r120.landPitch), r120_bounce: f(r120.bounceS, 2), r120_flip: r120.flip,
    rA_roll: f(rAng.airRoll), rA_landR: f(rAng.landRoll), rA_bounce: f(rAng.bounceS, 2), rA_flip: rAng.flip, rA_head: f(rAng.headingDeg),
    rE_roll: f(rEdge.maxRoll), rE_flip: rEdge.flip, rS_roll: f(rSide.maxRoll), rS_h: f(rSide.heightM, 2), rS_flip: rSide.flip,
    ms: f(performance.now() - t0, 0),
  };
  const flags: string[] = [];
  if (ss.spun || sl.spun || lc.spun) flags.push('spins');
  if (ss.overshoot > 1.6) flags.push('snap oversteer');
  if (lc.wobble >= 2 || lc.settle > 1.5) flags.push('wobble');
  if (ss.yawRate > 0 && ss.latG < 0.55) flags.push('dead');
  if (b80.offS > 0.12 || b80.peakG > 3) flags.push('bump bounce');
  if (kb.flip || kb.offS > 0.3 || kb.yawKick > 0.6) flags.push('kerb harsh');
  if (hbt.spun || hbt.recoverS > 2.5) flags.push('hb no recover');
  if (hd.spun) flags.push('drift spin');
  if (hd.recoverS > 2.5) flags.push('drift no recover');
  if (r60.flip || r90.flip || r120.flip || rAng.flip || rEdge.flip || rSide.flip) flags.push('ramp flip');
  if (r90.bounceS > 0.2 || r120.bounceS > 0.25) flags.push('ramp bounce');
  if (Math.abs(r90.landPitch) > 15 || Math.abs(r120.landPitch) > 20) flags.push('nose landing');
  row.flags = flags.join(', ') || '-';
  if (flags.length) flagsAll.push(`${def.id}: ${row.flags}`);
  rows.push(row);
  console.log(Object.entries(row).map(([k, v]) => `${k}=${v}`).join(' '));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 1));
console.log(`\n${rows.length} cars, ${flagsAll.length} flagged`);
for (const l of flagsAll) console.log('  ' + l);
