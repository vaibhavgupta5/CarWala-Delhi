/**
 * Mahindra Scorpio-N (2022 on): 4662 x 1917 x 1857 mm with rails, wheelbase 2750.
 * Read off straight side, front and rear pictures (perspective taken out) at the published size.
 */
import { stack, curve, type Pt, type V3 } from '../engine.ts';
import { Car } from '../parts.ts';
import { wiper } from '../common.ts';
import { block, cockpit, coarse, eye, flat, grip, honeycomb, loft, onSkin, pipe, smooth, sweep, wheelhouse, nearOnly } from '../ladder.ts';

const L = 4.662, W = 1.917, H = 1.857, fo = 0.831, wb = 2.75;
const c = new Car({
  id: 'shera', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.468, -0.012], n: [0, 0, -1], w: 0.5, h: 0.12 }, rear: { p: [0, 0.905, 4.602], n: [0, 0.04, 1], w: 0.5, h: 0.12 } },
  head: [0.7, 0.98, 0.25], exhaust: [[-0.5, 0.33, 4.4]],
  driver: { hip: [-0.38, 0.76, 2.28], wheel: [-0.38, 1.17, 1.8], pedals: [0, 0.6, 1.35], lean: 0.28 },
  wheel: {
    // 18-inch alloy: five pairs of splayed blades, machined over black.
    rim: 0.61, width: 0.255, n: 5, colour: 0xc6c9cc, accent: 0x17181a, metal: 0.9, rough: 0.24, thick: 0.03, cap: 0.33, capColour: 'accent', nuts: [5, 0.26],
    windows: [
      [[-9, 0.92, 0.03], [13, 0.92, 0.03], [0, 0.42, 0.02], [-6, 0.42, 0.02], [-14, 0.58, 0.04]],
      [[29, 0.92, 0.03], [51, 0.92, 0.03], [47, 0.6, 0.04], [53, 0.35, 0.02], [15, 0.35, 0.02], [24, 0.6, 0.04]],
    ],
    back: { drop: 0.014, windows: [
      [[-7, 0.89, 0.04], [10, 0.89, 0.04], [-1, 0.52, 0.03], [-5, 0.52, 0.03], [-11, 0.62, 0.04]],
      [[31, 0.89, 0.04], [48, 0.89, 0.04], [45, 0.62, 0.04], [43, 0.5, 0.04], [30, 0.5, 0.04], [27, 0.62, 0.04]],
    ] },
    dish: [[0, -0.02], [0.2, -0.02], [0.34, -0.018], [0.6, -0.012], [0.86, -0.004], [0.96, -0.006]],
  },
  aero: 'roof',
});

