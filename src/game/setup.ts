import type { Game } from './Game';
import { Progression } from './Progression';
import { MetroRide } from '../ui/MetroRide';
import { Alerts } from '../ui/Alerts';
import { Weapons } from './Weapons';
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
  const menu = new Menu(game, prog, garage);
  devCheats(game, prog);
  const net = new Net(game, prog, import.meta.env.VITE_SERVER ?? '');
  prog.ghostSource = (id) => net.ghost(id);
  menu.extra.push({ label: 'Online', run: () => menu.show('online') });
  // The HUD's Garage button (and V): the full garage from anywhere, but not mid-event.
  game.openGarage = () => {
    if (garage.open || game.paused) return;
    if (prog.active) {
      game.hud.toast('Finish or quit the event first', 2.5);
      return;
    }
    if (game.minimap.bigOpen) game.minimap.toggleBig();
    game.paused = true;
    garage.show();
  };
  // Seams: no driving into the next map mid-event, or out of a private room or race session's map.
  game.seamLock = () => {
    if (prog.active && prog.state !== 'done') return 'Finish or quit the event to drive on';
    if (net.status !== 'offline' && net.code) return `Room ${net.code} stays on this map`;
    if (net.status !== 'offline' && net.mode === 'race') return 'Race sessions stay on this map';
    return null;
  };
  game.zoneHooks.push(() => prog.setZone(), () => net.zoneChanged());
  menu.onlinePanel = () => onlinePanel(net, menu, prog);
  menu.onOnline = () => menu.show('online');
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
  game.minimap.loadRestSoon();
  garage.prebuildSoon();
  game.gangs.suvSoon();
  menu.show('title');
  loading.classList.add('done');
  setTimeout(() => loading.remove(), 600);
  net.start();
  return { prog, garage, menu, net };
}
