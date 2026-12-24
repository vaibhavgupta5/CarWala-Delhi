/** Writes docs/MODELS.md from models/models.json and catalogue.ts (models/planes/ is made elsewhere: those files are measured here). */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { GROUPS } from './catalogue.ts';

type Info = { file: string; bytes: number; triangles: number; size: [number, number, number]; bones: number };
const n = (v: number) => Math.round(v).toLocaleString('en-US');
const m = (v: number) => v.toFixed(v < 1 ? 2 : 1);
const size = (b: number) => (b > 1e6 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);

/** Triangles, bounds and size of a .glb, from its header alone. */
function measure(file: string): Info {
  const b = readFileSync(file), j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  // Column-major 4 x 4 matrices.
  const mul = (a: number[], c: number[]) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * c[(i >> 2) * 4 + k], 0));
  const local = (q: any): number[] => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (q.matrix) return q.matrix;
    const [x, y, z, w] = q.rotation ?? [0, 0, 0, 1], [a, d, e] = q.scale ?? [1, 1, 1], [t, u, v] = q.translation ?? [0, 0, 0];
    return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * d, (1 - 2 * (x * x + z * z)) * d, 2 * (y * z + x * w) * d, 0, 2 * (x * z + y * w) * e, 2 * (y * z - x * w) * e, (1 - 2 * (x * x + y * y)) * e, 0, t, u, v, 1];
  };
  const walk = (i: number, up: number[]) => {
    const q = j.nodes[i], M = mul(up, local(q));
    for (const p of q.mesh === undefined ? [] : j.meshes[q.mesh].primitives) {
      const P = j.accessors[p.attributes.POSITION];
      triangles += (p.indices === undefined ? P.count : j.accessors[p.indices].count) / 3;
      for (let c = 0; c < 8; c++) {
        const v = [0, 1, 2].map((k) => ((c >> k) & 1 ? P.max : P.min)[k]);
        for (let k = 0; k < 3; k++) { const w = M[k] * v[0] + M[4 + k] * v[1] + M[8 + k] * v[2] + M[12 + k]; (lo[k] = Math.min(lo[k], w)), (hi[k] = Math.max(hi[k], w)); }
      }
    }
    for (const c of q.children ?? []) walk(c, M);
  };
  for (const i of j.scenes[j.scene ?? 0].nodes) walk(i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return { file, bytes: b.length, triangles, size: hi.map((v, k) => v - lo[k]) as [number, number, number], bones: 0 };
}

export function page() {
  const index = JSON.parse(readFileSync('models/models.json', 'utf8')) as Record<string, Info>, out: string[] = [], toc: string[] = [];
  let count = 0, bytes = 0;
  const row = (pic: string, name: string, note: string, i: Info) => {
    count++, (bytes += i.bytes);
    const [w, h, l] = i.size;
    return `| ${pic} | **${name}**<br>${note} | ${n(i.triangles)} | ${m(l)} × ${m(w)} × ${m(h)} | [${i.file.split('/').pop()}](../${i.file})<br>${size(i.bytes)} |`;
  };
  const head = (pics: boolean) => [`| ${pics ? 'Picture' : ' '} | Model | Triangles | Length × width × height (m) | File |`, '| --- | --- | ---: | --- | --- |'];
  for (const g of GROUPS) {
    if (g.given) for (const i of g.items) if (existsSync(`models/${g.id}/${i.id}.glb`)) index[`${g.id}/${i.id}`] = measure(`models/${g.id}/${i.id}.glb`);
    const items = g.items.filter((i) => index[`${g.id}/${i.id}`] && existsSync(index[`${g.id}/${i.id}`].file));
    if (!items.length) continue;
    toc.push(`- [${g.title}](#${g.title.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-')}) (${items.length})`);
    out.push(`## ${g.title}`, '', g.text, '');
    const sheet = `images/models/${g.id}.webp`;
    if (existsSync(`docs/${sheet}`)) out.push(`<img src="${sheet}" alt="${g.title}: all ${items.length} models" width="100%">`, '');
    const pics = items.some((i) => existsSync(`docs/images/models/${g.id}/${i.id}.webp`));
    const rows = items.map((i) => {
      const f = `images/models/${g.id}/${i.id}.webp`;
      return row(existsSync(`docs/${f}`) ? `<a href="${f}"><img src="${f}" alt="${i.name.replace(/"/g, '')}" width="260"></a>` : '', i.name, i.note, index[`${g.id}/${i.id}`]);
    });
    out.push(...(pics ? [...head(true), ...rows] : ['| Model | Triangles | Length × width × height (m) | File |', '| --- | ---: | --- | --- |', ...rows.map((r) => r.replace(/^\| {2}\| /, '| '))]), '');
  }
  const top = readFileSync('scripts/models/models-intro.md', 'utf8').replace('{{COUNT}}', String(count)).replace('{{SIZE}}', `${Math.round(bytes / 1048576)} MB`).replace('{{TOC}}', toc.join('\n'));
  writeFileSync('docs/MODELS.md', `${top.trimEnd()}\n\n${out.join('\n').trimEnd()}\n\n${readFileSync('scripts/models/models-outro.md', 'utf8').trimEnd()}\n`);
}
