import * as THREE from 'three/webgpu';

/** What decides an object's shader: its material and the kinds of data its geometry carries. */
function shaderKey(o: THREE.Mesh) {
  const im = o as THREE.InstancedMesh;
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  return `${o.type}|${mats.map((m) => m.uuid).join()}|${Object.keys(o.geometry?.attributes ?? {}).sort().join()}|${im.isInstancedMesh ? 1 : 0}${im.instanceColor ? 1 : 0}${o.castShadow ? 1 : 0}${o.receiveShadow ? 1 : 0}`;
}

/** One object of every kind under `roots` (one in sight for choice), for wake. */
export function kindsIn(roots: THREE.Object3D[]): THREE.Mesh[] {
  const pick = new Map<string, { o: THREE.Mesh; shown: boolean }>();
  for (const root of roots) root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.material || !(m.isMesh || (o as unknown as THREE.Sprite).isSprite || (o as unknown as THREE.Line).isLine || (o as unknown as THREE.Points).isPoints)) return;
    let shown = true;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) shown = false;
    const k = shaderKey(m), had = pick.get(k);
    if (!had || (shown && !had.shown)) pick.set(k, { o: m, shown });
  });
  return [...pick.values()].map((p) => p.o);
}

/**
 * Shows these objects, hidden or behind the camera, so that drawing the scene builds the shaders the
 * drive will need: rain, gangs, gunfire, broken street furniture. Built on first sight instead, each
 * froze the picture for 50 to 800 ms. Returns the function that puts everything back.
 */
export function wake(objects: THREE.Object3D[]): () => void {
  const undo: (() => void)[] = [];
  // A hidden light must stay hidden: one more light means different shaders for everything.
  const lit = (root: THREE.Object3D) => {
    let has = false;
    root.traverse((o) => { if ((o as THREE.Light).isLight) has = true; });
    return has;
  };
  for (const o of objects) {
    if (o.frustumCulled) {
      o.frustumCulled = false;
      undo.push(() => (o.frustumCulled = true));
    }
    const up: THREE.Object3D[] = [];
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) up.push(p);
    if (up.some(lit)) continue;
    for (const p of up) {
      p.visible = true;
      undo.push(() => (p.visible = false));
    }
  }
  return () => undo.reverse().forEach((f) => f());
}
