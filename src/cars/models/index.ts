import type { CarDef } from '../catalog';
import type { BuiltCar, CarLook } from '../CarModel';
import { compactCar } from '../compact';
import { buildF1 } from './f1';
import { buildGunTruck } from './gunTruck';
import { buildTank } from './tank';

/**
 * Hand-built models (CarDef.model), already merged for draw calls; null for
 * the lofted cars. The truck's and the tank's turrets (and the tank's running
 * gear) are attached after the merge so they keep moving.
 */
export function buildModel(def: CarDef, look: CarLook, mounts: [number, number, number][], wheelRadius: number, suspRest: number): BuiltCar | null {
  if (def.model === 'f1') return compactCar(buildF1(def, look, mounts, wheelRadius, suspRest));
  if (def.model === 'gunTruck') {
    const { car, turret } = buildGunTruck(def, look, mounts, wheelRadius, suspRest);
    compactCar(car);
    car.root.add(turret);
    return car;
  }
  if (def.model === 'tank') {
    // Turret and running gear move: both join after the merge.
    const { car, turret, running } = buildTank(def, look, mounts, wheelRadius, suspRest);
    compactCar(car);
    car.root.add(turret, running);
    return car;
  }
  return null;
}
