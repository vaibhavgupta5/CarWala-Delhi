import * as THREE from 'three/webgpu';
import { REFLECT_LAYER, SHADOW_LAYER } from '../../render/layers';
import { Ranged, type Picker, upload, warmBuffer } from '../../render/ranged';
import { MAT } from './materials';
import type { PropKit, PropPart } from './props';
import { CELL, PART, type PropGroup, type StreetTile } from './tileFormat';

/** Room in one page of the shared street buffers: vertices (32 bytes each) and indices (4 bytes). */
const PAGE_VERTS = 400_000, PAGE_INDICES = 720_000;
/** Ground is drawn after the walls and cars that hide much of it. */
const FLAT = new Set<number>([MAT.asphalt, MAT.paving, MAT.paint, MAT.grass, MAT.water, MAT.sandstonePave, MAT.dirt, MAT.kerb, MAT.ballast]);
/** How far outside the picture props are kept ready (m), so that turning the camera rarely means sending them again. */
const SLACK = 14;

/** A run of free room, and the runs themselves in order. */
type Run = [at: number, size: number];

function take(free: Run[], size: number) {
  for (let i = 0; i < free.length; i++) {
    const r = free[i];
    if (r[1] < size) continue;
    const at = r[0];
    r[0] += size;
    r[1] -= size;
    if (!r[1]) free.splice(i, 1);
    return at;
  }
  return -1;
}

function giveBack(free: Run[], at: number, size: number) {
  let i = 0;
  while (i < free.length && free[i][0] < at) i++;
  free.splice(i, 0, [at, size]);
  for (const k of [i, i - 1]) {
    if (k < 0 || k + 1 >= free.length || free[k][0] + free[k][1] !== free[k + 1][0]) continue;
    free[k][1] += free[k + 1][1];
    free.splice(k + 1, 1);
  }
}

/** The street meshes of many tiles in one set of buffers, with one mesh per material that draws whichever pieces are in view. */
class Page {
  readonly freeV: Run[] = [[0, PAGE_VERTS]];
  readonly freeI: Run[] = [[0, PAGE_INDICES]];
  readonly mats: (Ranged | undefined)[] = [];
  readonly far: Ranged;
  readonly shadow: Ranged;
  readonly reflect: Ranged;
  private geo = new THREE.BufferGeometry();
  readonly attrs: Record<'position' | 'normal' | 'uv' | 'color' | 'flat', THREE.BufferAttribute>;
  readonly index: THREE.BufferAttribute;

  constructor(renderer: THREE.WebGPURenderer, stand: THREE.Material) {
    const a = (array: THREE.TypedArray, size: number, norm = false) => new THREE.BufferAttribute(array, size, norm);
    this.attrs = {
      position: a(new Float32Array(PAGE_VERTS * 3), 3),
      normal: a(new Int8Array(PAGE_VERTS * 4), 4, true),
      uv: a(new Float32Array(PAGE_VERTS * 2), 2),
      color: a(new Uint8Array(PAGE_VERTS * 4), 4, true),
      flat: a(new Uint8Array(PAGE_VERTS * 4), 4, true),
    };
    this.index = a(new Uint32Array(PAGE_INDICES), 1);
    for (const at of Object.values(this.attrs)) warmBuffer(renderer, at);
    warmBuffer(renderer, this.index, true);
    const shape = (g: THREE.BufferGeometry, names: ('position' | 'normal' | 'uv' | 'color')[], col: 'color' | 'flat') => {
      for (const n of names) g.setAttribute(n, this.attrs[n === 'color' ? col : n]);
      g.setIndex(this.index);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      return g;
    };
    shape(this.geo, ['position', 'normal', 'uv', 'color'], 'color');
    const flat = shape(new THREE.BufferGeometry(), ['position', 'color'], 'flat');
    this.far = new Ranged(flat, stand);
    this.far.receiveShadow = true;
    this.far.depth = 0.99991;
    this.reflect = new Ranged(flat, stand);
    this.reflect.layers.set(REFLECT_LAYER);
    this.reflect.receiveShadow = true;
    this.shadow = new Ranged(shape(new THREE.BufferGeometry(), ['position'], 'color'), stand);
    this.shadow.layers.set(SHADOW_LAYER);
    this.shadow.castShadow = true;
  }

