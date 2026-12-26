import type { SimBridge } from '../sim/SimBridge';

/**
 * Car-to-car contact shared by the traffic and the race rivals. The player's car is a real rigid body
 * in the sim; everybody else is a kinematic box there (it stops the car like a wall would) whose own
 * motion is worked out here in the ground plane.
 */

/** A car's box in the ground plane and how it moves (m, m/s, kg). */
export interface Body2 {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  hw: number;
  hl: number;
  mass: number;
}

/** What a kinematic box owes the player's car after a hit (see shareHit). */
export interface Share {
  /** Share of the car's velocity change to give back. */
  k: number;
  /** Where they touched. */
  cx: number;
  cz: number;
}

/** Owns cars the player can run into. `game.hitTakers` asks each in turn who was hit. */
export interface HitTaker {
  /** Before every physics step: moves its boxes in the sim. */
  stepBoxes(): void;
  /** The player's car `p` was just pushed by (dvx, dvz) m/s: the car it hit takes its part of the momentum. Null: not one of these. */
  hitBy(p: Body2, dvx: number, dvz: number): Share | null;
}

const axes = new Float32Array(8);
const hit = { depth: 0, nx: 0, nz: 0 };

/** Separating-axis test of two boxes in the ground plane; the normal points from A to B. The result is reused by the next call. */
export function satBoxes(ax: number, az: number, ayaw: number, aw: number, al: number, bx: number, bz: number, byaw: number, bw: number, bl: number) {
  const afx = Math.sin(ayaw), afz = Math.cos(ayaw), bfx = Math.sin(byaw), bfz = Math.cos(byaw);
  axes[0] = afx; axes[1] = afz; axes[2] = afz; axes[3] = -afx; axes[4] = bfx; axes[5] = bfz; axes[6] = bfz; axes[7] = -bfx;
  const dx = bx - ax, dz = bz - az;
  let depth = Infinity, nx = 0, nz = 0;
  for (let i = 0; i < 8; i += 2) {
    const ux = axes[i], uz = axes[i + 1];
    const ra = al * Math.abs(afx * ux + afz * uz) + aw * Math.abs(afz * ux - afx * uz);
    const rb = bl * Math.abs(bfx * ux + bfz * uz) + bw * Math.abs(bfz * ux - bfx * uz);
    const d = dx * ux + dz * uz;
    const o = ra + rb - Math.abs(d);
    if (o <= 0) return null;
    if (o < depth) {
      depth = o;
      const sg = d < 0 ? -1 : 1;
      nx = ux * sg;
      nz = uz * sg;
    }
  }
  hit.depth = depth;
  hit.nx = nx;
  hit.nz = nz;
  return hit;
}

const point = { x: 0, z: 0 };

/**
 * Where two touching boxes meet: halfway between the point of each nearest the other's centre (the
 * middle of the shared face for an offset nose-to-tail hit). Reused by the next call.
 */
export function contactPoint(ax: number, az: number, ayaw: number, aw: number, al: number, bx: number, bz: number, byaw: number, bw: number, bl: number) {
  const c = Math.max, m = Math.min;
  let fx = Math.sin(byaw), fz = Math.cos(byaw), lx = ax - bx, lz = az - bz;
  let u = c(-bl, m(bl, lx * fx + lz * fz)), v = c(-bw, m(bw, lx * fz - lz * fx));
  point.x = bx + fx * u + fz * v;
  point.z = bz + fz * u - fx * v;
  fx = Math.sin(ayaw);
  fz = Math.cos(ayaw);
  lx = bx - ax;
  lz = bz - az;
  u = c(-al, m(al, lx * fx + lz * fz));
  v = c(-aw, m(aw, lx * fz - lz * fx));
  point.x = (point.x + ax + fx * u + fz * v) / 2;
  point.z = (point.z + az + fz * u - fx * v) / 2;
  return point;
}

/** Moment of inertia of a car's box about its upright axis. */
export const inertiaOf = (mass: number, hw: number, hl: number) => (mass * (hw * hw + hl * hl)) / 3;

