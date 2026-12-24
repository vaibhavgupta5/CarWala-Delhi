/**
 * Lamborghini Huracan EVO coupe (2019): 4520 x 1933 x 1165 mm, wheelbase 2620.
 * No dimensioned drawing was to be had: measured off square-on side and front photos, corrected for perspective
 * (side camera ~15 m, front ~12 m away), and rear three-quarter photos.
 */
import { curve, stack, type Pt, type V3 } from '../engine.ts';
import { Car } from '../parts.ts';
import { wiper } from '../common.ts';
import { archOf, behind, belly, both2, cockpit, flap, glaze, handle, honey, loft, mirror, press, run, slab, sm } from '../sport.ts';

const L = 4.52, W = 1.933, H = 1.165, fo = 1.1, wb = 2.62;
const c = new Car({
  id: 'raftaar', L, W, H, fo, wb,
  plates: { front: { p: [0, 0.232, -0.02], n: [0, 0.1, -1], w: 0.46, h: 0.1 }, rear: { p: [0, 0.552, 4.43], n: [0, 0, 1], w: 0.46, h: 0.1 } },
  head: [0.66, 0.55, 0.42], exhaust: [[0.338, 0.552, 4.475], [-0.338, 0.552, 4.475]],
  driver: { hip: [-0.36, 0.275, 2.45], wheel: [-0.36, 0.665, 1.92], pedals: [0, 0.25, 1.42], lean: 0.58 },
  wheel: {
    // 20-inch: five spokes, each forking to the rim, machined face over gloss black.
    rim: 0.78, width: 0.27, n: 5,
    windows: [[[13, 0.17, 0.02], [2.2, 0.755, 0.02], [19, 0.935, 0.02], [36, 0.945], [53, 0.935, 0.02], [69.8, 0.755, 0.02], [59, 0.17, 0.02]], [[0, 0.845, 0.01], [13.5, 0.948, 0.01], [0, 0.952], [-13.5, 0.948, 0.01]]],
    dish: [[0, -0.05], [0.2, -0.048], [0.5, -0.03], [0.8, -0.008], [0.95, -0.002]], thick: 0.012,
    colour: 0xc9ccd0, accent: 0x0e0f11, metal: 0.9, rough: 0.28, cap: 0.105, capColour: 'accent', nuts: [5, 0.27],
    back: { drop: 0.012, windows: [[[19, 0.2, 0.02], [5, 0.72, 0.02], [21, 0.915, 0.02], [36, 0.925], [51, 0.915, 0.02], [67, 0.72, 0.02], [53, 0.2, 0.02]], [[0, 0.875, 0.01], [10, 0.935, 0.01], [-10, 0.935, 0.01]]] },
  }, aero: 'deck',
});

