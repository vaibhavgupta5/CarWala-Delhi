/**
 * Mahindra Thar (second generation, 2020-2025, three-door hard top): 3985 x 1820 x 1844 mm, wheelbase 2450.
 * Read off straight side and rear photos at the published size; face and lamps from close-ups.
 */
import { stack, curve, type Pt, type V3 } from '../engine.ts';
import { Car } from '../parts.ts';
import { flap, wiper } from '../common.ts';
import { block, bury, cockpit, flare, flat, loft, pipe, smooth, spare, sweep, wheelhouse, nearOnly } from '../ladder.ts';

const L = 3.985, W = 1.82, H = 1.844, fo = 0.61, wb = 2.45;
const c = new Car({
  id: 'thar', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.557, -0.004], n: [0, 0, -1], w: 0.5, h: 0.12 }, rear: { p: [0, 0.466, 3.882], n: [0, 0, 1], w: 0.5, h: 0.12 } },
  head: [0.478, 0.885, 0.2], exhaust: [[-0.56, 0.37, 3.66]],
  driver: { hip: [-0.36, 0.735, 2.27], wheel: [-0.36, 1.16, 1.8], pedals: [0, 0.64, 1.36], lean: 0.24 },
  wheel: {
    // 18-inch alloy: five pairs of blades, machined over dark grey.
    rim: 0.6, width: 0.255, n: 5, colour: 0xb4b7ba, accent: 0x3a3c40, metal: 0.92, rough: 0.24, thick: 0.03, cap: 0.13, capColour: 'accent', nuts: [5, 0.27],
    windows: [
      [[-5, 0.87, 0.03], [5, 0.87, 0.03], [9.5, 0.41, 0.03], [-9.5, 0.41, 0.03]],
      [[13, 0.9, 0.04], [59, 0.9, 0.04], [50, 0.47, 0.06], [36, 0.33, 0.05], [22, 0.47, 0.06]],
    ],
    back: { drop: 0.02, windows: [[[15, 0.89, 0.04], [57, 0.89, 0.04], [48, 0.48, 0.06], [36, 0.37, 0.05], [24, 0.48, 0.06]]] },
    dish: [[0, -0.012], [0.2, -0.014], [0.36, -0.02], [0.6, -0.014], [0.86, -0.004], [0.95, -0.018]],
  },
  aero: 'roof',
});

