import { mapJson } from './mapJson';
import { retire } from '../render/retire';
import * as THREE from 'three/webgpu';
import type { SimBridge, FramedSim } from '../sim/SimBridge';
import { DelhiWorld, type MapAssets, type ZoneLink } from './delhi/DelhiWorld';
import { RoadGraph, type WorldJson } from './delhi/RoadGraph';
import { Rail } from './delhi/Rail';
import { Ramps } from './delhi/Ramps';
import { SpeedBreakers, MetroEntrances } from './delhi/StreetFeatures';
import { Boundary, type WallSign } from './delhi/Boundary';
import { crossingsOf, fmtDist, type Crossing } from '../ui/delhiMap';
import { Minimap } from '../ui/Minimap';
import { buildEvents } from '../game/events';
import { ZONES, UNJOINED } from './zones';

/**
 * Seamless borders between maps. Old Delhi, Central Delhi and Lodhi Road are separate builds that
 * meet exactly on a line of latitude (a seam: see scripts/map/zones.ts), each in its own
 * coordinates. A map's manifest lists its seams (`links`): where the line is, the stretch of it
 * that is open, and the offset that takes the neighbour's coordinates into this map's.
 *
 * The map being driven is the primary bundle, at the sim's origin. When the car comes within
 * PREPARE metres of an open seam, the neighbour is opened as the secondary bundle: placed at its
 * offset, its tiles streamed round the car in its own coordinates, its colliders added through a
 * framed sim (translated as they go in). Its pieces are built over several frames, and its shaders
 * compiled, while the car is still on the way. Once the car is CROSS metres past the line the game
 * hands over (Game.enterZone): the sim's origin shifts to the neighbour, the two bundles swap
 * roles, and traffic, people, the map, the walls, the trains and the events follow. Only the
 * primary and the one neighbour being approached are ever in memory.
 */

/** A map with everything the car drives through and the city runs on. */
export interface ZoneBundle {
  zone: string;
  /** This map's coordinates plus frame are the sim's (the map being driven has frame 0). */
  frame: { x: number; z: number };
  sim: FramedSim;
  world: DelhiWorld;
  graph: RoadGraph;
  rail: Rail;
  ramps: Ramps;
  breakers: SpeedBreakers;
  metro: MetroEntrances;
  boundary: Boundary;
  /** Every piece above, placed at the frame. */
  root: THREE.Group;
  /** The minimap's picture of this map, drawn a little at a time. */
  map: ReturnType<typeof Minimap.prepare>;
}

export interface ZoneContext {
  sim: SimBridge;
  assets: MapAssets;
  hooks: { night: (m: THREE.MeshStandardMaterial, max: number) => void; wet: (m: THREE.MeshStandardMaterial) => void };
}

/** Open the neighbour this close to a seam (m)... */
const PREPARE = 650;
/** ...and let it go this far away. */
const DROP = 950;
/** Hand over once the car is this far past the line (m). */
const CROSS = 3;
/** Ramps and speed breakers keep this far from a seam (the road goes on in the next map). */
const SEAM_CLEAR = 45;

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Distance from (x, z) to the open stretch of a seam. */
export function seamDistance(l: ZoneLink, x: number, z: number) {
  return Math.hypot(Math.max(0, l.span[0] - x, x - l.span[1]), z - l.at);
}

/**
 * Loads a map and builds what goes with it. `frame` places it (see ZoneBundle.frame). Sliced, it
 * builds a piece per frame, for a neighbour opened while driving.
 */
