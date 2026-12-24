/**
 * Tata Nexon (2023 facelift, India): 3995 x 1804 x 1620 mm (with roof rails), wheelbase 2498, 16-inch alloys.
 * Measured off straight side, front, rear and wheel photos, scaled by the wheelbase and width. Black roof, as on the two-tone cars.
 */
import * as THREE from 'three';
import { stack, curve, type Pt, type V3 } from '../engine.ts';
import { Car } from '../parts.ts';
import { doorMirror, wiper } from '../common.ts';
import { archLip, doorCards, floorPan, inside, lip, pipe } from '../suv.ts';

const L = 3.995, W = 1.804, H = 1.62, fo = 0.796, wb = 2.498;
/** Wheel outlines read off a photo as (right, up) fractions of the rim: polar for the wheel builder. */
const polar = (p: [number, number, number?][]): [number, number, number?][] => p.map(([u, v, r]) => [(Math.atan2(-u, v) * 180) / Math.PI, Math.hypot(u, v), r]);
const c = new Car({
  id: 'nexon', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.58, -0.012], n: [0, 0.03, -1], w: 0.5, h: 0.11 }, rear: { p: [0, 0.598, 4.004], n: [0, 0.02, 1], w: 0.5, h: 0.11 } },
  head: [0.735, 0.748, 0.24], exhaust: [[-0.42, 0.3, 3.8]],
  driver: { hip: [-0.36, 0.63, 2.1], wheel: [-0.36, 0.99, 1.62], pedals: [0, 0.4, 1.26], lean: 0.3 },
  wheel: {
    // 16-inch diamond-cut alloy: a thin-lined five-pointed star, with a slatted patch at the rim beside each point.
    rim: 0.69, width: 0.21, n: 5,
    windows: [
      polar([[0.014, 0.175], [-0.02, 0.925], [0.1, 0.93], [0.3, 0.885], [0.45, 0.82], [0.56, 0.75], [0.645, 0.435], [0.845, 0.374], [0.16, 0.068]]),
      polar([[0.605, 0.72], [0.632, 0.7], [0.707, 0.455], [0.678, 0.452]]),
      polar([[0.668, 0.665], [0.692, 0.64], [0.765, 0.45], [0.736, 0.452]]),
      polar([[0.73, 0.595], [0.752, 0.565], [0.82, 0.44], [0.792, 0.446]]),
    ],
    dish: [[0, -0.012], [0.3, -0.012], [0.6, -0.004], [0.95, 0]], thick: 0.01,
    back: { drop: 0.01, windows: [polar([[0.1, 0.38], [0.07, 0.8], [0.28, 0.66], [0.43, 0.32], [0.24, 0.27]])] }, capColour: 'accent',
    colour: 0xc9ccd0, accent: 0x17181b, metal: 0.8, rough: 0.3, cap: 0.16, nuts: [5, 0.26],
  }, aero: 'roof',
});
const smooth = (a: number, b: number, t: number) => { const u = Math.max(0, Math.min(1, (t - a) / (b - a))); return u * u * (3 - 2 * u); };
/** A shape given from the centre line outwards and back to it, completed on the other side. */
const sym = (h: Pt[]): Pt[] => [...h, ...h.slice().reverse().filter((p) => p[0] !== 0).map((p) => [-(p[0] as number), ...p.slice(1)] as Pt)];

