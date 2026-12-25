/** The built game's road file (src/world/packWorld.ts) holds exactly what world.json does. Run: node scripts/pack-check.ts */
import { deepStrictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { packWorld, unpackWorld } from '../src/world/packWorld.ts';

const text = readFileSync(new URL('../public/maps/delhi/world.json', import.meta.url), 'utf8');
const packed = packWorld(JSON.parse(text)), back = unpackWorld(packed.slice().buffer) as { buildings: { coords: Int32Array | string } };
const c = back.buildings.coords as Int32Array;
back.buildings.coords = Buffer.from(c.buffer, c.byteOffset, c.byteLength).toString('base64');
deepStrictEqual(back, JSON.parse(text));
console.log(`same data, ${(text.length / 1e6).toFixed(1)} MB as JSON, ${(packed.length / 1e6).toFixed(1)} MB packed`);