export async function openZone(ctx: ZoneContext, zone: string, at: { x: number; z: number }, sliced = false): Promise<ZoneBundle> {
  const base = `/maps/${zone}/`;
  const frame = { x: at.x, z: at.z };
  const sim = ctx.sim.framed(frame);
  const [world, graph] = await Promise.all([DelhiWorld.load(sim, ctx.assets, base), mapJson<WorldJson>(`${base}world.json`).then((j) => new RoadGraph(j))]);
  const step = sliced ? nextFrame : async () => {};
  try {
    graph.markSeams(world.links);
    await step();
    const rail = new Rail(graph, sim);
    await step();
    const seams = seamAvoid(world.links);
    const ramps = new Ramps(graph, sim, zone, rampAvoid(graph, world, rail, zone, seams));
    await step();
    // Speed breakers (clear of ramps, spawn points and seams) and the metro's street entrances.
    const breakers = new SpeedBreakers(graph, sim, zone, [
      ...ramps.list.map((r) => ({ x: r.x, z: r.z, r: 60 })),
      ...world.spawns.map((s) => ({ x: s.x, z: s.z, r: 30 })),
      ...seams,
    ]);
    await step();
    const stations = new Set(rail.metroStations.map((s) => `${s.x},${s.z}`));
    const metro = new MetroEntrances(graph, sim, rail.metroAccess.filter((a) => !stations.has(`${a.x},${a.z}`)));
    await step();
    // City walls round this map and the maps it joins, open where they meet.
    const boundary = new Boundary([world.bounds, ...world.links.map((l) => l.bounds)], sim, ctx.hooks);
    boundary.addSigns(wallSigns(graph, world, zone));
    const root = new THREE.Group();
    root.name = `zone-${zone}`;
    root.add(world.root, rail.root, ramps.root, breakers.root, metro.root, boundary.root);
    root.position.set(frame.x, 0, frame.z);
    const b: ZoneBundle = { zone, frame, sim, world, graph, rail, ramps, breakers, metro, boundary, root, map: Minimap.prepare(graph, world.links) };
    return b;
  } catch (e) {
    world.dispose();
    sim.removeAll();
    throw e;
  }
}

/** Takes a map out of the scene, the sim and memory. */
export function closeZone(b: ZoneBundle) {
  b.world.dispose();
  b.rail.dispose();
  b.boundary.dispose();
  b.sim.removeAll();
  for (const r of [b.rail.root, b.ramps.root, b.breakers.root, b.metro.root])
    retire(r);
  b.root.removeFromParent();
}

/** Moves a bundle by (dx, dz) in the sim (the sim's origin moved: see Game.enterZone). */
export function shiftZone(b: ZoneBundle, dx: number, dz: number) {
  b.frame.x += dx;
  b.frame.z += dz;
  b.root.position.set(b.frame.x, 0, b.frame.z);
  b.root.updateMatrixWorld(true);
}

/** Where the map's roads carry on into the next map (road ends on an open seam). */
export function roadCrossings(graph: RoadGraph, links: ZoneLink[]): Crossing[] {
  const ends: { x: number; z: number; rank: number; name: string }[] = [];
  for (const e of graph.edges) {
    if (e.pedestrian || e.cls === 'footway') continue;
    for (const n of [e.a, e.b]) {
      if (graph.adj[n].length !== 1) continue;
      const [x, z] = graph.nodePos(n);
      ends.push({ x, z, rank: e.rank, name: e.name ?? '' });
    }
  }
  return crossingsOf(links, ends);
}

/**
 * Where roads run into the city wall: the map's roads go on a little past its bounds, so each
 * crossing of a road with the bounds' edge (not on an open seam) is where the wall cuts it.
 */
