import * as THREE from 'three/webgpu';
import type { SimBridge } from '../../sim/SimBridge';
import type { RoadGate } from '../../city/Traffic';
import type { Game } from '../../game/Game';
import { carById } from '../../cars/catalog';
import type { Edge, RoadGraph } from './RoadGraph';
import type { Rail } from './Rail';
import { areaAt } from '../zones';
import type { Start } from '../spots';
import { CELL, Crossings, FAR, GateKit, Site, type Boom, type GateGame } from './Crossings';

/**
 * Toll plazas on the roads out to Gurugram: the Delhi-Gurugram Expressway (NH-48) by Rajokri, and the
 * Dwarka Expressway at Bijwasan, both on straights that no event uses. Found by place and class of
 * road, so a rebuilt map keeps them. (Names over the canopy: PLAZA_NAMES, in the same order.)
 */
const TOLLS = [
  { x: 6466, z: -7016, cls: 'motorway' },
  { x: 9930, z: -6504, cls: 'trunk' },
];

export const TOLL_FEE = 65;
/** Fastest a tag is read at: about 40 km/h (m/s). */
const READ_V = 11.4;
/** Booth islands: width, and from where to where along the road (m; the booth is at 0). */
const ISLAND = 1.7, NOSE = -11, TAIL = 9;
/** The boom's place, and where the tag reader starts to see a car's front. */
const BOOM_AT = 2.6, READ_FROM = -14;
const UP = 1.45;
const CANOPY = 5.9;

interface Lane {
  boom: Boom;
  /** Middle, left of the carriageway's centre line (m). */
  x: number;
  half: number;
  /** Seconds the boom still stays up. */
  hold: number;
  arrow: number;
  lamp: number;
}

/** One carriageway through a plaza. */
interface Way {
  /** Centre at the booths, and the unit heading of travel. */
  x: number;
  z: number;
  fx: number;
  fz: number;
  hw: number;
  lanes: Lane[];
  /** Where the car was along it last frame. */
  was: number;
}

interface Plaza {
  site: Site;
  x: number;
  z: number;
  ways: Way[];
  near: boolean;
}

export class Tolls {
  readonly root = new THREE.Group();
  readonly list: { x: number; z: number; name: string; lanes: number }[] = [];
  /** Where fast travel puts a car down: on the way in, with the plaza and its signs ahead. */
  readonly spots: Start[] = [];
  readonly stops: RoadGate[] = [];
  private plazas: Plaza[] = [];
  /** Seconds before a car can be charged (or told off) again. */
  private quiet = 0;

  constructor(private graph: RoadGraph, private sim: SimBridge, private kit: GateKit) {
    this.root.name = 'toll-plazas';
    const arm = kit.arm(false);
    TOLLS.forEach((t, i) => this.make(t, i, arm));
  }

