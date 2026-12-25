import '../ui/resources.css';

/**
 * The title-screen music: "The Last Laugh" by AberrantRealities, from Pixabay
 * (pixabay.com/music/alternative-hip-hop-the-last-laugh-1415-remastered-494949/), free to use in
 * games under the Pixabay Content License, no credit required. Re-encoded to 128 kb/s MP3 and
 * loudness-matched (-16 LUFS) as public/audio/menu-theme.mp3.
 *
 * `MenuMusic` plays it on the splash and the title screens, fades it in on the first gesture,
 * ducks it under game sounds and closes its AudioContext when driving starts, so nothing runs
 * while you drive.
 */

const TRACK_URL = `${import.meta.env.BASE_URL}audio/menu-theme.mp3`;
let trackData: Promise<ArrayBuffer | null> | null = null;

let letGo = () => {};
/** The track is as big as the city's roads: it waits until those and the cars are in. */
const cityIn = new Promise<void>((r) => (letGo = r));

/** The track's bytes, fetched once (decoded per context, since each context is closed after use). */
function trackBytes() {
  trackData ??= cityIn
    .then(() => fetch(TRACK_URL))
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .catch(() => null);
  return trackData;
}

/** Loops the menu track into `dest`; same shape the scheduler expects (playing, stop). */
export class Track {
  private src: AudioBufferSourceNode | null = null;
  private stopped = false;

  constructor(readonly ctx: BaseAudioContext, private dest: AudioNode, start = ctx.currentTime + 0.1) {
    void trackBytes().then(async (bytes) => {
      if (!bytes || this.stopped) return;
      // decodeAudioData detaches its input: give it a copy so the next context can decode again.
      const buf = await this.ctx.decodeAudioData(bytes.slice(0)).catch(() => null);
      if (!buf || this.stopped) return;
      const s = this.ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.connect(this.dest);
      s.start(Math.max(start, this.ctx.currentTime + 0.02));
      this.src = s;
    });
  }

  /** Sources currently playing (0 or 1). */
  get playing() {
    return this.src ? 1 : 0;
  }

  /** Nothing to schedule ahead: the buffer source loops by itself. */
  scheduleUntil(_until: number) {}

  stop() {
    this.stopped = true;
    try {
      this.src?.stop();
    } catch {
      /* never started */
    }
    this.src?.disconnect();
    this.src = null;
  }
}

/** Fetches the track once the city's files are in, so it can start the moment sound is allowed. */
export function preloadMenuTrack() {
  letGo();
  void trackBytes();
}

export interface MusicHost {
  /** Master volume × music volume, 0..1 (read live, so settings apply at once). */
  level: () => number;
}

/**
 * Plays the menu track while the splash or the title menus are up. Its own AudioContext, so it can
 * start before the game's sound does and be closed outright when driving starts.
 */
export class MenuMusic {
  private ctx: AudioContext | null = null;
  private track: Track | null = null;
  private gain: GainNode | null = null;
  private duckGain: GainNode | null = null;
  private timer = 0;
  private closing = 0;
  private want = true;
  private hint: HTMLElement | null = null;
  private lastLevel = -1;
  /** Game sounds to duck under: an analyser on the game's mix, read by the scheduler. */
  private probe: { node: AnalyserNode; src: AudioNode; buf: Float32Array<ArrayBuffer>; base: number } | null = null;
  gameMix: (() => AudioNode | null) | null = null;
  /** Fired with true while the music plays, false once it has fully stopped. */
  onState: (playing: boolean) => void = () => {};

