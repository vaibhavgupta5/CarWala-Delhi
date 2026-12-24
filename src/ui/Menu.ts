import { ZONES } from '../world/zones';
import type { Game } from '../game/Game';
import type { Progression } from '../game/Progression';
import { botWins, fmt, fmtShort } from '../game/Progression';
import { DIFFICULTY_LABELS, EVENT_BLURBS, EVENT_LABELS, RACEABLE, eventDifficulty, frozenEvents, gangBonus, gangCars, type EventDef, type EventKind } from '../game/events';
import { BOT_LEVELS, BOT_LEVEL_IDS, type BotLevel } from '../game/RaceBots';
import { eventPreview } from './EventPreview';
import { carById, carClass } from '../cars/catalog';
import type { Quality, Settings } from '../game/Save';
import { WEATHER_KINDS, WEATHER_LABELS } from '../env/Environment';
import { BINDING_LABELS, type Action, type Control } from '../input/Input';
import { icon, type Garage } from './Garage';
import { arrowNav, h, keyName, padNav, rupees } from './dom';
import { dataResourcesRow, titleResourcesCard } from './ResourcesCard';

type Screen = 'title' | 'pause' | 'events' | 'settings' | 'controls' | 'data' | 'online' | null;
type Size = 'sm' | 'md' | 'lg';

/**
 * Title screen, pause menu and its sub-screens. While any of these is open
 * the game is paused and the camera orbits the car.
 *
 * Every screen but the title is the same panel: a header with the title and a
 * close button, a scrolling body, and a footer with Back and the controller
 * prompts. Arrow keys and the D-pad move focus between controls, Enter / A
 * presses, Esc / B goes back one level.
 */
export class Menu {
  readonly el: HTMLDivElement;
  screen: Screen = null;
  /** The menu that sub-screens (and the garage) return to: whichever opened them. */
  private home: 'title' | 'pause' = 'title';
  private rebinding: Control | Action | null = null;
  /** Extra pause-menu entries (multiplayer adds "Online"). */
  extra: { label: string; run: () => void }[] = [];
  onlinePanel: (() => HTMLElement) | null = null;

