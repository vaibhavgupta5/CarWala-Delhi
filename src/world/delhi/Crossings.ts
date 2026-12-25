import * as THREE from 'three/webgpu';
import type { SimBridge } from '../../sim/SimBridge';
import { PAST_BOOM, type RoadGate, type Traffic } from '../../city/Traffic';
import type { Edge, RoadGraph } from './RoadGraph';
import { NOTICE, type Line, type Rail } from './Rail';

/**
 * Railway level crossings, and the parts they share with the toll plazas (Toll.ts): one picture
 * atlas and material for everything, a builder that merges a whole site into one mesh, the booms and
 * the lamps. A site is one still mesh, its booms (instanced) and its lamps: three draws when one is
 * near, none anywhere else.
 */

// ---- The picture atlas ----

const SIZE = 1024;
type Cell = [x: number, y: number, w: number, h: number];
const swatch = (i: number): Cell => [(i % 16) * 32, Math.floor(i / 16) * 32, 32, 32];
/** Where each picture is in the atlas (px). */
export const CELL = {
  white: swatch(0), cream: swatch(1), red: swatch(2), yellow: swatch(3), black: swatch(4), steel: swatch(5), concrete: swatch(6), dark: swatch(7),
  glass: swatch(8), green: swatch(9), blue: swatch(10), roof: swatch(11), brick: swatch(12), paint: swatch(13), kerb: swatch(14), lit: swatch(15),
  boom: [0, 64, 512, 32], hazard: [0, 96, 256, 64], post: [256, 96, 256, 64], discRed: [512, 0, 64, 64], discGreen: [576, 0, 64, 64], discOff: [640, 0, 64, 64],
  arrow: [704, 0, 64, 64], cross: [768, 0, 64, 64], arrowOff: [832, 0, 64, 64], limit: [896, 0, 128, 128], deck: [512, 64, 192, 128], stop: [704, 64, 128, 128],
  gate: [0, 192, 512, 192], buck: [512, 192, 512, 64], warn: [512, 256, 192, 176], cabin: [704, 256, 320, 64], window: [704, 320, 96, 112], door: [800, 320, 64, 112],
  rates: [0, 384, 320, 384], tag: [320, 432, 512, 96], ahead: [320, 528, 320, 160], booth: [864, 320, 128, 112],
  plaza0: [0, 768, 1024, 96], plaza1: [0, 864, 1024, 96],
} satisfies Record<string, Cell>;
const DEVA = "'Noto Sans Devanagari','Mangal','Lohit Devanagari','Nirmala UI',sans-serif";
const LATIN = "'Arial Narrow','Roboto Condensed',Arial,sans-serif";

/** Names over the toll plazas, in the order of TOLLS (Toll.ts). */
export const PLAZA_NAMES: [string, string][] = [['रजोकरी टोल प्लाज़ा', 'RAJOKRI TOLL PLAZA'], ['बिजवासन टोल प्लाज़ा', 'BIJWASAN TOLL PLAZA']];
/** Rate list: what it is in Hindi and English, and the fee (₹). */
export const RATES: [string, string, number][] = [['कार / जीप', 'Car / Jeep', 65], ['हल्का वाहन', 'LCV', 105], ['बस / ट्रक', 'Bus / Truck', 220], ['दोपहिया', 'Two-wheeler', 0]];

