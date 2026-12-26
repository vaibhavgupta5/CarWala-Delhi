/**
 * What people do with their hands (no three.js, so it runs headless). A gesture is written down as where the
 * hands are, in the frame of the body (metres; +x its left, +y up, +z in front; a man of size 1), and the
 * shoulder and elbow angles that put them there are solved from that: once for each gesture and build of body,
 * and again every frame only for the few near people whose hands have to meet something (another hand, a
 * counter, a child's hand). `handAt` is the arm of the shader in people.ts, sum for sum.
 */
import { FOLDED, J, NJ, SHIN, THIGH } from './crowdLogic';

/** Shoulder joint (m): x, y. Men's and women's bodies (public/people.bin). */
export const SHOULDER = { man: [0.172, 1.36], woman: [0.158, 1.335] } as const;
/** From the shoulder: down to the elbow, on to the palm; and where the palm is across and in front of the hanging arm. */
const UPPER = 0.3, FORE = 0.335, PALM_X = -0.035, PALM_Z = 0.02;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Where the left palm is (`side` 1; the right one: −1) for these joint angles, into `out`. `stoop`: the back bent forward (rad). */
export function handAt(out: Float32Array, side: 1 | -1, sx: number, sy: number, swing: number, splay: number, bend: number, fold: number, stoop: number) {
  let x = PALM_X, y = -FORE, z = PALM_Z, s = Math.sin(bend), c = Math.cos(bend);
  let y1 = y * c - z * s, z1 = y * s + z * c;
  y = y1 - UPPER;
  // (A sharply bent arm brings the forearm in across the body by itself.)
  const tw = -(Math.max(0, -bend - 0.9) * 0.9 + fold);
  s = Math.sin(tw);
  c = Math.cos(tw);
  z = z1 * c - x * s;
  x = z1 * s + x * c;
  s = Math.sin(swing);
  c = Math.cos(swing);
  y1 = y * c - z * s;
  z1 = y * s + z * c;
  s = Math.sin(splay);
  c = Math.cos(splay);
  y = x * s + y1 * c + sy;
  x = x * c - y1 * s + sx;
  if (stoop) {
    s = Math.sin(stoop);
    c = Math.cos(stoop);
    const up = y - 1;
    y = up * c - z1 * s + 1;
    z1 = up * s + z1 * c;
  }
  out[0] = x * side;
  out[1] = y;
  out[2] = z1;
}

/** Joints of the solver, in its order: left arm, right arm, the fold both share. */
const AT = [J.shL, J.asL, J.elL, J.shR, J.asR, J.elR, J.fold] as const;
const LOW = [-3.1, -0.45, -2.5, -3.1, -0.45, -2.5, -1.6], HIGH = [0.9, 2.2, -0.05, 0.9, 2.2, -0.05, 1.3];
/** An arm at ease: what the elbow goes back to when the hand leaves it a choice. */
const EASE = [-0.5, 0.14, -1.2, -0.5, 0.14, -1.2, 0], PULL = [3e-4, 2e-3, 3e-4, 3e-4, 2e-3, 3e-4, 2e-4];
const N = 7, q = new Float64Array(N), A = new Float64Array(N * (N + 1)), Jac = new Float64Array(6 * N), err = new Float64Array(6), h0 = new Float32Array(3), h1 = new Float32Array(3);

/**
 * Solves the arms that have a target (`l`, `r`: x, y, z in the body's frame) into `o`, starting from what is in it.
 * Gauss-Newton with a weak pull towards EASE; `rounds` 3 is plenty from last frame's angles. Allocates nothing.
 * Returns how far the worse hand is from its target (m).
 */
