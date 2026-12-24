import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { isReflective, type BuiltCar } from './CarModel';
import { SHADOW_LAYER } from '../render/layers';

/**
 * Collapses a built car's many small meshes into as few draw calls as possible.
 *
 * The models are assembled from dozens of parts (lamp lenses, grille bars, lug nuts, the
 * driver's limbs), each its own mesh, so a car would cost 150+ draw calls before its shadow.
 * Only the wheels move inside a car (the whole root leans for bikes), and lamps, paint and
 * glass are driven through shared materials, so:
 *
 * - each wheel's parts are merged per material, then the wheels' identical parts become one
 *   InstancedMesh per side that copies the live wheel transforms just before it is drawn;
 * - everything else is baked into the root's space and merged per material (multi-material
 *   meshes are split into their material groups first);
 * - the shadow comes from one merged shell that only shadow cameras see.
 *
 * Meshes that dent and the underglow are left alone.
 */
export function compactCar(car: BuiltCar): BuiltCar {
  // A bike's rider stays a group of its own: he comes off in a crash.
  const seat = car.rider?.parent;
  car.rider?.removeFromParent();
  const keep = new Set<THREE.Object3D>([...car.dentable, ...(car.glow ? [car.glow] : [])]);
  // Small parts (brake discs, calipers, lug nuts, lamp bezels) throw shadows nobody sees under the
  // body and tyres.
  car.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.castShadow) return;
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    if (m.geometry.boundingSphere!.radius < 0.24) m.castShadow = false;
  });
  for (let i = 0; i < car.pivots.length; i++) {
    mergeInPlace(car.spinners[i], keep);
    mergeInPlace(car.pivots[i], keep);
  }
  instanceWheels(car, keep);
  shadowShell(car);
  flattenStatic(car, keep);
  if (car.rider && seat) {
    mergeInPlace(car.rider, keep);
    seat.add(car.rider);
  }
  return car;
}

const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);

/** Reverses triangle winding (a baked mirror turns geometry inside out). */
function flipWinding(g: THREE.BufferGeometry) {
  if (g.index) {
    const ix = g.index.array;
    for (let i = 0; i + 2 < ix.length; i += 3) {
      const t = ix[i + 1];
      ix[i + 1] = ix[i + 2];
      ix[i + 2] = t;
    }
    return;
  }
  for (const a of Object.values(g.attributes)) {
    const arr = a.array, n = a.itemSize;
    for (let v = 0; v + 2 < a.count; v += 3)
      for (let c = 0; c < n; c++) {
        const t = arr[(v + 1) * n + c];
        arr[(v + 1) * n + c] = arr[(v + 2) * n + c];
        arr[(v + 2) * n + c] = t;
      }
  }
}

/** A copy of `src` transformed by `m`, inside-out fixed, groups cleared. */
function baked(src: THREE.BufferGeometry, m: THREE.Matrix4) {
  const g = src.clone().applyMatrix4(m);
  if (m.determinant() < 0) flipWinding(g);
  g.clearGroups();
  return g;
}

/** Merges geometries that may mix indexed and non-indexed. */
function mergeAll(geos: THREE.BufferGeometry[]) {
  const indexed = geos.every((g) => g.index);
  return mergeGeometries(indexed ? geos : geos.map((g) => (g.index ? g.toNonIndexed() : g)));
}

function attrKey(g: THREE.BufferGeometry) {
  return Object.keys(g.attributes).sort().join(',');
}

function copyFlags(to: THREE.Mesh, from: THREE.Mesh) {
  to.castShadow = from.castShadow;
  to.receiveShadow = from.receiveShadow;
  to.renderOrder = from.renderOrder;
  to.frustumCulled = from.frustumCulled;
}

