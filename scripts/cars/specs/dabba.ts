/**
 * Maruti Omni (rectangular clear lamps, black bumpers, sliding door): 3370 x 1410 x 1640 mm, wheelbase 1840.
 * Read off a straight side photo and front/rear photos, scaled by the published size.
 */
import { circle, curve, stack, type Pt } from '../engine.ts';
import { Car } from '../parts.ts';
import { wrap, wrapLamp } from '../wrap.ts';
import { cabin, flap, reflector, underbody, wiper } from '../common.ts';

const L = 3.37, W = 1.41, H = 1.64, fo = 0.825, wb = 1.84;
const c = new Car({
  id: 'dabba', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.475, 0.0], n: [0, 0.02, -1], w: 0.42, h: 0.1 }, rear: { p: [0, 0.695, 3.256], n: [0, 0.03, 1], w: 0.42, h: 0.12 } },
  head: [0.52, 0.81, 0.1], exhaust: [[-0.36, 0.28, 3.25]],
  driver: { hip: [-0.33, 0.62, 1.14], wheel: [-0.33, 1.02, 0.72], pedals: [0, 0.5, 0.42], lean: 0.12 },
  wheel: {
    // 12-inch pressed steel, silver: nine half-moon vents under the step of the rim, black hub cap.
    rim: 0.65, width: 0.145, n: 9, windows: [[[-8, 0.665, 0.04], [8, 0.665, 0.04], [6.5, 0.755, 0.05], [-6.5, 0.755, 0.05]]],
    dish: [[0, -0.028], [0.36, -0.026], [0.46, -0.008], [0.6, -0.008], [0.74, -0.03], [0.82, -0.028], [0.95, -0.006]],
    colour: 0xa9adb0, accent: 0x151617, metal: 0.45, rough: 0.4, thick: 0.004, cap: 0.2, nuts: [4, 0.29], steel: true,
  }, aero: 'roof',
});

/* ---- Body: one box, windscreen and all ---- */
const roof = curve([[0.55, 1.545], [0.63, 1.585], [0.72, 1.61], [0.88, 1.63], [1.11, 1.64], [1.7, 1.626], [2.33, 1.605], [2.85, 1.58], [3.1, 1.555]]);
// Nose from the bumper up, then the screen.
const face = curve([[0.3, 0.2], [0.55, 0.145], [0.62, 0.118], [0.69, 0.09], [0.76, 0.074], [0.84, 0.068], [0.92, 0.082], [1.0, 0.123], [1.07, 0.176], [1.135, 0.23, 0], [1.6, 0.655]]);
const tail = curve([[0.3, 3.2], [0.5, 3.255], [0.59, 3.27, 0], [0.7, 3.272], [0.89, 3.268], [1.0, 3.25], [1.13, 3.215], [1.33, 3.15], [1.54, 3.06], [1.62, 3.02]]);
// The brow over each wheel: the flank below this line stands proud.
const brow = curve([[0, 0.575], [0.42, 0.575], [0.62, 0.65], [0.72, 0.662], [0.92, 0.662], [1.02, 0.65], [1.2, 0.575], [2.27, 0.575], [2.46, 0.65], [2.56, 0.662], [2.78, 0.662], [2.88, 0.65], [3.05, 0.575], [3.4, 0.575]]);
const under = curve([[0.1, 0.42], [0.3, 0.335], [3.0, 0.335], [3.2, 0.42]]);
const wide = (v: number): [number, number][] => [[0, v - 0.02], [0.35, v - 0.004], [0.8, v], [2.6, v], [3.0, v - 0.006], [3.3, v - 0.022]];
c.solid({
  name: 'body', s: [-0.05, 3.45], y: [0.25, 1.75], x: 0.8, spineY: 0.95, spine: [0.85, 2.6], res: 0.045,
  top: (x, s) => roof(s) - 0.1 * x * x,
  bottom: (_x, s) => under(s),
  side: stack([
    { at: 0.32, v: wide(0.672) },
    { at: 0.42, v: wide(0.692) },
    { at: 0.6, v: wide(0.696) },
    { at: 0.86, v: wide(0.699) },
    { at: 1.028, v: wide(0.692), corner: true },
    { at: 1.12, v: wide(0.672) },
    { at: 1.33, v: wide(0.624) },
    { at: 1.54, v: wide(0.572) },
    { at: 1.6, v: wide(0.555) },
  ]),
  front: (x, y) => face(y) + 0.11 * x * x,
  rear: (x, y) => tail(y) - 0.075 * x * x,
  rTop: 0.035, rFront: [[0.4, 0.07], [0.95, 0.065], [1.15, 0.04], [1.6, 0.035]], rRear: [[0.4, 0.04], [1.0, 0.05], [1.5, 0.05]], rBottom: 0.02,
});

