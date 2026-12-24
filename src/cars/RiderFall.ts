import * as THREE from 'three/webgpu';

/** Distance along a ray to the first solid thing, or −1 (SimBridge.raycast). */
export type Ray = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number) => number;

/** One joint: a limb hanging from it, how far it flails in the air, and how it lies once at rest. */
interface Joint { o: THREE.Object3D; flail: number; rest: [number, number]; phase: number }

const DOWN_R = 0.17;

/**
 * The bike's rider coming off in a crash: thrown on with the bike's speed, tumbling with arms and
 * legs loose, sliding to a stop flat on the road. Purely visual (a handful of numbers, not a
 * ragdoll in the physics world); hidden again when the bike is picked up.
 */
export class RiderFall {
  readonly root = new THREE.Group();
  private joints: Joint[] = [];
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private loose = 0;
  private t = 0;
  private axis = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private to = new THREE.Vector3();
  private fwd = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.build();
    this.root.visible = false;
    scene.add(this.root);
  }

  /** Same kit as the seated rider (Rides.ts): black helmet, blue jacket, dark trousers. */
  private build() {
    const mat = (color: number, roughness = 0.85) => new THREE.MeshStandardMaterial({ color, roughness });
    const shirt = mat(0x2d3a4f), pants = mat(0x2a2a30), skin = mat(0x8d5a3b, 0.7), black = mat(0x0d0d0f, 0.5), helmet = mat(0x111111, 0.25);
    const mesh = (parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material) => {
      const o = new THREE.Mesh(g, m);
      o.castShadow = true;
      parent.add(o);
    };
    const limb = (r: number, l: number) => new THREE.CapsuleGeometry(r, l - r, 4, 10).translate(0, -l / 2, 0);
    const joint = (parent: THREE.Object3D, x: number, y: number, z: number, flail: number, rest: [number, number]) => {
      const o = new THREE.Group();
      o.position.set(x, y, z);
      parent.add(o);
      this.joints.push({ o, flail, rest, phase: this.joints.length * 1.9 });
      return o;
    };
    // Origin at the pelvis, spine along +y, facing +z.
    mesh(this.root, new THREE.CapsuleGeometry(0.16, 0.36, 6, 12).scale(1.2, 1, 0.8).translate(0, 0.26, 0), shirt);
    const head = joint(this.root, 0, 0.56, 0, 0.3, [0.15, 0.1]);
    mesh(head, new THREE.CylinderGeometry(0.05, 0.05, 0.14, 8).translate(0, 0.05, 0), skin);
    mesh(head, new THREE.SphereGeometry(0.15, 18, 14).scale(0.92, 1, 1.05).translate(0, 0.19, 0.02), helmet);
    for (const s of [1, -1]) {
      const arm = joint(this.root, s * 0.21, 0.48, 0, 1.3, [0.1, s * 1.1]);
      mesh(arm, limb(0.055, 0.3), shirt);
      const fore = joint(arm, 0, -0.29, 0, 0.7, [-0.5, 0]);
      mesh(fore, limb(0.045, 0.28), shirt);
      mesh(fore, new THREE.SphereGeometry(0.05, 8, 6).translate(0, -0.29, 0), skin);
      const thigh = joint(this.root, s * 0.1, 0, 0, 0.9, [-0.15, s * 0.28]);
      mesh(thigh, limb(0.075, 0.44), pants);
      const shin = joint(thigh, 0, -0.42, 0, 0.8, [s > 0 ? 0.7 : 0.15, 0]);
      mesh(shin, limb(0.06, 0.42), pants);
      mesh(shin, new THREE.BoxGeometry(0.1, 0.09, 0.25).translate(0, -0.42, 0.06), black);
    }
  }

  get active() {
    return this.root.visible;
  }

  /** Off the bike: from the saddle (world), with the speed the bike had, turned as the bike is. */
  launch(seat: THREE.Vector3, bike: THREE.Quaternion, vel: THREE.Vector3) {
    const sp = Math.hypot(vel.x, vel.z);
    this.root.position.copy(seat);
    this.root.quaternion.copy(bike);
    // Over the bars: most of the speed carries on, and up enough to clear a bonnet.
    this.v.set(vel.x * 0.62, 2.4 + Math.min(2, sp * 0.1), vel.z * 0.62);
    this.fwd.set(vel.z, 0, -vel.x).normalize();
    this.w.copy(this.fwd).multiplyScalar(2.5 + Math.min(5, sp * 0.28));
    this.w.y = (Math.random() - 0.5) * 3;
    this.loose = 1;
    this.t = 0;
    this.root.visible = true;
  }

  hide() {
    this.root.visible = false;
  }

  shift(dx: number, dz: number) {
    this.root.position.x += dx;
    this.root.position.z += dz;
  }

  update(dt: number, ray?: Ray) {
    if (!this.root.visible) return;
    const h = Math.min(dt, 0.05), p = this.root.position, v = this.v;
    this.t += h;
    v.y -= 9.81 * h;
    // Walls and cars in the way stop him (he drops down their face).
    const sp = Math.hypot(v.x, v.z);
    if (ray && sp > 0.5) {
      const d = ray(p.x, p.y + 0.1, p.z, v.x / sp, 0, v.z / sp, sp * h + 0.35);
      if (d >= 0) {
        v.x *= -0.15;
        v.z *= -0.15;
        this.w.multiplyScalar(0.4);
      }
    }
    p.addScaledVector(v, h);
    const top = p.y + 0.7;
    const d = ray ? ray(p.x, top, p.z, 0, -1, 0, 12) : -1;
    const ground = d >= 0 ? top - d : -Infinity;
    // Standing on his head or feet he's taller than lying down.
    const spine = this.axis.set(0, 1, 0).applyQuaternion(this.root.quaternion);
    const low = ground + DOWN_R + 0.3 * Math.abs(spine.y);
    if (p.y < low) {
      p.y += (low - p.y) * Math.min(1, h * 25);
      if (p.y < ground + 0.12) p.y = ground + 0.12;
      if (v.y < 0) v.y = v.y < -2 ? -v.y * 0.22 : 0;
      // Cloth and leather on tarmac.
      const k = Math.max(0, 1 - (6.5 * h) / Math.max(sp, 1e-3));
      v.x *= k;
      v.z *= k;
      const slow = Math.hypot(v.x, v.z);
      // Rolls along while there's speed, then flops flat.
      if (slow > 3) {
        this.fwd.set(v.z, 0, -v.x).multiplyScalar(1 / 0.42);
        this.w.lerp(this.fwd, Math.min(1, h * 5));
      } else {
        this.w.multiplyScalar(Math.exp(-7 * h));
        this.to.set(spine.x, 0, spine.z);
        if (this.to.lengthSq() < 0.01) this.to.set(1, 0, 0);
        this.q.setFromUnitVectors(spine, this.to.normalize()).multiply(this.root.quaternion);
        this.root.quaternion.slerp(this.q, Math.min(1, h * 7));
      }
      this.loose += (Math.min(1, slow / 5) - this.loose) * Math.min(1, h * 6);
    }
    const a = this.w.length();
    if (a > 1e-3) this.root.quaternion.premultiply(this.q.setFromAxisAngle(this.axis.copy(this.w).divideScalar(a), a * h)).normalize();
    for (const j of this.joints) {
      const f = this.loose * j.flail;
      j.o.rotation.x = j.rest[0] * (1 - this.loose) + Math.sin(this.t * 9 + j.phase) * f;
      j.o.rotation.z = j.rest[1] * (1 - this.loose * 0.5) + Math.cos(this.t * 7.3 + j.phase) * f * 0.5;
    }
  }
}
