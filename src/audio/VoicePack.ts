/**
 * The optional "HD voices" download, offered on the title screen like a console game's extra
 * resources: six street characters instead of two voices, wider-band audio and a new metro
 * announcer (built by scripts/voices/build-voicepack.py into public/voicepack/). The built-in
 * clips stay the default; once the pack is installed, barks and the metro play its clips.
 *
 * The pack is a manifest plus ~2 MB chunk files. Chunks download one at a time into Cache
 * Storage, with the bytes so far saved every half megabyte, so pause, a closed tab or a reload
 * picks up where it stopped (an HTTP Range request for the rest of the chunk). Each chunk is
 * checked against its SHA-256; then the clips are split out into their own cache entries and the
 * chunks dropped, so the pack takes its size once.
 */

export interface PackManifest {
  id: string;
  version: number;
  size: number;
  about: string;
  license: string;
  chunks: { file: string; size: number; sha256: string }[];
  cast: Record<string, { gender: 'm' | 'f'; semitones: number; takes: number }>;
  /** Clip key -> [chunk, byte offset, length]. */
  clips: Record<string, [number, number, number]>;
}

export type PackState = 'none' | 'checking' | 'downloading' | 'paused' | 'installing' | 'installed' | 'error';

const CACHE = 'carwala-voicepack';
const STORE_KEY = 'carwala.voicepack';
const SAVE_EVERY = 512 * 1024;
const BASE = `${import.meta.env.BASE_URL}voicepack/`;

interface Record_ {
  /** What the player last asked for: keep downloading after a reload, or stay paused. */
  intent?: 'download' | 'pause';
  installed?: number;
  /** "Later" on the title card: hidden until this time (ms). */
  laterUntil?: number;
}

/**
 * Which recorded character fits a bark: the bark's playback rate comes from the speaker's pitch
 * and pace (src/city/Barks.ts), so low rates are uncles and aunties, high ones the young and kids.
 * Returns the character and the playback rate left over (kept within a few percent).
 */
function castFor(gender: 'm' | 'f', rate: number): [string, number] {
  const table: [string, number, number][] =
    gender === 'm' ? [['m/uncle', 0, 0.93], ['m/driver', 0.96, 1.0], ['m/young', 1.04, 1.07]] : [['f/aunty', 0, 0.97], ['f/didi', 0.985, 1.03], ['f/kid', 1.1, 1.18]];
  let pick = table[0];
  for (const row of table) if (rate >= row[1]) pick = row;
  return [pick[0], Math.max(0.97, Math.min(1.03, rate / pick[2]))];
}

export class VoicePack {
  state: PackState = 'none';
  manifest: PackManifest | null = null;
  /** Bytes downloaded (or the whole pack once installed). */
  done = 0;
  /** Bytes per second, smoothed. */
  speed = 0;
  /** 0..1 while installing. */
  installProgress = 0;
  error = '';
  private rec: Record_ = {};
  private abort: AbortController | null = null;
  private listeners = new Set<() => void>();
  private keys = new Set<string>();
  private urls = new Map<string, Promise<string | null>>();
  private ready: Promise<void>;
  private lastEmit = 0;

  constructor() {
    try {
      this.rec = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Record_;
    } catch {
      this.rec = {};
    }
    this.ready = this.init();
  }

  get size() {
    return this.manifest?.size ?? 0;
  }

  get installed() {
    return this.state === 'installed';
  }

  /** Whether the title card should show: not installed, and not put off with "Later". */
  get offer() {
    if (!('caches' in window) || !this.manifest) return false;
    if (this.state === 'installed') return false;
    if (this.state === 'downloading' || this.state === 'paused' || this.state === 'installing' || this.state === 'error') return true;
    return !(this.rec.laterUntil && Date.now() < this.rec.laterUntil);
  }

