import * as THREE from 'three/webgpu';
import { attribute, float, floor, Fn, fract, mix, normalGeometry, normalLocal, positionGeometry, positionPrevious, select, sin, cos, sqrt, step, uniform, varying, vec2, vec3 } from 'three/tsl';
import { SHADOW_LAYER } from '../render/layers';

/**
 * Traffic's vehicles and how they are drawn. The models come ready-made from
 * scripts/traffic/build-traffic.ts (public/traffic.bin): each has a near, a mid and a far mesh and a
 * coarse one for its shadow, vertex-coloured, light baked into the corners. Local frame: +z forward,
 * +x left, y = 0 at the ground.
 *
 * One material draws them all. A vehicle is 16 numbers in the buffer of the mesh it is drawn with;
 * the shader places it, turns its wheels and pedals, colours it and lights its lamps, so each mesh in
 * view is one draw call and one small upload, and nothing out of view is touched.
 */

/** How a vertex moves: not, round its axle, with the cranks, as a pedal, as a pedalling leg. */
export const ANIM = { none: 0, wheel: 1, crank: 2, pedal: 3, thigh: 4, shin: 5, foot: 6 } as const;
/** Added to the above: on some vehicles only (a pillion, passengers); cloth in a colour of the vehicle's own. */
export const OPT = 8, CLOTH = 16;
/** What a lamp does: headlamps at night, tail lamps at night and on the brake, always on (boards, hazards), blinkers left dark. */
export const LAMP = { none: 0, head: 1, tail: 2, on: 3, board: 4 } as const;

/** The cycle-rickshaw's cranks and the rider's legs (m): the model is posed by these too. */
export const PEDAL = { hipY: 0.95, hipZ: 0.2, hipX: 0.085, crankY: 0.29, crankZ: 0.42, r: 0.165, thigh: 0.43, shin: 0.42, ankle: 0.075, rate: 1.25 } as const;

/** Instance data: x y z yaw · tip, distance driven, height and length scale · red green blue, state + chance · last frame's x y z yaw. */
const STRIDE = 16;
const LEVELS = ['near', 'mid', 'far', 'shadow'] as const;
/** Position units in the file: ±8 m in 16 bits. */
const RANGE = 8;

interface MeshInfo { v0: number; v: number; i0: number; i: number }
export interface VehicleFile { kinds: Record<string, Record<(typeof LEVELS)[number], MeshInfo>>; nv: number; ni: number; buf: ArrayBuffer; at: number }

/** Reads public/traffic.bin: u32 header length, JSON header, then positions, normals, colours, surfaces, axles and indices, as the GPU takes them. */
function parse(buf: ArrayBuffer): VehicleFile {
  const len = new DataView(buf).getUint32(0, true);
  return { ...(JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))) as Pick<VehicleFile, 'kinds' | 'nv' | 'ni'>), buf, at: 4 + len };
}

/** Starts with the game's code, so it has long landed when the city is ready. */
const loading: Promise<VehicleFile | null> = (async () => {
  // (Node: the checks, and the script that makes the file.)
  if (typeof window === 'undefined') return null;
  // A dropped connection gets more tries: without this file the traffic is there but can't be seen.
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(`${import.meta.env?.BASE_URL ?? '/'}traffic.bin`);
      return r.ok && !/html/.test(r.headers.get('content-type') ?? '') ? parse(await r.arrayBuffer()) : null;
    } catch (e) {
      if (k > 3) throw e;
      await new Promise((q) => setTimeout(q, 500 << k));
    }
  }
})().catch((e) => (console.error('traffic.bin', e), null));

const night = uniform(0);

const twist = Fn(([p, a]: any[]) => {
  const c = cos(a), s = sin(a);
  return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
});

/** From the model's frame to the world: tipped over, turned, moved. */
const set = (p: any, at: any, tip: any) => {
  const r = twist(p.xy, tip), x = r.x, c = cos(at.w), s = sin(at.w);
  return vec3(x.mul(c).add(p.z.mul(s)), r.y, p.z.mul(c).sub(x.mul(s)));
};