export function reach(o: Float32Array, l: ArrayLike<number> | null, r: ArrayLike<number> | null, sx: number, sy: number, stoop: number, rounds: number) {
  for (let i = 0; i < N; i++) q[i] = clamp(o[AT[i]], LOW[i], HIGH[i]);
  let worst = 0;
  for (let it = 0; it <= rounds; it++) {
    Jac.fill(0);
    err.fill(0);
    worst = 0;
    for (let a = 0; a < 2; a++) {
      const t = a ? r : l;
      if (!t) continue;
      const side = a ? -1 : 1, b = a * 3;
      handAt(h0, side, sx, sy, q[b], q[b + 1], q[b + 2], q[6], stoop);
      let d2 = 0;
      for (let c = 0; c < 3; c++) {
        err[b + c] = t[c] - h0[c];
        d2 += err[b + c] ** 2;
      }
      worst = Math.max(worst, Math.sqrt(d2));
      if (it === rounds) continue;
      const E = 1e-3;
      for (let k = 0; k < 4; k++) {
        handAt(h1, side, sx, sy, q[b] + (k === 0 ? E : 0), q[b + 1] + (k === 1 ? E : 0), q[b + 2] + (k === 2 ? E : 0), q[6] + (k === 3 ? E : 0), stoop);
        for (let c = 0; c < 3; c++) Jac[(b + c) * N + (k === 3 ? 6 : b + k)] = (h1[c] - h0[c]) / E;
      }
    }
    if (it === rounds) break;
    // Normal equations, with the pull towards ease and a little damping.
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        let s = 0;
        for (let c = 0; c < 6; c++) s += Jac[c * N + i] * Jac[c * N + j];
        A[i * (N + 1) + j] = s + (i === j ? PULL[i] + 1e-3 : 0);
      }
      let s = PULL[i] * (EASE[i] - q[i]);
      for (let c = 0; c < 6; c++) s += Jac[c * N + i] * err[c];
      A[i * (N + 1) + N] = s;
    }
    for (let i = 0; i < N; i++) {
      const p = A[i * (N + 1) + i];
      for (let k = i + 1; k < N; k++) {
        const f = A[k * (N + 1) + i] / p;
        if (f) for (let j = i; j <= N; j++) A[k * (N + 1) + j] -= f * A[i * (N + 1) + j];
      }
    }
    for (let i = N - 1; i >= 0; i--) {
      let s = A[i * (N + 1) + N];
      for (let j = i + 1; j < N; j++) s -= A[i * (N + 1) + j] * A[j * (N + 1) + N];
      A[i * (N + 1) + N] = s / A[i * (N + 1) + i];
    }
    for (let i = 0; i < N; i++) if (i === 6 || (i < 3 ? l : r)) q[i] = clamp(q[i] + clamp(A[i * (N + 1) + N], -0.5, 0.5), LOW[i], HIGH[i]);
  }
  for (let i = 0; i < N; i++) if (i === 6 || (i < 3 ? l : r)) o[AT[i]] = q[i];
  return worst;
}

// ---------------------------------------------------------------------------

type V = readonly [number, number, number];
interface Gesture {
  /** Where the hands are: one place, or two they go between. `l`, `r`: left, right. */
  l?: readonly V[];
  r?: readonly V[];
  /** Straight in angles where no place says it better: [joint, rad]. */
  set?: readonly (readonly [number, number])[];
  /** 0..1 between the two places at t seconds into it (`k`: this person's own offset, rad). */
  mix?: (t: number, k: number) => number;
  /** Nod (+ down) and turn of the head added to where they look; how far the back bends. */
  nod?: (t: number, k: number) => number;
  turn?: (t: number, k: number) => number;
  stoop?: number;
  /** Legs, for those that sit or crouch: hip and knee of the left, then the right (rad). */
  legs?: readonly [number, number, number, number];
  /** What the right hand holds: `phone`, or a cup. */
  phone?: boolean;
  cup?: boolean;
  /** Its hands go to something that moves: solved each frame up close (social.ts says where). */
  live?: boolean;
}

