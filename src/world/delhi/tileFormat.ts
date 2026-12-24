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

export function parseTile(key: string, buffer: ArrayBuffer): TileData {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error(`tile ${key}: bad magic`);
  const len = dv.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, len))) as TileHeader;
  return { key, header, buffer, base: 8 + len };
}
