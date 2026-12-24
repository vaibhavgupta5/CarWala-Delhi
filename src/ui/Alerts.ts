import { areaAt } from '../world/zones';
import { S, W, Surface } from '../sim/SimBridge';
import type { Game } from '../game/Game';
import { carById } from '../cars/catalog';
import { repairPrice } from '../cars/upgrades';
import { readPad } from '../input/Input';
import { keyName, rupees } from './dom';
import './alerts.css';

/** The money side of progression, as far as roadside repairs and the stuck button need it. */
export interface AlertsProgress {
  readonly coinsCount: number;
  addCoins(n: number): void;
  /** Event run state: no reset offer during a race's countdown. */
  readonly state: string;
}

/** Damage at which the warning and the roadside repair come up. */
const BAD = 0.7;
/** Seconds K (or D-pad right) is held to call the mechanic. */
const HOLD = 0.8;
/** Repairs happen with the car (nearly) stopped: m/s. */
const STOP = 4;
/** Position samples for the stuck check: one every 0.25 s, three seconds' worth. */
const SAMPLES = 12;
const PAD_REPAIR = 15; // D-pad right (free while driving)

const CAR_ICON =
  '<svg viewBox="0 0 48 28" aria-hidden="true"><path d="M6 19c0-3 1-5 4-6l6-6c1-1 2-1.5 4-1.5h10c2 0 3 .5 4.5 2l4.5 5.5c4 .5 5 2.5 5 6v3H6z" fill="currentColor" opacity=".9"/>' +
  '<circle cx="14" cy="22" r="4.2" fill="#15110d" stroke="currentColor" stroke-width="2"/><circle cx="35" cy="22" r="4.2" fill="#15110d" stroke="currentColor" stroke-width="2"/>' +
  '<path d="M18 8.5h6v4.5h-9zM27 8.5h3.5c1 0 1.6.3 2.3 1l3 3.5H27z" fill="#15110d" opacity=".75"/>' +
  '<path class="al-crack" d="M26 13l3 3-2 2 3 3" fill="none" stroke="#15110d" stroke-width="1.6" stroke-linecap="round"/></svg>';

/**
 * On-screen prompts about the car itself:
 *  - past 70% damage, a warning (car icon and damage %) with a roadside repair (hold K / D-pad
 *    right, or click) paid from the player's coins, and a pointer to the garage;
 *  - when the car is stuck (pushing but going nowhere, on its side or roof, or far off the
 *    streets), a "Reset car" button (R / Y, or click) that puts it back on the nearest road.
 * Neither blocks driving; both stay out of menus, the big map and an event's countdown.
 */
export class Alerts {
  private dmgEl: HTMLDivElement;
  private dmgPct: HTMLElement;
  private dmgFill: HTMLElement;
  private repairBtn: HTMLButtonElement;
  private repairTxt: HTMLElement;
  private repairKey: HTMLElement;
  private repairHold: HTMLElement;
  private garageBtn: HTMLButtonElement;
  private stuckEl: HTMLButtonElement;
  private stuckKey: HTMLElement;
  private stuckWhy: HTMLElement;

  private shownDmg = -1;
  private dmgOn = false;
  private warned = false;
  private hold = 0;
  private holdClock = 0;
  private keyHeld = false;
  private lastPrice = -1;
  private lastCanPay: boolean | null = null;
  private lastMoving: boolean | null = null;
  private lastFill = -1;

  // Stuck detection.
  private samples = new Float32Array(SAMPLES * 2);
  private sampleN = 0;
  private sampleHead = 0;
  private sampleT = 0;
  private pushT = 0;
  private flipT = 0;
  private offT = 0;
  private offCheck = 0;
  private stuckOn = false;
  private stuckAt = { x: 0, z: 0 };
  private freeT = 0;
  private calmT = 0;
  private resetQueued = false;
  private lastPad: boolean | null = null;
  private lastCaps = '';

