import * as THREE from 'three/webgpu';
import { materialColor, mix, positionWorld, sin, smoothstep, texture, vec3, vec4 } from 'three/tsl';
import { farGround } from './farGround';
import { groundNodes } from './groundNodes';
import { applyWaterNodes } from '../../env/Water';
import { monumentMaterials } from './monumentTextures';

/**
 * Materials for map tiles, indexed by the ids in scripts/map/mesh.ts (MAT).
 * Textures are painted procedurally on canvases at load (no downloads) and
 * follow the UV conventions documented there. Most materials are tinted by
 * vertex colour; flat-faced ones are flat-shaded (their tiles carry no normals).
 */

export const MAT = {
  asphalt: 0, paving: 1, sandstonePave: 2, paint: 3, concrete: 4, shutters: 5, facadeA: 6, facadeB: 7,
  roof: 8, tank: 9, grass: 10, water: 11, ballast: 12, steel: 13, redstone: 14, marble: 15, arches: 16,
  stripes: 17, kerb: 18, dome: 19, cable: 20, grime: 21, dirt: 22, carving: 23, oldstone: 24,
} as const;
const SMOOTH = new Set<number>([MAT.steel, MAT.redstone, MAT.marble, MAT.arches, MAT.stripes, MAT.dome, MAT.carving, MAT.oldstone]);

