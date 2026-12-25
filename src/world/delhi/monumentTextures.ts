import * as THREE from 'three/webgpu';
import { diffuseColor, mix, normalWorld, positionWorld, smoothstep, step, uv, vec3 } from 'three/tsl';
import { airU } from '../../env/Air';
import { BAND, CELL, SHEET_H, SHEET_W, type Band } from './monumentBands';

/**
 * The monuments' stone: a trim sheet of carved bands (BAND in monumentBands.ts), weathered rubble and
 * plaster, red sandstone ashlar and marble slabs, all painted here at load. Each has a relief map from
 * its own height picture, and all four are floodlit at night: their own colour, given off warm, from
 * the ground up (no lights and no extra draws).
 */

type G = CanvasRenderingContext2D;
type Rnd = () => number;
/** What materials.ts lends: `rng` and the relief map made from a height picture. */
export interface MonumentTools {
  rng(seed: number): Rnd;
  canvasTex(renderer: THREE.WebGPURenderer, c: HTMLCanvasElement, srgb?: boolean): THREE.CanvasTexture;
  normalFrom(renderer: THREE.WebGPURenderer, t: THREE.Texture, strength?: number): THREE.Texture;
}
const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', { willReadFrequently: true })!;
};
const grey = (v: number, a = 1) => `rgba(${v},${v},${v},${a})`;
/** Pale stone that takes a tint. */
const STONE = '#d9d6d0', DEEP = '#6e6964', RED = '#a85a46', RED_DEEP = '#54261c', WHITE = '#ece7dc', INK = '#26221f';

/** A tile of grain: dark and light specks of 1 to 3 px, up to GRAIN strong, one for every 26 px. Painted once. */
const SPECKS = 512, GRAIN = 0.16;
let speckTile: HTMLCanvasElement | null = null;
function specks() {
  if (speckTile) return speckTile;
  const g = canvas(SPECKS, SPECKS), im = g.createImageData(SPECKS, SPECKS), px = new Uint32Array(im.data.buffer);
  let s = 7;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 8) / 16777216;
  for (let i = 0; i < (SPECKS * SPECKS) / 26; i++) {
    const v = rnd() < 0.5 ? 40 : 250, c = ((Math.round(rnd() * GRAIN * 255) << 24) | (v << 16) | (v << 8) | v) >>> 0;
    const x = Math.floor(rnd() * SPECKS), y = Math.floor(rnd() * SPECKS), w = 1 + Math.round(rnd() * 2), h = 1 + Math.round(rnd() * 2);
    for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) px[((y + j) % SPECKS) * SPECKS + ((x + k) % SPECKS)] = c;
  }
  g.putImageData(im, 0, 0);
  return (speckTile = g.canvas);
}