/* ---- Body ---- */
// Height at x = 0.6, crown of the bonnet over that, fall outboard of it.
const sp = curve([[-0.05, 0.352], [0, 0.372], [0.15, 0.462], [0.3, 0.54], [0.5, 0.63], [0.65, 0.685], [0.84, 0.74], [1.1, 0.782], [1.5, 0.775], [1.9, 0.8], [2.6, 0.868], [3.0, 0.915], [3.3, 0.945], [3.7, 0.95], [4.0, 0.93], [4.2, 0.905], [4.42, 0.872]]);
const crown = curve([[0, 0], [0.3, 0.016], [0.62, 0.034], [1.1, 0.036], [1.6, 0.02], [3.0, 0], [4.4, 0.004]]);
const fall = curve([[0, 0.05], [0.3, 0.12], [0.6, 0.19], [1.1, 0.16], [1.5, 0.12], [2.6, 0.14], [3.0, 0.22], [3.7, 0.4], [4.2, 0.52], [4.4, 0.58]]);
const ridge = curve([[0.2, 0.42], [0.45, 0.385], [1.05, 0.33], [1.4, 0.3]]);
const plan = curve([[0, 0], [0.3, 0.022], [0.5, 0.07], [0.62, 0.13], [0.7, 0.19], [0.78, 0.275], [0.85, 0.38], [0.9, 0.49], [0.94, 0.68], [0.96, 0.9]]);
const nose = curve([[0.12, 0.045], [0.2, 0.03], [0.3, 0.012], [0.36, 0], [0.42, 0.012], [0.55, 0.07]]);
const tplan = curve([[0, 0], [0.3, 0.02], [0.5, 0.06], [0.7, 0.125], [0.85, 0.21], [0.92, 0.3], [0.955, 0.42]]);
const tail = curve([[0.15, 4.3], [0.3, 4.4], [0.42, 4.43], [0.55, 4.41], [0.66, 4.385, 0], [0.75, 4.37], [0.86, 4.405], [0.95, 4.41]]);
const wedge = curve([[0.3, 0.25], [1.1, 0.25], [1.5, 0.255], [2.1, 0.31], [2.6, 0.385], [2.84, 0.425], [3.3, 0.47], [4.4, 0.5]]);
const line = curve([[1.3, 0.655], [2.0, 0.66], [2.7, 0.7], [3.2, 0.745], [3.7, 0.765], [4.4, 0.7]]);
c.solid({
  name: 'body', s: [-0.05, 4.5], y: [0.09, 1.05], x: 1.02, spineY: 0.5, spine: [0.75, 3.8], res: 0.05, bend: 10,
  top: (x, s) => { const r = ridge(s); return sp(s) + crown(s) * (1 - Math.max(0, (Math.min(x, 0.6) - r) / (0.6 - r))) - fall(s) * Math.max(0, x - 0.6) - 0.1 * Math.max(0, x - 0.6) ** 2; },
  bottom: (_x, s) => 0.155 + 0.05 * sm(3.9, 4.4, s),
  // Flat facets between two hard edges: the rising wedge over the sill and the shoulder line.
  side: stack([
    { at: 0.15, v: [[0.3, 0.87], [0.7, 0.905], [1.5, 0.908], [2.2, 0.93], [2.7, 0.94], [3.2, 0.947], [3.7, 0.95], [4.2, 0.91], [4.5, 0.85]] },
    { at: wedge, v: [[0.3, 0.9], [0.7, 0.932], [1.1, 0.94], [1.5, 0.91], [2.2, 0.887], [2.7, 0.887], [2.9, 0.905], [3.2, 0.947], [3.5, 0.9665], [3.9, 0.96], [4.2, 0.93], [4.5, 0.87]], corner: true },
    { at: line, v: [[0.3, 0.885], [0.7, 0.94], [1.1, 0.953], [1.5, 0.942], [2.2, 0.926], [2.7, 0.925], [3.1, 0.937], [3.5, 0.956], [3.8, 0.956], [4.2, 0.926], [4.5, 0.86]], corner: true },
    { at: 0.88, v: [[0.3, 0.78], [0.7, 0.835], [1.1, 0.85], [1.5, 0.83], [2.2, 0.81], [2.7, 0.808], [3.1, 0.84], [3.6, 0.885], [4.2, 0.86], [4.5, 0.79]], corner: true },
    { at: 1.0, v: [[0.3, 0.7], [1.1, 0.76], [2.7, 0.73], [3.1, 0.77], [3.6, 0.81], [4.4, 0.77]] },
  ]),
  front: (x, y) => nose(y) + plan(x), rear: (x, y) => tail(y) - tplan(x),
  rTop: [[0, 0.004], [0.4, 0.01], [0.9, 0.018], [1.5, 0.012], [3, 0.012], [3.6, 0.014], [4.3, 0.006]], rFront: 0.012, rRear: 0.006, rBottom: 0.02,
});

/* ---- Cabin, running back into the buttresses ---- */
const roof = curve([[1.1, 0.85], [1.6, 1.03], [1.81, 1.11], [2.0, 1.143], [2.15, 1.157], [2.35, 1.165], [2.6, 1.158], [2.8, 1.142], [3.0, 1.116], [3.45, 1.05], [3.9, 0.977], [4.1, 0.938], [4.25, 0.899], [4.4, 0.86]]);
c.solid({
  name: 'cab', s: [1.0, 4.42], y: [0.72, 1.2], x: 0.95, spineY: 0.85, spine: [1.75, 3.9], res: 0.045, bend: 10,
  top: (x, s) => roof(s) - 0.085 * x * x,
  bottom: () => 0.74,
  side: stack([
    { at: 0.75, v: [[1.1, 0.8], [1.5, 0.815], [2.2, 0.82], [2.8, 0.83], [3.2, 0.82], [3.6, 0.8], [4.2, 0.74]] },
    { at: 0.86, v: [[1.1, 0.735], [1.5, 0.76], [2.2, 0.768], [2.8, 0.772], [3.2, 0.765], [3.6, 0.74], [4.2, 0.66]] },
    { at: 1.0, v: [[1.1, 0.64], [1.5, 0.67], [2.2, 0.682], [2.8, 0.68], [3.2, 0.668], [3.6, 0.63], [4.2, 0.58]] },
    { at: 1.1, v: [[1.1, 0.56], [1.8, 0.6], [2.2, 0.61], [2.8, 0.605], [3.2, 0.592], [3.6, 0.57]] },
  ]),
  front: (x, y) => 1.115 + (y - 0.82) * 2.42 + 0.34 * x * x, rear: (_x, y) => 4.26 - 1.2 * Math.max(0, 0.9 - y),
  rTop: [[1.5, 0.016], [2.2, 0.018], [3.0, 0.01], [3.5, 0.007], [4.2, 0.005]], rFront: 0.02, rRear: 0.01, rBottom: 0.001,
});

