/**
 * Paints the airport's planes. All airlines share one texture: a row of 2048 x 512 px each, laid out
 * as in scripts/planes/build-planes.ts: the body's left side (nose to the left), its right side
 * (nose to the right), the fin, then plain colours and the fan. The airlines are made up.
 */
export const LIVERIES = ['IndiVo', 'Air Vindia', 'Mistara', 'charter', 'Clue Dart Cargo'] as const;
const W = 2048, H = 512, SIDE_W = 1592, SIDE_H = 200, FIN = { x: 1608, y: 6, w: 432, h: 388 };

interface Paint {
  name: string;
  reg: string;
  /** Body, belly, engine and tip, name. */
  body: string;
  belly: string;
  main: string;
  accent: string;
  text: string;
  font: string;
  /** Window spacing and size, px; body px per metre along and around. */
  pitch: number;
  win: [number, number];
  px: [number, number];
  doors: number[];
  windows: [number, number];
  fin(g: CanvasRenderingContext2D, w: number, h: number): void;
  side(g: CanvasRenderingContext2D, x: (u: number) => number, dir: number): void;
}

/** A band along the body from one share of its length to another; `v` = px from the top at each end. */
function sweep(g: CanvasRenderingContext2D, x: (u: number) => number, color: string, pts: [number, number][], back: [number, number][]) {
  g.fillStyle = color;
  g.beginPath();
  pts.forEach(([u, v], i) => (i ? g.lineTo(x(u), v) : g.moveTo(x(u), v)));
  for (const [u, v] of back) g.lineTo(x(u), v);
  g.fill();
}

const PAINTS: Paint[] = [
  {
    name: 'IndiVo', reg: 'VT-IVK', body: '#f4f6fa', belly: '#1c2f8f', main: '#1c2f8f', accent: '#5fa8ff', text: '#1c2f8f', font: 'italic 800', pitch: 22.6, win: [10, 13], px: [42.3, 32], doors: [0.115, 0.86], windows: [0.145, 0.835],
    fin(g, w, h) {
      g.fillStyle = '#1c2f8f';
      g.fillRect(0, 0, w, h);
      for (const [k, c] of [[0, '#5fa8ff'], [1, '#ffffff']] as const) {
        g.fillStyle = c;
        g.beginPath();
        g.moveTo(w * (0.1 + k * 0.16), h);
        g.lineTo(w * (0.78 + k * 0.1), h * 0.16);
        g.lineTo(w * (0.85 + k * 0.1), h * 0.16);
        g.lineTo(w * (0.22 + k * 0.16), h);
        g.fill();
      }
    },
    side(g, x) {
      sweep(g, x, '#1c2f8f', [[0, 150], [0.3, 146], [0.62, 128], [0.82, 60], [0.9, 0]], [[1, 0], [1, 200], [0, 200]]);
      sweep(g, x, '#5fa8ff', [[0.3, 146], [0.62, 128], [0.82, 60], [0.9, 0]], [[0.885, 0], [0.81, 52], [0.61, 120], [0.3, 142]]);
    },
  },
  {
    name: 'AIR VINDIA', reg: 'VT-AVN', body: '#fbf6ee', belly: '#c8102e', main: '#c8102e', accent: '#f39a1e', text: '#c8102e', font: '800', pitch: 16, win: [7, 12], px: [25.3, 22], doors: [0.09, 0.27, 0.62, 0.87], windows: [0.115, 0.845],
    fin(g, w, h) {
      const k = g.createLinearGradient(0, h, w, 0);
      k.addColorStop(0, '#a30c24');
      k.addColorStop(1, '#e0341f');
      g.fillStyle = k;
      g.fillRect(0, 0, w, h);
      // A rising sun with rays.
      g.fillStyle = '#f7a823';
      const cx = w * 0.66, cy = h * 0.6;
      for (let i = 0; i < 12; i++) {
        const a = -Math.PI + (i / 11) * Math.PI;
        g.beginPath();
        g.moveTo(cx + Math.cos(a - 0.055) * 62, cy + Math.sin(a - 0.055) * 62);
        g.lineTo(cx + Math.cos(a) * 128, cy + Math.sin(a) * 128);
        g.lineTo(cx + Math.cos(a + 0.055) * 62, cy + Math.sin(a + 0.055) * 62);
        g.fill();
      }
      g.beginPath();
      g.arc(cx, cy, 48, Math.PI, 0);
      g.fill();
    },
    side(g, x) {
      sweep(g, x, '#c8102e', [[0, 158], [0.5, 150], [0.72, 128], [0.94, 0]], [[1, 0], [1, 200], [0, 200]]);
      sweep(g, x, '#f39a1e', [[0, 158], [0.5, 150], [0.72, 128], [0.94, 0]], [[0.92, 0], [0.71, 119], [0.5, 143], [0, 153]]);
    },
  },
  {
    name: 'MISTARA', reg: 'VT-MSR', body: '#f6f3ee', belly: '#e9e4dc', main: '#4b1d52', accent: '#c79a3b', text: '#4b1d52', font: '600', pitch: 22.6, win: [10, 13], px: [42.3, 32], doors: [0.115, 0.86], windows: [0.145, 0.835],
    fin(g, w, h) {
      g.fillStyle = '#4b1d52';
      g.fillRect(0, 0, w, h);
      // Three gold crescents.
      g.strokeStyle = '#d3a746';
      for (let i = 0; i < 3; i++) {
        g.lineWidth = 15 - i * 3;
        g.beginPath();
        g.arc(w * 0.42, h * 0.95, 130 + i * 58, -1.35, -0.38);
        g.stroke();
      }
    },
    side(g, x) {
      sweep(g, x, '#4b1d52', [[0.7, 200], [0.8, 96], [0.87, 0]], [[1, 0], [1, 200]]);
      sweep(g, x, '#c79a3b', [[0.68, 200], [0.79, 92], [0.857, 0]], [[0.87, 0], [0.8, 96], [0.7, 200]]);
    },
  },
  {
    name: '', reg: 'VT-CRW', body: '#f5f3ee', belly: '#f5f3ee', main: '#f5f3ee', accent: '#b8923a', text: '#1b2a41', font: '700', pitch: 74, win: [30, 26], px: [88, 60], doors: [0.235], windows: [0.29, 0.62],
    fin(g, w, h) {
      g.fillStyle = '#f5f3ee';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#1b2a41';
      g.beginPath();
      g.moveTo(w * 0.3, h);
      g.lineTo(w, h * 0.1);
      g.lineTo(w, h);
      g.fill();
    },
    side(g, x) {
      sweep(g, x, '#1b2a41', [[0, 132], [0.6, 128], [0.9, 60], [1, 30]], [[1, 60], [0.9, 92], [0.6, 143], [0, 140]]);
      sweep(g, x, '#b8923a', [[0, 146], [0.6, 149], [0.9, 98], [1, 66]], [[1, 72], [0.9, 104], [0.6, 154], [0, 150]]);
    },
  },
  {
    // A freighter: no windows.
    name: 'CLUE DART', reg: 'VT-CDC', body: '#f7f7f4', belly: '#12418f', main: '#12418f', accent: '#ffd21f', text: '#12418f', font: 'italic 800', pitch: 22.6, win: [0, 0], px: [42.3, 32], doors: [0.115, 0.2], windows: [1, 0],
    fin(g, w, h) {
      g.fillStyle = '#12418f';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#ffd21f';
      g.beginPath();
      g.moveTo(w * 0.2, h);
      g.lineTo(w * 0.95, h * 0.42);
      g.lineTo(w * 0.95, h * 0.62);
      g.lineTo(w * 0.52, h);
      g.fill();
    },
    side(g, x) {
      sweep(g, x, '#12418f', [[0.5, 200], [0.74, 120], [0.86, 0]], [[1, 0], [1, 200]]);
      sweep(g, x, '#ffd21f', [[0.46, 200], [0.72, 112], [0.842, 0]], [[0.86, 0], [0.74, 120], [0.5, 200]]);
    },
  },
];

