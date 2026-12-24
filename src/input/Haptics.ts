import { S, W, Surface } from '../sim/SimBridge';

/**
 * Controller rumble driven by the car's physics, the way racing games use it.
 *
 * Every vibration has a physical cause and a strength taken from it; a smooth road at
 * a steady speed is silent, so the signals that matter stand out:
 *
 * - Heavy motor (left grip, low frequency) carries mass: crashes (by the impact's Δv),
 *   landings (by vertical speed at touchdown), the suspension hitting its bump stops,
 *   a passing metro overhead.
 * - Light motor (right grip, high frequency) carries texture: kerb ridges (pulsing at the
 *   rate they pass under the tyres), dirt and broken road (rising with speed), tyres
 *   sliding past their grip limit, ABS chatter, gear changes, the rev limiter.
 * - Trigger motors, where the controller and browser have them (Xbox pads in Chrome):
 *   wheelspin on the right trigger, locking wheels and ABS on the left, as Forza does.
 *   Without them those signals go to the light motor.
 *
 * Continuous signals take the strongest source per motor; one-off pulses (crash, landing,
 * shift) decay over their own duration and combine with a soft sum so nothing clips.
 * Effects are re-sent every 50 ms, each lasting 100 ms (longer on slow frames) so the motors never gap, and
 * stop at once when the game pauses, a menu opens or the controller isn't being used.
 */

interface Pulse {
  strong: number;
  weak: number;
  left: number;
  right: number;
  /** Seconds left, and total. */
  t: number;
  dur: number;
}

interface Mix {
  strong: number;
  weak: number;
  left: number;
  right: number;
}

/** What the game knows each frame beyond the sim state. */
export interface HapticsFrame {
  /** Last two physics states and the step between them (s). */
  prev: Float32Array;
  curr: Float32Array;
  step: number;
  /** Vertical speed of the car body, m/s (+ up). */
  vy: number;
  redline: number;
  suspRest: number;
  nitro: boolean;
  /** 0..1 rumble of a metro passing close by. */
  train: number;
}

type Actuator = {
  effects?: string[];
  playEffect?: (type: string, params: Record<string, number>) => Promise<unknown>;
  reset?: () => Promise<unknown>;
  pulse?: (value: number, duration: number) => Promise<unknown>;
};

/** Kerb ridge spacing (m): the raised strips are about this far apart. */
const RIDGE = 0.6;
const SEND_EVERY = 0.05;

export class Haptics {
  /** 0 (off) .. 1, from the settings. */
  strength = 0.7;
  private pulses: Pulse[] = [];
  private sendT = 0;
  private sending = false;
  private kerbPhase = 0;
  private chatter = 0;
  private lastGear = 0;
  private air = 0;
  private airVy = 0;
  private landQuiet = 0;
  private bumpCd = [0, 0, 0, 0];
  private urgent = false;
  /** Length of each sent effect (ms). */
  private hold = 100;

  /** A crash or knock: `dv` is the car's change of speed (m/s). */
  impact(dv: number) {
    if (dv < 0.4) return;
    // Felt strength grows quickly then saturates: a 2 m/s nudge is clearly felt,
    // a 15 m/s wall hit is the motors' maximum.
    const m = 1 - Math.exp(-dv / 5);
    this.add({ strong: 0.15 + 0.85 * m, weak: 0.5 * m, left: 0, right: 0, dur: 0.1 + 0.3 * m });
  }

  /** A short sample of the current strength (when the setting changes). */
  preview() {
    this.pulses.length = 0;
    this.add({ strong: 0.55, weak: 0.35, left: 0, right: 0, dur: 0.3 });
    this.previewT = 0.3;
  }

  private previewT = 0;

  private add(p: Omit<Pulse, 't'>) {
    this.pulses.push({ ...p, t: p.dur });
    this.urgent = true;
  }

  /**
   * Call once per rendered frame. `active` is false when paused, in a menu, or when the
   * player isn't on a controller: the motors stop.
   */
  update(dt: number, active: boolean, f: HapticsFrame) {
    if (this.previewT > 0) {
      // The sample plays even in the menu.
      this.previewT -= dt;
      this.output(this.mix(dt));
      if (this.previewT <= 0) this.stop();
      return;
    }
    if (!active || this.strength <= 0) {
      this.pulses.length = 0;
      this.stop();
      return;
    }
    this.read(dt, f);
    const mix = this.mix(dt);
    this.sendT -= dt;
    if (this.sendT <= 0 || this.urgent) {
      this.sendT = SEND_EVERY;
      this.urgent = false;
      // Each effect outlasts the gap to the next send, even on a slow frame.
      this.hold = Math.max(100, Math.min(400, dt * 1000 * 2.5));
      this.output(mix);
    }
  }