/* ---- Bumpers ---- */
c.solid({
  name: 'fb', s: [-0.05, 0.4], y: [0.25, 0.7], x: 0.8, spineY: 0.47, spine: [0.14, 0.2], res: 0.03,
  top: (_x, s) => 0.612 - 0.045 * Math.max(0, 0.1 - s) / 0.1, bottom: (_x, s) => 0.332 + 0.1 * Math.max(0, 0.06 - s),
  side: (y, s) => 0.705 - 0.12 * Math.max(0, 0.12 - s) - 0.3 * Math.max(0, 0.43 - y) ** 1.2,
  front: (x, y) => 0.002 + 0.075 * x * x + 0.9 * Math.max(0, Math.abs(x) - 0.56) ** 2 + 0.55 * Math.max(0, 0.425 - y) + 0.06 * Math.max(0, y - 0.52),
  rear: (_x, y) => 0.24 + 0.05 * (0.6 - y), rTop: 0.02, rFront: 0.025, rRear: 0.005, rBottom: 0.02,
}, 'trim');
c.solid({
  name: 'rb', s: [2.95, 3.45], y: [0.25, 0.65], x: 0.8, spineY: 0.42, spine: [3.18, 3.26], res: 0.03,
  top: () => 0.505, bottom: (_x, s) => 0.338 + 0.06 * Math.max(0, s - 3.2),
  side: (y, s) => 0.705 - 0.15 * Math.max(0, s - 3.22) - 0.2 * Math.max(0, 0.4 - y),
  front: (_x, y) => 3.05 + 0.5 * Math.max(0, y - 0.34), rear: (x, y) => 3.37 - 0.07 * x * x - 0.9 * Math.max(0, Math.abs(x) - 0.58) ** 2 - 0.35 * Math.max(0, 0.39 - y),
  rTop: 0.018, rFront: 0.005, rRear: 0.025, rBottom: 0.02,
}, 'trim');

/* ---- Arches ---- */
const arch = (s: number): Pt[] => [[s - 0.315, 0.1], [s - 0.315, 0.33, 's'], [s - 0.275, 0.49, 's'], [s - 0.16, 0.6, 's'], [s, 0.62, 's'], [s + 0.16, 0.6, 's'], [s + 0.275, 0.49, 's'], [s + 0.315, 0.33, 's'], [s + 0.315, 0.1]];
for (const s of [fo, fo + wb]) c.arch(['body'], arch(s), { low: 0.335 });

/* ---- Pressings in the flank ---- */
// Below the brow the panel stands 6 mm proud, up and over each wheel.
c.cut('body', { view: 'side', shape: (s, y) => Math.max(y - brow(s), 0.268 - s, s - 3.19), to: '=', wall: 'paint', from: ['paint'], depth: -0.006, facing: 0.3, res: 0.015 });
c.gap('body', 'side', [[0.275, 0.713], [3.19, 0.713]], { width: 0.005 });

