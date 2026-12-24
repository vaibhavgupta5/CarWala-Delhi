import * as THREE from 'three/webgpu';
import { uv, uniform, abs, fract, smoothstep, float, vec3, mix, max, min, time } from 'three/tsl';
import type { RoadGraph } from '../world/delhi/RoadGraph';

const AHEAD = 320; // metres of route drawn in front of the car
const STEP = 1.5; // resample spacing
const MAX_PTS = Math.ceil(AHEAD / STEP) + 2;
const WIDTH = 2.6;

/**
 * The GPS route painted on the road: a glowing ribbon of chevrons that scroll
 * towards the destination, starting just ahead of the car and fading out in
 * the distance. Rebuilt a few times a second from the minimap's route.
 */
export class RoutePath {
  readonly mesh: THREE.Mesh;
  /** Where the waypoint is: a light column you can see from afar, and a ring on the road. */
  readonly beacon = new THREE.Group();
  private beaconMat = new THREE.MeshBasicMaterial({
    color: 0xb36bff, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  private geo = new THREE.BufferGeometry();
  private pos = new Float32Array(MAX_PTS * 2 * 3);
  private uvs = new Float32Array(MAX_PTS * 2 * 2);
  /** Route polyline x, z, y (heights looked up once per route). */
  private pts: number[] = [];
  private timer = 0;
  private color = uniform(new THREE.Color(0xb36bff));
  private night = uniform(0);
  private drawn = uniform(AHEAD);

  constructor(private graph: RoadGraph) {
    const idx: number[] = [];
    for (let i = 0; i < MAX_PTS - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    this.geo.setIndex(idx);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);

    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -4;
    mat.polygonOffsetUnits = -4;
    // u: 0..1 across the ribbon, v: metres from the car.
    const u = uv().x, v = uv().y;
    const across = abs(u.sub(0.5)).mul(2); // 0 centre .. 1 edge
    // Chevrons pointing forward: shift the stripe phase by distance from the centre.
    const phase = fract(v.add(across.mul(1.6)).div(4.5).sub(time.mul(0.9)));
    const chevron = smoothstep(0.0, 0.06, phase).mul(smoothstep(0.42, 0.34, phase)).mul(smoothstep(1, 0.82, across));
    const rails = smoothstep(0.8, 0.9, across).mul(smoothstep(1.0, 0.94, across));
    const body = float(0.16).mul(smoothstep(1, 0.85, across));
    const shape = max(max(chevron, rails.mul(0.85)), body);
    const fadeIn = smoothstep(3, 9, v);
    const fadeOut = smoothstep(this.drawn, this.drawn.mul(0.55), v);
    const glow = mix(float(1.3), float(1.7), this.night);
    mat.colorNode = mix(this.color, vec3(1, 1, 1), chevron.mul(0.35)).mul(glow);
    mat.opacityNode = min(shape.mul(fadeIn).mul(fadeOut), 0.92);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;

    const beam = new THREE.CylinderGeometry(1.6, 1.6, 70, 20, 1, true);
    beam.translate(0, 35, 0);
    const ring = new THREE.RingGeometry(2.6, 3.4, 40);
    ring.rotateX(-Math.PI / 2);
    ring.translate(0, 0.08, 0);
    const ringMat = this.beaconMat.clone();
    ringMat.opacity = 0.75;
    this.beacon.add(new THREE.Mesh(beam, this.beaconMat), new THREE.Mesh(ring, ringMat));
    this.beacon.name = 'waypoint';
    this.beacon.visible = false;
    for (const o of this.beacon.children) o.renderOrder = 2;
  }

  /** Shows the waypoint's beacon at (x, z) on the road there, or hides it. */
  setTarget(p: { x: number; z: number } | null) {
    this.beacon.visible = !!p;
    if (!p) return;
    const n = this.graph.nearest(p.x, p.z, 12);
    const y = n ? this.graph.sample(n.edge, n.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 }).y : 0;
    this.beacon.position.set(p.x, y, p.z);
  }

  /** Follows another map's roads (the car crossed a seam); the route is cleared. */
  setGraph(graph: RoadGraph) {
    this.graph = graph;
    this.setRoute(null);
  }

  /** New route from the GPS (x, z pairs), or null to clear. */
  setRoute(r: number[] | null) {
    this.pts.length = 0;
    if (!r || r.length < 4) {
      this.mesh.visible = false;
      return;
    }
    const tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    for (let i = 0; i < r.length; i += 2) {
      const n = this.graph.nearest(r[i], r[i + 1], 8);
      const y = n ? this.graph.sample(n.edge, n.s, tmp).y : (this.pts.length ? this.pts[this.pts.length - 1] : 0);
      this.pts.push(r[i], r[i + 1], y);
    }
    this.timer = 0;
    this.mesh.visible = true;
  }

  /** Event colour (gold) vs free-roam waypoint (purple). */
  setStyle(event: boolean) {
    this.color.value.set(event ? 0xffb21a : 0xb36bff);
  }

  update(dt: number, px: number, pz: number, night: number) {
    this.night.value = night;
    if (!this.mesh.visible) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.12;
    this.rebuild(px, pz);
  }

  private rebuild(px: number, pz: number) {
    const p = this.pts;
    const n = p.length / 3;
    // Project the car onto the polyline (closest segment).
    let bestI = 0, bestT = 0, bestD = Infinity;
    for (let i = 0; i < n - 1; i++) {
      const ax = p[i * 3], az = p[i * 3 + 1], bx = p[i * 3 + 3], bz = p[i * 3 + 4];
      const vx = bx - ax, vz = bz - az;
      const l2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / l2));
      const d = Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
      if (d < bestD) [bestD, bestI, bestT] = [d, i, t];
    }
    // Walk forward from there, emitting a point every STEP metres.
    let seg = bestI, t = bestT, out = 0, dist = 0;
    const emit = (x: number, z: number, y: number, dx: number, dz: number) => {
      const l = Math.hypot(dx, dz) || 1;
      const lx = (dz / l) * WIDTH * 0.5, lz = (-dx / l) * WIDTH * 0.5;
      const o = out * 6;
      this.pos[o] = x + lx; this.pos[o + 1] = y + 0.06; this.pos[o + 2] = z + lz;
      this.pos[o + 3] = x - lx; this.pos[o + 4] = y + 0.06; this.pos[o + 5] = z - lz;
      const q = out * 4;
      this.uvs[q] = 0; this.uvs[q + 1] = dist;
      this.uvs[q + 2] = 1; this.uvs[q + 3] = dist;
      out++;
    };
    while (seg < n - 1 && out < MAX_PTS && dist <= AHEAD) {
      const i = seg * 3;
      const ax = p[i], az = p[i + 1], ay = p[i + 2], bx = p[i + 3], bz = p[i + 4], by = p[i + 5];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-3) { seg++; t = 0; continue; }
      // Smooth the direction at corners by averaging with the next segment near its end.
      let dx = bx - ax, dz = bz - az;
      const j = i + 3;
      if (t > 0.7 && seg < n - 2) {
        const nx = p[j + 3] - bx, nz = p[j + 4] - bz, nl = Math.hypot(nx, nz) || 1;
        const k = (t - 0.7) / 0.6;
        dx = dx / len * (1 - k) + nx / nl * k;
        dz = dz / len * (1 - k) + nz / nl * k;
      }
      emit(ax + (bx - ax) * t, az + (bz - az) * t, ay + (by - ay) * t, dx, dz);
      const remain = (1 - t) * len;
      if (remain > STEP) {
        t += STEP / len;
        dist += STEP;
      } else {
        dist += remain;
        seg++;
        t = 0;
      }
    }
    if (seg >= n - 1 && out < MAX_PTS && n >= 2) {
      const i = (n - 2) * 3;
      emit(p[i + 3], p[i + 4], p[i + 5], p[i + 3] - p[i], p[i + 4] - p[i + 1]);
    }
    this.drawn.value = Math.max(20, Math.min(AHEAD, dist));
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
    this.geo.setDrawRange(0, Math.max(0, out - 1) * 6);
  }
}
