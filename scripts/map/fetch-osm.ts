/**
 * Downloads a zone's OpenStreetMap extract from the public Overpass API.
 *
 *   node scripts/map/fetch-osm.ts [zone] [--merge]
 *
 * --merge keeps the zone's current extract and only adds what is new (after its bbox grew), so the
 * rest of the map doesn't change with whatever was edited on OpenStreetMap since.
 *
 * Data © OpenStreetMap contributors, ODbL. Credit is shown in-game.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { ZONES, fetchBox } from './zones.ts';

const zone = ZONES[process.argv[2] ?? 'starter'];
if (!zone) throw new Error('unknown zone');
const [s, w, n, e] = fetchBox(zone.id);
const query = `[out:json][timeout:180][bbox:${s},${w},${n},${e}];
(
  way[highway]; way[building]; relation[building]; way[railway]; way[landuse]; way[leisure];
  way[natural]; way[amenity]; way[historic]; relation[historic]; way[barrier~"wall|city_wall"];
  way[man_made]; way[waterway]; way[aeroway]; relation[aeroway]; node[aeroway];
  relation[type=multipolygon][landuse]; relation[type=multipolygon][leisure];
  node[railway~"^(station|halt|subway_entrance)$"]; node[public_transport=station];
);
out geom qt;`;

// The public servers are often busy: retry with backoff, alternating mirrors.
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
let text = '';
for (let attempt = 0; attempt < 6; attempt++) {
  const url = MIRRORS[attempt % MIRRORS.length];
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'carwala-map-build/0.1' },
      body: new URLSearchParams({ data: query }),
    });
    if (res.ok) {
      // A busy server can answer 200 with an XML error page instead of the data.
      const body = await res.text();
      if (body.trimStart().startsWith('{')) {
        text = body;
        break;
      }
      console.warn(`${url}: not JSON (${body.slice(0, 120).replace(/\s+/g, ' ')})`);
    } else console.warn(`${url}: HTTP ${res.status}`);
  } catch (err) {
    console.warn(`${url}: ${(err as Error).message}`);
  }
  const wait = 15 * 2 ** Math.floor(attempt / 2);
  console.warn(`retrying in ${wait}s`);
  await new Promise((r) => setTimeout(r, wait * 1000));
}
if (!text) throw new Error('Overpass is unavailable; try again later');
await mkdir('data/osm', { recursive: true });
if (process.argv.includes('--merge')) {
  type El = { type: string; id: number };
  const old = JSON.parse(await readFile(`data/osm/${zone.id}.json`, 'utf8')) as { elements: El[] };
  const seen = new Set(old.elements.map((e) => `${e.type}/${e.id}`));
  const fresh = (JSON.parse(text) as { elements: El[] }).elements.filter((e) => !seen.has(`${e.type}/${e.id}`));
  console.log(`${zone.id}: ${fresh.length} new elements merged into ${old.elements.length}`);
  old.elements.push(...fresh);
  text = JSON.stringify(old);
}
await writeFile(`data/osm/${zone.id}.json`, text);
console.log(`${zone.id}: ${(text.length / 1048576).toFixed(1)} MB -> data/osm/${zone.id}.json`);
