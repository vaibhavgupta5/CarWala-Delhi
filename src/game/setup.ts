import { Airport } from '../world/Airport';
import { SpeedRun } from './SpeedRun';
import type { Game } from './Game';
import { Progression } from './Progression';
import { MetroRide } from '../ui/MetroRide';
import { Alerts } from '../ui/Alerts';
import { Weapons } from './Weapons';
import { Wading } from './Wading';
import { Coach } from '../ui/Coach';
import { Garage, applyHorn } from '../ui/Garage';
import { Menu, devCheats } from '../ui/Menu';
import { Net } from '../net/Net';
import { onlinePanel } from '../net/OnlinePanel';

/** Wires menus, garage, events and progression onto a loaded game, then starts it. */
export async function setupGame(game: Game, loading: HTMLElement) {
  const prog = new Progression(game);
  const garage = new Garage(game);
  // The horn fitted in the garage re-pitches the car's horn after every rebuild.
  const applyCar = game.applyCurrentCar.bind(game);
  game.applyCurrentCar = () => {
    applyCar();
    applyHorn(game);
  };
  applyHorn(game);
  new MetroRide(game, prog);
  // Damage warning / roadside repair and the stuck button; the gun truck's roof gun.
  new Alerts(game, prog);
  new Weapons(game, prog);
  const wading = (game.wading = new Wading(game));
  game.weapons!.fx.water = (x, y, z, power) => wading.struck(x, y, z, power);
  new Coach(game, prog);
  // The airport's planes and its runway speed run (before game.start, so they are ready on the loading screen).
  const airport = new Airport({
    sim: game.sim, scene: game.scene, camera: game.camera, renderer: game.r.renderer, env: game.env, hitTakers: game.hitTakers, hooks: game.hooks, audio: game.audio,
    get paused() { return game.paused; }, get frozen() { return game.frozen; },
  });
  game.hooks.frame.push((dt) => {
    airport.update(dt, game.car.position.x, game.car.position.z);
    // The radar and the big map show its planes, the big map from anywhere in the city.
    game.minimap.planes = airport.planes;
    if (game.minimap.bigOpen) airport.peek();
  });
  const speedRun = new SpeedRun(game, prog, airport);
  // Level crossings and tolls (which stand open and charge nothing in events and speed runs).
  game.bundle.gates.play(game, () => speedRun.running || (!!prog.active && prog.state !== 'done'), (fee) => prog.addCoins(-fee));
  const menu = new Menu(game, prog, garage);
  devCheats(game, prog);
  const net = new Net(game, prog, import.meta.env.VITE_SERVER ?? '');
  prog.ghostSource = (id) => net.ghost(id);
  // The HUD's Garage button (and V): the full garage from anywhere, but not mid-event.
  game.openGarage = () => {
    if (garage.open || game.paused) return;
    if (prog.state === 'done') prog.dismissResult();
    if (prog.active) {
      game.hud.toast('Finish or quit the event first', 2.5);
      return;
    }
    if (game.minimap.bigOpen) game.minimap.toggleBig();
    game.paused = true;
    garage.show();
  };
  game.shared = () => net.status === 'online';
  // Another tab or app in front: stop where you are (a race too), go quiet, and write the save now.
  document.addEventListener('visibilitychange', () => {
    game.audio.background(document.hidden);
    if (!document.hidden) return;
    if (!game.paused && !game.minimap.bigOpen && !game.shared()) menu.show('pause');
    void game.save.flush();
  });
  addEventListener('pagehide', () => void game.save.flush());
  game.travelLock = () => (prog.active && prog.state !== 'done' ? 'Finish or quit the event first' : null);
  menu.onlinePanel = () => onlinePanel(net, menu, prog);
  // Online shows on the title and pause menus once a game server answers (asked again on each visit).
  const online = { label: 'Online', run: () => menu.show('online') };
  menu.findServer = async () => {
    const up = await net.serverUp();
    if (up === !!menu.onOnline) return;
    menu.onOnline = up ? online.run : null;
    menu.extra = up ? [online] : [];
    menu.refresh();
  };
  // From the room badge or an invite: open Online over the game (pause), or over the title.
  net.openPanel = () => {
    if (garage.open) garage.hide();
    // Back from Online returns to the menu it was opened over.
    if (menu.screen !== 'title') menu.show('pause');
    menu.show('online');
  };
  // Other drivers on the maps: travel to one.
  game.minimap.onPlayer = async (id) => {
    if (!(await net.goTo(id))) game.hud.toast("They haven't started driving yet");
  };
  game.minimap.roomLabel = () => net.code;
  // Players joining or leaving refresh the Online screen while it's open.
  // Not while you're typing in it (try again shortly), and keep the scroll position.
  let retry = 0;
  net.onChange = () => {
    if (menu.screen !== 'online') return;
    const a = document.activeElement;
    if (a instanceof HTMLInputElement && menu.el.contains(a) && a.value) {
      clearTimeout(retry);
      retry = window.setTimeout(() => net.onChange(), 1500);
      return;
    }
    const top = menu.el.querySelector('.online')?.scrollTop ?? 0;
    menu.show('online');
    const panel = menu.el.querySelector('.online');
    if (panel) panel.scrollTop = top;
  };
  game.menuClose = () => {
    if (garage.open) garage.hide();
    menu.show(null);
  };
  await game.start();
  menu.show('title');
  loading.classList.add('done');
  setTimeout(() => loading.remove(), 600);
  // The rest behind the menu, one thing after another.
  void game.warmRest().catch((e) => console.warn(e)).then(() => {
    garage.prebuildSoon();
    game.gangs.suvSoon();
  });
  net.start();
  return { prog, garage, menu, net };
}
