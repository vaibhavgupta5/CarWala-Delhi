/**
 * Delhi is one map (`public/maps/delhi`). It is baked in parts (scripts/map/zones.ts), each in its
 * own coordinates, which scripts/map/merge.ts puts together: +x is west, +z north, metres from
 * WORLD's origin. AREAS are the parts, as the player knows them: they name where you are, group
 * the fast-travel spots and events, and set the menus' colours.
 */
export const WORLD = { id: 'delhi', name: 'Delhi', lat0: 28.6, lon0: 77.18, scaleLat: (28.6065 + 28.637) / 2 } as const;

const φ = (WORLD.scaleLat * Math.PI) / 180;
/** Metres per degree (as scripts/map/geo.ts Projection). */
export const M_LAT = 111132.92 - 559.82 * Math.cos(2 * φ) + 1.175 * Math.cos(4 * φ);
export const M_LON = 111412.84 * Math.cos(φ) - 93.5 * Math.cos(3 * φ);

/** Latitude and longitude to the city's metres. */
export const toWorld = (lat: number, lon: number) => ({ x: -(lon - WORLD.lon0) * M_LON, z: (lat - WORLD.lat0) * M_LAT });

export interface Area {
  id: string;
  name: string;
  /** For tabs and chips. */
  short: string;
  desc: string;
  /** [south, west, north, east] in degrees. */
  bbox: [number, number, number, number];
}

export const AREAS: Area[] = [
  { id: 'starter', name: 'Old Delhi', short: 'Old Delhi', desc: 'Chandni Chowk, Red Fort, Jama Masjid, Daryaganj. Narrow bazaars, rickshaws, cows and chaos.', bbox: [28.6383, 77.2215, 28.6625, 77.2495] },
  { id: 'central', name: 'Central Delhi', short: 'Central', desc: 'Connaught Place, Janpath, Kartavya Path and India Gate. Wide avenues and roundabouts.', bbox: [28.6062, 77.2075, 28.6383, 77.2365] },
  { id: 'lodhi', name: 'Lodhi Road & Nizamuddin', short: 'Lodhi', desc: "Humayun's Tomb, Lodhi Garden, Khan Market and Mathura Road. Tree-lined avenues and Mughal domes.", bbox: [28.582, 77.216, 28.6062, 77.252] },
  { id: 'link', name: 'South Ex & Defence Colony', short: 'South Ex', desc: 'The Ring Road past AIIMS, South Extension, Defence Colony and Lajpat Nagar. Flyovers and fast traffic.', bbox: [28.566, 77.188, 28.582, 77.252] },
  { id: 'south', name: 'Hauz Khas & Green Park', short: 'Hauz Khas', desc: 'Hauz Khas Village, Deer Park, Aurobindo Marg and the IIT gate. Cafés, students and the Outer Ring Road.', bbox: [28.54, 77.188, 28.566, 77.218] },
  { id: 'highway', name: 'NH-48 Expressway', short: 'NH-48', desc: 'Dhaula Kuan to Mahipalpur: the Gurgaon expressway, wide open and fast.', bbox: [28.54, 77.125, 28.6, 77.188] },
  { id: 'airport', name: 'Indira Gandhi Airport', short: 'Airport', desc: 'Terminal 3, the aprons and three runways to find your top speed on.', bbox: [28.535, 77.06, 28.58, 77.125] },
];

/** Area bounds in the city's metres: [x0, z0, x1, z1]. */
const RECTS = AREAS.map(({ bbox: [s, w, n, e] }) => {
  const a = toWorld(s, e), b = toWorld(n, w);
  return [a.x, a.z, b.x, b.z] as [number, number, number, number];
});

/** The area a point is in (the nearest one, for a point just past an edge). */
export function areaAt(x: number, z: number): Area {
  let best = 0, bd = Infinity;
  RECTS.forEach(([x0, z0, x1, z1], i) => {
    const d = Math.hypot(Math.max(0, x0 - x, x - x1), Math.max(0, z0 - z, z - z1));
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return AREAS[best];
}
export const areaById = (id: string) => AREAS.find((a) => a.id === id);
export const areaRect = (id: string) => RECTS[AREAS.findIndex((a) => a.id === id)];
