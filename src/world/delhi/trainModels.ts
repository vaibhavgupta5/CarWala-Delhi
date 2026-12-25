import * as THREE from 'three/webgpu';
import {
  Fn, attribute, cameraPosition, clamp, cross, dot, float, floor, max, mix, normalWorld, normalize, positionLocal, positionWorld,
  smoothstep, step, texture, uv, varying, vec2, vec3,
} from 'three/tsl';
import { airU } from '../../env/Air';

/**
 * The trains' looks: Delhi Metro cars (steel, the newer painted type and the airport line's), a
 * WAP-7 style locomotive, LHB coaches and their generator car, a Vande Bharat style set and goods
 * wagons. All of them share one painted picture and one material, so a kind of car is one draw, and
 * every car too far off to show its shape is a plain body in one draw for all the trains together.
 *
 * In a car's own space +z is its front, y = 0 the top of the rails; metres.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---- The picture: where everything is on it ----

const SIZE = 2048;
/** Height of a row of car sides (px): the shader keeps a look into a window inside its row. */
const ROW = 240;

/** A part of the picture: its place (px) and what it shows (metres from its left and bottom edge). */
interface Cell { x: number; y: number; w: number; h: number; W: number; H: number; X0: number; Y0: number }
const cell = (x: number, y: number, w: number, h: number, W: number, H: number, X0 = 0, Y0 = 0): Cell => ({ x, y, w, h, W, H, X0, Y0 });

/** Height of the bottom of every car side on the picture, and how much of it there is (m). */
const SIDE_Y = 0.92, SIDE_H = 2.72;
const side = (row: number, x: number, w: number, W: number) => cell(x, row * ROW, w, ROW, W, SIDE_H, 0, SIDE_Y);
/** A metro front, unrolled: half its width along the curve, and its lowest point. */
const FRONT_HALF = 2.1, FRONT_Y = 0.62;
const front = (x: number, y: number, half = FRONT_HALF) => cell(x, y, 352, 360, half * 2, 3.42, -half, FRONT_Y);

const C = {
  // Rows 0 to 2: half a metro car with two doors, and the driver's end. The three types lie at the same place in their rows.
  steel: side(0, 0, 1024, 10.65), steelCab: side(0, 1024, 320, 2.4),
  painted: side(1, 0, 1024, 10.65), paintedCab: side(1, 1024, 320, 2.4),
  airport: side(2, 0, 1024, 10.65), airportCab: side(2, 1024, 320, 2.4),
  frontA: front(1344, 0), frontB: front(1696, 0), frontC: front(1344, 360), frontD: front(1696, 360),
  lhbEnd: side(3, 0, 300, 3.1), lhbMid: side(3, 304, 822, 8.4), power: side(3, 1130, 918, 11.5),
  loco: side(4, 0, 980, 8.9), vbEnd: side(4, 984, 250, 2.9), vbMid: side(4, 1238, 556, 8.65), vbCab: side(4, 1798, 250, 3),
  vbFront: front(0, 1200, 3.7), locoFront: front(352, 1200, 1.95), end: cell(704, 1200, 256, 360, 3.24, 3.15, -1.62, 0.92),
  box: cell(960, 1200, 576, 120, 9.9, 2.2, 0, 1.05), tank: cell(960, 1320, 576, 120, 11, 1, 0, 0), van: cell(960, 1440, 576, 120, 5, 2.4, 0, 1.1),
  under: cell(0, 1560, 1024, 96, 10, 0.7), louvre: cell(1024, 1560, 192, 96, 1, 1), spring: cell(1216, 1560, 64, 96, 1, 1), wheel: cell(1280, 1560, 96, 96, 2, 2, -1, -1), fan: cell(1376, 1560, 96, 96, 1, 1),
  lens: cell(1472, 1560, 64, 96, 1, 1),
  far: cell(0, 1656, 1152, 392, 1, 1),
  metroRoof: cell(1152, 1656, 384, 110, 5.325, 1), coachRoof: cell(1152, 1766, 384, 100, 5.325, 1), frame: cell(1152, 1866, 384, 110, 4, 1), plain: cell(1152, 1976, 384, 72, 1, 1),
  board: cell(1536, 1200, 250, 44, 1, 1), led: cell(1798, 1200, 250, 44, 1, 1), six: cell(1536, 1640, 96, 140, 1, 1), eight: cell(1640, 1640, 96, 140, 1, 1), numbers: cell(1536, 1790, 256, 44, 1, 1),
};
/** Rows of the far bodies: what is under the floor, the side and half the roof (px). */
const FAR_ROW = 28, FAR_UNDER = 6, FAR_ROOF = 6, FAR_SIDE = 1024;

/** What a patch of the picture is made of (its fourth channel): glass, bare steel, paint, or paint in the car's own colour. */
const GLASS = 0, STEEL = 85, PAINT = 170, TINT = 255;
/** Paint in the car's own colour is mid grey on the picture (white would show as a pale line where it meets the steel), and made up for in the shader. */
const DYE = '#b9b9b9', DYE_DARK = '#afafaf', DYE_GAIN = 2.06;

/** Plain patches. */
const PLAIN = {
  dark: ['#26282a', PAINT], black: ['#111213', PAINT], frame: ['#3b3d40', PAINT], steel: ['#b7bbbf', STEEL], grey: ['#8b8f92', PAINT], white: ['#e8e6de', PAINT], red: ['#b3262b', PAINT], yellow: ['#d8a21c', PAINT],
  rust: ['#4a3a30', PAINT], coal: ['#1b1a19', PAINT], roof: ['#7d8285', PAINT], tint: [DYE, TINT], glass: ['#0d1216', GLASS], brick: ['#7a4a3c', PAINT], blue: ['#1f3c78', PAINT], pale: ['#c9ccce', PAINT],
} as const satisfies Record<string, readonly [string, number]>;
type Plain = keyof typeof PLAIN;
const PLAIN_NAMES = Object.keys(PLAIN) as Plain[];

/** Signs: where the metro's lines end, [English, Hindi, which way that is from the other end (x west, z north)]. */
const ENDS: [RegExp, [string, string], [string, string], number, number][] = [
  [/yellow/i, ['SAMAYPUR BADLI', 'समयपुर बादली'], ['MILLENNIUM CITY', 'मिलेनियम सिटी'], 0, 1],
  [/blue/i, ['DWARKA SEC 21', 'द्वारका सेक्टर 21'], ['NOIDA ELEC. CITY', 'नोएडा इले. सिटी'], 1, -0.4],
  [/violet/i, ['KASHMERE GATE', 'कश्मीरी गेट'], ['RAJA NAHAR SINGH', 'राजा नाहर सिंह'], 0, 1],
  [/magenta/i, ['JANAKPURI WEST', 'जनकपुरी पश्चिम'], ['BOTANICAL GARDEN', 'बॉटनिकल गार्डन'], 1, 0.3],
  [/pink/i, ['MAJLIS PARK', 'मजलिस पार्क'], ['SHIV VIHAR', 'शिव विहार'], 1, 0.3],
  [/airport|orange/i, ['NEW DELHI', 'नई दिल्ली'], ['DWARKA SEC 25', 'द्वारका सेक्टर 25'], -1, 1],
  [/red/i, ['RITHALA', 'रिठाला'], ['SHAHEED STHAL', 'शहीद स्थल'], 1, 0],
  [/green/i, ['KIRTI NAGAR', 'कीर्ति नगर'], ['BAHADURGARH', 'बहादुरगढ़'], -1, 0],
];
/** On the coaches: from, to. */
const ROUTES: [string, string, string, string][] = [
  ['NEW DELHI', 'VARANASI', 'नई दिल्ली', 'वाराणसी'], ['DELHI', 'AMRITSAR', 'दिल्ली', 'अमृतसर'], ['NEW DELHI', 'LUCKNOW', 'नई दिल्ली', 'लखनऊ'], ['DELHI', 'JAIPUR', 'दिल्ली', 'जयपुर'],
  ['NEW DELHI', 'HOWRAH', 'नई दिल्ली', 'हावड़ा'], ['H. NIZAMUDDIN', 'BHOPAL', 'ह. निज़ामुद्दीन', 'भोपाल'], ['DELHI', 'DEHRADUN', 'दिल्ली', 'देहरादून'], ['NEW DELHI', 'KALKA', 'नई दिल्ली', 'कालका'],
];

// ---- The cars' sides, front to back ----

/** A stretch of a side: how long it is on the car and which part of a cell it shows. */
type Slice = [len: number, c: Cell, from: number, to: number];
type MetroCells = [half: Cell, cab: Cell];
/** Doors of a metro car lie this far apart; between two of them there is a window. */
const PITCH = 5.325, DOOR = 1.44;
/** Plain wall between a window and a door. */
const WALL: [number, number] = [6.15, 7.15];
const metroMid = ([h]: MetroCells): Slice[] => [[1.1, h, ...WALL], [9.3, h, 1.35, 10.65], [9.3, h, 0, 9.3], [1.1, h, ...WALL]];
const CAB_GAP = 1.49, CAB_END = 0.88;
const metroCab = ([h, cab]: MetroCells): Slice[] => {
  const out: Slice[] = [[2.4, cab, 0, 2.4]];
  for (let i = 0; i < 4; i++) {
    const c = PITCH * (i % 2 ? 1.5 : 0.5);
    out.push([3, h, c - 1.5, c + 1.5], i < 3 ? [CAB_GAP, h, PITCH - CAB_GAP / 2, PITCH + CAB_GAP / 2] : [CAB_END, h, ...WALL]);
  }
  return out;
};
const lhb: Slice[] = [[3.1, C.lhbEnd, 0, 3.1], [8.4, C.lhbMid, 0, 8.4], [8.4, C.lhbMid, 0, 8.4], [3.1, C.lhbEnd, 3.1, 0]];
const mirrored = (c: Cell): Slice[] => [[c.W, c, 0, c.W], [c.W, c, c.W, 0]];
const vbMid: Slice[] = [[2.9, C.vbEnd, 0, 2.9], [8.65, C.vbMid, 0, 8.65], [8.65, C.vbMid, 0, 8.65], [2.9, C.vbEnd, 2.9, 0]];
const vbCab: Slice[] = [[3, C.vbCab, 0, 3], [2.45, C.vbMid, 0, 2.45], [8.65, C.vbMid, 0, 8.65], [2.9, C.vbEnd, 2.9, 0]];

/** Types of metro train. */
const METROS: { cells: MetroCells; front: Cell }[] = [
  { cells: [C.steel, C.steelCab], front: C.frontA }, { cells: [C.steel, C.steelCab], front: C.frontB }, { cells: [C.painted, C.paintedCab], front: C.frontC }, { cells: [C.airport, C.airportCab], front: C.frontD },
];

export const KINDS = ['metro', 'metroCab', 'loco', 'coach', 'power', 'vb', 'vbCab', 'boxes', 'tanks', 'van'] as const;
export type TrainKind = (typeof KINDS)[number];

/** The far bodies' rows: the side front to back, the front end, the roof's colour and how much of the length the nose takes. */
const FAR_ROWS: { side: Slice[]; front: Cell; roof: string; nose: number }[] = [
  ...([0, 2, 3] as const).flatMap((m) => [
    { side: metroMid(METROS[m].cells), front: C.end, roof: m === 0 ? '#9a9ea2' : '#b0b3b5', nose: 0 },
    { side: metroCab(METROS[m].cells), front: METROS[m].front, roof: m === 0 ? '#9a9ea2' : '#b0b3b5', nose: 0.055 },
  ]),
  { side: lhb, front: C.end, roof: '#8d9295', nose: 0 },
  { side: mirrored(C.power), front: C.end, roof: '#7f8486', nose: 0 },
  { side: mirrored(C.loco), front: C.locoFront, roof: '#8d9092', nose: 0.035 },
  { side: vbMid, front: C.end, roof: '#23407c', nose: 0 },
  { side: vbCab, front: C.vbFront, roof: '#c4c8cb', nose: 0.15 },
  { side: [[0.8, C.box, 0.01, 0.02], [9.9, C.box, 0, 9.9], [1.6, C.box, 0.01, 0.02], [9.9, C.box, 0, 9.9], [0.8, C.box, 0.01, 0.02]], front: C.end, roof: '#1b1a19', nose: 0 },
  { side: [[0.8, C.tank, 0, 0.01], [11, C.tank, 0, 11], [0.8, C.tank, 0, 0.01], [11, C.tank, 0, 11], [0.8, C.tank, 0, 0.01]], front: C.end, roof: '#c9c4b4', nose: 0 },
  { side: [[0.8, C.box, 0.01, 0.02], [9.9, C.box, 0, 9.9], [3.4, C.box, 0.01, 0.02], [5, C.van, 0, 5], [3.4, C.box, 0.01, 0.02]], front: C.end, roof: '#5a3830', nose: 0 },
];
const FAR_OF: Record<TrainKind, number> = { metro: 0, metroCab: 1, coach: 6, power: 7, loco: 8, vb: 9, vbCab: 10, boxes: 11, tanks: 12, van: 13 };

// ---- Painting it ----

/** Paints the colours, what they are made of and what glows, side by side on three canvases, in the metres of one cell. */
class Pen {
  constructor(readonly g: CanvasRenderingContext2D, readonly k: CanvasRenderingContext2D, readonly e: CanvasRenderingContext2D, public c: Cell) {}
  at(c: Cell) {
    this.c = c;
    return this;
  }
  x(v: number) {
    return this.c.x + ((v - this.c.X0) * this.c.w) / this.c.W;
  }
  y(v: number) {
    return this.c.y + this.c.h - ((v - this.c.Y0) * this.c.h) / this.c.H;
  }
  /** Draws within the cell only. */
  clip(fn: () => void) {
    const { x, y, w, h } = this.c, all = [this.g, this.k, this.e];
    for (const q of all) {
      q.save();
      q.beginPath();
      q.rect(x, y, w, h);
      q.clip();
    }
    fn();
    for (const q of all) q.restore();
  }
  private on(path: (q: CanvasRenderingContext2D) => void, col: string, cls: number | null) {
    this.g.fillStyle = col;
    this.g.beginPath();
    path(this.g);
    this.g.fill();
    if (cls === null) return;
    this.k.fillStyle = `rgb(${cls},${cls},${cls})`;
    this.k.beginPath();
    path(this.k);
    this.k.fill();
  }
  /** `cls` null: only tones what is there already (dirt, shadows, seams). */
  rect(x0: number, y0: number, x1: number, y1: number, col: string, cls: number | null = null) {
    const a = this.x(x0), b = this.x(x1), t = this.y(y1), u = this.y(y0);
    this.on((q) => q.rect(Math.min(a, b), t, Math.abs(b - a), u - t), col, cls);
  }
  round(x0: number, y0: number, x1: number, y1: number, r: number, col: string, cls: number | null = null) {
    const a = this.x(x0), t = this.y(y1);
    this.on((q) => q.roundRect(a, t, this.x(x1) - a, this.y(y0) - t, (r * this.c.w) / this.c.W), col, cls);
  }
  poly(p: [number, number][], col: string, cls: number | null = null) {
    this.on((q) => p.forEach(([x, y], i) => (i ? q.lineTo(this.x(x), this.y(y)) : q.moveTo(this.x(x), this.y(y)))), col, cls);
  }
  /** A stripe along a curve. */
  curve(p: [number, number][], width: number, col: string, cls: number) {
    const run = (q: CanvasRenderingContext2D, s: string) => {
      q.strokeStyle = s;
      q.lineWidth = (width * this.c.h) / this.c.H;
      q.beginPath();
      q.moveTo(this.x(p[0][0]), this.y(p[0][1]));
      for (let i = 1; i + 1 < p.length; i++) {
        const last = i + 2 === p.length, ex = last ? p[i + 1][0] : (p[i][0] + p[i + 1][0]) / 2, ey = last ? p[i + 1][1] : (p[i][1] + p[i + 1][1]) / 2;
        q.quadraticCurveTo(this.x(p[i][0]), this.y(p[i][1]), this.x(ex), this.y(ey));
      }
      q.stroke();
    };
    run(this.g, col);
    run(this.k, `rgb(${cls},${cls},${cls})`);
  }
  /** A lamp at one end of the train: white when it leads, red when it trails (see `pictures`). */
  lamp(x0: number, y0: number, x1: number, y1: number, r = 0.05) {
    this.glow(x0, y0, x1, y1, LAMP, r);
  }
  /** Light: what is behind the glass, or a lit sign. */
  glow(x0: number, y0: number, x1: number, y1: number, col: string, r = 0) {
    const a = this.x(x0), t = this.y(y1);
    this.e.fillStyle = col;
    this.e.beginPath();
    this.e.roundRect(a, t, this.x(x1) - a, this.y(y0) - t, (r * this.c.w) / this.c.W);
    this.e.fill();
  }
}

