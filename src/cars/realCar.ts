import * as THREE from 'three/webgpu';
import { fwidth, mix, positionView, uniform, vec3 } from 'three/tsl';
import { canvasTex, paintMaterial, plateTexture, reflect, shared, type BuiltCar, type CarLook } from './CarModel';
import type { CarDef } from './catalog';
import { belly, look as at, type Baked } from './baked';
import { buildAero } from './aero';
import { buildWheels } from './wheels';
import { buildUnderglow } from './underglow';
import { rider } from './Rides';
import { SHADOW_LAYER } from '../render/layers';
import { bakedSeat, crew, recline } from '../car/Seat';

let blob: THREE.Texture | null = null;

/** Plain finishes differ only in colour and shine, so they share two vertex-coloured materials (two draws). */
const MATTE: Record<string, number> = {
  rubber: 0x121315, trim: 0x1c1d1f, liner: 0x0b0b0c, accent: 0x10a9dc, lining: 0x8f8a80, dash: 0x26272a, seat: 0x3a3530, under: 0x0c0c0d, mesh: 0x0e0e0f, housing: 0x18191b, soot: 0x050505,
  saffron: 0xe8701a, white: 0xe9e8e3, green: 0x0f7a35, navy: 0x101f4a,
};
/** Coarse bodies use broader names. */
const FAR: Record<string, string> = { dark: 'trim', lamp: 'head', amber: 'ind' };
const METAL: Record<string, number> = { chrome: 0xe6e9ec, silver: 0xa4a8ac, bowl: 0x9ba0a5, exhaust: 0x8d8f92, smoke: 0x4a4d52, gold: 0xc79a3c };

const makeFixed = () => ({
  matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }),
  metal: reflect(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.92 }), 1.1),
  reflector: new THREE.MeshPhysicalMaterial({ color: 0x8a0d10, roughness: 0.25, clearcoat: 1 }),
  lensRed: reflect(new THREE.MeshPhysicalMaterial({ color: 0x6e0307, roughness: 0.04, transparent: true, opacity: 0.82, clearcoat: 1, depthWrite: false }), 0.8),
  lensAmber: reflect(new THREE.MeshPhysicalMaterial({ color: 0xc96a10, roughness: 0.05, transparent: true, opacity: 0.75, clearcoat: 1, depthWrite: false }), 1.2),
  lensDark: reflect(new THREE.MeshPhysicalMaterial({ color: 0x0c0d0f, roughness: 0.04, transparent: true, opacity: 0.72, clearcoat: 1, depthWrite: false }), 1.2),
  lens: reflect(new THREE.MeshPhysicalMaterial({ color: 0x20272c, roughness: 0.02, transparent: true, opacity: 0.12, clearcoat: 1, depthWrite: false }), 1.3),
});
// Made on first use: CarModel and this module import each other.
let fixed: ReturnType<typeof makeFixed> | null = null;

/**
 * A car from its built body (see baked.ts): paint, glass, lamps, trim, cabin; plus what the garage
 * can change: wheels, plates, aero, underglow, stance.
 */
