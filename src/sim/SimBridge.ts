import wasmUrl from './generated/carwala_sim.wasm?url';

/** Layout of the state buffer. Must match `mod idx` in crates/carwala-sim/src/sim.rs. */
export const S = {
  pos: 0,
  quat: 3,
  steer: 7,
  speed: 8,
  rpm: 9,
  gear: 10,
  throttle: 11,
  brake: 12,
  contacts: 13,
  tc: 14,
  abs: 15,
  esc: 16,
  manual: 17,
  bodySlip: 18,
  yawRate: 19,
  engineLoad: 20,
  shifting: 21,
  handbrake: 22,
  /** Collision Δv of the last step, m/s (0 when nothing was hit). */
  impact: 23,
  wheels: 24,
  wheelStride: 12,
} as const;

/** Per-wheel offsets from `S.wheels + i * S.wheelStride`. */
export const W = {
  susp: 0,
  spin: 1,
  omega: 2,
  load: 3,
  slipRatio: 4,
  slipAngle: 5,
  fx: 6,
  fy: 7,
  surface: 8,
  contact: 9,
  slipNorm: 10,
} as const;

/** Two- and three-wheelers: roll (rad, + = leaning right) and 0 riding, 1 fallen, 2 being picked up. */
export const RIDE = { lean: S.wheels + 11, down: S.wheels + S.wheelStride + 11 } as const;

export const STATE_LEN = S.wheels + 4 * S.wheelStride;
export const CAR_INFO_LEN = 17;

/** Road surfaces (collider tags). Must match `enum Surface` in tire.rs. */
export const Surface = {
  Asphalt: 0,
  WetAsphalt: 1,
  Dirt: 2,
  BrokenRoad: 3,
  Kerb: 4,
} as const;
export type Surface = (typeof Surface)[keyof typeof Surface];

export const PRESETS = ['Arcade', 'Simulation', 'Drift'] as const;

export interface ParamInfo {
  index: number;
  key: string;
  label: string;
  group: string;
  min: number;
  max: number;
  step: number;
  /** "float", "bool", or a list of option labels. */
  kind: 'float' | 'bool' | string[];
}

interface SimExports {
  memory: WebAssembly.Memory;
  sim_init(dt: number): void;
  sim_state_len(): number;
  sim_car_info_len(): number;
  sim_state_ptr(): number;
  sim_car_info_ptr(): number;
  sim_add_box(hx: number, hy: number, hz: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, surface: number): number;
  sim_shift_origin(dx: number, dy: number, dz: number): void;
  sim_set_spawn(x: number, y: number, z: number, yaw: number): void;
  sim_reset_car(): void;
  sim_set_input(throttle: number, brake: number, steer: number, handbrake: number): void;
  sim_shift(dir: number): void;
  sim_step(): void;
  sim_params_json_ptr(): number;
  sim_params_json_len(): number;
  sim_param_count(): number;
  sim_param_get(i: number): number;
  sim_param_set(i: number, v: number): void;
  sim_apply_preset(id: number): void;
  sim_scratch(bytes: number): number;
  sim_add_trimesh(nVerts: number, nTris: number, surface: number): number;
  sim_add_npc(hx: number, hy: number, hz: number): number;
  sim_remove_npc(id: number): number;
  sim_set_npc_poses(n: number): void;
  sim_set_conditions(powerScale: number, wetness: number): void;
  sim_car_velocity(axis: number): number;
  sim_apply_car_impulse(ix: number, iy: number, iz: number, px: number, py: number, pz: number): void;
  /** Missing from a WASM built before gunfire (−1 = no hit is assumed then). */
  sim_raycast?(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number;
  sim_ray_normal?(axis: number): number;
  sim_set_car_dims(hx: number, hy: number, hz: number, wbFront: number, wbRear: number, track: number, mountY: number, wheelRadius: number): void;
  sim_remove_static(id: number): number;
  sim_set_ground_surface(surface: number): void;
}

export interface CarDims {
  half: [number, number, number];
  wbFront: number;
  wbRear: number;
  track: number;
  mountY: number;
  wheelRadius: number;
}

export interface CarInfo {
  halfExtents: [number, number, number];
  wheelMounts: [number, number, number][];
  wheelRadius: number;
  suspRest: number;
}

/**
 * Thin wrapper over the Rust simulation. Keeps the previous and current
 * state so the renderer can interpolate between fixed steps. No per-frame
 * allocations: views over WASM memory are only rebuilt if memory grows.
 */
/** A SimBridge seen from one map's frame (see SimBridge.framed). */
export interface FramedSim extends SimBridge {
  /** Removes every static and NPC added through this view. */
  removeAll(): void;
}

export class SimBridge {
  readonly prev = new Float32Array(STATE_LEN);
  readonly curr = new Float32Array(STATE_LEN);
  carInfo: CarInfo;
  readonly params: ParamInfo[];
  private view: Float32Array;
  private viewBuffer: ArrayBuffer;

