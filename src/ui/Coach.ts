import type { Game } from '../game/Game';
import type { Progression } from '../game/Progression';
import { S } from '../sim/SimBridge';
import { h, keyName } from './dom';
import './coach.css';

/** One hint: what it teaches, the keys, pad buttons and touch wording, and when it's learnt. */
interface Step {
  keys: () => string[];
  pad: string[];
  touch: string;
  text: string;
  done: (c: Coach, dt: number) => boolean;
  /** Gone after this long whether it was tried or not (nothing here is worth nagging about). */
  max: number;
}

/**
 * A newcomer's first drive: one short line at a time, each leaving as soon as it's been done.
 * Shown once per save, never over a menu or in an event; the cross ends it for good.
 */
export class Coach {
  private el: HTMLDivElement;
  private body: HTMLDivElement;
  private i = -1;
  private t = 0;
  private held = 0;
  private gap = 0.8;
  private device = '';
  private stop: (() => void) | null = null;
  private steps: Step[];

  constructor(readonly game: Game, private prog: Progression) {
    this.body = h('div.coach-body');
    this.el = h('div.coach.hidden', { role: 'status' }, this.body,
      h('button.coach-x', { type: 'button', ariaLabel: 'Skip the hints', title: 'Skip the hints', onclick: () => this.finish(), html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>' }));
    const inp = game.input;
    const k = (...a: (keyof typeof inp.bindings)[]) => a.map((x) => (inp.bindings[x][0] ? keyName(inp.bindings[x][0]) : '?'));
    const speed = () => game.sim.curr[S.speed];
    this.steps = [
      { keys: () => k('throttle'), pad: ['RT'], touch: 'Hold <b>Gas</b> to drive', text: 'to drive', max: Infinity, done: () => speed() > 6 },
      { keys: () => k('left', 'right'), pad: ['Left stick'], touch: 'The <b>arrows</b> steer', text: 'to steer', max: 25, done: (c, dt) => (c.held += Math.abs(inp.steer) > 0.5 ? dt : 0) > 0.5 },
      { keys: () => k('brake'), pad: ['LT'], touch: '<b>Brake</b> also reverses once stopped', text: 'to brake, and to reverse once stopped', max: 20, done: (c, dt) => (c.held += inp.brake > 0.3 ? dt : 0) > 0.4 },
      { keys: () => k('handbrake'), pad: ['A'], touch: '<b>Drift</b> in a turn slides the back round. Drifts pay', text: 'in a turn slides the back round. Drifts pay', max: 14, done: (c, dt) => (c.held += inp.handbrake ? dt : 0) > 0.4 },
      { keys: () => k('map'), pad: ['View'], touch: 'The <b>map</b> button: pick a place, or drive to a race flag', text: 'opens the map: pick a place, or drive to a race flag', max: 12, done: () => game.minimap.bigOpen },
      { keys: () => k('pause'), pad: ['Menu'], touch: '<b>Pause</b> has races, the garage and settings', text: 'has races, the garage and settings', max: 10, done: () => game.paused },
    ];
    // (Read after the save has loaded; `hooks` has no remove, so the hook just does nothing once finished.)
    if (!game.save.data.coached) {
      let on = true;
      this.stop = () => (on = false);
      game.hooks.frame.push((dt) => on && this.update(dt));
      document.body.append(this.el);
    }
  }

  private update(dt: number) {
    const g = this.game;
    // Whatever a hint opens (the map, the menu) finishes it, so ask before hiding for it.
    const cur = this.steps[this.i];
    if (cur && this.gap <= 0) {
      if (!g.paused && !g.minimap.bigOpen) this.t += dt;
      if (cur.done(this, dt) || this.t > cur.max) {
        this.el.classList.remove('show');
        document.body.classList.remove('coaching');
        this.gap = 1.2;
        this.t = this.held = 0;
        if (this.i === this.steps.length - 1) return this.finish();
      }
    }
    const busy = g.paused || g.indoors || g.minimap.bigOpen || this.prog.busy;
    if (busy !== this.el.classList.contains('hidden')) {
      this.el.classList.toggle('hidden', busy);
      document.body.classList.toggle('coaching', !busy && this.el.classList.contains('show'));
    }
    if (busy) return;
    if (this.gap > 0) {
      this.gap -= dt;
      if (this.gap <= 0) {
        this.i++;
        this.draw();
        this.el.classList.add('show');
        document.body.classList.add('coaching');
      }
      return;
    }
    const dev = g.input.usingGamepad ? 'pad' : g.input.usingTouch ? 'touch' : 'keys';
    if (dev !== this.device) this.draw();
  }

  private draw() {
    const inp = this.game.input, s = this.steps[this.i];
    this.device = inp.usingGamepad ? 'pad' : inp.usingTouch ? 'touch' : 'keys';
    if (this.device === 'touch') this.body.replaceChildren(h('span', { html: s.touch }));
    else this.body.replaceChildren(...(this.device === 'pad' ? s.pad : s.keys()).map((c) => h('kbd', {}, c)), h('span', {}, s.text));
  }

  private finish() {
    this.stop?.();
    this.el.remove();
    this.game.save.data.coached = true;
    this.game.save.touch();
  }
}
