import * as THREE from 'three/webgpu';
import { carById } from '../cars/catalog';
import { readPad } from '../input/Input';
import { S } from '../sim/SimBridge';
import { Blast } from './Blast';
import type { Game } from './Game';
import './weapons.css';

/** Rounds per second (a 12.7 mm-class HMG cycles ~550-650 a minute; the tank's coax a bit faster). */
const ROF = 9.5, COAX_ROF = 11;
/** Heat per round, and cooling per second while firing / resting. */
const HEAT_SHOT = 0.045;
const COOL_FIRING = 0.12;
const COOL_REST = 0.34;
/** Locked out after overheating until the barrel is back under this. */
const COOL_OK = 0.3;
const RANGE = 260;
/** Muzzle in the gun group's frame: the end of the flash hider (see models/gunTruck). */
const MUZZLE = new THREE.Vector3(0, 0.02, 1.34);
const TRACER_SPEED = 330;
const TRACER_LEN = 12;
// RB: the gun takes it over from gear-up. On the tank LB is the coax (not gear-down) and D-pad right the missile.
const PAD_FIRE = 5, PAD_COAX = 4, PAD_MISSILE = 15;

/** The tank's 120 mm: reload (s) for a shell and a missile, speeds (m/s), blast radius (m). */
const RELOAD_SHELL = 4, RELOAD_MISSILE = 6;
const SHELL_SPEED = 150, MISSILE_SPEED0 = 38, MISSILE_SPEED = 105;
const BLAST_R = 9;
const SHELLS = 4;
type SoundName = 'shot' | 'cannon' | 'boom' | 'whoosh';
const SYNTH: Record<SoundName, (ctx: AudioContext) => AudioBuffer> = {
  shot: (c) => gunshot(c), cannon: (c) => cannonShot(c), boom: (c) => explosionSound(c), whoosh: (c) => whooshSound(c),
};
const TRUCK_SOUNDS: SoundName[] = ['shot'], TANK_SOUNDS: SoundName[] = ['shot', 'cannon', 'boom', 'whoosh'];
/** Turret traverse and gun elevation rates (rad/s) and elevation limits (rad). */
const TRAVERSE = 1.15, ELEVATE = 0.5, GUN_MIN = -0.14, GUN_MAX = 0.33;
/** Where the tank's gun rests: the shell meets the road ~45 m out. */
const PITCH_REST = -0.045;
/** Turning on the spot (rad/s). */
const PIVOT_RATE = 0.6;
/** Mouse aim: radians per pixel. */
const MOUSE_YAW = 0.0034, MOUSE_PITCH = 0.0011;

const TRACERS = 32;
const SPARKS = 120;
const CASINGS = 32;
const WRECKS = 4;

/** What a traffic agent looks like to the gun (see city/Traffic). */
type Agent = Game['traffic']['agents'][number];
type Ped = Game['crowd']['peds'][number];

/**
 * Anything else that can be shot at (a gangster, say): an upright cylinder standing at (x, y, z).
 * Add it to `game.weapons.targets`; the guns lock on to it, hit it and blow it over like the crowd.
 */
export interface GunTarget {
  x: number;
  y: number;
  z: number;
  /** Radius and height (m): a person is about 0.26 × 1.75. */
  r: number;
  h: number;
  /** False while it can't be hit (already down, faded out). */
  alive: boolean;
  /** Struck by a round going along (dx, dz) (unit); `solid` false for a graze. `byPlayer`: the player's gun. */
  hit(dx: number, dz: number, solid: boolean, byPlayer: boolean): void;
  /** In a blast: pushed along (dx, dz) (unit), k = 1 at its centre … 0 at the edge. */
  blast(dx: number, dz: number, k: number): void;
}

/** What a ray ran into first. One object is reused: read it before the next trace. */
export interface GunHit {
  kind: 'none' | 'world' | 'agent' | 'post' | 'ped' | 'target' | 'player';
  /** Distance, point and surface normal. */
  t: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  agent: Agent | null;
  post: BreakItem | null;
  ped: Ped | null;
  target: GunTarget | null;
  /** A person hit square on (else a graze). */
  solid: boolean;
}

/**
 * The breakable street furniture's own bookkeeping, as far as the gun needs it. These are the
 * Breakables class's private fields; everything is checked before use, so if they change the gun
 * simply stops felling posts instead of failing.
 */
interface BreakItem { kind: 'tree' | 'lamp' | 'pole'; x: number; y: number; z: number; r: number; sy: number; broken: boolean; health: number }
interface BreakInternals {
  grid?: Map<number, BreakItem[]>;
  snap?: (it: BreakItem, v: number, nx: number, nz: number, car: { x: number; y: number; z: number; yaw: number; vx: number; vz: number; hw: number; hl: number }) => void;
  burst?: (it: BreakItem, v: number, nx: number, nz: number) => void;
  /** Posts that have come down, each with a collider once it lies still. */
  fallers?: { px: number; pz: number; collider: number }[];
}
const BREAK_CELL = 24;
const POST_H: Record<BreakItem['kind'], number> = { pole: 5, lamp: 6, tree: 3 };

interface Shell { on: boolean; missile: boolean; x: number; y: number; z: number; dx: number; dy: number; dz: number; v: number; dist: number; trail: number; target: Agent | null }

/**
 * The guns: the Nahindra Armado's roof gun, and the BRDO Arjun's 120 mm (shells and guided
 * missiles) with its coaxial machine gun. The mouse (or right stick) swings the view and the gun
 * with it; hold the left button or X (RB) to fire. Machine-gun rounds are hitscan against the
 * sim's world (walls, ground), traffic, posts and people, with pooled tracers, flash, sparks, dust
 * and brass: people reel from a graze and go down from a solid hit, vehicles are knocked about,
 * everyone near scatters. Shells and missiles fly, trail smoke and burst: the blast throws traffic
 * and people, fells posts, leaves wrecks burning for a while. Live only in those two vehicles;
 * otherwise a frame costs a few comparisons.
 *
 * For anyone else with a gun (`game.weapons`): `shotAt()` fires a round from anywhere, `targets`
 * makes things shootable, `explode()` is a blast, `fx` the particle effects.
 */
export class Weapons {
  readonly fx = new Blast();
  readonly targets = new Set<GunTarget>();

  private root = new THREE.Group();
  private tracers: THREE.InstancedMesh;
  private sparks: THREE.InstancedMesh;
  private casings: THREE.InstancedMesh;
  private flash: THREE.Mesh;
  private shellMesh: THREE.InstancedMesh;
  private missileMesh: THREE.InstancedMesh;
  // Pools: flat arrays, no allocation per shot.
  private tr = new Float32Array(TRACERS * 8); // x y z dx dy dz dist head (head < 0: free)
  private trNext = 0;
  private sp = new Float32Array(SPARKS * 7); // x y z vx vy vz life
  private spNext = 0;
  private cs = new Float32Array(CASINGS * 9); // x y z vx vy vz age spin ground
  private csNext = 0;
  /** Something in that pool is alive (else its loop and upload are skipped). */
  private trLive = false;
  private spLive = false;
  private csLive = false;
  private live = 0;
  private compiled = 0;

  private kind: 'gunTruck' | 'tank' | null = null;
  private gun: THREE.Object3D | null = null;
  private gunBaseZ = 0;
  private builtFor: unknown = null;
  private turret: THREE.Object3D | null = null;
  private barrel: THREE.Object3D | null = null;
  private coax: THREE.Object3D | null = null;
  private tankMuzzle: THREE.Object3D | null = null;
  private turretYaw = 0;
  private gunPitch = 0;
  private recoil = 0;
  private armed = false;
  private heat = 0;
  private overheated = false;
  private fireT = 0;
  private kick = 0;
  private flashT = 0;
  private flashAt: THREE.Object3D | null = null;
  private scareT = 0;
  private honkT = 0;
  private hits = new WeakMap<object, { n: number; t: number }>();
  private now = 0;

  private reload = 0;
  private reloadFor = RELOAD_SHELL;
  private shells: Shell[] = Array.from({ length: SHELLS }, () => ({ on: false, missile: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, v: 0, dist: 0, trail: 0, target: null }));
  private flying = 0;
  private wrecks: { a: Agent | null; t: number; next: number }[] = Array.from({ length: WRECKS }, () => ({ a: null, t: 0, next: 0 }));
  private wreckNext = 0;

  private mouse = false;
  private mouseR = false;
  private keyX = false;
  private keyZ = false;
  /** Mouse aim: swing off the car's heading, gun pitch, seconds since the mouse last moved, edge push. */
  private aimYaw = 0;
  private aimPitch = 0;
  private aimIdle = 99;
  private edge = 0;

  private hud: HTMLDivElement;
  private heatFill: HTMLElement;
  private hint: HTMLElement;
  private title: HTMLElement;
  private cross: HTMLDivElement;
  private lastHeat = -1;
  private lastHot = false;
  private lastPad: boolean | null = null;
  private lastKind: string | null = null;

