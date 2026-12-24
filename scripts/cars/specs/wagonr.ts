/**
 * Maruti Wagon R (third generation, 2019 on, top trim with alloys and fog lamps): 3655 x 1620 x 1675 mm, wheelbase 2435.
 * Read off straight studio side, front and rear photos, scaled by the wheelbase and width.
 */
import { curve, inside, stack, type Pt } from '../engine.ts';
import { Car } from '../parts.ts';
import { dish, wrap, wrapLamp } from '../wrap.ts';
import { cabin, doorMirror, underbody, wiper } from '../common.ts';

const L = 3.655, W = 1.62, H = 1.675, fo = 0.635, wb = 2.435;
const c = new Car({
  id: 'wagonr', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.585, -0.002], n: [0, 0.02, -1], w: 0.46, h: 0.105 }, rear: { p: [0, 0.862, 3.624], n: [0, 0.08, 1], w: 0.46, h: 0.105 } },
  head: [0.6, 0.81, 0.12], exhaust: [[-0.45, 0.25, 3.5]],
  driver: { hip: [-0.36, 0.6, 1.9], wheel: [-0.36, 0.98, 1.44], pedals: [0, 0.38, 1.05], lean: 0.18 },
  wheel: {
    // 14-inch dark grey alloy: twelve straight spokes.
    rim: 0.68, width: 0.165, n: 12, windows: [[[9, 0.4, 0.03], [21, 0.4, 0.03], [25.5, 0.87, 0.04], [4.5, 0.87, 0.04]]],
    dish: [[0, -0.022], [0.3, -0.02], [0.42, -0.014], [0.7, -0.008], [0.95, -0.004]],
    colour: 0x5a5b5e, accent: 0x222326, metal: 0.6, rough: 0.36, thick: 0.03, cap: 0.13, nuts: [4, 0.25], capColour: 'accent',
  }, aero: 'roof',
});

/* ---- Flank: one surface shared by the nose and the cabin ---- */
const cs = [fo, fo + wb];
/** Shoulder line: rises from the lamp to the rear door, then dips. */
const shoulder = curve([[0.3, 0.905], [0.96, 0.938], [1.3, 0.985], [1.72, 1.02], [2.5, 1.032], [3.0, 1.012], [3.4, 1.015]]);
const wide = (v: number, f = 0, r = 0): [number, number][] => [[0, v - 0.09 - f], [0.3, v - 0.035 - f], [0.65, v - 0.008], [1.1, v], [2.7, v], [3.1, v - 0.004], [3.4, v - 0.022 - r], [3.7, v - 0.05 - r]];
const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const skin = stack([
  { at: 0.22, v: wide(0.765) },
  { at: 0.35, v: wide(0.792) },
  { at: 0.44, v: wide(0.799) },
  { at: 0.62, v: wide(0.793) },
  { at: 0.8, v: wide(0.788) },
  { at: shoulder, v: wide(0.785), corner: true },
  { at: 1.115, v: wide(0.755) },
  { at: 1.2, v: wide(0.725, 0.01, 0.01) },
  { at: 1.32, v: wide(0.686, 0.02, 0.018) },
  { at: 1.45, v: wide(0.638, 0.025, 0.022) },
  { at: 1.54, v: wide(0.602, 0.025, 0.02) },
  { at: 1.62, v: wide(0.565, 0.025, 0.02) },
]);
const flank = (y: number, s: number) => {
  let x = skin(y, s);
  // Swollen arches.
  for (const a of cs) {
    const r = Math.hypot(s - a, (y - 0.275) * 1.02);
    x += 0.011 * (1 - smooth(0.37, 0.58, r)) * (1 - smooth(0.6, 0.86, y));
  }
  // Doors hollowed above the sill catch the light low down.
  const mid = smooth(1.12, 1.45, s) * (1 - smooth(2.3, 2.6, s));
  x -= 0.012 * mid * smooth(0.42, 0.52, y) * (1 - smooth(0.56, 0.84, y));
  return x;
};
/** Front edge of the front door, where nose and cabin meet. */
const doorF = curve([[0.2, 1.1], [0.3, 1.075], [0.34, 1.058], [0.558, 1.006], [0.7, 0.99], [0.843, 0.984], [1.04, 0.995], [1.2, 1.0]]);

