import * as THREE from 'three/webgpu';
import { abs, normalView, positionLocal, positionView, smoothstep, uniform } from 'three/tsl';

/** 0 by day, 1 at night: the picture is exposed brighter then, and a column of light needs far less. */
export const beamNight = uniform(0);

/**
 * A column of light standing on the road (an event's start, the waypoint): soft at its sides, fading
 * towards the top, and clear close to the camera, which would otherwise see the street through a tint.
 */
export function beamMaterial(color: number, strength: number, height: number) {
  const m = new THREE.MeshBasicNodeMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const up = positionLocal.y.div(height).clamp(0, 1).oneMinus();
  const side = smoothstep(0.05, 0.75, abs(normalView.z));
  m.opacityNode = smoothstep(6, 22, positionView.length()).mul(side).mul(up.mul(up).mul(0.85).add(0.15)).mul(beamNight.mul(-0.72).add(1)).mul(strength);
  return m;
}
