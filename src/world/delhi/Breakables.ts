import * as THREE from 'three/webgpu';
import type { SimBridge } from '../../sim/SimBridge';
import type { PropPart } from './props';

/**
 * Street furniture the car can knock down: electricity poles, street lights
 * and young trees. The map ships them as instanced props without colliders;
 * this module gives the ones near the car a removable static collider, so a
 * slow bump stops the car (and leans or cracks the post), while a hit above
 * the post's strength snaps it: the collider goes before the physics step
 * sees it, the car loses the momentum it took to break it, and the post
 * topples as a rigid rod pivoting on its base — clipping a stump, scattering
 * sparks / concrete chips / leaves — then lies across the road as a low
 * obstacle.
 */

/** Props standing in the map, which can be moved one by one (PropChunk in Streets.ts). */
export interface Posts {
  readonly parts: PropPart[];
  place(i: number, m: THREE.Matrix4): void;
  tint(i: number, out: THREE.Color): THREE.Color;
}

export type BreakKind = 'tree' | 'lamp' | 'pole';

/** Map prop ids (scripts/map/mesh.ts PROP) that can break. */
export const BREAKABLE_PROPS: Record<number, BreakKind> = { 2: 'tree', 3: 'lamp', 4: 'pole' };

interface Spec {
  /** Collider radius at scale 1 (m), collider height (m). */
  r: number;
  h: number;
  /** Closing speed that snaps it (m/s). */
  breakV: number;
  /** Share of the closing speed the car loses breaking it. */
  absorb: number;
  /** Lying-down angle (a tree rests on its crown). */
  rest: number;
  /** Stump height (0 = sheared off at the base plate). */
  stump: number;
}

const SPECS: Record<BreakKind, Spec> = {
  // Concrete pole: strong, takes a 40 km/h hit to snap, and costs the car a lot.
  pole: { r: 0.14, h: 5, breakV: 11, absorb: 0.42, rest: 1.52, stump: 0.45 },
  // Thin steel lamp post: folds at ~25 km/h.
  lamp: { r: 0.13, h: 6, breakV: 7, absorb: 0.22, rest: 1.54, stump: 0 },
  // Young neem: bends, then snaps at ~32 km/h.
  tree: { r: 0.2, h: 2.5, breakV: 9, absorb: 0.34, rest: 1.25, stump: 0.6 },
};

interface Item {
  kind: BreakKind;
  tile: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  sz: number;
  /** The tile's props of its kind, and which of them it is. */
  props: Posts;
  index: number;
  r: number;
  collider: number;
  /** Closing speed it can still absorb before giving way. */
  health: number;
  /** Permanent lean (rad) about a horizontal axis (ax, az). */
  lean: number;
  ax: number;
  az: number;
  broken: boolean;
  cd: number;
}

interface Faller {
  item: Item;
  group: THREE.Group;
  /** Tilt axis (unit, horizontal) and fall angle. */
  ax: number;
  az: number;
  theta: number;
  omega: number;
  /** Pivot height above the base (the break point). */
  len: number;
  /** How far the piece rises as it lies down, to rest on a footpath or kerb rather than in it. */
  lift: number;
  vx: number;
  vz: number;
  px: number;
  pz: number;
  settled: boolean;
  collider: number;
}

interface Bit {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; spin: number;
  life: number; max: number; size: number;
}

export interface BreakEvent {
  kind: BreakKind;
  x: number;
  z: number;
  /** Closing speed at the hit (m/s). */
  v: number;
  broke: boolean;
  /** Velocity change the post takes out of the car, along (nx, nz) (pointing car → post). */
  dv: number;
  nx: number;
  nz: number;
}

export interface CarBody {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  hw: number;
  hl: number;
}

const ACTIVE = 32;
const CELL = 24;
const G = 9.81;

function boxTrimesh(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pos = new Float32Array(24);
  let k = 0;
  for (const dy of [-hy, hy])
    for (const [dx, dz] of [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]]) {
      pos[k++] = cx + dx * c + dz * s;
      pos[k++] = cy + dy;
      pos[k++] = cz - dx * s + dz * c;
    }
  // Outward faces (both windings are fine for a static trimesh, keep them consistent anyway).
  const idx = new Uint32Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
  ]);
  return { pos, idx };
}

