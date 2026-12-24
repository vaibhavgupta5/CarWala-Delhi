/**
 * Builds every zone whose OpenStreetMap extract has been downloaded
 * (data/osm/<zone>.json; see fetch-osm.ts).
 */
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ZONES } from './zones.ts';

for (const id of Object.keys(ZONES)) {
  if (!existsSync(`data/osm/${id}.json`)) {
    console.log(`${id}: no data/osm/${id}.json, skipping (run: node scripts/map/fetch-osm.ts ${id})`);
    continue;
  }
  execFileSync(process.execPath, ['scripts/map/build-map.ts', id], { stdio: 'inherit' });
}
