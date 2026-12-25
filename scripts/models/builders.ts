/** Each model from the game's own builders, ready to export. Runs in the browser (they paint their textures on canvases). */
import * as THREE from 'three/webgpu';
import { carById } from '../../src/cars/catalog';
import { defaultLook, shared, type BuiltCar, type CarLook } from '../../src/cars/CarModel';
import { loadCar } from '../../src/cars/baked';
import { buildReal } from '../../src/cars/realCar';
import { buildWheels } from '../../src/cars/wheels';
import { buildAuto } from '../../src/cars/models/auto';
import { buildBike } from '../../src/cars/models/bike';
import { buildF1 } from '../../src/cars/models/f1';
import { buildGunTruck } from '../../src/cars/models/gunTruck';
import { buildTank } from '../../src/cars/models/tank';
import { FACES, FEATURE, loadPeople } from '../../src/city/people';
import { animalMaterial, buildAnimals } from '../../src/city/animals';
import { PEDAL } from '../../src/city/vehicles';
import { buildKinds } from '../../src/city/meshes';
import { buildSuvExtras } from '../../src/city/gangMeshes';
import { createPropKit } from '../../src/world/delhi/props';
import { createMapMaterials, MAT } from '../../src/world/delhi/materials';
import { mainLivery, metroLivery, stillCar, type Livery, type TrainKind } from '../../src/world/delhi/trainModels';
import { MetroEntrances } from '../../src/world/delhi/StreetFeatures';
import { Boundary } from '../../src/world/delhi/Boundary';
import { Ramps } from '../../src/world/delhi/Ramps';
import { paintDown, unwrap } from './bake';
import { assemble, compact, forget, plain, tidy, type Prim } from './tidy';
import { person } from './people';

const WHEELS = ['fl', 'fr', 'rl', 'rr'];

// ---- Vehicles ----
function mountsOf(id: string) {
  const d = carById(id), t = d.track / 2, zf = d.wheelbase * d.frontBias, zr = zf - d.wheelbase, y = d.wheelRadius;
  return [[t, y, zf], [-t, y, zf], [t, y, zr], [-t, y, zr]] as [number, number, number][];
}
async function buildVehicle(id: string, over: Partial<CarLook> = {}): Promise<{ car: BuiltCar; more: [THREE.Object3D, string][] }> {
  const d = carById(id), look = { ...defaultLook(d), underglow: -1, ...over }, m = mountsOf(id), r = d.wheelRadius;
  if (id === 'tuktuk') return { car: buildAuto(d, look, m, r, 0), more: [] };
  if (id === 'bullet') return { car: buildBike(d, look, m, r, 0), more: [] };
  if (id === 'f1') return { car: buildF1(d, look, m, r, 0), more: [] };
  if (id === 'armado') { const g = buildGunTruck(d, look, m, r, 0); g.car.root.add(g.turret); return { car: g.car, more: [[g.turret, 'turret']] }; }
  if (id === 'arjun') { const g = buildTank(d, look, m, r, 0); g.car.root.add(g.turret, g.running); return { car: g.car, more: [[g.turret, 'turret'], [g.running, 'running_gear']] }; }
  const b = await loadCar(id);
  if (!b) throw new Error(`no body for ${id}`);
  return { car: buildReal(d, look, m, r, 0, b), more: [] };
}

