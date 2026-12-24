import * as THREE from 'three/webgpu';
import {
  Fn, uniform, vec2, vec3, vec4, float, max, smoothstep, normalize, cross, length, dot, mod, fract, abs, clamp,
  positionLocal, uv, instanceIndex, hash, cameraPosition, varying, attribute, sin, PI, exp,
} from 'three/tsl';
import { wetU } from './Wet';

/** Most streaks drawn at once (full downpour). */
const MAX_DROPS = 9000;
const SPLASHES = 260;
const SPRAY = 180;
/** Half-width and height of the box of rain that follows the camera (m). */
const BOX = 24;
const BOX_H = 22;
const SPLASH_R = 13;
const SPLASH_LIFE = 0.32;

/**
 * Rain you can see: thin motion-blurred streaks falling through a box that follows the
 * camera (one instanced draw; positions, wrapping, wind slant and the streak's stretch from
 * the camera's own motion are all worked out on the GPU), little crown splashes on the road
 * around the car, and a mist of spray thrown up behind it at speed. Streaks catch the
 * headlights and, at night, the sodium glow of the street lamps.
 */
export class RainFX {
  readonly root = new THREE.Group();
  private streaks: THREE.Mesh;
  private streakGeo: THREE.InstancedBufferGeometry;
  private splash: THREE.Mesh;
  private splashGeo: THREE.InstancedBufferGeometry;
  private splashData: Float32Array;
  private splashAttr: THREE.InstancedBufferAttribute;
  private spray: THREE.Mesh;
  private u = {
    fall: uniform(0),
    drift: uniform(new THREE.Vector2()),
    wind: uniform(new THREE.Vector3()),
    camVel: uniform(new THREE.Vector3()),
    camPos: uniform(new THREE.Vector3()),
    pix: uniform(0.0015),
    light: uniform(new THREE.Color()),
    glow: uniform(new THREE.Color()),
    headPos: uniform(new THREE.Vector3()),
    headDir: uniform(new THREE.Vector3(0, 0, 1)),
    head: uniform(0),
    now: uniform(0),
    ground: uniform(0),
    carVel: uniform(new THREE.Vector3()),
    carPos: uniform(new THREE.Vector3()),
    carFwd: uniform(new THREE.Vector3(0, 0, 1)),
    spray: uniform(0),
  };
  private t = 0;
  private fallSpeed = 9;

