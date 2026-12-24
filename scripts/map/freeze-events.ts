/**
 * Freezes each map's events (sprints, circuits, rushes, deliveries) into src/game/events.frozen.json.
 *
 *   node scripts/map/freeze-events.ts <maps dir>
 *
 * Events are picked at random from the road graph, so any change to a map's roads (a bbox grown to
 * meet a neighbour, new OpenStreetMap data) would give every event a different route, and the
 * records and ghosts kept under its id would belong to another race. The game uses the frozen list
 * instead of building events for a map that has one. Run this on the builds the records were set
 * on (December 2026: the maps before the seams, kept in data/backup-2026-12-20/maps), not on new
 * ones. Coordinates are rescaled to each zone's current projection (scaleLat in zones.ts).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { RoadGraph } from '../../src/world/delhi/RoadGraph.ts';
import { generateEvents } from '../../src/game/events.ts';
import { Projection } from './geo.ts';
import { ZONES } from './zones.ts';

const dir = process.argv[2];
if (!dir) throw new Error('usage: node scripts/map/freeze-events.ts <maps dir with the old builds>');
const out: Record<string, ReturnType<typeof generateEvents>> = {};
for (const z of Object.values(ZONES)) {
  const world = JSON.parse(await readFile(`${dir}/${z.id}/world.json`, 'utf8'));
  const manifest = JSON.parse(await readFile(`${dir}/${z.id}/manifest.json`, 'utf8')) as { spawns: { name: string; x: number; z: number }[]; lat0: number; lon0: number };
  const graph = new RoadGraph(world);
  // As the game picks it (Progression): Chandni Chowk, else the first spot.
  const hub = manifest.spawns.find((s) => /chandni/i.test(s.name)) ?? manifest.spawns[0];
  const events = generateEvents(graph, hub, z.id);
  // The old build's own scale (its lat0) to the current one.
  const was = new Projection(manifest.lat0, manifest.lon0), now = new Projection(z.origin[0], z.origin[1], z.scaleLat);
  if (Math.abs(manifest.lat0 - z.origin[0]) > 1e-9 || Math.abs(manifest.lon0 - z.origin[1]) > 1e-9) throw new Error(`${z.id}: origin moved`);
  const sx = now.mLon / was.mLon, sz = now.mLat / was.mLat;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  for (const e of events) {
    e.start = { x: r2(e.start.x * sx), z: r2(e.start.z * sz), yaw: +e.start.yaw.toFixed(4) };
    e.checkpoints = e.checkpoints.map((c) => ({ x: r2(c.x * sx), z: r2(c.z * sz) }));
  }
  out[z.id] = events;
  console.log(`${z.id}: ${events.length} events (scale ${sx.toFixed(6)}, ${sz.toFixed(6)})`);
}
await writeFile('src/game/events.frozen.json', JSON.stringify(out));