/* ---- Lower body ---- */
const belt = curve([[0.9, 0.99], [1.1, 1.01], [1.305, 1.034], [1.66, 1.074], [2.07, 1.115], [2.34, 1.145], [2.75, 1.177], [3.16, 1.208], [3.43, 1.224], [3.68, 1.228], [3.85, 1.212], [4.1, 1.18]]);
const shoulder = curve([[0.2, 0.8], [1.2, 0.862], [2.26, 0.968], [3.2, 1.068], [4.0, 1.12]]);
const bonnet = curve([[0.03, 0.895], [0.07, 0.915], [0.12, 0.937], [0.26, 0.992], [0.4, 1.036], [0.48, 1.058], [0.67, 1.088], [0.9, 1.108], [1.0, 1.112], [1.2, 1.115]]);
const nose = curve([[0.24, 0.1], [0.3, 0.035], [0.34, 0.012], [0.4, 0.002], [0.56, 0.0], [0.66, 0.012], [0.787, 0.002, 0], [0.83, 0.02], [0.88, 0.034], [0.93, 0.06], [1.0, 0.09]]);
const tail = curve([[0.24, 3.78], [0.32, 3.86], [0.39, 3.94], [0.48, 3.99], [0.58, 3.994], [0.66, 3.985], [0.76, 3.968], [0.93, 3.962], [1.05, 3.972], [1.12, 3.982], [1.155, 3.975], [1.2, 3.935], [1.26, 3.87]]);
const under = curve([[0.05, 0.3], [0.2, 0.288], [0.5, 0.285], [1.2, 0.285], [2.9, 0.29], [3.5, 0.3], [3.8, 0.325], [4.0, 0.4]]);
const sweep = (x: number) => 0.18 * x * x + 0.62 * x ** 6;
c.solid({
  name: 'body', s: [-0.05, 4.08], y: [0.16, 1.32], x: 1.0, spineY: 0.68, spine: [0.55, 3.5], res: 0.055, bend: 11,
  top: (x, s) => {
    const k = 1 - smooth(0.9, 1.15, s), step = 0.4 + 0.14 * smooth(0.2, 0.9, s);
    return (belt(s) - 0.004) * (1 - k) + k * (bonnet(s) - 0.02 * x * x - 0.014 * smooth(step, step + 0.09, x) - (0.05 - 0.008 * smooth(0.4, 0.9, s)) * smooth(0.6, 0.86, x) ** 1.3);
  },
  bottom: (_x, s) => under(s),
  side: stack([
    { at: 0.24, v: [[0, 0.73], [0.4, 0.83], [1.2, 0.835], [2.9, 0.835], [3.6, 0.83], [4, 0.73]] },
    { at: 0.45, v: [[0, 0.79], [0.3, 0.853], [0.8, 0.89], [1.35, 0.872], [2.7, 0.872], [3.29, 0.892], [3.7, 0.868], [4, 0.8]] },
    { at: 0.6, v: [[0, 0.79], [0.3, 0.857], [0.8, 0.894], [1.35, 0.862], [2.6, 0.86], [3.29, 0.894], [3.7, 0.872], [4, 0.8]] },
    { at: (s) => shoulder(s) - 0.09, v: [[0, 0.78], [0.3, 0.846], [0.8, 0.89], [1.35, 0.856], [2.6, 0.848], [3.29, 0.87], [3.7, 0.845], [4, 0.785]] },
    { at: shoulder, corner: true, v: [[0, 0.76], [0.3, 0.832], [0.8, 0.88], [1.3, 0.876], [2.4, 0.868], [3.2, 0.862], [3.7, 0.826], [4, 0.77]] },
    { at: belt, v: [[0, 0.66], [0.4, 0.74], [0.8, 0.79], [1.3, 0.8], [2.3, 0.798], [3.2, 0.782], [3.7, 0.752], [4, 0.7]] },
  ]),
  front: (x, y) => nose(y) + sweep(x),
  rear: (x, y) => tail(y) - 0.12 * x * x - 0.3 * x ** 6,
  rTop: [[0, 0.02], [0.3, 0.035], [0.9, 0.045], [1.2, 0.026], [3.6, 0.028], [4, 0.025]], rFront: 0.035, rRear: 0.03, rBottom: 0.03,
});

/* ---- Glasshouse: roof and pillars in black ---- */
const roof = curve([[1.4, 1.472], [1.6, 1.512], [1.76, 1.542], [1.95, 1.57], [2.15, 1.59], [2.45, 1.598], [2.8, 1.586], [3.18, 1.553], [3.43, 1.522], [3.76, 1.497], [4.0, 1.48]]);
const scrC = curve([[0.88, 0.74], [1.05, 0.9], [1.1, 0.955], [1.3, 1.29], [1.42, 1.51], [1.5, 1.665], [1.56, 1.8], [1.62, 1.95]]);
const glassR = curve([[0.95, 3.8], [1.12, 3.88], [1.2, 3.9], [1.39, 3.67], [1.5, 3.53], [1.65, 3.36]]);
const sag = curve([[1.1, 0.42], [1.2, 0.4], [1.39, 0.08], [1.6, 0.05]]);
const roofTop = (x: number, s: number) => roof(s) - 0.07 * x * x - 0.12 * x ** 4;
const cabSide = stack([
  { at: 1.0, v: [[0.9, 0.78], [1.3, 0.8], [2.4, 0.825], [3.4, 0.805], [3.95, 0.76]] },
  { at: 1.1, v: [[0.9, 0.74], [1.3, 0.77], [2.4, 0.797], [3.4, 0.785], [3.95, 0.735]] },
  { at: 1.22, v: [[0.9, 0.68], [1.3, 0.715], [2.4, 0.752], [3.4, 0.745], [3.95, 0.7]] },
  { at: 1.36, v: [[0.9, 0.61], [1.3, 0.65], [2.4, 0.692], [3.4, 0.682], [3.95, 0.63]] },
  { at: 1.5, v: [[0.9, 0.53], [1.3, 0.58], [2.4, 0.622], [3.4, 0.605], [3.95, 0.55]] },
  { at: 1.6, v: [[0.9, 0.45], [1.3, 0.5], [2.4, 0.54], [3.4, 0.52], [3.95, 0.48]] },
]);
c.solid({
  name: 'cab', s: [0.6, 4.1], y: [0.9, 1.7], x: 0.95, spineY: 1.2, spine: [1.5, 3.4], res: 0.055, bend: 11,
  top: roofTop, bottom: () => 0.95, side: cabSide,
  front: (x, y) => scrC(y) + 0.24 * x * x, rear: (x, y) => glassR(y) - sag(y) * x * x, rTop: 0.05, rFront: 0.03, rRear: 0.02, rBottom: 0.001,
}, 'gloss');
// Roof spoiler: a wing that carries the roof line back, its lower face cut away towards the glass.
c.solid({
  name: 'sp', s: [3.2, 3.9], y: [1.2, 1.62], x: 0.8, spineY: 1.44, spine: [3.45, 3.62], res: 0.045, bend: 12,
  top: (x, s) => roofTop(x, s) + 0.003, bottom: (x, s) => 1.405 - 0.1 * x * x + 0.28 * Math.max(0, s - 3.66) + 0.1 * Math.max(0, 3.6 - s),
  side: (y, s) => cabSide(y, s) + 0.003, front: () => 3.3, rear: (x) => 3.765 - 0.22 * x * x - 0.2 * x ** 6,
  rTop: [[3.2, 0.05], [3.5, 0.05], [3.7, 0.018]], rFront: 0.001, rRear: 0.014, rBottom: 0.01,
}, 'gloss');
{
  const yt = (x: number) => 1.474 - 0.09 * x * x;
  c.cut('sp', { view: 'side', shape: [[3.1, 1.1], [3.62, 1.1], [3.62, 1.414], [3.1, 1.414]], to: null, facing: -2 });
  c.cut('sp', { view: 'top', shape: [[3.1, -1], [3.64, -1], [3.64, 1], [3.1, 1]], to: null, facing: -2, where: (_p, n) => n[1] < -0.4 });
  c.cut('sp', { view: 'rear', shape: [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9].map((x) => [x, yt(x) - 0.006, 's'] as Pt).concat([[0.9, 1.1], [-0.9, 1.1]]), to: null, facing: -2, where: (p) => p[2] > 3.6 });
  lip(c, { rear: (x) => 3.765 - 0.22 * x * x - 0.2 * x ** 6, side: (y, s) => cabSide(y, s) + 0.004, to: 3.6, r: 0.03, top: yt, bottom: (x) => 1.405 - 0.1 * x * x, under: (x) => glassR(1.4) - sag(1.4) * x * x - 0.02, stop: [0.15, 1.436, 1.448], lean: 1.1 });
}
c.cut('sp', { view: 'top', shape: [[3.1, -1], [3.44, -1], [3.44, 1], [3.1, 1]], to: null, facing: -2 });

