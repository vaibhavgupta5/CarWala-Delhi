import * as THREE from 'three/webgpu';
import { attribute, float, mix, smoothstep, uniform, vec3, sin } from 'three/tsl';
import type { Blast } from '../game/Blast';
import { wetU } from '../env/Wet';
import { S, W, Surface, type CarInfo } from '../sim/SimBridge';

/** Quads in the skid-mark ring buffer (one draw call for all of them). */
const SEGS = 3000;
/** Seconds a mark stays fully dark, then it fades out over the same again. */
const LIFE = 45;
/** Metres between strip points: short enough to follow a drift's arc. */
const STEP = 0.32;
/** The same for tyres just rolling over earth, whose tracks run straighter. */
const ROLL_STEP = 0.9;
/** Metres of road over which tyres shed the earth they picked up. */
const SHED = 22;
const FLOATS = 7; // per vertex: x y z | across, intensity, birth, dirt
/** Traffic vehicles that can lay marks at once (two strips each, after the player's four). */
const TRAFFIC_SLOTS = 8;
const STRIPS = 4 + TRAFFIC_SLOTS * 2;
const WHEELED = new Set(['car', 'hatch', 'suv', 'mpv', 'van', 'taxi', 'tempo', 'bus', 'auto', 'erick', 'truck']);

/** What SkidMarks reads from a traffic agent (src/city/Traffic.ts Agent). */
export interface SkidAgent {
  id: number;
  kind: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  half: [number, number, number];
  knock: number;
  kvx: number;
  kvz: number;
  kspin: number;
  tipTo: number;
}

