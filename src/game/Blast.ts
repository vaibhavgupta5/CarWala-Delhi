import * as THREE from 'three/webgpu';
import { float, instancedDynamicBufferAttribute, mix, smoothstep, texture, uniform, uv, vec3, vec4 } from 'three/tsl';
import { flushInstances } from '../render/instancing';
import { wetU } from '../env/Wet';

/**
 * Pooled gunfire and explosion effects: camera-facing smoke that can burn (fireballs cool into
 * black smoke, muzzle blast, dust, a person's hit puff), additive glows, tumbling debris and
 * scorch marks. Fixed pools, no allocation once built, and nothing is updated or uploaded while
 * nothing is alive. Used by Weapons; anyone else with a gun can use it through `game.weapons.fx`.
 */
const SMOKE = 420, GLOW = 40, DEBRIS = 90, SCORCH = 8;
/** Floats per sprite: x y z vx vy vz | age life size0 size1 | rot spin | r g b a | drag rise heat cool. */
const F = 20;

/** Warm start: drawn for the first frames at zero size so the start-up compile builds the shaders. */
const WARM = 3;

export class Blast {
  readonly root = new THREE.Group();
  private smoke: Sprites;
  private glow: Sprites;
  private debris: THREE.InstancedMesh;
  private db = new Float32Array(DEBRIS * 11); // x y z vx vy vz age life size spin ground
  private dbNext = 0;
  private dbLive = 0;
  private scorch: THREE.InstancedMesh;
  private scAttr: THREE.InstancedBufferAttribute;
  private scT = new Float32Array(SCORCH).fill(-1);
  private scNext = 0;
  private scLive = 0;
  private frames = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private n = new THREE.Vector3();
  private s = new THREE.Vector3();
  private e = new THREE.Euler();
  private zAxis = new THREE.Vector3(0, 0, 1);

  /** Asked first where something strikes the ground: true if that was water, which splashes instead (set by the game). */
  water: ((x: number, y: number, z: number, power: number) => boolean) | null = null;

