/**
 * The human body under everybody: MakeHuman's base mesh (CC0, see fetch-people.ts), mixed from its shape targets
 * for sex, age, build and origin, then stood in the pose the game's shader bends from (src/city/people.ts): legs
 * straight down from hips at (±0.09, 0.86), knees 0.42 below, arms hanging from the shoulders, elbows 0.3 below.
 * Clothes, hair and shoes made for the same body follow it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { clamp, lerp, normals, ramp, ring, smooth, Tree, type V3 } from './geom.ts';

export const SOURCE = process.env.PEOPLE_SOURCE ?? new URL('../../node_modules/.cache/people-source/', import.meta.url).pathname;
if (!existsSync(SOURCE)) throw new Error(`No ${SOURCE}: run node scripts/people/fetch-people.ts first`);

interface Obj { v: Float32Array; vt: Float32Array; faces: { v: number[]; t: number[]; g: string }[] }
const cache = new Map<string, unknown>();
const once = <T>(k: string, f: () => T): T => {
  if (!cache.has(k)) cache.set(k, f());
  return cache.get(k) as T;
};
const text = (f: string) => readFileSync(SOURCE + f, 'utf8');
export const obj = (f: string) => once(f, (): Obj => {
  const v: number[] = [], vt: number[] = [], faces: Obj['faces'] = [];
  let g = '';
  for (const l of text(f).split('\n')) {
    const s = l.trim().split(/\s+/);
    if (s[0] === 'v') v.push(+s[1], +s[2], +s[3]);
    else if (s[0] === 'vt') vt.push(+s[1], 1 - +s[2]);
    else if (s[0] === 'g') g = s[1];
    else if (s[0] === 'f') faces.push({ v: s.slice(1).map((q) => +q.split('/')[0] - 1), t: s.slice(1).map((q) => +(q.split('/')[1] || 1) - 1), g });
  }
  return { v: Float32Array.from(v), vt: Float32Array.from(vt), faces };
});
const target = (f: string) => once(f, () => {
  const i: number[] = [], d: number[] = [];
  for (const l of text(`mh/targets/${f}.target`).split('\n')) {
    const s = l.trim().split(/\s+/);
    if (s.length === 4 && s[0][0] !== '#') i.push(+s[0]), d.push(+s[1], +s[2], +s[3]);
  }
  return { i, d };
});

export interface Mix {
  sex: 'male' | 'female';
  /** 0 a child of about ten, 1 young, 2 old. */
  age: number;
  /** -1 thin … 1 heavy; -1 slight … 1 strong. */
  weight?: number;
  muscle?: number;
  /** Shares of the three origins MakeHuman has. */
  from?: [caucasian: number, asian: number, african: number];
  /** Shoulder pivot (left), how far the arms and the head are scaled. */
  sh: [number, number];
  girth?: number;
  head?: number;
  /** Fingers: 0 relaxed, 1 a fist. */
  fist?: number;
}
function shape(m: Mix) {
  const b = obj('mh/3dobjs/base.obj'), p = Float32Array.from(b.v), add = (f: string, w: number) => {
    if (w < 0.004) return;
    const t = target(f);
    for (let k = 0; k < t.i.length; k++) for (let c = 0; c < 3; c++) p[t.i[k] * 3 + c] += t.d[k * 3 + c] * w;
  };
  const ages: [string, number][] = [['child', clamp(1 - m.age)], ['young', m.age < 1 ? m.age : clamp(2 - m.age)], ['old', clamp(m.age - 1)]];
  const of = (v: number, lo: string, mid: string, hi: string): [string, number][] => [[lo, clamp(-v)], [mid, 1 - Math.abs(v)], [hi, clamp(v)]];
  const from = m.from ?? [0.62, 0.13, 0.25];
  for (const [age, wa] of ages) {
    ['caucasian', 'asian', 'african'].forEach((e, k) => add(`macrodetails/${e}-${m.sex}-${age}`, wa * from[k]));
    for (const [mu, wm] of of(m.muscle ?? 0, 'minmuscle', 'averagemuscle', 'maxmuscle')) for (const [we, ww] of of(m.weight ?? 0, 'minweight', 'averageweight', 'maxweight')) add(`macrodetails/universal-${m.sex}-${age}-${mu}-${we}`, wa * wm * ww);
    add(`macrodetails/proportions/${m.sex}-${age}-averagemuscle-averageweight-idealproportions`, wa * 0.35);
  }
  return p;
}

