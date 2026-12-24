/**
 * Hyundai Creta (second generation, 2024 facelift, India): 4330 x 1790 x 1635 mm (with roof rails), wheelbase 2610.
 * Measured off straight side, front and rear photos of the emerald SX cars, scaled by the wheelbase and width.
 */
import * as THREE from 'three';
import { stack, curve, type Pt } from '../engine.ts';
import { Car } from '../parts.ts';
import { doorMirror, pull, wiper } from '../common.ts';
import { archLip, doorCards, floorPan, inside, lip, pipe } from '../suv.ts';

const L = 4.33, W = 1.79, H = 1.635, fo = 0.86, wb = 2.61;
/** Wheel outlines read off a photo as (right, up) fractions of the rim: polar for the wheel builder. */
const polar = (p: [number, number, number?][]): [number, number, number?][] => p.map(([u, v, r]) => [(Math.atan2(-u, v) * 180) / Math.PI, Math.hypot(u, v), r]);
const c = new Car({
  id: 'creta', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.535, -0.012], n: [0, 0.03, -1], w: 0.5, h: 0.115 }, rear: { p: [0, 0.868, 4.262], n: [0, 0.05, 1], w: 0.5, h: 0.115 } },
  head: [0.715, 0.665, 0.25], exhaust: [[-0.5, 0.27, 4.1]],
  driver: { hip: [-0.37, 0.62, 2.28], wheel: [-0.37, 1.0, 1.78], pedals: [0, 0.4, 1.4], lean: 0.3 },
  wheel: {
    // 17-inch diamond-cut alloy: five straight blades set off-centre, a forked blade beside each, dark wheel behind.
    rim: 0.675, width: 0.215, n: 5,
    windows: [
      polar([[-0.215, 0.24], [-0.05, 0.93], [0.13, 0.925], [0.045, 0.85], [-0.125, 0.7], [-0.137, 0.585], [-0.03, 0.7], [-0.055, 0.3]]),
      polar([[0.02, 0.33], [0.095, 0.8], [0.26, 0.895], [0.42, 0.835], [0.57, 0.74], [0.69, 0.625], [0.77, 0.52], [0.08, 0.31]]),
    ],
    dish: [[0, -0.012], [0.3, -0.012], [0.6, -0.004], [0.95, 0]], thick: 0.012,
    back: { drop: 0.012, windows: [
      polar([[0.03, 0.4], [0.05, 0.78], [0.22, 0.86], [0.4, 0.8], [0.54, 0.7], [0.62, 0.58], [0.1, 0.38]]),
    ] }, capColour: 'accent',
    colour: 0xc9ccd0, accent: 0x202226, metal: 0.8, rough: 0.3, cap: 0.27, nuts: [5, 0.21],
  }, aero: 'roof',
});