  constructor() {
    this.root.name = 'rain';
    const quad = new THREE.PlaneGeometry(1, 1);

    // --- Streaks ---
    this.streakGeo = new THREE.InstancedBufferGeometry();
    this.streakGeo.index = quad.index;
    this.streakGeo.setAttribute('position', quad.getAttribute('position'));
    this.streakGeo.setAttribute('uv', quad.getAttribute('uv'));
    this.streakGeo.instanceCount = 0;
    const sm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const u = this.u;
    const i = float(instanceIndex);
    const r1 = hash(i), r2 = hash(i.add(9137)), r3 = hash(i.add(23011)), r4 = hash(i.add(41017));
    // Each drop falls at its own pace (bigger drops faster).
    const speedK = r4.mul(0.45).add(0.8);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const wrap = (base: any, cam: any, half: number) =>
      cam.sub(half).add(mod(base.sub(cam.sub(half)), half * 2));
    const cx = wrap(r1.mul(BOX * 2).add(u.drift.x.mul(speedK)), u.camPos.x, BOX);
    const cz = wrap(r3.mul(BOX * 2).add(u.drift.y.mul(speedK)), u.camPos.z, BOX);
    const cy = wrap(r2.mul(BOX_H).sub(u.fall.mul(speedK)), u.camPos.y.add(3), BOX_H / 2);
    const centre = vec3(cx, cy, cz);
    // Motion blur: the streak lies along the drop's velocity relative to the camera.
    const rel = vec3(u.wind.x, float(-this.fallSpeed).mul(speedK), u.wind.z).sub(u.camVel);
    const relLen = length(rel);
    const dir = rel.div(max(relLen, 0.001));
    const len = clamp(relLen.mul(0.05), 0.32, 1.9).mul(r1.mul(0.4).add(0.8));
    const toCam = cameraPosition.sub(centre);
    const dist = length(toCam);
    const side = normalize(cross(dir, toCam));
    // Real drops are a few mm across: keep about a pixel wide and fade instead of thickening.
    const w0 = float(0.007);
    const w = max(w0, dist.mul(u.pix).mul(1.15));
    sm.positionNode = centre.add(dir.mul(positionLocal.y.mul(len))).add(side.mul(positionLocal.x.mul(w)));
    // Headlights light the drops in their beams; the sky and street glow light the rest.
    const toDrop = centre.sub(u.headPos);
    const hd = length(toDrop);
    const cone = smoothstep(0.86, 0.97, dot(toDrop.div(max(hd, 0.01)), u.headDir));
    const beam = cone.mul(float(1).sub(smoothstep(4, 32, hd))).mul(u.head);
    const near = float(1).sub(smoothstep(BOX * 0.55, BOX, dist));
    const vLight = varying(vec3(u.light as never).add(vec3(1.0, 0.95, 0.85).mul(beam.mul(2.6))).add(vec3(u.glow as never).mul(r2.mul(0.6).add(0.4))));
    const vAlpha = varying(w0.div(w).sqrt().mul(near).mul(r3.mul(0.5).add(0.5)).mul(beam.mul(0.8).add(1)).mul(smoothstep(wetU.inside.mul(1.6).add(0.4), wetU.inside.mul(1.6).add(1.5), dist)));
    sm.colorNode = Fn(() => {
      const q = uv();
      // Round cross-section, tapered ends (a little heavier at the leading end).
      const across = float(1).sub(abs(q.x.mul(2).sub(1))).pow(1.5);
      const along = smoothstep(0, 0.35, q.y).mul(smoothstep(1, 0.75, q.y));
      return vec4(vLight, across.mul(along).mul(vAlpha).mul(0.95).mul(float(1).add(wetU.flash.mul(1.5))));
    })();
    this.streaks = new THREE.Mesh(this.streakGeo, sm);
    this.streaks.frustumCulled = false;
    this.streaks.renderOrder = 5;

    // --- Splashes: little crowns that burst where drops land near the car (CPU picks the spots) ---
    this.splashGeo = new THREE.InstancedBufferGeometry();
    this.splashGeo.index = quad.index;
    this.splashGeo.setAttribute('position', quad.getAttribute('position'));
    this.splashGeo.setAttribute('uv', quad.getAttribute('uv'));
    this.splashData = new Float32Array(SPLASHES * 4);
    for (let k = 0; k < SPLASHES; k++) this.splashData[k * 4 + 3] = -10;
    this.splashAttr = new THREE.InstancedBufferAttribute(this.splashData, 4).setUsage(THREE.DynamicDrawUsage);
    this.splashGeo.setAttribute('splash', this.splashAttr);
    this.splashGeo.instanceCount = SPLASHES;
    const spm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const sp = attribute('splash', 'vec4');
    const age = clamp(u.now.sub(sp.w).div(SPLASH_LIFE), 0, 1);
    const spPos = vec3(sp.x, u.ground.add(sp.y), sp.z);
    const spTo = cameraPosition.sub(spPos);
    const spSide = normalize(vec3(spTo.z.negate(), 0, spTo.x));
    const size = float(0.1).add(hash(float(instanceIndex)).mul(0.1));
    spm.positionNode = spPos.add(spSide.mul(positionLocal.x.mul(size))).add(vec3(0, positionLocal.y.add(0.5).mul(size).mul(0.8), 0));
    const vAge = varying(age);
    const vSeed = varying(hash(float(instanceIndex).add(77)));
    const vSpLight = varying(vec3(u.light as never).add(vec3(u.glow as never)).mul(1.4));
    spm.colorNode = Fn(() => {
      const q = uv();
      const a = vAge;
      // Five droplets thrown up and out on arcs, plus the rim of the crown at the base.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let m: any = float(0);
      for (let k = 0; k < 5; k++) {
        const ang = (k / 4 - 0.5) * 1.9;
        const vx = Math.sin(ang) * 0.42, vy = Math.cos(ang) * 0.95;
        const px = float(0.5 + 0).add(a.mul(vx).mul(vSeed.mul(0.5).add(0.75)));
        const py = a.mul(vy).sub(a.mul(a).mul(0.85));
        const d = length(vec2(q.x.sub(px), q.y.sub(py)));
        m = m.add(smoothstep(0.075, 0.02, d));
      }
      const rimX = abs(q.x.sub(0.5));
      const rim = smoothstep(0.12, 0.0, q.y).mul(smoothstep(a.mul(0.5).add(0.06), a.mul(0.45), rimX)).mul(smoothstep(0, 0.3, a));
      const alpha = clamp(m.add(rim), 0, 1).mul(float(1).sub(a).pow(1.4)).mul(step01(a)).mul(0.32);
      return vec4(vSpLight, alpha);
    })();
    this.splash = new THREE.Mesh(this.splashGeo, spm);
    this.splash.frustumCulled = false;
    this.splash.renderOrder = 4;

    // --- Spray: mist thrown up behind the car's wheels on a wet road, GPU only ---
    const sprayGeo = new THREE.InstancedBufferGeometry();
    sprayGeo.index = quad.index;
    sprayGeo.setAttribute('position', quad.getAttribute('position'));
    sprayGeo.setAttribute('uv', quad.getAttribute('uv'));
    sprayGeo.instanceCount = SPRAY;
    const prm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const j = float(instanceIndex);
    const s1 = hash(j.add(5)), s2 = hash(j.add(1301)), s3 = hash(j.add(7919));
    const life = float(0.75);
    const pa = fract(u.now.div(life).add(s1));
    const pAge = pa.mul(life);
    const right = normalize(vec3(u.carFwd.z, 0, u.carFwd.x.negate()));
    const wheelSide = s2.greaterThan(0.5).select(float(0.78), float(-0.78));
    // Emitted at the rear wheels a moment ago (where they were then), carried along a little.
    const emit = u.carPos.sub(u.carFwd.mul(1.45)).add(right.mul(wheelSide)).sub(u.carVel.mul(pAge));
    const throwV = u.carVel.mul(0.3).add(vec3(0, s3.mul(1.8).add(1.0), 0)).add(right.mul(wheelSide.mul(s2.mul(1.2))));
    const pPos = vec3(emit.x, u.ground.add(0.18), emit.z).add(throwV.mul(pAge)).sub(vec3(0, pAge.mul(pAge).mul(2.2), 0));
    const pSize = pa.mul(1.6).add(0.25);
    const camRight = normalize(cross(cameraPosition.sub(pPos), vec3(0, 1, 0)));
    prm.positionNode = pPos.add(camRight.mul(positionLocal.x.mul(pSize))).add(vec3(0, positionLocal.y.mul(pSize), 0));
    const vPa = varying(pa);
    const vSprayLight = varying(vec3(u.light as never).add(vec3(u.glow as never)).mul(1.25));
    prm.colorNode = Fn(() => {
      const q = uv().sub(0.5);
      const soft = exp(dot(q, q).mul(-14));
      const fade = sin(vPa.mul(PI)).mul(float(1).sub(vPa));
      return vec4(vSprayLight, soft.mul(fade).mul(u.spray).mul(0.28));
    })();
    this.spray = new THREE.Mesh(sprayGeo, prm);
    this.spray.frustumCulled = false;
    this.spray.renderOrder = 4;

    this.root.add(this.streaks, this.splash, this.spray);
    this.root.visible = false;
  }