/* ---- Cabin and tail ---- */
const roof = curve([[1.3, 1.5], [1.36, 1.535], [1.43, 1.578], [1.585, 1.622], [1.834, 1.648], [2.17, 1.665], [2.58, 1.675], [2.97, 1.671], [3.2, 1.655], [3.31, 1.63], [3.4, 1.59]]);
const screenS = (y: number) => (y < 1.03 ? 0.572 : 0.572 + (y - 1.03) * 1.64);
const tail = curve([[0.2, 3.55], [0.27, 3.585], [0.36, 3.63], [0.46, 3.65], [0.62, 3.655], [0.76, 3.647], [0.88, 3.637], [1.01, 3.622], [1.135, 3.6], [1.255, 3.555], [1.38, 3.482], [1.49, 3.412], [1.56, 3.372], [1.64, 3.34]]);
c.solid({
  name: 'body', s: [0.5, 3.75], y: [0.12, 1.8], x: 0.92, spineY: 0.95, spine: [1.5, 2.7], res: 0.05,
  top: (x, s) => roof(s) - 0.085 * x * x,
  bottom: (_x, s) => 0.225 + 0.05 * smooth(3.1, 3.45, s),
  side: flank,
  front: (x, y) => screenS(y) + (0.35 - 0.22 * smooth(1.07, 1.5, y)) * x * x,
  rear: (x, y) => tail(y) - 0.09 * x * x - 0.9 * Math.max(0, Math.abs(x) - 0.55) ** 2,
  rTop: 0.045, rFront: 0.03, rRear: 0.06, rBottom: 0.025, bend: 11,
});

/* ---- Nose: bonnet, wings and front bumper ---- */
const bonnet = curve([[0.0, 0.915], [0.1, 0.95], [0.2, 0.986], [0.314, 1.03], [0.427, 1.065], [0.609, 1.092], [0.8, 1.1], [1.1, 1.1]]);
const face = curve([[0.2, 0.09], [0.24, 0.045], [0.3, 0.02], [0.4, 0.004], [0.5, 0], [0.66, 0.002], [0.7, 0.014], [0.76, 0.032], [0.85, 0.055], [0.92, 0.098], [0.98, 0.18], [1.05, 0.3]]);
c.solid({
  name: 'nose', s: [-0.06, 1.15], y: [0.12, 1.2], x: 0.92, spineY: 0.6, spine: [0.35, 0.85], res: 0.04,
  top: (x, s) => bonnet(s) - 0.055 * x * x - 0.3 * Math.max(0, x - 0.45) ** 2,
  bottom: (x, s) => 0.232 - 0.012 * smooth(0.3, 0.9, s),
  side: flank,
  front: (x, y) => face(y) + 0.1 * x * x + 1.5 * Math.max(0, Math.abs(x) - 0.45) ** 2.1,
  rear: () => 1.13,
  rTop: [[0, 0.05], [0.65, 0.05], [0.85, 0.012]], rFront: 0.07, rRear: 0.002, rBottom: 0.025, bend: 11,
});
// Both solids carry on past the front edge of the door: trim them to it, so the skin runs through unbroken.
c.cut('body', { view: 'side', shape: (s, y) => Math.max(s - doorF(y), y - 1.036), to: null, facing: -2, res: 0.02 });
c.cut('nose', { view: 'side', shape: (s, y) => doorF(y) - s, to: null, facing: -2, res: 0.02 });

/* ---- Arches ---- */
const arch = (s: number): Pt[] => [[s - 0.355, 0.1], [s - 0.352, 0.26, 's'], [s - 0.31, 0.46, 's'], [s - 0.18, 0.598, 's'], [s, 0.638, 's'], [s + 0.18, 0.598, 's'], [s + 0.31, 0.46, 's'], [s + 0.362, 0.26, 's'], [s + 0.365, 0.1]];
for (const s of cs) c.arch(['body', 'nose'], arch(s));

