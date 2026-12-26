import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, abs, clamp, exp, float, fract, int, length, max, min, mix, smoothstep, texture, uniform, uniformArray, uv, vec2, vec4,
} from 'three/tsl';
import { RIM } from './WaterMap';
import { SIM, applyWaterNodes, bankAt, waterU } from './Water';

/* eslint-disable @typescript-eslint/no-explicit-any */

const CELL = SIM.size / SIM.n;
/** Steps a second; how fast waves run in the deep (m/s: half a metre of water) and what share of their speed is left each step. */
const HZ = 60, SPEED = 2.4, LAST = 0.9955;
/** Drops and pushes in one step. */
const SOURCES = 28;
/** Seconds after the last push until the surface is flat again. */
const CALM = 14;

/** A hull in the water: where it is, half its size, and how deep it sits (0..1). */
export interface Hull {
  x: number;
  z: number;
  yaw: number;
  hw: number;
  hl: number;
  depth: number;
}

/**
 * Ripples as a height field: the wave equation on a 192 × 192 grid, a window of 48 m that goes along with
 * the car. The grid repeats over the world, so a cell never moves: at the rim of the window the waves
 * die out, and that is where cells change from one side to the other. Waves run slower in the shallows
 * and bounce off the bank. A hull pushes the water up where it moves in and leaves a hollow where it
 * moves out, which makes the bow wave and the V behind it by itself.
 *
 * Three small passes for each step of a sixtieth of a second, and none at all once the water is calm.
 */
export class WaterSim {
  /** The sheet that rises and falls with the ripples (add it to the scene). */
  readonly sheet: THREE.Mesh;
  private a = target();
  private b = target();
  private state: any = texture(this.a.texture);
  private step: THREE.QuadMesh;
  private show: THREE.QuadMesh;
  private u = {
    /** Middle of the window, as a place in the repeating grid (0..1) and in the bank's picture. */
    mid: uniform(new THREE.Vector2()),
    bankMid: uniform(new THREE.Vector2()),
    /** x, z from the middle, sin and cos of the yaw: this step and the one before. */
    now: uniform(new THREE.Vector4(0, 0, 0, 1)),
    was: uniform(new THREE.Vector4(0, 0, 0, 1)),
    /** Half width, half length, depth now and before. */
    hull: uniform(new THREE.Vector4(0.8, 1.8, 0, 0)),
    churn: uniform(0),
    count: uniform(0, 'int'),
    keep: uniform(0),
  };
  private list = Array.from({ length: SOURCES }, () => new THREE.Vector4());
  private n = 0;
  private due = 0;
  private quiet = CALM;
  private x = 0;
  private z = 0;
  private last: Hull = { x: 0, z: 0, yaw: 0, hw: 1, hl: 2, depth: 0 };