/** Marks a lamp among what glows. */
const LAMP = '#0000ff';

/** Numbers that look random but are the same every time. */
function dice(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** What is seen through the windows along a whole car: the far wall, lamps, seats, poles and people. */
function interior(p: Pen, o: { wall: string; ceiling: string; seat: string; floor: number; people: number; poles: number; chairs?: number; seed: number }) {
  const { c } = p, L = c.W, r = dice(o.seed), f = o.floor;
  p.glow(0, SIDE_Y, L, SIDE_Y + SIDE_H, o.wall);
  p.glow(0, f + 1.95, L, SIDE_Y + SIDE_H, o.ceiling);
  p.glow(0, f + 2.02, L, f + 2.14, '#ffffff');
  // The windows across the aisle: the night outside.
  for (let x = 0.4; x < L; x += 1.9) p.glow(x, f + 0.95, x + 1.35, f + 1.7, '#1a2026', 0.12);
  p.glow(0, SIDE_Y, L, f + 0.35, '#2b2a28');
  if (o.chairs) for (let x = 0.2; x < L; x += o.chairs) (p.glow(x, f + 0.3, x + 0.5, f + 1.18, o.seat, 0.1), p.glow(x + 0.06, f + 1.02, x + 0.44, f + 1.2, '#cfcdc4', 0.08));
  else p.glow(0, f + 0.38, L, f + 0.9, o.seat);
  if (o.poles) for (let x = o.poles / 2; x < L; x += o.poles) p.glow(x, f, x + 0.045, f + 2.05, '#fffbe8');
  if (o.poles) p.glow(0, f + 1.84, L, f + 1.875, '#fffbe8');
  const cloth = ['#5a2f33', '#2c3f58', '#6a5a3c', '#26302c', '#7a6f66', '#3e2c46', '#8a5a28', '#31424a'], hair = '#15110f', skin = '#7a5238';
  for (let x = 0.25; x < L - 0.2; x += 0.3 + r() * 0.5) {
    if (r() > o.people) continue;
    const sits = r() > 0.55, h = sits ? 1.15 + r() * 0.12 : 1.5 + r() * 0.25, y = f + h, w = 0.2 + r() * 0.05;
    p.glow(x - w, f + (sits ? 0.45 : 0.1), x + w, y - 0.24, cloth[Math.floor(r() * cloth.length)], 0.09);
    p.glow(x - 0.085, y - 0.25, x + 0.085, y - 0.02, skin, 0.08);
    p.glow(x - 0.1, y - 0.11, x + 0.1, y, hair, 0.08);
  }
}

const DEVA = "'Noto Sans Devanagari','Mangal','Lohit Devanagari','Nirmala UI',sans-serif";

function paint(): { g: CanvasRenderingContext2D; k: CanvasRenderingContext2D; e: CanvasRenderingContext2D } {
  const mk = (n: number, fill: string) => {
    const q = Object.assign(document.createElement('canvas'), { width: n, height: n }).getContext('2d', { willReadFrequently: true })!;
    q.fillStyle = fill;
    q.fillRect(0, 0, n, n);
    return q;
  };
  const g = mk(SIZE, '#26282a'), k = mk(SIZE, `rgb(${PAINT},${PAINT},${PAINT})`), e = mk(SIZE / 2, '#000');
  e.scale(0.5, 0.5);
  const p = new Pen(g, k, e, C.steel);
  const on = (c: Cell, fn: () => void) => p.at(c).clip(fn);
  /** A line of text filling a box of the cell (px from its corner). */
  const text = (q: CanvasRenderingContext2D, s: string, x: number, y: number, w: number, h: number, col: string, font = '700', family = '"Barlow Condensed","Arial Narrow",Arial') => {
    q.font = `${font} ${h}px ${family},${DEVA}`;
    q.fillStyle = col;
    q.textAlign = 'center';
    q.textBaseline = 'middle';
    q.fillText(s, x + w / 2, y + h * 0.54, w);
  };
  const r = dice(77);

  // ---- Metro sides ----
  /** Brushed steel, with fine ribs low down and along the eaves. */
  const brushed = (tone: string, ribs: boolean) => {
    const L = p.c.W;
    p.rect(0, SIDE_Y, L, 4, tone, STEEL);
    for (let i = 0; i < 90; i++) {
      const y = SIDE_Y + r() * SIDE_H;
      p.rect(0, y, L, y + 0.012, r() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(40,46,54,0.08)');
    }
    if (ribs) for (const [y0, y1] of [[1.12, 1.5], [3.2, 3.42]]) for (let y = y0; y < y1; y += 0.075) (p.rect(0, y, L, y + 0.022, 'rgba(30,34,40,0.36)'), p.rect(0, y + 0.024, L, y + 0.046, 'rgba(255,255,255,0.40)'));
    p.rect(0, SIDE_Y, L, SIDE_Y + 0.1, 'rgba(28,28,30,0.45)');
  };
  /** A window: rubber round the glass. */
  const pane = (x0: number, y0: number, x1: number, y1: number, rad = 0.13, rim = '#17191b') => {
    p.round(x0 - 0.05, y0 - 0.05, x1 + 0.05, y1 + 0.05, rad + 0.04, rim, PAINT);
    p.round(x0, y0, x1, y1, rad, '#141b20', GLASS);
  };
  const door = (x: number, tone: string, cls: number) => {
    const w = DOOR / 2;
    p.rect(x - w - 0.03, 1.02, x + w + 0.03, 3.16, '#2b2e31', PAINT);
    p.rect(x - w, 1.05, x + w, 3.12, tone, cls);
    p.rect(x - w, 1.05, x + w, 1.13, 'rgba(20,22,24,0.5)');
    p.rect(x - 0.022, 1.05, x + 0.022, 3.12, '#131516', PAINT);
    for (const s of [-1, 1]) pane(x + s * 0.36 - 0.17, 1.92, x + s * 0.36 + 0.17, 2.86, 0.15);
  };
  const seams = (L: number, at: number[]) => at.forEach((x) => (p.rect(x, 1, x + 0.014, 3.5, 'rgba(25,28,32,0.5)'), L));
  const cabDoor = (x: number, tone: string, cls: number) => {
    p.rect(x - 0.36, 1.0, x + 0.36, 3.12, '#2b2e31', PAINT);
    p.rect(x - 0.33, 1.05, x + 0.33, 3.08, tone, cls);
    pane(x - 0.2, 1.95, x + 0.2, 2.85, 0.1);
    for (const s of [-1, 1]) p.rect(x + s * 0.44 - 0.018, 1.2, x + s * 0.44 + 0.018, 2.35, '#e4e6e8', STEEL);
  };
  for (const [half, cab, kind] of [[C.steel, C.steelCab, 0], [C.painted, C.paintedCab, 1], [C.airport, C.airportCab, 2]] as const) {
    on(half, () => {
      interior(p, { wall: '#c9c6ba', ceiling: '#efece0', seat: kind === 2 ? '#4a4f78' : '#7e8a90', floor: 1.13, people: kind === 2 ? 0.35 : 0.72, poles: kind === 2 ? 0 : 1.33, chairs: kind === 2 ? 0.95 : 0, seed: 31 + kind });
      const L = half.W;
      if (kind === 2) p.rect(0, SIDE_Y, L, 4, '#dfe1e2', PAINT);
      else brushed(kind ? '#c6c9cb' : '#b4b8bc', kind === 0);
      if (kind === 0) p.rect(0, 1.6, L, 1.82, DYE, TINT);
      if (kind === 1) (p.rect(0, 3.24, L, 3.64, DYE, TINT), p.rect(0, 1.42, L, 1.7, DYE, TINT), p.rect(0, 1.72, L, 1.76, DYE, TINT));
      if (kind === 2) {
        p.rect(0, 1.98, L, 2.94, '#1b2126', PAINT);
        p.rect(0, SIDE_Y, L, 1.12, '#8f9396', PAINT);
      }
      for (const x of [0, PITCH, 2 * PITCH]) {
        if (kind === 2) for (const s of [-1, 1]) (p.rect(x + s * 0.72 - 0.66, 2.02, x + s * 0.72 + 0.66, 2.9, '#141b20', GLASS));
        else pane(x - 0.69, 1.98, x + 0.69, 2.84);
      }
      for (const x of [PITCH / 2, PITCH * 1.5]) {
        door(x, kind === 2 ? '#c9cccd' : '#a7abaf', kind === 2 ? PAINT : STEEL);
        if (kind === 0) p.rect(x - DOOR / 2, 1.6, x + DOOR / 2, 1.82, DYE, TINT);
        if (kind === 1) p.rect(x - DOOR / 2, 1.42, x + DOOR / 2, 1.7, DYE, TINT);
        p.rect(x - 0.022, 1.05, x + 0.022, 1.9, '#131516', PAINT);
      }
      if (kind === 2) {
        p.curve([[0, 1.5], [3, 1.42], [5.2, 1.6], [7.4, 2.7], [9.2, 2.2], [L, 1.5]], 0.09, '#d8402f', PAINT);
        p.curve([[4.1, 1.0], [5.2, 2.5], [7, 2.9], [8.4, 2.3], [9.4, 1.0]], 0.2, '#d8402f', PAINT);
      }
      seams(L, [0.95, 4.35, 6.27, 9.7]);
    });
    on(cab, () => {
      p.glow(0, 0, 9, 9, '#141618');
      if (kind === 2) p.rect(0, SIDE_Y, 3, 4, '#dfe1e2', PAINT);
      else brushed(kind ? '#c6c9cb' : '#b9bdc1', false);
      if (kind === 0) p.rect(0, 1.6, 3, 1.82, DYE, TINT);
      if (kind === 1) {
        p.poly([[0, 1.42], [0, 3.64], [0.55, 3.64], [0.95, 3.24], [2.4, 3.24], [2.4, 3.64], [0, 3.64]], DYE, TINT);
        p.poly([[0, 1.0], [0, 3.6], [0.3, 3.6], [0.62, 1.76], [2.4, 1.76], [2.4, 1.42], [0.6, 1.42]], DYE, TINT);
        pane(0.42, 1.98, 0.78, 2.9, 0.12);
      }
      if (kind === 2) (p.curve([[0, 1.42], [1.2, 1.5], [2.4, 1.5]], 0.09, '#d8402f', PAINT), pane(0.35, 1.95, 0.85, 2.95, 0.16));
      cabDoor(1.42, kind === 2 ? '#d3d6d7' : '#a7abaf', kind === 2 ? PAINT : STEEL);
      if (kind !== 2) p.rect(1.09, kind ? 1.42 : 1.6, 1.75, kind ? 1.7 : 1.82, DYE, TINT);
      seams(3, [2.1]);
    });
  }

  // ---- Metro fronts ----
  const F = FRONT_HALF;
  const lamps = (x: number, y: number, w: number, h: number, rim: string) => {
    for (const s of [-1, 1]) (p.round(s * x - w / 2, y - h / 2, s * x + w / 2, y + h / 2, h * 0.32, rim, PAINT), p.round(s * x - w / 2 + 0.05, y - h / 2 + 0.05, s * x + w / 2 - 0.05, y + h / 2 - 0.05, h * 0.25, '#24262a', GLASS), p.lamp(s * x - w * 0.3, y - h * 0.26, s * x + w * 0.3, y + h * 0.26, h * 0.2));
  };
  const wiper = (x: number, y: number, len: number, lean: number) => p.poly([[x, y], [x + 0.035, y], [x + lean + 0.02, y + len], [x + lean, y + len]], '#0a0b0c', PAINT);
  // The first steel trains: two tall dark windscreens either side of the way out.
  on(C.frontA, () => {
    p.rect(-F, 0, F, 4.2, '#b4b8bc', STEEL);
    p.poly([[-1.62, 1.5], [-1.45, 1.25], [1.45, 1.25], [1.62, 1.5], [1.42, 3.66], [-1.42, 3.66]], '#d0d3d5', STEEL);
    for (const s of [-1, 1]) {
      p.poly([[s * 0.5, 1.42], [s * 1.5, 1.42], [s * 1.56, 1.6], [s * 1.34, 3.6], [s * 0.5, 3.66]], '#131619', PAINT);
      p.poly([[s * 0.58, 1.98], [s * 1.42, 1.98], [s * 1.28, 3.18], [s * 0.58, 3.18]], '#1a2126', GLASS);
      p.poly([[s * 0.5, 1.42], [s * 1.5, 1.42], [s * 1.56, 1.6], [s * 1.53, 1.86], [s * 0.5, 1.86]], '#b52430', PAINT);
      wiper(s * 0.66, 1.96, 0.9, s * 0.1);
    }
    lamps(1.0, 1.64, 0.62, 0.3, '#8e1b25');
    p.rect(-0.49, 0.9, -0.47, 3.8, '#3a3d40', PAINT);
    p.rect(0.47, 0.9, 0.49, 3.8, '#3a3d40', PAINT);
    p.round(-0.2, 3.72, 0.2, 3.86, 0.03, '#20262a', GLASS);
    p.rect(-F, 0, F, 0.98, '#6d7175', PAINT);
    p.rect(-0.55, 0.62, 0.55, 1.0, '#151617', PAINT);
  });
  // The violet and green lines': one wide windscreen, the line's colour sweeping round low down.
  on(C.frontB, () => {
    p.rect(-F, 0, F, 4.2, '#c3c6c9', STEEL);
    p.poly([[-F, 1.82], [-F, 1.6], [-1.5, 1.16], [1.5, 1.16], [F, 1.6], [F, 1.82], [1.5, 1.4], [-1.5, 1.4]], DYE, TINT);
    p.round(-1.34, 2.02, 1.34, 3.62, 0.2, '#101315', PAINT);
    p.round(-1.22, 2.12, 1.22, 3.16, 0.1, '#1c252a', GLASS);
    p.rect(-1.1, 2.7, 1.1, 2.74, 'rgba(170,180,185,0.25)');
    (wiper(-0.75, 2.05, 0.8, 0.25), wiper(0.5, 2.05, 0.8, 0.25));
    lamps(1.1, 1.74, 0.66, 0.28, '#b52438');
    p.rect(-F, 0, F, 0.9, '#6d7175', PAINT);
    p.rect(-0.55, 0.62, 0.55, 1.0, '#151617', PAINT);
  });
  // The pink and magenta lines': a black face in a pale U, the line's colour at the corners.
  on(C.frontC, () => {
    p.rect(-F, 0, F, 4.2, DYE, TINT);
    p.poly([[-1.72, 2.5], [-1.6, 1.2], [-1.2, 0.6], [1.2, 0.6], [1.6, 1.2], [1.72, 2.5], [1.5, 3.3], [-1.5, 3.3]], '#e3e5e6', PAINT);
    p.poly([[-1.52, 2.4], [-1.3, 1.95], [-0.8, 1.55], [0, 1.42], [0.8, 1.55], [1.3, 1.95], [1.52, 2.4], [1.52, 3.2], [1.2, 4.05], [-1.2, 4.05], [-1.52, 3.2]], '#0f1214', PAINT);
    p.round(-0.62, 2.08, 0.62, 3.14, 0.07, '#1c252a', GLASS);
    for (const s of [-1, 1]) {
      p.poly([[s * 0.7, 2.14], [s * 1.3, 2.4], [s * 1.36, 3.0], [s * 1.26, 3.14], [s * 0.7, 3.14]], '#1c252a', GLASS);
      p.poly([[s * 0.86, 1.42], [s * 1.5, 2.0], [s * 1.6, 1.86], [s * 1.02, 1.24]], '#2a2e33', GLASS);
      for (const q of [0, 1, 2]) p.lamp(s * (1.05 + q * 0.17) - 0.07, 1.4 + q * 0.16, s * (1.05 + q * 0.17) + 0.07, 1.52 + q * 0.16);
    }
    wiper(0.3, 2.06, 0.85, -0.25);
    p.rect(-0.6, 0.62, 0.6, 0.98, '#151617', PAINT);
  });
  // The airport line's: a dark oval with the way out in the middle.
  on(C.frontD, () => {
    p.rect(-F, 0, F, 4.2, '#dcdedf', PAINT);
    p.poly([[-1.6, 2], [-1.42, 1.72], [1.42, 1.72], [1.6, 2], [1.62, 3], [1.3, 3.85], [0.8, 4.1], [-0.8, 4.1], [-1.3, 3.85], [-1.62, 3]], '#2b2f34', PAINT);
    for (const s of [-1, 1]) (p.poly([[s * 0.68, 2.05], [s * 1.32, 2.05], [s * 1.4, 2.3], [s * 1.28, 3.24], [s * 0.68, 3.24]], '#161d22', GLASS), p.rect(s * 0.6 - 0.012, 1.4, s * 0.6 + 0.012, 3.9, '#17191b', PAINT), wiper(s * 0.95, 2.02, 0.8, s * 0.1));
    p.curve([[0.02, 2.0], [0.32, 2.6], [0.02, 3.22]], 0.09, '#cf3a2c', PAINT);
    p.curve([[-0.16, 2.3], [0.14, 2.75], [-0.12, 3.22]], 0.05, '#cf3a2c', PAINT);
    lamps(1.24, 1.55, 0.66, 0.24, '#24272a');
    p.curve([[-F, 1.42], [-1, 1.3], [1, 1.3], [F, 1.42]], 0.08, '#d8402f', PAINT);
    p.rect(-0.62, 0.62, 0.62, 1.22, '#1d1f21', PAINT);
  });

  // ---- LHB coach (the upper body in the train's colour) ----
  const grime = (L: number, top: number, a: number) => {
    const y0 = p.y(top), y1 = p.y(SIDE_Y), q = g.createLinearGradient(0, y0, 0, y1);
    q.addColorStop(0, 'rgba(70,56,42,0)');
    q.addColorStop(1, `rgba(70,56,42,${a})`);
    g.fillStyle = q;
    g.fillRect(p.x(0), y0, p.x(L) - p.x(0), y1 - y0);
  };
  /** Corrugated sheet. */
  const ribs = (L: number, y0: number, y1: number, a: number) => {
    for (let y = y0; y < y1; y += 0.09) (p.rect(0, y, L, y + 0.028, `rgba(24,28,32,${a})`), p.rect(0, y + 0.03, L, y + 0.056, `rgba(255,255,255,${a})`));
  };
  const lhbBase = (L: number) => {
    p.rect(0, SIDE_Y, L, 4, '#a9adaf', PAINT);
    p.rect(0, 1.72, L, 3.32, DYE, TINT);
    p.rect(0, 3.3, L, 3.34, 'rgba(0,0,0,0.35)');
    ribs(L, 1.12, 1.66, 0.2);
    grime(L, 1.9, 0.55);
  };
  on(C.lhbMid, () => {
    interior(p, { wall: '#b9a98a', ceiling: '#e2d6b8', seat: '#3c5a86', floor: 1.3, people: 0.42, poles: 0, chairs: 1.68, seed: 91 });
    lhbBase(8.4);
    for (let i = 0; i < 5; i++) {
      const x = 0.84 + i * 1.68;
      pane(x - 0.55, 2.12, x + 0.55, 2.84, 0.09, '#26282a');
      if ((i * 5) % 3 === 1) (p.rect(x - 0.53, 2.14, x - 0.2, 2.82, '#6f8f7e', PAINT), p.glow(x - 0.55, 2.1, x - 0.2, 2.86, '#8a9c70'));
    }
  });
  on(C.lhbEnd, () => {
    interior(p, { wall: '#a79a80', ceiling: '#cfc4a8', seat: '#6a5f50', floor: 1.3, people: 0.2, poles: 0, seed: 7 });
    lhbBase(3.1);
    // Grey end with a slanting edge, the lavatory's frosted window, the red door and its rails.
    p.poly([[0, 0.9], [0, 4], [0.95, 4], [0.55, 2.6], [0.95, 0.9]], '#a9adaf', PAINT);
    p.round(0.28, 2.15, 0.74, 2.85, 0.06, '#2a2c2e', PAINT);
    p.round(0.33, 2.2, 0.69, 2.8, 0.04, '#dfe4e2', PAINT);
    p.rect(1.28, 1.05, 2.16, 3.18, '#1e2022', PAINT);
    p.rect(1.33, 1.1, 2.11, 3.14, DYE_DARK, TINT);
    pane(1.52, 2.0, 1.92, 2.8, 0.1);
    for (const x of [1.22, 2.22]) p.rect(x - 0.02, 1.3, x + 0.02, 2.5, '#e6e2d2', PAINT);
    p.rect(1.62, 1.6, 1.82, 1.64, '#e6e6e6', STEEL);
  });
  // ---- Generator and guard's car ----
  on(C.power, () => {
    p.glow(0, 0, 12, 9, '#6f6248');
    p.rect(0, SIDE_Y, 11.5, 4, '#a4a9ab', PAINT);
    p.rect(0, 3.0, 11.5, 3.34, '#ab2b2c', PAINT);
    p.rect(0, 1.62, 11.5, 1.86, '#6fa3b5', PAINT);
    for (let x = 1.9; x < 11.5; x += 1.92) p.rect(x, 1, x + 0.02, 3.4, 'rgba(20,20,22,0.35)');
    p.rect(0.72, 1.05, 1.46, 3.0, '#3a3e40', PAINT);
    p.rect(0.77, 1.1, 1.41, 2.95, '#949a9c', PAINT);
    pane(0.92, 2.1, 1.26, 2.75, 0.06);
    p.rect(2.3, 1.08, 3.9, 2.95, '#55595b', PAINT);
    for (let y = 1.12; y < 2.92; y += 0.1) p.rect(2.34, y, 3.86, y + 0.055, '#8d9294', PAINT);
    for (const [a, b] of [[4.4, 5.7], [6.1, 7.4], [8.6, 9.9], [10.3, 11.5]]) {
      p.rect(a, 1.98, b, 2.88, '#1c1e1f', PAINT);
      for (let y = 2.02; y < 2.86; y += 0.085) p.rect(a + 0.04, y, b - 0.04, y + 0.04, '#7b8183', PAINT);
    }
    grime(11.5, 2.1, 0.6);
  });
  // ---- Locomotive: half of its side from the cab back (the other half mirrors it), its body in its own colour ----
  on(C.loco, () => {
    p.glow(0, 0, 9, 9, '#2a2620');
    p.rect(0, SIDE_Y, 8.9, 4, DYE, TINT);
    p.rect(0, 1.95, 8.9, 2.2, '#b8402c', PAINT);
    p.rect(0, SIDE_Y, 8.9, 1.36, '#2c2f31', PAINT);
    p.rect(0, 3.46, 8.9, 3.64, '#85898b', PAINT);
    p.poly([[0.14, 2.42], [0.72, 2.42], [0.72, 3.16], [0.34, 3.16]], '#2a2c2d', PAINT);
    p.poly([[0.2, 2.47], [0.67, 2.47], [0.67, 3.11], [0.37, 3.11]], '#161c20', GLASS);
    p.rect(0.98, 1.36, 1.74, 3.36, '#4a4c4c', PAINT);
    p.rect(1.02, 1.4, 1.7, 3.32, DYE_DARK, TINT);
    p.rect(1.02, 1.95, 1.7, 2.2, '#a93a28', PAINT);
    pane(1.18, 2.42, 1.54, 3.12, 0.07);
    for (const x of [0.88, 1.84]) (p.rect(x - 0.05, 1.42, x + 0.05, 2.75, '#54514a', PAINT), p.rect(x - 0.018, 1.42, x + 0.018, 2.75, '#e9e6da', PAINT));
    const mesh = (x0: number, y0: number, x1: number, y1: number) => {
      p.rect(x0 - 0.06, y0 - 0.06, x1 + 0.06, y1 + 0.06, '#8c7f6a', PAINT);
      p.rect(x0, y0, x1, y1, '#15140f', PAINT);
      for (let x = x0; x < x1; x += 0.06) p.rect(x, y0, x + 0.014, y1, 'rgba(120,110,90,0.35)');
      p.rect((x0 + x1) / 2 - 0.03, y0, (x0 + x1) / 2 + 0.03, y1, '#8c7f6a', PAINT);
      p.rect(x0, (y0 + y1) / 2 - 0.025, x1, (y0 + y1) / 2 + 0.025, '#8c7f6a', PAINT);
    };
    (mesh(2.5, 2.36, 3.7, 3.26), mesh(4.0, 2.36, 4.5, 3.26), mesh(7.5, 2.36, 8.0, 3.26));
    for (const x of [2.1, 4.75, 7.1]) p.rect(x, 1.36, x + 0.015, 3.46, 'rgba(30,26,20,0.35)');
    // Rust running down from the roof, brake dust from below.
    for (let i = 0; i < 46; i++) {
      const x = r() * 8.9, l = 0.15 + r() * 0.8;
      p.rect(x, 3.46 - l, x + 0.02 + r() * 0.05, 3.46, 'rgba(110,76,44,0.13)');
    }
    grime(8.9, 2.3, 0.6);
  });
  on(C.locoFront, () => {
    p.rect(-4, 0, 4, 4.2, DYE, TINT);
    p.rect(-4, 3.42, 4, 4.2, '#85898b', PAINT);
    p.rect(-4, 1.95, 4, 2.2, '#b8402c', PAINT);
    for (const s of [-1, 1]) {
      p.poly([[s * 0.1, 2.42], [s * 1.22, 2.42], [s * 1.12, 3.28], [s * 0.1, 3.28]], '#2a2c2d', PAINT);
      p.poly([[s * 0.16, 2.48], [s * 1.15, 2.48], [s * 1.06, 3.22], [s * 0.16, 3.22]], '#182025', GLASS);
      for (let i = 0; i < 8; i++) p.rect(s * (0.24 + i * 0.12) - 0.008, 2.48, s * (0.24 + i * 0.12) + 0.008, 3.22, '#4c4b45', PAINT);
      p.round(s * 0.98 - 0.16, 1.62, s * 0.98 + 0.16, 2.12, 0.05, '#cfcbbd', PAINT);
      p.rect(s * 0.7 - 0.02, 1.4, s * 0.7 + 0.02, 1.9, '#5a584f', PAINT);
    }
    p.rect(-4, 0, 4, 1.36, '#2c2f31', PAINT);
    p.round(-0.3, 1.72, 0.3, 2.0, 0.05, '#77756c', PAINT);
    p.rect(-4, 1.3, 4, 1.7, 'rgba(80,60,44,0.22)');
  });

  // ---- Vande Bharat style set: white, a black band of glass, blue eaves and doors ----
  const vbBase = (L: number) => {
    p.rect(0, SIDE_Y, L, 4, '#e6e8e9', PAINT);
    p.rect(0, 3.3, L, 4, '#1f3c78', PAINT);
    p.rect(0, 1.68, L, 1.78, '#1f3c78', PAINT);
    p.rect(0, SIDE_Y, L, 1.06, '#4b4f53', PAINT);
  };
  on(C.vbMid, () => {
    interior(p, { wall: '#d6d4cc', ceiling: '#f4f2ea', seat: '#33538e', floor: 1.25, people: 0.45, poles: 0, chairs: 0.92, seed: 55 });
    vbBase(8.65);
    p.rect(0, 2.02, 8.65, 2.92, '#15191c', PAINT);
    for (let i = 0; i < 5; i++) p.rect(0.06 + i * 1.73, 2.08, 1.67 + i * 1.73, 2.86, '#121a1f', GLASS);
    grime(8.65, 1.5, 0.25);
  });
  on(C.vbEnd, () => {
    p.glow(0, 0, 9, 9, '#8d8a80');
    vbBase(2.9);
    p.poly([[2.9, 2.02], [2.9, 2.92], [2.5, 2.92], [2.3, 2.02]], '#15191c', PAINT);
    p.rect(0, 1.06, 0.22, 3.3, '#1f3c78', PAINT);
    p.rect(0.62, 1.05, 1.78, 3.2, '#1f3c78', PAINT);
    p.rect(0.74, 1.08, 1.66, 3.14, '#29509b', PAINT);
    pane(0.98, 1.96, 1.42, 2.84, 0.16);
    p.rect(0.72, 1.08, 0.74, 3.14, '#0d1524', PAINT);
  });
  on(C.vbCab, () => {
    p.glow(0, 0, 9, 9, '#22262a');
    vbBase(3);
    p.poly([[0, 2.0], [0, 3.05], [1.1, 2.92], [1.1, 2.02]], '#15191c', PAINT);
    p.poly([[1.02, 1.06], [1.86, 1.06], [2.3, 3.3], [1.46, 3.3]], '#1f3c78', PAINT);
    p.poly([[1.98, 1.06], [2.1, 1.06], [2.54, 3.3], [2.42, 3.3]], '#1f3c78', PAINT);
    p.poly([[0.25, 2.14], [0.95, 2.1], [0.95, 2.82], [0.25, 2.92]], '#121a1f', GLASS);
    p.rect(2.7, 2.02, 3, 2.92, '#15191c', PAINT);
  });
  on(C.vbFront, () => {
    const Q = 3.7;
    p.rect(-Q, 0, Q, 4.2, '#e6e8e9', PAINT);
    p.rect(-Q, 3.3, Q, 4.2, '#1f3c78', PAINT);
    p.rect(-Q, 1.68, -2.4, 1.78, '#1f3c78', PAINT);
    p.rect(2.4, 1.68, Q, 1.78, '#1f3c78', PAINT);
    p.poly([[-1.05, 2.12], [1.05, 2.12], [1.9, 2.5], [1.95, 3.4], [1.3, 4.06], [-1.3, 4.06], [-1.95, 3.4], [-1.9, 2.5]], '#14181b', PAINT);
    p.poly([[-1.0, 2.44], [1.0, 2.44], [1.36, 3.34], [-1.36, 3.34]], '#1b242a', GLASS);
    for (const s of [-1, 1]) (p.poly([[s * 1.35, 1.92], [s * 2.3, 2.3], [s * 2.2, 2.52], [s * 1.3, 2.12]], '#23282c', GLASS), p.lamp(s * 1.62 - 0.2, 2.06, s * 1.62 + 0.2, 2.22), p.lamp(s * 2.05 - 0.15, 2.24, s * 2.05 + 0.15, 2.38), p.poly([[s * 2.5, 2.0], [s * Q, 2.0], [s * Q, 3.05], [s * 2.7, 2.98]], '#15191c', PAINT), wiper(s * 0.42, 2.42, 0.7, s * -0.12));
    p.rect(-Q, 0, Q, 0.86, '#3a3e42', PAINT);
    p.poly([[-1.3, 0.86], [1.3, 0.86], [1.1, 1.0], [-1.1, 1.0]], '#1f3c78', PAINT);
  });

  // ---- Coach end: corridor connection between two cars ----
  on(C.end, () => {
    p.rect(-2, 0, 2, 5, '#6d7174', PAINT);
    p.rect(-0.78, 1.0, 0.78, 3.4, '#17181a', PAINT);
    p.rect(-0.45, 1.15, 0.45, 3.2, '#3d4042', PAINT);
    for (const s of [-1, 1]) for (let y = 1.2; y < 3.4; y += 0.3) p.rect(s * 1.2 - 0.18, y, s * 1.2 + 0.18, y + 0.04, '#33363a', PAINT);
    p.rect(-2, 0.9, 2, 1.3, 'rgba(30,24,20,0.5)');
  });

  // ---- Goods wagons (in the wagon's own colour) ----
  on(C.box, () => {
    p.rect(0, 0, 9.9, 4, DYE, TINT);
    p.rect(0, 1.05, 9.9, 1.2, '#4b4643', PAINT);
    for (const y of [1.28, 2.2, 3.12]) (p.rect(0, y, 9.9, y + 0.07, 'rgba(0,0,0,0.25)'), p.rect(0, y + 0.07, 9.9, y + 0.09, 'rgba(255,255,255,0.22)'));
    for (const x of [3.05, 5.75]) (p.rect(x, 1.36, x + 1.1, 2.12, 'rgba(0,0,0,0.16)'), p.rect(x + 0.03, 1.4, x + 1.07, 2.08, 'rgba(255,255,255,0.12)'), p.rect(x + 0.5, 1.4, x + 0.6, 2.1, 'rgba(0,0,0,0.4)'));
    p.rect(0.5, 2.42, 1.3, 2.86, '#d9b33a', PAINT);
    p.rect(7.2, 2.5, 8.6, 2.62, '#eeeadb', PAINT);
    p.rect(7.4, 2.72, 8.4, 2.84, '#eeeadb', PAINT);
    p.rect(3.4, 2.42, 4.9, 2.52, '#eeeadb', PAINT);
    for (let i = 0; i < 80; i++) {
      const x = r() * 9.9, l = 0.2 + r() * 1.2, y = 1.3 + r() * 1.9;
      p.rect(x, Math.max(1.05, y - l), x + 0.03 + r() * 0.12, y, 'rgba(66,40,26,0.16)');
    }
  });
  on(C.tank, () => {
    p.rect(0, 0, 11, 1, DYE, TINT);
    for (const x of [1.3, 3.3, 5.5, 7.7, 9.7]) p.rect(x, 0, x + 0.03, 1, 'rgba(40,34,26,0.4)');
    const q = g.createLinearGradient(0, p.y(1), 0, p.y(0));
    q.addColorStop(0, 'rgba(255,255,255,0.12)');
    q.addColorStop(1, 'rgba(50,38,26,0.62)');
    g.fillStyle = q;
    g.fillRect(p.x(0), p.y(1), C.tank.w, C.tank.h);
    p.rect(3.8, 0.42, 7.2, 0.6, '#3c3f45', PAINT);
    p.rect(1.5, 0.3, 2.5, 0.62, '#c44a22', PAINT);
    // Oil run down from the filling hatch.
    for (let i = 0; i < 26; i++) p.rect(4.9 + r() * 1.2, 0.25 + r() * 0.3, 4.96 + r() * 1.2, 1, 'rgba(28,20,12,0.22)');
  });
  on(C.van, () => {
    p.glow(0, 0, 9, 9, '#8a6a3a');
    p.rect(0, 1, 5, 4, '#7a4a3c', PAINT);
    for (let x = 0.42; x < 5; x += 0.42) p.rect(x, 1.1, x + 0.02, 3.5, 'rgba(20,10,8,0.35)');
    p.rect(2.0, 1.15, 2.9, 3.2, '#3a221c', PAINT);
    p.rect(2.05, 1.2, 2.85, 3.15, '#6a3e32', PAINT);
    pane(0.7, 2.2, 1.4, 2.85, 0.03);
    pane(3.6, 2.2, 4.3, 2.85, 0.03);
    p.rect(3.3, 1.4, 4.6, 1.52, '#eeeadb', PAINT);
  });

  // ---- Under the floor, bogies, fittings ----
  on(C.under, () => {
    p.rect(0, 0, 10, 1, '#3a3d40', PAINT);
    for (let x = 0.1, i = 0; x < 9.9; i++) {
      const w = 0.7 + r() * 1.1, tone = ['#565a5d', '#4a4d50', '#63676a', '#3f4245'][i % 4], b = Math.min(9.95, x + w);
      p.rect(x, 0.05, b - 0.06, 0.64, tone, PAINT);
      p.rect(x, 0.6, b - 0.06, 0.64, 'rgba(255,255,255,0.18)');
      if (i % 3 === 0) for (let y = 0.12; y < 0.56; y += 0.075) p.rect(x + 0.08, y, b - 0.14, y + 0.03, '#232527', PAINT);
      else if (i % 3 === 1) (p.rect((x + b) / 2 - 0.04, 0.05, (x + b) / 2 - 0.02, 0.62, '#26282a'), p.rect(x + 0.1, 0.3, x + 0.18, 0.4, '#b7bbbf'));
      else p.rect(x + 0.12, 0.35, x + 0.36, 0.5, '#d0a93a', PAINT);
      x = b;
    }
    p.rect(0, 0, 10, 0.12, 'rgba(80,58,40,0.4)');
  });
  on(C.louvre, () => {
    p.rect(0, 0, 1, 1, '#6d7275', PAINT);
    for (let y = 0.08; y < 0.92; y += 0.12) (p.rect(0.04, y, 0.96, y + 0.06, '#25282a', PAINT), p.rect(0.04, y + 0.06, 0.96, y + 0.085, '#a9adb0'));
  });
  on(C.spring, () => {
    p.rect(0, 0, 1, 1, '#1b1c1d', PAINT);
    for (let y = 0.02; y < 1; y += 0.16) p.poly([[0.12, y], [0.88, y + 0.06], [0.88, y + 0.14], [0.12, y + 0.08]], '#6e6a64', PAINT);
  });
  on(C.wheel, () => {
    const disc = (rad: number, col: string, cls: number) => p.poly(Array.from({ length: 32 }, (_, i) => [Math.cos((i * Math.PI) / 16) * rad, Math.sin((i * Math.PI) / 16) * rad]), col, cls);
    (disc(1.4, '#a5a29d', STEEL), disc(0.9, '#4d443d', PAINT), disc(0.74, '#3b342f', PAINT), disc(0.36, '#5b534b', PAINT), disc(0.2, '#2a2623', PAINT));
  });
  on(C.fan, () => {
    p.rect(0, 0, 1, 1, '#a2a6a9', PAINT);
    p.poly(Array.from({ length: 28 }, (_, i) => [0.5 + Math.cos((i * Math.PI) / 14) * 0.42, 0.5 + Math.sin((i * Math.PI) / 14) * 0.42]), '#1d1f21', PAINT);
    for (let i = 0; i < 7; i++) {
      const a = (i * Math.PI * 2) / 7;
      p.poly([[0.5, 0.5], [0.5 + Math.cos(a) * 0.38, 0.5 + Math.sin(a) * 0.38], [0.5 + Math.cos(a + 0.45) * 0.38, 0.5 + Math.sin(a + 0.45) * 0.38]], '#53585b', PAINT);
    }
  });
  on(C.lens, () => {
    p.rect(0, 0, 1, 1, '#5b5d60', PAINT);
    p.rect(0.08, 0.06, 0.92, 0.94, '#d9d7cd', GLASS);
    p.lamp(0.1, 0.08, 0.9, 0.92);
    for (let x = 0.2; x < 0.9; x += 0.14) p.rect(x, 0.06, x + 0.03, 0.94, 'rgba(90,92,96,0.5)');
  });
  on(C.frame, () => {
    p.rect(0, 0, 4, 1, '#34373a', PAINT);
    p.rect(0, 0.86, 4, 1, 'rgba(255,255,255,0.13)');
    p.rect(0, 0, 4, 0.12, 'rgba(0,0,0,0.4)');
    for (let i = 0; i < 40; i++) {
      const x = r() * 4, y = r() * 0.9;
      p.rect(x, y, x + 0.4, y + 0.05, 'rgba(96,78,60,0.14)');
    }
    for (const x of [0.3, 1.2, 2.8, 3.7]) p.rect(x - 0.05, 0.4, x + 0.05, 0.6, '#686c70', PAINT);
  });
  on(C.metroRoof, () => {
    p.rect(0, 0, 6, 1, '#a2a6aa', STEEL);
    for (let y = 0.06; y < 1; y += 0.075) (p.rect(0, y, 6, y + 0.022, 'rgba(30,34,38,0.32)'), p.rect(0, y + 0.024, 6, y + 0.045, 'rgba(255,255,255,0.28)'));
    p.rect(2.6, 0, 2.64, 1, 'rgba(20,22,24,0.4)');
    p.rect(0, 0, 6, 0.05, '#4d5154', PAINT);
  });
  on(C.coachRoof, () => {
    p.rect(0, 0, 6, 1, '#8d9295', PAINT);
    for (let y = 0.2; y < 1; y += 0.13) (p.rect(0, y, 6, y + 0.035, 'rgba(24,26,28,0.28)'), p.rect(0, y + 0.036, 6, y + 0.07, 'rgba(255,255,255,0.2)'));
    p.rect(0, 0, 6, 0.06, '#4a4d50', PAINT);
    p.rect(2.6, 0, 2.63, 1, 'rgba(20,22,24,0.35)');
  });
  const { plain } = C, sw = plain.w / PLAIN_NAMES.length;
  PLAIN_NAMES.forEach((n, i) => {
    const [col, cls] = PLAIN[n];
    g.fillStyle = col;
    g.fillRect(plain.x + i * sw, plain.y, sw, plain.h);
    k.fillStyle = `rgb(${cls},${cls},${cls})`;
    k.fillRect(plain.x + i * sw, plain.y, sw, plain.h);
  });

  // ---- Signs ----
  const signs = [...ENDS.flatMap(([, a, b]) => [a, b]), ['SPECIAL', 'विशेष']];
  signs.forEach(([en, hi], i) => {
    const { x, w, h } = C.led, y = C.led.y + i * h;
    p.at({ ...C.led, y }).rect(-0.03, 0, 1, 1, '#0b0c0d', PAINT);
    for (const [q, col] of [[g, '#ff9a2e'], [e, '#ff8a1c']] as const) (text(q, hi, x + 6, y + 2, w - 12, 19, col, '700'), text(q, en, x + 6, y + 22, w - 12, 20, col, '700', '"Barlow Condensed","Arial Narrow",Arial'));
  });
  ROUTES.forEach(([a, b, ha, hb], i) => {
    const { x, w, h } = C.board, y = C.board.y + i * h;
    p.at({ ...C.board, y }).rect(0, 0, 1, 1, i % 2 ? '#e8c93a' : '#ecebe4', PAINT);
    text(g, `${ha} – ${hb}`, x + 6, y + 2, w - 12, 20, i % 2 ? '#1c2c6b' : '#b3202a');
    text(g, `${a} – ${b}`, x + 6, y + 23, w - 12, 19, '#1b2a55');
  });
  for (const [c, s] of [[C.six, '6'], [C.eight, '8']] as const) (p.at(c).rect(0, 0, 1, 1, '#c3c6c9', STEEL), text(g, s, c.x, c.y - 6, c.w, 150, DYE, '800'), text(k, s, c.x, c.y - 6, c.w, 150, '#fff', '800'));
  ['30269', '39104', 'S 5', 'B 4', 'A 1'].forEach((s, i) => {
    const { x, w, h } = C.numbers, y = C.numbers.y + i * h;
    p.at({ ...C.numbers, y }).rect(0, 0, 1, 1, i < 2 ? DYE : '#ecebe4', i < 2 ? TINT : PAINT);
    text(g, s, x + 60, y + 1, w - 120, 42, '#22262b', '800');
    if (i < 2) text(k, s, x + 60, y + 1, w - 120, 42, `rgb(${PAINT},${PAINT},${PAINT})`, '800');
  });

  // ---- Far bodies: small copies of the sides above, with what is below the floor and the roof ----
  // (On canvases of their own: a canvas drawn onto itself is copied whole every time.)
  const small = [g, k, e].map((q, i) => {
    const s = i === 2 ? 0.5 : 1, to = Object.assign(document.createElement('canvas'), { width: C.far.w * s, height: C.far.h * s }).getContext('2d', { willReadFrequently: true })!;
    to.scale(s, s);
    to.imageSmoothingQuality = 'high';
    return { from: q.canvas, to, s };
  });
  const [fg, fk] = small.map((q) => q.to);
  const farPen = new Pen(fg, fk, fk, cell(0, 0, 1, 1, 1, 1));
  FAR_ROWS.forEach((f, i) => {
    const y = i * FAR_ROW, total = f.side.reduce((s, q) => s + q[0], 0), tall = FAR_ROW - FAR_UNDER - FAR_ROOF;
    const put = (c: Cell, from: number, to: number, y0: number, y1: number, dx: number, dw: number, dy: number, dh: number) => {
      const a = c.x + ((Math.min(from, to) - c.X0) * c.w) / c.W, w = (Math.abs(to - from) * c.w) / c.W, t = c.y + c.h - ((y1 - c.Y0) * c.h) / c.H, h = ((y1 - y0) * c.h) / c.H;
      for (const { from, to, s } of small) to.drawImage(from, a * s, t * s, Math.max(1, w * s), h * s, dx, dy, dw + 0.5, dh);
    };
    fg.fillStyle = '#2b2d2f';
    fg.fillRect(0, y, C.far.w, FAR_ROW);
    // (Wheels: two dark clumps with light between them.)
    fg.fillStyle = '#17181a';
    for (const x of [0.06, 0.8]) fg.fillRect(x * FAR_SIDE, y + FAR_ROW - FAR_UNDER, 0.14 * FAR_SIDE, FAR_UNDER);
    for (const [q, col] of [[fg, f.roof], [fk, `rgb(${PAINT},${PAINT},${PAINT})`]] as const) (q.fillStyle = col, q.fillRect(0, y, C.far.w, FAR_ROOF));
    let x = f.nose * FAR_SIDE;
    const len = FAR_SIDE - x;
    if (f.nose) put(f.front, -f.front.W / 2, -f.front.W / 2 + 0.6, 1, 3.6, 0, x, y + FAR_ROOF, tall);
    for (const [l, c, a, b] of f.side) {
      const w = (l / total) * len;
      put(c, a, b, c.Y0, c.Y0 + c.H, x, w, y + FAR_ROOF, tall);
      x += w;
    }
    // A line's colour is a thin stripe: at this size it would drown in the steel.
    if (i < 4) (farPen.at(cell(0, y, FAR_SIDE, FAR_ROW, 1, FAR_ROW)).rect(0, FAR_UNDER + 3, 1, FAR_UNDER + 5.2, DYE, TINT), i > 1 && farPen.rect(0, FAR_ROW - FAR_ROOF - 2, 1, FAR_ROW - FAR_ROOF + 0.5, DYE, TINT));
    // Front and back.
    put(f.front, f.front.X0 + f.front.W * 0.1, f.front.X0 + f.front.W * 0.9, f.front.Y0, f.front.Y0 + f.front.H, FAR_SIDE + 4, 58, y, FAR_ROW);
    put(C.end, -1.62, 1.62, 0.92, 4.07, FAR_SIDE + 66, 58, y, FAR_ROW);
  });
  small.forEach(({ from, to, s }) => from.getContext('2d')!.drawImage(to.canvas, 0, 0, C.far.w * s, C.far.h * s, C.far.x, C.far.y, C.far.w, C.far.h));
  return { g, k, e };
}

/** The picture (colour, and what it is made of) and what glows (its fourth channel: lit by day too). */
function pictures() {
  const { g, k, e } = paint(), half = SIZE / 2;
  const col = g.getImageData(0, 0, SIZE, SIZE).data, words = (d: Uint8ClampedArray) => new Uint32Array(d.buffer);
  const to = words(col), cls = words(k.getImageData(0, 0, SIZE, SIZE).data);
  for (let i = 0; i < to.length; i++) to[i] = (to[i] & 0xffffff) | (cls[i] << 24);
  const lit = e.getImageData(0, 0, half, half).data;
  // The fourth channel: 0 seen through glass, a half: a lamp, 1: a sign lit by day too.
  for (let i = 0; i < lit.length; i += 4) {
    const lamp = lit[i] < 8 && lit[i + 1] < 8 && lit[i + 2] > 24;
    lit[i + 3] = lamp && lit[i + 2] > 128 ? 128 : 0;
    if (lamp) lit[i + 2] = 0;
  }
  const { led } = C;
  for (let y = led.y / 2; y < half; y++) for (let x = led.x / 2 - 5; x < half; x++) lit[(y * half + x) * 4 + 3] = 255;
  const tex = (d: Uint8ClampedArray, s: number) => {
    const t = new THREE.DataTexture(new Uint8Array(d.buffer as ArrayBuffer), s, s, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  return { map: tex(col, SIZE), glow: tex(lit, half), canvas: g.canvas };
}

// ---- Shapes ----

/**
 * How a corner finds its place on the picture: as drawn, by the car's type, by the front's type, a sign.
 * The signs over a metro driver are in one place on the first type of front, in another on the rest.
 */
const FIXED = 0, BY_ROW = 1, BY_FRONT = 2, SIGN = 3, SIGN_A = 4, SIGN_B = 5;
type V3 = [number, number, number];
type Pt = [x: number, y: number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const crossed = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

class Shape {
  private pos: number[] = [];
  private nor: number[] = [];
  private uvs: number[] = [];
  private aux: number[] = [];
  private idx: number[] = [];

  vert(p: V3, n: V3, u: Pt, code = FIXED, du = 0, dv = 0) {
    this.pos.push(...p);
    this.nor.push(...n);
    this.uvs.push(...u);
    this.aux.push(code, du, dv);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }
  at(c: Cell, X: number, Y: number): Pt {
    // (Half a pixel in from the edges, so that neighbours on the picture don't show.)
    const x = Math.min(c.x + c.w - 1, Math.max(c.x + 1, c.x + ((X - c.X0) * c.w) / c.W)), y = Math.min(c.y + c.h - 1, Math.max(c.y + 1, c.y + c.h - ((Y - c.Y0) * c.h) / c.H));
    return [x / SIZE, y / SIZE];
  }
  plain(n: Plain): Pt {
    const c = C.plain;
    return [(c.x + ((PLAIN_NAMES.indexOf(n) + 0.5) * c.w) / PLAIN_NAMES.length) / SIZE, (c.y + c.h / 2) / SIZE];
  }
  /** Four corners, anticlockwise seen from outside, starting bottom left; `c`: the cell it shows whole, or a plain colour. */
  quad(a: V3, b: V3, c: V3, d: V3, look: Plain | Cell, code = FIXED, n?: V3) {
    const N = n ?? unit(crossed(sub(b, a), sub(d, a)));
    const u = typeof look === 'string' ? Array<Pt>(4).fill(this.plain(look)) : [[0, 0], [1, 0], [1, 1], [0, 1]].map(([s, t]) => this.at(look, look.X0 + s * look.W, look.Y0 + t * look.H));
    const v = [a, b, c, d].map((p, i) => this.vert(p, N, u[i], code));
    this.tri(v[0], v[1], v[2]);
    this.tri(v[0], v[2], v[3]);
  }
  /** A box from corner to corner. `sides`: what its two long sides show; `skip`: faces left out (t op, b ottom, f ront, r ear). */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, look: Plain | Cell, sides: Plain | Cell = look, skip = '') {
    const p = (x: number, y: number, z: number): V3 => [x, y, z];
    this.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), sides);
    this.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), sides);
    if (!skip.includes('t')) this.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), look);
    if (!skip.includes('b')) this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), look);
    if (!skip.includes('f')) this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), look);
    if (!skip.includes('r')) this.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), look);
  }
  /** A square bar from one point to another. */
  bar(a: V3, b: V3, t: number, look: Plain) {
    const d = unit(sub(b, a)), s = unit(crossed(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), u = crossed(s, d);
    const c = (p: V3, i: number, j: number): V3 => [0, 1, 2].map((q) => p[q] + (s[q] * i + u[q] * j) * t * 0.5) as V3;
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const [p, q] = [ring[i], ring[(i + 1) % 4]];
      this.quad(c(a, p[0], p[1]), c(a, q[0], q[1]), c(b, q[0], q[1]), c(b, p[0], p[1]), look);
    }
  }
  /** A round bar or drum along z (`axis` z) or x, with its far ends closed. */
  drum(axis: 'x' | 'z', at: V3, r: number, len: number, seg: number, look: Plain, face: Cell | Plain = look, caps = 2) {
    const ring = Array.from({ length: seg }, (_, i) => [Math.cos((i * 2 * Math.PI) / seg), Math.sin((i * 2 * Math.PI) / seg)]);
    const p = (c: number, s: number, e: number): V3 => (axis === 'z' ? [at[0] + c * r, at[1] + s * r, at[2] + e * len * 0.5] : [at[0] + e * len * 0.5, at[1] + s * r, at[2] - c * r]);
    const n = (c: number, s: number): V3 => (axis === 'z' ? [c, s, 0] : [0, s, -c]);
    const u = this.plain(look), a = ring.map(([c, s]) => [this.vert(p(c, s, -1), n(c, s), u), this.vert(p(c, s, 1), n(c, s), u)]);
    a.forEach(([b0, f0], i) => {
      const [b1, f1] = a[(i + 1) % seg];
      this.tri(b0, b1, f1);
      this.tri(b0, f1, f0);
    });
    for (const e of caps === 2 ? [1, -1] : caps ? [Math.sign(caps)] : []) {
      const nn: V3 = axis === 'z' ? [0, 0, e] : [e, 0, 0];
      const v = ring.map(([c, s]) => this.vert(p(c, s, e), nn, typeof face === 'string' ? this.plain(face) : this.at(face, face.X0 + (face.W * (c + 1)) / 2, face.Y0 + (face.H * (s + 1)) / 2)));
      for (let i = 1; i < seg - 1; i++) e > 0 ? this.tri(v[0], v[i], v[i + 1]) : this.tri(v[0], v[i + 1], v[i]);
    }
  }

  /** Adds another shape, turned to face the other way. */
  turn(b: Shape) {
    const at = this.pos.length / 3;
    for (const [to, from] of [[this.pos, b.pos], [this.nor, b.nor]]) for (let i = 0; i < from.length; i += 3) to.push(-from[i], from[i + 1], -from[i + 2]);
    this.uvs.push(...b.uvs);
    this.aux.push(...b.aux);
    for (const i of b.idx) this.idx.push(i + at);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aux', new THREE.Float32BufferAttribute(this.aux, 3));
    g.setIndex(this.idx);
    return g;
  }
}