  /** The mesh of a material, made on first use. */
  mesh(id: number, mat: THREE.Material, root: THREE.Object3D) {
    let m = this.mats[id];
    if (!m) {
      m = this.mats[id] = new Ranged(this.geo, mat);
      m.receiveShadow = true;
      // Walls first, ground after; see-through stains before whatever else is see-through.
      m.depth = mat.transparent ? 1 : FLAT.has(id) ? 0.99995 : 0.9999;
      root.add(m);
    }
    return m;
  }
}

/** A tile's place in the shared buffers. */
export interface StreetPiece {
  page: Page;
  v: number;
  i: number;
  tile: StreetTile;
  indices: number;
  box: THREE.Box3;
  spheres: THREE.Sphere[];
  /** In the buffers and to be drawn. */
  on: boolean;
  /** Far enough to be drawn as its flat stand-in. */
  far: boolean;
  dist: number;
  props: PropChunk[];
}

/** All of one kind of prop in a tile. */
export class PropChunk {
  readonly cells: { n: number; mats: Float32Array; cols: Float32Array; ball: THREE.Sphere; in: [boolean, boolean] }[] = [];
  constructor(readonly set: PropSet, readonly group: PropGroup, reach: number) {
    const c = group.cells;
    for (let o = 0; o < c.length; o += CELL) {
      const from = c[o], n = c[o + 1];
      this.cells.push({
        n, mats: group.mats.subarray(from * 16, (from + n) * 16), cols: group.cols.subarray(from * 3, (from + n) * 3),
        ball: new THREE.Sphere(new THREE.Vector3(c[o + 2], c[o + 3], c[o + 4]), c[o + 5] + c[o + 6] * reach), in: [false, false],
      });
    }
  }
  get parts() {
    return this.set.parts;
  }
  /** Moves one of them (a post that leans, or is gone). */
  place(i: number, m: THREE.Matrix4) {
    m.toArray(this.group.mats, i * 16);
    for (const v of this.set.views) v.stale = true;
  }
  tint(i: number, out: THREE.Color) {
    return out.fromArray(this.group.cols, i * 3);
  }
}

/** The instances of one kind of prop that one camera sees, nearest tile first, in one buffer all its parts share. */
class PropView {
  stale = true;
  readonly meshes: { im: THREE.InstancedMesh; part: PropPart }[] = [];
  private cap = 256;
  private tiles: StreetPiece[] = [];
  /** Instances up to and including each of `tiles`. */
  private ends: number[] = [];

  constructor(private set: PropSet, private which: 0 | 1, root: THREE.Object3D) {
    for (const part of set.parts) {
      if (which === 1 && !part.shadow) continue;
      const im = new THREE.InstancedMesh(part.geo, part.mat, 1);
      im.receiveShadow = which === 0;
      im.castShadow = which === 1;
      if (which === 1) im.layers.set(SHADOW_LAYER);
      im.frustumCulled = false;
      im.matrixAutoUpdate = false;
      im.visible = false;
      // (See-through light pools go on the ground after its stains.)
      Object.assign(im, { still: true, fed: true, depth: part.mat.transparent ? 0.99999 : part.mat.alphaTest ? 0.99992 : 0.99988 });
      this.meshes.push({ im, part });
      root.add(im);
    }
    this.room(this.cap);
  }