export function wallCrossings(graph: RoadGraph, bounds: [number, number, number, number], links: ZoneLink[]) {
  const [x0, z0, x1, z1] = bounds;
  const out: { x: number; z: number; rank: number; side: 'north' | 'south' | 'east' | 'west' }[] = [];
  for (const e of graph.edges) {
    if (e.pedestrian || e.cls === 'footway' || e.rank < 1) continue;
    for (let i = 0; i < e.xs.length - 1; i++) {
      const ax = e.xs[i], az = e.zs[i], bx = e.xs[i + 1], bz = e.zs[i + 1];
      for (const [side, at] of [['south', z0], ['north', z1]] as const) {
        if ((az - at) * (bz - at) >= 0 || az === bz) continue;
        const x = ax + ((bx - ax) * (at - az)) / (bz - az);
        if (x < x0 || x > x1 || links.some((l) => l.side === side && x >= l.span[0] - 5 && x <= l.span[1] + 5)) continue;
        out.push({ x, z: at, rank: e.rank, side });
      }
      for (const [side, at] of [['east', x0], ['west', x1]] as const) {
        if ((ax - at) * (bx - at) >= 0 || ax === bx) continue;
        const z = az + ((bz - az) * (at - ax)) / (bx - ax);
        if (z < z0 || z > z1) continue;
        out.push({ x: at, z, rank: e.rank, side });
      }
    }
    // Roads the build cut on a seam line, past the open stretch: they end at the wall.
    for (const n of [e.a, e.b]) {
      if (graph.adj[n].length !== 1 || graph.seamNodes.has(n)) continue;
      const [x, z] = graph.nodePos(n);
      if (Math.abs(z - z0) < 1.5) out.push({ x, z: z0, rank: e.rank, side: 'south' });
      else if (Math.abs(z - z1) < 1.5) out.push({ x, z: z1, rank: e.rank, side: 'north' });
    }
  }
  return out;
}

/**
 * A direction board on the wall at the end of each bigger road the wall cuts: which way, and how
 * far, the nearest road into the next map is; at a wall with another (unjoined) part of Delhi
 * beyond it, that fast travel goes there; on a map no road joins, just that.
 */
