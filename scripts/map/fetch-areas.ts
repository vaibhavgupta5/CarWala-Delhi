/**
 * Downloads the named neighbourhoods of a zone (OSM place=suburb / neighbourhood /
 * quarter / locality, as points or areas), used by the map build for the area
 * names shown when you drive into one: data/osm/<zone>.areas.json.
 *
 *   node scripts/map/fetch-areas.ts [zone]
 *
 * Data © OpenStreetMap contributors, ODbL.
 */
import { writeFile, mkdir } from 'node:fs/promises';
import { ZONES } from './zones.ts';

const zone = ZONES[process.argv[2] ?? 'starter'];
if (!zone) throw new Error('unknown zone');
const [s, w, n, e] = zone.bbox;
const m = 0.006;
const query = `[out:json][timeout:60][bbox:${s - m},${w - m},${n + m},${e + m}];
(
  nwr[place~"^(suburb|neighbourhood|quarter|locality)$"][name];
);
out center tags qt;`;
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
let text = '';
for (let attempt = 0; attempt < 6 && !text; attempt++) {
  const url = MIRRORS[attempt % MIRRORS.length];
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'carwala-map-build/0.1' },
      body: new URLSearchParams({ data: query }),
    });
    if (res.ok) {
      const t = await res.text();
      if (t.trimStart().startsWith('{')) text = t;
      else console.warn(`${url}: not JSON: ${t.slice(0, 200).replace(/\s+/g, ' ')}`);
    }
    else console.warn(`${url}: HTTP ${res.status}`);
  } catch (err) {
    console.warn(`${url}: ${(err as Error).message}`);
  }
  if (!text) await new Promise((r) => setTimeout(r, 10000 * (attempt + 1)));
}
if (!text) throw new Error('Overpass is unavailable; try again later');
await mkdir('data/osm', { recursive: true });
await writeFile(`data/osm/${zone.id}.areas.json`, text);
const els = JSON.parse(text).elements as unknown[];
console.log(`${zone.id}: ${els.length} areas -> data/osm/${zone.id}.areas.json`);