/* ---- Glass and black pillars ---- */
c.window('body', 'front', [[-0.672, 1.092, 0.04], [0, 1.075], [0.672, 1.092, 0.04], [0.553, 1.512, 0.035], [0, 1.528], [-0.553, 1.512, 0.035]], { glass: 'screen', seal: 0.03 });
// Pillars between the doors and behind them, black so the roof seems to float.
c.cut('body', { view: 'side', shape: [[2.03, 1.105], [2.075, 1.537], [2.26, 1.54], [2.2, 1.115]], to: 'gloss', from: ['paint'] });
c.cut('body', { view: 'side', shape: [[2.8, 1.153], [2.8, 1.547], [3.2, 1.547], [3.2, 1.476], [3.13, 1.474, 0.03], [3.085, 1.45, 0.03], [3.116, 1.31, 0.05], [3.098, 1.215, 0.05], [3.048, 1.163]], to: 'gloss', from: ['paint'] });
c.window('body', 'side', [[1.02, 1.062, 0.01], [1.062, 1.128, 0.02], [1.24, 1.325, 's'], [1.385, 1.445, 's'], [1.5, 1.497, 0.05], [2.082, 1.516, 0.012], [2.043, 1.113, 0.012]], { seal: 0.013 });
c.window('body', 'side', [[2.21, 1.124, 0.012], [2.24, 1.522, 0.012], [2.835, 1.529, 0.02], [2.916, 1.158, 0.02]], { seal: 0.013 });
c.cut('body', { view: 'side', shape: [[0.99, 1.04], [1.205, 1.04], [1.205, 1.4], [0.99, 1.4]], to: 'trim', from: ['glass', 'rubber'] });
c.strip('trim', 'side', [[2.745, 1.518], [2.832, 1.17]], 0.026, 0.006, { lift: -0.004 });
c.strip('rubber', 'side', [[1.03, 1.056], [2.045, 1.108]], 0.016, 0.008, { lift: -0.002 });
c.strip('rubber', 'side', [[2.21, 1.12], [2.92, 1.155]], 0.016, 0.008, { lift: -0.002 });
// Back glass: black to its edges, right up under the spoiler.
c.window('body', 'rear', [[-0.555, 1.1, 0.02], [0.555, 1.1, 0.02], [0.492, 1.532, 0.02], [-0.492, 1.532, 0.02]], { seal: 0.012 });
wrap(c, 'body', [{ view: 'side', shape: [[3.19, 1.476], [3.19, 1.547], [3.7, 1.547], [3.7, 1.476]] }, { view: 'rear', shape: [[-0.9, 1.476], [-0.9, 1.56], [0.9, 1.56], [0.9, 1.476]] }], { to: 'gloss', h: 0, where: (p) => p[2] > 3.15 });
{
  // Printed black border inside the glass.
  const edge: Pt[] = [[-0.55, 1.105, 0.02], [0.55, 1.105, 0.02], [0.487, 1.527, 0.02], [-0.487, 1.527, 0.02]], hole: Pt[] = [[-0.45, 1.135, 0.07], [0.45, 1.135, 0.07], [0.42, 1.5, 0.07], [-0.42, 1.5, 0.07]];
  const a = inside(edge), b = inside(hole);
  c.cut('body', { view: 'rear', shape: (x, y) => Math.max(a(x, y), -b(x, y)), to: 'gloss', from: ['glass'] });
}

/* ---- Roof end spoiler ---- */
c.solid({
  name: 'lip', s: [2.9, 3.55], y: [1.45, 1.75], x: 0.7, spineY: 1.585, spine: [3.1, 3.34], res: 0.022,
  top: (x, s) => roof(s) - 0.012 - 0.085 * x * x + 0.034 * smooth(3.05, 3.25, s), bottom: (_x, s) => 1.548 - 0.03 * Math.max(0, 3.35 - s),
  side: (y, s) => 0.588 - 0.2 * (y - 1.55) - 0.012 * (1 - smooth(3.0, 3.15, s)), front: () => 3.05, rear: (x, y) => 3.425 - 0.07 * x * x - 0.6 * Math.max(0, Math.abs(x) - 0.45) ** 2 - 0.3 * (y - 1.55),
  rTop: 0.022, rFront: 0.002, rRear: 0.014, rBottom: 0.014,
});