/* ---- Lower body ---- */
const smooth = (a: number, b: number, t: number) => { const u = Math.max(0, Math.min(1, (t - a) / (b - a))); return u * u * (3 - 2 * u); };
const belt = curve([[1.2, 1.07], [1.37, 1.083], [1.69, 1.1], [2.48, 1.135], [3.167, 1.166], [3.45, 1.205], [3.87, 1.192], [4.1, 1.178], [4.4, 1.17]]);
const bonnet = curve([[0.05, 0.893], [0.1, 0.922], [0.165, 0.95], [0.267, 0.985], [0.4, 1.016], [0.6, 1.047], [0.9, 1.075], [1.2, 1.09], [1.37, 1.092]]);
const nose = curve([[0.19, 0.13], [0.26, 0.05], [0.35, 0.03], [0.5, 0.026], [0.6, 0.03], [0.76, 0.037], [0.85, 0.054], [0.92, 0.074], [1.0, 0.09]]);
const tail = curve([[0.2, 4.0], [0.3, 4.18], [0.4, 4.285], [0.5, 4.31], [0.62, 4.31], [0.7, 4.298], [0.82, 4.282], [0.95, 4.288], [1.04, 4.284], [1.09, 4.262], [1.17, 4.175], [1.25, 4.08]]);
const under = curve([[0.05, 0.235], [0.2, 0.195], [0.5, 0.195], [1.2, 0.225], [3.1, 0.225], [3.9, 0.25], [4.1, 0.275], [4.2, 0.32], [4.33, 0.42]]);
/** How far the nose and tail sweep back towards the corners. */
const sweep = (x: number) => 0.2 * x * x + 0.6 * x ** 6;
c.solid({
  name: 'body', s: [-0.05, 4.4], y: [0.12, 1.3], x: 1.0, spineY: 0.65, spine: [0.6, 3.75], res: 0.055, bend: 11,
  top: (x, s) => {
    const k = 1 - smooth(1.25, 1.5, s), b = belt(s) - 0.004;
    // Bonnet: a raised middle with a soft step at its edges, then the wing tops falling away.
    const step = 0.4 + 0.12 * smooth(0.3, 1.1, s);
    return b * (1 - k) + k * (bonnet(s) - 0.02 * x * x - 0.016 * smooth(step, step + 0.09, x) - (0.055 - 0.02 * smooth(0.4, 1.1, s)) * smooth(0.58, 0.84, x) ** 1.3);
  },
  bottom: (_x, s) => under(s),
  side: stack([
    { at: 0.2, v: [[0, 0.7], [0.4, 0.82], [1.3, 0.82], [3, 0.82], [3.9, 0.82], [4.3, 0.72]] },
    { at: 0.43, v: [[0, 0.76], [0.4, 0.862], [0.86, 0.886], [1.4, 0.878], [3, 0.878], [3.47, 0.886], [3.95, 0.86], [4.3, 0.77]] },
    { at: 0.555, v: [[0, 0.77], [0.4, 0.866], [0.86, 0.888], [1.4, 0.863], [2.4, 0.86], [3, 0.864], [3.47, 0.889], [3.95, 0.868], [4.3, 0.79]] },
    { at: 0.75, v: [[0, 0.77], [0.4, 0.862], [0.86, 0.892], [1.4, 0.878], [2.4, 0.876], [3, 0.882], [3.47, 0.894], [3.95, 0.875], [4.3, 0.8]] },
    { at: 0.9, v: [[0, 0.755], [0.4, 0.845], [0.86, 0.884], [1.4, 0.886], [2.4, 0.887], [3, 0.89], [3.47, 0.892], [3.95, 0.868], [4.3, 0.79]] },
    { at: (s) => 0.955 + 0.045 * smooth(0.5, 1.3, s), v: [[0, 0.73], [0.4, 0.815], [0.86, 0.85], [1.4, 0.848], [2.4, 0.85], [3, 0.862], [3.47, 0.872], [3.95, 0.848], [4.3, 0.775]] },
    { at: (s) => Math.max(1.04, belt(s)), v: [[0, 0.68], [0.4, 0.765], [0.86, 0.79], [1.37, 0.786], [2.48, 0.768], [3.167, 0.758], [3.45, 0.745], [3.87, 0.74], [4.1, 0.745], [4.3, 0.73]] },
  ]),
  front: (x, y) => nose(y) + sweep(x),
  rear: (x, y) => tail(y) - 0.09 * x * x - 0.25 * x ** 6,
  rTop: [[0, 0.02], [0.3, 0.035], [1.0, 0.05], [1.5, 0.014], [3.9, 0.025], [4.2, 0.03]], rFront: 0.035, rRear: 0.03, rBottom: 0.03,
});

/* ---- Glasshouse ---- */
const roof = curve([[1.85, 1.5], [1.95, 1.538], [2.05, 1.566], [2.3, 1.597], [2.69, 1.61], [3.2, 1.592], [3.6, 1.548], [4.0, 1.478]]);
const scrC = curve([[0.9, 0.86], [1.095, 1.185], [1.33, 1.54], [1.526, 1.925], [1.62, 2.15]]);
const glassR = curve([[1.0, 4.2], [1.12, 4.18], [1.178, 4.142], [1.36, 3.935], [1.6, 3.67]]);
const roofTop = (x: number, s: number) => roof(s) - 0.085 * x * x - 0.1 * x ** 4;
c.solid({
  name: 'cab', s: [0.8, 4.4], y: [0.95, 1.7], x: 0.95, spineY: 1.22, spine: [1.75, 3.6], res: 0.055, bend: 11,
  top: roofTop,
  bottom: () => 1.0,
  side: stack([
    { at: 1.0, v: [[1.2, 0.79], [2.4, 0.8], [3.5, 0.81], [4.2, 0.79]] },
    { at: 1.1, v: [[1.2, 0.76], [2.4, 0.768], [3.5, 0.775], [4.2, 0.755]] },
    { at: 1.24, v: [[1.2, 0.7], [2.4, 0.715], [3.5, 0.72], [4.2, 0.69]] },
    { at: 1.38, v: [[1.2, 0.65], [2.4, 0.67], [3.5, 0.672], [4.0, 0.645]] },
    { at: 1.5, v: [[1.2, 0.59], [2.4, 0.61], [3.5, 0.612], [4.0, 0.59]] },
    { at: 1.6, v: [[1.2, 0.52], [2.4, 0.54], [3.5, 0.54], [4.0, 0.52]] },
  ]),
  front: (x, y) => scrC(y) + 0.24 * x * x, rear: (x, y) => glassR(y) - 0.13 * x * x, rTop: 0.05, rFront: 0.03, rRear: 0.022, rBottom: 0.001,
});

