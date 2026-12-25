/**
 * Paints pieces of the city map (ground, parks, buildings, roads, rails) for the radar and the
 * big map. Runs in a worker (mapPaint.worker.ts), or in slices on the page where the browser has
 * no OffscreenCanvas. No DOM and no three.js in here.
 *
 * North is up and x grows to the west, so a picture's left edge is the map's largest x.
 */

/** The city, flattened into arrays that copy to the worker cheaply. */
export interface MapSource {
  bounds: [number, number, number, number];
  /** Where there is land: [x0, z0, x1, z1] each. The rest of a picture stays clear. */
  land: [number, number, number, number][];
  /** Roads, small ones first: point counts, x/z pairs, half widths, rank (0–5) and 1 for sandstone streets. */
  roadN: Uint16Array;
  roadXZ: Float32Array;
  roadW: Float32Array;
  roadRank: Uint8Array;
  roadPed: Uint8Array;
  /** Buildings: point counts, heights (m) and x/z pairs in quarter metres. */
  houseN: Uint8Array;
  houseH: Uint8Array;
  houseXZ: Int16Array | Int32Array | Float32Array;
  areas: { k: string; pts: Float32Array }[];
  rails: { metro: boolean; under: boolean; colour: string; pts: Float32Array }[];
  stations: { x: number; z: number; metro: boolean }[];
}

/** A source with each road's, building's and area's box, for finding what a tile shows. */
export interface Indexed extends MapSource {
  roadAt: Uint32Array;
  roadBox: Float32Array;
  houseAt: Uint32Array;
  houseBox: Float32Array;
  areaBox: Float32Array;
}

export const COLORS = {
  /** Delhi past the edge of what is built. */
  unbuilt: '#474a4d',
  ground: '#2c3033',
  building: '#3d4246',
  buildingTall: '#464c51',
  water: '#2f5878',
  green: '#3c5a35',
  /** Aprons, runways and other open paving. */
  paved: '#474d52',
  roadEdge: '#1d1f21',
  road: ['#6e7378', '#80868b', '#92989d', '#a7adb2', '#c4c9cd', '#d8dcdf'],
  pedestrian: '#b88d6e',
};

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function boxes(count: ArrayLike<number>, xz: ArrayLike<number>, div: number) {
  const n = count.length, at = new Uint32Array(n + 1), box = new Float32Array(n * 4);
  let o = 0;
  for (let i = 0; i < n; i++) {
    at[i] = o;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const end = o + count[i]; o < end; o++) {
      const x = xz[o * 2] / div, z = xz[o * 2 + 1] / div;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    box[i * 4] = x0; box[i * 4 + 1] = z0; box[i * 4 + 2] = x1; box[i * 4 + 3] = z1;
  }
  at[n] = o;
  return { at, box };
}

export function indexed(s: MapSource): Indexed {
  const r = boxes(s.roadN, s.roadXZ, 1), h = boxes(s.houseN, s.houseXZ, 4);
  const areaBox = new Float32Array(s.areas.length * 4);
  s.areas.forEach((a, i) => areaBox.set(boxes([a.pts.length / 2], a.pts, 1).box, i * 4));
  return { ...s, roadAt: r.at, roadBox: r.box, houseAt: h.at, houseBox: h.box, areaBox };
}

/** The narrowest a road of each rank is drawn at full detail (1.25 px/m) and on the smallest pictures, px. */
const THIN = [2.2, 2.2, 2.2, 2.2, 2.2, 2.2], FAR = [0, 0.5, 0.9, 1.3, 1.9, 2.4];

/**
 * Paints the picture whose top left corner is the point (left, top) in metres, at `scale` px per
 * metre, onto a w × h canvas. Yields between batches.
 */