  private room(n: number) {
    while (this.cap < n) this.cap *= 2;
    const make = (size: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * size), size);
      a.setUsage(THREE.StreamDrawUsage);
      // (Nothing here moves, so where it was last frame, which smooth anti-aliasing asks for, is where it is.)
      a.clone = () => a;
      warmBuffer(this.set.renderer, a, false, true);
      return a;
    };
    const old = this.meshes[0]?.im;
    const was = old && this.live ? [old.instanceMatrix, this.meshes.find((m) => m.im.instanceColor)?.im.instanceColor] : [];
    const mats = make(16), cols = this.set.tinted ? make(3) : null;
    for (const { im, part } of this.meshes) {
      im.instanceMatrix = mats;
      im.instanceColor = part.tinted ? cols : null;
      (im as unknown as { regrown?: number }).regrown = ((im as unknown as { regrown?: number }).regrown ?? 0) + 1;
    }
    this.live = true;
    // (After the frame in hand: it may still be drawn from them.)
    if (was.length) setTimeout(() => was.forEach((a) => (a as unknown as { dispose?(): void } | undefined)?.dispose?.()), 500);
  }
  private live = false;

  pick(near: StreetPiece[], frustum: THREE.Frustum, cutOf: (p: PropPart) => number) {
    if (!this.meshes.length) return;
    let widest = 0;
    for (const { part } of this.meshes) widest = Math.max(widest, cutOf(part));
    const w = this.which, reach = widest;
    const wanted = (t: StreetPiece) => t.on && !t.far && t.dist < reach;
    // Does what was sent still hold every square in view?
    if (!this.stale) {
      let k = 0;
      look: for (const t of near) {
        if (!wanted(t)) continue;
        for (const c of t.props) {
          if (c.set !== this.set) continue;
          // (Same tiles in the same order, so that a shorter distance is a shorter run.)
          if (this.tiles[k++] !== t) {
            this.stale = true;
            break look;
          }
          for (const q of c.cells) {
            if (!q.in[w] && frustum.intersectsSphere(q.ball)) {
              this.stale = true;
              break look;
            }
          }
        }
      }
      if (k !== this.tiles.length) this.stale = true;
    }
    if (this.stale) this.send(near, frustum, wanted);
    for (const { im, part } of this.meshes) {
      const cut = cutOf(part);
      let n = 0;
      for (let i = 0; i < this.tiles.length && this.tiles[i].dist < cut; i++) n = this.ends[i];
      im.count = n;
      im.visible = n > 0;
    }
  }

  private send(near: StreetPiece[], frustum: THREE.Frustum, wanted: (t: StreetPiece) => boolean) {
    this.stale = false;
    this.tiles.length = this.ends.length = 0;
    const w = this.which;
    let n = 0;
    for (const t of near) {
      if (!wanted(t)) continue;
      for (const c of t.props) {
        if (c.set !== this.set) continue;
        for (const q of c.cells) {
          q.ball.radius += SLACK;
          q.in[w] = frustum.intersectsSphere(q.ball);
          q.ball.radius -= SLACK;
          if (q.in[w]) n += q.n;
        }
        this.tiles.push(t);
        this.ends.push(n);
      }
    }
    if (n > this.cap) this.room(n);
    if (!n) return;
    const { instanceMatrix: m } = this.meshes[0].im, c = this.meshes.find((e) => e.im.instanceColor)?.im.instanceColor;
    const ma = m.array as Float32Array, ca = c?.array as Float32Array | undefined;
    let at = 0;
    for (const t of near) {
      if (!wanted(t)) continue;
      for (const ch of t.props) {
        if (ch.set !== this.set) continue;
        for (const q of ch.cells) {
          if (!q.in[w]) continue;
          ma.set(q.mats, at * 16);
          ca?.set(q.cols, at * 3);
          at += q.n;
        }
      }
    }
    upload(this.set.renderer, m, 0, ma, n * 16);
    if (c && ca) upload(this.set.renderer, c, 0, ca, n * 3);
  }

  dispose() {
    for (const { im } of this.meshes) {
      im.removeFromParent();
      im.dispose();
    }
  }
}

/** One kind of prop all over the map: a view for the picture, and one for the sun's shadows. */
class PropSet {
  readonly views: PropView[];
  readonly tinted: boolean;
  /** How far the prop reaches from its foot at scale 1 (m). */
  readonly reach: number;
  constructor(readonly renderer: THREE.WebGPURenderer, readonly parts: PropPart[], main: THREE.Object3D, shadow: THREE.Object3D) {
    this.tinted = parts.some((p) => p.tinted);
    let r = 0;
    for (const { geo } of parts) {
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      r = Math.max(r, geo.boundingSphere!.center.length() + geo.boundingSphere!.radius);
    }
    this.reach = r;
    this.views = [new PropView(this, 0, main), new PropView(this, 1, shadow)];
  }
}

