/**
 * The names the map's search box knows beyond the fast-travel spots, stations and streets: colonies,
 * markets, parks, hospitals, colleges and sights from the OpenStreetMap extracts (data/osm).
 * Writes public/maps/delhi/places.json: [name, kind, x, z] each. Run by build-all.ts.
 *
 *   node scripts/map/search-index.ts
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { AREAS, areaRect, toWorld } from '../../src/world/zones.ts';

interface El { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; geometry?: { lat: number; lon: number }[]; nodes?: number[]; members?: { type: string; ref: number }[]; tags?: Record<string, string> }

const KIND: [string, (t: Record<string, string>) => boolean][] = [
  ['Neighbourhood', (t) => /^(suburb|neighbourhood|quarter|locality|village|city_block)$/.test(t.place ?? '') || /^(residential|commercial)$/.test(t.landuse ?? '')],
  ['Market', (t) => t.amenity === 'marketplace' || t.shop === 'mall' || t.landuse === 'retail'],
  ['Hospital', (t) => t.amenity === 'hospital'],
  ['College', (t) => /^(college|university)$/.test(t.amenity ?? '')],
  ['Park', (t) => /^(park|garden|stadium|sports_centre)$/.test(t.leisure ?? '')],
  ['Sight', (t) => !!t.historic || /^(attraction|museum|gallery)$/.test(t.tourism ?? '')],
];
const rects = AREAS.map((a) => areaRect(a.id)), out = new Map<string, [string, string, number, number]>();
for (const { id } of AREAS) {
  if (!existsSync(`data/osm/${id}.json`)) continue;
  const els = (JSON.parse(readFileSync(`data/osm/${id}.json`, 'utf8')) as { elements: El[] }).elements;
  const nodes = new Map<number, El>(), ways = new Map<number, El>();
  for (const e of els) (e.type === 'node' ? nodes : e.type === 'way' ? ways : null)?.set(e.id, e);
  /** The middle of a node, way or relation. */
  const middle = (e: El): { lat: number; lon: number } | null => {
    if (e.lat !== undefined) return { lat: e.lat, lon: e.lon! };
    if (e.center) return e.center;
    const pts = e.geometry ?? (e.nodes ?? e.members?.flatMap((m) => ways.get(m.ref)?.nodes ?? []) ?? []).flatMap((n) => nodes.get(n) ?? []) as { lat: number; lon: number }[];
    if (!pts.length) return null;
    const la = pts.map((p) => p.lat), lo = pts.map((p) => p.lon);
    return { lat: (Math.min(...la) + Math.max(...la)) / 2, lon: (Math.min(...lo) + Math.max(...lo)) / 2 };
  };
  for (const e of els) {
    const t = e.tags, name = (t?.['name:en'] ?? t?.name)?.trim();
    // (Blocks and pockets, "A-2", are no use to anyone searching the whole city.)
    if (!t || !name || name.length < 4 || name.length > 44 || /^[a-z][- ]?\d* ?block\b/i.test(name) || /^(site|shopping complex|omkara|indraprakash|institutional area|dda (flats|market)|parking)\b/i.test(name) || !/^[\x20-\x7e]+$/.test(name) || /^(block|pocket|sector|parking)\b/i.test(name) || t.highway) continue;
    const kind = KIND.find(([, is]) => is(t))?.[0], m = kind && middle(e);
    if (!m) continue;
    const p = toWorld(m.lat, m.lon), x = Math.round(p.x), z = Math.round(p.z);
    if (!rects.some((r) => x > r[0] && x < r[2] && z > r[1] && z < r[3])) continue;
    const key = name.toLowerCase(), had = out.get(key);
    if (!had || KIND.findIndex((k) => k[0] === kind) < KIND.findIndex((k) => k[0] === had[1])) out.set(key, [name, kind!, x, z]);
  }
}
// Well-known localities the extracts have no outline for.
const KNOWN: [string, number, number][] = [
  ['Chanakyapuri', 28.592, 77.183], ['R.K. Puram', 28.566, 77.1767], ['Vasant Vihar', 28.5603, 77.1617], ['Munirka', 28.555, 77.171], ['Safdarjung Enclave', 28.564, 77.195],
  ['Lodhi Colony', 28.585, 77.223], ['Jangpura', 28.583, 77.242], ['Kotla Mubarakpur', 28.575, 77.226], ['Yusuf Sarai', 28.559, 77.207], ['Nauroji Nagar', 28.573, 77.19],
  ['Laxmi Bai Nagar', 28.577, 77.208], ['INA Market', 28.5748, 77.2095], ['Shanti Niketan', 28.577, 77.164], ['Anand Niketan', 28.577, 77.169], ['Satya Niketan', 28.588, 77.169],
  ['Netaji Nagar', 28.579, 77.184], ['Kidwai Nagar', 28.576, 77.2105], ['Asian Games Village', 28.553, 77.2165], ['Ballimaran', 28.656, 77.2235], ['Nai Sarak', 28.654, 77.229],
  ['Dariba Kalan', 28.6545, 77.234], ['Paranthe Wali Gali', 28.6557, 77.23], ['Mahipalpur Village', 28.546, 77.13], ['Rajokri', 28.537, 77.115],
];
for (const [name, lat, lon] of KNOWN) {
  const p = toWorld(lat, lon);
  if (!rects.some((r) => p.x > r[0] && p.x < r[2] && p.z > r[1] && p.z < r[3])) console.log(`  ${name} is outside the built city`);
  else if (!out.has(name.toLowerCase())) out.set(name.toLowerCase(), [name, 'Neighbourhood', Math.round(p.x), Math.round(p.z)]);
}
const list = [...out.values()].sort((a, b) => a[0].localeCompare(b[0]));
writeFileSync('public/maps/delhi/places.json', JSON.stringify(list));
const count: Record<string, number> = {};
for (const [, k] of list) count[k] = (count[k] ?? 0) + 1;
console.log(`search: ${list.length} names (${Object.entries(count).map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ')})`);
