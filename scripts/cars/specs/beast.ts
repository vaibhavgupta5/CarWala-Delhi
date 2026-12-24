/**
 * Armoured presidential limousine (the 2018 American state car): no figures are published beyond "about six
 * feet tall", so sizes are measured off a straight side photo and drawing, scaled by its 19.5-inch truck tyres:
 * 7020 x 2060 x 1760 mm, wheelbase 4420. Front, rear and corner photos for the rest.
 */
import { stack, curve, type Pt, type V3 } from '../engine.ts';
import { Car } from '../parts.ts';
import { wiper } from '../common.ts';
import { block, cockpit, eye, flat, grip, loft, onSkin, pipe, smooth, sweep, wheelhouse, nearOnly } from '../ladder.ts';
import { smax, smin } from '../saloon.ts';

const L = 7.02, W = 2.06, H = 1.76, fo = 1.1, wb = 4.42;
const c = new Car({
  id: 'beast', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.462, -0.012], n: [0, 0, -1], w: 0.4, h: 0.13 }, rear: { p: [0, 0.965, 6.874], n: [0, 0.16, 1], w: 0.4, h: 0.13 } },
  head: [0.88, 0.9, 0.35], exhaust: [[-0.62, 0.4, 6.74]],
  driver: { hip: [-0.43, 0.7, 2.82], wheel: [-0.43, 1.1, 2.3], pedals: [0, 0.5, 1.95], lean: 0.28 },
  wheel: {
    // Truck wheel under a ten-slot cover, its nuts showing in the slots.
    rim: 0.6, width: 0.285, n: 10, colour: 0xbfc3c6, metal: 0.9, rough: 0.26, thick: 0.022, cap: 0.2, nuts: [10, 0.76],
    windows: [[[-6.5, 0.9, 0.03], [6.5, 0.9, 0.03], [5.2, 0.6, 0.03], [-5.2, 0.6, 0.03]]],
    dish: [[0, 0.016], [0.3, 0.012], [0.44, 0.006], [0.56, -0.012], [0.9, -0.014], [0.96, -0.024]],
  },
  aero: 'deck',
});

