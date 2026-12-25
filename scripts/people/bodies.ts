/**
 * The people themselves, for bake-people.ts: whose body, what they wear, what they can carry. Bodies, shoes, hair and
 * Western clothes start from MakeHuman's (CC0, human.ts); kurtas, kameez, sarees, dhotis, dupattas, turbans and the
 * rest are cut and hung here (cloth.ts). Metres, y up, facing +z, arms hanging, the left side at +x.
 */
import { clear, compact, ease, extend, fall, finer, hang, hem, Hull, join, keep, like, meshOf, pieces, shell, shift, slice, strip, tube, below, zip, both, skinOver } from './cloth.ts';
import type { Rings } from './low.ts';
import { clamp, lerp, line, noise, ramp, read, sample, Tree, type Img, type V3 } from './geom.ts';
import { ARM, HEAD, Human, LEG, POLE, SOURCE, type Mesh, type Mix, type Rigged } from './human.ts';

/** Which of a person's tints a piece takes; `fixed`: its own colours; `face`: skin whose picture depends on who it is. */
export const SLOT = { skin: 0, top: 1, bottom: 2, hair: 3, accent: 4, shoes: 5, fixed: 6, face: 7 } as const;
/** Optional things, drawn for those who have them (the same numbers as FEATURE's bits in src/city/people.ts, counted from 1). */
export const PART = {
  moustache: 1, glasses: 2, stick: 3, phone: 4, pistol: 5, lathi: 6, knife: 7, katta: 8, scarf: 9, band: 10, legs: 11,
  parted: 12, mop: 13, bun: 14, plait: 15, dupatta: 16, turban: 17, beard: 18, cap: 19, bag: 20, pack: 21, box: 22,
} as const;

/** What a texel shows: colour (share of the tint) from where it is on the body and in the garment's own picture. */
export type Paint = (x: number, y: number, z: number, uv: [number, number], n: V3) => ArrayLike<number>;
/** Part of a piece laid flat into a cell: round an axis (x, z) from height y0 up to y1; the right half shares the left's. */
export interface Chart { cell: string; x: number; z: number; y0: number; y1: number; mirror?: boolean; pick?: (r: Rigged, x: number, y: number) => boolean }
export interface Piece {
  name: string;
  m: Mesh;
  slot: number;
  part?: number;
  rough: number;
  /** Triangles near, middle, far. */
  tris: [number, number, number];
  charts?: Chart[];
  /** Rings instead of a thinned-out mesh for the middle and the far level, one set for each chart (or, for skin, each axis). */
  low?: [Rings[] | null, Rings[] | null];
  axis?: Chart[];
  /** Rings for the near level too. */
  near?: Rings[];
  /** Middle and far level held this much (m) further off the body, whose own coarse shape bulges. */
  out?: [number, number];
  /** Or laid out by its own texture coordinates, in this cell. */
  flat?: string;
  paint?: Paint;
  /** Its folds, as a picture of directions in its own texture coordinates. */
  bump?: Img;
  deep?: number;
  /** Something small or loose: neither hides nor shades what is under it. */
  thin?: boolean;
  /** Never cut away where something covers it. */
  whole?: boolean;
  /** Part of the body whose coarser versions everybody shares (see `shared` in bake-people.ts). */
  body?: 'head' | 'chest' | 'hands' | 'feet';
}
export interface Body { name: string; sh: [number, number]; h: Human; pieces: Piece[] }

const M_SH: [number, number] = [0.172, 1.36], F_SH: [number, number] = [0.158, 1.335];
export const MIX: Record<string, Mix> = {
  man: { sex: 'male', age: 1.05, sh: M_SH, weight: -0.05 }, sikh: { sex: 'male', age: 1.25, sh: M_SH, weight: 0.15, muscle: 0.1 }, kurta: { sex: 'male', age: 1.35, sh: M_SH, weight: 0.1 },
  salwar: { sex: 'female', age: 1, sh: F_SH, girth: 0.95 }, saree: { sex: 'female', age: 1.25, sh: F_SH, girth: 0.96, weight: 0.15 },
  suit: { sex: 'male', age: 1.4, sh: [0.2, 1.366], weight: 0.25, muscle: 0.4 }, vest: { sex: 'male', age: 1.2, sh: [0.198, 1.356], weight: 0.25, muscle: 0.7, fist: 0.25 },
};
const one = <T,>(f: () => T) => { let v: T | undefined; return () => (v ??= f()); };
const png = (f: string, c: 3 | 4 = 3, s = 1024) => one(() => read(`${SOURCE}pack/${f}`, s, s, c));
const N01 = png('clothes/male_casualsuit01/male_casualsuit01_normal.png'), N03 = png('clothes/male_casualsuit03/male_casualsuit03_normal.png'), DENIM = png('clothes/male_casualsuit01/male_casualsuit01_diffuse.png'), SUIT = png('clothes/male_elegantsuit01/male_elegantsuit01_diffuse.png');
const W01 = 'pack/clothes/male_casualsuit01/male_casualsuit01', W03 = 'pack/clothes/male_casualsuit03/male_casualsuit03', W06 = 'pack/clothes/male_casualsuit06/male_casualsuit06', WE = 'pack/clothes/male_elegantsuit01/male_elegantsuit01';
const EYE = png('eyes/materials/brown_eye.png', 3, 512);

// ---- What cloth looks like close up ------------------------------------------------------------------------
const grey = (v: number): V3 => [v, v, v];
const weave = (x: number, y: number, z: number, k = 0.05) => 1 + k * (noise(x * 260, y * 90, z * 260) + noise(x * 90, y * 260, z * 90)) + 0.035 * noise(x * 14, y * 14, z * 14);
/** A dark thread of width w at d = 0. */
const seam = (d: number, w = 0.0022, k = 0.28) => 1 - k * (1 - ramp(Math.abs(d), w * 0.4, w * 1.6));
const dot = (x: number, y: number, r: number) => 1 - ramp(Math.hypot(x, y), r * 0.7, r * 1.25);
/** Placket down the front with buttons every `step`. */
const placket = (x: number, y: number, z: number, y0: number, y1: number, step: number, at = 0) => {
  if (z < 0 || y < y0 || y > y1) return 1;
  const b = (((y - y0) % step) + step) % step - step / 2, d = dot(x - at, b, 0.0062);
  return seam(x - at - 0.016) * seam(x - at + 0.016, 0.0018, 0.18) * lerp(1, 0.62 + 0.75 * (1 - dot(x - at, b, 0.0035)), d);
};
const pocket = (x: number, y: number, z: number, cx: number, top: number, w: number, h: number) => {
  if (z < 0) return 1;
  const a = Math.abs(x - cx) - w / 2, b = Math.abs(y - top + h / 2) - h / 2;
  return a > 0.004 || b > 0.004 ? 1 : seam(Math.max(a, b), 0.002, 0.3) * (Math.abs(y - top + 0.018) < 0.0015 && a < 0 ? 0.86 : 1);
};

// ---- Laying flat --------------------------------------------------------------------------------------------
const trunk = (cell: string, y0: number, y1: number): Chart => ({ cell, x: 0, z: 0, y0, y1 });
const sleeve = (cell: string, sh: [number, number], y0: number): Chart => ({ cell, x: sh[0], z: 0, y0, y1: sh[1] + 0.1, mirror: true, pick: (r, x) => r.g === ARM && r.w1 > 0.5 && Math.abs(x) > sh[0] - 0.07 });
const legs = (cell: string, y0: number, y1: number): Chart => ({ cell, x: 0.09, z: 0, y0, y1, mirror: true });

/** Lowest and highest point of the sleeves, or of the rest. */
export const ends = (m: Mesh, arm = false): [number, number] => {
  let lo = 9, hi = -9;
  for (const v of m.t) if ((m.rig[v].g === ARM && m.rig[v].w1 > 0.5) === arm) (lo = Math.min(lo, m.p[v * 3 + 1])), (hi = Math.max(hi, m.p[v * 3 + 1]));
  return [lo, hi];
};
/** Coarse shirt (sleeves first, then the trunk): `mids` are the rings between shoulders and hem. */
const topRings = (m: Mesh, [, y]: [number, number], mids: number[], far: number[] = [], n = 8): Piece['low'] => {
  const [lo, hi] = ends(m), al = ends(m, true)[0] + 0.004, bend = y - al > 0.33 ? [y - 0.27] : [];
  return [[{ y: [y + 0.012, y - 0.06, ...bend, al], n: 5, cap: 0.014, tilt: 0.7 }, { y: [hi - 0.012, y + 0.07, y + 0.047, y - 0.03, ...mids.slice(1), lo + 0.003], n }], [{ y: [y + 0.008, ...bend, al], n: 3, cap: 0.018, tilt: 0.7 }, { y: [hi - 0.015, y + 0.042, ...far, lo + 0.003], n: 6 }]];
};
const legRings = (m: Mesh, top: number): Piece['low'] => { const lo = ends(m)[0] + 0.003; return [[{ y: [top, 0.8, 0.48, ...(lo < 0.2 ? [0.22] : []), lo], n: 5 }], [{ y: [top, 0.48, lo], n: 4 }]]; };