  private constructor(private ex: SimExports, readonly dt: number) {
    if (ex.sim_state_len() !== STATE_LEN || ex.sim_car_info_len() !== CAR_INFO_LEN) {
      throw new Error('carwala_sim.wasm is out of date with SimBridge.ts; run `npm run wasm`');
    }
    this.viewBuffer = ex.memory.buffer;
    this.view = new Float32Array(this.viewBuffer, ex.sim_state_ptr(), STATE_LEN);
    this.carInfo = this.readCarInfo();
    const json = new TextDecoder().decode(
      new Uint8Array(ex.memory.buffer, ex.sim_params_json_ptr(), ex.sim_params_json_len()),
    );
    this.params = (JSON.parse(json) as Omit<ParamInfo, 'index'>[]).map((p, index) => ({ ...p, index }));
    this.defaults = this.params.map((p) => ex.sim_param_get(p.index));
    this.syncBoth();
  }

  private readCarInfo(): CarInfo {
    const i = new Float32Array(this.ex.memory.buffer, this.ex.sim_car_info_ptr(), CAR_INFO_LEN);
    return {
      halfExtents: [i[0], i[1], i[2]],
      wheelMounts: [0, 1, 2, 3].map((w) => [i[3 + w * 3], i[4 + w * 3], i[5 + w * 3]] as [number, number, number]),
      wheelRadius: i[15],
      suspRest: i[16],
    };
  }

  private refreshCarInfo() {
    this.carInfo = this.readCarInfo();
    this.syncBoth();
  }

  static async load(dt: number): Promise<SimBridge> {
    const res = await fetch(wasmUrl);
    const { instance } = await WebAssembly.instantiateStreaming(res, {});
    const ex = instance.exports as unknown as SimExports;
    ex.sim_init(dt);
    return new SimBridge(ex, dt);
  }

  /** Adds a static box; returns an id for removeStatic. */
  addBox(
    half: [number, number, number],
    pos: [number, number, number],
    quat: [number, number, number, number] = [0, 0, 0, 1],
    surface: Surface = Surface.Asphalt,
  ): number {
    return this.ex.sim_add_box(half[0], half[1], half[2], pos[0], pos[1], pos[2], quat[0], quat[1], quat[2], quat[3], surface);
  }

  /**
   * Moves the world's origin by (dx, dz): the car (keeping its motion), every static, the NPCs
   * and the spawn point shift together. Used when the car drives across into the next map.
   */
  shiftOrigin(dx: number, dz: number) {
    this.ex.sim_shift_origin(dx, 0, dz);
    for (const a of [this.prev, this.curr]) {
      a[S.pos] += dx;
      a[S.pos + 2] += dz;
    }
    this.curr.set(this.liveView());
  }

  /**
   * This sim seen from a map placed at `frame` (its coordinates + frame = the sim's): statics and
   * NPC poses it adds are shifted into the sim's frame. `frame` is read on every call, so moving
   * it (after shiftOrigin) applies to what is added from then on. It also keeps track of what it
   * added, for `removeAll` (a map's ramps, speed breakers and the like when it is dropped).
   */
  framed(frame: { x: number; z: number }): FramedSim {
    const base = this;
    const f = Object.create(base) as FramedSim;
    const statics = new Set<number>(), npcs = new Set<number>();
    const keep = (id: number) => (id && statics.add(id), id);
    f.addBox = (half, pos, quat, surface) => keep(base.addBox(half, [pos[0] + frame.x, pos[1], pos[2] + frame.z], quat, surface));
    f.addTrimesh = (pos, idx, surface, smooth) => {
      if (!frame.x && !frame.z) return keep(base.addTrimesh(pos, idx, surface, smooth));
      const p = new Float32Array(pos);
      for (let i = 0; i < p.length; i += 3) {
        p[i] += frame.x;
        p[i + 2] += frame.z;
      }
      return keep(base.addTrimesh(p, idx, surface, smooth));
    };
    f.removeStatic = (id) => {
      statics.delete(id);
      return base.removeStatic(id);
    };
    f.addNpc = (hx, hy, hz) => {
      const id = base.addNpc(hx, hy, hz);
      npcs.add(id);
      return id;
    };
    f.removeNpc = (id) => {
      npcs.delete(id);
      base.removeNpc(id);
    };
    f.removeAll = () => {
      for (const id of statics) base.removeStatic(id);
      for (const id of npcs) base.removeNpc(id);
      statics.clear();
      npcs.clear();
    };
    f.setNpcPoses = (data, n) => {
      if (!frame.x && !frame.z) return base.setNpcPoses(data, n);
      const d = data.slice(0, n * 5);
      for (let i = 0; i < n; i++) {
        d[i * 5 + 1] += frame.x;
        d[i * 5 + 3] += frame.z;
      }
      base.setNpcPoses(d, n);
    };
    return f;
  }

