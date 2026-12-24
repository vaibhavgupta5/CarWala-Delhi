import { writeFileSync } from 'node:fs';
import { type Mesh, nrm } from './engine.ts';

/** Positions are stored in steps of 1/8000 m. */
export const Q = 8000;

interface Group { m: string; single: boolean; v0: number; v: number; i0: number; i: number }

/** Collects meshes, one group per material, and writes the file (layout: src/cars/baked.ts). */
export class Pack {
  groups: Group[] = [];
  pos: number[] = [];
  nor: number[] = [];
  ind: number[] = [];
  put(src: Mesh, single: boolean, prefix = '') {
    let tris = 0;
    for (const name of [...new Set(src.r)].sort()) {
      const g: Group = { m: prefix + name, single, v0: this.pos.length / 3, v: 0, i0: this.ind.length, i: 0 }, map = new Map<number, number>();
      for (let i = 0; i < src.r.length; i++) {
        if (src.r[i] !== name) continue;
        for (let k = 0; k < 3; k++) {
          const j = src.t[i * 3 + k];
          let v = map.get(j);
          if (v === undefined) {
            map.set(j, (v = g.v++));
            const n = nrm(src.N(j));
            for (let c = 0; c < 3; c++) {
              this.pos.push(Math.max(-32767, Math.min(32767, Math.round(src.p[j * 3 + c] * Q) - (c === 2 ? 4 * Q : 0))));
              this.nor.push(Math.round(n[c] * 32767));
            }
          }
          this.ind.push(v);
        }
        g.i += 3;
      }
      if (g.v > 65535) throw new Error(`${name}: more than 65535 vertices`);
      tris += (g.i / 3) * (single ? 1 : 2);
      this.groups.push(g);
    }
    return tris;
  }
  write(file: string, extra: object) {
    const head = Buffer.from(JSON.stringify({ ...extra, q: Q, groups: this.groups, nv: this.pos.length / 3, ni: this.ind.length }));
    const h = Buffer.concat([head, Buffer.alloc((4 - ((head.length + 4) % 4)) % 4, 32)]), len = Buffer.alloc(4);
    len.writeUInt32LE(h.length);
    const buf = Buffer.concat([len, h, Buffer.from(Int16Array.from(this.pos).buffer), Buffer.from(Int16Array.from(this.nor).buffer), Buffer.from(Uint16Array.from(this.ind).buffer)]);
    writeFileSync(file, buf);
    return Math.round(buf.length / 1024);
  }
}