export class Breakables {
  readonly root = new THREE.Group();
  onEvent: ((e: BreakEvent) => void) | null = null;
  /** Ground height under (x, z), or NaN if unknown (set by the world: a physics ray). */
  ground: ((x: number, z: number, below: number) => number) | null = null;
  /** The fallen piece hit the ground (for a thud). */
  onLand: ((kind: BreakKind, x: number, z: number, v: number) => void) | null = null;
  private items: Item[] = [];
  private grid = new Map<number, Item[]>();
  private active = new Set<Item>();
  private fallers: Faller[] = [];
  private stumps: THREE.Mesh[] = [];
  private mtx = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private axis = new THREE.Vector3();
  private col = new THREE.Color();
  private eul = new THREE.Euler();
  private deadHead = new THREE.MeshStandardMaterial({ color: 0x9a9a92, roughness: 0.4, metalness: 0.5 });
  private stumpGeo = new THREE.CylinderGeometry(1, 1.1, 1, 8).translate(0, 0.5, 0);
  // Debris: concrete chips / bark, leaves, sparks.
  private chips: THREE.InstancedMesh;
  private leaves: THREE.InstancedMesh;
  private sparks: THREE.InstancedMesh;
  private chipBits: Bit[] = [];
  private leafBits: Bit[] = [];
  private sparkBits: Bit[] = [];

  private sim: SimBridge;

