import * as THREE from 'three/webgpu';
import {
  Discard, Fn, If, abs, cameraPosition, cameraViewMatrix, exp, float, fract, max, min, mix, normalize, output, positionLocal, positionWorld, pow, sin, smoothstep, step, texture, time,
  uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { BED, REACH, RIM, type WaterMap } from './WaterMap';
import { caustics, ripples, wetU } from './Wet';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Wind ripples as one repeating picture of slopes: a few dozen waves, all of whole periods so it tiles. */
function rippleTexture() {
  const N = 256, waves: [number, number, number, number][] = [];
  let s = 4711;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 34; i++) {
    const k = 2 + Math.floor(rnd() ** 1.6 * 22), a = (rnd() - 0.5) * 2.4 + 0.6;
    waves.push([Math.round(Math.cos(a) * k), Math.round(Math.sin(a) * k), rnd() * 6.283, 1 / (1 + k * 0.55)]);
  }
  const px = new Uint8Array(N * N * 4);
  for (let y = 0, o = 0; y < N; y++)
    for (let x = 0; x < N; x++, o += 4) {
      let dx = 0, dy = 0;
      for (const [kx, ky, p, amp] of waves) {
        const c = Math.cos(((kx * x + ky * y) / N) * 6.283185 + p) * amp;
        dx += c * kx;
        dy += c * ky;
      }
      px[o] = 128 + Math.max(-127, Math.min(127, dx * 9));
      px[o + 1] = 128 + Math.max(-127, Math.min(127, dy * 9));
      px[o + 3] = 255;
    }
  const t = new THREE.DataTexture(px, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

const slopes: any = texture(rippleTexture());

/** The live ripples: a window of this many metres round the car, of N × N cells (WaterSim.ts). */
export const SIM = { size: 48, n: 192, /** Half the side of the finer sheet that rises and falls with them. */ sheet: 21 };
const FIELD_N = 256, FIELD_M = 2, FIELD = FIELD_N * FIELD_M;

/** What the water's shaders share with the ripples and the bank (written by WaterSim and Shore). */
export const waterU = {
  /** 1 while ripples are being worked out: their sheet stands in for the flat one inside its window. */
  live: uniform(0),
  /** Middle of the window (world x, z). */
  centre: uniform(new THREE.Vector2()),
  /** Slope x, slope z, foam, height (repeats every SIM.size metres: each cell stays where it is in the world). */
  waves: new THREE.RenderTarget(SIM.n, SIM.n, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping }),
};
waterU.waves.texture.name = 'water-waves';
const waves: any = texture(waterU.waves.texture);

const bank = new Uint8Array(FIELD_N * FIELD_N * 2);
for (let i = 0; i < bank.length; i += 2) bank[i] = 255;
const bankTex = new THREE.DataTexture(bank, FIELD_N, FIELD_N, THREE.RGFormat);
bankTex.wrapS = bankTex.wrapT = THREE.RepeatWrapping;
bankTex.minFilter = bankTex.magFilter = THREE.LinearFilter;
bankTex.needsUpdate = true;
const bankNode: any = texture(bankTex);
const LAND = 4;

/** Metres from the bank (−4 on land to 12 out in the water) and the kind of water, at a world xz position. */
export const bankAt = (p: any): any => {
  const t = bankNode.sample(p.div(FIELD));
  return vec2(t.x.mul(REACH + LAND).sub(LAND), t.y.mul(3));
};

/**
 * Keeps the distance to the bank round the car in a small repeating picture (512 m across, 2 m a pixel) for
 * the shaders: only the strips that come into reach are worked out, a few at a time.
 */
export class Shore {
  private cols = new Int32Array(FIELD_N).fill(1e9);
  private rows = new Int32Array(FIELD_N).fill(1e9);
  private dueCols: number[] = [];
  private dueRows: number[] = [];
  private cx = 1e9;
  private cz = 1e9;
  private w = { sd: 0, kind: 0 };

  constructor(private map: WaterMap) {}

  update(x: number, z: number) {
    // (Steps of 16 m, so it is seldom sent.)
    const cx = Math.round(x / 16) * 8, cz = Math.round(z / 16) * 8;
    if (cx !== this.cx || cz !== this.cz) {
      if (!this.map.wide(x, z)) return;
      this.cx = cx;
      this.cz = cz;
      this.moved(this.cols, this.dueCols, cx, 2, FIELD_N * 2);
      this.moved(this.rows, this.dueRows, cz, FIELD_N * 2, 2);
    }
    if (!this.dueCols.length && !this.dueRows.length) return;
    for (let k = 0; k < 20 && this.dueCols.length; k++) {
      const i = this.dueCols.pop()!;
      for (let j = 0; j < FIELD_N; j++) this.put(i, j);
    }
    for (let k = 0; k < 20 && this.dueRows.length; k++) {
      const j = this.dueRows.pop()!;
      for (let i = 0; i < FIELD_N; i++) this.put(i, j);
    }
    bankTex.needsUpdate = true;
  }

  /** Lines of the picture that now stand for another strip of the world: open water until they are worked out. */
  private moved(have: Int32Array, due: number[], c: number, across: number, along: number) {
    for (let g = c - FIELD_N / 2; g < c + FIELD_N / 2; g++) {
      const i = g & (FIELD_N - 1);
      if (have[i] === g) continue;
      have[i] = g;
      if (!due.includes(i)) due.push(i);
      for (let j = 0; j < FIELD_N; j++) {
        bank[i * across + j * along] = 255;
        bank[i * across + j * along + 1] = 0;
      }
    }
  }

  private put(i: number, j: number) {
    const w = this.map.at((this.cols[i] + 0.5) * FIELD_M, (this.rows[j] + 0.5) * FIELD_M, this.w), o = (j * FIELD_N + i) * 2;
    bank[o] = Math.max(0, Math.min(255, Math.round(((w.sd + LAND) / (REACH + LAND)) * 255)));
    bank[o + 1] = w.kind * 85;
  }
}

/** The water's slope (world x, z) that the wind makes: small ripples over a slow swell, drifting apart, darker where a gust lies on it. */
const windSlope = Fn(([p]: [any]) => {
  const at = (q: any) => slopes.sample(q).xy.sub(0.502);
  const a = at(p.div(3.4).add(vec2(time.mul(0.031), time.mul(0.022))));
  const b = at(vec2(p.y, p.x).div(8.7).sub(vec2(time.mul(0.016), time.mul(-0.012))));
  const c = at(p.div(27).add(vec2(time.mul(-0.006), time.mul(0.007))));
  const gust = smoothstep(0.38, 0.68, slopes.sample(p.div(97).add(vec2(time.mul(0.013), time.mul(0.004)))).y);
  return a.mul(gust.mul(0.13).add(0.045)).add(vec2(b.y, b.x).mul(0.09)).add(c.mul(0.07));
}) as unknown as (p: any) => any;

/** Slope (x, z), foam and height of the live ripples at a world xz position: 0 outside their window. */
const liveWaves = Fn(([p]: [any]) => {
  const w = vec4(0).toVar();
  const q: any = abs(p.sub(waterU.centre));
  If(waterU.live.greaterThan(0.5).and(max(q.x, q.y).lessThan(SIM.size / 2)), () => {
    w.assign(waves.sample(p.div(SIM.size)));
  });
  return w;
}) as unknown as (p: any) => any;

/** All of the water's slope at a world xz position (for the mirror in Post.ts). */
export const waterSlope = Fn(([p]: [any]) => windSlope(p).add(liveWaves(p).xy)) as unknown as (p: any) => any;

/** One value for each kind of water (Kind), blended where two meet. */
const byKind = (k: any, v: readonly any[]): any => {
  const n = v.map((x) => (typeof x === 'number' ? float(x) : x));
  return mix(mix(mix(n[0], n[1], smoothstep(0.4, 0.6, k)), n[2], smoothstep(1.4, 1.6, k)), n[3], smoothstep(2.4, 2.6, k));
};

/**
 * Makes a plain material into water: silt and weed seen from above, a mirror of the sky at a slant, rippled,
 * with the sun glittering on it. Towards the bank it gets shallow enough to see the bed, and ends in a
 * ragged edge of wet mud (or a stone rim). It writes an alpha of 0, which is how the picture pass
 * (Post.ts) knows where to mirror the trees and buildings round it.
 *
 * `sheet`: the finer sheet round the car, which rises with the ripples; the flat one leaves room for it.
 */
export function applyWaterNodes(m: THREE.MeshStandardMaterial, sheet = false) {
  const n = m as unknown as { positionNode: unknown; colorNode: unknown; roughnessNode: unknown; normalNode: unknown; outputNode: unknown };
  if (sheet) {
    // (Only the crests: a trough would dip under the ground, which is flat.)
    const q: any = abs(positionLocal.xz);
    const h = waves.sample(positionLocal.xz.add(waterU.centre).div(SIM.size), 0).w.mul(smoothstep(SIM.sheet, SIM.sheet - 3, max(q.x, q.y)));
    n.positionNode = vec3(positionLocal.x, max(h, h.mul(0.05)).add(0.021), positionLocal.z);
  }
  const wp = positionWorld, p = wp.xz, toEye = normalize(cameraPosition.sub(wp)), far = wp.distance(cameraPosition);
  // Fountains and tanks stand above the ground, and the puddles of a dirt track lie on it: no bank to look up for those.
  const raised = sheet ? float(0) : step(0.0265, wp.y);
  const field = bankAt(p).toVar(), kind = mix(field.y, 0, raised).toVar();
  const n1 = slopes.sample(p.div(13)).x.sub(0.5), n2 = slopes.sample(p.div(3.1)).y.sub(0.5);
  const stone = smoothstep(1.4, 1.6, kind), soft = float(1).sub(stone);
  // Where the water ends: a wandering line, lapping to and fro.
  const lap = sin(time.mul(0.9).add(n1.mul(14))).mul(0.06);
  const d = mix(field.x.sub(RIM).sub(soft.mul(n1.mul(1.1).add(n2.mul(0.5)).add(0.3).add(lap))), 3, raised).toVar();
  const w = liveWaves(p).toVar();
  const depth = byKind(kind, BED.DEEP).mul(float(1).sub(exp(max(d, 0).negate().div(byKind(kind, BED.FALL))))).add(w.w.mul(0.5).mul(smoothstep(0, 1, d)));
  const inWater = smoothstep(-0.03, 0.07, d).toVar();

  const facing = max(toEye.y, 0);
  // Out in the open: silt and weed in broad drifts.
  const drift = smoothstep(0.3, 0.75, slopes.sample(p.div(140)).x);
  const murk = byKind(kind, [mix(vec3(0.022, 0.036, 0.016), vec3(0.052, 0.06, 0.022), drift), mix(vec3(0.017, 0.018, 0.013), vec3(0.03, 0.029, 0.02), drift), vec3(0.024, 0.045, 0.03), vec3(0.03, 0.2, 0.3)]);
  // The bed: mud with its stones and hollows; blue tiles with the sun's net on them in a pool.
  const grain = slopes.sample(p.div(1.3)).x.mul(0.8).add(slopes.sample(p.div(5.2)).y.mul(0.5));
  const mud = mix(vec3(0.05, 0.036, 0.02), vec3(0.17, 0.125, 0.075), grain);
  const tile = fract(p.div(0.6)), joint = smoothstep(0.03, 0.06, min(min(tile.x, tile.y), min(float(1).sub(tile.x), float(1).sub(tile.y))));
  const bed = Fn(() => {
    const c = vec3(mud).toVar();
    If(kind.greaterThan(1.5), () => {
      const near = smoothstep(60, 15, far);
      c.assign(mix(vec3(0.1, 0.105, 0.08).mul(grain.mul(0.5).add(0.6)), mix(vec3(0.12, 0.4, 0.52), vec3(0.1, 0.33, 0.44).mul(joint.mul(0.5).add(0.75)), near), smoothstep(2.4, 2.6, kind)));
      c.mulAssign(caustics(p.mul(0.5)).mul(near).mul(wetU.caustics).mul(0.12).add(1));
    });
    return c;
  })();
  const see = exp(depth.negate().mul(byKind(kind, [5.5, 9, 4, 0.7])).div(max(facing, 0.3)));
  // Foam is a net of cells (where two patterns, one turned across the other, are equal), and breaks up into rags as it thins.
  const edge = smoothstep(0.24, 0.02, abs(d.sub(0.1))).mul(soft).mul(0.4).mul(smoothstep(38, 12, far)).toVar();
  const foam = Fn(() => {
    const f = float(0).toVar();
    If(w.z.greaterThan(0.02).or(edge.greaterThan(0.01)), () => {
      const net = (q: any, r: any) => float(1).sub(abs(slopes.sample(q).x.sub(slopes.sample(r).x)).mul(3.2));
      const across = vec2(p.y.negate(), p.x), rags = slopes.sample(across.div(7.3)).x;
      const lace = net(p.div(4.1).add(w.xy.mul(0.05)), across.div(3.3)).mul(0.6).add(net(across.div(1.7), p.div(1.45)).mul(0.25)).add(rags.sub(0.5).mul(0.7)).add(0.02).toVar();
      f.assign(max(smoothstep(float(0.74).sub(w.z.mul(0.38)), float(0.96).sub(w.z.mul(0.3)), lace).mul(smoothstep(0.02, 0.2, w.z)), smoothstep(0.62, 0.8, lace.add(edge.mul(0.4))).mul(edge)).mul(inWater));
    });
    return f;
  })().toVar();
  // Mud stirred up by the wheels.
  const stirred = min(w.z.mul(1.3), 0.75).mul(soft);
  const water = mix(mix(murk.mul(mix(0.75, 1.25, pow(facing, 0.6))), vec3(0.12, 0.095, 0.05), stirred), bed, see.mul(float(1).sub(stirred)));
  // The bank: soaked by the water, drier away from it; a stone rim is paler.
  const bankCol = mix(mix(mud.mul(0.55), mud.mul(1.25), smoothstep(0, -0.7, d)), vec3(0.36, 0.31, 0.25).mul(grain.mul(0.35).add(0.75)), stone);
  n.colorNode = Fn(() => {
    if (!sheet) {
      // The finer sheet lies here just now.
      const q: any = abs(p.sub(waterU.centre));
      Discard(waterU.live.greaterThan(0.5).and(max(q.x, q.y).lessThan(SIM.sheet - 0.3)).and(wp.y.lessThan(0.0265)));
    }
    // Ground and grass show through the ragged outer edge.
    Discard(mix(field.x.sub(n2.mul(0.3).add(n1.mul(0.9)).mul(soft)), 1, raised).lessThan(soft.mul(0.22)));
    return vec4(mix(bankCol, mix(water, vec3(0.5, 0.48, 0.4), foam.mul(0.8)), inWater), 1);
  })();
  const slope = Fn(() => {
    const s = windSlope(p).mul(byKind(kind, [1, 1.15, 0.6, 0.55])).mul(smoothstep(0, 0.6, d)).mul(mix(1, 0.4, smoothstep(12, 90, far))).toVar();
    s.addAssign(w.xy);
    If(wetU.rain.greaterThan(0.01).and(far.lessThan(70)), () => {
      s.addAssign(ripples(p).mul(wetU.rain.mul(0.4)).mul(smoothstep(70, 30, far)));
    });
    return s.mul(inWater);
  })().toVar();
  n.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(vec3(slope.x.negate(), 1, slope.y.negate())), 0)).xyz);
  // Far off, ripples too small to draw blur the reflection instead.
  n.roughnessNode = mix(mix(float(0.85), float(0.5), smoothstep(-0.5, 0, d)), mix(mix(float(0.05), float(0.2), smoothstep(20, 220, far)), float(0.75), foam), inWater);
  n.outputNode = vec4(output.rgb, float(1).sub(inWater.mul(float(1).sub(foam.mul(0.8)))));
}