  /**
   * Adds a static triangle-mesh collider (positions xyz, triangle indices).
   * Returns an id for removeStatic, or 0 if the mesh was rejected.
   * `smooth`: a closed, outward-wound prop cars drive on and scrape along (stunt ramps): the
   * chassis glides over the edges between its triangles and slides along its sides.
   */
  addTrimesh(pos: Float32Array, idx: Uint32Array, surface: Surface, smooth = false): number {
    const ptr = this.ex.sim_scratch((pos.length + idx.length) * 4);
    // sim_scratch may grow memory: take views after it.
    const mem = this.ex.memory.buffer;
    new Float32Array(mem, ptr, pos.length).set(pos);
    new Uint32Array(mem, ptr + pos.length * 4, idx.length).set(idx);
    return this.ex.sim_add_trimesh(pos.length / 3, idx.length / 3, surface | (smooth ? 0x100 : 0));
  }

  /** Adds a kinematic box (NPC vehicle) whose base sits on its pose. */
  addNpc(hx: number, hy: number, hz: number): number {
    return this.ex.sim_add_npc(hx, hy, hz);
  }

  removeNpc(id: number) {
    this.ex.sim_remove_npc(id);
  }

  /** Poses for the next step: `data` holds [id, x, y, z, yaw] × n. */
  setNpcPoses(data: Float32Array, n: number) {
    if (!n) return;
    const ptr = this.ex.sim_scratch(n * 20);
    new Float32Array(this.ex.memory.buffer, ptr, n * 5).set(data.subarray(0, n * 5));
    this.ex.sim_set_npc_poses(n);
  }

  /** Engine multiplier (nitro × damage) and road wetness 0..1. */
  /** The car's velocity (m/s, world frame). */
  carVelocity(out: { x: number; y: number; z: number }) {
    out.x = this.ex.sim_car_velocity(0);
    out.y = this.ex.sim_car_velocity(1);
    out.z = this.ex.sim_car_velocity(2);
    return out;
  }

  /** Impulse (N·s) on the car at a world point, for hits the game resolves itself. */
  applyCarImpulse(ix: number, iy: number, iz: number, px: number, py: number, pz: number) {
    this.ex.sim_apply_car_impulse(ix, iy, iz, px, py, pz);
  }

  /**
   * Distance along a ray from (ox, oy, oz) in unit direction (dx, dy, dz) to the first static,
   * ground or NPC box within `max` m (the player's car is ignored), or −1. The hit's normal goes
   * into `normal` when given. No allocation.
   */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, normal?: { x: number; y: number; z: number }) {
    const ex = this.ex;
    if (!ex.sim_raycast) return -1;
    const t = ex.sim_raycast(ox, oy, oz, dx, dy, dz, max);
    if (t >= 0 && normal && ex.sim_ray_normal) {
      normal.x = ex.sim_ray_normal(0);
      normal.y = ex.sim_ray_normal(1);
      normal.z = ex.sim_ray_normal(2);
    }
    return t;
  }

  setConditions(powerScale: number, wetness: number) {
    this.ex.sim_set_conditions(powerScale, wetness);
  }

  /** Rebuilds the chassis for a different car body (keeps its pose). */
  setCarDims(d: CarDims) {
    this.ex.sim_set_car_dims(d.half[0], d.half[1], d.half[2], d.wbFront, d.wbRear, d.track, d.mountY, d.wheelRadius);
    this.refreshCarInfo();
  }

  removeStatic(id: number) {
    return this.ex.sim_remove_static(id) === 1;
  }

  setGroundSurface(surface: Surface) {
    this.ex.sim_set_ground_surface(surface);
  }

  setSpawn(x: number, y: number, z: number, yaw: number) {
    this.ex.sim_set_spawn(x, y, z, yaw);
  }

  setInput(throttle: number, brake: number, steer: number, handbrake: boolean) {
    this.ex.sim_set_input(throttle, brake, steer, handbrake ? 1 : 0);
  }

  shift(dir: 1 | -1) {
    this.ex.sim_shift(dir);
  }

  getParam(index: number): number {
    return this.ex.sim_param_get(index);
  }

  setParam(index: number, value: number) {
    this.ex.sim_param_set(index, value);
  }

  paramIndex(key: string): number {
    return this.params.findIndex((p) => p.key === key);
  }

  setParamByKey(key: string, value: number) {
    const i = this.paramIndex(key);
    if (i >= 0) this.setParam(i, value);
  }

  private defaults: number[] | null = null;

  /** Restores every parameter to the sim's built-in defaults. */
  resetParams() {
    this.defaults ??= this.params.map((p) => this.getParam(p.index));
    this.defaults.forEach((v, i) => this.setParam(i, v));
  }

  applyPreset(id: number) {
    this.ex.sim_apply_preset(id);
  }

  step() {
    this.prev.set(this.curr);
    this.ex.sim_step();
    this.curr.set(this.liveView());
  }

  resetCar() {
    this.ex.sim_reset_car();
    this.syncBoth();
  }

  private syncBoth() {
    this.curr.set(this.liveView());
    this.prev.set(this.curr);
  }

  private liveView(): Float32Array {
    if (this.ex.memory.buffer !== this.viewBuffer) {
      this.viewBuffer = this.ex.memory.buffer;
      this.view = new Float32Array(this.viewBuffer, this.ex.sim_state_ptr(), STATE_LEN);
    }
    return this.view;
  }
}