async function vehicle(renderer: THREE.WebGPURenderer, id: string) {
  const { car, more } = await buildVehicle(id), d = carById(id), keep = new Map<THREE.Object3D, string>(), bake = new Map<THREE.Material, number>();
  car.pivots.forEach((p, i) => { p.position.y = car.groundY + d.wheelRadius; keep.set(p, `hub_${WHEELS[i]}`); keep.set(car.spinners[i], `wheel_${WHEELS[i]}`); });
  for (const [o, n] of more) keep.set(o, n);
  if (id === 'arjun' || id === 'armado') {
    const gun = more[0][0].children.find((c) => !(c as THREE.Mesh).isMesh && c.children.length);
    if (gun) keep.set(gun, 'gun');
  }
  if (car.rider) keep.set(car.rider, 'rider');
  // Whoever sits in it (marked `crew` by the game) comes off as one piece.
  car.root.traverse((o) => { if (o.userData.crew && !o.parent?.userData.crew && o.children.length && ![...keep.keys()].some((k) => k === o)) keep.set(o, 'driver'); });
  // Paint worked out in the shader: only where there is a pattern in it.
  const painted = new Set<THREE.Material>();
  car.root.traverse((o) => {
    const l = (o as THREE.Mesh).material;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const m of Array.isArray(l) ? l : l ? [l] : []) if ((m as any).colorNode) painted.add(m);
  });
  if (['arjun', 'armado', 'f1'].includes(id) || defaultLook(d).stripes) for (const m of painted) bake.set(m, id === 'f1' || m !== car.paint ? 1024 : 2048);
  const names = new Map<THREE.Material, string>([[car.paint, 'paint'], [car.headLamp, 'headlight'], [car.tailLamp, 'taillight'], [shared.tire, 'tyre'], [shared.disc, 'brake_disc'], [shared.caliper, 'brake_caliper'], [shared.chrome, 'chrome'], [shared.gloss, 'gloss_black'], [shared.mirror, 'mirror'], [shared.hub, 'hub'], [shared.drl, 'running_light'], [shared.trim, 'trim'], [shared.seat, 'seat'], [shared.interior, 'interior'], [shared.exhaust, 'exhaust']]);
  for (const [m, n] of [[car.stopLamp, 'stop_light'], [car.reverseLamp, 'reverse_light'], [car.indL, 'indicator_l'], [car.indR, 'indicator_r']] as const) if (m) names.set(m, n);
  for (const m of painted) if (!names.has(m) && !bake.has(m)) names.set(m, 'panel_gap');
  car.root.updateMatrixWorld(true);
  // (Matrices some parts drive themselves, e.g. a handlebar's, are worked out by that call.)
  const drop = (o: THREE.Object3D) => o === car.glow;
  const out = await tidy(car.root, { renderer, keep, names, bake, drop }, 'body');
  return ground(out, id);
}

/** Wraps a model so that its middle is at x = z = 0 and it stands on y = 0. */
function ground(o: THREE.Object3D, id: string, sit = true) {
  const root = new THREE.Group();
  root.name = id;
  root.add(o);
  root.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(o, true), c = b.getCenter(new THREE.Vector3());
  o.position.sub(new THREE.Vector3(c.x, sit ? b.min.y : 0, c.z));
  if (Math.abs(c.x) < 0.02) o.position.x += c.x;
  return root;
}

// ---- Parts ----
async function part(renderer: THREE.WebGPURenderer, id: string) {
  const opt = { renderer, keep: new Map<THREE.Object3D, string>(), names: new Map<THREE.Material, string>([[shared.tire, 'tyre'], [shared.disc, 'brake_disc'], [shared.chrome, 'chrome'], [shared.hub, 'hub']]) };
  const rims = ['rim-mesh', 'rim-steelie', 'rim-turbine', 'rim-split-spoke', 'rim-five-spoke'], wings = ['spoiler-lip', 'spoiler-ducktail', 'spoiler-gt-wing', 'spoiler-pedestal'];
  if (rims.includes(id)) {
    const g = new THREE.Group(), w = buildWheels(g, { ...defaultLook(carById('toofan')), rim: rims.indexOf(id) + 1 }, mountsOf('toofan'), 0.32, 0.215);
    return ground(await tidy(w.spinners[0], opt, 'wheel'), id);
  }
  if (id === 'gang-suv-kit') {
    const d = carById('fortuner'), x = buildSuvExtras(d.length, d.width, d.height), g = new THREE.Group();
    g.add(new THREE.Mesh(x.steel, new THREE.MeshStandardMaterial({ color: 0xc9ced4, metalness: 1, roughness: 0.18 })), new THREE.Mesh(x.rack, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 })), new THREE.Mesh(x.lamps, new THREE.MeshStandardMaterial({ color: 0xfff4d8, emissive: 0xfff0cc, emissiveIntensity: 0.3 })));
    g.children.forEach((c, i) => (((c as THREE.Mesh).material as THREE.Material).name = ['steel', '', 'lamp'][i]));
    return ground(await tidy(g, opt, 'kit'), id, false);
  }
  // A spoiler: what the car has with it that it has not without.
  const sig = (m: THREE.Mesh) => { const p = m.geometry.getAttribute('position'); m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox!; return [p.count, ...b.min.toArray(), ...b.max.toArray()].map((v) => v.toFixed(3)).join(); };
  const meshes = (c: BuiltCar) => { const l: THREE.Mesh[] = []; c.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !o.userData.crew) l.push(o as THREE.Mesh); }); return l; };
  const bare = (await buildVehicle('toofan', { spoiler: 0 })).car, fitted = (await buildVehicle('toofan', { spoiler: wings.indexOf(id) + 1 })).car, had = new Set(meshes(bare).map(sig)), g = new THREE.Group();
  fitted.root.updateMatrixWorld(true);
  const dent = new Set(fitted.dentable.slice(0, bare.dentable.length));
  for (const m of meshes(fitted)) if (!had.has(sig(m)) && !(dent.has(m) && (m.geometry.boundingBox!.max.z - m.geometry.boundingBox!.min.z) > 1.2)) { const c = new THREE.Mesh(m.geometry, m.material); c.applyMatrix4(m.matrixWorld); g.add(c); }
  opt.names.set(fitted.paint, 'paint');
  return ground(await tidy(g, opt, 'spoiler'), id);
}

