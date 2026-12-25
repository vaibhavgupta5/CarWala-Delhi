import type { Edge, RoadGraph } from './RoadGraph';
import type { WallSign } from './Boundary';

/**
 * Signs for the flyovers that run up to the city wall: a board on the wall at the deck's end, and
 * one beside the foot of the ramp, so nobody climbs a deck that leads out of the map unawares.
 */
export function roadEndSigns(graph: RoadGraph, rects: readonly (readonly number[])[]): WallSign[] {
  const inside = (x: number, z: number, m = 0) => rects.some((r) => x > r[0] + m && x < r[2] - m && z > r[1] + m && z < r[3] - m);
  const out: WallSign[] = [];
  const footed = new Set<number>();
  // Most roads stay well inside one part of the city: their ends and their length say so at once.
  const deep = (e: Edge) => rects.some((r) => Math.min(e.xs[0] - r[0], r[2] - e.xs[0], e.zs[0] - r[1], r[3] - e.zs[0]) > e.len + 2);
  for (const e of graph.edges) {
    if (e.out === 2 || deep(e) || e.ys.every((y) => y < 2)) continue;
    for (const dir of e.oneway ? [1] : [1, -1]) {
      const end = crossing(e, dir, inside);
      if (!end || end.y < 2) continue;
      // (Flat on the wall, whichever way the road meets it.)
      const nx = inside(end.x + 1.5, end.z) ? 1 : inside(end.x - 1.5, end.z) ? -1 : 0, nz = inside(end.x, end.z + 1.5) ? 1 : -1;
      const flat = inside(end.x + 1.5, end.z) !== inside(end.x - 1.5, end.z);
      out.push({ at: [end.x, end.z], n: flat ? [nx, 0] : [0, nz], y: end.y + (end.y > 10 ? 1.9 : 4), // (a deck higher than the wall gets it as a barrier)
         title: 'Road ends', arrow: 0, warn: true, lines: ['शहर की सीमा · City limits'] });
      const across = Math.max(0.35, Math.abs(flat ? end.dx : end.dz));
      out.push({ at: [end.x, end.z], n: flat ? [nx, 0] : [0, nz], y: end.y + 0.75, bar: (2 * e.halfW) / across, title: '', arrow: 0, lines: [] });
      const foot = upstream(graph, e, dir);
      if (!foot || footed.has(foot.e.id) || leadsDown(graph, foot.e, foot.dir, inside)) continue;
      footed.add(foot.e.id);
      const at = beside(graph, foot);
      if (at) out.push({ at, n: [-foot.dx, -foot.dz], stand: true, warn: true, title: 'No way through', arrow: 0, lines: ['आगे रास्ता बंद है', 'Flyover ends at the city limits'] });
    }
  }
  return out;
}

type Point = { x: number; y: number; z: number; dx: number; dz: number };

/** Where a road, followed one way, leaves the city (or ends on its edge). */
function crossing(e: Edge, dir: number, inside: (x: number, z: number, m?: number) => boolean): Point | null {
  const n = e.xs.length, at = (i: number) => (dir > 0 ? i : n - 1 - i);
  if (!inside(e.xs[at(0)], e.zs[at(0)])) return null;
  for (let i = 1; i < n; i++) {
    const a = at(i - 1), b = at(i), L = e.cum[b] - e.cum[a];
    const steps = Math.max(1, Math.ceil(Math.abs(L) / 2));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps, x = e.xs[a] + (e.xs[b] - e.xs[a]) * t, z = e.zs[a] + (e.zs[b] - e.zs[a]) * t;
      // (The parts' edges are where decks are cut: half a metre in counts as out.)
      if (!inside(x, z, 0.5) && !joined(x, z, inside)) {
        const l = Math.hypot(e.xs[b] - e.xs[a], e.zs[b] - e.zs[a]) || 1;
        return { x, y: e.ys[a] + (e.ys[b] - e.ys[a]) * t, z, dx: (e.xs[b] - e.xs[a]) / l, dz: (e.zs[b] - e.zs[a]) / l };
      }
    }
  }
  return null;
}