/** There and back about once every `s` seconds, resting at each end. */
const beat = (s: number) => (t: number, k: number) => 0.5 - 0.5 * Math.cos(Math.max(-1, Math.min(1, 1.5 * Math.sin((t * Math.PI * 2) / s + k))) * (Math.PI / 2) + Math.PI / 2);
const swing = (hz: number) => (t: number) => 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * hz);
/** Talking hands: strokes that come in bursts, never quite the same twice. */
const strokes = (t: number, k: number) => clamp(0.45 + 0.42 * Math.sin(t * 4.3 + k) * (0.55 + 0.45 * Math.sin(t * 1.1 + k * 2)) + 0.25 * Math.sin(t * 2.3 + k * 3), 0, 1);
/** Yes: two or three quick dips, then still. */
const nods = (t: number) => (t < 1.1 ? 0.17 * Math.max(0, Math.sin(t * 11.5)) * (1 - t * 0.6) : 0);

/** `mirrored(x, y, z)`: the same place for both hands. */
const both = (...p: V[]) => ({ l: p, r: p.map(([x, y, z]) => [-x, y, z] as V) });

const DEFS = {
  // Standing about.
  hips: { set: [[J.shL, 0.2], [J.shR, 0.2], [J.elL, -1.7], [J.elR, -1.7], [J.asL, 0.6], [J.asR, 0.6]] },
  folded: { set: [] },
  behind: { set: [[J.shL, 0.35], [J.shR, 0.35], [J.elL, -0.9], [J.elR, -0.9], [J.asL, -0.05], [J.asR, -0.05]] },
  watch: { l: [[0.02, 1.17, 0.27]], nod: () => 0.42, turn: () => 0.06 },
  // Talking.
  tell: { r: [[-0.2, 1.06, 0.28], [-0.26, 1.24, 0.36]], mix: strokes, nod: (t, k) => 0.04 * Math.sin(t * 3.1 + k) },
  tell2: { ...both([0.17, 1.05, 0.29], [0.33, 1.19, 0.33]), mix: strokes, nod: (t, k) => 0.05 * Math.sin(t * 2.7 + k) },
  nod: { nod: nods },
  // The Indian yes-I-see.
  wobble: { turn: (t) => (t < 1.5 ? 0.13 * Math.sin(t * 10) * (1 - t / 1.5) : 0), nod: (t) => (t < 1.5 ? 0.05 * Math.sin(t * 5) : 0) },
  no: { r: [[-0.1, 1.2, 0.33], [-0.32, 1.22, 0.33]], mix: swing(1.7), turn: (t) => (t < 1.6 ? 0.3 * Math.sin(t * 9) : 0) },
  laugh: { r: [[-0.06, 1.12, 0.2]], nod: (t) => -0.2 + 0.05 * Math.sin(t * 16), stoop: 0.05 },
  // Greetings.
  namaste: { ...both([0.018, 1.25, 0.2]), nod: (t) => 0.3 * Math.min(1, t * 2), stoop: 0.12 },
  wave: { r: [[-0.42, 1.68, 0.14], [-0.2, 1.74, 0.14]], mix: swing(1.9) },
  shake: { r: [[-0.02, 1.05, 0.42]], live: true },
  hug: { ...both([0.02, 1.25, 0.42]), live: true, turn: () => 0.3 },
  pranam: { ...both([0.08, 0.3, 0.55]), live: true, stoop: 1.15, legs: [-1.25, 1.35, -0.55, 1.15], nod: () => 0.1 },
  bless: { r: [[-0.06, 1.12, 0.42]], live: true, nod: () => 0.3 },
  // At a counter.
  take: { r: [[-0.08, 1.1, 0.42]], live: true },
  cup: { r: [[-0.13, 1.17, 0.27]], cup: true },
  sip: { r: [[-0.13, 1.17, 0.27], [-0.035, 1.46, 0.17]], mix: (t) => clamp(Math.min(t * 1.5, (3 - t) * 1.6), 0, 1), nod: (t) => -0.16 * clamp(Math.min(t * 1.5, (3 - t) * 1.6), 0, 1), cup: true },
  eat: { r: [[-0.12, 1.16, 0.28], [-0.02, 1.48, 0.17]], l: [[0.08, 1.14, 0.27]], mix: beat(3.4), nod: (t) => -0.1 * beat(3.4)(t, 0) },
  toss: { r: [[-0.2, 1.1, 0.2], [-0.3, 1.05, 0.45]], mix: (t) => clamp(t * 3, 0, 1) },
  pour: { r: [[-0.16, 1.38, 0.34]], l: [[0.1, 1.14, 0.34]], nod: () => 0.35 },
  // Phones.
  call: { r: [[-0.125, 1.525, 0.045]], phone: true, nod: (t, k) => 0.06 * Math.sin(t * 1.7 + k), turn: (t, k) => 0.12 * Math.sin(t * 0.6 + k) },
  callTalk: { r: [[-0.125, 1.525, 0.045]], l: [[0.2, 1.05, 0.28], [0.3, 1.2, 0.34]], mix: strokes, phone: true },
  text: { r: [[-0.045, 1.17, 0.27]], l: [[0.05, 1.14, 0.25]], phone: true, nod: () => 0.44 },
  film: { r: [[-0.05, 1.45, 0.38]], l: [[0.05, 1.41, 0.37]], phone: true, nod: () => 0.04 },
  selfie: { r: [[-0.15, 1.6, 0.4]], phone: true, nod: () => -0.1 },
  pose: { r: [[-0.21, 1.42, 0.2]] },
  // To somebody further off.
  point: { set: [[J.shR, -1.42], [J.elR, -0.12], [J.asR, 0.05], [J.shL, 0.02], [J.elL, -0.2], [J.asL, 0.08]] },
  hail: { set: [[J.shR, -1.12], [J.elR, -0.12], [J.asR, 0.42], [J.shL, 0.02], [J.elL, -0.2], [J.asL, 0.08]] },
  fist: { r: [[-0.22, 1.5, 0.3], [-0.2, 1.66, 0.36]], mix: swing(3), nod: () => -0.05 },
  kya: { ...both([0.4, 1.12, 0.3], [0.44, 1.26, 0.34]), mix: swing(1.3), nod: () => -0.08 },
  cheer: { set: [[J.shR, -2.75], [J.elR, -0.35], [J.asR, 0.2], [J.shL, -2.6], [J.elL, -0.5], [J.asL, 0.25]] },
  ears: both([0.098, 1.545, 0.055]),
  shocked: { ...both([0.1, 1.64, 0.1]), nod: () => -0.04 },
  hush: { r: [[-0.01, 1.45, 0.16]] },
  // Crossing: the palm that stops the traffic, to the left or the right.
  stopL: { set: [[J.shL, -0.8], [J.asL, 1.45], [J.elL, -0.12]] },
  stopR: { set: [[J.shR, -0.8], [J.asR, 1.45], [J.elR, -0.12]] },
  // The constable: one side halted, the other waved on.
  halt: { set: [[J.shR, -1.62], [J.elR, -0.1], [J.asR, 0.04], [J.shL, 0.05], [J.elL, -0.2], [J.asL, 0.08]] },
  onward: { l: [[0.4, 1.26, 0.32], [0.14, 1.36, 0.34]], mix: swing(1.1) },
  // Low down.
  sit: { l: [[0.13, 0.94, 0.4]], r: [[-0.13, 0.94, 0.4]], legs: [-1.5, 1.46, -1.42, 1.5], stoop: 0.12 },
  kerb: { l: [[0.1, 0.98, 0.42]], r: [[-0.1, 0.98, 0.42]], legs: [-2.02, 2.1, -1.95, 2.2], stoop: 0.32 },
  sitTell: { set: [[J.shL, -0.35], [J.elL, -0.85], [J.asL, 0.12]], r: [[-0.2, 1.06, 0.3], [-0.26, 1.22, 0.38]], mix: strokes, legs: [-1.5, 1.46, -1.42, 1.5], stoop: 0.08 },
  sitText: { r: [[-0.045, 1.12, 0.27]], l: [[0.05, 1.09, 0.25]], legs: [-1.5, 1.46, -1.42, 1.5], stoop: 0.15, phone: true, nod: () => 0.4 },
  help: { ...both([0.12, 0.6, 0.5]), live: true, stoop: 0.75, legs: [-1.15, 1.3, -0.5, 1.1], nod: () => 0.05 },
  helpUp: { ...both([0.12, 1.02, 0.42]), live: true, stoop: 0.12, nod: () => 0.05 },
  // Down to the window of an auto.
  lean: { set: [[J.shL, 0.15], [J.elL, -1.5], [J.asL, 0.5]], r: [[-0.24, 1.18, 0.42]], stoop: 0.5, nod: () => -0.3 },
  leanTell: { set: [[J.shL, 0.15], [J.elL, -1.5], [J.asL, 0.5]], r: [[-0.16, 1.05, 0.5], [-0.3, 1.16, 0.55]], mix: strokes, stoop: 0.45, nod: () => -0.25 },
  sitCup: { l: [[0.13, 0.94, 0.4]], r: [[-0.12, 1.1, 0.3]], legs: [-1.5, 1.46, -1.42, 1.5], stoop: 0.1, cup: true },
  sitSip: { l: [[0.13, 0.94, 0.4]], r: [[-0.12, 1.1, 0.3], [-0.035, 1.46, 0.2]], legs: [-1.5, 1.46, -1.42, 1.5], stoop: 0.1, mix: (t) => clamp(Math.min(t * 1.5, (3 - t) * 1.6), 0, 1), nod: (t) => -0.16 * clamp(Math.min(t * 1.5, (3 - t) * 1.6), 0, 1), cup: true },
  // A small hand in a big one: the child's arm, the grown-up's.
  held: { live: true },
} satisfies Record<string, Gesture>;

