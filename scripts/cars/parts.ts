/**
 * Fittings for the car builder: everything that is not the body skin itself (chrome strips, lamp
 * internals, grille bars, mirrors, handles, seats), plus the car that collects them.
 * Coordinates as in engine.ts.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  Mesh, addv, both, clean, cross, curve, cut, field, gap, grow, gradient, inside, meshSolid, mid, nrm, outline,
  type Curve, type Cut, type Pt, type Solid, type V3, type View,
} from './engine.ts';
import type { Wheel } from '../../src/cars/baked.ts';

export interface Hit { p: V3; n: V3 }
export interface Plate { p: V3; n: V3; w: number; h: number }
export interface Meta {
  id: string;
  L: number;
  W: number;
  H: number;
  /** Distance of the front axle from the front bumper, and the wheelbase (m). */
  fo: number;
  wb: number;
  plates: { front?: Plate; rear?: Plate };
  /** Head lamp centre (beam origin) and tailpipe outlets (x may be negative). */
  head: V3;
  exhaust: V3[];
  /** Driver: hip point, steering wheel centre, pedal line (s). */
  driver: { hip: V3; wheel: V3; pedals: V3; lean: number };
  /** The car's own factory wheel. */
  wheel: Wheel;
  /** Where rear aero goes: on the boot lid or on the roof's trailing edge. */
  aero: 'deck' | 'roof';
}

const toV = (v: V3) => new THREE.Vector3(v[0], v[1], -v[2]);

/**
 * Joins vertices at one place whose normals agree. A crease cuts loose everything beyond it; left open,
 * that far border would turn into a wall wherever a window is let in across it.
 */
function weld(m: Mesh) {
  const at = new Map<string, number[]>(), to = new Map<number, number>();
  for (const i of new Set(m.t)) {
    const p = m.P(i), n = m.N(i), k = p.map((v) => Math.round(v * 1e5)).join(), l = at.get(k);
    if (!l) {
      at.set(k, [i]);
      continue;
    }
    const j = l.find((q) => m.N(q).reduce((a, v, c) => a + v * n[c], 0) > 0.9998);
    if (j === undefined) l.push(i);
    else to.set(i, j);
  }
  if (to.size) m.t = m.t.map((i) => to.get(i) ?? i);
}

export class Car {
  meta: Meta;
  solids: { o: Solid; F: (x: number, y: number, s: number) => number; mesh: Mesh }[] = [];
  /** Mirrored fittings, and ones that exist once. */
  parts = new Mesh();
  single = new Mesh();
  constructor(meta: Meta) {
    this.meta = meta;
  }

  solid(o: Solid, region = 'paint') {
    const mesh = meshSolid(o, region);
    this.solids.push({ o, F: field(o), mesh });
    return mesh;
  }
  get(name: string) {
    return this.solids.find((q) => q.o.name === name)!.mesh;
  }
  /** Cuts one solid, several, or all of them. */
  cut(on: string | string[] | null, c: Cut) {
    for (const q of this.solids) if (!on || (typeof on === 'string' ? q.o.name === on : on.includes(q.o.name))) cut(q.mesh, c);
    return this;
  }
  gap(on: string | string[] | null, view: View, pts: Pt[], o: Parameters<typeof gap>[3] = {}) {
    for (const q of this.solids) if (!on || (typeof on === 'string' ? q.o.name === on : on.includes(q.o.name))) gap(q.mesh, view, pts, o);
    return this;
  }