/* ---- Glass ---- */
c.window('body', 'front', [[-0.638, 1.152, 0.025], [0, 1.142], [0.638, 1.152, 0.025], [0.538, 1.535, 0.05], [0.3, 1.549, 's'], [0, 1.553, 's'], [-0.3, 1.549, 's'], [-0.538, 1.535, 0.05]], { glass: 'screen', seal: 0.022 });
c.window('body', 'side', [[1.228, 1.166, 0.012], [1.236, 1.548, 0.02], [0.722, 1.548, 0.05], [0.442, 1.225, 0.03], [0.438, 1.166, 0.012]], { seal: 0.01 });
c.window('body', 'side', [[1.452, 1.1, 0.03], [1.438, 1.533, 0.03], [2.244, 1.52, 0.03], [2.266, 1.1, 0.03]], { seal: 0.022 });
c.window('body', 'side', [[2.374, 1.1, 0.04], [2.345, 1.517, 0.04], [2.9, 1.495, 0.07], [3.02, 1.1, 0.05]], { seal: 0.022 });
c.window('body', 'rear', [[-0.57, 1.05, 0.09], [0.57, 1.05, 0.09], [0.5, 1.51, 0.07], [0, 1.53], [-0.5, 1.51, 0.07]], { seal: 0.028 });
// Sliding panes of the middle window.
c.strip('rubber', 'side', [[1.862, 1.12], [1.85, 1.51]], 0.022, 0.006, { lift: -0.004 });
c.box('trim', 0.02, 0.05, 0.03, [0.655, 1.17, 1.5], { r: 0.006 });
c.strip('rubber', 'side', [[0.45, 1.162], [1.225, 1.162]], 0.014, 0.008, { lift: -0.002 });

/* ---- Doors ---- */
const open = { from: ['paint', 'gap'] };
c.gap('body', 'side', [[0.272, 0.345], [0.266, 1.04, 's'], [0.29, 1.15, 's'], [0.4, 1.3], [0.655, 1.578, 0.05], [1.262, 1.578, 0.02], [1.275, 1.16], [1.296, 1.1], [1.296, 0.76], [1.28, 0.53, 0.03], [1.115, 0.512]], open);
c.gap('body', 'side', [[1.404, 1.578], [1.404, 0.4, 0.015], [2.326, 0.4, 0.015], [2.326, 1.558]], open);
c.gap('body', 'side', [[1.404, 1.574], [2.326, 1.556]], open);
c.gap(['body'], 'rear', [[0, 1.548], [0.49, 1.532, 0.05], [0.545, 1.4], [0.64, 0.93], [0.6, 0.85], [0.588, 0.56, 0.05], [0.55, 0.49, 0.03], [0, 0.49]], { width: 0.006 });
// Drip rail along the roof, ending in a small fin.
c.strip('paint', 'side', [[0.72, 1.581], [1.1, 1.597, 's'], [1.7, 1.586, 's'], [2.4, 1.563, 's'], [3.03, 1.533]], 0.012, 0.014, { lift: -0.004 });
c.strip('gap', 'side', [[0.74, 1.573], [1.1, 1.588, 's'], [1.7, 1.577, 's'], [2.4, 1.554, 's'], [3.0, 1.526]], 0.005, 0.002, { lift: 0 });
// Rail the sliding door runs on, and its black end cap by the lamp.
c.cut('body', { view: 'side', shape: [[2.335, 0.834], [3.24, 0.834], [3.24, 0.876], [2.335, 0.876]], to: 'gap', wall: 'trim', from: ['paint'], depth: 0.008 });
c.strip('silver', 'side', [[2.342, 0.8655], [3.1, 0.8655]], 0.013, 0.009, { lift: -0.004 });
c.strip('silver', 'side', [[2.342, 0.8455], [3.1, 0.8455]], 0.013, 0.009, { lift: -0.004 });
c.strip('trim', 'side', [[3.1, 0.855], [3.215, 0.855]], 0.042, 0.013, { lift: -0.004, round: 0.2 });
flap(c, 1.147, 0.985, { w: 0.13, h: 0.042 });
c.lathe('chrome', [0.6975, 0.935, 1.23], [1, 0, 0], [[0, 0.004], [0.011, 0.003], [0.012, -0.01]], { seg: 14 });
c.cut('body', { view: 'side', shape: [[1.468, 0.835, 0.03], [1.565, 0.835, 0.03], [1.565, 1.005, 0.03], [1.468, 1.005, 0.03]], to: '=', wall: 'paint', from: ['paint'], depth: 0.016, res: 0.01 });
c.box('trim', 0.03, 0.15, 0.03, [0.7, 0.925, 1.528], { r: 0.009, seg: 3 });
c.box('trim', 0.03, 0.03, 0.035, [0.69, 0.985, 1.528], { r: 0.006 });
// Cooling slots behind the front wheel.
for (const y of [0.425, 0.455, 0.485]) c.cut('body', { view: 'side', shape: [[1.2 - (0.485 - y) * 0.6, y, 0.004], [1.365, y, 0.004], [1.365, y + 0.012, 0.004], [1.2 - (0.485 - y) * 0.6, y + 0.012, 0.004]], to: 'gap', wall: 'paint', depth: 0.01 });
// Side repeater high on the pillar.
{
  const h = c.hit('side', 1.345, 1.475)!, t: [number, number, number] = [0, 0, Math.atan2(h.n[1], h.n[0])];
  c.box('trim', 0.014, 0.086, 0.048, [h.p[0] + 0.002, 1.475, 1.345], { r: 0.005, rot: t });
  c.box('ind', 0.022, 0.07, 0.036, [h.p[0] + 0.007, 1.476, 1.345], { r: 0.008, rot: t });
}
// Fuel cap, right side only.
c.lathe('silver', [-0.683, 0.485, 3.095], [-1, 0, 0], [[0, 0.016], [0.018, 0.016], [0.022, 0.012], [0.028, 0.01], [0.033, 0.004], [0.034, -0.01]], { seg: 24, single: true });