// ---- The body ----------------------------------------------------------------------------------------------
/** Where things are on a face. */
export function features(h: Human) {
  const [a, b] = pieces(h.wear('pack/eyes/low-poly/low-poly')), mid = (m: Mesh, k: number) => { let lo = 9, hi = -9; for (let i = k; i < m.p.length; i += 3) (lo = Math.min(lo, m.p[i])), (hi = Math.max(hi, m.p[i])); return (lo + hi) / 2; };
  const l = mid(a, 0) > 0 ? a : b, eye: V3 = [mid(l, 0), mid(l, 1), Math.max(...[...l.p].filter((_, i) => i % 3 === 2))], prof: [number, number][] = [];
  for (let y = eye[1] - 0.14; y < eye[1]; y += 0.001) {
    const r = h.tree.ray([0.0005, y, 0.4], [0, 0, -1], 0.6);
    prof.push([y, r ? 0.4 - r.d : -1]);
  }
  const nose = prof.reduce((q, r) => (r[1] > q[1] ? r : q)), under = prof.filter(([y]) => y < nose[0] - 0.02 && y > nose[0] - 0.055), lips = under.reduce((q, r) => (r[1] < q[1] ? r : q));
  const chin = prof.filter(([y]) => y < lips[0] - 0.012 && y > lips[0] - 0.05).reduce((q, r) => (r[1] > q[1] ? r : q));
  return { eye, nose: { y: nose[0], z: nose[1] }, lips: { y: lips[0], z: lips[1] }, chin: { y: chin[0], z: chin[1] }, top: h.top };
}
export type Marks = ReturnType<typeof features>;
export const marks = (h: Human) => ((h as Human & { marks?: Marks }).marks ??= features(h));

const isHead = (r: Rigged, _y: number) => r.g === HEAD;
/** Neck and collarbones: what an open collar shows. */
const isChest = (r: Rigged, y: number) => y > 1.18 && y < 1.5 && (r.g === HEAD ? r.w1 < 0.75 : r.g !== ARM || r.w1 < 0.3);
/** The same, as places in the list of the body's triangles' corners. */
export const which = (h: Human, w: 'head' | 'chest' | 'hands' | 'feet'): Uint32Array => {
  const { rig, p, t } = h.body, on = (i: number) => (w === 'head' ? isHead(rig[i], p[i * 3 + 1]) : w === 'chest' ? isChest(rig[i], p[i * 3 + 1]) : w === 'hands' ? rig[i].g === ARM && rig[i].w1 > 0.2 && p[i * 3 + 1] > h.mix.sh[1] - 0.6 : rig[i].g !== ARM && rig[i].g !== HEAD && p[i * 3 + 1] < 0.6);
  return Uint32Array.from(t.filter((_, k) => { const a = k - (k % 3); return on(t[a]) && on(t[a + 1]) && on(t[a + 2]); }));
};
/** The triangles of the whole body that are head, hands or feet. */
export const part = (h: Human, which: 'head' | 'hands' | 'feet'): Mesh => {
  const { rig, p } = h.body;
  return which === 'head' ? keep(h.body, (i) => isHead(rig[i], p[i * 3 + 1])) : which === 'hands' ? keep(h.body, (i) => rig[i].g === ARM && rig[i].w1 > 0.2) : keep(h.body, (i) => rig[i].g !== ARM && rig[i].g !== HEAD && p[i * 3 + 1] < 0.6);
};
/** `arm`: how far below the shoulder the skin of the arms shows; `feet`: from what height down that of the legs does. */
function flesh(h: Human, bare: { arm: number; feet?: number; torso?: boolean }): Piece[] {
  const [sx, sy] = h.mix.sh, M = marks(h), headAll = part(h, 'head'), headMesh = keep(headAll, (i) => headAll.uv[i * 2] > 0.62), nape = keep(headAll, (i) => headAll.uv[i * 2] < 0.62), neck = ends(headAll)[0], arm: Chart = { cell: '', x: sx, z: 0.004, y0: 0, y1: 1.4, mirror: true, pick: (r) => r.g === ARM }, leg: Chart = { cell: '', x: 0.092, z: -0.01, y0: 0, y1: 1, mirror: true }, axis = { cell: 'faces', x: 0, z: M.eye[2] - 0.092, y0: 1.3, y1: 1.8 };
  const from = Math.max(-0.03, bare.arm - 0.03), elbow = from < 0.24 ? [sy - 0.28] : [], hair = M.top;

  const e = h.wear('pack/eyes/low-poly/low-poly'), front = marks(h).eye[2] - 0.0125;
  const E = marks(h).eye, eyes = shift(keep(e, (i) => e.p[i * 3 + 2] > front), ([x, y, z]) => { const c = Math.sign(x) * E[0]; return [c + (x - c) * 0.9, E[1] + (y - E[1]) * 0.94, z - 0.0009]; }), sh = h.mix.sh, left = keep(h.body, (i) => h.body.rig[i].g === ARM && h.body.p[i * 3] > 0 && h.body.p[i * 3 + 1] < sh[1] - 0.45);
  const hands = both(shift(skinOver(left, [sh[0] - 0.09, sh[1] - 0.8, -0.07], [sh[0] + 0.07, sh[1] - 0.545, 0.12], 0.0042, 0.0026, () => ({ g: ARM, s: 1, w1: 1, w2: 1, spine: 1, foot: 0 })), ([x, y, z], n) => { const d = 0.009 * ramp(y, sh[1] - 0.585, sh[1] - 0.555); return [x - n[0] * d, y, z - n[2] * d]; }));
  return [
    { name: 'head', m: headMesh, slot: SLOT.face, rough: 0.52, tris: [600, 116, 30], body: 'head', axis: [axis], low: [[{ y: [hair - 0.008, hair - 0.035, M.eye[1] + 0.05, M.eye[1], M.nose.y, M.lips.y, M.chin.y - 0.004], n: [-180, -120, -62, -28, 0, 28, 62, 120, 180], cap: 0.008, most: 0.125 }], [{ y: [hair - 0.012, M.eye[1] + 0.035, M.chin.y], n: [-180, -110, -48, 0, 48, 110, 180], cap: 0.012, most: 0.12 }]] },
    { name: 'neck', m: nape, slot: SLOT.skin, rough: 0.55, tris: [0, 1, 1], axis: [{ ...axis, cell: '', z: axis.z - 0.02 }], low: [[{ y: [M.chin.y + 0.016, M.chin.y - 0.03, neck + 0.012], n: 6, most: 0.062 }], [{ y: [M.chin.y + 0.03, neck + 0.012], n: 5, most: 0.056 }]] },
    { name: 'arms', m: part(h, 'hands'), slot: SLOT.skin, rough: 0.55, tris: [130, 40, 10], body: 'hands', axis: [arm], low: [from > 0.5 ? [] : [{ y: [sy - from, ...(from < 0 ? [sy - 0.06] : []), ...elbow, sy - 0.565], n: 5, gap: 0.02, most: 0.09 }], [{ y: from > 0.45 ? [sy - 0.52, sy - 0.75] : [sy - from, ...elbow, sy - 0.55, sy - 0.75], n: 3, gap: 0.02, most: 0.09 }]] },
    { name: 'hands', m: hands, slot: SLOT.skin, rough: 0.55, tris: [220, 40, 0], whole: true },
    ...(bare.torso ? [] : [{ name: 'chest', m: part(h, 'hands'), slot: SLOT.skin, rough: 0.55, tris: [64, 0, 0] as [number, number, number], body: 'chest' as const, low: [[], []] as Piece['low'] }]),
    ...(bare.feet ? [{ name: 'feet', m: part(h, 'feet'), slot: SLOT.skin, rough: 0.6, tris: [170, 40, 12] as [number, number, number], body: 'feet' as const, axis: [leg], low: [[{ y: [...(bare.feet > 0.15 ? [bare.feet + 0.03] : []), 0.1, 0.004], n: [-180, -90, 0, 60, 120, 180] }], [{ y: [bare.feet + 0.03, 0.004], n: [-180, -90, 0, 90, 180] }]] as Piece['low'] }] : []),
    { name: 'eyes', m: eyes, slot: SLOT.fixed, rough: 0.18, tris: [36, 0, 0], flat: 'eyes', thin: true, whole: true, paint: (_x, _y, _z, uv) => { const c = sample(EYE(), uv[0], uv[1]); return [c[0] * 0.95, c[1] * 0.86, c[2] * 0.8]; } },
  ];
}

// ---- Heads: hair, beards, hats, glasses ----------------------------------------------------------------------
const headRig = (y: number): Rigged => ({ g: HEAD, s: 0.5, w1: ramp(y, 1.42, 1.5), w2: 0, spine: 1, foot: 0 });
function hair(h: Human, name: string, f: string, tris: Piece['tris'], cell: string, p?: number, only: (m: Mesh) => Mesh = (m) => m, lift = 0): Piece {
  const m = marks(h), c: V3 = [0, m.eye[1] + 0.02, m.eye[2] - 0.095], src = only(h.wear(`pack/hair/${f}/${f}`)), pic = read(`${SOURCE}pack/hair/${f}/${f}_diffuse.png`, 1024, 1024, 4);
  const s = shell(src, pic, c, 2.25, 84, lift);
  // (Never inside the skull.)
  const m2 = clear(s.m, h.tree, 0.0035, 4);
  let sum = 0, n = 0;
  for (let i = 0; i < pic.d.length; i += 40) if (pic.d[i + 3] > 0.6) (sum += pic.d[i] * 0.35 + pic.d[i + 1] * 0.45 + pic.d[i + 2] * 0.2), n++;
  const mean = sum / n || 0.3;
  return { name, m: m2, slot: SLOT.hair, part: p, rough: 0.42, tris, flat: cell, thin: true, whole: true, paint: (_x, _y, _z, uv) => { const q = s.look(uv[0], uv[1]); return grey(q && q.a > 0.2 ? clamp(0.4 + 0.6 * (q.l / mean), 0.4, 1.27) : 0.7); } };
}
const parted = (h: Human) => hair(h, 'parted', 'short04', [130, 22, 0], 'parted', PART.parted, undefined, 0.002);
const mop = (h: Human) => hair(h, 'mop', 'short02', [130, 22, 0], 'mop', PART.mop);
/** Drawn back from a parting to the nape. */
const drawn = (h: Human, tris: Piece['tris'] = [200, 36, 0]) => hair(h, 'hair', 'ponytail01', tris, 'drawn', undefined, (m) => { const a = m.p.slice(); return keep(m, (i) => a[i * 3 + 1] > marks(h).eye[1] - 0.09 && (a[i * 3 + 2] > marks(h).eye[2] - 0.2)); });