// The shoulder: one line pressed from the front wing up to the tail lamp.
c.crease('body', 'side', [[0.95, shoulder(0.95)], [1.6, shoulder(1.6)], [2.26, shoulder(2.26)], [2.8, shoulder(2.8)], [3.2, shoulder(3.2)], [3.55, shoulder(3.55)]], { fade: 0.4 });

/* ---- Plastic cladding ---- */
const F = fo, R = fo + wb;
/** Wheel arch: the opening and the outer edge of its cladding (m = -1 turns the longer side to the rear). */
const arch = (o: number, m = 1): Pt[] => ([[-0.41, 0.1], [-0.405, 0.434, 's'], [-0.371, 0.559, 's'], [-0.297, 0.655, 's'], [-0.184, 0.724, 's'], [-0.05, 0.75, 's'], [0.08, 0.746, 's'], [0.2, 0.712, 's'], [0.292, 0.633, 's'], [0.36, 0.502, 's'], [0.382, 0.335, 's'], [0.384, 0.1]] as Pt[]).map((p) => [o + m * (p[0] as number), ...p.slice(1)] as Pt);
const ring = (o: number, end: number): Pt[] => [[o - 0.474, end], [o - 0.445, 0.57, 's'], [o - 0.377, 0.684, 's'], [o - 0.275, 0.775, 's'], [o - 0.15, 0.829, 's'], [o, 0.843, 's'], [o + 0.145, 0.822, 's'], [o + 0.27, 0.758, 's'], [o + 0.361, 0.65, 's'], [o + 0.418, 0.525, 's']];
const plastic = { from: ['paint'], to: 'trim', depth: -0.005, normal: true, wall: 'trim' } as const;
// Front bumper: the wide intake with its shoulders, the lamp housings, and the lower edge; the painted slashes stay out of it.
c.cut('body', { view: 'front', facing: -2, where: (p) => p[2] < 0.55, ...plastic, shape: sym([[0, 0.726], [0.355, 0.726, 0.03], [0.468, 0.662, 0.02], [0.63, 0.672, 0.01], [0.688, 0.8, 0.012], [0.725, 0.806, 0.02], [0.785, 0.778, 0.02], [0.797, 0.445, 0.008], [0.65, 0.625, 0.004], [0.507, 0.615, 0.004], [0.658, 0.412, 0.004], [0.95, 0.43], [0.95, 0.05], [0, 0.05]]) });
c.cut('body', { view: 'rear', facing: -2, where: (p) => p[2] > 3.6, ...plastic, shape: sym([[0, 0.757], [0.615, 0.757], [0.635, 0.768], [0.657, 0.85, 0.008], [0.73, 0.815, 0.02], [0.768, 0.775, 0.02], [0.778, 0.552, 0.006], [0.652, 0.688, 0.004], [0.52, 0.662, 0.004], [0.638, 0.522, 0.004], [0.95, 0.53], [0.95, 0.1], [0, 0.1]]) });
c.cut('body', { view: 'side', facing: -2, ...plastic, shape: [[-0.2, 0.43], ...ring(F, 0.432), [F + 0.446, 0.375], [R - 0.452, 0.417], ...ring(R, 0.42).slice(1), [R + 0.43, 0.53], [4.3, 0.53], [4.3, 0.02], [-0.2, 0.02]] });
c.cut('body', { view: 'top', shape: [[0.4, -0.79], [3.72, -0.79], [3.72, 0.79], [0.4, 0.79]], to: null, facing: -2, where: (p, n) => n[1] < -0.3 && p[1] < 0.36 });
for (const [o, m] of [[F, 1], [R, 1]]) {
  c.arch('body', arch(o, m), { low: 0.3 });
  archLip(c, arch(o, m), 0.005, 0.035, 0.305);
  // Bevel along the outer edge of the cladding.
  c.strip('trim@near', 'side', ring(o, 0.45).map((p) => { const a = (p[0] as number) - o, b = (p[1] as number) - 0.332, k = 1 - 0.045 / Math.hypot(a, b); return [o + a * k, 0.332 + b * k, 's'] as Pt; }), 0.006, 0.003, { only: 'body', lift: 0.003, round: 1, step: 0.05 });
}
// Raised panel low on the doors, black along its lower edge.
const door: Pt[] = [[1.337, 0.485, 0.02], [1.4, 0.523, 0.02], [2.53, 0.6, 0.05], [2.728, 0.535, 0.012], [2.665, 0.475, 0.02], [2.5, 0.452, 0.03], [1.37, 0.414, 0.03]];
c.cut('body', { view: 'side', shape: door, to: '=', from: ['paint'], depth: -0.006, normal: true, facing: 0.1, wall: 'paint@near' });
c.cut('body', { view: 'side', shape: [[1.34, 0.462, 0.004], [2.7, 0.51, 0.006], [2.665, 0.472, 0.02], [2.5, 0.449, 0.03], [1.37, 0.411, 0.03]], to: 'trim', from: ['paint'], depth: -0.004, normal: true, facing: 0.1, wall: 'trim' });

