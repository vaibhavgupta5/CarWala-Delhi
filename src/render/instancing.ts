import type * as THREE from 'three/webgpu';

/**
 * Marks the first `n` instances of an instanced mesh for upload (default: its
 * count). Setting `needsUpdate` alone re-sends the whole buffer, which for the
 * crowd and traffic is every slot of every part every frame.
 */
export function flushInstances(im: THREE.InstancedMesh, n = im.count, colors = true) {
  if (n <= 0) return;
  const m = im.instanceMatrix;
  m.clearUpdateRanges();
  m.addUpdateRange(0, n * 16);
  m.needsUpdate = true;
  const c = im.instanceColor;
  if (colors && c) {
    c.clearUpdateRanges();
    c.addUpdateRange(0, n * 3);
    c.needsUpdate = true;
  }
}