  private make(t: (typeof TOLLS)[number], index: number, arm: THREE.BufferGeometry) {
    const { graph, sim } = this, tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    // The two carriageways here: the nearest one, and the nearest going the other way.
    const roads: { e: Edge; s: number; x: number; z: number; dx: number; dz: number }[] = [];
    for (let k = 0; k < 2; k++) {
      const a = roads[0];
      const n = graph.nearest(a?.x ?? t.x, a?.z ?? t.z, 40, (e) => {
        if (e.cls !== t.cls || !e.oneway || e.halfW < 5) return false;
        return !a || (e !== a.e && Math.sign((e.xs[e.xs.length - 1] - e.xs[0]) * a.dx + (e.zs[e.zs.length - 1] - e.zs[0]) * a.dz) < 0);
      });
      if (!n) break;
      graph.sample(n.edge, n.s, tmp);
      if (Math.abs(tmp.y) > 0.4 || n.s < 60 || n.s > n.edge.len - 60) break;
      roads.push({ e: n.edge, s: n.s, x: tmp.x, z: tmp.z, dx: tmp.dx, dz: tmp.dz });
    }
    if (!roads.length) return console.warn(`toll: no road for ${t.x}, ${t.z}`);
    const x = roads.reduce((a, r) => a + r.x, 0) / roads.length, z = roads.reduce((a, r) => a + r.z, 0) / roads.length;
    const site = new Site(this.kit, x, z), b = site.build, plaza: Plaza = { site, x, z, ways: [], near: false };
    const solid = (lx: number, ly: number, lz: number, w: number, h: number, d: number) => {
      const [wx, wz] = b.at(lx, lz);
      sim.addBox([w / 2, h / 2, d / 2], [wx, ly, wz], [0, Math.sin(b.yaw / 2), 0, Math.cos(b.yaw / 2)]);
    };
    /** Space between the carriageways' edges; a narrow one is a single island for both. */
    const gap = roads[1] ? Math.hypot(roads[0].x - roads[1].x, roads[0].z - roads[1].z) - roads[0].e.halfW - roads[1].e.halfW : 9;
    const shared = gap < 4.4;
    let lanesAll = 0;
    roads.forEach((r, k) => {
      const hw = r.e.halfW, yaw = Math.atan2(r.dx, r.dz), n = hw > 6 ? 3 : 2, lw = (hw * 2 - (n - 1) * ISLAND) / n;
      const way: Way = { x: r.x, z: r.z, fx: r.dx, fz: r.dz, hw, lanes: [], was: 0 };
      const frame = () => b.frame(r.x, 0, r.z, yaw);
      frame();
      lanesAll += n;
      // Concrete apron over the lane markings, and rumble strips on the way in.
      for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++) b.paint(hw - (hw / 3) * (2 * j + 1), -18 + i * 4.5 + 2.25, (hw * 2) / 3, 4.5, CELL.deck, 0.06);
      for (const d of [-32, -40, -48]) for (let i = 0; i < 4; i++) this.strip(b, r, d - i * 0.7, hw);
      const outer = hw + 0.7;
      for (let i = 0; i < n; i++) {
        const cx = hw - lw / 2 - i * (lw + ISLAND), last = i === n - 1;
        // The booth is on the driver's side: on the island to the right of the lane.
        const ix = last ? -hw - (shared ? gap / 2 : ISLAND / 2 + 0.05) : cx - lw / 2 - ISLAND / 2, iw = last && shared ? gap - 0.1 : ISLAND;
        frame();
        if (!(last && shared && k)) this.island(b, solid, ix, iw);
        const boom: Boom = { x: 0, y: 1.12, z: 0, yaw, len: lw + 0.1, up: 0, swing: 0, broke: -1, vx: 0, vz: 0 };
        const px = cx - lw / 2 - 0.3;
        [boom.x, boom.z] = b.at(px, BOOM_AT);
        b.box(px, 0.7, BOOM_AT, 0.36, 1.0, 0.42, { all: CELL.yellow });
        b.box(px, 1.62, BOOM_AT - 0.1, 0.24, 0.34, 0.16, CELL.black);
        const lamp = site.lamp(b, px, 1.62, BOOM_AT - 0.2, 0.22, CELL.discRed);
        site.booms.push(boom);
        // Over the lane: its light and the tag board.
        b.box(cx, CANOPY - 0.45, -8.05, 0.86, 0.86, 0.14, CELL.black);
        const arrow = site.lamp(b, cx, CANOPY - 0.45, -8.14, 0.74, CELL.arrow);
        b.board(cx, CANOPY + 0.42, -8.24, Math.min(3, lw - 0.3), 0.56, CELL.tag);
        for (const lz of [-4, 3]) b.quad([[cx - 0.18, CANOPY - 0.03, lz - 1.4], [cx + 0.18, CANOPY - 0.03, lz - 1.4], [cx + 0.18, CANOPY - 0.03, lz + 1.4], [cx - 0.18, CANOPY - 0.03, lz + 1.4]], CELL.lit);
        way.lanes.push({ boom, x: cx, half: lw / 2, hold: 0, arrow, lamp });
      }
      // The canopy: columns on the islands and past the outer kerb, a white roof with a blue edge.
      const inner = roads[1] && gap < 14 ? -hw - gap / 2 : -hw - 1.8, wide = outer + 0.5 - inner, mid = (outer + 0.5 + inner) / 2;
      b.box(mid, CANOPY + 0.12, 0, wide, 0.24, 16, { all: CELL.roof });
      for (const s of [-1, 1]) b.box(mid, CANOPY + 0.42, s * 8.05, wide, 0.9, 0.16, CELL.blue);
      b.box(outer + 0.5, CANOPY + 0.42, 0, 0.16, 0.9, 16.2, CELL.blue);
      b.box(mid, CANOPY + 0.6, 0, wide - 1.5, 0.3, 14, CELL.roof);
      for (const cz of [-5, 5]) {
        b.box(outer + 0.1, CANOPY / 2, cz, 0.42, CANOPY, 0.42, { all: CELL.white });
        b.box(outer + 0.1, 0.55, cz, 0.6, 1.1, 0.6, CELL.hazard);
        solid(outer + 0.1, CANOPY / 2, cz, 0.5, CANOPY, 0.5);
      }
      b.board(mid, CANOPY + 1.55, -8.0, Math.min(13, wide), Math.min(13, wide) * 0.0938, index ? CELL.plaza1 : CELL.plaza0);
      for (const o of [-4.5, 4.5]) b.box(mid + o, CANOPY + 1.0, -7.85, 0.1, 1.0, 0.1, CELL.steel);
      // Signs on the way in, on the left verge: rates, speed, and the plaza ahead.
      for (const [d, w, h, y, cell] of [[-24, 1.7, 2.04, 2.5, CELL.rates], [-55, 0.9, 0.9, 2.5, CELL.limit], [-95, 2.6, 1.3, 2.9, CELL.ahead]] as const) {
        if (r.s + d < 4) continue;
        graph.sample(r.e, r.s + d, tmp);
        const o = hw + 0.9 + w / 2 * (d === -24 ? 0.4 : 0);
        b.frame(tmp.x + tmp.dz * o, 0, tmp.z - tmp.dx * o, Math.atan2(tmp.dx, tmp.dz));
        for (const px of w > 1 ? [-w * 0.35, w * 0.35] : [0]) b.box(px, (y + h / 2) / 2, 0.08, 0.09, y + h / 2, 0.09, CELL.steel);
        b.board(0, y, 0, w, h, cell);
        solid(0, 1.2, 0.08, w > 1 ? w * 0.75 : 0.12, 2.4, 0.12);
      }
      plaza.ways.push(way);
      const g: RoadGate = { edge: r.e.id, s: r.s + BOOM_AT, dir: 1, shut: false, vmax: 5.5, beyond: 0, lanes: way.lanes.map((l) => l.x) };
      this.stops.push(g);
    });
    site.finish(arm);
    this.root.add(site.root);
    this.plazas.push(plaza);
    const name = `${index ? 'Bijwasan' : 'Rajokri'} Toll Plaza`, r = roads[0];
    this.list.push({ x, z, name, lanes: lanesAll });
    graph.sample(r.e, Math.max(12, r.s - 150), tmp);
    // (In the middle lane, not on a line.)
    this.spots.push({ name, x: tmp.x, y: tmp.y, z: tmp.z, yaw: Math.atan2(tmp.dx, tmp.dz), area: areaAt(tmp.x, tmp.z).id, toll: { x, z } });
  }

  /** One yellow rumble strip right across the road, `d` m before the booths. */
  private strip(b: Site['build'], r: { e: Edge; s: number }, d: number, hw: number) {
    const p = this.graph.sample(r.e, r.s + d, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
    b.frame(p.x, 0, p.z, Math.atan2(p.dx, p.dz));
    b.paint(0, 0, hw * 2 - 0.4, 0.28, CELL.yellow, 0.065);
  }

  /** An island with its yellow and black nose, columns and booth. */
  private island(b: Site['build'], solid: (x: number, y: number, z: number, w: number, h: number, d: number) => void, x: number, w: number) {
    const len = TAIL - NOSE, mid = (TAIL + NOSE) / 2;
    b.box(x, 0.12, mid, w, 0.24, len, CELL.kerb);
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
      const z0 = NOSE + (len / 5) * i, z1 = z0 + len / 5, f = x + s * (w / 2 + 0.012);
      b.quad(s > 0 ? [[f, 0.01, z1], [f, 0.01, z0], [f, 0.24, z0], [f, 0.24, z1]] : [[f, 0.01, z0], [f, 0.01, z1], [f, 0.24, z1], [f, 0.24, z0]], CELL.hazard);
    }
    solid(x, 0.12, mid, w, 0.24, len);
    // Nose: a concrete block that takes the hit, and bollards behind it.
    b.box(x, 0.6, NOSE + 0.6, w * 0.82, 0.95, 1.0, CELL.hazard);
    solid(x, 0.6, NOSE + 0.6, w * 0.82, 0.95, 1.0);
    for (const z of [NOSE + 2, NOSE + 3.2]) b.box(x, 0.65, z, 0.18, 0.85, 0.18, CELL.post);
    b.paint(x, NOSE - 3.2, w * 0.7, 5.5, CELL.hazard, 0.075);
    for (const z of [-5, 5]) {
      b.box(x, CANOPY / 2 + 0.1, z, 0.42, CANOPY - 0.2, 0.42, CELL.white);
      b.box(x, 0.8, z, 0.58, 1.1, 0.58, CELL.hazard);
      solid(x, CANOPY / 2, z, 0.5, CANOPY, 0.5);
    }
    // Booth: a cabin with glass all round and the light on.
    const bw = Math.min(w - 0.25, 1.45);
    b.box(x, 0.75, 0, bw, 1.02, 2.4, { all: CELL.cream, front: CELL.blue, back: CELL.blue });
    b.box(x, 1.82, 0, bw, 1.12, 2.4, CELL.booth);
    b.box(x, 2.45, 0, bw + 0.3, 0.14, 2.8, CELL.roof);
    solid(x, 1.3, 0, bw, 2.5, 2.4);
  }

  /** Speed-tested in checks: how far up each boom is, lane by lane. */
  states() {
    return this.plazas.map((p) => ({ x: p.x, z: p.z, ways: p.ways.map((w) => ({ x: w.x, z: w.z, fx: w.fx, fz: w.fz, hw: w.hw, lanes: w.lanes.map((l) => ({ x: l.x, up: l.boom.up, broke: l.boom.broke })) })) }));
  }

  update(dt: number, px: number, pz: number, g: GateGame | null) {
    this.quiet -= dt;
    for (const p of this.plazas) {
      const d = Math.hypot(p.x - px, p.z - pz);
      p.site.root.visible = d < FAR;
      const was = p.near;
      p.near = d < FAR;
      if (!p.near || !g?.live) continue;
      this.run(p, dt, d, g, !was);
    }
  }

  private run(p: Plaza, dt: number, d: number, g: GateGame, fresh: boolean) {
    const c = g.car;
    let moved = false;
    for (const w of p.ways) {
      // Traffic: the boom goes up for whoever comes.
      for (const a of g.traffic.agents) {
        const dx = a.x - w.x, dz = a.z - w.z, z = dx * w.fx + dz * w.fz;
        if (z < READ_FROM - 3 || z > BOOM_AT + a.half[2] + 1) continue;
        const l = this.laneAt(w, dx * w.fz - dz * w.fx);
        if (l) l.hold = Math.max(l.hold, 0.4);
      }
      const dx = c.x - w.x, dz = c.z - w.z, z = dx * w.fx + dz * w.fz, l = c.y < 4 ? this.laneAt(w, dx * w.fz - dz * w.fx) : null;
      const v = c.vx * w.fx + c.vz * w.fz, cs = Math.sin(c.yaw) * w.fx + Math.cos(c.yaw) * w.fz;
      const reach = c.hl * Math.abs(cs) + c.hw * Math.sqrt(Math.max(0, 1 - cs * cs));
      if (l && !g.busy) {
        // Slowly up to the reader: the tag is read and the boom opens.
        if (cs > 0.3 && z + reach > READ_FROM && z - reach < BOOM_AT + 0.6 && Math.abs(v) < READ_V) l.hold = Math.max(l.hold, 0.6);
        const b = l.boom;
        if (b.broke < 0 && b.up < 0.6 && Math.abs(z - BOOM_AT) < reach && Math.abs(v) > 0.8 && (Math.abs(v) >= READ_V || l.hold <= 0)) {
          b.broke = 0;
          b.vx = Math.max(-11, Math.min(11, c.vx * 0.55));
          b.vz = Math.max(-11, Math.min(11, c.vz * 0.55));
          moved = true;
          g.smash(b.x, b.z, Math.abs(v), Math.min(0.5, Math.abs(v) * 0.03) * Math.sign(v));
          if (this.quiet <= 0) g.toast('Toll jumped');
          this.quiet = 12;
        } else if (cs > 0.3 && w.was < BOOM_AT && z >= BOOM_AT && z - w.was < 8 && this.quiet <= 0) {
          this.quiet = 12;
          if (g.bike) g.toast('Bikes go free');
          else {
            g.pay(TOLL_FEE);
            g.toast(`GASTag: ₹${TOLL_FEE}`);
          }
        }
      }
      w.was = z;
      for (const q of w.lanes) {
        const b = q.boom;
        q.hold -= dt;
        if (b.broke >= 0) {
          if (b.broke < 1) moved = true;
          b.broke += dt;
          // A new boom once the car is well away.
          if (b.broke > 25 && d > 90) {
            b.broke = -1;
            b.up = 0;
            moved = true;
          }
        } else {
          const want = g.busy || q.hold > 0 ? UP : 0;
          if (b.up !== want) {
            b.up = fresh ? want : want > b.up ? Math.min(want, b.up + dt * 2.6) : Math.max(want, b.up - dt * 1.7);
            moved = true;
          }
        }
        p.site.setLamp(q.lamp, b.broke < 0 && b.up > 1 ? CELL.discGreen : CELL.discRed);
        p.site.setLamp(q.arrow, b.broke < 0 ? CELL.arrow : CELL.cross);
      }
    }
    if (moved) p.site.touch();
    p.site.place();
  }

  private laneAt(w: Way, x: number) {
    if (Math.abs(x) > w.hw + 0.3) return null;
    for (const l of w.lanes) if (Math.abs(x - l.x) < l.half + ISLAND / 2) return l;
    return null;
  }
}

