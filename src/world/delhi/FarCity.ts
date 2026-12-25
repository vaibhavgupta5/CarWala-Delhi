import * as THREE from 'three/webgpu';
import { attribute, normalWorldGeometry, positionLocal, select, texture, vec3 } from 'three/tsl';
import { airU, farWindows } from '../../env/Air';
import type { RoadGraph } from './RoadGraph';

/** Side of a piece of the far city (m), and how far from the car pieces are drawn at most. */
const CELL = 1024;
const REACH = 3200;
/** Tiles per row of the little picture that says which tiles stand in full. */
const COLS = 64;
/** Limewash, ochre, brick and concrete, as in the map build (scripts/map/buildings.ts), a little greyer. */
const WALLS = [0xd9cdb8, 0xcdb894, 0xc9a48c, 0xb9c4b4, 0xb7c3cb, 0xa9583f, 0xb5b0a6, 0xc7a869, 0xd6c3b8, 0xe0d8c8].map((h) => new THREE.Color(h));
const LEAVES = [0x2f4a22, 0x3b5a28, 0x4a6530, 0x34512c].map((h) => new THREE.Color(h));

export interface Shown {
  readonly shownVersion: number;
  shownTiles(): Iterable<{ key: string; min: [number, number, number]; max: [number, number, number] }>;
}
interface TileBox { key: string; min: [number, number, number]; max: [number, number, number] }

/** 0..1, the same every time for the same number. */
const rand = (n: number) => {
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
};

/**
 * The city beyond the streets that are loaded: every block of any size as plain walls and a roof, and
 * the trees along roads and in parks, out to where the haze takes them. Made from the outlines the
 * radar already has, a piece of a square kilometre at a time, one draw each. A block steps aside
 * (in the vertex shader) while the tile it belongs to stands there in full.
 */
export class FarCity {
  readonly root = new THREE.Group();
  private cells = new Map<string, { mesh: THREE.Mesh | null; x: number; z: number }>();
  private filing = new Map<string, number[]>();
  private from: Int32Array;
  private trees = new Map<string, number[]>();
  private job: { key: string; run: Generator<void, THREE.Mesh | null> } | null = null;
  private flags = new Uint8Array(COLS * COLS);
  private flagTex: THREE.DataTexture;
  private index = new Map<string, number>();
  private version = -1;
  private mat: THREE.MeshStandardNodeMaterial;

  constructor(private graph: RoadGraph, private tiles: TileBox[], private world: Partial<Shown>, wall: THREE.Color, roof: THREE.Color) {
    this.root.name = 'far-city';
    this.root.matrixAutoUpdate = false;
    tiles.forEach((t, i) => this.index.set(t.key, i));
    this.flagTex = new THREE.DataTexture(this.flags, COLS, COLS, THREE.RedFormat, THREE.UnsignedByteType);
    this.flagTex.unpackAlignment = 1;
    this.flagTex.needsUpdate = true;
    this.mat = this.material();
    this.walls = WALLS.map((c) => c.clone().multiply(wall));
    this.roof = roof;
    // Blocks and trees filed by piece.
    const n = graph.buildingCounts.length, C = graph.buildingCoords;
    this.from = new Int32Array(n + 1);
    for (let i = 0, o = 0; i < n; i++) {
      const k = graph.buildingCounts[i];
      let area = 0;
      for (let a = 0, b = k - 1; a < k; b = a++) area += (C[o + b * 2] - C[o]) * (C[o + a * 2 + 1] - C[o + 1]) - (C[o + a * 2] - C[o]) * (C[o + b * 2 + 1] - C[o + 1]);
      area = Math.abs(area) / 32;
      if ((graph.buildingHeights[i] >= 8 && area > 40) || area > 300) this.file(this.filing, C[o] / 4, C[o + 1] / 4, i);
      o += k * 2;
      this.from[i + 1] = o;
    }
    this.plant();
  }

  private walls: THREE.Color[];
  private roof: THREE.Color;

