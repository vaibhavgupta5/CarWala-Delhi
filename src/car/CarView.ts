import { retire } from '../render/retire';
import * as THREE from 'three/webgpu';
import { float, instancedDynamicBufferAttribute, mix, normalView, positionGeometry, smoothstep, vec3, vec4 } from 'three/tsl';
import { RIDE, S, W, type CarInfo } from '../sim/SimBridge';
import { buildCar, setFinish, type BuiltCar, type CarLook } from '../cars/CarModel';
import { bakedCar, loadCar } from '../cars/baked';
import type { CarDef } from '../cars/catalog';
import { Cabin } from './Cabin';
import type { Blast } from '../game/Blast';
import { RiderFall, type Ray } from '../cars/RiderFall';

const TAU = Math.PI * 2;
/** Exhaust flames: up to two tailpipes, an outer flame and a hot core at each. */
const PIPES = 2;
const FLAMES = PIPES * 2;
/** Nose down, tail up. */
const ACROSS = new THREE.Vector3(1, 0, 0);

/**
 * A flame's shape: a teardrop along local −z (0 at the pipe, 1 at the tip), unit radius at
 * its widest. Normals are kept for the soft edge in the shader.
 */
function flameGeometry() {
  const g = new THREE.CylinderGeometry(1, 1, 1, 10, 6, true);
  g.translate(0, 0.5, 0);
  g.rotateX(-Math.PI / 2);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const t = -pos.getZ(i);
    const r = Math.pow(1 - t, 0.8) * (0.7 + 1.2 * t);
    pos.setXY(i, pos.getX(i) * r, pos.getY(i) * r);
  }
  g.computeVertexNormals();
  return g;
}

/** Shortest-path interpolation for angles wrapped to [0, 2π). */
function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return a + d * t;
}

/**
 * The player's car: procedural body for the chosen model and look, posed by
 * interpolating the last two sim steps. Handles lamps, headlight beams,
 * dents from impacts and exhaust/damage smoke.
 */
export class CarView {
  readonly root = new THREE.Group();
  /** Interpolated world pose, reused every frame (read by the camera). */
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  car!: BuiltCar;
  /** The close-up cabin of the driver's-seat view. */
  readonly cabin = new Cabin();
  private info!: CarInfo;
  private qa = new THREE.Quaternion();
  private qb = new THREE.Quaternion();
  private beams: THREE.SpotLight[] = [];
  /** Where exhaust and damage smoke goes: soft sprites shared with the guns and blasts (the game sets it; none on the test track). */
  puff: Blast['puff'] | null = null;
  private smokeTimer = 0;
  private tmpM = new THREE.Matrix4();
  private tmpV = new THREE.Vector3();
  /** The car's mechanical damage 0..1 (set by the game every frame; drives the bonnet smoke). */
  damage = 0;
  /** In water: how far below the (flat) ground it stands (m), and how much further the nose (slope). Set by Wading. */
  sink = 0;
  dip = 0;
  /** EVs have no exhaust. */
  private electric = false;
  /** Motorcycle: its rider comes off in a hard crash (the lean itself is in the sim's pose). */
  private fall: RiderFall | null = null;
  private vel = new THREE.Vector3();
  /** Finds the ground and walls for the thrown rider (set by the game). */
  ray?: Ray;
  private blob: THREE.Mesh | null = null;
  // Nitro flames and backfire pops: one instanced, additive mesh on the car (one draw call,
  // compiled with the scene at start, so the first boost doesn't stall on a shader).
  private flame: THREE.InstancedMesh;
  /** Per flame: (heat 0 = nitro blue … 1 = orange backfire, brightness). */
  private flameAttr = new THREE.InstancedBufferAttribute(new Float32Array(FLAMES * 2), 2);
  private pipes = [new THREE.Vector3(), new THREE.Vector3()];
  private nPipes = 0;
  /** 0..1, how hard the nitro is burning. */
  boost = 0;
  private wasNitro = false;
  private pops = 0;
  private popWait = 0;
  private popFlash = 0;
  private popCool = 0;
  private lastThrottle = 0;
  private tmpQ = new THREE.Quaternion();
  private tmpE = new THREE.Euler();
  private tmpS = new THREE.Vector3();