  constructor(private renderer: THREE.WebGPURenderer) {
    const { u } = this, at = (dx: number, dy: number): any => this.state.sample(uv().add(vec2(dx / SIM.n, dy / SIM.n)));
    const drops: any = uniformArray(this.list, 'vec4');
    // From the middle of the window to this cell, in metres.
    const here = (): any => fract((uv() as any).sub(u.mid).add(0.5)).sub(0.5).mul(SIM.size);
    /** How much of the cell a hull at `at` covers, 0..1, soft at its edge. */
    const cover = (p: any, o: any, depth: any): any => {
      const d = p.sub(o.xy), q = abs(vec2(d.x.mul(o.w).sub(d.y.mul(o.z)), d.x.mul(o.z).add(d.y.mul(o.w))));
      // (The nose and tail narrow.)
      const e = q.sub(vec2(u.hull.x.sub(smoothstep(u.hull.y.mul(0.55), u.hull.y.add(0.3), q.y).mul(0.4)), u.hull.y));
      return smoothstep(0.35, -0.3, max(e.x, e.y)).mul(depth);
    };

    const sm = new THREE.NodeMaterial();
    sm.name = 'water-step';
    sm.fragmentNode = Fn(() => {
      const c: any = at(0, 0).toVar(), p: any = here().toVar();
      const bank = (dx: number, dy: number): any => bankAt((u.bankMid as any).mul(512).add(p).add(vec2(dx * CELL, dy * CELL))).x;
      const deep = smoothstep(RIM, 6, bank(0, 0)), wet = bank(0, 0).greaterThan(RIM);
      // Off the bank a wave comes back: a neighbour on land has the height of this cell.
      const sum = float(0).toVar(), foamy = float(0).toVar();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const s = at(dx, dy).toVar();
        sum.addAssign(bank(dx, dy).greaterThan(RIM).select(s.x, c.x));
        foamy.addAssign(s.z);
      }
      const k = (SPEED * SPEED) / (HZ * HZ * CELL * CELL);
      const v: any = c.y.add(sum.mul(0.25).sub(c.x).mul(4 * k).mul(mix(0.25, 1, deep))).mul(LAST).toVar();
      // (A touch of its neighbours: the finest ripples, no wider than the grid can hold, die first.)
      const h: any = mix(c.x, sum.mul(0.25), 0.012).add(v).mul(0.9994).toVar();
      const foam: any = mix(c.z, foamy.mul(0.25), 0.14).mul(0.9905).toVar();
      // The hull.
      const now = cover(p, u.now, u.hull.z).toVar();
      h.addAssign(now.sub(cover(p, u.was, u.hull.w)).mul(0.26));
      // (Under it the water is held down.)
      h.mulAssign(float(1).sub(now.mul(0.12)));
      v.mulAssign(float(1).sub(now.mul(0.12)));
      foam.addAssign(now.mul(u.churn));
      Loop({ start: int(0), end: u.count as any, type: 'int', condition: '<' }, ({ i }: any) => {
        const s = drops.element(i).toVar(), r = max(abs(s.z), 0.05), q: any = length(p.sub(s.xy)).div(r).toVar();
        If(q.lessThan(1.8), () => {
          const g = q.mul(q).mul(2.2);
          // A dent with a lip round it, so that no water is made or lost.
          h.addAssign(s.w.mul(exp(g.negate())).mul(float(1).sub(g)));
          // (A negative radius: this one froths.)
          foam.addAssign(s.z.lessThan(0).select(abs(s.w).mul(3).mul(smoothstep(1.2, 0.2, q)), float(0)));
        });
      });
      // Steep water breaks.
      foam.addAssign(smoothstep(0.035, 0.09, abs(v)).mul(0.06));
      const rim: any = max(abs(p.x), abs(p.y)).div(SIM.size / 2), still = smoothstep(1, 0.86, rim);
      const on = wet.select(float(1), float(0)).mul(u.keep);
      const hold = (x: any): any => x.mul(still).mul(on);
      return vec4(hold(clamp(h, -0.4, 0.45)), hold(clamp(v, -0.2, 0.2)), hold(min(foam, 1.4)), 1);
    })();
    this.step = new THREE.QuadMesh(sm);

    const vm = new THREE.NodeMaterial();
    vm.name = 'water-waves';
    vm.fragmentNode = Fn(() => {
      const c = at(0, 0);
      const g = vec2(at(1, 0).x.sub(at(-1, 0).x), at(0, 1).x.sub(at(0, -1).x)).div(2 * CELL);
      return vec4(g.mul(1.7), c.z, c.x);
    })();
    this.show = new THREE.QuadMesh(vm);

