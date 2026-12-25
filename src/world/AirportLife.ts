import * as THREE from 'three/webgpu';
import type { SimBridge } from '../sim/SimBridge';
import { Fleet, newDrawn, type Drawn } from '../city/vehicles';
import { People, TYPES, FEATURE, makeLook, peopleLod, peopleShadow, type Look } from '../city/people';
import { J, LEG, NJ, phaseRate, walkPose } from '../city/crowdLogic';
import { CLOTHES, SAREES, SKIN_TONES, TROUSERS, TURBANS } from '../city/meshes';
import { CASE, GEAR, TROLLEY, boxes } from './airportGear';

/**
 * What stands still at the airport, or nearly: cars at the kerbs and in the car parks, passengers with
 * their luggage, and the gear and crew round the parked planes. The lists come from the map build
 * (scripts/map/airport-town.ts); the cars and people are the city's own models. Nobody here is solid
 * (they step out of the car's way); cars and the big gear are, near the player's car only.
 */
export interface LifeData {
  /** x, y, z, yaw, kind (KINDS). */
  cars: number[][];
  /** x, y, z, yaw, what: 0 waiting, 1 with a trolley, 2 with a case, 3 crew, 4 police. */
  folk: number[][];
  boards: [number, number, number, number, number, number, number, string][];
  planes: number[][];
  gear: number[][];
}
/** The parts of a parked plane this needs. */
interface Spot { x: number; z: number; yaw: number; cls: number }

const KINDS = ['taxi', 'car', 'hatch', 'suv', 'mpv', 'van', 'auto', 'bus'];
/** Half width, height and length (m), as in src/city/meshes.ts. */
const HALF = [[0.87, 0.76, 2], [0.87, 0.76, 2], [0.81, 0.84, 1.83], [0.9, 0.82, 2.17], [0.92, 0.9, 2.37], [0.71, 0.82, 1.69], [0.65, 0.86, 1.32], [1.25, 1.6, 5.95]];
const COLOURS = [0xf2f2ee, 0xf2f2ee, 0xc3c6c8, 0x8f959a, 0x2b2d30, 0x9aa0a6, 0xa8201f, 0x24457a, 0xd9d4c7, 0x5a1a1a];
/** Drawn to these distances (m): cars, people, gear. */
const CARS = 190, FOLK = 80, KIT = 300;
const SOLID = 55;

interface Car { x: number; y: number; z: number; yaw: number; kind: number; d: Drawn; id: number }
interface Person {
  /** Where they belong, and where they are. */
  hx: number; hz: number; x: number; y: number; z: number;
  yaw: number; home: number; what: number; type: number; look: Look;
  /** Strolls this far along their way and back (0: stays put). */
  walk: number; s: number; dir: number; phase: number; v: number;
}
interface Kit { x: number; z: number; yaw: number; set: number; ids: number[] }

export class AirportLife {
  readonly root = new THREE.Group();
  private fleet = new Fleet({ taxi: 70, car: 110, hatch: 90, suv: 90, mpv: 70, van: 8, auto: 16, bus: 8 }, { taxi: 'car' });
  private people = new People(TYPES, 150);
  private cars: Car[] = [];
  private folk: Person[] = [];
  private kits: Kit[] = [];
  private sets: THREE.InstancedMesh[];
  private trolley: THREE.InstancedMesh;
  private bag: THREE.InstancedMesh;
  private tick = 0;
  private time = 0;
  private m4 = new THREE.Matrix4();
  private at = new THREE.Matrix4();
  private ball = new THREE.Sphere();
  private pose = new Float32Array(NJ);

  constructor(private sim: SimBridge, metal: THREE.Material) {
    const make = (g: THREE.BufferGeometry, cap: number) => {
      const m = new THREE.InstancedMesh(g, metal, cap);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = true;
      this.root.add(m);
      return m;
    };
    this.sets = GEAR.map((g) => make(boxes(g.boxes), 40));
    this.trolley = make(boxes(TROLLEY), 60);
    this.bag = make(boxes(CASE), 60);
    this.root.add(this.fleet.root, this.people.root);
  }

