/** Sample rate of the drawn sounds (the audio device resamples). */
const RATE = 44100;

/**
 * Rain sound, layered the way a real downpour reaches you in a street: a broad wash of
 * rain on everything, close patter of drops (a looped bed of thousands of tiny ticks), heavy
 * drips from awnings, the hiss of tyres through standing water at speed, and thunder that
 * rolls in a few seconds after each lightning flash. Synthesised (no samples); all nodes
 * are made once except the thunder, which is rare. The noise itself is drawn up a few
 * milliseconds at a time from the start of loading: done on the first click, it froze the game.
 */
export class RainAudio {
  private ctx: AudioContext | null = null;
  private out: AudioNode | null = null;
  private wash!: GainNode;
  private patter!: GainNode;
  private tyres!: GainNode;
  private tyreFilter!: BiquadFilterNode;
  /** Two seconds of white noise, shared by the wash, the tyres and the thunder. */
  private noise = new AudioBuffer({ length: RATE * 2, sampleRate: RATE });
  /** A few seconds of individual drops: short decaying blips at random pitches. */
  private drops = new AudioBuffer({ length: RATE * 3, sampleRate: RATE, numberOfChannels: 2 });
  private drawn = this.draw();
  private asked = false;

  private async draw() {
    let t = performance.now();
    const rest = async () => {
      if (performance.now() - t < 4) return;
      await new Promise((r) => setTimeout(r));
      t = performance.now();
    };
    const n = this.noise.getChannelData(0);
    for (let i = 0; i < n.length; i++) {
      n[i] = Math.random() * 2 - 1;
      if (!(i & 8191)) await rest();
    }
    for (let ch = 0; ch < 2; ch++) {
      const d = this.drops.getChannelData(ch);
      for (let k = 0; k < 2600; k++) {
        if (!(k & 63)) await rest();
        const at = Math.floor(Math.random() * (d.length - 3000));
        const heavy = Math.random() < 0.04;
        const f = heavy ? 350 + Math.random() * 500 : 1600 + Math.random() * 5200;
        const dur = heavy ? 0.03 + Math.random() * 0.03 : 0.002 + Math.random() * 0.006;
        const amp = (heavy ? 0.5 : 0.12 + Math.random() * 0.3) * (Math.random() < 0.15 ? 1.6 : 1);
        const len = Math.floor(dur * RATE);
        const w = (2 * Math.PI * f) / RATE;
        for (let s = 0; s < len; s++) d[at + s] += amp * Math.sin(w * s) * Math.exp((-5 * s) / len) * (1 - Math.exp(-s / 6));
      }
    }
  }

  start(ctx: AudioContext, out: AudioNode) {
    if (this.asked) return;
    this.asked = true;
    void this.drawn.then(() => this.connect(ctx, out));
  }

  private connect(ctx: AudioContext, out: AudioNode) {
    this.ctx = ctx;
    this.out = out;

    // Wash: pinkish noise, no harsh top and no rumble.
    const wsrc = this.loop(this.noise, 1);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4200;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 320;
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'peaking';
    shelf.frequency.value = 900;
    shelf.Q.value = 0.6;
    shelf.gain.value = 4;
    this.wash = ctx.createGain();
    this.wash.gain.value = 0;
    wsrc.connect(lp).connect(hp).connect(shelf).connect(this.wash).connect(out);

    // Patter: the drops, looped twice at slightly different rates so the loop never lines up.
    this.patter = ctx.createGain();
    this.patter.gain.value = 0;
    const p1 = this.loop(this.drops, 1);
    const p2 = this.loop(this.drops, 0.87);
    const pg = ctx.createGain();
    pg.gain.value = 0.6;
    p1.connect(this.patter);
    p2.connect(pg).connect(this.patter);
    this.patter.connect(out);

    // Tyres through water: a band of noise that opens up with speed.
    const tsrc = this.loop(this.noise, 0.93);
    this.tyreFilter = ctx.createBiquadFilter();
    this.tyreFilter.type = 'bandpass';
    this.tyreFilter.Q.value = 0.7;
    this.tyreFilter.frequency.value = 900;
    this.tyres = ctx.createGain();
    this.tyres.gain.value = 0;
    tsrc.connect(this.tyreFilter).connect(this.tyres).connect(out);
  }

  private loop(buf: AudioBuffer, rate: number) {
    const s = this.ctx!.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(0, Math.random() * buf.duration);
    return s;
  }

  /**
   * @param rain falling rain 0..1; wet: road wetness 0..1; speed: car speed m/s;
   * muffled: under a roof (the garage) — only a distant wash.
   */
  update(rain: number, wet: number, speed: number, muffled: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const m = muffled ? 0.25 : 1;
    this.wash.gain.setTargetAtTime(rain * 0.16 * m, t, 0.6);
    this.patter.gain.setTargetAtTime(Math.pow(rain, 1.3) * 0.22 * (muffled ? 0.05 : 1), t, 0.6);
    const sp = Math.min(1, Math.abs(speed) / 28);
    this.tyres.gain.setTargetAtTime(muffled ? 0 : wet * sp * sp * 0.22, t, 0.15);
    this.tyreFilter.frequency.setTargetAtTime(600 + sp * 1800, t, 0.2);
  }

  /** A thunder roll `delay` seconds from now; `near` 0..1 (close strikes crack, far ones rumble). */
  thunder(delay: number, near: number) {
    const ctx = this.ctx, out = this.out;
    if (!ctx || !out) return;
    const t0 = ctx.currentTime + delay;
    // The crack, then a rumble that swells and rolls away in a few uneven waves.
    const peaks: [number, number][] = [];
    let at = t0 + 0.3 + (1 - near) * 0.4;
    for (let k = 0; k < 4; k++) {
      peaks.push([0.06 + Math.random() * 0.12, at]);
      at += 0.35 + Math.random() * 0.5;
      peaks.push([0.18 + Math.random() * 0.2 * (1 - k / 4), at]);
      at += 0.25 + Math.random() * 0.35;
    }
    const dur = at - t0 + 1.8;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.playbackRate.value = 0.5;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(200 + near * 1400, t0);
    lp.frequency.exponentialRampToValueAtTime(90, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.25 + near * 0.45, t0 + 0.04 + (1 - near) * 0.4);
    for (const [v, when] of peaks) g.gain.exponentialRampToValueAtTime(v, when);
    g.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
    src.connect(lp).connect(g).connect(out);
    src.start(t0);
    src.stop(t0 + dur + 0.1);
  }
}