/** A tube along a path of [x, y, z, radius, flatness]. */
function pipe(path: number[][], nu: number, uvs = 1, rig: (y: number) => Rigged = headRig): Mesh {
  const p: number[] = [], uv: number[] = [], t: number[] = [];
  path.forEach(([x, y, z, r, f = 1], j) => {
    const a = path[Math.max(0, j - 1)], b = path[Math.min(path.length - 1, j + 1)], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1;
    // (Across the path: sideways, or upwards where it runs sideways itself.)
    const c = Math.abs(d[0]) / l > 0.9 ? 1 : 0, X = d.map((v, q) => (q === c ? 1 : 0) - (v * d[c]) / l / l), k = Math.hypot(...X) || 1, U = X.map((v) => v / k), V = [(d[1] * U[2] - d[2] * U[1]) / l, (d[2] * U[0] - d[0] * U[2]) / l, (d[0] * U[1] - d[1] * U[0]) / l];
    for (let i = 0; i < nu; i++) {
      const q = (i / nu) * Math.PI * 2, c = Math.cos(q) * r, s = Math.sin(q) * r * f;
      p.push(x + U[0] * c + V[0] * s, y + U[1] * c + V[1] * s, z + U[2] * c + V[2] * s);
      uv.push(i / nu, (j / (path.length - 1)) * uvs);
    }
  });
  for (let j = 0; j < path.length - 1; j++) for (let i = 0; i < nu; i++) {
    const a = j * nu + i, b = j * nu + ((i + 1) % nu);
    t.push(a, a + nu, b, b, a + nu, b + nu);
  }
  const m = meshOf(p, t, uv, (i) => rig(p[i * 3 + 1]));
  // Whichever way the path runs, the outside is out.
  let out = 0;
  for (let i = 0; i < m.p.length / 3; i++) { const q = path[Math.floor(i / nu)]; for (let c = 0; c < 3; c++) out += (m.p[i * 3 + c] - q[c]) * m.n[i * 3 + c]; }
  return out >= 0 ? m : meshOf(p, t.map((_, i) => t[i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1]), uv, (i) => rig(p[i * 3 + 1]));
}
const bun = (h: Human): Piece => {
  const e = marks(h).eye, z = e[2] - 0.205, y = e[1] - 0.005;
  return { name: 'bun', part: PART.bun, slot: SLOT.hair, rough: 0.42, thin: true, whole: true, tris: [40, 12, 0], m: pipe([[0, y, z + 0.035, 0.012], [0, y, z + 0.02, 0.034], [0, y - 0.002, z, 0.041], [0, y - 0.004, z - 0.02, 0.03], [0, y - 0.004, z - 0.028, 0.004]], 14) };
};
const plait = (h: Human): Piece => {
  const e = marks(h).eye, path: number[][] = [];
  for (let k = 0; k <= 44; k++) {
    const s = k / 44, y = e[1] - 0.03 - s * 0.5, b = h.tree.ray([0, y, -0.4], [0, 0, 1], 0.5), back = b ? -0.4 + b.d : -0.08;
    path.push([0.004 * Math.sin(k * 1.4), y, Math.min(back - 0.024, lerp(e[2] - 0.19, back - 0.026, ramp(s, 0, 0.2))), (0.0205 - 0.009 * s) * (0.86 + 0.2 * Math.abs(Math.sin(k * 0.72))) * (k === 44 ? 0.2 : 1), 0.72]);
  }
  return { name: 'plait', part: PART.plait, slot: SLOT.hair, rough: 0.42, thin: true, whole: true, tris: [100, 16, 0], m: pipe(path, 10, 1, (y) => ({ ...headRig(y), w1: ramp(y, 1.36, 1.5) })) };
};
/** Laid over the lip from rays: half-width w, `drop` at the ends, `curl` (they turn up again), thickness. */
function tash(h: Human, w: number, thick: number, tall: number, curl = 0, p: number | undefined = PART.moustache, tris: Piece['tris'] = [40, 10, 0]): Piece {
  const m = marks(h), y0 = lerp(m.lips.y, m.nose.y, 0.5), nu = 20, nv = 5, P: number[] = [], uv: number[] = [], t: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = (i / nu) * 2 - 1, a = Math.abs(u), v = (j / nv) * 2 - 1, x = u * w, full = (1 - a ** 4) * (0.75 + 0.25 * ramp(a, 0, 0.15)), y = y0 - 0.009 * a ** 1.5 * (w / 0.03) + curl * ramp(a, 0.55, 1) + v * tall * (0.2 + 0.8 * full) * (a > 0.98 ? 0.3 : 1);
    const r = h.tree.ray([x * 0.96, Math.min(y, y0 + 0.004), 0.4], [0, 0, -1], 0.6), z = r ? 0.4 - r.d : 0.05;
    P.push(x, y, z - 0.0015 + (thick + 0.0015) * (1 - v * v) * (0.35 + 0.65 * full) + (curl ? 0.004 * a : 0));
    uv.push(i / nu, j / nv);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1; t.push(a, b, c, b, c + 1, c); }
  return { name: 'moustache', part: p, slot: SLOT.hair, rough: 0.7, thin: true, whole: true, tris, m: meshOf(P, t, uv, () => headRig(2)) };
}
/** Grown out from the skin of the face where `f` says how far (m). */
function grown(h: Human, name: string, p: number, f: (x: number, y: number, z: number) => number, tris: Piece['tris'], slot: number, fine = 1): Piece {
  const { body } = h, near = keep(body, (i) => body.rig[i].g === HEAD), m = finer(near, fine), on = slice(m, (x, y, z) => f(x, y, z) - 0.0004);
  return { name, part: p, slot, rough: 0.75, thin: true, whole: true, tris, m: shift(on, ([x, y, z], n) => { const d = f(x, y, z) * (0.85 + 0.3 * noise(x * 90, y * 60, z * 90)); return [x + n[0] * d, y + n[1] * d - d * 0.5, z + n[2] * d]; }) };
}
const beard = (h: Human) => {
  const m = marks(h);
  return grown(h, 'beard', PART.beard, (x, y, z) => {
    const a = Math.abs(x), low = m.lips.y - 0.006, cheek = lerp(low, m.eye[1] - 0.04, ramp(a, 0.022, 0.068)), lip = Math.hypot(x / 0.027, (y - m.lips.y) / 0.0085);
    const k = ramp(y, cheek + 0.006, cheek - 0.022) * ramp(z, m.eye[2] - 0.115, m.eye[2] - 0.09) * ramp(y, m.chin.y - 0.045, m.chin.y - 0.03) * ramp(lip, 1, 1.5);
    return k * (0.007 + 0.02 * ramp(y, m.lips.y, m.chin.y - 0.01) * ramp(z, m.eye[2] - 0.06, m.eye[2] - 0.01));
  }, [160, 28, 8], SLOT.hair);
};
/** Round the head: y above the eyes from `f(angle, 0..1 from brim to crown)`. */
function dome(h: Human, f: (a: number, t: number) => { up: number; r: number }, nu: number, nv: number, rx = 1, rz = 1.18): Mesh {
  const e = marks(h).eye, cz = e[2] - 0.092;
  return tube(0, 1, nu, nv, (a, t) => { const q = f(a, t); return [Math.sin(a) * q.r * rx, e[1] + q.up, cz + Math.cos(a) * q.r * rz]; }, (_x, y) => headRig(y));
}
const turban = (h: Human): Piece => ({
  name: 'turban', part: PART.turban, slot: SLOT.accent, rough: 0.85, thin: true, whole: true, tris: [230, 48, 16], flat: 'turban',
  // Wound from both sides up to a peak over the brow.
  m: dome(h, (a, t) => {
    const q = Math.abs(a) / Math.PI, brim = lerp(0.046, -0.03, ramp(q, 0.05, 0.75)) + 0.012 * (1 - ramp(q, 0, 0.12)), top = 0.154 - 0.02 * q, s = Math.sin((t * Math.PI) / 2), wrap = (t * 5.2 + 1.1 * Math.cos(a)) % 1, ridge = Math.sin(((wrap + 1) % 1) * Math.PI) ** 0.5;
    const r = (lerp(0.081, 0.087, ramp(t, 0, 0.08)) + 0.021 * Math.sin(Math.min(1, t * 1.15 + 0.05) * Math.PI) ** 0.7 + 0.0065 * ridge * (1 - t * 0.6)) * (t > 0.6 ? Math.cos(((t - 0.6) / 0.4) * 1.5) ** 0.8 : 1);
    return { up: lerp(brim, top, s), r: Math.max(0.0005, r) };
  }, 60, 34),
});
const cap = (h: Human): Piece[] => {
  const e = marks(h).eye, crown = dome(h, (a, t) => {
    const f = line([[0, 0.05], [0.28, 0.085], [0.5, 0.122], [0.8, 0.128], [1, 0.12]], t), r = line([[0, 0.093], [0.28, 0.096], [0.5, 0.128], [0.62, 0.126], [1, 0.0005]], t);
    return { up: f + 0.012 * Math.cos(a) * ramp(t, 0.2, 0.5), r };
  }, 40, 18, 0.94, 1.14), visor = strip(new Tree([], []), 14, 4, () => ({ x: 0, y: 0, a: 0, w: 1 }), () => 0, () => headRig(2));
  for (let j = 0; j <= 4; j++) for (let i = 0; i <= 14; i++) { const a = (i / 14 - 0.5) * 2.1, r = 1 + (j / 4) * 0.42 * Math.cos(a * 0.75); visor.p.set([Math.sin(a) * 0.09 * r, e[1] + 0.052 - (j / 4) * 0.028 - 0.012 * (1 - Math.cos(a)), e[2] - 0.092 + Math.cos(a) * 0.108 * r], (j * 15 + i) * 3); }
  const v = meshOf(visor.p, visor.t, visor.uv, () => headRig(2)), up = v.n[1] < 0 ? { ...v, t: Uint32Array.from(v.t, (_, i) => v.t[i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1]) } : v, V = meshOf(up.p, up.t, up.uv, () => headRig(2));
  const base = { part: PART.cap, slot: SLOT.accent, thin: true, whole: true }, y = (m: Mesh, i: number) => m.p[i * 3 + 1] - e[1] - 0.012 * Math.cos(Math.atan2(m.p[i * 3], m.p[i * 3 + 2] - e[2] + 0.092));
  return [
    { ...base, name: 'cap', rough: 0.75, tris: [72, 20, 10], m: slice(crown, (_x, _y, _z, i) => y(crown, i) - 0.081) },
    { ...base, name: 'capband', rough: 0.35, tris: [40, 6, 0], m: join(slice(crown, (_x, _y, _z, i) => 0.083 - y(crown, i)), V), paint: () => grey(0.2) },
  ];
};
function glasses(h: Human, dark: boolean): Piece {
  const e = marks(h).eye, z = e[2] + 0.013, ps: Mesh[] = [], rig = () => headRig(2);
  for (const s of [1, -1]) {
    const c: V3 = [s * e[0] * 1.02, e[1] - 0.003, z], w = dark ? 0.0265 : 0.0225, t = dark ? 0.021 : 0.0165, at = (a: number, k: number) => { const X = Math.cos(a) * w * k, Y = Math.sin(a) * t * k * (dark && Math.sin(a) > 0 ? 0.82 : 1); return [c[0] + X, c[1] + Y - (dark ? 0.12 * X * s : 0), c[2] - 0.35 * Math.max(0, X * s) - 0.001 * k]; };
    if (dark) { const p: number[] = [...at(0, 0)], uv = [0, 0], q: number[] = []; for (let i = 0; i < 12; i++) (p.push(...at((i / 12) * Math.PI * 2, 1)), uv.push(0, 0), q.push(0, 1 + i, 1 + ((i + 1) % 12))); ps.push(meshOf(p, q, uv, rig)); }
    else { const p: number[] = [], uv: number[] = [], q: number[] = []; for (let i = 0; i < 12; i++) for (const k of [1.09, 0.9]) (p.push(...at((i / 12) * Math.PI * 2, k)), uv.push(0, 0)); for (let i = 0; i < 12; i++) { const a = i * 2, b = ((i + 1) % 12) * 2; q.push(a, b, a + 1, b, b + 1, a + 1); } ps.push(meshOf(p, q, uv, rig)); }
    const ear = pipe([[s * (e[0] + w), e[1] + 0.003, z - 0.008, 0.0016], [s * 0.074, e[1] + 0.004, z - 0.035, 0.0016], [s * 0.077, e[1] + 0.002, z - 0.1, 0.0014]], 3);
    ps.push(ear);
  }
  ps.push(pipe([[-e[0] + 0.02, e[1] + 0.004, z + 0.002, 0.0016], [e[0] - 0.02, e[1] + 0.004, z + 0.002, 0.0016]], 3));
  return { name: dark ? 'shades' : 'glasses', part: dark ? undefined : PART.glasses, slot: SLOT.fixed, rough: dark ? 0.08 : 0.3, thin: true, whole: true, tris: [90, dark ? 24 : 0, 0], m: join(...ps), paint: () => (dark ? [0.05, 0.05, 0.06] : [0.12, 0.1, 0.1]) };
}