// ---- Traffic (public/traffic.bin, as src/city/vehicles.ts poses it standing still) ----
let trafficFile: Promise<ArrayBuffer> | null = null;
async function traffic(id: string) {
  const buf = await (trafficFile ??= fetch('/traffic.bin').then((r) => r.arrayBuffer())), len = new DataView(buf).getUint32(0, true);
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))) as { kinds: Record<string, Record<string, { v0: number; v: number; i0: number; i: number }>>; nv: number };
  const at = 4 + len, k = h.kinds[id === 'taxi' ? 'car' : id].near, nv = h.nv;
  const pos = new Int16Array(buf, at, nv * 4), nor = new Int8Array(buf, at + nv * 8, nv * 4), col = new Uint8Array(buf, at + nv * 12, nv * 4), surf = new Uint8Array(buf, at + nv * 16, nv * 4), idx = new Uint16Array(buf, at + nv * 24 + k.i0 * 2, k.i);
  const paint = new THREE.Color(buildKinds()[id].colors[id === 'suv' ? 3 : id === 'hatch' ? 1 : id === 'mpv' ? 1 : id === 'bike' ? 1 : 0]);
  // Legs on pedals, with the cranks at rest.
  const foot = (left: boolean) => { const th = left ? Math.PI : 0; return [PEDAL.crankY + Math.cos(th) * PEDAL.r, PEDAL.crankZ + Math.sin(th) * PEDAL.r]; };
  const limb = (x: number) => {
    const p = foot(x >= 0), hip = [PEDAL.hipY, PEDAL.hipZ], ft = [p[0] + PEDAL.ankle, p[1] - 0.03], d = [ft[0] - hip[0], ft[1] - hip[1]], L = Math.hypot(d[0], d[1]);
    const along = (L * L + PEDAL.thigh ** 2 - PEDAL.shin ** 2) / (2 * L), off = Math.sqrt(Math.max(0, PEDAL.thigh ** 2 - along ** 2)), dir = [d[0] / L, d[1] / L];
    return { p, hip, ft, knee: [hip[0] + dir[0] * along + dir[1] * off, hip[1] + dir[1] * along - dir[0] * off] };
  };
  const n = k.v, P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3), wheel = new Uint8Array(n), kind: string[] = [], look: { rough: number; metal: number; tint: boolean; lamp: number; cloth: boolean }[] = [];
  const max = Math.max;
  for (let i = 0; i < n; i++) {
    const j = (k.v0 + i) * 4, code = surf[j + 3], mode = code % 8, p = [0, 1, 2].map((c) => max(-1, pos[j + c] / 32767) * 8), q = [0, 1, 2].map((c) => nor[j + c] / 127);
    if (mode >= 3) {
      const l = limb(p[0]), from = mode === 4 ? l.hip : mode === 5 ? l.knee : l.p, to = mode === 4 ? l.knee : l.ft, m = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1, b = [(to[0] - from[0]) / m, (to[1] - from[1]) / m];
      const flat = (y: number, z: number) => (mode === 4 || mode === 5 ? [y * b[0] + z * b[1], y * b[1] - z * b[0]] : [y, z]);
      const a = flat(p[1], p[2]), c = flat(q[1], q[2]);
      (p[1] = a[0] + from[0]), (p[2] = a[1] + from[1]), (q[1] = c[0]), (q[2] = c[1]);
    }
    P.set(p, i * 3), N.set(q, i * 3);
    for (let c = 0; c < 3; c++) C[i * 3 + c] = (col[j + c] / 255) ** 2;
    wheel[i] = mode === 1 ? 1 : 0;
    const s = { rough: Math.round((surf[j] / 255) * 5) / 5, metal: Math.round((surf[j + 1] / 255) * 2) / 2, tint: col[j + 3] > 127, lamp: Math.round((surf[j + 2] / 255) * 4), cloth: (code >> 4) % 2 === 1 };
    look.push(s), kind.push(JSON.stringify([s, wheel[i]]));
  }
  const g = new THREE.BufferGeometry();
  for (const [name, a] of [['position', P], ['normal', N], ['color', C]] as const) g.setAttribute(name, new THREE.BufferAttribute(a, 3));
  const bins = new Map<string, number[]>();
  for (let t = 0; t < idx.length; t += 3) {
    const s = kind[idx[t]];
    let l = bins.get(s);
    if (!l) bins.set(s, (l = []));
    l.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  const body: Prim[] = [], wheels: Prim[] = [], I = new THREE.Matrix4(), cloth = new THREE.Color(0.36, 0.47, 0.62);
  for (const list of bins.values()) {
    const s = look[list[0]], tint = s.tint ? paint : s.cloth ? cloth : new THREE.Color(1, 1, 1);
    const m = plain(new THREE.MeshStandardMaterial({ color: tint, roughness: s.rough, metalness: s.metal }), s.tint ? 'paint' : s.lamp === 1 ? 'headlight' : s.lamp === 2 ? 'taillight' : s.cloth ? 'clothes' : s.metal > 0.5 ? 'metal' : 'parts', { shaded: true });
    (wheel[list[0]] ? wheels : body).push({ geo: compact(g, list), mat: m, m: I });
  }
  const o = assemble(body, 'body');
  if (wheels.length) o.add(assemble(wheels, 'wheels'));
  return ground(o, id);
}