/** Merges a group's direct mesh children that share a material (and flags) into one mesh. */
function mergeInPlace(parent: THREE.Object3D, keep: Set<THREE.Object3D>) {
  const buckets = new Map<string, THREE.Mesh[]>();
  for (const c of parent.children) {
    const m = c as THREE.Mesh;
    if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || keep.has(m) || m.children.length || !m.visible) continue;
    if (Array.isArray(m.material) || m.geometry.morphAttributes.position) continue;
    const key = [m.material.uuid, m.castShadow, m.receiveShadow, m.renderOrder, m.frustumCulled, attrKey(m.geometry)].join('|');
    let l = buckets.get(key);
    if (!l) buckets.set(key, (l = []));
    l.push(m);
  }
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const merged = mergeAll(
      list.map((m) => {
        m.updateMatrix();
        return baked(m.geometry, m.matrix);
      }),
    );
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, list[0].material);
    copyFlags(mesh, list[0]);
    for (const m of list) parent.remove(m);
    parent.add(mesh);
  }
}

/**
 * The wheels repeat the same parts. Across the four spinners (and the four pivots, for the
 * calipers), meshes with the same material and geometry become one InstancedMesh. Mirrored
 * right-hand parts get a pre-mirrored copy of the geometry, since a mirrored instance would
 * be drawn inside out, so a part is usually two draws (left, right) instead of four.
 */
function instanceWheels(car: BuiltCar, keep: Set<THREE.Object3D>) {
  const host = car.pivots[0]?.parent;
  if (car.pivots.length < 2 || !host || car.pivots.some((p) => p.parent !== host)) return;
  const mirrored = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  for (const containers of [car.spinners, car.pivots]) {
    interface Item { mesh: THREE.Mesh; box: THREE.Object3D; geo: THREE.BufferGeometry; local: THREE.Matrix4 }
    const items: Item[] = [];
    containers.forEach((box) => {
      for (const c of box.children) {
        const m = c as THREE.Mesh;
        if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || keep.has(m) || m.children.length || Array.isArray(m.material)) continue;
        m.updateMatrix();
        let geo = m.geometry, local = m.matrix.clone();
        if (local.determinant() < 0) {
          let mg = mirrored.get(geo);
          if (!mg) mirrored.set(geo, (mg = baked(geo, MIRROR)));
          geo = mg;
          local = local.multiply(MIRROR);
        }
        items.push({ mesh: m, box, geo, local });
      }
    });
    const used = new Set<Item>();
    for (const a of items) {
      if (used.has(a)) continue;
      const set = items.filter(
        (b) => !used.has(b) && b.mesh.material === a.mesh.material && b.mesh.castShadow === a.mesh.castShadow && sameGeometry(b.geo, a.geo),
      );
      if (set.length < 2) continue;
      for (const s of set) used.add(s);
      const n = set.length;
      const im = new THREE.InstancedMesh(a.geo, a.mesh.material, n);
      copyFlags(im, a.mesh);
      im.frustumCulled = false;
      const inv = new THREE.Matrix4(), w = new THREE.Matrix4();
      let stamp = -1;
      im.onBeforeRender = (renderer) => {
        // Once per frame (it is drawn in the shadow, reflection and main passes).
        const f = (renderer as unknown as THREE.WebGPURenderer).info.frame;
        if (f === stamp) return;
        stamp = f;
        inv.copy(host.matrixWorld).invert();
        for (let i = 0; i < n; i++) im.setMatrixAt(i, w.multiplyMatrices(inv, set[i].box.matrixWorld).multiply(set[i].local));
        im.instanceMatrix.needsUpdate = true;
      };
      host.updateMatrixWorld(true);
      inv.copy(host.matrixWorld).invert();
      for (let i = 0; i < n; i++) {
        set[i].box.remove(set[i].mesh);
        im.setMatrixAt(i, w.multiplyMatrices(inv, set[i].box.matrixWorld).multiply(set[i].local));
      }
      host.add(im);
    }
  }
}