  constructor() {
    this.root.name = 'blast';
    this.smoke = new Sprites(SMOKE, false);
    this.glow = new Sprites(GLOW, true);
    this.debris = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.6, 0.8), new THREE.MeshStandardMaterial({ color: 0x3a352f, roughness: 0.95 }), DEBRIS);
    const sm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.scAttr = new THREE.InstancedBufferAttribute(new Float32Array(SCORCH), 1);
    this.scAttr.setUsage(THREE.DynamicDrawUsage);
    sm.colorNode = vec4(vec3(0.012, 0.011, 0.01), texture(scorchTexture(), uv()).a.mul(instancedDynamicBufferAttribute(this.scAttr, 'float') as unknown as THREE.Node<'float'>));
    this.scorch = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), sm, SCORCH);
    const zero = this.m.makeScale(0, 0, 0);
    for (const im of [this.debris, this.scorch]) {
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < im.count; i++) im.setMatrixAt(i, zero);
      this.root.add(im);
    }
    for (let i = 0; i < DEBRIS; i++) this.db[i * 11 + 6] = 99;
    this.root.add(this.smoke.mesh, this.glow.mesh);
  }

  /** Sprites and debris alive now. */
  get live() {
    return this.smoke.live + this.glow.live + this.dbLive;
  }

  /**
   * One puff: position, velocity, life (s), size at birth and death (m), colour (linear rgb and
   * opacity), air drag (1/s), upward drift (m/s²) and heat (> 0: it burns, cooling over `cool` s).
   */
  puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number,
    r: number, g: number, b: number, a: number, drag = 2, rise = 0.4, heat = 0, cool = 0.6) {
    this.smoke.spawn(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, drag, rise, heat, cool);
  }

  /** A soft additive light (HDR colour), fading over its life. */
  flare(x: number, y: number, z: number, life: number, size: number, r: number, g: number, b: number, a = 1) {
    this.glow.spawn(x, y, z, 0, 0, 0, life, size, size * 0.7, r, g, b, a, 0, 0, 0, 1);
  }

  /** Dust off a struck surface, along its normal. */
  dust(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number) {
    if (y < 0.12 && this.water?.(x, y, z, 0.05)) return;
    for (let i = 0; i < 2; i++) {
      const s = 0.8 + Math.random() * 1.6;
      this.puff(x + nx * 0.08, y + ny * 0.08, z + nz * 0.08, nx * s + rnd(0.5), ny * s + 0.3 + Math.random() * 0.4, nz * s + rnd(0.5), 0.55 + Math.random() * 0.5,
        size * 0.35, size * (1.3 + Math.random() * 0.7), 0.42, 0.37, 0.3, 0.42, 3, 0.1);
    }
  }

  /** A round striking a person: a small dark-red puff that is gone in a third of a second, nothing more. */
  bodyHit(x: number, y: number, z: number, dx: number, dy: number, dz: number) {
    for (let i = 0; i < 4; i++) {
      const s = 0.6 + Math.random() * 1.8;
      this.puff(x, y, z, dx * s + rnd(0.5), dy * s + 0.3 + rnd(0.4), dz * s + rnd(0.5), 0.26 + Math.random() * 0.2,
        0.07, 0.26 + Math.random() * 0.14, 0.17, 0.008, 0.006, 0.75, 4, -2);
    }
    // Dust knocked out of their clothes.
    this.puff(x, y, z, -dx * 0.6, 0.3, -dz * 0.6, 0.5, 0.12, 0.5, 0.5, 0.46, 0.4, 0.3, 3, 0.1);
  }

  /** A gun going off at (x, y, z) towards d: flame and a wisp of smoke; scale 1 for a machine gun. */
  muzzle(x: number, y: number, z: number, dx: number, dy: number, dz: number, scale = 1) {
    this.flare(x + dx * 0.2 * scale, y + dy * 0.2 * scale, z + dz * 0.2 * scale, 0.05, 1.5 * scale, 3.2, 1.8, 0.7, 0.8);
    this.puff(x + dx * 0.25 * scale, y + dy * 0.25 * scale, z + dz * 0.25 * scale, dx * 2.5 * scale, dy * 2.5 * scale + 0.2, dz * 2.5 * scale, 0.35 + Math.random() * 0.2,
      0.12 * scale, 0.55 * scale, 0.5, 0.5, 0.5, 0.2, 4, 0.5);
  }

  /** A tank gun's blast: a tongue of fire, side jets, a rolling smoke bank and dust off the road. */
  cannon(x: number, y: number, z: number, dx: number, dy: number, dz: number, ground: number) {
    this.flare(x + dx, y + dy, z + dz, 0.14, 11, 5, 2.8, 1.1, 0.9);
    this.flare(x + dx * 0.5, y, z + dz * 0.5, 0.07, 4.5, 9, 7, 4, 1);
    const rx = dz, rz = -dx;
    for (let i = 0; i < 30; i++) {
      // Thick at the muzzle, thinning along the jet; it all stops within a few metres.
      const k = Math.pow(Math.random(), 1.6), sp = 5 + k * 36, w = 2.6 - k;
      this.puff(x + dx * k * 1.6, y + dy * k * 1.6, z + dz * k * 1.6, dx * sp + rnd(w), dy * sp + rnd(w), dz * sp + rnd(w), 1.3 + Math.random() * 1.5,
        0.5 + Math.random() * 0.6, 2 + Math.random() * 2.2, 0.44, 0.42, 0.4, 0.34, 5.2, 0.5, i % 3 ? 1.35 : 0.9, 0.16 + Math.random() * 0.14);
    }
    // Side jets from the overpressure.
    for (let i = 0; i < 8; i++) {
      const sd = i & 1 ? 1 : -1, sp = 7 + Math.random() * 9;
      this.puff(x, y, z, rx * sd * sp + rnd(2), rnd(3), rz * sd * sp + rnd(2), 0.8 + Math.random() * 0.6, 0.35, 1.6 + Math.random(), 0.45, 0.43, 0.4, 0.4, 5, 0.4, i < 4 ? 1 : 0, 0.12);
    }
    // The road's dust jumps under the muzzle.
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2, sp = 3 + Math.random() * 6;
      this.puff(x - dx * 1.5 + Math.cos(a), ground + 0.25, z - dz * 1.5 + Math.sin(a), Math.cos(a) * sp, 0.5 + Math.random(), Math.sin(a) * sp, 1.3 + Math.random() * 0.9,
        0.5, 2.1 + Math.random() * 1.2, 0.44, 0.39, 0.32, 0.36, 3.2, 0.15);
    }
  }

  /**
   * A high-explosive burst at (x, y, z) on a surface with normal n: flash, a fireball that rolls
   * up and cools into black smoke, a dust skirt along the ground, sparks of debris, a scorch mark.
   */
  explosion(x: number, y: number, z: number, nx: number, ny: number, nz: number, ground: number, k = 1) {
    const cx = x + nx * 0.8, cy = Math.max(ground + 0.7, y + ny * 0.8), cz = z + nz * 0.8;
    this.flare(cx, cy + 0.6, cz, 0.12, 24 * k, 7, 4.6, 2.2, 1);
    this.flare(cx, cy + 0.8, cz, 0.45, 14 * k, 4, 1.7, 0.45, 0.8);
    // Fireball: burning puffs thrown out of the surface, slowed hard by the air, then buoyant.
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2, el = Math.random() * 1.35, sp = (5 + Math.random() * 13) * k;
      const c = Math.cos(el);
      this.puff(cx, cy, cz, Math.cos(a) * c * sp + nx * 5, Math.sin(el) * sp + 1.5, Math.sin(a) * c * sp + nz * 5, 1.1 + Math.random() * 1.1,
        1 * k, (2.6 + Math.random() * 1.8) * k, 0.1, 0.092, 0.085, 0.82, 4.2, 3, 1.5 + Math.random() * 0.4, 0.45 + Math.random() * 0.45);
    }
    // Smoke column.
    for (let i = 0; i < 20; i++) {
      const t = i / 20;
      this.puff(cx + rnd(1), cy + t * 1.5, cz + rnd(1), rnd(1.1), 2 + t * 7.5, rnd(1.1), 4 + Math.random() * 3,
        1.2 * k, (4 + Math.random() * 2.6) * k, 0.075 + t * 0.05, 0.07 + t * 0.05, 0.066 + t * 0.05, 0.62, 0.8, 0.5, i < 6 ? 0.9 : 0, 0.5);
    }
    const wet = this.water?.(x, y, z, Math.min(1, 0.8 * k)) ?? false;
    // Dust skirt rolling out along the ground.
    for (let i = 0; i < 26 && !wet; i++) {
      const a = (i / 26) * Math.PI * 2 + rnd(0.15), sp = (13 + Math.random() * 7) * k;
      this.puff(cx + Math.cos(a), ground + 0.4, cz + Math.sin(a), Math.cos(a) * sp, 0.4 + Math.random() * 0.8, Math.sin(a) * sp, 1.6 + Math.random() * 1.1,
        0.8, (2.6 + Math.random() * 1.4) * k, 0.4, 0.35, 0.28, 0.42, 3, 0.2);
    }
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2, sp = (3 + Math.random() * 11) * k;
      this.chunk(cx, cy, cz, Math.cos(a) * sp + nx * 4, 4 + Math.random() * 11, Math.sin(a) * sp + nz * 4, 0.06 + Math.random() * Math.random() * 0.32, ground);
    }
    if (!wet) this.mark(x, y, z, nx, ny, nz, (4.6 + Math.random()) * k);
  }

  /** A burning wreck's plume, called every so often while it burns. */
  burn(x: number, y: number, z: number, k: number) {
    this.puff(x + rnd(0.5), y, z + rnd(0.5), rnd(0.4), 1 + Math.random(), rnd(0.4), 0.5 + Math.random() * 0.3, 0.7, 0.35, 0.1, 0.08, 0.07, 0.8 * k, 1, 2, 1.5, 0.6);
    this.puff(x + rnd(0.4), y + 0.6, z + rnd(0.4), rnd(0.4), 2 + Math.random(), rnd(0.4), 2.4 + Math.random(), 0.7, 2.7, 0.06, 0.056, 0.053, 0.5 * k, 0.6, 0.5);
  }

  /** One tumbling fragment. */
  chunk(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, ground: number, life = 3 + Math.random() * 3) {
    const b = this.dbNext * 11, d = this.db;
    this.dbNext = (this.dbNext + 1) % DEBRIS;
    d[b] = x;
    d[b + 1] = y;
    d[b + 2] = z;
    d[b + 3] = vx;
    d[b + 4] = vy;
    d[b + 5] = vz;
    d[b + 6] = 0;
    d[b + 7] = life;
    d[b + 8] = size;
    d[b + 9] = rnd(12);
    d[b + 10] = ground;
    this.dbLive++;
  }

  /** A scorch mark on a surface: soot that wears off over 40 s. */
  mark(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number) {
    const i = this.scNext;
    this.scNext = (i + 1) % SCORCH;
    if (this.scT[i] < 0) this.scLive++;
    this.scT[i] = 0;
    this.q.setFromUnitVectors(this.zAxis, this.n.set(nx, ny, nz).normalize());
    this.e.set(0, 0, Math.random() * Math.PI * 2);
    this.q.multiply(Q1.setFromEuler(this.e));
    this.scorch.setMatrixAt(i, this.m.compose(this.v.set(x + nx * 0.03, y + ny * 0.03, z + nz * 0.03), this.q, this.s.set(size, size, 1)));
    this.scorch.instanceMatrix.needsUpdate = true;
  }

  /** The world's origin moved. */
  shift(dx: number, dz: number) {
    this.smoke.shift(dx, dz);
    this.glow.shift(dx, dz);
    for (let i = 0; i < DEBRIS; i++) {
      this.db[i * 11] += dx;
      this.db[i * 11 + 2] += dz;
    }
    const a = this.scorch.instanceMatrix.array;
    for (let i = 0; i < SCORCH; i++) {
      a[i * 16 + 12] += dx;
      a[i * 16 + 14] += dz;
    }
    this.scorch.instanceMatrix.needsUpdate = true;
  }

  /** Once a frame; `night` dims the smoke (it is unlit), so it doesn't glow after dark. */
  update(dt: number, camera: THREE.Camera, night: number) {
    if (this.frames < WARM) {
      this.frames++;
      return;
    }
    this.smoke.light.value = 1.15 - night * 0.98;
    this.smoke.update(dt, camera);
    this.glow.update(dt, camera);
    this.updateDebris(dt);
    if (this.scLive > 0) {
      const a = this.scAttr.array as Float32Array;
      for (let i = 0; i < SCORCH; i++) {
        if (this.scT[i] < 0) continue;
        const t = (this.scT[i] += dt);
        a[i] = 0.82 * Math.min(1, (40 - t) / 12);
        if (t >= 40) {
          this.scT[i] = -1;
          this.scLive--;
          a[i] = 0;
        }
      }
      this.scAttr.needsUpdate = true;
    }
    this.scorch.visible = this.scLive > 0;
  }

  private updateDebris(dt: number) {
    if (!this.dbLive) {
      this.debris.visible = false;
      return;
    }
    const d = this.db;
    let n = 0;
    for (let i = 0; i < DEBRIS; i++) {
      const b = i * 11, age = (d[b + 6] += dt), life = d[b + 7];
      if (age >= life) continue;
      const g = d[b + 10] + d[b + 8] * 0.3;
      if (d[b + 1] > g || d[b + 4] > 0) {
        d[b + 4] -= 9.8 * dt;
        d[b] += d[b + 3] * dt;
        d[b + 1] += d[b + 4] * dt;
        d[b + 2] += d[b + 5] * dt;
        if (d[b + 1] < g) {
          d[b + 1] = g;
          d[b + 4] = d[b + 4] < -2 ? -d[b + 4] * 0.32 : 0;
          d[b + 3] *= 0.55;
          d[b + 5] *= 0.55;
          d[b + 9] *= d[b + 4] > 0 ? 0.6 : 0;
        }
      }
      const s = d[b + 8] * Math.min(1, (life - age) * 2);
      this.e.set(age * d[b + 9], i, age * d[b + 9] * 0.7);
      this.debris.setMatrixAt(n++, this.m.compose(this.v.set(d[b], d[b + 1], d[b + 2]), this.q.setFromEuler(this.e), this.s.set(s, s, s)));
    }
    this.dbLive = n;
    this.debris.count = n;
    this.debris.visible = n > 0;
    flushInstances(this.debris, n, false);
  }
}

