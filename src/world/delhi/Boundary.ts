import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SimBridge } from '../../sim/SimBridge';

/**
 * The edge of the map: a Shahjahanabad-style city wall of red sandstone just
 * outside the map bounds. Battered plinth, coursed ashlar body, a cornice and a
 * crenellated parapet of rounded merlons, with octagonal bastions every couple
 * of hundred metres topped by a domed chhatri whose lamp lights at night. Each
 * side is one long static box collider in the sim, so nothing leaves the map.
 *
 * It runs round the outline of the map together with the maps joined to it across a seam
 * (`rects`: their bounds in this map's coordinates), so there is no wall along a seam: the road
 * carries on into the next map.
 */
const HEIGHT = 13;
const THICK = 5;
/** Gap between the map bounds and the wall's inner face. */
const OUT = 6;
const TOWER_EVERY = 220;
const MERLON_EVERY = 2.6;
/** Merlon chunks further than this from the camera aren't drawn (the wall body still is). */
const MERLON_FAR = 420;

export class Boundary {
  readonly root = new THREE.Group();
  /** Merlons and bastion tops: left out of the car's reflection probe. */
  readonly detail = new THREE.Group();
  private lampMat: THREE.MeshStandardMaterial;

  /** The wall's box colliders, added to the sim by attach. */
  private boxes: { half: [number, number, number]; pos: [number, number, number]; quat: [number, number, number, number] }[] = [];
  /** Statics this wall has in the sim while attached. */
  private statics: number[] = [];

  /** `rects`: the map's bounds and those of the maps it joins (one bounds rect also works). */
  constructor(
    rectsOrBounds: [number, number, number, number][] | [number, number, number, number],
    private sim: SimBridge,
    private hooks: { night: (m: THREE.MeshStandardMaterial, max: number) => void; wet: (m: THREE.MeshStandardMaterial) => void },
  ) {
    this.root.name = 'boundary';
    type Rect = [number, number, number, number];
    const rects = typeof rectsOrBounds[0] === 'number' ? [rectsOrBounds as Rect] : (rectsOrBounds as Rect[]);
    // Wall centre lines: the outline of the rectangles grown by OUT + THICK / 2 (inner face OUT
    // metres outside the bounds).
    const sides = outline(rects.map(([x0, z0, x1, z1]) => [x0 - OUT - THICK / 2, z0 - OUT - THICK / 2, x1 + OUT + THICK / 2, z1 + OUT + THICK / 2]));
    const { stone, dark, trim, marble, lamp: lampMat } = wallMaterials(hooks);
    this.lampMat = lampMat;
    const corners = new Set<string>();

    const body: THREE.BufferGeometry[] = [], plinth: THREE.BufferGeometry[] = [], cornice: THREE.BufferGeometry[] = [];
    const merlons: THREE.Matrix4[] = [], towers: THREE.Matrix4[] = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (const s of sides) {
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1];
      const len = Math.hypot(dx, dz) + THICK;
      const cx = (s.a[0] + s.b[0]) / 2, cz = (s.a[1] + s.b[1]) / 2;
      const yaw = Math.atan2(dx, dz);
      // The wall runs along local z after this rotation.
      const place = (g: THREE.BufferGeometry, y: number) => worldUV(g.rotateY(yaw).translate(cx, y, cz));
      body.push(place(new THREE.BoxGeometry(THICK, HEIGHT, len), HEIGHT / 2 - 2));
      plinth.push(place(new THREE.BoxGeometry(THICK + 2.4, 3.2, len + 2.4), -0.4));
      plinth.push(place(new THREE.BoxGeometry(THICK + 1.2, 1.4, len + 1.2), 1.8));
      cornice.push(place(new THREE.BoxGeometry(THICK + 0.9, 0.55, len + 0.9), HEIGHT - 2.2));
      cornice.push(place(new THREE.BoxGeometry(THICK + 0.4, 0.3, len + 0.4), HEIGHT - 1.75));
      // Merlons along both parapet edges.
      const n = Math.floor(len / MERLON_EVERY);
      const ux = dx / (len - THICK), uz = dz / (len - THICK);
      q.setFromAxisAngle(up, yaw);
      for (let i = 0; i <= n; i++) {
        const t = -len / 2 + 0.8 + i * MERLON_EVERY;
        for (const off of [-THICK / 2 + 0.35, THICK / 2 - 0.35]) {
          const px = cx + ux * t + s.inward[0] * off, pz = cz + uz * t + s.inward[1] * off;
          m4.compose(new THREE.Vector3(px, HEIGHT - 1.6, pz), q, new THREE.Vector3(1, 1, 1));
          merlons.push(m4.clone());
        }
      }
      // Bastions: spaced evenly along the side, one on every corner.
      const sideLen = len - THICK;
      const k = Math.max(1, Math.round(sideLen / TOWER_EVERY));
      for (let i = 0; i <= k; i++) {
        const t = i / k;
        const px = s.a[0] + dx * t, pz = s.a[1] + dz * t;
        if (i === 0 || i === k) {
          const key = `${Math.round(px)},${Math.round(pz)}`;
          if (corners.has(key)) continue;
          corners.add(key);
        }
        m4.compose(new THREE.Vector3(px, 0, pz), q, new THREE.Vector3(1, 1, 1));
        towers.push(m4.clone());
      }
      // One static box per side; tall so nothing can hop it off a ramp.
      this.boxes.push({ half: [THICK / 2 + 1.3, 30, len / 2 + 1.2], pos: [cx, 25, cz], quat: [q.x, q.y, q.z, q.w] });
    }
    const add = (geos: THREE.BufferGeometry[], mat: THREE.Material) => {
      const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
      mesh.castShadow = mesh.receiveShadow = true;
      this.root.add(mesh);
    };
    add(body, stone);
    add(plinth, dark);
    add(cornice, trim);

