import { hitDamage } from './damage';
import * as THREE from 'three/webgpu';
import { FixedLoop } from '../core/FixedLoop';
import { SimBridge, S } from '../sim/SimBridge';
import { Input } from '../input/Input';
import type { BreakEvent } from '../world/delhi/Breakables';
import { runUp, startNear } from '../world/spots';
import type { Rail } from '../world/delhi/Rail';
import type { MetroEntrances } from '../world/delhi/StreetFeatures';
import type { Boundary } from '../world/delhi/Boundary';
import { DelhiWorld } from '../world/delhi/DelhiWorld';
import type { RoadGraph } from '../world/delhi/RoadGraph';
import { openCity, type City } from '../world/City';
import { CarView } from '../car/CarView';
import { CameraRig, CAMERA_LABELS } from '../camera/CameraRig';
import { CarAudio } from '../audio/CarAudio';
import { CityAudio } from '../audio/CityAudio';
import { Hud } from '../ui/Hud';
import { PerfOverlay } from '../ui/PerfOverlay';
import type { TuningPanel } from '../ui/TuningPanel';
import { areaAt } from '../world/zones';
import { AreaTitle } from '../ui/AreaTitle';
import { Minimap } from '../ui/Minimap';
import { wetU } from '../env/Wet';
import { Environment, WEATHER_KINDS, WEATHER_LABELS, type WeatherKind } from '../env/Environment';
import { kindsIn, wake } from '../render/wake';
import { distantSwatch } from '../cars/distant';
import { Post } from '../render/Post';
import { RoutePath } from '../render/RoutePath';
import { CarReflections } from '../render/CarReflections';
import { Traffic } from '../city/Traffic';
import { HitMeter, plough, sweeps, type Body2, type HitTaker } from '../city/contacts';
import { Crowd } from '../city/Crowd';
import { Gangs } from '../city/Gangs';
import { Barks } from '../city/Barks';
import { carById } from '../cars/catalog';
import { applyCar, nitroSpec } from '../cars/upgrades';
import { keyName } from '../input/keyName';
import { SaveStore } from './Save';
import { Haptics } from '../input/Haptics';
import { ControlsCard } from '../ui/ControlsCard';
import type { RendererBundle } from '../render/createRenderer';
import { SkidMarks } from '../render/SkidMarks';
import type { Weapons } from './Weapons';
import type { Wading } from './Wading';
import { comeBackTo, type Guest, type Venue } from './Venue';
import type { CarDef } from '../cars/catalog';
import type { OwnedCar } from '../cars/upgrades';
import { setLanguage } from '../lang/lang';

export const SIM_HZ = 120;
/** The ground slab moves in steps of this many metres: 20 repeats of its texture (createGroundMaterial). */
const GROUND_STEP = 450;

export interface GameHooks {
  /** Runs every rendered frame after the core update (events, progression, UI). In the city only. */
  frame: ((dt: number) => void)[];
  /** Runs before each fixed physics step. In the city only. */
  step: (() => void)[];
  /** Runs every rendered frame wherever the player is: menus, the connection. */
  always: ((dt: number) => void)[];
  /** The player is leaving the city (for the circuit): call off what is going on there and go quiet. */
  leave: (() => void)[];
}

/**
 * Owns the running game: sim, world streaming, city, environment, the
 * player's car and the per-frame loop. Menus, garage, events and
 * multiplayer plug in through `hooks` and the public fields.
 */