/* ---- Body: one skin from bumper to boot ---- */
const plan = (x: number) => 0.95 * (1 - Math.sqrt(1 - (Math.min(Math.abs(x), 1.05) / 1.06) ** 3.2));
const nose = curve([[0.22, 0.13], [0.3, 0.05], [0.35, 0.012], [0.4, 0], [0.54, 0.004], [0.62, 0.022], [0.75, 0.045], [1.0, 0.085], [1.08, 0.12], [1.3, 0.24]]);
const bonnet = curve([[0.02, 1.0], [0.1, 1.045], [0.22, 1.085], [0.45, 1.135], [0.92, 1.195], [1.39, 1.228], [1.7, 1.246], [8, 1.25]]);
const line = curve([[1.9, 1.56], [2.15, 1.615], [2.42, 1.665], [2.8, 1.717], [3.26, 1.748], [3.97, 1.76], [4.67, 1.754], [5.1, 1.733], [5.35, 1.697], [5.55, 1.635], [5.8, 1.542], [6.1, 1.428], [6.33, 1.343], [6.5, 1.294], [6.65, 1.268], [6.8, 1.252], [7, 1.236]]);
const scr = (x: number, s: number) => 1.25 + (s - 1.665 - 0.3 * x * x) * 0.53;
const crown = (s: number) => 0.115 - 0.07 * smooth(5.5, 6.7, s);
const hood = (x: number, s: number) => bonnet(s) - 0.055 * x * x + 0.014 * Math.max(0, 1 - Math.abs(x) / 0.05) ** 2 * smooth(0.2, 0.9, s) - 0.012 * smooth(0.72, 0.84, x) * smooth(0.3, 0.7, s);
const top = (x: number, s: number) => (s > 2.7 ? line(s) - crown(s) * x * x : smax(hood(x, s), smin(scr(x, s), line(s) - crown(s) * x * x, 0.06), 0.03));
const under = curve([[0.1, 0.27], [0.5, 0.26], [1.6, 0.3], [4.9, 0.31], [5.6, 0.34], [6.2, 0.38], [6.6, 0.41], [6.95, 0.45]]);
const tail = curve([[0.36, 6.84], [0.43, 6.92], [0.5, 6.99], [0.57, 7.014], [0.7, 7.012], [0.76, 6.998], [0.86, 6.928], [0.92, 6.906], [1.1, 6.867], [1.2, 6.846], [1.3, 6.822], [1.9, 6.4]]);
c.solid({
  name: 'body', s: [-0.03, 7.06], y: [0.22, 1.79], x: 1.07, spineY: 0.85, spine: [0.65, 6.3], res: 0.036,
  top, bottom: (_x, s) => under(s),
  side: stack([
    { at: 0.3, v: [[0.3, 0.9], [1.1, 0.96], [1.7, 0.975], [4.9, 0.975], [6.5, 0.94]] },
    { at: 0.45, v: [[0.3, 0.955], [0.8, 1.005], [1.1, 1.015], [1.7, 1.002], [4.9, 1.002], [5.5, 1.016], [6.3, 1.0], [6.8, 0.97]] },
    { at: 0.6, v: [[0.3, 0.968], [0.8, 1.02], [1.1, 1.03], [1.72, 0.985], [3.3, 0.98], [4.7, 0.984], [5.5, 1.03], [6.2, 1.016], [6.8, 0.985]] },
    { at: 0.78, v: [[0.3, 0.966], [0.8, 1.02], [1.1, 1.03], [1.75, 0.984], [3.3, 0.979], [4.7, 0.983], [5.5, 1.029], [6.2, 1.01], [6.8, 0.978]] },
    { at: 0.99, v: [[0.3, 0.955], [0.8, 1.004], [1.1, 1.018], [1.75, 0.991], [3.3, 0.989], [4.7, 0.991], [5.5, 1.012], [6.2, 0.994], [6.8, 0.955]], corner: true },
    { at: 1.1, v: [[0.3, 0.925], [0.8, 0.962], [1.1, 0.975], [1.75, 0.968], [3.3, 0.966], [4.7, 0.967], [5.5, 0.972], [6.2, 0.95], [6.8, 0.912]] },
    { at: 1.2, v: [[0.3, 0.87], [1.1, 0.9], [1.75, 0.93], [3.3, 0.936], [4.7, 0.936], [5.5, 0.922], [6.2, 0.884], [6.8, 0.846]] },
    { at: 1.28, v: [[0.3, 0.8], [1.1, 0.83], [1.75, 0.892], [3.3, 0.905], [4.7, 0.905], [5.5, 0.88], [6.2, 0.815], [6.8, 0.77]] },
    { at: 1.45, v: [[1.75, 0.795], [2.5, 0.818], [4.7, 0.822], [5.5, 0.788], [6.2, 0.715]] },
    { at: 1.62, v: [[1.75, 0.69], [2.8, 0.724], [4.7, 0.726], [5.5, 0.69], [6.2, 0.62]] },
    { at: 1.72, v: [[1.75, 0.62], [2.8, 0.656], [4.7, 0.658], [5.5, 0.62], [6.2, 0.55]] },
    { at: 1.8, v: [[1.75, 0.54], [2.8, 0.58], [4.7, 0.58], [6.2, 0.48]] },
  ]),
  front: (x, y) => plan(x) + nose(y),
  bend: 16, rear: (x, y) => tail(y) - 0.11 * x * x - 2.4 * Math.max(0, x - 0.78) ** 2,
  rTop: [[0, 0.035], [0.5, 0.05], [1.6, 0.05], [2.4, 0.06], [5.4, 0.06], [6.6, 0.045]], rFront: 0.035, rRear: 0.04, rBottom: 0.03,
});
c.cut('body', { view: 'side', shape: (s, y) => y - under(s) - 0.006, to: null, facing: -2, res: 0.03 });

