/** Fittings most cars share: cabin, mirrors, handles, wipers, underbody. Coordinates as in engine.ts. */
import type { Car } from './parts.ts';
import type { V3 } from './engine.ts';

export interface Cabin {
  /** Floor height, and hip height of the front seats. */
  floor: number;
  hip: number;
  /** Seat base centres (s) per row, seat half-spacing, seat width and back height. */
  rows: number[];
  x: number;
  w?: number;
  back?: number;
  /** Rear edge of the dashboard (s), its top and how far forward it runs. */
  dash: { s: number; y: number; to: number };
  /** Half-width of the cabin at hip height. */
  half: number;
  steer: V3;
  steerR?: number;
  headrests?: boolean;
}

/** Seats, dashboard, wheel, console, floor. */
export function cabin(c: Car, o: Cabin) {
  const w = o.w ?? 0.44, back = o.back ?? 0.58, s1 = Math.max(...o.rows) + 0.55;
  c.box('under', o.half * 2, 0.03, s1 - o.dash.to, [0, o.floor, (s1 + o.dash.to) / 2], { r: 0, single: true });
  o.rows.forEach((s, i) => {
    const bench = i > 0;
    for (const x of bench ? [0] : [o.x]) {
      const W = bench ? o.half * 1.75 : w, k = { single: bench };
      c.box('seat', W, 0.15, 0.5, [x, o.hip - 0.1, s - 0.05], { r: 0.05, seg: 3, rot: [-0.12, 0, 0], ...k });
      c.box('seat', W * 0.96, back, 0.13, [x, o.hip + back * 0.42, s + 0.24], { r: 0.055, seg: 3, rot: [-0.3, 0, 0], ...k });
    }
    if (o.headrests !== false) c.box('seat', w * 0.5, 0.15, 0.09, [o.x, o.hip + back * 0.98, s + 0.36], { r: 0.035, seg: 3, rot: [-0.2, 0, 0] });
  });
  const d = o.dash, len = d.s - d.to;
  c.box('dash', o.half * 2 - 0.02, 0.2, len, [0, d.y - 0.1, (d.s + d.to) / 2], { r: 0.05, seg: 3, single: true });
  c.box('dash', o.half * 2 - 0.02, 0.26, len * 0.7, [0, d.y - 0.28, d.s - len * 0.4], { r: 0.04, single: true });
  c.box('dash', 0.2, d.y - o.floor - 0.18, 0.3, [0, (d.y + o.floor) / 2 - 0.08, d.s - 0.02], { r: 0.03, single: true });
  // Instrument hood ahead of the driver, wheel and column.
  const [x, y, s] = o.steer, r = o.steerR ?? 0.18;
  c.box('dash', 0.36, 0.1, 0.16, [x, d.y + 0.01, d.s - 0.12], { r: 0.04, seg: 3, single: true });
  const n: V3 = [0, 0.4, 0.92], u: V3 = [0, 0.92, -0.4];
  const at = (a: number, q: number): V3 => [x + Math.cos(a) * q, y + Math.sin(a) * q * u[1], s + Math.sin(a) * q * u[2]];
  c.tube('dash', Array.from({ length: 16 }, (_, i) => at((i / 16) * Math.PI * 2, r)), 0.014, { closed: true, n: 40, seg: 7, single: true });
  for (const a of [0, Math.PI, -Math.PI / 2]) c.rod('dash', at(a, 0.03), at(a, r), 0.012, { seg: 6, single: true });
  c.ball('dash', 0.055, 0.05, 0.03, [x, y, s], { single: true, look: n });
  c.rod('dash', [x, y, s], [x, y - 0.12, s - 0.3], 0.03, { seg: 8, single: true });
  // Rear-view mirror is left to the spec (it hangs from the screen).
}

