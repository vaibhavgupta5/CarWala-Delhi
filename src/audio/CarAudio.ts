import { S, W, Surface } from '../sim/SimBridge';
import { loadSample, loopVoice, playOnce } from './samples';

/** Engine character per car: cylinders (firing rate), turbo blow-off, crackle on lift-off, electric. */
interface EngineProfile {
  cyl: number;
  turbo?: boolean;
  crackle?: boolean;
  electric?: boolean;
  /** Horn pitch (playback rate of the recorded horn). */
  horn?: number;
  /** Single-cylinder thumper: synth only (the recorded four-cylinder loop would sound wrong). */
  single?: boolean;
}
const PROFILES: Record<string, EngineProfile> = {
  chhotu: { cyl: 3, horn: 1.18 },
  bullet: { cyl: 1, single: true, horn: 1.5 },
  tuktuk: { cyl: 1, single: true, horn: 1.7 },
  dabba: { cyl: 3, horn: 1.12 },
  wagonr: { cyl: 3, horn: 1.1 },
  dzire: { cyl: 3, horn: 1.08 },
  bijli: { cyl: 0, electric: true, horn: 1.08 },
  ertiga: { cyl: 4 },
  badshah: { cyl: 4 },
  nexon: { cyl: 3, turbo: true },
  creta: { cyl: 4, turbo: true },
  shera: { cyl: 4, turbo: true, horn: 0.9 },
  thar: { cyl: 4, turbo: true, horn: 0.9 },
  fortuner: { cyl: 4, turbo: true, horn: 0.85 },
  toofan: { cyl: 4, turbo: true, crackle: true },
  kitsune: { cyl: 4, crackle: true },
  aandhi: { cyl: 8, crackle: true, horn: 0.88 },
  raftaar: { cyl: 10, crackle: true },
  // Turbo V6 that revs to 12-15k in reality; the sim stops at 9500, so eight "cylinders" put the
  // firing note where the real one is (~600 Hz flat out).
  f1: { cyl: 8, turbo: true, crackle: true, horn: 1.3 },
  // Big truck diesel.
  beast: { cyl: 8, turbo: true, horn: 0.7 },
  armado: { cyl: 4, turbo: true, horn: 0.78 },
  // A V10 diesel that idles along at 2400 rpm: four "cylinders" at the sim's revs give its low note.
  arjun: { cyl: 4, turbo: true, horn: 0.55 },
};
/** Firing frequency of the recorded engine loop (Hz), measured from the clip. */
const LOOP_HZ = 33.6;

/**
 * Procedural car audio (Web Audio): engine, tire squeal / gravel, wind, horn.
 *
 * Recorded layers (CC0 clips in public/audio) carry the realism: a steady
 * engine loop re-pitched to each car's firing frequency, a tyre-squeal loop,
 * the horn, crashes, gear shifts, blow-off/backfire pops and the nitro
 * whoosh. The synthesised engine (firing frequency with harmonics, a
 * load-dependent filter and intake noise) rides on top for each car's
 * character and takes over at high revs, where the loop would be pitched too
 * far; it is also the fallback if the clips can't be loaded.
 */