// Tailgate spoiler, a hair proud of the roof so its front edge reads as the shut line.
c.solid({
  name: 'sp', s: [3.5, 4.1], y: [1.3, 1.6], x: 0.8, spineY: 1.44, spine: [3.72, 3.9], res: 0.04, bend: 12,
  top: (x, s) => roofTop(x, s) + 0.003, bottom: (x, s) => 1.4 - 0.05 * x * x + 0.1 * Math.max(0, 3.9 - s),
  side: (y, s) => 0.655 - (y - 1.38) * 0.52 - 0.1 * Math.max(0, s - 3.85) + 0.003,
  front: () => 3.6, rear: (x) => 3.985 - 0.16 * x * x - 0.2 * x ** 6, rTop: [[3.5, 0.05], [3.72, 0.05], [3.92, 0.022]], rFront: 0.001, rRear: 0.014, rBottom: 0.004,
});
c.cut('sp', { view: 'top', shape: [[3.4, -1], [3.69, -1], [3.69, 1], [3.4, 1]], to: null, facing: -2 });
c.cut('sp', { view: 'top', shape: [[3.4, -1], [3.84, -1], [3.84, 1], [3.4, 1]], to: null, facing: -2, where: (_p, n) => n[1] < -0.5 });

/* ---- Plastic cladding: arches, sills, bumpers ---- */
const F = fo, R = fo + wb;
const arch = (o: number): Pt[] => [[o - 0.39, 0.1], [o - 0.385, 0.26, 's'], [o - 0.36, 0.42, 's'], [o - 0.295, 0.585, 's'], [o - 0.17, 0.7, 's'], [o, 0.735, 's'], [o + 0.17, 0.705, 's'], [o + 0.305, 0.59, 's'], [o + 0.37, 0.42, 's'], [o + 0.395, 0.26, 's'], [o + 0.4, 0.1]];
const ring = (o: number): Pt[] => [[o - 0.445, 0.42], [o - 0.42, 0.53, 's'], [o - 0.36, 0.665, 's'], [o - 0.24, 0.768, 's'], [o, 0.81, 's'], [o + 0.24, 0.772, 's'], [o + 0.365, 0.675, 's'], [o + 0.45, 0.52, 's'], [o + 0.487, 0.423]];
const plastic = { from: ['paint'], to: 'trim', depth: -0.007, normal: true, wall: 'trim' } as const;
// Bumper faces first, then everything below the sill line and round the wheels.
const lowF: Pt[] = [[-0.62, 0.562], [0.62, 0.562, 0.01], [0.632, 0.778, 0.03], [0.775, 0.772, 0.02], [0.808, 0.76, 0.02], [0.815, 0.05], [-0.62, 0.05]];
c.cut('body', { view: 'front', shape: lowF, facing: -2, where: (p) => p[2] < 0.6, ...plastic });
const skirt: Pt[] = [[0.0, 0.42], ...ring(F), ...ring(R).slice(0, -1), [R + 0.47, 0.525], [R + 0.57, 0.535, 0.02], [R + 0.675, 0.672, 0.02], [R + 0.74, 0.694], [4.6, 0.694], [4.6, 0.02], [-0.2, 0.02], [-0.2, 0.42]];
c.cut('body', { view: 'side', shape: skirt, facing: -2, ...plastic });
// The metal stands out a little round the cladding.
const flare = (o: number): Pt[] => [[o - 0.4, 0.6], [o - 0.36, 0.745, 's'], [o - 0.245, 0.822, 's'], [o, 0.862, 's'], [o + 0.245, 0.825, 's'], [o + 0.385, 0.735, 's'], [o + 0.47, 0.6]];
for (const o of [F, R]) c.cut('body', { view: 'side', shape: flare(o), to: '=', from: ['paint'], depth: -0.006, normal: true, wall: 'paint', facing: 0.1 });
// The underside is a plain sheet (below), not body skin.
c.cut('body', { view: 'top', shape: [[0.42, -1], [4.02, -1], [4.02, 1], [0.42, 1]], to: null, facing: -2, where: (p, n) => n[1] < -0.75 && p[1] < 0.3 });
for (const o of [F, R]) {
  c.arch('body', arch(o));
  archLip(c, arch(o), 0.007);
}
// Sill: silver strip along the lower edge.
c.strip('silver', 'side', [[1.36, 0.285], [1.47, 0.345, 0.05], [2.85, 0.352, 0.05], [2.965, 0.285]], 0.014, 0.012, { only: 'body' });