const Q1 = new THREE.Quaternion();
/** −r … r. */
const rnd = (r: number) => (Math.random() * 2 - 1) * r;

/** Camera-facing sprites in one instanced draw; only the live ones are written and drawn. */
class Sprites {
  readonly mesh: THREE.InstancedMesh;
  /** Brightness of the unlit smoke (daylight). */
  readonly light = uniform(1);
  live = 0;
  private d: Float32Array;
  private color: THREE.InstancedBufferAttribute;
  private aux: THREE.InstancedBufferAttribute; // atlas u, v, heat, –
  private order: Int16Array;
  private depth: Float32Array;
  private warm = 0;

  constructor(private cap: number, private additive: boolean) {
    this.d = new Float32Array(cap * F);
    this.order = new Int16Array(cap);
    this.depth = new Float32Array(cap);
    this.color = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.aux = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.color.setUsage(THREE.DynamicDrawUsage);
    this.aux.setUsage(THREE.DynamicDrawUsage);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: !additive });
    const c = instancedDynamicBufferAttribute(this.color, 'vec4') as unknown as THREE.Node<'vec4'>;
    if (additive) {
      mat.blending = THREE.AdditiveBlending;
      const p = uv().sub(0.5).length().mul(2);
      const soft = float(1).sub(smoothstep(0, 1, p)).pow(2.2);
      mat.colorNode = vec4(c.rgb.mul(soft).mul(c.a).mul(1.8), 1);
    } else {
      const x = instancedDynamicBufferAttribute(this.aux, 'vec4') as unknown as THREE.Node<'vec4'>;
      const t = texture(smokeAtlas(), uv().mul(0.5).add(x.xy));
      const lum = t.r, heat = x.z;
      // Fire shows first where the puff is densest and dies back into the smoke as it cools.
      const f = smoothstep(0, 0.45, heat.sub(float(1).sub(lum).mul(1.1)));
      const flame = mix(vec3(2.2, 0.26, 0.02), mix(vec3(6.4, 1.9, 0.2), vec3(12, 7.4, 2.4), smoothstep(0.75, 1.35, heat.mul(lum))), smoothstep(0.15, 0.75, heat.mul(lum)));
      mat.colorNode = vec4(mix(c.rgb.mul(lum.mul(0.75).add(0.4)).mul(this.light), flame, f), t.a.mul(c.a));
    }
    const geo = new THREE.PlaneGeometry(1, 1);
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = false;
    this.mesh.renderOrder = additive ? 6 : 5;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceMatrix.array.fill(0);
    this.mesh.count = 1;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number,
    r: number, g: number, b: number, a: number, drag: number, rise: number, heat: number, cool: number) {
    if (cells < 4) drawCells(4);
    // Full: the oldest-looking slot (the first in the list) makes way.
    const i = this.live < this.cap ? this.live++ : Math.floor(Math.random() * this.cap);
    const o = i * F, d = this.d;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = 0;
    d[o + 7] = life;
    d[o + 8] = s0;
    d[o + 9] = s1;
    d[o + 10] = rnd(0.7);
    d[o + 11] = rnd(0.35);
    d[o + 12] = r;
    d[o + 13] = g;
    d[o + 14] = b;
    d[o + 15] = a;
    d[o + 16] = drag;
    d[o + 17] = rise;
    d[o + 18] = heat;
    d[o + 19] = cool;
  }

  shift(dx: number, dz: number) {
    for (let i = 0; i < this.live; i++) {
      this.d[i * F] += dx;
      this.d[i * F + 2] += dz;
    }
  }

  update(dt: number, camera: THREE.Camera) {
    if (this.warm < WARM) {
      this.warm++;
      if (!this.live) return;
    }
    const mesh = this.mesh;
    if (!this.live) {
      mesh.visible = false;
      return;
    }
    const d = this.d, ce = camera.matrixWorld.elements;
    // Integrate, dropping the dead (the last one takes the slot).
    for (let i = 0; i < this.live; i++) {
      const o = i * F;
      if ((d[o + 6] += dt) >= d[o + 7]) {
        const last = --this.live;
        if (last !== i) d.copyWithin(o, last * F, last * F + F);
        i--;
        // (The one moved in was not integrated yet: the loop comes back to this slot.)
        continue;
      }
      const k = Math.exp(-d[o + 16] * dt);
      d[o + 3] *= k;
      d[o + 5] *= k;
      d[o + 4] = d[o + 4] * k + d[o + 17] * dt;
      d[o] += d[o + 3] * dt;
      d[o + 1] += d[o + 4] * dt;
      d[o + 2] += d[o + 5] * dt;
      d[o + 10] += d[o + 11] * dt;
      d[o + 18] = Math.max(0, d[o + 18] - (dt / d[o + 19]) * 1.1);
    }
    const n = this.live;
    // Back to front (depth along the view); a few hundred at most, so an insertion sort does.
    const ord = this.order, dep = this.depth;
    for (let i = 0; i < n; i++) {
      const o = i * F;
      dep[i] = -((d[o] - ce[12]) * ce[8] + (d[o + 1] - ce[13]) * ce[9] + (d[o + 2] - ce[14]) * ce[10]);
      let j = i - 1;
      if (this.additive) j = -1;
      else while (j >= 0 && dep[ord[j]] < dep[i]) {
        ord[j + 1] = ord[j];
        j--;
      }
      ord[this.additive ? i : j + 1] = i;
    }
    const mat = mesh.instanceMatrix.array as Float32Array, col = this.color.array as Float32Array, aux = this.aux.array as Float32Array;
    for (let w = 0; w < n; w++) {
      const i = ord[w], o = i * F;
      const t = d[o + 6] / d[o + 7];
      // Fast bloom, slow spread.
      const full = d[o + 8] + (d[o + 9] - d[o + 8]) * (1 - (1 - t) * (1 - t));
      // Drawn a little nearer the lens (and smaller to match), so the road and the walls it touches
      // don't slice it along a straight line.
      const ex = ce[12] - d[o], ey = ce[13] - d[o + 1], ez = ce[14] - d[o + 2], far = Math.hypot(ex, ey, ez) || 1;
      const near = Math.min(full * 0.7, far * (this.additive ? 0.8 : 0.45)) / far, size = full * (1 - near);
      const cs = Math.cos(d[o + 10]) * size, sn = Math.sin(d[o + 10]) * size, M = w * 16;
      mat[M] = ce[0] * cs + ce[4] * sn;
      mat[M + 1] = ce[1] * cs + ce[5] * sn;
      mat[M + 2] = ce[2] * cs + ce[6] * sn;
      mat[M + 4] = ce[4] * cs - ce[0] * sn;
      mat[M + 5] = ce[5] * cs - ce[1] * sn;
      mat[M + 6] = ce[6] * cs - ce[2] * sn;
      mat[M + 8] = ce[8];
      mat[M + 9] = ce[9];
      mat[M + 10] = ce[10];
      mat[M + 12] = d[o] + ex * near;
      mat[M + 13] = d[o + 1] + ey * near;
      mat[M + 14] = d[o + 2] + ez * near;
      mat[M + 15] = 1;
      // Fades in over the first few hundredths, out over the back half; thin right at the lens.
      const fade = this.additive ? (1 - t) * (1 - t) : Math.min(1, t * 14 + 0.35) * Math.min(1, (1 - t) * 1.9) * Math.max(0, Math.min(1, (dep[i] - 0.6 - 2 * wetU.inside.value) / 2.5));
      const c = w * 4;
      col[c] = d[o + 12];
      col[c + 1] = d[o + 13];
      col[c + 2] = d[o + 14];
      col[c + 3] = d[o + 15] * fade;
      if (!this.additive) {
        const v = (d[o + 11] * 1000) & 3;
        aux[c] = v & 1 ? 0.5 : 0;
        aux[c + 1] = v & 2 ? 0.5 : 0;
        aux[c + 2] = d[o + 18];
      }
    }
    mesh.count = n;
    mesh.visible = true;
    flushInstances(mesh, n, false);
    for (const at of this.additive ? [this.color] : [this.color, this.aux]) {
      at.clearUpdateRanges();
      at.addUpdateRange(0, n * 4);
      at.needsUpdate = true;
    }
  }
}