// ---- In the right hand, on the back --------------------------------------------------------------------------
const boxes = (b: [V3, V3][], rig: (x: number, y: number, z: number) => Rigged): Mesh => {
  const p: number[] = [], t: number[] = [];
  for (const [c, h] of b) for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
    const u = (a + 1) % 3, v = (a + 2) % 3, k = p.length / 3;
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const q = [0, 0, 0]; (q[a] = c[a] + s * h[a]), (q[u] = c[u] + i * h[u]), (q[v] = c[v] + j * h[v]), p.push(...q); }
    t.push(...(s > 0 ? [k, k + 1, k + 2, k, k + 2, k + 3] : [k, k + 2, k + 1, k, k + 3, k + 2]));
  }
  return meshOf(p, t, new Float32Array((p.length / 3) * 2), (i) => rig(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]));
};
const FIST: Rigged = { g: ARM, s: 0, w1: 1, w2: 1, spine: 1, foot: 0 };
/** In the lowered right arm's frame (0 at the shoulder), moved to where this body has it. */
const inHand = (sh: [number, number], m: Mesh): Mesh => ({ ...m, p: Float32Array.from(m.p, (v, i) => (i % 3 === 0 ? v - sh[0] : i % 3 === 1 ? v + sh[1] : v)) });
const held = (sh: [number, number], name: keyof typeof PART, slot: number, rough: number, tris: Piece['tris'], b: [V3, V3][], paint: Paint): Piece => ({ name, part: PART[name], slot, rough, tris, thin: true, whole: true, m: inHand(sh, boxes(b, () => FIST)), paint: (x, y, z, uv, n) => paint(x + sh[0], y - sh[1], z, uv, n) });
/** With the arm held out, −y points at the target and +z is up. The pistol takes the accent tint (steel, or the boss's gold). */
const pistol = (sh: [number, number]) => held(sh, 'pistol', SLOT.accent, 0.25, [36, 24, 0], [[[-0.004, -0.715, 0.062], [0.017, 0.118, 0.021]], [[-0.004, -0.632, 0.01], [0.015, 0.025, 0.055]], [[-0.004, -0.685, 0.03], [0.006, 0.028, 0.012]]], (_x, _y, z) => (z < 0.045 ? [0.55, 0.52, 0.5] : [1, 1, 1]));
const katta = (sh: [number, number]) => held(sh, 'katta', SLOT.fixed, 0.45, [36, 24, 0], [[[-0.004, -0.77, 0.055], [0.016, 0.135, 0.016]], [[-0.004, -0.665, 0.052], [0.024, 0.045, 0.025]], [[-0.004, -0.622, 0.0], [0.017, 0.027, 0.06]]], (_x, y, z) => (z < 0.026 ? [0.45, 0.26, 0.13] : y < -0.72 ? [0.4, 0.41, 0.43] : [0.24, 0.25, 0.27]));
/** A butcher's chopper: broad enough to be seen from across the road. */
const knife = (sh: [number, number]) => held(sh, 'knife', SLOT.fixed, 0.22, [24, 24, 0], [[[-0.004, -0.632, 0.014], [0.012, 0.055, 0.016]], [[-0.004, -0.807, 0.03], [0.003, 0.118, 0.034]]], (_x, y) => (y > -0.688 ? [0.24, 0.15, 0.09] : [0.9, 0.92, 0.94]));
/** Brass-shod bamboo, 1.7 m, along y from the grip (pointed by People.aim()). */
const lathi: Piece = {
  name: 'lathi', part: PART.lathi, slot: SLOT.fixed, rough: 0.55, tris: [60, 24, 6], thin: true, whole: true, paint: (_x, y) => (y > 1.102 ? [0.8, 0.62, 0.28] : [0.74, 0.55, 0.3]),
  m: pipe([[0, -0.47, 0, 0.004], [0, -0.469, 0, 0.022], [0, 1.1, 0, 0.024], [0, 1.105, 0, 0.029], [0, 1.219, 0, 0.029], [0, 1.22, 0, 0.004]], 6, 1, () => ({ g: POLE, s: 0, w1: 1, w2: 1, spine: 1, foot: 0 })),
};
const phone = (sh: [number, number]) => held(sh, 'phone', SLOT.fixed, 0.25, [12, 0, 0], [[[-0.012, -0.655, 0.036], [0.035, 0.07, 0.0055]]], () => [0.1, 0.105, 0.12]);
/** Slants back in the forearm's frame: held in front with the arm bent, it stands upright. */
const stick = (sh: [number, number]): Piece => ({ name: 'stick', part: PART.stick, slot: SLOT.fixed, rough: 0.6, tris: [30, 8, 0], thin: true, whole: true, paint: () => [0.42, 0.26, 0.15], m: inHand(sh, pipe([[-0.006, -0.55, 0.075, 0.011], [-0.006, -0.575, 0.03, 0.0125], [-0.006, -0.6, 0.01, 0.012], [0, -1.27, -0.4, 0.0095]], 5, 1, () => FIST)) });

const chest = (y: number): Rigged => below('legs', 0, Math.max(1, y));
/** A shoulder bag on a strap across the body. */
const bag = (h: Human, on: Tree, sh: [number, number]): Piece => {
  const strap = strip(on, 2, 40, (s) => { const a = s * Math.PI * 2 - Math.PI / 2, up = (Math.sin(a) + 1) / 2; return { x: lerp(-sh[0] * 0.96, sh[0] * 0.42, up), y: lerp(1.04, 1.36, up), a: Math.PI / 2 - (s - 0.5) * Math.PI * 1.5, w: 0.028 }; }, () => 0.006, (_x, y) => chest(y));
  void h;
  return { name: 'bag', part: PART.bag, slot: SLOT.fixed, rough: 0.6, tris: [60, 18, 0], thin: true, whole: true, paint: () => [0.2, 0.13, 0.09], m: join(strap, boxes([[[-sh[0] - 0.05, 0.86, -0.04], [0.026, 0.1, 0.135]]], (x, y) => below('legs', x, Math.max(0.88, y)))) };
};
/** School bag, straps over both shoulders. */
const pack = (on: Tree, sh: [number, number]): Piece => {
  const back = Math.min(-0.1, -0.4 + (on.ray([0, 1.2, -0.4], [0, 0, 1], 0.5)?.d ?? 0.28)), body = tube(0, 1, 28, 12, (a, t) => { const q = 1 / (Math.abs(Math.sin(a)) ** 5 + Math.abs(Math.cos(a)) ** 5) ** 0.2, r = Math.sin(clamp(t * 1.02, 0.01, 0.995) * Math.PI) ** 0.22; return [Math.sin(a) * 0.14 * q * r, 0.94 + t * 0.4, back - 0.062 + Math.cos(a) * 0.07 * q * r * (1.1 - 0.35 * t)]; }, (_x, y) => chest(y));
  const straps = [1, -1].map((s) => strip(on, 2, 20, (k) => ({ x: s * sh[0] * 0.56, y: lerp(1.08, 1.33, Math.sin(k * Math.PI)), a: -0.1 + k * Math.PI * 1.02, w: 0.042 }), () => 0.007, (_x, y) => chest(y)));
  return { name: 'pack', part: PART.pack, slot: SLOT.accent, rough: 0.75, tris: [100, 24, 8], thin: true, whole: true, m: join(body, ...straps), paint: (_x, y, z) => grey(z < back - 0.1 && Math.abs(y - 1.16) < 0.008 ? 0.45 : y > 1.02 && y < 1.03 ? 0.6 : 1) };
};
/** A delivery rider's box on the back. */
const box = (): Piece => ({ name: 'box', part: PART.box, slot: SLOT.accent, rough: 0.6, tris: [12, 12, 12], thin: true, whole: true, m: boxes([[[0, 1.2, -0.33], [0.21, 0.21, 0.19]]], (_x, y) => chest(y)) });

