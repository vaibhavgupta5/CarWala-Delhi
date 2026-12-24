"""
The bark lines both voice builders record, read from src/city/Barks.ts:

  LINES       Roman line -> Devanagari, every line in the HINDI table plus the MORE pairs
              (the Devanagari is what Piper reads, so it is phonemised as Hindi).
  FEMININE    Roman line -> Devanagari, the women's forms of those lines that differ from the
              man's wording ("main dekhti hoon", and "dikhati hai" to another woman), made with
              the same FEM_SPEAKER / FEM_LISTENER rules Barks.feminine() applies in the game.
              Only the female voices record these.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
_src = (ROOT / 'src/city/Barks.ts').read_text()
_q = r"'((?:[^'\\]|\\.)*)'"


def _un(s: str) -> str:
    return s.replace("\\'", "'")


def _read():
    table = _src[_src.index('export const HINDI'):]
    table = table[: table.index('\n};')]
    lines = {_un(r): _un(d) for r, d in re.findall(r"^\s*" + _q + r":\s*" + _q + ",", table, re.M)}
    more = _src[_src.index('const MORE'): _src.index('for (const [level, table] of')]
    for r, d in re.findall(r"\[\s*" + _q + r",\s*" + _q + r"\s*\]", more):
        lines[_un(r)] = _un(d)
    # Every bark line must have its Devanagari.
    sec = _src[_src.index('const CLEAN'): _src.index('export const HINDI')]
    roman = set()
    for arr in re.findall(r"\[((?:'(?:[^'\\]|\\.)*'(?:,\s*)?)+)\]", sec):
        roman |= {_un(q) for q in re.findall(_q, arr)}
    missing = sorted(roman - set(lines))
    if missing:
        sys.exit(f'missing Devanagari for: {missing}')
    return lines


def _rules(name: str):
    block = _src[_src.index(f'const {name}'):]
    block = block[: block.index('\n];')]
    out = []
    for pat, rep in re.findall(r"\[/(.+?)/g,\s*" + _q + r"\]", block):
        # JS \b and \w are ASCII-only, as with re.ASCII; '$1' becomes '\g<1>'.
        out.append((re.compile(pat, re.ASCII), re.sub(r'\$(\d)', r'\\g<\1>', _un(rep))))
    if not out:
        sys.exit(f'no rules read from {name}')
    return out


LINES = _read()
_SPEAKER = _rules('FEM_SPEAKER')
_LISTENER = _rules('FEM_LISTENER')


def feminine(line: str, hindi: str, to_her: bool):
    for pat, rep in _SPEAKER + (_LISTENER if to_her else []):
        line = pat.sub(rep, line)
        hindi = pat.sub(rep, hindi)
    return line, hindi


FEMININE = {}
for _r, _d in LINES.items():
    for _to_her in (False, True):
        fr, fd = feminine(_r, _d, _to_her)
        if (fr, fd) == (_r, _d):
            continue
        if fr == _r or fd == _d:
            # The Roman and Devanagari rules must change a line together, or the clip says the other form.
            sys.exit(f'feminine rules change only one script of: {_r!r} / {_d!r} -> {fr!r} / {fd!r}')
        FEMININE[fr] = fd