/* ---- Body: one skin from bumper to roof ---- */
const plan = curve([[0, 0], [0.3, 0.012], [0.5, 0.045], [0.65, 0.095], [0.76, 0.165], [0.85, 0.275], [0.905, 0.43], [0.935, 0.66]]);
const nose = curve([[0.28, 0.12], [0.36, 0.045], [0.42, 0.006], [0.5, 0], [0.6, 0.006], [0.68, 0.022], [0.745, 0.026], [0.782, 0.016, 0], [0.84, 0.032], [0.95, 0.05], [1.07, 0.078], [1.2, 0.16], [1.35, 0.3]]);
const bonnet = curve([[0.05, 1.055], [0.1, 1.083], [0.19, 1.132], [0.32, 1.18], [0.66, 1.255], [1.0, 1.305], [1.25, 1.332], [5, 1.34]]);
const roof = curve([[1.6, 1.6], [1.8, 1.7], [1.98, 1.756], [2.2, 1.788], [2.6, 1.81], [3.1, 1.813], [3.7, 1.802], [4.2, 1.778], [4.5, 1.76]]);
const scr = (x: number, s: number) => 1.33 + (s - 1.215 - 0.22 * x * x) * 0.635;
const mx = (a: number, b: number, k: number) => { const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.min(a, b) - h * h * k * 0.25; };
const mn = (a: number, b: number, k: number) => -mx(-a, -b, k);
const top = (x: number, s: number) => mn(bonnet(s) - 0.1 * x * x - 0.024 * smooth(0.0, 0.085, x - 0.325 - 0.07 * s) * smooth(0.1, 0.45, s), mx(scr(x, s), roof(s) - 0.12 * x * x, 0.05), 0.04);
const under = curve([[0.0, 0.31], [0.4, 0.3], [0.7, 0.36], [1.5, 0.335], [3.1, 0.335], [4.1, 0.37], [4.45, 0.35], [4.7, 0.36]]);
const tail = curve([[0.33, 4.6], [0.7, 4.6], [0.95, 4.598], [1.1, 4.59], [1.24, 4.57], [1.34, 4.525], [1.68, 4.35], [1.8, 4.29]]);
// Haunches over the wheels: the skin swells below a crest line and folds in above it.
const crestF = curve([[0.4, 1.035], [0.7, 1.095], [0.95, 1.098], [1.2, 1.06], [1.5, 0.97]]), crestR = curve([[2.85, 0.9], [3.15, 1.02], [3.45, 1.082], [3.8, 1.075], [4.3, 0.99]]);
const swell = (y: number, k: number) => (y < k ? smooth(k - 0.34, k - 0.03, y) : 1 - smooth(-0.015, 0.1, y - k));
const flank = stack([
    { at: 0.3, v: [[0.3, 0.86], [0.9, 0.885], [3.6, 0.89], [4.5, 0.87]] },
    { at: 0.42, v: [[0.3, 0.9], [0.9, 0.915], [1.5, 0.89], [3.0, 0.89], [3.6, 0.918], [4.5, 0.9]] },
    { at: 0.6, v: [[0.3, 0.91], [0.8, 0.934], [1.5, 0.914], [3.0, 0.914], [3.6, 0.936], [4.1, 0.93], [4.5, 0.915]], corner: true },
    { at: 0.8, v: [[0.3, 0.912], [0.8, 0.938], [1.5, 0.9], [3.0, 0.9], [3.6, 0.94], [4.1, 0.928], [4.5, 0.905]] },
    { at: 0.96, v: [[0.3, 0.908], [0.8, 0.93], [1.5, 0.91], [3.0, 0.91], [3.6, 0.934], [4.1, 0.916], [4.5, 0.89]] },
    { at: 1.12, v: [[0.3, 0.878], [0.8, 0.888], [1.5, 0.903], [3.0, 0.904], [3.6, 0.908], [4.1, 0.893], [4.5, 0.865]] },
    { at: 1.23, v: [[0.3, 0.84], [0.8, 0.84], [1.5, 0.868], [3.0, 0.874], [3.6, 0.876], [4.1, 0.862], [4.5, 0.832]] },
    { at: 1.32, v: [[0.3, 0.8], [1.0, 0.79], [1.5, 0.826], [3.0, 0.838], [3.6, 0.84], [4.1, 0.826], [4.5, 0.79]] },
    { at: 1.5, v: [[1.4, 0.74], [2.5, 0.762], [3.6, 0.764], [4.5, 0.722]] },
    { at: 1.66, v: [[1.4, 0.668], [2.5, 0.69], [3.6, 0.69], [4.5, 0.65]] },
    { at: 1.83, v: [[1.4, 0.58], [2.5, 0.602], [4.5, 0.57]] },
]);
const sides = (y: number, s: number) => flank(y, s) + 0.022 * (smooth(0.42, 0.7, s) * smooth(1.5, 1.05, s) * swell(y, crestF(s)) + smooth(2.85, 3.3, s) * smooth(4.35, 4.0, s) * swell(y, crestR(s)));
c.solid({
  name: 'body', s: [-0.04, 4.72], y: [0.25, 1.87], x: 1.0, spineY: 0.9, spine: [0.58, 4.0], res: 0.05, bend: 17,
  top, bottom: (_x, s) => under(s),
  side: sides,
  front: (x, y) => plan(x) + nose(y) * (1 + 0.25 * x), rear: (x, y) => tail(y) - 0.21 * x * x - 0.4 * Math.max(0, x - 0.66) ** 2,
  rTop: [[0, 0.03], [0.4, 0.05], [1.3, 0.05], [1.9, 0.05], [4.5, 0.05]], rFront: 0.045, rRear: 0.05, rBottom: 0.025,
});
c.cut('body', { view: 'side', shape: (s, y) => y - under(s) - 0.006, to: null, facing: -2, res: 0.03 });
// Rear bumper: its own block, standing out below the tailgate and flush with the cladding.
const rbTop = (x: number, s: number) => 0.592 - 0.07 * smooth(4.45, 4.06, s) + 0.012 * smooth(0.6, 0.9, x);
c.cut('body', { view: 'side', shape: (s, y) => Math.max(y - rbTop(0, s) + 0.025, 4.2 - s), to: null, facing: -2 });
const lipR = curve([[0.33, 4.55], [0.4, 4.632], [0.47, 4.657], [0.57, 4.66], [0.62, 4.655]]);
c.solid({
  name: 'rb', s: [4.0, 4.72], y: [0.28, 0.66], x: 1.0, spineY: 0.48, spine: [4.24, 4.42], res: 0.05, bend: 18,
  top: rbTop, bottom: (_x, s) => under(s) + 0.004, side: (y, s) => sides(y, s) + 0.014,
  front: () => 4.066, rear: (x, y) => lipR(y) - 0.21 * x * x - 0.4 * Math.max(0, x - 0.66) ** 2, rTop: 0.014, rFront: 0.004, rRear: 0.045, rBottom: 0.025,
}, 'trim');


/* ---- Arches and cladding ---- */
wheelhouse(c, 'body', [[0.43, 0.25], [0.43, 0.43], [0.478, 0.647, 's'], [0.6, 0.796, 's'], [0.822, 0.852, 's'], [1.06, 0.796, 's'], [1.205, 0.647, 's'], [1.275, 0.43], [1.275, 0.25]], 0.58);
wheelhouse(c, 'body', [[3.16, 0.25], [3.16, 0.4], [3.23, 0.61, 's'], [3.365, 0.785, 's'], [3.585, 0.845, 's'], [3.81, 0.785, 's'], [3.95, 0.61, 's'], [4.02, 0.4], [4.02, 0.25]], 0.58);
const clad: Pt[] = [
  // Front flare, sill band, rear flare, all one black piece.
  [0.372, 0.2], [0.376, 0.46], [0.415, 0.665, 's'], [0.55, 0.85, 's'], [0.822, 0.922, 's'], [1.11, 0.86, 's'], [1.26, 0.72, 's'], [1.36, 0.56, 's'], [1.43, 0.462, 0.05],
  [1.66, 0.52, 0.05], [2.86, 0.52, 0.06], [3.05, 0.452, 0.05], [3.13, 0.56, 's'], [3.2, 0.7, 's'], [3.34, 0.85, 's'], [3.585, 0.915, 's'], [3.85, 0.85, 's'], [3.99, 0.69, 's'], [4.075, 0.5], [4.075, 0.2],
];
c.cut('body', { view: 'side', shape: coarse(clad), to: 'trim', depth: -0.013, from: ['paint'], facing: 0.3 });
// Bright insert low on the doors.
c.cut('body', { view: 'side', shape: [[1.5, 0.342], [1.68, 0.408, 0.02], [2.85, 0.408, 0.02], [3.02, 0.342]], to: 'silver', depth: -0.01, from: ['trim'], facing: 0.1 });

