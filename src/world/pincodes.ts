/**
 * Delhi PIN codes inside the game's maps: the post-office area, which map it is on, and a
 * fallback position (near the area's post office). The map build places each one at the
 * median of the OpenStreetMap features tagged with that postcode when there are any (see
 * build-map.ts), snapped to the nearest road, and writes them into the zone's manifest.
 */
export interface PinCode {
  pin: string;
  area: string;
  zone: string;
  lat: number;
  lon: number;
}

export const PINCODES: PinCode[] = [
  { pin: '110006', area: 'Chandni Chowk', zone: 'starter', lat: 28.6562, lon: 77.2306 },
  { pin: '110002', area: 'Daryaganj', zone: 'starter', lat: 28.6439, lon: 77.2408 },
  { pin: '110001', area: 'Connaught Place', zone: 'central', lat: 28.6304, lon: 77.2177 },
  { pin: '110011', area: 'Nirman Bhawan', zone: 'central', lat: 28.6118, lon: 77.2122 },
  { pin: '110003', area: 'Lodhi Road', zone: 'lodhi', lat: 28.5912, lon: 77.2268 },
  { pin: '110013', area: 'Nizamuddin', zone: 'lodhi', lat: 28.5893, lon: 77.2441 },
  { pin: '110014', area: 'Jangpura', zone: 'lodhi', lat: 28.5845, lon: 77.2412 },
  { pin: '110016', area: 'Hauz Khas', zone: 'south', lat: 28.5492, lon: 77.2010 },
  { pin: '110017', area: 'Malviya Nagar', zone: 'south', lat: 28.5428, lon: 77.2105 },
  { pin: '110029', area: 'Safdarjung Enclave', zone: 'south', lat: 28.5615, lon: 77.1935 },
  { pin: '110049', area: 'Gulmohar Park', zone: 'south', lat: 28.5565, lon: 77.2118 },
  { pin: '110066', area: 'R K Puram', zone: 'south', lat: 28.5625, lon: 77.1895 },
];

/** Accepts "110006", "110 006", "1100 06" or "110-006" (digits only, at most six). */
export const normalPin = (s: string) => s.replace(/\D/g, '').slice(0, 6);

/** The PIN code typed, if the game has it. */
export const findPin = (s: string, list: readonly PinCode[] = PINCODES) => {
  const pin = normalPin(s);
  return pin.length === 6 ? list.find((p) => p.pin === pin) ?? null : null;
};

/**
 * Suggestions while typing: PINs that start with the digits typed so far, the given map's
 * first, then by code. With nothing typed, all of them.
 */
export function pinSuggestions(s: string, zone = '', list: readonly PinCode[] = PINCODES) {
  const typed = normalPin(s);
  return list
    .filter((p) => p.pin.startsWith(typed))
    .sort((a, b) => Number(b.zone === zone) - Number(a.zone === zone) || a.pin.localeCompare(b.pin));
}

/** The PINs numerically closest to one the game doesn't have (for "did you mean"). */
export function nearestPins(s: string, n = 2, list: readonly PinCode[] = PINCODES) {
  const v = Number(normalPin(s).padEnd(6, '0'));
  return [...list].sort((a, b) => Math.abs(Number(a.pin) - v) - Math.abs(Number(b.pin) - v) || a.pin.localeCompare(b.pin)).slice(0, n);
}

/** What to tell the player when a PIN can't be travelled to (null: it can). */
export function pinProblem(s: string, list: readonly PinCode[] = PINCODES): string | null {
  const pin = normalPin(s);
  if (!pin) return 'Type a 6-digit PIN code, e.g. 110001';
  if (pin.length < 6) {
    const m = pinSuggestions(pin, '', list);
    return m.length ? `Type all 6 digits (${m.slice(0, 2).map((p) => p.pin).join(', ')}…)` : `No Delhi PIN in the game starts ${pin}`;
  }
  if (list.some((p) => p.pin === pin)) return null;
  const near = nearestPins(pin, 2, list);
  return `${pin} isn't in the game yet. Try ${near.map((p) => `${p.pin} ${p.area}`).join(' or ')}`;
}