export class CarAudio {
  ctx: AudioContext | null = null;
  /** Everything goes through this (city sounds connect here too). */
  master!: GainNode;
  private volume = 0.55;
  /** Called once the audio context exists (after the first gesture). */
  onStart: (ctx: AudioContext, out: GainNode) => void = () => {};
  private engineOsc: { osc: OscillatorNode; mult: number }[] = [];
  private engineFilter!: BiquadFilterNode;
  private engineGain!: GainNode;
  private intakeFilter!: BiquadFilterNode;
  private intakeGain!: GainNode;
  private squealGain!: GainNode;
  private squealFilter!: BiquadFilterNode;
  private gravelGain!: GainNode;
  private windGain!: GainNode;
  private hornGain!: GainNode;
  private muted = false;
  /** Engine and wind dip while a character is talking, so the line is heard. */
  private duckUntil = 0;
  /** Engine off (garage studio): the idle drone, intake and engine loop fade out. */
  hush = false;
  private profile: EngineProfile = { cyl: 4 };
  /** Synthesised engine layers, before the shaper. */
  private synthMix!: GainNode;
  private sfx!: GainNode;
  private engineLoop: { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  private skidLoop: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private hornLoop: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private shots: Partial<Record<'crash_1' | 'crash_2' | 'crash_3' | 'backfire' | 'blowoff' | 'shift' | 'nitro', AudioBuffer | null>> = {};
  private prevGear = 0;
  private prevThrottle = 0;
  private popCooldown = 0;
  private nitroOn = false;
  /** The fitted horn's pitch, on top of the car's own (garage Horn part). */
  private hornMult = 1;
  private get hornRate() {
    return (this.profile.horn ?? 1) * this.hornMult;
  }

  /** Sets the fitted horn's pitch multiplier (1 = the car's stock horn). */
  setHornPitch(mult: number) {
    this.hornMult = mult;
    if (this.hornLoop) this.hornLoop.src.playbackRate.value = this.hornRate;
  }

  /** Pick the engine character for a car (by catalogue id). */
  setCar(id: string) {
    this.profile = PROFILES[id] ?? { cyl: 4 };
    if (this.hornLoop) this.hornLoop.src.playbackRate.value = this.hornRate;
  }

  /** A collision: a recorded crash scaled by the change in speed (m/s). */
  crash(dv: number) {
    const ctx = this.ctx;
    if (!ctx || dv < 1.5) return;
    const big = dv > 9 ? this.shots.crash_3 : dv > 4.5 ? this.shots.crash_2 : this.shots.crash_1;
    playOnce(ctx, big ?? this.shots.crash_1 ?? null, this.sfx, Math.min(1, 0.25 + dv / 14), 0.92 + Math.random() * 0.16);
    if (dv > 6) playOnce(ctx, this.shots.crash_1 ?? null, this.sfx, 0.5, 0.8);
  }

  /** How deep the car stands in water, 0..1: engine, exhaust and tyres sound from under it. */
  under = 0;
  /** Where one-shot sounds go. */
  get hits() {
    return this.sfx;
  }

  /** Noise buffer for one-shot synth hits (made on first use). */
  private noiseBuf: AudioBuffer | null = null;
  noise(ctx: AudioContext) {
    if (!this.noiseBuf) {
      const n = ctx.sampleRate;
      this.noiseBuf = ctx.createBuffer(1, n, n);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    return this.noiseBuf;
  }

  /** A burst of filtered noise: crack, scrape or crunch. */
  private burst(t: number, dur: number, freq: number, q: number, vol: number, type: BiquadFilterType = 'bandpass') {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise(ctx);
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }

  /** Damped partials: the ring of a struck steel tube or a thud of a body on the road. */
  private ring(t: number, partials: [number, number, number][], vol: number) {
    const ctx = this.ctx!;
    for (const [hz, amp, decay] of partials) {
      const o = ctx.createOscillator();
      o.frequency.value = hz * (0.97 + Math.random() * 0.06);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol * amp, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0005, t + decay);
      o.connect(g).connect(this.sfx);
      o.start(t);
      o.stop(t + decay + 0.05);
    }
  }

  /**
   * Street furniture hit: a steel lamp post clangs and rings, a concrete pole
   * cracks with a deep thump, a tree splinters. `broke` adds the snap.
   */
  furnitureHit(kind: 'tree' | 'lamp' | 'pole', v: number, broke: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const k = Math.min(1, 0.3 + v / 14);
    if (kind === 'lamp') {
      // Hollow steel tube: inharmonic partials, long ring.
      this.ring(t, [[182, 1, 1.6], [497, 0.55, 1.1], [968, 0.35, 0.8], [1603, 0.2, 0.5], [2390, 0.12, 0.35]], 0.22 * k);
      this.burst(t, 0.12, 2600, 0.8, 0.5 * k);
      if (broke) this.burst(t + 0.03, 0.5, 1800, 0.6, 0.35 * k, 'highpass');
    } else if (kind === 'pole') {
      this.ring(t, [[58, 1, 0.35], [96, 0.6, 0.25]], 0.55 * k);
      this.burst(t, 0.09, 900, 0.9, 0.8 * k);
      if (broke) {
        // Concrete cracking, then the steel rebar tearing.
        for (let i = 0; i < 4; i++) this.burst(t + 0.02 + i * (0.03 + Math.random() * 0.05), 0.08, 1400 + Math.random() * 1600, 1.4, 0.55 * k);
        this.burst(t + 0.12, 0.6, 3200, 3, 0.18 * k);
      }
    } else {
      this.ring(t, [[110, 1, 0.22]], 0.4 * k);
      this.burst(t, 0.07, 1200, 1.2, 0.6 * k);
      if (broke) {
        // Wood fibres letting go one after another, and the crown thrashing.
        for (let i = 0; i < 6; i++) this.burst(t + 0.03 + i * (0.02 + Math.random() * 0.06), 0.05, 2000 + Math.random() * 2500, 2, 0.45 * k);
        this.burst(t + 0.1, 1.1, 5000, 0.5, 0.12 * k, 'highpass');
      }
    }
    if (v > 3) this.crash(v * 0.6);
  }

  private rumbleGain: GainNode | null = null;

  /** Rolling stock nearby (0..1): a low rumble with the wheel-flange squeal on top. */
  setRumble(level: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.rumbleGain) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise(ctx);
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 160;
      lp.Q.value = 0.9;
      // Rail joints: a slow tremolo on the rumble.
      const trem = ctx.createGain();
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 3.1;
      const depth = ctx.createGain();
      depth.gain.value = 0.35;
      lfo.connect(depth).connect(trem.gain);
      trem.gain.value = 0.65;
      this.rumbleGain = ctx.createGain();
      this.rumbleGain.gain.value = 0;
      src.connect(lp).connect(trem).connect(this.rumbleGain).connect(this.sfx);
      src.start();
      lfo.start();
    }
    this.rumbleGain.gain.setTargetAtTime(level * level * 0.9, ctx.currentTime, 0.3);
  }

  /** An Indian Railways locomotive's two-tone air horn. */
  trainHorn(vol: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const blasts = Math.random() < 0.5 ? [[0, 1.4]] : [[0, 0.5], [0.75, 1.3]];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400 + vol * 1400;
    lp.connect(this.sfx);
    for (const [start, dur] of blasts) {
      for (const hz of [311, 370, 466]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(hz * 0.97, t + start);
        o.frequency.linearRampToValueAtTime(hz, t + start + 0.12);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t + start);
        g.gain.linearRampToValueAtTime(0.07 * vol, t + start + 0.08);
        g.gain.setValueAtTime(0.07 * vol, t + start + dur - 0.15);
        g.gain.linearRampToValueAtTime(0, t + start + dur);
        o.connect(g).connect(lp);
        o.start(t + start);
        o.stop(t + start + dur + 0.05);
      }
    }
  }

  /** A fallen post or tree landing on the road. */
  /** A body hitting the road: a dull, low thump with a scuff of cloth on grit. */
  bodyThud(v: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const k = Math.min(1, 0.3 + v / 10);
    this.ring(t, [[58, 1, 0.16], [95, 0.5, 0.1]], 0.5 * k);
    this.burst(t, 0.12, 380, 0.8, 0.5 * k, 'lowpass');
    this.burst(t + 0.03, 0.35, 1800, 0.5, 0.12 * k);
  }

  /** A gang turning on you: three low drum strokes, the last one ringing. */
  menace() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    for (const [at, k] of [[0, 0.5], [0.19, 0.6], [0.44, 1]]) {
      this.ring(t + at, [[52, 1, 0.35 + k * 0.5], [78, 0.6, 0.25], [156, 0.25, 0.12]], 0.7 * k);
      this.burst(t + at, 0.06, 900, 0.7, 0.35 * k, 'lowpass');
    }
  }

  furnitureLand(kind: 'tree' | 'lamp' | 'pole', v: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const k = Math.min(1, 0.25 + v / 16);
    if (kind === 'tree') {
      this.ring(t, [[62, 1, 0.4]], 0.45 * k);
      this.burst(t, 1.3, 4200, 0.4, 0.22 * k, 'highpass');
    } else if (kind === 'lamp') {
      this.ring(t, [[164, 1, 1.2], [455, 0.6, 0.9], [1220, 0.3, 0.5]], 0.25 * k);
      this.burst(t, 0.25, 2200, 0.7, 0.4 * k);
    } else {
      this.ring(t, [[46, 1, 0.5], [80, 0.5, 0.3]], 0.7 * k);
      this.burst(t, 0.35, 700, 0.6, 0.6 * k);
    }
  }

  /** Nitro switched on/off (whoosh on the rising edge). */
  setNitro(on: boolean) {
    if (on && !this.nitroOn && this.ctx) playOnce(this.ctx, this.shots.nitro ?? null, this.sfx, 0.7);
    this.nitroOn = on;
  }

  private async loadSamples(ctx: AudioContext) {
    const [engine, skid, horn] = await Promise.all([loadSample(ctx, 'engine_loop'), loadSample(ctx, 'skid_loop'), loadSample(ctx, 'horn_loop')]);
    if (engine) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.7;
      filter.connect(this.engineGain);
      this.engineLoop = { ...loopVoice(ctx, engine, filter), filter };
    }
    if (skid) this.skidLoop = loopVoice(ctx, skid, this.master);
    if (horn) {
      this.hornLoop = loopVoice(ctx, horn, this.master);
      this.hornLoop.src.playbackRate.value = this.hornRate;
    }
    for (const k of ['crash_1', 'crash_2', 'crash_3', 'backfire', 'blowoff', 'shift', 'nitro'] as const) this.shots[k] = await loadSample(ctx, k);
  }

  /** The tab went out of sight (no frames, so the engine would drone on at its last note), or came back. */
  background(hidden: boolean) {
    if (hidden) void this.ctx?.suspend();
    else void this.ctx?.resume();
  }

  /** Must be called from a user gesture (browsers block audio until then). */
  start() {
    if (this.ctx) {
      // A context created outside a real user activation starts suspended.
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    queueMicrotask(() => this.onStart(ctx, this.master));
    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);

    // Engine: fundamental (sawtooth), sub-octave (square), 2nd harmonic,
    // soft-clipped and low-passed. Load opens the filter and adds grit.
    this.engineGain = ctx.createGain();
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.Q.value = 2.5;
    const shaper = ctx.createWaveShaper();
    shaper.curve = softClip(1.8);
    const mix = ctx.createGain();
    this.synthMix = mix;
    mix.connect(shaper).connect(this.engineFilter).connect(this.engineGain).connect(this.master);
    const layers: [OscillatorType, number, number][] = [
      ['sawtooth', 1, 0.5],
      ['square', 0.5, 0.35],
      ['sawtooth', 2, 0.18],
      ['triangle', 3, 0.1],
    ];
    for (const [type, mult, gain] of layers) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 30 * mult;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(mix);
      o.start();
      this.engineOsc.push({ osc: o, mult });
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(ctx, 2);
    noise.loop = true;
    noise.start();

    // Intake / exhaust rasp: band-passed noise that follows rpm and throttle.
    this.intakeFilter = ctx.createBiquadFilter();
    this.intakeFilter.type = 'bandpass';
    this.intakeFilter.Q.value = 1.2;
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0;
    noise.connect(this.intakeFilter).connect(this.intakeGain).connect(this.master);

    // Tire squeal: narrow band-passed noise.
    this.squealFilter = ctx.createBiquadFilter();
    this.squealFilter.type = 'bandpass';
    this.squealFilter.frequency.value = 1150;
    this.squealFilter.Q.value = 9;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    noise.connect(this.squealFilter).connect(this.squealGain).connect(this.master);

    // Gravel crunch on dirt: low-passed noise.
    const gravelFilter = ctx.createBiquadFilter();
    gravelFilter.type = 'lowpass';
    gravelFilter.frequency.value = 700;
    this.gravelGain = ctx.createGain();
    this.gravelGain.gain.value = 0;
    noise.connect(gravelFilter).connect(this.gravelGain).connect(this.master);

    // Wind: broad low noise rising with speed².
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 450;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    noise.connect(windFilter).connect(this.windGain).connect(this.master);

    // Horn: two detuned square tones (the classic ~420/520 Hz pair).
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'lowpass';
    hornFilter.frequency.value = 2200;
    hornFilter.connect(this.hornGain).connect(this.master);
    for (const f of [420, 520]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = 0.22;
      o.connect(g).connect(hornFilter);
      o.start();
    }
    void this.loadSamples(ctx);
  }

  /** Lower the car's own noise for `seconds` (a voice line is playing). */
  duck(seconds: number) {
    if (this.ctx) this.duckUntil = Math.max(this.duckUntil, this.ctx.currentTime + seconds);
  }

  setVolume(v: number) {
    this.volume = 0.7 * v;
    if (this.ctx && !this.muted) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
    return this.muted;
  }

  private pop(ctx: AudioContext, pf: EngineProfile) {
    this.popCooldown = 0.6;
    if (pf.turbo) playOnce(ctx, this.shots.blowoff ?? null, this.sfx, 0.45, 0.95 + Math.random() * 0.15);
    if (pf.crackle) {
      const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) setTimeout(() => playOnce(ctx, this.shots.backfire ?? null, this.sfx, 0.55, 0.85 + Math.random() * 0.3), i * (60 + Math.random() * 90));
    }
  }

  update(state: Float32Array, horn: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const tc = 0.03; // smoothing time constant (s)

    const rpm = state[S.rpm];
    const load = Math.max(0, state[S.engineLoad]);
    const throttle = state[S.throttle];
    const pf = this.profile;
    // Firing frequency: cylinders/2 power strokes per crank turn (EVs: motor whine).
    const firing = pf.electric ? rpm / 4 : (rpm / 120) * pf.cyl;
    for (const { osc, mult } of this.engineOsc) {
      osc.frequency.setTargetAtTime(firing * mult, t, 0.012);
    }
    const wade = 1 - this.under * 0.72;
    this.engineFilter.frequency.setTargetAtTime((350 + rpm * 0.18 + load * 1800) * wade, t, tc);
    // Voices sit on top of the mix: the engine drops well back while someone talks.
    const duck = (t < this.duckUntil ? 0.2 : 1) * (this.hush ? 0 : 1);
    // Recorded loop for the low and middle revs; the synth fades in as the loop runs out of range.
    // Above the loop's own pitch the rate is compressed (ratio^0.6), so the recording
    // carries the whole rev range without turning into a chipmunk; the synth adds the
    // true firing note on top and grows towards the redline.
    const ratio = firing / LOOP_HZ;
    const rate = Math.min(3.6, ratio <= 1 ? ratio : ratio ** 0.6);
    const loop = this.engineLoop && !pf.electric && !pf.single ? Math.max(0.25, Math.min(1, (3.9 - rate) / 1.2)) : 0;
    const synth = pf.electric ? 0.35 : this.engineLoop ? 0.32 + 0.45 * (1 - loop) : 1;
    this.engineGain.gain.setTargetAtTime((0.16 + load * 0.22 + (rpm / 7000) * 0.12) * duck, t, tc);
    this.engineFilter.Q.value = pf.electric ? 8 : 2.5;
    if (this.engineLoop) {
      this.engineLoop.src.playbackRate.setTargetAtTime(Math.max(0.5, rate), t, 0.02);
      this.engineLoop.gain.gain.setTargetAtTime(this.hush ? 0 : loop * (1.4 + load * 1.2), t, this.hush ? 0.15 : tc);
      this.engineLoop.filter.frequency.setTargetAtTime((900 + load * 5000 + rpm * 0.4) * wade, t, tc);
    }
    this.synthMix.gain.setTargetAtTime(synth, t, tc);

    // Gear shifts: a clunk, and on fast upshifts a turbo blow-off or exhaust pop.
    const gear = state[S.gear];
    const speed0 = Math.abs(state[S.speed]);
    this.popCooldown -= 1 / 60;
    if (gear !== this.prevGear && this.prevGear !== 0 && gear > 0 && speed0 > 2 && !pf.electric) {
      playOnce(ctx, this.shots.shift ?? null, this.sfx, 0.35, 0.95 + Math.random() * 0.1);
      if (gear > this.prevGear && rpm > 3500 && this.prevThrottle > 0.6 && this.popCooldown <= 0) this.pop(ctx, pf);
    }
    // Snapping off the throttle at high revs.
    if (this.prevThrottle > 0.8 && throttle < 0.2 && rpm > 4200 && this.popCooldown <= 0 && !pf.electric) this.pop(ctx, pf);
    this.prevGear = gear;
    this.prevThrottle = throttle;
    this.intakeFilter.frequency.setTargetAtTime(500 + rpm * 0.35, t, tc);
    this.intakeGain.gain.setTargetAtTime(this.hush ? 0 : throttle * (0.05 + (rpm / 7000) * 0.12) * wade, t, tc);

    // Tire noise: strongest sliding wheel; squeal on hard surfaces, crunch on dirt.
    let slide = 0;
    let onDirt = 0;
    for (let i = 0; i < 4; i++) {
      const b = S.wheels + i * S.wheelStride;
      if (state[b + W.contact] < 0.5) continue;
      const over = Math.max(0, state[b + W.slipNorm] - 0.9);
      if (state[b + W.surface] === Surface.Dirt || state[b + W.surface] === Surface.BrokenRoad) onDirt++;
      else slide = Math.max(slide, over);
    }
    const speed = Math.abs(state[S.speed]);
    const squeal = Math.min(slide * 0.35, 0.3) * Math.min(speed / 4, 1);
    if (this.skidLoop) {
      // Recorded squeal replaces the noise band; pitch rises a little with slip.
      this.skidLoop.gain.gain.setTargetAtTime(squeal * 2.6, t, tc);
      this.skidLoop.src.playbackRate.setTargetAtTime(0.9 + Math.min(slide, 2) * 0.08, t, 0.05);
      this.squealGain.gain.setTargetAtTime(squeal * 0.15, t, tc);
    } else this.squealGain.gain.setTargetAtTime(squeal, t, tc);
    this.squealFilter.frequency.setTargetAtTime(1000 + Math.min(slide, 2) * 300, t, tc);
    this.gravelGain.gain.setTargetAtTime((onDirt / 4) * Math.min(speed / 15, 1) * 0.35 * Math.max(0, 1 - this.under * 3), t, tc);
    this.windGain.gain.setTargetAtTime(Math.min((speed * speed) / 2500, 1) * 0.25 * (t < this.duckUntil ? 0.2 : 1), t, 0.1);
    if (this.hornLoop) this.hornLoop.gain.gain.setTargetAtTime(horn ? 0.9 : 0, t, 0.012);
    else this.hornGain.gain.setTargetAtTime(horn ? 0.5 : 0, t, 0.01);
  }
}

function softClip(amount: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

export function noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}
