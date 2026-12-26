import type { RoadGraph } from '../world/delhi/RoadGraph';
import { AREAS, areaRect, type Area } from '../world/zones';
import { BigMap } from './BigMap';
import { fmtDist, plain, routeLeft, type Rect, type Spot } from './delhiMap';
import { MapTiles, RADAR_LEVEL, SCALE } from './MapTiles';
import { arrow, disc, monument, plane, ramp, routeLine, train, FLYING, GROUNDED, ROUTE, TOLL, TRAVEL, type TrainDot } from './mapIcons';
import { COLORS } from './mapPaint';
import './bigmap.css';

export type { TrainDot } from './mapIcons';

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

export interface Monument {
  name: string;
  x: number;
  z: number;
}

/** Map places that are monuments: tagged landmarks, plus forts, gates, mosques, temples and the like. */
const MONUMENT = /\b(fort|gate|masjid|mantar|mandir|temple|gurudwara|church|tomb|minar|qila|darwaza|maqbara)\b/i;

function monumentsOf(places: RoadGraph['places']): Monument[] {
  const out: Monument[] = [];
  // Landmarks first so they win over a duplicate plain place of the same name.
  for (const p of [...places].sort((a, b) => Number(b.kind === 'landmark') - Number(a.kind === 'landmark'))) {
    if (p.kind !== 'landmark' && !MONUMENT.test(p.name)) continue;
    const name = p.name.replace(/ Astronomical Observatory/i, '').replace(/,\s*(New )?Delhi$/i, '').trim();
    if (out.some((m) => Math.hypot(m.x - p.x, m.z - p.z) < 60 || (m.name === name && Math.hypot(m.x - p.x, m.z - p.z) < 1500))) continue;
    out.push({ name, x: p.x, z: p.z });
  }
  return out;
}

const SIZE = 240;
/** The car's place on the radar: below the middle, for more of the road ahead. */
const CX = SIZE / 2, CY = SIZE * 0.62;
/** Monuments off the radar shown on its rim: the nearest few within this many metres. */
const RIM_REACH = 1500, RIM_MAX = 4;
/** The same for the well-known places you can travel to. */
const HOT_REACH = 3000, HOT_MAX = 4;
/** Planes in the air are pinned to the rim from this far off. */
const PLANE_REACH = 2500;

/** The parts of the city this map has: all of them, or none when it is one part on its own. */
function areasOf(graph: RoadGraph): Area[] {
  const b = graph.bounds;
  const list = AREAS.filter(({ id }) => {
    const r = areaRect(id);
    return r[0] > b[0] - 80 && r[1] > b[1] - 80 && r[2] < b[2] + 80 && r[3] < b[3] + 80;
  });
  return list.length > 1 ? list : [];
}
/** Where there is ground. */
function landOf(graph: RoadGraph): Rect[] {
  const list = areasOf(graph);
  return list.length ? list.map((a) => areaRect(a.id)) : [graph.bounds];
}

/**
 * GTA-style radar: a rounded panel in the bottom-left that rotates with the camera, zooms out with
 * speed, shows blips and the GPS route. It also holds what both maps show; the full-screen map
 * (Tab) is in BigMap.ts, the picture under both in MapTiles.ts.
 */
export class Minimap {
  readonly el: HTMLDivElement;
  private g: CanvasRenderingContext2D;
  private label: HTMLDivElement;
  private prep: ReturnType<typeof Minimap.prepare>;
  private big: BigMap;
  private maxX: number;
  private maxZ: number;
  private zoom = 1;

  readonly graph: RoadGraph;
  readonly land: Rect[];
  readonly areas: Area[];
  /** Forts, tombs, mosques, gates: shown with their names on both maps. */
  readonly monuments: Monument[];
  /** The GPS route (x, z pairs) and the waypoint it leads to. */
  route: number[] | null = null;
  routeTarget: { x: number; z: number } | null = null;
  player = { x: 0, z: 0, yaw: 0 };