/* ---- Black skirts ---- */
const px = [0, 0.15, 0.3, 0.42, 0.52, 0.6, 0.68, 0.75, 0.81, 0.86, 0.9], lip = px.map((x): [number, number] => [x, plan(x) + 0.03]);
run(c, 'trim', [...lip, [0.925, 0.7]], (t) => { const k = sm(0.4, 1, t); return [[0.035 - 0.03 * k, 0.16], [0.037 - 0.03 * k, 0.15], [0.01 - 0.012 * k, 0.132], [-0.25, 0.125], [-0.25, 0.185], [-0.02, 0.18]]; });
run(c, 'gloss', [[0.915, 1.45], [0.925, 1.6], [0.93, 2.4], [0.94, 3.0], [0.95, 3.37]], () => [[0.006, 0.166], [0.012, 0.156], [0.0, 0.13], [-0.05, 0.122], [-0.25, 0.122], [-0.25, 0.18], [-0.03, 0.178]]);
const dr = curve([[0.14, 4.1], [0.2, 4.24], [0.3, 4.41], [0.4, 4.5], [0.445, 4.52], [0.5, 4.51]]);
c.solid({
  name: 'dif', s: [3.95, 4.6], y: [0.08, 0.6], x: 1.0, spineY: 0.32, spine: [4.15, 4.3], res: 0.05, bend: 14,
  top: (x) => 0.462 - 0.035 * sm(0.55, 0.9, x), bottom: (_x, s) => 0.15 + 0.06 * sm(4.05, 4.4, s),
  side: stack([{ at: 0.15, v: [[4.0, 0.915], [4.25, 0.9], [4.5, 0.86]] }, { at: 0.45, v: [[4.0, 0.945], [4.25, 0.915], [4.5, 0.87]] }]),
  front: () => 4.05, rear: (x, y) => dr(y) - tplan(x) * 0.95,
  rTop: 0.008, rFront: 0.004, rRear: 0.006, rBottom: 0.01,
}, 'trim');

/* ---- Arches ---- */
c.arch('body', archOf(fo, 0.372, 0.705, 0.337), { low: 0.2 });
c.arch(['body', 'dif'], archOf(fo + wb, 0.38, 0.752, 0.345), { low: 0.2 });

/* ---- Pressed lines ---- */
press(c, 'body', 'side', Array.from({ length: 66 }, (_, i) => 0.95 + i * 0.05).map((s): [number, number] => [s, line(s)]));
press(c, 'body', 'side', Array.from({ length: 40 }, (_, i) => 1.45 + i * 0.05).map((s): [number, number] => [s, wedge(s)]));
press(c, 'body', 'top', [[0.4, 0.392], [0.75, 0.359], [1.05, 0.33]]);
press(c, 'body', 'rear', [[-0.4, 0.66], [0.95, 0.66]], { fade: 0.02 });

/* ---- Glass ---- */
glaze(c, 'cab', 'front', both2([[0, 0.8], [0.775, 0.8], [0.76, 0.845, 0.02], [0.61, 1.085, 0.04], [0.5, 1.112, 0.05], [0, 1.128]]), { glass: 'screen', seal: 0.032, facing: 0.2 });
const dlo: Pt[] = [[1.275, 0.8, 0.01], [1.62, 0.938, 's'], [1.856, 1.022, 's'], [2.12, 1.076, 's'], [2.4, 1.087, 's'], [2.7, 1.075, 's'], [2.95, 1.045, 0.01], [3.09, 0.965, 0.01], [2.995, 0.89, 0.01], [2.7, 0.858], [1.9, 0.778], [1.5, 0.735]];
c.cut('cab', { view: 'side', shape: dlo, to: 'gloss', facing: 0.05 });
glaze(c, 'cab', 'side', [[1.335, 0.803, 0.006], [1.585, 0.905, 0.006], [1.575, 0.755, 0.006], [1.5, 0.75]], { seal: 0.006, facing: 0.05 });
glaze(c, 'cab', 'side', [[1.622, 0.76, 0.006], [1.622, 0.922, 0.006], [1.856, 1.004, 's'], [2.12, 1.057, 's'], [2.35, 1.069, 's'], [2.555, 1.065, 0.01], [2.635, 0.862, 0.006], [1.9, 0.79]], { seal: 0.006, facing: 0.05 });
glaze(c, 'cab', 'side', [[2.61, 1.06, 0.01], [2.86, 1.04, 0.015], [2.965, 0.955, 0.02], [2.94, 0.905, 0.02], [2.69, 0.875, 0.006]], { seal: 0.006, facing: 0.05 });
c.strip('mesh@near', 'side', [[2.588, 1.075], [2.672, 0.862]], 0.005, 0.002, { lift: -0.001, only: 'cab' });
// The duct behind the quarter glass, feeding the engine from inside the buttress.
c.cut(['cab', 'body'], { view: 'side', shape: [[2.985, 1.04, 0.004], [3.34, 0.924, 0.008], [3.13, 0.918, 0.01], [3.01, 0.893, 0.006], [3.045, 0.965, 0.01]], to: 'soot', depth: 0.13, wall: 'gloss', facing: 0.02 });

