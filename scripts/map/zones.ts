/**
 * Map zones.
 *
 * - `bbox` [south, west, north, east] in degrees: the part you can drive in.
 * - `origin` [lat, lon]: the projection origin (local x = z = 0). It is fixed, not the bbox centre,
 *   so growing a bbox to meet a neighbour doesn't move every coordinate on the map (event routes
 *   and ghosts stay where they were).
 * - `scaleLat`: the latitude the metres-per-degree scale is taken at. Zones joined by a seam share
 *   one, so going from one zone's coordinates to the next is a pure shift (see SEAMS).
 */
export interface ZoneDef {
  id: string;
  name: string;
  bbox: [number, number, number, number];
  origin: [number, number];
  scaleLat?: number;
  /**
   * Build only a band along the main roads (metres either side): the side streets and mapped
   * buildings within `streets`, generated buildings within `infill`. For the wide outer parts,
   * which would otherwise be several times the download of the centre.
   */
  corridor?: { streets: number; infill: number; /** Built in full whatever the distance: [south, west, north, east]. */ whole?: [number, number, number, number][] };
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
  link: {
    id: 'link',
    name: 'Ring Road: AIIMS, South Extension, Defence Colony, Lajpat Nagar',
    bbox: [28.566, 77.188, 28.582, 77.252],
    origin: [28.574, 77.22],
    scaleLat: JOINED_SCALE,
  },
  highway: {
    id: 'highway',
    name: 'NH-48: Dhaula Kuan, Moti Bagh, Vasant Vihar, Mahipalpur',
    bbox: [28.54, 77.125, 28.6, 77.188],
    origin: [28.57, 77.1565],
    scaleLat: JOINED_SCALE,
    corridor: { streets: 170, infill: 45 },
  },
  airport: {
    id: 'airport',
    name: 'Indira Gandhi International Airport',
    bbox: [28.535, 77.06, 28.58, 77.125],
    origin: [28.5575, 77.0925],
    scaleLat: JOINED_SCALE,
    // (Terminal 1's own roads; Aerocity.)
    corridor: { streets: 170, infill: 30, whole: [[28.56075, 77.11909, 28.56639, 77.12359], [28.5483, 77.1197, 28.55407, 77.12584]] },
  },
  south: {
    id: 'south',
    name: 'South Delhi: Hauz Khas Village, Deer Park, Green Park, IIT Gate',
    bbox: [28.54, 77.188, 28.566, 77.218],
    origin: [(28.54 + 28.566) / 2, (77.188 + 77.218) / 2],
    scaleLat: JOINED_SCALE,
  },
};

/**
 * Where the parts meet. Each seam is a line of latitude (`north` / `south` parts) or longitude
 * (`east` / `west`) that both bboxes end on. The build cuts roads, ground and street furniture
 * exactly at the line and gives a building that straddles it to the part holding its centre;
 * merge.ts then ties the cut roads back together, so in the game there is no border at all.
 */
/** (`margin`: SEAM_MARGIN for this one, where a flyover's ramp near the line needs more of the neighbour's roads.) */
export type Seam = ({ north: string; south: string; lat: number } | { east: string; west: string; lon: number }) & { margin?: number };
export const SEAMS: Seam[] = [
  { north: 'starter', south: 'central', lat: 28.6383 },
  { north: 'central', south: 'lodhi', lat: 28.6062 },
  { north: 'lodhi', south: 'link', lat: 28.582, margin: 0.0035 },
  { north: 'link', south: 'south', lat: 28.566 },
  { east: 'link', west: 'highway', lon: 77.188 },
  { east: 'south', west: 'highway', lon: 77.188 },
  { east: 'highway', west: 'airport', lon: 77.125 },
];

/** A part's seams, from its side: which edge of it, which part is past it, and the line (degrees). */
export function seamsOf(id: string): { side: 'north' | 'south' | 'east' | 'west'; other: string; deg: number; margin: number }[] {
  return SEAMS.flatMap((m) =>
    'lat' in m
      ? [...(m.north === id ? [{ side: 'south' as const, other: m.south, deg: m.lat, margin: m.margin ?? SEAM_MARGIN }] : []), ...(m.south === id ? [{ side: 'north' as const, other: m.north, deg: m.lat, margin: m.margin ?? SEAM_MARGIN }] : [])]
      : [...(m.east === id ? [{ side: 'west' as const, other: m.west, deg: m.lon, margin: m.margin ?? SEAM_MARGIN }] : []), ...(m.west === id ? [{ side: 'east' as const, other: m.east, deg: m.lon, margin: m.margin ?? SEAM_MARGIN }] : [])]);
}

/**
 * How far past a seam (degrees, ~130 m) a part looks into its neighbour's OpenStreetMap extract,
 * so each side knows the roads and junctions just across the line and builds them the same way.
 */
export const SEAM_MARGIN = 0.0012;

/** The bbox to download for a part. */
export function fetchBox(id: string): [number, number, number, number] {
  return [...ZONES[id].bbox];
}