  /** `planes`: those on stands, with the room each has for gear (1 left, 2 right) and whether a jet bridge serves it. */
  place(d: LifeData, ox: number, oz: number, planes: (Spot & { room: number; bridge: boolean })[]) {
    let seed = 20301;
    const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
    const pick = (a: readonly number[]) => a[Math.floor(rnd() * a.length) % a.length];
    d.cars.forEach(([x, y, z, yaw, kind], i) => {
      const colour = kind === 0 ? 0xf2c200 : kind === 6 ? 0x2f8a3a : kind === 7 ? 0x2a9a48 : pick(COLOURS);
      this.cars.push({ x: x + ox, y, z: z + oz, yaw, kind, d: newDrawn(i * 7 + 3, colour, x + ox, y, z + oz, yaw), id: 0 });
    });
    const person = (x: number, y: number, z: number, yaw: number, what: number) => {
      const crew = what >= 3, k = rnd(), type = crew ? (rnd() < 0.85 ? 0 : 4) : k < 0.42 ? 0 : k < 0.58 ? 1 : k < 0.8 ? 2 : k < 0.93 ? 3 : 4, name = TYPES[type];
      const look = makeLook(), t = look.tints, fem = name === 'salwar' || name === 'saree';
      t[0] = pick(SKIN_TONES);
      t[1] = what === 3 ? (rnd() < 0.7 ? 0xff7a12 : 0xd8f020) : what === 4 ? 0xb59a62 : name === 'saree' ? pick(SAREES) : pick(CLOTHES);
      t[2] = what === 3 ? 0x1f2d4f : what === 4 ? 0x9a804e : name === 'saree' ? t[1] : name === 'kurta' ? 0xeeeae0 : pick(TROUSERS);
      t[3] = 0x17120f;
      t[4] = name === 'sikh' ? pick(TURBANS) : name === 'saree' ? 0x24305f : what === 3 ? 0xf4f4f2 : t[2];
      t[5] = 0x201612;
      look.features = (!fem && rnd() < 0.5 ? FEATURE.moustache : 0) | (rnd() < 0.12 ? FEATURE.glasses : 0);
      // Half of those with luggage are on their way along the kerb.
      const walk = (what === 1 || what === 2) && rnd() < 0.55 ? 5 + rnd() * 5 : 0;
      this.folk.push({ hx: x, hz: z, x, y, z, yaw, home: yaw, what, type, look, walk, s: walk ? (rnd() * 2 - 1) * walk : 0, dir: rnd() < 0.5 ? 1 : -1, phase: rnd() * 6, v: 0 });
    };
    for (const [x, y, z, yaw, what] of d.folk) person(x + ox, y, z + oz, yaw, what);
    for (const p of planes) GEAR.forEach((g, set) => {
      if (g.cls !== p.cls || (g.side === 4 ? p.bridge || !(p.room & 1) : !(p.room & g.side))) return;
      this.kits.push({ x: p.x, z: p.z, yaw: p.yaw, set, ids: [] });
      const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
      for (const [x, z, yaw] of g.crew) person(p.x + x * c + z * s, 0.03, p.z + z * c - x * s, p.yaw + yaw, 3);
    });
  }

