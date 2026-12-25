import * as THREE from 'three/webgpu';

/**
 * Shortcuts through what three.js does again for every single draw, though it seldom changes from one
 * frame to the next. They change nothing in the picture: whenever anything they rely on did change,
 * the draw goes the usual way.
 */

/** What three.js keeps for one object drawn with one material in one pass, as far as it is used here. */
interface RenderObject {
  camera: THREE.Camera;
  geometry: THREE.BufferGeometry;
  drawRange: unknown;
  group: unknown;
  version: number;
  sourceMaterialVersion: number;
  onDispose(): void;
  updateClipping(c: unknown): void;
}

/** A render object found once, and what it was found for. */
interface Found {
  ro: RenderObject | null;
  material: THREE.Material;
  context: unknown;
  lights: unknown;
  source: THREE.Material | null;
  pass: unknown;
  geometry: THREE.BufferGeometry;
  /** Counts replaced attributes of the geometry. */
  shape: number;
  mats: unknown;
  cols: unknown;
  /** What every material of the scene depends on (lights, sky light, fog). */
  scene: number;
  receive: boolean;
  node: unknown;
  nodeVersion: number;
  clip: unknown;
}

interface Drawn extends THREE.Mesh {
  found?: Found[];
  instanceMatrix?: unknown;
  instanceColor?: unknown;
}

type Shaped = THREE.BufferGeometry & { shape?: number };

/* eslint-disable @typescript-eslint/no-explicit-any */
export function fastDraw(renderer: any) {
  const objects = renderer._objects, nodes = renderer._nodes, geometries = renderer._geometries, bindings = renderer._bindings;
  const pipelines = renderer._pipelines, backend = renderer.backend, webgl = !backend.isWebGPUBackend;
  if (webgl) fewerLookups(backend);
  fewerUpdates(nodes);

  // A geometry says so itself when one of its attributes is another one.
  const G = THREE.BufferGeometry.prototype as any;
  for (const name of ['setAttribute', 'deleteAttribute']) {
    const was = G[name];
    G[name] = function (this: Shaped, ...a: unknown[]) {
      this.shape = (this.shape ?? 0) + 1;
      return was.apply(this, a);
    };
  }

  let last: RenderObject | null = null;
  const get = objects.get;
  objects.get = function (...a: unknown[]) {
    return (last = get.apply(this, a));
  };

  let calls = -1, inScene: unknown = null, inLights: unknown = null, key = 0;
  const direct = renderer._renderObjectDirect;
  renderer._renderObjectDirect = function (o: Drawn, material: THREE.Material, scene: unknown, camera: THREE.Camera, lights: unknown, group: unknown, clipping: { cacheKey: unknown } | null, pass: unknown) {
    if (this._currentRenderBundle !== null || (camera as { isArrayCamera?: boolean }).isArrayCamera) return direct.call(this, o, material, scene, camera, lights, group, clipping, pass);
    const context = this._currentRenderContext, source = this._currentSourceMaterial as THREE.Material | null, geometry = o.geometry as Shaped, all = this.contextNode;
    let sceneKey = 0;
    if (!(material as { isShadowPassMaterial?: boolean }).isShadowPassMaterial) {
      if (calls !== this.info.calls || inScene !== scene || inLights !== lights) {
        key = nodes.getCacheKey(scene, lights);
        calls = this.info.calls;
        inScene = scene;
        inLights = lights;
      }
      sceneKey = key;
    }
    const clip = clipping ? clipping.cacheKey : null;
    const list = (o.found ??= []);
    let f: Found | undefined;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      if (x.material === material && x.context === context && x.lights === lights && x.source === source && x.pass === pass) {
        f = x;
        break;
      }
    }
    const ro = f?.ro;
    if (
      !ro || f!.geometry !== geometry || f!.shape !== (geometry.shape ?? 0) || f!.mats !== o.instanceMatrix || f!.cols !== o.instanceColor || f!.scene !== sceneKey ||
      f!.receive !== o.receiveShadow || f!.node !== all || f!.nodeVersion !== all.version || f!.clip !== clip ||
      ro.version !== material.version || ro.sourceMaterialVersion !== (source ? source.version : 0)
    ) {
      last = null;
      direct.call(this, o, material, scene, camera, lights, group, clipping, pass);
      // (Drawing it may have rendered something else first: a shadow map, a reflection.)
      const made = last as (RenderObject & { object: unknown; material: unknown; context: unknown }) | null;
      if (made) quickInputs(made);
      if (!made || made.object !== o || made.material !== material || made.context !== context) return;
      if (!f) {
        if (list.length > 11) list.shift();
        list.push((f = {} as Found));
      }
      Object.assign(f, { ro: made, material, context, lights, source, pass, geometry, shape: geometry.shape ?? 0, mats: o.instanceMatrix, cols: o.instanceColor, scene: sceneKey, receive: o.receiveShadow, node: all, nodeVersion: all.version, clip });
      const mine = f, gone = made.onDispose;
      made.onDispose = () => {
        if (mine.ro === made) mine.ro = null;
        gone();
      };
      return;
    }

    // An empty set of instances (chips and sparks waiting for a crash): it was prepared once, and that is enough.
    if (o.count === 0 && (o as { isInstancedMesh?: boolean }).isInstancedMesh) return;
    ro.camera = camera;
    ro.updateClipping(clipping);
    ro.drawRange = geometry.drawRange;
    ro.group = group;
    // (0: as it was, 1: only what all objects share, 2: everything.)
    const refresh = nodes.needsRefresh(ro);
    if (refresh === 2) {
      nodes.updateBefore(ro);
      geometries.updateForRender(ro);
      nodes.updateForRender(ro);
      bindings.updateForRender(ro);
    } else if (refresh === 1) {
      nodes.updateBefore(ro);
      nodes.updateForRender(ro);
      bindings.updateSharedForRender(ro);
    }
    // (With WebGL a pipeline never needs renewing, and one that was drawn with is ready.)
    if (!webgl) {
      pipelines.updateForRender(ro);
      if (!pipelines.isReady(ro)) return;
    }
    backend.draw(ro, this.info);
    if (refresh !== 0) nodes.updateAfter(ro);
  };
}

