/**
 * Drives traffic through the real path and speed code (src/city/trafficPath.ts) and measures how
 * smooth it is, against the old way (centre-line polyline + lane offset, eased toward it 50% a
 * frame, heading eased 25% a frame, speed stepped toward a target).
 *
 * Run: node scripts/traffic-smooth.ts
 *
 * 1. A car at 9 m/s, 2.5 m either side of the centre line, takes a right-angle junction, then a
 *    kinked road (polyline corners of 25° every 12 m), hopping between roads as the game does.
 *    Reports the biggest jump (change in the distance moved from one frame to the next), how far
 *    its drawn speed strays from 9 m/s, the peak heading rate, and the biggest sideways slip
 *    (motion not along the heading).
 * 2. Speed (IDM): a car at 13 m/s comes up on a queue standing 70 m ahead; a car following one
 *    that brakes hard; a junction that is taken 12 m before the car gets there. Peak braking,
 *    closest gap, and whether it ever stopped dead from speed in one frame.
 * 3. A U-turn: start and end match the lanes, heading turns smoothly.
 */
import { advance, approach, drawnAt, idm, junctionWindow, newPose, smoothAt, speedStep, turnSpeed, uturnAt, wrap, type Idm, type Legs, type Line } from '../src/city/trafficPath.ts';

