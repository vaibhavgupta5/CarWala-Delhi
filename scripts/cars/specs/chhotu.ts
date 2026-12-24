/**
 * Maruti 800 (second-generation body, 1997 on): 3335 x 1440 x 1405 mm, wheelbase 2175.
 * Read off a side/front/rear drawing and photos of the clear-lamp cars.
 */
import { stack, curve, circle, type Pt } from '../engine.ts';
import { Car } from '../parts.ts';
import { cabin, doorMirror, flap, reflector, underbody, wiper } from '../common.ts';

const L = 3.335, W = 1.44, H = 1.405, fo = 0.575, wb = 2.175;
const c = new Car({
  id: 'chhotu', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.4, 0.0], n: [0, 0.05, -1], w: 0.42, h: 0.1 }, rear: { p: [0, 0.445, L], n: [0, 0.02, 1], w: 0.34, h: 0.13 } },
  head: [0.5, 0.64, 0.12], exhaust: [[-0.42, 0.25, 3.27]],
  driver: { hip: [-0.33, 0.44, 1.87], wheel: [-0.33, 0.83, 1.39], pedals: [0, 0.3, 1.0], lean: 0.28 },
  wheel: {
    // 12-inch pressed steel, painted silver: a raised ring with ten vents.
    rim: 0.655, width: 0.15, n: 10, windows: [[[-7.5, 0.74, 0.05], [7.5, 0.74, 0.05], [8.5, 0.86, 0.05], [-8.5, 0.86, 0.05]]], dish: [[0, 0.004], [0.2, 0.002], [0.28, -0.03], [0.42, -0.028], [0.62, -0.004], [0.78, -0.012], [0.95, -0.03]],
    colour: 0xa9adb0, metal: 0.45, rough: 0.42, thick: 0.004, cap: 0.17, nuts: [4, 0.36], steel: true,
  }, aero: 'roof',
});

/* ---- Lower body ---- */
const nose = curve([[0.2, 0.16], [0.5, 0.1], [0.62, 0.105], [0.73, 0.13], [0.8, 0.2]]);
const tail = curve([[0.25, 3.22], [0.55, 3.27], [0.7, 3.275], [0.83, 3.245], [0.95, 3.15]]);
const bonnet = curve([[0.05, 0.725], [0.13, 0.755], [0.3, 0.8], [0.6, 0.862], [0.86, 0.905], [1.05, 0.915], [3.4, 0.905]]);
const under = curve([[0.3, 0.33], [0.6, 0.225], [2.7, 0.225], [3.0, 0.33]]);
c.solid({
  name: 'body', s: [0, 3.4], y: [0.15, 1.05], x: 0.8, spineY: 0.55, spine: [0.55, 2.8], res: 0.045,
  top: (x, s) => bonnet(s) - 0.035 * x * x - 0.10 * Math.max(0, x - 0.53),
  bottom: (_x, s) => under(s),
  side: stack([
    { at: 0.2, v: 0.655 },
    { at: 0.3, v: [[0, 0.62], [0.3, 0.665], [0.9, 0.688], [2.4, 0.69], [3.1, 0.668], [3.3, 0.63]] },
    { at: 0.515, v: [[0, 0.625], [0.3, 0.682], [0.9, 0.708], [2.4, 0.71], [3.1, 0.685], [3.3, 0.645]], corner: true },
    { at: 0.79, v: [[0, 0.61], [0.3, 0.67], [0.9, 0.7], [2.4, 0.702], [3.1, 0.67], [3.3, 0.63]], corner: true },
    { at: 0.92, v: [[0, 0.58], [0.3, 0.63], [0.9, 0.655], [2.4, 0.657], [3.1, 0.632], [3.3, 0.6]] },
  ]),
  front: (x, y) => nose(y) + 0.16 * x * x,
  rear: (x, y) => tail(y) - 0.12 * x * x,
  rTop: [[0, 0.02], [0.3, 0.03], [0.9, 0.03], [3.3, 0.03]], rFront: 0.05, rRear: 0.045, rBottom: 0.03,
});

