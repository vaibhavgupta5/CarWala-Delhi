import * as THREE from 'three/webgpu';
import { attribute, float, fract, instancedDynamicBufferAttribute, mix, smoothstep, step, time, uniform, uv, vec3, abs, positionLocal } from 'three/tsl';
import type { Game } from './Game';
import type { EventDef } from './events';
import { RacePath, Tracker, type Bot, type PathPose, type RaceBots, type RaceMoment } from './RaceBots';
import { nitroSpec } from '../cars/upgrades';
import { S } from '../sim/SimBridge';
import { loadSample, loopVoice } from '../audio/samples';
import { VOICE_CLIPS } from '../city/voiceClips';

/** What a race paid besides its prize. */
export interface Extra {
  label: string;
  n: number;
  coins: number;
}

const TAKEDOWN_PAY = 150;
/** Paid takedowns in one race (after that they only show). */
const TAKEDOWN_MAX = 4;
/** Behind a rival within this many metres (nose to tail), and this far off its line, there's a tow. */
const TOW_LEN = 24, TOW_WIDE = 1.5;
/** The tow's push (m/s²) and the nitro it earns (s of nitro a second). */
const TOW_PUSH = 1.9, TOW_NITRO = 0.28;

/** What rivals shout (recorded lines only: src/city/voiceClips.ts). `rude`: not with clean street talk. */
const SAY: Record<'pass' | 'passed' | 'hit' | 'slip', { line: string; rude?: boolean }[]> = {
  // Going past the player.
  pass: [{ line: 'Side de do bhai!' }, { line: 'Thoda toh hilo bhai!' }, { line: 'Bhai sahab, hatiye zara!' }, { line: 'Jagah hai toh nikal ja!' }, { line: 'Abe chal nikal, hero!', rude: true }, { line: 'Abe gadhe, side le!', rude: true }, { line: 'Abe hat na be!', rude: true }],
  // The player going past them.
  passed: [{ line: 'Rocket hai kya?' }, { line: 'Speed dekh iski!' }, { line: 'Formula One samjha hai kya?' }, { line: 'Itni jaldi kahan hai?' }, { line: 'Thoda ruk ja na bhai!' }, { line: 'Abe Schumacher ki aulaad!', rude: true }],
  hit: [{ line: 'Oye! Gaadi hai ya tank?' }, { line: 'Arre bhai! Dekh ke chala!' }, { line: 'Mera bumper! Abhi naya lagwaya tha!' }, { line: 'Gaadi chalana seekh ke aa pehle!' }, { line: 'Abe ruk! Tujhe toh main dekhta hoon!', rude: true }, { line: 'Abe tu insaan hai ya bulldozer?', rude: true }],
  slip: [{ line: 'Arre arre arre!' }, { line: 'Mummy!' }],
};
const GANG_SAY = [{ line: 'Aukaat mein reh!' }, { line: 'Peeche hat, peeche!' }, { line: 'Tu jaanta nahi main kaun hoon!', rude: true }, { line: 'Abe hat na be!', rude: true }];
const WOMEN = new Set(['Pinky', 'Dimpy']);

interface Board {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Which way its chevrons run, seen from the road the race comes along. */
  dir: number;
  /** Along the route. */
  s: number;
  /** Knocked over: how far (0..1), which way and how fast it slid. */
  fell: number;
  hit: boolean;
  vx: number;
  vz: number;
}
const MAX_BOARDS = 72;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/**
 * What makes a race feel like one, on top of the clock and the rivals: the tow behind another car,
 * places won and lost, close calls and takedowns paying nitro, rivals who talk back, an arrow for the
 * next turn, boards across the wrong streets, wrong-way and off-route warnings, and the slow-motion
 * finish. Everything drawn is made once at start-up and hidden outside races: one draw call each for
 * the boards, the finish arch, the nitro flames and the wind streaks.
 */
export class RaceFeel {
  readonly root = new THREE.Group();
  path: RacePath | null = null;
  tracker: Tracker | null = null;
  private bots: RaceBots | null = null;
  private e: EventDef | null = null;
  /** The tow (0..1), and seconds since the last one was announced. */
  tow = 0;
  private towSaid = 0;
  private place = 0;
  private placeT = 0;
  private wrong = 0;
  private off = 0;
  private roof = 0;
  private stretch = false;
  private sayT = 0;
  private voiceNo = 0;
  private slow = 0;
  private passSaid = new Map<Bot, number>();
  readonly tally = new Map<string, Extra>();
  takedowns = 0;
  /** Pays the player now (set by the event runner). */
  pay: (coins: number) => void = () => {};

