import type { CarDef } from '../cars/catalog';

/** How a vehicle takes to water: drag on it, how much of its weight the water carries (of g, in a deep ford). */
export interface Wade {
  drag: number;
  lift: number;
}

const BY_STYLE: Partial<Record<CarDef['style'], Wade>> = {
  suv: { drag: 0.6, lift: 0.14 },
  van: { drag: 0.85, lift: 0.22 },
  bike: { drag: 0.75, lift: 0.04 },
  auto: { drag: 0.95, lift: 0.2 },
  coupe: { drag: 1.1, lift: 0.26 },
  muscle: { drag: 1.05, lift: 0.22 },
  super: { drag: 1.25, lift: 0.26 },
};
const SALOON: Wade = { drag: 1, lift: 0.26 }, TANK: Wade = { drag: 0.28, lift: 0.02 }, HEAVY: Wade = { drag: 0.5, lift: 0.05 };

/** Tall and heavy ones do best: the tank hardly notices, a hatchback half floats. */
export function wade(d: CarDef): Wade {
  return d.model === 'tank' ? TANK : d.armour || d.model === 'gunTruck' ? HEAVY : BY_STYLE[d.style] ?? SALOON;
}

const G = 9.81;
/**
 * What the water does to a car, as accelerations (m/s²): drag against its motion (with the square of the speed, and
 * the depth) and lift at each axle. Drag fades to nothing at a crawl, and the wheels keep most of the
 * weight, so whatever drives in can drive out.
 */
export function waterForce(w: Wade, front: number, rear: number, vx: number, vz: number, t: number, out: { x: number; z: number; front: number; rear: number }) {
  const h = Math.min(1.3, (front + rear) / 1.1), v = Math.hypot(vx, vz);
  const a = Math.min(15, w.drag * h * (0.055 * v * v + 0.2 * v));
  out.x = v > 0.01 ? (-vx / v) * a : 0;
  out.z = v > 0.01 ? (-vz / v) * a : 0;
  // It bobs: the two ends out of step, and more when it is moving through its own waves.
  const rock = 0.22 + Math.min(0.5, v * 0.06);
  out.front = G * w.lift * 0.5 * Math.min(1.2, front / 0.55) * (1 + rock * Math.sin(t * 5.1));
  out.rear = G * w.lift * 0.5 * Math.min(1.2, rear / 0.55) * (1 + rock * Math.sin(t * 5.1 + 2));
  return out;
}