const DT = 1 / 60;
let fails = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '  ok ' : ' FAIL'} ${msg}`);
  if (!ok) fails++;
};

function line(pts: [number, number][]): Line {
  const n = pts.length, xs = new Float32Array(n), zs = new Float32Array(n), ys = new Float32Array(n), cum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = pts[i][0];
    zs[i] = pts[i][1];
    if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  }
  return { xs, zs, ys, cum, len: cum[n - 1] };
}

// ---- 1. Route: east 60 m, junction, north 50 m, then a kinked road of 25° corners every 12 m.
const e1 = line([[0, 0], [60, 0]]);
const e2 = line([[60, 0], [60, 50]]);
const kinks: [number, number][] = [[60, 50]];
{
  let x = 60, z = 50, h = Math.PI / 2;
  for (let i = 0; i < 6; i++) {
    h += (i % 2 ? -1 : 1) * (25 * Math.PI) / 180;
    x += Math.cos(h) * 12;
    z += Math.sin(h) * 12;
    kinks.push([x, z]);
  }
}
const e3 = line(kinks);
const e4 = line([kinks[kinks.length - 1], [kinks[kinks.length - 1][0], kinks[kinks.length - 1][1] + 60]]);
const route = [e1, e2, e3, e4];
const HW = 7;

interface Stats { maxJump: number; maxSpeedErr: number; maxYawRate: number; maxSlip: number }
function measure(frames: { x: number; z: number; yaw: number }[], v: number): Stats {
  let maxJump = 0, maxSpeedErr = 0, maxYawRate = 0, maxSlip = 0, last = v * DT;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i];
    const dx = b.x - a.x, dz = b.z - a.z, step = Math.hypot(dx, dz);
    if (i > 1) maxJump = Math.max(maxJump, Math.abs(step - last));
    last = step;
    maxSpeedErr = Math.max(maxSpeedErr, Math.abs(step / DT - v));
    maxYawRate = Math.max(maxYawRate, Math.abs(wrap(b.yaw - a.yaw)) / DT);
    if (step > 1e-4) {
      // Angle between where it moved and where it points.
      const slip = Math.abs(wrap(Math.atan2(dx, dz) - b.yaw));
      maxSlip = Math.max(maxSlip, slip);
    }
  }
  return { maxJump, maxSpeedErr, maxYawRate: (maxYawRate * 180) / Math.PI, maxSlip: (maxSlip * 180) / Math.PI };
}

/** New: legs + smoothing window, hops as in Traffic.update. */
function driveNew(v: number, lat: number) {
  const out: { x: number; z: number; yaw: number }[] = [];
  const p = newPose();
  let cur = 0, s = 0, r0 = 0;
  let r1 = junctionWindow(HW, HW, route[0].len, route[1].len);
  const legs: Legs = { l0: null, d0: 1, l1: route[0], d1: 1, l2: route[1], d2: 1 };
  let k = 1, curv = 0;
  for (let f = 0; f < 60 * 40; f++) {
    s += advance(v * DT, k, lat, curv);
    if (s > legs.l1.len) {
      if (cur + 1 >= route.length - 1) break;
      s -= legs.l1.len;
      cur++;
      legs.l0 = route[cur - 1];
      legs.l1 = route[cur];
      legs.l2 = route[cur + 1] ?? null;
      r0 = r1;
      r1 = legs.l2 ? Math.min(junctionWindow(HW, HW, legs.l1.len, legs.l2.len), Math.max(0, legs.l1.len * 0.9 - r0)) : 0;
    }
    curv = drawnAt(legs, s, r0, r1, p);
    k = p.k;
    // Left of travel is (tz, −tx).
    out.push({ x: p.x + p.tz * lat, z: p.z - p.tx * lat, yaw: Math.atan2(p.tx, p.tz) });
  }
  return out;
}

/** Old: polyline + offset perpendicular to the segment, eased 50% (position) and 25% (yaw) a frame. */
function driveOld(v: number, lat: number) {
  const out: { x: number; z: number; yaw: number }[] = [];
  let cur = 0, s = 0, x = 0, z = 0, yaw = 0, first = true;
  for (let f = 0; f < 60 * 40; f++) {
    s += v * DT;
    if (s > route[cur].len) {
      if (cur + 1 >= route.length - 1) break;
      s -= route[cur].len;
      cur++;
    }
    const l = route[cur];
    let i = 0;
    while (i < l.cum.length - 2 && l.cum[i + 1] < s) i++;
    const seg = l.cum[i + 1] - l.cum[i], t = (s - l.cum[i]) / seg;
    const dx = (l.xs[i + 1] - l.xs[i]) / seg, dz = (l.zs[i + 1] - l.zs[i]) / seg;
    const tx = l.xs[i] + dx * seg * t + dz * lat, tz = l.zs[i] + dz * seg * t - dx * lat, ty = Math.atan2(dx, dz);
    if (first) {
      x = tx; z = tz; yaw = ty; first = false;
    } else {
      x += (tx - x) * 0.5;
      z += (tz - z) * 0.5;
      yaw += wrap(ty - yaw) * 0.25;
    }
    out.push({ x, z, yaw });
  }
  return out;
}

console.log('1. Path: 9 m/s, 2.5 m off centre, right-angle junction then 25° kinks');
// The junction turns to the car's right (east to north in our x-west frame): the right lane is the inside.
for (const lat of [2.5, -2.5]) {
  const n = measure(driveNew(9, lat), 9), o = measure(driveOld(9, lat), 9);
  const row = (t: string, r: Stats) =>
    console.log(`   ${t}: jump ${r.maxJump.toFixed(3)} m, speed off by ${r.maxSpeedErr.toFixed(2)} m/s, yaw rate ${r.maxYawRate.toFixed(0)}°/s, slip ${r.maxSlip.toFixed(1)}°`);
  console.log(`   ${lat > 0 ? 'outside (left) lane' : 'inside (right) lane'}`);
  row('  new', n);
  row('  old', o);
  check(n.maxJump < 0.01, `no position jumps (step changes by ${n.maxJump.toFixed(4)} m between frames; it moves 0.15 m a frame)`);
  check(n.maxSpeedErr < 0.6, `keeps its speed round corners (within ${n.maxSpeedErr.toFixed(2)} m/s)`);
  check(n.maxYawRate < 140, `heading turns smoothly (peak ${n.maxYawRate.toFixed(0)}°/s)`);
  check(n.maxSlip < 2, `moves where it points (slip ${n.maxSlip.toFixed(2)}°)`);
}

// Window sanity: a right-angle on a 9 m window cuts the corner by 0.35·r and turns on a ~6.4 m radius.
{
  const legs: Legs = { l0: null, d0: 1, l1: e1, d1: 1, l2: e2, d2: 1 };
  const p = smoothAt(legs, 60, 9, newPose());
  const cut = Math.hypot(p.x - 60, p.z - 0);
  check(Math.abs(cut - 9 * 0.3536) < 0.05, `90° junction apex sits ${cut.toFixed(2)} m inside the corner (0.354·r)`);
  const v90 = turnSpeed(0, 9, 2.8, 13), v0 = turnSpeed(1, 9, 2.8, 13), v45 = turnSpeed(Math.SQRT1_2, 9, 2.8, 13);
  console.log(`   turn speeds on a 9 m window: straight ${v0.toFixed(1)}, 45° ${v45.toFixed(1)}, 90° ${v90.toFixed(1)} m/s`);
  check(v0 === 13 && v90 > 3.5 && v90 < 5.5 && v45 > v90, 'turn speed falls with turn angle');
}

// ---- 2. Speed.
console.log('2. Speed (IDM)');
const car: Idm = { a: 2.6, b: 7 * 0.45, bMax: 7 * 1.3, T: 1.3, s0: 1.8 };
function follow(leader: (t: number) => { x: number; v: number }, x0: number, v0: number, want: number, p: Idm, len = 4.4) {
  let x = x0, v = v0, minGap = Infinity, maxDec = 0, dead = false;
  for (let f = 0; f < 60 * 30; f++) {
    const t = f * DT, L = leader(t);
    const gap = L.x - x - len;
    const a = idm(v, want, gap, L.v, p);
    const nv = Math.max(0, v + a * DT);
    if (v > 3 && nv === 0) dead = true;
    maxDec = Math.max(maxDec, (v - nv) / DT);
    v = nv;
    x += v * DT;
    minGap = Math.min(minGap, gap);
  }
  return { minGap, maxDec, dead, x, v };
}
{
  const r = follow(() => ({ x: 70, v: 0 }), 0, 13, 13, car);
  console.log(`   queue 70 m ahead from 13 m/s: peak braking ${r.maxDec.toFixed(1)} m/s², stops ${r.minGap.toFixed(1)} m short`);
  check(r.maxDec < car.bMax + 1e-6 && r.minGap > 1 && !r.dead, 'stops smoothly short of the queue');
  const o = { x: 0 };
  // Leader at 13 m/s brakes at 6 m/s² from t = 3 s.
  const lead = (t: number) => {
    const v = t < 3 ? 13 : Math.max(0, 13 - 6 * (t - 3));
    const tb = Math.min(Math.max(0, t - 3), 13 / 6);
    const x = t < 3 ? 30 + 13 * t : 30 + 39 + 13 * tb - 3 * tb * tb;
    return { x, v };
  };
  const r2 = follow(lead, o.x, 13, 13, car);
  console.log(`   leader brakes hard: closest gap ${r2.minGap.toFixed(2)} m, peak braking ${r2.maxDec.toFixed(1)} m/s²`);
  check(r2.minGap > 0.5 && !r2.dead, 'no collision, no dead stop');
  // Junction taken when the car is 12 m from the stop line at 13 m/s: it brakes as hard as it may.
  const r3 = follow(() => ({ x: 12 + 4.4, v: 0 }), 0, 13, 13, car);
  console.log(`   stop line 12 m ahead at 13 m/s: peak braking ${r3.maxDec.toFixed(1)} m/s², gap ${r3.minGap.toFixed(2)} m`);
  check(!r3.dead && r3.maxDec <= car.bMax + 1e-6, 'emergency stop stays within the brakes (no one-frame halt)');
  // Turn ahead: approach() caps the speed from far enough out (speedStep, as in Traffic).
  const vt = 4.2, b = car.b;
  let v = 13, worst = 0, d = 80;
  while (d > 0) {
    const nv = speedStep(v, 13, approach(vt, d, b), 200, 13, car, DT);
    worst = Math.max(worst, (v - nv) / DT);
    v = nv;
    d -= v * DT;
  }
  console.log(`   90° turn 80 m ahead: arrives at ${v.toFixed(1)} m/s (turn speed ${vt}), peak braking ${worst.toFixed(1)} m/s²`);
  check(v < vt + 1.2 && worst < car.bMax, 'slows into the turn in time');
}

// ---- 3. U-turn.
console.log('3. U-turn');
{
  const p = newPose();
  const lat = 2.2, R = 2.2;
  uturnAt(0, 0, 0, 1, lat, R, 0, p);
  const start = { x: p.x, z: p.z, tz: p.tz };
  uturnAt(0, 0, 0, 1, lat, R, Math.PI, p);
  // Left of +z travel is +x here; after turning back the left lane is at −x.
  check(Math.abs(start.x - lat) < 1e-6 && start.tz > 0.999, 'starts in the left lane heading on');
  check(Math.abs(p.x - (lat - 2 * R)) < 1e-6 && p.tz < -0.999, `ends ${(lat - 2 * R).toFixed(1)} m across, heading back`);
  let prev = 0, maxStep = 0;
  for (let th = 0; th <= Math.PI; th += 2.5 * DT / R) {
    uturnAt(0, 0, 0, 1, lat, R, th, p);
    const yaw = Math.atan2(p.tx, p.tz);
    if (th > 0) maxStep = Math.max(maxStep, Math.abs(wrap(yaw - prev)));
    prev = yaw;
  }
  check((maxStep / DT) * (180 / Math.PI) < 70, `heading turns at ${((maxStep / DT) * 180 / Math.PI).toFixed(0)}°/s at 2.5 m/s`);
}

console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
if (fails) process.exitCode = 1;