  constructor(private game: Game, private prog: Progression, private garage: Garage) {
    this.el = h('div.menu.hidden');
    document.body.append(this.el);
    garage.onClose = (to) => this.show(to === 'menu' ? this.home : null);
    // Rebinding swallows the next key.
    const prev = game.input.onKey;
    game.input.onKey = (code) => {
      if (this.rebinding) {
        if (code !== 'Escape') {
          const s = this.settings;
          s.keys = { ...s.keys, [this.rebinding]: [code] };
          game.input.setBindings(s.keys);
          game.refreshKeyHints();
          game.save.touch();
        }
        const k = this.rebinding;
        this.rebinding = null;
        this.render(`bind:${k}`);
        return true;
      }
      return prev?.(code) ?? false;
    };
    // In menus Tab walks the controls (the game would otherwise take it for the map).
    // Enter or Space on a focused menu button presses it, and only that: the game doesn't also
    // read it as "start the event here" once the menu has closed.
    addEventListener('keydown', (e: KeyboardEvent) => {
      if (!this.open || this.rebinding) return;
      const t = e.target as HTMLElement;
      const inMenu = this.el.contains(t) || this.garage.el.contains(t);
      if (e.code === 'Tab' || (inMenu && (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') && t.matches('button, [role="button"], summary'))) e.stopImmediatePropagation();
    }, true);
    // Arrow keys: spatial focus between the menu's controls.
    addEventListener('keydown', (e: KeyboardEvent) => {
      if (this.screen && !this.garage.open && !this.rebinding) arrowNav(e, this.el);
    });
    game.hooks.frame.push((dt: number) => this.frame(dt));
  }

  get gameSettings() {
    return this.game.save.data.settings;
  }

  private get settings() {
    return this.game.save.data.settings;
  }

  get open() {
    return this.screen !== null || this.garage.open;
  }

  show(s: Screen) {
    if (s === 'title' || s === 'pause') this.home = s;
    const changed = s !== this.screen;
    this.screen = s;
    this.el.classList.toggle('hidden', s === null);
    this.el.classList.toggle('title', s === 'title');
    this.el.dataset.screen = s ?? '';
    this.game.paused = this.open;
    if (changed) padNav.reset();
    if (s) this.render(changed ? undefined : null);
  }

  /** Esc / B: back one level (pause resumes, the title stays). */
  private escape() {
    if (this.garage.open) this.garage.back();
    else if (this.screen === 'title') return;
    else if (this.screen === 'pause') this.show(null);
    else if (this.screen) this.show(this.home);
  }

  private frame(dt = 1 / 60) {
    const cl = document.body.classList;
    if (cl.contains('in-menu') !== this.open) cl.toggle('in-menu', this.open);
    if (cl.contains('in-title') !== (this.screen === 'title')) cl.toggle('in-title', this.screen === 'title');
    const a = this.game.input.actions;
    if (a.pause) {
      if (this.rebinding) return;
      if (this.garage.open || this.screen) this.escape();
      else if (this.game.minimap.bigOpen) this.game.minimap.toggleBig();
      else this.show('pause');
    }
    // Enter / F drives from the title, unless a tile has focus (Enter presses that instead);
    // on a controller D-pad up is navigation, A presses the Drive tile.
    if (this.screen === 'title' && a.interact && !this.el.contains(document.activeElement) && !this.game.input.usingGamepad) this.show(null);
    if (this.screen && !this.garage.open && !this.rebinding) padNav.poll(dt, this.el, { back: () => this.escape() });
  }

  /**
   * Draws the current screen. Focus goes back to the control with the same key
   * (`data-k`), or to the screen's first control when the screen changed
   * (`undefined`); `null` leaves focus alone.
   */
  private render(focus?: string | null) {
    const s = this.screen;
    const keep = focus === undefined ? null : focus ?? (document.activeElement as HTMLElement | null)?.dataset?.k ?? null;
    const panel =
      s === 'title' ? this.title() : s === 'pause' ? this.pause() : s === 'events' ? this.events() : s === 'settings' ? this.settingsScreen()
      : s === 'controls' ? this.controls() : s === 'data' ? this.dataScreen() : s === 'online' && this.onlinePanel ? this.onlinePanel() : h('div');
    this.el.replaceChildren(panel);
    const el = keep ? this.el.querySelector<HTMLElement>(`[data-k="${CSS.escape(keep)}"]`) : null;
    if (el) el.focus({ preventScroll: true });
    else if (focus === undefined && s !== 'online') this.el.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
  }

  /** The panel every sub-screen uses. */
  private panel(size: Size, cls: string, title: string, sub: string | null, body: Node[], foot: Node[] = []) {
    const close = () => this.escape();
    return h(`div.ui-panel.${size}${cls}`, { role: 'dialog', ariaLabel: title },
      h('header.ui-head', {},
        h('h2.ui-title', {}, title),
        sub ? h('span.ui-sub', {}, sub) : null,
        h('button.ui-close', { onclick: close, title: this.screen === 'pause' ? 'Resume (Esc)' : 'Back (Esc)', ariaLabel: this.screen === 'pause' ? 'Resume' : 'Back', 'data-k': 'close', html: icon('close') })),
      h('div.ui-body', {}, ...body),
      // The header's close button (and Esc / B) goes back: the footer holds only the screen's own actions.
      h(`footer.ui-foot${foot.length ? '' : '.bare'}`, {},
        ...foot,
        h('div.ui-prompts', { ariaHidden: 'true' }, h('span', {}, h('kbd.pb.pb-a', {}, 'A'), 'Select'), h('span', {}, h('kbd.pb.pb-b', {}, 'B'), this.screen === 'pause' ? 'Resume' : 'Back'))),
    );
  }

  private openGarage() {
    this.el.classList.add('hidden');
    this.screen = null;
    this.game.paused = true;
    this.garage.show('cars', 'menu');
  }

  private title() {
    const d = this.game.save.data;
    const fresh = d.stats.playTime < 5;
    const cars = Object.keys(d.owned).length;
    const car = carById(d.current);
    const done = Object.keys(d.best).length;
    // Big tiles along the bottom, the current car showcased behind.
    const tile = (cls: string, kicker: string, label: string, sub: string, run: () => void) =>
      h(`button.tile${cls}`, { onclick: run, 'data-k': `tile:${label}`, ...(cls === '.tile-drive' ? { 'data-autofocus': '' } : {}) },
        h('span.tile-kicker', {}, kicker), h('span.tile-label', {}, label), h('span.tile-sub', {}, sub));
    return h('div.title-screen', {},
      h('div.title-top', {},
        h('div.title-brand', {},
          h('div.title-sun', { ariaHidden: 'true' }),
          h('div.logo', {}, 'CARWALA'), h('div.logo-sub', {}, 'Dilli ki sadkon pe'),
          h('div.title-zone', {}, ZONES.find((z) => z.id === this.game.zone)?.name ?? 'Old Delhi')),
        h('div.title-side', {},
          h('div.title-wallet', {}, h('span.wallet-coins', {}, rupees(d.coins)), h('span.wallet-meta', {}, `${cars} car${cars > 1 ? 's' : ''} · ${(d.stats.distance / 1000).toFixed(1)} km`)),
          this.onOnline ? h('button.title-online', { onclick: () => this.onOnline?.(), 'data-k': 'online' }, h('b', {}, 'Play online'), h('span', {}, 'rooms with friends')) : null,
          titleResourcesCard()),
      ),
      h('div.title-car', {}, h('span', { className: `class-badge cls-${carClass(car)}` }, carClass(car)), h('span', {}, car.name)),
      h('div.title-tiles', {},
        tile('.tile-drive', fresh ? 'Free roam' : 'Continue', 'Drive', this.game.world.spawns[0]?.name ?? 'Old Delhi', () => this.show(null)),
        tile('', 'Career', 'Events', `${done} cleared · races, sprints, deliveries`, () => this.show('events')),
        tile('', 'Showroom', 'Garage', `${cars} cars · upgrade · style · repair`, () => this.openGarage()),
        tile('.tile-small', 'Options', 'Settings', 'Sound · graphics · controls', () => this.show('settings')),
      ),
      h('div.title-hint', {}, h('kbd', {}, 'Enter'), ' drive  ·  ', h('kbd', {}, '←→'), ' choose  ·  ', h('kbd', {}, 'Esc'), ' pause'),
    );
  }

  /** Back to whichever menu opened the current screen (title or pause). */
  goHome() {
    this.show(this.home);
  }

  /** Title screen "Play online" button (set when multiplayer is wired in). */
  onOnline: (() => void) | null = null;

  private pause() {
    const d = this.game.save.data;
    const run = this.prog.active && this.prog.state !== 'done';
    const row = (k: string, label: string, sub: string, onclick: () => void, cls = '') =>
      h(`button.ui-row${cls}`, { onclick, 'data-k': k, ...(k === 'resume' ? { 'data-autofocus': '' } : {}) }, h('b', {}, label), h('small', {}, sub));
    const zone = ZONES.find((z) => z.id === this.game.zone)?.name ?? 'Delhi';
    return this.panel('sm', '.pause', 'Paused', zone, [
      h('nav.ui-rows', { ariaLabel: 'Pause menu' },
        row('resume', 'Resume', 'Back to the road', () => this.show(null), '.hot'),
        run ? row('restart', 'Restart event', this.prog.active!.name, () => { const e = this.prog.active!; const lv = this.prog.botLevel; this.show(null); void this.prog.startEvent(e, undefined, lv); }) : null,
        run ? row('quit', 'Quit event', 'No reward', () => { this.prog.abandon(); this.show(null); }, '.danger') : null,
        row('garage', 'Garage', 'Cars, upgrades, style, repair', () => this.openGarage()),
        row('events', 'Events', 'Races, sprints, deliveries', () => this.show('events')),
        ...this.extra.map((x) => row(`x:${x.label}`, x.label, x.label === 'Online' ? 'Rooms, quick play, friends' : '', x.run)),
        row('map', 'Map & fast travel', 'Waypoints, places, PIN codes', () => { this.show(null); this.game.minimap.toggleBig(); }),
        row('settings', 'Settings', 'Graphics, sound, driving, city', () => this.show('settings')),
        row('controls', 'Controls', 'Remap keys', () => this.show('controls')),
        row('data', 'Save data', 'Export, import, reset', () => this.show('data')),
      ),
      h('dl.ui-facts', {},
        ...([[rupees(d.coins), 'coins'], [`${(d.stats.distance / 1000).toFixed(1)} km`, 'driven'], [String(d.stats.nearMisses), 'near misses'], [String(d.stats.events), 'events'], [String(d.stats.crashes), 'crashes']] as const)
          .map(([v, l]) => h('div', {}, h('dt', {}, l), h('dd', {}, v)))),
    ]);
  }

  /** Events screen state: which map's events, which kinds, the picked event and rival tier. */
  private evZone: string | null = null;
  private evKind: 'all' | 'race' | EventKind = 'all';
  private evSel: string | null = null;
  private evLevel: BotLevel = 'medium';

  private medalOf(e: EventDef) {
    const b = this.game.save.data.best[e.id];
    return b === undefined ? '' : b <= e.medals[0] ? 'gold' : b <= e.medals[1] ? 'silver' : b <= e.medals[2] ? 'bronze' : '';
  }

  /**
   * Events: a grid of route cards (the route drawn over the streets it runs through) for one map,
   * filtered by kind, and the picked event in detail beside it with its start buttons.
   */
  private events() {
    const g = this.game;
    const zone = this.evZone ?? g.zone;
    const here = zone === g.zone;
    const all = here ? this.prog.list() : frozenEvents(zone);
    const kinds: [typeof this.evKind, string][] = [['all', 'All'], ['race', 'Races'], ['timetrial', 'Time trials'], ['rush', 'Rushes'], ['delivery', 'Deliveries']];
    const fits = (e: EventDef) => this.evKind === 'all' || (this.evKind === 'race' ? RACEABLE[e.kind] : e.kind === this.evKind);
    const list = all.filter(fits);
    const sel = list.find((e) => e.id === this.evSel) ?? list[0];
    const graph = here ? g.graph : null;
    const detail = h('div.ev-detail', { ariaLive: 'polite' });
    const fill = (e: EventDef | undefined) => detail.replaceChildren(...(e ? this.eventDetail(e, here, zone) : [h('p.ui-hint', {}, 'No events of this kind here.')]));
    fill(sel);
    const best = g.save.data.best;
    const wins = botWins();
    const cards = list.map((e) => {
      const medal = this.medalOf(e);
      const diff = eventDifficulty(e);
      const w = wins[e.id];
      const won = w && BOT_LEVEL_IDS.filter((l) => w[l] === 1).pop();
      const card = h(`button.ev-card${e === sel ? '.sel' : ''}`, {
        'data-k': `ev:${e.id}`, ...(e === sel ? { 'data-autofocus': '' } : {}),
        onfocus: () => {
          if (this.evSel === e.id && detail.childElementCount) return;
          this.evSel = e.id;
          grid.querySelectorAll('.ev-card.sel').forEach((c) => c.classList.remove('sel'));
          card.classList.add('sel');
          card.scrollIntoView({ block: 'nearest' });
          fill(e);
        },
        onclick: () => {
          this.evSel = e.id;
          if (!card.classList.contains('sel')) card.focus();
          detail.querySelector<HTMLElement>('[data-primary]')?.focus();
        },
      },
      eventPreview(e, graph, 'card'),
      h(`span.ev-tag.k-${e.kind}`, {}, EVENT_LABELS[e.kind]),
      e.laps > 1 ? h('span.ev-laps', {}, `${e.laps} laps`) : null,
      gangCars(e, this.evLevel) ? h(`span.ev-gang${e.laps > 1 ? '.low' : ''}`, { title: `Gang cars race here on ${BOT_LEVELS[this.evLevel].label}` }, h('i.gang-mark'), 'Gang') : null,
      medal || won ? h('span.ev-badges', {}, medal ? h(`span.ev-medal.${medal}`, { title: `${medal} medal` }) : null, won ? h('span.ev-won', { title: `Won against ${won} rivals` }, '1st') : null) : null,
      h('span.ev-card-body', {},
        h('b.ev-name', {}, e.name),
        h('span.ev-meta', {}, `${(e.length / 1000).toFixed(1)} km`, h(`span.ev-diff.d${diff}`, { title: `Difficulty: ${DIFFICULTY_LABELS[diff]}` }, h('i'), h('i'), h('i'), h('i')), h('span.ev-best', {}, best[e.id] !== undefined ? fmt(best[e.id]) : '')),
        h('span.ev-reward', {}, rupees(e.reward[0]))),
      );
      return card;
    });
    const grid = h('div.ev-grid', { role: 'list' }, ...cards);
    const seg = <T extends string>(k: string, opts: [T, string, string?][], cur: T, set: (v: T) => void) =>
      h('div.ui-seg', { role: 'tablist' }, ...opts.map(([v, l, n]) =>
        h(`button${v === cur ? '.on' : ''}`, { role: 'tab', ariaSelected: String(v === cur), 'data-k': `${k}:${v}`, onclick: () => { set(v); this.render(`${k}:${v}`); } }, l, n ? h('span.count', {}, n) : null)));
    const zoneSeg = seg('evz', ZONES.map((z) => [z.id, z.id === 'starter' ? 'Old Delhi' : z.name.split(/ [&(]/)[0].replace(' Road', ''), String((z.id === g.zone ? this.prog.events : frozenEvents(z.id)).length)] as [string, string, string]), zone, (v) => {
      this.evZone = v;
      this.evSel = null;
    });
    const kindSeg = seg('evk', kinds.map(([v, l]) => [v, l, String(all.filter((e) => v === 'all' || (v === 'race' ? RACEABLE[e.kind] : e.kind === v)).length)] as [typeof this.evKind, string, string]), this.evKind, (v) => {
      this.evKind = v;
      this.evSel = null;
    });
    const cleared = all.filter((e) => best[e.id] !== undefined).length;
    const zname = ZONES.find((z) => z.id === zone)?.name ?? zone;
    return this.panel('lg', '.events', 'Events', `${cleared} of ${all.length} raced · ${zname}`, [
      h('div.ev-bar', {}, zoneSeg, kindSeg),
      h('div.ev-layout', {}, list.length ? grid : h('p.ui-hint', {}, 'No events of this kind on this map.'), detail),
    ]);
  }

  /** The picked event: big route map, facts, medal times, rival tier and the start buttons. */
  private eventDetail(e: EventDef, here: boolean, zone: string): Node[] {
    const g = this.game;
    const p = g.car.position;
    const b = g.save.data.best[e.id];
    const diff = eventDifficulty(e);
    const timed = e.kind === 'rush' || e.kind === 'delivery';
    const dist = Math.hypot(e.start.x - p.x, e.start.z - p.z);
    const zname = ZONES.find((z) => z.id === zone)?.name ?? zone;
    const raceable = RACEABLE[e.kind];
    const lv = BOT_LEVELS[this.evLevel];
    const w = botWins()[e.id] ?? {};
    const gangs = gangCars(e, this.evLevel);
    const fact = (l: string, v: Node | string) => h('div', {}, h('dt', {}, l), h('dd', {}, v));
    const go = (level: BotLevel | null) => {
      if (!here) {
        // Another map: load it, then start there.
        localStorage.setItem('carwala.pendingEvent', `${e.id}|${level ?? ''}`);
        g.minimap.onZone(zone);
        return;
      }
      this.show(null);
      void this.prog.startEvent(e, undefined, level);
    };
    const acts: Node[] = [];
    if (raceable) {
      acts.push(
        h('div.ev-rivals', {},
          h('span.ev-rivals-label', {}, 'Rivals'),
          h('div.ui-seg', { role: 'radiogroup', ariaLabel: 'Rival difficulty' }, ...BOT_LEVEL_IDS.map((l) =>
            h(`button${l === this.evLevel ? '.on' : ''}`, { role: 'radio', ariaChecked: String(l === this.evLevel), 'data-k': `lvl:${l}`, title: BOT_LEVELS[l].blurb, onclick: () => { this.evLevel = l; this.render(`lvl:${l}`); } },
              BOT_LEVELS[l].label, w[l] ? h('span.count', {}, w[l] === 1 ? '★' : `${w[l]}`) : null))),
          h('small', {}, `${lv.blurb} · 1st pays ${rupees(Math.round((e.reward[0] * lv.pay) / 10) * 10)}`),
          gangs ? h('p.ev-d-gang', {}, h('i.gang-mark'), h('span', {}, `${gangs === 1 ? 'A gang car is' : `${gangs} gang cars are`} in this one, and they barge. Win for `, h('b', {}, `+${rupees(gangBonus(e, this.evLevel, lv.pay))}`))) : null),
        h('div.ev-acts', {},
          h('button.ui-btn.primary', { 'data-k': 'race', 'data-primary': '', onclick: () => go(this.evLevel) }, here ? `Race ${lv.count} rivals` : 'Travel & race'),
          h('button.ui-btn', { 'data-k': 'solo', onclick: () => go(null) }, 'Solo · time'),
          here ? h('button.ui-btn.ghost', { 'data-k': 'gps', title: 'Set a waypoint to the start', onclick: () => { this.show(null); g.setWaypoint({ x: e.start.x, z: e.start.z }); g.hud.toast(`GPS set: ${e.name}`); } }, 'GPS') : null),
      );
    } else {
      acts.push(h('div.ev-acts', {},
        h('button.ui-btn.primary', { 'data-k': 'start', 'data-primary': '', onclick: () => go(null) }, here ? 'Start' : 'Travel & start'),
        here ? h('button.ui-btn.ghost', { 'data-k': 'gps', title: 'Set a waypoint to the start', onclick: () => { this.show(null); g.setWaypoint({ x: e.start.x, z: e.start.z }); g.hud.toast(`GPS set: ${e.name}`); } }, 'GPS') : null));
    }
    return [
      eventPreview(e, here ? g.graph : null, 'big'),
      h('div.ev-d-head', {},
        h(`span.ev-tag.k-${e.kind}`, {}, EVENT_LABELS[e.kind]),
        h('span.ev-d-where', {}, here ? (dist < 950 ? `${Math.round(dist / 10) * 10} m away` : `${(dist / 1000).toFixed(1)} km away`) : `On ${zname}`)),
      h('h3.ev-d-name', {}, e.name),
      h('p.ev-d-blurb', {}, EVENT_BLURBS[e.kind]),
      h('dl.ev-d-stats', {},
        fact('Length', `${(e.length / 1000).toFixed(1)} km`),
        fact(e.kind === 'rush' ? 'Checkpoints' : 'Laps', e.kind === 'rush' ? String(e.checkpoints.length) : String(e.laps)),
        fact('Difficulty', h(`span.ev-diff.d${diff}`, {}, h('i'), h('i'), h('i'), h('i'), h('em', {}, DIFFICULTY_LABELS[diff]))),
        fact('Prize', rupees(e.reward[0])),
        timed ? fact('Time limit', fmtShort(e.medals[2])) : fact('Gold', fmtShort(e.medals[0])),
        timed ? fact('Gold', fmtShort(e.medals[0])) : fact('Silver', fmtShort(e.medals[1])),
        fact('Your best', b !== undefined ? h('span', {}, fmt(b), this.medalOf(e) ? h(`span.ev-medal.${this.medalOf(e)}`) : null) : '—'),
        fact('Map', zname.split(' & ')[0])),
      ...acts,
    ];
  }

  private settingsScreen() {
    const s = this.settings;
    const g = this.game;
    const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
      s[k] = v;
      g.applySettings();
      g.save.touch();
      this.render(`set:${String(k)}`);
    };
    const select = <K extends keyof Settings>(k: K, opts: [Settings[K], string][]) =>
      h('select.ui-select', { 'data-k': `set:${String(k)}`, onchange: (e: Event) => set(k, opts[(e.target as HTMLSelectElement).selectedIndex][0]) },
        ...opts.map(([v, l]) => h('option', { selected: v === s[k] }, l)));
    const toggle = <K extends keyof Settings>(k: K) =>
      h('input.ui-toggle', { type: 'checkbox', role: 'switch', checked: !!s[k], 'data-k': `set:${String(k)}`, onchange: (e: Event) => set(k, (e.target as HTMLInputElement).checked as Settings[K]) });
    // A slider with its value beside it, updated while dragging.
    const range = <K extends keyof Settings>(k: K, min: number, max: number, step: number, show: (v: number) => string = (v) => `${v.toFixed(1)}×`) => {
      const out = h('output', {}, show(Number(s[k])));
      const input = h('input.ui-range', {
        type: 'range', min, max, step, value: s[k], 'data-k': `set:${String(k)}`,
        oninput: (e: Event) => {
          const v = Number((e.target as HTMLInputElement).value);
          out.textContent = show(v);
          (e.target as HTMLInputElement).style.setProperty('--fill', `${((v - min) / (max - min)) * 100}%`);
        },
        onchange: (e: Event) => set(k, Number((e.target as HTMLInputElement).value) as Settings[K]),
      });
      input.style.setProperty('--fill', `${((Number(s[k]) - min) / (max - min)) * 100}%`);
      return h('span.range', {}, input, out);
    };
    const row = (label: string, ctl: Node, hint?: string) => h('label.set-row', {}, h('span.set-label', {}, label, hint ? h('small', {}, hint) : null), ctl);
    const q: [Quality, string][] = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']];
    const first = select('quality', q);
    first.dataset.autofocus = '';
    return this.panel('lg', '.settings', 'Settings', 'Saved as you change them', [
      h('div.set-cols', {},
        h('div', {},
          h('h3.ui-group', {}, 'Graphics'),
          row('Quality', first, 'Shadows, bloom, resolution; ambient occlusion on High and up'),
          row('Anti-aliasing', select('antialias', [['sharp', 'Sharp (SMAA)'], ['smooth', 'Smooth (TAA)']]), 'Smooth is steadier but softer'),
          row('Dynamic resolution', toggle('dynamicRes'), 'Keeps 60 fps'),
          row('Performance overlay', toggle('showPerf')),
          h('h3.ui-group', {}, 'Sound'),
          row('Volume', range('volume', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`)),
          row('Menu music', range('music', 0, 1, 0.05, (v) => (v === 0 ? 'Off' : `${Math.round(v * 100)}%`)), 'The beat on the title screen'),
          row('Online voices', toggle('onlineVoices'), 'Only for lines with no recorded voice. Sends that line to Google text-to-speech.'),
          h('h3.ui-group', {}, 'Accessibility'),
          row('Subtitles for NPCs', toggle('subtitles')),
          row('Colour-blind HUD', toggle('colorblind'), 'Blue and orange markers'),
          h('h3.ui-group', {}, 'Controller'),
          row('Vibration', select('vibration', [[0, 'Off'], [0.4, 'Light'], [0.7, 'Normal'], [1, 'Strong']]), 'Crashes, landings, kerbs, rough road, wheelspin, ABS, gear changes'),
        ),
        h('div', {},
          h('h3.ui-group', {}, 'Cheats'),
          h('div.set-row', {}, h('span.set-label', {}, 'Money', h('small', {}, `You have ${rupees(g.save.data.coins)}`)),
            h('button.ui-btn', { 'data-k': 'cheat:money', onclick: () => { this.prog.addCoins(MONEY_CHEAT); g.save.touch(); this.render('cheat:money'); } }, `Add ${rupees(MONEY_CHEAT)}`)),
          h('h3.ui-group', {}, 'Driving'),
          row('Assists', select('preset', [[0, 'Arcade'], [1, 'Simulation'], [2, 'Drift']])),
          row('Manual gearbox', toggle('manual')),
          h('h3.ui-group', {}, 'City'),
          row('Street language', select('streetTalk', [['clean', 'Clean'], ['dilli', 'Dilli (rude)'], ['gaali', 'Full gaali (18+)']]), 'What NPCs shout when you hit or cut them off'),
          row('Traffic', range('trafficDensity', 0, 1.6, 0.1, (v) => (v === 0 ? 'Off' : `${v.toFixed(1)}×`))),
          row('Pedestrians', range('crowdDensity', 0, 1.6, 0.1, (v) => (v === 0 ? 'Off' : `${v.toFixed(1)}×`))),
          row('Weather', select('weather', [['cycle', 'Changing'], ...WEATHER_KINDS.map((w) => [w, WEATHER_LABELS[w]] as [Settings['weather'], string])])),
          row('Day length', select('timeScale', [[0, 'Time stopped'], [0.5, '48 min'], [1, '24 min'], [2, '12 min'], [6, '4 min']]), 'Real minutes per day'),
        ),
      ),
    ], [h('button.ui-btn.ghost', { 'data-k': 'controls', onclick: () => this.show('controls') }, 'Controls…'), h('button.ui-btn.ghost', { 'data-k': 'data', onclick: () => this.show('data') }, 'Data & downloads…')]);
  }

  private controls() {
    const b = this.game.input.bindings;
    const rows = (Object.keys(BINDING_LABELS) as (Control | Action)[]).map((k, i) =>
      h('div.key-row', {},
        h('span', {}, BINDING_LABELS[k]!),
        h(`button.key${this.rebinding === k ? '.wait' : ''}`, { 'data-k': `bind:${k}`, ...(i === 0 ? { 'data-autofocus': '' } : {}), onclick: () => { this.rebinding = k; this.render(`bind:${k}`); } },
          this.rebinding === k ? 'Press a key…' : b[k].map(keyName).join(' / ')),
      ));
    return this.panel('lg', '.controls', 'Controls', 'Click a key to change it', [
      h('div.key-grid', {}, ...rows),
      h('p.ui-hint', {}, 'Controller: RT throttle · LT brake · stick steer · A handbrake · B nitro · X camera · Y reset · LB/RB gears · Menu pauses · View map. In menus the D-pad moves, A selects, B goes back. Touch controls appear on phones.'),
    ], [h('button.ui-btn.ghost', { 'data-k': 'reset-keys', onclick: () => { this.settings.keys = {}; this.game.input.setBindings({}); this.game.refreshKeyHints(); this.game.save.touch(); this.render('reset-keys'); } }, 'Reset to defaults')]);
  }

  private dataScreen() {
    const save = this.game.save;
    const file = h('input', { type: 'file', accept: 'application/json', style: { display: 'none' } }) as HTMLInputElement;
    file.onchange = async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        await save.importFile(f);
        location.reload();
      } catch {
        this.game.hud.toast('That file is not a Carwala save');
      }
    };
    return this.panel('sm', '.data', 'Save data', null, [
      h('p.ui-text', {}, 'Your progress saves in this browser automatically. Export it to move to another browser or keep a backup.'),
      h('div.ui-stack', {},
        h('button.ui-btn', { 'data-k': 'export', 'data-autofocus': '', onclick: () => save.exportFile() }, 'Export save file'),
        h('button.ui-btn', { 'data-k': 'import', onclick: () => file.click() }, 'Import save file'),
        file,
        h('button.ui-btn.danger', { 'data-k': 'wipe', onclick: async () => {
          if (!confirm('Delete all progress (coins, cars, records)? This cannot be undone.')) return;
          await save.reset();
          location.reload();
        } }, 'Delete all progress')),
      dataResourcesRow(),
    ]);
  }
}

/**
 * Hidden cheat, GTA style: type PAISABOLTAHAI ("money talks") for ₹5,00,000. Works in every
 * build, best typed with the pause menu open (Esc): there the letters do nothing else. While
 * driving it works too, but P, T and H still do their usual jobs on the way.
 */
/** What the typed code and the button in Settings each add. */
const MONEY_CHEAT = 500000;
const CHEATS: { code: string; run: (game: Game, prog: Progression) => void }[] = [
  {
    code: 'paisabolta' + 'hai',
    run: (game, prog) => {
      prog.addCoins(MONEY_CHEAT);
      game.hud.toast(`Cheat activated · +${rupees(MONEY_CHEAT)}`, 3);
    },
  },
];

export function devCheats(game: Game, prog: Progression) {
  const longest = Math.max(...CHEATS.map((c) => c.code.length));
  let buf = '';
  const prev = game.input.onKey;
  game.input.onKey = (code) => {
    if (code.startsWith('Key')) {
      buf = (buf + code.slice(3).toLowerCase()).slice(-longest);
      for (const c of CHEATS)
        if (buf.endsWith(c.code)) {
          c.run(game, prog);
          buf = '';
          return true;
        }
      // Paused: a letter that carries a code on is swallowed, so it changes nothing else.
      if (game.paused && CHEATS.some((c) => [...Array(c.code.length).keys()].some((n) => buf.endsWith(c.code.slice(0, n + 1))))) return true;
    }
    return prev?.(code) ?? false;
  };
}
