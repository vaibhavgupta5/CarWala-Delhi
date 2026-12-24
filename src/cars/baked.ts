/**
 * Car bodies built ahead of time by scripts/cars/build-cars.ts (public/cars/<id>.bin).
 *
 * File: u32 header length, JSON header, int16 positions (x, y, s - 4 m; steps of 1/q m), int16
 * normals, uint16 indices (per group). One group per material: the left half of the car, mirrored
 * on load, or (`single`) parts that exist once. s runs back from the front bumper.
 */
/**
 * A factory wheel, drawn from the front: a disc from the hub to the rim with windows cut through it.
 * Radii are fractions of the rim's radius, angles in degrees, depths in metres (0 = the rim's outer lip, negative = further in).
 */
export interface Wheel {
  /** Rim radius as a fraction of the tyre's, and tyre width (m). */
  rim: number;
  width: number;
  /** Repeats round the wheel. */
  n: number;
  /** Windows of one repeat: outlines of [angle, radius, corner radius (fraction)?]; angle 0 is a spoke's centre line or whatever suits. */
  windows: [number, number, number?][][];
  /** Face depth by radius: [r, depth]. */
  dish: [number, number][];
  /** Thickness of the spokes (m). */
  thick?: number;
  /** Colours: face, and (two-tone machined wheels) the sides of the windows and the barrel. */
  colour?: number;
  accent?: number;
  /** Metalness and roughness of the face (default: painted alloy). */
  metal?: number;
  rough?: number;
  /** A second, accent-coloured disc behind the face (diamond-cut alloys: bright spokes over a dark wheel): how far behind (m), and its own windows. */
  back?: { drop: number; windows: [number, number, number?][][] };
  /** Flat patches of another colour let into the dark disc behind the face (`back` is needed): corners of [angle, radius], per repeat. */
  inlay?: { colour: number; shapes: [number, number][][] };
  /** The hub cap's colour (default: the accent on steel wheels, else the face). */
  capColour?: 'face' | 'accent';
  /** Hub cap radius (fraction), and lug nuts: how many, on what radius, showing or not. */
  cap?: number;
  nuts?: [number, number];
  /** Plastic full cover rather than an alloy (no brake visible through deep windows). */
  steel?: boolean;
}
type V3 = [number, number, number];
export interface Table { a0: number; a1: number; na: number; b0: number; b1: number; nb: number; d: number[] }
export interface Baked {
  meta: {
    id: string; L: number; W: number; H: number; fo: number; wb: number;
    plates: { front?: { p: V3; n: V3; w: number; h: number }; rear?: { p: V3; n: V3; w: number; h: number } };
    head: V3; exhaust: V3[];
    driver: { hip: V3; wheel: V3; pedals: V3; lean: number };
    wheel: Wheel;
    aero: 'deck' | 'roof';
  };
  /** (Not in the coarse version.) */
  tables?: Record<'top' | 'side' | 'front' | 'rear', Table>;
  groups: { m: string; single: boolean; pos: Float32Array; nor: Float32Array; idx: Uint16Array }[];
}

const ready = new Map<string, Baked>(), waiting = new Map<string, Promise<Baked | null>>();

/** The built body for a car, once loaded; `far` = the coarse one traffic uses (all are loaded before play starts). */
export const bakedCar = (id: string) => ready.get(id) ?? null;
export const farCar = (id: string) => ready.get(`${id}.far`) ?? null;
/** Loads the coarse bodies of these cars. */
export const loadFar = (ids: string[]) => Promise.all(ids.map((id) => loadCar(`${id}.far`).catch(() => null)));

