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
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL, powerPreference: 'high-performance' });
  await renderer.init();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2';
  joinUploads(renderer.backend as unknown as Uploads);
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
