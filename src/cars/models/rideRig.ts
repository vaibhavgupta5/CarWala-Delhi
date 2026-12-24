import * as THREE from 'three/webgpu';
import type { P3 } from './surf';

/** The body group, wheel pivots and spinners of a bike or auto, at the sim's mounts. */
export function rideRig(mounts: [number, number, number][], wheelRadius: number, suspRest: number, bodyZ = 0) {
  const root = new THREE.Group(), body = new THREE.Group(), pivots: THREE.Group[] = [], spinners: THREE.Group[] = [];
  const groundY = mounts[0][1] - suspRest * 0.62 - wheelRadius;
  body.position.set(0, groundY, bodyZ);
  root.add(body);
  for (const m of mounts) {
    const pv = new THREE.Group(), sp = new THREE.Group();
    pv.position.set(...m);
    pv.add(sp);
    root.add(pv);
    pivots.push(pv);
    spinners.push(sp);
  }
  return { root, body, pivots, spinners, groundY };
}

/**
 * A steered front end. The game turns the front pivot about the vertical and slides it up and
 * down; a fork turns about its raked steering axis and slides along it, so the pivot's matrix is
 * worked out from those two numbers here. Everything is given in body space at rest.
 *
 * `fork` holds what moves with the wheel (sliders, mudguard), `bars` what only turns (yokes, lamp,
 * handlebar). Both live under the pivot, which keeps them out of the merged static body, and hold
 * geometry in body space, so dents land where they should.
 */
export function steerRig(pivot: THREE.Group, body: THREE.Group, axle: P3, head: P3, axis: P3, slide: 'axis' | 'up') {
  const off = body.position.clone(), A = new THREE.Vector3(...axis).normalize(), P0 = new THREE.Vector3(...head).add(off), rest = new THREE.Vector3(...axle).add(off);
  const fork = new THREE.Group(), bars = new THREE.Group(), turn = new THREE.Matrix4(), inv = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const toRoot = new THREE.Matrix4().makeTranslation(off), toBody = new THREE.Matrix4().makeTranslation(-off.x, -off.y, -off.z);
  pivot.add(fork, bars);
  fork.position.copy(off).sub(rest);
  /** The bars' turn about the steering axis, in body space. */
  const steer = new THREE.Matrix4();
  pivot.updateMatrix = () => {
    q.setFromAxisAngle(A, pivot.rotation.y);
    const d = pivot.position.y - rest.y;
    p.copy(rest);
    if (slide === 'axis') p.addScaledVector(A, d / A.y);
    else p.y += d;
    p.sub(P0).applyQuaternion(q).add(P0);
    pivot.matrix.compose(p, q, one);
    pivot.matrixWorldNeedsUpdate = true;
    turn.makeTranslation(P0).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-P0.x, -P0.y, -P0.z));
    inv.copy(pivot.matrix).invert();
    steer.multiplyMatrices(toBody, turn).multiply(toRoot);
  };
  bars.updateMatrix = () => {
    bars.matrix.multiplyMatrices(inv, turn).multiply(toRoot);
    bars.matrixWorldNeedsUpdate = true;
  };
  pivot.updateMatrix();
  const w = new THREE.Matrix4();
  /** From body space into the pivot's own space (for parts that hang from it but stay with the body). */
  const intoPivot = () => w.multiplyMatrices(inv, toRoot);
  return { fork, bars, steer: () => steer, intoPivot };
}

let blob: THREE.Texture | null = null;
/** The soft patch of shadow under a ride (CarView fades it as the vehicle leans away from the road). */
export function contactShadow(parent: THREE.Object3D, w: number, l: number, z = 0) {
  if (!blob) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!, grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    grd.addColorStop(0, 'rgba(0,0,0,0.6)');
    grd.addColorStop(0.5, 'rgba(0,0,0,0.35)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    blob = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false }));
  m.position.set(0, 0.015, z);
  m.renderOrder = -1;
  m.name = 'contact-shadow';
  parent.add(m);
}

/** A commercial or private number plate on two lines (Indian three-wheelers and motorcycles). */
export function squarePlate(text: string, yellow: boolean) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const g = c.getContext('2d')!, parts = text.trim().split(/\s+/), cut = Math.ceil(parts.length / 2);
  g.fillStyle = yellow ? '#f0b400' : '#f4f4ee';
  g.fillRect(0, 0, 256, 160);
  g.strokeStyle = '#151515';
  g.lineWidth = 7;
  g.beginPath();
  g.roundRect(7, 7, 242, 146, 12);
  g.stroke();
  g.fillStyle = '#151515';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 66px "Arial Narrow", Arial, sans-serif';
  g.fillText(parts.slice(0, cut).join(' '), 128, 48, 216);
  g.fillText(parts.slice(cut).join(' '), 128, 116, 216);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.45 });
}
