/**
 * Headless checks for the crowd's logic (src/city/crowdLogic.ts).
 *
 * Run: node scripts/crowd-check.ts
 *
 * 1. Foot slip: walks people of different sizes at different speeds through the
 *    real walk cycle with forward kinematics of the leg (hip → knee → sole) and
 *    measures how fast the planted foot moves over the ground, as a share of
 *    walking speed (0% = planted). The old cycle (fixed stride, phase 4.2 rad/m)
 *    is measured the same way for comparison.
 * 2. Line of sight: a building between camera and person hides them.
 * 3. Street fights: 30 minutes of game time through the director: how many, how
 *    far apart, never two at once, none at night or in the rain.
 * 4. Break-up: which car moves and horn blasts scatter a fight.
 */
import { FightDirector, FIGHT_GAP, J, LEG, NJ, SHIN, THIGH, lineBlocked, nextBeat, phaseRate, runBlend, stanceShare, threatens, walkPose } from '../src/city/crowdLogic.ts';

let fails = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

// 1. Foot slip.
const footZ = (hip: number, knee: number) => -THIGH * Math.sin(hip) - SHIN * Math.sin(hip + knee);
const footY = (hip: number, knee: number) => -THIGH * Math.cos(hip) - SHIN * Math.cos(hip + knee);
function slip(v: number, size: number, short: number, cycle: 'new' | 'old') {
  const L = LEG * size, dt = 1 / 240;
  const o = new Float32Array(NJ);
  let phase = 0, body = 0, prev: number[] | null = null, sum = 0, n = 0, dip = 0;
  for (let t = 0; t < 6; t += dt) {
    let bob = 0;
    if (cycle === 'new') {
      const run = runBlend(v);
      bob = walkPose(o, phase, v, L, short, run, false);
      phase += phaseRate(v, L, short, run, size) * dt;
    } else {
      const run = v > 3, A = run ? 0.75 : 0.45;
      for (const [side, hip, knee] of [[0, J.hipL, J.kneeL], [1, J.hipR, J.kneeR]] as const) {
        const ph = phase + side * Math.PI;
        o[hip] = -A * Math.sin(ph);
        o[knee] = 0.06 + (run ? 1.6 : 0.85) * Math.max(0, Math.cos(ph)) ** 1.5;
      }
      bob = Math.abs(Math.sin(phase)) * (run ? 0.07 : 0.03);
      phase += v * dt * 4.2;
    }
    body += v * dt;
    // World feet (scaled by size, as the model is); the lower one carries the weight.
    const feet = [0, 1].map((s) => {
      const hip = o[s ? J.hipR : J.hipL], knee = o[s ? J.kneeR : J.kneeL];
      return { z: body + footZ(hip, knee) * size, y: L + bob + footY(hip, knee) * size };
    });
    const k = feet[0].y < feet[1].y ? 0 : 1;
    // The foot the cycle says is planted must be the lower one (else the swinging one scuffs the ground).
    if (cycle === 'new') {
      const beta = stanceShare(runBlend(v)) * 2 * Math.PI;
      for (const s of [0, 1]) {
        const u = (((phase + s * Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (u < beta) dip = Math.max(dip, feet[s].y - feet[1 - s].y);
      }
    }
    // Slip of whichever foot is on the ground (lowest, within 3 cm of it; none in a running stride's flight).
    if (prev && prev[0] === k && t > 1 && feet[k].y < 0.025) {
      sum += Math.abs(feet[k].z - prev[1]) / dt;
      n++;
    }
    prev = [k, feet[k].z];
  }
  maxDip = Math.max(maxDip, dip);
  return sum / n / v;
}
let maxDip = 0;
console.log('\nFoot slip of the planted foot (share of walking speed):');
console.log('  who            speed   old    new');
const cases: [string, number, number, number][] = [
  ['adult walk', 1.3, 1, 1], ['adult brisk', 1.6, 1, 1], ['adult jog', 3.2, 1, 1], ['adult run', 4.5, 1, 1],
  ['child walk', 1.2, 0.66, 1], ['old (stick)', 0.7, 0.96, 0.85], ['saree walk', 1.1, 0.93, 0.85],
];
let worst = 0, oldSum = 0, newSum = 0;
for (const [who, v, size, short] of cases) {
  const a = slip(v, size, short, 'old'), b = slip(v, size, short, 'new');
  worst = Math.max(worst, b);
  oldSum += a;
  newSum += b;
  console.log(`  ${who.padEnd(14)} ${v.toFixed(1)}   ${(a * 100).toFixed(0).padStart(3)}%  ${(b * 100).toFixed(0).padStart(3)}%`);
}
console.log(`  mean           old ${((oldSum / cases.length) * 100).toFixed(0)}%, new ${((newSum / cases.length) * 100).toFixed(0)}%`);
check(maxDip < 0.015, `swinging foot never dips below the planted one (worst ${(maxDip * 100).toFixed(1)} cm)`);
check(worst < 0.12, `planted foot slips under 12% of walking speed in every case (worst ${(worst * 100).toFixed(1)}%)`);

// 2. Line of sight.
const box = (x: number, z: number) => x > 10 && x < 20 && z > -5 && z < 5;
check(lineBlocked(0, 0, 40, 0, box), 'a building between camera and person hides them');
check(!lineBlocked(0, 0, 40, 20, box), 'a clear line does not');
check(!lineBlocked(0, 0, 9, 0, box), 'someone in front of the building is visible');

// 3. Fight director over 30 minutes.
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const dir = new FightDirector(rnd);
const dt = 1 / 30;
let active = 0, endAt = 0, last = -1e9, minGap = Infinity, count = 0, overlap = false, night = 0;
const starts: number[] = [];
for (let t = 0; t < 1800; t += dt) {
  if (active && t >= endAt) {
    active = 0;
    dir.ended();
    last = t;
  }
  const hours = 18;
  if (dir.tick(dt, { hours, rain: false, active })) {
    if (active) overlap = true;
    // A third of the time nobody suitable is in view.
    if (rnd() < 0.33) {
      dir.none();
      continue;
    }
    minGap = Math.min(minGap, t - last);
    active = 1;
    count++;
    starts.push(t);
    endAt = t + 12 + rnd() * 8;
    dir.started();
  }
}
for (let t = 0; t < 600; t += dt) if (new FightDirector(rnd).tick(dt, { hours: 3, rain: false, active: 0 })) night++;
const gaps = starts.slice(1).map((s, i) => s - starts[i]);
console.log(`\nStreet fights in 30 min: ${count}, start to start ${Math.min(...gaps).toFixed(0)}–${Math.max(...gaps).toFixed(0)} s (mean ${(gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(0)} s)`);
check(count >= 8 && count <= 20, 'occasional: roughly one every two minutes');
check(!overlap, 'never two at once');
check(minGap >= FIGHT_GAP[0], `at least ${FIGHT_GAP[0]} s between one ending and the next (min ${minGap.toFixed(0)} s)`);
check(night === 0, 'none at 3 am');
let wet = false;
const rd = new FightDirector(rnd);
for (let t = 0; t < 900; t += dt) if (rd.tick(dt, { hours: 12, rain: true, active: 0 })) wet = true;
check(!wet, 'none in the rain');

// Beats: the face-off has no punches, the brawl has some of each.
const seen = { 1: new Set<string>(), 2: new Set<string>() };
for (let i = 0; i < 400; i++) {
  seen[1].add(nextBeat(1, rnd).kind);
  seen[2].add(nextBeat(2, rnd).kind);
}
check(!seen[1].has('punch') && seen[1].has('shove'), 'face-off: shoves and pointing, no punches');
check(seen[2].has('punch') && seen[2].has('shove') && seen[2].has('swing'), 'brawl: punches, shoves and wild swings');

// 4. Break-up.
const car = (x: number, z: number, vx: number, vz: number) => ({ x, z, vx, vz });
check(threatens(0, 0, car(0, -12, 0, 10), 9, 0, 0), 'car driving at them from 12 m scatters them');
check(threatens(0, 0, car(0, -24, 0, 15), 9, 0, 0), 'car bearing down fast from 24 m scatters them');
check(!threatens(0, 0, car(0, -12, 0, -10), 9, 0, 0), 'car driving away does not');
check(!threatens(0, 0, car(0, -10, 0, 0), 9, 0, 0), 'car parked 10 m away does not');
check(!threatens(0, 0, car(15, -20, 0, 12), 9, 0, 0), 'car passing 15 m to the side does not');
check(threatens(0, 0, car(15, -20, 0, 0), 0.1, 15, -20), 'a horn blast from 25 m does');
check(threatens(0, 0, car(60, 0, 0, 0), 0.1, 60, 0), 'a horn 60 m away does (fights start 20–70 m off)');
check(!threatens(0, 0, car(90, 0, 0, 0), 0.1, 90, 0), 'a horn 90 m away does not');
check(!threatens(0, 0, car(15, -20, 0, 0), 2, 15, -20), 'nor one sounded two seconds ago');

console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
if (fails) process.exit(1);
