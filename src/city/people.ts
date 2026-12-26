/**
 * Draws people on foot: one skinned body per person, posed on the GPU.
 *
 * Each type of person (TYPES) is a ready-made mesh at three levels of detail in public/people.bin, built
 * by scripts/people/bake-people.ts from what scripts/people/bodies.ts dresses them in. Every vertex knows which
 * limb it belongs to and how much of the two joints of that limb it takes (up to 2 weights: hip and knee,
 * shoulder and elbow, or the neck); the vertex shader turns it by that share of each joint's angle, so a
 * bent knee or elbow stays round. The shadow pass uses the same shader on the far mesh.
 *
 * Per person the GPU gets one row of a small float texture: matrix, the 15 joint angles of crowdLogic.ts
 * (J), fade, tints, face, paunch. Rows are sorted by type and distance, so each mesh draws a run of them, and one
 * upload a frame covers everybody. All the meshes share one material (one shader to compile) and one picture in
 * two layers, also in people.bin: shades of the tints (faces, seams, prints, the light in the folds), and which
 * way the surface faces (folds, features) with where hair grows on the skin.
 *
 * Use, once a frame:
 *   people.begin();
 *   people.put(type, lod, shadow, matrix.elements, joints, stoop, fade, look);   // for each person
 *   people.end();
 *
 * - `lod` 0 near, 1 middle, 2 far; in between, both are drawn, each with its share of a dither pattern, so
 *   nothing pops (peopleLod() gives it from the distance). Below 0: out of view, only the shadow is drawn.
 * - `shadow` 0..1: how solid the shadow is (0 none). Only people at lod <= 1 cast one.
 * - `look`: tints and features, made once per person (makeLook()). `stain` and `soak`: a small dark-red patch
 *   on the clothes of someone who was hurt, where (packStain() in crowdLogic.ts) and how wide (m, 0 none).
 *   `face`: which of FACES they have; `fat`: how far their belly stands out (m, 0 to about 0.1).
 *
 * The gangs (Gangs.ts) have a small set of their own, `new People(GANG_TYPES, 25, { pole: true, receive: true })`:
 * `pole` adds the long stick that points its own way (aim(), after put()), `receive` lets shadows fall on them.
 *
 * To add a type:
 * 1. bodies.ts: write a function returning a Body (`flesh`, clothes, shoes, hair) and add it at the end of
 *    BODIES. Each piece names the tint it takes: skin, top, bottom, hair, accent, shoes, or its own fixed
 *    colours, and the cells of the picture it is laid into (CELLS in bake-people.ts).
 * 2. Optional things are pieces with a `part` number (PART in bodies.ts, the same bits as FEATURE here), drawn
 *    only for people whose look has that bit in `features`. No extra meshes or draw calls.
 * 3. Run the bake script and add the type's name to TYPES or GANG_TYPES.
 */