  constructor(private scene: THREE.Scene) {
    // Two headlight beams; only lit at night or in bad weather.
    for (let i = 0; i < 2; i++) {
      const l = new THREE.SpotLight(0xfff2dd, 0, 70, 0.42, 0.55, 1.4);
      l.castShadow = false;
      this.root.add(l, l.target);
      this.beams.push(l);
    }
    // Flame colour along its length: a white-blue core at the pipe, blue, then orange tips that
    // fade out; backfires run yellow to orange. Edges facing away from the camera fade, so
    // it reads as a glow, not a solid cone. Far brighter than white, so the bloom spills over the car.
    const geo = flameGeometry();
    this.flameAttr.setUsage(THREE.DynamicDrawUsage);
    const f = instancedDynamicBufferAttribute(this.flameAttr, 'vec2') as unknown as THREE.Node<'vec2'> & { x: THREE.Node<'float'>; y: THREE.Node<'float'> };
    // positionGeometry: the mesh's own coordinates, before the instance transform.
    const t = positionGeometry.z.negate().clamp(0, 1);
    const blue = mix(mix(vec3(3.4, 4.2, 9), vec3(0.5, 1.7, 8.5), smoothstep(0, 0.3, t)), vec3(6, 1.7, 0.3), smoothstep(0.45, 0.9, t));
    const fire = mix(vec3(7.5, 5, 1.8), vec3(5.5, 1.1, 0.1), smoothstep(0.1, 0.75, t));
    const edge = normalView.z.abs().pow(1.5);
    const fade = float(1).sub(smoothstep(0.45, 1, t));
    const fm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
    fm.colorNode = vec4(mix(blue, fire, f.x).mul(fade).mul(edge).mul(f.y), 1);
    this.flame = new THREE.InstancedMesh(geo, fm, FLAMES);
    this.flame.frustumCulled = false;
    this.flame.castShadow = this.flame.receiveShadow = false;
    this.flame.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Hidden (zero scale) but drawn until the first update, so compileAsync builds its pipeline.
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < FLAMES; i++) this.flame.setMatrixAt(i, zero);
    this.root.add(this.flame);
    this.root.add(this.cabin.root);
  }

  /** Where the driver's eyes are; null while he isn't in his seat (off the bike, or the full model still loading). */
  get seat() {
    return this.car?.rider && !this.car.rider.visible ? null : this.cabin.place;
  }

  private wants = '';

  /** (Re)builds the body for a car model and look. */
  build(def: CarDef, look: CarLook, info: CarInfo) {
    this.info = info;
    this.cabin.detach();
    if (this.car) {
      this.root.remove(this.car.root);
      retire(this.car.root);
    }
    this.car = buildCar(def, look, info.wheelMounts, info.wheelRadius, info.suspRest);
    // The full model may still be on its way: the coarse one stands in until it lands.
    this.wants = def.id;
    if (!def.model && !bakedCar(def.id)) loadCar(def.id).then((b) => b && this.wants === def.id && this.build(def, look, info), () => {});
    this.electric = def.id === 'bijli';
    if (this.car.rider) this.fall ??= new RiderFall(this.scene);
    this.fall?.hide();
    this.vel.set(0, 0, 0);
    this.blob = (this.car.root.getObjectByName('contact-shadow') as THREE.Mesh | undefined) ?? null;
    // Tailpipes: the model reports one; muscle and super cars have a mirrored pair.
    const ex = this.car.exhaust;
    this.nPipes = this.electric ? 0 : (def.style === 'muscle' || def.style === 'super') && Math.abs(ex.x) > 0.05 ? 2 : 1;
    this.pipes[0].copy(ex);
    this.pipes[1].set(-ex.x, ex.y, ex.z);
    this.boost = this.pops = this.popFlash = 0;
    this.root.add(this.car.root);
    this.cabin.fit(def, this.car);
    if (!this.cabin.root.parent) this.root.add(this.cabin.root);
    this.car.headPos.forEach((p, i) => {
      this.beams[i].position.copy(p);
      this.beams[i].target.position.set(p.x * 0.6, p.y - 1.2, p.z + 14);
    });
    this.damage = 0;
  }

  /** The built body (wheels, lamps), without the headlight beams. */
  get body() {
    return this.car.root;
  }

  /** Paint-only changes don't need a rebuild. */
  repaint(color: number, finish: CarLook['finish']) {
    this.car.paint.color.setHex(color);
    setFinish(this.car.paint, finish);
  }

  /**
   * Pushes the body in around a point (chassis space) on impact.
   * `strength` is the collision Δv in m/s.
   */
  dent(local: THREE.Vector3, strength: number) {
    dentBody(this.car, local, strength);
  }

  private blink = 0;
  private brakeGlow = 0;

  update(prev: Float32Array, curr: Float32Array, alpha: number, dt: number, lights: { night: boolean; braking: boolean; reversing?: boolean; indicate?: number; hazard?: boolean; nitro?: boolean }) {
    const p = S.pos;
    this.position.set(
      prev[p] + (curr[p] - prev[p]) * alpha,
      prev[p + 1] + (curr[p + 1] - prev[p + 1]) * alpha,
      prev[p + 2] + (curr[p + 2] - prev[p + 2]) * alpha,
    );
    const q = S.quat;
    this.qa.set(prev[q], prev[q + 1], prev[q + 2], prev[q + 3]);
    this.qb.set(curr[q], curr[q + 1], curr[q + 2], curr[q + 3]);
    this.quaternion.slerpQuaternions(this.qa, this.qb, alpha);
    if (this.sink !== 0) {
      this.position.y -= this.sink;
      this.quaternion.multiply(this.qa.setFromAxisAngle(ACROSS, this.dip));
    }
    this.root.position.copy(this.position);
    this.root.quaternion.copy(this.quaternion);

    const steer = prev[S.steer] + (curr[S.steer] - prev[S.steer]) * alpha;
    const c = this.car;
    if (c.rider || this.blob) this.updateRide(prev, curr, dt);
    for (let i = 0; i < 4; i++) {
      const b = S.wheels + i * S.wheelStride;
      const susp = prev[b + W.susp] + (curr[b + W.susp] - prev[b + W.susp]) * alpha;
      const pivot = c.pivots[i];
      pivot.position.y = this.info.wheelMounts[i][1] - susp;
      pivot.rotation.y = i < 2 ? steer : 0;
      c.spinners[i].rotation.x = lerpAngle(prev[b + W.spin], curr[b + W.spin], alpha);
    }

    c.headLamp.emissiveIntensity = lights.night ? 6 : 0.4;
    // Brake lamps come up in a few hundredths of a second (bulbs) and fade a touch slower.
    this.brakeGlow += ((lights.braking ? 1 : 0) - this.brakeGlow) * Math.min(1, dt * (lights.braking ? 40 : 18));
    const tail = lights.night ? 2.5 : 0.25;
    c.tailLamp.emissiveIntensity = tail + (8 - tail) * this.brakeGlow;
    if (c.stopLamp) c.stopLamp.emissiveIntensity = 9 * this.brakeGlow;
    if (c.reverseLamp) c.reverseLamp.emissiveIntensity = lights.reversing ? 5 : 0;
    // Indicators: ~85 flashes a minute, the filament glowing up and dying away rather than snapping.
    this.blink += dt * 1.42;
    const ph = this.blink % 1;
    const on = ph < 0.5 ? Math.min(1, ph * 14) : Math.max(0, 1 - (ph - 0.5) * 10);
    const ind = lights.indicate ?? 0;
    if (c.indL) c.indL.emissiveIntensity = 0.2 + ((lights.hazard || ind > 0) ? on * 7 : 0);
    if (c.indR) c.indR.emissiveIntensity = 0.2 + ((lights.hazard || ind < 0) ? on * 7 : 0);
    for (const l of this.beams) l.intensity = lights.night ? 60 : 0;

    this.updateSmoke(dt, curr);
    this.updateFlames(dt, curr, !!lights.nitro);
  }

  /** Two- and three-wheelers: the rider thrown off and back on, and the contact shadow on the road. */
  private updateRide(prev: Float32Array, curr: Float32Array, dt: number) {
    const c = this.car, fall = this.fall, down = curr[RIDE.down];
    // The soft patch of shadow lies flat under the body: gone once it leans away from the road.
    if (this.blob) {
      const k = 1 - Math.min(1, Math.abs(curr[RIDE.lean]) / 0.2);
      this.blob.visible = k > 0.02 && down === 0;
      (this.blob.material as THREE.Material).opacity = k;
    }
    if (!c.rider || !fall) return;
    if (down === 1 && c.rider.visible) {
      const seat = this.tmpV.set(0, c.groundY + 1.05, -0.1).applyQuaternion(this.quaternion).add(this.position);
      fall.launch(seat, this.quaternion, this.vel);
      c.rider.visible = false;
    } else if (down !== 1 && !c.rider.visible) {
      c.rider.visible = true;
      fall.hide();
    }
    fall.update(dt, this.ray);
    // The speed he comes off with is the one before the crash.
    if (down === 0) {
      const p = S.pos, hz = 120;
      this.vel.set((curr[p] - prev[p]) * hz, 0, (curr[p + 2] - prev[p + 2]) * hz);
    }
  }

  /**
   * Nitro: a flickering blue flame with orange tips at each tailpipe, stretching with speed.
   * Letting go of the nitro, or snapping off the throttle high in the revs, pops a few
   * orange backfires.
   */
  private updateFlames(dt: number, s: Float32Array, nitro: boolean) {
    // The posing call before the first frame (dt 0) leaves the flames drawn, at zero size, for
    // the start-up shader compile.
    if (dt <= 0) return;
    const on = nitro && this.nPipes > 0;
    this.boost += ((on ? 1 : 0) - this.boost) * Math.min(1, dt * (on ? 14 : 7));
    const thr = s[S.throttle];
    this.popCool -= dt;
    if (this.nPipes > 0 && this.popCool <= 0) {
      const released = this.wasNitro && !nitro;
      const lift = this.lastThrottle > 0.8 && thr < 0.2 && s[S.rpm] > 5200;
      if (released || lift) {
        this.pops = released ? 2 + Math.floor(Math.random() * 3) : 1 + Math.floor(Math.random() * 2);
        this.popWait = 0.04;
        this.popCool = 0.7;
      }
    }
    this.wasNitro = nitro;
    this.lastThrottle = thr;
    if (this.pops > 0 && (this.popWait -= dt) <= 0) {
      this.pops--;
      this.popFlash = 1;
      this.popWait = 0.06 + Math.random() * 0.1;
    }
    this.popFlash = Math.max(0, this.popFlash - dt * 16);

    const active = this.boost > 0.01 || this.popFlash > 0;
    this.flame.visible = active;
    if (!active) return;
    const m = this.tmpM, q = this.tmpQ, sc = this.tmpS, a = this.flameAttr.array as Float32Array;
    const stretch = 1 + Math.min(Math.abs(s[S.speed]) / 60, 1) * 0.35;
    const pop = this.popFlash > this.boost;
    for (let i = 0; i < FLAMES; i++) {
      const pipe = i >> 1, core = (i & 1) === 1;
      if (pipe >= this.nPipes) {
        m.makeScale(0, 0, 0);
        this.flame.setMatrixAt(i, m);
        continue;
      }
      // Every frame a slightly different length, width and aim: the flicker.
      const jit = 0.8 + Math.random() * 0.4;
      let len: number, rad: number;
      if (pop) {
        len = (core ? 0.18 : 0.42) * (0.6 + this.popFlash * 0.6) * jit;
        rad = (core ? 0.06 : 0.12) * (0.7 + this.popFlash * 0.4);
        a[i * 2] = 1;
        a[i * 2 + 1] = (core ? 1.2 : 0.9) * this.popFlash;
      } else {
        len = (core ? 0.26 : 0.75) * stretch * jit * this.boost;
        rad = (core ? 0.04 : 0.075) * (0.9 + Math.random() * 0.2) * Math.sqrt(this.boost);
        a[i * 2] = 0;
        a[i * 2 + 1] = (core ? 1.3 : 0.85) * (0.85 + Math.random() * 0.3);
      }
      this.tmpE.set((Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08, 0);
      q.setFromEuler(this.tmpE);
      m.compose(this.pipes[pipe], q, sc.set(rad, rad, len));
      this.flame.setMatrixAt(i, m);
    }
    this.flame.instanceMatrix.needsUpdate = true;
    this.flameAttr.needsUpdate = true;
  }

  /** The world's origin moved by (dx, dz) (the car drove into the next map). */
  shift(dx: number, dz: number) {
    this.position.x += dx;
    this.position.z += dz;
    this.fall?.shift(dx, dz);
  }

  /**
   * A faint wisp of exhaust when revved hard (modern petrol cars don't smoke), and smoke from under the
   * bonnet once the car is hurt: thin and pale from half damage, a steady grey plume past 70% (when the
   * repair prompt comes up), darker and thicker the worse it gets and on the gas.
   */
  private updateSmoke(dt: number, s: Float32Array) {
    if (!this.puff) return;
    const load = Math.max(0, s[S.throttle]), speed = Math.abs(s[S.speed]), D = this.damage;
    const rev = !this.electric && load > 0.8 && s[S.rpm] > 5500 ? 1.2 : 0;
    // 0 at half damage, 1 for a wreck.
    const hurt = Math.max(0, (D - 0.5) * 2);
    // (More of them at speed, so they still join up into one trail.)
    this.smokeTimer += dt * ((hurt > 0 ? (3 + 8 * hurt) * (0.8 + 0.4 * load) * (1 + speed / 9) : 0) + rev);
    const v = this.tmpV.set(0, 0, 1).applyQuaternion(this.quaternion).multiplyScalar(s[S.speed]), vx = v.x, vz = v.z;
    const r = (k: number) => (Math.random() - 0.5) * k;
    while (this.smokeTimer > 1) {
      this.smokeTimer -= 1;
      if (hurt > 0 && (rev === 0 || Math.random() < 0.85)) {
        // Out of the gaps round the bonnet, swept back over the car.
        const p = this.tmpV.set(r(0.9), this.car.groundY + 0.85, 1.15 + r(0.5)).applyQuaternion(this.quaternion).add(this.position);
        // Light and dark puffs together, so it billows instead of hanging there as one grey patch.
        const g = Math.max(0.03, 0.46 - 0.34 * hurt + r(0.3 - 0.08 * hurt));
        this.puff(p.x, p.y, p.z, vx * 0.7 + r(0.7), 0.9 + Math.random() * 0.8, vz * 0.7 + r(0.7), 1.2 + hurt + Math.random() * 0.6,
          0.22 + 0.12 * hurt, 0.9 + 0.9 * hurt + Math.random() * 0.7, g, g * 0.99, g * 0.97, 0.2 + 0.32 * hurt, 1.3, 0.8);
      } else {
        const p = this.tmpV.copy(this.car.exhaust).applyQuaternion(this.quaternion).add(this.position);
        this.puff(p.x, p.y, p.z, vx * 0.5 + r(0.2), 0.15, vz * 0.5 + r(0.2), 0.6, 0.08, 0.4, 0.5, 0.5, 0.5, 0.12, 2, 0.3);
      }
    }
  }
}