  private ctx: AudioContext | null = null;
  private out: AudioNode | null = null;
  private gain: GainNode | null = null;
  private bufs: Partial<Record<SoundName, AudioBuffer>> = {};
  private motor: { osc: OscillatorNode; osc2: OscillatorNode; whine: GainNode; tracks: AudioBufferSourceNode; clatter: GainNode } | null = null;

  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private sc = new THREE.Vector3();
  private muzzle = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private fwd = new THREE.Vector3(0, 0, 1);
  private normal = { x: 0, y: 1, z: 0 };
  private fakeCar = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, hw: 0.2, hl: 0.2 };
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private res: GunHit = { kind: 'none', t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, agent: null, post: null, ped: null, target: null, solid: false };
  /** Rounds fired and what they struck, since the page loaded (tests, stats). */
  readonly count = { rounds: 0, ped: 0, pedDown: 0, target: 0, agent: 0, post: 0, world: 0, shells: 0, blasts: 0, blastPeds: 0, blastAgents: 0, blastPosts: 0 };

  constructor(private game: Game, private prog: { readonly state: string } | null = null) {
    game.weapons = this;
    // The chase camera stays out of the buildings.
    game.rig.clear = (a, b) => {
      const len = this.v.subVectors(b, a).length() || 1;
      this.v.divideScalar(len);
      const t = game.sim.raycast(a.x, a.y, a.z, this.v.x, this.v.y, this.v.z, len + 0.4);
      return t < 0 ? 1 : Math.max(0.3, (t - 0.4) / len);
    };
    game.rig.overhang = (x, z) => game.world.awningOver(x, z);
    this.root.name = 'gunfire';
    const glow = (r: number, g: number, b: number) =>
      new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: true });
    const tracerGeo = new THREE.BoxGeometry(1, 1, 1);
    this.tracers = new THREE.InstancedMesh(tracerGeo, glow(5, 2.6, 0.9), TRACERS);
    this.sparks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.025, 0.025, 1), glow(4, 2.4, 0.9), SPARKS);
    this.casings = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.011, 0.011, 0.1, 6).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xc8963c, metalness: 1, roughness: 0.32 }),
      CASINGS,
    );
    this.shellMesh = new THREE.InstancedMesh(shellGeometry(), new THREE.MeshStandardMaterial({ color: 0x8d7a4a, metalness: 0.6, roughness: 0.4, emissive: 0xff7a22, emissiveIntensity: 0.6 }), SHELLS);
    this.missileMesh = new THREE.InstancedMesh(missileGeometry(), new THREE.MeshStandardMaterial({ color: 0xd8d6cc, metalness: 0.2, roughness: 0.5, side: THREE.DoubleSide }), SHELLS);
    this.flash = new THREE.Mesh(flashGeometry(), glow(6, 3.6, 1.3));
    (this.flash.material as THREE.Material).side = THREE.DoubleSide;
    for (const im of [this.tracers, this.sparks, this.casings, this.shellMesh, this.missileMesh]) {
      im.frustumCulled = false;
      im.castShadow = im.receiveShadow = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Drawn at zero size until the first frames, so the start-up compile builds their shaders.
      for (let i = 0; i < im.count; i++) im.setMatrixAt(i, this.zero);
      this.root.add(im);
    }
    this.flash.frustumCulled = false;
    this.flash.scale.setScalar(0.0001);
    this.root.add(this.flash, this.fx.root);
    // The car's exhaust and damage smoke are drawn with these too.
    game.skid.fx = this.fx;
    game.car.puff = (...a) => this.fx.puff(...a);
    for (let i = 0; i < TRACERS; i++) this.tr[i * 8 + 7] = -1;
    for (let i = 0; i < CASINGS; i++) this.cs[i * 9 + 6] = 99;
    game.scene.add(this.root);

    // HUD: barrel heat (or the tank's reload) and the trigger, bottom centre; a small reticle where the gun points.
    const hud = document.createElement('div');
    hud.className = 'wp-hud hidden';
    hud.innerHTML =
      '<div class="wp-top"><span class="wp-name">HMG</span><span class="wp-hint"></span></div>' +
      '<div class="wp-heat"><i></i></div>';
    this.hud = hud;
    this.heatFill = hud.querySelector('.wp-heat i')!;
    this.hint = hud.querySelector('.wp-hint')!;
    this.title = hud.querySelector('.wp-name')!;
    this.cross = document.createElement('div');
    this.cross.className = 'wp-cross hidden';
    document.body.append(hud, this.cross);
    // On a phone: a tap on the road fires the main gun, and these two the rest of the tank's.
    if (game.input.usingTouch) {
      const btn = (label: string, cls: string, set: (on: boolean) => void) => {
        const b = document.createElement('div');
        b.className = `touch-btn wp-btn ${cls}`;
        b.innerHTML = `<b>${label}</b>`;
        for (const [ev, on] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false], ['pointerleave', false]] as const)
          b.addEventListener(ev, (e) => {
            e.preventDefault();
            set(on);
            b.classList.toggle('down', on);
          });
        document.body.append(b);
      };
      btn('MG', 'mg', (on) => (this.mouseR = on));
      btn('Missile', 'missile', (on) => (this.keyZ = on));
    }

    // Trigger: left mouse button on the game view, or X. Tank: right button for the coax, Z for a missile.
    const canvas = game.r.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.armed) return;
      if (e.button === 0) this.mouse = true;
      if (e.button === 2) this.mouseR = true;
      this.aimIdle = 0;
    });
    canvas.addEventListener('contextmenu', (e) => this.armed && e.preventDefault());
    canvas.addEventListener('pointermove', (e) => {
      if (!this.armed || e.pointerType === 'touch') return;
      // (A window switch can report one huge jump.)
      const mx = Math.max(-120, Math.min(120, e.movementX)), my = Math.max(-80, Math.min(80, e.movementY));
      if (!mx && !my) return;
      this.aimYaw -= mx * MOUSE_YAW;
      this.pitchBy(-my * MOUSE_PITCH);
      this.aimIdle = 0;
      // Against the window's edge the cursor stops, the turret goes on for a moment.
      this.edge = e.clientX <= 2 ? 1 : e.clientX >= innerWidth - 3 ? -1 : 0;
    }, { passive: true });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.mouse = false;
      if (e.button === 2) this.mouseR = false;
    });
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyX' && e.code !== 'KeyZ') return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'KeyX') this.keyX = true;
      else this.keyZ = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyX') this.keyX = false;
      if (e.code === 'KeyZ') this.keyZ = false;
    });
    window.addEventListener('blur', () => this.release());

    // The engine sound's output, once audio starts (on the first key or click).
    const start = game.audio.onStart;
    game.audio.onStart = (ctx, out) => {
      start(ctx, out);
      this.ctx = ctx;
      this.out = out;
    };
    game.hooks.frame.push((dt) => this.update(dt));
  }

  private release() {
    this.mouse = this.mouseR = this.keyX = this.keyZ = false;
  }

  private pitchBy(d: number) {
    this.aimPitch = Math.max(this.kind === 'tank' ? GUN_MIN - PITCH_REST : -0.12, Math.min(GUN_MAX, this.aimPitch + d));
  }

  /** The gun of the current car: the tank's by name; the truck's is the group on its turret. */
  private findGun() {
    const built = this.game.car.car;
    if (built === this.builtFor) return this.gun;
    this.builtFor = built;
    this.gun = this.turret = this.barrel = this.coax = this.tankMuzzle = null;
    this.turretYaw = this.gunPitch = this.recoil = 0;
    const root = built?.root;
    if (!root) return null;
    if (this.kind === 'tank') {
      this.turret = root.getObjectByName('tankTurret') ?? null;
      this.barrel = root.getObjectByName('tankBarrel') ?? null;
      this.coax = root.getObjectByName('coax') ?? null;
      this.tankMuzzle = root.getObjectByName('tankMuzzle') ?? null;
      if (this.turret && this.barrel && this.coax && this.tankMuzzle) this.gun = root.getObjectByName('tankGun') ?? null;
      this.gunBaseZ = this.gun?.position.z ?? 0;
    } else {
      for (let i = root.children.length - 1; i >= 0; i--) {
        const t = root.children[i] as THREE.Group;
        if (!t.isGroup || t.position.y < 0.8) continue;
        const gun = t.children.find((c) => (c as THREE.Group).isGroup && c.children.some((m) => (m as THREE.Mesh).isMesh));
        if (gun) {
          this.gun = gun;
          this.gunBaseZ = gun.position.z;
          break;
        }
      }
    }
    if (!this.gun && import.meta.env.DEV) console.warn('Weapons: no turret gun found on the vehicle');
    return this.gun;
  }

  private update(dt: number) {
    const g = this.game;
    this.now += dt;
    const model = carById(g.save.data.current).model;
    const kind = model === 'gunTruck' || model === 'tank' ? model : null;
    if (kind !== this.kind) {
      this.kind = kind;
      this.builtFor = null;
      this.reload = this.heat = 0;
      this.overheated = false;
    }
    if (kind) this.prepare();
    const quiet = g.paused || g.indoors || g.minimap.bigOpen || this.prog?.state === 'countdown' || document.body.classList.contains('in-menu');
    const armed = !!kind && !quiet && !!this.findGun();
    if (armed !== this.armed) {
      this.armed = armed;
      g.gunArmed = armed;
      g.coaxArmed = armed && kind === 'tank';
      this.hud.classList.toggle('hidden', !armed);
      this.cross.classList.toggle('hidden', !armed);
      document.body.classList.toggle('armed', armed);
      document.body.classList.toggle('tank-armed', armed && kind === 'tank');
      if (!armed) this.release();
      this.aimYaw = this.aimPitch = 0;
      this.aimIdle = 99;
      this.edge = 0;
      g.rig.aimYaw = 0;
    }
    if (kind || this.live || this.flying || this.fx.live) {
      const pad = g.input.usingGamepad ? readPad() : null;
      if (armed) this.steerAim(dt, pad);
      if (kind === 'tank') this.tank(dt, pad);
      else if (kind) this.machineGun(dt, armed && (this.mouse || this.keyX || !!pad?.buttons[PAD_FIRE]?.pressed), ROF);
      if (armed) this.updateHud();
      this.kick = Math.max(0, this.kick - dt * 1.2);
      if (this.gun && kind !== 'tank') this.gun.position.z = this.gunBaseZ - this.kick;
      if (!g.paused) this.fly(dt);
    }
    this.motorSound(kind === 'tank' && armed, dt);
    this.animate(dt);
  }

  /** The mouse or right stick swings the view (and so the gun) off the car's heading; at rest it comes back while driving. */
  private steerAim(dt: number, pad: ReturnType<typeof readPad>) {
    const g = this.game;
    this.aimIdle += dt;
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
      const x = dz(pad.axes[2] ?? 0), y = dz(pad.axes[3] ?? 0);
      if (x || y) {
        this.aimYaw -= x * Math.abs(x) * 2.6 * dt;
        this.pitchBy(-y * 0.35 * dt);
        this.aimIdle = 0;
      }
    } else if (this.edge && this.aimIdle < 1.2) this.aimYaw += this.edge * 1.6 * dt;
    this.aimYaw = Math.atan2(Math.sin(this.aimYaw), Math.cos(this.aimYaw));
    const firing = this.mouse || this.mouseR || this.keyX;
    if (firing) this.aimIdle = Math.min(this.aimIdle, 1);
    if (this.aimIdle > 4 && Math.abs(g.sim.curr[S.speed]) > 4) {
      const k = 1 - Math.exp(-1.6 * dt);
      this.aimYaw -= this.aimYaw * k;
      this.aimPitch -= this.aimPitch * k;
    }
    let d = this.aimYaw - g.rig.aimYaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    g.rig.aimYaw += d * (1 - Math.exp(-14 * dt));
  }

  /** Belt-fed fire: rate, heat and the lock-out. */
  private machineGun(dt: number, trigger: boolean, rof: number) {
    if (this.overheated && this.heat < COOL_OK) this.overheated = false;
    this.heat = Math.max(0, this.heat - dt * (trigger ? COOL_FIRING : COOL_REST));
    if (trigger && !this.overheated) {
      this.fireT += dt;
      // At most two rounds a frame (a long hitch doesn't empty the belt at once).
      let n = 0;
      while (this.fireT >= 1 / rof && n < 2) {
        this.fireT -= 1 / rof;
        n++;
        this.shoot(rof);
        if (this.overheated) break;
      }
    } else this.fireT = Math.min(this.fireT, 1 / rof);
  }

  // ---------- Tank ----------

  private tank(dt: number, pad: ReturnType<typeof readPad>) {
    const armed = this.armed, g = this.game;
    this.reload = Math.max(0, this.reload - dt);
    this.coaxOn = armed && (this.mouseR || !!pad?.buttons[PAD_COAX]?.pressed);
    if (this.gun) this.lay(dt);
    this.machineGun(dt, this.coaxOn, COAX_ROF);
    if (armed) {
      const missile = this.keyZ || (!g.repairOffer && !!pad?.buttons[PAD_MISSILE]?.pressed);
      if (this.reload <= 0) {
        if (missile) this.fireMain(true);
        else if (this.mouse || this.keyX || !!pad?.buttons[PAD_FIRE]?.pressed) this.fireMain(false);
      }
      this.plough();
      this.pivot();
    }
  }

  /** Turns the turret and lifts the gun towards the aim, at a powered traverse's rate; recoil runs out. */
  private lay(dt: number) {
    const turret = this.turret!, gun = this.gun!, parent = turret.parent;
    if (!parent) return;
    let wantYaw = 0, wantPitch = 0;
    if (this.armed) {
      gun.updateWorldMatrix(true, false);
      this.v.setFromMatrixPosition(gun.matrixWorld);
      this.aim(this.v, this.v2);
      // Into the hull's frame (it may stand on a slope).
      this.m.copy(parent.matrixWorld).invert();
      this.v2.transformDirection(this.m);
      wantYaw = Math.atan2(this.v2.x, this.v2.z);
      wantPitch = Math.max(GUN_MIN, Math.min(GUN_MAX, Math.asin(Math.max(-1, Math.min(1, this.v2.y)))));
    }
    let d = wantYaw - this.turretYaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const step = Math.max(-TRAVERSE * dt, Math.min(TRAVERSE * dt, d * Math.min(1, dt * 14)));
    this.turretYaw += step;
    this.traverse = dt > 0 ? Math.abs(step) / dt : 0;
    this.gunPitch += Math.max(-ELEVATE * dt, Math.min(ELEVATE * dt, wantPitch - this.gunPitch));
    turret.rotation.y = this.turretYaw;
    gun.rotation.x = -this.gunPitch;
    // Out hard, back slowly on the recuperator.
    this.recoil = Math.max(0, this.recoil - dt * 0.55);
    this.barrel!.position.z = -this.recoil;
  }
  private traverse = 0;
  /** The machine gun beside the main gun is firing: the turret follows people too. */
  private coaxOn = false;

  /** The main gun: a shell, or a missile through the same tube that homes on the vehicle locked. */
  private fireMain(missile: boolean) {
    const g = this.game, gun = this.gun!;
    gun.updateWorldMatrix(true, true);
    const s = this.shells.find((x) => !x.on);
    if (!s) return;
    const o = this.muzzle.setFromMatrixPosition(this.tankMuzzle!.matrixWorld);
    const d = this.dir.copy(this.fwd).transformDirection(gun.matrixWorld);
    s.on = true;
    s.missile = missile;
    s.target = missile ? this.lockedAgent : null;
    s.x = o.x;
    s.y = o.y;
    s.z = o.z;
    s.dx = d.x;
    s.dy = d.y;
    s.dz = d.z;
    s.v = missile ? MISSILE_SPEED0 : SHELL_SPEED;
    s.dist = s.trail = 0;
    this.flying++;
    this.count.shells++;
    this.reload = this.reloadFor = missile ? RELOAD_MISSILE : RELOAD_SHELL;
    const ground = this.ground();
    this.fx.cannon(o.x, o.y, o.z, d.x, d.y, d.z, ground);
    this.recoil = 0.42;
    // Muzzle poked into a wall or a car: it goes off right there.
    this.v.setFromMatrixPosition(gun.matrixWorld);
    const h = this.trace(this.v, d, this.v.distanceTo(o));
    if (h.kind !== 'none') {
      this.land(s, h);
    }
    // Recoil: the hull rocks back on its suspension (a shove at gun height).
    const c = g.sim.curr, mass = g.sim.getParam(g.sim.paramIndex('mass')) || 2500, J = mass * (missile ? 0.45 : 0.9);
    // Fired over the side it would tip on its short axis: the push goes in lower there.
    const along = Math.abs(d.x * Math.sin(g.carYaw) + d.z * Math.cos(g.carYaw));
    g.sim.applyCarImpulse(-d.x * J, 0, -d.z * J, c[S.pos], c[S.pos + 1] + 0.25 + 1.25 * along * along, c[S.pos + 2]);
    g.rig.shake = Math.max(g.rig.shake, 0.75);
    g.haptics.impact(9);
    this.play('cannon', 1, missile ? 0.86 : 0.96 + Math.random() * 0.08, 0);
    if (missile) this.play('whoosh', 0.7, 1, 0);
    this.scare(o.x, o.z, 38);
    g.traffic.playerHonk(o.x, o.z, d.x, d.z);
  }

  /** Shells and missiles in flight: steer, trail smoke, burst on the first thing in the way. */
  private fly(dt: number) {
    if (!this.flying) {
      if (this.shellMesh.visible && this.compiled >= 3) this.shellMesh.visible = this.missileMesh.visible = false;
      return;
    }
    let ns = 0, nm = 0;
    for (const s of this.shells) {
      if (!s.on) continue;
      if (s.missile) {
        s.v = Math.min(MISSILE_SPEED, s.v + 95 * dt);
        const a = s.target;
        if (a && !a.gone) {
          // Turn towards the target, no faster than its fins allow.
          this.v.set(a.x - s.x, a.y + a.half[1] - s.y, a.z - s.z).normalize();
          this.v2.set(s.dx, s.dy, s.dz);
          const ang = this.v2.angleTo(this.v);
          if (ang < 1.4 && ang > 1e-3) this.v2.lerp(this.v, Math.min(1, (2.4 * dt) / ang)).normalize();
          s.dx = this.v2.x;
          s.dy = this.v2.y;
          s.dz = this.v2.z;
        }
      }
      const step = s.v * dt;
      const h = this.trace(this.v.set(s.x, s.y, s.z), this.v2.set(s.dx, s.dy, s.dz), step);
      const run = h.kind === 'none' ? step : h.t;
      // Smoke trail: a missile's is thick and white with its motor burning at the head; a shell's a thin wisp.
      const gap = s.missile ? 0.8 : 2;
      for (s.trail += run; s.trail >= gap; s.trail -= gap) {
        const k = run - s.trail;
        const x = s.x + s.dx * k, y = s.y + s.dy * k, z = s.z + s.dz * k;
        if (s.missile) this.fx.puff(x, y, z, -s.dx * 5 + (Math.random() - 0.5), 0.3 + Math.random() * 0.4, -s.dz * 5 + (Math.random() - 0.5), 1.6 + Math.random() * 0.8, 0.75, 2.4, 0.66, 0.65, 0.63, 0.42, 3, 0.15, 1.1, 0.12);
        else this.fx.puff(x, y, z, (Math.random() - 0.5) * 0.6, 0.2, (Math.random() - 0.5) * 0.6, 0.75 + Math.random() * 0.3, 0.12, 0.75, 0.6, 0.59, 0.57, 0.3, 2, 0.1);
      }
      if (h.kind !== 'none') {
        this.land(s, h);
        continue;
      }
      s.x += s.dx * step;
      s.y += s.dy * step;
      s.z += s.dz * step;
      s.dist += step;
      if (s.dist > RANGE * 1.6) {
        // Out of range: it bursts in the air.
        h.x = s.x;
        h.y = s.y;
        h.z = s.z;
        h.nx = h.nz = 0;
        h.ny = 1;
        this.land(s, h);
        continue;
      }
      this.fx.flare(s.x - s.dx * 0.6, s.y - s.dy * 0.6, s.z - s.dz * 0.6, 0.05, s.missile ? 2.4 : 1.7, 5, 2.3, 0.6, 0.9);
      this.q.setFromUnitVectors(this.fwd, this.v2.set(s.dx, s.dy, s.dz));
      this.m.compose(this.v.set(s.x, s.y, s.z), this.q, this.sc.set(1, 1, 1));
      if (s.missile) this.missileMesh.setMatrixAt(nm++, this.m);
      else this.shellMesh.setMatrixAt(ns++, this.m);
    }
    this.shellMesh.count = ns;
    this.missileMesh.count = nm;
    this.shellMesh.visible = ns > 0;
    this.missileMesh.visible = nm > 0;
    this.shellMesh.instanceMatrix.needsUpdate = this.missileMesh.instanceMatrix.needsUpdate = true;
  }

  private land(s: Shell, h: GunHit) {
    s.on = false;
    s.target = null;
    this.flying--;
    // (Copied out: the blast traces nothing, but keep it safe from the shared result.)
    this.explode(h.x, h.y, h.z, h.nx, h.ny, h.nz);
  }

  /**
   * A blast at (x, y, z) on a surface with normal n: effects, sound, shake; vehicles within `r`
   * thrown and (closer in) wrecked, people thrown off their feet, posts felled, the rest scatter.
   */
  explode(x: number, y: number, z: number, nx = 0, ny = 1, nz = 0, r = BLAST_R, byPlayer = true) {
    const g = this.game, cam = g.camera.position, k = r / BLAST_R;
    const down = g.sim.raycast(x + nx * 0.3, y + ny * 0.3 + 0.2, z + nz * 0.3, 0, -1, 0, 30);
    const ground = down >= 0 ? y + ny * 0.3 + 0.2 - down : y;
    this.count.blasts++;
    this.fx.explosion(x, y, z, nx, ny, nz, ground, k);
    const dc = Math.hypot(cam.x - x, cam.y - y, cam.z - z);
    this.play('boom', Math.min(1, 1.25 / (1 + dc / 45)), 0.92 + Math.random() * 0.14, dc);
    g.rig.shake = Math.max(g.rig.shake, 1.1 * k * Math.max(0, 1 - dc / 120));
    // A burst high on a wall doesn't reach the street under it as hard.
    const reach = Math.max(r * 0.35, Math.sqrt(Math.max(0, r * r - Math.max(0, y - ground - 1) ** 2)));
    for (const a of g.traffic.agents) {
      if (a.gone) continue;
      const dx = a.x - x, dz = a.z - z, c = Math.hypot(dx, dz), d = Math.max(0, c - a.half[2] * 0.6);
      if (d > reach || Math.abs(a.y - ground) > 5) continue;
      const f = 1 - d / reach, m = g.traffic.massOf(a);
      // Blast pressure on its side: light ones fly, a bus only slides.
      const dv = (4 + 13 * f) * Math.min(1.25, Math.pow(1300 / m, 0.6));
      const ux = c > 0.1 ? dx / c : Math.sin(a.yaw), uz = c > 0.1 ? dz / c : Math.cos(a.yaw);
      a.hitAge = Math.max(a.hitAge, 1);
      // Struck off its middle, at the point of its body nearest the burst, so it spins.
      if (g.traffic.shove(a, ux * dv, uz * dv, a.x - ux * a.half[0] + uz * a.half[2] * 0.5 * (Math.random() - 0.5), a.z - uz * a.half[0] - ux * a.half[2] * 0.5 * (Math.random() - 0.5), f > 0.25)) {
        this.count.blastAgents++;
        if (f > 0.45 && a.half[1] > 0.5) this.burning(a);
      }
    }
    this.count.blastPeds += g.crowd.blast(x, z, reach);
    for (const t of this.targets) {
      const dx = t.x - x, dz = t.z - z, d = Math.hypot(dx, dz);
      if (!t.alive || d > reach) continue;
      t.blast(d > 0.05 ? dx / d : 1, d > 0.05 ? dz / d : 0, 1 - d / reach);
    }
    this.fellPosts(x, z, reach * 0.75);
    if (byPlayer) this.scare(x, z, r * 5);
  }

  /** Leaves a wreck smoking for a while. */
  private burning(a: Agent) {
    const w = this.wrecks.find((q) => q.a === a) ?? this.wrecks[this.wreckNext++ % WRECKS];
    w.a = a;
    w.t = 9;
    w.next = 0;
  }

  private burnWrecks(dt: number) {
    for (const w of this.wrecks) {
      const a = w.a;
      if (!a) continue;
      if ((w.t -= dt) <= 0 || a.gone) {
        w.a = null;
        continue;
      }
      if ((w.next -= dt) > 0) continue;
      w.next = 0.11;
      const f = a.half[2] * 0.6;
      this.fx.burn(a.x + Math.sin(a.yaw) * f, a.y + a.half[1] * 1.2, a.z + Math.cos(a.yaw) * f, Math.min(1, w.t / 3));
    }
  }

  /** Posts within r of a blast come down, away from it. */
  private fellPosts(x: number, z: number, r: number) {
    const b = this.game.world.breakables as unknown as BreakInternals;
    if (!(b.grid instanceof Map) || typeof b.snap !== 'function') return;
    let n = 0;
    for (let cx = Math.floor((x - r) / BREAK_CELL); cx <= Math.floor((x + r) / BREAK_CELL); cx++)
      for (let cz = Math.floor((z - r) / BREAK_CELL); cz <= Math.floor((z + r) / BREAK_CELL); cz++) {
        const list = b.grid.get((cx + 4096) * 8192 + (cz + 4096));
        if (!list) continue;
        for (const it of list) {
          const dx = it.x - x, dz = it.z - z, d = Math.hypot(dx, dz);
          if (it.broken || d > r || n >= 5) continue;
          n++;
          it.health = 0;
          this.v.set(d > 0.1 ? dx / d : 1, 0, d > 0.1 ? dz / d : 0);
          this.hitPost(it, this.v);
          this.count.blastPosts++;
        }
      }
  }

  /** Fifty-eight tonnes on the move: traffic in its way is shouldered aside before the hulls meet. */
  private plough() {
    const g = this.game, s = g.sim.curr, P = g.traffic.player;
    const vx = P.vx, vz = P.vz, sp = Math.hypot(vx, vz);
    this.crushPosts(sp);
    if (sp < 0.7) return;
    const px = s[S.pos], pz = s[S.pos + 2], fx = Math.sin(g.carYaw), fz = Math.cos(g.carYaw);
    const dirx = vx / sp, dirz = vz / sp;
    for (const a of g.traffic.agents) {
      const dx = a.x - px, dz = a.z - pz;
      if (a.gone || a.hitAge < 0.3 || dx * dx + dz * dz > 150) continue;
      // The agent's box in the hull's frame (its bounding rectangle there): touching, or about to?
      const co = Math.abs(Math.cos(a.yaw - g.carYaw)), si = Math.abs(Math.sin(a.yaw - g.carYaw));
      const ex = P.hw + a.half[0] * co + a.half[2] * si, ez = P.hl + a.half[2] * co + a.half[0] * si;
      const lz = dx * fx + dz * fz, lx = dx * fz - dz * fx;
      const ahead = 0.25 + sp * 0.06;
      if (Math.abs(lx) > ex + 0.05 || Math.abs(lz) > ez + ahead || dx * dirx + dz * dirz < 0) continue;
      // Up to the hull's own speed and a little more along its path, and out to the nearer side.
      const side = Math.sign(lx) || 1, out = 0.8 + sp * 0.22;
      const av = a.knock > 0 ? a.kvx * dirx + a.kvz * dirz : a.speed * (Math.sin(a.yaw) * dirx + Math.cos(a.yaw) * dirz);
      const dv = Math.max(0, sp + 1.6 - av);
      if (dv < 0.5) continue;
      g.traffic.shove(a, dirx * dv + fz * side * out, dirz * dv - fx * side * out, px + fx * P.hl * Math.sign(lz) + fz * Math.max(-P.hw, Math.min(P.hw, lx)), pz + fz * P.hl * Math.sign(lz) - fx * Math.max(-P.hw, Math.min(P.hw, lx)), sp > 3.5);
      if (sp > 3 && this.now - this.crunchT > 0.25) {
        this.crunchT = this.now;
        g.audio.crash(Math.min(9, 2 + sp * 0.6));
        g.rig.shake = Math.max(g.rig.shake, 0.18);
        this.impact(px + fx * P.hl + fz * lx * 0.6, a.y + 0.7, pz + fz * P.hl - fx * lx * 0.6, dirx, 0.4, dirz, true);
      }
    }
  }
  private crunchT = 0;

  /** Posts and young trees in front of the hull go down at any speed, and nothing lying in the road stops the tracks. */
  private crushPosts(sp: number) {
    const g = this.game, s = g.sim.curr, P = g.traffic.player, b = g.world.breakables as unknown as BreakInternals;
    const px = s[S.pos], pz = s[S.pos + 2];
    if (Array.isArray(b.fallers))
      for (const f of b.fallers)
        if (f.collider && Math.hypot(f.px - px, f.pz - pz) < P.hl + 8) {
          g.sim.removeStatic(f.collider);
          f.collider = 0;
        }
    const push = Math.abs(s[S.throttle]) > 0.2 || sp > 0.6;
    if (!push || !(b.grid instanceof Map)) return;
    const fx = Math.sin(g.carYaw), fz = Math.cos(g.carYaw), dir = s[S.gear] < 0 ? -1 : 1, r = P.hl + 1.5;
    for (let cx = Math.floor((px - r) / BREAK_CELL); cx <= Math.floor((px + r) / BREAK_CELL); cx++)
      for (let cz = Math.floor((pz - r) / BREAK_CELL); cz <= Math.floor((pz + r) / BREAK_CELL); cz++) {
        const list = b.grid.get((cx + 4096) * 8192 + (cz + 4096));
        if (!list) continue;
        for (const it of list) {
          if (it.broken) continue;
          const dx = it.x - px, dz = it.z - pz, lz = (dx * fx + dz * fz) * dir, lx = dx * fz - dz * fx;
          if (Math.abs(lx) > P.hw + it.r + 0.15 || lz < 0 || lz > P.hl + it.r + 0.3 + sp * 0.05) continue;
          it.health = 0;
          this.v.set(fx * dir, 0, fz * dir);
          this.hitPost(it, this.v);
          g.rig.shake = Math.max(g.rig.shake, 0.15);
        }
      }
  }

  /** Standing still with only the steering held: one track forward, one back, and the hull turns on the spot. */
  private pivot() {
    const g = this.game, s = g.sim.curr, steer = g.input.steer;
    if (Math.abs(steer) < 0.15 || g.input.throttle > 0.05 || g.input.brake > 0.05 || g.input.handbrake || Math.abs(s[S.speed]) > 1.5 || s[S.contacts] < 2) return;
    const mass = g.sim.getParam(g.sim.paramIndex('mass')) || 2500, P = g.traffic.player;
    const inertia = (mass / 3) * (P.hw * P.hw + P.hl * P.hl);
    // Yaw grows to the left (steer is + to the right). A pair of opposite pushes at nose and tail.
    const rate = g.sim.curr[S.yawRate], L = inertia * (-steer * PIVOT_RATE - rate) * 0.8;
    const fx = Math.sin(g.carYaw), fz = Math.cos(g.carYaw), J = L / (2 * 2.5);
    // (The idling gearbox would creep it forward: held.)
    const creep = -s[S.speed] * mass * 0.25;
    g.sim.applyCarImpulse(fx * creep, 0, fz * creep, s[S.pos], s[S.pos + 1], s[S.pos + 2]);
    g.sim.applyCarImpulse(fz * J, 0, -fx * J, s[S.pos] + fx * 2.5, s[S.pos + 1], s[S.pos + 2] + fz * 2.5);
    g.sim.applyCarImpulse(-fz * J, 0, fx * J, s[S.pos] - fx * 2.5, s[S.pos + 1], s[S.pos + 2] - fz * 2.5);
  }

  // ---------- HUD and aim ----------

  private updateHud() {
    const tank = this.kind === 'tank', pad = this.game.input.usingGamepad;
    if (this.lastKind !== this.kind || pad !== this.lastPad) {
      this.lastKind = this.kind;
      this.lastPad = pad;
      this.hud.classList.toggle('tank', tank);
      this.title.textContent = tank ? '120 MM' : 'HMG';
      this.hint.innerHTML = this.game.input.usingTouch ? (tank ? 'Tap the road to fire' : 'Hold on the road to fire') : tank
        ? pad ? '<kbd>RB</kbd> shell <kbd>D-pad ▸</kbd> missile <kbd>LB</kbd> MG' : '<kbd>LMB</kbd> shell <kbd>Z</kbd> missile <kbd>RMB</kbd> MG'
        : pad ? 'Hold <kbd>RB</kbd> to fire' : 'Hold <kbd>LMB</kbd> or <kbd>X</kbd> to fire';
      this.lastHeat = -1;
    }
    // The truck shows barrel heat; the tank its reload (full and green: loaded).
    const val = tank ? 1 - this.reload / this.reloadFor : this.heat;
    const h = Math.round(val * 60);
    if (h !== this.lastHeat || this.overheated !== this.lastHot) {
      this.lastHeat = h;
      this.lastHot = this.overheated;
      this.heatFill.style.transform = `scaleX(${h / 60})`;
      this.hud.classList.toggle('hot', this.overheated);
      this.hud.classList.toggle('warm', !tank && !this.overheated && this.heat > 0.7);
      this.hud.classList.toggle('loaded', tank && this.reload <= 0);
    }
    // Reticle where the rounds will land (refreshed a few times a second: it is a raycast).
    this.aimT -= 1;
    if (this.aimT <= 0) {
      this.aimT = tank ? 2 : 4;
      const gun = this.gun!;
      gun.updateWorldMatrix(true, false);
      if (tank) {
        // Down the barrel, so it shows where the turret has got to.
        this.v.setFromMatrixPosition(gun.matrixWorld);
        this.v2.copy(this.fwd).transformDirection(gun.matrixWorld);
        this.v.addScaledVector(this.v2, 5.5);
        const hit = this.trace(this.v, this.v2, RANGE);
        this.reticle.copy(this.v).addScaledVector(this.v2, hit.kind === 'none' ? RANGE : hit.t);
      } else {
        this.v.copy(MUZZLE).applyMatrix4(gun.matrixWorld);
        this.aim(this.v, this.v2);
        this.reticle.copy(this.v).addScaledVector(this.v2, this.aimDist);
      }
    }
    this.v.copy(this.reticle).project(this.game.camera);
    if (this.locked !== this.lastLocked) {
      this.lastLocked = this.locked;
      this.cross.classList.toggle('lock', this.locked);
    }
    const on = this.v.z < 1 && Math.abs(this.v.x) < 1.2 && Math.abs(this.v.y) < 1.2;
    this.cross.style.opacity = on ? '' : '0';
    if (on) this.cross.style.translate = `${((this.v.x + 1) / 2) * innerWidth}px ${((1 - this.v.y) / 2) * innerHeight}px`;
  }

  private aimT = 0;
  private aimDist = 60;
  private reticle = new THREE.Vector3();
  private camDir = new THREE.Vector3();

  /**
   * Where a round from `o` goes. The turret turns with the view, so the view's heading is the
   * aim; a vehicle, person or registered target within a few degrees of it (in the open, up to
   * 120 m) is locked on and aimed at (an arcade assist: the chase camera looks down at the truck,
   * so its centre line is no use for height). With nothing locked the machine gun sweeps the road
   * at chest height ~30 m out and the tank's gun lies along its set pitch. While the truck's turret
   * is still swinging round, the round goes along the barrel.
   */
  private aim(o: THREE.Vector3, out: THREE.Vector3) {
    const g = this.game, tank = this.kind === 'tank';
    if (g.rig.mode === 'cinematic') {
      // That camera circles the car: the gun keeps to the road ahead and the mouse.
      this.camDir.set(Math.sin(g.carYaw + g.rig.aimYaw), 0, Math.cos(g.carYaw + g.rig.aimYaw));
    } else g.camera.getWorldDirection(this.camDir);
    let hx = this.camDir.x, hz = this.camDir.z;
    const hl = Math.hypot(hx, hz) || 1;
    hx /= hl;
    hz /= hl;
    // Aim point of the best thing near the line: (x, y, z), its distance and size.
    let bestScore = Infinity, tx = 0, ty = 0, tz = 0, slack = 0;
    let best: Agent | null = null, any = false;
    const near = tank ? 9 : 4;
    for (const a of g.traffic.agents) {
      if (a.gone) continue;
      const dx = a.x - o.x, dz = a.z - o.z;
      const dist = Math.hypot(dx, dz);
      if (dist < near || dist > 120) continue;
      const cos = (dx * hx + dz * hz) / dist;
      if (cos < 0.9925) continue; // ±7°
      const score = (1 - cos) * 400 + dist * 0.02;
      if (score < bestScore) {
        bestScore = score;
        best = a;
        any = true;
        tx = a.x;
        ty = a.y + a.half[1] * 0.9;
        tz = a.z;
        slack = a.half[2] + 0.5;
      }
    }
    // People: only close to the line (±3.5°), so the gun doesn't hop about a busy footpath.
    if (!tank || this.coaxOn)
      for (const p of g.crowd.peds) {
        if (p.removed || p.role === 3 || p.down > 0 || p.alpha < 0.5) continue;
        const dx = p.x - o.x, dz = p.z - o.z, dist = Math.hypot(dx, dz);
        if (dist < (tank ? 7 : 3) || dist > 80) continue;
        const cos = (dx * hx + dz * hz) / dist;
        if (cos < 0.9981) continue;
        const score = (1 - cos) * 400 + dist * 0.02;
        if (score < bestScore) {
          bestScore = score;
          best = null;
          any = true;
          tx = p.x;
          ty = p.y + 1.15 * p.size;
          tz = p.z;
          slack = 0.6;
        }
      }
    for (const t of this.targets) {
      if (!t.alive) continue;
      const dx = t.x - o.x, dz = t.z - o.z, dist = Math.hypot(dx, dz);
      if (dist < 3 || dist > 120) continue;
      const cos = (dx * hx + dz * hz) / dist;
      if (cos < 0.995) continue;
      const score = (1 - cos) * 300 + dist * 0.02 - 0.2; // armed men first
      if (score < bestScore) {
        bestScore = score;
        best = null;
        any = true;
        tx = t.x;
        ty = t.y + t.h * 0.65;
        tz = t.z;
        slack = t.r + 0.5;
      }
    }
    if (any) {
      out.set(tx - o.x, ty - o.y, tz - o.z);
      const dist = out.length() || 1;
      out.divideScalar(dist);
      // Behind a wall: no lock.
      const t = g.sim.raycast(o.x, o.y, o.z, out.x, out.y, out.z, dist);
      if (t >= 0 && t < dist - slack - 0.4) any = false;
      else this.aimDist = dist;
    }
    this.locked = any;
    this.lockedAgent = any ? best : null;
    if (!any) {
      if (tank) {
        const p = PITCH_REST + this.aimPitch;
        out.set(hx * Math.cos(p), Math.sin(p), hz * Math.cos(p));
      } else {
        // Level with the view's heading, dipping to ~1 m above the road 30 m out (the mouse lifts it).
        out.set(hx * 30, this.ground() + 1 - o.y + this.aimPitch * 30, hz * 30).normalize();
        const t = g.sim.raycast(o.x, o.y, o.z, out.x, out.y, out.z, RANGE);
        this.aimDist = t > 0 ? t : RANGE;
      }
    }
    // Barrel direction: if the aim is well off it (turret still turning), shoot along the barrel.
    if (!tank) {
      this.tmpB.copy(this.fwd).transformDirection(this.gun!.matrixWorld);
      if (out.x * this.tmpB.x + out.z * this.tmpB.z < 0.93 * Math.hypot(this.tmpB.x, this.tmpB.z)) {
        out.copy(this.tmpB);
        this.aimDist = 60;
        this.locked = false;
      }
    }
    return out;
  }
  private locked = false;
  private lockedAgent: Agent | null = null;
  private lastLocked = false;
  private tmpB = new THREE.Vector3();

  /** The road under the player's car. */
  private ground() {
    return this.game.car.position.y + (this.game.car.car?.groundY ?? -0.5);
  }

  // ---------- Rounds ----------

  /**
   * The first thing along the ray from `o` (unit `d`) within `max` m: the world (walls, ground,
   * from the sim), vehicles, posts, people, registered targets, and the player's car if asked.
   * Returns a shared object. `skip`: a target the ray starts from.
   */
  trace(o: THREE.Vector3, d: THREE.Vector3, max: number, player = false, skip: GunTarget | null = null): GunHit {
    const g = this.game, r = this.res;
    r.agent = r.post = r.ped = r.target = null;
    r.solid = false;
    let t = g.sim.raycast(o.x, o.y, o.z, d.x, d.y, d.z, max, this.normal);
    r.kind = t >= 0 ? 'world' : 'none';
    if (t < 0) t = max;
    r.nx = this.normal.x;
    r.ny = this.normal.y;
    r.nz = this.normal.z;
    // (Traffic near the car is also a box in the sim: a little tolerance finds whose it was.)
    for (const a of g.traffic.agents) {
      if (a.gone) continue;
      const lim = r.kind === 'none' ? t : t + 0.4;
      const ta = rayAgent(o, d, a, lim);
      if (ta >= 0 && ta <= lim) {
        t = Math.min(t, ta);
        r.agent = a;
        r.kind = 'agent';
      }
    }
    if (player) {
      const c = g.sim.curr, P = g.traffic.player, B = this.playerBox;
      B.x = c[S.pos];
      B.z = c[S.pos + 2];
      B.y = this.ground();
      B.yaw = g.carYaw;
      B.half[0] = P.hw;
      B.half[1] = carById(g.save.data.current).height / 2;
      B.half[2] = P.hl;
      const tp = rayAgent(o, d, B, t);
      if (tp >= 0) {
        t = tp;
        r.kind = 'player';
        r.agent = null;
      }
    }
    const post = this.rayPosts(o, d, t);
    if (post.t >= 0) {
      t = post.t;
      r.post = post.it;
      r.agent = null;
      r.kind = 'post';
    }
    // People: an upright cylinder each, a square hit in the middle and a graze at the edge.
    const h2 = d.x * d.x + d.z * d.z;
    if (h2 > 0.02) {
      const h = Math.sqrt(h2);
      for (const p of g.crowd.peds) {
        const dx = p.x - o.x, dz = p.z - o.z;
        const k = (dx * d.x + dz * d.z) / h2;
        if (!(k >= 0.3 && k <= t)) continue;
        const miss = Math.abs(dx * d.z - dz * d.x) / h;
        if (miss > 0.42 || p.removed || p.role === 3 || p.down > 0 || p.alpha < 0.3) continue;
        const y = o.y + d.y * k - p.y;
        if (y < 0.05 || y > 1.76 * p.size || miss > 0.34 * p.build) continue;
        t = k;
        r.kind = 'ped';
        r.ped = p;
        r.solid = miss < 0.2 * p.build;
        r.agent = r.post = null;
      }
      for (const q of this.targets) {
        if (!q.alive || q === skip) continue;
        const dx = q.x - o.x, dz = q.z - o.z;
        const k = (dx * d.x + dz * d.z) / h2;
        if (!(k >= 0.3 && k <= t)) continue;
        const miss = Math.abs(dx * d.z - dz * d.x) / h, y = o.y + d.y * k - q.y;
        if (miss > q.r * 1.3 || y < 0 || y > q.h) continue;
        t = k;
        r.kind = 'target';
        r.target = q;
        r.solid = miss < q.r * 0.8;
        r.agent = r.post = r.ped = null;
      }
    }
    if (r.kind === 'agent' || r.kind === 'ped' || r.kind === 'target' || r.kind === 'player' || r.kind === 'post') {
      r.nx = -d.x;
      r.ny = r.kind === 'post' ? 0 : -d.y;
      r.nz = -d.z;
    }
    r.t = t;
    r.x = o.x + d.x * t;
    r.y = o.y + d.y * t;
    r.z = o.z + d.z * t;
    return r;
  }
  private playerBox = { x: 0, y: 0, z: 0, yaw: 0, half: [1, 1, 1] as [number, number, number] };

  /** One round along `d` from `o`: tracer, and whatever it struck reacts. Returns the hit (shared object). */
  private round(o: THREE.Vector3, d: THREE.Vector3, byPlayer: boolean, skip: GunTarget | null = null) {
    const c = this.count;
    c.rounds++;
    const h = this.trace(o, d, RANGE, !byPlayer, skip);
    this.addTracer(o, d, h.t);
    if (h.kind === 'ped' && h.ped) {
      const hd = Math.hypot(d.x, d.z) || 1, p = h.ped, standing = p.stagger <= 0;
      c.ped++;
      this.fx.bodyHit(h.x, h.y, h.z, d.x, d.y, d.z);
      this.game.crowd.shot(p, d.x / hd, d.z / hd, h.solid);
      if (h.solid || !standing) c.pedDown++;
      this.behind(h, d);
    } else if (h.kind === 'target' && h.target) {
      const hd = Math.hypot(d.x, d.z) || 1;
      c.target++;
      this.fx.bodyHit(h.x, h.y, h.z, d.x, d.y, d.z);
      h.target.hit(d.x / hd, d.z / hd, h.solid, byPlayer);
      this.behind(h, d);
    } else if (h.kind === 'agent' && h.agent) {
      c.agent++;
      this.impact(h.x, h.y, h.z, h.nx, h.ny, h.nz, true);
      if (byPlayer) this.hitAgent(h.agent, h.x, h.z, d);
      else this.game.traffic.shove(h.agent, d.x * 1.2, d.z * 1.2, h.x, h.z);
    } else if (h.kind === 'post' && h.post) {
      c.post++;
      this.impact(h.x, h.y, h.z, h.nx, 0, h.nz, h.post.kind !== 'tree');
      this.hitPost(h.post, d);
    } else if (h.kind === 'player') {
      this.impact(h.x, h.y, h.z, h.nx, h.ny, h.nz, true);
    } else if (h.kind === 'world') {
      c.world++;
      this.impact(h.x, h.y, h.z, h.nx, h.ny, h.nz, false);
    }
    return h;
  }

  /** The round goes on through: dust off the wall or road behind the person it hit. */
  private behind(h: GunHit, d: THREE.Vector3) {
    const t = this.game.sim.raycast(h.x + d.x * 0.6, h.y + d.y * 0.6, h.z + d.z * 0.6, d.x, d.y, d.z, 40, this.normal);
    if (t >= 0) this.impact(h.x + d.x * (0.6 + t), h.y + d.y * (0.6 + t), h.z + d.z * (0.6 + t), this.normal.x, this.normal.y, this.normal.z, false);
  }

  /**
   * A round fired by someone other than the player, from (ox, oy, oz) at (tx, ty, tz), with muzzle
   * flash, tracer, sound and reactions. `spread` in radians; `skip` is the shooter's own target
   * entry. Returns what it hit (shared object: read it straight away); kind 'player' is the car.
   */
  shotAt(ox: number, oy: number, oz: number, tx: number, ty: number, tz: number, spread = 0.03, skip: GunTarget | null = null, volume = 0.6): GunHit {
    const o = this.muzzle.set(ox, oy, oz);
    const d = this.dir.set(tx - ox + 1e-6, ty - oy, tz - oz).normalize();
    this.jitter(d, spread);
    this.fx.muzzle(ox, oy, oz, d.x, d.y, d.z, 0.55);
    const cam = this.game.camera.position, dc = Math.hypot(cam.x - ox, cam.y - oy, cam.z - oz);
    this.play('shot', volume / (1 + dc / 25), 1.25 + Math.random() * 0.2, dc);
    return this.round(o, d, false, skip);
  }

  private jitter(d: THREE.Vector3, spread: number) {
    d.x += (Math.random() - 0.5) * 2 * spread;
    d.y += (Math.random() - 0.5) * 2 * spread;
    d.z += (Math.random() - 0.5) * 2 * spread;
    d.normalize();
  }

  /** One round from the truck's gun or the tank's coax. */
  private shoot(rof: number) {
    const g = this.game, tank = this.kind === 'tank';
    const gun = this.gun!, from = tank ? this.coax! : gun;
    from.updateWorldMatrix(true, false);
    const o = tank ? this.muzzle.setFromMatrixPosition(from.matrixWorld) : this.muzzle.copy(MUZZLE).applyMatrix4(gun.matrixWorld);
    const d = tank ? this.dir.copy(this.fwd).transformDirection(from.matrixWorld) : this.aim(o, this.dir);
    // Spread grows as the barrel heats.
    this.jitter(d, 0.003 + this.heat * this.heat * 0.02);

    this.flashT = 0.045;
    this.flashAt = from;
    if (!tank) {
      this.kick = Math.min(0.06, this.kick + 0.03);
      this.ejectCasing(gun);
    }
    if (Math.random() < 0.6) this.fx.puff(o.x, o.y, o.z, d.x * 3 + (Math.random() - 0.5), 0.5, d.z * 3 + (Math.random() - 0.5), 0.4 + Math.random() * 0.3, 0.08, 0.5, 0.5, 0.49, 0.47, 0.16, 4, 0.5);
    this.play('shot', tank ? 0.42 : 0.55, (tank ? 1.18 : 0.93) + Math.random() * 0.14, 0);
    g.rig.shake = Math.max(g.rig.shake, tank ? 0.015 : 0.035);
    this.heat += HEAT_SHOT * (tank ? 0.6 : 1);
    if (this.heat >= 1) {
      this.heat = 1;
      this.overheated = true;
      g.hud.toast('Barrel overheated: let it cool', 1.6);
    }

    const h = this.round(o, d, true);
    const hx = h.x, hz = h.z;
    if (h.kind !== 'none') this.scare(hx, hz, h.kind === 'ped' || h.kind === 'target' ? 20 : 12, h.kind === 'ped');
    // Gunfire carries: people around the truck run, traffic in the line of fire gets out of it.
    this.scareT -= 1 / rof;
    if (this.scareT <= 0) {
      this.scareT = 0.4;
      this.scare(o.x, o.z, 26);
    }
    this.honkT -= 1 / rof;
    if (this.honkT <= 0) {
      this.honkT = 1;
      g.traffic.playerHonk(o.x, o.z, d.x, d.z);
    }
  }

  /** A round struck a vehicle: knock it about, harder with every hit; a few and it's wrecked (hazards on). */
  private hitAgent(a: Agent, hx: number, hz: number, d: THREE.Vector3) {
    let h = this.hits.get(a);
    if (!h || this.now - h.t > 6) {
      h = { n: 0, t: this.now };
      this.hits.set(a, h);
    }
    const dv = Math.min(6.5, 1.6 + h.n * 0.7);
    // Traffic only takes a knock every so often (one per bump); rounds land faster than that, so
    // each round after the first 0.2 s counts.
    if (a.hitAge < 0.2) return;
    a.hitAge = 1;
    const m = this.game.traffic.massOf(a), k = Math.min(1.2, 1200 / m), hd = Math.hypot(d.x, d.z) || 1;
    if (this.game.traffic.shove(a, (d.x / hd) * dv * k, (d.z / hd) * dv * k, hx, hz, h.n >= 5)) {
      h.n++;
      h.t = this.now;
      if (h.n === 9 && a.half[1] > 0.5) this.burning(a);
    }
  }

  /** A round struck a pole, lamp post or young tree: it weakens and, after enough, comes down. */
  private hitPost(it: BreakItem, d: THREE.Vector3) {
    const b = this.game.world.breakables as unknown as BreakInternals;
    if (it.broken || typeof b.snap !== 'function') return;
    it.health -= it.kind === 'tree' ? 2.2 : 2.6;
    const hl = Math.hypot(d.x, d.z) || 1;
    const nx = d.x / hl, nz = d.z / hl;
    if (it.health <= 0) {
      const f = this.fakeCar;
      f.x = it.x - nx;
      f.z = it.z - nz;
      f.y = it.y;
      f.vx = nx * 9;
      f.vz = nz * 9;
      b.snap.call(b, it, 9, nx, nz, f);
      this.game.audio.furnitureHit(it.kind, 9, true);
    } else {
      b.burst?.call(b, it, 2.5, nx, nz);
      if (Math.random() < 0.35) this.game.audio.furnitureHit(it.kind, 3, false);
    }
  }

  /** Nearest standing post along the ray before `max`, from the Breakables grid. */
  private rayPosts(o: THREE.Vector3, d: THREE.Vector3, max: number) {
    const res = this.postHit;
    res.t = -1;
    res.it = null;
    const b = this.game.world.breakables as unknown as BreakInternals;
    const grid = b.grid;
    if (!(grid instanceof Map)) return res;
    const hl = Math.hypot(d.x, d.z);
    if (hl < 1e-3) return res;
    let lastKey = NaN;
    // Walk the cells the ray crosses (a sample every 6 m; cells are 24 m).
    for (let s = 0; s <= max + 6; s += 6) {
      const x = o.x + d.x * Math.min(s, max), z = o.z + d.z * Math.min(s, max);
      const key = (Math.floor(x / BREAK_CELL) + 4096) * 8192 + (Math.floor(z / BREAK_CELL) + 4096);
      if (key === lastKey) continue;
      lastKey = key;
      const list = grid.get(key);
      if (!list) continue;
      for (const it of list) {
        if (it.broken) continue;
        // Ray against the post's vertical cylinder (in the ground plane, then its height).
        const ox = o.x - it.x, oz = o.z - it.z;
        const A = d.x * d.x + d.z * d.z, B = 2 * (ox * d.x + oz * d.z), C = ox * ox + oz * oz - it.r * it.r * 1.6;
        const disc = B * B - 4 * A * C;
        if (disc < 0) continue;
        const ti = (-B - Math.sqrt(disc)) / (2 * A);
        if (ti < 0.5 || ti > max || (res.t >= 0 && ti >= res.t)) continue;
        const y = o.y + d.y * ti;
        if (y < it.y || y > it.y + POST_H[it.kind] * (it.sy || 1)) continue;
        res.t = ti;
        res.it = it;
      }
    }
    return res;
  }
  private postHit: { t: number; it: BreakItem | null } = { t: -1, it: null };

  /** People within `r` of (x, z) run from it, shouting (`hurt`: someone there was just hit). */
  private scare(x: number, z: number, r: number, hurt = false) {
    const crowd = this.game.crowd;
    let ran = 0, bx = 0, bz = 0;
    for (const p of crowd.peds as Ped[]) {
      const dx = p.x - x, dz = p.z - z;
      const d2 = dx * dx + dz * dz;
      if (!(d2 <= r * r) || p.removed || p.role !== 0 || p.down > 0 || p.stagger > 0 || p.home || p.chase > 0 || p.fadeDir !== 0) continue;
      if (p.crossing) {
        p.hurry = true;
        continue;
      }
      if (p.flee > 0.5) continue;
      const a = Math.atan2(dx, dz) + (Math.random() - 0.5) * 1.2;
      p.fleeX = Math.sin(a);
      p.fleeZ = Math.cos(a);
      p.flee = 2.2 + Math.random() * 2.5;
      p.speed = p.age === 'old' ? 2.2 : p.age === 'child' ? 3.8 : 3.6 + Math.random() * 1.6;
      ran++;
      bx = p.x;
      bz = p.z;
    }
    if (ran && Math.random() < (hurt ? 0.7 : 0.25)) this.game.barks.say(hurt ? 'fightScatter' : 'pedDodge', 'ped', false, bx, bz);
    // Fights nearby break up as they do for the horn.
    crowd.honk(x, z);
  }

  // ---------- Effects ----------

  private addTracer(o: THREE.Vector3, d: THREE.Vector3, dist: number) {
    const i = this.trNext;
    this.trNext = (i + 1) % TRACERS;
    const b = i * 8, a = this.tr;
    a[b] = o.x;
    a[b + 1] = o.y;
    a[b + 2] = o.z;
    a[b + 3] = d.x;
    a[b + 4] = d.y;
    a[b + 5] = d.z;
    a[b + 6] = dist;
    a[b + 7] = 0;
    this.trLive = true;
  }

  /** Sparks off metal, dust off everything, along the surface normal. */
  impact(x: number, y: number, z: number, nx: number, ny: number, nz: number, metal: boolean) {
    const n = metal ? 7 : 3;
    for (let k = 0; k < n; k++) {
      const i = this.spNext;
      this.spNext = (i + 1) % SPARKS;
      const b = i * 7, s = this.sp, sp = 4 + Math.random() * 9;
      s[b] = x;
      s[b + 1] = y;
      s[b + 2] = z;
      s[b + 3] = (nx + (Math.random() - 0.5) * 1.6) * sp;
      s[b + 4] = (Math.max(0.2, ny) + Math.random() * 0.8) * sp;
      s[b + 5] = (nz + (Math.random() - 0.5) * 1.6) * sp;
      s[b + 6] = 0.18 + Math.random() * 0.25;
    }
    this.spLive = true;
    this.fx.dust(x, y, z, nx, ny, nz, metal ? 0.4 : 0.8);
  }

  private ejectCasing(gun: THREE.Object3D) {
    const i = this.csNext;
    this.csNext = (i + 1) % CASINGS;
    const b = i * 9, c = this.cs;
    // Out of the right side of the receiver, up and back.
    this.v.set(0.09, 0.02, -0.05).applyMatrix4(gun.matrixWorld);
    this.v2.set(1, 0.9, -0.3).transformDirection(gun.matrixWorld);
    const car = this.game.car;
    const vel = this.game.sim.carVelocity(this.carVel);
    const sp = 2.2 + Math.random() * 1.2;
    c[b] = this.v.x;
    c[b + 1] = this.v.y;
    c[b + 2] = this.v.z;
    c[b + 3] = this.v2.x * sp + vel.x;
    c[b + 4] = this.v2.y * sp + vel.y;
    c[b + 5] = this.v2.z * sp + vel.z;
    c[b + 6] = 0;
    c[b + 7] = (Math.random() - 0.5) * 30;
    // The road under the truck (the body's ground line, roughly level).
    c[b + 8] = car.position.y + (car.car?.groundY ?? -0.5);
  }
  private carVel = { x: 0, y: 0, z: 0 };

  // ---------- Sound ----------

  /** Synthesises the sounds once; false until audio is running. */
  private ready() {
    const ctx = this.ctx ?? this.game.audio.ctx;
    if (!ctx || ctx.state !== 'running') return null;
    if (!this.gain) {
      this.gain = ctx.createGain();
      this.gain.connect(this.out ?? ctx.destination);
    }
    this.gain.gain.value = this.out ? 1 : this.game.settings.volume;
    return ctx;
  }

  /** One of the sounds, synthesised the first time it is asked for. */
  private sound(name: SoundName, ctx: AudioContext) {
    return (this.bufs[name] ??= SYNTH[name](ctx));
  }

  /** In an armed vehicle: its sounds are made ahead, one per idle moment (they take up to 0.1 s each). */
  private prepare() {
    const ctx = this.ctx ?? this.game.audio.ctx;
    if (this.preparing || !this.kind || !ctx) return;
    const name = (this.kind === 'tank' ? TANK_SOUNDS : TRUCK_SOUNDS).find((k) => !this.bufs[k]);
    if (!name) return;
    this.preparing = true;
    const make = () => {
      this.preparing = false;
      this.sound(name, ctx);
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(make, { timeout: 1500 });
    else setTimeout(make, 100);
  }
  private preparing = false;

  /** Plays a sound `dist` m away: late by the speed of sound, and duller. */
  private play(name: SoundName, vol: number, rate: number, dist: number) {
    const ctx = this.ready();
    if (!ctx || vol < 0.01) return;
    const src = ctx.createBufferSource();
    src.buffer = this.sound(name, ctx);
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = vol;
    if (dist > 15) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = Math.max(500, 14000 / (1 + dist / 22));
      src.connect(f).connect(g).connect(this.gain!);
    } else src.connect(g).connect(this.gain!);
    src.start(ctx.currentTime + dist / 343);
  }

  /** The tank's own noises: the turret motor's whine while it turns, track clatter with speed. */
  private motorSound(on: boolean, dt: number) {
    if (!on && !this.motor) return;
    const ctx = this.ready();
    if (!ctx) return;
    if (!this.motor) {
      const whine = ctx.createGain(), clatter = ctx.createGain();
      whine.gain.value = clatter.gain.value = 0;
      whine.connect(this.gain!);
      clatter.connect(this.gain!);
      const osc = ctx.createOscillator(), osc2 = ctx.createOscillator();
      osc.type = 'triangle';
      osc2.type = 'sawtooth';
      const soft = ctx.createBiquadFilter(), low = ctx.createGain();
      soft.type = 'lowpass';
      soft.frequency.value = 900;
      low.gain.value = 0.25;
      osc.connect(soft);
      osc2.connect(low).connect(soft);
      soft.connect(whine);
      const tracks = ctx.createBufferSource();
      tracks.buffer = clatterSound(ctx);
      tracks.loop = true;
      tracks.connect(clatter);
      osc.start();
      osc2.start();
      tracks.start();
      this.motor = { osc, osc2, whine, tracks, clatter };
    }
    const M = this.motor;
    if (!on && M.whine.gain.value < 0.001 && M.clatter.gain.value < 0.001) {
      M.osc.stop();
      M.osc2.stop();
      M.tracks.stop();
      M.whine.disconnect();
      M.clatter.disconnect();
      this.motor = null;
      return;
    }
    const w = on ? Math.min(1, this.traverse / TRAVERSE) : 0, sp = on ? Math.abs(this.game.sim.curr[S.speed]) : 0;
    const k = 1 - Math.exp(-9 * dt);
    M.whine.gain.value += ((w > 0.05 ? 0.05 + w * 0.05 : 0) - M.whine.gain.value) * k;
    M.osc.frequency.value = 190 + w * 210;
    M.osc2.frequency.value = (190 + w * 210) * 2.02;
    M.clatter.gain.value += (Math.min(0.42, sp * 0.045) - M.clatter.gain.value) * k;
    M.tracks.playbackRate.value = Math.max(0.3, Math.min(2.2, sp / 7));
  }

  private animate(dt: number) {
    this.burnWrecks(dt);
    this.fx.update(dt, this.game.camera, this.game.env.night);
    // A couple of frames drawn at zero size first, so the start-up compile includes the effects.
    if (this.compiled < 3) {
      this.compiled++;
      return;
    }
    const m = this.m, q = this.q, sc = this.sc, v = this.v;
    let live = 0, any = false;
    if (this.trLive || this.tracers.visible) {
    // Tracers: a bright streak running from the muzzle to where the round landed.
    let any = false;
    for (let i = 0; i < TRACERS; i++) {
      const b = i * 8, a = this.tr;
      if (a[b + 7] < 0) {
        this.tracers.setMatrixAt(i, this.zero);
        continue;
      }
      const head = (a[b + 7] += TRACER_SPEED * dt);
      const dist = a[b + 6];
      const s0 = Math.max(0, head - TRACER_LEN), s1 = Math.min(dist, head);
      if (s0 >= dist) {
        a[b + 7] = -1;
        this.tracers.setMatrixAt(i, this.zero);
        continue;
      }
      any = true;
      const mid = (s0 + s1) / 2;
      v.set(a[b + 3], a[b + 4], a[b + 5]);
      q.setFromUnitVectors(this.fwd, v);
      v.set(a[b] + a[b + 3] * mid, a[b + 1] + a[b + 4] * mid, a[b + 2] + a[b + 5] * mid);
      m.compose(v, q, sc.set(0.09, 0.09, Math.max(0.05, s1 - s0)));
      this.tracers.setMatrixAt(i, m);
    }
    this.tracers.instanceMatrix.needsUpdate = true;
    this.tracers.visible = any;
    live += any ? 1 : 0;

      this.trLive = any;
    }
    if (this.spLive || this.sparks.visible) {
    any = false;
    for (let i = 0; i < SPARKS; i++) {
      const b = i * 7, s = this.sp;
      if (s[b + 6] <= 0) {
        this.sparks.setMatrixAt(i, this.zero);
        continue;
      }
      any = true;
      s[b + 6] -= dt;
      s[b + 4] -= 9.8 * dt;
      s[b] += s[b + 3] * dt;
      s[b + 1] += s[b + 4] * dt;
      s[b + 2] += s[b + 5] * dt;
      v.set(s[b + 3], s[b + 4], s[b + 5]);
      const spd = v.length() || 1;
      v.divideScalar(spd);
      q.setFromUnitVectors(this.fwd, v);
      m.compose(this.v2.set(s[b], s[b + 1], s[b + 2]), q, sc.set(1, 1, Math.min(0.5, spd * 0.03)));
      this.sparks.setMatrixAt(i, s[b + 6] > 0 ? m : this.zero);
    }
    this.sparks.instanceMatrix.needsUpdate = true;
    this.sparks.visible = any;
    live += any ? 1 : 0;

      this.spLive = any;
    }
    if (this.csLive || this.casings.visible) {
    any = false;
    for (let i = 0; i < CASINGS; i++) {
      const b = i * 9, c = this.cs;
      const age = (c[b + 6] += dt);
      if (age > 2.5) {
        this.casings.setMatrixAt(i, this.zero);
        continue;
      }
      any = true;
      if (c[b + 1] > c[b + 8] + 0.01 || c[b + 4] > 0) {
        c[b + 4] -= 9.8 * dt;
        c[b] += c[b + 3] * dt;
        c[b + 1] += c[b + 4] * dt;
        c[b + 2] += c[b + 5] * dt;
        if (c[b + 1] < c[b + 8]) {
          // A tinkle off the road: bounce once or twice, then lie there.
          c[b + 1] = c[b + 8];
          c[b + 4] = Math.abs(c[b + 4]) > 1.2 ? -c[b + 4] * 0.3 : 0;
          c[b + 3] *= 0.4;
          c[b + 5] *= 0.4;
          c[b + 7] *= 0.5;
        }
      }
      this.eul.set(age * c[b + 7], age * c[b + 7] * 0.6, 0);
      q.setFromEuler(this.eul);
      m.compose(this.v2.set(c[b], c[b + 1], c[b + 2]), q, sc.set(1, 1, 1));
      this.casings.setMatrixAt(i, m);
    }
    this.casings.instanceMatrix.needsUpdate = true;
    this.casings.visible = any;
    live += any ? 1 : 0;

      this.csLive = any;
    }
    // Muzzle flash: a few hundredths of a second, a different size and twist each round.
    this.flashT -= dt;
    if (this.flashT > 0 && this.flashAt) {
      this.flash.visible = true;
      const from = this.flashAt;
      from.updateWorldMatrix(true, false);
      if (this.kind === 'tank') this.v.setFromMatrixPosition(from.matrixWorld);
      else this.v.copy(MUZZLE).applyMatrix4(from.matrixWorld);
      from.getWorldQuaternion(this.q);
      this.q2.setFromAxisAngle(this.fwd, Math.random() * Math.PI);
      this.flash.position.copy(this.v);
      this.flash.quaternion.copy(this.q).multiply(this.q2);
      const s = 1.3 + Math.random() * 0.7;
      this.flash.scale.set(s, s, s * (0.8 + Math.random() * 0.6));
      live++;
    } else this.flash.visible = false;
    this.live = live;
  }
  private eul = new THREE.Euler();
  private q2 = new THREE.Quaternion();

  /** The world's origin moved by (dx, dz) (the car drove into the next map). */
  shift(dx: number, dz: number) {
    this.fx.shift(dx, dz);
    for (let i = 0; i < TRACERS; i++) {
      this.tr[i * 8] += dx;
      this.tr[i * 8 + 2] += dz;
    }
    for (let i = 0; i < CASINGS; i++) {
      this.cs[i * 9] += dx;
      this.cs[i * 9 + 2] += dz;
    }
    for (const s of this.shells) {
      s.x += dx;
      s.z += dz;
    }
    this.reticle.x += dx;
    this.reticle.z += dz;
  }

  /** Effects on screen (for tests and the perf overlay). */
  get active() {
    return this.live + this.fx.live + this.flying;
  }
}

