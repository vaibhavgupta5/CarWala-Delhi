import * as THREE from 'three/webgpu';
import { texture, uniform, positionWorld, cameraPosition, smoothstep, vec2, step } from 'three/tsl';
import type { RoadGraph } from './RoadGraph';

const W = 2048, H = 1536;
let drawn: THREE.CanvasTexture | undefined;
/**
 * Parks, water and roads from above, for the ground past the loaded streets: clear until it is painted.
 * (One texture from the start, painted over later. A small stand-in swapped for it while the ground's
 * shader was being built left half the shader made for the one and half for the other: white ground.)
 */
function picture() {
  if (drawn) return drawn;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  c.getContext('2d');
  drawn = new THREE.CanvasTexture(c);
  drawn.colorSpace = THREE.SRGBColorSpace;
  drawn.anisotropy = 8;
  drawn.generateMipmaps = true;
  drawn.minFilter = THREE.LinearMipmapLinearFilter;
  return drawn;
}
const box = uniform(new THREE.Vector4(0, 0, 1, 1));

/** Colour (rgb) and how much of it (a) for the open ground at this point: none near by, where the streets themselves are. */
export function farGround() {
  const p = positionWorld.xz, b = box;
  const uv = vec2(b.z.sub(p.x).div(b.z.sub(b.x)), p.y.sub(b.y).div(b.w.sub(b.y)));
  const inside = step(b.x, p.x).mul(step(p.x, b.z)).mul(step(b.y, p.y)).mul(step(p.y, b.w));
  const t = texture(picture(), uv);
  return { rgb: t.rgb, a: t.a.mul(inside).mul(smoothstep(260, 460, positionWorld.distance(cameraPosition))) };
}

/** Paints the picture for farGround, once: the whole city at about 9 m to the pixel. */
export function paintFarGround(graph: RoadGraph) {
  const [x0, z0, x1, z1] = graph.bounds, k = W / (x1 - x0), t = picture(), g = (t.image as HTMLCanvasElement).getContext('2d')!;
  // (Drawn in metres' proportions and squeezed to the picture's fixed height.)
  g.setTransform(1, 0, 0, H / ((z1 - z0) * k), 0, 0);
  const line = (n: number, at: (i: number) => [number, number]) => {
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const [x, z] = at(i);
      if (i) g.lineTo((x1 - x) * k, (z1 - z) * k);
      else g.moveTo((x1 - x) * k, (z1 - z) * k);
    }
  };
  for (const a of graph.areas) {
    line(a.pts.length / 2, (i) => [a.pts[i * 2], a.pts[i * 2 + 1]]);
    g.fillStyle = (a.k as string) === 'water' ? '#4d6670' : a.k === 'green' ? '#5f6d3c' : '#8a877e';
    g.fill();
  }
  g.lineCap = g.lineJoin = 'round';
  g.strokeStyle = '#5c5b5c';
  for (const e of graph.edges) {
    if (e.rank < 1) continue;
    g.lineWidth = Math.max(0.9, e.halfW * 2 * k);
    g.globalAlpha = Math.min(1, (e.halfW * 2 * k) / 0.9 + 0.25);
    line(e.xs.length, (i) => [e.xs[i], e.zs[i]]);
    g.stroke();
  }
  t.needsUpdate = true;
  box.value.set(x0, z0, x1, z1);
}
