import * as THREE from 'three/webgpu';
import type { Game } from './Game';
import type { Progression } from './Progression';
import type { Airport, SpeedRunSpot } from '../world/Airport';
import { S } from '../sim/SimBridge';
import { carById } from '../cars/catalog';
import '../ui/speedrun.css';

/**
 * Top-speed runs on the airport's longest runway. Stop on the start box and the lights count down;
 * from green the run is timed: 0-100, 0-200, quarter mile, 1 km, top speed, and the braking distance
 * from 100. Best figures are kept per car on this device.
 */
interface Figures {
  /** Seconds. */
  t100?: number;
  t200?: number;
  quarter?: number;
  km?: number;
  /** km/h: over the quarter-mile line, and the highest. */
  trap?: number;
  top?: number;
  /** Metres. */
  brake?: number;
}
type Key = 't100' | 't200' | 'quarter' | 'km' | 'top' | 'brake';
const KEY = 'carwala.speedRuns';
const QUARTER = 402.336, KMH = 3.6;
/** Coins for a run with a new best in it. */
const REWARD = 1000;
const LAMPS = 4, BEAT = 0.55;
const sec = (v: number | undefined) => (v === undefined ? '–' : `${v.toFixed(2)} s`);
const ROWS: [Key, string, (f: Figures) => string][] = [
  ['t100', '0 to 100 km/h', (f) => sec(f.t100)],
  ['t200', '0 to 200 km/h', (f) => sec(f.t200)],
  ['quarter', 'Quarter mile', (f) => (f.quarter === undefined ? '–' : `${f.quarter.toFixed(2)} s at ${Math.round(f.trap ?? 0)} km/h`)],
  ['km', '1 kilometre', (f) => sec(f.km)],
  ['top', 'Top speed', (f) => (f.top === undefined ? '–' : `${Math.round(f.top)} km/h`)],
  ['brake', 'Braking, 100 to 0', (f) => (f.brake === undefined ? '–' : `${f.brake.toFixed(1)} m`)],
];
const better = (k: Key, a: number, b: number | undefined) => b === undefined || (k === 'top' ? a > b + 0.05 : a < b - 0.005);

export class SpeedRun {
  /** A run is being timed. */
  get running() {
    return this.state === 'run';
  }
  private state: 'off' | 'near' | 'lights' | 'run' | 'done' = 'off';
  private root = new THREE.Group();
  private built = false;
  private solids: number[] = [];
  private spot: SpeedRunSpot | null = null;
  private fx = 0;
  private fz = 1;
  private t = 0;
  private still = 0;
  private clock = 0;
  private moved = false;
  private dist = 0;
  private from = 0;
  private peak = 0;
  private lastV = 0;
  private brakeAt = -1;
  private fig: Figures = {};
  private ended: 'stop' | 'off' | null = null;
  private lit = -1;
  private shown = 0;
  private gun = -1;
  private gunT = 0;
  private gunCanvas = Object.assign(document.createElement('canvas'), { width: 256, height: 128 });
  private gunTex = new THREE.CanvasTexture(this.gunCanvas);
  private markCanvas = Object.assign(document.createElement('canvas'), { width: 512, height: 512 });
  private markTex = new THREE.CanvasTexture(this.markCanvas);
  private marks: THREE.Mesh;
  private boards: THREE.Mesh;
  private promptEl: HTMLElement;
  private lightsEl: HTMLElement;
  private liveEl: HTMLElement;
  private cardEl: HTMLElement;
  private cells: Record<string, HTMLElement> = {};
  private noteEl: HTMLElement;
  private bests: Record<string, Figures> = {};