/** Ray (unit d) against an agent's box (yawed, base at a.y); distance or −1. */
function rayAgent(o: THREE.Vector3, d: THREE.Vector3, a: { x: number; y: number; z: number; yaw: number; half: ArrayLike<number> }, max: number) {
  const hw = a.half[0], hh = a.half[1], hl = a.half[2];
  // Quick reject: the box's centre is too far off the ray or behind/beyond it.
  const cx = a.x - o.x, cy = a.y + hh - o.y, cz = a.z - o.z;
  const along = cx * d.x + cy * d.y + cz * d.z;
  const rad = hl + hw + hh;
  if (along < -rad || along > max + rad) return -1;
  const px = cx - d.x * along, py = cy - d.y * along, pz = cz - d.z * along;
  if (px * px + py * py + pz * pz > rad * rad) return -1;
  // Into the box's frame: right r = (cos yaw, −sin yaw), forward f = (sin yaw, cos yaw).
  const s = Math.sin(a.yaw), c = Math.cos(a.yaw);
  const ox = -(cx * c - cz * s), oy = -cy, oz = -(cx * s + cz * c);
  const dx = d.x * c - d.z * s, dy = d.y, dz = d.x * s + d.z * c;
  slabT0 = 0;
  slabT1 = max;
  return slab(ox, dx, hw) && slab(oy, dy, hh) && slab(oz, dz, hl) ? slabT0 : -1;
}