/** Half of a car's cross-section from the floor up to the middle of the roof; the first `wall` points are the side. */
interface Section { pts: Pt[]; wall: number; floor: number }
const METRO: Section = { pts: [[1.47, 0.95], [1.57, 1.2], [1.6, 1.9], [1.57, 2.8], [1.49, 3.45], [1.36, 3.64], [1.02, 3.79], [0.5, 3.87], [0, 3.89]], wall: 5, floor: 0.95 };
const COACH: Section = { pts: [[1.55, 0.98], [1.62, 1.16], [1.62, 2.35], [1.56, 3.12], [1.46, 3.42], [1.22, 3.74], [0.84, 3.93], [0.4, 4.02], [0, 4.04]], wall: 5, floor: 0.98 };
const LOCO: Section = { pts: [[1.5, 0.98], [1.55, 1.34], [1.55, 2.4], [1.45, 3.4], [1.26, 3.6], [0.7, 3.7], [0, 3.72]], wall: 4, floor: 0.98 };
const VB: Section = { pts: [[1.48, 0.84], [1.6, 1.15], [1.62, 1.9], [1.57, 2.8], [1.44, 3.4], [1.2, 3.68], [0.8, 3.86], [0, 3.93]], wall: 5, floor: 0.84 };

/** Outward direction of the section at each point. */
function leans(s: Pt[]): Pt[] {
  return s.map((_, i) => {
    const a = s[Math.max(0, i - 1)], b = s[Math.min(s.length - 1, i + 1)], x = b[1] - a[1], y = a[0] - b[0], l = Math.hypot(x, y) || 1;
    return i === s.length - 1 ? [0, 1] : [x / l, y / l];
  });
}

