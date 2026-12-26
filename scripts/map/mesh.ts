import { ShapeUtils, Vector2 } from 'three';
import { type P, signedArea } from './geo.ts';
import { packTile } from './tilePack.ts';

/**
 * Material ids shared with the runtime (src/world/delhi/materials.ts).
 * UV conventions are noted per material; the runtime textures assume them.
 */
export const MAT = {
  asphalt: 0, //     uv = metres / 8
  paving: 1, //      uv = metres / 2 (footpath tiles)
  sandstonePave: 2, // uv = metres / 3
  paint: 3, //       road markings; colour from vertex colour
  concrete: 4, //    uv = metres / 4
  shutters: 5, //    u = metres / 12 (four 3 m shopfronts per tile), v = 0..1 over the ground floor
  facadeA: 6, //     u = metres / 14 (four 3.5 m bays), v = per two 3.2 m storeys
  facadeB: 7, //     same as facadeA, brick style
  roof: 8, //        uv = metres / 6
  tank: 9, //        rooftop water tanks
  grass: 10, //      uv = metres / 6
  water: 11, //      uv = metres / 12
  ballast: 12, //    uv = metres / 3
  steel: 13,
  redstone: 14, //   red sandstone, uv = metres / 4
  marble: 15, //     white marble, uv = metres / 4
  arches: 16, //     arcade facade, u = metres / 5 (one arch), v = 0..1 per 8 m tier
  stripes: 17, //    marble/sandstone vertical stripes, u wraps around round shapes
  kerb: 18, //       kerb atlas, u = metres / 1; v bands: 0-.33 black/yellow painted kerb stones,
  //                 .33-.66 plain concrete kerb stones, .66-1 yellow tactile paving (across a 0.3 m strip)
  dome: 19, //       white marble dome with black ribs, u wraps, v = 0..1 base to tip
  cable: 20, //      overhead wires (double-sided, untextured)
  grime: 21, //      decal atlas (alpha), 4 columns x 2 rows (see GRIME in roads.ts): column 0 full height is the
  //                 kerb dust band; v .5-1: manhole, patch, oil; v 0-.5: gully grating, drain slab, soil / broken paving
  dirt: 22, //       kachcha (unpaved) track with tyre ruts: u 0..1 across the track, v = metres / 4
  carving: 23, //    the monuments' trim sheet: u repeats along a band, v picks it (src/world/delhi/monumentBands.ts)
  oldstone: 24, //   weathered rubble and plaster of the old tombs and gates, takes a tint, uv = metres / 4
} as const;
export const MAT_COUNT = 25;

/**
 * Materials whose meshes carry per-vertex normals (curved landmark parts).
 * Everything else is made of flat faces and is flat-shaded at runtime from
 * screen-space derivatives, which saves 12 bytes per vertex.
 */
export const SMOOTH = new Set<number>([MAT.steel, MAT.redstone, MAT.marble, MAT.arches, MAT.stripes, MAT.dome, MAT.carving, MAT.oldstone]);

/** Instanced props: one shared mesh per kind at runtime. Must match src/world/delhi/props.ts. */
export const PROP = {
  tank: 0, merlon: 1, tree: 2, streetlight: 3, pole: 4, awning: 5, ac: 6, ledge: 7,
  /** Bush / hedge clump (tinted: leaves or flowers), ~1 m at scale 1. */
  shrub: 8,
  /** Traffic signal post facing local +z; tint picks the lit lens (red / green). */
  signal: 9,
  /** Yellow-and-black kerb bollard, 0.8 m. */
  bollard: 10,
  /** Traffic police booth with its umbrella, ~1.4 m square. */
  booth: 11,
  /** Chai stall: cart, tarp, benches (faces local +z). */
  stall: 12,
  /** Iron tree guard round a young street tree. */
  guard: 13,
  /** Rock / boulder (tinted), ~1 m at scale 1. */
  rock: 14,
} as const;

/** Must match `enum Surface` in crates/carwala-sim/src/tire.rs. */
export const SURF = { asphalt: 0, wet: 1, dirt: 2, broken: 3, kerb: 4 } as const;

