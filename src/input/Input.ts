import { keyName } from './keyName';

/** Held controls (analogue or digital). */
export const CONTROLS = ['throttle', 'brake', 'left', 'right', 'handbrake', 'horn', 'nitro', 'lookBack'] as const;
export type Control = (typeof CONTROLS)[number];

/** Edge-triggered actions (true only on the frame they're pressed). */
export const ACTIONS = [
  'reset', 'camera', 'perf', 'help', 'tuning', 'preset', 'shiftUp', 'shiftDown', 'toggleManual', 'mute', 'nextSpawn',
  'map', 'garage', 'pause', 'interact', 'weather', 'time',
] as const;
export type Action = (typeof ACTIONS)[number];
export type Actions = Record<Action, boolean>;

export const DEFAULT_KEYS: Record<Control | Action, string[]> = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
  horn: ['KeyH'],
  nitro: ['ShiftLeft', 'ShiftRight'],
  lookBack: ['KeyB'],
  reset: ['KeyR'],
  camera: ['KeyC'],
  perf: ['F3', 'Backquote'],
  help: ['F1'],
  tuning: ['KeyT'],
  preset: ['KeyP'],
  shiftUp: ['KeyE'],
  shiftDown: ['KeyQ'],
  toggleManual: ['KeyG'],
  mute: ['KeyM'],
  nextSpawn: ['KeyN'],
  map: ['Tab'],
  garage: ['KeyV'],
  pause: ['Escape'],
  interact: ['Enter', 'KeyF'],
  weather: ['F6'],
  time: ['F7'],
};

export const BINDING_LABELS: Partial<Record<Control | Action, string>> = {
  throttle: 'Accelerate', brake: 'Brake / reverse', left: 'Steer left', right: 'Steer right', handbrake: 'Handbrake', horn: 'Horn',
  nitro: 'Nitro', lookBack: 'Look back', reset: 'Reset car', camera: 'Change camera', shiftUp: 'Gear up', shiftDown: 'Gear down',
  toggleManual: 'Manual / auto gearbox', mute: 'Mute', map: 'Map', garage: 'Garage', pause: 'Pause menu', interact: 'Start event / ride the metro',
  preset: 'Handling (arcade / simulation / drift)', help: 'Show the controls', perf: 'Show frame rate',
};

/** Gamepad (standard mapping) buttons for actions. */
const PAD_ACTIONS: Partial<Record<Action, number>> = {
  reset: 3, // Y
  camera: 2, // X
  shiftUp: 5, // RB
  shiftDown: 4, // LB
  map: 8, // Back / View
  pause: 9, // Start / Menu
  interact: 12, // D-pad up
  toggleManual: 13, // D-pad down
  garage: 14, // D-pad left
};

const PAD_NAMES: Partial<Record<Control | Action, string>> = { reset: 'Y', camera: 'X', map: 'View', pause: 'Menu', interact: '▲', garage: '◀', handbrake: 'A', nitro: 'B' };

type PadButton = { pressed: boolean; value: number };
/** Trigger axes that have been seen at rest (-1): only then is (a + 1) / 2 a trustworthy trigger value. */
const trigRest = new Set<string>();

/**
 * The first connected controller, as standard-mapping buttons and axes.
 * Controllers the browser doesn't know (mapping "") come through as raw
 * HID/evdev order; generic DirectInput-style pads (GameSir, many cheap
 * USB/2.4 GHz pads) use buttons A, B, C, X, Y, Z, LB, RB, LT, RT, Select,
 * Start, Home, L3, R3 and axes LX, LY, RX, RY, RT, LT, hat X, hat Y, so they
 * are remapped to the standard layout here.
 */