  constructor(public host: MusicHost) {
    const go = () => this.gesture();
    addEventListener('pointerdown', go, true);
    addEventListener('keydown', go, true);
    addEventListener('touchend', go, true);
    // Quiet while another tab is in front.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.ctx?.suspend().catch(() => {});
      else if (this.want) void this.ctx?.resume().catch(() => {});
    });
  }

  get running() {
    return !!this.ctx && this.ctx.state === 'running' && !!this.track;
  }

  /** Nodes currently playing (0 when stopped). */
  get activeSources() {
    return this.track?.playing ?? 0;
  }

  get contextState() {
    return this.ctx?.state ?? 'none';
  }

  /** Shows "♪ tap for sound" on the splash if the browser holds audio until a gesture. */
  attachSplash(el: HTMLElement) {
    this.tryStart();
    setTimeout(() => {
      if (this.running || !this.want || !el.isConnected) return;
      const b = document.createElement('button');
      b.className = 'music-hint';
      b.type = 'button';
      this.hint = b;
      this.hint.innerHTML = '<span aria-hidden="true">♪</span> Tap for sound';
      el.append(this.hint);
    }, 350);
  }

  /** Play (title and menu screens) or fade out and stop (driving, pause). */
  setWanted(on: boolean) {
    if (on === this.want) return;
    this.want = on;
    if (on) this.tryStart();
    else this.fadeOut();
  }

  /** Dip under a game sound (horn preview, a click, a crash) for `seconds`. */
  duck(seconds = 0.6, depth = 0.4) {
    const ctx = this.ctx, g = this.duckGain;
    if (!ctx || !g) return;
    const t = ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setTargetAtTime(depth, t, 0.04);
    g.gain.setTargetAtTime(1, t + seconds, 0.35);
  }

  private gesture() {
    if (this.want && !this.running) this.tryStart();
  }

  private tryStart() {
    if (!this.want) return;
    if (this.closing) {
      clearTimeout(this.closing);
      this.closing = 0;
    }
    if (this.ctx && this.track) {
      void this.ctx.resume().catch(() => {});
      this.fadeIn();
      return;
    }
    let ctx: AudioContext;
    try {
      ctx = this.ctx ?? new AudioContext({ latencyHint: 'playback' });
    } catch {
      return;
    }
    this.ctx = ctx;
    if (ctx.state !== 'running') {
      // Not allowed yet: wait for a gesture (resume() then succeeds), don't build anything.
      void ctx
        .resume()
        .then(() => this.want && ctx === this.ctx && this.build())
        .catch(() => {}); // closed meanwhile (driving started): nothing to do
      return;
    }
    this.build();
  }

  private build() {
    const ctx = this.ctx;
    if (!ctx || this.track || ctx.state !== 'running') return;
    this.hint?.remove();
    this.hint = null;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.duckGain = ctx.createGain();
    this.duckGain.connect(this.gain).connect(ctx.destination);
    this.track = new Track(ctx, this.duckGain, ctx.currentTime + 0.15);
    this.lastLevel = -1;
    this.fadeIn();
    this.timer = window.setInterval(() => this.tick(), 50);
    this.tick();
    this.onState(true);
  }

  private fadeIn() {
    const ctx = this.ctx, g = this.gain;
    if (!ctx || !g) return;
    const t = ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.linearRampToValueAtTime(this.host.level(), t + 2.5);
    this.lastLevel = this.host.level();
  }

  private fadeOut() {
    const ctx = this.ctx;
    if (!ctx) return;
    this.hint?.remove();
    this.hint = null;
    if (this.gain && ctx.state === 'running') {
      const t = ctx.currentTime;
      this.gain.gain.cancelScheduledValues(t);
      this.gain.gain.setValueAtTime(this.gain.gain.value, t);
      this.gain.gain.linearRampToValueAtTime(0, t + 1.2);
    }
    clearTimeout(this.closing);
    this.closing = window.setTimeout(() => this.shutdown(), this.track ? 1300 : 0);
  }

  /** Everything off: scheduler, sources, probe, and the context itself. */
  private shutdown() {
    this.closing = 0;
    clearInterval(this.timer);
    this.timer = 0;
    this.track?.stop();
    this.track = null;
    this.gain = this.duckGain = null;
    this.dropProbe();
    const ctx = this.ctx;
    this.ctx = null;
    void ctx?.close().catch(() => {});
    this.onState(false);
  }

  private tick() {
    const ctx = this.ctx;
    if (!ctx || !this.track || ctx.state !== 'running') return;
    this.track.scheduleUntil(ctx.currentTime + 0.25);
    const lv = this.host.level();
    if (Math.abs(lv - this.lastLevel) > 0.005 && this.gain && !this.closing) {
      this.gain.gain.setTargetAtTime(lv, ctx.currentTime, 0.15);
      this.lastLevel = lv;
    }
    this.listen();
  }

  /** Ducks when the game's own mix jumps above its running level (a horn, a click, a crash). */
  private listen() {
    const mix = this.gameMix?.() ?? null;
    if (!mix) return;
    if (!this.probe || this.probe.src !== mix) {
      this.dropProbe();
      const node = mix.context.createAnalyser();
      node.fftSize = 512;
      mix.connect(node);
      this.probe = { node, src: mix, buf: new Float32Array(new ArrayBuffer(512 * 4)), base: 0 };
    }
    const p = this.probe;
    p.node.getFloatTimeDomainData(p.buf);
    let s = 0;
    for (let i = 0; i < p.buf.length; i++) s += p.buf[i] * p.buf[i];
    const rms = Math.sqrt(s / p.buf.length);
    if (rms > p.base * 2 + 0.02) this.duck(0.5, 0.45);
    p.base += (rms - p.base) * (rms > p.base ? 0.02 : 0.1);
  }

  private dropProbe() {
    if (!this.probe) return;
    try {
      this.probe.src.disconnect(this.probe.node);
    } catch {
      /* already gone */
    }
    this.probe = null;
  }
}

/**
 * Plays the menu track on the title screen and the screens opened from it (events, settings, the
 * garage), and stops it for driving and the pause menu. Watches the menu's screen attribute
 * instead of running every frame.
 */
export function bindMenuMusic(
  music: MenuMusic,
  game: { audio: { ctx: AudioContext | null; master: GainNode }; save: { data: { settings: { volume: number; music: number } } } },
  menu: { el: HTMLElement },
  garage: { el: HTMLElement; readonly open: boolean },
) {
  music.host.level = () => {
    const s = game.save.data.settings;
    return Math.max(0, Math.min(1, (s.volume ?? 0.8) * (s.music ?? 0.5)));
  };
  music.gameMix = () => (game.audio.ctx ? game.audio.master : null);
  let root: 'title' | 'pause' | null = 'title';
  const check = () => {
    const s = menu.el.dataset.screen || null;
    if (s === 'title') root = 'title';
    else if (s === 'pause') root = 'pause';
    else if (!s && !garage.open) root = null;
    music.setWanted(root === 'title');
  };
  const mo = new MutationObserver(check);
  mo.observe(menu.el, { attributes: true, attributeFilter: ['data-screen', 'class'] });
  mo.observe(garage.el, { attributes: true, attributeFilter: ['class'] });
  check();
}