/* ---- Glass ---- */
c.window('cab', 'front', sym([[0, 1.085], [0.4, 1.092, 's'], [0.655, 1.12, 0.03], [0.525, 1.45, 0.05], [0.3, 1.482, 's'], [0, 1.49]]), { glass: 'screen', seal: 0.03, sealTo: 'gloss' });
c.window('cab', 'rear', sym([[0, 1.187], [0.4, 1.19, 's'], [0.655, 1.222, 0.03], [0.6, 1.385, 0.03], [0, 1.4]]), { seal: 0.045, sealTo: 'gloss' });
const pane = (p: Pt[]) => c.window('cab', 'side', p, { seal: 0.009, depth: 0.004 });
pane([[1.56, 1.086, 0.015], [2.2, 1.152, 0.01], [2.284, 1.496, 0.012], [2.068, 1.483, 's'], [1.85, 1.414, 's'], [1.66, 1.32, 's'], [1.523, 1.236, 0.02]]);
pane([[2.388, 1.172, 0.01], [3.09, 1.232, 0.01], [3.085, 1.374, 0.012], [2.995, 1.441, 's'], [2.87, 1.492, 's'], [2.6, 1.506, 's'], [2.41, 1.506, 0.012]]);
const black = { from: ['gloss'], width: 0.005 };
c.gap('cab', 'side', [[2.349, 1.545], [2.305, 1.15], [2.29, 1.08]], black);
c.gap('cab', 'side', [[1.3, 1.03], [1.5, 1.215], [1.65, 1.335, 's'], [1.85, 1.44, 's'], [2.07, 1.508, 's'], [2.35, 1.532, 's'], [2.65, 1.53, 's'], [2.9, 1.505, 's'], [3.05, 1.445, 's'], [3.16, 1.365], [3.225, 1.21]], black);
// Rear pillar: the insert under its edge and the tailgate's shut line.
c.gap('cab', 'side', [[3.16, 1.362], [3.31, 1.284, 0.03], [3.61, 1.276], [3.64, 1.24]], black);
c.gap('cab', 'side', [[3.45, 1.53], [3.655, 1.29], [3.69, 1.2]], black);
c.gap('cab', 'side', [[3.35, 1.255], [3.56, 1.25]], { from: ['gloss'], width: 0.012 });

/* ---- Roof: sunroof lines, rails, fin ---- */
c.gap('cab', 'top', [[1.95, -0.4], [1.95, 0.4], [2.72, 0.4], [2.72, -0.4], [1.95, -0.4]], black);
c.gap('cab', 'top', [[2.34, -0.4], [2.34, 0.4]], black);
{
  const top = (s: number, x: number) => c.hit('top', s, x, 'cab')!.p[1];
  // Rails: a flat silver arc joined to the roof all along by a black web that runs out into long feet.
  const N = 18, a = 1.8, b = 3.36, x = (s: number) => 0.53 + 0.02 * Math.sin(((s - a) / (b - a)) * Math.PI), S = Array.from({ length: N + 1 }, (_, i) => a + ((b - a) * i) / N);
  const up = (s: number) => 0.034 * smooth(a, a + 0.32, s) * (1 - smooth(b - 0.3, b, s));
  const m = c.parts, row = (dx: number, dy: (s: number) => number, n: V3, r: string, dx2: number, dy2: (s: number) => number) => {
    const v = S.map((s) => [m.add([x(s) + dx, top(s, x(s)) + dy(s), s], n), m.add([x(s) + dx2, top(s, x(s)) + dy2(s), s], n)]);
    for (let i = 0; i < N; i++) for (const t of [[v[i][0], v[i][1], v[i + 1][1]], [v[i][0], v[i + 1][1], v[i + 1][0]]]) {
      const [A, B, D] = t.map((k) => m.P(k)), e = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], f = [D[0] - A[0], D[1] - A[1], D[2] - A[2]];
      const ok = (e[1] * f[2] - e[2] * f[1]) * n[0] + (e[2] * f[0] - e[0] * f[2]) * n[1] >= 0;
      m.tri(t[0], ok ? t[1] : t[2], ok ? t[2] : t[1], r);
    }
  };
  const low = () => -0.02;
  row(0.016, low, [1, 0.1, 0], 'gloss@near', 0.014, up);
  row(-0.016, low, [-1, 0.1, 0], 'gloss@near', -0.014, up);
  row(0.014, up, [0.2, 1, 0], 'gloss@near', -0.014, up);
  const cap = S.slice(3, N - 1);
  c.tube('silver', cap.map((s, i) => [x(s), top(s, x(s)) + up(s) + (i === 0 || i === cap.length - 1 ? -0.012 : 0.0), s] as V3), 0.017, { n: 24, seg: 8 });
  const y = top(3.22, 0);
  c.plate('gloss', 'side', [[3.12, y + 0.002], [3.2, y + 0.022, 's'], [3.25, y + 0.052, 0.006], [3.3, y + 0.058, 0.006], [3.305, y - 0.016]], 0, 0.009);
  c.plate('gloss', 'side', [[3.1, y - 0.002], [3.22, y + 0.012, 's'], [3.31, y + 0.002], [3.31, y - 0.018]], 0, 0.02);
}