/** The two sides, the roof and the floor from z0 back; returns where it ends. */
function body(o: Shape, s: Section, z0: number, slices: Slice[], roof: Cell, code: number) {
  const n = leans(s.pts), wall = s.pts.slice(0, s.wall);
  let z = z0;
  for (const [len, c, X0, X1] of slices) {
    const du = ((X1 - X0) / len) * (c.w / c.W / SIZE), dv = c.h / c.H / SIZE;
    for (const sx of [1, -1]) {
      const cols = [[z, X0], [z - len, X1]].map(([zz, X]) => wall.map(([x, y], i) => o.vert([sx * x, y, zz], [sx * n[i][0], n[i][1], 0], o.at(c, X, y), code, sx * du, dv)));
      for (let i = 0; i + 1 < wall.length; i++) {
        const [a, b] = sx > 0 ? cols : [cols[1], cols[0]];
        o.tri(a[i], b[i], b[i + 1]);
        o.tri(a[i], b[i + 1], a[i + 1]);
      }
    }
    z -= len;
  }
  const up = s.pts.slice(s.wall - 1), m = n.slice(s.wall - 1), bays = Math.max(1, Math.round((z0 - z) / 5.325)), b = (z0 - z) / bays;
  for (let k = 0; k < bays; k++)
    for (const sx of [1, -1]) {
      const cols = [0, 1].map((e) => up.map(([x, y], i) => o.vert([sx * x, y, z0 - (k + e) * b], [sx * m[i][0], m[i][1], 0], o.at(roof, e * roof.W, i / (up.length - 1)))));
      for (let i = 0; i + 1 < up.length; i++) {
        const [a, q] = sx > 0 ? cols : [cols[1], cols[0]];
        o.tri(a[i], q[i], q[i + 1]);
        o.tri(a[i], q[i + 1], a[i + 1]);
      }
    }
  const w = s.pts[0][0], y = s.pts[0][1];
  o.quad([-w, y, z], [w, y, z], [w, y, z0], [-w, y, z0], 'dark');
  return z;
}