/** The same graphics calls, with what they need looked up once instead of for each draw. */
function fewerLookups(backend: any) {
  const state = backend.state, gl = backend.gl;

  const keys: string[] = [], bindBase = state.bindBufferBase;
  for (let i = 0; i < 24; i++) keys.push(`${gl.UNIFORM_BUFFER}-${i}`);
  state.bindBufferBase = function (target: number, index: number, buffer: WebGLBuffer) {
    if (target !== gl.UNIFORM_BUFFER || index >= keys.length) return bindBase.call(this, target, index, buffer);
    const bound = this.currentBoundBufferBases;
    if (bound[keys[index]] === buffer) return false;
    gl.bindBufferBase(target, index, buffer);
    bound[keys[index]] = buffer;
    return true;
  };

  // The buffers and textures of an object, in the order they are bound.
  interface Slots { buffers: { bufferGPU: WebGLBuffer }[]; textures: { glTextureType: number; textureGPU: WebGLTexture }[] }
  const slots = new WeakMap<object, Slots>();
  backend._bindUniforms = function (groups: { bindings: any[] }[]) {
    let s = slots.get(groups);
    if (!s) {
      s = { buffers: [], textures: [] };
      for (const g of groups)
        for (const b of g.bindings) {
          if (b.isUniformsGroup || b.isUniformBuffer) s.buffers.push(this.get(b));
          else if (b.isSampledTexture) s.textures.push(this.get(b));
        }
      slots.set(groups, s);
    }
    const { buffers, textures } = s;
    for (let i = 0; i < buffers.length; i++) state.bindBufferBase(gl.UNIFORM_BUFFER, i, buffers[i].bufferGPU);
    for (let i = 0; i < textures.length; i++) state.bindTexture(textures[i].glTextureType, textures[i].textureGPU, gl.TEXTURE0 + i);
  };

  // Nothing is blended: how each picture would be is beside the point.
  const blend = state.setMRTBlending;
  state.setMRTBlending = function (...a: unknown[]) {
    if (this.currentBlendingEnabled) blend.apply(this, a);
  };
}

/**
 * Shader inputs shared by many objects (camera, lights) are worked out once per pass. three.js finds out
 * that they were through two or three lookups for each input of each object; here the input itself says so.
 */
function fewerUpdates(nodes: any) {
  const frame = nodes.nodeFrame, slow = frame.updateNode;
  frame.updateNode = function (n: any) {
    const type = n.updateType;
    if (type !== 'render' && type !== 'frame') return slow.call(this, n);
    if (n.updateReference(this) !== n) return slow.call(this, n);
    const id = type === 'render' ? this.renderId : this.frameId;
    if (n.doneIn !== id && n.update(this) !== false) n.doneIn = id;
  };

  // Of a shader's inputs, those shared by all objects are gone through once per pass.
  interface Shader { updateNodes: any[]; own?: any[]; shared?: any[]; pass?: number; updateBeforeNodes: any[]; before?: number }
  let pass = 0, renderId = -1, frameId = -1;
  // (Coming back from a pass within this one counts as a new pass: the camera's values were the other's.)
  const turn = () => {
    if (frame.renderId === renderId && frame.frameId === frameId) return;
    pass++;
    renderId = frame.renderId;
    frameId = frame.frameId;
  };
  nodes.updateBefore = function (ro: any) {
    const s: Shader = ro.getNodeBuilderState(), l = s.updateBeforeNodes;
    if (!l.length) return;
    turn();
    if (s.before === pass) return;
    let own = false;
    for (const n of l) {
      if (n.updateBeforeType === 'object') own = true;
      this.getNodeFrameForRender(ro).updateBeforeNode(n);
    }
    // (Drawing the shadow map in there was a pass of its own.)
    turn();
    if (!own) s.before = pass;
  };
  nodes.updateForRender = function (ro: any) {
    const f = this.getNodeFrameForRender(ro), s: Shader = ro.getNodeBuilderState();
    turn();
    if (!s.own) {
      const alike = (n: any) => (n.updateType === 'render' || n.updateType === 'frame') && n.updateReference === THREE.Node.prototype.updateReference;
      s.shared = s.updateNodes.filter(alike);
      s.own = s.updateNodes.filter((n) => !alike(n));
    }
    if (s.pass !== pass) {
      s.pass = pass;
      for (const n of s.shared!) f.updateNode(n);
    }
    for (const n of s.own) f.updateNode(n);
  };

  // Whether a block of inputs is out of date, kept on the block.
  nodes.updateGroup = function (b: any) {
    const g = b.groupNode;
    if (g.updateType === 'object') return true;
    if (b.seen === g.version) return false;
    b.seen = g.version;
    return true;
  };
}