/* ---- Panel gaps ---- */
c.gap(null, 'side', [[1.277, 1.1], [1.262, 0.92, 's'], [1.25, 0.6, 's'], [1.242, 0.376]], { from: ['paint', 'gloss'] });
c.gap('body', 'side', [[2.305, 1.2], [2.28, 1.0, 's'], [2.258, 0.8, 's'], [2.243, 0.39]], { from: ['paint', 'trim'] });
c.gap(null, 'side', [[3.225, 1.24], [3.262, 1.133, 's'], [3.245, 0.985, 's'], [3.19, 0.82]]);
c.gap('body', 'side', [[0.44, 0.955], [0.5, 0.93], [0.61, 0.785]]);
c.gap('body', 'side', [[3.7, 1.055], [3.63, 0.82, 's'], [3.6, 0.74]]);
c.gap('body', 'top', [[0.32, 0.735], [0.5, 0.755, 's'], [0.8, 0.75, 's'], [0.98, 0.735, 0.03], [1.02, 0.66]], { width: 0.006, facing: 0.1 });
// Fuel flap, on the left only.
c.strip('gap', 'side', [[3.295, 0.88, 0.04], [3.3, 1.02, 0.03], [3.5, 1.02, 0.04], [3.51, 0.86, 0.04]], 0.0045, 0.0012, { closed: true, single: true, lift: 0, step: 0.015, only: 'body' });