/* ---- Glasshouse ---- */
const roof = curve([[1.2, 1.29], [1.45, 1.352], [1.75, 1.389], [2.2, 1.405], [2.6, 1.398], [2.85, 1.375]]);
const scr = (x: number, y: number) => 0.86 + (y - 0.905) * 1.28 + 0.2 * x * x;
const back = (x: number, y: number) => 3.215 - (y - 0.86) * 0.8 - 0.14 * x * x - 0.25 * Math.max(0, y - 1.28) ** 1.5;
c.solid({
  name: 'cab', s: [0.6, 3.4], y: [0.78, 1.5], x: 0.75, spineY: 1.0, spine: [1.35, 2.7], res: 0.045,
  top: (x, s) => roof(s) - 0.11 * x * x,
  bottom: () => 0.82,
  side: stack([
    { at: 0.8, v: [[0.8, 0.64], [1.4, 0.662], [2.4, 0.664], [3.2, 0.64]] },
    { at: 0.88, v: [[0.8, 0.622], [1.4, 0.646], [2.4, 0.648], [3.2, 0.625]] },
    { at: 1.1, v: [[0.8, 0.565], [1.4, 0.592], [2.4, 0.594], [3.2, 0.57]] },
    { at: 1.33, v: [[0.8, 0.465], [1.4, 0.505], [2.4, 0.508], [3.2, 0.485]] },
    { at: 1.42, v: [[0.8, 0.41], [1.4, 0.455], [2.4, 0.458], [3.2, 0.435]] },
  ]),
  front: scr, rear: back, rTop: 0.05, rFront: 0.035, rRear: 0.06, rBottom: 0.001,
});

/* ---- Bumpers ---- */
c.solid({
  name: 'fb', s: [-0.05, 0.5], y: [0.15, 0.6], x: 0.8, spineY: 0.39, spine: [0.2, 0.36], res: 0.035,
  top: (_x, s) => 0.53 - 0.04 * Math.max(0, 0.12 - s), bottom: (_x, s) => 0.235 + 0.12 * Math.max(0, s - 0.12),
  side: (y, s) => 0.722 - 0.05 * Math.max(0, 0.32 - s) - 0.06 * Math.max(0, 0.36 - y),
  front: (x, y) => 0.0 + 0.2 * x * x + 0.3 * Math.max(0, 0.36 - y) ** 1.3 + 0.02 * Math.max(0, y - 0.47),
  rear: () => 0.42, rTop: 0.02, rFront: 0.05, rRear: 0.005, rBottom: 0.03,
}, 'trim');
c.solid({
  name: 'rb', s: [2.8, 3.4], y: [0.2, 0.65], x: 0.8, spineY: 0.43, spine: [2.96, 3.15], res: 0.035,
  top: (_x, s) => 0.578 - 0.05 * Math.max(0, s - 3.2), bottom: () => 0.3,
  side: (y, s) => 0.72 - 0.06 * Math.max(0, s - 3.0) - 0.08 * Math.max(0, 0.38 - y),
  front: () => 2.93, rear: (x, y) => 3.335 - 0.15 * x * x - 0.35 * Math.max(0, 0.42 - y),
  rTop: 0.02, rFront: 0.005, rRear: 0.055, rBottom: 0.03,
}, 'trim');

/* ---- Arches ---- */
const arch = (s: number, w: number, top: number): Pt[] => {
  const p: Pt[] = [[s - w, 0.1]];
  for (let i = 0; i <= 16; i++) p.push([s - w * Math.cos((i / 16) * Math.PI), 0.27 + (top - 0.27) * Math.sin((i / 16) * Math.PI) ** 0.86, 's']);
  return [...p, [s + w, 0.1]];
};
c.arch(['body', 'fb'], arch(fo, 0.315, 0.578));
c.arch(['body', 'rb'], arch(fo + wb, 0.315, 0.575));
for (const s of [fo, fo + wb]) c.strip('paint', 'side', arch(s, 0.33, 0.59).slice(2, 17), 0.022, 0.008, { lift: -0.003, only: 'body' });