  /**
   * @param rain falling rain 0..1
   * @param wind wind velocity (m/s, XZ)
   * @param camVel the camera's velocity (m/s)
   * @param ground road height under the car
   * @param light ambient colour the drops pick up; glow: extra street-lamp glow (night)
   * @param head 0..1 headlights on; headPos/headDir: where they shine
   */
  update(dt: number, camera: THREE.PerspectiveCamera, o: {
    rain: number; wind: THREE.Vector3; camVel: THREE.Vector3; ground: number; light: THREE.Color; glow: THREE.Color;
    head: number; headPos: THREE.Vector3; headDir: THREE.Vector3; carPos: THREE.Vector3; carVel: THREE.Vector3; carFwd: THREE.Vector3; spray: number;
  }) {
    const on = o.rain > 0.02;
    this.root.visible = on;
    if (!on) return;
    const u = this.u;
    this.t += dt;
    u.now.value = this.t;
    u.fall.value = (u.fall.value + dt * this.fallSpeed) % 100000;
    const drift = u.drift.value as THREE.Vector2;
    drift.x = (drift.x + o.wind.x * dt) % 100000;
    drift.y = (drift.y + o.wind.z * dt) % 100000;
    (u.wind.value as THREE.Vector3).copy(o.wind);
    (u.camVel.value as THREE.Vector3).copy(o.camVel);
    (u.camPos.value as THREE.Vector3).copy(camera.position);
    u.pix.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, window.innerHeight);
    (u.light.value as THREE.Color).copy(o.light);
    (u.glow.value as THREE.Color).copy(o.glow);
    u.head.value = o.head;
    (u.headPos.value as THREE.Vector3).copy(o.headPos);
    (u.headDir.value as THREE.Vector3).copy(o.headDir);
    u.ground.value = o.ground;
    (u.carVel.value as THREE.Vector3).copy(o.carVel);
    (u.carPos.value as THREE.Vector3).copy(o.carPos);
    (u.carFwd.value as THREE.Vector3).copy(o.carFwd);
    u.spray.value = o.spray;
    // Density: drizzle to downpour (a light rain is far sparser, not just fainter).
    this.streakGeo.instanceCount = Math.floor(MAX_DROPS * Math.pow(o.rain, 1.3));
    this.splash.visible = o.rain > 0.15;
    this.spray.visible = o.spray > 0.01;