/* ---- Arches ---- */
const arch = (m: number, r: number, t: number): Pt[] => [[m - r, 0.2], [m - r + 0.004, 0.5, 's'], [m - r * 0.88, 0.7, 's'], [m - r * 0.56, t - 0.07, 's'], [m, t, 's'], [m + r * 0.56, t - 0.07, 's'], [m + r * 0.88, 0.7, 's'], [m + r - 0.004, 0.5, 's'], [m + r, 0.2]];
wheelhouse(c, 'body', arch(fo, 0.495, 0.94), 0.64);
wheelhouse(c, 'body', arch(fo + wb, 0.495, 0.95), 0.64);

/* ---- Glass ---- */
const beltY = curve([[1.9, 1.188], [3.0, 1.212], [4.3, 1.232], [5.56, 1.247]]);
const belt: Pt[] = [1.93, 2.4, 3.0, 3.6, 4.3, 5.0, 5.55].map((s): Pt => [s, beltY(s)]);
const over: Pt[] = [[1.93, 1.19], [2.34, 1.49], [2.52, 1.598, 's'], [2.68, 1.652, 's'], [2.88, 1.675, 's'], [3.4, 1.684], [4.4, 1.684], [4.86, 1.672, 's'], [5.05, 1.638, 's'], [5.2, 1.572, 's'], [5.55, 1.247]];
{
  const o: Pt[] = [[-0.78, 1.32, 0.02], [0.78, 1.32, 0.02], [0.8, 1.345], [0.75, 1.47], [0.64, 1.64, 0.03], [0.4, 1.672, 's'], [-0.4, 1.672, 's'], [-0.64, 1.64, 0.03], [-0.75, 1.47], [-0.8, 1.345]];
  c.window('body', 'front', o, { glass: 'screen', seal: 0.022, facing: 0.25, sealTo: 'gloss' });
}
c.cut('body', { view: 'top', shape: (s, x) => Math.max(1.6 + 0.3 * x * x - s, s - (1.79 + 0.22 * x * x), Math.abs(x) - 0.8), to: 'trim', from: ['paint'], facing: 0.3 });
c.cut('body', { view: 'side', shape: [...over, ...belt.slice(0, -1).reverse().slice(0, -1)], to: 'gloss', facing: 0.12, from: ['paint'] });
// Small panes in thick black surrounds: the armoured glass is all frame.
c.window('body', 'side', [[2.1, 1.226, 0.01], [2.39, 1.462], [2.58, 1.58, 's'], [2.76, 1.632, 's'], [2.985, 1.645, 0.012], [2.97, 1.24, 0.012]], { seal: 0.012 });
c.window('body', 'side', [[3.74, 1.25, 0.012], [3.745, 1.648, 0.012], [4.45, 1.648, 0.012], [4.45, 1.262, 0.012]], { seal: 0.012 });
c.window('body', 'side', [[4.735, 1.266, 0.012], [4.735, 1.64, 0.012], [4.9, 1.632, 's'], [5.05, 1.59, 's'], [5.16, 1.527, 's'], [5.45, 1.273, 0.02]], { seal: 0.012 });
c.window('body', 'rear', [[-0.7, 1.335, 0.04], [0.7, 1.335, 0.04], [0.68, 1.42], [0.56, 1.64, 0.05], [-0.56, 1.64, 0.05], [-0.68, 1.42]], { seal: 0.02, facing: 0.1, sealTo: 'gloss', where: (p) => p[2] > 5 });
c.lining('body', (p) => p[2] > 1.85 && p[2] < 6.35 && p[1] > 0.55, 'dash');