/* ---- Glass ---- */
const belt: Pt[] = [[1.52, 1.198], [2.0, 1.213], [2.846, 1.233], [3.0, 1.24, 's'], [3.143, 1.256, 's'], [3.27, 1.282, 's'], [3.4, 1.302, 's'], [3.55, 1.31], [3.9, 1.322]];
c.window('body', 'front', [[-0.79, 1.352, 0.03], [0.79, 1.352, 0.03], [0.755, 1.45, 's'], [0.69, 1.6, 's'], [0.638, 1.71, 0.05], [0.3, 1.735, 's'], [-0.3, 1.735, 's'], [-0.638, 1.71, 0.05], [-0.69, 1.6, 's'], [-0.755, 1.45, 's']], { glass: 'screen', seal: 0.03, facing: 0.25, sealTo: 'gloss' });
// Black pillars between the side windows, sail at the mirror.
c.cut('body', { view: 'side', shape: [[2.44, 1.222], [2.44, 1.68], [2.7, 1.688], [2.7, 1.23]], to: 'gloss', facing: 0.1, from: ['paint'] });
c.cut('body', { view: 'side', shape: [[3.36, 1.298], [3.36, 1.692], [3.62, 1.7], [3.62, 1.314]], to: 'gloss', facing: 0.1, from: ['paint'] });
c.window('body', 'side', [[1.5, 1.21, 0.01], [1.62, 1.35], [1.8, 1.51, 's'], [1.94, 1.6, 's'], [2.08, 1.65, 's'], [2.465, 1.668, 0.02], [2.455, 1.226, 0.012]], { seal: 0.014, sealTo: 'gloss' });
c.window('body', 'side', [[2.66, 1.24, 0.012], [2.665, 1.676, 0.02], [3.38, 1.68, 0.03], [3.385, 1.318, 0.03], [3.27, 1.297, 's'], [3.145, 1.27, 's'], [3.0, 1.253, 's'], [2.846, 1.244]], { seal: 0.014, sealTo: 'gloss' });
c.window('body', 'side', [[3.575, 1.324, 0.02], [3.555, 1.692, 0.02], [3.93, 1.69, 0.06], [4.075, 1.48, 0.05], [4.03, 1.334, 0.06]], { seal: 0.03, sealTo: 'gloss', depth: 0.001 });
c.window('body', 'rear', [[-0.62, 1.31, 0.02], [0.62, 1.31, 0.02], [0.553, 1.688, 0.03], [-0.553, 1.688, 0.03]], { seal: 0.05, sealTo: 'gloss', depth: 0.001, where: (p) => p[2] > 3 });
c.cut('body', { view: 'rear', shape: [[-0.655, 1.255], [0.655, 1.255], [0.57, 1.74], [-0.57, 1.74]], to: 'gloss', facing: 0.3, from: ['paint'], where: (p) => p[2] > 4.2 });
{
  // Cowl panel over the hollow at the foot of the screen.
  const s0 = (x: number) => 1.205 + 0.21 * x * x, s1 = (x: number) => 1.262 + 0.22 * x * x, X = [0, 0.15, 0.3, 0.45, 0.58, 0.69, 0.76], m = c.parts;
  c.cut('body', { view: 'top', shape: (s, x) => Math.max(s0(x) - s, s - s1(x), Math.abs(x) - 0.76), to: null, facing: 0.3 });
  const row = X.map((x) => [s0(x) - 0.006, (s0(x) + s1(x)) / 2 - 0.01, s1(x) + 0.006].map((s) => { const h = c.hit('top', s, x)!; return m.add([x, h.p[1] - 0.003, s], [0, 0.97, -0.24]); }));
  for (let i = 0; i < X.length - 1; i++) for (const k of [0, 1]) m.tri(row[i][k], row[i + 1][k + 1], row[i + 1][k], 'trim'), m.tri(row[i][k], row[i][k + 1], row[i + 1][k + 1], 'trim');
}
c.lining('body', (p) => p[2] > 1.3 && p[2] < 4.6 && p[1] > 0.55, 'dash');