/**
 * Tyre marks and tyre smoke.
 *
 * Marks: each wheel that slides (drift, handbrake, locked brakes, burnout) lays a dark strip on
 * the road at its contact patch, as wide as the tyre's footprint across the way it is sliding and
 * as dark as the slip is hard. Strips are quads in one pre-allocated ring buffer; only the quads
 * written this frame are uploaded, and the shader fades them out by age. On dirt the marks are
 * dark, turned earth, and rolling tyres leave tracks too, which they carry a few metres back onto
 * the road. In the air nothing is laid.
 *
 * Off the tyres: grey smoke from a slide on tarmac, with some of the road's dust in it; on loose
 * ground a trail of dust that grows with speed, and clods thrown out by a spinning or sliding
 * wheel (mud and no dust when it is wet). They share the pool of soft sprites with the guns and
 * blasts (`fx`), so they add no draw calls of their own.
 */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  /** Where smoke, dust and clods go (set by Weapons; none on the test track). */
  fx: Blast | null = null;
  /** Depth of water at (x, z): a wheel in it leaves no mark and no dust, and comes out clean (set by Wading). */
  water: ((x: number, z: number) => number) | null = null;
  private geo = new THREE.BufferGeometry();
  private data = new Float32Array(SEGS * 4 * FLOATS);
  private buf: THREE.InterleavedBuffer;
  private head = 0;
  private used = 0;
  /** Slots written this frame: [first, count] runs (two when the ring wraps). */
  private dirtyFrom = -1;
  private dirtyTo = -1;
  private full = false;
  private clock = 0;
  private time = uniform(0);

  // Per strip (4 player wheels, then two per traffic slot): last point and its two edges.
  private live: boolean[] = new Array(STRIPS).fill(false);
  private last = new Float32Array(STRIPS * 3);
  private edgeL = new Float32Array(STRIPS * 3);
  private edgeR = new Float32Array(STRIPS * 3);
  private lastI = new Float32Array(STRIPS);
  private slotId: number[] = new Array(TRAFFIC_SLOTS).fill(-1);
  private slotSeen = new Uint8Array(TRAFFIC_SLOTS);

  private tyreW = 0.22;
  private bike = false;
  private info: CarInfo | null = null;

  /** Per wheel: how hard it slides (0..1), on loose ground or not, how fast its tread runs over the ground (m/s, + = spinning up), and earth stuck to it. */
  private slip = new Float32Array(4);
  private loose = new Uint8Array(4);
  private spin = new Float32Array(4);
  private mud = new Float32Array(4);
  /** Puffs and clods owed, per wheel (whole ones are let go). */
  private owed = new Float32Array(4);
  private owedClods = new Float32Array(4);

  private q = new THREE.Quaternion();
  private up = new THREE.Vector3();
  private v = new THREE.Vector3();

  constructor() {
    this.buf = new THREE.InterleavedBuffer(this.data, FLOATS).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', new THREE.InterleavedBufferAttribute(this.buf, 3, 0));
    this.geo.setAttribute('skid', new THREE.InterleavedBufferAttribute(this.buf, 4, 3));
    const idx = new Uint16Array(SEGS * 6);
    for (let i = 0; i < SEGS; i++) {
      const a = i * 4;
      idx.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], i * 6);
    }
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.setDrawRange(0, 0);
    // Old slots are born "long ago", so an unwritten quad is fully faded.
    for (let i = 0; i < SEGS * 4; i++) this.data[i * FLOATS + 5] = -1e6;

    // Darkens what it lies on by a share, so that a track is as dark at noon as under a street lamp at night.
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.MultiplyBlending, premultipliedAlpha: true, fog: false });
    // Lies on the road: pulled towards the camera so it never fights the asphalt (or the road
    // markings, which sit a step lower in the offset order).
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -3;
    mat.polygonOffsetUnits = -3;
    const sk = attribute('skid', 'vec4') as unknown as THREE.Node<'vec4'> & { x: THREE.Node<'float'>; y: THREE.Node<'float'>; z: THREE.Node<'float'>; w: THREE.Node<'float'> };
    const across = sk.x, intensity = sk.y, birth = sk.z, dirt = sk.w;
    const age = this.time.sub(birth);
    const fade = float(1).sub(smoothstep(LIFE, LIFE * 2, age));
    // Soft edges, darker shoulders and faint tread grooves along the strip.
    const edge = smoothstep(0, 0.22, across).mul(smoothstep(1, 0.78, across));
    const tread = float(0.82).add(sin(across.mul(34)).mul(0.18));
    const rubber = vec3(0.2, 0.2, 0.21);
    const earth = vec3(0.4, 0.34, 0.27);
    mat.colorNode = mix(rubber, earth, dirt);
    mat.opacityNode = intensity.mul(fade).mul(edge).mul(tread).mul(mix(float(0.7), float(0.62), dirt)).clamp(0, 0.85);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.castShadow = this.mesh.receiveShadow = false;
    this.mesh.name = 'skidmarks';
  }

  /** The player's car changed: tyre width (as CarModel builds it: 12.5% of the width) and layout. */
  setCar(width: number, info: CarInfo, bike = false) {
    this.tyreW = Math.max(0.19, Math.min(0.3, width * 0.125));
    this.bike = bike;
    this.info = info;
    this.breakStrips();
  }

  /** Teleport or reset: don't join the next mark to the last one. */
  breakStrips() {
    this.live.fill(false);
    this.mud.fill(0);
  }

  /** The world's origin moved by (dx, dz): every mark and puff moves with it. */
  shift(dx: number, dz: number) {
    const d = this.data;
    for (let i = 0; i < SEGS * 4; i++) {
      d[i * FLOATS] += dx;
      d[i * FLOATS + 2] += dz;
    }
    for (let w = 0; w < STRIPS; w++) {
      this.last[w * 3] += dx;
      this.last[w * 3 + 2] += dz;
      this.edgeL[w * 3] += dx;
      this.edgeL[w * 3 + 2] += dz;
      this.edgeR[w * 3] += dx;
      this.edgeR[w * 3 + 2] += dz;
    }
    this.full = true;
  }

  /** Removes every mark (new session, map reload). */
  clear() {
    for (let i = 0; i < SEGS * 4; i++) this.data[i * FLOATS + 5] = -1e6;
    this.full = true;
    this.breakStrips();
  }

  /**
   * Per frame, from the sim's current state (the car's pose comes from the state too, so a
   * mark sits exactly under the tyre that laid it).
   */
  update(dt: number, s: Float32Array) {
    this.clock += dt;
    this.time.value = this.clock;
    const info = this.info;
    if (info && dt > 0) {
      this.lay(dt, s, info);
      if (this.fx) this.throwUp(dt, s, info, this.fx);
    }
    this.flush();
  }

  private lay(dt: number, s: Float32Array, info: CarInfo) {
    const q = this.q.set(s[S.quat], s[S.quat + 1], s[S.quat + 2], s[S.quat + 3]);
    const up = this.up.set(0, 1, 0).applyQuaternion(q);
    const speed = Math.abs(s[S.speed]);
    const r = info.wheelRadius;
    for (let w = 0; w < 4; w++) {
      this.slip[w] = this.loose[w] = this.spin[w] = 0;
      // Paired wheels (a bike's, an auto's front) share the centre line: one mark per pair.
      if ((w & 1) && info.wheelMounts[w][0] === info.wheelMounts[w - 1][0]) continue;
      const b = S.wheels + w * S.wheelStride;
      const contact = s[b + W.contact] > 0.5;
      const surf = s[b + W.surface];
      if (this.water && this.water(s[S.pos] + this.v.set(info.wheelMounts[w][0], 0, info.wheelMounts[w][2]).applyQuaternion(q).x, s[S.pos + 2] + this.v.z) > 0.02) {
        this.live[w] = false;
        this.mud[w] = 0;
        continue;
      }
      const sn = s[b + W.slipNorm], kappa = s[b + W.slipRatio], alpha = s[b + W.slipAngle];
      // How fast the patch slides over the ground: sideways, and wheel against road.
      const lat = speed * Math.min(2, Math.abs(Math.tan(alpha)));
      const lon = Math.abs(kappa) * Math.max(speed, Math.abs(s[b + W.omega] * r));
      const slide = Math.hypot(lat, lon);
      let k = Math.min(1, Math.max(0, (sn - 1.25) / 1.6)) * Math.min(1, Math.max(0, (slide - 1.2) / 3));
      k *= Math.min(1, s[b + W.load] / 900);
      if (surf === Surface.WetAsphalt) k *= 0.45;
      // Off the road is earth (parks and tracks) or the broken ground between streets.
      const loose = surf === Surface.Dirt || surf === Surface.BrokenRoad;
      let dirt = loose ? 1 : 0, step = STEP;
      if (contact) {
        this.slip[w] = k;
        this.loose[w] = dirt;
        this.spin[w] = s[b + W.omega] * r - s[S.speed];
        const gone = speed * dt;
        this.mud[w] = loose ? Math.min(1, this.mud[w] + gone / 4) : Math.max(0, this.mud[w] - gone / SHED);
        // Tracks of tyres that only roll: pressed into the earth, printed on the road after it.
        const track = speed < 0.6 ? 0 : loose ? 0.42 : this.mud[w] * 0.5;
        if (track > k) {
          k = track;
          dirt = 1;
          step = ROLL_STEP;
        }
      }
      if (!contact || k < 0.04) {
        this.live[w] = false;
        continue;
      }
      // Contact patch: the hub, down the strut by the spring and the wheel radius.
      const m = info.wheelMounts[w];
      const susp = s[b + W.susp];
      const p = this.v.set(this.bike ? 0 : m[0], m[1] - susp - r, m[2]).applyQuaternion(q);
      const px = s[S.pos] + p.x + up.x * 0.02, py = s[S.pos + 1] + p.y + up.y * 0.02, pz = s[S.pos + 2] + p.z + up.z * 0.02;
      this.strip(w, px, py, pz, up.x, up.y, up.z, k, dirt, Math.min(1, Math.abs(Math.sin(alpha))), this.tyreW, step);
    }
  }

  /**
   * Extends strip `w` to the contact point (x, y, z) on ground with normal ~(ux, uy, uz):
   * a new quad every `step` metres. `sa`: sine of the slip angle (footprint width).
   */
  private strip(w: number, px: number, py: number, pz: number, ux: number, uy: number, uz: number, k: number, dirt: number, sa: number, tyreW: number, step = STEP) {
    const o = w * 3, L = this.last;
    if (!this.live[w]) {
      this.start(w, px, py, pz, k);
      return;
    }
    const dx = px - L[o], dy = py - L[o + 1], dz = pz - L[o + 2];
    const d = Math.hypot(dx, dy, dz);
    if (d > 4) {
      // Teleported, or reset: a new strip.
      this.start(w, px, py, pz, k);
      return;
    }
    if (d < step) return;
    // Across the way the patch moved, in the road's plane; as wide as the tyre's footprint
    // seen from that direction (wider when it slides sideways).
    let ax = uy * dz - uz * dy, ay = uz * dx - ux * dz, az = ux * dy - uy * dx;
    const al = Math.hypot(ax, ay, az) || 1;
    const half = (tyreW * Math.sqrt(1 - sa * sa) + 0.22 * sa) * 0.5 + 0.01;
    ax = (ax / al) * half;
    ay = (ay / al) * half;
    az = (az / al) * half;
    this.quad(w, px - ax, py - ay, pz - az, px + ax, py + ay, pz + az, k, dirt);
    L[o] = px;
    L[o + 1] = py;
    L[o + 2] = pz;
  }

  /**
   * Traffic knocked into a slide (a crash, a shove from the player) skids too: two marks from its
   * rear corners while it slides sideways. A few slots, claimed by agent id.
   */
  traffic(agents: readonly SkidAgent[]) {
    const ids = this.slotId;
    for (let i = 0; i < TRAFFIC_SLOTS; i++) this.slotSeen[i] = 0;
    for (const a of agents) {
      if (a.knock <= 0 || a.tipTo !== 0 || !WHEELED.has(a.kind)) continue;
      const v = Math.hypot(a.kvx, a.kvz);
      if (v < 2) continue;
      const sy = Math.sin(a.yaw), cy = Math.cos(a.yaw);
      // Sideways share of the slide (heading +z rotated by yaw), plus a spin's sweep.
      const lat = Math.abs(a.kvx * cy - a.kvz * sy) + Math.abs(a.kspin) * a.half[2];
      const k = Math.min(1, Math.max(0, (lat - 1.5) / 3)) * Math.min(1, v / 4);
      let slot = ids.indexOf(a.id);
      if (k < 0.05) {
        if (slot >= 0) this.slotSeen[slot] = 0;
        continue;
      }
      if (slot < 0) {
        slot = ids.indexOf(-1);
        if (slot < 0) continue;
        ids[slot] = a.id;
        this.live[4 + slot * 2] = this.live[5 + slot * 2] = false;
      }
      this.slotSeen[slot] = 1;
      const sa = Math.min(1, lat / Math.max(v, 0.1));
      const hw = a.half[0] * 0.8, hl = a.half[2] * 0.62, tw = Math.max(0.17, a.half[0] * 0.22);
      for (let side = 0; side < 2; side++) {
        const lx = side ? hw : -hw;
        // Rear axle corner: local (lx, −hl) rotated by yaw.
        const x = a.x + lx * cy - hl * sy, z = a.z - lx * sy - hl * cy;
        this.strip(4 + slot * 2 + side, x, a.y + 0.03, z, 0, 1, 0, k * 0.85, 0, sa, tw);
      }
    }
    for (let i = 0; i < TRAFFIC_SLOTS; i++) {
      if (this.slotSeen[i] || ids[i] < 0) continue;
      ids[i] = -1;
      this.live[4 + i * 2] = this.live[5 + i * 2] = false;
    }
  }

  private start(w: number, x: number, y: number, z: number, k: number) {
    const o = w * 3;
    this.last[o] = x;
    this.last[o + 1] = y;
    this.last[o + 2] = z;
    // Zero-width start: the first quad tapers in from it.
    const E = this.edgeL, R = this.edgeR;
    E[o] = R[o] = x;
    E[o + 1] = R[o + 1] = y;
    E[o + 2] = R[o + 2] = z;
    this.lastI[w] = k * 0.3;
    this.live[w] = true;
  }

  /** One quad from the strip's last edge to (l, r). */
  private quad(w: number, lx: number, ly: number, lz: number, rx: number, ry: number, rz: number, k: number, dirt: number) {
    const slot = this.head;
    this.head = (this.head + 1) % SEGS;
    this.used = Math.min(SEGS, this.used + 1);
    const o = w * 3, E = this.edgeL, R = this.edgeR, k0 = this.lastI[w];
    const i = slot * 4 * FLOATS;
    this.vert(i, E[o], E[o + 1], E[o + 2], 0, k0, dirt);
    this.vert(i + FLOATS, R[o], R[o + 1], R[o + 2], 1, k0, dirt);
    this.vert(i + FLOATS * 2, lx, ly, lz, 0, k, dirt);
    this.vert(i + FLOATS * 3, rx, ry, rz, 1, k, dirt);
    E[o] = lx;
    E[o + 1] = ly;
    E[o + 2] = lz;
    R[o] = rx;
    R[o + 1] = ry;
    R[o + 2] = rz;
    this.lastI[w] = k;
    if (this.dirtyFrom < 0) this.dirtyFrom = slot;
    this.dirtyTo = slot;
  }

  private vert(i: number, x: number, y: number, z: number, u: number, k: number, dirt: number) {
    const d = this.data;
    d[i] = x;
    d[i + 1] = y;
    d[i + 2] = z;
    d[i + 3] = u;
    d[i + 4] = k;
    d[i + 5] = this.clock;
    d[i + 6] = dirt;
  }

  /** Uploads only the quads written this frame (everything after a shift or clear). */
  private flush() {
    this.geo.setDrawRange(0, this.used * 6);
    if (this.full) {
      this.full = false;
      this.dirtyFrom = this.dirtyTo = -1;
      this.buf.clearUpdateRanges();
      this.buf.needsUpdate = true;
      return;
    }
    if (this.dirtyFrom < 0) return;
    const a = this.dirtyFrom, b = this.dirtyTo, per = 4 * FLOATS;
    if (b >= a) this.buf.addUpdateRange(a * per, (b - a + 1) * per);
    else {
      this.buf.addUpdateRange(a * per, (SEGS - a) * per);
      this.buf.addUpdateRange(0, (b + 1) * per);
    }
    this.buf.needsUpdate = true;
    this.dirtyFrom = this.dirtyTo = -1;
  }

  /** Smoke, dust and clods off the player's tyres, from what `lay` found under each. */
  private throwUp(dt: number, s: Float32Array, info: CarInfo, fx: Blast) {
    const q = this.q.set(s[S.quat], s[S.quat + 1], s[S.quat + 2], s[S.quat + 3]);
    const fwd = this.up.set(0, 0, 1).applyQuaternion(q), fx0 = fwd.x, fz0 = fwd.z;
    const speed = Math.abs(s[S.speed]), dir = Math.sign(s[S.speed]) || 1;
    const vx = fx0 * s[S.speed], vz = fz0 * s[S.speed];
    // Rain lays the dust: a damp road smokes less, wet earth flies as mud.
    const dry = 1 - Math.min(1, wetU.wet.value * 1.6);
    for (let w = 0; w < 4; w++) {
      if ((w & 1) && info.wheelMounts[w][0] === info.wheelMounts[w - 1][0]) continue;
      const k = this.slip[w], loose = this.loose[w] > 0, rear = w >= 2;
      let puffs = 0;
      if (loose) {
        // Rolling: from about 15 km/h up, most of it off the rear wheels. Sliding: a lot more.
        const roll = Math.min(1, Math.max(0, (speed - 4) / 16));
        puffs = ((rear ? 11 : 4) * roll + (rear ? 20 : 11) * k * Math.min(1, 0.35 + speed / 12)) * dry;
      } else if (k >= 0.15) {
        // A standing burnout (race launch, held on the line) only wisps: a cloud there hid the car.
        puffs = (rear ? 22 : 12) * k * k * Math.min(1, 0.25 + speed / 12) * (0.4 + 0.6 * dry);
      } else if (this.mud[w] > 0.15 && rear) puffs = 6 * this.mud[w] * Math.min(1, speed / 14) * dry;
      const clods = loose && (k > 0.3 || this.spin[w] > 4) ? (rear ? 15 : 6) * Math.min(1, k + Math.max(0, this.spin[w]) / 20) : 0;
      if (puffs <= 0 && clods <= 0) {
        this.owed[w] = this.owedClods[w] = 0;
        continue;
      }
      const m = info.wheelMounts[w], r = info.wheelRadius;
      const p = this.v.set(this.bike ? 0 : m[0] * 1.05, m[1] - s[S.wheels + w * S.wheelStride + W.susp] - r * 0.85, m[2] - dir * r * 0.5).applyQuaternion(q);
      const x = s[S.pos] + p.x, y = s[S.pos + 1] + p.y, z = s[S.pos + 2] + p.z;
      // (Never more than a couple a frame, however long the frame was.)
      this.owed[w] = Math.min(2.5, this.owed[w] + puffs * dt);
      while (this.owed[w] >= 1) {
        this.owed[w]--;
        const j = 0.75 + Math.random() * 0.4;
        if (loose || this.mud[w] > 0.15) {
          // Dust: pale and thin at the edge of the cloud, browner where a wheel digs in.
          const dig = loose ? k : 0;
          fx.puff(x, y + 0.08, z, vx * 0.22 + spread(0.9 + dig), 0.45 + Math.random() * 0.6 + dig * 0.7, vz * 0.22 + spread(0.9 + dig),
            1.1 + Math.random() * 0.9 + dig * 0.7, 0.4 + dig * 0.2, 1.5 + Math.random() * 0.9 + Math.min(1, speed / 22) * 0.7 + dig * 0.7,
            0.46 * j, 0.36 * j, 0.24 * j, (loose ? 0.17 + 0.17 * dig : 0.12) + Math.min(1, speed / 25) * 0.06, 1.7, 0.12);
        } else {
          // Tyre smoke, one puff in four of it the road's own dust.
          const dusty = Math.random() < 0.25 * dry;
          fx.puff(x, y + 0.1, z, vx * 0.25 + spread(0.6), 0.35 + Math.random() * 0.4, vz * 0.25 + spread(0.6), 1.3 + Math.random() * 0.9,
            0.4, 1.7 + Math.random() * 0.8, dusty ? 0.5 * j : 0.66 * j, dusty ? 0.42 * j : 0.66 * j, dusty ? 0.31 * j : 0.68 * j, 0.16 + 0.2 * k, 1.8, 0.25);
        }
      }
      this.owedClods[w] = Math.min(2.5, this.owedClods[w] + clods * dt);
      while (this.owedClods[w] >= 1) {
        this.owedClods[w]--;
        // Out behind the tread, as fast as it runs over the ground, up at a flat angle.
        const back = Math.max(-3, Math.min(9, this.spin[w] * 0.45)) + 1.2 + Math.random() * 1.5;
        fx.chunk(x, y + 0.05, z, vx * 0.5 - fx0 * back + spread(1.1), 1.4 + Math.random() * 2.4, vz * 0.5 - fz0 * back + spread(1.1),
          0.018 + Math.random() * Math.random() * 0.06, y - r * 0.12, 0.9 + Math.random() * 0.7);
      }
    }
  }
}

/** −r … r. */
const spread = (r: number) => (Math.random() * 2 - 1) * r;