/** The vertex shader's work; `plain` = just placed (shadows). */
function placed(plain: boolean) {
  return Fn((builder: any) => {
    const at = attribute('iA', 'vec4') as any, b = attribute('iB', 'vec4') as any;
    const p = positionGeometry.mul(RANGE).toVar(), scale = vec3(1, b.z, b.w);
    if (plain) return set(p.mul(scale), at, b.x).add(at.xyz);
    const n = normalGeometry.toVar(), code = (attribute('aSurf', 'vec4') as any).w.mul(255).add(0.5).floor().toVar();
    const piv = (attribute('aPiv', 'vec2') as any).mul(RANGE), mode = code.mod(8).toVar(), odo = b.y;
    // Wheels and cranks, about their axles.
    const isWheel = mode.equal(1), isCrank = mode.equal(2);
    const spin = select(isWheel, odo.div(piv.x.max(0.05)), select(isCrank, odo.mul(PEDAL.rate), float(0))).toVar();
    // Pedals and legs: the foot goes round, the knee follows (two bones of known length).
    const side = step(0, p.x), th = odo.mul(PEDAL.rate).add(side.mul(Math.PI));
    const fy = float(PEDAL.crankY).add(cos(th).mul(PEDAL.r)), fz = float(PEDAL.crankZ).add(sin(th).mul(PEDAL.r));
    const legs = mode.greaterThan(2.5);
    const hip = vec2(PEDAL.hipY, PEDAL.hipZ), foot = vec2(fy.add(PEDAL.ankle), fz.sub(0.03)), d = foot.sub(hip), L2 = d.dot(d), L = sqrt(L2);
    const along = L2.add(PEDAL.thigh ** 2 - PEDAL.shin ** 2).div(L.mul(2)), off = sqrt(float(PEDAL.thigh ** 2).sub(along.mul(along)).max(0));
    const dir = d.div(L), knee = hip.add(dir.mul(along)).add(vec2(dir.y, dir.x.negate()).mul(off));
    const thigh = mode.equal(4), shin = mode.equal(5);
    const from = select(thigh, hip, select(shin, knee, vec2(fy, fz))), to = select(thigh, knee, foot);
    // Bone frame: y runs down the bone, z in front of it.
    const bend = (to as any).sub(from).normalize().toVar();
    const flat = (q: any) => select(thigh.or(shin), vec2(q.x.mul(bend.x).add(q.y.mul(bend.y)), q.x.mul(bend.y).sub(q.y.mul(bend.x))), q) as any;
    const yz = (select as any)(legs, flat(p.yz).add(from), twist(p.yz.sub(piv), spin).add(piv));
    const nyz = (select as any)(legs, flat(n.yz), twist(n.yz, spin));
    p.assign(vec3(p.x, yz));
    n.assign(vec3(n.x, nyz));
    // Parts this vehicle goes without.
    const chance = fract((attribute('iC', 'vec4') as any).w), left = code.div(OPT).floor().mod(2);
    p.mulAssign(float(1).sub(left.mul(step(0.4, chance))));
    p.mulAssign(scale);
    normalLocal.assign(set(n, at, b.x));
    if (builder.needsPreviousData?.()) {
      const was = attribute('iD', 'vec4') as any;
      positionPrevious.assign(set(p, was, b.x).add(was.xyz));
    }
    return set(p, at, b.x).add(at.xyz);
  })();
}

function vehicleMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const col = attribute('aCol', 'vec4') as any, surf = attribute('aSurf', 'vec4') as any, c = attribute('iC', 'vec4') as any;
  const code = surf.w.mul(255).add(0.5).floor(), chance = fract(c.w), brake = floor(c.w), lamp = surf.z.mul(4).add(0.5).floor();
  m.positionNode = placed(false);
  // Clothes: washed-out dyes, one per vehicle.
  const dye = cos(vec3(0, 2.1, 4.2).add(chance.mul(39))).mul(0.2).add(0.52), base = col.rgb.mul(col.rgb);
  const rgb = base.mul(mix(vec3(1), c.rgb, col.a)).mul(mix(vec3(1), dye.mul(dye).mul(1.7), step(CLOTH, code)));
  m.colorNode = varying(rgb) as any;
  const fin = varying(surf.xy) as any;
  m.roughnessNode = fin.x;
  m.metalnessNode = fin.y;
  const glow = select(lamp.equal(LAMP.head), night.mul(5), select(lamp.equal(LAMP.tail), night.mul(0.9).add(brake.mul(2.2)), select(lamp.equal(LAMP.on), float(3), select(lamp.equal(LAMP.board), float(1.1), float(0)))));
  m.emissiveNode = varying(base.mul(glow)) as any;
  return m;
}

/** The vehicles drawn with one mesh of one kind this frame: `n` of them, packed from the front. */
class Run {
  readonly data: Float32Array;
  n = 0;
  constructor(readonly cap: number, readonly start: number, readonly count: number, readonly level: number) {
    this.data = new Float32Array(cap * STRIDE);
  }
}

/** What three's WebGPU backend reads from a BatchedMesh to draw many stretches of one index buffer, each with its own instances. */
interface Stretches {
  isBatchedMesh: boolean;
  _mergedDrawStarts: Int32Array;
  _mergedDrawCounts: Int32Array;
  _mergedDrawInstanceCounts: Int32Array;
  _mergedDrawCount: number;
  _multiDrawBytesPerElement: number;
  _matricesTexture: THREE.DataTexture;
  _indirectTexture: THREE.DataTexture;
  _previousMatricesTexture: THREE.DataTexture | null;
  _colorsTexture: null;
  /** Called before drawing to work out the stretches; `flush` has already done it. */
  _updateDrawParameters: () => void;
}

/**
 * One object for the renderer. With several runs it is all the traffic at once: three spends far more
 * on each object than the graphics card does on each draw, and here every kind shares its material and
 * buffers, so one object's worth of work draws them all (WebGPU only: WebGL has no way to start a draw
 * at the n-th instance, so there each run gets an object of its own).
 */
class Sheet {
  readonly mesh: THREE.Mesh;
  private data: Float32Array;
  private geo = new THREE.InstancedBufferGeometry();
  private buf: THREE.InstancedInterleavedBuffer;
  private many: Stretches | null = null;
  constructor(readonly runs: Run[], cap: number, mat: THREE.Material, attrs: Record<string, THREE.BufferAttribute>, index: THREE.BufferAttribute, shadow: boolean) {
    this.data = runs.length > 1 ? new Float32Array(cap * STRIDE) : runs[0].data;
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, STRIDE);
    this.buf.setUsage(THREE.DynamicDrawUsage);
    for (const [k, a] of Object.entries(attrs)) this.geo.setAttribute(k, a);
    ['iA', 'iB', 'iC', 'iD'].forEach((k, i) => this.geo.setAttribute(k, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4)));
    this.geo.setIndex(index);
    this.geo.instanceCount = 0;
    const m = (this.mesh = new THREE.Mesh(this.geo, mat));
    if (runs.length > 1) {
      // (The textures are only there because three looks at their versions; the shader sets every position itself.)
      const tex = (a: Float32Array | Uint32Array, w: number, f: THREE.PixelFormat, t: THREE.TextureDataType) => Object.assign(new THREE.DataTexture(a as Float32Array<ArrayBuffer>, w, w, f, t), { needsUpdate: true });
      this.many = Object.assign(m, {
        isBatchedMesh: true, _mergedDrawStarts: new Int32Array(runs.length), _mergedDrawCounts: new Int32Array(runs.length), _mergedDrawInstanceCounts: new Int32Array(runs.length), _mergedDrawCount: 0, _multiDrawBytesPerElement: 1,
        _matricesTexture: tex(new Float32Array(64), 4, THREE.RGBAFormat, THREE.FloatType), _indirectTexture: tex(new Uint32Array(1), 1, THREE.RedIntegerFormat, THREE.UnsignedIntType), _previousMatricesTexture: null, _colorsTexture: null, _updateDrawParameters: () => {},
      }) as unknown as Stretches;
    } else this.geo.setDrawRange(runs[0].start, runs[0].count);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.visible = false;
    m.castShadow = shadow;
    m.receiveShadow = !shadow;
    if (shadow) m.layers.set(SHADOW_LAYER);
  }
  flush() {
    let n = 0, k = 0;
    const { data, many, buf } = this;
    for (const r of this.runs) {
      if (!r.n) continue;
      if (many) {
        for (let i = 0, o = n * STRIDE, e = r.n * STRIDE; i < e; i++) data[o + i] = r.data[i];
        many._mergedDrawStarts[k] = r.start;
        many._mergedDrawCounts[k] = r.count;
        many._mergedDrawInstanceCounts[k] = r.n;
      }
      n += r.n;
      k++;
    }
    if (many) many._mergedDrawCount = k;
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    buf.clearUpdateRanges();
    buf.addUpdateRange(0, n * STRIDE);
    buf.needsUpdate = true;
  }
}

