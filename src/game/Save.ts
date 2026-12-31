import { CARS, UNLOCK_ALL_CARS, carById } from '../cars/catalog';
import { defaultLook } from '../cars/CarModel';
import { noUpgrades, type OwnedCar } from '../cars/upgrades';
import { areaById } from '../world/zones';
import type { WeatherKind } from '../env/Environment';
import type { Language } from '../lang/lang';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type SubtitleSize = 'normal' | 'large' | 'xl';

export interface Settings {
  /** The words on the screen (src/lang). */
  language: Language;
  quality: Quality;
  dynamicRes: boolean;
  /** Sharp: SMAA (crisp, a little shimmer on thin lines). Smooth: temporal AA (stable, softer). */
  antialias: 'sharp' | 'smooth';
  volume: number;
  music: number;
  /** NPC street language: clean, Dilli (rude) or full gaali (strong abuse, 18+). */
  streetTalk: 'clean' | 'dilli' | 'gaali';
  subtitles: boolean;
  subtitleSize: SubtitleSize;
  /** NPC lines spoken by Google's web text-to-speech (sends each line's text to Google). */
  onlineVoices: boolean;
  colorblind: boolean;
  /** Controller vibration strength, 0 (off) to 1. */
  vibration: number;
  /** Driving preset: 0 Arcade, 1 Simulation, 2 Drift. */
  preset: number;
  /** In-game minutes per real second. */
  timeScale: number;
  weather: WeatherKind | 'cycle';
  trafficDensity: number;
  crowdDensity: number;
  showPerf: boolean;
  /** The rear-view mirror at the top of the picture in circuit races. */
  raceMirror: boolean;
  /** Circuit races: `full` brakes for the bends and helps steer, `brakes` only brakes, `off` leaves it all to the player. */
  raceHelp: 'full' | 'brakes' | 'off';
  /** Custom key bindings: action → key codes. */
  keys: Record<string, string[]>;
  playerName: string;
}

export interface SaveData {
  version: 1;
  coins: number;
  current: string;
  owned: Record<string, OwnedCar>;
  /** During an Omni job: the player's car, and his own Omni if he has one, while the gang's stands in for it. */
  loan?: { car: string; van: OwnedCar | null };
  /** Collected coin pickups by id (respawn daily in game time). */
  collected: Record<string, number>;
  /** Best times per event id, seconds. */
  best: Record<string, number>;
  stats: { distance: number; nearMisses: number; crashes: number; events: number; earned: number; playTime: number };
  settings: Settings;
  hours: number;
  /** The part of the city last driven in (an AREAS id): the splash and menus open in its colours. */
  zone: string;
  /** Set once the 1000k starting coins have been granted (older saves get a one-time top-up). */
  startGrant?: boolean;
  /** Set once the save has moved to the High default (saves made under the old Medium default move once). */
  highDefault?: boolean;
  /** Set once the save has moved to the Ultra default (saves made under an older default move once). */
  ultraDefault?: boolean;
  /** The first-drive hints have been seen (or skipped). */
  coached?: boolean;
}

export const defaultSettings = (): Settings => ({
  language: 'en', quality: 'ultra', dynamicRes: true, antialias: 'sharp', volume: 0.8, music: 0.5, streetTalk: 'gaali', subtitles: true, subtitleSize: 'normal', onlineVoices: true, colorblind: false, vibration: 0.7,
  preset: 0, timeScale: 1, weather: 'cycle', trafficDensity: 1, crowdDensity: 1, showPerf: false, raceMirror: true, raceHelp: 'full', keys: {},
  playerName: '',
});

export function newOwned(id: string): OwnedCar {
  const def = carById(id), nitro = def.nitro ?? 0;
  return { upgrades: { ...noUpgrades(), nitro }, bought: { nitro }, look: defaultLook(def), compound: -1, damage: 0 };
}

/** Every car in the garage (all of them while UNLOCK_ALL_CARS is on). */
const startingCars = () => Object.fromEntries((UNLOCK_ALL_CARS ? CARS : [CARS[0]]).map((c) => [c.id, newOwned(c.id)]));

/** A new career starts with ₹10 lakh (1000k), enough to try any car and part. */
export const STARTING_COINS = 1_000_000;

export const newSave = (): SaveData => ({
  version: 1, coins: STARTING_COINS, startGrant: true, highDefault: true, ultraDefault: true, current: CARS[0].id, owned: startingCars(), collected: {}, best: {},
  stats: { distance: 0, nearMisses: 0, crashes: 0, events: 0, earned: 0, playTime: 0 }, settings: defaultSettings(), hours: 9.5, zone: 'starter',
});

const DB = 'carwala';
const STORE = 'save';
const KEY = 'slot0';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Local save in IndexedDB (falls back to localStorage), with JSON
 * export/import. No login needed for single player.
 */
export class SaveStore {
  data: SaveData = newSave();
  private db: IDBDatabase | null = null;
  private dirty = false;
  private timer = 0;