/* ---- Tub, wings and cab ---- */
const mx = (a: number, b: number, k: number) => { const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.max(a, b) + h * h * k * 0.25; };
const mn = (a: number, b: number, k: number) => -mx(-a, -b, k);
const wing = curve([[0.1, 0.8], [0.15, 0.87], [0.2, 0.945], [0.26, 0.99], [0.36, 1.02], [0.5, 1.032], [1.5, 1.04]]);
const roof = curve([[1.5, 1.73], [1.66, 1.765], [2.0, 1.8], [2.49, 1.834], [3.0, 1.844], [3.4, 1.843], [3.75, 1.832]]);
const scr = (x: number, s: number) => 1.047 + (s - 1.335 - 0.05 * x * x) / 0.398;
const tail = curve([[0.4, 3.75], [0.6, 3.765], [0.8, 3.768], [1.097, 3.757, 0], [1.227, 3.7], [1.5, 3.678], [1.84, 3.648]]);
c.solid({
  name: 'body', s: [0.05, 3.82], y: [0.4, 1.88], x: 0.88, spineY: 0.9, spine: [0.5, 3.3], res: 0.05, bend: 18,
  top: (x, s) => mx(wing(s), mn(scr(x, s), roof(s) - 0.035 * x * x, 0.03), 0.008), bottom: () => 0.44,
  side: stack([
    { at: 0.4, v: 0.79 }, { at: 0.65, v: 0.804 }, { at: 0.9, v: 0.808 }, { at: 1.097, v: 0.804, corner: true },
    { at: 1.227, v: 0.783 }, { at: 1.5, v: 0.757 }, { at: 1.84, v: 0.722 },
  ]),
  front: (x, y) => 0.135 + (y - 0.77) * 0.34 + 0.05 * x * x, rear: (x, y) => tail(y) - 0.03 * x * x,
  rTop: [[0, 0.03], [1.3, 0.03], [1.7, 0.045], [2.5, 0.06], [3.8, 0.06]], rFront: 0.03, rRear: 0.055, rBottom: 0.02,
});
/* ---- Bonnet and grille shell ---- */
const crown = curve([[0.12, 1.06], [0.26, 1.092], [0.4, 1.143], [0.55, 1.173], [0.82, 1.197], [1.22, 1.21], [1.5, 1.216]]);
c.solid({
  name: 'nose', s: [0.08, 1.5], y: [0.52, 1.26], x: 0.86, spineY: 0.86, spine: [0.36, 1.3], res: 0.04, bend: 16,
  top: (x, s) => crown(s) - 0.02 * x * x - 0.012 * smooth(0.34, 0.42, x) - 0.75 * Math.max(0, x - 0.36) ** 2, bottom: () => 0.56,
  side: stack([
    { at: 0.56, v: [[0.1, 0.5], [0.5, 0.54], [1.4, 0.74]] }, { at: 0.7, v: [[0.1, 0.578], [0.5, 0.61], [1.4, 0.75]] }, { at: 0.82, v: [[0.1, 0.622], [0.5, 0.645], [1.4, 0.765]] },
    { at: 0.93, v: [[0.1, 0.635], [0.4, 0.648], [0.8, 0.688], [1.3, 0.768]] }, { at: 1.05, v: [[0.1, 0.63], [0.4, 0.645], [0.8, 0.688], [1.3, 0.768]] }, { at: 1.22, v: [[0.1, 0.6], [0.4, 0.622], [0.8, 0.668], [1.3, 0.75]] },
  ]),
  front: (x, y) => 0.128 + (y - 0.65) * 0.2 + 0.14 * x * x, rear: () => 1.46,
  rTop: [[0, 0.045], [0.4, 0.06], [1.4, 0.06]], rFront: 0.05, rRear: 0.01, rBottom: 0.01,
});
/* ---- Bumpers: a middle and two corners each ---- */
const fbPlan = curve([[0, 0], [0.4, 0.006], [0.66, 0.022], [0.775, 0.045, 0], [0.84, 0.115], [0.905, 0.21]]);
const fbFront = (x: number, y: number) => fbPlan(x) + 0.55 * Math.max(0, 0.5 - y) + 0.8 * Math.max(0, y - 0.655), fbRear = (y: number) => 0.17 + (y - 0.5) * 0.4;
c.solid({
  name: 'fb', s: [-0.05, 0.36], y: [0.36, 0.84], x: 0.95, spineY: 0.58, spine: [0.12, 0.14], res: 0.03, bend: 16,
  top: () => 0.802, bottom: (x) => 0.4 + 0.06 * smooth(0.75, 0.9, x), side: () => 0.905, front: fbFront, rear: (_x, y) => fbRear(y),
  rTop: 0.01, rFront: 0.016, rRear: 0.006, rBottom: 0.012,
}, 'trim');
const rbPlan = curve([[0, 0], [0.62, 0], [0.775, 0.012, 0], [0.905, 0.13]]);
const rbFront = (y: number) => 3.475 + (0.712 - y) * 0.13, rbRear = (x: number, y: number) => 3.866 - rbPlan(x) - 0.4 * Math.max(0, 0.46 - y) - 0.25 * Math.max(0, y - 0.66);
c.solid({
  name: 'rb', s: [3.42, 3.92], y: [0.34, 0.75], x: 0.95, spineY: 0.56, spine: [3.62, 3.66], res: 0.03, bend: 16,
  top: () => 0.712, bottom: (x) => 0.385 + 0.025 * smooth(0.7, 0.9, x), side: () => 0.905, front: (_x, y) => rbFront(y), rear: rbRear,
  rTop: 0.012, rFront: 0.006, rRear: 0.014, rBottom: 0.012,
}, 'trim');
{
  // Middles: clean bent sheets, brushed grey.
  const X = [0, 0.12, 0.24, 0.36, 0.45, 0.503], f = (x: number, y: number) => fbFront(x, y) - 0.004;
  loft(c, 'silver', X.map((x): V3[] => [[x, 0.43, 0.26], [x, 0.424, f(x, 0.43) + 0.014], [x, 0.432, f(x, 0.43)], [x, 0.5, f(x, 0.5)], [x, 0.642, f(x, 0.642)], [x, 0.652, f(x, 0.65) + 0.003], [x, 0.656, f(x, 0.65) + 0.013], [x, 0.66, 0.26]]), { sharp: [2, 3, 4], away: [0, 0.2, -1] });
  const r = (y: number) => 3.872 - 0.4 * Math.max(0, 0.46 - y);
  loft(c, 'silver', [0, 0.25, 0.506].map((x): V3[] => [[x, 0.392, 3.6], [x, 0.388, r(0.39) - 0.012], [x, 0.396, r(0.396)], [x, 0.46, 3.872], [x, 0.594, 3.872], [x, 0.603, 3.869], [x, 0.606, 3.86], [x, 0.608, 3.6]]), { sharp: [2, 3, 4], away: [0, 0.2, 1] });
}
// The corners alone, closed at their inner ends.
for (const [n, x] of [['fb', 0.5], ['rb', 0.507]] as const) c.cut(n, { view: 'rear', shape: (a) => Math.abs(a) - x, to: null, facing: -2, res: 0.02 });
c.plate('trim', 'side', [[fbFront(0.5, 0.4) + 0.008, 0.4], [fbFront(0.5, 0.5), 0.5], [fbFront(0.5, 0.655), 0.655], [fbFront(0.5, 0.79), 0.79], [fbFront(0.5, 0.802) + 0.01, 0.801], [fbRear(0.801), 0.801], [fbRear(0.4), 0.4]], 0.503, 0.5);
c.plate('trim', 'side', [[rbFront(0.39), 0.386], [rbFront(0.71), 0.711], [rbRear(0.507, 0.711) - 0.012, 0.711], [rbRear(0.507, 0.695), 0.697], [rbRear(0.507, 0.46), 0.46], [rbRear(0.507, 0.386) - 0.006, 0.386]], 0.51, 0.507);
{
  // The two horns that rise beside the grille.
  const rows: V3[][] = [[0.648, 0.655], [0.72, 0.72], [0.772, 0.772], [0.784, 0.79]].map(([y, f]): V3[] => { const xi = 0.345 + 0.062 * smooth(0.63, 0.77, y), s = fbFront(0.45, f) - 0.004; return [[xi, y, 0.25], [xi, y, s + 0.012], [xi + 0.009, y, s], [0.45, y, s], [0.503, y, s + 0.001]]; });
  const q = rows[3];
  rows.push(q.map(([x, , s]): V3 => [Math.max(x, 0.412), 0.79, Math.min(0.25, s + 0.012)]), q.map(([x]): V3 => [Math.max(x, 0.412), 0.79, 0.25]));
  loft(c, 'silver', rows, { sharp: [2], away: [-0.3, 0.6, -1] });
}

