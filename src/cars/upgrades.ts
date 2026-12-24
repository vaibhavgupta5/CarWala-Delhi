import type { SimBridge } from '../sim/SimBridge';
import type { CarDef } from './catalog';
import type { CarLook } from './CarModel';

export type UpgradeKey = 'engine' | 'turbo' | 'nitro' | 'gearbox' | 'suspension' | 'brakes' | 'tires' | 'weight';

export interface UpgradeDef {
  key: UpgradeKey;
  label: string;
  /** Price per level (index 0 = first upgrade). Scaled by the car's class. */
  price: number[];
  /** One line per level, stock first: "Name: what it does". */
  desc: string[];
}

export const UPGRADES: UpgradeDef[] = [
  { key: 'engine', label: 'Engine', price: [2800, 7000, 15400], desc: ['Stock: factory tune', 'Street tune: +8% torque', 'Sport cams: +17% torque', 'Race build: +28% torque, higher redline'] },
  { key: 'turbo', label: 'Turbo', price: [6300, 16800], desc: ['None: naturally aspirated', 'Small turbo: +14% torque', 'Big turbo: +30% torque, more lag'] },
  { key: 'nitro', label: 'Nitro', price: [2100, 5600, 11200], desc: ['None: no bottle fitted', '1 bottle: 4 s of boost', '2 bottles: 6 s, faster refill', '3 bottles: 9 s, stronger shot'] },
  { key: 'gearbox', label: 'Gearbox', price: [2450, 6300], desc: ['Stock: 0.25 s shifts', 'Quick-shift: 0.14 s shifts', 'Sequential: 0.07 s, close ratios'] },
  { key: 'suspension', label: 'Suspension', price: [2100, 4900, 10500], desc: ['Stock: comfort springs', 'Sport springs: +15% stiffer', 'Coilovers: +30%, 30 mm lower', 'Race dampers: +50%, stiff anti-roll'] },
  { key: 'brakes', label: 'Brakes', price: [1750, 4200, 8400], desc: ['Stock: factory pads', 'Performance pads: +12% force', 'Big discs: +25% force', 'Carbon-ceramic: +40% force'] },
  { key: 'tires', label: 'Tyres', price: [1400, 3500, 7700], desc: ['Stock: road tyres', 'Sticky: +4% grip', 'Semi-slick: +8% grip', 'Competition: +12% grip'] },
  { key: 'weight', label: 'Weight', price: [2100, 5600, 12600], desc: ['Stock: full trim', 'Strip interior: −4% mass', 'Carbon panels: −9% mass', 'Race shell: −15% mass'] },
];

/** Name and note of an upgrade level, split from its desc line. */
export function levelText(u: UpgradeDef, level: number) {
  const [name, note = ''] = u.desc[level].split(/:\s*/, 2);
  return { name, note };
}

export const COMPOUND_NAMES = ['Street', 'Racing', 'Drift', 'Rally', 'Off-road'];
export const COMPOUND_PRICE = 1700;

export interface OwnedCar {
  upgrades: Record<UpgradeKey, number>;
  look: CarLook;
  /** Chosen tyre compound, or −1 for the car's default. */
  compound: number;
  /** Mechanical damage 0..1 (repair in the garage). */
  damage: number;
  /**
   * Highest level bought per part. Lower levels (and the stock part) can be
   * refitted for free; older saves only have `upgrades`, which counts as bought.
   */
  bought?: Partial<Record<UpgradeKey, number>>;
  /** Tyre compounds bought for this car (the factory one is always free). */
  compounds?: number[];
}

export const noUpgrades = (): Record<UpgradeKey, number> => ({
  engine: 0, turbo: 0, nitro: 0, gearbox: 0, suspension: 0, brakes: 0, tires: 0, weight: 0,
});

/** Highest level of a part this car owns (fitted or bought before). */
export const boughtLevel = (o: OwnedCar, k: UpgradeKey) => Math.max(o.upgrades[k], o.bought?.[k] ?? 0);

/** Cost to go from what's bought to `level` (0 when already owned). */
export function costTo(def: CarDef, o: OwnedCar, u: UpgradeDef, level: number) {
  let n = 0;
  for (let l = boughtLevel(o, u.key); l < level; l++) n += upgradePrice(def, u, l);
  return n;
}

/** Fits a part at `level`, recording the purchase. */
export function fitLevel(o: OwnedCar, k: UpgradeKey, level: number) {
  o.bought = { ...(o.bought ?? {}), [k]: Math.max(boughtLevel(o, k), level) };
  o.upgrades[k] = level;
}

export type StatKey = 'speed' | 'accel' | 'handling' | 'braking' | 'nitro';
export const STAT_KEYS: StatKey[] = ['speed', 'accel', 'handling', 'braking', 'nitro'];
export const STAT_LABELS: Record<StatKey, string> = { speed: 'Top speed', accel: 'Acceleration', handling: 'Handling', braking: 'Braking', nitro: 'Nitro' };
/** Ratings run 0..100 for a stock supercar; upgrades can take them past it (bars stop at STAT_MAX). */
export const STAT_MAX = 120;

/** Per compound (COMPOUND_NAMES order): handling and braking change against street tyres. */
const COMPOUND_FX: [number, number][] = [[0, 0], [0.8, 0.5], [-0.6, -0.3], [-0.2, -0.2], [-0.5, -0.3]];

/**
 * Garage ratings for a build, 0..~120: the car's hand-set stats moved by the
 * same multipliers applyCar feeds the sim (torque and mass for speed and
 * acceleration, springs, grip and mass for handling, brake force for braking,
 * the nitro spec for nitro). Relative, for comparing parts; not a lap time.
 */