/** Paints a shape in colour, and its height (0-255) into the relief picture. */
class Carver {
  constructor(readonly c: G, readonly h: G, readonly rnd: Rnd) {}
  fill(path: () => void, colour: string, height: number | null, dx = 0, dy = 0) {
    for (const [g, s] of [[this.c, colour], [this.h, height === null ? null : grey(height)]] as const) {
      if (!s) continue;
      g.save();
      g.translate(dx, dy);
      g.fillStyle = s;
      this.g = g;
      g.beginPath();
      path();
      g.fill();
      g.restore();
    }
  }
  /** The canvas a path is being drawn on. */
  g!: G;
  stroke(path: () => void, colour: string, height: number | null, w: number) {
    for (const [g, s] of [[this.c, colour], [this.h, height === null ? null : grey(height)]] as const) {
      if (!s) continue;
      g.strokeStyle = s;
      g.lineWidth = w;
      g.lineCap = 'round';
      this.g = g;
      g.beginPath();
      path();
      g.stroke();
    }
  }
  rect(x: number, y: number, w: number, h: number, colour: string, height: number | null) {
    this.fill(() => this.g.rect(x, y, w, h), colour, height);
  }
  /** Something that stands proud: shaded below, lit along its top edge. */
  raised(path: () => void, colour: string, height: number, d = 2) {
    this.fill(path, 'rgba(40,30,24,0.5)', null, d * 0.6, d);
    this.fill(path, 'rgba(255,250,240,0.6)', null, -d * 0.3, -d * 0.6);
    this.fill(path, colour, height);
  }
  /** Something cut in: its upper edge throws a shadow into it. */
  sunk(path: () => void, colour: string, height: number, d = 3) {
    this.fill(path, colour, height);
    this.c.save();
    this.g = this.c;
    this.c.beginPath();
    path();
    this.c.clip();
    this.c.strokeStyle = 'rgba(30,20,15,0.4)';
    this.c.lineWidth = d * 2;
    this.c.translate(d * 0.4, d * 0.7);
    this.c.beginPath();
    path();
    this.c.stroke();
    this.c.restore();
  }
  /** Grain, faint patches and rain streaks over an area. */
  age(x: number, y: number, w: number, h: number, streaks: number, grain = 0.12) {
    const { c, rnd } = this;
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    // (Speck by speck this was a quarter of a second of the loading time.)
    const tile = c.createPattern(specks(), 'repeat')!;
    tile.setTransform(new DOMMatrix().translate(Math.floor(rnd() * SPECKS), Math.floor(rnd() * SPECKS)));
    c.globalAlpha = grain / GRAIN;
    c.fillStyle = tile;
    c.fillRect(x, y, w, h);
    c.globalAlpha = 1;
    for (let i = 0; i < streaks; i++) {
      const sx = x + rnd() * w, sw = 2 + rnd() * 14, l = h * (0.25 + rnd() * 0.7), g = c.createLinearGradient(0, y, 0, y + l);
      g.addColorStop(0, `rgba(46,40,34,${0.1 + rnd() * 0.22})`);
      g.addColorStop(1, 'rgba(46,40,34,0)');
      c.fillStyle = g;
      c.fillRect(sx, y, sw, l);
    }
    c.restore();
  }
  /** Cusped arch from (cx - w, foot) up to a point at `top`; `k` cusps a side. */
  cusped(cx: number, w: number, foot: number, spring: number, top: number, k = 4) {
    const g = this.g, H = spring - top;
    // Points on the pointed arch, and a lobe between each pair bulging outwards.
    const P: [number, number][] = [];
    for (let i = 0; i <= k; i++) {
      const a = (i / k) * (Math.PI / 2);
      P.push([w * Math.cos(a) ** 0.9 * (i === k ? 0 : 1), H * Math.sin(a) ** 1.15]);
    }
    g.moveTo(cx - w, foot);
    g.lineTo(cx - w, spring);
    const lobe = (ax: number, ay: number, bx: number, by: number) => {
      const mx = (ax + bx) / 2, my = (ay + by) / 2, dx = bx - ax, dy = by - ay, s = 0.42 * Math.sign(cx * 2 - ax - bx || 1);
      g.quadraticCurveTo(mx + dy * Math.abs(s) * (ax < cx || bx < cx ? 1 : 1), my - dx * Math.abs(s), bx, by);
    };
    for (let i = 0; i < k; i++) lobe(cx - P[i][0], spring - P[i][1], cx - P[i + 1][0], spring - P[i + 1][1]);
    for (let i = k; i > 0; i--) lobe(cx + P[i][0], spring - P[i][1], cx + P[i - 1][0], spring - P[i - 1][1]);
    g.lineTo(cx + w, foot);
    g.closePath();
  }
  pointed(cx: number, w: number, foot: number, spring: number, top: number) {
    const g = this.g, H = spring - top;
    g.moveTo(cx - w, foot);
    g.lineTo(cx - w, spring);
    g.quadraticCurveTo(cx - w, spring - H * 0.62, cx, top);
    g.quadraticCurveTo(cx + w, spring - H * 0.62, cx + w, spring);
    g.lineTo(cx + w, foot);
    g.closePath();
  }
  star(cx: number, cy: number, r: number, n = 6, k = 0.577) {
    const g = this.g;
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2, q = i % 2 ? r * k : r;
      if (i) g.lineTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q);
      else g.moveTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q);
    }
    g.closePath();
  }
}

