import { pacing } from './pacing';

export interface FrameTimings {
  frameMs: number;
  simMs: number;
  renderMs: number;
  steps: number;
}

export interface LoopHandlers {
  /** Called once per frame before simulation steps (read input here). */
  beforeSteps(frameDt: number): void;
  /** One fixed simulation step. */
  step(): void;
  /** Draw, interpolating between the last two steps by `alpha` (0..1). */
  render(alpha: number, frameDt: number): void;
  /** Called after render with the frame's measurements. */
  afterFrame(t: FrameTimings): void;
}

/**
 * Fixed-timestep loop with render interpolation ("Fix Your Timestep").
 * Simulation always advances in `stepDt` increments so physics behaves the
 * same at 30, 60 or 144 fps; rendering interpolates between steps.
 */
export class FixedLoop {
  private acc = 0;
  private last = -1;
  private running = false;
  /** Game time against real time (a race's slow-motion finish): 1 normally. Frame timings stay in real time. */
  rate = 1;
  /** Learned display refresh interval (s). */
  private vsync = 1 / 60;
  private debt = 0;
  // Cadence control (see pacing.ts).
  private winStart = -1;
  private winFrames = 0;
  private winMisses = 0;
  private work: number[] = [];
  private missSpells = 0;
  private holdUntil = 0;
  private retryAt = 0;
  private retryWait = 10_000;
  private raisedAt = -1;
  private readonly timings: FrameTimings = { frameMs: 0, simMs: 0, renderMs: 0, steps: 0 };

  constructor(
    private readonly stepDt: number,
    private readonly handlers: LoopHandlers,
    /** Upper bound on steps per frame, so a slow frame can't spiral. */
    private readonly maxSteps = 8,
  ) {}

  start() {
    if (this.running) return;
    this.running = true;
    requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    if (!this.running) return;
    requestAnimationFrame(this.tick);
    if (this.last < 0) this.last = now;
    // Running at a reduced cadence: sit out the refreshes in between.
    const n = pacing.divisor;
    if (n > 1 && now - this.last < (n - 0.5) * this.vsync * 1000) return;
    const w0 = performance.now();
    // Cap long gaps (tab switch, breakpoint) at 100 ms.
    const raw = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    // rAF timestamps wobble a millisecond or two around the display's refresh interval. Feeding that
    // wobble into the simulation and the camera shows up as micro-judder, so a frame that is within
    // 12% of the learned interval (n refreshes) counts as exactly that. Real hitches pass through.
    const per = raw / n;
    if (per > 0.004 && per < 0.034) {
      const near = Math.abs(per - this.vsync) < this.vsync * 0.12;
      this.vsync += (per - this.vsync) * (near ? 0.02 : 0.005);
      pacing.vsyncMs = this.vsync * 1000;
    }
    const target = this.vsync * n;
    let frameDt = raw < 0.034 * n && Math.abs(raw - target) < target * 0.12 ? target : raw;
    // Pay back the rounding a little each frame so game time never drifts from real time.
    this.debt += raw - frameDt;
    const pay = this.debt * 0.1;
    frameDt += pay;
    this.debt -= pay;
    const gameDt = frameDt * this.rate;
    this.acc += gameDt;

    const h = this.handlers;
    h.beforeSteps(gameDt);

    const t0 = performance.now();
    let steps = 0;
    while (this.acc >= this.stepDt && steps < this.maxSteps) {
      h.step();
      this.acc -= this.stepDt;
      steps++;
    }
    if (steps === this.maxSteps) this.acc = 0;
    const t1 = performance.now();

    h.render(this.acc / this.stepDt, gameDt);
    const t2 = performance.now();

    const t = this.timings;
    t.frameMs = frameDt * 1000;
    t.simMs = t1 - t0;
    t.renderMs = t2 - t1;
    t.steps = steps;
    h.afterFrame(t);
    this.pace(now, raw, performance.now() - w0);
  };

  /**
   * Picks the cadence every two seconds: drop to every other refresh when frames keep missing
   * and resolution can't help, go back up when the work looks like fitting (backing off after a failed
   * try), so the picture runs at a steady rate instead of alternating between two.
   */
  private pace(now: number, raw: number, workMs: number) {
    const n = pacing.divisor, v = this.vsync * 1000;
    if (this.winStart < 0 || raw >= 0.1) {
      this.winStart = now;
      this.winFrames = this.winMisses = 0;
      this.work.length = 0;
      return;
    }
    this.winFrames++;
    if (raw * 1000 > (n + 0.5) * v) this.winMisses++;
    this.work.push(workMs);
    if (now - this.winStart < 2000) return;
    const missRate = this.winMisses / this.winFrames;
    const sorted = this.work.sort((a, b) => a - b);
    const p80 = sorted[Math.floor(sorted.length * 0.8)] ?? 0;
    this.winStart = now;
    this.winFrames = this.winMisses = 0;
    this.work.length = 0;
    if (now < this.holdUntil) return;
    // Going down to about 30 fps costs a lot: only when the average is under 40 anyway.
    this.missSpells = missRate > ((n + 1) * v > 30 ? 0.5 : 0.3) ? this.missSpells + 1 : 0;
    if (this.missSpells && (pacing.resAtFloor || this.missSpells >= 4) && (n + 1) * v <= 42) {
      // A faster cadence that failed soon after being tried waits longer before the next try.
      if (this.raisedAt >= 0 && now - this.raisedAt < 6000) this.retryWait = Math.min(this.retryWait * 2, 120_000);
      else this.retryWait = 10_000;
      this.raisedAt = -1;
      pacing.divisor = n + 1;
      this.missSpells = 0;
      this.holdUntil = now + 3000;
      this.retryAt = now + this.retryWait;
    } else if (n > 1 && missRate < 0.05 && p80 < (n * v > 30 ? 0.95 : 0.62) * (n - 1) * v && now >= this.retryAt) {
      pacing.divisor = n - 1;
      this.raisedAt = now;
      this.holdUntil = now + 2000;
    }
  }
}