    // Merlon: a slab with a rounded (kangura) top.
    const merlonGeo = mergeGeometries([
      new THREE.BoxGeometry(0.7, 1.5, 1.7),
      new THREE.CylinderGeometry(0.85, 0.85, 0.7, 8, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).translate(0, 0.75, 0),
    ].map((g) => g.toNonIndexed()));
    // In 150 m chunks, each with its own bounds, so the ones off screen are culled; one mesh
    // round the whole map would draw all ~8000 merlons in every pass. Too small to matter in
    // the shadow map.
    const chunks = new Map<string, THREE.Matrix4[]>();
    const pos = new THREE.Vector3();
    for (const m of merlons) {
      pos.setFromMatrixPosition(m);
      const k = `${Math.floor(pos.x / 150)},${Math.floor(pos.z / 150)}`;
      let l = chunks.get(k);
      if (!l) chunks.set(k, (l = []));
      l.push(m);
    }
    for (const list of chunks.values()) {
      const im = new THREE.InstancedMesh(merlonGeo, stone, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.computeBoundingSphere();
      im.receiveShadow = true;
      this.detail.add(im);
      this.merlonChunks.push(im);
    }
    this.root.add(this.detail);

    // Bastion: octagonal drum with a plinth and cornice, a chhatri (four piers, a marble dome, a finial) and a lamp.
    const R = 7.5, TH = HEIGHT + 2;
    const drum = mergeGeometries([
      worldUV(new THREE.CylinderGeometry(R, R + 0.9, TH, 8).translate(0, TH / 2 - 2, 0)),
    ]);
    const drumBase = new THREE.CylinderGeometry(R + 2, R + 2.4, 3.2, 8).translate(0, -0.4, 0);
    const drumTop = mergeGeometries([
      new THREE.CylinderGeometry(R + 0.6, R + 0.4, 0.6, 8).translate(0, TH - 1.8, 0),
      ...Array.from({ length: 4 }, (_, i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        return new THREE.BoxGeometry(0.5, 3.2, 0.5).translate(Math.sin(a) * 2.2, TH + 0.1, Math.cos(a) * 2.2);
      }),
      new THREE.CylinderGeometry(3.1, 3.1, 0.4, 8).translate(0, TH + 1.9, 0),
    ].map((g) => g.toNonIndexed()));
    const dome = mergeGeometries([
      new THREE.SphereGeometry(2.6, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.15, 1).translate(0, TH + 2.1, 0),
      new THREE.CylinderGeometry(0.05, 0.22, 1.4, 6).translate(0, TH + 5.4, 0),
    ].map((g) => g.toNonIndexed()));
    const lamp = new THREE.BoxGeometry(0.7, 0.9, 0.7).translate(0, TH + 0.3, 0);
    for (const [geo, mat] of [[drum, stone], [drumBase, dark], [drumTop, trim], [dome, marble], [lamp, this.lampMat]] as const) {
      const im = new THREE.InstancedMesh(geo, mat, towers.length);
      towers.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = mat === stone || mat === dark;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      (mat === stone || mat === dark ? this.root : this.detail).add(im);
    }
    // Collider: the octagon of the drum's base (two boxes turned 22.5° and 67.5°), not a square,
    // so a car meets the wall and bastion at open angles it can slide out of, rather than a
    // right-angled pocket it wedges into.
    const apothem = (R + 2) * Math.cos(Math.PI / 8);
    const turn = (a: number): [number, number, number, number] => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
    for (const m of towers) {
      const p = new THREE.Vector3().setFromMatrixPosition(m);
      this.boxes.push({ half: [apothem, 30, apothem], pos: [p.x, 25, p.z], quat: turn(Math.PI / 8) });
      this.boxes.push({ half: [apothem, 30, apothem], pos: [p.x, 25, p.z], quat: turn((3 * Math.PI) / 8) });
    }
  }