  constructor(private game: Game, private prog: Progression, private airport: Airport) {
    try {
      this.bests = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Figures>;
    } catch { /* a damaged record starts afresh */ }
    const el = (cls: string, html = '') => {
      const d = document.createElement('div');
      d.className = `${cls} hidden`;
      d.innerHTML = html;
      document.body.append(d);
      return d;
    };
    this.promptEl = el('event-prompt strip-prompt', '<div class="ep-kind">Runway</div><div class="ep-name">Speed run</div><div class="ep-meta"></div>');
    this.promptEl.style.pointerEvents = 'none';
    this.lightsEl = el('race-count strip-count', `<div class="rc-lights">${'<i></i>'.repeat(LAMPS)}</div><div class="rc-note"></div>`);
    const cell = (k: string, label: string) => `<div data-k="${k}"><i>${label}</i><b>–</b></div>`;
    this.liveEl = el('strip-live', cell('t100', '0-100') + cell('t200', '0-200') + cell('quarter', 'Quarter mile') + cell('top', 'Top speed') + '<p></p>');
    this.liveEl.querySelectorAll<HTMLElement>('[data-k]').forEach((d) => (this.cells[d.dataset.k!] = d));
    this.noteEl = this.liveEl.querySelector('p')!;
    this.cardEl = el('event-result strip-result');

    for (const t of [this.gunTex, this.markTex]) t.colorSpace = THREE.SRGBColorSpace;
    // Paint on the runway; the boards beside it. In the scene, empty, before the shaders are compiled.
    const paint = new THREE.MeshStandardMaterial({ map: this.markTex, transparent: true, roughness: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -10 });
    this.marks = new THREE.Mesh(new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2), paint);
    this.marks.receiveShadow = true;
    this.boards = new THREE.Mesh(this.boardShape(null), new THREE.MeshStandardMaterial({ map: this.gunTex, emissiveMap: this.gunTex, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.5 }));
    this.boards.frustumCulled = false;
    this.root.add(this.marks, this.boards);
    this.root.visible = false;
    game.scene.add(this.root);
    this.drawMarks();
    this.drawGun(0);
    game.hooks.step.push(() => this.step());
    game.hooks.frame.push((dt) => this.frame(dt));
  }

  /** Every physics step: the clock and the distance are exact to 1/120 s. */
  private step() {
    if (this.state !== 'run' || this.ended || this.game.paused) return;
    const s = this.game.sim.curr, dt = this.game.sim.dt, x = s[S.pos], z = s[S.pos + 2], sp = this.spot!;
    const along = (x - sp.x) * this.fx + (z - sp.z) * this.fz, side = Math.abs((x - sp.x) * this.fz - (z - sp.z) * this.fx);
    const d = along - this.from, v = Math.max(0, s[S.speed]);
    // Reset, towed or sent elsewhere; or off the runway.
    if (Math.abs(d - this.dist) > 15) {
      this.ended = 'off';
      this.fig = {};
      return;
    }
    if (side > sp.hw + 12 || along > sp.length + 60 || along < -60) {
      this.ended = 'off';
      return;
    }
    if (!this.moved) {
      // The clock starts as the car does, so a slow reaction costs nothing.
      if (d < 0.25) return;
      this.moved = true;
      this.clock = dt;
    } else this.clock += dt;
    const f = this.fig, kmh = v * KMH, was = this.lastV * KMH;
    const cross = (at: number) => this.clock - dt * (kmh > was ? Math.min(1, (kmh - at) / (kmh - was)) : 0);
    if (f.t100 === undefined && kmh >= 100) f.t100 = cross(100);
    if (f.t200 === undefined && kmh >= 200) f.t200 = cross(200);
    const over = (at: number) => this.clock - (d - at) / Math.max(1, v);
    if (f.quarter === undefined && d >= QUARTER) {
      f.quarter = over(QUARTER);
      f.trap = kmh;
    }
    if (f.km === undefined && d >= 1000) f.km = over(1000);
    this.peak = Math.max(this.peak, kmh);
    // Braking: from passing 100 on the way down with the brakes on, to a stop.
    const braking = s[S.brake] > 0.15 || s[S.handbrake] > 0.5;
    if (was > 100 && kmh <= 100) this.brakeAt = braking ? d - v * dt * ((100 - kmh) / Math.max(0.01, was - kmh)) : -1;
    else if (kmh > 100 || (!braking && kmh > 3)) this.brakeAt = -1;
    if (d > 15 && v < 0.4) {
      if (this.brakeAt >= 0) f.brake = d - this.brakeAt;
      this.ended = 'stop';
    }
    this.lastV = v;
    this.dist = d;
  }

  private frame(dt: number) {
    const g = this.game, on = this.airport.active && !!this.airport.speedRun;
    if (on && !this.built) this.build(this.airport.speedRun!);
    if (on !== this.root.visible) this.show(on);
    if (!on) {
      if (this.state !== 'off') this.reset();
      return;
    }
    if (g.paused || g.frozen) return;
    const s = g.sim.curr, sp = this.spot!, x = s[S.pos], z = s[S.pos + 2], v = Math.abs(s[S.speed]);
    const along = (x - sp.x) * this.fx + (z - sp.z) * this.fz, side = (x - sp.x) * this.fz - (z - sp.z) * this.fx;
    this.board(dt, along, Math.abs(side), v);
    const facing = Math.sin(g.carYaw) * this.fx + Math.cos(g.carYaw) * this.fz;
    const inBox = Math.abs(side) < 7.5 && along > -11 && along < 5 && facing > 0.94 && !this.prog.busy;
    switch (this.state) {
      case 'off':
      case 'near': {
        if (inBox !== (this.state === 'near')) {
          this.state = inBox ? 'near' : 'off';
          this.still = 0;
          this.promptEl.classList.toggle('hidden', !inBox);
        }
        if (!inBox) break;
        this.promptEl.querySelector('.ep-meta')!.textContent = v > 0.5 ? 'Stop here to start' : 'Hold still for the lights';
        this.still = v < 0.35 ? this.still + dt : 0;
        if (this.still > 0.9) this.arm(along);
        break;
      }
      case 'lights': {
        this.t += dt;
        const n = Math.min(LAMPS, Math.floor(this.t / BEAT) + 1);
        // Off the line before green: from the top.
        if (Math.abs(along - this.from) > 0.5) {
          this.lightsEl.classList.add('hidden');
          g.hud.toast('Too early. Stop and wait for green', 2.5);
          this.reset();
          break;
        }
        if (n !== this.lit) {
          this.lit = n;
          this.lightsEl.querySelectorAll('i').forEach((l, i) => (l.className = i < n ? 'on' : ''));
          g.city.chime('checkpoint');
        }
        if (this.t >= LAMPS * BEAT) this.go(along);
        break;
      }
      case 'run':
        this.t += dt;
        if (this.t > 1.1) this.lightsEl.classList.add('hidden');
        if (this.ended) this.finish();
        else if ((this.shown -= dt) <= 0) {
          this.shown = 0.08;
          this.live();
        }
        break;
      case 'done':
        // Reading it is not driving: it goes on its own once the car is well under way again.
        if (g.input.actions.interact || (v > 14 && (this.t += dt) > 1.5)) this.reset();
        break;
    }
  }

  private arm(along: number) {
    this.state = 'lights';
    this.t = 0;
    this.lit = -1;
    this.from = along;
    this.promptEl.classList.add('hidden');
    this.lightsEl.classList.remove('hidden');
    this.lightsEl.querySelector('.rc-note')!.textContent = 'Go on green';
  }

  private go(along: number) {
    this.state = 'run';
    this.t = this.clock = this.peak = this.lastV = 0;
    this.dist = 0;
    this.from = along;
    this.moved = false;
    this.brakeAt = -1;
    this.fig = {};
    this.ended = null;
    this.lightsEl.querySelectorAll('i').forEach((l) => (l.className = 'go'));
    this.lightsEl.querySelector('.rc-note')!.textContent = '';
    this.game.city.chime('medal');
    document.body.classList.add('in-strip');
    this.liveEl.classList.remove('hidden');
    this.live();
  }

  private live() {
    const f = this.fig, c = this.clock, set = (k: string, html: string, cls: string) => {
      const d = this.cells[k], b = d.lastElementChild as HTMLElement;
      if (b.innerHTML !== html) b.innerHTML = html;
      if (d.className !== cls) d.className = cls;
    };
    const time = (k: 't100' | 't200' | 'quarter') => (f[k] !== undefined ? set(k, `${f[k]!.toFixed(2)}<small> s</small>`, 'on') : set(k, `${c.toFixed(1)}<small> s</small>`, 'off'));
    time('t100');
    time('t200');
    time('quarter');
    set('top', `${Math.round(this.peak)}<small> km/h</small>`, '');
    const left = this.spot!.length - this.dist - this.from;
    const note = this.lastV * KMH > 60 && left < 900 ? 'Runway ends soon. Brake!' : this.peak > 110 && f.quarter !== undefined ? 'Brake to a stop to finish' : '';
    if (this.noteEl.textContent !== note) this.noteEl.textContent = note;
  }

  private finish() {
    const f = this.fig;
    f.top = this.peak;
    this.liveEl.classList.add('hidden');
    // Barely moved, or taken off the runway: nothing worth a card.
    if (this.ended === 'off' && f.t100 === undefined) return this.reset();
    if (this.peak < 40) return this.reset();
    const id = this.game.save.data.current, best = (this.bests[id] ??= {}), fresh = new Set<Key>();
    const old: Figures = { ...best };
    for (const [k] of ROWS) {
      const v = f[k];
      if (v === undefined || !better(k, v, best[k])) continue;
      best[k] = v;
      if (k === 'quarter') best.trap = f.trap;
      fresh.add(k);
    }
    if (fresh.size) {
      this.prog.addCoins(REWARD);
      this.game.city.chime('medal');
      try {
        localStorage.setItem(KEY, JSON.stringify(this.bests));
      } catch { /* private window: kept until the page closes */ }
    }
    const rows = ROWS.map(([k, label, show]) => `<tr class="${fresh.has(k) ? 'new' : ''}"><td>${label}</td><td>${show(f)}</td><td>${fresh.has(k) && old[k] === undefined ? 'First time' : show(old)}</td></tr>`).join('');
    this.cardEl.innerHTML =
      `<button class="ui-close" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg></button><div class="er-medal">${Math.round(this.peak)} <small>km/h</small></div><div class="er-name">${carById(id).name}</div>` +
      `<table class="er-table"><tr><th></th><th>This run</th><th>Your best</th></tr>${rows}</table>` +
      (fresh.size ? `<div class="er-pay">New best: +₹${REWARD.toLocaleString('en-IN')}</div>` : '');
    this.cardEl.querySelector('button')!.onclick = () => this.reset();
    this.cardEl.classList.remove('hidden');
    this.state = 'done';
    this.t = 0;
  }

  private reset() {
    this.state = 'off';
    this.still = 0;
    this.ended = null;
    document.body.classList.remove('in-strip');
    for (const e of [this.promptEl, this.lightsEl, this.liveEl, this.cardEl]) e.classList.add('hidden');
  }

  // --- On the runway ----------------------------------------------------------------------------------
  private at(s: number, v: number): [number, number] {
    const p = this.spot!;
    // v: to the right of the run.
    return [p.x + this.fx * s - this.fz * v, p.z + this.fz * s + this.fx * v];
  }

  private build(p: SpeedRunSpot) {
    this.built = true;
    this.spot = p;
    this.fx = Math.sin(p.yaw);
    this.fz = Math.cos(p.yaw);
    const [x, z] = this.at(-3, 0);
    this.marks.position.set(x, 0.05, z);
    // (The picture's top is the way the run goes: the plane's own -z.)
    this.marks.rotation.y = p.yaw + Math.PI;
    this.marks.updateMatrix();
    this.boards.geometry.dispose();
    this.boards.geometry = this.boardShape(p);
  }

  /** Solid posts under the boards while the airport is up. */
  private show(on: boolean) {
    this.root.visible = on;
    const sim = this.game.sim;
    for (const id of this.solids) sim.removeStatic(id);
    this.solids.length = 0;
    if (on) for (const s of BOARDS) {
      const [x, z] = this.at(s, -(this.spot!.hw + 7));
      this.solids.push(sim.addBox([2.2, 1.4, 0.2], [x, 1.4, z], [0, Math.sin(this.spot!.yaw / 2), 0, Math.cos(this.spot!.yaw / 2)]));
    }
  }

  /** Every speed board as one mesh: the display faces the run, the rest takes a dark corner of the picture. */
  private boardShape(p: SpeedRunSpot | null) {
    const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
    const quad = (pts: number[][], n: number[], t: number[][]) => {
      const b = pos.length / 3;
      pts.forEach((q, i) => {
        pos.push(...q);
        nrm.push(...n);
        uv.push(...t[i]);
      });
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    const dark = [[0.01, 0.01], [0.02, 0.01], [0.02, 0.02], [0.01, 0.02]];
    for (const s of p ? BOARDS : [0]) {
      const c = p ? this.at(s, -(p.hw + 7)) : [0, 0], f = [this.fx, this.fz], r = [-this.fz, this.fx];
      const at = (a: number, y: number, d: number) => [c[0] + r[0] * a + f[0] * d, y, c[1] + r[1] * a + f[1] * d];
      // Facing back down the run, read from left to right.
      quad([at(-2.1, 1.5, -0.13), at(2.1, 1.5, -0.13), at(2.1, 3.6, -0.13), at(-2.1, 3.6, -0.13)], [-f[0], 0, -f[1]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      quad([at(2.1, 1.5, 0.13), at(-2.1, 1.5, 0.13), at(-2.1, 3.6, 0.13), at(2.1, 3.6, 0.13)], [f[0], 0, f[1]], dark);
      quad([at(-2.1, 3.6, -0.13), at(2.1, 3.6, -0.13), at(2.1, 3.6, 0.13), at(-2.1, 3.6, 0.13)], [0, 1, 0], dark);
      for (const m of [-1.6, 1.6]) for (const e of [-1, 1]) quad([at(m - 0.08 * e * -1, 0, 0.08 * e), at(m + 0.08 * e * -1, 0, 0.08 * e), at(m + 0.08 * e * -1, 1.5, 0.08 * e), at(m - 0.08 * e * -1, 1.5, 0.08 * e)], [f[0] * e, 0, f[1] * e], dark);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }

  private board(dt: number, along: number, side: number, v: number) {
    const near = side < 40 && along > -30 && along < this.spot!.length;
    const n = near ? Math.round(v * KMH) : 0;
    if ((this.gunT -= dt) > 0 || n === this.gun) return;
    this.gunT = 0.12;
    this.drawGun(n);
  }

  private drawGun(n: number) {
    this.gun = n;
    const g = this.gunCanvas.getContext('2d')!;
    g.fillStyle = '#0b0d10';
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = n > 0 ? '#ffc21a' : '#5b4a1a';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '800 104px "Barlow Condensed", Arial, sans-serif';
    g.fillText(n > 0 ? String(n) : '---', 104, 68);
    g.font = '700 26px "Barlow Condensed", Arial, sans-serif';
    g.fillText('km/h', 216, 96);
    this.gunTex.needsUpdate = true;
  }

  private drawMarks() {
    const g = this.markCanvas.getContext('2d')!;
    g.clearRect(0, 0, 512, 512);
    // Chequered line across the front, a box to stop in, the words.
    for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) {
      g.fillStyle = (i + j) % 2 ? '#f4f4f0' : '#15161a';
      g.fillRect(i * 32, 8 + j * 32, 32, 32);
    }
    g.strokeStyle = '#d4f25a';
    g.lineWidth = 12;
    g.strokeRect(70, 96, 372, 300);
    g.fillStyle = '#f4f4f0';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '800 92px "Barlow Condensed", Arial, sans-serif';
    g.fillText('SPEED RUN', 256, 456);
    this.markTex.needsUpdate = true;
  }
}

/** Speed boards: metres from the start (the quarter mile, 1 km and on). */
const BOARDS = [150, QUARTER, 700, 1000, 1500, 2000, 2600, 3200, 3800, 4300];