const W = SHEET_W;
const PAINT: { [k in Band]: (p: Carver, y: number, h: number) => void } = {
  callig(p, y, h) {
    p.rect(0, y, W, h, RED, 120);
    p.age(0, y, W, h, 14);
    for (let k = 0; k < 2; k++) {
      const x = k * 512 + 14, w = 484;
      p.raised(() => p.g.rect(x, y + 14, w, h - 28), WHITE, 175);
      p.stroke(() => p.g.rect(x + 9, y + 23, w - 18, h - 46), INK, 150, 2.5);
      // Two tiers of tall upright letters over sweeping bowls, dots and marks.
      const base = y + h - 38;
      let s = x + 26;
      while (s < x + w - 40) {
        const l = 14 + p.rnd() * 26, up = 26 + p.rnd() * 20;
        p.stroke(() => { p.g.moveTo(s, base - up); p.g.lineTo(s + 1, base - 4); p.g.quadraticCurveTo(s + l * 0.5, base + 10, s + l, base - 6 - p.rnd() * 8); }, INK, 150, 4);
        if (p.rnd() < 0.5) p.stroke(() => { p.g.moveTo(s + 6, base - up * 0.55); p.g.quadraticCurveTo(s + l * 0.8, base - up - 6, s + l + 6, base - up * 0.62); }, INK, 150, 2.6);
        if (p.rnd() < 0.7) p.fill(() => p.g.rect(s + l * 0.6, base - up * 0.3, 4, 4), INK, 150);
        if (p.rnd() < 0.4) p.fill(() => p.g.rect(s + l * 0.3, base + 9, 4, 4), INK, 150);
        s += l + 6;
      }
    }
    p.rect(0, y, W, 5, WHITE, 180);
    p.rect(0, y + h - 5, W, 5, WHITE, 180);
  },
  scroll(p, y, h) {
    p.rect(0, y, W, h, '#a7a29b', 90);
    const n = 8, s = W / n, m = y + h / 2;
    for (let i = -1; i <= n; i++) {
      const x = i * s, d = i % 2 ? 1 : -1;
      p.stroke(() => { p.g.moveTo(x, m); p.g.bezierCurveTo(x + s * 0.3, m - d * h * 0.55, x + s * 0.7, m - d * h * 0.55, x + s, m); }, STONE, 170, 5);
      p.stroke(() => { p.g.arc(x + s / 2, m - d * 2, h * 0.2, 0, 5); }, STONE, 170, 4);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * 6.283;
        p.raised(() => p.g.ellipse(x + s / 2 + Math.cos(a) * 7, m - d * 2 + Math.sin(a) * 7, 5, 3, a, 0, 6.283), STONE, 200, 1);
      }
      for (const [dx, dy] of [[0.16, 0.2], [0.84, 0.2], [0.02, -0.26]]) p.raised(() => p.g.ellipse(x + s * dx, m + d * h * dy, 11, 5, d * 0.7, 0, 6.283), STONE, 185, 1.2);
    }
    for (const yy of [y, y + h - 8]) p.raised(() => p.g.rect(0, yy, W, 8), STONE, 215, 2);
  },
  lotus(p, y, h) {
    p.rect(0, y, W, h, '#8f8a84', 70);
    const n = 32, s = W / n;
    const petal = (cx: number, w: number, foot: number, top: number) => () => { p.g.moveTo(cx - w, foot); p.g.bezierCurveTo(cx - w * 1.15, foot - (foot - top) * 0.6, cx - w * 0.4, top + 6, cx, top); p.g.bezierCurveTo(cx + w * 0.4, top + 6, cx + w * 1.15, foot - (foot - top) * 0.6, cx + w, foot); p.g.closePath(); };
    for (let i = 0; i <= n; i++) p.fill(petal(i * s, s * 0.42, y + h - 8, y + 10), '#b3aea7', 120);
    for (let i = 0; i < n; i++) {
      p.raised(petal((i + 0.5) * s, s * 0.46, y + h - 8, y + 8), STONE, 190, 1.6);
      p.stroke(petal((i + 0.5) * s, s * 0.28, y + h - 8, y + 20), 'rgba(90,82,74,0.55)', 150, 2);
    }
    p.raised(() => p.g.rect(0, y + h - 10, W, 10), STONE, 220, 2);
    p.rect(0, y, W, 5, STONE, 205);
  },
  star(p, y, h) {
    p.rect(0, y, W, h, RED, 130);
    p.age(0, y, W, h, 10);
    for (const yy of [y + 5, y + h - 12]) p.rect(0, yy, W, 7, WHITE, 165);
    for (let k = 0; k < 8; k++) {
      const x = k * 128;
      if (k % 2) {
        p.stroke(() => p.g.rect(x + 14, y + 25, 100, h - 50), WHITE, 165, 5);
        p.stroke(() => { p.g.moveTo(x + 26, y + h / 2); p.g.lineTo(x + 102, y + h / 2); }, WHITE, 165, 4);
      } else {
        // Two triangles laid over each other, a dark roundel in the middle.
        for (const q of [1, -1]) p.stroke(() => { for (let i = 0; i < 3; i++) { const a = (i / 3) * 6.283 + (q * Math.PI) / 2; p.g[i ? 'lineTo' : 'moveTo'](x + 64 + Math.cos(a) * 30, y + h / 2 + Math.sin(a) * 30); } p.g.closePath(); }, WHITE, 165, 5);
        p.fill(() => p.g.arc(x + 64, y + h / 2, 8, 0, 6.283), WHITE, 175);
        p.fill(() => p.g.arc(x + 64, y + h / 2, 4, 0, 6.283), INK, 140);
      }
    }
  },
  jali(p, y, h) {
    p.rect(0, y, W, h, STONE, 190);
    p.age(0, y, W, h, 0);
    const n = 32, s = W / n, r = s * 0.42;
    p.c.save();
    p.c.beginPath();
    p.c.rect(0, y + 9, W, h - 18);
    p.c.clip();
    for (let j = -1; j < 6; j++)
      for (let i = -1; i <= n; i++) {
        const cx = (i + (j % 2 ? 0.5 : 0)) * s, cy = y + 14 + j * s * 0.72;
        if (cy < y + 12 || cy > y + h - 10) continue;
        p.sunk(() => { for (let q = 0; q < 6; q++) { const a = (q / 6) * 6.283 + Math.PI / 6; p.g[q ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.9); } p.g.closePath(); }, '#35302c', 20, 2);
      }
    p.c.restore();
    for (let k = 0; k < 4; k++) p.raised(() => p.g.rect(k * 256 - 8, y, 16, h), STONE, 220, 2);
    for (const yy of [y, y + h - 9]) p.raised(() => p.g.rect(0, yy, W, 9), STONE, 220, 2);
  },
  niche(p, y, h) {
    p.rect(0, y, W, h, STONE, 150);
    p.age(0, y, W, h, 26);
    for (let k = 0; k < 4; k++) {
      const x = k * 256, cx = x + 128;
      p.sunk(() => p.g.rect(x + 18, y + 14, 220, h - 26), '#c6c1ba', 125, 3);
      p.raised(() => p.g.rect(x + 30, y + 26, 196, h - 40), STONE, 150, 2);
      // Spandrel leaves and a boss either side of the arch.
      for (const s of [-1, 1]) {
        p.raised(() => p.g.arc(cx + s * 74, y + 50, 10, 0, 6.283), STONE, 200, 2);
        p.stroke(() => { p.g.moveTo(cx + s * 56, y + 44); p.g.quadraticCurveTo(cx + s * 34, y + 34, cx + s * 18, y + 38); }, '#aba59d', 175, 4);
      }
      p.raised(() => p.cusped(cx, 76, y + h - 14, y + 112, y + 34, 4), '#d0ccc5', 175, 3);
      p.sunk(() => p.cusped(cx, 64, y + h - 14, y + 116, y + 48, 4), '#8d867e', 70, 6);
      p.sunk(() => p.pointed(cx, 30, y + h - 14, y + 150, y + 112), DEEP, 40, 4);
      p.raised(() => p.g.rect(x + 40, y + h - 16, 176, 6), STONE, 190, 2);
    }
    for (const yy of [y, y + h - 8]) p.raised(() => p.g.rect(0, yy, W, 8), STONE, 205, 2);
  },
  arcade(p, y, h) {
    p.rect(0, y, W, h, RED, 130);
    ashlar(p, 0, y, W, h, 9, 12, 0.35);
    p.age(0, y, W, h, 22);
    for (let k = 0; k < 4; k++) {
      const x = k * 256, cx = x + 128;
      p.stroke(() => p.g.rect(x + 22, y + 20, 212, h), WHITE, 165, 6);
      for (const s of [-1, 1]) {
        p.fill(() => p.star(cx + s * 78, y + 50, 14), WHITE, 165);
        p.fill(() => p.g.arc(cx + s * 78, y + 50, 4, 0, 6.283), RED, 140);
      }
      p.fill(() => p.pointed(cx, 88, y + h, y + 112, y + 30), WHITE, 170);
      p.fill(() => p.pointed(cx, 80, y + h, y + 114, y + 40), RED, 140);
      p.sunk(() => p.pointed(cx, 70, y + h, y + 118, y + 52), RED_DEEP, 60, 7);
      p.sunk(() => p.pointed(cx, 34, y + h, y + 150, y + 112), '#1d1310', 20, 4);
    }
    p.rect(0, y, W, 9, WHITE, 175);
  },
  bracket(p, y, h) {
    p.rect(0, y, W, h, '#4a4540', 20);
    const n = 20, s = W / n;
    for (let i = 0; i < n; i++) {
      const x = i * s + s * 0.22, w = s * 0.56;
      p.raised(() => { p.g.moveTo(x, y + 6); p.g.lineTo(x + w, y + 6); p.g.lineTo(x + w, y + 26); p.g.quadraticCurveTo(x + w, y + h - 10, x + w * 0.7, y + h - 6); p.g.lineTo(x + w * 0.3, y + h - 6); p.g.quadraticCurveTo(x, y + h - 10, x, y + 26); p.g.closePath(); }, '#cbc6bf', 170, 2);
      p.fill(() => p.g.rect(x + 3, y + 28, w - 6, 4), '#8d867e', 120);
    }
    p.raised(() => p.g.rect(0, y, W, 13), STONE, 220, 4);
  },
  panel(p, y, h) {
    p.rect(0, y, W, h, STONE, 160);
    p.age(0, y, W, h, 22);
    let x = 0;
    for (const w of [96, 224, 96, 192, 96, 224, 96]) {
      p.sunk(() => p.g.rect(x + 10, y + 16, w - 20, h - 32), '#c2bdb6', 130, 3);
      p.raised(() => p.g.rect(x + 20, y + 26, w - 40, h - 52), '#d2cec7', 155, 2);
      if (w < 100) p.raised(() => p.star(x + w / 2, y + h / 2, 20, 8, 0.7), STONE, 195, 2);
      else p.sunk(() => { const m = y + h / 2; p.g.moveTo(x + 36, m); p.g.lineTo(x + 60, m - 24); p.g.lineTo(x + w - 60, m - 24); p.g.lineTo(x + w - 36, m); p.g.lineTo(x + w - 60, m + 24); p.g.lineTo(x + 60, m + 24); p.g.closePath(); }, '#b8b2ab', 125, 3);
      x += w;
    }
    for (const yy of [y, y + h - 8]) p.raised(() => p.g.rect(0, yy, W, 8), STONE, 210, 2);
  },
  flute(p, y, h) {
    for (let k = 0; k < 8; k++) {
      const x = k * 128, g = p.c.createLinearGradient(x, 0, x + 128, 0);
      g.addColorStop(0, '#86422f');
      g.addColorStop(0.5, '#b4624b');
      g.addColorStop(1, '#86422f');
      p.c.fillStyle = g;
      p.c.fillRect(x, y, 128, h);
      const q = p.h.createLinearGradient(x, 0, x + 128, 0);
      q.addColorStop(0, grey(90));
      q.addColorStop(0.5, grey(170));
      q.addColorStop(1, grey(90));
      p.h.fillStyle = q;
      p.h.fillRect(x, y, 128, h);
      p.rect(x - 9, y, 18, h, WHITE, 150);
    }
    p.rect(W - 9, y, 9, h, WHITE, 150);
  },
  gores(p, y, h) {
    p.rect(0, y, W, h, '#e9e5dc', 170);
    // Courses of slabs, greyer towards the top, where the rain runs off.
    for (let j = 0; j < 9; j++) p.rect(0, y + (j * h) / 9, W, 1, 'rgba(120,112,102,0.4)', null);
    for (let i = 0; i < 90; i++) p.rect(p.rnd() * W, y + (Math.floor(p.rnd() * 9) * h) / 9, 40 + p.rnd() * 60, h / 9, `rgba(${p.rnd() < 0.5 ? '120,112,100' : '255,253,248'},0.13)`, null);
    p.age(0, y, W, h, 60, 0.08);
    for (let k = 0; k <= 4; k++) p.rect(k * 256 - 7, y, 14, h, '#2b2927', 110);
    // The lotus at the tip, and the band at the foot.
    for (let i = 0; i < 16; i++) p.raised(() => p.g.ellipse((i + 0.5) * 64, y + 4, 30, 22, 0, 0, 6.283), '#ded9cf', 205, 2);
    p.raised(() => p.g.rect(0, y + h - 14, W, 14), '#dcd7cc', 200, 2);
  },
  oldDome(p, y, h) {
    p.rect(0, y, W, h, '#c9c4ba', 150);
    for (let j = 0; j < 12; j++) p.rect(0, y + (j * h) / 12, W, 1.5, 'rgba(70,62,54,0.35)', 125);
    for (let i = 0; i < 130; i++) p.rect(p.rnd() * W, y + (Math.floor(p.rnd() * 12) * h) / 12, 20 + p.rnd() * 50, h / 12, `rgba(${p.rnd() < 0.55 ? '90,82,72' : '240,234,220'},0.16)`, null);
    // Black from the top down, in tongues.
    for (let i = 0; i < 150; i++) {
      const x = p.rnd() * W, w = 6 + p.rnd() * 34, l = h * (0.3 + p.rnd() * 0.65), g = p.c.createLinearGradient(0, y, 0, y + l);
      g.addColorStop(0, `rgba(38,35,32,${0.18 + p.rnd() * 0.3})`);
      g.addColorStop(1, 'rgba(38,35,32,0)');
      p.c.fillStyle = g;
      for (const ox of [0, -W]) p.c.fillRect(x + ox, y, w, l);
    }
    p.age(0, y, W, h, 0, 0.16);
    p.raised(() => p.g.rect(0, y + h - 8, W, 8), '#cfcabf', 190, 2);
  },
  tile(p, y, h) {
    const cob = '#1f4a9c', tur = '#2fa3a6', yel = '#d9a93a', wh = '#e8e6da';
    p.rect(0, y, W, h, cob, 150);
    for (const [a, b, c] of [[0, 12, tur], [12, 5, wh], [h - 12, 12, tur], [h - 17, 5, wh]] as const) p.rect(0, y + a, W, b, c, 160);
    for (let k = 0; k < 16; k++) {
      const x = k * 64 + 32, m = y + h / 2;
      p.fill(() => p.star(x, m, 40, 4, 0.55), k % 2 ? tur : yel, 160);
      p.fill(() => p.star(x, m, 22, 8, 0.6), wh, 165);
      p.fill(() => p.g.arc(x, m, 6, 0, 6.283), cob, 150);
      for (const s of [-1, 1]) p.fill(() => p.star(x + 32, m + s * 26, 11, 4, 0.5), k % 2 ? wh : tur, 160);
    }
    // Joints, and tiles that have lost their glaze.
    for (let i = 0; i <= 32; i++) p.rect(i * 32, y, 1, h, 'rgba(20,20,30,0.45)', 110);
    for (let i = 0; i < 4; i++) p.rect(0, y + i * 32, W, 1, 'rgba(20,20,30,0.45)', 110);
    for (let i = 0; i < 26; i++) p.rect(Math.floor(p.rnd() * 32) * 32 + 1, y + Math.floor(p.rnd() * 4) * 32 + 1, 31, 31, `rgba(196,176,146,${0.2 + p.rnd() * 0.5})`, null);
  },
  limewash(p, y, h) {
    p.rect(0, y, W, h, '#d5d0c8', 160);
    for (let i = 0; i < 60; i++) {
      const x = p.rnd() * W, yy = y + p.rnd() * h, r = 10 + p.rnd() * 46;
      for (const ox of [0, W, -W]) {
        const g = p.c.createRadialGradient(x + ox, yy, 0, x + ox, yy, r);
        g.addColorStop(0, p.rnd() < 0.6 ? 'rgba(110,96,84,0.2)' : 'rgba(245,238,226,0.28)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        p.c.fillStyle = g;
        p.c.fillRect(x + ox - r, Math.max(y, yy - r), r * 2, Math.min(y + h, yy + r) - Math.max(y, yy - r));
      }
    }
    p.age(0, y, W, h, 70, 0.14);
    const g = p.c.createLinearGradient(0, y + h, 0, y + h * 0.72);
    g.addColorStop(0, 'rgba(84,70,56,0.5)');
    g.addColorStop(1, 'rgba(84,70,56,0)');
    p.c.fillStyle = g;
    p.c.fillRect(0, y + h * 0.72, W, h * 0.28);
  },
  window(p, y, h) {
    p.rect(0, y, W, h, STONE, 160);
    ashlar(p, 0, y, W, h, 7, 14, 0.25);
    p.age(0, y, W, h, 16);
    for (let k = 0; k < 4; k++) {
      const cx = k * 256 + 128;
      p.raised(() => p.pointed(cx, 74, y + h - 18, y + 66, y + 12), '#d6d2cb', 195, 3);
      p.sunk(() => p.cusped(cx, 60, y + h - 18, y + 70, y + 26, 3), '#4b4642', 60, 4);
      // Shutters: two leaves of slats, and a fanlight.
      for (const s of [0, 1]) {
        const x = cx - 52 + s * 54;
        p.rect(x, y + 74, 50, h - 94, '#8a7f72', 90);
        for (let j = 0; j < 8; j++) p.rect(x + 5, y + 80 + j * ((h - 104) / 8), 40, 4, '#5a5148', 70);
      }
      for (let a = -2; a <= 2; a++) p.stroke(() => { p.g.moveTo(cx, y + 72); p.g.lineTo(cx + a * 22, y + 40); }, '#8a7f72', 90, 3);
      p.raised(() => p.g.rect(cx - 86, y + h - 20, 172, 11), STONE, 215, 3);
    }
    p.raised(() => p.g.rect(0, y, W, 8), STONE, 205, 2);
  },
  cells(p, y, h) {
    const at = (c: number) => c * 128 + 64, m = y + h / 2;
    p.rect(0, y, W, h, STONE, 140);
    // Rosette: two rings of petals round a boss.
    for (const [n, r, l] of [[12, 40, 17], [8, 22, 13]]) for (let i = 0; i < n; i++) { const a = (i / n) * 6.283; p.raised(() => p.g.ellipse(at(CELL.rosette) + Math.cos(a) * r, m + Math.sin(a) * r, l, l * 0.55, a, 0, 6.283), STONE, 190, 2); }
    p.raised(() => p.g.arc(at(CELL.rosette), m, 10, 0, 6.283), STONE, 225, 2);
    // Disc: the plain sun roundel of India Gate.
    p.raised(() => p.g.arc(at(CELL.disc), m, 56, 0, 6.283), STONE, 180, 3);
    p.sunk(() => p.g.arc(at(CELL.disc), m, 46, 0, 6.283), '#c3beb7', 130, 4);
    p.raised(() => p.g.arc(at(CELL.disc), m, 30, 0, 6.283), STONE, 190, 3);
    // Wreath.
    for (let i = 0; i < 30; i++) { const a = (i / 30) * 6.283, r = i % 2 ? 48 : 38; p.raised(() => p.g.ellipse(at(CELL.wreath) + Math.cos(a) * r, m + Math.sin(a) * r, 11, 5, a + 1.1, 0, 6.283), STONE, 195, 1.6); }
    // Inlaid star.
    p.rect(at(CELL.star) - 64, y, 128, h, RED, 130);
    p.fill(() => p.star(at(CELL.star), m, 54), WHITE, 165);
    p.fill(() => p.star(at(CELL.star), m, 34), RED, 140);
    p.fill(() => p.g.arc(at(CELL.star), m, 11, 0, 6.283), WHITE, 170);
    // Tricolour.
    const fx = at(CELL.flag) - 64;
    for (const [i, c] of ['#e8761f', '#eeece4', '#15713a'].entries()) p.rect(fx, y + (i * h) / 3, 128, h / 3 + 1, c, 140);
    p.stroke(() => p.g.arc(fx + 64, m, 17, 0, 6.283), '#1c2d78', 140, 2.5);
    for (let i = 0; i < 24; i++) p.stroke(() => { p.g.moveTo(fx + 64, m); p.g.lineTo(fx + 64 + Math.cos((i / 24) * 6.283) * 17, m + Math.sin((i / 24) * 6.283) * 17); }, '#1c2d78', 140, 0.9);
    // Name board of the gurdwara: blue, in Gurmukhi and English.
    const bx = CELL.board * 128;
    p.rect(bx, y, 256, h, '#1a3f8f', 150);
    p.stroke(() => p.g.rect(bx + 6, y + 6, 244, h - 12), '#e8c24a', 150, 3);
    p.c.fillStyle = '#ffffff';
    p.c.textAlign = 'center';
    p.c.textBaseline = 'middle';
    p.c.font = '700 27px "Noto Sans Gurmukhi", "Raavi", sans-serif';
    p.c.fillText('ਗੁਰਦੁਆਰਾ ਸੀਸ ਗੰਜ ਸਾਹਿਬ', bx + 128, y + 44, 226);
    p.c.font = '700 21px Arial, sans-serif';
    p.c.fillText('GURDWARA SIS GANJ SAHIB', bx + 128, y + 84, 226);
    // Khanda on saffron.
    const kx = at(CELL.khanda);
    p.rect(kx - 64, y, 128, h, '#e88a1c', 140);
    p.stroke(() => p.g.arc(kx, m, 22, 0, 6.283), '#1a2f78', 140, 5);
    p.stroke(() => { p.g.moveTo(kx, m - 46); p.g.lineTo(kx, m + 40); }, '#1a2f78', 140, 7);
    for (const s of [-1, 1]) p.stroke(() => { p.g.moveTo(kx + s * 26, m - 34); p.g.quadraticCurveTo(kx + s * 56, m + 12, kx + s * 4, m + 42); }, '#1a2f78', 140, 6);
  },
};

