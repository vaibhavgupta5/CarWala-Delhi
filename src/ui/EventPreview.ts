import type { RoadGraph } from '../world/delhi/RoadGraph';
import type { EventDef } from '../game/events';
import { legRoute } from '../game/RaceBots';

/**
 * Route previews for the events screen: the event's route drawn as a bright line (SVG, in the
 * menu's theme colour) over a faint street map of the map around it (canvas, drawn once and cached).
 * North is up, as on the big map (world x grows west, z north).
 */

const PAD = 0.12;

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

const routes = new Map<string, number[]>();
const streets = new Map<string, HTMLCanvasElement>();
let edgeBoxes: { graph: RoadGraph; box: Float32Array } | null = null;

/** The event's route as x, z pairs: real roads through every checkpoint on the driven map, else straight between them. */
export function routeOf(e: EventDef, graph: RoadGraph | null): number[] {
  const key = `${e.id}:${graph ? 'g' : 'c'}`;
  const hit = routes.get(key);
  if (hit) return hit;
  const pts: number[] = [];
  if (e.kind === 'rush') {
    for (const c of e.checkpoints) pts.push(c.x, c.z);
  } else {
    const stops = [e.start, ...e.checkpoints];
    pts.push(e.start.x, e.start.z);
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1], b = stops[i];
      const leg = graph ? legRoute(graph, a, b) : null;
      if (leg && leg.length >= 4) for (let j = 2; j < leg.length; j += 2) pts.push(leg[j], leg[j + 1]);
      else pts.push(b.x, b.z);
    }
  }
  routes.set(key, pts);
  return pts;
}

/** A box around the route with a margin, widened to the preview's aspect ratio. */
function boxFor(e: EventDef, pts: number[], aspect: number): Box {
  let x0 = e.start.x, x1 = e.start.x, z0 = e.start.z, z1 = e.start.z;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]);
    x1 = Math.max(x1, pts[i]);
    z0 = Math.min(z0, pts[i + 1]);
    z1 = Math.max(z1, pts[i + 1]);
  }
  let w = Math.max(200, x1 - x0), h = Math.max(200, z1 - z0);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  w *= 1 + PAD * 2;
  h *= 1 + PAD * 2;
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  return { x0: cx - w / 2, x1: cx + w / 2, z0: cz - h / 2, z1: cz + h / 2 };
}

/** World to preview pixels (north up: x grows to the left, z upwards). */
const sx = (b: Box, W: number, x: number) => ((b.x1 - x) / (b.x1 - b.x0)) * W;
const sy = (b: Box, H: number, z: number) => ((b.z1 - z) / (b.z1 - b.z0)) * H;

function boxesOf(graph: RoadGraph) {
  if (edgeBoxes?.graph === graph) return edgeBoxes.box;
  const box = new Float32Array(graph.edges.length * 4);
  graph.edges.forEach((e, i) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let k = 0; k < e.xs.length; k++) {
      a = Math.min(a, e.xs[k]);
      b = Math.min(b, e.zs[k]);
      c = Math.max(c, e.xs[k]);
      d = Math.max(d, e.zs[k]);
    }
    box.set([a, b, c, d], i * 4);
  });
  edgeBoxes = { graph, box };
  return box;
}

/** The streets (and parks, water) under a preview, drawn once per event and size while it is among the latest. */
function streetCanvas(graph: RoadGraph, key: string, b: Box, W: number, H: number) {
  const hit = streets.get(key);
  if (hit) return hit;
  // Only the latest are kept: with over 80 events they would come to 55 MB.
  if (streets.size >= 24) streets.delete(streets.keys().next().value!);
  const dpr = 2;
  const c = document.createElement('canvas');
  c.width = W * dpr;
  c.height = H * dpr;
  const g = c.getContext('2d')!;
  g.scale(dpr, dpr);
  g.lineCap = g.lineJoin = 'round';
  // Parks and water first.
  for (const a of graph.areas) {
    let inside = false;
    for (let i = 0; i < a.pts.length && !inside; i += 2) inside = a.pts[i] > b.x0 && a.pts[i] < b.x1 && a.pts[i + 1] > b.z0 && a.pts[i + 1] < b.z1;
    if (!inside) continue;
    g.fillStyle = a.k === 'water' ? 'rgba(70,150,230,0.22)' : 'rgba(90,190,110,0.13)';
    g.beginPath();
    for (let i = 0; i < a.pts.length; i += 2) g[i ? 'lineTo' : 'moveTo'](sx(b, W, a.pts[i]), sy(b, H, a.pts[i + 1]));
    g.fill();
  }
  const box = boxesOf(graph);
  const k = W / (b.x1 - b.x0);
  for (const pass of [0, 1, 2, 3]) {
    g.beginPath();
    graph.edges.forEach((e, i) => {
      const r = e.cls === 'footway' || e.pedestrian ? 0 : Math.min(3, Math.max(1, e.rank));
      if (r !== pass) return;
      if (box[i * 4 + 2] < b.x0 || box[i * 4] > b.x1 || box[i * 4 + 3] < b.z0 || box[i * 4 + 1] > b.z1) return;
      for (let j = 0; j < e.xs.length; j++) g[j ? 'lineTo' : 'moveTo'](sx(b, W, e.xs[j]), sy(b, H, e.zs[j]));
    });
    g.strokeStyle = pass === 0 ? 'rgba(255,255,255,0.06)' : `rgba(255,255,255,${0.1 + pass * 0.05})`;
    g.lineWidth = Math.max(0.6, Math.min(4, (pass === 0 ? 1.5 : 3 + pass * 2.5) * k));
    g.stroke();
  }
  streets.set(key, c);
  return c;
}