/* ---- Arches ---- */
wheelhouse(c, 'body', [[0.18, 0.3], [0.18, 0.7], [0.29, 0.86, 's'], [0.42, 0.9, 's'], [0.56, 0.91, 's'], [0.73, 0.905, 's'], [0.86, 0.87, 's'], [0.96, 0.78, 's'], [1.05, 0.64, 's'], [1.13, 0.44], [1.13, 0.3]], 0.52);
wheelhouse(c, 'body', [[2.56, 0.3], [2.56, 0.44], [2.59, 0.63, 's'], [2.675, 0.785, 's'], [2.785, 0.88, 's'], [2.92, 0.928, 's'], [3.1, 0.938, 's'], [3.26, 0.9, 's'], [3.38, 0.81, 's'], [3.47, 0.69, 's'], [3.5, 0.6], [3.5, 0.3]], 0.52);
const sec: [number, number][] = [[-0.02, 0.78], [0.02, 0.83], [0.2, 0.872], [0.42, 0.898], [0.46, 0.902], [0.7, 0.909], [0.9, 0.909], [1, 0.898], [1.03, 0.86], [1.06, 0.74]];
flare(c, [[0.205, 0.79], [0.245, 0.885, 's'], [0.31, 0.945, 's'], [0.42, 0.98, 's'], [0.6, 0.992, 's'], [0.78, 0.985, 's'], [0.91, 0.945, 's'], [1.03, 0.82, 's'], [1.15, 0.62, 's'], [1.235, 0.44]],
  [[0.29, 0.79], [0.335, 0.833, 's'], [0.42, 0.862, 's'], [0.55, 0.875, 's'], [0.71, 0.872, 's'], [0.83, 0.843, 's'], [0.93, 0.76, 's'], [1.02, 0.625, 's'], [1.105, 0.44]], sec, [3, 7], 20);
flare(c, [[2.479, 0.44], [2.505, 0.6, 's'], [2.585, 0.79, 's'], [2.7, 0.93, 's'], [2.86, 1.017, 's'], [3.07, 1.04, 's'], [3.28, 0.99, 's'], [3.42, 0.9, 's'], [3.52, 0.79, 's'], [3.58, 0.69]],
  [[2.59, 0.44], [2.62, 0.62, 's'], [2.7, 0.765, 's'], [2.8, 0.85, 's'], [2.93, 0.895, 's'], [3.1, 0.905, 's'], [3.25, 0.87, 's'], [3.36, 0.79, 's'], [3.44, 0.69, 's'], [3.47, 0.62]], sec, [3, 7], 20);

/* ---- Hard top (black) ---- */
const hard: Pt[] = [[1.65, 1.735], [2.49, 1.752], [2.615, 1.227, 0.03], [3.9, 1.227], [3.9, 1.95], [1.655, 1.95]];
c.cut('body', { view: 'top', shape: [[1.668, -1], [3.9, -1], [3.9, 1], [1.668, 1]], to: 'trim', from: ['paint'], facing: 0.5, where: (p) => p[1] > 1.6 });
c.cut('body', { view: 'side', shape: hard, to: 'trim', from: ['paint'], facing: 0.02 });
c.cut('body', { view: 'rear', shape: [[-1, 1.227], [1, 1.227], [1, 1.95], [-1, 1.95]], to: 'trim', from: ['paint'], facing: 0.05, where: (p) => p[2] > 3 });

