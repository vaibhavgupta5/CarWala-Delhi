/**
 * Maruti Ertiga (second generation, 2022 facelift, top trim with two-tone alloys): 4395 x 1735 x 1690 mm, wheelbase 2740.
 * Outlines are read straight off a side, a front and a rear photo; `sd`, `fr` turn their pixels into metres.
 */
import { curve, inside, stack, type Pt } from '../engine.ts';
import { Car } from '../parts.ts';
import { dish, wrap, wrapLamp } from '../wrap.ts';
import { cabin, doorMirror, projector, underbody, wiper } from '../common.ts';

type V3 = [number, number, number];
const L = 4.395, W = 1.735, H = 1.69, fo = 0.717, wb = 2.74;
/** Side photo pixel (on the near flank) to [s, y]. */
const sd = (px: number, py: number, r?: number | 's'): Pt => { const a = 2.14 + (px - 930) * 0.002449, b = 0.845 - (py - 503) * 0.002449; return (r === undefined ? [a, b] : [a, b, r]) as Pt; };
/** Front photo pixel to [x, y]; `s` corrects for how far back the point is. */
const fr = (px: number, py: number, r?: number | 's', s = 0): Pt => { const a = (810 - px) * 0.0011, b = 0.28 + (1310 - py) * 0.0011 - 0.11 * s; return (r === undefined ? [a, b] : [a, b, r]) as Pt; };
const mirrored = (half: Pt[]): Pt[] => [...half, ...[...half].reverse().map((p) => (p.length > 2 ? [-p[0], p[1], p[2]] : [-p[0], p[1]]) as Pt)];

const c = new Car({
  id: 'ertiga', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.565, -0.008], n: [0, 0.0, -1], w: 0.5, h: 0.12 }, rear: { p: [0, 0.875, 4.322], n: [0, 0.05, 1], w: 0.5, h: 0.12 } },
  head: [0.7, 0.86, 0.2], exhaust: [[0.4, 0.24, 4.2]],
  driver: { hip: [-0.38, 0.6, 2.02], wheel: [-0.38, 0.97, 1.55], pedals: [0, 0.36, 1.15], lean: 0.2 },
  wheel: {
    // 15-inch two-tone alloy: five pairs of machined spokes over a black wheel with thin ribs.
    rim: 0.675, width: 0.185, n: 5,
    windows: [[[-5, 0.34, 0.03], [5, 0.34, 0.03], [10, 0.885, 0.05], [-10, 0.885, 0.05]], [[25, 0.37, 0.04], [47, 0.37, 0.04], [54.5, 0.885, 0.06], [17.5, 0.885, 0.06]]],
    back: { drop: 0.016, windows: [[[2, 0.5], [3.4, 0.5], [6.5, 0.86], [2.2, 0.86]], [[-3.4, 0.5], [-2, 0.5], [-2.2, 0.86], [-6.5, 0.86]], ...[22, 29.5, 37.5, 45].map((a): [number, number][] => { const m = 36 + (a + 2.6 - 36) * 0.75; return [[m - 1.6, 0.44], [m + 1.6, 0.44], [a + 5, 0.86], [a + 0.2, 0.86]]; })] },
    dish: [[0, -0.02], [0.3, -0.016], [0.5, -0.01], [0.8, -0.005], [0.95, -0.002]],
    colour: 0xc6c8ca, accent: 0x18191b, metal: 0.8, rough: 0.3, thick: 0.02, cap: 0.15, nuts: [5, 0.27], capColour: 'accent',
  }, aero: 'roof',
});

const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const smin = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - (h * h * k) / 4; };

