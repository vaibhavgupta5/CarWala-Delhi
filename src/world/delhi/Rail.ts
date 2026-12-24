import * as THREE from 'three/webgpu';
import { flushInstances } from '../../render/instancing';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SimBridge } from '../../sim/SimBridge';
import type { RawRail, RoadGraph } from './RoadGraph';

/**
 * Trains on the map's rail lines. Delhi Metro sets (six stainless-steel cars
 * with the line's colour band) run the metro lines, stopping at their
 * stations; Indian Railways rakes (a locomotive and coaches) run the
 * mainline. Underground metro trains are simulated too (they show on the
 * map) but not drawn. Cars near the player become kinematic physics boxes,
 * so a level crossing is as unforgiving as in real life.
 */

/** Delhi Metro line colours (by the name OSM gives the line). */
export const METRO_COLOURS: [RegExp, string][] = [
  [/yellow/i, '#f2c400'], [/blue/i, '#2a62b8'], [/violet/i, '#7b3f98'], [/magenta/i, '#b5197c'],
  [/airport|orange/i, '#e87722'], [/red/i, '#e3242b'], [/green/i, '#2e9e48'], [/pink/i, '#f06ea9'], [/grey|gray/i, '#8a8d91'],
];

export function lineColour(r: Pick<RawRail, 'n' | 'c' | 'm'>) {
  for (const [re, c] of METRO_COLOURS) if (re.test(r.n)) return c;
  if (r.c && /^#?[0-9a-f]{6}$/i.test(r.c)) return r.c.startsWith('#') ? r.c : `#${r.c}`;
  return r.m ? '#9aa0a6' : '#6b5b4b';
}

export interface Line {
  raw: RawRail;
  metro: boolean;
  underground: boolean;
  colour: string;
  xs: Float32Array;
  zs: Float32Array;
  ys: Float32Array;
  cum: Float32Array;
  len: number;
  /** Stop positions (arc length) and station names. */
  stops: { s: number; name: string }[];
}

interface Train {
  line: Line;
  /** Arc length of the train's centre, direction of travel, speed. */
  s: number;
  dir: 1 | -1;
  v: number;
  vmax: number;
  dwell: number;
  cars: number;
  carLen: number;
  /** Next stop index the train is heading to (−1 = line end). */
  lastStop: number;
  sim: number[];
  hornCd: number;
  /** Where its middle is, and whether any of it is a solid body right now. */
  x: number;
  z: number;
  solid: boolean;
}

interface Kind {
  parts: { geo: THREE.BufferGeometry; mat: THREE.Material; tinted: boolean }[];
}

const GAUGE_Y = 0.2;

function roundedSection(w: number, h: number, r: number, floor: number) {
  const s = new THREE.Shape();
  const hw = w / 2;
  s.moveTo(-hw + 0.06, floor);
  s.lineTo(hw - 0.06, floor);
  s.lineTo(hw, floor + 0.35);
  s.lineTo(hw, floor + h - r);
  s.quadraticCurveTo(hw, floor + h, hw - r, floor + h);
  s.lineTo(-hw + r, floor + h);
  s.quadraticCurveTo(-hw, floor + h, -hw, floor + h - r);
  s.lineTo(-hw, floor + 0.35);
  s.closePath();
  return s;
}

/** Extrudes a cross-section (x-y) along z, centred on z = 0. */
function extrudeZ(shape: THREE.Shape, len: number) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false, curveSegments: 4 });
  g.translate(0, 0, -len / 2);
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

function bogies(len: number, track: number) {
  const out: THREE.BufferGeometry[] = [];
  for (const bz of [-len * 0.36, len * 0.36]) {
    out.push(box(track * 0.85, 0.32, 2.6, 0, 0.62, bz));
    for (const az of [-0.95, 0.95])
      for (const sx of [-1, 1]) out.push(new THREE.CylinderGeometry(0.43, 0.43, 0.12, 12).rotateZ(Math.PI / 2).translate(sx * track * 0.5, 0.43, bz + az));
  }
  return out;
}