/* ---- Glass ---- */
c.window('body', 'front', [[-0.722, 1.262, 0.04], [0.722, 1.262, 0.04], [0.677, 1.715, 0.05], [-0.677, 1.715, 0.05]], { glass: 'screen', seal: 0.034, facing: 0.3, sealTo: 'gloss' });
c.window('body', 'side', [[1.545, 1.2, 0.02], [1.703, 1.675, 0.025], [2.335, 1.683, 0.025], [2.335, 1.2, 0.02]], { seal: 0.022 });
c.window('body', 'side', [[2.585, 1.675, 0.05], [3.458, 1.69, 0.06], [3.492, 1.31, 0.05], [2.67, 1.283, 0.06]], { seal: 0.045, sealTo: 'gloss', depth: 0.001 });
c.window('body', 'rear', [[-0.575, 1.24, 0.02], [0.575, 1.24, 0.02], [0.575, 1.703, 0.05], [-0.575, 1.703, 0.05]], { seal: 0.055, sealTo: 'gloss', depth: 0.001, where: (p) => p[2] > 3 });
c.lining('body', (p) => p[2] > 1.4 && p[1] > 0.9, 'dash');

/* ---- Hidden skin ---- */
c.cut('body', { view: 'front', shape: (a, b) => Math.min(Math.max(Math.abs(a) - 0.59, b - 1.03), b - 0.795), to: null, facing: -2, res: 0.03, where: (p) => p[2] < (Math.abs(p[0]) < 0.59 ? 1 : 0.24) });
bury(c, 'body', ['nose', 'fb', 'rb'], 0.025);
bury(c, 'nose', ['body'], 0.025, (p) => p[0] > 0.6 || p[2] > 1.4);
c.cut('nose', { view: 'side', shape: (_s, y) => y - 0.8, to: 'liner', from: ['paint'], facing: 0.3, where: (p) => p[2] > 0.17 });

/* ---- Panel gaps ---- */
const all = { from: ['paint', 'trim'], res: 0.006, width: 0.007 };
c.gap('body', 'side', [[2.478, 1.752], [2.49, 1.752], [2.615, 1.227, 0.03], [3.72, 1.227]], all);
c.gap('body', 'rear', [[0.587, 1.235], [0.587, 0.62]], { ...all, where: (p) => p[2] > 3 });
c.gap('body', 'rear', [[-0.8, 1.227], [0.8, 1.227]], { ...all, where: (p) => p[2] > 3 });
c.gap('body', 'side', [[1.648, 1.72], [1.442, 1.04, 0.03], [1.442, 0.66], [1.46, 0.56, 's'], [1.57, 0.49, 0.06], [2.34, 0.49, 0.1], [2.428, 0.58, 0.05], [2.428, 1.735]], { ...all, from: ['paint'] });
c.gap('body', 'side', [[3.36, 0.918, 0.02], [3.55, 0.918, 0.02], [3.55, 1.072, 0.02], [3.37, 1.072, 0.05], [3.36, 1.0], [3.36, 0.93]], { width: 0.0045 });
c.gap('nose', 'side', [[0.24, 1.047], [1.222, 1.05], [1.222, 1.25]], { width: 0.006, res: 0.006, facing: 0.02 });
c.gap('nose', 'top', [[1.222, -0.8], [1.222, 0.8]], { width: 0.007, res: 0.006 });
c.gap('nose', 'front', [[-0.6, 1.047], [-0.4, 1.047], [0.4, 1.047], [0.6, 1.047]], { width: 0.006, res: 0.006 });

