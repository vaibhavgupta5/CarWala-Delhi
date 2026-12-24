import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { belly, farCar } from '../cars/baked';
import { carById } from '../cars/catalog';

/**
 * What traffic is made of (sizes and paints), a real car at traffic detail for rivals and online cars
 * far away, and the colours people wear. The traffic's own models are in vehicles.ts and animals.ts.
 * Local frame: +z forward, +x left, y = 0 at the ground.
 */

type Col = number | [number, number, number];

function colored(g: THREE.BufferGeometry, c: Col) {
  const geo = g.index ? g.toNonIndexed() : g;
  const col = new THREE.Color();
  if (typeof c === 'number') col.setHex(c, THREE.SRGBColorSpace);
  else col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([col.r, col.g, col.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  geo.deleteAttribute('uv');
  return geo;
}

const box = (w: number, h: number, l: number, x: number, y: number, z: number, c: Col = 0xffffff) =>
  colored(new THREE.BoxGeometry(w, h, l).translate(x, y, z), c);
const cyl = (r: number, len: number, x: number, y: number, z: number, c: Col, axis: 'x' | 'y' | 'z' = 'x', seg = 10) => {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  return colored(g.translate(x, y, z), c);
};
/** Merged parts; each keeps its own normals (smooth lofts stay smooth, boxes stay crisp). */
const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts)!;

const TYRE = 0x161616;

/** Coarse body regions as traffic wears them. */
const REGION: Record<string, number> = { dark: 0x141517, glass: 0x182028, lamp: 0xf3f1ea, tail: 0xa3101a, amber: 0xc97018, chrome: 0xa9aeb3 };

/** Traffic car from a real car's coarse body (see cars/baked.ts), with simple wheels and plates. */
export function realCar(id: string): Pick<NpcKind, 'tinted' | 'fixed' | 'half'> | null {
  const b = farCar(id), def = carById(id);
  if (!b) return null;
  const M = b.meta, paint: THREE.BufferGeometry[] = [], fixed: THREE.BufferGeometry[] = [];
  for (const g of b.groups)
    for (const sx of g.single ? [1] : [1, -1]) {
      const n = g.pos.length, pos = new Float32Array(n), nor = new Float32Array(n), idx = new Uint16Array(g.idx.length);
      for (let i = 0; i < n; i += 3) {
        pos[i] = g.pos[i] * sx;
        pos[i + 1] = g.pos[i + 1];
        pos[i + 2] = g.pos[i + 2] + M.L / 2 - M.fo;
        nor[i] = g.nor[i] * sx;
        nor[i + 1] = g.nor[i + 1];
        nor[i + 2] = g.nor[i + 2];
      }
      for (let i = 0; i < idx.length; i += 3) {
        idx[i] = g.idx[i];
        idx[i + 1] = g.idx[i + (sx > 0 ? 1 : 2)];
        idx[i + 2] = g.idx[i + (sx > 0 ? 2 : 1)];
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((n / 3) * 2), 2));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      (g.m === 'paint' ? paint : fixed).push(colored(geo, g.m === 'paint' ? 0xffffff : (REGION[g.m] ?? REGION.dark)));
    }
  {
    // Closed underneath, or its shadow would have holes.
    const p = belly(b.groups.filter((g) => !g.single).map((g) => g.pos), 0.3).map((v, i) => (i % 3 === 2 ? v + M.L / 2 - M.fo : v)), geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? -1 : 0)), 3));
    fixed.push(colored(geo, REGION.dark));
  }
  const r = def.wheelRadius, z0 = M.L / 2 - M.fo;
  for (const x of [def.track / 2, -def.track / 2])
    for (const z of [z0, z0 - M.wb]) {
      const s = Math.sign(x);
      fixed.push(cyl(r, M.wheel.width, x, r, z, TYRE, 'x', 16), cyl(r * M.wheel.rim, 0.02, x + (s * M.wheel.width) / 2, r, z, 0x7f8489, 'x', 14), cyl(r * M.wheel.rim * 0.86, 0.022, x + (s * M.wheel.width) / 2, r, z, 0x3a3d40, 'x', 14));
      // Spokes.
      for (let k = 0; k < 5; k++) fixed.push(colored(new THREE.BoxGeometry(0.02, r * M.wheel.rim * 0.9, r * 0.14).translate(0, r * M.wheel.rim * 0.45, 0).rotateX((k / 5) * Math.PI * 2).translate(x + s * (M.wheel.width / 2 + 0.006), r, z), M.wheel.colour ?? 0xa4a8ac));
    }
  for (const [k, sg] of [['front', 1], ['rear', -1]] as const) {
    const p = M.plates[k];
    if (p) fixed.push(box(p.w, p.h, 0.015, 0, p.p[1], M.L / 2 - p.p[2] + sg * 0.008, 0xf0f0ea));
  }
  return { tinted: merge(paint), fixed: merge(fixed), half: [M.W / 2, M.H / 2, M.L / 2] };
}

export interface NpcKind {
  name: string;
  tinted: THREE.BufferGeometry;
  fixed: THREE.BufferGeometry;
  /** Half extents for the physics box. */
  half: [number, number, number];
  colors: number[];
}

