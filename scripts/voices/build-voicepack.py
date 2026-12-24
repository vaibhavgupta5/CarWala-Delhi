"""
Builds the optional "HD voices" download (public/voicepack/): every NPC bark re-recorded with
Piper (offline neural TTS, the same Indian Hindi voices as the built-in clips: Pratham, male,
and Priyamvada, female; CC BY-NC-SA 4.0, non-commercial) as six character voices with two
takes each, so a crowd doesn't sound like the same two people:

  m/uncle   heavier and slower, a little lower       f/aunty  slower, a little lower
  m/driver  the plain street voice                    f/didi   brisk, a touch brighter
  m/young   quicker and higher (college boys)         f/kid    small and high (Chhotu)

Each character has its own Piper timing and expressiveness (length_scale, noise_scale,
noise_w_scale), so the delivery itself differs, not only the pitch; pitch moves at most a few
semitones with the formants kept (a child's voice shifts them too), so voices stay natural
Indian voices rather than chipmunks. The metro announcer is re-recorded too, wider-band.

Clips are 48 kHz Opus (~40 kb/s VBR, mono) instead of the built-in 22 kHz 40 kb/s MP3, joined
into a few chunk files with a manifest (sizes, SHA-256, clip offsets) that the game's
downloader (src/audio/VoicePack.ts) fetches, verifies and stores in the browser.

Usage: python scripts/voices/build-voicepack.py <dir with hi_IN-*-medium.onnx> [work dir] [--seed] [--pack-only]
  --seed  start from the clips of the pack in public/voicepack (only new lines are rendered)
Needs `pip install piper-tts` and ffmpeg with librubberband and libopus.
"""
import hashlib, io, json, os, re, subprocess, sys, wave
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
MODELS = Path(ARGS[0])
WORK = Path(ARGS[1] if len(ARGS) > 1 else ROOT / '.voicepack-work')
OUT = ROOT / 'public/voicepack'
# Bump when the clips change, so installed packs update (src/audio/VoicePack.ts).
VERSION = 2
CHUNK = 2 * 1024 * 1024

# Same line table as build-voices.py (scripts/voices/lines.py): every line in Devanagari, plus
# the women's forms of lines, which only the female characters record.
sys.path.insert(0, str(ROOT / 'scripts/voices'))
from lines import FEMININE, LINES

DEVA = sorted(set(LINES.values()))
DEVA_F = sorted(set(LINES.values()) | set(FEMININE.values()))

MODEL = {'m': 'hi_IN-pratham-medium.onnx', 'f': 'hi_IN-priyamvada-medium.onnx'}
# character: (gender, length_scale, noise_scale, noise_w_scale, semitones, formant)
CAST = {
    'm/uncle': ('m', 0.96, 0.62, 0.75, -2.0, 'preserved'),
    'm/driver': ('m', 0.88, 0.72, 0.85, 0.0, 'preserved'),
    'm/young': ('m', 0.82, 0.8, 0.95, 1.5, 'preserved'),
    'f/aunty': ('f', 0.93, 0.62, 0.75, -1.5, 'preserved'),
    'f/didi': ('f', 0.84, 0.75, 0.9, 0.8, 'preserved'),
    'f/kid': ('f', 0.8, 0.8, 0.95, 3.0, 'shifted'),
}
TAKES = int(os.environ.get('TAKES', '1'))

# Metro announcer (same lines as build-metro.py), calm and measured.
metro_src = (ROOT / 'scripts/voices/build-metro.py').read_text()
STATIONS = eval(metro_src[metro_src.index('STATIONS = {') + 11: metro_src.index('}\n', metro_src.index('STATIONS = {')) + 1])
METRO_LINES = eval(metro_src[metro_src.index('LINES = {') + 8: metro_src.index('}\n', metro_src.index('LINES = {')) + 1])


def slug(name: str) -> str:
    name = re.sub(r'\s*\(.*?\)\s*', ' ', name).strip()
    return re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')


VOICE_FX = ('silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,'
            'aresample=48000:resampler=soxr,{pitch}highpass=f=70,equalizer=f=220:t=q:w=1:g=1.5,equalizer=f=3200:t=q:w=1.2:g=2,'
            'deesser=i=0.35,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120:makeup=2,'
            'apad=pad_dur=0.06,loudnorm=I=-16:TP=-1.5:LRA=9,aresample=48000:resampler=soxr')
METRO_FX = ('silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,'
            'aresample=48000:resampler=soxr,highpass=f=160,lowpass=f=7500,equalizer=f=2500:t=q:w=1:g=2,'
            'aecho=0.88:0.45:41|83:0.18|0.09,acompressor=threshold=-22dB:ratio=2:attack=10:release=200:makeup=2,'
            'loudnorm=I=-17:TP=-1.5,aresample=48000:resampler=soxr')

_voices = {}


