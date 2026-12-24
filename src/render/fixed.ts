import type * as THREE from 'three/webgpu';

/**
 * For a group whose thousands of parts never move: its matrices are worked out only when something
 * was added to it or its parent moved, instead of on every frame.
 */
export function fixed(g: THREE.Object3D) {
  const walk = g.updateMatrixWorld, add = g.add;
  let kids = 1, x = NaN, y = NaN, z = NaN;
  // (`force` is no guide: the scene passes it down on every frame.)
  g.updateMatrixWorld = function () {
    const e = this.parent!.matrixWorld.elements;
    if (kids === 0 && e[12] === x && e[13] === y && e[14] === z) return;
    kids = 0;
    x = e[12];
    y = e[13];
    z = e[14];
    walk.call(this, true);
  };
  g.add = function (...o) {
    kids++;
    return add.apply(this, o);
  };
}
