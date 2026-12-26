/**
 * Builds every part of the city whose OpenStreetMap extract has been downloaded
 * (data/osm/<part>.json; see fetch-osm.ts), then joins them (merge.ts).
 *
 *   node scripts/map/build-all.ts [--missing]     (--missing: only what isn't built yet)
 */
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ZONES } from './zones.ts';

const missing = process.argv.includes('--missing');
let built = 0;
for (const id of Object.keys(ZONES)) {
  if (missing && existsSync(`public/maps/${id}/world.json`)) continue;
  if (!existsSync(`data/osm/${id}.json`)) {
    console.log(`${id}: no data/osm/${id}.json, skipping (run: node scripts/map/fetch-osm.ts ${id})`);
    continue;
  }
  execFileSync(process.execPath, ['scripts/map/build-map.ts', id], { stdio: 'inherit' });
  built++;
}
if (built || !missing || !existsSync('public/maps/delhi/world.json')) execFileSync(process.execPath, ['scripts/map/merge.ts'], { stdio: 'inherit' });
if (built || !existsSync('public/maps/delhi/places.json')) execFileSync(process.execPath, ['scripts/map/search-index.ts'], { stdio: 'inherit' });
