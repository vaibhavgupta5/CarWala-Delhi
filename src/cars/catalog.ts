/**
 * Original cars, each in the spirit of a segment you see on Delhi roads.
 * Display names are the reference car's real name with the first letter of the
 * brand changed (the owner's choice; parody-style, still close to real
 * trademarks, so review before publishing). Bodies and styling are our own
 * designs, not replicas, but sizes and side-profile proportions follow the
 * reference vehicle:
 * dimensions, wheelbase, track, tyre size and ground clearance from published
 * specs, and the glasshouse/bonnet/deck layout from side-view blueprints or
 * estimates around them. The references are noted on each car. India's five
 * best-sellers of 2025 (Dzire, Creta, Nexon, Wagon R, Ertiga) were measured off
 * side-view photos, scaled by their published length and height.
 * `params` are sim parameter keys (crates/carwala-sim/src/params.rs).
 */

export type BodyStyle = 'hatch' | 'sedan' | 'suv' | 'coupe' | 'muscle' | 'super' | 'van' | 'bike' | 'auto';

/** Two- and three-wheelers: own body builder, and the bike leans into corners. */
export const isRide = (c: { style: BodyStyle }) => c.style === 'bike' || c.style === 'auto';

/**
 * Measured side profile (metres), read off the reference vehicle's side-view
 * blueprint: positions are distances from the front or rear extremity, heights
 * from the ground. Overrides the body style's generic proportions.
 */
export interface Shape {
  /** Top of the nose at the front bumper. */
  noseH: number;
  /** Windscreen base: distance from the front, and height. */
  wsFront: number;
  wsH: number;
  /** Top of the windscreen (roof front edge), distance from the front. */
  roofFront: number;
  /** Roof rear edge, distance from the rear. */
  roofRear: number;
  /** Base of the rear window (or tailgate glass), distance from the rear, and the deck/tail height there. */
  rwRear: number;
  deckH: number;
  /** Bottom edge of the side windows. */
  belt: number;
  /** Body underside between the wheels (ground clearance plus sill). */
  sill?: number;
}

export interface CarDef {
  /** Nitro bottles fitted at the factory (an upgrade level); none otherwise. */
  nitro?: number;
  id: string;
  name: string;
  tagline: string;
  price: number;
  style: BodyStyle;
  /** Overall length, width, roof height (m), wheelbase, track width, wheel radius. */
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  track: number;
  wheelRadius: number;
  /** Fraction of the wheelbase ahead of the centre of the body. */
  frontBias: number;
  color: number;
  /** Real-proportion side profile (see Shape); the style's generic one when absent. */
  shape?: Shape;
  /**
   * Body form overrides: plan-view exponents (front, rear; higher is squarer),
   * cross-section [above waist, below, tumblehome, glasshouse] and glasshouse
   * width at the belt and roof as fractions of the body. Boxy off-roaders use high values.
   */
  form?: { plan?: [number, number]; section?: [number, number, number, number]; narrow?: [number, number] };
  params: Record<string, number>;
  /** Engine output multiplier on top of the sim's torque (below the sim's 100 N·m floor). */
  power?: number;
  /** Real kerb weight (kg) to show when the sim mass is held up by its floor. */
  kerb?: number;
  /** Armour plate: divides crash damage, stops bullets and sticks, and gives the car its real weight (`kerb`) against traffic. */
  armour?: number;
  /** Own procedural model instead of the lofted body (src/cars/models): open-wheel racer, military patrol truck, main battle tank. */
  model?: 'f1' | 'gunTruck' | 'tank';
  /** Stats shown in the garage, 0..10 (derived from params by hand). */
  stats: { speed: number; accel: number; handling: number; toughness: number };
}

/** Asphalt-style car class from price: D (starters) up to S (supercars). Thresholds follow the Dec 2026 price cut (~30%). */
export function carClass(c: CarDef): 'D' | 'C' | 'B' | 'A' | 'S' {
  return c.price < 10500 ? 'D' : c.price < 24500 ? 'C' : c.price < 42000 ? 'B' : c.price < 84000 ? 'A' : 'S';
}

/** Performance rating shown on the class badge (roughly 150–900). */
export function carRating(c: CarDef) {
  const s = c.stats;
  return Math.round(80 + (s.speed * 1.5 + s.accel * 1.3 + s.handling * 1.1 + s.toughness * 0.3) * 20);
}