/* ---- Glass ---- */
const facts = { from: ['paint'] };
c.window('cab', 'front', [[-0.67, 1.128, 0.03], [-0.4, 1.1, 's'], [0, 1.092, 's'], [0.4, 1.1, 's'], [0.67, 1.128, 0.03], [0.545, 1.503, 0.05], [0.3, 1.52, 's'], [0, 1.526, 's'], [-0.3, 1.52, 's'], [-0.545, 1.503, 0.05]], { glass: 'screen', seal: 0.026, sealTo: 'gloss' });
c.window('cab', 'rear', [[-0.655, 1.2, 0.03], [-0.3, 1.188, 's'], [0, 1.186, 's'], [0.3, 1.188, 's'], [0.655, 1.2, 0.03], [0.575, 1.388, 0.03], [-0.575, 1.388, 0.03]], { seal: 0.05, sealTo: 'gloss' });
// Black window surround, then the panes.
const day: Pt[] = [[1.35, 1.06], [1.372, 1.092], [1.642, 1.302], [1.87, 1.462, 's'], [2.03, 1.51, 's'], [2.479, 1.513, 's'], [2.92, 1.494, 's'], [3.15, 1.474, 's'], [3.29, 1.42, 's'], [3.389, 1.32, 's'], [3.452, 1.205], [3.41, 1.15], [3.1, 1.08]];
c.cut('cab', { view: 'side', shape: day, to: 'trim', facing: 0.1, ...facts, depth: 0.004 });
const pane = (p: Pt[]) => c.window('cab', 'side', p, { seal: 0.009, depth: 0.004 });
pane([[1.6, 1.108, 0.02], [1.7, 1.108], [2.336, 1.138, 0.012], [2.425, 1.474, 0.015], [2.05, 1.472, 0.06], [1.9, 1.432, 's'], [1.72, 1.305, 's'], [1.58, 1.135, 0.02]]);
pane([[2.505, 1.153, 0.012], [3.14, 1.178, 0.01], [3.157, 1.443, 0.015], [2.95, 1.462, 's'], [2.555, 1.476, 0.015]]);
pane([[3.17, 1.186, 0.01], [3.403, 1.232, 0.025], [3.355, 1.32, 's'], [3.27, 1.402, 's'], [3.186, 1.436, 0.01]]);
// Silver pillar garnish: a thin line over the doors that widens into the rear pillar.
c.cut('cab', { view: 'side', shape: [[2.0, 1.512], [2.1, 1.522, 's'], [2.92, 1.512, 's'], [3.17, 1.49, 's'], [3.31, 1.434, 's'], [3.41, 1.325, 's'], [3.468, 1.18], [3.9, 1.16], [3.865, 1.2], [3.6, 1.41, 's'], [3.44, 1.522, 's'], [3.3, 1.54, 's'], [2.92, 1.548, 's'], [2.1, 1.538, 's']], to: 'silver', from: ['paint'], depth: -0.004, normal: true, facing: 0.1, wall: 'rubber' });
c.gap('cab', 'side', [[3.7, 1.53], [3.62, 1.44], [3.88, 1.19]].map((p) => [p[0] + 0.03, p[1]]) as Pt[], { width: 0.004 });

// Black lower lip of the spoiler, laid round its trailing edge, with the high stop lamp and the soffit over the glass.
{
  const yt = (x: number) => 1.454 - 0.07 * x * x, yb = (x: number) => 1.402 - 0.05 * x * x;
  c.cut('sp', { view: 'rear', shape: [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9].map((x) => [x, yt(x) - 0.007, 's'] as Pt).concat([[0.9, 1.2], [-0.9, 1.2]]), to: null, facing: -2, where: (p, n) => n[2] > 0.25 });
  lip(c, { rear: (x) => 3.985 - 0.16 * x * x - 0.2 * x ** 6, side: (y, s) => 0.658 - (y - 1.38) * 0.52 - 0.1 * Math.max(0, s - 3.85), to: 3.9, r: 0.03, top: yt, bottom: yb, under: (x) => glassR(1.4) - 0.13 * x * x - 0.02, stop: [0.21, 1.428, 1.442] });
}

/* ---- Roof: glass sunroof, rails, fin ---- */
c.cut('cab', { view: 'top', shape: [[2.12, -0.42], [2.12, 0.42], [3.2, 0.42], [3.2, -0.42]].map((p) => [...p, 0.05]) as Pt[], to: 'gloss', depth: 0.003, wall: 'rubber' });
c.gap('cab', 'top', [[2.62, -0.42], [2.62, 0.42]], { from: ['gloss'], width: 0.008 });
{
  const at = (s: number, x: number, up: number) => { const h = c.hit('top', s, x, 'cab')!; return [x, h.p[1] + up, s] as [number, number, number]; };
  const x = (s: number) => 0.52 + 0.012 * Math.sin(((s - 2.02) / 1.5) * Math.PI), S = Array.from({ length: 17 }, (_, i) => 2.03 + (1.5 * i) / 16);
  for (const [dx, r, reg] of [[0, 0.015, 'silver'], [-0.014, 0.012, 'dash']] as const) c.tube(reg, S.map((s, i) => at(s, x(s) + dx, [-0.012, 0.016, 0.031][Math.min(i, 16 - i)] ?? 0.036)), r, { n: 26, seg: 7 });
  for (const s of [2.11, 2.75, 3.45]) c.ball('dash', 0.014, 0.03, 0.06, at(s, x(s) - 0.006, 0.006), { seg: 10 });
  const y = c.hit('top', 3.55, 0, 'cab')!.p[1];
  c.plate('paint', 'side', [[3.47, y - 0.004], [3.53, y + 0.018, 's'], [3.585, y + 0.055, 0.008], [3.6, y + 0.055, 0.008], [3.615, y - 0.012]], 0, 0.009);
  c.plate('paint', 'side', [[3.46, y - 0.004], [3.55, y + 0.014, 's'], [3.62, y + 0.006], [3.62, y - 0.014]], 0, 0.02);
}

