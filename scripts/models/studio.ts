/**
 * The page behind scripts/models/export.ts: builds a model from the game's code, writes it as .glb, reads
 * the file back to check it, and takes its picture from that same file.
 */
import * as THREE from 'three/webgpu';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { build, setMonuments } from './builders';
import { GROUPS } from './catalogue';
import { pack } from './tidy';

const BACK = 0xb9b2a8;
const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
document.body.append(renderer.domElement);
const ready = renderer.init();

const b64 = async (b: Blob) => {
  const u = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function make(group: string, id: string) {
  await ready;
  const o = await build(renderer, group, id);
  o.updateMatrixWorld(true);
  pack(o);
  const out = (await new GLTFExporter().parseAsync(o, { binary: true, onlyVisible: false, maxTextureSize: 2048 })) as ArrayBuffer;
  return { glb: await b64(new Blob([out])), ...(await check(out, id)) };
}

/** Opens a .glb the way any three.js page would, and measures it. */
async function check(buf: ArrayBuffer, id: string) {
  const g = await new GLTFLoader().parseAsync(buf.slice(0), ''), bad: string[] = [], mats = new Set<string>(), nodes: string[] = [];
  let tris = 0, verts = 0;
  const seen = new Set<unknown>();
  g.scene.updateMatrixWorld(true);
  g.scene.traverse((o) => {
    if (o.name) nodes.push(o.name);
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const [n, a] of Object.entries(m.geometry.attributes)) {
      for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) if (!Number.isFinite(a.getComponent(i, c))) { bad.push(`${m.name}: ${n} has a number that isn't one`); i = a.count; break; }
    }
    const n = m.geometry.getAttribute('normal');
    if (!n) bad.push(`${m.name}: no normals`);
    tris += (m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3;
    if (!seen.has(m.geometry.getAttribute('position'))) (seen.add(m.geometry.getAttribute('position')), (verts += m.geometry.getAttribute('position').count));
    for (const q of Array.isArray(m.material) ? m.material : [m.material]) q ? mats.add(q.name) : bad.push(`${m.name}: no material`);
  });
  if (!mats.size) bad.push('no materials');
  const b = new THREE.Box3().setFromObject(g.scene, true), json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, new DataView(buf).getUint32(12, true))));
  if (Math.abs(b.min.y) > 0.05 && id !== 'gang-suv-kit') bad.push(`stands at y = ${b.min.y.toFixed(2)}`);
  return { tris, verts, min: b.min.toArray(), max: b.max.toArray(), materials: [...mats], nodes, bones: nodes.filter((n) => /^(hips|spine|head|upper_|lower_|foot_)/.test(n)).length, required: json.extensionsRequired ?? [], extensions: json.extensionsUsed ?? [], bad };
}

let env: THREE.Texture | null = null;
/** What shiny things reflect: a dim warm room with a big soft light overhead and one down each side. */
function room() {
  const s = new THREE.Scene(), panel = (w: number, h: number, x: number, y: number, z: number, power: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power * 0.97), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  s.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x8c867e, side: THREE.BackSide })), new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x5f5850, side: THREE.BackSide })));
  panel(14, 9, 0, 11, 0, 7);
  panel(5, 5, 13, 5, 5, 4);
  panel(4, 6, -13, 4, 3, 2.5);
  panel(9, 2.5, 0, 5, -14, 3);
  return s;
}
interface Shot { w: number; h: number; az?: number; el?: number; fov?: number; pad?: number; type?: string; q?: number; ss?: number; /** Empty floor added below, for a caption. */ foot?: number }

async function shoot(glb: string, o: Shot) {
  const c = await render(bytes(glb).buffer as ArrayBuffer, o);
  return b64(await new Promise<Blob>((r) => c.toBlob((b) => r(b!), o.type ?? 'image/webp', o.q ?? 0.86)));
}