/** A flat end wall, facing the way of `dir`. */
function cap(o: Shape, s: Section, z: number, dir: 1 | -1, look: Cell | Plain) {
  const u = (x: number, y: number): Pt => (typeof look === 'string' ? o.plain(look) : o.at(look, x * dir, y)), n: V3 = [0, 0, dir];
  const l = s.pts.map(([x, y]) => o.vert([-x, y, z], n, u(-x, y))), r = s.pts.map(([x, y]) => o.vert([x, y, z], n, u(x, y)));
  for (let i = 0; i + 1 < l.length; i++) for (const t of [[l[i], r[i], r[i + 1]], [l[i], r[i + 1], l[i + 1]]]) dir > 0 ? o.tri(t[0], t[1], t[2]) : o.tri(t[0], t[2], t[1]);
}

/** A front that curves round from side to side and leans back: `dep`: how far forward its middle is at each height. */
interface Nose { s: Section; z: number; dep: (y: number) => number; square: number; ref: number }
/** Points of a front from one side to the other: how far round (−1..1), as x of 1 and forward of 1. */
const ROUND = [-1, -0.93, -0.84, -0.7, -0.5, -0.24, 0, 0.24, 0.5, 0.7, 0.84, 0.93, 1];
function arc(n: Nose) {
  const f = ROUND.map((t) => {
    const a = (t * Math.PI) / 2, e = 2 / n.square;
    return [Math.sign(t) * Math.abs(Math.sin(a)) ** e, Math.abs(Math.cos(a)) ** e] as Pt;
  });
  // How far along the curve each is, measured on a front 1.6 m wide each way and `ref` deep.
  const mid = (ROUND.length - 1) / 2, s = f.map(() => 0);
  for (const d of [1, -1]) for (let i = mid + d; i >= 0 && i < f.length; i += d) s[i] = s[i - d] + d * Math.hypot((f[i][0] - f[i - d][0]) * 1.6, (f[i][1] - f[i - d][1]) * n.ref);
  return { f, s };
}
/** A place on the front: `X` metres round from its middle at height `y`, `out` metres off it. */
function onNose(n: Nose, X: number, y: number, out = 0): V3 {
  const { f, s } = arc(n), at = (q: number, yy: number): V3 => {
    let i = 0;
    while (i < s.length - 2 && s[i + 1] < q) i++;
    const t = (q - s[i]) / (s[i + 1] - s[i]), a = f[i][0] + (f[i + 1][0] - f[i][0]) * t, b = f[i][1] + (f[i + 1][1] - f[i][1]) * t, P = n.s.pts;
    let j = 0;
    while (j < P.length - 2 && P[j + 1][1] < yy) j++;
    const w = P[j][0] + (P[j + 1][0] - P[j][0]) * Math.min(1, Math.max(0, (yy - P[j][1]) / (P[j + 1][1] - P[j][1])));
    return [a * w, yy, n.z + b * n.dep(yy)];
  };
  const p = at(X, y), nn = unit(crossed(sub(at(X + 0.05, y), at(X - 0.05, y)), sub(at(X, y + 0.05), at(X, y - 0.05))));
  return [p[0] + nn[0] * out, p[1] + nn[1] * out, p[2] + nn[2] * out];
}
function nose(o: Shape, n: Nose, c: Cell, code: number) {
  const { f, s } = arc(n), P = n.s.pts, low: Pt = [P[0][0] * 0.93, FRONT_Y + 0.06], rows: Pt[] = [low, ...P.flatMap((p, i) => (i && p[1] - P[i - 1][1] > 0.55 ? [[(p[0] + P[i - 1][0]) / 2, (p[1] + P[i - 1][1]) / 2] as Pt, p] : [p]))];
  const at = (i: number, j: number): V3 => [f[i][0] * rows[j][0], rows[j][1], n.z + f[i][1] * n.dep(rows[j][1])];
  const id = rows.map((_, j) => f.map((_, i) => {
    const a = at(Math.max(0, i - 1), j), b = at(Math.min(f.length - 1, i + 1), j), d = at(i, Math.max(0, j - 1)), u = at(i, Math.min(rows.length - 1, j + 1));
    const top = j === rows.length - 1, nn: V3 = top ? [0, 1, 0] : unit(crossed(sub(b, a), sub(u, d)));
    return o.vert(at(i, j), nn, o.at(c, s[i], rows[j][1]), code);
  }));
  for (let j = 0; j + 1 < rows.length; j++)
    for (let i = 0; i + 1 < f.length; i++) {
      o.tri(id[j][i], id[j][i + 1], id[j + 1][i + 1]);
      if (j + 2 < rows.length) o.tri(id[j][i], id[j + 1][i + 1], id[j + 1][i]);
    }
  // Closed below.
  const v = f.map((_, i) => o.vert(at(i, 0), [0, -1, 0], o.plain('dark')));
  for (let i = 1; i + 1 < f.length; i++) o.tri(v[0], v[i + 1], v[i]);
}
/** Something flat on the front: a lamp, a sign. */
function patch(o: Shape, n: Nose, X: number, y: number, w: number, h: number, look: Cell | Plain, code: number, out = 0.02) {
  // (In pieces, so that it follows the curve instead of cutting into it.)
  const across = w > 0.4 ? 4 : 1, up = w > 0.4 ? 2 : 1, at = (i: number, j: number) => onNose(n, X - w / 2 + (w * i) / across, y - h / 2 + (h * j) / up, out);
  for (let i = 0; i < across; i++) for (let j = 0; j < up; j++) {
    const c = typeof look === 'string' ? look : { ...look, x: look.x + (look.w * i) / across, w: look.w / across, y: look.y + (look.h * (up - 1 - j)) / up, h: look.h / up };
    o.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), c, code);
  }
}

