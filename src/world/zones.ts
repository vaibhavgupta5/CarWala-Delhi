/** The parts of Delhi you can drive in; each is its own baked map. */
export const ZONES = [
  { id: 'starter', name: 'Old Delhi', desc: 'Chandni Chowk, Red Fort, Jama Masjid, Daryaganj. Narrow bazaars, rickshaws, cows and chaos.' },
  { id: 'central', name: 'Central Delhi', desc: 'Connaught Place, Janpath, Kartavya Path and India Gate. Wide avenues and roundabouts.' },
  { id: 'lodhi', name: 'Lodhi Road & Nizamuddin', desc: "Humayun's Tomb, Lodhi Garden, Khan Market and Mathura Road. Tree-lined avenues and Mughal domes." },
  { id: 'south', name: 'Hauz Khas & Green Park', desc: 'Hauz Khas Village, Deer Park, Aurobindo Marg and the IIT gate. Cafés, students and the Outer Ring Road.' },
];

/**
 * Parts of Delhi past a map's wall that no road joins it to in the game (fast travel only), by
 * the side of the map they lie on: the wall's direction boards say so.
 */
export const UNJOINED: Record<string, Partial<Record<'north' | 'south' | 'east' | 'west', string>>> = {
  lodhi: { south: 'south' },
  south: { north: 'lodhi' },
};