/* ---- Panel gaps ---- */
const all = { from: ['paint', 'gloss', 'trim', 'silver'], res: 0.006 };
c.gap('body', 'side', [[1.36, 1.245], [1.4, 1.13, 's'], [1.42, 1.0, 's'], [1.425, 0.7, 's'], [1.447, 0.45, 0.02], [1.47, 0.345]], all);
c.gap('body', 'side', [[1.38, 1.23], [1.6, 1.375], [1.79, 1.535, 's'], [1.96, 1.64, 's'], [2.12, 1.688, 's'], [2.55, 1.712], [3.42, 1.716, 0.04], [3.49, 1.66], [3.52, 1.32], [3.566, 1.19, 's'], [3.562, 1.02, 's'], [3.52, 0.9]], all);
c.gap('body', 'side', [[2.585, 1.712], [2.53, 1.45, 's'], [2.497, 1.22, 's'], [2.487, 0.9, 's'], [2.485, 0.345]], all);
c.gap('body', 'side', [[0.34, 1.075], [0.47, 1.105, 's'], [0.7, 1.15, 's'], [0.95, 1.18, 's'], [1.2, 1.205, 's'], [1.36, 1.225]], { width: 0.005, facing: 0.02 });
c.gap('body', 'side', [[0.42, 0.955], [0.5, 0.86]], { width: 0.004 });
c.gap('body', 'side', [[4.3, 1.04], [4.27, 0.9, 's'], [4.18, 0.8, 's'], [4.0, 0.72]], { width: 0.004 });
c.gap('body', 'side', [[3.83, 1.08], [3.83, 1.0, 0.05], [4.03, 1.0, 0.05], [4.03, 1.15, 0.05], [3.83, 1.15, 0.05], [3.83, 1.079]], { width: 0.004 });
c.gap('body', 'rear', [[0.668, 1.25], [0.668, 0.6]], { width: 0.006, res: 0.006, from: ['paint', 'gloss'], where: (p) => p[2] > 3 });