type M = number[]; // 3×4
const apply = (m: M, x: number, y: number, z: number): V3 => [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];
const mul = (a: M, b: M): M => {
  const o: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o.push(a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0));
  return o;
};
const move = (x: number, y: number, z: number): M => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
const size = (x: number, y: number, z: number): M => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
/** Turn by `a` about the axis (x, y, z). */
const turn = (x: number, y: number, z: number, a: number): M => {
  const l = Math.hypot(x, y, z) || 1, c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  x /= l; y /= l; z /= l;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0, t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0, t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0];
};
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(...a);
/** The least turn that takes direction a to b. */
const align = (a: V3, b: V3): M => {
  const x = cross(a, b), s = len(x), c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return s < 1e-9 ? size(1, 1, 1) : turn(...x, Math.atan2(s, c));
};
/** Takes the bone a→b to A→B: turned, stretched along itself, `g` thicker. */
const bone = (a: V3, b: V3, A: V3, B: V3, g: number, roll = 0): M => {
  const d = sub(b, a), D = sub(B, A), l = len(d), L = len(D), n: V3 = [d[0] / l, d[1] / l, d[2] / l], k = L / l - g;
  const stretch: M = [g + k * n[0] * n[0], k * n[0] * n[1], k * n[0] * n[2], 0, k * n[0] * n[1], g + k * n[1] * n[1], k * n[1] * n[2], 0, k * n[0] * n[2], k * n[1] * n[2], g + k * n[2] * n[2], 0];
  return mul(move(...A), mul(turn(...D, roll), mul(align(d, D), mul(stretch, move(-a[0], -a[1], -a[2])))));
};

/** What a vertex of the finished body moves with: limb (as in bake-people.ts), side, shares of the two joints, ankle. */
export interface Rigged { g: number; s: number; w1: number; w2: number; spine: number; foot: number }
export const LEG = 0, ARM = 1, HEAD = 2, SKIRT = 3, POLE = 4;

export interface Mesh {
  p: Float32Array;
  t: Uint32Array;
  n: Float32Array;
  /** Texture coordinates in its own source picture. */
  uv: Float32Array;
  rig: Rigged[];
  /** The vertex each shares its place with (split at seams). */
  same: Uint32Array;
}

export class Human {
  readonly mix: Mix;
  /** Shape as MakeHuman stands it (decimetres), then posed (metres), every vertex with the helpers. */
  readonly raw: Float32Array;
  readonly joint: (n: string) => V3;
  private bones: Map<string, M> = new Map();
  private weights: [number, number][][];
  private order: string[] = [];
  readonly body: Mesh;
  /** Height of the crown, and of the head's pivot. */
  readonly top: number;
  tree!: Tree;