import * as THREE from 'three/webgpu';
import {
  attribute, bool, dot, float, floor, Fn, fract, instanceIndex, int, ivec2, max, min, mix, mod, normalLocal, normalMap, positionPrevious,
  screenCoordinate, select, smoothstep, sin, cos, texture, textureLoad, uniform, uv, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import { SHADOW_LAYER } from '../render/layers';

/**
 * Ordinary people (in public/people.bin, as are the gangs' two). `sikh` is anyone in a tucked-in shirt with belt and
 * trousers: with `turban` and `beard`, or without them an office man, or a constable (khaki tints, `cap`).
 */
export const TYPES = ['man', 'kurta', 'salwar', 'saree', 'sikh'] as const;
export type PersonType = (typeof TYPES)[number];

/** The posh gang's dinner suit, the street gang's vest and dhoti. */
export const GANG_TYPES = ['suit', 'vest'] as const;

/** Optional parts of a body (bits). A suit has its trousers and shoes only with `legs`. */
export const FEATURE = { moustache: 1, glasses: 2, stick: 4, phone: 8, pistol: 16, lathi: 32, knife: 64, katta: 128, scarf: 256, band: 512, legs: 1024,
  // Hair: men's (neither: cropped, or bald with that face), women's. Then what only some wear or carry (not every type has all).
  parted: 2048, mop: 4096, bun: 8192, plait: 16384, dupatta: 32768, turban: 65536, beard: 131072, cap: 262144, bag: 524288, pack: 1048576, box: 2097152,
} as const;
/** Faces, in the order they are painted in (scripts/people/faces.ts). The third man is about 45, the fourth old and balding. */
export const FACES = { young: 0, rough: 1, middle: 2, old: 3, girl: 4, woman: 5, granny: 6, child: 7 } as const;

/** Distances (m) from the camera where the detail changes, and over how many metres. */
const NEAR = 18, MID = 54, BAND = 3;
/** Shadows: solid to SHADOW - 7 m, gone by SHADOW. */
const SHADOW = 45;

export const peopleLod = (d: number) => (d < NEAR ? 0 : d < NEAR + BAND ? (d - NEAR) / BAND : d < MID ? 1 : d < MID + BAND ? 1 + (d - MID) / BAND : 2);
export const peopleShadow = (d: number) => Math.max(0, Math.min(1, (SHADOW - d) / 7));

/** What someone looks like: sRGB tints (skin, top, bottom, hair, accent, shoes), FEATURE bits, head size (children's are bigger). */
export interface Look {
  tints: Float32Array;
  features: number;
  head: number;
  stain: number;
  soak: number;
  face: number;
  fat: number;
}
export const makeLook = (): Look => ({ tints: new Float32Array(6), features: 0, head: 1, stain: 0, soak: -0, face: -1, fat: -0 });
/** Gives a look without one a face, and hair or a hat to go with it, always the same for the same clothes. */
function finish(type: string, l: Look) {
  const t = l.tints, h = (Math.imul(t[0] + 3 * t[1], 0x9e3779b1) ^ Math.imul(t[2] + 7 * t[4] + l.features, 0x85ebca6b)) >>> 8, a = h % 3, b = (h >> 5) % 10, F = FEATURE;
  if (type === 'salwar' || type === 'saree') {
    l.face = a ? FACES.girl : FACES.woman;
    l.features |= (b < 5 ? F.bun : F.plait) | (type === 'salwar' && b % 3 ? F.dupatta : 0);
  } else {
    l.face = a;
    // (Khaki: on duty.)
    if (type === 'sikh') l.features |= t[1] === 0xb59a62 ? F.cap | F.moustache : b < 5 ? F.turban | F.beard | F.moustache : F.parted | (b < 8 ? F.bag : 0);
    else if (type === 'man' || type === 'kurta') l.features |= b < 5 ? F.parted : b < 7 && type === 'man' ? F.mop : 0;
  }
}

/** Texels a person, people a row of the texture. */
const STRIDE = 11, FLOATS = STRIDE * 4, ACROSS = 25;
/** The row's last joint (how far the arms are folded in, −1.6 to 2 rad) shares a number with the feature bits: steps of 1/FOLD rad from OUT above bit 11. */
const FOLD = 1000, FOLD_BIT = 11, OUT = -1.6;
/** What the first picture's 200 of 255 stands for: the tint as it is. */
const EVEN = 200 / 255;
/** Runs of people of one type: shadow only, near, near + middle, middle with a shadow, middle, middle + far, far. */
const RUNS = 7;

type Level = { at: number; v: number; i: number };
interface Baked {
  q: number;
  types: { name: string; shoulder: [number, number]; lods: Level[]; geo: THREE.BufferGeometry[] }[];
  faces: { n: number; step: number };
  pictures: { at: number; size: number }[];
  /** Shades of the tints; directions (x, y) and hair. */
  maps: THREE.Texture[];
}

let baked: Baked | null = null;
let loading: Promise<Baked | null> | null = null;

/** Loads the meshes (once); null where there is nothing to load them from (the headless tests). */
export function loadPeople(): Promise<Baked | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  loading ??= (async () => {
    for (let n = 0; ; n++) {
      try {
        const r = await fetch(`${import.meta.env.BASE_URL}people.bin`);
        if (!r.ok) throw new Error(`people.bin: ${r.status}`);
        return (baked = await parse(await r.arrayBuffer()));
      } catch (e) {
        if (n >= 3) {
          console.warn('people.bin could not be loaded: nobody will be seen on foot', e);
          return null;
        }
        await new Promise((res) => setTimeout(res, 700 * (n + 1)));
      }
    }
  })();
  return loading;
}

