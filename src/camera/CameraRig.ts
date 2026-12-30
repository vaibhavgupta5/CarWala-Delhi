import * as THREE from 'three/webgpu';
import type { Seat } from '../car/Seat';

export type CameraMode = 'chase' | 'far' | 'cockpit' | 'hood' | 'bumper' | 'cinematic';
const MODES: CameraMode[] = ['chase', 'far', 'cockpit', 'hood', 'bumper', 'cinematic'];
export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  far: 'Far chase',
  cockpit: 'Driver\'s seat',
  hood: 'Bonnet',
  bumper: 'Bumper',
  cinematic: 'Cinematic',
};

/** Frame-rate independent smoothing factor. */
const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt);

/**
 * Chase / far chase / driver's seat / bonnet / bumper / cinematic cameras. Chase cameras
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
  /** The chase camera from the car, eased; how far the pull of the engine leaves it behind; and the speed last frame. */
  private arm = new THREE.Vector3();
  private rel = new THREE.Vector3();
  private lag = 0;
  private pace = 0;
  private yS = NaN;
  private yV = 0;
  /** Chase cameras look backwards while held. */
  lookBack = false;
  /** No camera goes below this height: the water's surface and a little more (set by Wading). */
  floor = -99;
  /** Extra FOV kick (nitro). */
  fovBoost = 0;
  /** Camera shake amplitude (impacts), decays by itself. */
  shake = 0;
  /** Respect the user's reduced-motion preference. */
  private calm = typeof matchMedia !== 'undefined' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Chase distance and height multiplier (a tank needs the camera further out). */
  scale = 1;
  /** Chase cameras swing this far (rad, + = left) off the heading: a tank's turret aim. */
  aimYaw = 0;
  /** Driving the tank: the bonnet view is from the turret roof (turning with the aim), the bumper's off its longer nose. */
  tank = false;
  /** How far (0..1) of the way from the car to the chase camera is clear of buildings. */
  clear: ((from: THREE.Vector3, to: THREE.Vector3) => number) | null = null;
  private room = 1;
  private blocked = 0;
  /** Something overhead between car and camera (a shop awning): how far to come down under it, 0..1. */
  overhang: ((x: number, z: number) => boolean) | null = null;
  private duck = 0;
  private duckT = 0;
  private under = false;
  /** Where the driver sits; null while nobody is in the seat (thrown off the bike): the chase view stands in. */
  seat: (() => Seat | null) | null = null;
  /** The camera is at the driver's eyes this frame. */
  inside = false;
  // The driver's head: speeds last frame, smoothed pulls (forwards, sideways, up) and the look into a bend.
  private head = { v: 0, yaw: 0, y: 0, vy: 0, ax: 0, az: 0, lift: 0, liftV: 0, turn: 0 };
  private q1 = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private eye = new THREE.Vector3();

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
    const seat = this.mode === 'cockpit' && !this.showroom ? (this.seat?.() ?? null) : null;
    if (!!seat !== this.inside) this.snapNext = true;
    this.inside = !!seat;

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
    if (seat) this.sit(dt, seat, carPos, carQuat, carHeading, speed);
    else if (this.tank && this.mode === 'hood') {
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
      // By the shopfronts the camera would look down through an awning: drop under it, close in.
      this.duckT -= dt;
      if (this.overhang && this.duckT <= 0) {
        this.duckT = 0.15;
        this.under = false;
        for (let i = 0; i <= 4 && !this.under; i++) this.under = this.overhang(carPos.x - sx * dist * i * 0.25, carPos.z - sz * dist * i * 0.25);
      }
      this.duck = this.snapNext ? +this.under : this.duck + (+this.under - this.duck) * damp(3, dt);
      const drop = 1 - 0.45 * this.duck;
      this.tmp.set(carPos.x - sx * dist * (1 - 0.2 * this.duck), cy + height * drop, carPos.z - sz * dist * (1 - 0.2 * this.duck));
      // Stay this side of the buildings. (A lamp post whipping past the view doesn't count: it must block for a moment.)
      if (this.clear) {
        this.look.set(carPos.x, cy + 1.3 * this.scale * drop, carPos.z);
        let free = this.clear(this.look, this.tmp);
        this.blocked = free < 0.98 ? this.blocked + dt : 0;
        if (this.blocked < 0.12 && !this.snapNext) free = Math.max(free, this.room);
        this.room += (free - this.room) * (free < this.room ? damp(20, dt) : damp(3, dt));
      } else this.room += (1 - this.room) * damp(3, dt);
      if (this.room < 0.995) {
        this.tmp.x = carPos.x + (this.tmp.x - carPos.x) * this.room;
        this.tmp.z = carPos.z + (this.tmp.z - carPos.z) * this.room;
      }
      // Eased in the car's own frame: easing towards a place that is running away left the camera
      // behind by the speed over the rate, 7 m more at 300 km/h.
      this.rel.subVectors(this.tmp, carPos);
      if (this.snapNext) this.arm.copy(this.rel);
      else this.arm.lerp(this.rel, damp(12, dt));
      // What is left of it, for the feel: pressed back a little as it pulls away, closing in under braking.
      const pull = THREE.MathUtils.clamp((Math.abs(speed) - this.pace) / Math.max(dt, 1e-3), -12, 9);
      this.pace = Math.abs(speed);
      this.lag = this.snapNext ? 0 : this.lag + (pull * 0.045 * this.scale - this.lag) * damp(2.5, dt);
      this.pos.copy(carPos).add(this.arm);
      if (!this.lookBack) (this.pos.x -= sx * this.lag * this.room), (this.pos.z -= sz * this.lag * this.room);
      this.pos.y = Math.max(this.pos.y, 0.4);
      this.look.set(carPos.x + sx * 2.5 * this.scale, cy + 0.9 * this.scale, carPos.z + sz * 2.5 * this.scale);
      cam.position.copy(this.lookBack ? this.tmp : this.pos);
      cam.lookAt(this.look);
    }
    if (this.shake > 0.001) {
      if (!this.calm) {
        // (Strapped in: the cabin is a hand's breadth away, so a knock moves the head far less.)
        const k = this.shake * (seat ? 0.16 : 1);
        cam.position.x += (Math.random() - 0.5) * k;
        cam.position.y += (Math.random() - 0.5) * k;
        cam.position.z += (Math.random() - 0.5) * k;
      }
      this.shake *= Math.exp(-dt * 7);
    }
    if (cam.position.y < this.floor) cam.position.y = this.floor;

    // Widen the field of view with speed for a sense of pace.
    if (seat) {
      const want = (seat.fov ?? 60) + Math.min(Math.abs(speed) / 50, 1) * 5 + this.fovBoost * 0.5;
      cam.fov = this.snapNext ? want : cam.fov + (want - cam.fov) * damp(3, dt);
      cam.updateProjectionMatrix();
      this.snapNext = false;
      return;
    }
    const base = this.mode === 'hood' || this.mode === 'bumper' ? 70 : this.mode === 'cinematic' ? 45 : 62;
    // (Wider makes the car small, as if it ran ahead: the chase view opens less, and only gradually.)
    const chase = this.mode === 'chase' || this.mode === 'far', pace = Math.min(Math.abs(speed) / (chase ? 75 : 50), 1);
    const targetFov = base + pace * (this.mode === 'cinematic' ? 0 : chase ? 8 : 14) + this.fovBoost * (chase ? 0.6 : 1);
    cam.fov = this.snapNext ? targetFov : cam.fov + (targetFov - cam.fov) * damp(3, dt);
    cam.updateProjectionMatrix();
    this.snapNext = false;
  }

  /**
   * The driver's eyes. The view belongs to the car but the neck takes up part of its pitch and roll;
   * the head gives a few centimetres to braking, cornering and bumps, and looks a little into a bend.
   */
  private sit(dt: number, seat: Seat, carPos: THREE.Vector3, carQuat: THREE.Quaternion, heading: number, speed: number) {
    const h = this.head, cam = this.camera, lim = THREE.MathUtils.clamp, gun = seat.kind === 'tank' || seat.kind === 'truck';
    if (this.snapNext) {
      Object.assign(h, { v: speed, yaw: heading, y: carPos.y, vy: 0, ax: 0, az: 0, lift: 0, liftV: 0, turn: 0 });
    } else if (dt > 1e-4) {
      const t = Math.max(dt, 0.004), rate = Math.atan2(Math.sin(heading - h.yaw), Math.cos(heading - h.yaw)) / t, vy = (carPos.y - h.y) / t;
      h.az += (lim((speed - h.v) / t, -14, 14) - h.az) * damp(5, dt);
      h.ax += (lim(rate * speed, -12, 12) - h.ax) * damp(4, dt);
      // Bumps: a soft spring, so a kerb is a nod and suspension chatter is nothing.
      const push = lim((vy - h.vy) / t, -25, 25), step = Math.min(dt, 0.033);
      h.liftV += (-push * 0.05 - h.lift * 160 - h.liftV * 20) * step;
      h.lift = lim(h.lift + h.liftV * step, -0.03, 0.03);
      const into = gun || this.lookBack || speed < 2 ? 0 : lim(rate * 0.3, -0.26, 0.26);
      h.turn += (into - h.turn) * damp(3.2, dt);
      h.v = speed;
      h.yaw = heading;
      h.y = carPos.y;
      h.vy = vy;
    }
    // Neck: part of the way from the car's attitude to level (a bike's rider keeps his head up in a bend).
    this.q1.copy(carQuat);
    const up = 1 - 2 * (carQuat.x * carQuat.x + carQuat.z * carQuat.z);
    if (up > 0.5) this.q1.slerp(this.q2.setFromAxisAngle(this.tmp.set(0, 1, 0), heading), (seat.kind === 'bike' ? 0.5 : 0.25) * Math.min(1, (up - 0.5) * 4));

    const eye = this.eye.copy(this.lookBack ? seat.back : seat.eye);
    if (seat.mount) {
      eye.applyAxisAngle(this.tmp.set(0, 1, 0), seat.mount.rotation.y).add(seat.mount.position);
      eye.y += h.lift;
    } else {
      const k = this.lookBack ? 0.4 : 1;
      eye.x += lim(-h.ax * 0.0035, -0.035, 0.035) * k;
      eye.y += h.lift + lim(h.az * 0.0008, -0.012, 0.012) * k;
      eye.z += lim(-h.az * 0.0045, -0.03, 0.045) * k;
    }
    cam.position.copy(eye).applyQuaternion(carQuat).add(carPos);
    const yaw = h.turn + (gun ? this.aimYaw : 0) + (this.lookBack ? Math.PI : 0), pitch = (this.lookBack ? 0.06 : seat.pitch) + lim(-h.az * 0.0022, -0.012, 0.024);
    // The camera looks down its own −z: half a turn from the car's nose.
    this.q2.setFromAxisAngle(this.tmp.set(0, 1, 0), yaw + Math.PI);
    cam.quaternion.copy(this.q1).multiply(this.q2);
    this.q2.setFromAxisAngle(this.tmp.set(1, 0, 0), -pitch);
    cam.quaternion.multiply(this.q2);
  }
}
