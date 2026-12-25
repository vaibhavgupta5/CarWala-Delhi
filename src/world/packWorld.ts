/**
 * The city's road file for the built game: the same data as `world.json`, a third smaller on the wire.
 * House corners and the points of the roads are most of it, and as text they compress badly. Here each
 * is the step from the one before, its low bytes together, then the next ones. Written by the build
 * (vite.config.ts), read by mapJson.ts; nothing is lost (scripts/pack-check.ts).
 *
 * Layout: length of the JSON (u32), number of house numbers, number of road numbers, the JSON padded
 * with spaces to a multiple of 4, then four planes of house bytes and three of road bytes.
 */
interface World {
  buildings: { wide?: number; counts: string; coords: string | Int32Array };
  edges: { pts: number[] }[];
}

const HOUSE = 4, ROAD = 3;
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function packWorld(w: World): Uint8Array {
  if (!w.buildings.wide) throw new Error('packWorld: 32-bit house corners expected');
  const c = new Int32Array(bytes(w.buildings.coords as string).buffer), counts = bytes(w.buildings.counts);
  const house = new Int32Array(c.length), road: number[] = [];
  let o = 0, hx = 0, hz = 0;
  for (const n of counts) {
    // (The first corner from the last house's first corner.)
    let x = hx, z = hz;
    for (let i = 0; i < n; i++, o += 2) {
      house[o] = c[o] - x;
      house[o + 1] = c[o + 1] - z;
      x = c[o];
      z = c[o + 1];
      if (!i) {
        hx = x;
        hz = z;
      }
    }
  }
  const lens: number[] = [];
  for (const e of w.edges) {
    let x = 0, z = 0;
    lens.push(e.pts.length);
    for (let i = 0; i < e.pts.length; i += 2) {
      const a = Math.round(e.pts[i] * 10), b = Math.round(e.pts[i + 1] * 10);
      if (a / 10 !== e.pts[i] || b / 10 !== e.pts[i + 1]) throw new Error('packWorld: road points in whole decimetres expected');
      road.push(a - x, b - z);
      x = a;
      z = b;
    }
  }
  const json = new TextEncoder().encode(JSON.stringify({ ...w, buildings: { ...w.buildings, coords: '' }, edges: w.edges.map(({ pts: _, ...e }) => e), lens }));
  const room = Math.ceil(json.length / 4) * 4;
  const out = new Uint8Array(12 + room + house.length * HOUSE + road.length * ROAD);
  new Uint32Array(out.buffer, 0, 3).set([room, house.length, road.length]);
  out.fill(32, 12, 12 + room);
  out.set(json, 12);
  let at = 12 + room;
  for (const [list, planes] of [[house, HOUSE], [road, ROAD]] as const)
    for (let p = 0; p < planes; p++)
      for (let i = 0; i < list.length; i++) {
        const v = (list[i] << 1) ^ (list[i] >> 31);
        if (planes < 4 && v >>> (planes * 8)) throw new Error('packWorld: a road point too far from the one before');
        out[at++] = v >>> (p * 8);
      }
  return out;
}

export function unpackWorld(buf: ArrayBuffer): unknown {
  const [len, houses, roads] = new Uint32Array(buf, 0, 3);
  const { lens, ...w } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, len))) as World & { lens: number[] };
  let at = 12 + len;
  const read = (n: number, planes: number) => {
    const out = new Int32Array(n), b = new Uint8Array(buf, at, n * planes);
    at += n * planes;
    for (let i = 0; i < n; i++) {
      let v = b[i] | (b[n + i] << 8) | (b[2 * n + i] << 16);
      if (planes > 3) v |= b[3 * n + i] << 24;
      out[i] = (v >>> 1) ^ -(v & 1);
    }
    return out;
  };
  const c = read(houses, HOUSE), p = read(roads, ROAD);
  let o = 0, hx = 0, hz = 0;
  for (const n of bytes(w.buildings.counts)) {
    let x = hx, z = hz;
    for (let i = 0; i < n; i++, o += 2) {
      x = c[o] += x;
      z = c[o + 1] += z;
      if (!i) {
        hx = x;
        hz = z;
      }
    }
  }
  w.buildings.coords = c;
  o = 0;
  w.edges.forEach((e, k) => {
    const n = lens[k], pts = new Array<number>(n);
    let x = 0, z = 0;
    for (let i = 0; i < n; i += 2) {
      pts[i] = (x += p[o++]) / 10;
      pts[i + 1] = (z += p[o++]) / 10;
    }
    e.pts = pts;
  });
  return w;
}
