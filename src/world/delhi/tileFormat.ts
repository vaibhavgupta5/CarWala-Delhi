/** Parsed header of a `.bin` map tile. See scripts/map/mesh.ts for the layout. */
export interface TileHeader {
  meshes: { mat: number; verts: number; tris: number; idx16: boolean; pos: number; nrm: number; uv: number; col: number; idx: number }[];
  colliders: { surface: number; verts: number; tris: number; pos: number; idx: number }[];
  props: { kind: number; count: number; data: number }[];
}

export interface TileData {
  key: string;
  header: TileHeader;
  buffer: ArrayBuffer;
  /** Byte offset of the data section (header offsets are relative to it). */
  base: number;
}

const MAGIC = 0x31545743; // 'CWT1'
const MAGIC2 = 0x32545743; // 'CWT2'

/** Steps per unit of the packed streams (scripts/map/tilePack.ts): 4 mm across, 1 mm up. */
export const GRID = {
  pos: [256, 1024, 256],
  nrm: [127, 127, 127],
  uv: [2048, 2048],
  /** x, y, z, yaw, three scales, colour. */
  prop: [256, 1024, 256, 1024, 512, 512, 512, 1],
};

/**
 * A tile's arrays, in whichever format it was sent. `shift` moves it (x, z) as it is read: a
 * tile is stored in the coordinates of the part of the city it was built with.
 */
export function parseTile(key: string, buffer: ArrayBuffer, shift: [number, number] = [0, 0]): TileData {
  const dv = new DataView(buffer);
  const magic = dv.getUint32(0, true);
  const len = dv.getUint32(4, true);
  const json = () => JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, len)));
  if (magic === MAGIC2) return unpackTile(key, buffer, json(), 8 + len, shift);
  if (magic !== MAGIC) throw new Error(`tile ${key}: bad magic`);
  const data = { key, header: json() as TileHeader, buffer, base: 8 + len };
  if (shift[0] || shift[1]) {
    const move = (off: number, n: number, stride: number) => {
      const a = new Float32Array(buffer, data.base + off, n * stride);
      for (let i = 0; i < a.length; i += stride) {
        a[i] += shift[0];
        a[i + 2] += shift[1];
      }
    };
    for (const m of data.header.meshes) move(m.pos, m.verts, 3);
    for (const c of data.header.colliders) move(c.pos, c.verts, 3);
    for (const p of data.header.props) move(p.data, p.count, 8);
  }
  return data;
}

interface Packed {
  /** mat, verts, tris, has normals */
  meshes: [number, number, number, number][];
  colliders: [number, number, number][];
  props: [number, number][];
}

function unpackTile(key: string, src: ArrayBuffer, h: Packed, start: number, shift: [number, number]): TileData {
  const bytes = new Uint8Array(src);
  let at = start, size = 0;
  const take = (n: number) => {
    const o = size;
    size += (n + 3) & ~3;
    return o;
  };
  const header: TileHeader = {
    meshes: h.meshes.map(([mat, verts, tris, nrm]) => {
      const idx16 = verts < 65536;
      return { mat, verts, tris, idx16, pos: take(verts * 12), nrm: nrm ? take(verts * 12) : -1, uv: take(verts * 8), col: take(verts * 4), idx: take(tris * 3 * (idx16 ? 2 : 4)) };
    }),
    colliders: h.colliders.map(([surface, verts, tris]) => ({ surface, verts, tris, pos: take(verts * 12), idx: take(tris * 12) })),
    props: h.props.map(([kind, count]) => ({ kind, count, data: take(count * 32) })),
  };
  const buffer = new ArrayBuffer(size);
  /** Undoes `pack` (tilePack.ts) into `put(index, value)`, lane by lane. */
  const read = (n: number, lanes: number, put: (i: number, v: number) => void) => {
    const planes = bytes[at++], per = n / lanes, a = at;
    at += planes * n;
    for (let l = 0; l < lanes; l++) {
      let v = 0;
      for (let i = 0; i < per; i++) {
        const j = a + l * per + i;
        let z = planes > 0 ? bytes[j] : 0;
        if (planes > 1) z |= bytes[j + n] << 8;
        if (planes > 2) z |= bytes[j + 2 * n] << 16;
        if (planes > 3) z |= bytes[j + 3 * n] << 24;
        v = (v + ((z >>> 1) ^ -(z & 1))) | 0;
        put(i * lanes + l, v);
      }
    }
  };
  const floats = (off: number, n: number, lanes: number, steps: number[], moved: boolean) => {
    const out = new Float32Array(buffer, off, n);
    const add = steps.map((_, l) => (moved && l === 0 ? shift[0] : moved && l === 2 ? shift[1] : 0));
    const inv = steps.map((s) => 1 / s);
    read(n, lanes, (i, v) => {
      const l = i % lanes;
      out[i] = v * inv[l] + add[l];
    });
  };
  for (const m of header.meshes) {
    floats(m.pos, m.verts * 3, 3, GRID.pos, true);
    if (m.nrm >= 0) floats(m.nrm, m.verts * 3, 3, GRID.nrm, false);
    floats(m.uv, m.verts * 2, 2, GRID.uv, false);
    const col = new Uint8Array(buffer, m.col, m.verts * 4).fill(255);
    read(m.verts * 3, 3, (i, v) => {
      col[Math.floor(i / 3) * 4 + (i % 3)] = v;
    });
    const idx = m.idx16 ? new Uint16Array(buffer, m.idx, m.tris * 3) : new Uint32Array(buffer, m.idx, m.tris * 3);
    read(m.tris * 3, 3, (i, v) => {
      idx[i] = v;
    });
  }
  for (const c of header.colliders) {
    floats(c.pos, c.verts * 3, 3, GRID.pos, true);
    const idx = new Uint32Array(buffer, c.idx, c.tris * 3);
    read(c.tris * 3, 3, (i, v) => {
      idx[i] = v;
    });
  }
  for (const p of header.props) floats(p.data, p.count * 8, 8, GRID.prop, true);
  return { key, header, buffer, base: 0 };
}

