import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildUnderglow } from '../underglow';

/**
 * Building blocks for the hand-built vehicle models (F1 car, military truck):
 * placed primitives, tubes, lofted bodywork through superellipse stations,
 * aerofoil wing elements, lathe tyres, a per-material geometry collector, and
 * the wheel pivots, contact shadow and underglow every BuiltCar needs.
 * Chassis space as in CarModel: +z forward, +x left; body space has the
 * ground at y = 0.
 */

export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Geometry with a translation, rotation (XYZ Euler) and scale baked in. */
export function placed(geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
  return geo.applyMatrix4(m);
}

/** An axis-aligned box by its centre and size, optionally rotated. */
export const box = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) =>
  placed(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz);

/** A straight round tube between two points. */
export function tube(a: THREE.Vector3Like, b: THREE.Vector3Like, r: number, seg = 8) {
  const A = new THREE.Vector3(a.x, a.y, a.z), B = new THREE.Vector3(b.x, b.y, b.z);
  const g = new THREE.CylinderGeometry(r, r, A.distanceTo(B), seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
  const mid = A.add(B).multiplyScalar(0.5);
  return g.translate(mid.x, mid.y, mid.z);
}

/** A smooth tube through points (Catmull-Rom). */
export const pathTube = (pts: THREE.Vector3[], r: number, segs = 40, radial = 8) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), segs, r, radial, false);

/** Position, normal and uv only, non-indexed, so anything merges with anything. */
export function clean(g: THREE.BufferGeometry) {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
  if (!n.getAttribute('normal')) n.computeVertexNormals();
  if (!n.getAttribute('uv')) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n.getAttribute('position').count * 2), 2));
  n.clearGroups();
  return n;
}

export const merge = (list: THREE.BufferGeometry[]) => mergeGeometries(list.map(clean))!;

/**
 * Collects geometry per material and adds one merged mesh per material:
 * a model is assembled from hundreds of primitives but costs a draw per material.
 */
export class Parts {
  private map = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(mat: THREE.Material, ...geos: THREE.BufferGeometry[]) {
    let l = this.map.get(mat);
    if (!l) this.map.set(mat, (l = []));
    l.push(...geos);
    return this;
  }

  /** Bakes every mesh of an object tree (e.g. a rider) into the collector, in the tree's parent space. */
  addObject(o: THREE.Object3D) {
    o.updateMatrixWorld(true);
    // Parent space = the tree's local transform after its world transform is undone.
    const inv = new THREE.Matrix4().compose(o.position, o.quaternion, o.scale).multiply(new THREE.Matrix4().copy(o.matrixWorld).invert());
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material)) return;
      this.add(m.material, m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)));
    });
    return this;
  }

  /** Everything collected so far, per material; the collector starts again empty. */
  take() {
    const all = [...this.map];
    this.map.clear();
    return all;
  }

  flush(parent: THREE.Object3D, shadow = true) {
    const out: THREE.Mesh[] = [];
    for (const [mat, geos] of this.map) {
      const mesh = new THREE.Mesh(merge(geos), mat);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      parent.add(mesh);
      out.push(mesh);
    }
    this.map.clear();
    return out;
  }
}

/** A cross-section of lofted bodywork: superellipse centred at (cx, cy), half-width, half-heights above and below. */
export interface Station { z: number; cx?: number; cy: number; hw: number; ht: number; hb: number; n?: number }

/**
 * Lofts a closed body along +z through stations (ascending z), Catmull-Rom
 * interpolated between them, with flat end caps. Superellipse sections:
 * n = 2 is an ellipse, higher is squarer.
 */
