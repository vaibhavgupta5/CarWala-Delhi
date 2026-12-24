import { readPad } from '../input/Input';

/** Tiny DOM helper: h('div.cls', {onclick}, children). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K | `${K}.${string}`,
  props: Partial<Record<string, unknown>> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const [name, ...cls] = (tag as string).split('.');
  const el = document.createElement(name) as HTMLElementTagNameMap[K];
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = String(v);
    else if (k in el) (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

export const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
export const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function bar(v: number, max = 10) {
  return h('div.stat-bar', {}, h('div', { style: { width: `${Math.max(0, Math.min(1, v / max)) * 100}%` } }));
}

export { keyName } from '../input/keyName';

/** Controls that take focus inside `root`, in document order, visible ones only. */
export function focusables(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"]), input:not([type="hidden"]):not([disabled]), select:not([disabled])')]
    .filter((el) => el.getClientRects().length > 0 && !el.closest('[inert]') && getComputedStyle(el).visibility !== 'hidden');
}

/**
 * Moves focus to the nearest control in a direction (spatial navigation for
 * arrow keys and the D-pad). With nothing focused yet it picks the element
 * marked `data-autofocus`, or the first control. Returns false at an edge.
 */
export function moveFocus(root: HTMLElement, dx: number, dy: number) {
  const list = focusables(root);
  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !root.contains(cur) || !list.includes(cur)) {
    const first = root.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ?? list[0];
    first?.focus();
    return !!first;
  }
  const a = cur.getBoundingClientRect();
  const ax = (a.left + a.right) / 2, ay = (a.top + a.bottom) / 2;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of list) {
    if (el === cur || el.contains(cur) || cur.contains(el)) continue;
    const r = el.getBoundingClientRect();
    const along = dx > 0 ? r.left - a.right : dx < 0 ? a.left - r.right : dy > 0 ? r.top - a.bottom : a.top - r.bottom;
    // Ahead of the current control, allowing a little overlap (tiles in a wrapped grid).
    const centre = dx ? ((r.left + r.right) / 2 - ax) * dx : ((r.top + r.bottom) / 2 - ay) * dy;
    if (along < -Math.min(a.width, a.height) * 0.5 || centre <= 2) continue;
    const gap = dx ? Math.max(0, r.top - a.bottom, a.top - r.bottom) : Math.max(0, r.left - a.right, a.left - r.right);
    const off = dx ? Math.abs((r.top + r.bottom) / 2 - ay) : Math.abs((r.left + r.right) / 2 - ax);
    const score = Math.max(0, along) + gap * 4 + off * 0.35;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  if (!best) return false;
  best.focus({ preventScroll: true });
  best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}

/** Steps a focused slider or drop-down by one notch (D-pad left/right). */
export function stepControl(el: Element | null, d: number) {
  if (el instanceof HTMLInputElement && el.type === 'range') {
    const step = Number(el.step) || 1;
    const v = Math.min(Number(el.max), Math.max(Number(el.min), Number(el.value) + d * step));
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  if (el instanceof HTMLSelectElement) {
    const i = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + d));
    if (i !== el.selectedIndex) {
      el.selectedIndex = i;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return true;
  }
  return false;
}

/** What a menu does with the face and shoulder buttons. */
export interface PadHandlers {
  /** B: back out one level. */
  back?: () => void;
  /** LB / RB: previous / next tab. */
  tab?: (d: -1 | 1) => void;
  /** Y: the screen's secondary action. */
  alt?: () => void;
  /** X: a third action. */
  x?: () => void;
}

const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, up: 12, down: 13, left: 14, right: 15 };

/** Buttons of the first connected controller in the standard layout (the same remapping driving uses). */
function padState(): { b: boolean[]; ax: number; ay: number } | null {
  const pad = readPad();
  if (!pad) return null;
  return { b: Array.from({ length: 17 }, (_, i) => !!pad.buttons[i]?.pressed), ax: pad.axes[0] ?? 0, ay: pad.axes[1] ?? 0 };
}