/* ---- Face ---- */
const grille: Pt[] = [[-0.5, 1.052, 0.01], [0.5, 1.052, 0.01], [0.49, 0.91, 0.04], [0.405, 0.826, 0.04], [0.31, 0.803, 0.04], [-0.31, 0.803, 0.04], [-0.405, 0.826, 0.04], [-0.49, 0.91, 0.04]];
c.cut('body', { view: 'front', shape: grille, to: 'mesh', depth: 0.05, wall: 'gloss', facing: 0.02 });
for (const [y, x] of [[1.0, 0.485], [0.95, 0.483], [0.9, 0.465], [0.85, 0.41]] as const) c.strip('trim@near', 'front', [[0, y], [x, y]], 0.018, 0.018, { lift: -0.044, axis: true, step: 0.09 });
for (const [a, b] of [[0.131, 0.114], [0.287, 0.256], [0.425, 0.385]]) {
  c.strip('silver', 'front', [[a, 1.03], [a - (a - b) * 0.15, 0.99, 0.02], [b, 0.835]], 0.028, 0.03, { lift: -0.022, axis: true, step: 0.05 });
  c.strip('trim@near', 'front', [[a + 0.017, 1.03], [b + 0.017, 0.835]], 0.01, 0.024, { lift: -0.026, axis: true, step: 0.1 });
}
// Chrome lintel running out over the lamps; blank shield in the middle, camera below it.
c.strip('chrome', 'front', [[0, 1.063], [0.47, 1.063], [0.52, 1.054], [0.55, 1.043]], 0.02, 0.013, { lift: -0.004, step: 0.03, taper: [[0, 1], [0.86, 1], [1, 0.4]] });
const gs = c.hit('front', 0, 0.96)!.p[2];
c.plate('housing', 'front', [[-0.078, 1.035], [0.078, 1.035], [0.055, 0.925, 0.01], [0.025, 0.878, 0.01], [-0.025, 0.878, 0.01], [-0.055, 0.925, 0.01]], gs + 0.02, gs + 0.005, { single: true });
c.plate('chrome', 'front', [[-0.055, 1.018], [0.055, 1.018], [0.0, 0.93]], gs + 0.005, gs - 0.003, { single: true });
c.ball('gloss', 0.012, 0.012, 0.008, [0, 0.9, gs + 0.004], { seg: 10, single: true });
// Head lamps: two squared projectors in their light frames, a row of LEDs below.
c.lamp('body', [
  { view: 'front', shape: [[0.514, 1.02, 0.01], [0.56, 1.045, 0.02], [0.72, 1.072, 's'], [0.98, 1.068], [0.98, 0.93], [0.84, 0.925], [0.6, 0.876, 0.02], [0.514, 0.876, 0.01]] },
  { view: 'side', shape: [[0.05, 1.074], [0.33, 1.074], [0.46, 1.043, 0.012], [0.4, 0.955, 0.02], [0.3, 0.93], [0.05, 0.9]] },
  { view: 'front', shape: [[0.514, 1.02, 0.01], [0.56, 1.045, 0.02], [0.72, 1.072, 's'], [0.98, 1.068], [0.98, 0.93], [0.84, 0.925], [0.6, 0.876, 0.02], [0.514, 0.876, 0.01]] },
], { depth: 0.055, bowl: 'housing' });
const at = (x: number, y: number, d: number): V3 => { const h = c.hit('front', x, y)!; return [h.p[0], h.p[1], h.p[2] + d]; };
c.strip('chrome', 'front', [[0.55, 1.03], [0.72, 1.054], [0.86, 1.056]], 0.012, 0.008, { lift: -0.018, step: 0.04, taper: [[0, 0.4], [0.3, 1], [1, 0.5]] });
for (const [x, y, w, tilt] of [[0.632, 0.977, 0.05, 0.2], [0.79, 0.985, 0.045, 0.5]] as const) {
  eye(c, at(x, y, 0.045), 0.03, [tilt, 0, -1]);
  const bar = (region: string, pts: Pt[], w: number, lift: number) => sweep(c, region, onSkin(c, 'front', pts, lift, undefined, 0.03), [[-w, -0.004], [w, -0.004], [w, 0.004], [-w, 0.004]]);
  // A light frame right round the projector, on a bright bezel...
  const k = w * 0.84, frame: Pt[] = [[x, y + 0.037], [x + k, y + 0.037, 0.017], [x + k, y - 0.035, 0.017], [x - k, y - 0.035, 0.017], [x - k, y + 0.037, 0.017], [x, y + 0.037]];
  bar('silver', frame, 0.0065, -0.026);
  bar('drl', frame, 0.003, -0.021);
  // ...and a hook hugging it from below, with a tick on the outer side.
  const hook: Pt[] = [[x + w * 1.5, y + 0.004], [x + w * 1.22, y + 0.002, 0.006], [x + w * 1.18, y - 0.03, 0.016], [x + w * 0.8, y - 0.049, 0.012], [x - w * 0.85, y - 0.049, 0.014], [x - w * 1.2, y - 0.024]];
  bar('drl', hook, 0.0032, -0.019);
}
// Row of small clear LEDs along the bottom, the indicator glowing behind them.
for (let i = 0; i < 8; i++) { const x = 0.576 + i * 0.0215; c.box('silver', 0.016, 0.011, 0.008, at(x, 0.899 + i * 0.0036, 0.02), { r: 0.002, seg: 1 }); }
sweep(c, 'ind', onSkin(c, 'front', [[0.57, 0.907], [0.65, 0.92], [0.73, 0.934]], -0.022, undefined, 0.04), [[-0.0022, -0.003], [0.0022, -0.003], [0.0022, 0.003], [-0.0022, 0.003]]);
// Honeycomb intake with the radar panel in the middle.
const intake: Pt[] = [[-0.34, 0.678, 0.02], [0.34, 0.678, 0.02], [0.5, 0.545, 0.01], [-0.5, 0.545, 0.01]];
c.cut('body', { view: 'front', shape: intake, to: 'mesh', depth: 0.045, wall: 'gloss', from: ['paint'], facing: 0.05 });
honeycomb(c, 'gloss@near', 'front', [[0.13, 0.678], [0.34, 0.678], [0.5, 0.545], [0.13, 0.545]], 0.066, 0.042, 0.007, { lift: -0.03, rise: 0.014, inset: 0.002 });
{ const s = c.hit('front', 0.06, 0.61)!.p[2]; c.box('gloss', 0.25, 0.115, 0.012, [0, 0.611, s + 0.024], { r: 0.004, single: true }); }
// Lower mask, number plate board, brushed skid plate with its three humps.
c.cut('body', { view: 'front', shape: [[-0.45, 0.528, 0.05], [0.45, 0.528, 0.05], [0.615, 0.376], [-0.615, 0.376]], to: 'trim', from: ['paint'], depth: -0.008, facing: 0.05 });
c.cut('body', { view: 'front', shape: [[0.31, 0.44, 0.01], [0.43, 0.44, 0.01], [0.49, 0.388], [0.31, 0.388]], to: 'mesh', wall: 'trim', from: ['trim'], depth: 0.03, facing: 0.05 });
c.cut('body', { view: 'front', shape: [[-0.62, 0.374], [0.62, 0.374], [0.66, 0.2], [-0.66, 0.2]], to: 'silver', from: ['paint'], depth: -0.012, facing: 0.02 });
c.cut('body', { view: 'front', shape: [[0.62, 0.4], [1, 0.42], [1, 0.2], [0.66, 0.2]], to: 'trim', from: ['paint'], facing: 0.02, depth: -0.006 });
for (const [x, w] of [[0, 0.1], [0.4, 0.1]] as const) {
  const s = c.hit('front', x, 0.342)!.p[2];
  c.box('silver', w * 2, 0.03, 0.02, [x, 0.342, s - 0.012], { r: 0.008, seg: 2, single: x === 0, rot: [0.45, x ? -0.12 : 0, 0] });
}
c.box('trim', 0.56, 0.135, 0.016, [0, 0.468, -0.004], { r: 0.006, single: true });
// Fog lamps in their glowing frames.
{
  const o: Pt[] = [[0.605, 0.676, 0.02], [0.838, 0.686, 0.03], [0.85, 0.5, 0.035], [0.672, 0.497, 0.035]];
  c.cut('body', { view: 'front', shape: [[0.585, 0.688, 0.02], [0.85, 0.7, 0.035], [0.866, 0.486, 0.04], [0.662, 0.482, 0.04]], to: 'gloss', depth: 0.016, wall: 'gloss', from: ['paint'], facing: 0.1 });
  c.cut('body', { view: 'front', shape: [[0.64, 0.655, 0.02], [0.82, 0.663, 0.02], [0.83, 0.52, 0.02], [0.69, 0.518, 0.02]], to: 'housing', depth: 0.02, wall: 'housing', from: ['gloss'], facing: 0.1 });
  const p = onSkin(c, 'front', [[0.625, 0.664], [0.828, 0.674, 0.03], [0.84, 0.51, 0.035], [0.69, 0.507]], -0.012, undefined, 0.025);
  sweep(c, 'silver', p, [[-0.011, -0.006], [0.011, -0.006], [0.011, 0.008, 0.004], [-0.011, 0.008, 0.004]]);
  sweep(c, 'drl', p.map((q): V3 => [q[0], q[1], q[2] - 0.0035]), [[-0.005, -0.006], [0.005, -0.006], [0.005, 0.009], [-0.005, 0.009]]);
  void o;
  c.box('silver', 0.085, 0.045, 0.04, at(0.69, 0.628, 0.022), { r: 0.012, seg: 2, rot: [0, 0.35, 0] });
  eye(c, at(0.692, 0.628, -0.002), 0.017, [0.25, 0, -1], { collar: 'gloss' });
  const q = c.hit('front', 0.76, 0.545)!;
  c.lathe('trim', [q.p[0], q.p[1], q.p[2] + 0.03], [0.2, 0, -1], [[0, 0.003], [0.012, 0.002], [0.014, -0.004]], { seg: 12 });
}

