import * as THREE from 'three/webgpu';
import { flushInstances } from '../render/instancing';
import { SHADOW_LAYER } from '../render/layers';
import { animalMaterial, animalShadowMaterial, settleIdle, type AnimalKind, type AnimalMeshes } from './animals';

/** Shadows are drawn this near (m), and for animals this far outside the picture. */
const SHADOW_FAR = 60;
const SHADOW_REACH = 7;

/**
 * What an animal carries from frame to frame. Its slot changes (they are packed afresh every frame,
 * and near and far are separate meshes), so nothing may be read back from a slot.
 * dist: metres walked; still: seconds stood still so far; idle: the same, easing down on setting off.
 */
export interface Walk { dist: number; speed: number; idle: number; rnd: number; still: number; x: number; z: number; far: boolean; r: number; g: number; b: number }

const tint = new THREE.Color();
/** `id` picks the animal's own look and habits (not Math.random: the seeded traffic checks count its calls). */
export function newWalk(id: number, color: number, x: number, z: number): Walk {
  tint.setHex(color, THREE.SRGBColorSpace);
  return { dist: 0, speed: 0, idle: 0, rnd: (id * 0.618034) % 1, still: 0, x, z, far: false, r: tint.r, g: tint.g, b: tint.b };
}

/** Moves the gait on by one frame: metres walked, and seconds stood still, counting up. */
export function stepWalk(w: Walk, x: number, z: number, speed: number, dt: number) {
  const d = Math.hypot(x - w.x, z - w.z);
  w.x = x;
  w.z = z;
  // (A longer jump is the map's coordinates moving at a seam.)
  if (d < 2) w.dist = (w.dist + d) % 1000;
  w.still = speed > 0.03 ? 0 : w.still + dt;
  w.speed = speed;
  w.idle = settleIdle(w.idle, w.still, dt);
}

/** One instanced mesh whose first `n` slots are the animals to draw. */
class Slots {
  readonly mesh: THREE.InstancedMesh;
  private gait: THREE.InstancedBufferAttribute;
  n = 0;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, shadow: boolean) {
    this.gait = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.gait.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('gait', this.gait);
    const m = (this.mesh = new THREE.InstancedMesh(geo, mat, cap));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (!shadow) {
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    } else m.layers.set(SHADOW_LAYER);
    m.castShadow = shadow;
    m.receiveShadow = !shadow;
    m.frustumCulled = false;
    m.count = 0;
    m.visible = false;
  }
  add(at: THREE.Matrix4, w: Walk) {
    const i = this.n++, c = this.mesh.instanceColor;
    at.toArray(this.mesh.instanceMatrix.array, i * 16);
    this.gait.setXYZW(i, w.dist, w.speed, w.idle, w.rnd);
    if (c) c.setXYZ(i, w.r, w.g, w.b);
  }
  flush() {
    const n = (this.mesh.count = this.n);
    // Hidden when empty: an empty mesh still costs the renderer its share of work per object.
    this.mesh.visible = n > 0;
    this.n = 0;
    if (!n) return;
    flushInstances(this.mesh, n);
    this.gait.clearUpdateRanges();
    this.gait.addUpdateRange(0, n * 4);
    this.gait.needsUpdate = true;
  }
}

/** Draws one kind of animal: only those in view, close ones in full, distant ones coarse. */
export class Herd {
  private near: Slots;
  private far: Slots;
  private shadow: Slots;
  private ball = new THREE.Sphere();
  private farAt: number;
  constructor(kind: AnimalKind, m: AnimalMeshes, cap: number, root: THREE.Object3D) {
    const mat = animalMaterial(kind);
    this.near = new Slots(m.near, mat, cap, false);
    this.far = new Slots(m.far, mat, cap, false);
    this.shadow = new Slots(m.shadow, animalShadowMaterial(kind), cap, true);
    this.farAt = m.farAt;
    root.add(this.near.mesh, this.far.mesh, this.shadow.mesh);
  }
  put(w: Walk, at: THREE.Matrix4, half: readonly number[], view: THREE.Frustum, eye: THREE.Vector3) {
    const c = this.ball.center.setFromMatrixPosition(at);
    c.y += half[1];
    const d = c.distanceTo(eye);
    this.ball.radius = Math.hypot(half[1], half[2]) * 1.3;
    if (view.intersectsSphere(this.ball)) {
      // A band around the change, so one at that distance doesn't flicker between the two.
      w.far = d > this.farAt * (w.far ? 0.92 : 1);
      (w.far ? this.far : this.near).add(at, w);
    }
    this.ball.radius += SHADOW_REACH;
    if (d < SHADOW_FAR && view.intersectsSphere(this.ball)) this.shadow.add(at, w);
  }
  flush() {
    this.near.flush();
    this.far.flush();
    this.shadow.flush();
  }
}
