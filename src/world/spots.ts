import type { Edge, RoadGraph } from './delhi/RoadGraph';

export interface Start {
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  area: string;
  /** A toll plaza: where its booths are (the spot is on the way in). */
  toll?: { x: number; z: number };
}

/** Height of a car's chassis over the road it is put down on. */
export const DROP = 1.23;
const at = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

/**
 * The toll plazas join the fast-travel spots, and every spot on a flyover takes its height from the
 * road as it is now: put down inside the deck, the car fell to the ground under it.
 */
export function settleSpots(spots: Start[], graph: RoadGraph, tolls: readonly Start[]) {
  for (const t of tolls) if (!spots.some((s) => s.name === t.name)) spots.push({ ...t, y: t.y + DROP });
  for (const s of spots) {
    if (s.y < DROP + 1) continue;
    const n = graph.nearest(s.x, s.z, 15, (e) => e.ys.some((v) => v > 1));
    if (n) s.y = graph.sample(n.edge, n.s, at).y + DROP;
  }
}

/**
 * Where to put a car down for any place in the city: on a proper street near it (a lane only when
 * there is nothing else), in the left lane, facing the way the place lies. Null: no road near.
 */
export function startNear(graph: RoadGraph, x: number, z: number): Omit<Start, 'name' | 'area'> | null {
  const car = (e: Edge) => !e.pedestrian && e.len > 14 && !/foot|path|steps|cycle/.test(e.cls);
  const n = graph.nearest(x, z, 120, (e) => car(e) && e.rank >= 1) ?? graph.nearest(x, z, 120, car) ?? graph.nearest(x, z, 600, (e) => car(e) && e.rank >= 1) ?? graph.nearest(x, z, 600, car);
  if (!n) return null;
  // Not on the junction itself.
  graph.sample(n.edge, Math.max(6, Math.min(n.edge.len - 6, n.s)), at);
  const back = !n.edge.oneway && (x - at.x) * at.dx + (z - at.z) * at.dz < 0 ? -1 : 1, dx = at.dx * back, dz = at.dz * back;
  const left = n.edge.oneway || n.edge.halfW < 2.8 ? 0 : n.edge.halfW * 0.45;
  return { x: at.x + dz * left, y: at.y + DROP, z: at.z - dx * left, yaw: Math.atan2(dx, dz) };
}