/* ---- Face ---- */
const surround: Pt[] = [[-0.33, 0.978, 0.03], [0.33, 0.978, 0.03], [0.33, 0.77, 0.08], [0.282, 0.64, 0.05], [-0.282, 0.64, 0.05], [-0.33, 0.77, 0.08]];
const mouth: Pt[] = [[-0.284, 0.957, 0.015], [0.284, 0.957, 0.015], [0.284, 0.77, 0.08], [0.246, 0.662, 0.03], [-0.246, 0.662, 0.03], [-0.284, 0.77, 0.08]];
c.cut('nose', { view: 'front', shape: surround, to: 'trim', depth: -0.01 });
c.cut('nose', { view: 'front', shape: mouth, to: 'mesh', from: ['trim'], depth: 0.07, wall: 'trim' });
for (const x of [0.0455, 0.1365, 0.2275]) c.strip('silver@near', 'front', [[x, x > 0.2 ? 0.672 : 0.662], [x, 0.957]], 0.0155, 0.024, { lift: -0.014, axis: true, only: 'nose', step: 0.08 });
for (const y of [0.925, 0.855, 0.775, 0.7]) c.strip('trim@near', 'front', [[0, y], [y < 0.72 ? 0.257 : 0.283, y]], 0.008, 0.014, { lift: -0.036, axis: true, only: 'nose', step: 0.1 });
for (let i = 0; i < 12; i++) c.strip('smoke@near', 'front', [[0, 0.68 + i * 0.022], [0.245, 0.68 + i * 0.022]], 0.006, 0.004, { lift: -0.056, axis: true, only: 'nose', step: 0.3 });
c.box('chrome', 0.27, 0.024, 0.006, [0, 1.012, c.hit('front', 0, 1.012)!.p[2] - 0.001], { r: 0.003, single: true, rot: [-0.2, 0, 0] });
// Closes the slot between the grille shell and the wing.
c.plate('paint', 'front', [[0.588, 0.74], [0.665, 0.74], [0.665, 0.955], [0.588, 0.975]], 0.272, 0.28);
// Round lamps at the bottom of a painted dish half as wide again, which sits a little low and towards the grille.
const disc = (x: number, y: number, r: number) => (a: number, b: number) => Math.hypot(Math.abs(a) - x, b - y) - r;
{
  const X = 0.478, Y = 0.885, s0 = c.hit('front', X, Y, 'nose')!.p[2] + 0.06;
  const dx = 0.464, dy = 0.878, R = 0.131, n = 44, rows: V3[][] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n - 0.25) * Math.PI * 2, x = dx + Math.cos(a) * (R + 0.002), y = dy + Math.sin(a) * (R + 0.002), s = c.hit('front', x, y, 'nose')!.p[2] + 0.001, x1 = X + Math.cos(a) * 0.1, y1 = Y + Math.sin(a) * 0.1;
    // Rolled over at the rim, then a slope down to the lamp.
    rows.push([[0, 0], [0.06, 0.03], [0.14, 0.12], [0.3, 0.32], [0.6, 0.66], [1, 1]].map(([k, d]): V3 => [x + (x1 - x) * k, y + (y1 - y) * k, s + (s0 + 0.004 - s) * d]));
  }
  c.cut('nose', { view: 'front', shape: disc(dx, dy, R), to: null, from: ['paint'], res: 0.01 });
  loft(c, 'paint', rows, { away: [0, 0, -1] });
  const at: V3 = [X, Y, s0];
  c.lathe('gloss', at, [0, 0, -1], [[0.086, -0.002], [0.088, 0.016], [0.1, 0.014], [0.104, -0.012]], { seg: 32 });
  c.lathe('bowl', at, [0, 0, -1], [[0.012, -0.06], [0.03, -0.055], [0.052, -0.042], [0.07, -0.024], [0.087, 0.002]], { seg: 30 });
  c.lathe('lens', at, [0, 0, -1], [[0, 0.022], [0.03, 0.0205], [0.06, 0.014], [0.086, 0.002]], { seg: 28 });
  c.ball('head', 0.02, 0.02, 0.026, [X, Y, s0 + 0.03], { seg: 12 });
  c.lathe('chrome', [X, Y, s0 + 0.006], [0, 0, -1], [[0.0, 0.004], [0.017, 0.002], [0.021, -0.012]], { seg: 14 });
  for (const k of [-2, -1, 1, 2]) c.rod('bowl', [X + k * 0.026, Y - 0.066 + Math.abs(k) * 0.008, s0 + 0.008], [X + k * 0.026, Y + 0.066 - Math.abs(k) * 0.008, s0 + 0.008], 0.0022, { seg: 4 });
}
// Lamps on the wing tips: day running light over the indicator.
const tip: Pt[] = [[0.657, 0.822, 0.016], [0.788, 0.822, 0.016], [0.788, 0.907, 0.016], [0.657, 0.907, 0.016]];
c.cut('body', { view: 'front', shape: tip, to: 'trim', depth: -0.01, from: ['paint'], facing: 0.1 });
c.lamp('body', [{ view: 'front', shape: [[0.668, 0.834, 0.01], [0.777, 0.834, 0.01], [0.777, 0.896, 0.01], [0.668, 0.896, 0.01]] }], { depth: 0.035, bowl: 'bowl', from: ['trim'] });
c.strip('drl', 'front', [[0.675, 0.884], [0.77, 0.884]], 0.016, 0.008, { lift: -0.018, step: 0.05 });
c.strip('trim', 'front', [[0.672, 0.871], [0.774, 0.871]], 0.004, 0.018, { lift: -0.018, step: 0.05 });
c.ball('ind', 0.016, 0.014, 0.014, [0.722, 0.853, c.hit('front', 0.722, 0.853)!.p[2] + 0.006], { seg: 12 });
// Bonnet latches and rubber stops, washer jets.
c.box('trim', 0.06, 0.05, 0.05, [0.647, 1.005, 0.245], { r: 0.012, seg: 2, rot: [0.25, 0.35, 0.35] });
c.box('trim', 0.052, 0.09, 0.04, [0.62, 1.046, 0.25], { r: 0.013, seg: 3, rot: [0.6, 0.3, 0.75] });
c.rod('gloss', [0.66, 1.012, 0.212], [0.672, 1.008, 0.208], 0.009, { seg: 10 });
for (const x of [0.3]) c.box('trim', 0.03, 0.014, 0.022, [x, c.hit('top', 1.1, x)!.p[1] + 0.004, 1.1], { r: 0.005 });
c.box('paint', 0.09, 0.014, 0.06, [0.5, c.hit('top', 1.245, 0.5, 'nose')!.p[1] + 0.004, 1.245], { r: 0.005, rot: [0, 0, -0.1] });
for (let i = 0; i < 5; i++) c.box('gap', 0.03, 0.004, 0.05, [i * 0.042, c.hit('top', 1.3, i * 0.042, 'nose')!.p[1], 1.3], { r: 0, single: i === 0 });
// Front bumper: brushed middle with its two horns, lamps in the corners.
{
  const X = 0.69, Y = 0.556, s0 = c.hit('front', X, Y, 'fb')!.p[2], look: V3 = [0.12, 0, -1], at: V3 = [X, Y, s0 + 0.03];
  c.cut('fb', { view: 'front', shape: disc(X, Y, 0.064), to: 'housing', wall: 'trim', depth: 0.05, from: ['trim'], res: 0.012 });
  c.lathe('chrome', at, look, [[0.045, 0], [0.047, 0.01], [0.053, 0.008], [0.056, -0.01]], { seg: 26 });
  c.lathe('bowl', at, look, [[0.004, -0.024], [0.02, -0.021], [0.036, -0.012], [0.046, 0.002]], { seg: 22 });
  c.lathe('lens', at, look, [[0, 0.014], [0.025, 0.011], [0.046, 0.002]], { seg: 20 });
  c.ball('head', 0.012, 0.012, 0.012, [X, Y, s0 + 0.036], { seg: 10 });
}
c.box('trim', 0.53, 0.14, 0.012, [0, 0.557, 0.001], { r: 0.005, single: true });
// Under-run plate with its slots.
c.box('trim', 0.8, 0.02, 0.34, [0, 0.4, 0.25], { r: 0.006, single: true, rot: [0.14, 0, 0] });
for (const x of [0, 0.15, 0.3]) c.box('soot@near', 0.1, 0.004, 0.09, [x, 0.434, 0.15], { r: 0, rot: [0.14, 0, 0], single: x === 0 });