    const mat = new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    applyWaterNodes(mat, true);
    const s = SIM.sheet, geo = new THREE.PlaneGeometry(s * 2, s * 2, 112, 112).rotateX(-Math.PI / 2);
    geo.deleteAttribute('uv');
    this.sheet = new THREE.Mesh(geo, mat);
    this.sheet.name = 'water-sheet';
    this.sheet.frustumCulled = false;
    this.sheet.receiveShadow = true;
    this.sheet.visible = false;
  }

  get live() {
    return this.quiet < CALM;
  }

  /** Middle of the window. */
  get middle() {
    return waterU.centre.value as THREE.Vector2;
  }

  /**
   * A drop or a push: a dent of `up` metres (or a hump) of radius r, which runs out as a ring.
   * `froth` leaves foam. Too far from the window, or with too many already waiting, it is left out.
   */
  drop(x: number, z: number, r: number, up: number, froth = false) {
    if (!this.live) this.moveTo(x, z);
    const dx = x - this.x, dz = z - this.z;
    if (Math.max(Math.abs(dx), Math.abs(dz)) > SIM.sheet || this.n >= SOURCES) return;
    this.list[this.n++].set(dx, dz, froth ? -r : r, up);
    this.quiet = 0;
  }

  private moveTo(x: number, z: number) {
    this.x = x;
    this.z = z;
  }

  /** Once a frame: the car's hull (depth 0: out of the water) and how much it churns (0..1). */
  update(dt: number, h: Hull, churn: number) {
    const u = this.u, l = this.last;
    const wet = h.depth > 0.01 || l.depth > 0.01;
    if (wet) this.quiet = 0;
    else this.quiet += dt;
    if (!this.live) {
      this.sleep();
      return;
    }
    const jump = Math.hypot(h.x - l.x, h.z - l.z) > 6;
    const hx = wet || Math.hypot(h.x - this.x, h.z - this.z) < SIM.size * 0.4 ? h.x : this.x, hz = hx === h.x ? h.z : this.z;
    // Moved past the drops of this step: they are kept from the new middle.
    const mx = hx - this.x, mz = hz - this.z;
    for (let i = 0; i < this.n; i++) {
      this.list[i].x -= mx;
      this.list[i].y -= mz;
    }
    const fresh = waterU.live.value === 0 || Math.max(Math.abs(mx), Math.abs(mz)) > 8;
    this.moveTo(hx, hz);
    this.due = Math.min(this.due + dt * HZ, 3);
    const steps = Math.floor(this.due);
    this.due -= steps;
    (u.mid.value as THREE.Vector2).set(wrap(hx / SIM.size), wrap(hz / SIM.size));
    (u.bankMid.value as THREE.Vector2).set(wrap(hx / 512), wrap(hz / 512));
    u.churn.value = churn;
    for (let i = 0; i < steps; i++) {
      // The hull goes from where it was to where it is over the steps.
      const t0 = i / steps, t1 = (i + 1) / steps;
      this.pose(u.was.value as THREE.Vector4, jump ? h : l, h, t0);
      this.pose(u.now.value as THREE.Vector4, jump ? h : l, h, t1);
      const d0 = jump ? h.depth : l.depth;
      (u.hull.value as THREE.Vector4).set(h.hw, h.hl, d0 + (h.depth - d0) * t1, d0 + (h.depth - d0) * t0);
      u.count.value = i ? 0 : this.n;
      u.keep.value = fresh && i === 0 ? 0 : 1;
      this.draw(this.step, this.b);
      [this.a, this.b] = [this.b, this.a];
      this.state.value = this.a.texture;
    }
    if (steps) {
      this.n = 0;
      Object.assign(l, h);
      this.draw(this.show, waterU.waves);
    }
    this.middle.set(hx, hz);
    waterU.live.value = 1;
    this.sheet.visible = true;
    this.sheet.position.set(hx, 0, hz);
  }

  private sleep() {
    this.n = 0;
    this.last.depth = 0;
    if (!waterU.live.value) return;
    waterU.live.value = 0;
    this.sheet.visible = false;
  }

  private pose(out: THREE.Vector4, a: Hull, b: Hull, t: number) {
    const y = a.yaw + Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)) * t;
    out.set(a.x + (b.x - a.x) * t - this.x, a.z + (b.z - a.z) * t - this.z, Math.sin(y), Math.cos(y));
  }

  private draw(q: THREE.QuadMesh, to: THREE.RenderTarget) {
    const r = this.renderer, was = r.getRenderTarget(), mrt = r.getMRT(), auto = r.autoClear;
    r.setMRT(null);
    r.setRenderTarget(to);
    r.autoClear = false;
    q.render(r);
    r.autoClear = auto;
    r.setRenderTarget(was);
    r.setMRT(mrt);
  }

  /** Builds the shaders of the passes ahead of the first splash (the sheet's go with the scene's). */
  warm() {
    if (this.live) return;
    this.u.keep.value = 0;
    this.u.count.value = 0;
    this.draw(this.step, this.b);
    this.draw(this.show, waterU.waves);
  }
}

const wrap = (x: number) => x - Math.floor(x);

function target() {
  const t = new THREE.RenderTarget(SIM.n, SIM.n, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  t.texture.generateMipmaps = false;
  return t;
}