/** A gong of the crossing's bell, made here (no sound file): a WAV address. */
function bellSound() {
  const rate = 22050, n = Math.floor(rate * 0.75), v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let s = 0;
    for (const [f, a, d] of [[1180, 0.5, 5], [2790, 0.3, 8], [4310, 0.16, 14], [610, 0.16, 6]]) s += a * Math.sin(6.2832 * f * t) * Math.exp(-d * t);
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s * Math.min(1, t * 900) * Math.min(1, (0.75 - t) * 20))) * 30000, true);
  }
  return URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' }));
}

/** The city's barriers: level crossings and toll plazas. Made with the city; `play` ties them to the game. */
export class RoadGates {
  readonly root = new THREE.Group();
  readonly crossings: Crossings;
  readonly tolls: Tolls;

  constructor(graph: RoadGraph, rail: Rail, sim: SimBridge, night: ((m: THREE.MeshStandardMaterial, max: number) => void) | GateKit) {
    this.root.name = 'road-gates';
    // (The check script has no pictures: it brings its own kit.)
    const kit = typeof night === 'function' ? new GateKit(night) : night;
    this.crossings = new Crossings(graph, rail, sim, kit);
    this.tolls = new Tolls(graph, sim, kit);
    this.root.add(this.crossings.root, this.tolls.root);
  }

