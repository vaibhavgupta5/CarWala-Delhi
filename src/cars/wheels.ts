import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { reflect, shared, type CarLook } from './CarModel';
import type { Wheel } from './baked';

/** Four wheels on steering/suspension pivots with their brakes. */
export function buildWheels(root: THREE.Group, look: CarLook, mounts: [number, number, number][], r: number, tireW: number, factory?: Wheel) {
  if (factory && look.rim === 0) return factoryWheels(root, look, mounts, r, factory);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const rimR = r * (factory?.rim ?? 0.74);
  const tireGeo = [1, -1].map((s) => tyreGeometry(r, rimR, tireW, s));
  const rimMat = reflect(new THREE.MeshPhysicalMaterial({ color: look.rimColor, metalness: 0.9, roughness: 0.22, clearcoat: 0.6 }), 1.1);
  const rimParts = rimGeometry(look.rim, rimR, tireW);
  const lip = new THREE.TorusGeometry(rimR * 0.99, 0.008, 6, 48).rotateY(Math.PI / 2).translate(tireW * 0.47, 0, 0);
  const discGeo = new THREE.CylinderGeometry(rimR * 0.8, rimR * 0.8, 0.028, 32).rotateZ(Math.PI / 2);
  const calGeo = caliperGeometry(rimR);
  const pivots: THREE.Group[] = [];
  const spinners: THREE.Group[] = [];
  mounts.forEach(([x, y, z], i) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    const spinner = new THREE.Group();
    const outer = x > 0 ? 1 : -1;
    const tyre = add(tireGeo[outer > 0 ? 0 : 1], shared.tire, spinner);
    tyre.scale.x = outer;
    for (const [g, kind] of rimParts) {
      const m = add(g, kind === 'face' ? rimMat : kind === 'nut' ? shared.chrome : shared.hub, spinner);
      m.scale.x = outer;
    }
    const lm = add(lip, shared.chrome, spinner, false);
    lm.scale.x = outer;
    pivot.add(spinner);
    // The disc spins with the wheel; the caliper stays put on the upright.
    add(discGeo, shared.disc, spinner, false);
    const cal = add(calGeo, shared.caliper, pivot, false);
    cal.scale.x = outer;
    cal.rotation.x = i < 2 ? -0.5 : Math.PI + 0.5;
    root.add(pivot);
    pivots.push(pivot);
    spinners.push(spinner);
  });
  return { pivots, spinners };
}

/**
 * Tyre by lathe: bead, sidewall bulge, rounded shoulders, a crown with two
 * grooves. UVs: u around, v from the inner to the outer bead (tread mid-band).
 */
function tyreGeometry(r: number, rimR: number, w: number, side = 1) {
  const h = w / 2;
  const pts: THREE.Vector2[] = [];
  const push = (rad: number, y: number) => pts.push(new THREE.Vector2(rad, y));
  // Closed towards the car (never seen from outside): an open tyre would cast a ring of a shadow.
  push(0.001, -h * 0.8);
  // Inner bead → inner sidewall → crown → outer sidewall → outer bead (y = axle).
  push(rimR * 0.99, -h * 0.86);
  push(rimR + (r - rimR) * 0.35, -h * 1.0);
  push(rimR + (r - rimR) * 0.7, -h * 1.02);
  push(r - 0.02, -h * 0.94);
  push(r - 0.004, -h * 0.8);
  push(r, -h * 0.6);
  push(r, -h * 0.22);
  push(r - 0.008, -h * 0.2);
  push(r - 0.008, -h * 0.12);
  push(r, -h * 0.1);
  push(r, h * 0.1);
  push(r - 0.008, h * 0.12);
  push(r - 0.008, h * 0.2);
  push(r, h * 0.22);
  push(r, h * 0.6);
  push(r - 0.004, h * 0.8);
  push(r - 0.02, h * 0.94);
  push(rimR + (r - rimR) * 0.7, h * 1.02);
  push(rimR + (r - rimR) * 0.35, h * 1.0);
  push(rimR * 0.99, h * 0.86);
  const g = new THREE.LatheGeometry(pts, 64);
  // Lathe axis is y; the wheel's axle is x (outer face at +x).
  g.rotateZ(-Math.PI / 2);
  // Map the texture: tread rows on the crown, lettering band on the outer sidewall.
  const uv = g.attributes.uv;
  const P = g.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const ax = P.getX(i) / h; // −1 inner … +1 outer
    const rad = Math.hypot(P.getY(i), P.getZ(i));
    let v: number;
    if (rad > r - 0.015) v = 0.3 + (ax + 1) * 0.2; // crown: the texture's middle rows
    else if (ax > 0) v = 0.02 + ((rad - rimR) / (r - rimR)) * 0.27; // outer sidewall: lettering band
    else v = 0.2;
    uv.setY(i, v);
    // Lettering reads the right way round on the left of the car; the right's wheels are mirrored.
    if (side > 0) uv.setX(i, 1 - uv.getX(i));
  }
  g.computeVertexNormals();
  return g;
}