/* ---- Engine cover ---- */
const cover = both2([[3.0, 0], [3.0, 0.5, 0.02], [3.2, 0.515, 0.02], [4.12, 0.4, 0.02], [4.15, 0.36, 0.01], [4.15, 0]], 'top');
c.cut('cab', { view: 'top', shape: cover, to: 'gloss', depth: 0.012, wall: 'mesh@near', facing: 0.3 });
// Louvres down either side, the glass pane between them, the hot-air outlet at the back.
const lou: Pt[] = [[3.16, 0.34, 0.01], [3.18, 0.478, 0.01], [3.96, 0.392, 0.01], [3.92, 0.262, 0.01]];
c.cut('cab', { view: 'top', shape: lou, to: 'soot', from: ['gloss'], depth: 0.055, wall: 'gloss', facing: 0.3 });
for (let i = 0; i < 6; i++) {
  const s = 3.215 + i * 0.125, k = (s - 3.16) / 0.8, a = 0.338 - 0.078 * k, b = 0.482 - 0.086 * k, y = (q: number, x: number) => roof(q) - 0.085 * x * x;
  // Each slat: a blade leaning back, its rear edge up.
  const r = (x: number, d: number): V3[] => [[x, y(s, x) - 0.05, s - 0.035 + d], [x, y(s, x) - 0.043, s - 0.04 + d], [x, y(s + 0.05, x) - 0.006, s + 0.055 + d], [x, y(s + 0.05, x) - 0.014, s + 0.06 + d]];
  loft(c, 'gloss@near', [r(a, 0.014), r(b, -0.014)], { sharp: 30 });
}
slab(c, 'glass@near', 'top', both2([[3.08, 0], [3.08, 0.27, 0.02], [3.75, 0.205, 0.02], [3.95, 0]], 'top'), { lift: 0.004, t: 0.014, only: 'cab', wall: 'gloss@near' });
c.cut('cab', { view: 'top', shape: both2([[4.0, 0], [3.97, 0.16, 0.01], [4.06, 0.31, 0.01], [4.13, 0.33, 0.01], [4.13, 0]], 'top'), to: 'soot', from: ['gloss'], depth: 0.05, wall: 'dark', facing: 0.3 });
slab(c, 'silver@near', 'top', both2([[4.05, 0], [4.05, 0.055, 0.008], [4.078, 0.06, 0.008], [4.078, 0]], 'top'), { lift: -0.045, t: 0.004, only: 'cab' });
c.strip('mesh@near', 'top', [[2.965, 0], [2.965, 0.585]], 0.005, 0.002, { lift: -0.001, only: 'cab' });

/* ---- Panel gaps ---- */
c.gap(['body', 'cab'], 'side', [[1.512, 0.79], [1.522, 0.72, 0.03], [1.532, 0.6, 's'], [1.54, 0.4, 's'], [1.545, 0.225, 0.015], [2.1, 0.232], [2.62, 0.262, 0.05], [2.77, 0.43, 0.2], [2.86, 0.66, 0.1], [2.885, 0.77, 0.03], [2.72, 0.868]]);
c.gap('body', 'top', [[0.09, 0], [0.09, 0.1, 0.02], [0.135, 0.17, 0.02], [0.155, 0.3], [0.265, 0.478], [0.62, 0.6, 's'], [1.0, 0.7, 's'], [1.33, 0.765]], { facing: 0.05 });
c.strip('gap@near', 'top', [[0.62, 0.79], [0.72, 0.835], [0.82, 0.862]], 0.005, 0.0015, { lift: -0.0005, only: 'body' });
c.gap('body', 'top', [[4.13, 0.47], [4.37, 0.505]], { facing: 0.45 });
c.gap('body', 'side', [[4.09, 0.66], [4.075, 0.6], [4.08, 0.5]]);
flap(c, 'body', 3.17, 0.64, 0.085, 0.08, -1);

