import * as THREE from 'three/webgpu';
import { float, materialColor, mix, mx_noise_float, normalize, normalLocal, positionLocal, smoothstep, step, texture, transformNormalToView, uv, vec3 } from 'three/tsl';
import type { CarDef } from '../catalog';
import { setFinish, type BuiltCar, type CarLook } from '../CarModel';
import { crew } from '../../car/Seat';
import { rider } from '../Rides';
import { V, box, canvasTex, decal, lamps, merge, Parts, pathTube, placed, restGround, shadowAndGlow, tube, tyre, wheelRig } from './kit';
import { bevelled, block, bolts, flatPoly, flushPlain, frame, insetLoop, loops, mirrored, plateZ, prism, slabB, treadUV, cleanUV, turned, type P2, type P3 } from './solid';

/**
 * The Mahindra Armado armoured light specialist vehicle (ALSV), measured off side, front and rear
 * photographs scaled to its published 4.4 x 1.96 x 1.98 m: tread-plate bonnet with a V front over
 * an angled nose (seven-slot grille, twin round lamps each side, winch and mesh guard below), black
 * faceted wheel-arch mouldings that wrap round the corners, a crew cab of bolted flat armour with
 * two doors a side and small thick panes, a short open load bed between two bins, tail boxes with
 * the exhaust through the right one, and a roof ring with folding hatch shields and a 12.7 mm gun.
 *
 * Lengths are given as `u`, metres behind the front axle on the real car's 2.98 m wheelbase; Z()
 * maps them to the game's. The gun ring turns to follow the camera. Paint is the body colour;
 * stripes pick the camouflage (0 plain, 1 woodland, 2 desert), drawn in the paint shader so a
 * colour change needs no rebuild. No maker's names or badges: their places are blank plates.
 */

const mats = {
  black: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6, metalness: 0.2 }),
  mould: new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.6, metalness: 0.2 }),
  liner: new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 1, side: THREE.DoubleSide }),
  cabin: new THREE.MeshStandardMaterial({ color: 0x3a3b36, roughness: 1 }),
  seat: new THREE.MeshStandardMaterial({ color: 0x1b1b1c, roughness: 0.6, metalness: 0.2 }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x1a1a1b, roughness: 1 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x3a3d40, roughness: 0.4, metalness: 0.8 }),
  zinc: new THREE.MeshStandardMaterial({ color: 0xa9adb0, roughness: 0.4, metalness: 0.8 }),
  gunmetal: new THREE.MeshStandardMaterial({ color: 0x232527, roughness: 0.4, metalness: 0.8 }),
  olive: new THREE.MeshStandardMaterial({ color: 0x3f4520, roughness: 0.8 }),
  canvas: new THREE.MeshStandardMaterial({ color: 0x5b5a3e, roughness: 1 }),
  bowl: new THREE.MeshStandardMaterial({ color: 0xd4d8da, roughness: 0.2, metalness: 1 }),
  red: new THREE.MeshStandardMaterial({ color: 0xb3120e, roughness: 0.6, metalness: 0.2 }),
};

let treadTex: THREE.DataTexture | null = null;
/** Slope map (x, y in r, g) of tread plate: raised lozenges lying alternately along both diagonals, one repeat = 6 cm. */
export function treadSlope() {
  if (treadTex) return treadTex;
  const N = 128, h = new Float32Array(N * N);
  const lozenge = (cx: number, cy: number, dir: number) => {
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        let dx = x / N - cx, dy = y / N - cy;
        dx -= Math.round(dx);
        dy -= Math.round(dy);
        const a = (dx + dir * dy) * Math.SQRT1_2, b = (dx - dir * dy) * Math.SQRT1_2;
        const k = Math.max(0, 1 - (a / 0.27) ** 2 - (b / 0.085) ** 2);
        h[y * N + x] = Math.max(h[y * N + x], Math.min(1, k * 1.8));
      }
  };
  lozenge(0.25, 0.25, 1);
  lozenge(0.75, 0.75, 1);
  lozenge(0.75, 0.25, -1);
  lozenge(0.25, 0.75, -1);
  const d = new Uint8Array(N * N * 4), at = (x: number, y: number) => h[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      d[i] = 127.5 + Math.max(-127, Math.min(127, (at(x + 1, y) - at(x - 1, y)) * 420));
      d[i + 1] = 127.5 + Math.max(-127, Math.min(127, (at(x, y + 1) - at(x, y - 1)) * 420));
      d[i + 2] = at(x, y) * 255;
      d[i + 3] = 255;
    }
  treadTex = new THREE.DataTexture(d, N, N);
  treadTex.wrapS = treadTex.wrapT = THREE.RepeatWrapping;
  treadTex.magFilter = THREE.LinearFilter;
  treadTex.minFilter = THREE.LinearMipmapLinearFilter;
  treadTex.generateMipmaps = true;
  treadTex.anisotropy = 8;
  treadTex.needsUpdate = true;
  return treadTex;
}

/**
 * Military paint: camouflage over the body colour, uneven weathering and road dust low down (none on
 * parts marked with solid.cleanUV), and tread plate where the geometry has plan coordinates (solid.treadUV).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function camoPaint(color: number, finish: CarLook['finish'], pattern: number, own?: { camo: (base: any) => any; dust: [number, number]; most: number }) {
  const node = new THREE.MeshPhysicalNodeMaterial({ color, clearcoat: 0 });
  const m = node as unknown as THREE.MeshPhysicalMaterial;
  const base = materialColor;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let c: any = own ? own.camo(base) : base;
  if (pattern > 0 && !own) {
    const p = positionLocal.mul(pattern === 1 ? 1.5 : 1.1);
    const n1 = mx_noise_float(p);
    const n2 = mx_noise_float(p.add(vec3(17.3, 4.1, 9.7)).mul(1.3));
    const n3 = mx_noise_float(p.add(vec3(-5.2, 11.8, 3.3)).mul(1.7));
    const sharp = (n: typeof n1, t: number) => smoothstep(t, t + 0.03, n);
    c = pattern === 1
      // Woodland: dark green, brown and black blotches over the base olive.
      ? mix(mix(mix(base, base.mul(vec3(0.55, 0.62, 0.45)), sharp(n1, 0.12)), vec3(0.13, 0.085, 0.045), sharp(n2, 0.28)), vec3(0.03, 0.034, 0.026), sharp(n3, 0.42))
      // Desert: sand and tan patches over the base.
      : mix(mix(base, vec3(0.52, 0.41, 0.24), sharp(n1, 0.0)), vec3(0.3, 0.2, 0.11), sharp(n2, 0.3)).mul(float(1));
  }
  const wear = mx_noise_float(positionLocal.mul(2.1)).mul(0.07).add(mx_noise_float(positionLocal.mul(vec3(11, 4, 11))).mul(0.05)).add(0.99);
  const dust = step(float(-5), uv().x).mul(smoothstep(own?.dust[0] ?? 1.05, own?.dust[1] ?? 0.45, positionLocal.y)).mul(mx_noise_float(positionLocal.mul(vec3(3, 1.4, 3))).mul(0.3).add(0.3)).clamp(0, own?.most ?? 0.5);
  const tread = texture(treadSlope(), uv().mul(16.7)), on = step(float(5), uv().x);
  node.colorNode = mix(c.mul(wear), vec3(0.3, 0.25, 0.18), dust).mul(mix(float(1), tread.b.mul(0.16).add(0.9), on));
  const n = normalLocal.add(vec3(tread.r.sub(0.5), 0, tread.g.sub(0.5)).mul(on).mul(-0.55));
  node.normalNode = transformNormalToView(normalize(n));
  setFinish(m, finish);
  // Military paint: never glossy, whatever finish is picked.
  m.clearcoat = Math.min(m.clearcoat, 0.15);
  m.roughness = Math.max(m.roughness, 0.55);
  return m;
}

/**
 * A crewman: Rides' rider in fatigues and a plate carrier, bare-faced under a matt helmet with
 * goggles pushed up. Parts wholly below `hidden` (inside a closed hull) are left out.
 */
export function soldier(opts: Omit<Parameters<typeof rider>[0], 'helmet'>, hidden = -Infinity) {
  const g = rider({ ...opts, helmet: null });
  for (const o of [...g.children]) if (new THREE.Box3().setFromObject(o).max.y < hidden) g.remove(o);
  // Where rider() puts the head: the chest, up the neck.
  const up = V(0, Math.cos(opts.lean), Math.sin(opts.lean)), chest = opts.hip.clone().addScaledVector(up, 0.58);
  const head = V(chest.x, chest.y + 0.23, chest.z + 0.05);
  const steel = new THREE.MeshStandardMaterial({ color: 0x3b4122, roughness: 0.8 });
  const put = (geo: THREE.BufferGeometry, m: THREE.Material) => g.add(new THREE.Mesh(geo, m));
  // Helmet: dome lower at the back, rolled rim, chin straps.
  put(new THREE.SphereGeometry(0.143, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.54).scale(0.94, 1, 1.12).translate(head.x, head.y + 0.03, head.z - 0.012), steel);
  put(new THREE.TorusGeometry(0.139, 0.007, 6, 28).rotateX(Math.PI / 2).scale(0.96, 1, 1.14).rotateX(-0.1).translate(head.x, head.y + 0.012, head.z - 0.012), steel);
  for (const s of [1, -1]) put(tube({ x: head.x + s * 0.112, y: head.y + 0.01, z: head.z }, { x: head.x + s * 0.03, y: head.y - 0.12, z: head.z + 0.07 }, 0.006, 5), mats.black);
  put(block(0.17, 0.052, 0.045, head.x, head.y + 0.088, head.z + 0.137, 0.014, -0.25), mats.black);
  // Plate carrier with pouches across the front.
  const mid = opts.hip.clone().addScaledVector(up, 0.4);
  put(block(0.36, 0.36, 0.27, mid.x, mid.y, mid.z, 0.05, opts.lean), mats.olive);
  for (const x of [-0.11, 0, 0.11]) put(block(0.09, 0.14, 0.05, mid.x + x, mid.y - 0.07, mid.z + 0.15, 0.012, opts.lean), mats.canvas);
  g.traverse((o) => void (o.castShadow = true));
  return g;
}

let stencilTex: THREE.Texture | null = null;
let stencilText = '';
/** Army number (broad arrow and the plate text), white on black. */
export function stencil(text: string) {
  if (stencilTex && stencilText === text) return stencilTex;
  stencilText = text;
  stencilTex = canvasTex(512, 96, (g) => {
    g.fillStyle = '#101112';
    g.fillRect(0, 0, 512, 96);
    g.fillStyle = '#f1efe4';
    g.font = 'bold 62px "Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(`\u2191${text.toUpperCase().slice(0, 13)}`, 256, 52, 480);
  });
  return stencilTex;
}