export function readPad(): { buttons: PadButton[]; axes: readonly number[] } | null {
  let pad: Gamepad | null = null;
  for (const p of navigator.getGamepads?.() ?? []) if (p?.connected) { pad = p; break; }
  if (!pad) return null;
  if (pad.mapping === 'standard') return { buttons: pad.buttons as unknown as PadButton[], axes: pad.axes };
  const rb = pad.buttons, ax = pad.axes;
  const btn = (i: number): PadButton => ({ pressed: !!rb[i]?.pressed, value: rb[i]?.value ?? 0 });
  const press = (v: boolean): PadButton => ({ pressed: v, value: v ? 1 : 0 });
  if (rb.length >= 15 && ax.length >= 6) {
    // Analogue triggers on axes 4 (RT) and 5 (LT), resting at -1; digital copies on buttons 9 / 8.
    const trig = (ai: number, bi: number): PadButton => {
      const k = pad!.index + ':' + ai;
      if ((ax[ai] ?? 0) < -0.9) trigRest.add(k);
      const v = Math.max(rb[bi]?.value ?? 0, trigRest.has(k) ? ((ax[ai] ?? -1) + 1) / 2 : 0);
      return { pressed: v > 0.5, value: v };
    };
    const hx = ax[6] ?? 0, hy = ax[7] ?? 0;
    return {
      buttons: [
        btn(0), btn(1), btn(3), btn(4), btn(6), btn(7), trig(5, 8), trig(4, 9), btn(10), btn(11), btn(13), btn(14),
        press(hy < -0.5), press(hy > 0.5), press(hx < -0.5), press(hx > 0.5), btn(12),
      ],
      axes: [ax[0] ?? 0, ax[1] ?? 0, ax[2] ?? 0, ax[3] ?? 0],
    };
  }
  // Smaller unknown pads: assume the common order (face buttons 0-3, shoulders 4-5, triggers 6-7, select/start 8-9).
  return { buttons: Array.from({ length: Math.max(17, rb.length) }, (_, i) => btn(i)), axes: ax };
}

function leavesOnEsc(t: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) {
  if (t instanceof HTMLSelectElement) {
    try {
      return !t.matches(':open');
    } catch {
      return true; // a browser without :open
    }
  }
  return ['checkbox', 'range', 'color', 'button', 'file'].includes(t.type);
}

/**
 * Keyboard, gamepad and touch input, reduced to driver controls. Keys are
 * remappable; keyboard steering is ramped so digital keys behave like a
 * smooth wheel.
 */
export class Input {
  throttle = 0;
  brake = 0;
  steer = 0;
  handbrake = false;
  horn = false;
  nitro = false;
  lookBack = false;
  usingGamepad = false;
  /** Driven by thumbs: on-screen pedals are up, and prompts say "tap" (false once a controller is in use). */
  get usingTouch() {
    return this.hasTouch && !this.usingGamepad;
  }
  private readonly hasTouch = matchMedia('(pointer: coarse)').matches;
  /** Name of the connected controller (browser's id, vendor details trimmed), or null. */
  padName: string | null = null;
  /** When false (menus open), driving controls read as released. */
  driving = true;
  readonly actions = Object.fromEntries(ACTIONS.map((a) => [a, false])) as Actions;
  /** Called on key/click/pad presses (browsers need a gesture to start or resume audio). */
  onGesture: (() => void) | null = null;
  /** Every key press, for rebinding and typed codes. */
  onKey: ((code: string) => boolean) | null = null;
  bindings: Record<Control | Action, string[]> = structuredClone(DEFAULT_KEYS);

  private keys = new Set<string>();
  private justPressed = new Set<string>();
  private padPrev: boolean[] = [];
  private queued = new Set<Action>();
  private touch = { throttle: false, brake: false, left: false, right: false, handbrake: false, nitro: false, horn: false };

