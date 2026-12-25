import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAT } from './materials';
import { merlonGeometry } from './monumentTextures';

/**
 * Shared meshes for instanced map props (ids in scripts/map/mesh.ts PROP).
 * Each kind has one or more parts; parts flagged `tinted` take the
 * per-instance colour stored in the tile.
 */
export interface PropPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  tinted: boolean;
  shadow: boolean;
  /**
   * Distance (m, from the car to the tile) past which it is not drawn, if not the default by size.
   * Street clutter sets its own, scaled down on lower graphics settings (see DelhiWorld.detail).
   */
  cut?: number;
}

function jitter(g: THREE.BufferGeometry, amount: number, seed: number) {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  // Displace shared positions consistently (non-indexed copies share coordinates).
  const key = (x: number, y: number, z: number) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
  const offs = new Map<string, number>();
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < p.count; i++) {
    const k = key(p.getX(i), p.getY(i), p.getZ(i));
    let o = offs.get(k);
    if (o === undefined) offs.set(k, (o = 1 + (rnd() - 0.5) * amount));
    p.setXYZ(i, p.getX(i) * o, p.getY(i) * o, p.getZ(i) * o);
  }
  g.computeVertexNormals();
  return g;
}

function canopy() {
  const blobs: THREE.BufferGeometry[] = [];
  // Inner volume, a little smaller than the leaf shell, so gaps between cards read as shade.
  // Detail 1 (80 faces a blob, 400 a tree): the leaf cards hide its outline, and it is drawn
  // again for the sun's shadow, so detail 2 (900 a tree) was a quarter of a street's triangles.
  CANOPY.forEach(([x, y, z, r0], i) => {
    const r = r0 * 0.64;
    const g = jitter(new THREE.IcosahedronGeometry(r, 1), 0.3, 11 + i * 7);
    g.scale(1, 0.8, 1).translate(x, y, z);
    blobs.push(g);
  });
  return mergeGeometries(blobs)!;
}

/** Seeded random in [0, 1). */
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

const CANOPY: [number, number, number, number][] = [
  [0, 6.2, 0, 2.9], [1.7, 5.4, 0.6, 2.1], [-1.5, 5.6, -0.8, 2.2], [0.4, 7.4, -0.9, 1.9], [-0.6, 5.1, 1.5, 1.9],
];

/**
 * Leaf cards over the canopy volume: alpha-cut quads of a painted leaf spray,
 * with normals bent outward from each blob's centre so the crown shades as a
 * soft mass instead of flickering flat cards.
 */
