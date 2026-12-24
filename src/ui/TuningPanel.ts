import GUI from 'lil-gui';
import { PRESETS, S, W, type SimBridge } from '../sim/SimBridge';

const STORAGE_KEY = 'carwala.tuning.v1';

/**
 * Live tuning panel (T). Built from the parameter list the Rust sim exports,
 * so every tunable shows up without touching this file. Values persist in
 * localStorage and can be copied as JSON. Includes a per-wheel telemetry view.
 */
export class TuningPanel {
  private gui: GUI;
  private values: Record<string, number | boolean | string> = {};
  private telemetry: Telemetry;
  private state = { preset: PRESETS[0] as string };
  visible = false;

  constructor(private sim: SimBridge, private persist = true) {
    this.gui = new GUI({ title: 'Car tuning (T)', width: 320 });
    this.gui.domElement.classList.add('tuning');
    this.telemetry = new Telemetry();
    this.restore();

    this.gui
      .add(this.state, 'preset', PRESETS as unknown as string[])
      .name('Preset')
      .onChange((name: string) => this.applyPreset(PRESETS.indexOf(name as (typeof PRESETS)[number])));
    this.gui.add({ copy: () => this.copyJson() }, 'copy').name('Copy tuning as JSON');
    this.gui.add({ reset: () => this.resetAll() }, 'reset').name('Reset to defaults');

    const folders = new Map<string, GUI>();
    for (const p of sim.params) {
      let folder = folders.get(p.group);
      if (!folder) {
        folder = this.gui.addFolder(p.group);
        if (p.group !== 'Assists' && p.group !== 'Tires') folder.close();
        folders.set(p.group, folder);
      }
      const v = sim.getParam(p.index);
      if (p.kind === 'bool') {
        this.values[p.key] = v >= 0.5;
        folder.add(this.values, p.key).name(p.label).onChange((b: boolean) => this.set(p.index, b ? 1 : 0));
      } else if (Array.isArray(p.kind)) {
        const options = p.kind;
        this.values[p.key] = options[Math.round(v)];
        folder.add(this.values, p.key, options).name(p.label).onChange((o: string) => this.set(p.index, options.indexOf(o)));
      } else {
        this.values[p.key] = v;
        folder.add(this.values, p.key, p.min, p.max, p.step).name(p.label).onChange((x: number) => this.set(p.index, x));
      }
    }
    this.setVisible(false);
  }

  toggle() {
    this.setVisible(!this.visible);
  }

  private setVisible(v: boolean) {
    this.visible = v;
    this.gui.show(v);
    this.telemetry.el.style.display = v ? '' : 'none';
  }

  /** Cycle presets from the keyboard (P). Returns the new preset name. */
  nextPreset(): string {
    const i = (PRESETS.indexOf(this.state.preset as (typeof PRESETS)[number]) + 1) % PRESETS.length;
    this.applyPreset(i);
    return PRESETS[i];
  }

  /** Flip one parameter from the keyboard (e.g. G = manual gearbox). */
  toggleParam(key: string): boolean {
    const i = this.sim.paramIndex(key);
    const on = this.sim.getParam(i) < 0.5;
    this.set(i, on ? 1 : 0);
    this.refresh();
    return on;
  }

  update(state: Float32Array) {
    if (this.visible) this.telemetry.draw(state);
  }

  private set(index: number, value: number) {
    this.sim.setParam(index, value);
    this.save();
  }

  private applyPreset(id: number) {
    this.state.preset = PRESETS[id];
    this.sim.applyPreset(id);
    this.refresh();
    this.save();
  }

  /** Pull current values from the sim into the controls. */
  private refresh() {
    for (const p of this.sim.params) {
      const v = this.sim.getParam(p.index);
      this.values[p.key] = p.kind === 'bool' ? v >= 0.5 : Array.isArray(p.kind) ? p.kind[Math.round(v)] : v;
    }
    this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
  }