/**
 * Controller navigation for menus: D-pad or left stick moves focus between
 * controls (spatially), A presses the focused one, B goes back, LB/RB switch
 * tabs. Call `poll` once a frame while a menu is open. While the pad is in
 * use `body.pad-nav` is set so focus rings show (the browser only shows them
 * after key presses).
 */
export class PadNav {
  private prev: boolean[] = [];
  private dir = '';
  private repeat = 0;
  private armed = false;

  constructor() {
    addEventListener('pointermove', () => document.body.classList.remove('pad-nav'), { passive: true });
  }

  /** Swallow buttons already held when a menu opens (the press that opened it). */
  reset() {
    this.armed = false;
  }

  poll(dt: number, root: HTMLElement | null, on: PadHandlers = {}) {
    const s = padState();
    if (!s || !root) return;
    const down = (i: number) => s.b[i] && !this.prev[i];
    if (!this.armed) {
      this.prev = s.b.slice();
      this.armed = true;
      return;
    }
    const dx = s.b[PAD.right] || s.ax > 0.6 ? 1 : s.b[PAD.left] || s.ax < -0.6 ? -1 : 0;
    const dy = dx ? 0 : s.b[PAD.down] || s.ay > 0.6 ? 1 : s.b[PAD.up] || s.ay < -0.6 ? -1 : 0;
    const dir = dx || dy ? `${dx},${dy}` : '';
    let used = false;
    if (dir) {
      if (dir !== this.dir) this.repeat = 0.38;
      else this.repeat -= dt;
      if (dir !== this.dir || this.repeat <= 0) {
        if (dir === this.dir) this.repeat = 0.11;
        const el = document.activeElement;
        if (!(dx && root.contains(el) && stepControl(el, dx))) moveFocus(root, dx, dy);
        used = true;
      }
    }
    this.dir = dir;
    if (down(PAD.a)) {
      const el = document.activeElement as HTMLElement | null;
      if (el && root.contains(el) && el !== document.body) el.click();
      else moveFocus(root, 0, 1);
      used = true;
    }
    if (down(PAD.b) && on.back) (on.back(), (used = true));
    if (down(PAD.lb) && on.tab) (on.tab(-1), (used = true));
    if (down(PAD.rb) && on.tab) (on.tab(1), (used = true));
    if (down(PAD.y) && on.alt) (on.alt(), (used = true));
    if (down(PAD.x) && on.x) (on.x(), (used = true));
    if (used) document.body.classList.add('pad-nav');
    this.prev = s.b.slice();
  }
}

/** One shared instance: menus and the garage hand it their root each frame. */
export const padNav = new PadNav();

/** Arrow keys move focus spatially inside `root`; Up/Down leave a focused slider or select to the arrows' native job sideways. */
export function arrowNav(e: KeyboardEvent, root: HTMLElement) {
  const d = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
  if (!d) return false;
  const t = e.target as HTMLElement;
  if (t instanceof HTMLInputElement && t.type !== 'range' && t.type !== 'checkbox' && t.type !== 'color') return false;
  if ((t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && t.type === 'range')) && d[0]) return false;
  e.preventDefault();
  moveFocus(root, d[0], d[1]);
  return true;
}

/** Remembers how far each scrolling part of `root` is scrolled; call the result once it has been rebuilt. */
export function keepScroll(root: HTMLElement) {
  const at = [...root.querySelectorAll<HTMLElement>('*')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => [e.classList[0], e.scrollTop, e.scrollLeft] as const);
  return () => {
    for (const [cls, top, left] of at) {
      const e = cls && root.querySelector<HTMLElement>(`.${CSS.escape(cls)}`);
      if (e) {
        e.scrollTop = top;
        e.scrollLeft = left;
      }
    }
  };
}
