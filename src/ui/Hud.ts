import { S } from '../sim/SimBridge';
import { keyName } from './dom';

const LIGHTS = ['tc', 'abs', 'esc'] as const;

/** Speed, gear, rev bar, assist lights and short notices. Touches the DOM only on change. */
export class Hud {
  private speedEl: HTMLSpanElement;
  private gearEl: HTMLSpanElement;
  private revEl: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private lights: Record<'tc' | 'abs' | 'esc', HTMLSpanElement>;
  private toastTimer = 0;
  private nitroEl!: HTMLDivElement;
  private nitroFill!: HTMLDivElement;
  private clockEl!: HTMLDivElement;
  private lastNitro = -1;
  private lastNitroOn = false;
  private lastClock = '';
  private last = { speed: -1, gear: -99, rev: -1, manual: -1, tc: -1, abs: -1, esc: -1 };
  private gearbox: HTMLDivElement;
  private modeEl: HTMLSpanElement;
  /** Clicked gear buttons: +1 up, -1 down. */
  onShift: (dir: 1 | -1) => void = () => {};
  onToggleManual: () => void = () => {};
  onMap: () => void = () => {};
  onGarage: () => void = () => {};
  onControls: () => void = () => {};
  onMenu: () => void = () => {};
  private keyCaps = ['E', 'G', 'Q', 'Tab', 'V'];
  private padShown = false;

