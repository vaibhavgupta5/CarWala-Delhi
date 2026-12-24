/**
 * Makes the airport's planes:
 *
 *   node scripts/planes/build-planes.ts    -> public/planes.bin, models/planes/{narrow-body,wide-body,business-jet}.glb
 *
 * They start from models/planes/passenger-jet-original.glb ("Jet airplane" by weirdybeardyman on
 * OpenGameArt, CC0): its wings, tail, engines and wheels, fitted to three sizes of plane. The body
 * is made here (rounder than the original's eight sides), as are the winglets, the fairing under
 * the wing and the fan faces. Every plane shares one texture layout (LAYOUT), painted in airline
 * colours by src/world/planeLivery.ts.
 *
 * Plane space: metres, nose +z, up +y, left +x, wheels on y = 0, the middle of its length at z = 0.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readGlb, writeGlb } from './glb.ts';

type V = [number, number, number];
type UV = [number, number];
interface Face { p: V[]; uv: UV[]; part: number }

/** One airline's strip of the texture, 2048 x 512 px (see planeLivery.ts, which must agree). */
const W = 2048, H = 512;
const SIDE = { w: 1600, h: 200 }, FIN = { x: 1608, y: 6, w: 432, h: 388 };
const swatch = (i: number): UV => [(i * 64 + 32) / W, 456 / H];
const SW = { white: 0, engine: 1, wing: 2, metal: 3, dark: 4, hub: 5, strut: 6, tip: 7, exhaust: 8, belly: 9 };
const FAN = { x: 1024 + 56, y: 456, r: 52 };
/** Vertex kinds: 1 = undercarriage (folds away in flight). */
const GEAR = 1;

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const crossV = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// --- The original, split into its pieces ---------------------------------------------------------
const src = readGlb(readFileSync('models/planes/passenger-jet-original.glb'));
interface Piece { tris: V[][]; mat: string }
function pieces(name: RegExp): Piece[] {
  const out: Piece[] = [];
  const all = src.filter((m) => name.test(m.name)).flatMap((m) => {
    const t: { v: V[]; mat: string }[] = [];
    for (let i = 0; i < m.idx.length; i += 3) t.push({ mat: m.mat, v: [0, 1, 2].map((k) => m.pos.slice(m.idx[i + k] * 3, m.idx[i + k] * 3 + 3) as V) });
    return t;
  });
  const key = (v: V) => v.map((x) => x.toFixed(3)).join();
  const root = new Map<string, string>();
  const find = (k: string): string => { let r = k; while (root.get(r) !== r) r = root.get(r)!; root.set(k, r); return r; };
  for (const t of all) { const ks = t.v.map(key); for (const k of ks) if (!root.has(k)) root.set(k, k); for (const k of ks) root.set(find(k), find(ks[0])); }
  const by = new Map<string, Piece>();
  for (const t of all) {
    const k = `${find(key(t.v[0]))}`;
    if (!by.has(k)) { by.set(k, { tris: [], mat: t.mat }); out.push(by.get(k)!); }
    by.get(k)!.tris.push(t.v);
    (by.get(k)! as any).mats ??= [];
    (by.get(k)! as any).mats.push(t.mat);
  }
  return out;
}
const range = (p: Piece, k: number) => { const v = p.tris.flat().map((q) => q[k]); return [Math.min(...v), Math.max(...v)]; };
const body = pieces(/^Body/);
const wing = body.find((p) => range(p, 0)[1] > 7 && range(p, 0)[0] > 0.3)!;
const tailplane = body.find((p) => range(p, 0)[0] > 0.3 && range(p, 0)[1] < 4 && range(p, 2)[1] < -5)!;
const fin = body.find((p) => range(p, 1)[1] > 3.5)!;
const engines = pieces(/^Engines/);
const nacelle = engines.filter((p) => p.tris.length > 100 && range(p, 0)[0] > 0);
const pylon = engines.find((p) => p.tris.length < 100 && range(p, 0)[0] > 0)!;
const noseGear = pieces(/^Front Gear (Misc|Tyre|Hub)/), mainGear = pieces(/^Rear Gear/).filter((p) => range(p, 0)[0] > 0);