let quick = false;
/** Fills a block of shader inputs from a list made once, rather than asking every input for its type, place and buffer. */
function quickInputs(ro: any) {
  if (quick) return;
  for (const g of ro.getBindings())
    for (const b of g.bindings) {
      if (!b.isUniformsGroup) continue;
      let P = Object.getPrototypeOf(b);
      while (P && !Object.prototype.hasOwnProperty.call(P, 'updateByType')) P = Object.getPrototypeOf(P);
      if (!P) return;
      quick = true;
      P.update = update;
      return;
    }
}

const NUMBER = 0, VEC2 = 1, VEC3 = 2, VEC4 = 3, COLOR = 4, MAT3 = 5, MAT4 = 6, OTHER = 7;
const SIZE = [1, 2, 3, 4, 3, 11, 16];
interface Input { kind: number; at: number; node: { value: any }; u: any }
interface Block { inputs: Input[]; last: Float64Array; out: Float32Array; range: { start: number; count: number } }

function kindOf(u: any) {
  const t: string = u.getType();
  if (!u.nodeUniform || /^(u?int|[iu]vec|bool|bvec)/.test(t)) return OTHER;
  if (u.isNumberUniform) return NUMBER;
  if (u.isVector2Uniform) return VEC2;
  if (u.isVector3Uniform) return VEC3;
  if (u.isVector4Uniform) return VEC4;
  if (u.isColorUniform) return COLOR;
  if (u.isMatrix3Uniform) return MAT3;
  return u.isMatrix4Uniform ? MAT4 : OTHER;
}

function update(this: any) {
  const out = this.buffer as Float32Array;
  let k: Block | undefined = this.block;
  if (!k || k.out !== out || k.inputs.length !== this.uniforms.length) {
    k = this.block = {
      inputs: this.uniforms.map((u: any) => ({ kind: kindOf(u), at: u.offset, node: u.nodeUniform, u })),
      last: new Float64Array(out.length).fill(NaN),
      out,
      range: { start: 0, count: 0 },
    } as Block;
  }
  const { inputs, last, range } = k;
  let from = 1e9, to = 0, other = false;
  for (let i = 0; i < inputs.length; i++) {
    const { kind, at, node, u } = inputs[i];
    let changed = false;
    if (kind === OTHER) {
      if (this.updateByType(u) === true) other = true;
      continue;
    }
    const v = node.value;
    switch (kind) {
      case NUMBER:
        if (last[at] !== v) {
          last[at] = out[at] = v;
          changed = true;
        }
        break;
      case VEC2:
      case VEC3:
      case VEC4:
        if (last[at] !== v.x || last[at + 1] !== v.y) {
          last[at] = out[at] = v.x;
          last[at + 1] = out[at + 1] = v.y;
          changed = true;
        }
        if (kind !== VEC2 && last[at + 2] !== v.z) {
          last[at + 2] = out[at + 2] = v.z;
          changed = true;
        }
        if (kind === VEC4 && last[at + 3] !== v.w) {
          last[at + 3] = out[at + 3] = v.w;
          changed = true;
        }
        break;
      case COLOR:
        if (last[at] !== v.r || last[at + 1] !== v.g || last[at + 2] !== v.b) {
          last[at] = out[at] = v.r;
          last[at + 1] = out[at + 1] = v.g;
          last[at + 2] = out[at + 2] = v.b;
          changed = true;
        }
        break;
      case MAT3: {
        // (Three columns, each padded to four numbers.)
        const e = v.elements;
        for (let j = 0, o = at; j < 9; j++, o += j % 3 ? 1 : 2) {
          if (last[o] !== e[j]) {
            last[o] = out[o] = e[j];
            changed = true;
          }
        }
        break;
      }
      case MAT4: {
        const e = v.elements;
        for (let j = 0; j < 16; j++) {
          if (last[at + j] !== e[j]) {
            last[at + j] = out[at + j] = e[j];
            changed = true;
          }
        }
        break;
      }
    }
    if (changed) {
      if (at < from) from = at;
      if (at + SIZE[kind] > to) to = at + SIZE[kind];
    }
  }
  if (to > 0) {
    range.start = from;
    range.count = to - from;
    this.updateRanges.push(range);
  }
  return to > 0 || other;
}
