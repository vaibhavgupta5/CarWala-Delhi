import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CarLook } from './CarModel';

/** What the bolt-on aero needs to know about the car it goes on. */
export interface AeroBase {
  add: (g: THREE.BufferGeometry, m: THREE.Material, parent?: THREE.Object3D, shadow?: boolean) => THREE.Mesh;
  placed: (g: THREE.BufferGeometry, pos: THREE.Vector3Like, look?: THREE.Vector3Like, scale?: THREE.Vector3Like, rot?: THREE.Euler) => THREE.BufferGeometry;
  paint: THREE.Material;
  carbon: THREE.Material;
  trim: THREE.Material;
  housing: THREE.Material;
  body: THREE.Object3D;
  look: CarLook;
  W: number;
  H: number;
  /** Body surfaces: front and rear ends (z), plan half-width, underside, flank and end faces. */
  b: { f: number; r: number; hw: (z: number) => number; bot: (z: number) => number; xAt: (z: number, y: number) => number; frontZ: (x: number, y: number) => number; rearZ: (x: number, y: number) => number };
  /** Aero goes on the boot lid (else on the roof's trailing edge). */
  boot: boolean;
  van: boolean;
  deckLen: number;
  /** z of the roof's trailing edge and its half-width there. */
  roofEnd: number;
  roofHalf: number;
  /** Height of the deck and of the roof at (x, z). */
  shellY: (x: number, z: number) => number;
  roofY: (x: number, z: number) => number;
  zF: number;
  zR: number;
  archR: number;
  /** Underside at the front and rear bumpers. */
  nBot: number;
  tBot: number;
}

/**
 * Rear wings, splitter and diffuser sets, side skirts. Every part is built in its own profile and
 * then bent onto the body surface vertex by vertex, so it follows the car it is fitted to.
 */