/* ---- Face ---- */
c.crease('body', 'front', [[-0.6, 0.787], [0, 0.787], [0.6, 0.787]], { fade: 0.2 });
// Black band from lamp to lamp.
c.cut('body', { view: 'front', to: 'gloss', from: ['paint'], facing: 0.02, depth: 0.003, wall: 'soot', shape: sym([[0, 0.93], [0.45, 0.942, 's'], [0.7, 0.974], [0.738, 0.972, 0.004], [0.806, 0.905, 0.004], [0.775, 0.888, 0.004], [0.722, 0.913, 0.01], [0.6, 0.886, 's'], [0.45, 0.846, 's'], [0.3, 0.832, 's'], [0, 0.825]]) });
c.gap('body', 'front', [[-0.72, 0.977], [-0.45, 0.945, 's'], [0, 0.933, 's'], [0.45, 0.945, 's'], [0.72, 0.977]], { facing: 0.02, from: ['paint', 'gloss'], width: 0.005 });
// Slot with fine bars in the middle.
const slot: Pt[] = sym([[0, 0.917], [0.4, 0.921], [0.46, 0.912, 0.01], [0.4, 0.872, 0.01], [0, 0.862]]);
c.cut('body', { view: 'front', shape: slot, to: 'dark', from: ['gloss'], depth: 0.022, wall: 'soot', facing: 0.05 });
for (const y of [0.876, 0.89, 0.904]) c.strip('dash', 'front', [[0, y], [0.41, y + 0.003]], 0.006, 0.014, { lift: -0.018, axis: true, only: 'body' });
// Light signature: a long thin bar and five short ones stepping down over the wing.
const drl = { depth: 0.005, bowl: 'drl', from: ['gloss'] };
c.lamp('body', [{ view: 'front', shape: [[0.51, 0.909], [0.55, 0.909], [0.722, 0.948], [0.716, 0.96], [0.55, 0.926]] }], drl);
for (let i = 0; i < 4; i++) { const x = 0.737 + 0.0165 * i, y = 0.9535 - 0.0138 * i; c.lamp('body', [{ view: 'front', shape: [[x - 0.021, y - 0.012], [x + 0.002, y - 0.0035], [x - 0.003, y + 0.004], [x - 0.027, y - 0.0045]] }], drl); }
/** Plain oval, chrome rim round a black field, where a badge would be. */
function oval(at: V3, look: V3, a: number, b: number) {
  const g = (p: [number, number][]) => new THREE.LatheGeometry(p.reverse().map(([r, d]) => new THREE.Vector2(r, d)), 32).rotateX(Math.PI / 2);
  c.geo(g([[0.84, 0.006], [0.88, 0.011], [0.95, 0.011], [1, 0.004], [1, -0.03]]), 'chrome@near', { at, look, scale: [a, b, 1], single: true });
  c.geo(g([[0, 0.009], [0.5, 0.0085], [0.87, 0.005]]), 'gloss@near', { at, look, scale: [a, b, 1], single: true });
}
oval([0, 0.868, 0.008], [0, 0.06, -1], 0.056, 0.037);
// Upper intake with pairs of upright slats.
c.cut('body', { view: 'front', shape: sym([[0, 0.716], [0.3, 0.716, 0.03], [0.352, 0.64, 0.01], [0, 0.64]]), to: 'mesh', from: ['trim'], depth: 0.07, wall: 'soot', facing: 0.1 });
for (const x of [0.13, 0.158, 0.22, 0.248]) c.strip('dash', 'front', [[x, 0.712], [x + 0.028, 0.643]], 0.007, 0.03, { lift: -0.055, axis: true, only: 'body' });
c.box('dash', 0.035, 0.075, 0.04, [0, 0.677, 0.05], { r: 0.006, single: true });
// Band behind the number plate, then the honeycomb between its toothed shoulders.
const mesh: Pt[] = sym([[0, 0.522], [0.43, 0.522, 0.008], [0.505, 0.39, 0.008], [0, 0.39]]);
c.cut('body', { view: 'front', shape: mesh, to: 'mesh', from: ['trim'], depth: 0.035, wall: 'soot', facing: 0.1 });
{
  // Honeycomb of flat-topped cells, cut off at the edges of the opening.
  const q = 0.066, h = 0.0217, lim = (x: number, y: number): Pt => { const v = Math.max(0.393, Math.min(0.519, y)); return [Math.max(0, Math.min(0.427 + (0.075 * (0.522 - v)) / 0.132, x)), v]; };
  for (let i = 0; i < 9; i++) for (let k = 0; k < 4; k++) {
    const x = i * q, y = 0.39 + h * (i % 2) + h * 2 * k, a = 0.0405, b = 0.0205, d = h - 0.0025;
    if (x > 0.427 + (0.075 * (0.522 - y)) / 0.132 || y > 0.525) continue;
    const pts = [[-a, 0], [-b, d], [b, d], [a, 0], [b, -d], [-b, -d]].map(([u, v]) => lim(x + u, y + v));
    c.strip('trim@near', 'front', i ? pts : [lim(0, y + d), lim(b, y + d), lim(a, y), lim(b, y - d), lim(0, y - d)], 0.0055, 0.012, { closed: !!i, lift: -0.02, axis: true, only: 'body', step: 0.08 });
  }
  for (const [x, y] of [[0.475, 0.5], [0.5, 0.468], [0.53, 0.436], [0.545, 0.5], [0.565, 0.468], [0.59, 0.436]]) c.strip('trim@near', 'front', [[x, y], [x + 0.034, y - 0.002]], 0.008, 0.008, { only: 'body', lift: 0.004, round: 0.3 });
}
for (const x of [0.378]) { const h = c.hit('front', x, 0.667, 'body')!; c.lathe('dash', [x, 0.667, h.p[2] - 0.004], [0, 0, -1], [[0, 0.004], [0.011, 0.003], [0.013, -0.004]], { seg: 14 }); }
// Silver plate along the lower edge.
c.cut('body', { view: 'front', shape: sym([[0, 0.38], [0.508, 0.38, 0.01], [0.55, 0.3, 0.01], [0, 0.3]]), to: 'silver', from: ['trim'], depth: -0.012, facing: 0.05, wall: 'trim@near' });
// Lamp housing: projector above, twin fog lamp below it, ribs under that.
c.lamp('body', [{ view: 'front', shape: [[0.668, 0.709, 0.004], [0.777, 0.709, 0.006], [0.777, 0.765, 0.02], [0.735, 0.785, 0.02], [0.703, 0.784, 0.008]] }], { depth: 0.05, bowl: 'soot', from: ['trim'] });
{
  const p = c.hit('front', 0.738, 0.745, 'body')!.p, look: V3 = [0.35, 0, -1];
  c.lathe('bowl', [0.738, 0.745, p[2] + 0.028], look, [[0.017, -0.016], [0.024, -0.006], [0.031, 0.01]], { seg: 22 });
  c.ball('head', 0.0175, 0.0175, 0.012, [0.738, 0.745, p[2] + 0.028], { look, seg: 14 });
  c.box('chrome', 0.05, 0.004, 0.02, [0.7, 0.716, p[2] + 0.014], { r: 0.001, seg: 1, rot: [0, 0.6, 0] });
}
c.cut('body', { view: 'front', shape: [[0.645, 0.647, 0.004], [0.781, 0.647, 0.006], [0.781, 0.69, 0.006], [0.655, 0.692, 0.006]], to: 'dark', from: ['trim'], depth: 0.018, wall: 'soot', facing: 0.02 });
{
  const p = c.hit('front', 0.738, 0.669, 'body')!.p, k = 0.8;
  c.box('housing', 0.09, 0.034, 0.02, [0.738, 0.669, p[2] + 0.012], { r: 0.004, seg: 1, rot: [0, Math.atan(k), 0] });
  for (const e of [-1, 1]) c.lathe('head', [0.738 + e * 0.015, 0.669, p[2] + 0.0 + e * 0.015 * k], [0.62, 0, -0.78], [[0, 0.003], [0.008, 0.002], [0.012, -0.003]], { seg: 14 });
}
for (const [y, x] of [[0.622, 0.672], [0.592, 0.694], [0.562, 0.718], [0.532, 0.742]]) c.strip('trim@near', 'front', [[x, y], [0.788, y - 0.001]], 0.006, 0.008, { only: 'body', lift: 0.004, round: 0.4 });

