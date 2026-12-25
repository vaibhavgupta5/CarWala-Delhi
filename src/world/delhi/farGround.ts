import * as THREE from 'three/webgpu';
import { texture, uniform, positionWorld, cameraPosition, smoothstep, vec2, step } from 'three/tsl';
import type { RoadGraph } from './RoadGraph';

const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
blank.needsUpdate = true;
/** Parks, water and roads from above, for the ground past the loaded streets. */
const picture = texture(blank);
const box = uniform(new THREE.Vector4(0, 0, 1, 1));

/** Colour (rgb) and how much of it (a) for the open ground at this point: none near by, where the streets themselves are. */
export function farGround() {
  const p = positionWorld.xz, b = box;
  const uv = vec2(b.z.sub(p.x).div(b.z.sub(b.x)), p.y.sub(b.y).div(b.w.sub(b.y)));
  const inside = step(b.x, p.x).mul(step(p.x, b.z)).mul(step(b.y, p.y)).mul(step(p.y, b.w));
  const t = (picture as unknown as { sample(n: unknown): THREE.Node<'vec4'> & { rgb: THREE.Node<'vec3'>; a: THREE.Node<'float'> } }).sample(uv);
  return { rgb: t.rgb, a: t.a.mul(inside).mul(smoothstep(260, 460, positionWorld.distance(cameraPosition))) };
}

/** Paints the picture for farGround, once: the whole city at about 9 m to the pixel. */
export function paintFarGround(graph: RoadGraph) {
  const [x0, z0, x1, z1] = graph.bounds, W = 2048, k = W / (x1 - x0), H = Math.round((z1 - z0) * k);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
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
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  (picture as unknown as { value: THREE.Texture }).value = t;
  box.value.set(x0, z0, x1, z1);
}