async function parse(buf: ArrayBuffer): Promise<Baked> {
  const len = new DataView(buf).getUint32(0, true), o = 4 + len;
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))) as Baked;
  for (const t of h.types)
    t.geo = t.lods.map(({ at, v, i }) => {
      const g = new THREE.BufferGeometry(), P = new Int16Array(buf, o + at, v * 4), pos = new Float32Array(v * 3);
      for (let k = 0; k < v; k++) for (let c = 0; c < 3; c++) pos[k * 3 + c] = P[k * 4 + c] / h.q;
      const b = o + at + v * 8, bytes = (n: number) => new THREE.BufferAttribute(new Uint8Array(buf, b + v * 4 * n, v * 4), 4, true);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(buf, b, v * 4), 4, true));
      g.setAttribute('rig', bytes(1));
      g.setAttribute('paint', bytes(2));
      g.setAttribute('extra', bytes(3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(buf, b + v * 16, v * 2), 2, true));
      g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, b + v * 20, i), 1));
      return g;
    });
  h.maps = await Promise.all(h.pictures.map(async ({ at, size }) => {
    const pic = await createImageBitmap(new Blob([new Uint8Array(buf, o + at, size)], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const t = new THREE.Texture(pic as unknown as HTMLImageElement);
    t.flipY = false;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }));
  return h;
}

// Start fetching with the game's code: it is there long before the map is.
void loadPeople();

/* eslint-disable @typescript-eslint/no-explicit-any -- three's node types don't follow vectors through these sums */
type N = any;

/** The one material: poses, colours and dithers whoever is in the row. `info`: first row, level (-1 shadow), shoulder x, y. */
function material(tex: THREE.DataTexture, poles: boolean, { maps, faces }: Baked) {
  const info: N = (uniform(new THREE.Vector4()) as N).onObjectUpdate(({ object }: N) => object.userData.info);
  const vTint: N = varyingProperty('vec3', 'vTint');
  const vHair: N = varyingProperty('vec3', 'vHair');
  const vAt: N = varyingProperty('vec2', 'vAt');
  const vRough: N = varyingProperty('float', 'vRough');
  const vShare: N = varyingProperty('vec2', 'vShare');
  // How far from the middle of the stain, in its radii (the gangs have none: their rows hold the pole's angles there).
  const vStain: N = poles ? null : varyingProperty('vec3', 'vStain');

  const turn = (a: N, b: N, s: N, c: N) => [a.mul(c).sub(b.mul(s)).toVar(), a.mul(s).add(b.mul(c)).toVar()];

  const pose = Fn((_: N, builder: N) => {
    const row: N = int(instanceIndex).add(int(info.x)).toVar();
    const col: N = row.mod(int(ACROSS)).mul(int(STRIDE)).toVar(), line: N = row.div(int(ACROSS)).toVar();
    const T = (i: number): N => (textureLoad(tex, ivec2(col.add(int(i)), line)) as N).toVar();
    const m0 = T(0), m1 = T(1), m2 = T(2), a = T(3), b = T(4), c = T(5), d = T(6), t0 = T(7), t1 = T(8), e = T(9), f = T(10);
    const rig: N = attribute('rig', 'vec4'), paint: N = attribute('paint', 'vec4'), extra: N = attribute('extra', 'vec4');
    const own0: N = attribute('position', 'vec3'), n0: N = attribute('normal', 'vec4');
    const limb: N = floor(rig.x.mul(255).add(0.5)).toVar();
    // Which tint, and how much of a paunch reaches here (pushed out from the spine, whatever is worn over it).
    const paintW: N = floor(paint.w.mul(255).add(0.5)).toVar(), slot: N = mod(paintW, 8).toVar(), out: N = vec3(own0.x.mul(0.6), 0, own0.z);
    const own: N = own0.add(out.mul(floor(paintW.div(8)).div(31).mul(f.z).div(out.length().max(0.02)))).toVar();
    // A pole's vertices all go where the right fist goes, and spread from there at the end.
    const pole: N = limb.equal(4), p0: N = poles ? select(pole, vec3(info.z.negate(), info.w.sub(0.61), 0.012), own).toVar() : own;
    const arm: N = poles ? limb.equal(1).or(pole) : limb.equal(1), head: N = limb.equal(2), skirt: N = limb.equal(3);

    // Cloth round both legs: its front goes with whichever leg is further forward and its back with the one further
    // back, more so the wider the stride, or that leg would come out through the slack between them (kneeling, running).
    // (Not a dhoti's pleats, in the bottom colour: they hang between the legs.)
    const ahead: N = a.x.lessThan(a.y), loose: N = slot.sub(2).abs().greaterThan(0.5);
    const wide: N = select(loose, smoothstep(0.45, 1.2, a.x.sub(a.y).abs()), float(0));
    const toL: N = min(rig.y.mul(1.9), 1).toVar(), toR: N = max(rig.y.mul(1.9).sub(0.9), 0).toVar();
    const taut: N = mix(select(ahead, toR, toL), select(ahead, toL, toR), smoothstep(-0.06, 0.06, p0.z));
    const s: N = select(skirt, mix(rig.y, taut, wide), rig.y).toVar();
    const w1: N = min(rig.z.mul(select(skirt, wide.mul(0.09).add(1), float(1))), 1).toVar(), w2: N = rig.w, side = (l: N, r: N) => mix(r, l, s);

    // This limb's angles: swing and bend about x, then splay (or, for the head, turn).
    const hip: N = side(a.x, a.y).toVar(), knee: N = side(a.z, a.w).toVar();
    // A skirt's front is pushed forward by the leg going forward and otherwise hangs; its back likewise.
    // (A shin folded back behind him, as when he kneels, lifts the back of it.)
    const calf: N = smoothstep(0.9, 1.6, hip.add(knee)).mul(0.35);
    const hang: N = mix(max(hip, hip.mul(0.3)).max(calf), min(hip, hip.mul(0.3)), smoothstep(-0.06, 0.06, p0.z));
    const swing: N = select(arm, side(b.z, b.w), select(head, d.y, select(skirt, hang, hip))).mul(w1).toVar();
    const bend: N = select(arm, side(c.z, c.w), knee).mul(w2).toVar();
    const splay: N = select(arm, side(c.x, c.y.negate()), select(head, d.x, side(b.x, b.y.negate()))).mul(w1).toVar();
    const px: N = select(arm, info.z, select(head, float(0), float(0.09))).mul(s.mul(2).sub(1)).toVar();
    const py: N = select(arm, info.w, select(head, float(1.47), float(0.86))).toVar();

    let x: N = p0.x.sub(px).toVar(), y: N = p0.y.sub(py).toVar(), z: N = p0.z.toVar();
    let nx: N = n0.x, ny: N = n0.y, nz: N = n0.z;
    const grow: N = mix(float(1), e.y, select(head, w1, float(0))).toVar();
    x = x.mul(grow);
    y = y.mul(grow);
    z = z.mul(grow);
    // Ankle: the foot stays near flat on the ground while the shin leans over it.
    const shin: N = hip.add(knee).toVar();
    const ankle: N = select(shin.greaterThan(0), min(shin, 0.6).negate(), shin.mul(-0.4)).mul(extra.y).toVar();
    {
      const sn: N = sin(ankle).toVar(), cs: N = cos(ankle).toVar(), fy = y.add(0.785), fz = z.add(0.012);
      const [y1, z1] = turn(fy, fz, sn, cs), [y2, z2] = turn(ny, nz, sn, cs);
      y = y1.sub(0.785);
      z = z1.sub(0.012);
      ny = y2;
      nz = z2;
    }
    // Knee or elbow.
    {
      const len: N = select(arm, float(0.3), float(0.42)), sn: N = sin(bend).toVar(), cs: N = cos(bend).toVar();
      const [y1, z1] = turn(y.add(len), z, sn, cs), [y2, z2] = turn(ny, nz, sn, cs);
      y = y1.sub(len);
      z = z1;
      ny = y2;
      nz = z2;
      // A sharply bent arm brings the forearm in across the body, as arms do (on the hips, on guard); folding them, much further.
      const fold: N = float(int(t1.z).shiftRight(int(FOLD_BIT))).div(FOLD).add(OUT).mul(w2);
      const tw: N = select(arm, bend.negate().sub(0.9).max(0).mul(0.9).add(fold).mul(float(1).sub(s.mul(2))), float(0)).toVar(), s3: N = sin(tw).toVar(), c3: N = cos(tw).toVar();
      const [z4, x4] = turn(z, x, s3, c3), [nz4, nx4] = turn(nz, nx, s3, c3);
      z = z4;
      x = x4;
      nz = nz4;
      nx = nx4;
    }
    // Hip, shoulder or neck.
    {
      const sn: N = sin(swing).toVar(), cs: N = cos(swing).toVar();
      [y, z] = turn(y, z, sn, cs);
      [ny, nz] = turn(ny, nz, sn, cs);
      const s2: N = sin(splay).toVar(), c2: N = cos(splay).toVar();
      const [x1, y1] = turn(x, y, s2, c2), [nx1, ny1] = turn(nx, ny, s2, c2);
      const [z3, x3] = turn(z, x, s2, c2), [nz3, nx3] = turn(nz, nx, s2, c2);
      x = select(head, x3, x1).add(px);
      y = select(head, y, y1).add(py);
      z = select(head, z3, z);
      nx = select(head, nx3, nx1);
      ny = select(head, ny, ny1);
      nz = select(head, nz3, nz);
    }
    // Stoop: the back rounds forward from the waist up.
    {
      const st: N = d.z.mul(extra.x).toVar(), sn: N = sin(st).toVar(), cs: N = cos(st).toVar();
      const [y1, z1] = turn(y.sub(1), z, sn, cs), [y2, z2] = turn(ny, nz, sn, cs);
      y = y1.add(1);
      z = z1;
      ny = y2;
      nz = z2;
    }
    if (poles) {
      // Its own direction: tilted from upright by t1.w, about the vertical by e.w (with, in steps of 8, the cm it is dropped by).
      const th: N = t1.w, ph: N = mod(e.w, 8), s1: N = sin(th).toVar(), c1: N = cos(th).toVar(), s2: N = sin(ph).toVar(), c2: N = cos(ph).toVar();
      const point = (v: N) => {
        const [y1, z1] = turn(v.y, v.z, s1, c1), [z2, x2] = turn(z1, v.x, s2, c2);
        return vec3(x2, y1, z2);
      };
      const at: N = vec3(x, y, z).add(point(own)).toVar(), to: N = point(n0).toVar();
      x = select(pole, at.x, x);
      y = select(pole, at.y, y);
      z = select(pole, at.z, z);
      nx = select(pole, to.x, nx);
      ny = select(pole, to.y, ny);
      nz = select(pole, to.z, nz);
    }
    // Parts this person doesn't have shrink to nothing.
    const part: N = floor(extra.w.mul(255).add(0.5)).toVar();
    const bits: N = select(part.lessThan(FOLD_BIT + 0.5), int(t1.z), int(f.x)), nth: N = select(part.lessThan(FOLD_BIT + 0.5), part.sub(1), part.sub(FOLD_BIT + 1));
    const has: N = part.lessThan(0.5).or(bits.shiftRight(int(max(nth, 0))).bitAnd(int(1)).equal(int(1)));
    const q: N = select(has, vec3(x, y, z), vec3(0, 1, 0)).toVar();
    const world: N = vec3(dot(m0.xyz, q).add(m0.w), dot(m1.xyz, q).add(m1.w), dot(m2.xyz, q).add(m2.w)).toVar();
    if (poles) world.y.subAssign(select(pole, floor(e.w.div(8)).mul(0.01), float(0)));
    const nn: N = vec3(nx, ny, nz).div(m0.xyz.mul(m0.xyz).add(m1.xyz.mul(m1.xyz)).add(m2.xyz.mul(m2.xyz))).toVar();
    normalLocal.assign(vec3(dot(m0.xyz, nn), dot(m1.xyz, nn), dot(m2.xyz, nn)).normalize());

    // Colour: this vertex's shade of the person's tint (7: a face, whose picture is that person's own).
    const face: N = slot.greaterThan(6.5);
    const packed: N = select(slot.lessThan(1.5).or(face), select(slot.lessThan(0.5).or(face), t0.x, t0.y), select(slot.lessThan(3.5), select(slot.lessThan(2.5), t0.z, t0.w), select(slot.lessThan(4.5), t1.x, select(slot.lessThan(5.5), t1.y, float(0xffffff))))).toVar();
    const rgb = (v: N) => vec3(floor(v.div(65536)), floor(mod(v.div(256), 256)), mod(v, 256)).div(255);
    vTint.assign(rgb(packed).mul(paint.xyz));
    vHair.assign(rgb(t0.w));
    vAt.assign((uv() as N).add(vec2(select(face, f.y.mul(faces.step), float(0)), 0)));
    vRough.assign(extra.z);
    if (!poles) {
      // Run down the cloth a little, so it shows below the hand on the wound.
      // On the clothes only (tints 1, 2, 4, 5 and fixed colours), and on the sleeves only when the arm is hurt.
      const at: N = int(t1.w).toVar(), cy: N = float(at.shiftRight(int(7)).bitAnd(int(255))).div(100).toVar();
      const cx: N = float(at.bitAnd(int(127))).sub(50).div(100), side2: N = select(at.shiftRight(int(15)).equal(int(1)), own.z.negate(), own.z);
      const cloth: N = slot.greaterThan(0.5).and(face.not()).and(slot.sub(3).abs().greaterThan(0.5)).and(limb.equal(2).not()).and(arm.not().or(cy.greaterThan(1.2)));
      vStain.assign(select(e.w.greaterThan(0).and(cloth), vec3(own.x.sub(cx), own.y.sub(cy).add(0.085).mul(0.72), max(float(0.05).sub(side2), 0)).div(max(e.w, 0.001)), vec3(9, 0, 0)));
    }
    // Which part of the dither pattern this level draws (see `lod`); the shadow has its own strength.
    const lo: N = info.y.sub(e.x).clamp(0, 1), hi: N = info.y.add(1).sub(e.x).clamp(0, 1);
    vShare.assign(select(info.y.lessThan(0), vec2(0, e.z.mul(d.w)), vec2(lo, hi).mul(d.w)));
    // Motion vectors (temporal anti-aliasing): the camera's movement only.
    if (builder.needsPreviousData()) positionPrevious.assign(world);
    return world;
  });

  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8 });
  m.positionNode = (pose as N)();
  // The tint in this place's shade, and where hair grows (brows, stubble, a cropped head) that of the hair.
  const shade: N = texture(maps[0], vAt), way: N = texture(maps[1], vAt);
  const skin: N = mix(vTint, vHair, way.z).mul(shade.xyz.div(EVEN)).pow(vec3(2.2));
  const nx: N = way.x.mul(2).sub(1), ny: N = way.y.mul(2).sub(1);
  m.normalNode = normalMap(vec3(way.xy, float(1).sub(nx.mul(nx)).sub(ny.mul(ny)).max(0.05).sqrt().mul(0.5).add(0.5)) as N);
  if (poles) m.colorNode = vec4(skin, 1);
  else {
    // Soaked in: a ragged edge, darkest in the middle, the cloth still showing through.
    const rag: N = sin(vStain.x.mul(5.1).add(vStain.y.mul(2.3))).mul(sin(vStain.y.mul(4.3).sub(vStain.x.mul(1.7)))).mul(0.16);
    const soaked: N = float(1).sub(smoothstep(0.55, 1, dot(vStain, vStain).sqrt().add(rag)));
    m.colorNode = vec4(mix(skin, vec3(0.085, 0.006, 0.006), soaked.mul(0.88)), 1);
  }
  m.roughnessNode = vRough;
  // Screen-door transparency: people fade without sorting, and the shadow fades with them.
  const noise: N = fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715)))));
  m.maskNode = bool(noise.greaterThanEqual(vShare.x).and(noise.lessThan(vShare.y)));
  return m;
}

