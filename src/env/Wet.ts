import * as THREE from 'three/webgpu';
import {
  Fn, If, uniform, vec2, vec3, vec4, float, mix, min, max, smoothstep, normalize, fract, floor, sin, dot, length, abs, pow,
  positionWorld, cameraPosition, normalWorldGeometry, materialColor, materialRoughness, materialNormal, cameraViewMatrix, time, mx_noise_float,
} from 'three/tsl';

/**
 * Shared rain/wet state for the shaders. Environment writes these every frame; the wet road
 * materials (below), the rain particles (Rain.ts) and the post pass (Post.ts) read them.
 */
export const wetU = {
  /** Surface wetness 0..1: darker, glossier. Soaks fast, dries over ~half a minute. */
  wet: uniform(0),
  /** Standing water 0..1: puddles grow after the rain sets in and shrink last when it stops. */
  puddle: uniform(0),
  /** Rain falling right now 0..1 (ripples, splashes). */
  rain: uniform(0),
  /** Drops on the camera lens 0..1 (chase cameras only). */
  lens: uniform(0),
  /** 1 while the camera is in a closed cabin: no rain falls within arm's reach (set by the game). */
  inside: uniform(0),
  /** Strength of the light patterns under standing water. */
  caustics: uniform(6),
  /** Lightning flash 0..1. */
  flash: uniform(0),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const hash21 = (p: any) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));

/** Puddle coverage 0..1 at a world XZ position (same pattern in the materials and the reflections). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const puddleMask = Fn(([p, amount]: [any, any]) => {
  const big = mx_noise_float(vec3(p.x.mul(0.085), 0.0, p.y.mul(0.085)));
  const small = mx_noise_float(vec3(p.x.mul(0.37), 3.1, p.y.mul(0.37)));
  const n = big.mul(0.75).add(small.mul(0.25)).mul(0.5).add(0.5);
  // More water, lower threshold: puddles spread out of the dips as the rain goes on, and
  // shrink back into them as the road dries.
  const th = mix(1.05, 0.5, amount);
  return smoothstep(th, th.add(0.07), n);
});

/**
 * Rain-drop ripples on standing water: one expanding ring per cell, two offset grids.
 * Returns the slope (world XZ) to tilt the water's normal by.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ripples = Fn(([p]: [any]) => {
  const g = vec2(0).toVar();
  for (const [scale, speed, off] of [[2.3, 1.1, 0.0], [3.7, 1.45, 0.5]] as const) {
    const q = p.mul(scale).add(off);
    const cell = floor(q);
    const f = fract(q);
    const h1 = hash21(cell);
    const h2 = hash21(cell.add(17.3));
    const c = vec2(h1.mul(0.5).add(0.25), h2.mul(0.5).add(0.25));
    const phase = fract(time.mul(speed).add(h1.mul(7.13)));
    const dv = f.sub(c);
    const d = length(dv);
    const r = phase.mul(0.42);
    const x = d.sub(r);
    // A thin ring that fades as it grows; its slope tilts the normal outward then inward.
    const ring = sin(x.mul(55)).mul(smoothstep(0.05, 0.0, abs(x))).mul(float(1).sub(phase).pow(2));
    g.addAssign(dv.div(max(d, 0.001)).mul(ring));
  }
  return g;
});

/**
 * Caustics: the net of bright lines that sun (or a headlamp) focuses through rippling shallow water.
 * Two sheets of warped sine ridges drift across each other; where their ridges cross, it is brightest.
 * 0..1 at a world XZ position.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const caustics = Fn(([p]: [any]) => {
  const c = float(0).toVar();
  for (const [scale, turn, sp] of [[4.6, 0.5, 1.2], [6.7, -1.1, -1.0]] as const) {
    const cs = Math.cos(turn), sn = Math.sin(turn), t = time.mul(sp);
    const q = vec2(p.x.mul(cs).sub(p.y.mul(sn)), p.x.mul(sn).add(p.y.mul(cs))).mul(scale);
    const w = vec2(q.x.add(sin(q.y.mul(1.3).add(t)).mul(1.1)), q.y.add(sin(q.x.mul(1.1).sub(t.mul(1.2))).mul(1.1)));
    const ridge = float(1).sub(abs(sin(w.x).add(sin(w.y.mul(0.9).add(t.mul(0.6))))).mul(0.5));
    c.addAssign(pow(ridge, 7));
  }
  return min(c.mul(0.75), 1);
});

/**
 * Turns a map material into one that gets wet in the rain: darker (water soaks into the
 * asphalt and stone), glossier, and with puddles on flat ground that mirror the sky and
 * ripple under the rain. Works by attaching TSL nodes to the plain material, which the
 * renderer carries over when it builds its node version (no change to the material setup).
 */
export function applyWetNodes(m: THREE.MeshStandardMaterial) {
  const n = m as unknown as { colorNode: unknown; roughnessNode: unknown; normalNode: unknown };
  const flat = smoothstep(0.86, 0.97, normalWorldGeometry.y);
  const wet = wetU.wet.mul(mix(0.55, 1, flat));
  // (Noise and ripples only while there is any water: on a dry day they were a good part of every road pixel's cost.)
  const pud = Fn(() => {
    const p = float(0).toVar();
    If(wetU.wet.greaterThan(0.05), () => {
      p.assign(puddleMask(positionWorld.xz, wetU.puddle).mul(flat).mul(smoothstep(0.05, 0.4, wetU.wet)));
    });
    return p;
  })().toVar();
  // Porous asphalt darkens a lot when soaked; standing water darkens it a bit more.
  const dark = float(1).sub(wet.mul(0.45)).sub(pud.mul(0.2));
  // Light through the water dances on the road under it: strong in puddles, faint in the film of a
  // soaked road. It brightens the road's own colour, so it
  // shows only where the sun or a lamp reaches, and not in shadow. (Too fine to see far off.)
  const lit = Fn(() => {
    const c = float(1).toVar();
    const near = smoothstep(45, 18, positionWorld.distance(cameraPosition));
    const water = max(pud, wet.mul(flat).mul(0.16)).mul(near);
    If(water.greaterThan(0.02), () => {
      c.addAssign(caustics(positionWorld.xz).mul(water).mul(wetU.caustics));
    });
    return c;
  })();
  const shade = dark.mul(lit);
  // (Over the material's own nodes, if it has any: groundNodes.ts.)
  const color = (n.colorNode ?? materialColor) as ReturnType<typeof vec4>, rough = (n.roughnessNode ?? materialRoughness) as typeof materialRoughness, normal = (n.normalNode ?? materialNormal) as typeof materialNormal;
  n.colorNode = m.map ? vec4(color.rgb.mul(shade), color.a) : color.mul(shade);
  // Wet: a glossy film over the texture (its relief still breaks up reflections); puddles: near mirror.
  n.roughnessNode = mix(mix(rough, min(rough, 0.3), wet), 0.04, pud);
  const slope = Fn(() => {
    const g = vec2(0).toVar();
    If(wetU.rain.greaterThan(0.01).and(pud.greaterThan(0.001)), () => {
      g.assign(ripples(positionWorld.xz).mul(wetU.rain.mul(0.35)));
    });
    return g;
  })();
  const waterN = cameraViewMatrix.mul(vec4(normalize(vec3(slope.x.negate(), 1, slope.y.negate())), 0)).xyz;
  n.normalNode = normalize(mix(normal, waterN, pud));
}
