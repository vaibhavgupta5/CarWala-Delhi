/**
 * Rewrites a part's plain tiles (CWT1) in the packed format (CWT2), for parts built before packing.
 * Building a part again does the same.
 *
 *   node scripts/map/pack-tiles.ts <part> [...]
 */
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { packTile } from './tilePack.ts';

for (const zone of process.argv.slice(2)) {
  const dir = `public/maps/${zone}`;
  const sizes = new Map<string, number>();
  let n = 0;
  for (const f of await readdir(dir)) {
    if (!/^[ts]_.*\.bin$/.test(f)) continue;
    const raw = await readFile(`${dir}/${f}`);
    if (raw.readUInt32LE(0) !== 0x31545743) continue;
    const out = packTile(f, raw);
    await writeFile(`${dir}/${f}`, out);
    sizes.set(f, out.byteLength);
    n++;
  }
  const m = JSON.parse(await readFile(`${dir}/manifest.json`, 'utf8'));
  for (const t of [...m.tiles, ...(m.skyline ?? [])]) t.bytes = sizes.get(t.file) ?? t.bytes;
  await writeFile(`${dir}/manifest.json`, JSON.stringify(m));
  console.log(`${zone}: ${n} tiles packed`);
}