/** Door mirror: a shell on a foot, glass facing back. `p` is the shell's centre. */
export function doorMirror(c: Car, p: V3, o: { w?: number; h?: number; d?: number; shell?: string; foot?: V3; footR?: number; repeater?: boolean } = {}) {
  const w = o.w ?? 0.19, h = o.h ?? 0.13, d = o.d ?? 0.1, shell = o.shell ?? 'paint';
  c.box(shell, w, h, d, p, { r: Math.min(h, d) * 0.42, seg: 4, rot: [0.08, -0.12, 0] });
  c.box('housing', w * 0.9, h * 0.84, 0.012, [p[0], p[1], p[2] + d / 2 - 0.003], { r: 0.005, rot: [0.02, -0.12, 0] });
  c.box('mirror', w * 0.8, h * 0.72, 0.006, [p[0], p[1], p[2] + d / 2 + 0.004], { r: 0.002, rot: [0.02, -0.12, 0] });
  if (o.foot) c.rod('trim', [p[0] - w * 0.35, p[1] - h * 0.3, p[2]], o.foot, o.footR ?? 0.024, { seg: 10 });
  if (o.repeater) c.box('ind', w * 0.62, 0.014, 0.02, [p[0] + w * 0.12, p[1] - 0.004, p[2] - d / 2 + 0.004], { r: 0.005, rot: [0, -0.2, 0] });
}

/** Pull handle: a bar standing off the door over a scooped cup. */
export function pull(c: Car, s: number, y: number, o: { w?: number; h?: number; region?: string; only?: string } = {}) {
  const w = o.w ?? 0.2, h = o.h ?? 0.03, a = c.hit('side', s, y, o.only);
  if (!a) return;
  const r = o.region ?? 'paint';
  c.ball('gap', 0.004, h * 1.05, w * 0.3, [a.p[0], y, s - w * 0.06], { seg: 14 });
  c.box(r, 0.018, h, w, [a.p[0] + 0.03, y, s], { r: 0.008, seg: 3, rot: [0, 0, Math.atan2(a.n[1], a.n[0])] });
  for (const k of [-1, 1]) c.box(r, 0.035, h * 0.9, 0.034, [a.p[0] + 0.012, y, s + k * (w / 2 - 0.018)], { r: 0.008 });
}

/** Flap handle: a flush black (or painted) plate with a finger recess, as on older cars. */
export function flap(c: Car, s: number, y: number, o: { w?: number; h?: number; region?: string } = {}) {
  const w = o.w ?? 0.13, h = o.h ?? 0.055, a = c.hit('side', s, y);
  if (!a) return;
  const t: V3 = [0, 0, Math.atan2(a.n[1], a.n[0])];
  c.box(o.region ?? 'trim', 0.02, h, w, [a.p[0] - 0.002, y, s], { r: 0.007, rot: t });
  c.box('gap', 0.01, h * 0.42, w * 0.78, [a.p[0] + 0.0045, y - h * 0.12, s], { r: 0.003, rot: t });
  c.box(o.region ?? 'trim', 0.01, h * 0.34, w * 0.8, [a.p[0] + 0.009, y + h * 0.18, s], { r: 0.003, rot: t });
}

/** Wiper from its pivot to its blade, laid on the screen (points are [x, y] in the front or rear view; x may be negative). */
export function wiper(c: Car, view: 'front' | 'rear', pivot: [number, number], tip: [number, number], o: { arm?: number; only?: string } = {}) {
  const sg = view === 'front' ? -1 : 1;
  const at = (a: number, b: number, lift: number): V3 | null => {
    const h = c.hit(view, Math.abs(a), b, o.only);
    return h && [a + Math.sign(a) * h.n[0] * lift, h.p[1] + h.n[1] * lift, h.p[2] + h.n[2] * lift];
  };
  const mid = (t: number): [number, number] => [pivot[0] + (tip[0] - pivot[0]) * t, pivot[1] + (tip[1] - pivot[1]) * t];
  const k = o.arm ?? 0.55, a = at(...pivot, 0.012), b = at(...mid(k), 0.035), t0 = at(...mid(k - 0.42), 0.014), t1 = at(...tip, 0.014);
  if (!a || !b || !t0 || !t1) return;
  void sg;
  c.ball('trim', 0.02, 0.02, 0.02, a, { single: true, seg: 10 });
  c.rod('trim', a, b, 0.008, { r2: 0.005, seg: 6, single: true });
  c.rod('trim', t0, t1, 0.007, { seg: 6, single: true });
  c.rod('trim', b, [(t0[0] + t1[0]) / 2, (t0[1] + t1[1]) / 2, (t0[2] + t1[2]) / 2], 0.005, { seg: 6, single: true });
}