/* ---- Mirrors ---- */
c.box('trim', 0.135, 0.195, 0.07, [0.765, 1.29, 0.5], { r: 0.026, seg: 4, rot: [0.03, -0.1, 0.02] });
c.box('mirror', 0.108, 0.165, 0.006, [0.768, 1.29, 0.537], { r: 0.002, rot: [0.03, -0.1, 0.02] });
c.tube('trim', [[0.745, 1.21, 0.49], [0.735, 1.165, 0.485], [0.7, 1.15, 0.475], [0.655, 1.17, 0.47]], 0.013, { seg: 8 });
c.box('trim', 0.03, 0.06, 0.07, [0.662, 1.172, 0.47], { r: 0.01 });

/* ---- Face ---- */
const grey = 'dark';
const bezF: Pt[] = [[0.308, 0.705, 0.025], [0.345, 0.93, 0.045], [0.55, 0.938], [0.8, 0.938], [0.8, 0.705]], bezS: Pt[] = [[-0.1, 0.705], [0.172, 0.705, 0.03], [0.178, 0.938, 0.03], [-0.1, 0.938]];
wrap(c, 'body', [{ view: 'front', shape: bezF }, { view: 'side', shape: bezS }], { to: grey, wall: grey, h: 0.009, where: (p) => p[2] < 0.3 });
const panel: Pt[] = [[-0.36, 0.735], [0.36, 0.735], [0.36, 0.89], [-0.36, 0.89]];
c.cut('body', { view: 'front', shape: panel, to: grey, from: ['paint'], depth: -0.004 });
const insert: Pt[] = [[-0.295, 0.862, 0.008], [0.295, 0.862, 0.008], [0.28, 0.8, 0.02], [0.2, 0.762, 0.03], [-0.2, 0.762, 0.03], [-0.28, 0.8, 0.02]];
c.cut('body', { view: 'front', shape: insert, to: 'paint', wall: 'housing', from: [grey], depth: 0.012 });
c.strip(grey, 'front', [[0, 0.815], [0.283, 0.822]], 0.014, 0.014, { lift: -0.01, axis: true });
c.box('silver', 0.07, 0.06, 0.012, [0, 0.815, 0.062], { r: 0.01, single: true, rot: [-0.15, 0, 0] });
const lensF: Pt[] = [[0.385, 0.742, 0.012], [0.412, 0.876, 0.02], [0.648, 0.879, 0.035], [0.66, 0.8], [0.65, 0.745, 0.035]];
c.lamp('body', [{ view: 'front', shape: lensF }], { depth: 0.085, bowl: 'bowl', from: [grey] });
c.strip('gap', 'front', lensF, 0.006, 0.004, { closed: true, lift: 0.003, only: 'body' });
reflector(c, [0.535, 0.812, 0.128], 0.058, { depth: 0.042 });
reflector(c, [0.426, 0.766, 0.108], 0.017, { depth: 0.012, bowl: 'housing', bulb: 'ind', size: 0.6 });
c.bars('bowl', 'front', lensF, 11, 0.016, 0.01, { vertical: true, lift: -0.086, inset: 0.006 });
// Bumper: indicators, lower intake.
const slot: Pt[] = [[-0.33, 0.358, 0.008], [0.33, 0.358, 0.008], [0.3, 0.41, 0.01], [-0.3, 0.41, 0.01]];
c.cut('fb', { view: 'front', shape: slot, to: 'gap', depth: 0.03, wall: 'trim', facing: 0.05 });
c.bars('trim@near', 'front', slot, 1, 0.012, 0.02, { lift: -0.018 });
const sig: Pt[] = [[0.43, 0.462, 0.006], [0.62, 0.462, 0.006], [0.62, 0.53, 0.006], [0.43, 0.53, 0.006]];
c.cut('fb', { view: 'front', shape: sig, to: 'housing', depth: 0.004, from: ['trim'] });
c.lamp('fb', [{ view: 'front', shape: [[0.438, 0.468, 0.005], [0.612, 0.468, 0.005], [0.612, 0.524, 0.005], [0.438, 0.524, 0.005]] }], { depth: 0.014, lens: 'lensAmber', bowl: 'ind', from: ['housing'] });
c.gap('fb', 'side', [[0, 0.445], [0.3, 0.445]], { from: ['trim'], width: 0.005 });

