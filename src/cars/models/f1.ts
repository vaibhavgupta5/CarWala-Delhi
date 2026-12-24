import * as THREE from 'three/webgpu';
import { float, max, mix, positionLocal, step, uniform, uv } from 'three/tsl';
import type { CarDef } from '../catalog';
import { paintMaterial, type BuiltCar, type CarLook } from '../CarModel';
import { crew } from '../../car/Seat';
import { rider } from '../Rides';
import { V, box, canvasTex, decal, lamps, merge, Parts, pathTube, placed, restGround, shadowAndGlow, surfaceHit, tube, tyre, wheelRig } from './kit';
import { bevelled, block, bolts, flushPlain, loops, mirrored, prism, skin, slabB, turned, type P2, type P3 } from './solid';

/**
 * The 2025 Ferrari SF-25 Formula 1 car, drawn off side and plan views and photographs: long low
 * nose ending in the front wing, bare-carbon lower chassis, wide swept inlets under a forward lip,
 * deeply undercut sidepods falling to a point ahead of the rear tyres, triangular airbox, sloping
 * engine cover with cooling louvres, halo, four-element front wing with rolled endplates, V-shaped
 * rear wing with DRS flap and swan-neck pylon, beam wings, floor fences, edge wing and diffuser,
 * pull-rod front suspension, brake ducts with the deflectors over the front tyres, and 18-inch
 * wheels under covers.
 *
 * Lengths are `u`, metres behind the front axle (the real wheelbase, 3.6 m); bodywork is skins
 * through nets of points (solid.skin). Paint is the body colour, the stripe colour is the
 * livery's: stripes 0 = bare carbon wings, 1 = the works slash and twin lines across the engine
 * cover with matching wing flaps, 2 = twin pinstripes nose to tail. No sponsors' or maker's marks.
 */

