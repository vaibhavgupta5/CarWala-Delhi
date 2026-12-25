/**
 * What a hit costs the car (0..1 of its health): `dv` is the speed it lost (m/s). Knocks under about
 * 10 km/h only scratch the paint; a flat-out smash costs a twelfth at most.
 */
export function hitDamage(dv: number, toughness: number) {
  return Math.min(0.08, (Math.max(0, dv - 3) * 0.0028 + Math.max(0, dv - 11) * 0.003) / (0.6 + toughness * 0.08));
}
