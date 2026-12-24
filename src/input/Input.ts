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
  toggleManual: 'Manual / auto gearbox', mute: 'Mute', map: 'Map', garage: 'Garage', pause: 'Pause menu', interact: 'Start event / enter garage',
  preset: 'Driving assists preset', help: 'Help', perf: 'Performance overlay',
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
  private touch = { throttle: false, brake: false, left: false, right: false, handbrake: false, nitro: false };

  constructor() {
    const handled = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'F1', 'F3', 'F6', 'F7', 'Tab']);
    window.addEventListener('keydown', (e) => {
      // Let text fields keep their keys.
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if (this.onKey?.(e.code)) {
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
    window.addEventListener('blur', () => this.keys.clear());
    if (matchMedia('(pointer: coarse)').matches) this.buildTouch();
  }

  setBindings(custom: Record<string, string[]>) {
    this.bindings = { ...structuredClone(DEFAULT_KEYS), ...custom } as typeof this.bindings;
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
    const btn = (key: keyof Input['touch'], label: string, cls: string) => {
      const b = document.createElement('div');
      b.className = `touch-btn ${cls}`;
      b.textContent = label;
      const on = (v: boolean) => (e: Event) => {
        e.preventDefault();
        this.touch[key] = v;
        this.gesture();
      };
      b.addEventListener('pointerdown', on(true));
      b.addEventListener('pointerup', on(false));
      b.addEventListener('pointercancel', on(false));
      b.addEventListener('pointerleave', on(false));
      wrap.append(b);
    };
    btn('left', '◀', 'left');
    btn('right', '▶', 'right');
    btn('brake', 'BRAKE', 'brake');
    btn('throttle', 'GAS', 'gas');
    btn('handbrake', 'HB', 'hb');
    btn('nitro', 'N₂O', 'nitro');
    document.body.append(wrap);
  }

  update(dt: number) {
    const t = this.touch;
    const drive = this.driving;
    let throttle = drive && (this.held('throttle') || t.throttle) ? 1 : 0;
    let brake = drive && (this.held('brake') || t.brake) ? 1 : 0;
    let steerTarget = drive ? (this.held('right') || t.right ? 1 : 0) - (this.held('left') || t.left ? 1 : 0) : 0;
    let handbrake = drive && (this.held('handbrake') || t.handbrake);
    let horn = drive && this.held('horn');
    let nitro = drive && (this.held('nitro') || t.nitro);
    this.lookBack = drive && this.held('lookBack');
    const act = this.actions;
    for (const name of ACTIONS) {
      let v = false;
      for (const k of this.bindings[name]) if (this.justPressed.has(k)) v = true;
      act[name] = v;
    }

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