// --- Sizes ---------------------------------------------------------------------------------------------
interface Spec {
  id: string; name: string; length: number; R: number; nose: number; tail: number; height: number;
  wing: { lat: number; y: number; z: number; at: number; dy: number };
  engine: { s: number; lat?: number; y?: number; z?: number };
  tailS: number; finS: V; tee?: boolean; winglet: number; bogie: number; wheel: number; gearX: number;
}
const SPECS: Spec[] = [
  { id: 'narrow', name: 'narrow-body', length: 37.6, R: 1.98, nose: 6.2, tail: 12.5, height: 3.65, wing: { lat: 2.2, y: 1.9, z: 2.0, at: -0.4, dy: -0.35 }, engine: { s: 2.15 }, tailS: 2.05, finS: [2, 1.75, 1.95], winglet: 2.2, bogie: 1, wheel: 1.89, gearX: 3.4 },
  { id: 'wide', name: 'wide-body', length: 63, R: 2.9, nose: 9.5, tail: 21, height: 5.5, wing: { lat: 3.75, y: 3, z: 3.6, at: 0.5, dy: -0.5 }, engine: { s: 3.35 }, tailS: 3.1, finS: [3, 2.65, 3.05], winglet: 0, bogie: 2, wheel: 2.4, gearX: 5 },
  { id: 'bizjet', name: 'business-jet', length: 18, R: 1.05, nose: 4, tail: 6.6, height: 1.75, wing: { lat: 1.08, y: 0.9, z: 0.95, at: -0.9, dy: -0.35 }, engine: { s: 0.92, lat: 1.85, y: 0.45, z: -4.3 }, tailS: 0.98, finS: [1, 0.78, 0.86], tee: true, winglet: 1, bogie: 1, wheel: 0.85, gearX: 1.5 },
];