export function loft(stations: Station[], radial = 24, steps = 6, caps = true) {
  const keys = ['z', 'cx', 'cy', 'hw', 'ht', 'hb', 'n'] as const;
  const st = stations.map((s) => ({ cx: 0, n: 2.4, ...s }));
  const rows: Required<Station>[] = [];
  for (let i = 0; i < st.length - 1; i++) {
    const p0 = st[Math.max(0, i - 1)], p1 = st[i], p2 = st[i + 1], p3 = st[Math.min(st.length - 1, i + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps, t2 = t * t, t3 = t2 * t;
      const row = {} as Required<Station>;
      for (const key of keys) {
        const a = p0[key], b = p1[key], c = p2[key], d = p3[key];
        row[key] = 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      }
      rows.push(row);
    }
  }
  rows.push(st[st.length - 1] as Required<Station>);
  const ring = (s: Required<Station>, j: number) => {
    const a = (j / radial) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), e = 2 / s.n;
    const x = s.cx + s.hw * Math.sign(c) * Math.abs(c) ** e;
    const y = s.cy + (sn >= 0 ? s.ht : s.hb) * Math.sign(sn) * Math.abs(sn) ** e;
    return [x, y, s.z];
  };
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  rows.forEach((s, i) => {
    for (let j = 0; j <= radial; j++) {
      pos.push(...ring(s, j % radial));
      uv.push(j / radial, i / (rows.length - 1));
    }
  });
  const W = radial + 1;
  for (let i = 0; i < rows.length - 1; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * W + j, b = a + 1, c = a + W, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const side = new THREE.BufferGeometry();
  side.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  side.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  side.setIndex(idx);
  side.computeVertexNormals();
  if (!caps) return side;
  const cap = (s: Required<Station>, front: boolean) => {
    const p: number[] = [];
    for (let j = 0; j < radial; j++) {
      const a = ring(s, j), b = ring(s, j + 1);
      if (front) p.push(s.cx, s.cy, s.z, ...a, ...b);
      else p.push(s.cx, s.cy, s.z, ...b, ...a);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.computeVertexNormals();
    return g;
  };
  return merge([side, cap(rows[0], false), cap(rows[rows.length - 1], true)]);
}

/**
 * An aerofoil wing element spanning x (centred), leading edge forward (+z),
 * thickest a third back, cambered for downforce (belly down). `pitch` raises
 * the trailing edge (rad); `tip` lifts the outer ends (m, quadratic) beyond `tipFrom` (fraction of the half-span).
 */
export function foil(chord: number, thick: number, span: number, pitch = 0, camber = 0.05, tip = 0, tipFrom = 0.6) {
  const s = new THREE.Shape();
  const N = 10, up: [number, number][] = [], lo: [number, number][] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const th = thick * 2.6 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);
    const mc = -camber * chord * 4 * t * (1 - t);
    // Shape u = −z (leading edge at u = −c/2 maps to +z after the rotation below).
    up.push([-chord / 2 + t * chord, mc + th / 2]);
    lo.push([-chord / 2 + t * chord, mc - th / 2]);
  }
  s.moveTo(up[0][0], up[0][1]);
  for (const [u, v] of up.slice(1)) s.lineTo(u, v);
  for (const [u, v] of lo.reverse().slice(1)) s.lineTo(u, v);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: span, bevelEnabled: false, curveSegments: 4, steps: tip ? 8 : 1 });
  g.rotateY(Math.PI / 2);
  g.translate(-span / 2, 0, 0);
  g.rotateX(pitch);
  if (tip) {
    const P = g.attributes.position, h = span / 2;
    for (let i = 0; i < P.count; i++) {
      const f = (Math.abs(P.getX(i)) / h - tipFrom) / (1 - tipFrom);
      if (f > 0) P.setY(i, P.getY(i) + tip * f * f);
    }
    g.computeVertexNormals();
  }
  return g;
}

/**
 * A flat plate from an outline in the (z, y) plane, extruded `t` thick across x
 * and centred on x = `x` (wing endplates, fins, pylons).
 */
export function plate(outline: [number, number][], t: number, x = 0, bevel = 0) {
  const s = new THREE.Shape();
  outline.forEach(([z, y], i) => (i ? s.lineTo(-z, y) : s.moveTo(-z, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 6 });
  g.rotateY(Math.PI / 2);
  return g.translate(x - t / 2, 0, 0);
}

/** A slab from an outline in the plan (x, z) plane, from y0 up `t` thick (floors, skid plates). */
export function slab(outline: [number, number][], t: number, y0: number) {
  const s = new THREE.Shape();
  outline.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  return g.translate(0, y0 + t, 0);
}

/**
 * A tyre by lathe, axle along x, outer face at +x: bead, sidewall bulge (how
 * much from `bulge`), rounded shoulders and a flat crown.
 */
export function tyre(r: number, rimR: number, w: number, bulge = 1.03, segs = 48) {
  const h = w / 2, sw = r - rimR;
  const prof: [number, number][] = [
    [rimR * 0.99, -h * 0.84], [rimR + sw * 0.3, -h * 0.98], [rimR + sw * 0.62, -h * bulge], [r - sw * 0.12, -h * 0.97],
    [r - 0.006, -h * 0.82], [r, -h * 0.6], [r, h * 0.6], [r - 0.006, h * 0.82],
    [r - sw * 0.12, h * 0.97], [rimR + sw * 0.62, h * bulge], [rimR + sw * 0.3, h * 0.98], [rimR * 0.99, h * 0.84],
  ];
  const g = new THREE.LatheGeometry(prof.map(([rad, y]) => new THREE.Vector2(rad, y)), segs);
  return g.rotateZ(-Math.PI / 2);
}

/** A disc facing +x (wheel covers, hub caps). */
export const discX = (r: number, x: number, segs = 32) => new THREE.CircleGeometry(r, segs).rotateY(Math.PI / 2).translate(x, 0, 0);

let blobTex: THREE.Texture | null = null;
function blob() {
  if (blobTex) return blobTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 10, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.6)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  blobTex = new THREE.CanvasTexture(c);
  return blobTex;
}

