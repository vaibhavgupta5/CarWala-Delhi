import * as THREE from 'three/webgpu';
import type { BuiltCar } from './CarModel';

/**
 * Underglow, done the way it looks on a real car: LED tubes tucked under the
 * sills (bright, they bloom a little) and the light they throw on the road, a
 * soft coloured pool shaped like the car's footprint, brightest just outside
 * the sills and fading a metre or so out.
 *
 * The pool is not glued to the body: once a frame it is laid flat on the
 * ground under the car (the plane through the tyres' contact patches), so it
 * stays on the road when the body rolls, pitches or bounces, and it dims and
 * spreads as the car leaves the ground (a jump) until it is gone. It is one
 * additive quad and one merged tube mesh: no lights, no shadow cost.
 */

const DAY = 0.5;
const NIGHT = 1;
/** Set while the garage studio is up: a dark room, so the glow shows at its night level. */
export const glowEnv = { studio: false };

/** Soft footprint glow, cached per rounded car size. */
const texCache = new Map<string, THREE.Texture>();
function poolTexture(w: number, l: number, padX: number, padZ: number) {
  const key = `${w.toFixed(1)}x${l.toFixed(1)}`;
  const hit = texCache.get(key);
  if (hit) return hit;
  const cw = 128, ch = Math.round(128 * ((l + padZ * 2) / (w + padX * 2)));
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = Math.min(512, Math.max(128, ch));
  const g = c.getContext('2d')!;
  const sx = c.width / (w + padX * 2), sz = c.height / (l + padZ * 2);
  const rect = (grow: number, alpha: number, blur: number) => {
    g.filter = `blur(${blur}px)`;
    g.fillStyle = `rgba(255,255,255,${alpha})`;
    const x = (padX - grow) * sx, y = (padZ - grow) * sz, rw = (w + grow * 2) * sx, rh = (l + grow * 2) * sz;
    g.beginPath();
    g.roundRect(x, y, rw, rh, Math.min(rw, rh) * 0.3);
    g.fill();
  };
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  // Wide falloff, then the bright band the tubes put down just outside the sills.
  rect(0.55, 0.35, 14 * (sx / 40));
  rect(0.18, 0.6, 7 * (sx / 40));
  rect(-0.05, 0.5, 4 * (sx / 40));
  g.filter = 'none';
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}

export interface GlowSpec {
  /** Body width and length (m). */
  W: number;
  L: number;
  /** Ground at rest, chassis space. */
  groundY: number;
  /** Height of the sills' underside above the ground (where the tubes hang). */
  sill: number;
  /** Half-length of the side tubes (between the wheel arches) and their z centre. */
  half: number;
  zc?: number;
  /** Inset of the tubes from the body side (m). */
  inset?: number;
  /** Cross tubes behind the bumpers (off for open-wheelers). */
  cross?: boolean;
}

/**
 * Builds the tubes (added to `root`, merged with the body later) and the
 * ground pool (returned: BuiltCar.glow). Call `groundGlow` on the finished car
 * to make the pool follow the road.
 */
export function buildUnderglow(root: THREE.Object3D, color: number, s: GlowSpec): THREE.Mesh {
  const c = new THREE.Color(color);
  // Tubes: HDR colour so the bloom picks them up.
  const tubeMat = new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(3.2), toneMapped: false });
  const zc = s.zc ?? 0, inset = s.inset ?? 0.14, y = s.groundY + Math.max(0.03, s.sill - 0.025);
  const geos: THREE.BufferGeometry[] = [];
  for (const sx of [1, -1]) {
    geos.push(new THREE.CylinderGeometry(0.011, 0.011, s.half * 2, 6, 1).rotateX(Math.PI / 2).translate(sx * (s.W / 2 - inset), y, zc));
  }
  // Short cross tubes behind the front bumper and ahead of the rear one.
  for (const sz of s.cross === false ? [] : [1, -1]) {
    geos.push(new THREE.CylinderGeometry(0.01, 0.01, s.W * 0.55, 6, 1).rotateZ(Math.PI / 2).translate(0, y, sz * (s.L / 2 - 0.32)));
  }
  for (const g of geos) {
    const m = new THREE.Mesh(g, tubeMat);
    m.castShadow = false;
    m.receiveShadow = false;
    root.add(m);
  }
  const padX = 0.9, padZ = 0.8;
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(s.W + padX * 2, s.L + padZ * 2).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: poolTexture(s.W, s.L, padX, padZ), color: c, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: true,
    }),
  );
  pool.position.y = s.groundY + 0.03;
  pool.position.z = zc;
  pool.castShadow = false;
  pool.receiveShadow = false;
  pool.renderOrder = 2;
  pool.name = 'underglow-pool';
  root.add(pool);
  return pool;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _up = new THREE.Vector3(), _fw = new THREE.Vector3(), _x = new THREE.Vector3(), _n = new THREE.Vector3();