/* ---- Flanks ---- */
/** Upper character line: rises from the front wing, through the handles, to the tail lamp. */
const shoulder = curve([[0.3, 0.83], [0.8, 0.842], [1.45, 0.88], [2.13, 0.935], [2.8, 1.0], [3.28, 1.045], [3.83, 1.078], [4.3, 1.085]]);
const wide = (v: number, f = 0, r = 0): [number, number][] => [[0, v - 0.085 - f], [0.35, v - 0.032 - f], [0.75, v - 0.006], [1.2, v], [3.3, v], [3.8, v - 0.008 - r * 0.4], [4.1, v - 0.024 - r], [4.4, v - 0.05 - r]];
const levels = (corner: boolean) => stack([
  { at: 0.24, v: wide(0.808) },
  { at: 0.36, v: wide(0.842) },
  { at: 0.48, v: wide(0.853) },
  { at: 0.68, v: wide(0.849) },
  { at: (s) => shoulder(s) - 0.09, v: wide(0.846) },
  { at: shoulder, v: wide(0.86), corner },
  { at: (s) => shoulder(s) + 0.1, v: [[0, 0.76], [0.35, 0.8], [0.8, 0.825], [1.5, 0.826], [3, 0.826], [3.5, 0.822], [4.1, 0.785], [4.4, 0.75]] },
  { at: 1.24, v: wide(0.768, 0.01, 0.02) },
  { at: 1.42, v: wide(0.7, 0.02, 0.026) },
  { at: 1.54, v: wide(0.648, 0.02, 0.03) },
  { at: 1.66, v: wide(0.585, 0.02, 0.03) },
]);
/** The shoulder's edge softens away towards the tail lamp. */
const hard = levels(true), plain = levels(false);
const skin = (y: number, s: number) => { const t = smooth(3.5, 3.82, s); return t <= 0 ? hard(y, s) : t >= 1 ? plain(y, s) : hard(y, s) * (1 - t) + plain(y, s) * t; };
const cs = [fo, fo + wb];
/** Lower door crease: a swoosh rising to the back. */
const swoosh = curve([[1.15, 0.4], [1.6, 0.442], [2.13, 0.51], [2.6, 0.53], [3.0, 0.53]]);
const flank = (y: number, s: number) => {
  let x = skin(y, s);
  for (const a of cs) {
    const r = Math.hypot(s - a, y - 0.29);
    x += 0.014 * (1 - smooth(0.38, 0.62, r)) * (1 - smooth(0.62, 0.86, y));
  }
  // Hollow above the lower crease, dying away at both ends.
  const mid = smooth(1.2, 1.75, s) * (1 - smooth(2.45, 3.0, s)), d = y - swoosh(s);
  if (d > 0) x -= 0.015 * mid * (d / 0.07) * Math.exp(1 - d / 0.07);
  // Rear bumper corner swells out below the lamp.
  x += 0.012 * smooth(3.9, 4.15, s) * smooth(0.42, 0.56, y) * (1 - smooth(0.66, 0.8, y));
  return x;
};

/* ---- One skin from bumper to bumper ---- */
const roof = curve([[1.2, 1.5], [1.54, 1.565], [1.71, 1.6], [1.93, 1.641], [2.32, 1.674], [2.84, 1.69], [3.36, 1.682], [3.75, 1.664], [4.04, 1.635], [4.3, 1.6]]);
const bonnet = curve([[-0.1, 0.78], [0.0, 0.86], [0.05, 0.9], [0.112, 0.94], [0.24, 1.006], [0.4, 1.062], [0.58, 1.1], [0.72, 1.118], [0.9, 1.132], [1.3, 1.14]]);
/** Bonnet creases: the outer from the pillar to the grille's corner, the inner fainter. */
const outer = curve([[0.05, 0.4], [0.3, 0.45], [0.52, 0.54], [0.75, 0.66], [1.3, 0.76]]), inner = curve([[0.05, 0.25], [0.75, 0.37], [1.3, 0.42]]);
/** max(0, d) with its corner rounded off. */
const soft = (d: number) => -smin(0, -d, 0.07);
const hood = (x: number, s: number) => bonnet(s) - 0.03 * x * x - 0.05 * soft(x - inner(s)) - (0.5 - 0.25 * smooth(0.45, 0.85, s)) * soft(x - outer(s));
const topS = (x: number, s: number) => -smin(-hood(x, s), -smin(roof(s) - 0.085 * x * x, 1.126 + (s - 0.762 - 0.36 * x * x) * 0.523, 0.05), 0.03);
const face = curve([[0.2, 0.12], [0.25, 0.055], [0.28, 0.018], [0.325, 0.002], [0.36, 0], [0.5, 0.004], [0.64, 0.012], [0.7, 0.024], [0.8, 0.036], [0.88, 0.05], [0.95, 0.066], [1.1, 0.09]]);
const tail = curve([[0.2, 4.2], [0.27, 4.31], [0.34, 4.365], [0.44, 4.388], [0.55, 4.393], [0.62, 4.38], [0.7, 4.368], [0.78, 4.335], [0.86, 4.325], [0.95, 4.33], [1.06, 4.343], [1.13, 4.338], [1.19, 4.312], [1.24, 4.284], [1.295, 4.262], [1.53, 4.165], [1.6, 4.13], [1.7, 4.08]]);
c.solid({
  name: 'body', s: [-0.08, 4.5], y: [0.12, 1.8], x: 0.95, spineY: 0.78, spine: [0.55, 3.75], res: 0.04, bend: 10,
  top: topS,
  bottom: (_x, s) => 0.255 - 0.012 * (1 - smooth(0.2, 0.6, s)) + 0.09 * smooth(3.7, 4.15, s),
  side: flank,
  // The lamps sweep back above the bumper.
  front: (x, y) => face(y) + 0.1 * x * x + 1.25 * Math.max(0, Math.abs(x) - 0.5) ** 2 + 0.78 * smooth(0.74, 0.92, y) * Math.max(0, smin(0, 0.37 - Math.abs(x), 0.06) * -1),
  rear: (x, y) => tail(y) - 0.07 * x * x - 0.9 * Math.max(0, Math.abs(x) - 0.58) ** 2,
  rTop: [[0, 0.04], [0.5, 0.03], [0.8, 0.035], [1.2, 0.045], [2, 0.05], [4.4, 0.05]], rFront: 0.05, rRear: 0.05, rBottom: 0.025,
});