/** `e`, when given, is a second canvas for the emissive (night-lit) layer. */
type Painter = (g: CanvasRenderingContext2D, w: number, h: number, rnd: () => number, e?: CanvasRenderingContext2D) => void;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTex(renderer: THREE.WebGPURenderer, c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(16, renderer.getMaxAnisotropy());
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/**
 * Painters draw in logical pixels; the canvas is TEX_SCALE times larger so
 * edges, text and fine noise stay crisp up close (same layout, more texels).
 */
const TEX_SCALE = 2;
/**
 * Painted on the CPU: most of these are read back once for their normal map, and copying a canvas
 * back from the GPU costs about 20 times as much (the biggest single cost of loading the game).
 */
const CPU: CanvasRenderingContext2DSettings = { willReadFrequently: true };

function tex(renderer: THREE.WebGPURenderer, w: number, h: number, paint: Painter, seed = 1, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w * TEX_SCALE;
  c.height = h * TEX_SCALE;
  const g = c.getContext('2d', CPU)!;
  g.scale(TEX_SCALE, TEX_SCALE);
  paint(g, w, h, rng(seed));
  return canvasTex(renderer, c, srgb);
}

/** Colour map plus a matching emissive map (lit windows, glowing signs). */
function tex2(renderer: THREE.WebGPURenderer, w: number, h: number, paint: Painter, seed = 1, k = TEX_SCALE) {
  const c = document.createElement('canvas'), e = document.createElement('canvas');
  c.width = e.width = w * k;
  c.height = e.height = h * k;
  const eg = e.getContext('2d', CPU)!;
  eg.scale(k, k);
  eg.fillStyle = '#000';
  eg.fillRect(0, 0, w, h);
  const g = c.getContext('2d', CPU)!;
  g.scale(k, k);
  paint(g, w, h, rng(seed), eg);
  return [canvasTex(renderer, c), canvasTex(renderer, e)] as const;
}

/**
 * Normal map from a painted texture, reading luminance as height (dark is
 * recessed: mortar joints, window reveals, cracks; light stands proud: ledges,
 * sills, stones). Sobel gradients, wrapped at the edges like the texture.
 */
function normalFrom(renderer: THREE.WebGPURenderer, t: THREE.Texture, strength = 2) {
  const src = t.image as HTMLCanvasElement;
  const w = src.width, h = src.height;
  const k = scaleOf.get(t) ?? TEX_SCALE;
  const px = src.getContext('2d')!.getImageData(0, 0, w, h).data;
  const H = new Float32Array(w * h);
  for (let i = 0, j = 0; i < w * h; i++, j += 4) H[i] = (px[j] * 0.3 + px[j + 1] * 0.59 + px[j + 2] * 0.11) / 255;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', CPU)!;
  const out = g.createImageData(w, h);
  const o8 = out.data, st = strength * k;
  for (let y = 0, o = 0; y < h; y++) {
    // Rows above, here and below (offsets into H), and the columns either side, wrapping round.
    const row = y * w, up = (y ? y - 1 : h - 1) * w, down = (y + 1 < h ? y + 1 : 0) * w;
    for (let x = 0; x < w; x++, o += 4) {
      const L = x ? x - 1 : w - 1, R = x + 1 < w ? x + 1 : 0;
      const ul = H[up + L], ur = H[up + R], dl = H[down + L], dr = H[down + R];
      const dx = ur + 2 * H[row + R] + dr - ul - 2 * H[row + L] - dl;
      const dy = dl + 2 * H[down + x] + dr - ul - 2 * H[up + x] - ur;
      // Canvas y runs down while texture v runs up, hence +dy.
      const nx = -dx * st, ny = dy * st, l = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      o8[o] = (nx * l * 0.5 + 0.5) * 255;
      o8[o + 1] = (ny * l * 0.5 + 0.5) * 255;
      o8[o + 2] = (l * 0.5 + 0.5) * 255;
      o8[o + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  const n = canvasTex(renderer, c, false);
  n.repeat.copy(t.repeat);
  return n;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i <= 10 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));

/** Mean of a painted texture's green (linear light), from every 7th texel. */
function meanOf(t: THREE.Texture) {
  const c = t.image as HTMLCanvasElement, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let sum = 0, n = 0;
  for (let i = 1; i < d.length; i += 28, n++) sum += LINEAR[d[i]];
  return sum / n;
}

/** The road picture: clean asphalt, and in its alpha how much wear darkens (below half) or lightens each spot; its relief is the clean one's. */
function asphaltTex(renderer: THREE.WebGPURenderer) {
  const rnd = rng(1), W = 512, canvas = () => {
    const c = document.createElement('canvas');
    c.width = c.height = W * TEX_SCALE;
    const g = c.getContext('2d', CPU)!;
    return { c, g };
  };
  const a = canvas(), b = canvas(), S = W * TEX_SCALE;
  a.g.scale(TEX_SCALE, TEX_SCALE);
  asphalt(a.g, W, W, rnd);
  b.g.drawImage(a.c, 0, 0);
  b.g.scale(TEX_SCALE, TEX_SCALE);
  asphaltWear(b.g, W, W, rnd);
  const clean = canvasTex(renderer, a.c), normal = normalFrom(renderer, clean, 0.35);
  // (Seen at a slant, relief has faded out before the finest filtering would show.)
  normal.anisotropy = 4;
  const px = a.g.getImageData(0, 0, S, S).data, worn = b.g.getImageData(0, 0, S, S).data;
  // (Bottom row first, as a canvas is handed to the graphics chip.)
  const out = new Uint8Array(px.length);
  for (let y = 0; y < S; y++)
    for (let x = 0, i = y * S * 4, o = (S - 1 - y) * S * 4; x < S; x++, i += 4, o += 4) {
      out[o] = px[i];
      out[o + 1] = px[i + 1];
      out[o + 2] = px[i + 2];
      out[o + 3] = Math.min(255, (127.5 * (LINEAR[worn[i + 1]] + 0.002)) / (LINEAR[px[i + 1]] + 0.002));
    }
  const map = new THREE.DataTexture(out, S, S);
  Object.assign(map, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, colorSpace: THREE.SRGBColorSpace, anisotropy: clean.anisotropy, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
  return { map, normal, mean: meanOf(clean) };
}

/** Canvas scale of textures painted at other than TEX_SCALE (for the normal-map strength). */
const scaleOf = new WeakMap<THREE.Texture, number>();

const lit = rng(99);

function noise(g: CanvasRenderingContext2D, w: number, h: number, rnd: () => number, n: number, base: number, spread: number, size = 2, alpha = 1) {
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Math.min(255, base + (rnd() - 0.5) * spread));
    g.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    g.fillRect(rnd() * w, rnd() * h, size, size);
  }
}

function stains(g: CanvasRenderingContext2D, w: number, h: number, rnd: () => number, n: number, color: string) {
  for (let i = 0; i < n; i++) {
    const x = rnd() * w, y = rnd() * h, r = 10 + rnd() * 40;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

/** 8 m of clean bitumen (u across the road from its left edge, v along it): fine dark aggregate with lighter stones. */
const asphalt: Painter = (g, w, h, rnd) => {
  g.fillStyle = '#4a4a4a';
  g.fillRect(0, 0, w, h);
  // Aggregate: many tiny chips, a few light stones.
  for (let i = 0; i < 60000; i++) {
    const v = 50 + rnd() * 40;
    g.fillStyle = `rgb(${v},${v - 1},${v - 3})`;
    g.fillRect(rnd() * w, rnd() * h, 1 + rnd(), 1 + rnd());
  }
  for (let i = 0; i < 2500; i++) {
    const v = 95 + rnd() * 40;
    g.fillStyle = `rgba(${v},${v - 4},${v - 10},${0.3 + rnd() * 0.4})`;
    g.fillRect(rnd() * w, rnd() * h, 1.5, 1.5);
  }
};

/** What years in Delhi do to it: sun-bleached and oily areas, sealed cracks, square-cut repair patches, settled dust. */
const asphaltWear: Painter = (g, w, h, rnd) => {
  // Large-scale tone variation (resurfacing, sun-bleaching).
  for (let i = 0; i < 10; i++) {
    const x = rnd() * w, y = rnd() * h, r = 60 + rnd() * 140;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const light = rnd() < 0.5;
    grad.addColorStop(0, light ? 'rgba(140,135,125,0.14)' : 'rgba(20,20,22,0.18)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Repair patches: square-cut, a different age of bitumen, with a sealed edge.
  for (let i = 0; i < 4; i++) {
    const pw = 40 + rnd() * 110, ph = 30 + rnd() * 90, x = rnd() * (w - pw), y = rnd() * h;
    const dark = rnd() < 0.6;
    g.fillStyle = dark ? 'rgba(28,28,30,0.55)' : 'rgba(120,116,108,0.3)';
    g.fillRect(x, y, pw, ph);
    for (let k = 0; k < pw * ph * 0.25; k++) {
      const v = dark ? 30 + rnd() * 30 : 90 + rnd() * 40;
      g.fillStyle = `rgba(${v},${v},${v},0.6)`;
      g.fillRect(x + rnd() * pw, y + rnd() * ph, 1.2, 1.2);
    }
    g.strokeStyle = 'rgba(12,12,12,0.8)';
    g.lineWidth = 1.6;
    g.strokeRect(x, y, pw, ph);
  }
  // Cracks: wandering lines, many sealed with glossy black tar.
  for (let i = 0; i < 9; i++) {
    let x = rnd() * w, y = rnd() * h, a = rnd() * Math.PI * 2;
    const sealed = rnd() < 0.6;
    g.strokeStyle = sealed ? 'rgba(8,8,8,0.85)' : 'rgba(20,20,20,0.7)';
    g.lineWidth = sealed ? 2.6 : 0.9;
    g.beginPath();
    g.moveTo(x, y);
    const n = 8 + Math.floor(rnd() * 18);
    for (let k = 0; k < n; k++) {
      a += (rnd() - 0.5) * 1.2;
      x += Math.cos(a) * 6;
      y += Math.sin(a) * 6;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // Oil drips and dust.
  stains(g, w, h, rnd, 10, 'rgba(10,10,12,0.22)');
  stains(g, w, h, rnd, 8, 'rgba(150,130,100,0.12)');
};

/**
 * 2 m of footpath in concrete pavers laid basket-weave (0.25 x 0.125 m, pairs turned alternately),
 * mostly grey with red ones mixed in, bevelled edges and dust in the joints; sunken, cracked and
 * missing pavers, worn smooth where people walk, paan stains and gum.
 */
const paving: Painter = (g, w, h, rnd) => {
  // Joint colour (sand and dust).
  g.fillStyle = '#5f5a50';
  g.fillRect(0, 0, w, h);
  const B = w / 8; // one basket block (two pavers), 0.25 m
  const brick = (x: number, y: number, bw: number, bh: number) => {
    const r = rnd();
    const v = (rnd() - 0.5) * 26;
    const missing = r < 0.012;
    const sunk = !missing && r < 0.05;
    if (missing) {
      // Bare sand and grit where a paver has gone.
      g.fillStyle = `rgb(${118 + v},${100 + v},${76 + v})`;
      g.fillRect(x + 0.6, y + 0.6, bw - 1.2, bh - 1.2);
      for (let k = 0; k < 14; k++) {
        g.fillStyle = `rgba(${70 + rnd() * 60},${60 + rnd() * 50},${45 + rnd() * 40},0.8)`;
        g.fillRect(x + rnd() * bw, y + rnd() * bh, 1.2, 1.2);
      }
      return;
    }
    const red = rnd() < 0.16, dark = !red && rnd() < 0.1;
    const base = red ? [152 + v, 86 + v * 0.7, 70 + v * 0.6] : dark ? [118 + v, 115 + v, 110 + v] : [166 + v, 162 + v, 152 + v];
    const k = sunk ? 0.82 : 1;
    g.fillStyle = `rgb(${base[0] * k},${base[1] * k},${base[2] * k})`;
    g.fillRect(x + 0.7, y + 0.7, bw - 1.4, bh - 1.4);
    // Bevel: light top-left, dark bottom-right edges (read as relief by the normal map).
    g.fillStyle = 'rgba(255,255,245,0.16)';
    g.fillRect(x + 0.7, y + 0.7, bw - 1.4, 1);
    g.fillRect(x + 0.7, y + 0.7, 1, bh - 1.4);
    g.fillStyle = 'rgba(20,18,14,0.28)';
    g.fillRect(x + 0.7, y + bh - 1.7, bw - 1.4, 1);
    g.fillRect(x + bw - 1.7, y + 0.7, 1, bh - 1.4);
    if (rnd() < 0.06) {
      // A crack across the paver.
      g.strokeStyle = 'rgba(45,40,35,0.75)';
      g.lineWidth = 0.6;
      g.beginPath();
      g.moveTo(x + rnd() * bw, y + 0.7);
      g.lineTo(x + rnd() * bw, y + bh - 0.7);
      g.stroke();
    }
  };
  for (let j = 0; j < 8; j++)
    for (let i = 0; i < 8; i++) {
      const x = i * B, y = j * B;
      if ((i + j) % 2) {
        brick(x, y, B, B / 2);
        brick(x, y + B / 2, B, B / 2);
      } else {
        brick(x, y, B / 2, B);
        brick(x + B / 2, y, B / 2, B);
      }
    }
  g.globalCompositeOperation = 'multiply';
  noise(g, w, h, rnd, 6000, 215, 60, 1.2);
  stains(g, w, h, rnd, 12, 'rgba(95,80,58,0.3)');
  stains(g, w, h, rnd, 6, 'rgba(40,35,30,0.28)');
  g.globalCompositeOperation = 'source-over';
  // Worn, dusty and smoothed where feet go (a broad band, lighter).
  stains(g, w, h, rnd, 6, 'rgba(190,180,160,0.16)');
  // Paan stains and gum spots, the odd leaf.
  for (let i = 0; i < 7; i++) {
    g.fillStyle = `rgba(${120 + rnd() * 40},20,20,${0.25 + rnd() * 0.25})`;
    g.beginPath();
    g.ellipse(rnd() * w, rnd() * h, 2 + rnd() * 5, 1.5 + rnd() * 4, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 30; i++) {
    g.fillStyle = 'rgba(40,40,40,0.35)';
    g.beginPath();
    g.arc(rnd() * w, rnd() * h, 0.8 + rnd() * 1.2, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 8; i++) {
    g.fillStyle = `rgba(${110 + rnd() * 50},${100 + rnd() * 40},40,0.6)`;
    g.save();
    g.translate(rnd() * w, rnd() * h);
    g.rotate(rnd() * 6.28);
    g.beginPath();
    g.ellipse(0, 0, 3, 1.2, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
};

const sandstonePave: Painter = (g, w, h, rnd) => {
  g.fillStyle = '#8a4a3a';
  g.fillRect(0, 0, w, h);
  const rows = 4;
  for (let j = 0; j < rows; j++) {
    let x = j % 2 ? -w / 6 : 0;
    while (x < w) {
      const sw = w / 3 + (rnd() - 0.5) * 20;
      const v = (rnd() - 0.5) * 22;
      g.fillStyle = `rgb(${172 + v},${96 + v},${76 + v})`;
      g.fillRect(x + 2, (j * h) / rows + 2, sw - 4, h / rows - 4);
      x += sw;
    }
  }
  noise(g, w, h, rnd, 5000, 140, 60, 2, 0.35);
};

const concrete: Painter = (g, w, h, rnd) => {
  g.fillStyle = '#a4a09a';
  g.fillRect(0, 0, w, h);
  noise(g, w, h, rnd, 9000, 160, 40, 2);
  // Air holes and grit. (Stains and streaks are put on by place, not here: they gave the repeat away.)
  noise(g, w, h, rnd, 900, 90, 50, 1, 0.5);
  stains(g, w, h, rnd, 10, 'rgba(70,65,60,0.05)');
  g.strokeStyle = 'rgba(60,60,60,0.35)';
  g.lineWidth = 1.4;
  g.strokeRect(0, 0, w, h);
};

/**
 * Bazaar shopfronts. Names are generic family/trade names (no real brands):
 * [type, English, Devanagari, product line].
 */
type ShopType = 'sweets' | 'cloth' | 'steel' | 'electric' | 'medical' | 'jewel' | 'kirana' | 'shoes' | 'mobile' | 'cards' | 'spice';
const SHOPS: [ShopType, string, string, string][] = [
  ['sweets', 'SHARMA SWEETS', 'शर्मा स्वीट्स', 'Pure Desi Ghee Mithai • Namkeen'],
  ['sweets', 'AGARWAL MISHTHAN BHANDAR', 'अग्रवाल मिष्ठान भंडार', 'Sweets • Samosa • Kachori'],
  ['sweets', 'GUPTA SWEETS & BAKERS', 'गुप्ता स्वीट्स', 'Cakes • Rusk • Sweets'],
  ['cloth', 'JAIN SAREE KENDRA', 'जैन साड़ी केंद्र', 'Sarees • Lehenga • Suits'],
  ['cloth', 'KAPOOR TEXTILES', 'कपूर टेक्सटाइल्स', 'Suiting • Shirting • Wholesale'],
  ['cloth', 'MEHTA SUIT HOUSE', 'मेहता सूट हाउस', 'Ladies Suits • Dupatta'],
  ['cloth', 'BHATIA READYMADE', 'भाटिया रेडीमेड', 'Kids Wear • Jeans • Shirts'],
  ['steel', 'BANSAL BARTAN BHANDAR', 'बंसल बर्तन भंडार', 'Steel • Aluminium • Copper'],
  ['steel', 'GARG STEEL EMPORIUM', 'गर्ग स्टील एम्पोरियम', 'Utensils • Gift Items'],
  ['electric', 'ARORA ELECTRICALS', 'अरोड़ा इलेक्ट्रिकल्स', 'Wires • Fans • LED Lights'],
  ['electric', 'SETHI ELECTRIC CO.', 'सेठी इलेक्ट्रिक कं.', 'Switches • Inverters • Repair'],
  ['medical', 'NEW LIFE MEDICAL STORE', 'न्यू लाइफ मेडिकल स्टोर', 'Chemists & Druggists'],
  ['medical', 'SHIV CHEMISTS', 'शिव केमिस्ट', 'All Medicines Available • 24 Hrs'],
  ['jewel', 'KHANNA JEWELLERS', 'खन्ना ज्वैलर्स', 'Gold • Silver • Diamond'],
  ['jewel', 'SHREE RAM JEWELLERS', 'श्री राम ज्वैलर्स', 'Hallmarked Gold Ornaments'],
  ['jewel', 'SONI & SONS', 'सोनी एंड संस', 'Silver Payal • Chandi Bartan'],
  ['kirana', 'GOEL GENERAL STORE', 'गोयल जनरल स्टोर', 'Grocery • Dry Fruits • Daily Needs'],
  ['kirana', 'LALA KIRANA STORE', 'लाला किराना स्टोर', 'Atta • Dal • Chawal • Tel'],
  ['kirana', 'VERMA PROVISION STORE', 'वर्मा प्रोविजन स्टोर', 'Wholesale & Retail'],
  ['shoes', 'CHAWLA SHOE HOUSE', 'चावला शू हाउस', 'Gents • Ladies • Kids Footwear'],
  ['shoes', 'NEW FASHION FOOTWEAR', 'न्यू फैशन फुटवियर', 'Juttis • Sandals • Chappals'],
  ['mobile', 'RAJ MOBILE POINT', 'राज मोबाइल पॉइंट', 'Mobiles • Recharge • Repair'],
  ['mobile', 'GALAXY TELECOM', 'गैलेक्सी टेलीकॉम', 'Accessories • Covers • Chargers'],
  ['cards', 'SACHDEVA CARD PALACE', 'सचदेवा कार्ड पैलेस', 'Wedding Cards • Printing'],
  ['cards', 'RASTOGI BOOK DEPOT', 'रस्तोगी बुक डिपो', 'Books • Stationery • Copies'],
  ['spice', 'MALHOTRA MASALA BHANDAR', 'मल्होत्रा मसाला भंडार', 'Pure Spices • Dry Fruits'],
  ['spice', 'HARI OM DRY FRUITS', 'हरि ओम ड्राई फ्रूट्स', 'Kaju • Badam • Kishmish'],
  ['electric', 'DELHI LIGHT HOUSE', 'दिल्ली लाइट हाउस', 'Jhoomar • Decorative Lights'],
  ['sweets', 'PURANI DILLI HALWAI', 'पुरानी दिल्ली हलवाई', 'Jalebi • Rabri • Lassi'],
  ['medical', 'JAI DURGA MEDICOS', 'जय दुर्गा मेडिकोज़', 'Medicines • Surgical Items'],
  ['cloth', 'SINGH CLOTH HOUSE', 'सिंह क्लॉथ हाउस', 'Bedsheets • Curtains • Towels'],
  ['kirana', 'BABA TRADERS', 'बाबा ट्रेडर्स', 'Plastic Goods • Crockery'],
];

/** Signboard background/text pairs: flex prints and old painted tin. */
const SIGNS: [string, string, string][] = [
  ['#c4161c', '#ffffff', '#ffd400'], ['#ffd400', '#c4161c', '#1a1a1a'], ['#0d47a1', '#ffffff', '#ffd400'],
  ['#1b5e20', '#ffffff', '#ffeb3b'], ['#ffffff', '#c4161c', '#0d47a1'], ['#6a1b1a', '#ffd54f', '#ffffff'],
  ['#ef6c00', '#ffffff', '#1a1a1a'], ['#4a148c', '#ffffff', '#ffd400'], ['#00695c', '#ffffff', '#ffe082'], ['#1a1a1a', '#ffd400', '#ffffff'],
];

const DEVA = "'Noto Sans Devanagari','Mangal','Lohit Devanagari','Nirmala UI',sans-serif";
const LATIN = "'Arial Black','Helvetica Neue',Arial,sans-serif";

/** Draws text squeezed to fit `maxW`. */
function fitText(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, font: string, size: number) {
  g.font = `bold ${size}px ${font}`;
  const m = g.measureText(text).width;
  g.save();
  g.translate(x, y);
  if (m > maxW) g.scale(maxW / m, 1);
  g.fillText(text, 0, 0);
  g.restore();
}

const hsl = (h: number, s: number, l: number, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

/** One 3 m x 3.6 m shopfront at (x, y) in a w x h cell. */
function shopCell(g: CanvasRenderingContext2D, e: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rnd: () => number, idx: number) {
  const [type, en, hi, line] = SHOPS[idx % SHOPS.length];
  const [bg, fg, acc] = SIGNS[Math.floor(rnd() * SIGNS.length)];
  const m = h / 3.6; // px per metre
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  // Wall around the opening: dirty plaster, pillars at the party walls.
  g.fillStyle = hsl(35, 12, 62 + rnd() * 12);
  g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(70,60,50,0.25)';
  g.fillRect(x, y, 7, h);
  g.fillRect(x + w - 4, y, 4, h);

  // Signboard (0.8 m), sometimes old painted tin (faded) instead of a flex print.
  const sy = y + 4, sh = 0.82 * m, sx = x + 8, sw = w - 14;
  const tin = rnd() < 0.25;
  const grad = g.createLinearGradient(0, sy, 0, sy + sh);
  grad.addColorStop(0, bg);
  grad.addColorStop(1, tin ? bg : shade(bg, -0.18));
  g.fillStyle = grad;
  g.fillRect(sx, sy, sw, sh);
  g.strokeStyle = acc;
  g.lineWidth = 2;
  g.strokeRect(sx + 2.5, sy + 2.5, sw - 5, sh - 5);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const logo = rnd() < 0.45 || type === 'medical';
  const tx = logo ? sx + sw * 0.58 : sx + sw / 2, tw = logo ? sw * 0.76 : sw - 14;
  const hiFirst = rnd() < 0.5;
  g.fillStyle = fg;
  fitText(g, hiFirst ? hi : en, tx, sy + sh * 0.42, tw, hiFirst ? DEVA : LATIN, hiFirst ? 22 : 18);
  g.fillStyle = acc;
  fitText(g, hiFirst ? en : hi, tx, sy + sh * 0.7, tw, hiFirst ? LATIN : DEVA, hiFirst ? 12 : 14);
  g.fillStyle = fg;
  fitText(g, `${line}   Mob. 98${Math.floor(rnd() * 9)}${Math.floor(1e6 + rnd() * 8.9e6)}`, sx + sw / 2, sy + sh * 0.92, sw - 10, 'Arial,sans-serif', 7.5);
  if (logo) {
    const cx = sx + sw * 0.1 + 2, cy = sy + sh / 2, r = sh * 0.32;
    g.fillStyle = type === 'medical' ? '#ffffff' : acc;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = type === 'medical' ? '#1f9d3a' : bg;
    if (type === 'medical') {
      g.fillRect(cx - r * 0.2, cy - r * 0.65, r * 0.4, r * 1.3);
      g.fillRect(cx - r * 0.65, cy - r * 0.2, r * 1.3, r * 0.4);
    } else fitText(g, hi.slice(0, 2), cx, cy + r * 0.35, r * 1.5, DEVA, r * 1.1);
  }
  if (tin) {
    // Faded, rust-streaked tin.
    g.fillStyle = 'rgba(255,250,235,0.22)';
    g.fillRect(sx, sy, sw, sh);
    for (let k = 0; k < 5; k++) {
      g.fillStyle = `rgba(110,60,30,${0.15 + rnd() * 0.2})`;
      g.fillRect(sx + rnd() * sw, sy + sh * 0.5, 1.5 + rnd() * 2, sh * 0.5 + rnd() * 10);
    }
  }
  // Night: back-lit flex glows, painted tin doesn't.
  if (!tin && lit() < 0.7) {
    e.globalAlpha = 0.8;
    e.drawImage(g.canvas, sx * TEX_K, sy * TEX_K, sw * TEX_K, sh * TEX_K, sx, sy, sw, sh);
    e.globalAlpha = 1;
  }

  // Lintel and the rolled-shutter box.
  const oy = sy + sh + 4, ox = x + 13, ow = w - 24, oh = y + h - 0.32 * m - oy;
  g.fillStyle = '#6b6660';
  g.fillRect(ox - 3, oy - 3, ow + 6, 5);
  const state = rnd();
  const open = state < 0.62, half = !open && state < 0.72;
  if (open || half) interior(g, e, ox, oy, ow, oh, type, rnd);
  if (!open) shutter(g, ox, half ? oy : oy, ow, half ? oh * (0.3 + rnd() * 0.25) : oh, rnd);
  else {
    g.fillStyle = '#4d4f52';
    g.fillRect(ox, oy, ow, 6);
  }
  // Plinth step (otla): worn concrete with dirt along the bottom.
  const py = y + h - 0.32 * m;
  g.fillStyle = '#8f8a80';
  g.fillRect(x, py, w, h - (py - y));
  g.fillStyle = 'rgba(40,35,30,0.35)';
  g.fillRect(x, py, w, 2);
  g.fillStyle = 'rgba(90,75,55,0.35)';
  g.fillRect(x, y + h - 6, w, 6);
  // Grime, posters on the pillars.
  if (rnd() < 0.35) {
    g.fillStyle = hsl(rnd() * 360, 60, 70);
    g.fillRect(x + 1, oy + oh * 0.3, 6, 14);
  }
  g.restore();
}

function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(c * (1 + k))));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

/** Corrugated rolling shutter, painted or bare, with rust, a handle and padlocks. */
function shutter(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rnd: () => number) {
  const cols = [[128, 130, 128], [96, 122, 108], [70, 98, 140], [130, 60, 52], [150, 140, 110]];
  const c = cols[Math.floor(rnd() * cols.length)];
  for (let yy = y; yy < y + h; yy += 3) {
    const v = (Math.floor((yy - y) / 3) % 2) * 16;
    g.fillStyle = `rgb(${c[0] + v},${c[1] + v},${c[2] + v})`;
    g.fillRect(x, yy, w, 3);
  }
  // Rust and dirt streaks, heavier towards the bottom.
  for (let k = 0; k < 10; k++) {
    const sx = x + rnd() * w, len = h * (0.2 + rnd() * 0.6);
    const grad = g.createLinearGradient(0, y + h - len, 0, y + h);
    grad.addColorStop(0, 'rgba(110,60,30,0)');
    grad.addColorStop(1, `rgba(110,60,30,${0.2 + rnd() * 0.3})`);
    g.fillStyle = grad;
    g.fillRect(sx, y + h - len, 2 + rnd() * 5, len);
  }
  g.fillStyle = 'rgba(30,30,30,0.4)';
  g.fillRect(x, y, 2, h);
  g.fillRect(x + w - 2, y, 2, h);
  // Bottom bar, handle and padlocks.
  g.fillStyle = '#3c3c3c';
  g.fillRect(x, y + h - 5, w, 5);
  g.fillStyle = '#2a2a2a';
  g.fillRect(x + w / 2 - 6, y + h - 12, 12, 4);
  if (h > 60) {
    g.fillStyle = '#c8a030';
    for (const px of [x + 6, x + w - 12]) g.fillRect(px, y + h - 11, 6, 7);
  }
  if (rnd() < 0.3) {
    // Pasted posters / painted ad.
    g.fillStyle = hsl(rnd() * 360, 55, 60, 0.85);
    g.fillRect(x + w * 0.2, y + h * 0.3, w * 0.25, h * 0.22);
    g.fillStyle = 'rgba(255,255,255,0.7)';
    g.fillRect(x + w * 0.22, y + h * 0.34, w * 0.2, 3);
  }
}

/** Shop interior seen through the opening, by trade, with tube lights. */
function interior(g: CanvasRenderingContext2D, e: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, type: ShopType, rnd: () => number) {
  const back = type === 'jewel' ? '#7a1220' : type === 'medical' ? '#e8eef0' : type === 'mobile' ? '#dfe6ee' : hsl(rnd() * 360, 25, 70);
  g.fillStyle = back;
  g.fillRect(x, y, w, h);
  // Depth: darker towards the floor and sides.
  const vg = g.createLinearGradient(x, 0, x + w, 0);
  vg.addColorStop(0, 'rgba(0,0,0,0.35)');
  vg.addColorStop(0.2, 'rgba(0,0,0,0)');
  vg.addColorStop(0.8, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = vg;
  g.fillRect(x, y, w, h);
  const rows = 7;
  const shelf = (yy: number) => {
    g.fillStyle = 'rgba(60,40,25,0.9)';
    g.fillRect(x + 4, yy, w - 8, 2.5);
  };
  const goods = (yy: number, hh: number, fn: (gx: number, gw: number) => void, n: number) => {
    for (let k = 0; k < n; k++) fn(x + 6 + (k * (w - 12)) / n, (w - 12) / n - 1.5);
    void yy; void hh;
  };
  for (let r = 0; r < rows; r++) {
    const yy = y + 10 + (r * (h * 0.62)) / rows, hh = (h * 0.62) / rows - 4;
    shelf(yy + hh);
    goods(yy, hh, (gx, gw) => {
      switch (type) {
        case 'cloth': g.fillStyle = hsl(rnd() * 360, 35 + rnd() * 30, 30 + rnd() * 25); g.fillRect(gx, yy + hh * 0.15, gw, hh * 0.85); g.fillStyle = 'rgba(255,215,0,0.5)'; g.fillRect(gx, yy + hh * 0.5, gw, 1); break;
        case 'steel': { const gr = g.createLinearGradient(gx, 0, gx + gw, 0); gr.addColorStop(0, '#8a9096'); gr.addColorStop(0.4, '#f2f4f6'); gr.addColorStop(1, '#6a7076'); g.fillStyle = gr; g.beginPath(); g.ellipse(gx + gw / 2, yy + hh * 0.6, gw * 0.48, hh * 0.42, 0, 0, Math.PI * 2); g.fill(); break; }
        case 'electric': g.fillStyle = rnd() < 0.5 ? '#f4f4f0' : hsl(210, 60, 45); g.fillRect(gx, yy + hh * 0.3, gw, hh * 0.7); break;
        case 'medical': g.fillStyle = hsl(rnd() * 360, 25, 68); g.fillRect(gx, yy + hh * 0.45, gw * 0.8, hh * 0.55); break;
        case 'jewel': g.fillStyle = 'rgba(255,215,120,0.9)'; g.beginPath(); g.arc(gx + gw / 2, yy + hh * 0.6, Math.min(gw, hh) * 0.22, 0, Math.PI * 2); g.fill(); break;
        case 'kirana': g.fillStyle = hsl(rnd() * 360, 45, 42); g.fillRect(gx, yy + hh * 0.35, gw * 0.9, hh * 0.65); break;
        case 'shoes': g.fillStyle = hsl(20 + rnd() * 20, 40, 15 + rnd() * 30); g.beginPath(); g.ellipse(gx + gw / 2, yy + hh * 0.8, gw * 0.45, hh * 0.2, 0, 0, Math.PI * 2); g.fill(); break;
        case 'mobile': g.fillStyle = rnd() < 0.5 ? '#222' : hsl(rnd() * 360, 50, 55); g.fillRect(gx + gw * 0.2, yy + hh * 0.3, gw * 0.6, hh * 0.65); break;
        case 'cards': g.fillStyle = rnd() < 0.5 ? hsl(rnd() * 60, 70, 45) : hsl(0, 70, 40); g.fillRect(gx, yy + hh * 0.1, gw * 0.9, hh * 0.9); g.fillStyle = 'rgba(255,215,0,0.6)'; g.fillRect(gx + gw * 0.3, yy + hh * 0.4, gw * 0.3, 2); break;
        case 'spice': g.fillStyle = ['#b8341c', '#e0a51c', '#6a4a2a', '#c8862a', '#3f6a2a'][Math.floor(rnd() * 5)]; g.fillRect(gx, yy + hh * 0.4, gw, hh * 0.6); break;
        default: g.fillStyle = hsl(rnd() * 50, 35, 38 + rnd() * 20); g.fillRect(gx, yy + hh * 0.4, gw * 0.85, hh * 0.6);
      }
    }, type === 'steel' || type === 'jewel' ? 8 : 14);
  }
  // Deep shop: falls off into shadow towards the back and top corners.
  g.fillStyle = 'rgba(20,14,10,0.28)';
  g.fillRect(x, y, w, h);
  // Counter / front display across the bottom.
  const cy = y + h * 0.66, ch = h * 0.34;
  if (type === 'sweets' || type === 'jewel' || type === 'mobile' || type === 'medical') {
    g.fillStyle = type === 'jewel' ? '#e8e2d0' : '#9fb8c2';
    g.fillRect(x + 2, cy, w - 4, ch);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(x + 2, cy, w - 4, 3);
    g.fillRect(x + 2, cy + ch * 0.45, w - 4, 1.5);
    if (type === 'sweets') {
      // Trays of sweets: jalebi, laddoo, barfi, rasgulla, gulab jamun.
      const sweets = ['#f08a1c', '#f2b01c', '#9fc23a', '#f4efe0', '#6a2a10', '#e05a8a'];
      for (let t = 0; t < 6; t++) {
        const tx = x + 6 + t * ((w - 12) / 6), c = sweets[(t + Math.floor(rnd() * 6)) % 6];
        g.fillStyle = '#c8ccd0';
        g.fillRect(tx, cy + 4, (w - 12) / 6 - 2, ch * 0.3);
        g.fillStyle = c;
        for (let k = 0; k < 6; k++) { g.beginPath(); g.arc(tx + 3 + (k % 3) * 4.5, cy + 7 + Math.floor(k / 3) * 4, 2, 0, Math.PI * 2); g.fill(); }
      }
    } else if (type === 'jewel') {
      for (let k = 0; k < 14; k++) { g.fillStyle = 'rgba(255,210,90,0.95)'; g.beginPath(); g.arc(x + 8 + rnd() * (w - 16), cy + 6 + rnd() * ch * 0.35, 1.5 + rnd() * 2, 0, Math.PI * 2); g.fill(); }
    }
  } else if (type === 'kirana' || type === 'spice') {
    // Open sacks of grain/spice at the front.
    for (let k = 0; k < 4; k++) {
      const sx = x + 4 + k * ((w - 8) / 4), sw = (w - 8) / 4 - 2;
      g.fillStyle = '#d8c8a0';
      g.beginPath();
      g.ellipse(sx + sw / 2, cy + ch * 0.6, sw / 2, ch * 0.42, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = type === 'spice' ? ['#b8341c', '#e0a51c', '#6a4a2a', '#c8862a'][k] : ['#f2ead8', '#e8c860', '#c89048', '#f4f0e8'][k];
      g.beginPath();
      g.ellipse(sx + sw / 2, cy + ch * 0.32, sw * 0.4, ch * 0.16, 0, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    g.fillStyle = 'rgba(70,50,35,0.95)';
    g.fillRect(x + 2, cy + ch * 0.2, w - 4, ch * 0.8);
  }
  // Goods hung across the entrance: sarees, snack strips, ladles, lights.
  if (type === 'cloth' && rnd() < 0.8) {
    for (const side of [0, 1]) {
      const hx = side ? x + w - 16 : x + 3;
      for (let k = 0; k < 2; k++) {
        g.fillStyle = hsl(rnd() * 360, 70, 45);
        g.fillRect(hx + k * 6, y + 6, 8, h * 0.8);
        g.fillStyle = 'rgba(255,210,80,0.85)';
        g.fillRect(hx + k * 6, y + 6 + h * 0.75, 8, 3);
      }
    }
  } else if (type === 'kirana') {
    for (let k = 0; k < 5; k++) {
      const hx = x + 6 + k * ((w - 12) / 5);
      for (let j = 0; j < 6; j++) { g.fillStyle = hsl((k * 70 + j * 10) % 360, 80, 50); g.fillRect(hx, y + 8 + j * 7, 7, 6); }
    }
  } else if (type === 'steel') {
    for (let k = 0; k < 7; k++) { g.fillStyle = '#d0d4d8'; g.fillRect(x + 8 + k * ((w - 16) / 7), y + 6, 1.5, 16); g.beginPath(); g.arc(x + 8.75 + k * ((w - 16) / 7), y + 24, 3, 0, Math.PI * 2); g.fill(); }
  }
  // Tube lights (bright by day as a highlight, glowing at night).
  const tubes = type === 'jewel' || type === 'mobile' ? 3 : 2;
  for (let k = 0; k < tubes; k++) {
    const tx = x + 8 + k * ((w - 16) / tubes), tw = (w - 16) / tubes - 6;
    g.fillStyle = '#fbfbf4';
    g.fillRect(tx, y + 4, tw, 2.5);
  }
  if (lit() < 0.85) {
    e.globalAlpha = type === 'jewel' ? 0.85 : 0.55;
    e.drawImage(g.canvas, x * TEX_K, y * TEX_K, w * TEX_K, h * TEX_K, x, y, w, h);
    e.globalAlpha = 1;
    e.fillStyle = type === 'medical' || type === 'mobile' ? '#eaf4ff' : '#fff3d8';
    for (let k = 0; k < tubes; k++) e.fillRect(x + 8 + k * ((w - 16) / tubes), y + 4, (w - 16) / tubes - 6, 2.5);
  }
}

/** 32 shopfronts: 8 per row (u = metres / 24), 4 rows (each wall picks a row). */
const shutters: Painter = (g, w, h, rnd, e) => {
  const cw = w / 8, ch = h / 4;
  let idx = Math.floor(rnd() * SHOPS.length);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 8; c++) {
      shopCell(g, e!, c * cw, r * ch, cw, ch, rnd, idx);
      idx += 1 + Math.floor(rnd() * 2);
    }
  // Wall u runs right-to-left seen from the street: mirror so the lettering reads.
  for (const ctx of [g, e!]) {
    const copy = document.createElement('canvas');
    copy.width = ctx.canvas.width;
    copy.height = ctx.canvas.height;
    copy.getContext('2d')!.drawImage(ctx.canvas, 0, 0);
    ctx.save();
    ctx.setTransform(-1, 0, 0, 1, ctx.canvas.width, 0);
    ctx.drawImage(copy, 0, 0);
    ctx.restore();
  }
};

/** Canvas scale used by the shop atlas (copying regions from the colour canvas into the emissive one). */
const TEX_K = 1;
/** House fronts are seen from the kerb: a finer canvas (a window is about 170 px wide). */
const FACADE_K = 3;

/** Four window bays × two storeys of plastered facade (tinted by vertex colour). */
function facade(brick: boolean): Painter {
  return (g, w, h, rnd, e) => {
    if (brick) {
      g.fillStyle = '#a65b40';
      g.fillRect(0, 0, w, h);
      const bh = h / 40;
      for (let j = 0; j < 40; j++)
        for (let x = (j % 2) * -8; x < w; x += 16) {
          const v = (rnd() - 0.5) * 30;
          g.fillStyle = `rgb(${172 + v},${96 + v * 0.6},${72 + v * 0.5})`;
          g.fillRect(x + 1, j * bh + 1, 14, bh - 1);
        }
    } else {
      g.fillStyle = '#efece6';
      g.fillRect(0, 0, w, h);
      noise(g, w, h, rnd, 5000, 225, 30, 3, 0.5);
    }
    const bw = w / 4, fh = h / 2;
    for (let f = 0; f < 2; f++)
      for (let i = 0; i < 4; i++) {
        const x = i * bw, y = f * fh;
        const balcony = rnd() < 0.35;
        const ww = bw * (balcony ? 0.6 : 0.45), wh = fh * 0.55;
        const wx = x + (bw - ww) / 2, wy = y + fh * 0.22;
        // Chhajja (sunshade ledge): a lit edge, and its shadow down the wall.
        g.fillStyle = '#b9b2a6';
        g.fillRect(wx - 7, wy - 9, ww + 14, 5);
        g.fillStyle = 'rgba(60,52,44,0.75)';
        g.fillRect(wx - 7, wy - 4, ww + 14, 1.6);
        const under = g.createLinearGradient(0, wy - 3, 0, wy + 12);
        under.addColorStop(0, 'rgba(50,44,38,0.5)');
        under.addColorStop(1, 'rgba(50,44,38,0)');
        g.fillStyle = under;
        g.fillRect(wx - 7, wy - 3, ww + 14, 15);
        // The opening, set back in the wall.
        const kind = rnd(), leaf = ['#4f7f8c', '#5d8a62', '#8a5a3c', '#d9d4c6', '#7a3f34'][Math.floor(rnd() * 5)], sash = rnd() < 0.5 ? '#e4dfd3' : '#7c5a3e';
        g.fillStyle = '#17191b';
        g.fillRect(wx, wy, ww, wh);
        const panes = balcony ? 4 : 3, pw = ww / panes;
        if (kind < 0.3) {
          // Closed wooden shutters: louvred leaves.
          for (let k = 0; k < panes; k++) {
            g.fillStyle = leaf;
            g.fillRect(wx + k * pw + 0.7, wy + 1, pw - 1.4, wh - 1.4);
            for (let y1 = wy + 5; y1 < wy + wh - 5; y1 += 3.4) {
              g.fillStyle = 'rgba(0,0,0,0.32)';
              g.fillRect(wx + k * pw + 2.6, y1, pw - 5.2, 1.1);
              g.fillStyle = 'rgba(255,255,255,0.13)';
              g.fillRect(wx + k * pw + 2.6, y1 + 1.1, pw - 5.2, 0.8);
            }
          }
        } else {
          // Glass: the sky in its upper part, a dim room below, a curtain drawn to one side of some.
          const glass = g.createLinearGradient(0, wy, ww * 0.25, wy + wh);
          glass.addColorStop(0, '#8fa6b4');
          glass.addColorStop(0.32, '#5d6f7a');
          glass.addColorStop(0.6, '#343d42');
          glass.addColorStop(1, '#23282b');
          g.fillStyle = glass;
          g.fillRect(wx, wy, ww, wh);
          if (kind < 0.72) {
            const hue = [38, 12, 200, 95, 330][Math.floor(rnd() * 5)], left = rnd() < 0.5, cw = ww * (0.3 + rnd() * 0.45);
            const cx = left ? wx : wx + ww - cw;
            for (let q = 0; q < cw; q += 2.6) {
              g.fillStyle = `hsl(${hue} ${22 + rnd() * 12}% ${44 + (Math.floor(q / 2.6) % 2) * 9 + rnd() * 5}%)`;
              g.fillRect(cx + q, wy, 2.7, wh);
            }
          }
          g.fillStyle = 'rgba(225,238,246,0.16)';
          g.beginPath();
          g.moveTo(wx + ww * 0.12, wy);
          g.lineTo(wx + ww * 0.4, wy);
          g.lineTo(wx + ww * 0.14, wy + wh);
          g.lineTo(wx, wy + wh);
          g.lineTo(wx, wy + wh * 0.5);
          g.fill();
          // Sashes and a fanlight bar.
          g.fillStyle = sash;
          for (let k = 0; k <= panes; k++) g.fillRect(wx + k * pw - 1.1, wy, 2.2, wh);
          g.fillRect(wx, wy, ww, 2.2);
          g.fillRect(wx, wy + wh * 0.27, ww, 2);
          g.fillRect(wx, wy + wh - 2.4, ww, 2.4);
        }
        // Shade of the reveal along the top and one side.
        g.fillStyle = 'rgba(0,0,0,0.42)';
        g.fillRect(wx, wy, ww, 3.4);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(wx, wy, 2.4, wh);
        if (e && kind >= 0.3 && lit() < 0.6) {
          // Warm incandescent or cool tube light behind the grille.
          const warm = lit() < 0.6;
          const q = e.createLinearGradient(0, wy, 0, wy + wh);
          q.addColorStop(0, warm ? '#ffd79a' : '#eef6ff');
          q.addColorStop(1, warm ? '#9a6030' : '#7d93ab');
          e.fillStyle = q;
          e.globalAlpha = 0.5 + lit() * 0.5;
          e.fillRect(wx, wy, ww, wh);
          e.globalAlpha = 1;
          e.fillStyle = '#000';
          for (let k = 0; k <= panes; k++) e.fillRect(wx + k * pw - 1.1, wy, 2.2, wh);
          e.fillRect(wx, wy + wh * 0.27, ww, 2);
        }
        // Iron grille (most have one; none over a balcony's doors): thin uprights and two rails.
        if (!balcony && rnd() < 0.75) {
          g.strokeStyle = 'rgba(28,28,28,0.85)';
          g.lineWidth = 0.9;
          g.beginPath();
          for (let k = 1; k < 9; k++) {
            g.moveTo(wx + (k * ww) / 9, wy);
            g.lineTo(wx + (k * ww) / 9, wy + wh);
          }
          for (const y1 of [0.33, 0.66]) {
            g.moveTo(wx, wy + wh * y1);
            g.lineTo(wx + ww, wy + wh * y1);
          }
          g.stroke();
        }
        // Sill.
        g.fillStyle = '#cfc8ba';
        g.fillRect(wx - 4, wy + wh + 1, ww + 8, 3);
        g.fillStyle = 'rgba(50,44,38,0.6)';
        g.fillRect(wx - 4, wy + wh + 4, ww + 8, 1.4);
        if (balcony) {
          g.fillStyle = 'rgba(52,48,44,0.92)';
          g.fillRect(wx - 5, wy + wh * 0.62, ww + 10, 2);
          g.fillRect(wx - 5, wy + wh - 4, ww + 10, 5);
          for (let k = 0; k <= 16; k++) g.fillRect(wx - 5 + (k * (ww + 9)) / 16, wy + wh * 0.63, 1, wh * 0.37);
        }
        // Soot and rain run-off streaking down from the sill.
        const sg = g.createLinearGradient(0, wy + wh, 0, wy + wh + fh * 0.4);
        sg.addColorStop(0, 'rgba(40,36,32,0.45)');
        sg.addColorStop(1, 'rgba(40,36,32,0)');
        g.fillStyle = sg;
        g.fillRect(wx + ww * 0.1, wy + wh, ww * 0.8, fh * 0.4);
        // Painted frame round the opening.
        g.strokeStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.6)' : `hsla(${rnd() * 360},35%,45%,0.8)`;
        g.lineWidth = 2.5;
        g.strokeRect(wx - 1.5, wy - 1.5, ww + 3, wh + 3);
        // Laundry on the balcony rail.
        if (balcony && rnd() < 0.2) {
          for (let k = 0; k < 3 + Math.floor(rnd() * 3); k++) {
            g.fillStyle = `hsl(${rnd() * 360},${40 + rnd() * 50}%,${40 + rnd() * 40}%)`;
            g.fillRect(wx + 2 + k * (ww / 5), wy + wh * 0.66, ww / 10, wh * (0.15 + rnd() * 0.15));
          }
        }
      }
    // Peeling plaster: ragged patches of brick and grey undercoat, mostly low on the wall.
    if (!brick)
      for (let i = 0; i < 6; i++) {
        const x = rnd() * w, y = (Math.floor(rnd() * 2) + 0.84 + rnd() * 0.14) * fh, r = 3 + rnd() * 6;
        const blob = (k: number, c: string) => {
          g.fillStyle = c;
          g.beginPath();
          for (let q = 0; q < 15; q++) {
            const a = (q / 15) * 6.2832, d = r * k * (0.6 + rnd() * 0.7);
            g.lineTo(x + Math.cos(a) * d * 1.7, y + Math.sin(a) * d * 0.8);
          }
          g.fill();
        };
        blob(1.25, 'rgba(150,142,130,0.55)');
        blob(0.85, 'rgba(142,98,78,0.6)');
      }
    stains(g, w, h, rnd, 12, 'rgba(70,80,60,0.18)');
    // Electricity meter boxes and cable runs on the wall.
    for (let i = 0; i < 2; i++) {
      const x = rnd() * w, y = h * 0.5 + rnd() * h * 0.4;
      g.fillStyle = '#d8d8d0';
      g.fillRect(x, y, 10, 14);
      g.strokeStyle = 'rgba(20,20,20,0.8)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(x + 5, y);
      g.lineTo(x + 5 + (rnd() - 0.5) * 40, 0);
      g.stroke();
    }
    // Monsoon streaks.
    g.globalCompositeOperation = 'multiply';
    for (let i = 0; i < 26; i++) {
      const x = rnd() * w, len = 20 + rnd() * h * 0.5;
      const grad = g.createLinearGradient(x, 0, x, len);
      grad.addColorStop(0, 'rgba(110,100,90,0.5)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(x, rnd() * h, 3 + rnd() * 6, len);
    }
    g.globalCompositeOperation = 'source-over';
    // Two panes of one window, always clear glass and always lit at night: the airport's curtain walls are cut from
    // them (WARM and COOL in scripts/map/airport.ts), so they must stay in this place.
    if (brick && e)
      for (const [x, day, foot, lamp, low] of [[165, '#a9c6d8', '#56758a', '#ffdfa6', '#c98f4e'], [204, '#9dbbcf', '#4a6779', '#8fa3ba', '#4c5b6e']] as const)
        for (const [c, p, q] of [[g, day, foot], [e, lamp, low]] as const) {
          const k = c.createLinearGradient(0, 48, 0, 63);
          k.addColorStop(0, p);
          k.addColorStop(1, q);
          c.fillStyle = k;
          c.fillRect(x, 48, 15, 15);
        }
  };
}

const roof: Painter = (g, w, h, rnd) => {
  g.fillStyle = '#a19c92';
  g.fillRect(0, 0, w, h);
  noise(g, w, h, rnd, 8000, 160, 50, 3);
  stains(g, w, h, rnd, 16, 'rgba(50,45,40,0.25)');
};

const grass: Painter = (g, w, h, rnd) => {
  g.fillStyle = '#6f8a45';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = `hsl(${70 + rnd() * 30},${30 + rnd() * 25}%,${25 + rnd() * 25}%)`;
    g.fillRect(rnd() * w, rnd() * h, 2, 3);
  }
  stains(g, w, h, rnd, 10, 'rgba(140,120,80,0.35)'); // worn, dusty patches
};

const water: Painter = (g, w, h, rnd) => {
  g.fillStyle = '#4a5f62';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(200,210,200,${0.05 + rnd() * 0.08})`;
    g.fillRect(rnd() * w, rnd() * h, 10 + rnd() * 30, 1.5);
  }
};

const ballast: Painter = (g, w, h, rnd) => {
  g.fillStyle = '#6d655c';
  g.fillRect(0, 0, w, h);
  noise(g, w, h, rnd, 12000, 120, 70, 3);
  // Sleepers across the track.
  g.fillStyle = 'rgba(70,60,50,0.9)';
  for (let y = 0; y < h; y += h / 5) g.fillRect(w * 0.12, y, w * 0.76, h / 14);
};

/** One cusped Mughal arch per tile width; white marble frame on sandstone. */
const arches: Painter = (g, w, h) => {
  g.fillStyle = '#b05a44';
  g.fillRect(0, 0, w, h);
  const cx = w / 2, aw = w * 0.34, top = h * 0.18, spring = h * 0.42;
  const archPath = () => {
    g.beginPath();
    g.moveTo(cx - aw, h);
    g.lineTo(cx - aw, spring);
    // Multi-foil cusps up to a point.
    g.quadraticCurveTo(cx - aw, top + (spring - top) * 0.2, cx - aw * 0.45, top + (spring - top) * 0.25);
    g.quadraticCurveTo(cx - aw * 0.2, top + (spring - top) * 0.25, cx, top);
    g.quadraticCurveTo(cx + aw * 0.2, top + (spring - top) * 0.25, cx + aw * 0.45, top + (spring - top) * 0.25);
    g.quadraticCurveTo(cx + aw, top + (spring - top) * 0.2, cx + aw, spring);
    g.lineTo(cx + aw, h);
    g.closePath();
  };
  // Marble frame.
  g.save();
  g.translate(cx, h);
  g.scale(1.16, 1.06);
  g.translate(-cx, -h);
  archPath();
  g.fillStyle = '#efe9df';
  g.fill();
  g.restore();
  archPath();
  g.fillStyle = '#3b2a24';
  g.fill();
  // Spandrel rosettes.
  g.fillStyle = '#efe9df';
  for (const x of [w * 0.08, w * 0.92]) {
    g.beginPath();
    g.arc(x, h * 0.2, w * 0.05, 0, Math.PI * 2);
    g.fill();
  }
  // Frieze line at the top.
  g.fillRect(0, h * 0.03, w, h * 0.025);
};

const stripes: Painter = (g, w, h) => {
  for (let i = 0; i < 2; i++) {
    g.fillStyle = i ? '#efe9df' : '#a54a36';
    g.fillRect((i * w) / 2, 0, w / 2, h);
  }
};

/**
 * Kerb atlas, 128 x 96 (u = 1 m). Bands by v: 0-1/3 painted kerb stones (0.5 m each, yellow and
 * black, the paint chipped and splashed with road dirt at the foot); 1/3-2/3 plain concrete kerb
 * stones; 2/3-1 yellow tactile guide tiles (raised bars along the walk, u = 0.6 m).
 */
const kerb: Painter = (g, w, h, rnd) => {
  const band = h / 3;
  // Canvas rows run down from v = 1: tactile on top, plain in the middle, painted at the bottom.
  const P0 = band * 2, C0 = band, T0 = 0;
  for (let k = 0; k < 2; k++) {
    const x = (k * w) / 2;
    g.fillStyle = k ? '#1d1d1c' : '#efbf2c';
    g.fillRect(x, P0, w / 2, band);
  }
  // Chipped paint showing the concrete.
  for (let i = 0; i < 70; i++) {
    const v = 120 + rnd() * 40;
    g.fillStyle = `rgba(${v},${v - 4},${v - 12},${0.5 + rnd() * 0.4})`;
    g.fillRect(rnd() * w, P0 + rnd() * band, 1 + rnd() * 4, 1 + rnd() * 3);
  }
  // Plain stones.
  g.fillStyle = '#a19c92';
  g.fillRect(0, C0, w, band);
  for (let i = 0; i < 900; i++) {
    const v = 130 + rnd() * 60;
    g.fillStyle = `rgba(${v},${v - 2},${v - 8},0.5)`;
    g.fillRect(rnd() * w, C0 + rnd() * band, 1, 1);
  }
  for (const y0 of [P0, C0]) {
    // Joints between the stones and road dirt splashed up the foot, lighter worn arris on top.
    g.fillStyle = 'rgba(25,22,18,0.75)';
    for (const x of [0, w / 2]) g.fillRect(x, y0, 1.2, band);
    const grad = g.createLinearGradient(0, y0 + band, 0, y0 + band * 0.45);
    grad.addColorStop(0, 'rgba(80,66,48,0.75)');
    grad.addColorStop(1, 'rgba(80,66,48,0)');
    g.fillStyle = grad;
    g.fillRect(0, y0 + band * 0.45, w, band * 0.55);
    g.fillStyle = 'rgba(255,250,235,0.18)';
    g.fillRect(0, y0, w, 1.5);
    for (let i = 0; i < 6; i++) {
      const x = rnd() * w, y = y0 + band * (0.3 + rnd() * 0.6), r = 4 + rnd() * 10;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(60,50,40,0.35)');
      gr.addColorStop(1, 'rgba(60,50,40,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, Math.max(y0, y - r), r * 2, Math.min(r * 2, y0 + band - Math.max(y0, y - r)));
    }
  }
  // Tactile tiles: 0.3 m squares (64 px along x by the band across) with four raised bars each.
  g.fillStyle = '#d9a91f';
  g.fillRect(0, T0, w, band);
  for (let tx = 0; tx < w; tx += w / 2) {
    g.fillStyle = 'rgba(70,55,20,0.8)';
    g.fillRect(tx, T0, 1, band);
    for (let b = 0; b < 4; b++) {
      const y = T0 + 3 + b * (band - 6) / 4 + 1;
      g.fillStyle = '#f3c63a';
      g.fillRect(tx + 6, y, w / 2 - 12, (band - 6) / 4 - 3);
      g.fillStyle = 'rgba(255,240,180,0.7)';
      g.fillRect(tx + 6, y, w / 2 - 12, 1);
      g.fillStyle = 'rgba(90,70,20,0.6)';
      g.fillRect(tx + 6, y + (band - 6) / 4 - 4, w / 2 - 12, 1);
    }
  }
  g.globalCompositeOperation = 'multiply';
  stains(g, w, band, rnd, 3, 'rgba(120,100,80,0.35)');
  g.globalCompositeOperation = 'source-over';
};

/**
 * Decal atlas (alpha), 4 columns x 2 rows of 256 x 256 cells (scripts/map/roads.ts GRIME):
 * column 0, full height: dust and sand settled along a kerb, fading from u = 0 (v runs along it).
 * Upper row (v .5-1): 560 mm cast-iron manhole cover; square-cut patch with a pothole; oil drips.
 * Lower row (v 0-.5): gully grating in the gutter; footpath drain slab; bare soil with broken
 * pavers (tree pits, broken patches).
 */
const grime: Painter = (g, w, h, rnd) => {
  g.clearRect(0, 0, w, h);
  const cw = w / 4, ch = h / 2;
  // Earth lying on the road's edge, all of column 0: thick and solid at u = 0, breaking up into
  // drifts, tongues and loose grit (the edge of the tarmac itself never shows as a line).
  const reach = new Float32Array(h);
  for (const [n, a] of [[2, 0.1], [5, 0.11], [11, 0.08], [23, 0.05], [47, 0.03]] as const) {
    const ph = rnd() * 6.2832;
    for (let y = 0; y < h; y++) reach[y] += Math.sin((y / h) * n * 6.2832 + ph) * a;
  }
  const im = new ImageData(cw, h), px = im.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < cw; x++) {
      const t = x / cw, edge = 0.34 + reach[y];
      // Solid up to the drift's edge, then thinning, grain by grain.
      const body = Math.max(0, Math.min(1, (edge - t) / 0.16 + 0.5)), haze = 0.34 * (1 - t) ** 2;
      const grain = rnd(), a = Math.max(body * (0.72 + 0.28 * grain), haze * (0.5 + grain)) * Math.min(1, (0.985 - t) * 12);
      const v = 122 + (rnd() - 0.5) * 46 - body * 8 + reach[y] * 60, o = (y * cw + x) * 4;
      px[o] = v + 26;
      px[o + 1] = v + 5;
      px[o + 2] = v - 26;
      px[o + 3] = Math.max(0, a) * 255;
    }
  putPixels(g, im, cw, h);
  // Grit and stones scattered out over the road from it.
  for (let i = 0; i < 1500; i++) {
    const t = rnd() ** 1.7 * 0.9, v = 95 + rnd() * 95, q = 0.7 + rnd() ** 3 * 2.6, x = t * cw, y = rnd() * h;
    g.fillStyle = 'rgba(40,31,21,0.5)';
    g.fillRect(x + q * 0.4, y + q * 0.4, q, q * 0.8);
    g.fillStyle = `rgba(${v + 12},${v},${v - 18},0.95)`;
    g.fillRect(x, y, q, q * 0.8);
  }
  for (let i = 0; i < 80; i++) {
    // Litter: wrappers, leaves, paper.
    g.fillStyle = `hsla(${rnd() * 360},${30 + rnd() * 50}%,${40 + rnd() * 40}%,0.7)`;
    g.fillRect(rnd() * cw * 0.35, rnd() * h, 2 + rnd() * 4, 1.5 + rnd() * 3);
  }
  // Manhole cover (upper row, column 1).
  {
    const cx = cw * 1.5, cy = ch / 2, r = cw * 0.44;
    g.fillStyle = 'rgba(40,40,42,0.95)';
    g.beginPath();
    g.arc(cx, cy, r * 1.06, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(70,68,64,1)';
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(35,34,32,1)';
    g.lineWidth = 2;
    for (let k = -4; k <= 4; k++) {
      g.beginPath();
      g.moveTo(cx - r * 0.85, cy + (k * r) / 5);
      g.lineTo(cx + r * 0.85, cy + (k * r) / 5);
      g.stroke();
    }
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = 'rgba(120,80,50,0.35)';
    g.beginPath();
    g.arc(cx + r * 0.2, cy - r * 0.1, r * 0.5, 0, Math.PI * 2);
    g.fill();
  }
  // Patch with a pothole in it (upper row, column 2).
  {
    const x0 = cw * 2 + 6, y0 = 6, pw = cw - 12, ph = ch - 12;
    g.fillStyle = 'rgba(30,30,32,0.8)';
    g.fillRect(x0, y0, pw, ph);
    for (let i = 0; i < 3000; i++) {
      const v = 30 + rnd() * 35;
      g.fillStyle = `rgba(${v},${v},${v},0.8)`;
      g.fillRect(x0 + rnd() * pw, y0 + rnd() * ph, 1.2, 1.2);
    }
    g.strokeStyle = 'rgba(10,10,10,0.9)';
    g.lineWidth = 2;
    g.strokeRect(x0, y0, pw, ph);
    g.fillStyle = 'rgba(70,58,44,0.95)';
    g.beginPath();
    const cx = x0 + pw * 0.55, cy = y0 + ph * 0.45;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2, r = pw * (0.18 + rnd() * 0.1);
      g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 1.6);
    }
    g.closePath();
    g.fill();
    for (let i = 0; i < 300; i++) {
      g.fillStyle = `rgba(${120 + rnd() * 60},${110 + rnd() * 50},${90 + rnd() * 40},0.8)`;
      g.fillRect(cx + (rnd() - 0.5) * pw * 0.4, cy + (rnd() - 0.5) * ph * 0.35, 1.5, 1.5);
    }
  }
  // Oil drips (upper row, column 3).
  for (let i = 0; i < 26; i++) {
    const x = cw * 3.5 + (rnd() - 0.5) * cw * 0.5, y = 16 + rnd() * (ch - 32), r = 3 + rnd() * 12;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(8,8,10,0.6)');
    grad.addColorStop(1, 'rgba(8,8,10,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Gully grating (lower row, column 1): iron frame, bars across the gutter (u runs along it).
  {
    const x0 = cw + 8, y0 = ch + 8, gw = cw - 16, gh = ch - 16;
    g.fillStyle = 'rgba(38,36,34,0.98)';
    g.fillRect(x0, y0, gw, gh);
    g.fillStyle = 'rgba(8,8,8,1)';
    for (let x = x0 + 14; x < x0 + gw - 14; x += 14) g.fillRect(x, y0 + 14, 7, gh - 28);
    g.strokeStyle = 'rgba(90,84,76,0.9)';
    g.lineWidth = 3;
    g.strokeRect(x0 + 2, y0 + 2, gw - 4, gh - 4);
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `rgba(${110 + rnd() * 50},${70 + rnd() * 30},40,${rnd() * 0.4})`;
      g.fillRect(x0 + rnd() * gw, y0 + rnd() * gh, 2, 2);
    }
    // Silt and a plastic bag caught in it.
    g.fillStyle = 'rgba(110,95,70,0.7)';
    g.fillRect(x0 + gw * 0.6, y0 + gh * 0.55, gw * 0.3, gh * 0.35);
    g.fillStyle = 'rgba(230,230,235,0.75)';
    g.fillRect(x0 + gw * 0.2, y0 + gh * 0.3, 22, 14);
  }
  // Footpath drain slab (lower row, column 2): precast concrete with two rows of slots.
  {
    const x0 = cw * 2 + 4, y0 = ch + 4, sw = cw - 8, sh = ch - 8;
    g.fillStyle = 'rgba(150,146,138,0.97)';
    g.fillRect(x0, y0, sw, sh);
    for (let i = 0; i < 1500; i++) {
      const v = 110 + rnd() * 70;
      g.fillStyle = `rgba(${v},${v - 2},${v - 6},0.55)`;
      g.fillRect(x0 + rnd() * sw, y0 + rnd() * sh, 1.5, 1.5);
    }
    g.fillStyle = 'rgba(15,14,12,0.95)';
    for (const row of [0.3, 0.62])
      for (let x = x0 + 18; x < x0 + sw - 30; x += 26) g.fillRect(x, y0 + sh * row, 16, sh * 0.12);
    g.strokeStyle = 'rgba(40,36,30,0.9)';
    g.lineWidth = 3;
    g.strokeRect(x0 + 1.5, y0 + 1.5, sw - 3, sh - 3);
    g.fillStyle = 'rgba(70,58,40,0.35)';
    g.fillRect(x0 + sw * 0.1, y0 + sh * 0.75, sw * 0.5, sh * 0.15);
  }
  // Bare soil with broken pavers (lower row, column 3), ragged edges fading out.
  {
    const cx = cw * 3.5, cy = ch * 1.5;
    for (let i = 0; i < 5000; i++) {
      const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * cw * 0.47;
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      const edge = rr / (cw * 0.47);
      const v = 70 + rnd() * 50;
      g.fillStyle = `rgba(${v + 25},${v + 8},${v - 15},${(1 - edge ** 3) * 0.95})`;
      g.fillRect(x, y, 2 + rnd() * 2, 2 + rnd() * 2);
    }
    for (let i = 0; i < 14; i++) {
      // Broken paver bits.
      const v = 120 + rnd() * 50;
      g.fillStyle = `rgba(${v},${v - 4},${v - 10},0.9)`;
      g.save();
      g.translate(cx + (rnd() - 0.5) * cw * 0.7, cy + (rnd() - 0.5) * ch * 0.7);
      g.rotate(rnd() * 6.28);
      g.fillRect(-6, -4, 6 + rnd() * 10, 4 + rnd() * 6);
      g.restore();
    }
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(${90 + rnd() * 70},${80 + rnd() * 50},30,0.7)`;
      g.beginPath();
      g.ellipse(cx + (rnd() - 0.5) * cw * 0.8, cy + (rnd() - 0.5) * ch * 0.8, 3.5, 1.5, rnd() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }
};

/**
 * Kachcha track (u across, 0..1; v = 4 m along): packed brown earth, two darker tyre ruts with tread
 * prints, a grassy hump down the middle, grass creeping in at both edges, pebbles and dust.
 */
const dirt: Painter = (g, w, h, rnd) => {
  g.fillStyle = '#8f7556';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 26000; i++) {
    const v = 105 + rnd() * 60;
    g.fillStyle = `rgba(${v + 22},${v + 4},${v - 22},0.55)`;
    g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 1.5, 1 + rnd() * 1.5);
  }
  // Large tone (damp and dry patches), wrapped along v.
  for (let i = 0; i < 14; i++) {
    const x = rnd() * w, y = rnd() * h, r = 20 + rnd() * 60;
    for (const oy of [-h, 0, h]) {
      const grad = g.createRadialGradient(x, y + oy, 0, x, y + oy, r);
      grad.addColorStop(0, rnd() < 0.5 ? 'rgba(70,52,34,0.25)' : 'rgba(190,170,135,0.2)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(x - r, y + oy - r, r * 2, r * 2);
    }
  }
  // Ruts: darker, smoother, with tyre tread chevrons.
  for (const c of [0.29, 0.71]) {
    const x0 = c * w;
    const grad = g.createLinearGradient(x0 - w * 0.09, 0, x0 + w * 0.09, 0);
    grad.addColorStop(0, 'rgba(60,45,30,0)');
    grad.addColorStop(0.25, 'rgba(60,45,30,0.45)');
    grad.addColorStop(0.75, 'rgba(60,45,30,0.45)');
    grad.addColorStop(1, 'rgba(60,45,30,0)');
    g.fillStyle = grad;
    g.fillRect(x0 - w * 0.09, 0, w * 0.18, h);
    g.strokeStyle = 'rgba(45,33,22,0.35)';
    g.lineWidth = 1.4;
    for (let y = 0; y < h; y += 6) {
      g.beginPath();
      g.moveTo(x0 - w * 0.05, y);
      g.lineTo(x0, y + 3);
      g.lineTo(x0 + w * 0.05, y);
      g.stroke();
    }
  }
  // Grass: tufts along the hump and thickening to the edges.
  const tuft = (x: number, y: number, s: number) => {
    g.fillStyle = `hsla(${70 + rnd() * 30},${30 + rnd() * 25}%,${22 + rnd() * 20}%,${0.6 + rnd() * 0.4})`;
    for (let k = 0; k < 5; k++) g.fillRect(x + (rnd() - 0.5) * s * 3, y + (rnd() - 0.5) * s * 3, 1.5, s * (1 + rnd()));
  };
  for (let i = 0; i < 1300; i++) tuft(w * (0.44 + rnd() * 0.12), rnd() * h, 2 + rnd() * 2);
  for (let i = 0; i < 5000; i++) {
    const e = rnd() ** 2.2 * 0.16;
    tuft(rnd() < 0.5 ? e * w : w - e * w, rnd() * h, 2 + rnd() * 3);
  }
  // A solid grass margin at the very edges, matching the verges.
  for (const [a, b] of [[0, 0.035], [0.965, 1]]) {
    g.fillStyle = 'rgba(96,122,60,0.85)';
    g.fillRect(a * w, 0, (b - a) * w, h);
  }
  // Pebbles.
  for (let i = 0; i < 500; i++) {
    const v = 140 + rnd() * 80;
    g.fillStyle = `rgba(${v},${v - 8},${v - 20},0.9)`;
    g.beginPath();
    g.ellipse(w * (0.1 + rnd() * 0.8), rnd() * h, 0.8 + rnd() * 2, 0.6 + rnd() * 1.5, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
};

const domeTex: Painter = (g, w, h) => {
  g.fillStyle = '#f3f1ec';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#2a2a2a';
  g.fillRect(0, 0, w * 0.08, h);
  // Band at the base.
  g.fillStyle = 'rgba(80,70,60,0.5)';
  g.fillRect(0, 0, w, h * 0.06);
};

export interface MaterialHooks {
  wet(m: THREE.MeshStandardMaterial): void;
  night(m: THREE.MeshStandardMaterial, max?: number): void;
}

export function createMapMaterials(renderer: THREE.WebGPURenderer, hooks?: MaterialHooks): THREE.Material[] {
  const mats: THREE.Material[] = [];
  const std = (id: number, p: THREE.MeshStandardMaterialParameters) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: !SMOOTH.has(id), ...p });
    mats[id] = m;
    return m;
  };
  /** Colour map with a matching relief (normal) map. */
  const relief = (id: number, map: THREE.Texture, strength: number, p: THREE.MeshStandardMaterialParameters) =>
    std(id, { map, normalMap: normalFrom(renderer, map, strength), normalScale: new THREE.Vector2(1, 1), ...p });
  const road = asphaltTex(renderer);
  std(MAT.asphalt, { map: road.map, normalMap: road.normal, normalScale: new THREE.Vector2(1, 1), roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  relief(MAT.paving, tex(renderer, 256, 256, paving, 2), 1.6, { roughness: 0.85 });
  relief(MAT.sandstonePave, tex(renderer, 256, 256, sandstonePave, 3), 2.5, { roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  std(MAT.paint, { color: 0xffffff, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  relief(MAT.concrete, tex(renderer, 256, 256, concrete, 5), 1.5, { roughness: 0.9 });
  const [shutMap, shutGlow] = tex2(renderer, 2048, 1024, shutters, 6, TEX_K);
  scaleOf.set(shutMap, TEX_K);
  const [facAMap, facAGlow] = tex2(renderer, 512, 256, facade(false), 7, FACADE_K);
  scaleOf.set(facAMap, FACADE_K);
  const [facBMap, facBGlow] = tex2(renderer, 512, 256, facade(true), 8, FACADE_K);
  scaleOf.set(facBMap, FACADE_K);
  relief(MAT.shutters, shutMap, 3, { emissiveMap: shutGlow, emissive: 0xffffff, roughness: 0.6, metalness: 0.25 });
  relief(MAT.facadeA, facAMap, 2.2, { emissiveMap: facAGlow, emissive: 0xffffff, roughness: 0.88 });
  relief(MAT.facadeB, facBMap, 3, { emissiveMap: facBGlow, emissive: 0xffffff, roughness: 0.9 });
  if (hooks) {
    hooks.night(mats[MAT.shutters] as THREE.MeshStandardMaterial, 1.6);
    hooks.night(mats[MAT.facadeA] as THREE.MeshStandardMaterial, 1.1);
    hooks.night(mats[MAT.facadeB] as THREE.MeshStandardMaterial, 1.1);
  }
  relief(MAT.roof, tex(renderer, 256, 256, roof, 9), 1.5, { roughness: 0.95 });
  std(MAT.tank, { roughness: 0.5 });
  const lawn = tex(renderer, 256, 256, grass, 11);
  std(MAT.grass, { map: lawn, roughness: 1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  // (The picture only gives the flat stand-ins of far tiles their colour.)
  applyWaterNodes(std(MAT.water, { map: tex(renderer, 64, 64, water, 12), polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  std(MAT.ballast, { map: tex(renderer, 128, 128, ballast, 13), roughness: 1 });
  std(MAT.steel, { color: 0xb8b8b8, roughness: 0.35, metalness: 0.8 });
  monumentMaterials(renderer, { rng, canvasTex, normalFrom }, MAT, std);
  std(MAT.arches, { map: tex(renderer, 256, 256, arches, 17), roughness: 0.75 });
  std(MAT.stripes, { map: tex(renderer, 64, 16, stripes, 18), roughness: 0.6 });
  relief(MAT.kerb, tex(renderer, 128, 96, kerb, 19), 1.2, { roughness: 0.75 });
  relief(MAT.dirt, tex(renderer, 256, 256, dirt, 23), 1.4, { roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  std(MAT.dome, { map: tex(renderer, 128, 128, domeTex, 20), roughness: 0.3 });
  mats[MAT.cable] = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6, side: THREE.DoubleSide });
  std(MAT.grime, {
    map: tex(renderer, 1024, 512, grime, 22), transparent: true, depthWrite: false, roughness: 0.9,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -8,
  });
  (mats[MAT.concrete] as THREE.MeshStandardMaterial).normalMap!.anisotropy = 4;
  groundNodes(renderer, rng(31), { mean: road.mean, lawn: meanOf(lawn) }, {
    asphalt: mats[MAT.asphalt], paint: mats[MAT.paint], concrete: mats[MAT.concrete], grass: mats[MAT.grass],
  });
  if (hooks) for (const id of [MAT.grime, MAT.asphalt, MAT.paving, MAT.sandstonePave, MAT.concrete, MAT.paint, MAT.kerb, MAT.roof, MAT.marble, MAT.ballast, MAT.dirt, MAT.oldstone]) hooks.wet(mats[id] as THREE.MeshStandardMaterial);
  return mats;
}

/** Draws pixels in the painter's own units (its canvas may be larger, and putImageData knows nothing of that). */
function putPixels(g: CanvasRenderingContext2D, im: ImageData, w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = im.width;
  c.height = im.height;
  c.getContext('2d')!.putImageData(im, 0, 0);
  g.drawImage(c, 0, 0, w, h);
}

/**
 * 4.5 m of trodden Delhi earth: brown soil packed hard in places and drifted with pale dust in
 * others, crumbs and clods, half-buried stones, faint tyre tracks, dry leaves and wisps of grass.
 * It is worked out as a height first, and lit from it, so the crumbs stand up off the ground.
 */
const earth: Painter = (g, w, h, rnd) => {
  const H = new Float32Array(w * h), tone = new Float32Array(w * h);
  // Smooth noise that wraps: a lattice of random values, blended.
  const noiseTo = (out: Float32Array, n: number, amp: number) => {
    const L = new Float32Array(n * n).map(() => rnd() - 0.5), e = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < h; y++) {
      const fy = (y / h) * n, y0 = Math.floor(fy), v = e(fy - y0), r0 = (y0 % n) * n, r1 = ((y0 + 1) % n) * n;
      for (let x = 0; x < w; x++) {
        const fx = (x / w) * n, x0 = Math.floor(fx), u = e(fx - x0), c0 = x0 % n, c1 = (x0 + 1) % n;
        out[y * w + x] += amp * ((L[r0 + c0] * (1 - u) + L[r0 + c1] * u) * (1 - v) + (L[r1 + c0] * (1 - u) + L[r1 + c1] * u) * v);
      }
    }
  };
  noiseTo(tone, 3, 1);
  noiseTo(tone, 7, 0.8);
  noiseTo(tone, 17, 0.4);
  for (const [n, a] of [[6, 1.1], [14, 0.9], [36, 0.8], [90, 0.9], [200, 0.8]] as const) noiseTo(H, n, a);
  // Two old tyre tracks, wandering, their lugs pressed in.
  for (const c of [0.22, 0.6]) {
    const ph = rnd() * 6.28;
    for (let y = 0; y < h; y++) {
      const cx = (c + Math.sin((y / h) * 6.2832 + ph) * 0.05) * w;
      for (let d = -11; d <= 11; d++) {
        const o = y * w + ((Math.round(cx + d) + w) % w);
        H[o] -= 0.55 * (1 - Math.abs(d) / 13) + ((y + Math.abs(d)) % 8 < 3 ? 0.3 : 0);
        tone[o] -= 0.12;
      }
    }
  }
  // Clods and stones: little domes, thickest where the ground is loose.
  const stone = new Uint8Array(w * h);
  for (let i = 0; i < 5200; i++) {
    const x0 = rnd() * w, y0 = rnd() * h, loose = tone[(y0 | 0) * w + (x0 | 0)];
    if (rnd() > 0.45 + loose) continue;
    const big = rnd() ** 5, R = 0.8 + big * 5.5, rock = rnd() < 0.3, k = 0.6 + rnd() * 0.6, up = 0.7 + big * 2.4;
    for (let y = Math.floor(-R); y <= R; y++)
      for (let x = Math.floor(-R); x <= R; x++) {
        const q = (x * x + (y * y) / (k * k)) / (R * R);
        if (q >= 1) continue;
        const o = ((Math.floor(y0 + y) + h) % h) * w + ((Math.floor(x0 + x) + w) % w);
        H[o] += up * Math.sqrt(1 - q);
        stone[o] = rock ? 1 : 2;
      }
  }
  const im = new ImageData(w, h), px = im.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = y * w + x, dust = Math.max(0, Math.min(1, tone[o] * 1.5 + 0.5));
      // Light from the upper left; hollows keep some shade.
      const slope = H[o] - H[((y + 1) % h) * w + ((x + 1) % w)];
      const lit = Math.max(0.58, Math.min(1.34, 1 - slope * 0.2 + H[o] * 0.045)) * (0.95 + rnd() * 0.1);
      const st = stone[o] === 1 ? 0.75 : 0;
      const c = (a: number, b: number, grey: number) => (a + (b - a) * dust) * (1 - st) + grey * st;
      px[o * 4] = c(120, 172, 158) * lit;
      px[o * 4 + 1] = c(91, 142, 148) * lit;
      px[o * 4 + 2] = c(62, 104, 132) * lit;
      px[o * 4 + 3] = 255;
    }
  putPixels(g, im, w, h);
  // Wisps of dry grass in clumps, then dead leaves and the odd scrap of paper.
  for (let i = 0; i < 20; i++) {
    const cx = rnd() * w, cy = rnd() * h;
    for (let k = 0; k < 24; k++) {
      const x = cx + (rnd() - 0.5) * 32, y = cy + (rnd() - 0.5) * 32, a = rnd() * 6.28, l = 3 + rnd() * 7;
      g.strokeStyle = `hsla(${52 + rnd() * 34} ${28 + rnd() * 22}% ${24 + rnd() * 20}% / 0.85)`;
      g.lineWidth = 0.7;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
  }
  for (let i = 0; i < 80; i++) {
    g.save();
    g.translate(rnd() * w, rnd() * h);
    g.rotate(rnd() * 6.28);
    g.fillStyle = i % 12 ? `hsl(${28 + rnd() * 20} ${38 + rnd() * 25}% ${22 + rnd() * 20}%)` : 'rgba(206,204,196,0.9)';
    g.beginPath();
    g.ellipse(0, 0, 2.4 + rnd() * 1.4, 1, 0, 0, 6.2832);
    g.fill();
    g.restore();
  }
};

/** 6 m of old cast concrete: big slabs, worn and stained, cracked, with grit and weeds in the joints. */
const oldConcrete: Painter = (g, w, h, rnd) => {
  const n = 3, s = w / n;
  g.fillStyle = '#6f6558';
  g.fillRect(0, 0, w, h);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const v = 150 + rnd() * 24;
      g.fillStyle = `rgb(${v + 3},${v - 1},${v - 11})`;
      g.fillRect(i * s + 1.6, j * s + 1.6, s - 3.2, s - 3.2);
    }
  for (let i = 0; i < 46000; i++) {
    const v = 105 + rnd() * 90;
    g.fillStyle = `rgba(${v},${v - 3},${v - 10},${0.15 + rnd() * 0.3})`;
    g.fillRect(rnd() * w, rnd() * h, 0.6 + rnd(), 0.6 + rnd());
  }
  stains(g, w, h, rnd, 16, 'rgba(66,58,46,0.26)');
  stains(g, w, h, rnd, 12, 'rgba(186,170,140,0.26)');
  for (let i = 0; i < 9; i++) {
    let x = rnd() * w, y = rnd() * h, a = rnd() * 6.28;
    g.strokeStyle = 'rgba(48,42,34,0.8)';
    g.lineWidth = 0.9 + rnd() * 0.8;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 22; k++) {
      a += (rnd() - 0.5) * 1.1;
      x += Math.cos(a) * 5;
      y += Math.sin(a) * 5;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  for (let i = 0; i < 420; i++) {
    const along = rnd() * w, at = Math.floor(rnd() * n) * s + (rnd() - 0.5) * 4, [x, y] = rnd() < 0.5 ? [along, at] : [at, along];
    g.fillStyle = `hsla(${50 + rnd() * 50} 30% ${24 + rnd() * 18}% / 0.75)`;
    g.fillRect(x, y, 1 + rnd() * 2, 1 + rnd() * 2);
  }
};

/** Dusty ground between roads (the sim's base slab). */
export function createGroundMaterial(renderer: THREE.WebGPURenderer) {
  const t = tex(renderer, 512, 512, earth, 21), slabs = tex(renderer, 512, 512, oldConcrete, 22);
  // 4.5 m to the picture; the slab moves in steps of 450 m (Game.ts), so nothing slides.
  t.repeat.set(2000, 2000);
  // West of the Ridge road (the expressway and the airport) the city gives way to dry scrub: ochre
  // dust with tufts of yellowed grass, greener in broad patches.
  const scrub = tex(renderer, 512, 512, (g, w, h, rnd) => {
    g.fillStyle = '#a08a62';
    g.fillRect(0, 0, w, h);
    noise(g, w, h, rnd, 26000, 150, 40, 2);
    stains(g, w, h, rnd, 22, 'rgba(116,104,58,0.35)');
    stains(g, w, h, rnd, 10, 'rgba(196,172,124,0.3)');
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * w, y = rnd() * h, l = 3 + rnd() * 6;
      g.strokeStyle = `hsla(${48 + rnd() * 34} ${28 + rnd() * 22}% ${26 + rnd() * 20}% / 0.7)`;
      g.lineWidth = 0.8 + rnd() * 0.8;
      g.beginPath();
      for (let k = 0; k < 4; k++) {
        const a = rnd() * 6.28;
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      }
      g.stroke();
    }
  }, 57);
  const m = new THREE.MeshStandardMaterial({
    map: t, normalMap: normalFrom(renderer, t, 2.2), roughness: 1, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2,
  });
  m.normalMap!.repeat.copy(t.repeat);
  const p = positionWorld.xz;
  // Earth and old concrete meet along ragged edges; both drift in tone so that the repeats don't show.
  const broad = texture(t, p.div(61)).g, mid = texture(slabs, p.div(23)).g;
  const paved = smoothstep(0.64, 0.72, sin(p.x.mul(0.043).add(sin(p.y.mul(0.031)).mul(1.9))).mul(sin(p.y.mul(0.039).add(p.x.mul(0.017)))).mul(0.5).add(0.5).add(mid.sub(0.3).mul(0.5)));
  // Old concrete only in places, and earth blown over most of that.
  const soil = materialColor.rgb, drift = smoothstep(0.28, 0.5, texture(t, p.div(17)).r.add(texture(slabs, p.div(6)).g.mul(-0.35)).add(0.12));
  const town = mix(soil, texture(slabs, p.div(6)).rgb.mul(vec3(0.86, 0.8, 0.7)), paved.mul(drift.mul(0.75).oneMinus())).mul(broad.mul(1.5).add(mid.mul(0.8)).add(0.44));
  const patch = sin(p.x.mul(0.011).add(sin(p.y.mul(0.017)).mul(1.7))).mul(sin(p.y.mul(0.013).add(p.x.mul(0.005)))).mul(0.5).add(0.5);
  const wild = smoothstep(-900, -700, p.x.add(sin(p.y.mul(0.03)).mul(40)));
  // (Bare earth between the scrub, in ragged patches.)
  const bare = smoothstep(0.34, 0.5, texture(t, p.div(37)).r.mul(0.7).add(texture(t, p.div(11)).g.mul(0.5)).sub(patch.mul(0.12)));
  const dry = mix(texture(scrub, p.div(9)).rgb.mul(mix(vec3(1), vec3(0.72, 0.86, 0.58), patch)), soil.mul(1.15), bare);
  const far = farGround();
  (m as unknown as { colorNode: unknown }).colorNode = vec4(mix(mix(town, dry, wild), far.rgb, far.a), 1);
  return m;
}