/* ---- Pressed lines and panel gaps ---- */
c.gap(null, 'side', [[1.375, 1.09], [1.31, 0.97, 's'], [1.298, 0.75, 's'], [1.35, 0.43]]);
c.gap('body', 'side', [[1.35, 0.43], [1.36, 0.36]], { from: ['trim'] });
c.gap(null, 'side', [[2.425, 1.2], [2.413, 1.1], [2.392, 0.78, 's'], [2.38, 0.37]], { from: ['paint', 'trim'] });
c.gap('cab', 'side', [[2.452, 1.51], [2.4, 1.137]], { from: ['trim'] });
c.gap(null, 'side', [[3.455, 1.21], [3.482, 1.13, 's'], [3.413, 0.952, 's'], [3.325, 0.76]]);
c.gap('body', 'side', [[1.36, 0.372], [3.03, 0.372]], { from: ['trim'] });
c.gap('body', 'side', [[0.345, 0.875], [0.44, 0.84], [0.6, 0.73]]);
c.gap('body', 'side', [[3.975, 0.95], [3.8, 0.76]]);
c.gap('body', 'top', [[0.37, 0.785], [0.5, 0.79, 's'], [0.9, 0.775, 's'], [1.2, 0.735]], { width: 0.006, facing: 0.1 });
// Fuel flap, on the left only.
c.strip('gap', 'side', [[3.6, 0.86, 0.03], [3.6, 1.0, 0.03], [3.78, 1.0, 0.03], [3.76, 0.86, 0.03]], 0.0045, 0.0012, { closed: true, single: true, lift: 0, step: 0.015, only: 'body' });

/* ---- Face ---- */
// Black band with the light signature.
c.cut('body', { view: 'front', shape: [[-0.79, 0.842], [-0.47, 0.83], [0.47, 0.83], [0.785, 0.845, 0.03], [0.812, 0.926, 0.01], [0.5, 0.919], [-0.5, 0.919], [-0.812, 0.926]], to: 'gloss', from: ['paint'], facing: 0.03 });
c.gap('body', 'front', [[-0.808, 0.929], [-0.5, 0.92], [0.5, 0.92], [0.808, 0.929]], { facing: 0.02, from: ['paint', 'gloss'], width: 0.006 });
c.cut('body', { view: 'front', shape: [[-0.555, 0.84], [-0.555, 0.61, 0.02], [-0.53, 0.59, 0.02], [0.53, 0.59, 0.02], [0.555, 0.61, 0.02], [0.555, 0.84]], to: 'gloss', from: ['paint'], depth: 0.002, wall: 'trim' });
const drl = { depth: 0.008, bowl: 'drl', from: ['gloss'] };
c.lamp('body', [{ view: 'front', shape: [[-0.336, 0.89], [0.336, 0.89], [0.336, 0.904], [-0.336, 0.904]] }], drl);
c.lamp('body', [{ view: 'front', shape: [[0.352, 0.891], [0.476, 0.891], [0.482, 0.846], [0.556, 0.848], [0.556, 0.906], [0.352, 0.905]] }], drl);
c.lamp('body', [{ view: 'front', shape: [[0.574, 0.897], [0.686, 0.899], [0.7, 0.856], [0.768, 0.864], [0.79, 0.915], [0.574, 0.909]] }], { ...drl });
// Indicator: three cells under the outer bar.
c.lamp('body', [{ view: 'front', shape: [[0.576, 0.85], [0.682, 0.856], [0.674, 0.89], [0.576, 0.888]] }], { depth: 0.02, bowl: 'bowl', from: ['gloss'] });
for (const k of [0, 1, 2]) c.strip('ind', 'front', [[0.592 + k * 0.034, 0.856 + k * 0.001], [0.592 + k * 0.034, 0.885]], 0.022, 0.004, { lift: -0.017, axis: true, only: 'body' });
// Grille: an open mesh behind three rows of tapering bars and four uprights.
const grille: Pt[] = [[-0.462, 0.606, 0.008], [0.462, 0.606, 0.008], [0.462, 0.876, 0.008], [-0.462, 0.876, 0.008]];
c.cut('body', { view: 'front', shape: grille, to: 'mesh', from: ['gloss'], depth: 0.045, wall: 'soot', facing: 0.1 });
c.bars('soot', 'front', grille, 8, 0.012, 0.012, { lift: -0.05 });
for (const x of [0.128, 0.344]) c.strip('dash', 'front', [[x, 0.608], [x, 0.874]], 0.022, 0.028, { lift: -0.032, axis: true, only: 'body', round: 0.2 });
c.strip('dash', 'front', [[0, 0.62], [0.46, 0.62]], 0.02, 0.02, { lift: -0.03, axis: true, only: 'body' });
c.strip('dash', 'front', [[-0.001, 0.866], [0.46, 0.866]], 0.02, 0.02, { lift: -0.03, axis: true, only: 'body' });
/** One bar between two uprights: a wedge that is deepest in the middle, lit from above. */
const slat = (a: number, b: number, y: number, tip = false) => {
  const n = tip ? 6 : 4, up: Pt[] = [], w = (t: number) => (tip ? 1 - 0.5 * Math.max(0, (t - 0.62) / 0.38) : 0.74 + 0.26 * Math.min(1, 5 * Math.min(t, 1 - t)));
  for (let i = 0; i <= n; i++) up.push([a + ((b - a) * i) / n, y]);
  c.strip('exhaust', 'front', up, 0.036, 0.034, { lift: -0.02, axis: true, only: 'body', round: 0.12, taper: w, step: 0.02 });
};
for (const y of [0.85, 0.775, 0.688]) {
  slat(0, 0.114, y);
  slat(0.142, 0.33, y);
  if (y > 0.8) slat(0.358, 0.448, y);
  else slat(0.358, 0.53, y, true);
}
/** Plain oval, chrome rim round a black field, where a badge would be. */
function oval(at: [number, number, number], look: [number, number, number], a: number, b: number) {
  const g = (p: [number, number][]) => new THREE.LatheGeometry(p.reverse().map(([r, d]) => new THREE.Vector2(r, d)), 36).rotateX(Math.PI / 2);
  c.geo(g([[0.84, 0.006], [0.88, 0.011], [0.95, 0.011], [1, 0.004], [1, -0.02]]), 'chrome@near', { at, look, scale: [a, b, 1], single: true });
  c.geo(g([[0, 0.009], [0.5, 0.0085], [0.87, 0.005]]), 'gloss@near', { at, look, scale: [a, b, 1], single: true });
}
// A plain oval where the maker's badge sits.
oval([0, 0.765, 0.012], [0, 0.05, -1], 0.102, 0.05);
// Parking sensors.
for (const x of [0.2, 0.57]) { const h = c.hit('front', x, 0.578, 'body')!; c.lathe('trim@near', [x, 0.578, h.p[2] + 0.001], [0, 0, -1], [[0, 0.004], [0.009, 0.003], [0.01, -0.004]], { seg: 14 }); }