// ---- People ----
const F = FEATURE;
const LOOKS: Record<string, [string, number[], number, number]> = {
  // skin, top, bottom, hair, accent, shoes; what they wear and carry; face
  man: ['man', [0xb07a55, 0x7fb3d5, 0x2f3a4f, 0x17120f, 0x2f3a4f, 0x201612], F.moustache | F.parted, FACES.young],
  kurta: ['kurta', [0x9a6845, 0xf4e9d8, 0xe8e2d0, 0x1d1512, 0x6d2d5e, 0x4a2f1c], F.moustache | F.parted, FACES.middle],
  salwar: ['salwar', [0xc99670, 0xe36b9a, 0xf4f4f2, 0x120f0e, 0xe0a030, 0x6a4a2a], F.dupatta | F.plait, FACES.girl],
  saree: ['saree', [0xb07a55, 0xc2185b, 0xc2185b, 0x120f0e, 0xf9a825, 0x4a2f1c], F.bun, FACES.woman],
  sikh: ['sikh', [0xb07a55, 0xd9e6f2, 0x2d3440, 0x17120f, 0xf08a1c, 0x201612], F.turban | F.beard | F.moustache, FACES.middle],
  elder: ['kurta', [0x9a6845, 0xf4f4f2, 0xe8e2d0, 0xc9c4bb, 0x8c2a6a, 0x4a2f1c], F.moustache | F.glasses | F.stick, FACES.old],
  'gang-boss': ['suit', [0x9a6845, 0x121217, 0x121217, 0x0f0c0b, 0xe0ae48, 0x08080a], F.legs | F.scarf | F.pistol, FACES.middle],
  'gang-suit': ['suit', [0x8a5a3c, 0x121217, 0x121217, 0x0f0c0b, 0x34363c, 0x08080a], F.legs | F.pistol, FACES.rough],
  'gang-street': ['vest', [0x8a5a3c, 0xfaf8f2, 0xf3efe3, 0x0f0c0b, 0xc22a2a, 0x4a2a16], F.lathi | F.mop, FACES.rough],
  'gang-band': ['vest', [0x7d5236, 0xfaf8f2, 0xf3efe3, 0x0f0c0b, 0xc22a2a, 0x4a2a16], F.band | F.katta, FACES.old],
};
async function human(id: string) {
  const b = await loadPeople();
  if (!b) throw new Error('people.bin did not load');
  const [type, tints, features, face] = LOOKS[id];
  return person(b, type, tints, features, id, face);
}

