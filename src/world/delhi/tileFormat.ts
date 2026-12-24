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