/* ---- Panel gaps ---- */
const all = { from: ['paint', 'gloss', 'rubber'], res: 0.007, width: 0.007 };
c.gap('body', 'side', [[1.835, 1.2], [1.84, 1.0, 's'], [1.832, 0.8, 's'], [1.82, 0.36]], all);
c.gap('body', 'side', [[3.215, 1.72], [3.17, 1.215, 's'], [3.135, 0.8, 's'], [3.13, 0.35]], all);
c.gap('body', 'side', [[3.585, 1.725], [3.54, 1.22, 's'], [3.505, 0.8, 's'], [3.5, 0.35]], all);
c.gap('body', 'side', [[4.665, 1.72], [4.65, 1.24, 's'], [4.635, 0.8, 's'], [4.63, 0.35]], all);
c.gap('body', 'side', [[1.82, 0.36, 0.02], [4.63, 0.36]], { ...all, width: 0.005 });
c.gap('body', 'top', [[0.17, 0], [0.18, 0.3, 's'], [0.235, 0.55, 's'], [0.4, 0.755, 's'], [0.7, 0.812, 's'], [1.2, 0.82, 's'], [1.72, 0.835]], { width: 0.006, facing: 0.1 });
c.gap('body', 'side', [[0.44, 0.72], [0.62, 0.72]], { width: 0.005 });
c.gap('body', 'side', [[6.11, 0.955, 0.03], [6.32, 0.955, 0.03], [6.32, 1.13, 0.03], [6.11, 1.13, 0.03], [6.11, 1.04], [6.11, 0.965]], { width: 0.004 });
c.gap('body', 'side', [[6.03, 0.7], [6.72, 0.79]], { width: 0.005 });
c.gap('body', 'rear', [[0, 0.868], [0.7, 0.868, 0.03], [0.768, 0.9], [0.812, 1.22]], { width: 0.007, facing: 0.02, where: (p) => p[2] > 6 });
c.gap('body', 'top', [[6.84, 0.8], [6.45, 0.8, 0.05], [6.42, 0.6], [6.4, 0]], { width: 0.006, facing: 0.1 });

/* ---- Face ---- */
const grille: Pt[] = [[-0.665, 0.995, 0.02], [0.665, 0.995, 0.02], [0.555, 0.7, 0.03], [0.36, 0.652], [0, 0.632], [-0.36, 0.652], [-0.555, 0.7, 0.03]];
c.cut('body', { view: 'front', shape: grille, to: 'mesh', depth: 0.05, wall: 'gloss', facing: 0.02 });
c.strip('chrome', 'front', [[0, 0.998], [0.655, 0.998, 0.025], [0.552, 0.696, 0.035], [0.36, 0.648], [0, 0.628]], 0.024, 0.02, { lift: -0.004, axis: true, step: 0.04 });
{
  // Rows of small chrome tabs over a black mesh, each row shifted by half a step.
  const halfAt = curve([[0.63, 0.1], [0.652, 0.36], [0.7, 0.555], [0.995, 0.665]]);
  for (let j = 0, y = 0.662; y < 0.985; y += 0.0265, j++) {
    if (j % 2) c.strip('trim@near', 'front', [[0, y + 0.013], [Math.max(0.05, halfAt(y + 0.013) - 0.012), y + 0.013]], 0.005, 0.01, { lift: -0.04, axis: true, step: 0.3 });
    for (let x = j % 2 ? 0.031 : 0; x < halfAt(y) - 0.03; x += 0.062) {
      if (Math.abs(y - 0.9) < 0.045 && x < 0.1) continue;
      const h = c.hit('front', x, y);
      if (h) block(c, 'silver@near', 0.033, 0.0085, 0.02, [x, y, h.p[2] + 0.024], x === 0);
    }
  }
}
// A blank badge.
c.ball('housing@near', 0.08, 0.036, 0.018, [0, 0.9, 0.075], { single: true, seg: 18 });
c.tube('chrome', Array.from({ length: 24 }, (_, i): V3 => [Math.cos((i / 24) * 6.2832) * 0.08, 0.9 + Math.sin((i / 24) * 6.2832) * 0.036, 0.062]), 0.006, { closed: true, n: 32, seg: 6, single: true });
// Tall head lamps with a blade running back along the wing.
c.lamp('body', [
  { view: 'side', shape: [[0.26, 0.752, 0.01], [0.365, 1.04, 0.015], [0.55, 1.062], [0.9, 1.1, 0.004], [0.62, 1.03, 0.03], [0.535, 0.975, 0.03], [0.475, 0.785, 0.02]] },
], { depth: 0.055, bowl: 'housing' });
for (const [x, y] of [[0.845, 0.81], [0.853, 0.865], [0.861, 0.92], [0.87, 0.975]]) {
  const h = c.hit('front', x, y)!;
  eye(c, [h.p[0], h.p[1], h.p[2] + 0.05], 0.021, [0.35, 0, -1], { collar: 'housing@near', ring: 'chrome@near' });
  c.box('bowl@near', 0.075, 0.006, 0.03, [h.p[0] + 0.02, h.p[1] - 0.027, h.p[2] + 0.055], { r: 0, rot: [0, 0.7, 0] });
}
c.strip('drl', 'side', [[0.462, 0.8], [0.52, 0.985, 0.02], [0.62, 1.045, 0.03], [0.82, 1.086]], 0.012, 0.008, { lift: -0.018 });
c.strip('silver', 'side', [[0.44, 0.8], [0.5, 1.0, 0.02], [0.6, 1.05]], 0.014, 0.008, { lift: -0.026 });
c.strip('chrome', 'side', [[0.255, 0.75], [0.36, 1.043]], 0.012, 0.01, { lift: -0.003 });
// Bumper: bright blade along the bottom, upturned ends round the fog lamps.
c.cut('body', { view: 'front', shape: [[0.6, 0.396, 0.01], [0.62, 0.43, 0.01], [0.86, 0.485, 0.01], [0.885, 0.43, 0.01], [0.86, 0.4, 0.01]], to: 'housing', depth: 0.03, wall: 'chrome', from: ['paint'] });
for (const x of [0.66, 0.71, 0.76, 0.81]) { const h = c.hit('front', x, 0.43)!; c.box('head', 0.036, 0.024, 0.012, [x, 0.428 + (x - 0.6) * 0.1, h.p[2] + 0.018], { r: 0.004, rot: [0, 0.4, 0] }); }
c.strip('chrome', 'front', [[0, 0.372], [0.5, 0.374], [0.8, 0.382], [0.9, 0.388]], 0.024, 0.014, { lift: -0.004, step: 0.04 });
c.cut('body', { view: 'side', shape: [[0.27, 0.376], [0.5, 0.384, 0.01], [0.505, 0.52, 0.01], [0.455, 0.522, 0.01], [0.4, 0.415, 0.02], [0.27, 0.396]], to: 'chrome', depth: -0.006, facing: 0.3, from: ['paint'] });
c.strip('ind', 'side', [[0.53, 0.45], [0.592, 0.45]], 0.022, 0.008, { lift: -0.002 });
c.cut('body', { view: 'front', shape: [[-1.1, 0.2], [1.1, 0.2], [1.1, 0.33], [-1.1, 0.33]], to: 'trim', facing: -0.2, from: ['paint'], depth: 0.004 });
c.box('trim', 0.42, 0.145, 0.012, [0, 0.462, 0.002], { r: 0.006, single: true });