/** How easily a box gives way at (cx, cz) along (nx, nz): 1/m, plus the part that goes into turning it. */
export function give(mass: number, hw: number, hl: number, x: number, z: number, cx: number, cz: number, nx: number, nz: number) {
  const t = (cz - z) * nx - (cx - x) * nz;
  return 1 / mass + (t * t) / inertiaOf(mass, hw, hl);
}

/**
 * The player's car bounced off a kinematic box as if it were a wall. With the masses (and where they
 * met) taken into account the blow was softer: `k` is the part of its velocity change to undo, and
 * what's left of it, times mass, is the impulse the other car takes.
 */
export function shareHit(p: Body2, x: number, z: number, yaw: number, hw: number, hl: number, mass: number, dvx: number, dvz: number): Share {
  const c = contactPoint(p.x, p.z, p.yaw, p.hw, p.hl, x, z, yaw, hw, hl);
  const l = Math.hypot(dvx, dvz) || 1, nx = dvx / l, nz = dvz / l;
  const a = give(p.mass, p.hw, p.hl, p.x, p.z, c.x, c.z, nx, nz), b = give(mass, hw, hl, x, z, c.x, c.z, nx, nz);
  return { k: b / (a + b), cx: c.x, cz: c.z };
}

/** Whether `p` (a tank, a nine-tonne limousine) sweeps a car of `mass` aside instead of meeting it as a wall. */
export const sweeps = (p: { mass: number }, mass: number) => p.mass > 5000 && p.mass > mass * 4;

/**
 * A heavy player's car running into `q`, which has no box in the sim meanwhile: where they touch and
 * close in, the blow a wall would have given is handed to `takes`, which shares it out by weight.
 * Returns the impulse left for the player's car (kg·m/s with its real weight), or null: no blow.
 */
export function plough(p: Body2, q: Body2, takes: HitTaker) {
  if (Math.abs(p.x - q.x) > 9 || Math.abs(p.z - q.z) > 9) return null;
  const h = satBoxes(p.x, p.z, p.yaw, p.hw, p.hl, q.x, q.z, q.yaw, q.hw, q.hl);
  if (!h) return null;
  const { nx, nz } = h, closing = (p.vx - q.vx) * nx + (p.vz - q.vz) * nz;
  if (closing < 0.1) return null;
  const dv = closing * 1.15, s = takes.hitBy(p, -nx * dv, -nz * dv);
  if (!s) return null;
  const m = p.mass * (1 - s.k) * dv;
  return { ix: -nx * m, iz: -nz * m, x: s.cx, z: s.cz, dv: (1 - s.k) * dv };
}

/** The velocity change the player's car took from collisions over a frame's physics steps. */
export class HitMeter {
  /** m/s, world. */
  dvx = 0;
  dvz = 0;
  private v = { x: 0, y: 0, z: 0 };
  private x0 = 0;
  private z0 = 0;

  before(sim: SimBridge) {
    const v = sim.carVelocity(this.v);
    this.x0 = v.x;
    this.z0 = v.z;
  }

  /** `impact`: the sim's collision Δv for the step (0: nothing hit, only the tyres pushed). */
  after(sim: SimBridge, impact: number) {
    if (impact <= 0) return;
    const v = sim.carVelocity(this.v);
    this.dvx += v.x - this.x0;
    this.dvz += v.z - this.z0;
  }

  /**
   * Finds which car was hit and settles up with it. Returns the share of the blow the player's car
   * really takes (1 minus what was handed back), or null when it was a wall or a post.
   */
  settle(sim: SimBridge, takers: readonly HitTaker[], p: Body2, y: number, simMass: number): number | null {
    for (const t of takers) {
      const s = t.hitBy(p, this.dvx, this.dvz);
      if (!s) continue;
      const m = s.k * simMass;
      sim.applyCarImpulse(-this.dvx * m, 0, -this.dvz * m, s.cx, y, s.cz);
      return 1 - s.k;
    }
    return null;
  }