/* ---- Face ---- */
// One wide mouth under the beak, painted struts, blades and the triangular outer ducts.
const mouth = both2([[0, 0.352], [0.33, 0.356], [0.56, 0.38], [0.735, 0.405, 0.006], [0.672, 0.255, 0.008], [0.375, 0.243, 0.004], [0.415, 0.215, 0.004], [0.7, 0.202, 0.006], [0.79, 0.184], [0.79, 0.165], [0, 0.165]]);
c.cut('body', { view: 'front', shape: mouth, to: 'mesh', depth: 0.18, wall: 'mesh', facing: 0.05 });
// Top of the blade and inner side of the strut, in the body's colour.
slab(c, 'paint@lip', 'front', [[0.385, 0.236], [0.672, 0.249], [0.672, 0.256], [0.374, 0.244]], { lift: -0.0005, t: 0.1, only: 'body' });
slab(c, 'paint@lip', 'front', [[0.673, 0.256], [0.735, 0.403], [0.729, 0.403], [0.665, 0.256]], { lift: -0.0005, t: 0.08, only: 'body' });
const duct: Pt[] = [[0.79, 0.375, 0.01], [0.855, 0.285, 0.015], [0.882, 0.215, 0.015], [0.86, 0.2, 0.01], [0.725, 0.222, 0.01]];
c.cut('body', { view: 'front', shape: duct, to: 'mesh', depth: 0.13, wall: 'trim', facing: 0.05 });
for (let i = 0; i < 3; i++) slab(c, 'trim@near', 'front', [[0.752 + i * 0.008, 0.248 + i * 0.036], [0.8 - i * 0.006, 0.238 + i * 0.036], [0.8 - i * 0.006, 0.246 + i * 0.036], [0.752 + i * 0.008, 0.256 + i * 0.036]], { lift: -0.03, t: 0.05, only: 'body' });
slab(c, 'trim@near', 'front', [[0.81, 0.33], [0.85, 0.27], [0.872, 0.21], [0.805, 0.216]], { lift: -0.03, t: 0.03, only: 'body' });
// Side pieces of the mouth: radiator meshes with their dark cheeks; centre: the black trapezoid with its lit rim.
slab(c, 'trim@near', 'front', [[0.3, 0.352], [0.53, 0.37], [0.5, 0.262], [0.37, 0.252], [0.27, 0.3]], { lift: -0.11, t: 0.06, only: 'body' });
honey(c, 'dash@g', 'front', [[0.54, 0.372], [0.72, 0.4], [0.66, 0.262], [0.51, 0.258]], { size: 0.018, w: 0.004, h: 0.012, lift: -0.14, only: 'body', up: true });
slab(c, 'gloss@near', 'front', both2([[0, 0.318], [0.28, 0.318], [0.36, 0.27], [0.27, 0.303], [0, 0.303]]), { lift: -0.04, t: 0.09, only: 'body' });
{
  // Trapezoid frame: a square bar standing just proud of the mouth.
  const p: [number, number][] = [[0, 0.306], [0.262, 0.306], [0.44, 0.17]];
  loft(c, 'gloss@near', p.map(([x, y], i): V3[] => { const s = plan(x) + 0.004, a = i === 2 ? 0.02 : 0.011; return [[x, y + a, s], [x, y - a, s + 0.004], [x, y - a, s + 0.1], [x, y + a, s + 0.1]]; }), { sharp: 30 });
  c.strip('chrome@near', 'front', [[0, 0.31], [0.262, 0.31], [0.436, 0.178]], 0.0035, 0.004, { lift: 0.008, only: 'body', axis: true });
  honey(c, 'dash@g', 'front', both2([[0, 0.292], [0.255, 0.292], [0.4, 0.18], [0, 0.18]]), { size: 0.02, w: 0.004, h: 0.012, lift: -0.09, only: 'body', up: true });
}
slab(c, 'dark@near', 'front', both2([[0, 0.462], [0.034, 0.462, 0.008], [0.03, 0.425, 0.012], [0, 0.402]]), { lift: 0.004, t: 0.01, only: 'body', normal: true });
for (const x of [0.36, 0.755]) c.lathe('gap@near', behind(c, 'front', x, x < 0.5 ? 0.395 : 0.44, -0.001, 'body'), c.hit('front', x, x < 0.5 ? 0.395 : 0.44, 'body')!.n, [[0, 0.001], [0.009, 0.001], [0.0105, -0.003]], { seg: 12 });