function sameGeometry(a: THREE.BufferGeometry, b: THREE.BufferGeometry) {
  if (a === b) return true;
  const ka = Object.keys(a.attributes), kb = Object.keys(b.attributes);
  if (ka.length !== kb.length || !!a.index !== !!b.index || a.groups.length > 1 || b.groups.length > 1) return false;
  if (a.index && !sameArray(a.index.array, b.index!.array)) return false;
  for (const k of ka) {
    const x = a.attributes[k], y = b.attributes[k];
    if (!y || x.itemSize !== y.itemSize || x.count !== y.count || !sameArray(x.array, y.array)) return false;
  }
  return true;
}

function sameArray(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-6) return false;
  return true;
}

function wheelParts(car: BuiltCar) {
  const moving = new Set<THREE.Object3D>();
  for (const p of car.pivots) p.traverse((o) => moving.add(o));
  return moving;
}

/** An untextured, opaque, unlit-by-probe MeshStandardMaterial that differs from others only in colour. */
function plain(mat: THREE.Material): mat is THREE.MeshStandardMaterial {
  const m = mat as THREE.MeshStandardMaterial;
  return (
    m.type === 'MeshStandardMaterial' && !m.transparent && m.opacity === 1 && !m.vertexColors && !m.alphaTest && !m.wireframe && !m.polygonOffset &&
    m.depthWrite && m.colorWrite && !m.emissive.getHex() && !isReflective(m) && !textured(m) && !m.envMap
  );
}

const flats = new Map<string, THREE.MeshStandardMaterial>();

/**
 * One shared vertex-coloured material per finish (roughness and metalness to the nearest 0.1)
 * and side: a seat, a dashboard and a door card differ only in colour.
 */
function flatMaterial(m: THREE.MeshStandardMaterial) {
  const r = Math.round(m.roughness * 10) / 10, mt = Math.round(m.metalness * 10) / 10;
  const key = [r, mt, m.side, m.flatShading].join('|');
  let f = flats.get(key);
  if (!f) {
    f = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: r, metalness: mt, side: m.side, flatShading: m.flatShading });
    flats.set(key, f);
  }
  return f;
}

/** Whether a material samples any texture (node materials are assumed to). */
function textured(mat: THREE.Material) {
  if ((mat as { isNodeMaterial?: boolean }).isNodeMaterial) return true;
  for (const v of Object.values(mat)) if ((v as THREE.Texture | null)?.isTexture) return true;
  return false;
}

function shown(o: THREE.Object3D, root: THREE.Object3D) {
  for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) if (!p.visible) return false;
  return true;
}

/**
 * Everything that casts a shadow and doesn't move inside the car (all but the wheels) merged
 * into one mesh that only shadow cameras see (SHADOW_LAYER): one shadow draw instead of a dozen.
 */
function shadowShell(car: BuiltCar) {
  const root = car.root;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const moving = wheelParts(car);
  const list: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.castShadow || moving.has(m) || (m as THREE.InstancedMesh).isInstancedMesh || m === car.glow) return;
    if (m.geometry.morphAttributes.position || !shown(m, root)) return;
    list.push(m);
  });
  if (list.length < 2) return;
  const geos = list.map((m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', m.geometry.attributes.position.clone());
    if (m.geometry.index) g.setIndex(m.geometry.index.clone());
    return baked(g, new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
  });
  const merged = mergeAll(geos);
  if (!merged) return;
  const shell = new THREE.Mesh(merged, new THREE.MeshBasicMaterial());
  shell.layers.set(SHADOW_LAYER);
  shell.castShadow = true;
  shell.receiveShadow = false;
  shell.name = 'shadow-shell';
  for (const m of list) m.castShadow = false;
  root.add(shell);
}

/**
 * Bakes every static mesh into the root's space and merges per material across groups: lamp
 * clusters, grille, mirrors, interior and trim end up one draw per material. Multi-material
 * meshes (other than those that dent) are split into their groups to join those buckets.
 */