const std = (color: number, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const mats = {
  // Lacquered weave: dark, but it glints.
  carbon: new THREE.MeshPhysicalMaterial({ color: 0x0b0c0e, roughness: 0.55, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.25, specularIntensity: 0.6 }),
  carbonDark: std(0x090a0b, 0.6),
  rubber: std(0x18181a, 0.8),
  sidewall: std(0x101011, 0.6),
  band: std(0xe8c21a, 0.6),
  ti: std(0x7d8288, 0.4, 0.8),
  gold: std(0xc79a3a, 0.4, 0.8),
  pad: std(0x26282c, 0.8),
  exhaust: std(0x75624e, 0.4, 0.8),
  mirror: std(0x5d6670, 0.0, 1),
  led: std(0x1a0c0c, 0.6),
  visor: new THREE.MeshPhysicalMaterial({ color: 0x101820, roughness: 0.04, metalness: 0.5, clearcoat: 1 }),
};

let decalTex: THREE.Texture | null = null;
/** Atlas: race number (left quarter), wordmark (right three quarters). */
function decalMaterial() {
  decalTex ??= canvasTex(512, 128, (g) => {
    g.clearRect(0, 0, 512, 128);
    g.fillStyle = '#ffffff';
    g.font = 'italic 900 104px Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('07', 64, 68);
    g.font = 'italic 800 74px Arial, sans-serif';
    g.fillText('CARWALA', 320, 68);
  });
  return new THREE.MeshStandardMaterial({ map: decalTex, transparent: true, roughness: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}
const NUM: [number, number, number, number] = [0, 0, 0.25, 1];
const WORD: [number, number, number, number] = [0.27, 0.12, 1, 0.88];

/** Wheel faces offered for this car in the garage (look.rim): the five road-car rims don't fit 18-inch F1 wheels. */
export const F1_RIMS = ['Aero cover', 'Vaned cover', 'Open magnesium'] as const;

const pair = (...g: THREE.BufferGeometry[]) => g.flatMap((q) => [q, mirrored(q)]);

export function buildF1(def: CarDef, look: CarLook, mounts: [number, number, number][], wheelRadius: number, suspRest: number): BuiltCar {
  const root = new THREE.Group();
  const groundY = restGround(def.params, mounts, wheelRadius, suspRest);
  const body = new THREE.Group();
  body.position.y = groundY;
  root.add(body);
  const { pivots, spinners } = wheelRig(root, mounts);
  const zF = mounts[0][2], tx = Math.abs(mounts[0][0]), WB = zF - mounts[2][2];
  const R = wheelRadius, Z = (u: number) => zF - u;

  const paint = paintMaterial(look.color, look.finish);
  const pu = paint.carUniforms;
  const accentOn = look.stripes > 0;
  const accent = accentOn ? std(look.stripeColor, 0.4) : mats.carbon;
  if (look.stripes === 2) {
    pu.stripeColor.value.setHex(look.stripeColor);
    pu.stripeA.value = 0.085;
    pu.stripeB.value = -0.085;
    pu.stripeW.value = 0.014;
  } else if (look.stripes === 1) {
    // The slash across the engine cover (parts marked uv.x > 40), leaning back as it comes down.
    const node = paint as unknown as THREE.MeshPhysicalNodeMaterial;
    const s = float(zF).sub(positionLocal.z).sub(float(1).sub(positionLocal.y).mul(0.6));
    const bar = (a: number, b: number) => step(a, s).mul(step(s, b));
    const on = max(max(bar(1.99, 2.55), bar(1.87, 1.897)), bar(1.925, 1.952)).mul(step(40, uv().x));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    node.colorNode = mix(node.colorNode as any, uniform(new THREE.Color(look.stripeColor)), on) as any;
  }
  {
    // Bare carbon along the foot of the engine cover, behind the shoulder of the sidepods.
    const node = paint as unknown as THREE.MeshPhysicalNodeMaterial, u = float(zF).sub(positionLocal.z);
    const foot = step(positionLocal.y, float(0.565).add(u.sub(2.3).max(0).mul(-0.03))).mul(step(2.12, u.add(positionLocal.y.sub(0.5).mul(-0.9)))).mul(step(40, uv().x));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    node.colorNode = mix(node.colorNode as any, uniform(new THREE.Color(0x0b0c0e)), foot) as any;
  }
  const L = lamps();
  const dm = decalMaterial();
  const parts = new Parts();
  /** Painted bodywork: one mesh, dents. */
  const shellGeo: THREE.BufferGeometry[] = [];

  // Nets are given for the left half as [x, y] (or [x, y, own u]) per section.
  type Pt = [number, number] | [number, number, number];
  const net = (rows: [number, ...Pt[]][]): P3[][] => rows.map(([u, ...p]) => p.map((q): P3 => [q[0], q[1], Z(q[2] ?? u)]));
  /** Adds the mirrored neighbours beyond the centreline at both ends, so the halves meet smoothly. */
  const closed = (n: P3[][], top = true, bottom = true) => n.map((r) => [...(top ? [[-r[1][0], r[1][1], r[1][2]] as P3] : []), ...r, ...(bottom ? [[-r[r.length - 2][0], r[r.length - 2][1], r[r.length - 2][2]] as P3] : [])]);

  // ---- Nose and monocoque: painted above the split, bare carbon below it behind the front wheels. ----
  const tub = closed(net([
    [-1.072, [0, 0.186], [0, 0.186], [0, 0.186], [0, 0.186], [0, 0.186], [0, 0.186]],
    [-1.05, [0, 0.214], [0.045, 0.207], [0.066, 0.186], [0.066, 0.18], [0.05, 0.162], [0, 0.158]],
    [-0.95, [0, 0.264], [0.066, 0.252], [0.096, 0.21], [0.097, 0.2], [0.078, 0.17], [0, 0.163]],
    [-0.75, [0, 0.352], [0.086, 0.337], [0.124, 0.28], [0.126, 0.262], [0.106, 0.205], [0, 0.192]],
    [-0.37, [0, 0.5], [0.115, 0.482], [0.164, 0.4], [0.17, 0.37], [0.148, 0.285], [0, 0.265]],
    [-0.05, [0, 0.592], [0.135, 0.573], [0.188, 0.49], [0.196, 0.43], [0.18, 0.32], [0, 0.3]],
    [0.18, [0, 0.628], [0.15, 0.61], [0.206, 0.55], [0.219, 0.5], [0.214, 0.34], [0, 0.3]],
    [0.45, [0, 0.652], [0.168, 0.637], [0.23, 0.585], [0.248, 0.525], [0.246, 0.33], [0, 0.23]],
    [0.75, [0, 0.67], [0.192, 0.655], [0.262, 0.605], [0.285, 0.54], [0.285, 0.29], [0, 0.13]],
    [0.96, [0, 0.674], [0.212, 0.662], [0.284, 0.615], [0.31, 0.545], [0.31, 0.26], [0, 0.09]],
  ]));
  shellGeo.push(...pair(skin(tub, 5, 4, [1, 4], true)));
  parts.add(mats.carbon, ...pair(skin(tub, 5, 3, [4, 6], true)));
  // Bulkhead at the cockpit's front edge.
  {
    const half: P2[] = [[0.2, 0.655], [0.276, 0.607], [0.302, 0.543], [0.302, 0.35], [0.28, 0.08]];
    const ring = [...half.map(([x, y]): P3 => [x, y, Z(0.952)]), ...half.slice().reverse().map(([x, y]): P3 => [-x, y, Z(0.952)])];
    parts.add(mats.carbonDark, bevelled(ring, [ring.map((_, k) => k), ring.map((_, k) => ring.length - 1 - k)], 0));
  }

  // ---- Cockpit surround: rolled rim, side of the chassis; head restraint rising to the airbox. ----
  const sur = net([
    [0.94, [0.2, 0.56], [0.2, 0.655], [0.212, 0.664], [0.284, 0.617], [0.31, 0.545], [0.31, 0.36], [0.3, 0.08]],
    [1.02, [0.235, 0.56], [0.235, 0.652], [0.25, 0.665], [0.305, 0.622], [0.325, 0.555], [0.325, 0.36], [0.3, 0.08]],
    [1.2, [0.255, 0.56], [0.255, 0.655], [0.272, 0.67], [0.322, 0.632], [0.342, 0.57], [0.345, 0.36], [0.3, 0.08]],
    [1.42, [0.25, 0.56], [0.25, 0.68], [0.27, 0.697], [0.326, 0.655], [0.352, 0.58], [0.355, 0.36], [0.3, 0.08]],
    [1.6, [0.215, 0.56], [0.215, 0.712], [0.24, 0.73], [0.318, 0.675], [0.354, 0.59], [0.36, 0.36], [0.3, 0.08]],
[1.71, [0.15, 0.56], [0.15, 0.748], [0.17, 0.758], [0.255, 0.692], [0.352, 0.6], [0.36, 0.36], [0.3, 0.08]],
    [1.777, [0.108, 0.56], [0.108, 0.782], [0.12, 0.78], [0.203, 0.694], [0.348, 0.603], [0.36, 0.36], [0.3, 0.08]],
    [1.88, [0.09, 0.56], [0.09, 0.79], [0.11, 0.775], [0.19, 0.68], [0.34, 0.585], [0.36, 0.36], [0.3, 0.08]],
  ]);
  shellGeo.push(...pair(skin(sur, 5, 4, [1, 4], true)));
  parts.add(mats.carbon, ...pair(skin(sur, 5, 2, [4, 6], true)));
  parts.add(mats.carbonDark, ...pair(skin(sur, 5, 2, [0, 1], true)));
  parts.add(mats.carbonDark, slabB([[-0.26, Z(0.95)], [0.26, Z(0.95)], [0.26, Z(1.85)], [-0.26, Z(1.85)]], 0.2, 0.3, 0));
  parts.add(mats.pad, ...pair(loops([[1.2, 0.57, 0.655], [1.35, 0.57, 0.672], [1.58, 0.57, 0.706]].map(([u, a, b]): P3[] => [[0.17, a, Z(u)], [0.262, a, Z(u)], [0.262, b, Z(u)], [0.19, b - 0.012, Z(u)]]), 0.012)), block(0.4, 0.16, 0.1, 0, 0.645, Z(1.62), 0.03));

  // ---- Airbox and engine cover down to the exhaust. ----
  const cover = closed(net([
    [1.757, [0, 0.984], [0.043, 0.966], [0.085, 0.87], [0.112, 0.78], [0.199, 0.69], [0.345, 0.6], [0.357, 0.51]],
    [1.8, [0, 0.993], [0.045, 0.972], [0.088, 0.88], [0.118, 0.775], [0.2, 0.69], [0.345, 0.6], [0.357, 0.510]],
    [1.95, [0, 1.0], [0.042, 0.98], [0.09, 0.88], [0.124, 0.77], [0.21, 0.68], [0.355, 0.6], [0.367, 0.510]],
    [2.2, [0, 0.985], [0.036, 0.962], [0.088, 0.86], [0.13, 0.75], [0.215, 0.66], [0.355, 0.585], [0.367, 0.495]],
    [2.55, [0, 0.93], [0.03, 0.905], [0.085, 0.81], [0.135, 0.705], [0.215, 0.61], [0.345, 0.535], [0.357, 0.445]],
    [2.95, [0, 0.862], [0.026, 0.836], [0.08, 0.745], [0.13, 0.64], [0.2, 0.545], [0.31, 0.465], [0.322, 0.375]],
    [3.3, [0, 0.792], [0.025, 0.765], [0.074, 0.68], [0.115, 0.58], [0.165, 0.48], [0.235, 0.4], [0.247, 0.310]],
    [3.6, [0, 0.695], [0.026, 0.672], [0.068, 0.605], [0.098, 0.52], [0.125, 0.43], [0.16, 0.345], [0.165, 0.3]],
    [3.72, [0, 0.635], [0.026, 0.618], [0.062, 0.57], [0.084, 0.5], [0.098, 0.43], [0.11, 0.35], [0.112, 0.31]],
  ]), true, false);
  const sash = pair(skin(cover, 6, 4, [1, 7], true));
  for (const g of sash) {
    const t = g.attributes.uv;
    for (let i = 0; i < t.count; i++) t.setX(i, 50);
  }
  shellGeo.push(...sash);
  parts.add(mats.carbonDark, bevelled([[-0.11, 0.35, Z(3.7)], [0.11, 0.35, Z(3.7)], [0.084, 0.5, Z(3.7)], [0, 0.63, Z(3.7)], [-0.084, 0.5, Z(3.7)]], [[4, 3, 2, 1, 0]], 0));
  // Triangular inlet: a lip standing off the face, dark mouth with the splitter, side ears for the coolers.
  const tri: P3[] = [[0, 0.972, Z(1.755)], [0.04, 0.955, Z(1.755)], [0.082, 0.865, Z(1.76)], [0.086, 0.835, Z(1.76)], [0.066, 0.818, Z(1.76)], [0, 0.81, Z(1.76)], [-0.066, 0.818, Z(1.76)], [-0.086, 0.835, Z(1.76)], [-0.082, 0.865, Z(1.76)], [-0.04, 0.955, Z(1.755)]];
  const loopTube = (p: P3[], r: number, n = 60) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p.map((q) => V(...q)), true, 'centripetal'), n, r, 6, true);
  shellGeo.push(loopTube(tri, 0.013));
  parts.add(mats.carbonDark, bevelled(tri.map(([x, y, z]): P3 => [x, y, z - 0.008]), [tri.map((_, i) => tri.length - 1 - i)], 0));
  parts.add(mats.carbon, block(0.007, 0.15, 0.03, 0, 0.89, Z(1.76), 0.002), ...pair(prism([[Z(1.79), 0.79], [Z(1.77), 0.7], [Z(1.92), 0.7], [Z(1.92), 0.79]], 0.06, 0.128, 0.006)));
  shellGeo.push(bevelled([[-0.13, 0.7, Z(1.775)], [0.13, 0.7, Z(1.775)], [0.09, 0.86, Z(1.772)], [-0.09, 0.86, Z(1.772)], [-0.34, 0.6, Z(1.78)], [0.34, 0.6, Z(1.78)]], [[0, 1, 2, 3], [4, 5, 1, 0]], 0));
  parts.add(mats.carbonDark, ...pair(bevelled([[0.05, 0.73, Z(1.77)], [0.112, 0.73, Z(1.77)], [0.1, 0.785, Z(1.768)], [0.055, 0.785, Z(1.768)]], [[0, 1, 2, 3]], 0)));
  // Camera on its post, with the T bar.
  parts.add(mats.carbonDark, prism([[Z(1.86), 0.98], [Z(1.98), 0.98], [Z(1.955), 1.04], [Z(1.875), 1.04]], -0.02, 0.02, 0.005), loops([-0.15, -0.05, 0.05, 0.15].map((x): P3[] => ([[1.855, 1.045], [1.875, 1.062], [1.95, 1.06], [1.985, 1.045], [1.95, 1.036], [1.875, 1.034]] as P2[]).map(([u, y]) => [x, y, Z(u)])), 0.004));
  parts.add(mats.band, ...pair(block(0.012, 0.034, 0.1, 0.152, 1.048, Z(1.92), 0.005)));

  // ---- Sidepods: swept wide inlets under a forward lip, shoulder falling to a point; undercut in bare carbon. ----
  const sw = (k: number) => (x: number, y: number): Pt => [x, y, 0.8 + (x - 0.3) * 0.72 * k + (1 - k) * 0.33];
  const s0 = sw(1), s1 = sw(0.62);
  const pod = net([
    [0.8, s0(0.3, 0.606), s0(0.47, 0.612), s0(0.6, 0.604), s0(0.668, 0.578), s0(0.672, 0.545), s0(0.63, 0.515), s0(0.47, 0.5), s0(0.3, 0.488)],
    [1.05, s1(0.3, 0.618), s1(0.48, 0.626), s1(0.63, 0.614), s1(0.715, 0.574), s1(0.722, 0.522), s1(0.66, 0.476), s1(0.48, 0.44), s1(0.3, 0.42)],
    [1.32, [0.31, 0.613], [0.5, 0.63], [0.665, 0.61], [0.754, 0.545], [0.76, 0.47], [0.712, 0.41], [0.5, 0.32], [0.3, 0.3]],
    [1.65, [0.33, 0.595], [0.52, 0.618], [0.68, 0.59], [0.768, 0.5], [0.773, 0.39], [0.735, 0.29], [0.5, 0.2], [0.3, 0.19]],
    [2.05, [0.33, 0.565], [0.51, 0.585], [0.665, 0.548], [0.748, 0.45], [0.752, 0.345], [0.715, 0.262], [0.48, 0.17], [0.3, 0.16]],
    [2.4, [0.32, 0.515], [0.48, 0.532], [0.622, 0.495], [0.698, 0.41], [0.704, 0.325], [0.675, 0.264], [0.46, 0.17], [0.28, 0.15]],
    [2.75, [0.29, 0.455], [0.42, 0.465], [0.535, 0.435], [0.598, 0.38], [0.605, 0.325], [0.585, 0.288], [0.41, 0.18], [0.26, 0.15]],
    [3.05, [0.24, 0.405], [0.335, 0.41], [0.43, 0.392], [0.483, 0.366], [0.49, 0.345], [0.48, 0.33], [0.36, 0.19], [0.22, 0.15]],
    [3.4, [0.15, 0.35], [0.2, 0.35], [0.25, 0.342], [0.28, 0.332], [0.283, 0.322], [0.278, 0.312], [0.23, 0.2], [0.15, 0.16]],
  ]);
  shellGeo.push(...pair(skin(pod, 6, 4, [0, 5], true)));
  parts.add(mats.carbon, ...pair(skin(pod, 6, 4, [5, 7], true)));
  const mouth = pod[0];
  shellGeo.push(...pair(loopTube(mouth, 0.0115, 50)));
  parts.add(mats.carbonDark, ...pair(bevelled(mouth.map(([x, y, z]): P3 => [x, y, z - 0.045]), [mouth.map((_, i) => mouth.length - 1 - i)], 0)));
  // Vane in the inlet, and the over-wing lip above it.
  parts.add(mats.carbon, ...pair(prism([[Z(0.99), 0.505], [Z(1.09), 0.5], [Z(1.09), 0.61], [Z(0.99), 0.61]], 0.485, 0.491, 0.001)));

  const shell = new THREE.Mesh(merge(shellGeo), paint);
  shell.castShadow = shell.receiveShadow = true;
  body.add(shell);
  shell.geometry.computeBoundingSphere();

  // Cooling louvres down the engine cover's flanks, seated on the surface.
  const onShell = (from: THREE.Vector3, dir: THREE.Vector3) => surfaceHit(shell, from, dir);
  for (let i = 0; i < 6; i++) {
    const u = 2.74 + i * 0.07, hit = onShell(V(2, 0.715 - i * 0.017, Z(u)), V(-1, 0, 0));
    if (!hit) continue;
    const g = block(0.12, 0.016, 0.006, 0, 0, 0, 0.002);
    const z = hit.normal, x = V(0, -0.86, -0.5).projectOnPlane(z).normalize();
    g.applyMatrix4(new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z).setPosition(hit.point));
    parts.add(mats.carbonDark, ...pair(g));
  }
  // Decals: race number on the nose and the cover's tail, the game's name on the pods.
  const stick = (w: number, h: number, from: THREE.Vector3, dir: THREE.Vector3, right: THREE.Vector3, at: typeof NUM) => {
    const hit = onShell(from, dir);
    if (hit) parts.add(dm, decal(w, h, hit.point.addScaledVector(hit.normal, 0.004), hit.normal, right.clone().projectOnPlane(hit.normal).normalize(), at));
  };
  stick(0.17, 0.15, V(0, 2, Z(0.2)), V(0, -1, 0), V(1, 0, 0), NUM);
  for (const s of [1, -1]) {
    stick(0.2, 0.16, V(s * 2, 0.665, Z(3.22)), V(-s, 0, 0), V(0, 0.18, -s), NUM);
    stick(0.42, 0.085, V(s * 2, 0.44, Z(2.0)), V(-s, 0, 0), V(0, 0, -s), WORD);
  }

  // ---- Halo with its fairing, mirrors, nose furniture. ----
  const hoop: P3[] = [[0.3, 0.68, 1.74], [0.312, 0.745, 1.6], [0.306, 0.81, 1.4], [0.272, 0.856, 1.2], [0.19, 0.877, 1.05], [0.09, 0.88, 0.97], [0, 0.88, 0.945]];
  const hp = [...hoop, ...hoop.slice(0, -1).reverse().map(([x, y, u]): P3 => [-x, y, u])].map(([x, y, u]) => V(x, y, Z(u)));
  parts.add(paint, pathTube(hp, 0.0275, 60, 10));
  parts.add(paint, loops([[0.88, 0.93, 1.0, 0.017], [0.8, 0.865, 0.945, 0.016], [0.72, 0.795, 0.885, 0.017], [0.655, 0.72, 0.84, 0.024]].map(([y, a, b, w]): P3[] => ([[0, a], [w, a + 0.025], [w * 0.8, b - 0.02], [0, b], [-w * 0.8, b - 0.02], [-w, a + 0.025]] as P2[]).map(([x, u]) => [x, y, Z(u)])), 0.004));
  parts.add(paint, ...pair(block(0.07, 0.05, 0.12, 0.3, 0.685, Z(1.72), 0.014)));
  for (const s of [1, -1]) {
    const m = (g: THREE.BufferGeometry) => (s > 0 ? g : mirrored(g)), z = Z(0.97);
    const sec = (x: number, h: number, d: number): P3[] => ([[-0.5, 0.5], [-0.5, -0.5], [0.15, -0.5], [0.5, -0.15], [0.5, 0.2], [0.15, 0.5]] as P2[]).map(([a, b]) => [x, 0.712 + b * h + (x - 0.52) * 0.05, z + a * d]);
    parts.add(paint, m(loops([sec(0.425, 0.05, 0.06), sec(0.45, 0.062, 0.08), sec(0.62, 0.066, 0.08), sec(0.645, 0.05, 0.06)], 0.01)));
    parts.add(mats.mirror, m(block(0.17, 0.044, 0.004, 0.535, 0.7125, z - 0.0415, 0.001, 0, 0, 0.05)));
    parts.add(mats.carbon, m(loops([[[0.3, 0.635, z + 0.03], [0.3, 0.643, z], [0.3, 0.635, z - 0.04], [0.3, 0.63, z]], [[0.47, 0.68, z + 0.025], [0.47, 0.688, z], [0.47, 0.68, z - 0.03], [0.47, 0.675, z]]], 0.001)), m(prism([[z + 0.03, 0.615], [z - 0.03, 0.615], [z - 0.025, 0.69], [z + 0.02, 0.69]], 0.595, 0.601, 0.001)));
  }
  parts.add(mats.carbon, tube({ x: 0, y: 0.5, z: Z(-0.36) }, { x: 0, y: 0.6, z: Z(-0.38) }, 0.006, 6), tube({ x: 0, y: 0.6, z: Z(-0.38) }, { x: 0, y: 0.6, z: Z(-0.45) }, 0.004, 6), ...[-0.06, 0.06].map((x) => tube({ x, y: 0.65, z: Z(0.55) }, { x, y: 0.75, z: Z(0.56) }, 0.003, 5)));
  parts.add(mats.carbonDark, ...pair(block(0.09, 0.004, 0.03, 0.055, 0.647, Z(0.38), 0.001)));

  // ---- Driver, steering wheel. ----
  const own = new Parts();
  const hands: [THREE.Vector3, THREE.Vector3] = [V(0.125, 0.615, Z(1.045)), V(-0.125, 0.615, Z(1.045))];
  own.addObject(rider({
    hip: V(0, 0.31, Z(0.875)), lean: -1.38, hands, feet: [V(0.08, 0.41, Z(0.05)), V(-0.08, 0.41, Z(0.05))],
    shirt: look.color, pants: look.color, helmet: null, gloves: 0xe9e7e0,
  }));
  // Full-face helmet over the head rider() places: shell drawn out at the chin, visor in a dark seal, crest and side flashes.
  {
    const h = V(0, 0.664, Z(1.405)), lid = std(accentOn ? look.stripeColor : 0xf2f2f2, 0.2), trim = std(look.color, 0.2);
    const cap = (r: number, p0: number, p1: number, t0: number, t1: number, nx: number, ny: number) => {
      const g = new THREE.SphereGeometry(r, nx, ny, p0 * Math.PI, (p1 - p0) * Math.PI, t0 * Math.PI, (t1 - t0) * Math.PI), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), jaw = Math.max(0, -y / r) * Math.max(0, z / r);
        p.setXYZ(i, x * (0.9 + jaw * 0.1), y * (y < 0 ? 0.92 : 1), z * 1.1 + jaw * 0.055);
      }
      g.computeVertexNormals();
      return g.translate(h.x, h.y, h.z);
    };
    own.add(lid, cap(0.146, 0, 2, 0, 0.93, 36, 22));
    own.add(mats.carbonDark, cap(0.1475, 0.14, 0.86, 0.4, 0.635, 24, 6), cap(0.1475, 0.36, 0.64, 0.72, 0.8, 8, 2));
    own.add(mats.visor, cap(0.1495, 0.17, 0.83, 0.42, 0.61, 24, 6));
    own.add(trim, cap(0.1475, 0.44, 0.56, 0.02, 0.385, 4, 10), cap(0.1475, 1.42, 1.58, 0.02, 0.7, 5, 12), ...[-0.12, 0.98].map((a) => cap(0.1475, a, a + 0.14, 0.4, 0.62, 5, 6)));
    own.add(mats.carbonDark, ...pair(block(0.05, 0.02, 0.2, 0.1, 0.575, Z(1.42), 0.008)));
  }
  own.add(mats.carbonDark, block(0.2, 0.1, 0.028, 0, 0.61, Z(1.0), 0.012, -0.35), ...pair(block(0.036, 0.12, 0.036, 0.125, 0.61, Z(1.01), 0.014, -0.35)), tube({ x: 0, y: 0.6, z: Z(0.99) }, { x: 0, y: 0.55, z: Z(0.88) }, 0.022, 10));
  own.add(L.headLamp, block(0.07, 0.035, 0.004, 0, 0.628, Z(1.018), 0.001, -0.35));
  for (const m of own.flush(body)) crew(m);

  // ---- Floor: leading fences, edge wing, plank, diffuser. ----
  const plan: P2[] = [[0.3, 0.62], [0.56, 0.52], [0.66, 0.72], [0.76, 1.0], [0.8, 1.35], [0.8, 2.75], [0.74, 3.0], [0.6, 3.16], [0.54, 3.3], [0.54, 3.42]];
  parts.add(mats.carbon, slabB([...plan, ...plan.slice().reverse().map(([x, u]): P2 => [-x, u])].map(([x, u]) => [x, Z(u)]), 0.062, 0.082, 0.004));
  parts.add(mats.carbonDark, box(0.3, 0.014, 2.9, 0, 0.056, Z(1.9)));
  /** A standing sheet along a path of [x, u, bottom, top]. */
  const sheet = (p: [number, number, number, number][], t = 0.007) => loops(p.map(([x, u, a, b]): P3[] => [[x - t / 2, a, Z(u)], [x + t / 2, a, Z(u)], [x + t / 2, b, Z(u)], [x - t / 2, b, Z(u)]]), 0.0015);
  parts.add(mats.carbon, ...pair(
    sheet([[0.575, 0.5, 0.075, 0.37], [0.6, 0.6, 0.075, 0.355], [0.655, 0.78, 0.075, 0.305], [0.725, 1.0, 0.075, 0.225], [0.775, 1.25, 0.075, 0.15], [0.795, 1.55, 0.075, 0.118]], 0.009),
    sheet([[0.49, 0.56, 0.075, 0.3], [0.52, 0.7, 0.075, 0.29], [0.6, 0.95, 0.075, 0.2], [0.66, 1.15, 0.075, 0.12]]),
    sheet([[0.41, 0.58, 0.075, 0.29], [0.43, 0.7, 0.075, 0.28], [0.5, 0.95, 0.075, 0.2], [0.55, 1.15, 0.075, 0.12]]),
    sheet([[0.33, 0.6, 0.075, 0.28], [0.345, 0.72, 0.075, 0.27], [0.39, 0.95, 0.075, 0.19]]),
  ));
  // The floor swelling up over the tunnels under the sidepods.
  const swell = net([
    [0.62, [0.58, 0.085], [0.52, 0.09], [0.42, 0.092], [0.3, 0.095]],
    [0.95, [0.71, 0.085], [0.62, 0.15], [0.47, 0.215], [0.3, 0.23]],
    [1.35, [0.785, 0.085], [0.7, 0.155], [0.52, 0.225], [0.3, 0.24]],
    [1.8, [0.785, 0.085], [0.71, 0.14], [0.53, 0.19], [0.3, 0.2]],
    [2.5, [0.77, 0.085], [0.68, 0.125], [0.5, 0.17], [0.28, 0.18]],
    [3.1, [0.6, 0.085], [0.52, 0.13], [0.4, 0.17], [0.24, 0.18]],
  ]);
  parts.add(mats.carbon, ...pair(skin(swell, 5, 4)));
  // Edge wing on stays, slots ahead of the rear tyre.
  parts.add(mats.carbon, ...pair(
    loops([[0.775, 1.62, 0.112], [0.79, 1.9, 0.118], [0.792, 2.6, 0.12], [0.76, 2.95, 0.128]].map(([x, u, y]): P3[] => [[x - 0.05, y + 0.006, Z(u)], [x + 0.012, y - 0.008, Z(u)], [x + 0.016, y - 0.001, Z(u)], [x - 0.05, y + 0.012, Z(u)]]), 0.001),
    ...[1.75, 2.05, 2.35, 2.65, 2.9].map((u) => block(0.004, 0.04, 0.03, 0.775, 0.1, Z(u), 0.001)),
    ...[1.42, 1.48, 1.54].map((u) => block(0.05, 0.035, 0.005, 0.775, 0.1, Z(u), 0.001, 0.5)),
  ));
  parts.add(mats.ti, ...pair(tube({ x: 0.7, y: 0.08, z: Z(2.95) }, { x: 0.5, y: 0.34, z: Z(2.86) }, 0.0035, 5)));
  // Diffuser roof curving up behind the axle, side walls, strakes, its upper lip.
  const DU: P2[] = [[3.3, 0.084], [3.5, 0.115], [3.7, 0.18], [3.86, 0.25], [3.98, 0.31]];
  parts.add(mats.carbon, ...pair(skin(DU.map(([u, y]): P3[] => [0.54, 0.4, 0.22, 0.0].map((x) => [x, y - (x > 0.5 ? 0.012 : 0), Z(u)])), 3, 2), skin(DU.map(([u, y]): P3[] => [0.54, 0.4, 0.22, 0.0].map((x) => [x, y - 0.012 - (x > 0.5 ? 0.012 : 0), Z(u)])), 3, 2, undefined, true)));
  parts.add(mats.carbon, ...pair(...[0.545, 0.4, 0.26, 0.13].map((x, i) => prism(i ? [[Z(3.3 + i * 0.05), 0.07], [Z(3.5), 0.108], [Z(3.7), 0.172], [Z(3.86), 0.242], [Z(3.9), 0.262], [Z(3.86), 0.15], [Z(3.76), 0.085]] : [[Z(3.34), 0.07], [Z(3.5), 0.108], [Z(3.7), 0.172], [Z(3.86), 0.242], [Z(3.98), 0.33], [Z(4.0), 0.31], [Z(3.985), 0.075]], x - 0.004, x + 0.004, 0.0015))), block(1.08, 0.03, 0.006, 0, 0.325, Z(3.985), 0.001));

  // ---- Wings: aerofoil sections lofted across the span. ----
  /** Section list [x, leading edge u, leading edge y, chord, pitch°]; upside-down aerofoil, `up` skin and `low` skin apart. */
  type Sec = [number, number, number, number, number];
  const FT = [1, 0.75, 0.45, 0.2, 0.05, 0, 0.05, 0.2, 0.45, 0.75, 1];
  const wing = (secs: Sec[], thick = 0.09, camber = 0.09, per = 3) => {
    const rows = secs.map(([x, u, y, c, deg]): P3[] => {
      const a = (deg * Math.PI) / 180;
      return FT.map((t, i) => {
        const th = thick * (1.48 * Math.sqrt(t) - 0.63 * t - 1.76 * t * t + 1.42 * t * t * t - 0.5 * t ** 4) * 1.0 + 0.004 * t, m = -camber * 4 * t * (1 - t);
        const v = (m + (i < 5 ? th : i > 5 ? -th : 0) * 0.5) * c, h = t * c;
        return [x, y + h * Math.sin(a) + v * Math.cos(a), Z(u + h * Math.cos(a) - v * Math.sin(a))];
      });
    });
    const end = (r: P3[], s: number) => bevelled(r.slice(0, -1), [r.slice(0, -1).map((_, i) => (s > 0 ? i : r.length - 2 - i))], 0);
    return { up: skin(rows, per, 2, [0, 5], true), low: skin(rows, per, 2, [5, 10], true), ends: [end(rows[0], 1), end(rows[rows.length - 1], -1)] };
  };
  const span = (half: Sec[]): Sec[] => [...half.slice().reverse().map(([x, ...q]): Sec => [-x, ...q]), ...half.filter(([x]) => x > 0)];
  const FW = { x: [0.105, 0.3, 0.55, 0.8, 0.95], u: [-1.02, -0.985, -0.945, -0.915, -0.9], c: [0.3, 0.35, 0.44, 0.49, 0.5], y: [0.135, 0.098, 0.08, 0.088, 0.108], h: [1.12, 1.12, 0.98, 0.86, 0.95] };
  const main = wing(span([[0, -1.04, 0.158, 0.16, 2], ...FW.x.map((x, i): Sec => [x, FW.u[i], FW.y[i], FW.c[i] * 0.33, 3])]), 0.12, 0.06);
  parts.add(mats.carbon, main.up, main.low, ...main.ends);
  const EL: [number, number, number, number][] = [[0.285, 0.017, 0.29, 11], [0.51, 0.058, 0.275, 20], [0.72, 0.115, 0.28, 29]];
  EL.forEach(([st, dy, ch, deg], k) => {
    const w = wing(FW.x.map((x, i): Sec => [x + (i ? 0 : 0.012 * k), FW.u[i] + FW.c[i] * st, FW.y[i] + dy * FW.h[i], FW.c[i] * ch, deg * FW.h[i]]), 0.1, 0.07);
    parts.add(k ? accent : mats.carbon, ...pair(w.up));
    parts.add(mats.carbon, ...pair(w.low, ...w.ends));
  });
  parts.add(accent, ...pair(turned([[0, 0], [0.012, 0.012], [0.014, 0.05], [0.01, 0.085], [0, 0.09]], [0.24, 0.232, Z(-0.735)], [0, 0.35, -1], 10)));
  // Endplates: painted outside, carbon inside, rolled out at the top; the outer canard and the foot.
  const ep: P2[] = [[-0.925, 0.068], [-0.915, 0.13], [-0.84, 0.215], [-0.72, 0.31], [-0.6, 0.378], [-0.5, 0.4], [-0.415, 0.382], [-0.385, 0.29], [-0.4, 0.15], [-0.38, 0.068]];
  const roll = (g: THREE.BufferGeometry) => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + Math.max(0, p.getY(i) - 0.14) ** 2 * 0.55 - (p.getZ(i) > Z(-0.7) ? (p.getZ(i) - Z(-0.7)) * 0.05 : 0));
    return g;
  };
  const epl = ep.map(([u, y]): P2 => [Z(u), y]);
  parts.add(paint, ...pair(roll(prism(epl, 0.957, 0.964, 0.002))));
  parts.add(mats.carbon, ...pair(roll(prism(epl, 0.949, 0.957, 0.002)), block(0.045, 0.01, 0.5, 0.966, 0.064, Z(-0.64), 0.003), roll(loops([[-0.8, 0.17], [-0.6, 0.215], [-0.42, 0.265]].map(([u, y]): P3[] => [[0.96, y, Z(u)], [0.99, y + 0.006, Z(u)], [0.99, y + 0.01, Z(u)], [0.96, y + 0.006, Z(u)]]), 0.001))));
  parts.add(L.headLamp, ...pair(block(0.004, 0.016, 0.04, 0.964, 0.105, Z(-0.86), 0.001)));

  // Rear wing: V-shaped main plane whose ends curl up and over into the endplates, DRS flap above it.
  const rw = wing(span([[0, 3.7, 0.79, 0.29, 7], [0.25, 3.705, 0.802, 0.285, 8], [0.45, 3.72, 0.832, 0.27, 9], [0.56, 3.735, 0.862, 0.25, 10], [0.622, 3.75, 0.884, 0.235, 10]]), 0.11, 0.1, 4);
  parts.add(accent, rw.up);
  parts.add(mats.carbon, rw.low, ...rw.ends);
  const flap = wing(span([[0, 3.975, 0.862, 0.17, 36], [0.3, 3.975, 0.868, 0.17, 36], [0.5, 3.975, 0.884, 0.165, 35], [0.614, 3.975, 0.9, 0.15, 33]]), 0.09, 0.08, 3);
  parts.add(accent, flap.up);
  parts.add(mats.carbon, flap.low, ...flap.ends, block(1.22, 0.012, 0.004, 0, 0.964, Z(4.113), 0.001));
  parts.add(mats.carbonDark, ...pair(...[0.3, 0.6].map((x) => prism([[Z(3.95), 0.85], [Z(4.0), 0.875], [Z(4.1), 0.965], [Z(4.09), 0.99], [Z(3.96), 0.91]], x - 0.004, x + 0.004, 0.001))));
  const rep: P2[] = [[3.7, 0.89], [3.74, 0.905], [4.14, 0.915], [4.2, 0.885], [4.165, 0.7], [4.115, 0.5], [4.07, 0.385], [3.86, 0.4], [3.825, 0.52], [3.8, 0.68], [3.75, 0.8]];
  const waist = (g: THREE.BufferGeometry) => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), k = Math.min(1, Math.max(0, (0.9 - y) / 0.4));
      p.setX(i, p.getX(i) - 0.075 * k * k * (3 - 2 * k));
    }
    return g;
  };
  // Cut into bands, so the waist bends smoothly.
  const clipBand = (poly: P2[], a: number, b: number) => {
    const cut = (q: P2[], keep: (y: number) => boolean, at: number) => q.flatMap((p, i): P2[] => {
      const n = q[(i + 1) % q.length], kp = keep(p[1]), kn = keep(n[1]);
      const m: P2[] = kp !== kn ? [[p[0] + ((n[0] - p[0]) * (at - p[1])) / (n[1] - p[1]), at]] : [];
      return kp ? [p, ...m] : m;
    });
    return cut(cut(poly, (y) => y >= a, a), (y) => y <= b, b);
  };
  for (let i = 0; i < 7; i++) {
    const band = clipBand(rep, 0.385 + i * 0.0757, 0.385 + (i + 1) * 0.0757 + (i === 6 ? 0.01 : 0));
    if (band.length > 2) parts.add(mats.carbon, ...pair(waist(prism(band.map(([u, y]) => [Z(u), y]), 0.622, 0.631, 0))));
  }
  parts.add(L.tailLamp, ...pair(waist(block(0.02, 0.17, 0.012, 0.628, 0.72, Z(4.175), 0.003, 0.24))));
  // Swan-neck pylon over the leading edge, DRS actuator, linkage.
  parts.add(mats.carbon, prism(([[3.52, 0.5], [3.58, 0.7], [3.61, 0.84], [3.65, 0.92], [3.74, 0.968], [3.93, 0.965], [3.93, 0.925], [3.8, 0.905], [3.73, 0.86], [3.715, 0.78], [3.735, 0.62], [3.76, 0.48]] as P2[]).map(([u, y]) => [Z(u), y]), -0.017, 0.017, 0.007));
  parts.add(mats.ti, tube({ x: 0, y: 0.945, z: Z(3.92) }, { x: 0, y: 0.92, z: Z(4.03) }, 0.009, 8), block(0.03, 0.02, 0.03, 0, 0.92, Z(4.04), 0.004));
  // Beam wings, exhaust, crash structure with the rain light.
  for (const [u, y, c, a] of [[3.8, 0.345, 0.16, 14], [3.93, 0.4, 0.13, 30]]) {
    const w = wing(span([[0, u, y - 0.01, c, a], [0.3, u, y, c, a], [0.553, u + 0.01, y + 0.035, c, a]]), 0.1, 0.09, 3);
    parts.add(mats.carbon, w.up, w.low, ...w.ends);
  }
  const exhaust = V(0, 0.535, Z(4.03));
  parts.add(mats.exhaust, turned([[0.058, 0], [0.056, 0.34], [0.05, 0.342], [0.048, 0.1]], [0, 0.5, Z(3.69)], [0, 0.1, -1], 24));
  parts.add(mats.carbonDark, placed(new THREE.CircleGeometry(0.05, 20).rotateY(Math.PI), 0, 0.517, Z(3.86)));
  parts.add(mats.carbon, loops([[3.55, 0.12, 0.17, 0.42], [3.8, 0.085, 0.21, 0.39], [4.02, 0.055, 0.265, 0.375]].map(([u, w, a, b]): P3[] => [[-w, a, Z(u)], [w, a, Z(u)], [w, b, Z(u)], [-w, b, Z(u)]]), 0.014));
  parts.add(mats.led, block(0.1, 0.125, 0.06, 0, 0.32, Z(4.045), 0.01));
  for (let r = 0; r < 5; r++) for (const x of [-0.027, 0, 0.027]) parts.add(L.tailLamp, block(0.018, 0.015, 0.008, x, 0.276 + r * 0.022, Z(4.077), 0.003));

  // ---- Suspension: flattened carbon legs (the uprights ride on the pivots). ----
  const leg = (a: P3, b: P3, c = 0.052, t = 0.016) => {
    const f = ([x, y, u]: P3): P3[] => ([[-0.5, 0], [-0.25, 0.5], [0.15, 0.42], [0.5, 0], [0.15, -0.42], [-0.25, -0.5]] as P2[]).map(([p, q]) => [x, y + q * t, Z(u + p * c)]);
    parts.add(mats.carbon, ...pair(loops([f(a), f(b)], 0.0015)));
  };
  const hF = tx - 0.17, hR = tx - 0.23;
  leg([0.17, 0.575, -0.16], [hF, 0.53, -0.02]);
  leg([0.2, 0.55, 0.36], [hF, 0.53, 0.03]);
  leg([0.17, 0.335, -0.12], [hF, 0.24, -0.02]);
  leg([0.21, 0.36, 0.4], [hF, 0.24, 0.04]);
  leg([0.19, 0.37, 0.05], [hF - 0.03, 0.515, 0.0], 0.04, 0.02); // pull rod
  leg([0.17, 0.355, -0.18], [hF, 0.285, -0.13], 0.04); // steering arm
  leg([0.1, 0.52, WB - 0.42], [hR, 0.52, WB - 0.02]);
  leg([0.1, 0.45, WB + 0.12], [hR, 0.52, WB + 0.02]);
  leg([0.16, 0.24, WB - 0.42], [hR, 0.22, WB - 0.02]);
  leg([0.1, 0.24, WB + 0.12], [hR, 0.22, WB + 0.02]);
  leg([0.11, 0.5, WB - 0.18], [hR, 0.27, WB - 0.02], 0.035, 0.02); // push rod
  leg([0.1, 0.33, WB + 0.16], [hR, 0.3, WB + 0.12], 0.04); // toe link
  parts.add(mats.ti, ...pair(tube({ x: 0.1, y: 0.35, z: Z(WB) }, { x: hR, y: R, z: Z(WB) }, 0.026, 12)));
  parts.flush(body);

  // ---- Wheels: 18-inch rims under covers, 720 mm slicks (narrow front, wide rear). ----
  const rimR = 0.2286, ax: P3 = [1, 0, 0];
  // Untouched rims come in the body colour, as the works car's do.
  const face = look.rimColor === 0xc8ccd2 ? paint : std(look.rimColor, 0.4, 0.8);
  const ringAt = (n: number, r: number, x: number): P3[] => Array.from({ length: n }, (_, i) => [x, Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r]);
  const wheelGeo = (w: number) => {
    const h = w / 2, style = look.rim < F1_RIMS.length ? look.rim : 0;
    const dark: THREE.BufferGeometry[] = [turned([[rimR - 0.015, -h * 0.85], [rimR - 0.006, h * 0.74], [rimR + 0.004, h * 0.86], [rimR - 0.008, h * 0.9], [rimR - 0.026, h * 0.84]], [0, 0, 0], ax, 44), turned([[rimR + 0.006, h * 0.86], [rimR - 0.012, h * 0.84], [0.17, h * 0.8]], [0, 0, 0], [-1, 0, 0], 40)];
    const cover: THREE.BufferGeometry[] = [], metal: THREE.BufferGeometry[] = [], gold: THREE.BufferGeometry[] = [];
    if (style < 2) {
      cover.push(turned([[rimR - 0.027, h * 0.8], [rimR - 0.034, h * 0.85], [rimR - 0.09, h * 0.89], [0.09, h * 0.885], [0.084, h * 0.86]], [0, 0, 0], ax, 44));
      gold.push(turned([[0.085, h * 0.85], [0.082, h * 0.88], [0.071, h * 0.88], [0.066, h * 0.8]], [0, 0, 0], ax, 36));
      dark.push(turned([[0.068, h * 0.82], [0.06, h * 0.62], [0, h * 0.6]], [0, 0, 0], ax, 28), bolts(ringAt(8, rimR - 0.052, h * 0.862), ax, 0.0085, 0.005, 6));
      // Turbine vanes standing off the cover.
      if (style === 1) for (let i = 0; i < 14; i++) dark.push(block(0.012, 0.088, 0.007, h * 0.905, 0.14, 0, 0.003, 0.5).rotateX((i / 14) * Math.PI * 2));
    } else {
      dark.push(new THREE.CircleGeometry(rimR - 0.02, 32).rotateY(Math.PI / 2).translate(h * 0.12, 0, 0));
      cover.push(turned([[rimR - 0.02, h * 0.82], [rimR - 0.034, h * 0.8], [rimR - 0.036, h * 0.66]], [0, 0, 0], ax, 44), turned([[0.078, h * 0.35], [0.078, h * 0.66], [0.066, h * 0.7], [0.05, h * 0.66], [0.045, h * 0.5]], [0, 0, 0], ax, 28));
      for (let i = 0; i < 10; i++) {
        const a = ((i + (i % 2 ? 0.22 : -0.22) + 0.5) / 10) * Math.PI * 2;
        cover.push(loops([[[h * 0.42, 0.07, -0.013], [h * 0.42, 0.07, 0.013], [h * 0.64, 0.07, 0.009], [h * 0.64, 0.07, -0.009]], [[h * 0.5, rimR - 0.03, -0.011], [h * 0.5, rimR - 0.03, 0.011], [h * 0.76, rimR - 0.03, 0.008], [h * 0.76, rimR - 0.03, -0.008]]], 0.003).rotateX(a));
      }
    }
    metal.push(turned([[0.036, h * 0.6], [0.036, h * 0.78], [0.028, h * 0.84], [0.016, h * 0.84], [0.014, h * 0.7]], [0, 0, 0], ax, 6));
    // Compound band: two broken arcs on the sidewall, thicker blocks at their ends (no lettering).
    const band: THREE.BufferGeometry[] = [];
    const arc = (r0: number, r1: number, a: number, l: number) => band.push(new THREE.RingGeometry(r0, r1, Math.max(3, Math.round(l * 14)), 1, a, l).rotateY(Math.PI / 2).translate(h * 1.032 + 0.0035, 0, 0));
    for (const a of [0.35, 0.35 + Math.PI]) {
      arc(rimR + 0.064, rimR + 0.075, a, 2.05);
      arc(rimR + 0.052, rimR + 0.082, a + 2.2, 0.36);
    }
    // Plain parts in one mesh per finish, to keep the draw calls down.
    const wp = new Parts(), group = new THREE.Group();
    wp.add(mats.rubber, tyre(R, rimR, w, 1.03, 64));
    wp.add(mats.carbonDark, ...dark);
    wp.add(face, ...cover);
    if (gold.length) wp.add(mats.gold, ...gold);
    wp.add(mats.ti, ...metal);
    wp.add(mats.band, ...band);
    flushPlain(wp, group);
    return group.children as THREE.Mesh[];
  };
  const faces = [wheelGeo(0.305), wheelGeo(0.405)], tyreMat = faces[0][0].material;
  /** Upright side (steers, doesn't spin): brake duct drum and scoop; over the front tyres the wake deflector. */
  const duct = (w: number, front: boolean) => {
    const xi = -w / 2, g: THREE.BufferGeometry[] = [turned([[0.05, 0.05], [0.185, 0.035], [0.195, 0], [0.19, -0.06], [0, -0.06]].reverse() as P2[], [xi + 0.01, 0, 0], ax, 30)];
    g.push(loops([[0.05, 0.16], [0.15, 0.17], [0.235, 0.15]].map(([z, y], i): P3[] => [[xi - 0.075 - i * 0.004, -0.06, z], [xi - 0.02, -0.07, z], [xi - 0.02, y, z], [xi - 0.075 - i * 0.004, y - 0.02, z]]), 0.008));
    if (front) {
      // A curved shell hugging the tyre's crown, carried by a blade up its inner side.
      const arcAt = (r: number, x: number, k = 0): P3[] => Array.from({ length: 7 }, (_, i) => { const a = 0.62 + i * 0.235; return [x + (i > 4 ? k * (i - 4) : 0), Math.sin(a) * r, Math.cos(a) * r]; });
      const outer = [arcAt(R + 0.018, xi - 0.03), arcAt(R + 0.034, xi + 0.02), arcAt(R + 0.028, xi + 0.07, 0.01), arcAt(R + 0.016, xi + 0.11, 0.018)];
      g.push(skin(outer, 3, 3, undefined, true), skin(outer.map((r) => r.map(([x, y, z]): P3 => [x, y * 0.985, z * 0.985])), 3, 3));
      g.push(prism([[0.22, 0.05], [0.3, 0.2], [0.29, 0.262], [0.18, 0.342], [0.02, 0.386], [-0.12, 0.366], [-0.1, 0.2], [-0.04, 0.05]], xi - 0.034, xi - 0.028, 0.0015));
    } else g.push(prism([[0.2, -0.1], [0.26, 0.06], [0.1, 0.2], [-0.2, 0.17], [-0.26, 0.0], [-0.12, -0.2]], xi - 0.05, xi - 0.043, 0.002));
    return merge(g);
  };
  const ducts = [duct(0.305, true), duct(0.405, false)];
  mounts.forEach(([x], i) => {
    const outer = x > 0 ? 1 : -1, k = i < 2 ? 0 : 1;
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, shadow = false) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.scale.x = outer;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      parent.add(mesh);
    };
    for (const f of faces[k]) add(f.geometry, f.material as THREE.Material, spinners[i], f.material === tyreMat);
    add(ducts[k], mats.carbon, pivots[i], !k);
  });

  // Underglow tubes along the floor edges between the wheels (no cross tubes under the raised nose).
  const zMid = zF - WB / 2, half = WB / 2 - R - 0.15;
  const glow = shadowAndGlow(root, groundY, def.width, def.length, look.underglow, { sill: 0.07, half, zc: zMid, inset: 0.3, cross: false });
  const headPos = [V(0.1, groundY + 0.25, Z(-0.95)), V(-0.1, groundY + 0.25, Z(-0.95))];
  return {
    root, pivots, spinners, paint, dentable: [shell], headLamp: L.headLamp, tailLamp: L.tailLamp, glow, headPos,
    exhaust: V(exhaust.x, groundY + exhaust.y, exhaust.z), groundY,
    seat: () => ({
      kind: 'f1', eye: V(0, groundY + 0.745, Z(1.24)), back: V(0, groundY + 0.96, Z(1.45)), pitch: 0.07, near: 0.61,
      wheel: { p: V(0, groundY + 0.6, Z(0.83)), tilt: 0.35, r: 0.14 }, dials: { p: V(0, 0, 0), tilt: 0, w: 0.112, h: 0.066, hood: false }, sleeve: look.color, glove: 0xe9e7e0,
    }),
  };
}