function paintAtlas() {
  const make = () => {
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    return c.getContext('2d', { willReadFrequently: true })!;
  };
  /** The picture, and what of it glows after dark. */
  const g = make(), e = make();
  e.fillStyle = '#000';
  e.fillRect(0, 0, SIZE, SIZE);
  const fill = (c: Cell, colour: string, k = g) => {
    k.fillStyle = colour;
    k.fillRect(...c);
  };
  /** A line of text centred in a box, shrunk to fit it. */
  const text = (s: string, x: number, y: number, w: number, size: number, colour: string, font = LATIN, k = g) => {
    k.fillStyle = colour;
    k.textAlign = 'center';
    k.textBaseline = 'middle';
    k.font = `bold ${size}px ${font}`;
    const wide = k.measureText(s).width;
    if (wide > w) k.font = `bold ${Math.max(8, Math.floor((size * w) / wide))}px ${font}`;
    k.fillText(s, x, y);
  };
  const plain: [Cell, string][] = [
    [CELL.white, '#e4e2dc'], [CELL.cream, '#d9c99a'], [CELL.red, '#b3201c'], [CELL.yellow, '#e3ad12'], [CELL.black, '#1b1b1c'], [CELL.steel, '#8e9499'], [CELL.concrete, '#a19d94'], [CELL.dark, '#3a3c3e'],
    [CELL.glass, '#1f2b33'], [CELL.green, '#0b5a33'], [CELL.blue, '#1d4f86'], [CELL.roof, '#c6ccd1'], [CELL.brick, '#8a4a35'], [CELL.paint, '#d8d6cf'], [CELL.kerb, '#c9c5ba'], [CELL.lit, '#f4f1e4'],
  ];
  for (const [c, colour] of plain) fill(c, colour);
  fill(CELL.lit, '#fff2d0', e);
  // The boom: red and white bands, a little faded.
  for (let i = 0; i < 16; i++) fill([i * 32, 64, 32, 32], i % 2 ? '#e8e5de' : '#c0211c');
  // Yellow and black noses, black and white posts.
  g.save();
  g.beginPath();
  g.rect(...CELL.hazard);
  g.clip();
  fill(CELL.hazard, '#e9b312');
  g.fillStyle = '#19191a';
  for (let x = -64; x < 256; x += 64) {
    g.beginPath();
    g.moveTo(x, 160);
    g.lineTo(x + 32, 160);
    g.lineTo(x + 96, 96);
    g.lineTo(x + 64, 96);
    g.fill();
  }
  g.restore();
  for (let i = 0; i < 4; i++) fill([256 + i * 64, 96, 64, 64], i % 2 ? '#e4e2dc' : '#1b1b1c');
  // Lamps: lit and unlit lenses, lane arrow and cross.
  const lens = (c: Cell, inner: string, outer: string) => {
    fill(c, '#101112');
    const r = g.createRadialGradient(c[0] + 32, c[1] + 32, 2, c[0] + 32, c[1] + 32, 28);
    r.addColorStop(0, inner);
    r.addColorStop(1, outer);
    g.fillStyle = r;
    g.beginPath();
    g.arc(c[0] + 32, c[1] + 32, 28, 0, 7);
    g.fill();
  };
  lens(CELL.discRed, '#ff8a70', '#ff1d10');
  lens(CELL.discGreen, '#a8ffc0', '#12d65a');
  lens(CELL.discOff, '#4a1512', '#2a0c0b');
  const lane = (c: Cell, colour: string, draw: (x: number, y: number) => void) => {
    fill(c, '#0c0d0e');
    g.strokeStyle = colour;
    g.lineWidth = 9;
    g.lineCap = 'round';
    g.beginPath();
    draw(c[0], c[1]);
    g.stroke();
  };
  const arrow = (x: number, y: number) => {
    g.moveTo(x + 32, y + 10);
    g.lineTo(x + 32, y + 52);
    g.moveTo(x + 14, y + 35);
    g.lineTo(x + 32, y + 53);
    g.lineTo(x + 50, y + 35);
  };
  lane(CELL.arrow, '#2dff7a', arrow);
  lane(CELL.arrowOff, '#1a2a20', arrow);
  lane(CELL.cross, '#ff2a1c', (x, y) => {
    g.moveTo(x + 14, y + 14);
    g.lineTo(x + 50, y + 50);
    g.moveTo(x + 50, y + 14);
    g.lineTo(x + 14, y + 50);
  });
  // Speed limit, 40.
  const disc = (cx: number, cy: number, r: number, colour: string) => {
    g.fillStyle = colour;
    g.beginPath();
    g.arc(cx, cy, r, 0, 7);
    g.fill();
  };
  fill(CELL.limit, '#8e9499');
  disc(960, 64, 62, '#e9e7e1');
  disc(960, 64, 58, '#c0211c');
  disc(960, 64, 44, '#eceae4');
  text('40', 960, 68, 76, 58, '#151515');
  // Between the rails: worn concrete slabs in a steel frame.
  fill(CELL.deck, '#77736b');
  for (let i = 0; i < 700; i++) {
    g.fillStyle = `rgba(${i % 2 ? '40,38,35' : '170,165,155'},${0.05 + (i % 7) * 0.015})`;
    g.fillRect(512 + ((i * 97) % 186), 64 + ((i * 53) % 122), 2 + (i % 5) * 2, 1 + (i % 4));
  }
  g.fillStyle = '#4a4742';
  for (let i = 0; i <= 3; i++) g.fillRect(512 + Math.min(190, i * 64), 64, 2, 128);
  g.fillRect(512, 64, 192, 2);
  g.fillRect(512, 190, 192, 2);
  // STOP, for the boom's middle.
  disc(768, 128, 62, '#e9e7e1');
  disc(768, 128, 57, '#c0211c');
  text('रुकिए', 768, 108, 96, 34, '#fff', DEVA);
  text('STOP', 768, 146, 92, 34, '#fff');
  // The crossing's board.
  fill(CELL.gate, '#e9b71a');
  g.strokeStyle = '#1a1a1a';
  g.lineWidth = 6;
  g.strokeRect(7, 199, 498, 178);
  text('समपार फाटक', 256, 236, 470, 56, '#141414', DEVA);
  text('RAILWAY LEVEL CROSSING', 256, 288, 470, 44, '#141414');
  text('फाटक बंद हो तो रुकिए · Stop when the gate is shut', 256, 342, 470, 28, '#8f1512', DEVA);
  // Crossbuck arm.
  fill(CELL.buck, '#e9e7e1');
  g.strokeStyle = '#b3201c';
  g.lineWidth = 7;
  g.strokeRect(516, 196, 504, 56);
  text('रेलवे फाटक  RAILWAY GATE', 768, 226, 470, 34, '#141414', DEVA);
  // "Guarded level crossing ahead": a gate in a red triangle.
  fill(CELL.warn, '#8e9499');
  const tri = (m: number, colour: string) => {
    g.fillStyle = colour;
    g.beginPath();
    g.moveTo(608, 258 + m * 1.9);
    g.lineTo(701 - m * 1.5, 430 - m);
    g.lineTo(515 + m * 1.5, 430 - m);
    g.fill();
  };
  tri(0, '#e9e7e1');
  tri(3, '#c0211c');
  tri(17, '#eceae4');
  g.fillStyle = '#151515';
  for (let i = 0; i < 5; i++) g.fillRect(573 + i * 16, 352, 6, 48);
  g.fillRect(568, 360, 80, 6);
  g.fillRect(568, 384, 80, 6);
  // The gatekeeper's cabin: its board, a barred window, the door.
  fill(CELL.cabin, '#e9e7e1');
  text('फाटक सं. 14  GATE No. 14', 864, 288, 300, 36, '#7d1512', DEVA);
  fill(CELL.window, '#5b4a36');
  g.fillStyle = '#26333b';
  g.fillRect(711, 328, 82, 96);
  fill([711, 328, 82, 96], '#ffce7a', e);
  for (const k of [g, e]) {
    k.fillStyle = k === g ? '#5b4a36' : '#000';
    for (let i = 1; i < 5; i++) k.fillRect(711 + i * 16, 328, 3, 96);
    k.fillRect(711, 374, 82, 4);
  }
  fill(CELL.door, '#35556b');
  g.strokeStyle = '#24394a';
  g.lineWidth = 3;
  g.strokeRect(808, 330, 48, 42);
  g.strokeRect(808, 380, 48, 46);
  // A toll booth's glass with the light on inside.
  fill(CELL.booth, '#c6ccd1');
  g.fillStyle = '#2b3b45';
  g.fillRect(872, 332, 112, 62);
  fill([872, 332, 112, 62], '#ffe6ae', e);
  for (const k of [g, e]) {
    k.fillStyle = k === g ? '#c6ccd1' : '#000';
    k.fillRect(926, 332, 5, 62);
  }
  // Toll: rate list, lane board, the sign on the way in, the names over the canopy.
  // (Lit from the front after dark.)
  const written = (c: Cell, colour: string, draw: () => void) => {
    fill(c, colour);
    draw();
    g.strokeStyle = '#e9e7e1';
    g.lineWidth = 4;
    g.strokeRect(c[0] + 6, c[1] + 6, c[2] - 12, c[3] - 12);
    e.globalAlpha = 0.55;
    e.drawImage(g.canvas, ...c, ...c);
    e.globalAlpha = 1;
  };
  written(CELL.rates, '#0b5a33', () => {
    text('टोल दरें', 160, 418, 280, 40, '#fff', DEVA);
    text('TOLL RATES (₹)', 160, 456, 280, 34, '#ffd84a');
    RATES.forEach(([hi, en, fee], i) => {
      const y = 508 + i * 64;
      text(hi, 104, y - 13, 160, 26, '#fff', DEVA);
      text(en, 104, y + 15, 160, 24, '#cfe6d8');
      text(fee ? String(fee) : 'FREE', 254, y, 100, fee ? 44 : 32, '#ffd84a');
      g.fillStyle = '#3d8560';
      g.fillRect(20, y + 32, 280, 2);
    });
  });
  written(CELL.tag, '#e8e6df', () => {
    text('GASTag', 440, 482, 210, 64, '#5a2482');
    text('केवल  ONLY', 700, 480, 220, 46, '#151515', DEVA);
  });
  written(CELL.ahead, '#0b5a33', () => {
    text('टोल प्लाज़ा', 480, 566, 290, 46, '#fff', DEVA);
    text('TOLL PLAZA', 480, 612, 290, 44, '#fff');
    text('GASTag · 40 km/h', 480, 656, 290, 32, '#ffd84a');
  });
  PLAZA_NAMES.forEach(([hi, en], i) => {
    const c = i ? CELL.plaza1 : CELL.plaza0, y = c[1] + 50;
    written(c, '#123f78', () => {
      text(hi, 238, y, 410, 60, '#fff', DEVA);
      text(en, 733, y, 510, 60, '#fff');
    });
  });
  return [g, e].map((k) => {
    const t = new THREE.CanvasTexture(k.canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  });
}

// ---- Building a site ----

/** Which picture each face of a box shows: one for all, or by side (z: front and back, x: left and right). */
type Faces = Cell | { all: Cell; front?: Cell; back?: Cell; x?: Cell; top?: Cell };

/**
 * Collects the parts of one place into a single geometry. Parts are given in a frame set by `frame`:
 * z along the road, x to the left of it.
 */
export class Build {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  private fx = 0;
  private fy = 0;
  private fz = 0;
  private s = 0;
  private c = 1;
  yaw = 0;

  /** `ox`, `oz`: the site's middle, which the mesh sits at. */
  constructor(readonly ox: number, readonly oz: number) {}

  frame(x: number, y: number, z: number, yaw: number) {
    this.fx = x;
    this.fy = y;
    this.fz = z;
    this.yaw = yaw;
    this.s = Math.sin(yaw);
    this.c = Math.cos(yaw);
    return this;
  }

  /** A point of the frame in the world. */
  at(x: number, z: number): [number, number] {
    return [this.fx + x * this.c + z * this.s, this.fz - x * this.s + z * this.c];
  }

  /** Four corners (anticlockwise seen from the front; the first is the picture's bottom left). */
  quad(p: [number, number, number][], cell: Cell) {
    const b = this.pos.length / 3;
    const [a, q, , d] = p;
    const ux = q[0] - a[0], uy = q[1] - a[1], uz = q[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const solid = cell[2] === 32 && cell[3] === 32, inset = solid ? 12 : 1.5;
    p.forEach(([x, y, z], i) => {
      this.pos.push(this.fx + x * this.c + z * this.s - this.ox, this.fy + y, this.fz - x * this.s + z * this.c - this.oz);
      this.nrm.push(nx * this.c + nz * this.s, ny, -nx * this.s + nz * this.c);
      const u = i === 1 || i === 2 ? cell[0] + cell[2] - inset : cell[0] + inset, v = i > 1 ? cell[1] + inset : cell[1] + cell[3] - inset;
      this.uv.push(u / SIZE, 1 - v / SIZE);
    });
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }

  /** A box by its middle and size. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, faces: Faces) {
    const f = Array.isArray(faces) ? { all: faces } : faces, x0 = x - w / 2, x1 = x + w / 2, y0 = y - h / 2, y1 = y + h / 2, z0 = z - d / 2, z1 = z + d / 2;
    const all = f.all as Cell;
    this.quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], f.front ?? all);
    this.quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], f.back ?? all);
    this.quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], f.x ?? all);
    this.quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], f.x ?? all);
    this.quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], f.top ?? all);
    if (y0 > 1.8) this.quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], all);
  }

  /** A flat board facing back along the road (towards whoever is coming), its other side grey. */
  board(x: number, y: number, z: number, w: number, h: number, cell: Cell) {
    this.quad([[x + w / 2, y - h / 2, z], [x - w / 2, y - h / 2, z], [x - w / 2, y + h / 2, z], [x + w / 2, y + h / 2, z]], cell);
    this.quad([[x - w / 2, y - h / 2, z + 0.04], [x + w / 2, y - h / 2, z + 0.04], [x + w / 2, y + h / 2, z + 0.04], [x - w / 2, y + h / 2, z + 0.04]], CELL.steel);
  }

  /** Paint on the road. */
  paint(x: number, z: number, w: number, d: number, cell: Cell, y = 0.045) {
    this.quad([[x + w / 2, y, z - d / 2], [x - w / 2, y, z - d / 2], [x - w / 2, y, z + d / 2], [x + w / 2, y, z + d / 2]], cell);
  }

  mesh(mat: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    const m = new THREE.Mesh(g, mat);
    m.position.set(this.ox, 0, this.oz);
    return m;
  }
}

/** One boom: where its pivot is, which way it lies, and how it stands now. */
export interface Boom {
  x: number;
  y: number;
  z: number;
  /** Yaw of the boom's own length (from the pivot to its tip). */
  yaw: number;
  len: number;
  /** Raised by (rad: 0 across the road), swung aside by (rad). */
  up: number;
  swing: number;
  /** Snapped off, seconds ago (−1: whole): it tumbles away. */
  broke: number;
  vx: number;
  vz: number;
}

/** A place with booms and lamps: a level crossing or a toll plaza. */
export class Site {
  readonly root = new THREE.Group();
  readonly booms: Boom[] = [];
  /** Lamps: a quad each in `lights`. */
  private lamps: { cell: Cell }[] = [];
  private lit: Build;
  private arms: THREE.InstancedMesh | null = null;
  private lights: THREE.Mesh | null = null;
  private dirty = true;

  constructor(readonly kit: GateKit, readonly x: number, readonly z: number, readonly build = new Build(x, z)) {
    this.lit = new Build(x, z);
    this.root.visible = false;
  }

  /** A lamp facing back along the build's road (`turn`: the other way); returns its number. */
  lamp(b: Build, x: number, y: number, z: number, size: number, cell: Cell, turn = false) {
    const [wx, wz] = b.at(x, z), r = size / 2;
    this.lit.frame(wx, y, wz, b.yaw + (turn ? Math.PI : 0));
    this.lit.quad([[r, -r, 0], [-r, -r, 0], [-r, r, 0], [r, r, 0]], cell);
    return this.lamps.push({ cell }) - 1;
  }

  setLamp(i: number, cell: Cell) {
    if (this.lamps[i].cell === cell) return;
    this.lamps[i].cell = cell;
    const uv = this.lights!.geometry.getAttribute('uv') as THREE.BufferAttribute, x0 = (cell[0] + 1.5) / SIZE, x1 = (cell[0] + cell[2] - 1.5) / SIZE, y0 = 1 - (cell[1] + cell[3] - 1.5) / SIZE, y1 = 1 - (cell[1] + 1.5) / SIZE;
    uv.setXY(i * 4, x0, y0);
    uv.setXY(i * 4 + 1, x1, y0);
    uv.setXY(i * 4 + 2, x1, y1);
    uv.setXY(i * 4 + 3, x0, y1);
    uv.needsUpdate = true;
  }

  /** Everything is in: make the meshes. */
  finish(arm: THREE.BufferGeometry) {
    const still = this.build.mesh(this.kit.mat);
    still.castShadow = still.receiveShadow = true;
    this.root.add(still);
    if (this.lamps.length) this.root.add((this.lights = this.lit.mesh(this.kit.glow)));
    if (this.booms.length) {
      this.arms = new THREE.InstancedMesh(arm, this.kit.mat, this.booms.length);
      this.arms.castShadow = true;
      this.arms.position.set(this.x, 0, this.z);
      this.place();
      this.arms.computeBoundingSphere();
      this.arms.boundingSphere!.radius += 14;
      this.root.add(this.arms);
    }
  }

  /** A boom moved. */
  touch() {
    this.dirty = true;
  }

  /** Sends the booms' places to the graphics card if any moved. */
  place() {
    if (!this.dirty || !this.arms) return;
    this.dirty = false;
    const { m, q, q2, p, s } = this.kit;
    this.booms.forEach((b, i) => {
      let h = b.y, x = b.x - this.x, z = b.z - this.z;
      q.setFromAxisAngle(Y, b.yaw + b.swing);
      q.multiply(q2.setFromAxisAngle(Z, b.up));
      if (b.broke >= 0) {
        // Knocked off: up and over, then flat on the road.
        const t = b.broke, air = Math.min(t, 0.9);
        h = Math.max(0.12, b.y + 2.6 * air - 4.9 * air * air);
        x += b.vx * air;
        z += b.vz * air;
        q.multiply(q2.setFromAxisAngle(X, air * 7));
      }
      m.compose(p.set(x, h, z), q, s.set(b.len, 1, 1));
      this.arms!.setMatrixAt(i, m);
    });
    this.arms.instanceMatrix.needsUpdate = true;
  }
}

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

/** What all sites share: materials and the two kinds of boom. */
export class GateKit {
  readonly mat: THREE.MeshStandardMaterial;
  readonly glow: THREE.MeshBasicMaterial;
  readonly m = new THREE.Matrix4();
  readonly q = new THREE.Quaternion();
  readonly q2 = new THREE.Quaternion();
  readonly p = new THREE.Vector3();
  readonly s = new THREE.Vector3();

  constructor(night: (m: THREE.MeshStandardMaterial, max: number) => void) {
    const [map, lit] = paintAtlas();
    // (The offset keeps the paint and the concrete apron over the asphalt, which has one of its own.)
    this.mat = new THREE.MeshStandardMaterial({ map, roughness: 0.62, metalness: 0.05, emissive: 0xffffff, emissiveMap: lit, emissiveIntensity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -10 });
    night(this.mat, 1.1);
    this.glow = new THREE.MeshBasicMaterial({ map });
    this.glow.color.setScalar(1.9);
  }

  /** A boom one metre long (stretched to length): bands, counterweight and, at a crossing, the hanging fringe and STOP disc. */
  arm(fringe: boolean) {
    const b = new Build(0, 0), t = fringe ? 0.11 : 0.09;
    b.box(0.5, 0, 0, 1, t, t * 0.8, { all: CELL.red, front: CELL.boom, back: CELL.boom, top: CELL.boom });
    b.box(-0.05, 0, 0, 0.1, t, t, CELL.steel);
    if (fringe) {
      b.box(-0.085, -0.06, 0, 0.05, 0.42, 0.34, CELL.dark);
      for (let i = 0; i < 26; i++) b.box(0.05 + i * 0.036, -0.33, 0, 0.0028, 0.56, 0.02, i % 2 ? CELL.white : CELL.red);
      b.box(0.5, -0.6, 0, 0.94, 0.03, 0.025, CELL.white);
      for (const s of [1, -1]) b.quad([[0.5 - 0.034 * s, -0.42, 0.05 * s], [0.5 + 0.034 * s, -0.42, 0.05 * s], [0.5 + 0.034 * s, 0.14, 0.05 * s], [0.5 - 0.034 * s, 0.14, 0.05 * s]], CELL.stop);
    }
    return b.mesh(this.mat).geometry;
  }
}

// ---- Finding the crossings ----

/** A road going over the tracks: its roads in order, and where the tracks start and end along it. */
interface Strand {
  path: { e: Edge; dir: 1 | -1; u0: number }[];
  u0: number;
  u1: number;
  oneway: boolean;
  hw: number;
}

export interface Crossing {
  x: number;
  z: number;
  name: string;
  strands: Strand[];
  /** The tracks: line, and the stretch of it between the road's edges. */
  tracks: { line: Line; s0: number; s1: number }[];
  /** Short links between the carriageways, among the tracks. */
  links: Edge[];
}

/** Flat part of the deck past the outer rails (m), and the ramp up to it. */
const APRON = 1.6, RAMP = 5;
/** Top of the deck: the rail heads show 3 cm above it. */
export const DECK = 0.17;
/** From the outer rail to the boom (m), on a square crossing. */
const GATE_AT = 5.5;

/**
 * Every place where a road for cars meets a mainline track, both at street level. Tracks side by side
 * make one crossing, and so do the two carriageways of a road. Not where the line's other tracks pass
 * overhead on a bridge: the road goes under the railway there.
 */
export function findCrossings(graph: RoadGraph, lines: Line[]): Crossing[] {
  const Q = 32, key = (a: number, b: number) => (a + 4096) * 8192 + b + 4096;
  const cells = new Map<number, { l: Line; i: number }[]>();
  for (const l of lines) {
    if (l.metro || l.underground) continue;
    for (let i = 0; i < l.xs.length - 1; i++) {
      const x0 = Math.floor(Math.min(l.xs[i], l.xs[i + 1]) / Q), x1 = Math.floor(Math.max(l.xs[i], l.xs[i + 1]) / Q), z0 = Math.floor(Math.min(l.zs[i], l.zs[i + 1]) / Q), z1 = Math.floor(Math.max(l.zs[i], l.zs[i + 1]) / Q);
      for (let a = x0; a <= x1; a++)
        for (let b = z0; b <= z1; b++) {
          const k = key(a, b), c = cells.get(k);
          if (c) c.push({ l, i });
          else cells.set(k, [{ l, i }]);
        }
    }
  }
  interface Hit { x: number; z: number; e: Edge; u: number; l: Line; s: number; sin: number; over: boolean }
  const hits: Hit[] = [];
  const [bx0, bz0, bx1, bz1] = graph.bounds;
  for (const e of graph.edges) {
    if (e.pedestrian || e.cls === 'footway' || e.out) continue;
    for (let i = 0; i < e.xs.length - 1; i++) {
      const cx = e.xs[i], cz = e.zs[i], dx = e.xs[i + 1] - cx, dz = e.zs[i + 1] - cz, L = Math.hypot(dx, dz) || 1;
      const seen = new Set<string>();
      for (let a = Math.floor(Math.min(cx, cx + dx) / Q); a <= Math.floor(Math.max(cx, cx + dx) / Q); a++)
        for (let b = Math.floor(Math.min(cz, cz + dz) / Q); b <= Math.floor(Math.max(cz, cz + dz) / Q); b++)
          for (const { l, i: j } of cells.get(key(a, b)) ?? []) {
            const id = `${lines.indexOf(l)}:${j}`;
            if (seen.has(id)) continue;
            seen.add(id);
            const ax = l.xs[j], az = l.zs[j], rx = l.xs[j + 1] - ax, rz = l.zs[j + 1] - az, D = rx * dz - rz * dx;
            if (!D) continue;
            const t = ((cx - ax) * dz - (cz - az) * dx) / D, u = ((cx - ax) * rz - (cz - az) * rx) / D;
            if (t < 0 || t > 1 || u < 0 || u > 1) continue;
            const x = ax + rx * t, z = az + rz * t, ry = l.ys[j] + (l.ys[j + 1] - l.ys[j]) * t, y = e.ys[i] + (e.ys[i + 1] - e.ys[i]) * u;
            if (x < bx0 + 8 || x > bx1 - 8 || z < bz0 + 8 || z > bz1 - 8 || Math.abs(ry - y) > 1 || Math.abs(ry) > 0.5) continue;
            hits.push({ x, z, e, u: e.cum[i] + u * L, l, s: l.cum[j] + t * (l.cum[j + 1] - l.cum[j]), sin: Math.abs(D) / (L * (Math.hypot(rx, rz) || 1)), over: false });
          }
    }
  }
  // Another track of the same railway on a bridge right beside: the road passes under.
  for (const h of hits)
    for (let a = -1; a <= 1 && !h.over; a++)
      for (let b = -1; b <= 1 && !h.over; b++)
        for (const { l, i } of cells.get(key(Math.floor(h.x / Q) + a, Math.floor(h.z / Q) + b)) ?? []) {
          if (Math.max(l.ys[i], l.ys[i + 1]) < 3) continue;
          const rx = l.xs[i + 1] - l.xs[i], rz = l.zs[i + 1] - l.zs[i], t = Math.max(0, Math.min(1, ((h.x - l.xs[i]) * rx + (h.z - l.zs[i]) * rz) / (rx * rx + rz * rz || 1)));
          if (Math.hypot(l.xs[i] + rx * t - h.x, l.zs[i] + rz * t - h.z) < 12) {
            h.over = true;
            break;
          }
        }
  const groups: Hit[][] = [];
  for (const h of hits) {
    if (h.over) continue;
    const near = groups.filter((g) => g.some((q) => Math.hypot(q.x - h.x, q.z - h.z) < 32));
    const one = near[0] ?? [];
    if (!near.length) groups.push(one);
    for (const g of near.slice(1)) {
      one.push(...g);
      groups.splice(groups.indexOf(g), 1);
    }
    one.push(h);
  }
  const tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  /** The road that carries straight on from the end of this one. */
  const onward = (e: Edge, dir: 1 | -1): { e: Edge; dir: 1 | -1 } | null => {
    const node = dir > 0 ? e.b : e.a;
    graph.sample(e, dir > 0 ? e.len : 0, tmp);
    const hx = tmp.dx * dir, hz = tmp.dz * dir;
    let best: { e: Edge; dir: 1 | -1 } | null = null, bc = 0.8;
    for (const id of graph.adj[node]) {
      const o = graph.edges[id];
      if (o === e || o.pedestrian || o.cls === 'footway' || o.oneway !== e.oneway) continue;
      const d: 1 | -1 = o.a === node ? 1 : -1;
      if (o.oneway && d !== dir) continue;
      graph.sample(o, d > 0 ? 0 : o.len, tmp);
      const c = (tmp.dx * hx + tmp.dz * hz) * d;
      if (c > bc) {
        bc = c;
        best = { e: o, dir: d };
      }
    }
    return best;
  };
  return groups.map((group) => {
    const strands: Strand[] = [], links: Edge[] = [];
    const left = new Set(group);
    // (Longest roads first: a stub between the carriageways is no road of its own.)
    for (const h of group.slice().sort((a, b) => b.e.len - a.e.len)) {
      if (!left.has(h)) continue;
      const nodes = strands.flatMap((s) => s.path.flatMap((p) => [p.e.a, p.e.b]));
      if (h.e.len < 25 && nodes.includes(h.e.a) && nodes.includes(h.e.b)) {
        left.delete(h);
        if (!links.includes(h.e)) links.push(h.e);
        continue;
      }
      // Along the road both ways from here, 70 m past the last track.
      const path: Strand['path'] = [{ e: h.e, dir: 1, u0: 0 }];
      for (let end = h.e.len; end < h.u + 130; ) {
        const last = path[path.length - 1], n = onward(last.e, last.dir);
        if (!n || path.some((p) => p.e === n.e)) break;
        path.push({ ...n, u0: end });
        end += n.e.len;
      }
      for (let start = 0; start > h.u - 130; ) {
        const first = path[0], n = onward(first.e, -first.dir as 1 | -1);
        if (!n || path.some((p) => p.e === n.e)) break;
        start -= n.e.len;
        path.unshift({ e: n.e, dir: -n.dir as 1 | -1, u0: start });
      }
      const st: Strand = { path, u0: Infinity, u1: -Infinity, oneway: h.e.oneway, hw: 0 };
      for (const q of left) {
        const p = path.find((o) => o.e === q.e);
        if (!p) continue;
        left.delete(q);
        const u = p.u0 + (p.dir > 0 ? q.u : p.e.len - q.u), wide = p.e.halfW * Math.sqrt(1 - q.sin * q.sin) / Math.max(0.3, q.sin) + 0.8 / Math.max(0.3, q.sin);
        st.u0 = Math.min(st.u0, u - wide);
        st.u1 = Math.max(st.u1, u + wide);
        st.hw = Math.max(st.hw, p.e.halfW);
      }
      strands.push(st);
    }
    const tracks: Crossing['tracks'] = [];
    for (const h of group) {
      const w = (h.e.halfW + 1) / Math.max(0.3, h.sin), t = tracks.find((q) => q.line === h.l && h.s > q.s0 - 40 && h.s < q.s1 + 40);
      if (t) {
        t.s0 = Math.min(t.s0, h.s - w);
        t.s1 = Math.max(t.s1, h.s + w);
      } else tracks.push({ line: h.l, s0: h.s - w, s1: h.s + w });
    }
    return {
      x: group.reduce((a, h) => a + h.x, 0) / group.length, z: group.reduce((a, h) => a + h.z, 0) / group.length,
      name: group.find((h) => h.e.name)?.e.name ?? '', strands, tracks, links,
    };
  });
}

/** Place and heading at distance u along a strand (heading: the way the strand runs). */
function along(graph: RoadGraph, st: Strand, u: number, out: { x: number; y: number; z: number; dx: number; dz: number }) {
  let p = st.path[0];
  for (const q of st.path) if (u >= q.u0) p = q;
  const s = p.dir > 0 ? u - p.u0 : p.e.len - (u - p.u0);
  graph.sample(p.e, s, out);
  out.dx *= p.dir;
  out.dz *= p.dir;
  return { e: p.e, s: Math.max(0, Math.min(p.e.len, s)), dir: p.dir };
}

const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Lifts a road by h(s), with a point of its own every metre where that changes. */
function lift(e: Edge, h: (s: number) => number) {
  const at = new Set<number>(e.cum);
  for (let s = 0; s < e.len; s++) if (Math.abs(h(s) - h(Math.max(0, s - 1))) > 1e-4 || Math.abs(h(s) - h(Math.min(e.len, s + 1))) > 1e-4) at.add(s);
  const cum = Float32Array.from([...at].sort((a, b) => a - b)), n = cum.length;
  const xs = new Float32Array(n), ys = new Float32Array(n), zs = new Float32Array(n);
  let i = 0;
  for (let k = 0; k < n; k++) {
    while (i < e.cum.length - 2 && e.cum[i + 1] < cum[k]) i++;
    const t = (cum[k] - e.cum[i]) / (e.cum[i + 1] - e.cum[i] || 1);
    xs[k] = e.xs[i] + (e.xs[i + 1] - e.xs[i]) * t;
    zs[k] = e.zs[i] + (e.zs[i + 1] - e.zs[i]) * t;
    ys[k] = e.ys[i] + (e.ys[i + 1] - e.ys[i]) * t + h(cum[k]);
  }
  e.cum = cum;
  e.xs = xs;
  e.ys = ys;
  e.zs = zs;
}

/** What the gates need from the running game (see RoadGates.play in Toll.ts). */
export interface GateGame {
  traffic: Traffic;
  /** The player's car: middle, heading, velocity, half width and length, height. */
  car: { x: number; y: number; z: number; yaw: number; vx: number; vz: number; hw: number; hl: number; mass: number };
  /** An event or a speed run is on. */
  busy: boolean;
  bike: boolean;
  /** The world is running (no menu over it). */
  live: boolean;
  bell(x: number, z: number): void;
  /** The car went through a boom at this speed (m/s): noise, shake, a push back of dv (m/s). */
  smash(x: number, z: number, v: number, dv: number): void;
  toast(text: string): void;
  pay(fee: number): void;
}

/** A crossing's boom: which way it guards. */
interface Gate {
  boom: Boom;
  /** Middle of the road at the boom, and the unit heading towards the tracks. */
  x: number;
  z: number;
  fx: number;
  fz: number;
  /** Half the road's width. */
  hw: number;
  /** Behind the tracks on a one-way road: closes last. */
  exit: boolean;
  aside: number;
}

interface Post {
  at: Crossing;
  site: Site;
  gates: Gate[];
  stops: RoadGate[];
  lamps: number[];
  /** Seconds since the warning began (−1: open), and since the last train cleared. */
  warn: number;
  clear: number;
  flash: number;
  blink: number;
  ding: number;
  near: boolean;
  notice: number;
}

const UP = 1.42;
export const FAR = 350;

export class Crossings {
  readonly root = new THREE.Group();
  readonly list: Crossing[];
  /** Where traffic stops (Traffic.setGates). */
  readonly stops: RoadGate[] = [];
  /** Crossings with no room for a gatekeeper's cabin. */
  readonly noCabin: string[] = [];
  private posts: Post[] = [];

  constructor(private graph: RoadGraph, private rail: Rail, private sim: SimBridge, private kit: GateKit) {
    this.root.name = 'level-crossings';
    this.list = findCrossings(graph, rail.lines);
    // Trains wait clear of the roads.
    const at = new Map<Line, number[]>();
    for (const c of this.list) for (const t of c.tracks) at.set(t.line, [...(at.get(t.line) ?? []), t.s0, t.s1]);
    for (const [l, s] of at) rail.keepClear(l, s);
    rail.guard(this.list);
    const arm = kit.arm(true);
    for (const c of this.list) this.make(c, arm);
  }

  private make(c: Crossing, arm: THREE.BufferGeometry) {
    const { graph, sim } = this, site = new Site(this.kit, c.x, c.z), b = site.build;
    const post: Post = { at: c, site, gates: [], stops: [], lamps: [], warn: -1, clear: 0, flash: 0, blink: 0, ding: 0, near: false, notice: NOTICE };
    const p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 }, q = { ...p };
    const solid = (x: number, z: number, w: number, h: number, d: number) => {
      const [wx, wz] = b.at(x, z);
      sim.addBox([w / 2, h / 2, d / 2], [wx, h / 2, wz], [0, Math.sin(b.yaw / 2), 0, Math.cos(b.yaw / 2)]);
    };
    for (const st of c.strands) {
      post.notice = Math.max(post.notice, 9 + (st.u1 - st.u0 + GATE_AT * 2) / 3.5);
      const flat0 = st.u0 - APRON, flat1 = st.u1 + APRON;
      const h = (u: number) => DECK * Math.min(ease((u - flat0 + RAMP) / RAMP), ease((flat1 + RAMP - u) / RAMP));
      const start = st.path[0].u0, last = st.path[st.path.length - 1], end = last.u0 + last.e.len;
      // The deck, over the whole width: level across the tracks, easy ramps either side.
      const us: number[] = [];
      for (let u = Math.max(start, flat0 - RAMP); u < Math.min(end, flat1 + RAMP); u += u < flat0 || u >= flat1 ? 1 : 2) us.push(u);
      us.push(Math.min(end, flat1 + RAMP));
      const pos: number[] = [], idx: number[] = [];
      b.frame(0, 0, 0, 0);
      let before: [number, number, number][] | null = null;
      for (const u of us) {
        const e = along(graph, st, u, p).e, y = p.y + h(u) + 0.015, hw = e.halfW + 0.1;
        // Left kerb foot, left edge, right edge, right kerb foot.
        const row = [hw + 0.5, hw, -hw, -hw - 0.5].map((o, i): [number, number, number] => [p.x + p.dz * o, i % 3 ? y : p.y - 0.01, p.z - p.dx * o]);
        const k = pos.length / 3;
        for (const r of row) pos.push(...r);
        if (before) {
          for (let i = 0; i < 3; i++) {
            const a = k - 4 + i;
            idx.push(a, a + 1, a + 5, a, a + 5, a + 4);
            b.quad([before[i], before[i + 1], row[i + 1], row[i]], i === 1 ? CELL.deck : CELL.concrete);
          }
        }
        before = row;
      }
      sim.addTrimesh(new Float32Array(pos), new Uint32Array(idx), 0, true);
      // The road graph goes over it too, and with it the traffic.
      const lifts = st.path.map((o) => ({ o, f: (s: number) => h(o.u0 + (o.dir > 0 ? s : o.e.len - s)) }));
      // Its roads from boom to boom, for the traffic (a car's length more either side).
      const tracks = st.path.map((o) => {
        const a = st.u0 - GATE_AT - PAST_BOOM - o.u0, b = st.u1 + GATE_AT + PAST_BOOM - o.u0;
        return { edge: o.e.id, s0: o.dir > 0 ? a : o.e.len - b, s1: o.dir > 0 ? b : o.e.len - a };
      }).filter((t) => t.s1 > 0 && t.s0 < graph.edges[t.edge].len);
      // Boards, lamps and booms at each end (measured before the road is lifted).
      for (const side of [-1, 1] as const) {
        const u = side < 0 ? st.u0 - GATE_AT : st.u1 + GATE_AT;
        const on = along(graph, st, u, p), yaw = Math.atan2(-p.dx * side, -p.dz * side), hw = on.e.halfW, exit = st.oneway && side > 0;
        const y = p.y + h(u);
        b.frame(p.x, p.y, p.z, yaw);
        // The pivot stands at the outer kerb: left of the way in; on a one-way's far side that is the right.
        const k = exit ? -1 : 1, px = k * (hw + 0.75);
        const boom: Boom = { x: 0, y: y + 1.08, z: 0, yaw: yaw + (k > 0 ? Math.PI : 0), len: hw * 2 + 1.2, up: UP, swing: 0, broke: -1, vx: 0, vz: 0 };
        [boom.x, boom.z] = b.at(px, 0);
        b.box(px + k * 0.02, 0.62, 0.28, 0.34, 1.24, 0.3, { all: CELL.white, front: CELL.white });
        b.box(px + k * 0.02, 0.62, -0.28, 0.34, 1.24, 0.26, CELL.white);
        b.box(px + k * 0.02, 0.12, 0, 0.6, 0.24, 1.0, CELL.concrete);
        b.box(px + k * 0.5, 0.5, 0.05, 0.4, 0.8, 0.5, CELL.dark);
        solid(px + k * 0.1, 0, 0.5, 1.3, 0.8);
        // The rest the tip drops into.
        const rx = -k * (hw + 0.42);
        b.box(rx, 0.5, 0, 0.12, 1.0, 0.12, CELL.red);
        b.box(rx, 1.05, 0.11, 0.12, 0.24, 0.05, CELL.white);
        b.box(rx, 1.05, -0.11, 0.12, 0.24, 0.05, CELL.white);
        site.booms.push(boom);
        post.gates.push({ boom, x: p.x, z: p.z, fx: Math.sin(yaw), fz: Math.cos(yaw), hw, exit, aside: 0 });
        if (exit) continue;
        // Stop line, and the signal: two red lamps that flash in turn, the bell and the crossbuck.
        const near = st.oneway ? 0 : hw / 2, wide = st.oneway ? hw * 2 : hw;
        b.frame(p.x, y, p.z, yaw);
        b.paint(near, -1.9, wide - 0.3, 0.35, CELL.paint, 0.06);
        b.frame(p.x, p.y, p.z, yaw);
        const sx = hw + 0.85, sz = -1.6;
        b.box(sx, 1.75, sz, 0.12, 3.5, 0.12, { all: CELL.post });
        b.box(sx, 2.35, sz - 0.05, 1.0, 0.42, 0.08, CELL.black);
        for (const o of [-0.28, 0.28]) post.lamps.push(site.lamp(b, sx - o, 2.35, sz - 0.14, 0.32, CELL.discOff));
        b.box(sx, 3.56, sz, 0.26, 0.16, 0.26, CELL.dark);
        for (const t of [0.5, -0.5]) {
          const cs = Math.cos(t), sn = Math.sin(t), L = 0.85, w = 0.12, zz = sz - 0.1 - (t > 0 ? 0.02 : 0);
          const at2 = (a: number, d: number): [number, number, number] => [sx - (a * cs - d * sn), 3.05 + a * sn + d * cs, zz];
          b.quad([at2(-L, -w), at2(L, -w), at2(L, w), at2(-L, w)], CELL.buck);
          b.quad([at2(L, -w), at2(-L, -w), at2(-L, w), at2(L, w)], CELL.steel);
        }
        solid(sx, sz, 0.2, 3.4, 0.2);
        // The board a little before, and the warning triangle 45 m out.
        for (const [d, w, hh, cell, yy] of [[13, 1.9, 0.72, CELL.gate, 2.3], [45, 0.95, 0.87, CELL.warn, 2.2]] as const) {
          const o = along(graph, st, u + side * d, q), room = o.e.halfW + 0.7;
          const wx = q.x + q.dz * room * -side, wz = q.z - q.dx * room * -side;
          const other = graph.nearest(wx, wz, 12, (e) => !e.pedestrian && e !== o.e && !st.path.some((r) => r.e === e));
          if (graph.inBuilding(wx, wz) || (other && other.d < other.edge.halfW + 0.3)) continue;
          b.frame(wx, q.y, wz, Math.atan2(-q.dx * side, -q.dz * side));
          b.box(0, yy / 2, 0, 0.08, yy, 0.08, CELL.steel);
          b.board(0, yy + hh * 0.25, -0.06, w, hh, cell);
          solid(0, 0, 0.12, yy, 0.12);
        }
        // Traffic stops 1 m short of the line; on a two-way road each end is a way in.
        const back = along(graph, st, u + side * 2.2, q);
        const g: RoadGate = { edge: back.e.id, s: back.s, dir: (-side * back.dir) as 1 | -1, shut: false, vmax: 8.5, beyond: st.u1 - st.u0 + GATE_AT * 2 + 2, tracks, lanes: null };
        post.stops.push(g);
        this.stops.push(g);
      }
      // A road that joins between a stop line and the far rails waits at its own end.
      for (const o of st.path.slice(1)) {
        if (o.u0 < st.u0 - GATE_AT - 2.3 || o.u0 > st.u1) continue;
        const node = o.dir > 0 ? o.e.a : o.e.b;
        for (const id of graph.adj[node]) {
          const e = graph.edges[id], dir = e.b === node ? 1 : -1;
          if (st.path.some((r) => r.e === e) || c.links.includes(e) || e.pedestrian || e.cls === 'footway' || (e.oneway && dir < 0)) continue;
          const g: RoadGate = { edge: id, s: dir > 0 ? e.len - 3 : 3, dir, shut: false, vmax: 8.5, beyond: st.u1 + GATE_AT + 5 - o.u0, lanes: null };
          post.stops.push(g);
          this.stops.push(g);
        }
      }
      for (const { o, f } of lifts) lift(o.e, f);
    }
    // (The links between the carriageways are all tracks.)
    post.stops[0]?.tracks?.push(...c.links.map((e) => ({ edge: e.id, s0: -PAST_BOOM - 1, s1: e.len + PAST_BOOM + 1, link: true })));
    for (const e of c.links) {
      // Between two decks: level with them, end to end.
      b.frame(0, 0, 0, 0);
      const pos: number[] = [], hw = e.halfW + 0.1;
      const row = [0, e.len].map((s) => {
        graph.sample(e, s, p);
        return [hw, -hw].map((o): [number, number, number] => [p.x + p.dz * o, p.y + DECK + 0.01, p.z - p.dx * o]);
      });
      b.quad([row[0][0], row[0][1], row[1][1], row[1][0]], CELL.deck);
      for (const r of row) for (const v of r) pos.push(...v);
      sim.addTrimesh(new Float32Array(pos), new Uint32Array([0, 1, 3, 0, 3, 2]), 0, true);
      lift(e, () => DECK);
    }
    if (!this.cabin(c, b, solid)) this.noCabin.push(c.name || `${Math.round(c.x)}, ${Math.round(c.z)}`);
    site.finish(arm);
    this.root.add(site.root);
    this.posts.push(post);
  }

  /** The gatekeeper's cabin, wherever there is room beside a gate: clear of roads, tracks and houses. */
  private cabin(c: Crossing, b: Build, solid: (x: number, z: number, w: number, h: number, d: number) => void) {
    const p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 }, W = 2.6, D = 3.0;
    const okCar = (e: Edge) => !e.pedestrian;
    for (const off of [2.6, 3.6, 5, 7])
      for (const st of c.strands)
        for (const side of [-1, 1])
          for (const lr of [1, -1])
            for (const back of [2.5, 6, 10]) {
              const on = along(this.graph, st, side < 0 ? st.u0 - back : st.u1 + back, p), o = lr * (on.e.halfW + off + W / 2);
              const yaw = Math.atan2(p.dx, p.dz);
              b.frame(p.x + p.dz * o, p.y, p.z - p.dx * o, yaw);
              let ok = true;
              for (const x of [-W / 2 - 0.4, 0, W / 2 + 0.4])
                for (const z of [-D / 2 - 0.4, 0, D / 2 + 0.4]) {
                  const [wx, wz] = b.at(x, z), r = ok && this.graph.nearest(wx, wz, 16, okCar);
                  if (!ok || this.graph.inBuilding(wx, wz) || (r && r.d < r.edge.halfW + 0.9) || this.trackNear(c, wx, wz, 3)) ok = false;
                }
              if (!ok) continue;
              // Front (door, window) to the road.
              b.frame(p.x + p.dz * o, p.y, p.z - p.dx * o, yaw + (lr > 0 ? -1 : 1) * Math.PI / 2);
              b.box(0, 0.12, 0, D + 0.5, 0.24, W + 0.5, CELL.concrete);
              b.box(0, 0.65, 0, D, 0.9, W, CELL.brick);
              b.box(0, 1.85, 0, D, 1.5, W, CELL.cream);
              b.box(0, 2.68, 0, D + 0.8, 0.16, W + 0.8, CELL.concrete);
              b.quad([[-1.2, 0.24, W / 2 + 0.02], [-0.35, 0.24, W / 2 + 0.02], [-0.35, 2.1, W / 2 + 0.02], [-1.2, 2.1, W / 2 + 0.02]], CELL.door);
              b.quad([[0.05, 1.05, W / 2 + 0.02], [1.15, 1.05, W / 2 + 0.02], [1.15, 2.05, W / 2 + 0.02], [0.05, 2.05, W / 2 + 0.02]], CELL.window);
              b.quad([[-1.3, 2.18, W / 2 + 0.03], [1.3, 2.18, W / 2 + 0.03], [1.3, 2.56, W / 2 + 0.03], [-1.3, 2.56, W / 2 + 0.03]], CELL.cabin);
              for (const s of [-1, 1]) b.quad([[s * (D / 2 + 0.02), 1.05, 0.5 * s], [s * (D / 2 + 0.02), 1.05, -0.5 * s], [s * (D / 2 + 0.02), 2.0, -0.5 * s], [s * (D / 2 + 0.02), 2.0, 0.5 * s]], CELL.window);
              // Flag and lamp hooks aside, a water pot by the door.
              b.box(1.7, 0.42, W / 2 - 0.2, 0.34, 0.36, 0.34, CELL.brick);
              solid(0, 0, D, 2.7, W);
              return true;
            }
    return false;
  }

  private trackNear(c: Crossing, x: number, z: number, r: number) {
    for (const { line: l, s0, s1 } of c.tracks)
      for (let i = 0; i < l.xs.length - 1; i++) {
        if (l.cum[i + 1] < s0 - 60 || l.cum[i] > s1 + 60) continue;
        const dx = l.xs[i + 1] - l.xs[i], dz = l.zs[i + 1] - l.zs[i], t = Math.max(0, Math.min(1, ((x - l.xs[i]) * dx + (z - l.zs[i]) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(l.xs[i] + dx * t - x, l.zs[i] + dz * t - z) < r) return true;
      }
    return false;
  }

  /** Where people on foot are among the tracks, and what tells them to wait: from a step before one boom to a step past the other. */
  footways() {
    return this.stops.flatMap((gate) => (gate.tracks ?? []).map((t) => ({ edge: t.edge, s0: t.s0 + PAST_BOOM - 1, s1: t.s1 - PAST_BOOM + 1, gate })));
  }

  /** How each crossing stands (for checks): seconds of warning so far (−1: open) and how far up its first boom is. */
  states() {
    return this.posts.map((p) => ({ x: p.at.x, z: p.at.z, name: p.at.name, warn: p.warn, up: p.gates[0].boom.up, shut: p.stops[0].shut, cars: this.due(p.at) }));
  }

  private due(c: Crossing) {
    let t = Infinity;
    for (const k of c.tracks) t = Math.min(t, this.rail.due(k.line, k.s0, k.s1));
    return t;
  }

  update(dt: number, px: number, pz: number, g: GateGame | null) {
    for (const p of this.posts) {
      const d = Math.hypot(p.at.x - px, p.at.z - pz), was = p.near;
      p.site.root.visible = d < FAR;
      p.near = d < FAR + 60;
      if (!p.near || !g?.live) {
        if (!p.near && was) for (const s of p.stops) s.shut = false;
        continue;
      }
      this.run(p, dt, d, g, !was);
    }
  }

  private run(p: Post, dt: number, d: number, g: GateGame, fresh: boolean) {
    const due = this.due(p.at);
    if (due < p.notice) {
      if (p.warn < 0) p.warn = fresh ? 60 : 0;
      p.clear = 0;
    } else if (p.warn >= 0) p.clear += dt;
    if (p.warn >= 0) p.warn += dt;
    // Up again once the last coach is well past, unless the next train is close.
    const lift = p.warn >= 0 && p.clear > 1.6 && due > p.notice + 6;
    let up = 0, moved = false;
    for (const q of p.gates) {
      const b = q.boom, want = p.warn < 0 || lift || p.warn < (q.exit ? 7 : 2.5) ? UP : 0;
      if (fresh) {
        b.up = want;
        b.swing = q.aside = 0;
        moved = true;
      } else if (b.up !== want && !(want < b.up && b.up < 0.75 && this.under(q, g))) {
        b.up = want > b.up ? Math.min(want, b.up + dt * 0.32) : Math.max(want, b.up - dt * 0.32);
        moved = true;
      }
      up += b.up;
      // The car barges through: the boom swings aside, and back some seconds later.
      const c = g.car, lz = (c.x - q.x) * q.fx + (c.z - q.z) * q.fz, lx = (c.x - q.x) * q.fz - (c.z - q.z) * q.fx;
      const cs = Math.abs(Math.sin(c.yaw) * q.fx + Math.cos(c.yaw) * q.fz), sn = Math.sqrt(Math.max(0, 1 - cs * cs)), reach = c.hl * cs + c.hw * sn;
      const touch = b.up < 0.5 && Math.abs(lz) < reach + 0.1 && Math.abs(lx) < q.hw + 1 + c.hw && c.y < 3;
      if (touch && q.aside <= 0 && Math.abs(b.swing) < 0.2) {
        const v = c.vx * q.fx + c.vz * q.fz;
        if (Math.abs(v) > 0.6) {
          g.smash(q.x + q.fz * lx, q.z - q.fx * lx, Math.abs(v), Math.min(1.1, Math.abs(v) * 0.09) * Math.sign(v));
          // Turning about the pivot so that the tip goes with the car.
          const tx = Math.cos(b.yaw), tz = -Math.sin(b.yaw);
          q.aside = 5 * (Math.sign(v) * (q.fx * tz - q.fz * tx) > 0 ? 1 : -1);
          b.vx = q.aside > 0 ? 1.25 : -1.25;
          q.aside = Math.abs(q.aside);
        }
      }
      if (q.aside > 0) {
        if (!touch) q.aside -= dt;
        if (b.swing !== b.vx) {
          b.swing += Math.max(-dt * 7, Math.min(dt * 7, b.vx - b.swing));
          moved = true;
        }
      } else if (b.swing !== 0) {
        b.swing -= Math.max(-dt * 0.9, Math.min(dt * 0.9, b.swing));
        moved = true;
      }
    }
    if (moved) p.site.touch();
    p.site.place();
    const open = up / p.gates.length > UP * 0.8;
    if (lift && open) p.warn = -1;
    const shut = p.warn > 0.8 && !(lift && open);
    for (const s of p.stops) s.shut = shut;
    // Lamps in turn, and the bell with them.
    const flash = p.warn < 0 ? 0 : 1 + (Math.floor((p.blink += dt) * 2.6) % 2);
    if (flash !== p.flash) {
      p.flash = flash;
      p.lamps.forEach((l, i) => p.site.setLamp(l, flash === 1 + (i % 2) ? CELL.discRed : CELL.discOff));
    }
    if (p.warn >= 0 && !lift && d < 130 && (p.ding -= dt) <= 0) {
      p.ding = 0.62;
      const s = p.gates[0].boom;
      g.bell(s.x, s.z);
    }
  }

  /** Something stands under a boom on its way down: it waits. */
  private under(q: Gate, g: GateGame) {
    const c = g.car;
    const on = (x: number, z: number, hw: number, hl: number, yaw: number) => {
      const lz = (x - q.x) * q.fx + (z - q.z) * q.fz, lx = (x - q.x) * q.fz - (z - q.z) * q.fx;
      if (Math.abs(lz) > hl + hw || Math.abs(lx) > q.hw + 1) return false;
      const cs = Math.abs(Math.sin(yaw) * q.fx + Math.cos(yaw) * q.fz);
      return Math.abs(lz) < hl * cs + hw * Math.sqrt(Math.max(0, 1 - cs * cs)) + 0.2;
    };
    if (on(c.x, c.z, c.hw, c.hl, c.yaw)) return true;
    for (const a of g.traffic.agents) if (on(a.x, a.z, a.half[0], a.half[2], a.yaw)) return true;
    return false;
  }
}