function build(s: Spec, far: boolean) {
  const faces: Face[] = [];
  const L2 = s.length / 2, Y = s.height;
  const flat = (p: V[], sw: number, part = 0) => faces.push({ p, uv: p.map(() => swatch(sw)), part });

  // Body: rings from the nose back; the two sides have a strip of the texture each.
  const N = far ? 8 : 20;
  const at = (z: number): { r: number; y: number } => {
    if (z < s.nose) {
      const t = z / s.nose;
      return { r: s.R * Math.max(0.03, Math.pow(1 - Math.pow(1 - t, 2.1), 0.62)), y: -0.3 * s.R * (1 - t) ** 2.2 };
    }
    const b = (z - (s.length - s.tail)) / s.tail;
    if (b <= 0) return { r: s.R, y: 0 };
    const r = s.R * (1 - 0.91 * Math.pow(b, 1.55));
    return { r, y: (s.R - r) * 0.72 };
  };
  const zs = [
    ...(far ? [0, 0.12, 0.4, 1] : [0, 0.03, 0.09, 0.18, 0.3, 0.46, 0.7, 1]).map((t) => t * s.nose),
    ...(far ? [] : [0.5]).map((t) => s.nose + (s.length - s.nose - s.tail) * t),
    ...(far ? [0, 0.5, 1] : [0, 0.14, 0.3, 0.48, 0.66, 0.84, 1]).map((t) => s.length - s.tail + s.tail * t),
  ];
  const ringAt = (z: number, i: number): V => { const q = at(z), a = (i / N) * 2 * Math.PI; return [Math.sin(a) * q.r, Y + q.y + Math.cos(a) * q.r, L2 - z]; };
  for (let j = 1; j < zs.length; j++) for (let i = 0; i < N; i++) {
    // i = 0 is the top; the first half is the left side (+x).
    const left = i < N / 2, uvAt = (z: number, k: number): UV => {
      const f = left ? k / (N / 2) : (N - k) / (N / 2), u = z / s.length;
      return [((left ? u : 1 - u) * (SIDE.w - 8) + 4) / W, ((left ? 0 : SIDE.h) + 3 + f * (SIDE.h - 6)) / H];
    };
    const p = [ringAt(zs[j - 1], i), ringAt(zs[j], i), ringAt(zs[j], i + 1), ringAt(zs[j - 1], i + 1)];
    faces.push({ p: p.reverse(), uv: [uvAt(zs[j - 1], i + 1), uvAt(zs[j], i + 1), uvAt(zs[j], i), uvAt(zs[j - 1], i)], part: 0 });
  }
  flat(Array.from({ length: N }, (_, i) => ringAt(s.length, i)), SW.exhaust);

  // Both sides of something given for the left.
  const both = (tris: V[][], sw: (t: V[], k: number) => number, part = 0) => tris.forEach((t, k) => {
    const c = sw(t, k);
    flat(t, c, part);
    flat(t.map(([x, y, z]) => [-x, y, z] as V).reverse(), c, part);
  });
  const wg = s.wing, wx = (v: V): V => [v[0] * wg.lat, Y + v[1] * wg.y + wg.dy, v[2] * wg.z + wg.at];
  /** Thin stand-in for a wing: its outline at a few stations, top and bottom. */
  const slab = (p: Piece, axis: 0 | 1, map: (v: V) => V, stations: number[]): V[][] => {
    const [a0, a1] = range(p, axis), pts = p.tris.flat(), other = axis === 0 ? 1 : 0;
    const cut = stations.map((f) => {
      const a = a0 + (a1 - a0) * f;
      // Edges crossing the station give the chord there.
      let lo = Infinity, hi = -Infinity, y = 0, n = 0;
      for (const t of p.tris) for (let k = 0; k < 3; k++) {
        const u = t[k], v = t[(k + 1) % 3], d = v[axis] - u[axis];
        const w = Math.abs(d) < 1e-6 ? (Math.abs(u[axis] - a) < 0.02 ? 0 : -1) : (a - u[axis]) / d;
        if (w < 0 || w > 1) continue;
        const z = u[2] + (v[2] - u[2]) * w;
        lo = Math.min(lo, z);
        hi = Math.max(hi, z);
        y += u[other] + (v[other] - u[other]) * w;
        n++;
      }
      if (!n) { const e = pts.reduce((q, v) => (Math.abs(v[axis] - a) < Math.abs(q[axis] - a) ? v : q)); lo = hi = e[2]; y = e[other]; n = 1; }
      const mk = (z: number): V => { const v: V = [0, 0, z]; v[axis] = a; v[other] = y / n; return map(v); };
      return [mk(hi), mk(lo)];
    });
    const out: V[][] = [];
    for (let i = 1; i < cut.length; i++) { const q = [cut[i - 1][0], cut[i][0], cut[i][1], cut[i - 1][1]]; out.push(q, [...q].reverse()); }
    return out;
  };
  const tipX = range(wing, 0)[1];
  if (far) both(slab(wing, 0, wx, [0.02, 0.35, 0.98]), () => SW.wing);
  else both(wing.tris.map((t) => t.map(wx)), (t, k) => (wing.tris[k].every((v) => v[0] > tipX - 0.5) ? SW.tip : SW.wing));
  // Winglets, from the tip's chord up and out.
  if (s.winglet) {
    const [[a, b]] = [slab(wing, 0, wx, [0.94, 0.99])[0]].map((q) => [q[1], q[2]]);
    const h = s.winglet, c = a[2] - b[2], top: V[] = [[a[0] + h * 0.28, a[1] + h, b[2] + c * 0.1], [b[0] + h * 0.28, b[1] + h, b[2] - c * 0.35]];
    const mid: V[] = [[a[0] + h * 0.2, a[1] + h * 0.35, a[2] - c * 0.28], [b[0] + h * 0.2, b[1] + h * 0.35, b[2] - c * 0.05]];
    for (const q of [[a, mid[0], mid[1], b], [mid[0], top[0], top[1], mid[1]]]) {
      // Two skins a few centimetres apart, so neither face is lit from behind.
      const o = 0.05;
      both([q, q.map(([x, y, z]) => [x + o, y, z] as V).reverse()], () => SW.tip);
    }
  }
  // Tail: on the body, or on top of the fin.
  const finMap = (v: V): V => {
    // Its foot on the body's back end.
    const z = -L2 + (v[2] + 10.58) * s.finS[2] - 0.02 * s.length + (s.tee ? 0.6 : 0.4);
    return [v[0] * s.finS[0] * 0.9, Y + (v[1] - 0.84) * s.finS[1] + s.R * 0.62, z];
  };
  const finTop = Math.max(...fin.tris.flat().map((v) => finMap(v)[1]));
  const finTris = far ? slab(fin, 1, finMap, [0.02, 0.98]) : fin.tris.map((t) => t.map(finMap));
  const fp = fin.tris.flat().map(finMap), fz = [Math.min(...fp.map((v) => v[2])), Math.max(...fp.map((v) => v[2]))], fy = [Math.min(...fp.map((v) => v[1])), finTop];
  for (const t of finTris) faces.push({ p: t, part: 0, uv: t.map((v) => [(FIN.x + ((fz[1] - v[2]) / (fz[1] - fz[0])) * FIN.w) / W, (FIN.y + ((fy[1] - v[1]) / (fy[1] - fy[0])) * FIN.h) / H] as UV) });
  const tz = range(tailplane, 2);
  const tailMap = (v: V): V => {
    const y = s.tee ? finTop - 0.15 : Y + s.R * 0.55 + (v[1] - 0.5) * s.tailS;
    const z = (s.tee ? fz[0] + 0.1 : -L2 + s.tail * 0.14) + (v[2] - tz[0]) * s.tailS;
    return [(v[0] - (s.tee ? 0.54 : 0.3)) * s.tailS, y + (s.tee ? (v[1] - 0.5) * 0.7 : 0), z];
  };
  both(far ? slab(tailplane, 0, tailMap, [0.02, 0.98]) : tailplane.tris.map((t) => t.map(tailMap)), () => SW.wing);

  // Engines.
  const es = s.engine, all = nacelle.flatMap((p) => p.tris.flat());
  const ec: V = [0, 1, 2].map((k) => (Math.min(...all.map((v) => v[k])) + Math.max(...all.map((v) => v[k]))) / 2) as V;
  const home = wx(ec);
  const eAt: V = [es.lat ?? home[0], es.y !== undefined ? Y + es.y : home[1] - (es.s - wg.y) * 0.15, es.z ?? home[2] + 0.3];
  const em = (v: V): V => [eAt[0] + (v[0] - ec[0]) * es.s, eAt[1] + (v[1] - ec[1]) * es.s, eAt[2] + (v[2] - ec[2]) * es.s];
  const eFront = Math.max(...all.map((v) => v[2])), eBack = Math.min(...all.map((v) => v[2]));
  if (far) {
    const M = 8, prof: [number, number][] = [[eFront, 0.46], [eFront - 0.5, 0.54], [eBack + 0.9, 0.46], [eBack + 0.2, 0.28]];
    const q = (k: number, i: number): V => { const a = (i / M) * 2 * Math.PI; return em([ec[0] + Math.sin(a) * prof[k][1], ec[1] + Math.cos(a) * prof[k][1], prof[k][0]]); };
    const t: V[][] = [];
    for (let k = 1; k < prof.length; k++) for (let i = 0; i < M; i++) t.push([q(k - 1, i), q(k, i), q(k, i + 1), q(k - 1, i + 1)]);
    both(t, () => SW.engine);
    both([Array.from({ length: M }, (_, i) => q(0, i)), Array.from({ length: M }, (_, i) => q(3, M - i))], () => SW.dark);
  } else {
    for (const p of nacelle) both(p.tris.map((t) => t.map(em)), (_, k) => {
      const m = (p as any).mats[k] as string;
      return m === 'EngineShiny' ? SW.metal : m === 'EngineInterior' ? SW.dark : p.tris[k].every((v) => v[2] < eBack + 0.75) ? SW.exhaust : SW.engine;
    });
  }
  if (!es.lat) both(pylon.tris.map((t) => t.map(em)), () => SW.wing);
  else {
    // A stub holds a rear engine to the body.
    const x0 = s.R * 0.6, x1 = eAt[0] - es.s * 0.35, y = eAt[1] + 0.05, z0 = eAt[2] + 0.5, z1 = eAt[2] - 0.6;
    both([[[x0, y + 0.12, z0], [x0, y + 0.12, z1], [x1, y + 0.12, z1], [x1, y + 0.12, z0]].reverse() as V[], [[x0, y - 0.12, z0], [x0, y - 0.12, z1], [x1, y - 0.12, z1], [x1, y - 0.12, z0]] as V[], [[x0, y - 0.12, z0], [x1, y - 0.12, z0], [x1, y + 0.12, z0], [x0, y + 0.12, z0]] as V[]], () => SW.white);
  }
  if (!far) {
    // The fan, just inside the intake.
    const M = 16, z = eFront - 0.34, r = 0.43;
    const c = em([ec[0], ec[1], z]);
    for (const m of [1, -1]) for (let i = 0; i < M; i++) {
      const v = (k: number): V => { const a = (k / M) * 2 * Math.PI, q = em([ec[0] + Math.sin(a) * r, ec[1] + Math.cos(a) * r, z]); return [q[0] * m, q[1], q[2]]; };
      const u = (k: number): UV => { const a = (k / M) * 2 * Math.PI; return [(FAN.x + Math.sin(a) * FAN.r * 0.98) / W, (FAN.y - Math.cos(a) * FAN.r * 0.98) / H]; };
      const tip: V = [c[0] * m, c[1], c[2] + 0.16 * es.s];
      faces.push({ p: m > 0 ? [tip, v(i + 1), v(i)] : [tip, v(i), v(i + 1)], uv: m > 0 ? [[FAN.x / W, FAN.y / H], u(i + 1), u(i)] : [[FAN.x / W, FAN.y / H], u(i), u(i + 1)], part: 0 });
    }
    // Fairing where the wings meet under the body.
    const zr = range(wing, 2), zc = wg.at + ((zr[0] * 0.45 + zr[1]) / 2) * wg.z, len = s.length * 0.17, A = 10, B = 8;
    const e = (i: number, j: number): V => {
      const a = (i / A) * Math.PI, b = Math.PI / 2 + ((j / B) * 2 - 1) * Math.PI * 0.5, k = Math.sin(a) ** 0.6;
      return [Math.cos(b) * -s.R * 1.06 * k, Y - s.R * 0.5 - Math.sin(b) * s.R * 0.68 * k, zc + Math.cos(a) * len];
    };
    for (let i = 0; i < A; i++) for (let j = 0; j < B; j++) flat([e(i, j), e(i, j + 1), e(i + 1, j + 1), e(i + 1, j)].reverse(), SW.belly);
  }

  // Wheels.
  const sw = (m: string) => (m === 'Tyre' ? SW.dark : m === 'Hub' ? SW.hub : SW.strut);
  const place = (ps: Piece[], x: number | null, z: number, top: number, rows: number, mirror: boolean) => {
    const v = ps.flatMap((p) => p.tris.flat()), lo = Math.min(...v.map((q) => q[1]));
    const cx = x === null ? 0 : v.reduce((a, q) => a + q[0], 0) / v.length, cz = v.reduce((a, q) => a + q[2], 0) / v.length;
    for (const p of ps) p.tris.forEach((t, k) => {
      const m = (p as any).mats[k] as string, wheel = m !== 'Misc';
      for (let r = 0; r < (wheel ? rows : 1); r++) {
        const dz = rows > 1 && wheel ? (r - 0.5) * 1.5 : 0;
        const q = t.map(([a, b, c]) => {
          const h = (b - lo) * s.wheel;
          return [(x ?? 0) + (a - cx) * s.wheel, wheel ? h : Math.min(top, h * (top / ((-0.93 - lo) * s.wheel))), z + (c - cz) * s.wheel + dz] as V;
        });
        if (mirror) both([q], () => sw(m), GEAR);
        else flat(q, sw(m), GEAR);
      }
    });
  };
  const box = (x: number, y0: number, y1: number, z: number, hx: number, hz: number, c: number) => {
    const p = (a: number, y: number, b: number): V => [x + a * hx, y, z + b * hz];
    for (const [a, b, d, e] of [[1, 1, 1, -1], [1, -1, -1, -1], [-1, -1, -1, 1], [-1, 1, 1, 1]]) flat([p(a, y0, b), p(d, y0, e), p(d, y1, e), p(a, y1, b)], c, GEAR);
  };
  const nz = L2 - s.nose * 0.85, mz = wg.at - s.length * 0.035;
  if (far) {
    box(0, 0, Y - s.R * 0.8, nz, 0.25 * s.wheel / 1.9, 0.4 * s.wheel / 1.9, SW.dark);
    for (const m of [1, -1]) box(m * s.gearX, 0, Y - s.R * 0.6, mz, 0.45 * s.wheel / 1.9, (0.5 * s.wheel) / 1.9 + (s.bogie - 1) * 0.8, SW.dark);
  } else {
    place(noseGear, null, nz, Y - s.R * 0.8, 1, false);
    place(mainGear, s.gearX, mz, Y - s.R * 0.45, s.bogie, true);
  }
  const tip = wx([tipX, wing.tris.flat().reduce((q, v) => (v[0] > q[0] ? v : q))[1], wing.tris.flat().reduce((q, v) => (v[0] > q[0] ? v : q))[2]]);
  const lights = {
    left: [tip[0], tip[1], tip[2]], tail: [0, Y + at(s.length).y, -L2 - 0.1], top: [0, Y + s.R + 0.1, wg.at], bottom: [0, Y - s.R * 1.25, wg.at],
    nose: [0, Y - s.R * 0.95, nz], engine: eAt.map((v) => +v.toFixed(2)),
  };
  return { faces, lights, span: tip[0] * 2, top: finTop };
}