/** Crumples a car's panels round a point (chassis space, +z forward): the player's car and race rivals. */
export function dentBody(car: BuiltCar, local: THREE.Vector3, strength: number) {
  const amt = Math.min(0.15, strength * 0.0115);
  if (amt < 0.01) return;
  const radius = 0.5 + Math.min(0.6, strength * 0.05);
  // Sheet metal folds along sharp lines. The pattern depends only on where a point is, so
  // neighbouring parts (paint, lamps, gaps) stay joined; each hit shifts it.
  const h = local.x * 5 + local.z * 3 + strength;
  const fold = (x: number, y: number, z: number) =>
    0.35 + 0.75 * Math.abs(Math.sin(x * 7 + z * 6.3 + y * 4 + h)) + 0.55 * Math.abs(Math.sin(z * 9.1 - y * 11 + x * 3.7 - h * 1.7));
  for (const m of car.dentable) {
    const geo = m.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute, nor = geo.getAttribute('normal') as THREE.BufferAttribute;
    // Mesh space = chassis space shifted by the body's ground offset.
    const lx = local.x, ly = local.y - car.groundY, lz = local.z;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const dx = x - lx, dy = (y - ly) * 1.4, dz = z - lz, d = Math.hypot(dx, dy, dz);
      if (d > radius) continue;
      const k = 1 - d / radius, w = fold(x, y, z), f = k * k * amt * w;
      // Push towards the car's centre line and slightly down: crumple.
      const l = Math.hypot(x, z * 0.6) || 1, px = -x / l, py = -0.3, pz = (-z * 0.6) / l;
      pos.setXYZ(i, x + px * f, y + py * f, z + pz * f);
      // Tilt the normal by the slope of the dent (the panels keep their exact shading elsewhere).
      const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i), g = px * nx + py * ny + pz * nz;
      const s = ((2 * k * amt * w) / radius / (d || 1)) * g * 1.6, c = ((k * k * amt) / 0.02) * g, e = 0.02;
      const ax = nx + dx * s - (fold(x + e, y, z) - w) * c, ay = ny + dy * 1.4 * s - (fold(x, y + e, z) - w) * c, az = nz + dz * s - (fold(x, y, z + e) - w) * c, q = Math.hypot(ax, ay, az) || 1;
      nor.setXYZ(i, ax / q, ay / q, az / q);
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }
}