/* ---- Tail ---- */
c.lamp('body', [
  { view: 'rear', shape: [[0.8, 0.872, 0.012], [0.846, 1.186, 0.012], [1.05, 1.186], [1.05, 0.872]] },
  { view: 'side', shape: [[6.36, 1.17, 0.004], [7.1, 1.188], [7.1, 0.875], [6.7, 0.875, 0.015], [6.63, 1.1, 0.03], [6.52, 1.145, 0.03]] },
], { depth: 0.035, lens: 'lensRed', bowl: 'soot' });
c.strip('tail', 'rear', [[0.838, 0.9], [0.875, 1.165]], 0.02, 0.008, { lift: -0.024 });
c.strip('stop', 'rear', [[0.872, 0.9], [0.9, 1.1]], 0.024, 0.008, { lift: -0.026 });
c.strip('tail', 'side', [[6.5, 1.162], [6.68, 1.165]], 0.01, 0.006, { lift: -0.02 });
c.strip('chrome', 'rear', [[0.796, 0.875], [0.842, 1.186]], 0.01, 0.008, { lift: -0.001 });
c.cut('body', { view: 'rear', shape: [[-0.42, 1.045, 0.02], [0.42, 1.045, 0.02], [0.37, 0.888, 0.03], [-0.37, 0.888, 0.03]], to: '=', wall: 'paint', depth: 0.024, from: ['paint'] });
c.strip('chrome', 'rear', [[0, 1.066], [0.5, 1.066]], 0.04, 0.026, { lift: -0.004, step: 0.05, axis: true, taper: [[0, 1], [0.86, 1], [1, 0.45]] });
c.box('trim', 0.42, 0.145, 0.012, [0, 0.965, 6.862], { r: 0.006, single: true, rot: [-0.16, 0, 0] });
c.strip('stop', 'rear', [[0, 1.215], [0.3, 1.215]], 0.012, 0.008, { lift: -0.002 });
c.strip('chrome', 'rear', [[0, 0.6], [0.6, 0.6], [0.86, 0.603], [0.94, 0.605]], 0.02, 0.014, { lift: -0.004, step: 0.04 });
c.strip('chrome', 'side', [[6.14, 0.606], [6.4, 0.608], [6.72, 0.608]], 0.02, 0.014, { lift: -0.004, step: 0.04 });
c.lamp('body', [{ view: 'rear', shape: [[0.62, 0.536, 0.006], [0.9, 0.54, 0.006], [0.9, 0.572, 0.006], [0.62, 0.568, 0.006]] }], { depth: 0.008, lens: 'lensRed', bowl: 'reflector' });
c.lamp('body', [{ view: 'rear', shape: [[0.3, 0.536, 0.006], [0.56, 0.536, 0.006], [0.56, 0.568, 0.006], [0.3, 0.568, 0.006]] }], { depth: 0.012, lens: 'lens', bowl: 'bowl' });
c.strip('reverse', 'rear', [[0.32, 0.552], [0.54, 0.552]], 0.014, 0.004, { lift: -0.01 });
c.cut('body', { view: 'rear', shape: [[-1.1, 0.3], [1.1, 0.3], [1.1, 0.47], [-1.1, 0.47]], to: 'trim', facing: -0.2, from: ['paint'], depth: 0.004, where: (p) => p[2] > 6.3 });

