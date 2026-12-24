import * as THREE from 'three/webgpu';
import { attribute, positionLocal, step, uniform } from 'three/tsl';
import type { BuiltCar } from './CarModel';
import { carById } from './catalog';
import { farCar } from './baked';
import { realCar } from '../city/meshes';

/** Beyond this from the camera (m) the simple body takes over; it goes back a little nearer, so it never flickers. */
const OUT = 30, IN = 26;
const cache = new Map<string, NonNullable<ReturnType<typeof realCar>>>();
const paintMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.15 });
const fixedMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15 });
/** Lamp brightness (tail, head), by day or night. */
const tail = uniform(3), head = uniform(0);
{
  // The lamps are told by their colour: only tail lenses are pure red, only head lamps a warm white (at the front: the same lens at the back is the reversing lamp).
  const c = attribute<'vec3'>('color', 'vec3');
  const red = step(0.25, c.r).mul(step(c.g, 0.03)), warm = step(0.85, c.r).mul(step(0.01, c.r.sub(c.g))).mul(step(0, positionLocal.z));
  fixedMat.emissiveNode = c.mul(red.mul(tail).add(warm.mul(head)));
}

/**
 * The two-draw body traffic wears, for a rival, another player or a gang car once it is too far off
 * to tell: the full body is about 30 times the triangles and 20 times the draws.
 */
export class Distant {
  private readonly group = new THREE.Group();
  private readonly paint = paintMat();
  private far = false;

  private constructor(private car: BuiltCar, parts: NonNullable<ReturnType<typeof realCar>>, color: number, z: number) {
    this.paint.color.set(color);
    for (const m of [new THREE.Mesh(parts.tinted, this.paint), new THREE.Mesh(parts.fixed, fixedMat)]) {
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
    }
    this.group.position.set(0, car.groundY, z);
    this.group.visible = false;
  }

  /** For a car built with its axles at `front` and `rear` (m); null for bodies that have no simple version. */
  static of(id: string, color: number, car: BuiltCar, front: number, rear: number): Distant | null {
    const b = farCar(id);
    if (!b || carById(id).model) return null;
    let parts = cache.get(id);
    if (!parts) {
      const made = realCar(id);
      if (!made) return null;
      cache.set(id, (parts = made));
    }
    // The simple body is centred on its length; line its axles up with the car's.
    const mid = b.meta.L / 2 - b.meta.fo - b.meta.wb / 2;
    return new Distant(car, parts, color, (front - rear) / 2 - mid);
  }

  /** Adds it beside the full body (`root` holds both). */
  addTo(root: THREE.Object3D) {
    root.add(this.group);
  }

  update(x: number, y: number, z: number, eye: THREE.Vector3, night: boolean) {
    tail.value = night ? 13 : 3;
    head.value = night ? 4 : 0;
    const d = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
    const far = d > (this.far ? IN : OUT);
    if (far === this.far) return;
    this.far = far;
    this.group.visible = far;
    this.car.root.visible = !far;
  }

  /** (The shapes are shared between cars, so only its paint goes.) */
  dispose() {
    this.group.removeFromParent();
    this.paint.dispose();
  }
}

/** A speck of each of its materials, to build their shaders under the splash. */
export function distantSwatch() {
  const g = new THREE.BufferGeometry(), root = new THREE.Group();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.001, 0, 0, 0, 0.001, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(9).fill(1), 3));
  for (const m of [paintMat(), fixedMat]) {
    const o = new THREE.Mesh(g, m);
    o.castShadow = o.receiveShadow = true;
    root.add(o);
  }
  return root;
}
