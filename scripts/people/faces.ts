/** The faces people have, painted for bake-people.ts: whose skin, brows, hairline, stubble. One cell each, in a row. */
import { existsSync, readdirSync } from 'node:fs';
import { Patch } from './atlas.ts';
import { keep } from './cloth.ts';
import { clamp, lerp, line, noise, normals, ramp, read, sample, Tree, type V3 } from './geom.ts';
import { Human, SOURCE, type Mix } from './human.ts';
import { marks } from './bodies.ts';

interface Face { mix: Partial<Mix>; skin: string; brow: number; hair: 'full' | 'bald' | 'woman'; stubble?: number; bindi?: boolean; kohl?: number; lips?: number }
/** In the order of `face` in src/city/people.ts. */
export const FACES: Face[] = [
  { mix: { sex: 'male', age: 1, from: [0.7, 0.1, 0.2] }, skin: 'young_asian_male', brow: 1, hair: 'full', stubble: 0.05 },
  { mix: { sex: 'male', age: 1.15, from: [0.45, 0.15, 0.4] }, skin: 'young_caucasian_male', brow: 6, hair: 'full', stubble: 0.3 },
  { mix: { sex: 'male', age: 1.55, from: [0.65, 0.1, 0.25] }, skin: 'middleage_caucasian_male', brow: 6, hair: 'full', stubble: 0.14 },
  { mix: { sex: 'male', age: 2 }, skin: 'old_caucasian_male', brow: 1, hair: 'bald', stubble: 0.12 },
  { mix: { sex: 'female', age: 1, from: [0.7, 0.15, 0.15] }, skin: 'young_asian_female', brow: 9, hair: 'woman', kohl: 0.2 },
  { mix: { sex: 'female', age: 1.4 }, skin: 'middleage_asian_female', brow: 9, hair: 'woman', bindi: true, kohl: 0.14 },
  { mix: { sex: 'female', age: 1.95 }, skin: 'old_caucasian_female', brow: 11, hair: 'woman', bindi: true },
  { mix: { sex: 'male', age: 0.15 }, skin: 'young_asian_female', brow: 9, hair: 'full', lips: 0.6 },
];
export const FACE_W = 200, FACE_H = 200;
/** MakeHuman's own layout of the head, turned upright, with the face spread out over more of it. */
export const faceUv = (u: number, v: number): [number, number] => [0.5 + (0.5 * Math.tanh(1.8 * clamp((v - 0.5176) / 0.342, -1, 1))) / Math.tanh(1.8), clamp((u - 0.641) / 0.359, 0.002, 0.998)];