/** Wheel pivots (steer + suspension) at the sim's mounts, with a spinner inside each. */
export function wheelRig(root: THREE.Group, mounts: [number, number, number][]) {
  const pivots: THREE.Group[] = [], spinners: THREE.Group[] = [];
  for (const [x, y, z] of mounts) {
    const pv = new THREE.Group();
    pv.position.set(x, y, z);
    const sp = new THREE.Group();
    pv.add(sp);
    root.add(pv);
    pivots.push(pv);
    spinners.push(sp);
  }
  return { pivots, spinners };
}

/**
 * Ground under the body at rest, in chassis space: the wheel mount, minus the
 * spring length the sim settles at under the car's weight (its springs differ
 * a lot from the lofted cars'), minus the tyre.
 */
export function restGround(params: Record<string, number>, mounts: [number, number, number][], r: number, suspRest: number) {
  const k = ((params.spring_f ?? 34000) + (params.spring_r ?? 30000)) / 2;
  const sag = Math.min(suspRest * 0.8, ((params.mass ?? 1200) * 9.81) / 4 / k);
  return mounts[0][1] - (suspRest - sag) - r;
}

/**
 * Contact shadow under the body and the optional underglow (returned: the pool on the road;
 * `glow` places the tubes: sill height above the ground, half-length and centre of the side tubes).
 */
export function shadowAndGlow(root: THREE.Group, groundY: number, W: number, L: number, underglow: number, glow?: { sill: number; half: number; zc?: number; inset?: number; cross?: boolean }) {
  const tex = blob();
  const sh = new THREE.Mesh(
    new THREE.PlaneGeometry(W * 1.25, L * 1.06).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: tex, transparent: true, opacity: 0.55, depthWrite: false }),
  );
  sh.position.y = groundY + 0.025;
  sh.renderOrder = 1;
  root.add(sh);
  if (underglow < 0) return null;
  return buildUnderglow(root, underglow, { W, L, groundY, sill: glow?.sill ?? 0.25, half: glow?.half ?? L * 0.3, zc: glow?.zc, inset: glow?.inset, cross: glow?.cross });
}

/** Lamp materials driven by CarView (emissive intensity), new per build. */
export function lamps() {
  return {
    headLamp: new THREE.MeshStandardMaterial({ color: 0xfffbf0, emissive: 0xfff4d8, emissiveIntensity: 0.4, roughness: 0.1 }),
    tailLamp: new THREE.MeshStandardMaterial({ color: 0x5a0606, emissive: 0xff1a10, emissiveIntensity: 0.6, roughness: 0.2 }),
    reverseLamp: new THREE.MeshStandardMaterial({ color: 0xdedede, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 }),
    indL: new THREE.MeshStandardMaterial({ color: 0x6a3a00, emissive: 0xff8a10, emissiveIntensity: 0.2, roughness: 0.2 }),
    indR: new THREE.MeshStandardMaterial({ color: 0x6a3a00, emissive: 0xff8a10, emissiveIntensity: 0.2, roughness: 0.2 }),
  };
}

/** A canvas texture (sRGB). */
export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * A plane facing along `normal` with its uv window into an atlas texture: decals
 * (numbers, wordmarks, stencils). Width along `right`, height along normal × right.
 */
export function decal(w: number, h: number, at: THREE.Vector3, normal: THREE.Vector3, right: THREE.Vector3, uv: [number, number, number, number]) {
  const g = new THREE.PlaneGeometry(w, h);
  const U = g.attributes.uv;
  for (let i = 0; i < U.count; i++) U.setXY(i, uv[0] + U.getX(i) * (uv[2] - uv[0]), uv[1] + U.getY(i) * (uv[3] - uv[1]));
  const n = normal.clone().normalize(), r = right.clone().normalize(), up = new THREE.Vector3().crossVectors(n, r);
  g.applyMatrix4(new THREE.Matrix4().makeBasis(r, up, n).setPosition(at));
  return g;
}

const probe = new THREE.Raycaster();
const probeMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

/** First hit on a mesh's geometry (in the geometry's own space) along a ray: where decals go. */
export function surfaceHit(mesh: THREE.Mesh, from: THREE.Vector3, dir: THREE.Vector3) {
  const tmp = new THREE.Mesh(mesh.geometry, probeMat);
  tmp.updateMatrixWorld(true);
  probe.set(from, dir.clone().normalize());
  const h = probe.intersectObject(tmp, false)[0];
  if (!h || !h.face) return null;
  const n = h.face.normal.clone();
  if (n.dot(dir) > 0) n.negate();
  return { point: h.point.clone(), normal: n };
}

