import * as THREE from 'three/webgpu';
import { attribute, float, instancedDynamicBufferAttribute, mix, normalView, smoothstep, uniform, vec3, sin } from 'three/tsl';
import { S, W, Surface, type CarInfo } from '../sim/SimBridge';

/** Quads in the skid-mark ring buffer (one draw call for all of them). */
const SEGS = 3000;
/** Seconds a mark stays fully dark, then it fades out over the same again. */
const LIFE = 45;
/** Metres between strip points: short enough to follow a drift's arc. */
const STEP = 0.32;
/** Tyre smoke puffs (one instanced draw call). */
const PUFFS = 120;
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
 * a faint brown; in the air nothing is laid.
 *
 * Smoke: the same slip on tarmac puffs grey smoke from the tyre (brown dust on dirt), growing and
 * thinning as it drifts behind the car.
 */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  readonly smoke: THREE.InstancedMesh;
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

  // Smoke: x y z vx vy vz age life size dirt
  private puff = new Float32Array(PUFFS * 10);
  private puffHead = 0;
  private puffAttr = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 2), 2);
  private emit = new Float32Array(4);
  private anyPuff = false;

  private q = new THREE.Quaternion();
  private up = new THREE.Vector3();
  private v = new THREE.Vector3();
  private m = new THREE.Matrix4();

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

    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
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
    const rubber = vec3(0.018, 0.018, 0.02);
    const dust = vec3(0.3, 0.23, 0.15);
    mat.colorNode = mix(rubber, dust, dirt);
    mat.opacityNode = intensity.mul(fade).mul(edge).mul(tread).mul(mix(float(0.7), float(0.32), dirt)).clamp(0, 0.85);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.castShadow = this.mesh.receiveShadow = false;
    this.mesh.name = 'skidmarks';

    // Smoke: soft lit balls; edges facing away from the camera fade out so they read as haze.
    this.puffAttr.setUsage(THREE.DynamicDrawUsage);
    const pa = instancedDynamicBufferAttribute(this.puffAttr, 'vec2') as unknown as THREE.Node<'vec2'> & { x: THREE.Node<'float'>; y: THREE.Node<'float'> };
    const sm = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, roughness: 1, metalness: 0 });
    sm.colorNode = mix(vec3(0.86, 0.86, 0.88), vec3(0.62, 0.5, 0.36), pa.y);
    // Gone well before the rim, on a rounder ball: with a slower fall-off each puff showed as a disc.
    sm.opacityNode = pa.x.mul(normalView.z.max(0).pow(2.6)).mul(1.15);
    this.smoke = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), sm, PUFFS);
    this.smoke.frustumCulled = false;
    this.smoke.castShadow = this.smoke.receiveShadow = false;
    this.smoke.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smoke.renderOrder = 3;
    // Drawn (at zero size) from the start so its pipeline compiles with the scene.
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < PUFFS; i++) {
      this.smoke.setMatrixAt(i, zero);
      this.puff[i * 10 + 6] = 99;
    }
    this.smoke.name = 'tyresmoke';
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
    for (let i = 0; i < PUFFS; i++) {
      this.puff[i * 10] += dx;
      this.puff[i * 10 + 2] += dz;
    }
    this.full = true;
  }

  /** Removes every mark (new session, map reload). */
  clear() {
    for (let i = 0; i < SEGS * 4; i++) this.data[i * FLOATS + 5] = -1e6;
    this.full = true;
    this.breakStrips();
    for (let i = 0; i < PUFFS; i++) this.puff[i * 10 + 6] = 99;
  }

  /**
   * Per frame, from the sim's current state (the car's pose comes from the state too, so a
   * mark sits exactly under the tyre that laid it).
   */
  update(dt: number, s: Float32Array) {
    this.clock += dt;
    this.time.value = this.clock;
    const info = this.info;
    if (info && dt > 0) this.lay(s, info);
    this.updateSmoke(dt, s);
    this.flush();
  }

  private lay(s: Float32Array, info: CarInfo) {
    const q = this.q.set(s[S.quat], s[S.quat + 1], s[S.quat + 2], s[S.quat + 3]);
    const up = this.up.set(0, 1, 0).applyQuaternion(q);
    const speed = Math.abs(s[S.speed]);
    const r = info.wheelRadius;
    for (let w = 0; w < 4; w++) {
      this.emit[w] = 0;
      // Paired wheels (a bike's, an auto's front) share the centre line: one mark per pair.
      if ((w & 1) && info.wheelMounts[w][0] === info.wheelMounts[w - 1][0]) continue;
      const b = S.wheels + w * S.wheelStride;
      const contact = s[b + W.contact] > 0.5;
      const surf = s[b + W.surface];
      const sn = s[b + W.slipNorm], kappa = s[b + W.slipRatio], alpha = s[b + W.slipAngle];
      // How fast the patch slides over the ground: sideways, and wheel against road.
      const lat = speed * Math.min(2, Math.abs(Math.tan(alpha)));
      const lon = Math.abs(kappa) * Math.max(speed, Math.abs(s[b + W.omega] * r));
      const slide = Math.hypot(lat, lon);
      let k = Math.min(1, Math.max(0, (sn - 1.25) / 1.6)) * Math.min(1, Math.max(0, (slide - 1.2) / 3));
      k *= Math.min(1, s[b + W.load] / 900);
      const dirt = surf === Surface.Dirt ? 1 : 0;
      if (surf === Surface.WetAsphalt) k *= 0.45;
      this.emit[w] = contact ? k : 0;
      if (!contact || k < 0.04) {
        this.live[w] = false;
        continue;
      }
      // Contact patch: the hub, down the strut by the spring and the wheel radius.
      const m = info.wheelMounts[w];
      const susp = s[b + W.susp];
      const p = this.v.set(this.bike ? 0 : m[0], m[1] - susp - r, m[2]).applyQuaternion(q);
      const px = s[S.pos] + p.x + up.x * 0.02, py = s[S.pos + 1] + p.y + up.y * 0.02, pz = s[S.pos + 2] + p.z + up.z * 0.02;
      this.strip(w, px, py, pz, up.x, up.y, up.z, k, dirt, Math.min(1, Math.abs(Math.sin(alpha))), this.tyreW);
    }
  }

  /**
   * Extends strip `w` to the contact point (x, y, z) on ground with normal ~(ux, uy, uz):
   * a new quad every STEP metres. `sa`: sine of the slip angle (footprint width).
   */
  private strip(w: number, px: number, py: number, pz: number, ux: number, uy: number, uz: number, k: number, dirt: number, sa: number, tyreW: number) {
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
    if (d < STEP) return;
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

  private updateSmoke(dt: number, s: Float32Array) {
    if (dt <= 0) return;
    const info = this.info;
    const P = this.puff;
    if (info) {
      const q = this.q.set(s[S.quat], s[S.quat + 1], s[S.quat + 2], s[S.quat + 3]);
      for (let w = 0; w < 4; w++) {
        const k = this.emit[w];
        if (k < 0.15) continue;
        const b = S.wheels + w * S.wheelStride;
        // Puffs a second at full slide: the rears of a drifting car smoke more than locked fronts.
        // A standing burnout (race launch, held on the line) only wisps: a cloud there hid the car.
        const roll = Math.min(1, 0.25 + Math.abs(s[S.speed]) / 12);
        const rate = (w >= 2 ? 22 : 12) * k * k * roll;
        if (Math.random() > rate * dt) continue;
        const dirt = s[b + W.surface] === Surface.Dirt ? 1 : 0;
        const m = info.wheelMounts[w];
        const p = this.v.set(this.bike ? 0 : m[0] * 1.05, m[1] - s[b + W.susp] - info.wheelRadius * 0.6, m[2]).applyQuaternion(q);
        const o = this.puffHead * 10;
        this.puffHead = (this.puffHead + 1) % PUFFS;
        P[o] = s[S.pos] + p.x;
        P[o + 1] = s[S.pos + 1] + p.y;
        P[o + 2] = s[S.pos + 2] + p.z;
        // Carried a little with the car, then left behind; a slow rise and a sideways spread.
        const fwd = this.up.set(0, 0, 1).applyQuaternion(q);
        const v = s[S.speed] * 0.25;
        P[o + 3] = fwd.x * v + (Math.random() - 0.5) * 1.2;
        P[o + 4] = 0.35 + Math.random() * 0.4;
        P[o + 5] = fwd.z * v + (Math.random() - 0.5) * 1.2;
        P[o + 6] = 0;
        P[o + 7] = 1.4 + Math.random() * 1.0;
        P[o + 8] = (0.35 + Math.random() * 0.2) * (0.6 + 0.4 * k);
        P[o + 9] = dirt;
      }
    }
    const a = this.puffAttr.array as Float32Array, m = this.m;
    let any = false;
    for (let i = 0; i < PUFFS; i++) {
      const o = i * 10;
      const age = (P[o + 6] += dt), life = P[o + 7];
      if (age >= life) {
        if (a[i * 2] !== 0) {
          a[i * 2] = 0;
          m.makeScale(0, 0, 0);
          this.smoke.setMatrixAt(i, m);
          any = true;
        }
        continue;
      }
      any = true;
      const drag = Math.exp(-dt * 1.8);
      P[o + 3] *= drag;
      P[o + 5] *= drag;
      P[o + 4] *= Math.exp(-dt * 0.6);
      P[o] += P[o + 3] * dt;
      P[o + 1] += P[o + 4] * dt;
      P[o + 2] += P[o + 5] * dt;
      const t = age / life;
      const size = P[o + 8] * (1 + t * 4.5);
      // Thick at first, thinning out to nothing (no pop at the end).
      a[i * 2] = 0.34 * Math.min(1, age * 8) * (1 - t) * (1 - t);
      a[i * 2 + 1] = P[o + 9];
      m.makeScale(size, size * 0.8, size).setPosition(P[o], P[o + 1] + size * 0.35, P[o + 2]);
      this.smoke.setMatrixAt(i, m);
    }
    if (any || this.anyPuff) {
      this.smoke.instanceMatrix.needsUpdate = true;
      this.puffAttr.needsUpdate = true;
    }
    this.anyPuff = any;
    // Nothing in the air: not drawn at all (it is 42,000 triangles even at zero size).
    this.smoke.visible = any;
  }
}