/* ---- Pressed line ---- */
c.crease('body', 'side', [[1.75, 0.99], [4.95, 0.99]], { fade: 0.25 });

/* ---- Sides ---- */
c.strip('chrome', 'side', [...over, [5.55, 1.243], ...belt.slice(1, -1).reverse(), [1.95, 1.193]] as Pt[], 0.017, 0.009, { lift: -0.002, step: 0.05 });
c.strip('chrome', 'side', [[1.72, 0.452], [3.2, 0.472], [4.92, 0.496]], 0.018, 0.012, { lift: -0.003, step: 0.08 });
grip(c, 2.87, 1.03, { w: 0.29, h: 0.036, region: 'chrome', rise: 0.036 });
grip(c, 4.32, 1.045, { w: 0.29, h: 0.036, region: 'chrome', rise: 0.036 });
// A crest of our own on the rear doors: gold ring, blue field, eight-pointed star.
{
  const h = c.hit('side', 3.97, 0.9)!, q: V3 = [h.p[0] - 0.001, h.p[1], h.p[2]];
  c.lathe('white@near', q, h.n, [[0, 0.004], [0.078, 0.003], [0.08, -0.004]], { seg: 32 });
  c.lathe('gold@near', q, h.n, [[0.069, 0.0035], [0.071, 0.0065], [0.079, 0.0065], [0.082, -0.002]], { seg: 32 });
  c.lathe('navy@near', q, h.n, [[0, 0.0055], [0.05, 0.005], [0.052, 0.002]], { seg: 28 });
  for (let i = 0; i < 4; i++) c.box('gold@near', 0.004, 0.075, 0.009, [q[0] + 0.006, q[1], q[2]], { r: 0, rot: [(i * Math.PI) / 4, 0, 0] });
}
// Door mirrors on their arms.
c.box('paint', 0.25, 0.155, 0.13, [1.1, 1.315, 2.17], { r: 0.055, seg: 4, rot: [0.1, -0.16, -0.05] });
c.box('mirror', 0.2, 0.115, 0.006, [1.095, 1.318, 2.238], { r: 0, rot: [0, -0.16, 0] });
sweep(c, 'paint', [[0.91, 1.215, 2.1], [0.98, 1.225, 2.11], [1.05, 1.26, 2.14]], [[-0.035, -0.018, 0.01], [0.035, -0.018, 0.01], [0.035, 0.018, 0.01], [-0.035, 0.018, 0.01]]);
// Whip aerials on the boot, and the spear down the bonnet.
c.rod('trim@near', [0.52, 1.27, 6.5], [0.52, 1.86, 6.56], 0.0045, { r2: 0.002, seg: 5 });
c.lathe('trim@near', [0.52, 1.262, 6.5], [0, 1, 0], [[0, 0.045], [0.012, 0.04], [0.022, 0.0]], { seg: 12 });
c.strip('chrome@near', 'top', [[0.62, 0], [1.5, 0]], 0.012, 0.006, { single: true, lift: -0.001, step: 0.06, taper: [[0, 0.3], [0.5, 1], [1, 0.6]] });