async function render(buf: ArrayBuffer, { w, h, az = 34, el = 13, fov = 24, pad = 1.07, ss = 2, foot = 0 }: Shot) {
  await ready;
  env ??= (await new THREE.PMREMGenerator(renderer).fromSceneAsync(room(), 0.01)).texture;
  const model = (await new GLTFLoader().parseAsync(buf, '')).scene, scene = new THREE.Scene();
  scene.background = new THREE.Color(BACK);
  scene.environment = env;
  scene.environmentIntensity = 0.55;
  model.traverse((q) => {
    const m = q as THREE.Mesh;
    if (!m.isMesh) return;
    m.frustumCulled = false;
    m.castShadow = m.receiveShadow = true;
    for (const p of Array.isArray(m.material) ? m.material : [m.material]) (p.shadowSide = THREE.DoubleSide), p.transparent && (p.depthWrite = false);
  });
  scene.add(model);
  model.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(model, true), size = b.getSize(new THREE.Vector3()), mid = b.getCenter(new THREE.Vector3()), R = size.length() / 2;
  const sun = new THREE.DirectionalLight(0xfff1de, 3.1);
  sun.position.copy(mid).add(new THREE.Vector3(0.75, 1.5, 0.75).normalize().multiplyScalar(R * 3));
  sun.target.position.copy(mid);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -R * 1.25, right: R * 1.25, top: R * 1.25, bottom: -R * 1.25, near: R * 0.5, far: R * 6 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = R * 0.0022;
  sun.shadow.radius = 5;
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.7);
  fill.position.copy(mid).add(new THREE.Vector3(-1, 0.6, 0.8).multiplyScalar(R * 3));
  fill.target.position.copy(mid);
  // Shadow only: the floor is the backdrop.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(R * 60, R * 60).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.5, color: 0x2a2520 }));
  floor.position.y = b.min.y - R * 0.0008;
  floor.receiveShadow = true;
  scene.add(sun, sun.target, fill, fill.target, floor);
  // The soft dark patch right under it, from its outline seen from above.
  scene.add(await contact(model, b, R));
  const cam = new THREE.PerspectiveCamera(fov, w / h, R * 0.02, R * 80), dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - el), THREE.MathUtils.degToRad(az));
  // Fit what is really there (the corners of its box would leave a lot of air).
  const pts: THREE.Vector3[] = [], v = new THREE.Vector3();
  model.traverse((q) => {
    const m = q as THREE.Mesh;
    if (!m.isMesh) return;
    const P = m.geometry.getAttribute('position'), step = Math.max(1, Math.floor(P.count / 3000));
    for (let i = 0; i < P.count; i += step) pts.push(m.getVertexPosition(i, v).clone().applyMatrix4(m.matrixWorld));
  });
  const aim = mid.clone();
  let d = R * 4;
  for (let i = 0; i < 12; i++) {
    cam.position.copy(aim).addScaledVector(dir, d);
    cam.lookAt(aim);
    cam.updateMatrixWorld(true);
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const p of pts) (v.copy(p).project(cam), (x0 = Math.min(x0, v.x)), (x1 = Math.max(x1, v.x)), (y0 = Math.min(y0, v.y)), (y1 = Math.max(y1, v.y)));
    const k = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * d, right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    aim.addScaledVector(right, ((x0 + x1) / 2) * k * cam.aspect).addScaledVector(up, ((y0 + y1) / 2) * k);
    d *= Math.max((x1 - x0) / 2, (y1 - y0) / 2) * pad * 1.08;
  }
  cam.position.copy(aim).addScaledVector(dir, d);
  cam.lookAt(aim);
  cam.near = Math.max(0.01, d - R * 3);
  cam.far = d + R * 40;
  if (foot) cam.setViewOffset(w, h, 0, 0, w, h + foot);
  cam.updateProjectionMatrix();
  renderer.setPixelRatio(1);
  renderer.setSize(w * ss, (h + foot) * ss, false);
  await renderer.compileAsync(scene, cam);
  await renderer.renderAsync(scene, cam);
  await renderer.renderAsync(scene, cam);
  const c = document.createElement('canvas');
  (c.width = w), (c.height = h + foot);
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(renderer.domElement, 0, 0, w, h + foot);
  scene.traverse((q) => { const m = q as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); for (const p of Array.isArray(m.material) ? m.material : [m.material]) { (p as THREE.MeshStandardMaterial).map?.dispose(); p.dispose(); } } });
  sun.shadow.map?.dispose();
  return c;
}