  constructor() {
    const handled = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'F1', 'F3', 'F6', 'F7', 'Tab']);
    window.addEventListener('keydown', (e) => {
      // Let text fields keep their keys. Esc still leaves a menu from a dropdown, switch or slider
      // (unless it is shutting the dropdown's own list).
      const t = e.target, field = t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
      if (field && !(e.code === 'Escape' && leavesOnEsc(t))) return;
      if (!e.repeat && this.onKey?.(e.code)) {
        e.preventDefault();
        return;
      }
      if (handled.has(e.code)) e.preventDefault();
      if (!e.repeat) this.justPressed.add(e.code);
      this.keys.add(e.code);
      this.usingGamepad = false;
      this.gesture();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    // A controller announces itself on its first button press: switch to it straight away,
    // so the controls card shows its layout.
    window.addEventListener('gamepadconnected', (e) => {
      this.padName = e.gamepad.id.replace(/\s*\(.*$/, '').trim() || 'Controller';
      this.usingGamepad = true;
    });
    window.addEventListener('gamepaddisconnected', () => {
      if (![...(navigator.getGamepads?.() ?? [])].some((p) => p?.connected)) {
        this.padName = null;
        this.usingGamepad = false;
      }
    });
    window.addEventListener('pointerdown', () => this.gesture());
    window.addEventListener('blur', () => {
      this.keys.clear();
      for (const k in this.touch) this.touch[k as keyof Input['touch']] = false;
      document.querySelectorAll('.touch-btn.down').forEach((b) => b.classList.remove('down'));
    });
    if (this.hasTouch) this.buildTouch();
  }

  setBindings(custom: Record<string, string[]>) {
    this.bindings = { ...structuredClone(DEFAULT_KEYS), ...custom } as typeof this.bindings;
  }

  /** An on-screen button stands in for a key: the action fires on the next frame. */
  press(a: Action) {
    this.queued.add(a);
    this.gesture();
  }

  /** What to press for an action on the device in use: a key's name, a controller button, or null on touch. */
  hint(a: Control | Action): string | null {
    if (this.usingTouch) return null;
    if (this.usingGamepad) return PAD_NAMES[a] ?? '';
    return keyName(this.bindings[a][0] ?? '');
  }

  private gesture() {
    this.onGesture?.();
  }

  private held(c: Control) {
    for (const k of this.bindings[c]) if (this.keys.has(k)) return true;
    return false;
  }

  /** On-screen pedals and steering for phones and tablets. */
  private buildTouch() {
    const wrap = document.createElement('div');
    wrap.className = 'touch';
    const btn = (key: keyof Input['touch'], label: string, cls: string, name: string) => {
      const b = document.createElement('div');
      b.className = `touch-btn ${cls}`;
      b.innerHTML = label;
      b.setAttribute('aria-label', name);
      const on = (v: boolean) => (e: Event) => {
        e.preventDefault();
        this.touch[key] = v;
        b.classList.toggle('down', v);
        this.gesture();
      };
      // A thumb sliding from one button onto the next lets go of the first and presses the second
      // (touches otherwise stay with the button they started on).
      b.addEventListener('pointerdown', (e) => {
        on(true)(e);
        if (b.hasPointerCapture(e.pointerId)) b.releasePointerCapture(e.pointerId);
      });
      b.addEventListener('pointerenter', (e) => e.buttons && on(true)(e));
      b.addEventListener('pointerup', on(false));
      b.addEventListener('pointercancel', on(false));
      b.addEventListener('pointerleave', on(false));
      wrap.append(b);
    };
    const arrow = '<svg viewBox="0 0 24 24"><path d="M15.5 4.5 7 12l8.5 7.5z" fill="currentColor"/></svg>';
    btn('left', arrow, 'left', 'Steer left');
    btn('right', arrow, 'right', 'Steer right');
    btn('brake', '<b>Brake</b>', 'brake', 'Brake, reverse');
    btn('throttle', '<b>Gas</b>', 'gas', 'Accelerate');
    btn('handbrake', '<b>Drift</b>', 'hb', 'Handbrake');
    btn('nitro', '<b>Nitro</b>', 'nitro', 'Nitro');
    // What the keyboard does with Esc, Tab, V, C, R and H: a row along the top.
    const bar = document.createElement('div');
    bar.className = 'touch-bar';
    const line = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
    const icon = (label: string, svg: string, a: Action | null) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = svg;
      b.setAttribute('aria-label', label);
      if (a) b.addEventListener('click', () => (b.blur(), this.press(a)));
      bar.append(b);
      return b;
    };
    const horn = icon('Horn', line('<path d="M4 10v4h3l6 4V6l-6 4zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>'), null);
    for (const [ev, v] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false], ['pointerleave', false]] as const) horn.addEventListener(ev, () => (this.touch.horn = v));
    icon('Reset car', line('<path d="M4.5 12a7.5 7.5 0 1 1 2.2 5.3M4.5 18v-4h4"/>'), 'reset');
    icon('Change camera', line('<path d="M3 8h3l2-2.5h8L18 8h3v11H3z"/><circle cx="12" cy="13" r="3.4"/>'), 'camera');
    icon('Garage', line('<path d="M3 20V10l9-6 9 6v10M7 20v-7h10v7M7 16.5h10"/>'), 'garage');
    icon('Map', line('<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20zM9 4v13.5M15 6.5V20"/>'), 'map');
    icon('Pause', line('<path d="M8.5 5v14M15.5 5v14"/>'), 'pause');
    // Upright there's no room for both thumbs and the road.
    const turn = document.createElement('div');
    turn.className = 'turn-phone';
    turn.innerHTML = `<div>${line('<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>')}<b>Turn your phone sideways</b><span>The pedals and steering need the width.</span></div>`;
    document.body.append(wrap, bar, turn);
    document.body.classList.add('touch-ui');
  }

  update(dt: number) {
    const t = this.touch;
    const drive = this.driving;
    let throttle = drive && (this.held('throttle') || t.throttle) ? 1 : 0;
    let brake = drive && (this.held('brake') || t.brake) ? 1 : 0;
    let steerTarget = drive ? (this.held('right') || t.right ? 1 : 0) - (this.held('left') || t.left ? 1 : 0) : 0;
    let handbrake = drive && (this.held('handbrake') || t.handbrake);
    let horn = drive && (this.held('horn') || t.horn);
    let nitro = drive && (this.held('nitro') || t.nitro);
    this.lookBack = drive && this.held('lookBack');
    const act = this.actions;
    for (const name of ACTIONS) {
      let v = this.queued.has(name);
      for (const k of this.bindings[name]) if (this.justPressed.has(k)) v = true;
      act[name] = v;
    }
    // Esc is always the way out, whatever else opens the menu.
    if (this.justPressed.has('Escape')) act.pause = true;
    this.queued.clear();

    // Gamepad (any controller, remapped to the standard layout): RT throttle, LT brake, left stick steer,
    // A handbrake, B nitro, L3 horn, plus the action buttons above.
    const pad = readPad();
    if (pad) {
      const b = pad.buttons;
      const stick = pad.axes[0] ?? 0;
      const rt = b[7]?.value ?? 0;
      const lt = b[6]?.value ?? 0;
      let anyButton = false;
      for (let i = 0; i < b.length; i++) anyButton ||= b[i].pressed;
      if (Math.abs(stick) > 0.15 || rt > 0.05 || lt > 0.05 || anyButton) {
        if (!this.usingGamepad) this.gesture();
        this.usingGamepad = true;
      }
      if (this.usingGamepad) {
        const dz = 0.08;
        const s = Math.abs(stick) < dz ? 0 : (Math.abs(stick) - dz) / (1 - dz);
        if (drive) {
          throttle = Math.max(throttle, rt);
          brake = Math.max(brake, lt);
          // Gentle centre, full lock at the edge.
          steerTarget = Math.sign(stick) * Math.pow(s, 1.5);
          handbrake ||= !!b[0]?.pressed;
          nitro ||= !!b[1]?.pressed;
          horn ||= !!b[10]?.pressed;
          this.lookBack ||= !!b[11]?.pressed;
        }
        for (const name in PAD_ACTIONS) {
          const i = PAD_ACTIONS[name as Action]!;
          if (b[i]?.pressed && !this.padPrev[i]) act[name as Action] = true;
        }
      }
      for (let i = 0; i < b.length; i++) this.padPrev[i] = b[i].pressed;
    }

    if (this.usingGamepad) {
      this.steer = steerTarget;
    } else {
      // Ramp toward the target; return to centre faster than turning in.
      // Crisp turn-in (full lock in ~0.2 s) and a quicker snap back to centre.
      const rate = steerTarget === 0 || Math.sign(steerTarget) !== Math.sign(this.steer) ? 8 : 5;
      const d = steerTarget - this.steer;
      this.steer += Math.sign(d) * Math.min(Math.abs(d), rate * dt);
    }
    this.throttle = throttle;
    this.brake = brake;
    this.handbrake = handbrake;
    this.horn = horn;
    this.nitro = nitro;
    this.justPressed.clear();
  }
}