function caliperGeometry(rimR: number) {
  const s = new THREE.Shape();
  const a0 = -0.55, a1 = 0.55;
  const ro = rimR * 0.86, ri = rimR * 0.6;
  s.absarc(0, 0, ro, a0, a1, false);
  s.absarc(0, 0, ri, a1, a0, true);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.062, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 2, curveSegments: 10 });
  // Shape in the wheel plane (y, z); extrusion along the axle.
  g.rotateY(Math.PI / 2);
  g.translate(-0.044, 0, 0);
  g.rotateX(Math.PI / 2);
  return g;
}

type RimPart = [THREE.BufferGeometry, 'face' | 'hub' | 'nut'];

/** Rim per style, outer face at +x (mirrored for the right side by scale). */
function rimGeometry(style: number, r: number, tireW: number): RimPart[] {
  const face = tireW * 0.44;
  const out: RimPart[] = [];
  // Barrel with a stepped outer lip and a dished face behind the spokes.
  const barrel = new THREE.LatheGeometry([
    new THREE.Vector2(r * 0.97, -tireW * 0.45), new THREE.Vector2(r * 0.97, face - 0.03), new THREE.Vector2(r * 1.0, face - 0.012),
    new THREE.Vector2(r * 1.0, face), new THREE.Vector2(r * 0.93, face - 0.004), new THREE.Vector2(r * 0.9, face - 0.03),
  ], 48).rotateZ(-Math.PI / 2);
  out.push([barrel, 'face']);
  // Hub, centre cap, lug nuts.
  out.push([new THREE.CylinderGeometry(r * 0.26, r * 0.3, 0.05, 24).rotateZ(Math.PI / 2).translate(face - 0.03, 0, 0), 'face']);
  out.push([new THREE.CylinderGeometry(r * 0.11, r * 0.12, 0.02, 20).rotateZ(Math.PI / 2).translate(face, 0, 0), 'hub']);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    out.push([new THREE.CylinderGeometry(0.011, 0.011, 0.02, 6).rotateZ(Math.PI / 2).translate(face - 0.005, Math.cos(a) * r * 0.19, Math.sin(a) * r * 0.19), 'nut']);
  }
  /** Tapered, concave spoke from the hub out to the lip (extruded trapezoid, tilted outwards). */
  const spoke = (n: number, wIn: number, wOut: number, depth: number, twist = 0, offset = 0, split = 0) => {
    for (let i = 0; i < n; i++) {
      for (const sp of split ? [-split, split] : [0]) {
        const s = new THREE.Shape();
        const r0 = r * 0.24, r1 = r * 0.93;
        s.moveTo(-wIn / 2 + sp * 0.3, r0);
        s.lineTo(wIn / 2 + sp * 0.3, r0);
        s.lineTo(wOut / 2 + sp, r1);
        s.lineTo(-wOut / 2 + sp, r1);
        s.closePath();
        const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 2 });
        // Shape is in the (z, y) wheel plane; extrusion goes along the axle.
        g.rotateY(Math.PI / 2);
        g.translate(face - depth - 0.012, 0, 0);
        // Concavity: hub sits deeper than the lip.
        const P = g.attributes.position;
        for (let k = 0; k < P.count; k++) {
          const rad = Math.hypot(P.getY(k), P.getZ(k));
          P.setX(k, P.getX(k) - (1 - rad / r) * 0.035);
        }
        g.rotateX((i / n) * Math.PI * 2 + offset);
        if (twist) {
          // Turbine blades: shear each spoke round the axle with radius.
          for (let k = 0; k < P.count; k++) {
            const y = P.getY(k), z = P.getZ(k);
            const rad = Math.hypot(y, z);
            const a = Math.atan2(z, y) + twist * (rad / r);
            P.setY(k, Math.cos(a) * rad);
            P.setZ(k, Math.sin(a) * rad);
          }
        }
        g.computeVertexNormals();
        out.push([g, 'face']);
      }
    }
  };
  switch (style) {
    case 0:
    case 5:
      spoke(5, r * 0.2, r * 0.3, 0.03);
      break;
    case 1:
      spoke(10, r * 0.05, r * 0.07, 0.02, 0.35);
      spoke(10, r * 0.05, r * 0.07, 0.02, -0.35);
      break;
    case 2: {
      // (From the rim inwards, so its faces look out of the car.)
      const disc = new THREE.LatheGeometry([
        new THREE.Vector2(r * 0.93, face - 0.03), new THREE.Vector2(r * 0.85, face - 0.02), new THREE.Vector2(r * 0.62, face - 0.035),
        new THREE.Vector2(r * 0.55, face - 0.03), new THREE.Vector2(r * 0.25, face - 0.045),
      ], 40).rotateZ(-Math.PI / 2);
      out.push([disc, 'face']);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        out.push([new THREE.CylinderGeometry(r * 0.07, r * 0.07, 0.012, 14).rotateZ(Math.PI / 2).translate(face - 0.026, Math.cos(a) * r * 0.72, Math.sin(a) * r * 0.72), 'hub']);
      }
      break;
    }
    case 3:
      spoke(12, r * 0.06, r * 0.16, 0.025, 0.6);
      break;
    default:
      spoke(5, r * 0.12, r * 0.1, 0.03, 0, 0, r * 0.06);
  }
  return out.map(([g, k]) => [g.index ? g.toNonIndexed() : g, k]);
}

