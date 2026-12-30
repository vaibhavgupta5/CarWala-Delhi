/**
 * The translations fit the code. Run: node scripts/words-check.ts
 *
 * The English text is the key of a translation (src/lang/lang.ts), so whoever changes a text in the code leaves
 * its translation behind, and the player gets English again without anybody noticing. This finds those, and
 * translations that lost one of their `{values}`. It also says how much of each language is still missing: that is
 * no error, a missing text is shown in English.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGES, setLanguage, t, tc, type Language } from '../src/lang/lang.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !/^lang[\\/]/.test(f));
const code = files.map((f) => readFileSync(join(SRC, f), 'utf8'));

const problems: string[] = [];
const fail = (what: string) => problems.push(what);

/** A string literal in its three spellings, as the source has it. */
const LITERAL = String.raw`(?:'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|${'`'}((?:\\.|[^${'`'}\\])*)${'`'})`;
const plain = (m: (string | undefined)[]) => (m.find((s) => s !== undefined) ?? '').replace(/\\(['"`\\])/g, '$1');

/**
 * Every text in the code, the ones that are asked for by name, `t('...')` and `tc('where', '...')`, and the places
 * that ask for whatever a table holds: `tc('weather', LABELS[w])`.
 */
const texts = new Set<string>(), asked = new Set<string>(), tables = new Set<string>();
for (const [i, src] of code.entries()) {
  for (const m of src.matchAll(new RegExp(LITERAL, 'g'))) texts.add(plain(m.slice(1)));
  for (const m of src.matchAll(new RegExp(String.raw`\bt\(\s*${LITERAL}`, 'g'))) {
    if (m[3]?.includes('${')) fail(`${files[i]}: t(\`${m[3]}\`): values go in by name, t('... {n}', { n })`);
    asked.add(plain(m.slice(1)));
  }
  for (const m of src.matchAll(new RegExp(String.raw`\btc\(\s*${LITERAL}\s*,\s*(?:${LITERAL})?`, 'g'))) {
    const where = plain(m.slice(1, 4)), text = m.slice(4).some((s) => s !== undefined) ? plain(m.slice(4)) : null;
    if (text === null) tables.add(where);
    else asked.add(`${where}|${text}`);
  }
}

const values = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
for (const [id, { name, words }] of Object.entries(LANGUAGES)) {
  if (id === 'en') continue;
  for (const [key, text] of Object.entries(words)) {
    const bar = key.indexOf('|'), where = key.slice(0, bar), english = key.slice(bar + 1);
    if (!texts.has(english)) fail(`${id}: “${english}” is not in the code any more`);
    else if (bar >= 0 && !asked.has(key) && !tables.has(where)) fail(`${id}: nothing asks for “${key}”`);
    if (values(english) !== values(text)) fail(`${id}: “${key}” has {${values(english)}}, its translation {${values(text)}}`);
    if (!text.trim() || text !== text.trim()) fail(`${id}: “${key}” is empty, or has a space at an end`);
  }
  const done = [...asked].filter((k) => k in words || k.slice(k.indexOf('|') + 1) in words);
  console.log(`${id} ${name}: ${done.length} of ${asked.size} texts (${Math.round((100 * done.length) / asked.size)}%)`);
  for (const k of [...asked].filter((k) => !done.includes(k)).slice(0, 10)) console.log(`   still English: ${k}`);
}

/** How a screen gets its words. */
const same = (what: string, got: string, want: string) => got === want || fail(`${what}: “${got}”, not “${want}”`);
same('the start', t('Traffic'), 'Traffic');
setLanguage('hi');
same('a translation', t('Traffic'), 'ट्रैफ़िक');
same('no translation', t('Not translated {n} yet', { n: 3 }), 'Not translated 3 yet');
same('a value', t('Add {money}', { money: '₹5' }), '₹5 जोड़ें');
same('a value nobody gave', t('Add {money}', {}), '{money} जोड़ें');
same('the word for this place', tc('weather', 'Clear'), 'साफ़');
same('the word for any place', tc('nowhere', 'Off'), 'बंद');
same('no word', tc('weather', 'Hail'), 'Hail');
same('a language that is gone', setLanguage('xx' as Language), 'en');
same('back in English', t('Traffic'), 'Traffic');

for (const p of problems) console.log(`FAIL ${p}`);
console.log(problems.length ? `${problems.length} problems` : 'the translations fit the code');
process.exit(problems.length ? 1 : 0);