/* ---- Tail: tall stacks beside the glass, blocks below ---- */
c.lamp('body', [
  { view: 'rear', shape: [[0.578, 1.655, 0.01], [0.8, 1.655], [0.99, 1.4], [0.99, 1.043], [0.678, 1.043, 0.006], [0.678, 1.235]] },
  { view: 'side', shape: [[4.235, 1.66], [4.4, 1.66], [4.8, 1.4], [4.8, 1.043], [4.33, 1.043, 0.012], [4.28, 1.215, 0.02], [4.385, 1.325, 0.04], [4.318, 1.45]] },
  { view: 'rear', shape: [[0.578, 1.655, 0.01], [0.8, 1.655], [0.99, 1.4], [0.99, 1.043], [0.678, 1.043, 0.006], [0.678, 1.235]] },
], { depth: 0.032, lens: 'lensRed', bowl: 'soot' });
{
  // One ribbon of light: down beside the glass, out over the shoulder, back in along the foot.
  const pick = (view: 'rear' | 'side', a: number, b: number, d: number): V3 => { const h = c.hit(view, a, b)!; return [h.p[0] - h.n[0] * d, h.p[1] - h.n[1] * d, h.p[2] - h.n[2] * d]; };
  const run = (d: number, k: number): V3[] => [
    ...[1.635, 1.56, 1.48, 1.4, 1.34, 1.29].map((y) => pick('rear', 0.606 + (1.635 - y) * 0.2 + k + 0.06 * smooth(1.38, 1.27, y), y, d)),
    pick('rear', 0.74 + k, 1.25, d), pick('rear', 0.785 + k * 0.5, 1.232, d), pick('side', 4.37 - k, 1.215, d), pick('side', 4.352 - k, 1.18, d), pick('side', 4.352 - k, 1.1, d), pick('side', 4.37 - k, 1.072 - k * 0.3, d), pick('rear', 0.785, 1.066 - k * 0.3, d), pick('rear', 0.7, 1.066 - k * 0.3, d),
  ];
  sweep(c, 'tail', run(0.02, 0.004), [[-0.012, -0.003], [0.012, -0.003], [0.012, 0.003], [-0.012, 0.003]], { up: [1, 0, 0.6] });
  sweep(c, 'stop', run(0.022, 0.026), [[-0.004, -0.003], [0.004, -0.003], [0.004, 0.003], [-0.004, 0.003]], { up: [1, 0, 0.6] });
  // Dark back of the lamp as seen from the cabin.
  sweep(c, 'dash', [1.7, 1.5, 1.34].map((y): V3 => pick('rear', 0.62, y, 0.07)), [[-0.08, -0.004], [0.06, -0.004], [0.06, 0.004], [-0.08, 0.004]], { up: [0, 0.3, 1] });
}
c.strip('bowl', 'rear', [[0.7, 1.178], [0.785, 1.178]], 0.052, 0.006, { lift: -0.024, step: 0.05 });
c.strip('ind', 'rear', [[0.71, 1.178], [0.775, 1.178]], 0.03, 0.006, { lift: -0.018, step: 0.05 });
c.strip('silver', 'rear', [[0.682, 1.128], [0.8, 1.128]], 0.026, 0.012, { lift: -0.002, step: 0.04 });
c.strip('silver', 'side', [[4.36, 1.128], [4.45, 1.128]], 0.026, 0.012, { lift: -0.002, step: 0.04, taper: [[0, 0.3], [0.5, 1], [1, 1]] });
c.strip('reverse', 'rear', [[0.695, 1.128], [0.785, 1.128]], 0.012, 0.004, { lift: 0.0085, step: 0.05 });
// Tailgate: recess for the plate, handle garnish, blank badges.
c.cut('body', { view: 'rear', shape: [[-0.4, 1.0, 0.02], [0.4, 1.0, 0.02], [0.31, 0.79, 0.04], [-0.31, 0.79, 0.04]], to: '=', wall: 'paint', depth: 0.02, from: ['paint'] });
c.box('trim', 0.54, 0.14, 0.012, [0, 0.905, 4.592], { r: 0.006, single: true });
{
  const y = 1.075, s = c.hit('rear', 0, y)!.p[2];
  c.box('paint', 0.26, 0.05, 0.02, [0, 1.03, c.hit('rear', 0, 1.03)!.p[2] + 0.004], { r: 0.01, seg: 3, single: true });
  c.plate('chrome', 'rear', [[-0.052, 1.118], [0.052, 1.118], [0.0, 1.045]], s - 0.004, s + 0.007, { single: true });
  for (const [x, w] of [[-0.52, 0.2], [0.53, 0.16]] as const) c.box('chrome', w, 0.03, 0.006, [x, 1.155, c.hit('rear', 0.52, 1.155)!.p[2] - 0.002], { r: 0.003, single: true, rot: [0, x * 0.42, 0] });
}
// Rear bumper: ribbed black band, bright line round the fog lamps, skid plate.
c.gap('rb', 'rear', [[0, 0.545], [0.68, 0.545], [0.86, 0.555]], { from: ['trim'], width: 0.006 });
c.lamp('rb', [{ view: 'rear', shape: [[0.55, 0.508, 0.006], [0.735, 0.512, 0.012], [0.72, 0.432, 0.02], [0.585, 0.432, 0.012]] }], { depth: 0.03, bowl: 'bowl', from: ['trim'] });
c.strip('stop', 'rear', [[0.567, 0.5], [0.592, 0.44]], 0.04, 0.012, { lift: -0.016, step: 0.03 });
c.box('reverse', 0.05, 0.03, 0.01, [0.66, 0.472, c.hit('rear', 0.66, 0.472)!.p[2] - 0.018], { r: 0.004 });
c.strip('chrome', 'rear', [[0, 0.518], [0.745, 0.521, 0.02], [0.728, 0.424, 0.025], [0.578, 0.423, 0.01], [0.545, 0.5]], 0.011, 0.009, { lift: 0.002, step: 0.05 });
c.cut('rb', { view: 'rear', shape: [[-0.54, 0.402], [0.54, 0.402], [0.58, 0.2], [-0.58, 0.2]], to: 'silver', from: ['trim'], depth: -0.01, facing: 0.02 });
for (const x of [0.28, 0.5]) { const h = c.hit('rear', x, 0.47)!; c.lathe('gloss', h.p, h.n, [[0, 0.006], [0.011, 0.005], [0.0125, 0.001]], { seg: 12 }); }