/**
 * Wheel with an all-terrain tyre (318/80 R17), axle along x, outer face +x. Styles (the garage's
 * wheel style on this truck, see TRUCK_RIMS): 0 the factory run-flat steel wheel, a flat disc
 * with a ring of bolts holding its two halves, 1 eight-hole military steel, 2 six-spoke forged alloy.
 */
export const TRUCK_RIMS = ['Beadlock steel', 'Military 8-hole', 'Six-spoke forged'] as const;
function truckWheel(R: number, w: number, style = 0) {
  const rimR = 0.236; // 17-inch, over the flange
  const h = w / 2, tread: THREE.BufferGeometry[] = [];
  const N = 34;
  // Interlocking blocks: two staggered centre rows, two outer rows, shoulder lugs over the edge.
  const knob = (x: number, a: number, wx: number, len: number, twist: number, r = R) => {
    const g = new THREE.BoxGeometry(wx, 0.03, len).rotateY(twist).translate(x, r - 0.0145, 0);
    return g.rotateX(a);
  };
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, st = (Math.PI * 2) / N;
    tread.push(knob(0.031, a, 0.055, 0.06, 0.5), knob(-0.031, a + st * 0.5, 0.055, 0.06, 0.5));
    tread.push(knob(0.092, a + st * 0.3, 0.05, 0.066, -0.35), knob(-0.092, a + st * 0.8, 0.05, 0.066, -0.35));
    for (const s of [1, -1]) {
      const b = a + (s > 0 ? st * 0.55 : 0);
      tread.push(knob(s * 0.139, b, 0.05, i % 2 ? 0.05 : 0.066, 0, R - 0.004));
      tread.push(new THREE.BoxGeometry(0.014, 0.07, i % 2 ? 0.04 : 0.056).rotateZ(s * 0.12).translate(s * (h + 0.001), R - 0.052, 0).rotateX(b));
    }
  }
  // Carcass, with a rim-guard rib and a raised lettering band (blank) round the sidewall.
  const ribs = [0.285, 0.345].map((r) => new THREE.TorusGeometry(r, 0.0045, 5, 56).rotateY(Math.PI / 2).translate(h * 1.045, 0, 0));
  const rubber = merge([tyre(R - 0.024, rimR - 0.006, w, 1.05, 56), ...tread, ...ribs]);
  const hexes = (n: number, r: number, x: number, size: number, len: number, off = 0) => {
    const at: P3[] = [];
    for (let i = 0; i < n; i++) at.push([x, Math.cos((i / n) * Math.PI * 2 + off) * r, Math.sin((i / n) * Math.PI * 2 + off) * r]);
    return bolts(at, [1, 0, 0], size, len);
  };
  const ax: P3 = [1, 0, 0];
  const rim: THREE.BufferGeometry[] = [turned([[rimR - 0.02, -h * 0.8], [rimR - 0.02, h * 0.55], [rimR, h * 0.66], [rimR, h * 0.74], [rimR - 0.012, h * 0.78]], [0, 0, 0], ax, 40)];
  const nuts: THREE.BufferGeometry[] = [];
  // Seen from the inside: the well of the rim, closed by the hub reduction and brake drum.
  const dark: THREE.BufferGeometry[] = [turned([[rimR + 0.004, h * 0.95], [rimR - 0.018, h * 0.82], [rimR - 0.022, h * 0.35], [0.16, h * 0.35], [0.155, h * 0.62], [0.13, h * 0.68], [0, h * 0.68]], [0, 0, 0], [-1, 0, 0], 28),
    // The bead seat, closing the slit between flange and tyre.
    turned([[rimR + 0.014, h * 0.82], [rimR - 0.018, h * 0.58]], [0, 0, 0], ax, 40)];
  if (style === 2) {
    rim.push(turned([[rimR - 0.012, h * 0.78], [rimR - 0.03, h * 0.7], [rimR - 0.034, h * 0.2]], [0, 0, 0], ax, 40));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      for (const s of [1, -1]) rim.push(loops([[[h * 0.32, 0.05, s * 0.03], [h * 0.62, 0.05, s * 0.03], [h * 0.62, 0.05, s * 0.008], [h * 0.32, 0.05, s * 0.008]], [[h * 0.36, rimR - 0.022, s * 0.062], [h * 0.68, rimR - 0.022, s * 0.062], [h * 0.68, rimR - 0.022, s * 0.03], [h * 0.36, rimR - 0.022, s * 0.03]]], 0.005).rotateX(a));
    }
    rim.push(turned([[0.085, h * 0.3], [0.085, h * 0.6], [0.075, h * 0.66], [0, h * 0.66]], [0, 0, 0], ax, 24));
    dark.push(new THREE.CircleGeometry(rimR - 0.02, 32).rotateY(Math.PI / 2).translate(h * 0.22, 0, 0));
    nuts.push(hexes(6, 0.058, h * 0.66, 0.012, 0.018));
  } else {
    // Clamp ring, a step down to the flat disc, the raised hub flange.
    rim.push(turned([[rimR - 0.012, h * 0.78], [rimR - 0.05, h * 0.74], [rimR - 0.056, h * 0.6], [0.13, h * 0.54], [0.118, h * 0.68], [0.085, h * 0.72], [0.08, h * 0.86], [0.066, h * 0.92], [0, h * 0.92]], [0, 0, 0], ax, 40));
    if (style === 0) {
      nuts.push(hexes(20, rimR - 0.031, h * 0.755, 0.0085, 0.014));
      for (let i = 0; i < 10; i++) {
        const a = ((i + 0.5) / 10) * Math.PI * 2;
        dark.push(placed(new THREE.CircleGeometry(0.013, 12).rotateY(Math.PI / 2), h * 0.585, Math.cos(a) * 0.157, Math.sin(a) * 0.157));
      }
    } else
      for (let i = 0; i < 8; i++) {
        const a = ((i + 0.5) / 8) * Math.PI * 2;
        dark.push(placed(new THREE.CircleGeometry(0.024, 16).rotateY(Math.PI / 2), h * 0.59, Math.cos(a) * 0.156, Math.sin(a) * 0.156));
        rim.push(placed(new THREE.TorusGeometry(0.025, 0.004, 4, 10).rotateY(Math.PI / 2), h * 0.585, Math.cos(a) * 0.156, Math.sin(a) * 0.156));
      }
    nuts.push(hexes(8, 0.101, h * 0.7, 0.011, 0.02), hexes(6, 0.045, h * 0.92, 0.007, 0.01));
  }
  return { rubber, rim: merge([...rim, ...nuts]), dark: dark.length ? merge(dark) : null };
}

export interface GunTruck { car: BuiltCar; turret: THREE.Group }

/** Roof ring centre (u), and the heights that everything hangs off (y from the ground). */
const RING_U = 1.98, BELT = 1.5, ROOF = 1.955, SILL = 0.68;
/** Cab half-widths at the belt and the roof. */
const CAB = 0.885, CAB_TOP = 0.795;

/**
 * Builds the truck. The turret comes back separately: it must stay out of the
 * draw-call merge (it moves) and is attached after compaction (see models/index).
 */