export const CARS: CarDef[] = [
  {
    // Proportions: 800-class city hatch.
    id: 'chhotu', name: 'Naruti 800', tagline: 'Every Delhi family had one. Tiny, nimble, fearless.', price: 0, style: 'hatch',
    length: 3.335, width: 1.44, height: 1.405, wheelbase: 2.175, track: 1.21, wheelRadius: 0.254, frontBias: 0.523, color: 0xd9d4c7,
    shape: { noseH: 0.68, wsFront: 0.98, wsH: 0.86, roofFront: 1.73, roofRear: 0.155, rwRear: 0.04, deckH: 0.88, belt: 0.88, sill: 0.29 },
    form: { plan: [7, 9], section: [5, 8, 0.05, 5.5], narrow: [0.92, 0.84] },
    params: { mass: 820, torque: 150, redline: 6800, drive: 0, final_drive: 4.4, grip: 0.96, drag: 0.6, downforce: 0.05, brake: 3400, spring_f: 26000, spring_r: 24000 },
    stats: { speed: 3, accel: 3, handling: 6, toughness: 3 },
  },
  {
    // Bajaj RE-class CNG auto-rickshaw: 2635 x 1300 x 1710 mm, 2000 mm wheelbase, 1150 mm rear track,
    // 4.00-8 tyres, 375 kg + driver and luggage, 236 cc single. A real three-wheeler in the sim (ride.rs):
    // one wheel in front, weight up high and towards the back, soft springs; it lifts the inside rear
    // wheel in a fast tight turn and goes over if that's kept up. ~57 km/h flat out.
    id: 'tuktuk', name: 'Gajaj RE Compact', tagline: 'Meter se nahi chalega, bhaiya. Three wheels, zero fear, every gali.', price: 4200, style: 'auto', kerb: 375,
    length: 2.635, width: 1.3, height: 1.71, wheelbase: 2.0, track: 1.15, wheelRadius: 0.225, frontBias: 0.51, color: 0x0b7a38,
    params: { mass: 460, torque: 18, redline: 4300, drive: 1, final_drive: 5.5, grip: 0.84, drag: 1.2, downforce: 0, brake: 520, handbrake: 260, spring_f: 6000, spring_r: 12500, com_y: 0.05, arb_f: 0, arb_r: 600, engine_inertia: 0.01, engine_brake: 4, max_steer: 38 },
    stats: { speed: 1, accel: 2, handling: 4, toughness: 2 },
  },
  {
    // Classic 350-class single: 2145 x 785 x 1090 mm, 1390 mm wheelbase, 19"/18" spoked wheels, 195 kg,
    // 349 cc long-stroke single, 20 hp / 27 N·m (more here, for a quick launch), ~115 km/h; 270 kg with the
    // rider. A real two-wheeler in the sim (ride.rs): both wheels on the centre line (no track), it leans
    // up to ~41° into corners, slides its tail on the rear brake, and falls over in a hard crash.
    id: 'bullet', name: 'Koyal Enfield Classic 350', tagline: 'Dug-dug-dug. The thump every gali knows before it sees you.', price: 5600, style: 'bike', kerb: 195,
    length: 2.145, width: 0.785, height: 1.09, wheelbase: 1.39, track: 0, wheelRadius: 0.33, frontBias: 0.5, color: 0x5a1416,
    params: { mass: 270, torque: 40, redline: 6000, drive: 1, final_drive: 5, grip: 1.04, drag: 0.62, downforce: 0, brake: 900, handbrake: 320, spring_f: 5600, spring_r: 6200, com_y: -0.07, arb_f: 0, arb_r: 0, engine_inertia: 0.012, engine_brake: 7, max_steer: 34 },
    stats: { speed: 4, accel: 5, handling: 7, toughness: 1 },
  },
  {
    // Microvan proportions: 3.37 m long, 1.41 m wide, 1.64 m tall, 1.84 m wheelbase,
    // front axle under the front seats (cab-over), 12-inch wheels.
    id: 'dabba', name: 'Naruti Omni', tagline: 'Seats eight if nobody breathes. School run, kirana run, baraat run.', price: 6300, style: 'van',
    length: 3.37, width: 1.41, height: 1.64, wheelbase: 1.84, track: 1.21, wheelRadius: 0.268, frontBias: 0.58, color: 0xf4f4f2,
    params: { mass: 860, torque: 135, redline: 6000, drive: 1, final_drive: 4.9, grip: 0.9, drag: 0.85, downforce: 0.02, brake: 3200, spring_f: 24000, spring_r: 26000 },
    stats: { speed: 2, accel: 2, handling: 3, toughness: 5 },
  },
  {
    // Wagon R (3rd gen, 2019-): 3655 x 1620 x 1675 mm, 2435 mm wheelbase, 165/70 R14, ~850 kg, 1.2 91 PS / 114 Nm.
    // Side profile measured off a CarDekho side-view photo (scaled by length and height): upright tall-boy, vertical tailgate.
    id: 'wagonr', name: 'Naruti Wagon R', tagline: 'Tall-boy, tiny bonnet, room for a fridge. Delhi\'s office-goer.', price: 8400, style: 'hatch',
    length: 3.655, width: 1.62, height: 1.675, wheelbase: 2.435, track: 1.42, wheelRadius: 0.293, frontBias: 0.537, color: 0xa51f24,
    shape: { noseH: 0.95, wsFront: 0.8, wsH: 1.08, roofFront: 1.33, roofRear: 0.15, rwRear: 0.06, deckH: 1.15, belt: 1.1, sill: 0.27 },
    form: { plan: [6.5, 10], section: [5, 9, 0.04, 6], narrow: [0.94, 0.88] },
    params: { mass: 850, torque: 190, redline: 6200, drive: 0, final_drive: 4.3, grip: 0.95, drag: 0.68, downforce: 0.04, brake: 3600, spring_f: 26000, spring_r: 25000 },
    stats: { speed: 3, accel: 4, handling: 4, toughness: 3 },
  },
  {
    // Dzire (4th gen, Nov 2024-), India's best-seller in 2025: 3995 x 1735 x 1525 mm, 2450 mm wheelbase, 185/65 R15,
    // ~960 kg, 1.2 three-cylinder 82 PS / 112 Nm. Side profile measured off a CarDekho side-view photo: short bonnet, high stubby boot.
    id: 'dzire', name: 'Naruti Dzire', tagline: 'India\'s best-seller. Every second taxi, every first family car.', price: 10500, style: 'sedan',
    length: 3.995, width: 1.735, height: 1.525, wheelbase: 2.45, track: 1.48, wheelRadius: 0.311, frontBias: 0.493, color: 0x3d5a73,
    shape: { noseH: 0.8, wsFront: 1.08, wsH: 1.05, roofFront: 1.82, roofRear: 0.96, rwRear: 0.28, deckH: 1.1, belt: 1.08, sill: 0.26 },
    params: { mass: 960, torque: 200, redline: 6400, drive: 0, final_drive: 4.1, grip: 0.98, drag: 0.58, downforce: 0.08, brake: 4200, spring_f: 27000, spring_r: 26000 },
    stats: { speed: 4, accel: 4, handling: 5, toughness: 4 },
  },
  {
    // Proportions: Tiago EV-class electric hatch.
    id: 'bijli', name: 'Bata Tiago EV', tagline: 'Silent, instant torque. The scooter-killer.', price: 12600, style: 'hatch',
    length: 3.769, width: 1.677, height: 1.536, wheelbase: 2.4, track: 1.41, wheelRadius: 0.292, frontBias: 0.46, color: 0x2a8fd1,
    shape: { noseH: 0.78, wsFront: 1.2, wsH: 0.97, roofFront: 2.146, roofRear: 0.34, rwRear: 0.05, deckH: 0.96, belt: 0.96, sill: 0.285 },
    params: { mass: 1350, torque: 330, redline: 9200, drive: 0, final_drive: 3.4, grip: 1.0, drag: 0.58, downforce: 0.1, brake: 4800, engine_inertia: 0.06 },
    stats: { speed: 5, accel: 7, handling: 5, toughness: 5 },
  },
  {
    // Ertiga (2nd gen, 2022 facelift): 4395 x 1735 x 1690 mm, 2740 mm wheelbase, 185/65 R15, ~1180 kg, 1.5 103 PS / 137 Nm.
    // Side profile measured off a CarDekho side-view photo: long roof, floating D-pillar, near-upright tailgate.
    id: 'ertiga', name: 'Naruti Ertiga', tagline: 'Seven seats, CNG tank, airport run at 4 am. The cabbie\'s choice.', price: 15400, style: 'suv',
    length: 4.395, width: 1.735, height: 1.69, wheelbase: 2.74, track: 1.51, wheelRadius: 0.311, frontBias: 0.514, color: 0x5a1a1f,
    shape: { noseH: 0.96, wsFront: 0.91, wsH: 1.17, roofFront: 1.76, roofRear: 0.27, rwRear: 0.19, deckH: 1.3, belt: 1.11, sill: 0.29 },
    form: { plan: [5, 8], section: [4, 8, 0.06, 4.5] },
    params: { mass: 1180, torque: 240, redline: 6200, drive: 0, final_drive: 4.2, grip: 0.95, drag: 0.76, downforce: 0.05, brake: 4800, spring_f: 30000, spring_r: 32000 },
    stats: { speed: 4, accel: 3, handling: 4, toughness: 6 },
  },
  {
    // Proportions: City-class sedan.
    id: 'badshah', name: 'Gonda City', tagline: 'The wedding-baraat favourite. Big boot, big presence.', price: 17500, style: 'sedan',
    length: 4.574, width: 1.748, height: 1.489, wheelbase: 2.6, track: 1.49, wheelRadius: 0.305, frontBias: 0.526, color: 0x1d1f22,
    shape: { noseH: 0.8, wsFront: 1.32, wsH: 1.0, roofFront: 2.13, roofRear: 1.28, rwRear: 0.55, deckH: 1.0, belt: 0.99, sill: 0.285 },
    params: { mass: 1250, torque: 250, redline: 6600, drive: 0, final_drive: 4.0, grip: 1.0, drag: 0.62, downforce: 0.15, brake: 5000 },
    stats: { speed: 5, accel: 4, handling: 5, toughness: 6 },
  },
  {
    // Nexon (2023 facelift): 3995 x 1804 x 1620 mm, 2498 mm wheelbase, 215/60 R16, 208 mm clearance, ~1280 kg,
    // 1.2 turbo 120 PS / 170 Nm (0-100 in ~12 s). Side profile measured off a CarDekho side-view photo: coupe-like roof, raked screens.
    id: 'nexon', name: 'Bata Nexon', tagline: 'Five-star tough, sub-four-metre SUV. Climbs kerbs like stairs.', price: 21000, style: 'suv',
    length: 3.995, width: 1.804, height: 1.62, wheelbase: 2.498, track: 1.53, wheelRadius: 0.332, frontBias: 0.481, color: 0x55306e,
    shape: { noseH: 0.94, wsFront: 1.05, wsH: 1.13, roofFront: 1.81, roofRear: 0.24, rwRear: 0.2, deckH: 1.2, belt: 1.14, sill: 0.31 },
    form: { plan: [5, 8], section: [4.2, 8, 0.06, 4.5] },
    params: { mass: 1280, torque: 290, redline: 5800, drive: 0, final_drive: 4.0, grip: 0.97, drag: 0.8, downforce: 0.05, brake: 5200, spring_f: 34000, spring_r: 32000 },
    stats: { speed: 5, accel: 5, handling: 5, toughness: 7 },
  },
  {
    // Creta (2nd gen, 2024 facelift): 4330 x 1790 x 1635 mm, 2610 mm wheelbase, 215/60 R17, 190 mm clearance, ~1330 kg,
    // 1.5 turbo 160 PS / 253 Nm. Side profile measured off a CarDekho side-view photo: long flat roof, chrome window line kicking up at the C-pillar.
    id: 'creta', name: 'Byundai Creta', tagline: 'The default "we\'ve made it" SUV. Turbo, sunroof, light bar.', price: 24500, style: 'suv',
    length: 4.33, width: 1.79, height: 1.635, wheelbase: 2.61, track: 1.55, wheelRadius: 0.345, frontBias: 0.498, color: 0x1f3b36,
    shape: { noseH: 0.93, wsFront: 1.3, wsH: 1.13, roofFront: 2.14, roofRear: 0.33, rwRear: 0.24, deckH: 1.21, belt: 1.15, sill: 0.3 },
    form: { plan: [6, 9], section: [4.8, 8, 0.05, 5] },
    params: { mass: 1330, torque: 400, redline: 6300, drive: 0, final_drive: 4.2, grip: 1.04, drag: 0.78, downforce: 0.06, brake: 5600, spring_f: 36000, spring_r: 34000 },
    stats: { speed: 6, accel: 6, handling: 5, toughness: 7 },
  },
  {
    // Proportions: Scorpio-N-class SUV.
    id: 'shera', name: 'Nahindra Scorpio-N', tagline: 'Sits above the traffic, goes over the potholes.', price: 28000, style: 'suv',
    length: 4.662, width: 1.917, height: 1.82, wheelbase: 2.75, track: 1.58, wheelRadius: 0.382, frontBias: 0.513, color: 0x6b6f4a,
    shape: { noseH: 1.12, wsFront: 1.47, wsH: 1.3, roofFront: 2.184, roofRear: 0.119, rwRear: 0.05, deckH: 1.3, belt: 1.3, sill: 0.33 },
    form: { plan: [8, 10], section: [6, 10, 0.04, 6], narrow: [0.93, 0.87] },
    params: { mass: 1900, torque: 420, redline: 5200, drive: 2, final_drive: 4.3, grip: 0.95, drag: 0.95, downforce: 0.05, brake: 6200, compound: 4, spring_f: 42000, spring_r: 40000 },
    stats: { speed: 5, accel: 5, handling: 3, toughness: 9 },
  },
  {
    // Thar (2nd gen, 2020+, hard top): 3985 x 1820 x 1844 mm, 2450 mm wheelbase, 255/65 R18, 226 mm clearance,
    // ~1750 kg, 2.0 turbo 150 PS / 320 Nm, 4x4. Short upright bonnet, near-vertical windscreen, flat roof,
    // slab sides and a tailgate-mounted spare wheel.
    id: 'thar', name: 'Nahindra Thar', tagline: 'Hard top, 4x4, spare on the back. Delhi\'s favourite weekend flex.', price: 31500, style: 'suv',
    length: 3.985, width: 1.82, height: 1.844, wheelbase: 2.45, track: 1.52, wheelRadius: 0.394, frontBias: 0.543, color: 0x8e1b1b,
    shape: { noseH: 1.08, wsFront: 1.02, wsH: 1.26, roofFront: 1.4, roofRear: 0.1, rwRear: 0.06, deckH: 1.26, belt: 1.26, sill: 0.42 },
    form: { plan: [14, 16], section: [8, 12, 0.02, 10], narrow: [0.97, 0.93] },
    params: { mass: 1750, torque: 380, redline: 5500, drive: 2, final_drive: 4.3, grip: 0.93, drag: 1.05, downforce: 0.03, brake: 5800, compound: 4, spring_f: 38000, spring_r: 36000 },
    stats: { speed: 4, accel: 5, handling: 3, toughness: 10 },
  },
  {
    // Fortuner (2nd gen facelift): 4795 x 1855 x 1835 mm, 2745 mm wheelbase, 265/60 R18, 225 mm clearance,
    // ~2100 kg, 2.8 diesel 204 PS / 500 Nm, 4x4. Long flat bonnet, big chrome grille, tall flat-roofed seven-seater.
    id: 'fortuner', name: 'Royota Fortuner', tagline: 'Black, tinted, seven seats and a sticker on the back. The neta-ji special.', price: 38500, style: 'suv',
    length: 4.795, width: 1.855, height: 1.835, wheelbase: 2.745, track: 1.545, wheelRadius: 0.388, frontBias: 0.553, color: 0x15171a,
    shape: { noseH: 1.08, wsFront: 1.62, wsH: 1.27, roofFront: 2.38, roofRear: 0.22, rwRear: 0.12, deckH: 1.24, belt: 1.27, sill: 0.37 },
    form: { plan: [6, 9], section: [5, 9, 0.05, 5], narrow: [0.92, 0.85] },
    params: { mass: 2100, torque: 560, redline: 4600, drive: 2, final_drive: 4.0, grip: 0.96, drag: 0.98, downforce: 0.05, brake: 6600, compound: 4, spring_f: 44000, spring_r: 42000 },
    stats: { speed: 6, accel: 5, handling: 4, toughness: 10 },
  },
  {
    // Proportions: Polo GTI-class hot hatch.
    id: 'toofan', name: 'Wolkswagen Polo GTI', tagline: 'Turbo rally hatch. Gravel, mud, Ring Road — all the same.', price: 42000, style: 'hatch',
    length: 4.074, width: 1.751, height: 1.431, wheelbase: 2.549, track: 1.5, wheelRadius: 0.313, frontBias: 0.47, color: 0xe2e5e8,
    shape: { noseH: 0.72, wsFront: 1.26, wsH: 0.93, roofFront: 2.093, roofRear: 0.366, rwRear: 0.05, deckH: 0.95, belt: 0.95, sill: 0.263 },
    params: { mass: 1250, torque: 400, redline: 7400, drive: 2, final_drive: 4.2, grip: 1.05, drag: 0.65, downforce: 0.45, brake: 5600, compound: 3, awd_front: 0.45 },
    stats: { speed: 6, accel: 8, handling: 8, toughness: 6 },
  },
  {
    // Proportions: GR86-class coupe.
    id: 'kitsune', nitro: 1, name: 'Royota GR86', tagline: 'Light, rear-drive, balanced. Built to go sideways.', price: 49000, style: 'coupe',
    length: 4.265, width: 1.775, height: 1.31, wheelbase: 2.575, track: 1.535, wheelRadius: 0.315, frontBias: 0.494, color: 0xc8102e,
    shape: { noseH: 0.58, wsFront: 1.39, wsH: 0.92, roofFront: 2.116, roofRear: 1.149, rwRear: 0.242, deckH: 0.95, belt: 0.9, sill: 0.25 },
    params: { mass: 1180, torque: 360, redline: 8200, drive: 1, final_drive: 4.1, grip: 1.0, rear_grip: 0.92, drag: 0.6, downforce: 0.35, brake: 5400, compound: 2, lsd_lock: 0.6 },
    stats: { speed: 7, accel: 7, handling: 8, toughness: 4 },
  },
  {
    // Proportions: Mustang GT-class muscle car.
    id: 'aandhi', nitro: 1, name: 'Gord Mustang GT', tagline: 'Big V8, rear tyres that never last. The black storm.', price: 63000, style: 'muscle',
    length: 4.811, width: 1.915, height: 1.397, wheelbase: 2.718, track: 1.61, wheelRadius: 0.347, frontBias: 0.506, color: 0x121212,
    shape: { noseH: 0.78, wsFront: 1.98, wsH: 1.0, roofFront: 2.788, roofRear: 1.173, rwRear: 0.164, deckH: 1.0, belt: 1.0, sill: 0.263 },
    params: { mass: 1700, torque: 620, redline: 6400, drive: 1, final_drive: 3.6, grip: 1.0, rear_grip: 0.95, drag: 0.72, downforce: 0.2, brake: 6000, lsd_lock: 0.5 },
    stats: { speed: 8, accel: 8, handling: 5, toughness: 7 },
  },
  {
    // Proportions: Huracán-class mid-engine supercar.
    id: 'raftaar', nitro: 2, name: 'Bamborghini Huracán', tagline: 'Mid-engine missile. Too fast for Chandni Chowk. Try anyway.', price: 126000, style: 'super',
    length: 4.52, width: 1.933, height: 1.165, wheelbase: 2.62, track: 1.644, wheelRadius: 0.337, frontBias: 0.469, color: 0xf2a900,
    shape: { noseH: 0.44, wsFront: 1.18, wsH: 0.8, roofFront: 2.034, roofRear: 1.686, rwRear: 0.957, deckH: 0.98, belt: 0.82, sill: 0.2 },
    // Wedge nose, sharp-edged flanks.
    form: { plan: [2.8, 5], section: [3.6, 6, 0.1, 3] },
    params: { mass: 1420, torque: 680, redline: 8800, drive: 2, final_drive: 3.7, grip: 1.12, drag: 0.55, downforce: 1.6, brake: 7400, compound: 1, awd_front: 0.3 },
    stats: { speed: 10, accel: 10, handling: 9, toughness: 4 },
  },
  {
    // Military light patrol vehicle, in the spirit of the Indian Army's armoured light specialist vehicles
    // (Armado class: ~4.4 x 1.96 x 1.98 m, ~2.5 t, 3.2 turbo-diesel 215 hp / 500 Nm, 318/80 R17 run-flats).
    // Original armoured-cab body; 2.98 m wheelbase and 1.66 m track estimated from side and front photos.
    // Roof ring mount with a 12.7 mm-class heavy machine gun behind a shield (game/Weapons fires it). Heavy, slow and soft-sprung; sits ~0.45 m off the ground.
    id: 'armado', name: 'Nahindra Armado', tagline: 'Armoured 4x4, ring-mounted gun, jerry cans. The convoy clears the Ring Road for you.', price: 59500, style: 'suv', model: 'gunTruck',
    length: 4.4, width: 1.96, height: 1.98, wheelbase: 2.98, track: 1.66, wheelRadius: 0.47, frontBias: 0.5, color: 0x4b5320,
    power: 0.62,
    params: { mass: 2500, torque: 560, redline: 5000, drive: 2, awd_front: 0.45, final_drive: 5.0, grip: 0.95, drag: 1.15, downforce: 0.02, brake: 7600, compound: 4, spring_f: 48000, spring_r: 50000, damp_bump: 3600, damp_rebound: 4400, arb_f: 7000, arb_r: 5000, engine_inertia: 0.3, lsd_lock: 0.6 },
    kerb: 2500,
    stats: { speed: 4, accel: 3, handling: 3, toughness: 10 },
  },
  {
    // Armoured presidential limousine in the shape of the 2018 American state car, measured off side photos (nothing
    // official is published): 7.02 x 2.06 x 1.76 m, 4.42 m wheelbase, 19.5-inch truck tyres, ~9 t. Game fiction: the
    // real one is slow; this has an engine to match its weight. `armour` makes it bulletproof and shrugs off crashes,
    // and traffic feels the real weight (`kerb`). The sim's mass tops out at 2.5 t. Big steering lock for its length.
    id: 'beast', name: 'Badillac The Beast', tagline: 'Bulletproof, bombproof, nine tonnes. The convoy is optional.', price: 175000, style: 'sedan', armour: 6,
    length: 7.02, width: 2.06, height: 1.76, wheelbase: 4.42, track: 1.72, wheelRadius: 0.43, frontBias: 0.545, color: 0x08090b,
    shape: { noseH: 1.0, wsFront: 1.67, wsH: 1.25, roofFront: 2.8, roofRear: 1.67, rwRear: 0.55, deckH: 1.27, belt: 1.23, sill: 0.3 },
    power: 1.5,
    params: { mass: 2500, torque: 700, redline: 6000, drive: 2, awd_front: 0.4, final_drive: 3.9, grip: 1.12, drag: 0.8, downforce: 0.15, brake: 10000, compound: 4, spring_f: 62000, spring_r: 62000, damp_bump: 5200, damp_rebound: 6200, arb_f: 16000, arb_r: 14000, com_y: -0.3, max_steer: 44, engine_inertia: 0.25, lsd_lock: 0.5 },
    kerb: 9000,
    stats: { speed: 9, accel: 9, handling: 6, toughness: 10 },
  },
  {
    // Open-wheel Formula 1 racer, 2022-25 regulations: 5.63 m long, 2.0 m wide, 0.97 m tall, 3.6 m wheelbase,
    // 18-inch wheels with 720 mm tyres (305 mm front, 405 mm rear), 800 kg with the driver, ~1000 hp hybrid V6,
    // ~350 km/h. Original bodywork and livery: halo, multi-element front wing, sidepods, shark-fin engine
    // cover, rear wing with DRS flap, diffuser. Torque, mass and redline sit at the sim's limits; `power`
    // makes up the rest. Plank ~5 cm off the road; the chassis box rides higher, so breakers and ramps still pass.
    power: 1.4,
    id: 'f1', nitro: 2, name: 'Gerrari SF-25', tagline: 'Halo, slicks, a thousand horses. Lutyens\' roundabouts were never this fast.', price: 210000, style: 'super', model: 'f1',
    length: 5.63, width: 2.0, height: 0.97, wheelbase: 3.6, track: 1.6, wheelRadius: 0.36, frontBias: 0.463, color: 0xb00a1e,
    params: { mass: 800, torque: 700, redline: 9500, drive: 1, final_drive: 3.4, grip: 1.3, rear_grip: 1.25, drag: 0.95, downforce: 3.0, brake: 9500, brake_bias: 0.56, compound: 1, spring_f: 34000, spring_r: 32000, arb_f: 22000, arb_r: 14000, com_y: -0.25, lsd_lock: 0.45, engine_inertia: 0.06, engine_brake: 70 },
    kerb: 800,
    stats: { speed: 10, accel: 10, handling: 10, toughness: 2 },
  },
  {
    // Main battle tank in the class of the DRDO Arjun Mk1A: 10.64 m long with the gun forward (hull 7.72 m),
    // 3.87 m wide over the skirts, 2.32 m to the turret roof, 0.45 m ground clearance, seven dual road wheels a
    // side with a rear drive sprocket and front idler, 120 mm rifled gun, 1400 hp diesel, ~58.5 t, ~58 km/h on
    // the road. Original model at those proportions (models/tank). The sim's mass tops out at 2.5 t: the real
    // weight (`kerb`) is what traffic and people feel, and Game governs the top speed. Four hidden wheels on a
    // short, wide base and a big steering lock stand in for skid steering; stiff springs and anti-roll bars,
    // no body roll. Left mouse fires the main gun (4 s reload), right mouse the coaxial machine gun.
    power: 0.7,
    id: 'arjun', name: 'BRDO Arjun Mk1A', tagline: '120 mm, 58 tonnes, right of way everywhere. Rajpath parade, then the school run.', price: 350000, style: 'suv', model: 'tank',
    length: 7.72, width: 3.87, height: 2.32, wheelbase: 3.4, track: 3.1, wheelRadius: 0.42, frontBias: 0.5, color: 0xc9b287,
    params: { mass: 2500, torque: 700, redline: 5000, drive: 2, awd_front: 0.5, diff: 2, final_drive: 5.5, grip: 1.3, drag: 1.2, downforce: 0, brake: 10000, compound: 4, spring_f: 90000, spring_r: 90000, damp_bump: 8000, damp_rebound: 9000, arb_f: 40000, arb_r: 40000, com_y: -0.4, roll_influence: 0, max_steer: 48, steer_rate: 3.2, hs_steer: 0.6, engine_inertia: 0.4, engine_brake: 120 },
    armour: 6,
    kerb: 58500,
    stats: { speed: 2, accel: 2, handling: 3, toughness: 10 },
  },
];