/**
 * Draws every loaded tile from shared buffers: one draw per street material and one per kind of prop,
 * instead of one of each per tile. What each camera sees is picked as three.js walks the scene (`pick`, called
 * from createRenderer.ts): whole pieces of the buffers for the streets, squares of 32 m for the props.
 */
export class Streets {
  /** In the picture; the sun's shadow camera only; the reflection probe only. */
  readonly main: THREE.Group & Picker = new THREE.Group();
  readonly shadow: THREE.Group & Picker = new THREE.Group();
  readonly reflect: THREE.Group & Picker = new THREE.Group();
  private pages: Page[] = [];
  private sets = new Map<number, PropSet>();
  /** Tiles in the buffers, nearest first (see sort). */
  private near: StreetPiece[] = [];
  /** Draw distances: scales for props' own cuts (see DelhiWorld.detail and reach). */
  detail = 1;
  reach = 1;

  constructor(private renderer: THREE.WebGPURenderer, private mats: THREE.Material[], private kit: PropKit, private stand: THREE.Material) {
    for (const g of [this.main, this.shadow, this.reflect]) g.matrixAutoUpdate = false;
    this.main.view = 'main';
    this.main.pick = (f) => this.pickMain(f);
    this.shadow.view = 'shadow';
    this.shadow.pick = (f) => this.pickShadow(f);
    this.reflect.view = 'reflect';
    this.reflect.pick = (f) => this.pickReflect(f);
  }

  /** Finds room for a tile. Nothing is drawn before `on` is set. */
  add(tile: StreetTile): StreetPiece {
    const indices = tile.idx.length;
    let page: Page | undefined, v = -1, i = -1;
    for (const p of this.pages) {
      v = take(p.freeV, tile.verts);
      if (v < 0) continue;
      i = take(p.freeI, indices);
      if (i >= 0) {
        page = p;
        break;
      }
      giveBack(p.freeV, v, tile.verts);
    }
    if (!page) {
      page = new Page(this.renderer, this.stand);
      this.pages.push(page);
      this.main.add(page.far);
      this.shadow.add(page.shadow);
      this.reflect.add(page.reflect);
      v = take(page.freeV, tile.verts);
      i = take(page.freeI, indices);
    }
    const spheres: THREE.Sphere[] = [];
    for (let o = 0; o < tile.parts.length; o += PART) {
      spheres.push(new THREE.Sphere(new THREE.Vector3(tile.parts[o + 3], tile.parts[o + 4], tile.parts[o + 5]), tile.parts[o + 6]));
      page.mesh(tile.parts[o], this.mats[tile.parts[o]], this.main);
    }
    const box = new THREE.Box3(new THREE.Vector3(...tile.min), new THREE.Vector3(...tile.max));
    const piece: StreetPiece = { page, v, i, tile, indices, box, spheres, on: false, far: false, dist: Infinity, props: [] };
    this.near.push(piece);
    return piece;
  }

  /** Sends a tile's shapes, in steps short enough for one frame. */
  fill(p: StreetPiece, flat: (t: StreetTile) => Uint8Array): (() => void)[] {
    const { tile: t, page, v, i } = p, r = this.renderer, a = page.attrs;
    return [
      () => {
        for (let k = 0; k < t.idx.length; k++) t.idx[k] += v;
        upload(r, page.index, i, t.idx);
        upload(r, a.position, v * 3, t.pos);
      },
      () => {
        upload(r, a.normal, v * 4, t.nrm);
        upload(r, a.uv, v * 2, t.uv);
        upload(r, a.color, v * 4, t.col);
      },
      () => {
        upload(r, a.flat, v * 4, flat(t));
        // (On the graphics chip now.)
        t.pos = t.uv = new Float32Array(0);
        t.nrm = new Int8Array(0);
        t.col = new Uint8Array(0);
        t.idx = new Uint32Array(0);
      },
    ];
  }