export function buildGunTruck(def: CarDef, look: CarLook, mounts: [number, number, number][], wheelRadius: number, suspRest: number): GunTruck {
  const root = new THREE.Group();
  const groundY = restGround(def.params, mounts, wheelRadius, suspRest);
  const body = new THREE.Group();
  body.position.y = groundY;
  root.add(body);
  const { pivots, spinners } = wheelRig(root, mounts);
  const zF = mounts[0][2], zR = mounts[2][2], tx = Math.abs(mounts[0][0]), R = wheelRadius;
  const Z = (u: number) => (u < 0 ? zF - u : u > 2.98 ? zR - (u - 2.98) : zF - (u / 2.98) * (zF - zR));
  const paint = camoPaint(look.color, look.finish, look.stripes);
  const L = lamps();
  const parts = new Parts();
  /** Painted armour: one mesh, so it all dents. */
  const skinGeo: THREE.BufferGeometry[] = [];
  const armour = (...g: THREE.BufferGeometry[]) => void skinGeo.push(...g);
  const pair = (...g: THREE.BufferGeometry[]) => g.flatMap((q) => [q, mirrored(q)]);
  const glass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x24302c).lerp(new THREE.Color(0x050606), look.tint), roughness: 0.03, metalness: 0,
    transparent: true, opacity: 0.6 + look.tint * 0.3, depthWrite: false,
  });
  const lens = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, transparent: true, opacity: 0.22, clearcoat: 1, depthWrite: false });

  // ---- Cab: bolted flat armour, upright to the belt, leaning in above it. ----
  const cabX = (y: number) => (y <= BELT ? CAB : CAB - ((y - BELT) / (ROOF - BELT)) * (CAB - CAB_TOP));
  const cabSide: P2[] = [[0.74, SILL], [0.74, BELT], [1.19, ROOF], [2.65, ROOF], [2.67, BELT], [2.68, 1.28], [2.44, SILL]];
  const cabV: P3[] = [1, -1].flatMap((s) => cabSide.map(([u, y]): P3 => [s * cabX(y), y, Z(u)]));
  const cabF = [
    [0, 6, 5, 4, 1], [1, 4, 3, 2], // left side, below and above the belt
    [7, 8, 11, 12, 13], [8, 9, 10, 11],
    [0, 1, 8, 7], [2, 3, 10, 9], [3, 4, 11, 10], [4, 5, 12, 11], [5, 6, 13, 12], [6, 0, 7, 13],
  ];
  armour(bevelled(cabV, cabF, 0.014));
  // Inside of the same shell, dark: what the windscreen looks into.
  parts.add(mats.cabin, bevelled(cabV.map(([x, y, z]): P3 => [x * 0.96, y < 0.7 ? y + 0.02 : y - 0.03, z * 0.99]), cabF.map((f) => f.slice().reverse()), 0));

  // Windscreen: a bolted frame with cut upper corners, one wide pane, a black seal.
  const w0 = V(0, BELT, Z(0.74)), w1 = V(0, ROOF, Z(1.19)), along = w1.clone().sub(w0);
  const wn = V(0, w0.z - w1.z, w1.y - w0.y).normalize(), WN: P3 = [0, wn.y, wn.z];
  const onScreen = (x: number, t: number, d = 0): P3 => [x, w0.y + along.y * t + wn.y * d, w0.z + along.z * t + wn.z * d];
  const hex = (o: P2[], d = 0) => [...o, ...o.slice().reverse().map(([x, t]): P2 => [-x, t])].map(([x, t]) => onScreen(x, t, d));
  const outer: P2[] = [[0.872, 0.0], [0.84, 0.52], [0.793, 0.995]], inner: P2[] = [[0.8, 0.15], [0.772, 0.6], [0.63, 0.86]];
  armour(frame(hex(outer, -0.004), hex(inner, -0.004), WN, 0.03, 0.006));
  const seal: P2[] = inner.map(([x, t]) => [x - 0.018, t < 0.3 ? t + 0.085 : t - (t > 0.8 ? 0.03 : 0.012)]);
  parts.add(mats.black, frame(hex(inner, -0.002), hex(seal, -0.002), WN, 0.02, 0.003));
  parts.add(glass, flatPoly(hex(seal, 0.012), WN));
  const screenBolts: P3[] = [];
  for (const x of [-0.72, -0.43, -0.14, 0.14, 0.43, 0.72]) screenBolts.push(onScreen(x, 0.065, 0.026));
  for (const x of [-0.6, -0.36, -0.12, 0.12, 0.36, 0.6]) screenBolts.push(onScreen(x, 0.935, 0.026));
  for (const s of [1, -1]) for (const t of [0.2, 0.42, 0.62]) screenBolts.push(onScreen(s * (0.832 - t * 0.055), t, 0.026));
  armour(bolts(screenBolts, WN, 0.011, 0.007));
  // Three wipers hung from the top edge.
  for (const x of [-0.56, 0.0, 0.52]) {
    const a = onScreen(x + 0.14, 0.99, 0.05), b = onScreen(x - 0.1, 0.8, 0.035);
    parts.add(mats.black, tube(V(...a), V(...b), 0.007, 6), tube(V(...onScreen(x + 0.12, 0.825, 0.026)), V(...onScreen(x - 0.3, 0.775, 0.026)), 0.008, 5));
    parts.add(mats.black, block(0.06, 0.035, 0.06, a[0], a[1], a[2], 0.01));
  }

  // ---- Doors: two thick plates a side with a fold at the belt, bolt rows, thick panes, block hinges. ----
  const doorT = 0.024;
  const onSide = (u: number, y: number, d = 0): P3 => [cabX(y) + d, y, Z(u)];
  const door = (lower: P2[], upper: P2[]) => {
    // `lower` runs front fold → down → round → rear fold; `upper` rear fold → up → front fold.
    const v = [...lower, ...upper.slice(1, -1)], n = v.length, k = lower.length - 1;
    const V3 = [...v.map(([u, y]) => onSide(u, y, doorT)), ...v.map(([u, y]) => onSide(u, y, -0.004))];
    const lo = lower.map((_, i) => i), hi = [k, ...upper.slice(1, -1).map((_, i) => k + 1 + i), 0];
    const rim = v.map((_, i) => [i, i + n, ((i + 1) % n) + n, (i + 1) % n]);
    return bevelled(V3, [lo, hi, ...rim], 0.006);
  };
  const seam = 1.83;
  armour(...pair(
    door([[0.835, BELT], [0.835, 0.745], [seam - 0.006, 0.745], [seam - 0.006, BELT]], [[seam - 0.006, BELT], [seam + 0.045, ROOF - 0.045], [1.235, ROOF - 0.045], [0.835, BELT]]),
    door([[seam + 0.006, BELT], [seam + 0.006, 0.745], [2.43, 0.745], [2.635, 1.25], [2.635, BELT]], [[2.635, BELT], [2.62, ROOF - 0.045], [seam + 0.057, ROOF - 0.045], [seam + 0.006, BELT]]),
  ));
  // Dark gap behind the shut lines.
  parts.add(mats.liner, ...pair(flatPoly([onSide(seam - 0.02, 0.75, 0.004), onSide(seam + 0.02, 0.75, 0.004), onSide(seam + 0.02, BELT, 0.004), onSide(seam - 0.02, BELT, 0.004)], [1, 0, 0])));
  const pane = (o: P2[]) => {
    const n: P3 = [Math.cos(Math.atan2(CAB - CAB_TOP, ROOF - BELT)), Math.sin(Math.atan2(CAB - CAB_TOP, ROOF - BELT)), 0];
    const out = o.map(([u, y]) => onSide(u, y, doorT - 0.001)), inn = insetLoop(out, 0.016), gl = insetLoop(out, 0.028);
    armour(...pair(frame(out, inn, n, 0.009, 0.003)));
    const lift = (l: P3[], d: number) => l.map(([x, y, z]): P3 => [x + n[0] * d, y + n[1] * d, z + n[2] * d]);
    parts.add(mats.black, ...pair(frame(inn, gl, n, 0.006, 0.002), flatPoly(lift(inn, 0.001), [1, 0, 0])));
    parts.add(glass, ...pair(flatPoly(lift(gl, 0.003), [1, 0, 0])));
  };
  pane([[1.7, 1.6], [1.18, 1.6], [1.04, 1.645], [1.28, 1.815], [1.7, 1.815]]);
  pane([[2.23, 1.6], [2.05, 1.6], [2.05, 1.815], [2.23, 1.815]]);
  pane([[2.46, 1.6], [2.28, 1.6], [2.28, 1.815], [2.46, 1.815]]);
  // Bolt heads as on the real plates: round the rims, a row under the windows, a few in the field.
  const rows: P2[] = [];
  for (const u of [0.95, 1.12, 1.31, 1.5, 1.69, 1.96, 2.14, 2.33, 2.52]) rows.push([u, 1.545]);
  for (const y of [1.4, 1.22, 1.03, 0.85]) rows.push([0.885, y], [seam - 0.05, y], [seam + 0.055, y]);
  for (const u of [1.05, 1.3, 1.56, 2.02, 2.22]) rows.push([u, 0.8]);
  for (const y of [1.44, 1.32]) rows.push([2.59, y]);
  rows.push([2.53, 1.1], [2.44, 0.88], [1.12, 1.2], [1.4, 1.36], [1.36, 1.0], [1.62, 1.18], [2.1, 1.0], [2.24, 1.22], [2.38, 1.36]);
  for (const [u, y] of [[1.33, 1.86], [1.5, 1.865], [1.68, 1.865], [1.76, 1.75], [1.75, 1.63], [1.96, 1.865], [2.14, 1.865], [2.33, 1.865], [2.52, 1.86], [2.55, 1.74], [1.965, 1.72], [1.13, 1.745], [1.22, 1.8]] as P2[]) rows.push([u, y]);
  armour(...pair(bolts(rows.map(([u, y]) => onSide(u, y, doorT - 0.001)), [1, 0.1, 0], 0.0135, 0.0085)));
  // A-pillar gusset bolts, handles, hinges.
  armour(...pair(bolts(([[0.86, 1.585], [1.0, 1.725], [1.13, 1.86]] as P2[]).map(([u, y]) => onSide(u, y, 0)), [1, 0.1, 0], 0.011, 0.007)));
  for (const u of [1.62, 2.08]) {
    parts.add(mats.black, ...pair(
      block(0.014, 0.05, 0.21, CAB + doorT + 0.004, 1.375, Z(u), 0.006),
      block(0.022, 0.026, 0.17, CAB + doorT + 0.034, 1.383, Z(u), 0.008), block(0.03, 0.03, 0.028, CAB + doorT + 0.018, 1.38, Z(u) + 0.07, 0.006), block(0.03, 0.03, 0.028, CAB + doorT + 0.018, 1.38, Z(u) - 0.07, 0.006),
      turned([[0.014, 0], [0.014, 0.006], [0, 0.006]], [CAB + doorT + 0.044, 1.383, Z(u - 0.05)], [1, 0, 0], 10),
    ));
  }
  for (const [u, y] of [[0.8, 1.46], [0.8, 0.86], [2.655, 1.76], [2.655, 1.18]] as P2[]) {
    const x = cabX(y) + 0.02;
    for (const s of [1, -1]) parts.add(mats.black, ...pair(block(0.03, 0.115, 0.055, x + 0.006, y, Z(u) + s * 0.05, 0.006)));
    parts.add(mats.black, ...pair(turned([[0, -0.068], [0.019, -0.068], [0.019, 0.068], [0, 0.068]], [x + 0.022, y, Z(u)], [0, 1, 0], 12)));
    parts.add(mats.zinc, ...pair(bolts([[x + 0.02, y + 0.033, Z(u) + 0.058], [x + 0.02, y - 0.033, Z(u) + 0.058], [x + 0.02, y + 0.033, Z(u) - 0.058], [x + 0.02, y - 0.033, Z(u) - 0.058]], [1, 0, 0], 0.009, 0.006)));
  }

  // ---- Roof: ribs, gutter rails, corner lamps, air filter mast, whip antenna. ----
  for (const x of [0.66, 0.55]) armour(...pair(block(0.022, 0.012, Z(1.3) - Z(2.6), x, ROOF + 0.004, (Z(1.3) + Z(2.6)) / 2, 0.004)));
  parts.add(mats.black, ...pair(
    tube({ x: CAB_TOP - 0.035, y: ROOF + 0.03, z: Z(1.28) }, { x: CAB_TOP - 0.035, y: ROOF + 0.03, z: Z(2.6) }, 0.014, 10),
    ...[1.34, 1.75, 2.15, 2.54].map((u) => block(0.035, 0.032, 0.05, CAB_TOP - 0.035, ROOF + 0.012, Z(u), 0.005)),
  ));
  parts.add(mats.black, turned([[0.05, 0], [0.05, 0.03], [0.026, 0.05], [0.026, 0.12], [0.014, 0.16], [0, 0.16]], [0.66, ROOF, Z(2.56)], [0, 1, 0], 14));
  parts.add(mats.black, tube({ x: 0.66, y: ROOF + 0.15, z: Z(2.56) }, { x: 0.68, y: ROOF + 1.55, z: Z(2.56) - 0.1 }, 0.0055, 5));
  armour(turned([[0.045, 0], [0.045, 0.1], [0.06, 0.105], [0.06, 0.135], [0, 0.15]], [-0.62, ROOF, Z(2.56)], [0, 1, 0], 16));
  // Roof ring's fixed race, and the dark hatch under it.
  const ringZ = Z(RING_U);
  armour(turned([[0.5, 0], [0.5, 0.03], [0.46, 0.036], [0.42, 0.036], [0.42, 0]], [0, ROOF, ringZ], [0, 1, 0], 48));
  parts.add(mats.liner, placed(new THREE.CircleGeometry(0.43, 32).rotateX(-Math.PI / 2), 0, ROOF + 0.006, ringZ));

  // ---- Bonnet: tread plate with a V front edge and a raised middle, overhanging the nose. ----
  const noseU = (x: number) => (Math.abs(x) <= 0.46 ? -0.6 : -0.6 + ((Math.abs(x) - 0.46) / 0.49) * 0.17);
  const deck = (u: number) => (u < 0 ? 1.462 + u * 0.075 : 1.462 + u * 0.062);
  const HX = 0.945;
  const lid = (grow: number, drop: number): P3[] => [
    [0.46, noseU(0) - grow], [HX + grow, noseU(0.95) - grow * 0.4], [HX + grow, 0.05], [HX - 0.025 + grow, 0.7], [-HX + 0.025 - grow, 0.7], [-HX - grow, 0.05], [-HX - grow, noseU(0.95) - grow * 0.4], [-0.46, noseU(0) - grow],
  ].map(([x, u]): P3 => [x, deck(u) - drop, Z(u)]);
  armour(treadUV(loops([lid(0.012, 0.034), lid(0.012, 0)], 0.007)));
  const hump = (d: number, up: number): P3[] => ([[0.2 - d, -0.3 + d], [0.36 - d, 0.6], [-0.36 + d, 0.6], [-0.2 + d, -0.3 + d]] as P2[]).map(([x, u]) => [x, deck(u) + up * (u < 0 ? 0.5 : 1), Z(u)]);
  armour(treadUV(loops([hump(0, -0.01), hump(0.03, 0.028)], 0.005)));
  armour(bolts([-0.78, -0.46, 0, 0.46, 0.78].map((x): P3 => [x, deck(0.64) + 0.001, Z(0.64)]), [0, 1, 0], 0.01, 0.006));
  // Scuttle between the bonnet and the screen, sloping plates up to the A-pillars.
  armour(loops([[[-CAB, 1.44, Z(0.68)], [CAB, 1.44, Z(0.68)], [CAB, 1.44, Z(0.8)], [-CAB, 1.44, Z(0.8)]], [[-CAB, 1.512, Z(0.7)], [CAB, 1.512, Z(0.7)], [CAB, 1.545, Z(0.78)], [-CAB, 1.545, Z(0.78)]]], 0.006));

  // ---- Nose: dark engine bay behind angled plates; slotted grille, lamps sunk in round recesses. ----
  parts.add(mats.liner, slabB([[-0.9, Z(-0.36)], [-0.43, Z(-0.53)], [0.43, Z(-0.53)], [0.9, Z(-0.36)], [0.9, Z(0.5)], [-0.9, Z(0.5)]], 1.09, 1.4, 0));
  const top = 1.385, nz = Z(-0.6);
  const hole = (pts: P2[]) => {
    const h = new THREE.Path();
    pts.forEach(([x, y], i) => (i ? h.lineTo(x, y) : h.moveTo(x, y)));
    h.closePath();
    return h;
  };
  const sheet = (o: P2[], holes: THREE.Path[], t = 0.022) => {
    const s = new THREE.Shape(o.map(([x, y]) => new THREE.Vector2(x, y)));
    s.holes.push(...holes);
    return new THREE.ExtrudeGeometry(s, { depth: t - 0.008, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelOffset: -0.004, bevelSegments: 1, curveSegments: 14 }).translate(0, 0, 0.004);
  };
  // Slots lean in towards the bottom; the middle one is the open V under the latch.
  const slot = (xt: number, xb: number, w: number) => hole([[xt - w / 2, 1.345], [xt + w / 2, 1.345], [xb + w / 2, 1.12], [xb - w / 2, 1.12]]);
  const slots = [0.395, 0.29, 0.185].flatMap((x) => [1, -1].map((s) => slot(s * x, s * (x - 0.062), 0.066)));
  slots.push(hole([[-0.112, 1.345], [-0.075, 1.345], [-0.035, 1.285], [0.035, 1.285], [0.075, 1.345], [0.112, 1.345], [0.045, 1.12], [-0.045, 1.12]]));
  armour(sheet([[-0.465, 1.075], [0.465, 1.075], [0.465, top], [-0.465, top]], slots).translate(0, 0, nz - 0.022));
  // Lamp plates turned back towards the wings.
  const wing = Math.atan2(Z(-0.6) - Z(-0.43), 0.49), wl = Math.hypot(0.49, 0.17);
  const lampAt: P2[] = [[0.135, 1.235], [0.355, 1.27]];
  const round = (x: number, y: number, r: number) => {
    const h = new THREE.Path();
    h.absarc(x, y, r, 0, Math.PI * 2, true);
    return h;
  };
  const turn = (g: THREE.BufferGeometry) => g.rotateY(wing).translate(0.46, 0, nz);
  armour(...pair(turn(sheet([[0, 1.075], [wl, 1.135], [wl, top], [0, top]], lampAt.map(([x, y]) => round(x, y, 0.094))).translate(0, 0, -0.022))));
  const bolt2: P2[] = [[0.03, 1.105], [0.245, 1.352], [0.035, 1.352], [0.24, 1.135], [wl - 0.03, 1.355], [wl - 0.03, 1.165]];
  armour(...pair(turn(bolts(bolt2.map(([x, y]): P3 => [x, y, 0]), [0, 0, 1], 0.011, 0.007))));
  armour(bolts([[-0.44, 1.1, nz], [0.44, 1.1, nz], [-0.44, 1.36, nz], [0.44, 1.36, nz]], [0, 0, 1], 0.011, 0.007));
  const sealedBeam = (x: number, y: number, r: number): [THREE.BufferGeometry, THREE.Material][] => [
    [turned([[r * 0.32, -r * 0.7], [r * 0.7, -r * 0.42], [r * 0.93, -0.004]], [x, y, 0], [0, 0, 1], 28).scale(1, 1, 1), mats.bowl],
    [turned([[r * 0.33, -r * 0.62], [0, -r * 0.55]], [x, y, 0], [0, 0, 1], 16), L.headLamp],
    [new THREE.SphereGeometry(r * 1.6, 24, 6, 0, Math.PI * 2, 0, 0.67).rotateX(Math.PI / 2).translate(x, y, -r * 1.6 * Math.cos(0.67)), lens],
    [new THREE.TorusGeometry(r, 0.006, 6, 32).translate(x, y, 0), mats.steel],
  ];
  for (const [x, y] of lampAt) {
    armour(...pair(turn(turned([[0.094, 0], [0.079, -0.03], [0.076, -0.045]].reverse() as P2[], [x, y, -0.004], [0, 0, 1], 28))));
    for (const [g, m] of sealedBeam(x, y, 0.074)) parts.add(m, ...pair(turn(g.translate(0, 0, -0.026))));
  }
  // Radiator pack and fan behind the slots and the winch opening.
  const rz = nz - 0.075;
  parts.add(mats.liner, box(0.94, 0.62, 0.01, 0, 1.06, rz - 0.03));
  for (let i = 0; i < 24; i++) parts.add(mats.steel, box(0.66, 0.008, 0.02, 0, 0.8 + i * 0.024, rz));
  for (const r of [0.05, 0.09, 0.13, 0.165]) parts.add(mats.black, placed(new THREE.TorusGeometry(r, 0.004, 4, 28), 0, 1.09, rz + 0.025));
  for (let i = 0; i < 12; i++) parts.add(mats.black, box(0.006, 0.33, 0.006, 0, 1.09, rz + 0.025, 0, 0, (i / 12) * Math.PI));
  parts.add(mats.black, turned([[0.05, 0], [0.05, 0.02], [0, 0.026]], [0, 1.09, rz + 0.02], [0, 0, 1], 18));
  // Over-centre latches with red grips: one on the nose, two each side of the bonnet.
  const latch = (g: (q: THREE.BufferGeometry) => THREE.BufferGeometry[]) => {
    parts.add(mats.zinc, ...g(block(0.034, 0.05, 0.012, 0, 0.03, 0.008, 0.003)), ...g(tube({ x: 0.012, y: 0.045, z: 0.018 }, { x: 0.012, y: -0.03, z: 0.022 }, 0.0045, 5)), ...g(tube({ x: -0.012, y: 0.045, z: 0.018 }, { x: -0.012, y: -0.03, z: 0.022 }, 0.0045, 5)), ...g(block(0.036, 0.022, 0.014, 0, -0.028, 0.02, 0.003)));
    parts.add(mats.red, ...g(block(0.018, 0.058, 0.013, 0, -0.066, 0.02, 0.005)));
  };
  latch((q) => [q.translate(0, 1.375, nz)]);
  for (const u of [-0.16, 0.5]) latch((q) => pair(q.rotateY(Math.PI / 2).translate(HX + 0.004, deck(u) - 0.045, Z(u))));

  // Side of the engine bay, from the lamp plate back to the door.
  const wingSide: P2[] = [[-0.425, 1.1], [-0.425, 1.4], [0.05, 1.44], [0.72, 1.48], [0.76, 1.46], [0.8, 1.46], [0.8, SILL], [0.62, SILL], [0.4, 1.12]];
  armour(...pair(prism(wingSide.map(([u, y]): P2 => [Z(u), y]), HX - 0.045, HX - 0.008, 0.005)));
  armour(...pair(block(HX - CAB, 0.78, 0.03, (HX + CAB) / 2 - 0.01, 1.08, Z(0.805), 0.006)));
  // Combustion air box on the right (driver's) side, louvred.
  {
    const x = -HX, u0 = 0.0, u1 = 0.29, y0 = 1.255, y1 = 1.43;
    armour(loops([[[x, y0 - 0.02, Z(u0 - 0.03)], [x, y1 + 0.02, Z(u0 - 0.03)], [x, y1 + 0.02, Z(u1 + 0.03)], [x, y0 - 0.02, Z(u1 + 0.03)]], [[x - 0.045, y0, Z(u0)], [x - 0.045, y1, Z(u0)], [x - 0.045, y1, Z(u1)], [x - 0.045, y0, Z(u1)]]], 0.008));
    parts.add(mats.liner, box(0.004, y1 - y0 - 0.04, Z(u0) - Z(u1) - 0.04, x - 0.047, (y0 + y1) / 2, (Z(u0) + Z(u1)) / 2));
    for (let i = 0; i < 11; i++) parts.add(mats.mould, block(0.014, y1 - y0 - 0.035, 0.008, x - 0.052, (y0 + y1) / 2, Z(u0 + 0.035 + i * 0.022), 0.002, 0, 0.5));
  }

  // ---- Black mouldings: faceted arches, the front corners down to the bumper, the rear band. ----
  /** An arch moulding through stations of [top u, top y, bottom u, bottom y]. */
  const arch = (st: [number, number, number, number][]) => loops(st.map(([tu, ty, bu, by]): P3[] => {
    const mu = (k: number) => tu + (bu - tu) * k, my = (k: number) => ty + (by - ty) * k;
    return [[0.9, ty, Z(tu)], [0.955, ty, Z(tu)], [0.984, my(0.3), Z(mu(0.3))], [0.98, by, Z(bu)], [0.94, by - 0.004, Z(bu)], [0.72, my(0.8), Z(mu(0.8))]];
  }), 0.007);
  parts.add(mats.mould, ...pair(arch([[-0.45, 1.1, -0.45, 1.0], [-0.16, 1.215, -0.2, 1.065], [0.42, 1.315, 0.27, 1.105], [0.66, 1.265, 0.42, 0.9], [0.735, 0.745, 0.49, 0.745]])));
  parts.add(mats.mould, ...pair(arch([[2.49, 0.745, 2.64, 0.745], [2.79, 1.27, 2.89, 1.09], [2.95, 1.315, 3.05, 1.105], [3.78, 1.315, 3.78, 1.105]])));
  // Arch bolts, the slot in the front moulding's tail, amber repeaters.
  const archBolts: P2[] = [[-0.3, 1.09], [-0.05, 1.15], [0.2, 1.19], [0.56, 0.86], [0.64, 0.86], [2.62, 0.86], [2.76, 1.1], [3.1, 1.17], [3.4, 1.17], [3.65, 1.17]];
  parts.add(mats.steel, ...pair(bolts(archBolts.map(([u, y]): P3 => [0.981, y, Z(u)]), [1, 0, 0], 0.0095, 0.006)));
  parts.add(mats.liner, ...pair(block(0.012, 0.13, 0.04, 0.978, 1.1, Z(0.6), 0.004)));
  for (const s of [1, -1]) parts.add(s > 0 ? L.indL : L.indR, block(0.016, 0.038, 0.11, s * 0.983, 1.232, Z(0.44), 0.006));
  // Front corner: the moulding runs along under the lamp plates and drops to the fog lamps and bumper.
  const corner: P2[] = [[0.455, 1.07], [0.95, 1.13], [0.968, 1.01], [0.8, 0.955], [0.7, 0.78], [0.62, 0.66], [0.43, 0.63]];
  const cz = (x: number, d: number) => Z(noseU(x)) + d;
  parts.add(mats.mould, ...pair(loops([corner.map(([x, y]): P3 => [x, y, cz(x, -0.09)]), corner.map(([x, y]): P3 => [x, y, cz(x, 0.012)])], 0.008)));
  // Fog lamps, corner indicators in bezels, convoy light blocks.
  for (const [g, m] of sealedBeam(0, 0, 0.07)) parts.add(m, ...pair(g.translate(0.575, 0.805, Z(-0.6) + 0.075)));
  parts.add(mats.black, ...pair(turned([[0.03, -0.075], [0.066, -0.05], [0.076, 0], [0.071, 0.004]], [0.575, 0.805, Z(-0.6) + 0.073], [0, 0, 1], 24), block(0.03, 0.06, 0.05, 0.575, 0.725, Z(-0.6) + 0.02, 0.006)));
  for (const s of [1, -1]) {
    const x = s * 0.905, z = cz(0.905, 0.012);
    parts.add(mats.black, turned([[0.046, 0], [0.046, 0.03], [0.036, 0.042]], [x, 1.06, z], [s * 0.3, 0, 1], 20));
    parts.add(s > 0 ? L.indL : L.indR, turned([[0.036, 0.034], [0.03, 0.052], [0, 0.06]], [x, 1.06, z], [s * 0.3, 0, 1], 18));
    parts.add(mats.black, block(0.15, 0.05, 0.055, s * 0.755, 1.045, cz(0.755, 0.025), 0.012, 0, s * wing));
    parts.add(mats.steel, bolts([[s * 0.9, 0.99, cz(0.9, 0.012)], [s * 0.72, 0.89, cz(0.72, 0.012)], [s * 0.49, 1.03, cz(0.49, 0.012)], [s * 0.49, 0.68, cz(0.49, 0.012)]], [0, 0, 1], 0.011, 0.007));
  }
  // Bumper channel, winch with its rope and hook, number plate, mesh guard under it.
  const fz = nz + 0.03;
  parts.add(mats.black, block(0.9, 0.16, 0.09, 0, 0.745, fz, 0.01), block(0.88, 0.02, 0.17, 0, 0.838, fz + 0.01, 0.006), ...pair(block(0.02, 0.27, 0.17, 0.44, 0.8, fz + 0.005, 0.005)));
  parts.add(mats.steel, turned([[0, -0.115], [0.062, -0.115], [0.062, -0.1], [0.03, -0.1], [0.03, 0.1], [0.062, 0.1], [0.062, 0.115], [0, 0.115]], [0.06, 0.925, fz + 0.01], [1, 0, 0], 20));
  parts.add(mats.zinc, ...Array.from({ length: 11 }, (_, i) => placed(new THREE.TorusGeometry(0.043, 0.0095, 6, 18).rotateY(Math.PI / 2), 0.06 - 0.09 + i * 0.018, 0.925, fz + 0.01)));
  const motor = new THREE.MeshStandardMaterial({ color: 0x6f7d88, roughness: 0.4, metalness: 0.8 });
  parts.add(motor, turned([[0, 0], [0.052, 0], [0.058, 0.012], [0.058, 0.17], [0.045, 0.19], [0, 0.19]], [-0.06, 0.925, fz + 0.01], [-1, 0, 0], 20), turned([[0, 0], [0.064, 0], [0.064, 0.05], [0.055, 0.056], [0.055, 0.12], [0, 0.13]], [0.18, 0.925, fz + 0.01], [1, 0, 0], 20));
  parts.add(motor, tube({ x: -0.06, y: 0.985, z: fz + 0.03 }, { x: 0.18, y: 0.985, z: fz + 0.03 }, 0.008, 6), tube({ x: -0.06, y: 0.87, z: fz + 0.055 }, { x: 0.18, y: 0.87, z: fz + 0.055 }, 0.008, 6));
  parts.add(mats.black, block(0.2, 0.09, 0.1, -0.33, 0.9, fz, 0.016), pathTube([V(-0.3, 0.945, fz + 0.03), V(-0.22, 1.0, fz + 0.05), V(-0.14, 0.965, fz + 0.03)], 0.007, 10, 6));
  parts.add(mats.zinc, block(0.2, 0.045, 0.02, 0.06, 0.835, fz + 0.09, 0.008), placed(new THREE.TorusGeometry(0.03, 0.009, 7, 16, Math.PI * 1.55), 0.29, 0.79, fz + 0.09, 0, 0.35, 1.9), tube({ x: 0.12, y: 0.84, z: fz + 0.1 }, { x: 0.28, y: 0.815, z: fz + 0.1 }, 0.007, 6));
  parts.add(mats.red, block(0.026, 0.24, 0.006, 0.3, 0.655, fz + 0.075, 0.002, 0.05));
  const stencilMat = new THREE.MeshStandardMaterial({ map: stencil(look.plate), roughness: 0.6 });
  parts.add(mats.black, block(0.5, 0.115, 0.014, -0.05, 0.735, fz + 0.052, 0.005));
  parts.add(stencilMat, decal(0.47, 0.088, V(-0.05, 0.735, fz + 0.0605), V(0, 0, 1), V(1, 0, 0), [0, 0, 1, 1]));
  const gTop = 0.655, gBot = 0.475, wire: THREE.BufferGeometry[] = [];
  const gx = (y: number) => 0.6 - ((gTop - y) / (gTop - gBot)) * 0.11, gz = (y: number) => fz + 0.02 - ((gTop - y) / (gTop - gBot)) * 0.05;
  for (const y of [gTop, gBot]) wire.push(block(gx(y) * 2, 0.022, 0.022, 0, y, gz(y), 0.004));
  for (const s of [1, -1]) wire.push(tube({ x: s * gx(gTop), y: gTop, z: gz(gTop) }, { x: s * gx(gBot), y: gBot, z: gz(gBot) }, 0.012, 6));
  for (const x of [-0.3, 0.3, -0.1, 0.1]) wire.push(tube({ x, y: gTop, z: gz(gTop) }, { x: x * 0.95, y: gBot, z: gz(gBot) }, 0.009, 5));
  for (let i = 1; i < 9; i++) { const y = gBot + (i / 9) * (gTop - gBot); wire.push(box(gx(y) * 2, 0.004, 0.004, 0, y, gz(y))); }
  for (let i = 0; i < 44; i++) { const x = -0.48 + i * 0.0223; wire.push(box(0.004, gTop - gBot, 0.004, x, (gTop + gBot) / 2, gz((gTop + gBot) / 2), -0.27)); }
  parts.add(mats.black, ...wire);
  parts.add(mats.liner, flatPoly([[-0.56, gTop, fz - 0.05], [0.56, gTop, fz - 0.05], [0.46, gBot, fz - 0.09], [-0.46, gBot, fz - 0.09]], [0, 0, 1]));

  // ---- Mirrors: tall truck heads standing on the bonnet's edge. ----
  for (const s of [1, -1]) {
    const m = (g: THREE.BufferGeometry) => (s > 0 ? g : mirrored(g)), z = Z(-0.02), x = HX - 0.02;
    parts.add(mats.black, m(loops([[[x - 0.06, 1.46, z + 0.1], [x + 0.09, 1.46, z + 0.07], [x + 0.09, 1.46, z - 0.08], [x - 0.06, 1.46, z - 0.08]], [[x - 0.03, 1.51, z + 0.05], [x + 0.07, 1.52, z + 0.04], [x + 0.07, 1.52, z - 0.05], [x - 0.03, 1.51, z - 0.05]]], 0.008)));
    const sec = (y: number, w: number, d: number, dx: number, dz: number): P3[] => ([[-0.5, -0.5], [0.5, -0.5], [0.42, 0.25], [0.2, 0.5], [-0.2, 0.5], [-0.42, 0.25]] as P2[]).map(([a, b]) => [x + 0.03 + dx + a * w, y, z + dz + b * d]);
    parts.add(mats.black, m(loops([sec(1.505, 0.07, 0.07, 0, 0), sec(1.55, 0.09, 0.08, 0.005, 0), sec(1.585, 0.17, 0.11, 0.015, 0), sec(1.74, 0.185, 0.12, 0.03, -0.012), sec(1.82, 0.17, 0.1, 0.034, -0.02), sec(1.845, 0.12, 0.06, 0.034, -0.024)], 0.012)));
    parts.add(mats.bowl, m(plateZ([[x - 0.027, 1.605], [x + 0.12, 1.605], [x + 0.135, 1.8], [x - 0.012, 1.8]], z - 0.081, z - 0.075, 0.002)));
  }

  // ---- Sills, steps. ----
  armour(...pair(block(0.06, 0.05, Z(0.74) - Z(2.44), CAB - 0.012, SILL + 0.022, (Z(0.74) + Z(2.44)) / 2, 0.008)));
  armour(...pair(bolts([0.9, 1.15, 1.4, 1.65, 1.9, 2.15].map((u): P3 => [CAB + 0.018, SILL + 0.026, Z(u)]), [1, 0, 0], 0.01, 0.006)));
  for (const u of [0.98, 1.72, 2.3]) parts.add(mats.black, ...pair(block(0.02, 0.09, 0.035, CAB + 0.024, SILL - 0.005, Z(u), 0.005)));
  parts.add(mats.mould, ...pair(loops([0.6, 2.46].map((u): P3[] => [[0.76, 0.555, Z(u)], [0.95, 0.545, Z(u)], [0.985, 0.565, Z(u)], [0.98, 0.592, Z(u)], [0.78, 0.602, Z(u)]]), 0.006)));
  for (let i = 0; i < 6; i++) parts.add(mats.black, ...pair(box(0.008, 0.006, Z(0.72) - Z(2.36), 0.82 + i * 0.025, 0.6, (Z(0.72) + Z(2.36)) / 2)));
  parts.add(mats.steel, ...pair(...[0.63, 2.43].map((u) => block(0.225, 0.052, 0.075, 0.872, 0.575, Z(u), 0.014))));
  for (const u of [0.95, 1.55, 2.15]) parts.add(mats.black, ...pair(tube({ x: 0.55, y: 0.66, z: Z(u) }, { x: 0.86, y: 0.57, z: Z(u) }, 0.016, 6)));

  // ---- Load bed: a bin each side with a rubber top edge, chequered floor, drop tailgate. ----
  const bedY = 1.27, bin: P2[] = [[2.69, 1.25], [2.77, 1.525], [3.74, 1.51], [3.79, 1.25]];
  armour(...pair(prism(bin.map(([u, y]): P2 => [Z(u), y]), 0.46, 0.93, 0.01)));
  parts.add(mats.black, ...pair(prism(([[2.765, 1.52], [2.775, 1.54], [3.745, 1.525], [3.745, 1.505]] as P2[]).map(([u, y]) => [Z(u), y]), 0.452, 0.938, 0.005)));
  parts.add(mats.black, ...pair(pathTube([V(0.88, 1.31, Z(3.79)), V(0.88, 1.34, Z(3.81)), V(0.88, 1.45, Z(3.79)), V(0.88, 1.48, Z(3.765))], 0.01, 12, 6)));
  armour(...pair(bolts([[0.52, 1.33, Z(3.775)], [0.7, 1.33, Z(3.775)], [0.52, 1.47, Z(3.752)], [0.7, 1.47, Z(3.752)]], [0, 0, -1], 0.011, 0.007), bolts([2.86, 3.1, 3.4, 3.66].map((u): P3 => [0.93, 1.49, Z(u)]), [1, 0, 0], 0.011, 0.007)));
  parts.add(mats.zinc, ...pair(block(0.012, 0.07, 0.03, 0.936, 1.44, Z(2.98), 0.004)));
  parts.add(mats.liner, slabB([[-0.93, Z(2.6)], [0.93, Z(2.6)], [0.93, Z(3.77)], [-0.93, Z(3.77)]], 1.12, bedY - 0.02, 0));
  parts.add(mats.mould, box(0.92, 0.01, Z(2.7) - Z(3.78), 0, bedY - 0.012, (Z(2.7) + Z(3.78)) / 2));
  for (let i = 0; i < 9; i++) parts.add(mats.black, box(0.03, 0.008, Z(2.72) - Z(3.76), -0.4 + i * 0.1, bedY - 0.004, (Z(2.72) + Z(3.76)) / 2));
  // Pioneer shovel clipped to the right bin, blade to the rear.
  {
    const x = -0.952;
    parts.add(mats.black, tube({ x, y: 1.455, z: Z(2.84) }, { x, y: 1.4, z: Z(3.44) }, 0.0155, 8), prism(([[3.4, 1.44], [3.43, 1.47], [3.62, 1.46], [3.67, 1.39], [3.61, 1.315], [3.43, 1.33], [3.4, 1.37]] as P2[]).map(([u, y]) => [Z(u), y]), x - 0.012, x - 0.003, 0.004), block(0.022, 0.13, 0.024, x, 1.457, Z(2.82), 0.007));
    parts.add(mats.canvas, ...[3.0, 3.3].map((u) => block(0.04, 0.05, 0.03, x + 0.008, 1.455 - (u - 2.84) * 0.092, Z(u), 0.008)));
  }
  // Pillar between the cab and the bins, dark lower down behind the arch.
  armour(...pair(block(0.03, 0.4, Z(2.55) - Z(2.84), CAB - 0.03, 1.36, (Z(2.55) + Z(2.84)) / 2, 0.004)));
  parts.add(mats.liner, ...pair(box(0.02, 0.6, Z(2.3) - Z(2.86), CAB - 0.05, 0.98, (Z(2.3) + Z(2.86)) / 2)));
  // Band round the back: chamfered corners either side of the gate.
  parts.add(mats.mould, ...pair(loops([
    [[0.472, 1.105, Z(3.86)], [0.472, 1.25, Z(3.865)], [0.472, 1.315, Z(3.82)], [0.472, 1.315, Z(3.72)], [0.472, 1.105, Z(3.72)]],
    [[0.86, 1.105, Z(3.86)], [0.86, 1.25, Z(3.865)], [0.85, 1.315, Z(3.82)], [0.85, 1.315, Z(3.72)], [0.86, 1.105, Z(3.72)]],
    [[0.98, 1.105, Z(3.775)], [0.984, 1.25, Z(3.775)], [0.955, 1.315, Z(3.76)], [0.94, 1.315, Z(3.7)], [0.94, 1.105, Z(3.7)]],
  ], 0.008)));
  parts.add(mats.steel, ...pair(bolts([[0.55, 1.16, Z(3.8625)], [0.78, 1.16, Z(3.8625)]], [0, 0, -1], 0.011, 0.007)));
  parts.add(mats.mould, loops([
    ([[0.4, 0.955], [0.462, 1.1], [0.462, 1.25], [0.45, 1.315], [-0.45, 1.315], [-0.462, 1.25], [-0.462, 1.1], [-0.4, 0.955]] as P2[]).map(([x, y]): P3 => [x, y, Z(3.74)]),
    ([[0.4, 0.97], [0.462, 1.1], [0.462, 1.25], [0.45, 1.3], [-0.45, 1.3], [-0.462, 1.25], [-0.462, 1.1], [-0.4, 0.97]] as P2[]).map(([x, y]): P3 => [x, y, Z(3.85)]),
  ], 0.012));
  // Blank name plate (raised trapezium), the gate's pull, red latches.
  parts.add(mats.black, plateZ([[-0.3, 1.255], [0.3, 1.255], [0.23, 1.165], [-0.23, 1.165]], Z(3.862), Z(3.846), 0.006), block(0.2, 0.022, 0.03, 0, 1.115, Z(3.862), 0.008));
  for (const s of [1, -1]) latch((q) => [q.rotateY(Math.PI).translate(s * 0.44, 1.02, Z(3.856))]);
  // Tail boxes: body colour, cut under towards the wheels; lamps outboard, exhaust through the right one.
  const tail = (x: number): P3[] => ([[3.44, 1.095], [3.855, 1.095], [3.862, 0.86], [3.8, 0.765], [3.57, 0.745]] as P2[]).map(([u, y]) => [x, y, Z(u)]);
  const tailOut: P3[] = ([[3.46, 1.095], [3.76, 1.095], [3.76, 0.86], [3.73, 0.78], [3.57, 0.76]] as P2[]).map(([u, y]) => [0.945, y, Z(u)]);
  armour(...pair(loops([tail(0.475), tail(0.8), tailOut], 0.01)));
  armour(...pair(bolts([[0.51, 1.06, Z(3.858)], [0.51, 0.87, Z(3.862)], [0.76, 1.06, Z(3.857)]], [0, 0, -1], 0.01, 0.006)));
  const ex = V(-0.585, 0.955, Z(3.86));
  parts.add(mats.liner, placed(new THREE.CircleGeometry(0.068, 24).rotateY(Math.PI), ex.x, ex.y, ex.z - 0.004));
  parts.add(mats.black, placed(new THREE.TorusGeometry(0.069, 0.006, 6, 28), ex.x, ex.y, ex.z - 0.005));
  parts.add(mats.steel, turned([[0.036, 0.05], [0.036, 0.0], [0.042, 0.0], [0.042, 0.05]].reverse() as P2[], [ex.x, ex.y, ex.z - 0.045], [0, 0, 1], 20));
  parts.add(mats.liner, placed(new THREE.CircleGeometry(0.037, 16).rotateY(Math.PI), ex.x, ex.y, ex.z - 0.012));
  for (const s of [1, -1]) {
    const x = s * 0.715, z = Z(3.86) - 0.018;
    parts.add(mats.black, block(0.088, 0.27, 0.03, x, 0.965, z + 0.008, 0.008));
    parts.add(s > 0 ? L.indL : L.indR, block(0.074, 0.075, 0.03, x, 1.05, z - 0.004, 0.008));
    parts.add(L.tailLamp, block(0.074, 0.1, 0.03, x, 0.96, z - 0.004, 0.008));
    parts.add(L.reverseLamp, block(0.074, 0.055, 0.03, x, 0.877, z - 0.004, 0.008));
  }
  // Rear cross-tube with the towing eye, folding steps, second number.
  parts.add(mats.black, tube({ x: -0.44, y: 0.9, z: Z(3.84) }, { x: 0.44, y: 0.9, z: Z(3.84) }, 0.036, 14), ...pair(block(0.03, 0.17, 0.16, 0.36, 0.88, Z(3.78), 0.006), block(0.2, 0.02, 0.13, 0.32, 0.77, Z(3.92), 0.006), tube({ x: 0.32, y: 0.77, z: Z(3.88) }, { x: 0.32, y: 0.88, z: Z(3.8) }, 0.014, 6)));
  parts.add(mats.steel, placed(new THREE.TorusGeometry(0.045, 0.014, 8, 20), 0, 0.88, Z(3.93), Math.PI / 2), block(0.07, 0.07, 0.09, 0, 0.88, Z(3.87), 0.008));
  parts.add(mats.black, plateZ([[-0.38, 0.6], [0.38, 0.6], [0.42, 0.85], [-0.42, 0.85]], Z(3.75), Z(3.735), 0.004));
  parts.add(stencilMat, decal(0.36, 0.068, V(0, 0.76, Z(3.7525)), V(0, 0, -1), V(-1, 0, 0), [0, 0, 1, 1]));

  // ---- Back of the cab: armoured window between two strapped lockers. ----
  const rb = Z(2.66);
  armour(...pair(loops([[[0.3, 1.575, rb + 0.02], [0.86, 1.575, rb + 0.02], [0.795, 1.93, rb + 0.02], [0.3, 1.93, rb + 0.02]], [[0.3, 1.575, rb - 0.3], [0.8, 1.575, rb - 0.3], [0.745, 1.93, rb - 0.3], [0.3, 1.93, rb - 0.3]], [[0.33, 1.585, rb - 0.36], [0.72, 1.585, rb - 0.36], [0.69, 1.915, rb - 0.36], [0.33, 1.915, rb - 0.36]]], 0.01)));
  parts.add(mats.black, ...pair(block(0.032, 0.36, 0.005, 0.53, 1.752, rb - 0.363, 0.002), block(0.032, 0.006, 0.36, 0.53, 1.933, rb - 0.18, 0.002)));
  const win: P3[] = [[-0.2, 1.59, rb - 0.006], [0.2, 1.59, rb - 0.006], [0.2, 1.87, rb - 0.003], [-0.2, 1.87, rb - 0.003]], winIn = insetLoop(win, 0.035);
  armour(frame(win, winIn, [0, 0, -1], 0.025, 0.004));
  parts.add(mats.liner, flatPoly(winIn, [0, 0, -1]));
  parts.add(glass, flatPoly(winIn.map(([x, y, z]): P3 => [x, y, z - 0.008]), [0, 0, -1]));
  // In the bed: two 20-litre jerry cans strapped to the left bin, a kit roll.
  for (const z of [Z(2.95), Z(3.14)]) {
    parts.add(mats.olive, block(0.33, 0.44, 0.155, 0.27, bedY + 0.225, z, 0.03));
    for (const s of [1, -1]) for (const f of [1, -1]) parts.add(mats.olive, box(0.34, 0.016, 0.01, 0.27, bedY + 0.22, z + f * 0.079, 0, 0, s * 0.86));
    for (const x of [0.2, 0.27, 0.34]) parts.add(mats.olive, block(0.016, 0.022, 0.12, x, bedY + 0.475, z, 0.006));
    parts.add(mats.olive, block(0.17, 0.05, 0.02, 0.27, bedY + 0.455, z, 0.006), turned([[0.024, 0], [0.024, 0.03], [0, 0.034]], [0.39, bedY + 0.44, z], [0.4, 1, 0], 12));
  }
  parts.add(mats.black, box(0.338, 0.02, Z(2.95) - Z(3.14) + 0.163, 0.27, bedY + 0.3, Z(3.045)));
  parts.add(mats.canvas, turned([[0, -0.36], [0.1, -0.35], [0.125, -0.32], [0.125, 0.32], [0.1, 0.35], [0, 0.36]], [-0.06, bedY + 0.115, Z(3.48)], [1, 0, 0.12], 18));
  for (const x of [-0.26, 0.14]) parts.add(mats.black, placed(new THREE.TorusGeometry(0.127, 0.008, 5, 22).rotateY(Math.PI / 2 - 0.12), x, bedY + 0.115, Z(3.48) + (x + 0.06) * 0.12));

  // ---- Underneath: hull floor, wells, chassis rails, axles, springs, exhaust, mud flaps. ----
  parts.add(mats.liner, slabB([[-0.6, Z(-0.3)], [0.6, Z(-0.3)], [0.6, Z(3.6)], [-0.6, Z(3.6)]], 0.66, 1.1, 0));
  parts.add(mats.liner, loops([[[-0.86, 0.68, Z(0.52)], [0.86, 0.68, Z(0.52)], [0.86, 1.2, Z(0.52)], [-0.86, 1.2, Z(0.52)]], [[-0.86, 0.68, Z(0.8)], [0.86, 0.68, Z(0.8)], [0.86, 1.2, Z(0.8)], [-0.86, 1.2, Z(0.8)]]], 0));
  parts.add(mats.liner, slabB([[-0.93, Z(-0.38)], [0.93, Z(-0.38)], [0.93, Z(0.5)], [-0.93, Z(0.5)]], 1.13, 1.16, 0), slabB([[-0.93, Z(2.62)], [0.93, Z(2.62)], [0.93, Z(3.6)], [-0.93, Z(3.6)]], 1.13, 1.16, 0));
  parts.add(mats.black, ...pair(block(0.075, 0.14, Z(-0.4) - Z(3.7), 0.4, 0.62, (Z(-0.4) + Z(3.7)) / 2, 0.01)));
  for (const zc of [zF, zR]) {
    parts.add(mats.black, ...pair(block(0.09, 0.2, 0.5, 0.36, 0.48, zc, 0.012)), block(0.7, 0.05, 0.1, 0, 0.4, zc + 0.19, 0.01), block(0.7, 0.05, 0.1, 0, 0.4, zc - 0.19, 0.01));
    parts.add(mats.black, turned([[0, -0.15], [0.09, -0.13], [0.13, -0.05], [0.13, 0.05], [0.09, 0.13], [0, 0.15]], [0.06, 0.5, zc], [1, 0, 0], 18));
    for (const s of [1, -1]) {
      parts.add(mats.steel, tube({ x: s * 0.18, y: 0.5, z: zc }, { x: s * (tx - 0.12), y: R, z: zc }, 0.024, 10));
      for (const f of [1, -1]) {
        parts.add(mats.black, tube({ x: s * 0.36, y: 0.42, z: zc + f * 0.2 }, { x: s * (tx - 0.14), y: R - 0.13, z: zc }, 0.022, 8));
        parts.add(mats.black, tube({ x: s * 0.42, y: 0.72, z: zc + f * 0.14 }, { x: s * (tx - 0.14), y: R + 0.15, z: zc }, 0.018, 8));
      }
      // Coil-over leaning in from the lower arm.
      const a = V(s * 0.6, 0.42, zc + 0.07), b = V(s * 0.5, 1.06, zc + 0.07), pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 60; i++) {
        const t = i / 60, q = t * Math.PI * 2 * 7;
        pts.push(a.clone().lerp(b, 0.2 + t * 0.75).add(V(Math.cos(q) * 0.058, 0, Math.sin(q) * 0.058)));
      }
      parts.add(mats.black, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 110, 0.0085, 5), tube(a, b, 0.026, 10));
    }
  }
  parts.add(mats.steel, tube({ x: 0.04, y: 0.55, z: Z(0.2) }, { x: 0.04, y: 0.55, z: Z(2.9) }, 0.032, 10));
  parts.add(mats.steel, turned([[0, -0.3], [0.09, -0.29], [0.1, -0.25], [0.1, 0.25], [0.09, 0.29], [0, 0.3]], [-0.55, 0.57, Z(1.55)], [0, 0, 1], 18), pathTube([V(-0.55, 0.57, Z(1.85)), V(-0.55, 0.6, Z(2.4)), V(-0.5, 0.86, Z(2.95)), V(-0.585, 0.955, Z(3.5)), V(-0.585, 0.955, Z(3.84))], 0.03, 28, 8));
  parts.add(mats.rubber, ...pair(block(0.32, 0.36, 0.012, 0.8, 0.57, Z(0.6), 0.004, 0.06), block(0.34, 0.3, 0.012, 0.79, 0.62, Z(3.52), 0.004, -0.42)));

  // ---- Inside: dash, wheel on the right, four seats, the driver. ----
  parts.add(mats.black, block(1.6, 0.18, 0.3, 0, 1.36, Z(0.93), 0.03));
  for (const x of [-0.44, 0.44]) for (const u of [1.5, 2.2]) {
    parts.add(mats.seat, block(0.48, 0.12, 0.46, x, 0.79, Z(u), 0.04), block(0.46, 0.56, 0.1, x, 1.09, Z(u + 0.27), 0.04, -0.14), block(0.26, 0.16, 0.08, x, 1.45, Z(u + 0.32), 0.03, -0.14));
  }
  const own = new Parts();
  const sw = V(-0.44, 1.27, Z(1.15));
  own.add(mats.black, placed(new THREE.TorusGeometry(0.18, 0.015, 8, 28), sw.x, sw.y, sw.z, -0.95), placed(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 14), sw.x, sw.y, sw.z, 0.62), box(0.33, 0.012, 0.03, sw.x, sw.y, sw.z, -0.95), tube(sw, { x: -0.44, y: 1.18, z: Z(0.92) }, 0.02, 8));
  own.addObject(soldier({
    hip: V(-0.44, 0.885, Z(1.52)), lean: -0.08,
    hands: [V(-0.29, 1.31, sw.z - 0.05), V(-0.59, 1.31, sw.z - 0.05)], feet: [V(-0.35, 0.72, Z(0.98)), V(-0.53, 0.72, Z(0.98))],
    shirt: 0x4a5130, pants: 0x4a5130,
  }));

  // ---- Wheels ----
  const wg = truckWheel(R, 0.318, look.rim < TRUCK_RIMS.length ? look.rim : 0);
  // Factory silver rims (older saves' default) come out olive steel on this one; forged alloy is shinier.
  const rimMat = new THREE.MeshStandardMaterial({
    color: look.rimColor === 0xc8ccd2 ? 0x2e331c : look.rimColor, roughness: look.rim === 2 ? 0.32 : 0.6, metalness: look.rim === 2 ? 0.8 : 0.35,
  });
  mounts.forEach(([x], i) => {
    const out = x > 0 ? 1 : -1;
    const list: [THREE.BufferGeometry, THREE.Material][] = [[wg.rubber, mats.rubber], [wg.rim, rimMat]];
    if (wg.dark) list.push([wg.dark, mats.liner]);
    for (const [g, m] of list) {
      const mesh = new THREE.Mesh(g, m);
      mesh.scale.x = out;
      mesh.castShadow = m === mats.rubber;
      mesh.receiveShadow = true;
      spinners[i].add(mesh);
    }
  });

  const shell = new THREE.Mesh(merge(skinGeo), paint);
  shell.castShadow = shell.receiveShadow = true;
  body.add(shell);
  parts.flush(body);
  for (const m of own.flush(body)) crew(m);

  // ---- Turret: traversing plate, two folding shields, 12.7 mm gun on its pedestal, gunner. ----
  const turret = new THREE.Group();
  turret.position.set(0, groundY + ROOF + 0.036, ringZ);
  const tp = new Parts();
  // Cast plate: a ring that runs forward into the pedestal's foot.
  const plan: P2[] = [];
  for (let i = 0; i <= 22; i++) {
    const a = Math.PI * 0.24 + (i / 22) * Math.PI * 1.52;
    plan.push([Math.sin(a) * 0.475, Math.cos(a) * 0.475]);
  }
  plan.push([-0.17, 0.6], [0.17, 0.6]);
  const inner2: P2[] = plan.map(([x, z]) => { const l = Math.hypot(x, z), k = Math.min(1, 0.375 / l); return [x * k, z * k]; });
  tp.add(mats.mould, frame(plan.map(([x, z]): P3 => [x, 0, z]), inner2.map(([x, z]): P3 => [x, 0, z]), [0, 1, 0], 0.055, 0.007));
  tp.add(mats.zinc, bolts(plan.filter((_, i) => i % 3 === 1).map(([x, z]): P3 => [x * 0.9, 0.055, z * 0.9]), [0, 1, 0], 0.01, 0.007));
  // Hatch halves stood up as side shields: straight top, D-shaped foot, stay with lightening holes.
  const D: P2[] = [[-0.42, 0.62], [0.4, 0.63], [0.36, 0.46], [0.27, 0.31], [0.12, 0.2], [-0.07, 0.18], [-0.24, 0.24], [-0.36, 0.38]];
  const lean = (g: THREE.BufferGeometry, s: number) => (s > 0 ? g : mirrored(g)).rotateZ(-s * 0.14).translate(s * 0.44, 0, -0.05);
  for (const s of [1, -1]) {
    tp.add(paint, ...[prism(D, -0.011, 0.011, 0.004), block(0.05, 0.03, 0.83, 0, 0.622, -0.01, 0.006), block(0.045, 0.24, 0.1, 0.02, 0.12, -0.04, 0.008), block(0.03, 0.42, 0.06, 0.024, 0.38, -0.04, 0.006)].map((g) => cleanUV(lean(g, s))));
    tp.add(mats.cabin, lean(prism(D.map(([z, y]): P2 => [z * 0.93, 0.4 + (y - 0.4) * 0.9]), -0.018, -0.0105, 0.002), s));
    tp.add(mats.black, ...[0.22, 0.3, 0.38, 0.46].map((y) => lean(turned([[0.014, 0], [0, 0.0005]], [0.0395, y, -0.04], [1, 0, 0], 12), s)), ...[-0.3, 0.29].map((z) => lean(block(0.03, 0.04, 0.04, 0.02, 0.58, z, 0.005), s)));
  }
  // Pedestal: ribbed socket and soft mount.
  const gz0 = 0.47, gy = 0.4;
  tp.add(mats.mould, turned([[0.1, 0.05], [0.1, 0.085], [0.075, 0.095], [0.07, 0.2], [0.078, 0.205], [0.078, 0.225], [0.062, 0.23], [0.058, 0.3], [0, 0.3]], [0, 0, gz0], [0, 1, 0], 22));
  tp.add(mats.steel, turned([[0.032, 0.28], [0.032, 0.34], [0, 0.34]], [0, 0, gz0], [0, 1, 0], 14));
  const gun = new THREE.Group();
  gun.position.set(0, gy, gz0);
  const gp = new Parts();
  const zAx: P3 = [0, 0, 1];
  gp.add(mats.gunmetal,
    block(0.098, 0.13, 0.5, 0, 0.005, -0.08, 0.007), block(0.108, 0.02, 0.3, 0, 0.076, -0.04, 0.006), block(0.112, 0.06, 0.14, 0, 0.035, 0.05, 0.008), // receiver, feed cover, feed way
    block(0.12, 0.15, 0.03, 0, 0, -0.345, 0.01), // back plate
    // Barrel support with its cooling slots, barrel, flash hider.
    turned([[0.034, 0], [0.034, 0.26], [0.028, 0.275]], [0, 0.02, 0.17], zAx, 16),
    turned([[0.0205, 0], [0.0205, 0.4], [0.0185, 0.42], [0.017, 0.78]], [0, 0.02, 0.42], zAx, 14),
    turned([[0.017, 0], [0.022, 0.01], [0.022, 0.05], [0.032, 0.14], [0.026, 0.14], [0.012, 0.06]], [0, 0.02, 1.2], zAx, 14),
    tube({ x: 0, y: 0.045, z: 0.4 }, { x: 0, y: 0.1, z: 0.4 }, 0.007, 6), tube({ x: 0.0, y: 0.1, z: 0.32 }, { x: 0.0, y: 0.1, z: 0.46 }, 0.013, 8), // carrying handle
    block(0.012, 0.05, 0.02, 0, 0.065, 1.12, 0.003), placed(new THREE.TorusGeometry(0.014, 0.003, 5, 14), 0, 0.1, 1.12), // fore sight
    block(0.05, 0.02, 0.05, 0, 0.095, -0.24, 0.004), block(0.04, 0.06, 0.006, 0, 0.125, -0.245, 0.002), // rear sight
    block(0.02, 0.035, 0.1, -0.06, 0.03, -0.12, 0.004), turned([[0.008, 0], [0.008, 0.05], [0, 0.052]], [-0.066, 0.03, -0.08], [-1, 0, 0], 8), // charging handle
  );
  for (let i = 0; i < 5; i++) for (let k = 0; k < 6; k++) gp.add(mats.liner, turned([[0.0075, 0], [0, 0.0004]], [Math.cos((k / 6) * 6.283) * 0.0342, 0.02 + Math.sin((k / 6) * 6.283) * 0.0342, 0.2 + i * 0.05], [Math.cos((k / 6) * 6.283), Math.sin((k / 6) * 6.283), 0], 8));
  for (const s of [1, -1]) gp.add(mats.black, turned([[0.0, -0.06], [0.017, -0.055], [0.019, 0], [0.017, 0.055], [0, 0.06]], [s * 0.062, 0.0, -0.415], [0, 1, -0.12], 12), block(0.02, 0.016, 0.07, s * 0.062, 0.058, -0.385, 0.004), block(0.02, 0.016, 0.07, s * 0.062, -0.058, -0.385, 0.004));
  gp.add(mats.steel, ...[1, -1].map((s) => block(0.012, 0.11, 0.2, s * 0.062, -0.05, 0.0, 0.004)), block(0.13, 0.016, 0.24, 0, -0.082, 0.0, 0.004)); // cradle
  // Belt box on the left with a short belt up into the feed way.
  gp.add(mats.olive, block(0.125, 0.19, 0.29, 0.155, -0.045, 0.05, 0.01), block(0.133, 0.02, 0.3, 0.155, 0.055, 0.05, 0.005));
  const brass = new THREE.MeshStandardMaterial({ color: 0xb08a3c, roughness: 0.4, metalness: 0.8 });
  for (let i = 0; i < 6; i++) gp.add(brass, tube({ x: 0.14 - i * 0.017, y: 0.075 + Math.sin(i * 0.6) * 0.012, z: -0.02 }, { x: 0.14 - i * 0.017, y: 0.075 + Math.sin(i * 0.6) * 0.012, z: 0.09 }, 0.0085, 6));
  flushPlain(gp, gun);
  turret.add(gun);
  // Gunner standing in the hatch, hands on the grips (turns with the ring).
  tp.addObject(soldier({
    hip: V(0, -0.36, -0.3), lean: 0.12,
    hands: [V(0.066, gy + 0.005, gz0 - 0.43), V(-0.066, gy + 0.005, gz0 - 0.43)], feet: [V(0.14, -1.0, -0.2), V(-0.14, -1.0, -0.2)],
    shirt: 0x4a5130, pants: 0x4a5130,
  }));
  flushPlain(tp, turret);
  aimWithCamera(turret, gun);

  // Underglow tubes under the hull's belly, between the arches.
  const glow = shadowAndGlow(root, groundY, def.width, def.length, look.underglow,
    { sill: 0.52, half: (zF - zR) / 2 - R - 0.2, zc: (zF + zR) / 2, inset: 0.2 });
  const car: BuiltCar = {
    root, pivots, spinners, paint, dentable: [shell], headLamp: L.headLamp, tailLamp: L.tailLamp, reverseLamp: L.reverseLamp, indL: L.indL, indR: L.indR, glow,
    headPos: [V(0.68, groundY + 1.25, nz + 0.02), V(-0.68, groundY + 1.25, nz + 0.02)],
    exhaust: V(ex.x, groundY + ex.y, ex.z - 0.06), groundY,
    seat: () => ({
      kind: 'truck', eye: V(-0.44, groundY + 1.7, Z(1.47)), back: V(-0.1, groundY + 1.7, Z(1.4)), pitch: 0.13,
      wheel: { p: V(-0.44, groundY + 1.3, Z(1.12)), tilt: 0.5, r: 0.19 }, dials: { p: V(-0.44, groundY + 1.45, Z(0.98)), tilt: 0.45, w: 0.26, h: 0.11, hood: true }, sleeve: 0x4a5130, shell,
    }),
  };
  return { car, turret };
}