// ---- Animals: kind, coat, the random number that picks the pattern ----
const COATS: Record<string, ['cow' | 'dog', number, number]> = {
  'cow-zebu': ['cow', 0xe9e4da, 0.11], 'cow-patched': ['cow', 0x7f5a3d, 0.0], 'cow-grey': ['cow', 0xb7b1a5, 0.93],
  'dog-indie': ['dog', 0xc8925a, 0.0], 'dog-patched': ['dog', 0xa8703f, 0.0], 'dog-black': ['dog', 0x28231f, 0.0],
};
const fract = (v: number) => v - Math.floor(v);
/** A random number whose patterns are the ones wanted (see `coat` in src/city/animals.ts: a, b). */
function pick(ok: (a: number, b: number, r: number) => boolean) {
  for (let r = 0.01; r < 0.8; r += 0.0037) if (ok(fract(r * 17.31), fract(r * 53.7 + 0.37), r)) return r;
  throw new Error('no such coat');
}
async function animal(renderer: THREE.WebGPURenderer, id: string) {
  const [kind, tint, r0] = COATS[id];
  const rnd = id === 'cow-patched' ? pick((_, b) => b > 0.7) : id === 'cow-zebu' ? pick((a, b) => b < 0.6 && b > 0.32 && a > 0.4) : id === 'dog-indie' ? pick((a, b) => a > 0.35 && a < 0.6 && b > 0.25 && b < 0.8) : id === 'dog-patched' ? pick((a, b) => a > 0.8 && b > 0.25 && b < 0.8) : id === 'dog-black' ? pick((a, b) => a > 0.32 && a < 0.55 && b > 0.55 && b < 0.8) : r0;
  const src = buildAnimals()[kind].near, geo = unwrap(src, 1024), n = geo.getAttribute('position').count;
  const mat = animalMaterial(kind);
  const gait = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) gait[i * 4 + 3] = rnd;
  geo.setAttribute('gait', new THREE.BufferAttribute(gait, 4));
  const map = await paintDown(renderer, geo, mat.colorNode, new THREE.Color(1, 1, 1), 1024, new THREE.Color(tint));
  if (map instanceof THREE.Color) throw new Error('a coat without a pattern');
  const g = new THREE.BufferGeometry();
  for (const [a, b] of [['position', 'position'], ['normal', 'normal'], ['uv', 'uv2']]) g.setAttribute(a, geo.getAttribute(b));
  g.setIndex(geo.index);
  const o = assemble([{ geo: g, mat: plain(new THREE.MeshStandardMaterial({ roughness: mat.roughness }), 'coat', { map }), m: new THREE.Matrix4() }], kind);
  return ground(o, id);
}

// ---- Street furniture ----
let kit: ReturnType<typeof createPropKit> | null = null, mats: THREE.Material[] | null = null;
const mapMats = (r: THREE.WebGPURenderer) => (mats ??= createMapMaterials(r));
/** A straight, wide, empty road for the builders that ask where to stand. */
const ROAD = { id: 0, pedestrian: false, cls: 'primary', rank: 1, halfW: 8, len: 400, oneway: true, name: '', ys: new Float32Array(2), xs: new Float32Array(2), zs: new Float32Array([0, 400]) };
const STUB = (room: number) => ({
  edges: [ROAD], bounds: [-500, -500, 500, 900], rails: [], stations: [], clearance: () => 99, walkway: () => 8 + room,
  nearest: () => ({ edge: ROAD, s: 300, lat: 1 }),
  sample: (_: unknown, s: number, o: Record<string, number>) => Object.assign(o, { x: 0, y: 0, z: s, dx: 0, dz: 1 }),
});
const SIM = { addBox: () => 0, addTrimesh: () => 0, removeStatic() {} };
const HOOKS = { night() {}, wet() {} };