/** Half extents (m) of each kind's physics box, and the paints it comes in. The models are baked (src/city/vehicles.ts), animals are in animals.ts. */
export function buildKinds(): Record<string, { half: [number, number, number]; colors: number[] }> {
  const CAR_COLORS = [0xf2f2ee, 0xe6e6e2, 0xbfc3c6, 0x8f959a, 0x2b2d30, 0x8b0f1a, 0x0b3d91, 0x9a7d55, 0xd9d4c7, 0x4a5a4a, 0xc0a060];
  // The real cars' published sizes, or these when their files haven't loaded.
  const car = (id: string, W: number, H: number, L: number): [number, number, number] => {
    const m = farCar(id)?.meta;
    return m ? [m.W / 2, m.H / 2, m.L / 2] : [W / 2, H / 2, L / 2];
  };
  const dzire = car('dzire', 1.735, 1.525, 3.995);
  return {
    car: { half: dzire, colors: CAR_COLORS },
    taxi: { half: dzire, colors: [0xf2c200] },
    hatch: { half: car('wagonr', 1.62, 1.675, 3.655), colors: [0xf2f2ee, 0xc8102e, 0x9aa0a6, 0x2a8fd1, 0xe36b1a, 0x2b2d30, 0xd9d4c7] },
    suv: { half: car('creta', 1.79, 1.635, 4.33), colors: [0xf2f2ee, 0x2b2d30, 0x8f959a, 0x5a1a1a, 0x3e4a3a, 0xbfc3c6] },
    mpv: { half: car('ertiga', 1.83, 1.795, 4.735), colors: [0xf2f2ee, 0xbfc3c6, 0x8f959a, 0x2b2d30, 0x9a7d55] },
    van: { half: car('dabba', 1.41, 1.64, 3.37), colors: [0xf4f4f2, 0xf4f4f2, 0xe8e6de, 0x9aa0a6, 0x8b0f1a, 0x2a5aa0] },
    auto: { half: [0.65, 0.86, 1.32], colors: [0x2f8a3a, 0x3a9a40, 0x2a7a34, 0x1f7a3a] },
    erick: { half: [0.55, 0.95, 1.35], colors: [0x1f6fb0, 0x2e7d32, 0x7a1c1c, 0xc8a200, 0x5e2b7e, 0xb5201c] },
    // Delhi's city buses: green, red, orange.
    bus: { half: [1.25, 1.6, 5.95], colors: [0x2a9a48, 0x2a9a48, 0xc62828, 0xd9601e] },
    tempo: { half: [0.78, 0.95, 1.9], colors: [0xf4f4f2, 0x1f6fb0, 0xc8a200, 0x2e7d32] },
    bike: { half: [0.35, 0.8, 0.95], colors: [0x111111, 0xb3121f, 0x0b3d91, 0x9aa0a6, 0x1d1f22] },
    cyclerick: { half: [0.55, 0.9, 1.1], colors: [0x1f6fb0, 0xc62828, 0x2e7d32, 0x5e2b7e] },
    // (Of the vegetable cart: the crate of tomatoes, or whatever is in season.)
    thela: { half: [0.6, 1.0, 1.32], colors: [0xd23a2a, 0xe8641c, 0x7a2a5a, 0xc8202a, 0x9fc23a] },
    chaat: { half: [0.65, 0.9, 0.72], colors: [0x1f6fb0, 0xd62828, 0x2e7d32, 0xf2b01c] },
  };
}

/** Skin tones of people on foot (drawn by people.ts). */
export const SKIN_TONES = [0xf0c9a0, 0xe0b088, 0xc99670, 0xb07a55, 0x9a6845, 0x7d5236, 0x6a4430];

/** Turban colours: navy, saffron, white, black, maroon, pink, sky. */
export const TURBANS = [0x1c2a5a, 0xf08a1c, 0xf4f4f2, 0x15161a, 0x7a1c2a, 0xe36b9a, 0x6fa8dc];

/** Saree colours: deep jewel tones and bright cottons. */
export const SAREES = [0xc2185b, 0xe65100, 0xf9a825, 0x2e7d32, 0x1565c0, 0x6a1b9a, 0xad1457, 0x00838f, 0xd84315, 0x8e2a3a, 0x3f6f3a, 0xe8d8b8];
/** School uniforms: white or pale-blue shirts over navy, grey or khaki. */
export const SCHOOL_TOPS = [0xf6f6f2, 0xdbe8f5, 0xf6f6f2];
export const SCHOOL_BOTTOMS = [0x1f2d4f, 0x5a5f66, 0x8a7a55];
export const CLOTHES = [0xf4e9d8, 0xd9e6f2, 0xf2d0dc, 0x6d2d5e, 0xe0a030, 0xe8e2d0, 0xf4f4f2, 0x1f6fb0, 0xc62828, 0x2e7d32, 0xf08a1c, 0x8c2a6a, 0xd6b25a, 0x4a4a4a, 0x7fb3d5, 0xe36b9a, 0x9a7d55, 0x203a63];
export const TROUSERS = [0x2f3a4f, 0x2d3440, 0x1d1f22, 0x4a4033, 0xe8e2d0, 0x3b4a5a, 0x5a4a3a];
