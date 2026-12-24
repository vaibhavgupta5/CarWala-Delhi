/**
 * From the game's scene graph to something other programs can open: plain materials with names, one mesh
 * per part, metres, +y up, +z forward. Shadow blobs, light pools and shader tricks are left behind.
 */
import * as THREE from 'three/webgpu';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { paintDown, unwrap } from './bake';

export interface Prim { geo: THREE.BufferGeometry; mat: THREE.MeshPhysicalMaterial; m: THREE.Matrix4 }
export interface Opts {
  renderer: THREE.WebGPURenderer;
  /** Parts that stay separate, and what they are called. */
  keep: Map<THREE.Object3D, string>;
  /** Names for materials the caller knows. */
  names?: Map<THREE.Material, string>;
  drop?: (o: THREE.Object3D) => boolean;
  /** Materials whose shader colour has to be painted into a texture, and how big that texture is. */
  bake?: Map<THREE.Material, number>;
}

const COLOURS: Record<number, string> = {
  0x121315: 'rubber', 0x1c1d1f: 'trim', 0x0b0b0c: 'liner', 0x10a9dc: 'accent', 0x8f8a80: 'lining', 0x26272a: 'dashboard', 0x3a3530: 'seat', 0x0c0c0d: 'underbody', 0x0e0e0f: 'mesh', 0x18191b: 'housing', 0x050505: 'soot',
  0xe8701a: 'saffron', 0xe9e8e3: 'white', 0x0f7a35: 'green', 0x101f4a: 'navy', 0xe6e9ec: 'chrome', 0xa4a8ac: 'silver', 0x9ba0a5: 'reflector_bowl', 0x8d8f92: 'exhaust', 0x4a4d52: 'smoked_metal', 0xc79a3c: 'gold',
};
const used = new Map<string, THREE.MeshPhysicalMaterial>();
const lin = (v: number) => Math.round(v * 1e4) / 1e4;

/** The same look with nothing but standard glTF properties. Equal looks give the same object. */
export function plain(src: THREE.Material, name = '', over: { color?: THREE.Color; map?: THREE.Texture; rough?: number; metal?: number; shaded?: boolean } = {}): THREE.MeshPhysicalMaterial {
  const s = src as THREE.MeshPhysicalMaterial, basic = (src as THREE.Material & { isMeshBasicMaterial?: boolean }).isMeshBasicMaterial;
  const color = over.color ?? s.color ?? new THREE.Color(1, 1, 1), map = over.map ?? s.map ?? null, glow = basic ? 0 : Math.min(1, s.emissiveIntensity ?? 0);
  const m = new THREE.MeshPhysicalMaterial({
    color, map, roughness: over.rough ?? s.roughness ?? 0.9, metalness: over.metal ?? s.metalness ?? 0, side: s.side === THREE.DoubleSide ? THREE.DoubleSide : THREE.FrontSide,
    transparent: s.transparent && s.opacity < 1, opacity: s.transparent ? s.opacity : 1, alphaTest: s.alphaTest, normalMap: over.map ? null : (s.normalMap ?? null), clearcoat: s.clearcoat ?? 0, clearcoatRoughness: s.clearcoatRoughness ?? 0,
  });
  if (s.emissive && glow > 0.01) (m.emissive.copy(s.emissive).multiplyScalar(glow)), (m.emissiveMap = s.emissiveMap);
  if (map && s.transparent) m.transparent = true;
  m.vertexColors = !!over.shaded;
  if (name === 'panel_gap') m.color.setHex(0x050505);
  const hex = m.color.getHex();
  name ||= src.name || (m.transparent ? 'glass' : map ? 'printed' : (COLOURS[hex] ?? (m.metalness > 0.5 ? 'metal' : `colour_${hex.toString(16).padStart(6, '0')}`)));
  const key = JSON.stringify([name, [color.r, color.g, color.b].map(lin), map?.uuid, m.normalMap?.uuid, m.emissiveMap?.uuid, m.emissive.getHex(), lin(m.roughness), lin(m.metalness), m.side, lin(m.opacity), m.transparent, m.alphaTest, lin(m.clearcoat), m.vertexColors]);
  const was = used.get(key);
  if (was) return was;
  let n = name;
  for (let i = 2; [...used.values()].some((q) => q.name === n); i++) n = `${name}_${i}`;
  m.name = n;
  used.set(key, m);
  return m;
}
export const forget = () => used.clear();