export type GestureName = keyof typeof DEFS;
export const NAMES = ['none', ...Object.keys(DEFS)] as ('none' | GestureName)[];
/** Gesture numbers (0: none), as people carry them. */
export const G = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<'none' | GestureName, number>;
export const GESTURES: readonly (Gesture | null)[] = [null, ...(Object.values(DEFS) as Gesture[])];

/** Arm angles of a gesture's one or two places, solved the first time somebody makes it: [woman 0/1][gesture]. */
const solved: (Float32Array[] | undefined)[][] = [[], []];
const STARTS = [[-0.6, -1.3], [-1.3, -1.6], [-0.2, -1.9], [-1.9, -1]] as const, tryOut = new Float32Array(NJ);
function keys(g: number, woman: boolean) {
  const had = solved[+woman][g];
  if (had) return had;
  const d = GESTURES[g]!, [sx, sy] = woman ? SHOULDER.woman : SHOULDER.man, out: Float32Array[] = [];
  for (let i = 0; i < Math.max(d.l?.length ?? 0, d.r?.length ?? 0, 1); i++) {
    const o = new Float32Array(NJ), at = (v?: readonly V[]) => v && [v[Math.min(i, v.length - 1)][0] * (woman ? 0.94 : 1), v[Math.min(i, v.length - 1)][1] - (woman ? 0.02 : 0), v[Math.min(i, v.length - 1)][2]];
    const l = at(d.l) ?? null, r = at(d.r) ?? null;
    // (From a few ways of holding the arm: one start alone can end up with the elbow somewhere no elbow goes.)
    let best = Infinity;
    if (l || r) for (const [sh, el] of STARTS) {
      tryOut[J.shL] = tryOut[J.shR] = sh;
      tryOut[J.elL] = tryOut[J.elR] = el;
      tryOut[J.asL] = tryOut[J.asR] = 0.15;
      tryOut[J.fold] = 0;
      const off = reach(tryOut, l, r, sx, sy, d.stoop ?? 0, 25), cost = off * 8 + Math.abs(tryOut[J.asL] - 0.15) * +!!l + Math.abs(tryOut[J.asR] - 0.15) * +!!r + Math.abs(tryOut[J.fold]) * 0.15;
      if (cost < best) {
        best = cost;
        o.set(tryOut);
      }
    }
    out.push(o);
  }
  return (solved[+woman][g] = out);
}

