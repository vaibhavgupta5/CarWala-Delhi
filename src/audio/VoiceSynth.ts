import { noiseBuffer } from './CarAudio';

/** How a character sounds. */
export interface VoiceProfile {
  /** Base pitch, Hz (men ~95–130, women ~190–240, kids ~280+). */
  f0: number;
  /** Formant scale: 1 adult male, ~1.17 female, ~1.3 child. */
  formant: number;
  /** Speaking rate multiplier. */
  rate: number;
  /** 0..1 gravel/breathiness. */
  rough: number;
  gender: 'm' | 'f';
}

/** Vowel formants F1, F2, F3 (adult male), Hz. */
const VOWELS: Record<string, [number, number, number]> = {
  a: [730, 1090, 2440],
  e: [530, 1840, 2480],
  i: [300, 2250, 2900],
  o: [570, 840, 2410],
  u: [320, 870, 2240],
  y: [300, 2100, 2800],
};
const FRICATIVE: Record<string, number> = { s: 5600, z: 5000, f: 7000, h: 1400, c: 3200, j: 2800, x: 3000 };
const PLOSIVE = new Set(['p', 'b', 't', 'd', 'k', 'g', 'q']);

interface Syl {
  onset: string;
  vowel: string;
  coda: string;
  /** Word emphasis: 1 normal, >1 shouted. */
  stress: number;
  /** Pause after this syllable, s (word gap, comma, sentence end). */
  pause: number;
  rise: boolean;
}

/** Splits Hinglish text into rough syllables with prosody marks. */
function syllables(text: string): Syl[] {
  const out: Syl[] = [];
  const words = text.toLowerCase().match(/[a-z]+|[!?.,]/g) ?? [];
  let excite = 1;
  for (let w = 0; w < words.length; w++) {
    const word = words[w];
    if (/[!?.,]/.test(word)) {
      const last = out[out.length - 1];
      if (!last) continue;
      if (word === ',') last.pause += 0.12;
      else last.pause += 0.2;
      if (word === '?') last.rise = true;
      if (word === '!') {
        // Shout the last word or two.
        for (let k = Math.max(0, out.length - 3); k < out.length; k++) out[k].stress = Math.max(out[k].stress, 1.25);
        excite = 1.1;
      }
      continue;
    }
    const parts = word.match(/[^aeiouy]*[aeiouy]+|[^aeiouy]+$/g) ?? [word];
    parts.forEach((p, i) => {
      const m = p.match(/^([^aeiouy]*)([aeiouy]*)$/)!;
      if (!m[2] && out.length) {
        out[out.length - 1].coda += m[1];
        return;
      }
      out.push({ onset: m[1], vowel: m[2] || 'a', coda: '', stress: excite, pause: i === parts.length - 1 ? 0.045 : 0, rise: false });
    });
  }
  return out;
}

/**
 * Speaks `text` as a formant-synthesised voice: a glottal pulse train shaped
 * by three resonant filters that glide between vowel targets, noise bursts
 * for consonants, and a pitch contour that falls through the sentence, rises
 * on questions and jumps on shouted words. Sounds like an animated voice
 * speaking the line's rhythm (subtitles carry the words); returns the
 * duration in seconds.
 */
