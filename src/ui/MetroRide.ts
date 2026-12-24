import type { Game } from '../game/Game';
import type { Progression } from '../game/Progression';
import { arrowNav, h, padNav, rupees } from './dom';
import { METRO_CLIPS } from './metroClips';
import { readPad } from '../input/Input';

/** A station's clip name (same as slug() in scripts/voices/build-metro.py). */
export const metroSlug = (name: string) =>
  name.replace(/ Metro Station$/i, '').replace(/\s*\(.*?\)\s*/g, ' ').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Ride the Delhi Metro: stop by a station or one of its entrances, press F,
 * pick a destination and pay the fare (₹11–64 by distance, like the real
 * slab fares). The ride screen plays the announcer, as on the trains: a chime, then
 * "next station" in Hindi and in English with the side the doors open (recorded with
 * scripts/voices/build-metro.py). Any key or a click skips it. Then the car is waiting at
 * the road nearest the destination station.
 */

/** Delhi Metro fare slabs (₹) by distance (km). */
function fare(km: number) {
  return km <= 2 ? 11 : km <= 5 ? 21 : km <= 12 ? 32 : km <= 21 ? 43 : km <= 32 ? 54 : 64;
}

export class MetroRide {
  private prompt: HTMLDivElement;
  private panel: HTMLDivElement;
  private ride: HTMLDivElement;
  private here: { name: string; x: number; z: number } | null = null;
  private busy = false;
  private how = '';

  constructor(private game: Game, private prog: Progression) {
    this.prompt = h('div.metro-prompt.hidden');
    this.prompt.addEventListener('click', () => game.input.press('interact'));
    this.panel = h('div.metro-panel.hidden');
    this.ride = h('div.metro-ride.hidden');
    document.body.append(this.prompt, this.panel, this.ride);
    game.hooks.frame.push((dt) => {
      if (game.closePanel === this.close) padNav.poll(dt, this.panel, { back: this.close });
      this.update();
    });
    addEventListener('keydown', (e: KeyboardEvent) => {
      if (game.closePanel === this.close) arrowNav(e, this.panel);
    });
  }

  private close = () => {
    this.panel.classList.add('hidden');
    this.panel.classList.remove('open');
    this.game.paused = false;
    this.game.closePanel = null;
    this.here = null;
    (document.activeElement as HTMLElement | null)?.blur();
  };

  private update() {
    const g = this.game;
    if (this.busy || !g.rail) return;
    const p = g.car.position;
    const slow = Math.abs(g.sim.curr[8]) < 2;
    const near = !g.paused && !g.minimap.bigOpen && this.prog.state !== 'done' && slow && !this.prog.busy ? g.rail.nearestAccess(p.x, p.z) : null;
    const how = `${g.hintsNo}${g.input.usingGamepad}`;
    if (near !== this.here || (near && how !== this.how)) {
      this.how = how;
      this.here = near;
      document.body.classList.toggle('at-metro', !!near);
      this.prompt.classList.toggle('hidden', !near);
      if (near) {
        this.prompt.replaceChildren(
          h('div.mp-logo', {}, 'M'),
          h('div', {}, h('div.mp-name', {}, near.name.replace(/ Metro Station$/i, '') + ' Metro'), h('div.mp-key', { html: g.input.hint('interact') === null ? 'Tap to ride the Metro' : `Press <b>${g.input.hint('interact')}</b> to ride the Metro` })),
        );
      }
    }
    if (near && g.input.actions.interact && !this.panel.classList.contains('open')) {
      g.input.actions.interact = false;
      this.open(near);
    }
  }

