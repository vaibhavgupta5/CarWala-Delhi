import * as THREE from 'three/webgpu';
import type { Game } from '../game/Game';
import { newOwned } from '../game/Save';
import { BUMPERS, CARS, carById, carClass, carRating, FINISHES, HORNS, isRide, PAINTS, RIMS, SKIRTS, SPOILERS, type BodyStyle, type CarDef } from '../cars/catalog';
import {
  boughtLevel, buildStats, COMPOUND_NAMES, COMPOUND_PRICE, costTo, fitLevel, levelText, noUpgrades, repairPrice, STAT_KEYS, STAT_LABELS, STAT_MAX, UPGRADES,
  type OwnedCar, type StatKey, type UpgradeDef, type UpgradeKey,
} from '../cars/upgrades';
import { defaultLook, type CarLook } from '../cars/CarModel';
import { bakedCar } from '../cars/baked';
import { F1_RIMS } from '../cars/models/f1';
import { TRUCK_RIMS } from '../cars/models/gunTruck';
import { loadSample } from '../audio/samples';
import { glowEnv } from '../cars/underglow';
import { Showroom, TABLE_TOP } from '../render/Showroom';
import { arrowNav, bar, h, hex, keepScroll, moveFocus, padNav, rupees } from './dom';
import './garage.css';

/** The garage's two screens: the showroom (pick or buy a car) and the build (tune and style it). */
type View = 'cars' | 'build';
type Kind = 'cars' | 'bikes' | 'autos' | 'military';
type Filter = 'all' | Kind;
/** Which showroom tab a vehicle sits under (each has exactly one). */
const kindOf = (c: CarDef): Kind =>
  c.model === 'gunTruck' || c.model === 'tank' ? 'military' : c.style === 'bike' ? 'bikes' : c.style === 'auto' ? 'autos' : 'cars';
type StyleId = 'paint' | 'wheels' | 'livery' | 'spoiler' | 'bumper' | 'skirts' | 'stance' | 'tint' | 'glow' | 'horn' | 'plate';
type SlotId = UpgradeKey | 'compound' | StyleId;
type Stats = Record<StatKey, number>;

const UNDERGLOW = [0x00e5ff, 0xff2bd6, 0x39ff14, 0xffb000, 0xff1a1a, 0x7c4dff, 0xffffff];
const RIM_COLORS = [0xc8ccd2, 0x222222, 0xd4af37, 0xb87333, 0xffffff, 0xc8102e, 0x2a8fd1];
const RIM_COLOR_NAMES = ['Silver', 'Gloss black', 'Gold', 'Copper', 'White', 'Red', 'Blue'];
/** Military truck: steel colours (the old silver default reads as olive on it). */
const TRUCK_RIM_COLORS = [0x2e331c, 0x8a7a55, 0x1c1d1f, 0x55595e, 0xb87333, 0xd4af37];
const TRUCK_RIM_COLOR_NAMES = ['Olive steel', 'Desert sand', 'Black', 'Gunmetal', 'Bronze', 'Gold'];
const GLOW_NAMES = ['Cyan', 'Magenta', 'Toxic green', 'Amber', 'Red', 'Violet', 'White'];
const PAINT_NAMES = [
  'Desert beige', 'Arctic white', 'Midnight black', 'Silky silver', 'Racing red', 'Burgundy', 'Saffron', 'Blaze orange',
  'Sky blue', 'Royal blue', 'Forest green', 'Olive', 'Purple haze', 'Rani pink', 'Teal', 'Coffee brown',
];
const FINISH_NOTE: Record<string, string> = {
  gloss: 'Deep clear coat, sharp reflections.',
  metallic: 'Aluminium flake that sparkles in the sun.',
  matte: 'Flat, satin-dull. No reflections at all.',
  pearl: 'Shifts colour as the light moves round it.',
  chrome: 'Full mirror wrap. Subtle it is not.',
};
const SPOILER_NOTE = [
  'Clean tail, nothing fitted.',
  'A thin painted kick on the trailing edge.',
  'Moulded upswept tail, seventies style.',
  'Raised blade hung from swan-neck mounts over the top, end plates and a gurney flap.',
  'Blade on raked pedestal uprights, end plates and a gurney flap.',
];
const BUMPER_NOTE = ['Factory bumpers.', 'Carbon front splitter and a three-fin rear diffuser.', 'Deep splitter with end fences, five-fin diffuser.'];
const SKIRT_NOTE = ['Factory sills.', 'Body-colour sill extensions between the arches.', 'Deeper carbon blades with a kick at the rear.'];
const RIM_NOTE = ['The wheels it left the factory with.', 'Fine cross-laced mesh.', 'Plain pressed steel with lug nuts on show.', 'Fan blades that look fast standing still.', 'Five split twin spokes.', 'Classic five-spoke alloy.'];
const F1_RIM_NOTE = ['Smooth carbon disc over the 18-inch rim: the cleanest airflow.', 'Disc with twelve turbine vanes that pump brake heat out.', 'No cover: ten magnesium spokes and the brake drum on show.'];
const TRUCK_RIM_NOTE = ['Pressed steel with a bolted beadlock ring: holds the bead at low pressure.', 'Army-pattern dish with eight cooling holes.', 'Six chunky forged spokes, polished lip.'];
const LIVERY = ['None', 'Twin stripes', 'Offset stripe'];
/** Cars with their own model read `stripes` their own way (F1 livery, truck camouflage). */
const MODEL_LIVERY: Record<string, string[]> = {
  f1: ['Carbon accents', 'Works slash', 'Twin pinstripes'],
  gunTruck: ['Plain', 'Woodland camo', 'Desert camo'],
  tank: ['Plain', 'Woodland camo', 'Desert camo'],
};
const liveryNames = (def: { model?: string }) => (def.model && MODEL_LIVERY[def.model]) || LIVERY;
/** Wheel faces per own-model car: the road-car rims don't fit an F1 car's covered 18s or the truck's steels. */
const MODEL_RIMS: Record<string, readonly string[]> = { f1: F1_RIMS, gunTruck: TRUCK_RIMS };
const MODEL_RIM_NOTE: Record<string, string[]> = { f1: F1_RIM_NOTE, gunTruck: TRUCK_RIM_NOTE };
const rimNames = (def: CarDef) => (def.model && MODEL_RIMS[def.model]) || RIMS;
const rimColors = (def: CarDef) => (def.model === 'gunTruck' ? TRUCK_RIM_COLORS : RIM_COLORS);
const rimColorNames = (def: CarDef) => (def.model === 'gunTruck' ? TRUCK_RIM_COLOR_NAMES : RIM_COLOR_NAMES);
/**
 * Slots an own-model car has no part for: no body kit on either, the F1 has no glass or
 * plate, and its plank already runs 5 cm off the road (no stance).
 */
const MODEL_HIDE: Record<string, Set<SlotId>> = {
  f1: new Set<SlotId>(['spoiler', 'bumper', 'skirts', 'tint', 'plate', 'stance']),
  gunTruck: new Set<SlotId>(['spoiler', 'bumper', 'skirts']),
  // Tracks and armour: no rims, tyre compound, windows or body kit.
  tank: new Set<SlotId>(['wheels', 'compound', 'spoiler', 'bumper', 'skirts', 'stance', 'tint']),
};
const TINTS = [0, 0.2, 0.35, 0.5, 0.7, 0.9];
const STANCE = [-0.08, -0.06, -0.04, -0.02, 0, 0.02, 0.04, 0.06];
/** One line per tyre compound, in COMPOUND_NAMES order. */
const COMPOUND_NOTES = ['All-round road rubber.', 'Most grip on tarmac, brakes hardest.', 'Lets go early for long slides.', 'Bites on loose gravel and dust.', 'Chunky tread for dirt and broken roads.'];

/**
 * Performance rating of a build, on the car list's scale (carRating): the stock
 * rating moved by the build's change in each garage stat, weighted like carRating
 * weights the hand-set stats (garage stats are ten times finer).
 */
function buildRating(def: CarDef, st: Stats) {
  const s0 = buildStats(def, noUpgrades(), -1);
  return carRating(def) + Math.round((st.speed - s0.speed) * 3 + (st.accel - s0.accel) * 2.6 + (st.handling - s0.handling) * 2.2 + (st.braking - s0.braking) * 0.8 + st.nitro);
}

/** Line icons, 24-unit grid, drawn with a 1.8 stroke. */
const ICON: Record<SlotId | 'close' | 'reset' | 'max' | 'back' | 'plus' | 'check' | 'lock' | 'wrench', string> = {
  paint: 'M12 3.5c3.2 4.2 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.8-6.8 6-11z',
  wheels: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM12 3v6.5M20.2 9.3l-6 1.9M17.3 19.3l-3.8-5.2M6.7 19.3l3.8-5.2M3.8 9.3l6 1.9',
  livery: 'M8 2.5h8a2.5 2.5 0 0 1 2.5 2.5v14a2.5 2.5 0 0 1-2.5 2.5H8A2.5 2.5 0 0 1 5.5 19V5A2.5 2.5 0 0 1 8 2.5zM10.3 2.5v19M13.7 2.5v19',
  spoiler: 'M2.5 8.5h17l2-2.5M7 8.5v5.5M15 8.5v5.5M2.5 17.5h19',
  bumper: 'M3 9.5h18M3 9.5v5h18v-5M5 17.5h14M8 17.5v-3M12 17.5v-3M16 17.5v-3',
  skirts: 'M2.5 11h19M4 11l1.5-4h13l1.5 4M3 15.5h18l-1.5 2.5h-15z',
  stance: 'M3 20.5h18M12 3.5v13M8.5 7l3.5-3.5L15.5 7M8.5 13l3.5 3.5 3.5-3.5',
  tint: 'M3.5 17L7 7h10l3.5 10zM9.5 7l-2 10M14.5 7l2 10',
  glow: 'M3 12.5h18M5 12.5l2.2-5h9.6l2.2 5M6 16.5l-1.5 3.5M12 16.5V20M18 16.5l1.5 3.5',
  horn: 'M3.5 9.5h3l6-4v13l-6-4h-3zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11',
  plate: 'M2.5 6.5h19v11h-19zM6 10h2.5M6 14h2.5M11 12h7',
  engine: 'M3.5 10v5M3.5 12.5H6M6 9h3l1.5-2h5v2.5h2V8h3v9h-3v-2.5h-2V17H10l-1.5-2H6zM11 4.5h4M13 4.5V7',
  turbo: 'M12 3.5a8.5 8.5 0 1 0 8.5 8.5V3.5zM12 12c0-3 1.6-4.8 4.2-4.8M12 12c2.6 1.5 3.4 3.8 2.1 6.1M12 12c-2.6 1.5-5 1-6.3-1.3',
  nitro: 'M10 2.5h4M10.5 2.5v3a4.5 4.5 0 0 0-2.5 4V20a1.5 1.5 0 0 0 1.5 1.5h5A1.5 1.5 0 0 0 16 20V9.5a4.5 4.5 0 0 0-2.5-4v-3M8 13h8M8 16.5h8',
  gearbox: 'M6 6v12M12 6v12M18 6v6M6 12h12M6 4.5a1.5 1.5 0 1 0 0 3M12 4.5a1.5 1.5 0 1 0 0 3',
  suspension: 'M7 3h10M7 21h10M12 3v2.5L16.5 7 7.5 9.5l9 2.5-9 2.5 9 2.5L12 18.5V21',
  brakes: 'M10.5 3.6a8.5 8.5 0 1 0 9.9 9.9M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM14 2.8a9.5 9.5 0 0 1 7.2 7.2l-3.3.8a6.2 6.2 0 0 0-4.7-4.7z',
  tires: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2',
  weight: 'M9 9V7.5a3 3 0 0 1 6 0V9M5.5 9h13l1.5 11.5H4zM12 12.5v5M9.8 15.3l2.2 2.2 2.2-2.2',
  compound: 'M4 5.5h16v13H4zM9 5.5l-2.5 6.5L9 18.5M14 5.5l-2.5 6.5 2.5 6.5M19 5.5l-2.5 6.5 2.5 6.5',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M14.5 5.5L8 12l6.5 6.5',
  max: 'M6 12.5l6-6 6 6M6 18.5l6-6 6 6',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9.5h-13z',
  wrench: 'M14.5 3.5a5 5 0 0 0-4.8 6.5L3.5 16.2l4.3 4.3 6.2-6.2a5 5 0 0 0 6.5-4.8l-3 3-3.3-.9-.9-3.3z',
  reset: 'M4 12a8 8 0 1 0 2.4-5.7M4 4v5h5',
};
export const icon = (k: keyof typeof ICON) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON[k]}"/></svg>`;