/* ---- Shoulder crease: from the lamp up over the doors, then down to the tail lamp ---- */
const line = (a: number, b: number): [number, number][] => Array.from({ length: 21 }, (_, i) => { const q = a + ((b - a) * i) / 20; return [q, shoulder(q)]; });
c.crease('body', 'side', line(0.7, 3.42), { fade: 0.2 });
c.crease('nose', 'side', line(0.36, 1.3), { fade: 0.2, facing: 0.3 });

/* ---- Panel gaps ---- */
const all = { from: ['paint', 'gloss', 'gap'] };
c.gap(['body', 'nose'], 'side', [[doorF(1.045) + 0.003, 1.05], ...[0.95, 0.843, 0.7, 0.558, 0.42, 0.34].map((y): Pt => [doorF(y) + 0.003, y, 's']), [1.116, 0.296, 0.02], [2.56, 0.302, 's'], [2.7, 0.383, 's'], [2.77, 0.515, 's'], [2.88, 0.624, 's'], [3.01, 0.71, 's'], [3.065, 0.865, 's'], [3.076, 1.062, 's'], [3.042, 1.16], [2.895, 1.548]], { ...all, width: 0.006 });
c.gap('body', 'side', [[2.165, 1.548], [2.123, 1.117], [2.097, 0.74, 's'], [2.1, 0.305]], all);
c.gap('body', 'side', [[1.01, 1.075], [1.1, 1.2], [1.24, 1.345, 's'], [1.385, 1.468, 's'], [1.52, 1.525, 's'], [1.75, 1.545, 's'], [2.4, 1.551, 's'], [2.895, 1.55]], all);
// Drip channel between roof and sides.
c.gap('body', 'side', [[1.42, 1.525], [1.7, 1.567, 's'], [2.4, 1.575, 's'], [3.05, 1.572]], { width: 0.005 });
// Bonnet, wings, bumpers.
c.gap('nose', 'side', [[0.372, 0.905], [0.667, 0.963, 's'], [0.735, 1.0, 's'], [0.775, 1.04]], { width: 0.006, facing: 0.1 });
c.gap('nose', 'front', [[-0.5, 0.863], [0, 0.866], [0.5, 0.863]], { width: 0.006, facing: 0.03 });
c.gap('nose', 'side', [[0.24, 0.702], [0.327, 0.7], [0.4, 0.61]], {});
c.gap('body', 'side', [[3.44, 0.88], [3.448, 0.657, 0.03], [3.35, 0.537]], {});
c.gap('body', 'rear', [[0.632, 0.878], [0.85, 0.878]], { facing: 0.03, where: (p) => p[2] > 3.437 });
c.gap('body', 'side', [[3.44, 0.878], [3.62, 0.878]], { facing: 0.5 });
c.gap('body', 'rear', [[0, 0.652], [0.45, 0.652, 0.06], [0.565, 0.71, 0.05], [0.628, 0.885]], { width: 0.006 });
// Fuel flap, left side.
c.gap('body', 'side', [[3.145, 0.84, 0.02], [3.335, 0.84, 0.02], [3.335, 1.012, 0.02], [3.15, 1.012, 0.02], [3.145, 0.845]], { width: 0.004 });