  blips: Blip[] = [];
  /** Gangs about (see Gangs.ts): dark dots on the radar, red and beating once they're after you. */
  gangs: readonly { x: number; z: number; hot: boolean }[] = [];
  /** Other drivers in the room. */
  remotes: RemoteDot[] = [];
  /** Live trains (set each frame by the game). */
  trains: TrainDot[] = [];
  /** Planes at the airport, on the ground and in the air (y < -100: out of the sky for now). */
  planes: readonly { x: number; y: number; z: number; yaw: number }[] = [];
  /** Stunt ramps: small hazard-yellow wedges, pointing the way they launch. */
  ramps: { x: number; z: number; yaw: number }[] = [];
  /** Named metro stations: drawn on the big map with their names. */
  stations: { name: string; x: number; z: number; colour: string }[] = [];
  /** The active event's checkpoints in order, for the big map (empty when none). */
  checkpoints: { x: number; z: number; state: 'done' | 'next' | 'todo' }[] = [];

  /** The city's fast-travel places, in each area the best-known first. */
  travel: (() => { here: string; spots: Spot[] }) | null = null;
  onTravel: (spot: number) => void = () => {};
  /** Travel to any other place: the nearest road to it. */
  onGo: (p: { x: number; z: number }, name: string) => void = () => {};
  /** Travel to another driver in your online room. */
  onPlayer: (id: number) => void = () => {};
  /** The room's code for the drivers list header (null in a public room). */
  roomLabel: () => string | null = () => null;
  /** Header of the big map: area, a sub-line (time, weather) and money. */
  header: (() => { title: string; sub: string; coins: string }) | null = null;
  /** Called when the player sets a waypoint on the big map (null = cleared). */
  onWaypoint: (p: { x: number; z: number } | null) => void = () => {};
  /** What the player holds: a controller, a touch screen, or a keyboard with the map on this key. */
  device: () => { pad: boolean; touch: boolean; key: string } = () => ({ pad: false, touch: false, key: 'Tab' });

  /**
   * The city's picture, started ahead of the map itself. Painting runs in a worker; `step` helps
   * it along where there is none, and returns true once the city can be shown.
   */
  static prepare(graph: RoadGraph) {
    let tiles: MapTiles | null = null;
    return {
      graph,
      get tiles() {
        return (tiles ??= new MapTiles(graph, landOf(graph)));
      },
      get drawn() {
        return !!tiles?.ready;
      },
      step(budgetMs: number) {
        this.tiles.slice(budgetMs);
        return this.drawn;
      },
    };
  }

  constructor(map: ReturnType<typeof Minimap.prepare>) {
    this.prep = map;
    this.graph = map.graph;
    this.land = landOf(map.graph);
    this.areas = areasOf(map.graph);
    [, , this.maxX, this.maxZ] = map.graph.bounds;
    this.monuments = monumentsOf(map.graph.places);
    this.el = document.createElement('div');
    this.el.className = 'minimap';
    const canvas = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = SIZE * dpr;
    this.g = canvas.getContext('2d')!;
    this.g.scale(dpr, dpr);
    this.label = document.createElement('div');
    this.label.className = 'minimap-street';
    this.el.append(canvas, this.label);
    document.body.append(this.el);
    this.big = new BigMap(this);
  }

  get tiles() {
    return this.prep.tiles;
  }
  get bigOpen() {
    return this.big.open;
  }
  toggleBig() {
    return this.big.toggle();
  }
  /** Once a frame while the big map is open: the controller picks places, pans and zooms. */
  bigPad(dt: number) {
    this.big.pad(dt);
  }

  /** Resolves once the city's picture is painted (while the shaders compile). */
  drawAhead(budgetMs = 45) {
    const { tiles } = this;
    const slice = () => {
      if (tiles.ready) return;
      tiles.slice(budgetMs);
      setTimeout(slice, 0);
    };
    slice();
    return tiles.whenReady();
  }

  setRoute(pts: number[] | null, target: { x: number; z: number } | null = null) {
    this.route = pts;
    this.routeTarget = target;
  }

  /** Street name under the car, shown under the radar. */
  setStreet(name: string) {
    if (this.label.textContent !== name) this.label.textContent = name;
  }

  /** Is (x, z) on the map? */
  inMap(x: number, z: number, pad = 0) {
    return this.land.some((b) => x >= b[0] - pad && x <= b[2] + pad && z >= b[1] - pad && z <= b[3] + pad);
  }

  /** How far the waypoint is: along the route while there is one, then straight on past its end. */
  waypointDist() {
    const t = this.routeTarget;
    if (!t) return 0;
    const r = this.route, p = this.player;
    if (!r || r.length < 4) return Math.hypot(t.x - p.x, t.z - p.z);
    return routeLeft(r, p.x, p.z) + Math.hypot(t.x - r[r.length - 2], t.z - r[r.length - 1]);
  }