/* ---- Arches ---- */
const arch = (s: number): Pt[] => [[s - 0.345, 0.1], [s - 0.348, 0.27, 's'], [s - 0.312, 0.47, 's'], [s - 0.19, 0.625, 's'], [s, 0.684, 's'], [s + 0.19, 0.625, 's'], [s + 0.312, 0.47, 's'], [s + 0.355, 0.27, 's'], [s + 0.36, 0.1]];
for (const s of cs) c.arch('body', arch(s));

/* ---- Glass and black pillars ---- */
c.window('body', 'front', [[-0.7, 1.158, 0.04], [0, 1.145], [0.7, 1.158, 0.04], [0.585, 1.5, 0.035], [0, 1.522], [-0.585, 1.5, 0.035]], { glass: 'screen', seal: 0.028 });
c.cut('body', { view: 'top', shape: [[0.765, 0], [0.79, 0.35, 's'], [0.9, 0.66, 's'], [0.97, 0.73], [1.05, 0.7], [0.95, 0.5, 's'], [0.815, 0], [0.95, -0.5, 's'], [1.05, -0.7], [0.97, -0.73], [0.9, -0.66, 's'], [0.79, -0.35, 's']], to: 'trim', from: ['paint'], facing: 0.3 });
const black = (q: Pt[]) => c.cut('body', { view: 'side', shape: q, to: 'gloss', from: ['paint'] });
black([sd(900, 231), sd(980, 226), sd(976, 400), sd(884, 408)]);
black([sd(1300, 226), sd(1345, 226), sd(1396, 380), sd(1320, 386)]);
black([sd(1343, 226), sd(1610, 234), sd(1610, 298), sd(1541, 356, 0.03), sd(1510, 373, 0.03), sd(1395, 380)]);
c.window('body', 'rear', [[-0.62, 1.2, 0.015], [0.62, 1.2, 0.015], [0.585, 1.53, 0.02], [-0.585, 1.53, 0.02]], { seal: 0.012 });
wrap(c, 'body', [{ view: 'side', shape: [sd(1609, 234), sd(1609, 298), sd(1625, 285, 0.02), sd(1700, 268), [4.4, 1.42], [4.4, 1.56], [3.95, 1.56], sd(1660, 233)] }, { view: 'rear', shape: [[-0.95, 1.42], [-0.95, 1.6], [0.95, 1.6], [0.95, 1.42]] }], { to: 'gloss', h: 0, where: (p) => p[2] > 3.78 });
{
  // Printed black border inside the back glass.
  const a = inside([[-0.615, 1.205], [0.615, 1.205], [0.58, 1.525], [-0.58, 1.525]]), b = inside([[-0.4, 1.248, 0.06], [0.4, 1.248, 0.06], [0.5, 1.33, 0.1], [0.47, 1.512, 0.06], [-0.47, 1.512, 0.06], [-0.5, 1.33, 0.1]]);
  c.cut('body', { view: 'rear', shape: (x, y) => Math.max(a(x, y), -b(x, y)), to: 'gloss', from: ['glass'] });
}
// Black sail ahead of the front door glass.
c.cut('body', { view: 'side', shape: [sd(418, 432), sd(530, 392), sd(600, 346), sd(622, 414), sd(520, 429)], to: 'trim', from: ['paint'] });
c.window('body', 'side', [sd(594, 360, 0.01), sd(690, 294, 's'), sd(790, 249, 's'), sd(850, 239, 's'), sd(906, 234, 0.01), sd(889, 402, 0.01), sd(606, 414, 0.01)], { seal: 0.012 });
c.window('body', 'side', [sd(973, 230, 0.012), sd(1306, 229, 0.02), sd(1327, 382, 0.02), sd(970, 397, 0.012)], { seal: 0.012 });
c.window('body', 'side', [sd(1378, 262, 0.03), sd(1472, 264, 0.03), sd(1494, 291, 0.03), sd(1448, 350, 0.03), sd(1410, 351, 0.03)], { seal: 0.006, sealTo: 'gloss' });
c.strip('rubber', 'side', [sd(606, 416), sd(888, 405)], 0.014, 0.008, { lift: -0.002 });
c.strip('rubber', 'side', [sd(972, 400), sd(1325, 385)], 0.014, 0.008, { lift: -0.002 });

