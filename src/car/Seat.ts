import * as THREE from 'three/webgpu';
import { look as at, type Baked } from '../cars/baked';

/** Which steering wheel and instruments a seat gets (see Cabin.ts). */
export type SeatKind = 'old' | 'road' | 'sport' | 'truck' | 'auto' | 'bike' | 'f1' | 'tank';

/**
 * Where the driver sits, for the driver's-seat camera and the close-up cabin. Points are in the
 * space of the car's root (chassis space: +z forward, +x left).
 */
export interface Seat {
  kind: SeatKind;
  /** The driver's eyes, and where they move to for a look back over the shoulder. */
  eye: THREE.Vector3;
  back: THREE.Vector3;
  /** Resting tilt of the view (rad, + down) and its field of view when that isn't the usual one. */
  pitch: number;
  fov?: number;
  /** Steering wheel: hub, tilt of its plane back from upright, radius. */
  wheel?: { p: THREE.Vector3; tilt: number; r: number };
  /** Instruments: middle of the face, its tilt, size, and whether they need a hood of their own. */
  dials?: { p: THREE.Vector3; tilt: number; w: number; h: number; hood: boolean };
  /** Interior mirror. */
  mirror?: { p: THREE.Vector3; w: number; h: number };
  /** Hands and sleeves on the wheel. */
  sleeve?: number;
  glove?: number;
  /** The painted shell (its inside is drawn as door cards and roof lining) and the windscreen. */
  shell?: THREE.Mesh;
  screen?: THREE.Mesh;
  /** The cabin's inner skin (body space of `trim`), instead of the whole shell. Made for this seat: the cabin disposes of it. */
  lining?: THREE.BufferGeometry;
  /** Wheel, hands and dials are drawn this much smaller and nearer the eye (1 = life size): the same picture, clear of the dashboard. */
  near?: number;
  /** The trim mesh with the dashboard and seats in it: lit softly by the instruments at night. */
  trim?: THREE.Mesh;
  /** Handlebar: its turn in the body's space, and where the body stands in the root's. */
  bars?: { turn: () => THREE.Matrix4; off: THREE.Vector3 };
  /** The eyes ride on this and turn with it (a tank's turret). */
  mount?: THREE.Object3D;
  /** Left out of the driver's own view. */
  hide?: THREE.Object3D[];
}

/** Marks what belongs to the driver (body, the steering wheel that goes with it): left out in the driver's view. */
export function crew<T extends THREE.Object3D>(o: T): T {
  o.traverse((m) => void (m.userData.crew = true));
  return o;
}

/**
 * Moves the triangles that `inside` picks to the end of a mesh's index and notes how many there are
 * (`userData.tail`), so the driver's view can stop drawing before them (see setTails).
 */
export function toTail(m: THREE.Mesh, inside: (x: number, y: number, z: number) => boolean) {
  const g = m.geometry, p = g.attributes.position.array, ix = g.index!.array, n = ix.length, keep: number[] = [], tail: number[] = [];
  const ok = new Uint8Array(p.length / 3);
  for (let i = 0; i < ok.length; i++) ok[i] = inside(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]) ? 1 : 0;
  for (let i = 0; i < n; i += 3) (ok[ix[i]] && ok[ix[i + 1]] && ok[ix[i + 2]] ? tail : keep).push(ix[i], ix[i + 1], ix[i + 2]);
  (ix as Uint32Array).set(keep);
  (ix as Uint32Array).set(tail, keep.length);
  g.index!.needsUpdate = true;
  m.userData.tail = tail.length;
}