  private px = (x: number) => (this.maxX - x) * SCALE;
  private pz = (z: number) => (this.maxZ - z) * SCALE;

  private sinceDrawn = 1;
  /**
   * Draws the radar, or the big map while that is open. `camX/camZ` is the camera's horizontal
   * forward direction: the radar rotates so that it points up.
   */
  update(x: number, z: number, yaw: number, camX: number, camZ: number, speed: number, dt: number) {
    this.player.x = x;
    this.player.z = z;
    this.player.yaw = yaw;
    if (this.bigOpen) return this.big.draw(dt);
    // Behind the pause menu the radar isn't on screen.
    if (document.body.classList.contains('in-menu')) return;
    // Drawn about 30 times a second: on a corner radar more isn't seen, and it costs as much as the physics.
    this.sinceDrawn += dt;
    if (this.sinceDrawn < 0.03) return;
    dt = this.sinceDrawn;
    this.sinceDrawn = 0;
    this.zoom += (1.35 - Math.min(0.75, Math.abs(speed) / 45) - this.zoom) * Math.min(1, dt * 2);
    this.drawRadar(x, z, yaw, camX, camZ);
  }

  // The radar's turn and zoom this frame, and a marker's place on it (after `at`).
  private cos = 1;
  private sin = 0;
  private sx = 0;
  private sy = 0;
  private at(x: number, z: number) {
    const k = this.zoom * SCALE, dx = (this.player.x - x) * k, dy = (this.player.z - z) * k;
    this.sx = CX + dx * this.cos - dy * this.sin;
    this.sy = CY + dx * this.sin + dy * this.cos;
  }
  private inside(m: number) {
    return this.sx > m && this.sx < SIZE - m && this.sy > m && this.sy < SIZE - m;
  }
  /** Moves the marker to the rim, `m` px in, along the line from the car. */
  private toRim(m: number) {
    const dx = this.sx - CX, dy = this.sy - CY;
    const t = Math.min((dx > 0 ? SIZE - m - CX : CX - m) / Math.max(Math.abs(dx), 1e-3), (dy > 0 ? SIZE - m - CY : CY - m) / Math.max(Math.abs(dy), 1e-3));
    this.sx = CX + dx * t;
    this.sy = CY + dy * t;
  }

  private rimAt = { x: 1e9, z: 1e9 };
  private rim = new Set<Monument>();
  /** The nearest well-known places, nearest first. */
  private hot: Spot[] = [];
  private tolls: { x: number; z: number }[] = [];
  /** Monuments that aren't one of those places under another name. */
  private others: Monument[] | null = null;
  /** The nearest monuments and places, worked out again every hundred metres or so. */
  private nearRim() {
    const { x, z } = this.player;
    if (Math.hypot(x - this.rimAt.x, z - this.rimAt.z) < 100) return;
    this.rimAt = { x, z };
    const d = (m: Monument) => Math.hypot(m.x - x, m.z - z);
    const spots = this.travel?.().spots ?? [];
    this.others ??= this.monuments.filter((m) => {
      const n = plain(m.name);
      return !spots.some((s) => Math.hypot(s.x - m.x, s.z - m.z) < 350 && (plain(s.name).includes(n) || n.includes(plain(s.name))));
    });
    this.rim = new Set(this.others.filter((m) => d(m) < RIM_REACH).sort((a, b) => d(a) - d(b)).slice(0, RIM_MAX));
    this.tolls = spots.flatMap((s) => (s.toll && d(s) < HOT_REACH ? [s.toll] : []));
    this.hot = spots.filter((s) => !s.toll && d(s) < HOT_REACH).sort((a, b) => d(a) - d(b)).slice(0, HOT_MAX);
  }

  private name(text: string, x: number, y: number, color: string) {
    const g = this.g;
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(0,0,0,0.85)';
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  }

