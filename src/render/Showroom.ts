import * as THREE from 'three/webgpu';
import { airU } from '../env/Air';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { SHADOW_LAYER } from './layers';

/** Height of the turntable's top above the workshop floor (m): the tyres stand on it. */
export const TABLE_TOP = 0.035;

/** Half the workshop's width (m): far enough out that the orbiting camera stays inside. */
const ROOM = 12;
const WALL_H = 6.5;

/**
 * The garage stage, a Karol Bagh motor workshop: while the garage is open the city is
 * hidden and the car stands on a steel turntable in a working shop. Stained concrete
 * floor with a painted yellow bay, whitewashed walls over a green oil-paint dado, the
 * shop's painted sign, a roller shutter, tube lights hanging from the roof, tyre stacks
 * and oil drums in the corners. Warm tungsten key, cool tube-light fill, a little
 * daylight through the shutter. The car's reflection probe picks the tubes up.
 */
export class Showroom {
  readonly root = new THREE.Group();
  private hidden: THREE.Object3D[] = [];
  private saved: { background: THREE.Scene['background']; fog: THREE.Scene['fog']; env: THREE.Scene['environment'] } | null = null;
  private table: THREE.Group;
  private under!: THREE.Mesh;
  private tape: THREE.Mesh;
  private signTex: THREE.CanvasTexture;
  private signCanvas: HTMLCanvasElement;

  /** Neutral studio reflections for the paint, baked once on first entry. */
  private studioEnv: THREE.Texture | null = null;