/** What a street material's faces take part in besides being drawn: see packStreets. */
export const Role = {
  /** Only casts a shadow (cables). */
  Shadow: 0,
  /** Casts a shadow and is in the flat stand-in. */
  Both: 1,
  /** Only in the stand-in (roads, lawns). */
  Stand: 2,
  /** Neither (wall stains). */
  None: 3,
} as const;

/** Numbers per entry of StreetTile.parts and PropGroup.cells. */
export const PART = 7, CELL = 7;
/** Props are drawn or left out in squares of this side (m). */
const CELL_SIZE = 32;

export interface PropGroup {
  kind: number;
  count: number;
  /** As in the tile (8 numbers each: x, y, z, yaw, three scales, colour), sorted by square. */
  data: Float32Array;
  /** The same as matrices (16 numbers) and linear colours (3). */
  mats: Float32Array;
  cols: Float32Array;
  /** Per square: first, count, centre x y z, radius round the props' feet, largest scale. */
  cells: Float32Array;
}

/** A tile made ready for the shared street buffers (Streets.ts). */
export interface StreetTile {
  key: string;
  verts: number;
  pos: Float32Array;
  /** Four bytes a vertex, as whole steps of 1/127. */
  nrm: Int8Array;
  uv: Float32Array;
  col: Uint8Array;
  /** Counted from the tile's own first vertex; all of a material together, materials in order of Role. */
  idx: Uint32Array;
  /** Per material: id, first index, index count, centre x y z, radius. */
  parts: Float32Array;
  /** Per material: its vertices. */
  counts: number[];
  /** First index and count of the shadow casters and of the stand-in. */
  shadow: [number, number];
  stand: [number, number];
  min: [number, number, number];
  max: [number, number, number];
  colliders: { surface: number; pos: Float32Array; idx: Uint32Array }[];
  props: PropGroup[];
}