  async load() {
    try {
      this.db = await openDb();
      const v = await new Promise<unknown>((resolve, reject) => {
        const req = this.db!.transaction(STORE).objectStore(STORE).get(KEY);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (v) this.data = migrate(v as Partial<SaveData>);
    } catch {
      // (A damaged copy starts afresh rather than stopping the game.)
      try {
        const raw = localStorage.getItem('carwala.save');
        if (raw) this.data = migrate(JSON.parse(raw));
      } catch {
        /* unreadable: a new save */
      }
    }
    return this.data;
  }

  /** Marks the save for writing (batched every few seconds). */
  touch() {
    this.dirty = true;
  }

  tick(dt: number) {
    this.timer -= dt;
    if (this.dirty && this.timer <= 0) {
      this.timer = 3;
      void this.flush();
    }
  }

  async flush() {
    this.dirty = false;
    const copy = JSON.parse(JSON.stringify(this.data));
    if (this.db) {
      await new Promise<void>((resolve) => {
        const tx = this.db!.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(copy, KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } else {
      localStorage.setItem('carwala.save', JSON.stringify(copy));
    }
  }

  exportFile() {
    const blob = new Blob([JSON.stringify(this.data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `carwala-save-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async importFile(file: File) {
    const v = JSON.parse(await file.text());
    if (typeof v !== 'object' || !v || v.version !== 1 || typeof v.coins !== 'number') throw new Error('Not a Carwala save file');
    this.data = migrate(v);
    await this.flush();
  }

  async reset() {
    this.data = newSave();
    // Race wins and ghosts are kept beside the save.
    for (const k of Object.keys(localStorage)) if (k === 'carwala.botWins' || k.startsWith('carwala.ghost.')) localStorage.removeItem(k);
    await this.flush();
  }
}

/** Fills in anything missing from older or hand-edited saves. */
/** Gives back the car (and the Omni as it was) lent for an Omni job. */
export function returnLoan(d: SaveData) {
  const l = d.loan;
  if (!l) return;
  if (l.van) d.owned.dabba = l.van;
  else delete d.owned.dabba;
  if (d.owned[l.car]) d.current = l.car;
  delete d.loan;
}

function migrate(v: Partial<SaveData>): SaveData {
  const d = newSave();
  const out: SaveData = { ...d, ...v, settings: { ...d.settings, ...(v.settings ?? {}) }, stats: { ...d.stats, ...(v.stats ?? {}) } } as SaveData;
  out.coins = Math.max(0, Math.floor(Number(out.coins) || 0));
  // Saves from before the 1000k start get topped up once.
  if (!v.startGrant) out.coins = Math.max(out.coins, STARTING_COINS);
  out.startGrant = true;
  // A save still on an older default (Medium, then High) moves to Ultra once; a later choice is kept.
  if (!v.ultraDefault && (out.settings.quality === 'high' || (!v.highDefault && out.settings.quality === 'medium'))) out.settings.quality = 'ultra';
  out.highDefault = out.ultraDefault = true;
  // Anyone who has driven a kilometre knows the pedals.
  if (out.stats.distance > 1000) out.coached = true;
  out.owned = out.owned && typeof out.owned === 'object' ? out.owned : {};
  // (The game was closed in the middle of an Omni job.)
  returnLoan(out);
  if (UNLOCK_ALL_CARS) for (const c of CARS) out.owned[c.id] ??= newOwned(c.id);
  for (const [id, o] of Object.entries(out.owned)) {
    const def = carById(id);
    out.owned[id] = { ...newOwned(def.id), ...o, upgrades: { ...noUpgrades(), ...(o.upgrades ?? {}) }, look: { ...defaultLook(def), ...(o.look ?? {}) } };
    // A car that comes with nitro, saved before it did: fit it once.
    const own = out.owned[id], had = Math.max(own.upgrades.nitro, o.bought?.nitro ?? 0);
    if (def.nitro && had < def.nitro) {
      own.upgrades.nitro = def.nitro;
      own.bought = { ...(o.bought ?? {}), nitro: def.nitro };
    }
  }
  // The racer and the tank left in their old factory paint get the real cars' colours.
  const f1 = out.owned.f1?.look, tank = out.owned.arjun?.look;
  if (f1?.color === 0x0b3d91 && f1.stripeColor === 0xff9933) Object.assign(f1, { color: carById('f1').color, stripeColor: 0xffffff });
  if (tank?.color === 0x6a6440 && tank.stripes === 2) tank.color = carById('arjun').color;
  if (!out.owned[out.current]) out.current = Object.keys(out.owned)[0] ?? CARS[0].id;
  if (!out.owned[out.current]) out.owned[out.current] = newOwned(out.current);
  if (out.settings.subtitleSize !== 'normal' && out.settings.subtitleSize !== 'large' && out.settings.subtitleSize !== 'xl') out.settings.subtitleSize = 'normal';
  if (!areaById(out.zone)) out.zone = 'starter';
  return out;
}