  private pose: PathPose = { x: 0, y: 0, z: 0, tx: 0, tz: 1, lo: 0, hi: 0, i: 0 };
  private pop: HTMLElement;
  private popQ: { html: string; cls: string; t: number }[] = [];
  private popT = 0;
  private alertEl: HTMLElement;
  private alertWas = '';
  private arrow: HTMLElement;
  private arrowIn: HTMLElement;
  private arrowTxt: HTMLElement;
  private arrowWas = '';
  private towEl: HTMLElement;
  private towWas = -1;
  private sayEl: HTMLElement;

  private boards: Board[] = [];
  private boardMesh: THREE.InstancedMesh;
  private boardDir: THREE.InstancedBufferAttribute;
  private boardT = 0;
  private near: Board[] = [];
  private arch: THREE.Mesh;
  private flames: THREE.InstancedMesh;
  private streaks: THREE.Mesh;
  private streakK = uniform(0);
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private eu = new THREE.Euler(0, 0, 0, 'YXZ');
  private v = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);

  private ctx: AudioContext | null = null;
  private wind: GainNode | null = null;
  private engines: { src: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode }[] = [];

  constructor(private game: Game) {
    const el = (cls: string) => {
      const d = document.createElement('div');
      d.className = `${cls} hidden`;
      document.body.append(d);
      return d;
    };
    this.pop = el('race-pop');
    this.alertEl = el('race-alert');
    this.arrow = el('race-arrow');
    this.arrow.innerHTML = '<div class="ra-3d"><svg viewBox="-50 -50 100 100" aria-hidden="true"><path d="M0-44L40 4H17V42H-17V4H-40Z"/></svg></div><span></span>';
    this.arrowIn = this.arrow.querySelector('svg')! as unknown as HTMLElement;
    this.arrowTxt = this.arrow.querySelector('span')!;
    this.towEl = el('race-tow');
    this.towEl.innerHTML = '<span>Slipstream</span><i><b></b></i>';
    this.sayEl = el('race-say');

    // Boards with running chevrons (one draw), across the streets the race doesn't take.
    const board = new THREE.BufferGeometry();
    {
      const g = new THREE.BoxGeometry(2.3, 0.62, 0.05);
      g.translate(0, 0.98, 0);
      const legs = [-0.85, 0.85].map((x) => new THREE.BoxGeometry(0.07, 1.3, 0.07).translate(x, 0.65, -0.06));
      const feet = [-0.85, 0.85].map((x) => new THREE.BoxGeometry(0.09, 0.05, 0.7).translate(x, 0.03, -0.02));
      const all = [g, ...legs, ...feet].map((x) => x.toNonIndexed());
      const n = all.reduce((a, b) => a + b.attributes.position.count, 0);
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uvs = new Float32Array(n * 2), part = new Float32Array(n);
      let o = 0;
      all.forEach((b, k) => {
        pos.set(b.attributes.position.array, o * 3);
        nor.set(b.attributes.normal.array, o * 3);
        uvs.set(b.attributes.uv.array, o * 2);
        // The panel's two faces carry the chevrons.
        for (let i = 0; i < b.attributes.position.count; i++) part[o + i] = k === 0 && Math.abs(b.attributes.normal.getZ(i)) > 0.5 ? 1 : 0;
        o += b.attributes.position.count;
      });
      board.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      board.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      board.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      board.setAttribute('part', new THREE.BufferAttribute(part, 1));
    }
    this.boardDir = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BOARDS), 1);
    const bm = new THREE.MeshStandardNodeMaterial({ roughness: 0.6 });
    {
      const dir = instancedDynamicBufferAttribute(this.boardDir, 'float') as unknown as ReturnType<typeof float>;
      // Chevrons: bands of x bent by the height, moving the way they point.
      const x = uv().x.sub(0.5).mul(dir), bend = abs(uv().y.sub(0.5)).mul(0.42);
      const band = step(0.5, fract(x.mul(4).add(bend.mul(2.2)).sub(time.mul(0.9))));
      const p = attribute('part', 'float') as unknown as ReturnType<typeof float>;
      const face = mix(vec3(0.02, 0.02, 0.025), vec3(1, 0.68, 0.02), band);
      bm.colorNode = mix(vec3(0.75, 0.75, 0.78), face, p);
      bm.emissiveNode = vec3(1, 0.62, 0.02).mul(band).mul(p).mul(0.55);
    }
    this.boardMesh = new THREE.InstancedMesh(board, bm, MAX_BOARDS);
    this.boardMesh.frustumCulled = false;
    this.boardMesh.count = 1;
    this.boardMesh.setMatrixAt(0, this.m4.makeScale(0, 0, 0));

    // The finish: a chequered banner on two posts over the road, and a chequered line on it (unit width: scaled to the road).
    {
      const parts = [
        { g: new THREE.BoxGeometry(1, 1.1, 0.12).translate(0, 5.4, 0), k: 1 },
        { g: new THREE.PlaneGeometry(1, 1.6).rotateX(-Math.PI / 2).translate(0, 0.045, 0), k: 2 },
        { g: new THREE.BoxGeometry(0.02, 5.9, 0.24).translate(-0.5, 2.95, 0), k: 0 },
        { g: new THREE.BoxGeometry(0.02, 5.9, 0.24).translate(0.5, 2.95, 0), k: 0 },
      ].map((p) => ({ g: p.g.toNonIndexed(), k: p.k }));
      const n = parts.reduce((a, b) => a + b.g.attributes.position.count, 0);
      const g = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uvs = new Float32Array(n * 2), part = new Float32Array(n);
      let o = 0;
      for (const p of parts) {
        pos.set(p.g.attributes.position.array, o * 3);
        nor.set(p.g.attributes.normal.array, o * 3);
        uvs.set(p.g.attributes.uv.array, o * 2);
        part.fill(p.k, o, o + p.g.attributes.position.count);
        o += p.g.attributes.position.count;
      }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      g.setAttribute('part', new THREE.BufferAttribute(part, 1));
      const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.7, side: THREE.DoubleSide });
      const p = attribute('part', 'float') as unknown as ReturnType<typeof float>;
      const wide = this.archWide;
      const cu = step(0.5, fract(uv().x.mul(wide).mul(0.9))), cv = step(0.5, fract(uv().y.mul(1.0)));
      const chk = abs(cu.sub(cv));
      const on = step(0.5, p);
      m.colorNode = mix(vec3(0.9, 0.12, 0.08), mix(vec3(0.03), vec3(0.95), chk), on);
      m.emissiveNode = vec3(0.35).mul(chk).mul(step(0.5, p).sub(step(1.5, p)));
      this.arch = new THREE.Mesh(g, m);
    }

    // Nitro at a rival's tail: a short cone, drawn for whoever is using it.
    const cone = new THREE.ConeGeometry(0.17, 1.15, 8, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.6);
    this.flames = new THREE.InstancedMesh(cone, new THREE.MeshBasicMaterial({ color: 0x59c8ff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), 8);
    this.flames.frustumCulled = false;
    this.flames.count = 1;
    this.flames.setMatrixAt(0, this.m4);

    // Wind streaks past the camera in a tow: moved by the shader, nothing to update but where the camera is.
    {
      const N = 34, pos: number[] = [], seed: number[] = [], idx: number[] = [];
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2 + (i % 3) * 0.35, r = 1.9 + ((i * 7) % 10) * 0.16, w = 0.011;
        const x = Math.cos(a) * r * 1.5, y = Math.sin(a) * r * 0.8, px = -Math.sin(a) * w, py = Math.cos(a) * w, sd = (i * 0.618) % 1;
        pos.push(x - px, y - py, 0, x + px, y + py, 0, x - px, y - py, -2.6, x + px, y + py, -2.6);
        for (let k = 0; k < 4; k++) seed.push(sd, k < 2 ? 0 : 1);
        idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(seed, 2));
      g.setIndex(idx);
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, fog: false });
      const go = fract(time.mul(2.1).add(uv().x));
      m.positionNode = positionLocal.add(vec3(0, 0, go.mul(13).sub(13)));
      m.colorNode = vec3(1);
      m.opacityNode = this.streakK.mul(0.34).mul(smoothstep(0, 0.35, go)).mul(float(1).sub(smoothstep(0.75, 1, go))).mul(float(1).sub(uv().y.mul(0.7)));
      this.streaks = new THREE.Mesh(g, m);
      this.streaks.frustumCulled = false;
      this.streaks.renderOrder = 20;
    }
    this.root.name = 'race';
    this.root.add(this.boardMesh, this.arch, this.flames, this.streaks);
    // (Seen by the loading screen's shader pass, then hidden until a race.)
    this.root.position.y = -500;

    game.hooks.step.push(() => {
      if (this.tow < 0.05 || game.paused || game.holdCar) return;
      const m = game.sim.getParam(game.sim.paramIndex('mass')) || 1200, a = TOW_PUSH * this.tow * game.sim.dt * m, p = game.car.position;
      game.sim.applyCarImpulse(Math.sin(game.carYaw) * a, 0, Math.cos(game.carYaw) * a, p.x, p.y, p.z);
    });
    const start = game.audio.onStart;
    game.audio.onStart = (ctx, out) => {
      start?.(ctx, out);
      this.startAudio(ctx, out);
    };
  }
  private archWide = uniform(10);

  // ---- Start and stop ----

  begin(e: EventDef, path: RacePath | null, tracker: Tracker | null, bots: RaceBots | null) {
    this.end();
    this.e = e;
    this.path = path;
    this.tracker = tracker;
    this.bots = bots;
    this.tally.clear();
    this.passSaid.clear();
    this.takedowns = 0;
    this.place = 0;
    this.stretch = false;
    this.wrong = this.off = this.roof = this.tow = 0;
    this.sayT = 4;
    this.root.position.y = 0;
    this.root.visible = true;
    this.flames.count = 0;
    this.streaks.visible = false;
    if (bots) bots.onMoment = (what, b) => this.moment(what, b);
    this.arch.visible = false;
    if (path) {
      this.boards = this.lineBoards(path);
      const p = path.at(path.finishS, this.pose), wide = Math.max(6, p.hi - p.lo + 3.4);
      const mid = (p.lo + p.hi) / 2;
      this.arch.visible = true;
      this.archWide.value = wide;
      this.arch.scale.set(wide, 1, 1);
      this.arch.position.set(p.x + p.tz * mid, p.y, p.z - p.tx * mid);
      this.arch.rotation.set(0, Math.atan2(p.tx, p.tz), 0);
    } else this.boards = [];
    this.boardT = 0;
    this.near.length = 0;
  }

  /** Off everything but the finish's slow motion (which runs out by itself). */
  end() {
    this.e = this.path = this.tracker = this.bots = null;
    this.tow = 0;
    this.root.visible = false;
    this.popQ.length = 0;
    this.popT = 0;
    this.sayT = 0;
    for (const x of [this.pop, this.alertEl, this.arrow, this.towEl, this.sayEl]) x.classList.add('hidden');
    this.alertWas = this.arrowWas = '';
    this.towWas = -1;
    this.wind?.gain.setTargetAtTime(0, this.ctx!.currentTime, 0.1);
    this.hushEngines();
    this.setRate(1);
    this.slow = 0;
  }

  /** The race is over: the HUD goes, the rivals drive on behind the results. */
  over() {
    this.tow = 0;
    this.streaks.visible = false;
    for (const x of [this.alertEl, this.arrow, this.towEl]) x.classList.add('hidden');
    this.alertWas = this.arrowWas = '';
    this.towWas = -1;
    this.wind?.gain.setTargetAtTime(0, this.ctx!.currentTime, 0.1);
  }

  /** Boards across the streets the route doesn't take where it turns off, facing the cars as they come. */
  private lineBoards(path: RacePath) {
    const out: Board[] = [], g = this.game.graph, t = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    const done = new Set<number>();
    for (let i = 14; i < path.n - 14; i++) {
      const a = path.tangent(i - 8), b = path.tangent(i + 8);
      const turn = Math.atan2(a[1] * b[0] - a[0] * b[1], a[0] * b[0] + a[1] * b[1]);
      if (Math.abs(turn) < 0.5) continue;
      // The junction in this bend, once.
      const near = g.nearest(path.x[i], path.z[i], 14, (e) => !e.pedestrian && e.cls !== 'footway');
      if (!near) continue;
      const node = near.s < near.edge.len / 2 ? near.edge.a : near.edge.b;
      if (done.has(node) || g.adj[node].length < 3) continue;
      g.sample(near.edge, node === near.edge.a ? 0 : near.edge.len, t);
      const nx = t.x, nz = t.z;
      if (Math.hypot(nx - path.x[i], nz - path.z[i]) > 14) continue;
      done.add(node);
      const wide = Math.max(...g.adj[node].map((id) => g.edges[id].halfW));
      for (const id of g.adj[node]) {
        const e = g.edges[id];
        if (e.cls === 'footway' || e.pedestrian || e.len < 12) continue;
        const back = Math.min(e.len - 2, wide + 2.5), at = e.a === node ? back : e.len - back;
        g.sample(e, at, t);
        // The route's own streets stay open.
        const n = path.passes(t.x, t.z, this.passI);
        let own = false;
        for (let k = 0; k < n; k++) if (Math.hypot(path.x[this.passI[k]] - t.x, path.z[this.passI[k]] - t.z) < e.halfW + 0.8) own = true;
        if (own) continue;
        const sg = e.a === node ? 1 : -1, ox = t.dx * sg, oz = t.dz * sg;
        // (Not behind the cars as they arrive.)
        if (ox * a[0] + oz * a[1] < -0.5) continue;
        const count = Math.max(1, Math.min(4, Math.floor((e.halfW * 2) / 2.9))), gap = (e.halfW * 2) / count;
        for (let k = 0; k < count; k++) {
          const l = -e.halfW + gap * (k + 0.5), x = t.x + oz * l, z = t.z - ox * l;
          if (g.inBuilding(x, z) || out.length >= 400) continue;
          // Facing back at the junction. (Its own x axis then runs the other way from the street's left.)
          out.push({ x, y: t.y, z, yaw: Math.atan2(-ox, -oz), dir: b[0] * -oz + b[1] * ox > 0 ? 1 : -1, s: i * 2, fell: 0, hit: false, vx: 0, vz: 0 });
        }
      }
    }
    return out.sort((a, b) => a.s - b.s);
  }
  private passI: number[] = [];

  // ---- Every frame ----

  /** `state`: on the grid, racing, or crossed the line. */
  update(dt: number, state: 'countdown' | 'running' | 'done', cp: number) {
    if (this.slow > 0 && (this.slow -= dt / Math.max(0.2, this.rate)) <= 0) this.setRate(1);
    if (!this.e) return;
    const g = this.game, s = g.sim.curr, speed = s[S.speed];
    this.drawPops(dt / this.rate);
    this.drawBoards(dt);
    this.drawFlames();
    this.engineNoise(state);
    if (this.sayT > 0 && (this.sayT -= dt) <= 0) this.sayEl.classList.add('hidden');
    if (state !== 'running') return;
    this.placeT += dt;
    this.drift(dt, speed);
    const T = this.tracker, P = this.path;
    if (!T || !P) return;
    // Pointing the way, and warnings when it isn't followed.
    P.at(T.at, this.pose);
    const vx = Math.sin(g.carYaw), vz = Math.cos(g.carYaw), along = vx * this.pose.tx + vz * this.pose.tz;
    this.wrong = along < -0.35 && speed > 4 && T.miss < 16 ? this.wrong + dt : Math.max(0, this.wrong - dt * 3);
    this.off = T.miss > 28 ? this.off + dt : 0;
    // On its roof or side: it won't get up by itself.
    const up = 1 - 2 * (s[S.quat] ** 2 + s[S.quat + 2] ** 2);
    this.roof = up < 0.35 && Math.abs(speed) < 2.5 ? this.roof + dt : 0;
    const key = g.input.hint('reset');
    const back = key === null ? '' : ` · <b>${key}</b> puts you back on the road`;
    this.alert(this.roof > 0.6 ? 'Upside down' : this.wrong > 0.7 ? `Wrong way${this.wrong > 3 ? back : ''}` : this.off > 2.5 ? `Off the route${back}` : cp < P.cpS.length && T.at > P.cpS[cp] + 45 && T.miss < 16 ? 'Checkpoint missed: turn back' : '');
    this.pointer(P, T, cp);
    const left = P.finishS - T.s;
    if (!this.stretch && left < 260 && P.finishS - P.startS > 700) {
      this.stretch = true;
      this.show('Final stretch', `${Math.round(left / 10) * 10} m to go`, 'gold');
    }
  }

  /** Put back on the road. */
  rested() {
    this.roof = this.wrong = this.off = 0;
  }

  /** Upside down for long enough that it should be put back without being asked. */
  get stranded() {
    return this.roof > 3;
  }

  /** The tow behind a rival: the nearer and the straighter behind it, the stronger. */
  private drift(dt: number, speed: number) {
    const g = this.game, p = g.car.position, fx = Math.sin(g.carYaw), fz = Math.cos(g.carYaw);
    let k = 0;
    if (this.bots && speed > 13) {
      for (const b of this.bots.bots) {
        const dx = b.x - p.x, dz = b.z - p.z, f = dx * fx + dz * fz;
        if (f < 3 || f > TOW_LEN + 5 || Math.sin(b.yaw) * fx + Math.cos(b.yaw) * fz < 0.9 || b.v < 10) continue;
        const side = Math.abs(dx * fz - dz * fx), gap = f - b.hl - 2;
        if (side < TOW_WIDE && gap < TOW_LEN) k = Math.max(k, (1 - (side / TOW_WIDE) ** 2 * 0.5) * clamp(1.25 - gap / TOW_LEN, 0, 1));
      }
    }
    this.tow += clamp(k - this.tow, -dt * 1.6, dt * 1.3);
    this.towSaid += dt;
    if (this.tow > 0.15) {
      this.nitro(TOW_NITRO * this.tow * dt);
      g.rig.fovBoost += this.tow * 5 * Math.min(1, dt * 4);
    }
    const pct = this.tow > 0.12 ? Math.round(this.tow * 10) : -1;
    if (pct !== this.towWas) {
      if ((pct < 0) !== (this.towWas < 0)) this.towEl.classList.toggle('hidden', pct < 0);
      this.towWas = pct;
      if (pct >= 0) (this.towEl.lastElementChild!.firstElementChild as HTMLElement).style.scale = `${Math.max(0, pct / 10)} 1`;
    }
    this.streaks.visible = this.tow > 0.1;
    if (this.streaks.visible) {
      this.streakK.value = this.tow;
      this.streaks.position.copy(g.camera.position);
      this.streaks.quaternion.copy(g.camera.quaternion);
    }
    if (this.wind && this.ctx) this.wind.gain.setTargetAtTime(g.paused ? 0 : this.tow * 0.32, this.ctx.currentTime, 0.12);
  }

  /** The arrow over the road: where the route goes next, seen from the camera. */
  private pointer(P: RacePath, T: Tracker, cp: number) {
    const g = this.game, p = g.car.position, lead = clamp(Math.abs(g.sim.curr[S.speed]) * 1.5, 16, 55);
    // Off the route: straight at the nearest bit of it still to come.
    const on = T.miss < 20, q = P.at(Math.min(P.finishS, on ? T.s + lead : T.s + 4), this.pose);
    const c = g.camera.matrixWorld.elements, yaw = Math.atan2(-c[8], -c[10]);
    // (Screen right is world −x when looking north: +x is west.)
    const turn = wrap(yaw - Math.atan2(q.x - p.x, q.z - p.z));
    const deg = Math.round((turn * 180) / Math.PI / 4) * 4;
    const to = cp < P.cpS.length ? Math.max(0, P.cpS[cp] - T.s) : 0, d = to > 995 ? `${(to / 1000).toFixed(1)} km` : `${Math.round(to / 10) * 10} m`;
    const key = `${deg}|${d}`;
    if (key === this.arrowWas) return;
    if (!this.arrowWas) this.arrow.classList.remove('hidden');
    this.arrowWas = key;
    this.arrowIn.style.rotate = `${deg}deg`;
    this.arrow.classList.toggle('turn', Math.abs(deg) > 18);
    if (this.arrowTxt.textContent !== d) this.arrowTxt.textContent = d;
  }

  /** The player's place now: changes that stick are called out. */
  placeNow(place: number, list: { you: boolean; name: string }[]) {
    if (!this.place) {
      this.place = place;
      this.placeT = 0;
      return;
    }
    if (place === this.place || this.placeT < 0.7) return;
    const up = place < this.place, other = list[up ? place : place - 2];
    this.place = place;
    this.placeT = 0;
    const b = this.bots?.bots.find((x) => x.name === other?.name);
    if (up) {
      this.nitro(0.8);
      this.earn('Overtakes', 0);
      this.show(`${place}${ORD(place)}`, b ? `Past ${b.name}` : 'Overtake', place === 1 ? 'gold' : 'up');
      this.game.city.chime('coin');
    } else this.show(`${place}${ORD(place)}`, b ? `${b.name} got past` : 'Passed', 'down');
    if (b && Math.hypot(b.x - this.game.car.position.x, b.z - this.game.car.position.z) < 22) {
      if (!up) this.game.city.honk('car', b.x, b.z, 2);
      this.say(b, up ? 'passed' : 'pass');
    }
  }

  private moment(what: RaceMoment, b: Bot) {
    const p = this.game.car.position, d = Math.hypot(b.x - p.x, b.z - p.z);
    if (what === 'takedown') {
      this.takedowns++;
      this.nitro(1.5);
      const paid = this.takedowns <= TAKEDOWN_MAX;
      if (paid) this.pay(TAKEDOWN_PAY);
      this.earn('Takedowns', paid ? TAKEDOWN_PAY : 0);
      this.show('Takedown', `${b.name}${paid ? ` <b>+₹${TAKEDOWN_PAY}</b>` : ''}`, 'gold', true);
      this.say(b, 'hit');
    } else if (what === 'hit' && d < 20) this.say(b, 'hit');
    else if (what === 'slip' && d < 45) {
      this.show(b.name, 'braked too late', 'up');
      this.say(b, 'slip');
    } else if (what === 'nitro' && d < 30 && this.ctx) this.puff(b);
  }

  /** Seconds of nitro the car's bottle holds (0: it has none). */
  get bottle() {
    const d = this.game.save.data;
    return nitroSpec(d.owned[d.current].upgrades.nitro).capacity;
  }

  /** Seconds of nitro into the bottle (if the car has one). */
  nitro(sec: number) {
    const g = this.game, cap = this.bottle;
    if (cap > 0) g.nitro.amount = Math.min(cap, g.nitro.amount + sec);
  }

  /** Something that pays at the end (0: only counted). */
  earn(label: string, coins: number) {
    const e = this.tally.get(label);
    if (e) {
      e.n++;
      e.coins += coins;
    } else this.tally.set(label, { label, n: 1, coins });
  }

  // ---- Words ----

  /** A big short call in the middle of the picture. `first`: ahead of anything waiting. */
  show(big: string, small = '', cls: 'up' | 'down' | 'gold' | 'plain' = 'plain', first = false) {
    const p = { html: `<b>${big}</b>${small ? `<span>${small}</span>` : ''}`, cls, t: 1.5 };
    // (News, not a history: whatever is waiting is out of date by now.)
    this.popQ.length = Math.min(this.popQ.length, 1);
    if (first) {
      this.popQ.unshift(p);
      this.popT = 0;
    } else this.popQ.push(p);
  }

  private drawPops(dt: number) {
    if (this.popT > 0) {
      this.popT -= dt;
      if (this.popT > (this.popQ.length ? 0.6 : 0)) return;
    }
    const p = this.popQ.shift();
    if (!p) {
      if (this.popT <= 0 && !this.pop.classList.contains('hidden')) this.pop.classList.add('hidden');
      return;
    }
    this.popT = p.t;
    this.pop.innerHTML = p.html;
    this.pop.className = `race-pop ${p.cls}`;
    // (From the start again.)
    this.pop.getAnimations().forEach((a) => {
      a.cancel();
      a.play();
    });
  }

  private alert(html: string) {
    if (html === this.alertWas) return;
    this.alertWas = html;
    this.alertEl.classList.toggle('hidden', !html);
    if (html) this.alertEl.innerHTML = html;
  }

  /** A rival shouts at the player: a recorded line from where their car is, with a caption. */
  private say(b: Bot, what: keyof typeof SAY) {
    const g = this.game, now = performance.now();
    if (this.sayT > 0 || now - (this.passSaid.get(b) ?? -1e9) < 14000) return;
    const clean = g.settings.streetTalk === 'clean', pool = (b.thug && what !== 'slip' ? GANG_SAY : SAY[what]).filter((l) => !(l.rude && clean));
    const l = pool[this.voiceNo++ % pool.length].line, id = VOICE_CLIPS[l];
    if (!id) return;
    this.passSaid.set(b, now);
    this.sayT = 2.6;
    if (g.settings.subtitles) {
      this.sayEl.innerHTML = `<b>${b.name}</b> ${l}`;
      this.sayEl.classList.remove('hidden');
    }
    if (g.barks.volume <= 0) return;
    const she = WOMEN.has(b.name);
    void g.barks.clipPlayer?.(`${import.meta.env.BASE_URL}voices/${she ? 'f' : 'm'}/${id}.mp3`, b.thug ? 0.9 : 1.02, b.x, b.z).then((len) => len > 0 && g.barks.duck(len + 0.1));
  }

  // ---- The finish ----

  private rate = 1;
  private setRate(k: number) {
    if (k === this.rate) return;
    this.rate = k;
    this.game.timeRate = k;
  }

  /** A second of slow motion across the line. */
  slowMotion() {
    if (this.game.shared()) return;
    this.setRate(0.3);
    this.slow = 1.2;
  }

  // ---- Things on the road ----

  private drawBoards(dt: number) {
    const g = this.game, p = g.car.position;
    if ((this.boardT -= dt) <= 0) {
      // The ones worth drawing: round the car, those ahead on the route first.
      this.boardT = 0.5;
      this.near.length = 0;
      for (const b of this.boards) {
        if (this.near.length >= MAX_BOARDS) break;
        if (Math.abs(b.x - p.x) < 260 && Math.abs(b.z - p.z) < 260 && b.fell < 1) this.near.push(b);
      }
      this.near.forEach((b, i) => {
        this.boardDir.setX(i, b.dir);
        this.setBoard(i, b);
      });
      this.boardMesh.count = this.near.length;
      this.boardMesh.visible = this.near.length > 0;
      this.boardDir.needsUpdate = true;
      this.boardMesh.instanceMatrix.needsUpdate = true;
    }
    // Knocked flat by whoever drives into them.
    let moved = false;
    const P = g.traffic.player;
    for (let i = 0; i < this.near.length; i++) {
      const b = this.near[i];
      if (!b.hit) {
        if (Math.abs(b.x - p.x) < 60 && Math.abs(b.z - p.z) < 60) this.touch(b, p.x, p.z, g.carYaw, P.hw, P.hl, P.vx, P.vz, true);
        if (this.bots) for (const o of this.bots.bots) if (!b.hit && Math.abs(b.x - o.x) < 6 && Math.abs(b.z - o.z) < 6) this.touch(b, o.x, o.z, o.yaw, o.hw, o.hl, o.vx, o.vz, false);
        if (!b.hit && (i + this.tick) % 8 === 0) for (const a of g.traffic.agents) if (Math.abs(b.x - a.x) < 6 && Math.abs(b.z - a.z) < 6) this.touch(b, a.x, a.z, a.yaw, a.half[0], a.half[2], Math.sin(a.yaw) * a.speed, Math.cos(a.yaw) * a.speed, false);
        if (!b.hit) continue;
      }
      if (b.fell >= 1) continue;
      moved = true;
      b.fell = Math.min(1, b.fell + dt * 3.2);
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      this.setBoard(i, b);
    }
    this.tick++;
    if (moved) this.boardMesh.instanceMatrix.needsUpdate = true;
  }
  private tick = 0;

  private touch(b: Board, x: number, z: number, yaw: number, hw: number, hl: number, vx: number, vz: number, you: boolean) {
    const dx = b.x - x, dz = b.z - z, f = dx * Math.sin(yaw) + dz * Math.cos(yaw), l = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    if (Math.abs(f) > hl + 0.5 || Math.abs(l) > hw + 0.9) return;
    b.hit = true;
    b.vx = vx * 0.7;
    b.vz = vz * 0.7;
    if (you) {
      this.game.audio.furnitureHit('lamp', Math.min(5, Math.hypot(vx, vz) * 0.4), false);
      this.game.rig.shake = Math.max(this.game.rig.shake, 0.12);
    }
  }

  private setBoard(i: number, b: Board) {
    // Falls away from what hit it.
    const away = b.vx * Math.sin(b.yaw) + b.vz * Math.cos(b.yaw) >= 0 ? 1 : -1;
    this.eu.set(away * b.fell * 1.5, b.yaw, 0);
    this.boardMesh.setMatrixAt(i, this.m4.compose(this.v.set(b.x, b.y + b.fell * 0.08, b.z), this.q.setFromEuler(this.eu), this.one));
  }

  private drawFlames() {
    let n = 0;
    if (this.bots) for (const b of this.bots.bots) if (b.burst > 0 && n < 8) {
      const k = 0.8 + Math.random() * 0.5;
      this.eu.set(0, b.yaw, 0);
      this.v.set(b.x - Math.sin(b.yaw) * b.hl, b.y + 0.36, b.z - Math.cos(b.yaw) * b.hl);
      this.flames.setMatrixAt(n++, this.m4.compose(this.v, this.q.setFromEuler(this.eu), this.scl.set(1, 1, k)));
    }
    this.flames.visible = n > 0;
    this.flames.count = n;
    if (n) this.flames.instanceMatrix.needsUpdate = true;
  }
  private scl = new THREE.Vector3();

  // ---- Sound ----

  private startAudio(ctx: AudioContext, out: GainNode) {
    this.ctx = ctx;
    // Air rushing in a tow: band-passed noise.
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter();
    src.buffer = buf;
    src.loop = true;
    f.type = 'bandpass';
    f.frequency.value = 850;
    f.Q.value = 0.7;
    this.wind = ctx.createGain();
    this.wind.gain.value = 0;
    src.connect(f).connect(this.wind).connect(out);
    src.start();
    // The two nearest rivals' engines.
    void loadSample(ctx, 'engine_loop').then((b) => {
      if (!b) return;
      for (let i = 0; i < 2; i++) {
        const pan = ctx.createStereoPanner(), v = loopVoice(ctx, b, pan);
        pan.connect(out);
        this.engines.push({ ...v, pan });
      }
    });
  }

  private hushEngines() {
    if (this.ctx) for (const e of this.engines) e.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15);
  }

  private hear: { b: Bot; d: number }[] = [{ b: null as unknown as Bot, d: 0 }, { b: null as unknown as Bot, d: 0 }];
  private engineNoise(state: string) {
    if (!this.ctx || !this.engines.length || !this.bots) return;
    const g = this.game, c = g.camera.position, m = g.camera.matrixWorld.elements, t = this.ctx.currentTime, H = this.hear;
    H[0].d = H[1].d = Infinity;
    for (const b of this.bots.bots) {
      const d = Math.hypot(b.x - c.x, b.z - c.z);
      if (d < H[0].d) {
        H[1].b = H[0].b;
        H[1].d = H[0].d;
        H[0].b = b;
        H[0].d = d;
      } else if (d < H[1].d) {
        H[1].b = b;
        H[1].d = d;
      }
    }
    for (let i = 0; i < 2; i++) {
      const e = this.engines[i], { b, d } = H[i];
      const vol = d < 70 && !g.paused && !g.frozen ? Math.min(0.5, 4.5 / (d + 5)) : 0;
      e.gain.gain.setTargetAtTime(vol, t, 0.08);
      if (!vol) continue;
      // Revs: through the gears by speed; blips on the grid.
      const gear = Math.min(4, Math.floor(b.v / 9)), rev = state === 'countdown' ? b.rev : 0.35 + ((b.v - gear * 9) / 9) * (gear < 4 ? 0.6 : 0.3) + (b.burst > 0 ? 0.15 : 0);
      e.src.playbackRate.setTargetAtTime((0.75 + rev * 1.35) * (0.94 + (b.color % 13) * 0.01), t, 0.05);
      const dx = b.x - c.x, dz = b.z - c.z;
      e.pan.pan.setTargetAtTime(d > 1 ? clamp((dx * m[0] + dz * m[2]) / d, -0.8, 0.8) : 0, t, 0.05);
    }
  }

  /** A rival's nitro going off near by. */
  private puff(b: Bot) {
    const ctx = this.ctx!, c = this.game.camera.position, d = Math.hypot(b.x - c.x, b.z - c.z);
    void loadSample(ctx, 'nitro').then((buf) => {
      if (!buf || !this.engines[0]) return;
      const src = ctx.createBufferSource(), gn = ctx.createGain();
      src.buffer = buf;
      gn.gain.value = 0.3 / (1 + d / 12);
      src.connect(gn).connect(this.engines[0].pan);
      src.onended = () => gn.disconnect();
      src.start();
    });
  }
}

const ORD = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
