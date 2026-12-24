/**
 * Turns colours worked out in a shader (camouflage, liveries, animal coats) into a plain texture:
 * unwraps the mesh into flat charts, draws it laid out flat with the shader's colour, reads that back.
 */
import * as THREE from 'three/webgpu';
import { attribute, vec4 } from 'three/tsl';

/** Unwraps by facing direction; returns the mesh with every chart's corners split and `uv2` in 0..1. */
export function unwrap(src: THREE.BufferGeometry, size: number, pad = 3) {
  const P = src.getAttribute('position'), idx = src.index ? Array.from(src.index.array) : Array.from({ length: P.count }, (_, i) => i), nt = idx.length / 3;
  // Weld by position so that neighbours are found across split normals.
  const ids = new Map<string, number>(), at = new Int32Array(P.count);
  for (let i = 0; i < P.count; i++) {
    const k = `${Math.round(P.getX(i) * 5e3)},${Math.round(P.getY(i) * 5e3)},${Math.round(P.getZ(i) * 5e3)}`;
    let v = ids.get(k);
    if (v === undefined) ids.set(k, (v = ids.size));
    at[i] = v;
  }
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), face = new Int8Array(nt);
  for (let t = 0; t < nt; t++) {
    A.fromBufferAttribute(P, idx[t * 3]); B.fromBufferAttribute(P, idx[t * 3 + 1]).sub(A); C.fromBufferAttribute(P, idx[t * 3 + 2]).sub(A);
    const n = B.cross(C), a = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)], k = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2;
    face[t] = k * 2 + (n.getComponent(k) < 0 ? 1 : 0);
  }
  const up = Int32Array.from({ length: nt }, (_, i) => i), find = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const edges = new Map<string, number>();
  for (let t = 0; t < nt; t++)
    for (let e = 0; e < 3; e++) {
      const a = at[idx[t * 3 + e]], b = at[idx[t * 3 + ((e + 1) % 3)]], k = `${a < b ? a : b}|${a < b ? b : a}|${face[t]}`, o = edges.get(k);
      if (o === undefined) edges.set(k, t);
      else up[find(t)] = find(o);
    }
  const charts = new Map<number, { t: number[]; u0: number; v0: number; u1: number; v1: number; x: number; y: number }>();
  const flat = (i: number, f: number): [number, number] => (f >> 1 === 0 ? [P.getZ(i), P.getY(i)] : f >> 1 === 1 ? [P.getX(i), P.getZ(i)] : [P.getX(i), P.getY(i)]);
  for (let t = 0; t < nt; t++) {
    const r = find(t);
    let c = charts.get(r);
    if (!c) charts.set(r, (c = { t: [], u0: Infinity, v0: Infinity, u1: -Infinity, v1: -Infinity, x: 0, y: 0 }));
    c.t.push(t);
    for (let e = 0; e < 3; e++) {
      const [u, v] = flat(idx[t * 3 + e], face[t]);
      c.u0 = Math.min(c.u0, u); c.u1 = Math.max(c.u1, u); c.v0 = Math.min(c.v0, v); c.v1 = Math.max(c.v1, v);
    }
  }
  const list = [...charts.values()].sort((a, b) => b.v1 - b.v0 - (a.v1 - a.v0));
  // The largest scale at which everything fits, on shelves.
  const fits = (s: number) => {
    let x = 0, y = 0, h = 0;
    for (const c of list) {
      const w = Math.ceil((c.u1 - c.u0) * s) + 1 + pad * 2, q = Math.ceil((c.v1 - c.v0) * s) + 1 + pad * 2;
      if (w > size) return false;
      if (x + w > size) (x = 0), (y += h), (h = 0);
      if (y + q > size) return false;
      (c.x = x + pad), (c.y = y + pad), (x += w), (h = Math.max(h, q));
    }
    return true;
  };
  let lo = 0, hi = 4000;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (fits(m)) lo = m;
    else hi = m;
  }
  if (!lo || !fits(lo)) throw new Error(`${list.length} charts do not fit in ${size}`);
  const from: number[] = [], uv: number[] = [], out: number[] = [];
  list.forEach((c) => {
    const seen = new Map<number, number>();
    for (const t of c.t)
      for (let e = 0; e < 3; e++) {
        const i = idx[t * 3 + e];
        let v = seen.get(i);
        if (v === undefined) {
          seen.set(i, (v = from.length));
          from.push(i);
          const [a, b] = flat(i, face[t]);
          uv.push((c.x + 0.5 + (a - c.u0) * lo) / size, (c.y + 0.5 + (b - c.v0) * lo) / size);
        }
        out.push(v);
      }
  });
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(src.attributes)) {
    const n = a.itemSize, arr = new Float32Array(from.length * n);
    from.forEach((i, k) => { for (let c = 0; c < n; c++) arr[k * n + c] = a.getComponent(i, c); });
    g.setAttribute(name, new THREE.BufferAttribute(arr, n));
  }
  g.setAttribute('uv2', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(out);
  return g;
}

