import { fixed } from '../../render/fixed';
import { mapJson } from '../mapJson';
import { retire } from '../../render/retire';
import * as THREE from 'three/webgpu';
import type { SimBridge, Surface } from '../../sim/SimBridge';
import { createGroundMaterial, createMapMaterials, MAT, type MaterialHooks } from './materials';
import { createPropKit, type PropKit } from './props';
import { Breakables, BREAKABLE_PROPS, type BreakKind } from './Breakables';
import { PART, parseTile, Role, type StreetTile } from './tileFormat';
import { Streets, type PropChunk, type StreetPiece } from './Streets';
import { WORLD } from '../zones';
import { uniform, positionWorld, cameraPosition, float, exp, mix, vec4 } from 'three/tsl';

/**
 * Monument copies on the skyline (see skyline in build-map.ts) get their own, gentler haze than
 * the scene fog: far monuments fade to silhouettes instead of vanishing like the streets.
 */
const haze = { color: uniform(new THREE.Color(0xc9c2b4)), near: uniform(120), scale: uniform(800) };

class SkylineMaterial extends THREE.MeshStandardNodeMaterial {
  constructor(src: THREE.MeshStandardMaterial) {
    super();
    this.vertexColors = true;
    this.flatShading = src.flatShading;
    this.map = src.map;
    this.color.copy(src.color);
    this.roughness = src.roughness;
    this.metalness = src.metalness;
    this.side = src.side;
    // Monuments are floodlit at night (monumentTextures.ts), so their skyline copies are too.
    this.emissiveNode = (src as THREE.MeshStandardMaterial & { emissiveNode?: THREE.Node | null }).emissiveNode ?? null;
    this.fog = false;
    // Wins over the tile's coplanar flat stand-in when both draw.
    this.polygonOffset = true;
    this.polygonOffsetFactor = -2;
    this.polygonOffsetUnits = -4;
  }

  setupOutput(builder: Parameters<THREE.NodeMaterial['setupOutput']>[0], out: Parameters<THREE.NodeMaterial['setupOutput']>[1]) {
    const d = positionWorld.distance(cameraPosition).sub(haze.near).max(0);
    const f = float(0.72).mul(float(1).sub(exp(d.negate().div(haze.scale))));
    const o = out as unknown as ReturnType<typeof vec4>;
    return super.setupOutput(builder, vec4(mix(o.rgb, haze.color, f), o.a));
  }
}

/** Flat-coloured stand-ins for shadows and reflections (see proxyRoot), shared by every map. */
// (Flat-shaded: most tile meshes carry no normals, and a blank normal renders black.)
const proxyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });

interface TileInfo {
  /** Path under /maps/, and the shift that takes the tile's own coordinates to the city's. */
  file: string;
  at: [number, number];
  min: [number, number, number];
  max: [number, number, number];
}

export interface Spawn {
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** The part of the city it is in (src/world/zones.ts AREAS). */
  area: string;
  toll?: { x: number; z: number };
}

/** Materials and prop meshes every map shares (made once: new materials mean shader compiles). */
export interface MapAssets {
  mats: THREE.Material[];
  kit: PropKit;
  skyMats: Map<number, THREE.Material>;
  renderer: THREE.WebGPURenderer;
}

interface Manifest {
  version: number;
  zone: string;
  name: string;
  tileSize: number;
  bounds: [number, number, number, number];
  /** The parts' own bounds: the city's outline. */
  rects: [number, number, number, number][];
  groundSurface: number;
  attribution: string;
  spawns: Spawn[];
  tiles: TileInfo[];
  /** Monuments alone, always loaded (older maps have none). */
  skyline?: { file: string; tile: string; at: [number, number] }[];
  /** Neighbourhood centres, for the area name on entering one. */
  areas?: { name: string; x: number; z: number; big: boolean }[];
  /** Green direction boards before the main junctions (older maps have none). */
  signs?: SignBoard[];
}

/** A direction board: its face (painted here) goes on the posts the map build put up. */
interface SignBoard {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** The tile its posts are in. */
  tile: string;
  /** Overhead gantries: the board's foot above y (else 2.6 m) and its size against 3 x 1.5 m. */
  up?: number;
  size?: number;
  /** [arrow, road name]: arrow 'U' ahead, 'L' left, 'R' right. */
  lines: [string, string][];
}

type State = 'idle' | 'fetching' | 'building' | 'loaded';