  clear() {
    this.dvx = this.dvz = 0;
  }
}

interface NpcBox {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Per physics step. */
  dx: number;
  dy: number;
  dz: number;
  dyaw: number;
  seen: number;
}

/**
 * Kinematic boxes in the sim, moved a little on every physics step. The sim takes a box's velocity
 * from how far it moves in a step: placing it once per picture (two steps at 60 fps) made a car
 * doing 40 km/h hit like one standing still or doing 80, depending on the step.
 */
export class NpcBoxes {
  private boxes = new Map<number, NpcBox>();
  private buf = new Float32Array(32 * 5);
  private stamp = 0;
  private left = 0;
  private dt = 1 / 60;
  /** How far picture time is ahead of physics time (s), and the same smoothed. */
  private ahead = 0;
  private usual = 0;

  constructor(private sim: SimBridge) {}

  /** A new picture: call before `put`. */
  begin(dt: number) {
    this.stamp++;
    this.dt = Math.max(1 / 240, Math.min(0.1, dt));
    this.ahead += dt;
    const off = this.ahead - this.usual;
    if (Math.abs(off) > 0.03) this.usual = this.ahead;
    else this.usual += off * Math.min(1, dt * 2);
  }

  /** Where the box is now and how fast it's going: it gets there and on over the next frame's steps. */
  put(id: number, x: number, y: number, z: number, yaw: number, vx: number, vz: number, spin = 0) {
    const n = this.dt / this.sim.dt;
    let b = this.boxes.get(id);
    if (!b || Math.abs(b.x - x) > 3 || Math.abs(b.z - z) > 3 || Math.abs(b.y - y) > 2) {
      b = { x, y, z, yaw, dx: 0, dy: 0, dz: 0, dyaw: 0, seen: 0 };
      this.boxes.set(id, b);
    }
    // Pictures and physics steps don't line up (at 144 fps some pictures have no step): compare
    // with where it was at the physics' own time. What it's off by is made up over a tenth of a second
    // and at up to 3 m/s: a push out of an overlap must not hit like a truck.
    const lag = this.ahead - this.usual;
    const lim = 3 * this.dt, rate = Math.min(1, 10 * this.dt);
    const c = (v: number) => Math.max(-lim, Math.min(lim, v * rate));
    let e = (yaw - b.yaw) % (2 * Math.PI);
    if (e > Math.PI) e -= 2 * Math.PI;
    else if (e < -Math.PI) e += 2 * Math.PI;
    b.dx = (vx * this.dt + c(x - vx * lag - b.x)) / n;
    b.dz = (vz * this.dt + c(z - vz * lag - b.z)) / n;
    b.dy = c(y - b.y) / n;
    b.dyaw = (spin * this.dt + c(e)) / n;
    b.seen = this.stamp;
  }

  /** All put: forgets boxes that weren't. (Held still if no new picture comes, e.g. on pause.) */
  end() {
    for (const [id, b] of this.boxes) if (b.seen !== this.stamp) this.boxes.delete(id);
    this.left = Math.ceil(this.dt / this.sim.dt) + 1;
  }

  /** Before each physics step. */
  step() {
    this.ahead -= this.sim.dt;
    const n = this.boxes.size;
    if (!n) return;
    const go = this.left-- > 0;
    if (this.buf.length < n * 5) this.buf = new Float32Array(n * 10);
    let o = 0;
    for (const [id, b] of this.boxes) {
      if (go) {
        b.x += b.dx;
        b.y += b.dy;
        b.z += b.dz;
        b.yaw += b.dyaw;
      }
      this.buf[o] = id;
      this.buf[o + 1] = b.x;
      this.buf[o + 2] = b.y;
      this.buf[o + 3] = b.z;
      this.buf[o + 4] = b.yaw;
      o += 5;
    }
    this.sim.setNpcPoses(this.buf, n);
  }

  /** The world's origin moved. */
  shift(dx: number, dz: number) {
    for (const b of this.boxes.values()) {
      b.x += dx;
      b.z += dz;
    }
  }
}