export type V3 = [number, number, number];
export type RGB = [number, number, number];
const WHITE: RGB = [1, 1, 1];

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * Seam clipping (see SEAMS in zones.ts). Geometry added while this is on is cut exactly at the
 * zone's seam lines when the tiles are written; geometry added while it is off (buildings and
 * landmarks, which go whole to the zone holding their centre) is kept as it is.
 */
let seamClip = true;
export function setSeamClip(on: boolean) {
  seamClip = on;
}

/** Keep the side of a line of constant x (axis 0) or z (axis 2) where (coordinate - at) * keep >= 0. */
export interface ClipPlane {
  axis: 0 | 2;
  at: number;
  keep: 1 | -1;
}

class MeshPart {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  /** Per vertex: 1 if added with seam clipping off. */
  fix: number[] = [];
  get count() {
    return this.pos.length / 3;
  }
  vert(p: V3, n: V3, u: number, v: number, c: RGB) {
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.col.push(c[0], c[1], c[2]);
    this.fix.push(seamClip ? 0 : 1);
    return this.count - 1;
  }
}

class ColliderPart {
  pos: number[] = [];
  idx: number[] = [];
  fix: number[] = [];
  vert(p: V3) {
    this.pos.push(p[0], p[1], p[2]);
    this.fix.push(seamClip ? 0 : 1);
    return this.pos.length / 3 - 1;
  }
}

/**
 * Cuts a triangle soup at the clip planes. `stride` floats per vertex, position first; the other
 * attributes are interpolated along cut edges. Triangles made only of fixed vertices are kept.
 */
function clipSoup(src: { fix: number[]; idx: number[] }, read: (i: number) => number[], planes: ClipPlane[], emit: (v: number[]) => number) {
  const out: number[] = [];
  const reuse = new Map<number, number>();
  const keepOld = (i: number) => {
    let j = reuse.get(i);
    if (j === undefined) reuse.set(i, (j = emit(read(i))));
    return j;
  };
  const side = (v: number[], pl: ClipPlane) => (v[pl.axis] - pl.at) * pl.keep;
  for (let t = 0; t < src.idx.length; t += 3) {
    const ids = [src.idx[t], src.idx[t + 1], src.idx[t + 2]];
    const verts = ids.map(read);
    if (ids.every((i) => src.fix[i]) || planes.every((pl) => verts.every((v) => side(v, pl) >= -1e-4))) {
      out.push(...ids.map(keepOld));
      continue;
    }
    if (planes.some((pl) => verts.every((v) => side(v, pl) < 1e-4))) continue;
    // Sutherland-Hodgman against each plane in turn.
    let poly = verts;
    for (const pl of planes) {
      const next: number[][] = [];
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length];
        const da = side(a, pl), db = side(b, pl);
        if (da >= 0) next.push(a);
        if ((da >= 0) !== (db >= 0)) {
          const f = da / (da - db);
          next.push(a.map((x, n) => x + (b[n] - x) * f));
        }
      }
      poly = next;
      if (poly.length < 3) break;
    }
    if (poly.length < 3) continue;
    const ni = poly.map(emit);
    for (let k = 1; k < ni.length - 1; k++) out.push(ni[0], ni[k], ni[k + 1]);
  }
  return out;
}

export class Tile {
  meshes = new Map<number, MeshPart>();
  colliders = new Map<number, ColliderPart>();
  /** Per prop kind: x, y, z, yaw, sx, sy, sz, rgb (packed) per instance. */
  props = new Map<number, number[]>();
  /** Per prop kind, per instance: 1 if added with seam clipping off. */
  propFix = new Map<number, number[]>();
  min: V3 = [Infinity, Infinity, Infinity];
  max: V3 = [-Infinity, -Infinity, -Infinity];
  readonly ix: number;
  readonly iz: number;
  constructor(ix: number, iz: number) {
    this.ix = ix;
    this.iz = iz;
  }