/* ---- Head lamps: two Y-shaped signatures ---- */
// Photo coordinates of the lamp crop to front view metres.
const lp = (a: number, b: number): [number, number] => [0.903 - (a - 750) * 0.000634, 0.642 - 0.00042 * (b - 85) - 0.000093 * (a - 955)];
const HL: Pt[] = [[...lp(955, 85), 0.004], [...lp(1010, 310), 0.012], [...lp(1290, 395), 0.012], [...lp(1400, 320), 0.004]] as Pt[];
c.lamp('body', [{ view: 'front', shape: HL }], { depth: 0.05, bowl: 'mesh@near', lens: 'lensDark' });
c.strip('gloss@near', 'front', HL, 0.006, 0.003, { closed: true, only: 'body', lift: -0.002, step: 0.03 });
const drl = (p: [number, number][], w = 0.011) => c.strip('drl', 'front', p.map(([a, b]): Pt => lp(a, b)), w, 0.012, { lift: -0.026, only: 'body', step: 0.015 });
drl([[990, 122], [1030, 215], [1088, 322]]);
drl([[1162, 248], [1106, 300], [1140, 345]]);
drl([[1176, 205], [1186, 272], [1250, 372]]);
drl([[1356, 294], [1285, 368]]);
for (const [a, b] of [[1085, 205], [1265, 280]] as const) {
  const [x, y] = lp(a, b), n = c.hit('front', x, y, 'body')!.n, look: V3 = [n[0] * 0.6, 0.12, -0.8];
  c.box('gloss@near', 0.066, 0.048, 0.02, behind(c, 'front', x, y, 0.05, 'body'), { r: 0.008, look });
  c.ball('head', 0.02, 0.017, 0.01, behind(c, 'front', x, y, 0.036, 'body'), { look, seg: 14 });
  c.box('chrome@near', 0.056, 0.004, 0.02, behind(c, 'front', x, y, 0.034, 'body'), { r: 0.001, look });
}
// Side markers.
c.lamp('body', [{ view: 'side', shape: [[0.63, 0.455, 0.003], [0.78, 0.452, 0.004], [0.79, 0.478, 0.004], [0.66, 0.468, 0.003]] }], { depth: 0.008, lens: 'lens', bowl: 'reflector' });
c.lamp('body', [{ view: 'side', shape: [[4.105, 0.52, 0.003], [4.115, 0.545, 0.003], [4.2, 0.575, 0.003], [4.19, 0.552, 0.003]] }], { depth: 0.006, lens: 'lens', bowl: 'reflector' });

/* ---- Tail ---- */
const band = both2([[0, 0.842], [0.44, 0.842], [0.58, 0.828], [0.885, 0.722, 0.004], [0.893, 0.7, 0.006], [0.79, 0.672], [0, 0.672]]);
c.cut('body', { view: 'rear', shape: band, to: 'gloss', depth: 0.05, wall: 'gloss', facing: 0.05 });
honey(c, 'dash@g', 'rear', both2([[0, 0.762], [0.56, 0.758], [0.66, 0.735], [0.72, 0.682], [0, 0.682]]), { size: 0.0205, sx: 1.1, w: 0.0045, h: 0.02, lift: -0.02, only: 'body', up: true });
slab(c, 'gloss@near', 'rear', both2([[0, 0.836], [0.44, 0.836], [0.44, 0.768], [0, 0.768]]), { lift: -0.014, t: 0.035, only: 'body' });
slab(c, 'stop', 'rear', both2([[0, 0.812], [0.17, 0.812], [0.165, 0.804], [0, 0.804]]), { lift: -0.011, t: 0.006, only: 'body' });
slab(c, 'dark@near', 'rear', both2([[0, 0.742], [0.11, 0.742, 0.004], [0.11, 0.714, 0.004], [0, 0.714]]), { lift: -0.012, t: 0.01, only: 'body' });
// Lamp: smoked wedge, red outline forking like a Y.
slab(c, 'lensDark', 'rear', [[0.445, 0.834], [0.58, 0.82], [0.878, 0.718, 0.004], [0.876, 0.702, 0.004], [0.79, 0.682], [0.735, 0.684], [0.67, 0.745], [0.565, 0.768], [0.445, 0.77]], { lift: -0.004, t: 0.03, only: 'body', wall: 'gloss@near' });
const red = (r: string, p: Pt[], w: number, lift = -0.003) => c.strip(r, 'rear', p, w, 0.006, { lift, only: 'body', step: 0.03 });
red('tail', [[0.455, 0.8], [0.62, 0.778], [0.735, 0.742], [0.868, 0.71]], 0.011);
red('tail', [[0.735, 0.742], [0.775, 0.692], [0.85, 0.699]], 0.009);
red('stop', [[0.455, 0.783], [0.6, 0.768], [0.68, 0.748]], 0.009);
red('ind', [[0.47, 0.818], [0.58, 0.808], [0.72, 0.762]], 0.006);
// Black openings under the painted winglets, with two vanes each.
c.cut('body', { view: 'rear', shape: [[0.405, 0.612], [0.77, 0.6, 0.008], [0.888, 0.425], [0.888, 0.3], [0.565, 0.3], [0.565, 0.44]], to: 'mesh', depth: 0.085, wall: 'gloss', facing: 0.05 });
for (const [y, a, b] of [[0.548, 0.51, 0.775], [0.49, 0.565, 0.815]] as const) slab(c, 'trim@near', 'rear', [[a, y], [b, y - 0.012], [b + 0.008, y - 0.03], [a + 0.012, y - 0.014]], { lift: -0.02, t: 0.06, only: 'body' });
// Centre: honeycomb round the plate and the two high tailpipes, in a black frame.
c.cut('body', { view: 'rear', shape: both2([[0, 0.65], [0.36, 0.65], [0.56, 0.44], [0.56, 0.3], [0, 0.3]]), to: 'mesh', depth: 0.07, wall: 'gloss', facing: 0.05 });
// The web between the two openings is black, not painted.
c.cut('body', { view: 'rear', shape: [[0.385, 0.616], [0.412, 0.616], [0.58, 0.425], [0.54, 0.425]], to: 'gloss', facing: 0.05 });
honey(c, 'dash@g', 'rear', [[0.262, 0.645], [0.35, 0.645], [0.53, 0.455], [0.262, 0.455]], { size: 0.0185, w: 0.004, h: 0.012, lift: -0.035, only: 'body', up: true });
slab(c, 'gloss@near', 'rear', both2([[0, 0.622], [0.262, 0.622, 0.01], [0.262, 0.48, 0.01], [0, 0.48]]), { lift: 0.0, t: 0.05, only: 'body' });
loft(c, 'gloss', ([[0, 0.655, 4.44], [0.355, 0.652, 4.42], [0.6, 0.448, 4.43]] as V3[]).map(([x, y, s]): V3[] => [[x, y + 0.014, s - 0.09], [x, y + 0.012, s], [x, y - 0.004, s + 0.014], [x, y - 0.014, s], [x, y - 0.014, s - 0.09]]), { sharp: 30 });
c.lathe('dark@near', [0.338, 0.552, 4.36], [0, 0, 1], [[0.07, 0.09], [0.079, 0.095], [0.081, 0.085], [0.081, 0]], { seg: 28 });
belly(c, [{ y: 0.128, from: 0.75, to: 3.4, half: 0.7 }, { y: 0.13, from: 1.45, to: 3.36, half: 0.9 }, { y: 0.128, from: 0.2, to: 0.76, half: 0.6 }, { y: 0.16, from: 3.35, to: 4.12, half: 0.55 }], { pipe: 0.066, tip: 'dark', len: 0.12 });

