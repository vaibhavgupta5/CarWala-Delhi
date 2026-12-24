import * as THREE from 'three/webgpu';

export type CameraMode = 'chase' | 'far' | 'hood' | 'bumper' | 'cinematic';
const MODES: CameraMode[] = ['chase', 'far', 'hood', 'bumper', 'cinematic'];
export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  far: 'Far chase',
  hood: 'Bonnet',
  bumper: 'Bumper',
  cinematic: 'Cinematic',
};

/** Frame-rate independent smoothing factor. */
const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt);

/**
 * Chase / far chase / bonnet / bumper / cinematic cameras. Chase cameras
 * follow a smoothed, pitch- and roll-free heading so bumps and body roll
 * don't shake the view; they also swing toward the direction of travel
 * when the car slides, so a drift stays framed.
 */
export class CameraRig {
  mode: CameraMode = 'chase';
  private heading = 0;
  private orbit = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private snapNext = true;
  /** Slow orbit around the car (garage, menus). */
  showroom = false;
  /** Yaw offset (rad) that moves the car off-centre in showroom view. */
  showroomShift = 0;
  /**
   * The street the car stands in (menus and pause, not the garage studio): a point on its centre
   * line, its direction and the open room to each side. The showroom camera stays over that room,
   * sliding along the street instead of swinging through shopfronts, trees and poles.
   */
  showroomStreet: { ox: number; oz: number; dx: number; dz: number; left: number; right: number } | null = null;
  /** Showroom: lower the look point (m) so the car sits higher in frame, above a bottom strip. */
  showroomRaise = 0;
  /**
   * Showroom framing, eased toward: camera yaw relative to the car's nose (rad, 0 = in front),
   * height above the chassis centre and distance; look target in car space; field of view; and
   * whether to drift round the car. The garage points it at the part being edited.
   */
  showroomFocus = { yaw: 0.75, height: 1.45, dist: 7.4, tx: 0, ty: 0.25, tz: 0, fov: 42, orbit: true };
  private sf = { yaw: 0.75, height: 1.45, dist: 7.4, tx: 0, ty: 0.25, tz: 0, fov: 42 };
  private sfT = 0;
  private wasShowroom = false;
  private slide = 0;
  private yS = NaN;
  private yV = 0;
  /** Chase cameras look backwards while held. */
  lookBack = false;
  /** Extra FOV kick (nitro). */
  fovBoost = 0;
  /** Camera shake amplitude (impacts), decays by itself. */
  shake = 0;
  /** Chase distance and height multiplier (a tank needs the camera further out). */
  scale = 1;
  /** Chase cameras swing this far (rad, + = left) off the heading: a tank's turret aim. */
  aimYaw = 0;
  /** Driving the tank: the bonnet view is from the turret roof (turning with the aim), the bumper's off its longer nose. */
  tank = false;
  /** How far (0..1) of the way from the car to the chase camera is clear of buildings; asked only while the aim swings the view round. */
  clear: ((from: THREE.Vector3, to: THREE.Vector3) => number) | null = null;
  private room = 1;

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  cycle(): CameraMode {
    this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length];
    this.snapNext = true;
    return this.mode;
  }

  snap() {
    this.snapNext = true;
  }

  /** The world's origin moved by (dx, dz) (the car drove into the next map): follow it smoothly. */
  shift(dx: number, dz: number) {
    for (const v of [this.pos, this.look, this.camera.position]) {
      v.x += dx;
      v.z += dz;
    }
    if (this.showroomStreet) {
      this.showroomStreet.ox += dx;
      this.showroomStreet.oz += dz;
    }
    this.camera.updateMatrixWorld();
  }

  /** `bodySlip`: travel direction relative to heading (rad, + = left). */
  update(dt: number, carPos: THREE.Vector3, carQuat: THREE.Quaternion, speed: number, bodySlip: number) {
    const cam = this.camera;
    this.fwd.set(0, 0, 1).applyQuaternion(carQuat);
    const carHeading = Math.atan2(this.fwd.x, this.fwd.z);

    if (this.showroom) {
      const f = this.showroomFocus, c = this.sf;
      this.sfT += dt;
      // Overview: a slow drift round the car. Focused on a part: the drift unwinds to the part's angle,
      // leaving only a slight sway so the shot stays alive.
      if (f.orbit) this.orbit += dt * 0.16;
      else {
        const back = Math.atan2(Math.sin(-this.orbit), Math.cos(-this.orbit));
        this.orbit += back * damp(2.2, dt);
      }
      const k = this.snapNext ? 1 : damp(3, dt);
      const wantYaw = f.yaw + this.orbit + (f.orbit ? 0 : 0.06 * Math.sin(this.sfT * 0.45));
      c.yaw += Math.atan2(Math.sin(wantYaw - c.yaw), Math.cos(wantYaw - c.yaw)) * k;
      c.height += (f.height - c.height) * k;
      c.dist += (f.dist - c.dist) * k;
      c.tx += (f.tx - c.tx) * k;
      c.ty += (f.ty - c.ty) * k;
      c.tz += (f.tz - c.tz) * k;
      c.fov += (f.fov - c.fov) * k;
      const yw = carHeading + c.yaw;
      // The look target in car space, turned to world.
      const ch = Math.cos(carHeading), sh = Math.sin(carHeading);
      const lx = carPos.x + c.tx * ch + c.tz * sh, lz = carPos.z - c.tx * sh + c.tz * ch;
      this.look.set(lx, carPos.y + c.ty - this.showroomRaise, lz);
      let cx = lx + Math.sin(yw) * c.dist, cz = lz + Math.cos(yw) * c.dist;
      const st = this.showroomStreet;
      if (st) {
        // Split the camera's offset from the look point into along-street and across-street parts;
        // keep the camera's position across the street inside the open room, and make up the lost
        // distance along the street so the car keeps its size in frame.
        const ox = cx - lx, oz = cz - lz;
        const along = ox * st.dx + oz * st.dz, across = ox * st.dz - oz * st.dx;
        const lookLat = (lx - st.ox) * st.dz - (lz - st.oz) * st.dx;
        const lat = Math.max(-st.right, Math.min(st.left, lookLat + across)) - lookLat;
        const a2 = Math.sign(along || 1) * Math.sqrt(Math.max(along * along, c.dist * c.dist - lat * lat));
        cx = lx + st.dx * a2 + st.dz * lat;
        cz = lz + st.dz * a2 - st.dx * lat;
      }
      cam.position.set(cx, carPos.y + c.height, cz);
      cam.lookAt(this.look);
      // Turn the camera so the car sits beside a side panel.
      if (this.showroomShift) cam.rotateY(this.showroomShift);
      cam.fov = c.fov;
      cam.updateProjectionMatrix();
      this.snapNext = false;
      this.wasShowroom = true;
      return;
    }
    if (this.wasShowroom) {
      this.wasShowroom = false;
      this.snapNext = true;
    }
    if (this.tank && this.mode === 'hood') {
      // Over the gunner's sight, turning with the turret.
      const a = this.aimYaw, sa = Math.sin(a), ca = Math.cos(a);
      this.tmp.set(sa * 0.7, 2.15, -0.25 + ca * 0.7).applyQuaternion(carQuat);
      cam.position.copy(carPos).add(this.tmp);
      this.tmp.set(sa * 40, 0.6, ca * 40).applyQuaternion(carQuat).add(carPos);
      cam.lookAt(this.tmp);
    } else if (this.mode === 'hood' || this.mode === 'bumper') {
      const bumper = this.mode === 'bumper';
      // Bonnet: just ahead of the windscreen. Bumper: low on the nose.
      this.tmp.set(0, bumper ? 0.02 : 0.62, bumper ? (this.tank ? 4.05 : 2.2) : 1.45).applyQuaternion(carQuat);
      cam.position.copy(carPos).add(this.tmp);
      this.tmp.set(0, bumper ? 0.0 : 0.45, 25).applyQuaternion(carQuat).add(carPos);
      cam.lookAt(this.tmp);
    } else if (this.mode === 'cinematic') {
      // Slow orbit at bumper height.
      this.orbit += dt * 0.35;
      const r = 7.5 * this.scale;
      cam.position.set(carPos.x + Math.sin(this.orbit) * r, carPos.y + 0.9, carPos.z + Math.cos(this.orbit) * r);
      this.look.set(carPos.x, carPos.y + 0.4, carPos.z);
      cam.lookAt(this.look);
    } else {
      const far = this.mode === 'far';
      const dist = (far ? 10.5 : 6.2) * this.scale;
      const height = (far ? 3.6 : 2.1) * this.scale;
      // Frame the direction of travel more than the nose while sliding.
      const slideRaw = Math.abs(speed) > 4 ? THREE.MathUtils.clamp(bodySlip, -0.8, 0.8) * 0.55 : 0;
      this.slide = this.snapNext ? slideRaw : this.slide + (slideRaw - this.slide) * damp(4, dt);
      const target = carHeading + this.slide;
      let d = target - this.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading += this.snapNext ? d : d * damp(5, dt);
      const back = this.lookBack ? Math.PI : 0;
      const sx = Math.sin(this.heading + back + this.aimYaw), sz = Math.cos(this.heading + back + this.aimYaw);
      // Follow the car's height on a critically damped spring, so suspension chatter and kerbs
      // don't shake the whole view; big drops (ramps, flyovers) catch up within a few frames.
      const ty = carPos.y;
      if (this.snapNext || !Number.isFinite(this.yS) || Math.abs(ty - this.yS) > 8) {
        this.yS = ty;
        this.yV = 0;
      } else {
        const w = 9, h = Math.min(dt, 0.05);
        this.yV += (w * w * (ty - this.yS) - 2 * w * this.yV) * h;
        this.yS += this.yV * h;
      }
      const cy = this.yS;
      this.tmp.set(carPos.x - sx * dist, cy + height, carPos.z - sz * dist);
      // Swung off the road by the aim: stay this side of the buildings.
      if (this.clear && Math.abs(this.aimYaw) > 0.12) {
        this.look.set(carPos.x, cy + 1.3 * this.scale, carPos.z);
        const free = this.clear(this.look, this.tmp);
        this.room += (free - this.room) * (free < this.room ? damp(20, dt) : damp(3, dt));
      } else this.room += (1 - this.room) * damp(3, dt);
      if (this.room < 0.995) {
        this.tmp.x = carPos.x + (this.tmp.x - carPos.x) * this.room;
        this.tmp.z = carPos.z + (this.tmp.z - carPos.z) * this.room;
      }
      if (this.snapNext) this.pos.copy(this.tmp);
      else this.pos.lerp(this.tmp, damp(12, dt));
      this.pos.y = Math.max(this.pos.y, 0.4);
      this.look.set(carPos.x + sx * 2.5 * this.scale, cy + 0.9 * this.scale, carPos.z + sz * 2.5 * this.scale);
      cam.position.copy(this.lookBack ? this.tmp : this.pos);
      cam.lookAt(this.look);
    }
    if (this.shake > 0.001) {
      cam.position.x += (Math.random() - 0.5) * this.shake;
      cam.position.y += (Math.random() - 0.5) * this.shake;
      cam.position.z += (Math.random() - 0.5) * this.shake;
      this.shake *= Math.exp(-dt * 7);
    }

    // Widen the field of view with speed for a sense of pace.
    const base = this.mode === 'hood' || this.mode === 'bumper' ? 70 : this.mode === 'cinematic' ? 45 : 62;
    const targetFov = base + Math.min(Math.abs(speed) / 50, 1) * (this.mode === 'cinematic' ? 0 : 14) + this.fovBoost;
    cam.fov = this.snapNext ? targetFov : cam.fov + (targetFov - cam.fov) * damp(3, dt);
    cam.updateProjectionMatrix();
    this.snapNext = false;
  }
}