/** Wheel treads run just outside the rails as the map draws them (0.72 m) and as they really are (0.84 m). */
const WHEEL_X = 0.785, WHEEL_W = 0.135;
/** Wheels, side frames, springs and axle boxes of one bogie. */
function bogie(o: Shape, z: number, axles: number[], r: number, style: 'metro' | 'coach' | 'loco' | 'goods') {
  const reach = Math.max(...axles) + r * 0.62;
  for (const a of axles) {
    for (const sx of [1, -1]) o.drum('x', [sx * WHEEL_X, r, z + a], r, WHEEL_W, 12, 'steel', C.wheel);
    o.bar([-0.72, r, z + a], [0.72, r, z + a], 0.17, 'dark');
  }
  for (const sx of [1, -1]) {
    const x = sx * 0.98, w = 0.07, y = style === 'goods' ? r * 0.72 : r * 1.05;
    const beam = (y0: number, y1: number, z0: number, z1: number, look: Plain | Cell = C.frame) => o.box(x - w, x + w, y0, y1, z0, z1, 'frame', look);
    if (style === 'loco') beam(y - 0.02, y + 0.34, z - reach, z + reach);
    else {
      beam(y, y + 0.2, z - reach, z + reach);
      if (style !== 'goods') beam(y - 0.2, y, z - axles[axles.length - 1] * 0.55, z + axles[axles.length - 1] * 0.55);
    }
    for (const a of axles) (o.box(x - w * 1.7, x + w * 1.9, r - 0.15, r + 0.17, z + a - 0.17, z + a + 0.17, 'frame', C.frame, 'r'), style === 'goods' || o.box(x - w, x + w * 1.3, y + 0.18, y + 0.42, z + a - 0.1, z + a + 0.1, 'dark', C.spring, 'b'));
    if (style === 'goods') o.box(x - w, x + w * 1.4, r - 0.16, y + 0.05, z - 0.24, z + 0.24, 'dark', C.spring);
    // Air spring or coils carrying the body.
    else o.drum('x', [x, y + 0.2, z], 0.2, 0.3, 10, 'black', 'dark', sx);
    if (style === 'loco') for (const q of [-0.92, 0.92]) o.box(x - w, x + w * 1.6, y + 0.3, y + 0.62, z + q - 0.13, z + q + 0.13, 'dark', C.spring, 'b');
    // Sand box, step.
    if (style === 'loco') o.box(x - w * 2, x + w * 2, 0.5, 0.98, z + reach + 0.05, z + reach + 0.4, 'frame', C.frame);
  }
  o.box(-0.9, 0.9, r + 0.12, r + 0.36, z - 0.3, z + 0.3, 'dark', 'dark', 't');
}

/** Boxes of gear below the floor. */
function gear(o: Shape, z0: number, z1: number, x: number, y0: number, y1: number, from = 0) {
  const len = z1 - z0, c = C.under, n = Math.max(1, Math.round(len / 2.6)), w = len / n;
  for (let i = 0; i < n; i++) {
    const X = (from + i * 2.45) % 7.4, look: Cell = { ...c, x: c.x + (X * c.w) / c.W, w: (2.4 * c.w) / c.W, W: 2.4, X0: 0 };
    o.box(-x, x, y0 + (i % 2) * 0.12, y1, z0 + i * w + 0.12, z0 + (i + 1) * w - 0.12, 'dark', look, 't');
  }
}

/** A single-arm pantograph, up to the wire (`up`) or folded. */
function pantograph(o: Shape, z: number, y: number, top: number, look: Plain = 'frame') {
  for (const sx of [1, -1]) {
    o.bar([sx * 0.52, y + 0.16, z - 0.62], [sx * 0.52, y + 0.16, z + 0.62], 0.06, look);
    for (const q of [-0.5, 0.5]) o.box(sx * 0.52 - 0.07, sx * 0.52 + 0.07, y - 0.12, y + 0.13, z + q - 0.07, z + q + 0.07, 'brick', 'brick', 'b');
  }
  for (const q of [-0.6, 0.6]) o.bar([-0.52, y + 0.16, z + q], [0.52, y + 0.16, z + q], 0.06, look);
  const knee = y + 0.2 + (top - y - 0.2) * 0.45, up = top - y > 0.7;
  o.bar([0, y + 0.18, z - 0.5], [0, knee, z + (up ? 0.72 : 0.95)], 0.085, look);
  for (const sx of [1, -1]) o.bar([sx * 0.06, knee, z + (up ? 0.72 : 0.95)], [sx * 0.42, top - 0.08, z - 0.35], 0.045, look);
  for (const q of [-0.5, -0.2]) {
    o.bar([-0.62, top, z + q], [0.62, top, z + q], 0.055, 'dark');
    for (const sx of [1, -1]) o.bar([sx * 0.62, top, z + q], [sx * 0.86, top - 0.16, z + q], 0.04, look);
  }
}

/** Roof cooling units: long low housings with grilles. */
function cooler(o: Shape, z: number, len: number, w: number, y: number, h: number) {
  const a = z - len / 2, b = z + len / 2, t = w * 0.82;
  for (const sx of [1, -1]) {
    const p: V3[] = [[sx * w, y, b], [sx * w, y, a], [sx * t, y + h, a], [sx * t, y + h, b]];
    if (sx < 0) p.splice(0, 4, p[1], p[0], p[3], p[2]);
    o.quad(p[0], p[1], p[2], p[3], C.louvre);
  }
  o.quad([-w, y, b], [w, y, b], [t, y + h, b], [-t, y + h, b], 'grey');
  o.quad([w, y, a], [-w, y, a], [-t, y + h, a], [t, y + h, a], 'grey');
  o.quad([-t, y + h, b], [t, y + h, b], [t, y + h, a], [-t, y + h, a], 'pale');
  for (const q of [-0.27, 0.27]) o.quad([-0.42, y + h + 0.012, z + q * len + 0.42], [0.42, y + h + 0.012, z + q * len + 0.42], [0.42, y + h + 0.012, z + q * len - 0.42], [-0.42, y + h + 0.012, z + q * len - 0.42], C.fan);
}

/** Folded rubber round the way through to the next car, half of it on each. */
function bellows(o: Shape, z: number, dir: 1 | -1, w: number, y0: number, y1: number, len: number) {
  const a = Math.min(z, z + dir * len), b = Math.max(z, z + dir * len);
  o.box(-w, w, y0, y1, a, b, 'black', 'black', dir > 0 ? 'r' : 'f');
  o.box(-w - 0.05, w + 0.05, y0 - 0.05, y1 + 0.05, z + dir * len * 0.3 - 0.045, z + dir * len * 0.3 + 0.045, 'frame');
}

/** Door leaves hung outside the wall, showing the same bit of the picture as the wall behind them. */
function doors(o: Shape, at: [z: number, c: Cell, X: number][], code: number) {
  const P = METRO.pts, y0 = 1.04, y1 = 3.13, out = 0.045;
  const wide = (y: number) => {
    let i = 0;
    while (P[i + 1][1] < y) i++;
    return P[i][0] + ((P[i + 1][0] - P[i][0]) * (y - P[i][1])) / (P[i + 1][1] - P[i][1]);
  };
  const ys = [y0, 1.9, y1];
  for (const [z, c, X] of at)
    for (const sx of [1, -1]) {
      const h = DOOR / 2, du = c.w / c.W / SIZE, dv = c.h / c.H / SIZE;
      const cols = [h, -h].map((q) => ys.map((y) => o.vert([sx * (wide(y) + out), y, z + q], [sx, 0, 0], o.at(c, X - q, y), code, sx * du, dv)));
      const [a, b] = sx > 0 ? cols : [cols[1], cols[0]];
      for (let i = 0; i < 2; i++) (o.tri(a[i], b[i], b[i + 1]), o.tri(a[i], b[i + 1], a[i + 1]));
      for (const q of [h, -h]) for (let i = 0; i < 2; i++) {
        const p = (y: number, e: number): V3 => [sx * (wide(y) + e), y, z + q], f = (sx > 0) === (q > 0);
        f ? o.quad(p(ys[i], 0), p(ys[i], out), p(ys[i + 1], out), p(ys[i + 1], 0), 'frame') : o.quad(p(ys[i], out), p(ys[i], 0), p(ys[i + 1], 0), p(ys[i + 1], out), 'frame');
      }
      const s = (e: number, q: number): V3 => [sx * (wide(y1) + e), y1, z + q];
      sx > 0 ? o.quad(s(0, h), s(out, h), s(out, -h), s(0, -h), 'frame') : o.quad(s(out, h), s(0, h), s(0, -h), s(out, -h), 'frame');
    }
}

/** A flat sign on a side, readable from outside. */
function plate(o: Shape, x: number, y: number, z: number, w: number, h: number, look: Cell, code: number) {
  for (const s of [1, -1]) o.quad([s * x, y - h / 2, z + (s * w) / 2], [s * x, y - h / 2, z - (s * w) / 2], [s * x, y + h / 2, z - (s * w) / 2], [s * x, y + h / 2, z + (s * w) / 2], look, code, [s, 0, 0]);
}

/** Smooth steps between heights. */
const ramp = (p: Pt[]) => (y: number) => {
  let i = 0;
  while (i < p.length - 2 && p[i + 1][0] < y) i++;
  const t = Math.min(1, Math.max(0, (y - p[i][0]) / (p[i + 1][0] - p[i][0])));
  return p[i][1] + (p[i + 1][1] - p[i][1]) * t;
};
const METRO_NOSE: Nose = { s: METRO, z: 9.35, square: 3.1, ref: 1.15, dep: ramp([[0.6, 1.02], [1.2, 1.15], [1.9, 1.12], [2.8, 0.88], [3.45, 0.62], [3.7, 0.46], [3.89, 0]]) };
const LOCO_NOSE: Nose = { s: LOCO, z: 8.9, square: 5, ref: 0.62, dep: ramp([[0.6, 0.6], [1.3, 0.66], [2.3, 0.62], [3.4, 0.28], [3.6, 0.2], [3.72, 0]]) };
const VB_NOSE: Nose = { s: VB, z: 6.9, square: 2.5, ref: 2.9, dep: ramp([[0.6, 2.5], [1.0, 2.95], [1.5, 3.05], [2.1, 2.75], [2.8, 1.85], [3.4, 0.95], [3.7, 0.5], [3.93, 0]]) };

function metroParts(o: Shape) {
  for (const z of [-7.3, 7.3]) bogie(o, z, [-1.2, 1.2], 0.43, 'metro');
  gear(o, -5.2, 5.2, 1.32, 0.42, 0.95);
}