const _p = new THREE.Vector3(), _c = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3();
const _pts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/**
 * Lays the car's underglow pool on the ground each frame (once, before its
 * first draw): the plane through the contact patches of the wheels that touch
 * (a wheel whose spring is fully out is in the air), centred under the body
 * and turned with it. Airborne, the pool stays on the last ground it saw and
 * fades and spreads with the height. Night (headlamps on) brings it up.
 */
export function groundGlow(car: BuiltCar, mounts: [number, number, number][], wheelRadius: number, suspRest: number) {
  const pool = car.glow;
  if (!pool) return;
  const mat = pool.material as THREE.MeshBasicMaterial;
  pool.frustumCulled = false;
  pool.matrixAutoUpdate = false;
  const ground = new THREE.Vector3(), normal = new THREE.Vector3(0, 1, 0);
  let haveGround = false, stamp = -1, last = performance.now(), level = DAY, fade = 1;
  const local = pool.position.clone();
  pool.onBeforeRender = (renderer) => {
    const f = (renderer as unknown as THREE.WebGPURenderer).info.frame;
    if (f === stamp) return;
    stamp = f;
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const root = car.root;
    _m.copy(root.matrixWorld);
    _up.setFromMatrixColumn(_m, 1).normalize();
    _fw.setFromMatrixColumn(_m, 2).normalize();
    // Contact patches of the wheels on the ground.
    let n = 0;
    for (let i = 0; i < car.pivots.length && i < 4; i++) {
      const pv = car.pivots[i];
      const susp = mounts[i][1] - pv.position.y;
      if (susp > suspRest - 0.006) continue;
      car.spinners[i].getWorldPosition(_pts[n]).addScaledVector(_up, -wheelRadius);
      n++;
    }
    if (n >= 2) {
      _c.set(0, 0, 0);
      for (let i = 0; i < n; i++) _c.add(_pts[i]);
      _c.multiplyScalar(1 / n);
      if (n === 4) {
        // Normal from the two diagonals (FL-RR, FR-RL).
        _a.subVectors(_pts[0], _pts[3]);
        _b.subVectors(_pts[1], _pts[2]);
        _n.crossVectors(_a, _b).normalize();
        if (_n.dot(_up) < 0) _n.negate();
      } else _n.copy(_up);
      ground.copy(_c);
      normal.lerp(_n, Math.min(1, dt * 12)).normalize();
      haveGround = true;
    }
    // Body centre (at the pool's rest spot) dropped onto the ground plane.
    _p.copy(local).applyMatrix4(_m);
    let h = 0;
    if (haveGround) {
      h = Math.max(0, _p.clone().sub(ground).dot(normal) - (local.y - car.groundY));
      _p.addScaledVector(normal, -_p.clone().sub(ground).dot(normal) + 0.03);
    }
    // In the air: weaker and wider with the height; back on the ground: full.
    const want = n >= 2 ? 1 : Math.max(0, 1 - h / 1.4);
    fade += (want - fade) * Math.min(1, dt * (want > fade ? 10 : 6));
    const night = glowEnv.studio || car.headLamp.emissiveIntensity > 2;
    level += ((night ? NIGHT : DAY) - level) * Math.min(1, dt * 2);
    // (Never hidden outright: an invisible mesh would stop getting this callback.)
    mat.opacity = level * fade;
    // Orientation: ground normal up, the car's heading flattened onto the ground.
    _x.crossVectors(normal, _fw).normalize();
    _fw.crossVectors(_x, normal).normalize();
    _m.makeBasis(_x, normal, _fw);
    _q.setFromRotationMatrix(_m);
    const spread = 1 + Math.min(0.8, h * 0.5);
    _s.set(spread, 1, spread);
    pool.matrixWorld.compose(_p, _q, _s);
  };
}