  /** Merlon chunks, hidden past MERLON_FAR: there they're a few pixels each, but ~60 triangles apiece. */
  private merlonChunks: THREE.InstancedMesh[] = [];
  private rootPos = new THREE.Vector3();

  /** Hides the far merlon chunks (call once a frame with the camera's position). */
  cull(cam: THREE.Vector3) {
    if (!this.root.visible) return;
    this.root.getWorldPosition(this.rootPos);
    const far2 = MERLON_FAR * MERLON_FAR;
    for (const im of this.merlonChunks) {
      const c = im.boundingSphere!.center;
      const dx = c.x + this.rootPos.x - cam.x, dz = c.z + this.rootPos.z - cam.z;
      im.visible = dx * dx + dz * dz < far2;
    }
  }

  /** Puts the wall's colliders in the sim (call when its map is the one being driven). */
  attach() {
    if (!this.statics.length) this.statics = this.boxes.map((b) => this.sim.addBox(b.half, b.pos, b.quat));
  }

  /** Takes the colliders out again (the car drove into the next map, which has its own wall). */
  detach() {
    for (const id of this.statics) this.sim.removeStatic(id);
    this.statics = [];
  }

  /** Takes the wall out of the scene and the sim for good. */
  dispose() {
    this.detach();
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      else if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.signTex?.dispose();
    this.signMat?.dispose();
  }

  private signTex: THREE.CanvasTexture | null = null;
  private signMat: THREE.MeshStandardMaterial | null = null;