/* ---- Head lamps: black outside, a silver bowl above, park and indicator strip below ---- */
const hf: Pt[] = [[0.436, 0.688, 0.01], [0.466, 0.85, 0.03], [0.545, 0.894, 0.05], [0.66, 0.908], [0.9, 0.908], [0.9, 0.645], [0.52, 0.645, 0.02]];
const hs: Pt[] = [[-0.1, 0.645], [0.215, 0.645, 0.03], [0.258, 0.69, 0.02], [0.252, 0.765, 0.03], [0.325, 0.79, 0.03], [0.352, 0.845, 0.02], [0.374, 0.908, 0.008], [-0.1, 0.908]];
/** A point of the lamp glass, pushed in along its normal, and that normal. */
const lens = new Map<string, { p: [number, number, number]; n: [number, number, number] }>();
for (const [x, y] of [[0.615, 0.822], [0.5, 0.775], [0.5, 0.845], [0.52, 0.775], [0.52, 0.845], [0.54, 0.775], [0.54, 0.845], [0.625, 0.703], [0.52, 0.703]]) lens.set(`${x},${y}`, c.hit('front', x, y, 'nose')!);
const norm = (x: number, y: number) => lens.get(`${x},${y}`)!.n, back = (x: number, y: number, d: number): [number, number, number] => { const h = lens.get(`${x},${y}`)!; return [0, 1, 2].map((k) => h.p[k] - h.n[k] * d) as [number, number, number]; };
wrap(c, 'nose', [{ view: 'front', shape: hf }, { view: 'side', shape: hs }], { to: 'housing', wall: 'gap', h: -0.002, where: (p) => p[2] < 0.5 });
wrapLamp(c, 'nose', [{ view: 'front', shape: [[0.459, 0.755, 0.01], [0.48, 0.842, 0.03], [0.56, 0.876, 0.05], [0.66, 0.893], [0.9, 0.893], [0.9, 0.755]] }, { view: 'side', shape: [[-0.1, 0.755], [0.222, 0.755, 0.02], [0.262, 0.84, 0.03], [0.3, 0.893, 0.01], [-0.1, 0.893]] }], { depth: 0.085, bowl: 'bowl', from: ['housing'] });
wrapLamp(c, 'nose', [{ view: 'front', shape: [[0.45, 0.698, 0.006], [0.457, 0.748, 0.005], [0.9, 0.748], [0.9, 0.658], [0.525, 0.658, 0.02]] }, { view: 'side', shape: [[-0.1, 0.658], [0.2, 0.658, 0.03], [0.235, 0.748, 0.02], [-0.1, 0.748]] }], { depth: 0.045, bowl: 'bowl', from: ['housing'] });
dish(c, back(0.615, 0.822, 0.045), 0.05, norm(0.615, 0.822), { depth: 0.034 });
// Faceted main beam bowl inboard, and the fins below.
for (const x of [0.5, 0.52, 0.54]) c.rod('silver@near', back(x, 0.775, 0.06), back(x, 0.845, 0.06), 0.006, { seg: 6 });
c.box('ind', 0.07, 0.04, 0.014, back(0.625, 0.703, 0.03), { r: 0.006, look: norm(0.625, 0.703) });
c.bars('silver@near', 'front', [[0.48, 0.668], [0.48, 0.74], [0.72, 0.74], [0.72, 0.668]], 9, 0.004, 0.008, { vertical: true, lift: -0.02 });
c.box('head', 0.05, 0.018, 0.012, back(0.52, 0.703, 0.034), { r: 0.004, look: norm(0.52, 0.703) });

/* ---- Grille ---- */
const gr: Pt[] = [[-0.432, 0.69, 0.008], [0.432, 0.69, 0.008], [0.46, 0.848, 0.01], [-0.46, 0.848, 0.01]];
c.cut('nose', { view: 'front', shape: gr, to: 'mesh', from: ['paint', 'gap'], depth: 0.035, wall: 'trim', facing: 0.02 });
c.strip('trim', 'front', gr, 0.012, 0.008, { closed: true, axis: true, step: 0.04, lift: -0.004, only: 'nose' });
// Two rows of half hexagons above and below the bright bars.
for (const [lo, hi] of [[0.806, 0.832], [0.704, 0.73]] as const) {
  const p: Pt[] = [];
  for (let k = 0; k <= 5; k++) {
    const x = k * 0.088;
    p.push([Math.max(0, x - 0.03), k % 2 ? hi : lo], [Math.min(0.445, x + 0.03), k % 2 ? hi : lo]);
  }
  c.strip('trim@near', 'front', p, 0.014, 0.018, { lift: -0.026, axis: true, only: 'nose' });
}
c.strip('trim', 'front', [[0, 0.768], [0.44, 0.768]], 0.056, 0.012, { lift: -0.022, axis: true, only: 'nose' });
for (const y of [0.782, 0.754]) c.strip('chrome', 'front', [[0.055, y], [0.436, y]], 0.013, 0.014, { lift: -0.012, axis: true, only: 'nose' });
c.box('chrome', 0.095, 0.095, 0.014, [0, 0.768, 0.014], { r: 0.006, rot: [-0.05, 0, Math.PI / 4], single: true });