    // Splashes: re-seat the ones that have finished, around the car (denser near it),
    // a little ahead when moving so the ones in view keep coming.
    if (this.splash.visible) {
      const d = this.splashData;
      const want = Math.floor(SPLASHES * Math.min(1, o.rain));
      const cx = camera.position.x * 0.35 + o.carPos.x * 0.65 + o.carVel.x * 0.25;
      const cz = camera.position.z * 0.35 + o.carPos.z * 0.65 + o.carVel.z * 0.25;
      let dirty = false;
      for (let k = 0; k < SPLASHES; k++) {
        const o4 = k * 4;
        if (this.t - d[o4 + 3] < SPLASH_LIFE) continue;
        if (k >= want) {
          d[o4 + 3] = -10;
          continue;
        }
        // Stagger: each slot waits a random beat before its next splash.
        if (Math.random() > dt * 8) continue;
        const r = SPLASH_R * Math.sqrt(Math.random());
        const a = Math.random() * Math.PI * 2;
        d[o4] = cx + Math.cos(a) * r;
        d[o4 + 1] = 0.01;
        d[o4 + 2] = cz + Math.sin(a) * r;
        d[o4 + 3] = this.t;
        dirty = true;
      }
      if (dirty) this.splashAttr.needsUpdate = true;
    }
  }
}

/** 0 before a splash starts (age clamps at 0), 1 after. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function step01(a: any) {
  return smoothstep(0, 0.02, a);
}