/** A Delhi Metro car: stainless body, window band, plug doors, line-colour band, roof AC, pantograph. */
function metroCar(len: number, cab: boolean, glass: THREE.Material, steel: THREE.Material, dark: THREE.Material, band: THREE.Material, light: THREE.Material): Kind {
  const W = 3.05, floor = 1.05, H = 2.85;
  const body = extrudeZ(roundedSection(W, H, 0.45, floor), cab ? len - 1.6 : len);
  if (cab) body.translate(0, 0, -0.8);
  const glassParts: THREE.BufferGeometry[] = [];
  const darkParts: THREE.BufferGeometry[] = [...bogies(len, 1.676)];
  const bandParts: THREE.BufferGeometry[] = [];
  const steelParts: THREE.BufferGeometry[] = [body];
  const lightParts: THREE.BufferGeometry[] = [];
  const doors = 4, usable = len - (cab ? 3.2 : 1.6);
  for (const sx of [-1, 1]) {
    // Window band, broken by the doors.
    for (let i = 0; i <= doors; i++) {
      const z0 = -usable / 2 + (usable / doors) * (i - 0.5) + 0.75, z1 = -usable / 2 + (usable / doors) * (i + 0.5) - 0.75;
      const a = Math.max(-usable / 2, z0), b = Math.min(usable / 2, z1);
      if (b - a > 0.4) glassParts.push(box(0.03, 0.95, b - a, sx * (W / 2 + 0.005), floor + 1.55, (a + b) / 2 - (cab ? 0.8 : 0)));
    }
    for (let i = 0; i < doors; i++) {
      const z = -usable / 2 + (usable / doors) * (i + 0.5) - (cab ? 0.8 : 0);
      // Door leaves (darker steel) with their tall windows and the seam.
      darkParts.push(box(0.02, 1.95, 1.42, sx * (W / 2 + 0.008), floor + 1.0, z));
      glassParts.push(box(0.03, 0.9, 0.5, sx * (W / 2 + 0.02), floor + 1.45, z - 0.36), box(0.03, 0.9, 0.5, sx * (W / 2 + 0.02), floor + 1.45, z + 0.36));
    }
    // Line colour band under the windows.
    bandParts.push(box(0.02, 0.2, (cab ? len - 1.6 : len) - 0.1, sx * (W / 2 + 0.012), floor + 0.82, cab ? -0.8 : 0));
  }
  // Roof: AC pods.
  for (const z of [-len * 0.28, len * 0.28]) steelParts.push(box(1.7, 0.32, 3.4, 0, floor + H + 0.15, z));
  if (!cab) {
    // Pantograph frame (every other car carries one; keeping it on all middle cars is close enough).
    darkParts.push(box(1.4, 0.06, 0.06, 0, floor + H + 0.95, 0), box(0.05, 0.9, 0.05, 0, 0, 0).rotateX(0.4).translate(0.35, floor + H + 0.5, -0.17), box(0.05, 0.9, 0.05, 0, 0, 0).rotateX(0.4).translate(-0.35, floor + H + 0.5, -0.17));
  }
  darkParts.push(box(W - 0.3, 0.45, len - 2, 0, floor - 0.2, 0)); // underframe equipment
  if (cab) {
    // Raked cab: a sloped glass nose with the headlamps and the destination board.
    const z0 = len / 2 - 1.6;
    const nose = new THREE.BoxGeometry(W - 0.08, H - 0.15, 1.6, 1, 1, 1);
    const P = nose.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < P.count; i++) {
      const y = P.getY(i), z = P.getZ(i);
      // Lean the top back and round the bottom forward.
      if (z > 0) P.setZ(i, z - (y > 0 ? 0.65 : 0.05));
    }
    nose.computeVertexNormals();
    nose.translate(0, floor + (H - 0.15) / 2, z0 + 0.8);
    steelParts.push(nose);
    glassParts.push(box(W - 0.5, 1.15, 0.04, 0, floor + 1.75, z0 + 1.16).rotateX(0));
    lightParts.push(box(0.36, 0.14, 0.05, -0.95, floor + 0.55, z0 + 1.55), box(0.36, 0.14, 0.05, 0.95, floor + 0.55, z0 + 1.55));
    bandParts.push(box(W - 0.3, 0.2, 0.05, 0, floor + 0.82, z0 + 1.52));
    darkParts.push(box(1.6, 0.22, 0.05, 0, floor + 2.5, z0 + 0.97)); // destination display
  }
  const parts: Kind['parts'] = [
    { geo: mergeGeometries(steelParts.map((g) => g.toNonIndexed()))!, mat: steel, tinted: false },
    { geo: mergeGeometries(glassParts.map((g) => g.toNonIndexed()))!, mat: glass, tinted: false },
    { geo: mergeGeometries(darkParts.map((g) => g.toNonIndexed()))!, mat: dark, tinted: false },
    { geo: mergeGeometries(bandParts.map((g) => g.toNonIndexed()))!, mat: band, tinted: true },
  ];
  if (lightParts.length) parts.push({ geo: mergeGeometries(lightParts.map((g) => g.toNonIndexed()))!, mat: light, tinted: false });
  return { parts };
}

