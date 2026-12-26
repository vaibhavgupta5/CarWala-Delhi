import type { CarAudio } from './CarAudio';

/**
 * Water round the car, all synthesised: the rush of it past the body, the exhaust gurgling under it, and
 * splashes. Nothing is made before the car first gets wet.
 */
export class WaterAudio {
  private rush: GainNode | null = null;
  private rushFilter!: BiquadFilterNode;
  private low!: GainNode;
  private gurgle!: GainNode;
  private bubble!: OscillatorNode;
  private quietAt = 0;

  constructor(private car: CarAudio) {}

  private make(ctx: AudioContext) {
    const src = ctx.createBufferSource();
    src.buffer = this.car.noise(ctx);
    src.loop = true;
    src.playbackRate.value = 0.83;
    this.rushFilter = ctx.createBiquadFilter();
    this.rushFilter.type = 'bandpass';
    this.rushFilter.Q.value = 0.55;
    this.rushFilter.frequency.value = 700;
    this.rush = ctx.createGain();
    this.rush.gain.value = 0;
    src.connect(this.rushFilter).connect(this.rush).connect(this.car.hits);
    // The weight of it: a low rumble under the hiss.
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 210;
    this.low = ctx.createGain();
    this.low.gain.value = 0;
    src.connect(lp).connect(this.low).connect(this.car.hits);
    // Exhaust under water: the same noise in a narrow band that wobbles as bubbles break.
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 5;
    band.frequency.value = 230;
    this.bubble = ctx.createOscillator();
    this.bubble.type = 'square';
    this.bubble.frequency.value = 9;
    const depth = ctx.createGain(), beat = ctx.createGain();
    depth.gain.value = 0.5;
    beat.gain.value = 0.5;
    this.bubble.connect(depth).connect(beat.gain);
    this.gurgle = ctx.createGain();
    this.gurgle.gain.value = 0;
    src.connect(band).connect(beat).connect(this.gurgle).connect(this.car.hits);
    src.start();
    this.bubble.start();
  }

  /** Once a frame: how deep the car is (0..1), its speed (m/s) and the engine's revs (0..1). */
  update(depth: number, speed: number, revs: number) {
    const ctx = this.car.ctx;
    this.car.under = depth;
    if (!ctx || (!this.rush && depth <= 0)) return;
    if (!this.rush) this.make(ctx);
    const t = ctx.currentTime;
    // (Dry again: once it has died away there is nothing to set.)
    if (depth > 0) this.quietAt = t + 2;
    else if (t > this.quietAt) return;
    const v = Math.min(1, speed / 13), k = Math.min(1, depth * 2);
    this.rush!.gain.setTargetAtTime(k * (v * 0.55 + v * v * 0.4), t, 0.08);
    this.rushFilter.frequency.setTargetAtTime(420 + v * 1500, t, 0.12);
    this.low.gain.setTargetAtTime(k * v * 0.9, t, 0.1);
    this.gurgle.gain.setTargetAtTime(this.car.hush ? 0 : Math.max(0, depth - 0.25) * (0.5 + revs * 0.9), t, 0.1);
    this.bubble.frequency.setTargetAtTime(7 + revs * 16, t, 0.05);
  }

  /** Something hits the water: `k` 0..1 from a pebble to a car at speed, `loud` for how near it is. */
  splash(k: number, loud = 1) {
    const ctx = this.car.ctx;
    if (!ctx || loud < 0.02) return;
    const t = ctx.currentTime, vol = loud * (0.15 + k * 0.85);
    // The slap, the body of water thrown up, then what falls back.
    this.puff(ctx, t, 0.09 + k * 0.1, 0.004, 500 - k * 280, 'lowpass', vol * 1.2 * k);
    this.puff(ctx, t + 0.02, 0.3 + k * 0.75, 0.03 + k * 0.05, 1500 - k * 650, 'bandpass', vol * 0.9);
    this.puff(ctx, t + 0.16 + k * 0.2, 0.45 + k * 0.9, 0.12 + k * 0.1, 3800, 'highpass', vol * 0.22);
  }

  private puff(ctx: AudioContext, t: number, dur: number, rise: number, hz: number, type: BiquadFilterType, vol: number) {
    if (vol < 0.004) return;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.car.noise(ctx);
    src.loop = true;
    src.playbackRate.value = 0.75 + Math.random() * 0.5;
    f.type = type;
    f.Q.value = 0.6;
    f.frequency.setValueAtTime(hz * 1.4, t);
    f.frequency.exponentialRampToValueAtTime(hz * 0.6, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + rise);
    g.gain.exponentialRampToValueAtTime(0.0006, t + dur);
    src.connect(f).connect(g).connect(this.car.hits);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }
}