export class People {
  readonly root = new THREE.Group();
  /** People drawn last frame (in view, and with those who only cast a shadow). */
  drawn = 0;
  rows = 0;
  private names: readonly string[];
  private receive: boolean;
  private cap: number;
  private tex: THREE.DataTexture;
  private data: Float32Array;
  /** Rows as they come in, and the run each goes to. */
  private stage: Float32Array;
  private run: Int16Array;
  private counts: Int32Array;
  private n = 0;
  /** Per type: near, middle, far, shadow. */
  private meshes: THREE.Mesh[][] = [];
  private mat: THREE.MeshStandardNodeMaterial | null = null;
  private pole: boolean;

  constructor(names: readonly string[] = TYPES, cap = 400, opts: { pole?: boolean; receive?: boolean } = {}) {
    this.receive = !!opts.receive;
    this.names = names;
    const lines = Math.ceil(cap / ACROSS);
    this.cap = lines * ACROSS;
    this.data = new Float32Array(this.cap * FLOATS);
    this.stage = new Float32Array(this.cap * FLOATS);
    this.run = new Int16Array(this.cap);
    this.counts = new Int32Array(names.length * RUNS + 1);
    this.tex = new THREE.DataTexture(this.data, ACROSS * STRIDE, lines, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true;
    this.pole = !!opts.pole;
    if (baked) this.build(baked);
    else void loadPeople().then((b) => b && this.build(b));
  }

  private build(b: Baked) {
    const mat = (this.mat = material(this.tex, this.pole, b));
    for (const name of this.names) {
      const t = b.types.find((q) => q.name === name);
      if (!t) throw new Error(`people.bin has no "${name}"`);
      this.meshes.push(
        [t.geo[0], t.geo[1], t.geo[2], t.geo[2]].map((g, level) => {
          const m = new THREE.Mesh(g, mat) as THREE.Mesh & { count: number };
          m.frustumCulled = false;
          m.matrixAutoUpdate = false;
          m.userData.info = new THREE.Vector4(0, level < 3 ? level : -1, t.shoulder[0], t.shoulder[1]);
          m.castShadow = level === 3;
          m.receiveShadow = level < 3 && this.receive;
          // The shadow's stand-in is on the sun's own layer: the camera never sees it.
          if (level === 3) m.layers.set(SHADOW_LAYER);
          // One (empty) row until the first frame, so the shaders are compiled under the splash.
          m.count = 1;
          this.root.add(m);
          return m;
        }),
      );
    }
  }

  /** The bodies have arrived. */
  get ready() {
    return this.meshes.length > 0;
  }

  begin() {
    this.n = 0;
    this.counts.fill(0);
  }

  put(type: number, lod: number, shadow: number, m: ArrayLike<number>, j: ArrayLike<number>, stoop: number, fade: number, look: Look) {
    if (this.n >= this.cap) return;
    if (look.face < 0) finish(this.names[type], look);
    const run = type * RUNS + (lod < 0 ? 0 : lod === 0 ? 1 : lod < 1 ? 2 : lod === 1 ? (shadow > 0 ? 3 : 4) : lod < 2 ? 5 : 6);
    const i = this.n++, s = this.stage, o = i * FLOATS, t = look.tints;
    this.run[i] = run;
    this.counts[run + 1]++;
    s[o] = m[0]; s[o + 1] = m[4]; s[o + 2] = m[8]; s[o + 3] = m[12];
    s[o + 4] = m[1]; s[o + 5] = m[5]; s[o + 6] = m[9]; s[o + 7] = m[13];
    s[o + 8] = m[2]; s[o + 9] = m[6]; s[o + 10] = m[10]; s[o + 11] = m[14];
    for (let k = 0; k < 14; k++) s[o + 12 + k] = j[k];
    s[o + 26] = stoop;
    s[o + 27] = fade;
    for (let k = 0; k < 6; k++) s[o + 28 + k] = t[k];
    s[o + 34] = (look.features & ((1 << FOLD_BIT) - 1)) + (1 << FOLD_BIT) * Math.round(FOLD * (Math.max(OUT, Math.min(2, j[14] || 0)) - OUT));
    // (With a pole, aim() writes over these two.)
    s[o + 35] = look.stain;
    s[o + 39] = look.soak;
    s[o + 36] = lod;
    s[o + 37] = look.head;
    s[o + 38] = shadow;
    s[o + 40] = look.features >>> FOLD_BIT;
    s[o + 41] = look.face;
    s[o + 42] = look.fat;
  }

  /** Points the pole of whoever was put() last along (x, y, z), a direction in the frame of that matrix, `drop` m below the fist. */
  aim(x: number, y: number, z: number, drop = 0) {
    if (!this.n) return;
    const o = (this.n - 1) * FLOATS, l = Math.hypot(x, y, z) || 1, ph = Math.atan2(x, z);
    this.stage[o + 35] = Math.acos(Math.max(-1, Math.min(1, y / l)));
    this.stage[o + 39] = (ph < 0 ? ph + Math.PI * 2 : ph) + 8 * Math.round(Math.max(0, Math.min(drop, 9)) * 100);
  }

  end() {
    const { counts, stage, data, run, n } = this;
    if (!this.meshes.length) return;
    // Counting sort: where each run starts, then every row to its place.
    for (let k = 1; k < counts.length; k++) counts[k] += counts[k - 1];
    this.rows = n;
    this.drawn = 0;
    for (let t = 0; t < this.meshes.length; t++) {
      const b = t * RUNS, M = this.meshes[t];
      this.span(M[0], counts[b + 1], counts[b + 3]);
      this.span(M[1], counts[b + 2], counts[b + 6]);
      this.span(M[2], counts[b + 5], counts[b + 7]);
      this.span(M[3], counts[b], counts[b + 4]);
      this.drawn += counts[b + 7] - counts[b + 1];
    }
    for (let i = 0; i < n; i++) {
      let o = counts[run[i]]++ * FLOATS, s = i * FLOATS;
      for (const to = o + FLOATS; o < to; ) data[o++] = stage[s++];
    }
    if (n) this.tex.needsUpdate = true;
  }

  private span(m: THREE.Mesh, from: number, to: number) {
    (m as THREE.Mesh & { count: number }).count = to - from;
    m.visible = to > from;
    (m.userData.info as THREE.Vector4).x = from;
  }

  dispose() {
    this.tex.dispose();
    this.mat?.dispose();
  }
}