/** An LHB-style coach (red with a grey window band) or a WAP-7-style locomotive. */
function railCar(len: number, loco: boolean, glass: THREE.Material, paint: THREE.Material, dark: THREE.Material, stripe: THREE.Material, light: THREE.Material): Kind {
  const W = 3.24, floor = 1.25, H = 2.95;
  const shell = loco ? box(W - 0.1, H - 0.2, len - 0.6, 0, floor + (H - 0.2) / 2, 0) : extrudeZ(roundedSection(W, H, 0.5, floor), len);
  const paintParts = [shell];
  const glassParts: THREE.BufferGeometry[] = [];
  const darkParts: THREE.BufferGeometry[] = [...bogies(len, 1.676), box(W - 0.4, 0.5, len - 3, 0, floor - 0.25, 0)];
  const stripeParts: THREE.BufferGeometry[] = [];
  const lightParts: THREE.BufferGeometry[] = [];
  if (loco) {
    for (const end of [-1, 1]) {
      glassParts.push(box(W - 0.6, 0.85, 0.04, 0, floor + 2.0, end * (len / 2 - 0.29)));
      lightParts.push(box(0.3, 0.2, 0.04, 0, floor + 2.65, end * (len / 2 - 0.28)), box(0.2, 0.2, 0.04, -1.0, floor + 0.7, end * (len / 2 - 0.28)), box(0.2, 0.2, 0.04, 1.0, floor + 0.7, end * (len / 2 - 0.28)));
      stripeParts.push(box(W - 0.08, 0.25, 0.04, 0, floor + 1.25, end * (len / 2 - 0.3)));
    }
    for (const sx of [-1, 1]) {
      stripeParts.push(box(0.02, 0.25, len - 0.62, sx * (W / 2 - 0.04), floor + 1.25, 0));
      for (const z of [-len / 2 + 1.2, len / 2 - 1.2]) glassParts.push(box(0.03, 0.7, 0.8, sx * (W / 2 - 0.04), floor + 2.0, z));
      for (let z = -len / 2 + 3; z < len / 2 - 3; z += 1.4) darkParts.push(box(0.02, 0.9, 0.9, sx * (W / 2 - 0.04), floor + 1.95, z)); // louvres
    }
    // Roof: pantographs.
    for (const z of [-len * 0.3, len * 0.3]) darkParts.push(box(1.5, 0.06, 0.06, 0, floor + H + 0.75, z), box(0.05, 0.85, 0.05, 0, 0, 0).rotateX(0.45).translate(0, floor + H + 0.37, z - 0.18));
  } else {
    for (const sx of [-1, 1]) {
      stripeParts.push(box(0.02, 1.05, len - 0.4, sx * (W / 2 + 0.008), floor + 1.7, 0));
      for (let z = -len / 2 + 2.6; z < len / 2 - 2.4; z += 1.9) glassParts.push(box(0.03, 0.72, 1.25, sx * (W / 2 + 0.016), floor + 1.72, z));
      for (const z of [-len / 2 + 1.1, len / 2 - 1.1]) darkParts.push(box(0.02, 2.0, 0.85, sx * (W / 2 + 0.01), floor + 1.0, z));
    }
    // Gangway bellows at the ends.
    for (const end of [-1, 1]) darkParts.push(box(1.3, 2.2, 0.4, 0, floor + 1.3, end * (len / 2 + 0.15)));
  }
  const parts: Kind['parts'] = [
    { geo: mergeGeometries(paintParts.map((g) => g.toNonIndexed()))!, mat: paint, tinted: true },
    { geo: mergeGeometries(glassParts.map((g) => g.toNonIndexed()))!, mat: glass, tinted: false },
    { geo: mergeGeometries(darkParts.map((g) => g.toNonIndexed()))!, mat: dark, tinted: false },
    { geo: mergeGeometries(stripeParts.map((g) => g.toNonIndexed()))!, mat: stripe, tinted: false },
  ];
  if (lightParts.length) parts.push({ geo: mergeGeometries(lightParts.map((g) => g.toNonIndexed()))!, mat: light, tinted: false });
  return { parts };
}