/** Faces to an indexed mesh, smoothed where neighbours meet at under 52 degrees. */
function weld(faces: Face[]) {
  const nrm = faces.map((f) => { let n: V = [0, 0, 0]; for (let i = 2; i < f.p.length; i++) { const c = crossV(sub(f.p[i - 1], f.p[0]), sub(f.p[i], f.p[0])); n = [n[0] + c[0], n[1] + c[1], n[2] + c[2]]; } return n; });
  const near = new Map<string, number[]>(), k3 = (v: V) => v.map((x) => Math.round(x * 200)).join();
  faces.forEach((f, i) => { for (const v of f.p) { const k = k3(v); if (!near.has(k)) near.set(k, []); near.get(k)!.push(i); } });
  const pos: number[] = [], n8: number[] = [], uv: number[] = [], part: number[] = [], idx: number[] = [], seen = new Map<string, number>();
  faces.forEach((f, i) => {
    if (Math.hypot(...nrm[i]) < 1e-7) return;
    const u = unit(nrm[i]);
    const ids = f.p.map((v, j) => {
      let n: V = [0, 0, 0];
      for (const q of near.get(k3(v))!) { const w = unit(nrm[q]); if (w[0] * u[0] + w[1] * u[1] + w[2] * u[2] > 0.62 && faces[q].part === f.part) n = [n[0] + nrm[q][0], n[1] + nrm[q][1], n[2] + nrm[q][2]]; }
      const m = unit(n).map((x) => Math.round(x * 127)), t = f.uv[j].map((x) => Math.round(x * 65535)), key = `${k3(v)}|${m}|${t}|${f.part}`;
      if (!seen.has(key)) { seen.set(key, part.length); pos.push(...v); n8.push(...m); uv.push(...t); part.push(f.part); }
      return seen.get(key)!;
    });
    for (let j = 2; j < ids.length; j++) if (ids[0] !== ids[j] && ids[j] !== ids[j - 1] && ids[0] !== ids[j - 1]) idx.push(ids[0], ids[j - 1], ids[j]);
  });
  return { pos, n8, uv, part, idx };
}

