import type { Game } from './Game';
import { S } from '../sim/SimBridge';

/** A finished stunt for the pop-up: headline, the numbers, and what it paid (0: nothing). */
export interface StuntPay {
  title: string;
  stats: string;
  coins: number;
  /** Shown in red (a crash or a repeat ramp). */
  bad?: boolean;
}

const MIN_AIR = 0.55; // s in the air before a jump counts
const JUMP_CAP = 2000;
const SPEED_ON = 120 / 3.6; // a speed run starts above 120 km/h…
const SPEED_OFF = 100 / 3.6; // …and ends once below 100 km/h for a moment
const SPEED_MIN_T = 4; // s above 120 before it pays
const SPEED_CAP = 2500;

/**
 * Free-roam stunt money: jumps (air time, distance, height, spins and flips, paid on a clean landing,
 * nothing for a crash, less for the same ramp again and again) and speed runs (sustained fast
 * driving, more for near misses on the way, paid when it ends, lost in a crash).
 */
export class Stunts {
  // Jump in progress.
  private air = 0;
  private ground = 0;
  private flying = false;
  private take = { x: 0, y: 0, z: 0, t: 0, damage: 0, yaw: 0 };
  private peak = 0;
  private yawSum = 0;
  private tilt = 0;
  private lastYaw = 0;
  private lastUp = [0, 1, 0];
  private landing: { air: number; dist: number; height: number; spin: number; flips: number; rolls: number; at: number; impact: number } | null = null;
  /** Recent take-off spots: [x, z, game time]. */
  private recent: [number, number, number][] = [];
  private clock = 0;

  // Speed run in progress.
  private runT = 0;
  private runDist = 0;
  private runTop = 0;
  private runNear = 0;
  private below = 0;
  private lastRunEnd = -99;
  private meterEl: HTMLDivElement;

  private game: Game;
  private pay: (p: StuntPay) => void;

  constructor(game: Game, pay: (p: StuntPay) => void) {
    this.game = game;
    this.pay = pay;
    this.meterEl = document.createElement('div');
    this.meterEl.className = 'speed-run hidden';
    document.body.append(this.meterEl);
  }

  /** A near miss (from traffic): counts towards the speed run in progress. */
  nearMiss() {
    if (this.runT > 0) this.runNear++;
  }

  /** `live`: free roaming (no event running, not paused). Off: everything in progress is dropped. */
  update(dt: number, live: boolean) {
    this.clock += dt;
    const g = this.game;
    const s = g.sim.curr;
    if (!live) {
      this.flying = false;
      this.air = 0;
      this.landing = null;
      this.endRun(false, true);
      return;
    }
    const speed = Math.abs(s[S.speed]);
    const contacts = s[S.contacts];
    const p = g.car.position;
    const dmg = g.save.data.owned[g.save.data.current]?.damage ?? 0;
    // Body up vector and heading.
    const qx = s[S.quat], qy = s[S.quat + 1], qz = s[S.quat + 2], qw = s[S.quat + 3];
    const up = [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)];

    // ---- Jumps ----
    if (contacts === 0 && (speed > 6 || this.flying)) {
      if (!this.flying) {
        this.flying = true;
        this.air = 0;
        this.take = { x: p.x, y: p.y, z: p.z, t: this.clock, damage: dmg, yaw: g.carYaw };
        this.peak = p.y;
        this.yawSum = 0;
        this.tilt = 0;
        this.lastYaw = g.carYaw;
        this.lastUp = up;
        this.landing = null;
      }
      this.air += dt;
      this.ground = 0;
      this.peak = Math.max(this.peak, p.y);
      let dy = g.carYaw - this.lastYaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yawSum += dy;
      this.lastYaw = g.carYaw;
      const dot = Math.max(-1, Math.min(1, up[0] * this.lastUp[0] + up[1] * this.lastUp[1] + up[2] * this.lastUp[2]));
      this.tilt += Math.acos(dot);
      this.lastUp = up;
    } else if (this.flying) {
      this.ground += dt;
      // Touched down: note the jump, judge the landing a moment later (settled or not).
      if (!this.landing) {
        if (this.air >= MIN_AIR) {
          this.landing = {
            air: this.air,
            dist: Math.hypot(p.x - this.take.x, p.z - this.take.z),
            height: Math.max(0, this.peak - Math.max(this.take.y, p.y)),
            spin: Math.abs(this.yawSum),
            flips: Math.floor((this.tilt + 0.9) / (Math.PI * 2)),
            rolls: 0,
            at: this.clock,
            impact: 0,
          };
        } else this.flying = false;
      }
      if (this.landing) {
        this.landing.impact = Math.max(this.landing.impact, s[S.impact]);
        if (this.clock - this.landing.at > 0.6) {
          this.judgeJump(this.landing, up[1], speed, dmg - this.take.damage);
          this.landing = null;
          this.flying = false;
        }
      }
    }