  /** "Later": off the title screen for three days (Settings → Save data still has it). */
  later() {
    this.rec.laterUntil = Date.now() + 3 * 864e5;
    this.persist();
    this.emit(true);
  }

  on(f: () => void) {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  private emit(force = false) {
    const now = performance.now();
    if (!force && now - this.lastEmit < 120) return;
    this.lastEmit = now;
    for (const f of this.listeners) f();
  }

  private persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.rec));
    } catch {
      /* private mode */
    }
  }

  private set(s: PackState) {
    this.state = s;
    this.emit(true);
  }

  private async init() {
    if (!('caches' in window)) return;
    this.state = 'checking';
    try {
      const cache = await caches.open(CACHE);
      // An installed pack carries its own manifest; otherwise ask the server what's on offer.
      const local = await cache.match(`${BASE}manifest.json`);
      if (this.rec.installed && local) {
        this.manifest = (await local.json()) as PackManifest;
        this.keys = new Set(Object.keys(this.manifest.clips));
        this.done = this.manifest.size;
        if (this.manifest.version === this.rec.installed && (await cache.match(this.clipUrl(Object.keys(this.manifest.clips)[0])))) {
          this.set('installed');
          void this.checkUpdate();
          return;
        }
      }
      const r = await fetch(`${BASE}manifest.json`, { cache: 'no-cache' });
      if (!r.ok) throw new Error(`manifest ${r.status}`);
      const m = (await r.json()) as PackManifest;
      // A newer pack than the one installed: start over.
      if (this.manifest && this.manifest.version !== m.version) await this.wipe();
      this.manifest = m;
      this.keys = new Set(Object.keys(m.clips));
      this.done = await this.bytesSoFar(cache);
      if (this.done > 0 || this.rec.intent) {
        this.state = 'paused';
        if (this.rec.intent === 'download') void this.download();
        else this.emit(true);
      } else this.set('none');
    } catch {
      // No pack on this server (or offline): nothing to offer.
      this.manifest = null;
      this.set('none');
    }
  }

  /**
   * A newer pack on the server than the one installed (new lines recorded): the player chose HD
   * voices, so it is fetched again in the background, with the same resume and checks as the first
   * download. The built-in voices play meanwhile. Offline, the installed pack stays.
   */
  private async checkUpdate() {
    try {
      const r = await fetch(`${BASE}manifest.json`, { cache: 'no-cache' });
      if (!r.ok) return;
      const m = (await r.json()) as PackManifest;
      if (!this.manifest || m.version === this.manifest.version || this.state !== 'installed') return;
      await this.wipe();
      this.manifest = m;
      this.keys = new Set(Object.keys(m.clips));
      this.state = 'paused';
      void this.download();
    } catch {
      /* offline: keep the installed pack */
    }
  }

  private chunkUrl(i: number) {
    return `${BASE}${this.manifest!.chunks[i].file}`;
  }

  private clipUrl(key: string) {
    return `${BASE}c/${key}.ogg`;
  }

  private async bytesSoFar(cache: Cache) {
    let n = 0;
    for (let i = 0; i < this.manifest!.chunks.length; i++) {
      const full = await cache.match(this.chunkUrl(i));
      if (full) n += this.manifest!.chunks[i].size;
      else {
        const part = await cache.match(`${this.chunkUrl(i)}?partial`);
        if (part) n += Number(part.headers.get('x-bytes') ?? 0);
      }
    }
    return n;
  }

  /** Starts or resumes the download (and installs once every chunk is in). */
  async download() {
    await this.ready.catch(() => {});
    const m = this.manifest;
    if (!m || this.state === 'downloading' || this.state === 'installing' || this.state === 'installed') return;
    this.rec.intent = 'download';
    this.rec.laterUntil = undefined;
    this.persist();
    this.error = '';
    this.speed = 0;
    this.set('downloading');
    const ac = new AbortController();
    this.abort = ac;
    try {
      const cache = await caches.open(CACHE);
      for (let i = 0; i < m.chunks.length; i++) {
        if (await cache.match(this.chunkUrl(i))) continue;
        await this.fetchChunk(cache, i, ac.signal);
      }
      await this.install(cache);
    } catch (e) {
      if (ac.signal.aborted) return; // paused or cancelled: the caller set the state
      this.error = e instanceof Error ? e.message : String(e);
      this.set('error');
    } finally {
      if (this.abort === ac) this.abort = null;
    }
  }

  private async fetchChunk(cache: Cache, i: number, signal: AbortSignal) {
    const c = this.manifest!.chunks[i];
    const url = this.chunkUrl(i);
    const partKey = `${url}?partial`;
    const part = await cache.match(partKey);
    let have = part ? new Uint8Array(await part.arrayBuffer()) : new Uint8Array(0);
    if (have.length >= c.size) have = new Uint8Array(0);
    const res = await fetch(`${url}?v=${this.manifest!.version}`, { signal, cache: 'no-store', headers: have.length ? { Range: `bytes=${have.length}-` } : {} });
    if (res.status === 200 && have.length) {
      // The server sent the whole file: count the old bytes out again.
      this.done -= have.length;
      have = new Uint8Array(0);
    } else if (res.status !== 200 && res.status !== 206) throw new Error(`Server said ${res.status}`);
    if (!res.body) throw new Error('No data');
    const buf = new Uint8Array(c.size);
    buf.set(have);
    let n = have.length, saved = n;
    let winBytes = 0, winStart = performance.now();
    const savePartial = () => cache.put(partKey, new Response(buf.slice(0, n), { headers: { 'x-bytes': String(n) } }));
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (n + value.length > c.size) throw new Error('Chunk larger than expected');
        buf.set(value, n);
        n += value.length;
        this.done += value.length;
        winBytes += value.length;
        const now = performance.now();
        if (now - winStart > 400) {
          const inst = (winBytes * 1000) / (now - winStart);
          this.speed = this.speed ? this.speed * 0.6 + inst * 0.4 : inst;
          winBytes = 0;
          winStart = now;
        }
        if (n - saved >= SAVE_EVERY) {
          saved = n;
          void savePartial();
        }
        this.emit();
      }
    } catch (e) {
      // Paused (or the connection dropped): keep what arrived.
      if (n > saved && signal.reason !== 'cancel') await savePartial().catch(() => {});
      throw e;
    }
    if (n !== c.size) {
      await savePartial().catch(() => {});
      throw new Error('Download cut short');
    }
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), (b) => b.toString(16).padStart(2, '0')).join('');
    if (hash !== c.sha256) {
      await cache.delete(partKey);
      this.done -= n;
      throw new Error('Corrupt download, try again');
    }
    await cache.put(url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } }));
    await cache.delete(partKey);
  }

  /** Splits the clips out of the chunks into their own entries, then drops the chunks. */
  private async install(cache: Cache) {
    const m = this.manifest!;
    this.installProgress = 0;
    this.set('installing');
    const byChunk = new Map<number, [string, number, number][]>();
    for (const [k, [ci, off, len]] of Object.entries(m.clips)) {
      if (!byChunk.has(ci)) byChunk.set(ci, []);
      byChunk.get(ci)!.push([k, off, len]);
    }
    let doneClips = 0;
    const total = Object.keys(m.clips).length;
    for (let i = 0; i < m.chunks.length; i++) {
      const r = await cache.match(this.chunkUrl(i));
      if (!r) throw new Error('Missing chunk');
      const buf = new Uint8Array(await r.arrayBuffer());
      const list = byChunk.get(i) ?? [];
      // A few at a time: fast without flooding the cache.
      for (let j = 0; j < list.length; j += 24) {
        await Promise.all(list.slice(j, j + 24).map(([k, off, len]) => cache.put(this.clipUrl(k), new Response(buf.slice(off, off + len), { headers: { 'content-type': 'audio/ogg' } }))));
        doneClips += Math.min(24, list.length - j);
        this.installProgress = doneClips / total;
        this.emit();
      }
    }
    await cache.put(`${BASE}manifest.json`, new Response(JSON.stringify(m), { headers: { 'content-type': 'application/json' } }));
    for (let i = 0; i < m.chunks.length; i++) await cache.delete(this.chunkUrl(i));
    this.rec.installed = m.version;
    this.rec.intent = undefined;
    this.persist();
    this.done = m.size;
    this.set('installed');
  }

  pause() {
    if (this.state !== 'downloading') return;
    this.rec.intent = 'pause';
    this.persist();
    this.abort?.abort();
    this.speed = 0;
    this.set('paused');
  }

  /** Stops and throws away what was downloaded. */
  async cancel() {
    this.abort?.abort('cancel');
    await this.wipe();
    this.set('none');
  }

  /** Removes the installed pack (the built-in voices take over again). */
  async remove() {
    await this.cancel();
  }

  private async wipe() {
    this.rec.intent = undefined;
    this.rec.installed = undefined;
    this.persist();
    for (const p of this.urls.values()) void p.then((u) => u && URL.revokeObjectURL(u));
    this.urls.clear();
    await caches.delete(CACHE).catch(() => false);
    this.done = 0;
    this.speed = 0;
  }

  /**
   * The pack's version of a built-in clip URL (a bark in /voices/m|f/<id>.mp3, or a metro
   * announcement), as a playable URL and playback rate; null when the pack isn't installed or
   * has no such clip.
   */
  async resolve(url: string, rate: number): Promise<{ url: string; rate: number } | null> {
    if (this.state !== 'installed' || !this.manifest) return null;
    let key: string | null = null, r = rate;
    let mm = /\/voices\/([mf])\/([0-9a-f]+)\.mp3$/.exec(url);
    if (mm) {
      const [who, rest] = castFor(mm[1] as 'm' | 'f', rate);
      const takes = this.manifest.cast[who]?.takes ?? 1;
      key = `${who}/${Math.floor(Math.random() * takes)}/${mm[2]}`;
      r = rest;
    } else if ((mm = /\/voices\/metro\/([a-z0-9-]+)\.mp3$/.exec(url))) key = `metro/${mm[1]}`;
    if (!key || !this.keys.has(key)) return null;
    let p = this.urls.get(key);
    if (!p) {
      p = caches
        .open(CACHE)
        .then((c) => c.match(this.clipUrl(key!)))
        .then(async (res) => (res ? URL.createObjectURL(await res.blob()) : null))
        .catch(() => null);
      this.urls.set(key, p);
    }
    const u = await p;
    return u ? { url: u, rate: r } : null;
  }

  /**
   * Routes the city's recorded voices through the pack: barks (Barks.clipPlayer) and the metro
   * announcer both play through CityAudio.speakClip. Falls back to the built-in clip if a pack
   * clip won't play.
   */
  attach(city: { speakClip: (url: string, rate: number, x?: number, z?: number, volume?: number) => Promise<number> }) {
    const orig = city.speakClip.bind(city);
    city.speakClip = async (url, rate, x, z, volume) => {
      const hd = await this.resolve(url, rate).catch(() => null);
      if (hd) {
        this.lastPlayed = hd.url;
        // The pack's character voices sit ~1 dB under the built-in clips (loudness-matched per clip).
        const len = await orig(hd.url, hd.rate, x, z, (volume ?? 1) * 1.12);
        if (len > 0) return len;
      }
      this.lastPlayed = url;
      return orig(url, rate, x, z, volume);
    };
  }

  /** The last clip URL handed to the city (for checks). */
  lastPlayed = '';
}

export const voicePack = new VoicePack();

/** "12.3 MB" */
export const mb = (bytes: number) => `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB`;