  private drawRadar(x: number, z: number, yaw: number, camX: number, camZ: number) {
    const g = this.g, s = SIZE, k = this.zoom, now = performance.now();
    // Image-space angle of the camera's forward, rotated to point up.
    const rot = -Math.PI / 2 - Math.atan2(-camZ, -camX);
    this.cos = Math.cos(rot);
    this.sin = Math.sin(rot);
    g.save();
    g.clearRect(0, 0, s, s);
    // Rounded square mask.
    g.beginPath();
    g.roundRect(0, 0, s, s, 18);
    g.clip();
    g.fillStyle = COLORS.unbuilt;
    g.fillRect(0, 0, s, s);
    g.translate(CX, CY);
    g.rotate(rot);
    g.scale(k, k);
    g.translate(-this.px(x), -this.pz(z));
    g.imageSmoothingEnabled = true;
    // The farthest corner of the radar from the car.
    const reach = Math.hypot(CX, CY) / k;
    this.tiles.begin();
    this.tiles.draw(g, RADAR_LEVEL, this.px(x) - reach, this.pz(z) - reach, reach * 2, reach * 2, 1);
    const far = reach / SCALE + 40;
    if (this.route) routeLine(g, this.route, this.px, this.pz, 4 / k, 2, x, z, far);
    for (const t of this.trains) if (Math.abs(t.x - x) < far && Math.abs(t.z - z) < far) train(g, this.px(t.x), this.pz(t.z), t, 3.2 / k);
    for (const r of this.ramps) if (Math.abs(r.x - x) < far && Math.abs(r.z - z) < far) ramp(g, this.px(r.x), this.pz(r.z), r.yaw, 5 / k);
    g.restore();

    // Monuments: an icon with its name when on the radar, a small faded icon on the rim when near.
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    this.nearRim();
    for (const m of this.others ?? this.monuments) {
      if (Math.abs(m.x - x) > RIM_REACH + 150 || Math.abs(m.z - z) > RIM_REACH + 150) continue;
      this.at(m.x, m.z);
      if (this.inside(14)) {
        monument(g, this.sx, this.sy, 8);
        g.font = '600 10px system-ui, sans-serif';
        this.name(m.name, this.sx, this.sy + 15, '#ffe2a0');
      } else if (this.rim.has(m)) {
        this.toRim(11);
        g.globalAlpha = 0.7;
        monument(g, this.sx, this.sy, 5.5);
        g.globalAlpha = 1;
      }
    }
    this.drawHot(x, z);
    this.drawPlanes(x, z, rot);
    for (const b of this.blips) {
      this.at(b.x, b.z);
      if (!this.inside(10)) {
        if (!b.pinned) continue;
        this.toRim(12);
      }
      disc(g, this.sx, this.sy, b.size ?? 7, b.color, b.glyph);
    }
    // The waypoint: a star, pinned to the rim when it is off the radar, with how far it is.
    const t = this.routeTarget;
    if (t && this.big.layers.waypoint) {
      this.at(t.x, t.z);
      if (!this.inside(10)) this.toRim(12);
      disc(g, this.sx, this.sy, 7, ROUTE, '★');
      this.tag(this.sx, this.sy, fmtDist(this.waypointDist()), ROUTE);
    }
    for (const q of this.gangs) {
      this.at(q.x, q.z);
      if (!this.inside(10)) {
        if (!q.hot) continue;
        this.sx = Math.min(s - 12, Math.max(12, this.sx));
        this.sy = Math.min(s - 12, Math.max(12, this.sy));
      }
      disc(g, this.sx, this.sy, q.hot ? 9 + 1.5 * Math.sin(now / 110) : 8, q.hot ? '#ff3b3b' : '#f4efe6', '☠');
    }
    // Other drivers in the room: their heading and name on the radar, or their initial pinned to the rim.
    if (this.big.layers.players) for (const d of this.remotes) {
      this.at(d.x, d.z);
      if (this.inside(12)) {
        arrow(g, this.sx, this.sy, Math.atan2(-Math.cos(d.yaw), -Math.sin(d.yaw)) + rot + Math.PI / 2, d.color, 7.5);
        g.font = '700 10px system-ui, sans-serif';
        this.name(d.name, this.sx, this.sy - 14, d.color);
      } else {
        this.toRim(12);
        g.fillStyle = d.color;
        g.beginPath();
        g.arc(this.sx, this.sy, 8, 0, Math.PI * 2);
        g.fill();
        // A white ring marks a driver (event blips have dark rims).
        g.lineWidth = 2;
        g.strokeStyle = '#fff';
        g.stroke();
        g.fillStyle = '#0b0d12';
        g.font = '800 10px system-ui, sans-serif';
        g.fillText(d.name.charAt(0).toUpperCase(), this.sx, this.sy + 0.5);
      }
    }
    // The car (the map turns with the camera, so the arrow shows its heading against that).
    arrow(g, CX, CY, Math.atan2(-Math.cos(yaw), -Math.sin(yaw)) + rot + Math.PI / 2, '#ffffff', 9);
    // North on the rim: image up after the map's turn, pushed out to the panel edge.
    const nm = (s / 2 - 12) / Math.max(Math.abs(this.sin), Math.abs(this.cos));
    const mx = s / 2 + this.sin * nm, my = s / 2 - this.cos * nm;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.beginPath();
    g.arc(mx, my, 9, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = 'bold 11px system-ui, sans-serif';
    g.fillText('N', mx, my + 0.5);
  }

  /** The well-known places near by: named on the radar, or on its rim, the nearest with its name and distance. */
  private drawHot(x: number, z: number) {
    if (!this.big.layers.travel) return;
    const g = this.g;
    for (const t of this.tolls) {
      this.at(t.x, t.z);
      if (this.inside(12)) disc(g, this.sx, this.sy, 8, TOLL, '₹');
    }
    let next = true;
    for (const s of this.hot) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < 40) continue;
      this.at(s.x, s.z);
      if (this.inside(14)) {
        disc(g, this.sx, this.sy, 8, TRAVEL, '★');
        g.font = '700 10px system-ui, sans-serif';
        this.name(s.name, this.sx, this.sy + 15, '#c9fbf7');
        continue;
      }
      this.toRim(11);
      disc(g, this.sx, this.sy, next ? 7 : 6, TRAVEL, '★');
      // One label is enough to read at speed, and the waypoint's comes first.
      if (next && !this.routeTarget) this.tag(this.sx, this.sy, `${s.name.split(',')[0]} ${fmtDist(d)}`, TRAVEL);
      next = false;
    }
  }

  /** Planes: on the radar where they stand; those in the air also on its rim; from the rest of the city, the way to the airport. */
  private drawPlanes(x: number, z: number, rot: number) {
    if (!this.big.layers.planes) return;
    const g = this.g, [x0, z0, x1, z1] = areaRect('airport');
    if (this.areas.length && (x < x0 - 400 || x > x1 + 400 || z < z0 - 400 || z > z1 + 400)) {
      this.at((x0 + x1) / 2, (z0 + z1) / 2);
      this.toRim(12);
      g.fillStyle = 'rgba(8, 10, 14, 0.8)';
      g.beginPath();
      g.arc(this.sx, this.sy, 9, 0, Math.PI * 2);
      g.fill();
      plane(g, this.sx, this.sy, Math.PI / 4, 7, GROUNDED);
    }
    for (const p of this.planes) {
      if (p.y < -100 || Math.abs(p.x - x) > PLANE_REACH || Math.abs(p.z - z) > PLANE_REACH) continue;
      const up = p.y > 3;
      this.at(p.x, p.z);
      if (!this.inside(up ? 12 : -12)) {
        if (!up) continue;
        this.toRim(12);
      }
      plane(g, this.sx, this.sy, Math.atan2(-Math.cos(p.yaw), -Math.sin(p.yaw)) + rot + Math.PI / 2, up ? 11 : 13, up ? FLYING : GROUNDED);
    }
  }

  /**
   * A distance beside a radar marker: a dark pill with a coloured edge, on the side facing the
   * middle of the radar so it never hangs off the rim.
   */
  private tag(x: number, y: number, text: string, color: string) {
    const g = this.g, s = SIZE;
    g.font = '800 10.5px system-ui, sans-serif';
    const w = g.measureText(text).width + 12, h = 16;
    const tx = Math.max(4, Math.min(s - 4 - w, x - w / 2));
    const ty = Math.max(4, Math.min(s - 4 - h, y < s * 0.4 ? y + 11 : y - 11 - h));
    g.fillStyle = 'rgba(8, 10, 14, 0.88)';
    g.beginPath();
    g.roundRect(tx, ty, w, h, 4);
    g.fill();
    g.fillStyle = color;
    g.fillRect(tx, ty + 3, 2.5, h - 6);
    g.fillStyle = '#fff';
    g.fillText(text, tx + w / 2 + 1, ty + h / 2 + 0.5);
  }
}