/** On a line between two parts of the city, not on its outer edge. */
const joined = (x: number, z: number, inside: (x: number, z: number, m?: number) => boolean) =>
  (inside(x + 1, z) && inside(x - 1, z)) && (inside(x, z + 1) && inside(x, z - 1));

/** The foot of the ramp that leads to a deck, going back against the traffic. */
function upstream(graph: RoadGraph, e: Edge, dir: number): (Point & { e: Edge; dir: number }) | null {
  const seen = new Set<number>();
  for (let hops = 0; hops < 12; hops++) {
    seen.add(e.id);
    const n = e.xs.length, at = (i: number) => (dir > 0 ? i : n - 1 - i);
    for (let i = n - 1; i >= 0; i--) if (e.ys[at(i)] < 0.4) {
      const a = at(i), b = at(Math.min(n - 1, i + 1)), p = at(Math.max(0, i - 1)), q = i === n - 1 ? p : a, r = i === n - 1 ? a : b;
      const l = Math.hypot(e.xs[r] - e.xs[q], e.zs[r] - e.zs[q]) || 1;
      return { e, dir, x: e.xs[a], y: 0, z: e.zs[a], dx: (e.xs[r] - e.xs[q]) / l, dz: (e.zs[r] - e.zs[q]) / l };
    }
    const node = dir > 0 ? e.a : e.b;
    const prev = graph.adj[node].map((id) => graph.edges[id]).filter((f) => !seen.has(f.id) && (!f.oneway || f.b === node)).sort((f, g) => g.halfW - f.halfW)[0];
    if (!prev) return null;
    dir = prev.b === node ? 1 : -1;
    e = prev;
  }
  return null;
}

/** From the foot of a ramp: does the deck come down again somewhere inside the city? */
function leadsDown(graph: RoadGraph, from: Edge, dir0: number, inside: (x: number, z: number) => boolean) {
  const seen = new Set<number>([from.id]), stack: [Edge, number][] = [[from, dir0]];
  while (stack.length) {
    const [e, dir] = stack.pop()!, node = dir > 0 ? e.b : e.a;
    if (!inside(graph.nodes[node * 3], graph.nodes[node * 3 + 1])) continue;
    if (graph.nodes[node * 3 + 2] < 0.4) return true;
    for (const id of graph.adj[node]) {
      const f = graph.edges[id];
      if (seen.has(id) || (f.oneway && f.a !== node)) continue;
      seen.add(id);
      stack.push([f, f.a === node ? 1 : -1]);
    }
  }
  return false;
}

/** A place for the board next to the ramp's foot, clear of every lane: on the left first, as drivers here look. */
function beside(graph: RoadGraph, f: Point & { e: Edge }): [number, number] | null {
  for (const back of [2, 14, 26]) for (const o of [3.2, 4.5, 6]) for (const side of [1, -1]) {
    // (Left of the way driven is +(dz, -dx).)
    const s = side * (f.e.halfW + o), x = f.x - f.dx * back + f.dz * s, z = f.z - f.dz * back - f.dx * s;
    // (`nearest` gives the closest road the filter lets through: any whose edge is within 2.4 m says no.)
    let free = true;
    graph.nearest(x, z, 24, (e) => {
      for (let i = 0; free && i < e.xs.length - 1; i++) {
        const dx = e.xs[i + 1] - e.xs[i], dz = e.zs[i + 1] - e.zs[i];
        const t = Math.max(0, Math.min(1, ((x - e.xs[i]) * dx + (z - e.zs[i]) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - e.xs[i] - dx * t, z - e.zs[i] - dz * t) < e.halfW + 2.4) free = false;
      }
      return false;
    });
    if (free) return [x, z];
  }
  return null;
}