  constructor(private redline = 7000) {
    const hud = document.createElement('div');
    hud.className = 'hud';
    hud.innerHTML =
      '<div class="lights"><span data-l="tc">TC</span><span data-l="abs">ABS</span><span data-l="esc">ESC</span></div>' +
      '<div class="rev"><div class="rev-fill"></div></div>' +
      '<div class="readout"><span class="speed">0</span><span class="unit">km/h</span><span class="gear">1</span></div>' +
      '<div class="nitro hidden"><div class="nitro-fill"></div><span>N₂O</span></div>';
    this.speedEl = hud.querySelector('.speed')!;
    this.gearEl = hud.querySelector('.gear')!;
    this.revEl = hud.querySelector('.rev-fill')!;
    this.lights = {
      tc: hud.querySelector('[data-l="tc"]')!,
      abs: hud.querySelector('[data-l="abs"]')!,
      esc: hud.querySelector('[data-l="esc"]')!,
    };


    this.nitroEl = hud.querySelector('.nitro')!;
    this.nitroFill = hud.querySelector('.nitro-fill')!;
    // Above the minimap: where you are, then the time and weather.
    this.clockEl = document.createElement('div');
    this.clockEl.className = 'clock';
    this.clockEl.innerHTML = '<div class="clk-place"></div><div class="clk-meta"><span class="clk-time"></span><span class="clk-wx"></span></div>';
    document.body.append(this.clockEl);

    // Gear controls on the right, above the speedometer: clickable, and labelled
    // with the current key bindings (see setGearKeys).
    this.gearbox = document.createElement('div');
    this.gearbox.className = 'gearbox';
    this.gearbox.innerHTML =
      '<button data-g="up" title="Gear up"><b>▲</b><span>Gear up</span><kbd>E</kbd></button>' +
      '<button data-g="mode" title="Manual / automatic gearbox"><b class="gb-mode">AUTO</b><span>Gearbox</span><kbd>G</kbd></button>' +
      '<button data-g="down" title="Gear down"><b>▼</b><span>Gear down</span><kbd>Q</kbd></button>' +
      '<button data-g="map" title="Map and fast travel"><b>⌖</b><span>Map</span><kbd>Tab</kbd></button>' +
      '<button data-g="garage" title="Garage: cars, upgrades, paint, repair"><b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11 12 4l9 7v9h-4v-7H7v7H3z" fill="currentColor"/><path d="M8 15h8v2H8zm0 3h8v2H8z" fill="currentColor"/></svg></b><span>Garage</span><kbd>V</kbd></button>' +
      '<button data-g="controls" title="Show the controls"><b>?</b><span>Controls</span><kbd>F1</kbd></button>' +
      '<button data-g="menu" title="Pause: events, settings, save"><b>☰</b><span>Menu</span><kbd>Esc</kbd></button>';
    this.modeEl = this.gearbox.querySelector('.gb-mode')!;
    this.gearbox.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      b.blur(); // keep keyboard focus on the game
      if (b.dataset.g === 'up') this.onShift(1);
      else if (b.dataset.g === 'down') this.onShift(-1);
      else if (b.dataset.g === 'map') this.onMap();
      else if (b.dataset.g === 'garage') this.onGarage();
      else if (b.dataset.g === 'controls') this.onControls();
      else if (b.dataset.g === 'menu') this.onMenu();
      else this.onToggleManual();
    });
    document.body.append(this.gearbox);

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast';
    document.body.append(hud, this.toastEl);
  }

  /** Shows the bound keys on the gear buttons (first binding of each). */
  setGearKeys(up: string[], down: string[], mode: string[], map: string[] = [], garage: string[] = [], help: string[] = [], menu: string[] = []) {
    const name = (c: string[]) => (c[0] ? keyName(c[0]) : '–');
    // Button order: up, mode, down, map, garage, controls, menu.
    this.keyCaps = [name(up), name(mode), name(down), name(map), name(garage), name(help), name(menu)];
    this.showCaps();
  }

  /** Controller in use: the buttons show its layout (RB, D-pad down, LB, View) instead of keys. */
  setPad(pad: boolean) {
    if (pad === this.padShown) return;
    this.padShown = pad;
    this.showCaps();
  }

  private showCaps() {
    const caps = this.padShown ? ['RB', '▼', 'LB', '⧉', '◀', '–', '☰'] : this.keyCaps;
    const titles = this.padShown ? ['RB', 'D-pad down', 'LB', 'View button', 'D-pad left', '', 'Menu button'] : [];
    this.gearbox.querySelectorAll('kbd').forEach((k, i) => {
      k.textContent = caps[i];
      k.title = titles[i] ?? '';
    });
    this.gearbox.classList.toggle('pad', this.padShown);
  }

  /** Small map-data credit (OpenStreetMap's ODbL requires it to be visible). */
  setAttribution(text: string) {
    const el = document.querySelector('.attribution') ?? document.body.appendChild(Object.assign(document.createElement('div'), { className: 'attribution' }));
    el.textContent = text;
  }

  setRedline(rpm: number) {
    this.redline = rpm;
  }

  setNitro(amount: number, capacity: number, active: boolean) {
    const v = capacity > 0 ? Math.round((amount / capacity) * 50) : -1;
    // Only touch the DOM when the bar's level or state changes (this runs every frame).
    if (v === this.lastNitro && active === this.lastNitroOn) return;
    this.lastNitro = v;
    this.lastNitroOn = active;
    this.nitroEl.classList.toggle('hidden', capacity <= 0);
    this.nitroEl.classList.toggle('on', active);
    this.nitroFill.style.transform = `scaleX(${Math.max(0, v) / 50})`;
  }

  setClock(time: string, weather: string, place = '') {
    const t = `${place}|${time}|${weather}`;
    if (t === this.lastClock) return;
    this.lastClock = t;
    const [p, tm, wx] = this.clockEl.querySelectorAll<HTMLElement>('.clk-place, .clk-time, .clk-wx');
    p.textContent = place;
    p.title = place;
    tm.textContent = time;
    wx.textContent = weather;
  }

  /** A short notice at the top; `seconds` keeps it up longer (a later toast replaces it). */
  toast(text: string, seconds = 1.6) {
    this.toastEl.textContent = text;
    this.toastEl.classList.toggle('show', seconds > 0);
    this.toastTimer = seconds;
  }

  update(state: Float32Array, dt: number) {
    const last = this.last;
    const speed = Math.round(Math.abs(state[S.speed]) * 3.6);
    if (speed !== last.speed) {
      this.speedEl.textContent = String(speed);
      last.speed = speed;
    }
    const gear = state[S.shifting] > 0.5 ? 0 : state[S.gear];
    const manual = state[S.manual];
    if (gear !== last.gear || manual !== last.manual) {
      this.gearEl.textContent = (gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear)) + (manual > 0.5 ? 'M' : '');
      last.gear = gear;
      if (manual !== last.manual) {
        this.modeEl.textContent = manual > 0.5 ? 'MAN' : 'AUTO';
        this.gearbox.classList.toggle('manual', manual > 0.5);
      }
      last.manual = manual;
    }
    const rev = Math.round(Math.min(state[S.rpm] / this.redline, 1) * 100);
    if (rev !== last.rev) {
      this.revEl.style.transform = `scaleX(${rev / 100})`;
      this.revEl.classList.toggle('hot', rev > 90);
      last.rev = rev;
    }
    for (const k of LIGHTS) {
      const on = state[S[k]] > 0.5 ? 1 : 0;
      if (on !== last[k]) {
        this.lights[k].classList.toggle('on', on === 1);
        last[k] = on;
      }
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
    }
  }
}