/* ---- Creases ---- */
const line = (f: (s: number) => number, a: number, b: number): [number, number][] => Array.from({ length: 25 }, (_, i) => { const q = a + ((b - a) * i) / 24; return [q, f(q)]; });
c.crease('body', 'side', line(shoulder, 0.62, 3.8), { fade: 0.28 });
c.crease('body', 'side', line(swoosh, 1.25, 2.95), { fade: 0.45 });

/* ---- Roof end spoiler ---- */
c.solid({
  name: 'lip', s: [3.8, 4.36], y: [1.42, 1.74], x: 0.7, spineY: 1.575, spine: [4.02, 4.16], res: 0.022,
  top: (x, s) => roof(s) - 0.014 + 0.022 * smooth(3.98, 4.1, s) - 0.085 * x * x * (1 - 0.35 * smooth(4.0, 4.25, s)), bottom: (_x, s) => 1.52 + 0.1 * Math.max(0, s - 4.05),
  side: (y, s) => 0.612 - 0.35 * (y - 1.54) - 0.03 * smooth(4.0, 4.26, s), front: () => 3.95, rear: (x, y) => 4.262 - 0.1 * x * x - 0.8 * Math.max(0, Math.abs(x) - 0.42) ** 2 - 0.9 * Math.max(0, 1.6 - y),
  rTop: 0.02, rFront: 0.002, rRear: 0.012, rBottom: 0.01,
});
c.box('lensRed', 0.23, 0.034, 0.012, [0, 1.572, 4.236], { r: 0.005, single: true, rot: [-0.73, 0, 0] });
c.box('stop', 0.2, 0.02, 0.01, [0, 1.572, 4.231], { r: 0.003, single: true, rot: [-0.73, 0, 0] });

/* ---- Panel gaps ---- */
const all = { from: ['paint', 'gloss', 'trim', 'gap'] };
c.gap('body', 'side', [sd(520, 428), sd(510, 480, 's'), sd(506, 545, 's'), sd(513, 610, 's'), sd(530, 688, 's'), sd(553, 718, 0.03), sd(1282, 713, 0.03), sd(1306, 698, 's'), sd(1330, 640, 's'), sd(1374, 570, 's'), sd(1393, 485, 's'), sd(1395, 385, 's'), sd(1338, 214, 0.02), sd(1310, 209), sd(1000, 212, 's'), sd(862, 221, 's'), sd(710, 263, 's'), sd(532, 384)], { ...all, width: 0.006 });
c.gap('body', 'side', [sd(945, 214), sd(926, 402), sd(919, 560, 's'), sd(926, 715)], all);
c.gap('body', 'side', [sd(268, 461), sd(372, 432, 0.03), sd(397, 398)], { width: 0.006, facing: 0.1 });
c.gap('body', 'front', [[-0.42, 0.886], [0, 0.89], [0.42, 0.886]], { width: 0.006, facing: 0.03 });
c.gap('body', 'side', [sd(212, 520), sd(258, 562)], {});
c.gap('body', 'side', [sd(1692, 452), sd(1589, 576)], {});
c.gap('body', 'side', [sd(1512, 450, 0.02), sd(1592, 450, 0.02), sd(1593, 515, 0.02), sd(1514, 515, 0.02), sd(1512, 452)], { width: 0.004 });
c.gap('body', 'top', [[1.72, 0.555], [2.6, 0.57, 's'], [3.95, 0.555]], { width: 0.006, facing: 0.3 });
c.gap('body', 'rear', [[0, 0.625], [0.5, 0.63, 0.06], [0.615, 0.72, 0.04], [0.64, 0.965]], { width: 0.006 });