interface Tile {
  info: TileInfo;
  key: string;
  state: State;
  data?: StreetTile;
  /** Its place in the shared street buffers. */
  piece?: StreetPiece;
  /** What is drawn by itself (direction boards). */
  boards?: THREE.Mesh;
  colliders: number[];
  /** Build steps left: mesh first, then one step per collider. */
  pending: (() => void)[];
  /** Shop awnings, 8 numbers each: x, y, z, yaw, width, height, depth, colour. */
  awnings?: Float32Array;
  dist: number;
}

/** Load tiles whose footprint comes within this distance of the car; unload past UNLOAD. */
const LOAD = 460;
/** Which street materials cast a shadow and which are in the far stand-in, by id: the rest (roads, lawns) do the second only. */
const ROLES = Object.values(MAT).map((m) =>
  m === MAT.grime ? Role.None : m === MAT.cable ? Role.Shadow
  : m === MAT.asphalt || m === MAT.paint || m === MAT.grass || m === MAT.water || m === MAT.sandstonePave || m === MAT.dirt ? Role.Stand : Role.Both);
/** Prop id of shop awnings (scripts/map/mesh.ts PROP). */
const AWNING = 5;
/** And of what people gather at (city/social.ts). */
const GATHER: Record<number, 'booth' | 'stall'> = { 11: 'booth', 12: 'stall' };
const UNLOAD = 620;
/** The list of tiles near the car is made again after this many metres. */
const SCAN = 40;
/** Monuments show on the skyline from this far (m). */
const SKYLINE = 3200;
const MAX_FETCHES = 4;

export interface StreamStats {
  loaded: number;
  pending: number;
  fetching: number;
  colliders: number;
  /** Worst single build step this frame (ms). */
  worstStepMs: number;
}

/** Marks something that never moves, so its shader inputs aren't worked out again for every draw (see createRenderer.ts). */
const still = (o: THREE.Object3D) => {
  (o as THREE.Object3D & { still?: boolean }).still = true;
};

/**
 * Streams the Delhi map around the car. Tiles are fetched and parsed in a
 * worker; meshes and colliders are created on the main thread a few steps
 * per frame within a time budget, nearest tiles first.
 */
export class DelhiWorld {
  readonly root = new THREE.Group();
  /** The streamed tiles' streets and props, drawn from shared buffers. */
  readonly streets: Streets;
  /** The streets and props as one sees them (hidden from the car's reflection probe). */
  readonly tilesRoot = new THREE.Group();
  /**
   * What only the sun's shadow camera and the reflection probe see: the same buffers, with one flat-coloured
   * material standing in for a tile's dozen.
   */
  readonly proxyRoot = new THREE.Group();
  readonly spawns: Spawn[];
  readonly areas: { name: string; x: number; z: number; big: boolean }[];
  readonly name: string;
  readonly zone: string;
  readonly bounds: [number, number, number, number];
  readonly rects: [number, number, number, number][];
  readonly groundSurface: number;
  readonly attribution: string;
  /** Poles, street lights and young trees the car can knock down. */
  readonly breakables: Breakables;
  readonly stats: StreamStats = { loaded: 0, pending: 0, fetching: 0, colliders: 0, worstStepMs: 0 };
  /** Goes up whenever a tile starts or stops being drawn (see shownTiles). */
  shownVersion = 0;
  private tiles: Tile[];
  private byKey: Map<string, Tile>;
  /** The tiles near enough to matter, picked again each time the car has gone SCAN metres. */
  private around: Tile[] = [];
  private scanAt: { x: number; z: number } | null = null;
  private worker: Worker;
  private mats: THREE.Material[];
  private kit: PropKit;
  private fetching = 0;
  private renderer: THREE.WebGPURenderer;
  private night = 0;
  /** (Shared: every map draws with the same materials, and reading a big texture back takes a while.) */
  private static matTint = new Map<number, THREE.Color>();
  /** Preloads in progress: each resolves once its own spot is ready. */
  private waiters: { x: number; z: number; done: () => void }[] = [];
  /**
   * While a preload runs, and until the car gets there, streaming centres on its spot whoever
   * calls update (the game loop passes the car's old position until the car is moved there).
   */
  private focus: { x: number; z: number } | null = null;
  /** Skyline monuments per tile, shown while that tile's own meshes are not. */
  private skyline: { tile: Tile; group: THREE.Group; dist: number }[] = [];
  private skyMats: Map<number, THREE.Material>;
  readonly skylineRoot = new THREE.Group();
  private disposed = false;
  /** Direction boards per tile file, and the board atlas (made on first use). */
  private signsByTile = new Map<string, { s: SignBoard; slot: number }[]>();
  private signMat: THREE.MeshStandardMaterial | null = null;
  private signList: SignBoard[] = [];
  /**
   * Street clutter draw distance scale (bollards, stalls, shrubs, signals...): 1 on High, less on
   * lower graphics settings. Set from the game's settings.
   */
  static detail = 1;
  /** Scales how far blocks and props draw in full, on a machine that can't keep up. */
  static reach = 1;

