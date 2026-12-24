/**
 * Packs map tiles for download: CWT1 (what mesh.ts builds: plain float arrays) to CWT2, which is
 * a quarter to a half of the size once compressed. The worker unpacks a tile back into the CWT1
 * layout (src/world/delhi/tileFormat.ts unpackTile), so the game sees the same arrays.
 *
 * Every stream is a run of integers: values on a fixed grid (so a point shared by two meshes or
 * two tiles lands on the same spot in both), stored as differences from the vertex before, with
 * the low bytes of the whole run first, then the next bytes, and so on: the high bytes are nearly
 * all zero and brotli removes them.
 */
import { parseTile, GRID, type TileHeader } from '../../src/world/delhi/tileFormat.ts';

const MAGIC2 = 0x32545743; // 'CWT2'

/** Integers in `lanes` interleaved lanes -> zigzag deltas per lane -> byte planes. */
function pack(v: Int32Array, lanes: number): Uint8Array {
  const n = v.length, per = n / lanes;
  const zz = new Uint32Array(n);
  for (let l = 0; l < lanes; l++) {
    let prev = 0;
    for (let i = 0; i < per; i++) {
      const x = v[i * lanes + l], d = (x - prev) | 0;
      prev = x;
      zz[l * per + i] = ((d << 1) ^ (d >> 31)) >>> 0;
    }
  }
  let max = 0;
  for (const z of zz) max |= z;
  const planes = max === 0 ? 0 : max < 256 && max >= 0 ? 1 : max >>> 0 < 65536 ? 2 : max >>> 0 < 16777216 ? 3 : 4;
  const out = new Uint8Array(1 + planes * n);
  out[0] = planes;
  for (let p = 0; p < planes; p++) for (let i = 0; i < n; i++) out[1 + p * n + i] = (zz[i] >>> (p * 8)) & 255;
  return out;
}

const grid = (src: Float32Array, steps: number[]) => {
  const out = new Int32Array(src.length), k = steps.length;
  for (let i = 0; i < src.length; i++) out[i] = Math.round(src[i] * steps[i % k]);
  return out;
};

export function packTile(key: string, raw: Uint8Array): Uint8Array {
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
  const { header, buffer, base } = parseTile(key, buf);
  const f32 = (off: number, n: number) => new Float32Array(buffer, base + off, n);
  const chunks: Uint8Array[] = [];
  const h = {
    meshes: header.meshes.map((m) => {
      chunks.push(pack(grid(f32(m.pos, m.verts * 3), GRID.pos), 3));
      if (m.nrm >= 0) chunks.push(pack(grid(f32(m.nrm, m.verts * 3), GRID.nrm), 3));
      chunks.push(pack(grid(f32(m.uv, m.verts * 2), GRID.uv), 2));
      const col = new Uint8Array(buffer, base + m.col, m.verts * 4), rgb = new Int32Array(m.verts * 3);
      for (let i = 0; i < m.verts; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = col[i * 4 + k];
      chunks.push(pack(rgb, 3));
      const idx = m.idx16 ? new Uint16Array(buffer, base + m.idx, m.tris * 3) : new Uint32Array(buffer, base + m.idx, m.tris * 3);
      chunks.push(pack(Int32Array.from(idx), 3));
      return [m.mat, m.verts, m.tris, m.nrm >= 0 ? 1 : 0];
    }),
    colliders: header.colliders.map((c) => {
      chunks.push(pack(grid(f32(c.pos, c.verts * 3), GRID.pos), 3));
      chunks.push(pack(Int32Array.from(new Uint32Array(buffer, base + c.idx, c.tris * 3)), 3));
      return [c.surface, c.verts, c.tris];
    }),
    props: header.props.map((p) => {
      chunks.push(pack(grid(f32(p.data, p.count * 8), GRID.prop), 8));
      return [p.kind, p.count];
    }),
  };
  const head = new TextEncoder().encode(JSON.stringify(h));
  const out = new Uint8Array(8 + head.byteLength + chunks.reduce((s, c) => s + c.byteLength, 0));
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC2, true);
  dv.setUint32(4, head.byteLength, true);
  out.set(head, 8);
  let at = 8 + head.byteLength;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export type { TileHeader };
