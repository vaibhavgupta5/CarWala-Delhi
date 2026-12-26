import * as THREE from 'three/webgpu';
import {
  Fn, attribute, cameraPosition, cross, dot, exp, float, length, max, mix, normalize, positionGeometry, pow, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { wetU } from '../env/Wet';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Sprites in the air at once. */
const CAP = 1000;
/** Floats per sprite: x y z born | vx vy vz life | size, growth, kind, seed. */
const F = 12;
/** What a sprite shows: a cluster of drops, a torn sheet of water, fine mist. */
export const Spray = { Drops: 0, Sheet: 1, Mist: 2 } as const;
type SprayKind = (typeof Spray)[keyof typeof Spray];
/** How hard the air holds each kind back (1/s). */
const DRAG = [0.55, 0.9, 2.6];

/**
 * Water in the air: sheets thrown out by a car, drops and mist. Every sprite flies by itself on the graphics
 * chip (thrown, slowed by the air, falling back, tearing apart as it goes), so all the processor does is
 * write down where one starts. One draw call, and none while the air is clear.
 */
export class Splash {
  readonly mesh: THREE.Mesh;
  private data = new Float32Array(CAP * F);
  private buf = new THREE.InstancedInterleavedBuffer(this.data, F);
  private next = 0;
  private from = -1;
  private count = 0;
  private clock = 0;
  private until = 0;
  private u = {
    now: uniform(0),
    sky: uniform(new THREE.Color()),
    sun: uniform(new THREE.Color()),
    sunDir: uniform(new THREE.Vector3(0, 1, 0)),
    lamp: uniform(new THREE.Vector3()),
    lampDir: uniform(new THREE.Vector3(0, 0, 1)),
    lamps: uniform(0),
  };

  constructor() {
    const u = this.u, quad = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setAttribute('uv', quad.getAttribute('uv'));
    this.buf.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('start', new THREE.InterleavedBufferAttribute(this.buf, 4, 0));
    geo.setAttribute('push', new THREE.InterleavedBufferAttribute(this.buf, 4, 4));
    geo.setAttribute('look', new THREE.InterleavedBufferAttribute(this.buf, 4, 8));
    geo.instanceCount = CAP;
    for (let i = 0; i < CAP; i++) this.data[i * F + 3] = -99;

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const a: any = attribute('start', 'vec4'), b: any = attribute('push', 'vec4'), c: any = attribute('look', 'vec4');
    const t = u.now.sub(a.w), age = t.div(b.w), kind = c.z;
    const k = mix(mix(DRAG[0], DRAG[1], smoothstep(0.4, 0.6, kind)), DRAG[2], smoothstep(1.4, 1.6, kind));
    const e = exp(k.mul(t).negate()), g = float(9.8).mul(mix(1, 0.45, smoothstep(1.4, 1.6, kind))).div(k);
    // Thrown, held back by the air and pulled down.
    const run = float(1).sub(e).div(k);
    const at = a.xyz.add(vec3(b.x.mul(run), b.y.add(g).mul(run).sub(g.mul(t)), b.z.mul(run)));
    const vel = vec3(b.x.mul(e), b.y.add(g).mul(e).sub(g), b.z.mul(e));
    const eye = cameraPosition.sub(at), dist = length(eye), V = eye.div(dist);
    // Along its flight as the eye sees it, and drawn out with speed.
    const flat = vel.sub(V.mul(dot(vel, V))), speed = length(flat);
    const A = normalize(flat.add(vec3(0, 0.02, 0))), S = normalize(cross(A, V));
    const dead = age.greaterThan(1).or(age.lessThan(0));
    const size = dead.select(float(0), c.x.mul(float(1).add(c.y.mul(age)))), long = size.mul(float(1).add(speed.mul(mix(0.07, 0.03, smoothstep(1.4, 1.6, kind))).min(1.1)));
    const q = positionGeometry.xy, turn = c.w.greaterThan(0.5).select(float(1), float(-1));
    m.positionNode = at.add(S.mul(q.x.mul(size).mul(turn))).add(A.mul(q.y.mul(long)));
    const vAge: any = varying(age), vLook: any = varying(vec2(kind, c.w));
    // Lit by the sky all round, and brightly by a sun behind it: water throws light on, not back.
    const through = pow(max(dot(V.negate(), u.sunDir), 0), 5);
    const to = at.sub(u.lamp), far = length(to);
    const beam = smoothstep(0.8, 0.95, dot(to.div(max(far, 0.1)), u.lampDir)).mul(smoothstep(26, 3, far)).mul(u.lamps);
    const light: any = varying(vec3(u.sky as any).add(vec3(u.sun as any).mul(through.mul(1.6).add(0.3))).add(vec3(1, 0.93, 0.8).mul(beam.mul(1.4))).mul(float(1).add(wetU.flash)));
    const glint: any = varying(vec3(u.sun as any).mul(through.mul(5).add(1.1)).add(vec3(1, 0.93, 0.8).mul(beam.mul(2))));
    const near: any = varying(smoothstep(float(0.5).add(wetU.inside.mul(1.2)), float(1.6).add(wetU.inside.mul(1.2)), dist));
    const tex: any = texture(atlas());
    m.colorNode = Fn(() => {
      const cell = vLook.x.greaterThan(1.5).select(vec2(0, 0.5), vLook.x.greaterThan(0.5).select(vec2(vLook.y.mul(7).fract().greaterThan(0.5).select(0.5, 0), 0), vec2(0.5, 0.5)));
      const s = tex.sample(uv().mul(0.48).add(0.01).add(cell)).toVar(), mist = smoothstep(1.4, 1.6, vLook.x);
      // It tears: the thin parts go first.
      const wear = vAge.mul(0.8).add(0.1);
      const sheet = smoothstep(0.4, 0.6, vLook.x);
      const body = smoothstep(wear, wear.add(mix(0.3, 0.75, sheet)), s.r).mul(mix(1, 0.8, sheet)), haze = s.r.mul(float(1).sub(vAge).pow(1.5));
      const alpha = mix(body.mul(mix(0.72, 0.45, vAge)), haze.mul(0.16), mist).mul(smoothstep(1, 0.75, vAge)).mul(smoothstep(0, 0.06, vAge)).mul(near);
      return vec4(light.mul(s.g.mul(0.7).add(0.22)).add(glint.mul(smoothstep(0.78, 0.95, s.g)).mul(float(1).sub(mist))), alpha);
    })();
    this.mesh = new THREE.Mesh(geo, m);
    this.mesh.name = 'water-splash';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  /** One sprite: from where, how fast, for how long (s), how big (m) and how much it spreads over its life. */
  add(kind: SprayKind, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, spread: number) {
    const i = this.next, o = i * F, d = this.data;
    this.next = (i + 1) % CAP;
    if (this.from < 0) this.from = i;
    this.count = Math.min(CAP, this.count + 1);
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = this.clock;
    d[o + 4] = vx;
    d[o + 5] = vy;
    d[o + 6] = vz;
    d[o + 7] = life;
    d[o + 8] = size;
    d[o + 9] = spread;
    d[o + 10] = kind;
    d[o + 11] = Math.random();
    this.until = Math.max(this.until, this.clock + life);
  }

  get live() {
    return this.clock < this.until;
  }

  /** Once a frame. `sky`: light from all round; `lamp`: the car's headlamps (strength 0..1). */
  update(dt: number, sky: THREE.Color, sun: THREE.Color, sunDir: THREE.Vector3, lamp: THREE.Vector3, lampDir: THREE.Vector3, lamps: number) {
    if (!this.live && !this.count) {
      this.mesh.visible = false;
      return;
    }
    this.clock += dt;
    const u = this.u;
    u.now.value = this.clock;
    (u.sky.value as THREE.Color).copy(sky);
    (u.sun.value as THREE.Color).copy(sun);
    (u.sunDir.value as THREE.Vector3).copy(sunDir);
    (u.lamp.value as THREE.Vector3).copy(lamp);
    (u.lampDir.value as THREE.Vector3).copy(lampDir);
    u.lamps.value = lamps;
    this.mesh.visible = true;
    if (!this.count) return;
    this.buf.clearUpdateRanges();
    const first = Math.min(this.count, CAP - this.from);
    this.buf.addUpdateRange(this.from * F, first * F);
    if (this.count > first) this.buf.addUpdateRange(0, (this.count - first) * F);
    this.buf.needsUpdate = true;
    this.from = -1;
    this.count = 0;
  }
}

/**
 * Four pictures in one (256 px): two torn sheets, a haze and a cluster of drops. Red is how long that part of it
 * holds together, green its light and shade. Drawn while the game is idle, long before anyone gets wet.
 */
function atlas() {
  const N = 256, H = N / 2, px = new Uint8Array(N * N * 4), t = new THREE.DataTexture(px, N, N);
  t.generateMipmaps = true;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  const draw = () => {
    let s = 977;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    const L = new Float32Array(64 * 64).map(rnd), ease = (v: number) => v * v * (3 - 2 * v);
    const noise = (x: number, y: number) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = ease(x - ix), fy = ease(y - iy), l = (a: number, b: number) => L[((b & 63) << 6) | (a & 63)];
      return (l(ix, iy) * (1 - fx) + l(ix + 1, iy) * fx) * (1 - fy) + (l(ix, iy + 1) * (1 - fx) + l(ix + 1, iy + 1) * fx) * fy;
    };
    const cell = (ox: number, oy: number, f: (x: number, y: number) => [number, number]) => {
      for (let y = 0; y < H; y++) for (let x = 0; x < H; x++) {
        const o = ((y + oy) * N + x + ox) * 4, [a, l] = f((x + 0.5) / H, (y + 0.5) / H);
        px[o] = Math.max(0, Math.min(1, a)) * 255;
        px[o + 1] = Math.max(0, Math.min(1, l)) * 255;
        px[o + 3] = 255;
      }
    };
    for (const [i, off] of [[0, 3], [1, 31]]) cell(i * H, 0, (x, y) => {
      // Ropes of water running with the flight, with holes torn between them; the front edge breaks into fingers.
      const wob = noise(x * 4 + off, y * 3) * 0.35, rope = 1 - Math.abs(2 * noise(x * 13 + wob * 6 + off, y * 2.6) - 1), web = 1 - Math.abs(2 * noise(x * 8 + off, y * 9 + 7) - 1), fine = noise(x * 34, y * 14 + off);
      const front = 0.62 + 0.3 * noise(x * 11 + off, 5), r = Math.hypot((x - 0.5) * 2, (y - 0.42) * 1.9);
      const body = Math.max(0, 1 - r * r) * Math.min(1, Math.max(0, (front - y) * 9)) * Math.min(1, y * 6);
      const v = (rope * 0.55 + web * 0.35 + fine * 0.32) * Math.sqrt(body);
      return [v * 1.12, rope * 0.55 + fine * 0.45];
    });
    cell(0, H, (x, y) => {
      const r = Math.hypot(x - 0.5, y - 0.5) * 2, n = noise(x * 6, y * 6) * 0.6 + noise(x * 15, y * 15) * 0.4;
      return [Math.max(0, 1 - r) ** 1.3 * (0.35 + n), 0.3 + n * 0.45];
    });
    const drops: [number, number, number, number][] = [];
    for (let i = 0; i < 130; i++) {
      const a = rnd() * 6.283, r = Math.sqrt(rnd()) * 0.44, big = rnd() ** 4;
      drops.push([0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r, 0.007 + big * 0.022, 0.35 + rnd() * 0.65]);
    }
    cell(H, H, () => [0, 0.4]);
    for (const [cx, cy, r, hold] of drops)
      for (let y = Math.floor((cy - r * 1.9) * H); y <= (cy + r * 1.9) * H; y++) for (let x = Math.floor((cx - r) * H); x <= (cx + r) * H; x++) {
        // Longer than wide, bright where the light comes out.
        const dx = ((x + 0.5) / H - cx) / r, dy = ((y + 0.5) / H - cy) / (r * 1.8), q = dx * dx + dy * dy;
        if (q >= 1.3 || x < 1 || y < 1 || x >= H - 1 || y >= H - 1) continue;
        const o = ((y + H) * N + x + H) * 4;
        px[o] = Math.max(px[o], Math.min(1, 1.3 - q) * hold * 255);
        px[o + 1] = Math.max(px[o + 1], (0.45 + 0.55 * Math.max(0, 1 - Math.hypot(dx - 0.25, dy + 0.3) * 1.6)) * 255);
      }
    t.needsUpdate = true;
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(draw, { timeout: 9000 });
  else setTimeout(draw, 2000);
  return t;
}