/** A small copy of a picture, so that a file does not carry one far finer than its model needs. */
const small = new Map<string, THREE.Texture>();
function shrink(t: THREE.Texture | null, max: number, jpeg: boolean) {
  if (!t) return null;
  const key = `${t.uuid}:${max}`, was = small.get(key);
  if (was) return was;
  const im = t.image as HTMLCanvasElement, k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas');
  (c.width = Math.max(1, Math.round(im.width * k))), (c.height = Math.max(1, Math.round(im.height * k)));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(im, 0, 0, c.width, c.height);
  const o = new THREE.CanvasTexture(c);
  (o.colorSpace = t.colorSpace), (o.wrapS = t.wrapS), (o.wrapT = t.wrapT), (o.flipY = t.flipY);
  o.userData.mimeType = jpeg ? 'image/jpeg' : 'image/png';
  small.set(key, o);
  return o;
}
export function shrinkMaps(m: THREE.MeshPhysicalMaterial, max = 512) {
  const clear = m.transparent || m.alphaTest > 0;
  if (m.map && !m.map.userData.mimeType) m.map = shrink(m.map, max, !clear);
  if (m.normalMap && !m.normalMap.userData.mimeType) m.normalMap = shrink(m.normalMap, max / 2, true);
  if (m.emissiveMap && !m.emissiveMap.userData.mimeType) m.emissiveMap = shrink(m.emissiveMap, max, true);
}

const nonzero = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number, v: THREE.Vector3) => v.set(a.getX(i), a.getY(i), a.getZ(i));

/** One geometry from several: position, normal, uv and colour when asked for; triangles turned right way out. */
function join(prims: Prim[], uv: boolean, col: boolean) {
  let nv = 0, ni = 0;
  for (const p of prims) (nv += p.geo.getAttribute('position').count), (ni += p.geo.index?.count ?? p.geo.getAttribute('position').count);
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uvs = uv ? new Float32Array(nv * 2) : null, cols = col ? new Float32Array(nv * 3) : null, idx = new Uint32Array(ni);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let o = 0, t = 0;
  for (const { geo, m, mat } of prims) {
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const P = geo.getAttribute('position'), N = geo.getAttribute('normal'), U = geo.getAttribute('uv'), C = geo.getAttribute('color'), flip = m.determinant() < 0, rep = mat.map?.repeat, off = mat.map?.offset;
    nm.getNormalMatrix(m);
    for (let i = 0; i < P.count; i++) {
      nonzero(P, i, v).applyMatrix4(m).toArray(pos, (o + i) * 3);
      nonzero(N, i, v).applyMatrix3(nm).normalize();
      if (!(v.lengthSq() > 0.5)) v.set(0, 1, 0);
      v.toArray(nor, (o + i) * 3);
      if (uvs && U) (uvs[(o + i) * 2] = U.getX(i) * (rep?.x ?? 1) + (off?.x ?? 0)), (uvs[(o + i) * 2 + 1] = U.getY(i) * (rep?.y ?? 1) + (off?.y ?? 0));
      if (cols) C ? (cols[(o + i) * 3] = C.getX(i), cols[(o + i) * 3 + 1] = C.getY(i), cols[(o + i) * 3 + 2] = C.getZ(i)) : cols.fill(1, (o + i) * 3, (o + i) * 3 + 3);
    }
    const n = geo.index?.count ?? P.count;
    for (let i = 0; i < n; i += 3) {
      const a = geo.index ? [geo.index.getX(i), geo.index.getX(i + 1), geo.index.getX(i + 2)] : [i, i + 1, i + 2];
      if (flip) [a[1], a[2]] = [a[2], a[1]];
      for (const q of a) idx[t++] = q + o;
    }
    o += P.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (uvs) g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (cols) g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return weld(g);
}

/** Shares equal corners and drops triangles without area. */
export function weld(g: THREE.BufferGeometry) {
  const w = mergeVertices(g, 1e-4), I = w.index!.array, P = w.getAttribute('position'), keep: number[] = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < I.length; i += 3) {
    if (I[i] === I[i + 1] || I[i + 1] === I[i + 2] || I[i] === I[i + 2]) continue;
    nonzero(P, I[i], a), nonzero(P, I[i + 1], b).sub(a), nonzero(P, I[i + 2], c).sub(a);
    if (b.cross(c).lengthSq() < 1e-16) continue;
    keep.push(I[i], I[i + 1], I[i + 2]);
  }
  const out = compact(w, keep);
  return out;
}