// ---- Shoes --------------------------------------------------------------------------------------------------
const footRig = (y: number, x: number): Rigged => ({ g: LEG, s: x > 0 ? 1 : 0, w1: 1, w2: 1, spine: 0, foot: ramp(y, 0.13, 0.07) });
const shoes = (h: Human, f: string, tris: Piece['tris']): Piece => {
  const m = h.wear(`pack/clothes/${f}/${f}`);
  let lo = 9;
  for (let i = 1; i < m.p.length; i += 3) lo = Math.min(lo, m.p[i]);
  const up = shift(m, ([x, y, z]) => [x, (y - lo) * (0.075 / (0.075 - lo)), z]), l = keep(up, (i) => up.p[i * 3] > 0), z = [...l.p].filter((_, i) => i % 3 === 2);
  // (Flat below: the sole.)
  const one = shift(skinOver(l, [0.02, -0.012, Math.min(...z) - 0.012], [0.18, 0.105, Math.max(...z) + 0.012], 0.0062, 0.0035, (_x, y) => footRig(y, 1)), ([x, y, q]) => [x, Math.max(0, y), q]);
  return { name: 'shoes', slot: SLOT.shoes, rough: 0.45, tris, m: both(one), paint: (_x, y) => grey(y < 0.016 ? 0.35 : 1) };
};
/** Leather soles and straps on the bare foot. */
const chappals = (h: Human): Piece => {
  const f = part(h, 'feet'), feet = new Tree(f.p, f.t), ps: Mesh[] = [];
  for (const s of [1, -1]) {
    const pts: V3[] = [];
    for (let i = 0; i < f.p.length; i += 3) if (f.p[i] * s > 0 && f.p[i + 1] < 0.05) pts.push([f.p[i], 0, f.p[i + 2]]);
    const z0 = Math.min(...pts.map((q) => q[2])), z1 = Math.max(...pts.map((q) => q[2])), at = (z: number) => { const n = pts.filter((q) => Math.abs(q[2] - z) < 0.012), a = n.map((q) => q[0]); return n.length ? [Math.min(...a), Math.max(...a)] : [s * 0.09, s * 0.09]; };
    const ring: [number, number][] = [], K = 9;
    for (let k = 0; k <= K; k++) { const z = lerp(z0 + 0.004, z1 - 0.004, k / K); ring.push([at(z)[1] + 0.005, z + (k === K ? 0.008 : k ? 0 : -0.008)]); }
    for (let k = K; k >= 0; k--) { const z = lerp(z0 + 0.004, z1 - 0.004, k / K); ring.push([at(z)[0] - 0.005, z + (k === K ? 0.008 : k ? 0 : -0.008)]); }
    const n = ring.length, p: number[] = [], t: number[] = [];
    for (const y of [0, 0.014]) for (const [x, z] of ring) p.push(x, y, z);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; t.push(i, n + i, j, j, n + i, n + j); }
    for (let i = 1; i < n - 1; i++) t.push(n, n + i + 1, n + i);
    ps.push(meshOf(p, t, new Float32Array(n * 4), (i) => footRig(p[i * 3 + 1], s)));
    for (const [z, w] of [[lerp(z0, z1, 0.62), 0.05]]) {
      const P: number[] = [], T: number[] = [], nu = 10;
      for (let j = 0; j < 3; j++) for (let i = 0; i <= nu; i++) {
        const [a, b] = at(z), x = lerp(a - 0.004, b + 0.004, i / nu), Z = z + (j - 1) * w * 0.5 * (0.7 + 0.5 * Math.abs(i / nu - 0.5)), r = feet.ray([x, 0.3, Z], [0, -1, 0], 0.4);
        P.push(x, i === 0 || i === nu ? 0.008 : (r ? 0.3 - r.d : 0.01) + 0.005, Z);
      }
      for (let j = 0; j < 2; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i; T.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2); }
      ps.push(meshOf(P, T, new Float32Array((P.length / 3) * 2), (i) => footRig(P[i * 3 + 1], s)));
    }
  }
  return { name: 'chappals', slot: SLOT.shoes, rough: 0.7, tris: [130, 32, 0], m: join(...ps), thin: true, whole: true };
};

// ---- Clothes ------------------------------------------------------------------------------------------------
const notArm = (h: Human) => new Tree(h.body.p, keep(h.body, (i) => h.body.rig[i].g !== ARM && h.body.rig[i].g !== HEAD).t.length ? Uint32Array.from([...h.body.t].filter((_, i, a) => { const k = i - (i % 3); return [0, 1, 2].every((q) => h.body.rig[a[k + q]].g !== ARM && h.body.rig[a[k + q]].g !== HEAD); })) : h.body.t);
const below2 = (m: Mesh, y: number) => slice(m, (_x, Y) => y - Y);
/** Trousers with their folds, from the waist down, `wide` looser. */
const trousers = (h: Human, from: string, top: number, wide = 0): Mesh => {
  const w = h.wear(from), all = from === W01 ? keep(w, (i) => w.rig[i].g !== ARM || w.rig[i].w1 < 0.3) : w, m = clear(below2(from === W01 ? all : pieces(all).find((q) => Math.min(...[...q.p].filter((_, i) => i % 3 === 1)) < 0.3)!, top), h.tree, 0.005, 4);
  return hem(wide ? shift(m, (p, n) => [p[0] + n[0] * wide * ramp(p[1], 0.95, 0.75), p[1], p[2] + n[2] * wide * ramp(p[1], 0.95, 0.75)]) : m, 0.012, (_x, y) => y < 0.3);
};
const upper = (h: Human, from: string) => pieces(h.wear(from)).find((q) => Math.max(...[...q.p].filter((_, i) => i % 3 === 1)) > 1.3)!;
/** The T-shirt. (Its hem lies against the hands: what hangs that low is trunk, never sleeve.) */
const tee = (h: Human): Mesh => { const m = upper(h, W06); return { ...m, rig: m.rig.map((r, i) => (r.g === ARM && m.p[i * 3 + 1] < 1.06 ? chest(m.p[i * 3 + 1]) : r)) }; };
/** Sleeves cut `len` below the shoulder, a little open there. */
const short = (m: Mesh, sh: [number, number], len: number, flare: number): Mesh => {
  const cut = slice(m, (_x, y, _z, i) => (m.rig[i].g === ARM && m.rig[i].w1 > 0.5 ? y - (sh[1] - len) : 1));
  return hem(shift(cut, ([x, y, z], _n, i) => { const r = cut.rig[i]; if (r.g !== ARM || r.w1 < 0.5) return [x, y, z]; const k = 1 + flare * ramp(y, sh[1] - 0.06, sh[1] - len), c = Math.sign(x) * sh[0]; return [c + (x - c) * k, y, z * k]; }), 0.012, (_x, y) => y < sh[1] - len + 0.004 && y > sh[1] - len - 0.02);
};
/** Cloth that spans the hollows of the trunk instead of following them. */
const span = (m: Mesh, hull: Hull, gap: number, y0: number, y1: number): Mesh => ease(shift(m, ([x, y, z], _n, i) => {
  const r = m.rig[i], k = r.g === ARM ? 1 - ramp(r.w1, 0.1, 0.45) : 1, f = k * ramp(y, y1, y1 - 0.07) * ramp(y, y0 - 0.05, y0);
  if (!f) return [x, y, z];
  const a = Math.atan2(x, z), R = Math.hypot(x, z), q = lerp(1, Math.max(1, (hull.at(a, y) + gap) / R), f);
  return [x * q, y, z * q];
}), 6, (x, y) => (y < y1 && y > y0 && Math.abs(x) < 0.15 ? 0.5 : 0));
/** Shirt or blouse lengthened to `y` and let hang. */
function gown(h: Human, m: Mesh, y: number, out: number, wide: number, from: number, seed: number, gap = 0.012): Mesh {
  const hull = new Hull(h), pin = (_x: number, Y: number) => (Y > from ? 1 : 0), arm = m.rig.map((r) => r.g === ARM && r.w1 > 0.3);
  // (The sleeves stay as they are: only the trunk falls.)
  const long = extend(m, y, Math.round((0.83 - y) / 0.013), out, 'skirt'), body = keep(long, (i) => !arm[i]), sleeves = keep(long, (i) => !!arm[i]), edge = keep(long, () => true);
  void sleeves;
  void edge;
  const falls = fall(body, { on: hull, pin, wide: (_x, Y) => 1 + wide * ramp(Y, from, from - 0.35), gap, steps: 110, seed }), at = new Map<string, number>(), key = (p: Float32Array, i: number) => `${p[i * 3].toFixed(5)}/${p[i * 3 + 1].toFixed(5)}/${p[i * 3 + 2].toFixed(5)}`;
  for (let i = 0; i < body.p.length / 3; i++) at.set(key(body.p, i), i);
  const p = long.p.slice();
  for (let i = 0; i < p.length / 3; i++) { const j = at.get(key(long.p, i)); if (j !== undefined && !arm[i]) for (let c = 0; c < 3; c++) p[i * 3 + c] = falls.p[j * 3 + c]; }
  const o = shift({ ...long, p }, (q) => q);
  o.rig.forEach((r, i) => { if (r.g !== ARM && r.g !== HEAD) o.rig[i] = below('skirt', o.p[i * 3], o.p[i * 3 + 1]); });
  return hem(o, 0.012, (_x, Y) => Y < y + 0.05);
}
const cloth = (m: Mesh) => new Tree(m.p, m.t);