  private file(into: Map<string, number[]>, x: number, z: number, ...v: number[]) {
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    let l = into.get(key);
    if (!l) into.set(key, (l = []));
    l.push(...v);
  }

  /** Trees both sides of the wider roads and scattered over the parks. */
  private plant() {
    for (const e of this.graph.edges) {
      if (e.rank < 2 || e.halfW < 3) continue;
      for (let s = 12 + rand(e.id) * 20, i = 1; s < e.len; s += 26) {
        while (i < e.cum.length - 1 && e.cum[i] < s) i++;
        const t = (s - e.cum[i - 1]) / Math.max(0.01, e.cum[i] - e.cum[i - 1]), dx = (e.xs[i] - e.xs[i - 1]), dz = (e.zs[i] - e.zs[i - 1]), l = Math.hypot(dx, dz) || 1;
        if (e.ys[i] > 1) continue;
        for (const side of [-1, 1]) {
          const r = rand(e.id * 131 + Math.round(s) * 7 + side);
          if (r > 0.55) continue;
          const off = side * (e.halfW + 3 + r * 4);
          const x = e.xs[i - 1] + dx * t - (dz / l) * off, z = e.zs[i - 1] + dz * t + (dx / l) * off;
          this.file(this.trees, x, z, x, z, 6.5 + r * 9);
        }
      }
    }
    for (const a of this.graph.areas) {
      if (a.k !== 'green') continue;
      const p = a.pts;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < p.length; i += 2) {
        x0 = Math.min(x0, p[i]);
        x1 = Math.max(x1, p[i]);
        z0 = Math.min(z0, p[i + 1]);
        z1 = Math.max(z1, p[i + 1]);
      }
      const step = Math.max(24, Math.sqrt(((x1 - x0) * (z1 - z0)) / 900));
      for (let z = z0 + step / 2; z < z1; z += step)
        for (let x = x0 + step / 2; x < x1; x += step) {
          const r = rand(Math.round(x) * 7919 + Math.round(z)), q = rand(Math.round(z) * 104729 + Math.round(x));
          if (r > 0.75) continue;
          const px = x + (r - 0.4) * step, pz = z + (q - 0.5) * step;
          let inside = false;
          for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
            if (p[i + 1] > pz !== p[j + 1] > pz && px < ((p[j] - p[i]) * (pz - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
          if (inside) this.file(this.trees, px, pz, px, pz, 8 + q * 8);
        }
    }
  }

  private material() {
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
    m.name = 'far-city';
    const tint = attribute('color', 'vec4'), slot = attribute('slot', 'vec2');
    const gone = texture(this.flagTex, slot.mul(255).add(0.5).div(COLS)).r;
    m.positionNode = select(gone.greaterThan(0.5), vec3(0, -50, 0), positionLocal);
    const win = farWindows(normalWorldGeometry, tint.a).toVar();
    m.colorNode = tint.rgb.mul(win.a);
    m.emissiveNode = win.rgb;
    return m;
  }

  private *make(key: string): Generator<void, THREE.Mesh | null> {
    const [cx, cz] = key.split(',').map(Number), ox = cx * CELL, oz = cz * CELL;
    const list = this.filing.get(key) ?? [], trees = this.trees.get(key) ?? [], g = this.graph, C = g.buildingCoords;
    if (!list.length && !trees.length) return null;
    let nv = (trees.length / 3) * 6, ni = (trees.length / 3) * 24;
    for (const i of list) {
      const k = g.buildingCounts[i];
      nv += k * 5;
      ni += k * 6 + (k - 2) * 3;
    }
    const pos = new Float32Array(nv * 3), nrm = new Int8Array(nv * 4), col = new Uint8Array(nv * 4), slot = new Uint8Array(nv * 4), idx = new Uint32Array(ni);
    let v = 0, k = 0;
    const near = this.tiles.filter((t) => t.max[0] > ox - 60 && t.min[0] < ox + CELL + 60 && t.max[2] > oz - 60 && t.min[2] < oz + CELL + 60);
    /** The tile something stands in: the one whose middle is nearest among those that reach over it. */
    const tileOf = (x: number, z: number) => {
      let best = -1, bd = Infinity;
      for (const t of near) {
        if (x < t.min[0] || x > t.max[0] || z < t.min[2] || z > t.max[2]) continue;
        const d = Math.max(Math.abs(x - (t.min[0] + t.max[0]) / 2) / (t.max[0] - t.min[0]), Math.abs(z - (t.min[2] + t.max[2]) / 2) / (t.max[2] - t.min[2]));
        if (d < bd) {
          bd = d;
          best = this.index.get(t.key)!;
        }
      }
      return best < 0 ? COLS * COLS - 1 : best;
    };
    let ts = 0;
    const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, c: THREE.Color, shade: number, face: number) => {
      pos[v * 3] = x - ox;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = z - oz;
      nrm[v * 4] = nx * 127;
      nrm[v * 4 + 1] = ny * 127;
      nrm[v * 4 + 2] = nz * 127;
      col[v * 4] = Math.min(255, c.r * shade * 255);
      col[v * 4 + 1] = Math.min(255, c.g * shade * 255);
      col[v * 4 + 2] = Math.min(255, c.b * shade * 255);
      col[v * 4 + 3] = face;
      slot[v * 4] = ts % COLS;
      slot[v * 4 + 1] = Math.floor(ts / COLS);
      return v++;
    };
    let done = 0;
    for (const i of list) {
      const n = g.buildingCounts[i], o = this.from[i], H = g.buildingHeights[i];
      let area = 0, mx = 0, mz = 0;
      const ring: THREE.Vector2[] = [];
      for (let a = 0; a < n; a++) {
        const x = C[o + a * 2] / 4, z = C[o + a * 2 + 1] / 4;
        ring.push(new THREE.Vector2(x, z));
        mx += x / n;
        mz += z / n;
      }
      for (let a = 0, b = n - 1; a < n; b = a++) area += ring[b].x * ring[a].y - ring[a].x * ring[b].y;
      ts = tileOf(mx, mz);
      const c = this.walls[Math.floor(rand(i) * this.walls.length)], sh = 0.88 + rand(i + 7) * 0.24;
      // Walls face out whichever way the outline runs.
      const s = area > 0 ? 1 : -1;
      for (let a = 0; a < n; a++) {
        const p = ring[a], q = ring[(a + 1) % n], dx = q.x - p.x, dz = q.y - p.y, l = Math.hypot(dx, dz) || 1;
        const nx = (dz / l) * s, nz = (-dx / l) * s;
        const v0 = put(p.x, 0, p.y, nx, 0, nz, c, sh, 255);
        put(q.x, 0, q.y, nx, 0, nz, c, sh, 255);
        put(q.x, H, q.y, nx, 0, nz, c, sh, 255);
        put(p.x, H, p.y, nx, 0, nz, c, sh, 255);
        const t = s > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
        for (const e of t) idx[k++] = v0 + e;
      }
      const v0 = v;
      for (const p of ring) put(p.x, H, p.y, 0, 1, 0, this.roof, sh, 0);
      const flat = n === 4 ? [[0, 1, 2], [0, 2, 3]] : THREE.ShapeUtils.triangulateShape(ring, []);
      for (const f of flat) {
        // Facing up (x runs west and z north, so the outline's own turn decides).
        idx[k++] = v0 + f[0];
        idx[k++] = v0 + f[s > 0 ? 2 : 1];
        idx[k++] = v0 + f[s > 0 ? 1 : 2];
      }
      if (++done % 60 === 0) yield;
    }
    // A tree: a rough lump of leaves, dark underneath.
    for (let t = 0; t < trees.length; t += 3) {
      const x = trees[t], z = trees[t + 1], h = trees[t + 2], r = h * 0.42, r1 = rand(Math.round(x * 13 + z * 7)), turn = r1 * 6.28;
      ts = tileOf(x, z);
      const c = LEAVES[Math.floor(r1 * LEAVES.length)], sh = 0.8 + r1 * 0.5, mid = h * 0.55;
      const top = put(x, h, z, 0, 1, 0, c, sh * 1.25, 0), low = put(x, h * 0.18, z, 0, -1, 0, c, sh * 0.45, 0), v0 = v;
      for (let a = 0; a < 4; a++) {
        const w = turn + (a * Math.PI) / 2, cs = Math.cos(w), sn = Math.sin(w), rr = r * (0.85 + rand(t * 5 + a) * 0.35);
        put(x + cs * rr, mid + (rand(t * 3 + a) - 0.5) * h * 0.15, z + sn * rr, cs * 0.9, 0.42, sn * 0.9, c, sh, 0);
      }
      for (let a = 0; a < 4; a++) {
        const b = (a + 1) % 4;
        idx.set([top, v0 + b, v0 + a, low, v0 + a, v0 + b], k);
        k += 6;
      }
      if (t % 600 === 0) yield;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 4, true));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
    geo.setAttribute('slot', new THREE.BufferAttribute(slot, 4, true));
    geo.setIndex(new THREE.BufferAttribute(v > 65535 ? idx.subarray(0, k) : new Uint16Array(idx.subarray(0, k)), 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(CELL / 2, 20, CELL / 2), CELL * 0.76);
    const m = new THREE.Mesh(geo, this.mat);
    m.position.set(ox, 0, oz);
    m.updateMatrix();
    m.matrixAutoUpdate = false;
    m.updateMatrixWorld(true);
    // After the streets: whatever they hide is never shaded.
    m.renderOrder = 500;
    return m;
  }

  /** Call once a frame: brings in the pieces round (x, z), a little work at a time. */
  update(x: number, z: number, budgetMs = 1.2) {
    const changed = !!this.world.shownTiles && this.world.shownVersion !== this.version;
    if (changed) {
      this.version = this.world.shownVersion!;
      this.flags.fill(0);
      for (const t of this.world.shownTiles!()) this.flags[this.index.get(t.key)!] = 255;
      this.flagTex.needsUpdate = true;
    }
    const reach = Math.min(REACH, airU.near.value + airU.depth.value * 3);
    const gap = (c: { x: number; z: number }) => Math.hypot(Math.max(c.x - x, 0, x - c.x - CELL), Math.max(c.z - z, 0, z - c.z - CELL));
    for (const [key, c] of this.cells) {
      const d = gap(c);
      if (c.mesh) {
        c.mesh.visible = d < reach;
        // (Prepared afresh when the flags changed: that is when three.js sends them.)
        (c.mesh as THREE.Mesh & { still?: boolean }).still = !changed;
      }
      if (d > REACH + CELL) {
        if (c.mesh) {
          this.root.remove(c.mesh);
          c.mesh.geometry.dispose();
        }
        this.cells.delete(key);
      }
    }
    const t0 = performance.now();
    do {
      if (!this.job) {
        // The nearest piece not made yet.
        const R = Math.ceil(REACH / CELL), cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
        let best = '', bd = REACH;
        for (let i = cx - R; i <= cx + R; i++)
          for (let j = cz - R; j <= cz + R; j++) {
            const key = `${i},${j}`;
            if (this.cells.has(key)) continue;
            const d = gap({ x: i * CELL, z: j * CELL });
            if (d < bd) {
              bd = d;
              best = key;
            }
          }
        if (!best) return;
        this.job = { key: best, run: this.make(best) };
      }
      const s = this.job.run.next();
      if (s.done) {
        const [i, j] = this.job.key.split(',').map(Number);
        this.cells.set(this.job.key, { mesh: s.value, x: i * CELL, z: j * CELL });
        if (s.value) this.root.add(s.value);
        this.job = null;
      }
    } while (performance.now() - t0 < budgetMs);
  }
}
