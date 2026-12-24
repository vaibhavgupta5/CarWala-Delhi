import { noiseBuffer } from './CarAudio';
import { loadSample, loopVoice } from './samples';
import { speakSynth, type VoiceProfile } from './VoiceSynth';

/** Horn voices per vehicle kind: base frequency, second tone, duration. */
const HORNS: Record<string, [number, number, number]> = {
  car: [410, 515, 0.35], hatch: [470, 590, 0.28], suv: [350, 440, 0.4], mpv: [380, 480, 0.35], van: [520, 520, 0.3], taxi: [430, 540, 0.3], auto: [880, 1180, 0.16], erick: [1300, 1300, 0.12], bus: [220, 277, 0.7],
  tempo: [600, 760, 0.3], bike: [740, 930, 0.18], cyclerick: [2400, 2400, 0.06], thela: [0, 0, 0], chaat: [0, 0, 0], cow: [0, 0, 0], dog: [0, 0, 0],
};

/**
 * City soundscape: a traffic/crowd bed whose loudness follows how busy the
 * streets are, plus positional NPC horns (double/triple taps, Delhi style)
 * and the bell of cycle rickshaws.
 */
export class CityAudio {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private bed!: GainNode;
  private crowd!: GainNode;
  private rain!: GainNode;
  private listener = { x: 0, z: 0, fx: 0, fz: 1 };
  private active = 0;
  private duckUntil = 0;
  /** Recorded Indian street traffic (horns, engines, voices); the noise bed is the fallback. */
  private street: GainNode | null = null;

  /** Pull the street bed back while a voice line plays. */
  duck(seconds: number) {
    if (this.ctx) this.duckUntil = Math.max(this.duckUntil, this.ctx.currentTime + seconds);
  }