/* ---- Bumper: intake, skid plate, fog lamps ---- */
const low: Pt[] = [[-0.39, 0.475, 0.03], [0.39, 0.475, 0.03], [0.575, 0.18], [-0.575, 0.18]];
c.cut('nose', { view: 'front', shape: low, to: 'trim', from: ['paint'], depth: -0.006, facing: 0.05 });
const intake: Pt[] = [[-0.352, 0.452, 0.015], [0.352, 0.452, 0.015], [0.432, 0.318, 0.012], [-0.432, 0.318, 0.012]];
c.cut('nose', { view: 'front', shape: intake, to: 'mesh', from: ['trim'], depth: 0.05, wall: 'trim', facing: 0.05 });
c.bars('trim@near', 'front', intake, 4, 0.009, 0.022, { lift: -0.024 });
c.bars('trim@near', 'front', intake, 9, 0.006, 0.01, { lift: -0.038, vertical: true });
c.cut('nose', { view: 'front', shape: [[-0.375, 0.302, 0.01], [0.375, 0.302, 0.01], [0.435, 0.248, 0.01], [-0.435, 0.248, 0.01]], to: 'trim', from: ['trim'], depth: -0.012, facing: 0.05 });
const fog: Pt[] = [[0.708, 0.452, 0.02], [0.672, 0.502, 0.02], [0.572, 0.488, 0.015], [0.566, 0.45, 0.02], [0.622, 0.362, 0.02], [0.69, 0.384, 0.03]];
c.cut('nose', { view: 'front', shape: fog, to: 'trim', from: ['paint'], depth: 0.02, wall: 'trim', facing: 0.05 });
{
  const h = c.hit('front', 0.642, 0.436)!, look: [number, number, number] = [0.3, 0, -1];
  c.lathe('trim', [h.p[0], h.p[1], h.p[2] + 0.012], look, [[0.046, 0.004], [0.052, 0.008], [0.06, 0], [0.062, -0.03]], { seg: 28 });
  dish(c, [h.p[0], h.p[1], h.p[2] + 0.012], 0.041, look, { depth: 0.026, bulb: 'reverse', size: 0.26 });
  c.lathe('lens', [h.p[0], h.p[1], h.p[2] + 0.012], look, [[0, 0.012], [0.02, 0.01], [0.036, 0.006], [0.046, 0]], { seg: 24 });
}

/* ---- Tail lamps: tall red strips, a clear block at the bottom corner ---- */
const clear: Pt[] = [[0.618, 1.086, 0.02], [0.7, 1.09, 0.03], [0.768, 0.945, 0.03], [0.755, 0.918, 0.015], [0.648, 0.916, 0.015]];
c.lamp('body', [{ view: 'rear', shape: clear }], { depth: 0.045, bowl: 'bowl' });
c.box('ind', 0.06, 0.05, 0.012, [0.672, 1.045, 3.575], { r: 0.005, look: [0.3, 0.1, 1] });
c.box('reverse', 0.07, 0.055, 0.012, [0.69, 0.965, 3.575], { r: 0.005, look: [0.35, 0.1, 1] });
for (const y of [0.945, 0.965, 0.985]) c.box('silver@near', 0.075, 0.004, 0.014, [0.69, y, 3.578], { r: 0.001, look: [0.35, 0.1, 1] });
// Trim behind the lamps, so their insides do not show from the cabin.
c.lining('body', (p) => p[2] > 3.3 && p[1] > 0.86 && p[1] < 1.52 && p[0] > 0.45, 'lining', ['paint'], 0.055);
wrapLamp(c, 'body', [
  { view: 'rear', shape: [[0.512, 1.476, 0.008], [0.556, 1.14, 0.03], [0.608, 1.092, 0.02], [0.632, 0.888, 0.01], [0.95, 0.888], [0.95, 1.476]] },
  { view: 'side', shape: [[3.354, 1.476, 0.01], [3.412, 1.27, 's'], [3.402, 1.128, 's'], [3.368, 1.03, 0.03], [3.378, 0.905, 0.02], [3.43, 0.888], [3.8, 0.888], [3.8, 1.476]] },
], { depth: 0.03, lens: 'lensRed', bowl: 'housing', where: (p) => p[2] > 3.3 });
{
  // Light guide down the inner edge, stop lamp beside it.
  const at = (x: number, y: number): [number, number, number] => { const h = c.hit('rear', x, y, 'body')!; return [h.p[0] - h.n[0] * 0.016, h.p[1] - h.n[1] * 0.016, h.p[2] - h.n[2] * 0.016]; };
  c.tube('tail', [1.44, 1.36, 1.28, 1.2, 1.13].map((y) => at(0.545 + (1.44 - y) * 0.16, y)), 0.011, { seg: 8, n: 16 });
  c.tube('stop', [1.42, 1.34, 1.26, 1.18].map((y) => at(0.575 + (1.42 - y) * 0.17, y)), 0.009, { seg: 6, n: 12 });
}