// Lamp units in the bumper corners: two reflector chambers one above the other.
const unit: Pt[] = [[0.655, 0.578, 0.01], [0.772, 0.578, 0.012], [0.776, 0.742, 0.02], [0.655, 0.748, 0.016]];
c.cut('body', { view: 'front', shape: unit, to: 'gloss', from: ['trim'], depth: 0.003, wall: 'trim@near' });
c.lamp('body', [{ view: 'front', shape: [[0.672, 0.584], [0.767, 0.584], [0.77, 0.738], [0.672, 0.742]] }], { depth: 0.065, bowl: 'soot', from: ['gloss'] });
for (const [y, h] of [[0.707, 0.056], [0.622, 0.056]]) {
  // The lens sweeps back at about 45 degrees, and the chambers with it.
  const p = c.hit('front', 0.72, y, 'body')!.p, yaw = 0.74, k = Math.tan(yaw);
  c.box('bowl', 0.128, h, 0.008, [0.72, y, p[2] + 0.05], { r: 0.003, seg: 1, rot: [0, yaw, 0] });
  for (const e of [-1, 1]) c.box('bowl', 0.128, 0.004, 0.026, [0.72, y + (e * h) / 2, p[2] + 0.038], { r: 0.001, seg: 1, rot: [0, yaw, 0] });
  for (let i = -5; i <= 5; i++) if (i) c.box('chrome', 0.005, h * 0.9, 0.007, [0.72 + i * 0.0078, y, p[2] + 0.043 + i * 0.0078 * k], { r: 0.001, seg: 1, rot: [0, yaw, 0] });
  for (const e of [-1, 1]) c.box('head', 0.046, h * 0.34, 0.01, [0.72 + e * 0.021, y - h * 0.12, p[2] + 0.041 + e * 0.021 * k], { r: 0.004, seg: 1, rot: [0, yaw, 0] });
}
c.strip('trim@near', 'front', [[0.66, 0.665], [0.772, 0.665]], 0.012, 0.02, { lift: -0.045, axis: true, only: 'body' });
// Side slots under them.
for (const y of [0.505, 0.475, 0.445]) {
  c.cut('body', { view: 'front', shape: [[0.655, y - 0.01, 0.003], [0.79, y - 0.01, 0.003], [0.79, y + 0.009, 0.003], [0.65, y + 0.009, 0.003]], to: 'dark', from: ['trim'], depth: 0.02, wall: 'trim@near', facing: 0.05 });
}
// Skid plate, its opening and its corner pods.
const skid: Pt[] = [[-0.605, 0.524, 0.015], [0.605, 0.524, 0.015], [0.632, 0.505, 0.015], [0.695, 0.262, 0.015], [-0.695, 0.262, 0.015], [-0.632, 0.505, 0.015]];
c.cut('body', { view: 'front', shape: skid, to: 'silver', from: ['trim'], depth: -0.018, facing: 0.1, wall: 'trim' });
const mouth: Pt[] = [[-0.452, 0.325, 0.008], [0.452, 0.325, 0.008], [0.452, 0.474, 0.008], [-0.452, 0.474, 0.008]];
c.cut('body', { view: 'front', shape: mouth, to: 'mesh', from: ['silver'], depth: 0.055, wall: 'soot', facing: 0.1 });
c.bars('dash', 'front', mouth, 3, 0.016, 0.024, { lift: -0.03 });
for (const x of [0.105, 0.33, 0.4]) c.strip('dash', 'front', [[x, 0.327], [x, 0.472]], 0.014, 0.022, { lift: -0.03, axis: true, only: 'body' });
c.box('gloss', 0.17, 0.12, 0.02, [0, 0.4, 0.034], { r: 0.008, single: true });
c.strip('chrome@near', 'front', [[0, 0.321], [0.09, 0.321], [0.12, 0.315], [0.24, 0.315], [0.27, 0.321], [0.458, 0.321]], 0.009, 0.006, { lift: 0.016, axis: true, only: 'body' });
const pod = (y0: number, y1: number): Pt[] => [[0.5, y1, 0.012], [0.575, y1, 0.02], [0.622, y0, 0.01], [0.5, y0, 0.01]];
c.cut('body', { view: 'front', shape: pod(0.285, 0.468), to: 'dark', from: ['silver'], depth: 0.008, facing: 0.1 });
c.gap('body', 'front', [[0.476, 0.53], [0.476, 0.26]], { from: ['silver'], width: 0.004 });