/** Draws `node` (a colour, linear) over the unwrapped mesh and returns it as a picture (or as a colour, if it is the same everywhere). `tint`: an instance colour the node expects. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function paintDown(renderer: THREE.WebGPURenderer, g: THREE.BufferGeometry, node: any, color: THREE.Color, size: number, tint?: THREE.Color) {
  const m = new THREE.MeshBasicNodeMaterial({ color, side: THREE.DoubleSide, depthTest: false, fog: false });
  m.colorNode = vec4(node.xyz ?? node, 1);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  m.vertexNode = vec4((attribute('uv2', 'vec2') as any).mul(2).sub(1), 0, 1) as any;
  let mesh: THREE.Mesh;
  if (tint) {
    const im = new THREE.InstancedMesh(g, m, 1);
    im.setMatrixAt(0, new THREE.Matrix4());
    im.setColorAt(0, tint);
    mesh = im;
  } else mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(), rt = new THREE.RenderTarget(size, size, { type: THREE.FloatType, depthBuffer: false });
  scene.add(mesh);
  const was = renderer.toneMapping, clear = renderer.getClearColor(new THREE.Color() as never).clone(), alpha = renderer.getClearAlpha();
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(rt);
  await renderer.renderAsync(scene, cam);
  renderer.setRenderTarget(null);
  renderer.toneMapping = was;
  renderer.setClearColor(clear, alpha);
  const px = (await renderer.readRenderTargetPixelsAsync(rt, 0, 0, size, size)) as Float32Array;
  rt.dispose();
  // Bleed the colours out into the gaps between charts, then fill the rest with the average.
  let full = Uint8Array.from({ length: size * size }, (_, i) => (px[i * 4 + 3] > 0.5 ? 1 : 0));
  if (!full.some((v) => v)) throw new Error('nothing was painted');
  const mean = [0, 0, 0], lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  let n = 0;
  for (let i = 0; i < full.length; i++) if (full[i]) { n++; for (let c = 0; c < 3; c++) { const v = px[i * 4 + c]; (mean[c] += v), (lo[c] = Math.min(lo[c], v)), (hi[c] = Math.max(hi[c], v)); } }
  // One colour all over needs no picture.
  if (lo.every((v, c) => hi[c] - v < 0.004)) return new THREE.Color(mean[0] / n, mean[1] / n, mean[2] / n);
  for (let pass = 0; pass < 6; pass++) {
    const next = full.slice();
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        if (full[i]) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const X = x + dx, Y = y + dy, j = Y * size + X;
          if (X < 0 || Y < 0 || X >= size || Y >= size || !full[j]) continue;
          for (let c = 0; c < 3; c++) px[i * 4 + c] = px[j * 4 + c];
          next[i] = 1;
          break;
        }
      }
    full = next;
  }
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!, im = ctx.createImageData(size, size), srgb = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.min(1, v), 1 / 2.4) - 0.055);
  for (let i = 0; i < size * size; i++) {
    for (let k = 0; k < 3; k++) im.data[i * 4 + k] = srgb(Math.max(0, full[i] ? px[i * 4 + k] : mean[k] / n));
    im.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.mimeType = 'image/jpeg';
  return t;
}