/* ---- Head lamps ---- */
const hf: Pt[] = [[0.424, 0.815, 0.006], [0.398, 0.878, 0.004], [0.605, 0.918], [0.786, 0.9465], [0.95, 0.972], [0.95, 0.79], [0.572, 0.79, 0.01], [0.512, 0.824, 0.02]];
const hs: Pt[] = [[-0.1, 0.79], [0.385, 0.79, 0.015], [0.522, 0.947, 0.008], [0.35, 0.924], [0.05, 0.88], [-0.1, 0.86]];
wrapLamp(c, 'body', [{ view: 'front', shape: hf }, { view: 'side', shape: hs }], { depth: 0.09, bowl: 'housing', where: (p) => p[2] < 0.62 });
/** A point behind the lamp glass, pushed in along its normal, and that normal. */
const G = (x: number, y: number) => c.hit('front', x, y, 'body')!, N = (x: number, y: number): V3 => G(x, y).n;
const back = (x: number, y: number, d: number): V3 => { const h = G(x, y); return [0, 1, 2].map((k) => h.p[k] - h.n[k] * d) as V3; };
const fwd: V3 = [0.25, 0.05, -1];
projector(c, back(0.715, 0.862, 0.045), 0.034, { look: fwd, ring: 'silver', collar: 'bowl' });
dish(c, back(0.592, 0.85, 0.035), 0.036, fwd, { depth: 0.026 });
for (const [x, y, r] of [[0.715, 0.862, 0.052], [0.592, 0.85, 0.042]] as const) {
  // Half-round bright bezels hugging each lamp.
  const p = back(x, y, 0.04);
  c.tube('silver@near', Array.from({ length: 9 }, (_, i) => { const a = -1.9 + (i / 8) * 2.6; return [p[0] - Math.cos(a) * r, p[1] + Math.sin(a) * r * 0.95, p[2] - Math.cos(a) * r * 0.2] as V3; }), 0.005, { n: 16, seg: 6 });
}
c.box('ind', 0.07, 0.034, 0.012, back(0.482, 0.85, 0.026), { r: 0.005, look: N(0.482, 0.85) });
for (const x of [0.46, 0.475, 0.49, 0.505]) c.rod('silver@near', back(x, 0.834, 0.016), back(x, 0.868, 0.016), 0.0015, { seg: 4 });
// Bright line along the top edge and down the outer end.
c.tube('silver', [[0.43, 0.876], [0.52, 0.892], [0.62, 0.911], [0.72, 0.927], [0.775, 0.932]].map(([x, y]) => back(x, y - 0.006, 0.012)), 0.0055, { n: 20, seg: 6 });
c.tube('silver@near', [[0.6, 0.802], [0.7, 0.803], [0.755, 0.808], [0.782, 0.85], [0.79, 0.9]].map(([x, y]) => back(x, y, 0.024)), 0.013, { n: 20, seg: 8 });

/* ---- Grille: bright frame, dark mesh, three rows of chrome dashes ---- */
const gr = mirrored([[0.398, 0.874, 0.004], [0.432, 0.814, 0.01], [0.366, 0.704, 0.03], [0.32, 0.686, 0.03]]);
c.cut('body', { view: 'front', shape: gr, to: 'mesh', from: ['paint', 'gap'], depth: 0.04, wall: 'trim', facing: 0.02 });
c.strip('chrome', 'front', [[0.52, 0.819], [0.442, 0.816, 0.02], [0.37, 0.7, 0.03], [0.32, 0.682, 0.03], [0, 0.68]], 0.017, 0.012, { lift: -0.004, axis: true, round: 0.4 });
c.strip('chrome', 'front', [[0, 0.8745], [0.402, 0.8745]], 0.01, 0.01, { lift: -0.003, axis: true });
for (const [py, xs] of [[784, [455, 540, 640, 728]], [832, [437, 522, 622]], [884, [484, 582, 682]]] as const)
  for (const x of xs) {
    c.strip('chrome', 'front', [fr(x, py), fr(x + 48, py + 4, 0.01), fr(x + 82, py + 36)], 0.023, 0.012, { lift: -0.018, axis: true, taper: [[0, 0.25], [0.45, 0.7], [0.65, 1], [1, 1]], step: 0.02 });
    c.strip('trim@near', 'front', [fr(x + 82, py + 36), fr(x + 100, py + 48), fr(x + 145, py + 48)], 0.007, 0.012, { lift: -0.026, axis: true });
  }
c.bars('trim@near', 'front', gr, 11, 0.004, 0.01, { lift: -0.034 });
c.box('chrome', 0.092, 0.092, 0.014, [0, 0.778, 0.012], { r: 0.006, rot: [-0.05, 0, Math.PI / 4], single: true });