  private snapshot(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const p of this.sim.params) out[p.key] = +this.sim.getParam(p.index).toFixed(4);
    return out;
  }

  private save() {
    if (!this.persist) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ preset: this.state.preset, params: this.snapshot() }));
  }

  private restore() {
    if (!this.persist) return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as { preset?: string; params?: Record<string, number> };
      if (saved.preset && PRESETS.includes(saved.preset as (typeof PRESETS)[number])) this.state.preset = saved.preset;
      for (const [key, v] of Object.entries(saved.params ?? {})) {
        const i = this.sim.paramIndex(key);
        if (i >= 0 && Number.isFinite(v)) this.sim.setParam(i, v);
      }
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  private resetAll() {
    localStorage.removeItem(STORAGE_KEY);
    location.reload();
  }

  private async copyJson() {
    const text = JSON.stringify(this.snapshot(), null, 2);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      console.log(text);
    }
  }
}

/**
 * Per-wheel telemetry: bar = vertical load, colour = how close the tire is
 * to its limit (green under, yellow at the peak, red sliding), plus slip
 * ratio / slip angle, body slip and which assists are intervening.
 */
class Telemetry {
  readonly el: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;

  constructor() {
    this.el = document.createElement('canvas');
    this.el.className = 'telemetry';
    this.el.width = 360;
    this.el.height = 220;
    this.g = this.el.getContext('2d')!;
    document.body.append(this.el);
  }

  draw(s: Float32Array) {
    const g = this.g;
    g.clearRect(0, 0, 360, 220);
    g.fillStyle = 'rgba(10,10,12,0.72)';
    g.fillRect(0, 0, 360, 220);
    g.font = '11px ui-monospace, Menlo, monospace';
    const names = ['FL', 'FR', 'RL', 'RR'];
    // Car seen from above: FL top-left (left of the car is screen-left).
    const pos = [[30, 18], [190, 18], [30, 112], [190, 112]];
    for (let i = 0; i < 4; i++) {
      const b = S.wheels + i * S.wheelStride;
      const [x, y] = pos[i];
      const contact = s[b + W.contact] > 0.5;
      const load = s[b + W.load];
      const slip = s[b + W.slipNorm];
      const h = Math.min(load / 9000, 1) * 76;
      g.fillStyle = '#2a2b30';
      g.fillRect(x, y, 26, 76);
      g.fillStyle = !contact ? '#555' : slip < 0.8 ? '#5fd28a' : slip < 1.15 ? '#f5c542' : '#ff5a4f';
      g.fillRect(x, y + 76 - h, 26, h);
      g.fillStyle = '#f2efe8';
      g.fillText(`${names[i]} ${contact ? (load / 1000).toFixed(1) + 'kN' : 'air'}`, x + 34, y + 12);
      g.fillText(`κ ${s[b + W.slipRatio].toFixed(2)}`, x + 34, y + 28);
      g.fillText(`α ${((s[b + W.slipAngle] * 180) / Math.PI).toFixed(1)}°`, x + 34, y + 44);
      g.fillText(`ω ${s[b + W.omega].toFixed(0)}`, x + 34, y + 60);
      g.fillText(`slip ${slip.toFixed(2)}`, x + 34, y + 76);
    }
    const flag = (on: number, label: string, x: number) => {
      g.fillStyle = on > 0.5 ? '#f5c542' : '#444';
      g.fillText(label, x, 208);
    };
    g.fillStyle = '#f2efe8';
    g.fillText(`β ${((s[S.bodySlip] * 180) / Math.PI).toFixed(1)}°  yaw ${s[S.yawRate].toFixed(2)}`, 30, 208);
    flag(s[S.tc], 'TC', 220);
    flag(s[S.abs], 'ABS', 250);
    flag(s[S.esc], 'ESC', 288);
    flag(s[S.manual], 'MAN', 326);
  }
}