  /** A tile's props of one kind, or null if the game has no such prop. */
  addProps(p: StreetPiece, g: PropGroup) {
    const parts = this.kit.kinds[g.kind];
    if (!parts) return null;
    let set = this.sets.get(g.kind);
    if (!set) this.sets.set(g.kind, (set = new PropSet(this.renderer, parts, this.main, this.shadow)));
    const c = new PropChunk(set, g, set.reach);
    p.props.push(c);
    return c;
  }

  remove(p: StreetPiece) {
    p.on = false;
    giveBack(p.page.freeV, p.v, p.tile.verts);
    giveBack(p.page.freeI, p.i, p.indices);
    this.near.splice(this.near.indexOf(p), 1);
  }

  /** Puts the tiles in order of their distance again (nearly always they are already). */
  sort() {
    const l = this.near;
    for (let i = 1; i < l.length; i++) {
      const t = l[i];
      let k = i - 1;
      for (; k >= 0 && l[k].dist > t.dist; k--) l[k + 1] = l[k];
      l[k + 1] = t;
    }
  }

  /** (A negative cut is street clutter's own distance, scaled by the graphics detail.) */
  private cutOf = (p: PropPart) =>
    p.cut !== undefined ? p.cut * this.detail : Math.min(360, Math.max(110, 70 + p.geo.boundingSphere!.radius * 48)) * this.reach;

  private pickMain(f: THREE.Frustum) {
    for (const p of this.pages) {
      p.far.wipe();
      for (const m of p.mats) m?.wipe();
    }
    for (const t of this.near) {
      if (!t.on || !f.intersectsBox(t.box)) continue;
      const { page, i, tile } = t;
      if (t.far) {
        page.far.put(i + tile.stand[0], tile.stand[1]);
        continue;
      }
      const q = tile.parts;
      for (let k = 0, o = 0; o < q.length; k++, o += PART) if (f.intersectsSphere(t.spheres[k])) page.mats[q[o]]!.put(i + q[o + 1], q[o + 2]);
    }
    for (const p of this.pages) {
      p.far.close();
      for (const m of p.mats) m?.close();
      // (See-through: furthest first.)
      p.mats[MAT.grime]?.reverse();
    }
    for (const s of this.sets.values()) s.views[0].pick(this.near, f, this.cutOf);
  }

  private pickShadow(f: THREE.Frustum) {
    for (const p of this.pages) p.shadow.wipe();
    for (const t of this.near) if (t.on && f.intersectsBox(t.box)) t.page.shadow.put(t.i + t.tile.shadow[0], t.tile.shadow[1]);
    for (const p of this.pages) p.shadow.close();
    for (const s of this.sets.values()) s.views[1].pick(this.near, f, this.cutOf);
  }

  private pickReflect(f: THREE.Frustum) {
    for (const p of this.pages) p.reflect.wipe();
    for (const t of this.near) if (t.on && f.intersectsBox(t.box)) t.page.reflect.put(t.i + t.tile.stand[0], t.tile.stand[1]);
    for (const p of this.pages) p.reflect.close();
  }

  /** Shapes laid out as in the shared buffers, for building shaders ahead (see DelhiWorld.swatches). */
  static speck(flat = false) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    if (!flat) {
      g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array([0, 127, 0, 0, 0, 127, 0, 0, 0, 127, 0, 0]), 4, true));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
    }
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(12), 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1));
    return g;
  }

  dispose() {
    for (const s of this.sets.values()) for (const v of s.views) v.dispose();
    for (const p of this.pages) {
      for (const m of [p.far, p.shadow, p.reflect, ...p.mats]) {
        m?.removeFromParent();
        m?.geometry.dispose();
        m?.dispatchEvent({ type: 'dispose' } as never);
      }
    }
    this.pages = [];
    this.near = [];
  }
}