  update(dt: number, x: number, z: number, eye: THREE.Vector3, view: THREE.Frustum, reach: number) {
    this.time += dt;
    if ((this.tick -= dt) <= 0) {
      this.tick = 0.25;
      this.solids(x, z);
    }
    const { ball, m4 } = this;
    // Cars.
    const F = this.fleet, cars = Math.min(CARS, reach);
    if (F.ready) {
      F.begin();
      for (const c of this.cars) {
        const dx = c.x - eye.x, dy = c.y - eye.y, dz = c.z - eye.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > cars * cars) continue;
        const h = HALF[c.kind], dist = Math.sqrt(d2);
        ball.center.set(c.x, c.y + h[1], c.z);
        ball.radius = h[2] + 0.7;
        if (view.intersectsSphere(ball)) {
          const far = dist / Math.max(1, h[2] / 2.4), l = c.d.level;
          c.d.level = far < 13 * (l > 0 ? 0.92 : 1) ? 0 : far < 40 * (l > 1 ? 0.92 : 1) ? 1 : 2;
          F.put(KINDS[c.kind], c.d.level, c.d, c.x, c.y, c.z, c.yaw, 0, false);
        }
        ball.radius += 8;
        if (dist < 34 && view.intersectsSphere(ball)) F.put(KINDS[c.kind], 3, c.d, c.x, c.y, c.z, c.yaw, 0, false);
      }
      F.end();
    }
    // Gear.
    for (const m of this.sets) m.count = 0;
    const kit = Math.min(KIT, reach);
    for (const k of this.kits) {
      const dx = k.x - eye.x, dz = k.z - eye.z;
      if (dx * dx + dz * dz > kit * kit) continue;
      ball.center.set(k.x, 1, k.z);
      ball.radius = 28;
      const m = this.sets[k.set];
      if (m.count >= 40 || !view.intersectsSphere(ball)) continue;
      m.setMatrixAt(m.count++, m4.makeRotationY(k.yaw).setPosition(k.x, 0.03, k.z));
    }
    for (const m of this.sets) {
      m.visible = m.count > 0;
      if (m.count) m.instanceMatrix.needsUpdate = true;
    }
    this.crowd(dt, x, z, eye, view, Math.min(FOLK, reach));
  }

  private crowd(dt: number, x: number, z: number, eye: THREE.Vector3, view: THREE.Frustum, reach: number) {
    const P = this.people, { ball, m4, pose: o, trolley, bag } = this;
    trolley.count = bag.count = 0;
    P.begin();
    for (const p of this.folk) {
      const dx = p.x - eye.x, dz = p.z - eye.z, d2 = dx * dx + dz * dz;
      if (d2 > reach * reach) continue;
      this.move(p, dt, x, z);
      ball.center.set(p.x, p.y + 0.9, p.z);
      ball.radius = 1.4;
      if (!view.intersectsSphere(ball)) continue;
      const dist = Math.sqrt(d2), s = Math.sin(p.yaw), c = Math.cos(p.yaw), k = p.hx * 3.7;
      o.fill(0);
      const bob = walkPose(o, p.phase, p.v, LEG, 1, 0, false);
      o[J.asL] = o[J.asR] = 0.08;
      if (p.v < 0.1) {
        // Weight on one leg, looking about.
        const w = Math.sin(this.time * 0.7 + k);
        o[J.hipL] += 0.04 * w;
        o[J.elL] = -0.25;
        o[J.elR] = -0.3 - 0.1 * w;
        o[J.headY] = 0.5 * Math.sin(this.time * 0.31 + k);
      }
      if (p.what === 1) {
        o[J.shL] = o[J.shR] = -0.5;
        o[J.elL] = o[J.elR] = -0.75;
      } else if (p.what === 2) o[J.shR] = 0.12;
      this.at.makeRotationY(p.yaw).setPosition(p.x, p.y + (p.v > 0.1 ? bob : 0), p.z);
      P.put(p.type, peopleLod(dist), peopleShadow(dist), this.at.elements, o, 0, Math.min(1, (reach - dist) / 6), p.look);
      if (dist > 70) continue;
      if (p.what === 1 && trolley.count < 60) trolley.setMatrixAt(trolley.count++, m4.makeRotationY(p.yaw).setPosition(p.x + s * 0.95, p.y, p.z + c * 0.95));
      if (p.what === 2 && bag.count < 60) bag.setMatrixAt(bag.count++, m4.makeRotationY(p.yaw).setPosition(p.x - c * 0.3 - s * 0.42, p.y, p.z + s * 0.3 - c * 0.42));
    }
    P.end();
    for (const m of [trolley, bag]) {
      m.visible = m.count > 0;
      if (m.count) m.instanceMatrix.needsUpdate = true;
    }
  }

  /** Strolling, and stepping away from the car when it comes close. */
  private move(p: Person, dt: number, x: number, z: number) {
    if (dt <= 0) return;
    let tx = p.hx, tz = p.hz, face = p.home, v = 0;
    if (p.walk) {
      // Along the kerb: across the way they face.
      const ux = Math.cos(p.home), uz = -Math.sin(p.home);
      p.s += p.dir * 1.05 * dt;
      if (Math.abs(p.s) > p.walk) p.dir = p.s > 0 ? -1 : 1;
      tx += ux * p.s;
      tz += uz * p.s;
      face = Math.atan2(ux * p.dir, uz * p.dir);
      v = 1.05;
    }
    const ax = p.x - x, az = p.z - z, d = Math.hypot(ax, az) || 1;
    if (d < 3.4) {
      const step = Math.min(3.4 - d, 5.5 * dt);
      p.x += (ax / d) * step;
      p.z += (az / d) * step;
      face = Math.atan2(ax, az);
      v = 1.8;
    } else {
      const ex = tx - p.x, ez = tz - p.z, e = Math.hypot(ex, ez);
      // (Not back again while the car is still there.)
      if (e > 0.4 && d < 6) v = 0;
      else if (e > 0.02) {
        const step = Math.min(e, 1.5 * dt);
        p.x += (ex / e) * step;
        p.z += (ez / e) * step;
        if (e > 0.4) {
          face = Math.atan2(ex, ez);
          v = 1.4;
        }
      }
    }
    p.v += (v - p.v) * Math.min(1, dt * 6);
    let turn = (face - p.yaw) % (Math.PI * 2);
    if (turn > Math.PI) turn -= Math.PI * 2;
    if (turn < -Math.PI) turn += Math.PI * 2;
    p.yaw += turn * Math.min(1, dt * 5);
    if (p.v > 0.05) p.phase = (p.phase + phaseRate(p.v, LEG, 1, 0, 1) * dt) % (Math.PI * 200);
  }

  private quat: [number, number, number, number] = [0, 0, 0, 1];
  private solids(x: number, z: number) {
    const { sim, quat } = this;
    const turn = (yaw: number) => {
      quat[1] = Math.sin(yaw / 2);
      quat[3] = Math.cos(yaw / 2);
      return quat;
    };
    for (const c of this.cars) {
      const near = Math.abs(c.x - x) < SOLID && Math.abs(c.z - z) < SOLID;
      if (near === c.id > 0) continue;
      if (near) {
        const h = HALF[c.kind];
        c.id = 1 + sim.addBox([h[0], h[1], h[2]], [c.x, c.y + h[1], c.z], turn(c.yaw));
      } else {
        sim.removeStatic(c.id - 1);
        c.id = 0;
      }
    }
    for (const k of this.kits) {
      const near = Math.abs(k.x - x) < SOLID + 30 && Math.abs(k.z - z) < SOLID + 30;
      if (near === k.ids.length > 0) continue;
      if (near) {
        const s = Math.sin(k.yaw), c = Math.cos(k.yaw);
        for (const [a, b, hw, hh, hl] of GEAR[k.set].solid) k.ids.push(sim.addBox([hw, hh, hl], [k.x + a * c + b * s, hh, k.z + b * c - a * s], turn(k.yaw)));
      } else {
        for (const id of k.ids) sim.removeStatic(id);
        k.ids.length = 0;
      }
    }
  }

  /** The car has left the airport. */
  off() {
    for (const c of this.cars) if (c.id) {
      this.sim.removeStatic(c.id - 1);
      c.id = 0;
    }
    for (const k of this.kits) {
      for (const id of k.ids) this.sim.removeStatic(id);
      k.ids.length = 0;
    }
  }
}