export function buildAero(o: AeroBase) {
  const { add, placed, paint, carbon, trim, housing, body, look, W, H, b, boot, van, deckLen, roofEnd, roofHalf, shellY, roofY, zF, zR, archR, nBot, tBot } = o;
  /** A 2D profile (u along the car, +u forward; v up) extruded across the car, centred on x = 0. */
  const across = (pts: [number, number][], span: number, steps = 24) => {
    const sh = new THREE.Shape(pts.map(([u, v]) => new THREE.Vector2(u, v)));
    const g = new THREE.ExtrudeGeometry(sh, { depth: span, steps, bevelEnabled: false, curveSegments: 10 });
    g.translate(0, 0, -span / 2);
    g.rotateY(-Math.PI / 2);
    return g;
  };
  /** A flat plate drawn in the (u, v) side plane, `t` thick, at x. */
  const sidePlate = (pts: [number, number][], t: number, x: number) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([u, v]) => new THREE.Vector2(u, v))), { depth: t, bevelEnabled: false, curveSegments: 10 });
    g.translate(0, 0, -t / 2);
    g.rotateY(-Math.PI / 2);
    g.translate(x, 0, 0);
    return g;
  };
  /** Moves each vertex from "height above the surface" to body space. */
  const conform = (g: THREE.BufferGeometry, surf: (x: number, z: number) => number, z0: number, fixedZ = false) => {
    g.translate(0, 0, z0);
    const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) P.setY(i, P.getY(i) + surf(P.getX(i), fixedZ ? z0 : P.getZ(i)));
    P.needsUpdate = true;
    g.computeVertexNormals();
    return g;
  };
  // Where the aero mounts: a deck lid's trailing third, or the roof edge.
  const mz = boot ? b.r + Math.min(0.2, deckLen * 0.3) : roofEnd + 0.05;
  const surf = boot ? shellY : roofY;
  const halfW = boot ? b.hw(mz) : roofHalf;
  const sp = look.spoiler;
  if (sp === 1) {
    // Lip: a thin painted kick along the trailing edge.
    const prof: [number, number][] = boot
      ? [[0.04, 0], [-0.085, 0], [-0.09, 0.032], [-0.06, 0.026], [0.04, 0.003]]
      : [[0.03, -0.004], [-0.11, -0.03], [-0.115, -0.012], [-0.07, 0.004], [0.03, 0.012]];
    add(conform(across(prof, halfW * 2 * 0.9), surf, mz, !boot), paint, body, false);
  } else if (sp === 2) {
    // Ducktail: a moulded upswept tail, concave on top, with a sharp trailing edge.
    const prof: [number, number][] = boot
      ? [[0.07, 0], [-0.16, 0], [-0.175, 0.072], [-0.15, 0.07], [-0.09, 0.046], [-0.02, 0.018], [0.07, 0.002]]
      : [[0.04, -0.006], [-0.19, -0.05], [-0.2, -0.02], [-0.15, 0.012], [-0.06, 0.02], [0.04, 0.018]];
    add(conform(across(prof, halfW * 2 * 0.94, 32), surf, mz, !boot), paint, body, false);
    if (!boot)
      for (const sx of [1, -1]) {
        // Winglets closing the ends of a roof spoiler.
        const fin = sidePlate([[0.04, -0.02], [-0.2, -0.06], [-0.2, -0.015], [0.02, 0.03]], 0.012, sx * halfW * 0.94);
        add(conform(fin, surf, mz, true), paint, body, false);
      }
  } else if (sp === 3 || sp === 4) {
    // GT wing: an inverted aerofoil (flat top, cambered underside) at an angle of attack,
    // a gurney flap, end plates, on swan-neck or pedestal mounts.
    const chord = Math.max(0.24, Math.min(0.34, W * 0.17));
    const span = halfW * 2 * (boot ? 0.96 : 0.92);
    const lift = boot ? (sp === 3 ? 0.27 + H * 0.03 : 0.2 + H * 0.025) : sp === 3 ? 0.14 : 0.1;
    const wz = mz - chord * 0.18;
    const wy = surf(0, wz) + lift;
    const wing = new THREE.Group();
    wing.position.set(0, wy, wz);
    body.add(wing);
    const c = chord;
    const foil = new THREE.Shape();
    foil.moveTo(c / 2, 0);
    foil.bezierCurveTo(c / 4, 0.012, -c / 4, 0.01, -c / 2, 0.012);
    foil.lineTo(-c / 2, 0.003);
    foil.bezierCurveTo(-c / 4, -0.028, c / 4, -0.036, c / 2, 0);
    const fg = new THREE.ExtrudeGeometry(foil, { depth: span, bevelEnabled: false, curveSegments: 14 });
    fg.translate(0, 0, -span / 2);
    fg.rotateY(-Math.PI / 2);
    const aoa = 0.13;
    const blade = add(fg, carbon, wing);
    blade.rotation.x = aoa;
    const flap = add(new THREE.BoxGeometry(span, 0.024, 0.005), trim, wing, false);
    // Gurney flap on the trailing edge (the blade's tail is lifted by the angle of attack).
    flap.position.set(0, 0.012 + Math.sin(aoa) * (c / 2) + 0.012, -Math.cos(aoa) * (c / 2));
    for (const sx of [1, -1]) {
      const ep = sidePlate([[c / 2 + 0.03, -0.07], [-c / 2 - 0.05, -0.1], [-c / 2 - 0.05, 0.075], [-c / 2 + 0.02, 0.09], [c / 2 - 0.02, 0.035], [c / 2 + 0.03, 0.0]], 0.009, sx * (span / 2 + 0.005));
      add(ep, carbon, wing, false);
    }
    const mx = span * (boot ? 0.3 : 0.34);
    for (const sx of [1, -1]) {
      const x = sx * mx;
      const foot = surf(x, boot ? wz : roofEnd + 0.05) - wy; // deck below the mount, in wing space
      if (sp === 3) {
        // Swan neck: rises ahead of the blade and hooks over it onto the top surface.
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, foot + 0.005, c * 0.42),
          new THREE.Vector3(0, foot * 0.45, c * 0.46),
          new THREE.Vector3(0, 0.05, c * 0.34),
          new THREE.Vector3(0, 0.075, c * 0.08),
          new THREE.Vector3(0, 0.045, -c * 0.12),
          new THREE.Vector3(0, 0.02, -c * 0.16),
        ]);
        const neck = new THREE.TubeGeometry(curve, 28, 0.024, 8).scale(0.42, 1, 1).translate(x, 0, 0);
        add(neck, housing, wing, false);
      } else {
        // Pedestal: a raked plate straight up into the blade's underside.
        const top = -0.012;
        const ped = sidePlate([[c * 0.3, foot], [-c * 0.2, foot], [-c * 0.06, top], [c * 0.2, top]], 0.014, x);
        add(ped, housing, wing, false);
      }
      // Mounting foot on the deck.
      const fz = sp === 3 ? c * 0.42 : c * 0.05;
      add(placed(new RoundedBoxGeometry(0.05, 0.012, 0.1, 2, 0.004), new THREE.Vector3(x, foot + 0.004, fz)), trim, wing, false);
    }
  }

  // Front splitter and rear diffuser, following the nose and tail in plan.
  const kit = look.bumper;
  if (kit > 0 && !van) {
    const ext = kit === 2 ? 0.085 : 0.045;
    const plate = (front: boolean) => {
      const y0 = front ? nBot : tBot;
      const zEdge = (x: number) => (front ? b.frontZ(x, y0 + 0.03) : b.rearZ(x, y0 + 0.03));
      const lim = front ? zF + archR + 0.04 : zR - archR - 0.04;
      const wHalf = b.hw(front ? b.f - 0.25 : b.r + 0.25) * 0.86;
      const pts: THREE.Vector2[] = [];
      const n = 18;
      for (let i = 0; i <= n; i++) {
        const x = -wHalf + (2 * wHalf * i) / n;
        let z = zEdge(x);
        z = front ? Math.max(z, lim) + ext : Math.min(z, lim) - ext * 0.6;
        pts.push(new THREE.Vector2(x, z));
      }
      const inner = front ? zEdge(0) - 0.3 : zEdge(0) + 0.3;
      pts.push(new THREE.Vector2(wHalf, inner), new THREE.Vector2(-wHalf, inner));
      const t = kit === 2 ? 0.018 : 0.014;
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: t, bevelEnabled: false });
      g.rotateX(Math.PI / 2);
      g.translate(0, y0 + 0.004, 0);
      add(g, carbon, body, false);
      return { wHalf, y0, zEdge };
    };
    const f = plate(true);
    if (kit === 2)
      for (const sx of [1, -1]) {
        // Splitter fences at the ends.
        const x = sx * (f.wHalf - 0.01);
        const z = Math.max(f.zEdge(x), zF + archR + 0.04);
        add(placed(new THREE.BoxGeometry(0.008, 0.055, 0.16), new THREE.Vector3(x, f.y0 + 0.03, z - 0.02)), carbon, body, false);
      }
    const r = plate(false);
    const fins = kit === 2 ? 5 : 3;
    const fh = kit === 2 ? 0.085 : 0.06;
    for (let i = 0; i < fins; i++) {
      const x = (i / (fins - 1) - 0.5) * r.wHalf * 1.3;
      const z = Math.min(r.zEdge(x), zR - archR - 0.04);
      add(placed(new THREE.BoxGeometry(0.008, fh, 0.22), new THREE.Vector3(x, r.y0 + 0.004 + fh / 2 - 0.012, z + 0.06)), carbon, body, false);
    }
  }

  // Side skirts: a strip under each sill between the arches, bent to the body's side.
  if (look.skirts > 0) {
    const carb = look.skirts === 2;
    const z0 = zF - archR - 0.025, z1 = zR + archR + 0.025;
    const len = z0 - z1;
    const hgt = carb ? 0.075 : 0.065, out = carb ? 0.035 : 0.022;
    for (const sx of [1, -1]) {
      const g = new THREE.BoxGeometry(out, hgt, len, 1, 1, 20);
      const P = g.attributes.position;
      for (let i = 0; i < P.count; i++) {
        const z = P.getZ(i) + (z0 + z1) / 2;
        const yb = b.bot(z);
        const side = b.xAt(z, yb + 0.06) - 0.008;
        const lx = P.getX(i) + out / 2; // 0 at the body, `out` at the outer face
        // Carbon blades kick out and down at the rear end, like a winglet.
        const flick = carb ? Math.max(0, 1 - (z - z1) / 0.25) * 0.02 : 0;
        P.setXYZ(i, sx * (side + lx + flick), P.getY(i) + yb - 0.012 - flick * 0.5, z);
      }
      g.computeVertexNormals();
      add(g, carb ? carbon : paint, body, false);
    }
  }
}