def voice(g):
    from piper import PiperVoice
    if g not in _voices:
        _voices[g] = PiperVoice.load(str(MODELS / MODEL[g]))
    return _voices[g]


def render(job):
    key, g, text, cfg, fx, kbps = job
    out = WORK / f'{key}.ogg'
    if out.exists():
        return key
    from piper import SynthesisConfig
    out.parent.mkdir(parents=True, exist_ok=True)
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        voice(g).synthesize_wav(text, w, syn_config=SynthesisConfig(**cfg))
    tmp = out.with_suffix('.tmp.ogg')
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'wav', '-i', 'pipe:0', '-af', fx, '-ac', '1', '-ar', '48000',
                    '-c:a', 'libopus', '-b:a', f'{kbps}k', '-vbr', 'on', '-application', 'audio', '-map_metadata', '-1', str(tmp)],
                   input=buf.getvalue(), check=True)
    tmp.rename(out)
    return key


def jobs():
    for name, (g, ls, ns, nw, st, formant) in CAST.items():
        pitch = '' if st == 0 else f'rubberband=pitch={2 ** (st / 12):.5f}:formant={formant}:pitchq=quality:transients=smooth:detector=soft,'
        for take in range(TAKES):
            # The second take is read a touch differently (Piper's noise draws differ every run too).
            cfg = dict(length_scale=ls * (1 + 0.04 * take), noise_scale=ns + 0.05 * take, noise_w_scale=nw, volume=1.0)
            for deva in DEVA_F if g == 'f' else DEVA:
                cid = hashlib.sha1(deva.encode()).hexdigest()[:10]
                yield (f'{name}/{take}/{cid}', g, deva, cfg, VOICE_FX.format(pitch=pitch), 40)
    cfg = dict(length_scale=1.05, noise_scale=0.45, noise_w_scale=0.6, volume=1.0)
    for station, names in STATIONS.items():
        for (lang, side), text in METRO_LINES.items():
            yield (f'metro/{slug(station)}-{lang}-{side}', 'f', text.format(name=names[0 if lang == 'hi' else 1]), cfg, METRO_FX, 48)


def pack():
    keys = sorted(str(p.relative_to(WORK))[:-4] for p in WORK.rglob('*.ogg') if not p.name.endswith('.tmp.ogg'))
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob('*.bin'):
        old.unlink()
    chunks, clips, cur, n = [], {}, bytearray(), 0

    def flush():
        nonlocal cur
        if not cur:
            return
        name = f'hd-voices-{VERSION}-{len(chunks)}.bin'
        (OUT / name).write_bytes(cur)
        chunks.append({'file': name, 'size': len(cur), 'sha256': hashlib.sha256(cur).hexdigest()})
        cur = bytearray()

    for k in keys:
        data = (WORK / f'{k}.ogg').read_bytes()
        if len(cur) + len(data) > CHUNK:
            flush()
        clips[k] = [len(chunks), len(cur), len(data)]
        cur += data
    flush()
    manifest = {
        'id': 'hd-voices', 'version': VERSION, 'format': 'ogg/opus 48 kHz mono',
        'title': 'HD voices',
        'about': 'Six street voices (uncle, driver, young guy, aunty, didi, kid) in wider-band 48 kHz audio; a clearer metro announcer.',
        'license': 'Piper voices hi_IN pratham / priyamvada (CC BY-NC-SA 4.0)',
        'size': sum(c['size'] for c in chunks), 'chunks': chunks,
        'cast': {k: {'gender': v[0], 'semitones': v[4], 'takes': TAKES} for k, v in CAST.items()},
        'clips': clips,
    }
    (OUT / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')))
    print(len(clips), 'clips in', len(chunks), 'chunks,', round(manifest['size'] / 1e6, 1), 'MB')


def seed():
    """Unpacks the clips of the pack now in public/voicepack into the work dir, so a rebuild
    renders only lines that are new (the existing recordings stay byte for byte)."""
    man = json.loads((OUT / 'manifest.json').read_text())
    chunks = [(OUT / c['file']).read_bytes() for c in man['chunks']]
    n = 0
    for k, (ci, off, ln) in man['clips'].items():
        out = WORK / f'{k}.ogg'
        if not out.exists():
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(chunks[ci][off:off + ln])
            n += 1
    print('seeded', n, 'clips from pack version', man['version'])


if __name__ == '__main__':
    WORK.mkdir(parents=True, exist_ok=True)
    if '--seed' in sys.argv:
        seed()
    if '--pack-only' not in sys.argv:
        todo = list(jobs())
        print(len(todo), 'clips to render')
        # Each worker holds both voice models (~0.25 GB each).
        with Pool(int(os.environ.get('JOBS', '4'))) as p:
            for i, _ in enumerate(p.imap_unordered(render, todo, chunksize=8)):
                if i % 100 == 0:
                    print(i, flush=True)
    pack()