/** The colours, and what glows at night (cabin windows), as two canvases with the same layout. */
export function paintLiveries(): { color: HTMLCanvasElement; glow: HTMLCanvasElement } {
  const mk = (w: number, h: number) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const color = mk(W, H * PAINTS.length), glow = mk(W / 2, (H / 2) * PAINTS.length);
  const g = color.getContext('2d')!, e = glow.getContext('2d')!;
  e.fillStyle = '#000';
  e.fillRect(0, 0, glow.width, glow.height);
  e.scale(0.5, 0.5);
  PAINTS.forEach((p, row) => {
    for (const c of [g, e]) {
      c.save();
      c.translate(0, row * H);
    }
    for (const right of [false, true]) {
      g.save();
      e.save();
      for (const c of [g, e]) {
        c.translate(0, right ? SIDE_H : 0);
        c.beginPath();
        c.rect(0, 0, SIDE_W + 8, SIDE_H);
        c.clip();
      }
      const dir = right ? -1 : 1, x = (u: number) => 4 + (right ? 1 - u : u) * SIDE_W;
      g.fillStyle = p.body;
      g.fillRect(0, 0, SIDE_W + 8, SIDE_H);
      p.side(g, x, dir);
      const [ax, ay] = p.px, wy = 92;
      // Panel joints and dirt, faintly.
      g.strokeStyle = 'rgba(40,45,55,0.10)';
      g.lineWidth = 1;
      for (let u = 0.06; u < 0.98; u += 0.052) {
        g.beginPath();
        g.moveTo(x(u), 0);
        g.lineTo(x(u), SIDE_H);
        g.stroke();
      }
      for (const v of [38, 118, 158]) {
        g.beginPath();
        g.moveTo(0, v);
        g.lineTo(SIDE_W, v);
        g.stroke();
      }
      // Cabin windows: a pale frame, dark glass; some lit at night.
      const near = (u: number) => p.doors.some((d) => Math.abs(d - u) * SIDE_W < ax * 0.75);
      for (let u = p.windows[0], i = 0; u < p.windows[1]; u += p.pitch / SIDE_W, i++) {
        if (near(u)) continue;
        const X = x(u);
        g.fillStyle = 'rgba(190,196,204,0.9)';
        round(g, X - p.win[0] / 2 - 1.5, wy - p.win[1] / 2 - 1.5, p.win[0] + 3, p.win[1] + 3, 4);
        g.fillStyle = '#1c232d';
        round(g, X - p.win[0] / 2, wy - p.win[1] / 2, p.win[0], p.win[1], 3.5);
        if ((i * 7919) % 11 > 2) {
          e.fillStyle = (i * 31) % 5 ? '#ffe2b0' : '#d9e6ff';
          round(e, X - p.win[0] / 2, wy - p.win[1] / 2, p.win[0], p.win[1], 3.5);
        }
      }
      // Doors.
      g.strokeStyle = 'rgba(60,66,78,0.75)';
      g.lineWidth = 2;
      for (const d of p.doors) {
        const w = ax * 0.95, h = ay * 1.9;
        g.strokeRect(x(d) - w / 2, 112 - h * 0.62, w, h);
        g.fillStyle = '#1c232d';
        round(g, x(d) - 3, 90, 6, 8, 2);
      }
      // Cockpit: two panes a side and the front one.
      const nose = ax * 1.55 / SIDE_W;
      for (const [a, b, t0, t1] of [[0.5, 0.92, 47, 70], [0.98, 1.36, 45, 71], [1.42, 1.72, 47, 71]]) {
        g.fillStyle = '#12171f';
        g.beginPath();
        g.moveTo(x(nose * a), t1 - 2);
        g.lineTo(x(nose * a + 0.0015), t0 + 5);
        g.lineTo(x(nose * b), t0);
        g.lineTo(x(nose * b), t1);
        g.fill();
      }
      // Name and registration, drawn wide or narrow so they look right once on the body.
      const write = (s: string, u: number, v: number, m: number, fill: string, font: string) => {
        g.save();
        g.translate(x(u), v);
        g.scale(ax / ay, 1);
        g.font = `${font} ${m * ay}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
        g.fillStyle = fill;
        g.textAlign = right ? 'right' : 'left';
        g.textBaseline = 'middle';
        g.fillText(s, 0, 0);
        g.restore();
      };
      if (p.name) write(p.name, 0.17, 58, 1.35, p.text, p.font);
      write(p.reg, p.name ? 0.765 : 0.68, p.name ? 116 : 104, p.name ? 0.62 : 0.34, p.name ? (p.name === 'IndiVo' ? '#ffffff' : p.text) : p.text, '700');
      g.restore();
      e.restore();
    }
    // Fin.
    g.save();
    g.translate(FIN.x - 8, FIN.y - 6);
    g.beginPath();
    g.rect(0, 0, FIN.w + 16, FIN.h + 6);
    g.clip();
    p.fin(g, FIN.w + 16, FIN.h + 6);
    g.restore();
    // Plain colours: body, engine, wing, bare metal, black, hub, strut, tip, exhaust, belly.
    [p.body, p.main, '#c3c7cc', '#d9dce0', '#17181a', '#9a9da1', '#b9bcc0', p.main, '#6d6862', p.belly].forEach((c, i) => {
      g.fillStyle = c;
      g.fillRect(i * 64, 400, 64, 112);
    });
    // The fan.
    g.save();
    g.translate(1080, 456);
    g.fillStyle = '#0c0d10';
    g.fillRect(-56, -56, 112, 112);
    for (let i = 0; i < 22; i++) {
      g.rotate((Math.PI * 2) / 22);
      const k = g.createLinearGradient(-6, 0, 7, 0);
      k.addColorStop(0, '#20242b');
      k.addColorStop(1, '#7b828d');
      g.fillStyle = k;
      g.beginPath();
      g.moveTo(-1.5, 10);
      g.quadraticCurveTo(-7, 32, -4, 52);
      g.lineTo(6, 51);
      g.quadraticCurveTo(1, 32, 2, 10);
      g.fill();
    }
    g.fillStyle = '#33373e';
    g.beginPath();
    g.arc(0, 0, 14, 0, 7);
    g.fill();
    g.strokeStyle = '#f2f2f2';
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(1, 0, 7, 0.4, 3.6);
    g.stroke();
    g.restore();
    g.restore();
    e.restore();
  });
  return { color, glow };
}

function round(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
}