/* ---- Tail ---- */
// Black band across the car that widens into the lamps and wraps on to the flanks.
c.cut('body', { view: 'rear', to: 'gloss', from: ['paint'], facing: 0.03, shape: sym([[0, 1.3], [0.9, 1.3], [0.9, 1.026], [0.76, 1.026], [0.6, 1.052, 0.02], [0.5, 1.076, 0.04], [0, 1.08]]), where: (p) => p[2] > 3.7 });
c.cut('body', { view: 'side', to: 'gloss', from: ['paint'], facing: 0.03, shape: [[3.682, 1.3], [3.675, 1.15], [3.698, 1.05, 0.006], [3.8, 1.032], [4.2, 1.02], [4.2, 1.3]], where: (p) => p[0] > 0.77 });
c.cut('body', { view: 'rear', to: '=', from: ['gloss'], facing: 0.05, depth: 0.004, wall: 'soot', shape: sym([[0, 1.132], [0.45, 1.132, 0.05], [0.72, 1.108], [0.72, 1.099], [0.45, 1.122, 0.05], [0, 1.124]]) });
const red = (shape: Pt[], to = 'tail', view: 'rear' | 'side' = 'rear') => c.cut('body', { view, shape, to, from: ['gloss'], depth: 0.002, wall: 'soot', facing: 0.05, res: 0.006 });
red(sym([[0, 1.152], [0.45, 1.153, 's'], [0.606, 1.176], [0.606, 1.146], [0.45, 1.14, 's'], [0, 1.139]]));
red([[0.502, 1.118], [0.606, 1.113], [0.606, 1.085]]);
red([[0.632, 1.182], [0.715, 1.193], [0.7, 1.166], [0.632, 1.153]]);
red([[0.632, 1.105], [0.722, 1.082], [0.735, 1.044], [0.632, 1.068]], 'stop');
for (let i = 0; i < 4; i++) {
  const y = 1.183 + i * 0.0105, z = 1.05 + i * 0.0125;
  red([[3.712 + i * 0.004, y + 0.003], [3.79, y - 0.001], [3.79, y + 0.0045], [3.712 + i * 0.004, y + 0.0085]], 'tail', 'side');
  red([[3.722 + i * 0.002, z + 0.004], [3.805, z], [3.805, z + 0.0065], [3.722 + i * 0.002, z + 0.0105]], 'tail', 'side');
}
// Indicator behind dark glass between the reds.
c.lamp('body', [{ view: 'rear', shape: [[0.632, 1.146], [0.7, 1.158], [0.716, 1.09], [0.632, 1.112]] }], { depth: 0.014, lens: 'lensDark@near', bowl: 'housing@near', from: ['gloss'] });
c.strip('ind', 'rear', [[0.64, 1.129], [0.7, 1.124]], 0.012, 0.004, { lift: -0.01, axis: true, only: 'body' });
oval([0, 1.085, 3.985], [0, 0.03, 1], 0.055, 0.038);
c.box('trim@near', 0.075, 0.03, 0.03, [0, 1.036, 3.974], { r: 0.008, single: true });
// Tailgate: shut lines, lower black lip.
c.gap('body', 'rear', [[0.618, 1.3], [0.618, 1.0], [0.612, 0.74, 0.03], [0.57, 0.69, 0.04], [0, 0.684]], { from: ['paint', 'gloss', 'trim'], facing: 0.1, width: 0.007 });
c.strip('trim@near', 'rear', [[0, 0.715], [0.6, 0.72]], 0.012, 0.006, { only: 'body', lift: 0.003, round: 0.6 });
// Corner lamps: reverse lamp over fog lamp and reflector.
/** A thin lens lying on the rear corner: a fan from its first point, fine enough to follow the skin. */
const lens = (region: string, pts: [number, number][], up: number) => {
  const m = c.parts, K = 4, at = (x: number, y: number) => { const h = c.hit('rear', x, y, 'body')!; return m.add([h.p[0] + h.n[0] * up, h.p[1], h.p[2] + h.n[2] * up], h.n); };
  for (let i = 1; i + 1 < pts.length; i++) {
    const [a, b, d] = [pts[0], pts[i], pts[i + 1]], ok = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) > 0;
    const g = Array.from({ length: K + 1 }, (_, u) => Array.from({ length: K + 1 - u }, (_, v) => at(a[0] + ((b[0] - a[0]) * u + (d[0] - a[0]) * v) / K, a[1] + ((b[1] - a[1]) * u + (d[1] - a[1]) * v) / K)));
    const tri = (x: number, y: number, z: number) => m.tri(x, ok ? y : z, ok ? z : y, region);
    for (let u = 0; u < K; u++) for (let v = 0; v < K - u; v++) {
      tri(g[u][v], g[u + 1][v], g[u][v + 1]);
      if (v < K - u - 1) tri(g[u + 1][v], g[u + 1][v + 1], g[u][v + 1]);
    }
  }
};
lens('reverse', [[0.734, 0.826], [0.755, 0.802], [0.755, 0.772], [0.731, 0.742], [0.713, 0.766], [0.716, 0.792]], 0.0075);
lens('reflector', [[0.772, 0.64], [0.75, 0.638], [0.725, 0.718], [0.737, 0.734], [0.761, 0.764], [0.761, 0.79], [0.771, 0.776]], 0.011);
// Recess round the number plate, sensors, silver plate.
c.cut('body', { view: 'rear', shape: sym([[0, 0.67], [0.38, 0.668, 0.01], [0.49, 0.545, 0.01], [0, 0.535]]), to: '=', from: ['trim'], depth: 0.018, facing: 0.1, wall: 'trim@near' });
for (const x of [0.35]) { const h = c.hit('rear', x, 0.605, 'body')!; c.lathe('dash', [x, 0.605, h.p[2] - 0.014], [0, 0, 1], [[0, 0.004], [0.012, 0.003], [0.016, -0.004]], { seg: 14 }); }
c.cut('body', { view: 'rear', shape: sym([[0, 0.5], [0.44, 0.498, 0.03], [0.565, 0.376, 0.01], [0, 0.368]]), to: 'silver', from: ['trim'], depth: -0.012, facing: 0.05, wall: 'trim@near' });
// High stop lamp under the wing's edge, wiper from the glass's foot.