/** How well a gesture's places are reached (m), for the checks. */
export function misses(g: number, woman: boolean) {
  const d = GESTURES[g]!, [sx, sy] = woman ? SHOULDER.woman : SHOULDER.man, k = keys(g, woman), out = new Float32Array(3);
  let worst = 0;
  k.forEach((o, i) => {
    for (const [v, side, a] of [[d.l, 1, 0], [d.r, -1, 1]] as const) {
      if (!v) continue;
      const t = v[Math.min(i, v.length - 1)];
      handAt(out, side, sx, sy, o[AT[a * 3]], o[AT[a * 3 + 1]], o[AT[a * 3 + 2]], o[J.fold], d.stoop ?? 0);
      worst = Math.max(worst, Math.hypot(out[0] - t[0] * (woman ? 0.94 : 1), out[1] - t[1] + (woman ? 0.02 : 0), out[2] - t[2]));
    }
  });
  return worst;
}

/** Puts the gesture's arms, head and legs into `o`, over whatever the walk put there. `t`: seconds since it began; `k`: this person's own offset. */
export function gesturePose(o: Float32Array, g: number, woman: boolean, t: number, k: number) {
  const d = GESTURES[g];
  if (!d) return;
  if (g === G.folded) for (const [i, v] of woman ? FOLDED.woman : FOLDED.man) o[i] = v;
  else if (d.set) for (let i = 0; i < d.set.length; i++) o[d.set[i][0]] = d.set[i][1];
  if (d.l || d.r) {
    const K = keys(g, woman), a = K[0], b = K[K.length - 1], m = d.mix ? d.mix(t, k) : 0;
    for (let i = 0; i < 7; i++) {
      if (i < 3 ? !d.l : i < 6 && !d.r) continue;
      const j = AT[i];
      o[j] = a[j] + (b[j] - a[j]) * m;
    }
  }
  if (d.nod) o[J.headP] += d.nod(t, k);
  if (d.turn) o[J.headY] += d.turn(t, k);
  if (d.legs) {
    o[J.hipL] = d.legs[0];
    o[J.kneeL] = d.legs[1];
    o[J.hipR] = d.legs[2];
    o[J.kneeR] = d.legs[3];
    o[J.lsL] = o[J.lsR] = 0.1;
  }
}

/** How far the feet are below and in front of the hips with these legs (m, size 1): `out` y ≥ 0, z. The lower foot carries them. */
export function footing(j: ArrayLike<number>, out: Float32Array) {
  const yl = THIGH * Math.cos(j[J.hipL]) + SHIN * Math.cos(j[J.hipL] + j[J.kneeL]), yr = THIGH * Math.cos(j[J.hipR]) + SHIN * Math.cos(j[J.hipR] + j[J.kneeR]);
  const zl = -THIGH * Math.sin(j[J.hipL]) - SHIN * Math.sin(j[J.hipL] + j[J.kneeL]), zr = -THIGH * Math.sin(j[J.hipR]) - SHIN * Math.sin(j[J.hipR] + j[J.kneeR]);
  out[0] = Math.max(yl, yr);
  out[1] = yl > yr + 0.02 ? zl : yr > yl + 0.02 ? zr : (zl + zr) / 2;
}