  mesh(mat: number) {
    let m = this.meshes.get(mat);
    if (!m) this.meshes.set(mat, (m = new MeshPart()));
    return m;
  }
  collider(surface: number) {
    let c = this.colliders.get(surface);
    if (!c) this.colliders.set(surface, (c = new ColliderPart()));
    return c;
  }
  grow(p: V3) {
    for (let k = 0; k < 3; k++) {
      this.min[k] = Math.min(this.min[k], p[k]);
      this.max[k] = Math.max(this.max[k], p[k]);
    }
  }
}

export interface FaceOpts {
  mat: number;
  /** Collider surface, or omit for render-only. */
  collide?: number;
  color?: RGB;
  /** A colour for each point instead. */
  colors?: RGB[];
  /** Normal used for shading; also decides winding (front face points along it). */
  normal?: V3;
}

/**
 * All map geometry, binned into square tiles. Each primitive is placed in
 * the tile that contains its anchor point (callers pass one), so a tile
 * may slightly overhang its square; the runtime uses the real bounds.
 */
export class TileWorld {
  tiles = new Map<string, Tile>();
  readonly size: number;
  readonly originX: number;
  readonly originZ: number;
  constructor(size: number, originX: number, originZ: number) {
    this.size = size;
    this.originX = originX;
    this.originZ = originZ;
  }

  /** Tiles outside [0, nx) × [0, nz) are built but never written (but see extraRows). */
  nx = Infinity;
  nz = Infinity;
  /** Seam lines: geometry past them is cut off when the tiles are written. */
  clip: ClipPlane[] = [];
  /**
   * Extra tile rows written past the south (iz = -1), north (iz = nz), east (ix = -1) and west
   * (ix = nx) edges: at a seam, pieces anchored just across the line can still reach back over it.
   */
  extraRows: [number, number, number, number] = [0, 0, 0, 0];

