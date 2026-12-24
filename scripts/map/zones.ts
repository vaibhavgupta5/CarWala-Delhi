/**
 * Map zones.
 *
 * - `bbox` [south, west, north, east] in degrees: the part you can drive in.
 * - `origin` [lat, lon]: the projection origin (local x = z = 0). It is fixed, not the bbox centre,
 *   so growing a bbox to meet a neighbour doesn't move every coordinate on the map (event routes,
 *   ghosts and the PIN code points stay where they were).
 * - `scaleLat`: the latitude the metres-per-degree scale is taken at. Zones joined by a seam share
 *   one, so going from one zone's coordinates to the next is a pure shift (see SEAMS).
 */
export interface ZoneDef {
  id: string;
  name: string;
  bbox: [number, number, number, number];
  origin: [number, number];
  scaleLat?: number;
}

/** Central Delhi's centre: the scale shared by the three joined zones. */
const JOINED_SCALE = (28.6065 + 28.637) / 2;

export const ZONES: Record<string, ZoneDef> = {
  starter: {
    id: 'starter',
    name: 'Old Delhi: Chandni Chowk, Red Fort, Jama Masjid, Daryaganj',
    bbox: [28.6383, 77.2215, 28.6625, 77.2495],
    origin: [(28.6395 + 28.6625) / 2, (77.2215 + 77.2495) / 2],
    scaleLat: JOINED_SCALE,
  },
  central: {
    id: 'central',
    name: 'Central Delhi: Connaught Place, Janpath, Kartavya Path, India Gate',
    bbox: [28.6062, 77.2075, 28.6383, 77.2365],
    origin: [(28.6065 + 28.637) / 2, (77.2075 + 77.2365) / 2],
    scaleLat: JOINED_SCALE,
  },
  lodhi: {
    id: 'lodhi',
    name: "Lodhi Road: Humayun's Tomb, Nizamuddin, Lodhi Garden, Khan Market",
    bbox: [28.582, 77.216, 28.6062, 77.252],
    origin: [(28.582 + 28.606) / 2, (77.216 + 77.252) / 2],
    scaleLat: JOINED_SCALE,
  },
  south: {
    id: 'south',
    name: 'South Delhi: Hauz Khas Village, Deer Park, Green Park, IIT Gate',
    bbox: [28.54, 77.188, 28.566, 77.218],
    origin: [(28.54 + 28.566) / 2, (77.188 + 77.218) / 2],
  },
};

/**
 * Drive-across borders. Each is a line of latitude shared by two zones: `north`'s bbox ends there
 * on its south side and `south`'s on its north side, over the stretch where both bboxes reach.
 * The map build clips roads, ground and street furniture exactly at the line and gives a building
 * that straddles it to the zone holding its centre, so the two maps meet without a gap or overlap.
 * The game drives across with no loading screen (src/world/ZoneLinks.ts).
 */
export const SEAMS: { north: string; south: string; lat: number }[] = [
  { north: 'starter', south: 'central', lat: 28.6383 },
  { north: 'central', south: 'lodhi', lat: 28.6062 },
];

/**
 * How far past a seam the OpenStreetMap extract reaches (degrees, ~130 m), so each side knows the
 * roads and junctions just across the line and builds them the same way as its neighbour does.
 */
export const SEAM_FETCH_MARGIN = 0.0012;

/** The bbox to download for a zone: its own, plus SEAM_FETCH_MARGIN past each seam. */
export function fetchBox(id: string): [number, number, number, number] {
  const [s, w, n, e] = ZONES[id].bbox;
  const south = SEAMS.some((m) => m.north === id) ? s - SEAM_FETCH_MARGIN : s;
  const north = SEAMS.some((m) => m.south === id) ? n + SEAM_FETCH_MARGIN : n;
  return [south, w, north, e];
}