/** Whether the page draws with WebGPU (asking a canvas for a kind of context it doesn't have gives null), and with the three.js whose insides `Sheet` relies on. */
function canStretch() {
  if (typeof document === 'undefined' || THREE.REVISION !== '187') return false;
  return !!document.querySelector<HTMLCanvasElement>('canvas[data-engine]')?.getContext('webgpu');
}

/** What drawing has to remember about a vehicle. */
export interface Drawn {
  r: number;
  g: number;
  b: number;
  /** 0..1, fixed: its rider's clothes, whether it carries a passenger. */
  chance: number;
  /** Metres driven (turns the wheels). */
  odo: number;
  level: number;
  /** Pose at the last update, and as last drawn. */
  px: number;
  pz: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Speed at the last update, and until when the brake lamps stay on. */
  v: number;
  brake: number;
}
/** `id` picks its clothes and passengers (not Math.random: the seeded traffic checks count its calls). */
export function newDrawn(id: number, color: number, x: number, y: number, z: number, yaw: number): Drawn {
  const c = new THREE.Color().setHex(color, THREE.SRGBColorSpace);
  return { r: c.r, g: c.g, b: c.b, chance: ((id * 0.618034) % 1) * 0.98 + 0.01, odo: id % 7, level: 0, px: x, pz: z, x, y, z, yaw, v: 0, brake: 0 };
}

/** Draws the traffic: `begin`, `put` what is in view, `end`. */
export class Fleet {
  readonly root = new THREE.Group();
  private runs = new Map<string, Run[]>();
  private all: Run[] = [];
  private sheets: Sheet[] = [];
  private doors: Run | null = null;
  private lamps: Run | null = null;
  ready = false;

  /** `caps`: the most of each kind there can be at once; `as`: kinds drawn with another's model. */
  constructor(caps: Record<string, number>, private as: Record<string, string>) {
    void loading.then((f) => f && this.build(f, caps));
  }

