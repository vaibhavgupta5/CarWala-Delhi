import * as THREE from 'three/webgpu';
import type { Seat } from '../car/Seat';
import { compactCar } from './compact';
import { buildUnderglow, groundGlow } from './underglow';
import { buildBike, buildAuto, rider } from './Rides';
import { buildModel } from './models';
import { buildAero } from './aero';
import { bakedCar, farCar } from './baked';
import { buildReal } from './realCar';
import { buildWheels } from './wheels';
import {
  materialColor, positionLocal, normalLocal, uniform, float, vec3, abs, smoothstep, mix, max, step, hash, floor, normalView, normalize,
  fwidth,
} from 'three/tsl';
import type { BodyStyle, CarDef, Finish, Shape } from './catalog';
import { FACES } from './faces';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export interface CarLook {
  color: number;
  finish: Finish;
  rim: number;
  rimColor: number;
  spoiler: number;
  /** Extra ride height, m (−0.08 lowered … +0.06 raised). */
  ride: number;
  /** Underglow colour, or −1 for none. */
  underglow: number;
  /** Window tint 0..1. */
  tint: number;
  /** 0 none, 1 twin stripes, 2 single offset stripe. */
  stripes: number;
  stripeColor: number;
  plate: string;
  /** Body kit: 0 stock, 1 street splitter and diffuser, 2 track aero (see BUMPERS). */
  bumper: number;
  /** Side skirts: 0 stock, 1 painted sills, 2 carbon blades (see SKIRTS). */
  skirts: number;
  /** Horn voice (index into HORNS). */
  horn: number;
}

export const defaultLook = (def: CarDef): CarLook => ({
  color: def.color, finish: def.price > 35000 ? 'metallic' : 'gloss', rim: 0, rimColor: 0xc8ccd2, spoiler: 0, ride: 0,
  underglow: -1, tint: 0.4, stripes: 0, stripeColor: 0xffffff, plate: 'DL 3C AB 1234', bumper: 0, skirts: 0, horn: 0,
  // F1: red with the white works slash; gun truck: matte olive, army stencil number, olive steel wheels.
  ...(def.model === 'f1' ? { stripes: 1 } : def.model === 'gunTruck' ? { finish: 'matte' as const, plate: '21B 104721K', rimColor: 0x2e331c }
    // Tank: matte, desert disruptive camouflage, army number.
    : def.model === 'tank' ? { finish: 'matte' as const, stripes: 2, plate: '06B 128855H', rimColor: 0x2e331c } 
    // The armoured limousine: smoked, inch-thick glass and a government plate.
    : def.id === 'beast' ? { tint: 0.75, finish: 'gloss' as const, plate: 'DL 1 VIP 0001' } : {}),
});

interface Profile {
  /** Side outline of the lower body (z forward, y up from the ground). */
  lower: [number, number][];
  /** Glasshouse: windscreen base, roof front, roof rear, rear window base. */
  glass: [number, number][];
  belt: number;
  /** Plan-view superellipse exponents (front, rear): higher is boxier. */
  plan?: [number, number];
  /** Cross-section: superellipse exponents above/below the waist, tumblehome, glasshouse exponent. */
  section?: [number, number, number, number];
}

/**
 * Side profile: the style's template (plan and section shape, generic
 * proportions), with the outline replaced by measured points when `sh` is given.
 */
function profile(style: BodyStyle, L: number, H: number, sh?: Shape, form?: CarDef['form']): Profile {
  const t0 = styleProfile(style, L, H);
  const t = { ...t0, plan: form?.plan ?? t0.plan, section: form?.section ?? t0.section };
  if (!sh) return t;
  const f = L / 2, r = -L / 2;
  const sill = sh.sill ?? 0.3;
  const ws = f - sh.wsFront, rf = f - sh.roofFront, rr = r + sh.roofRear, rw = r + sh.rwRear;
  // Bonnet: rises from the nose to the windscreen base along a gentle crown.
  const hood = Math.min(0.22, (f - ws) * 0.3);
  const lower: [number, number][] = [
    [r + 0.08, sill], [f - 0.1, sill], [f, sill + 0.14], [f, sh.noseH],
    [f - hood, sh.noseH + (sh.wsH - sh.noseH) * 0.5], [ws, sh.wsH], [rw, sh.deckH],
  ];
  if (rw > r + 0.16) lower.push([r + 0.1, sh.deckH - 0.02]);
  lower.push([r, sh.deckH - 0.08], [r, sill + 0.1]);
  return { ...t, belt: sh.belt, lower, glass: [[ws, sh.wsH], [rf, H - 0.02], [rr, H - 0.03], [rw, sh.deckH]] };
}

/** Generic side profile per body style, scaled to the car's size. */
function styleProfile(style: BodyStyle, L: number, H: number): Profile {
  const f = L / 2, r = -L / 2;
  const sill = 0.3;
  switch (style) {
    case 'bike':
    case 'auto':
    case 'hatch':
      return {
        belt: H * 0.64,
        lower: [[r + 0.06, sill], [f - 0.08, sill], [f, sill + 0.14], [f, H * 0.48], [f - 0.16, H * 0.58], [f - L * 0.3, H * 0.64], [r + 0.08, H * 0.66], [r, H * 0.58], [r, sill + 0.1]],
        glass: [[f - L * 0.3, H * 0.64], [f - L * 0.5, H - 0.02], [r + L * 0.1, H - 0.03], [r + 0.04, H * 0.66]],
      };
    case 'sedan':
      return {
        belt: H * 0.62,
        lower: [[r + 0.08, sill], [f - 0.1, sill], [f, sill + 0.14], [f, H * 0.45], [f - 0.18, H * 0.54], [f - L * 0.3, H * 0.62], [r + L * 0.2, H * 0.64], [r + 0.12, H * 0.62], [r, H * 0.56], [r, sill + 0.1]],
        glass: [[f - L * 0.3, H * 0.62], [f - L * 0.48, H - 0.02], [r + L * 0.34, H - 0.03], [r + L * 0.2, H * 0.64]],
      };
    case 'suv':
      return {
        belt: H * 0.6,
        plan: [5.5, 8],
        section: [4.5, 8, 0.06, 4.5],
        lower: [[r + 0.08, sill + 0.12], [f - 0.12, sill + 0.12], [f, sill + 0.3], [f, H * 0.5], [f - 0.15, H * 0.56], [f - L * 0.27, H * 0.6], [r + 0.1, H * 0.62], [r, H * 0.56], [r, sill + 0.2]],
        glass: [[f - L * 0.27, H * 0.6], [f - L * 0.42, H - 0.02], [r + 0.12, H - 0.02], [r + 0.05, H * 0.62]],
      };
    case 'coupe':
      return {
        belt: H * 0.6,
        lower: [[r + 0.08, sill - 0.04], [f - 0.12, sill - 0.04], [f, sill + 0.08], [f, H * 0.4], [f - 0.2, H * 0.48], [f - L * 0.34, H * 0.6], [r + L * 0.14, H * 0.63], [r + 0.06, H * 0.62], [r, H * 0.54], [r, sill + 0.06]],
        glass: [[f - L * 0.34, H * 0.6], [f - L * 0.54, H - 0.02], [r + L * 0.32, H - 0.03], [r + L * 0.14, H * 0.63]],
      };
    case 'muscle':
      return {
        belt: H * 0.64,
        lower: [[r + 0.08, sill - 0.02], [f - 0.08, sill - 0.02], [f, sill + 0.12], [f, H * 0.52], [f - 0.12, H * 0.6], [f - L * 0.38, H * 0.66], [r + L * 0.16, H * 0.66], [r + 0.08, H * 0.66], [r, H * 0.6], [r, sill + 0.08]],
        glass: [[f - L * 0.38, H * 0.66], [f - L * 0.52, H - 0.02], [r + L * 0.36, H - 0.02], [r + L * 0.16, H * 0.66]],
      };
    case 'van':
      // Cab-over microvan: short flat nose, raked screen, flat roof, upright tail.
      return {
        belt: H * 0.58,
        plan: [9, 12],
        section: [9, 10, 0.015, 9],
        lower: [[r + 0.05, sill], [f - 0.06, sill], [f, sill + 0.1], [f, H * 0.5], [f - 0.06, H * 0.56], [f - 0.2, H * 0.58], [r + 0.04, H * 0.6], [r, H * 0.56], [r, sill + 0.06]],
        glass: [[f - 0.2, H * 0.58], [f - 0.55, H - 0.02], [r + 0.06, H - 0.02], [r + 0.02, H * 0.6]],
      };
    case 'super':
      return {
        belt: H * 0.56,
        lower: [[r + 0.06, sill - 0.08], [f - 0.12, sill - 0.08], [f, sill - 0.02], [f - 0.05, H * 0.34], [f - L * 0.22, H * 0.46], [f - L * 0.3, H * 0.56], [r + L * 0.2, H * 0.66], [r + 0.08, H * 0.64], [r, H * 0.56], [r, sill]],
        glass: [[f - L * 0.3, H * 0.56], [f - L * 0.5, H - 0.02], [r + L * 0.44, H - 0.06], [r + L * 0.24, H * 0.64]],
      };
  }
}

/** Piecewise-linear y(z) through points (any order), clamped at the ends. */
function interp(pts: [number, number][]) {
  const s = [...pts].sort((a, b) => a[0] - b[0]);
  return (z: number) => {
    if (z <= s[0][0]) return s[0][1];
    for (let i = 0; i < s.length - 1; i++) {
      const [z0, y0] = s[i], [z1, y1] = s[i + 1];
      if (z <= z1) return z1 - z0 < 1e-6 ? Math.max(y0, y1) : y0 + ((y1 - y0) * (z - z0)) / (z1 - z0);
    }
    return s[s.length - 1][1];
  };
}

/** Box-filtered copy of f over ±w, for softening creases in the side profile. */
function smooth(f: (z: number) => number, w: number) {
  return (z: number) => (f(z - w) + f(z - w / 2) * 2 + f(z) * 2 + f(z + w / 2) * 2 + f(z + w)) / 8;
}

const spow = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;

/**
 * The car's body surfaces as functions of z, shared by the shell, the
 * glasshouse and everything placed on them (lamps, plates, mirrors).
 */
interface Body {
  f: number;
  r: number;
  /** Plan half-width at z (with wheel-arch flares). */
  hw: (z: number) => number;
  top: (z: number) => number;
  bot: (z: number) => number;
  /** Height the fenders must clear over the wheel arches at z (−∞ away from them). */
  archTop: (z: number) => number;
  /** Half-width of the shell at height y in the slice at z. */
  xAt: (z: number, y: number) => number;
  /** Front/rear surface z at lateral offset x and height y (scan). */
  frontZ: (x: number, y: number) => number;
  rearZ: (x: number, y: number) => number;
  /** Superellipse exponents above/below the waist and the tumblehome. */
  nTop: number;
  nBot: number;
  tumble: number;
}