/** One set of arrays for all of a tile's meshes, and its props as matrices. `roles`: Role by material id. */
export function packStreets(d: TileData, roles: ArrayLike<number>): StreetTile {
  const { header, buffer, base } = d;
  const meshes = header.meshes.slice().sort((a, b) => roles[a.mat] - roles[b.mat] || a.mat - b.mat);
  let verts = 0, tris = 0;
  for (const m of meshes) {
    verts += m.verts;
    tris += m.tris;
  }
  const pos = new Float32Array(verts * 3), nrm = new Int8Array(verts * 4), uv = new Float32Array(verts * 2);
  const col = new Uint8Array(verts * 4), idx = new Uint32Array(tris * 3), parts = new Float32Array(meshes.length * PART);
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const shadow: [number, number] = [0, 0], stand: [number, number] = [0, 0];
  let v = 0, k = 0;
  meshes.forEach((m, n) => {
    const p = new Float32Array(buffer, base + m.pos, m.verts * 3);
    pos.set(p, v * 3);
    uv.set(new Float32Array(buffer, base + m.uv, m.verts * 2), v * 2);
    col.set(new Uint8Array(buffer, base + m.col, m.verts * 4), v * 4);
    if (m.nrm >= 0) {
      const a = new Float32Array(buffer, base + m.nrm, m.verts * 3);
      for (let i = 0; i < m.verts; i++) for (let c = 0; c < 3; c++) nrm[(v + i) * 4 + c] = Math.round(a[i * 3 + c] * 127);
    } else for (let i = 0; i < m.verts; i++) nrm[(v + i) * 4 + 1] = 127; // (Straight up, as three.js takes a mesh without any.)
    const ix = m.idx16 ? new Uint16Array(buffer, base + m.idx, m.tris * 3) : new Uint32Array(buffer, base + m.idx, m.tris * 3);
    for (let i = 0; i < ix.length; i++) idx[k + i] = ix[i] + v;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) {
      const c = i % 3, x = p[i];
      if (x < lo[c]) lo[c] = x;
      if (x > hi[c]) hi[c] = x;
    }
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], lo[c]);
      max[c] = Math.max(max[c], hi[c]);
    }
    const cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2, cz = (lo[2] + hi[2]) / 2;
    let r = 0;
    for (let i = 0; i < p.length; i += 3) r = Math.max(r, (p[i] - cx) ** 2 + (p[i + 1] - cy) ** 2 + (p[i + 2] - cz) ** 2);
    parts.set([m.mat, k, ix.length, cx, cy, cz, Math.sqrt(r) + 0.01], n * PART);
    const role = roles[m.mat];
    if (role === Role.Shadow || role === Role.Both) shadow[1] += ix.length;
    if (role === Role.Shadow) stand[0] += ix.length;
    else if (role !== Role.None) stand[1] += ix.length;
    v += m.verts;
    k += ix.length;
  });
  return {
    key: d.key, verts, pos, nrm, uv, col, idx, parts, counts: meshes.map((m) => m.verts), shadow, stand, min, max,
    colliders: header.colliders.map((c) => ({ surface: c.surface, pos: new Float32Array(buffer, base + c.pos, c.verts * 3).slice(), idx: new Uint32Array(buffer, base + c.idx, c.tris * 3).slice() })),
    props: header.props.map((p) => packProps(p.kind, new Float32Array(buffer, base + p.data, p.count * 8))),
  };
}

/** Every buffer of a packed tile, to hand it over without copying. */
export const buffersOf = (t: StreetTile): ArrayBuffer[] =>
  [t.pos, t.nrm, t.uv, t.col, t.idx, t.parts, ...t.colliders.flatMap((c) => [c.pos, c.idx]), ...t.props.flatMap((p) => [p.data, p.mats, p.cols, p.cells])].map((a) => a.buffer as ArrayBuffer);

function packProps(kind: number, src: Float32Array): PropGroup {
  const count = src.length / 8;
  const cell = (i: number) => (Math.floor(src[i * 8] / CELL_SIZE) + 4096) * 8192 + Math.floor(src[i * 8 + 2] / CELL_SIZE) + 4096;
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => cell(a) - cell(b) || a - b);
  const data = new Float32Array(count * 8), mats = new Float32Array(count * 16), cols = new Float32Array(count * 3), cells: number[] = [];
  const lin = (b: number) => (b / 255 <= 0.04045 ? (b / 255) * 0.0773993808 : Math.pow((b / 255) * 0.9478672986 + 0.0521327014, 2.4));
  order.forEach((from, i) => {
    const o = i * 8, m = i * 16;
    for (let c = 0; c < 8; c++) data[o + c] = src[from * 8 + c];
    const s = Math.sin(data[o + 3]), c = Math.cos(data[o + 3]), sx = data[o + 4], sy = data[o + 5], sz = data[o + 6];
    mats[m] = c * sx;
    mats[m + 2] = -s * sx;
    mats[m + 5] = sy;
    mats[m + 8] = s * sz;
    mats[m + 10] = c * sz;
    mats[m + 12] = data[o];
    mats[m + 13] = data[o + 1];
    mats[m + 14] = data[o + 2];
    mats[m + 15] = 1;
    const rgb = data[o + 7];
    cols[i * 3] = lin((rgb >> 16) & 255);
    cols[i * 3 + 1] = lin((rgb >> 8) & 255);
    cols[i * 3 + 2] = lin(rgb & 255);
  });
  for (let a = 0; a < count; ) {
    let b = a;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], at = cell(order[a]);
    let big = 0;
    for (; b < count && cell(order[b]) === at; b++) {
      for (let c = 0; c < 3; c++) {
        lo[c] = Math.min(lo[c], data[b * 8 + c]);
        hi[c] = Math.max(hi[c], data[b * 8 + c]);
        big = Math.max(big, Math.abs(data[b * 8 + 4 + c]));
      }
    }
    cells.push(a, b - a, (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 + 0.01, big);
    a = b;
  }
  return { kind, count, data, mats, cols, cells: new Float32Array(cells) };
}