  private build(f: VehicleFile, caps: Record<string, number>) {
    const { nv, ni, buf } = f;
    let o = f.at;
    const attr = <T extends THREE.TypedArray>(T: new (b: ArrayBuffer, o: number, n: number) => T, size: number) => {
      const a = new T(buf, o, nv * size);
      o += a.byteLength;
      return new THREE.BufferAttribute(a, size, true);
    };
    const attrs = { position: attr(Int16Array, 4), normal: attr(Int8Array, 4), aCol: attr(Uint8Array, 4), aSurf: attr(Uint8Array, 4), aPiv: attr(Int16Array, 2) };
    // Every mesh reads the same buffers: indices count from the start of the whole file.
    const local = new Uint16Array(buf, o, ni), index = new Uint32Array(ni), indexAttr = new THREE.BufferAttribute(index, 1);
    const run = (info: MeshInfo, cap: number, level: number) => {
      for (let i = info.i0; i < info.i0 + info.i; i++) index[i] = local[i] + info.v0;
      const r = new Run(cap, info.i0, info.i, level);
      this.all.push(r);
      return r;
    };
    const room: Record<string, number> = {};
    for (const [k, n] of Object.entries(caps)) room[this.as[k] ?? k] = (room[this.as[k] ?? k] ?? 0) + n;
    for (const [k, l] of Object.entries(f.kinds)) {
      if (k === 'door') this.doors = run(l.near, 12, 0);
      else if (k === 'hazard') this.lamps = run(l.near, 64, 0);
      else if (room[k]) this.runs.set(k, LEVELS.map((v, i) => run(l[v], room[k], i)));
    }
    for (const [k, to] of Object.entries(this.as)) if (this.runs.has(to)) this.runs.set(k, this.runs.get(to)!);
    const mat = vehicleMaterial(), dark = new THREE.MeshBasicNodeMaterial(), one = canStretch(), total = Object.values(caps).reduce((a, b) => a + b, 12 + 64);
    dark.positionNode = placed(true);
    for (const shadow of [false, true]) {
      // (Near ones first: they hide what is behind them.)
      const l = this.all.filter((r) => (r.level === 3) === shadow).sort((a, b) => a.level - b.level);
      for (const runs of one ? [l] : l.map((r) => [r])) this.sheets.push(new Sheet(runs, total, shadow ? dark : mat, shadow ? { position: attrs.position, normal: attrs.normal } : attrs, indexAttr, shadow));
    }
    for (const s of this.sheets) this.root.add(s.mesh);
    this.ready = true;
  }

  set night(v: number) {
    night.value = v;
  }

  begin() {
    for (const r of this.all) r.n = 0;
  }

  /** Adds a vehicle to the mesh of its level (0 near, 1 mid, 2 far, 3 shadow); d.x..yaw = where it was drawn last. */
  put(kind: string, level: number, d: Drawn, x: number, y: number, z: number, yaw: number, tip: number, braking: boolean) {
    const l = this.runs.get(kind);
    if (l) this.write(l[level], d, x, y, z, yaw, tip, d.odo, 1, 1, (braking ? 1 : 0) + d.chance, d.x, d.y, d.z, d.yaw);
  }

  private write(b: Run, c: { r: number; g: number; b: number }, x: number, y: number, z: number, yaw: number, tip: number, odo: number, sy: number, sz: number, state: number, wx: number, wy: number, wz: number, wyaw: number) {
    if (b.n >= b.cap) return;
    const a = b.data, o = b.n++ * STRIDE;
    a[o] = x;
    a[o + 1] = y;
    a[o + 2] = z;
    a[o + 3] = yaw;
    a[o + 4] = tip;
    a[o + 5] = odo;
    a[o + 6] = sy;
    a[o + 7] = sz;
    a[o + 8] = c.r;
    a[o + 9] = c.g;
    a[o + 10] = c.b;
    a[o + 11] = state;
    a[o + 12] = wx;
    a[o + 13] = wy;
    a[o + 14] = wz;
    a[o + 15] = wyaw;
  }

  /** An amber hazard lamp. */
  lamp(x: number, y: number, z: number, yaw: number) {
    if (this.lamps) this.write(this.lamps, WHITE, x, y, z, yaw, 0, 0, 1, 1, 0.5, x, y, z, yaw);
  }

  /** An open door, hinged at (x, y, z), `high` and `long` in metres, painted as the car. */
  door(d: Drawn, x: number, y: number, z: number, yaw: number, high: number, long: number) {
    if (this.doors) this.write(this.doors, d, x, y, z, yaw, 0, 0, high, long, 0.5, x, y, z, yaw);
  }

  end() {
    for (const s of this.sheets) s.flush();
  }
}
const WHITE = { r: 1, g: 1, b: 1 };