export function speakSynth(ctx: AudioContext, dest: AudioNode, text: string, v: VoiceProfile, gain = 1): number {
  const syl = syllables(text);
  if (!syl.length) return 0;
  const t0 = ctx.currentTime + 0.02;
  const rate = v.rate * (0.95 + Math.random() * 0.1);

  // Voice source: sawtooth (+ a detuned twin for gravel), with vibrato.
  const src = ctx.createOscillator();
  src.type = 'sawtooth';
  const src2 = ctx.createOscillator();
  src2.type = 'sawtooth';
  const vib = ctx.createOscillator();
  vib.frequency.value = 5 + Math.random() * 1.5;
  const vibGain = ctx.createGain();
  vibGain.gain.value = v.f0 * 0.018;
  vib.connect(vibGain);
  vibGain.connect(src.frequency);
  vibGain.connect(src2.frequency);
  const voiced = ctx.createGain();
  voiced.gain.value = 0;
  const twin = ctx.createGain();
  twin.gain.value = 0.25 + v.rough * 0.6;
  src.connect(voiced);
  src2.connect(twin).connect(voiced);
  // Breath noise mixed into the voice.
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer(ctx, 2);
  noise.loop = true;
  const breath = ctx.createGain();
  breath.gain.value = 0;
  noise.connect(breath);

  const formants = [0, 1, 2].map((i) => {
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = [7, 9, 11][i];
    const g = ctx.createGain();
    g.gain.value = [1, 0.7, 0.32][i];
    voiced.connect(f);
    breath.connect(f);
    f.connect(g);
    return { f, g };
  });
  const mix = ctx.createGain();
  for (const { g } of formants) g.connect(mix);
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 3800 * v.formant;
  const out = ctx.createGain();
  out.gain.value = gain * 2.2;
  mix.connect(tone).connect(out).connect(dest);

  // Consonant hiss path.
  const hiss = ctx.createGain();
  hiss.gain.value = 0;
  const hissBp = ctx.createBiquadFilter();
  hissBp.type = 'bandpass';
  hissBp.Q.value = 2.5;
  noise.connect(hissBp).connect(hiss).connect(out);

  let t = t0;
  const n = syl.length;
  syl.forEach((s, i) => {
    const progress = i / Math.max(1, n - 1);
    // Declination: start high, drift down; shouted words jump up.
    let f0 = v.f0 * (1.12 - 0.22 * progress) * s.stress * (0.96 + Math.random() * 0.08);
    // Consonant onset.
    let on = 0;
    for (const ch of s.onset) {
      const fr = FRICATIVE[ch] ?? (ch === 'c' ? 3200 : 0);
      if (fr || PLOSIVE.has(ch)) {
        const len = (fr ? 0.06 : 0.025) / rate;
        hissBp.frequency.setValueAtTime(fr || 1800 + Math.random() * 1200, t + on);
        hiss.gain.setValueAtTime(0, t + on);
        hiss.gain.linearRampToValueAtTime((fr ? 0.22 : 0.35) * s.stress, t + on + 0.006);
        hiss.gain.linearRampToValueAtTime(0, t + on + len);
        voiced.gain.setTargetAtTime(PLOSIVE.has(ch) && 'bdg'.includes(ch) ? 0.15 : 0, t + on, 0.008);
        on += len;
      } else {
        // Nasals and liquids: voiced, with low closed formants.
        const len = 0.04 / rate;
        formants[0].f.frequency.setTargetAtTime(280 * v.formant, t + on, 0.01);
        formants[1].f.frequency.setTargetAtTime((ch === 'r' ? 1300 : ch === 'l' ? 1100 : 1000) * v.formant, t + on, 0.01);
        voiced.gain.setTargetAtTime(0.35 * s.stress, t + on, 0.01);
        on += len;
      }
    }
    // Vowel nucleus: glide formants to the target.
    const vk = VOWELS[s.vowel[0]] ?? VOWELS.a;
    const vt = t + on;
    const vlen = (0.07 + 0.045 * s.vowel.length) / rate + (s.coda ? 0.02 : 0);
    formants.forEach(({ f }, k) => f.frequency.setTargetAtTime(vk[k] * v.formant * (k === 0 ? 0.9 + 0.2 * (s.stress - 1) : 1), vt, 0.018));
    src.frequency.setTargetAtTime(f0, vt, 0.03);
    src2.frequency.setTargetAtTime(f0 * (1.006 + v.rough * 0.012), vt, 0.03);
    voiced.gain.setTargetAtTime(0.6 * s.stress, vt, 0.012);
    breath.gain.setTargetAtTime(0.08 + v.rough * 0.25, vt, 0.02);
    if (s.rise) {
      f0 *= 1.35;
      src.frequency.setTargetAtTime(f0, vt + vlen * 0.4, 0.05);
    }
    let end = vt + vlen;
    // Coda consonant: a short hiss or a closure.
    if (s.coda) {
      const ch = s.coda[0];
      const fr = FRICATIVE[ch];
      if (fr) {
        hissBp.frequency.setValueAtTime(fr, end);
        hiss.gain.setValueAtTime(0, end);
        hiss.gain.linearRampToValueAtTime(0.18, end + 0.006);
        hiss.gain.linearRampToValueAtTime(0, end + 0.05 / rate);
      }
      voiced.gain.setTargetAtTime(0.05, end, 0.01);
      end += 0.04 / rate;
    }
    if (s.pause > 0) {
      voiced.gain.setTargetAtTime(0, end, 0.015);
      breath.gain.setTargetAtTime(0, end, 0.02);
      end += s.pause / rate;
    }
    t = end;
  });
  voiced.gain.setTargetAtTime(0, t, 0.02);
  breath.gain.setTargetAtTime(0, t, 0.02);
  const stop = t + 0.2;
  for (const s of [src, src2, vib, noise]) {
    s.start(t0);
    s.stop(stop);
  }
  src.onended = () => out.disconnect();
  return stop - t0;
}
