import { beamMaterial, beamNight } from '../render/beam';
import * as THREE from 'three/webgpu';
import type { Game } from './Game';
import { S } from '../sim/SimBridge';
import { buildEvents, EVENT_LABELS, gangBonus, RACEABLE, type EventDef } from './events';
import type { Blip } from '../ui/Minimap';
import { VisualCar } from '../net/VisualCar';
import { RaceBots, RacePath, Tracker, BOT_LEVELS, PLACE_PAY, gridSlots, rivalCount, startHeading, type BotLevel, type PathPose } from './RaceBots';
import { RaceFeel } from './RaceFeel';
import { Stunts, type StuntPay } from './Stunts';
import { carById } from '../cars/catalog';
import { WORLD, areaAt } from '../world/zones';
import { nitroSpec } from '../cars/upgrades';
import '../ui/events.css';

export interface GhostRun {
  name: string;
  time: number;
  car: string;
  color: number;
  samples: [number, number, number, number][];
}

const COIN_VALUE = 50;
const COIN_SPACING = 140;
const PICK_R = 3.2;

const NO_COINS: Coin[] = [];
const COIN_CELL = 160;
const coinCell = (x: number, z: number) => (Math.floor(x / COIN_CELL) + 2048) * 4096 + (Math.floor(z / COIN_CELL) + 2048);

interface Coin {
  id: string;
  x: number;
  y: number;
  z: number;
}

type RunState = 'idle' | 'countdown' | 'running' | 'done';

/** Seconds a reset to the road costs in an event. */
const RESET_COST = 3;
/** Seconds between the line and the results card. */
const CARD_WAIT = 1.6;