/* ---- Tail ---- */
const tl = (b: number, t: number, i = 0.612): Pt[] => [[i, b], [0.8, b], [0.8, t], [i, t]];
const ts = (b: number, t: number, i = 3.208): Pt[] => [[i, b], [3.5, b], [3.5, t], [i, t]];
wrap(c, 'body', [{ view: 'rear', shape: tl(0.572, 0.876, 0.604) }, { view: 'side', shape: ts(0.572, 0.876, 3.198) }], { to: 'housing', wall: 'trim', h: 0.005, from: ['paint', 'gap'], where: (p) => p[2] > 3.1 });
for (const [b, t, lens, bulb] of [[0.71, 0.82, 'lensRed', 'tail'], [0.643, 0.705, 'lensAmber', 'ind'], [0.583, 0.638, 'lensRed', 'reflector']] as const)
  wrapLamp(c, 'body', [{ view: 'rear', shape: tl(b, t) }, { view: 'side', shape: ts(b, t) }], { depth: 0.018, lens, bowl: bulb, from: ['housing'], where: (p) => p[2] > 3.1 });
{
  const h = c.hit('rear', 0.642, 0.765, 'body')!;
  c.box('stop', 0.036, 0.075, 0.006, [0, 1, 2].map((k) => h.p[k] - h.n[k] * 0.004) as [number, number, number], { r: 0.002, look: h.n });
}
for (const y of [0.835, 0.85, 0.864]) c.strip('trim@near', 'rear', [[0.61, y], [0.66, y]], 0.004, 0.003, { lift: 0.004 });
const recess: Pt[] = [[-0.3, 0.8, 0.02], [0.3, 0.8, 0.02], [0.265, 0.61, 0.025], [-0.265, 0.61, 0.025]];
c.cut('body', { view: 'rear', shape: recess, to: '=', wall: 'paint', from: ['paint'], depth: 0.022 });
c.gap('body', 'rear', [[0.292, 0.702], [0.598, 0.702]], { width: 0.005 });
c.strip('trim', 'rear', [[0, 0.822], [0.322, 0.818]], 0.05, 0.02, { round: 0.35, axis: true });
c.lathe('chrome', [0, 0.878, 3.264], [0, 0, 1], [[0, 0.01], [0.012, 0.01], [0.014, 0.006], [0.02, 0.004], [0.021, -0.01]], { seg: 18, single: true });
for (const [x, w] of [[-0.49, 0.12], [0.49, 0.12]] as const) c.box('gloss', w, 0.028, 0.008, [x, 0.836, c.hit('rear', 0.49, 0.836)!.p[2] + 0.003], { r: 0.003, single: true, rot: [0, Math.sign(x) * -0.075, 0] });
// Reversing lamps let into the bumper.
c.lamp('rb', [{ view: 'rear', shape: [[0.385, 0.392, 0.006], [0.49, 0.392, 0.006], [0.49, 0.432, 0.006], [0.385, 0.432, 0.006]] }], { depth: 0.022, from: ['trim'], bowl: 'bowl' });
c.box('reverse', 0.06, 0.024, 0.01, [0.437, 0.412, 3.34], { r: 0.003 });
c.gap('rb', 'rear', [[0, 0.475], [0.7, 0.475]], { from: ['trim'], width: 0.005 });