  /** Cuts a tile's geometry at the seam lines and recomputes its bounds. */
  private clipTile(t: Tile) {
    for (const [mat, m] of t.meshes) {
      const n = new MeshPart();
      const read = (i: number) => [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2], m.nrm[i * 3], m.nrm[i * 3 + 1], m.nrm[i * 3 + 2], m.uv[i * 2], m.uv[i * 2 + 1], m.col[i * 3], m.col[i * 3 + 1], m.col[i * 3 + 2]];
      // Interpolated normals (smooth materials) are renormalised; flat ones are zero and stay so.
      const emit = (v: number[]) => {
        const l = Math.hypot(v[3], v[4], v[5]);
        const k = l > 1e-6 ? 1 / l : 0;
        return n.vert([v[0], v[1], v[2]], l > 1e-6 ? [v[3] * k, v[4] * k, v[5] * k] : [0, 0, 0], v[6], v[7], [v[8], v[9], v[10]]);
      };
      n.idx = clipSoup(m, read, this.clip, emit);
      if (n.idx.length) t.meshes.set(mat, n);
      else t.meshes.delete(mat);
    }
    for (const [surf, c] of t.colliders) {
      const n = new ColliderPart();
      n.idx = clipSoup(c, (i) => [c.pos[i * 3], c.pos[i * 3 + 1], c.pos[i * 3 + 2]], this.clip, (v) => n.vert([v[0], v[1], v[2]]));
      if (n.idx.length) t.colliders.set(surf, n);
      else t.colliders.delete(surf);
    }
    for (const [kind, list] of t.props) {
      const fix = t.propFix.get(kind) ?? [];
      const kept: number[] = [];
      for (let i = 0; i < list.length; i += 8) {
        if (fix[i / 8] || this.clip.every((pl) => (list[i + pl.axis] - pl.at) * pl.keep >= 0)) kept.push(...list.slice(i, i + 8));
      }
      if (kept.length) t.props.set(kind, kept);
      else t.props.delete(kind);
    }
    t.min = [Infinity, Infinity, Infinity];
    t.max = [-Infinity, -Infinity, -Infinity];
    for (const m of t.meshes.values()) for (let i = 0; i < m.pos.length; i += 3) t.grow([m.pos[i], m.pos[i + 1], m.pos[i + 2]]);
    for (const c of t.colliders.values()) for (let i = 0; i < c.pos.length; i += 3) t.grow([c.pos[i], c.pos[i + 1], c.pos[i + 2]]);
    for (const list of t.props.values()) for (let i = 0; i < list.length; i += 8) t.grow([list[i], list[i + 1] + list[i + 5], list[i + 2]]);
  }

  prop(t: Tile, kind: number, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, rgb: RGB = WHITE) {
    let list = t.props.get(kind);
    if (!list) t.props.set(kind, (list = []));
    let fix = t.propFix.get(kind);
    if (!fix) t.propFix.set(kind, (fix = []));
    fix.push(seamClip ? 0 : 1);
    const packed = (Math.round(rgb[0] * 255) << 16) | (Math.round(rgb[1] * 255) << 8) | Math.round(rgb[2] * 255);
    list.push(x, y, z, yaw, sx, sy, sz, packed);
    t.grow([x, y + sy, z]);
  }

  /**
   * Walls around a closed ring sharing vertices between neighbouring walls
   * (flat-shaded materials only). u runs along the perimeter.
   */
  wallRing(t: Tile, ring: P[], y0: number, y1: number, o: FaceOpts & { uScale: number; v0: number; vScale: number }) {
    const m = t.mesh(o.mat);
    const col = o.color ?? WHITE;
    const n = ring.length;
    // ring has positive area: outward normal (dz, -dx). Front faces are CCW seen from outside.
    let u = 0;
    const base = m.count;
    for (let i = 0; i <= n; i++) {
      const p = ring[i % n];
      if (i > 0) u += Math.hypot(p[0] - ring[i - 1][0], p[1] - ring[i - 1][1]);
      m.vert([p[0], y0, p[1]], [0, 0, 0], u * o.uScale, o.v0, col);
      m.vert([p[0], y1, p[1]], [0, 0, 0], u * o.uScale, o.v0 + (y1 - y0) * o.vScale, col);
      t.grow([p[0], y1, p[1]]);
    }
    for (let i = 0; i < n; i++) {
      const a = base + i * 2, b = base + (i + 1) * 2;
      // Bottom a, top a+1; bottom b, top b+1. (a, b+1, b) faces (dz, -dx): outward for a positive ring.
      m.idx.push(a, b + 1, b, a, a + 1, b + 1);
    }
  }

  /** Wall-only collider around a ring (8 shared vertices for a box). */
  wallCollider(t: Tile, ring: P[], y0: number, y1: number, surface: number) {
    const c = t.collider(surface);
    const base = c.pos.length / 3;
    for (const p of ring) {
      c.vert([p[0], y0, p[1]]);
      c.vert([p[0], y1, p[1]]);
    }
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = base + i * 2, b = base + ((i + 1) % n) * 2;
      c.idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }

  tileAt(x: number, z: number) {
    const ix = Math.floor((x - this.originX) / this.size);
    const iz = Math.floor((z - this.originZ) / this.size);
    const key = `${ix}_${iz}`;
    let t = this.tiles.get(key);
    if (!t) this.tiles.set(key, (t = new Tile(ix, iz)));
    return t;
  }

  /**
   * Planar polygon face (convex or a triangle fan from vertex 0), given in
   * any winding; it's oriented to face `normal` (or the geometric normal).
   */
  face(t: Tile, pts: V3[], uvs: [number, number][], o: FaceOpts) {
    let geo = norm3(cross3(sub3(pts[1], pts[0]), sub3(pts[2], pts[0])));
    let order = pts.map((_, i) => i);
    const want = o.normal ? norm3(o.normal) : geo;
    if (dot3(geo, want) < 0) {
      order = order.reverse();
      geo = [-geo[0], -geo[1], -geo[2]];
    }
    const c = o.color ?? WHITE;
    const m = t.mesh(o.mat);
    const ids = order.map((i) => m.vert(pts[i], want, uvs[i][0], uvs[i][1], o.colors?.[i] ?? c));
    for (let k = 1; k < ids.length - 1; k++) m.idx.push(ids[0], ids[k], ids[k + 1]);
    for (const p of pts) t.grow(p);
    if (o.collide !== undefined) {
      const cp = t.collider(o.collide);
      const cid = order.map((i) => cp.vert(pts[i]));
      for (let k = 1; k < cid.length - 1; k++) cp.idx.push(cid[0], cid[k], cid[k + 1]);
    }
  }

  /** Collider-only polygon (fan). */
  solid(t: Tile, pts: V3[], surface: number) {
    const cp = t.collider(surface);
    const ids = pts.map((p) => cp.vert(p));
    for (let k = 1; k < ids.length - 1; k++) cp.idx.push(ids[0], ids[k], ids[k + 1]);
    for (const p of pts) t.grow(p);
  }

  /**
   * Strip between two parallel polylines (same length), e.g. a road ribbon.
   * `uvL`/`uvR` give per-vertex uv. Faces up unless `normal` says otherwise.
   */
  strip(t: Tile, left: V3[], right: V3[], uvL: [number, number][], uvR: [number, number][], o: FaceOpts) {
    for (let i = 0; i < left.length - 1; i++) {
      this.face(t, [left[i], right[i], right[i + 1], left[i + 1]], [uvL[i], uvR[i], uvR[i + 1], uvL[i + 1]], { normal: [0, 1, 0], ...o });
    }
  }

  /**
   * Vertical wall quad from ground segment a→b between heights y0 and y1,
   * facing `outward` (x, z). u runs along the wall from u0 at a.
   */
  wall(t: Tile, a: P, b: P, y0: number, y1: number, outward: P, o: FaceOpts & { u0?: number; uScale?: number; v0?: number; vScale?: number; ya?: number; yb?: number }) {
    const us = o.uScale ?? 1, vs = o.vScale ?? 1, u0 = o.u0 ?? 0, v0 = o.v0 ?? 0;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ya = o.ya ?? 0, yb = o.yb ?? 0;
    this.face(
      t,
      [[a[0], y0 + ya, a[1]], [b[0], y0 + yb, b[1]], [b[0], y1 + yb, b[1]], [a[0], y1 + ya, a[1]]],
      [[u0, v0], [u0 + L * us, v0], [u0 + L * us, v0 + (y1 - y0) * vs], [u0, v0 + (y1 - y0) * vs]],
      { ...o, normal: [outward[0], 0, outward[1]] },
    );
  }

  /** Horizontal polygon at height y (any simple polygon, triangulated). */
  flat(t: Tile, poly: P[], y: number, o: FaceOpts & { uvScale?: number; down?: boolean }) {
    const tris = triangulate(poly);
    const s = o.uvScale ?? 1;
    const n: V3 = o.down ? [0, -1, 0] : [0, 1, 0];
    for (const [a, b, c] of tris) {
      const pts: V3[] = [a, b, c].map((i) => [poly[i][0], y, poly[i][1]]);
      this.face(t, pts, [a, b, c].map((i) => [poly[i][0] * s, poly[i][1] * s] as [number, number]), { ...o, normal: n });
    }
  }

  /** Extruded prism: walls of `poly` from y0 to y1 plus a top cap. */
  prism(t: Tile, poly: P[], y0: number, y1: number, o: FaceOpts & { top?: number; uvScale?: number; noTop?: boolean }) {
    const ring = signedArea(poly) < 0 ? poly.slice().reverse() : poly;
    const s = o.uvScale ?? 0.25;
    let u = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-4) continue;
      const out: P = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
      this.wall(t, a, b, y0, y1, out, { ...o, u0: u * s, uScale: s, v0: y0 * s, vScale: s });
      u += L;
    }
    if (!o.noTop) this.flat(t, ring, y1, { ...o, mat: o.top ?? o.mat, uvScale: s });
  }

  /** Oriented box: centre (x, y, z), half extents, yaw about +Y. */
  box(t: Tile, c: V3, half: V3, yaw: number, o: FaceOpts & { uvScale?: number; noBottom?: boolean }) {
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    // Local x axis = (cos, -sin) in (x, z) so yaw matches the sim (yaw 0 faces +Z).
    const ax: P = [cs, -sn], az: P = [sn, cs];
    const corner = (sx: number, sz: number): P => [c[0] + ax[0] * half[0] * sx + az[0] * half[2] * sz, c[2] + ax[1] * half[0] * sx + az[1] * half[2] * sz];
    const ring: P[] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    this.prism(t, ring, c[1] - half[1], c[1] + half[1], o);
    if (!o.noBottom) this.flat(t, ring, c[1] - half[1], { ...o, down: true });
  }

  /**
   * Surface of revolution around a vertical axis. `profile` is [radius, y]
   * from bottom to top; smooth normals. u wraps 0..1 around, v from vRange.
   */
  lathe(t: Tile, cx: number, cz: number, profile: [number, number][], segs: number, o: FaceOpts & { vRange?: [number, number]; uWraps?: number }) {
    const m = t.mesh(o.mat);
    const col = o.color ?? WHITE;
    const [va, vb] = o.vRange ?? [0, 1];
    const wraps = o.uWraps ?? 1;
    const rows: number[][] = [];
    for (let j = 0; j < profile.length; j++) {
      // Profile slope -> normal (radial, up) components.
      const pPrev = profile[Math.max(0, j - 1)], pNext = profile[Math.min(profile.length - 1, j + 1)];
      const dr = pNext[0] - pPrev[0], dy = pNext[1] - pPrev[1];
      const nl = Math.hypot(dr, dy) || 1;
      const nr = dy / nl, ny = -dr / nl;
      const row: number[] = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const p: V3 = [cx + ca * profile[j][0], profile[j][1], cz + sa * profile[j][0]];
        row.push(m.vert(p, [ca * nr, ny, sa * nr], (i / segs) * wraps, va + ((vb - va) * j) / (profile.length - 1), col));
        t.grow(p);
      }
      rows.push(row);
    }
    for (let j = 0; j < profile.length - 1; j++)
      for (let i = 0; i < segs; i++) {
        const a = rows[j][i], b = rows[j][i + 1], c = rows[j + 1][i + 1], d = rows[j + 1][i];
        // Outward-facing winding: (a, d, c) and (a, c, b) given angle increasing toward +z from +x.
        m.idx.push(a, d, c, a, c, b);
      }
    if (o.collide !== undefined) {
      // Coarse collider: 8-sided version of the same profile.
      const cp = t.collider(o.collide);
      const n = 8;
      const cr: number[][] = profile.map(([r, y]) => {
        const row: number[] = [];
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          row.push(cp.vert([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r]));
        }
        return row;
      });
      for (let j = 0; j < cr.length - 1; j++)
        for (let i = 0; i < n; i++) {
          const a = cr[j][i], b = cr[j][(i + 1) % n], c = cr[j + 1][(i + 1) % n], d = cr[j + 1][i];
          cp.idx.push(a, d, c, a, c, b);
        }
    }
  }

  /** Writes tiles as `t_<ix>_<iz>.bin`; returns manifest entries. */
  async write(dir: string, prefix = 't') {
    const { writeFile, mkdir, rm, readdir } = await import('node:fs/promises');
    // Overwrite in place (deleting the folder confuses dev servers watching it);
    // only tiles that no longer exist are removed afterwards.
    await mkdir(dir, { recursive: true });
    const stale = new Set((await readdir(dir)).filter((f) => f.endsWith('.bin') && f.startsWith(`${prefix}_`)));
    const entries = [];
    for (const t of this.tiles.values()) {
      const [es, en, ee, ew] = this.extraRows;
      if (t.ix < -ee || t.iz < -es || t.ix >= this.nx + ew || t.iz >= this.nz + en) continue;
      if (this.clip.length) this.clipTile(t);
      if (!t.meshes.size && !t.colliders.size && !t.props.size) continue;
      const file = `${prefix}_${t.ix}_${t.iz}.bin`;
      const buf = packTile(file, encodeTile(t));
      await writeFile(`${dir}/${file}`, buf);
      stale.delete(file);
      let verts = 0, tris = 0;
      for (const m of t.meshes.values()) { verts += m.count; tris += m.idx.length / 3; }
      entries.push({
        ix: t.ix, iz: t.iz, file, bytes: buf.byteLength, verts, tris,
        min: t.min.map((v) => +v.toFixed(2)), max: t.max.map((v) => +v.toFixed(2)),
      });
    }
    for (const f of stale) await rm(`${dir}/${f}`);
    return entries;
  }
}