const BUILD: Record<TrainKind, (o: Shape) => void> = {
  metro(o) {
    const cells = METROS[0].cells;
    body(o, METRO, 10.4, metroMid(cells), C.metroRoof, BY_ROW);
    doors(o, [7.9875, 2.6625, -2.6625, -7.9875].map((z, i) => [z, cells[0], PITCH * (i % 2 ? 1.5 : 0.5)]), BY_ROW);
    for (const d of [1, -1] as const) {
      cap(o, METRO, d * 10.4, d, C.end);
      bellows(o, d * 10.4, d, 0.95, 1.05, 3.25, 0.33);
    }
    metroParts(o);
    for (const z of [-5.6, 5.6]) cooler(o, z, 4.4, 1.12, 3.72, 0.3);
  },
  metroCab(o) {
    const cells = METROS[0].cells, z1 = body(o, METRO, METRO_NOSE.z, metroCab(cells), C.metroRoof, BY_ROW);
    // (A little in from the sign's edges: past them the picture's light means something else.)
    const led = { ...C.led, x: C.led.x + 5, w: C.led.w - 10 };
    doors(o, [0, 1, 2, 3].map((i) => [METRO_NOSE.z - 2.4 - 1.5 - i * (3 + CAB_GAP), cells[0], PITCH * (i % 2 ? 1.5 : 0.5)]), BY_ROW);
    nose(o, METRO_NOSE, C.frontA, BY_FRONT);
    for (const s of [-1, 1]) patch(o, METRO_NOSE, s * 0.95, 3.36, 0.7, 0.2, led, SIGN_A);
    patch(o, METRO_NOSE, 0, 3.38, 0.98, 0.22, led, SIGN_B);
    cap(o, METRO, z1, -1, C.end);
    bellows(o, z1, -1, 0.95, 1.05, 3.25, 0.33);
    metroParts(o);
    // Coupler, its bracket, and the fenders either side.
    o.box(-0.17, 0.17, 0.7, 0.98, 10.2, 10.72, 'grey');
    o.box(-0.24, 0.24, 0.66, 1.02, 10.72, 10.82, 'steel');
    for (const s of [-1, 1]) o.box(s * 1.05 - 0.22, s * 1.05 + 0.22, 0.72, 1.0, 10.0, 10.52, 'black', 'black');
    cooler(o, 3.6, 4.4, 1.12, 3.72, 0.3);
    cooler(o, -6.9, 4.2, 1.12, 3.72, 0.3);
    pantograph(o, -1.7, 3.95, 4.95);
    o.box(-0.5, 0.5, 3.8, 4.02, 6.6, 7.3, 'grey');
  },
  loco(o) {
    const N = LOCO_NOSE;
    body(o, LOCO, N.z, mirrored(C.loco), C.coachRoof, FIXED);
    nose(o, N, C.locoFront, FIXED);
    // The other cab: the same shapes turned round.
    const turned = new Shape();
    nose(turned, N, C.locoFront, FIXED);
    const fittings = (q: Shape) => {
      for (const s of [-1, 1]) {
        patch(q, N, s * 0.98, 1.98, 0.2, 0.2, q === o ? C.lens : 'white', FIXED);
        // Buffers.
        q.drum('z', [s * 0.98, 1.1, 9.72], 0.12, 0.6, 8, 'dark', 'dark', 0);
        q.drum('z', [s * 0.98, 1.1, 10.04], 0.24, 0.07, 12, 'frame', 'grey');
        // Rails by the doors.
        q.bar([s * 1.6, 1.5, 7.94], [s * 1.6, 2.7, 7.94], 0.04, 'white');
        q.bar([s * 1.6, 1.5, 6.98], [s * 1.6, 2.7, 6.98], 0.04, 'white');
        q.box(s * 1.42 - 0.12, s * 1.42 + 0.12, 0.55, 0.98, 7.1, 7.8, 'dark');
      }
      patch(q, N, 0, 1.55, 0.8, 0.16, { ...C.numbers }, FIXED, 0.012);
      // Twin headlamp over the windscreens, horns, coupler and the cattle guard.
      q.box(-0.3, 0.3, 3.58, 3.86, 8.55, 9.12, 'grey', 'grey', 'fb');
      q.quad([-0.3, 3.58, 9.12], [0.3, 3.58, 9.12], [0.3, 3.86, 9.12], [-0.3, 3.86, 9.12], q === o ? C.lens : 'white', FIXED);
      for (const s of [-0.7, 0.7]) q.drum('z', [s, 3.8, 8.6], 0.08, 0.5, 6, 'dark');
      q.box(-0.2, 0.2, 0.92, 1.22, 9.4, 10.15, 'rust');
      q.bar([-1.4, 0.72, 9.55], [1.4, 0.72, 9.55], 0.09, 'white');
      q.bar([-1.3, 0.3, 9.62], [1.3, 0.3, 9.62], 0.09, 'white');
      for (let i = 0; i < 9; i++) q.bar([-1.2 + i * 0.3, 0.28, 9.62], [-1.2 + i * 0.3, 0.74, 9.55], 0.05, 'white');
    };
    fittings(o);
    fittings(turned);
    o.turn(turned);
    for (const z of [-5.75, 5.75]) bogie(o, z, [-1.85, 0, 1.85], 0.545, 'loco');
    o.box(-1.25, 1.25, 0.42, 0.98, -2.1, 2.1, 'dark', C.under, 't');
    // On the roof: the wire's gear, resistor box, both pantographs (the rear one up).
    pantograph(o, 5.4, 3.78, 4.25, 'red');
    pantograph(o, -5.4, 3.78, 5.0, 'red');
    o.box(-0.7, 0.7, 3.66, 4.0, -1.8, 1.4, 'roof', C.louvre, 'b');
    o.bar([0.5, 4.12, 4.6], [0.5, 4.12, -4.6], 0.04, 'yellow');
    for (const z of [3.4, 2.1, -2.4, -3.7]) o.box(0.42, 0.58, 3.7, 4.1, z - 0.08, z + 0.08, 'brick', 'brick', 'b');
    plate(o, 1.575, 1.66, 0, 1.3, 0.22, { ...C.numbers }, FIXED);
  },
  coach(o) {
    coachBody(o, lhb);
    for (const d of [1, -1]) plate(o, 1.6, 3.04, d * 4.2, 1.7, 0.3, C.board, SIGN);
    plate(o, 1.62, 2.96, 0, 0.42, 0.2, { ...C.numbers, y: C.numbers.y + 2 * C.numbers.h, x: C.numbers.x + 50, w: 156 }, FIXED);
    for (const d of [1, -1]) cooler(o, d * 9.1, 2.5, 1.05, 3.78, 0.28);
  },
  power(o) {
    coachBody(o, mirrored(C.power));
    for (const z of [-3.5, 0, 3.5]) cooler(o, z, 1.9, 0.95, 3.86, 0.24);
    for (const z of [-5.6, 5.6]) o.drum('x', [0, 4.1, z], 0.16, 1.4, 8, 'rust');
    for (const s of [-1, 1]) o.quad([s * 1.1 + 0.12, 1.25, -11.52], [s * 1.1 - 0.12, 1.25, -11.52], [s * 1.1 - 0.12, 1.5, -11.52], [s * 1.1 + 0.12, 1.5, -11.52], C.lens);
  },
  vb(o) {
    body(o, VB, 11.55, vbMid, C.metroRoof, FIXED);
    for (const d of [1, -1] as const) {
      cap(o, VB, d * 11.55, d, C.end);
      bellows(o, d * 11.55, d, 1.3, 0.95, 3.5, 0.24);
      cooler(o, d * 7.4, 3.6, 1.15, 3.76, 0.26);
    }
    for (const z of [-7.5, 7.5]) bogie(o, z, [-1.3, 1.3], 0.476, 'coach');
    gear(o, -5.4, 5.4, 1.4, 0.36, 0.86, 1.3);
  },
  vbCab(o) {
    const N = VB_NOSE, z1 = body(o, VB, N.z, vbCab, C.metroRoof, FIXED);
    nose(o, N, C.vbFront, FIXED);
    cap(o, VB, z1, -1, C.end);
    bellows(o, z1, -1, 1.3, 0.95, 3.5, 0.24);
    for (const z of [-6.6, 4.6]) bogie(o, z, [-1.3, 1.3], 0.476, 'coach');
    gear(o, -4.5, 2.6, 1.4, 0.36, 0.86, 2.6);
    cooler(o, -4.2, 3.6, 1.15, 3.76, 0.26);
    pantograph(o, 0.6, 4.0, 4.95);
  },
  boxes(o) {
    openWagon(o, 5.875);
    openWagon(o, -5.875);
  },
  tanks(o) {
    for (const z of [5.875, -5.875]) {
      const R = 1.43, y = 2.42, L = 5.35, seg = 18, rings: [z: number, r: number, lean: number][] = [[L + 0.36, 0.5, 2.4], [L + 0.2, 0.85, 0.9], [L, 1, 0.25], [-L, 1, -0.25], [-L - 0.2, 0.85, -0.9], [-L - 0.36, 0.5, -2.4]];
      const v = rings.map(([zz, k, lean]) => Array.from({ length: seg + 1 }, (_, i) => {
        const a = (i / seg) * Math.PI * 2 - Math.PI / 2, up = 1 - Math.abs(1 - (i / seg) * 2);
        return o.vert([Math.cos(a) * R * k, y + Math.sin(a) * R * k, z + zz], unit([Math.cos(a), Math.sin(a), lean]), o.at(C.tank, ((L - zz) / (2 * L)) * 11, up));
      }));
      for (let j = 0; j + 1 < v.length; j++) for (let i = 0; i < seg; i++) (o.tri(v[j][i], v[j + 1][i], v[j + 1][i + 1]), o.tri(v[j][i], v[j + 1][i + 1], v[j][i + 1]));
      for (const d of [0, 5]) {
        const c = o.vert([0, y, z + Math.sign(rings[d][0]) * (L + 0.42)], [0, 0, Math.sign(rings[d][0])], o.at(C.tank, 0.1, 0.5));
        for (let i = 0; i < seg; i++) d ? o.tri(c, v[d][i + 1], v[d][i]) : o.tri(c, v[d][i], v[d][i + 1]);
      }
      // Filling hatch, walkway and ladder, the sill and what holds the barrel.
      o.box(-0.26, 0.26, y + R - 0.05, y + R + 0.22, z - 0.26, z + 0.26, 'dark');
      for (const s of [-1, 1]) {
        o.box(s * 0.75 - 0.18, s * 0.75 + 0.18, y + R - 0.12, y + R - 0.07, z - 1.5, z + 1.5, 'frame');
        o.bar([s * 1.5, 1.05, z + 0.2], [s * 0.95, y + R - 0.08, z + 0.2], 0.04, 'pale');
        o.bar([s * 1.5, 1.05, z - 0.2], [s * 0.95, y + R - 0.08, z - 0.2], 0.04, 'pale');
        o.box(s * 1.15 - 0.09, s * 1.15 + 0.09, 0.98, 1.24, z - L, z + L, 'dark');
        for (const q of [-4.1, 4.1]) o.box(s * 1.0 - 0.28, s * 1.0 + 0.28, 1.2, 1.62, z + q - 0.3, z + q + 0.3, 'dark', 'dark', 'tb');
      }
      goodsEnds(o, z);
    }
  },
  van(o) {
    openWagon(o, 5.875);
    const z = -5.875;
    o.box(-1.5, 1.5, 0.96, 1.14, z - 4.7, z + 4.7, 'rust');
    const wall: Slice[] = [[5, C.van, 0, 5]], cabin: Section = { pts: [[1.48, 1.12], [1.5, 2.4], [1.5, 3.3], [1.44, 3.42], [0.8, 3.72], [0, 3.82]], wall: 3, floor: 1.12 };
    body(o, cabin, z + 2.5, wall, { ...C.coachRoof }, FIXED);
    for (const d of [1, -1] as const) {
      cap(o, cabin, z + d * 2.5, d, 'brick');
      // The guard's open veranda: roof, posts and rails.
      for (const s of [-1, 1]) {
        o.bar([s * 1.42, 1.1, z + d * 4.6], [s * 1.42, 3.4, z + d * 4.6], 0.07, 'rust');
        for (const y of [1.6, 2.1]) o.bar([s * 1.42, y, z + d * 2.5], [s * 1.42, y, z + d * 4.6], 0.045, 'pale');
      }
      for (const y of [1.6, 2.1]) o.bar([-1.42, y, z + d * 4.6], [1.42, y, z + d * 4.6], 0.045, 'pale');
      o.box(-1.46, 1.46, 3.4, 3.5, Math.min(z + d * 2.5, z + d * 4.8), Math.max(z + d * 2.5, z + d * 4.8), 'rust');
    }
    o.quad([0.2, 2.2, z - 4.66], [-0.2, 2.2, z - 4.66], [-0.2, 2.5, z - 4.66], [0.2, 2.5, z - 4.66], C.lens);
    goodsEnds(o, z);
  },
};

function coachBody(o: Shape, sides: Slice[]) {
  body(o, COACH, 11.5, sides, C.coachRoof, FIXED);
  for (const d of [1, -1] as const) {
    cap(o, COACH, d * 11.5, d, C.end);
    bellows(o, d * 11.5, d, 0.72, 1.2, 3.3, 0.27);
    o.box(-0.22, 0.22, 0.8, 1.08, Math.min(d * 11.4, d * 11.78), Math.max(d * 11.4, d * 11.78), 'rust');
    // Steps below the doors.
    for (const s of [-1, 1]) for (const y of [0.45, 0.72]) o.box(s * 1.42 - 0.14, s * 1.42 + 0.14, y, y + 0.04, d * 9.78 - 0.42, d * 9.78 + 0.42, 'grey');
    for (const s of [-1, 1]) for (const q of [-0.42, 0.42]) o.bar([s * 1.5, 0.42, d * 9.78 + q], [s * 1.5, 1.0, d * 9.78 + q], 0.04, 'grey');
  }
  for (const z of [-7.45, 7.45]) bogie(o, z, [-1.28, 1.28], 0.4575, 'coach');
  // Battery boxes, water tanks and air reservoirs.
  gear(o, -2.4, 2.4, 1.3, 0.42, 0.98, 4);
  for (const s of [-1, 1]) for (const z of [3.1, 4.4]) o.drum('z', [s * 1.05, 0.72, z], 0.22, 1.05, 10, 'grey', 'grey');
  o.box(-1.2, 1.2, 0.55, 0.98, -5.2, -2.8, 'dark', C.frame, 't');
}

/** Open box wagon with its load, `z` its middle. */
function openWagon(o: Shape, z: number) {
  const L = 4.95, x = 1.52, y0 = 1.05, y1 = 3.25, top = 2.98;
  for (const s of [1, -1]) {
    o.quad([s * x, y0, z + s * L], [s * x, y0, z - s * L], [s * x, y1, z - s * L], [s * x, y1, z + s * L], C.box);
    o.quad([s * (x - 0.05), top, z - s * L], [s * (x - 0.05), top, z + s * L], [s * (x - 0.05), y1, z + s * L], [s * (x - 0.05), y1, z - s * L], 'tint');
    for (let i = 0; i <= 9; i++) o.box(Math.min(s * x, s * (x + 0.1)), Math.max(s * x, s * (x + 0.1)), y0 + 0.1, y1, z - L + (i * 2 * L) / 9 - 0.06, z - L + (i * 2 * L) / 9 + 0.06, 'tint', 'tint', 'tb');
    o.box(Math.min(s * (x - 0.06), s * (x + 0.12)), Math.max(s * (x - 0.06), s * (x + 0.12)), y1 - 0.02, y1 + 0.07, z - L, z + L, 'tint');
    o.quad([-s * x, y0, z + s * L], [s * x, y0, z + s * L], [s * x, y1, z + s * L], [-s * x, y1, z + s * L], { ...C.box, w: C.box.w * 0.3, W: 3 });
    o.quad([s * x, top, z + s * (L - 0.05)], [-s * x, top, z + s * (L - 0.05)], [-s * x, y1, z + s * (L - 0.05)], [s * x, y1, z + s * (L - 0.05)], 'tint');
  }
  // Coal, heaped along the middle.
  const h = (a: number, b: number): V3 => [a, top + (a ? 0 : 0.32) - Math.abs(b) * 0.02, z + b * (L - 0.05)];
  for (const s of [1, -1]) for (const [b0, b1] of [[-1, 0], [0, 1]]) s > 0 ? o.quad(h(0, b1), h(x - 0.05, b1), h(x - 0.05, b0), h(0, b0), 'coal') : o.quad(h(-x + 0.05, b1), h(0, b1), h(0, b0), h(-x + 0.05, b0), 'coal');
  o.quad([-x, y0, z - L], [x, y0, z - L], [x, y0, z + L], [-x, y0, z + L], 'dark');
  goodsEnds(o, z);
}

