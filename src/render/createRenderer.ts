import * as THREE from 'three/webgpu';
import { If } from 'three/tsl';
import { fastDraw } from './fastDraw';
import { REFLECT_LAYER } from './layers';
import type { Picker, Ranged } from './ranged';

export interface RendererBundle {
  renderer: THREE.WebGPURenderer;
  backend: 'WebGPU' | 'WebGL2';
}

/**
 * WebGPU renderer with automatic WebGL2 fallback. Add `?webgl` to the URL to
 * force the fallback path for testing.
 */
export async function createRenderer(canvas: HTMLCanvasElement): Promise<RendererBundle> {
  const forceWebGL = new URLSearchParams(location.search).has('webgl');
  // No multisampling on the canvas: only the finished picture is drawn to it (Post.ts smooths the edges).
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL, powerPreference: 'high-performance' });
  await renderer.init();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2';
  joinUploads(renderer.backend as unknown as Uploads);
  (renderer as unknown as { drawingPipeline: unknown }).drawingPipeline = new CityPipeline();
  drawPieces(renderer.backend as never);
  skipStill(renderer as unknown as { _nodes: Nodes });
  fastDraw(renderer);
  THREE.SpotLight.registerNode(BeamNode as never);
  return { renderer, backend };
}

/**
 * Headlight beams are only worked out where their light falls. three.js runs the whole lighting model
 * for every lamp on every pixel, even at noon with the lamps off.
 */
class BeamNode extends THREE.SpotLightNode {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  setup(builder: any): any {
    const data = this.setupDirect(builder) as unknown as { lightColor: THREE.Node<'vec3'> & { r: THREE.Node<'float'> } };
    const lit = data.lightColor.toVar();
    If((lit as unknown as typeof data.lightColor).r.greaterThan(0.0005), () => {
      builder.lightsNode.setupDirectLight(builder, this, { ...data, lightColor: lit });
    });
  }
}

interface Drawn { object: THREE.Object3D & { still?: boolean; /** Its instances are sent by itself (Streets.ts). */ fed?: boolean; instanceMatrix?: { version: number }; count?: number }; getMonitor(): { renderId: number } }
interface Nodes { needsRefresh(o: Drawn): number; getNodeFrameForRender(o: Drawn): { renderId: number } }

/** Raise it when something every material reads was replaced (a new shadow map): still objects are then prepared afresh. */
export const stillness = { epoch: 0 };

/**
 * Before each draw three.js works out all of the object's shader inputs again if its material has any
 * shader code of its own, as all street materials do (they get wet). The city stands still: for objects
 * marked `still` that is done once, then every 16th time (slow changes, such as lit windows), and in
 * between only what all objects share (camera, lights) is sent.
 */
function skipStill(renderer: { _nodes: Nodes }) {
  const NONE = 0, SHARED = 1, seen = new WeakMap<Drawn, { left: number; epoch: number; made: number }>();
  const nodes = renderer._nodes, full = nodes.needsRefresh;
  let turn = 0;
  nodes.needsRefresh = function (o) {
    const q = o.object;
    if (!q.still) return full.call(this, o);
    // (Moved with its whole map, or an instance of it changed: a lamp post knocked down.)
    const w = q.matrixWorld.elements, made = (q.instanceMatrix && !q.fed ? q.instanceMatrix.version * 4096 + q.count! : 0) + w[12] * 0.37 + w[14] * 0.61;
    let s = seen.get(o);
    if (!s) seen.set(o, (s = { left: 0, epoch: -1, made }));
    if (s.left-- <= 0 || s.epoch !== stillness.epoch || s.made !== made) {
      // The first turn of each is of a different length, so they don't all come round in one frame.
      s.left = s.epoch < 0 ? 1 + (turn++ % 16) : 15;
      s.epoch = stillness.epoch;
      s.made = made;
      return full.call(this, o);
    }
    const m = o.getMonitor(), id = nodes.getNodeFrameForRender(o).renderId;
    if (m.renderId === id) return NONE;
    m.renderId = id;
    return SHARED;
  };
}

interface Uploads {
  updateBinding(b: { updateRanges?: { start: number; count: number }[] }): void;
}

/**
 * three.js sends every changed uniform of an object with a call of its own, three or four per object
 * and over 900 a frame here. The blocks are only a few hundred bytes: one upload from the first
 * change to the last is far cheaper.
 */
function joinUploads(backend: Uploads) {
  const send = backend.updateBinding;
  backend.updateBinding = function (b) {
    const r = b.updateRanges;
    if (r && r.length > 1) {
      let from = Infinity, to = 0;
      for (const { start, count } of r) {
        from = Math.min(from, start);
        to = Math.max(to, start + count);
      }
      r[0].start = from;
      r[0].count = to - from;
      r.length = 1;
    }
    send.call(this, b);
  };
}

