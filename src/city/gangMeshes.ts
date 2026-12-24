import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** What the gang's car carries (see Gangs.ts). The men themselves are in people.ts. */

type P3 = [number, number, number];

function colored(g: THREE.BufferGeometry, hex: number) {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
  const n = geo.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  geo.deleteAttribute('uv');
  return geo;
}
const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts)!;
const box = (w: number, h: number, l: number, x: number, y: number, z: number, c: number, rx = 0, rz = 0) =>
  colored(new THREE.BoxGeometry(w, h, l).rotateX(rx).rotateZ(rz).translate(x, y, z), c);
const ball = (rx: number, ry: number, rz: number, x: number, y: number, z: number, c: number, seg = 10) =>
  colored(new THREE.SphereGeometry(1, seg, Math.max(4, seg - 3)).scale(rx, ry, rz).translate(x, y, z), c);
/** Tapered rod from a to b. */
function rod(a: P3, b: P3, r1: number, r2: number, c: number, seg = 8) {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const g = new THREE.CylinderGeometry(r2, r1, va.distanceTo(vb), seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize()));
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return colored(g, c);
}
/** What makes a stock black SUV a gang's: a steel bull bar, a roof rack of spot lamps, side steps. In ground coordinates (y = 0 at the road). */
export function buildSuvExtras(L: number, W: number, H: number) {
  const front = L / 2 + 0.07, w = W / 2;
  const steel = merge([
    rod([-w * 0.62, 0.92, front], [w * 0.62, 0.92, front], 0.034, 0.034, 0xffffff, 10),
    rod([-w * 0.8, 0.58, front - 0.04], [w * 0.8, 0.58, front - 0.04], 0.034, 0.034, 0xffffff, 10),
    ...[1, -1].flatMap((s) => [
      rod([s * w * 0.62, 0.92, front], [s * w * 0.8, 0.58, front - 0.04], 0.034, 0.034, 0xffffff, 10),
      rod([s * w * 0.3, 0.38, front - 0.03], [s * w * 0.3, 0.94, front], 0.03, 0.03, 0xffffff, 10),
      ball(0.036, 0.036, 0.036, s * w * 0.62, 0.92, front, 0xffffff, 8),
      rod([s * (w + 0.03), 0.36, 0.95], [s * (w + 0.03), 0.36, -0.95], 0.035, 0.035, 0xffffff, 8),
    ]),
  ]);
  const roofZ = -0.05;
  const rack = merge([
    box(W * 0.66, 0.05, 0.07, 0, H + 0.03, roofZ, 0x101114),
    ...[-0.42, -0.14, 0.14, 0.42].map((x) => colored(new THREE.CylinderGeometry(0.085, 0.07, 0.09, 14).rotateX(Math.PI / 2).translate(x, H + 0.1, roofZ), 0x101114)),
  ]);
  const lamps = merge([-0.42, -0.14, 0.14, 0.42].map((x) => colored(new THREE.CylinderGeometry(0.073, 0.073, 0.012, 14).rotateX(Math.PI / 2).translate(x, H + 0.1, roofZ + 0.048), 0xffffff)));
  return { steel, rack, lamps };
}