/** The seat of a car built from its baked body (cars/realCar.ts). `s` runs back from the front bumper, driver x < 0. */
export function bakedSeat(o: {
  M: Baked['meta']; groups: Baked['groups']; sport: boolean; old: boolean; lean: number; groundY: number; zF: number; sleeve: number;
  /** The car's meshes by material. */
  part: (key: string) => THREE.Mesh | undefined;
}): Seat {
  const { M, groundY, zF } = o, d = M.driver, Z = (s: number) => zF + M.fo - s, V = (x: number, y: number, z: number) => new THREE.Vector3(x, y + groundY, z);
  const [wx, wy, ws] = d.wheel, wz = Z(ws);
  const rest = V(d.hip[0], d.hip[1] + 0.58 * Math.cos(o.lean) + 0.235, Z(d.hip[2]) - 0.58 * Math.sin(o.lean) + 0.2);
  // The wheel that came with the body: a thin tilted disc round the hub. (Its axis leans up towards the driver.)
  const rim = (x: number, y: number, z: number) => {
    const dx = x - wx, dy = y - wy, dz = z - wz, a = dy * 0.4 - dz * 0.92;
    return Math.abs(a) < 0.05 && dx * dx + dy * dy + dz * dz < 0.225 * 0.225;
  };
  // The glass: bottom and top edge, half widths.
  const glass = o.groups.filter((g) => g.m === 'screen' && !g.single);
  let y0 = 9, y1 = -9;
  const each = (gs: Baked['groups'], f: (x: number, y: number, z: number) => void) => { for (const g of gs) for (let i = 0; i < g.pos.length; i += 3) f(g.pos[i], g.pos[i + 1], g.pos[i + 2] + zF); };
  each(glass, (_x, y) => { y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
  let z0 = 0, z1 = 0, n0 = 0, n1 = 0, hw = 0;
  each(glass, (x, y, z) => {
    if (y < y0 + 0.05) (z0 += z), n0++;
    if (y > y1 - 0.05) (z1 += z), n1++;
    hw = Math.max(hw, x);
  });
  z0 /= n0 || 1;
  z1 /= n1 || 1;
  // The driver's eyes: where the windscreen, on the slice of the car he sits in, opens far enough up and
  // down (TOP and FOOT, as slopes) to fill half the picture. That is ahead of a real head in low cars.
  const eye = rest.clone();
  let foot = FOOT, tall = TOP;
  if (n0) {
    const [yB, zB, yT, zT] = slice(glass, Math.abs(wx), zF);
    eye.z = Math.min(zT - 0.18, Math.max(rest.z, (TOP * zT + FOOT * zB - (yT - yB)) / (TOP + FOOT)));
    eye.y = groundY + Math.max(yB + 0.16 * (zB - eye.z), Math.min(rest.y - groundY, yT - TOP * (zT - eye.z), yT - 0.09)); // (Nearer to the roof, the camera's near plane would cut it open.)
    foot = (eye.y - groundY - yB) / (zB - eye.z);
    tall = (yT - eye.y + groundY) / (zT - eye.z);
    rest.y = Math.min(rest.y, groundY + yT - 0.05);
  }
  const slope = (z1 - z0) / Math.max(0.05, y1 - y0);
  // Wipers parked on the glass: thin trim lying just off it.
  const wiper = (x: number, y: number, z: number) => {
    const off = z - (z0 + (y - y0) * slope);
    return y > y0 - 0.02 && y < y1 && Math.abs(x) < hw && off > -0.16 && off < 0.09;
  };
  const matte = o.part('matte'), metal = o.part('metal');
  if (metal) toTail(metal, rim);
  // The cabin hangs a mirror of its own.
  const glasses = o.part('mirror');
  if (glasses) toTail(glasses, (x) => Math.abs(x) < 0.3);
  // The baked lining is cut along whole triangles, which shows as spikes from this close: the cabin
  // brings a skin of its own. Its column goes with the old wheel.
  const copies = new Set<string>(), key = (x: number, y: number, z: number) => `${Math.round(Math.abs(Math.fround(x)) * 5e3)},${Math.round(Math.fround(y) * 5e3)},${Math.round(Math.fround(z) * 5e3)}`;
  each(o.groups.filter((g) => !g.single && (g.m === 'lining' || g.m === 'dash')), (x, y, z) => { if (z > rest.z - 0.1) copies.add(key(x, y, z)); });
  // (Behind the seats its edges are clean, and it closes the sides low down for the look back.)
  const column = (x: number, y: number, z: number) => Math.abs(x - wx) < 0.07 && z > wz - 0.05 && z < wz + 0.33 && Math.abs(y - (wy - (z - wz) * 0.46)) < 0.07;
  const gone = (x: number, y: number, z: number) => rim(x, y, z) || column(x, y, z) || copies.has(key(x, y, z));
  // Wheel and dials stand in the same place of the picture in every car: the rim just under the foot
  // of the screen, the dials seen between it and the hub. Life size, unless the dashboard is in the way.
  const r = o.sport ? 0.178 : o.old ? 0.19 : 0.185, ey = eye.y - groundY, hz = eye.z + 0.44, hy = ey - Math.min(0.35, foot + 0.045) * (0.44 + r * 0.4) - r * 0.917, edge = eye.z + 0.6;
  const see = (y: number, z: number) => ey + ((y - ey) * (edge - eye.z)) / (z - eye.z), hi = see(hy + r * 0.917 - 0.022, hz + r * 0.4), h = 0.13, cy = hi - h * 0.5 - 0.012;
  const hit = Math.min(...['matte', 'metal', 'gloss', 'screen'].map((k) => { const m = o.part(k); return m ? firstHit(m, wx, ey, eye.z, edge, cy, h * 1.35, eye.z + 0.12, gone) : edge; }));
  const near = Math.min(1, (hit - 0.02 - eye.z) / (edge - eye.z));
  // Looking back: from between the seats, or over the roof where an engine stands behind them.
  const back = new THREE.Vector3(rest.x * 0.2, rest.y + 0.01, rest.z - 0.05);
  if (![0, 0.07, 0.14].some((q) => o.groups.some((g) => g.m === 'glass' && open(g, zF, back.x, back.y - groundY - q, rest.z - 0.4)))) back.set(0, groundY + M.H + 0.16, rest.z - 0.3);
  const mir: number[] = [9, 9, 9, -9, -9, -9];
  each(o.groups.filter((g) => g.m === 'mirror' && g.single), (x, y, z) => {
    if (Math.abs(x) < 0.3) [x, y, z].forEach((v, i) => { mir[i] = Math.min(mir[i], v); mir[i + 3] = Math.max(mir[i + 3], v); });
  });
  // The case of the baked mirror (the cabin's own is turned to the driver and would cut through it).
  const housing = (x: number, y: number, z: number) => x > mir[0] - 0.03 && x < mir[3] + 0.03 && y > mir[1] - 0.03 && y < mir[4] + 0.035 && z > mir[2] - 0.03 && z < mir[5] + 0.07;
  if (matte) toTail(matte, (x, y, z) => gone(x, y, z) || housing(x, y, z) || (n0 > 0 && wiper(x, y, z)));
  // The mirror hangs under the top of the glass, as far across as the picture reaches.
  const across = Math.min(0.68, (0 - eye.x) / Math.max(0.2, z1 - eye.z)), rise = Math.min(tall, 0.42) - 0.085, reach = Math.max(0.17, 0.8 * ((z0 - eye.z + (ey - y0) * slope) / (1 - rise * slope)));
  // Tilted down just far enough to have the whole of the dials in the picture.
  const pitch = Math.min(0.24, Math.max(0.06, Math.atan2(ey - (cy - h * 0.5), edge - eye.z) - 0.5));
  return {
    kind: o.sport ? 'sport' : o.old ? 'old' : 'road', eye, back, pitch, near,
    wheel: { p: V(wx, hy, hz), tilt: 0.41, r },
    dials: { p: V(wx, cy, edge), tilt: Math.atan2(ey - cy, edge - eye.z) * 0.8, w: h * 2.37, h, hood: true },
    mirror: n0 ? { p: V(eye.x + across * reach, ey + rise * reach, eye.z + reach), w: 0.44 * reach, h: 0.115 * reach } : undefined,
    sleeve: o.sleeve, screen: n0 ? o.part('screen') : undefined, trim: matte, lining: skin(o.groups, zF, z0 + 0.12, y0 - 0.3, (x, y, z) => y < y0 + 0.14 && Math.abs(x) < hw - 0.05 && wiper(x, y, z)),
  };
}

/** Slopes from the eye to the top and the foot of the windscreen: together half the height of the picture. */
const TOP = 0.42, FOOT = 0.29;

/** Foot and top of the glass where the upright plane at `x` cuts it: [y, z, y, z]. */
function slice(glass: Baked['groups'], x: number, zF: number) {
  const out = [9, 0, -9, 0];
  for (const { pos: p, idx } of glass) for (let i = 0; i < idx.length; i++) {
    const a = idx[i] * 3, b = idx[i % 3 === 2 ? i - 2 : i + 1] * 3, k = (x - p[a]) / (p[b] - p[a] || 1e-9);
    if (k < 0 || k > 1) continue;
    const y = p[a + 1] + (p[b + 1] - p[a + 1]) * k, z = p[a + 2] + (p[b + 2] - p[a + 2]) * k + zF;
    if (y < out[0]) (out[0] = y), (out[1] = z);
    if (y > out[2]) (out[2] = y), (out[3] = z);
  }
  return out;
}

/** Whether a line straight back at (x, y) passes through this glass behind `from`. */
function open(g: Baked['groups'][number], zF: number, x: number, y: number, from: number) {
  const p = g.pos, q = [0, 0, 0], up = [0, 0, 0];
  for (let i = 0; i < g.idx.length; i += 3) for (let sx = -1; sx < 2; sx += 2) {
    let behind = true;
    for (let k = 0; k < 3; k++) {
      const v = g.idx[i + k] * 3;
      (q[k] = p[v] * sx - x), (up[k] = p[v + 1] - y);
      if (p[v + 2] + zF > from) behind = false;
    }
    const a = q[0] * up[1] - q[1] * up[0], b = q[1] * up[2] - q[2] * up[1], c = q[2] * up[0] - q[0] * up[2];
    if (behind && ((a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0))) return true;
  }
  return false;
}

/** The bodywork round the cabin (paint, black trim, seals and gaps alike), to be drawn from inside. */
function skin(groups: Baked['groups'], zF: number, front: number, low: number, not: (x: number, y: number, z: number) => boolean) {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [], on = new Set(['paint', 'gloss', 'trim', 'rubber', 'gap', 'dark', 'chrome']);
  for (const g of groups) {
    if (!on.has(g.m.split('@')[0]) || (g.single && g.m === 'trim')) continue;
    for (const sx of g.single ? [1] : [1, -1]) {
      const map = new Map<number, number>();
      for (let i = 0; i < g.idx.length; i += 3) {
        const v = [g.idx[i], g.idx[i + (sx > 0 ? 1 : 2)], g.idx[i + (sx > 0 ? 2 : 1)]];
        if (v.some((k) => g.pos[k * 3 + 2] + zF > front || g.pos[k * 3 + 1] < low) || v.every((k) => not(g.pos[k * 3] * sx, g.pos[k * 3 + 1], g.pos[k * 3 + 2] + zF))) continue;
        for (const k of v) {
          let n = map.get(k);
          if (n === undefined) {
            map.set(k, (n = pos.length / 3));
            // (Sunk a little, so that chrome strips and badges let into the paint don't show through.)
            pos.push((g.pos[k * 3] - g.nor[k * 3] * 0.006) * sx, g.pos[k * 3 + 1] - g.nor[k * 3 + 1] * 0.006, g.pos[k * 3 + 2] - g.nor[k * 3 + 2] * 0.006 + zF);
            nor.push(g.nor[k * 3] * sx, g.nor[k * 3 + 1], g.nor[k * 3 + 2]);
          }
          idx.push(n);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setIndex(idx);
  return geo;
}

/** Nearest z (beyond `from`) at which the view from the eye to a dial face, h high at (x, cy, edge), meets the mesh. */
function firstHit(m: THREE.Mesh, x: number, ey: number, ez: number, edge: number, cy: number, h: number, from: number, skip: (x: number, y: number, z: number) => boolean) {
  const p = m.geometry.attributes.position.array, ix = m.geometry.index!.array, w = h * 1.18, dz = edge - ez;
  let best = edge;
  // Seen from the eye as a flat picture on the dials' plane: triangles over any of 5 × 25 spots on the face count.
  const X = [0, 0, 0], Y = [0, 0, 0], Q = [0, 0, 0];
  for (let i = 0; i < ix.length; i += 3) {
    let near = 9, far = -9, off = false, gone = 0;
    for (let k = 0; k < 3; k++) {
      const o = ix[i + k] * 3, z = p[o + 2], q = dz / (z - ez);
      if (z - ez < 0.05) off = true;
      if (skip(p[o], p[o + 1], z)) gone++;
      (X[k] = (p[o] - x) * q), (Y[k] = ey + (p[o + 1] - ey) * q - cy), (Q[k] = q);
      near = Math.min(near, z);
      far = Math.max(far, z);
    }
    if (off || gone === 3 || near >= best || far < from || Math.min(X[0], X[1], X[2]) > w || Math.max(X[0], X[1], X[2]) < -w || Math.min(Y[0], Y[1], Y[2]) > h * 0.5 || Math.max(Y[0], Y[1], Y[2]) < -h * 0.5) continue;
    const D = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]);
    if (Math.abs(D) < 1e-9) continue;
    for (let a = -2; a <= 2; a++) for (let b = -3; b <= 3; b += 0.25) {
      const sx = a * w * 0.48, sy = b * h * 0.16, u = ((sx - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (sy - Y[0])) / D, v = ((X[1] - X[0]) * (sy - Y[0]) - (sx - X[0]) * (Y[1] - Y[0])) / D;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const z = ez + dz / (Q[0] + u * (Q[1] - Q[0]) + v * (Q[2] - Q[0]));
      if (z > from) best = Math.min(best, z);
    }
  }
  return best;
}

/** How far a driver has to recline (rad) for his head to clear the roof. */
export function recline(baked: Baked) {
  const T = baked.tables, d = baked.meta.driver;
  let l = 0.16;
  if (T) for (; l < 0.72; l += 0.02) if (d.hip[1] + 0.58 * Math.cos(l) + 0.37 < at(T.top, Math.abs(d.hip[0]), d.hip[2] + 0.58 * Math.sin(l) - 0.05) - 0.03) break;
  return l;
}