export function triangulate(poly: P[]): [number, number, number][] {
  const contour = poly.map((p) => new Vector2(p[0], p[1]));
  return ShapeUtils.triangulateShape(contour, []) as [number, number, number][];
}

/**
 * Tile binary layout (little-endian, 4-byte aligned):
 *   u32 magic 'CWT1', u32 header bytes, header JSON (space-padded), data.
 * Header: { meshes: [{ mat, verts, tris, idx16, pos, nrm, uv, col, idx }],
 *           colliders: [{ surface, verts, tris, pos, idx }],
 *           props: [{ kind, count, data }] }
 * nrm is -1 for flat-shaded materials. Prop data is f32×8 per instance:
 * x, y, z, yaw, sx, sy, sz, rgb packed as 0xRRGGBB (exact in f32).
 * Offsets are byte offsets into the data section. pos/nrm are f32×3,
 * uv f32×2, col u8×4 (normalised), idx u16 or u32; collider idx always u32.
 */
function encodeTile(t: Tile): Uint8Array {
  const chunks: Uint8Array[] = [];
  let off = 0;
  const push = (arr: ArrayBufferView) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const at = off;
    chunks.push(bytes);
    off += bytes.byteLength;
    const pad = (4 - (off % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      off += pad;
    }
    return at;
  };
  const header: { meshes: object[]; colliders: object[]; props: object[] } = { meshes: [], colliders: [], props: [] };
  for (const [mat, m] of [...t.meshes.entries()].sort((a, b) => a[0] - b[0])) {
    if (!m.idx.length) continue;
    const idx16 = m.count < 65536;
    const col = new Uint8Array(m.count * 4);
    for (let i = 0; i < m.count; i++) {
      for (let k = 0; k < 3; k++) col[i * 4 + k] = Math.round(Math.min(1, Math.max(0, m.col[i * 3 + k])) * 255);
      col[i * 4 + 3] = 255;
    }
    header.meshes.push({
      mat, verts: m.count, tris: m.idx.length / 3, idx16,
      pos: push(new Float32Array(m.pos)),
      nrm: SMOOTH.has(mat) ? push(new Float32Array(m.nrm)) : -1,
      uv: push(new Float32Array(m.uv)),
      col: push(col),
      idx: push(idx16 ? new Uint16Array(m.idx) : new Uint32Array(m.idx)),
    });
  }
  for (const [surface, c] of t.colliders.entries()) {
    if (!c.idx.length) continue;
    header.colliders.push({
      surface, verts: c.pos.length / 3, tris: c.idx.length / 3,
      pos: push(new Float32Array(c.pos)),
      idx: push(new Uint32Array(c.idx)),
    });
  }
  for (const [kind, list] of t.props.entries()) {
    header.props.push({ kind, count: list.length / 8, data: push(new Float32Array(list)) });
  }
  let json = JSON.stringify(header);
  while (json.length % 4) json += ' ';
  const head = new TextEncoder().encode(json);
  const out = new Uint8Array(8 + head.byteLength + off);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x31545743, true); // 'CWT1'
  dv.setUint32(4, head.byteLength, true);
  out.set(head, 8);
  let p = 8 + head.byteLength;
  for (const c of chunks) {
    out.set(c, p);
    p += c.byteLength;
  }
  return out;
}
