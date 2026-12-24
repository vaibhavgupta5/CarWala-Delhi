import type { FrameTimings } from '../core/FixedLoop';

const HISTORY = 180;
const BUDGET_MS = 1000 / 60;

/**
 * Frame-time graph plus a stats readout. The text updates 4× per second
 * (DOM writes are expensive); the graph redraws every frame on a canvas.
 */
export class PerfOverlay {
  readonly el: HTMLDivElement;
  private text: HTMLPreElement;
  private ctx: CanvasRenderingContext2D;
  private frames = new Float32Array(HISTORY);
  private sims = new Float32Array(HISTORY);
  private head = 0;
  private acc = { n: 0, frame: 0, frameMax: 0, sim: 0, render: 0, steps: 0, t: 0 };
  visible = true;

  constructor(private backend: string) {
    this.el = document.createElement('div');
    this.el.className = 'perf';
    const canvas = document.createElement('canvas');
    canvas.width = HISTORY;
    canvas.height = 50;
    this.ctx = canvas.getContext('2d')!;
    this.text = document.createElement('pre');
    this.el.append(canvas, this.text);
    document.body.append(this.el);
  }

  toggle() {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? '' : 'none';
  }

  record(t: FrameTimings, info: { drawCalls: number; triangles: number; width: number; height: number; extra?: string }) {
    this.frames[this.head] = t.frameMs;
    this.sims[this.head] = t.simMs;
    this.head = (this.head + 1) % HISTORY;
    const a = this.acc;
    a.n++;
    a.frame += t.frameMs;
    a.frameMax = Math.max(a.frameMax, t.frameMs);
    a.sim += t.simMs;
    a.render += t.renderMs;
    a.steps += t.steps;
    a.t += t.frameMs;
    if (!this.visible) return;
    this.drawGraph();
    if (a.t < 250) return;

    const mem = (performance as { memory?: { usedJSHeapSize: number } }).memory;
    this.text.textContent =
      `${(1000 / (a.frame / a.n)).toFixed(0)} fps  ${this.backend}\n` +
      `frame  ${(a.frame / a.n).toFixed(2)} ms (max ${a.frameMax.toFixed(1)})\n` +
      `sim    ${(a.sim / a.n).toFixed(2)} ms  ${(a.steps / a.n).toFixed(2)} steps/frame\n` +
      `render ${(a.render / a.n).toFixed(2)} ms (CPU)\n` +
      `draws  ${info.drawCalls}  tris ${(info.triangles / 1000).toFixed(1)}k\n` +
      `res    ${info.width}×${info.height}` +
      (mem ? `\nheap   ${(mem.usedJSHeapSize / 1048576).toFixed(1)} MB` : '') +
      (info.extra ? `\n${info.extra}` : '');
    a.n = a.frame = a.frameMax = a.sim = a.render = a.steps = a.t = 0;
  }

  private drawGraph() {
    const g = this.ctx;
    const h = 50;
    const scale = h / (BUDGET_MS * 2); // graph tops out at 33 ms
    g.clearRect(0, 0, HISTORY, h);
    for (let i = 0; i < HISTORY; i++) {
      const idx = (this.head + i) % HISTORY;
      const f = this.frames[idx];
      g.fillStyle = f > BUDGET_MS * 1.25 ? '#ff5a4f' : '#5fd28a';
      const fh = Math.min(f * scale, h);
      g.fillRect(i, h - fh, 1, fh);
      g.fillStyle = '#ffd75a';
      const sh = Math.min(this.sims[idx] * scale, h);
      g.fillRect(i, h - sh, 1, sh);
    }
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.fillRect(0, h - BUDGET_MS * scale, HISTORY, 1);
  }
}
