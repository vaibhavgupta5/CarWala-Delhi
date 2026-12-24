/** Stand-in for src/city/meshes.ts in scripts/traffic-sim.ts: every vehicle is a box of its real size. */
import * as THREE from 'three/webgpu';

export interface NpcKind {
  tinted: THREE.BufferGeometry;
  fixed: THREE.BufferGeometry;
  colors: number[];
  half: [number, number, number];
}

const SIZES: Record<string, [number, number, number]> = {
  car: [0.86, 0.73, 2.2], hatch: [0.83, 0.75, 1.9], suv: [0.93, 0.88, 2.3], mpv: [0.9, 0.9, 2.3], van: [0.75, 0.95, 1.9],
  taxi: [0.86, 0.73, 2.2], auto: [0.65, 0.86, 1.32], erick: [0.55, 0.95, 1.35], bus: [1.25, 1.6, 5.95], tempo: [0.78, 0.95, 1.9],
  bike: [0.35, 0.8, 0.95], cyclerick: [0.55, 0.9, 1.1], thela: [0.6, 1.0, 1.32],
  chaat: [0.65, 0.9, 0.72],
};

export function buildKinds(): Record<string, NpcKind> {
  const out: Record<string, NpcKind> = {};
  for (const [k, h] of Object.entries(SIZES)) {
    const g = new THREE.BoxGeometry(h[0] * 2, h[1] * 2, h[2] * 2).translate(0, h[1], 0);
    out[k] = { tinted: g, fixed: g.clone(), colors: [0xffffff], half: h };
  }
  return out;
}