// ---- Everybody -----------------------------------------------------------------------------------------------
const extras = (h: Human, sh: [number, number]) => [glasses(h, false), phone(sh)];

function man(): Body {
  const sh = M_SH, h = new Human(MIX.man), top = short(clear(finer(upper(h, W03)), h.tree, 0.006), sh, 0.215, 0.16);
  hang(top, 'tail');
  const jeans = trousers(h, W01, 0.9), on = cloth(top);
  return {
    name: 'man', sh, h, pieces: [
      ...flesh(h, { arm: sh[1] - ends(top, true)[0] }),
      { name: 'shirt', m: top, slot: SLOT.top, rough: 0.85, tris: [420, 110, 34], charts: [sleeve('man-sleeve', sh, sh[1] - 0.22), trunk('man-top', 0.79, 1.53)], low: topRings(top, sh, [1.2, 1.0]), out: [0.003, 0.01], bump: N03(), deep: 1.1, paint: (x, y, z, uv) => { void uv; return grey(weave(x, y, z) * placket(x, y, z, 0.84, 1.4, 0.085) * pocket(x, y, z, 0.078, 1.27, 0.085, 0.1) * seam(y - 0.835, 0.002, 0.2)); } },
      { name: 'trousers', m: jeans, slot: SLOT.bottom, rough: 0.85, tris: [400, 104, 30], charts: [legs('man-legs', 0.05, 0.92)], low: legRings(jeans, 0.89), bump: N01(), paint: (_x, _y, _z, uv) => { const c = sample(DENIM(), uv[0], uv[1]); return grey(clamp((c[0] * 0.3 + c[1] * 0.5 + c[2] * 0.2) / 0.33, 0.45, 1.27)); } },
      shoes(h, 'shoes01', [190, 36, 12]), parted(h), mop(h), tash(h, 0.03, 0.004, 0.0062), ...extras(h, sh), pack(on, sh), box(),
    ],
  };
}
/** Shirt tucked in, belt and trousers: at the office, on duty, or with a turban and beard. */
function sikh(): Body {
  const sh = M_SH, h = new Human(MIX.sikh), all = h.wear(W01), top = clear(slice(all, (_x, y) => y - 0.952), h.tree, 0.006, 4), low = trousers(h, WE, 0.985), on = cloth(top), both = cloth(join(keep(top, (i) => top.rig[i].g !== ARM || top.rig[i].w1 < 0.3), low)), out = (a: number) => { const r = both.ray([Math.sin(a) * 0.5, 0.966, Math.cos(a) * 0.5], [-Math.sin(a), 0, -Math.cos(a)], 0.6); return r ? 0.5 - r.d : 0.12; };
  const belt = tube(0.947, 0.984, 40, 1, (a) => Math.max(...[-0.16, -0.08, 0, 0.08, 0.16].map((q) => out(a + q))) + 0.003, 'legs');
  return {
    name: 'sikh', sh, h, pieces: [
      ...flesh(h, { arm: sh[1] - ends(top, true)[0] }),
      { name: 'shirt', m: hem(top, 0.008, (_x, y) => y < 0.9), slot: SLOT.top, rough: 0.8, tris: [450, 112, 34], charts: [sleeve('sikh-sleeve', sh, 0.76), trunk('sikh-top', 0.94, 1.55)], low: topRings(top, sh, [1.2, 1.05]), out: [0, 0.01], bump: N01(), paint: (x, y, z) => grey(weave(x, y, z, 0.03) * placket(x, y, z, 0.96, 1.42, 0.085) * pocket(x, y, z, 0.075, 1.27, 0.09, 0.105)) },
      { name: 'trousers', m: low, slot: SLOT.bottom, rough: 0.8, tris: [270, 80, 28], charts: [legs('sikh-legs', 0.05, 1)], low: legRings(low, 0.978), bump: N03(), deep: 0, paint: (x, y, z) => grey(weave(x, y, z, 0.03) * (z > 0 && Math.abs(Math.abs(x) - 0.092) < 0.004 && y < 0.8 ? 1.09 : 1)) },
      { name: 'belt', m: belt, slot: SLOT.fixed, rough: 0.4, tris: [40, 16, 0], axis: [trunk('', 0.9, 1)], low: [[{ y: [0.984, 0.947], n: 8 }], null], out: [0.01, 0], paint: (x, _y, z) => (z > 0 && Math.abs(x) < 0.022 ? [0.72, 0.68, 0.56] : [0.13, 0.08, 0.06]) },
      shoes(h, 'shoes03', [190, 36, 12]), parted(h), tash(h, 0.03, 0.0045, 0.0068), beard(h), turban(h), ...cap(h), ...extras(h, sh), bag(h, on, sh),
    ],
  };
}
function kurta(): Body {
  const sh = M_SH, h = new Human(MIX.kurta), m = short(gown(h, zip(clear(finer(upper(h, W03)), h.tree, 0.007), 1.2), 0.5, 0.022, 0.16, 0.97, 3, 0.02), sh, sh[1] - 0.842, 0.06), low = trousers(h, W01, 0.78, 0.008);
  return {
    name: 'kurta', sh, h, pieces: [
      ...flesh(h, { arm: sh[1] - ends(m, true)[0], feet: 0.08 }),
      { name: 'kurta', m, slot: SLOT.top, rough: 0.88, tris: [600, 150, 46], charts: [sleeve('kurta-sleeve', sh, 0.74), trunk('kurta-top', 0.49, 1.53)], low: topRings(m, sh, [1.15, 0.85]), bump: N03(), paint: (x, y, z) => grey(weave(x, y, z) * placket(x, y, z, 1.13, 1.42, 0.075) * (y < 1.13 && y > 1.122 && z > 0 && Math.abs(x) < 0.017 ? 0.7 : 1) * pocket(x, y, z, 0.08, 1.26, 0.09, 0.11) * (y < 0.9 && Math.abs(z) < 0.02 && Math.abs(x) > 0.12 ? seam(z, 0.003, 0.5) : 1) * seam(y - 0.522, 0.002, 0.18)) },
      { name: 'pyjama', m: low, slot: SLOT.bottom, rough: 0.88, tris: [220, 60, 18], charts: [legs('kurta-legs', 0.04, 0.8)], near: [{ y: [0.62, 0.52, 0.44, 0.3, 0.17, 0.1, 0.068], n: 9 }], low: [[{ y: [0.6, 0.48, 0.25, 0.075], n: 4 }], [{ y: [0.6, 0.075], n: 3 }]], bump: N01(), paint: (x, y, z) => grey(weave(x, y, z)) },
      chappals(h), parted(h), tash(h, 0.031, 0.0045, 0.0068), beard(h), ...extras(h, sh), stick(sh),
    ],
  };
}
/** Leaves and dots, printed. */
const print = (a: number, y: number, k = 1) => { const u = a * 5.2, v = y * 16, i = Math.floor(v), f = (u + (i % 2) * 0.5) % 1, d = Math.hypot((((f + 1) % 1) - 0.5) * 1.1, (((v % 1) + 1) % 1) - 0.5); return 1 + k * (0.24 * (1 - ramp(d, 0.1, 0.16)) - 0.16 * (ramp(d, 0.2, 0.24) - ramp(d, 0.28, 0.32))); };
function salwar(): Body {
  const sh = F_SH, h = new Human(MIX.salwar), hull = new Hull(h), base = short(clear(finer(tee(h)), h.tree, 0.005), sh, 0.27, 0.05), m = gown(h, span(base, hull, 0.008, 0.98, 1.36), 0.44, 0.03, 0.26, 0.99, 5), low = trousers(h, W01, 0.72), body = like(m), on = cloth(m);
  // (Its width turns with the way it runs: up one shoulder, across, over the other.)
  const turn = (side: number, k: number) => (side > 0 ? -(Math.PI / 2) * (1 - k) : -Math.PI + (Math.PI / 2) * (1 - k));
  // Across the chest from shoulder to shoulder, both ends down the back.
  const scarf = strip(on, 14, 90, (s) => {
    const q = Math.abs(s - 0.5) * 2, side = s < 0.5 ? 1 : -1, back = ramp(q, 0.62, 0.7);
    if (q < 0.55) return { x: side * 0.115 * Math.sin((q / 0.55) * 1.5708), y: 1.355 - 0.14 * Math.cos((q / 0.55) * 1.5708) ** 1.4, a: 0.02 + 0.9 * ramp(q, 0.3, 0.55), w: 0.105, tilt: turn(side, ramp(q, 0.1, 0.5) * 0.75) };
    return { x: side * (0.115 - 0.025 * back), y: q < 0.68 ? 1.355 : lerp(1.355, 0.86, (q - 0.68) / 0.32), a: lerp(0.92, Math.PI, ramp(q, 0.55, 0.7)), w: lerp(0.105, 0.135, back), tilt: turn(side, 0.75 + 0.25 * back) };
  }, (u, s) => 0.012 + 0.0055 * Math.sin(u * 32 + s * 5) + 0.003 * noise(u * 9, s * 14), (x, y, z) => { const r = body(x, y, z); return r.g === ARM ? chest(y) : r; });
  return {
    name: 'salwar', sh, h, pieces: [
      ...flesh(h, { arm: sh[1] - ends(m, true)[0], feet: 0.08 }),
      { name: 'kameez', m, slot: SLOT.top, rough: 0.85, tris: [580, 146, 44], charts: [sleeve('salwar-sleeve', sh, sh[1] - 0.28), trunk('salwar-top', 0.43, 1.49)], low: topRings(m, sh, [1.2, 1.03, 0.82], [1.03]), paint: (x, y, z) => { const a = Math.atan2(x, z), r = Math.hypot(x, z - 0.02); return grey(weave(x, y, z) * print(a, y) * (y < 0.47 ? 0.72 : y < 0.476 ? 1.27 : 1) * (y > 1.3 && r < 0.092 && z > 0 ? 0.72 : 1)); } },
      { name: 'salwar', m: low, slot: SLOT.bottom, rough: 0.88, tris: [200, 56, 16], charts: [legs('kurta-legs', 0.04, 0.8)], near: [{ y: [0.62, 0.52, 0.44, 0.3, 0.17, 0.1, 0.068], n: 9 }], low: [[{ y: [0.6, 0.48, 0.25, 0.075], n: 4 }], [{ y: [0.6, 0.075], n: 3 }]], bump: N01() },
      { name: 'dupatta', m: scarf, part: PART.dupatta, slot: SLOT.accent, rough: 0.8, thin: true, whole: true, tris: [220, 48, 16], out: [0.01, 0.022], flat: 'dupatta', paint: (_x, _y, _z, uv) => grey((uv[1] < 0.02 || uv[1] > 0.98 ? 0.7 : 1) * (Math.abs(uv[0] - 0.5) > 0.44 ? 1.27 : 1) * (1 + 0.1 * Math.sin(uv[0] * 70))) },
      chappals(h), drawn(h), bun(h), plait(h), ...extras(h, sh), pack(on, sh),
    ],
  };
}
function saree(): Body {
  const sh = F_SH, h = new Human(MIX.saree), hull = new Hull(h), blouse = slice(short(clear(finer(tee(h)), h.tree, 0.005), sh, 0.17, 0.02), (x, y, _z, i) => (Math.abs(x) > 0.17 && y > 1.1 ? 1 : (void i, y - 1.13))), top = span(blouse, hull, 0.004, 1.15, 1.34);
  // Wound round the hips, pleats fanning out from the waist in front.
  const pleat = (a: number, y: number) => { const f = ramp(Math.abs(a - 0.12), 0.62, 0.34), low = ramp(y, 0.99, 0.75); return f * low * (0.006 + 0.012 * low) * (Math.sin((a - 0.12) * 46) + 0.6); };
  const wrap0 = tube(1.0, 0.035, 150, 74, (a, y) => { const low = ramp(y, 0.8, 0.1); return Math.max(hull.at(a, y), hull.at(a, Math.max(y, 0.6)) * lerp(1, 0.94, low), 0.128) + 0.008 + 0.022 * low + pleat(a, y) + 0.0035 * noise(a * 7 + y * 3, y * 9) * low; }, 'wrap'), wrap = hem(wrap0, 0.012, (_x, y) => y < 0.06);
  const on = cloth(join(top, wrap0, keep(h.body, (i) => h.body.rig[i].g !== ARM && h.body.p[i * 3 + 1] > 0.95 && h.body.p[i * 3 + 1] < 1.25))), move = like(join(top, wrap0));
  // The end of it: up from the right hip across the chest, over the left shoulder, down the back.
  const pallu = strip(on, 22, 110, (s) => {
    const up = clamp(s / 0.42), over = ramp(s, 0.36, 0.54), down = clamp((s - 0.54) / 0.46);
    return { x: s < 0.42 ? lerp(-0.1, 0.1, up ** 0.9) : lerp(0.1, 0.04, down), y: down ? lerp(1.36, 0.66, down) : lerp(1.0, 1.36, up), a: -0.05 + (Math.PI + 0.05) * over, w: line([[0, 0.12], [0.25, 0.2], [0.42, 0.135], [0.55, 0.13], [0.75, 0.2], [1, 0.26]], s), tilt: -0.62 * (1 - ramp(s, 0.25, 0.42)) };
  }, (u, s) => 0.019 + 0.0065 * Math.sin(u * lerp(38, 30, s)) * ramp(s, 0, 0.2) + 0.003 * noise(u * 7, s * 12) + 0.02 * ramp(s, 0.6, 1), (x, y, z) => { const r = move(x, y, z); return y > 1 || r.g === ARM ? chest(y) : below('wrap', x, y); });
  const gold = [1.27, 1.0, 0.42];
  void gold;
  return {
    name: 'saree', sh, h, pieces: [
      ...flesh(h, { arm: sh[1] - ends(top, true)[0], feet: 0.06 }),
      { name: 'waist', m: keep(h.body, (i) => h.body.rig[i].g !== ARM && h.body.p[i * 3 + 1] > 0.95 && h.body.p[i * 3 + 1] < 1.22), slot: SLOT.skin, rough: 0.55, tris: [90, 20, 8], axis: [trunk('', 0.9, 1.3)], low: [[{ y: [1.2, 1.07, 0.97], n: 6 }], [{ y: [1.2, 0.97], n: 6 }]] },
      { name: 'blouse', m: hem(top, 0.01, (x, y) => y < 1.14 && Math.abs(x) < 0.17), slot: SLOT.accent, rough: 0.7, tris: [220, 56, 18], charts: [sleeve('saree-sleeve', sh, sh[1] - 0.18), trunk('saree-top', 1.12, 1.49)], low: topRings(top, sh, [0, 1.225]), near: [{ y: [sh[1] + 0.02, sh[1] - 0.012, sh[1] - 0.07, ends(top, true)[0] + 0.004], n: 8, cap: 0.006, tilt: 0.7 }, { y: [ends(top)[1] - 0.008, sh[1] + 0.068, sh[1] + 0.05, sh[1] - 0.01, 1.255, 1.225, 1.18, ends(top)[0] + 0.003], n: 14, grow: 0.005, most: [0.143, 0.143, 0.143] }], paint: (x, y, z) => grey(weave(x, y, z, 0.03) * (y < sh[1] - 0.15 && Math.abs(x) > 0.15 ? 1.25 : 1)) },
      { name: 'saree', m: wrap, slot: SLOT.top, rough: 0.72, tris: [430, 104, 32], charts: [trunk('saree-wrap', 0.02, 1.01)], low: [[{ y: [0.996, 0.82, 0.5, 0.045], n: 14 }], [{ y: [0.996, 0.82, 0.045], n: 8 }]], paint: (x, y, z) => { const a = Math.atan2(x, z); return y < 0.1 ? grey((y > 0.094 || y < 0.045 ? 1.27 : 0.62) * (1 + 0.12 * Math.sin(a * 90))) : grey(weave(x, y, z, 0.03) * print(a, y, 0.8)); } },
      { name: 'pallu', m: pallu, slot: SLOT.top, rough: 0.72, thin: true, whole: true, tris: [300, 88, 24], out: [0.008, 0.02], flat: 'pallu', paint: (_x, _y, _z, uv) => { const e = Math.abs(uv[0] - 0.5), end = uv[1] > 0.88; return grey(e > 0.43 ? (e > 0.485 || e < 0.442 ? 1.27 : 0.62) : end ? 0.8 + 0.4 * Math.abs(Math.sin(uv[1] * 150)) : print(uv[0] * 1.3, uv[1] * 1.4, 0.8)); } },
      chappals(h), drawn(h), bun(h), plait(h), ...extras(h, sh), stick(sh),
    ],
  };
}
/** Black dinner suit, white front, bow tie, slicked hair and dark glasses. */
function suit(): Body {
  const [sx, sy] = MIX.suit.sh, sh: [number, number] = [sx, sy], h = new Human(MIX.suit), jacket = clear(upper(h, WE), h.tree, 0.005, 4), low = trousers(h, WE, 0.98, 0.004), m = marks(h), on = cloth(jacket);
  hang(jacket, 'tail');
  const flared = shift(low, ([x, y, z]) => { const k = 1 + 0.42 * ramp(y, 0.42, 0.04), c = Math.sign(x) * 0.09; return [c + (x - c) * k, y, z * k]; }), neck = on.ray([0, 1.425, 0.5], [0, 0, -1], 0.6), nz = neck ? 0.5 - neck.d : 0.08;
  const bow = [1, -1].map((s) => pipe([[s * 0.003, 1.425, nz + 0.012, 0.009, 0.8], [s * 0.012, 1.425, nz + 0.012, 0.01, 0.7], [s * 0.03, 1.426, nz + 0.006, 0.017, 0.42], [s * 0.043, 1.426, nz - 0.002, 0.022, 0.3], [s * 0.052, 1.426, nz - 0.003, 0.002, 0.3]], 8, 1, chest));
  const scarf = join(...[1, -1].map((s) => strip(on, 8, 50, (k) => ({ x: s * lerp(0.062, 0.105, ramp(k, 0.3, 0.6)), y: lerp(1.44, 0.8, Math.max(0, (k - 0.22) / 0.78)), a: lerp(Math.PI * 0.8, 0, ramp(k, 0, 0.3)), w: 0.085 }), (u, k) => 0.021 + 0.013 * ramp(k, 0.45, 0.7) + 0.005 * Math.sin(u * 17 + k * 3), (x, y) => below('tail', x, y))));
  const rz = on.ray([0.115, 1.27, 0.5], [0, 0, -1], 0.6), rb = 0.522 - (rz?.d ?? 0.38), rose = pipe([[0.115, 1.27, rb - 0.004, 0.006], [0.115, 1.27, rb + 0.008, 0.019], [0.115, 1.271, rb + 0.017, 0.014], [0.115, 1.271, rb + 0.019, 0.002]], 7, 1, chest);
  const slick = hair(h, 'hair', 'short04', [180, 30, 0], 'parted', undefined, undefined, 0.001);
  return {
    name: 'suit', sh, h, pieces: [
      ...flesh(h, { arm: sh[1] - ends(jacket, true)[0] }),
      // (Its own colours: the picture has the shirt front in it. The tie becomes shirt with studs; the lapels satin.)
      { name: 'jacket', m: hem(jacket, 0.012, (_x, y) => y < 0.83), slot: SLOT.fixed, rough: 0.6, tris: [600, 150, 48], charts: [sleeve('suit-sleeve', sh, 0.74), trunk('suit-top', 0.76, 1.55)], low: topRings(jacket, sh, [1.2, 1.0], [1.0], 10), paint: (x, y, z, uv) => {
        const c = sample(SUIT(), uv[0], uv[1]), front = uv[0] > 0.34 && uv[0] < 0.5 && uv[1] > 0.02 && uv[1] < 0.2 && z > 0.02 && Math.abs(x) < 0.07, l = (c[0] + c[1] + c[2]) / 3;
        if (front || l > 0.55) { const s = dot(x, ((y % 0.07) + 0.07) % 0.07 - 0.035, 0.005); return front && z > 0.02 ? grey(lerp(0.93, 0.05, s) * (Math.abs(x) > 0.01 && Math.abs(x) < 0.05 ? 0.95 + 0.05 * Math.sin(x * 900) : 1)) : grey(clamp(l * 1.15, 0.3, 0.93)); }
        const lapel = z > 0 && y > 1.05 && Math.abs(x) < lerp(0.03, 0.1, ramp(y, 1.05, 1.3)) + 0.012 && y < 1.44;
        return lapel ? [0.13, 0.13, 0.145] : grey((0.062 + 0.35 * (l - 0.17)) * weave(x, y, z, 0.05));
      } },
      { name: 'trousers', m: flared, part: PART.legs, slot: SLOT.bottom, rough: 0.68, tris: [300, 88, 30], charts: [legs('sikh-legs', 0.05, 1)], low: legRings(flared, 0.96) },
      { ...shoes(h, 'shoes03', [170, 36, 12]), part: PART.legs },
      slick, glasses(h, true), tash(h, 0.031, 0.0035, 0.0042, 0, undefined, [40, 12, 0]),
      { name: 'bow', m: join(...bow), slot: SLOT.fixed, rough: 0.35, thin: true, whole: true, tris: [64, 20, 0], paint: () => [0.05, 0.05, 0.055] },
      { name: 'scarf', m: scarf, part: PART.scarf, slot: SLOT.fixed, rough: 0.5, thin: true, whole: true, tris: [150, 40, 14], out: [0.024, 0.034], paint: () => [0.95, 0.94, 0.9] },
      { name: 'rose', m: rose, part: PART.scarf, slot: SLOT.fixed, rough: 0.7, thin: true, whole: true, tris: [24, 8, 0], paint: () => [0.75, 0.05, 0.1] },
      pistol(sh),
    ],
  };
  void m;
}
/** Banyan, dhoti, a red gamcha over the shoulder, a moustache with its ends turned up. */
function vest(): Body {
  const [sx, sy] = MIX.vest.sh, sh: [number, number] = [sx, sy], h = new Human(MIX.vest), shirt = clear(finer(tee(h)), h.tree, 0.0045);
  const sing = slice(keep(shirt, (i) => shirt.rig[i].g !== ARM || shirt.rig[i].w1 < 0.55), (x, y, z) => { const a = Math.abs(x); return Math.min(lerp(0.2, 0.118, ramp(y, 1.14, 1.34)) - a, Math.max(a - 0.07, lerp(1.275, 1.375, ramp(z, 0.03, -0.03)) + 2.2 * a * a - y)); });
  const banyan = shift(slice(sing, (_x, y) => y - 0.9), ([x, y, z], n) => { const d = 0.012 * ramp(y, 1.02, 0.96); return [x + n[0] * d, y, z + n[2] * d]; }), low0 = finer(trousers(h, W01, 0.95, 0.012)), low = slice(shift(low0, ([x, y, z]) => {
    // Loose round the thighs, drawn in at the shin, folds running down from the waist to between the legs.
    const s = Math.sign(x) || 1, c = s * 0.09, a = Math.atan2(z, Math.abs(x) - 0.09), k = 1 + 0.17 * ramp(y, 0.9, 0.62) * ramp(y, 0.26, 0.5), f = (0.0042 * Math.sin(y * 40 + a * 4.5 + 2.4 * noise(a * 1.5, y * 5)) + 0.004 * noise(a * 3, y * 11)) * ramp(y, 0.97, 0.8), r = Math.hypot(x - c, z) || 1;
    return [c + (x - c) * (k + f / r), y, z * (k + f / r)];
  }), (_x, y) => y - 0.3), fan = tube(0.98, 0.36, 60, 40, (a, y) => { const w = lerp(0.03, 0.085, ramp(y, 0.98, 0.4)), d = 0.115 + 0.045 * ramp(y, 0.98, 0.7) - 0.01; return [Math.sin(a) * w, y, d + Math.cos(a) * 0.014 + (Math.cos(a) > 0 ? 0.009 * Math.sin((Math.sin(a) * w * 26) / 0.085 * Math.PI * 0.55) : 0)]; }, (_x, y) => ({ ...below('skirt', 0, y), s: 0.5 }));
  const skin = keep(h.body, (i) => h.body.rig[i].g !== HEAD && h.body.p[i * 3 + 1] > 1), on = cloth(join(banyan, skin)), e = marks(h);
  const gamcha = strip(on, 12, 80, (s) => ({ x: lerp(0.098, 0.112, Math.sin(s * Math.PI)), y: s < 0.42 ? lerp(0.92, 1.36, s / 0.42) : s > 0.58 ? lerp(1.36, 0.96, (s - 0.58) / 0.42) : 1.36, a: Math.PI * ramp(s, 0.36, 0.64), w: 0.13 }), (u, s) => 0.024 + 0.006 * Math.sin(u * 22 + s * 4), (_x, y) => chest(y));
  const band = dome(h, (a, t) => ({ up: lerp(0.028, 0.06, t) - 0.012 * (1 - Math.cos(a)) * 0.5, r: 0.0925 + 0.002 * Math.sin(t * 9) }), 40, 3, 0.9, 1.13), knot = pipe([[0.02, e.eye[1] + 0.03, e.eye[2] - 0.2, 0.012], [0.03, e.eye[1] - 0.02, e.eye[2] - 0.215, 0.018, 0.3], [0.036, e.eye[1] - 0.08, e.eye[2] - 0.21, 0.02, 0.2]], 6);
  const hands = part(h, 'hands');
  void hands;
  return {
    name: 'vest', sh, h, pieces: [
      ...flesh(h, { arm: -1, feet: 0.32, torso: true }),
      { name: 'chest', m: keep(h.body, (i) => !(h.body.rig[i].g === HEAD && h.body.rig[i].w1 > 0.75) && !(h.body.rig[i].g === ARM && h.body.rig[i].w1 > 0.42) && h.body.p[i * 3 + 1] > 0.98 && h.body.p[i * 3 + 1] < 1.5), slot: SLOT.skin, rough: 0.5, tris: [180, 48, 16], axis: [{ ...trunk('', 1, 1.5), pick: undefined }], low: [null, [{ y: [1.47, 1.37, 1.2], n: 6 }]] },
      { name: 'banyan', m: hang(banyan, 'tail'), slot: SLOT.top, rough: 0.88, tris: [270, 68, 22], charts: [trunk('vest-top', 0.88, 1.47)], low: [null, [{ y: [1.27, 1.1, 0.903], n: 6 }]], out: [0.014, 0.004], bump: undefined, paint: (x, y, z) => grey(weave(x, y, z, 0.03) * (1 + 0.05 * Math.sin(Math.atan2(x, z) * 130)) * lerp(0.9, 1, ramp(Math.abs(noise(x * 9, y * 9, z * 9)), 0, 0.3))) },
      { name: 'dhoti', m: hem(hang(low, 'legs'), 0.012, (_x, y) => y < 0.32), slot: SLOT.bottom, rough: 0.9, tris: [350, 84, 26], charts: [legs('vest-legs', 0.28, 1)], low: [[{ y: [0.94, 0.8, 0.6, 0.45, 0.305], n: 5 }], [{ y: [0.94, 0.48, 0.305], n: 4 }]], paint: (x, y, z) => grey(weave(x, y, z) * (y < 0.33 ? 0.8 : 1)) },
      { name: 'pleats', m: fan, slot: SLOT.bottom, rough: 0.9, thin: true, whole: true, tris: [110, 26, 8], out: [0, 0.015], paint: () => grey(1) },
      { name: 'gamcha', m: gamcha, slot: SLOT.accent, rough: 0.85, thin: true, whole: true, tris: [160, 40, 14], out: [0.017, 0.024], flat: 'gamcha', paint: (_x, _y, _z, uv) => grey((uv[1] % 0.05 < 0.007 ? 1.27 : 1) * (uv[0] % 0.2 < 0.03 ? 1.27 : 1) * (uv[1] < 0.03 || uv[1] > 0.97 ? 0.6 : 1)) },
      chappals(h), mop(h), tash(h, 0.052, 0.008, 0.0078, 0.024, undefined, [84, 14, 0]),
      { name: 'band', m: join(band, knot), part: PART.band, slot: SLOT.fixed, rough: 0.8, thin: true, whole: true, tris: [80, 16, 0], paint: () => [0.8, 0.07, 0.11] },
      lathi, knife(sh), katta(sh),
    ],
  };
}
export const BODIES: (() => Body)[] = [man, kurta, salwar, saree, sikh, suit, vest];
export { compact, noise, type Img };