  constructor(mix: Mix) {
    this.mix = mix;
    this.raw = shape(mix);
    const sk = once('skel', () => JSON.parse(text('mh/rigs/default.mhskel')) as { joints: Record<string, number[]>; bones: Record<string, { head: string; tail: string; parent: string | null }> });
    const wj = once('weights', () => (JSON.parse(text('mh/rigs/default_weights.mhw')) as { weights: Record<string, [number, number][]> }).weights);
    const at = (n: string): V3 => {
      const l = sk.joints[n], o: V3 = [0, 0, 0];
      for (const i of l) for (let c = 0; c < 3; c++) o[c] += this.raw[i * 3 + c] / l.length;
      return o;
    };
    this.joint = at;
    const H = (b: string) => at(sk.bones[b].head), T = (b: string) => at(sk.bones[b].tail);
    this.order = Object.keys(sk.bones);
    const W: [number, number][][] = Array.from({ length: this.raw.length / 3 }, () => []);
    this.order.forEach((b, k) => { for (const [i, w] of wj[b] ?? []) W[i].push([k, w]); });
    for (const l of W) {
      const s = l.reduce((a, q) => a + q[1], 0) || 1;
      for (const q of l) q[1] /= s;
    }
    this.weights = W;

    // Where the joints have to be.
    const [sx, sy] = mix.sh, hip = H('upperleg01.L'), knee = H('lowerleg01.L'), ankle = H('foot.L'), sho = H('upperarm01.L'), elb = H('lowerarm01.L'), wri = H('wrist.L');
    const g = ((0.86 - 0.075) / (hip[1] - ankle[1])) * 1.02 * (mix.girth ?? 1);
    const kx = sx / sho[0], ky = (sy - 0.86) / (sho[1] - hip[1]);
    // The trunk: wide enough for the shoulders, the hips over the legs.
    const trunk: M = [g, 0, 0, 0, 0, ky, 0, 0.86 - hip[1] * ky, 0, 0, g, -hip[2] * g];
    const wide = kx / g;
    const set = (names: string[], m: M) => { for (const n of names) this.bones.set(n, m); };
    set(this.order, trunk);
    // The head on its neck, its own size, over where the trunk carries the neck.
    const nk = H('neck01'), hk = g * (mix.head ?? 1), nw = apply(trunk, ...nk);
    const skull: M = [hk, 0, 0, 0, 0, hk, 0, nw[1] - nk[1] * hk, 0, 0, hk, nw[2] - nk[2] * hk];
    for (const b of this.order) if (isHead(b)) this.bones.set(b, skull);
    for (const s of [1, -1]) {
      const S = s > 0 ? 'L' : 'R', X = (v: V3): V3 => [v[0] * s, v[1], v[2]], h = X(hip), k = X(knee), a = X(ankle);
      const up = bone(h, k, [s * 0.09, 0.86, 0], [s * 0.09, 0.44, 0.004], g), lo = bone(k, a, [s * 0.09, 0.44, 0.004], [s * 0.092, 0.075, -0.014], g);
      set([`upperleg01.${S}`, `upperleg02.${S}`], up);
      set([`lowerleg01.${S}`, `lowerleg02.${S}`], lo);
      // The foot flat, toes a little out.
      const foot = mul(move(s * 0.092, 0.075, -0.014), mul(turn(0, 1, 0, s * 0.07), mul(size(g, 0.075 / (ankle[1] - Math.min(...[...Array(13380).keys()].map((i) => this.raw[i * 3 + 1]))), g), move(-a[0], -a[1], -a[2]))));
      for (const b of this.order) if ((b.startsWith('foot') || b.startsWith('toe')) && b.endsWith(S)) this.bones.set(b, foot);
      const u = X(sho), e = X(elb), w = X(wri), fa = 0.248 * Math.max(0.94, Math.min(1.03, (len(sub(w, e)) * g) / 0.248));
      const A: V3 = [s * sx, sy, 0], E: V3 = [s * sx, sy - 0.3, 0], R: V3 = [s * (sx - 0.004), sy - 0.3 - fa, 0.012];
      set([`upperarm01.${S}`, `upperarm02.${S}`], bone(u, e, A, E, g));
      set([`lowerarm01.${S}`, `lowerarm02.${S}`], bone(e, w, E, R, g));
      // The hand carries on from the forearm, the fingers curl.
      const f = mix.fist ?? 0, m3 = X(at(sk.bones['finger3-1.L'].head)), hd = len(sub(m3, w)) * g, dir: V3 = [-s * 0.1, -1, 0.1], dl = len(dir);
      const hand = bone(w, m3, R, [R[0] + (dir[0] / dl) * hd, R[1] + (dir[1] / dl) * hd, R[2] + (dir[2] / dl) * hd], g);
      for (const b of this.order) if ((b.startsWith('wrist') || b.startsWith('metacarpal')) && b.endsWith(S)) this.bones.set(b, hand);
      for (let q = 1; q <= 5; q++) {
        let m = hand;
        const flex = q === 1 ? [0.12 + f * 0.3, 0.15 + f * 0.7, 0.2 + f * 0.6] : [0.22 + f * 1.15 + q * 0.03, 0.34 + f * 1.25, 0.24 + f * 0.7];
        for (let j = 1; j <= 3; j++) {
          const n = `finger${q}-${j}`, c = X(H(`${n}.L`)), d = X(T(`${n}.L`)), v = sub(d, c), pw = apply(m, ...c);
          const vd = sub(apply(m, ...d), pw);
          // Fingers bend about the axis across the hand; closed up side by side at the first joint.
          let r = turn(0, 0, 1, 0);
          if (q > 1) {
            if (j === 1) {
              const L = len(vd), want: V3 = [dir[0] / dl, dir[1] / dl, dir[2] / dl + (3.4 - q) * 0.035];
              r = align([vd[0] / L, vd[1] / L, vd[2] / L], want);
            }
            r = mul(turn(0, 0, 1, -s * flex[j - 1]), r);
          } else if (j === 1) r = mul(turn(1, 0, 0, 0.12), turn(0, 1, 0, -s * (0.25 + f * 0.9)));
          else r = turn(0, 0, 1, -s * flex[j - 1]);
          void v;
          m = mul(move(...pw), mul(r, mul(move(-pw[0], -pw[1], -pw[2]), m)));
          this.bones.set(`${n}.${S}`, m);
        }
      }
    }
    this.wide = wide;
    const b = obj('mh/3dobjs/base.obj');
    this.body = this.build(this.raw, W, b, (f) => f.g === 'body');
    let top = 0;
    for (let i = 0; i < this.body.p.length; i += 3) top = Math.max(top, this.body.p[i + 1]);
    this.top = top;
    this.tree = new Tree(this.body.p, this.body.t);
  }
  private wide: number;

