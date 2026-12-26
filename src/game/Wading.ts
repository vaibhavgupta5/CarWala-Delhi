import * as THREE from 'three/webgpu';
import { ShapeUtils, Vector2 } from 'three/webgpu';
import { WaterAudio } from '../audio/WaterAudio';
import { carById, type CarDef } from '../cars/catalog';
import { Shore, applyWaterNodes } from '../env/Water';
import { WaterMap } from '../env/WaterMap';
import { WaterSim, type Hull } from '../env/WaterSim';
import { Splash, Spray } from '../render/Splash';
import { S } from '../sim/SimBridge';
import type { Game } from './Game';
import { SIM_HZ } from './Game';
import { wade, waterForce } from './wade';

const STEP = 1 / SIM_HZ;
/** Rings waiting for a drop to land. */
const RINGS = 40;

/**
 * The player's car (and whatever else gets wet) in the lakes, the river and the pools: how deep it stands, the
 * drag, lift and lost grip that come with it, the ripples and spray it makes, and the sound.
 *
 * The ground is flat everywhere, water included. A car in water is therefore drawn lower than the physics have
 * it, by the depth of the bed under it: the flat sheet hides what is under water, and nothing of the map
 * has to move.
 */
export class Wading {
  map: WaterMap | null = null;
  readonly splash = new Splash();
  readonly sim: WaterSim;
  readonly audio: WaterAudio;
  /** Water under the front and rear axles (m), and the average as a share of a deep ford (0..1). */
  front = 0;
  rear = 0;
  deep = 0;
  private shore: Shore | null = null;
  private hull: Hull = { x: 0, z: 0, yaw: 0, hw: 0.8, hl: 1.9, depth: 0 };
  private def!: CarDef;
  private w = { sd: 0, kind: 0 };
  private vel = { x: 0, y: 0, z: 0 };
  private force = { x: 0, z: 0, front: 0, rear: 0 };
  private bob = 0;
  private owed = 0;
  private wheelT = 0;
  private idleT = 0;
  private fishT = 2;
  private rainT = 0;
  private otherT = 0;
  private flip = 1;
  private wetFor = 0;
  private fell = 0;
  private slapT = 0;
  // A ring for some of the drops, when each comes down: time left, x, z, strength.
  private rings = new Float32Array(RINGS * 4);
  private ringAt = 0;
  private ringsLeft = 0;
  private sky = new THREE.Color();
  private sunCol = new THREE.Color();
  private lamp = new THREE.Vector3();
  private lampDir = new THREE.Vector3();

