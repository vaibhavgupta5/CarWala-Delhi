import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cos, floor, fract, mix, normalize, positionLocal, positionWorld, sin, smoothstep, time, vec3, vec4, cameraViewMatrix } from 'three/tsl';
import { floodMask } from './scenery/flood';
import type { Track } from './Track';

/* eslint-disable @typescript-eslint/no-explicit-any -- three's node types don't follow vectors through these sums */
type N = any;

/** Tufts stand on a square of cells round the camera that wraps: a step of a cell only changes the row it brings into sight. */
const SIDE = 52, CELL = 0.62, BLADES = 7;

/** Blades of grass near the camera, on the grass only. One draw; gone at speed, when nobody could see them. */
export class NearGrass {
  readonly mesh: THREE.Mesh;
  private readonly at = new Float32Array(SIDE * SIDE * 4);
  private readonly attr: THREE.InstancedBufferAttribute;
  private readonly range = { start: 0, count: 0 };
  private readonly geo = new THREE.InstancedBufferGeometry();
  private readonly mat: THREE.MeshStandardNodeMaterial;
  private cx = NaN; private cz = NaN;
  private hint = 0;
  private readonly loc = { s: 0, d: 0, on: 'grass' as const };
  private readonly verge = { kerb: 0, asphalt: 0, gravel: 0, wall: 0 };
  private last = new THREE.Vector3();
  private pace = 0;

  /** The garages (scenery's) stand on the grass beside the pit lane: none right of `floor` between these two s. */
  private readonly floor: number; private readonly floorFrom: number; private readonly floorTo: number;

