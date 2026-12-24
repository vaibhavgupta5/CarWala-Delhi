/** Reads and writes the small .glb files in models/planes (one buffer, triangles, no extensions). */
export interface GlbMesh { name: string; mat: string; pos: number[]; nrm?: number[]; uv?: number[]; idx: number[] }
export interface GlbMaterial { name: string; color?: [number, number, number]; metallic?: number; roughness?: number; textured?: boolean }

export function writeGlb(meshes: GlbMesh[], materials: GlbMaterial[], opts: { png?: Uint8Array; mime?: string; copyright?: string } = {}): Buffer {
  const bufs: Buffer[] = [], views: object[] = [], accessors: object[] = [];
  let off = 0;
  const view = (b: Buffer, target?: number) => {
    const pad = (4 - (b.length % 4)) % 4;
    views.push({ buffer: 0, byteOffset: off, byteLength: b.length, ...(target ? { target } : {}) });
    bufs.push(b, Buffer.alloc(pad));
    off += b.length + pad;
    return views.length - 1;
  };
  const acc = (a: Float32Array | Uint16Array | Uint32Array, n: number, type: string, target: number, box = false) => {
    const v = view(Buffer.from(a.buffer, a.byteOffset, a.byteLength), target);
    const lim = box ? { min: [0, 1, 2].map((k) => a.reduce((m, x, i) => (i % n === k ? Math.min(m, x) : m), Infinity)), max: [0, 1, 2].map((k) => a.reduce((m, x, i) => (i % n === k ? Math.max(m, x) : m), -Infinity)) } : {};
    accessors.push({ bufferView: v, componentType: a instanceof Float32Array ? 5126 : a instanceof Uint16Array ? 5123 : 5125, count: a.length / n, type, ...lim });
    return accessors.length - 1;
  };
  const gm = meshes.map((m) => {
    const attributes: Record<string, number> = { POSITION: acc(new Float32Array(m.pos), 3, 'VEC3', 34962, true) };
    if (m.nrm) attributes.NORMAL = acc(new Float32Array(m.nrm), 3, 'VEC3', 34962);
    if (m.uv) attributes.TEXCOORD_0 = acc(new Float32Array(m.uv), 2, 'VEC2', 34962);
    const indices = acc(m.pos.length / 3 < 65536 ? new Uint16Array(m.idx) : new Uint32Array(m.idx), 1, 'SCALAR', 34963);
    return { name: m.name, primitives: [{ attributes, indices, material: materials.findIndex((q) => q.name === m.mat) }] };
  });
  const png = opts.png ? view(Buffer.from(opts.png)) : -1;
  const json = {
    asset: { version: '2.0', generator: 'carwala build-planes', ...(opts.copyright ? { copyright: opts.copyright } : {}) },
    scene: 0, scenes: [{ nodes: meshes.map((_, i) => i) }], nodes: meshes.map((m, i) => ({ name: m.name, mesh: i })), meshes: gm,
    materials: materials.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: { baseColorFactor: [...(m.color ?? [1, 1, 1]), 1], metallicFactor: m.metallic ?? 0, roughnessFactor: m.roughness ?? 0.5, ...(m.textured && png >= 0 ? { baseColorTexture: { index: 0 } } : {}) },
    })),
    ...(png >= 0 ? { textures: [{ source: 0 }], images: [{ bufferView: png, mimeType: opts.mime ?? 'image/png' }] } : {}),
    buffers: [{ byteLength: off }], bufferViews: views, accessors,
  };
  let j = Buffer.from(JSON.stringify(json));
  j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(12), cj = Buffer.alloc(8), cb = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + j.length + off, 8);
  cj.writeUInt32LE(j.length, 0);
  cj.writeUInt32LE(0x4e4f534a, 4);
  cb.writeUInt32LE(off, 0);
  cb.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, cj, j, cb, ...bufs]);
}

export function readGlb(b: Buffer): GlbMesh[] {
  const n = b.readUInt32LE(12), json = JSON.parse(b.toString('utf8', 20, 20 + n)), bin = 28 + n;
  const get = (i: number): number[] => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView], at = bin + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const k = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type as 'SCALAR'] * a.count;
    return Array.from({ length: k }, (_, q) => (a.componentType === 5126 ? b.readFloatLE(at + q * 4) : a.componentType === 5123 ? b.readUInt16LE(at + q * 2) : b.readUInt32LE(at + q * 4)));
  };
  return json.meshes.flatMap((m: any) => m.primitives.map((p: any) => ({
    name: m.name, mat: json.materials[p.material]?.name ?? '', pos: get(p.attributes.POSITION),
    uv: p.attributes.TEXCOORD_0 === undefined ? undefined : get(p.attributes.TEXCOORD_0), idx: get(p.indices),
  })));
}