/* ---- Glass ---- */
const wsBase = 0.925;
c.window('cab', 'front', [[0, wsBase], [0.4, wsBase + 0.006, 's'], [0.553, wsBase + 0.018, 0.03], [0.44, 1.318, 0.05], [0, 1.332], [-0.44, 1.318, 0.05], [-0.553, wsBase + 0.018, 0.03], [-0.4, wsBase + 0.006, 's']], { glass: 'screen', seal: 0.02 });
c.window('cab', 'rear', [[0, 0.905], [0.545, 0.912, 0.07], [0.452, 1.3, 0.08], [0, 1.318], [-0.452, 1.3, 0.08], [-0.545, 0.912, 0.07]], { seal: 0.024 });
const belt = 0.912, wtop = 1.298;
c.window('cab', 'side', [[1.09, belt, 0.012], [1.478, wtop, 0.03], [1.875, wtop + 0.012, 0.015], [1.9, belt, 0.012]], { seal: 0.016 });
c.window('cab', 'side', [[1.965, belt, 0.012], [1.945, wtop + 0.012, 0.015], [2.475, wtop, 0.03], [2.665, belt, 0.012]], { seal: 0.016 });
c.window('cab', 'side', [[2.75, belt, 0.02], [2.575, wtop - 0.005, 0.03], [2.64, wtop - 0.012, 0.03], [2.925, belt, 0.03]], { seal: 0.016 });
c.strip('rubber', 'side', [[2.47, belt], [2.43, wtop]], 0.018, 0.008, { lift: -0.004 });
// Bright gutter over the doors, black belt weatherstrip.
c.strip('rubber', 'side', [[1.09, belt - 0.004], [1.9, belt - 0.004]], 0.016, 0.01, { lift: -0.002 });
c.strip('rubber', 'side', [[1.965, belt - 0.004], [2.66, belt - 0.004]], 0.016, 0.01, { lift: -0.002 });
c.strip('paint', 'side', [[1.06, 0.93], [1.45, 1.327, 0.06], [2.55, 1.327, 0.05], [2.8, 1.1]], 0.012, 0.009, { lift: -0.003, only: 'cab' });

/* ---- Pressed lines ---- */
c.crease('body', 'side', [[0.2, 0.79], [3.2, 0.79]]);
c.crease('body', 'side', [[0.9, 0.515], [2.44, 0.515]]);
c.crease('body', 'top', [[0.12, 0.53], [0.9, 0.53]]);

/* ---- Panel gaps ---- */
const door = { from: ['paint', 'rubber'] };
c.gap(null, 'side', [[1.02, 0.905], [0.985, 0.8], [0.972, 0.27]], door);
c.gap(null, 'side', [[1.928, 1.315], [1.932, 0.9], [1.932, 0.27]], door);
c.gap(null, 'side', [[2.7, 0.905], [2.69, 0.72], [2.585, 0.62, 0.1], [2.41, 0.47, 0.1], [2.4, 0.27]], door);
c.gap('cab', 'side', [[1.045, 0.9], [1.462, 1.315, 0.04], [2.5, 1.315, 0.04], [2.7, 0.9]]);
c.gap('body', 'side', [[0.972, 0.27], [2.4, 0.27]]);
c.gap('body', 'top', [[0.05, 0.545], [0.4, 0.57], [0.9, 0.605]], { width: 0.006 });
c.gap('body', 'front', [[-0.6, 0.722], [0.6, 0.722]], { facing: 0.05, width: 0.006 });
c.gap(['body', 'cab'], 'rear', [[0, 0.605], [0.44, 0.605, 0.03], [0.47, 0.77], [0.585, 0.83, 0.04], [0.592, 0.92], [0.487, 1.33, 0.06], [0, 1.352]], { width: 0.006 });
c.gap('body', 'rear', [[-0.44, 0.785], [0.44, 0.785]], { width: 0.004 });
// Fuel flap.
c.gap('body', 'side', [[2.86, 0.74, 0.02], [3.0, 0.74, 0.02], [3.0, 0.85, 0.02], [2.86, 0.85, 0.02], [2.86, 0.745]]);