/* ---- Tail ---- */
// Tail band: black glass across the car, wrapping on to the flanks.
const band: Pt[] = [[-0.8, 0.972], [0.8, 0.972], [0.8, 1.082], [-0.8, 1.082]];
c.cut('body', { view: 'rear', shape: band, to: 'gloss', from: ['paint'], facing: 0.05 });
c.lamp('body', [{ view: 'side', shape: [[3.905, 1.064, 0.012], [3.985, 0.972, 0.012], [4.5, 0.972], [4.5, 1.082], [4.05, 1.075]] }], { depth: 0.012, lens: 'lensDark', bowl: 'bowl' });
c.strip('silver@near', 'rear', [[0, 1.078], [0.77, 1.074]], 0.006, 0.004, { only: 'body', lift: 0.003 });
const red = (shape: Pt[], to = 'tail') => c.cut('body', { view: 'rear', shape, to, from: ['gloss'], depth: 0.003, wall: 'soot' });
red([[-0.534, 1.05], [0.534, 1.05], [0.534, 0.99, 0.004], [0.601, 0.99, 0.004], [0.601, 1.063, 0.004], [-0.601, 1.063, 0.004]]);
red([[0.624, 1.05], [0.697, 1.05], [0.697, 0.99, 0.004], [0.765, 0.99, 0.006], [0.768, 1.061, 0.006], [0.624, 1.063, 0.004]]);
c.lamp('body', [{ view: 'rear', shape: [[0.627, 0.992, 0.003], [0.69, 0.992, 0.003], [0.69, 1.044, 0.003], [0.627, 1.044, 0.003]] }], { depth: 0.014, lens: 'lensDark', bowl: 'housing', from: ['gloss'] });
c.strip('ind', 'rear', [[0.633, 1.018], [0.684, 1.018]], 0.013, 0.004, { lift: -0.01, axis: true, only: 'body' });
for (const [a, b] of [[0.536, 0.6], [0.626, 0.765]]) red([[a, 0.977], [b, 0.977], [b, 0.986], [a, 0.986]], 'reverse');
for (const x of [0.5675, 0.731]) c.cut('body', { view: 'rear', shape: [[x - 0.027, 0.995], [x + 0.027, 0.995], [x + 0.027, 1.012], [x - 0.027, 1.012]], to: 'stop', from: ['tail'], depth: 0.002, wall: 'soot' });
// Blank oval for the badge.
oval([0, 1.012, 4.286], [0, 0, 1], 0.066, 0.033);
// Number plate recess between two raised wedges, lamps above it.
c.cut('body', { view: 'rear', shape: [[-0.425, 0.965, 0.01], [0.425, 0.965, 0.01], [0.345, 0.785, 0.015], [-0.345, 0.785, 0.015]], to: '=', from: ['paint'], depth: 0.022, facing: 0.3, wall: 'trim@near' });
c.box('dash', 0.36, 0.016, 0.03, [0, 0.957, 4.275], { r: 0.004, single: true });
for (const x of [0.12]) c.box('reverse', 0.04, 0.006, 0.014, [x, 0.948, 4.28], { r: 0.002 });
// Tailgate shut lines.
c.gap(['body'], 'rear', [[0.613, 0.7], [0.614, 1.08], [0.64, 1.2]], { from: ['paint', 'gloss'], facing: 0.1 });
// Bumper: reflectors, silver plate, slot.
c.cut('body', { view: 'rear', shape: [[0.735, 0.66, 0.006], [0.79, 0.66, 0.006], [0.815, 0.545, 0.006], [0.758, 0.545, 0.006]], to: 'reflector', from: ['trim'], depth: -0.004, facing: 0.1 });
const rskid: Pt[] = [[-0.6, 0.632, 0.02], [0.6, 0.632, 0.02], [0.64, 0.6, 0.03], [0.7, 0.345, 0.015], [-0.7, 0.345, 0.015], [-0.64, 0.6, 0.03]];
c.cut('body', { view: 'rear', shape: rskid, to: 'silver', from: ['trim'], depth: -0.02, facing: 0.1, wall: 'trim' });
const slot: Pt[] = [[-0.468, 0.53, 0.006], [0.468, 0.53, 0.006], [0.468, 0.612, 0.006], [-0.468, 0.612, 0.006]];
c.cut('body', { view: 'rear', shape: slot, to: 'mesh', from: ['silver'], depth: 0.03, wall: 'soot', facing: 0.1 });
c.bars('dash', 'rear', slot, 3, 0.012, 0.014, { lift: -0.008 });
c.box('silver', 0.156, 0.036, 0.012, [0, 0.571, 4.322], { r: 0.004, single: true });
c.box('reverse', 0.14, 0.022, 0.008, [0, 0.571, 4.329], { r: 0.003, single: true });
c.cut('body', { view: 'rear', shape: [[0.512, 0.6, 0.012], [0.585, 0.6, 0.02], [0.63, 0.38, 0.01], [0.512, 0.38, 0.01]], to: 'dark', from: ['silver'], depth: 0.008, facing: 0.1 });
c.gap('body', 'rear', [[0.488, 0.64], [0.488, 0.34]], { from: ['silver'], width: 0.004 });
// High stop lamp in the spoiler, wiper on the glass.
wiper(c, 'rear', [0.02, 1.215], [-0.34, 1.225], { only: 'cab' });