  constructor(private g: Game) {
    this.sim = new WaterSim(g.r.renderer);
    this.audio = new WaterAudio(g.audio);
    g.scene.add(this.sim.sheet, this.splash.mesh);
    g.skid.water = (x, z) => (this.deep > 0 ? this.map!.depth(x, z) : 0);
    g.hooks.frame.push((dt) => this.update(g.frozen ? 0 : dt));
    g.hooks.step.push(() => this.step());
    // Behind the title screen: the outlines take a few hundredths of a second to sort.
    const build = () => {
      this.map = new WaterMap(g.graph);
      this.shore = new Shore(this.map);
      this.rivers();
      this.sim.warm();
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(build, { timeout: 5000 });
    else setTimeout(build, 1500);
  }

  /** Stretches of the river whose middle lies past the city's edge are in no street tile: their water is made here. */
  private rivers() {
    const inCity = (x: number, z: number) => this.g.world.rects.some((r) => x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]);
    const pos: number[] = [];
    for (const b of this.map!.bodies) {
      if (b.area < 2000 || inCity(b.x, b.z)) continue;
      const ring = Array.from({ length: b.pts.length / 2 }, (_, i) => new Vector2(b.pts[i * 2], b.pts[i * 2 + 1]));
      for (const t of ShapeUtils.triangulateShape(ring, [])) {
        const [p, q, r] = t.map((i) => ring[i]), up = (q.y - p.y) * (r.x - p.x) - (q.x - p.x) * (r.y - p.y) > 0;
        for (const v of up ? [p, q, r] : [p, r, q]) pos.push(v.x, 0.02, v.y);
      }
    }
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry(), mat = new THREE.MeshStandardMaterial();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    applyWaterNodes(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'rivers';
    mesh.receiveShadow = true;
    this.g.scene.add(mesh);
  }

  /** How far a car at (x, z) stands below the flat ground the game has it on. */
  sink(x: number, z: number) {
    return this.map?.wide(x, z) ? this.map.depth(x, z) : 0;
  }

  /** Before each step of the physics. */
  private step() {
    if (this.deep <= 0 || this.g.paused) return;
    const sim = this.g.sim, s = sim.curr, v = sim.carVelocity(this.vel), f = this.force;
    this.bob += STEP;
    const mass = sim.getParam(this.massAt()) || 1100;
    waterForce(wade(this.def), this.front, this.rear, v.x, v.z, this.bob, f);
    const x = s[S.pos], y = s[S.pos + 1], z = s[S.pos + 2], sy = Math.sin(this.g.carYaw), cy = Math.cos(this.g.carYaw);
    const arm = this.def.wheelbase * 0.5, k = mass * STEP;
    sim.applyCarImpulse(f.x * k * 0.5, f.front * k, f.z * k * 0.5, x + sy * arm, y, z + cy * arm);
    sim.applyCarImpulse(f.x * k * 0.5, f.rear * k, f.z * k * 0.5, x - sy * arm, y, z - cy * arm);
  }
  private massIx = -1;
  private massAt() {
    return this.massIx < 0 ? (this.massIx = this.g.sim.paramIndex('mass')) : this.massIx;
  }

  private update(dt: number) {
    const g = this.g, map = this.map;
    if (!map || dt <= 0) return;
    const s = g.sim.curr, x = s[S.pos], z = s[S.pos + 2], home = !g.indoors && map.wide(x, z);
    if (home) this.shore!.update(x, z);
    this.def = carById(g.save.data.current);
    const def = this.def, sy = Math.sin(g.carYaw), cy = Math.cos(g.carYaw), arm = def.wheelbase * 0.5;
    // On a bridge, a ramp or in the air the water is somewhere below.
    const under = s[S.pos + 1] + (g.car.car?.groundY ?? -0.45), over = 1 - THREE.MathUtils.smoothstep(under, 0.12, 0.5);
    const f0 = this.front, r0 = this.rear;
    this.front = home && over > 0 ? map.depth(x + sy * arm, z + cy * arm) * over : 0;
    this.rear = home && over > 0 ? map.depth(x - sy * arm, z - cy * arm) * over : 0;
    const depth = (this.front + this.rear) / 2;
    this.deep = Math.min(1, depth / 0.55);
    g.soak = Math.min(1, depth * 2.2);
    // Lower on screen, nose down on the way in; from the driver's seat only so far that the floor stays dry.
    const car = g.car, most = g.rig.inside ? 0.13 : 9, ease = 1 - Math.exp(-dt * 10), a = Math.min(most, this.front), b = Math.min(most, this.rear);
    const float = def.style === 'bike' || def.armour ? 0 : 0.05 * this.deep;
    car.sink += ((a + b) / 2 - float - car.sink) * ease;
    if (Math.abs(car.sink) < 1e-4) car.sink = 0;
    car.dip += ((a - b) / def.wheelbase + Math.sin(this.bob * 2.3) * 0.006 * this.deep - car.dip) * ease;
    if (!car.sink) car.dip = 0;

    const v = g.sim.carVelocity(this.vel), sp = Math.hypot(v.x, v.z);
    this.audio.update(this.deep, sp, s[S.rpm] / (def.params.redline ?? 7000));
    if (!home) this.fishT = 2;
    const hull = this.hull;
    hull.x = x;
    hull.z = z;
    hull.yaw = g.carYaw;
    hull.hw = def.width / 2;
    hull.hl = def.length / 2;
    hull.depth = Math.min(1, depth / 0.4);
    if (depth > 0) {
      this.wetFor = 5;
      this.drive(dt, x, z, sp, v, Math.max(0, this.front - f0), Math.max(0, this.rear - r0));
    } else if (this.wetFor > 0) this.drip(dt, x, z);
    if (over <= 0) this.fell = Math.min(0, v.y);
    if (home) this.others(dt, x, z);
    this.land(dt);
    const churn = this.deep * THREE.MathUtils.smoothstep(sp, 1.5, 8) * 0.06;
    this.sim.update(dt, hull, churn);

    // The light on the spray.
    const e = g.env, day = 1 - e.night;
    if (this.splash.live) {
      this.sky.copy(e.fog.color).multiplyScalar(1.05 + 0.35 * day).addScalar(0.03);
      this.sky.r += 0.085 * e.night;
      this.sky.g += 0.075 * e.night;
      this.sky.b += 0.07 * e.night;
      this.sunCol.copy(e.sun.color).multiplyScalar(e.sun.intensity * 0.2 * (1 - 0.7 * e.night));
      this.lampDir.set(sy, -0.03, cy);
      this.lamp.set(x + sy * hull.hl * 0.8, 0.5, z + cy * hull.hl * 0.8);
    }
    this.splash.update(dt, this.sky, this.sunCol, e.sunDir, this.lamp, this.lampDir, e.lampsOn ? 1 : 0);
  }

  /** Bow sheets, wheel spray, ripples and the splash on the way in. */
  private drive(dt: number, x: number, z: number, sp: number, v: { x: number; y: number; z: number }, inF: number, inR: number) {
    const def = this.def, sim = this.sim, fx = this.splash, sy = Math.sin(this.g.carYaw), cy = Math.cos(this.g.carYaw);
    const hw = def.width / 2, back = v.x * sy + v.z * cy < 0 ? -1 : 1, arm = def.wheelbase * 0.5 * back;
    const ux = sp > 0.1 ? v.x / sp : sy, uz = sp > 0.1 ? v.z / sp : cy;
    // The end that leads.
    const lead = back > 0 ? this.front : this.rear, trail = back > 0 ? this.rear : this.front, inLead = back > 0 ? inF : inR;
    const dp = Math.min(1, lead / 0.3), size = def.style === 'bike' ? 0.6 : Math.min(1.35, def.width / 1.6);
    // A body hitting the water: thrown out to both sides, higher the faster.
    let burst = 0;
    if (sp > 2.5 && inLead > 0) burst = Math.min(110, inLead * sp * 60);
    if (this.fell < -1.5) {
      burst = 70;
      sim.drop(x, z, 1.6, -0.35, true);
      this.audio.splash(Math.min(1, -this.fell / 8));
    }
    this.fell = 0;
    this.slapT -= dt;
    if (burst > 5 && this.slapT <= 0) {
      this.slapT = 0.5;
      this.audio.splash(Math.min(1, sp / 17));
      sim.drop(x + sy * arm, z + cy * arm, 1.1, 0.05 + Math.min(0.2, sp * 0.012), true);
    }
    const steady = sp > 1.6 ? Math.min(420, 44 * (sp - 1.6) ** 1.15) * dp * size : 0;
    this.owed = Math.min(200, this.owed + steady * dt + burst * size);
    const quick = Math.min(1, sp / 14);
    while (this.owed >= 1) {
      this.owed--;
      const side = Math.random() < 0.5 ? -1 : 1, rx = cy * side, rz = -sy * side, q = Math.random(), late = Math.random();
      if (q < 0.62) {
        // The bow: a sheet folding out from in front of each leading wheel.
        const at = arm + back * (0.55 - late * 0.9), out = hw * (0.75 + Math.random() * 0.3), k = 0.55 + Math.random() * 0.55;
        const lift = (0.7 + sp * 0.2) * k, wide = (0.9 + sp * 0.3) * k, on = sp * (0.25 + Math.random() * 0.3);
        this.throw(q < 0.24 ? Spray.Sheet : Spray.Drops, x + sy * at + rx * out, 0.03 + Math.random() * 0.12, z + cy * at + rz * out,
          ux * on + rx * wide, Math.min(5.2, lift), uz * on + rz * wide, 0.45 + quick * 0.45 + Math.random() * 0.25, (0.16 + quick * 0.24 + Math.random() ** 2 * 0.34) * size, 1.2 + quick * 1.1);
      } else if (q < 0.85 && trail > 0.03) {
        // Off the trailing wheels, up and back.
        const at = -arm - back * 0.35, k = 0.5 + Math.random() * 0.6;
        this.throw(q < 0.68 ? Spray.Sheet : Spray.Drops, x + sy * at + rx * hw * 0.8, 0.06, z + cy * at + rz * hw * 0.8,
          ux * sp * 0.2 + rx * (0.3 + sp * 0.08) * k, (0.6 + sp * 0.21) * k, uz * sp * 0.2 + rz * (0.3 + sp * 0.08) * k, 0.4 + quick * 0.4 + Math.random() * 0.2, (0.12 + quick * 0.2 + Math.random() * 0.12) * size, 1.5);
      } else if (sp > 4)
        fx.add(Spray.Mist, x - ux * hw + rx * hw * 1.1, 0.35 + Math.random() * 0.3, z - uz * hw + rz * hw * 1.1, ux * sp * 0.4 + rx * (0.5 + sp * 0.08), 0.5 + sp * 0.07, uz * sp * 0.4 + rz * (0.5 + sp * 0.08),
          0.7 + Math.random() * 0.6, (0.6 + quick * 0.7) * size, 1.6);
    }
    // Each wheel stirs; a car standing still trembles with its engine, and the water shows it.
    if (sp > 0.35 && (this.wheelT -= dt) <= 0) {
      this.wheelT = 0.06;
      this.flip = -this.flip;
      const amp = 0.006 + Math.min(0.03, sp * 0.0045);
      for (let i = 0; i < 4; i++) {
        const l = i & 1 ? hw * 0.8 : -hw * 0.8, o = i < 2 ? arm : -arm;
        sim.drop(x + sy * o + cy * l, z + cy * o - sy * l, 0.36, amp * this.flip * (i & 1 ? 1 : -1), sp > 2.2 && i > 1);
      }
    } else if (sp <= 0.35 && (this.idleT -= dt) <= 0) {
      this.idleT = 0.3 + Math.random() * 0.5;
      const l = (Math.random() < 0.5 ? -1 : 1) * hw * 1.05, o = (Math.random() * 2 - 1) * arm;
      sim.drop(x + sy * o + cy * l, z + cy * o - sy * l, 0.5, 0.07 + Math.random() * 0.05);
    }
  }

  /** One sprite, and for one in five of them a ring where it comes down. */
  private throw(kind: 0 | 1, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, spread: number) {
    this.splash.add(kind, x, y, z, vx, vy, vz, life, size, spread);
    if (Math.random() < 0.2) {
      const t = vy / 4.9, k = t * 0.8;
      this.ring(t, x + vx * k, z + vz * k, 0.02 + size * 0.045);
    }
  }

  private ring(t: number, x: number, z: number, up: number) {
    const i = this.ringAt * 4, r = this.rings;
    this.ringAt = (this.ringAt + 1) % RINGS;
    if (r[i] <= 0) this.ringsLeft++;
    r[i] = Math.max(0.01, t);
    r[i + 1] = x;
    r[i + 2] = z;
    r[i + 3] = up;
  }

  private land(dt: number) {
    if (!this.ringsLeft) return;
    const r = this.rings;
    for (let i = 0; i < RINGS * 4; i += 4) {
      if (r[i] <= 0 || (r[i] -= dt) > 0) continue;
      this.ringsLeft--;
      if (this.map!.depth(r[i + 1], r[i + 2]) > 0) this.sim.drop(r[i + 1], r[i + 2], 0.3, -r[i + 3]);
    }
  }

  /** Out of the water again: it runs off the sills for a few seconds. */
  private drip(dt: number, x: number, z: number) {
    this.wetFor -= dt;
    this.owed = Math.min(3, this.owed + dt * 26 * (this.wetFor / 5));
    const sy = Math.sin(this.g.carYaw), cy = Math.cos(this.g.carYaw), hw = this.def.width / 2;
    while (this.owed >= 1) {
      this.owed--;
      const l = (Math.random() < 0.5 ? -1 : 1) * hw * 0.95, o = (Math.random() - 0.5) * this.def.length * 0.85;
      this.splash.add(Spray.Drops, x + sy * o + cy * l, 0.32, z + cy * o - sy * l, this.vel.x * 0.8, -0.2, this.vel.z * 0.8, 0.24, 0.16, 0.4);
    }
  }

  /** Rain, fish and insects, and anyone else in the water near the car. */
  private others(dt: number, x: number, z: number) {
    if (this.map!.at(x, z, this.w).sd < -11) return;
    const sim = this.sim, map = this.map!, rain = this.g.env.rain;
    if (rain > 0.05 && (this.rainT -= dt) <= 0) {
      this.rainT = 0.05 / rain;
      this.speck(x, z, 14, 0.26, -0.012 - Math.random() * 0.01);
    }
    if ((this.fishT -= dt) <= 0) {
      this.fishT = 1.2 + Math.random() * 3.5;
      this.speck(x, z, 16, 0.4, -0.06 - Math.random() * 0.05);
    }
    if ((this.otherT -= dt) > 0) return;
    this.otherT = 0.09;
    this.flip = -this.flip;
    let left = 10;
    for (const a of this.g.traffic.agents) {
      if (left <= 0) break;
      if (Math.abs(a.x - x) > 20 || Math.abs(a.z - z) > 20 || a.y > 0.5 || (a.speed < 0.3 && a.knock <= 0) || map.depth(a.x, a.z) < 0.03) continue;
      sim.drop(a.x, a.z, Math.max(0.4, a.half[0]), 0.035 * this.flip, a.speed > 2.5);
      left--;
    }
    for (const p of this.g.crowd.peds) {
      if (left <= 0) break;
      if (Math.abs(p.x - x) > 18 || Math.abs(p.z - z) > 18 || p.y > 0.5 || p.idle > 0 || map.depth(p.x, p.z) < 0.03) continue;
      sim.drop(p.x, p.z, 0.3, 0.02 * this.flip);
      left--;
    }
  }

  private speck(x: number, z: number, reach: number, r: number, up: number) {
    const a = Math.random() * 6.283, d = 2 + Math.sqrt(Math.random()) * reach, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    if (this.map!.depth(px, pz) > 0.12) this.sim.drop(px, pz, r, up);
  }

  /** A round or a blast at (x, y, z): `power` 0..1. True if it struck water, which takes the place of dust and scorch marks. */
  struck(x: number, y: number, z: number, power: number) {
    const map = this.map;
    if (!map || y > 0.6 + power || !map.wide(x, z) || map.depth(x, z) < 0.04) return false;
    const fx = this.splash, cam = this.g.camera.position, away = Math.hypot(cam.x - x, cam.z - z);
    this.sim.drop(x, z, 0.3 + power * 2.2, -0.06 - power * 0.34, power > 0.3);
    const n = Math.round(3 + power * 90);
    for (let i = 0; i < n; i++) {
      // A column straight up, a crown round it.
      const a = Math.random() * 6.283, up = Math.random(), r = 0.1 + power * (0.4 + Math.random() * 0.8), core = i % 3 === 0;
      const out = core ? 0.3 + power * 1.2 : 0.5 + power * (2.5 + Math.random() * 4.5), lift = (core ? 1.8 + power * 11 : 1.2 + power * 6.5) * (0.55 + up * 0.5);
      const c = Math.cos(a), s = Math.sin(a), life = Math.min(2, (2 * lift) / 9.8 + 0.1);
      fx.add(i % 5 < 3 ? Spray.Sheet : Spray.Drops, x + c * r, 0.05, z + s * r, c * out, lift, s * out, life, 0.14 + power * (0.6 + Math.random() * 0.7), 1 + power);
      if (power > 0.3 && i % 6 === 0) {
        fx.add(Spray.Mist, x + c * r, 0.6, z + s * r, c * out * 0.8, lift * 0.6, s * out * 0.8, 1.2 + up, 1.4, 1.8);
        this.ring(life, x + c * out * life * 0.7, z + s * out * life * 0.7, 0.07);
      }
    }
    this.audio.splash(0.12 + power * 0.88, Math.min(1, 1.2 / (1 + away / (12 + power * 40))) * (0.35 + power * 0.65));
    return true;
  }
}