  constructor(private game: Game, private prog: AlertsProgress) {
    const d = document.createElement('div');
    d.className = 'al-damage hidden';
    d.setAttribute('role', 'status');
    d.innerHTML =
      `<div class="al-icon">${CAR_ICON}</div>` +
      '<div class="al-main">' +
      '<div class="al-head"><span class="al-label">Heavy damage</span><b class="al-pct">70%</b></div>' +
      '<div class="al-bar"><i></i></div>' +
      '<button class="al-repair" type="button"><span class="al-hold"></span><kbd>K</kbd><span class="al-rtxt">Repair</span></button>' +
      '<button class="al-garage" type="button">or fix it at the garage <kbd>V</kbd></button>' +
      '</div>';
    this.dmgEl = d;
    this.dmgPct = d.querySelector('.al-pct')!;
    this.dmgFill = d.querySelector('.al-bar i')!;
    this.repairBtn = d.querySelector('.al-repair')!;
    this.repairTxt = d.querySelector('.al-rtxt')!;
    this.repairKey = this.repairBtn.querySelector('kbd')!;
    this.repairHold = d.querySelector('.al-hold')!;
    this.garageBtn = d.querySelector('.al-garage')!;
    this.repairBtn.addEventListener('click', () => {
      this.repairBtn.blur();
      this.repair();
    });
    this.garageBtn.addEventListener('click', () => {
      this.garageBtn.blur();
      if (!this.game.paused) this.game.openGarage?.();
    });

    const s = document.createElement('button');
    s.type = 'button';
    s.className = 'al-stuck hidden';
    s.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5a7 7 0 1 1-6.6 4.7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3.2 4.6 5.6 10l5-2.6z" fill="currentColor"/></svg>' +
      '<span class="al-stxt"><b>Stuck?</b> Reset car</span><kbd>R</kbd><small class="al-why"></small>';
    this.stuckEl = s;
    this.stuckKey = s.querySelector('kbd')!;
    this.stuckWhy = s.querySelector('.al-why')!;
    s.addEventListener('click', () => {
      s.blur();
      this.resetQueued = true;
    });
    document.body.append(d, s);

    // K held: the roadside mechanic (H is the horn). Ignored while typing in a field.
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyK' || e.repeat) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      this.keyHeld = true;
    });
    window.addEventListener('keyup', (e) => e.code === 'KeyK' && (this.keyHeld = false));
    window.addEventListener('blur', () => (this.keyHeld = false));

    game.hooks.frame.push((dt) => this.update(dt));
    // A clicked reset runs before the next physics step, and reads as the reset key for the
    // frame (an event charges its time penalty for it, as for R).
    game.hooks.step.push(() => {
      if (!this.resetQueued) return;
      this.resetQueued = false;
      if (this.game.paused) return;
      this.game.resetCar();
      this.game.input.actions.reset = true;
      this.hideStuck();
    });
  }

  /** True while a menu, the garage, the big map or a race countdown has the screen. */
  private get quiet() {
    const g = this.game;
    return g.paused || g.indoors || g.minimap.bigOpen || this.prog.state === 'countdown' || document.body.classList.contains('in-menu');
  }

  private update(dt: number) {
    const g = this.game;
    const quiet = this.quiet;
    const pad = g.input.usingGamepad;
    if (pad !== this.lastPad) {
      this.lastPad = pad;
      this.refreshCaps();
    }
    this.updateDamage(dt, quiet);
    this.updateStuck(dt, quiet);
  }

  private refreshCaps() {
    const pad = !!this.lastPad;
    const reset = this.game.input.bindings.reset?.[0];
    const garage = this.game.input.bindings.garage?.[0];
    const caps = pad ? 'pad' : `${reset}|${garage}`;
    if (caps === this.lastCaps) return;
    this.lastCaps = caps;
    this.repairKey.textContent = pad ? '▶' : 'K';
    this.repairKey.title = pad ? 'Hold D-pad right' : 'Hold K';
    this.stuckKey.textContent = pad ? 'Y' : reset ? keyName(reset) : 'R';
    this.garageBtn.querySelector('kbd')!.textContent = pad ? '◀' : garage ? keyName(garage) : 'V';
  }

  // ---------- Damage and the roadside repair ----------

  private updateDamage(_dt: number, quiet: boolean) {
    const g = this.game;
    const d = g.save.data;
    const owned = d.owned[d.current];
    const dmg = owned?.damage ?? 0;
    // The smoke from under the bonnet follows the car's real (mechanical) damage.
    g.car.damage = dmg;
    const show = dmg >= BAD && !quiet;
    if (show !== this.dmgOn) {
      this.dmgOn = show;
      this.dmgEl.classList.toggle('hidden', !show);
      document.body.classList.toggle('al-on', show);
      g.repairOffer = show;
      this.refreshCaps();
      if (!show) this.hold = 0;
    }
    if (dmg < BAD) this.warned = false;
    if (!show) return;
    if (!this.warned) {
      // The first time past the line: a short pulse and a word at the top.
      this.warned = true;
      this.dmgEl.classList.remove('al-in');
      void this.dmgEl.offsetWidth;
      this.dmgEl.classList.add('al-in');
      g.hud.toast('Car badly damaged: repair it', 2.4);
    }
    const pct = Math.round(dmg * 100);
    if (pct !== this.shownDmg) {
      this.shownDmg = pct;
      this.dmgPct.textContent = `${pct}%`;
      this.dmgFill.style.transform = `scaleX(${dmg})`;
      this.dmgEl.classList.toggle('al-critical', dmg >= 0.9);
    }
    const price = this.price();
    const canPay = this.prog.coinsCount >= price;
    const moving = Math.abs(g.sim.curr[S.speed]) > STOP;
    if (price !== this.lastPrice || canPay !== this.lastCanPay || moving !== this.lastMoving) {
      this.lastPrice = price;
      this.lastCanPay = canPay;
      this.lastMoving = moving;
      this.repairTxt.innerHTML = !canPay
        ? `Repair <b>${rupees(price)}</b> <em>· ${rupees(price - this.prog.coinsCount)} short</em>`
        : moving
          ? `Slow down to repair <b>${rupees(price)}</b>`
          : `${g.input.usingTouch ? 'Tap' : 'Hold'} to repair <b>${rupees(price)}</b>`;
      this.repairBtn.disabled = !canPay;
      this.repairBtn.classList.toggle('al-wait', moving);
    }
    // Hold K / D-pad right: the bar fills, then the mechanic does the job.
    const padHeld = g.input.usingGamepad && !!readPad()?.buttons[PAD_REPAIR]?.pressed;
    const held = (this.keyHeld || padHeld) && canPay && !moving;
    // Wall-clock time: the game's frame step is capped, so on a slow frame rate a hold in game
    // time would drag on.
    const now = performance.now();
    const wall = Math.min(0.5, (now - this.holdClock) / 1000);
    this.holdClock = now;
    this.hold = held ? this.hold + wall : Math.max(0, this.hold - wall * 3);
    const fill = Math.round(Math.min(1, this.hold / HOLD) * 40);
    if (fill !== this.lastFill) {
      this.lastFill = fill;
      this.repairHold.style.transform = `scaleX(${fill / 40})`;
    }
    if (this.hold >= HOLD) {
      this.hold = 0;
      this.keyHeld = false;
      this.repair();
    }
  }

  private price() {
    const d = this.game.save.data;
    return repairPrice(carById(d.current), d.owned[d.current]?.damage ?? 0);
  }

  /** Pays the roadside mechanic and puts the car right: damage, dents and lost power. */
  repair() {
    const g = this.game;
    const d = g.save.data;
    const owned = d.owned[d.current];
    if (!owned || owned.damage < 0.005 || this.quiet) return false;
    const price = this.price();
    if (this.prog.coinsCount < price) {
      g.hud.toast(`Not enough coins: ${rupees(price - this.prog.coinsCount)} short`, 2.2);
      return false;
    }
    if (Math.abs(g.sim.curr[S.speed]) > STOP) {
      g.hud.toast('Pull over to repair', 1.6);
      return false;
    }
    this.prog.addCoins(-price);
    owned.damage = 0;
    // The rebuild clears the dents (as the garage's repair does).
    g.applyCurrentCar();
    g.save.touch();
    g.city.chime('coin');
    g.hud.toast(`Patched up by a roadside mistri · −${rupees(price)}`, 2.4);
    this.warned = false;
    return true;
  }

  // ---------- Stuck: reset offer ----------

  private updateStuck(dt: number, quiet: boolean) {
    const g = this.game;
    const s = g.sim.curr;
    const x = s[S.pos], y = s[S.pos + 1], z = s[S.pos + 2];
    if (quiet) {
      this.pushT = this.flipT = this.offT = 0;
      this.sampleN = 0;
      if (this.stuckOn) this.hideStuck();
      return;
    }
    // A position every 0.25 s; the oldest is ~3 s back.
    this.sampleT -= dt;
    if (this.sampleT <= 0) {
      this.sampleT = 0.25;
      this.samples[this.sampleHead * 2] = x;
      this.samples[this.sampleHead * 2 + 1] = z;
      this.sampleHead = (this.sampleHead + 1) % SAMPLES;
      this.sampleN = Math.min(SAMPLES, this.sampleN + 1);
    }
    // A reset (R, Y, this button, a teleport) jumps the car: start over.
    if (this.sampleN > 1) {
      const last = ((this.sampleHead + SAMPLES - 1) % SAMPLES) * 2;
      if (Math.hypot(this.samples[last] - x, this.samples[last + 1] - z) > 15) {
        this.sampleN = 0;
        this.pushT = this.flipT = this.offT = 0;
        if (this.stuckOn) this.hideStuck();
      }
    }
    const speed = Math.abs(s[S.speed]);
    const inp = g.input;
    // Reset in place (the car barely moves): that was the fix, so stop asking.
    if (inp.actions.reset) {
      this.sampleN = 0;
      this.pushT = this.flipT = this.offT = 0;
      if (this.stuckOn) this.hideStuck();
      return;
    }
    const pushing = inp.throttle > 0.3 || inp.brake > 0.3;
    // Moved over the last ~3 s (oldest sample to now).
    let moved = Infinity;
    if (this.sampleN >= SAMPLES) {
      const o = this.sampleHead * 2;
      moved = Math.hypot(this.samples[o] - x, this.samples[o + 1] - z);
    }
    this.pushT = pushing && moved < 1.5 && speed < 1.5 ? this.pushT + dt : Math.max(0, this.pushT - dt * 2);
    // Body up-vector's y from the quaternion: < 0.35 is past ~70° of roll or pitch.
    const qx = s[S.quat], qz = s[S.quat + 2];
    const upY = 1 - 2 * (qx * qx + qz * qz);
    this.flipT = upY < 0.35 && speed < 2.5 ? this.flipT + dt : 0;
    // Far off the street network (over a boundary wall, in a field) or fallen out of the world.
    this.offCheck -= dt;
    if (this.offCheck <= 0) {
      this.offCheck = 0.5;
      // Dirt tracks and parks aren't in the road graph, but they're fine ground to drive on.
      let onDirt = false;
      for (let w = 0; w < 4; w++) {
        const o = S.wheels + w * S.wheelStride;
        if (s[o + W.contact] > 0 && s[o + W.surface] === Surface.Dirt) onDirt = true;
      }
      const lost = y < -4 || (!onDirt && areaAt(x, z).id !== 'airport' && !g.graph.nearest(x, z, 120));
      this.offT = lost ? this.offT + 0.5 : 0;
    }
    const why = this.flipT > 1.5 ? 'Upside down' : y < -4 ? 'Fell out of the city' : this.offT >= 2 ? 'Far from any road' : this.pushT > 0.6 && moved < 1.5 ? 'Not moving' : '';
    if (why && !this.stuckOn) {
      this.stuckOn = true;
      this.stuckAt.x = x;
      this.stuckAt.z = z;
      this.freeT = this.calmT = 0;
      this.stuckWhy.textContent = why;
      this.stuckEl.classList.remove('hidden');
    } else if (this.stuckOn) {
      // Got itself out: driving away, upright.
      const away = Math.hypot(x - this.stuckAt.x, z - this.stuckAt.z) > 6;
      this.freeT = upY > 0.8 && speed > 3 ? this.freeT + dt : 0;
      // Off the pedals on its wheels: just parked.
      this.calmT = why || pushing ? 0 : this.calmT + dt;
      if (!why && (away || this.freeT > 1 || this.calmT > 3)) this.hideStuck();
    }
  }

  private hideStuck() {
    this.stuckOn = false;
    this.pushT = this.flipT = 0;
    this.stuckEl.classList.add('hidden');
  }
}