function makeBody(p: Profile, L: number, W: number, arches: { z: number; r: number; cy: number }[]): Body {
  const f = L / 2, r = -L / 2;
  const [N_TOP, N_BOT, TUMBLE] = p.section ?? [3, 7, 0.09];
  const lo = p.lower;
  const chain = lo.slice(3, lo.length - 1) as [number, number][];
  const top = smooth(interp(chain), 0.12);
  const sill = lo[0][1];
  const frontBot = lo[2][1], rearBot = lo[lo.length - 1][1];
  const fz = lo[1][0], rz = lo[0][0];
  const baseBot = (z: number) => {
    if (z > fz) return sill + (frontBot - sill) * ((z - fz) / (f - fz)) ** 1.6;
    if (z < rz) return sill + (rearBot - sill) * ((rz - z) / (rz - r)) ** 1.6;
    return sill;
  };
  const bot = (z: number) => {
    let y = baseBot(z);
    for (const a of arches) {
      const d = z - a.z;
      if (Math.abs(d) < a.r) y = Math.max(y, a.cy + Math.sqrt(a.r * a.r - d * d) * 0.98);
    }
    return y;
  };
  const hw = (z: number) => {
    const t = z >= 0 ? z / f : z / r;
    const m = z >= 0 ? (p.plan?.[0] ?? 4.2) : (p.plan?.[1] ?? 6);
    const plan = Math.max(0, 1 - Math.min(1, t) ** m) ** (1 / m);
    let flare = 0;
    for (const a of arches) flare += 0.032 * Math.exp(-(((z - a.z) / (a.r * 1.05)) ** 2));
    return (W / 2 - 0.035) * plan + flare * plan;
  };
  // Cross-section: superellipse with a rounder top (shoulder) and tumblehome.
  const xAt = (z: number, y: number) => {
    const yb = bot(z), yt = top(z);
    const yc = (yb + yt) / 2, hh = Math.max(0.01, (yt - yb) / 2);
    const s = Math.max(-1, Math.min(1, (y - yc) / hh));
    const n = s > 0 ? N_TOP : N_BOT;
    const c = Math.max(0, 1 - Math.abs(s) ** n) ** (1 / n);
    return hw(z) * c * (1 - TUMBLE * Math.max(0, s) ** 1.5);
  };
  /** First z from the tip inwards where the shell reaches |x| at height y (coarse march, then bisection). */
  const scan = (x: number, y: number, from: number, to: number) => {
    const n = 120;
    const ax = Math.abs(x);
    let prev = from;
    for (let i = 1; i <= n; i++) {
      const z = from + ((to - from) * i) / n;
      if (xAt(z, y) >= ax) {
        let a = prev, c = z;
        for (let k = 0; k < 14; k++) {
          const mid = (a + c) / 2;
          if (xAt(mid, y) >= ax) c = mid;
          else a = mid;
        }
        return c;
      }
      prev = z;
    }
    return to;
  };
  const archTop = (z: number) => {
    let y = -Infinity;
    for (const a of arches) {
      const d = z - a.z;
      const reach = a.r + 0.12;
      if (Math.abs(d) < reach) {
        // Arch curve plus a lip, eased out past the arch so the hump blends into the panel.
        const inside = Math.abs(d) < a.r ? Math.sqrt(a.r * a.r - d * d) : 0;
        const ease = Math.abs(d) < a.r ? 1 : 1 - (Math.abs(d) - a.r) / 0.12;
        y = Math.max(y, a.cy + inside + 0.055 * ease);
      }
    }
    return y;
  };
  return { f, r, hw, top, bot, archTop, xAt, frontZ: (x, y) => scan(x, y, f, 0), rearZ: (x, y) => scan(x, y, r, 0), nTop: N_TOP, nBot: N_BOT, tumble: TUMBLE };
}

/** Lofted lower body: rings of `M` points at slices along z, closed at the tips. */
function shellGeometry(b: Body, zs: number[], M: number) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const z of zs) {
    const yb = b.bot(z), yt0 = Math.max(b.top(z), yb + 0.08);
    // Over the wheels the section is raised to clear the arch; the centre of the
    // bonnet/deck is then pulled back down, leaving humps over the fenders only.
    const yt = Math.max(yt0, b.archTop(z));
    const lift = yt - yt0;
    const yc = (yb + yt) / 2, hh = Math.max(0.005, (yt - yb) / 2);
    const w = b.hw(z);
    for (let k = 0; k < M; k++) {
      const th = (k / M) * Math.PI * 2;
      const c = Math.cos(th), s = Math.sin(th);
      const n = s > 0 ? b.nTop : b.nBot;
      const sy = spow(s, 2 / n);
      const x = w * spow(c, 2 / n) * (1 - b.tumble * Math.max(0, sy) ** 1.5);
      let y = yc + hh * sy;
      if (lift > 0 && sy > 0) {
        const t = Math.min(1, Math.max(0, (Math.abs(x) / w - 0.42) / 0.3));
        const fender = t * t * (3 - 2 * t);
        y -= lift * (1 - fender) * sy;
      }
      pos.push(x, y, z);
    }
  }
  for (let i = 0; i < zs.length - 1; i++) {
    for (let k = 0; k < M; k++) {
      const a = i * M + k, bq = i * M + ((k + 1) % M), c = (i + 1) * M + k, d = (i + 1) * M + ((k + 1) % M);
      idx.push(a, bq, c, bq, d, c);
    }
  }
  // Tip caps (fans) so the nose and tail are closed.
  const capFan = (ring: number, flip: boolean) => {
    const z = zs[ring];
    const centre = pos.length / 3;
    pos.push(0, (b.bot(z) + b.top(z)) / 2, z);
    for (let k = 0; k < M; k++) {
      const a = ring * M + k, bq = ring * M + ((k + 1) % M);
      if (flip) idx.push(centre, bq, a);
      else idx.push(centre, a, bq);
    }
  };
  capFan(0, true);
  capFan(zs.length - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Slice positions: fine near the tips and arches, coarser elsewhere. */
function slices(b: Body, arches: { z: number; r: number }[]) {
  const zs: number[] = [];
  let z = b.r + 0.002;
  while (z < b.f - 0.002) {
    zs.push(z);
    const nearTip = Math.min(z - b.r, b.f - z) < 0.3;
    const nearArch = arches.some((a) => Math.abs(z - a.z) < a.r + 0.05);
    z += nearTip ? 0.018 : nearArch ? 0.025 : 0.06;
  }
  zs.push(b.f - 0.002);
  return zs;
}

export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function plateTexture(text: string) {
  return canvasTex(512, 112, (g) => {
    g.fillStyle = '#f6f6f0';
    g.beginPath();
    g.roundRect(0, 0, 512, 112, 12);
    g.fill();
    g.strokeStyle = '#111';
    g.lineWidth = 6;
    g.beginPath();
    g.roundRect(5, 5, 502, 102, 10);
    g.stroke();
    g.fillStyle = '#1a3d8f';
    g.fillRect(12, 12, 44, 88);
    g.fillStyle = '#fff';
    g.font = 'bold 22px sans-serif';
    g.textAlign = 'center';
    g.fillText('IND', 34, 88);
    g.fillStyle = '#111';
    g.font = 'bold 70px "Arial Narrow", Arial, sans-serif';
    g.fillText(text, 284, 82, 430);
  });
}

let honeycomb: THREE.Texture | null = null;
function grilleTexture() {
  honeycomb ??= canvasTex(128, 128, (g) => {
    g.fillStyle = '#060606';
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#2b2d31';
    g.lineWidth = 3;
    const s = 16;
    for (let y = -1; y < 10; y++)
      for (let x = -1; x < 10; x++) {
        const cx = x * s * 1.5, cy = y * s * 1.732 + (x % 2 ? s * 0.866 : 0);
        g.beginPath();
        for (let i = 0; i < 6; i++) g.lineTo(cx + Math.cos((i * Math.PI) / 3) * s * 0.9, cy + Math.sin((i * Math.PI) / 3) * s * 0.9);
        g.closePath();
        g.stroke();
      }
  });
  honeycomb.wrapS = honeycomb.wrapT = THREE.RepeatWrapping;
  return honeycomb;
}

/** Fine diamond mesh for grilles and intakes. */
let diamond: THREE.Texture | null = null;
function meshTexture() {
  diamond ??= canvasTex(64, 64, (g) => {
    g.fillStyle = '#040405';
    g.fillRect(0, 0, 64, 64);
    g.strokeStyle = '#34373c';
    g.lineWidth = 3;
    for (let i = -64; i <= 128; i += 16) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 64, 64);
      g.moveTo(i, 64);
      g.lineTo(i + 64, 0);
      g.stroke();
    }
  });
  diamond.wrapS = diamond.wrapT = THREE.RepeatWrapping;
  return diamond;
}

/** Tyre: tread blocks across the crown, lettering on the sidewall. */
let tyreTex: THREE.Texture | null = null;
function tyreTexture() {
  tyreTex ??= canvasTex(2048, 256, (g) => {
    g.fillStyle = '#1b1b1d';
    g.fillRect(0, 0, 2048, 256);
    // The middle rows are the tread band (see tyreGeometry), the rest sidewalls.
    g.fillStyle = '#0d0d0e';
    for (let i = 0; i < 96; i++) {
      const x = (i / 96) * 2048;
      g.fillRect(x, 80, 6, 96);
      g.fillRect(x + 10, 104, 4, 48);
      // Notches where the tread turns over the shoulder.
      g.fillRect(x + 3, 176, 7, 14);
      g.fillRect(x + 3, 66, 7, 14);
    }
    g.fillRect(0, 112, 2048, 6);
    g.fillRect(0, 140, 2048, 6);
    // Moulded rings, then lettering: raised rubber, barely lighter than the wall. It is drawn wide
    // because the band is squeezed round the tyre.
    g.fillStyle = '#28282b';
    for (const y of [196, 247]) g.fillRect(0, y, 2048, 2);
    g.fillStyle = '#3d3d41';
    g.font = 'bold 17px Arial, sans-serif';
    for (const off of [0, 1024]) {
      g.save();
      g.translate(off + 60, 228);
      g.scale(1.7, 1);
      g.fillText('CARWALA  SPORT', 0, 0);
      g.font = 'bold 11px Arial, sans-serif';
      g.fillText('TUBELESS  RADIAL  94W', 330, 0);
      g.restore();
    }
  });
  return tyreTex;
}

let discTex: THREE.Texture | null = null;
function brakeDiscTexture() {
  discTex ??= canvasTex(256, 256, (g) => {
    const grad = g.createRadialGradient(128, 128, 30, 128, 128, 128);
    grad.addColorStop(0, '#3a3a3c');
    grad.addColorStop(0.45, '#8d8f93');
    grad.addColorStop(1, '#6f7175');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#1b1b1d';
    for (let ring = 0; ring < 3; ring++)
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2 + ring * 0.13;
        const rr = 70 + ring * 18;
        g.beginPath();
        g.arc(128 + Math.cos(a) * rr, 128 + Math.sin(a) * rr, 3.2, 0, Math.PI * 2);
        g.fill();
      }
    g.strokeStyle = 'rgba(40,40,40,0.5)';
    for (let i = 0; i < 360; i += 3) {
      g.beginPath();
      g.arc(128, 128, 60 + (i % 60), 0, Math.PI * 2);
      g.stroke();
    }
  });
  return discTex;
}

/* ---------------- Materials ---------------- */

