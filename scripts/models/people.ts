/** A person with a real skeleton: the game bends them in a shader (src/city/people.ts); here the same weights become bones. */
import * as THREE from 'three/webgpu';
import { compact } from './tidy';

interface Baked { types: { name: string; shoulder: [number, number]; geo: THREE.BufferGeometry[] }[] }
export const SLOTS = ['skin', 'top', 'bottom', 'hair', 'accent', 'shoes', 'details'];
const BONES: [string, string | null, (sx: number, sy: number) => [number, number, number]][] = [
  ['hips', null, () => [0, 0.86, 0]],
  ['spine', 'hips', () => [0, 1, 0]],
  ['head', 'spine', () => [0, 1.47, 0]],
  ...([['l', 1], ['r', -1]] as const).flatMap(([s, k]): [string, string | null, (sx: number, sy: number) => [number, number, number]][] => [
    [`upper_leg_${s}`, 'hips', () => [k * 0.09, 0.86, 0]],
    [`lower_leg_${s}`, `upper_leg_${s}`, () => [k * 0.09, 0.44, 0]],
    [`foot_${s}`, `lower_leg_${s}`, () => [k * 0.09, 0.075, -0.012]],
    [`upper_arm_${s}`, 'spine', (x, y) => [k * x, y, 0]],
    [`lower_arm_${s}`, `upper_arm_${s}`, (x, y) => [k * x, y - 0.3, 0]],
  ]),
];

export function person(b: Baked, type: string, tints: number[], features: number, name: string) {
  const T = b.types.find((t) => t.name === type)!, src = T.geo[0], [sx, sy] = T.shoulder;
  const at = new Map<string, THREE.Vector3>(), bones = new Map<string, THREE.Bone>();
  for (const [n, up, f] of BONES) {
    const p = new THREE.Vector3(...f(sx, sy)), q = new THREE.Bone();
    q.name = n;
    at.set(n, p);
    bones.set(n, q);
    if (up) (q.position.copy(p).sub(at.get(up)!), bones.get(up)!.add(q));
    else q.position.copy(p);
  }
  const order = [...bones.keys()], id = (n: string) => order.indexOf(n);
  const A = (n: string) => src.getAttribute(n), P = A('position'), N = A('normal'), R = A('rig'), C = A('paint'), X = A('extra'), n = P.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), si = new Uint8Array(n * 4), sw = new Float32Array(n * 4);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const limb = Math.round(R.getX(i) * 255), s = R.getY(i), w1 = R.getZ(i), w2 = R.getW(i), stoop = X.getX(i), foot = X.getY(i);
    // A stick or lathi stands beside the right fist.
    const pole = limb === 4;
    v.fromBufferAttribute(P as THREE.BufferAttribute, i);
    if (pole) v.add(new THREE.Vector3(-sx, sy - 0.61, 0.012));
    v.toArray(pos, i * 3);
    v.fromBufferAttribute(N as THREE.BufferAttribute, i).normalize().toArray(nor, i * 3);
    for (let c = 0; c < 3; c++) col[i * 3 + c] = Math.pow(C.getComponent(i, c), 2.2);
    const w = new Map<number, number>(), add = (bone: string, k: number) => k > 0 && w.set(id(bone), (w.get(id(bone)) ?? 0) + k);
    const trunk = limb === 0 || limb === 3 ? 'hips' : 'spine';
    if (pole) add('lower_arm_r', 1);
    else if (limb === 2) (add('head', w1), add('spine', 1 - w1));
    else {
      const [up, low] = limb === 1 ? ['upper_arm', 'lower_arm'] : ['upper_leg', 'lower_leg'];
      // Above the waist the trunk belongs to the spine, below it to the hips.
      const rest = 1 - w1, sp = trunk === 'spine' ? 1 : THREE.MathUtils.clamp(stoop, 0, 1);
      add('spine', rest * sp);
      add('hips', rest * (1 - sp));
      for (const [q, k] of [['l', s], ['r', 1 - s]] as const) {
        add(`${up}_${q}`, w1 * (1 - w2) * k);
        const f = limb === 0 ? foot : 0;
        add(`${low}_${q}`, w1 * w2 * (1 - f) * k);
        if (f) add(`foot_${q}`, w1 * w2 * f * k);
      }
    }
    const top = [...w].sort((a, c) => c[1] - a[1]).slice(0, 4), sum = top.reduce((a, q) => a + q[1], 0) || 1;
    top.forEach(([bone, k], j) => ((si[i * 4 + j] = bone), (sw[i * 4 + j] = k / sum)));
  }
  const full = new THREE.BufferGeometry();
  for (const [k, a, s] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 3], ['skinWeight', sw, 4]] as const) full.setAttribute(k, new THREE.BufferAttribute(a, s));
  full.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  // Triangles by what they are made of, without the things this person doesn't carry.
  const bins: number[][] = SLOTS.map(() => []), rough = SLOTS.map(() => [0, 0]);
  const I = src.index!;
  for (let i = 0; i < I.count; i += 3) {
    const q = [I.getX(i), I.getX(i + 1), I.getX(i + 2)], part = Math.round(X.getW(q[0]) * 255);
    if (part && !((features >> (part - 1)) & 1)) continue;
    const slot = Math.min(6, Math.round(C.getW(q[0]) * 255));
    bins[slot].push(...q);
    (rough[slot][0] += X.getZ(q[0])), rough[slot][1]++;
  }
  const mats: THREE.MeshStandardMaterial[] = [], flat = bins.flat(), geo = compact(full, flat);
  let o = 0;
  bins.forEach((l, slot) => {
    if (!l.length) return;
    geo.addGroup(o, l.length, mats.length);
    o += l.length;
    const m = new THREE.MeshStandardMaterial({ color: slot < 6 ? tints[slot] : 0xffffff, vertexColors: true, roughness: Math.round((rough[slot][0] / rough[slot][1]) * 100) / 100, metalness: 0 });
    m.name = SLOTS[slot];
    mats.push(m);
  });
  const mesh = new THREE.SkinnedMesh(geo, mats), root = new THREE.Group();
  root.name = name;
  mesh.name = `${name}_mesh`;
  root.add(bones.get('hips')!, mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([...bones.values()]), new THREE.Matrix4());
  return root;
}