/* ---- Bumper: black brackets round the fog lamps, intake ---- */
c.cut('body', { view: 'front', shape: [fr(365, 1041), fr(270, 1006, 0.04), fr(140, 970, 0.02), fr(95, 984, 0.02), fr(80, 1050, 0.03), fr(84, 1190, 0.03), fr(115, 1226, 0.03), fr(290, 1262, 0.02), fr(505, 1256), fr(467, 1131), fr(415, 1143, 0.02), fr(205, 1208, 0.02), fr(125, 1195, 0.006), fr(283, 1099, 0.02), fr(273, 1042, 0.02)], to: 'trim', from: ['paint'], depth: -0.005, wall: 'trim', facing: 0.05 });
c.cut('body', { view: 'front', shape: [fr(114, 1014, 0.015), fr(200, 1014, 0.02), fr(262, 1041, 0.015), fr(274, 1097, 0.015), fr(118, 1186, 0.01)], to: 'mesh', from: ['trim'], depth: 0.035, wall: 'trim', facing: 0.05 });
const intake = mirrored([fr(462, 1129, 0.006), fr(508, 1252, 0.006)]);
c.cut('body', { view: 'front', shape: intake, to: 'mesh', from: ['paint', 'trim'], depth: 0.05, wall: 'trim', facing: 0.02 });
for (const py of [1164, 1193, 1222]) c.strip('trim', 'front', [[0, fr(0, py)[1] as number], [fr(476 + (py - 1130) * 0.37, py)[0] as number, fr(0, py)[1] as number]], 0.009, 0.02, { lift: -0.03, axis: true, step: 0.06 });
c.bars('trim@near', 'front', intake, 9, 0.004, 0.008, { lift: -0.042, vertical: true });
{
  const [x, y] = fr(178, 1078) as [number, number], h = G(x, y), look: V3 = [0.2, 0, -1], at: V3 = [x, y - 0.012, h.p[2] + 0.014];
  c.lathe('trim', at, look, [[0.05, 0.004], [0.056, 0.01], [0.066, 0], [0.066, -0.035]], { seg: 28 });
  dish(c, at, 0.045, look, { depth: 0.026, bulb: 'reverse', size: 0.26 });
  c.lathe('lens', at, look, [[0, 0.013], [0.024, 0.01], [0.04, 0.005], [0.05, 0]], { seg: 24 });
}
c.box('trim', 0.53, 0.145, 0.012, [0, 0.563, 0.0], { r: 0.004, single: true });

