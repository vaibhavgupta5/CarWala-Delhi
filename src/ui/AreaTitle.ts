import { areaAt, areaRect } from '../world/zones';
import { toRect } from './delhiMap';

/** The menus' colours for a part of the city (--t-* in style.css), kept for the next loading screen (index.html). */
export function setTheme(id: string) {
  document.body.dataset.zone = id;
  try {
    localStorage.setItem('carwala.zone', id);
  } catch {
    /* private mode: the next poster just starts on Old Delhi */
  }
}

/**
 * The name of the neighbourhood you drive into, in big retro neon letters at the bottom right:
 * it slides in, holds a few seconds and fades. Neighbourhoods come from OpenStreetMap (the map
 * manifest's `areas`); near a landmark (Red Fort, India Gate…) its name wins. A small margin
 * keeps the name from flickering on a border.
 */
export interface Area {
  name: string;
  x: number;
  z: number;
  /** A whole district (Old Delhi): only shown where no neighbourhood is near. */
  big?: boolean;
  /** A landmark: shown only close to it. */
  landmark?: boolean;
}

const REACH = 650;
const LANDMARK_REACH = 170;
const BIG_PENALTY = 260;
const SWITCH_MARGIN = 45;

export class AreaTitle {
  private el: HTMLDivElement;
  private nameEl: HTMLDivElement;
  private current: Area | null = null;
  private timer = 0;
  private hideTimer = 0;
  private theme = '';

  constructor(private areas: Area[]) {
    this.el = document.createElement('div');
    this.el.className = 'area-title';
    this.el.setAttribute('role', 'status');
    this.nameEl = document.createElement('div');
    this.nameEl.className = 'at-name';
    this.el.append(this.nameEl);
    document.body.append(this.el);
  }

  /** Which area a point is in (null outside all of them). */
  private nearest(x: number, z: number): { area: Area; d: number } | null {
    let best: Area | null = null, bd = Infinity;
    for (const a of this.areas) {
      const d = Math.hypot(a.x - x, a.z - z);
      const eff = a.landmark ? (d < LANDMARK_REACH ? d - 1000 : Infinity) : d + (a.big ? BIG_PENALTY : 0);
      if (eff < bd && (a.landmark || d < REACH)) {
        bd = eff;
        best = a;
      }
    }
    return best ? { area: best, d: bd } : null;
  }

  /** The neighbourhood or landmark you're in now (null until the first update after a reset). */
  get place(): string | null {
    return this.current?.name ?? null;
  }

  /** Forget the current area so the next update announces where you are (spawn, fast travel). */
  reset() {
    this.current = null;
    this.timer = 0;
    // After a teleport the old area's name must not stay up over the new place.
    this.hideTimer = 0;
    this.el.classList.remove('show');
  }

  update(dt: number, x: number, z: number, paused: boolean) {
    this.timer -= dt;
    // The menus take the colours of the part of the city you are in (well over its border, so they
    // don't swap back and forth along it).
    if (this.timer <= 0 && (!this.theme || toRect(areaRect(this.theme), x, z) > 40)) {
      const id = areaAt(x, z).id;
      if (id !== this.theme) setTheme((this.theme = id));
    }
    this.hideTimer -= dt;
    if (this.hideTimer <= 0) this.el.classList.remove('show');
    if (paused) {
      this.el.classList.remove('show');
      return;
    }
    if (this.timer > 0) return;
    this.timer = 0.4;
    const hit = this.nearest(x, z);
    if (!hit || hit.area === this.current) return;
    // Stay with the current area until the new one is clearly nearer.
    if (this.current && !hit.area.landmark && !this.current.landmark) {
      const cur = Math.hypot(this.current.x - x, this.current.z - z) + (this.current.big ? BIG_PENALTY : 0);
      if (cur < REACH && cur - hit.d < SWITCH_MARGIN) return;
    }
    this.current = hit.area;
    this.show(hit.area.name);
  }

  private show(name: string) {
    this.nameEl.textContent = name;
    this.el.classList.remove('show');
    void this.el.offsetWidth;
    this.el.classList.add('show');
    this.hideTimer = 4.2;
  }
}