  /**
   * A pressed crease: a sharp edge in the skin along a curve in a view (side and top: height or x by s;
   * front and rear: height by x). Put it where the solid's own surface has its corner.
   */
  crease(on: string, view: View, line: [number, number, 0?][], o: { from?: string[]; facing?: number; fade?: number } = {}) {
    const q = this.solids.find((k) => k.o.name === on)!, f = curve(line), a0 = Math.min(...line.map((p) => p[0])), a1 = Math.max(...line.map((p) => p[0])), fade = o.fade ?? 0.15;
    const m = q.mesh, n0 = m.count, [kb, ka] = { side: [1, 2], top: [0, 2], front: [1, 0], rear: [1, 0] }[view];
    // Everything beyond the line becomes a piece with its own normals along the edge.
    cut(m, { view, shape: (a, b) => f(a) - b, to: '=', from: o.from ?? ['paint'], facing: o.facing ?? 0.05, res: 0.03 });
    const [ax, sg] = { side: [0, 1], top: [1, 1], front: [2, -1], rear: [2, 1] }[view];
    for (let i = 0; i < m.count; i++) {
      const p = m.P(i), a = p[ka];
      if (Math.abs(p[kb] - f(a)) > (i < n0 ? 0.002 : 0.0015)) continue;
      // Points of the old grid that the cut ran through belong to the edge too, if they face the view.
      if (i < n0 && (a < a0 || a > a1 || m.N(i)[ax] * sg < 0.05)) continue;
      // Sampled a little to its own side of the line, less so towards the ends, where the crease dies away.
      const d = 0.006 * Math.max(0, Math.min(1, (a - a0) / fade, (a1 - a) / fade)), w: V3 = [...p];
      w[kb] = f(a) + (m.own!.has(i) ? 1 : -1) * d;
      const g = gradient(q.F, w);
      for (let c = 0; c < 3; c++) m.n[i * 3 + c] = g[c];
    }
    weld(m);
    return this;
  }

  /** First point of the uncut body met looking along a view's axis at (a, b). */
  hit(view: View, a: number, b: number, only?: string): Hit | null {
    const L = this.meta.L;
    const [from, to]: [V3, V3] = view === 'side' ? [[1.4, b, a], [0, b, a]] : view === 'front' ? [[a, b, -0.4], [a, b, L * 0.6]] : view === 'rear' ? [[a, b, L + 0.4], [a, b, L * 0.4]] : [[b, 2.6, a], [b, 0.1, a]];
    const qs = this.solids.filter((q) => !only || q.o.name === only);
    const F = (p: V3) => Math.min(...qs.map((q) => q.F(p[0], p[1], p[2])));
    // March by the distance field, then bisect.
    const D = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    for (let t = 0, last = 0; t < 1; ) {
      const d = F(mid(from, to, t));
      if (d > 0) {
        last = t;
        t += Math.min(0.12, Math.max(0.004, d * 0.6)) / D;
        continue;
      }
      let lo = last, hi = t;
      for (let k = 0; k < 14; k++) {
        const q = (lo + hi) / 2;
        if (F(mid(from, to, q)) <= 0) hi = q;
        else lo = q;
      }
      const p = mid(from, to, hi);
      let best = qs[0], e = 1e9;
      for (const q of qs) {
        const v = Math.abs(q.F(p[0], p[1], p[2]));
        if (v < e) (e = v), (best = q);
      }
      return { p, n: gradient(best.F, p) };
    }
    return null;
  }