/* ---- Face ---- */
const grille: Pt[] = [[-0.365, 0.565, 0.015], [0.365, 0.565, 0.015], [0.375, 0.7, 0.02], [-0.375, 0.7, 0.02]];
c.cut('body', { view: 'front', shape: grille, to: 'mesh', depth: 0.035, wall: 'trim', facing: 0.1 });
c.strip('trim', 'front', grille, 0.018, 0.008, { closed: true, axis: true, step: 0.04, only: 'body' });
c.bars('trim', 'front', grille, 6, 0.008, 0.016, { lift: -0.02, inset: 0.008 });
c.bars('trim', 'front', grille, 13, 0.005, 0.012, { lift: -0.024, vertical: true, inset: 0.008 });
const headF: Pt[] = [[0.39, 0.56, 0.02], [0.39, 0.715, 0.03], [0.6, 0.72], [0.8, 0.72], [0.8, 0.56]], headS: Pt[] = [[0, 0.56], [0.275, 0.56, 0.02], [0.225, 0.72, 0.02], [0, 0.72]];
c.lamp('body', [{ view: 'front', shape: headF }, { view: 'side', shape: headS }], { depth: 0.05, bowl: 'bowl' });
reflector(c, [0.468, 0.638, 0.165], 0.066, { depth: 0.035 });
reflector(c, [0.592, 0.638, 0.205], 0.034, { bulb: 'ind', depth: 0.02, look: [0.4, 0, -1] });
c.strip('housing', 'front', [[0.555, 0.562], [0.555, 0.718]], 0.008, 0.03, { lift: -0.045, only: 'body', axis: true });
c.strip('rubber', 'front', [[0.388, 0.56], [0.388, 0.716], [0.6, 0.722]], 0.008, 0.006, { only: 'body' });
// Bumper: lower slot, indicators, rubbing line.
const slot: Pt[] = [[-0.44, 0.31, 0.02], [0.44, 0.31, 0.02], [0.42, 0.375, 0.02], [-0.42, 0.375, 0.02]];
c.cut('fb', { view: 'front', shape: slot, to: 'gap', depth: 0.04, wall: 'trim', facing: 0.05 });
c.bars('trim', 'front', slot, 1, 0.014, 0.02, { lift: -0.022 });
c.lamp('fb', [{ view: 'front', shape: [[0.34, 0.41, 0.012], [0.53, 0.41, 0.012], [0.53, 0.462, 0.012], [0.34, 0.462, 0.012]] }], { depth: 0.012, lens: 'lensAmber', bowl: 'ind', from: ['trim'] });
c.gap('fb', 'front', [[-0.7, 0.487], [0.7, 0.487]], { from: ['trim'], width: 0.006 });
c.gap('fb', 'side', [[0, 0.487], [0.5, 0.487]], { from: ['trim'], width: 0.006 });

/* ---- Tail ---- */
const tl = (b: number, t: number): Pt[] => [[0.485 + (0.6 - b) * 0.05, b], [0.9, b], [0.9, t], [0.505 + (t - 0.6) * 0.12, t]];
const tls = (b: number, t: number): Pt[] => [[3.21 + (0.6 - b) * 0.1, b], [3.5, b], [3.5, t], [3.2 - (t - 0.6) * 0.1, t]];
for (const [b, t, lens, bulb] of [[0.592, 0.672, 'lensRed', 'tail'], [0.674, 0.735, 'lens', 'reverse'], [0.737, 0.79, 'lensAmber', 'ind']] as const) {
  c.lamp('body', [{ view: 'rear', shape: tl(b, t) }, { view: 'side', shape: tls(b, t) }], { depth: 0.022, lens, bowl: bulb === 'reverse' ? 'bowl' : bulb });
  if (bulb === 'tail') c.box('stop', 0.07, 0.045, 0.012, [0.545, (b + t) / 2, 3.215], { r: 0.004 });
  if (bulb === 'reverse') c.box('reverse', 0.06, 0.035, 0.012, [0.545, (b + t) / 2, 3.212], { r: 0.004 });
}
c.cut('body', { view: 'rear', shape: [[-0.045, 0.735, 0.01], [0.045, 0.735, 0.01], [0.045, 0.78, 0.01], [-0.045, 0.78, 0.01]], to: 'trim', depth: -0.012 });
c.lathe('chrome', [0, 0.757, 3.288], [0, 0, 1], [[0, 0.004], [0.012, 0.003], [0.013, -0.01]], { seg: 14, single: true });
wiper(c, 'rear', [0.1, 0.9], [-0.33, 1.02], { only: 'cab' });
c.gap('rb', 'rear', [[-0.7, 0.53], [0.7, 0.53]], { from: ['trim'], width: 0.006 });
c.gap('rb', 'side', [[2.8, 0.53], [3.4, 0.53]], { from: ['trim'], width: 0.006 });