  /** Poses points given in MakeHuman's space with weights on its bones, tidying the bends (their detail kept, the kinks smoothed out). */
  private pose(p: Float32Array, W: [number, number][][], t: ArrayLike<number>) {
    const n = p.length / 3, out = new Float32Array(p.length), ms = this.order.map((b) => this.bones.get(b)!), [sx] = this.mix.sh;
    for (let i = 0; i < n; i++) {
      let a = 0, b = 0, c = 0;
      for (const [k, w] of W[i]) {
        const q = apply(ms[k], p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
        a += q[0] * w;
        b += q[1] * w;
        c += q[2] * w;
      }
      out[i * 3] = a;
      out[i * 3 + 1] = b;
      out[i * 3 + 2] = c;
    }
    // The trunk widens towards the shoulders until the arms' pivots are met (not the arms: they are there already).
    for (let i = 0; i < n; i++) {
      let trunk = 0;
      for (const [k, w] of W[i]) if (!isArm(this.order[k]) && !isHead(this.order[k])) trunk += w;
      const y = out[i * 3 + 1], x = Math.abs(out[i * 3]);
      out[i * 3] *= 1 + (this.wide - 1) * trunk * ramp(y, 0.95, 1.2) * ramp(x, 0.04, sx * 0.8);
    }
    // Delta mush round the shoulders and the hips.
    const r = ring(n, t), mask = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const y = out[i * 3 + 1], x = Math.abs(out[i * 3]);
      mask[i] = Math.max(ramp(Math.hypot(x - sx * 0.92, (y - this.mix.sh[1]) * 0.8), 0.2, 0.09), ramp(Math.abs(y - 0.84), 0.16, 0.05) * ramp(Math.abs(out[i * 3 + 2]) + x, 0.35, 0.25));
    }
    const how = (i: number) => mask[i], flat = smooth(p, r, 14, how), bent = smooth(out, r, 14, how);
    const F = frames(flat, t), B = frames(bent, t);
    for (let i = 0; i < n; i++) {
      if (!mask[i]) continue;
      const dx = p[i * 3] - flat[i * 3], dy = p[i * 3 + 1] - flat[i * 3 + 1], dz = p[i * 3 + 2] - flat[i * 3 + 2], q = i * 9, k = this.scale;
      const u = (dx * F[q] + dy * F[q + 1] + dz * F[q + 2]) * k, v = (dx * F[q + 3] + dy * F[q + 4] + dz * F[q + 5]) * k, w = (dx * F[q + 6] + dy * F[q + 7] + dz * F[q + 8]) * k;
      for (let c = 0; c < 3; c++) out[i * 3 + c] = lerp(out[i * 3 + c], bent[i * 3 + c] + u * B[q + c] + v * B[q + 3 + c] + w * B[q + 6 + c], mask[i]);
    }
    return out;
  }
  /** Metres to one of MakeHuman's units. */
  get scale() {
    return this.bones.get('spine03')![0];
  }