  constructor(private scene: THREE.Scene, private keep: () => THREE.Object3D[], private renderer?: THREE.WebGPURenderer) {
    this.root.visible = false;

    // Floor: old concrete, oil-stained, with the bay painted round the car.
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM * 2, ROOM * 2).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: concrete(), color: 0x8c8a86, roughness: 0.82, metalness: 0.04 }),
    );
    floor.receiveShadow = true;
    this.root.add(floor);

    // Turntable: diamond-plate steel with hazard tape round its edge.
    this.table = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, TABLE_TOP, 96),
      new THREE.MeshStandardMaterial({ map: treadPlate(), color: 0x6d7378, roughness: 0.5, metalness: 0.6 }),
    );
    disc.position.y = TABLE_TOP / 2;
    disc.receiveShadow = true;
    this.table.add(disc);
    this.tape = new THREE.Mesh(
      new THREE.RingGeometry(1.0, 1.09, 128, 1).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: hazard(), color: 0xc8c8c8, roughness: 0.7, metalness: 0 }),
    );
    this.tape.position.y = 0.004;
    this.tape.receiveShadow = true;
    this.table.add(this.tape);
    this.root.add(this.table);
    // The dark under a car, where neither the sky nor the tubes reach: without it the tyres seem to hover.
    this.under = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: underCar(), transparent: true, depthWrite: false }));
    this.under.position.y = TABLE_TOP + 0.004;
    this.root.add(this.under);

    // Walls: sign walls front and back, shutter walls left and right.
    [this.signCanvas, this.signTex] = wallTexture(true);
    const [, shutterTex] = wallTexture(false);
    const signMat = new THREE.MeshStandardMaterial({ map: this.signTex, color: 0xa09d98, roughness: 0.92 });
    const shutterMat = new THREE.MeshStandardMaterial({ map: shutterTex, color: 0x9a9a9a, roughness: 0.85, metalness: 0.15 });
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const w = new THREE.Mesh(new THREE.PlaneGeometry(ROOM * 2, WALL_H), i % 2 ? shutterMat : signMat);
      w.position.set(Math.sin(a) * ROOM, WALL_H / 2, Math.cos(a) * ROOM);
      w.lookAt(0, WALL_H / 2, 0);
      w.receiveShadow = true;
      this.root.add(w);
    }
    // Roof beams: dark steel I-sections the tube lights hang from.
    const beamMat = new THREE.MeshStandardMaterial({ color: 0x2b2a27, roughness: 0.7, metalness: 0.5 });
    for (const z of [-6, 0, 6]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(ROOM * 2, 0.35, 0.22), beamMat);
      b.position.set(0, WALL_H - 0.2, z);
      this.root.add(b);
    }

    // Tube lights: bare fluorescent tubes on their battens, cool white.
    const tubeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.6, 2.5), fog: false });
    const battenMat = new THREE.MeshStandardMaterial({ color: 0xd9d6cc, roughness: 0.6 });
    for (const [x, z] of [[-2.2, -3], [2.2, -3], [-2.2, 3], [2.2, 3], [0, 0]] as const) {
      const g = new THREE.Group();
      const batten = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.05, 0.08), battenMat);
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.2, 10).rotateZ(Math.PI / 2), tubeMat);
      tube.position.y = -0.05;
      const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1.6, 4), beamMat);
      wire.position.y = 0.8;
      g.add(batten, tube, wire);
      g.position.set(x, 4.3, z);
      g.rotation.y = x === 0 ? Math.PI / 2 : 0;
      this.root.add(g);
    }

    // Props in the corners: stacked tyres and oil drums.
    const rubber = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
    const tyre = new THREE.TorusGeometry(0.34, 0.13, 10, 28).rotateX(Math.PI / 2);
    const drumGeo = new THREE.CylinderGeometry(0.29, 0.29, 0.88, 24);
    const drumMats = [0x1f4e8c, 0xb0302a, 0x2f6b3a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.45 }));
    const corner = (cx: number, cz: number, seed: number) => {
      for (let s = 0; s < 2; s++)
        for (let k = 0; k < 4 + ((seed + s) % 3); k++) {
          const t = new THREE.Mesh(tyre, rubber);
          t.position.set(cx + s * 0.85, 0.13 + k * 0.25, cz + (k % 2) * 0.04);
          t.rotation.y = k * 0.7;
          t.castShadow = t.receiveShadow = true;
          this.root.add(t);
        }
      for (let d = 0; d < 3; d++) {
        const m = new THREE.Mesh(drumGeo, drumMats[(seed + d) % 3]);
        m.position.set(cx - 0.4 + d * 0.62, 0.44, cz + Math.sign(cz) * 0.95);
        m.castShadow = m.receiveShadow = true;
        this.root.add(m);
      }
    };
    corner(-ROOM + 1.6, -ROOM + 1.4, 0);
    corner(ROOM - 2.6, ROOM - 1.4, 1);
    corner(ROOM - 2.6, -ROOM + 1.4, 2);

    // Lights: balanced to the street at midday, so paint reads in the shop exactly as it
    // will on the road. A near-white key (the sun's colour at noon) with soft shadows, a
    // neutral sky fill, white tube lights; the shutter daylight and the work lamp are kept
    // faint, for the room's mood without tinting the car.
    const key = new THREE.DirectionalLight(0xfaf8fb, 2.6);
    key.position.set(3, 9, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera;
    // The car's shadow comes from its merged shadow shell (see compactCar).
    sc.layers.enable(SHADOW_LAYER);
    sc.left = sc.bottom = -5;
    sc.right = sc.top = 5;
    sc.near = 1;
    sc.far = 20;
    key.shadow.bias = -0.0004;
    key.shadow.radius = 4;
    this.root.add(key, key.target);
    this.root.add(new THREE.HemisphereLight(0xe2ebf8, 0x34343a, 0.75));
    const tubes = new THREE.PointLight(0xf6f8fb, 14, 14, 2);
    tubes.position.set(0, 4.1, 0);
    const day = new THREE.PointLight(0xdfe9f6, 5, 18, 2);
    day.position.set(-ROOM + 1, 2.2, 2);
    const lamp = new THREE.PointLight(0xffc890, 3, 9, 2);
    lamp.position.set(4, 2.4, -6);
    this.root.add(tubes, day, lamp);
    scene.add(this.root);

    // The painted sign uses the garage's stencil face: redraw once it has loaded.
    document.fonts?.load('120px "Saira Stencil One"').then(() => document.fonts.load('80px "Noto Sans Devanagari Sign"')).then(() => {
      paintWall(this.signCanvas, true);
      this.signTex.needsUpdate = true;
    }).catch(() => {});
  }

  get active() {
    return this.root.visible;
  }

  /** Hides the city and shows the workshop round the car. Radius of the turntable from the car's size. */
  enter(radius: number) {
    if (this.root.visible) {
      this.size(radius);
      return;
    }
    const keep = new Set(this.keep());
    keep.add(this.root);
    this.hidden = this.scene.children.filter((o) => o.visible && !keep.has(o));
    for (const o of this.hidden) o.visible = false;
    this.saved = { background: this.scene.background, fog: this.scene.fog, env: this.scene.environment };
    this.scene.background = new THREE.Color(0x0d0c0a);
    this.scene.fog = null;
    airU.on.value = 0;
    // The city sky would tint the shop; a neutral studio environment lights the paint instead
    // (with Reflections on, the car's own probe sees the shop round it).
    this.scene.environment = this.studio();
    this.size(radius);
    this.root.visible = true;
  }

  private studio() {
    if (!this.studioEnv && this.renderer) {
      try {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this.studioEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        pmrem.dispose();
        // Full strength is for the car's paint: that is what matches the street at noon. The shop's
        // own surfaces take a tenth (the painted sign a bit more), through their own map (scene.environment ignores a material's
        // envMapIntensity), so the room stays darker than the car.
        this.root.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          for (const x of Array.isArray(m) ? m : m ? [m] : []) {
            if (!(x instanceof THREE.MeshStandardMaterial)) continue;
            x.envMap = this.studioEnv;
            x.envMapIntensity = x.map === this.signTex ? 0.35 : 0.1;
            x.needsUpdate = true;
          }
        });
      } catch {
        this.studioEnv = null;
      }
    }
    return this.studioEnv;
  }

  size(radius: number) {
    this.table.scale.set(radius, 1, radius);
  }

  exit() {
    if (!this.root.visible) return;
    for (const o of this.hidden) o.visible = true;
    this.hidden = [];
    if (this.saved) {
      this.scene.background = this.saved.background;
      this.scene.fog = this.saved.fog;
      this.scene.environment = this.saved.env;
    }
    this.root.visible = false;
    airU.on.value = 1;
  }

  /** Keeps the stage under the car (x, z and ground height). */
  /** `car`: heading, width and length of the vehicle on the table (null: it brings its own shadow). */
  update(_dt: number, x: number, groundY: number, z: number, car: { yaw: number; w: number; l: number } | null = null) {
    if (!this.root.visible) return;
    this.under.visible = !!car;
    if (car) {
      this.under.rotation.y = car.yaw;
      this.under.scale.set(car.w * 1.3, 1, car.l * 1.12);
    }
    // The sky system re-bakes its environment every few seconds; keep it out of the shop.
    if (this.scene.environment !== this.studioEnv) this.scene.environment = this.studioEnv;
    if (this.scene.fog) this.scene.fog = null;
    // No weather indoors: the rain streaks (and anything else the city turns back on each
    // frame) stay hidden while the shop is up; exit() hands them back.
    const keep = this.keep();
    for (const o of this.scene.children)
      if (o.visible && o !== this.root && !keep.includes(o)) {
        o.visible = false;
        this.hidden.push(o);
      }
    this.root.position.set(x, groundY, z);
  }
}

