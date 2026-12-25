/**
 * Gets what bake-people.ts builds on: MakeHuman's base mesh, its shapes and rig, and the pictures and patterns of
 * its system assets pack. All of it is CC0 1.0 (public domain) by the MakeHuman community:
 *   https://github.com/makehumancommunity/makehuman (LICENSE.md, section C, and LICENSE.ASSETS.md)
 *   https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html
 *
 *   node scripts/people/fetch-people.ts      about 300 MB down, 80 MB kept in node_modules/.cache/people-source
 *
 * Needs `unzip`.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SOURCE } from './human.ts';

const RAW = 'https://raw.githubusercontent.com/makehumancommunity/makehuman/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/';
const PACK = 'https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip';
const PACK_SHA = 'b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107';

const macro: string[] = [];
for (const sex of ['male', 'female']) for (const age of ['child', 'young', 'old']) {
  for (const from of ['caucasian', 'asian', 'african']) macro.push(`${from}-${sex}-${age}`);
  for (const muscle of ['min', 'average', 'max']) for (const weight of ['min', 'average', 'max']) macro.push(`universal-${sex}-${age}-${muscle}muscle-${weight}weight`);
  macro.push(`proportions/${sex}-${age}-averagemuscle-averageweight-idealproportions`);
}
const files = ['3dobjs/base.obj', 'rigs/default.mhskel', 'rigs/default_weights.mhw', ...macro.map((f) => `targets/macrodetails/${f}.target`)];
const get = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`${url}: ${r.status}`);
  return r;
};
for (const f of files) {
  const to = `${SOURCE}mh/${f}`;
  if (existsSync(to)) continue;
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, new Uint8Array(await (await get(RAW + f)).arrayBuffer()));
  console.log(f);
}

const wanted = [
  ...['male_casualsuit01', 'male_casualsuit03', 'male_casualsuit06', 'male_elegantsuit01', 'shoes01', 'shoes03'].map((f) => `clothes/${f}/*`),
  ...['short02', 'short04', 'ponytail01'].map((f) => `hair/${f}/*`), ...['001', '006', '009', '011'].map((n) => `eyebrows/eyebrow${n}/*`),
  'eyes/low-poly/*', 'eyes/materials/brown_eye.png',
  ...['young_asian_male', 'young_caucasian_male', 'middleage_caucasian_male', 'old_caucasian_male', 'young_asian_female', 'middleage_asian_female', 'old_caucasian_female'].map((f) => `skins/${f}/*`),
];
if (!wanted.every((f) => existsSync(`${SOURCE}pack/${f.replace(/\/\*$/, '')}`))) {
  const zip = `${SOURCE}pack.zip`;
  console.log('the assets pack (280 MB) …');
  await pipeline(Readable.fromWeb((await get(PACK)).body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(`${zip}.part`));
  const hash = createHash('sha256');
  await pipeline(createReadStream(`${zip}.part`), hash);
  if (hash.digest('hex') !== PACK_SHA) throw new Error('the assets pack is not the one this was made with');
  renameSync(`${zip}.part`, zip);
  execFileSync('unzip', ['-oq', zip, ...wanted, '-d', `${SOURCE}pack`]);
  rmSync(zip);
}
console.log(`ready in ${SOURCE}`);