  /** The materials and prop meshes for every map (call once). */
  static assets(renderer: THREE.WebGPURenderer, hooks?: MaterialHooks): MapAssets {
    const mats = createMapMaterials(renderer, hooks);
    const kit = createPropKit(mats);
    for (const l of kit.lamps) hooks?.night(l, 6);
    return { mats, kit, skyMats: new Map(), renderer };
  }

  /** The ground under the streets: one plane that goes along with the car (see Game.render). */
  static ground(renderer: THREE.WebGPURenderer) {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), createGroundMaterial(renderer));
    ground.rotation.x = -Math.PI / 2;
    ground.updateMatrix();
    ground.matrixAutoUpdate = false;
    ground.receiveShadow = true;
    return ground;
  }

  private constructor(private sim: SimBridge, m: Manifest, assets: MapAssets) {
    this.spawns = m.spawns;
    this.areas = m.areas ?? [];
    this.name = m.name;
    this.zone = m.zone;
    this.bounds = m.bounds;
    this.rects = m.rects;
    this.groundSurface = m.groundSurface;
    this.attribution = m.attribution;
    this.tiles = m.tiles.map((info) => ({ info, key: info.file, state: 'idle' as State, colliders: [], pending: [], dist: Infinity }));
    this.byKey = new Map(this.tiles.map((t) => [t.key, t]));
    // Boards are drawn with the tile their posts are in.
    this.signList = (m.signs ?? []).slice(0, SIGN_SLOTS);
    this.signList.forEach((sg, slot) => {
      if (!this.byKey.has(sg.tile)) return;
      if (!this.signsByTile.has(sg.tile)) this.signsByTile.set(sg.tile, []);
      this.signsByTile.get(sg.tile)!.push({ s: sg, slot });
    });
    this.mats = assets.mats;
    this.kit = assets.kit;
    this.skyMats = assets.skyMats;
    this.renderer = assets.renderer;
    this.streets = new Streets(this.renderer, this.mats, this.kit, proxyMat);
    this.root.name = `delhi-${m.zone}`;
    this.breakables = new Breakables(sim);
    // From just under `below`, so roofs and awnings don't count as the ground. (Asked of the physics:
    // going through the tiles' triangles took a tenth of a second for each post knocked down.)
    this.breakables.ground = (x, z, below) => {
      const d = sim.raycast(x, below, z, 0, -1, 0, 30);
      return d >= 0 ? below - d : NaN;
    };
    this.root.add(this.breakables.root);
    this.root.matrixAutoUpdate = false;
    this.tilesRoot.matrixAutoUpdate = false;
    this.proxyRoot.matrixAutoUpdate = false;
    this.root.add(this.tilesRoot, this.proxyRoot, this.skylineRoot);
    this.skylineRoot.matrixAutoUpdate = false;
    this.tilesRoot.add(this.streets.main);
    this.proxyRoot.add(this.streets.shadow, this.streets.reflect);
    // Thousands of parts that never move: walked only when something was added or the whole map moved.
    for (const g of [this.tilesRoot, this.proxyRoot, this.skylineRoot]) fixed(g);

    this.worker = new Worker(new URL('./tile.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<{ ok: true; data: StreetTile } | { ok: false; key: string; error: string }>) => {
      this.fetching--;
      if (this.disposed) return;
      const msg = e.data;
      const tile = this.byKey.get(msg.ok ? msg.data.key : msg.key)!;
      if (!msg.ok) {
        console.warn(`tile ${msg.key}: ${msg.error}`);
        tile.state = 'idle';
        return;
      }
      if (tile.state !== 'fetching') return; // unloaded while in flight
      tile.data = msg.data;
      tile.state = 'building';
      this.queueBuild(tile);
    };
  }

  static async load(sim: SimBridge, assets: MapAssets) {
    const m = await mapJson<Manifest>(`/maps/${WORLD.id}/manifest.json`);
    const w = new DelhiWorld(sim, m, assets);
    w.skyList = (m.skyline ?? []).flatMap((e) => (w.byKey.has(e.tile) ? [{ ...e, on: w.byKey.get(e.tile)! }] : []));
    return w;
  }

  /** Is there a shop awning over this spot (a little margin included)? */
  awningOver(x: number, z: number) {
    for (const t of this.around) {
      if (!t.awnings || t.dist > 12) continue;
      const a = t.awnings;
      for (let o = 0; o < a.length; o += 8) {
        const dx = x - a[o], dz = z - a[o + 2];
        if (dx * dx + dz * dz > 100) continue;
        const s = Math.sin(a[o + 3]), c = Math.cos(a[o + 3]);
        const across = dx * c - dz * s, out = dx * s + dz * c;
        if (Math.abs(across) < a[o + 4] / 2 + 0.4 && out > -0.3 && out < a[o + 6] + 0.7) return true;
      }
    }
    return false;
  }

  /** Makes this map's base ground the sim's (the surface off the roads). */
  applyGround() {
    this.sim.setGroundSurface(this.groundSurface as Surface);
  }

  /** Drops every tile, the skyline and the loader (the map is no longer needed). */
  dispose() {
    this.disposed = true;
    for (const t of this.tiles) if (t.state !== 'idle') this.unload(t);
    for (const sk of this.skyline) {
      this.skylineRoot.remove(sk.group);
      retire(sk.group);
    }
    this.skyline = [];
    this.waiters = [];
    this.streets.dispose();
    this.worker.terminate();
    if (this.signMat) {
      this.signMat.map?.dispose();
      this.signMat.dispose();
    }
    this.root.removeFromParent();
  }

  /** Monuments not on the skyline yet, and how near one has to be to go on it (far enough to be only haze). */
  private skyList: { file: string; at: [number, number]; on: Tile }[] = [];
  private loadSkyline(x: number, z: number) {
    if (!this.skyList.length) return;
    const near = this.skyList.filter((e) => this.distTo(e.on, x, z) < SKYLINE);
    this.skyList = this.skyList.filter((e) => !near.includes(e));
    for (const e of near) void this.addSkyline(e).catch((err) => console.warn(`skyline ${e.file}: ${err}`));
  }

  private async addSkyline(e: { file: string; at: [number, number]; on: Tile }) {
    {
      const res = await fetch(`/maps/${e.file}`);
      if (!res.ok) return console.warn(`skyline ${e.file}: ${res.status}`);
      if (this.disposed) return;
      const { header, buffer, base } = parseTile(e.file, await res.arrayBuffer(), e.at);
      if (this.disposed) return;
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      for (const mh of header.meshes) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buffer, base + mh.pos, mh.verts * 3), 3));
        if (mh.nrm >= 0) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(buffer, base + mh.nrm, mh.verts * 3), 3));
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buffer, base + mh.uv, mh.verts * 2), 2));
        g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(buffer, base + mh.col, mh.verts * 4), 4, true));
        g.setIndex(new THREE.BufferAttribute(mh.idx16 ? new Uint16Array(buffer, base + mh.idx, mh.tris * 3) : new Uint32Array(buffer, base + mh.idx, mh.tris * 3), 1));
        g.computeBoundingSphere();
        let mat = this.skyMats.get(mh.mat);
        if (!mat) this.skyMats.set(mh.mat, (mat = new SkylineMaterial(this.mats[mh.mat] as THREE.MeshStandardMaterial)));
        const mesh = new THREE.Mesh(g, mat);
        mesh.matrixAutoUpdate = false;
        still(mesh);
        group.add(mesh);
      }
      this.skylineRoot.add(group);
      this.skyline.push({ tile: e.on, group, dist: 0 });
    }
  }

  /** Keeps the skyline haze in step with the weather's fog. */
  setHaze(fog: THREE.Fog) {
    haze.color.value.copy(fog.color);
    haze.near.value = fog.near;
    // Clear days: ~25% haze at 600 m, ~50% at 1.5 km. Winter fog: a faint outline.
    haze.scale.value = fog.far * 1.6 + 300;
  }

  /** Night factor 0..1: light pools under street lights. */
  setNight(n: number) {
    this.night = n;
    this.kit.pools.opacity = n * 0.55;
    this.kit.pools.visible = n > 0.02;
  }

  /** Distance on the ground plane from (x, z) to the tile's footprint. */
  private distTo(t: Tile, x: number, z: number) {
    const { min, max } = t.info;
    const dx = Math.max(min[0] - x, 0, x - max[0]);
    const dz = Math.max(min[2] - z, 0, z - max[2]);
    return Math.hypot(dx, dz);
  }

  /**
   * Call once per frame with the car position. Starts fetches, unloads far
   * tiles and runs build steps for up to `budgetMs`.
   */
  update(x: number, z: number, budgetMs = 3) {
    if (this.focus) {
      // The car has reached the preloaded spot: stream around it as usual from now on.
      if (!this.waiters.length && Math.hypot(x - this.focus.x, z - this.focus.z) < 60) this.focus = null;
      else ({ x, z } = this.focus);
    }
    if (!this.scanAt || Math.hypot(x - this.scanAt.x, z - this.scanAt.z) > SCAN) {
      this.scanAt = { x, z };
      this.around = this.tiles.filter((t) => t.state !== 'idle' || this.distTo(t, x, z) < UNLOAD + SCAN);
      this.loadSkyline(x, z);
      for (const sk of this.skyline) sk.dist = this.distTo(sk.tile, x, z);
    }
    const tiles = this.around;
    for (const t of tiles) t.dist = this.distTo(t, x, z);
    // Unload.
    for (const t of tiles) if (t.state !== 'idle' && t.dist > UNLOAD) this.unload(t);
    // Fetch, nearest first.
    if (this.fetching < MAX_FETCHES) {
      const want = tiles.filter((t) => t.state === 'idle' && t.dist < LOAD).sort((a, b) => a.dist - b.dist);
      for (const t of want) {
        if (this.fetching >= MAX_FETCHES) break;
        t.state = 'fetching';
        this.fetching++;
        this.worker.postMessage({ key: t.key, url: `/maps/${t.info.file}`, at: t.info.at, roles: ROLES });
      }
    }
    this.build(budgetMs);
    // Far blocks (in the haze) draw as their flat stand-in instead of a mesh per material;
    // at night they keep their detail further out, for the lit windows on the skyline.
    this.streets.detail = DelhiWorld.detail;
    this.streets.reach = DelhiWorld.reach;
    const lod = (this.night > 0.3 ? 340 : 230) * DelhiWorld.reach;
    for (const t of tiles) {
      if (!t.piece) continue;
      t.piece.dist = t.dist;
      t.piece.far = t.dist > lod;
      if (t.boards) t.boards.visible = !t.piece.far;
    }
    this.streets.sort();
    for (const sk of this.skyline) sk.group.visible = sk.dist < SKYLINE + 400 && !(sk.tile.piece?.on && !sk.tile.piece.far && sk.tile.state === 'loaded');
    let loaded = 0, pending = 0;
    for (const t of tiles) {
      if (t.state === 'loaded') loaded++;
      pending += t.pending.length;
    }
    this.stats.loaded = loaded;
    this.stats.pending = pending;
    this.stats.fetching = this.fetching;
    if (this.waiters.length) {
      for (const w of [...this.waiters]) {
        if (!this.ready(w.x, w.z)) continue;
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.done();
      }
    }
  }

  private build(budgetMs: number) {
    const t0 = performance.now();
    this.stats.worstStepMs = 0;
    for (;;) {
      let best: Tile | null = null;
      for (const t of this.around) if (t.pending.length && (!best || t.dist < best.dist)) best = t;
      if (!best) break;
      const s0 = performance.now();
      best.pending.shift()!();
      const s1 = performance.now();
      this.stats.worstStepMs = Math.max(this.stats.worstStepMs, s1 - s0);
      if (!best.pending.length) best.state = 'loaded';
      if (s1 - t0 > budgetMs) break;
    }
  }

  /**
   * One invisible speck for each street material (it also keeps the shader alive when the last tile using it goes). Compiled with the rest under
   * the splash, a new kind of block further down the road doesn't freeze the picture while its shader
   * is built. Take the group out of the scene afterwards.
   */
  swatches() {
    const group = DelhiWorld.swatches({ mats: this.mats, kit: this.kit }), geo = Streets.speck();
    const add = (m: THREE.Mesh) => group.add(DelhiWorld.swatch(m));
    // What a post leaves when it is knocked down.
    for (const m of this.breakables.swatches(geo, Object.keys(BREAKABLE_PROPS).map((k) => this.kit.kinds[+k]))) add(m);
    if (this.signsByTile.size) {
      const boards = this.boardMesh([...this.signsByTile.values()][0].slice(0, 1));
      boards.matrixAutoUpdate = true;
      add(boards);
    }
    return group;
  }

  private static swatch(m: THREE.Mesh) {
    m.scale.setScalar(0);
    m.receiveShadow = true;
    m.frustumCulled = false;
    return m;
  }

  /** The street materials and furniture alone: their shaders can be made before the map is there. */
  static swatches({ mats, kit }: Pick<MapAssets, 'mats' | 'kit'>) {
    const seen = new Set<string>(), group = new THREE.Group();
    const key = (o: THREE.Mesh) => `${(o.material as THREE.Material).uuid} ${(o as THREE.InstancedMesh).isInstancedMesh ? 1 : 0} ${o.castShadow ? 1 : 0}`;
    const add = (m: THREE.Mesh) => {
      const k = key(m);
      if (seen.has(k)) return;
      seen.add(k);
      group.add(DelhiWorld.swatch(m));
    };
    const geo = Streets.speck();
    for (const mat of Object.values(mats)) if (mat) add(new THREE.Mesh(geo, mat));
    add(new THREE.Mesh(Streets.speck(true), proxyMat));
    for (const parts of kit.kinds) {
      for (const part of parts ?? []) {
        const im = new THREE.InstancedMesh(part.geo, part.mat, 1);
        if (part.tinted) im.setColorAt(0, new THREE.Color(1, 1, 1));
        im.castShadow = part.shadow;
        add(im);
      }
    }
    return group;
  }

  /** True when every tile within `r` of (x, z) is fully built. */
  ready(x: number, z: number, r = 120) {
    return (this.scanAt && Math.hypot(x - this.scanAt.x, z - this.scanAt.z) < UNLOAD - r ? this.around : this.tiles).every((t) => this.distTo(t, x, z) > r || t.state === 'loaded');
  }

  /** Loads everything near (x, z) as fast as possible (blocking-ish, for spawns). */
  async preload(x: number, z: number) {
    // One trip at a time: an older one is let go (its caller sees a later trip took over).
    for (const w of this.waiters.splice(0)) w.done();
    this.focus = null;
    if (this.ready(x, z)) return;
    this.focus = { x, z };
    await new Promise<void>((resolve) => {
      let finished = false;
      this.waiters.push({ x, z, done: () => { finished = true; resolve(); } });
      const pump = () => {
        if (finished) return;
        this.update(x, z, 50);
        if (!finished) setTimeout(pump, 0);
      };
      pump();
    });
  }

  /** Chai stalls and police booths in the tiles that are up. */
  gather: { kind: 'booth' | 'stall'; x: number; y: number; z: number; yaw: number; tile: string }[] = [];

  private queueBuild(t: Tile) {
    const d = t.data!;
    t.pending.push(() => {
      const piece = this.streets.add(d);
      t.piece = piece;
      // Straight after this one, before the colliders.
      t.pending.unshift(...this.streets.fill(piece, (s) => this.flatten(s)), ...d.props.map((g) => () => {
        const c = this.streets.addProps(piece, g);
        if (g.kind === AWNING) t.awnings = g.data.slice();
        const kind = GATHER[g.kind];
        if (kind) for (let i = 0; i + 7 < g.data.length; i += 8) this.gather.push({ kind, x: g.data[i], y: g.data[i + 1], z: g.data[i + 2], yaw: g.data[i + 3], tile: t.key });
        const brk = BREAKABLE_PROPS[g.kind];
        if (c && brk) this.addPosts(brk, t.key, c);
      }), () => {
        const boards = this.signsByTile.get(t.key);
        if (boards) {
          t.boards = this.boardMesh(boards);
          still(t.boards);
          this.tilesRoot.add(t.boards);
        }
        piece.on = true;
        this.shownVersion++;
      });
    });
    for (const c of d.colliders) {
      t.pending.push(() => {
        const id = this.sim.addTrimesh(c.pos, c.idx, c.surface as Surface);
        if (id) {
          t.colliders.push(id);
          this.stats.colliders++;
        }
      });
    }
    t.pending.push(() => (d.colliders = []));
  }

  private addPosts(kind: BreakKind, key: string, c: PropChunk) {
    for (let i = 0; i < c.group.count; i++) this.breakables.add(kind, key, c.group.data, i * 8, c, i);
  }

  /** One mesh of board faces for a tile, on the shared board atlas. */
  private boardMesh(boards: { s: SignBoard; slot: number }[]) {
    this.signMat ??= signMaterial(this.signList);
    const pos: number[] = [], uv: number[] = [], nrm: number[] = [];
    for (const { s, slot } of boards) {
      const f = [Math.sin(s.yaw), Math.cos(s.yaw)], a = [Math.cos(s.yaw), -Math.sin(s.yaw)];
      // Front of the 3 x 1.5 m board, 2.6-4.1 m up, just in front of the posts' line.
      const cx = s.x + f[0] * 0.061, cz = s.z + f[1] * 0.061;
      const u0 = (slot % SIGN_COLS) / SIGN_COLS, v1 = 1 - Math.floor(slot / SIGN_COLS) / SIGN_ROWS;
      const u1 = u0 + 1 / SIGN_COLS, v0 = v1 - 1 / SIGN_ROWS;
      const hw = 1.5 * (s.size ?? 1), up = s.up ?? 2.6;
      // Seen from the front, -a is to the viewer's left (+X is west).
      const corner = (k: number, y: number): [number, number, number] => [cx + a[0] * hw * k, s.y + y, cz + a[1] * hw * k];
      const q = [corner(-1, up), corner(1, up), corner(1, up + hw), corner(-1, up + hw)];
      const quv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(...q[k]);
        uv.push(...quv[k]);
        nrm.push(f[0], 0, f[1]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.signMat);
    m.userData.board = true;
    m.matrixAutoUpdate = false;
    m.receiveShadow = true;
    return m;
  }

  /** Every tile of the map with its bounds. */
  get tileBoxes() {
    return this.tiles.map((t) => ({ key: t.key, min: t.info.min, max: t.info.max }));
  }

  /** The tiles drawn now, in full or as their flat stand-in, with their bounds. */
  *shownTiles(): Iterable<{ key: string; min: [number, number, number]; max: [number, number, number] }> {
    for (const t of this.around) if (t.piece?.on) yield { key: t.key, min: t.info.min, max: t.info.max };
  }

  /** A material's average colour (its colour × its texture's mean), linear. */
  tint(id: number) {
    let c = DelhiWorld.matTint.get(id);
    if (c) return c;
    const m = this.mats[id] as THREE.MeshStandardMaterial;
    c = (m.color ?? new THREE.Color(1, 1, 1)).clone();
    const img = m.map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
    if (img?.width) {
      // A true mean over the texture (every 4th texel, averaged in linear light): scaling a 2048 px
      // canvas straight down to a few pixels only samples a handful of texels, often the windows.
      const w = img.width, h = img.height;
      let data: Uint8ClampedArray;
      const own = (img as HTMLCanvasElement).getContext?.('2d', { willReadFrequently: true });
      const raw = (img as unknown as { data?: Uint8Array }).data;
      if (raw) data = raw as unknown as Uint8ClampedArray;
      else if (own) data = own.getImageData(0, 0, w, h).data;
      else {
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const g = cv.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(img, 0, 0);
        data = g.getImageData(0, 0, w, h).data;
      }
      const lin = (v: number) => {
        const x = v / 255;
        return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      };
      let r = 0, gg = 0, b = 0, n = 0;
      for (let y = 0; y < h; y += 4)
        for (let x = 0; x < w; x += 4) {
          const i = (y * w + x) * 4;
          r += lin(data[i]);
          gg += lin(data[i + 1]);
          b += lin(data[i + 2]);
          n++;
        }
      if (n) c.multiply(new THREE.Color(r / n, gg / n, b / n));
    }
    DelhiWorld.matTint.set(id, c);
    return c;
  }

  /**
   * A tile's colours for its flat stand-in: each vertex's own times its material's average. The fourth number
   * marks walls with windows.
   */
  private flatten(t: StreetTile) {
    const out = new Uint8Array(t.verts * 4), { col, parts } = t;
    // (A material's vertices lie together, in the order of `parts`.)
    let v = 0;
    for (let o = 0, k = 0; o < parts.length; o += PART, k++) {
      const mat = parts[o], c = this.tint(mat), end = v + t.counts[k];
      const walls = mat === MAT.facadeA || mat === MAT.facadeB || mat === MAT.shutters ? 255 : 0;
      for (; v < end; v++) {
        const i = v * 4;
        // (Roads and tarmac carry codes in their colour: see groundNodes.ts.)
        const code = col[i + 1] - col[i + 2];
        if ((mat === MAT.asphalt && code > 0) || (mat === MAT.paint && col[i] < 90)) {
          const k = mat === MAT.asphalt ? 1.33 : 1;
          out[i] = col[i + 1] * c.r * k * 1.05;
          out[i + 1] = col[i + 1] * c.g * k;
          out[i + 2] = col[i + 1] * c.b * k * 0.92;
          continue;
        }
        out[i] = col[i] * c.r;
        out[i + 1] = col[i + 1] * c.g;
        out[i + 2] = col[i + 2] * c.b;
        out[i + 3] = walls;
      }
    }
    return out;
  }

  private unload(t: Tile) {
    this.breakables.dropTile(t.key);
    if (t.piece) {
      if (t.piece.on) this.shownVersion++;
      this.streets.remove(t.piece);
      t.piece = undefined;
    }
    if (t.boards) {
      this.tilesRoot.remove(t.boards);
      retire(t.boards);
      t.boards = undefined;
    }
    for (const id of t.colliders) this.sim.removeStatic(id);
    this.stats.colliders -= t.colliders.length;
    t.colliders = [];
    t.pending = [];
    t.data = undefined;
    t.awnings = undefined;
    this.gather = this.gather.filter((f) => f.tile !== t.key);
    t.state = 'idle';
  }
}