function flattenStatic(car: BuiltCar, keep: Set<THREE.Object3D>) {
  const root = car.root;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const moving = wheelParts(car);
  interface Piece { geo: THREE.BufferGeometry; mat: THREE.Material; from: THREE.Mesh }
  const buckets = new Map<string, Piece[]>();
  const sources = new Set<THREE.Mesh>();
  // Materials the car drives at runtime (paint colour, lamp glow) keep their own draw.
  const live = new Set<THREE.Material | undefined>([car.paint, car.headLamp, car.tailLamp, car.stopLamp, car.reverseLamp, car.indL, car.indR]);
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, from: THREE.Mesh) => {
    if (!geo.attributes.position.count) return;
    // Plain-coloured parts (interior, trim, grille, rubber) share one vertex-coloured material.
    if (plain(mat) && !live.has(mat)) {
      const sm = mat as THREE.MeshStandardMaterial, c = sm.color;
      const n = geo.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      mat = flatMaterial(sm);
    }
    // Texture coordinates a material never reads would keep otherwise identical parts apart.
    if (!textured(mat)) for (const k of Object.keys(geo.attributes)) if (k.startsWith('uv')) geo.deleteAttribute(k);
    const key = [mat.uuid, from.castShadow, from.receiveShadow, from.renderOrder, from.frustumCulled, attrKey(geo)].join('|');
    let l = buckets.get(key);
    if (!l) buckets.set(key, (l = []));
    l.push({ geo, mat, from });
  };
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || moving.has(m) || (m as THREE.InstancedMesh).isInstancedMesh || keep.has(m) || m.children.length) return;
    if (m.geometry.morphAttributes.position || !m.layers.isEnabled(0) || !shown(m, root)) return;
    const toRoot = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
    if (!Array.isArray(m.material)) {
      put(baked(m.geometry, toRoot), m.material, m);
      sources.add(m);
      return;
    }
    // Split by material group: non-indexed first, so a group is a plain vertex range.
    const flat = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    const groups = m.geometry.groups.length ? m.geometry.groups : [{ start: 0, count: flat.attributes.position.count, materialIndex: 0 }];
    for (const gr of groups) {
      const mat = m.material[gr.materialIndex ?? 0];
      if (!mat) continue;
      const part = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(flat.attributes)) {
        const n = a.itemSize;
        const arr = (a.array as Float32Array).slice(gr.start * n, (gr.start + gr.count) * n);
        part.setAttribute(name, new THREE.BufferAttribute(arr, n, a.normalized));
      }
      put(baked(part, toRoot), mat, m);
    }
    sources.add(m);
  });
  // Only rebuild what actually gets fewer: a single-piece bucket from a plain mesh stays as it was.
  const keepAsIs = new Set<THREE.Mesh>();
  for (const list of buckets.values()) if (list.length === 1 && !Array.isArray(list[0].from.material)) keepAsIs.add(list[0].from);
  for (const list of buckets.values()) {
    if (list.length === 1 && keepAsIs.has(list[0].from)) {
      if (list[0].from.userData.crew) list[0].from.userData.tail = Infinity;
      continue;
    }
    // The driver's parts go last, so the view from the driver's seat can stop short of them.
    const own = list.filter((p) => p.from.userData.crew);
    if (own.length) list.splice(0, list.length, ...list.filter((p) => !p.from.userData.crew), ...own);
    const merged = mergeAll(list.map((p) => p.geo));
    if (merged && !merged.attributes.position.count) continue;
    // If the pieces won't merge (mismatched attribute formats), add them one by one: nothing is lost.
    for (const [geo, from, mat] of merged ? ([[merged, list[0].from, list[0].mat]] as const) : list.map((p) => [p.geo, p.from, p.mat] as const)) {
      const mesh = new THREE.Mesh(geo, mat);
      copyFlags(mesh, from);
      if (own.length) mesh.userData.tail = merged ? own.reduce((a, p) => a + (p.geo.index ?? p.geo.attributes.position).count, 0) : from.userData.crew ? Infinity : 0;
      root.add(mesh);
    }
  }
  for (const m of sources) if (!keepAsIs.has(m)) m.removeFromParent();
}