  /** How a point with these weights moves in the game. */
  private rigOf(l: [number, number][], y: number): Rigged {
    let arm = 0, low = 0, leg = 0, shin = 0, foot = 0, head = 0, left = 0;
    for (const [k, w] of l) {
      const b = this.order[k], L = b.endsWith('.L');
      if (isArm(b)) {
        arm += w;
        if (!b.startsWith('upperarm')) low += w;
        if (L) left += w;
      } else if (isHead(b)) head += w * (b === 'neck01' ? 0.35 : b === 'neck02' ? 0.7 : 1);
      else if (/^(upperleg|lowerleg|foot|toe)/.test(b)) {
        leg += w;
        if (!b.startsWith('upperleg')) shin += w;
        if (/^(foot|toe)/.test(b)) foot += w;
        if (L) left += w;
      } else if (b.startsWith('shoulder01')) {
        arm += w * 0.3;
        if (L) left += w * 0.3;
      }
    }
    const spine = ramp(y, 0.93, 1.32);
    if (head > arm) return { g: HEAD, s: 0.5, w1: clamp(head), w2: 0, spine: Math.max(spine, clamp(head)), foot: 0 };
    if (arm > 0.004 && y > 0.5 && arm > leg) return { g: ARM, s: left > arm / 2 ? 1 : 0, w1: clamp(arm), w2: clamp(low / arm), spine: Math.max(spine, clamp(arm)), foot: 0 };
    return { g: LEG, s: leg > 0.004 ? clamp(left / leg) : 0.5, w1: clamp(leg), w2: leg > 0.004 ? clamp(shin / leg) : 0, spine, foot: clamp(foot) };
  }

  /** A mesh in MakeHuman's space, posed, rigged, split where its texture is cut. */
  private build(raw: Float32Array, W: [number, number][][], o: Obj, keep: (f: Obj['faces'][number]) => boolean): Mesh {
    const tri: number[] = [], tuv: number[] = [];
    for (const f of o.faces) {
      if (!keep(f)) continue;
      for (let k = 1; k < f.v.length - 1; k++) tri.push(f.v[0], f.v[k], f.v[k + 1]), tuv.push(f.t[0], f.t[k], f.t[k + 1]);
    }
    const posed = this.pose(raw, W, tri), id = new Map<string, number>(), p: number[] = [], uv: number[] = [], t: number[] = [], rig: Rigged[] = [], first = new Map<number, number>(), same: number[] = [];
    for (let k = 0; k < tri.length; k++) {
      const key = `${tri[k]}/${tuv[k]}`;
      let i = id.get(key);
      if (i === undefined) {
        i = p.length / 3;
        id.set(key, i);
        const v = tri[k];
        p.push(posed[v * 3], posed[v * 3 + 1], posed[v * 3 + 2]);
        uv.push(o.vt[tuv[k] * 2] ?? 0, o.vt[tuv[k] * 2 + 1] ?? 0);
        rig.push(this.rigOf(W[v], posed[v * 3 + 1]));
        if (!first.has(v)) first.set(v, i);
        same.push(first.get(v)!);
      }
      t.push(i);
    }
    const P = Float32Array.from(p), S = Uint32Array.from(same);
    return { p: P, t: Uint32Array.from(t), n: normals(P, t, S), uv: Float32Array.from(uv), rig, same: S };
  }

