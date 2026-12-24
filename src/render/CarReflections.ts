import * as THREE from 'three/webgpu';
import { setCarEnvironment } from '../cars/CarModel';
import { REFLECT_LAYER } from './layers';

/**
 * A reflection probe that follows the player's car: a small cube map of the
 * street around it, rendered one face every third frame (one extra
 * low-resolution view), then prefiltered for rough paint
 * and glass. The car's paint, glass, chrome and rims reflect the actual
 * buildings, shop signs and sky instead of only the sky.
 */
export class CarReflections {
  private rt: THREE.CubeRenderTarget;
  private cube: THREE.CubeCamera;
  private face = 0;
  private on = false;
  private tick = 0;
  /** Frames between faces: 3, more on a machine that is behind. */
  every = 3;

  constructor(private renderer: THREE.WebGPURenderer, private scene: THREE.Scene, size = 128) {
    this.rt = new THREE.CubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.rt.texture.minFilter = THREE.LinearFilter;
    // Far enough to include the sky dome (radius 700 around the camera).
    this.cube = new THREE.CubeCamera(0.4, 760, this.rt);
    // Sees the city through its merged stand-ins (the detailed tiles are hidden while it renders).
    for (const c of this.cube.children) c.layers.enable(REFLECT_LAYER);
  }

  set enabled(v: boolean) {
    if (v === this.on) return;
    this.on = v;
    this.face = 0;
    setCarEnvironment(v ? this.rt.texture : null);
  }

  get enabled() {
    return this.on;
  }

  /** Renders the next face from `pos`, with `hide` (the car itself) left out. */
  update(pos: THREE.Vector3, hide: THREE.Object3D[], sun: THREE.DirectionalLight) {
    if (!this.on) return;
    // One face every few frames: a full refresh about three times a second at 60 fps,
    // which is plenty for a 128 px probe and keeps its extra scene pass rare.
    if (++this.tick % this.every) return;
    const r = this.renderer;
    const cube = this.cube;
    if (cube.coordinateSystem !== r.coordinateSystem) {
      cube.coordinateSystem = r.coordinateSystem;
      cube.updateCoordinateSystem();
    }
    cube.position.set(pos.x, pos.y + 0.7, pos.z);
    cube.updateMatrixWorld(true);
    const was = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    // The sun's shadow map is already up to date for this frame.
    const shadowAuto = sun.shadow.autoUpdate;
    sun.shadow.autoUpdate = false;
    const prevRT = r.getRenderTarget();
    const prevFace = r.getActiveCubeFace();
    const prevMip = r.getActiveMipmapLevel();
    r.setRenderTarget(this.rt, this.face, 0);
    r.render(this.scene, cube.children[this.face] as THREE.Camera);
    r.setRenderTarget(prevRT, prevFace, prevMip);
    sun.shadow.autoUpdate = shadowAuto;
    hide.forEach((o, i) => (o.visible = was[i]));
    this.face = (this.face + 1) % 6;
    // A full cube: refresh the prefiltered (blurred-by-roughness) version.
    if (this.face === 0) this.rt.texture.needsPMREMUpdate = true;
  }
}
