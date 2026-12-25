import './style.css';
import './ui/touch.css';
import * as THREE from 'three/webgpu';
import { FixedLoop } from './core/FixedLoop';
import { SimBridge, S } from './sim/SimBridge';
import { Input } from './input/Input';
import { createRenderer } from './render/createRenderer';
import { CarView } from './car/CarView';
import { CameraRig, CAMERA_LABELS } from './camera/CameraRig';
import { CarAudio } from './audio/CarAudio';
import { Hud } from './ui/Hud';
import { PerfOverlay } from './ui/PerfOverlay';
import { Game, SIM_HZ } from './game/Game';
import { SaveStore } from './game/Save';
import { WORLD } from './world/zones';
import { prefetchMap } from './world/mapJson';
import { defaultLook } from './cars/CarModel';
import { setupGame } from './game/setup';
import { CARS, carById, isRide } from './cars/catalog';
import { loadCar, loadFar } from './cars/baked';
import { Splash } from './ui/Splash';
import { MenuMusic, bindMenuMusic, preloadMenuTrack } from './audio/MenuMusic';
import { voicePack } from './audio/VoicePack';
import { autoHideCursor } from './ui/cursor';

async function boot() {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
  const loading = document.querySelector<HTMLDivElement>('#loading')!;
  const splash = new Splash(loading);
  autoHideCursor();
  // The title beat: starts on the splash (or at the first tap), stops when driving starts.
  const music = new MenuMusic({ level: () => 0.4 });
  music.attachSplash(loading);
  if (import.meta.env.DEV) Object.assign(window, { carwalaAudio: { music, voicePack } });
  const status = (t: string) => splash.status(t);
  const track = new URLSearchParams(location.search).has('track');
  // The save says which map: its files start downloading while the engine and textures are set up.
  const save = new SaveStore();
  const read = save.load();
  const saved = read.then(() => track || prefetchMap(WORLD.id));
  // The player's car in full, every other car's coarse body (traffic, rivals until theirs land).
  const cars: Promise<unknown> = read.then((): unknown => track || Promise.all([carById(save.data.current).model ? null : loadCar(save.data.current).catch(() => null), loadFar(CARS.filter((c) => !c.model && !isRide(c)).map((c) => c.id))]));
  void Promise.allSettled([saved, cars]).then(preloadMenuTrack);
  const [r, sim] = await Promise.all([createRenderer(canvas), SimBridge.load(1 / SIM_HZ)]);

  // `?track` keeps the Phase 1 physics test ground for tuning.
  if (track) {
    music.setWanted(false);
    await testTrack(r.renderer, r.backend, sim);
    loading.remove();
    return;
  }

  await saved;
  music.host.level = () => save.data.settings.volume * save.data.settings.music;
  splash.setZone(save.data.zone);
  const game = new Game(r, sim, save);
  // HD voices, once downloaded, replace the built-in barks and metro clips.
  voicePack.attach(game.city);
  await game.load(status, cars);
  splash.status('Waking up the traffic…');
  splash.progress(0.92);
  const parts = await setupGame(game, loading);
  bindMenuMusic(music, game, parts.menu, parts.garage);
  splash.finish();
  if (import.meta.env.DEV) Object.assign(window, { carwala: { game, sim, renderer: r.renderer, save, ...parts } });
  // Dev only: `?studio=thar` (or `studio('thar', angle)` in the console) parks the camera on one car in clear daylight.
  if (import.meta.env.DEV) {
    const g = game as unknown as Record<string, any>;
    const studio = (id: string, ang = 0.6, dist = 5.6, h = 0.7) => {
      const d = save.data;
      if (!d.owned[id]) return 'no such car';
      d.current = id;
      g.applyCurrentCar();
      g.env.state.hours = 10.5;
      g.env.setWeather('clear');
      g.traffic.density = 0;
      g.traffic.clear();
      g.crowd.density = 0;
      g.crowd.clear();
      g.rig.update = () => {
        const c = g.camera, p = g.car.position, yaw = g.carYaw + ang;
        c.position.set(p.x + Math.sin(yaw) * dist, p.y + h, p.z + Math.cos(yaw) * dist);
        c.lookAt(p.x, p.y + 0.1, p.z);
      };
      document.querySelectorAll<HTMLElement>('.event-prompt,.subtitle').forEach((e) => (e.style.display = 'none'));
      return 'ok';
    };
    Object.assign(window, { studio });
    const q = new URLSearchParams(location.search).get('studio');
    if (q) {
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter' }));
      setTimeout(() => studio(q, Number(new URLSearchParams(location.search).get('ang') ?? 0.6)), 1500);
    }
  }
}

/** The Phase 1 test ground: flat surfaces, kerbs and bumps, with the tuning panel. */
async function testTrack(renderer: THREE.WebGPURenderer, backend: 'WebGPU' | 'WebGL2', sim: SimBridge) {
  const { buildTestTrack } = await import('./world/TestTrack');
  const scene = new THREE.Scene();
  const haze = new THREE.Color(0xc9c2b4);
  scene.background = haze;
  scene.fog = new THREE.Fog(haze, 120, 900);
  scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x6b5a48, 1.1));
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.position.set(-60, 110, -40);
  scene.add(sun);
  buildTestTrack(scene, sim, renderer);
  const car = new CarView(scene);
  const def = carById('kitsune');
  car.build(def, defaultLook(def), sim.carInfo);
  scene.add(car.root);
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 2500);
  const rig = new CameraRig(camera);
  rig.seat = () => car.seat;
  const view = { night: 0, rain: 0, haze };
  const input = new Input();
  const audio = new CarAudio();
  input.onGesture = () => audio.start();
  const hud = new Hud();
  const perf = new PerfOverlay(backend);
  // The tuning panel (and lil-gui) loads only for the test track, not with the game.
  const { TuningPanel } = await import('./ui/TuningPanel');
  const tuning = new TuningPanel(sim);
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });
  const loop = new FixedLoop(1 / SIM_HZ, {
    beforeSteps(dt) {
      input.update(dt);
      const a = input.actions;
      if (a.reset) {
        sim.resetCar();
        rig.snap();
      }
      if (a.camera) hud.toast(`Camera: ${CAMERA_LABELS[rig.cycle()]}`);
      if (a.perf) perf.toggle();
      if (a.tuning) tuning.toggle();
      if (a.preset) hud.toast(`Preset: ${tuning.nextPreset()}`);
      if (a.shiftUp) sim.shift(1);
      if (a.shiftDown) sim.shift(-1);
      sim.setInput(input.throttle, input.brake, input.steer, input.handbrake);
    },
    step: () => sim.step(),
    render(alpha, dt) {
      car.update(sim.prev, sim.curr, alpha, dt, { night: false, braking: sim.curr[S.brake] > 0.1 });
      rig.update(dt, car.position, car.quaternion, sim.curr[S.speed], sim.curr[S.bodySlip]);
      car.cabin.update(dt, rig.inside, sim.curr, view);
      hud.update(sim.curr, dt);
      tuning.update(sim.curr);
      audio.update(sim.curr, input.horn);
      renderer.render(scene, camera);
    },
    afterFrame(t) {
      perf.record(t, { drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles, width: innerWidth, height: innerHeight });
    },
  });
  loop.start();
}

boot().catch((err) => {
  console.error(err);
  const loading = document.querySelector<HTMLDivElement>('#loading');
  if (loading) {
    loading.textContent = `Couldn't start: ${err instanceof Error ? err.message : String(err)}`;
    loading.classList.add('error');
  }
});