async function prop(renderer: THREE.WebGPURenderer, id: string) {
  const opt = { renderer, keep: new Map<THREE.Object3D, string>() };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const any = (v: unknown) => v as any;
  if (id === 'ramp') {
    const r = new Ramps(any(STUB(9)), any(SIM), 'x'), g = r.root.children[0];
    g.position.set(0, 0, 0), g.rotation.set(0, 0, 0);
    return ground(await tidy(g, opt, id), id);
  }
  if (id === 'metro-entrance' || id === 'metro-sign') {
    const g = new MetroEntrances(any(STUB(id === 'metro-sign' ? 1 : 6)), any(SIM), [{ name: 'Chandni Chowk', x: 0, z: 0 }]).root.children[0];
    g.position.set(0, 0, 0), g.rotation.set(0, 0, 0), g.scale.set(1, 1, 1);
    return ground(await tidy(g, opt, id), id);
  }
  if (id.startsWith('city-wall')) {
    // One side of a wall round a square, cut to 40 m; the bastion is the corner's.
    const b = new Boundary([-60, -60, 60, 60], any(SIM), HOOKS), inst: THREE.InstancedMesh[] = [];
    b.root.traverse((o) => { if ((o as THREE.InstancedMesh).isInstancedMesh) inst.push(o as THREE.InstancedMesh); });
    const g = new THREE.Group(), stone = inst.filter((m) => m.count > 8), at = new THREE.Matrix4();
    if (id === 'city-wall-bastion') for (const m of inst.filter((q) => q.count <= 8)) g.add(new THREE.Mesh(m.geometry, m.material));
    else {
      const solid = b.root.children.filter((c) => (c as THREE.Mesh).isMesh && !(c as THREE.InstancedMesh).isInstancedMesh) as THREE.Mesh[];
      // The side along x = max: slabs are boxes, so clamping their ends to ±20 m cuts them cleanly.
      for (const m of solid) {
        const s = m.geometry.index ? m.geometry : m.geometry.clone(), P = s.getAttribute('position'), tri: number[] = [], n = s.index?.count ?? P.count;
        for (let i = 0; i < n; i += 3) { const q = [0, 1, 2].map((k) => (s.index ? s.index.getX(i + k) : i + k)); if (q.every((v) => P.getX(v) > 50)) tri.push(...q); }
        const c = compact(s, tri), Q = c.getAttribute('position') as THREE.BufferAttribute, U = c.getAttribute('uv') as THREE.BufferAttribute, N = c.getAttribute('normal');
        for (let i = 0; i < Q.count; i++) { const z = Q.getZ(i), k = THREE.MathUtils.clamp(z, -20, 20); if (U && Math.abs(N.getZ(i)) < 0.5 && z !== k) U.setX(i, U.getX(i) * (k / z)); Q.setZ(i, k); }
        g.add(new THREE.Mesh(c, m.material));
      }
      for (const m of stone) for (let i = 0; i < m.count; i++) { m.getMatrixAt(i, at); if (at.elements[12] > 50 && Math.abs(at.elements[14]) < 19.4) { const c = new THREE.Mesh(m.geometry, m.material); c.applyMatrix4(at); g.add(c); } }
      g.rotation.y = Math.PI / 2;
      g.updateMatrixWorld(true);
      const w = new THREE.Group();
      w.add(g);
      return ground(await tidy(w, opt, id), id);
    }
    return ground(await tidy(g, opt, id), id);
  }
  kit ??= createPropKit(mapMats(renderer));
  const KIND: Record<string, [number, number, [number, number, number]]> = {
    tank: [0, 0x1d1e20, [0.55, 1.25, 0.55]], tree: [2, 0x7d9a54, [1, 1, 1]], streetlight: [3, 0xfff2d8, [1, 1, 1]], pole: [4, 0xffffff, [1, 1, 1]], awning: [5, 0x2a6fb0, [1, 1, 1]], ac: [6, 0xffffff, [1, 1, 1]], shrub: [8, 0x7d9a54, [1, 1, 1]],
    signal: [9, 0xff2020, [1, 1, 1]], bollard: [10, 0xffffff, [1, 1, 1]], booth: [11, 0xffffff, [1, 1, 1]], stall: [12, 0xffffff, [1, 1, 1]], guard: [13, 0x2f6a3a, [1, 1, 1]], rock: [14, 0xb5a894, [1, 1, 1]],
  };
  const [k, tint, scale] = KIND[id], g = new THREE.Group();
  for (const p of kit.kinds[k]) {
    const im = new THREE.InstancedMesh(p.geo, p.mat, 1), lens = id === 'signal' && p.tinted;
    im.setMatrixAt(0, new THREE.Matrix4().makeScale(...scale));
    if (p.tinted && !lens) im.setColorAt(0, new THREE.Color(tint));
    g.add(im);
  }
  return ground(await tidy(g, opt, id), id);
}

