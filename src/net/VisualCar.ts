import * as THREE from 'three/webgpu';
import { carById } from '../cars/catalog';
import { buildCar, defaultLook, type BuiltCar, type CarLook } from '../cars/CarModel';
import { bakedCar, loadCar } from '../cars/baked';
import { Distant } from '../cars/distant';

const SUSP_REST = 0.3;

/**
 * A car body with no physics: other players and ghost replays. Wheels sit
 * at rest height and spin from the reported speed.
 */
export class VisualCar {
  readonly root = new THREE.Group();
  car!: BuiltCar;
  private spin = 0;
  private distant: Distant | null = null;
  carId = '';
  color = -1;

  /** `extra`: anything else about its looks (a gang's tinted glass). */
  constructor(carId: string, color: number, private ghost = false, private extra: Partial<CarLook> = {}) {
    this.set(carId, color);
  }

  set(carId: string, color: number) {
    if (carId === this.carId && color === this.color) return;
    // The coarse body stands in until the full one has loaded.
    if (!carById(carId).model && !bakedCar(carId))
      loadCar(carId).then((b) => {
        if (!b || this.carId !== carId || !this.root.parent) return;
        const c = this.color;
        this.color = -1;
        this.set(carId, c);
      }, () => {});
    this.carId = carId;
    this.color = color;
    this.distant?.dispose();
    this.distant = null;
    if (this.car) {
      this.root.remove(this.car.root);
      this.car.root.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
    }
    const def = carById(carId);
    const look = { ...defaultLook(def), color, ...this.extra };
    const wb = def.wheelbase;
    const my = -0.12 - (def.style === 'suv' ? 0.08 : 0);
    const t = def.track / 2;
    const mounts: [number, number, number][] = [
      [t, my, wb * def.frontBias], [-t, my, wb * def.frontBias], [t, my, -wb * (1 - def.frontBias)], [-t, my, -wb * (1 - def.frontBias)],
    ];
    this.car = buildCar(def, look, mounts, def.wheelRadius, SUSP_REST);
    // Wheel centres at the body's resting ground line (custom models such as the F1 set their own sag).
    this.car.pivots.forEach((p) => (p.position.y = this.car.groundY + def.wheelRadius));
    if (this.ghost) {
      // Ghosts: see-through, no shadows, slight blue tint.
      this.car.root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.castShadow = false;
        // Some bodies use one material per group (an array): tint each of them.
        const ghostOf = (src: THREE.Material) => {
          const m = src.clone() as THREE.MeshStandardMaterial;
          m.transparent = true;
          m.opacity = 0.35;
          m.depthWrite = false;
          if ('emissive' in m) {
            m.emissive = new THREE.Color(0x3a7bff);
            m.emissiveIntensity = 0.5;
          }
          return m;
        };
        o.material = Array.isArray(o.material) ? o.material.map(ghostOf) : ghostOf(o.material as THREE.Material);
      });
    }
    this.root.add(this.car.root);
    if (!this.ghost) {
      this.distant = Distant.of(carId, color, this.car, wb * def.frontBias, wb * (1 - def.frontBias));
      this.distant?.addTo(this.root);
    }
  }

  /** Drops the shared simple body, before the rest is cleared away. */
  dispose() {
    this.distant?.dispose();
    this.distant = null;
  }

  /** `eye`: the camera, to pick the simple body from far off. */
  update(dt: number, speed: number, night: boolean, eye?: THREE.Vector3) {
    if (eye) this.distant?.update(this.root.position.x, this.root.position.y, this.root.position.z, eye, night);
    this.spin += (speed / carById(this.carId).wheelRadius) * dt;
    for (const s of this.car.spinners) s.rotation.x = this.spin;
    this.car.headLamp.emissiveIntensity = night ? 6 : 0.4;
    this.car.tailLamp.emissiveIntensity = night ? 2.5 : 0.6;
  }
}