/* ---- Tricolours on the wings ---- */
{
  const x = 0.93, s0 = 0.86, y0 = c.hit('top', s0, 0.88)!.p[1];
  c.rod('chrome', [x - 0.05, y0 - 0.02, s0], [x, y0 + 0.44, s0 + 0.03], 0.0065, { seg: 8 });
  c.ball('gold', 0.012, 0.022, 0.012, [x, y0 + 0.455, s0 + 0.031], { seg: 10 });
  const at = (t: number, v: number, off: number): V3 => [x - 0.012 * (1 - v) + 0.024 * Math.sin(t * 7 + v) * t + off, y0 + 0.215 + 0.21 * v - 0.055 * t * t, s0 + 0.028 + 0.29 * t];
  (['green', 'white', 'saffron'] as const).forEach((k, i) => {
    for (const sg of [1, -1]) loft(c, `${k}@near`, Array.from({ length: 11 }, (_, a) => [0, 1].map((b) => at(a / 10, (i + b) / 3, 0.0008 * sg))), { away: [sg, 0, 0] });
  });
  for (const sg of [1, -1]) c.lathe('navy@near', at(0.5, 0.5, 0.004 * sg), [sg, 0, 0.12 * sg], [[0.019, 0.001], [0.026, 0.001]], { seg: 16 });
}
wiper(c, 'front', [0.62, 1.345], [-0.06, 1.36], { only: 'body' });
wiper(c, 'front', [-0.12, 1.315], [-0.72, 1.37], { only: 'body' });

/* ---- Inside and underneath ---- */
cockpit(c, {
  floor: 0.44, dash: { s: 2.22, y: 1.17, to: 1.86 }, half: 0.84, steer: [-0.43, 1.09, 2.33], screen: [0.3, 0.16], end: 5.5,
  rows: [{ s: 2.86, y: 0.72, x: 0.43, w: 0.56, back: 0.66 }, { s: 4.72, y: 0.74, x: 0.4, w: 0.64, back: 0.72 }],
});
// Glass partition between the driver and the back, with its frame.
c.box('dash', 1.5, 0.6, 0.06, [0, 0.8, 3.36], { r: 0.02, single: true });
c.box('glass', 1.36, 0.42, 0.012, [0, 1.33, 3.36], { r: 0, single: true });
c.box('dash', 0.3, 0.3, 0.8, [0, 0.6, 4.7], { r: 0.04, single: true });
c.box('mirror', 0.26, 0.065, 0.025, [0, 1.56, 2.42], { r: 0.012, single: true });
flat(c, 'liner', -0.66, 0.66, 0.4, 6.7, 0.31, -1);
flat(c, 'liner', 0.6, 0.96, 1.62, 5.0, 0.32, -1, false);
pipe(c, c.meta.exhaust[0], 0.032);
block(c, 'under', 0.34, 0.12, 1.3, [0.55, 0.28, 2.7]);
block(c, 'under', 0.4, 0.14, 0.9, [0.5, 0.27, 4.3]);
for (const s of [fo, fo + wb]) c.rod('under', [0.72, 0.41, s], [-0.72, 0.41, s], 0.08, { seg: 12, single: true });
c.ball('under', 0.2, 0.17, 0.2, [0, 0.41, fo + wb], { single: true, seg: 14 });
nearOnly(c);
export default c;