/** How much hair grows at a place on the head: angle from the front, height over the eyes. */
function scalp(a: number, up: number, kind: Face['hair'], x: number, y: number, z: number) {
  const d = (Math.abs(a) * 180) / Math.PI, soft = 0.0065, rag = 0.004 * noise(x * 130, y * 130, z * 130) + 0.003 * noise(x * 300, y * 300, z * 300);
  const full = line([[0, 0.058], [22, 0.063], [36, 0.056], [46, 0.03], [54, 0.012], [62, -0.012], [72, -0.018], [78, 0.022], [92, 0.03], [106, 0.012], [118, -0.03], [140, -0.05], [180, -0.056]], d);
  const wo = line([[0, 0.062], [25, 0.056], [45, 0.036], [60, 0.01], [72, -0.004], [80, 0.018], [95, 0.022], [110, -0.01], [130, -0.045], [180, -0.055]], d);
  const low = kind === 'woman' ? wo : full;
  let k = ramp(up + rag, low - soft, low + soft);
  if (kind === 'bald') k *= 1 - ramp(up + rag * 3 - line([[0, -0.1], [50, 0.0], [70, 0.045], [120, 0.062], [180, 0.05]], d), -0.012, 0.012) * 0.93;
  if (kind === 'woman' && z > 0 && Math.abs(x) < 0.02) k *= 1 - 0.8 * (1 - ramp(Math.abs(x + 0.001 * noise(z * 90, 1)), 0.0012, 0.003)) * ramp(up, 0.05, 0.062);
  return k;
}
export function paintFace(k: number, near: Uint32Array, all: Uint32Array): Patch {
  const f = FACES[k], h = new Human({ sh: f.mix.sex === 'male' ? [0.172, 1.36] : [0.158, 1.335], ...f.mix } as Mix), { body } = h, m = marks(h), P = new Patch(FACE_W, FACE_H);
  const dir = SOURCE + 'pack/skins/' + f.skin, skin = read(`${dir}/${readdirSync(dir).find((q) => q.includes('diffuse'))}`, 1024, 1024, 3);
  const bn = `eyebrow${String(f.brow).padStart(3, '0')}`, bd = `pack/eyebrows/${bn}/${bn}`;
  if (!existsSync(SOURCE + bd + '.obj')) throw new Error(bd);
  const brow = h.wear(bd), bt = new Tree(brow.p, brow.t), bp = read(SOURCE + bd + '.png', 512, 512, 4), tree = new Tree(body.p, keep(body, () => true).t.length === body.t.length ? body.t : body.t);
  const uv = Float32Array.from({ length: body.uv.length }, (_, i) => faceUv(body.uv[i - (i % 2)], body.uv[i - (i % 2) + 1])[i % 2]);
  // The colour of the cheeks is what the tint stands for.
  const ref = [0, 0, 0];
  let rn = 0;
  for (let i = 0; i < body.p.length / 3; i++) if (body.p[i * 3 + 2] > m.eye[2] - 0.05 && body.p[i * 3 + 1] > m.lips.y - 0.03 && body.p[i * 3 + 1] < m.eye[1] + 0.05 && Math.abs(body.p[i * 3]) > 0.03 && Math.abs(body.p[i * 3 + 1] - m.eye[1]) > 0.018) (sample(skin, body.uv[i * 2], body.uv[i * 2 + 1]).forEach((c, q) => (ref[q] += c)), rn++);
  for (let q = 0; q < 3; q++) ref[q] /= rn;
  // Light in the hollows, at the corners.
  const ao = new Float32Array(body.p.length / 3).fill(-1), dirs = fan(28);
  const shade = (i: number) => (ao[i] >= 0 ? ao[i] : (ao[i] = open(tree, [body.p[i * 3], body.p[i * 3 + 1], body.p[i * 3 + 2]], [body.n[i * 3], body.n[i * 3 + 1], body.n[i * 3 + 2]], dirs, 0.05)));
  const px: number[] = [], calm = new Float32Array(FACE_W * FACE_H), spots: [number, number][][] = [[], []], mouth: [number, number][] = [];
  for (let t = 0; t < all.length; t += 3) {
    const v = [all[t], all[t + 1], all[t + 2]];
    // (The neck is laid out elsewhere.)
    if (v.some((i) => body.uv[i * 2] < 0.62)) continue;
    const s = v.map(shade), at = (a: Float32Array, n: number, w: V3) => Array.from({ length: n }, (_, c) => a[v[0] * n + c] * w[0] + a[v[1] * n + c] * w[1] + a[v[2] * n + c] * w[2]);
    P.fill(uv.subarray(v[0] * 2), uv.subarray(v[1] * 2), uv.subarray(v[2] * 2), (i, w) => {
      const [x, y, z] = at(body.p, 3, w), n = at(body.n, 3, w), [su, sv] = at(body.uv, 2, w), up = y - m.eye[1], cz = m.eye[2] - 0.095, a = Math.atan2(x, z - cz), l = Math.hypot(n[0], n[1], n[2]) || 1;
      sample(skin, su, sv, px);
      const front = ramp(z, m.eye[2] - 0.085, m.eye[2] - 0.045) * ramp(up, 0.075, 0.045) * ramp(y, m.chin.y - 0.05, m.chin.y - 0.02), r3 = [0, 1, 2].map((q) => (px[q] / ref[q]) ** 1.25), g3 = (r3[0] + r3[1] + r3[2]) / 3, c = r3.map((q) => lerp(1, clamp(lerp(g3, q, 0.75), 0.25, 1.2), front));
      const light = (s[0] * w[0] + s[1] * w[1] + s[2] * w[2]) ** 0.75, mott = 1 + 0.025 * noise(x * 160, y * 160, z * 160) + 0.03 * noise(x * 40, y * 40, z * 40);
      const lip = Math.hypot(x / 0.026, (y - m.lips.y) / 0.0085), ey = Math.hypot((Math.abs(x) - m.eye[0]) / 0.0185, (y - m.eye[1]) / 0.0085);
      if (z > m.eye[2] - 0.03 && ey > 0.8 && ey < 1.25) spots[x > 0 ? 0 : 1].push([i % FACE_W, Math.floor(i / FACE_W)]);
      if (Math.abs(y - m.lips.y) < 0.002 && Math.abs(x) < 0.02 && z > m.lips.z - 0.006) mouth.push([i % FACE_W, Math.floor(i / FACE_W)]);
      if (f.lips) for (let q = 0; q < 3; q++) c[q] = lerp(1, c[q], lerp(1, f.lips, 1 - ramp(lip, 0.8, 1.3)));
      // Lashes, kohl.
      const lash = z > m.eye[2] - 0.03 ? (1 - ramp(Math.abs(ey - 0.95), 0.12, 0.4)) * (0.22 + (f.kohl ?? 0) * 0.7) * (y > m.eye[1] - 0.004 ? 1 : 0.55) : 0;
      let hair = scalp(a, up, f.hair, x, y, z);
      const b = bt.near(x, y, z, 0.008);
      if (b.i >= 0) { const q = [0, 1, 2].map((j) => bt.t[b.i * 3 + j]); hair = Math.max(hair, clamp(sample(bp, q.reduce((r, j, g) => r + brow.uv[j * 2] * b.w[g], 0), q.reduce((r, j, g) => r + brow.uv[j * 2 + 1] * b.w[g], 0))[3] * 1.15, 0, 0.92)); }
      if (f.stubble) { const ax = Math.abs(x), cheek = lerp(m.lips.y + 0.008, m.eye[1] - 0.028, ramp(ax, 0.02, 0.064)); hair = Math.max(hair, f.stubble * ramp(y, cheek + 0.008, cheek - 0.01) * ramp(z, m.eye[2] - 0.115, m.eye[2] - 0.085) * ramp(y, m.chin.y - 0.045, m.chin.y - 0.02) * ramp(lip, 0.95, 1.3) * (0.8 + 0.4 * noise(x * 400, y * 400, z * 400)), f.stubble * 1.2 * (1 - ramp(Math.hypot(x / 0.03, (y - lerp(m.lips.y, m.nose.y, 0.5)) / 0.008), 0.7, 1.2)) * (z > m.eye[2] - 0.02 ? 1 : 0)); }
      calm[i] = z > 0 ? 1 - ramp(Math.hypot((Math.abs(x) - m.eye[0]) / 0.034, (y - m.eye[1]) / 0.024), 0.75, 1.2) : 0;
      const dot = f.bindi && z > 0 ? 1 - ramp(Math.hypot(x, up - 0.0185), 0.0034, 0.0046) : 0;
      P.put(i, -tree0(n), n.map((q) => q / l), c.map((q, j) => lerp(q * light * mott * (1 - lash), [0.85, 0.08, 0.14][j], dot)), hair);
    });
  }
  // The eyes themselves, for the coarser heads (the finest has real ones over this).
  for (const s of spots) if (s.length) for (let y = 0; y < FACE_H; y++) for (let x = 0; x < FACE_W; x++) {
    const mid = [0, 1].map((c) => s.map((q) => q[c]).sort((a, b) => a - b)[s.length >> 1]), dx = x - mid[0], dy = y - mid[1], i = y * FACE_W + x, k = 1 - ramp(Math.hypot(dx / 7, dy / 2.2), 0.8, 1.15);
    if (!k) continue;
    const iris = 1 - ramp(Math.hypot(dx, dy * 0.8), 2.5, 3.5);
    for (let c = 0; c < 3; c++) P.c[i * 3 + c] = lerp(P.c[i * 3 + c], lerp([0.92, 1.04, 1.1][c], 0.12, iris) * (dy < -0.8 ? 0.7 : 1), k);
    P.hair[i] *= 1 - k;
    P.touch(i);
  }
  // A closed mouth: lips, and the line between them.
  {
    // (Where they are in the picture: the middle of what is red below the nose.)
    void mouth;
    const mid = [0, 0];
    let sum = 0;
    for (let y = Math.round(FACE_H * 0.69); y < FACE_H * 0.79; y++) for (let x = Math.round(FACE_W * 0.44); x < FACE_W * 0.56; x++) { const i = (y * FACE_W + x) * 3, w = clamp(P.c[i] / Math.max(0.02, P.c[i + 1]) - 1.35) + (P.c[i] < 0.35 ? 0.5 : 0); (mid[0] += x * w), (mid[1] += y * w), (sum += w); }
    if (!sum) throw new Error('no mouth');
    (mid[0] = FACE_W / 2 - 0.5), (mid[1] /= sum);
    console.log('  face', k, 'mouth', mid.map((q) => q.toFixed(1)).join(', '));
    for (let y = 0; y < FACE_H; y++) for (let x = 0; x < FACE_W; x++) {
      const dx = (x - mid[0]) / 10.5, dy = y - mid[1] - 0.8 * dx * dx, i = y * FACE_W + x, k = 1 - ramp(Math.hypot(dx, dy / 7), 0.85, 1.1);
      if (!k) continue;
      const parting = (1 - ramp(Math.abs(dy), 1, 2.4)) * (1 - 0.4 * dx * dx), tone = f.mix.sex === 'female' ? [0.92, 0.72, 0.71] : [0.88, 0.76, 0.74];
      for (let c = 0; c < 3; c++) P.c[i * 3 + c] = lerp(P.c[i * 3 + c], tone[c] * (dy < 0 ? 0.9 : 1.03) * (1 - 0.45 * parting), k);
      P.touch(i);
      calm[i] = Math.max(calm[i], k);
    }
  }
  // Every face as light, and of the same colour, as the skin of the arms, on the whole (the middle value of each colour: brows and lips do not count).
  const even = [0, 1, 2].map((c) => { const v: number[] = []; for (let y = Math.round(FACE_H * 0.5); y < FACE_H * 0.8; y++) for (let x = Math.round(FACE_W * 0.36); x < FACE_W * 0.64; x++) { const i = y * FACE_W + x; if (P.hair[i] < 0.3) v.push(P.c[i * 3 + c]); } return 1.02 / v.sort((a, b) => a - b)[Math.floor(v.length * 0.8)]; });
  for (let y = 0; y < FACE_H; y++) for (let x = 0; x < FACE_W; x++) { const i = (y * FACE_W + x) * 3, k = ramp(Math.hypot((x / FACE_W - 0.5) / 0.3, (y / FACE_H - 0.68) / 0.36), 1.1, 0.75); for (let c = 0; c < 3; c++) P.c[i + c] *= lerp(1, even[c], k); }
  P.against(body.p, normals(body.p, near, body.same), uv, near, 1);
  // Round the eyes and on the lips the coarse mesh is too far from the real one to be corrected in full.
  for (let i = 0; i < calm.length; i++) for (let c = 0; c < 2; c++) P.map[i * 2 + c] *= 1 - 0.8 * calm[i];
  P.bleed(8);
  return P;
}
const tree0 = (_n: number[]) => 0;
/** Directions over a hemisphere (z up), more of them near the middle. */
export function fan(n: number): V3[] {
  return Array.from({ length: n }, (_, i) => { const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996; return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]; });
}
/** How open a point is to the light, 0..1: rays up to `far` long. */
export function open(on: Tree, p: V3, n: V3, dirs: V3[], far: number) {
  const a: V3 = Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0], u: V3 = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]], l = Math.hypot(...u) || 1;
  for (let k = 0; k < 3; k++) u[k] /= l;
  const v: V3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]], o: V3 = [p[0] + n[0] * 0.0015, p[1] + n[1] * 0.0015, p[2] + n[2] * 0.0015];
  let s = 0;
  for (const d of dirs) {
    const h = on.ray(o, [u[0] * d[0] + v[0] * d[1] + n[0] * d[2], u[1] * d[0] + v[1] * d[1] + n[1] * d[2], u[2] * d[0] + v[2] * d[1] + n[2] * d[2]], far);
    s += h ? h.d / far : 1;
  }
  return s / dirs.length;
}