/** Loads a car's body (once). Resolves to null when the car has none (it then uses the old procedural body). */
export function loadCar(id: string): Promise<Baked | null> {
  let p = waiting.get(id);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}cars/${id}.bin`).then(async (r) => {
      // The dev server answers a missing file with the page itself.
      if (!r.ok || /html/.test(r.headers.get('content-type') ?? '')) return null;
      const b = parse(await r.arrayBuffer());
      ready.set(id, b);
      return b;
    });
    // A dropped connection may be tried again.
    p.catch(() => waiting.delete(id));
    waiting.set(id, p);
  }
  return p;
}

function parse(buf: ArrayBuffer): Baked {
  const len = new DataView(buf).getUint32(0, true);
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))) as Pick<Baked, 'meta' | 'tables'> & { q: number; nv: number; ni: number; groups: { m: string; single: boolean; v0: number; v: number; i0: number; i: number }[] };
  const o = 4 + len, P = new Int16Array(buf, o, h.nv * 3), N = new Int16Array(buf, o + h.nv * 6, h.nv * 3), I = new Uint16Array(buf, o + h.nv * 12, h.ni);
  return {
    meta: h.meta,
    tables: h.tables,
    groups: h.groups.map((g) => {
      const pos = new Float32Array(g.v * 3), nor = new Float32Array(g.v * 3), idx = new Uint16Array(g.i);
      for (let i = 0; i < g.v; i++) {
        const j = (g.v0 + i) * 3;
        pos[i * 3] = P[j] / h.q;
        pos[i * 3 + 1] = P[j + 1] / h.q;
        // z forwards from the front axle.
        pos[i * 3 + 2] = h.meta.fo - (P[j + 2] / h.q + 4);
        nor[i * 3] = N[j] / 32767;
        nor[i * 3 + 1] = N[j + 1] / 32767;
        nor[i * 3 + 2] = -N[j + 2] / 32767;
      }
      // Turning s into z mirrors the mesh: flip the winding.
      for (let i = 0; i < g.i; i += 3) {
        idx[i] = I[g.i0 + i];
        idx[i + 1] = I[g.i0 + i + 2];
        idx[i + 2] = I[g.i0 + i + 1];
      }
      return { m: g.m, single: g.single, pos, nor, idx };
    }),
  };
}

/**
 * The outline of a car on the road below it, as triangles facing down (x, y, z each), at height y or where the body's own lower edge is higher.
 * Bodies are open underneath, and only faces turned away from the sun cast shadows: without a belly
 * the sun would shine in through the roof and out on to the road, in bright patches.
 * `points`: x, y, z of the body's left half (those above `top` are left out: mirrors, roof).
 */
export function belly(points: ArrayLike<number>[], y: number, top = 0.9): number[] {
  const l: [number, number][] = [];
  for (const p of points) for (let i = 0; i < p.length; i += 3) if (p[i + 1] < top) l.push([p[i], p[i + 2]], [-p[i], p[i + 2]]);
  l.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const run = (q: [number, number][]) => {
    const h: [number, number][] = [];
    for (const p of q) {
      while (h.length > 1) {
        const [a, b] = [h[h.length - 2], h[h.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-4) break;
        h.pop();
      }
      h.push(p);
    }
    return h.slice(0, -1);
  };
  // A little above the body's edge and just inside it, so no light gets between the two.
  const h = [...run(l), ...run([...l].reverse())].map(([x, z]) => {
    let edge = 9;
    for (const p of points) for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i] - Math.abs(x)) < 0.1 && Math.abs(p[i + 2] - z) < 0.1) edge = Math.min(edge, p[i + 1]);
    return [x * 0.992, Math.max(y, Math.min(y + 0.3, edge)) + 0.04, z];
  }), out: number[] = [];
  for (let i = 1; i + 1 < h.length; i++) out.push(...h[0], ...h[i], ...h[i + 1]);
  return out;
}

/** Bilinear lookup (m); -9 where the car isn't. */
export function look(t: Table, a: number, b: number) {
  const u = Math.max(0, Math.min(t.na - 1.0001, ((a - t.a0) / (t.a1 - t.a0)) * (t.na - 1))), v = Math.max(0, Math.min(t.nb - 1.0001, ((b - t.b0) / (t.b1 - t.b0)) * (t.nb - 1)));
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const q = [t.d[j * t.na + i], t.d[j * t.na + i + 1], t.d[(j + 1) * t.na + i], t.d[(j + 1) * t.na + i + 1]];
  // Next to an edge of the car, the nearest point that is on it.
  if (q.some((k) => k < -8000)) return (q[(fu > 0.5 ? 1 : 0) + (fv > 0.5 ? 2 : 0)] < -8000 ? Math.max(...q) : q[(fu > 0.5 ? 1 : 0) + (fv > 0.5 ? 2 : 0)]) / 1000;
  return ((q[0] * (1 - fu) + q[1] * fu) * (1 - fv) + (q[2] * (1 - fu) + q[3] * fu) * fv) / 1000;
}