  /** Clothes (or hair, shoes, eyes) made for MakeHuman's body, on this one: `pack/clothes/x/x`. */
  wear(f: string): Mesh {
    const o = obj(`${f}.obj`), ref: number[][] = [], sc: { a: number; b: number; d: number }[] = [];
    let on = false;
    for (const l of text(`${f}.mhclo`).split('\n')) {
      const s = l.trim().split(/\s+/);
      if (/^[xyz]_scale$/.test(s[0])) sc['xyz'.indexOf(s[0][0])] = { a: +s[1], b: +s[2], d: +s[3] };
      if (s[0] === 'verts') on = true;
      else if (on && /^-?\d/.test(s[0])) ref.push(s.map(Number));
      else if (/^(delete_verts|weights)/.test(s[0])) on = false;
    }
    const R = this.raw, k = [0, 1, 2].map((c) => (sc[c] ? Math.abs(R[sc[c].a * 3 + c] - R[sc[c].b * 3 + c]) / sc[c].d : 1)), n = o.v.length / 3, raw = new Float32Array(n * 3), W: [number, number][][] = [];
    for (let i = 0; i < n; i++) {
      const r = ref[i], vs = r.length > 1 ? [r[0], r[1], r[2]] : [r[0]], ws = r.length > 1 ? [r[3], r[4], r[5]] : [1], off = r.length > 1 ? r.slice(6) : [0, 0, 0];
      for (let c = 0; c < 3; c++) raw[i * 3 + c] = vs.reduce((s, v, q) => s + R[v * 3 + c] * ws[q], 0) + off[c] * k[c];
      const m = new Map<number, number>();
      vs.forEach((v, q) => { for (const [b, w] of this.weightsAt(v)) m.set(b, (m.get(b) ?? 0) + w * Math.max(0, ws[q])); });
      const sum = [...m.values()].reduce((a, b) => a + b, 0) || 1;
      W.push([...m].map(([b, w]) => [b, w / sum]));
    }
    return this.build(raw, W, o, () => true);
  }
  /** Weights of any vertex of the base mesh; the helpers' (which have none of their own) are those of the nearest skin. */
  private weightsAt(v: number) {
    if (this.weights[v].length) return this.weights[v];
    this.skin ??= (() => {
      const t: number[] = [];
      for (const f of obj('mh/3dobjs/base.obj').faces) if (f.g === 'body') for (let k = 1; k < f.v.length - 1; k++) t.push(f.v[0], f.v[k], f.v[k + 1]);
      return new Tree(this.raw, t);
    })();
    const h = this.skin.near(this.raw[v * 3], this.raw[v * 3 + 1], this.raw[v * 3 + 2]), m = new Map<number, number>();
    for (let c = 0; c < 3; c++) for (const [b, w] of this.weights[this.skin.t[h.i * 3 + c]]) m.set(b, (m.get(b) ?? 0) + w * h.w[c]);
    return (this.weights[v] = [...m]);
  }
  private skin: Tree | null = null;
}
const isArm = (b: string) => /^(upperarm|lowerarm|wrist|metacarpal|finger)/.test(b);
const isHead = (b: string) => /^(neck|head|jaw|levator|oculi|orbicularis|oris|risorius|special|temporalis|tongue|eye)/.test(b);

/** A frame at each vertex: along the normal and two directions across it that follow the surface. */
function frames(p: Float32Array, t: ArrayLike<number>) {
  const n = normals(p, t), f = new Float32Array(p.length * 3), to = new Int32Array(p.length / 3).fill(-1);
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) {
    // The same neighbour in every pose: the lowest numbered.
    const a = t[i + k], b = t[i + ((k + 1) % 3)], c = t[i + ((k + 2) % 3)], m = Math.min(b, c);
    if (to[a] < 0 || m < to[a]) to[a] = m;
  }
  for (let i = 0; i < to.length; i++) {
    const N: V3 = [n[i * 3], n[i * 3 + 1], n[i * 3 + 2]];
    if (to[i] < 0) continue;
    let d: V3 = [p[to[i] * 3] - p[i * 3], p[to[i] * 3 + 1] - p[i * 3 + 1], p[to[i] * 3 + 2] - p[i * 3 + 2]];
    const k = d[0] * N[0] + d[1] * N[1] + d[2] * N[2];
    d = [d[0] - N[0] * k, d[1] - N[1] * k, d[2] - N[2] * k];
    const l = len(d) || 1;
    d = [d[0] / l, d[1] / l, d[2] / l];
    f.set([...N, ...d, ...cross(N, d)], i * 9);
  }
  return f;
}
