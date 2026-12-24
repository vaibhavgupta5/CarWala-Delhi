/**
 * The hand-placed events of the newer parts of the city (Ring Road, NH-48, the airport): routes them
 * along the built roads and writes src/game/events.city.json, which the game reads. Run it once when
 * events are added; the ones already in the file keep their route (their records depend on it), unless named.
 *
 * Run: node --import ./scripts/traffic-sim-hooks.mjs scripts/city-events.ts [id,id to place again | all]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { RoadGraph, type Edge } from '../src/world/delhi/RoadGraph.ts';
import type { EventDef, EventKind } from '../src/game/events.ts';

interface Plan {
  id: string;
  kind: EventKind;
  name: string;
  /** Points on the way: a road's name or class and a spot near it in the city's metres. A circuit comes back to the first. */
  via: [road: string, x: number, z: number][];
  laps?: number;
  /** Average speed for gold (m/s), checkpoint spacing (m) and prize against the usual. */
  pace: number;
  step: number;
  mult?: number;
  rivals?: number;
  /** A straight on open ground (the two `via` points as they are): half its width. */
  strip?: number;
}

const NH = 'Delhi-Gurugram Expressway', RING = 'Mahatma Gandhi Marg';
const PLANS: Plan[] = [
  { id: 'link:sprint0', kind: 'sprint', name: 'South Ex Sprint', via: [[RING, -4500, -3560], [RING, -1200, -3390]], pace: 18, step: 380 },
  { id: 'link:sprint1', kind: 'sprint', name: 'Ring Road to Dhaula Kuan', via: [[RING, -2300, -3400], [RING, 400, -2500], [RING, 1200, -900]], pace: 20, step: 480 },
  { id: 'link:timetrial0', kind: 'timetrial', name: 'Barapullah Flyover Attack', via: [['trunk', -3000, -2980], ['trunk', -6800, -1450]], pace: 25, step: 420 },
  { id: 'link:circuit0', kind: 'circuit', name: 'Kidwai Nagar Lap', via: [['Maharaja Agrasen Marg', -2386, -2875], ['Brigadier Hoshiar Singh Marg', -2705, -2282], ['tertiary', -2114, -2237]], laps: 2, pace: 15, step: 300 },
  { id: 'link:circuit1', kind: 'circuit', name: 'Lajpat Nagar Lap', via: [['Feroze Gandhi Road', -6055, -3510], ['Arya Samaj Marg', -5730, -3030], ['Veer Savarkar Marg', -5602, -3140]], laps: 2, pace: 13, step: 260 },
  { id: 'highway:sprint0', kind: 'sprint', name: 'Dhaula Kuan to Mahipalpur', via: [['trunk', 1900, -950], [NH, 3300, -1700], [NH, 5100, -5500]], pace: 26, step: 600 },
  { id: 'highway:sprint1', kind: 'sprint', name: 'Expressway Homeward', via: [[NH, 5100, -5500], [NH, 3300, -1700], ['trunk', 1900, -950]], pace: 26, step: 600 },
  { id: 'highway:sprint2', kind: 'sprint', name: 'Nelson Mandela Dash', via: [['Nelson Mandela Marg', 1000, -4600], ['Nelson Mandela Marg', 2300, -6450]], pace: 19, step: 380 },
  { id: 'highway:timetrial0', kind: 'timetrial', name: 'NH-48 Flat Out', via: [[NH, 3300, -1800], [NH, 5100, -5500]], pace: 32, step: 700 },
  // Runway 09/27: no planes use it (see public/maps/airport/airport.json; the speed run is on 11R).
  { id: 'airport:drag0', kind: 'sprint', name: 'Runway Drag', via: [['', 8741, -3270.3], ['', 7741.3, -3295.6]], pace: 34.5, step: 500, mult: 2, rivals: 2, strip: 12 },
  { id: 'airport:circuit0', kind: 'circuit', name: 'Terminal 3 Lap', via: [['secondary_link', 7214, -5318], ['secondary', 8374, -5050], ['secondary', 7731, -4987]], laps: 2, pace: 18, step: 420 },
  { id: 'airport:sprint0', kind: 'sprint', name: 'Airport Perimeter Run', via: [['tertiary', 10640, -4420], ['tertiary', 11700, -5920], ['tertiary', 8400, -6895]], pace: 20, step: 600 },
  { id: 'highway:circuit0', kind: 'circuit', name: 'Vasant Vihar Lap', via: [['Paschimi Marg', 2052, -3635], ['Poorvi Marg', 1465, -4379], ['Poorvi Marg', 1158, -4285]], laps: 2, pace: 15, step: 330 },
];