  /** A three.js geometry (built facing +z = forwards) added in place. */
  geo(g: THREE.BufferGeometry, region: string, o: { at?: V3; look?: V3; rot?: V3; scale?: V3; single?: boolean } = {}) {
    const e = new THREE.Object3D();
    if (o.at) e.position.copy(toV(o.at));
    if (o.look) e.lookAt(e.position.clone().add(toV(o.look)));
    if (o.rot) e.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
    if (o.scale) e.scale.set(...o.scale);
    e.updateMatrix();
    const q = g.clone().applyMatrix4(e.matrix);
    const P = q.attributes.position, N = q.attributes.normal, m = o.single ? this.single : this.parts, b = m.count;
    for (let i = 0; i < P.count; i++) m.add([P.getX(i), P.getY(i), -P.getZ(i)], nrm([N.getX(i), N.getY(i), -N.getZ(i)]));
    const ix = q.index ? [...q.index.array] : Array.from({ length: P.count }, (_, i) => i);
    for (let i = 0; i < ix.length; i += 3) m.tri(b + ix[i], b + ix[i + 2], b + ix[i + 1], region);
    return this;
  }
  /** Rounded box, w (x) by h (y) by d (s), centred at `at`. */
  box(region: string, w: number, h: number, d: number, at: V3, o: { r?: number; rot?: V3; look?: V3; single?: boolean; seg?: number } = {}) {
    const r = Math.min(o.r ?? 0.008, w * 0.49, h * 0.49, d * 0.49);
    return this.geo(r > 0.0005 ? new RoundedBoxGeometry(w, h, d, o.seg ?? 2, r) : new THREE.BoxGeometry(w, h, d), region, { at, rot: o.rot, look: o.look, single: o.single });
  }
  /** Ellipsoid. */
  ball(region: string, rx: number, ry: number, rs: number, at: V3, o: { look?: V3; rot?: V3; single?: boolean; seg?: number } = {}) {
    return this.geo(new THREE.SphereGeometry(1, o.seg ?? 20, Math.ceil((o.seg ?? 20) / 2)), region, { at, scale: [rx, ry, rs], ...o });
  }
  /** Cylinder (or cone) from a to b. */
  rod(region: string, a: V3, b: V3, r: number, o: { r2?: number; seg?: number; open?: boolean; single?: boolean } = {}) {
    const A = toV(a), B = toV(b), g = new THREE.CylinderGeometry(o.r2 ?? r, r, A.distanceTo(B), o.seg ?? 12, 1, o.open ?? false);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
    return this.geo(g, region, { at: mid(a, b), single: o.single });
  }
  /** Tube through points. */
  tube(region: string, pts: V3[], r: number, o: { seg?: number; n?: number; closed?: boolean; single?: boolean } = {}) {
    return this.geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(toV), o.closed, 'centripetal'), o.n ?? pts.length * 4, r, o.seg ?? 8, o.closed), region, { single: o.single });
  }
  /**
   * Surface of revolution about an axis at `at` facing `look`: profile of [radius, depth along look].
   * Listed from the middle outwards it faces along `look` (a bowl's inside, a cap's top).
   */
  lathe(region: string, at: V3, look: V3, profile: [number, number][], o: { seg?: number; single?: boolean } = {}) {
    const g = new THREE.LatheGeometry([...profile].reverse().map(([r, d]) => new THREE.Vector2(r, d)), o.seg ?? 28).rotateX(Math.PI / 2);
    return this.geo(g, region, { at, look, single: o.single });
  }
  /** Flat plate: an outline in a view's axes, extruded towards the viewer from depth d0 to d1 (m, along the view axis). */
  plate(region: string, view: View, pts: Pt[], d0: number, d1: number, o: { single?: boolean } = {}) {
    const q = outline(pts), sh = new THREE.Shape(q.map(([a, b]) => new THREE.Vector2(a, b)));
    const g = new THREE.ExtrudeGeometry(sh, { depth: Math.abs(d1 - d0), bevelEnabled: false });
    const m = o.single ? this.single : this.parts, P = g.attributes.position, b0 = m.count, lo = Math.min(d0, d1);
    const at = (a: number, b: number, d: number): V3 => (view === 'side' ? [d, b, a] : view === 'top' ? [b, d, a] : [a, b, d]);
    for (let i = 0; i < P.count; i++) m.add(at(P.getX(i), P.getY(i), lo + P.getZ(i)), [0, 0, 0]);
    for (let i = 0; i < P.count; i += 3) {
      const [a, b, c] = [b0 + i, b0 + i + 1, b0 + i + 2];
      let n = nrm(cross(addv(m.P(b), m.P(a), -1), addv(m.P(c), m.P(a), -1)));
      // Handedness differs per view; point away from the plate's middle.
      const flip = view === 'side' || view === 'top' ? view === 'side' : false;
      if (flip) n = [-n[0], -n[1], -n[2]];
      for (const v of [a, b, c]) for (let k = 0; k < 3; k++) m.n[v * 3 + k] = n[k];
      if (flip) m.tri(a, c, b, region);
      else m.tri(a, b, c, region);
    }
    return this;
  }

  /**
   * A strip laid on the body along a path drawn in a view: chrome trim, light guides, rubbing
   * strips, gaskets, grille bars. `lift` raises (or, negative, sinks) its base off the skin.
   */
  strip(region: string, view: View, pts: Pt[], w: number, h: number, o: { lift?: number; closed?: boolean; round?: number; single?: boolean; step?: number; axis?: boolean; only?: string; taper?: Curve } = {}) {
    const raw = outline(pts, o.closed ?? false), step = o.step ?? 0.025, q: [number, number][] = [];
    const n0 = raw.length, taper = curve(o.taper ?? 1);
    for (let i = 0; i < (o.closed ? n0 : n0 - 1); i++) {
      const a = raw[i], b = raw[(i + 1) % n0], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let j = 0; j < k; j++) q.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
    }
    if (!o.closed) q.push(raw[n0 - 1]);
    const ax: V3 = view === 'side' ? [1, 0, 0] : view === 'front' ? [0, 0, -1] : view === 'rear' ? [0, 0, 1] : [0, 1, 0];
    const hs = q.map(([a, b]) => this.hit(view, a, b, o.only)).filter((v): v is Hit => !!v);
    if (hs.length < 2) return this;
    const m = o.single ? this.single : this.parts, c = Math.min(w, h * 2) * (o.round ?? 0.3), N = hs.length;
    // Cross-section [across, up] with its normals.
    const prof: [number, number, number, number][] = [[-w / 2, 0, -1, 0], [-w / 2, h - c, -1, 0.1], [-w / 2 + c * 0.4, h - c * 0.3, -0.7, 0.7], [-w / 2 + c, h, -0.15, 1], [w / 2 - c, h, 0.15, 1], [w / 2 - c * 0.4, h - c * 0.3, 0.7, 0.7], [w / 2, h - c, 1, 0.1], [w / 2, 0, 1, 0]];
    const rows: number[][] = [];
    hs.forEach((p, i) => {
      const a = hs[o.closed ? (i + N - 1) % N : Math.max(0, i - 1)].p, b = hs[o.closed ? (i + 1) % N : Math.min(N - 1, i + 1)].p;
      const t = nrm(addv(b, a, -1)), up = o.axis ? ax : p.n;
      const u = nrm(addv(up, t, -(up[0] * t[0] + up[1] * t[1] + up[2] * t[2]))), r = nrm(cross(t, u)), k = taper(i / (N - 1));
      rows.push(prof.map(([x, y, nx, ny]) => {
        const v = addv(addv(p.p, r, x * k), u, y + (o.lift ?? -0.002));
        if (p.p[0] < 1e-6) v[0] = Math.max(0, v[0]);
        return m.add(v, nrm(addv([r[0] * nx, r[1] * nx, r[2] * nx], u, ny)));
      }));
    });
    const M = prof.length;
    const face = (a: number, b: number, cc: number, d: number) => {
      // Wind to agree with the normals.
      const g = cross(addv(m.P(b), m.P(a), -1), addv(m.P(cc), m.P(a), -1)), n = addv(m.N(a), m.N(cc));
      if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] >= 0) m.tri(a, b, cc, region), m.tri(a, cc, d, region);
      else m.tri(a, cc, b, region), m.tri(a, d, cc, region);
    };
    for (let i = 0; i < (o.closed ? N : N - 1); i++) for (let k = 0; k < M - 1; k++) face(rows[i][k], rows[i][k + 1], rows[(i + 1) % N][k + 1], rows[(i + 1) % N][k]);
    if (!o.closed)
      for (const [i, sg] of [[0, -1], [N - 1, 1]] as const) {
        if (hs[i].p[0] < 1e-6) continue;
        const a = hs[Math.max(0, i - 1)].p, b = hs[Math.min(N - 1, i + 1)].p, t = nrm(addv(b, a, -1)), n: V3 = [t[0] * sg, t[1] * sg, t[2] * sg];
        const v = rows[i].map((j) => m.add(m.P(j), n));
        for (let k = 1; k < M - 1; k++) {
          const g = cross(addv(m.P(v[k]), m.P(v[0]), -1), addv(m.P(v[k + 1]), m.P(v[0]), -1));
          if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] >= 0) m.tri(v[0], v[k], v[k + 1], region);
          else m.tri(v[0], v[k + 1], v[k], region);
        }
      }
    return this;
  }

  /** Horizontal or vertical bars filling an outline (grilles, louvres). */
  bars(region: string, view: 'front' | 'rear' | 'side', pts: Pt[], n: number, w: number, h: number, o: { lift?: number; vertical?: boolean; inset?: number; from?: number; to?: number } = {}) {
    const f = grow(inside(pts), -(o.inset ?? 0)), poly = outline(pts), k = o.vertical ? 0 : 1;
    const lo = Math.min(...poly.map((p) => p[k])), hi = Math.max(...poly.map((p) => p[k])), a0 = Math.max(view === 'side' ? -9 : 0, Math.min(...poly.map((p) => p[1 - k]))), a1 = Math.max(...poly.map((p) => p[1 - k]));
    for (let i = 0; i < n; i++) {
      const b = lo + (hi - lo) * ((o.from ?? 0) + ((o.to ?? 1) - (o.from ?? 0)) * ((i + 0.5) / n));
      const at = (a: number): Pt => (o.vertical ? [b, a] : [a, b]);
      let run: number | null = null;
      const N = 240;
      for (let j = 0; j <= N; j++) {
        const a = a0 + ((a1 - a0) * j) / N, q = at(a), ok = f(q[0], q[1]) < 0 && j < N;
        if (ok && run === null) run = a;
        if (!ok && run !== null) {
          if (a - run > 0.015) this.strip(region, view, [at(run), at(a)], w, h, { lift: o.lift, step: 0.05, axis: true });
          run = null;
        }
      }
    }
    return this;
  }

  /**
   * A lamp let into the body: the skin over it becomes a clear (or red) lens and a bowl of the given
   * depth sits behind. Fill it with ball / rod / strip parts (negative lift). `views` lets one lamp wrap
   * round a corner: one outline per view, each used where the skin faces that view most.
   */
  lamp(on: string, views: { view: View; shape: Pt[] }[], o: { depth?: number; lens?: string; bowl?: string; rim?: number; from?: string[] } = {}) {
    const mesh = this.get(on), depth = o.depth ?? 0.05, FAC = { side: 0, front: 2, rear: 2, top: 1 } as const;
    for (const v of views) {
      const lead = views.length > 1 ? (_: V3, n: V3) => Math.abs(n[FAC[v.view]]) >= Math.max(...views.filter((u) => u !== v).map((u) => Math.abs(n[FAC[u.view]]))) - 1e-6 : undefined;
      const shape = inside(v.shape);
      cut(mesh, { view: v.view, shape, to: '_lamp', from: o.from ?? ['paint'], where: lead, res: 0.008, facing: views.length > 1 ? 0.05 : 0.2 });
    }
    // Lens: the skin itself, just proud of it. Bowl: the skin again, pushed in along its normal, with walls.
    const src = new Mesh(), used = new Map<number, number>();
    const keepT: number[] = [], keepR: string[] = [];
    for (let i = 0; i < mesh.r.length; i++) {
      const t = [mesh.t[i * 3], mesh.t[i * 3 + 1], mesh.t[i * 3 + 2]];
      if (mesh.r[i] !== '_lamp') {
        keepT.push(...t);
        keepR.push(mesh.r[i]);
        continue;
      }
      const u = t.map((j) => {
        // Pieces cut in two views carry separate copies of the seam between them: weld by place.
        const p = mesh.P(j), k = Math.round(p[0] * 2e4) * 1e10 + Math.round(p[1] * 2e4) * 1e5 + Math.round(p[2] * 2e4);
        let q = used.get(k);
        if (q === undefined) used.set(k, (q = src.add(p, mesh.N(j))));
        return q;
      });
      src.tri(u[0], u[1], u[2], o.lens ?? 'lens');
    }
    mesh.t = keepT;
    mesh.r = keepR;
    const edge = new Map<string, [number, number]>();
    for (let i = 0; i < src.r.length; i++)
      for (let k = 0; k < 3; k++) {
        const a = src.t[i * 3 + k], b = src.t[i * 3 + ((k + 1) % 3)];
        if (edge.has(`${b},${a}`)) edge.delete(`${b},${a}`);
        else edge.set(`${a},${b}`, [a, b]);
      }
    const back = new Mesh();
    for (let i = 0; i < src.count; i++) {
      const n = src.N(i), p = addv(src.P(i), n, -depth);
      if (src.p[i * 3] < 1e-6) p[0] = 0;
      back.add(p, n);
    }
    for (let i = 0; i < src.r.length; i++) back.tri(src.t[i * 3], src.t[i * 3 + 1], src.t[i * 3 + 2], o.bowl ?? 'housing');
    for (const [a, b] of edge.values()) {
      if (src.p[a * 3] < 1e-5 && src.p[b * 3] < 1e-5) continue;
      const A = src.P(a), B = src.P(b), n = nrm(cross(addv(B, A, -1), addv(back.P(a), A, -1)));
      const v = [A, B, back.P(b), back.P(a)].map((p) => back.add(p, n));
      back.tri(v[0], v[1], v[2], o.bowl ?? 'housing');
      back.tri(v[0], v[2], v[3], o.bowl ?? 'housing');
    }
    this.parts.append(src).append(back);
    return this;
  }

  /**
   * Side window or screen: a black seal round the outline, then the glass let in a few millimetres.
   */
  window(on: string, view: View, pts: Pt[], o: { seal?: number; glass?: string; sealTo?: string; depth?: number; facing?: number; where?: Cut['where'] } = {}) {
    const m = this.get(on), f = inside(pts), seal = o.seal ?? 0.014, facing = o.facing ?? 0.1;
    cut(m, { view, shape: f, to: o.sealTo ?? 'rubber', res: 0.012, facing, where: o.where });
    cut(m, { view, shape: grow(f, -seal), to: o.glass ?? 'glass', from: [o.sealTo ?? 'rubber'], res: 0.012, depth: o.depth ?? 0.005, wall: 'housing', facing, where: o.where });
    return this;
  }

  /** The wheel wells: seats, floor and the like are trimmed out of them at the end. */
  private wells: { f: ReturnType<typeof inside>; inner: number; s0: number; s1: number; y1: number }[] = [];

  /** Wheel arch: a hole in the flank with a dark liner behind. `shape` in side view. */
  arch(on: string | string[], shape: Pt[], o: { inner?: number; low?: number } = {}) {
    const inner = o.inner ?? this.meta.W / 2 - 0.34, f = inside(shape);
    this.wells.push({ f, inner, s0: Math.min(...shape.map((p) => p[0] as number)) - 0.06, s1: Math.max(...shape.map((p) => p[0] as number)) + 0.06, y1: Math.max(...shape.map((p) => p[1] as number)) + 0.06 });
    for (const n of typeof on === 'string' ? [on] : on) cut(this.get(n), { view: 'side', shape: f, to: null, facing: -2, where: (p) => p[0] > inner, res: 0.012 });
    // Liner: the outline swept inwards, closed at the back.
    // It stops level with the sill.
    const q = outline(shape).map(([a, b]): [number, number] => [a, Math.max(b, o.low ?? 0.24)]), m = this.parts;
    const ys = q.map((p) => p[1]), lo = Math.min(...ys);
    const c = [q.reduce((a, p) => a + p[0], 0) / q.length, q.reduce((a, p) => a + p[1], 0) / q.length];
    for (let i = 0; i < q.length; i++) {
      const a = q[i], b = q[(i + 1) % q.length];
      if (a[1] < lo + 0.004 && b[1] < lo + 0.004) continue;
      const xo = (p: [number, number]) => {
        const h = this.hit('side', p[0], p[1]);
        return h && h.p[0] > inner ? h.p[0] - 0.004 : this.meta.W / 2 - 0.06;
      };
      const n = nrm([0, -((a[1] + b[1]) / 2 - c[1]), -((a[0] + b[0]) / 2 - c[0])]);
      const v = [[xo(a), a[1], a[0]], [xo(b), b[1], b[0]], [inner, b[1], b[0]], [inner, a[1], a[0]]].map((p) => m.add(p as V3, n));
      const g = cross(addv(m.P(v[1]), m.P(v[0]), -1), addv(m.P(v[2]), m.P(v[0]), -1));
      const ok = g[1] * n[1] + g[2] * n[2] >= 0;
      if (ok) m.tri(v[0], v[1], v[2], 'liner'), m.tri(v[0], v[2], v[3], 'liner');
      else m.tri(v[0], v[2], v[1], 'liner'), m.tri(v[0], v[3], v[2], 'liner');
    }
    this.plate('liner', 'side', q.map((p) => [p[0], p[1]] as Pt), inner - 0.01, inner);
    return this;
  }

  /** The inside of the painted pillars and roof, so the cabin does not look hollow through the glass. */
  lining(on: string, where: (p: V3) => boolean = () => true, region = 'lining', from = ['paint', 'rubber', 'gloss', 'trim', 'gap'], t = 0.018) {
    const m = this.get(on), out = this.parts, map = new Map<number, number>();
    for (let i = 0; i < m.r.length; i++) {
      if (!from.includes(m.r[i])) continue;
      const v = [m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]];
      if (!v.every((j) => where(m.P(j)))) continue;
      const u = v.map((j) => {
        let k = map.get(j);
        if (k === undefined) {
          const n = m.N(j);
          map.set(j, (k = out.add(addv(m.P(j), n, -t), [-n[0], -n[1], -n[2]])));
        }
        return k;
      });
      out.tri(u[0], u[2], u[1], region);
    }
    return this;
  }

  /** Removes the skin of a solid inside a plan outline [s, x] (the cabin opening under the glass). */
  open(on: string, pts: Pt[], above = 0) {
    cut(this.get(on), { view: 'top', shape: both(inside(pts)), to: null, facing: 0.05, where: (p) => p[1] > above });
    return this;
  }

  /** The parts, without the bits of cabin and floor that stick into the wheel wells. */
  private trimmed(m: Mesh) {
    const out = new Mesh(), soft = new Set(['seat', 'lining', 'dash', 'under']);
    const map = new Map<number, number>();
    const keep = (i: number) => {
      let k = map.get(i);
      if (k === undefined) map.set(i, (k = out.add(m.P(i), m.N(i))));
      return k;
    };
    // Triangles near a well are halved until they are small enough to drop one by one.
    const near = (p: V3) => this.wells.some((w) => Math.abs(p[0]) > w.inner - 0.06 && w.f(p[2], p[1]) < 0.06);
    const inWell = (p: V3) => this.wells.some((w) => Math.abs(p[0]) > w.inner - 0.02 && w.f(p[2], p[1]) < 0.02);
    // Whether three points could reach a well at all.
    const reach = (P: V3[]) => this.wells.some((w) => Math.max(...P.map((p) => Math.abs(p[0]))) > w.inner - 0.06 && Math.min(...P.map((p) => p[1])) < w.y1 && Math.min(...P.map((p) => p[2])) < w.s1 && Math.max(...P.map((p) => p[2])) > w.s0);
    const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const put = (P: V3[], n: V3[], r: string) => out.tri(out.add(P[0], n[0]), out.add(P[1], n[1]), out.add(P[2], n[2]), r);
    const go = (P: V3[], n: V3[], r: string, lvl: number): void => {
      if (!reach(P)) return put(P, n, r);
      const L = [0, 1, 2].map((k) => Math.hypot(...addv(P[k], P[(k + 1) % 3], -1))), M = Math.max(...L);
      if (lvl < 12 && M > 0.05) {
        const k = L.indexOf(M), a = P[k], b = P[(k + 1) % 3], c = P[(k + 2) % 3], na = n[k], nb = n[(k + 1) % 3], nc = n[(k + 2) % 3], h = mid(a, b), nh = nrm(addv(na, nb));
        go([a, h, c], [na, nh, nc], r, lvl + 1);
        go([h, b, c], [nh, nb, nc], r, lvl + 1);
      } else if (!inWell(mid(mid(P[0], P[1]), P[2]))) put(P, n, r);
    };
    for (let i = 0; i < m.r.length; i++) {
      const v = [m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]], P = v.map((j) => m.P(j));
      // Sampled along the triangle: a big one can cross a well with its corners outside.
      let hit = false;
      if (soft.has(m.r[i]) && reach(P)) for (let a = 0; a <= 8 && !hit; a++) for (let b = 0; a + b <= 8 && !hit; b++) hit = near(addv(addv(P[0], addv(P[1], P[0], -1), a / 8), addv(P[2], P[0], -1), b / 8));
      if (hit) go(P, v.map((j) => m.N(j)), m.r[i], 0);
      else out.tri(keep(v[0]), keep(v[1]), keep(v[2]), m.r[i]);
    }
    return out;
  }

  all() {
    const half = new Mesh();
    for (const q of this.solids) half.append(q.mesh);
    half.append(this.trimmed(this.parts));
    return { half: clean(half), single: clean(this.trimmed(this.single)) };
  }
}