  // A plain field, not a parameter property, so Node can load this file for scripts/crowd-sim.ts.
  constructor(sim: SimBridge) {
    this.sim = sim;
    this.root.name = 'breakables';
    const chipMat = new THREE.MeshStandardMaterial({ color: 0xb8b2a6, roughness: 0.95 });
    this.chips = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.6, 0.8), chipMat, 160);
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4f6b2a, roughness: 0.8, side: THREE.DoubleSide });
    this.leaves = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 0.55), leafMat, 220);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffc070, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false });
    this.sparks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.025, 0.025, 1), sparkMat, 140);
    for (const m of [this.chips, this.leaves, this.sparks]) {
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = m !== this.sparks;
      this.root.add(m);
    }
  }

  /** One of each mesh a broken post brings that nothing standing uses, so their shaders are built while loading. */
  swatches(geo: THREE.BufferGeometry, kinds: (PropPart[] | null | undefined)[]) {
    const out: THREE.Mesh[] = [];
    for (const shadow of [true, false]) {
      const head = new THREE.InstancedMesh(geo, this.deadHead, 1);
      head.castShadow = shadow;
      out.push(head);
    }
    // (A stump takes its post's own material, but isn't instanced.)
    for (const parts of kinds) {
      if (!parts?.length) continue;
      const stump = new THREE.Mesh(this.stumpGeo, parts[0].mat);
      stump.castShadow = true;
      out.push(stump);
    }
    return out;
  }

  private key(x: number, z: number) {
    return (Math.floor(x / CELL) + 4096) * 8192 + (Math.floor(z / CELL) + 4096);
  }

  /**
   * Whether a standing (unbroken) pole, lamp or small tree is within `pad` of (x, z): for people
   * and traffic stepping round them. No allocation; it looks in the next cell too when (x, z) is
   * that close to a cell's edge.
   */
  standingNear(x: number, z: number, pad: number) {
    const reach = pad + 0.25; // the widest post (a small tree) is about 0.21 m
    const c0x = Math.floor((x - reach) / CELL), c1x = Math.floor((x + reach) / CELL);
    const c0z = Math.floor((z - reach) / CELL), c1z = Math.floor((z + reach) / CELL);
    for (let cx = c0x; cx <= c1x; cx++)
      for (let cz = c0z; cz <= c1z; cz++) {
        const l = this.grid.get((cx + 4096) * 8192 + (cz + 4096));
        if (!l) continue;
        for (const it of l) if (!it.broken && (it.x - x) ** 2 + (it.z - z) ** 2 < (it.r + pad) ** 2) return true;
      }
    return false;
  }

  /** Registers one instance of a breakable prop as the tile builds. */
  add(kind: BreakKind, tile: string, d: Float32Array, o: number, props: Posts, index: number) {
    const sx = d[o + 4], sy = d[o + 5], sz = d[o + 6];
    // Big old trees keep their static collider from the map and never break.
    if (kind === 'tree' && sx > 1.05) return;
    const spec = SPECS[kind];
    const it: Item = {
      kind, tile, x: d[o], y: d[o + 1], z: d[o + 2], yaw: d[o + 3], sx, sy, sz, props, index,
      r: spec.r * (kind === 'tree' ? sx : 1), collider: 0, health: spec.breakV * 1.7, lean: 0, ax: 1, az: 0, broken: false, cd: 0,
    };
    this.items.push(it);
    const k = this.key(it.x, it.z);
    let l = this.grid.get(k);
    if (!l) this.grid.set(k, (l = []));
    l.push(it);
  }

  /** Forget a tile's posts (it is unloading). */
  dropTile(tile: string) {
    for (const it of this.items) if (it.tile === tile) this.setCollider(it, false);
    this.items = this.items.filter((it) => it.tile !== tile);
    for (const [k, l] of this.grid) {
      const keep = l.filter((it) => it.tile !== tile);
      if (keep.length) this.grid.set(k, keep);
      else this.grid.delete(k);
    }
    for (const it of [...this.active]) if (it.tile === tile) this.active.delete(it);
    for (const f of this.fallers.filter((f) => f.item.tile === tile)) this.removeFaller(f);
    this.fallers = this.fallers.filter((f) => f.item.tile !== tile);
  }

  private setCollider(it: Item, on: boolean) {
    if (on && !it.collider && !it.broken) {
      const h = SPECS[it.kind].h;
      const b = boxTrimesh(it.x, it.y + h / 2 - 0.3, it.z, it.r, h / 2 + 0.3, it.r, it.yaw);
      it.collider = this.sim.addTrimesh(b.pos, b.idx, 4);
    } else if (!on && it.collider) {
      this.sim.removeStatic(it.collider);
      it.collider = 0;
    }
  }

  private removeFaller(f: Faller) {
    this.root.remove(f.group);
    f.group.traverse((o) => o instanceof THREE.InstancedMesh && o.dispose());
    if (f.collider) this.sim.removeStatic(f.collider);
  }

  /** Rewrites the instance matrices of an item's parts (lean, or hidden once broken). */
  private pose(it: Item) {
    this.p.set(it.x, it.y, it.z);
    this.q.setFromAxisAngle(this.axis.set(0, 1, 0), it.yaw);
    if (it.lean) this.q.premultiply(this.q2.setFromAxisAngle(this.axis.set(it.ax, 0, it.az), it.lean));
    if (it.broken) this.s.set(0, 0, 0);
    else this.s.set(it.sx, it.sy, it.sz);
    this.mtx.compose(this.p, this.q, this.s);
    it.props.place(it.index, this.mtx);
  }

  /**
   * Call once per frame before the physics steps with the car's state.
   * `look` is how far ahead (s) to predict contact.
   */
  update(dt: number, car: CarBody, look = 0.05) {
    // Colliders only near the car.
    const want = new Set<Item>();
    const cx0 = Math.floor((car.x - ACTIVE) / CELL), cx1 = Math.floor((car.x + ACTIVE) / CELL);
    const cz0 = Math.floor((car.z - ACTIVE) / CELL), cz1 = Math.floor((car.z + ACTIVE) / CELL);
    for (let cx = cx0; cx <= cx1; cx++)
      for (let cz = cz0; cz <= cz1; cz++) {
        const l = this.grid.get((cx + 4096) * 8192 + (cz + 4096));
        if (!l) continue;
        for (const it of l) if (!it.broken && Math.abs(it.x - car.x) < ACTIVE && Math.abs(it.z - car.z) < ACTIVE) want.add(it);
      }
    for (const it of this.active) if (!want.has(it)) this.setCollider(it, false);
    for (const it of want) this.setCollider(it, true);
    this.active = want;

    // Contact prediction against the car's footprint box.
    const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    const rx = fz, rz = -fx;
    for (const it of want) {
      it.cd -= dt;
      if (Math.abs(car.y - it.y) > 3) continue;
      const dx = it.x - car.x, dz = it.z - car.z;
      const lz = dx * fx + dz * fz, lx = dx * rx + dz * rz;
      const qx = Math.abs(lx) - car.hw, qz = Math.abs(lz) - car.hl;
      const gap = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - it.r;
      if (gap > 1.5) continue;
      // Normal from the nearest point of the box to the post.
      const nxl = lx - Math.max(-car.hw, Math.min(car.hw, lx)), nzl = lz - Math.max(-car.hl, Math.min(car.hl, lz));
      let nl = Math.hypot(nxl, nzl);
      let wx: number, wz: number;
      if (nl > 1e-3) {
        wx = (rx * nxl + fx * nzl) / nl;
        wz = (rz * nxl + fz * nzl) / nl;
      } else {
        nl = Math.hypot(dx, dz) || 1;
        wx = dx / nl;
        wz = dz / nl;
      }
      const closing = car.vx * wx + car.vz * wz;
      if (closing < 1 || gap - closing * look > 0.12) continue;
      const spec = SPECS[it.kind];
      if (closing >= spec.breakV || closing >= it.health) {
        this.snap(it, closing, wx, wz, car);
        this.onEvent?.({ kind: it.kind, x: it.x, z: it.z, v: closing, broke: true, dv: closing * spec.absorb, nx: wx, nz: wz });
      } else if (it.cd <= 0 && gap < 0.25) {
        // Took the hit: the collider stops the car; the post leans away and weakens.
        it.cd = 0.6;
        it.health -= closing * 0.9;
        const add = Math.min(0.22 - it.lean, closing * (it.kind === 'tree' ? 0.03 : it.kind === 'lamp' ? 0.025 : 0.012));
        if (add > 0.002) {
          // Lean axis: horizontal, perpendicular to the push (rotating +y toward the push).
          const lean = it.lean + add;
          const ax0 = it.lean > 0 ? it.ax * it.lean : 0, az0 = it.lean > 0 ? it.az * it.lean : 0;
          const ax1 = ax0 + wz * add, az1 = az0 - wx * add;
          const m = Math.hypot(ax1, az1) || 1;
          it.ax = ax1 / m;
          it.az = az1 / m;
          it.lean = Math.min(0.22, lean);
          this.pose(it);
        }
        this.burst(it, closing * 0.4, wx, wz);
        this.onEvent?.({ kind: it.kind, x: it.x, z: it.z, v: closing, broke: false, dv: 0, nx: wx, nz: wz });
      }
    }
    this.animate(dt);
  }

  private snap(it: Item, v: number, nx: number, nz: number, car: CarBody) {
    const spec = SPECS[it.kind];
    it.broken = true;
    this.setCollider(it, false);
    this.active.delete(it);
    this.pose(it);

    // The falling piece: a one-instance copy of each part (keeps the per-instance tint).
    const group = new THREE.Group();
    group.position.set(it.x, it.y + spec.stump, it.z);
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(0, -spec.stump, 0),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), it.yaw),
      new THREE.Vector3(it.sx, it.sy, it.sz),
    );
    it.props.parts.forEach((part, i) => {
      // Lamp: leave the light pool behind (it is a ground decal), and the head goes dark.
      if (it.kind === 'lamp' && i === 2) return;
      const mat = it.kind === 'lamp' && i === 1 ? this.deadHead : part.mat;
      const one = new THREE.InstancedMesh(part.geo, mat, 1);
      one.setMatrixAt(0, local);
      if (part.tinted) one.setColorAt(0, it.props.tint(it.index, this.col));
      one.castShadow = part.shadow;
      one.receiveShadow = true;
      one.frustumCulled = false;
      group.add(one);
    });
    this.root.add(group);

    // Stump (concrete pole and tree; the lamp post shears off at its base plate).
    if (spec.stump > 0) {
      const mat = it.props.parts[0].mat;
      const stump = new THREE.Mesh(this.stumpGeo, mat);
      const rr = it.kind === 'tree' ? 0.3 * it.sx : 0.15;
      stump.position.set(it.x, it.y, it.z);
      stump.scale.set(rr, spec.stump + 0.04, rr);
      stump.castShadow = true;
      stump.receiveShadow = true;
      this.root.add(stump);
      this.stumps.push(stump);
    }

    // Falls away from the car, a little off the hit normal toward the car's travel.
    const sp = Math.hypot(car.vx, car.vz) || 1;
    let dx = nx * 0.6 + (car.vx / sp) * 0.4, dz = nz * 0.6 + (car.vz / sp) * 0.4;
    const m = Math.hypot(dx, dz) || 1;
    dx /= m;
    dz /= m;
    // Impulse near the bumper height (~0.5 m) on a rod pivoting at its base: ω₀ ≈ 1.5·v·0.5/h.
    const h = this.height(it);
    const omega = Math.min(3.5, (0.75 * v) / Math.max(1.5, h - spec.stump) + 0.25);
    // Highest surface along the fall line (footpaths stand ~0.3 m above the road).
    let top = it.y;
    if (this.ground) {
      for (const f of [0.2, 0.45, 0.7, 0.95]) {
        const gy = this.ground(it.x + dx * (h - spec.stump) * f, it.z + dz * (h - spec.stump) * f, it.y + 1.2);
        if (Number.isFinite(gy)) top = Math.max(top, gy);
      }
    }
    const radius = it.kind === 'tree' ? 0.25 : 0.16;
    const lift = Math.max(0, top + radius - (it.y + spec.stump));
    this.fallers.push({
      item: it, group, ax: dz, az: -dx, theta: it.lean, omega, len: h - spec.stump, lift,
      vx: car.vx * (1 - spec.absorb) * 0.35, vz: car.vz * (1 - spec.absorb) * 0.35, px: it.x, pz: it.z, settled: false, collider: 0,
    });
    this.burst(it, v, nx, nz);
  }

  /** Tip height of an item (m), from its geometry. */
  private height(it: Item) {
    let top = 0;
    for (const part of it.props.parts) {
      if (!part.geo.boundingBox) part.geo.computeBoundingBox();
      top = Math.max(top, part.geo.boundingBox!.max.y);
    }
    return top * it.sy;
  }

  /** Debris for a hit of closing speed v. */
  private burst(it: Item, v: number, nx: number, nz: number) {
    const n = Math.min(40, Math.round(v * 2.2));
    const base = it.y + 0.4 + Math.random() * 0.3;
    const spawn = (list: Bit[], count: number, cap: number, speed: number, up: number, life: number, size: number, y = base) => {
      for (let i = 0; i < count; i++) {
        if (list.length >= cap) list.shift();
        const a = Math.atan2(nx, nz) + (Math.random() - 0.5) * 2.2;
        const s = speed * (0.4 + Math.random() * 0.8);
        const l = life * (0.6 + Math.random() * 0.6);
        list.push({
          x: it.x - nx * it.r, y, z: it.z - nz * it.r,
          vx: Math.sin(a) * s * 0.6 - nx * s * 0.25, vy: up * (0.4 + Math.random()), vz: Math.cos(a) * s * 0.6 - nz * s * 0.25,
          rx: Math.random() * 6, ry: Math.random() * 6, spin: (Math.random() - 0.5) * 20, life: l, max: l, size: size * (0.5 + Math.random()),
        });
      }
    };
    if (it.kind === 'tree') {
      // Bark splinters at the trunk, and a shower of leaves out of the crown.
      spawn(this.chipBits, Math.round(n * 0.4), 160, v * 0.35, 2.5, 3, 0.05);
      const crown = it.y + 3.5 * it.sy;
      spawn(this.leafBits, n * 2, 220, 2.5, 1.2, 5, 0.09, crown);
    } else {
      // Metal on metal or bare conductors: sparks; concrete spalls off a pole.
      spawn(this.sparkBits, n * 2, 140, v * 0.45 + 3, 3, 0.5, 1);
      if (it.kind === 'pole') {
        spawn(this.chipBits, n, 160, v * 0.3, 2.5, 3, 0.07);
        // The crossbar's insulators arc when the pole goes over.
        spawn(this.sparkBits, Math.round(n * 0.8), 140, 3, 1, 0.7, 1, it.y + 7);
      }
    }
  }

  private animate(dt: number) {
    for (const f of this.fallers) {
      if (f.settled) continue;
      const spec = SPECS[f.item.kind];
      // Rigid rod about its base: θ'' = (3g / 2L) sin θ, with a bit of air drag on a crown.
      const acc = ((3 * G) / (2 * Math.max(1, f.len))) * Math.sin(Math.max(0.02, f.theta)) - (f.item.kind === 'tree' ? f.omega * 0.35 : 0);
      f.omega += acc * dt;
      f.theta += f.omega * dt;
      // The base skids along with the shove, scraping to a stop.
      const v = Math.hypot(f.vx, f.vz);
      if (v > 0) {
        const nv = Math.max(0, v - 5 * dt);
        f.vx *= nv / v;
        f.vz *= nv / v;
      }
      f.px += f.vx * dt;
      f.pz += f.vz * dt;
      if (f.theta >= spec.rest) {
        f.theta = spec.rest;
        const hitV = f.omega * f.len;
        if (f.omega > 0.6) {
          this.onLand?.(f.item.kind, f.px, f.pz, hitV);
          f.omega = -f.omega * (f.item.kind === 'tree' ? 0.12 : 0.22);
          if (f.item.kind === 'tree') this.burst({ ...f.item, x: f.px + f.az * -f.len * 0.7, z: f.pz + f.ax * f.len * 0.7 }, 4, 0, 0);
        } else {
          f.omega = 0;
          if (v < 0.05) {
            f.settled = true;
            // Lying across the road: a low log the car bumps over.
            const yaw = Math.atan2(-f.az, f.ax);
            const L = f.len * (f.item.kind === 'tree' ? 0.45 : 0.9);
            const dirx = -f.az, dirz = f.ax;
            const b = boxTrimesh(f.px + dirx * L * 0.55, f.item.y + spec.stump + f.lift, f.pz + dirz * L * 0.55, 0.14, 0.12, L / 2, yaw);
            f.collider = this.sim.addTrimesh(b.pos, b.idx, 4);
          }
        }
      }
      const k = Math.min(1, f.theta / spec.rest);
      f.group.position.set(f.px, f.item.y + spec.stump + f.lift * k * k, f.pz);
      f.group.quaternion.setFromAxisAngle(this.axis.set(f.ax, 0, f.az), f.theta);
      f.group.updateMatrixWorld(true);
    }
    this.stepBits(this.chipBits, this.chips, dt, 0.35, false);
    this.stepBits(this.leafBits, this.leaves, dt, 4.5, false);
    this.stepBits(this.sparkBits, this.sparks, dt, 0.05, true);
  }

  private stepBits(list: Bit[], im: THREE.InstancedMesh, dt: number, drag: number, spark: boolean) {
    let n = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i];
      b.life -= dt;
      if (b.life <= 0) {
        list.splice(i, 1);
        continue;
      }
      const k = Math.exp(-drag * dt);
      b.vx *= k;
      b.vz *= k;
      b.vy = b.vy * (drag > 1 ? k : 1) - G * dt * (drag > 1 ? 0.25 : 1);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      if (b.y < 0.05 && b.vy < 0) {
        b.y = 0.05;
        b.vy *= -0.25;
        b.vx *= 0.5;
        b.vz *= 0.5;
        b.spin *= 0.5;
      }
      b.rx += b.spin * dt;
      this.p.set(b.x, b.y, b.z);
      if (spark) {
        // Streaks along the velocity, shrinking as they cool.
        const v = Math.hypot(b.vx, b.vy, b.vz) || 1;
        this.q.setFromUnitVectors(this.axis.set(0, 0, 1), this.s.set(b.vx / v, b.vy / v, b.vz / v));
        const heat = b.life / b.max;
        this.s.set(heat * 1.4, heat * 1.4, Math.min(0.5, v * 0.025) * heat + 0.02);
      } else {
        this.q.setFromEuler(this.eul.set(b.rx, b.ry + b.rx * 0.5, 0));
        // Settled debris shrinks away over its last half second.
        this.s.setScalar(b.size * Math.min(1, b.life * 2));
      }
      im.setMatrixAt(n++, this.mtx.compose(this.p, this.q, this.s));
    }
    im.count = n;
    im.instanceMatrix.needsUpdate = true;
  }
}
