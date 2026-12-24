import type { RoadGraph, Edge, WorldJson } from '../world/delhi/RoadGraph';
import { lineColour } from '../world/delhi/Rail';
import { ZONES } from '../world/zones';
import { PINCODES, normalPin, findPin, pinSuggestions, pinProblem, type PinCode } from '../world/pincodes';
import {
  type Affine, type ZoneGeo, type View, type SeamLine, type Crossing, IDENTITY, apply, boundsIn, fit, gaps, geoOf, pickHit, screenToWorld,
  unionBounds, worldToScreen, zoneAt, zoneToZone, zoomAbout, fmtDist, crossingsOf, nearestEdge, zonePath, viaCrossing, routeLeft, arrowOf,
  fromLatLon,
} from './delhiMap';
import './bigmap.css';
import { arrowNav, padNav } from './dom';
import { readPad } from '../input/Input';

export interface TrainDot {
  x: number;
  z: number;
  dx: number;
  dz: number;
  colour: string;
  metro: boolean;
  underground: boolean;
}

export interface Blip {
  x: number;
  z: number;
  color: string;
  /** Single glyph drawn inside the blip. */
  glyph?: string;
  label?: string;
  /** Stay on the radar edge when out of range (events, waypoint). */
  pinned?: boolean;
  size?: number;
  /** Big-map layer and legend entry (default: shown with events). */
  kind?: 'event' | 'checkpoint';
  /** Event kind, for its map icon. */
  event?: string;
}

/** Big-map layers, in legend order: key, label, colour, glyph. */
const LAYERS = [
  { key: 'you', label: 'You', color: '#ffffff', glyph: '▲' },
  { key: 'waypoint', label: 'Waypoint', color: '#b25cff', glyph: '★' },
  { key: 'event', label: 'Events', color: '#ff8a1f', glyph: '⚑' },
  { key: 'checkpoint', label: 'Checkpoints', color: '#ffb020', glyph: '◉' },
  { key: 'travel', label: 'Fast travel', color: '#3fd0c9', glyph: '»' },
  { key: 'pin', label: 'PIN codes', color: '#e8453c', glyph: '⌖' },
  { key: 'metro', label: 'Metro stations', color: '#c8102e', glyph: 'M' },
  { key: 'trains', label: 'Trains', color: '#c23a2e', glyph: '▬' },
  { key: 'ramps', label: 'Stunt ramps', color: '#f2c200', glyph: '◭' },
  { key: 'landmark', label: 'Monuments', color: '#e8b64c', glyph: '♜' },
  { key: 'places', label: 'Place names', color: '#e8e8e8', glyph: 'Aa' },
  { key: 'players', label: 'Other players', color: '#5cc8ff', glyph: '●' },
] as const;
type LayerKey = (typeof LAYERS)[number]['key'];

/** Event icons by kind: colour and glyph. */
const EVENT_ICON: Record<string, { color: string; glyph: string; name: string }> = {
  sprint: { color: '#ff8a1f', glyph: '⚑', name: 'Sprint' },
  circuit: { color: '#ff5470', glyph: '↻', name: 'Circuit race' },
  timetrial: { color: '#4fd1ff', glyph: '⏱', name: 'Time trial' },
  rush: { color: '#ffd21f', glyph: '✦', name: 'Checkpoint rush' },
  delivery: { color: '#7ddc6a', glyph: '▣', name: 'Delivery' },
};

export interface RemoteDot {
  /** Connection id in the room (for travelling to them). */
  id: number;
  x: number;
  z: number;
  yaw: number;
  color: string;
  name: string;
  host?: boolean;
}


interface Monument {
  name: string;
  x: number;
  z: number;
}

/** Map places that are monuments: tagged landmarks, plus forts, gates, mosques, temples and the like. */
const MONUMENT = /\b(fort|gate|masjid|mantar|mandir|temple|gurudwara|church|tomb|minar|qila|darwaza|maqbara)\b/i;

function monumentsOf(places: { name: string; x: number; z: number; kind: string }[]): Monument[] {
  const out: Monument[] = [];
  // Landmarks first so they win over a duplicate plain place of the same name.
  for (const p of [...places].sort((a, b) => Number(b.kind === 'landmark') - Number(a.kind === 'landmark'))) {
    if (p.kind !== 'landmark' && !MONUMENT.test(p.name)) continue;
    const name = p.name.replace(/ Astronomical Observatory/i, '').replace(/,\s*(New )?Delhi$/i, '').trim();
    if (out.some((m) => m.name === name || Math.hypot(m.x - p.x, m.z - p.z) < 60)) continue;
    out.push({ name, x: p.x, z: p.z });
  }
  return out;
}

type Place = RoadGraph['places'][number];
type Station = { name: string; x: number; z: number; colour: string };

/** What a map picture is drawn from: the driven map's road graph, or another map's world.json. */
type MapPic = Pick<RoadGraph, 'bounds' | 'areas' | 'rails' | 'stations' | 'buildingCounts' | 'buildingCoords' | 'buildingHeights'> & {
  edges: readonly Pick<Edge, 'xs' | 'zs' | 'halfW' | 'rank' | 'pedestrian'>[];
};

/** Another map on the stitched big map: where it is, its markers and its (low-detail) picture. */
interface AtlasZone {
  id: string;
  name: string;
  desc: string;
  geo: ZoneGeo;
  spawns: { name: string; x: number; z: number }[];
  pins: { pin: string; area: string; x: number; z: number }[];
  places: Place[];
  monuments: Monument[];
  /** "x,z" of the places that are monuments. */
  monumentAt: Set<string>;
  stations: Station[];
  /** The overview picture (OVERVIEW px per metre), once drawn. */
  pic: BaseMap | null;
  /** Tiles (and the mini picture) sent to the GPU so far. */
  warmed: number;
  /** Its seams (from its manifest) and the roads that carry on across them (from its world.json). */
  links: SeamLine[];
  crossings: Crossing[];
}

/** An atlas map placed in the driven map's coordinates for this frame. */
interface Placed {
  z: AtlasZone;
  /** Its coordinates → the driven map's. */
  T: Affine;
  /** Its bounds in the driven map's coordinates. */
  bounds: [number, number, number, number];
  current: boolean;
}

/** Pixels per metre of the other maps' overview pictures (the driven map also has its full one). */
const OVERVIEW = 0.5;
/** Screen px per metre above which the driven map shows its full picture... */
const DETAIL_K = 0.42;
/** ...and below which every map shows its small picture (a quarter of the overview's size). */
const MINI_K = 0.15;
/** Below this, only map names, monuments and travel points show (no street names). */
const FAR_K = 0.14;
/** Big-map zoom range (multiples of SCALE: screen px per base-map px). */
const MIN_ZOOM = 0.035, MAX_ZOOM = 3;

function b64<T extends ArrayBufferView>(s: string, Ctor: new (b: ArrayBuffer) => T): T {
  const bin = atob(s);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Ctor(u8.buffer);
}

/** A world.json as a map picture's source (a step per part, so it can be spread over frames). */
function* picOf(w: WorldJson): Generator<void, MapPic, void> {
  const edges = w.edges.map((e) => {
    const n = e.pts.length / 2;
    const xs = new Float32Array(n), zs = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      xs[i] = e.pts[i * 2];
      zs[i] = e.pts[i * 2 + 1];
    }
    return { xs, zs, halfW: e.w, rank: e.r, pedestrian: !!e.p };
  });
  yield;
  const buildingCounts = b64(w.buildings.counts, Uint8Array), buildingHeights = b64(w.buildings.heights, Uint8Array);
  yield;
  const buildingCoords = b64(w.buildings.coords, Int16Array);
  yield;
  return { bounds: w.bounds, areas: w.areas, rails: w.rails ?? [], stations: w.stations ?? [], edges, buildingCounts, buildingHeights, buildingCoords };
}

/** Named metro stations of a world.json, coloured by their nearest metro line. */
function stationsOf(w: WorldJson): Station[] {
  const out: Station[] = [];
  const seen = new Set<string>();
  const metro = (w.rails ?? []).filter((r) => r.m);
  for (const s of w.stations ?? []) {
    if (!s.m || s.e || !s.n || seen.has(s.n)) continue;
    seen.add(s.n);
    let colour = '#9aa0a6', bd = 150;
    for (const r of metro)
      for (let i = 0; i < r.pts.length; i += 2) {
        const d = Math.hypot(r.pts[i] - s.x, r.pts[i + 1] - s.z);
        if (d < bd) {
          bd = d;
          colour = lineColour(r);
        }
      }
    out.push({ name: s.n, x: s.x, z: s.z, colour });
  }
  return out;
}

