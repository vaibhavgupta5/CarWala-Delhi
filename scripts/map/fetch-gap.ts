/**
 * The big map's picture of the Delhi between the maps you can drive (the stretch from Lodhi Road
 * down to Hauz Khas, and the corners round the joined maps): only the main roads and railways,
 * downloaded from the public Overpass API and kept small, for the stitched map to draw in a muted
 * "not drivable" style so the four maps read as one city.
 *
 *   node scripts/map/fetch-gap.ts [--fetch]
 *
 * The download is kept in data/osm/gap.json and reused unless --fetch is given.
 * Writes public/maps/delhi-roads.json: ways as [rank, name, lat/lon deltas in 1e-5 degrees].
 * Ways wholly inside a drivable map are left out (that map draws its own roads).
 *
 * Data © OpenStreetMap contributors, ODbL. Credit is shown in-game.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { ZONES } from './zones.ts';

const boxes = Object.values(ZONES).map((z) => z.bbox);
const PAD = 0.006;
const s = Math.min(...boxes.map((b) => b[0])) - PAD, w = Math.min(...boxes.map((b) => b[1])) - PAD;
const n = Math.max(...boxes.map((b) => b[2])) + PAD, e = Math.max(...boxes.map((b) => b[3])) + PAD;
const query = `[out:json][timeout:120][bbox:${s},${w},${n},${e}];
(
  way[highway~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"];
  way[railway=rail][!service];
);
out geom qt;`;

const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
let text = process.argv.includes('--fetch') ? '' : await readFile('data/osm/gap.json', 'utf8').catch(() => '');
for (let attempt = 0; attempt < 6 && !text; attempt++) {
  const url = MIRRORS[attempt % MIRRORS.length];
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'carwala-map-build/0.1' },
      body: new URLSearchParams({ data: query }),
    });
    const body = await res.text();
    if (res.ok && body.trimStart().startsWith('{')) text = body;
    else console.warn(`${url}: HTTP ${res.status} ${body.slice(0, 100).replace(/\s+/g, ' ')}`);
  } catch (err) {
    console.warn(`${url}: ${(err as Error).message}`);
  }
  if (!text) await new Promise((r) => setTimeout(r, 10000 * (attempt + 1)));
}
if (!text) throw new Error('Overpass is unavailable; try again later');
await mkdir('data/osm', { recursive: true });
await writeFile('data/osm/gap.json', text);

interface Way { type: string; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }
const RANK: Record<string, number> = { motorway: 5, trunk: 5, primary: 4, secondary: 3, tertiary: 2 };
const inMap = (lat: number, lon: number) => boxes.some((b) => lat > b[0] + 0.0004 && lat < b[2] - 0.0004 && lon > b[1] + 0.0004 && lon < b[3] - 0.0004);
const ways: [number, string, number[]][] = [];
// "out geom" gives a way's whole length even past the box: keep the runs inside it.
const inBox = (p: { lat: number; lon: number }) => p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e;
for (const el of (JSON.parse(text) as { elements: Way[] }).elements) {
  const geom = el.geometry;
  if (el.type !== 'way' || !geom || geom.length < 2) continue;
  if (geom.every((p) => inMap(p.lat, p.lon))) continue;
  const hw = el.tags?.highway ?? '';
  // Rank 0..5 as the game's roads (links one down); railways are −1.
  const rank = el.tags?.railway ? -1 : Math.max(0, (RANK[hw.replace(/_link$/, '')] ?? 1) - (hw.endsWith('_link') ? 1 : 0));
  const runs: { lat: number; lon: number }[][] = [[]];
  for (const p of geom) {
    if (inBox(p)) runs[runs.length - 1].push(p);
    else if (runs[runs.length - 1].length) runs.push([]);
  }
  for (const g of runs) {
    if (g.length < 2) continue;
    const pts: number[] = [];
    let la = 0, lo = 0;
    for (const p of g) {
      const a = Math.round(p.lat * 1e5), o = Math.round(p.lon * 1e5);
      if (pts.length && a === la && o === lo) continue;
      pts.push(a - la, o - lo);
      la = a;
      lo = o;
    }
    if (pts.length >= 4) ways.push([rank, rank >= 3 ? el.tags?.name ?? '' : '', pts]);
  }
}
const out = { bbox: [s, w, n, e], attribution: '© OpenStreetMap contributors', ways };
const json = JSON.stringify(out);
await writeFile('public/maps/delhi-roads.json', json);
console.log(`${ways.length} ways, ${(json.length / 1024).toFixed(0)} KB -> public/maps/delhi-roads.json`);