const STEP = 1 / 400;
const head: any = { step: STEP, classes: [] }, data: Buffer[] = [];
let off = 0;
const push = (a: Int16Array | Int8Array | Uint16Array | Uint8Array) => {
  const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength), at = off, pad = (4 - (b.length % 4)) % 4;
  data.push(b, Buffer.alloc(pad));
  off += b.length + pad;
  return at;
};
const texture = ['models/planes/liveries.jpg'].find((f) => existsSync(f));
for (const [row, s] of SPECS.entries()) {
  const lods = [false, true].map((far) => {
    const b = build(s, far), m = weld(b.faces), n = m.part.length;
    if (n > 65535) throw new Error(`${s.id}: too many vertices`);
    const p = new Int16Array(n * 4);
    for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) p[i * 4 + k] = Math.round(m.pos[i * 3 + k] / STEP); p[i * 4 + 3] = m.part[i]; }
    const q = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) q[i * 4 + k] = m.n8[i * 3 + k];
    console.log(`${s.id} ${far ? 'far ' : 'near'}: ${n} vertices, ${m.idx.length / 3} triangles, span ${b.span.toFixed(1)} m, height ${b.top.toFixed(1)} m`);
    if (!far) {
      // The same plane as a model others can open: wearing models/planes/liveries.jpg, a saved picture of src/world/planeLivery.ts.
      const liv = [0, 1, 3][row];
      const glb = writeGlb([{ name: s.name, mat: 'livery', pos: m.pos.map((v) => +v.toFixed(4)), nrm: m.n8.map((v) => v / 127), uv: m.uv.map((v, i) => (i % 2 ? (v / 65535 + liv) / 4 : v / 65535)), idx: m.idx }],
        [{ name: 'livery', textured: true, roughness: 0.35 }], { png: texture ? readFileSync(texture) : undefined, mime: 'image/jpeg', copyright: 'CC0. From "Jet airplane" by weirdybeardyman (OpenGameArt, CC0)' });
      writeFileSync(`models/planes/${s.name}.glb`, glb);
      Object.assign(s, { lights: b.lights, span: +b.span.toFixed(2), top: +b.top.toFixed(2) });
    }
    return { verts: n, tris: m.idx.length / 3, pos: push(p), nrm: push(q), uv: push(new Uint16Array(m.uv)), idx: push(new Uint16Array(m.idx)) };
  });
  const { lights, span, top } = s as any;
  head.classes.push({ id: s.id, length: s.length, span, top, R: s.R, height: s.height, lights, lods });
}
let j = Buffer.from(JSON.stringify(head));
j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 32)]);
const h = Buffer.alloc(8);
h.write('PLN1', 0);
h.writeUInt32LE(j.length, 4);
const out = Buffer.concat([h, j, ...data]);
writeFileSync('public/planes.bin', out);
console.log(`public/planes.bin ${(out.length / 1024).toFixed(0)} KB`);