export function* paint(g: Ctx, s: Indexed, left: number, top: number, scale: number, w: number, h: number): Generator<void, void, void> {
  const px = (x: number) => (left - x) * scale, pz = (z: number) => (top - z) * scale;
  // What can show, with room for the widest road and its edge.
  const m = 40 + 6 / scale;
  const x0 = left - w / scale - m, x1 = left + m, z0 = top - h / scale - m, z1 = top + m;
  const out = (b: Float32Array, i: number) => b[i * 4 + 2] < x0 || b[i * 4] > x1 || b[i * 4 + 3] < z0 || b[i * 4 + 1] > z1;
  const line = (p: ArrayLike<number>, a: number, b: number, div: number) => {
    g.moveTo(px(p[a * 2] / div), pz(p[a * 2 + 1] / div));
    for (let i = a + 1; i < b; i++) g.lineTo(px(p[i * 2] / div), pz(p[i * 2 + 1] / div));
  };
  g.clearRect(0, 0, w, h);
  // Nothing past the edge of the land: roads that run off it would trail out over the grey.
  g.save();
  g.beginPath();
  for (const [a, b, c, d] of s.land) g.rect(px(c), pz(d), (c - a) * scale, (d - b) * scale);
  g.clip();
  g.fillStyle = COLORS.ground;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < s.areas.length; i++) {
    if (out(s.areaBox, i)) continue;
    const a = s.areas[i];
    g.beginPath();
    line(a.pts, 0, a.pts.length / 2, 1);
    g.closePath();
    g.fillStyle = a.k === 'water' ? COLORS.water : a.k === 'green' ? COLORS.green : COLORS.paved;
    g.fill();
  }
  yield;
  for (let i = 0, n = 0; i < s.houseN.length; i++) {
    if (out(s.houseBox, i)) continue;
    g.beginPath();
    line(s.houseXZ, s.houseAt[i], s.houseAt[i + 1], 4);
    g.closePath();
    g.fillStyle = s.houseH[i] > 14 ? COLORS.buildingTall : COLORS.building;
    g.fill();
    if (++n % 200 === 0) yield;
  }
  yield;
  // Roads: every dark edge first, then the fills, small roads to big so the big ones sit on top.
  g.lineCap = g.lineJoin = 'round';
  const f = Math.max(0, Math.min(1, Math.log2(scale / 0.1) / Math.log2(12.5)));
  const zoom = Math.max(1, scale / 1.25), edge = (0.6 + 1.4 * f) * zoom;
  const thin = FAR.map((v, r) => (v + (THIN[r] - v) * f) * zoom);
  for (const fill of [false, true]) {
    let n = 0;
    for (let i = 0; i < s.roadN.length; i++) {
      const r = Math.min(5, s.roadRank[i]);
      if (!thin[r] || out(s.roadBox, i)) continue;
      const wide = Math.max(thin[r], s.roadW[i] * 2 * scale);
      g.beginPath();
      line(s.roadXZ, s.roadAt[i], s.roadAt[i + 1], 1);
      g.strokeStyle = !fill ? COLORS.roadEdge : s.roadPed[i] ? COLORS.pedestrian : COLORS.road[r];
      g.lineWidth = fill ? wide : wide + edge;
      g.stroke();
      if (++n % 300 === 0) yield;
    }
    yield;
  }
  rails(g, s, line, (0.35 + 0.65 * f) * zoom);
  if (scale >= 1.25) stations(g, s, px, pz, zoom, w, h);
  g.restore();
}

/**
 * Railways in the classic style (dark line with pale ties); Delhi Metro lines in their colours:
 * solid where they run elevated or at grade, dashed and paler where they are underground.
 */
function rails(g: Ctx, s: Indexed, line: (p: ArrayLike<number>, a: number, b: number, div: number) => void, k: number) {
  const path = (p: Float32Array) => {
    g.beginPath();
    line(p, 0, p.length / 2, 1);
  };
  const stroke = (style: string, wide: number, dash: number[] = []) => {
    g.setLineDash(dash);
    g.strokeStyle = style;
    g.lineWidth = wide * k;
    g.stroke();
  };
  for (const r of s.rails) {
    if (r.metro) continue;
    path(r.pts);
    stroke('#1a1a1a', 4.2);
    stroke('#8c8478', 2.4);
    stroke('#e6dfd2', 2.4, [2 * k, 5 * k]);
  }
  for (const r of s.rails) {
    if (!r.metro) continue;
    const dash = r.under ? [9 * k, 6 * k] : [];
    path(r.pts);
    g.globalAlpha = r.under ? 0.65 : 1;
    stroke('rgba(0,0,0,0.75)', r.under ? 5 : 7, dash);
    stroke(r.colour, r.under ? 3.2 : 4.8, dash);
    g.globalAlpha = 1;
  }
  g.setLineDash([]);
}

/** Stations as white roundels. */
function stations(g: Ctx, s: Indexed, px: (x: number) => number, pz: (z: number) => number, k: number, w: number, h: number) {
  for (const st of s.stations) {
    const x = px(st.x), y = pz(st.z);
    if (x < -10 * k || y < -10 * k || x > w + 10 * k || y > h + 10 * k) continue;
    g.beginPath();
    g.arc(x, y, (st.metro ? 6 : 5) * k, 0, Math.PI * 2);
    g.fillStyle = '#fff';
    g.fill();
    g.lineWidth = 2.5 * k;
    g.strokeStyle = st.metro ? '#1c1c1c' : '#5a4a3a';
    g.stroke();
    if (!st.metro) continue;
    g.fillStyle = '#1c1c1c';
    g.font = `bold ${8 * k}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('M', x, y + 0.5 * k);
  }
}