/** What three.js keeps in its walk through the scene, as far as CityPipeline uses it. */
interface Walk {
  renderer: THREE.WebGPURenderer;
  _frustum: THREE.Frustum;
  _projScreenMatrix: THREE.Matrix4;
}

type RenderList = Parameters<THREE.StandardDrawingPipeline['project']>[3];

/**
 * How three.js collects what a camera sees, with three shortcuts: groups that choose their own contents
 * (Picker) do so on the way; for the sun's shadow map only what casts one is collected; and an object with a `depth`
 * is sorted by that.
 */
class CityPipeline extends THREE.StandardDrawingPipeline {
  private view: Picker['view'] = 'main';

  project(object: THREE.Object3D, camera: THREE.Camera, order: number, list: RenderList, clip: never) {
    if (!object.visible) return;
    const o = object as THREE.Mesh & Picker & { isMesh?: boolean; isGroup?: boolean; isScene?: boolean; isClippingGroup?: boolean; isBundleGroup?: boolean; depth?: number };
    const seen = (object.layers.mask & camera.layers.mask) !== 0;
    if (o.isMesh && !Array.isArray(o.material)) {
      // (In the shadow pass only what casts one; something hung on the others may.)
      if (seen && (this.view !== 'shadow' || o.castShadow) && !this.isCulled(o, camera) && o.material.visible) {
        const g = o.geometry;
        let z = o.depth;
        if (z === undefined) {
          // The middle of it, as the camera's matrix has it: only for sorting.
          if (g.boundingSphere === null) g.computeBoundingSphere();
          const c = g.boundingSphere!.center, w = o.matrixWorld.elements, p = (this as unknown as Walk)._projScreenMatrix.elements;
          z = p[2] * (w[0] * c.x + w[4] * c.y + w[8] * c.z + w[12]) + p[6] * (w[1] * c.x + w[5] * c.y + w[9] * c.z + w[13]) + p[10] * (w[2] * c.x + w[6] * c.y + w[10] * c.z + w[14]) + p[14];
        }
        super.pushRenderItem(list, o, g, o.material, order, z, null as never, clip);
      }
    } else if (o.isGroup && !o.isClippingGroup && !o.isBundleGroup) {
      if (o.view && o.view !== this.view) return;
      if (o.pick) o.pick((this as unknown as Walk)._frustum);
      if (seen) order = o.renderOrder;
    } else {
      if (o.isScene) {
        const over = (object as THREE.Scene).overrideMaterial as (THREE.Material & { isShadowPassMaterial?: boolean }) | null;
        this.view = over?.isShadowPassMaterial ? 'shadow' : camera.layers.mask & (1 << REFLECT_LAYER) ? 'reflect' : 'main';
      }
      if (this.view === 'shadow' && o.isMesh && !o.castShadow) {
        for (const c of o.children) this.project(c, camera, order, list, clip);
        return;
      }
      super.project(object, camera, order, list, clip);
      return;
    }
    const kids = object.children;
    for (let i = 0; i < kids.length; i++) this.project(kids[i], camera, order, list, clip);
  }

  /** (What comes next may be no scene at all: the full-screen passes.) */
  finishRenderList(list: RenderList) {
    super.finishRenderList(list);
    this.view = 'main';
  }

  pushRenderItem(list: RenderList, object: THREE.Object3D & { depth?: number }, geometry: THREE.BufferGeometry, material: THREE.Material, order: number, z: number, group: never, clip: never) {
    super.pushRenderItem(list, object, geometry, material, order, object.depth ?? z, group, clip);
  }
}

/** The last step of drawing a Ranged mesh: all its pieces in one call (WebGL), or one after another (WebGPU). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function drawPieces(backend: any) {
  const draw = backend._draw;
  if (backend.isWebGPUBackend) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    backend._draw = function (this: any, ro: { object: Ranged }, info: unknown, data: unknown, pipe: unknown, binds: unknown, bufs: unknown, params: { vertexCount: number; firstVertex: number }, ...rest: unknown[]) {
      const o = ro.object;
      if (!o.ranged) return draw.call(this, ro, info, data, pipe, binds, bufs, params, ...rest);
      for (let i = 0; i < o.pieces; i++) {
        params.vertexCount = o.counts[i];
        params.firstVertex = o.starts[i] / 4;
        draw.call(this, ro, info, data, pipe, binds, bufs, params, ...rest);
      }
    };
  } else {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    backend._draw = function (this: any, o: Ranged, buffers: { renderMultiDraw(s: Int32Array, c: Int32Array, n: number): void }, ...rest: unknown[]) {
      if (o.ranged) buffers.renderMultiDraw(o.starts, o.counts, o.pieces);
      else draw.call(this, o, buffers, ...rest);
    };
  }
}