/** Ambient shade on the floor: the model's lowest part, from below, blurred. */
async function contact(model: THREE.Object3D, b: THREE.Box3, R: number) {
  const s = b.getSize(new THREE.Vector3()), W = s.x * 1.3 + R * 0.12, D = s.z * 1.3 + R * 0.12, N = 256, c = b.getCenter(new THREE.Vector3()), low = Math.min(s.y, Math.max(0.12, R * 0.16));
  const cam = new THREE.OrthographicCamera(-W / 2, W / 2, D / 2, -D / 2, 0, low + 0.02), sc = new THREE.Scene(), ink = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  cam.position.set(c.x, b.min.y - 0.01, c.z);
  cam.up.set(0, 0, 1);
  cam.lookAt(c.x, b.max.y, c.z);
  const rt = new THREE.RenderTarget(N, N), parent = model.parent!;
  sc.overrideMaterial = ink;
  sc.add(model);
  const tone = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x000000, 1);
  renderer.setRenderTarget(rt);
  await renderer.renderAsync(sc, cam);
  renderer.setRenderTarget(null);
  renderer.toneMapping = tone;
  parent.add(model);
  model.updateMatrixWorld(true);
  const px = (await renderer.readRenderTargetPixelsAsync(rt, 0, 0, N, N)) as Uint8Array, a = document.createElement('canvas'), k = document.createElement('canvas');
  rt.dispose();
  a.width = a.height = k.width = k.height = N;
  const g = a.getContext('2d')!, im = g.createImageData(N, N);
  for (let i = 0; i < N * N; i++) im.data[i * 4 + 3] = px[i * 4];
  g.putImageData(im, 0, 0);
  const q = k.getContext('2d')!;
  q.filter = 'blur(7px)';
  q.drawImage(a, 0, 0);
  const t = new THREE.CanvasTexture(k), m = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ map: t, color: 0x15110d, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }));
  t.flipY = false;
  // Seen from below: the picture's right is −x … laid on the floor with the same axes as the camera.
  cam.updateMatrixWorld(true);
  m.quaternion.setFromRotationMatrix(cam.matrixWorld);
  (m.material as THREE.MeshBasicMaterial).side = THREE.DoubleSide;
  m.position.set(c.x, b.min.y + R * 0.0004, c.z);
  t.needsUpdate = true;
  return m;
}

/** Many models on one picture, with their names. */
async function sheet(cells: { glb: string; name: string; az?: number; el?: number }[], cols: number, o: { w: number; h: number; q?: number }) {
  const rows = Math.ceil(cells.length / cols), bar = Math.round(o.h * 0.13), c = document.createElement('canvas'), g = c.getContext('2d')!;
  (c.width = cols * o.w), (c.height = rows * (o.h + bar));
  const put = async (i: number, glb: string, name: string, az?: number, el?: number) => {
    const im = await render(bytes(glb).buffer as ArrayBuffer, { w: o.w, h: o.h, az, el, pad: 1.1, foot: bar }), n = cells.length, row = Math.floor(i / cols), short = row === rows - 1 && n % cols ? ((cols - (n % cols)) * o.w) / 2 : 0;
    const x = (i % cols) * o.w + short, y = row * (o.h + bar);
    // The floor, stretched, where the last row has no models.
    if (row === rows - 1 && i % cols === 0) g.drawImage(im, 0, 0, 2, o.h + bar, 0, y, c.width, o.h + bar);
    g.drawImage(im, x, y);
    g.fillStyle = '#2b2723';
    g.textAlign = 'center';
    let px = Math.min(24, Math.round(o.h * 0.075));
    do g.font = `600 ${px}px "Liberation Sans", Arial, sans-serif`; while (g.measureText(name).width > o.w * 0.94 && --px > 8);
    g.fillText(name, x + o.w / 2, y + o.h + bar * 0.45);
  };
  for (let i = 0; i < cells.length; i++) await put(i, cells[i].glb, cells[i].name, cells[i].az, cells[i].el);
  return b64(await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/webp', o.q ?? 0.84)));
}

Object.assign(window, { studio: { groups: GROUPS, ready, setMonuments, make, shoot, sheet } });