const steelMats = new Map<string, THREE.Material>();
let patched: THREE.Material | null = null;
const inlaidMat = () => (patched ??= reflect(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.3, roughness: 0.4 }), 0.7));

/** The wheel a car left the factory with, from its drawing in the car's spec. */
function factoryWheels(root: THREE.Group, look: CarLook, mounts: [number, number, number][], r: number, w: Wheel) {
  const R = r * w.rim, half = w.width / 2, face = half * 0.92;
  // A colour picked in the garage wins over the factory's.
  const stock = look.rimColor === 0xc8ccd2;
  const metal = w.metal ?? 0.85, rough = w.rough ?? 0.28;
  const mat = reflect(new THREE.MeshPhysicalMaterial({ color: stock ? (w.colour ?? 0xb9bdc1) : look.rimColor, metalness: metal, roughness: rough, clearcoat: metal > 0.5 ? 0.5 : 0.15 }), 1);
  const key = `${w.accent ?? w.colour ?? 0x9a9ea2}`;
  let side = steelMats.get(key);
  if (!side) steelMats.set(key, (side = reflect(new THREE.MeshStandardMaterial({ color: w.accent ?? w.colour ?? 0x9a9ea2, metalness: 0.55, roughness: 0.4 }), 0.7)));
  const rad = (d: number) => (d * Math.PI) / 180;
  const depth = (q: number) => {
    const d = w.dish;
    let i = 0;
    while (i < d.length - 2 && q > d[i + 1][0]) i++;
    const u = Math.max(0, Math.min(1, (q - d[i][0]) / (d[i + 1][0] - d[i][0] || 1)));
    return d[i][1] + (d[i + 1][1] - d[i][1]) * (u * u * (3 - 2 * u));
  };
  const thick = w.thick ?? 0.022;
  const geo = (p: number[], n?: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    if (n) g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    else g.computeVertexNormals();
    return g;
  };
  // (radius, along the axle) profiles. Listed from the outer edge to the middle, they face outwards.
  const lathe = (pts: [number, number][], seg = 40) => new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), seg).rotateZ(-Math.PI / 2);
  // One disc with windows cut through it, `off` along the axle from the face.
  const layer = (windows: Wheel['windows'], off: number) => {
    // Windows: straight runs between the outline's corners, corners rounded.
    const holes: THREE.Vector2[][] = [];
    for (let k = 0; k < w.n; k++)
      for (const win of windows) {
        const P = win.map(([a, q, c]) => ({ v: new THREE.Vector2(Math.sin(rad(a + (360 / w.n) * k)) * q * R, Math.cos(rad(a + (360 / w.n) * k)) * q * R), c: (c ?? 0.03) * R }));
        const out: THREE.Vector2[] = [];
        P.forEach((p, i) => {
          const a = P[(i + P.length - 1) % P.length].v, b = P[(i + 1) % P.length].v, da = a.clone().sub(p.v), db = b.clone().sub(p.v);
          const la = Math.min(p.c, da.length() * 0.45), lb = Math.min(p.c, db.length() * 0.45), p0 = p.v.clone().addScaledVector(da.normalize(), la), p1 = p.v.clone().addScaledVector(db.normalize(), lb);
          for (const t of [0, 0.25, 0.5, 0.75, 1]) out.push(new THREE.Vector2((1 - t) ** 2 * p0.x + 2 * t * (1 - t) * p.v.x + t * t * p1.x, (1 - t) ** 2 * p0.y + 2 * t * (1 - t) * p.v.y + t * t * p1.y));
        });
        if (THREE.ShapeUtils.area(out) > 0) out.reverse();
        holes.push(out);
      }
    // The face: rings and spokes sampled on a polar grid would waste triangles; triangulate the outline
    // with a few rings of extra points so the dish follows its profile.
    const top: number[] = [], topN: number[] = [], wall: number[] = [];
    const push = (x: number, y: number) => {
      const q = Math.hypot(x, y) / R, e = 0.02, sl = (depth(q + e) - depth(q - e)) / (2 * e * R), u = q > 1e-4 ? [x / (q * R), y / (q * R)] : [0, 0];
      const l = Math.hypot(sl, 1);
      top.push(face + off + depth(q), y, x);
      topN.push(1 / l, (-sl * u[1]) / l, (-sl * u[0]) / l);
    };
    const tri = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, lvl: number) => {
      // Split long triangles so the dish is followed.
      const L = [a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)], m = Math.max(...L);
      if (lvl < 7 && m > R * 0.15) {
        const i = L.indexOf(m), [p, q, o] = i === 0 ? [a, b, c] : i === 1 ? [b, c, a] : [c, a, b], h = p.clone().add(q).multiplyScalar(0.5);
        tri(p, h, o, lvl + 1);
        tri(h, q, o, lvl + 1);
        return;
      }
      for (const v of [a, b, c]) push(v.x, v.y);
    };
    // Inside and outside the windows the disc is a plain turned shape: smooth, and cheap.
    const circle = (q: number) => Array.from({ length: 40 }, (_, i) => new THREE.Vector2(Math.sin((i / 40) * Math.PI * 2) * R * q, Math.cos((i / 40) * Math.PI * 2) * R * q));
    const radii = holes.flat().map((p) => p.length() / R), lo = Math.min(...radii, 0.95) - 0.015, hi = Math.max(...radii, 0) + 0.015;
    const turned = (q0: number, q1: number) => {
      const n = Math.max(1, Math.round((q1 - q0) / 0.05));
      return lathe(Array.from({ length: n + 1 }, (_, i): [number, number] => { const q = q1 + ((q0 - q1) * i) / n; return [q * R, face + off + depth(q)]; }));
    };
    const hub = lo > 0.08, rim = hi < 0.93, parts: THREE.BufferGeometry[] = [];
    if (hub) parts.push(turned(0, lo));
    if (rim) parts.push(turned(hi, 0.95));
    if (holes.length) {
      const ring = circle(rim ? hi : 0.95).reverse(), cuts = hub ? [...holes, circle(lo)] : holes, all = [...ring, ...cuts.flat()];
      for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(ring, cuts)) tri(all[a], all[c], all[b], 0);
    }
    for (const h of holes)
      h.forEach((p, i) => {
        const q = h[(i + 1) % h.length], xp = face + off + depth(p.length() / R), xq = face + off + depth(q.length() / R);
        wall.push(xp, p.y, p.x, xq, q.y, q.x, xq - thick, q.y, q.x, xp, p.y, p.x, xq - thick, q.y, q.x, xp - thick, p.y, p.x);
      });
    if (top.length) parts.push(geo(top, topN));
    const whole = mergeGeometries(parts.map((g) => {
      const q = g.index ? g.toNonIndexed() : g;
      q.deleteAttribute('uv');
      return q;
    }));
    return { face: whole, wall: geo(wall) };
  };
  const { face: faceGeo, wall: wallGeo } = layer(w.windows, 0), behind = w.back ? layer(w.back.windows, -w.back.drop) : null;
  /** The disc behind with the patches lying on it, coloured by vertex: still one draw. */
  const inlaid = (disc: THREE.BufferGeometry, drop: number) => {
    const p: number[] = [], nor: number[] = [], up = drop * 0.55;
    for (let k = 0; k < w.n; k++)
      for (const s of w.inlay!.shapes) {
        const q = s.map(([a, b]) => { const t = rad(a + (360 / w.n) * k); return [face - drop + up + depth(b), Math.cos(t) * b * R, Math.sin(t) * b * R]; });
        for (let i = 1; i + 1 < q.length; i++) {
          const [a, b, c] = [q[0], q[i], q[i + 1]], turn = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
          for (const v of turn > 0 ? [a, b, c] : [a, c, b]) p.push(...v), nor.push(1, 0, 0);
        }
      }
    const all = mergeGeometries([disc, geo(p, nor)]), n = all.attributes.position.count, m = disc.attributes.position.count, col = new Float32Array(n * 3);
    const dark = new THREE.Color(w.accent ?? w.colour ?? 0x9a9ea2), bright = new THREE.Color(w.inlay!.colour);
    for (let i = 0; i < n; i++) (i < m ? dark : bright).toArray(col, i * 3);
    return all.setAttribute('color', new THREE.BufferAttribute(col, 3));
  };
  const edge = face + depth(0.95), lip = lathe([[R * 0.95, edge], [R * 0.975, half * 0.98 - 0.002], [R * 1.0, half * 0.99], [R * 1.012, half * 0.97], [R * 1.012, half * 0.86]].reverse() as [number, number][]);
  const barrel = lathe([[R * 0.99, -half * 0.9], [R * 0.9, -half * 0.55], [R * 0.9, edge - thick - 0.01], [R * 0.95, edge - 0.001]].reverse() as [number, number][], 32);
  const bits: [THREE.BufferGeometry, THREE.Material, boolean][] = [[faceGeo, mat, true], [lip, mat, false], [wallGeo, side, false], [barrel, side, false]];
  if (behind) bits.push(w.inlay ? [inlaid(behind.face, w.back!.drop), inlaidMat(), false] : [behind.face, side, false], [behind.wall, side, false]);
  if (w.cap) {
    const q = w.cap * R, x = face + depth(0);
    bits.push([lathe([[q, x - 0.004], [q * 0.97, x + 0.006], [q * 0.75, x + 0.009], [0, x + 0.01]], 20), (w.capColour ? w.capColour === 'accent' : w.steel) ? side : mat, false]);
  }
  if (w.nuts)
    for (let i = 0; i < w.nuts[0]; i++) {
      const a = (i / w.nuts[0]) * Math.PI * 2, q = w.nuts[1] * R;
      bits.push([new THREE.CylinderGeometry(0.0095, 0.0105, 0.016, 6).rotateZ(-Math.PI / 2).translate(face + depth(w.nuts[1]) + 0.005, Math.cos(a) * q, Math.sin(a) * q), shared.chrome, false]);
    }
  const disc = new THREE.CylinderGeometry(R * 0.76, R * 0.76, 0.024, 28).rotateZ(Math.PI / 2).translate(Math.min(0.02, face + Math.min(...w.dish.map((d) => d[1])) - thick - (w.back?.drop ?? 0) - 0.03), 0, 0), cal = caliperGeometry(R * 0.92);
  const tyres = [1, -1].map((s) => tyreGeometry(r, R, w.width, s));
  const pivots: THREE.Group[] = [], spinners: THREE.Group[] = [];
  mounts.forEach(([x, y, z], i) => {
    const pivot = new THREE.Group(), spinner = new THREE.Group(), out = x > 0 ? 1 : -1;
    pivot.position.set(x, y, z);
    const put = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, sh: boolean) => {
      const q = new THREE.Mesh(g, m);
      q.castShadow = sh;
      q.receiveShadow = true;
      q.scale.x = out;
      parent.add(q);
      return q;
    };
    put(tyres[out > 0 ? 0 : 1], shared.tire, spinner, true);
    for (const [g, m, sh] of bits) put(g, m, spinner, sh);
    put(disc, shared.disc, spinner, false);
    const c = put(cal, w.steel ? shared.hub : shared.disc, pivot, false);
    c.rotation.x = i < 2 ? -0.5 : Math.PI + 0.5;
    pivot.add(spinner);
    root.add(pivot);
    pivots.push(pivot);
    spinners.push(spinner);
  });
  return { pivots, spinners };
}