/** Every car is owned from the start (testing/showcase). Set false to bring back buying cars with coins. */
export const UNLOCK_ALL_CARS = true;

export const carById = (id: string) => CARS.find((c) => c.id === id) ?? CARS[0];

/** Factory paint swatches offered in the garage. */
export const PAINTS = [
  0xd9d4c7, 0xf4f4f2, 0x1d1f22, 0x9aa0a6, 0xc8102e, 0x8b0f1a, 0xf2a900, 0xff6a13, 0x2a8fd1, 0x0b3d91, 0x2e7d32,
  0x6b6f4a, 0x5e2b7e, 0xe0218a, 0x00a3a3, 0x3e2723,
];

export type Finish = 'gloss' | 'metallic' | 'matte' | 'pearl' | 'chrome';
export const FINISHES: Finish[] = ['gloss', 'metallic', 'matte', 'pearl', 'chrome'];
/** The first is the car's own factory wheel. */
export const RIMS = ['Factory', 'Mesh', 'Steelie', 'Turbine', 'Split-spoke', 'Five-spoke'] as const;
/** Rear aero, in CarModel's order: boot cars get it on the deck lid, hatches and SUVs on the roof edge. */
export const SPOILERS = ['None', 'Lip', 'Ducktail', 'Swan-neck GT wing', 'Pedestal wing'] as const;
/** Front splitter and rear diffuser sets. */
export const BUMPERS = ['Stock', 'Street splitter', 'Track aero'] as const;
/** Sill extensions between the wheel arches. */
export const SKIRTS = ['Stock', 'Painted sills', 'Carbon blades'] as const;
/** Horn voices: the car's own horn re-pitched (playback rate multiplier). */
export const HORNS = [
  { name: 'Stock', pitch: 1, note: 'The factory horn.' },
  { name: 'Pressure horn', pitch: 0.82, note: 'Lower and longer. Clears a red light.' },
  { name: 'Truck air horn', pitch: 0.6, note: 'The Grand Trunk Road special.' },
  { name: 'Scooter beep', pitch: 1.55, note: 'Polite. Nobody moves.' },
] as const;