/* ---- Tail ---- */
{
  const x = 0.728, y = 0.918, s = 3.752;
  c.box('gloss', 0.205, 0.262, 0.1, [x, y, s], { r: 0.014, seg: 2 });
  c.box('lensRed', 0.19, 0.247, 0.03, [x, y, s + 0.045], { r: 0.013, seg: 2 });
  c.box('housing', 0.178, 0.235, 0.004, [x, y, s + 0.051], { r: 0 });
  for (const [a, b, w, h] of [[0, 0.098, 0.15, 0.02], [0, -0.098, 0.15, 0.02]] as const) c.box('stop', w, h, 0.004, [x + a, y + b, s + 0.055], { r: 0 });
  for (const a of [-0.072, 0.072]) c.box('tail', 0.02, 0.2, 0.004, [x + a, y, s + 0.055], { r: 0 });
  c.box('bowl', 0.108, 0.172, 0.006, [x, y, s + 0.06], { r: 0.002, seg: 1 });
  c.box('ind', 0.05, 0.03, 0.006, [x, y + 0.045, s + 0.063], { r: 0.002, seg: 1 });
  c.box('reverse', 0.05, 0.03, 0.006, [x, y - 0.045, s + 0.063], { r: 0.002, seg: 1 });
  for (const k of [-3, -2, -1, 0, 1, 2, 3]) c.box('bowl', 0.003, 0.16, 0.004, [x + k * 0.0145, y, s + 0.066], { r: 0 });
  c.box('lens', 0.112, 0.176, 0.014, [x, y, s + 0.067], { r: 0.006, seg: 2 });
  c.box('housing', 0.112, 0.02, 0.008, [x, y + 0.004, s + 0.075], { r: 0.003, seg: 1 });
}
// Tailgate: pull with its bowl, lock, hinges, blank plate, glass hinges, stays.
const rs = (x: number, y: number) => c.hit('rear', Math.abs(x), y, 'body')!.p[2];
c.cut('body', { view: 'rear', shape: (a, b) => Math.hypot((a - 0.463) / 1.05, b - 0.935) - 0.058, to: '=', wall: 'paint', depth: 0.016, from: ['paint'], where: (p) => p[2] > 3, res: 0.012 });
c.box('trim', 0.036, 0.235, 0.034, [0.463, 0.92, rs(0.463, 0.92) + 0.016], { r: 0.013, seg: 3, single: true });
c.lathe('chrome', [0.524, 0.727, rs(0.524, 0.727)], [0, 0, 1], [[0, 0.006], [0.012, 0.005], [0.016, -0.002]], { seg: 16, single: true });
c.box('chrome', 0.115, 0.018, 0.005, [0.49, 0.668, rs(0.49, 0.668)], { r: 0.002, single: true });
for (const y of [0.985, 0.76]) c.box('paint', 0.05, 0.075, 0.03, [-0.575, y, rs(0.575, y) + 0.006], { r: 0.008, single: true }), c.rod('paint', [-0.597, y - 0.045, rs(0.59, y) + 0.012], [-0.597, y + 0.045, rs(0.59, y) + 0.012], 0.013, { seg: 10, single: true });
c.box('trim', 0.09, 0.115, 0.03, [0.36, 1.703, rs(0.36, 1.703) + 0.008], { r: 0.01, rot: [0.08, 0, 0] });
c.box('gap', 0.06, 0.012, 0.004, [0.36, 1.728, rs(0.36, 1.728) + 0.025], { r: 0 });
c.box('stop', 0.17, 0.022, 0.012, [0, 1.652, rs(0, 1.652) - 0.02], { r: 0.004, single: true });
c.rod('smoke', [0.48, 1.31, rs(0.48, 1.31) - 0.03], [0.495, 1.6, rs(0.495, 1.6) - 0.03], 0.008, { seg: 8 });
c.box('trim', 0.03, 0.05, 0.03, [0.495, 1.6, rs(0.495, 1.6) - 0.02], { r: 0.006 });
// Rear bumper.
c.plate('silver', 'rear', [[-0.325, 0.548, 0.012], [0.325, 0.548, 0.012], [0.37, 0.462], [-0.37, 0.462]], 3.87, 3.8745, { single: true });
c.cut('rb', { view: 'rear', shape: [[0.6, 0.478, 0.015], [0.792, 0.478, 0.015], [0.792, 0.648, 0.015], [0.6, 0.648, 0.015]], to: 'trim', from: ['trim'], depth: 0.02, facing: 0.05 });
c.box('gloss', 0.128, 0.086, 0.016, [0.715, 0.55, c.hit('rear', 0.715, 0.55, 'rb')!.p[2] - 0.014], { r: 0.006 });
c.box('lensRed', 0.112, 0.07, 0.012, [0.715, 0.55, c.hit('rear', 0.715, 0.55, 'rb')!.p[2] - 0.004], { r: 0.004 });
c.box('reflector', 0.104, 0.062, 0.003, [0.715, 0.55, c.hit('rear', 0.715, 0.55, 'rb')!.p[2] - 0.004], { r: 0 });
for (const x of [0.41]) c.lathe('trim', [x, 0.545, 3.866], [0, 0, 1], [[0, 0.002], [0.011, 0.001], [0.0125, -0.003]], { seg: 14 });
spare(c, [0, 1.042, 3.857], 0.392, c.meta.wheel);
c.lathe('trim', [0, 1.042, 3.74], [0, 0, 1], [[0, 0.06], [0.13, 0.06], [0.16, 0]], { seg: 20, single: true });