// --- Boards -------------------------------------------------------------------------------------------
type Cell = { x: number; y: number; w: number; h: number };
/**
 * Paints every different board once on one picture and returns where each is: names, direction signs,
 * gate numbers, hotels, advertisements and the runway's distance boards. `from`: the first free row.
 */
export function paintBoards(g: CanvasRenderingContext2D, W: number, H: number, from: number, list: LifeData['boards']): Map<string, Cell> {
  const cells = new Map<string, Cell>(), todo: { key: string; w: number; h: number; style: number; text: string }[] = [];
  for (const [, , , , w, h, style, text] of list) {
    const key = `${style}|${text}`;
    if (cells.has(key)) continue;
    const px = [60, 66, 50, 46, 100, 54][style], k = Math.min(px / h, W / w);
    cells.set(key, { x: 0, y: 0, w: 0, h: 0 });
    todo.push({ key, w: Math.floor(w * k), h: Math.floor(h * k), style, text });
  }
  todo.sort((a, b) => b.h - a.h);
  let x = 0, y = from, row = 0;
  for (const t of todo) {
    if (x + t.w > W) {
      x = 0;
      y += row;
      row = 0;
    }
    if (y + t.h > H) break;
    row = Math.max(row, t.h);
    Object.assign(cells.get(t.key)!, { x: x + 1, y: y + 1, w: t.w - 2, h: t.h - 2 });
    g.save();
    g.beginPath();
    g.rect(x, y, t.w, t.h);
    g.clip();
    g.translate(x, y);
    face(g, t.w, t.h, t.style, t.text);
    g.restore();
    x += t.w;
  }
  return cells;
}

