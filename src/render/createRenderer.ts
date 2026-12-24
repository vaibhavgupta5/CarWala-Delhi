import * as THREE from 'three/webgpu';
import { If } from 'three/tsl';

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
  skipStill(renderer as unknown as { _nodes: Nodes });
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

interface Drawn { object: THREE.Object3D & { still?: boolean; instanceMatrix?: { version: number }; count?: number }; getMonitor(): { renderId: number } }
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
    const w = q.matrixWorld.elements, made = (q.instanceMatrix ? q.instanceMatrix.version * 4096 + q.count! : 0) + w[12] * 0.37 + w[14] * 0.61;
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