const ATLAS = 256;
let atlas: THREE.DataTexture | null = null;
/** Puffs drawn so far, of four. */
let cells = 0;
/**
 * Four billowing puffs (2 × 2, 256 px): r is light and shade (lit from above), alpha the density.
 * Handed out blank and drawn one puff at a time while the game is idle (whatever is missing at the
 * first shot is drawn then), so it costs the start-up nothing.
 */
function smokeAtlas() {
  if (atlas) return atlas;
  atlas = new THREE.DataTexture(new Uint8Array(ATLAS * ATLAS * 4), ATLAS, ATLAS);
  atlas.generateMipmaps = true;
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.needsUpdate = true;
  const idle = (f: () => void) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(f, { timeout: 8000 });
    else setTimeout(f, 1500);
  };
  const next = () => {
    drawCells(cells + 1);
    if (cells < 4) idle(next);
  };
  idle(next);
  return atlas;
}

/** Clusters of soft balls, each a little brighter on top, melted into one another by a blur: draws up to puff `to`. */
function drawCells(to: number) {
  if (cells >= to || !atlas) return;
  const H = ATLAS / 2, n = H * H, out = atlas.image.data as Uint8Array;
  const top = new Float32Array(n), sh = new Float32Array(n), den = new Float32Array(n), tmp = new Float32Array(n);
  for (; cells < to; cells++) {
    const cell = cells;
    top.fill(-1);
    sh.fill(0);
    den.fill(0);
    for (let b = 0; b < 27; b++) {
      const a = Math.random() * Math.PI * 2, r = b ? Math.sqrt(Math.random()) * 0.52 : 0;
      const bx = Math.cos(a) * r, by = Math.sin(a) * r, br = b ? 0.16 + Math.random() * 0.2 : 0.5, lift = (0.5 - r) * 0.4;
      const x0 = Math.max(0, Math.floor(((bx - br + 1) / 2) * H)), x1 = Math.min(H - 1, Math.ceil(((bx + br + 1) / 2) * H));
      const y0 = Math.max(0, Math.floor(((by - br + 1) / 2) * H)), y1 = Math.min(H - 1, Math.ceil(((by + br + 1) / 2) * H));
      for (let y = y0; y <= y1; y++) {
        const py = ((y + 0.5) / H) * 2 - 1, dy = (py - by) / br;
        for (let x = x0; x <= x1; x++) {
          const dx = (((x + 0.5) / H) * 2 - 1 - bx) / br, q = dx * dx + dy * dy;
          if (q >= 1) continue;
          const i = y * H + x, z = Math.sqrt(1 - q);
          den[i] += (1 - q) * (1 - q) * 0.6;
          // The nearest ball at this pixel gives the shading (rows run upwards).
          if (z * br + lift > top[i]) {
            top[i] = z * br + lift;
            sh[i] = 0.66 + dy * 0.2 + py * 0.12 + z * 0.08;
          }
        }
      }
    }
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < H; x++, i++) {
        const px = ((x + 0.5) / H) * 2 - 1, py = ((y + 0.5) / H) * 2 - 1;
        den[i] = Math.min(1, den[i]) * Math.min(1, Math.max(0, 1 - Math.sqrt(px * px + py * py)) * 3.2);
        sh[i] = Math.max(0, Math.min(1, sh[i])) * den[i];
      }
    for (let k = 0; k < 3; k++) {
      boxBlur(den, tmp, H);
      boxBlur(sh, tmp, H);
    }
    const ox = (cell & 1) * H, oy = (cell >> 1) * H;
    for (let i = 0; i < n; i++) {
      const o = ((oy + ((i / H) | 0)) * ATLAS + ox + (i % H)) * 4;
      out[o] = out[o + 1] = out[o + 2] = den[i] > 1e-4 ? Math.min(1, sh[i] / den[i]) * 255 : 0;
      out[o + 3] = den[i] * 255;
    }
  }
  atlas.needsUpdate = true;
}