/* ---- Wipers, washer, roof clips, mud flaps ---- */
wiper(c, 'front', [-0.53, 1.13], [0.06, 1.205], { arm: 0.52 });
wiper(c, 'front', [0.02, 1.128], [0.58, 1.215], { arm: 0.52 });
c.ball('trim', 0.011, 0.014, 0.016, [0.11, 1.112, 0.206], { single: true, seg: 10 });
c.rod('trim', [-0.655, 1.2, 0.33], [-0.665, 1.21, 0.325], 0.008, { single: true });
c.box('silver', 0.03, 0.012, 0.04, [0.38, 1.57, 2.92], { r: 0.004 });
for (const [s, y] of [[1.165, 0.27], [3.0, 0.27]] as const) c.box('rubber', 0.18, 0.21, 0.008, [0.595, y, s], { r: 0.002 });

// Creases last: they split the skin, and a recess cut across the split would grow walls along it.
c.crease('body', 'side', [[0.3, 1.028], [3.1, 1.028]], { fade: 0.25 });
c.crease('body', 'rear', [[0, 0.59], [0.62, 0.59]]);

/* ---- Inside and underneath ---- */
c.lining('body', (p) => !(p[2] > 3.15 && p[1] > 0.55 && p[1] < 0.9 && p[0] > 0.59) && p[1] > 1.05 && p[2] > 0.25);
c.lining('body', (p) => !(p[2] > 3.15 && p[1] > 0.55 && p[1] < 0.9 && p[0] > 0.59) && p[1] <= 1.05 && p[1] > 0.42 && p[2] > 0.24 && p[2] < 3.2, 'dash');
cabin(c, { floor: 0.44, hip: 0.645, rows: [1.14, 2.45], x: 0.33, w: 0.42, back: 0.54, dash: { s: 0.74, y: 1.06, to: 0.32 }, half: 0.62, steer: [-0.33, 1.02, 0.76] });
c.box('mirror', 0.2, 0.06, 0.02, [0, 1.45, 0.7], { r: 0.01, single: true });
underbody(c, { y: 0.35, from: 1.12, to: 2.34, half: 0.62 });
c.box('under', 0.7, 0.14, 1.15, [0, 0.33, 1.73], { r: 0, single: true });
c.box('under', 1.0, 0.1, 0.5, [0, 0.38, 3.0], { r: 0, single: true });
export default c;