/* ---- Sides ---- */
for (const [s, y] of [[2.225, 0.984], [3.25, 1.016]]) pull(c, s, y, { w: 0.25, h: 0.03, region: 'chrome@near' });
doorMirror(c, [0.875, 1.155, 1.62], { w: 0.2, h: 0.135, d: 0.12, foot: [0.76, 1.085, 1.6], footR: 0.022, repeater: true });
c.box('trim@near', 0.185, 0.05, 0.112, [0.875, 1.106, 1.622], { r: 0.022, seg: 2, rot: [0.08, -0.12, 0] });

/* ---- Cowl, wipers ---- */
c.cut('body', { view: 'top', shape: [[1.12, -0.66], [1.1, -0.3, 's'], [1.095, 0, 's'], [1.1, 0.3, 's'], [1.13, 0.68], [1.19, 0.73], [1.42, 0.75], [1.42, -0.75], [1.19, -0.73], [1.13, -0.68]], to: 'trim', from: ['paint'], depth: 0.01, facing: 0.2 });
c.cut('cab', { view: 'front', shape: [[-0.76, 0.9], [0.76, 0.9], [0.735, 1.09], [0.66, 1.132], [0.4, 1.106, 's'], [0, 1.096, 's'], [-0.4, 1.106, 's'], [-0.66, 1.132], [-0.735, 1.09]], to: 'trim', from: ['paint'], facing: 0.2 });
wiper(c, 'front', [0.5, 1.125], [-0.12, 1.135], { only: 'cab' });
wiper(c, 'front', [-0.12, 1.112], [-0.6, 1.15], { only: 'cab' });

/* ---- Inside ---- */
c.open('body', [[1.42, -0.735], [3.6, -0.735], [4.08, -0.7], [4.08, 0.7], [3.6, 0.735], [1.42, 0.735]], 0.95);
c.cut('cab', { view: 'top', shape: [[0.5, -1], [4.5, -1], [4.5, 1], [0.5, 1]], to: null, facing: -2, where: (p, n) => (n[1] < -0.8 && p[1] < 1.08) || p[1] < 1.03 });
c.cut('cab', { view: 'side', shape: [[3.72, 1.42], [4.2, 1.42], [4.2, 1.7], [3.72, 1.7]], to: null, facing: -2 });
c.lining('cab');
c.lining('sp', (p) => p[1] > 1.46);
doorCards(c, { from: 1.45, to: 4.02, y0: 0.5, y1: (s) => belt(s) + 0.012, shelf: [3.5, 4.08, 1.03] });
inside(c, { floor: 0.34, hip: 0.64, rows: [2.3, 3.12], x: 0.37, dash: { s: 1.72, y: 1.06, to: 1.32 }, half: 0.6, wide: 0.64, steer: [-0.37, 1.0, 1.79] });
c.box('mirror', 0.24, 0.06, 0.02, [0, 1.4, 1.93], { r: 0.012, single: true });
c.box('housing', 0.12, 0.05, 0.12, [0, 1.46, 1.9], { r: 0.012, single: true });
pipe(c, [-0.5, 0.27, 4.1]);
floorPan(c, { y: 0.29, front: 0.4, rear: 3.92, half: 0.8 });
export default c;
