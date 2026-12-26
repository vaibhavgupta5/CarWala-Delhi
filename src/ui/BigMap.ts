import { readPad } from '../input/Input';
import { areaAt, areaById, areaRect } from '../world/zones';
import type { Blip, Minimap } from './Minimap';
import {
  AREA_COLOUR, Declutter, findAll, fit, fmtDist, notBuilt, openSpace, pickHit, placeGroups, plain, screenToWorld, spotArea, squareOf, STREET_K, streetLabels, worldToScreen, zoomAbout,
  type Findable, type PlaceGroup, type PlaceRow, type Rect, type Spot, type View,
} from './delhiMap';
import { arrowNav, h, padNav } from './dom';
import { SCALE } from './MapTiles';
import { arrow, disc, monument, plane, ramp, routeLine, train, FLYING, GROUNDED, ROUTE, TOLL, TRAVEL } from './mapIcons';
import { COLORS } from './mapPaint';

/** Layers, in legend order: key, label, colour, glyph (markup). */
const LAYERS = [
  { key: 'you', label: 'You', color: '#ffffff', glyph: '▲' },
  { key: 'waypoint', label: 'Waypoint', color: ROUTE, glyph: '★' },
  { key: 'event', label: 'Events', color: '#ff8a1f', glyph: '⚑' },
  { key: 'checkpoint', label: 'Checkpoints', color: '#ffb020', glyph: '◉' },
  { key: 'travel', label: 'Fast travel', color: '#3fd0c9', glyph: '»' },
  { key: 'metro', label: 'Metro stations', color: '#c8102e', glyph: 'M' },
  { key: 'trains', label: 'Trains', color: '#c23a2e', glyph: '▬' },
  { key: 'planes', label: 'Planes', color: GROUNDED, glyph: '✈' },
  { key: 'ramps', label: 'Stunt ramps', color: '#f2c200', glyph: '◭' },
  { key: 'landmark', label: 'Monuments', color: '#e8b64c', glyph: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 14V5h2v3a5 5 0 0 1 4.2-4.8V1h1.6v2.2A5 5 0 0 1 13 8V5h2v9H9.8v-3a1.8 1.8 0 0 0-3.6 0v3z" fill="#3a2410"/></svg>' },
  { key: 'places', label: 'Names', color: '#e8e8e8', glyph: 'Aa' },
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

/** Marks of what the search found. */
const FOUND_ICON: Record<Findable['kind'], string> = { area: '', spot: '»', toll: '₹', sight: '★', metro: 'M', event: '⚑', place: '●', street: '═' };

const UI = '"Barlow Condensed", system-ui, sans-serif';
const FONT = {
  area: `800 21px ${UI}`, spot: `700 15px ${UI}`, event: `700 14px ${UI}`, sight: `700 14px ${UI}`, metro: `700 13px ${UI}`,
  place: `600 14px ${UI}`, minor: `600 13px ${UI}`, street: `600 12.5px ${UI}`,
};
/** How far in (px per metre) each kind of place name shows. */
const PLACE_K: Record<string, number> = { landmark: 0.22, place: 0.26, flyover: 0.45, worship: 0.8, minor: 1 };
/** Closer in than this the areas' names give way to the places in them. */
const AREA_K = 0.2;
const MAX_K = 3.8;
const UNBUILT = 'Not built yet';

/** Something with a place on the map: its icon and name show when there is room for them. */
interface Item {
  id: string;
  kind: 'area' | 'spot' | 'event' | 'sight' | 'metro' | 'place' | 'street';
  layer: LayerKey;
  x: number;
  z: number;
  title: string;
  sub: string;
  /** Order for a space on the map: the lowest is placed first. */
  pri: number;
  /** How far in (px per metre) the icon and the name start to show. */
  iconK: number;
  nameK: number;
  /** Half the icon's size, px (0: just a name). */
  r: number;
  font: string;
  colour: string;
  text: string;
  angle: number;
  /** Index of the fast-travel spot. */
  spot: number;
  blip: Blip | null;
  // Set by layout(): whether there is room, and where the name goes.
  icon: boolean;
  named: boolean;
  dx: number;
  dy: number;
  // Fading in and out.
  a: number;
  n: number;
}

interface Hit {
  x: number;
  y: number;
  r: number;
  title: string;
  sub: string;
  pick?: () => void;
}

/** What the card on the map is about. */
interface Picked {
  id: string;
  x: number;
  z: number;
  title: string;
  sub: string;
  spot: number;
  /** Another driver's id in the room. */
  driver: number;
  /** The row of the search's findings it came from. */
  row?: string;
}

type Project = (x: number, z: number) => [number, number];

const svg = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;

/** The full-screen map of Delhi: the city, everything on it, and the list of places to travel to. */
export class BigMap {
  open = false;
  readonly layers: Record<LayerKey, boolean>;
  private el: HTMLDivElement;
  private canvas = document.createElement('canvas');
  private g = this.canvas.getContext('2d')!;
  private head = h('div.bigmap-head');
  private hint = h('div.bigmap-hint');
  private legend = h('div.bigmap-legend');
  private tip = h('div.bigmap-tip');
  private card = h('div.bm-card', { role: 'group' });
  private panel = h('div.bm-panel');
  private list = h('div.bm-list');
  private find: HTMLInputElement;
  private clear: HTMLButtonElement;

  /** The middle of the view in metres, and px per metre. */
  private view = { cx: 0, cz: 0, k: 0.5 };
  private glide: { cx: number; cz: number; k: number } | null = null;
  /** Smooth zoom: the scale it is easing to, about a point on the screen. */
  private zoomTo: { k: number; sx: number; sy: number } | null = null;
  private held = new Set<string>();
  private pan = { x: 0, y: 0 };
  /** When the player last moved the map: once it rests, the list opens the area in view. */
  private moved = 0;
  private W = 1;
  private H = 1;
  private dpr = 1;
  /** The part of the screen the list leaves free, and the view that shows the whole city in it. */
  private room = { x: 0, y: 0, w: 1, h: 1 };
  private whole = { cx: 0, cz: 0, k: 0.05 };

  private items: Item[] = [];
  private streets: Item[] | null = null;
  private spots: Spot[] = [];
  private builtFor: readonly Blip[] | null = null;
  private laidOut = 0;
  private tidy = new Declutter();
  private widths = new Map<string, number>();
  private hits: Hit[] = [];
  private hover: { x: number; y: number } | null = null;
  private hoverSpot = -1;
  private picked: Picked | null = null;
  private pickedAt = 0;
  private cardSize = { w: 0, h: 0, shown: false };
  /** The card was opened on the map, not from the list: Esc shuts it before the map. */
  private fromMap = false;

  private openArea = '';
  /** The area whose lesser places are listed too. */
  private allOf = '';
  private groups: PlaceGroup[] = [];
  private driversKey = '';
  private hintFor = '';
  private headText = '';
  private legendOpen = false;
  private last = 0;
  private grey: CanvasPattern | null = null;
  /** The map's own square, and the widest part of it with nothing built. */
  private square: Rect;
  private open0: { x: number; z: number; r: number };

  constructor(private map: Minimap) {
    this.square = squareOf(map.graph.bounds);
    this.open0 = openSpace(this.square, map.land);
    const saved = JSON.parse(localStorage.getItem('carwala.mapLayers') ?? '{}') as Partial<Record<LayerKey, boolean>>;
    this.layers = Object.fromEntries(LAYERS.map((l) => [l.key, saved[l.key] ?? true])) as Record<LayerKey, boolean>;
    this.find = h('input.bm-find', { type: 'text', placeholder: 'Search any place or street', autocomplete: 'off', spellcheck: false, 'aria-label': 'Search places, areas, streets and stations by name', enterkeyhint: 'search' });
    this.find.oninput = () => this.renderList();
    this.find.onkeydown = (e) => this.findKey(e);
    this.panel.append(this.find, this.list);
    const tool = (d: string, title: string, fn: () => void) => h('button', { type: 'button', title, 'aria-label': title, html: svg(d), onclick: fn });
    this.clear = tool('M7 21V4h10l-2.5 4L17 12H9.5M4 4l16 16', 'Clear the waypoint', () => this.map.onWaypoint(null));
    const tools = h('div.bigmap-tools', {}, this.clear,
      tool('M12 3v3M12 18v3M3 12h3M18 12h3M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', 'Centre on me', () => this.flyTo(this.map.player.x, this.map.player.z, Math.max(0.5, this.view.k))),
      tool('M5 12h14', 'Zoom out', () => this.zoomBy(1 / 1.7)),
      tool('M12 5v14M5 12h14', 'Zoom in', () => this.zoomBy(1.7)));
    const shut = h('button.bigmap-close', { type: 'button', 'aria-label': 'Close the map', title: 'Close the map', html: svg('M6 6l12 12M18 6 6 18'), onclick: () => this.toggle() });
    // (The list of places comes first: it is where the arrows and the D-pad start.)
    this.el = h('div.bigmap.hidden', {}, this.canvas, this.panel, this.card, this.hint, this.head, this.legend, tools, this.tip, shut);
    document.body.append(this.el);
    this.bindPointer();
    this.bindKeys();
    // Names are placed by their width in the real font.
    void Promise.all(['600', '700', '800'].map((w) => document.fonts.load(`${w} 15px ${UI}`))).then(() => {
      this.widths.clear();
      this.measured = 0;
      this.laidOut = 0;
    }, () => {});
  }

  toggle() {
    this.open = !this.open;
    // Nothing on the closed map may keep the keyboard: keys would go to a hidden box or button.
    if (!this.open && this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.el.classList.toggle('hidden', !this.open);
    document.body.classList.toggle('in-map', this.open);
    this.glide = this.zoomTo = this.hover = null;
    this.hoverSpot = -1;
    this.held.clear();
    this.moved = this.pan.x = this.pan.y = 0;
    this.last = 0;
    this.pick(null);
    if (!this.open) return false;
    padNav.reset();
    const p = this.map.player;
    this.hintFor = '';
    this.renderHint();
    this.find.value = '';
    this.finds = null;
    if (!this.namesAsked) {
      this.namesAsked = true;
      void fetch('/maps/delhi/places.json').then((r) => (r.ok ? r.json() : [])).then((n) => {
        this.names = n;
        this.finds = null;
        if (this.open && this.find.value) this.renderList();
      }).catch(() => (this.namesAsked = false));
    }
    this.openArea = areaAt(p.x, p.z).id;
    this.allOf = '';
    this.renderList();
    // (On a phone it would cover half the map.)
    this.legendOpen = innerWidth > 900 && localStorage.getItem('carwala.legendOpen') === 'true';
    this.renderLegend();
    this.drawHead();
    this.resize();
    this.build();
    this.view = { ...this.whole };
    return true;
  }

  // --- The view -----------------------------------------------------------------------------------

  private resize() {
    this.W = innerWidth;
    this.H = innerHeight;
    this.dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = this.W * this.dpr;
    this.canvas.height = this.H * this.dpr;
    // Right of the list on a wide screen, above it on a phone held upright.
    // (And between the top bar and the prompts, and clear of the legend when that is open.)
    const p = this.panel.getBoundingClientRect(), top = this.head.offsetHeight, side = this.legendOpen && this.W > 900 ? this.legend.offsetWidth + 14 : 0, foot = this.hint.offsetHeight ? 48 : 0, { W, H } = this;
    this.room = p.width > W * 0.7 ? { x: 0, y: top, w: W, h: Math.max(120, p.top - top) } : { x: p.right, y: top, w: W - p.right - side, h: H - top - foot };
    const f = fit(this.square, this.room.w, this.room.h, Math.min(24, H * 0.04));
    const all = this.view.k <= this.whole.k * 1.02;
    this.whole = this.framed(f.cx, f.cz, f.k);
    // (Still all of it after a phone is turned.)
    if (all) this.view = { ...this.whole };
    this.el.style.setProperty('--mx', `${this.room.x + this.room.w / 2}px`);
    this.el.style.setProperty('--my', `${this.room.y + this.room.h / 2}px`);
    this.grey = null;
  }

  /** The view with (x, z) in the middle of the free part of the screen. */
  private framed(x: number, z: number, k: number) {
    const a = this.room;
    return { cx: x + (a.x + a.w / 2 - this.W / 2) / k, cz: z + (a.y + a.h / 2 - this.H / 2) / k, k };
  }
  /** The point of the map in the middle of the free part of the screen. */
  private middle() {
    const a = this.room;
    return screenToWorld(this.now(), a.x + a.w / 2, a.y + a.h / 2);
  }
  private now(k = this.view.k): View {
    return { cx: this.view.cx, cz: this.view.cz, k, w: this.W, h: this.H };
  }
  private limit(k: number) {
    return Math.max(this.whole.k, Math.min(MAX_K, k));
  }
  private flyTo(x: number, z: number, k: number) {
    this.zoomTo = null;
    this.glide = this.framed(x, z, this.limit(k));
  }
  private flyToArea(id: string) {
    const f = fit(areaRect(id), this.room.w, this.room.h, 50);
    this.flyTo(f.cx, f.cz, f.k);
  }
  /** Zooms by `f` about a point on the screen (the middle of its free part). */
  private zoomBy(f: number, sx = this.room.x + this.room.w / 2, sy = this.room.y + this.room.h / 2) {
    this.glide = null;
    this.zoomTo = { k: this.limit((this.zoomTo?.k ?? this.view.k) * f), sx, sy };
    this.moved = performance.now();
  }

  /** Glides, eases the zoom and pans with the held keys or the stick; keeps the city on screen. */
  private moveView(dt: number) {
    const v = this.view;
    let px = +this.held.has('KeyD') - +this.held.has('KeyA'), py = +this.held.has('KeyS') - +this.held.has('KeyW');
    if (this.map.device().pad) {
      const a = readPad()?.axes, x = a?.[2] ?? 0, y = a?.[3] ?? 0, m = Math.hypot(x, y);
      if (m > 0.18) (px = x * m), (py = y * m);
    }
    const ease = 1 - Math.exp(-dt * 14);
    this.pan.x += (px - this.pan.x) * ease;
    this.pan.y += (py - this.pan.y) * ease;
    if (px || py || Math.hypot(this.pan.x, this.pan.y) > 0.01) {
      if (px || py) {
        this.glide = null;
        this.moved = performance.now();
      }
      v.cx -= (this.pan.x * 950 * dt) / v.k;
      v.cz -= (this.pan.y * 950 * dt) / v.k;
    }
    if (this.glide) {
      const e = 1 - Math.exp(-dt * 9), to = this.glide, k = v.k * Math.pow(to.k / v.k, e);
      v.cx += (to.cx - v.cx) * e;
      v.cz += (to.cz - v.cz) * e;
      v.k = k;
      if (Math.hypot(to.cx - v.cx, to.cz - v.cz) * k < 0.4 && Math.abs(Math.log(to.k / k)) < 0.004) {
        Object.assign(v, to);
        this.glide = null;
      }
    } else if (this.zoomTo) {
      const z = this.zoomTo, e = 1 - Math.exp(-dt * 13), k = v.k * Math.pow(z.k / v.k, e);
      const c = zoomAbout(this.now(), z.sx, z.sy, k);
      if (z.k < v.k) {
        // All the way out is always the whole city, in the middle.
        const t = Math.max(0, 1 - Math.log(k / this.whole.k) / Math.log(2.5)), w = Math.min(1, t * t * e * 3);
        c.cx += (this.whole.cx - c.cx) * w;
        c.cz += (this.whole.cz - c.cz) * w;
      }
      v.cx = c.cx;
      v.cz = c.cz;
      v.k = k;
      if (Math.abs(Math.log(z.k / k)) < 0.003) {
        v.k = z.k;
        this.zoomTo = null;
      }
    }
    const b = this.square, m = this.framed(0, 0, v.k);
    v.cx = Math.max(b[0] + m.cx, Math.min(b[2] + m.cx, v.cx));
    v.cz = Math.max(b[1] + m.cz, Math.min(b[3] + m.cz, v.cz));
  }

  // --- What is on the map -------------------------------------------------------------------------

  private item(p: Partial<Item> & Pick<Item, 'id' | 'kind' | 'layer' | 'x' | 'z' | 'title'>): Item {
    return {
      sub: '', pri: 5, iconK: 0, nameK: 0, r: 0, font: FONT.place, colour: '#e8e8e8', text: p.title, angle: 0, spot: -1, blip: null,
      icon: false, named: false, dx: 0, dy: 0, a: 0, n: 0, ...p,
    };
  }

  /** Lists everything with a fixed place; layout() then finds room for it. */
  private build() {
    const { map } = this, out: Item[] = [];
    this.builtFor = map.blips;
    for (const a of map.areas) {
      const [x0, z0, x1, z1] = areaRect(a.id);
      out.push(this.item({ id: `area:${a.id}`, kind: 'area', layer: 'places', x: (x0 + x1) / 2, z: (z0 + z1) / 2, title: a.name, sub: a.desc, text: a.short.toUpperCase(), pri: 0, font: FONT.area, colour: '#fff' }));
    }
    const main = new Set(this.groups.flatMap((q) => q.main.map((r) => r.i)));
    const first = new Set<string>();
    this.spots.forEach((s, i) => {
      const area = spotArea(s), top = !first.has(area);
      first.add(area);
      out.push(this.item({
        id: `spot:${i}`, kind: 'spot', layer: 'travel', x: s.toll?.x ?? s.x, z: s.toll?.z ?? s.z, title: s.name, sub: s.toll ? 'Toll plaza' : 'Fast travel', spot: i, r: 9,
        pri: top ? 1 : main.has(i) ? 2 : 3, iconK: main.has(i) ? 0 : 0.13, nameK: top ? 0.09 : main.has(i) ? 0.14 : 0.24, font: FONT.spot, colour: '#c9fbf7',
      }));
    });
    for (const b of map.blips) {
      if (b.kind === 'checkpoint') continue;
      const ic = EVENT_ICON[b.event ?? ''];
      out.push(this.item({ id: `event:${b.x},${b.z}`, kind: 'event', layer: 'event', x: b.x, z: b.z, title: b.label ?? 'Event', sub: ic?.name ?? 'Event', blip: b, r: 11, pri: 1.5, nameK: 0.6, font: FONT.event, colour: '#fff' }));
    }
    // A place that is also a fast-travel spot has its name there already.
    const spotNames = this.spots.map((s) => ({ s, n: plain(s.name) }));
    const taken = (name: string, x: number, z: number) => {
      const n = plain(name);
      return spotNames.some((q) => Math.hypot(q.s.x - x, q.s.z - z) < 350 && (q.n.includes(n) || n.includes(q.n)));
    };
    const sights = new Set(map.monuments.map((m) => `${m.x},${m.z}`));
    for (const m of map.monuments) {
      if (!map.inMap(m.x, m.z) || taken(m.name, m.x, m.z)) continue;
      out.push(this.item({ id: `sight:${m.x},${m.z}`, kind: 'sight', layer: 'landmark', x: m.x, z: m.z, title: m.name, sub: 'Monument', r: 9, pri: 4, iconK: 0.13, nameK: 0.3, font: FONT.sight, colour: '#ffdf94' }));
    }
    for (const s of map.stations) {
      if (!map.inMap(s.x, s.z)) continue;
      const name = s.name.replace(/ Metro Station$/i, '');
      out.push(this.item({ id: `metro:${s.x},${s.z}`, kind: 'metro', layer: 'metro', x: s.x, z: s.z, title: name, sub: 'Metro station', r: 8, pri: 5, iconK: 0.13, nameK: 0.34, font: FONT.metro, colour: s.colour }));
    }
    for (const p of map.graph.places) {
      if (!map.inMap(p.x, p.z) || sights.has(`${p.x},${p.z}`) || taken(p.name, p.x, p.z)) continue;
      const minor = p.kind === 'minor' || p.kind === 'worship';
      out.push(this.item({
        id: `place:${p.x},${p.z}`, kind: 'place', layer: 'places', x: p.x, z: p.z, title: p.name, pri: minor ? 8 : 6, nameK: PLACE_K[p.kind] ?? 0.5,
        font: minor ? FONT.minor : FONT.place, colour: p.kind === 'flyover' ? '#a9dcff' : minor ? '#d0d4d9' : '#f0f0f0',
      }));
    }
    const was = new Map(this.items.map((i) => [i.id, i]));
    for (const i of out) {
      const o = was.get(i.id);
      if (o) (i.a = o.a), (i.n = o.n);
    }
    this.items = out.sort((a, b) => a.pri - b.pri);
    if (this.streets) this.items.push(...this.streets);
    // (After the first drawn frame: it goes through every road in the city.)
    else setTimeout(() => this.nameStreets(), 60);
    this.laidOut = 0;
  }

  private nameStreets() {
    if (this.streets) return;
    this.streets = streetLabels(this.map.graph.edges).filter((s) => this.map.inMap(s.x, s.z)).map((s, i) => this.item({
      id: `street:${i}`, kind: 'street', layer: 'places', x: s.x, z: s.z, title: s.name, pri: 14 - s.rank, nameK: STREET_K[Math.min(5, Math.max(0, s.rank))], font: FONT.street, colour: '#eef1f4', angle: s.angle,
    }));
    this.items.push(...this.streets);
    this.laidOut = this.measured = 0;
  }

  /** Measures a few names a frame, so that zooming in on the first streets doesn't do them all at once. */
  private measured = 0;
  private measure() {
    for (const end = Math.min(this.items.length, this.measured + 40); this.measured < end; this.measured++) this.width(this.items[this.measured].font, this.items[this.measured].text);
  }

  private width(font: string, text: string) {
    const key = font + text;
    let w = this.widths.get(key);
    if (w === undefined) {
      this.g.font = font;
      this.widths.set(key, (w = this.g.measureText(text).width));
    }
    return w;
  }

  /**
   * Which icons and names fit at this zoom. Worked out for the whole city at once and in steps of
   * the zoom, so nothing blinks while the map is dragged.
   */
  private layout(k: number) {
    const step = Math.pow(2, Math.floor(Math.log2(k) * 3) / 3);
    if (step === this.laidOut) return;
    this.laidOut = step;
    const t = this.tidy;
    t.reset();
    for (const i of this.items) {
      i.icon = i.named = false;
      if (!this.layers[i.layer]) continue;
      const x = -i.x * step, y = -i.z * step;
      if (i.kind === 'area') {
        if (step < AREA_K) i.named = t.take(x, y, this.width(i.font, i.text) + 8, 24);
        continue;
      }
      const r = this.iconR(i, step);
      if (r) {
        if (step < i.iconK || !t.take(x, y, r * 2 + 2, r * 2 + 2)) continue;
        i.icon = true;
      }
      if (step < i.nameK) continue;
      const w = this.width(i.font, i.text) + 6;
      if (i.kind === 'street') {
        const c = Math.abs(Math.cos(i.angle)), s = Math.abs(Math.sin(i.angle));
        i.named = t.take(x, y, w * c + 14 * s, w * s + 14 * c);
        continue;
      }
      if (!r) {
        i.named = t.take(x, y, w, 16);
        continue;
      }
      for (const [dx, dy] of [[r + 4 + w / 2, 0], [-r - 4 - w / 2, 0], [0, r + 10], [0, -r - 10]]) {
        if (!t.take(x + dx, y + dy, w, 16)) continue;
        i.named = true;
        i.dx = dx;
        i.dy = dy;
        break;
      }
    }
  }

  /** Icons are small dots with the whole city in view. */
  private iconR(i: Item, k: number) {
    return !i.r ? 0 : k < 0.1 ? (i.kind === 'event' ? 4.5 : 4) : k < 0.2 ? i.r * 0.75 : i.r;
  }

  // --- The card -----------------------------------------------------------------------------------

  private pickSpot(i: number, fly: boolean, fromMap = false) {
    const s = this.spots[i];
    if (!s) return;
    this.pick({ id: `spot:${i}`, x: s.toll?.x ?? s.x, z: s.toll?.z ?? s.z, title: s.name, sub: areaById(spotArea(s))?.name ?? '', spot: i, driver: -1 }, fromMap);
    if (fly) this.flyTo(s.x, s.z, Math.max(0.5, this.glide?.k ?? this.view.k));
  }

  private pickDriver(id: number, fromMap: boolean) {
    const d = this.map.remotes.find((r) => r.id === id);
    if (!d) return;
    this.pick({ id: `driver:${id}`, x: d.x, z: d.z, title: d.name, sub: 'Driver in your room', spot: -1, driver: id }, fromMap);
    if (!fromMap) this.flyTo(d.x, d.z, Math.max(0.5, this.view.k));
  }

  private pick(p: Picked | null, fromMap = false) {
    if (!p && !this.picked) return;
    const had = this.card.contains(document.activeElement);
    this.picked = p;
    this.pickedAt = performance.now();
    this.fromMap = fromMap;
    this.card.replaceChildren();
    this.card.classList.remove('show');
    this.cardSize.shown = false;
    const row = p && (p.row ?? (p.spot >= 0 ? `s${p.spot}` : p.driver >= 0 ? `d${p.driver}` : ''));
    for (const b of this.list.querySelectorAll<HTMLElement>('.bm-row')) b.classList.toggle('sel', b.dataset.key === row);
    if (!p) {
      if (had) (document.activeElement as HTMLElement | null)?.blur?.();
      return;
    }
    const d = this.map.device(), me = this.map.player;
    const go = h('button.go', { type: 'button', onclick: () => this.travel() }, 'Travel here', d.touch && !d.pad ? null : h('kbd', {}, d.pad ? 'A' : 'Enter'));
    const wp = h('button', { type: 'button', onclick: () => this.waypointHere() }, this.isWaypoint(p) ? 'Clear waypoint' : 'Set waypoint', d.pad ? h('kbd', {}, 'X') : null);
    this.card.append(h('b', {}, p.title), h('p', {}, [p.sub, `${fmtDist(Math.hypot(p.x - me.x, p.z - me.z))} away`].filter(Boolean).join(' · ')), h('div.bm-acts', {}, go, wp));
    this.cardSize.w = this.card.offsetWidth;
    this.cardSize.h = this.card.offsetHeight;
  }

  private isWaypoint(p: Picked) {
    const t = this.map.routeTarget;
    return !!t && Math.hypot(t.x - p.x, t.z - p.z) < 5;
  }

  private travel() {
    const p = this.picked;
    if (!p) return;
    this.toggle();
    if (p.driver >= 0) this.map.onPlayer(p.driver);
    else if (p.spot >= 0) this.map.onTravel(p.spot);
    else this.map.onGo(p, p.title);
  }

  private waypointHere() {
    const p = this.picked;
    if (!p) return;
    this.map.onWaypoint(this.isWaypoint(p) ? null : { x: p.x, z: p.z });
    this.pick(null);
  }

  /** A click on the map: closes the card, or sets the waypoint there. */
  private clickMap(sx: number, sy: number) {
    if (this.picked) return this.pick(null);
    const [x, z] = screenToWorld(this.now(), sx, sy);
    if (this.map.inMap(x, z)) this.map.onWaypoint({ x, z });
  }

  // --- The list of places -------------------------------------------------------------------------

  /** Rebuilds the list: drivers in the room, then the areas with one open, or what the search found. */
  private renderList() {
    const { map, list } = this, p = map.player, spots = (this.spots = map.travel?.().spots ?? []);
    const act = document.activeElement as HTMLElement | null;
    const key = act && list.contains(act) ? act.dataset.key : undefined;
    const top = list.scrollTop;
    list.replaceChildren();
    this.driversKey = map.remotes.map((r) => r.id).join();
    this.groups = placeGroups(spots, p.x, p.z);
    this.find.hidden = !spots.length;
    const typed = this.find.value.trim();
    if (typed) {
      const found = findAll(this.findable(), typed, p.x, p.z), gone = found.length && found[0].score < 5 ? null : notBuilt(typed);
      if (gone) list.append(h('p.bm-none', {}, `${gone} isn't in the game yet.`));
      else if (!found.length) list.append(h('p.bm-none', {}, 'Nothing by that name. Try part of it, or a street nearby.'));
      if (!gone) found.forEach((f, n) => list.append(this.foundRow(f, n)));
      list.scrollTop = 0;
      return;
    }
    if (map.remotes.length) {
      const code = map.roomLabel();
      list.append(h('div.bm-head', {}, code ? `Drivers in room ${code}` : 'Drivers in your room'));
      for (const d of [...map.remotes].sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))) {
        const b = h('button.bm-row.bm-driver', { type: 'button', 'data-key': `d${d.id}` }, h('i', {}, d.name.charAt(0).toUpperCase()), h('span', {}, d.name), h('em', {}, fmtDist(Math.hypot(d.x - p.x, d.z - p.z))));
        b.style.setProperty('--c', d.color);
        this.pressable(b, () => this.picked?.driver === d.id, () => this.pickDriver(d.id, false));
        list.append(b);
      }
    }
    for (const q of this.groups) {
      const id = q.area.id, on = id === this.openArea, all = this.allOf === id;
      const b = h('button.bm-area', { type: 'button', 'aria-expanded': String(on), title: q.area.desc, 'data-key': `a${id}`, onclick: () => this.openUp(on ? '' : id, true) },
        h('i'), h('span', {}, q.area.name), h('em', {}, q.dist < 1 ? 'Here' : fmtDist(q.dist)));
      b.style.setProperty('--c', AREA_COLOUR[id] ?? '#fff');
      if (on) b.dataset.autofocus = '';
      list.append(b);
      if (!on) continue;
      const rows = all ? [...q.main, ...q.more].sort((x, y) => x.dist - y.dist) : q.main;
      const more = () => {
        this.allOf = id;
        this.renderList();
        list.querySelector<HTMLElement>(`[data-key="s${q.more[0].i}"]`)?.focus();
      };
      list.append(h('div.bm-places', {}, ...rows.map((r) => this.row(r)), q.more.length && !all ? h('button.bm-more', { type: 'button', onclick: more }, `${q.more.length} more`) : null));
    }
    list.scrollTop = top;
    if (key) list.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  }

  /** Everything the search box can find, listed when it is first used after the map opens. */
  private findable(): Findable[] {
    if (this.finds) return this.finds;
    const { map } = this, out: Findable[] = [], p = map.player;
    for (const a of map.areas) {
      const [x0, z0, x1, z1] = areaRect(a.id);
      out.push({ kind: 'area', name: a.name, sub: 'Area', x: (x0 + x1) / 2, z: (z0 + z1) / 2, spot: -1, id: a.id, also: plain(a.short) });
    }
    this.spots.forEach((s, i) => out.push({ kind: s.toll ? 'toll' : 'spot', name: s.name, sub: s.toll ? 'Toll plaza' : 'Fast travel', x: s.toll?.x ?? s.x, z: s.toll?.z ?? s.z, spot: i }));
    for (const m of map.monuments) out.push({ kind: 'sight', name: m.name, sub: 'Monument', x: m.x, z: m.z, spot: -1 });
    for (const s of map.stations) out.push({ kind: 'metro', name: s.name.replace(/ Metro Station$/i, ''), sub: 'Metro station', x: s.x, z: s.z, spot: -1, also: `${plain(s.name)} metro station` });
    for (const b of map.blips) if (b.kind !== 'checkpoint' && b.label) out.push({ kind: 'event', name: b.label, sub: EVENT_ICON[b.event ?? '']?.name ?? 'Event', x: b.x, z: b.z, spot: -1 });
    for (const q of map.graph.places) out.push({ kind: 'place', name: q.name, sub: q.kind === 'flyover' ? 'Flyover' : q.kind === 'worship' ? 'Place of worship' : 'Place', x: q.x, z: q.z, spot: -1 });
    for (const [name, kind, x, z] of this.names) out.push({ kind: 'place', name, sub: kind, x, z, spot: -1 });
    // Each street once, where it is nearest.
    const near = new Map<string, { x: number; z: number; d: number }>();
    for (const e of map.graph.edges) {
      if (!e.name) continue;
      const i = e.xs.length >> 1, x = e.xs[i], z = e.zs[i], d = Math.hypot(x - p.x, z - p.z), had = near.get(e.name);
      if ((!had || d < had.d) && map.inMap(x, z)) near.set(e.name, { x, z, d });
    }
    for (const [name, q] of near) out.push({ kind: 'street', name: name.split(';')[0], sub: 'Street', x: q.x, z: q.z, spot: -1 });
    return (this.finds = out.filter((f) => f.kind === 'area' || map.inMap(f.x, f.z)));
  }
  private finds: Findable[] | null = null;
  /** Colonies, markets, hospitals, parks (scripts/map/search-index.ts): fetched when the map is first opened. */
  private names: [string, string, number, number][] = [];
  private namesAsked = false;

  private foundRow(f: Findable & { dist: number }, n: number) {
    const area = f.kind === 'area' ? '' : areaAt(f.x, f.z).short, row = `f${n}`;
    const b = h('button.bm-row.bm-found', { type: 'button', 'data-key': row }, h('i', { class: `k-${f.kind}` }, FOUND_ICON[f.kind]), h('span', {}, f.name, h('small', {}, area ? `${f.sub} · ${area}` : f.sub)), h('em', {}, fmtDist(f.dist)));
    if (f.kind === 'area') {
      b.style.setProperty('--c', AREA_COLOUR[f.id!] ?? '#fff');
      b.onfocus = () => this.flyToArea(f.id!);
      b.onclick = () => {
        this.find.value = '';
        this.openUp(f.id!, true);
        this.list.querySelector<HTMLElement>('.bm-area[aria-expanded="true"]')?.focus({ preventScroll: true });
      };
      return b;
    }
    this.pressable(b, () => this.picked?.row === row, () => {
      this.pick({ id: f.spot >= 0 ? `spot:${f.spot}` : `found:${f.name}`, x: f.x, z: f.z, title: f.name, sub: area ? `${f.sub}, ${area}` : f.sub, spot: f.spot, driver: -1, row });
      this.flyTo(f.x, f.z, Math.max(f.kind === 'street' ? 0.9 : 0.6, this.glide?.k ?? this.view.k));
    });
    return b;
  }

  private row(r: PlaceRow) {
    const b = h('button.bm-row', { type: 'button', 'data-key': `s${r.i}` }, h('span', {}, r.name), h('em', {}, fmtDist(r.dist)));
    b.classList.toggle('sel', this.picked?.spot === r.i);
    b.onpointerenter = (e) => e.pointerType !== 'touch' && (this.hoverSpot = r.i);
    b.onpointerleave = () => (this.hoverSpot = -1);
    this.pressable(b, () => this.picked?.spot === r.i, () => this.pickSpot(r.i, true));
    return b;
  }

  /**
   * A row of the list: reaching it with the arrows or the D-pad, or clicking it, shows it on the
   * map; pressing it once it is showing travels there.
   */
  private pressable(b: HTMLButtonElement, showing: () => boolean, show: () => void) {
    let was = false;
    // (Returning false from this would stop the click from focusing the row.)
    b.onpointerdown = () => void (was = showing());
    b.onfocus = () => !showing() && show();
    // (A press with the keyboard or a controller has no click count.)
    b.onclick = (e) => {
      if (e.detail === 0 ? showing() : was) this.travel();
      else if (!showing()) show();
    };
  }

  private openUp(id: string, fly = false) {
    this.openArea = id;
    this.allOf = '';
    this.pick(null);
    this.renderList();
    if (!id) return;
    if (fly) this.flyToArea(id);
    const at = this.list.querySelector<HTMLElement>('.bm-area[aria-expanded="true"]');
    at?.nextElementSibling?.scrollIntoView({ block: 'nearest' });
    at?.scrollIntoView({ block: 'nearest' });
  }

  /** Keys in the search box: every way out of it works, and Enter shows the best match. */
  private findKey(e: KeyboardEvent) {
    const first = () => this.list.querySelector<HTMLElement>('.bm-row, .bm-area')?.focus();
    if (e.key === 'Enter' || e.key === 'ArrowDown') first();
    else if (e.key === 'Escape') {
      if (this.find.value) (this.find.value = ''), this.renderList();
      else this.find.blur();
    } else if (e.key === 'Tab') this.find.value ? first() : this.toggle();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  // --- Legend, prompts ----------------------------------------------------------------------------

  /** Legend: each layer with its icon; click to show or hide it. */
  private renderLegend() {
    const { map } = this;
    const some: Record<LayerKey, unknown> = {
      you: 1, waypoint: 1, event: map.blips.some((b) => b.kind !== 'checkpoint'), checkpoint: map.checkpoints.length, travel: this.spots.length, metro: map.stations.length,
      trains: map.trains.length, planes: 1, ramps: map.ramps.length, landmark: map.monuments.length, places: 1, players: map.remotes.length,
    };
    const folded = !this.legendOpen;
    this.legend.classList.toggle('folded', folded);
    this.legend.replaceChildren(h('button.bl-title', { type: 'button', 'aria-expanded': String(!folded), html: `<span>Legend</span>${svg(folded ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6')}`, onclick: () => {
      this.legendOpen = folded;
      localStorage.setItem('carwala.legendOpen', String(folded));
      this.renderLegend();
      this.resize();
      this.legend.querySelector('button')?.focus();
    } }));
    if (folded) return;
    for (const l of LAYERS) {
      if (!some[l.key]) continue;
      const on = this.layers[l.key];
      const row = h('button.bl-row', { type: 'button', 'aria-pressed': String(on), 'data-key': l.key, title: `${on ? 'Hide' : 'Show'} ${l.label.toLowerCase()}`, onclick: () => {
        this.layers[l.key] = !on;
        localStorage.setItem('carwala.mapLayers', JSON.stringify(this.layers));
        this.laidOut = 0;
        this.renderLegend();
        this.legend.querySelector<HTMLElement>(`[data-key="${l.key}"]`)?.focus();
      } }, h('i', { style: { background: l.color, color: l.key === 'metro' ? '#fff' : '#111' }, html: l.glyph }), h('span', {}, l.label));
      row.classList.toggle('off', !on);
      this.legend.append(row);
    }
  }

  /** The line of what does what, for the device in use. */
  private renderHint() {
    const d = this.map.device(), k = d.pad ? 'pad' : d.touch ? 'touch' : d.key;
    if (k === this.hintFor) return;
    this.hintFor = k;
    const rows = d.pad ? [['D-pad', 'Pick a place'], ['Right stick', 'Move'], ['LB RB', 'Zoom'], ['X', 'Waypoint'], ['Y', 'Clear it'], ['B', 'Close']]
      : d.touch ? []
      : [['Click', 'Waypoint'], ['Right-click', 'Clear it'], ['Arrows', 'Pick a place'], ['W A S D', 'Move'], ['Wheel', 'Zoom'], [d.key, 'Close']];
    this.hint.replaceChildren(...rows.map(([a, b]) => h('span', {}, h('kbd', {}, a), b)));
    this.el.classList.toggle('pad', d.pad);
  }

  // --- Input --------------------------------------------------------------------------------------

  /** Once a frame while the map is open, for a controller. */
  pad(dt: number) {
    this.renderHint();
    this.clear.hidden = !this.map.routeTarget;
    if (!this.map.device().pad) return;
    const mx = this.room.x + this.room.w / 2, my = this.room.y + this.room.h / 2;
    padNav.poll(dt, this.el, {
      back: () => (this.picked && this.fromMap ? this.pick(null) : void this.toggle()),
      tab: (d) => this.zoomBy(d > 0 ? 1.7 : 1 / 1.7),
      x: () => (this.picked ? this.waypointHere() : this.clickMap(mx, my)),
      alt: () => this.map.onWaypoint(null),
    });
    if (!this.open) return;
    // The right stick moves the map under the cross; coming to rest on a marker opens its card.
    const a = readPad()?.axes, pushing = Math.hypot(a?.[2] ?? 0, a?.[3] ?? 0) > 0.18;
    if (pushing) {
      this.pick(null);
      this.steered = true;
    } else if (this.steered && Math.hypot(this.pan.x, this.pan.y) < 0.05) {
      this.steered = false;
      pickHit(this.hits.filter((t) => t.pick), mx, my, 8)?.pick!();
    }
  }
  private steered = false;

  private bindKeys() {
    const typing = (t: EventTarget | null) => t instanceof HTMLInputElement;
    // Enter or Space on a button presses it, and only that (the game would also read Enter as
    // "start the event here" once the map has closed). Escape shuts a card before the map.
    window.addEventListener('keydown', (e) => {
      if (!this.open) return;
      const t = e.target as HTMLElement;
      if (this.el.contains(t) && t.matches('button') && /^(Enter|NumpadEnter|Space)$/.test(e.code)) e.stopPropagation();
      if (e.key === 'Escape' && this.picked && this.fromMap && !typing(t)) {
        e.preventDefault();
        e.stopPropagation();
        this.pick(null);
      }
    }, true);
    window.addEventListener('keydown', (e) => {
      if (!this.open || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (arrowNav(e, this.el)) return;
      if (/^Key[WASD]$/.test(e.code)) {
        this.held.add(e.code);
        this.pick(null);
      } else if (e.key === '+' || e.key === '=') this.zoomBy(1.4);
      else if (e.key === '-') this.zoomBy(1 / 1.4);
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.held.clear());
  }

  private bindPointer() {
    const { canvas } = this;
    let drag: { x: number; y: number; far: number } | null = null;
    // Fingers down, by pointer id: one drags, two pinch.
    const down = new Map<number, { x: number; y: number }>();
    let tapped = { title: '', t: 0 };
    const roll = (e: PointerEvent) => (e.pointerType === 'touch' ? 9 : 4);
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (down.size > 1) {
        if (drag) drag.far = 99;
        return;
      }
      drag = { x: e.clientX, y: e.clientY, far: 0 };
      // The keyboard goes back to the map from the search box or the list.
      if (this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    });
    canvas.addEventListener('pointermove', (e) => {
      this.hover = e.pointerType === 'touch' ? null : { x: e.clientX, y: e.clientY };
      const mine = down.get(e.pointerId), v = this.view;
      if (mine && down.size === 2) {
        const other = [...down].find(([id]) => id !== e.pointerId)![1];
        const was = Math.hypot(mine.x - other.x, mine.y - other.y), is = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        // The spot between the fingers stays between them.
        const at = screenToWorld(this.now(), (mine.x + other.x) / 2, (mine.y + other.y) / 2);
        mine.x = e.clientX;
        mine.y = e.clientY;
        this.glide = this.zoomTo = null;
        this.moved = performance.now();
        v.k = this.limit((v.k * is) / Math.max(20, was));
        const to = screenToWorld(this.now(), (mine.x + other.x) / 2, (mine.y + other.y) / 2);
        v.cx += at[0] - to[0];
        v.cz += at[1] - to[1];
        return;
      }
      if (mine) (mine.x = e.clientX), (mine.y = e.clientY);
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.far += Math.abs(dx) + Math.abs(dy);
      // (A finger rolls a little on a tap.)
      if (drag.far > roll(e)) {
        this.glide = this.zoomTo = null;
        this.moved = performance.now();
        // Map x runs right to left on the screen.
        v.cx += dx / v.k;
        v.cz += dy / v.k;
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    canvas.addEventListener('pointercancel', (e) => {
      down.delete(e.pointerId);
      drag = null;
    });
    canvas.addEventListener('pointerup', (e) => {
      down.delete(e.pointerId);
      // One finger of two lifted: the other goes on dragging from where it is.
      const left = [...down.values()][0];
      if (left) return void (drag = { ...left, far: 99 });
      const tap = drag && drag.far <= roll(e) && e.button === 0;
      drag = null;
      if (!tap) return;
      const hit = pickHit(this.hits.filter((t) => t.pick), e.clientX, e.clientY, e.pointerType === 'touch' ? 12 : 4);
      if (!hit) return this.clickMap(e.clientX, e.clientY);
      const twice = tapped.title === hit.title && performance.now() - tapped.t < 420 && !!this.picked;
      tapped = { title: hit.title, t: performance.now() };
      if (twice) this.travel();
      else hit.pick!();
    });
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.pick(null);
      this.map.onWaypoint(null);
    });
    // Zooms about the pointer, eased. Trackpads send many small steps, a mouse wheel a few big
    // ones: both end up at the same rate.
    this.el.addEventListener('wheel', (e) => {
      if ((e.target as HTMLElement).closest('.bm-panel, .bigmap-legend')) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      this.zoomBy(Math.exp(-Math.max(-300, Math.min(300, dy)) * 0.0022), e.clientX, e.clientY);
    }, { passive: false });
    canvas.addEventListener('pointerleave', () => (this.hover = null));
    window.addEventListener('resize', () => this.open && this.resize());
  }

  // --- Drawing ------------------------------------------------------------------------------------

  draw(frameDt: number) {
    const { g, map, W, H, layers: L, dpr } = this, now = performance.now();
    const dt = Math.min(0.1, this.last ? (now - this.last) / 1000 : frameDt);
    this.last = now;
    if (map.blips !== this.builtFor) this.build();
    if (map.remotes.map((r) => r.id).join() !== this.driversKey) this.renderList();
    this.moveView(dt);
    this.followView(now);
    const v = this.view, k = v.k, vw = this.now();
    const S: Project = (x, z) => worldToScreen(vw, x, z);
    const off = (x: number, y: number, m = 60) => x < -m || x > W + m || y < -m || y > H + m;
    const hits = this.hits;
    hits.length = 0;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    // All of Delhi as one square, grey where nothing is built, with faint hatching that moves with the map.
    const bounds = map.graph.bounds, [ox, oy] = S(bounds[2], bounds[3]), q = this.square, [ql, qt] = S(q[2], q[3]), qs = (q[2] - q[0]) * k;
    g.fillStyle = '#15181b';
    g.fillRect(0, 0, W, H);
    this.grey ??= this.greyPattern();
    this.grey?.setTransform(new DOMMatrix([1, 0, 0, 1, ql, qt]));
    g.fillStyle = this.grey ?? COLORS.unbuilt;
    g.fillRect(ql, qt, qs, qs);

    // The city's picture, with a cool wash over it for the pause-map look.
    const s = k / SCALE;
    g.imageSmoothingEnabled = true;
    g.save();
    g.translate(ox, oy);
    g.scale(s, s);
    map.tiles.begin();
    map.tiles.draw(g, map.tiles.levelFor(k * dpr, W * dpr, H * dpr), -ox / s, -oy / s, W / s, H / s);
    g.restore();
    g.fillStyle = 'rgba(30, 70, 120, 0.2)';
    for (const [x0, z0, x1, z1] of map.land) {
      const [l, t] = S(x1, z1);
      g.fillRect(l, t, (x1 - x0) * k, (z1 - z0) * k);
    }
    g.lineWidth = 2;
    g.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    g.strokeRect(ql, qt, qs, qs);
    this.drawUnbuilt(S, k);
    this.drawAreas(S, k);

    if (L.waypoint && map.route) routeLine(g, map.route, (x) => W / 2 + (v.cx - x) * k, (z) => H / 2 + (v.cz - z) * k, 5, 2, v.cx, v.cz, Math.max(W, H) / 2 / k + 20);
    // Trains, ramps and parked planes are close-in details: with the whole city in view they would bury it.
    if (L.trains && k > 0.08) for (const t of map.trains) {
      const [x, y] = S(t.x, t.z);
      if (!off(x, y)) train(g, x, y, t, k < 0.15 ? 3 : 4.5);
    }
    if (L.planes) for (const p of map.planes) {
      const up = p.y > 3;
      if (p.y < -100 || (!up && k < 0.07) || p.x < q[0] || p.x > q[2] || p.z < q[1] || p.z > q[3]) continue;
      const [x, y] = S(p.x, p.z);
      if (off(x, y)) continue;
      const r = up ? 9 : Math.max(3.5, Math.min(13, 24 * k));
      plane(g, x, y, Math.atan2(-Math.cos(p.yaw), -Math.sin(p.yaw)) + Math.PI / 2, r, up ? FLYING : GROUNDED);
      if (up || k > 0.3) hits.push({ x, y, r, title: 'Plane', sub: up ? 'In the air' : 'On the ground' });
    }
    if (L.ramps && k > 0.35) for (const r of map.ramps) {
      const [x, y] = S(r.x, r.z);
      if (off(x, y)) continue;
      ramp(g, x, y, r.yaw, 7);
      hits.push({ x, y, r: 9, title: 'Stunt ramp', sub: 'Jump it from either end' });
    }
    this.drawItems(S, k, dt);
    this.drawCheckpoints(S, now);
    if (L.players) for (const d of map.remotes) {
      const [x, y] = S(d.x, d.z);
      if (off(x, y)) continue;
      arrow(g, x, y, Math.atan2(-Math.cos(d.yaw), -Math.sin(d.yaw)) + Math.PI / 2, d.color, 11);
      if (this.picked?.driver !== d.id) this.pill(x, y - 24, d.host ? `${d.name} · host` : d.name, d.color, '#0b0d12');
      hits.push({ x, y: y - 8, r: 16, title: d.name, sub: 'Driver in your room', pick: () => this.pickDriver(d.id, true) });
    }
    if (L.waypoint && map.routeTarget) {
      const t = map.routeTarget, [x, y] = S(t.x, t.z), dist = fmtDist(map.waypointDist());
      disc(g, x, y, 10, ROUTE, '★');
      this.pill(x + 16 + (this.width(FONT.metro, dist) + 14) / 2, y, dist, 'rgba(8, 10, 14, 0.9)', '#fff');
      hits.push({ x, y, r: 12, title: 'Waypoint', sub: `${dist} by road` });
    }
    if (this.picked) this.drawPicked(S, now);
    if (L.you) {
      const [x, y] = S(map.player.x, map.player.z);
      g.beginPath();
      g.arc(x, y, 20 + 4 * Math.sin(now / 300), 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,255,255,0.14)';
      g.fill();
      arrow(g, x, y, Math.atan2(-Math.cos(map.player.yaw), -Math.sin(map.player.yaw)) + Math.PI / 2, '#fff', 11);
      if (k < 0.1) this.pill(x, y - 24, 'You', '#fff', '#0b0d12');
      hits.push({ x, y, r: 12, title: 'You', sub: '' });
    }
    this.drawScale(k);
    this.drawHead();
    this.drawPointer();
  }

  /** Once the player has moved the map and it rests, the list opens the area in view. */
  private followView(now: number) {
    if (!this.moved || now - this.moved < 260 || this.zoomTo) return;
    this.moved = 0;
    const act = document.activeElement;
    if (this.picked || this.view.k < this.whole.k * 1.8 || this.find.value || (act && this.panel.contains(act))) return;
    const id = areaAt(...this.middle()).id;
    if (id !== this.openArea && this.groups.some((q) => q.area.id === id)) this.openUp(id);
  }

  private greyPattern() {
    const c = document.createElement('canvas');
    c.width = c.height = 12;
    const g = c.getContext('2d')!;
    g.fillStyle = COLORS.unbuilt;
    g.fillRect(0, 0, 12, 12);
    g.strokeStyle = 'rgba(0, 0, 0, 0.13)';
    g.lineWidth = 1.5;
    g.beginPath();
    for (const o of [-12, 0, 12]) {
      g.moveTo(o - 1, 13);
      g.lineTo(o + 13, -1);
    }
    g.stroke();
    return this.g.createPattern(c, 'repeat');
  }

  /** Says what the grey is, in the widest part of it. */
  private drawUnbuilt(S: Project, k: number) {
    const { g } = this, o = this.open0, [x, y] = S(o.x, o.z), w = this.width(FONT.place, UNBUILT);
    if (o.r * k * 2 < w + 16) return;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = FONT.place;
    g.fillStyle = 'rgba(255, 255, 255, 0.5)';
    g.fillText(UNBUILT, x, y);
  }

  /** The areas, tinted in their colours while the whole city is in view; the one under the pointer brighter. */
  private drawAreas(S: Project, k: number) {
    const { g, map } = this, fade = Math.max(0, Math.min(1, (0.26 - k) / 0.1));
    if (!fade) return;
    const at = this.hover ? screenToWorld(this.now(), this.hover.x, this.hover.y) : null;
    g.lineWidth = 1;
    for (const a of map.areas) {
      const b = areaRect(a.id), c = AREA_COLOUR[a.id], [l, t] = S(b[2], b[3]), [r, d] = S(b[0], b[1]);
      const hot = at && at[0] > b[0] && at[0] < b[2] && at[1] > b[1] && at[1] < b[3];
      g.globalAlpha = fade * (hot ? 0.22 : 0.1);
      g.fillStyle = c;
      g.fillRect(l, t, r - l, d - t);
      g.globalAlpha = fade * 0.75;
      g.strokeStyle = c;
      g.strokeRect(l + 0.5, t + 0.5, r - l - 1, d - t - 1);
      g.globalAlpha = 1;
      if (k < AREA_K) this.hits.push({ x: (l + r) / 2, y: (t + d) / 2, r: 34, title: a.name, sub: a.desc, pick: () => this.openUp(a.id, true) });
    }
  }

  private drawItems(S: Project, k: number, dt: number) {
    const { g, W, H, hits } = this, step = Math.min(1, dt * 9);
    this.measure();
    this.layout(k);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    // Last first, so that what matters most is on top.
    for (let n = this.items.length - 1; n >= 0; n--) {
      const i = this.items[n];
      if (!i.a && !i.n && !i.icon && !i.named) continue;
      const x = W / 2 + (this.view.cx - i.x) * k, y = H / 2 + (this.view.cz - i.z) * k;
      if (x < -160 || x > W + 160 || y < -60 || y > H + 60) {
        // (Off the screen there is nothing to fade.)
        i.a = +i.icon;
        i.n = +i.named;
        continue;
      }
      i.a += Math.max(-step, Math.min(step, +i.icon - i.a));
      i.n += Math.max(-step, Math.min(step, +i.named - i.n));
      if (i.n > 0.02 && this.picked?.id !== i.id) {
        g.globalAlpha = i.n;
        g.font = i.font;
        if (i.kind === 'street') {
          g.save();
          g.translate(x, y);
          g.rotate(i.angle);
          this.write(i.text, 0, 0, i.colour, 3);
          g.restore();
        } else this.write(i.text, x + i.dx, y + i.dy, i.kind === 'metro' ? '#fff' : i.colour, i.kind === 'area' ? 5 : 3.5);
      }
      if (i.a > 0.02) {
        const r = this.iconR(i, k);
        g.globalAlpha = i.a;
        this.drawIcon(i, x, y, r);
        if (i.icon) hits.push({ x, y, r: Math.max(8, r + 1), title: i.title, sub: i.sub, pick: () => (i.spot >= 0 ? this.pickSpot(i.spot, false, true) : this.pick({ id: i.id, x: i.x, z: i.z, title: i.title, sub: i.sub, spot: -1, driver: -1 }, true)) });
      }
      g.globalAlpha = 1;
    }
    // The row under the pointer is always marked, even where its icon had no room.
    const s = this.spots[this.hoverSpot];
    if (s) {
      const [x, y] = S(s.x, s.z);
      disc(g, x, y, 13, '#fff');
      disc(g, x, y, 10, TRAVEL, '»');
    }
  }

  private write(text: string, x: number, y: number, colour: string, rim: number) {
    const g = this.g;
    g.lineWidth = rim;
    g.strokeStyle = 'rgba(6, 10, 16, 0.85)';
    g.strokeText(text, x, y);
    g.fillStyle = colour;
    g.fillText(text, x, y);
  }

  private drawIcon(i: Item, x: number, y: number, r: number) {
    const g = this.g;
    if (i.kind === 'spot') return i.sub === 'Toll plaza' ? disc(g, x, y, r, TOLL, r > 5 ? '₹' : '') : disc(g, x, y, r, TRAVEL, r > 5 ? '»' : '');
    if (i.kind === 'sight') return monument(g, x, y, r);
    if (i.kind === 'metro') {
      // The line's colour round the M.
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fillStyle = '#c8102e';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = i.colour;
      g.stroke();
      g.fillStyle = '#fff';
      g.font = `800 ${Math.round(r * 1.3)}px ${UI}`;
      g.fillText('M', x, y + 0.5);
      return;
    }
    const b = i.blip;
    if (!b) return;
    // A rounded badge in the colour of its kind, ringed in the medal's colour once won.
    const ic = EVENT_ICON[b.event ?? ''];
    if (r < 6) return disc(g, x, y, r, ic?.color ?? b.color);
    g.beginPath();
    g.roundRect(x - r, y - r, r * 2, r * 2, r * 0.55);
    g.fillStyle = ic?.color ?? b.color;
    g.fill();
    g.lineWidth = 2.5;
    g.strokeStyle = b.color !== '#ff8a1f' && ic ? b.color : 'rgba(0,0,0,0.8)';
    g.stroke();
    g.fillStyle = '#111';
    g.font = `800 ${Math.round(r * 1.2)}px system-ui, sans-serif`;
    g.fillText(ic?.glyph ?? b.glyph ?? '', x, y + 1);
  }

  /** The active event: every checkpoint, numbered, joined by the race line. */
  private drawCheckpoints(S: Project, now: number) {
    const { g } = this, cps = this.map.checkpoints;
    if (!this.layers.checkpoint || !cps.length) return;
    const pts = cps.map((c) => S(c.x, c.z));
    g.setLineDash([10, 7]);
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(255, 176, 32, 0.85)';
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
    g.setLineDash([]);
    cps.forEach((c, i) => {
      const [x, y] = pts[i], next = c.state === 'next';
      disc(g, x, y, next ? 11 * (1 + 0.2 * Math.sin(now / 180)) : 9, c.state === 'done' ? '#7b7b7b' : next ? '#ffb020' : '#b98025');
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#111';
      g.font = `800 12px ${UI}`;
      g.fillText(c.state === 'done' ? '✓' : String(i + 1), x, y + 0.5);
      this.hits.push({ x, y, r: 11, title: `Checkpoint ${i + 1}`, sub: c.state === 'done' ? 'Cleared' : next ? 'Next' : 'To come' });
    });
  }

  private pill(x: number, y: number, text: string, back: string, ink: string) {
    const g = this.g, w = this.width(FONT.metro, text) + 14;
    g.fillStyle = back;
    g.beginPath();
    g.roundRect(x - w / 2, y - 10, w, 20, 4);
    g.fill();
    g.fillStyle = ink;
    g.font = FONT.metro;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, x, y + 0.5);
  }

  /** The place picked: a ring going out from it, and its card just above (or below, near the top). */
  private drawPicked(S: Project, now: number) {
    const { g, room, card, cardSize: c } = this, p = this.picked!;
    const live = p.driver >= 0 && this.map.remotes.find((r) => r.id === p.driver);
    if (live) (p.x = live.x), (p.z = live.z);
    const [x, y] = S(p.x, p.z), wave = ((now - this.pickedAt) / 1300) % 1;
    g.beginPath();
    g.arc(x, y, 12 + wave * 26, 0, Math.PI * 2);
    g.lineWidth = 3 * (1 - wave);
    g.strokeStyle = `rgba(255, 255, 255, ${1 - wave})`;
    g.stroke();
    if (p.spot >= 0) {
      disc(g, x, y, 14, '#fff');
      disc(g, x, y, 11, TRAVEL, '»');
    } else {
      g.beginPath();
      g.arc(x, y, 14, 0, Math.PI * 2);
      g.lineWidth = 2.5;
      g.strokeStyle = '#fff';
      g.stroke();
    }
    const show = x > room.x - 10 && x < room.x + room.w + 10 && y > room.y && y < room.y + room.h;
    if (show !== c.shown) {
      card.classList.toggle('show', (c.shown = show));
      // Enter or A does what the card offers first.
      if (show && this.fromMap) card.querySelector('button')?.focus({ preventScroll: true });
    }
    if (!show) return;
    const cx = Math.max(room.x + 8, Math.min(room.x + room.w - c.w - 8, x - c.w / 2));
    const cy = y - 24 - c.h > 58 ? y - 24 - c.h : Math.min(room.y + room.h - c.h - 8, y + 24);
    card.style.transform = `translate(${Math.round(cx)}px, ${Math.round(cy)}px)`;
  }

  /** Scale bar and north, bottom right. */
  private drawScale(k: number) {
    const { g, W, H } = this;
    if (H < 460 || W < 700) return;
    const m = [50, 100, 250, 500, 1000, 2000, 5000].find((q) => q * k >= 70) ?? 10000;
    const w = m * k, x = W - 30 - w, y = H - 116;
    g.fillStyle = 'rgba(4, 6, 10, 0.7)';
    g.fillRect(x - 34, y - 21, w + 44, 32);
    g.fillStyle = '#fff';
    g.fillRect(x, y, w, 2.5);
    g.fillRect(x, y - 5, 2, 7.5);
    g.fillRect(x + w - 2, y - 5, 2, 7.5);
    g.font = FONT.metro;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(m >= 1000 ? `${m / 1000} km` : `${m} m`, x + w / 2, y - 10);
    g.fillText('N', x - 18, y + 4);
    g.fillStyle = '#ff6a5e';
    g.beginPath();
    g.moveTo(x - 18, y - 17);
    g.lineTo(x - 13, y - 5);
    g.lineTo(x - 23, y - 5);
    g.fill();
  }

  private drawHead() {
    const t = this.map.header?.();
    if (!t) return;
    const key = `${t.title}|${t.sub}|${t.coins}`;
    if (key === this.headText) return;
    this.headText = key;
    this.head.replaceChildren(h('b', {}, t.title), h('span', {}, t.sub), h('em', {}, t.coins));
  }

  /** What is under the pointer, and the pointer itself: a ring with four ticks, wider over a marker. */
  private drawPointer() {
    const { g, hover, W, H, tip } = this;
    const hit = hover && pickHit(this.hits, hover.x, hover.y);
    this.canvas.style.cursor = hover ? 'none' : '';
    if (!hover || !hit) tip.classList.remove('show');
    if (!hover) return;
    if (hit) {
      const key = `${hit.title}|${hit.sub}`;
      if (tip.dataset.key !== key) {
        tip.dataset.key = key;
        tip.replaceChildren(h('b', {}, hit.title), hit.sub ? h('span', {}, hit.sub) : '');
      }
      // On the other side of the pointer near the right or bottom edge.
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      const tx = hover.x + 16 + tw > W - 8 ? hover.x - 16 - tw : hover.x + 16, ty = hover.y + 14 + th > H - 8 ? hover.y - 14 - th : hover.y + 14;
      tip.style.transform = `translate(${Math.round(tx)}px, ${Math.round(ty)}px)`;
      tip.classList.add('show');
    }
    const { x, y } = hover, r = hit ? 13 : 9;
    g.beginPath();
    g.moveTo(x + r, y);
    g.arc(x, y, r, 0, Math.PI * 2);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      g.moveTo(x + dx * (r + 3), y + dy * (r + 3));
      g.lineTo(x + dx * (r + 9), y + dy * (r + 9));
    }
    g.lineWidth = 3.5;
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.stroke();
    g.lineWidth = 1.6;
    g.strokeStyle = '#fff';
    g.stroke();
  }
}