/* ---- Pressed lines ---- */
c.crease('body', 'side', [[1.45, 0.6], [3.02, 0.6]]);
c.crease('body', 'front', [[-0.9, 0.782], [0.9, 0.782]]);

/* ---- Sides ---- */
// The chrome belt that turns up behind the last window: the scorpion's tail.
c.strip('chrome', 'side', [...belt, [4.0, 1.325], [4.09, 1.345, 's'], [4.125, 1.41, 's'], [4.11, 1.485, 's'], [4.04, 1.61, 's'], [3.985, 1.682, 's'], [3.9, 1.71, 's'], [3.8, 1.716], [3.52, 1.714]], 0.015, 0.009, { lift: -0.002, step: 0.05, taper: [[0, 0.6], [0.5, 0.8], [0.66, 1], [0.8, 1.9], [0.92, 1.6], [1, 0.5]] });
grip(c, 2.296, 1.085, { w: 0.255 });
grip(c, 3.352, 1.112, { w: 0.255 });
for (const [s, y] of [[2.296, 1.085], [3.352, 1.112]]) c.box('chrome', 0.004, 0.009, 0.15, [c.hit('side', s, y)!.p[0] + 0.0335, y, s], { r: 0.001 });
// Mirrors.
c.box('paint', 0.215, 0.145, 0.165, [0.965, 1.322, 1.68], { r: 0.06, seg: 4, rot: [0.1, -0.14, -0.04] });
c.box('gloss', 0.21, 0.05, 0.155, [0.962, 1.248, 1.682], { r: 0.022, seg: 3, rot: [0.05, -0.14, 0.03] });
c.box('ind', 0.13, 0.012, 0.03, [0.998, 1.262, 1.615], { r: 0.004, seg: 1, rot: [0, -0.32, 0] });
c.box('mirror', 0.165, 0.115, 0.006, [0.968, 1.315, 1.762], { r: 0, rot: [0, -0.14, 0] });
c.box('trim', 0.13, 0.035, 0.09, [0.862, 1.232, 1.67], { r: 0.014, seg: 1 });
// Side step.
sweep(c, 'trim', [1.4, 1.46, 1.55, 1.7, 2.2, 2.7, 2.9, 3.0, 3.06].map((s): V3 => [0.752 + 0.055 * Math.min(smooth(1.38, 1.55, s), smooth(3.08, 2.9, s)), 0.298, s]), [[-0.14, -0.018], [0.06, -0.024, 0.012], [0.092, -0.006, 0.012], [0.085, 0.018, 0.01], [-0.14, 0.02]]);
for (let k = 0; k < 4; k++) flat(c, 'rubber', 0.785 + k * 0.026, 0.8 + k * 0.026, 1.6, 2.86, 0.3185, 1, false);
// Mud flaps.
c.plate('trim', 'rear', [[0.66, 0.2, 0.02], [0.9, 0.2, 0.02], [0.91, 0.42], [0.66, 0.42]], 4.028, 4.04);
c.plate('trim', 'rear', [[0.66, 0.22, 0.02], [0.88, 0.22, 0.02], [0.89, 0.42], [0.66, 0.42]], 1.285, 1.297);