/* ---- Pressed lines ---- */
c.crease('body', 'side', [[1.35, 1.097], [3.9, 1.097]]);
c.crease('body', 'rear', [[-1, 1.097], [0.86, 1.097]]);

/* ---- Sides ---- */
// Drip rail: the black roof's edge over the door.
c.strip('trim', 'side', [[1.64, 1.732], [2.49, 1.75]], 0.016, 0.009, { lift: -0.003, step: 0.12, only: 'body' });
for (const y of [0.98, 0.675]) {
  // Exposed door hinges, body colour, with their bolts.
  const x = c.hit('side', 1.5, y, 'body')!.p[0];
  c.box('paint', 0.02, 0.062, 0.115, [x + 0.007, y, 1.51], { r: 0.008, seg: 3 });
  c.rod('paint', [x + 0.013, y - 0.04, 1.452], [x + 0.013, y + 0.04, 1.452], 0.0145, { seg: 12 });
  for (const s of [1.492, 1.532]) c.rod('paint', [x + 0.012, y, s], [x + 0.022, y, s], 0.0095, { seg: 6 });
}
flap(c, 2.245, 0.968, { w: 0.19, h: 0.08 });
c.lathe('chrome', [c.hit('side', 2.385, 0.965, 'body')!.p[0], 0.965, 2.385], [1, 0, 0], [[0, 0.003], [0.011, 0.002], [0.014, -0.002]], { seg: 14 });
// Aerial on the left wing's flank, blank badge ahead of it.
{
  const x = c.hit('side', 1.285, 0.957, 'body')!.p[0];
  c.lathe('trim', [x, 0.957, 1.285], [1, 0, 0], [[0, 0.016], [0.024, 0.014], [0.034, 0.007], [0.036, -0.002]], { seg: 20, single: true });
  c.rod('trim', [x + 0.014, 0.96, 1.285], [x + 0.022, 1.235, 1.268], 0.0045, { r2: 0.0025, seg: 6, single: true });
  c.box('chrome', 0.005, 0.022, 0.13, [c.hit('side', 1.165, 0.955, 'body')!.p[0], 0.955, 1.165], { r: 0.002 });
}
c.box('ind', 0.016, 0.03, 0.07, [0.893, 0.954, 0.585], { r: 0.006, seg: 2, rot: [0, 0, 0.75] });
// Mirrors on their arms.
c.box('trim', 0.175, 0.225, 0.115, [0.905, 1.315, 1.62], { r: 0.034, seg: 3, rot: [0, -0.1, 0] });
c.box('trim', 0.12, 0.075, 0.02, [0.912, 1.285, 1.564], { r: 0.01, seg: 2, rot: [0, -0.1, 0] });
c.box('mirror', 0.145, 0.19, 0.006, [0.905, 1.318, 1.68], { r: 0.002, rot: [0, -0.1, 0] });
sweep(c, 'trim', [[0.79, 1.1, 1.6], [0.83, 1.13, 1.6], [0.875, 1.19, 1.605], [0.89, 1.235, 1.61]], [[-0.035, -0.022, 0.01], [0.035, -0.022, 0.01], [0.035, 0.022, 0.01], [-0.035, 0.022, 0.01]], { up: [1, 0, 0] });
// Side steps with their raised ends.
{
  const S = [1.09, 1.14, 1.2, 1.26, 1.32, 1.5, 1.8, 2.1, 2.36, 2.42, 2.48, 2.54, 2.6], up = (s: number) => 0.035 * Math.max(smooth(1.33, 1.2, s), smooth(2.36, 2.48, s));
  sweep(c, 'trim', S.map((s): V3 => [0.79, 0.385 + up(s), s]), [[-0.13, -0.035], [0.08, -0.04, 0.015], [0.108, -0.012, 0.012], [0.1, 0.02, 0.012], [-0.13, 0.022]]);
  for (let k = 0; k < 5; k++) flat(c, 'rubber', 0.735 + k * 0.03, 0.752 + k * 0.03, 1.36, 2.34, 0.4085, 1, false);
  for (const s of [1.4, 2.25]) c.box('under', 0.26, 0.04, 0.05, [0.62, 0.36, s], { r: 0.005 });
}
wiper(c, 'front', [-0.06, 1.245], [0.46, 1.3], { only: 'body' });
wiper(c, 'front', [-0.6, 1.245], [-0.1, 1.3], { only: 'body' });