  constructor(private readonly track: Track) {
    const near = (i: number) => { const b = track.pit.box(i); return track.locate(b.x, b.z); }, first = near(0), last = near(track.pit.boxes - 1);
    this.floor = first.d - 2.6; this.floorFrom = track.wrap(first.s - 16); this.floorTo = track.wrap(last.s + 16);
    const pos: number[] = [], tip: number[] = [];
    for (let i = 0; i < BLADES; i++) {
      const a = i * 2.4, r = 0.05 + 0.2 * ((i * 0.618) % 1), x = Math.cos(a) * r, z = Math.sin(a) * r, t = i * 1.7, w = 0.008, h = 0.055 + 0.05 * ((i * 0.37) % 1), lean = 0.035;
      pos.push(x - Math.cos(t) * w, -0.02, z - Math.sin(t) * w, x + Math.cos(t) * w, -0.02, z + Math.sin(t) * w, x + Math.sin(t) * lean, h, z - Math.cos(t) * lean);
      tip.push(0, i / BLADES, 0, i / BLADES, 1, i / BLADES);
    }
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.geo.setAttribute('tip', new THREE.Float32BufferAttribute(tip, 2));
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(this.at.length), 4);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('spot', this.attr);
    this.geo.instanceCount = SIDE * SIDE;
    this.mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, side: THREE.DoubleSide });
    this.mat.name = 'circuit blades';
    const spot: N = attribute('spot', 'vec4'), tipA: N = attribute('tip', 'vec2'), r = fract(sin(floor(spot.x.mul(37)).add(floor(spot.z.mul(91)))).mul(43758.5)), turn = r.mul(6.28), c = cos(turn), s = sin(turn), l: N = positionLocal;
    // they shrink into the ground at the edge of the square
    const away: N = (vec3(spot.x, spot.y, spot.z) as N).distance(cameraPosition), grow = spot.w.mul(smoothstep(SIDE * CELL * 0.49, SIDE * CELL * 0.3, away)), sway = sin(time.mul(1.9).add(spot.x.mul(0.7)).add(spot.z.mul(0.5))).mul(0.012).mul(tipA.x);
    const p = vec3(l.x.mul(c).sub(l.z.mul(s)).add(sway), l.y.mul(grow).mul(r.mul(0.5).add(0.75)), l.x.mul(s).add(l.z.mul(c)));
    const world: N = (p as N).add(vec3(spot.x, spot.y, spot.z)), dry = fract(r.mul(7.3).add(tipA.y));
    Object.assign(this.mat, {
      positionNode: world,
      colorNode: vec4(mix(mix(vec3(0.07, 0.115, 0.028), vec3(0.15, 0.165, 0.055), dry), vec3(0.29, 0.25, 0.13), smoothstep(0.72, 0.9, dry)).mul(tipA.x.mul(0.6).add(0.62)).mul(floodMask(positionWorld)), 1),
      normalNode: (cameraViewMatrix as N).mul((vec4 as N)(normalize(vec3(sway as N, 1, 0.1) as N), 0)).xyz,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.name = 'circuit blades';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }

  private plant(i: number, j: number) {
    const t = this.track, h = Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5453) % 1, x = (i + h) * CELL, z = (j + ((h * 57.31) % 1)) * CELL, o = ((((j % SIDE) + SIDE) % SIDE) * SIDE + (((i % SIDE) + SIDE) % SIDE)) * 4;
    t.locate(x, z, this.hint, this.loc);
    let grow = 0;
    if (this.loc.on === 'grass') {
      const side = this.loc.d > 0 ? 1 : -1, v = t.verge(this.loc.s, side, this.verge), p = t.at(this.loc.s), e = Math.abs(this.loc.d) - (side > 0 ? p.wl : p.wr);
      // (Clear of the green strip behind the kerbs and of the crumbling edge.)
      if (e > Math.max(v.asphalt, v.kerb ? v.kerb + 1.3 : 0) + 0.45 && !(side < 0 && this.loc.d < this.floor && t.delta(this.floorFrom, this.loc.s) > 0 && t.delta(this.loc.s, this.floorTo) > 0)) grow = 1;
    }
    this.at[o] = x; this.at[o + 1] = grow ? t.heightAt(this.loc.s, this.loc.d, x, z) : -50; this.at[o + 2] = z; this.at[o + 3] = grow;
  }

  update(dt: number, eye: THREE.Vector3) {
    this.pace += ((dt > 0 ? eye.distanceTo(this.last) / dt : 0) - this.pace) * Math.min(1, dt * 5);
    this.last.copy(eye);
    this.track.locate(eye.x, eye.z, this.hint, this.loc);
    this.hint = this.loc.s;
    const low = eye.y - this.track.height(eye.x, eye.z, this.hint) < 7;
    this.mesh.visible = low && this.pace < 38;
    if (!this.mesh.visible) { this.cx = NaN; return; }
    const i0 = Math.round(eye.x / CELL) - SIDE / 2, j0 = Math.round(eye.z / CELL) - SIDE / 2;
    if (i0 === this.cx && j0 === this.cz) return;
    const all = !(Math.abs(i0 - this.cx) < SIDE && Math.abs(j0 - this.cz) < SIDE);
    for (let j = j0; j < j0 + SIDE; j++) {
      const newRow = all || j < this.cz || j >= this.cz + SIDE;
      for (let i = i0; i < i0 + SIDE; i++) if (newRow || i < this.cx || i >= this.cx + SIDE) this.plant(i, j);
    }
    this.cx = i0; this.cz = j0;
    // Keep the wrapping grid in place, but only send tufts that grow. On the starting straight
    // most of the square is road or pit lane, even when the camera is standing still.
    const a = this.attr.array;
    let n = 0;
    for (let i = 0; i < this.at.length; i += 4) {
      if (!this.at[i + 3]) continue;
      a[n++] = this.at[i]; a[n++] = this.at[i + 1]; a[n++] = this.at[i + 2]; a[n++] = 1;
    }
    this.geo.instanceCount = n / 4;
    if (n) {
      this.attr.clearUpdateRanges();
      this.range.count = n;
      this.attr.updateRanges.push(this.range);
      this.attr.needsUpdate = true;
    }
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