/* ---- Sides ---- */
flap(c, 1.8, 0.832);
flap(c, 2.545, 0.836);
c.strip('trim', 'side', [[0.985, 0.425], [1.92, 0.425]], 0.052, 0.012, { round: 0.5 });
c.strip('trim', 'side', [[1.944, 0.425], [2.375, 0.425]], 0.052, 0.012, { round: 0.5 });
c.cut('body', { view: 'side', shape: circle(0.8, 0.675, 0.021), to: 'ind', depth: -0.012 });
doorMirror(c, [0.735, 0.965, 1.13], { shell: 'trim', w: 0.16, h: 0.105, d: 0.085, foot: [0.625, 0.93, 1.12] });
c.plate('trim', 'side', [[1.06, 0.9], [1.17, 0.9], [1.17, 0.985]], 0.61, 0.634);
c.lathe('chrome', [0.7, 0.755, 1.8], [1, 0.05, 0], [[0, 0.004], [0.011, 0.003], [0.012, -0.01]], { seg: 14 });

/* ---- Cowl, wipers, aerial ---- */
c.cut('body', { view: 'top', shape: [[0.8, -0.52], [0.99, -0.58], [0.99, 0.58], [0.8, 0.52]], to: 'trim', depth: 0.004, facing: 0.5 });
for (const k of [0, 1, 2, 3]) c.strip('gap', 'top', [[0.815 + k * 0.012, 0.12], [0.822 + k * 0.012, 0.4]], 0.005, 0.003, { lift: 0 });
wiper(c, 'front', [0.42, 0.935], [-0.1, 0.96], { only: 'cab' });
wiper(c, 'front', [-0.08, 0.93], [-0.5, 0.97], { only: 'cab' });
c.rod('trim', [0.02, 1.378, 1.62], [0.02, 1.4, 1.64], 0.012, { r2: 0.008, single: true });

/* ---- Inside ---- */
c.open('body', [[1.0, -0.63], [3.17, -0.6], [3.17, 0.6], [1.0, 0.63]], 0.86);
c.cut('cab', { view: 'top', shape: [[0.5, -1], [3.5, -1], [3.5, 1], [0.5, 1]], to: null, facing: -2, where: (p, n) => (n[1] < -0.8 && p[1] < 0.9) || p[1] < 0.84 });
c.lining('cab');
c.lining('body', (p) => p[2] > 0.98 && p[2] < 3.24 && p[1] > 0.4, 'dash');
// Trim along the top of the doors, over the lining's raw edge.
c.tube('dash', [1.06, 1.5, 2.0, 2.5, 2.9].map((s): [number, number, number] => [(c.hit('side', s, 0.88, 'body')?.p[0] ?? 0.66) - 0.045, 0.885, s]), 0.034, { seg: 8, n: 12 });
cabin(c, { floor: 0.27, hip: 0.46, rows: [1.87, 2.62], x: 0.33, w: 0.42, back: 0.52, dash: { s: 1.3, y: 0.86, to: 0.98 }, half: 0.62, steer: [-0.33, 0.83, 1.4] });
c.box('mirror', 0.2, 0.055, 0.02, [0, 1.25, 1.42], { r: 0.01, single: true });
underbody(c, { y: 0.24, from: 0.9, to: 2.42, half: 0.62 });
c.box('under', 1.1, 0.24, 0.5, [0, 0.42, 2.93], { r: 0.02, single: true });
c.box('under', 1.0, 0.36, 0.62, [0, 0.46, 0.52], { r: 0.02, single: true });
export default c;