/* ---- Tail lamps: a slim strip up the pillar, an arrowhead block below, a tongue on the tailgate ---- */
// Trim behind them, so their insides do not show from the cabin.
c.lining('body', (p) => p[2] > 3.75 && p[1] > 0.93 && p[1] < 1.45 && p[0] > 0.45, 'lining', ['paint'], 0.055);
const wrapBack = (p: V3) => p[2] > 3.8;
const clearR: Pt[] = [[0.655, 0.978, 0.008], [0.655, 1.03, 0.008], [0.715, 1.045, 0.01], [0.765, 1.035, 0.01], [0.79, 0.985, 0.01]];
c.lamp('body', [{ view: 'rear', shape: clearR }], { depth: 0.035, bowl: 'bowl' });
c.lamp('body', [{ view: 'rear', shape: [[0.63, 1.022, 0.006], [0.63, 0.978, 0.006], [0.53, 0.982, 0.006], [0.49, 1.018, 0.006]] }], { depth: 0.03, bowl: 'bowl' });
wrapLamp(c, 'body', [
  { view: 'rear', shape: [[0.647, 1.195, 0.006], [0.95, 1.195], [0.95, 0.955], [0.647, 0.955, 0.004]] },
  { view: 'side', shape: [sd(1625, 410, 0.01), sd(1722, 372, 0.02), [4.12, 1.195], [4.6, 1.195], [4.6, 0.955], sd(1690, 458), sd(1652, 434, 0.03)] },
], { depth: 0.03, lens: 'lensRed', bowl: 'dash', where: wrapBack });
c.lamp('body', [{ view: 'rear', shape: [[0.638, 1.04, 0.004], [0.638, 0.955, 0.004], [0.46, 0.95, 0.02], [0.4, 0.99, 0.006], [0.48, 1.0, 0.02], [0.505, 1.035, 0.02]] }], { depth: 0.025, lens: 'lensRed', bowl: 'dash' });
wrapLamp(c, 'body', [
  { view: 'rear', shape: [[0.628, 1.408, 0.004], [0.95, 1.408], [0.95, 1.205], [0.65, 1.205, 0.004]] },
  { view: 'side', shape: [sd(1686, 273, 0.006), [4.6, 1.408], [4.6, 1.205], sd(1722, 356)] },
], { depth: 0.025, lens: 'lensRed', bowl: 'dash', where: wrapBack });
{
  const H = (x: number, y: number, d: number): V3 => { const h = c.hit('rear', x, y, 'body')!; return [0, 1, 2].map((k) => h.p[k] - h.n[k] * d) as V3; };
  const Q = (s: number, y: number, d: number): V3 => { const h = c.hit('side', s, y, 'body')!; return [0, 1, 2].map((k) => h.p[k] - h.n[k] * d) as V3; };
  c.tube('tail', [[0.648, 1.38], [0.655, 1.32], [0.662, 1.26], [0.668, 1.22]].map(([x, y]) => H(x, y, 0.014)), 0.009, { n: 12, seg: 7 });
  const arrow: [number, number][] = [[4.15, 1.14], [4.05, 1.122], [3.93, 1.072], [4.02, 1.0], [4.15, 0.985]];
  c.tube('tail', arrow.slice(0, -1).flatMap(([a, b], i) => [0, 0.25, 0.5, 0.75].map((t) => Q(a + (arrow[i + 1][0] - a) * t, b + (arrow[i + 1][1] - b) * t, 0.018))), 0.006, { n: 32, seg: 6 });
  // Cluster of stop lamp dots, indicator and reversing lamp behind the clear parts.
  for (const [x, y] of [[0.675, 1.075], [0.71, 1.078], [0.675, 1.11], [0.71, 1.113], [0.745, 1.082]] as const) c.lathe('stop', H(x, y, 0.012), [0.15, 0, 1], [[0, 0.004], [0.009, 0.003], [0.013, -0.003]], { seg: 10 });
  c.box('ind', 0.05, 0.036, 0.01, H(0.735, 1.01, 0.02), { r: 0.004, look: [0.5, 0, 1] });
  c.box('silver', 0.03, 0.04, 0.01, H(0.68, 1.008, 0.022), { r: 0.004, look: [0.2, 0, 1] });
  c.box('reverse', 0.09, 0.024, 0.01, H(0.575, 1.0, 0.018), { r: 0.004, look: [0.1, 0, 1] });
  for (const y of [0.993, 1.001, 1.009]) c.box('silver@near', 0.09, 0.0015, 0.01, H(0.575, y, 0.0125), { r: 0, look: [0.1, 0, 1] });
}

/* ---- Tailgate ---- */
c.strip('chrome', 'rear', [[0, 1.176], [0.4, 1.176], [0.6, 1.172]], 0.012, 0.008, { axis: true, only: 'body', taper: [[0, 1], [0.8, 1], [1, 0.3]] });
c.cut('body', { view: 'rear', shape: mirrored([[0.395, 0.955, 0.01], [0.3, 0.79, 0.04]]), to: '=', wall: 'paint', from: ['paint'], depth: 0.016 });
c.strip('trim', 'rear', [[0, 0.968], [0.395, 0.968]], 0.024, 0.012, { axis: true, only: 'body', lift: -0.004 });
c.box('chrome', 0.07, 0.07, 0.01, [0, 1.07, 4.343], { r: 0.005, single: true, rot: [0, 0, Math.PI / 4] });
for (const x of [-0.53, 0.53]) c.box('silver', 0.13, 0.02, 0.005, [x, 0.86, c.hit('rear', 0.53, 0.86, 'body')!.p[2] + 0.001], { r: 0.002, single: true, rot: [0, Math.sign(x) * 0.08, 0] });
wiper(c, 'rear', [0.0, 1.242], [-0.33, 1.256], { only: 'body', arm: 0.5 });
// Bumper: a groove across it holding the reflectors.
c.cut('body', { view: 'rear', shape: mirrored([[0.0, 0.49], [0.46, 0.49, 0.02], [0.5, 0.512, 0.02], [0.62, 0.545, 0.02], [0.785, 0.545, 0.01], [0.785, 0.432, 0.01], [0.52, 0.432, 0.02], [0.46, 0.452, 0.02], [0.0, 0.452]]), to: '=', wall: 'paint', from: ['paint'], depth: 0.014, normal: true, facing: 0.05 });
{
  const h = c.hit('rear', 0.675, 0.49, 'body')!;
  c.box('reflector', 0.165, 0.032, 0.012, [0.675, 0.488, h.p[2] - 0.014], { r: 0.004, look: h.n });
}
for (const [x, y] of [[0.35, 0.56], [0.72, 0.655]] as const) { const h = c.hit('rear', x, y, 'body')!; c.lathe('trim@near', h.p, h.n, [[0, 0.002], [0.01, 0.0015], [0.011, -0.004]], { seg: 12 }); }

