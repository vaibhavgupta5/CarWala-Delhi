import * as THREE from 'three/webgpu';

/**
 * Something that chooses for itself what of it a camera sees, just before three.js walks its children
 * (see CityPipeline in createRenderer.ts).
 */
export interface Picker {
  /** The only kind of camera it is for: the picture, the sun's shadows or the reflection probe. */
  view?: 'main' | 'shadow' | 'reflect';
  pick?(frustum: THREE.Frustum): void;
}

/**
 * A mesh that draws several pieces of its (large, shared) index buffer in one go. Its shader is a plain
 * mesh's; only the last step, the draw itself, differs (see createRenderer.ts).
 */
export class Ranged extends THREE.Mesh {
  readonly ranged = true;
  /** Nothing about it changes but the pieces (see skipStill in createRenderer.ts). */
  readonly still = true;
  /** Where it comes in the drawing order, 0 near to 1 far. */
  depth = 0.9999;
  /** Byte offsets into the index buffer, and index counts. */
  starts = new Int32Array(32);
  counts = new Int32Array(32);
  pieces = 0;

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material) {
    super(geo, mat);
    this.matrixAutoUpdate = false;
    this.frustumCulled = false;
    this.visible = false;
  }

  wipe() {
    this.pieces = 0;
  }

  put(first: number, count: number) {
    if (!count) return;
    if (this.pieces === this.starts.length) {
      const grow = (a: Int32Array) => {
        const b = new Int32Array(a.length * 2);
        b.set(a);
        return b;
      };
      this.starts = grow(this.starts);
      this.counts = grow(this.counts);
    }
    this.starts[this.pieces] = first * 4;
    this.counts[this.pieces++] = count;
  }

  close() {
    this.visible = this.pieces > 0;
  }

  reverse() {
    this.starts.subarray(0, this.pieces).reverse();
    this.counts.subarray(0, this.pieces).reverse();
  }
}

interface Inside {
  _attributes: { update(a: THREE.BufferAttribute, type: number): void };
  backend: {
    gl?: WebGL2RenderingContext;
    device?: { queue: { writeBuffer(b: unknown, at: number, data: ArrayBuffer, from: number, size: number): void } };
    get(a: THREE.BufferAttribute): { bufferGPU?: WebGLBuffer; buffer?: unknown };
  };
}

/** Makes an attribute's buffer on the graphics chip now, and (unless `keep`) lets go of its copy in memory. */
export function warmBuffer(renderer: THREE.WebGPURenderer, a: THREE.BufferAttribute, index = false, keep = false) {
  (renderer as unknown as Inside)._attributes.update(a, index ? 2 : 1);
  if (!keep) a.array = new (a.array.constructor as Uint8ArrayConstructor)(0);
}

/** Writes `data` (its first `n` numbers) into an attribute's buffer on the graphics chip, from number `at` on. */
export function upload(renderer: THREE.WebGPURenderer, a: THREE.BufferAttribute, at: number, data: Float32Array | Int8Array | Uint8Array | Uint32Array, n = data.length) {
  if (!n) return;
  const { backend } = renderer as unknown as Inside, d = backend.get(a), gl = backend.gl;
  if (gl) {
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, d.bufferGPU!);
    gl.bufferSubData(gl.COPY_WRITE_BUFFER, at * data.BYTES_PER_ELEMENT, data, 0, n);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
  } else backend.device!.queue.writeBuffer(d.buffer, at * data.BYTES_PER_ELEMENT, data.buffer as ArrayBuffer, data.byteOffset, n * data.BYTES_PER_ELEMENT);
}