  /**
   * Direction boards where a road runs into the wall: the green signs of Indian highways,
   * fixed to the wall's face, saying which way the road into the next map is (and, at a wall
   * with another part of Delhi beyond it, that fast travel goes there). `at`: where the road
   * meets the map's edge; `n`: the way into the map (unit, x–z).
   */
  addSigns(list: readonly WallSign[]) {
    if (!list.length) return;
    // One texture for all the boards (a cell per different text), one material, one mesh.
    const keys = [...new Set(list.map(signKey))];
    const COLS = 4, CW = 512, CH = 192;
    const rows = Math.ceil(keys.length / COLS);
    const c = document.createElement('canvas');
    c.width = CW * Math.min(COLS, keys.length);
    c.height = CH * rows;
    const g = c.getContext('2d')!;
    const cell = new Map<string, [number, number]>();
    keys.forEach((k, i) => {
      const x = (i % COLS) * CW, y = Math.floor(i / COLS) * CH;
      cell.set(k, [x, y]);
      drawSign(g, x, y, CW, CH, list.find((s) => signKey(s) === k)!);
    });
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.signTex = tex;
    // Retro-reflective: lit a little at night (the emissive map is the board itself).
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, roughness: 0.55, metalness: 0.1 });
    this.hooks.night(mat, 0.55);
    this.signMat = mat;
    const W = 8, H = 3, faces: THREE.BufferGeometry[] = [], backs: THREE.BufferGeometry[] = [];
    for (const s of list) {
      const [ux, vy] = cell.get(signKey(s))!;
      const plane = new THREE.PlaneGeometry(W, H);
      // The cell's part of the texture (v runs up the canvas from the bottom).
      const uv = plane.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, (ux + uv.getX(i) * CW) / c.width, 1 - (vy + (1 - uv.getY(i)) * CH) / c.height);
      }
      // Faces the way into the map, just off the wall's inner face.
      const yaw = Math.atan2(s.n[0], s.n[1]);
      const off = OUT - 0.75;
      if (s.stand) {
        // On its own two posts beside a road, half the size.
        const K = 0.62, tx = s.n[1], tz = -s.n[0], Y = 3.2;
        faces.push(plane.scale(K, K, K).rotateY(yaw).translate(s.at[0], Y, s.at[1]));
        backs.push(new THREE.BoxGeometry(W * K + 0.15, H * K + 0.15, 0.1).rotateY(yaw).translate(s.at[0] - s.n[0] * 0.07, Y, s.at[1] - s.n[1] * 0.07));
        for (const side of [-1, 1]) backs.push(new THREE.BoxGeometry(0.12, Y, 0.12).rotateY(yaw).translate(s.at[0] - s.n[0] * 0.18 + tx * side * 1.7, Y / 2, s.at[1] - s.n[1] * 0.18 + tz * side * 1.7));
        continue;
      }
      if (s.bar) {
        // A red-and-white barrier across the deck, in front of the wall's collider.
        const bx = s.at[0] - s.n[0] * (off - 0.5), bz = s.at[1] - s.n[1] * (off - 0.5);
        faces.push(plane.scale(s.bar / W, 1 / H, 1).rotateY(yaw).translate(bx, s.y!, bz));
        backs.push(new THREE.BoxGeometry(s.bar, 1.02, 0.25).rotateY(yaw).translate(bx - s.n[0] * 0.14, s.y!, bz - s.n[1] * 0.14));
        continue;
      }
      const px = s.at[0] - s.n[0] * off, pz = s.at[1] - s.n[1] * off, y = s.y ?? 4.3;
      faces.push(plane.rotateY(yaw).translate(px, y, pz));
      backs.push(new THREE.BoxGeometry(W + 0.3, H + 0.3, 0.18).rotateY(yaw).translate(px - s.n[0] * 0.1, y, pz - s.n[1] * 0.1));
      // Two brackets into the wall.
      for (const side of [-1, 1]) {
        const tx = s.n[1], tz = -s.n[0];
        backs.push(new THREE.BoxGeometry(0.25, 0.25, 0.9).rotateY(yaw).translate(px + tx * side * 2.8 - s.n[0] * 0.5, y, pz + tz * side * 2.8 - s.n[1] * 0.5));
      }
    }
    const face = new THREE.Mesh(mergeGeometries(faces), mat);
    face.receiveShadow = true;
    face.name = 'wall-signs';
    const back = new THREE.Mesh(mergeGeometries(backs.map((b) => b.toNonIndexed())), wallMaterials(this.hooks).trim);
    back.castShadow = back.receiveShadow = true;
    this.root.add(face, back);
  }
}

/** A direction board on the wall (see Boundary.addSigns). */
export interface WallSign {
  at: [number, number];
  n: [number, number];
  /** Big line: a place, with an arrow −1 left, 1 right, 0 none (as the driver facing it sees it). */
  title: string;
  arrow: -1 | 0 | 1;
  /** Small lines under it. */
  lines: string[];
  /** Height of the board's middle on the wall (4.3 m if not said). */
  y?: number;
  /** On posts beside a road instead of on the wall. */
  stand?: boolean;
  /** Amber and red, for a road that leads nowhere. */
  warn?: boolean;
  /** Not a board but a striped barrier this wide (m), centred at height `y`. */
  bar?: number;
}

const signKey = (s: WallSign) => (s.bar ? 'bar' : '') + (s.warn ? 'warn' : '') + `${s.arrow}|${s.title}|${s.lines.join('|')}`;