/** Courses of dressed stone over an area: a tone for each block and a fine joint. `rows` a height, `n` a width. */
function ashlar(p: Carver, x: number, y: number, w: number, h: number, rows: number, n: number, depth: number) {
  const { c, h: H, rnd } = p, rh = h / rows;
  for (let j = 0; j < rows; j++) {
    const cuts = Array.from({ length: n }, (_, i) => ((i + (j % 2) * 0.5 + (rnd() - 0.5) * 0.36) / n) * w);
    cuts.forEach((a, i) => {
      const b = i + 1 < n ? cuts[i + 1] : cuts[0] + w, v = (rnd() - 0.5) * 2;
      for (const o of b > w ? [0, -w] : [0]) {
        c.fillStyle = v > 0 ? `rgba(255,244,228,${v * depth * 0.5})` : `rgba(48,24,18,${-v * depth * 0.6})`;
        c.fillRect(x + a + o, y + j * rh, b - a, rh);
        H.fillStyle = grey(150 + v * 16);
        H.fillRect(x + a + o, y + j * rh, b - a, rh);
      }
    });
    for (const g of [c, H]) {
      g.fillStyle = g === c ? `rgba(40,24,18,${depth})` : grey(100);
      g.fillRect(x, y + j * rh, w, 1.4);
      for (const a of cuts) g.fillRect(x + ((a + w) % w), y + j * rh, 1.4, rh);
    }
  }
}

