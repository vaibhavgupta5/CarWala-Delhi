// Stands in for the rivals' car models in scripts/race-bots.ts (see traffic-sim-hooks.mjs).
import * as THREE from 'three/webgpu';
export class VisualCar {
  dispose() {}
  root = new THREE.Group();
  car = { groundY: 0, root: new THREE.Group(), paint: {} };
  update() {}
}
/** (Gangs.ts: a gang car's marker.) */
export const skull = () => null;
export let dents = 0;
export function dentBody() {
  dents++;
}