/** A green highway direction board: white rule, a big arrow, the place and the smaller lines. */
function drawSign(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, s: WallSign) {
  g.save();
  g.translate(x, y);
  if (s.bar) {
    g.beginPath();
    g.rect(0, 0, w, h);
    g.clip();
    g.fillStyle = '#f1efe8';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#c4161c';
    for (let i = -2; i < 9; i += 2) {
      g.beginPath();
      g.moveTo(i * 64, h);
      g.lineTo(i * 64 + 64, h);
      g.lineTo(i * 64 + 128, 0);
      g.lineTo(i * 64 + 64, 0);
      g.fill();
    }
    g.restore();
    return;
  }
  const ink = s.warn ? '#1c1a16' : '#f4f7f2';
  g.fillStyle = s.warn ? '#f6b41a' : '#0d6b3c';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = s.warn ? '#c4161c' : ink;
  g.lineWidth = 6;
  g.beginPath();
  g.roundRect(10, 10, w - 20, h - 20, 12);
  g.stroke();
  const ax = s.arrow < 0 ? 66 : w - 66, ay = h / 2;
  const left = s.arrow < 0 ? 128 : 34, right = s.arrow > 0 ? w - 128 : w - 34;
  if (s.arrow) {
    // A broad arrow pointing left or right.
    g.save();
    g.translate(ax, ay);
    g.scale(s.arrow, 1);
    g.fillStyle = ink;
    g.beginPath();
    g.moveTo(42, 0);
    g.lineTo(4, -38);
    g.lineTo(4, -15);
    g.lineTo(-40, -15);
    g.lineTo(-40, 15);
    g.lineTo(4, 15);
    g.lineTo(4, 38);
    g.closePath();
    g.fill();
    g.restore();
  }
  g.fillStyle = ink;
  g.textBaseline = 'middle';
  g.textAlign = s.arrow < 0 ? 'left' : s.arrow > 0 ? 'right' : 'center';
  const tx = s.arrow < 0 ? left : s.arrow > 0 ? right : w / 2;
  const n = s.lines.length;
  const top = n ? h / 2 - 16 - n * 13 : h / 2;
  let size = 52;
  g.font = `800 ${size}px system-ui, 'Segoe UI', sans-serif`;
  while (g.measureText(s.title).width > right - left && size > 26) g.font = `800 ${(size -= 2)}px system-ui, 'Segoe UI', sans-serif`;
  g.fillText(s.title, tx, top);
  s.lines.forEach((l, i) => {
    let fs = 28;
    g.font = `600 ${fs}px system-ui, 'Segoe UI', sans-serif`;
    while (g.measureText(l).width > right - left && fs > 16) g.font = `600 ${(fs -= 1)}px system-ui, 'Segoe UI', sans-serif`;
    g.fillStyle = i === 0 || s.warn ? ink : '#ffd84a';
    g.fillText(l, tx, top + 44 + i * 32);
  });
  g.restore();
}

/** The wall's materials, made once (a new material is a new shader to compile). */
let mats: { stone: THREE.MeshStandardMaterial; dark: THREE.MeshStandardMaterial; trim: THREE.MeshStandardMaterial; marble: THREE.MeshStandardMaterial; lamp: THREE.MeshStandardMaterial } | null = null;
function wallMaterials(hooks: { night: (m: THREE.MeshStandardMaterial, max: number) => void; wet: (m: THREE.MeshStandardMaterial) => void }) {
  if (mats) return mats;
  const stone = new THREE.MeshStandardMaterial({ map: ashlar(), roughness: 0.88, metalness: 0, color: 0xffffff });
  const dark = new THREE.MeshStandardMaterial({ map: ashlar(true), roughness: 0.92, color: 0xc9b8a8 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xd9b48c, roughness: 0.75 });
  const marble = new THREE.MeshStandardMaterial({ color: 0xece6da, roughness: 0.5 });
  hooks.wet(stone);
  hooks.wet(dark);
  const lamp = new THREE.MeshStandardMaterial({ color: 0x3a2a10, emissive: 0xffb456, emissiveIntensity: 0 });
  hooks.night(lamp, 6);
  return (mats = { stone, dark, trim, marble, lamp });
}

/**
 * The outline of a union of axis-aligned rectangles [x0, z0, x1, z1], as straight sides with the
 * direction to the inside. Rectangles that overlap or touch merge (a seam leaves no side).
 */