export class Game {
  readonly scene = new THREE.Scene();
  // Far enough for the monuments on the skyline (DelhiWorld.skyline).
  readonly camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 2200);
  readonly input = new Input();
  /** Controller rumble from the car's physics. */
  readonly haptics = new Haptics();
  /** Keyboard / controller controls, shown when driving starts (F1 toggles). */
  readonly controls = new ControlsCard();
  readonly rig = new CameraRig(this.camera);
  readonly audio = new CarAudio();
  readonly city = new CityAudio();
  readonly hud = new Hud();
  readonly barks = new Barks();
  readonly perf: PerfOverlay;
  readonly env: Environment;
  readonly post: Post;
  readonly car: CarView;
  readonly reflections: CarReflections;
  readonly hooks: GameHooks = { frame: [], step: [], always: [], leave: [] };
  world!: DelhiWorld;
  /** Trains on the rail and metro lines. */
  rail!: Rail;
  graph!: RoadGraph;
  minimap!: Minimap;
  private metroEntrances: MetroEntrances | null = null;
  traffic!: Traffic;
  crowd!: Crowd;
  /** Gangsters on foot and their black car. */
  gangs!: Gangs;
  tuning: TuningPanel | null = null;
  private menuCamTimer = 0;
  /** Neighbourhood name shown on entering one. */
  private areaTitle!: AreaTitle;
  private wasPaused = false;
  private announced = false;
  private streetSample = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  /** True while the garage studio is up: no weather grade or rain sound indoors. */
  indoors = false;
  /** True while a menu/garage is open: the car is held and input goes to the UI. */
  paused = false;
  /** The pause menu (and what it opens) is up: set by the menu. The title and garage keep the car settling. */
  pauseMenu = false;
  /** A small panel over the road (the metro's) is up: Esc, B or Menu closes it instead of pausing. */
  closePanel: (() => void) | null = null;
  /** Others are playing in this world, so it can't stop for one player's menu. */
  shared: () => boolean = () => false;
  /** The world stands still: behind the pause menu and the big map, unless it is shared. */
  get frozen() {
    if (this.venue) return this.pauseMenu && !this.indoors && !this.venue.live;
    return (this.pauseMenu || this.minimap.bigOpen) && !this.indoors && !this.shared();
  }
  /** Set by events during a race countdown: the car is held on the line (see beforeSteps). */
  holdCar = false;
  /** Where the player is instead of the city (the racing circuit), or null. See Venue.ts. */
  venue: Venue | null = null;
  /** The car being driven when it isn't the player's own (a race car). */
  guest: Guest | null = null;
  /** The circuit race that is open, for the menus. */
  race: import('../race/RaceSession').RaceSession | null = null;
  /** Pays out (or charges) coins: set by Progression's owner in setup.ts. */
  pay: (coins: number) => void = () => {};
  spawnIndex = 0;
  nitro = { amount: 0, active: false };
  /** Slow motion: 1 is real time (a race's finish). Never with others in the world. */
  set timeRate(k: number) {
    if (this.loop) this.loop.rate = this.shared() ? 1 : k;
  }
  /** Collision Δv accumulated over the last frame's steps. */
  private impact = 0;
  private loop!: FixedLoop;
  private waypoint: { x: number; z: number } | null = null;
  private routeTimer = 0;
  private streetTimer = 0;
  private weatherTimer = 0;
  /** A newcomer's first drive opens on a clear morning, which holds for a while. */
  private firstWeather = true;
  /**
   * In an online room you don't host, the room's time and weather (from the host) replace your
   * own clock speed, weather setting and weather cycle. Set and cleared by Net.
   */
  roomSky = false;
  private size = new THREE.Vector2();
  private camDir = new THREE.Vector3();
  private impactLocal = new THREE.Vector3();
  private lastFrameMs = 16;

  constructor(readonly r: RendererBundle, readonly sim: SimBridge, readonly save: SaveStore) {
    this.hud.onMap = () => !this.paused && this.minimap.toggleBig();
    this.hud.onGarage = () => !this.paused && this.openGarage?.();
    this.hud.onControls = () => this.controls.toggle();
    this.hud.onMenu = () => this.input.press('pause');
    const { renderer, backend } = r;
    this.perf = new PerfOverlay(backend);
    this.env = new Environment(renderer, this.scene);
    this.post = new Post(renderer, this.scene, this.camera, this.env.sun);
    this.reflections = new CarReflections(renderer, this.scene);
    this.car = new CarView(this.scene);
    this.car.ray = (ox, oy, oz, dx, dy, dz, max) => this.sim.raycast(ox, oy, oz, dx, dy, dz, max);
    this.scene.add(this.car.root);
    this.scene.add(this.skid.mesh);
    this.audio.onStart = (ctx, out) => {
      this.city.start(ctx, out);
      this.env.startAudio(ctx, out);
      this.barks.duck = (s, to) => {
        this.audio.duck(s, to);
        this.city.duck(s, to);
      };
      this.barks.loudness = (x, z) => this.city.loudness(x, z);
      this.barks.clipPlayer = (url, rate, x, z, loud = 1) => this.city.speakClip(url, rate, x, z, this.barks.volume * loud);
    };
    this.input.onGesture = () => this.audio.start();
  }

  get settings() {
    return this.save.data.settings;
  }

  /** The part of the city the car is in (src/world/zones.ts AREAS). */
  area = 'starter';
  /** The streets, roads, railways and walls. */
  bundle!: City;
  private ground!: THREE.Mesh;

  private streetShaders: Promise<void> = Promise.resolve();

  /** `cars`: the car bodies on their way. */
  async load(progress: (t: string) => void = () => {}, cars?: Promise<unknown>) {
    progress('Loading Delhi…');
    const hooks = {
      wet: (m: THREE.MeshStandardMaterial) => this.env.registerWet(m),
      night: (m: THREE.MeshStandardMaterial, max: number) => this.env.registerNight(m, max),
    };
    this.ground = DelhiWorld.ground(this.r.renderer);
    this.scene.add(this.ground);
    const assets = DelhiWorld.assets(this.r.renderer, hooks);
    // While the roads are still coming down the line, the shaders of the streets are made.
    const s = this.settings, early = DelhiWorld.swatches(assets);
    this.post.setQuality(s.quality, s.antialias);
    this.env.state.hours = this.save.data.hours;
    this.env.update(0.016, this.car.position, this.camera);
    this.streetShaders = this.post.compile(() => {
      this.scene.add(early);
      return () => this.scene.remove(early);
    });
    const b = await openCity({ sim: this.sim, assets, hooks });
    this.scene.add(b.root);
    this.useCity(b);
    b.boundary.attach();
    b.world.applyGround();
    const world = b.world, graph = b.graph;
    this.minimap = new Minimap(b.map);
    this.minimap.stations = this.rail.metroStations;
    this.minimap.ramps = b.ramps.list;
    // Fast travel lives on the big map only.
    this.minimap.travel = () => ({ here: areaAt(this.car.position.x, this.car.position.z).name, spots: this.world.spawns });
    this.minimap.device = () => ({ pad: this.input.usingGamepad, touch: this.input.usingTouch, key: keyName(this.input.bindings.map[0]) });
    this.areaTitle = new AreaTitle(this.areasOf(b));
    this.minimap.header = () => ({
      title: areaAt(this.car.position.x, this.car.position.z).name,
      sub: `${this.env.timeString} · ${WEATHER_LABELS[this.env.state.weather]}`,
      coins: `₹${this.save.data.coins.toLocaleString('en-IN')}`,
    });
    this.minimap.onTravel = (i) => void (this.canTravel() && this.spawnAt(i));
    this.minimap.mayTravel = () => this.canTravel();
    this.minimap.onRamp = (i) => void (this.canTravel() && this.goRamp(i));
    this.minimap.onGo = (p, name) => void (this.canTravel() && this.goNear(p.x, p.z, name));
    this.routePath = new RoutePath(graph);
    this.scene.add(this.routePath.mesh, this.routePath.beacon);
    this.minimap.onWaypoint = (p) => this.setWaypoint(p);
    this.hud.setAttribution(`Map data ${world.attribution}`);
    this.traffic = new Traffic(graph, this.sim, {
      honk: (k, x, z) => this.city.honk(k, x, z),
      bark: (ev, k, x, z) => this.near(x, z, 45) && this.barks.say(ev, k, false, x, z),
      nearMiss: () => this.onNearMiss?.(),
      thelaChase: (x, z) => this.crowd.spawnChaser(x, z),
      carImpulse: (ix, iz, x, z, dv) => this.bodyHit(ix, iz, x, z, dv),
      crash: (x, z, dv) => {
        const d = Math.hypot(x - this.car.position.x, z - this.car.position.z);
        if (d < 90) this.audio.crash(dv * (1 - d / 90));
      },
    });
    // Traffic hits posts when it spins out.
    this.traffic.posts = (x, z, pad) => this.postNear(x, z, pad);
    this.crowd = new Crowd(graph, {
      bark: (ev, x, z, who) => this.near(x, z, 35) && this.barks.say(ev, who ?? (ev === 'thelaHit' ? 'thela' : 'ped'), false, x, z),
      hit: () => this.onPedHit?.(),
      thud: (v, x, z) => this.near(x, z, 40) && this.audio.bodyThud(v),
      carImpulse: (ix, iz, x, z, dv) => this.bodyHit(ix, iz, x, z, dv),
    });
    // Drivers who crash into each other get out and have it out; people step round traffic and posts.
    this.traffic.onRoadRage = (s) => this.crowd.startFight(s, 'roadrage');
    this.crowd.vehicles = () => this.traffic.agents;
    this.crowd.posts = (x, z, pad) => this.postNear(x, z, pad);
    this.crowd.social.fixtures = () => this.world.gather;
    this.gangs = new Gangs(this);
    this.minimap.gangs = this.gangs.blips;
    this.scene.add(this.traffic.root, this.crowd.root, this.gangs.root);
    this.traffic.setObstacles(b.ramps.obstacles());
    // Dev builds only, loaded on its own so lil-gui stays out of the game's bundle.
    if (import.meta.env.DEV) void import('../ui/TuningPanel').then(({ TuningPanel }) => (this.tuning = new TuningPanel(this.sim, false)));
    this.applySettings();
    this.env.state.hours = this.save.data.hours;
    progress('Building your car…');
    await cars;
    this.applyCurrentCar();
    progress('Streaming the city…');
    await this.spawnAt(Number(localStorage.getItem('carwala.spawn.delhi')) || 0);
  }

  /** Optional callbacks set by progression/event systems. */
  onNearMiss: (() => void) | null = null;
  onPedHit: (() => void) | null = null;
  onImpact: ((dv: number) => void) | null = null;
  /**
   * Cars besides the traffic that the player can run into (race rivals): each moves its boxes in the
   * sim and takes its share of the momentum when hit. The traffic is always asked last.
   */
  readonly hitTakers: HitTaker[] = [];
  /** What stays in the picture when the player leaves the city: the car, its marks and smoke, the sky and its rain. */
  get everywhere(): THREE.Object3D[] {
    const e = this.env, fx = this.weapons?.fx.root.parent;
    return [this.car.root, this.skid.mesh, e.sky, e.hemi, e.sun, e.sun.target, e.rainDebug.fx.root, ...(fx ? [fx] : [])];
  }
  /** Closes any open menu (set by the menu system). */
  menuClose: (() => void) | null = null;
  /** Opens the garage from anywhere (the HUD button or V); set up in setup.ts. */
  openGarage: (() => void) | null = null;

  private near(x: number, z: number, r: number) {
    return Math.hypot(x - this.car.position.x, z - this.car.position.z) < r;
  }

  /**
   * A pole, lamp or young tree within `pad` (+ its radius) of (x, z), for people and traffic to
   * step round (on the map the car is in).
   */
  postNear(x: number, z: number, pad: number) {
    return this.world.breakables.standingNear(x, z, pad);
  }

  /** Neighbourhoods and landmarks of a map, for the area title. */
  private areasOf(b: City) {
    return [
      ...b.world.areas,
      ...b.graph.places.filter((p) => p.kind === 'landmark').map((p) => ({ name: p.name, x: p.x, z: p.z, landmark: true })),
    ];
  }

  private useCity(b: City) {
    this.bundle = b;
    this.world = b.world;
    this.graph = b.graph;
    this.rail = b.rail;
    this.metroEntrances = b.metro;
    this.boundary = b.boundary;
    b.world.breakables.onEvent = (e) => this.furnitureHit(e);
    b.world.breakables.onLand = (kind, _x, _z, v) => this.audio.furnitureLand(kind, v);
    b.rail.onHorn = (v) => this.audio.trainHorn(v);
  }

  /** Counts changes to the bindings, so prompts know to redraw their key names. */
  hintsNo = 0;
  /** Key labels on HUD buttons follow the player's bindings. */
  refreshKeyHints() {
    this.hintsNo++;
    const b = this.input.bindings;
    this.hud.setKeys(b.map, b.garage, b.help, b.pause);
    this.controls.setBindings(b);
  }

  /** The handling setting changed: onto the car, nitro bottle as full as it was. */
  refit() {
    if (this.venue) return this.venue.refit();
    const n = this.nitro.amount;
    this.applyCurrentCar();
    this.nitro.amount = n;
  }

  private trim = -1;
  private busy = 1;
  /** Traffic for the occasion: thinner in a race against rivals. */
  setBusy(k: number) {
    this.busy = k;
    this.setTrim(this.trim);
  }

  /** Thins the street out on a machine that can't keep up (see Post.trim). */
  private setTrim(level: number) {
    level = Math.max(0, level);
    const s = this.settings, busy = level > 1 ? 0.65 : 1;
    this.trim = level;
    // Street clutter (bollards, stalls, shrubs, signals) draws less far on lower settings.
    DelhiWorld.detail = (s.quality === 'low' ? 0.5 : s.quality === 'medium' ? 0.8 : 1) * [1, 0.6, 0.45][level];
    DelhiWorld.reach = [1, 0.75, 0.6][level];
    this.reflections.every = [3, 5, 8][level];
    if (this.traffic) this.traffic.density = s.trafficDensity * busy * this.busy;
    if (this.crowd) this.crowd.density = s.crowdDensity * busy;
  }

  applySettings() {
    const s = this.settings;
    // (On the page too: screen readers and the style sheet go by it.)
    document.documentElement.lang = setLanguage(s.language);
    this.post.dynamic = s.dynamicRes;
    this.post.setQuality(s.quality, s.antialias);
    this.reflections.enabled = s.quality === 'high' || s.quality === 'ultra';
    // Street clutter (bollards, stalls, shrubs, signals) draws less far on lower settings.
    this.setTrim(this.post.trim);
    this.audio.setVolume(s.volume);
    if (this.haptics.strength !== s.vibration) {
      const was = this.haptics.strength;
      this.haptics.strength = s.vibration;
      // Let the player feel the new strength (not on start-up).
      if (this.started && s.vibration > 0 && was !== s.vibration) this.haptics.preview();
    }
    this.started = true;
    this.barks.level = s.streetTalk;
    this.barks.subtitles = s.subtitles;
    this.barks.online = s.onlineVoices;
    // Voices run hotter than the master so they read over the engine.
    this.barks.volume = Math.min(1, s.volume * 1.5);
    if (!this.roomSky && !this.venue) {
      this.env.state.timeScale = s.timeScale;
      if (s.weather !== 'cycle') this.env.setWeather(s.weather);
    }
    if (this.perf.visible !== s.showPerf) this.perf.toggle();
    this.input.setBindings(s.keys);
    this.refreshKeyHints();
    document.body.classList.toggle('colorblind', s.colorblind);
    document.body.dataset.subtitleSize = s.subtitleSize;
  }

  /** Builds the current car (model, upgrades, look) in the sim and the view. `body` false: only what is under its skin has changed. */
  applyCurrentCar(body = true) {
    const d = this.save.data, g = this.guest;
    this.fitCar(g?.def ?? carById(d.current), g?.owned ?? d.owned[d.current], body);
  }

  private fitCar(def: CarDef, owned: OwnedCar, body: boolean) {
    const fresh = applyCar(this.sim, def, owned, this.settings.preset);
    // On the garage's turntable it stands there from the first frame.
    if (fresh && this.indoors) this.sim.settle();
    if (body || fresh) this.car.build(def, owned.look, this.sim.carInfo);
    // A tank is twice a car's length, a limousine half as long again: the chase camera sits further back and higher.
    this.rig.scale = def.model === 'tank' ? 1.75 : def.length > 6 ? 1.2 : 1;
    this.rig.tank = def.model === 'tank';
    this.rig.seat ??= () => this.car.seat;
    this.skid.setCar(def.width, this.sim.carInfo, def.style === 'bike');
    this.audio.setCar(def.id);
    // How much people on the street make of it.
    if (this.crowd) this.crowd.social.manners.wow = def.model ? 1 : Math.max(0, Math.min(1, (def.price - 30000) / 90000));
    this.nitro.amount = nitroSpec(owned.upgrades.nitro).capacity;
    this.hud.setRedline(def.params.redline ?? 7000);
  }

  async spawnAt(i: number) {
    const spawns = this.world.spawns;
    if (!spawns.length) return;
    this.spawnIndex = ((i % spawns.length) + spawns.length) % spawns.length;
    localStorage.setItem('carwala.spawn.delhi', String(this.spawnIndex));
    const s = spawns[this.spawnIndex];
    await this.teleport(s.x, s.y, s.z, s.yaw, s.name);
    // A spot named after its neighbourhood gets the big area title instead.
    if (!this.world.areas.some((a) => a.name === s.name)) this.hud.toast(s.name);
  }

  /** Fast travel to anywhere with a name: the nearest street to it. */
  async goNear(x: number, z: number, name: string) {
    const s = startNear(this.graph, x, z);
    if (!s) return this.hud.toast(`No road near ${name}`, 2.5);
    await this.teleport(s.x, s.y, s.z, s.yaw, name);
    this.hud.toast(name);
  }

  /** To the run-up of a stunt ramp. */
  private async goRamp(i: number) {
    const r = this.minimap.ramps[i], s = r && runUp(this.graph, r);
    if (!s) return r && this.goNear(r.x, r.z, 'Stunt ramp');
    await this.teleport(s.x, s.y, s.z, s.yaw, 'a stunt ramp');
    this.hud.toast('Stunt ramp ahead: floor it');
  }

  private tripNo = 0;
  /** On the way to a spot that is still loading. */
  travelling = false;
  /** Why fast travel is off just now (mid-event), or null. */
  travelLock: () => string | null = () => null;
  private canTravel() {
    const why = this.travelLock();
    if (why) this.hud.toast(why, 2.5);
    return !why;
  }

  async teleport(x: number, y: number, z: number, yaw: number, label = '') {
    if (this.venue) return comeBackTo(x, y, z, yaw);
    const trip = ++this.tripNo;
    this.travelling = true;
    // Dark on the way: the street being left is taken down while the next one loads.
    const view = this.r.renderer.domElement.classList;
    view.add('away');
    // On a slow connection the new spot takes a moment: say so instead of looking frozen.
    let shown = false;
    const slow = setTimeout(() => {
      shown = true;
      this.hud.toast(label ? `Travelling to ${label}…` : 'Loading the city…', 30);
    }, 350);
    try {
      await this.world.preload(x, z);
    } finally {
      clearTimeout(slow);
      if (trip === this.tripNo) setTimeout(() => trip === this.tripNo && view.remove('away'), 120);
    }
    if (shown) this.hud.toast('', 0);
    // Sent somewhere else while this spot was loading: the later trip lands the car.
    if (trip !== this.tripNo) return;
    this.travelling = false;
    // (Gone to the circuit meanwhile.)
    if (this.venue) return comeBackTo(x, y, z, yaw);
    this.sim.setSpawn(x, y, z, yaw);
    this.sim.resetCar();
    this.skid.breakStrips();
    this.areaTitle?.reset();
    this.traffic.clear();
    this.crowd.clear();
    this.gangs.clear();
    this.rig.snap();
  }

  setWaypoint(p: { x: number; z: number } | null) {
    // On the road nearest the click (a click on a block would leave it among the buildings,
    // where the route can't reach and "arrived" never comes).
    p = p && this.onRoad(p);
    this.waypoint = p;
    this.silentRoute = false;
    this.routeTimer = 0;
    if (!p) {
      this.minimap.setRoute(null);
      this.routePath?.setRoute(null);
    }
    this.routePath?.setStyle(false);
    this.routePath?.setTarget(p);
    // The radar and map show it straight away (the route follows within a frame).
    this.minimap.setRoute(null, p);
  }

  /** A point on the driven map moved onto its nearest road (else as it is). */
  private onRoad(p: { x: number; z: number }) {
    const n = this.minimap.inMap(p.x, p.z) ? this.graph.nearest(p.x, p.z, 400) : null;
    if (!n) return p;
    const at = this.graph.sample(n.edge, n.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
    return { x: at.x, z: at.z };
  }

  /** A GPS route to follow without the arrival message (events use this). */
  /** `pts`: the line to follow, when the caller has its own (an event's). */
  routeTo(p: { x: number; z: number } | null, pts: number[] | null = null) {
    this.setWaypoint(p);
    this.silentRoute = true;
    this.routePath?.setStyle(true);
    // Events have their own start beacon and blip.
    this.routePath?.setTarget(null);
    this.minimap.setRoute(null);
    // (Followed as it is, and searched afresh only if the car strays from it.)
    if (this.waypoint && pts) {
      this.gps = { to: this.waypoint, pts };
      this.routePath?.setRoute(pts);
      this.minimap.setRoute(pts, null);
    }
  }

  private silentRoute = false;
  routePath!: RoutePath;

  async start() {
    const renderer = this.r.renderer;
    window.addEventListener('resize', () => this.post.applySize());
    this.car.update(this.sim.prev, this.sim.curr, 1, 0, { night: false, braking: false });
    this.rig.update(0, this.car.position, this.car.quaternion, 0, 0);
    this.env.update(0.016, this.car.position, this.camera);
    // Only what the title screen shows: the rest is prepared behind it (warmRest).
    await this.streetShaders;
    const sleep = wake(kindsIn([this.traffic.root, this.crowd.root]));
    await this.post.warm();
    sleep();

    const perfInfo = { drawCalls: 0, triangles: 0, width: 0, height: 0, extra: '' };
    this.loop = new FixedLoop(1 / SIM_HZ, {
      beforeSteps: (dt) => this.beforeSteps(dt),
      step: () => {
        if (this.frozen) return;
        if (this.venue) {
          this.venue.step();
          for (const h of this.venue.takers) h.stepBoxes();
        } else {
          for (const h of this.hooks.step) h();
          for (const h of this.hitTakers) h.stepBoxes();
          this.traffic.stepBoxes();
        }
        this.hits.before(this.sim);
        this.sim.step();
        const imp = this.sim.curr[S.impact];
        this.impact = Math.max(this.impact, imp);
        this.hits.after(this.sim, imp);
      },
      // (Frozen: the last step as it is, not swinging between it and the one before.)
      render: (alpha, dt) => (this.venue ? this.renderVenue(this.venue, this.frozen ? 1 : alpha, dt) : this.render(this.frozen ? 1 : alpha, dt)),
      afterFrame: (t) => {
        this.lastFrameMs = t.frameMs;
        const info = renderer.info.render;
        renderer.getDrawingBufferSize(this.size);
        perfInfo.drawCalls = info.drawCalls;
        perfInfo.triangles = info.triangles;
        perfInfo.width = this.size.x;
        perfInfo.height = this.size.y;
        const st = this.world.stats;
        perfInfo.extra =
          `tiles  ${st.loaded} loaded, ${st.fetching} fetching, ${st.pending} queued\n` +
          `build  worst ${st.worstStepMs.toFixed(1)} ms, ${st.colliders} colliders\n` +
          `city   ${this.traffic.agents.length} vehicles, ${this.crowd.peds.length} people\n` +
          `area   ${this.area}\n` +
          `scale  ${(this.post.scale * 100).toFixed(0)}%  ${this.env.timeString} ${WEATHER_LABELS[this.env.state.weather]}`;
        this.perf.record(t, perfInfo);
      },
    });
    this.loop.start();
  }

  /** Shaders on their way in the background: the picture's passes must not be put together anew until it is done. */
  warming: Promise<void> = Promise.resolve();

  /**
   * Prepares, behind the title screen, what was not in its picture: shaders for the rest of the city,
   * weather, sparks and blasts, and the map. (All of it before the menu made the start twice as long.)
   */
  async warmRest() {
    void this.minimap.drawAhead();
    const swatches = this.world.swatches();
    swatches.add(distantSwatch());
    // (Nothing to see: each is drawn at no size.)
    this.scene.add(swatches);
    // (A race lining up waits for this: no going easy then.)
    this.warming = this.post.warmRest(kindsIn([this.scene]), () => this.paused || (this.race !== null && !this.race.ready));
    await this.warming.finally(() => this.scene.remove(swatches));
  }

  /** The keys that work wherever the player is, and the car's controls from the venue. */
  private venueSteps(v: Venue, dt: number) {
    const input = this.input;
    input.driving = !this.paused;
    input.update(dt);
    const a = input.actions;
    if (!this.paused) {
      if (a.reset) v.reset();
      if (a.mirror) v.mirrorKey();
      if (a.camera) this.hud.toast(`Camera: ${CAMERA_LABELS[this.rig.cycle()]}`);
      if (a.help) this.controls.toggle();
    }
    if (a.perf) {
      this.perf.toggle();
      this.settings.showPerf = this.perf.visible;
    }
    if (a.mute) this.hud.toast(this.audio.toggleMute() ? 'Sound off' : 'Sound on');
    this.rig.fovBoost += -this.rig.fovBoost * Math.min(1, dt * 4);
    this.rig.lookBack = input.lookBack;
    v.drive(this.frozen ? 0 : dt);
  }

  private beforeSteps(dt: number) {
    if (this.venue) return this.venueSteps(this.venue, dt);
    const input = this.input;
    input.driving = !this.paused && !this.minimap.bigOpen;
    input.update(dt);
    const a = input.actions;
    // The map opens over driving only, not over the pause menu or garage (it can still close).
    if (a.map && (!this.paused || this.minimap.bigOpen)) this.minimap.toggleBig();
    if (a.garage && !this.paused) this.openGarage?.();
    // (Not under the big map either: R there would move a car you can't see.)
    if (!this.paused && !this.minimap.bigOpen) {
      if (a.reset) this.resetCar();
      if (a.camera) this.hud.toast(`Camera: ${CAMERA_LABELS[this.rig.cycle()]}`);
      if (a.help) this.controls.toggle();
      if (a.tuning) this.tuning?.toggle();
      if (a.preset) {
        this.settings.preset = (this.settings.preset + 1) % 3;
        this.refit();
        this.hud.toast(`Handling: ${['Arcade', 'Simulation', 'Drift'][this.settings.preset]}`);
        this.save.touch();
      }
      if (a.nextSpawn && import.meta.env.DEV) void this.spawnAt(this.spawnIndex + 1);
      if (a.weather) {
        const w = WEATHER_KINDS[(WEATHER_KINDS.indexOf(this.env.state.weather) + 1) % WEATHER_KINDS.length];
        this.env.setWeather(w);
        this.hud.toast(`Weather: ${WEATHER_LABELS[w]}`);
      }
      if (a.time) {
        this.env.state.hours = (this.env.state.hours + 1) % 24;
        this.hud.toast(`Time ${this.env.timeString}`);
      }
      if (input.horn && !this.hornHeld) {
        this.traffic.playerHonk(this.car.position.x, this.car.position.z, Math.sin(this.carYaw), Math.cos(this.carYaw));
        this.crowd.honk(this.car.position.x, this.car.position.z);
        this.gangs.honk(this.car.position.x, this.car.position.z);
      }
      this.hornHeld = input.horn;
    }
    if (a.perf) {
      this.perf.toggle();
      this.settings.showPerf = this.perf.visible;
    }
    if (a.mute) this.hud.toast(this.audio.toggleMute() ? 'Sound off' : 'Sound on');

    // Nitro: drains while held, refills slowly.
    const owned = this.save.data.owned[this.save.data.current];
    const ns = nitroSpec(owned.upgrades.nitro);
    this.nitro.active = input.nitro && this.nitro.amount > 0.05 && ns.capacity > 0 && input.throttle > 0.5;
    this.audio.setNitro(this.nitro.active);
    if (this.frozen) dt = 0;
    if (this.nitro.active) this.nitro.amount = Math.max(0, this.nitro.amount - dt);
    else this.nitro.amount = Math.min(ns.capacity, this.nitro.amount + ns.refill * dt);
    // Poles, lamps and young trees: give nearby ones colliders, snap the ones hit hard enough.
    if (!this.paused) {
      const s = this.sim.curr;
      const v = this.sim.carVelocity(this.carVel);
      const def = carById(this.save.data.current);
      this.breakBody.x = s[S.pos];
      this.breakBody.y = s[S.pos + 1];
      this.breakBody.z = s[S.pos + 2];
      this.breakBody.yaw = this.carYaw;
      this.breakBody.vx = v.x;
      this.breakBody.vz = v.z;
      this.breakBody.hw = def.width / 2;
      this.breakBody.hl = def.length / 2;
      this.world.breakables.update(dt, this.breakBody, Math.max(0.05, dt * 2));
    }
    const damagePower = (1 - owned.damage * 0.35) * (carById(this.save.data.current).power ?? 1);
    this.sim.setConditions((this.nitro.active ? 1 + ns.power : 1) * damagePower, Math.max(this.env.wetness, this.soak));
    this.rig.fovBoost += ((this.nitro.active ? 9 : 0) - this.rig.fovBoost) * Math.min(1, dt * 4);
    this.rig.lookBack = input.lookBack;

    // Parked on the handbrake only: holding the foot brake at a standstill selects reverse.
    if (this.paused) this.sim.setInput(0, 0, 0, true);
    // On the start line (race countdown): both brakes on, the throttle only revs the engine.
    else if (this.holdCar) this.sim.setInput(Math.max(input.throttle, 0.06), 1, 0, true); // a touch of throttle keeps it in 1st, not R
    else this.sim.setInput(input.throttle, input.brake * this.bite, input.steer, input.handbrake);
  }

  private cabinView = ((g: Game) => ({
    get night() { return g.env.night; },
    get rain() { return wetU.rain.value; },
    get haze() { return g.env.fog.color; },
    get traffic() { return g.traffic.agents; },
  }))(this);
  private restT = 0;
  /** In a menu, or parked for a second and a half: the time for work that would show as a hitch while driving. */
  get resting() {
    return this.paused || this.restT > 1.5;
  }
  private hornHeld = false;
  /** The gun truck's or tank's gun is live (set by Weapons): RB fires it. */
  gunArmed = false;
  /** The tank's coaxial gun is live: LB fires it. */
  coaxArmed = false;
  /** The damage card offers a repair: D-pad right is its button for now, not the tank's missile. */
  repairOffer = false;
  /** Guns, shells and blasts (src/game/Weapons.ts; sets itself here). */
  weapons: Weapons | null = null;
  /** Cars in water, ripples and spray (src/game/Wading.ts). */
  wading: Wading | null = null;
  private cullM = new THREE.Matrix4();
  private boundary!: Boundary;
  /** Left out of the car's reflection probe: small, moving or far detail a 128 px cube can't show. */
  private reflectHide: THREE.Object3D[] = [];
  carYaw = 0;
  /** Standing in water, 0..1: the tyres grip as on a soaked road (set by Wading). */
  soak = 0;
  /** How well the brakes bite: 1, less for a few seconds after a swim (set by Wading). */
  bite = 1;
  /** Tyre marks and tyre smoke (src/render/SkidMarks.ts). */
  readonly skid = new SkidMarks();

  resetCar() {
    if (this.venue) return this.venue.reset();
    if (this.travelling) return;
    // Back onto the nearest road, facing along it.
    const p = this.car.position;
    // Far off the streets (a park, over the boundary wall): look further out for a road.
    const near = this.graph.nearest(p.x, p.z, 60) ?? this.graph.nearest(p.x, p.z, 250) ?? this.graph.nearest(p.x, p.z, 900);
    if (near) {
      const t = this.graph.sample(near.edge, near.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
      const fwd = Math.sin(this.carYaw) * t.dx + Math.cos(this.carYaw) * t.dz >= 0 ? 1 : -1;
      // In the left-hand lane of a two-way road (Delhi keeps left), not on the centre line.
      const off = near.edge.oneway ? 0 : Math.min(2, near.edge.halfW * 0.45);
      const fx = t.dx * fwd, fz = t.dz * fwd;
      // Left of the heading is (fz, −fx) (see RoadGraph.scanFree).
      this.sim.setSpawn(t.x + fz * off, t.y + 1.2, t.z - fx * off, Math.atan2(fx, fz));
    }
    this.sim.resetCar();
    this.skid.breakStrips();
    this.rig.snap();
  }

  /** Puts the player's car on the screen as the last two physics steps have it: body, lamps, tyre marks. */
  private poseCar(alpha: number, dt: number) {
    const s = this.sim.curr;
    // Indicators follow the wheel in slow turns (and stay on briefly after); hazards after a big crash.
    const st = s[S.steer];
    if (Math.abs(s[S.speed]) < 9 && Math.abs(st) > 0.28) {
      this.indicate = Math.sign(st);
      this.indicateHold = 1.2;
    } else if ((this.indicateHold -= dt) <= 0) this.indicate = 0;
    this.hazard = Math.max(0, this.hazard - dt);
    const frozen = this.frozen;
    this.car.update(this.sim.prev, s, alpha, frozen ? 0 : dt, {
      night: this.env.lampsOn, braking: s[S.brake] > 0.1 && s[S.speed] > 0.5, reversing: s[S.gear] < 0, indicate: this.indicate, hazard: this.hazard > 0, nitro: this.nitro.active,
    });
    if (!frozen) this.skid.update(dt, s);
    this.restT = Math.abs(s[S.speed]) < 0.6 ? this.restT + dt : 0;
    this.carYaw = Math.atan2(2 * (s[S.quat + 3] * s[S.quat + 1] + s[S.quat] * s[S.quat + 2]), 1 - 2 * (s[S.quat + 1] ** 2 + s[S.quat + 2] ** 2));
  }

  /** Controller rumble: only while driving on the pad, in focus. */
  private rumble(dt: number, train: number) {
    const sim = this.sim;
    this.haptics.update(dt, !this.paused && this.input.driving && this.input.usingGamepad && !document.hidden, {
      prev: sim.prev, curr: sim.curr, step: 1 / SIM_HZ, vy: sim.carVelocity(this.hapVel).y,
      redline: sim.getParam(sim.paramIndex('redline')), suspRest: sim.carInfo.suspRest, nitro: this.nitro.active, train,
    });
  }

  /** A frame away from the city: the car, the sky, the camera and the picture here, everything else in the venue. */
  private renderVenue(v: Venue, alpha: number, dt: number) {
    const s = this.sim.curr, car = this.car, frozen = this.frozen, speed = s[S.speed];
    this.poseCar(alpha, dt);
    if (this.impact > 0.1) v.struck(this.impact, this.hits);
    this.impact = 0;
    this.hits.clear();
    this.rumble(dt, 0);
    v.frame(frozen ? 0 : dt, alpha);
    // (A vehicle being picked in the lobby stands in the garage's studio.)
    const studio = this.indoors;
    this.rig.showroom = studio;
    this.rig.showroomStreet = null;
    if (!studio && v.camera(dt)) this.rig.inside = false;
    else this.rig.update(dt, car.position, car.quaternion, speed, s[S.bodySlip]);
    if (car.cabin.on !== this.rig.inside) document.body.classList.toggle('in-cockpit', this.rig.inside);
    car.cabin.update(dt, this.rig.inside, s, this.cabinView);
    wetU.inside.value = this.rig.inside && car.seat?.screen ? 1 : 0;
    if (!studio) v.late(frozen ? 0 : dt);
    this.env.indoors = studio;
    this.post.detail(studio ? 1.5 : 1);
    this.env.carGround = this.car.car?.groundY ?? -0.45;
    this.env.update(frozen ? 0 : dt, studio ? car.position : v.focus, this.camera);
    this.weapons?.fx.update(frozen ? 0 : dt, this.camera, this.env.night);
    const rain = studio ? 0 : this.env.rain;
    this.post.setGrade(1.2 - 0.28 * rain, 0.02 - 0.04 * rain);
    this.post.setBloom(studio ? 0.02 : 0.25 + this.env.night * 0.5);
    if (studio) this.r.renderer.toneMappingExposure = 1.0;
    this.post.setAO(this.rig.inside ? 0.2 : 0.85 - 0.25 * rain);
    this.post.adapt(this.lastFrameMs, dt);
    if (this.post.trim !== this.trim) this.setTrim(this.post.trim);
    this.hud.update(s, dt);
    this.hud.setPad(this.input.usingGamepad);
    this.controls.update(dt, !this.paused, this.input.usingGamepad, this.paused ? 0 : Math.abs(speed) * dt, this.input.padName);
    this.audio.hush = frozen || studio;
    this.audio.update(s, this.input.horn && !this.paused);
    for (const h of this.hooks.always) h(dt);
    this.save.tick(dt);
    this.reflections.update(car.position, v.unreflected, this.env.sun);
    if (!studio) v.draw(dt);
    this.post.render();
  }

  private render(alpha: number, dt: number) {
    const s = this.sim.curr;
    const car = this.car;
    const frozen = this.frozen;
    this.poseCar(alpha, dt);
    const speed = s[S.speed];

    // Impacts: share the momentum with the car or rival hit, dent the body, shake the camera, tell the city.
    if (this.impact > 0.1) {
      // The car bounced off a kinematic box (as off a wall): it gets back the share of its
      // momentum the other car would have taken (a bus barely moves, a hatch takes half).
      const p = car.position, b = this.hitBody, P = this.traffic.player;
      Object.assign(b, P, { x: p.x, z: p.z, yaw: this.carYaw });
      const left = this.hits.settle(this.sim, [...this.hitTakers, this.traffic], b, s[S.pos + 1], this.sim.getParam(this.sim.paramIndex('mass')) || 1100);
      if (left !== null) this.impact *= left;
    }
    if (this.impact > 2) this.handleImpact(this.impact);
    else if (this.impact > 0.4) this.haptics.impact(this.impact);
    this.impact = 0;
    this.hits.clear();
    this.rumble(dt, this.rail.rumble);

    this.rig.showroom = this.paused;
    // Menus and pause circle the car in the street: keep that camera over the open road.
    if (this.paused && !this.indoors) {
      this.menuCamTimer -= dt;
      if (this.menuCamTimer <= 0 || !this.rig.showroomStreet) {
        this.menuCamTimer = 0.5;
        const n = this.graph.nearest(car.position.x, car.position.z, 30);
        if (n) {
          const smp = this.graph.sample(n.edge, n.s, this.streetSample);
          // Shop awnings and signs hang out over the road edge: keep well inside it.
          const margin = 1.5;
          this.rig.showroomStreet = {
            ox: smp.x, oz: smp.z, dx: smp.dx, dz: smp.dz,
            left: Math.max(n.lat + 0.8, this.graph.clearance(n.edge, n.s, 1) - margin),
            right: Math.max(-n.lat + 0.8, this.graph.clearance(n.edge, n.s, -1) - margin),
          };
        } else this.rig.showroomStreet = null;
      }
    } else this.rig.showroomStreet = null;
    this.rig.update(dt, car.position, car.quaternion, speed, s[S.bodySlip]);
    if (car.cabin.on !== this.rig.inside) document.body.classList.toggle('in-cockpit', this.rig.inside);
    car.cabin.update(dt, this.rig.inside, s, this.cabinView);
    wetU.inside.value = this.rig.inside && car.seat?.screen ? 1 : 0;
    const p = car.position;
    this.env.indoors = this.indoors;
    this.post.detail(this.indoors ? 1.5 : 1);
    this.env.carGround = (this.car.car?.groundY ?? -0.45) + this.car.sink;
    this.env.update(dt, p, this.camera);
    this.world.setNight(this.env.night);
    this.world.setHaze(this.env.skyline);
    this.world.update(p.x, p.z, 3);
    if (!this.indoors) this.bundle.far.update(p.x, p.z);
    // The ground slab under the streets goes along with the car, in whole texture repeats.
    const gx = Math.round(p.x / GROUND_STEP) * GROUND_STEP, gz = Math.round(p.z / GROUND_STEP) * GROUND_STEP;
    if (gx !== this.ground.position.x || gz !== this.ground.position.z) {
      this.ground.position.set(gx, 0, gz);
      this.ground.updateMatrix();
    }
    if ((this.areaTimer -= dt) <= 0) {
      this.areaTimer = 0.5;
      const area = areaAt(p.x, p.z).id;
      if (area !== this.area) {
        // (The splash and menus open in the colours of the part you were last in.)
        this.area = this.save.data.zone = area;
        this.save.touch();
      }
    }
    this.boundary.cull(this.camera.position);
    this.metroEntrances?.update(p.x, p.z);
    this.bundle.ramps.update(p.x, p.z);
    // The first drive out of the title menu announces where you are.
    if (this.wasPaused && !this.paused && !this.announced) {
      this.announced = true;
      this.areaTitle.reset();
    }
    this.wasPaused = this.paused;
    this.areaTitle.update(dt, p.x, p.z, this.paused || this.minimap.bigOpen || !this.announced || this.holdCar || this.minimap.checkpoints.length > 0);
    const hours = this.env.state.hours, weather = this.env.state.weather;
    if (!this.paused && !frozen) {
      // What traffic and people need for momentum-based hits.
      const v = this.sim.carVelocity(this.carVel);
      const def = carById(this.save.data.current);
      // (Armoured vehicles' real weight: the sim's mass tops out at 2.5 t.)
      const mass = def.armour && def.kerb ? def.kerb : this.sim.getParam(this.sim.paramIndex('mass')) || 1100;
      // What its engine can lean on another car with (fades with speed).
      const push = s[S.throttle] * (s[S.gear] < 0 ? -1 : 1) * mass * 3.8 * Math.max(0, 1 - Math.abs(speed) / 28);
      const body = { vx: v.x, vz: v.z, hw: def.width / 2, hl: def.length / 2, mass, push };
      this.traffic.player = body;
      this.crowd.player = body;
      this.crowd.playerFront = def.shape?.noseH ?? (def.style === 'van' || def.style === 'suv' || def.style === 'auto' ? 1.05 : def.style === 'bike' ? 0.95 : 0.75);
      // Last frame's camera: vehicles appear and go only where it can't see.
      this.traffic.setView(this.camera);
      this.traffic.update(dt, p.x, p.z, this.carYaw, speed, hours, weather);
      this.skid.traffic(this.traffic.agents);
      if (this.crowd.cull) this.rail.view = this.crowd.view;
      this.rail.eye.copy(this.camera.position);
      this.rail.update(dt, p.x, p.y, p.z);
      this.audio.setRumble(this.rail.rumble);
      this.minimap.trains = this.rail.positions();
      // Last frame's camera is close enough to cull people outside the view.
      const cam = this.camera;
      this.cullM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      this.crowd.view.setFromProjectionMatrix(this.cullM);
      this.crowd.eye.copy(cam.position);
      this.crowd.cull = true;
      this.crowd.update(dt, p.x, p.z, this.carYaw, speed, hours, weather);
      this.gangs.update(dt);
    }
    this.barks.update(dt, p.x, p.z, this.weapons?.count.rounds);
    if (this.minimap.bigOpen) this.minimap.bigPad(dt);
    this.camera.getWorldDirection(this.camDir);
    this.routePath.update(dt, p.x, p.z, this.env.night);
    this.minimap.update(p.x, p.z, this.carYaw, this.camDir.x, this.camDir.z, speed, dt);
    this.updateGps(dt);
    this.city.setListener(this.camera.position.x, this.camera.position.z, this.camDir.x, this.camDir.z);
    // Indoors (garage) the street is a distant murmur.
    const amb = this.indoors ? 0.25 : 1;
    this.city.setAmbience(amb * Math.min(1, this.traffic.agents.length / 80), amb * Math.min(1, this.crowd.nearby(p.x, p.z) / 40), this.indoors ? 0 : this.env.rain);

    // Weather cycle: a new weather every 6–14 in-game hours.
    if (this.settings.weather === 'cycle' && !this.roomSky) {
      if (this.firstWeather) {
        this.firstWeather = false;
        if (this.save.data.stats.distance < 1000) {
          this.env.setWeather('clear');
          this.weatherTimer = 8;
        }
      }
      this.weatherTimer -= (dt * this.env.state.timeScale) / 60;
      if (this.weatherTimer <= 0) {
        this.weatherTimer = 6 + Math.random() * 8;
        const r = Math.random();
        this.env.setWeather(r < 0.35 ? 'haze' : r < 0.6 ? 'clear' : r < 0.75 ? 'rain' : r < 0.88 ? 'fog' : 'dust');
      }
    }
    // Rain and dust grade the picture.
    const w = this.indoors ? 'clear' : (this.env.state.weather as WeatherKind);
    this.post.setGrade(w === 'rain' ? 0.92 : w === 'dust' ? 0.95 : w === 'fog' ? 0.85 : 1.2, w === 'dust' ? 0.06 : w === 'rain' ? -0.02 : 0.02);
    this.post.setBloom(this.indoors ? 0.02 : 0.25 + this.env.night * 0.5);
    // The shop is lit like the street at noon whatever the hour outside, so the car's
    // colours in the garage match what you'll see driving in daylight.
    if (this.indoors) this.r.renderer.toneMappingExposure = 1.0;
    // (On trim this close to the eye it would only show as speckle.)
    this.post.setAO(this.rig.inside ? 0.2 : w === 'fog' || w === 'rain' ? 0.6 : 0.85);
    // (Judged on the street only: behind the map frames are nearly free, in the garage unlike any drive.)
    if (!this.minimap.bigOpen) this.post.adapt(this.lastFrameMs, dt);
    if (this.post.trim !== this.trim) this.setTrim(this.post.trim);

    this.hud.update(s, dt);
    this.hud.setPad(this.input.usingGamepad);
    this.controls.update(dt, !this.paused, this.input.usingGamepad, this.paused ? 0 : Math.abs(speed) * dt, this.input.padName);
    this.hud.setNitro(this.nitro.amount, nitroSpec(this.save.data.owned[this.save.data.current].upgrades.nitro).capacity, this.nitro.active);
    this.hud.setClock(this.env.timeString, WEATHER_LABELS[this.env.state.weather],
      this.areaTitle.place ?? areaAt(p.x, p.z).name);
    this.tuning?.update(s);
    // In the garage the engine is off: no idle drone under the menus.
    this.audio.hush = this.indoors || frozen;
    this.audio.update(s, this.input.horn && !this.paused);
    for (const h of this.hooks.frame) h(dt);
    for (const h of this.hooks.always) h(dt);

    this.save.data.hours = hours;
    if (!this.paused) this.save.data.stats.playTime += dt;
    if (!this.paused && !frozen) this.save.data.stats.distance += Math.abs(speed) * dt;
    this.save.tick(dt);
    if (!this.reflectHide.length) {
      this.reflectHide = [this.car.body, this.crowd.root, this.traffic.root, this.world.breakables.root, this.boundary.detail, this.world.tilesRoot, this.gangs.root];
    }
    // The big map covers the whole street: nothing to draw under it.
    if (this.minimap.bigOpen) return;
    this.reflectHide[0] = this.car.body;
    this.reflections.update(this.car.position, this.reflectHide, this.env.sun);
    this.post.render();
  }

  private areaTimer = 0;
  private carVel = { x: 0, y: 0, z: 0 };
  private breakBody = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, hw: 1, hl: 2 };

  /** The car hit a pole, lamp post or young tree (it may have snapped). */
  private furnitureHit(e: BreakEvent) {
    this.audio.furnitureHit(e.kind, e.v, e.broke);
    if (e.broke) {
      // Snapping it costs the car the momentum the post absorbed.
      const mass = this.sim.getParam(this.sim.paramIndex('mass')) || 1100;
      this.gameImpulse(-e.nx * e.dv * mass, -e.nz * e.dv * mass, e.x, e.z, e.dv);
      this.rig.shake = Math.max(this.rig.shake, Math.min(0.45, e.v * 0.03));
      // Bystanders have opinions.
      if (this.near(e.x, e.z, 50)) this.barks.say('smash', 'ped', true, e.x, e.z);
    }
  }

  /**
   * What the city's own collisions give back to the car, worked out with its real weight. The physics'
   * car weighs 2.5 t at most: the same push would stop a 58 t tank against a hatchback.
   */
  bodyHit(ix: number, iz: number, x: number, z: number, dv: number) {
    const k = Math.min(1, (this.sim.getParam(this.sim.paramIndex('mass')) || 1100) / this.traffic.player.mass);
    this.gameImpulse(ix * k, iz * k, x, z, dv);
  }

  /** For cars that keep their own box in the physics: true when this vehicle sweeps `q` aside, which then has none (and here is any blow). */
  sweep(q: Body2, takes: HitTaker) {
    const P = this.traffic.player;
    if (!sweeps(P, q.mass)) return false;
    const p = this.car.position, r = plough(Object.assign(this.hitBody, P, { x: p.x, z: p.z, yaw: this.carYaw }), q, takes);
    if (r) this.bodyHit(r.ix, r.iz, r.x, r.z, r.dv);
    return true;
  }

  /** A hit the game resolved itself (person, bike, cart, animal): push the car, dent it if it was hard. */
  private gameImpulse(ix: number, iz: number, x: number, z: number, dv: number) {
    // At the chassis centre's height: horizontal hits turn the car (yaw) but never pitch it over.
    this.sim.applyCarImpulse(ix, 0, iz, x, this.sim.curr[S.pos + 1], z);
    if (dv > 1.2) this.handleImpact(dv);
    else {
      this.haptics.impact(dv);
      this.rig.shake = Math.max(this.rig.shake, Math.min(0.25, dv * 0.12));
    }
  }

  private indicate = 0;
  private indicateHold = 0;
  private started = false;
  private hapVel = { x: 0, y: 0, z: 0 };
  private hazard = 0;
  private hits = new HitMeter();
  private hitBody: Body2 = { x: 0, z: 0, yaw: 0, vx: 0, vz: 0, hw: 1, hl: 2, mass: 1100 };

  /** The last hit that did harm: when (ms), and how much. */
  private hurtAt = 0;
  private hurtBy = 0;

  private handleImpact(dv: number) {
    const s = this.sim.curr;
    if (dv > 7) this.hazard = 10;
    // Dent where it was struck: against the push the car took (a rival into the back dents the
    // back); else the end that was leading (front when driving forwards).
    const h = this.hits, hl = Math.hypot(h.dvx, h.dvz);
    let local = this.impactLocal.set(0, 0.2, (Math.sign(s[S.speed]) || 1) * 2.2);
    if (hl > 0.5) {
      const fx = Math.sin(this.carYaw), fz = Math.cos(this.carYaw);
      const f = -(h.dvx * fx + h.dvz * fz) / hl, r = -(h.dvx * fz - h.dvz * fx) / hl;
      // Car frame: +z forward, +x along (fz, −fx) in the world.
      local = this.impactLocal.set(Math.abs(f) > 0.6 ? 0 : Math.sign(r) * 0.9, 0.2, Math.abs(f) > 0.4 ? Math.sign(f) * 2.2 : 0);
    }
    const def = carById(this.save.data.current), armour = def.armour ?? 1;
    if (armour === 1 || dv > 6) this.car.dent(local, dv / Math.sqrt(armour));
    this.rig.shake = Math.min(0.5, dv * 0.04);
    this.haptics.impact(dv);
    const d = this.save.data;
    const owned = d.owned[d.current];
    // (Armour hardly notices.)
    const tough = def.stats.toughness * armour;
    // Scraping along a wall is one hit after another: within half a second only what is worse than the last counts.
    const hurt = hitDamage(dv, tough);
    const now = performance.now(), fresh = now - this.hurtAt > 500;
    if (fresh || hurt > this.hurtBy) {
      owned.damage = Math.min(1, owned.damage + (fresh ? hurt : hurt - this.hurtBy));
      this.hurtBy = hurt;
    }
    if (hurt > 0) this.hurtAt = now;
    if (dv > 4) d.stats.crashes++;
    this.save.touch();
    this.audio.crash(dv);
    this.onImpact?.(dv);
  }

  /** The route being followed, and the waypoint it goes to. */
  private gps: { to: { x: number; z: number }; pts: number[] } | null = null;

  private updateGps(dt: number) {
    this.streetTimer -= dt;
    const p = this.car.position;
    if (this.streetTimer <= 0) {
      this.streetTimer = 0.4;
      const near = this.graph.nearest(p.x, p.z, 25);
      this.minimap.setStreet(near?.edge.name || (near && this.area === 'starter' ? 'Gali' : ''));
    }
    if (!this.waypoint) return;
    // (An event moves its own route on: a gate just missed keeps its line.)
    if (!this.silentRoute && Math.hypot(this.waypoint.x - p.x, this.waypoint.z - p.z) < 15) {
      this.hud.toast('You have arrived');
      this.setWaypoint(null);
      return;
    }
    this.routeTimer -= dt;
    if (this.routeTimer <= 0) {
      this.routeTimer = 1.5;
      // Still on it: the same route, without the stretch behind the car.
      const w = this.waypoint, left = this.gps && this.gps.to === w ? routeAhead(this.gps.pts, p.x, p.z, 22) : null;
      if (left) {
        this.gps!.pts = left;
        this.minimap.setRoute(left, this.silentRoute ? null : w);
        return;
      }
      const r = this.graph.route(p.x, p.z, w.x, w.z, true);
      this.gps = r && { to: w, pts: r };
      this.minimap.setRoute(r, this.silentRoute ? null : w);
      this.routePath.setRoute(r);
    }
  }
}

/** What is left of a route (x, z pairs) from the point on it nearest the car, or null if the car is more than `off` metres away from it. */
function routeAhead(r: number[], x: number, z: number, off: number): number[] | null {
  let best = off * off, at = -1, bx = 0, bz = 0, gone = 0;
  // (Only the next kilometre: a route that comes back past here later is not where the car is.)
  for (let i = 0; i + 3 < r.length && gone < 1000; i += 2) {
    const dx = r[i + 2] - r[i], dz = r[i + 3] - r[i + 1], l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - r[i]) * dx + (z - r[i + 1]) * dz) / l2));
    const px = r[i] + dx * t, pz = r[i + 1] + dz * t, d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < best) {
      best = d;
      at = i;
      bx = px;
      bz = pz;
    }
    gone += Math.sqrt(l2);
  }
  return at < 0 ? null : [bx, bz, ...r.slice(at + 2)];
}