/* ---- Diffuser ---- */
// The painted skin behind it is never seen; nor is the deck under the engine cover.
c.cut('body', { view: 'rear', shape: [[-1, 0.05], [1, 0.05], [1, 0.4], [0.9, 0.425], [0.62, 0.45], [-1, 0.46]], to: null, facing: -2, where: (p) => p[2] > 4.0 });
c.open('body', both2([[2.95, 0], [2.95, 0.53], [3.3, 0.53], [4.15, 0.42], [4.17, 0]], 'top'), 0.8);
c.crease('dif', 'rear', [[0, 0.445], [0.95, 0.445]], { from: ['trim'], fade: 0.03 });
for (const x of [0.17, 0.47]) loft(c, 'trim@near', [-0.006, 0.006].map((d): V3[] => [[x + d, 0.36, 4.42 - tplan(x)], [x + d, 0.3, 4.475 - tplan(x)], [x + d, 0.185, 4.45 - tplan(x)], [x + d, 0.145, 4.3], [x + d, 0.15, 4.15], [x + d, 0.22, 4.1]]), { sharp: 20 });
for (const [y, a, b] of [[0.375, 0.5, 0.82], [0.335, 0.52, 0.8], [0.35, 0.21, 0.43]] as const) c.strip('mesh@near', 'rear', [[a, y], [b, y - 0.004]], 0.012, 0.002, { lift: -0.0005, only: 'dif' });
slab(c, 'reflector@near', 'rear', [[0.74, 0.418], [0.83, 0.41], [0.83, 0.399], [0.745, 0.405]], { lift: 0.002, t: 0.004, only: 'dif' });
c.box('reverse', 0.1, 0.018, 0.012, [0, 0.33, 4.44], { r: 0.004, single: true });
for (const x of [0.26, 0.66]) c.lathe('gloss@near', behind(c, 'rear', x, 0.425, 0, 'dif'), [0, 0, 1], [[0, 0.003], [0.01, 0.002], [0.012, -0.004]], { seg: 12 });

/* ---- Ducktail ---- */
loft(c, 'paint@spoiler', [0, 0.12, 0.25, 0.37, 0.44, 0.5].map((x): V3[] => {
  const k = 1 - sm(0.36, 0.5, x), s1 = 4.415 - tplan(x), u = 0.036 * k, y = 0.884 - 0.004 * (x / 0.5);
  return [[x, y - 0.012, s1 - 0.21], [x, y + 0.006 + u * 0.45, s1 - 0.12], [x, y + 0.003 + u, s1 - 0.004], [x, y - 0.004 + u * 0.95, s1 + 0.004], [x, y - 0.022 + u * 0.2, s1 - 0.018], [x, y - 0.03, s1 - 0.1]];
}), { sharp: 24 });