export function buildReal(def: CarDef, look: CarLook, mounts: [number, number, number][], wheelRadius: number, suspRest: number, baked: Baked): BuiltCar {
  const root = new THREE.Group(), body = new THREE.Group();
  const M = baked.meta, { W, H, L } = M, coarse = !baked.tables;
  const groundY = mounts[0][1] - suspRest * 0.62 - wheelRadius;
  const zF = mounts[0][2], zR = mounts[2][2];
  body.position.y = groundY;
  root.add(body);

  const paint = paintMaterial(look.color, look.finish);
  if (look.stripes) {
    paint.carUniforms.stripeColor.value.setHex(look.stripeColor);
    paint.carUniforms.stripeA.value = look.stripes === 1 ? 0.18 : 0.24;
    paint.carUniforms.stripeB.value = look.stripes === 1 ? -0.18 : 99;
  }
  const glass = reflect(new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x26332f).lerp(new THREE.Color(0x030405), look.tint), roughness: 0.012, transparent: true, opacity: 0.42 + look.tint * 0.5, depthWrite: false, specularIntensity: 1, ior: 1.52,
  }), 1.6);
  const screen = reflect(new THREE.MeshPhysicalMaterial({ color: 0x24332f, roughness: 0.01, transparent: true, opacity: 0.34 + look.tint * 0.12, depthWrite: false, specularIntensity: 1, ior: 1.52 }), 1.7);
  const headLamp = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, emissive: 0xfff3dc, emissiveIntensity: 0.4, roughness: 0.1, metalness: 0.3 });
  const tailLamp = new THREE.MeshPhysicalMaterial({ color: 0x5a0205, emissive: 0xff0505, emissiveIntensity: 0.25, roughness: 0.08, clearcoat: 1 });
  const stopLamp = new THREE.MeshPhysicalMaterial({ color: 0x3a0305, emissive: 0xff0808, emissiveIntensity: 0, roughness: 0.08, clearcoat: 1 });
  const reverseLamp = new THREE.MeshPhysicalMaterial({ color: 0xd2d5d8, emissive: 0xf4f7ff, emissiveIntensity: 0, roughness: 0.05, clearcoat: 1 });
  const indL = shared.amber.clone(), indR = shared.amber.clone();
  // Panel gaps are thinner than a pixel from a few metres away, where plain black would break up
  // into dots: they fade towards the paint as they shrink.
  const gap = new THREE.MeshStandardNodeMaterial({ roughness: 0.6 });
  const px = fwidth(positionView.x).max(fwidth(positionView.y)).max(1e-5);
  gap.colorNode = mix(uniform(paint.color), vec3(0.002), px.reciprocal().mul(0.0055).clamp(0.3, 1));
  fixed ??= makeFixed();
  const mats: Record<string, THREE.Material> = {
    ...fixed, paint, gap, glass, screen, head: headLamp, tail: tailLamp, stop: stopLamp, reverse: reverseLamp, drl: shared.drl, gloss: shared.gloss, mirror: shared.mirror, indL, indR,
  };

  // One mesh per material, both halves of the car in it. All of it bends when the car is hit.
  const dentable: THREE.Mesh[] = [], bins = new Map<string, { g: Baked['groups'][number]; sx: 1 | -1; rgb: THREE.Color | null }[]>();
  for (const g of baked.groups) {
    if (g.m.startsWith('shadow:')) continue;
    // "paint@spoiler": parts that make way for something from the garage.
    const [full, tag] = g.m.split('@'), name = coarse ? (FAR[full] ?? full) : full;
    if ((tag === 'spoiler' && look.spoiler) || (tag === 'bumper' && look.bumper)) continue;
    for (const sx of g.single ? ([1] as const) : ([1, -1] as const)) {
      const c = MATTE[name] ?? METAL[name], key = name === 'ind' ? (sx > 0 ? 'indL' : 'indR') : name in MATTE ? 'matte' : name in METAL ? 'metal' : mats[name] ? name : 'matte';
      let l = bins.get(key);
      if (!l) bins.set(key, (l = []));
      l.push({ g, sx, rgb: key === 'matte' || key === 'metal' ? new THREE.Color(c ?? 0x1c1d1f) : null });
    }
  }
  for (const [key, list] of bins) {
    const nv = list.reduce((a, q) => a + q.g.pos.length, 0), ni = list.reduce((a, q) => a + q.g.idx.length, 0);
    const pos = new Float32Array(nv), nor = new Float32Array(nv), idx = new Uint32Array(ni), col = list[0].rgb ? new Float32Array(nv) : null;
    let v = 0, t = 0;
    for (const { g, sx, rgb } of list) {
      const base = v / 3, n = g.pos.length;
      for (let i = 0; i < n; i += 3, v += 3) {
        pos[v] = g.pos[i] * sx;
        pos[v + 1] = g.pos[i + 1];
        pos[v + 2] = g.pos[i + 2] + zF;
        nor[v] = g.nor[i] * sx;
        nor[v + 1] = g.nor[i + 1];
        nor[v + 2] = g.nor[i + 2];
        if (col && rgb) (col[v] = rgb.r), (col[v + 1] = rgb.g), (col[v + 2] = rgb.b);
      }
      for (let i = 0; i < g.idx.length; i += 3, t += 3) {
        idx[t] = g.idx[i] + base;
        idx[t + 1] = g.idx[i + (sx > 0 ? 1 : 2)] + base;
        idx[t + 2] = g.idx[i + (sx > 0 ? 2 : 1)] + base;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const m = new THREE.Mesh(geo, mats[key]);
    m.castShadow = false;
    m.receiveShadow = true;
    // Lamp insides, then lenses, then windows: clear layers draw from the inside out.
    m.renderOrder = key.startsWith('lens') ? 1 : 0;
    body.add(m);
    dentable.push(m);
  }

  // Underside: the lowest height the flank still has body at.
  const low = (s: number) => {
    const T = baked.tables;
    if (T) for (let y = 0.15; y < 0.7; y += 0.02) if (at(T.side, s, y) > W * 0.25) return y;
    return 0.3;
  };

  // The shadow comes from a coarse shell only shadow cameras see.
  {
    const list = baked.groups.filter((g) => g.m.startsWith('shadow:')), pos: number[] = [], idx: number[] = [];
    for (const g of list)
      for (const sx of [1, -1]) {
        const base = pos.length / 3;
        for (let i = 0; i < g.pos.length; i += 3) pos.push(g.pos[i] * sx, g.pos[i + 1], g.pos[i + 2] + zF);
        for (let i = 0; i < g.idx.length; i += 3) idx.push(g.idx[i] + base, g.idx[i + (sx > 0 ? 1 : 2)] + base, g.idx[i + (sx > 0 ? 2 : 1)] + base);
      }
    // Closed underneath, at the sills.
    const base = pos.length / 3, under = belly(list.map((g) => g.pos), low(M.L * 0.5)).map((v, i) => (i % 3 === 2 ? v + zF : v));
    for (const v of under) pos.push(v);
    for (let i = 0; i < under.length / 3; i++) idx.push(base + i);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
    m.layers.set(SHADOW_LAYER);
    m.castShadow = true;
    m.name = 'shadow-shell';
    body.add(m);
  }

  // z (chassis space) to s and the other way round.
  const S = (z: number) => zF + M.fo - z, Z = (s: number) => zF + M.fo - s;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], parent: THREE.Object3D = body, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const e = new THREE.Object3D();
  const placed = (geo: THREE.BufferGeometry, p: THREE.Vector3Like, to?: THREE.Vector3Like, scale?: THREE.Vector3Like, rot?: THREE.Euler) => {
    e.position.set(p.x, p.y, p.z);
    e.rotation.set(0, 0, 0);
    e.scale.set(1, 1, 1);
    if (to) e.lookAt(to.x, to.y, to.z);
    if (rot) e.rotation.copy(rot);
    if (scale) e.scale.set(scale.x, scale.y, scale.z);
    e.updateMatrix();
    return geo.applyMatrix4(e.matrix);
  };

  // ---- Number plates ----
  const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture(look.plate), roughness: 0.4 });
  for (const [k, sg] of [['front', 1], ['rear', -1]] as const) {
    const q = M.plates[k];
    if (!q) continue;
    const p = new THREE.Vector3(q.p[0], q.p[1], Z(q.p[2]) + sg * 0.006);
    add(placed(new THREE.PlaneGeometry(q.w, q.h), p, p.clone().add(new THREE.Vector3(q.n[0], q.n[1], -q.n[2]))), plateMat, body, false);
  }

  // ---- The driver (right-hand drive) ----
  let seat: BuiltCar['seat'];
  if (!coarse) {
    const lean = recline(baked), sleeve = [0xe8e4da, 0x24344f, 0x6b1f2a, 0x3d4a3a, 0xd0d6de][Math.floor(Math.abs(Math.sin(look.color * 0.37)) * 5)];
    const d = M.driver, v = (q: V3L) => new THREE.Vector3(q[0], q[1], Z(q[2])), w = v(d.wheel), hip = v(d.hip), ped = v(d.pedals);
    const drv = rider({
      hip, lean: -lean, hands: [new THREE.Vector3(w.x + 0.15, w.y + 0.06, w.z - 0.03), new THREE.Vector3(w.x - 0.15, w.y + 0.06, w.z - 0.03)],
      feet: [new THREE.Vector3(hip.x + 0.1, ped.y, ped.z), new THREE.Vector3(hip.x - 0.12, ped.y, ped.z)],
      shirt: sleeve, pants: 0x2a2c32, helmet: null,
    });
    drv.traverse((m) => {
      if (m instanceof THREE.Mesh) m.castShadow = false;
    });
    body.add(crew(drv));
    seat = () => bakedSeat({
      M, groups: baked.groups, sport: ['coupe', 'muscle', 'super'].includes(def.style) || def.id === 'toofan', old: def.id === 'chhotu' || def.id === 'dabba', lean, groundY, zF, sleeve,
      part: (k) => dentable.find((m) => m.material === mats[k]),
    });
  }

  const f = Z(0), r = Z(L);
  if (baked.tables && (look.spoiler || look.bumper || look.skirts)) fitAero(baked.tables);

  // ---- Contact shadow and underglow ----
  blob ??= canvasTex(128, 128, (g) => {
    // A soft-edged rounded box, dark right out to the tyres. (In greys: an alpha map is read from its colour, so fading the alpha would leave a hard edge.)
    const d = g.createImageData(128, 128);
    for (let i = 0; i < 128 * 128; i++) {
      const r = (((i % 128) / 63.5 - 1) ** 4 + (((i >> 7) / 63.5 - 1) ** 4)) ** 0.25, k = Math.min(1, Math.max(0, (1 - r) / 0.42));
      d.data.set([0, 1, 2].map(() => 255 * k * k * (3 - 2 * k)), i * 4);
      d.data[i * 4 + 3] = 255;
    }
    g.putImageData(d, 0, 0);
  }, false);
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.25, L * 1.08).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: blob, transparent: true, opacity: 0.55, depthWrite: false }));
  sh.position.set(0, groundY + 0.025, (f + r) / 2);
  sh.renderOrder = 1;
  root.add(sh);
  const glow = look.underglow >= 0
    ? buildUnderglow(root, look.underglow, { W, L, groundY, sill: low(L * 0.5), half: Math.max(0.3, (zF - zR) / 2 - wheelRadius - 0.12), zc: (zF + zR) / 2, inset: 0.16 })
    : null;

  const { pivots, spinners } = buildWheels(root, look, mounts, wheelRadius, Math.max(0.19, Math.min(0.3, W * 0.125)), M.wheel);
  const ex = M.exhaust[0] ?? [W * 0.3, 0.25, L];
  return {
    root, pivots, spinners, paint, dentable, headLamp, tailLamp, stopLamp, reverseLamp, indL, indR, glow,
    headPos: [1, -1].map((sx) => new THREE.Vector3(sx * M.head[0], M.head[1] + groundY, Z(M.head[2]))),
    exhaust: new THREE.Vector3(ex[0], groundY + ex[1], Z(ex[2]) - 0.05), groundY, seat,
  };

  /** Bolts on what the garage fitted, bent to the body's own surfaces. */
  function fitAero(T: NonNullable<Baked['tables']>) {
    const archR = wheelRadius + 0.05, boot = M.aero === 'deck';
    const top = (x: number, z: number) => at(T.top, Math.abs(x), S(z));
    const xAt = (z: number, y: number) => Math.max(0, at(T.side, S(z), y));
    const hw = (z: number) => Math.max(...[0.3, 0.42, 0.55, 0.68].map((k) => xAt(z, H * k)));
    const endAt = (t: 'front' | 'rear', x: number, y: number) => {
      // Beyond the corner, the last point still on the face.
      for (let a = Math.abs(x); a >= 0; a -= 0.03) {
        const s = at(T[t], a, y);
        if (s > -1) return Z(s);
      }
      return t === 'front' ? f : r;
    };
    // Roof's trailing edge: walk back from the middle until the roof falls away.
    let roofS = L * 0.5;
    while (roofS < L - 0.05 && at(T.top, 0, roofS + 0.03) > H - 0.12) roofS += 0.03;
    let deckS = L - 0.25;
    while (deckS > L * 0.6 && at(T.top, 0, deckS - 0.05) - at(T.top, 0, deckS) < 0.022) deckS -= 0.05;
    const nB = low(0.12), tB = low(L - 0.12), mB = low(L * 0.5);
    buildAero({
        add, placed, paint, carbon: shared.gloss, trim: shared.trim, housing: shared.housing, body, look, W, H,
        b: { f, r, hw, bot: (z) => (z > zF ? nB : z < zR ? tB : mB), xAt, frontZ: (x, y) => endAt('front', x, y), rearZ: (x, y) => endAt('rear', x, y) },
        boot, van: def.style === 'van', deckLen: Math.max(0.3, L - deckS), roofEnd: Z(roofS), roofHalf: W * 0.36, shellY: top, roofY: top, zF, zR, archR, nBot: nB, tBot: tB,
      });
  }
}
type V3L = [number, number, number];