  start(ctx: AudioContext, out: GainNode) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;
    this.out.connect(out);
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(ctx, 3);
    noise.loop = true;
    // Low traffic rumble.
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    this.bed = ctx.createGain();
    this.bed.gain.value = 0;
    noise.connect(lp).connect(this.bed).connect(this.out);
    void loadSample(ctx, 'street_loop').then((buf) => {
      if (buf) this.street = loopVoice(ctx, buf, this.out).gain;
    });
    // Crowd murmur: band-passed noise with a slow wobble.
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 700;
    bp.Q.value = 0.8;
    this.crowd = ctx.createGain();
    this.crowd.gain.value = 0;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.35;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 250;
    lfo.connect(lfoGain).connect(bp.frequency);
    lfo.start();
    noise.connect(bp).connect(this.crowd).connect(this.out);
    // Rain hiss.
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    this.rain = ctx.createGain();
    this.rain.gain.value = 0;
    noise.connect(hp).connect(this.rain).connect(this.out);
    noise.start();
  }

  setListener(x: number, z: number, fx: number, fz: number) {
    this.listener.x = x;
    this.listener.z = z;
    const l = Math.hypot(fx, fz) || 1;
    this.listener.fx = fx / l;
    this.listener.fz = fz / l;
  }

  /** Busy-ness 0..1 (traffic and crowd near the player) and rain 0..1. */
  setAmbience(traffic: number, crowd: number, rain: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const d = t < this.duckUntil ? 0.35 : 1;
    if (this.street) {
      this.street.gain.setTargetAtTime((0.12 + traffic * 0.45) * d, t, 0.3);
      this.bed.gain.setTargetAtTime((0.02 + traffic * 0.05) * d, t, 0.15);
    } else this.bed.gain.setTargetAtTime((0.05 + traffic * 0.12) * d, t, 0.15);
    this.crowd.gain.setTargetAtTime(crowd * 0.05 * d, t, 0.15);
    this.rain.gain.setTargetAtTime(rain * 0.12, t, 0.5);
  }

  /** The metro's announcement chime: three soft bell notes, rising. */
  metroChime() {
    const ctx = this.ctx;
    if (!ctx || !this.out) return;
    const t0 = ctx.currentTime;
    [659.3, 830.6, 987.8].forEach((f, i) => {
      const t = t0 + i * 0.3;
      // A bell: the note plus a quieter, faster-dying overtone.
      for (const [mul, vol, len] of [[1, 0.16, 1.2], [2.76, 0.035, 0.5]] as const) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f * mul;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(vol, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0008, t + len);
        o.connect(g).connect(this.out!);
        o.start(t);
        o.stop(t + len + 0.05);
      }
    });
  }

  /** Non-positional UI chime: coin pickup, checkpoint, medal. */
  chime(kind: 'coin' | 'checkpoint' | 'medal' | 'fail') {
    const ctx = this.ctx;
    if (!ctx || !this.out) return;
    const notes = kind === 'coin' ? [1568, 2093] : kind === 'checkpoint' ? [880, 1318] : kind === 'medal' ? [784, 988, 1175, 1568] : [392, 311];
    const t0 = ctx.currentTime;
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = kind === 'fail' ? 'sawtooth' : 'triangle';
      o.frequency.value = f;
      const g = ctx.createGain();
      const t = t0 + i * (kind === 'medal' ? 0.11 : 0.07);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(kind === 'fail' ? 0.08 : 0.14, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.connect(g).connect(this.out!);
      o.start(t);
      o.stop(t + 0.4);
    });
  }

  /** Positional pan/volume/air absorption for a sound at (x, z), or null when out of earshot. */
  private place(x: number, z: number, range: number, loud: number, floor = 0) {
    const ctx = this.ctx;
    if (!ctx) return null;
    const dx = x - this.listener.x, dz = z - this.listener.z;
    const d = Math.hypot(dx, dz);
    if (d > range) return null;
    const side = d > 0.1 ? (dx * this.listener.fz - dz * this.listener.fx) / d : 0;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-0.85, Math.min(0.85, -side));
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 9000 - Math.min(6000, d * 90);
    const g = ctx.createGain();
    g.gain.value = Math.max(floor, Math.min(1, loud * 9 / (d + 6)));
    g.connect(filt).connect(pan).connect(this.out);
    return g;
  }

  /** A character shouting `text` from (x, z) with a synthesised voice; returns its length (s), 0 if not played. */
  speak(text: string, voice: VoiceProfile, x: number, z: number, volume = 1) {
    if (!this.ctx || !this.out) return 0;
    // Voices carry over the street noise: louder than horns, and never quieter than a
    // murmur within range (the subtitle says who it is).
    const g = this.place(x, z, 70, 1.9 * volume, 0.55 * volume);
    if (!g) return 0;
    const len = speakSynth(this.ctx, g, text, voice);
    setTimeout(() => g.disconnect(), (len + 0.5) * 1000);
    return len;
  }

  private clipCache = new Map<string, Promise<AudioBuffer | null>>();
  private nearClips = new Set<AudioBufferSourceNode>();

  /** Stops clips playing at the listener (see speakClip). */
  stopNear() {
    for (const s of this.nearClips) s.stop();
    this.nearClips.clear();
  }

  /**
   * A character shouting a pre-recorded line (`url`) from (x, z), or right beside
   * the listener when no position is given. `rate` shifts pitch and pace together
   * (deeper, slower uncles; quicker, higher kids). Resolves to the clip length (s),
   * 0 if it couldn't play.
   */
  async speakClip(url: string, rate: number, x?: number, z?: number, volume = 1) {
    const ctx = this.ctx;
    if (!ctx || !this.out) return 0;
    let p = this.clipCache.get(url);
    if (!p) {
      p = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))).then((b) => ctx.decodeAudioData(b)).catch(() => null);
      this.clipCache.set(url, p);
    }
    const buf = await p;
    if (!buf) return 0;
    const g = this.place(x ?? this.listener.x, z ?? this.listener.z, 70, 2.2 * volume, 0.6 * volume);
    if (!g) return 0;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.connect(g);
    src.start();
    const len = buf.duration / rate;
    // Clips at the listener (the metro announcer) can be cut short with stopNear().
    const near = x === undefined;
    if (near) this.nearClips.add(src);
    src.onended = () => {
      g.disconnect();
      this.nearClips.delete(src);
    };
    return len;
  }

  /** Listener-relative loudness 0..1 for (x, z), for voices played elsewhere (browser speech). */
  loudness(x: number, z: number) {
    const d = Math.hypot(x - this.listener.x, z - this.listener.z);
    return Math.min(1, 9 / (d + 6));
  }

  honk(kind: string, x: number, z: number, taps = 1 + Math.floor(Math.random() * 3)) {
    const ctx = this.ctx;
    const h = HORNS[kind];
    if (!ctx || !h || !h[0] || this.active > 6) return;
    const dx = x - this.listener.x, dz = z - this.listener.z;
    const d = Math.hypot(dx, dz);
    if (d > 120) return;
    const vol = Math.min(0.5, 7 / (d + 6)) * 0.5;
    // Pan: the listener's left is (fz, -fx) in our x-west frame.
    const side = d > 0.1 ? (dx * this.listener.fz - dz * this.listener.fx) / d : 0;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, -side));
    const g = ctx.createGain();
    g.gain.value = 0;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 6000 - Math.min(4500, d * 50);
    g.connect(filt).connect(pan).connect(this.out);
    const oscs = [h[0], h[1]].map((f) => {
      const o = ctx.createOscillator();
      o.type = kind === 'cyclerick' ? 'sine' : 'square';
      o.frequency.value = f * (0.97 + Math.random() * 0.06);
      o.connect(g);
      return o;
    });
    const t0 = ctx.currentTime + Math.random() * 0.05;
    let t = t0;
    for (let i = 0; i < taps; i++) {
      const len = h[2] * (i === taps - 1 ? 1.6 : 1);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.setValueAtTime(vol, t + len);
      g.gain.linearRampToValueAtTime(0, t + len + 0.03);
      t += len + 0.09;
    }
    for (const o of oscs) {
      o.start(t0);
      o.stop(t + 0.1);
    }
    this.active++;
    oscs[0].onended = () => {
      this.active--;
      pan.disconnect();
    };
  }
}