/* ---- Inside and underneath ---- */
cockpit(c, {
  floor: 0.56, dash: { s: 1.74, y: 1.235, to: 1.43 }, half: 0.74, steer: [-0.36, 1.15, 1.84], screen: [0.24, 0.14], end: 3.6,
  rows: [{ s: 2.29, y: 0.78, x: 0.36, w: 0.52, back: 0.66 }, { s: 2.98, y: 0.84, x: 0.26, w: 0.46, back: 0.56 }],
});
c.box('mirror', 0.24, 0.065, 0.025, [0, 1.62, 1.8], { r: 0.012, single: true });
flat(c, 'liner', -0.52, 0.52, 0.3, 3.6, 0.46, -1);
flat(c, 'liner', 0.52, 0.8, 1.14, 2.55, 0.445, -1, false);
block(c, 'liner', 0.09, 0.12, 3.3, [0.42, 0.42, 1.95]);
pipe(c, c.meta.exhaust[0], 0.028);
c.rod('silver', [0.31, 0.35, 3.62], [-0.31, 0.35, 3.62], 0.055, { seg: 16, single: true });
for (const s of [fo, fo + wb]) c.rod('under', [0.6, 0.37, s], [-0.6, 0.37, s], 0.05, { seg: 12, single: true });
c.ball('under', 0.15, 0.13, 0.15, [0, 0.37, fo + wb], { single: true, seg: 14 });
nearOnly(c);
export default c;