/** Bogies, couplers and brake gear every goods wagon has. */
function goodsEnds(o: Shape, z: number) {
  for (const q of [-3.25, 3.25]) bogie(o, z + q, [-1, 1], 0.5, 'goods');
  o.box(-0.2, 0.2, 0.88, 1.12, z - 5.9, z + 5.9, 'rust');
  o.box(-0.55, 0.55, 0.5, 0.95, z - 1.2, z + 0.4, 'dark', C.frame, 't');
}

/** The plain body all far cars share, one metre long (stretched to each car's length), and the shape of the shadows. */
function farShape(shadow: boolean) {
  const o = new Shape(), f = C.far, k = shadow ? 0.95 : 1;
  // Points up one side with their height on the row (px from its bottom).
  const up = FAR_ROW - FAR_ROOF, pts: [number, number, number][] = [[1.25, 0.3, 0.5], [1.3, 0.9, FAR_UNDER], [1.56 * k, 1.05, FAR_UNDER + 0.5], [1.6 * k, 2.2, FAR_UNDER + 7], [1.46 * k, 3.45, up], [0.95 * k, 3.86, up + 3], [0, 3.95, FAR_ROW - 1]];
  const at = (px: number, h: number): Pt => [(f.x + px) / SIZE, (f.y + FAR_ROW - h) / SIZE], n = leans(pts.map(([x, y]) => [x, y] as Pt)), h = 0.485;
  for (const s of [1, -1]) {
    const cols = [1, 0, -1].map((e) => pts.map(([x, y, v], i) => o.vert([s * x, y, e * h], [s * n[i][0], n[i][1], 0], at(4 + ((1 - e) / 2) * (FAR_SIDE - 8), v), BY_ROW)));
    for (let c = 0; c < 2; c++) for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = s > 0 ? [cols[c], cols[c + 1]] : [cols[c + 1], cols[c]];
      o.tri(a[i], b[i], b[i + 1]);
      o.tri(a[i], b[i + 1], a[i + 1]);
    }
    // The ends.
    const px = s > 0 ? FAR_SIDE + 33 : FAR_SIDE + 95, l = pts.map(([x, y]) => [1, -1].map((e) => o.vert([e * x, y, s * h], [0, 0, s], at(px + (e * s * x * 26) / 1.62, ((y - 0.3) / 3.7) * (FAR_ROW - 1)), BY_ROW)));
    for (let i = 0; i + 1 < l.length; i++) for (const t of [[l[i][1], l[i][0], l[i + 1][0]], [l[i][1], l[i + 1][0], l[i + 1][1]]]) s > 0 ? o.tri(t[0], t[1], t[2]) : o.tri(t[0], t[2], t[1]);
  }
  o.quad([-1.25, 0.3, -h], [1.25, 0.3, -h], [1.25, 0.3, h], [-1.25, 0.3, h], 'dark');
  return o.build();
}

// ---- The material ----

/** Colours of light by day are weak beside the sun; at night they carry the whole picture. */
function trainMaterial(map: THREE.Texture, glow: THREE.Texture) {
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = 'trains';
  const aux: any = attribute('aux', 'vec3'), pick: any = attribute('pick', 'vec4'), tint: any = attribute('tint', 'vec4');
  const is = (c: number) => step(c - 0.5, aux.x).mul(step(aux.x, c + 0.5)) as any;
  const first = step(pick.y.add(pick.z), 0.0001);
  const at: any = varying(
    (uv() as any).add(vec2(0, pick.x).mul(is(BY_ROW))).add(vec2(pick.y, pick.z).mul(is(BY_FRONT))).add(vec2(0, pick.w).mul(is(SIGN).add(is(SIGN_A)).add(is(SIGN_B)))),
  );
  // The other type of front's sign is folded away.
  const on = float(1).sub(is(SIGN_A).mul(float(1).sub(first))).sub(is(SIGN_B).mul(first));
  m.positionNode = (positionLocal as any).mul(on);
  const white: any = varying(tint.w), own: any = varying(tint.xyz), across: any = varying(aux.yz);
  const pic: any = texture(map, at).toVar();
  const glass = float(1).sub(smoothstep(0.08, 0.24, pic.a)).toVar(), steel = smoothstep(0.2, 0.3, pic.a).mul(float(1).sub(smoothstep(0.42, 0.58, pic.a))).toVar(), dyed = smoothstep(0.8, 0.95, pic.a);
  m.colorNode = pic.rgb.mul(mix(vec3(1), own.mul(DYE_GAIN), dyed));
  m.roughnessNode = mix(mix(float(0.52), float(0.36), steel), float(0.07), glass);
  m.metalnessNode = steel.mul(0.72);
  m.emissiveNode = Fn(() => {
    // Looking in through a window: what is 1.1 m behind the glass shifts as one passes it.
    const v = normalize(cameraPosition.sub(positionWorld)) as any, n = normalWorld as any, along = normalize(cross(vec3(0, 1, 0), n).add(vec3(1e-4, 0, 0)));
    const deep = float(1.1).div(max(dot(v, n), 0.4)), w: any = at.toVar(), row = floor(w.y.mul(SIZE / ROW));
    const x = w.x.sub(clamp(dot(v, along).mul(deep), -1.4, 1.4).mul(across.x)), y = w.y.add(clamp(v.y.mul(deep), -0.55, 0.55).mul(across.y));
    const inside = step(1e-6, across.y);
    const p = mix(w, vec2(x, clamp(y, row.add(0.03).mul(ROW / SIZE), row.add(0.97).mul(ROW / SIZE))), inside);
    const g: any = texture(glow, p);
    const sign = smoothstep(0.7, 0.9, g.a), lamp = float(1).sub(clamp((g.a as any).sub(0.5).abs().mul(3), 0, 1));
    const lit = g.rgb.mul(mix(glass.mul(mix(float(0.09), float(1.5), airU.night)), mix(float(1.5), float(2.4), airU.night), sign));
    const beam = mix(vec3(1, 0.02, 0.01), vec3(1, 0.93, 0.8), white).mul(lamp).mul(mix(float(2.2), float(7), airU.night));
    return lit.add(beam);
  })();
  return m;
}

// ---- What the railway uses ----

/** How a train is painted: which rows, front and sign its cars take. */
export interface Livery {
  tint: THREE.Color;
  /** Type of metro train (0 to 3), or 0. */
  type: number;
  /** Sign on the coaches or over the driver when it runs one way and the other. */
  signs: [number, number];
}

/** The metro line's type of train and the names on its signs; `dx, dz`: from one end of the line to the other. */
export function metroLivery(name: string, colour: string, dx: number, dz: number): Livery {
  const type = /violet|green/i.test(name) ? 1 : /pink|magenta|grey|gray/i.test(name) ? 2 : /airport|orange/i.test(name) ? 3 : 0;
  const i = ENDS.findIndex(([re]) => re.test(name));
  const a = i < 0 ? ENDS.length * 2 : i * 2, b = i < 0 ? a : a + 1, there = i >= 0 && dx * ENDS[i][3] + dz * ENDS[i][4] > 0;
  return { tint: new THREE.Color(colour), type, signs: there ? [a, b] : [b, a] };
}
export const mainLivery = (tint: string, route = 0): Livery => ({ tint: new THREE.Color(tint), type: 0, signs: [route % ROUTES.length, route % ROUTES.length] });

/** One kind of car: its mesh, and what each car on it looks like. */
class Batch {
  readonly mesh: THREE.InstancedMesh;
  private tint: THREE.InstancedBufferAttribute;
  private pick: THREE.InstancedBufferAttribute;
  n = 0;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, readonly room: number) {
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.pick = new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('tint', this.tint);
    geo.setAttribute('pick', this.pick);
    const im = (this.mesh = new THREE.InstancedMesh(geo, mat, room));
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.count = 0;
    im.castShadow = false;
    im.receiveShadow = true;
    im.frustumCulled = false;
  }
  put(m: THREE.Matrix4, l: Livery, lamp: number, row: number, sign: number) {
    if (this.n >= this.room) return;
    const i = this.n++, f = METROS[l.type].front, a = METROS[0].front;
    this.mesh.setMatrixAt(i, m);
    this.tint.setXYZW(i, l.tint.r, l.tint.g, l.tint.b, lamp);
    this.pick.setXYZW(i, row / SIZE, (f.x - a.x) / SIZE, (f.y - a.y) / SIZE, (sign * C.led.h) / SIZE);
  }
  /** Sends what was put since the last time, and starts again. */
  flush() {
    const n = this.n, im = this.mesh;
    this.n = 0;
    im.count = n;
    im.visible = n > 0;
    if (!n) return;
    for (const [a, s] of [[im.instanceMatrix, 16], [this.tint, 4], [this.pick, 4]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * s);
      a.needsUpdate = true;
    }
  }
}

/** Cars nearer than this show their full shape (m); every one of them casts its shadow. */
export const NEAR = 125;

/** All the trains' cars, drawn: hand each over once a frame, then `flush`. */
export class TrainMeshes {
  readonly root = new THREE.Group();
  private near = {} as Record<TrainKind, Batch>;
  private far: Batch;
  private shade: THREE.InstancedMesh;
  private shades = 0;
  private long = new THREE.Matrix4();
  private pics = pictures();
  private mat = trainMaterial(this.pics.map, this.pics.glow);

  /** `cars`: how many there are of each kind. */
  constructor(cars: Record<TrainKind, number>) {
    let all = 0;
    for (const k of KINDS) {
      all += cars[k];
      if (!cars[k]) continue;
      this.near[k] = new Batch(shapeOf(k), this.mat, Math.min(48, cars[k]));
      this.near[k].mesh.name = `train-${k}`;
      this.root.add(this.near[k].mesh);
    }
    this.far = new Batch(farShape(false), this.mat, Math.max(1, all));
    this.far.mesh.name = 'train-far';
    // Shadows: one draw of plain bodies for all the cars near by.
    this.shade = new THREE.InstancedMesh(farShape(true), new THREE.MeshBasicMaterial(), Math.max(1, Math.min(96, all)));
    this.shade.geometry.deleteAttribute('aux');
    this.shade.geometry.deleteAttribute('uv');
    Object.assign(this.shade, { view: 'shadow', name: 'train-shadows', castShadow: true, frustumCulled: false, count: 0 });
    this.root.add(this.far.mesh, this.shade);
    this.pics.canvas.width = 0;
  }

  /** `d`: how far off it is; `seen`: it is in the picture; `lamp`: 1 white (leading), 0 red (last car). */
  put(kind: TrainKind, m: THREE.Matrix4, len: number, l: Livery, dir: 1 | -1, lamp: 0 | 1, d: number, seen: boolean) {
    const close = d < NEAR;
    if (!seen && !close) return;
    const metro = kind === 'metro' || kind === 'metroCab', sign = l.signs[dir > 0 ? 0 : 1];
    if (seen && close) this.near[kind].put(m, l, lamp, metro ? METROS[l.type].cells[0].y : 0, sign);
    // (One metre long, stretched along the car.)
    const e = this.long.copy(m).elements;
    for (let i = 8; i < 11; i++) e[i] *= len;
    if (seen && !close) this.far.put(this.long, l, lamp, (FAR_OF[kind] + (metro ? Math.max(0, l.type - 1) * 2 : 0)) * FAR_ROW, 0);
    if (close && this.shades < this.shade.instanceMatrix.count) this.shade.setMatrixAt(this.shades++, this.long);
  }

  flush() {
    for (const k of KINDS) this.near[k]?.flush();
    this.far.flush();
    const s = this.shade, n = this.shades;
    this.shades = 0;
    s.count = n;
    s.visible = n > 0;
    if (!n) return;
    s.instanceMatrix.clearUpdateRanges();
    s.instanceMatrix.addUpdateRange(0, n * 16);
    s.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const k of KINDS) this.near[k]?.mesh.dispose();
    this.far.mesh.dispose();
    this.shade.dispose();
  }
}

export function shapeOf(kind: TrainKind) {
  const o = new Shape();
  BUILD[kind](o);
  return o.build();
}

/** A car as other programs can show it (for scripts/models): one mesh with ordinary pictures, painted and lit. */
export function stillCar(kind: TrainKind, l: Livery) {
  const { map, glow } = pictures(), geo = shapeOf(kind), metro = kind === 'metro' || kind === 'metroCab', type = METROS[l.type], a = METROS[0].front;
  const U = geo.getAttribute('uv'), A = geo.getAttribute('aux'), P = geo.getAttribute('position'), other = metro && l.type > 0;
  for (let i = 0; i < U.count; i++) {
    const c = A.getX(i);
    let u = U.getX(i), v = U.getY(i);
    if (c === BY_ROW && metro) v += type.cells[0].y / SIZE;
    if (c === BY_FRONT) (u += (type.front.x - a.x) / SIZE), (v += (type.front.y - a.y) / SIZE);
    if (c === SIGN || c === SIGN_A || c === SIGN_B) v += (l.signs[0] * C.led.h) / SIZE;
    if (c === (other ? SIGN_A : SIGN_B)) P.setXYZ(i, 0, 0, 0);
    U.setXY(i, u, v);
  }
  geo.deleteAttribute('aux');
  // Only the parts of the picture that this car shows, in its own colour.
  const from = map.image.data as Uint8Array, lit = glow.image.data as Uint8Array, idx = geo.index!, tint = l.tint.clone().multiplyScalar(DYE_GAIN);
  const sheet = () => Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE }).getContext('2d')!;
  const cols = sheet(), glows = sheet(), one = cols.createImageData(SIZE, SIZE), two = glows.createImageData(SIZE, SIZE), px = new THREE.Color();
  for (let i = 0; i < one.data.length; i += 4) (one.data.fill(120, i, i + 3), (one.data[i + 3] = two.data[i + 3] = 255));
  const done = new Uint8Array(SIZE * SIZE);
  for (let t = 0; t < idx.count; t += 3) {
    const us = [0, 1, 2].map((k) => U.getX(idx.getX(t + k)) * SIZE), vs = [0, 1, 2].map((k) => U.getY(idx.getX(t + k)) * SIZE);
    const clip = (q: number) => Math.max(0, Math.min(SIZE - 1, Math.round(q)));
    for (let y = clip(Math.min(...vs) - 4); y <= clip(Math.max(...vs) + 4); y++) for (let x = clip(Math.min(...us) - 4); x <= clip(Math.max(...us) + 4); x++) {
      const i = y * SIZE + x, o = i * 4, h = ((y >> 1) * (SIZE / 2) + (x >> 1)) * 4;
      if (done[i]) continue;
      done[i] = 1;
      px.setRGB(from[o] / 255, from[o + 1] / 255, from[o + 2] / 255, THREE.SRGBColorSpace);
      if (from[o + 3] > 225) px.multiply(tint);
      const hex = px.getHex();
      for (let k = 0; k < 3; k++) one.data[o + k] = (hex >> (16 - k * 8)) & 255;
      const lamp = Math.abs(lit[h + 3] - 128) < 40;
      if (lamp || lit[h + 3] > 200) for (let k = 0; k < 3; k++) two.data[o + k] = lamp ? 235 : lit[h + k];
    }
  }
  cols.putImageData(one, 0, 0);
  glows.putImageData(two, 0, 0);
  const tex = (g: CanvasRenderingContext2D) => {
    const t = new THREE.CanvasTexture(g.canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false;
    t.userData.mimeType = 'image/jpeg';
    return t;
  };
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: 'train', map: tex(cols), emissive: 0xffffff, emissiveMap: tex(glows), roughness: 0.42, metalness: 0.15 }));
}