export function outline(rects: [number, number, number, number][]) {
  const xs = [...new Set(rects.flatMap((r) => [r[0], r[2]]))].sort((a, b) => a - b);
  const zs = [...new Set(rects.flatMap((r) => [r[1], r[3]]))].sort((a, b) => a - b);
  const filled = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= zs.length - 1) return false;
    const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2;
    return rects.some((r) => cx > r[0] && cx < r[2] && cz > r[1] && cz < r[3]);
  };
  const sides: { a: [number, number]; b: [number, number]; inward: [number, number] }[] = [];
  // Vertical sides (constant x), merged along z while the inside stays on the same hand.
  for (let i = 0; i < xs.length; i++) {
    let run: { j0: number; j1: number; dir: number } | null = null;
    const flush = () => {
      if (run) sides.push({ a: [xs[i], zs[run.j0]], b: [xs[i], zs[run.j1]], inward: [run.dir, 0] });
      run = null;
    };
    for (let j = 0; j < zs.length - 1; j++) {
      const l = filled(i - 1, j), r = filled(i, j);
      const dir = l === r ? 0 : r ? 1 : -1;
      if (run && run.dir === dir) run.j1 = j + 1;
      else {
        flush();
        if (dir) run = { j0: j, j1: j + 1, dir };
      }
    }
    flush();
  }
  for (let j = 0; j < zs.length; j++) {
    let run: { i0: number; i1: number; dir: number } | null = null;
    const flush = () => {
      if (run) sides.push({ a: [xs[run.i0], zs[j]], b: [xs[run.i1], zs[j]], inward: [0, run.dir] });
      run = null;
    };
    for (let i = 0; i < xs.length - 1; i++) {
      const d = filled(i, j - 1), u = filled(i, j);
      const dir = d === u ? 0 : u ? 1 : -1;
      if (run && run.dir === dir) run.i1 = i + 1;
      else {
        flush();
        if (dir) run = { i0: i, i1: i + 1, dir };
      }
    }
    flush();
  }
  return sides;
}

/** Replaces a geometry's UVs with world-space ones (4 m per texture tile) so long walls are not stretched. */
function worldUV(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const u = ay > 0.7 ? x : ax > az ? z : x;
    const v = ay > 0.7 ? z : y;
    uv[i * 2] = u / 4;
    uv[i * 2 + 1] = v / 4;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Red sandstone ashlar: staggered courses with mortar joints and weathering, 4 m per tile. */
function ashlar(dirty = false) {
  const n = 512, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  g.fillStyle = dirty ? '#6e3c2c' : '#9a4a34';
  g.fillRect(0, 0, n, n);
  let seed = dirty ? 7 : 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rows = 8, rh = n / rows;
  for (let r = 0; r < rows; r++) {
    const bw = n / (r % 2 ? 3 : 4);
    for (let x = (r % 2) * -bw / 2; x < n; x += bw) {
      const l = 30 + rnd() * 14, s = 42 + rnd() * 16, hue = 10 + rnd() * 8;
      g.fillStyle = `hsl(${hue} ${s}% ${dirty ? l - 10 : l}%)`;
      g.fillRect(x + 2, r * rh + 2, bw - 4, rh - 4);
      // Tooling marks and a darker lower edge on each block.
      g.fillStyle = 'rgba(0,0,0,0.12)';
      g.fillRect(x + 2, r * rh + rh - 9, bw - 4, 7);
      g.fillStyle = 'rgba(255,220,190,0.06)';
      g.fillRect(x + 2, r * rh + 2, bw - 4, 5);
    }
  }
  // Mortar
  g.strokeStyle = 'rgba(214,180,150,0.55)';
  g.lineWidth = 2;
  for (let r = 0; r <= rows; r++) {
    g.beginPath();
    g.moveTo(0, r * rh);
    g.lineTo(n, r * rh);
    g.stroke();
  }
  // Rain streaks and grime from the cornice down.
  for (let i = 0; i < 140; i++) {
    const x = rnd() * n, len = 40 + rnd() * 220;
    const grd = g.createLinearGradient(0, 0, 0, len);
    grd.addColorStop(0, `rgba(20,10,8,${0.12 + rnd() * 0.12})`);
    grd.addColorStop(1, 'rgba(20,10,8,0)');
    g.fillStyle = grd;
    g.fillRect(x, 0, 2 + rnd() * 5, len);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