const root = new URL('../', import.meta.url), file = new URL('src/game/events.city.json', root);
const graph = new RoadGraph(JSON.parse(readFileSync(new URL('public/maps/delhi/world.json', root), 'utf8')));
const old: { delhi: EventDef[] } = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { delhi: [] };
const again = new Set((process.argv[2] ?? '').split(','));
const r2 = (v: number) => Math.round(v * 100) / 100;

const out = PLANS.flatMap((p) => {
  const was = old.delhi.find((e) => e.id === p.id);
  if (was && !again.has(p.id) && !again.has('all')) return [was];
  const pts = p.via.map(([road, x, z], i) => {
    if (p.strip) return { x, z };
    // On the carriageway that goes the race's way.
    const last = i + 1 === p.via.length, to = p.via[last ? (p.kind === 'circuit' ? 0 : i) : i + 1], from = p.via[last && p.kind !== 'circuit' ? i - 1 : i];
    const dx = to[1] - from[1], dz = to[2] - from[2];
    const ok = (e: Edge) => (e.name === road || e.cls === road) && !e.pedestrian && (!e.oneway || p.kind === 'circuit' || (e.xs[e.xs.length - 1] - e.xs[0]) * dx + (e.zs[e.zs.length - 1] - e.zs[0]) * dz > 0);
    const n = graph.nearest(x, z, 900, ok);
    if (!n) {
      console.log(`${p.id}: no ${road} near ${x}, ${z}`);
      return { x, z };
    }
    const s = graph.sample(n.edge, n.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
    return { x: s.x, z: s.z };
  });
  if (p.kind === 'circuit') pts.push(pts[0]);
  let route: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const seg = p.strip ? [pts[0].x, pts[0].z, pts[1].x, pts[1].z] : graph.route(pts[i - 1].x, pts[i - 1].z, pts[i].x, pts[i].z);
    if (!seg) {
      console.log(`${p.id}: no way from`, pts[i - 1], 'to', pts[i]);
      return [];
    }
    route = route.length ? route.concat(seg.slice(2)) : seg;
  }
  // Every `step` metres, exactly on the line (long straight edges have few points).
  let len = 0, turn = 0;
  const cps: { x: number; z: number }[] = [], total = route.reduce((a, _, i) => (i > 1 && i % 2 === 0 ? a + Math.hypot(route[i] - route[i - 2], route[i + 1] - route[i - 1]) : a), 0);
  const n = Math.max(2, Math.round(total / p.step));
  for (let i = 2, k = 1; i < route.length; i += 2) {
    const x0 = route[i - 2], z0 = route[i - 1], d = Math.hypot(route[i] - x0, route[i + 1] - z0);
    if (i + 2 < route.length && d > 0.5) {
      const a = Math.atan2(route[i] - x0, route[i + 1] - z0), b = Math.atan2(route[i + 2] - route[i], route[i + 3] - route[i + 1]);
      turn += Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
    }
    for (; k < n && len + d >= (k * total) / n; k++) {
      const f = ((k * total) / n - len) / d;
      cps.push({ x: r2(x0 + (route[i] - x0) * f), z: r2(z0 + (route[i + 1] - z0) * f) });
    }
    len += d;
  }
  cps.push({ x: r2(route[route.length - 2]), z: r2(route[route.length - 1]) });
  const laps = p.laps ?? 1, all = total * laps, gold = Math.round(all / p.pace), base = Math.round((all * 0.9 * (p.mult ?? 1)) / 50) * 50;
  console.log(`${p.id.padEnd(20)} ${Math.round(all)} m, ${cps.length} checkpoints, gold ${gold} s, turning ${((turn / total) * 1000).toFixed(1)} rad/km, straight line ${Math.round(Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z))} m`);
  const e: EventDef = {
    id: p.id, kind: p.kind, name: p.name, start: { x: r2(route[0]), z: r2(route[1]), yaw: Math.round(Math.atan2(route[2] - route[0], route[3] - route[1]) * 1e4) / 1e4 }, checkpoints: cps, laps,
    medals: [gold, Math.round(gold * 1.18), Math.round(gold * 1.4)], reward: [base * 2, Math.round(base * 1.3), base], length: r2(all),
  };
  if (p.rivals) e.rivals = p.rivals;
  if (p.strip) e.strip = p.strip;
  return [e];
});
writeFileSync(file, `${JSON.stringify({ delhi: out })}\n`);