const idle = (fn: (budget: number) => void) => {
  const ric = (window as Window & { requestIdleCallback?: (cb: (d: { timeRemaining(): number }) => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric((d) => fn(Math.max(2, Math.min(6, d.timeRemaining()))), { timeout: 800 });
  else setTimeout(() => fn(4), 60);
};

/** Pixels per metre of the pre-rendered base map. */
const SCALE = 1.25;
const SIZE = 240;
/** The base map is kept in tiles of this many px (plus PAD each side, so rotated draws show no seams). */
const TILE = 512;
const PAD = 2;

/**
 * The pre-rendered base map, in tiles. One canvas the size of a zone (some 60 MB) stalls the
 * browser for the better part of a second the first time it is drawn to the screen (the whole
 * image goes to the GPU at once); tiles go up one at a time, while the next zone preloads.
 */
interface BaseMap {
  width: number;
  height: number;
  cols: number;
  /** Row by row; each starts at (x, y) in the base image. */
  tiles: { c: HTMLCanvasElement; x: number; y: number }[];
  /** The whole picture at a quarter of the size, for zoomed far out (overview pictures only). */
  mini?: HTMLCanvasElement;
}

/** Draws the tiles of `b` that overlap the base-image rect (x, y, w, h). */
function drawBase(g: CanvasRenderingContext2D, b: BaseMap, x = 0, y = 0, w = b.width, h = b.height) {
  const i0 = Math.max(0, Math.floor(x / TILE)), i1 = Math.min(b.cols - 1, Math.floor((x + w) / TILE));
  const rows = b.tiles.length / b.cols;
  const j0 = Math.max(0, Math.floor(y / TILE)), j1 = Math.min(rows - 1, Math.floor((y + h) / TILE));
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const t = b.tiles[j * b.cols + i];
      g.drawImage(t.c, t.x, t.y);
    }
}

let warmer: CanvasRenderingContext2D | null = null;
/** Sends one tile to the GPU ahead of use, by drawing it into a tiny on-page canvas. */
function warmTile(t: HTMLCanvasElement) {
  if (!warmer) {
    const c = document.createElement('canvas');
    c.width = c.height = 2;
    c.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none';
    document.body.append(c);
    warmer = c.getContext('2d')!;
  }
  warmer.drawImage(t, 0, 0, 2, 2);
}

const COLORS = {
  ground: '#2c3033',
  building: '#3d4246',
  buildingTall: '#464c51',
  water: '#2f5878',
  green: '#3c5a35',
  roadEdge: '#1d1f21',
  road: ['#6e7378', '#80868b', '#92989d', '#a7adb2', '#c4c9cd', '#d8dcdf'],
  pedestrian: '#b88d6e',
  route: '#b25cff',
  monument: '#e8b64c',
};

/**
 * GTA-style radar: a rounded panel in the bottom-left that rotates with the
 * camera, zooms out with speed, shows blips and the GPS route; Tab opens a
 * full-screen map where a click sets a waypoint.
 */
export class Minimap {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private prep: ReturnType<typeof Minimap.prepare>;
  /** The driven map's drawing. Asking for it draws whatever is left of it (see drawAhead). */
  private get base() {
    return this.prep.base;
  }
  private big: HTMLDivElement;
  private bigCanvas: HTMLCanvasElement;
  private bigG: CanvasRenderingContext2D;
  private label: HTMLDivElement;
  private maxX: number;
  private maxZ: number;
  private zoom = 1;
  private route: number[] | null = null;
  private routeTarget: { x: number; z: number } | null = null;
  blips: Blip[] = [];
  /** Gangs about (see Gangs.ts): dark dots on the radar, red and beating once they're after you. */
  gangs: readonly { x: number; z: number; hot: boolean }[] = [];
  private gangBlip: Blip = { x: 0, z: 0, color: '', glyph: '☠' };
  private monuments: Monument[];
  remotes: RemoteDot[] = [];
  /** Live trains (set each frame by the game). */
  trains: TrainDot[] = [];
  /** Stunt ramps: small hazard-yellow wedges, pointing the way they launch. */
  ramps: { x: number; z: number; yaw: number }[] = [];
  /** Named metro stations: drawn on the big map with their names. */
  stations: { name: string; x: number; z: number; colour: string }[] = [];
  bigOpen = false;
  private view = { cx: 0, cz: 0, scale: 0.4 };
  /** Where the view is gliding to (hovering a place in the travel list), in world metres; optionally a zoom too. */
  private glide: { cx: number; cz: number; scale?: number } | null = null;
  /**
   * The other maps of Delhi, stitched round this one on the big map: their manifests and
   * world.json are fetched the first time the big map opens, and their pictures drawn a slice
   * at a time (in idle time, or a few ms a frame while the map is open), then kept.
   */
  private atlas: AtlasZone[] | null = null;
  private atlasStarted = false;
  private job: { zone: AtlasZone; gen: Generator<void, BaseMap, void>; done: () => void } | null = null;
  private idleQueued = false;
  /** The atlas placed round the driven map (recomputed when that map changes). */
  private placed: { key: string; list: Placed[]; cur: Placed | null; all: [number, number, number, number]; gaps: ReturnType<typeof gaps> } | null = null;
  /** A map hovered in the list (outlined until the pointer leaves it)... */
  private hotZone: string | null = null;
  /** ...or under the pointer on the map. */
  private hoverZone: string | null = null;
  /** The PIN code box (typing digits anywhere on the big map types into it). */
  private pinEl: HTMLInputElement | null = null;
  /** Travel to fast-travel spot `spot` of another map (reloads into it). */
  onZoneSpot: (zone: string, spot: number) => void = (zone) => this.onZone(zone);
  /** The place hovered in the travel list: marked on the map with a pin. */
  private focus: { x: number; z: number; title: string; sub: string; color: string; glyph: string; t0: number } | null = null;
  private lastBig = 0;
  private sea: CanvasPattern | null = null;
  private player = { x: 0, z: 0, yaw: 0 };
  /** Fast-travel destinations listed beside the big map: spots in this part of Delhi, and the other parts. */
  travel: (() => { here: string; spots: { name: string; x: number; z: number }[]; zones: { id: string; name: string; desc: string }[]; pins: { pin: string; area: string; x: number; z: number }[] }) | null = null;
  onTravel: (spot: number) => void = () => {};
  /** Travel by PIN code (any Delhi PIN the game covers; may switch map). */
  onPin: (pin: string) => void = () => {};
  onZone: (id: string) => void = () => {};
  /** Travel to another driver in your online room. */
  onPlayer: (id: number) => void = () => {};
  /** The room's code for the drivers list header (null in a public room). */
  roomLabel: () => string | null = () => null;
  private travelEl: HTMLDivElement;
  /** The active event's checkpoints in order, for the big map (empty when none). */
  checkpoints: { x: number; z: number; state: 'done' | 'next' | 'todo' }[] = [];
  /** Header of the big map: area, a sub-line (time, weather) and money. */
  header: (() => { title: string; sub: string; coins: string }) | null = null;
  private layers: Record<LayerKey, boolean>;
  private legendEl!: HTMLDivElement;
  private headEl!: HTMLDivElement;
  private tipEl!: HTMLDivElement;
  /** What the cursor can hover on the big map this frame (screen px). */
  private hits: { x: number; y: number; r: number; title: string; sub: string; act?: () => void }[] = [];
  private hover: { x: number; y: number } | null = null;
  /** Called when the player sets a waypoint on the big map (null = cleared). */
  onWaypoint: (p: { x: number; z: number } | null) => void = () => {};

  private graph: RoadGraph;
  /** The driven map's seams and the roads that carry on across them into the next map. */
  private links: (SeamLine & { bounds?: [number, number, number, number] })[] = [];
  private crossings: Crossing[] = [];
  /** Near the edge of the map: the banner over the radar and the crossing it points to. */
  private guideEl: HTMLDivElement;
  private guideKey = '';
  private guideOn = false;
  private guide: { crossing: Crossing | null; dist: number; text: string; dx: number; dz: number } | null = null;
  /** The "fast travel there?" card on the big map. */
  private askEl: HTMLDivElement;
  /** Smooth wheel zoom: the scale it is easing to, about a point on the screen. */
  private zoomTo: { scale: number; sx: number; sy: number } | null = null;
  /** Main roads of the Delhi between the maps (public/maps/delhi-roads.json), and their paths. */
  private gapWays: { rank: number; name: string; lat: Float64Array; lon: Float64Array }[] | null = null;
  private gapPaths: { key: string; ranks: { rank: number; path: Path2D }[]; labels: { name: string; x: number; z: number }[] } | null = null;
  private hatch: CanvasPattern | null = null;

  /** `map` is the driven map's base (see prepare), drawn by drawAhead or when first shown. */
  constructor(map: ReturnType<typeof Minimap.prepare>) {
    this.graph = map.graph;
    [, , this.maxX, this.maxZ] = map.graph.bounds;
    this.monuments = monumentsOf(map.graph.places);
    this.prep = map;
    this.setSeams(map.graph, map.links);

    this.el = document.createElement('div');
    this.el.className = 'minimap';
    this.canvas = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.canvas.height = SIZE * dpr;
    this.g = this.canvas.getContext('2d')!;
    this.g.scale(dpr, dpr);
    this.label = document.createElement('div');
    this.label.className = 'minimap-street';
    this.guideEl = document.createElement('div');
    this.guideEl.className = 'minimap-guide';
    this.el.append(this.canvas, this.label, this.guideEl);
    document.body.append(this.el);

    this.big = document.createElement('div');
    this.big.className = 'bigmap hidden';
    this.bigCanvas = document.createElement('canvas');
    this.bigG = this.bigCanvas.getContext('2d')!;
    const hint = (this.hintEl = document.createElement('div'));
    hint.className = 'bigmap-hint';
    this.travelEl = document.createElement('div');
    this.travelEl.className = 'bigmap-travel';
    const saved = JSON.parse(localStorage.getItem('carwala.mapLayers') ?? '{}') as Partial<Record<LayerKey, boolean>>;
    this.layers = Object.fromEntries(LAYERS.map((l) => [l.key, saved[l.key] ?? true])) as Record<LayerKey, boolean>;
    this.headEl = document.createElement('div');
    this.headEl.className = 'bigmap-head';
    this.legendEl = document.createElement('div');
    this.legendEl.className = 'bigmap-legend';
    this.tipEl = document.createElement('div');
    this.tipEl.className = 'bigmap-tip';
    const tools = document.createElement('div');
    tools.className = 'bigmap-tools';
    const tool = (label: string, title: string, fn: () => void) => {
      const b = Object.assign(document.createElement('button'), { textContent: label, title });
      b.setAttribute('aria-label', title);
      b.onclick = fn;
      tools.append(b);
      return b;
    };
    tool('+', 'Zoom in', () => this.zoomBy(1.6));
    tool('−', 'Zoom out (all the way: all of Delhi)', () => this.zoomBy(1 / 1.6));
    tool('◎', 'Centre on me', () => (this.glide = { cx: this.player.x, cz: this.player.z, scale: Math.max(0.4, this.view.scale) }));
    tool('⊞', 'All of Delhi', () => this.showAll());
    this.clearEl = tool('', 'Clear the waypoint', () => this.onWaypoint(null));
    this.clearEl.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 21V4h10l-2.5 4L17 12H9.5M4 4l16 16"/></svg>';
    this.askEl = document.createElement('div');
    this.askEl.className = 'bigmap-ask';
    const shut = Object.assign(document.createElement('button'), { className: 'bigmap-close', type: 'button', title: 'Back to the road (Tab)' });
    shut.setAttribute('aria-label', 'Close the map');
    shut.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
    shut.onclick = () => this.toggleBig();
    // (The list of places comes first: it is where the arrows and the D-pad start.)
    this.big.append(this.bigCanvas, this.travelEl, hint, this.headEl, this.legendEl, tools, this.tipEl, this.askEl, shut);
    document.body.append(this.big);
    this.bindBigMap();
    // With the big map open, digits typed anywhere go into the PIN code box (before the
    // game's own key handling sees them).
    window.addEventListener('keydown', (e) => {
      const pin = this.pinEl;
      if (!this.bigOpen || !pin || e.ctrlKey || e.metaKey || e.altKey || !/^[0-9]$/.test(e.key)) return;
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      e.preventDefault();
      e.stopPropagation();
      pin.focus();
      pin.value = normalPin(pin.value + e.key);
      pin.dispatchEvent(new Event('input'));
    }, true);
  }

  private hintEl!: HTMLDivElement;
  private clearEl!: HTMLButtonElement;
  /** What the player holds: a controller, a touch screen, or a keyboard with the map on this key. */
  device: () => { pad: boolean; touch: boolean; key: string } = () => ({ pad: false, touch: false, key: 'Tab' });
  private hintFor = '';

  /** The line of what does what, for the device in use. */
  private renderHint() {
    const d = this.device(), k = d.pad ? 'pad' : d.touch ? 'touch' : d.key;
    if (k === this.hintFor) return;
    this.hintFor = k;
    const rows = d.pad ? [['D-pad', 'pick a place'], ['Right stick', 'move'], ['LB RB', 'zoom'], ['X', 'waypoint at the cross'], ['Y', 'clear it'], ['B', 'close']]
      : d.touch ? [['Tap', 'set a waypoint'], ['Drag', 'move'], ['Pinch', 'zoom']]
      : [['Click', 'set a waypoint'], ['Right-click', 'clear it'], ['Drag', 'move'], ['Wheel', 'zoom'], ['Arrows', 'pick a place'], [d.key, 'close']];
    this.hintEl.innerHTML = rows.map(([a, b]) => `<span><kbd>${a}</kbd>${b}</span>`).join('');
    this.big.classList.toggle('pad', d.pad);
  }

  /** Once a frame while the big map is open: the controller picks places, pans and zooms. */
  bigPad(dt: number) {
    this.renderHint();
    this.clearEl.hidden = !this.routeTarget;
    if (!this.device().pad) return;
    const asking = this.askEl.classList.contains('show');
    padNav.poll(dt, asking ? this.askEl : this.big, {
      back: () => (asking ? this.hideAsk() : void this.toggleBig()),
      tab: (d) => this.zoomBy(d > 0 ? 1.6 : 1 / 1.6),
      x: () => this.clickMap(innerWidth / 2, innerHeight / 2),
      alt: () => this.onWaypoint(null),
    });
    const a = readPad()?.axes, x = a?.[2] ?? 0, y = a?.[3] ?? 0;
    if (Math.hypot(x, y) > 0.2) {
      this.glide = null;
      const v = (900 * dt) / this.view.scale / SCALE;
      this.view.cx -= x * v;
      this.view.cz -= y * v;
    }
  }

  private px(x: number) {
    return (this.maxX - x) * SCALE;
  }
  private pz(z: number) {
    return (this.maxZ - z) * SCALE;
  }

  /**
   * Draws another map's base in slices of about `budgetMs` per call, then sends a tile a call to
   * the GPU, for a quick switch when the car drives across into it (see setGraph). `step`
   * returns true once it is all done.
   */
  static prepare(graph: RoadGraph, links: readonly (SeamLine & { bounds?: [number, number, number, number] })[] = []) {
    const steps = Minimap.baseSteps(graph);
    let base: BaseMap | null = null;
    let warmed = 0;
    return {
      graph,
      /** The map's seams: where it joins the next map (for the crossings and the edge guidance). */
      links,
      get base() {
        while (!base) this.step(1e9);
        return base;
      },
      /** Whether the drawing itself is finished (its tiles may still be on their way to the GPU). */
      get drawn() {
        return !!base;
      },
      step(budgetMs: number) {
        const t0 = performance.now();
        while (!base && performance.now() - t0 < budgetMs) {
          const r = steps.next();
          if (r.done) base = r.value;
        }
        if (base && warmed < base.tiles.length) warmTile(base.tiles[warmed++].c);
        return !!base && warmed >= base.tiles.length;
      },
    };
  }

  /**
   * The rest of Delhi, fetched and drawn in idle time soon after the game is up, so the stitched
   * map is ready the first time it opens instead of showing "Loading map…".
   */
  loadRestSoon() {
    setTimeout(() => idle(() => void this.loadAtlas()), 8000);
  }

  /**
   * Draws the driven map in slices while the shaders compile, when the page would otherwise only
   * be waiting. Resolves once it is drawn; its tiles then go up to the GPU one per frame.
   */
  drawAhead(budgetMs = 45) {
    const prep = this.prep;
    return new Promise<void>((done) => {
      const slice = () => {
        const ready = prep.step(prep.drawn ? 1 : budgetMs);
        if (prep.drawn) done();
        // setTimeout, not a frame: on a slow machine frames are what is scarce.
        if (!ready) prep.drawn ? requestAnimationFrame(slice) : setTimeout(slice, 0);
      };
      slice();
    });
  }

  /** Shows another map (the car crossed a seam): its roads, places and bounds. */
  setGraph(prep: ReturnType<typeof Minimap.prepare>) {
    this.graph = prep.graph;
    [, , this.maxX, this.maxZ] = prep.graph.bounds;
    this.monuments = monumentsOf(prep.graph.places);
    this.prep = prep;
    this.setSeams(prep.graph, prep.links);
    this.guideKey = '';
    this.setRoute(null);
    this.checkpoints = [];
    this.blips = [];
  }

  /** The base map's drawing, yielding between batches so it can be spread over frames. */
  private static *baseSteps(graph: MapPic, scale = SCALE, overview = false): Generator<void, BaseMap, void> {
    const [minX, minZ, maxX, maxZ] = graph.bounds;
    const px = (x: number) => (maxX - x) * scale, pz = (z: number) => (maxZ - z) * scale;
    const c = document.createElement('canvas');
    c.width = Math.ceil((maxX - minX) * scale);
    c.height = Math.ceil((maxZ - minZ) * scale);
    // Drawn on the CPU (willReadFrequently): it is cut into tiles below, which would otherwise
    // need the whole image back from the GPU.
    const g = c.getContext('2d', { willReadFrequently: true })!;
    // The canvas draws lazily, all at once when first read: reading a pixel at each yield keeps
    // every batch's drawing in its own slice.
    const flush = () => void g.getImageData(0, 0, 1, 1);
    g.fillStyle = COLORS.ground;
    g.fillRect(0, 0, c.width, c.height);
    const poly = (pts: ArrayLike<number>, div = 1) => {
      g.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        const x = px(pts[i] / div), y = pz(pts[i + 1] / div);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.closePath();
    };
    for (const a of graph.areas) {
      poly(a.pts);
      g.fillStyle = a.k === 'water' ? COLORS.water : COLORS.green;
      g.fill();
    }
    flush();
    yield;
    // Buildings.
    const { buildingCounts: counts, buildingCoords: co, buildingHeights: hs } = graph;
    let o = 0;
    for (let b = 0; b < counts.length; b++) {
      const n = counts[b];
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const x = px(co[(o + i) * 2] / 4), y = pz(co[(o + i) * 2 + 1] / 4);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.closePath();
      g.fillStyle = hs[b] > 14 ? COLORS.buildingTall : COLORS.building;
      g.fill();
      o += n;
      if (b % 250 === 249) {
        flush();
        yield;
      }
    }
    flush();
    yield;
    // Roads: dark casing first, then fill, low rank to high so big roads sit on top.
    g.lineCap = g.lineJoin = 'round';
    const edges = [...graph.edges].sort((a, b) => a.rank - b.rank);
    for (const pass of [0, 1])
      for (let k = 0; k < edges.length; k++) {
        const e = edges[k];
        g.beginPath();
        for (let i = 0; i < e.xs.length; i++) {
          const x = px(e.xs[i]), y = pz(e.zs[i]);
          if (i) g.lineTo(x, y);
          else g.moveTo(x, y);
        }
        const w = Math.max(overview ? 1.1 : 2.2, e.halfW * 2 * scale);
        if (pass === 0) {
          g.strokeStyle = COLORS.roadEdge;
          g.lineWidth = w + (overview ? 1 : 2);
        } else {
          g.strokeStyle = e.pedestrian ? COLORS.pedestrian : COLORS.road[Math.max(0, Math.min(5, e.rank))];
          g.lineWidth = w;
        }
        g.stroke();
        if (k % 600 === 599) {
          flush();
          yield;
        }
      }
    flush();
    yield;
    Minimap.drawRails(g, graph, px, pz, overview ? 0.45 : 1, !overview);
    flush();
    yield;
    const cols = Math.ceil(c.width / TILE), rows = Math.ceil(c.height / TILE);
    const tiles: BaseMap['tiles'] = [];
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const x = Math.max(0, i * TILE - PAD), y = Math.max(0, j * TILE - PAD);
        const t = document.createElement('canvas');
        t.width = Math.min(c.width, (i + 1) * TILE + PAD) - x;
        t.height = Math.min(c.height, (j + 1) * TILE + PAD) - y;
        t.getContext('2d', { willReadFrequently: true })!.drawImage(c, x, y, t.width, t.height, 0, 0, t.width, t.height);
        tiles.push({ c: t, x, y });
        if (tiles.length % 6 === 0) yield;
      }
    let mini: HTMLCanvasElement | undefined;
    if (overview) {
      mini = document.createElement('canvas');
      mini.width = Math.max(1, Math.round(c.width / 4));
      mini.height = Math.max(1, Math.round(c.height / 4));
      const mg = mini.getContext('2d')!;
      mg.imageSmoothingEnabled = true;
      mg.imageSmoothingQuality = 'high';
      mg.drawImage(c, 0, 0, mini.width, mini.height);
    }
    return { width: c.width, height: c.height, cols, tiles, mini };
  }

  /**
   * Railways in the classic style (dark line with pale ties), Delhi Metro
   * lines in their colours: solid where they run elevated or at grade,
   * dashed and paler where they are underground; stations as white roundels.
   */
  private static drawRails(g: CanvasRenderingContext2D, graph: Pick<MapPic, 'rails' | 'stations'>, px: (x: number) => number, pz: (z: number) => number, k = 1, stations = true) {
    const path = (pts: number[]) => {
      g.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        const x = px(pts[i]), y = pz(pts[i + 1]);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
    };
    g.lineCap = g.lineJoin = 'round';
    const rails = graph.rails;
    for (const r of rails) {
      if (r.m) continue;
      path(r.pts);
      g.setLineDash([]);
      g.strokeStyle = '#1a1a1a';
      g.lineWidth = 4.2 * k;
      g.stroke();
      g.strokeStyle = '#8c8478';
      g.lineWidth = 2.4 * k;
      g.stroke();
      g.setLineDash([2 * k, 5 * k]);
      g.strokeStyle = '#e6dfd2';
      g.lineWidth = 2.4 * k;
      g.stroke();
    }
    for (const r of rails) {
      if (!r.m) continue;
      const under = (r.y[0] ?? 0) < -1;
      const col = lineColour(r);
      path(r.pts);
      g.setLineDash(under ? [9 * k, 6 * k] : []);
      g.globalAlpha = under ? 0.65 : 1;
      g.strokeStyle = 'rgba(0,0,0,0.75)';
      g.lineWidth = (under ? 5 : 7) * k;
      g.stroke();
      g.strokeStyle = col;
      g.lineWidth = (under ? 3.2 : 4.8) * k;
      g.stroke();
      g.globalAlpha = 1;
    }
    g.setLineDash([]);
    if (stations) for (const s of graph.stations) {
      if (s.e) continue;
      const x = px(s.x), y = pz(s.z);
      g.beginPath();
      g.arc(x, y, s.m ? 6 : 5, 0, Math.PI * 2);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = 2.5;
      g.strokeStyle = s.m ? '#1c1c1c' : '#5a4a3a';
      g.stroke();
      if (s.m) {
        g.fillStyle = '#1c1c1c';
        g.font = 'bold 8px system-ui, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('M', x, y + 0.5);
      }
    }
  }

  private drawRamps(g: CanvasRenderingContext2D, w: number, project: (x: number, z: number) => number[]) {
    for (const r of this.ramps) {
      const [x, y] = project(r.x, r.z);
      g.save();
      g.translate(x, y);
      // Launch direction (sin yaw, cos yaw) in image space (axes mirrored).
      g.rotate(Math.atan2(-Math.cos(r.yaw), -Math.sin(r.yaw)) + Math.PI / 2);
      g.beginPath();
      g.moveTo(0, -w * 1.2);
      g.lineTo(w, w * 0.8);
      g.lineTo(-w, w * 0.8);
      g.closePath();
      g.fillStyle = '#f2c200';
      g.strokeStyle = '#111';
      g.lineWidth = w * 0.35;
      g.stroke();
      g.fill();
      g.restore();
    }
  }

  /** Trains as small capsules pointing along the track. */
  private drawTrains(g: CanvasRenderingContext2D, w: number, project: (x: number, z: number) => number[], rot = 0) {
    for (const t of this.trains) {
      const [x, y] = project(t.x, t.z);
      // Image-space direction (x and z are mirrored on the base map).
      const ang = Math.atan2(-t.dz, -t.dx) + rot;
      g.save();
      g.translate(x, y);
      g.rotate(ang);
      g.globalAlpha = t.underground ? 0.75 : 1;
      g.fillStyle = 'rgba(0,0,0,0.8)';
      g.beginPath();
      g.roundRect(-w * 2.2, -w * 0.9, w * 4.4, w * 1.8, w * 0.9);
      g.fill();
      g.fillStyle = t.metro ? t.colour : '#c23a2e';
      g.beginPath();
      g.roundRect(-w * 1.9, -w * 0.6, w * 3.8, w * 1.2, w * 0.6);
      g.fill();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(w * 1.4, 0, w * 0.32, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  }

  setRoute(pts: number[] | null, target: { x: number; z: number } | null = null) {
    this.route = pts;
    this.routeTarget = target;
  }

  /** Street name under the car, shown under the radar. */
  setStreet(name: string) {
    if (this.label.textContent !== name) this.label.textContent = name;
  }

  /** The driven map's seams, and where its roads carry on across them. */
  private setSeams(graph: RoadGraph, links: readonly (SeamLine & { bounds?: [number, number, number, number] })[]) {
    this.links = [...links];
    const ends: { x: number; z: number; rank: number; name: string; out: boolean }[] = [];
    for (const e of graph.edges) {
      if (e.pedestrian || e.cls === 'footway') continue;
      for (const n of [e.a, e.b]) {
        if (graph.adj[n].length !== 1) continue;
        const [x, z] = graph.nodePos(n);
        // A one-way road can only be driven out over the seam if it runs a → b to here.
        ends.push({ x, z, rank: e.rank, name: e.name ?? '', out: !e.oneway || e.b === n });
      }
    }
    this.crossings = crossingsOf(this.links, ends);
  }

  /** Is (x, z) on the driven map? */
  inMap(x: number, z: number, pad = 0) {
    const b = this.graph.bounds;
    return x >= b[0] - pad && x <= b[2] + pad && z >= b[1] - pad && z <= b[3] + pad;
  }

  /** The id of the map under (x, z) of the driven map's coordinates, or null (unmapped). */
  private zoneIdAt(x: number, z: number): string | null {
    const cur = this.currentZone()?.id ?? null;
    if (this.inMap(x, z)) return cur ?? '';
    const pl = this.syncPlaced();
    if (pl) return zoneAt(pl.list.filter((p) => !p.current), x, z)?.z.id ?? null;
    const l = this.links.find((q) => q.bounds && x >= q.bounds[0] && x <= q.bounds[2] && z >= q.bounds[1] && z <= q.bounds[3]);
    return l?.zone ?? null;
  }

  /** The maps on the road from the driven map to `to` (empty: not joined by road). */
  private roadTo(to: string) {
    const cur = this.currentZone()?.id;
    if (!cur) return this.links.some((l) => l.zone === to) ? ['', to] : [];
    return zonePath(cur, to, (id) => (id === cur ? this.links : this.atlas?.find((z) => z.id === id)?.links ?? []).map((l) => l.zone));
  }

  /**
   * Where the GPS should route to for a waypoint: the waypoint itself on this map; for one on a
   * map joined by road, the crossing into the next map on the way (the route carries on from
   * there once the car is across). Null when it can't be driven to (another, unjoined map).
   */
  routeGoal(px: number, pz: number, t: { x: number; z: number }): { x: number; z: number } | null {
    if (this.inMap(t.x, t.z, 2)) return t;
    const id = this.zoneIdAt(t.x, t.z);
    const path = id ? this.roadTo(id) : [];
    // Off every map (the unmapped stretch): head for the crossing nearest it, if any.
    const next = path.length > 1 ? path[1] : null;
    if (id && !next) return null;
    const c = viaCrossing(this.crossings, next, px, pz, t.x, t.z);
    // The end of a road leading out over the seam (the route runs to its very end).
    return c ? (c.goal ? { x: c.goal.x, z: c.goal.z } : { x: c.x, z: c.z }) : null;
  }

  /** How far the waypoint is: along the route while there is one, then straight on past its end. */
  waypointDist() {
    const t = this.routeTarget;
    if (!t) return 0;
    const r = this.route, p = this.player;
    if (!r || r.length < 4) return Math.hypot(t.x - p.x, t.z - p.z);
    return routeLeft(r, p.x, p.z) + Math.hypot(t.x - r[r.length - 2], t.z - r[r.length - 1]);
  }

  /** The map's name by id (short form). */
  private zoneName(id: string) {
    return zoneShort(id);
  }

  /**
   * Near the edge of the map: where the next map carries on. At an open seam, that map is just
   * ahead; at a wall, the nearest crossing (and, where an unjoined map lies past the wall, that
   * fast travel goes there).
   */
  private updateGuide(x: number, z: number, rot: number) {
    const ed = nearestEdge(this.graph.bounds, this.links, x, z);
    // Hysteresis: on inside 220 m of the edge, off again past 280 m.
    this.guideOn = ed.dist < (this.guideOn ? 280 : 220);
    let g: typeof this.guide = null;
    let sub = '';
    if (this.guideOn) {
      if (ed.open) {
        const dz = ed.side === 'north' ? 1 : -1;
        g = { crossing: null, dist: ed.dist, text: this.zoneName(ed.open.zone), dx: 0, dz };
        sub = 'Just ahead · drive straight across, no loading';
      } else {
        let best: Crossing | null = null, bd = Infinity;
        for (const c of this.crossings) {
          const d = Math.hypot(c.x - x, c.z - z) * (1 + (5 - Math.min(5, c.rank)) * 0.06);
          if (d < bd) {
            bd = d;
            best = c;
          }
        }
        const far = this.beyond(ed.side);
        if (best) {
          g = { crossing: best, dist: Math.hypot(best.x - x, best.z - z), text: `To ${this.zoneName(best.zone)}`, dx: best.x - x, dz: best.z - z };
          sub = far ? `${this.zoneName(far)}: fast travel (map)` : best.name ? `via ${best.name}` : 'Road crossing';
        } else {
          const dir = { north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0] }[ed.side];
          g = { crossing: null, dist: ed.dist, text: far ? `${this.zoneName(far)}: fast travel` : 'Edge of the map', dx: dir[0], dz: dir[1] };
          sub = far ? 'Not joined by road · open the map to travel' : 'Open the map to fast travel';
        }
      }
    }
    this.guide = g;
    const key = g ? `${g.text}|${fmtDist(g.dist)}|${sub}` : '';
    if (key !== this.guideKey) {
      this.guideKey = key;
      this.guideEl.classList.toggle('show', !!g);
      if (g) this.guideEl.innerHTML = `<i></i><b>${g.text}</b><em>${fmtDist(g.dist)}</em><span>${sub}</span>`;
    }
    if (g) {
      // The arrow points the way on the radar (which turns with the camera).
      const ix = -g.dx, iy = -g.dz;
      const sx = ix * Math.cos(rot) - iy * Math.sin(rot), sy = ix * Math.sin(rot) + iy * Math.cos(rot);
      const deg = Math.round((Math.atan2(sx, -sy) * 180) / Math.PI);
      const i = this.guideEl.firstElementChild as HTMLElement | null;
      if (i && i.dataset.deg !== String(deg)) {
        i.dataset.deg = String(deg);
        i.style.transform = `rotate(${deg}deg)`;
      }
    }
  }

  /** An unjoined map past this side of the driven map (for "fast travel" at a wall), or null. */
  private beyond(side: 'north' | 'south' | 'east' | 'west') {
    const pl = this.syncPlaced();
    if (!pl?.cur) return null;
    const b = pl.cur.bounds;
    let best: string | null = null, bd = 6000;
    for (const p of pl.list) {
      if (p.current || this.roadTo(p.z.id).length) continue;
      const q = p.bounds;
      const d = side === 'south' ? b[1] - q[3] : side === 'north' ? q[1] - b[3] : side === 'east' ? b[0] - q[2] : q[0] - b[2];
      const lateral = side === 'south' || side === 'north' ? Math.max(0, q[0] - b[2], b[0] - q[2]) : Math.max(0, q[1] - b[3], b[1] - q[3]);
      if (d > -1 && lateral < 1500 && d < bd) {
        bd = d;
        best = p.z.id;
      }
    }
    return best;
  }

  toggleBig() {
    this.bigOpen = !this.bigOpen;
    // Nothing on the closed map may keep the keyboard: keys would go to a hidden PIN box or
    // button (the car wouldn't drive, Space or Enter would press the button again).
    if (!this.bigOpen && this.big.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.big.classList.toggle('hidden', !this.bigOpen);
    document.body.classList.toggle('in-map', this.bigOpen);
    this.focus = this.glide = this.zoomTo = null;
    this.hotZone = null;
    this.askEl.classList.remove('show');
    if (this.bigOpen) {
      padNav.reset();
      this.view.cx = this.player.x;
      this.view.cz = this.player.z;
      this.resizeBig();
      this.renderTravel();
      this.renderLegend();
      void this.loadAtlas();
    } else {
      this.pinEl = null;
    }
    return this.bigOpen;
  }

  /**
   * Draws the radar. `camX/camZ` is the camera's horizontal forward direction:
   * the map rotates so that it points up.
   */
  private sinceDrawn = 1;
  update(x: number, z: number, yaw: number, camX: number, camZ: number, speed: number, dt: number) {
    this.player.x = x;
    this.player.z = z;
    this.player.yaw = yaw;
    // Behind the pause menu the radar isn't on screen.
    if (!this.bigOpen && document.body.classList.contains('in-menu')) return;
    // Drawn about 30 times a second: on a corner radar more isn't seen, and it costs as much as the physics.
    this.sinceDrawn += dt;
    if (this.sinceDrawn < 0.03) return;
    dt = this.sinceDrawn;
    this.sinceDrawn = 0;
    const targetZoom = 1.35 - Math.min(0.75, Math.abs(speed) / 45);
    this.zoom += (targetZoom - this.zoom) * Math.min(1, dt * 2);
    const g = this.g;
    const s = SIZE;
    g.save();
    g.clearRect(0, 0, s, s);
    // Rounded square mask.
    g.beginPath();
    g.roundRect(0, 0, s, s, 18);
    g.clip();
    g.fillStyle = COLORS.ground;
    g.fillRect(0, 0, s, s);

    // Image-space angle of the camera's forward, rotated to point up.
    const rot = -Math.PI / 2 - Math.atan2(-camZ, -camX);
    g.translate(s / 2, s * 0.62);
    g.rotate(rot);
    const k = this.zoom;
    g.scale(k, k);
    g.translate(-this.px(x), -this.pz(z));
    g.imageSmoothingEnabled = true;
    // Only the part of the base map that can be visible.
    const r = (s / k) * 1.1;
    const sx = Math.max(0, this.px(x) - r), sy = Math.max(0, this.pz(z) - r);
    const sw = Math.min(this.base.width - sx, r * 2), sh = Math.min(this.base.height - sy, r * 2);
    if (sw > 0 && sh > 0) drawBase(g, this.base, sx, sy, sw, sh);
    this.drawRoute(g, 4 / k);
    this.drawTrains(g, 3.2 / k, (bx, bz) => [this.px(bx), this.pz(bz)]);
    this.drawRamps(g, 5 / k, (bx, bz) => [this.px(bx), this.pz(bz)]);
    g.restore();

    // Blips are drawn upright, clamped to the radar edge when pinned.
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const toScreen = (bx: number, bz: number) => {
      const dx = (this.px(bx) - this.px(x)) * k, dy = (this.pz(bz) - this.pz(z)) * k;
      return [s / 2 + dx * cos - dy * sin, s * 0.62 + dx * sin + dy * cos];
    };
    // Monuments: an icon with its name when on the radar, a small faded icon on the rim when not.
    g.font = '600 10px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const m of this.monuments) {
      let [mx, my] = toScreen(m.x, m.z);
      const inside = mx > 14 && mx < s - 14 && my > 14 && my < s - 14;
      if (inside) {
        this.drawMonument(g, mx, my, 8);
        g.lineWidth = 3;
        g.strokeStyle = 'rgba(0,0,0,0.85)';
        g.strokeText(m.name, mx, my + 15);
        g.fillStyle = '#ffe2a0';
        g.fillText(m.name, mx, my + 15);
      } else {
        const cx = s / 2, cy = s * 0.62, dx = mx - cx, dy = my - cy;
        const t = Math.min((dx > 0 ? s - 11 - cx : cx - 11) / Math.max(Math.abs(dx), 1e-3), (dy > 0 ? s - 11 - cy : cy - 11) / Math.max(Math.abs(dy), 1e-3));
        g.globalAlpha = 0.7;
        this.drawMonument(g, cx + dx * t, cy + dy * t, 5.5);
        g.globalAlpha = 1;
      }
    }
    // Road crossings into the next map: a cyan gate on the seam; the one the edge guidance
    // points to stays on the rim with how far it is.
    this.updateGuide(x, z, rot);
    const gc = this.guide?.crossing ?? null;
    for (const c of this.crossings) {
      let [cx0, cy0] = toScreen(c.x, c.z);
      const inside = cx0 > 12 && cx0 < s - 12 && cy0 > 12 && cy0 < s - 12;
      if (!inside && c !== gc) continue;
      if (!inside) [cx0, cy0] = this.toRim(cx0, cy0, 13);
      this.drawGate(g, cx0, cy0, c === gc ? 8.5 : 6.5, rot, c.z > z ? 1 : -1);
      if (c === gc) this.drawTag(g, cx0, cy0, fmtDist(this.guide!.dist), '#3fd0c9', s);
    }
    // The waypoint: a star, pinned to the rim when it is off the radar, with how far it is.
    const t = this.routeTarget;
    const wp: Blip | null = t && this.layers.waypoint ? { x: t.x, z: t.z, color: COLORS.route, glyph: '★', pinned: true } : null;
    for (const b of wp ? [...this.blips, wp] : this.blips) {
      let [bx, by] = toScreen(b.x, b.z);
      const inside = bx > 10 && bx < s - 10 && by > 10 && by < s - 10;
      if (!inside) {
        if (!b.pinned) continue;
        const cx = s / 2, cy = s * 0.62, dx = bx - cx, dy = by - cy;
        const ex = (dx > 0 ? s - 12 - cx : cx - 12) / Math.max(Math.abs(dx), 1e-3);
        const ey = (dy > 0 ? s - 12 - cy : cy - 12) / Math.max(Math.abs(dy), 1e-3);
        const t = Math.min(ex, ey);
        bx = cx + (bx - cx) * t;
        by = cy + (by - cy) * t;
      }
      this.drawBlip(g, bx, by, b);
      if (b === wp) this.drawTag(g, bx, by, fmtDist(this.waypointDist()), COLORS.route, s);
    }
    for (const q of this.gangs) {
      let [bx, by] = toScreen(q.x, q.z);
      if (bx < 10 || bx > s - 10 || by < 10 || by > s - 10) {
        if (!q.hot) continue;
        bx = Math.min(s - 12, Math.max(12, bx));
        by = Math.min(s - 12, Math.max(12, by));
      }
      this.gangBlip.color = q.hot ? '#ff3b3b' : '#f4efe6';
      this.gangBlip.size = q.hot ? 9 + 1.5 * Math.sin(performance.now() / 110) : 8;
      this.drawBlip(g, bx, by, this.gangBlip);
    }
    // Other drivers in the room: their heading and name on the radar, or their initial pinned to the rim.
    if (this.layers.players) for (const d of this.remotes) {
      const [dx0, dy0] = toScreen(d.x, d.z);
      const inside = dx0 > 12 && dx0 < s - 12 && dy0 > 12 && dy0 < s - 12;
      if (inside) {
        this.drawArrow(g, dx0, dy0, Math.atan2(-Math.cos(d.yaw), -Math.sin(d.yaw)) + rot + Math.PI / 2, d.color, 7.5, true);
        g.font = '700 10px system-ui, sans-serif';
        g.lineWidth = 3;
        g.strokeStyle = 'rgba(0,0,0,0.85)';
        g.strokeText(d.name, dx0, dy0 - 14);
        g.fillStyle = d.color;
        g.fillText(d.name, dx0, dy0 - 14);
      } else {
        const cx = s / 2, cy = s * 0.62, ddx = dx0 - cx, ddy = dy0 - cy;
        const t = Math.min((ddx > 0 ? s - 12 - cx : cx - 12) / Math.max(Math.abs(ddx), 1e-3), (ddy > 0 ? s - 12 - cy : cy - 12) / Math.max(Math.abs(ddy), 1e-3));
        const ex = cx + ddx * t, ey = cy + ddy * t;
        g.fillStyle = d.color;
        g.beginPath();
        g.arc(ex, ey, 8, 0, Math.PI * 2);
        g.fill();
        // A white ring marks a driver (event blips have dark rims).
        g.lineWidth = 2;
        g.strokeStyle = '#fff';
        g.stroke();
        g.fillStyle = '#0b0d12';
        g.font = '800 10px system-ui, sans-serif';
        g.fillText(d.name.charAt(0).toUpperCase(), ex, ey + 0.5);
      }
    }
    // Player arrow (map rotates with the camera, so the arrow shows the car's heading relative to it).
    const carImgAngle = Math.atan2(-Math.cos(yaw), -Math.sin(yaw));
    this.drawArrow(g, s / 2, s * 0.62, carImgAngle + rot + Math.PI / 2, '#ffffff', 9, true);
    // North marker on the rim.
    // North (image up) after the map's rotation, pushed out to the panel edge.
    const nx = Math.sin(rot), ny = -Math.cos(rot);
    const nr = s / 2 - 12, nm = Math.max(Math.abs(nx), Math.abs(ny));
    const mx = s / 2 + (nx / nm) * nr, my = s / 2 + (ny / nm) * nr;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.beginPath();
    g.arc(mx, my, 9, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = 'bold 11px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', mx, my + 0.5);

    if (this.bigOpen) this.drawBig();
  }

  /** A radar point pushed out to the rim along the line from the car (radar px). */
  private toRim(x: number, y: number, m: number): [number, number] {
    const s = SIZE, cx = s / 2, cy = s * 0.62, dx = x - cx, dy = y - cy;
    const t = Math.min((dx > 0 ? s - m - cx : cx - m) / Math.max(Math.abs(dx), 1e-3), (dy > 0 ? s - m - cy : cy - m) / Math.max(Math.abs(dy), 1e-3));
    return [cx + dx * t, cy + dy * t];
  }

  /**
   * A distance tag beside a radar marker: a dark pill with a coloured edge, put on the side
   * facing the middle of the radar so it never hangs off the rim.
   */
  private drawTag(g: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, s: number) {
    g.font = '800 10.5px system-ui, sans-serif';
    const w = g.measureText(text).width + 12, h = 16;
    const below = y < s * 0.4;
    let tx = x - w / 2, ty = below ? y + 11 : y - 11 - h;
    tx = Math.max(4, Math.min(s - 4 - w, tx));
    ty = Math.max(4, Math.min(s - 4 - h, ty));
    g.fillStyle = 'rgba(8, 10, 14, 0.88)';
    g.beginPath();
    g.roundRect(tx, ty, w, h, 4);
    g.fill();
    g.fillStyle = color;
    g.fillRect(tx, ty + 3, 2.5, h - 6);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, tx + w / 2 + 1, ty + h / 2 + 0.5);
  }

  /**
   * A road crossing into the next map: a cyan roundel with a chevron pointing across the seam
   * (`dir` +1 = to the north, in map terms; `rot` turns it with the radar, 0 on the big map).
   */
  private drawGate(g: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number, dir: number) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = '#3fd0c9';
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = 'rgba(0,0,0,0.8)';
    g.stroke();
    g.save();
    g.translate(x, y);
    g.rotate(rot + (dir > 0 ? 0 : Math.PI));
    g.beginPath();
    for (const o of [-0.25, 0.3]) {
      g.moveTo(-r * 0.5, r * (o + 0.25));
      g.lineTo(0, r * (o - 0.25));
      g.lineTo(r * 0.5, r * (o + 0.25));
    }
    g.lineWidth = Math.max(1.4, r * 0.24);
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = '#0b0d12';
    g.stroke();
    g.restore();
  }

  private drawRoute(g: CanvasRenderingContext2D, w: number) {
    const r = this.route;
    if (!r || r.length < 4) return;
    g.beginPath();
    for (let i = 0; i < r.length; i += 2) {
      const x = this.px(r[i]), y = this.pz(r[i + 1]);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.lineWidth = w + 2;
    g.stroke();
    g.strokeStyle = COLORS.route;
    g.lineWidth = w;
    g.stroke();
  }

  private drawArrow(g: CanvasRenderingContext2D, x: number, y: number, angle: number, color: string, size: number, outline = false) {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.beginPath();
    g.moveTo(0, -size);
    g.lineTo(size * 0.72, size * 0.8);
    g.lineTo(0, size * 0.4);
    g.lineTo(-size * 0.72, size * 0.8);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    if (outline) {
      g.strokeStyle = 'rgba(0,0,0,0.7)';
      g.lineWidth = 1.5;
      g.stroke();
    }
    g.restore();
  }

  /** Monument icon: a gold disc with a domed gateway between two minarets. */
  private drawMonument(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = COLORS.monument;
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.stroke();
    const u = r / 8;
    g.fillStyle = '#3a2410';
    // Base and dome.
    g.fillRect(x - 4 * u, y + 0.5 * u, 8 * u, 3.5 * u);
    g.beginPath();
    g.arc(x, y + 0.5 * u, 3 * u, Math.PI, 0);
    g.fill();
    g.fillRect(x - 0.4 * u, y - 4.5 * u, 0.8 * u, 2.2 * u);
    // Minarets.
    g.fillRect(x - 5.6 * u, y - 3 * u, 1.3 * u, 7 * u);
    g.fillRect(x + 4.3 * u, y - 3 * u, 1.3 * u, 7 * u);
    // Arched doorway.
    g.fillStyle = COLORS.monument;
    g.beginPath();
    g.arc(x, y + 2.2 * u, 1.2 * u, Math.PI, 0);
    g.rect(x - 1.2 * u, y + 2.2 * u, 2.4 * u, 1.8 * u);
    g.fill();
  }

  private drawBlip(g: CanvasRenderingContext2D, x: number, y: number, b: Blip) {
    const r = b.size ?? 7;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = b.color;
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.stroke();
    if (b.glyph) {
      g.fillStyle = '#111';
      g.font = `bold ${Math.round(r * 1.3)}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(b.glyph, x, y + 0.5);
    }
  }

  /**
   * The place hovered in the travel list: rings pulsing on the ground, a pin that drops in,
   * its name and distance on a card above, and a dotted line from you to it.
   */
  private drawFocus(g: CanvasRenderingContext2D, toScreen: (x: number, z: number) => number[], px: number, py: number, now: number) {
    const f = this.focus!;
    const [x, y] = toScreen(f.x, f.z);
    const age = (now - f.t0) / 1000;
    // Dotted line from you.
    g.save();
    g.setLineDash([2, 7]);
    g.lineCap = 'round';
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.beginPath();
    g.moveTo(px, py);
    g.lineTo(x, y);
    g.stroke();
    g.restore();
    // Ground rings.
    for (let i = 0; i < 2; i++) {
      const p = ((age * 0.8 + i / 2) % 1);
      g.beginPath();
      g.ellipse(x, y, 10 + p * 34, (10 + p * 34) * 0.55, 0, 0, Math.PI * 2);
      g.lineWidth = 3 * (1 - p);
      g.strokeStyle = f.color;
      g.globalAlpha = 1 - p;
      g.stroke();
    }
    g.globalAlpha = 1;
    g.beginPath();
    g.ellipse(x, y, 7, 3.5, 0, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fill();
    // The pin drops in with a little bounce, then floats.
    const drop = Math.min(1, age / 0.35);
    const bounce = drop < 1 ? (1 - drop) * -46 : Math.sin(Math.min(1, (age - 0.35) / 0.25) * Math.PI) * -6 + Math.sin(now / 420) * 2;
    const top = y - 30 + bounce, R = 13;
    g.beginPath();
    g.arc(x, top, R, Math.PI * 0.82, Math.PI * 2.18);
    g.lineTo(x, y - 3 + Math.min(0, bounce));
    g.closePath();
    g.fillStyle = f.color;
    g.fill();
    g.lineWidth = 2.5;
    g.strokeStyle = '#fff';
    g.stroke();
    g.fillStyle = '#0b0d12';
    g.font = '900 14px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(f.glyph, x, top + 0.5);
    // Name card.
    const d = Math.hypot(f.x - this.player.x, f.z - this.player.z);
    const sub = `${fmtDist(d)} from you`;
    g.font = '900 italic 15px system-ui, sans-serif';
    const tw = g.measureText(f.title.toUpperCase()).width;
    g.font = '600 11px system-ui, sans-serif';
    const w = Math.max(tw, g.measureText(sub).width) + 24, h = 42;
    const cx = x - w / 2, cy = top - R - 12 - h;
    g.fillStyle = 'rgba(8, 10, 14, 0.92)';
    g.fillRect(cx, cy, w, h);
    g.fillStyle = f.color;
    g.fillRect(cx, cy, 4, h);
    g.beginPath();
    g.moveTo(x - 7, cy + h);
    g.lineTo(x + 7, cy + h);
    g.lineTo(x, cy + h + 7);
    g.closePath();
    g.fillStyle = 'rgba(8, 10, 14, 0.92)';
    g.fill();
    g.textAlign = 'left';
    g.fillStyle = '#fff';
    g.font = '900 italic 15px system-ui, sans-serif';
    g.fillText(f.title.toUpperCase(), cx + 14, cy + 15);
    g.fillStyle = '#aab3bd';
    g.font = '600 11px system-ui, sans-serif';
    g.fillText(sub, cx + 14, cy + 31);
    g.textAlign = 'center';
  }

  // --- Full-screen map ------------------------------------------------------------

  private resizeBig() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.bigCanvas.width = window.innerWidth * dpr;
    this.bigCanvas.height = window.innerHeight * dpr;
  }

  /** The big map's view for the screen ↔ map maths (CSS px, metres of the driven map). */
  private viewNow(scale = this.view.scale): View {
    return { cx: this.view.cx, cz: this.view.cz, k: SCALE * scale, w: window.innerWidth, h: window.innerHeight };
  }

  private bigToWorld(sx: number, sy: number) {
    const [x, z] = screenToWorld(this.viewNow(), sx, sy);
    return { x, z };
  }

  // --- The rest of Delhi on the big map ------------------------------------------

  /**
   * Fetches every map's manifest (where it is, its fast-travel spots and PIN codes), then one
   * map's world.json at a time, the driven map's first and then the nearest: its names and
   * stations are kept and its picture queued, to be drawn a slice at a time (see pump).
   */
  private async loadAtlas() {
    if (this.atlasStarted) return;
    this.atlasStarted = true;
    const got = await Promise.all(ZONES.map(async (d) => {
      try {
        const r = await fetch(`/maps/${d.id}/manifest.json`);
        return r.ok ? { d, m: (await r.json()) as AtlasManifest } : null;
      } catch {
        return null;
      }
    }));
    const zones: AtlasZone[] = [];
    for (const x of got) {
      if (!x || !Array.isArray(x.m.bounds) || typeof x.m.lat0 !== 'number' || typeof x.m.lon0 !== 'number') continue;
      zones.push({
        id: x.d.id, name: x.d.name, desc: x.d.desc, geo: geoOf(x.d.id, x.m),
        spawns: (x.m.spawns ?? []).map((s) => ({ name: s.name, x: s.x, z: s.z })),
        pins: (x.m.pins ?? []).map((p) => ({ pin: p.pin, area: p.area, x: p.x, z: p.z })),
        places: [], monuments: [], monumentAt: new Set(), stations: [], pic: null, warmed: 0,
        links: (x.m.links ?? []).filter((l) => l && typeof l.at === 'number' && Array.isArray(l.span)).map((l) => ({ zone: l.zone, side: l.side, at: l.at, span: l.span })),
        crossings: [],
      });
    }
    if (!zones.length) return;
    this.atlas = zones;
    void this.loadGapRoads();
    this.placed = null;
    if (this.bigOpen) this.renderLegend();
    const here = this.currentZone();
    const mid = (z: AtlasZone) => z.geo.lat0 + (z.geo.bounds[1] + z.geo.bounds[3]) / 2 / z.geo.mLat;
    const order = [...zones].sort((a, b) => (here ? Math.abs(mid(a) - mid(here)) - Math.abs(mid(b) - mid(here)) : 0));
    for (const z of order) {
      try {
        const r = await fetch(`/maps/${z.id}/world.json`);
        if (!r.ok) continue;
        const w = (await r.json()) as WorldJson;
        z.places = w.places ?? [];
        z.monuments = monumentsOf(z.places);
        z.monumentAt = new Set(z.monuments.map((m) => `${m.x},${m.z}`));
        z.stations = stationsOf(w);
        z.crossings = crossingsOfWorld(w, z.links);
        if (this.bigOpen) this.renderLegend();
        await new Promise<void>((done) => {
          const gen = (function* () {
            const pic = yield* picOf(w);
            return yield* Minimap.baseSteps(pic, OVERVIEW, true);
          })();
          this.job = { zone: z, gen, done };
          this.queueIdle();
        });
      } catch (e) {
        console.warn(`big map: ${z.id}`, e);
      }
    }
  }

  /** The main roads between the maps, for the stitched map (small; one fetch). */
  private async loadGapRoads() {
    try {
      const r = await fetch('/maps/delhi-roads.json');
      if (!r.ok) return;
      const j = (await r.json()) as { ways: [number, string, number[]][] };
      this.gapWays = j.ways.map(([rank, name, d]) => {
        const n = d.length / 2, lat = new Float64Array(n), lon = new Float64Array(n);
        let a = 0, o = 0;
        for (let i = 0; i < n; i++) {
          a += d[i * 2];
          o += d[i * 2 + 1];
          lat[i] = a / 1e5;
          lon[i] = o / 1e5;
        }
        return { rank, name, lat, lon };
      });
      this.gapPaths = null;
    } catch (e) {
      console.warn('big map: delhi roads', e);
    }
  }

  /** The gap roads as paths in the driven map's metres, by rank (rebuilt when that map changes). */
  private gapRoads(pl: NonNullable<Minimap['placed']>) {
    if (!this.gapWays || !pl.cur) return null;
    if (this.gapPaths?.key === pl.key) return this.gapPaths;
    const geo = pl.cur.z.geo;
    const byRank = new Map<number, Path2D>();
    const labels: { name: string; x: number; z: number }[] = [];
    const inside = (x: number, z: number) => pl.list.some((p) => x > p.bounds[0] && x < p.bounds[2] && z > p.bounds[1] && z < p.bounds[3]);
    for (const w of this.gapWays) {
      let path = byRank.get(w.rank);
      if (!path) byRank.set(w.rank, (path = new Path2D()));
      for (let i = 0; i < w.lat.length; i++) {
        const [x, z] = fromLatLon(geo, w.lat[i], w.lon[i]);
        if (i) path.lineTo(x, z);
        else path.moveTo(x, z);
      }
      // A label for each big named road, once, off the drivable maps.
      if (w.name && w.rank >= 3 && w.lat.length > 3 && !labels.some((l) => l.name === w.name)) {
        const m = w.lat.length >> 1;
        const [x, z] = fromLatLon(geo, w.lat[m], w.lon[m]);
        if (!inside(x, z)) labels.push({ name: w.name, x, z });
      }
    }
    const ranks = [...byRank].sort((a, b) => a[0] - b[0]).map(([rank, path]) => ({ rank, path }));
    return (this.gapPaths = { key: pl.key, ranks, labels });
  }

  /** Draws the queued picture for about `budgetMs`, then sends one finished tile to the GPU. */
  private pump(budgetMs: number) {
    const t0 = performance.now();
    while (this.job && performance.now() - t0 < budgetMs) {
      const r = this.job.gen.next();
      if (r.done) {
        const j = this.job;
        this.job = null;
        j.zone.pic = r.value;
        j.done();
      }
    }
    for (const z of this.atlas ?? []) {
      const p = z.pic;
      if (!p || z.warmed > p.tiles.length) continue;
      warmTile(z.warmed < p.tiles.length ? p.tiles[z.warmed].c : p.mini ?? p.tiles[0].c);
      z.warmed++;
      break;
    }
  }

  private busy() {
    return !!this.job || !!this.atlas?.some((z) => z.pic && z.warmed <= z.pic.tiles.length);
  }

  /** Keeps drawing in idle time while the big map is shut (it pumps a few ms a frame while open). */
  private queueIdle() {
    if (this.idleQueued) return;
    this.idleQueued = true;
    idle((budget) => {
      this.idleQueued = false;
      if (!this.bigOpen) this.pump(budget);
      if (this.busy()) this.queueIdle();
    });
  }

  /** The atlas entry of the map being driven (matched by its bounds). */
  private currentZone() {
    return this.atlas?.find((z) => Math.abs(z.geo.bounds[2] - this.maxX) < 2 && Math.abs(z.geo.bounds[3] - this.maxZ) < 2) ?? null;
  }

  /** Every map placed round the driven one (null until the manifests are in). */
  private syncPlaced() {
    const cur = this.currentZone();
    if (!this.atlas || !cur) return null;
    if (this.placed?.key === cur.id) return this.placed;
    const prev = this.placed?.cur?.z;
    if (prev && prev !== cur) {
      // The car crossed into the next map with the big map open: keep looking at the same spot.
      const T = zoneToZone(prev.geo, cur.geo);
      [this.view.cx, this.view.cz] = apply(T, this.view.cx, this.view.cz);
      if (this.glide) [this.glide.cx, this.glide.cz] = apply(T, this.glide.cx, this.glide.cz);
      this.focus = null;
    }
    const list: Placed[] = this.atlas.map((z) => {
      const T = zoneToZone(z.geo, cur.geo);
      return { z, T, bounds: boundsIn(T, z.geo.bounds), current: z === cur };
    });
    this.placed = {
      key: cur.id, list, cur: list.find((p) => p.current) ?? null, all: unionBounds(list.map((p) => p.bounds)),
      gaps: gaps(list.map((p) => ({ id: p.z.id, bounds: p.bounds }))),
    };
    return this.placed;
  }

  /** Another map (not the driven one) under a point of the driven map's coordinates. */
  private zoneUnder(x: number, z: number) {
    const pl = this.syncPlaced();
    if (!pl || (pl.cur && zoneAt([pl.cur], x, z))) return null;
    return zoneAt(pl.list.filter((p) => !p.current), x, z);
  }

  /** Where a PIN code is, in the driven map's coordinates (null if its map isn't in yet). */
  private pinAt(pin: string): { x: number; z: number } | null {
    const here = this.travel?.().pins.find((p) => p.pin === pin);
    if (here) return here;
    for (const p of this.syncPlaced()?.list ?? []) {
      const q = p.z.pins.find((c) => c.pin === pin);
      if (q) {
        const [x, z] = apply(p.T, q.x, q.z);
        return { x, z };
      }
    }
    return null;
  }

  /** The part of the screen the travel list leaves free: right of it on a wide screen, above it on a phone. */
  private freeArea() {
    const W = window.innerWidth, H = window.innerHeight;
    const panel = this.travelEl.getBoundingClientRect();
    if (panel.width > 0 && panel.height > H * 0.5) return { x: panel.right, y: 0, w: W - panel.right, h: H };
    if (panel.height > 0) return { x: 0, y: 40, w: W, h: Math.max(120, panel.top - 40) };
    return { x: 0, y: 0, w: W, h: H };
  }

  /** Glides the view (and zoom) so (x, z) sits in the middle of the free part of the screen. */
  private glideTo(x: number, z: number, scale = this.view.scale) {
    const W = window.innerWidth, H = window.innerHeight;
    const a = this.freeArea();
    const k = SCALE * scale;
    this.glide = { cx: x + (a.x + a.w / 2 - W / 2) / k, cz: z + (a.y + a.h / 2 - H / 2) / k, scale };
  }

  /** Zooms out to the whole of a map, outlined. */
  private focusZone(id: string) {
    this.hotZone = id;
    const p = this.syncPlaced()?.list.find((q) => q.z.id === id);
    if (!p) return;
    const a = this.freeArea();
    const f = fit(p.bounds, a.w, a.h, 40);
    this.glideTo(f.cx, f.cz, Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, f.k / SCALE)));
  }

  /** The view (centre, scale) that shows all of Delhi the game covers in the free part of the screen. */
  private fitAll() {
    const pl = this.syncPlaced();
    const W = window.innerWidth, H = window.innerHeight;
    const a = this.freeArea();
    const f = fit(pl?.all ?? this.graph.bounds, a.w, a.h, 40);
    const scale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, f.k / SCALE));
    const k = SCALE * scale;
    return { cx: f.cx + (a.x + a.w / 2 - W / 2) / k, cz: f.cz + (a.y + a.h / 2 - H / 2) / k, scale };
  }

  /** How far out the big map zooms: a little past all of Delhi. */
  private minScale() {
    return Math.max(MIN_ZOOM, this.fitAll().scale * 0.85);
  }

  /** Zooms out to all of Delhi the game covers. */
  private showAll() {
    const f = this.fitAll();
    this.zoomTo = null;
    this.glide = { cx: f.cx, cz: f.cz, scale: f.scale };
  }

  /** Zooms by `f` about the middle of the free part of the screen (the + and − buttons). */
  private zoomBy(f: number) {
    const a = this.freeArea();
    const scale = Math.max(this.minScale(), Math.min(MAX_ZOOM, (this.zoomTo?.scale ?? this.view.scale) * f));
    if (f < 1 && scale <= this.fitAll().scale * 1.2) return this.showAll();
    this.glide = null;
    this.zoomTo = { scale, sx: a.x + a.w / 2, sy: a.y + a.h / 2 };
  }

  /**
   * "Fast travel there?" for a place no road reaches from here (a map not joined to this one, or
   * the unmapped Delhi between): the fast-travel spot of `zone` nearest the point (x, z), shown
   * at screen point (sx, sy).
   */
  private askTravel(zone: string, x: number, z: number, sx: number, sy: number, why: string) {
    const pl = this.syncPlaced();
    const p = pl?.list.find((q) => q.z.id === zone);
    if (!p) return;
    let best = 0, bd = Infinity;
    p.z.spawns.forEach((sp, i) => {
      const [ax, az] = apply(p.T, sp.x, sp.z);
      const d = Math.hypot(ax - x, az - z);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    const spot = p.z.spawns[best];
    if (!spot) return;
    // Mark the spot (no glide: the card stays by the click).
    const [ax, az] = apply(p.T, spot.x, spot.z);
    this.focus = { x: ax, z: az, title: spot.name, sub: `Fast travel · ${zoneShort(zone)}`, color: '#3fd0c9', glyph: '»', t0: performance.now() };
    const el = this.askEl;
    el.replaceChildren();
    const b = (text: string, cls: string, fn: () => void) => {
      const btn = Object.assign(document.createElement('button'), { type: 'button', textContent: text, className: cls });
      btn.onclick = fn;
      return btn;
    };
    const go = () => {
      this.hideAsk();
      if (p.current) {
        this.toggleBig();
        this.onTravel(best);
      } else this.onZoneSpot(zone, best);
    };
    const row = Object.assign(document.createElement('div'), { className: 'ask-row' });
    row.append(b(`Fast travel ›`, 'yes', go), b('Cancel', 'no', () => this.hideAsk()));
    el.append(
      Object.assign(document.createElement('b'), { textContent: p.z.name }),
      Object.assign(document.createElement('p'), { textContent: `${why} Fast travel to ${spot.name}?${p.current ? '' : ' (loads the map)'}` }),
      row,
    );
    const W = window.innerWidth, H = window.innerHeight;
    const ex = Math.max(12, Math.min(W - 292, sx + 18)), ey = Math.max(60, Math.min(H - 200, sy - 40));
    el.style.transform = `translate(${Math.round(ex)}px, ${Math.round(ey)}px)`;
    el.classList.add('show');
    (row.firstElementChild as HTMLButtonElement).focus({ preventScroll: true });
  }

  private hideAsk() {
    if (!this.askEl.classList.contains('show')) return;
    this.askEl.classList.remove('show');
    if (this.askEl.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.unfocus();
  }

  /**
   * Marks a place from the travel list on the map (a dropping pin with its name and distance)
   * and glides the view so it sits in the middle of the uncovered part of the screen.
   */
  private focusOn(x: number, z: number, title: string, sub: string, color: string, glyph: string) {
    if (this.focus?.x !== x || this.focus?.z !== z) this.focus = { x, z, title, sub, color, glyph, t0: performance.now() };
    // Far out (all of Delhi), come in enough to see the spot's streets.
    this.glideTo(x, z, Math.max(this.view.scale, 0.3));
  }

  private unfocus() {
    this.focus = null;
    this.hotZone = null;
  }

  /** The fast-travel list: hovering a spot marks it on the map, clicking goes there. */
  private renderTravel() {
    const t = this.travel?.();
    this.travelEl.replaceChildren();
    this.pinEl = null;
    if (!t) return;
    const head = (text: string) => Object.assign(document.createElement('div'), { className: 'bt-head', textContent: text });
    const btn = (label: string, title: string, go: () => void, hover?: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.onclick = go;
      if (hover) {
        b.onmouseenter = b.onfocus = hover;
        b.onmouseleave = b.onblur = () => this.unfocus();
      }
      return b;
    };
    // Drivers in your online room: travel to one (hover centres the map on them).
    if (this.remotes.length) {
      const code = this.roomLabel();
      this.travelEl.append(head(code ? `Drivers in room ${code}` : 'Drivers in your room'));
      for (const d of [...this.remotes].sort((a, b) => Math.hypot(a.x - this.player.x, a.z - this.player.z) - Math.hypot(b.x - this.player.x, b.z - this.player.z))) {
        const b = btn('', `Travel to ${d.name}`, () => {
          this.toggleBig();
          this.onPlayer(d.id);
        }, () => this.focusOn(d.x, d.z, d.name, `Driver in your room · click to travel to them`, d.color, d.name.charAt(0).toUpperCase()));
        b.className = 'bt-driver';
        b.style.setProperty('--c', d.color);
        b.append(Object.assign(document.createElement('i'), { textContent: d.name.charAt(0).toUpperCase() }), Object.assign(document.createElement('span'), { textContent: d.name }), Object.assign(document.createElement('em'), { textContent: fmtDist(Math.hypot(d.x - this.player.x, d.z - this.player.z)) }));
        this.travelEl.append(b);
      }
    }
    // By PIN code: any part of Delhi the game covers.
    this.travelEl.append(this.pinBox(t.pins));
    this.travelEl.append(head(`Fast travel · ${t.here}`));
    t.spots.forEach((sp, i) => {
      const b = btn(sp.name, `Travel to ${sp.name}`, () => {
        this.toggleBig();
        this.onTravel(i);
      }, () => this.focusOn(sp.x, sp.z, sp.name, 'Fast travel · click to go', '#3fd0c9', '»'));
      // Where the arrows and the D-pad start.
      if (!i) b.dataset.autofocus = '';
      this.travelEl.append(b);
    });
    if (t.zones.length) this.travelEl.append(head('Other parts of Delhi'));
    for (const z of t.zones) {
      const b = btn('', `${z.desc}\nClick to drive there (loads the map)`, () => this.onZone(z.id), () => this.focusZone(z.id));
      b.className = 'bt-zone';
      b.append(Object.assign(document.createElement('span'), { textContent: z.name }), Object.assign(document.createElement('em'), { textContent: 'Go ›' }));
      this.travelEl.append(b);
    }
  }

  /**
   * The PIN code box: digits only, suggestions as you type (this map's first; arrow keys pick),
   * and it goes by itself once six digits name a PIN the game has. Enter goes to the picked one.
   */
  private pinBox(herePins: { pin: string }[]) {
    const wrap = Object.assign(document.createElement('div'), { className: 'bt-pinbox' });
    const form = Object.assign(document.createElement('form'), { className: 'bt-pin' });
    const input = Object.assign(document.createElement('input'), {
      type: 'text', placeholder: 'Go to a PIN code', inputMode: 'numeric', autocomplete: 'off', spellcheck: false, enterKeyHint: 'go',
    });
    input.setAttribute('aria-label', 'PIN code, 6 digits');
    input.setAttribute('pattern', '[0-9]*');
    const go = Object.assign(document.createElement('button'), { type: 'submit', textContent: 'Go' });
    form.append(input, go);
    const msg = Object.assign(document.createElement('div'), { className: 'bt-pin-msg' });
    msg.setAttribute('aria-live', 'polite');
    const list = Object.assign(document.createElement('div'), { className: 'bt-pins' });
    wrap.append(form, msg, list);
    const here = new Set(herePins.map((p) => p.pin));
    const hereZone = PINCODES.find((p) => here.has(p.pin))?.zone ?? '';
    let rows: { p: PinCode; el: HTMLButtonElement }[] = [];
    let sel = -1;
    let timer = 0;
    const say = (text: string, kind = '') => {
      msg.textContent = text;
      msg.className = `bt-pin-msg${kind ? ` ${kind}` : ''}`;
    };
    const travel = (p: PinCode) => {
      clearTimeout(timer);
      input.value = p.pin;
      say(here.has(p.pin) ? `Going to ${p.area}…` : `Going to ${p.area} · loading ${zoneShort(p.zone)}…`, 'ok');
      this.onPin(p.pin);
    };
    const show = (p: PinCode) => {
      const at = this.pinAt(p.pin);
      if (at) this.focusOn(at.x, at.z, p.area, `PIN ${p.pin}${here.has(p.pin) ? '' : ` · ${zoneShort(p.zone)}`}`, '#e8453c', '⌖');
    };
    const mark = (i: number) => {
      sel = i;
      rows.forEach((r, j) => r.el.classList.toggle('sel', j === i));
      const r = rows[i];
      if (r) {
        r.el.scrollIntoView({ block: 'nearest' });
        show(r.p);
      }
    };
    /** Rebuilds the suggestions for what is typed; returns the PIN if all six digits name one. */
    const refresh = () => {
      const typed = normalPin(input.value);
      // Empty and not being typed in: just the box, so the places below stay in view.
      const sugg = typed || document.activeElement === input ? pinSuggestions(typed, hereZone) : [];
      rows = sugg.map((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `bt-pinrow${here.has(p.pin) ? ' here' : ''}`;
        b.title = here.has(p.pin) ? `Travel to ${p.area}` : `Travel to ${p.area} (loads ${zoneShort(p.zone)})`;
        const code = document.createElement('b');
        code.append(Object.assign(document.createElement('u'), { textContent: p.pin.slice(0, typed.length) }), p.pin.slice(typed.length));
        b.append(code, Object.assign(document.createElement('span'), { textContent: p.area }), Object.assign(document.createElement('em'), { textContent: here.has(p.pin) ? 'Here' : zoneShort(p.zone).replace(/^Central Delhi$/, 'Central') }));
        b.onclick = () => travel(p);
        // (Pressing a row must not blur the box: that would take the list away under the pointer.)
        b.onpointerdown = b.onmousedown = (e) => e.preventDefault();
        b.onmouseenter = () => show(p);
        b.onmouseleave = () => this.unfocus();
        // Keys on a row (after Tab-ing out of the box) stay off the game.
        b.onkeydown = (e) => e.key !== 'Tab' && e.key !== 'Escape' && e.stopPropagation();
        return { p, el: b };
      });
      list.replaceChildren(...rows.map((r) => r.el));
      sel = -1;
      const exact = findPin(typed);
      say(typed && (typed.length === 6 ? !exact : !sugg.length) ? pinProblem(typed) ?? '' : '', 'bad');
      if (exact || (typed && sugg.length === 1)) mark(rows.findIndex((r) => r.p === (exact ?? sugg[0])));
      return exact;
    };
    const submit = () => {
      const typed = normalPin(input.value);
      const p = rows[sel]?.p ?? findPin(typed) ?? (typed && rows.length === 1 ? rows[0].p : null);
      if (p) return travel(p);
      say(pinProblem(typed) ?? '', 'bad');
      input.classList.remove('shake');
      void input.offsetWidth;
      input.classList.add('shake');
    };
    input.oninput = () => {
      const v = normalPin(input.value);
      if (input.value !== v) input.value = v;
      clearTimeout(timer);
      const exact = refresh();
      // Six digits the game knows: go by itself, after a beat (so you see where).
      if (exact) {
        say(`${exact.pin} · ${exact.area}${here.has(exact.pin) ? '' : ` · ${zoneShort(exact.zone)}`}`, 'ok');
        timer = window.setTimeout(() => this.bigOpen && input.isConnected && normalPin(input.value) === exact.pin && travel(exact), 500);
      }
    };
    input.onkeydown = (e) => {
      // The box keeps its keys: typing mustn't drive the car or work the menus.
      e.stopPropagation();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = rows.length;
        if (n) mark(sel < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        clearTimeout(timer);
        if (input.value) {
          input.value = '';
          refresh();
        } else input.blur();
      } else if (e.key === 'Tab') {
        // Tab is "back" on the big map, as everywhere else on it.
        e.preventDefault();
        clearTimeout(timer);
        if (this.bigOpen) this.toggleBig();
      } else if (e.key.length === 1 && !/[0-9]/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
    };
    input.onkeyup = (e) => e.stopPropagation();
    input.onfocus = refresh;
    // Leaving the box for one of its rows keeps them up; leaving the lot puts them away.
    wrap.addEventListener('focusout', (e) => {
      if (!input.value && !wrap.contains(e.relatedTarget as Node | null)) refresh();
    });
    form.onsubmit = (e) => {
      e.preventDefault();
      submit();
    };
    this.pinEl = input;
    refresh();
    return wrap;
  }

  /** Legend: each layer with its icon and count; click to show or hide it. */
  private renderLegend() {
    const t = this.travel?.();
    const others = this.atlas?.filter((z) => z !== this.currentZone()) ?? [];
    const sum = (f: (z: AtlasZone) => number) => others.reduce((n, z) => n + f(z), 0);
    const count: Partial<Record<LayerKey, number>> = {
      event: this.blips.filter((b) => b.kind !== 'checkpoint').length,
      checkpoint: this.checkpoints.length,
      travel: (t?.spots.length ?? 0) + sum((z) => z.spawns.length),
      pin: (t?.pins.length ?? 0) + sum((z) => z.pins.length),
      metro: this.stations.length + sum((z) => z.stations.length),
      trains: this.trains.length,
      ramps: this.ramps.length,
      landmark: this.monuments.length + sum((z) => z.monuments.length),
      places: this.graph.places.length + sum((z) => z.places.length),
      players: this.remotes.length,
      waypoint: this.routeTarget ? 1 : 0,
    };
    // The title folds the legend away (folded by default on small screens).
    const folded = (localStorage.getItem('carwala.legendFolded') ?? String(window.innerWidth < 1000)) === 'true';
    this.legendEl.classList.toggle('folded', folded);
    const title = Object.assign(document.createElement('button'), { className: 'bl-title', textContent: folded ? 'Legend ▸' : 'Legend ▾', title: folded ? 'Show the legend' : 'Hide the legend' });
    title.onclick = () => {
      localStorage.setItem('carwala.legendFolded', String(!folded));
      this.renderLegend();
    };
    this.legendEl.replaceChildren(title);
    if (folded) return;
    for (const l of LAYERS) {
      if (l.key !== 'you' && l.key !== 'waypoint' && !count[l.key]) continue;
      const row = document.createElement('button');
      row.className = 'bl-row' + (this.layers[l.key] ? '' : ' off');
      row.innerHTML = `<i style="--c:${l.color}">${l.glyph}</i><span>${l.label}</span>${count[l.key] ? `<em>${count[l.key]}</em>` : ''}`;
      row.title = this.layers[l.key] ? `Hide ${l.label.toLowerCase()}` : `Show ${l.label.toLowerCase()}`;
      row.onclick = () => {
        this.layers[l.key] = !this.layers[l.key];
        localStorage.setItem('carwala.mapLayers', JSON.stringify(this.layers));
        this.renderLegend();
      };
      this.legendEl.append(row);
    }
  }

  /**
   * A click on the map itself: a waypoint on this map or any map joined to it by road (the GPS
   * routes across the seams); elsewhere, the offer to fast travel there.
   */
  private clickMap(sx: number, sy: number) {
    const p = this.bigToWorld(sx, sy);
    if (this.inMap(p.x, p.z) || !this.atlas) return this.onWaypoint(p);
    const id = this.zoneIdAt(p.x, p.z);
    if (id && this.roadTo(id).length) return this.onWaypoint(p);
    if (id) return this.askTravel(id, p.x, p.z, sx, sy, 'No road joins it to this map yet.');
    // Off the maps: the nearest map.
    const pl = this.syncPlaced();
    let best: Placed | null = null, bd = Infinity;
    for (const q of pl?.list ?? []) {
      const b = q.bounds;
      const d = Math.hypot(Math.max(0, b[0] - p.x, p.x - b[2]), Math.max(0, b[1] - p.z, p.z - b[3]));
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    if (best) this.askTravel(best.z.id, p.x, p.z, sx, sy, "This part of Delhi isn't drivable yet.");
  }

  private bindBigMap() {
    let drag: { x: number; y: number; moved: boolean } | null = null;
    // Fingers down, by pointer id: one drags, two pinch.
    const down = new Map<number, { x: number; y: number }>();
    this.bigCanvas.addEventListener('pointerdown', (e) => {
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (down.size > 1) {
        if (drag) drag.moved = true;
        this.bigCanvas.setPointerCapture(e.pointerId);
        return;
      }
      drag = { x: e.clientX, y: e.clientY, moved: false };
      this.bigCanvas.setPointerCapture(e.pointerId);
      // A click on the map takes the keyboard back from the PIN box (Tab closes the map again).
      if (this.big.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    });
    this.bigCanvas.addEventListener('pointermove', (e) => {
      this.hover = { x: e.clientX, y: e.clientY };
      const mine = down.get(e.pointerId);
      if (mine && down.size === 2) {
        const other = [...down].find(([id]) => id !== e.pointerId)![1];
        const was = Math.hypot(mine.x - other.x, mine.y - other.y), now = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        const mx = (e.clientX - mine.x) / 2, my = (e.clientY - mine.y) / 2;
        mine.x = e.clientX;
        mine.y = e.clientY;
        this.glide = this.zoomTo = null;
        const sx = (mine.x + other.x) / 2, sy = (mine.y + other.y) / 2;
        const at = this.bigToWorld(sx - mx, sy - my);
        this.view.scale = Math.max(this.minScale(), Math.min(MAX_ZOOM, (this.view.scale * now) / Math.max(20, was)));
        // The spot between the fingers stays between them.
        const to = this.bigToWorld(sx, sy);
        this.view.cx += at.x - to.x;
        this.view.cz += at.z - to.z;
        if (drag) (drag.x = sx), (drag.y = sy);
        return;
      }
      if (mine) (mine.x = e.clientX), (mine.y = e.clientY);
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      this.glide = null;
      // Panning moves the view centre opposite to the drag (image x grows to the east = −world x).
      this.view.cx += dx / this.view.scale / SCALE;
      this.view.cz += dy / this.view.scale / SCALE;
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    this.bigCanvas.addEventListener('pointercancel', (e) => {
      down.delete(e.pointerId);
      drag = null;
    });
    this.bigCanvas.addEventListener('pointerup', (e) => {
      down.delete(e.pointerId);
      // One finger of two lifted: the other goes on dragging from where it is.
      const left = [...down.values()][0];
      if (left) return void (drag = { ...left, moved: true });
      if (drag && !drag.moved && e.button === 0) {
        // A clickable marker (a travel spot, a PIN, another driver) wins over setting a waypoint.
        const hit = pickHit(this.hits.filter((t) => t.act), e.clientX, e.clientY);
        const asking = this.askEl.classList.contains('show');
        this.hideAsk();
        if (hit) hit.act!();
        else if (!asking) this.clickMap(e.clientX, e.clientY);
      }
      drag = null;
    });
    this.bigCanvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.hideAsk();
      this.onWaypoint(null);
    });
    // Arrows walk the places and buttons; Enter or Space on one presses it, and only that (the
    // game would also read Enter as "start the event here" once the map has closed).
    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (!this.bigOpen || !this.big.contains(t) || !t.matches('button')) return;
      if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') e.stopPropagation();
    }, true);
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (this.bigOpen) arrowNav(e, this.askEl.classList.contains('show') ? this.askEl : this.big);
    });
    // Escape shuts the "fast travel there?" card before anything else sees it.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.bigOpen || !this.askEl.classList.contains('show')) return;
      e.preventDefault();
      e.stopPropagation();
      this.hideAsk();
    }, true);
    this.bigCanvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.glide = null;
      this.hideAsk();
      // Zoom about the pointer, so the place under it stays put (eased: see drawBig). Trackpads
      // send many small steps, a mouse wheel a few big ones: both end up at the same rate.
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      const from = this.zoomTo?.scale ?? this.view.scale;
      const scale = Math.max(this.minScale(), Math.min(MAX_ZOOM, from * Math.exp(-Math.max(-300, Math.min(300, dy)) * 0.0022)));
      this.zoomTo = { scale, sx: e.clientX, sy: e.clientY };
    }, { passive: false });
    this.bigCanvas.addEventListener('pointerleave', () => (this.hover = null));
    window.addEventListener('resize', () => this.bigOpen && this.resizeBig());
  }

  /** A map's bounds (driven map's metres) as a screen rect [left, top, width, height]. */
  private static rect(b: [number, number, number, number], S: (x: number, z: number) => [number, number], k: number) {
    const [l, t] = S(b[2], b[3]);
    return [l, t, (b[2] - b[0]) * k, (b[3] - b[1]) * k] as const;
  }

  /** The driven map's full picture, only the tiles on screen. */
  private drawDetail(g: CanvasRenderingContext2D, S: (x: number, z: number) => [number, number], k: number, W: number, H: number) {
    const [l, t] = S(this.maxX, this.maxZ);
    const f = k / SCALE;
    g.save();
    g.translate(l, t);
    g.scale(f, f);
    drawBase(g, this.base, -l / f, -t / f, W / f, H / f);
    g.restore();
  }

  /** One map's picture: full detail for the driven map close in, else its overview (or the mini one far out). */
  private drawZonePic(g: CanvasRenderingContext2D, p: Placed, S: (x: number, z: number) => [number, number], k: number, W: number, H: number) {
    const [l, t, w, h] = Minimap.rect(p.bounds, S, k);
    if (l > W || t > H || l + w < 0 || t + h < 0) return;
    const pic = p.z.pic;
    if (p.current && (k >= DETAIL_K || !pic)) return this.drawDetail(g, S, k, W, H);
    if (!pic) {
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.font = '700 italic 13px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('Loading map…', Math.max(80, Math.min(W - 80, l + w / 2)), Math.max(40, Math.min(H - 40, t + h / 2)));
      return;
    }
    if (k < MINI_K && pic.mini) {
      g.drawImage(pic.mini, l, t, w, h);
      return;
    }
    const fx = w / pic.width, fy = h / pic.height;
    g.save();
    g.translate(l, t);
    g.scale(fx, fy);
    drawBase(g, pic, -l / fx, -t / fy, W / fx, H / fy);
    g.restore();
  }

  private drawBig() {
    const g = this.bigG;
    const dpr = this.bigCanvas.width / window.innerWidth;
    const W = this.bigCanvas.width / dpr, H = this.bigCanvas.height / dpr;
    const v = this.view, L = this.layers;
    const hits: typeof this.hits = [];
    const now = performance.now();
    const dt = Math.min(0.1, (now - (this.lastBig || now)) / 1000);
    this.lastBig = now;
    // The other maps' pictures: a few ms a frame while the map is open.
    this.pump(this.job ? 3 : 0);
    const placed = this.syncPlaced();
    const list = placed?.list ?? null;
    // Glide towards a hovered place (eased, about a third of a second), zooming on the way.
    if (this.glide) {
      const e = 1 - Math.exp(-dt * 9);
      v.cx += (this.glide.cx - v.cx) * e;
      v.cz += (this.glide.cz - v.cz) * e;
      if (this.glide.scale) v.scale *= Math.pow(this.glide.scale / v.scale, e);
      if (Math.hypot(this.glide.cx - v.cx, this.glide.cz - v.cz) < 0.5 && (!this.glide.scale || Math.abs(Math.log(this.glide.scale / v.scale)) < 0.005)) {
        if (this.glide.scale) v.scale = this.glide.scale;
        this.glide = null;
      }
    }
    // Wheel zoom eases to its target about the pointer. Zooming out, the view drifts to the
    // middle of Delhi on the way, so all the way out is always the whole city, centred.
    if (this.zoomTo) {
      const z = this.zoomTo;
      const e = 1 - Math.exp(-dt * 12);
      const ns = v.scale * Math.pow(z.scale / v.scale, e);
      let c = zoomAbout(this.viewNow(), z.sx, z.sy, SCALE * ns);
      if (z.scale < v.scale) {
        const fa = this.fitAll();
        const t = Math.max(0, Math.min(1, Math.log(ns / fa.scale) / Math.log(3)));
        const w = (1 - t) * (1 - t) * e * 3;
        c = { cx: c.cx + (fa.cx - c.cx) * Math.min(1, w), cz: c.cz + (fa.cz - c.cz) * Math.min(1, w) };
      }
      v.cx = c.cx;
      v.cz = c.cz;
      v.scale = ns;
      if (Math.abs(Math.log(z.scale / ns)) < 0.004) {
        v.scale = z.scale;
        this.zoomTo = null;
      }
    }
    const k = SCALE * v.scale;
    // Some land always stays on screen.
    const all = placed?.all ?? this.graph.bounds;
    v.cx = Math.max(all[0] - W / 2 / k, Math.min(all[2] + W / 2 / k, v.cx));
    v.cz = Math.max(all[1] - H / 2 / k, Math.min(all[3] + H / 2 / k, v.cz));
    const vw: View = { cx: v.cx, cz: v.cz, k, w: W, h: H };
    const S = (x: number, z: number) => worldToScreen(vw, x, z);
    const off = (x: number, y: number, m = 60) => x < -m || x > W + m || y < -m || y > H + m;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The sea around the maps: deep blue with faint swell lines that pan with the map.
    if (!this.sea) {
      const c = document.createElement('canvas');
      c.width = c.height = 48;
      const sg = c.getContext('2d')!;
      sg.fillStyle = '#0f2b45';
      sg.fillRect(0, 0, 48, 48);
      sg.strokeStyle = 'rgba(120, 180, 230, 0.07)';
      sg.lineWidth = 1.2;
      sg.beginPath();
      for (const y of [12, 36]) {
        sg.moveTo(0, y);
        sg.bezierCurveTo(12, y - 4, 24, y + 4, 48, y);
      }
      sg.stroke();
      this.sea = g.createPattern(c, 'repeat');
    }
    const [ox0, oy0] = S(this.maxX, this.maxZ);
    this.sea?.setTransform(new DOMMatrix([1, 0, 0, 1, ox0, oy0]));
    g.fillStyle = this.sea ?? '#0f2b45';
    g.fillRect(0, 0, W, H);
    // The rest of Delhi round and between the maps: muted ground with its real main roads (from
    // OpenStreetMap), so the maps read as one city. Not drivable: the maps sit raised on it.
    if (placed) {
      const pad = 600;
      const [l, t, w, h] = Minimap.rect([placed.all[0] - pad, placed.all[1] - pad, placed.all[2] + pad, placed.all[3] + pad], S, k);
      g.save();
      g.shadowColor = 'rgba(0, 0, 0, 0.55)';
      g.shadowBlur = 50;
      g.fillStyle = '#1f2326';
      g.fillRect(l, t, w, h);
      g.restore();
      if (!this.hatch) {
        const c = document.createElement('canvas');
        c.width = c.height = 14;
        const hg = c.getContext('2d')!;
        hg.strokeStyle = 'rgba(255, 255, 255, 0.035)';
        hg.lineWidth = 2;
        hg.beginPath();
        hg.moveTo(-2, 16);
        hg.lineTo(16, -2);
        hg.stroke();
        this.hatch = g.createPattern(c, 'repeat');
      }
      if (this.hatch) {
        this.hatch.setTransform(new DOMMatrix([1, 0, 0, 1, ox0, oy0]));
        g.fillStyle = this.hatch;
        g.fillRect(l, t, w, h);
      }
      const gr = this.gapRoads(placed);
      if (gr) {
        g.save();
        g.setTransform(-k * dpr, 0, 0, -k * dpr, dpr * (W / 2 + v.cx * k), dpr * (H / 2 + v.cz * k));
        g.lineCap = g.lineJoin = 'round';
        for (const { rank, path } of gr.ranks) {
          if (rank < 2 && k < 0.1) continue;
          if (rank < 0) {
            g.setLineDash([7 / k, 5 / k]);
            g.strokeStyle = '#5a5249';
            g.lineWidth = 2 / k;
          } else {
            g.setLineDash([]);
            g.strokeStyle = rank >= 4 ? '#737b82' : rank >= 2 ? '#5d646a' : '#4c5257';
            g.lineWidth = Math.max([0.8, 1, 1.3, 1.7, 2.3, 3][rank] / k, [5, 6, 8, 11, 14, 18][rank]);
          }
          g.stroke(path);
        }
        g.restore();
      }
    }
    // The land sits on the sea with a soft shadow, like a printed atlas page: every map of Delhi
    // in its true place, the one being driven outlined.
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.6)';
    g.shadowBlur = 40;
    g.fillStyle = '#2c3033';
    for (const b of list ? list.map((p) => p.bounds) : [this.graph.bounds]) {
      const [l, t, w, h] = Minimap.rect(b, S, k);
      if (!off(l + w / 2, t + h / 2, Math.max(w, h))) g.fillRect(l, t, w, h);
    }
    g.restore();
    g.imageSmoothingEnabled = true;
    if (list) {
      for (const p of list) this.drawZonePic(g, p, S, k, W, H);
      for (const p of list) {
        const [l, t, w, h] = Minimap.rect(p.bounds, S, k);
        if (!p.current) {
          // Maps you can drive on to stay bright; those only fast travel reaches are dimmer.
          g.fillStyle = this.roadTo(p.z.id).length ? 'rgba(6, 12, 22, 0.14)' : 'rgba(6, 12, 22, 0.34)';
          g.fillRect(l, t, w, h);
        }
        const hot = this.hotZone === p.z.id || this.hoverZone === p.z.id;
        g.lineWidth = p.current || hot ? 2 : 1;
        g.strokeStyle = hot ? '#ffffff' : p.current ? 'rgba(63, 208, 201, 0.9)' : 'rgba(255, 255, 255, 0.22)';
        g.strokeRect(l, t, w, h);
      }
    } else this.drawDetail(g, S, k, W, H);
    // A cool blue wash, the survey grid (every 250 m) and a vignette give it the pause-map look.
    g.fillStyle = 'rgba(30, 70, 120, 0.2)';
    g.fillRect(0, 0, W, H);
    const step = 250 * k;
    if (step > 30) {
      g.strokeStyle = 'rgba(160, 200, 255, 0.07)';
      g.lineWidth = 1;
      const [ox, oy] = S(0, 0);
      g.beginPath();
      for (let x = ((ox % step) + step) % step; x < W; x += step) { g.moveTo(x, 0); g.lineTo(x, H); }
      for (let y = ((oy % step) + step) % step; y < H; y += step) { g.moveTo(0, y); g.lineTo(W, y); }
      g.stroke();
    }
    // The unmapped stretches between maps (Lodhi Road to Hauz Khas): a dashed line and how far.
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const gp of placed?.gaps ?? []) {
      const [x, y0] = S(gp.x, gp.z1), [, y1] = S(gp.x, gp.z0);
      if (x < -100 || x > W + 100 || y1 < 0 || y0 > H) continue;
      g.setLineDash([6, 6]);
      g.strokeStyle = 'rgba(200, 220, 255, 0.4)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x, y0);
      g.lineTo(x, y1);
      g.stroke();
      g.setLineDash([]);
      if (y1 - y0 > 34) {
        // The far side of the gap from here is reached by fast travel.
        const to = this.roadTo(gp.south).length ? gp.north : gp.south;
        const label = `NOT DRIVABLE YET · ${fmtDist(gp.width)}`, sub = `Fast travel to ${zoneShort(to)} ›`;
        g.font = '800 italic 11px system-ui, sans-serif';
        const w = Math.max(g.measureText(label).width, g.measureText(sub).width) + 22;
        const y = Math.max(y0 + 20, Math.min(y1 - 20, (y0 + y1) / 2));
        g.fillStyle = 'rgba(4, 8, 14, 0.88)';
        g.fillRect(x - w / 2, y - 17, w, 34);
        g.fillStyle = '#3fd0c9';
        g.fillRect(x - w / 2, y - 17, 3, 34);
        g.fillStyle = '#9fb3c8';
        g.fillText(label, x, y - 6);
        g.fillStyle = '#3fd0c9';
        g.fillText(sub, x, y + 8);
        hits.push({ x, y, r: Math.min(w / 2, 70), title: 'Not drivable yet', sub: `No road joins these maps in the game · click to fast travel to ${zoneShort(to)}`, act: () => this.askTravel(to, gp.x, (gp.z0 + gp.z1) / 2, x, y, `${zoneShort(to)} isn't joined by road yet.`) });
      }
    }
    // Names of the big roads off the maps, muted like the roads.
    const gr = placed && this.gapPaths?.key === placed.key ? this.gapPaths : null;
    if (gr && L.places && k >= 0.12) {
      g.font = 'italic 600 11px system-ui, sans-serif';
      for (const lb of gr.labels) {
        const [x, y] = S(lb.x, lb.z);
        if (off(x, y, 100)) continue;
        g.lineWidth = 3;
        g.strokeStyle = 'rgba(0,0,0,0.6)';
        g.strokeText(lb.name, x, y);
        g.fillStyle = 'rgba(190, 200, 210, 0.6)';
        g.fillText(lb.name, x, y);
      }
    }
    // Seams: where joined maps meet (a cyan line), and the roads that carry on across them.
    if (list) {
      const seen: { x: number; z: number }[] = [];
      const guided = this.guide?.crossing ?? null;
      for (const p of list) {
        const links = p.current ? this.links : p.z.links;
        const crossings = p.current ? this.crossings : p.z.crossings;
        g.strokeStyle = 'rgba(63, 208, 201, 0.55)';
        g.lineWidth = 2;
        for (const l of links) {
          const [a0, b0] = S(...apply(p.T, l.span[0], l.at)), [a1, b1] = S(...apply(p.T, l.span[1], l.at));
          g.beginPath();
          g.moveTo(a0, b0);
          g.lineTo(a1, b1);
          g.stroke();
        }
        if (k < 0.1) continue;
        for (const c of crossings) {
          const [cx, cz] = apply(p.T, c.x, c.z);
          if (seen.some((q) => Math.abs(q.x - cx) < 25 && Math.abs(q.z - cz) < 25)) continue;
          seen.push({ x: cx, z: cz });
          const [x, y] = S(cx, cz);
          if (off(x, y)) continue;
          const isGuide = p.current && c === guided;
          if (isGuide) {
            const ph = (now / 900) % 1;
            g.beginPath();
            g.arc(x, y, 10 + ph * 18, 0, Math.PI * 2);
            g.lineWidth = 3 * (1 - ph);
            g.strokeStyle = `rgba(63, 208, 201, ${1 - ph})`;
            g.stroke();
          }
          // The chevron points across the seam, away from you.
          this.drawGate(g, x, y, isGuide ? 9 : k < 0.3 ? 5.5 : 7, 0, cz > this.player.z ? 1 : -1);
          const dist = Math.hypot(cx - this.player.x, cz - this.player.z);
          const a = p.z.id, b = c.zone;
          if (isGuide || (k >= 0.55 && c.rank >= 2)) {
            const label = isGuide ? `To ${zoneShort(b)} ${arrowOf(cx - this.player.x, cz - this.player.z)} ${fmtDist(dist)}` : c.name || `${zoneShort(a)} ⇄ ${zoneShort(b)}`;
            g.font = isGuide ? '900 italic 12px system-ui, sans-serif' : '700 11px system-ui, sans-serif';
            const w = g.measureText(label).width + 14;
            g.fillStyle = isGuide ? '#3fd0c9' : 'rgba(8, 10, 14, 0.85)';
            g.beginPath();
            g.roundRect(x + 12, y - 9, w, 18, 4);
            g.fill();
            g.fillStyle = isGuide ? '#0b0d12' : '#bff3ef';
            g.textAlign = 'left';
            g.fillText(label, x + 19, y + 0.5);
            g.textAlign = 'center';
          }
          hits.push({
            x, y, r: 10, title: `${zoneShort(a)} ⇄ ${zoneShort(b)}`,
            sub: `${c.name || 'Road'} carries on into the next map · drive across, no loading · ${fmtDist(dist)} · click to route here`,
            act: () => this.onWaypoint({ x: cx, z: cz }),
          });
        }
      }
    }
    if (L.waypoint) {
      g.save();
      g.translate(W / 2, H / 2);
      g.scale(v.scale, v.scale);
      g.translate(-this.px(v.cx), -this.pz(v.cz));
      this.drawRoute(g, 5 / v.scale);
      g.restore();
    }
    if (L.trains) this.drawTrains(g, 4.5, S);
    // Ramps are a close-in detail: zoomed out to all of Delhi, seventy wedges would bury the map.
    if (L.ramps && SCALE * v.scale >= MINI_K) {
      this.drawRamps(g, 7, S);
      for (const r of this.ramps) {
        const [x, y] = S(r.x, r.z);
        hits.push({ x, y, r: 9, title: 'Stunt ramp', sub: 'Jump it from either end' });
      }
    }
    // What every map shows: the driven one from the live game, the others from their files.
    const t = this.travel?.();
    const layers: Layer[] = [{
      id: placed?.cur?.z.id ?? '', name: t?.here ?? '', current: true, T: IDENTITY,
      places: this.graph.places, monumentAt: this.monumentKeys(), stations: this.stations, spots: t?.spots ?? [], pins: t?.pins ?? [],
    }];
    if (list) for (const p of list) if (!p.current) layers.push({
      id: p.z.id, name: zoneShort(p.z.id), current: false, T: p.T,
      places: p.z.places, monumentAt: p.z.monumentAt, stations: p.z.stations, spots: p.z.spawns, pins: p.z.pins,
    });
    const P = (T: Affine, x: number, z: number) => {
      const [a, b] = apply(T, x, z);
      return S(a, b);
    };
    const far = k < FAR_K;
    // Metro station names, in a line-coloured tag.
    g.textAlign = 'left';
    if (L.metro && !far) for (const ly of layers) for (const s of ly.stations) {
      const [x, y] = P(ly.T, s.x, s.z);
      if (off(x, y, 220)) continue;
      const label = s.name.replace(/ Metro Station$/i, '');
      g.fillStyle = '#c8102e';
      g.beginPath();
      g.arc(x, y, 7, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#fff';
      g.font = '900 9px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText('M', x, y + 0.5);
      g.textAlign = 'left';
      if (v.scale > 0.3) {
        g.font = '700 12px system-ui, sans-serif';
        const w = g.measureText(label).width + 12;
        g.fillStyle = 'rgba(10,10,12,0.85)';
        g.beginPath();
        g.roundRect(x + 10, y - 10, w, 20, 4);
        g.fill();
        g.fillStyle = s.colour;
        g.fillRect(x + 10, y - 10, 4, 20);
        g.fillStyle = '#fff';
        g.fillText(label, x + 17, y + 0.5);
      }
      hits.push({ x, y, r: 9, title: label, sub: ly.current ? 'Metro station · press F nearby to ride' : `Metro station · ${ly.name}` });
    }
    // Place names and monuments (far out: monuments only, as icons).
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const ly of layers) for (const p of ly.places) {
      const monument = ly.monumentAt.has(`${p.x},${p.z}`);
      if (monument ? !L.landmark : !L.places || !placeShown(p.kind, k)) continue;
      const [x, y] = P(ly.T, p.x, p.z);
      if (off(x, y, 160)) continue;
      if (monument) {
        const r = far ? 6 : 10, my = far ? y : y - 18;
        this.drawMonument(g, x, my, r);
        hits.push({ x, y: my, r: r + 1, title: p.name, sub: ly.current ? 'Monument' : `Monument · ${ly.name}` });
        if (far) continue;
      }
      g.font = p.kind === 'landmark' ? '800 14px system-ui, sans-serif' : p.kind === 'minor' ? '600 11px system-ui, sans-serif' : '600 13px system-ui, sans-serif';
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(0,0,0,0.8)';
      g.strokeText(p.name, x, y);
      g.fillStyle = p.kind === 'landmark' ? '#ffd75a' : p.kind === 'flyover' ? '#8fd3ff' : p.kind === 'minor' ? '#c9ccd1' : '#e8e8e8';
      g.fillText(p.name, x, y);
    }
    // The active event: every checkpoint, numbered, joined by the race line.
    if (L.checkpoint && this.checkpoints.length) {
      const pts = this.checkpoints.map((c) => S(c.x, c.z));
      g.setLineDash([10, 7]);
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(255, 176, 32, 0.85)';
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
      g.setLineDash([]);
      const pulse = 1 + 0.25 * Math.sin(performance.now() / 180);
      this.checkpoints.forEach((c, i) => {
        const [x, y] = pts[i];
        const r = c.state === 'next' ? 11 * pulse : 9;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = c.state === 'done' ? 'rgba(120,120,120,0.85)' : c.state === 'next' ? '#ffb020' : 'rgba(255,176,32,0.55)';
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = '#111';
        g.stroke();
        g.fillStyle = '#111';
        g.font = '800 11px system-ui, sans-serif';
        g.fillText(c.state === 'done' ? '✓' : String(i + 1), x, y + 0.5);
        hits.push({ x, y, r: 11, title: `Checkpoint ${i + 1}`, sub: c.state === 'done' ? 'Cleared' : c.state === 'next' ? 'Next' : 'To come' });
      });
    }
    // Events by kind.
    if (L.event) for (const b of this.blips) {
      if (b.kind === 'checkpoint') continue;
      const [x, y] = S(b.x, b.z);
      const ic = EVENT_ICON[b.event ?? ''];
      // A rounded badge: kind colour (medal colour ring once won).
      g.beginPath();
      g.roundRect(x - 11, y - 11, 22, 22, 6);
      g.fillStyle = ic?.color ?? b.color;
      g.fill();
      g.lineWidth = 2.5;
      g.strokeStyle = b.color !== '#ff8a1f' && ic ? b.color : 'rgba(0,0,0,0.8)';
      g.stroke();
      g.fillStyle = '#111';
      g.font = '800 13px system-ui, sans-serif';
      g.fillText(ic?.glyph ?? b.glyph ?? '', x, y + 1);
      if (b.label && v.scale > 0.55) {
        g.font = '700 12px system-ui, sans-serif';
        g.lineWidth = 3;
        g.strokeStyle = 'rgba(0,0,0,0.85)';
        g.strokeText(b.label, x, y - 20);
        g.fillStyle = '#fff';
        g.fillText(b.label, x, y - 20);
      }
      hits.push({ x, y, r: 12, title: b.label ?? 'Event', sub: `${ic?.name ?? 'Event'} · drive to the start and press Enter` });
    }
    if (L.players) for (const d of this.remotes) {
      const [x, y] = S(d.x, d.z);
      this.drawArrow(g, x, y, Math.atan2(-Math.cos(d.yaw), -Math.sin(d.yaw)) + Math.PI / 2, d.color, 11, true);
      // Name pill in their colour.
      g.font = '800 12px system-ui, sans-serif';
      const label = d.host ? `${d.name} · host` : d.name;
      const w = g.measureText(label).width + 14;
      g.fillStyle = d.color;
      g.beginPath();
      g.roundRect(x - w / 2, y - 33, w, 18, 9);
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = 'rgba(0,0,0,0.7)';
      g.stroke();
      g.fillStyle = '#0b0d12';
      g.fillText(label, x, y - 23.5);
      const dist = Math.hypot(d.x - this.player.x, d.z - this.player.z);
      hits.push({ x, y: y - 10, r: 16, title: d.name, sub: `Driver in your room · ${fmtDist(dist)} away · click to travel to them`, act: () => {
        this.toggleBig();
        this.onPlayer(d.id);
      } });
    }
    // PIN code points: a pin with its code. Click one to go there (another map reloads into it).
    if (L.pin) for (const ly of layers) for (const pc of ly.pins) {
      const [x, y] = P(ly.T, pc.x, pc.z);
      if (off(x, y)) continue;
      const s = far ? 0.75 : 1;
      g.fillStyle = '#e8453c';
      g.beginPath();
      g.arc(x, y - 14 * s, 7 * s, Math.PI * 0.85, Math.PI * 2.15);
      g.lineTo(x, y);
      g.closePath();
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.stroke();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(x, y - 14 * s, 2.6 * s, 0, Math.PI * 2);
      g.fill();
      if (!far) {
        g.font = '700 11px system-ui, sans-serif';
        g.lineWidth = 3;
        g.strokeStyle = 'rgba(0,0,0,0.85)';
        g.strokeText(pc.pin, x, y - 27);
        g.fillStyle = '#ffd0cc';
        g.fillText(pc.pin, x, y - 27);
      }
      hits.push({ x, y: y - 12 * s, r: 10, title: `${pc.pin} · ${pc.area}`, sub: ly.current ? 'PIN code · click to travel' : `PIN code · ${ly.name} · click to travel (loads the map)`, act: () => this.onPin(pc.pin) });
    }
    // Fast-travel spots: click one to go there.
    if (L.travel) for (const ly of layers) ly.spots.forEach((sp, i) => {
      const [x, y] = P(ly.T, sp.x, sp.z);
      if (off(x, y)) return;
      this.drawBlip(g, x, y, { x: 0, z: 0, color: '#3fd0c9', glyph: '»', size: far ? 6 : 8 });
      hits.push({ x, y, r: 10, title: sp.name, sub: ly.current ? 'Fast travel · click to go' : `Fast travel · ${ly.name} · click to go (loads the map)`, act: ly.current ? () => {
        this.toggleBig();
        this.onTravel(i);
      } : () => this.onZoneSpot(ly.id, i) });
    });
    // Each map's name on a tag at its north edge, when zoomed out far enough to see several.
    if (list && k < 0.45) for (const p of list) {
      const b = p.bounds;
      const [x, y0] = S((b[0] + b[2]) / 2, b[3]);
      const y = y0 + 22;
      if (off(x, y, 300)) continue;
      const label = zoneShort(p.z.id).toUpperCase() + (p.current ? ' · YOU ARE HERE' : '');
      g.font = '900 italic 14px system-ui, sans-serif';
      const w = g.measureText(label).width + 26;
      g.fillStyle = p.current ? '#3fd0c9' : 'rgba(4, 6, 10, 0.88)';
      g.fillRect(x - w / 2, y - 13, w, 26);
      g.fillStyle = p.current ? '#0b0d12' : '#fff';
      g.textAlign = 'center';
      g.fillText(label, x, y + 0.5);
      hits.push({ x, y, r: Math.min(w / 2, 60), title: p.z.name, sub: p.current ? p.z.desc : `${p.z.desc} · click to look`, act: p.current ? undefined : () => this.focusZone(p.z.id) });
    }
    if (L.waypoint && this.routeTarget) {
      const [x, y] = S(this.routeTarget.x, this.routeTarget.z);
      this.drawBlip(g, x, y, { x: 0, z: 0, color: COLORS.route, glyph: '★', size: 10 });
      const d = this.waypointDist();
      const zid = this.zoneIdAt(this.routeTarget.x, this.routeTarget.z);
      const across = zid && zid !== (this.currentZone()?.id ?? '') ? zoneShort(zid) : '';
      const label = fmtDist(d);
      g.font = '800 12px system-ui, sans-serif';
      const w = g.measureText(label).width + 14;
      g.fillStyle = 'rgba(8, 10, 14, 0.9)';
      g.beginPath();
      g.roundRect(x + 14, y - 10, w, 20, 4);
      g.fill();
      g.fillStyle = COLORS.route;
      g.fillRect(x + 14, y - 7, 3, 14);
      g.fillStyle = '#fff';
      g.textAlign = 'left';
      g.fillText(label, x + 21, y + 0.5);
      g.textAlign = 'center';
      hits.push({ x, y, r: 12, title: across ? `Waypoint · ${across}` : 'Waypoint', sub: `${fmtDist(d)} by road${across ? ' (across the seam)' : ''} · right-click to clear` });
    }
    const [px, py] = S(this.player.x, this.player.z);
    if (this.focus) this.drawFocus(g, S, px, py, now);
    if (L.you) {
      // A soft halo so you are easy to find.
      g.beginPath();
      g.arc(px, py, 20 + 4 * Math.sin(performance.now() / 300), 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.fill();
      this.drawArrow(g, px, py, Math.atan2(-Math.cos(this.player.yaw), -Math.sin(this.player.yaw)) + Math.PI / 2, '#fff', 11, true);
      hits.push({ x: px, y: py, r: 12, title: 'You', sub: '' });
    }
    // Scale bar and compass (bottom right).
    const metres = [50, 100, 250, 500, 1000, 2000, 5000].find((m) => m * k >= 70) ?? 10000;
    const bw = metres * k, bx = W - 40 - bw, by = H - (W > 1000 ? 124 : 78);
    g.fillStyle = 'rgba(10,12,16,0.7)';
    g.beginPath();
    g.roundRect(bx - 10, by - 22, bw + 20, 34, 6);
    g.fill();
    g.fillStyle = '#fff';
    g.fillRect(bx, by, bw, 3);
    g.fillRect(bx, by - 5, 2, 8);
    g.fillRect(bx + bw - 2, by - 5, 2, 8);
    g.font = '700 11px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(metres >= 1000 ? `${metres / 1000} km` : `${metres} m`, bx + bw / 2, by - 11);
    // North is up on this map (the base image is drawn north-up).
    const cx = W - 46, cy = by - 62;
    g.beginPath();
    g.arc(cx, cy, 18, 0, Math.PI * 2);
    g.fillStyle = 'rgba(10,12,16,0.7)';
    g.fill();
    g.beginPath();
    g.moveTo(cx, cy - 13);
    g.lineTo(cx + 6, cy + 4);
    g.lineTo(cx - 6, cy + 4);
    g.closePath();
    g.fillStyle = '#e8453c';
    g.fill();
    g.fillStyle = '#fff';
    g.font = '800 10px system-ui, sans-serif';
    g.fillText('N', cx, cy + 10);
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.hypot(W, H) * 0.6);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);
    this.hits = hits;
    // Header and tooltip.
    const h = this.header?.();
    if (h) {
      const html = `<i>Map</i><b>${h.title}</b><span>${h.sub}</span><em>${h.coins}</em>`;
      if (this.headEl.innerHTML !== html) this.headEl.innerHTML = html;
    }
    let tip: { title: string; sub: string } | null = this.hover ? pickHit(hits, this.hover.x, this.hover.y) : null;
    // Over another map's streets: which map, and how to get there.
    this.hoverZone = null;
    if (!tip && this.hover && list) {
      const [x, z] = screenToWorld(vw, this.hover.x, this.hover.y);
      const p = this.zoneUnder(x, z);
      if (p) {
        tip = { title: p.z.name, sub: this.roadTo(p.z.id).length ? 'Joined by road · click to set a waypoint (the GPS routes across the seam)' : 'Not joined by road · click to fast travel there' };
        this.hoverZone = p.z.id;
      }
    }
    if (tip && this.hover) {
      const html = `<b>${tip.title}</b>${tip.sub ? `<span>${tip.sub}</span>` : ''}`;
      if (this.tipEl.innerHTML !== html) this.tipEl.innerHTML = html;
      // Flip to the other side of the pointer near the right or bottom edge.
      const tw = this.tipEl.offsetWidth, th = this.tipEl.offsetHeight;
      const tx = this.hover.x + 16 + tw > W - 8 ? this.hover.x - 16 - tw : this.hover.x + 16;
      const ty = this.hover.y + 14 + th > H - 8 ? this.hover.y - 14 - th : this.hover.y + 14;
      this.tipEl.style.transform = `translate(${Math.round(tx)}px, ${Math.round(ty)}px)`;
      this.tipEl.classList.add('show');
    } else {
      this.tipEl.classList.remove('show');
    }
    // The map cursor: a ring with four ticks, wider over something you can hover.
    if (this.hover) {
      const { x, y } = this.hover, r = tip ? 13 : 9;
      g.lineWidth = 3.5;
      g.strokeStyle = 'rgba(0,0,0,0.55)';
      const ring = () => {
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          g.moveTo(x + dx * (r + 3), y + dy * (r + 3));
          g.lineTo(x + dx * (r + 9), y + dy * (r + 9));
        }
        g.stroke();
      };
      ring();
      g.lineWidth = 1.6;
      g.strokeStyle = tip ? '#fff' : 'rgba(255,255,255,0.85)';
      ring();
    }
    this.bigCanvas.style.cursor = this.hover ? 'none' : '';
  }

  private monumentCache: { list: Monument[]; keys: Set<string> } | null = null;
  /** "x,z" of the driven map's places that are monuments. */
  private monumentKeys() {
    if (this.monumentCache?.list !== this.monuments) this.monumentCache = { list: this.monuments, keys: new Set(this.monuments.map((m) => `${m.x},${m.z}`)) };
    return this.monumentCache.keys;
  }
}