/* ---- Tailgate ---- */
c.cut('body', { view: 'rear', shape: [[-0.425, 0.93, 0.03], [0.425, 0.93, 0.03], [0.33, 0.745, 0.05], [-0.33, 0.745, 0.05]], to: '=', wall: 'paint', from: ['paint'], depth: 0.018 });
c.strip('chrome', 'rear', [[0, 0.976], [0.425, 0.976]], 0.06, 0.018, { round: 0.45, axis: true, only: 'body' });
c.box('chrome', 0.075, 0.06, 0.01, [0, 1.055, c.hit('rear', 0, 1.055, 'body')!.p[2]], { r: 0.008, single: true, rot: [0.12, 0, 0] });
c.box('lensRed', 0.15, 0.03, 0.012, [0, 1.505, 3.402], { r: 0.004, single: true, rot: [0.4, 0, 0] });
c.box('stop', 0.13, 0.018, 0.01, [0, 1.505, 3.396], { r: 0.003, single: true, rot: [0.4, 0, 0] });
wiper(c, 'rear', [-0.115, 1.075], [0.33, 1.165], { only: 'body', arm: 0.5 });
c.box('silver', 0.1, 0.018, 0.005, [-0.43, 0.72, c.hit('rear', 0.43, 0.72, 'body')!.p[2]], { r: 0.002, single: true, rot: [0, 0.08, 0] });
c.cut('body', { view: 'rear', shape: [[-0.55, 0.45, 0.02], [0.55, 0.45, 0.02], [0.575, 0.2], [-0.575, 0.2]], to: '=', wall: 'paint', from: ['paint'], depth: 0.012, facing: 0.05 });
// Bumper: reflectors, ledge, black lower part, parking sensors.
c.cut('body', { view: 'rear', shape: [[0.565, 0.438, 0.006], [0.575, 0.464, 0.006], [0.735, 0.468, 0.006], [0.72, 0.438, 0.01]], to: 'reflector', wall: 'gap', from: ['paint'], depth: 0.005 });
c.cut('body', { view: 'rear', shape: [[-0.485, 0.362, 0.03], [0.485, 0.362, 0.03], [0.56, 0.2], [-0.56, 0.2]], to: 'trim', wall: 'gap', from: ['paint'], depth: 0.01, facing: -0.6, where: (p) => p[2] > 3.4 });
for (const x of [0.36]) c.lathe('trim', c.hit('rear', x, 0.59, 'body')!.p, [0, 0, 1], [[0, 0.002], [0.01, 0.0015], [0.011, -0.004]], { seg: 14 });