/**
 * Turns the turret to where the camera looks and tips the gun with the camera's
 * pitch, slew-rate limited like a hand-traversed ring. Runs from the first mesh's
 * onBeforeRender, once per frame, only for the player's view (not the reflection
 * cube or shadow cameras).
 */
function aimWithCamera(turret: THREE.Group, gun: THREE.Group) {
  const trigger = turret.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh | undefined;
  if (!trigger) return;
  const dir = new THREE.Vector3(), inv = new THREE.Matrix4();
  let stamp = -1, last = 0, yaw = 0, pitch = 0;
  trigger.onBeforeRender = (renderer, _scene, camera) => {
    const cam = camera as THREE.PerspectiveCamera;
    if (!cam.isPerspectiveCamera || cam.parent?.type === 'CubeCamera') return;
    const f = (renderer as unknown as THREE.WebGPURenderer).info.frame;
    if (f === stamp || !turret.parent) return;
    stamp = f;
    const now = performance.now(), dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    cam.getWorldDirection(dir);
    inv.copy(turret.parent.matrixWorld).invert();
    dir.transformDirection(inv);
    const wantYaw = Math.atan2(dir.x, dir.z);
    const wantPitch = Math.max(-0.12, Math.min(0.45, Math.asin(Math.max(-1, Math.min(1, dir.y))) + 0.22));
    let d = (wantYaw - yaw) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    yaw += Math.max(-2.6 * dt, Math.min(2.6 * dt, d));
    pitch += Math.max(-1.2 * dt, Math.min(1.2 * dt, wantPitch - pitch));
    turret.rotation.y = yaw;
    gun.rotation.x = -pitch;
    turret.updateMatrixWorld(true);
  };
}
