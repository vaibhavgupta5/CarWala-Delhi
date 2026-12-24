import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SimBridge } from '../../sim/SimBridge';
import type { Edge, RoadGraph } from './RoadGraph';
import { prof, rampCollider, TOP_LEN } from './rampShape';

/**
 * Stunt ramps: two-sided steel ramps (a curved climb from each end to a short
 * flat top, so they jump either way) with hazard chevrons, dropped on straight
 * stretches of roads around the map. Placement is seeded by the zone, so the same ramps are in the same
 * places every visit. Each ramp is a static collider; traffic steers round
 * it (see Traffic.obstacles). The profile and collider are in rampShape.ts.
 */

export interface Ramp {
  edge: Edge;
  /** Centre along the edge, lateral offset (a→b frame, + = left); `rise` only orients the model (both ends climb). */
  s: number;
  lat: number;
  rise: 1 | -1;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Road gradient along the ramp's +z (rise per metre): the ramp is tilted to lie on the road. */
  grade: number;
  len: number;
  width: number;
  height: number;
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Free road beside a ramp that the widest traffic (a bus, 2.5 m) needs to steer past it:
 * Traffic.avoid keeps 0.45 m off the ramp and 0.15 m off the kerb (plus 5 cm to spare).
 */
const PASS = 2 * 1.25 + 0.45 + 0.15 + 0.05;

function hazardTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f2c200';
  g.fillRect(0, 0, 256, 32);
  g.fillStyle = '#141414';
  for (let x = -32; x < 288; x += 32) {
    g.beginPath();
    g.moveTo(x, 32);
    g.lineTo(x + 16, 32);
    g.lineTo(x + 48, 0);
    g.lineTo(x + 32, 0);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Diamond-plate steel: a small tile of raised lozenges. */
function plateTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8b9096';
  g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 16)
    for (let x = (y / 16) % 2 ? 8 : 0; x < 128; x += 16) {
      g.save();
      g.translate(x + 4, y + 8);
      g.rotate(((y / 16) % 2 ? 1 : -1) * 0.8);
      g.fillStyle = '#b3b8be';
      g.fillRect(-5, -1.2, 10, 2.4);
      g.fillStyle = '#5d6268';
      g.fillRect(-5, 1.2, 10, 0.8);
      g.restore();
    }
  // Scuffs from tyres.
  g.globalAlpha = 0.25;
  g.fillStyle = '#2a2a2a';
  for (let i = 0; i < 6; i++) g.fillRect(20 + i * 15, 0, 6, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Ramp geometry in its own frame: climbs from both ends (z = ±L/2) to a flat top in the middle, base at y = 0. */
function rampGeometry(L: number, W: number, H: number) {
  const N = 30;
  // Deck: a curved strip.
  const deckPos: number[] = [], deckUv: number[] = [], deckIdx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, z = -L / 2 + t * L, y = prof(z, L, H) + 0.02;
    deckPos.push(-W / 2, y, z, W / 2, y, z);
    deckUv.push(0, t * L * 0.6, W * 0.6, t * L * 0.6);
    if (i) {
      const a = (i - 1) * 2;
      deckIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
  deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(deckUv, 2));
  deckGeo.setIndex(deckIdx);
  deckGeo.computeVertexNormals();

  // Side panels and the back: steel sheet.
  const sides: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, z = -L / 2 + t * L;
      pos.push(sx * W / 2, 0, z, sx * W / 2, prof(z, L, H), z);
      if (i) {
        const a = (i - 1) * 2;
        if (sx > 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    sides.push(g.toNonIndexed());
  }
  // Base rails along the bottom (the sides close the rest).
  const frame: THREE.BufferGeometry[] = [];
  for (const fx of [-W / 2 + 0.25, 0, W / 2 - 0.25]) frame.push(new THREE.BoxGeometry(0.07, 0.07, L * 0.95).translate(fx, 0.04, 0).toNonIndexed());
  // Hazard bands: along both deck edges and across the lip.
  const bands: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, z = -L / 2 + t * L, y = prof(z, L, H) + 0.03;
      pos.push(sx * (W / 2 - 0.22), y, z, sx * W / 2, y, z);
      uv.push(t * L * 1.2, 0, t * L * 1.2, 1);
      if (i) {
        const a = (i - 1) * 2;
        if (sx > 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    bands.push(g.toNonIndexed());
  }
  // Chevron boards across the top, at each end of the flat, facing each approach.
  for (const sz of [-1, 1]) bands.push(new THREE.BoxGeometry(W, 0.03, 0.18).translate(0, H + 0.035, sz * (TOP_LEN / 2 - 0.09)).toNonIndexed());
  return {
    deck: deckGeo,
    sides: mergeGeometries(sides.map((g) => { g.deleteAttribute('uv'); return g; }))!,
    frame: mergeGeometries(frame.map((g) => { g.deleteAttribute('uv'); return g; }))!,
    bands: mergeGeometries(bands.map((g) => { if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2)); return g; }))!,
  };
}

export class Ramps {
  readonly root = new THREE.Group();
  readonly list: Ramp[] = [];
  private colliders: number[] = [];

  /**
   * `avoid`: places a ramp must keep clear of (spawn points, event starts and checkpoints,
   * low rail and metro tracks, station entrances), each with its own radius. Ramps also stay
   * well inside the map bounds: roads run on past the city wall, and a ramp out there would
   * be unreachable or butt into the wall.
   */
  constructor(graph: RoadGraph, private sim: SimBridge, zone: string, avoid: { x: number; z: number; r: number }[] = []) {
    this.root.name = 'ramps';
    let seed = 0;
    for (const ch of zone) seed = (seed * 31 + ch.charCodeAt(0)) | 0;
    const rnd = mulberry32(seed ^ 0x5eed);
    const tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 }, tmp2 = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    const cands = graph.edges.filter((e) => !e.pedestrian && e.rank >= 1 && e.halfW >= 3.0 && e.len >= 75 && e.cls !== 'service' && e.cls !== 'footway');
    // Shuffle (seeded), then take straight, clear stretches far enough apart.
    for (let i = cands.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [cands[i], cands[j]] = [cands[j], cands[i]];
    }
    const total = cands.reduce((s, e) => s + e.len, 0);
    const want = Math.max(16, Math.min(260, Math.round(total / 900)));
    const W = 3.3, TOP = TOP_LEN;
    // Places to avoid, filed under every 48 m square they reach into: a map has thousands (every
    // few metres of track), and each spot tried only needs the ones around it.
    const CELL = 48, near = new Map<number, typeof avoid>();
    const cell = (cx: number, cz: number) => (cx + 4096) * 8192 + (cz + 4096);
    for (const a of avoid)
      for (let cx = Math.floor((a.x - a.r) / CELL); cx <= Math.floor((a.x + a.r) / CELL); cx++)
        for (let cz = Math.floor((a.z - a.r) / CELL); cz <= Math.floor((a.z + a.r) / CELL); cz++) {
          const k = cell(cx, cz), l = near.get(k);
          if (l) l.push(a);
          else near.set(k, [a]);
        }
    // Full-size jumps first, then small ones (lower, with a shorter landing) for the old city's
    // short blocks. L is each slope's length; a ramp is two slopes and a flat top.
    const PASSES = [
      { L: 6.2, H: 1.35, fly: 36, land: 30, ahead: 42, edge: 30 },
      { L: 4.4, H: 0.8, fly: 24, land: 20, ahead: 28, edge: 18 },
      { L: 3.4, H: 0.55, fly: 18, land: 15, ahead: 20, edge: 14 },
    ];
    for (const P of PASSES) {
    const L = P.L, H = P.H;
    // A few tries per road at different spots: the clearance rules below turn a lot down.
    for (const e of cands) for (let attempt = 0; attempt < 8; attempt++) {
      if (this.list.length >= want) break;
      if (e.len < 2 * P.ahead + 4) break;
      const s = P.edge + rnd() * (e.len - 2 * P.edge);
      graph.sample(e, s - 14, tmp);
      graph.sample(e, s + 14, tmp2);
      const straight = tmp.dx * tmp2.dx + tmp.dz * tmp2.dz;
      if (straight < 0.995 || Math.abs(tmp2.y - tmp.y) > 0.6) continue;
      // Which way it faces decides where the run-up and the landing are.
      const rise: 1 | -1 = e.oneway ? 1 : rnd() < 0.5 ? 1 : -1;
      // Dead straight over the whole flight path, not just at the ramp: a car flies in a
      // straight line, so where the road bends it would land on the kerb, a lamp or a shop.
      // Two-sided: a car can come from either end, so the flight path runs both ways.
      if (s - P.fly < 0 || s + P.fly > e.len) continue;
      graph.sample(e, s, tmp);
      const fx = tmp.dx * rise, fz = tmp.dz * rise;
      let bent = false;
      for (let d = -P.fly; d <= P.fly && !bent; d += 4) {
        graph.sample(e, s + d * rise, tmp2);
        if (Math.abs((tmp2.x - tmp.x) * fz - (tmp2.z - tmp.z) * fx) > 0.5) bent = true;
      }
      if (bent) continue;
      // Room: the whole width free of buildings for the ramp and the landing beyond.
      let clear = true;
      for (let d = -P.land; d <= P.land && clear; d += 3) {
        const ss = s + d * rise;
        if (ss < 2 || ss > e.len - 2) { clear = false; break; }
        if (graph.clearance(e, ss, 1) < e.halfW - 0.3 || graph.clearance(e, ss, -1) < e.halfW - 0.3) clear = false;
      }
      if (!clear) continue;
      graph.sample(e, s, tmp);
      if (this.list.some((r) => Math.hypot(r.x - tmp.x, r.z - tmp.z) < 140)) continue;
      // Not near a junction either end (cross traffic, turning cars, people crossing, corner
      // lamps and shopfronts): 28 m of road behind it, and 45 m ahead so the car lands on this
      // road rather than in the junction.
      if (Math.min(s, e.len - s) < P.ahead) continue;
      // Run-up, ramp and landing (about 12 m before to 30 m past) all well inside the walls,
      // and clear of everything on the avoid list.
      const [bx0, bz0, bx1, bz1] = graph.bounds;
      let blocked = false;
      for (let d = -P.fly + 2; d <= P.fly - 2 && !blocked; d += 5) {
        graph.sample(e, Math.max(0, Math.min(e.len, s + d * rise)), tmp2);
        if (tmp2.x < bx0 + 60 || tmp2.x > bx1 - 60 || tmp2.z < bz0 + 60 || tmp2.z > bz1 - 60) blocked = true;
        for (const a of near.get(cell(Math.floor(tmp2.x / CELL), Math.floor(tmp2.z / CELL))) ?? []) if ((tmp2.x - a.x) ** 2 + (tmp2.z - a.z) ** 2 < a.r * a.r) blocked = true;
      }
      if (blocked) continue;
      // Wide roads: on the centre line (facades 3.8 m+ off the ramp's edge). Narrower: hugging
      // the side with more open footpath, and only if no building comes within 2.4 m of that
      // kerb along the run-up, ramp and landing: shopfront awnings, chhajjas and AC units hang
      // off the facades, and a car leaving the ramp beside them would fly straight into them.
      let side: 1 | -1 = 1;
      if (e.halfW < 5.5) {
        const room = (sd: 1 | -1) => {
          let m = Infinity;
          for (let d = -P.land; d <= P.land; d += 3) m = Math.min(m, graph.walkway(e, s + d * rise, sd));
          return m;
        };
        const l = room(1), r = room(-1);
        side = l >= r ? 1 : -1;
        if (Math.max(l, r) < e.halfW + 2.4) continue;
      }
      // Close to the kerb (0.3 m), so the far side keeps the widest gap it can.
      const lat = e.halfW >= 5.5 ? 0 : side * (e.halfW - W / 2 - 0.3);
      // Traffic must be able to get round it: a bus needs PASS metres of road on one side.
      if (e.halfW - Math.abs(lat) - W / 2 < PASS && e.halfW + Math.abs(lat) - W / 2 < PASS) continue;
      const x = tmp.x + tmp.dz * lat, z = tmp.z - tmp.dx * lat;
      const yaw = Math.atan2(tmp.dx * rise, tmp.dz * rise);
      // Lie on the road: tilt to its gradient between the two lips, so neither end stands proud
      // of a sloping road (a lip a wheel catches) or is buried in it.
      const len = 2 * L + TOP;
      const yA = graph.sample(e, s - (len / 2) * rise, tmp2).y, yB = graph.sample(e, s + (len / 2) * rise, tmp2).y;
      this.list.push({ edge: e, s, lat, rise, x, y: tmp.y + 0.03, z, yaw, grade: (yB - yA) / len, len, width: W, height: H * (0.85 + rnd() * 0.3) });
      break;
    }
    }
    this.build();
  }

  private build() {
    const plate = new THREE.MeshStandardMaterial({ map: plateTexture(), roughness: 0.45, metalness: 0.85 });
    const sheet = new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.55, metalness: 0.7 });
    const frame = new THREE.MeshStandardMaterial({ color: 0x1c1f22, roughness: 0.6, metalness: 0.6 });
    const hazard = new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.6 });
    const geos = new Map<string, ReturnType<typeof rampGeometry>>();
    for (const r of this.list) {
      const h = Math.round(r.height * 20) / 20, key = `${r.len}:${h}`;
      if (!geos.has(key)) geos.set(key, rampGeometry(r.len, r.width, h));
      const g = geos.get(key)!;
      const grp = new THREE.Group();
      grp.position.set(r.x, r.y, r.z);
      // Yaw, then the road's gradient as a pitch about the ramp's own x axis.
      grp.rotation.set(-Math.atan(r.grade), r.yaw, 0, 'YXZ');
      for (const [geo, mat, shadow] of [[g.deck, plate, true], [g.sides, sheet, true], [g.frame, frame, false], [g.bands, hazard, false]] as const) {
        const m = new THREE.Mesh(geo, mat);
        m.castShadow = shadow;
        m.receiveShadow = true;
        grp.add(m);
      }
      grp.updateMatrixWorld(true);
      this.root.add(grp);
      this.groups.push(grp);
      const c = rampCollider({ ...r, height: h });
      const id = this.sim.addTrimesh(c.pos, c.idx, 0, true);
      if (id) this.colliders.push(id);
    }
  }

  private groups: THREE.Group[] = [];
  /** Only the ones near the car draw. */
  update(x: number, z: number) {
    for (const g of this.groups) g.visible = (g.position.x - x) ** 2 + (g.position.z - z) ** 2 < 420 * 420;
  }

  /** Footprints in each edge's frame, for traffic to steer round. */
  obstacles() {
    return this.list.map((r) => ({ edge: r.edge.id, s0: r.s - r.len / 2 - 1, s1: r.s + r.len / 2 + 1, l0: r.lat - r.width / 2, l1: r.lat + r.width / 2 }));
  }
}