/** Only the corners that are still used. */
export function compact(g: THREE.BufferGeometry, idx: number[]) {
  const map = new Int32Array(g.getAttribute('position').count).fill(-1), from: number[] = [];
  const out = idx.map((i) => (map[i] < 0 ? ((map[i] = from.length), from.push(i), map[i]) : map[i]));
  const q = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) {
    const n = a.itemSize, arr = name === 'skinIndex' ? new Uint8Array(from.length * n) : new Float32Array(from.length * n);
    from.forEach((i, k) => { for (let c = 0; c < n; c++) arr[k * n + c] = a.getComponent(i, c); });
    q.setAttribute(name, new THREE.BufferAttribute(arr, n));
  }
  q.setIndex(new THREE.BufferAttribute(from.length > 65535 ? new Uint32Array(out) : new Uint16Array(out), 1));
  return q;
}

/** Splits a vertex-coloured mesh into one piece per flat colour; null if it is shaded instead. */
function byColour(geo: THREE.BufferGeometry, most = 48) {
  const C = geo.getAttribute('color'), P = geo.getAttribute('position'), n = geo.index?.count ?? P.count, bins = new Map<string, { c: THREE.Color; idx: number[] }>();
  if (!C) return null;
  for (let i = 0; i < n; i += 3) {
    const q = [0, 1, 2].map((k) => (geo.index ? geo.index.getX(i + k) : i + k)), c = [C.getX(q[0]), C.getY(q[0]), C.getZ(q[0])];
    if (q.some((v) => Math.abs(C.getX(v) - c[0]) + Math.abs(C.getY(v) - c[1]) + Math.abs(C.getZ(v) - c[2]) > 0.004)) return null;
    const col = new THREE.Color(...c), k = String(col.getHex());
    let b = bins.get(k);
    if (!b) bins.set(k, (b = { c: col, idx: [] }));
    if (bins.size > most) return null;
    b.idx.push(...q);
  }
  return [...bins.values()].map((b) => ({ c: b.c, geo: compact(geo, b.idx) }));
}