/* ---- Roof ---- */
loft(c, 'paint@spoiler', ([[0, 0], [0.15, 0], [0.3, 0], [0.45, 0], [0.56, 0], [0.592, -0.006], [0.617, -0.02], [0.636, -0.045], [0.65, -0.085]] as const).map(([x, d]): V3[] => {
  const y = (s: number) => roof(s) - 0.12 * x * x + d, e = 4.43 - 0.16 * x * x - 0.25 * Math.max(0, -d), z = 1.705 - 0.05 * x * x;
  const low = (h: number, s: number): V3 => [x, Math.min(h, y(s) - 0.004), s];
  return [[x, y(4.1) - 0.006, 4.1], [x, y(4.14) + 0.006, 4.14], [x, y(4.28) + 0.007, 4.28], [x, y(e) + 0.002, e - 0.012], [x, y(e) - 0.01, e], low(y(e) - 0.034, e - 0.008), low(z, 4.372 - 0.2 * x * x), low(1.672 - 0.06 * x * x, 4.325 - 0.21 * x * x)];
}), { sharp: [5], away: [0, 1, 0] });
c.box('stop', 0.42, 0.018, 0.03, [0, 1.712, 4.378], { r: 0.004, single: true, rot: [0.5, 0, 0] });
// Sunroof glass and its shut line.
c.cut('body', { view: 'top', shape: [[2.02, -0.43, 0.05], [3.12, -0.43, 0.05], [3.12, 0.43, 0.05], [2.02, 0.43, 0.05]], to: 'gloss', from: ['paint'], facing: 0.4, where: (p) => p[1] > 1.6 });
c.gap('body', 'top', [[2.56, -0.43], [2.56, 0.43]], { from: ['gloss'], width: 0.006 });
{
  const X = 0.545, y = (s: number) => c.hit('top', s, X, 'body')!.p[1], p: V3[] = [];
  for (let i = 0; i <= 22; i++) { const s = 2.12 + (1.92 * i) / 22; p.push([X - 0.018 * smooth(2.45, 2.12, s), y(s) + 0.05 * Math.min(smooth(2.09, 2.36, s), smooth(4.06, 3.8, s)) - 0.003, s]); }
  sweep(c, 'silver', p, [[-0.018, 0], [0.02, -0.004], [0.02, 0.012, 0.006], [0, 0.024, 0.01], [-0.018, 0.014, 0.006]]);
  for (const [a, b] of [[2.14, 2.42], [2.98, 3.16], [3.78, 4.02]]) sweep(c, 'gloss', p.filter((q) => q[2] > a - 0.05 && q[2] < b + 0.05).map((q): V3 => [q[0], q[1], q[2]]), [[-0.014, -0.058], [0.016, -0.058], [0.016, 0], [-0.014, 0]]);
}
c.solid({ name: 'fin', s: [3.8, 4.06], y: [1.74, 1.88], x: 0.06, spineY: 1.79, spine: [3.92, 3.98], res: 0.02, top: (_x, s) => 1.792 + 0.062 * smooth(3.83, 3.98, s), bottom: () => 1.77, side: (y) => 0.034 - Math.max(0, y - 1.79) * 0.45, front: () => 3.83, rear: (_x, y) => 4.02 - Math.max(0, y - 1.79) * 0.3, rTop: 0.008, rFront: 0.01, rRear: 0.008 }, 'gloss');
wiper(c, 'front', [0.52, 1.36], [-0.14, 1.39], { only: 'body' });
wiper(c, 'front', [-0.08, 1.352], [-0.66, 1.41], { only: 'body' });
wiper(c, 'rear', [-0.02, 1.285], [0.38, 1.4], { only: 'body' });

/* ---- Inside and underneath ---- */
flat(c, 'liner', 0.45, 0.88, 1.27, 3.17, 0.405, -1, false);
cockpit(c, {
  floor: 0.5, dash: { s: 1.76, y: 1.22, to: 1.32 }, half: 0.78, steer: [-0.38, 1.15, 1.83], screen: [0.24, 0.15], end: 4.45,
  rows: [{ s: 2.3, y: 0.79, x: 0.38, w: 0.53, back: 0.66 }, { s: 3.08, y: 0.83, x: 0, w: 1.36, back: 0.62 }, { s: 3.84, y: 0.9, x: 0.28, w: 0.48, back: 0.52 }],
});
c.box('mirror', 0.24, 0.065, 0.025, [0, 1.6, 1.86], { r: 0.012, single: true });
flat(c, 'liner', -0.57, 0.57, 0.45, 4.45, 0.37, -1);
block(c, 'liner', 0.09, 0.12, 3.8, [0.44, 0.36, 2.35]);
pipe(c, c.meta.exhaust[0], 0.03);
c.lathe('rubber', [0, 0.4, 4.12], [0, -1, 0], [[0, 0.03], [0.22, 0.03], [0.26, 0.09], [0.35, 0.09], [0.37, 0.05], [0.37, -0.06]], { seg: 30, single: true });
for (const s of [fo, fo + wb]) c.rod('under', [0.62, 0.36, s], [-0.62, 0.36, s], 0.055, { seg: 12, single: true });
c.ball('under', 0.15, 0.13, 0.15, [0, 0.36, fo + wb], { single: true, seg: 14 });
nearOnly(c);
export default c;