// ---- Trains ----
const STOCK: Record<string, [TrainKind, () => Livery]> = {
  'metro-cab': ['metroCab', () => metroLivery('Blue Line', '#2a62b8', 1, 0)], metro: ['metro', () => metroLivery('Blue Line', '#2a62b8', 1, 0)],
  'metro-cab-magenta': ['metroCab', () => metroLivery('Magenta Line', '#b5197c', 1, 0)], 'metro-cab-violet': ['metroCab', () => metroLivery('Violet Line', '#5a3fa0', 0, 1)], 'metro-cab-airport': ['metroCab', () => metroLivery('Airport Express', '#e87722', 1, 1)],
  loco: ['loco', () => mainLivery('#e9e2cf')], coach: ['coach', () => mainLivery('#b3252b')], 'power-car': ['power', () => mainLivery('#b3252b')], 'express-cab': ['vbCab', () => mainLivery('#ffffff')], express: ['vb', () => mainLivery('#ffffff')],
  'open-wagon': ['boxes', () => mainLivery('#7a3527')], 'tank-wagon': ['tanks', () => mainLivery('#c4bba0')], 'guard-van': ['van', () => mainLivery('#7a3527')],
};
async function train(renderer: THREE.WebGPURenderer, id: string) {
  const [kind, look] = STOCK[id], g = new THREE.Group();
  g.add(stillCar(kind, look()));
  return ground(await tidy(g, { renderer, keep: new Map() }, id), id);
}

// ---- Landmarks (scripts/models/landmarks.ts writes the triangles) ----
interface Mon { id: string; meshes: { mat: number; pos: number[]; nrm: number[]; uv: number[]; col: number[]; idx: number[] }[]; props: { kind: number; data: number[] }[] }
let monuments: Mon[] = [];
export const setMonuments = (m: Mon[]) => void (monuments = m);
async function landmark(renderer: THREE.WebGPURenderer, id: string) {
  const o = monuments.find((m) => m.id === (id === 'city-gate' ? 'ajmeri-gate' : id));
  if (!o) throw new Error(`no monument ${id}`);
  const M = mapMats(renderer), g = new THREE.Group(), NAME = Object.fromEntries(Object.entries(MAT).map(([k, v]) => [v, k]));
  const names = new Map<THREE.Material, string>();
  M.forEach((m, i) => names.set(m, NAME[i]));
  for (const m of o.meshes) {
    const q = new THREE.BufferGeometry();
    q.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(m.nrm, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(m.uv, 2)).setAttribute('color', new THREE.Float32BufferAttribute(m.col, m.col.length / (m.pos.length / 3)));
    q.setIndex(m.idx);
    g.add(new THREE.Mesh(q, M[m.mat]));
  }
  kit ??= createPropKit(M);
  for (const p of o.props) for (const part of kit.kinds[p.kind]) {
    const im = new THREE.InstancedMesh(part.geo, part.mat, p.data.length / 8), e = new THREE.Object3D();
    for (let i = 0; i < im.count; i++) { const d = p.data.slice(i * 8, i * 8 + 8); e.position.set(d[0], d[1], d[2]); e.rotation.y = d[3]; e.scale.set(d[4], d[5], d[6]); e.updateMatrix(); im.setMatrixAt(i, e.matrix); if (part.tinted) im.setColorAt(i, new THREE.Color(d[7])); }
    if (!im.geometry.getAttribute('color')) im.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(im.geometry.getAttribute('position').count * 3).fill(1), 3));
    g.add(im);
  }
  return ground(await tidy(g, { renderer, keep: new Map(), names }, id), id, false);
}

export async function build(renderer: THREE.WebGPURenderer, group: string, id: string): Promise<THREE.Object3D> {
  forget();
  switch (group) {
    case 'vehicles': return vehicle(renderer, id);
    case 'parts': return part(renderer, id);
    case 'traffic': return traffic(id);
    case 'people': return human(id);
    case 'animals': return animal(renderer, id);
    case 'props': return prop(renderer, id);
    case 'trains': return train(renderer, id);
    case 'landmarks': return landmark(renderer, id);
  }
  throw new Error(`no group ${group}`);
}