let slabT0 = 0, slabT1 = 0;
/** One axis of the slab test: narrows [slabT0, slabT1]; false once the ray misses. */
function slab(o: number, d: number, h: number) {
  if (Math.abs(d) < 1e-6) return o >= -h && o <= h;
  let ta = (-h - o) / d, tb = (h - o) / d;
  if (ta > tb) {
    const x = ta;
    ta = tb;
    tb = x;
  }
  if (ta > slabT0) slabT0 = ta;
  if (tb < slabT1) slabT1 = tb;
  return slabT0 <= slabT1;
}

/** Muzzle flash: a forward cone of flame and two crossed side petals, along +z. */
function flashGeometry() {
  const pos: number[] = [];
  const petal = (ax: number, ay: number) => {
    // A diamond in the plane of (ax, ay) and z: base at the muzzle, tip 0.45 m out.
    const w = 0.12;
    pos.push(0, 0, 0, ax * w, ay * w, 0.12, 0, 0, 0.45);
    pos.push(0, 0, 0, 0, 0, 0.45, -ax * w, -ay * w, 0.12);
  };
  petal(1, 0);
  petal(0, 1);
  // Short side jets (a muzzle brake's sideways puff).
  for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    pos.push(0, 0, 0.02, ax * 0.18, ay * 0.18, 0.06, ax * 0.05 - ay * 0.03, ay * 0.05 + ax * 0.03, 0.1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * One round of a heavy machine gun, synthesised once: a sharp supersonic crack, a low chesty
 * thump with a falling pitch, and a short street echo.
 */
function gunshot(ctx: AudioContext) {
  const sr = ctx.sampleRate, len = Math.floor(sr * 0.55);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  let lp1 = 0, lp2 = 0, hp = 0, prev = 0, phase = 0, peak = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const n = Math.random() * 2 - 1;
    // Crack: bright noise, a few milliseconds.
    hp = 0.6 * (hp + n - prev);
    prev = n;
    const crack = hp * Math.exp(-t / 0.006) * 1.1;
    // Thump: 130 Hz falling to ~45 Hz.
    const f = 45 + 85 * Math.exp(-t / 0.03);
    phase += (2 * Math.PI * f) / sr;
    const thump = Math.sin(phase) * Math.exp(-t / 0.055) * 0.9;
    // Body: low-passed noise, then the echo off the buildings.
    lp1 += (n - lp1) * 0.12;
    lp2 += (lp1 - lp2) * 0.08;
    const body = lp1 * Math.exp(-t / 0.04) * 1.4;
    const echoT = t - 0.07;
    const echo = echoT > 0 ? lp2 * Math.exp(-echoT / 0.16) * 1.6 : 0;
    const attack = Math.min(1, t / 0.0006);
    const v = (crack + thump + body + echo) * attack;
    out[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  const k = 0.9 / (peak || 1);
  for (let i = 0; i < len; i++) out[i] *= k;
  return buf;
}

/** A 120 mm round in flight, along +z. */
function shellGeometry() {
  return new THREE.LatheGeometry([[0, -0.3], [0.06, -0.3], [0.06, 0.1], [0.045, 0.25], [0.02, 0.4], [0, 0.45]].map(([x, y]) => new THREE.Vector2(x, y)), 12).rotateX(Math.PI / 2);
}

/** A gun-launched missile, along +z: body, ogive nose, tail and mid fins. */
function missileGeometry() {
  const body = new THREE.LatheGeometry([[0, -0.75], [0.055, -0.75], [0.075, -0.68], [0.075, 0.5], [0.06, 0.7], [0.03, 0.85], [0, 0.9]].map(([x, y]) => new THREE.Vector2(x, y)), 14).rotateX(Math.PI / 2).toNonIndexed();
  const pos = [...(body.attributes.position.array as Float32Array)];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
    for (const [z0, z1, w] of [[-0.74, -0.5, 0.24], [0.02, 0.2, 0.17]]) {
      pos.push(c * 0.07, s * 0.07, z0, c * w, s * w, z0, c * 0.07, s * 0.07, z1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Renders `len` seconds of f(t, noise) into a mono buffer, normalised to 0.92 through a soft clip. */
function synth(ctx: AudioContext, len: number, f: (t: number, n: number) => number) {
  const sr = ctx.sampleRate, N = Math.floor(sr * len), buf = ctx.createBuffer(1, N, sr), out = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < N; i++) {
    const v = Math.tanh(f(i / sr, Math.random() * 2 - 1));
    out[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < N; i++) out[i] *= 0.92 / (peak || 1);
  return buf;
}

/** The 120 mm firing: a crack that hurts, a chest-deep thump, a roar rolling down the street. */
function cannonShot(ctx: AudioContext) {
  let hp = 0, prev = 0, a = 0, b = 0, c = 0, ph = 0;
  const sr = ctx.sampleRate;
  return synth(ctx, 2.6, (t, n) => {
    hp = 0.7 * (hp + n - prev);
    prev = n;
    ph += (2 * Math.PI * (30 + 75 * Math.exp(-t / 0.05))) / sr;
    a += (n - a) * 0.16;
    b += (a - b) * 0.05;
    c += (n - c) * 0.012;
    const echo = (d: number, k: number) => (t > d ? Math.exp(-(t - d) / 0.35) * k : 0);
    return hp * Math.exp(-t / 0.012) * 2.4 + Math.sin(ph) * Math.exp(-t / 0.2) * 2.2 + a * Math.exp(-t / 0.09) * 3 + b * 5 * (Math.exp(-t / 0.4) + echo(0.18, 0.7) + echo(0.42, 0.45)) + c * 7 * Math.exp(-t / 0.75);
  });
}

/** A high-explosive burst: longer and lower than the gun, with debris coming down after it. */
function explosionSound(ctx: AudioContext) {
  let a = 0, b = 0, c = 0, ph = 0, bit = 0, hp = 0, prev = 0;
  const sr = ctx.sampleRate;
  return synth(ctx, 3.4, (t, n) => {
    ph += (2 * Math.PI * (24 + 58 * Math.exp(-t / 0.09))) / sr;
    a += (n - a) * 0.09;
    b += (a - b) * 0.04;
    c += (n - c) * 0.008;
    hp = 0.6 * (hp + n - prev);
    prev = n;
    // Rubble: sparse ticks from half a second on.
    if (t > 0.45 && Math.random() < 26 / sr) bit = 0.4 * Math.exp(-(t - 0.45) / 0.9);
    bit *= 0.9975;
    return hp * Math.exp(-t / 0.02) * 1.2 + Math.sin(ph) * Math.exp(-t / 0.38) * 2.6 + a * 3.4 * Math.exp(-t / 0.22) + b * 6 * Math.exp(-t / 0.75) + c * 9 * Math.exp(-t / 1.1) + hp * bit;
  });
}

/** A missile's motor lighting and going away. */
function whooshSound(ctx: AudioContext) {
  let a = 0, b = 0;
  return synth(ctx, 1.7, (t, n) => {
    const k = 0.05 + 0.3 * Math.exp(-t / 0.5);
    a += (n - a) * k;
    b += (a - b) * 0.02;
    return (a - b) * 2.4 * Math.min(1, t / 0.08) * Math.exp(-t / 0.55);
  });
}

/** One second of track noise at ~7 m/s: links slapping down, squeaking pins, a low rumble. Loops. */
function clatterSound(ctx: AudioContext) {
  const LINKS = 20;
  let a = 0, c = 0, amp = 0, last = -1;
  return synth(ctx, 1, (t, n) => {
    const k = Math.floor(t * LINKS), x = t * LINKS - k;
    if (k !== last) {
      last = k;
      amp = 0.55 + Math.random() * 0.45;
    }
    a += (n - a) * 0.3;
    c += (n - c) * 0.015;
    const ring = Math.sin(t * 2 * Math.PI * 1180) * 0.16 + Math.sin(t * 2 * Math.PI * 1730) * 0.09;
    const squeak = Math.sin(t * 2 * Math.PI * (2350 + 60 * Math.sin(t * 2 * Math.PI * 3))) * 0.035 * Math.max(0, Math.sin(t * 2 * Math.PI * 2)) ** 4;
    return (a * 1.1 + ring) * Math.exp(-x * 7) * amp + c * 2.2 + squeak;
  });
}