    // ---- Speed runs ----
    if (speed > SPEED_ON) {
      if (this.runT === 0) {
        this.runDist = 0;
        this.runTop = 0;
        this.runNear = 0;
      }
      this.runT += dt;
      this.below = 0;
    } else if (this.runT > 0) {
      this.below = speed < SPEED_OFF ? this.below + dt : 0;
      if (this.below > 1.2) this.endRun(true);
    }
    if (this.runT > 0) {
      this.runDist += speed * dt;
      this.runTop = Math.max(this.runTop, speed);
      // A crash ends it with nothing.
      if (s[S.impact] > 6 || up[1] < 0.5) this.endRun(false);
    }
    // Live meter while a run is on.
    const show = this.runT > 1.2;
    this.meterEl.classList.toggle('hidden', !show);
    if (show) {
      const est = this.runPay();
      this.meterEl.innerHTML = `<i>Speed run</i><b>${this.runT.toFixed(1)}s</b><span>${Math.round(this.runTop * 3.6)} km/h top${this.runNear ? ` · ${this.runNear} near miss${this.runNear > 1 ? 'es' : ''}` : ''}</span>` +
        `<em>${this.runT < SPEED_MIN_T ? `${(SPEED_MIN_T - this.runT).toFixed(1)}s to bank` : `₹${est.toLocaleString('en-IN')}`}</em>`;
    }
  }

  private judgeJump(L: { air: number; dist: number; height: number; spin: number; flips: number; impact: number }, upY: number, speed: number, dmg: number) {
    const head = L.air >= 2.2 ? 'Mega air' : L.air >= 1.3 ? 'Huge air' : 'Big air';
    const stats = `${L.air.toFixed(1)}s · ${Math.round(L.dist)} m${L.height > 2 ? ` · ${Math.round(L.height)} m high` : ''}`;
    // Upside down, smashed or stopped dead: a crash, no pay.
    if (upY < 0.55 || dmg > 0.03 || L.impact > 11 || speed < 3) {
      this.pay({ title: 'Crash landing', stats, coins: 0, bad: true });
      return;
    }
    let coins = L.air * 170 + L.dist * 5 + L.height * 18;
    const tricks: string[] = [];
    const spins = Math.floor((L.spin + 0.5) / (Math.PI * 2));
    if (spins > 0) {
      tricks.push(spins > 1 ? `${spins * 360}° spin` : '360');
      coins += 250 * spins;
    }
    if (L.flips > 0) {
      tricks.push(L.flips > 1 ? `${L.flips}× flip` : 'Flip');
      coins += 500 * L.flips;
    }
    // Landing: wheels square to the road pays extra.
    const clean = upY > 0.94 && L.impact < 7;
    if (clean) coins *= 1.5;
    // The same ramp again and again pays less, then nothing.
    const t = this.clock;
    this.recent = this.recent.filter((r) => t - r[2] < 120);
    const same = this.recent.filter((r) => Math.hypot(r[0] - this.take.x, r[1] - this.take.z) < 25).length;
    this.recent.push([this.take.x, this.take.z, t]);
    const repeat = same === 0 ? 1 : same === 1 ? 0.5 : same === 2 ? 0.2 : 0;
    coins = Math.min(JUMP_CAP, Math.round((coins * repeat) / 10) * 10);
    const notes = [tricks.join(' + '), clean ? 'Clean landing ×1.5' : '', repeat < 1 ? (repeat ? `Same ramp ×${repeat}` : 'Same ramp: no pay') : ''].filter(Boolean);
    this.pay({ title: head, stats: [stats, ...notes].join(' · '), coins, bad: coins === 0 });
  }

  private runPay() {
    const over = Math.max(0, this.runTop - SPEED_ON);
    // Grows with the run's length (keeping it up pays more per second) and how far over 120 it went.
    const base = this.runT * 30 * (1 + over / 25) * (1 + this.runT / 20) + this.runNear * 60;
    const again = this.clock - this.lastRunEnd < 20 ? 0.5 : 1;
    return Math.min(SPEED_CAP, Math.round((base * again) / 10) * 10);
  }

  private endRun(ok: boolean, quiet = false) {
    if (this.runT <= 0) return;
    const t = this.runT;
    if (!quiet) {
      if (ok && t >= SPEED_MIN_T) {
        this.pay({
          title: 'Speed run',
          stats: `${t.toFixed(1)}s · ${(this.runDist / 1000).toFixed(2)} km · ${Math.round(this.runTop * 3.6)} km/h${this.runNear ? ` · ${this.runNear} near miss${this.runNear > 1 ? 'es' : ''}` : ''}`,
          coins: this.runPay(),
        });
        this.lastRunEnd = this.clock;
      } else if (!ok && t >= SPEED_MIN_T) this.pay({ title: 'Speed run lost', stats: `Crashed after ${t.toFixed(1)}s`, coins: 0, bad: true });
    }
    this.runT = 0;
    this.below = 0;
    this.meterEl.classList.add('hidden');
  }
}
