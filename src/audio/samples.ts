/**
 * Recorded sound effects (CC0, see public/audio/CREDITS.md), decoded once per
 * audio context. A clip that fails to load or decode resolves to null and the
 * caller keeps its synthesised stand-in.
 */
export type SampleName =
  | 'engine_loop' | 'skid_loop' | 'horn_loop' | 'street_loop'
  | 'crash_1' | 'crash_2' | 'crash_3' | 'backfire' | 'blowoff' | 'shift' | 'nitro';

const cache = new WeakMap<AudioContext, Map<SampleName, Promise<AudioBuffer | null>>>();

export function loadSample(ctx: AudioContext, name: SampleName): Promise<AudioBuffer | null> {
  let m = cache.get(ctx);
  if (!m) cache.set(ctx, (m = new Map()));
  let p = m.get(name);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}audio/${name}.ogg`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => ctx.decodeAudioData(b))
      .catch((e) => {
        console.warn(`audio: ${name} unavailable (${(e as Error).message}); using the synthesised sound`);
        return null;
      });
    m.set(name, p);
  }
  return p;
}

/** A looping source into a gain (starting silent). */
export function loopVoice(ctx: AudioContext, buf: AudioBuffer, out: AudioNode) {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  src.connect(gain).connect(out);
  src.start(0, Math.random() * buf.duration);
  return { src, gain };
}

/** Fire-and-forget one-shot. */
export function playOnce(ctx: AudioContext, buf: AudioBuffer | null, out: AudioNode, volume: number, rate = 1) {
  if (!buf || volume <= 0) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = ctx.createGain();
  g.gain.value = volume;
  src.connect(g).connect(out);
  src.onended = () => g.disconnect();
  src.start();
}