interface SlotDef {
  id: SlotId;
  label: string;
  /** Applies to bikes and autos too. */
  rides?: boolean;
}
const PERF_SLOTS: SlotDef[] = [
  ...UPGRADES.map((u) => ({ id: u.key, label: u.label, rides: true })),
  { id: 'compound', label: 'Compound', rides: true },
];
const STYLE_SLOTS: SlotDef[] = [
  { id: 'paint', label: 'Paint', rides: true },
  { id: 'wheels', label: 'Wheels' },
  { id: 'livery', label: 'Livery' },
  { id: 'spoiler', label: 'Spoiler' },
  { id: 'bumper', label: 'Bumpers' },
  { id: 'skirts', label: 'Side skirts' },
  { id: 'stance', label: 'Stance' },
  { id: 'tint', label: 'Tint' },
  { id: 'glow', label: 'Underglow' },
  { id: 'horn', label: 'Horn', rides: true },
  { id: 'plate', label: 'Plate' },
];
const isPerf = (s: SlotId): s is UpgradeKey | 'compound' => PERF_SLOTS.some((p) => p.id === s);
const upgradeDef = (k: UpgradeKey) => UPGRADES.find((u) => u.key === k)!;

/** Dark paint would vanish on the dark cards: such icons get a light outline. */
function darkRim(color: number) {
  const l = 0.3 * ((color >> 16) & 255) + 0.59 * ((color >> 8) & 255) + 0.11 * (color & 255);
  return l < 70 ? ' stroke="#cfc6b4" stroke-width="1.4"' : '';
}

/** Side-view silhouettes per body style (120 × 40 grid), wheels drawn separately. */
const SIL: Record<BodyStyle, string> = {
  hatch: 'M8 30V24q0-4 6-5l14-2 12-8q3-2 8-2h30q6 0 9 4l6 7q8 1 9 5v7z',
  sedan: 'M6 30v-5q0-4 6-5l18-2 13-8q3-2 8-2h24q6 0 9 4l6 6 16 1q6 1 6 6v5z',
  suv: 'M6 30V20q0-3 5-4l16-1 7-8q2-2 6-2h46q5 0 7 3l5 8 10 1q5 1 5 5v8z',
  coupe: 'M5 30v-4q0-4 6-5l22-3 14-6q4-2 9-2h18q6 0 10 4l8 6 16 1q6 1 6 5v4z',
  muscle: 'M5 30v-6q0-3 5-4l24-2 12-7q3-2 8-2h20q5 0 8 3l6 6 20 1q5 0 5 5v6z',
  super: 'M4 30v-3q0-3 6-4l26-4 18-6q4-1 9-1h14q6 0 11 4l7 5 14 2q6 1 6 4v3z',
  van: 'M8 30V12q0-6 6-6h58q8 0 12 5l12 9q8 1 8 5v5z',
  bike: 'M22 26l10-11h14l6 6h12l8-7h10l4 4-6 2-8 6M44 15l-2-5h8M74 14l4-6h6',
  auto: 'M10 30V12q0-5 5-5h40q4 0 6 4l4 8h14q8 0 10 5l4 6z',
};
const wheelsFor = (s: BodyStyle) => (s === 'bike' ? [[26, 28, 8], [92, 28, 8]] : s === 'auto' ? [[30, 31, 5.5], [96, 31, 5.5]] : [[30, 30, 7], [92, 30, 7]]);
/** The military vehicles have their own shapes: a gun on the roof, tracks instead of wheels. */
const MIL_SIL: Partial<Record<NonNullable<CarDef['model']>, string>> = {
  gunTruck: 'M8 31V12q0-3 3-3h22V5h9V3h20v2.5H46V9h16q3 0 5 2l8 8 21 2q6 1 6 5v5z',
  tank: 'M30 17l5-8q1-2 4-2h27q3 0 5 2l2 2h43v3H74l-1 3h24l9 6H8l6-6z',
};
function silhouette(c: CarDef) {
  const mil = c.model && MIL_SIL[c.model];
  if (mil) {
    const run = c.model === 'tank'
      ? `<rect x="9" y="24" width="96" height="13" rx="6.5" class="sil-wheel"/>${[18, 31, 44, 57, 70, 83, 96].map((x) => `<circle cx="${x}" cy="30.5" r="3.6" class="sil-wheel"/>`).join('')}`
      : wheelsFor(c.style).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="8.5" class="sil-wheel"/>`).join('');
    return `<svg viewBox="0 0 120 40" aria-hidden="true"><path d="${mil}" fill="${hex(c.color)}"${darkRim(c.color)}/>${run}</svg>`;
  }
  const wheels = wheelsFor(c.style).map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" class="sil-wheel"/>`).join('');
  const body = c.style === 'bike'
    ? `<path d="${SIL.bike}" fill="none" stroke="${darkRim(c.color) ? '#8f8778' : hex(c.color)}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>`
    : `<path d="${SIL[c.style] ?? SIL.sedan}" fill="${hex(c.color)}"${darkRim(c.color)}/>`;
  return `<svg viewBox="0 0 120 40" aria-hidden="true">${body}${wheels}</svg>`;
}

/** A rim drawn from its style name, for the option tiles. */
function rimArt(i: number, color: number, id = '') {
  const c = hex(color), own = i === 0 ? bakedCar(id)?.meta.wheel : null;
  const spokes = (n: number, w: number, split = false) => {
    let s = '';
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const x = 32 + Math.sin(a) * 21, y = 32 - Math.cos(a) * 21;
      if (split) {
        for (const d of [-0.12, 0.12]) s += `<line x1="32" y1="32" x2="${32 + Math.sin(a + d) * 21}" y2="${32 - Math.cos(a + d) * 21}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
      } else s += `<line x1="32" y1="32" x2="${x}" y2="${y}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
    }
    return s;
  };
  // The car's own wheel: its openings, cut out of a full face.
  const factory = () => {
    if (!own) return spokes(5, 6);
    let holes = '';
    for (let k = 0; k < own.n; k++)
      for (const w of own.windows) holes += `<path d="${w.map(([a, r], j) => `${j ? 'L' : 'M'}${(32 + Math.sin(a + (k / own.n) * Math.PI * 2) * r * 23).toFixed(1)} ${(32 - Math.cos(a + (k / own.n) * Math.PI * 2) * r * 23).toFixed(1)}`).join('')}Z" fill="#0b0d10"/>`;
    return `<circle cx="32" cy="32" r="22" fill="${c}"/>${holes}`;
  };
  const inner = [
    factory(),
    spokes(10, 2) + spokes(10, 2).replace(/x2="([\d.]+)"/g, (_, x) => `x2="${(64 - Number(x)).toFixed(2)}"`),
    `<circle cx="32" cy="32" r="15" fill="none" stroke="${c}" stroke-width="5"/>` + [0, 1, 2, 3].map((k) => `<circle cx="${32 + Math.sin(k * 1.571 + 0.785) * 10}" cy="${32 + Math.cos(k * 1.571 + 0.785) * 10}" r="2.6" fill="#05070b"/>`).join(''),
    Array.from({ length: 12 }, (_, k) => `<path d="M32 32 L${32 + Math.sin(k * 0.5236) * 21} ${32 - Math.cos(k * 0.5236) * 21} A21 21 0 0 1 ${32 + Math.sin(k * 0.5236 + 0.3) * 21} ${32 - Math.cos(k * 0.5236 + 0.3) * 21} Z" fill="${c}" opacity="0.9"/>`).join(''),
    spokes(5, 2.6, true),
    spokes(5, 6),
  ][i] ?? '';
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30" fill="#0b0c0e"/><circle cx="32" cy="32" r="23" fill="#15181d" stroke="${c}" stroke-width="2.5"/>${inner}<circle cx="32" cy="32" r="5" fill="${c}"/></svg>`;
}

const TAIL = '<path d="M2 46V33q0-4 6-5l30-3 8-9h20l8 9q12 2 12 8v13z" fill="#56606f"/><path d="M48 18h16l6 7H44z" fill="#0d141c"/>';
/** Tail-end profiles for the spoiler tiles. */
function spoilerArt(i: number) {
  const k = 'fill="var(--opt-hi, #ffd21f)"';
  const wing = [
    '',
    `<path d="M74 28.5l9-1.2 1.2 2.4-10 .8z" ${k}/>`,
    `<path d="M66 27q10-1 18-6l1.5 2q-4 6-19 6.5z" ${k}/>`,
    `<path d="M60 11l26-1.6.4 3.2L60 14z" ${k}/><path d="M72 26q-1-9 4-13q3-2 4 .5" fill="none" stroke="#c9ced6" stroke-width="2.2" stroke-linecap="round"/><path d="M85 6v10" stroke="#c9ced6" stroke-width="2.4"/>`,
    `<path d="M62 15l24-1.4.4 3L62 18z" ${k}/><path d="M70 26.5l2-8.5h4l-1 8.5z" fill="#c9ced6"/><path d="M85 10v10" stroke="#c9ced6" stroke-width="2.4"/>`,
  ][i];
  return `<svg viewBox="0 0 90 48" aria-hidden="true">${TAIL}${wing}</svg>`;
}

/** Nose and tail with the splitter and diffuser drawn in. */
function bumperArt(i: number) {
  const k = 'fill="var(--opt-hi, #ffd21f)"';
  const kit = ['', `<path d="M8 37h22v2.4H6z" ${k}/><path d="M60 37h22l2 2.4H60z" ${k}/><path d="M66 33v4M71 33v4M76 33v4" stroke="var(--opt-hi, #ffd21f)" stroke-width="1.6"/>`,
    `<path d="M4 37h27v3.4H2z" ${k}/><path d="M5 31v6" stroke="var(--opt-hi, #ffd21f)" stroke-width="1.8"/><path d="M59 37h27l2 3.4H59z" ${k}/><path d="M63 31v6M67.5 31v6M72 31v6M76.5 31v6M81 31v6" stroke="var(--opt-hi, #ffd21f)" stroke-width="1.6"/>`][i];
  return `<svg viewBox="0 0 90 48" aria-hidden="true"><path d="M6 37V27q0-5 8-6l12-1 4 17z" fill="#56606f"/><path d="M84 37V26q0-4-6-5l-14-1-4 17z" fill="#56606f"/><circle cx="18" cy="37" r="0" />${kit}</svg>`;
}

function skirtArt(i: number) {
  const k = 'fill="var(--opt-hi, #ffd21f)"';
  const sk = ['', `<path d="M24 35h42v3H24z" ${k}/>`, `<path d="M23 35h44l2 4.6H23z" ${k}/><path d="M66 35l4 5" stroke="var(--opt-hi, #ffd21f)" stroke-width="1.6"/>`][i];
  return `<svg viewBox="0 0 90 48" aria-hidden="true"><path d="M4 35v-7q0-4 6-5l16-2 10-9q3-2 8-2h16q6 0 9 3l8 8 10 2q5 1 5 5v7z" fill="#56606f"/><circle cx="18" cy="36" r="7" fill="#0b0c0e" stroke="#8b96a3"/><circle cx="72" cy="36" r="7" fill="#0b0c0e" stroke="#8b96a3"/>${sk}</svg>`;
}