function leafCards() {
  const rnd = rng(4242);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [];
  const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), n = new THREE.Vector3();
  for (const [cx, cy, cz, r] of CANOPY) {
    // Half as many cards as a first pass, each larger, for the same coverage.
    const count = Math.round(r * r * 4.6);
    for (let i = 0; i < count; i++) {
      // A point on (and a little inside) the blob, upper half favoured.
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2;
      const sxz = Math.sqrt(1 - u * u);
      n.set(sxz * Math.cos(th), Math.abs(u) * (u < -0.5 ? -0.6 : 1), sxz * Math.sin(th)).normalize();
      const d = r * (0.72 + rnd() * 0.34);
      const c = new THREE.Vector3(cx, cy, cz).addScaledVector(n, d).multiply(new THREE.Vector3(1, 0.85, 1));
      c.y += cy * 0.15;
      const size = 1.6 + rnd() * 1.1;
      // Leaves deep in the crown and under it are in its own shade; those at the top catch the sun.
      const shade = Math.min(1.25, 0.55 + 0.4 * ((d / r - 0.72) / 0.34) + 0.36 * Math.max(0, n.y) + (rnd() - 0.5) * 0.14), warm = (rnd() - 0.5) * 0.16;
      q.setFromEuler(e.set(rnd() * Math.PI, rnd() * Math.PI * 2, rnd() * Math.PI));
      const corners = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];
      const quad = corners.map(([x, y, a, b]) => {
        v.set((x * size) / 2, (y * size) / 2, 0).applyQuaternion(q).add(c);
        return [v.x, v.y, v.z, a, b];
      });
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [x, y, z, a, b] = quad[k];
        pos.push(x, y, z);
        uv.push(a, b);
        nor.push(n.x, n.y * 0.8 + 0.2, n.z);
        col.push(shade * (1 + warm), shade, shade * (1 - warm));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** A spray of pointed leaves (neem-like) on transparent canvas, pale so the instance tint sets the green. `solid`: a wall of them, for the inside of a crown. */
function leafTexture(solid = false) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.scale(2, 2);
  const rnd = rng(77);
  if (solid) {
    g.fillStyle = '#4b543e';
    g.fillRect(0, 0, 256, 256);
  }
  // Twigs.
  g.strokeStyle = 'rgba(70,60,40,0.9)';
  g.lineWidth = 3;
  for (let i = 0; i < 5; i++) {
    g.beginPath();
    g.moveTo(128, 250);
    g.quadraticCurveTo(128 + (rnd() - 0.5) * 120, 140, 30 + rnd() * 196, 20 + rnd() * 90);
    g.stroke();
  }
  // The ones behind first, darker.
  for (let i = 0; i < (solid ? 420 : 330); i++) {
    const x = 12 + rnd() * 232, y = 10 + rnd() * 226;
    if (!solid && Math.hypot(x - 128, y - 118) > 118) continue;
    const l = 13 + rnd() * 13, w = 4 + rnd() * 3.4, a = rnd() * Math.PI * 2;
    const shade = 105 + (i / 330) * 95 + rnd() * 55;
    g.fillStyle = `rgb(${shade * 0.86 | 0},${shade | 0},${shade * 0.7 | 0})`;
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.beginPath();
    g.moveTo(-l / 2, 0);
    g.quadraticCurveTo(0, -w, l / 2, 0);
    g.quadraticCurveTo(0, w, -l / 2, 0);
    g.fill();
    g.strokeStyle = 'rgba(255,255,230,0.25)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(-l / 2, 0);
    g.lineTo(l / 2, 0);
    g.stroke();
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Bark: vertical furrows and lichen patches. */
function barkTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d')!;
  const rnd = rng(9);
  g.fillStyle = '#5d4c3c';
  g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 70; i++) {
    const x = rnd() * 128, w = 2 + rnd() * 5;
    g.fillStyle = rnd() < 0.5 ? 'rgba(30,22,16,0.55)' : 'rgba(140,124,104,0.35)';
    g.fillRect(x, 0, w, 256);
  }
  for (let i = 0; i < 18; i++) {
    g.fillStyle = 'rgba(150,150,110,0.25)';
    g.beginPath();
    g.ellipse(rnd() * 128, rnd() * 256, 6 + rnd() * 10, 10 + rnd() * 20, 0, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function trunk() {
  const t = new THREE.CylinderGeometry(0.17, 0.32, 5.2, 10, 4).translate(0, 2.6, 0);
  // Root flare and a slight lean.
  const P = t.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < P.count; i++) {
    const y = P.getY(i), k = 1 + Math.max(0, 0.6 - y) * 0.6;
    P.setXYZ(i, P.getX(i) * k + y * 0.02, y, P.getZ(i) * k);
  }
  t.computeVertexNormals();
  const limb = (r0: number, r1: number, len: number, rx: number, rz: number, x: number, y: number, z: number) =>
    new THREE.CylinderGeometry(r1, r0, len, 6).translate(0, len / 2, 0).rotateX(rx).rotateZ(rz).translate(x, y, z);
  return mergeGeometries([
    t,
    limb(0.14, 0.06, 2.6, 0, -0.75, 0.05, 4.0, 0), limb(0.13, 0.05, 2.4, -0.7, 0.1, 0, 4.2, 0),
    limb(0.12, 0.05, 2.3, 0.55, 0.5, 0, 4.4, 0), limb(0.1, 0.04, 2.0, 0.2, 0.35, 0, 5.0, 0),
  ])!;
}

/** Street light: a 9 m post with an arm over the road (local +z) and a lamp head. */
function lampPost() {
  const post = new THREE.CylinderGeometry(0.07, 0.11, 9, 8).translate(0, 4.5, 0);
  const arm = new THREE.CylinderGeometry(0.045, 0.045, 1.9, 6).rotateX(Math.PI / 2 - 0.18).translate(0, 9.0, 0.9);
  const base = new THREE.CylinderGeometry(0.18, 0.2, 0.6, 8).translate(0, 0.3, 0);
  return mergeGeometries([post, arm, base])!;
}

function lampHead() {
  return new THREE.BoxGeometry(0.32, 0.12, 0.75).translate(0, 9.12, 1.85);
}

/** Concrete electricity pole with a crossbar, insulators and the inevitable cable tangle. */
function elecPole() {
  const parts = [
    new THREE.CylinderGeometry(0.09, 0.15, 8, 6).translate(0, 4, 0),
    new THREE.BoxGeometry(1.5, 0.1, 0.1).translate(0, 7.2, 0),
    new THREE.BoxGeometry(0.06, 0.18, 0.06).translate(-0.6, 7.33, 0),
    new THREE.BoxGeometry(0.06, 0.18, 0.06).translate(0.6, 7.33, 0),
    new THREE.BoxGeometry(0.06, 0.18, 0.06).translate(0, 7.33, 0),
    new THREE.TorusGeometry(0.32, 0.09, 5, 9).rotateX(Math.PI / 2).translate(0, 6.3, 0),
    new THREE.TorusGeometry(0.26, 0.07, 5, 8).rotateX(Math.PI / 2 + 0.3).translate(0.05, 5.8, 0.03),
    new THREE.BoxGeometry(0.34, 0.5, 0.22).translate(0, 3.1, 0.18), // meter / junction box
  ];
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  // Fades to nothing without a visible rim on dark asphalt.
  for (let k = 0; k <= 12; k++) grad.addColorStop(k / 12, `rgba(255,255,255,${(0.62 * (1 - (k / 12) ** 2) ** 2.6).toFixed(3)})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface PropKit {
  kinds: PropPart[][];
  /** Materials that light up at night, with their peak intensity. */
  lamps: THREE.MeshStandardMaterial[];
  /** Additive light pools under street lights (opacity driven by night). */
  pools: THREE.MeshBasicMaterial;
}

function canvas(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * Shop sunshade: sloping corrugated sheet from the wall (z = 0) out to z = 1,
 * dropping 0.28, with a short front valance. x spans −0.5…0.5 (scaled to the
 * shop width), y = 0 at the wall fixing.
 */
function awning() {
  const sheet = new THREE.PlaneGeometry(1, 1, 1, 1).rotateX(-Math.PI / 2 + 0.28).translate(0, -0.14, 0.5);
  const valance = new THREE.PlaneGeometry(1, 0.16).translate(0, -0.36, 1.0);
  const g = mergeGeometries([sheet.toNonIndexed(), valance.toNonIndexed()])!;
  return g;
}

/** Corrugated tin / tarp texture (light, multiplied by the instance colour); u along the shop, v outward. */
function awningTexture() {
  const rnd = rng(31);
  return canvas(256, 64, (g) => {
    g.fillStyle = '#e6e6e6';
    g.fillRect(0, 0, 256, 64);
    for (let x = 0; x < 256; x += 8) {
      const grad = g.createLinearGradient(x, 0, x + 8, 0);
      grad.addColorStop(0, '#bdbdbd');
      grad.addColorStop(0.5, '#ffffff');
      grad.addColorStop(1, '#a8a8a8');
      g.fillStyle = grad;
      g.fillRect(x, 0, 8, 64);
    }
    // Dust, rust spots and sag stains.
    for (let i = 0; i < 300; i++) {
      g.fillStyle = `rgba(${90 + rnd() * 40},${60 + rnd() * 30},40,${rnd() * 0.25})`;
      g.fillRect(rnd() * 256, rnd() * 64, 2 + rnd() * 6, 1 + rnd() * 3);
    }
  });
}

/** Split-AC outdoor unit: 0.8 x 0.55 x 0.3 m box, fan grille on the front (+z), on angle brackets. */
function acUnit() {
  const box = new THREE.BoxGeometry(0.8, 0.55, 0.3).translate(0, 0.275, 0.15).toNonIndexed();
  const br = [-0.3, 0.3].map((x) => new THREE.BoxGeometry(0.04, 0.04, 0.38).translate(x, -0.02, 0.17).toNonIndexed());
  return mergeGeometries([box, ...br])!;
}

function acTexture() {
  return canvas(128, 128, (g) => {
    g.fillStyle = '#dcdcd6';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#3a3c3e';
    g.beginPath();
    g.arc(50, 64, 38, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#9a9c9e';
    g.lineWidth = 2;
    for (let r = 10; r <= 38; r += 7) {
      g.beginPath();
      g.arc(50, 64, r, 0, Math.PI * 2);
      g.stroke();
    }
    for (let k = 0; k < 6; k++) {
      g.beginPath();
      g.moveTo(50, 64);
      g.lineTo(50 + Math.cos(k) * 38, 64 + Math.sin(k) * 38);
      g.stroke();
    }
    g.fillStyle = 'rgba(60,55,45,0.35)';
    g.fillRect(0, 110, 128, 18);
  });
}

/** Remaps a geometry's uvs (0..1) into a region of an atlas. */
function region(g: THREE.BufferGeometry, u0: number, v0: number, u1: number, v1: number) {
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  return g;
}

/** Merges parts after making them all non-indexed with the same attributes (position, normal, uv). */
function merge(parts: THREE.BufferGeometry[]) {
  return mergeGeometries(parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
    return n;
  }))!;
}

/** A clump of leaves ~1 m across (hedges, flower beds, bushes by the tracks). */
function shrubBlob() {
  const blobs: THREE.BufferGeometry[] = [];
  for (const [x, y, z, r] of [[0, 0.45, 0, 0.5], [0.3, 0.38, 0.15, 0.36], [-0.28, 0.36, -0.12, 0.38]] as const) {
    blobs.push(jitter(new THREE.IcosahedronGeometry(r, 0), 0.3, 5 + Math.round(x * 100)).scale(1, 0.85, 1).translate(x, y, z));
  }
  return mergeGeometries(blobs)!;
}

function shrubCards() {
  const rnd = rng(808);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [];
  const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3();
  for (let i = 0; i < 14; i++) {
    const th = rnd() * Math.PI * 2, u = rnd() * 0.9 + 0.1;
    const n = new THREE.Vector3(Math.cos(th) * Math.sqrt(1 - u * u), u, Math.sin(th) * Math.sqrt(1 - u * u));
    const c = n.clone().multiplyScalar(0.45).add(new THREE.Vector3(0, 0.42, 0));
    const size = 0.55 + rnd() * 0.3;
    q.setFromEuler(e.set(rnd() * Math.PI, rnd() * Math.PI * 2, rnd() * Math.PI));
    const quad = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]].map(([x, y, a, b]) => {
      v.set((x * size) / 2, (y * size) / 2, 0).applyQuaternion(q).add(c);
      return [v.x, v.y, v.z, a, b];
    });
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z, a, b] = quad[k];
      pos.push(x, y, z);
      uv.push(a, b);
      nor.push(n.x, n.y * 0.8 + 0.2, n.z);
      const shade = 0.6 + u * 0.5;
      col.push(shade, shade, shade);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/**
 * Street kit atlas, 256 x 256: [0,.5]x[.5,1] yellow/black bands (signal post, bollard);
 * [.5,1]x[.5,1] police booth wall; [0,.5]x[0,.5] booth canopy stripes; [.5,1]x[0,.5] stall parts
 * (wood, blue tarp, red, steel, sign).
 */
function streetAtlas() {
  return canvas(256, 256, (g) => {
    const rnd = rng(55);
    // Bands (top-left): yellow / black, 8 bands, with a white reflective strip near the top.
    for (let k = 0; k < 8; k++) {
      g.fillStyle = k % 2 ? '#1c1c1c' : '#e9b722';
      g.fillRect(0, k * 16, 128, 16);
    }
    g.fillStyle = '#f2f2ee';
    g.fillRect(0, 12, 128, 8);
    // Signal housing black (a corner of the band area is plain black).
    g.fillStyle = '#121212';
    g.fillRect(96, 96, 32, 32);
    // Police booth wall (top-right): white with a blue band and windows, lettering.
    g.fillStyle = '#ecebe6';
    g.fillRect(128, 0, 128, 128);
    g.fillStyle = '#1f4fa3';
    g.fillRect(128, 0, 128, 26);
    g.fillRect(128, 112, 128, 16);
    g.fillStyle = '#ffffff';
    g.font = '700 13px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText('TRAFFIC POLICE', 192, 13);
    g.font = '700 11px sans-serif';
    g.fillText('यातायात पुलिस', 192, 24);
    g.fillStyle = '#3c4a56';
    g.fillRect(140, 36, 104, 40);
    g.fillStyle = 'rgba(200,220,235,0.5)';
    g.fillRect(142, 38, 48, 36);
    g.fillStyle = '#c62828';
    g.fillRect(128, 84, 128, 6);
    // Canopy stripes (bottom-left): white and red segments.
    for (let k = 0; k < 8; k++) {
      g.fillStyle = k % 2 ? '#f4f2ea' : '#c8202a';
      g.fillRect(k * 16, 128, 16, 128);
    }
    // Stall parts (bottom-right quadrant, 4 x 2 cells of 32 x 64).
    const cell = (i: number, j: number, f: string) => { g.fillStyle = f; g.fillRect(128 + i * 32, 128 + j * 64, 32, 64); };
    cell(0, 0, '#7a5232'); // wood
    cell(1, 0, '#2a62b8'); // tarp
    cell(2, 0, '#b3201f'); // gas cylinder red
    cell(3, 0, '#a9aeb3'); // steel
    cell(0, 1, '#5d3d24'); // dark wood
    cell(1, 1, '#d8c7a0'); // hessian / cloth
    cell(2, 1, '#e9e2cf'); // sign
    cell(3, 1, '#2b2b2b'); // tyre / black
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `rgba(${rnd() * 60},${rnd() * 50},${rnd() * 40},0.15)`;
      g.fillRect(128 + rnd() * 128, 128 + rnd() * 128, 2, 2);
    }
    g.fillStyle = '#b3201f';
    g.font = '900 20px sans-serif';
    g.fillText('चाय', 128 + 2 * 32 + 16, 128 + 64 + 30);
    g.font = '700 10px sans-serif';
    g.fillText('CHAI', 128 + 2 * 32 + 16, 128 + 64 + 48);
  });
}

/** UV regions in the street atlas (u0, v0, u1, v1; v up). */
const A = {
  bands: [0.02, 0.52, 0.48, 0.98], black: [0.39, 0.51, 0.49, 0.61], booth: [0.51, 0.51, 0.99, 0.99], canopy: [0.01, 0.01, 0.49, 0.49],
  wood: [0.505, 0.255, 0.62, 0.49], tarp: [0.63, 0.255, 0.745, 0.49], red: [0.755, 0.255, 0.87, 0.49], steel: [0.88, 0.255, 0.995, 0.49],
  dark: [0.505, 0.01, 0.62, 0.245], cloth: [0.63, 0.01, 0.745, 0.245], sign: [0.755, 0.01, 0.87, 0.245], tyre: [0.88, 0.01, 0.995, 0.245],
} as const;
type Region = readonly [number, number, number, number];
const at = (g: THREE.BufferGeometry, r: Region) => region(g, r[0], r[1], r[2], r[3]);

/** Traffic signal: banded post, black three-lamp head with visors facing +z, 3.6 m. */
function signalPost() {
  return merge([
    at(new THREE.CylinderGeometry(0.06, 0.07, 3.0, 8).translate(0, 1.5, 0), A.bands),
    at(new THREE.BoxGeometry(0.34, 1.0, 0.24).translate(0, 3.1, 0.02), A.black),
    at(new THREE.BoxGeometry(0.6, 1.2, 0.03).translate(0, 3.1, -0.11), A.black),
    ...[3.42, 3.1, 2.78].map((y) => at(new THREE.CylinderGeometry(0.14, 0.14, 0.16, 10, 1, true, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2).translate(0, y + 0.02, 0.2), A.black)),
  ]);
}

/** The three lenses; vertex colours pick which the instance tint lights (see PROP.signal). */
function signalLenses() {
  const parts: THREE.BufferGeometry[] = [];
  const cols: number[][] = [[1, 0, 0], [0.25, 0.15, 0], [0, 1, 0.35]];
  [3.42, 3.1, 2.78].forEach((y, k) => {
    const g = new THREE.CircleGeometry(0.11, 14).translate(0, y, 0.145).toNonIndexed();
    const c = new Float32Array(g.getAttribute('position').count * 3);
    for (let i = 0; i < c.length; i += 3) c.set(cols[k], i);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    parts.push(g);
  });
  return mergeGeometries(parts)!;
}

function bollardGeo() {
  return merge([
    at(new THREE.CylinderGeometry(0.085, 0.1, 0.75, 8, 1, true).translate(0, 0.375, 0), A.bands),
    at(new THREE.SphereGeometry(0.085, 8, 2, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.75, 0), A.bands),
  ]);
}

/** Police booth: 1.4 m cabin, a striped umbrella canopy on top. */
function boothGeo() {
  return merge([
    at(new THREE.BoxGeometry(1.4, 2.1, 1.4).translate(0, 1.05, 0), A.booth),
    at(new THREE.BoxGeometry(1.55, 0.12, 1.55).translate(0, 2.16, 0), A.black),
    at(new THREE.CylinderGeometry(0.05, 0.05, 0.7, 6).translate(0, 2.55, 0), A.black),
    at(new THREE.ConeGeometry(1.5, 0.55, 16, 1, true).translate(0, 3.0, 0), A.canopy),
  ]);
}

/** Chai stall: counter cart, blue tarp on poles, a big kettle, a gas cylinder, a bench in front (+z). */
function stallGeo() {
  const tarp = new THREE.PlaneGeometry(2.4, 1.9, 1, 1).rotateX(-Math.PI / 2 + 0.16).translate(0, 2.25, -0.05);
  return merge([
    at(new THREE.BoxGeometry(1.6, 0.9, 0.8).translate(0, 0.55, -0.2), A.wood),
    at(new THREE.BoxGeometry(1.6, 0.12, 0.25).translate(0, 1.05, 0.25), A.sign),
    at(new THREE.BoxGeometry(1.7, 0.06, 0.9).translate(0, 1.03, -0.2), A.dark),
    ...[[-1.1, -0.85], [1.1, -0.85], [-1.1, 0.8], [1.1, 0.8]].map(([x, z]) => at(new THREE.CylinderGeometry(0.03, 0.03, 2.3, 5).translate(x, 1.15, z), A.dark)),
    at(tarp, A.tarp),
    at(new THREE.CylinderGeometry(0.14, 0.16, 0.24, 10).translate(-0.4, 1.2, -0.3), A.steel),
    at(new THREE.CylinderGeometry(0.03, 0.03, 0.12, 5).rotateZ(1).translate(-0.24, 1.25, -0.3), A.steel),
    at(new THREE.CylinderGeometry(0.16, 0.16, 0.55, 10).translate(0.95, 0.28, -0.5), A.red),
    at(new THREE.BoxGeometry(1.4, 0.06, 0.35).translate(0, 0.45, 1.2), A.wood),
    ...[[-0.6, 1.2], [0.6, 1.2]].map(([x, z]) => at(new THREE.BoxGeometry(0.06, 0.45, 0.3).translate(x, 0.22, z), A.dark)),
    // Crates and a stool.
    at(new THREE.BoxGeometry(0.45, 0.35, 0.35).translate(-1.3, 0.18, 0.4), A.cloth),
    at(new THREE.CylinderGeometry(0.17, 0.17, 0.42, 8).translate(1.4, 0.21, 0.6), A.tyre),
  ]);
}

/** Iron tree guard: open round cage of bars (alpha texture), 1.4 m. */
function guardGeo() {
  return new THREE.CylinderGeometry(0.42, 0.42, 1.4, 12, 1, true).translate(0, 0.7, 0);
}

function guardTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 64);
  g.fillStyle = '#ffffff';
  for (let x = 0; x < 128; x += 8) g.fillRect(x, 0, 2, 64);
  for (const y of [2, 30, 58]) g.fillRect(0, y, 128, 3);
  // Curled tops.
  for (let x = 0; x < 128; x += 16) {
    g.beginPath();
    g.arc(x + 4, 4, 3, Math.PI, 0);
    g.strokeStyle = '#fff';
    g.lineWidth = 1.5;
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(3, 1);
  return t;
}

function rockGeo() {
  const g = jitter(new THREE.IcosahedronGeometry(0.55, 1), 0.5, 73).scale(1, 0.75, 1).translate(0, 0.22, 0);
  return g;
}

function rockTexture() {
  return canvas(64, 64, (g) => {
    const rnd = rng(21);
    g.fillStyle = '#b4aa9c';
    g.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 600; i++) {
      const v = 120 + rnd() * 110;
      g.fillStyle = `rgba(${v},${v - 6},${v - 14},0.6)`;
      g.fillRect(rnd() * 64, rnd() * 64, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    for (let i = 0; i < 10; i++) {
      g.fillStyle = 'rgba(90,110,60,0.35)';
      g.beginPath();
      g.arc(rnd() * 64, rnd() * 64, 2 + rnd() * 5, 0, Math.PI * 2);
      g.fill();
    }
  });
}

export function createPropKit(mats: THREE.Material[]): PropKit {
  const tank = new THREE.MeshStandardMaterial({ roughness: 0.55 });
  const barkMap = barkTexture();
  barkMap.repeat.set(2, 3);
  const bark = new THREE.MeshStandardMaterial({ map: barkMap, roughness: 0.95 });
  // Inner crown is darker (self-shadowed); the cards carry the leaf detail.
  const inside = leafTexture(true);
  inside.wrapS = inside.wrapT = THREE.RepeatWrapping;
  inside.repeat.set(4, 2);
  const leaves = new THREE.MeshStandardMaterial({ map: inside, color: 0x9db07c, roughness: 1 });
  const leafCardsMat = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 1, vertexColors: true, color: 0xe2ffb4 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x6d7174, roughness: 0.5, metalness: 0.6 });
  const concrete = new THREE.MeshStandardMaterial({ color: 0x9a978f, roughness: 0.9, flatShading: true });
  const head = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.4 });
  const pools = new THREE.MeshBasicMaterial({
    // (Cooler than the lamps' own tint: their full sodium orange turned the road into a sunset.)
    color: new THREE.Color(0.5, 0.66, 0.95),
    map: glowTexture(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, fog: true,
  });
  const pool = new THREE.PlaneGeometry(11, 11).rotateX(-Math.PI / 2).translate(0, 0.06, 3.2);
  // Double-sided: the tarp, the umbrella and the visors are single sheets.
  const street = new THREE.MeshStandardMaterial({ map: streetAtlas(), roughness: 0.7, side: THREE.DoubleSide });
  // Signal lenses glow by day as well (unlit), whichever the instance tint picks.
  const lenses = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

  const kinds: PropPart[][] = [
    // 0 tank: unit cylinder, base at y = 0.
    [{ geo: new THREE.CylinderGeometry(1, 1, 1, 10).translate(0, 0.5, 0), mat: tank, tinted: true, shadow: true }],
    // 1 merlon: a pointed blade, half extents 1, base at y = 0 (tinted: red sandstone, plaster, marble).
    [{ geo: merlonGeometry(), mat: mats[MAT.oldstone], tinted: true, shadow: true }],
    // 2 tree
    [
      { geo: trunk(), mat: bark, tinted: false, shadow: true },
      { geo: canopy(), mat: leaves, tinted: true, shadow: true },
      { geo: leafCards(), mat: leafCardsMat, tinted: true, shadow: false },
    ],
    // 3 street light
    [
      { geo: lampPost(), mat: metal, tinted: false, shadow: true },
      { geo: lampHead(), mat: head, tinted: true, shadow: false },
      { geo: pool, mat: pools, tinted: true, shadow: false },
    ],
    // 4 electricity pole
    [{ geo: elecPole(), mat: concrete, tinted: false, shadow: true }],
    // 5 awning over a shop
    [{ geo: awning(), mat: new THREE.MeshStandardMaterial({ map: awningTexture(), roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide }), tinted: true, shadow: true }],
    // 6 split-AC outdoor unit
    [{ geo: acUnit(), mat: new THREE.MeshStandardMaterial({ map: acTexture(), roughness: 0.6 }), tinted: false, shadow: false }],
    // 7 chhajja / floor-slab ledge: unit box, x and z centred, base at y = 0
    [{ geo: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), mat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), tinted: true, shadow: false }],
    // 8 shrub: hedges, flower beds, median planting, bushes by the tracks
    [
      { geo: shrubBlob(), mat: leaves, tinted: true, shadow: false, cut: 200 },
      { geo: shrubCards(), mat: leafCardsMat, tinted: true, shadow: false, cut: 120 },
    ],
    // 9 traffic signal: post and head, lit lens (tint (1, .12, .12) red, (.12, 1, 1) green)
    [
      { geo: signalPost(), mat: street, tinted: false, shadow: false, cut: 220 },
      { geo: signalLenses(), mat: lenses, tinted: true, shadow: false, cut: 260 },
    ],
    // 10 bollard
    [{ geo: bollardGeo(), mat: street, tinted: false, shadow: false, cut: 70 }],
    // 11 traffic police booth
    [{ geo: boothGeo(), mat: street, tinted: false, shadow: true, cut: 220 }],
    // 12 chai stall
    [{ geo: stallGeo(), mat: street, tinted: false, shadow: true, cut: 150 }],
    // 13 tree guard
    [{ geo: guardGeo(), mat: new THREE.MeshStandardMaterial({ map: guardTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.4 }), tinted: true, shadow: false, cut: 90 }],
    // 14 rock
    [{ geo: rockGeo(), mat: new THREE.MeshStandardMaterial({ map: rockTexture(), roughness: 0.95, flatShading: true }), tinted: true, shadow: false, cut: 140 }],
  ];
  return { kinds, lamps: [head], pools };
}