/** Everything drawn under `o` (parts in `keep` apart, which come back as children), with plain materials. */
export async function tidy(o: THREE.Object3D, opt: Opts, name = o.name): Promise<THREE.Object3D> {
  o.updateWorldMatrix(true, true);
  const prims: Prim[] = [], kids: [THREE.Object3D, THREE.Matrix4][] = [], inv = o.matrixWorld.clone().invert();
  const visit = async (q: THREE.Object3D) => {
    if (q !== o && opt.keep.has(q)) return void kids.push([q, inv.clone().multiply(q.matrixWorld)]);
    if (!q.visible || opt.drop?.(q)) return;
    const mesh = q as THREE.Mesh;
    if (mesh.isMesh && q.layers.test(new THREE.Layers()) && q.name !== 'shadow-shell' && q.name !== 'contact-shadow') {
      const base = inv.clone().multiply(q.matrixWorld), im = q as THREE.InstancedMesh, mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const pieces = Array.isArray(mesh.material) && mesh.geometry.groups.length
        ? mesh.geometry.groups.map((g) => ({ mat: mats[g.materialIndex ?? 0], geo: compact(mesh.geometry, Array.from({ length: g.count }, (_, i) => (mesh.geometry.index ? mesh.geometry.index.getX(g.start + i) : g.start + i))) }))
        : [{ mat: mats[0], geo: mesh.geometry }];
      for (const { mat, geo: smooth } of pieces) {
        let geo = smooth;
        if ((mat as THREE.MeshStandardMaterial).flatShading) (geo = smooth.index ? smooth.toNonIndexed() : smooth.clone()).computeVertexNormals();
        const b = mat as THREE.MeshBasicMaterial;
        // Painted shadows and light pools.
        if (b.isMeshBasicMaterial && b.transparent) continue;
        const size = opt.bake?.get(mat), label = opt.names?.get(mat);
        const put = (g: THREE.BufferGeometry, m: THREE.MeshPhysicalMaterial) => {
          if (im.isInstancedMesh) {
            const at = new THREE.Matrix4(), tint = new THREE.Color();
            for (let i = 0; i < im.count; i++) {
              im.getMatrixAt(i, at);
              if (Math.abs(at.determinant()) < 1e-12) continue;
              const mm = im.instanceColor ? (im.getColorAt(i, tint), plain(mat, label, { color: tint.clone().multiply((mat as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1)) })) : m;
              prims.push({ geo: g, mat: mm, m: base.clone().multiply(at) });
            }
          } else prims.push({ geo: g, mat: m, m: base });
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const node = (mat as any).colorNode;
        if (size && node) {
          const g = unwrap(geo, size), map = await paintDown(opt.renderer, g, node, (mat as THREE.MeshStandardMaterial).color, size);
          if (map instanceof THREE.Color) { put(geo, plain(mat, label ?? 'paint', { color: map })); continue; }
          g.setAttribute('uv', g.getAttribute('uv2'));
          put(g, plain(mat, label ?? 'paint', { color: new THREE.Color(1, 1, 1), map }));
        } else if ((mat as THREE.MeshStandardMaterial).vertexColors && !(mat as THREE.MeshStandardMaterial).map) {
          const own = (mat as THREE.MeshStandardMaterial).color, split = byColour(geo);
          if (split) for (const s of split) put(s.geo, plain(mat, label, { color: s.c.clone().multiply(own ?? new THREE.Color(1, 1, 1)) }));
          else put(geo, plain(mat, label ?? 'shaded', { shaded: true }));
        } else {
          put(geo, plain(mat, label, { shaded: (mat as THREE.MeshStandardMaterial).vertexColors }));
        }
      }
    }
    for (const c of q.children) await visit(c);
  };
  await visit(o);
  const out = assemble(prims, name);
  for (const [q, m] of kids) {
    const c = await tidy(q, opt, opt.keep.get(q)!);
    // (`c` may already be mirrored, see below.)
    c.applyMatrix4(m);
    out.add(c);
  }
  return out;
}

/**
 * Splits a mesh into the part whose mirror image is also there (its left side is kept) and the rest. A car
 * is nearly all mirrored, so sharing one side halves its file without giving up any detail.
 */
function halves(g: THREE.BufferGeometry): [THREE.BufferGeometry | null, THREE.BufferGeometry | null] {
  const P = g.getAttribute('position'), I = g.index!.array, left = new Map<string, number[]>(), rest: number[] = [], half: number[] = [], right: [string, number][] = [];
  for (let i = 0; i < I.length; i += 3) {
    const c = [0, 1, 2].map((k) => P.getComponent(I[i], k) + P.getComponent(I[i + 1], k) + P.getComponent(I[i + 2], k)), k = `${Math.round(Math.abs(c[0]) * 4e3)},${Math.round(c[1] * 4e3)},${Math.round(c[2] * 4e3)}`;
    if (c[0] > 1e-3) (left.get(k) ?? left.set(k, []).get(k)!).push(i);
    else if (c[0] < -1e-3) right.push([k, i]);
    else rest.push(I[i], I[i + 1], I[i + 2]);
  }
  for (const [k, i] of right) {
    const j = left.get(k)?.pop();
    if (j === undefined) rest.push(I[i], I[i + 1], I[i + 2]);
    else half.push(I[j], I[j + 1], I[j + 2]);
  }
  for (const l of left.values()) for (const i of l) rest.push(I[i], I[i + 1], I[i + 2]);
  return [half.length ? compact(g, half) : null, rest.length ? compact(g, rest) : null];
}

const made = new Map<string, THREE.BufferGeometry>();
/** Meshes for a list of pieces: one with every plain material, and one for each textured or shaded one. */
export function assemble(prims: Prim[], name: string): THREE.Object3D {
  const out = new THREE.Group();
  out.name = name;
  if (!prims.length) return out;
  // A right-hand wheel is a left-hand one mirrored: keep it that way and the two share their geometry.
  const mirror = prims.every((p) => p.m.determinant() < 0);
  if (mirror) {
    const S = new THREE.Matrix4().makeScale(-1, 1, 1);
    prims = prims.map((p) => ({ ...p, m: S.clone().multiply(p.m) }));
    out.scale.x = -1;
  }
  const sets = new Map<string, Prim[]>();
  for (const p of prims) {
    const k = p.mat.map || p.mat.normalMap ? p.mat.uuid : p.mat.vertexColors ? 'shaded' : 'plain';
    let l = sets.get(k);
    if (!l) sets.set(k, (l = []));
    l.push(p);
  }
  for (const [k, list] of [...sets].sort((a, b) => (a[0] === 'plain' ? -1 : b[0] === 'plain' ? 1 : 0))) {
    const bins = new Map<THREE.MeshPhysicalMaterial, Prim[]>();
    for (const p of list) (bins.get(p.mat) ?? bins.set(p.mat, []).get(p.mat)!).push(p);
    let mats = [...bins.keys()];
    const key = JSON.stringify(list.map((p) => [p.geo.uuid, p.mat.uuid, p.m.elements.map((e) => Math.round(e * 1e4))]));
    let geo = made.get(key);
    if (!geo) {
      const m0 = mats[0], joined = mats.map((m) => join(bins.get(m)!, !!(m0.map || m0.normalMap), k !== 'plain' && m0.vertexColors)), parts = joined.filter((g) => g.index!.count);
      mats = mats.filter((_, i) => joined[i].index!.count);
      if (!parts.length) continue;
      if (k === 'plain' && parts.reduce((a, p) => a + p.index!.count / 3, 0) > 15000) {
        const cut = parts.map(halves);
        for (const [side, at] of [['half_l', 0], ['mesh', 1]] as const) {
          const l = cut.map((c, i) => [c[at], mats[i]] as const).filter((c): c is [THREE.BufferGeometry, THREE.MeshPhysicalMaterial] => !!c[0]);
          if (!l.length) continue;
          const g = stack(l.map((c) => c[0])), mesh = new THREE.Mesh(g, l.map((c) => c[1]));
          mesh.name = `${name}_${side}`;
          out.add(mesh);
          if (at) continue;
          const twin = new THREE.Mesh(g, mesh.material);
          twin.name = `${name}_half_r`;
          twin.scale.x = -1;
          out.add(twin);
        }
        continue;
      }
      geo = parts.length === 1 ? parts[0] : stack(parts);
      made.set(key, geo);
    }
    mats.forEach((m) => shrinkMaps(m));
    const mesh = new THREE.Mesh(geo, geo.groups.length ? mats : mats[0]);
    mesh.name = k === 'plain' || sets.size === 1 ? `${name}_mesh` : `${name}_${k === 'shaded' ? k : mats[0].name}`;
    out.add(mesh);
  }
  return out;
}

function stack(parts: THREE.BufferGeometry[]) {
  const g = new THREE.BufferGeometry();
  for (const n of Object.keys(parts[0].attributes)) {
    const size = parts[0].getAttribute(n).itemSize, arr = new Float32Array(parts.reduce((a, p) => a + p.getAttribute(n).count * size, 0));
    let o = 0;
    for (const p of parts) arr.set(p.getAttribute(n).array as Float32Array, o), (o += p.getAttribute(n).count * size);
    g.setAttribute(n, new THREE.BufferAttribute(arr, size));
  }
  const idx: number[] = [];
  let base = 0;
  parts.forEach((p, i) => {
    g.addGroup(idx.length, p.index!.count, i);
    for (const v of p.index!.array) idx.push(v + base);
    base += p.getAttribute('position').count;
  });
  g.setIndex(base > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  return g;
}

/** Makes the file smaller without changing the model: equal buffers (four wheels) are stored once, colours take 16 bits. */
export function pack(root: THREE.Object3D) {
  const seen = new Map<string, THREE.BufferAttribute>();
  const once = (a: THREE.BufferAttribute) => {
    const b = new Uint32Array(a.array.buffer.slice(a.array.byteOffset, a.array.byteOffset + (a.array.byteLength & ~3)));
    let h = 2166136261, g = 5381;
    for (const v of b) (h = Math.imul(h ^ v, 16777619)), (g = (Math.imul(g, 33) + v) | 0);
    const k = `${a.itemSize}:${a.normalized}:${a.array.constructor.name}:${a.array.byteLength}:${h}:${g}:${a.array[a.array.length - 1]}`;
    if (!seen.has(k)) seen.set(k, a);
    return seen.get(k)!;
  };
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry;
    if (!g) return;
    const c = g.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (c && c.array instanceof Float32Array && c.array.every((v) => v >= 0 && v <= 1)) g.setAttribute('color', new THREE.BufferAttribute(Uint16Array.from(c.array, (v) => Math.round(v * 65535)), c.itemSize, true));
    for (const [n, a] of Object.entries(g.attributes)) if (!(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) g.setAttribute(n, once(a as THREE.BufferAttribute));
    if (g.index) g.setIndex(once(g.index));
  });
}