function stripeArt(i: number, color: number) {
  const c = hex(color);
  const lines = i === 1 ? `<rect x="25" y="6" width="5" height="52" fill="${c}"/><rect x="34" y="6" width="5" height="52" fill="${c}"/>` : i === 2 ? `<rect x="36" y="6" width="9" height="52" fill="${c}"/>` : '';
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="16" y="4" width="32" height="56" rx="9" fill="#56606f"/><rect x="20" y="16" width="24" height="10" rx="3" fill="#0b1118"/>${lines}</svg>`;
}

const stanceArt = (v: number) =>
  `<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M6 ${24 - v * 160}q2-8 12-9l10-6h14l9 7q7 1 7 8z" fill="#56606f"/><circle cx="18" cy="30" r="6" fill="#0b0c0e" stroke="#8b96a3"/><circle cx="48" cy="30" r="6" fill="#0b0c0e" stroke="#8b96a3"/><path d="M2 36.5h60" stroke="var(--opt-hi, #ffd21f)" stroke-width="1.4"/></svg>`;

/** Wheel faces of the own-model cars, for their option tiles. */
function modelRimArt(model: string, i: number, color: number) {
  const c = hex(color);
  const ring = (n: number, r: number, el: (x: number, y: number, a: number) => string, off = 0) =>
    Array.from({ length: n }, (_, k) => { const a = (k / n) * Math.PI * 2 + off; return el(32 + Math.sin(a) * r, 32 - Math.cos(a) * r, a); }).join('');
  let face = '';
  if (model === 'f1') {
    face = [
      `<circle cx="32" cy="32" r="22" fill="${c}"/><circle cx="26" cy="25" r="8" fill="#fff" opacity="0.18"/>`,
      `<circle cx="32" cy="32" r="22" fill="${c}"/>` + ring(12, 13, (x, y, a) => `<line x1="${32 + Math.sin(a + 0.35) * 6}" y1="${32 - Math.cos(a + 0.35) * 6}" x2="${x}" y2="${y}" stroke="#0b0c0e" stroke-width="2" stroke-linecap="round"/>`),
      `<circle cx="32" cy="32" r="22" fill="#15181d" stroke="${c}" stroke-width="2.5"/>` + ring(10, 21, (x, y) => `<line x1="32" y1="32" x2="${x}" y2="${y}" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/>`),
    ][i] ?? '';
    face += `<circle cx="32" cy="32" r="4.5" fill="#d8dde3"/>`;
  } else {
    face = [
      `<circle cx="32" cy="32" r="22" fill="${c}"/><circle cx="32" cy="32" r="20" fill="none" stroke="#0b0c0e" stroke-width="1" opacity="0.5"/>` + ring(16, 20, (x, y) => `<circle cx="${x}" cy="${y}" r="1.3" fill="#c9ced6"/>`),
      `<circle cx="32" cy="32" r="22" fill="${c}"/>` + ring(8, 13.5, (x, y) => `<circle cx="${x}" cy="${y}" r="3.4" fill="#05070b"/>`, Math.PI / 8),
      `<circle cx="32" cy="32" r="22" fill="#15181d" stroke="${c}" stroke-width="3"/>` + ring(6, 19, (x, y) => `<line x1="32" y1="32" x2="${x}" y2="${y}" stroke="${c}" stroke-width="6" stroke-linecap="round"/>`),
    ][i] ?? '';
    face += `<circle cx="32" cy="32" r="6" fill="#3a3f45"/>`;
  }
  // Tyre: chunky lugs on the truck, a coloured compound band on the F1.
  const tyre = model === 'f1'
    ? '<circle cx="32" cy="32" r="30" fill="#0b0c0e"/><circle cx="32" cy="32" r="26" fill="none" stroke="#d8232a" stroke-width="1.6"/>'
    : '<circle cx="32" cy="32" r="30" fill="#0b0c0e" stroke="#2a2d31" stroke-width="3" stroke-dasharray="4 3"/>';
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${tyre}${face}</svg>`;
}

/** How an option shows on the car while it is only highlighted (before it is fitted). */
type PreviewKind = 'paint' | 'model' | 'sim';

/** One choice inside a slot. */
interface Opt {
  key: string;
  label: string;
  note?: string;
  /** Tile art (HTML) or a swatch colour. */
  art?: string | number;
  on: boolean;
  /** Price to fit it (0 = owned or free). */
  price: number;
  /** Performance options: the build's stats with this fitted. */
  stats?: Stats;
  apply: () => void;
  /** Style options: the change, applied to a copy of the look to preview it on the car. */
  preview?: (l: CarLook) => void;
  kind?: PreviewKind;
  /** Horn options: pitch to play when highlighted. */
  horn?: number;
}
interface Section {
  title?: string;
  layout: 'list' | 'grid';
  opts: Opt[];
  extra?: Node;
}

/** A key prompt: controller button(s), keyboard key(s), what it does. */
type Prompt = [pad: string, key: string, label: string];

/**
 * The garage, laid out like a shooter's gunsmith. The car stands on a
 * turntable in a studio (the city is hidden); Showroom picks or buys a car;
 * Build arranges every part round it (performance down the left, style down
 * the right) with the build's ratings underneath. Opening a part flies the
 * camera to it; the part's screen has a strip of every part along the top
 * (Q / E or LB / RB step through them), the options below, and a ratings card
 * with green and red changes and the rating before and after.
 *
 * Highlighting an option (pointer, keys or pad) previews it at once: style
 * parts appear on the car, horns sound, performance parts show their stat
 * changes and what the wallet would hold after. Paid parts take a second
 * press (or the Buy & fit bar) to confirm; style parts fit on the first.
 * Keys: arrows or WASD move, Enter fits, Q / E step tabs, Esc or Backspace go
 * back. Controller: D-pad / stick, A, B, LB / RB, Y (max this part).
 */
export class Garage {
  readonly el: HTMLDivElement;
  private view: View = 'cars';
  private filter: Filter = 'all';
  /** Part being customised, or null for the build overview. */
  private slot: SlotId | null = null;
  /** Performance option picked for purchase (its key) in the slot view. */
  private pick: string | null = null;
  /** Car being previewed in the showroom (may not be owned). */
  private preview: string | null = null;
  private built: Showroom | null = null;
  /** The workshop, built in a quiet moment after driving starts, or when first opened if that is sooner. */
  private get stage() {
    return (this.built ??= new Showroom(this.game.scene, () => [this.game.car.root], this.game.r.renderer));
  }
  private raf = 0;
  private last = 0;
  private statsEl: HTMLElement | null = null;
  private statsBase: Stats | null = null;
  private wallet: HTMLElement | null = null;
  private leader: SVGSVGElement;
  private leaderSlot: SlotId | null = null;
  private leaderFrom: HTMLElement | null = null;
  private notice: HTMLDivElement;
  private noticeTimer = 0;
  /** What the last render showed (view and part), to play the entrance only on a change of screen. */
  private shown = '';
  /** Options of the open part by key (hover lookups). */
  private optMap = new Map<string, Opt>();
  /** Look preview on the car: the option wanted (after a short settle), and the one on show. */
  private pv = { want: null as string | null, shown: null as string | null, kind: null as PreviewKind | null, timer: 0 };
  /** Showroom car preview waiting for the highlight to settle. */
  private carWait: { id: string; t: number } | null = null;
  /** Camera framing eased toward (the rig takes these raw). */
  private shiftT = 0;
  private raiseT = 0;
  private horn: { src: AudioScheduledSourceNode[]; g: GainNode } | null = null;
  private hornToken = 0;
  private hornHover = 0;
  private hornKey: string | null = null;
  /** Where closing goes: back to the menu that opened the garage, or straight to driving. */
  private returnTo: 'menu' | 'drive' = 'drive';
  onClose: (to: 'menu' | 'drive') => void = () => {};

  constructor(private game: Game) {
    this.el = h('div.garage.hidden', { role: 'dialog', ariaLabel: 'Garage' });
    this.leader = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.leader.classList.add('gx-leader');
    this.leader.innerHTML = '<polyline points="" /><circle r="5" /><circle r="11" class="ring" />';
    this.notice = h('div.gx-notice', { role: 'status', ariaLive: 'polite' });
    document.body.append(this.el);
    addEventListener('keydown', (e: KeyboardEvent) => this.key(e));
    // Previews (car, stats, horn) and the leader line follow the pointer and the keyboard/pad focus.
    this.el.addEventListener('pointerover', (e) => this.hover(e.target as Element, true));
    this.el.addEventListener('focusin', (e) => this.hover(e.target as Element, false));
    this.el.addEventListener('pointerout', (e) => {
      if (!this.el.contains(e.relatedTarget as Node)) this.hover(null, true);
    });
    // Any press in the garage unlocks audio (horn previews).
    this.el.addEventListener('pointerdown', () => this.game.audio.start());
    addEventListener('resize', () => this.open && this.frame());
  }

  /**
   * Builds the workshop in a quiet moment once the game is up (loading should not wait for it): in a
   * menu or parked, never on the move (it takes a quarter of a second). Else it is built when opened.
   */
  prebuildSoon() {
    const look = () => {
      if (this.built) return;
      // (Behind a menu only: it takes two seconds, too long for a car waiting at a barrier.)
      if (this.game.paused) void this.stage;
      else setTimeout(look, 1500);
    };
    setTimeout(look, 600);
  }

  get open() {
    return !this.el.classList.contains('hidden');
  }

  show(view: View = 'cars', from: 'menu' | 'drive' = 'drive') {
    this.view = view;
    this.slot = null;
    this.pick = null;
    this.preview = null;
    this.carWait = null;
    this.returnTo = from;
    this.shown = '';
    this.el.classList.remove('hidden');
    document.body.classList.add('in-garage');
    this.stage.enter(this.tableRadius(this.def));
    this.game.indoors = true;
    glowEnv.studio = true;
    this.last = performance.now();
    padNav.reset();
    const tick = (t: number) => {
      const dt = Math.min(0.1, (t - this.last) / 1000);
      this.last = t;
      const car = this.game.car;
      const d = this.preview ? carById(this.preview) : this.def;
      this.stage.update(dt, car.root.position.x, this.tyreFloor(), car.root.position.z, d.style === 'bike' || d.style === 'auto' ? null : { yaw: this.game.carYaw, w: d.width, l: d.length });
      // Ease the side shift and lift of the shot so screen changes glide instead of jumping.
      const rig = this.game.rig, k = 1 - Math.exp(-dt * 5);
      rig.showroomShift += (this.shiftT - rig.showroomShift) * k;
      rig.showroomRaise += (this.raiseT - rig.showroomRaise) * k;
      this.drawLeader();
      padNav.poll(dt, this.el, {
        back: () => this.back(),
        tab: (d) => this.cycle(d),
        alt: () => this.el.querySelector<HTMLButtonElement>('[data-alt]:not([disabled])')?.click(),
      });
      if (this.pv.timer > 0 && (this.pv.timer -= dt) <= 0) this.applyPreview();
      if (this.carWait && (this.carWait.t -= dt) <= 0) {
        const id = this.carWait.id;
        this.carWait = null;
        this.previewCar(carById(id));
      }
      if (this.hornHover > 0 && (this.hornHover -= dt) <= 0 && this.hornKey) {
        const o = this.optMap.get(this.hornKey);
        if (o?.horn) this.playHorn(o.horn);
      }
      if (this.noticeTimer > 0 && (this.noticeTimer -= dt) <= 0) this.notice.classList.remove('show');
      this.raf = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(tick);
    this.render();
    // The first frame snaps the framing; later changes ease.
    this.game.rig.showroomShift = this.shiftT;
    this.game.rig.showroomRaise = this.raiseT;
    requestAnimationFrame(() => (this.el.querySelector<HTMLElement>('[data-autofocus]') ?? this.el.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true }));
  }

  hide() {
    if (!this.open) return;
    this.stopHorn();
    this.clearLookPreview();
    if (this.preview && this.preview !== this.game.save.data.current) this.game.applyCurrentCar();
    this.preview = null;
    this.carWait = null;
    this.el.classList.add('hidden');
    document.body.classList.remove('in-garage');
    cancelAnimationFrame(this.raf);
    this.stage.exit();
    this.game.indoors = false;
    glowEnv.studio = false;
    this.game.rig.showroomShift = 0;
    this.game.rig.showroomRaise = 0;
    this.onClose(this.returnTo);
  }

  /** Esc / Backspace / B: out of a part to the build, otherwise close. */
  back() {
    this.stopHorn();
    if (this.slot) {
      const from = this.slot;
      this.clearLookPreview();
      this.slot = null;
      this.pick = null;
      this.render(`slot:${from}`);
    } else this.hide();
  }

  /** Keys the garage handles itself (Esc arrives through the game's pause action). */
  private key(e: KeyboardEvent) {
    // (The game's input marks arrows and WASD as handled; in the garage they are ours.)
    if (!this.open || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement;
    const typing = t instanceof HTMLInputElement && t.type !== 'color' && t.type !== 'range';
    if (typing) return;
    // Focus lost to the page (after a click on the 3D view): the first nav key comes back in.
    const inside = this.el.contains(document.activeElement);
    const wasd: Record<string, [number, number]> = { KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0] };
    if (wasd[e.code]) {
      e.preventDefault();
      this.game.audio.start();
      moveFocus(this.el, ...wasd[e.code]);
      this.leaderFor(document.activeElement);
      return;
    }
    if (e.key.startsWith('Arrow')) {
      this.game.audio.start();
      if (!inside) {
        e.preventDefault();
        moveFocus(this.el, 0, 0);
      } else if (arrowNav(e, this.el)) this.leaderFor(document.activeElement);
      return;
    }
    if (e.code === 'KeyQ' || e.code === 'KeyE' || e.code === 'PageUp' || e.code === 'PageDown') {
      e.preventDefault();
      this.cycle(e.code === 'KeyQ' || e.code === 'PageUp' ? -1 : 1);
      return;
    }
    if (e.code === 'Backspace') {
      e.preventDefault();
      this.back();
      return;
    }
    if (e.code === 'KeyY' || e.code === 'KeyF') this.el.querySelector<HTMLButtonElement>('[data-alt]:not([disabled])')?.click();
  }

  /** Q / E, LB / RB: the previous or next part inside a part, else the other screen. */
  private cycle(d: -1 | 1) {
    if (this.slot) {
      const all = this.slots();
      const i = all.findIndex((s) => s.id === this.slot);
      this.openSlot(all[(i + d + all.length) % all.length].id);
    } else this.setView(this.view === 'cars' ? 'build' : 'cars');
  }

  private setView(v: View) {
    if (v === this.view) return;
    this.stopHorn();
    this.clearLookPreview();
    if (v !== 'cars') this.revertPreview();
    this.view = v;
    this.slot = null;
    this.render(v === 'build' ? 'slot:engine' : `car:${this.data.current}`);
  }

  private get data() {
    return this.game.save.data;
  }

  private get def() {
    return carById(this.data.current);
  }

  private get owned() {
    return this.data.owned[this.data.current];
  }

  private tableRadius(d: CarDef) {
    return Math.max(d.length, 1.8) * 0.62 + 0.45;
  }

  private say(text: string, bad = false) {
    this.notice.textContent = text;
    this.notice.classList.toggle('bad', bad);
    this.notice.classList.add('show');
    this.noticeTimer = 2.2;
  }

  private spend(n: number) {
    if (this.data.coins < n) {
      this.say(`Not enough coins: ${rupees(n - this.data.coins)} short`, true);
      return false;
    }
    this.data.coins -= n;
    this.game.save.touch();
    if (n > 0) {
      this.game.city.chime('coin');
      this.wallet?.classList.remove('spent');
      void this.wallet?.offsetWidth;
      this.wallet?.classList.add('spent');
    }
    return true;
  }

  private wp = new THREE.Vector3();

  /**
   * World height of the bottom of the lowest tyre, as the car actually sits (suspension
   * sag, stance and ride height included), so the turntable's top meets the tyres.
   */
  private tyreFloor() {
    const c = this.game.car.car, r = this.game.sim.carInfo.wheelRadius;
    let y = Infinity;
    for (const s of c.spinners) y = Math.min(y, s.getWorldPosition(this.wp).y - r);
    return Number.isFinite(y) ? y - TABLE_TOP : this.game.car.root.position.y + c.groundY;
  }

  /** Where each slot's part is on the car (car space: +x left, +z forward, y up from the ground). */
  private anchor(s: SlotId, d: CarDef) {
    const L = d.length, W = d.width, H = d.height, R = d.wheelRadius;
    const zF = d.wheelbase * d.frontBias, zR = -d.wheelbase * (1 - d.frontBias);
    const mid = d.style === 'super';
    // Wheels sit at the track, not the body side (they stick out on the F1 car).
    const wx = Math.min(W / 2, d.track / 2 + 0.1);
    const A: Record<SlotId, [number, number, number]> = {
      engine: [0, H * 0.55, mid ? -L * 0.22 : L * 0.32],
      turbo: [W * 0.22, H * 0.5, mid ? -L * 0.28 : L * 0.28],
      nitro: [0, H * 0.55, -L * 0.36],
      gearbox: [0, H * 0.32, mid ? -L * 0.05 : L * 0.08],
      suspension: [wx, R * 1.7, zF],
      brakes: [wx, R, zF],
      tires: [wx, R * 0.35, zR],
      weight: [0, H, 0],
      compound: [wx, R * 0.25, zF],
      paint: [W / 2, H * 0.5, -0.2],
      wheels: [wx, R, zR],
      livery: [0, H * 0.66, L * 0.28],
      spoiler: [0, H * 0.72, -L * 0.44],
      bumper: [0, 0.22, L / 2],
      skirts: [W / 2, 0.16, 0],
      stance: [wx, R * 2.05, zR],
      tint: [W * 0.4, H * 0.84, -0.15],
      glow: [W / 2 - 0.15, 0.08, 0.3],
      horn: [0, H * 0.42, L / 2],
      plate: [0, 0.55, -L / 2],
    };
    return A[s];
  }

  /** Camera shot for each slot, sized to the car. */
  private focus(s: SlotId | null, d: CarDef) {
    const g = this.game.car.car.groundY;
    const L = d.length, W = d.width, H = d.height, R = d.wheelRadius;
    const zF = d.wheelbase * d.frontBias, zR = -d.wheelbase * (1 - d.frontBias);
    // The tank's gun reaches well past its hull: stand further back so the muzzle clears the panel.
    const over = { yaw: 0.75, height: g + H + 0.7, dist: L * (d.model === 'tank' ? 1.5 : 1.2) + H * 1.2 + 1.3, tx: 0, ty: g + H * 0.42, tz: 0, fov: 40, orbit: true };
    if (!s) return over;
    const mid = d.style === 'super';
    // Wheel shots aim at the tyre's centre, at the track (the F1's wheels stand clear of its body;
    // the truck's are big): far enough back to show the whole tyre.
    const wx = d.track / 2 + 0.08;
    const wheel = (z: number, yaw: number) => ({ yaw, height: g + R + 0.35, dist: 2.3 + R * 3.2, tx: wx, ty: g + R, tz: z, fov: 36, orbit: false });
    const shot = (yaw: number, height: number, dist: number, tx: number, ty: number, tz: number, fov = 38) => ({ yaw, height: g + height, dist, tx, ty: g + ty, tz, fov, orbit: false });
    const F: Record<SlotId, typeof over> = {
      engine: mid ? shot(Math.PI - 0.5, H + 1.2, L * 0.7 + 1.6, 0, H * 0.6, -L * 0.2) : shot(0.45, H + 1.1, L * 0.7 + 1.6, 0, H * 0.55, L * 0.25),
      turbo: mid ? shot(Math.PI - 0.8, H + 0.9, L * 0.65 + 1.5, W * 0.2, H * 0.5, -L * 0.25) : shot(0.8, H + 0.8, L * 0.6 + 1.5, W * 0.2, H * 0.5, L * 0.28),
      nitro: shot(Math.PI - 0.4, H + 0.9, L * 0.7 + 1.6, 0, H * 0.55, -L * 0.3),
      gearbox: shot(Math.PI / 2 + 0.1, H * 0.6, L * 0.9 + 1.8, 0, H * 0.35, 0),
      suspension: wheel(zF, 1.15),
      brakes: wheel(zF, 1.4),
      tires: wheel(zR, 1.75),
      weight: shot(0.9, H + 1.6, L * 1.05 + 2.2, 0, H * 0.5, 0, 40),
      compound: wheel(zF, 1.3),
      paint: { ...over, dist: L * 1.15 + 2.2 },
      wheels: wheel(zR, 1.4),
      livery: shot(0.3, H + 1.7, L * 0.9 + 1.6, 0, H * 0.55, L * 0.12, 40),
      spoiler: shot(Math.PI - 0.55, H + 0.75, L * 0.8 + 1.7, 0, H * 0.7, -L * 0.38),
      bumper: shot(0.5, 0.7, L * 0.7 + 1.7, 0, 0.3, L * 0.3),
      skirts: shot(Math.PI / 2 - 0.15, 0.5, L * 0.95 + 1.7, 0, 0.3, 0, 36),
      stance: shot(Math.PI / 2, 0.42, L * 1.05 + 1.7, 0, 0.42, 0, 36),
      tint: shot(1.0, H * 0.9, 3.2, W * 0.35, H * 0.8, -0.1),
      // Low, three-quarter from the front: the sill tubes and the pool of light on the floor.
      glow: shot(0.62, 0.45, L * 1.05 + 2.8, 0, 0.15, 0, 42),
      horn: shot(0.2, H * 0.7, L * 0.5 + 1.8, 0, H * 0.4, L * 0.4),
      plate: shot(Math.PI, 0.85, 2.5, 0, 0.55, -L / 2, 36),
    };
    if (isRide(d) && s === 'paint') return { ...F.paint, dist: L * 1.2 + 1.8 };
    return F[s];
  }

  /** Points the showroom camera for the current screen and part. */
  private frame() {
    const rig = this.game.rig;
    const d = carById(this.preview ?? this.data.current);
    const wide = innerWidth > 820;
    const f = this.view === 'build' ? this.focus(this.slot, d) : this.focus(null, d);
    // Narrow windows show less width at the same vertical field of view: back off to keep the car whole.
    const aspect = innerWidth / Math.max(1, innerHeight);
    // On the build screen the car sits between two columns of parts: pull back a little.
    const room = this.view === 'build' && wide ? (this.slot ? 1.18 : 1.3) : 1;
    Object.assign(rig.showroomFocus, f, { dist: f.dist * room * Math.max(1, (wide ? 1.55 : 0.92) / aspect) });
    // Phones: the car fills the top of the screen above the sheet of parts.
    this.shiftT = !wide ? 0 : this.view === 'cars' ? 0.12 : this.slot ? -0.06 : 0;
    this.raiseT = !wide ? rig.showroomFocus.dist * (this.view === 'cars' ? 0.06 : 0.2) : this.view === 'cars' ? 0.45 : f.orbit ? 0.05 : 0;
    this.stage.size(this.tableRadius(d));
    this.el.dataset.view = this.view;
    this.el.dataset.slot = this.slot ?? '';
  }

  /** Re-renders, then puts focus back on the control with the same `data-k` (or `focusKey`). */
  private render(focusKey?: string) {
    const prev = focusKey ?? (document.activeElement as HTMLElement | null)?.dataset?.k;
    this.frame();
    this.statsEl = null;
    this.optMap.clear();
    const tabs: [View, string][] = [['cars', 'Showroom'], ['build', 'Build']];
    const def = this.def;
    const cls = carClass(def);
    this.wallet = h('div.gx-wallet', { title: 'Coins' },
      h('small', {}, 'Wallet'), h('b', {}, rupees(this.data.coins)), h('span.gx-wallet-after', { ariaLive: 'polite' }));
    const head = h('header.gx-head', {},
      h('div.garage-title', {}, h('b', {}, 'Garage'), h('span', { lang: 'hi' }, 'करोल बाग मोटर वर्कशॉप')),
      h('div.gx-tabs', { role: 'tablist', ariaLabel: 'Garage screens' },
        h('span.gx-key', { ariaHidden: 'true' }, h('kbd.k', {}, 'Q'), h('kbd.pb.pb-lb', {}, 'LB')),
        ...tabs.map(([t, label]) =>
          h(`button${t === this.view ? '.on' : ''}`, { role: 'tab', ariaSelected: String(t === this.view), 'data-k': `tab:${t}`, onclick: () => this.setView(t) }, label)),
        h('span.gx-key', { ariaHidden: 'true' }, h('kbd.k', {}, 'E'), h('kbd.pb.pb-rb', {}, 'RB'))),
      h('div.gx-car-chip', { title: 'The car you drive' },
        h('span', { className: `class-badge cls-${cls}` }, cls),
        h('span.gx-car-chip-txt', {}, h('b', {}, def.name), h('small', {}, `${buildRating(def, this.stats())} rating`))),
      this.wallet,
      h('button.ui-close', { onclick: () => this.hide(), title: 'Close (Esc)', ariaLabel: 'Close garage', 'data-k': 'close', html: icon('close') }),
    );
    const body = this.view === 'cars' ? this.cars() : this.slot ? this.slotView(this.slot) : this.overview();
    // A new screen slides its panels in; a re-render of the same screen (a pick, a purchase) doesn't.
    const screen = `${this.view}:${this.view === 'build' ? this.slot ?? '' : ''}`;
    // The same screen again (a pick, a purchase): its lists stay scrolled where they were.
    const scrolled = screen === this.shown ? keepScroll(this.el) : null;
    if (screen !== this.shown) body.classList.add('enter', this.shown.startsWith(this.view) ? 'enter-part' : 'enter-screen');
    this.shown = screen;
    this.el.replaceChildren(head, body, this.leader, this.notice);
    scrolled?.();
    const back = prev ? this.el.querySelector<HTMLElement>(`[data-k="${CSS.escape(prev)}"]`) : null;
    if (back && !(back as HTMLButtonElement).disabled) back.focus({ preventScroll: true });
    else if (document.activeElement === document.body || !this.el.contains(document.activeElement)) this.el.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    this.hover(document.activeElement, false);
    this.el.querySelector('.gx-cats .on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private revertPreview() {
    if (this.preview && this.preview !== this.data.current) this.game.applyCurrentCar();
    this.preview = null;
  }

  private previewCar(def: CarDef) {
    if (this.preview === def.id || (!this.preview && def.id === this.data.current)) return;
    this.preview = def.id;
    const g = this.game;
    const owned = this.data.owned[def.id] ?? newOwned(def.id);
    // Build the car without switching to it.
    const cur = this.data.current;
    const had = this.data.owned[def.id];
    this.data.owned[def.id] = owned;
    this.data.current = def.id;
    g.applyCurrentCar();
    this.data.current = cur;
    if (!had) delete this.data.owned[def.id];
    this.render(`car:${def.id}`);
  }

  private list() {
    const f = this.filter;
    return CARS.filter((c) => f === 'all' || kindOf(c) === f);
  }

  // ---------- Showroom ----------

  private cars() {
    const shown = carById(this.preview ?? this.data.current);
    const owned = !!this.data.owned[shown.id];
    const current = shown.id === this.data.current;
    const cls = carClass(shown);
    const kind = shown.style === 'bike' ? 'Motorcycle' : shown.style === 'auto' ? 'Auto-rickshaw' : ['FWD', 'RWD', 'AWD'][shown.params.drive ?? 1];
    const drive = () => {
      this.data.current = shown.id;
      this.preview = null;
      this.game.applyCurrentCar();
      this.game.save.touch();
    };
    const short = shown.price - this.data.coins;
    const action = current
      ? h('button.ui-btn.primary.wide', { 'data-k': 'act', 'data-autofocus': '', onclick: () => this.setView('build') }, h('span', { html: icon('wrench') }), 'Build this car')
      : owned
        ? h('button.ui-btn.primary.wide', { 'data-k': 'act', onclick: () => { drive(); this.render('act'); } }, 'Drive this one')
        : h('button.ui-btn.primary.wide', {
            'data-k': 'act', disabled: short > 0,
            onclick: () => {
              if (!this.spend(shown.price)) return;
              this.data.owned[shown.id] = newOwned(shown.id);
              drive();
              this.say(`${shown.name} is yours`);
              this.render('act');
            },
          }, short > 0 ? h('span', { html: icon('lock') }) : null, short > 0 ? `${rupees(shown.price)} · need ${rupees(short)} more` : `Buy for ${rupees(shown.price)}`);
    const damage = current ? this.repairRow() : null;
    const detail = h('section.gx-card.car-detail', { ariaLabel: shown.name },
      h('h2.car-name', {}, shown.name),
      h('div.car-class', {}, h('span', { className: `class-badge cls-${cls}` }, cls), h('span.car-rating', {}, `${carRating(shown)}`), h('span.car-rating-label', {}, 'rating'),
        h(`span.car-state${!owned && shown.price > 0 ? '.locked' : ''}`, {}, current ? 'Driving' : owned ? 'Owned' : shown.price === 0 ? 'Free' : rupees(shown.price))),
      h('p.car-tag', {}, shown.tagline),
      h('div.car-stats', {},
        ...(['speed', 'accel', 'handling', 'toughness'] as const).flatMap((k) => [h('span', {}, k === 'accel' ? 'Acceleration' : k[0].toUpperCase() + k.slice(1)), bar(shown.stats[k]), h('b.stat-num', {}, String(shown.stats[k]))])),
      h('div.car-spec', {}, shown.model === 'tank'
        ? `Tracked · ${Math.round((shown.kerb ?? 58500) / 100) / 10} tonnes · 120 mm gun`
        : shown.armour ? `Bulletproof · ${Math.round((shown.kerb ?? 9000) / 100) / 10} tonnes · all-wheel drive`
        : `${kind} · ${Math.round(shown.kerb ?? shown.params.mass ?? 1200)} kg · ${COMPOUND_NAMES[shown.params.compound ?? 0]} tyres`),
      damage,
      action,
    );
    const counts: Record<Filter, number> = { all: CARS.length, cars: 0, bikes: 0, autos: 0, military: 0 };
    for (const c of CARS) counts[kindOf(c)]++;
    const filters = h('div.ui-seg.car-filter', { role: 'tablist', ariaLabel: 'Vehicle type' }, ...(['all', 'cars', 'bikes', 'autos', 'military'] as Filter[]).map((f) =>
      h(`button${f === this.filter ? '.on' : ''}`, { role: 'tab', ariaSelected: String(f === this.filter), 'data-k': `filter:${f}`, onclick: () => { this.filter = f; this.render(); } },
        f[0].toUpperCase() + f.slice(1), h('span.count', {}, String(counts[f])))));
    const list = h('div.car-list', { role: 'listbox', ariaLabel: 'Vehicles' }, ...this.list().map((c) => {
      const o = !!this.data.owned[c.id];
      const k = carClass(c);
      return h(`button.car-card${c.id === shown.id ? '.sel' : ''}${c.id === this.data.current ? '.cur' : ''}${o ? '' : '.locked'}`, {
        role: 'option', ariaSelected: String(c.id === shown.id), ariaLabel: `${c.name}, ${o ? 'owned' : rupees(c.price)}`, 'data-k': `car:${c.id}`,
        onclick: () => {
          this.carWait = null;
          // Pressed again on the car already on the turntable: on to its button (buy, drive or build).
          if (c.id === (this.preview ?? this.data.current)) this.el.querySelector<HTMLElement>('[data-k="act"]')?.focus();
          else this.previewCar(c);
        },
        // Arrowing along the row settles on a car before it is built (no rebuild per step).
        onfocus: () => { if (c.id !== (this.preview ?? this.data.current)) this.carWait = { id: c.id, t: 0.16 }; },
      },
        h('span.cc-art', { html: silhouette(c) }),
        h('span', { className: `class-badge cls-${k}` }, k),
        h('span.cc-name', {}, c.name),
        h('span.cc-price', {}, o ? (c.id === this.data.current ? 'Driving' : 'Owned') : c.price === 0 ? 'Free' : h('span', {}, h('span.cc-lock', { html: icon('lock') }), rupees(c.price))));
    }));
    // Keep the picked car in view in the carousel.
    requestAnimationFrame(() => list.querySelector('.sel')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
    return h('div.gx-body.gx-cars', {}, detail, h('div.car-rail', {}, filters, list),
      this.prompts([['A', 'Enter', current ? 'Build' : owned ? 'Drive' : 'Buy'], ['LB RB', 'Q E', 'Screens'], ['B', 'Esc', 'Close']]));
  }

  private repairRow() {
    const o = this.owned;
    if (o.damage <= 0.005) return null;
    const price = repairPrice(this.def, o.damage);
    return h('div.gx-repair', {},
      h('span.gx-repair-txt', {}, h('b', {}, `${Math.round(o.damage * 100)}% damage`), h('small', {}, 'Up to 35% less power, dented panels')),
      h('button.ui-btn.small', {
        'data-k': 'repair', disabled: this.data.coins < price,
        onclick: () => {
          if (!this.spend(price)) return;
          o.damage = 0;
          this.game.applyCurrentCar();
          this.say('Repaired at Kashmere Gate');
          this.render('repair');
        },
      }, h('span', { html: icon('wrench') }), `Repair ${rupees(price)}`));
  }

  // ---------- Build: the overview ----------

  /** Slots that apply to this vehicle (two- and three-wheelers take paint, horn and the mechanicals). */
  /** An upgrade as this vehicle names it: a tank's tyres are its tracks. */
  private partDef(k: UpgradeKey): UpgradeDef {
    const u = upgradeDef(k);
    return k === 'tires' && this.def.model === 'tank'
      ? { ...u, label: 'Tracks', desc: ['Stock: steel links', 'Rubber pads: +4% grip', 'Wide links: +8% grip', 'Combat tracks: +12% grip'] }
      : u;
  }

  private slots() {
    const ride = isRide(this.def);
    const hide = this.def.model ? MODEL_HIDE[this.def.model] : undefined;
    const slots = [...PERF_SLOTS, ...STYLE_SLOTS].filter((s) => (!ride || s.rides) && !hide?.has(s.id));
    const rename: Partial<Record<SlotId, string>> = this.def.model === 'tank' ? { tires: 'Tracks', livery: 'Camouflage', plate: 'Hull number' } : {};
    return slots.map((s) => (rename[s.id] ? { ...s, label: rename[s.id]! } : s));
  }

  private stats(up = this.owned.upgrades, compound = this.owned.compound) {
    return buildStats(this.def, up, compound);
  }

  /** The value line under a slot's name. */
  private slotValue(s: SlotId): { value: string; level?: [number, number]; tuned: boolean } {
    const o = this.owned, L = o.look, def = this.def;
    if (s === 'compound') {
      const base = def.params.compound ?? 0, c = o.compound < 0 ? base : o.compound;
      return { value: COMPOUND_NAMES[c], tuned: c !== base };
    }
    if (isPerf(s)) {
      const u = this.partDef(s), lvl = o.upgrades[s];
      return { value: levelText(u, lvl).name, level: [lvl, u.price.length], tuned: lvl > 0 };
    }
    const f = defaultLook(def);
    switch (s) {
      case 'paint': return { value: `${PAINT_NAMES[PAINTS.indexOf(L.color)] ?? 'Custom'} · ${L.finish}`, tuned: L.color !== f.color || L.finish !== f.finish };
      case 'wheels': {
        const names = rimNames(def), colours = rimColors(def);
        // The truck shows the old silver default as olive.
        const rc = def.model === 'gunTruck' && L.rimColor === 0xc8ccd2 ? 0x2e331c : L.rimColor;
        const ci = colours.indexOf(rc);
        return { value: `${names[L.rim] ?? names[0]} · ${rimColorNames(def)[ci] ?? 'custom'}`, tuned: (L.rim !== 0 && L.rim < names.length) || rc !== f.rimColor };
      }
      case 'livery': return { value: liveryNames(this.def)[L.stripes] ?? LIVERY[0], tuned: L.stripes > 0 };
      case 'spoiler': return { value: SPOILERS[L.spoiler] ?? 'None', tuned: L.spoiler > 0 };
      case 'bumper': return { value: BUMPERS[L.bumper ?? 0], tuned: (L.bumper ?? 0) > 0 };
      case 'skirts': return { value: SKIRTS[L.skirts ?? 0], tuned: (L.skirts ?? 0) > 0 };
      case 'stance': return { value: L.ride === 0 ? 'Stock height' : `${L.ride > 0 ? '+' : '−'}${Math.round(Math.abs(L.ride) * 1000)} mm`, tuned: L.ride !== 0 };
      case 'tint': return { value: L.tint === 0 ? 'Clear' : `${Math.round(L.tint * 100)}% film`, tuned: Math.abs(L.tint - f.tint) > 0.03 };
      case 'glow': return { value: L.underglow < 0 ? 'Off' : GLOW_NAMES[UNDERGLOW.indexOf(L.underglow)] ?? 'Custom', tuned: L.underglow >= 0 };
      case 'horn': return { value: HORNS[L.horn ?? 0]?.name ?? 'Stock', tuned: (L.horn ?? 0) > 0 };
      case 'plate': return { value: L.plate, tuned: L.plate !== f.plate };
    }
    return { value: '', tuned: false };
  }

  /** Cost of the next level of a performance slot, or null at max. */
  private nextCost(s: UpgradeKey) {
    const u = this.partDef(s), o = this.owned, lvl = o.upgrades[s];
    if (lvl >= u.price.length) return null;
    return { level: lvl + 1, price: costTo(this.def, o, u, lvl + 1) };
  }

  /** Fits a performance level (paying for what isn't owned), then rebuilds the car. */
  private fit(k: UpgradeKey, level: number) {
    const u = this.partDef(k), o = this.owned;
    const price = costTo(this.def, o, u, level);
    if (!this.spend(price)) return false;
    fitLevel(o, k, level);
    this.game.applyCurrentCar();
    this.game.save.touch();
    this.say(`${u.label}: ${levelText(u, level).name}${price ? ` fitted, −${rupees(price)}` : ' refitted'}`);
    return true;
  }

  private maxAll() {
    const o = this.owned;
    return UPGRADES.reduce((n, u) => n + costTo(this.def, o, u, u.price.length), 0);
  }

  private overview() {
    const o = this.owned;
    const slot = (s: SlotDef, side: 'perf' | 'style') => {
      const v = this.slotValue(s.id);
      const quick = side === 'perf' && s.id !== 'compound' ? this.nextCost(s.id as UpgradeKey) : null;
      const main = h(`button.gx-slot${v.tuned ? '.tuned' : ''}`, {
        'data-k': `slot:${s.id}`, 'data-slot': s.id, ariaLabel: `${s.label}: ${v.value}`,
        onclick: () => this.openSlot(s.id),
      },
        h('span.gx-slot-ic', { html: icon(s.id) }),
        h('span.gx-slot-txt', {}, h('span.gx-slot-name', {}, s.label), h('span.gx-slot-val', {}, v.value)),
        v.level ? h('span.gx-pips', { ariaHidden: 'true' }, ...Array.from({ length: v.level[1] }, (_, i) => h(`i${i < v.level![0] ? '.on' : ''}`))) : h('span.gx-chev', { html: icon('back') }),
      );
      if (side === 'style') {
        // Looks are free: ‹ › swaps to the previous or next option right here, no extra screen.
        const step = this.stepper(s.id);
        return step ? h('div.gx-slot-row', {}, main, step) : h('div.gx-slot-row', {}, main);
      }
      if (s.id === 'compound') return h('div.gx-slot-row', {}, main);
      const k = s.id as UpgradeKey;
      const short = quick ? quick.price - this.data.coins : 0;
      const up = quick
        ? h(`button.gx-quick${short > 0 ? '.short' : ''}`, {
            'data-k': `quick:${k}`, 'data-preview': `${k}:${quick.level}`, 'data-price': String(quick.price),
            disabled: short > 0,
            ariaLabel: `Fit ${levelText(this.partDef(k), quick.level).name} for ${quick.price ? rupees(quick.price) : 'free'}`,
            title: short > 0 ? `${rupees(short)} more needed` : `Next level: ${levelText(this.partDef(k), quick.level).name}`,
            onclick: () => { if (this.fit(k, quick.level)) this.render(this.nextCost(k) ? `quick:${k}` : `slot:${k}`); },
          }, h('span', { html: icon(short > 0 ? 'lock' : 'plus') }), quick.price ? rupees(quick.price) : 'Free')
        : h('span.gx-quick.max', { ariaLabel: 'Fully upgraded' }, h('span', { html: icon('check') }), 'Max');
      return h('div.gx-slot-row', {}, main, up);
    };
    const all = this.slots();
    const perf = all.filter((s) => isPerf(s.id));
    const style = all.filter((s) => !isPerf(s.id));
    const maxCost = this.maxAll();
    const short = maxCost - this.data.coins;
    const fitted = UPGRADES.reduce((n, u) => n + o.upgrades[u.key], 0);
    const total = UPGRADES.reduce((n, u) => n + u.price.length, 0);
    const tuned = style.filter((s) => this.slotValue(s.id).tuned).length;
    const stats = this.statsPanel(this.stats());
    const maxBtn = maxCost > 0
      ? h('button.ui-btn.primary.gx-max', {
          'data-k': 'max', 'data-preview': 'max', 'data-price': String(maxCost), disabled: short > 0,
          title: short > 0 ? `${rupees(short)} more needed` : 'Fit the top level of every part',
          onclick: () => {
            if (!this.spend(maxCost)) return;
            for (const u of UPGRADES) fitLevel(o, u.key, u.price.length);
            this.game.applyCurrentCar();
            this.game.save.touch();
            this.say(`Maxed out, −${rupees(maxCost)}`);
            this.render('slot:engine');
          },
        }, h('span', { html: icon(short > 0 ? 'lock' : 'max') }), h('span.gx-max-txt', {}, h('b', {}, 'Max out'), h('small', {}, short > 0 ? `${rupees(maxCost)} · need ${rupees(short)}` : rupees(maxCost))))
      : h('div.gx-maxed', {}, h('span', { html: icon('check') }), 'Fully built');
    const resetLook = h('button.ui-btn.ghost.small', {
      'data-k': 'reset-look', title: 'Factory paint, wheels and body',
      onclick: () => { Object.assign(o.look, defaultLook(this.def)); this.game.save.touch(); this.game.applyCurrentCar(); this.say('Factory look restored'); this.render('reset-look'); },
    }, h('span', { html: icon('reset') }), 'Factory look');
    const meter = (n: number, of: number) => h('span.gx-meter', { ariaHidden: 'true' }, h('i', { style: { transform: `scaleX(${n / Math.max(1, of)})` } }));
    return h('div.gx-body.gx-build', {},
      h('section.gx-col.gx-perf', { ariaLabel: 'Performance parts' },
        h('h3.gx-col-title', {}, h('span', {}, 'Performance'), h('small', {}, `${fitted}/${total} fitted`), meter(fitted, total)),
        h('div.gx-slots', {}, ...perf.map((s, i) => { const r = slot(s, 'perf'); if (i === 0) r.firstElementChild!.setAttribute('data-autofocus', ''); return r; }))),
      h('section.gx-col.gx-style', { ariaLabel: 'Style parts' },
        h('h3.gx-col-title', {}, h('span', {}, 'Style'), h('small', {}, `${tuned}/${style.length} changed · free`), meter(tuned, style.length)),
        h('div.gx-slots', {}, ...style.map((s) => slot(s, 'style'))),
        isRide(this.def) ? h('p.gx-note', {}, 'Bikes and autos take paint and horns; body parts are for cars.') : null,
        resetLook),
      h('section.gx-card.gx-sum', { ariaLabel: 'Build ratings' },
        h('div.gx-sum-head', {}, h('h3', {}, 'Ratings'), this.repairRow()),
        stats, maxBtn),
      this.prompts([['A', 'Enter', 'Open part'], ['LB RB', 'Q E', 'Screens'], ['B', 'Esc', 'Close']]),
    );
  }

  /** ‹ › on a style row: fits the previous or next option of the part's main list in one press. */
  private stepper(id: SlotId) {
    if (id === 'plate') return null;
    const opts = this.sections(id)[0]?.opts ?? [];
    if (opts.length < 2) return null;
    const go = (dir: -1 | 1) => () => {
      const list = this.sections(id)[0]?.opts ?? [];
      const i = list.findIndex((o) => o.on);
      const next = list[(Math.max(0, i) + dir + list.length) % list.length];
      next.apply();
      const horn = (next as Opt & { horn?: number }).horn;
      if (horn) this.playHorn(horn);
      this.render(`step:${id}:${dir}`);
    };
    const name = ([...PERF_SLOTS, ...STYLE_SLOTS].find((x) => x.id === id)?.label ?? id).toLowerCase();
    return h('span.gx-step', {},
      h('button', { 'data-k': `step:${id}:-1`, ariaLabel: `Previous ${name}`, title: `Previous ${name}`, onclick: go(-1), html: icon('back') }),
      h('button.next', { 'data-k': `step:${id}:1`, ariaLabel: `Next ${name}`, title: `Next ${name}`, onclick: go(1), html: icon('back') }));
  }

  // ---------- Build: one part ----------

  private openSlot(s: SlotId) {
    if (s === this.slot) return;
    this.stopHorn();
    this.clearLookPreview();
    this.slot = s;
    this.pick = null;
    this.render('opt:first');
  }

  private sections(s: SlotId): Section[] {
    const o = this.owned, L = o.look, def = this.def;
    /** Fits a style change: the real look changes and the car is rebuilt (or just repainted). */
    const look = (fn: (l: CarLook) => void, kind: PreviewKind = 'model') => () => {
      fn(L);
      this.game.save.touch();
      // What is fitted now is what the preview showed: nothing to put back.
      this.pv.shown = this.pv.want = null;
      this.pv.timer = 0;
      if (kind !== 'paint') this.game.applyCurrentCar();
      else this.game.car.repaint(L.color, L.finish);
      this.render();
    };
    const opt = (key: string, label: string, on: boolean, fn: (l: CarLook) => void, art?: string | number, note?: string, kind: PreviewKind = 'model'): Opt =>
      ({ key, label, on, apply: look(fn, kind), preview: fn, kind, art, note, price: 0 });
    if (s === 'compound') {
      const base = def.params.compound ?? 0, cur = o.compound < 0 ? base : o.compound;
      return [{
        layout: 'list',
        opts: COMPOUND_NAMES.map((n, i) => {
          const free = i === base || (o.compounds ?? []).includes(i);
          return {
            key: `c${i}`, label: n, note: COMPOUND_NOTES[i] + (i === base ? ' Factory fit.' : ''), on: i === cur,
            price: free ? 0 : COMPOUND_PRICE, stats: this.stats(o.upgrades, i === base ? -1 : i),
            apply: () => {
              if (!free && !this.spend(COMPOUND_PRICE)) return;
              if (!free) o.compounds = [...(o.compounds ?? []), i];
              o.compound = i === base ? -1 : i;
              this.game.applyCurrentCar();
              this.game.save.touch();
              this.say(`${n} tyres fitted${free ? '' : `, −${rupees(COMPOUND_PRICE)}`}`);
            },
          };
        }),
      }];
    }
    if (isPerf(s)) {
      const u: UpgradeDef = this.partDef(s);
      const bought = boughtLevel(o, s);
      return [{
        layout: 'list',
        opts: u.desc.map((_, lvl) => {
          const t = levelText(u, lvl);
          return {
            key: `l${lvl}`, label: t.name, note: t.note, on: o.upgrades[s] === lvl,
            price: lvl <= bought ? 0 : costTo(def, o, u, lvl),
            stats: this.stats({ ...o.upgrades, [s]: lvl }),
            apply: () => void this.fit(s, lvl),
          };
        }),
      }];
    }
    const custom = (cur: number, set: (c: number) => void, known: number[]) => {
      const isCustom = cur >= 0 && !known.includes(cur);
      const input = h('input', { type: 'color', value: hex(Math.max(0, cur)), ariaLabel: 'Mix your own colour', 'data-k': `custom:${s}`, onchange: (e: Event) => set(parseInt((e.target as HTMLInputElement).value.slice(1), 16)) });
      return h(`label.gx-tile.custom${isCustom ? '.on' : ''}`, { title: 'Mix your own' },
        h('span.gx-swatch.mix', { style: isCustom ? { background: hex(cur) } : {} }), h('span.gx-tile-label', {}, 'Custom'), input);
    };
    switch (s) {
      case 'paint':
        return [
          { title: 'Colour', layout: 'grid', opts: PAINTS.map((c, i) => opt(`p${i}`, PAINT_NAMES[i], c === L.color, (l) => (l.color = c), c, undefined, 'paint')),
            extra: custom(L.color, (c) => look((l) => (l.color = c), 'paint')(), PAINTS) },
          { title: 'Finish', layout: 'grid', opts: FINISHES.map((f) => opt(`f:${f}`, f[0].toUpperCase() + f.slice(1), f === L.finish, (l) => (l.finish = f), `<span class="finish-chip finish-${f}" style="--c:${hex(L.color)}"></span>`, FINISH_NOTE[f], 'paint')) },
        ];
      case 'wheels': {
        const model = def.model && MODEL_RIMS[def.model] ? def.model : null;
        const names = rimNames(def), colours = rimColors(def), cnames = rimColorNames(def);
        const rimC = model === 'gunTruck' && L.rimColor === 0xc8ccd2 ? 0x2e331c : L.rimColor;
        const art = (i: number) => (model ? modelRimArt(model, i, rimC) : rimArt(i, rimC, def.id));
        const notes = model ? MODEL_RIM_NOTE[model] : RIM_NOTE;
        return [
          { title: model === 'f1' ? 'Wheel face' : 'Style', layout: 'grid', opts: names.map((r, i) => opt(`r${i}`, r, i === (L.rim < names.length ? L.rim : 0), (l) => (l.rim = i), art(i), notes[i])) },
          { title: model === 'f1' ? 'Cover colour' : 'Colour', layout: 'grid', opts: colours.map((c, i) => opt(`rc${i}`, cnames[i], c === rimC, (l) => (l.rimColor = c), c)),
            extra: custom(rimC, (c) => look((l) => (l.rimColor = c))(), colours) },
        ];
      }
      case 'livery': {
        const out: Section[] = [{ title: 'Pattern', layout: 'grid', opts: liveryNames(this.def).map((n, i) => opt(`s${i}`, n, i === L.stripes, (l) => (l.stripes = i), stripeArt(i, L.stripeColor))) }];
        if (L.stripes) out.push({ title: 'Stripe colour', layout: 'grid', opts: PAINTS.slice(0, 8).map((c, i) => opt(`sc${i}`, PAINT_NAMES[i], c === L.stripeColor, (l) => (l.stripeColor = c), c)) });
        return out;
      }
      case 'spoiler':
        return [{ layout: 'grid', opts: SPOILERS.map((n, i) => opt(`sp${i}`, n, i === L.spoiler, (l) => (l.spoiler = i), spoilerArt(i), SPOILER_NOTE[i])) }];
      case 'bumper':
        return [{ layout: 'grid', opts: BUMPERS.map((n, i) => opt(`b${i}`, n, i === (L.bumper ?? 0), (l) => (l.bumper = i), bumperArt(i), BUMPER_NOTE[i])) }];
      case 'skirts':
        return [{ layout: 'grid', opts: SKIRTS.map((n, i) => opt(`k${i}`, n, i === (L.skirts ?? 0), (l) => (l.skirts = i), skirtArt(i), SKIRT_NOTE[i])) }];
      case 'stance': {
        const mm = (v: number) => (v === 0 ? 'Stock' : `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 1000)} mm`);
        const near = STANCE.reduce((a, b) => (Math.abs(b - L.ride) < Math.abs(a - L.ride) ? b : a));
        return [{ layout: 'grid', opts: STANCE.map((v, i) => opt(`st${i}`, mm(v), v === near, (l) => (l.ride = v), stanceArt(v), v < 0 ? 'Lower looks mean; mind the speed breakers.' : v > 0 ? 'Clears broken roads and kerbs.' : 'Factory ride height.', 'sim')) }];
      }
      case 'tint':
        return [{ layout: 'grid', opts: TINTS.map((t, i) => opt(`t${i}`, t === 0 ? 'Clear' : `${Math.round(t * 100)}%`, Math.abs(t - L.tint) < 0.03, (l) => (l.tint = t), `<span class="tint-chip" style="--t:${0.12 + t * 0.85}"></span>`, 'Window film. The windscreen stays legal.')) }];
      case 'glow':
        return [{ layout: 'grid', opts: [
          opt('g-off', 'Off', L.underglow < 0, (l) => (l.underglow = -1), '<span class="glow-chip off"></span>', 'No lights under the car.'),
          ...UNDERGLOW.map((c, i) => opt(`g${i}`, GLOW_NAMES[i], c === L.underglow, (l) => (l.underglow = c), `<span class="glow-chip" style="--g:${hex(c)}"></span>`, 'LED tubes under the sills light the road round the car. Brightest after dark.')),
        ] }];
      case 'horn':
        return [{ layout: 'list', opts: HORNS.map((hn, i) => ({ ...opt(`h${i}`, hn.name, i === (L.horn ?? 0), (l) => (l.horn = i), undefined, hn.note), preview: undefined, horn: hn.pitch })) }];
      case 'plate': {
        const input = h('input.plate', {
          value: L.plate, maxLength: 13, spellcheck: false, ariaLabel: 'Number plate', 'data-k': 'plate',
          onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); },
          onchange: (e: Event) => look((l) => (l.plate = (e.target as HTMLInputElement).value.toUpperCase().slice(0, 13) || 'DL 3C AB 1234'))(),
        });
        return [{ layout: 'grid', opts: [], extra: h('label.plate-edit', {}, h('span.plate-ind', {}, 'IND'), input) }];
      }
    }
    return [];
  }

  private slotView(s: SlotId) {
    const all = this.slots();
    if (!all.some((x) => x.id === s)) return this.overview();
    const def = all.find((x) => x.id === s)!;
    const perf = isPerf(s);
    const secs = this.sections(s);
    const opts = secs.flatMap((x) => x.opts);
    for (const x of opts) this.optMap.set(x.key, x);
    const equipped = opts.find((x) => x.on);
    let picked = opts.find((x) => x.key === this.pick) ?? null;
    if (picked?.on) picked = null;
    const current = this.stats();
    let firstFocus = true;
    const row = (x: Opt, layout: Section['layout']) => {
      const afford = x.price <= this.data.coins;
      const state = x.on ? 'Fitted' : x.price === 0 ? (perf ? 'Owned' : '') : rupees(x.price);
      const el = h(`button.gx-opt.${layout}${x.on ? '.on' : ''}${x.key === picked?.key ? '.picked' : ''}${x.price > 0 ? '.buy' : ''}${!afford ? '.short' : ''}`, {
        'data-k': `opt:${x.key}`, 'data-opt': x.key, ariaPressed: String(x.on), title: x.note ?? x.label,
        ariaLabel: `${x.label}${x.note ? `, ${x.note}` : ''}${state ? `, ${state}` : ''}${!afford ? `, need ${rupees(x.price - this.data.coins)} more` : ''}`,
        onclick: () => {
          if (x.horn) this.playHorn(x.horn);
          if (x.on) return;
          // Free options fit at once; paid ones take a second press (or the Buy button) to confirm.
          if (x.price > 0 && this.pick !== x.key) {
            this.pick = x.key;
            this.render(`opt:${x.key}`);
            return;
          }
          this.pick = null;
          x.apply();
          this.render(`opt:${x.key}`);
        },
      },
        x.art === undefined ? (x.horn ? h('span.gx-horn-ic', { html: icon('horn') }) : null) : typeof x.art === 'number' ? h('span.gx-swatch', { style: { background: hex(x.art) } }) : h('span.gx-art', { html: x.art }),
        h('span.gx-opt-txt', {}, h('span.gx-opt-name', {}, x.label), layout === 'list' && x.note ? h('span.gx-opt-note', {}, x.note) : null),
        state ? h(`span.gx-opt-state${x.on ? '.on' : ''}`, {}, x.on ? h('span', { html: icon('check') }) : !afford ? h('span', { html: icon('lock') }) : null, state) : null,
      );
      if (firstFocus && (x.on || (!equipped && x === opts[0]))) {
        el.dataset.autofocus = '';
        el.dataset.k = 'opt:first';
        firstFocus = false;
      }
      return el;
    };
    const list = h('div.gx-opts', {}, ...secs.map((sec) =>
      h(`div.gx-sec.${sec.layout}`, {},
        sec.title ? h('h4.gx-sec-title', {}, sec.title) : null,
        h('div.gx-sec-body', {}, ...sec.opts.map((x) => row(x, sec.layout)), sec.extra ?? null))));
    const info = picked ?? equipped;
    const order = all.findIndex((x) => x.id === s);
    // Every part of the car in two rows of tabs (performance, style): Q / E step through them.
    const cat = (x: SlotDef) => h(`button.gx-cat${x.id === s ? '.on' : ''}${this.slotValue(x.id).tuned ? '.tuned' : ''}`, {
      'data-k': `cat:${x.id}`, title: x.label, ariaLabel: x.label, role: 'tab', ariaSelected: String(x.id === s),
      onclick: () => this.openSlot(x.id), html: icon(x.id),
    });
    const cats = h('nav.gx-cats', { ariaLabel: 'Parts' },
      h('div.gx-cat-row', { role: 'tablist', ariaLabel: 'Performance parts' }, h('span.gx-cat-label', {}, 'Perf'), ...all.filter((x) => isPerf(x.id)).map(cat)),
      h('div.gx-cat-row', { role: 'tablist', ariaLabel: 'Style parts' }, h('span.gx-cat-label', {}, 'Style'), ...all.filter((x) => !isPerf(x.id)).map(cat)));
    const head = h('div.gx-slot-head', {},
      h('button.ui-icon-btn', { 'data-k': 'back', title: 'Back to the build (Esc)', ariaLabel: 'Back to the build', onclick: () => this.back(), html: icon('back') }),
      h('h2.gx-slot-title', {}, h('span', { html: icon(s) }), def.label),
      h('span.gx-slot-count', {}, h('kbd.k', {}, 'Q'), `${order + 1} / ${all.length}`, h('kbd.k', {}, 'E')),
    );
    // Action bar: what Enter / A does with the picked option, plus Max this part.
    let act: HTMLElement;
    if (picked) {
      const short = picked.price - this.data.coins;
      act = h('button.ui-btn.primary.gx-act', {
        'data-k': 'act', disabled: short > 0,
        onclick: () => { this.pick = null; picked!.apply(); this.render(`opt:${picked!.key}`); },
      }, short > 0 ? h('span', { html: icon('lock') }) : h('span', { html: icon('check') }),
        short > 0 ? `${picked.label} · need ${rupees(short)} more` : `Buy & fit ${picked.label} · ${rupees(picked.price)}`);
    } else act = h('div.gx-act-hint', {}, perf
      ? 'Highlight a part to compare. Press again to buy. Owned parts refit free.'
      : s === 'horn' ? 'Highlight a horn to hear it. Fitting is free.' : s === 'plate' ? 'Type your plate, Enter to fit.' : 'Highlight to preview on the car. Fitting is free.');
    let maxThis: HTMLElement | null = null;
    if (perf && s !== 'compound') {
      const u = this.partDef(s), top = u.price.length;
      const cost = costTo(this.def, this.owned, u, top);
      if (this.owned.upgrades[s] < top)
        maxThis = h('button.ui-btn.gx-max-this', {
          'data-k': 'max-this', 'data-alt': '', 'data-preview': `${s}:${top}`, 'data-price': String(cost), disabled: cost > this.data.coins,
          onclick: () => { if (this.fit(s, top)) this.render(`opt:l${top}`); },
        }, h('span', { html: icon('max') }), cost ? `Max ${u.label} · ${rupees(cost)}` : `Refit ${levelText(u, top).name}`);
    }
    const priceLine = info && !info.on && info.price > 0
      ? h(`p.gx-detail-price${info.price > this.data.coins ? '.short' : ''}`, {}, h('b', {}, rupees(info.price)),
          info.price > this.data.coins ? ` · need ${rupees(info.price - this.data.coins)} more` : ` · ${rupees(this.data.coins - info.price)} left after`)
      : info?.on ? h('p.gx-detail-price.on', {}, h('span', { html: icon('check') }), 'Fitted') : null;
    const detail = h('section.gx-card.gx-detail', { ariaLabel: perf ? 'Ratings' : 'Part' },
      h('h3', {}, info?.label ?? def.label),
      h('p.gx-detail-note', { hidden: !info?.note }, info?.note ?? ''),
      priceLine,
      perf ? this.statsPanel(current, picked?.stats) : h('p.gx-cosmetic', {}, 'Looks only: no change to performance.'),
      perf ? h('div.gx-legend', {}, h('span.up', {}, 'Better'), h('span.down', {}, 'Worse')) : null,
    );
    const prompts: Prompt[] = [['A', 'Enter', picked ? 'Confirm' : perf ? 'Pick' : 'Fit']];
    if (maxThis) prompts.push(['Y', 'F', 'Max part']);
    prompts.push(['LB RB', 'Q E', 'Parts'], ['B', 'Esc', 'Back']);
    return h('div.gx-body.gx-part', {},
      h('section.gx-card.gx-list', { ariaLabel: `${def.label} options` }, head, cats, list),
      detail,
      h('div.gx-actbar', {}, act, maxThis),
      this.prompts(prompts),
    );
  }

  // ---------- Look preview on the car ----------

  /** Wants the option with this key shown on the car (null: the fitted look). Paint shows at once. */
  private wantLook(key: string | null) {
    const o = key ? this.optMap.get(key) : null;
    const k = o?.preview && !o.on ? key : null;
    if (k === this.pv.want) return;
    this.pv.want = k;
    // Paint is a material change: instant. Anything rebuilt waits for the highlight to settle.
    this.pv.timer = o?.kind === 'paint' || (!k && this.pv.kind === 'paint') ? 0.001 : 0.09;
  }

  private applyPreview() {
    const k = this.pv.want;
    if (k === this.pv.shown) return;
    const o = k ? this.optMap.get(k) : null;
    const real = this.owned.look;
    const kind: PreviewKind = o?.kind ?? this.pv.kind ?? 'model';
    const look = o?.preview ? structuredClone(real) : real;
    o?.preview?.(look);
    // Going back to the fitted look undoes the kind of change that was shown.
    this.showLook(look, o ? kind : this.pv.kind ?? 'model');
    this.pv.shown = o ? k : null;
    this.pv.kind = o ? kind : null;
  }

  private showLook(l: CarLook, kind: PreviewKind) {
    const def = this.def;
    if (kind === 'paint') this.game.car.repaint(l.color, l.finish);
    else if (kind === 'sim') {
      // Ride height lives in the sim's suspension mounts: rebuild through the car, then restore the save.
      const o = this.owned, keep = o.look;
      o.look = l;
      this.game.applyCurrentCar();
      o.look = keep;
    } else this.game.car.build(def, l, this.game.sim.carInfo);
  }

  /** Puts the fitted look back now (leaving a part or the garage). */
  private clearLookPreview() {
    this.pv.want = null;
    this.pv.timer = 0;
    if (this.pv.shown && this.open) this.showLook(this.owned.look, this.pv.kind ?? 'model');
    this.pv.shown = null;
    this.pv.kind = null;
  }

  // ---------- Horn preview ----------

  /** Plays a horn at the car's own pitch times `mult`, cutting off the one before. */
  private playHorn(mult: number) {
    const audio = this.game.audio;
    audio.start();
    const ctx = audio.ctx;
    if (!ctx) return;
    this.stopHorn();
    const token = ++this.hornToken;
    // The car's own horn pitch lives in CarAudio's private profile (same reach-in as applyHorn below).
    const base = (audio as unknown as { profile?: { horn?: number } }).profile?.horn ?? 1;
    void loadSample(ctx, 'horn_loop').then((buf) => {
      if (token !== this.hornToken || !this.open) return;
      const t = ctx.currentTime, len = 0.62;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.85, t + 0.015);
      g.gain.setValueAtTime(0.85, t + len - 0.08);
      g.gain.linearRampToValueAtTime(0, t + len);
      g.connect(audio.master);
      const src: AudioScheduledSourceNode[] = [];
      if (buf) {
        const s = ctx.createBufferSource();
        s.buffer = buf;
        s.loop = true;
        s.playbackRate.value = base * mult;
        s.connect(g);
        src.push(s);
      } else {
        // No clip: the classic two detuned square tones.
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2200;
        lp.connect(g);
        g.gain.value = 0.35;
        for (const f of [420, 520]) {
          const osc = ctx.createOscillator();
          osc.type = 'square';
          osc.frequency.value = f * base * mult;
          const og = ctx.createGain();
          og.gain.value = 0.25;
          osc.connect(og).connect(lp);
          src.push(osc);
        }
      }
      for (const s of src) {
        s.start(t);
        s.stop(t + len + 0.02);
      }
      src[0].onended = () => g.disconnect();
      this.horn = { src, g };
    });
  }

  private stopHorn() {
    this.hornToken++;
    this.hornHover = 0;
    const hn = this.horn, ctx = this.game.audio.ctx;
    this.horn = null;
    if (!hn || !ctx) return;
    const t = ctx.currentTime;
    hn.g.gain.cancelScheduledValues(t);
    hn.g.gain.setValueAtTime(hn.g.gain.value, t);
    hn.g.gain.linearRampToValueAtTime(0, t + 0.04);
    for (const s of hn.src) try { s.stop(t + 0.05); } catch { /* already stopped */ }
  }

  // ---------- Ratings ----------

  /** Stat bars for `base`, with green/red changes towards `next` when given, under the rating before → after. */
  private statsPanel(base: Stats, next?: Stats) {
    const def = this.def;
    const el = h('div.gx-stats', {},
      h('div.gx-rating', {},
        h('span', { className: `class-badge cls-${carClass(def)}` }, carClass(def)),
        h('b.gx-rating-now', {}, String(buildRating(def, base))),
        h('span.gx-rating-to', { ariaHidden: 'true' }, h('span', { html: icon('back') }), h('b', {})),
        h('small', {}, 'rating')),
      h('div', { role: 'list' }, ...STAT_KEYS.map((k) =>
        h('div.gx-stat', { role: 'listitem', 'data-stat': k },
          h('span.gx-stat-name', {}, STAT_LABELS[k]),
          h('span.gx-stat-bar', {}, h('i.base'), h('i.delta')),
          h('b.gx-stat-num', {}),
          h('span.gx-stat-d', {})))));
    this.statsEl = el;
    this.statsBase = base;
    this.paintStats(next);
    return el;
  }

  private paintStats(next?: Stats | null) {
    const el = this.statsEl, base = this.statsBase;
    if (!el || !base) return;
    for (const k of STAT_KEYS) {
      const row = el.querySelector<HTMLElement>(`[data-stat="${k}"]`)!;
      const a = base[k], b = next ? next[k] : a;
      const pa = Math.min(1, a / STAT_MAX) * 100, pb = Math.min(1, b / STAT_MAX) * 100;
      const [baseEl, deltaEl] = row.querySelectorAll<HTMLElement>('.gx-stat-bar i');
      baseEl.style.width = `${Math.min(pa, pb)}%`;
      deltaEl.style.left = `${Math.min(pa, pb)}%`;
      deltaEl.style.width = `${Math.abs(pb - pa)}%`;
      const d = b - a;
      row.classList.toggle('up', d > 0);
      row.classList.toggle('down', d < 0);
      row.querySelector('.gx-stat-num')!.textContent = String(b);
      row.querySelector('.gx-stat-d')!.textContent = d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '';
    }
    const r0 = buildRating(this.def, base), r1 = next ? buildRating(this.def, next) : r0;
    const to = el.querySelector<HTMLElement>('.gx-rating-to')!;
    to.classList.toggle('show', r1 !== r0);
    to.classList.toggle('down', r1 < r0);
    to.querySelector('b')!.textContent = r1 !== r0 ? `${r1} (${r1 > r0 ? '+' : '−'}${Math.abs(r1 - r0)})` : '';
  }

  /** The wallet's "after" line for a price under the pointer or focus. */
  private walletAfter(price: number | null) {
    const after = this.wallet?.querySelector<HTMLElement>('.gx-wallet-after');
    if (!after) return;
    const show = price !== null && price > 0;
    after.textContent = show ? (price! > this.data.coins ? `need ${rupees(price! - this.data.coins)} more` : `→ ${rupees(this.data.coins - price!)}`) : '';
    after.classList.toggle('short', show && price! > this.data.coins);
    this.wallet!.classList.toggle('previewing', show);
  }

  /**
   * Everything that follows the highlight (pointer or focus): the leader line, stat changes, the
   * wallet's after-price, the look on the car and the horn. The pointer wins while it is over an
   * option; leaving the options hands back to the focused one.
   */
  private hover(t: Element | null, pointer: boolean) {
    this.leaderFor(t);
    const o = this.owned;
    let at = t?.closest<HTMLElement>('[data-preview], [data-opt], [data-price]') ?? null;
    if (!at && pointer) at = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-preview], [data-opt]') ?? null;
    if (at && !this.el.contains(at)) at = null;
    const optKey = at?.dataset.opt ?? null;
    const opt = optKey ? this.optMap.get(optKey) : undefined;
    // Look preview and horn.
    this.wantLook(opt?.preview ? optKey : this.pick && this.optMap.get(this.pick)?.preview ? this.pick : null);
    if (opt?.horn && optKey !== this.hornKey) {
      this.hornKey = optKey;
      // Keys and pad: at once. Pointer: after a short dwell, so sweeping across the list stays quiet.
      if (pointer) this.hornHover = 0.15;
      else {
        this.hornHover = 0;
        this.playHorn(opt.horn);
      }
    } else if (!opt?.horn) {
      this.hornKey = null;
      this.hornHover = 0;
    }
    // The part card names what is highlighted (style parts have no Buy step to show it otherwise).
    const card = this.el.querySelector<HTMLElement>('.gx-detail');
    if (card && this.slot && !isPerf(this.slot) && !this.pick) {
      const show = opt ?? [...this.optMap.values()].find((x) => x.on);
      if (show) {
        card.querySelector('h3')!.textContent = show.label;
        const note = card.querySelector<HTMLElement>('.gx-detail-note')!;
        note.textContent = show.note ?? '';
        note.hidden = !show.note;
        card.querySelector<HTMLElement>('.gx-detail-price')?.toggleAttribute('hidden', !show.on);
      }
    }
    // Wallet after-price.
    const price = opt ? (opt.on ? 0 : opt.price) : at?.dataset.price ? Number(at.dataset.price) : this.pick ? this.optMap.get(this.pick)?.price ?? null : null;
    this.walletAfter(price);
    if (!this.statsEl) return;
    let next: Stats | null = null;
    if (at?.dataset.preview === 'max') {
      const up = { ...o.upgrades };
      for (const u of UPGRADES) up[u.key] = u.price.length;
      next = this.stats(up);
    } else if (at?.dataset.preview) {
      const [k, l] = at.dataset.preview.split(':');
      next = this.stats({ ...o.upgrades, [k]: Number(l) });
    } else if (opt?.stats) next = opt.stats;
    else if (this.slot && this.pick) next = this.optMap.get(this.pick)?.stats ?? null;
    this.paintStats(next);
  }

  // ---------- Leader line from a slot to its part on the car ----------

  private leaderFor(t: Element | null) {
    const row = t?.closest<HTMLElement>('.gx-slot-row');
    const b = row?.querySelector<HTMLElement>('button[data-slot]') ?? t?.closest<HTMLElement>('button[data-slot]') ?? null;
    this.leaderSlot = b && innerWidth > 820 ? (b.dataset.slot as SlotId) : null;
    this.leaderFrom = this.leaderSlot ? b : null;
    this.leader.classList.toggle('show', !!this.leaderSlot);
  }

  private lv = new THREE.Vector3();
  private drawLeader() {
    const s = this.leaderSlot, from = this.leaderFrom;
    if (!s || !from || !from.isConnected) {
      if (this.leader.classList.contains('show')) this.leader.classList.remove('show');
      return;
    }
    const d = this.def;
    const [x, y, z] = this.anchor(s, d);
    const car = this.game.car;
    this.lv.set(x, car.car.groundY + y, z);
    car.root.localToWorld(this.lv);
    this.lv.project(this.game.camera);
    if (this.lv.z > 1) return;
    const px = (this.lv.x * 0.5 + 0.5) * innerWidth, py = (-this.lv.y * 0.5 + 0.5) * innerHeight;
    const r = from.getBoundingClientRect();
    const left = from.closest('.gx-perf') !== null;
    const sx = left ? r.right + 6 : r.left - 6, sy = r.top + r.height / 2;
    const ex = sx + (left ? 28 : -28);
    const [line, dot, ring] = this.leader.children as unknown as [SVGPolylineElement, SVGCircleElement, SVGCircleElement];
    line.setAttribute('points', `${sx},${sy} ${ex},${sy} ${px},${py}`);
    for (const c of [dot, ring]) {
      c.setAttribute('cx', String(px));
      c.setAttribute('cy', String(py));
    }
  }

  /** Key prompts along the bottom: keyboard keys, or the controller's buttons while a pad drives. */
  private prompts(list: Prompt[]) {
    return h('div.gx-prompts', { ariaHidden: 'true' }, ...list.map(([pad, key, label]) => h('span', {},
      ...pad.split(' ').map((b) => h('kbd', { className: `pb pb-${b.toLowerCase()}` }, b)),
      ...key.split(' ').map((k) => h('kbd.k', {}, k)),
      label)));
  }
}

/**
 * The horn the player fitted: the car's own horn re-pitched. CarAudio resets the
 * pitch from its per-car profile on every setCar, so this runs after each
 * applyCurrentCar (wired in setup.ts).
 */
export function applyHorn(game: Game) {
  const d = game.save.data;
  const o: OwnedCar | undefined = d.owned[d.current];
  game.audio.setHornPitch(HORNS[o?.look.horn ?? 0]?.pitch ?? 1);
}
