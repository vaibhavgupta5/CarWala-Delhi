/** Markers shared by the radar and the big map. Sizes are in px of the canvas they are drawn on. */

export interface TrainDot {
  x: number;
  z: number;
  dx: number;
  dz: number;
  colour: string;
  metro: boolean;
  underground: boolean;
}

export const ROUTE = '#b25cff';
const MONUMENT = '#e8b64c';

type G = CanvasRenderingContext2D;

export function arrow(g: G, x: number, y: number, angle: number, color: string, size: number) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.beginPath();
  g.moveTo(0, -size);
  g.lineTo(size * 0.72, size * 0.8);
  g.lineTo(0, size * 0.4);
  g.lineTo(-size * 0.72, size * 0.8);
  g.closePath();
  g.fillStyle = color;
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.7)';
  g.lineWidth = 1.5;
  g.stroke();
  g.restore();
}

/** A gold disc with a domed gateway between two minarets. */
export function monument(g: G, x: number, y: number, r: number) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = MONUMENT;
  g.fill();
  g.lineWidth = 1.5;
  g.strokeStyle = 'rgba(0,0,0,0.75)';
  g.stroke();
  const u = r / 8;
  g.fillStyle = '#3a2410';
  // Base and dome.
  g.fillRect(x - 4 * u, y + 0.5 * u, 8 * u, 3.5 * u);
  g.beginPath();
  g.arc(x, y + 0.5 * u, 3 * u, Math.PI, 0);
  g.fill();
  g.fillRect(x - 0.4 * u, y - 4.5 * u, 0.8 * u, 2.2 * u);
  // Minarets.
  g.fillRect(x - 5.6 * u, y - 3 * u, 1.3 * u, 7 * u);
  g.fillRect(x + 4.3 * u, y - 3 * u, 1.3 * u, 7 * u);
  // Arched doorway.
  g.fillStyle = MONUMENT;
  g.beginPath();
  g.arc(x, y + 2.2 * u, 1.2 * u, Math.PI, 0);
  g.rect(x - 1.2 * u, y + 2.2 * u, 2.4 * u, 1.8 * u);
  g.fill();
}

/** A coloured disc with a dark rim, and a glyph in it. */
export function disc(g: G, x: number, y: number, r: number, color: string, glyph = '') {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = 1.5;
  g.strokeStyle = 'rgba(0,0,0,0.75)';
  g.stroke();
  if (!glyph) return;
  g.fillStyle = '#111';
  g.font = `bold ${Math.round(r * 1.3)}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(glyph, x, y + 0.5);
}

/** A stunt ramp: a hazard-yellow wedge pointing the way it launches. */
export function ramp(g: G, x: number, y: number, yaw: number, w: number) {
  g.save();
  g.translate(x, y);
  // Launch direction (sin yaw, cos yaw) in image space (axes mirrored).
  g.rotate(Math.atan2(-Math.cos(yaw), -Math.sin(yaw)) + Math.PI / 2);
  g.beginPath();
  g.moveTo(0, -w * 1.2);
  g.lineTo(w, w * 0.8);
  g.lineTo(-w, w * 0.8);
  g.closePath();
  g.fillStyle = '#f2c200';
  g.strokeStyle = '#111';
  g.lineWidth = w * 0.35;
  g.stroke();
  g.fill();
  g.restore();
}

/** A train as a small capsule pointing along the track. */
export function train(g: G, x: number, y: number, t: TrainDot, w: number) {
  g.save();
  g.translate(x, y);
  // Image-space direction (x and z are mirrored on the map picture).
  g.rotate(Math.atan2(-t.dz, -t.dx));
  g.globalAlpha = t.underground ? 0.75 : 1;
  g.fillStyle = 'rgba(0,0,0,0.8)';
  g.beginPath();
  g.roundRect(-w * 2.2, -w * 0.9, w * 4.4, w * 1.8, w * 0.9);
  g.fill();
  g.fillStyle = t.metro ? t.colour : '#c23a2e';
  g.beginPath();
  g.roundRect(-w * 1.9, -w * 0.6, w * 3.8, w * 1.2, w * 0.6);
  g.fill();
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(w * 1.4, 0, w * 0.32, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/** A route line, in the canvas's current units (`w` wide, with `rim` round it): the parts of it within `near` of (x, z). */
export function routeLine(g: G, r: ArrayLike<number>, px: (x: number) => number, pz: (z: number) => number, w: number, rim: number, x: number, z: number, near: number) {
  g.beginPath();
  let on = false;
  for (let i = 2; i < r.length; i += 2) {
    const a = r[i - 2] - x, b = r[i - 1] - z, c = r[i] - x, d = r[i + 1] - z;
    if (Math.min(a, c) > near || Math.max(a, c) < -near || Math.min(b, d) > near || Math.max(b, d) < -near) {
      on = false;
      continue;
    }
    if (!on) g.moveTo(px(r[i - 2]), pz(r[i - 1]));
    g.lineTo(px(r[i]), pz(r[i + 1]));
    on = true;
  }
  g.lineCap = g.lineJoin = 'round';
  g.strokeStyle = 'rgba(0,0,0,0.5)';
  g.lineWidth = w + rim;
  g.stroke();
  g.strokeStyle = ROUTE;
  g.lineWidth = w;
  g.stroke();
}