/** Box blur of a square field, 7 px each way (three passes come close to a Gaussian); outside counts as empty. */
function boxBlur(a: Float32Array, tmp: Float32Array, H: number) {
  const R = 3, w = 1 / (R * 2 + 1);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass ? tmp : a, dst = pass ? a : tmp, step = pass ? H : 1, line = pass ? 1 : H;
    for (let l = 0; l < H; l++) {
      const o = l * line;
      let sum = 0;
      for (let i = 0; i < R; i++) sum += src[o + i * step];
      for (let i = 0; i < H; i++) {
        if (i + R < H) sum += src[o + (i + R) * step];
        if (i - R - 1 >= 0) sum -= src[o + (i - R - 1) * step];
        dst[o + i * step] = sum * w;
      }
    }
  }
}

function scorchTexture() {
  const N = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d')!;
  const blob = (x: number, y: number, r: number, a: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(0,0,0,${a})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, N, N);
  };
  blob(64, 64, 46, 0.95);
  for (let i = 0; i < 40; i++) {
    const a = Math.random() * Math.PI * 2, r = 14 + Math.random() * 30;
    blob(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 5 + Math.random() * 12, 0.4);
  }
  // Streaks thrown outwards.
  g.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2, r0 = 24 + Math.random() * 10, r1 = r0 + 8 + Math.random() * 20;
    g.strokeStyle = `rgba(0,0,0,${0.15 + Math.random() * 0.25})`;
    g.lineWidth = 1 + Math.random() * 3;
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * r0, 64 + Math.sin(a) * r0);
    g.lineTo(64 + Math.cos(a) * r1, 64 + Math.sin(a) * r1);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(cv);
  return t;
}