  /** Everywhere a stunt ramp or a speed breaker would be in the way. */
  keepOff() {
    return [...this.crossings.list.map((c) => ({ x: c.x, z: c.z, r: 60 })), ...this.tolls.list.map((t) => ({ x: t.x, z: t.z, r: 110 }))];
  }

  /** `busy`: an event or a speed run is on (tolls stand open and take nothing); `pay`: takes a fee. */
  play(game: Game, busy: () => boolean, pay: (fee: number) => void) {
    const { traffic } = game;
    traffic.setGates([...this.crossings.stops, ...this.tolls.stops]);
    game.crowd?.setRails(this.crossings.footways());
    let ding = '';
    const g: GateGame = {
      traffic, busy: false, bike: false, live: false,
      car: { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, hw: 1, hl: 2, mass: 1100 },
      bell: (x, z) => void game.city.speakClip((ding ||= bellSound()), 1, x, z, 0.3),
      smash: (x, z, v, dv) => {
        const c = g.car, l = Math.hypot(c.vx, c.vz) || 1, k = (-Math.abs(dv) * c.mass) / l;
        game.sim.applyCarImpulse(c.vx * k, 0, c.vz * k, c.x, c.y, c.z);
        game.audio.furnitureHit('lamp', v, true);
        game.haptics.impact(Math.abs(dv) + 0.4);
        game.rig.shake = Math.max(game.rig.shake, Math.min(0.35, v * 0.02));
        game.barks.say('smash', 'ped', true, x, z);
      },
      toast: (t) => game.hud.toast(t, 2),
      pay,
    };
    game.hooks.frame.push((dt) => {
      const p = game.car.position, b = traffic.player, c = g.car;
      c.x = p.x;
      c.y = p.y;
      c.z = p.z;
      c.yaw = game.carYaw;
      c.vx = b.vx;
      c.vz = b.vz;
      c.hw = b.hw;
      c.hl = b.hl;
      c.mass = b.mass;
      g.busy = busy();
      g.bike = carById(game.save.data.current).style === 'bike';
      g.live = !game.paused && !game.frozen;
      this.crossings.update(dt, p.x, p.z, g);
      this.tolls.update(dt, p.x, p.z, g);
    });
  }
}
