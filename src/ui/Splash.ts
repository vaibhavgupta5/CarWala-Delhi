import { ZONES } from '../world/zones';

const TIPS = [
  'Press Tab for the map: fast travel, PIN codes and your friends.',
  'Play online: make a room and send your friends the 5-letter code.',
  'Click a friend on the big map to drive in right behind them.',
  'Near misses, drifts and pickups all pay out.',
  'Cows do not move for you. Plan accordingly.',
  'Hold Shift for nitro.',
  'Press R to put the car back on its wheels.',
  'Press Y in an online room to chat.',
  'Enter starts an event when you are on its marker, or opens the garage at one.',
  'Settings → Street language: Clean, Dilli, or Full gaali.',
  'The metro is quicker than the Ring Road at rush hour. Press F at a station.',
];

/** Loading steps and how far along each one is. */
const STEPS: [RegExp, number][] = [
  [/engine/i, 0.08],
  [/loading/i, 0.3],
  [/car/i, 0.62],
  [/stream/i, 0.8],
];

/**
 * The loading splash in index.html: themes it for the map being loaded, rotates tips, and moves
 * the progress bar on each loading step. `finish()` fills the bar before the screen fades.
 */
export class Splash {
  private tipTimer = 0;
  private tipIdx = Math.floor(Math.random() * TIPS.length);

  constructor(private el: HTMLElement) {
    this.showTip();
    this.tipTimer = window.setInterval(() => this.nextTip(), 4500);
    this.progress(0.04);
  }

  setZone(id: string) {
    this.el.dataset.zone = id;
    // The splash colours key off <html data-zone>; index.html sets it from this mirror before the
    // first paint, so the next load opens straight on the right poster.
    document.documentElement.dataset.zone = id;
    try {
      localStorage.setItem('carwala.zone', id);
    } catch {
      /* private mode: the poster just starts on Old Delhi */
    }
    // The menus and garage take the same colours as the poster (--t-* in style.css).
    document.body.dataset.zone = id;
    const z = this.el.querySelector('.sp-zone');
    const name = ZONES.find((x) => x.id === id)?.name;
    if (z && name) z.textContent = name;
  }

  status(text: string) {
    const s = this.el.querySelector('.load-status');
    if (s) s.textContent = text;
    const step = STEPS.find(([re]) => re.test(text));
    if (step) this.progress(step[1]);
  }

  progress(f: number) {
    const bar = this.el.querySelector<HTMLElement>('.sp-bar div');
    if (bar) bar.style.width = `${Math.round(Math.min(1, f) * 100)}%`;
  }

  finish() {
    this.progress(1);
    this.status('Ready');
    clearInterval(this.tipTimer);
  }

  private showTip() {
    const span = this.el.querySelector('.sp-tip span');
    if (span) span.textContent = TIPS[this.tipIdx % TIPS.length];
  }

  private nextTip() {
    const span = this.el.querySelector('.sp-tip span');
    if (!span) return clearInterval(this.tipTimer);
    span.classList.add('fade');
    setTimeout(() => {
      this.tipIdx++;
      this.showTip();
      span.classList.remove('fade');
    }, 400);
  }
}