/** Direction board atlas: 8 x 16 slots of 256 x 128 px (one board each). */
const SIGN_COLS = 8, SIGN_ROWS = 16, SIGN_SLOTS = SIGN_COLS * SIGN_ROWS;

/**
 * Green direction boards in the Delhi style: white border, an arrow and the road's name on each
 * line (ahead first). Retro-reflective, so a little emissive.
 */
function signMaterial(list: SignBoard[]) {
  const W = 256, H = 128;
  const c = document.createElement('canvas');
  c.width = W * SIGN_COLS;
  c.height = H * SIGN_ROWS;
  const g = c.getContext('2d')!;
  const arrow = (x: number, y: number, s: number, dir: string) => {
    g.save();
    g.translate(x, y);
    g.rotate(dir === 'L' ? -Math.PI / 2 : dir === 'R' ? Math.PI / 2 : 0);
    g.beginPath();
    g.moveTo(0, -s);
    g.lineTo(s * 0.75, -s * 0.15);
    g.lineTo(s * 0.25, -s * 0.15);
    g.lineTo(s * 0.25, s);
    g.lineTo(-s * 0.25, s);
    g.lineTo(-s * 0.25, -s * 0.15);
    g.lineTo(-s * 0.75, -s * 0.15);
    g.closePath();
    g.fill();
    g.restore();
  };
  list.forEach((sg, i) => {
    const x0 = (i % SIGN_COLS) * W, y0 = Math.floor(i / SIGN_COLS) * H;
    g.fillStyle = '#0d6b3c';
    g.fillRect(x0, y0, W, H);
    g.strokeStyle = '#f4f4ee';
    g.lineWidth = 4;
    g.strokeRect(x0 + 6, y0 + 6, W - 12, H - 12);
    g.fillStyle = '#f4f4ee';
    const n = sg.lines.length;
    const lh = (H - 24) / Math.max(n, 2);
    sg.lines.forEach(([dir, name], k) => {
      const cy = y0 + 12 + lh * (k + 0.5) + (n === 1 ? lh / 2 : 0);
      arrow(x0 + 30, cy, Math.min(15, lh * 0.36), dir);
      // Drop "Road"/"Marg" tails when a name won't fit.
      let label = name;
      let size = Math.min(30, lh * 0.62);
      g.font = `700 ${size}px "Arial Narrow", Arial, sans-serif`;
      while (g.measureText(label).width > W - 70 && size > 13) g.font = `700 ${--size}px "Arial Narrow", Arial, sans-serif`;
      if (g.measureText(label).width > W - 70) label = label.replace(/\s+(Road|Marg|Path|Lane)$/i, '');
      g.textBaseline = 'middle';
      g.fillText(label, x0 + 54, cy + 1, W - 66);
    });
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 });
}