/** Live reflection probe shared by every car that should show the city in its paint. */
const reflective = new Set<WeakRef<THREE.MeshStandardMaterial>>();
let carEnv: THREE.Texture | null = null;

/** Sets the reflection map for player/remote car paint, glass and chrome (null: sky only). */
export function setCarEnvironment(tex: THREE.Texture | null) {
  carEnv = tex;
  for (const ref of reflective) {
    const m = ref.deref();
    if (!m) {
      reflective.delete(ref);
      continue;
    }
    if (m.envMap !== tex) {
      m.envMap = tex;
      m.needsUpdate = true;
    }
  }
}

export function reflect<T extends THREE.MeshStandardMaterial>(m: T, intensity = 1) {
  m.envMap = carEnv;
  m.envMapIntensity = intensity;
  reflective.add(new WeakRef(m));
  reflectiveSet.add(m);
  return m;
}

const reflectiveSet = new WeakSet<THREE.Material>();

/** Whether a material picks up the car's reflection probe (see setCarEnvironment). */
export function isReflective(m: THREE.Material) {
  return reflectiveSet.has(m);
}

export type PaintMaterial = THREE.MeshPhysicalMaterial & { carUniforms: PaintUniforms };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Uni<T> = any & { value: T };
interface PaintUniforms {
  stripeColor: Uni<THREE.Color>;
  stripeA: Uni<number>;
  stripeB: Uni<number>;
  stripeW: Uni<number>;
  seams: Uni<THREE.Vector4>;
  seamY: Uni<THREE.Vector2>;
  flake: Uni<number>;
}

/**
 * Car paint: clear-coated physical material with metallic flake, plus racing
 * stripes and panel shut-lines drawn in the shader (in body space), so a
 * colour change in the garage never needs a rebuild.
 */
export function paintMaterial(color: number, finish: Finish): PaintMaterial {
  const node = new THREE.MeshPhysicalNodeMaterial({ color, clearcoat: 1, clearcoatRoughness: 0.03 });
  const m = node as unknown as PaintMaterial;
  const u: PaintUniforms = {
    stripeColor: uniform(new THREE.Color(0xffffff)),
    stripeA: uniform(99),
    stripeB: uniform(99),
    stripeW: uniform(0.085),
    seams: uniform(new THREE.Vector4(99, 99, 99, 99)),
    seamY: uniform(new THREE.Vector2(0, 0)),
    flake: uniform(0),
  };
  m.carUniforms = u;
  const p = positionLocal;
  const up = normalLocal.y;
  // Stripes run over every upward-facing painted surface (bonnet, roof, boot).
  const band = (c: typeof u.stripeA) => smoothstep(u.stripeW, u.stripeW.sub(0.006), abs(p.x.sub(c)));
  const stripe = max(band(u.stripeA), band(u.stripeB)).mul(smoothstep(0.25, 0.45, up));
  // Shut lines: door gaps (vertical, on the sides) and the bonnet line.
  const side = smoothstep(0.55, 0.75, abs(normalLocal.x));
  const inY = step(u.seamY.x, p.y).mul(step(p.y, u.seamY.y));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gap = (z: any) => smoothstep(0.0045, 0.0015, abs(p.z.sub(z)));
  const doorGaps = max(max(gap(u.seams.x), gap(u.seams.y)), gap(u.seams.z)).mul(side).mul(inY);
  const bonnet = gap(u.seams.w).mul(smoothstep(0.5, 0.7, up));
  const shut = max(doorGaps, bonnet);
  node.colorNode = mix(materialColor, u.stripeColor, stripe).mul(float(1).sub(shut.mul(0.85)));
  // Metallic flake: tiny random tilts of the base-layer normal under the clear coat.
  const cell = floor(p.mul(1400));
  const seed = cell.x.add(cell.y.mul(57.13)).add(cell.z.mul(113.7));
  const jitter = vec3(hash(seed), hash(seed.add(17.3)), hash(seed.add(41.9))).sub(0.5);
  // Cells smaller than a pixel would show as grain, so the flake fades out with distance.
  const cells = fwidth(p).length().mul(1400);
  node.normalNode = normalize(normalView.add(jitter.mul(u.flake).mul(smoothstep(2.5, 0.7, cells))));
  setFinish(m, finish);
  return reflect(m, m.envMapIntensity);
}

export function setFinish(m: THREE.MeshPhysicalMaterial, finish: Finish) {
  const u = (m as Partial<PaintMaterial>).carUniforms;
  m.metalness = 0.0;
  m.roughness = 0.32;
  m.clearcoat = 1;
  m.clearcoatRoughness = 0.03;
  // Under the lacquer the paint itself hardly mirrors: with both layers at full strength black turned milky.
  m.specularIntensity = finish === 'matte' ? 1 : 0.2;
  // Metal finishes are all reflection; on plain gloss a full-strength street turns black brown and red pink.
  m.envMapIntensity = finish === 'gloss' ? 0.5 : finish === 'metallic' ? 0.7 : 1;
  m.iridescence = 0;
  m.sheen = 0;
  let flake = 0;
  switch (finish) {
    case 'metallic':
      m.metalness = 0.62;
      m.roughness = 0.36;
      flake = 0.09;
      break;
    case 'matte':
      m.roughness = 0.72;
      m.clearcoat = 0.0;
      break;
    case 'pearl':
      m.metalness = 0.35;
      m.roughness = 0.3;
      m.iridescence = 1;
      m.iridescenceIOR = 1.7;
      m.iridescenceThicknessRange = [180, 520];
      flake = 0.05;
      break;
    case 'chrome':
      m.metalness = 1;
      m.roughness = 0.05;
      break;
  }
  if (u) u.flake.value = flake;
  m.needsUpdate = true;
}

export interface BuiltCar {
  root: THREE.Group;
  /** Wheel pivots (steer + suspension), FL FR RL RR, and spinners inside them. */
  pivots: THREE.Group[];
  spinners: THREE.Group[];
  paint: THREE.MeshPhysicalMaterial;
  /** Meshes that dent on impact. */
  dentable: THREE.Mesh[];
  headLamp: THREE.MeshStandardMaterial;
  tailLamp: THREE.MeshStandardMaterial;
  /** High-mounted stop lamp (lit only when braking), reverse lamps, and the indicators per side (left = +x). */
  stopLamp?: THREE.MeshStandardMaterial;
  reverseLamp?: THREE.MeshStandardMaterial;
  indL?: THREE.MeshStandardMaterial;
  indR?: THREE.MeshStandardMaterial;
  glow: THREE.Mesh | null;
  /** A motorcycle's rider, apart from the bike (thrown off in a crash). */
  rider?: THREE.Group;
  /** The driver's seat, worked out when the player gets in (see car/Seat.ts). */
  seat?: () => Seat;
  /** Local positions of the headlights (for beams) and exhaust. */
  headPos: THREE.Vector3[];
  exhaust: THREE.Vector3;
  /** y of the ground under the body at rest, in chassis space. */
  groundY: number;
}

export const shared = {
  tire: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, map: null }),
  trim: new THREE.MeshStandardMaterial({ color: 0x0e0f11, roughness: 0.55, metalness: 0.1 }),
  gloss: new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 }),
  chrome: new THREE.MeshStandardMaterial({ color: 0xe8ebef, roughness: 0.06, metalness: 1 }),
  caliper: new THREE.MeshPhysicalMaterial({ color: 0xc8102e, roughness: 0.35, clearcoat: 1 }),
  disc: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.85 }),
  hub: new THREE.MeshStandardMaterial({ color: 0x2a2b2e, roughness: 0.5, metalness: 0.7 }),
  interior: new THREE.MeshStandardMaterial({ color: 0x17171a, roughness: 0.85 }),
  seat: new THREE.MeshStandardMaterial({ color: 0x2a2421, roughness: 0.75 }),
  lensClear: new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.25, clearcoat: 1, depthWrite: false,
  }),
  housing: new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.25, metalness: 0.9 }),
  drl: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe8f2ff, emissiveIntensity: 3.2 }),
  amber: new THREE.MeshStandardMaterial({ color: 0x6a3a00, emissive: 0xff8a10, emissiveIntensity: 0.2, roughness: 0.2 }),
  mirror: new THREE.MeshStandardMaterial({ color: 0x5d6670, roughness: 0.02, metalness: 1 }),
  exhaust: new THREE.MeshStandardMaterial({ color: 0x9a9ca0, roughness: 0.25, metalness: 1, side: THREE.DoubleSide }),
  soot: new THREE.MeshBasicMaterial({ color: 0x050505 }),
};
shared.tire.map = tyreTexture();
shared.disc.map = brakeDiscTexture();
reflect(shared.chrome, 1.2);
reflect(shared.gloss, 1);
reflect(shared.housing, 1);
reflect(shared.lensClear, 1.4);
reflect(shared.mirror, 1);

let blobTex: THREE.Texture | null = null;

/**
 * Builds a car procedurally from its definition and look: a lofted body
 * shell with flared wheel arches, glasshouse with pillars and an interior
 * behind tinted glass, lens headlights with LED strips, plates, mirrors,
 * detailed wheels (lettered tyres, multi-piece rims, drilled discs), spoiler,
 * stripes, underglow and a contact shadow. Chassis space: +z forward, +x
 * left, origin at the physics body's centre (wheel mounts come from the sim).
 */
/** Builds a car's body, wheels, lamps and driver, then merges its parts to keep draw calls down. */
export function buildCar(def: CarDef, look: CarLook, mounts: [number, number, number][], wheelRadius: number, suspRest: number): BuiltCar {
  // Hand-built models (F1 car, gun truck) in src/cars/models.
  const car = buildModel(def, look, mounts, wheelRadius, suspRest) ?? compactCar(buildParts(def, look, mounts, wheelRadius, suspRest));
  // The underglow's pool of light lies on the road, not on the body.
  groundGlow(car, mounts, wheelRadius, suspRest);
  return car;
}