export function buildStats(def: CarDef, up: Record<UpgradeKey, number>, compound: number): Record<StatKey, number> {
  const T = [1, 1.08, 1.17, 1.28][up.engine] * [1, 1.14, 1.3][up.turbo];
  const M = [1, 0.96, 0.91, 0.85][up.weight];
  const base = def.params.compound ?? 0;
  const c = compound < 0 ? base : compound;
  const fx = [COMPOUND_FX[c][0] - COMPOUND_FX[base][0], COMPOUND_FX[c][1] - COMPOUND_FX[base][1]];
  const brake0 = Math.max(1, Math.min(10, ((def.params.brake ?? 5200) / (def.params.mass ?? 1200) - 2) * 2.6)) * (def.params.grip ?? 1);
  const speed = def.stats.speed + (Math.cbrt(T) - 1) * 16 - (up.gearbox === 2 ? 0.3 : 0);
  const accel = def.stats.accel + (T / M - 1) * 4.5 + [0, 0.25, 0.5][up.gearbox] + [0, 0.1, 0.2, 0.3][up.tires];
  const handling = def.stats.handling + [0, 0.4, 0.9, 1.4][up.suspension] + [0, 0.35, 0.7, 1.05][up.tires] + [0, 0.15, 0.35, 0.6][up.weight] + fx[0] - (up.turbo === 2 ? 0.2 : 0);
  const braking = brake0 + [0, 0.6, 1.2, 1.9][up.brakes] + [0, 0.2, 0.4, 0.6][up.tires] + [0, 0.2, 0.45, 0.75][up.weight] + fx[1];
  const nitro = [0, 3, 5.6, 8.9][up.nitro];
  const r = (v: number) => Math.max(0, Math.round(v * 10));
  return { speed: r(speed), accel: r(accel), handling: r(handling), braking: r(braking), nitro: r(nitro) };
}

export function upgradePrice(def: CarDef, u: UpgradeDef, level: number) {
  // Class multiplier: the same curve as before the Dec 2026 price cut (car prices fell ~30% too).
  const k = 0.8 + Math.min(2.2, def.price / 42000);
  return Math.round((u.price[level] * k) / 100) * 100;
}

export const repairPrice = (def: CarDef, damage: number) => Math.round((300 + damage * (1500 + def.price * 0.03)) / 10) * 10;

/** Nitro: seconds of boost per full tank and boost strength. */
export function nitroSpec(level: number) {
  return level <= 0 ? { capacity: 0, power: 0, refill: 0 } : { capacity: 2 + level * 2.2, power: 0.35 + level * 0.1, refill: 0.05 + level * 0.03 };
}

/**
 * Applies a car model and its upgrades to the simulation: body size and
 * wheel layout first (that rebuilds the chassis), then every parameter.
 */
export function applyCar(sim: SimBridge, def: CarDef, owned: OwnedCar, drivingPreset = 0) {
  const u = owned.upgrades;
  const ride = owned.look.ride - [0, 0.01, 0.03, 0.045][u.suspension];
  const wb = def.wheelbase;
  // Two- and three-wheelers: their own wheel layout, balance and limits in the sim (ride.rs).
  const ride_kind = def.style === 'bike' ? 1 : def.style === 'auto' ? 2 : 0;
  sim.setParamByKey('ride_kind', ride_kind);
  sim.setCarDims({
    half: [def.width / 2 - 0.08, 0.32, def.length / 2 - 0.12],
    wbFront: wb * def.frontBias,
    wbRear: wb * (1 - def.frontBias),
    track: def.track / 2,
    mountY: -0.12 - ride - (def.style === 'suv' ? 0.08 : 0),
    wheelRadius: def.wheelRadius,
  });
  // Start from the sim's defaults so nothing carries over, then the player's assist preset.
  sim.resetParams();
  sim.applyPreset(drivingPreset);
  const p: Record<string, number> = { ride_kind, ...def.params };
  // Arcade: quicker rack, more lock kept at speed and stickier tyres, so the car
  // goes where it's pointed (0.83 g at 110 km/h instead of 0.75; 110 m radius, was 125).
  const arcade = drivingPreset === 0;
  if (arcade) {
    p.steer_rate = p.steer_rate ?? 4.5;
    p.hs_steer = p.hs_steer ?? 0.38;
  }
  const torque = p.torque ?? 290;
  p.torque = torque * [1, 1.08, 1.17, 1.28][u.engine] * [1, 1.14, 1.3][u.turbo];
  p.redline = (p.redline ?? 7000) + [0, 0, 200, 500][u.engine];
  if (u.turbo === 2) p.engine_inertia = (p.engine_inertia ?? 0.16) * 1.25;
  p.shift_time = [0.25, 0.14, 0.07][u.gearbox];
  if (u.gearbox === 2) p.final_drive = (p.final_drive ?? 4.1) * 1.06;
  const spring = [1, 1.15, 1.3, 1.5][u.suspension];
  p.spring_f = (p.spring_f ?? 34000) * spring;
  p.spring_r = (p.spring_r ?? 30000) * spring;
  p.arb_f = (def.params.arb_f ?? 9000) * [1, 1.2, 1.5, 2][u.suspension];
  p.arb_r = (def.params.arb_r ?? 5000) * [1, 1.2, 1.5, 2][u.suspension];
  p.brake = (p.brake ?? 5200) * [1, 1.12, 1.25, 1.4][u.brakes];
  p.grip = Math.min(1.5, (p.grip ?? 1) * [1, 1.04, 1.08, 1.12][u.tires] * (arcade ? 1.15 : 1));
  p.mass = (p.mass ?? 1200) * [1, 0.96, 0.91, 0.85][u.weight];
  if (owned.compound >= 0) p.compound = owned.compound;
  for (const [k, v] of Object.entries(p)) sim.setParamByKey(k, v);
}