/** A soft-edged dark rectangle, deepest where the four tyres stand. */
function underCar() {
  const [c, g] = canvas(128, 256);
  g.filter = 'blur(11px)';
  g.fillStyle = 'rgba(0,0,0,0.62)';
  g.fillRect(22, 24, 84, 208);
  g.filter = 'blur(6px)';
  g.fillStyle = 'rgba(0,0,0,0.6)';
  for (const x of [18, 88]) for (const y of [44, 178]) g.fillRect(x, y, 22, 34);
  return tex(c);
}

function canvas(w: number, hgt: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hgt;
  return [c, c.getContext('2d')!] as const;
}

function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A seeded random, so the stains land in the same places every visit. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Workshop floor: grey concrete with trowel patches, oil stains and the painted bay (24 m square). */
function concrete() {
  const n = 2048, px = n / (ROOM * 2);
  const [c, g] = canvas(n, n);
  const r = rng(7);
  g.fillStyle = '#6d685f';
  g.fillRect(0, 0, n, n);
  // Trowel patches: broad soft blotches a shade lighter or darker.
  for (let i = 0; i < 260; i++) {
    const x = r() * n, y = r() * n, rad = 40 + r() * 160;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    const v = r() < 0.5 ? '255,250,240' : '20,16,12';
    grd.addColorStop(0, `rgba(${v},${0.04 + r() * 0.05})`);
    grd.addColorStop(1, `rgba(${v},0)`);
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // Aggregate speckle.
  for (let i = 0; i < 60000; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(30,26,22,0.35)' : 'rgba(230,224,210,0.25)';
    g.fillRect(r() * n, r() * n, 1 + r() * 1.5, 1 + r() * 1.5);
  }
  // Expansion joints every 4 m.
  g.strokeStyle = 'rgba(25,22,18,0.55)';
  g.lineWidth = 3;
  for (let m = 4; m < ROOM * 2; m += 4) {
    g.beginPath(); g.moveTo(m * px, 0); g.lineTo(m * px, n); g.stroke();
    g.beginPath(); g.moveTo(0, m * px); g.lineTo(n, m * px); g.stroke();
  }
  // Oil: dark, slightly glossy-looking pools, heavier near where cars stand.
  for (let i = 0; i < 46; i++) {
    const near = i < 14;
    const x = near ? n / 2 + (r() - 0.5) * 7 * px : r() * n, y = near ? n / 2 + (r() - 0.5) * 9 * px : r() * n;
    const rad = (near ? 0.3 : 0.15) * px + r() * 0.6 * px;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, `rgba(12,10,8,${0.35 + r() * 0.3})`);
    grd.addColorStop(0.7, 'rgba(12,10,8,0.12)');
    grd.addColorStop(1, 'rgba(12,10,8,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.ellipse(x, y, rad, rad * (0.5 + r() * 0.5), r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  // The bay: worn yellow lines 7 × 10 m round the turntable, with a "NO PARKING" stencil at its foot.
  g.save();
  g.translate(n / 2, n / 2);
  g.strokeStyle = 'rgba(232,176,24,0.85)';
  g.lineWidth = 0.12 * px;
  g.setLineDash([2.6 * px, 0.12 * px]);
  g.strokeRect(-3.5 * px, -5 * px, 7 * px, 10 * px);
  g.setLineDash([]);
  // Wear: scrub the paint where tyres cross it.
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(0,0,0,${0.2 + r() * 0.5})`;
    const side = Math.floor(r() * 4), t = (r() - 0.5);
    const x = side < 2 ? (side ? 3.5 : -3.5) * px : t * 7 * px, y = side < 2 ? t * 10 * px : (side === 2 ? 5 : -5) * px;
    g.fillRect(x - 6, y - 6, 4 + r() * 10, 4 + r() * 10);
  }
  g.restore();
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** Diamond tread plate for the turntable top (seen from above, a cylinder cap's UVs). */
function treadPlate() {
  const n = 512;
  const [c, g] = canvas(n, n);
  g.fillStyle = '#8d949b';
  g.fillRect(0, 0, n, n);
  const step = 22;
  for (let y = 0; y < n + step; y += step)
    for (let x = 0; x < n + step; x += step) {
      const odd = ((y / step) | 0) % 2;
      g.save();
      g.translate(x + (odd ? step / 2 : 0), y);
      g.rotate(odd ? 0.8 : -0.8);
      g.fillStyle = 'rgba(255,255,255,0.32)';
      g.fillRect(-7, -1.6, 14, 2);
      g.fillStyle = 'rgba(0,0,0,0.38)';
      g.fillRect(-7, 0.6, 14, 1.6);
      g.restore();
    }
  return tex(c);
}

/** Hazard tape: yellow and black chevrons along the ring (u runs round it). */
function hazard() {
  const [c, g] = canvas(1024, 32);
  g.fillStyle = '#e8b018';
  g.fillRect(0, 0, 1024, 32);
  g.fillStyle = '#16140f';
  for (let x = -32; x < 1024 + 32; x += 32) {
    g.beginPath();
    g.moveTo(x, 32); g.lineTo(x + 16, 32); g.lineTo(x + 32, 0); g.lineTo(x + 16, 0);
    g.fill();
  }
  const t = tex(c);
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(4, 1);
  return t;
}

/** A wall: green oil-paint dado, whitewash above. Sign walls carry the shop's painted name; the others a roller shutter. */
function wallTexture(sign: boolean) {
  const [c] = canvas(2048, 556);
  paintWall(c, sign);
  return [c, tex(c)] as const;
}

function paintWall(c: HTMLCanvasElement, sign: boolean) {
  const g = c.getContext('2d')!;
  const W = c.width, H = c.height, px = H / WALL_H;
  const r = rng(sign ? 11 : 23);
  // Whitewash, greyed by years of exhaust, darker at the top.
  const lime = g.createLinearGradient(0, 0, 0, H);
  lime.addColorStop(0, '#5f5c55');
  lime.addColorStop(0.45, '#b9b3a5');
  lime.addColorStop(1, '#a7a091');
  g.fillStyle = lime;
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 120; i++) {
    const x = r() * W, y = r() * H * 0.8, rad = 20 + r() * 90;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, `rgba(60,52,40,${0.06 + r() * 0.08})`);
    grd.addColorStop(1, 'rgba(60,52,40,0)');
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // Dado: 1.3 m of glossy green oil paint with a darker band on top, chipped.
  const dado = H - 1.3 * px;
  g.fillStyle = '#2f5d4f';
  g.fillRect(0, dado, W, H - dado);
  g.fillStyle = '#1f3f36';
  g.fillRect(0, dado - 6, W, 10);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(190,182,166,${0.3 + r() * 0.4})`;
    g.fillRect(r() * W, dado + r() * (H - dado), 2 + r() * 9, 2 + r() * 6);
  }
  if (sign) {
    // The shop's name, painted straight on the lime: Hindi above, English below.
    const cx = W / 2, top = 1.2 * px;
    g.fillStyle = '#9b1d1b';
    g.fillRect(cx - 640, top - 20, 1280, 250);
    g.fillStyle = '#f2e7cf';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 86px "Noto Sans Devanagari Sign", "Noto Sans Devanagari", sans-serif';
    g.fillText('करोल बाग मोटर वर्कशॉप', cx, top + 52);
    g.font = '96px "Saira Stencil One", "Barlow Condensed", sans-serif';
    g.fillText('KAROL BAGH MOTOR WORKS', cx, top + 158);
    g.font = '600 34px "Barlow Condensed", sans-serif';
    g.fillStyle = '#2b2925';
    g.fillText('DENTING · PAINTING · TUNING · ALL CARS', cx, top + 268);
    // Tool board left of the sign: a pegboard with outlined spaces.
    g.fillStyle = '#7a5b3a';
    g.fillRect(140, dado - 2.1 * px, 420, 1.7 * px);
    g.fillStyle = 'rgba(30,22,14,0.55)';
    for (let y = dado - 2.05 * px; y < dado - 0.45 * px; y += 18)
      for (let x = 150; x < 552; x += 18) g.fillRect(x, y, 3, 3);
  } else {
    // Roller shutter: ribbed steel, half up, daylight under it.
    const sx = W / 2 - 520, sw = 1040, sTop = 0.7 * px, sBot = H - 1.9 * px;
    g.fillStyle = '#efe7d6';
    g.fillRect(sx, sBot, sw, H - sBot);
    for (let y = sTop; y < sBot; y += 12) {
      g.fillStyle = '#8a8d8f';
      g.fillRect(sx, y, sw, 7);
      g.fillStyle = '#5c5f61';
      g.fillRect(sx, y + 7, sw, 5);
    }
    g.fillStyle = '#3a3b3c';
    g.fillRect(sx - 18, sTop - 30, sw + 36, 30);
    g.fillRect(sx - 18, sTop, 18, H - sTop);
    g.fillRect(sx + sw, sTop, 18, H - sTop);
    g.fillStyle = 'rgba(160,120,60,0.35)';
    for (let i = 0; i < 40; i++) g.fillRect(sx + r() * sw, sTop + r() * (sBot - sTop), 4 + r() * 30, 3 + r() * 10);
  }
}