function buildParts(def: CarDef, look: CarLook, mounts: [number, number, number][], wheelRadius: number, suspRest: number): BuiltCar {
  if (def.style === 'bike') return buildBike(def, look, mounts, wheelRadius, suspRest);
  if (def.style === 'auto') return buildAuto(def, look, mounts, wheelRadius, suspRest);
  const baked = bakedCar(def.id) ?? farCar(def.id);
  if (baked) return buildReal(def, look, mounts, wheelRadius, suspRest, baked);
  const root = new THREE.Group();
  const L = def.length, W = def.width, H = def.height;
  // Ground at rest relative to chassis origin (wheel mount, ~60% extended suspension, tyre).
  const groundY = mounts[0][1] - suspRest * 0.62 - wheelRadius;
  const body = new THREE.Group();
  body.position.y = groundY;
  root.add(body);
  const style = def.style;

  const paint = paintMaterial(look.color, look.finish);
  const pu = paint.carUniforms;
  // Side and rear glass: tinted per the car's look. The windscreen is laminated and legally clear
  // (70% light through, faint green at the edges) so the cabin shows through it, with a blue-grey
  // sun band along the top and the black ceramic frit border real screens are bonded with.
  const glass = reflect(new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x1d2731).lerp(new THREE.Color(0x030405), look.tint), metalness: 0, roughness: 0.015,
    transparent: true, opacity: 0.8 + look.tint * 0.16, depthWrite: false, specularIntensity: 1, ior: 1.52,
  }), 1.6);
  const screen = reflect(new THREE.MeshPhysicalMaterial({
    color: 0x1e2c29, metalness: 0, roughness: 0.01, transparent: true, opacity: 0.5 + look.tint * 0.12, depthWrite: false, specularIntensity: 1, ior: 1.52,
  }), 1.8);
  const shade = reflect(new THREE.MeshPhysicalMaterial({
    color: 0x0c1826, metalness: 0, roughness: 0.01, transparent: true, opacity: 0.9, depthWrite: false, specularIntensity: 1, ior: 1.52,
  }), 1.8);
  const p = profile(style, L, H, def.shape, def.form);
  const zF = mounts[0][2], zR = mounts[2][2];
  const archR = wheelRadius + 0.075;
  const arches = [{ z: zF, r: archR, cy: wheelRadius }, { z: zR, r: archR, cy: wheelRadius }];
  const b = makeBody(p, L, W, arches);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], parent: THREE.Object3D = body, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  /** Geometry with an object transform baked in, so body-space shader effects line up. */
  const o3 = new THREE.Object3D();
  const placed = (geo: THREE.BufferGeometry, pos: THREE.Vector3Like, look?: THREE.Vector3Like, scale?: THREE.Vector3Like, rot?: THREE.Euler) => {
    o3.position.set(pos.x, pos.y, pos.z);
    o3.rotation.set(0, 0, 0);
    o3.scale.set(1, 1, 1);
    if (look) o3.lookAt(look.x, look.y, look.z);
    if (rot) o3.rotation.set(rot.x, rot.y, rot.z);
    if (scale) o3.scale.set(scale.x, scale.y, scale.z);
    o3.updateMatrix();
    return geo.applyMatrix4(o3.matrix);
  };

  const [ws, rf, rr, rw] = p.glass;
  const narrow = def.form?.narrow ?? (style === 'van' ? [0.96, 0.9] : style === 'suv' ? [0.9, 0.82] : style === 'super' ? [0.8, 0.62] : [0.86, 0.7]);

  // ---- Lower shell: paint outside, black underside and wheel-well liners, dark cabin floor. ----
  const zs = slices(b, arches);
  const shellGeo = shellGeometry(b, zs, 56);
  {
    const idx = shellGeo.index!.array;
    const P = shellGeo.attributes.position;
    const paintIdx: number[] = [], trimIdx: number[] = [];
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < idx.length; i += 3) {
      va.fromBufferAttribute(P, idx[i]);
      vb.fromBufferAttribute(P, idx[i + 1]);
      vc.fromBufferAttribute(P, idx[i + 2]);
      n.subVectors(vc, vb).cross(va.clone().sub(vb)).normalize();
      const y = (va.y + vb.y + vc.y) / 3;
      const z = (va.z + vb.z + vc.z) / 3;
      const low = y < b.bot(z) + 0.05;
      const x = Math.abs(va.x + vb.x + vc.x) / 3;
      const cabin = z < ws[0] - 0.02 && z > rw[0] + 0.02 && x < b.hw(z) * narrow[0] - 0.05 && n.y > 0.3;
      (n.y < -0.35 || low || cabin ? trimIdx : paintIdx).push(idx[i], idx[i + 1], idx[i + 2]);
    }
    shellGeo.setIndex([...paintIdx, ...trimIdx]);
    shellGeo.addGroup(0, paintIdx.length, 0);
    shellGeo.addGroup(paintIdx.length, trimIdx.length, 1);
  }
  const lower = add(shellGeo, [paint, shared.trim]);

  // ---- Glasshouse: one loft, faces sorted into glass / roof / pillars / seals. ----
  const gTop = smooth(interp(p.glass as [number, number][]), 0.05);
  const roofCrown = (z: number) => (z < rf[0] && z > rr[0] ? 0.015 * Math.sin(((z - rr[0]) / (rf[0] - rr[0])) * Math.PI) : 0);
  const G = 26;
  const gz: number[] = [];
  for (let z = rw[0]; z <= ws[0] + 1e-6; z += 0.03) gz.push(z);
  if (gz[gz.length - 1] < ws[0]) gz.push(ws[0]);
  const gPos: number[] = [];
  for (const z of gz) {
    const yb = b.top(z) - 0.03;
    const yt = Math.max(yb + 0.005, gTop(z) + roofCrown(z));
    const w0 = b.hw(z) * narrow[0], w1 = b.hw(z) * narrow[1];
    for (let k = 0; k < G; k++) {
      const th = Math.PI * (1 - k / (G - 1));
      const c = Math.cos(th), s = Math.sin(th);
      const gn = p.section?.[3] ?? 3.6;
      const sy = Math.abs(s) ** (2 / gn);
      const x = spow(c, 2 / gn) * (w0 + (w1 - w0) * sy);
      gPos.push(x, yb + (yt - yb) * sy, z);
    }
  }
  // B-pillar; the van's front doors sit over the front wheels, then a sliding door and a quarter window.
  const bz = style === 'van' ? ws[0] - 0.82 : (ws[0] + rw[0]) / 2 + (style === 'coupe' || style === 'super' ? 0.25 : 0.05);
  const cz = style === 'van' ? bz - 0.95 : -99;
  const glassIdx: number[] = [], roofIdx: number[] = [], trimIdx: number[] = [], chromeIdx: number[] = [], screenIdx: number[] = [], shadeIdx: number[] = [];
  const twoDoor = style === 'coupe' || style === 'super' || style === 'muscle';
  for (let i = 0; i < gz.length - 1; i++) {
    const z = (gz[i] + gz[i + 1]) / 2;
    for (let k = 0; k < G - 1; k++) {
      const a = i * G + k, bq = i * G + k + 1, c = (i + 1) * G + k, d = (i + 1) * G + k + 1;
      const th = Math.PI * (1 - (k + 0.5) / (G - 1));
      const side = Math.abs(Math.cos(th));
      let list = glassIdx;
      if (side > 0.985) list = style === 'sedan' || style === 'muscle' ? chromeIdx : trimIdx; // belt seal
      else if (z > rf[0]) {
        // Windscreen: frit border at the pillars, base and header; sun band across the top.
        if (side < 0.6) list = side > 0.5 || z > ws[0] - 0.07 || z < rf[0] + 0.05 ? trimIdx : z < rf[0] + 0.05 + (ws[0] - rf[0]) * 0.16 ? shadeIdx : screenIdx;
        else list = side < 0.8 ? roofIdx : glassIdx; // A-pillar, then the front quarter light
      } else if (z < rr[0]) {
        // Rear screen with its frit border (and the defogger is too fine to see).
        if (side < 0.5) list = side > 0.42 || z < rw[0] + 0.05 || z > rr[0] - 0.04 ? trimIdx : glassIdx;
        else list = style === 'super' || side < 0.82 ? roofIdx : glassIdx; // C-pillar
      }
      else if (side < 0.66) list = roofIdx;
      else if (side < 0.76) list = trimIdx; // drip rail / window frame
      else if (style === 'van' && (Math.abs(z - bz) < 0.06 || Math.abs(z - cz) < 0.07)) list = roofIdx; // body-colour pillars
      else if (!twoDoor && Math.abs(z - bz) < 0.05) list = trimIdx; // B-pillar
      else if (twoDoor && z < bz - 0.05 && z > rr[0] + 0.02 && style !== 'super') list = glassIdx;
      list.push(a, c, bq, bq, c, d);
    }
  }
  const ghGeo = new THREE.BufferGeometry();
  ghGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
  ghGeo.setIndex([...roofIdx, ...trimIdx, ...chromeIdx, ...glassIdx, ...screenIdx, ...shadeIdx]);
  let o = 0;
  for (const [list, mi] of [[roofIdx, 0], [trimIdx, 1], [chromeIdx, 2], [glassIdx, 3], [screenIdx, 4], [shadeIdx, 5]] as const) {
    ghGeo.addGroup(o, list.length, mi);
    o += list.length;
  }
  ghGeo.computeVertexNormals();
  add(ghGeo, [paint, shared.gloss, shared.chrome, glass, screen, shade]);

  // ---- Interior (right-hand drive): dash, seats, steering wheel. ----
  {
    const cabinFront = ws[0] - 0.12, beltY = p.belt;
    const dash = add(new THREE.BoxGeometry(W * 0.78, 0.16, 0.34), shared.interior, body, false);
    dash.position.set(0, beltY - 0.06, cabinFront - 0.05);
    const seatZ = (ws[0] + rw[0]) / 2 + (twoDoor ? -0.05 : 0.22);
    for (const sx of [0.34, -0.34]) {
      const back = add(new THREE.CapsuleGeometry(0.2, 0.28, 4, 10), shared.seat, body, false);
      back.scale.set(1, 1, 0.45);
      back.position.set(sx * W * 0.62, beltY + 0.02, seatZ - 0.18);
      back.rotation.x = -0.18;
    }
    if (!twoDoor) {
      const bench = add(new THREE.CapsuleGeometry(0.2, W * 0.5, 4, 10), shared.seat, body, false);
      bench.rotation.z = Math.PI / 2;
      bench.scale.set(1, 1, 0.45);
      bench.position.set(0, beltY - 0.02, seatZ - 0.85);
    }
    const wheel = add(new THREE.TorusGeometry(0.17, 0.022, 8, 24), shared.interior, body, false);
    wheel.position.set(-W * 0.21, beltY + 0.05, cabinFront - 0.32);
    wheel.rotation.x = -0.45;
    // The driver (right-hand drive): reclined in the seat, hands at ten-to-two, feet on the pedals.
    const dx = -W * 0.21, wz = cabinFront - 0.32, wy = beltY + 0.05;
    const roofAt = gTop(seatZ - 0.1);
    const hipY = Math.min(beltY - 0.22, roofAt - 0.98);
    const drv = rider({
      hip: new THREE.Vector3(dx, hipY, seatZ - 0.12), lean: -0.2,
      hands: [new THREE.Vector3(dx + 0.15, wy + 0.06, wz - 0.03), new THREE.Vector3(dx - 0.15, wy + 0.06, wz - 0.03)],
      feet: [new THREE.Vector3(dx + 0.1, hipY - 0.32, cabinFront - 0.12), new THREE.Vector3(dx - 0.12, hipY - 0.32, cabinFront - 0.1)],
      shirt: [0xe8e4da, 0x24344f, 0x6b1f2a, 0x3d4a3a, 0xd0d6de][Math.floor(Math.abs(Math.sin(look.color * 0.37)) * 5)], pants: 0x2a2c32, helmet: null,
    });
    drv.traverse((m) => {
      if (m instanceof THREE.Mesh) m.castShadow = false;
    });
    body.add(drv);
  }

  // ---- Lamps ----
  const headLamp = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, emissive: 0xfff3dc, emissiveIntensity: 0.4, roughness: 0.1, metalness: 0.3 });
  const tailLamp = new THREE.MeshPhysicalMaterial({ color: 0x3a0203, emissive: 0xff0a0a, emissiveIntensity: 0.6, roughness: 0.08, clearcoat: 1 });
  // Lamps driven separately: the high stop lamp, reversing lamps (clear lens over a white bulb),
  // and amber indicators per side so they can blink.
  const stopLamp = new THREE.MeshPhysicalMaterial({ color: 0x2a0203, emissive: 0xff0808, emissiveIntensity: 0, roughness: 0.08, clearcoat: 1 });
  const reverseLamp = new THREE.MeshPhysicalMaterial({ color: 0xc9ccd0, emissive: 0xf4f7ff, emissiveIntensity: 0, roughness: 0.05, clearcoat: 1 });
  const indL = shared.amber.clone(), indR = shared.amber.clone();
  const amberOf = (sx: number) => (sx > 0 ? indL : indR);
  const sphere = new THREE.SphereGeometry(1, 32, 16);
  // Front and rear layouts scale with the height of the nose and tail.
  const nBot = b.bot(b.f - 0.1), nH = b.top(b.f - 0.1) - nBot;
  const lampY = Math.min(nBot + nH * 0.74, b.top(b.f - 0.1) - 0.05);
  const intakeY = nBot + Math.max(0.07, nH * 0.22);
  const tBot = b.bot(b.r + 0.1), tH = b.top(b.r + 0.1) - tBot;
  const headPos: THREE.Vector3[] = [];
  /** Outward normal of the shell surface |x| = xAt(z, y): (sign x, −∂xAt/∂y, −∂xAt/∂z). */
  const normalAt = (x: number, y: number, z: number) => {
    const e = 0.01;
    const dy = (b.xAt(z, y + e) - b.xAt(z, y - e)) / (2 * e);
    const dz = (b.xAt(z + e, y) - b.xAt(z - e, y)) / (2 * e);
    return new THREE.Vector3(Math.sign(x), -dy, -dz).normalize();
  };
  const face = FACES[def.id] ?? FACES.toofan;
  /** A point on the nose (front) or tail (rear) surface with its outward normal, leaning towards straight ahead/behind. */
  const onFront = (x: number, y: number, lean = 0.3) => {
    const z = b.frontZ(x, y);
    return { c: new THREE.Vector3(x, y, z), n: normalAt(x, y, z).lerp(new THREE.Vector3(0, 0, 1), lean).normalize() };
  };
  const onRear = (x: number, y: number, lean = 0.4) => {
    const z = b.rearZ(x, y);
    return { c: new THREE.Vector3(x, y, z), n: normalAt(x, y, z).lerp(new THREE.Vector3(0, 0, -1), lean).normalize() };
  };
  /** An ellipsoid lens/pad facing along n. */
  const pad = (c: THREE.Vector3, n: THREE.Vector3, sx: number, sy: number, d: number, mat: THREE.Material, out = 0, rotZ = 0) => {
    const g = sphere.clone();
    if (rotZ) g.rotateZ(rotZ);
    const pc = c.clone().addScaledVector(n, out);
    return add(placed(g, pc, pc.clone().add(n), new THREE.Vector3(sx, sy, d)), mat, body, false);
  };
  /** A rounded slab facing along n (rectangular lamps, grilles, vents). */
  const slab = (c: THREE.Vector3, n: THREE.Vector3, w: number, h: number, d: number, mat: THREE.Material, out = 0, rotZ = 0) => {
    const g = new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.45);
    if (rotZ) g.rotateZ(rotZ);
    const pc = c.clone().addScaledVector(n, out);
    return add(placed(g, pc, pc.clone().add(n)), mat, body, false);
  };

  // ---- Headlamps: shape, projectors and DRL graphic per model ----
  const hd = face.head;
  // Rectangular lamps use full sizes (slabs); swept/round lamps are ellipsoids, sized by half-height.
  const hw = (W * hd.w) / 2, hh = hd.kind === 'rect' ? hd.h : hd.h / 2;
  const headY = lampY - (hd.dy ?? 0);
  /** A strip of LED light following the curve of the nose or tail from x0 to x1 at height y. */
  const lightBar = (front: boolean, y: number, x0: number, x1: number, h: number, mat: THREE.Material) => {
    const n = 9, seg = (x1 - x0) / n;
    for (let i = 0; i < n; i++) {
      const p = (front ? onFront : onRear)(x0 + seg * (i + 0.5), y, 0.5);
      pad(p.c, p.n, Math.abs(seg) * 0.62, h, 0.02, mat, 0.012);
    }
  };
  if (hd.topBar) {
    // High LED band: across the whole nose, or two strips running in from the corners to a slatted centre piece.
    const by = Math.min(lampY + 0.04, b.top(b.f - 0.1) - 0.03);
    if (hd.topBar === 'full') lightBar(true, by, -W * 0.44, W * 0.44, 0.011, shared.drl);
    else {
      for (const sx of [1, -1]) lightBar(true, by, sx * W * 0.45, sx * W * 0.12, 0.01, shared.drl);
      const m = onFront(0, by - 0.01, 0.6);
      slab(m.c, m.n, W * 0.24, 0.045, 0.03, shared.trim, -0.004);
    }
  }
  for (const sx of [1, -1]) {
    const x = sx * W * hd.x;
    const { c, n } = onFront(x, headY);
    const tilt = (hd.tilt ?? 0) * -sx;
    if (hd.kind === 'rect') {
      slab(c, n, hw * 2, hh, 0.05, hd.chromeRing ? shared.chrome : shared.housing, -0.01);
      slab(c, n, hw * 1.8, hh * 0.8, 0.04, headLamp, 0.004);
    } else {
      pad(c, n, hw, hh, 0.045, shared.housing, -0.012, tilt);
      // Round lamps sit in a chrome bezel.
      if (hd.chromeRing) pad(c, n, hw * 1.16, hh * 1.16, 0.03, shared.chrome, -0.02, tilt);
    }
    // Projector barrels (or one big reflector) across the lamp.
    for (let i = 0; i < hd.proj; i++) {
      const t = hd.proj === 1 ? 0.25 : -0.5 + i / (hd.proj - 1);
      const lc = c.clone().add(new THREE.Vector3(-sx * hw * t * 0.9, -hh * 0.08 + Math.sin(tilt) * hw * t * 0.9 * -sx, 0));
      pad(lc, n, hh * 0.36, hh * 0.36, 0.03, headLamp, 0.018);
    }
    if (hd.proj === 0 && hd.kind !== 'rect') pad(c, n, hw * 0.8, hh * 0.55, 0.03, headLamp, 0.012, tilt);
    // Front indicator: an amber element at the outer corner of the lamp.
    pad(c.clone().add(new THREE.Vector3(sx * hw * 0.72, -hh * 0.3, -0.01)), n, hw * 0.2, hh * 0.24, 0.02, amberOf(sx), 0.02, tilt);
    // DRL graphics.
    const drlStrip = (cx: number, cy: number, w: number, h: number, rz = 0) => pad(c.clone().add(new THREE.Vector3(cx, cy, 0)), n, Math.max(w, 0.011), Math.max(h, 0.011), 0.02, shared.drl, 0.03, rz);
    if (hd.drl === 'bar') drlStrip(0, hh * 0.62, hw * 0.95, 0.009, tilt);
    else if (hd.drl === 'L') {
      drlStrip(0, hh * 0.62, hw * 0.9, 0.008, tilt);
      drlStrip(sx * hw * 0.85, hh * 0.1, 0.008, hh * 0.55);
    } else if (hd.drl === 'C') {
      // Scorpio-style "sting": an arc round the outer edge that drops down to the fog lamps.
      drlStrip(sx * hw * 0.95, -hh * 0.2, 0.01, hh * 0.9);
      const fy = Math.max(intakeY + 0.06, headY - hh * 1.9);
      const f = onFront(sx * W * (hd.x + 0.04), fy);
      add(placed(new THREE.CylinderGeometry(0.008, 0.008, headY - fy, 6), new THREE.Vector3(f.c.x, (headY + fy) / 2 - hh * 0.5, (f.c.z + c.z) / 2 + 0.01)), shared.drl, body, false);
      pad(f.c, f.n, 0.045, 0.045, 0.02, headLamp, 0.01);
    } else if (hd.drl === 'Y') {
      drlStrip(-sx * hw * 0.1, hh * 0.1, hw * 0.75, 0.006, tilt);
      drlStrip(sx * hw * 0.45, hh * 0.45, hw * 0.35, 0.006, tilt - sx * 0.7);
      drlStrip(sx * hw * 0.45, -hh * 0.25, hw * 0.35, 0.006, tilt + sx * 0.7);
    } else if (hd.drl === 'triple') {
      for (const t of [-0.5, 0, 0.5]) drlStrip(sx * hw * t, 0, 0.01, hh * 0.85);
    }
    if (hd.kind !== 'rect') pad(c, n, hw * 1.02, hh * 1.04, 0.05, shared.lensClear, 0.006, tilt);
    headPos.push(new THREE.Vector3(x, headY + groundY, c.z));
    // Side indicator.
    const iz = zF + archR + 0.08;
    const ix = b.xAt(iz, headY);
    add(placed(sphere.clone(), new THREE.Vector3(sx * ix, headY, iz), new THREE.Vector3(sx * (ix + 1), headY, iz), new THREE.Vector3(0.035, 0.014, 0.01)), amberOf(sx), body, false);
  }

  // ---- Grille and intakes ----
  const grilleMat = new THREE.MeshStandardMaterial({ map: grilleTexture(), roughness: 0.6, metalness: 0.3 });
  grilleMat.map!.repeat.set(6, 1.5);
  const meshMat = new THREE.MeshStandardMaterial({ map: meshTexture(), roughness: 0.7, metalness: 0.2 });
  meshMat.map!.repeat.set(8, 2);
  {
    const gr = face.grille;
    const gw = W * gr.w;
    const gy = gr.kind === 'shark' ? lampY - gr.h * 0.35 : gr.kind === 'upright' ? lampY - gr.h * 0.3 : lampY - 0.005;
    const g = onFront(0, gy, 0.6);
    if (gr.chromeFrame) slab(g.c, g.n, gw + 0.05, gr.h + 0.05, 0.035, shared.chrome, -0.018);
    if (gr.kind === 'slats' || gr.kind === 'upright') {
      slab(g.c, g.n, gw, gr.h, 0.04, shared.trim, -0.012);
      const nSl = gr.kind === 'upright' ? 6 : 4;
      for (let i = 0; i < nSl; i++) {
        const t = (i + 0.5) / nSl - 0.5;
        if (gr.kind === 'upright') slab(g.c.clone().add(new THREE.Vector3(t * gw, 0, 0)), g.n, 0.022, gr.h * 0.92, 0.03, shared.chrome, 0.006);
        else slab(g.c.clone().add(new THREE.Vector3(0, t * gr.h * 0.9, 0)), g.n, gw * 0.96, 0.012, 0.03, gr.chromeFrame ? shared.chrome : shared.housing, 0.004);
      }
    } else if (gr.kind === 'slots') {
      // Body-colour panel cut with seven tall black slots (Thar/Jeep-style).
      slab(g.c, g.n, gw, gr.h, 0.04, paint, -0.01);
      for (let i = 0; i < 7; i++) {
        const t = (i + 0.5) / 7 - 0.5;
        slab(g.c.clone().add(new THREE.Vector3(t * gw * 0.9, 0, 0)), g.n, gw * 0.07, gr.h * 0.78, 0.03, shared.trim, 0.006);
      }
    } else if (gr.kind === 'shark') {
      // Big trapezoid, wider at the bottom, leaning forward at the top.
      const geo = new THREE.CylinderGeometry(gw * 0.42, gw * 0.5, gr.h, 4, 1, false, Math.PI / 4).scale(1, 1, 0.12 / gw);
      geo.rotateX(-0.12);
      add(placed(geo, g.c.clone().addScaledVector(g.n, -0.03), undefined), meshMat, body, false);
    } else if (gr.kind === 'closed') {
      slab(g.c, g.n, gw, gr.h, 0.03, paint, -0.006);
      slab(g.c.clone().add(new THREE.Vector3(0, -gr.h * 0.5, 0)), g.n, gw * 0.9, 0.01, 0.02, shared.gloss, 0.008);
    } else if (gr.kind === 'mesh' || gr.kind === 'honeycomb') {
      pad(g.c, g.n, gw / 2, gr.h / 2, 0.05, gr.kind === 'honeycomb' ? grilleMat : meshMat, -0.02);
    }
    if (gr.chromeBar) {
      // A thick chrome bar along the grille top, running out into both headlamps.
      // Built in segments that follow the curve of the nose, so its ends sit on the body.
      lightBar(true, lampY + gr.h * 0.42, -W * (hd.x + 0.01), W * (hd.x + 0.01), 0.017, shared.chrome);
    }
    if (gr.stripe !== undefined) {
      const st = new THREE.MeshStandardMaterial({ color: gr.stripe, emissive: gr.stripe, emissiveIntensity: 0.15, roughness: 0.4 });
      const sc = onFront(0, gy - gr.h * 0.38, 0.5);
      slab(sc.c, sc.n, W * (hd.x * 2 + hd.w * 0.6), 0.012, 0.02, st, 0.012);
    }
    const it = face.intake;
    const iy = intakeY + it.h * 0.25;
    const ic = onFront(0, iy, 0.6);
    if (it.kind === 'trapezoid') {
      const geo = new THREE.CylinderGeometry(W * it.w * 0.5, W * it.w * 0.38, it.h, 4, 1, false, Math.PI / 4).scale(1, 1, 0.1 / (W * it.w));
      add(placed(geo, ic.c.clone().addScaledVector(ic.n, -0.03)), meshMat, body, false);
    } else if (it.kind !== 'none') {
      pad(ic.c, ic.n, (W * it.w) / 2, it.h / 2, 0.06, it.kind === 'honeycomb' ? grilleMat : meshMat, -0.03);
    }
    if (it.corners) {
      for (const sx of [1, -1]) {
        const cc = onFront(sx * W * 0.34, iy + 0.03, 0.4);
        const geo = new THREE.CylinderGeometry(W * 0.11, W * 0.07, 0.13, 3, 1, false, sx > 0 ? 0 : Math.PI).scale(1, 1, 0.3);
        add(placed(geo, cc.c.clone().addScaledVector(cc.n, -0.02)), shared.gloss, body, false);
      }
    }
    if (it.accent !== undefined) {
      const ac = new THREE.MeshStandardMaterial({ color: it.accent, emissive: it.accent, emissiveIntensity: 0.25, roughness: 0.3 });
      for (const sx of [1, -1]) {
        const a = onFront(sx * W * 0.33, intakeY + 0.02, 0.4);
        slab(a.c, a.n, W * 0.12, 0.014, 0.02, ac, 0.01, sx * 0.25);
      }
    }
    const split = add(new THREE.BoxGeometry(W * 0.82, 0.02, 0.12), shared.trim);
    split.position.set(0, b.bot(b.f - 0.1) + 0.005, b.frontZ(0, b.bot(b.f - 0.1) + 0.03) - 0.06);
    const diff = add(new THREE.BoxGeometry(W * 0.6, 0.05, 0.22), shared.trim);
    diff.position.set(0, b.bot(b.r + 0.1) + 0.01, b.r + 0.12);
  }

  // ---- Tail lamps ----
  const tl = face.tail;
  const tailY = tBot + tH * (style === 'suv' ? 0.62 : style === 'van' ? 0.55 : 0.78);
  if (tl.panel) {
    const pc = onRear(0, tailY, 0.7);
    slab(pc.c, pc.n, W * (tl.x * 2 + tl.w * 0.9), tl.h * 1.3, 0.03, shared.gloss, -0.004);
  }
  for (const sx of [1, -1]) {
    const x = sx * W * tl.x;
    const tw = (W * tl.w) / 2;
    const { c, n } = onRear(x, tailY);
    if (tl.kind === 'vertical') {
      slab(c, n, tw * 2, tl.h, 0.04, shared.housing, -0.008);
      slab(c, n, tw * 1.7, tl.h * 0.92, 0.035, tailLamp, 0.002);
      slab(c.clone().add(new THREE.Vector3(0, -tl.h * 0.3, 0)), n, tw * 1.6, tl.h * 0.2, 0.036, amberOf(sx), 0.006);
    } else if (tl.kind === 'triple') {
      for (const t of [-0.6, 0, 0.6]) slab(c.clone().add(new THREE.Vector3(sx * tw * t, 0, 0)), n, 0.035, tl.h, 0.03, tailLamp, tl.panel ? 0.04 : 0.006);
    } else if (tl.kind === 'y') {
      pad(c, n, tw, tl.h, 0.035, shared.housing, -0.006, sx * -0.08);
      pad(c.clone().add(new THREE.Vector3(-sx * tw * 0.2, 0, 0)), n, tw * 0.6, 0.008, 0.02, tailLamp, 0.012);
      pad(c.clone().add(new THREE.Vector3(sx * tw * 0.45, tl.h * 0.35, 0)), n, tw * 0.3, 0.007, 0.02, tailLamp, 0.012, -sx * 0.7);
      pad(c.clone().add(new THREE.Vector3(sx * tw * 0.45, -tl.h * 0.35, 0)), n, tw * 0.3, 0.007, 0.02, tailLamp, 0.012, sx * 0.7);
    } else {
      // rect / wrap / z / thin: a horizontal lens; wrap extends round the corner, z adds a kinked lower element.
      const lx = tl.kind === 'wrap' ? c.clone().add(new THREE.Vector3(sx * tw * 0.25, 0, 0)) : c;
      pad(lx, n, tw, tl.h, 0.04, shared.housing, -0.004);
      pad(lx, n, tw * 0.88, tl.h * 0.7, 0.03, tailLamp, 0.01);
      pad(lx.clone().add(new THREE.Vector3(0, tl.h * 0.6, 0)), n, tw * 0.92, 0.007, 0.02, tailLamp, 0.014);
      if (tl.kind === 'wrap') {
        const side = new THREE.Vector3(sx * (b.xAt(c.z + 0.12, tailY) - 0.004), tailY, c.z + 0.12);
        add(placed(sphere.clone(), side, side.clone().add(new THREE.Vector3(sx, 0, -0.3)), new THREE.Vector3(0.1, tl.h * 0.8, 0.02)), tailLamp, body, false);
      }
      if (tl.kind === 'z') pad(c.clone().add(new THREE.Vector3(-sx * tw * 0.35, -tl.h * 0.55, 0)), n, tw * 0.55, tl.h * 0.3, 0.03, tailLamp, 0.012, sx * 0.25);
    }
  }
  // Reversing lamps and rear reflectors low in the bumper; rear indicators at the lamps' outer ends.
  for (const sx of [1, -1]) {
    const rv = onRear(sx * W * 0.26, tBot + tH * 0.2, 0.6);
    slab(rv.c, rv.n, 0.09, 0.04, 0.02, shared.housing, -0.002);
    slab(rv.c, rv.n, 0.075, 0.03, 0.02, reverseLamp, 0.004);
    const rf2 = onRear(sx * W * 0.41, tBot + tH * 0.2, 0.5);
    slab(rf2.c, rf2.n, 0.07, 0.022, 0.015, tailLamp, 0.003);
    if (tl.kind !== 'vertical') {
      const ic = onRear(sx * W * (tl.x + tl.w * 0.36), tailY - tl.h * 0.28, 0.4);
      pad(ic.c, ic.n, (W * tl.w) / 2 * 0.22, tl.h * 0.22, 0.02, amberOf(sx), 0.016);
    }
  }
  if (tl.chrome) {
    const cc = onRear(0, tailY + tl.h * 0.1, 0.7);
    slab(cc.c, cc.n, W * (tl.x * 2 - tl.w * 0.9), 0.02, 0.02, shared.chrome, 0.004);
  }
  if (tl.bar) lightBar(false, tailY + tl.h * 0.3, -W * tl.x, W * tl.x, 0.012, tailLamp);
  if (face.extras.rearMesh) {
    const mc = onRear(0, tailY - 0.1, 0.7);
    pad(mc.c, mc.n, W * 0.28, 0.08, 0.05, grilleMat, -0.02);
  }

  // ---- Plates: bent to follow the curve of the nose and tail. ----
  const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture(look.plate), roughness: 0.4 });
  for (const front of [true, false]) {
    const y = front ? Math.max(intakeY + 0.02, Math.min(nBot + nH * 0.45, lampY - 0.07)) : Math.min(tBot + tH * 0.42, tailY - 0.09);
    const g = new THREE.PlaneGeometry(0.52, 0.113, 12, 1);
    const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i);
      const sz = front ? b.frontZ(x, y + P.getY(i)) + 0.006 : b.rearZ(x, y + P.getY(i)) - 0.006;
      P.setXYZ(i, front ? x : -x, y + P.getY(i), sz);
    }
    g.computeVertexNormals();
    add(g, plateMat, body, false);
  }

  // ---- Mirrors ----
  const mirrorGlass = shared.mirror;
  for (const sx of [1, -1]) {
    const mz = ws[0] - 0.14;
    const my = b.top(mz) + 0.1;
    const mx = b.hw(mz) * narrow[0] + 0.1;
    add(placed(sphere.clone(), new THREE.Vector3(sx * mx, my, mz), undefined, new THREE.Vector3(0.085, 0.05, 0.065)), paint);
    add(placed(new THREE.CylinderGeometry(0.015, 0.02, 0.1, 8), new THREE.Vector3(sx * (mx - 0.07), my - 0.03, mz + 0.01), undefined, undefined, new THREE.Euler(0, 0, Math.PI / 2)), shared.trim, body, false);
    add(placed(new THREE.CircleGeometry(1, 20), new THREE.Vector3(sx * mx, my, mz - 0.071), new THREE.Vector3(sx * mx, my, mz - 2), new THREE.Vector3(0.085, 0.045, 1)), mirrorGlass, body, false);
  }
  // Wipers parked at the base of the windscreen, a shark-fin antenna, a high-mounted
  // brake light, and a rear wiper on cars with a tailgate.
  {
    const slope = Math.atan2(gTop(ws[0] - 0.12) - gTop(ws[0]), 0.12);
    const wy = b.top(ws[0] - 0.05) + 0.025, wz = ws[0] - 0.07;
    for (const [x, len, rz] of [[W * 0.12, W * 0.42, 0.1], [-W * 0.2, W * 0.4, 0.06]] as const) {
      const arm = add(new THREE.BoxGeometry(len, 0.012, 0.018), shared.trim, body, false);
      arm.position.set(x, wy, wz);
      arm.rotation.set(-slope * 0.5, 0, rz);
      const blade = add(new THREE.BoxGeometry(len * 0.92, 0.02, 0.012), shared.trim, body, false);
      blade.position.set(x, wy + 0.012, wz - 0.012);
      blade.rotation.set(-slope * 0.5, 0, rz);
    }
    const finZ = rr[0] + 0.12;
    if (style !== 'super') add(placed(new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.Vector3(0, gTop(finZ) + roofCrown(finZ) - 0.005, finZ), undefined, new THREE.Vector3(0.028, 0.055, 0.1)), paint);
    const tailgate = style === 'hatch' || style === 'suv' || style === 'van';
    const sz = tailgate ? rr[0] - 0.01 : rw[0] + 0.02;
    const sy = tailgate ? gTop(rr[0]) - 0.035 : b.top(rw[0]) + 0.01;
    const stop = add(new THREE.BoxGeometry(W * 0.2, 0.022, 0.02), stopLamp, body, false);
    stop.position.set(0, sy, sz);
    if (tailgate) {
      const mid = (rw[0] + rr[0]) / 2;
      const rwy = (b.top(rw[0]) + gTop(rr[0])) / 2 - 0.08;
      const rwip = add(new THREE.BoxGeometry(0.018, 0.34, 0.015), shared.trim, body, false);
      rwip.position.set(0.04, rwy, mid - 0.04);
      rwip.rotation.set(-Math.atan2(gTop(rr[0]) - b.top(rw[0]), rr[0] - rw[0]) + Math.PI / 2, 0, 0.9);
    }
  }
  // ---- Model details: cladding, rails, vents, scoops, spoilers ----
  {
    const ex = face.extras;
    if (ex.cladding) {
      // Black arch flares and a sill strip (SUV body cladding).
      for (const z of [zF, zR])
        for (const sx of [1, -1]) {
          const x = b.xAt(z, wheelRadius + archR * 0.6) + 0.012;
          const g = new THREE.TorusGeometry(archR + 0.035, 0.045, 6, 28, Math.PI).scale(1, 1, 0.6);
          g.rotateY(Math.PI / 2);
          add(placed(g, new THREE.Vector3(sx * x, wheelRadius, z)), shared.trim, body, false);
        }
      for (const sx of [1, -1]) {
        const len = zF - zR - archR * 2 - 0.1;
        const y = b.bot(0) + 0.1;
        const sill = add(new THREE.BoxGeometry(0.03, 0.1, len), shared.trim, body, false);
        sill.position.set(sx * (b.xAt(0, y) + 0.005), y, (zF + zR) / 2);
      }
    }
    if (ex.roofRails) {
      for (const sx of [1, -1]) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 10; i++) {
          const z = rf[0] - 0.08 + ((rr[0] + 0.06 - (rf[0] - 0.08)) * i) / 10;
          pts.push(new THREE.Vector3(sx * W * 0.33, gTop(z) + 0.02, z));
        }
        add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.014, 6), shared.housing, body, false);
      }
    }
    if (ex.fenderVent) {
      for (const sx of [1, -1]) {
        const z = zF - archR - 0.12, y = wheelRadius + 0.18;
        const x = b.xAt(z, y) + 0.003;
        add(placed(new RoundedBoxGeometry(0.02, 0.07, 0.16, 2, 0.008), new THREE.Vector3(sx * x, y, z), undefined, undefined, new THREE.Euler(0, 0, 0)), shared.gloss, body, false);
      }
    }
    if (ex.hoodVents) {
      for (const sx of [1, -1]) {
        const z = b.f - 0.55, x = sx * W * 0.16;
        const y = b.top(z) + 0.004;
        const v = add(new RoundedBoxGeometry(0.1, 0.012, 0.28, 2, 0.005), shared.gloss, body, false);
        v.position.set(x, y, z);
        v.rotation.x = -0.08;
      }
    }
    if (ex.sideScoops) {
      for (const sx of [1, -1]) {
        const z = zR + archR + 0.32, y = wheelRadius + 0.22;
        const x = b.xAt(z, y);
        const g = new THREE.CylinderGeometry(0.2, 0.08, 0.22, 3, 1, false, 0).scale(1, 1, 0.25);
        g.rotateZ(Math.PI / 2);
        g.rotateY(Math.PI / 2);
        add(placed(g, new THREE.Vector3(sx * (x - 0.02), y, z)), shared.gloss, body, false);
      }
    }
    if (ex.roofSpoiler && !look.spoiler) {
      const z = rr[0] + 0.02;
      const sp = add(placed(sphere.clone(), new THREE.Vector3(0, gTop(z) + 0.01, z - 0.04), undefined, new THREE.Vector3(W * 0.36, 0.022, 0.13), new THREE.Euler(0.12, 0, 0)), paint, body, false);
      sp.castShadow = true;
    }
    if (ex.offroadBumpers) {
      // Square black bumpers front and rear with a silver skid plate and red tow hooks.
      const fy = b.bot(b.f - 0.1) + 0.11, ry = b.bot(b.r + 0.1) + 0.11;
      const fz = b.frontZ(0, fy), rz = b.rearZ(0, ry);
      add(placed(new RoundedBoxGeometry(W * 0.98, 0.2, 0.2, 2, 0.03), new THREE.Vector3(0, fy, fz - 0.02)), shared.trim, body);
      add(placed(new RoundedBoxGeometry(W * 0.5, 0.05, 0.16, 2, 0.015), new THREE.Vector3(0, fy - 0.12, fz - 0.03), undefined, undefined, new THREE.Euler(-0.4, 0, 0)), shared.chrome, body, false);
      add(placed(new RoundedBoxGeometry(W * 0.98, 0.2, 0.18, 2, 0.03), new THREE.Vector3(0, ry, rz + 0.03)), shared.trim, body);
      const hook = new THREE.MeshStandardMaterial({ color: 0xb01010, roughness: 0.5 });
      for (const sx of [1, -1]) {
        add(placed(new THREE.TorusGeometry(0.03, 0.01, 6, 12), new THREE.Vector3(sx * W * 0.3, fy - 0.03, fz + 0.09), undefined, undefined, new THREE.Euler(0, Math.PI / 2, 0)), hook, body, false);
        // Square fog lamps in the bumper.
        const fog = onFront(sx * W * 0.38, fy, 0.9);
        slab(new THREE.Vector3(fog.c.x, fy, fz + 0.085), new THREE.Vector3(0, 0, 1), 0.07, 0.06, 0.02, headLamp, 0);
      }
    }
    if (ex.spareWheel) {
      // Full-size spare in a black cover on the tailgate.
      const sy = (b.bot(b.r + 0.1) + b.top(b.r + 0.1)) / 2 + 0.06;
      const sz = b.rearZ(0, sy) - wheelRadius * 0.32 - 0.03;
      const tyre = new THREE.CylinderGeometry(wheelRadius * 0.96, wheelRadius * 0.96, wheelRadius * 0.62, 28);
      tyre.rotateX(Math.PI / 2);
      add(placed(tyre, new THREE.Vector3(0, sy, sz)), shared.trim, body);
      add(placed(new THREE.TorusGeometry(wheelRadius * 0.8, 0.012, 6, 32), new THREE.Vector3(0, sy, sz - wheelRadius * 0.32)), shared.chrome, body, false);
      add(placed(new THREE.CylinderGeometry(0.08, 0.08, 0.04, 16).rotateX(Math.PI / 2), new THREE.Vector3(0, sy, sz - wheelRadius * 0.32)), shared.chrome, body, false);
    }
    if (ex.ducktail && !look.spoiler) {
      const z = b.r + 0.1;
      add(placed(sphere.clone(), new THREE.Vector3(0, b.top(z) + 0.012, z - 0.02), undefined, new THREE.Vector3(W * 0.38, 0.02, 0.08), new THREE.Euler(-0.22, 0, 0)), paint, body, false);
    }
  }
  // Door handles.
  const handleY = p.belt - 0.08;
  const handleZs = twoDoor ? [bz - 0.15] : style === 'van' ? [bz + 0.12, bz - 0.2] : [bz - 0.15, rw[0] + 0.25];
  for (const sx of [1, -1])
    for (const hz of handleZs) {
      const hx = b.xAt(hz, handleY);
      add(placed(new THREE.CapsuleGeometry(0.014, 0.1, 3, 8), new THREE.Vector3(sx * (hx + 0.004), handleY, hz), undefined, undefined, new THREE.Euler(Math.PI / 2, 0, 0)), style === 'sedan' || style === 'muscle' ? shared.chrome : paint, body, false);
    }

  if (style === 'van') {
    // Sliding-door rail along the rear quarter, and black wrap-around bumpers.
    const railY = p.belt - 0.03;
    for (const sx of [1, -1]) {
      const z0 = cz + 0.04, z1 = b.r + 0.12;
      const rx = b.xAt((z0 + z1) / 2, railY) + 0.012;
      add(placed(new THREE.BoxGeometry(0.02, 0.025, z0 - z1), new THREE.Vector3(sx * rx, railY, (z0 + z1) / 2)), shared.trim, body, false);
    }
    for (const front of [true, false]) {
      const by = (front ? nBot : tBot) + 0.1;
      const g = new THREE.CapsuleGeometry(0.06, W - 0.1, 4, 12).rotateZ(Math.PI / 2);
      g.scale(1, 1.1, 0.9);
      const P = g.attributes.position;
      for (let i = 0; i < P.count; i++) {
        const x = P.getX(i);
        const surf = front ? b.frontZ(Math.max(-W / 2 + 0.06, Math.min(W / 2 - 0.06, x)), by) : b.rearZ(Math.max(-W / 2 + 0.06, Math.min(W / 2 - 0.06, x)), by);
        P.setZ(i, P.getZ(i) + surf + (front ? 0.02 : -0.02));
        P.setY(i, P.getY(i) + by);
      }
      g.computeVertexNormals();
      add(g, shared.trim);
    }
  }

  // Shut lines in the paint shader: door gaps and the bonnet.
  const doorFront = ws[0] - 0.06;
  const doorRear = twoDoor ? bz + 0.55 : rw[0] + 0.12;
  if (style === 'van') pu.seams.value.set(doorFront, bz - 0.04, cz + 0.05, 99);
  else pu.seams.value.set(doorFront, twoDoor ? doorRear : bz + 0.02, twoDoor ? 99 : doorRear, b.f - (style === 'super' ? 0.55 : 0.32));
  pu.seamY.value.set(b.bot(bz) + 0.06, b.top(bz) - 0.04);

  // Exhausts.
  const exY = b.bot(b.r + 0.1) + 0.06;
  // The EV has no tailpipe.
  const exXs = def.id === 'bijli' ? [] : style === 'muscle' ? [W * 0.32, -W * 0.32] : style === 'super' ? [0.12, -0.12] : [W * 0.3];
  for (const x of exXs) {
    const ez = b.rearZ(x, exY) + 0.05;
    add(placed(new THREE.CylinderGeometry(0.045, 0.045, 0.16, 16, 1, true), new THREE.Vector3(x, exY, ez), undefined, undefined, new THREE.Euler(Math.PI / 2, 0, 0)), shared.exhaust, body, false);
    add(placed(new THREE.CircleGeometry(0.04, 16), new THREE.Vector3(x, exY, ez - 0.04), new THREE.Vector3(x, exY, ez - 2)), shared.soot, body, false);
  }

  // Stripes are drawn by the paint shader.
  if (look.stripes) {
    pu.stripeColor.value.setHex(look.stripeColor);
    if (look.stripes === 1) {
      pu.stripeA.value = 0.18;
      pu.stripeB.value = -0.18;
    } else {
      pu.stripeA.value = 0.24;
      pu.stripeB.value = 99;
    }
  }

  // ---- Rear aero and body kit ----
  // Boot cars carry it on the deck lid; hatches, SUVs and vans on the roof's trailing edge.
  // Every part is built in its own profile and then bent onto the body surface vertex by vertex,
  // so it sits on the deck's crown instead of floating over the shoulders or sinking into them.
  {
    const boot = style === 'sedan' || style === 'coupe' || style === 'muscle' || style === 'super';
    /** Top of the lower shell at (x, z): the deck crown falls away towards the shoulders. */
    const shellY = (x: number, z: number) => {
      const ax = Math.abs(x);
      let lo = (b.bot(z) + b.top(z)) / 2, hi = b.top(z);
      if (b.xAt(z, lo) < ax) return lo;
      for (let i = 0; i < 18; i++) {
        const m = (lo + hi) / 2;
        if (b.xAt(z, m) >= ax) lo = m;
        else hi = m;
      }
      return lo;
    };
    /** Top of the glasshouse (roof) at (x, z), following the same section the loft uses. */
    const gn = p.section?.[3] ?? 3.6;
    const roofY = (x: number, z: number) => {
      const yb = b.top(z) - 0.03, yt = Math.max(yb + 0.005, gTop(z) + roofCrown(z));
      const w0 = b.hw(z) * narrow[0], w1 = b.hw(z) * narrow[1];
      const ax = Math.abs(x);
      let lo = 0, hi = Math.PI / 2;
      for (let i = 0; i < 18; i++) {
        const m = (lo + hi) / 2;
        const sy = Math.sin(m) ** (2 / gn);
        if (Math.cos(m) ** (2 / gn) * (w0 + (w1 - w0) * sy) > ax) lo = m;
        else hi = m;
      }
      return yb + (yt - yb) * Math.sin(lo) ** (2 / gn);
    };
    buildAero({
      add, placed, paint, carbon: shared.gloss, trim: shared.trim, housing: shared.housing, body, look, W, H, b, boot, van: style === 'van',
      deckLen: Math.max(0.3, rw[0] - b.r), roofEnd: rr[0], roofHalf: b.hw(rr[0]) * narrow[1], shellY, roofY, zF, zR, archR, nBot, tBot,
    });
  }

  // ---- Contact shadow and underglow ----
  blobTex ??= canvasTex(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 10, 64, 64, 64);
    grad.addColorStop(0, '#fff');
    grad.addColorStop(0.6, '#999');
    grad.addColorStop(1, '#000');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }, false);
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(W * 1.25, L * 1.08).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: blobTex, transparent: true, opacity: 0.55, depthWrite: false }),
  );
  blob.position.y = groundY + 0.025;
  blob.renderOrder = 1;
  root.add(blob);
  // Underglow: tubes under the sills between the arches, and the pool of light on the road (see underglow.ts).
  const glow = look.underglow >= 0
    ? buildUnderglow(root, look.underglow, { W, L, groundY, sill: b.bot(0), half: Math.max(0.3, (zF - zR) / 2 - wheelRadius - 0.12), zc: (zF + zR) / 2, inset: 0.16 })
    : null;

  // ---- Wheels ----
  const { pivots, spinners } = buildWheels(root, look, mounts, wheelRadius, Math.max(0.19, Math.min(0.3, W * 0.125)));

  return {
    root, pivots, spinners, paint, dentable: [lower], headLamp, tailLamp, stopLamp, reverseLamp, indL, indR, glow, headPos,
    exhaust: new THREE.Vector3(exXs[0] ?? W * 0.3, groundY + exY, b.r - 0.05), groundY,
  };
}

