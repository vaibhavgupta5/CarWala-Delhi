import * as THREE from 'three/webgpu';

/**
 * Frees a group taken out of the scene for good. three.js keeps a draw record (with its shader inputs) for
 * every mesh it has ever drawn, and drops it only on the mesh's own 'dispose' event, which plain meshes
 * never send by themselves: without this, each street driven past stayed in memory.
 *
 * The records go a moment later than the shapes: whatever replaces the group has been drawn by then, so a
 * shader both use is never thrown away and built again (a visible hitch).
 */
export function retire(root: THREE.Object3D, keepShapes = false) {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    meshes.push(o);
    if (!keepShapes && !(o instanceof THREE.InstancedMesh)) o.geometry.dispose();
  });
  setTimeout(() => {
    for (const m of meshes) {
      // (Back in use after all: a body put on again.)
      let top: THREE.Object3D = m;
      while (top.parent) top = top.parent;
      if ((top as THREE.Scene).isScene) continue;
      if (m instanceof THREE.InstancedMesh) m.dispose();
      else m.dispatchEvent({ type: 'dispose' } as never);
    }
  }, 2500);
}