/* ---- Sides ---- */
// Handles: body-coloured bars bulging out of oval cups.
for (const [s, y] of [[2.068, 0.972], [3.05, 1.076]]) {
  const h = c.hit('side', s, y, 'body')!;
  c.cut('body', { view: 'side', shape: [[s - 0.112, y + 0.004, 's'], [s - 0.05, y + 0.031, 's'], [s + 0.05, y + 0.031, 's'], [s + 0.112, y, 's'], [s + 0.05, y - 0.03, 's'], [s - 0.05, y - 0.028, 's']], to: 'dark', from: ['paint'], depth: 0.012, wall: 'paint', facing: 0.1 });
  c.tube('paint@near', [-0.112, -0.075, -0.03, 0.03, 0.075, 0.112].map((d) => [h.p[0] + 0.02 - 1.9 * d * d, y + 0.006 - 0.03 * d, s + d] as V3), 0.0115, { n: 12, seg: 8 });
}
doorMirror(c, [0.9, 1.165, 1.41], { w: 0.22, h: 0.13, d: 0.15, shell: 'gloss', foot: [0.77, 1.075, 1.43], footR: 0.026, repeater: true });

/* ---- Cowl, wipers ---- */
c.cut('body', { view: 'top', shape: [[0.985, -0.66], [0.95, -0.3, 's'], [0.945, 0, 's'], [0.95, 0.3, 's'], [0.985, 0.66], [1.03, 0.73], [1.25, 0.76], [1.25, -0.76], [1.03, -0.73]], to: 'trim', from: ['paint'], depth: 0.012, facing: 0.2 });
c.cut('cab', { view: 'front', shape: sym([[0, 1.088], [0.4, 1.096, 's'], [0.66, 1.124], [0.74, 1.07], [0.76, 0.85], [0, 0.85]]), to: 'trim', from: ['gloss'], facing: 0.2 });
wiper(c, 'front', [0.5, 1.112], [-0.1, 1.125], { only: 'cab' });
wiper(c, 'front', [-0.12, 1.1], [-0.58, 1.14], { only: 'cab' });
wiper(c, 'rear', [0, 1.2], [-0.33, 1.222], { only: 'cab' });

/* ---- Inside ---- */
c.open('body', [[1.25, -0.73], [3.3, -0.73], [3.9, -0.62], [3.9, 0.62], [3.3, 0.73], [1.25, 0.73]], 0.95);
c.cut('cab', { view: 'top', shape: [[0.5, -1], [4.5, -1], [4.5, 1], [0.5, 1]], to: null, facing: -2, where: (p, n) => (n[1] < -0.8 && p[1] < 1.05) || p[1] < 0.98 });
c.cut('cab', { view: 'side', shape: [[3.48, 1.42], [4.2, 1.42], [4.2, 1.7], [3.48, 1.7]], to: null, facing: -2 });
c.lining('cab');
c.lining('sp', (p) => p[1] > 1.45);
doorCards(c, { from: 1.28, to: 3.72, y0: 0.5, y1: (s) => belt(s) + 0.012, shelf: [3.32, 3.86, 1.03] });
inside(c, { floor: 0.36, hip: 0.64, rows: [2.12, 2.9], x: 0.36, dash: { s: 1.55, y: 1.05, to: 1.12 }, half: 0.58, wide: 0.64, steer: [-0.36, 0.99, 1.63] });
c.box('mirror', 0.24, 0.06, 0.02, [0, 1.4, 1.72], { r: 0.012, single: true });
c.box('housing', 0.12, 0.05, 0.12, [0, 1.45, 1.7], { r: 0.012, single: true });
pipe(c, [-0.42, 0.3, 3.8]);
floorPan(c, { y: 0.31, front: 0.38, rear: 3.72, half: 0.8 });
export default c;