const METRO_CARS = 6, METRO_LEN = 21.3;
const RAIL_COACHES = 12, COACH_LEN = 23.5, LOCO_LEN = 20.5;
const PHYS_R = 90;
/** Trains further off than this are lost in the haze (m). */
const FAR = 480;

export class Rail {
  readonly root = new THREE.Group();
  readonly lines: Line[] = [];
  /** Named metro stations (one per name). */
  readonly metroStations: { name: string; x: number; z: number; colour: string }[] = [];
  /** Metro entrances and stations: where the player can go down to ride. */
  readonly metroAccess: { name: string; x: number; z: number }[] = [];
  readonly trains: Train[] = [];
  /** A mainline train sounds its horn near the player (volume 0..1). */
  onHorn: ((vol: number) => void) | null = null;
  private meshes: { kind: 'metro' | 'metroCab' | 'coach' | 'loco'; im: THREE.InstancedMesh; tinted: boolean }[] = [];
  private poseBuf = new Float32Array(64 * 5);
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private p = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  private col = new THREE.Color();
  /** Proximity rumble 0..1 for the audio. */
  rumble = 0;

  constructor(graph: RoadGraph, private sim: SimBridge) {
    this.root.name = 'rail';
    for (const r of graph.rails) {
      const n = r.pts.length / 2;
      if (n < 2) continue;
      const xs = new Float32Array(n), zs = new Float32Array(n), ys = new Float32Array(n), cum = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        xs[i] = r.pts[i * 2];
        zs[i] = r.pts[i * 2 + 1];
        ys[i] = r.y[i] ?? 0;
        if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
      }
      const metro = !!r.m;
      this.lines.push({ raw: r, metro, underground: ys[0] < -1, colour: lineColour(r), xs, zs, ys, cum, len: cum[n - 1], stops: [] });
    }
    // Stations: project each onto the nearest line of its kind.
    const named = new Map<string, { x: number; z: number; m: number }>();
    for (const st of graph.stations) {
      if (st.e) {
        if (st.m) this.metroAccess.push({ name: st.n, x: st.x, z: st.z });
        continue;
      }
      if (st.n && !named.has(st.n)) named.set(st.n, st);
    }
    for (const [name, st] of named) {
      let best: Line | null = null, bs = 0, bd = 120;
      for (const l of this.lines) {
        if (l.metro !== !!st.m) continue;
        const pr = this.project(l, st.x, st.z);
        if (pr.d < bd) {
          bd = pr.d;
          best = l;
          bs = pr.s;
        }
      }
      if (best) best.stops.push({ s: bs, name });
      if (st.m) {
        this.metroStations.push({ name, x: st.x, z: st.z, colour: best?.colour ?? '#9aa0a6' });
        this.metroAccess.push({ name, x: st.x, z: st.z });
      }
    }
    for (const l of this.lines) l.stops.sort((a, b) => a.s - b.s);
    // Entrances take the name of the nearest station.
    for (const a of this.metroAccess) {
      if (a.name) continue;
      let bd = Infinity;
      for (const s of this.metroStations) {
        const d = Math.hypot(s.x - a.x, s.z - a.z);
        if (d < bd) {
          bd = d;
          a.name = s.name;
        }
      }
    }
    this.buildMeshes();
    this.spawnTrains();
  }

  private project(l: Line, x: number, z: number) {
    let bd = Infinity, bs = 0;
    for (let i = 0; i < l.xs.length - 1; i++) {
      const ax = l.xs[i], az = l.zs[i], dx = l.xs[i + 1] - ax, dz = l.zs[i + 1] - az;
      const L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      if (d < bd) {
        bd = d;
        bs = l.cum[i] + t * Math.sqrt(L2);
      }
    }
    return { d: bd, s: bs };
  }

  /** Position, height and heading at arc length s. */
  sample(l: Line, s: number, out: { x: number; y: number; z: number; dx: number; dz: number }) {
    s = Math.max(0, Math.min(l.len, s));
    let lo = 0, hi = l.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (l.cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const seg = l.cum[hi] - l.cum[lo] || 1;
    const t = (s - l.cum[lo]) / seg;
    out.x = l.xs[lo] + (l.xs[hi] - l.xs[lo]) * t;
    out.z = l.zs[lo] + (l.zs[hi] - l.zs[lo]) * t;
    out.y = l.ys[lo] + (l.ys[hi] - l.ys[lo]) * t;
    out.dx = (l.xs[hi] - l.xs[lo]) / seg;
    out.dz = (l.zs[hi] - l.zs[lo]) / seg;
    return out;
  }

  private buildMeshes() {
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x0c1418, roughness: 0.04, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xc7cbd0, roughness: 0.32, metalness: 0.85 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2c2f, roughness: 0.7, metalness: 0.4 });
    const band = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.2 });
    const light = new THREE.MeshStandardMaterial({ color: 0xfff4dc, emissive: 0xfff0d0, emissiveIntensity: 2.5 });
    const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.15 });
    const greyBand = new THREE.MeshStandardMaterial({ color: 0xd8cfb8, roughness: 0.5, metalness: 0.1 });
    const locoStripe = new THREE.MeshStandardMaterial({ color: 0xf3e9c8, roughness: 0.5 });
    const kinds = {
      metro: metroCar(METRO_LEN, false, glass, steel, dark, band, light),
      metroCab: metroCar(METRO_LEN, true, glass, steel, dark, band, light),
      coach: railCar(COACH_LEN, false, glass, paint, dark, greyBand, light),
      loco: railCar(LOCO_LEN, true, glass, paint, dark, locoStripe, light),
    };
    const count = { metro: 0, metroCab: 0, coach: 0, loco: 0 };
    for (const l of this.lines) {
      if (l.underground) continue;
      const n = this.trainsFor(l);
      if (l.metro) {
        count.metroCab += n * 2;
        count.metro += n * (METRO_CARS - 2);
      } else {
        count.loco += n;
        count.coach += n * RAIL_COACHES;
      }
    }
    for (const k of Object.keys(kinds) as (keyof typeof kinds)[]) {
      if (!count[k]) continue;
      for (const part of kinds[k].parts) {
        const im = new THREE.InstancedMesh(part.geo, part.mat, count[k]);
        // Colour buffer must exist before the first draw, or the material compiles without it.
        if (part.tinted) for (let i = 0; i < count[k]; i++) im.setColorAt(i, this.col.set('#ffffff'));
        im.count = 0;
        im.castShadow = true;
        im.receiveShadow = true;
        im.frustumCulled = false;
        this.root.add(im);
        this.meshes.push({ kind: k, im, tinted: part.tinted });
      }
    }
  }

  private trainLen(l: Line) {
    return l.metro ? METRO_CARS * METRO_LEN : LOCO_LEN + RAIL_COACHES * COACH_LEN;
  }

  /** Unnamed short mainline track is a yard siding: some hold a parked rake. */
  private siding(l: Line) {
    return !l.metro && !l.raw.n && l.len < 1500;
  }

  private trainsFor(l: Line) {
    const tl = this.trainLen(l);
    if (this.siding(l)) {
      // Deterministic per line, about a third of the sidings.
      const h = Math.abs(Math.round(l.xs[0] * 7 + l.zs[0] * 13)) % 3;
      return l.len >= tl * 1.1 && h === 0 ? 1 : 0;
    }
    if (l.len < tl * 1.6) return 0;
    return l.len > 2600 ? 2 : 1;
  }

  private spawnTrains() {
    for (const l of this.lines) {
      const n = this.trainsFor(l);
      const tl = this.trainLen(l);
      for (let i = 0; i < n; i++) {
        const dir: 1 | -1 = i % 2 ? -1 : 1;
        const s = tl / 2 + Math.random() * (l.len - tl);
        const parked = this.siding(l);
        this.trains.push({
          line: l, s: parked ? l.len / 2 : s, dir, v: 0, vmax: l.metro ? 22 : 24 + Math.random() * 6, dwell: parked ? Infinity : 2 + Math.random() * 10,
          cars: l.metro ? METRO_CARS : RAIL_COACHES + 1, carLen: l.metro ? METRO_LEN : COACH_LEN, lastStop: -2, sim: [], hornCd: 0, x: 0, z: 0, solid: false,
        });
      }
    }
  }

  /** The next stop ahead of a train (arc length of its centre there), or the line end. */
  private nextStop(t: Train) {
    const half = this.trainLen(t.line) / 2;
    const end = t.dir > 0 ? t.line.len - half : half;
    let best = end;
    for (const st of t.line.stops) {
      const at = Math.max(half, Math.min(t.line.len - half, st.s));
      if ((at - t.s) * t.dir > 2 && Math.abs(at - t.s) < Math.abs(best - t.s)) best = at;
    }
    return best;
  }

  private tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  private tmp2 = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

  /** Drive: accelerate, then brake to stop at the next station (or the line end), dwell, go on. */
  private move(t: Train, dt: number) {
    if (t.dwell > 0) {
      t.dwell -= dt;
      t.v = 0;
      if (t.dwell <= 0) {
        const half = this.trainLen(t.line) / 2;
        if ((t.dir > 0 && t.s >= t.line.len - half - 1) || (t.dir < 0 && t.s <= half + 1)) t.dir = -t.dir as 1 | -1;
      }
    } else {
      const target = this.nextStop(t);
      const dist = (target - t.s) * t.dir;
      const brake = t.line.metro ? 1.1 : 0.7;
      const vStop = Math.sqrt(Math.max(0, 2 * brake * dist));
      const want = Math.min(t.vmax, vStop);
      t.v = want > t.v ? Math.min(want, t.v + (t.line.metro ? 1.0 : 0.45) * dt) : Math.max(want, t.v - brake * 1.6 * dt);
      t.s += t.v * dt * t.dir;
      if (dist < 0.6 && t.v < 0.6) {
        t.s = target;
        t.v = 0;
        t.dwell = t.line.metro ? 18 + Math.random() * 10 : 40 + Math.random() * 40;
      }
    }
  }

  update(dt: number, px: number, py: number, pz: number) {
    dt = Math.min(dt, 0.1);
    let rumble = 0, k = 0;
    for (const t of this.trains) {
      this.move(t, dt);
      // Sound and physics near the player.
      this.sample(t.line, t.s, this.tmp);
      t.x = this.tmp.x;
      t.z = this.tmp.z;
      const d = Math.hypot(this.tmp.x - px, this.tmp.z - pz) - this.trainLen(t.line) / 2;
      if (!t.line.underground) rumble = Math.max(rumble, Math.min(1, t.v / 20) * Math.max(0, 1 - Math.max(0, d) / 260));
      t.hornCd -= dt;
      if (!t.line.metro && t.v > 8 && d < 180 && t.hornCd <= 0) {
        t.hornCd = 9 + Math.random() * 8;
        this.onHorn?.(Math.max(0.15, 1 - Math.max(0, d) / 200));
      }
      // (Most of the city's trains are nowhere near.)
      if (d < PHYS_R + 20 || t.solid) k = this.syncPhysics(t, px, py, pz, k);
    }
    this.sim.setNpcPoses(this.poseBuf, k);
    this.rumble = rumble;
    this.render();
  }

  /** Car centre i (0 = front) and its pose: position on the rail, yaw and pitch from the bogie positions. */
  private carPose(t: Train, i: number) {
    const l = t.line;
    const metro = l.metro;
    const off = metro ? (i + 0.5) * METRO_LEN : i === 0 ? LOCO_LEN / 2 : LOCO_LEN + (i - 0.5) * COACH_LEN;
    const len = metro ? METRO_LEN : i === 0 ? LOCO_LEN : COACH_LEN;
    const half = this.trainLen(l) / 2;
    const c = t.s + t.dir * (half - off);
    const a = this.sample(l, c + t.dir * len * 0.36, this.tmp);
    const b = this.sample(l, c - t.dir * len * 0.36, this.tmp2);
    const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2, y = (a.y + b.y) / 2 + GAUGE_Y;
    const yaw = Math.atan2(a.x - b.x, a.z - b.z);
    const pitch = -Math.atan2(a.y - b.y, Math.hypot(a.x - b.x, a.z - b.z) || 1);
    // One reused pose (read straight away by the callers): no garbage per car per frame.
    const o = this.pose;
    o.x = x;
    o.y = y;
    o.z = z;
    o.yaw = yaw;
    o.pitch = pitch;
    o.len = len;
    return o;
  }
  private pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, len: 0 };
  /** Parsed train colours, so a hex string isn't re-parsed for every car every frame. */
  private colours = new Map<string, THREE.Color>();
  private colourOf(hex: string) {
    let c = this.colours.get(hex);
    if (!c) this.colours.set(hex, (c = new THREE.Color(hex)));
    return c;
  }

  private syncPhysics(t: Train, px: number, py: number, pz: number, k: number) {
    if (t.line.underground) return k;
    t.solid = false;
    for (let i = 0; i < t.cars; i++) {
      const c = this.carPose(t, i);
      const near = Math.hypot(c.x - px, c.z - pz) < PHYS_R && Math.abs(c.y - py) < 6;
      if (near && !t.sim[i]) t.sim[i] = this.sim.addNpc(1.6, 2.0, c.len / 2);
      else if (!near && t.sim[i]) {
        this.sim.removeNpc(t.sim[i]);
        t.sim[i] = 0;
      }
      if (t.sim[i]) t.solid = true;
      if (t.sim[i] && k < 64) {
        const o = k * 5, pb = this.poseBuf;
        pb[o] = t.sim[i];
        pb[o + 1] = c.x;
        pb[o + 2] = c.y;
        pb[o + 3] = c.z;
        pb[o + 4] = c.yaw;
        k++;
      }
    }
    return k;
  }

  /** The camera (last frame's view volume and position), set by the game: cars out of sight aren't drawn. */
  view: THREE.Frustum | null = null;
  eye = new THREE.Vector3();
  private ball = new THREE.Sphere(new THREE.Vector3(), 14);

  /** Seen, or near enough for its shadow to be. Trains further off than the haze reaches never are. */
  private shown(x: number, y: number, z: number) {
    if (!this.view) return true;
    const d = Math.hypot(x - this.eye.x, z - this.eye.z);
    if (d < 60) return true;
    this.ball.center.set(x, y + 2, z);
    return d < FAR && this.view.intersectsSphere(this.ball);
  }

  private render() {
    const n = { metro: 0, metroCab: 0, coach: 0, loco: 0 };
    const put = (kind: keyof typeof n, x: number, y: number, z: number, yaw: number, pitch: number, colour: string, flip: boolean) => {
      this.e.set(pitch, yaw, 0);
      this.q.setFromEuler(this.e);
      if (flip) this.q.multiply(this.flip);
      this.p.set(x, y, z);
      this.m.compose(this.p, this.q, this.one);
      const i = n[kind]++;
      for (const mm of this.meshes) {
        if (mm.kind !== kind) continue;
        mm.im.setMatrixAt(i, this.m);
        if (mm.tinted) mm.im.setColorAt(i, this.colourOf(colour));
      }
    };
    for (const t of this.trains) {
      if (t.line.underground || (this.view && Math.hypot(t.x - this.eye.x, t.z - this.eye.z) > FAR + this.trainLen(t.line) / 2 + 20)) continue;
      for (let i = 0; i < t.cars; i++) {
        const c = this.carPose(t, i);
        if (!this.shown(c.x, c.y, c.z)) continue;
        if (t.line.metro) {
          const cab = i === 0 || i === t.cars - 1;
          put(cab ? 'metroCab' : 'metro', c.x, c.y, c.z, c.yaw, c.pitch, t.line.colour, i === t.cars - 1);
        } else {
          // Locomotive in railway red and cream; coaches alternate LHB red and the odd blue ICF.
          const colour = i === 0 ? '#b3262b' : (i * 7 + this.trains.indexOf(t)) % 5 === 0 ? '#2f4f8f' : '#9e2a2b';
          put(i === 0 ? 'loco' : 'coach', c.x, c.y, c.z, c.yaw, c.pitch, colour, false);
        }
      }
    }
    for (const mm of this.meshes) {
      mm.im.count = n[mm.kind];
      mm.im.visible = mm.im.count > 0;
      if (mm.im.count) flushInstances(mm.im);
    }
  }

  /** Where each train is (for the map): centre, heading, colour. */
  positions() {
    return this.trains.map((t) => {
      const p = this.sample(t.line, t.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
      return { x: p.x, z: p.z, dx: p.dx * t.dir, dz: p.dz * t.dir, colour: t.line.colour, metro: t.line.metro, underground: t.line.underground };
    });
  }

  /** The nearest metro access point within r metres. */
  nearestAccess(x: number, z: number, r = 35) {
    let best: { name: string; x: number; z: number } | null = null, bd = r;
    for (const a of this.metroAccess) {
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  }

  /**
   * Stops running these trains (the car drove into another map): their bodies leave the sim,
   * and update brings them back. The caller takes the root out of the scene.
   */
  park() {
    for (const t of this.trains)
      t.sim.forEach((id, i) => {
        if (id) this.sim.removeNpc(id);
        t.sim[i] = 0;
        t.solid = false;
      });
    this.rumble = 0;
  }

  dispose() {
    for (const t of this.trains) for (const id of t.sim) if (id) this.sim.removeNpc(id);
    this.trains.length = 0;
    for (const mm of this.meshes) mm.im.dispose();
  }
}