  private open(from: { name: string; x: number; z: number }) {
    const g = this.game;
    const dests = g.rail.metroStations
      .filter((s) => s.name !== from.name && Math.hypot(s.x - from.x, s.z - from.z) > 150)
      .map((s) => ({ ...s, km: (Math.hypot(s.x - from.x, s.z - from.z) * 1.25) / 1000 }))
      .sort((a, b) => a.km - b.km);
    g.paused = true;
    this.panel.classList.remove('hidden');
    this.panel.classList.add('open');
    this.prompt.classList.add('hidden');
    g.closePanel = this.close;
    padNav.reset();
    this.panel.replaceChildren(
      h('div.panel-title', {}, 'Delhi Metro'),
      h('div.mr-from', {}, 'From ', h('b', {}, from.name.replace(/ Metro Station$/i, ''))),
      dests.length
        ? h('div.mr-list', {}, ...dests.map((d) =>
          h('button.mr-row', {
            disabled: g.save.data.coins < fare(d.km),
            onclick: () => { this.close(); void this.go(from.name, d, fare(d.km)); },
          },
          h('span.mr-dot', { style: { background: d.colour } }),
          h('span.mr-name', {}, d.name.replace(/ Metro Station$/i, '')),
          h('span.mr-km', {}, `${d.km.toFixed(1)} km`),
          h('span.mr-fare', {}, rupees(fare(d.km))))))
        : h('p.hint', {}, 'No other metro station on this part of the map.'),
      h('button.ui-btn.mr-close', { onclick: this.close }, 'Back to the car'),
    );
    // Keyboard and controller: ready on the nearest station you can pay for.
    this.panel.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  private async go(from: string, to: { name: string; x: number; z: number; colour: string }, cost: number) {
    const g = this.game;
    this.busy = true;
    g.save.data.coins -= cost;
    g.save.touch();
    const short = (n: string) => n.replace(/ Metro Station$/i, '').replace(/\s*\((.*?) Line\)/i, '');
    // Which side the doors open: the announcement and the board agree.
    const left = Math.random() < 0.5;
    const hiLine = h('div.mr-hi', {}, `Agla station ${short(to.name)} hai. Darwaze ${left ? 'baayi' : 'daayi'} taraf khulenge.`);
    const enLine = h('div.mr-en', {}, `Next station is ${short(to.name)}. Doors will open on the ${left ? 'left' : 'right'}. Please mind the gap.`);
    this.ride.style.setProperty('--line', to.colour);
    this.ride.replaceChildren(
      h('div.mr-train', {}, h('div.mr-window'), h('div.mr-window'), h('div.mr-window'), h('div.mr-window')),
      h('div.mr-board', {}, h('div.mr-small', {}, `${short(from)} → `), h('div.mr-next', {}, `Next station: ${short(to.name)}`), hiLine, enLine),
      h('div.mr-skip', {}, 'Any key or click to skip'),
    );
    this.ride.classList.remove('hidden');
    requestAnimationFrame(() => this.ride.classList.add('on'));
    g.audio.setRumble(0.7);
    // Skip: any key or a click ends the ride early.
    let skipped = false;
    let skipNow: () => void = () => {};
    const skipping = new Promise<void>((r) => (skipNow = r));
    const skip = () => {
      skipped = true;
      skipNow();
    };
    const keys = (e: KeyboardEvent) => {
      if (e.repeat) return;
      e.stopPropagation();
      skip();
    };
    window.addEventListener('keydown', keys, true);
    // A controller button too (once the press that chose the station is let go).
    let was = true;
    const pads = setInterval(() => {
      const on = !!readPad()?.buttons.some((b) => b.pressed);
      if (on && !was) skip();
      was = on;
    }, 60);
    this.ride.addEventListener('pointerdown', skip);
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const wait = (ms: number) => Promise.race([sleep(ms), skipping]);
    // The announcer, while the car is moved to the destination.
    const slug = metroSlug(to.name);
    const announce = (async () => {
      g.city.metroChime();
      await wait(1100);
      if (skipped || !METRO_CLIPS.has(slug)) return;
      for (const [lang, el] of [['hi', hiLine], ['en', enLine]] as const) {
        el.classList.add('say');
        const len = await g.city.speakClip(`${import.meta.env.BASE_URL}voices/metro/${slug}-${lang}-${left ? 'l' : 'r'}.mp3`, 1);
        if (skipped) return g.city.stopNear(); // skipped while it loaded
        await wait(len * 1000 + 450);
        el.classList.remove('say');
        if (skipped) return;
      }
    })();
    // Car waits at the road nearest the destination.
    const near = g.graph.nearest(to.x, to.z, 200, (e) => !e.pedestrian);
    const t0 = performance.now();
    if (near) {
      const t = g.graph.sample(near.edge, near.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
      await g.teleport(t.x, t.y + 1.2, t.z, Math.atan2(t.dx, t.dz));
    }
    // At least 3.2 s on the train, and until the announcer has finished (unless skipped).
    await Promise.race([Promise.all([announce, sleep(Math.max(0, 3200 - (performance.now() - t0)))]), skipping]);
    window.removeEventListener('keydown', keys, true);
    clearInterval(pads);
    this.ride.removeEventListener('pointerdown', skip);
    if (skipped) g.city.stopNear();
    this.ride.classList.remove('on');
    g.audio.setRumble(0);
    setTimeout(() => this.ride.classList.add('hidden'), 500);
    g.hud.toast(`${short(to.name)} · ${rupees(cost)} fare`);
    this.busy = false;
    this.here = null;
  }
}