/** Road crossings on a map's seams, from its world.json (road ends on the seam line). */
function crossingsOfWorld(w: WorldJson, links: SeamLine[]): Crossing[] {
  if (!links.length) return [];
  const deg = new Uint16Array(w.nodes.length);
  for (const e of w.edges) {
    deg[e.a]++;
    deg[e.b]++;
  }
  const ends: { x: number; z: number; rank: number; name: string }[] = [];
  for (const e of w.edges) {
    if (e.p || e.c === 'footway') continue;
    for (const n of [e.a, e.b]) if (deg[n] === 1) ends.push({ x: w.nodes[n][0], z: w.nodes[n][1], rank: e.r, name: e.n ?? '' });
  }
  return crossingsOf(links, ends);
}

/** The fields of a manifest the big map reads. */
interface AtlasManifest {
  lat0: number;
  lon0: number;
  bounds: [number, number, number, number];
  scaleLat?: number;
  links?: SeamLine[];
  spawns?: { name: string; x: number; z: number }[];
  pins?: { pin: string; area: string; x: number; z: number }[];
}

/** What the big map draws of one map. */
interface Layer {
  id: string;
  name: string;
  current: boolean;
  T: Affine;
  places: Place[];
  monumentAt: Set<string>;
  stations: Station[];
  spots: { name: string; x: number; z: number }[];
  pins: { pin: string; area: string; x: number; z: number }[];
}

/** Which place names show at `k` screen px per metre (monuments always do). */
function placeShown(kind: string, k: number) {
  if (k >= 0.75) return true;
  if (k >= 0.3) return kind !== 'worship' && kind !== 'minor';
  if (k >= FAR_K) return kind === 'landmark' || kind === 'place';
  return false;
}

/** A map's short name: "Lodhi Road & Nizamuddin" → "Lodhi Road". */
const zoneShort = (id: string) => (ZONES.find((z) => z.id === id)?.name ?? id).split(' & ')[0];