/* ---- Sides ---- */
for (const [px, py] of [[866, 459], [1309, 424]] as const) {
  const [s, y] = sd(px, py) as [number, number], h = c.hit('side', s, y, 'body')!;
  c.cut('body', { view: 'side', shape: [[s - 0.075, y - 0.03, 0.03], [s + 0.05, y - 0.03, 0.03], [s + 0.05, y + 0.042, 0.03], [s - 0.075, y + 0.042, 0.03]], to: '=', wall: 'paint', from: ['paint'], depth: 0.014, res: 0.01 });
  c.box('chrome', 0.016, 0.028, 0.225, [h.p[0] + 0.02, y, s], { r: 0.007, seg: 2, rot: [0.07, 0, 0] });
  for (const k of [-1, 1]) c.box('chrome@near', 0.028, 0.025, 0.03, [h.p[0] + 0.007, y + k * 0.007, s + k * 0.096], { r: 0.007 });
}
doorMirror(c, [0.945, 1.125, 1.26], { w: 0.21, h: 0.145, d: 0.17, foot: [0.8, 1.055, 1.24], footR: 0.026 });
c.box('trim', 0.16, 0.026, 0.1, [0.93, 1.06, 1.255], { r: 0.012, seg: 3, rot: [0.08, -0.12, 0] });
c.box('lens', 0.1, 0.012, 0.02, [0.975, 1.1, 1.18], { r: 0.004, rot: [0, -0.2, 0.05] });
c.box('ind', 0.085, 0.007, 0.016, [0.975, 1.1, 1.181], { r: 0.002, rot: [0, -0.2, 0.05] });
for (const [s, y] of [[1.1, 0.29], [3.845, 0.35]] as const) c.box('trim', 0.2, 0.17, 0.014, [0.735, y, s], { r: 0, rot: [0.12, 0, 0] });

/* ---- Wipers and aerial ---- */
wiper(c, 'front', [-0.56, 1.165], [0.03, 1.185], { only: 'body' });
wiper(c, 'front', [-0.04, 1.155], [0.58, 1.19], { only: 'body' });
c.rod('trim', [0, 1.588, 1.72], [0, 1.625, 1.735], 0.014, { r2: 0.008, seg: 7, single: true });
c.rod('trim@near', [0, 1.62, 1.733], [0, 1.9, 1.87], 0.003, { r2: 0.002, seg: 4, single: true });

/* ---- Inside and underneath ---- */
c.cut('body', { view: 'side', shape: (_s, y) => y - 1.1, to: '=', facing: -2, res: 0.05 });
c.lining('body', (p) => p[1] > 1.0995 && p[2] > 0.95, 'lining', undefined, 0.024);
c.lining('body', (p) => p[1] < 1.1005 && p[1] > 0.33 && p[2] > 1.12, 'dash');
cabin(c, { floor: 0.31, hip: 0.6, rows: [2.02, 2.86, 3.52], x: 0.38, w: 0.48, back: 0.62, dash: { s: 1.46, y: 1.05, to: 1.0 }, half: 0.7, steer: [-0.38, 0.97, 1.55] });
c.box('mirror', 0.24, 0.06, 0.02, [0, 1.42, 1.62], { r: 0.01, single: true });
// Back of the tailgate, and what hides the sills' undersides from behind.
c.box('dash', 1.3, 0.62, 0.01, [0, 0.74, 4.27], { r: 0, single: true });
c.box('under', 1.56, 0.13, 0.02, [0, 0.315, 3.87], { r: 0, single: true });
c.box('dash', 1.5, 0.72, 0.02, [0, 0.66, 1.1], { r: 0, single: true });
underbody(c, { y: 0.29, from: 1.9, to: 2.1, half: 0.05 });
c.box('under', 1.44, 0.05, 1.98, [0, 0.285, 2.09], { r: 0, single: true });
c.box('under', 1.1, 0.12, 0.6, [0, 0.36, 3.95], { r: 0, single: true });
c.box('under', 1.0, 0.2, 0.75, [0, 0.36, 0.7], { r: 0, single: true });
export default c;