function wallSigns(graph: RoadGraph, world: DelhiWorld, zone: string): WallSign[] {
  const [x0, z0, x1, z1] = world.bounds;
  const crossings = roadCrossings(graph, world.links);
  type End = { x: number; z: number; rank: number; side: 'north' | 'south' | 'east' | 'west' };
  const ends: End[] = wallCrossings(graph, world.bounds, world.links);
  // Bigger roads first; one board per 60 m of wall; side roads only where the big ones are few.
  ends.sort((a, b) => b.rank - a.rank);
  const kept: End[] = [];
  for (const e of ends) {
    if (e.rank < 2 && kept.length >= 12) break;
    if (!kept.some((k) => Math.hypot(k.x - e.x, k.z - e.z) < 60)) kept.push(e);
  }
  const name = (id: string) => (ZONES.find((z) => z.id === id)?.name ?? id).split(' & ')[0].toUpperCase();
  return kept.map((e) => {
    const n: [number, number] = e.side === 'south' ? [0, 1] : e.side === 'north' ? [0, -1] : e.side === 'east' ? [1, 0] : [-1, 0];
    const at: [number, number] = e.side === 'south' ? [e.x, z0] : e.side === 'north' ? [e.x, z1] : e.side === 'east' ? [x0, e.z] : [x1, e.z];
    const far = UNJOINED[zone]?.[e.side];
    const fast = far ? `${(ZONES.find((z) => z.id === far)?.name ?? far).split(' & ')[0]}: fast travel on the map` : '';
    let best: Crossing | null = null, bd = Infinity;
    for (const c of crossings) {
      const d = Math.hypot(c.x - e.x, c.z - e.z) * (1 + (5 - Math.min(5, c.rank)) * 0.06);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    if (!best) return { at, n, title: far ? name(far) : 'END OF MAP', arrow: 0 as const, lines: [far ? 'Not joined by road yet' : 'No road on from here', 'Fast travel: open the map'] };
    // Left or right as the driver facing the board sees it (their right is (n.z, −n.x)).
    const dx = best.x - e.x, dz = best.z - e.z;
    const arrow = dx * n[1] - dz * n[0] > 0 ? 1 : -1;
    const dist = fmtDist(Math.hypot(dx, dz));
    return { at, n, title: name(best.zone), arrow, lines: [`${best.name ? `via ${best.name} · ` : ''}${dist}`, ...(fast ? [fast] : [])] };
  });
}

function seamAvoid(links: ZoneLink[]) {
  const out: { x: number; z: number; r: number }[] = [];
  for (const l of links) for (let x = l.span[0]; x <= l.span[1] + 40; x += 40) out.push({ x, z: l.at, r: SEAM_CLEAR });
  return out;
}

/**
 * Where stunt ramps must not go: spawn points (you'd start facing one), event starts and
 * checkpoints, seams, and anywhere near a surface or elevated railway / metro line (tracks,
 * pillars in the median) or a station entrance.
 */
function rampAvoid(graph: RoadGraph, world: DelhiWorld, rail: Rail, zone: string, seams: { x: number; z: number; r: number }[]) {
  const out: { x: number; z: number; r: number }[] = [...seams];
  for (const s of world.spawns) out.push({ x: s.x, z: s.z, r: 60 });
  const hub = world.spawns.find((s) => /chandni/i.test(s.name)) ?? world.spawns[0];
  for (const e of buildEvents(graph, hub, zone)) {
    out.push({ x: e.start.x, z: e.start.z, r: 50 });
    for (const c of e.checkpoints) out.push({ x: c.x, z: c.z, r: 22 });
  }
  for (const l of rail.lines) {
    if (l.underground) continue;
    for (let i = 1; i < l.xs.length; i++) {
      const n = Math.max(1, Math.ceil(Math.hypot(l.xs[i] - l.xs[i - 1], l.zs[i] - l.zs[i - 1]) / 10));
      for (let k = 0; k < n; k++) out.push({ x: l.xs[i - 1] + ((l.xs[i] - l.xs[i - 1]) * k) / n, z: l.zs[i - 1] + ((l.zs[i] - l.zs[i - 1]) * k) / n, r: 18 });
    }
  }
  for (const a of rail.metroAccess) out.push({ x: a.x, z: a.z, r: 15 });
  return out;
}

export interface LinkHost {
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  readonly renderer: THREE.WebGPURenderer;
  /** Why the car can't cross now (an event, a private room), or null. */
  seamLock(): string | null;
  toast(text: string, seconds?: number): void;
  /** The car is past the line and the neighbour is ready: make it the map being driven. */
  cross(next: ZoneBundle): void;
}

/**
 * Watches the car's distance to the driven map's seams, opens and drops the neighbour, streams it
 * and decides when to hand over. Until the neighbour is ready, or while crossing is locked, a
 * barrier closes the seam.
 */
export class ZoneLinks {
  secondary: ZoneBundle | null = null;
  private opening: string | null = null;
  private compiled = false;
  private barrier: THREE.Mesh;
  private barrierId = 0;
  private barrierAt: ZoneLink | null = null;
  private toastTimer = 0;
  /** Neighbours that failed to load (not retried this session). */
  private failed = new Set<string>();

  constructor(private ctx: ZoneContext, private host: LinkHost) {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffa21a, emissive: 0x5a3000, roughness: 0.6 });
    this.barrier = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
    this.barrier.visible = false;
    this.barrier.castShadow = true;
    host.scene.add(this.barrier);
  }

  /** Call every frame with the car's position (sim coordinates) before the world streams. */
  update(primary: ZoneBundle, x: number, z: number, dt: number) {
    const links = primary.world.links;
    let near: ZoneLink | null = null, nd = Infinity;
    for (const l of links) {
      const d = seamDistance(l, x, z);
      if (d < nd) {
        nd = d;
        near = l;
      }
    }
    const sec = this.secondary;
    const secLink = sec ? links.find((l) => l.zone === sec.zone) ?? null : null;
    // Drop a neighbour the car has left behind (or one this map doesn't join).
    if (sec && (!secLink || seamDistance(secLink, x, z) > DROP)) {
      closeZone(sec);
      this.secondary = null;
      this.compiled = false;
    }
    if (!this.secondary && !this.opening && near && nd < PREPARE && !this.failed.has(near.zone)) void this.open(primary, near);

    const s = this.secondary;
    const link = s ? links.find((l) => l.zone === s.zone)! : null;
    let ready = false;
    if (s && link) {
      s.world.update(x - s.frame.x, z - s.frame.z, 1.5);
      s.metro.update(x - s.frame.x, z - s.frame.z);
      // Its trains run and show on its side of the line (its rail lines stop there, as ours do).
      s.rail.drive(dt);
      const drawn = s.map.step(1.5);
      if (drawn && !this.compiled) {
        this.compiled = true;
        // New materials (ramps, entrances, trains) compile now rather than on first sight. The
        // wall shows only after the handover: compileAsync skips hidden objects and gathers what
        // to compile before its first await, so it shows just for the call.
        const hidden = [s.rail.root, s.boundary.root].filter((o) => !o.visible);
        for (const o of hidden) o.visible = true;
        void this.host.renderer.compileAsync(s.root, this.host.camera, this.host.scene).catch(() => {});
        for (const o of hidden) o.visible = false;
      }
      ready = drawn && s.world.ready(x - s.frame.x, z - s.frame.z, 60);
    }
    // The seam the car is heading for: closed until its neighbour is ready, or while locked.
    // (Not once the car is already over the line: it only gets there by fast travel.)
    const before = near && (near.side === 'south' ? z - near.at : near.at - z) > 0.5;
    const lock = near && before && nd < 150 ? this.host.seamLock() : null;
    const closed = near && before && nd < 150 && (lock || !(s && near.zone === s.zone && ready)) ? near : null;
    this.setBarrier(closed);
    this.toastTimer -= dt;
    if (closed && nd < 45 && this.toastTimer <= 0) {
      this.toastTimer = 4;
      const name = zoneTitle(closed.zone);
      this.host.toast(lock ?? `Loading ${name}…`, 3);
    }
    if (!s || !link || !ready || lock) return;
    const past = link.side === 'south' ? link.at - z : z - link.at;
    if (past > CROSS && x > link.span[0] - 15 && x < link.span[1] + 15) {
      this.setBarrier(null);
      this.secondary = null;
      this.compiled = false;
      this.host.cross(s);
    }
  }

  /** After a handover: the map left behind stays loaded as the neighbour (drive back any time). */
  keep(b: ZoneBundle) {
    // (Its trains carry on as the neighbour's: see update.)
    b.rail.root.visible = true;
    this.secondary = b;
    this.compiled = true;
  }

  /** Drops the neighbour (fast travel elsewhere, or a reload of the map). */
  clear() {
    if (this.secondary) closeZone(this.secondary);
    this.secondary = null;
    this.compiled = false;
    this.setBarrier(null);
  }

  private async open(primary: ZoneBundle, l: ZoneLink) {
    this.opening = l.zone;
    try {
      const b = await openZone(this.ctx, l.zone, { x: primary.frame.x + l.offset[0], z: primary.frame.z + l.offset[1] }, true);
      // Still wanted? (The car may have turned back, crossed elsewhere or fast-travelled.)
      if (this.secondary || this.opening !== l.zone) return closeZone(b);
      b.boundary.root.visible = false;
      this.host.scene.add(b.root);
      b.root.updateMatrixWorld(true);
      this.secondary = b;
    } catch (e) {
      console.warn(`neighbour ${l.zone}:`, e);
      this.failed.add(l.zone);
    } finally {
      if (this.opening === l.zone) this.opening = null;
    }
  }

  private setBarrier(l: ZoneLink | null) {
    if (l === this.barrierAt) return;
    if (this.barrierId) this.ctx.sim.removeStatic(this.barrierId);
    this.barrierId = 0;
    this.barrierAt = l;
    this.barrier.visible = !!l;
    if (!l) return;
    // Just past the line, across the gap in the walls (the car is always this side of it).
    const len = l.span[1] - l.span[0] + 60, cx = (l.span[0] + l.span[1]) / 2;
    const bz = l.at + (l.side === 'south' ? -1.5 : 1.5);
    this.barrierId = this.ctx.sim.addBox([len / 2, 3, 0.4], [cx, 2, bz]);
    this.barrier.scale.set(len, 1.1, 0.5);
    this.barrier.position.set(cx, 0.55, bz);
  }
}

const zoneTitle = (id: string) => ZONES.find((z) => z.id === id)?.name ?? id;