/** Best finishing place per event and rival tier (kept beside the save: it predates bot races). */
const BOT_WINS_KEY = 'carwala.botWins';
export function botWins(): Record<string, Partial<Record<BotLevel, number>>> {
  try {
    return JSON.parse(localStorage.getItem(BOT_WINS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

const ORD = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

/**
 * Coins, bonuses and events: rupee pickups along the streets (they come
 * back every in-game day), near-miss and drift bonuses, and the event
 * runner with gates, a timer, medals and payouts.
 */
export class Progression {
  events: EventDef[];
  readonly root = new THREE.Group();
  /** By COIN_CELL square: only the ones round the car are looked at. */
  private coins = new Map<number, Coin[]>();
  private coinMesh: THREE.InstancedMesh;
  private gate: THREE.Mesh;
  private gateNext: THREE.Mesh;
  private beacons: THREE.InstancedMesh;
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private spin = 0;
  private hudEl: HTMLDivElement;
  private coinEl: HTMLDivElement;
  private popEl: HTMLDivElement;
  private promptEl: HTMLDivElement;
  private resultEl: HTMLDivElement;
  private shownCoins = -1;

  // Bonus state.
  private drift = 0;
  private driftTime = 0;
  private combo = 0;
  /** Jump and speed-run money while free roaming. */
  readonly stunts: Stunts;
  private stuntEl: HTMLDivElement;
  private countEl: HTMLDivElement;
  private boardEl: HTMLDivElement;

  private comboTimer = 0;

  // Event run.
  active: EventDef | null = null;
  state: RunState = 'idle';
  private t = 0;
  private countdown = 0;
  private cp = 0;
  private lap = 0;
  private done = new Set<number>();
  private nearEvent: EventDef | null = null;
  /** Still on the spot a brand-new save starts at. */
  private fresh = false;
  /** Opens the Events screen on one event (set by the menu). */
  openEvent: ((id: string) => void) | null = null;
  /** Rivals in the current race (null: against the clock or online). */
  bots: RaceBots | null = null;
  botLevel: BotLevel | null = null;
  /** The route on the ground and where you are on it (null: a rush, whose stops go in any order). */
  private path: RacePath | null = null;
  private tracker: Tracker | null = null;
  /** The show: slipstream, calls, arrow, boards, slow motion. */
  readonly feel: RaceFeel;
  /** A room race: it runs for everyone, so no rematch or slow motion. */
  private online = false;
  /** Time at each checkpoint now, and in the best run. */
  private splits: number[] = [];
  private bestSplits: number[] | null = null;
  /** Seconds until the results card shows, and what its buttons do. */
  private cardIn = 0;
  private gateW = 1;
  private pose: PathPose = { x: 0, y: 0, z: 0, tx: 0, tz: 1, lo: 0, hi: 0, i: 0 };
  /** Launch: when the throttle went down during the countdown (s before GO), boost and hold left after it. */
  private throttleAt = -1;
  private throttleWas = false;
  private launchBoost = 0;
  private holdAfterGo = 0;
  /** Bumped on every start, so a stale async start can't take over a newer one. */
  private runId = 0;
  private hidePrompt() {
    this.promptEl.classList.add('hidden');
    document.body.classList.remove('near-event');
  }

  private nextKey() {
    const key = this.game.input.hint('interact');
    return key === null ? 'Tap' : `Press <b>${key}</b>`;
  }

  /** True while an event prompt is up or an event is running (other prompts keep quiet). */
  get busy() {
    return !!this.nearEvent || (!!this.active && this.state !== 'done');
  }
  /** Replay of the current run: [t, x, z, yaw] every 0.1 s. */
  samples: [number, number, number, number][] = [];
  private sampleTimer = 0;
  private ghost: { car: VisualCar; run: GhostRun; i: number } | null = null;
  /** Online best ghost lookup (set by multiplayer). */
  ghostSource: ((event: string) => Promise<GhostRun | null>) | null = null;

  constructor(private game: Game) {
    const hub = game.world.spawns.find((s) => /chandni/i.test(s.name)) ?? game.world.spawns[0];
    this.events = buildEvents(game.graph, hub, WORLD.id);
    this.placeCoins();

    // A gold rupee coin: a thick disc with an embossed rim.
    const coinGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.12, 28);
    coinGeo.rotateX(Math.PI / 2);
    const coinMat = new THREE.MeshStandardMaterial({ color: 0xf4c430, metalness: 1, roughness: 0.25, emissive: 0x6b4a00, emissiveIntensity: 0.6 });
    this.coinMesh = new THREE.InstancedMesh(coinGeo, coinMat, 160);
    this.coinMesh.frustumCulled = false;
    this.coinMesh.castShadow = true;
    this.coinMesh.count = 0;

    // Checkpoint gate: a glowing ring; the one after it is fainter.
    const ringGeo = new THREE.TorusGeometry(4.2, 0.22, 10, 48);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.85, fog: false });
    this.gate = new THREE.Mesh(ringGeo, ringMat);
    this.gateNext = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, fog: false }));
    this.gate.visible = this.gateNext.visible = false;

    // Event start beacons: tall light columns visible from afar.
    const beamGeo = new THREE.CylinderGeometry(2.2, 2.2, 60, 24, 1, true);
    beamGeo.translate(0, 30, 0);
    this.beacons = new THREE.InstancedMesh(beamGeo, beamMaterial(0xff9a1f, 0.3, 60), this.events.length);
    this.beacons.frustumCulled = false;
    this.events.forEach((e, i) => {
      this.m4.makeTranslation(e.start.x, this.groundY(e.start.x, e.start.z), e.start.z);
      this.beacons.setMatrixAt(i, this.m4);
    });
    this.root.add(this.coinMesh, this.gate, this.gateNext, this.beacons);
    game.scene.add(this.root);

    const el = (cls: string, parent: HTMLElement = document.body) => {
      const d = document.createElement('div');
      d.className = cls;
      parent.append(d);
      return d;
    };
    this.coinEl = el('coins');
    this.popEl = el('coin-pop');
    this.hudEl = el('event-hud hidden');
    this.promptEl = el('event-prompt hidden');
    this.promptEl.addEventListener('click', () => game.input.press('interact'));
    this.fresh = game.save.data.stats.distance < 200;
    this.resultEl = el('event-result hidden');
    this.resultEl.addEventListener('click', (ev) => {
      const act = (ev.target as HTMLElement).closest('button')?.dataset.act;
      if (act) this.cardAct(act);
    });
    this.stuntEl = el('stunt-pop');
    this.countEl = el('race-count hidden');
    this.boardEl = el('race-board hidden');
    this.stunts = new Stunts(game, (p) => this.stuntPop(p));
    this.feel = new RaceFeel(game);
    this.feel.pay = (n) => {
      this.addCoins(n);
      game.city.chime('coin');
    };
    this.root.add(this.feel.root);
    // Perfect launch: a push forward for a moment after GO.
    game.hooks.step.push(() => {
      // Over the line: the car slows by itself behind the results.
      if (this.state === 'done' && !this.online && !game.paused && game.input.throttle < 0.1) {
        const v = game.sim.curr[S.speed], at = game.car.position;
        if (v > 1.5) {
          const f = -4 * game.sim.dt * (game.sim.getParam(game.sim.paramIndex('mass')) || 1200);
          game.sim.applyCarImpulse(Math.sin(game.carYaw) * f, 0, Math.cos(game.carYaw) * f, at.x, at.y, at.z);
        }
      }
      if (this.launchBoost <= 0 || game.paused) return;
      this.launchBoost -= game.sim.dt;
      const m = game.sim.getParam(game.sim.paramIndex('mass')) || 1200;
      const a = 3.2 * game.sim.dt * m;
      const pos = game.car.position;
      game.sim.applyCarImpulse(Math.sin(game.carYaw) * a, 0, Math.cos(game.carYaw) * a, pos.x, pos.y, pos.z);
    });

    game.onNearMiss = () => {
      this.bonus('Near miss', 25, true);
      this.stunts.nearMiss();
      if (this.state === 'running') this.feel.nitro(0.4);
    };
    // Hitting someone on foot costs nothing (the crowd's shouts are the price); it still counts as a crash.
    game.onPedHit = () => {
      game.save.data.stats.crashes++;
    };
    game.hooks.frame.push((dt) => this.update(dt));
    this.refreshBlips();
    // Picked on another map's events tab: start it once driving here.
    this.pendingStart = localStorage.getItem('carwala.pendingEvent');
    localStorage.removeItem('carwala.pendingEvent');
  }

  private pendingStart: string | null = null;

  /** Big pop-up for a stunt's payout (jumps, speed runs), under the coin counter. */
  private stuntPop(p: StuntPay) {
    if (p.coins > 0) {
      this.addCoins(p.coins);
      this.game.city.chime('coin');
    }
    this.stuntEl.innerHTML = `<i>${p.title}</i><span>${p.stats}</span>${p.coins > 0 ? `<b>+₹${p.coins.toLocaleString('en-IN')}</b>` : ''}`;
    this.stuntEl.classList.remove('show', 'bad');
    void this.stuntEl.offsetWidth;
    this.stuntEl.classList.add('show');
    this.stuntEl.classList.toggle('bad', !!p.bad);
  }

  private groundY(x: number, z: number) {
    const n = this.game.graph.nearest(x, z, 40);
    return n ? this.game.graph.sample(n.edge, n.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 }).y : 0;
  }

  /** Coins along the drivable roads, evenly spaced, with stable ids. */
  private placeCoins() {
    const g = this.game.graph;
    const tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    g.edges.forEach((e, i) => {
      if (e.cls === 'footway' || e.len < 40) return;
      const n = Math.floor(e.len / COIN_SPACING);
      for (let k = 0; k < n; k++) {
        // Hash-based jitter so they're not on a grid.
        const h = ((i * 2654435761 + k * 40503) >>> 0) / 4294967296;
        if (h < 0.35) continue;
        const s = (k + 0.5) * (e.len / n);
        g.sample(e, s, tmp);
        const lat = (h - 0.65) * e.halfW * 1.2;
        const x = tmp.x + tmp.dz * lat, z = tmp.z - tmp.dx * lat, area = areaAt(x, z).id, cell = coinCell(x, z);
        const c = { id: `${area === 'starter' ? '' : `${area}:`}${i}_${k}`, x, y: tmp.y + 1.1, z };
        const at = this.coins.get(cell);
        if (at) at.push(c);
        else this.coins.set(cell, [c]);
      }
    });
  }

  private get day() {
    return Math.floor(this.game.save.data.stats.playTime / 1440);
  }

  get coinsCount() {
    return this.game.save.data.coins;
  }

  addCoins(n: number) {
    const d = this.game.save.data;
    d.coins = Math.max(0, d.coins + n);
    if (n > 0) d.stats.earned += n;
    this.game.save.touch();
  }

  private bonus(label: string, coins: number, chain: boolean) {
    if (chain) {
      this.combo = this.comboTimer > 0 ? this.combo + 1 : 1;
      this.comboTimer = 4;
      coins *= Math.min(5, this.combo);
      if (label === 'Near miss') this.game.save.data.stats.nearMisses++;
    }
    this.addCoins(coins);
    // Shown again with the results.
    if (chain && this.active && this.state === 'running') this.feel.earn(label.startsWith('Drift') ? 'Drifts' : `${label}es`, coins);
    const sign = coins >= 0 ? '+' : '−';
    this.popEl.innerHTML = `${label}${chain && this.combo > 1 ? ` ×${Math.min(5, this.combo)}` : ''} <b>${sign}₹${Math.abs(coins)}</b>`;
    this.popEl.classList.remove('show', 'bad');
    void this.popEl.offsetWidth;
    this.popEl.classList.add('show');
    this.popEl.classList.toggle('bad', coins < 0);
  }

  private refreshBlips() {
    const blips: Blip[] = [];
    if (this.active && this.state !== 'done') {
      const cps = this.active.checkpoints;
      if (this.active.kind === 'rush') cps.forEach((c, i) => !this.done.has(i) && blips.push({ x: c.x, z: c.z, color: '#ffb020', glyph: '', pinned: false, size: 6, kind: 'checkpoint' }));
      else {
        const c = cps[this.cp];
        if (c) blips.push({ x: c.x, z: c.z, color: '#ffb020', glyph: '', pinned: true, size: 8, kind: 'checkpoint' });
      }
      // The big map shows them all, in order.
      const rush = this.active.kind === 'rush';
      this.game.minimap.checkpoints = cps.map((c, i) => ({ x: c.x, z: c.z, state: (rush ? this.done.has(i) : i < this.cp) ? 'done' : (rush ? false : i === this.cp) ? 'next' : 'todo' }));
    } else {
      for (const e of this.events) {
        const best = this.game.save.data.best[e.id];
        const medal = best === undefined ? '' : best <= e.medals[0] ? '#f5c542' : best <= e.medals[1] ? '#c0c6cc' : best <= e.medals[2] ? '#c27c43' : '';
        blips.push({ x: e.start.x, z: e.start.z, color: medal || '#ff8a1f', glyph: e.kind[0].toUpperCase(), label: e.name, size: 9, kind: 'event', event: e.kind });
      }
      this.game.minimap.checkpoints = [];
    }
    this.game.minimap.blips = blips;
  }

  update(dt: number) {
    const game = this.game;
    const p = game.car.position;
    const s = game.sim.curr;
    const speed = Math.abs(s[S.speed]);
    this.spin += dt * 2.5;

    // Coins.
    const today = this.day;
    const col = game.save.data.collected;
    let n = 0;
    // (The car's square and the eight round it.)
    for (let k = 0; k < 9; k++) for (const c of this.coins.get(coinCell(p.x + ((k % 3) - 1) * COIN_CELL, p.z + (Math.floor(k / 3) - 1) * COIN_CELL)) ?? NO_COINS) {
      if (Math.abs(c.x - p.x) > 140 || Math.abs(c.z - p.z) > 140) continue;
      if (col[c.id] === today) continue;
      const d = Math.hypot(c.x - p.x, c.y - 1 - p.y, c.z - p.z);
      if (d < PICK_R && !game.paused && !game.frozen) {
        col[c.id] = today;
        this.addCoins(COIN_VALUE);
        this.bonus('Coin', 0, false);
        this.popEl.innerHTML = `<b>+₹${COIN_VALUE}</b>`;
        game.city.chime('coin');
        continue;
      }
      if (n >= this.coinMesh.instanceMatrix.count) break;
      this.q.setFromAxisAngle(this.up, this.spin + c.x * 0.1);
      this.v.set(c.x, c.y + Math.sin(this.spin * 1.3 + c.z) * 0.12, c.z);
      this.m4.compose(this.v, this.q, this.sc.set(1, 1, 1));
      this.coinMesh.setMatrixAt(n++, this.m4);
    }
    this.coinMesh.count = n;
    this.coinMesh.instanceMatrix.needsUpdate = true;

    // Bonuses: drifts and jumps (not while paused or in a menu).
    if (!game.paused && !game.frozen) {
      const slip = Math.abs(s[S.bodySlip]);
      if (slip > 0.3 && speed > 9 && s[S.contacts] >= 2) {
        this.drift += slip * speed * dt;
        this.driftTime += dt;
      } else if (this.driftTime > 0) {
        if (slip < 0.15 || speed < 5) {
          if (this.driftTime > 1.2 && this.state === 'running') this.feel.nitro(Math.min(2, this.driftTime * 0.35));
          if (this.driftTime > 1.2) this.bonus(`Drift ${this.driftTime.toFixed(1)}s`, Math.round(this.drift * 1.5), true);
          this.drift = this.driftTime = 0;
        }
      }
    }
    // Jumps and speed runs pay while free roaming (events have their own prize).
    this.stunts.update(dt, !game.paused && !game.minimap.bigOpen && !(this.active && this.state !== 'done'));
    this.comboTimer -= dt;
    if (this.pendingStart && !game.paused) {
      const [eid, lv] = this.pendingStart.split('|');
      const e = this.events.find((x) => x.id === eid);
      this.pendingStart = null;
      if (e) void this.startEvent(e, undefined, (lv as BotLevel) || null);
    }

    // The clock, the countdown and the rivals wait behind the pause menu and the map.
    if (!game.frozen) {
      this.updateEvent(dt);
      this.updateGhost(dt);
    }
    // (Not behind the menus either: the camera circles the car, right through a beacon it's parked in.)
    const on = !!this.active && this.state !== 'done';
    if (on !== this.inEvent) document.body.classList.toggle('in-event', (this.inEvent = on));
    beamNight.value = game.env.night;
    this.beacons.visible = !game.paused && (!this.active || this.state === 'done');

    if (game.save.data.coins !== this.shownCoins) {
      this.shownCoins = game.save.data.coins;
      this.coinEl.innerHTML = `<span>₹</span>${this.shownCoins.toLocaleString('en-IN')}`;
    }
  }

  /**
   * Starts an event: puts the car on the start line and counts down. `slot` is a grid position for
   * online room races (0, 1, 2, ...: two abreast, rows behind the line, on the road behind the start)
   * so racers don't spawn inside each other. `level` races AI rivals (sprints and circuits); the
   * player starts on the second row. Neither: alone on the line.
   */
  async startEvent(e: EventDef, slot?: number, level: BotLevel | null = null) {
    const g = this.game;
    const id = ++this.runId;
    this.clearBots();
    this.resultEl.classList.add('hidden');
    // Started from the Events tab while parked on a start: drop the roadside prompt.
    this.hidePrompt();
    this.nearEvent = null;
    if (!RACEABLE[e.kind] || slot !== undefined) level = null;
    this.active = e;
    this.cp = 0;
    this.lap = 0;
    this.done.clear();
    this.t = 0;
    this.state = 'countdown';
    this.online = slot !== undefined;
    this.cardIn = 0;
    g.closePanel = null;
    this.splits = [];
    this.bestSplits = null;
    try {
      this.bestSplits = JSON.parse(localStorage.getItem(`carwala.splits.${e.id}`) ?? 'null');
      // (A route that has changed since has other marks.)
      if (this.bestSplits?.length !== e.checkpoints.length * e.laps) this.bestSplits = null;
    } catch {
      /* none */
    }
    this.path = e.kind === 'rush' ? null : new RacePath(g.graph, e, 46);
    this.tracker = this.path && new Tracker(this.path);
    if (this.tracker) this.tracker.s = this.tracker.at = this.path!.startS;
    this.countdown = 3.5;
    this.arrived = false;
    this.hurt = 0;
    this.lastDamage = g.save.data.owned[g.save.data.current].damage;
    this.samples = [];
    this.sampleTimer = 0;
    this.throttleAt = -1;
    this.throttleWas = false;
    this.launchBoost = 0;
    this.holdAfterGo = 0;
    this.goFlash = 0;
    g.holdCar = true;
    void this.loadGhost(e);
    let x = e.start.x, z = e.start.z, yaw = startHeading(g.graph, e), y: number | null = null;
    if (slot !== undefined || level) {
      const path = this.path ?? new RacePath(g.graph, e, 46);
      const n = level ? rivalCount(e, level) + 1 : (slot ?? 0) + 1;
      const slots = gridSlots(path, n);
      const mine = level ? Math.min(2, n - 1) : slot!;
      const pose = path.at(slots[mine].s, { x: 0, y: 0, z: 0, tx: 0, tz: 1, lo: 0, hi: 0, i: 0 });
      x = pose.x + pose.tz * slots[mine].lat;
      z = pose.z - pose.tx * slots[mine].lat;
      yaw = Math.atan2(pose.tx, pose.tz);
      y = pose.y;
      if (level) {
        this.bots = new RaceBots(g, e, level, slots, path, mine, this.tracker!);
        this.bots.playerS = slots[mine].s;
        this.botLevel = level;
        this.botClock = 0;
      }
    }
    this.feel.begin(e, this.path, this.tracker, this.bots);
    await g.teleport(x, (y ?? this.groundY(x, z)) + 0.6, z, yaw);
    if (id !== this.runId) return;
    // The count starts once the car is on the line (streaming the start in can take a moment).
    this.arrived = true;
    this.countdown = 3.5;
    this.throttleAt = -1;
    // Thinner traffic for a race against rivals (they weave through what's left).
    if (this.bots) g.setBusy(0.6);
    g.nitro.amount = nitroSpec(g.save.data.owned[g.save.data.current].upgrades.nitro).capacity;
    this.refreshBlips();
    this.hudEl.classList.remove('hidden');
    this.routeToNext();
  }

  private goFlash = 0;
  private inEvent = false;
  private boardT = 0;
  /** Sets an element's HTML only when it is different: these are redrawn many times a second. */
  private setHtml(el: HTMLElement & { shown?: string }, html: string) {
    if (el.shown === html) return false;
    el.shown = html;
    el.innerHTML = html;
    return true;
  }
  /** The device and bindings the start prompt was drawn for. */
  private promptHow = '';
  /** The car is on the start line (its surroundings have loaded). */
  private arrived = true;
  /** Damage taken during the event (a repair on the way doesn't take it back). */
  private hurt = 0;
  private lastDamage = 0;
  private botClock = 0;

  /** Removes the rivals of the last race (and gives the traffic back). */
  private clearBots() {
    if (this.bots) {
      this.bots.dispose();
      this.bots = null;
      this.game.minimap.remotes = this.game.minimap.remotes.filter((r) => r.id >= 0);
    }
    this.botLevel = null;
    this.game.setBusy(1);
    this.boardEl.classList.add('hidden');
  }

  /** Aligns the countdown with an online race's start time. */
  syncCountdown(seconds: number) {
    if (this.state === 'countdown') this.countdown = Math.max(0.6, seconds + 0.5);
  }

  /** The faster of the local best and the online record, replayed as a see-through car. */
  private async loadGhost(e: EventDef) {
    this.clearGhost();
    let run: GhostRun | null = null;
    try {
      const raw = localStorage.getItem(`carwala.ghost.${e.id}`);
      if (raw) run = JSON.parse(raw);
    } catch {
      /* ignore */
    }
    const online = await this.ghostSource?.(e.id).catch(() => null);
    if (online && (!run || online.time < run.time)) run = online;
    if (!run || this.active !== e || run.samples.length < 2) return;
    let car: VisualCar;
    try {
      car = new VisualCar(run.car, run.color, true);
    } catch (err) {
      console.warn('[race] ghost car failed', err); // multi-material models (VisualCar ghost tint)
      return;
    }
    this.game.scene.add(car.root);
    this.ghost = { car, run, i: 0 };
  }

  private clearGhost() {
    if (!this.ghost) return;
    this.game.scene.remove(this.ghost.car.root);
    this.ghost = null;
  }

  private updateGhost(dt: number) {
    const gh = this.ghost;
    if (!gh) return;
    const s = gh.run.samples;
    const t = this.state === 'running' ? this.t : 0;
    while (gh.i < s.length - 2 && s[gh.i + 1][0] < t) gh.i++;
    const a = s[gh.i], b = s[gh.i + 1];
    const f = Math.max(0, Math.min(1, (t - a[0]) / Math.max(1e-3, b[0] - a[0])));
    const x = a[1] + (b[1] - a[1]) * f, z = a[2] + (b[2] - a[2]) * f;
    let dy = b[3] - a[3];
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const root = gh.car.root;
    root.position.set(x, this.groundY(x, z) - gh.car.car.groundY, z);
    root.rotation.set(0, a[3] + dy * f, 0);
    const speed = Math.hypot(b[1] - a[1], b[2] - a[2]) / Math.max(1e-3, b[0] - a[0]);
    gh.car.update(dt, this.state === 'running' ? speed : 0, this.game.env.lampsOn);
    // Fade when you're right on top of it.
    root.visible = Math.hypot(x - this.game.car.position.x, z - this.game.car.position.z) > 2.5;
  }

  /** Closes the finish screen (online race sessions go back to their lobby). */
  dismissResult() {
    if (this.state !== 'done') return;
    this.resultEl.classList.add('hidden');
    this.game.closePanel = null;
    this.cardIn = 0;
    this.state = 'idle';
    this.active = null;
    this.feel.end();
    this.clearBots();
  }

  /** A button on the results card. */
  private cardAct(act: string) {
    const e = this.active, lv = this.botLevel;
    if (this.state !== 'done' || !e) return;
    const next = act === 'next' ? this.nextEvent(e, lv) : act === 'again' ? e : null;
    this.dismissResult();
    if (next) void this.startEvent(next, undefined, lv);
  }

  /** What to run after this one: the nearest of its kind (against rivals or alone) that isn't won yet. */
  private nextEvent(e: EventDef, level: BotLevel | null) {
    const p = this.game.car.position, wins = level ? botWins() : null, best = this.game.save.data.best;
    let near: EventDef | null = null, nd = Infinity, any: EventDef | null = null, ad = Infinity;
    for (const x of this.events) {
      if (x === e || (level && !RACEABLE[x.kind])) continue;
      const d = Math.hypot(x.start.x - p.x, x.start.z - p.z);
      if (d < ad) {
        ad = d;
        any = x;
      }
      if ((wins ? wins[x.id]?.[level!] === 1 : best[x.id] <= x.medals[0]) || d >= nd) continue;
      nd = d;
      near = x;
    }
    return near ?? any;
  }

  /** The buttons under the results: the next race and this one again, one press each. */
  private cardButtons(e: EventDef, good: boolean) {
    const k = (a: 'interact' | 'reset') => {
      const key = this.game.input.hint(a);
      return key ? `<kbd>${key}</kbd>` : '';
    };
    const x = '<button class="ui-close er-x" data-act="close" aria-label="Close"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"><path d="M5 5l10 10M15 5L5 15"/></svg></button>';
    if (this.online) return `${x}<div class="er-acts"><button class="ui-btn primary" data-act="close">Continue ${k('interact')}</button></div>`;
    const n = this.nextEvent(e, this.botLevel);
    const next = n ? `<button class="ui-btn${good ? ' primary' : ''}" data-act="next"><span>Next: ${n.name}</span>${k('interact')}</button>` : '';
    return `${x}<div class="er-acts">${next}<button class="ui-btn${good ? '' : ' primary'}" data-act="again"><span>${good ? 'Rematch' : 'Try again'}</span>${k('reset')}</button></div>`;
  }

  /** What was earned on the way (paid as it happened). */
  private earnedRows() {
    let out = '';
    const nitro = this.feel.bottle ? 'nitro' : '';
    for (const x of this.feel.tally.values()) out += `<li><span>${x.label} <small>×${x.n}</small></span><b>${x.coins ? `+₹${x.coins.toLocaleString('en-IN')}` : nitro}</b></li>`;
    return out;
  }

  /** Shows the results (a moment after the line, so the finish is seen). */
  private showCard() {
    this.cardIn = 0;
    this.resultEl.classList.remove('hidden');
    this.game.closePanel = () => this.dismissResult();
  }

  /** Back onto the route, facing along it and rolling, clear of other cars. */
  private backOnRoute() {
    const g = this.game, P = this.path, T = this.tracker;
    if (!P || !T) return;
    const q = this.pose;
    let x = 0, z = 0;
    for (let back = 0; back < 80; back += 7) {
      P.at(Math.max(2, Math.min(T.s, P.finishS - 5) - back), q);
      const lat = Math.max(q.lo, Math.min(q.hi, 1));
      x = q.x + q.tz * lat;
      z = q.z - q.tx * lat;
      const near = (o: { x: number; z: number }) => Math.abs(o.x - x) < 6 && Math.abs(o.z - z) < 6;
      if (!g.traffic.agents.some((a) => !a.gone && near(a)) && !this.bots?.bots.some(near) && !g.postNear(x, z, 1.4)) break;
    }
    g.sim.setSpawn(x, q.y + 0.8, z, Math.atan2(q.tx, q.tz));
    g.sim.resetCar();
    const push = (g.sim.getParam(g.sim.paramIndex('mass')) || 1200) * 9;
    g.sim.applyCarImpulse(q.tx * push, 0, q.tz * push, x, q.y + 0.8, z);
    g.rig.snap();
    this.t += RESET_COST;
    this.feel.show(`+${RESET_COST} s`, 'Back on the road', 'down', true);
  }

  abandon() {
    if (!this.active) return;
    this.runId++;
    this.clearGhost();
    this.clearBots();
    this.active = null;
    this.state = 'idle';
    this.feel.end();
    this.game.closePanel = null;
    this.cardIn = 0;
    this.game.holdCar = false;
    this.launchBoost = 0;
    this.countEl.classList.add('hidden');
    this.resultEl.classList.add('hidden');
    this.gate.visible = this.gateNext.visible = false;
    this.hudEl.classList.add('hidden');
    this.game.routeTo(null);
    this.refreshBlips();
  }

  private routeToNext() {
    const e = this.active;
    if (!e) return;
    if (e.kind === 'rush') {
      // Route to the nearest remaining checkpoint.
      // (The sim's position: right after the trip to the start the drawn car is a frame behind.)
      const s = this.game.sim.curr, p = { x: s[S.pos], z: s[S.pos + 2] };
      let best = -1, bd = Infinity;
      e.checkpoints.forEach((c, i) => {
        if (this.done.has(i)) return;
        const d = Math.hypot(c.x - p.x, c.z - p.z);
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      this.cp = best;
    }
    const c = e.checkpoints[this.cp];
    this.game.routeTo(c ?? null, c ? this.lineAhead() : null);
    this.placeGates();
  }

  /** The race line from the car (or from where it was last on it) to the next checkpoint: what the ribbon and the radar show. */
  private lineAhead() {
    const P = this.path, T = this.tracker;
    if (!P || !T) return null;
    const to = P.cpS[this.lap * this.active!.checkpoints.length + this.cp] ?? P.finishS, q = this.pose, out: number[] = [];
    for (let s = Math.max(2, Math.min(T.at, to - 12)); s < to; s += 6) {
      P.at(s, q);
      out.push(q.x, q.z);
    }
    P.at(to, q);
    out.push(q.x, q.z);
    return out;
  }

  private placeGates() {
    const e = this.active!;
    const c = e.checkpoints[this.cp];
    if (!c) {
      this.gate.visible = this.gateNext.visible = false;
      return;
    }
    this.gateW = this.setGate(this.gate, c, this.cp > 0 ? e.checkpoints[this.cp - 1] : e.start, this.lap * e.checkpoints.length + this.cp);
    this.gate.visible = true;
    const nextIdx = e.kind === 'rush' ? -1 : this.cp + 1 < e.checkpoints.length ? this.cp + 1 : this.lap + 1 < e.laps ? 0 : -1;
    const n = nextIdx >= 0 ? e.checkpoints[nextIdx] : null;
    this.gateNext.visible = !!n;
    if (n) this.gateNext.scale.set(this.setGate(this.gateNext, n, c, this.lap * e.checkpoints.length + this.cp + 1), 1, 1);
  }

  /** Stands a ring across the road the route takes there, as wide as that road; returns its width scale. */
  private setGate(ring: THREE.Mesh, c: { x: number; z: number }, from: { x: number; z: number }, k: number) {
    const P = this.path;
    if (P && k < P.cpS.length) {
      const q = P.at(P.cpS[k], this.pose), mid = (q.lo + q.hi) / 2;
      ring.position.set(q.x + q.tz * mid, q.y + 3.2, q.z - q.tx * mid);
      ring.rotation.set(0, Math.atan2(q.tx, q.tz), 0);
      return Math.max(1, Math.min(2.6, (q.hi - q.lo + 2.6) / 8.4));
    }
    ring.position.set(c.x, this.groundY(c.x, c.z) + 3.2, c.z);
    ring.rotation.set(0, Math.atan2(c.x - from.x, c.z - from.z), 0);
    return 1;
  }

  private updateEvent(dt: number) {
    const g = this.game;
    const p = g.car.position;
    const e = this.active;
    // Prompt near event starts when free-roaming.
    if (!e || this.state === 'done') {
      let near: EventDef | null = null;
      // The results card owns Enter until it is closed (one press must not also restart).
      if (this.state !== 'done') for (const ev of this.events) if (Math.hypot(ev.start.x - p.x, ev.start.z - p.z) < 14) near = ev;
      // A newcomer who loads in on a start line gets to look round first.
      if (this.fresh) {
        this.fresh = !!near;
        near = null;
      }
      const how = `${g.hintsNo}${g.input.usingGamepad}`;
      if (near !== this.nearEvent || (near && how !== this.promptHow)) {
        this.nearEvent = near;
        this.promptHow = how;
        this.promptEl.classList.toggle('hidden', !near);
        document.body.classList.toggle('near-event', !!near);
        if (near) {
          const race = RACEABLE[near.kind];
          const best = g.save.data.best[near.id];
          this.promptEl.innerHTML =
            `<div class="ep-kind">${EVENT_LABELS[near.kind]}</div><div class="ep-name">${near.name}</div>` +
            `<div class="ep-meta">${(near.length / 1000).toFixed(1)} km · gold ${fmt(near.medals[0])} · ₹${near.reward[0].toLocaleString('en-IN')}` +
            `${best !== undefined ? ` · best ${fmt(best)}` : ''}</div><div class="ep-key">${this.nextKey()} ${race ? 'to race rivals or the clock' : 'to start'}</div>`;
        }
      }
      if (near && g.input.actions.interact && !g.paused && !g.minimap.bigOpen) {
        g.input.actions.interact = false;
        this.hidePrompt();
        this.nearEvent = null;
        // A race asks who you're up against first (Enter again starts it); the rest just start.
        if (RACEABLE[near.kind] && this.openEvent) this.openEvent(near.id);
        else void this.startEvent(near);
      }
      if (this.state === 'done') {
        const a = g.input.actions;
        if (this.cardIn > 0) {
          // (In real time: the world is in slow motion. A press doesn't wait for it.)
          if (performance.now() > this.cardIn || a.interact) this.showCard();
        } else if (!g.paused && !g.minimap.bigOpen) {
          if (a.interact) this.cardAct(this.online ? 'close' : 'next');
          else if (a.reset && !this.online) this.cardAct('again');
        }
        a.interact = a.reset = false;
        this.feel.update(dt, 'done', 0);
        if ((this.state as RunState) !== 'done') return;
      }
      // Rivals drive on to the line behind the results.
      if (this.bots) {
        this.botClock += dt;
        this.bots.update(dt, this.botClock);
        this.syncBotDots();
      }
      if (this.goFlash > 0 && (this.goFlash -= dt) <= 0) this.countEl.classList.add('hidden');
      return;
    }

    if (this.state === 'countdown' && !this.arrived) {
      g.holdCar = true;
      return;
    }
    const damage = g.save.data.owned[g.save.data.current].damage;
    this.hurt += Math.max(0, damage - this.lastDamage);
    this.lastDamage = damage;
    if (this.state === 'running' && ((g.input.actions.reset && !g.paused && !g.minimap.bigOpen) || this.feel.stranded)) {
      // Resetting during an event costs time.
      if (this.path) this.backOnRoute();
      else {
        if (!g.input.actions.reset) g.resetCar();
        this.t += RESET_COST;
      }
      this.feel.rested();
    }
    if (this.state === 'countdown') {
      this.countdown -= dt;
      g.holdCar = true;
      // Launch timing: when the throttle went down (seconds before GO).
      const toGo = this.countdown - 0.5;
      const thr = g.input.throttle > 0.5;
      if (thr && !this.throttleWas) this.throttleAt = toGo;
      if (!thr) this.throttleAt = -1;
      this.throttleWas = thr;
      const n = Math.ceil(toGo);
      this.drawCount(n);
      if (this.bots) {
        this.bots.update(dt, null);
        this.syncBotDots();
      }
      this.feel.update(dt, 'countdown', 0);
      const L = this.botLevel ? BOT_LEVELS[this.botLevel] : null;
      this.setHtml(this.hudEl, `<div class="eh-name">${e.name}</div><div class="eh-meta">${EVENT_LABELS[e.kind]}${e.laps > 1 ? ` · ${e.laps} laps` : ''} · ${(e.length / 1000).toFixed(1)} km` +
        `${L ? ` · vs ${this.bots!.bots.length} ${L.label.toLowerCase()} rivals${this.bots!.bots.some((b) => b.thug) ? ', <i class="gang-mark"></i> gang in the field' : ''}` : ''}</div>`);
      if (this.countdown <= 0.5) this.go();
      return;
    }
    if (this.state !== 'running') return;
    this.t += dt;
    if (this.goFlash > 0 && (this.goFlash -= dt) <= 0) this.countEl.classList.add('hidden');
    if (this.holdAfterGo > 0 && (this.holdAfterGo -= dt) <= 0) g.holdCar = false;
    this.tracker?.update(p.x, p.z, this.lap * e.checkpoints.length + this.cp);
    this.feel.update(dt, 'running', this.lap * e.checkpoints.length + this.cp);
    if (this.bots) {
      this.bots.update(dt, this.t);
      this.botClock = this.t;
      this.syncBotDots();
      this.boardT -= dt;
      if (this.boardT <= 0) {
        this.boardT = 0.15;
        this.drawBoard();
      }
      // Everyone else is home and you're nowhere near: did not finish.
      const last = Math.max(...this.bots.bots.map((b) => b.finished ?? Infinity));
      if (isFinite(last) && this.t > last + 75) return this.finish(false);
    }
    this.sampleTimer -= dt;
    if (this.sampleTimer <= 0) {
      this.sampleTimer = 0.1;
      const r = (v: number) => Math.round(v * 100) / 100;
      this.samples.push([r(this.t), r(p.x), r(p.z), r(g.carYaw)]);
    }
    const total = e.kind === 'rush' ? e.checkpoints.length : e.checkpoints.length * e.laps;
    const passed = e.kind === 'rush' ? this.done.size : this.lap * e.checkpoints.length + this.cp;
    const limit = e.kind === 'rush' || e.kind === 'delivery' ? e.medals[2] : 0;
    const remain = limit ? Math.max(0, limit - this.t) : 0;
    this.setHtml(this.hudEl,
      `<div class="eh-name">${e.name}</div><div class="eh-time"></div>` +
      `<div class="eh-meta">${e.kind === 'delivery' ? 'Deliver the parcel' : `Checkpoint ${passed}/${total}`}` +
      `${e.laps > 1 ? ` · Lap ${Math.min(e.laps, this.lap + 1)}/${e.laps}` : ''}${this.bots ? '' : ` · gold ${fmt(e.medals[0])}`}</div>`);
    this.hudEl.children[1].textContent = limit ? fmt(remain) : fmt(this.t);
    if (limit && remain <= 0) {
      this.finish(false);
      return;
    }
    // Pulse the gate.
    const pulse = 1 + Math.sin(this.t * 6) * 0.04;
    this.gate.scale.set(pulse * this.gateW, pulse, pulse);

    // A rush's stops count in any order: whichever one you drive into, not just the one the GPS picked.
    if (e.kind === 'rush') {
      const hit = e.checkpoints.findIndex((k, i) => !this.done.has(i) && Math.hypot(k.x - p.x, k.z - p.z) < 9);
      if (hit >= 0) this.cp = hit;
    }
    const c = e.checkpoints[this.cp];
    // Past it anywhere across the road counts, not only through the ring; the finish is the line itself.
    const T = this.tracker, k = this.lap * e.checkpoints.length + this.cp, at = this.path?.cpS[k] ?? Infinity;
    if (c && ((Math.hypot(c.x - p.x, c.z - p.z) < 9 && (!T || k + 1 < total)) || (T && T.miss < 14 && T.at >= at && T.at < at + 40))) {
      g.city.chime('checkpoint');
      if (e.kind !== 'rush') {
        this.splits.push(Math.round(this.t * 100) / 100);
        const was = this.bestSplits?.[k];
        if (was !== undefined && !this.bots && k + 1 < total) this.feel.show(`${this.t <= was ? '−' : '+'}${Math.abs(this.t - was).toFixed(2)}`, 'against your best', this.t <= was ? 'up' : 'down');
      }
      if (e.kind === 'rush') {
        this.done.add(this.cp);
        if (this.done.size >= e.checkpoints.length) return this.finish(true);
      } else {
        this.cp++;
        if (this.cp >= e.checkpoints.length) {
          this.lap++;
          if (this.lap >= e.laps) return this.finish(true);
          this.cp = 0;
          this.feel.show(this.lap + 1 === e.laps ? 'Last lap' : `Lap ${this.lap + 1} of ${e.laps}`, '', 'gold', true);
        }
      }
      this.routeToNext();
      this.refreshBlips();
    }
  }

  private finish(ok: boolean) {
    const g = this.game;
    const e = this.active!;
    this.state = 'done';
    this.clearGhost();
    this.samples.push([Math.round(this.t * 100) / 100, Math.round(g.car.position.x * 100) / 100, Math.round(g.car.position.z * 100) / 100, g.carYaw]);
    this.gate.visible = this.gateNext.visible = false;
    this.hudEl.classList.add('hidden');
    this.feel.over();
    g.routeTo(null);
    const d = g.save.data;
    let medal = -1;
    let pay = 0;
    let extra = '';
    if (ok) {
      medal = this.t <= e.medals[0] ? 0 : this.t <= e.medals[1] ? 1 : this.t <= e.medals[2] ? 2 : 3;
      pay = medal < 3 ? e.reward[medal] : Math.round(e.reward[2] * 0.3);
      if (e.kind === 'delivery') {
        // Damage on the way comes out of the fee.
        const cut = Math.round(pay * Math.min(0.8, this.hurt * 2.5));
        if (cut > 0) extra = `<div class="er-line">Parcel damage −₹${cut.toLocaleString('en-IN')}</div>`;
        pay -= cut;
      }
      const prev = d.best[e.id];
      const record = prev === undefined || this.t < prev;
      if (record) {
        d.best[e.id] = this.t;
        try {
          localStorage.setItem(`carwala.ghost.${e.id}`, JSON.stringify({
            name: 'You', time: this.t, car: d.current, color: d.owned[d.current].look.color, samples: this.samples,
          } satisfies GhostRun));
          if (this.path) localStorage.setItem(`carwala.splits.${e.id}`, JSON.stringify(this.splits));
        } catch {
          /* storage full: skip the ghost */
        }
      }
      if (record && prev !== undefined) extra += `<div class="er-line">New record! (was ${fmt(prev)})</div>`;
      d.stats.events++;
      if (!this.bots) this.addCoins(pay);
      this.onFinish?.(e, this.t);
    }
    this.game.holdCar = false;
    this.launchBoost = 0;
    if (this.bots) return this.finishRace(e, ok, extra);
    const names = ['Gold', 'Silver', 'Bronze', 'Finished'], rows = this.earnedRows();
    const total = pay + [...this.feel.tally.values()].reduce((a, x) => a + x.coins, 0);
    this.resultEl.className = `event-result medal-${ok ? medal : 'fail'} hidden`;
    this.resultEl.innerHTML = ok
      ? `<div class="er-medal">${names[medal]}</div><div class="er-name">${e.name}</div><div class="er-time">${fmt(this.t)}</div>${extra}` +
        `${rows ? `<ul class="er-earned"><li><span>Prize</span><b>+₹${pay.toLocaleString('en-IN')}</b></li>${rows}</ul>` : ''}` +
        `<div class="er-pay">+₹${total.toLocaleString('en-IN')}</div>${this.cardButtons(e, medal < 3)}`
      : `<div class="er-medal">Time up</div><div class="er-name">${e.name}</div>${this.cardButtons(e, false)}`;
    this.reveal(ok);
    g.city.chime(ok ? 'medal' : 'fail');
    g.save.touch();
    this.refreshBlips();
  }

  /** Slow motion over the line, then the card. */
  private reveal(ok: boolean) {
    if (ok && !this.online) {
      this.feel.slowMotion();
      this.cardIn = performance.now() + CARD_WAIT * 1000;
    } else this.showCard();
  }

  /** GO: the car is let go; a launch judged on when the throttle went down. */
  private go() {
    const g = this.game;
    this.state = 'running';
    this.goFlash = 0.9;
    this.drawCount(0);
    const at = this.throttleAt;
    let note = '';
    if (at >= 0 && at <= 1.05) {
      this.launchBoost = 1.1;
      note = 'Perfect launch';
      this.feel.nitro(1);
    } else if (at > 2.05) {
      // Floored it on 3: held for a moment while the clock runs.
      this.holdAfterGo = 0.8;
      note = 'False start';
    }
    g.holdCar = this.holdAfterGo > 0;
    if (note) {
      this.countEl.querySelector('.rc-note')!.textContent = note;
      this.countEl.classList.toggle('bad', note === 'False start');
    }
    g.city.chime('checkpoint');
  }

  /** The start lights: three reds, then all green on GO (n = 0). */
  private drawCount(n: number) {
    const el = this.countEl;
    el.classList.remove('hidden');
    if (n > 0) el.classList.remove('bad');
    const lit = n > 3 ? 0 : n > 0 ? 4 - n : 3;
    const lights = [0, 1, 2].map((i) => `<i class="${n === 0 ? 'go' : i < lit ? 'on' : ''}"></i>`).join('');
    const key = el.dataset.n;
    if (key === String(n)) return;
    el.dataset.n = String(n);
    el.innerHTML = `<div class="rc-lights">${lights}</div><div class="rc-num" data-n="${n}">${n > 0 ? n : 'GO!'}</div>` +
      `<div class="rc-note">${n > 0 ? 'Floor it on <b>1</b> for a perfect launch · on <b>3</b> it’s a false start' : ''}</div>`;
  }

  private syncBotDots() {
    const mm = this.game.minimap;
    mm.remotes = [...mm.remotes.filter((r) => r.id >= 0), ...(this.bots?.dots() ?? [])];
  }

  private you() {
    const d = this.game.save.data;
    return { name: d.settings.playerName || 'You', car: carById(d.current).name, color: d.owned[d.current].look.color };
  }

  /** Race positions, top right: your place big, the field with gaps in metres. */
  private drawBoard() {
    const b = this.bots;
    if (!b) return;
    const y = this.you();
    const v = Math.max(8, Math.abs(this.game.sim.curr[S.speed]));
    const list = b.standings(y.name, y.car, y.color, null, v);
    const me = list.findIndex((r) => r.you);
    const mine = list[me];
    const rows = list.map((r, i) => {
      const gap = r.you ? '' : r.finished !== null ? 'Finished' : `${r.s > mine.s ? '+' : '−'}${(Math.abs(r.s - mine.s) / (r.s > mine.s ? v : Math.max(8, r.v))).toFixed(1)} s`;
      return `<li class="${r.you ? 'you' : ''}"><i>${i + 1}</i>${r.gang ? '<i class="gang-mark"></i>' : `<s style="background:#${r.color.toString(16).padStart(6, '0')}"></s>`}<span>${r.you ? 'You' : r.name}</span><em>${gap}</em></li>`;
    }).join('');
    const p = me + 1;
    this.feel.placeNow(p, list);
    this.boardEl.classList.remove('hidden');
    this.setHtml(this.boardEl, `<div class="rb-pos"><b>${p}</b><sup>${ORD(p).slice(-2)}</sup><span>/ ${list.length}</span></div><ol>${rows}</ol>`);
  }

  /** Results of a race against rivals: the field in order, prize by place and tier. */
  private finishRace(e: EventDef, ok: boolean, extra: string) {
    const g = this.game;
    const b = this.bots!;
    const L = BOT_LEVELS[this.botLevel!];
    const y = this.you();
    this.botClock = this.t;
    const list = b.standings(y.name, y.car, y.color, ok ? this.t : null).map((r) => {
      const bot = b.bots.find((x) => x.name === r.name && !r.you);
      return { ...r, time: r.you ? (ok ? this.t : null) : bot ? b.eta(bot, this.t) : null };
    });
    // Finishers by time (rivals still driving by their pace so far), then you if you didn't finish.
    list.sort((a, c) => (a.time ?? Infinity) - (c.time ?? Infinity));
    const place = list.findIndex((r) => r.you) + 1;
    const pay = ok ? Math.round((e.reward[0] * L.pay * (PLACE_PAY[place - 1] ?? 0.04)) / 10) * 10 : 0;
    // Winning against a gang pays a bit on top.
    const bonus = ok && place === 1 && b.bots.some((x) => x.thug) ? gangBonus(e, this.botLevel!, L.pay) : 0;
    // Nobody's bumper but your own: a tenth on top.
    const clean = ok && pay && this.hurt < 0.004 ? Math.round(pay / 100) * 10 : 0;
    if (pay) this.addCoins(pay + bonus + clean);
    const gap = ok && list.length > 1 ? Math.abs((list[place === 1 ? 1 : place - 2].time ?? 1e9) - this.t) : 1e9;
    if (gap < 0.3) this.feel.show('Photo finish', `${gap.toFixed(2)} s ${place === 1 ? 'ahead of' : 'behind'} ${list[place === 1 ? 1 : place - 2].name}`, 'gold', true);
    else if (ok) this.feel.show(place === 1 ? 'You win' : ORD(place), fmt(this.t), place === 1 ? 'gold' : 'plain', true);
    if (ok) {
      const wins = botWins();
      const w = (wins[e.id] ??= {});
      const lv = this.botLevel!;
      if (!w[lv] || place < w[lv]!) w[lv] = place;
      try {
        localStorage.setItem(BOT_WINS_KEY, JSON.stringify(wins));
      } catch {
        /* ignore */
      }
    }
    const winner = list[0].time ?? 0;
    const rows = list.map((r, i) => {
      const t = r.time === null ? 'DNF' : i === 0 ? fmt(r.time) : `+${r.time - winner < 60 ? (r.time - winner).toFixed(2) : fmt(r.time - winner)}`;
      return `<tr class="${r.you ? 'you' : ''}"><td>${i + 1}</td><td>${r.gang ? '<i class="gang-mark"></i>' : `<s style="background:#${r.color.toString(16).padStart(6, '0')}"></s>`}${r.you ? 'You' : r.name}<small>${r.gang ? 'Gang · ' : ''}${r.car}</small></td><td>${t}</td></tr>`;
    }).join('');
    const tier = place <= 3 && ok ? place - 1 : 'fail';
    const earned = this.earnedRows(), extras = [...this.feel.tally.values()].reduce((a, x) => a + x.coins, 0);
    const money = pay + bonus + clean + extras, li = (l: string, n: number) => (n ? `<li><span>${l}</span><b>+₹${n.toLocaleString('en-IN')}</b></li>` : '');
    this.resultEl.className = `event-result race-result medal-${tier} hidden`;
    this.resultEl.innerHTML =
      `<div class="er-medal">${ok ? ORD(place) : 'DNF'}</div><div class="er-name">${e.name} · ${L.label} rivals</div>` +
      `${ok ? `<div class="er-time">${fmt(this.t)}</div>` : ''}${extra}<table class="er-table">${rows}</table>` +
      `<ul class="er-earned">${li(`${ORD(place)} place`, pay)}${li('Gang beaten', bonus)}${li('Not a scratch', clean)}${earned}</ul>` +
      `${money ? `<div class="er-pay">+₹${money.toLocaleString('en-IN')}</div>` : '<div class="er-line">No prize</div>'}${this.cardButtons(e, ok && place === 1)}`;
    this.reveal(ok);
    this.boardEl.classList.add('hidden');
    g.city.chime(ok && place <= 3 ? 'medal' : 'fail');
    g.save.touch();
    this.refreshBlips();
  }

  /** Set by multiplayer to submit times and ghosts. */
  onFinish: ((e: EventDef, time: number) => void) | null = null;

  /** Events sorted by distance from the car, for the menu. */
  list() {
    const p = this.game.car.position;
    return [...this.events].sort((a, b) => Math.hypot(a.start.x - p.x, a.start.z - p.z) - Math.hypot(b.start.x - p.x, b.start.z - p.z));
  }
}

/** Whole-second times (gold targets): 1:16 rather than 1:16.00. */
export function fmtShort(t: number) {
  return Number.isInteger(t) ? `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` : fmt(t);
}

export function fmt(t: number) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}