/** Stains that run down from every so often, wrapped round a repeating picture. */
function runs(c: G, w: number, h: number, rnd: Rnd, n: number, rgb: string, a: number) {
  for (let i = 0; i < n; i++) {
    const x = rnd() * w, y0 = rnd() * h, l = h * (0.2 + rnd() * 0.6), s = 3 + rnd() * 22;
    for (const oy of [0, -h]) for (const ox of [0, -w]) {
      const g = c.createLinearGradient(0, y0 + oy, 0, y0 + oy + l);
      g.addColorStop(0, `rgba(${rgb},0)`);
      g.addColorStop(0.12, `rgba(${rgb},${a * (0.4 + rnd() * 0.6)})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = g;
      c.fillRect(x + ox, y0 + oy, s, l);
    }
  }
}

/** 4 m of red sandstone ashlar: tight joints, pink to brown stones, rain stains. */
function redstone(p: Carver, s: number) {
  p.rect(0, 0, s, s, '#a5563f', 150);
  const { c, rnd } = p;
  ashlar(p, 0, 0, s, s, 9, 5, 0.26);
  // Some stones pinker, some buff.
  for (let i = 0; i < 12; i++) p.rect(Math.floor(rnd() * 5) * (s / 5), Math.floor(rnd() * 9) * (s / 9) + 1, s / 6, s / 9 - 2, rnd() < 0.5 ? 'rgba(190,124,98,0.2)' : 'rgba(120,52,46,0.18)', null);
  runs(c, s, s, rnd, 20, '44,30,26', 0.28);
  runs(c, s, s, rnd, 8, '214,170,140', 0.16);
  p.age(0, 0, s, s, 0, 0.13);
}

/** 4 m of pale slabs: marble when left white, India Gate's sandstone when tinted buff. */
function slabs(p: Carver, s: number) {
  p.rect(0, 0, s, s, '#eeebe3', 160);
  ashlar(p, 0, 0, s, s, 8, 3, 0.13);
  const { c, rnd } = p;
  for (let i = 0; i < 9; i++) {
    let x = rnd() * s, y = rnd() * s;
    c.strokeStyle = `rgba(128,122,116,${0.07 + rnd() * 0.12})`;
    c.lineWidth = 1 + rnd() * 2;
    c.beginPath();
    c.moveTo(x, y);
    for (let k = 0; k < 9; k++) c.lineTo((x += 8 + rnd() * 16), (y += (rnd() - 0.4) * 18));
    c.stroke();
  }
  runs(c, s, s, rnd, 12, '96,84,70', 0.14);
  p.age(0, 0, s, s, 0, 0.05);
}

/** 4 m of old rubble and dressed stone with what is left of its plaster. Tint. */
function oldstone(p: Carver, s: number) {
  p.rect(0, 0, s, s, '#a9a299', 130);
  const { c, rnd } = p, rows = 13;
  for (let j = 0; j < rows; j++) {
    let x = -rnd() * 30;
    const y = (j * s) / rows, rh = s / rows, first = x;
    while (x < s) {
      const w = Math.min(rh * (0.8 + rnd() * 1.9), s + first - x + 40), v = 172 + (rnd() - 0.5) * 62, warm = rnd() * 14;
      for (const o of [0, s, -s]) {
        if (x + o > s || x + w + o < 0) continue;
        const q = 1.6 + rnd() * 1.4;
        p.raised(() => p.g.roundRect(x + o + q, y + q, w - q * 2, rh - q * 2, 4), `rgb(${v + warm},${v},${v - warm})`, 150 + rnd() * 70, 1.4);
      }
      x += w;
    }
  }
  // Plaster still on, in broad patches with ragged edges.
  for (let i = 0; i < 16; i++) {
    const cx = rnd() * s, cy = rnd() * s, R = 26 + rnd() * 60, lobes = Array.from({ length: 13 }, () => 0.62 + rnd() * 0.5);
    for (const ox of [0, s, -s]) for (const oy of [0, s, -s]) {
      if (cx + ox < -R || cx + ox > s + R || cy + oy < -R || cy + oy > s + R) continue;
      p.fill(() => { lobes.forEach((l, k) => { const a = (k / 13) * 6.283; p.g[k ? 'lineTo' : 'moveTo'](cx + ox + Math.cos(a) * R * l, cy + oy + Math.sin(a) * R * l * 0.8); }); p.g.closePath(); }, `rgba(206,200,190,0.8)`, 205);
    }
  }
  runs(c, s, s, rnd, 34, '40,36,32', 0.42);
  runs(c, s, s, rnd, 10, '232,224,208', 0.2);
  p.age(0, 0, s, s, 0, 0.16);
}

/**
 * Floodlighting: the surface's own colour given off in warm light, brightest a few metres up and
 * fading with height; roofs and floors, which face away from lamps at the foot, stay dark.
 * (`airU.night` is the sky's own 0..1, so there is nothing to switch.) Ordinary buildings use some of
 * these stones too: only surfaces whose v lies 64 repeats up are lit (`floodlit` in landmarks-kit.ts).
 *
 * One graph for all four materials: three.js tells programs apart by whether a standard material has
 * an emissiveNode, not by which, so different graphs would be mixed up (and one program is cheaper).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const floodlight = (() => {
  const y = (positionWorld as any).y, up = (normalWorld as any).y;
  const reach = smoothstep(0.4, 3.5, y).mul(mix(1, 0.42, smoothstep(6, 48, y)));
  const lit = reach.mul(smoothstep(0.3, 0.98, up).oneMinus()).mul((airU.night as any).mul(0.95)).mul(step(32, (uv() as any).y));
  return (diffuseColor as any).rgb.mul(vec3(1, 0.66, 0.34)).mul(lit);
})();

/** Makes the four stone materials: `std(id, params)` is createMapMaterials' own maker. */
export function monumentMaterials(renderer: THREE.WebGPURenderer, T: MonumentTools, ids: { redstone: number; marble: number; carving: number; oldstone: number }, std: (id: number, p: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial) {
  const make = (id: number, w: number, h: number, paint: (p: Carver) => void, seed: number, strength: number, roughness: number) => {
    const c = canvas(w, h), H = canvas(w, h);
    paint(new Carver(c, H, T.rng(seed)));
    const m = std(id, { map: T.canvasTex(renderer, c.canvas), normalMap: T.normalFrom(renderer, T.canvasTex(renderer, H.canvas, false), strength), roughness });
    (m as unknown as { emissiveNode: unknown }).emissiveNode = floodlight;
    return m;
  };
  make(ids.redstone, 512, 512, (p) => redstone(p, 512), 15, 1.1, 0.82);
  make(ids.marble, 512, 512, (p) => slabs(p, 512), 16, 0.7, 0.5);
  make(ids.oldstone, 512, 512, (p) => oldstone(p, 512), 24, 1.5, 0.92);
  make(ids.carving, SHEET_W, SHEET_H, (p) => {
    for (const k of Object.keys(BAND) as Band[]) {
      const { y, h } = BAND[k];
      for (const g of [p.c, p.h]) {
        g.save();
        g.beginPath();
        g.rect(0, y, W, h);
        g.clip();
      }
      PAINT[k](p, y, h);
      for (const g of [p.c, p.h]) g.restore();
    }
  }, 25, 1.3, 0.72);
}

/** A merlon (kangura): a blade with a pointed head, half extents 1, foot at y = 0. No underside. */
export function merlonGeometry() {
  const s = new THREE.Shape([[-1, 0], [1, 0], [1, 1.25], [0, 2], [-1, 1.25]].map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: 2, bevelEnabled: false }).translate(0, 0, -1);
  // (The face on the wall is never seen.)
  const pos = g.getAttribute('position'), keep: number[] = [];
  for (let i = 0; i < pos.count; i += 3) if (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2) > 0.01) keep.push(i, i + 1, i + 2);
  const out = new THREE.BufferGeometry();
  for (const n of ['position', 'normal', 'uv']) {
    const a = g.getAttribute(n), v = new Float32Array(keep.length * a.itemSize);
    keep.forEach((q, i) => { for (let k = 0; k < a.itemSize; k++) v[i * a.itemSize + k] = a.getComponent(q, k); });
    out.setAttribute(n, new THREE.BufferAttribute(v, a.itemSize));
  }
  // (v 64 repeats up: floodlit.)
  const st = out.getAttribute('uv');
  for (let i = 0; i < st.count; i++) st.setXY(i, st.getX(i) * 0.12, st.getY(i) * 0.12 + 64);
  return out;
}