/**
 * A preview element: street map (when the map is loaded) and the route on top, with the start
 * flag, finish chequer and checkpoints. `size`: 'card' or 'big' (the detail pane).
 */
export function eventPreview(e: EventDef, graph: RoadGraph | null, size: 'card' | 'big'): HTMLElement {
  const W = size === 'big' ? 420 : 280, H = size === 'big' ? 236 : 150;
  const pts = routeOf(e, graph);
  const b = boxFor(e, pts, W / H);
  const wrap = document.createElement('div');
  wrap.className = `ev-preview ${size}`;
  if (graph) {
    const src = streetCanvas(graph, `${e.id}:${size}`, b, W, H);
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    c.getContext('2d')!.drawImage(src, 0, 0);
    wrap.append(c);
  } else wrap.classList.add('no-map');
  const P = (x: number, z: number) => `${sx(b, W, x).toFixed(1)},${sy(b, H, z).toFixed(1)}`;
  const parts: string[] = [];
  const closed = e.kind === 'circuit';
  if (e.kind === 'rush') {
    // Scattered checkpoints round the start: dots, no line.
    for (let i = 0; i < pts.length; i += 2) {
      const [x, y] = P(pts[i], pts[i + 1]).split(',');
      parts.push(`<circle class="cp" cx="${x}" cy="${y}" r="${size === 'big' ? 6 : 4.5}"/>`);
    }
  } else {
    const line = [];
    for (let i = 0; i < pts.length; i += 2) line.push(P(pts[i], pts[i + 1]));
    const d = `M${line.join('L')}${closed ? 'Z' : ''}`;
    parts.push(`<path class="halo" d="${d}"/><path class="route" d="${d}" pathLength="100"/>`);
    // Checkpoints (not the finish).
    if (size === 'big') {
      e.checkpoints.slice(0, closed ? -1 : -1).forEach((c) => {
        const [x, y] = P(c.x, c.z).split(',');
        parts.push(`<circle class="cp small" cx="${x}" cy="${y}" r="3"/>`);
      });
    }
    if (!closed) {
      const f = e.checkpoints[e.checkpoints.length - 1];
      const [x, y] = P(f.x, f.z).split(',');
      parts.push(`<g class="finish" transform="translate(${x} ${y})"><rect x="-6" y="-6" width="12" height="12"/><path d="M-6-6h6v6h-6zM0 0h6v6H0z"/></g>`);
    }
  }
  // Start: a flag pointing the way.
  {
    const [x, y] = P(e.start.x, e.start.z).split(',').map(Number);
    const a = (Math.atan2(-Math.cos(e.start.yaw), -Math.sin(e.start.yaw)) * 180) / Math.PI;
    parts.push(`<g class="start" transform="translate(${x} ${y})"><circle r="7"/><path transform="rotate(${a.toFixed(0)})" d="M-3-4L5 0L-3 4Z"/></g>`);
  }
  // Scale bar: 500 m (or 250 on short routes).
  const m = (b.x1 - b.x0) > 1600 ? 500 : 250;
  const px = (m / (b.x1 - b.x0)) * W;
  parts.push(`<g class="scale" transform="translate(${W - px - 10} ${H - 10})"><path d="M0-4V0H${px.toFixed(1)}V-4"/><text x="${(px / 2).toFixed(1)}" y="-6">${m} m</text></g>`);
  wrap.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${parts.join('')}</svg>`);
  return wrap;
}
