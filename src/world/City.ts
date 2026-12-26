import { fixed } from '../render/fixed';
import { mapJson } from './mapJson';
import * as THREE from 'three/webgpu';
import type { SimBridge } from '../sim/SimBridge';
import { DelhiWorld, type MapAssets } from './delhi/DelhiWorld';
import { RoadGraph, type WorldJson } from './delhi/RoadGraph';
import { Rail } from './delhi/Rail';
import { Ramps } from './delhi/Ramps';
import { SpeedBreakers, MetroEntrances } from './delhi/StreetFeatures';
import { RoadGates } from './delhi/Toll';
import { roadEndSigns } from './delhi/roadEnds';
import { Boundary } from './delhi/Boundary';
import { FarCity } from './delhi/FarCity';
import { paintFarGround } from './delhi/farGround';
import { MAT } from './delhi/materials';
import { Minimap } from '../ui/Minimap';
import { buildEvents } from '../game/events';
import { settleSpots } from './spots';
import { WORLD } from './zones';

/**
 * The city: every part of Delhi (scripts/map/zones.ts) as one map, put together by
 * scripts/map/merge.ts. The roads, the map screen and the GPS know all of it at once; the streets
 * themselves stream in round the car (DelhiWorld), so its size costs next to nothing per frame.
 */
export interface City {
  world: DelhiWorld;
  graph: RoadGraph;
  rail: Rail;
  ramps: Ramps;
  breakers: SpeedBreakers;
  metro: MetroEntrances;
  /** Level crossings and toll plazas. */
  gates: RoadGates;
  boundary: Boundary;
  /** The skyline beyond the loaded streets. */
  far: FarCity;
  /** Every piece above. */
  root: THREE.Group;
  /** The minimap's picture of the city, drawn a little at a time. */
  map: ReturnType<typeof Minimap.prepare>;
}

export interface CityContext {
  sim: SimBridge;
  assets: MapAssets;
  hooks: { night: (m: THREE.MeshStandardMaterial, max: number) => void; wet: (m: THREE.MeshStandardMaterial) => void };
}

export async function openCity({ sim, assets, hooks }: CityContext): Promise<City> {
  const [world, graph] = await Promise.all([
    DelhiWorld.load(sim, assets),
    mapJson<WorldJson>(`/maps/${WORLD.id}/world.json`).then((j) => new RoadGraph(j)),
  ]);
  const rail = new Rail(graph, sim);
  // Level crossings and toll plazas: first, as the roads rise a little over the tracks.
  const gates = new RoadGates(graph, rail, sim, hooks.night);
  settleSpots(world.spawns, graph, gates.tolls.spots);
  const ramps = new Ramps(graph, sim, WORLD.id, [...rampAvoid(graph, world, rail), ...gates.keepOff()]);
  // Speed breakers (clear of ramps and spawn points) and the metro's street entrances.
  const breakers = new SpeedBreakers(graph, sim, WORLD.id, [
    ...ramps.list.map((r) => ({ x: r.x, z: r.z, r: 60 })),
    ...world.spawns.map((s) => ({ x: s.x, z: s.z, r: 30 })),
    ...gates.keepOff(),
  ]);
  const stations = new Set(rail.metroStations.map((s) => `${s.x},${s.z}`));
  const metro = new MetroEntrances(graph, sim, rail.metroAccess.filter((a) => !stations.has(`${a.x},${a.z}`)));
  const boundary = new Boundary(world.rects, sim, hooks);
  boundary.addSigns(roadEndSigns(graph, world.rects));
  const far = new FarCity(graph, world.tileBoxes, world, world.tint(MAT.facadeA), world.tint(MAT.roof));
  paintFarGround(graph);
  const root = new THREE.Group();
  root.name = 'city';
  root.add(world.root, rail.root, ramps.root, breakers.root, metro.root, gates.root, boundary.root, far.root);
  // Ramps, speed breakers and metro entrances all over the city: some 2,700 parts, none of which moves.
  for (const g of [ramps.root, breakers.root, metro.root, gates.root, boundary.root]) fixed(g);
  boundary.root.traverse((o) => ((o as THREE.Object3D & { still?: boolean }).still = true));
  return { world, graph, rail, ramps, breakers, metro, gates, boundary, far, root, map: Minimap.prepare(graph) };
}

/**
 * Where stunt ramps must not go: spawn points (you'd start facing one), event starts and
 * checkpoints, and anywhere near a surface or elevated railway / metro line (tracks,
 * pillars in the median) or a station entrance.
 */
function rampAvoid(graph: RoadGraph, world: DelhiWorld, rail: Rail) {
  const out: { x: number; z: number; r: number }[] = [];
  for (const s of world.spawns) out.push({ x: s.x, z: s.z, r: 60 });
  const hub = world.spawns.find((s) => /chandni/i.test(s.name)) ?? world.spawns[0];
  for (const e of buildEvents(graph, hub, WORLD.id)) {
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
