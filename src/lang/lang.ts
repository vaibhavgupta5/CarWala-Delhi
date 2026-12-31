/**
 * The words on the screen, in the player's language.
 *
 * The English text is the key: `t('Rear-view mirror in races')`. So the code still says what the player
 * reads, and a text that nobody has translated yet is simply English. A new language is a file like `hi.ts`
 * and a line in `LANGUAGES`; the screens don't change. `npm run check -- words` finds translations whose
 * English has gone from the code, and says how much there is still to do.
 */
import { hi } from './hi.ts';

/** English text → the same in another language. */
export type Words = Readonly<Record<string, string>>;
type Values = Readonly<Record<string, string | number>>;

/** Each language under its own name, so whoever needs it can find it. */
export const LANGUAGES = {
  en: { name: 'English', words: {} as Words },
  hi: { name: 'हिन्दी', words: hi },
};
export type Language = keyof typeof LANGUAGES;

let words: Words = {};

/** Everything drawn from now on is in `id`. Returns the language in use: English if a save names one that isn't there. */
export function setLanguage(id: Language): Language {
  const known = Object.hasOwn(LANGUAGES, id) ? id : 'en';
  words = LANGUAGES[known].words;
  return known;
}

const fill = (text: string, values?: Values) => (values ? text.replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all)) : text);

/**
 * `text` in the player's language. What changes in it goes in by name, `t('{n} of {total}', { n, total })`,
 * because the words come in another order in other languages.
 */
export const t = (text: string, values?: Values) => fill(words[text] ?? text, values);

/**
 * The same for a short text that another language says differently in different places: `tc('vibration', 'Light')`
 * looks for `vibration|Light` first, then for `Light`.
 */
export const tc = (where: string, text: string, values?: Values) => fill(words[`${where}|${text}`] ?? words[text] ?? text, values);
