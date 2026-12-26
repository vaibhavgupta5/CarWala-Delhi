import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraViewMatrix, clamp, float, floor, fract, fwidth, materialColor, max, min, mix, normalView, normalWorldGeometry,
  normalize, positionWorld, round, select, sin, smoothstep, step, texture, uv, vec2, vec3, vec4,
} from 'three/tsl';

/**
 * What keeps roads, runways, concrete and grass from looking like sheets of plastic: grit that is
 * still there past the bonnet, mottling and big slow changes of tone by place in the city (so no
 * repeat shows), wear where wheels run, and joints. One small noise picture feeds all of it.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

/** Shapes of noise in one 256 px picture: grit, mottling, broad patches, and sealed cracks (alpha). */
function grainTexture(renderer: THREE.WebGPURenderer, rnd: () => number) {
  const S = 256, px = new Uint8Array(S * S * 4), f = new Float32Array(S * S);
  [[[56, 0.7], [120, 0.6]], [[13, 1], [27, 0.7], [50, 0.35]], [[3, 1], [7, 0.7], [15, 0.35]]].forEach((octaves, c) => {
    f.fill(0);
    for (const [n, amp] of octaves) {
      const L = Float32Array.from({ length: n * n }, () => rnd() - 0.5), at = new Int32Array(S * 2), k = new Float32Array(S);
      for (let i = 0; i < S; i++) {
        const t = (i / S) * n, i0 = Math.floor(t), e = t - i0;
        at[i * 2] = i0 % n;
        at[i * 2 + 1] = (i0 + 1) % n;
        k[i] = e * e * (3 - 2 * e);
      }
      for (let y = 0; y < S; y++) {
        const r0 = at[y * 2] * n, r1 = at[y * 2 + 1] * n, v = k[y];
        for (let x = 0; x < S; x++) {
          const a = at[x * 2], b = at[x * 2 + 1], u = k[x];
          f[y * S + x] += amp * ((L[r0 + a] * (1 - u) + L[r0 + b] * u) * (1 - v) + (L[r1 + a] * (1 - u) + L[r1 + b] * u) * v);
        }
      }
    }
    let sum = 0, sq = 0;
    for (const v of f) { sum += v; sq += v * v; }
    const mean = sum / f.length, k = 0.21 / Math.sqrt(sq / f.length - mean * mean);
    for (let i = 0; i < f.length; i++) px[i * 4 + c] = Math.max(0, Math.min(1, 0.5 + (f[i] - mean) * k)) * 255;
  });
  for (let i = 0; i < 6; i++) {
    let x = rnd() * S, y = rnd() * S, a = rnd() * 6.28;
    for (let k = 90 + rnd() * 200; k > 0; k--) {
      a += (rnd() - 0.5) * 0.7;
      x += Math.cos(a);
      y += Math.sin(a);
      for (const [dx, dy, v] of [[0, 0, 255], [1, 0, 120], [0, 1, 120]]) {
        const o = (((Math.round(y) + dy + S * 8) % S) * S + ((Math.round(x) + dx + S * 8) % S)) * 4 + 3;
        px[o] = Math.max(px[o], v);
      }
    }
  }
  const t = new THREE.DataTexture(px, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = Math.min(4, renderer.getMaxAnisotropy());
  t.needsUpdate = true;
  return t;
}

const hash = (n: N): N => fract(sin(n.mul(127.1)).mul(43758.5453));
/** Off its middle value (0.5), times `k`. */
const off = (n: N, k: number): N => n.sub(0.5).mul(k);
/** A line `w` wide at every multiple of `every`: thinner than a pixel, it fades to its share of one instead of flickering. */
const lines = (x: N, every: number, w: number): N => {
  const d = abs(fract(x.div(every).add(0.5)).sub(0.5)).mul(every), px = max(fwidth(x), 0.001);
  return clamp(float(w / 2).sub(d).div(px).add(0.5), 0, 1).mul(min(float(w).div(px), 1)).mul(smoothstep(every * 0.9, every * 0.3, px)).add(smoothstep(every * 0.3, every * 0.9, px).mul(w / every));
};
/** Broad noise, not lined up with the finer one (turned, so that the two never repeat together). */
const turned = (p: N, m: number): N => vec2(p.x.mul(0.829).sub(p.y.mul(0.559)), p.x.mul(0.559).add(p.y.mul(0.829))).div(m);
/** A tile's own colour bytes. */
const tileColor = (): N => attribute('color', 'vec4');

export interface GroundTextures {
  /** Mean of the asphalt picture (linear). */
  mean: number;
  /** Mean of the lawn picture (linear, brightness). */
  lawn: number;
}

/** Gives the ground materials their nodes (before they are made wet: see applyWetNodes). */
export function groundNodes(renderer: THREE.WebGPURenderer, rnd: () => number, t: GroundTextures, m: { asphalt: THREE.Material; paint: THREE.Material; concrete: THREE.Material; grass: THREE.Material }) {
  const noise = grainTexture(renderer, rnd), grain = (at: N): N => texture(noise, at), p: N = positionWorld.xz;
  const set = (mat: THREE.Material, nodes: Record<string, unknown>) => Object.assign(mat, nodes);

  // --- Streets ---------------------------------------------------------------------------------
  {
    /**
     * Kept-up roads carry a code in their colour (scripts/map/roads.ts roadTint): red over green over blue by
     * a few steps gives the lane width, counted from the left edge. The rest are the old streets, white.
     */
    const c = tileColor(), hi = round(c.g.sub(c.b).mul(255)), lo = round(c.r.sub(c.g).mul(255));
    const kept: N = step(0.5, hi).toVar(), lane = hi.mul(16).add(lo).sub(16).mul(0.02).add(2), laned = kept.mul(step(2.1, lane));
    const map: N = materialColor, g1 = grain(p.div(5.3)).toVar(), g2 = grain(turned(p, 61)).toVar();
    // Wheels polish two tracks in each lane; oil drips between them.
    const x = fract(uv().x.mul(8).div(lane)).sub(0.5).mul(lane), wear = g2.g.mul(0.6).add(g1.b.mul(0.5)).add(0.45);
    const track = smoothstep(0.55, 0.12, abs(abs(x).sub(0.85))).mul(laned).mul(wear).toVar(), oil = smoothstep(0.5, 0.05, abs(x)).mul(laned).mul(wear);
    // Patches and cracks: all of them somewhere, hardly any elsewhere, so the 8 m picture doesn't show.
    const worn = mix(clamp(g2.b.mul(1.5).add(0.1), 0.2, 1), float(0.07), kept);
    const old = map.rgb.mul(mix(float(1), map.a.mul(2), worn));
    const good = mix(vec3(mix(map.g, float(t.mean), 0.35)), map.rgb, 0.2).mul(vec3(1.4, 1.33, 1.22)).mul(track.mul(0.24).add(1)).mul(oil.mul(-0.36).add(1));
    const tone = off(g2.b, 0.34).add(off(g2.g, 0.2)).add(off(g1.g, 0.2)).add(off(g1.r, 0.16)).add(1);
    // (The code is taken out of the colour again.)
    set(m.asphalt, {
      vertexColors: false,
      colorNode: vec4(mix(old.mul(c.rgb), good.mul(c.r), kept).mul(tone), 1),
      roughnessNode: float(0.93).add(off(g1.g, 0.08)).sub(track.mul(0.1)),
    });
  }

  // --- Road paint, and the airfield's tarmac (drawn in the same material: scripts/map/airport.ts) -----------
  {
    /**
     * Tarmac's uv is in metres, along and across it, with 200 more across for each kind (1 asphalt runway,
     * 2 concrete runway, 3 taxiway); paint has none. Its red over green is dust, green over blue tyre rubber.
     */
    const c = tileColor(), q = uv(), kind = floor(q.y.add(100).div(200)), s = q.x, v = q.y.sub(kind.mul(200)).toVar(), av = abs(v);
    const tar = step(0.5, kind).toVar(), conc = step(1.5, kind).mul(step(kind, 2.5)).toVar(), taxi = step(2.5, kind);
    const dust = clamp(c.r.sub(c.g).mul(255 / 12), 0, 1), rub = clamp(c.g.sub(c.b).mul(255 / 12), 0, 1);
    const g1 = grain(p.div(5.3)).toVar();
    // (From the noise too: the road picture, filtered as finely as roads need, cost a tenth of the frame out here.)
    const chips = grain(p.div(1.27)).toVar(), grit: N = off(chips.r, 1.1).add(1);
    // Streaks along the way planes go.
    const run = grain(vec2(v.div(9), s.div(290))).toVar();
    // Laid in strips, each a little different; concrete in slabs.
    const strip = floor(v.div(3.75)), wide = floor(v.div(7.5)), slab = floor(s.div(6));
    const laid = mix(off(hash(strip.add(floor(s.div(170).add(hash(strip.add(9))))
      .mul(17))), 0.16), off(hash(wide.mul(7.3).add(slab.mul(1.7))), 0.2), conc);
    const base = mix(mix(vec3(0.112, 0.106, 0.096), vec3(0.132, 0.126, 0.114), taxi), vec3(0.27, 0.255, 0.222), conc);
    const middle = taxi.mul(smoothstep(3.4, 0.4, av)).mul(0.14), margin = smoothstep(6.5, 10.5, av).mul(taxi).mul(0.2);
    const tone = off(run.g, 0.32).add(off(run.b, 0.34)).add(off(g1.b, 0.14)).add(off(g1.g, 0.24)).add(off(g1.r, 0.2)).add(laid).add(1).sub(middle).sub(margin);
    // Joints: sealed seams between the strips, open ones between slabs; cracks sealed with tar.
    const seam = mix(lines(v, 3.75, 0.05).mul(smoothstep(0.35, 0.6, run.r)).add(lines(s, 57, 0.07)), max(lines(v, 7.5, 0.045), lines(s, 6, 0.045)), conc);
    const crack = g1.a.mul(smoothstep(0.6, 0.8, run.b)).mul(conc.mul(-0.6).add(1));
    // Grooves cut across a runway, seen only close by.
    const fine = fwidth(s), groove = sin(s.mul(6.2832 / 0.076)).mul(smoothstep(0.03, 0.009, fine)).mul(taxi.oneMinus()).mul(conc.mul(-0.6).add(1));
    const wheels = smoothstep(12.5, 3.5, av).mul(smoothstep(0, 3, av).mul(0.5).add(0.5));
    const rubber = clamp(rub.mul(wheels).mul(run.r.mul(1.5).add(run.g.mul(0.7)).sub(0.1)), 0, 0.88);
    const bare = base.mul(tone).mul(grit.sub(1).mul(conc.mul(-0.65).add(1)).mul(0.75).add(1)).mul(groove.mul(0.07).add(1));
    const tarred = mix(bare as N, vec3(0.034, 0.033, 0.031), clamp(max(seam.mul(0.75), crack.mul(0.62)), 0, 1));
    const col = mix(mix(tarred as N, vec3(0.03, 0.029, 0.028), rubber) as N, vec3(0.3, 0.235, 0.155), dust.mul(smoothstep(0.35, 0.8, run.r.mul(0.35).add(g1.b.mul(0.35)).add(g1.g.mul(0.35)))).mul(0.55));
    // Paint: thinned and chipped down to the road here and there, grey with dirt.
    const chip = smoothstep(0.6, 0.8, g1.r.mul(0.45).add(g1.g.mul(0.25)).add(g1.b.mul(0.28)).add(grit.sub(1).mul(0.09))).mul(0.55), grime = off(g1.b, 0.24).add(0.86);
    const painted = mix(c.rgb.mul(grime), vec3(0.1, 0.096, 0.088), chip.mul(step(0.3, c.r)));
    // Each chip leans its own way.
    const n = chips.rg.sub(0.5).mul(conc.mul(-0.25).add(0.5));
    const groundN = cameraViewMatrix.mul(vec4(normalize(vec3(n.x, 1, n.y)), 0)).xyz;
    set(m.paint, {
      vertexColors: false,
      colorNode: vec4(mix(painted, col, tar), 1),
      roughnessNode: mix(float(0.72).add(chip.mul(0.3)), float(0.94).add(off(g1.g, 0.08)).sub(rubber.mul(0.16)), tar),
      normalNode: normalize(mix(normalView, groundN, tar)),
    });
  }

  // --- Concrete: decks, parapets, walls, aprons ----------------------------------------------------------
  {
    const pick = select as N, N3: N = normalWorldGeometry, flat = abs(N3.y).greaterThan(0.7), at: N = positionWorld, along = at.x.mul(N3.z).sub(at.z.mul(N3.x));
    const g1 = grain(pick(flat, p, vec2(along, at.y)).div(4.1)).toVar();
    // Rain draws its dirt down a wall; on the flat it lies in patches.
    const g2 = grain(pick(flat, turned(p, 47), vec2(along.div(6), at.y.div(150).add(0.37)))).toVar(), up = pick(flat, float(1), float(0));
    const cell = floor(uv().add(0.0005)), piece = off(hash(cell.x.add(cell.y.mul(13.7)).add(floor(along.div(8)).mul(up.oneMinus()).mul(3.1))), 0.14);
    const streak = smoothstep(0.5, 0.8, g2.g).mul(up.oneMinus()).mul(0.42).add(smoothstep(0.55, 0.9, g2.r).mul(up.oneMinus()).mul(0.14));
    const oil = smoothstep(0.66, 0.86, g2.g.mul(0.7).add(g1.b.mul(0.35))).mul(up).mul(0.42);
    const tone = off(g2.b, 0.22).add(off(g1.b, 0.12)).add(off(g1.g, 0.14)).add(off(g1.r, 0.14)).add(piece).add(0.94).sub(streak).sub(oil);
    set(m.concrete, { colorNode: vec4((materialColor as N).rgb.mul(tone).mul(vec3(1.02, 1, 0.955)), 1), roughnessNode: float(0.93).add(off(g1.g, 0.08)).sub(oil.mul(0.25)) });
  }

  // --- Grass ------------------------------------------------------------------------------------------------
  {
    const c = tileColor(), g1 = grain(p.div(7.7)).toVar(), g2 = grain(turned(p, 83)).toVar(), map: N = materialColor;
    // New Delhi's lawns are watered; past the Ridge to the west little is, and an airfield (tinted straw) nothing.
    const thirst = smoothstep(-2700, 900, positionWorld.x).mul(0.27).add(0.13).add(step(c.g.add(0.01), c.r).mul(0.17));
    const dry = clamp(thirst.add(off(g2.b, 0.62)).add(off(g2.g, 0.5)).add(off(g1.b, 0.34)).add(off(g1.g, 0.14)), 0, 1);
    const blade = map.g.div(t.lawn), green = mix(vec3(0.105, 0.152, 0.042), vec3(0.19, 0.196, 0.075), smoothstep(0.08, 0.42, dry));
    const straw = mix(green as N, vec3(0.325, 0.275, 0.14), smoothstep(0.4, 0.74, dry)), col = mix(straw as N, vec3(0.29, 0.215, 0.14), smoothstep(0.74, 0.9, dry.add(off(g1.r, 0.2))));
    set(m.grass, { colorNode: vec4(col.mul(blade.mul(0.8).add(0.2)).mul(off(g1.r, 0.4).add(off(g1.g, 0.26)).add(1)), 1) });
  }
}