/* ---- Sides ---- */
// Intake ahead of the rear wheel, with its raised body-coloured roof.
const scoop: Pt[] = [[2.7, 0.236, 0.01], [2.842, 0.382, 0.012], [2.9, 0.358, 0.02], [3.075, 0.232, 0.01], [3.03, 0.222, 0.01]];
c.cut('body', { view: 'side', shape: scoop, to: 'soot', depth: 0.1, wall: 'gloss', facing: 0.05 });
slab(c, 'trim@near', 'side', [[2.745, 0.24], [2.84, 0.345, 0.01], [3.0, 0.238]], { lift: -0.035, t: 0.03, only: 'body' });
slab(c, 'silver@near', 'side', [[3.13, 0.248], [3.13, 0.258], [3.285, 0.263], [3.285, 0.253]], { lift: 0.002, t: 0.003, only: 'body' });
handle(c, 'body', 2.7, 0.688, { l: 0.21, h: 0.03, cup: 0.024, tilt: 0.09 });
mirror(c, [[0.865, 0.79], [1.03, 0.795], [1.06, 0.83], [1.045, 0.872], [0.9, 0.88], [0.852, 0.845]], 1.86, 0.2, { shell: 'paint', foot: [[0.815, 0.735, 1.79], [0.86, 0.76, 1.78], [0.91, 0.8, 1.77]], footR: 0.022, ind: [[0.98, 0.83], [1.02, 0.834], [1.05, 0.838]], sweep: 0.03, r: 0.012 });

/* ---- Cowl and wipers ---- */
c.cut('body', { view: 'top', shape: both2([[1.115, 0], [1.13, 0.3, 's'], [1.2, 0.55, 's'], [1.33, 0.765, 0.01], [1.6, 0.77], [1.6, 0]], 'top'), to: 'trim', depth: 0.008, facing: 0.4 });
wiper(c, 'front', [0.4, 0.842], [-0.2, 0.862], { only: 'cab' });
wiper(c, 'front', [-0.12, 0.84], [-0.62, 0.87], { only: 'cab' });
c.box('housing', 0.16, 0.035, 0.08, [0, 1.09, 1.9], { r: 0.01, single: true });
c.box('mirror', 0.2, 0.05, 0.01, [0, 1.055, 1.965], { r: 0.005, single: true });
c.box('housing', 0.21, 0.058, 0.02, [0, 1.055, 1.955], { r: 0.01, single: true });
c.strip('gap@near', 'top', [[1.86, 0.552], [2.4, 0.56], [2.96, 0.56]], 0.005, 0.002, { lift: -0.0005, only: 'cab' });

/* ---- Inside: two seats and a bulkhead ---- */
c.open('body', both2([[1.33, 0], [1.33, 0.7], [1.6, 0.765], [2.9, 0.76], [2.9, 0]], 'top'), 0.6);
c.cut('cab', { view: 'top', shape: [[0.5, -1], [4.6, -1], [4.6, 1], [0.5, 1]], to: null, facing: -2, where: (_p, n) => n[1] < -0.8 });
c.lining('cab', (p) => p[2] < 3.0);
c.lining('body', (p) => p[2] > 1.5 && p[2] < 2.92 && p[1] > 0.24, 'dash');
loft(c, 'dash', [2.93, 2.96].map((s): V3[] => [[-0.78, 0.2, s], [0.78, 0.2, s], [0.8, 0.74, s], [0.74, 0.86, s], [0.58, 1.08, s], [-0.58, 1.08, s], [-0.74, 0.86, s], [-0.8, 0.74, s]]), { sharp: 20, single: true });
cockpit(c, { x: 0.36, s: 2.43, hip: 0.25, w: 0.5, h: 0.62, lean: 0.5, th: 0.02, floor: 0.17, half: 0.76, to: 1.46, back: 2.95, dash: { s: 1.8, y: 0.8, to: 1.38, half: 0.75 }, steer: [-0.36, 0.665, 1.92], steerR: 0.17, flat: true, console: { y: 0.45, from: 1.75, to: 2.9, w: 0.26 } });
c.box('gloss', 0.27, 0.11, 0.012, [-0.36, 0.765, 1.795], { r: 0.008, single: true, rot: [0.25, 0, 0] });
c.box('gloss', 0.16, 0.2, 0.012, [0, 0.52, 1.83], { r: 0.008, single: true, rot: [0.6, 0, 0] });
c.box('dash', 0.07, 0.05, 0.6, [0.79, 0.5, 2.2], { r: 0.015 });
void H;
export default c;
