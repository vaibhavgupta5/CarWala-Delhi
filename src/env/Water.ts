import * as THREE from 'three/webgpu';
import {
  Fn, cameraPosition, cameraViewMatrix, float, max, mix, normalize, output, positionWorld, pow, smoothstep, texture, time, vec2, vec3, vec4,
} from 'three/tsl';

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

const slopes = texture(rippleTexture());

/** The water's slope (world x, z) at a world xz position: small ripples over a slow swell, drifting apart. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const waterSlope = Fn(([p]: [any]) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const at = (q: any) => (slopes as any).sample(q).xy.sub(0.502);
  const a = at(p.div(3.4).add(vec2(time.mul(0.031), time.mul(0.022))));
  const b = at(vec2(p.y, p.x).div(8.7).sub(vec2(time.mul(0.016), time.mul(-0.012))));
  const c = at(p.div(27).add(vec2(time.mul(-0.006), time.mul(0.007))));
  return a.mul(0.1).add(vec2(b.y, b.x).mul(0.1)).add(c.mul(0.07));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as unknown as (p: any) => any;

/**
 * Makes a plain material into water: murky green seen from above, a mirror of the sky at a slant,
 * rippled, with the sun glittering on it. It writes an alpha of 0, which is how the picture pass
 * (Post.ts) knows where to mirror the trees and buildings round it.
 */
export function applyWaterNodes(m: THREE.MeshStandardMaterial) {
  const n = m as unknown as { colorNode: unknown; roughnessNode: unknown; normalNode: unknown; outputNode: unknown };
  const wp = positionWorld, toEye = normalize(cameraPosition.sub(wp));
  const slope = waterSlope(wp.xz).toVar();
  const up = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
  const facing = max(toEye.y, 0);
  // Into the water one sees silt and weed; broad drifts of paler green where it is shallow.
  const drift = (slopes as unknown as { sample(q: unknown): { x: THREE.Node<'float'> } }).sample(wp.xz.div(140)).x;
  const murk = mix(vec3(0.016, 0.034, 0.03), vec3(0.05, 0.066, 0.036), smoothstep(0.3, 0.75, drift));
  n.colorNode = vec4(mix(murk.mul(0.75), murk.mul(1.25), pow(facing, 0.6)), 1);
  n.normalNode = normalize(cameraViewMatrix.mul(vec4(up, 0)).xyz);
  // Far off, ripples too small to draw blur the reflection instead.
  n.roughnessNode = mix(float(0.05), float(0.2), smoothstep(20, 220, wp.distance(cameraPosition)));
  n.outputNode = vec4(output.rgb, 0);
}