/** Low-detail body surfaces for instanced traffic: same lofts as the player cars, fewer segments. */
export interface NpcBody {
  /** Painted panels (tinted per instance). */
  paint: THREE.BufferGeometry;
  /** Underside, wheel wells, window frames and pillars. */
  dark: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  head: THREE.Vector3[];
  tail: THREE.Vector3[];
  /** Front and rear plate centres and the height of the bumper line at each end. */
  plateF: THREE.Vector3;
  plateR: THREE.Vector3;
  wheels: THREE.Vector3[];
}

/** Indexed geometry restricted to a subset of its triangles, normals kept smooth, then de-indexed. */
function subset(g: THREE.BufferGeometry, list: number[]) {
  const s = new THREE.BufferGeometry();
  s.setAttribute('position', g.attributes.position);
  s.setAttribute('normal', g.attributes.normal);
  s.setIndex(list);
  return s.toNonIndexed();
}

export function npcBody(style: BodyStyle, L: number, W: number, H: number, wb: number, frontBias: number, wr: number, sh?: Shape): NpcBody {
  const p = profile(style, L, H, sh);
  const zF = wb * frontBias, zR = -wb * (1 - frontBias);
  const archR = wr + 0.07;
  const arches = [{ z: zF, r: archR, cy: wr }, { z: zR, r: archR, cy: wr }];
  const b = makeBody(p, L, W, arches);
  const zs: number[] = [];
  for (let z = b.r + 0.002; z < b.f - 0.002; ) {
    zs.push(z);
    const nearTip = Math.min(z - b.r, b.f - z) < 0.25;
    const nearArch = arches.some((a) => Math.abs(z - a.z) < a.r + 0.05);
    z += nearTip ? 0.05 : nearArch ? 0.07 : 0.16;
  }
  zs.push(b.f - 0.002);
  const shell = shellGeometry(b, zs, 24);
  const [ws, rf, rr, rw] = p.glass;
  const narrow = style === 'van' ? [0.96, 0.9] : style === 'suv' ? [0.9, 0.82] : [0.86, 0.7];
  const paintIdx: number[] = [], darkIdx: number[] = [];
  {
    const idx = shell.index!.array, P = shell.attributes.position;
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < idx.length; i += 3) {
      va.fromBufferAttribute(P, idx[i]);
      vb.fromBufferAttribute(P, idx[i + 1]);
      vc.fromBufferAttribute(P, idx[i + 2]);
      n.subVectors(vc, vb).cross(va.clone().sub(vb)).normalize();
      const y = (va.y + vb.y + vc.y) / 3, z = (va.z + vb.z + vc.z) / 3;
      (n.y < -0.35 || y < b.bot(z) + 0.05 ? darkIdx : paintIdx).push(idx[i], idx[i + 1], idx[i + 2]);
    }
  }
  // Glasshouse loft.
  const gTop = smooth(interp(p.glass as [number, number][]), 0.05);
  const G = 12, gn = p.section?.[3] ?? 3.6;
  const gz: number[] = [];
  for (let z = rw[0]; z <= ws[0] + 1e-6; z += 0.1) gz.push(z);
  if (gz[gz.length - 1] < ws[0]) gz.push(ws[0]);
  const gPos: number[] = [];
  for (const z of gz) {
    const yb = b.top(z) - 0.03, yt = Math.max(yb + 0.005, gTop(z));
    const w0 = b.hw(z) * narrow[0], w1 = b.hw(z) * narrow[1];
    for (let k = 0; k < G; k++) {
      const th = Math.PI * (1 - k / (G - 1));
      const sy = Math.abs(Math.sin(th)) ** (2 / gn);
      gPos.push(spow(Math.cos(th), 2 / gn) * (w0 + (w1 - w0) * sy), yb + (yt - yb) * sy, z);
    }
  }
  const bz = style === 'van' ? ws[0] - 0.82 : (ws[0] + rw[0]) / 2 + 0.05;
  const cz = style === 'van' ? bz - 0.95 : -99;
  const gRoof: number[] = [], gDark: number[] = [], gGlass: number[] = [];
  for (let i = 0; i < gz.length - 1; i++) {
    const z = (gz[i] + gz[i + 1]) / 2;
    for (let k = 0; k < G - 1; k++) {
      const a = i * G + k, bq = a + 1, c = a + G, d = c + 1;
      const side = Math.abs(Math.cos(Math.PI * (1 - (k + 0.5) / (G - 1))));
      let list = gGlass;
      if (z > rf[0] || z < rr[0]) list = side < 0.55 ? gGlass : gRoof;
      else if (side < 0.66) list = gRoof;
      else if (Math.abs(z - bz) < 0.07 || Math.abs(z - cz) < 0.07) list = style === 'van' ? gRoof : gDark;
      list.push(a, c, bq, bq, c, d);
    }
  }
  const gh = new THREE.BufferGeometry();
  gh.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
  gh.setIndex([...gRoof, ...gDark, ...gGlass]);
  gh.computeVertexNormals();
  const merge = (gs: THREE.BufferGeometry[]) => {
    const out = new THREE.BufferGeometry();
    const pos: number[] = [], nor: number[] = [];
    for (const g of gs) {
      pos.push(...(g.attributes.position.array as Float32Array));
      nor.push(...(g.attributes.normal.array as Float32Array));
    }
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return out;
  };
  const nBot = b.bot(b.f - 0.1), nH = b.top(b.f - 0.1) - nBot;
  const lampY = Math.min(nBot + nH * 0.74, b.top(b.f - 0.1) - 0.05);
  const tBot = b.bot(b.r + 0.1), tH = b.top(b.r + 0.1) - tBot;
  const tailY = tBot + tH * (style === 'suv' ? 0.68 : style === 'van' ? 0.62 : 0.78);
  const head = [1, -1].map((sx) => new THREE.Vector3(sx * W * 0.31, lampY, b.frontZ(sx * W * 0.31, lampY)));
  const tx = W * (style === 'van' ? 0.41 : 0.34);
  const tail = [1, -1].map((sx) => new THREE.Vector3(sx * tx, tailY, b.rearZ(sx * tx, tailY)));
  const pyF = Math.min(nBot + nH * 0.4, lampY - 0.08), pyR = Math.min(tBot + tH * 0.42, tailY - 0.09);
  return {
    paint: merge([subset(shell, paintIdx), subset(gh, gRoof)]),
    dark: merge([subset(shell, darkIdx), subset(gh, gDark)]),
    glass: subset(gh, gGlass),
    head,
    tail,
    plateF: new THREE.Vector3(0, pyF, b.frontZ(0, pyF)),
    plateR: new THREE.Vector3(0, pyR, b.rearZ(0, pyR)),
    wheels: [zF, zR].flatMap((z) => [1, -1].map((sx) => new THREE.Vector3(sx * (W / 2 - 0.1 - 0.06), wr, z))),
  };
}