  /** Continuous signals this frame (read() fills it; one-off pulses go to `pulses`). */
  private cont: Mix = { strong: 0, weak: 0, left: 0, right: 0 };

  private read(dt: number, f: HapticsFrame) {
    const s = f.curr, p = f.prev;
    const speed = Math.abs(s[S.speed]);
    const c = this.cont;
    c.strong = c.weak = c.left = c.right = 0;
    const contacts = s[S.contacts];

    // Landing: time in the air and how fast it was coming down.
    if (contacts === 0) {
      this.air += dt;
      this.airVy = Math.min(this.airVy, f.vy);
    } else {
      if (this.air > 0.15) {
        const m = Math.min(1, Math.max(0, -this.airVy - 1) / 6);
        if (m > 0) this.add({ strong: 0.25 + 0.75 * m, weak: 0.35 * m, left: 0, right: 0, dur: 0.12 + 0.18 * m });
        this.landQuiet = 0.25;
      }
      this.air = 0;
      this.airVy = 0;
    }
    this.landQuiet = Math.max(0, this.landQuiet - dt);

    let kerb = 0, rough = 0, broken = 0, spin = 0, lock = 0, scrub = 0;
    for (let i = 0; i < 4; i++) {
      const b = S.wheels + i * S.wheelStride;
      this.bumpCd[i] = Math.max(0, this.bumpCd[i] - dt);
      if (!s[b + W.contact]) continue;
      // Suspension: a fast compression into the bump stop is a hard knock (pothole, kerb edge).
      const comp = f.suspRest - s[b + W.susp], compPrev = f.suspRest - p[b + W.susp];
      const vComp = (comp - compPrev) / f.step;
      if (this.landQuiet <= 0 && this.bumpCd[i] <= 0 && vComp > 1.1 && comp > f.suspRest * 0.6) {
        const m = Math.min(1, (vComp - 1.1) / 2.5);
        this.add({ strong: 0.2 + 0.6 * m, weak: 0.25 * m, left: 0, right: 0, dur: 0.08 + 0.08 * m });
        this.bumpCd[i] = 0.12;
      }
      const surf = s[b + W.surface];
      if (surf === Surface.Kerb) kerb += 0.25;
      else if (surf === Surface.Dirt) rough += 0.25;
      else if (surf === Surface.BrokenRoad) broken += 0.25;
      // Slip measured against the direction of travel: + driving (spin), − braking (lock).
      const k = s[b + W.slipRatio] * (Math.sign(s[S.speed]) || 1);
      if (speed > 0.5 || s[S.throttle] > 0.3) spin = Math.max(spin, k - 0.12);
      if (speed > 2) lock = Math.max(lock, -k - 0.15);
      scrub = Math.max(scrub, s[b + W.slipNorm] - 1);
    }

    // Kerb ridges: a pulse per ridge while they're slow enough to feel apart, a buzz beyond.
    if (kerb > 0 && speed > 0.5) {
      const hz = speed / RIDGE;
      this.kerbPhase = (this.kerbPhase + hz * dt) % 1;
      // One side on the kerb is most of the feel; all four adds a little more.
      const amp = (0.4 + 0.4 * Math.min(1, speed / 20)) * (0.5 + kerb);
      c.weak = Math.max(c.weak, hz < 9 ? (this.kerbPhase < 0.5 ? amp : amp * 0.15) : amp * 0.8);
      c.strong = Math.max(c.strong, amp * 0.25);
    }
    // Loose and broken surfaces: texture that rises with speed (silent when stopped).
    const v = Math.min(1, speed / 22), rolling = Math.min(1, speed / 2);
    if (rough > 0) {
      c.weak = Math.max(c.weak, (0.08 + 0.3 * v) * rough * rolling);
      c.strong = Math.max(c.strong, 0.12 * v * rough);
    }
    if (broken > 0) {
      c.weak = Math.max(c.weak, (0.1 + 0.3 * v) * broken * rolling);
      c.strong = Math.max(c.strong, (0.05 + 0.25 * v) * broken * rolling);
    }
    // Tyres past their grip: wheelspin (right trigger), locking (left), sliding (light motor).
    const spinM = Math.min(1, Math.max(0, spin) * 2.5);
    const lockM = Math.min(1, Math.max(0, lock) * 2.5);
    c.right = Math.max(c.right, spinM * 0.7);
    c.left = Math.max(c.left, lockM * 0.6);
    c.weak = Math.max(c.weak, Math.min(0.35, Math.max(0, scrub) * 0.45) * Math.min(1, speed / 5));
    // ABS releasing and re-applying the brakes: an on/off chatter, about 12 Hz.
    this.chatter = (this.chatter + dt * 12) % 1;
    if (s[S.abs] > 0) {
      const on = this.chatter < 0.5;
      c.left = Math.max(c.left, on ? 0.8 : 0.1);
      c.weak = Math.max(c.weak, on ? 0.3 : 0.05);
    }
    // Traction control cutting power: a light, steady hold on the throttle trigger.
    if (s[S.tc] > 0) c.right = Math.max(c.right, 0.3);
    // Rev limiter: the engine cutting in and out.
    if (f.redline > 0 && s[S.rpm] > f.redline * 0.985 && s[S.throttle] > 0.5) c.weak = Math.max(c.weak, this.chatter < 0.5 ? 0.3 : 0);
    // Gear change: a short click through the drivetrain, firmer under load.
    const gear = s[S.gear];
    if (gear !== this.lastGear) {
      if (this.lastGear !== 0 && gear !== 0) {
        const load = Math.min(1, s[S.throttle] + 0.2);
        this.add({ strong: 0.15 * load, weak: 0.3 + 0.3 * load, left: 0, right: 0.2 * load, dur: 0.07 });
      }
      this.lastGear = gear;
    }
    if (f.nitro) c.strong = Math.max(c.strong, 0.12);
    if (f.train > 0.05) c.strong = Math.max(c.strong, 0.2 * f.train);
  }

