import * as THREE from 'three/webgpu';
import {
  Fn, uniform, vec3, float, exp, max, min, dot, normalize, smoothstep, abs, clamp, step, fract, floor, sin, mix, vec2, vec4,
  fog, positionWorld, cameraPosition, select, renderGroup,
} from 'three/tsl';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The air over the city, shared by everything that fades into it: the sky dome, the haze on the streets,
 * the far skyline. Environment writes the values each frame.
 *
 * Distance fades to the colour the sky has in that direction (warm toward a low sun, cool away from
 * it), so the city melts into its own sky instead of into one flat grey. Haze thins with height:
 * towers and domes stand clear of the murk in the streets.
 */
/** Sent once a frame with the camera's: a plain material's own values are only sent when the material changes. */
const live = ((v: any) => (uniform(v) as any).setGroup(renderGroup)) as typeof uniform;

export const airU = {
  horizon: live(new THREE.Color(0xc6d3df)),
  /** The sun's own colour (scaled by the weather), and where it is. */
  sun: live(new THREE.Color(1, 0.9, 0.75)),
  sunDir: live(new THREE.Vector3(0, 1, 0)),
  /** Clear air before the haze starts (m), and the distance over which it takes about two thirds. */
  near: live(90),
  depth: live(900),
  /** 0 indoors (the garage): the shaders stay the same, so nothing is compiled again on the way in. */
  on: live(1),
  night: live(0),
};

/** Colour of the air low over the horizon in direction `dir` (unit). */
export const airlight = Fn(([dir]: [any]) => {
  const sd = max(dot(dir, airU.sunDir), 0).toVar();
  const s2 = sd.mul(sd), s4 = s2.mul(s2), s8 = s4.mul(s4), s16 = s8.mul(s8), s64 = s16.mul(s16).mul(s16).mul(s16);
  const up = smoothstep(-0.08, 0.04, airU.sunDir.y);
  // Wide warm glow, then a tight one round the sun itself (light scatters forward off dust and smoke).
  return (airU.horizon as any).add((airU.sun as any).mul(s4.mul(0.1).add(s16.mul(0.22)).add(s64.mul(0.4))).mul(up));
}) as unknown as (dir: any) => any;

/** How much of what is at `p` the haze hides (0..1) from the camera. */
export const hazeAt = Fn(([p]: [any]) => {
  const d = p.sub(cameraPosition).toVar();
  const len = max(d.dot(d).sqrt(), 1e-3).toVar();
  // Density halves about every 120 m up: the average along the ray, in closed form.
  const h = clamp(d.y.mul(1 / 180), -4, 4).toVar();
  const thin = select(abs(h).lessThan(0.01), float(1), float(1).sub(exp(h.negate())).div(h));
  const base = exp(min(max(cameraPosition.y, 0).mul(-1 / 180), 0));
  return float(1).sub(exp(max(len.sub(airU.near), 0).mul(thin).mul(base).div(airU.depth).negate())).mul(airU.on);
}) as unknown as (p: any) => any;

/** The scene's fog (scene.fogNode). */
export const airFog = () => (fog as any)(airlight(normalize(positionWorld.sub(cameraPosition))), hazeAt(positionWorld));

/**
 * Windows on far walls, for the flat-coloured stand-ins of distant blocks: rows of openings (a storey
 * is 3.2 m) that keep the wall's average colour, melting into it before they get too fine to draw,
 * and lit rooms at night. `n`: the wall's world normal; `is`: 1 on facades.
 * Returns the light from the windows (rgb) and a multiplier for the wall's colour (a).
 */
export const farWindows = Fn(([n, is]: [any, any]) => {
  const p: any = positionWorld;
  const wall = float(1).sub(step(0.5, abs(n.y))).mul(is).toVar();
  // Along the wall, whichever way it faces.
  const u = p.x.mul(n.z).sub(p.z.mul(n.x)).div(3.4).toVar(), v = p.y.div(3.2).toVar();
  const fu = fract(u), fv = fract(v);
  const dist = p.distance(cameraPosition).toVar();
  const fine = smoothstep(1100, 420, dist);
  const open = step(0.3, fu).mul(step(fu, 0.72)).mul(step(0.32, fv)).mul(step(fv, 0.78)).mul(step(1, v)).toVar();
  const shade = mix(float(1), mix(float(1.13), float(0.42), open), fine.mul(wall));
  // One room in three is lit, and further off only the glow of the brighter ones carries.
  const cell: any = vec2(floor(u), floor(v).add(floor(p.x.add(p.z).mul(0.02)).mul(7)));
  const r: any = fract(sin(dot(cell, vec2(127.1, 311.7))).mul(43758.5453)).toVar();
  const warm = mix(vec3(1, 0.62, 0.28), vec3(0.8, 0.92, 1), step(0.8, fract(r.mul(17)))) as any;
  const on = step(r, 0.34).mul(open).mul(wall).mul(airU.night).mul(smoothstep(3200, 900, dist));
  return vec4(warm.mul(on).mul(1.5), shade);
}) as unknown as (n: any, is: any) => any;
