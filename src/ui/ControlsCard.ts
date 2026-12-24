import { h } from './dom';
import type { Action, Control } from '../input/Input';

type Binding = Control | Action;

/** One row: what it does and how (keyboard bindings, or a controller button). */
interface Row {
  label: string;
  keys: Binding[];
  pad?: Pad[];
  /** Fixed keys (not remappable), shown as written. */
  fixed?: string[];
}

/** Controller buttons (standard mapping, Xbox names). */
type Pad = 'RT' | 'LT' | 'LS' | 'A' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'L3' | 'R3' | 'UP' | 'DOWN' | 'LEFT' | 'RIGHT' | 'VIEW' | 'MENU';

const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: 'Drive',
    rows: [
      { label: 'Accelerate', keys: ['throttle'], pad: ['RT'] },
      { label: 'Brake / reverse', keys: ['brake'], pad: ['LT'] },
      { label: 'Steer', keys: ['left', 'right'], pad: ['LS'] },
      { label: 'Handbrake', keys: ['handbrake'], pad: ['A'] },
      { label: 'Nitro', keys: ['nitro'], pad: ['B'] },
    ],
  },
  {
    title: 'Gears',
    rows: [
      { label: 'Gear down / up', keys: ['shiftDown', 'shiftUp'], pad: ['LB', 'RB'] },
      { label: 'Manual / auto', keys: ['toggleManual'], pad: ['DOWN'] },
    ],
  },
  {
    title: 'More',
    rows: [
      { label: 'Camera', keys: ['camera'], pad: ['X'] },
      { label: 'Look back', keys: ['lookBack'], pad: ['R3'] },
      { label: 'Horn', keys: ['horn'], pad: ['L3'] },
      { label: 'Reset car', keys: ['reset'], pad: ['Y'] },
      { label: 'Repair (hold)', keys: [], fixed: ['K'], pad: ['RIGHT'] },
      { label: 'Fire (gun truck)', keys: [], fixed: ['LMB', 'X'], pad: ['RB'] },
      { label: 'Map & fast travel', keys: ['map'], pad: ['VIEW'] },
      { label: 'Garage', keys: ['garage'], pad: ['LEFT'] },
      { label: 'Event / garage', keys: ['interact'], pad: ['UP'] },
      { label: 'Pause menu', keys: ['pause'], pad: ['MENU'] },
    ],
  },
];

const PAD_LABEL: Record<Pad, string> = {
  RT: 'RT', LT: 'LT', LS: 'L', A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', L3: 'L3', R3: 'R3', UP: '▲', DOWN: '▼', LEFT: '◀', RIGHT: '▶', VIEW: '⧉', MENU: '≡',
};
const PAD_TITLE: Partial<Record<Pad, string>> = { LS: 'Left stick', UP: 'D-pad up', DOWN: 'D-pad down', LEFT: 'D-pad left', RIGHT: 'D-pad right', VIEW: 'View', MENU: 'Menu', L3: 'Press left stick', R3: 'Press right stick' };

/** Short key-cap text for a key code. */
function cap(code: string) {
  const arrows: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  if (arrows[code]) return arrows[code];
  if (code.startsWith('Shift')) return 'Shift';
  if (code.startsWith('Control')) return 'Ctrl';
  if (code === 'Escape') return 'Esc';
  if (code === 'Backquote') return '`';
  return code.replace(/^Key/, '').replace(/^Digit/, '');
}

/**
 * The controls, shown when driving starts (and when the player picks up the other
 * input device): keyboard keys from the player's own bindings, or the controller
 * layout. Fades after a while, or sooner once the car is under way; F1 brings it back.
 */
export class ControlsCard {
  private el: HTMLDivElement;
  private body: HTMLDivElement;
  private shown = false;
  private pad: boolean | null = null;
  private padName: string | null = null;
  private bindings: Record<Binding, string[]> | null = null;

  constructor() {
    this.body = h('div.cc-body');
    this.el = h('div.controls-card', { 'aria-live': 'polite' },
      h('div.cc-head', {}, h('span.cc-title', {}, 'Controls'), h('span.cc-device')),
      this.body,
      h('div.cc-foot'),
    );
    document.body.append(this.el);
  }

  setBindings(b: Record<Binding, string[]>) {
    this.bindings = b;
    this.render();
  }

  /** Shows the card; it stays until toggled off (F1 or the HUD's Controls button). */
  show() {
    this.shown = true;
    this.el.classList.add('show');
  }

  hide() {
    this.shown = false;
    this.el.classList.remove('show');
  }

  toggle() {
    if (this.shown) this.hide();
    else this.show();
  }

  /**
   * Once per frame: re-labels the card for keyboard or controller. It never opens by itself;
   * `driving` is false while a menu or the garage is open (the card is hidden there by CSS).
   */
  update(_dt: number, _driving: boolean, pad: boolean, _metres: number, padName: string | null = null) {
    if (padName !== this.padName || pad !== this.pad) {
      this.padName = padName;
      this.pad = pad;
      this.render();
    }
  }

  private render() {
    const pad = !!this.pad;
    const b = this.bindings;
    this.el.querySelector('.cc-device')!.textContent = pad ? this.padName ?? 'Controller' : 'Keyboard';
    this.el.classList.toggle('pad', pad);
    const rows: Node[] = [];
    for (const g of GROUPS) {
      const items: Node[] = [];
      for (const r of g.rows) {
        let how: Node[];
        if (pad) {
          if (!r.pad) continue;
          how = r.pad.map((p) => h(`span.pb.pb-${p.toLowerCase()}`, { title: PAD_TITLE[p] ?? p }, PAD_LABEL[p]));
        } else {
          if (!b) continue;
          how = [];
          r.fixed?.forEach((c, j) => {
            if (j) how.push(h('span.cc-or', {}, 'or'));
            how.push(h('kbd', {}, c));
          });
          r.keys.forEach((k, i) => {
            const codes = b[k] ?? [];
            if (i) how.push(h('span.cc-sep', {}, '/'));
            // Two keys for one action read as "W or ↑"; steering shows one key per direction.
            // (ShiftLeft and ShiftRight are both "Shift": show it once)
            const caps = [...new Set(codes.map(cap))];
            const shown = r.keys.length > 1 ? caps.slice(0, 1) : caps.slice(0, 2);
            shown.forEach((c, j) => {
              if (j) how.push(h('span.cc-or', {}, 'or'));
              how.push(h('kbd', {}, c));
            });
            if (!codes.length) how.push(h('kbd.unbound', {}, '–'));
          });
        }
        items.push(h('div.cc-row', {}, h('span.cc-keys', {}, ...how), h('span.cc-label', {}, r.label)));
      }
      if (items.length) rows.push(h('div.cc-group', {}, h('div.cc-group-title', {}, g.title), ...items));
    }
    this.body.replaceChildren(...rows);
    const foot = this.el.querySelector('.cc-foot')!;
    foot.replaceChildren(
      ...(pad
        ? [h('span', {}, 'Full list in '), h('b', {}, 'Pause → Controls')]
        : [h('kbd', {}, 'F1'), h('span', {}, ' shows this again · remap keys in '), h('b', {}, 'Pause → Controls')]),
    );
  }
}