  private mixOut: Mix = { strong: 0, weak: 0, left: 0, right: 0 };

  private mix(dt: number) {
    const m = this.mixOut, c = this.cont;
    // Soft sum: 1 − Π(1 − x).
    let ks = 1 - c.strong, kw = 1 - c.weak, kl = 1 - c.left, kr = 1 - c.right;
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      const e = (p.t / p.dur) ** 2;
      ks *= 1 - p.strong * e;
      kw *= 1 - p.weak * e;
      kl *= 1 - p.left * e;
      kr *= 1 - p.right * e;
      p.t -= dt;
      if (p.t <= 0) this.pulses.splice(i, 1);
    }
    m.strong = 1 - ks;
    m.weak = 1 - kw;
    m.left = 1 - kl;
    m.right = 1 - kr;
    return m;
  }

  private pad() {
    for (const p of navigator.getGamepads?.() ?? []) if (p?.connected) return p;
    return null;
  }

  private output(m: Mix, force = false) {
    const pad = this.pad();
    if (!pad) return;
    const a = (pad as unknown as { vibrationActuator?: Actuator }).vibrationActuator;
    const k = this.strength;
    // Motors don't turn below ~5%: anything smaller is silence, anything above starts there.
    const lvl = (x: number) => (x * k < 0.04 ? 0 : Math.min(1, 0.05 + 0.95 * x * k));
    let strong = lvl(m.strong), weak = lvl(m.weak);
    const left = lvl(m.left), right = lvl(m.right);
    const triggers = !!a?.effects?.includes('trigger-rumble');
    if (!triggers) weak = Math.max(weak, left * 0.6, right * 0.6);
    const any = strong || weak || (triggers && (left || right));
    if (!any) {
      if (this.sending || force) this.stop();
      return;
    }
    this.sending = true;
    if (a?.playEffect) {
      const params: Record<string, number> = { duration: this.hold, startDelay: 0, strongMagnitude: strong, weakMagnitude: weak };
      if (triggers) {
        params.leftTrigger = left;
        params.rightTrigger = right;
      }
      a.playEffect(triggers ? 'trigger-rumble' : 'dual-rumble', params).catch(() => {});
      return;
    }
    // Firefox: one motor value per actuator.
    const h = (pad as unknown as { hapticActuators?: Actuator[] }).hapticActuators?.[0];
    h?.pulse?.(Math.max(strong, weak), this.hold)?.catch(() => {});
  }

  /** Motors off (once). */
  stop() {
    if (!this.sending) return;
    this.sending = false;
    const pad = this.pad();
    const a = (pad as unknown as { vibrationActuator?: Actuator } | null)?.vibrationActuator;
    a?.reset?.().catch(() => {});
    (pad as unknown as { hapticActuators?: Actuator[] } | null)?.hapticActuators?.[0]?.pulse?.(0, 1)?.catch(() => {});
  }
}