/* ---- Sides ---- */
for (const [s, y] of [[1.915, 0.922], [2.905, 0.95]] as const) {
  // Cup below, body-coloured grip above.
  c.cut('body', { view: 'side', shape: [[s - 0.072, y - 0.078, 0.03], [s + 0.072, y - 0.078, 0.03], [s + 0.076, y + 0.02, 0.02], [s - 0.076, y + 0.02, 0.02]], to: '=', wall: 'paint', from: ['paint'], depth: 0.022, res: 0.01 });
  const h = c.hit('side', s, y, 'body')!;
  c.box('paint', 0.026, 0.056, 0.16, [h.p[0] + 0.006, y + 0.006, s], { r: 0.011, seg: 4, rot: [0, 0, Math.atan2(h.n[1], h.n[0])] });
}
c.lathe('dark', [c.hit('side', 2.035, 0.905, 'body')!.p[0], 0.905, 2.035], [1, 0, 0], [[0, 0.002], [0.009, 0.0015], [0.01, -0.004]], { seg: 12 });
doorMirror(c, [0.862, 1.125, 1.135], { w: 0.2, h: 0.118, d: 0.11, foot: [0.742, 1.078, 1.115], footR: 0.026 });
c.box('trim', 0.17, 0.03, 0.09, [0.855, 1.074, 1.135], { r: 0.013, seg: 3, rot: [0.08, -0.12, 0] });
c.box('lens', 0.11, 0.02, 0.02, [0.9, 1.098, 1.084], { r: 0.006, rot: [0, -0.2, 0] });
c.box('ind', 0.1, 0.012, 0.014, [0.9, 1.098, 1.086], { r: 0.004, rot: [0, -0.2, 0] });

/* ---- Cowl, wipers, aerial, roof ribs ---- */
c.cut('nose', { view: 'top', shape: [[0.632, 0], [0.65, 0.35, 's'], [0.7, 0.6, 's'], [0.76, 0.69], [1.0, 0.69], [1.0, -0.69], [0.76, -0.69], [0.7, -0.6, 's'], [0.65, -0.35, 's']], to: 'trim', wall: 'gap', depth: 0.006, facing: 0.4 });
wiper(c, 'front', [-0.56, 1.105], [0.0, 1.145], { only: 'body' });
wiper(c, 'front', [-0.02, 1.095], [0.54, 1.15], { only: 'body' });
c.rod('trim', [0, 1.575, 1.45], [0, 1.605, 1.475], 0.014, { r2: 0.009, seg: 7, single: true });
c.rod('trim@near', [0, 1.6, 1.472], [0, 1.72, 1.59], 0.003, { r2: 0.002, seg: 4, single: true });
for (const x of [0.12, 0.27, 0.42]) c.cut('body', { view: 'top', shape: [[1.7, x - 0.015, 0.01], [3.0, x - 0.015, 0.01], [3.0, x + 0.015, 0.01], [1.7, x + 0.015, 0.01]], to: '=', wall: 'paint', from: ['paint'], depth: -0.003, facing: 0.6, res: 0.03 });

/* ---- Inside and underneath ---- */
// A clean line where the pillar trim meets the door cards.
c.cut('body', { view: 'side', shape: (_s, y) => y - 1.09, to: '=', facing: -2, res: 0.05 });
c.lining('body', (p) => p[1] > 1.0895 && p[2] > 0.72, 'lining', undefined, 0.024);
c.lining('body', (p) => p[1] < 1.0905 && p[1] > 0.32 && p[2] > 1.05, 'dash');
cabin(c, { floor: 0.31, hip: 0.6, rows: [1.9, 2.78], x: 0.36, w: 0.46, back: 0.6, dash: { s: 1.36, y: 1.03, to: 0.92 }, half: 0.66, steer: [-0.36, 0.98, 1.44] });
c.box('mirror', 0.22, 0.06, 0.02, [0, 1.42, 1.36], { r: 0.01, single: true });
underbody(c, { y: 0.27, from: 1.7, to: 1.9, half: 0.05 });
c.box('under', 1.36, 0.05, 1.66, [0, 0.262, 1.86], { r: 0, single: true });
// Bulkhead behind the engine.
c.box('dash', 1.4, 0.72, 0.02, [0, 0.66, 0.99], { r: 0, single: true });
c.box('under', 1.1, 0.12, 0.3, [0, 0.3, 3.4], { r: 0, single: true });
c.box('under', 1.0, 0.2, 0.6, [0, 0.34, 0.6], { r: 0, single: true });
export default c;