/**
 * Reflector bowl with its bulb, for the inside of a lamp: rim at `at`, opening towards `look`
 * (default: straight ahead; [0, 0, 1] for the rear).
 */
export function reflector(c: Car, at: V3, r: number, o: { look?: V3; bulb?: string; depth?: number; bowl?: string; size?: number; flat?: number } = {}) {
  const look = o.look ?? [0, 0, -1], d = o.depth ?? r * 0.8, l = Math.hypot(...look), b = (o.size ?? 0.22) * r;
  const g: [number, number][] = [];
  for (let i = 0; i <= 8; i++) g.push([(r * (i + 0.6)) / 8.6, -d + d * ((i + 0.6) / 8.6) ** 2]);
  // Inside of the bowl, then its rim.
  c.lathe(o.bowl ?? 'bowl', at, look, [...g, [r * 1.05, 0.002], [r * 1.09, -0.004]], { seg: 32 });
  const p: V3 = [at[0] - (look[0] / l) * d * 0.62, at[1] - (look[1] / l) * d * 0.62, at[2] - (look[2] / l) * d * 0.62];
  c.ball(o.bulb ?? 'head', b, b, b * 1.3, p, { look, seg: 14 });
}

/** Projector lamp: a dark collar, a bright ring and a thick glass lens that lights up. */
export function projector(c: Car, at: V3, r: number, o: { look?: V3; ring?: string; collar?: string } = {}) {
  const look = o.look ?? [0, 0, -1];
  c.lathe(o.collar ?? 'housing', at, look, [[r * 1.0, -r * 0.5], [r * 1.05, 0], [r * 1.35, r * 0.1], [r * 1.45, -r * 0.1], [r * 1.45, -r * 0.8]], { seg: 32 });
  c.lathe(o.ring ?? 'chrome', at, look, [[r * 0.97, -r * 0.1], [r * 1.0, r * 0.08], [r * 1.06, r * 0.08], [r * 1.07, -r * 0.05]], { seg: 32 });
  c.ball('head', r * 0.96, r * 0.96, r * 0.5, at, { look, seg: 24 });
}

/** Dark underbody between the wheels, with an exhaust run to the tailpipe(s) in the car's meta. */
export function underbody(c: Car, o: { y: number; from: number; to: number; half: number; pipe?: number; tip?: string }) {
  c.box('under', o.half * 2, 0.06, o.to - o.from, [0, o.y, (o.from + o.to) / 2], { r: 0.01, single: true });
  for (const e of c.meta.exhaust) {
    const r = o.pipe ?? 0.022;
    c.tube('exhaust', [[e[0], e[1], e[2]], [e[0], e[1], e[2] - 0.12], [e[0] * 0.9, e[1] + 0.02, e[2] - 0.5]], r * 0.92, { n: 10, seg: 12, single: true });
    c.lathe(o.tip ?? 'exhaust', e, [0, -0.04, 1], [[r * 0.82, -0.06], [r * 0.85, 0], [r, 0.002], [r, -0.09]], { seg: 20, single: true });
    c.lathe('soot', [e[0], e[1], e[2] - 0.03], [0, 0, 1], [[0, 0], [r * 0.86, 0.0]], { seg: 14, single: true });
  }
}