const FONT = '"Barlow Condensed", "Arial Narrow", Arial, sans-serif';
function face(g: CanvasRenderingContext2D, w: number, h: number, style: number, text: string) {
  const write = (s: string, x: number, y: number, size: number, colour: string, align: CanvasTextAlign = 'center', room = w * 0.94, weight = 700) => {
    g.fillStyle = colour;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.font = `${weight} ${size}px ${FONT}`;
    g.fillText(s, x, y + size * 0.05, room);
  };
  const [a, b = ''] = text.split('|');
  if (style === 0 || style === 1) {
    // White on airport blue; ways in two halves, yellow for the arrows' side.
    g.fillStyle = style ? '#0d3b66' : '#10263f';
    g.fillRect(0, 0, w, h);
    if (!style) write(a, w / 2, h / 2, h * 0.74, '#ffffff');
    else {
      g.fillStyle = '#ffc91f';
      g.fillRect(0, 0, w, h * 0.07);
      write(a, w * 0.27, h * 0.54, h * 0.52, '#ffffff', 'center', w * 0.48);
      write(b, w * 0.76, h * 0.54, h * 0.52, '#ffc91f', 'center', w * 0.42);
    }
  } else if (style === 2) {
    g.fillStyle = '#ffc91f';
    g.fillRect(0, 0, w, h);
    write(a, w / 2, h / 2, h * 0.76, '#14181d');
  } else if (style === 3) {
    const tone = ['#15202b', '#3a1f2b', '#1f2f27', '#2b2620'][text.length % 4];
    g.fillStyle = tone;
    g.fillRect(0, 0, w, h);
    write(a, w / 2, h / 2, h * 0.72, '#fff3d8', 'center', w * 0.94, 600);
  } else if (style === 4) {
    const [p, q] = [['#0f3fa8', '#4fb0ff'], ['#a30c24', '#f39a1e'], ['#16130f', '#c8102e'], ['#3b1442', '#c79a3b'], ['#0b5a6b', '#e9f4f2'], ['#7a3a12', '#f0b45a']][text.length % 6];
    const k = g.createLinearGradient(0, 0, w, h);
    k.addColorStop(0, p);
    k.addColorStop(1, q);
    g.fillStyle = k;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.beginPath();
    g.arc(w * 0.86, h * 0.2, h * 0.75, 0, 7);
    g.fill();
    write(a, w * 0.05, h * 0.36, h * 0.38, '#ffffff', 'left', w * 0.9);
    write(b, w * 0.05, h * 0.76, h * 0.27, '#ffffff', 'left', w * 0.7);
  } else {
    g.fillStyle = '#101113';
    g.fillRect(0, 0, w, h);
    write(a, w / 2, h / 2, h * 0.9, '#ffffff');
  }
}
