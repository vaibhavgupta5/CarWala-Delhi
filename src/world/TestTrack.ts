import * as THREE from 'three/webgpu';
import { Surface, type SimBridge } from '../sim/SimBridge';

/** Deterministic PRNG so the test layout is the same every load. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Painter = (g: CanvasRenderingContext2D, size: number, rnd: () => number) => void;

function canvasTexture(renderer: THREE.WebGPURenderer, painter: Painter, seed: number, size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  painter(c.getContext('2d')!, size, mulberry32(seed));
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.getMaxAnisotropy());
  return tex;
}

const speckle = (g: CanvasRenderingContext2D, size: number, rnd: () => number, n: number, base: [number, number, number], spread: number, dot = 2) => {
  for (let i = 0; i < n; i++) {
    const v = (rnd() - 0.5) * spread;
    g.fillStyle = `rgb(${base[0] + v},${base[1] + v},${base[2] + v})`;
    g.fillRect(rnd() * size, rnd() * size, dot, dot);
  }
};

const paintAsphalt: Painter = (g, size, rnd) => {
  g.fillStyle = '#5d5a55';
  g.fillRect(0, 0, size, size);
  speckle(g, size, rnd, 9000, [88, 86, 82], 40);
  g.strokeStyle = 'rgba(235,230,215,0.55)';
  g.lineWidth = 4;
  g.strokeRect(0, 0, size, size);
  g.strokeStyle = 'rgba(235,230,215,0.18)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(size / 2, 0);
  g.lineTo(size / 2, size);
  g.moveTo(0, size / 2);
  g.lineTo(size, size / 2);
  g.stroke();
};

/** Rally ground: packed earth with damp and dry patches, wheel tracks crossing it, tufts, stones. */
const paintDirt: Painter = (g, size, rnd) => {
  g.fillStyle = '#8a6a48';
  g.fillRect(0, 0, size, size);
  speckle(g, size, rnd, 14000, [130, 100, 70], 60, 3);
  speckle(g, size, rnd, 1500, [170, 150, 120], 40, 4);
  // Damp and sun-dried patches (wrapped so the tile repeats cleanly).
  for (let i = 0; i < 16; i++) {
    const x = rnd() * size, y = rnd() * size, r = 30 + rnd() * 90;
    const c = rnd() < 0.5 ? '70,50,32' : '190,165,125';
    for (const ox of [-size, 0, size])
      for (const oy of [-size, 0, size]) {
        const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        gr.addColorStop(0, `rgba(${c},0.28)`);
        gr.addColorStop(1, `rgba(${c},0)`);
        g.fillStyle = gr;
        g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
  }
  // Wheel tracks: pairs of dark curved ruts, wrapped.
  for (let k = 0; k < 5; k++) {
    const y0 = rnd() * size, amp = 20 + rnd() * 60, ph = rnd() * 6.28, gap = 14 + rnd() * 6;
    for (const off of [0, gap]) {
      g.strokeStyle = 'rgba(55,40,26,0.35)';
      g.lineWidth = 7;
      g.beginPath();
      for (let x = -4; x <= size + 4; x += 8) {
        const y = (y0 + off + Math.sin((x / size) * Math.PI * 2 + ph) * amp + size) % size;
        if (x === -4) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
  }
  // Dry grass tufts and pebbles.
  for (let i = 0; i < 260; i++) {
    const x = rnd() * size, y = rnd() * size;
    g.fillStyle = `hsla(${55 + rnd() * 35},${30 + rnd() * 25}%,${28 + rnd() * 20}%,0.8)`;
    for (let b = 0; b < 6; b++) g.fillRect(x + (rnd() - 0.5) * 8, y + (rnd() - 0.5) * 8, 1.5, 3 + rnd() * 4);
  }
  for (let i = 0; i < 700; i++) {
    const v = 150 + rnd() * 80;
    g.fillStyle = `rgba(${v},${v - 8},${v - 22},0.9)`;
    g.beginPath();
    g.ellipse(rnd() * size, rnd() * size, 1 + rnd() * 2.5, 0.8 + rnd() * 2, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
};

/** Scrub grass round the rally ground. */
const paintScrub: Painter = (g, size, rnd) => {
  g.fillStyle = '#6f7a45';
  g.fillRect(0, 0, size, size);
  speckle(g, size, rnd, 16000, [110, 120, 70], 50, 3);
  for (let i = 0; i < 2500; i++) {
    g.fillStyle = `hsla(${60 + rnd() * 40},${30 + rnd() * 30}%,${25 + rnd() * 25}%,0.8)`;
    g.fillRect(rnd() * size, rnd() * size, 1.5, 3 + rnd() * 5);
  }
  for (let i = 0; i < 30; i++) {
    g.fillStyle = 'rgba(130,100,70,0.35)';
    g.beginPath();
    g.ellipse(rnd() * size, rnd() * size, 6 + rnd() * 20, 4 + rnd() * 12, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
};

const paintWet: Painter = (g, size, rnd) => {
  g.fillStyle = '#34322f';
  g.fillRect(0, 0, size, size);
  speckle(g, size, rnd, 6000, [52, 50, 47], 22);
  for (let i = 0; i < 18; i++) {
    g.fillStyle = 'rgba(120,130,140,0.12)';
    g.beginPath();
    g.ellipse(rnd() * size, rnd() * size, 20 + rnd() * 50, 8 + rnd() * 20, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
};

const paintBroken: Painter = (g, size, rnd) => {
  g.fillStyle = '#6b6862';
  g.fillRect(0, 0, size, size);
  speckle(g, size, rnd, 9000, [100, 97, 92], 50, 3);
  g.strokeStyle = 'rgba(30,28,25,0.8)';
  g.lineWidth = 2;
  for (let i = 0; i < 26; i++) {
    let x = rnd() * size, y = rnd() * size;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (rnd() - 0.5) * 60;
      y += (rnd() - 0.5) * 60;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  for (let i = 0; i < 10; i++) {
    g.fillStyle = 'rgba(40,36,32,0.85)';
    g.beginPath();
    g.ellipse(rnd() * size, rnd() * size, 10 + rnd() * 26, 8 + rnd() * 18, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
};

const paintKerb: Painter = (g, size) => {
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 ? '#f2efe8' : '#c8231f';
    g.fillRect(0, (i * size) / 8, size, size / 8);
  }
};

type Box = {
  half: [number, number, number];
  pos: [number, number, number];
  quat?: [number, number, number, number];
};

/**
 * Test ground: a flat 4 km plane with ramps, a slalom, a skid pad, a city
 * block grid (one instanced draw call), and patches of each road surface
 * (dirt, wet asphalt, broken road, kerbs, speed breakers) for tire testing.
 * Every solid is mirrored into the physics world.
 */
export function buildTestTrack(scene: THREE.Scene, sim: SimBridge, renderer: THREE.WebGPURenderer) {
  const asphalt = canvasTexture(renderer, paintAsphalt, 7);
  asphalt.repeat.set(400, 400); // 10 m per tile
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(4000, 4000),
    new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.95 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const euler = new THREE.Euler(0, 0, 0, 'YXZ'); // yaw, then pitch about the yawed axis
  const q = new THREE.Quaternion();
  const quatOf = (x: number, y: number, z: number): [number, number, number, number] => {
    q.setFromEuler(euler.set(x, y, z, 'YXZ'));
    return [q.x, q.y, q.z, q.w];
  };

  const addSolid = (b: Box, mat: THREE.Material, surface: Surface = Surface.Asphalt, cast = true) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(b.half[0] * 2, b.half[1] * 2, b.half[2] * 2), mat);
    m.position.fromArray(b.pos);
    if (b.quat) m.quaternion.fromArray(b.quat);
    m.castShadow = cast;
    m.receiveShadow = true;
    scene.add(m);
    sim.addBox(b.half, b.pos, b.quat, surface);
  };

  const concrete = new THREE.MeshStandardMaterial({ color: 0xd9cbb0, roughness: 0.8 });

  // Ramps straight ahead and off to the side.
  const ramp = (x: number, z: number, yaw: number, pitchDeg: number, len: number, mat: THREE.Material = concrete, surface: Surface = Surface.Asphalt) => {
    const pitch = THREE.MathUtils.degToRad(pitchDeg);
    const y = Math.sin(pitch) * (len / 2) - 0.25 * Math.cos(pitch);
    addSolid({ half: [3.5, 0.25, len / 2], pos: [x, y, z], quat: quatOf(-pitch, yaw, 0) }, mat, surface);
  };
  ramp(0, 90, 0, 10, 14);
  ramp(-60, 40, Math.PI / 2, 14, 10);
  ramp(60, -80, Math.PI, 6, 20);

  // Slalom pillars.
  for (let i = 0; i < 10; i++) {
    addSolid({ half: [0.4, 0.8, 0.4], pos: [i % 2 ? 4 : -4, 0.8, -60 - i * 18] }, concrete);
  }
  // Skid pad: low wall ring with a red/white kerb inside it.
  const kerbTex = canvasTexture(renderer, paintKerb, 1, 64);
  const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.6 });
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const yaw = quatOf(0, -a, 0);
    addSolid({ half: [0.5, 0.5, 5.2], pos: [120 + Math.cos(a) * 40, 0.5, Math.sin(a) * 40], quat: yaw }, concrete);
    addSolid({ half: [0.6, 0.04, 4.6], pos: [120 + Math.cos(a) * 37.5, 0.04, Math.sin(a) * 37.5], quat: yaw }, kerbMat, Surface.Kerb, false);
  }

  // Surface patches (thin slabs: the wheels ride on them, the body never touches).
  const patch = (tex: THREE.Texture, half: [number, number], pos: [number, number], surface: Surface, roughness: number, tile = 10) => {
    const t = tex.clone();
    t.repeat.set((half[0] * 2) / tile, (half[1] * 2) / tile);
    t.needsUpdate = true;
    const mat = new THREE.MeshStandardMaterial({ map: t, roughness, metalness: 0 });
    addSolid({ half: [half[0], 0.015, half[1]], pos: [pos[0], 0.015, pos[1]] }, mat, surface, false);
  };
  // Dirt rally area to the west, wet strip and broken road south of the start.
  patch(canvasTexture(renderer, paintDirt, 3), [70, 90], [-190, -40], Surface.Dirt, 1.0, 8);
  patch(canvasTexture(renderer, paintWet, 4), [9, 110], [-28, -170], Surface.WetAsphalt, 0.12);
  patch(canvasTexture(renderer, paintBroken, 5), [9, 110], [28, -170], Surface.BrokenRoad, 0.95);

  // Scrub grass round the rally ground (visual only, under the dirt slab's edges).
  {
    const t = canvasTexture(renderer, paintScrub, 6);
    t.repeat.set(220 / 12, 260 / 12);
    const scrub = new THREE.Mesh(new THREE.PlaneGeometry(220, 260), new THREE.MeshStandardMaterial({ map: t, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    scrub.rotation.x = -Math.PI / 2;
    scrub.position.set(-190, 0.004, -40);
    scrub.receiveShadow = true;
    scene.add(scrub);
  }

  // Dirt mounds in the rally area, earth-textured.
  const moundTex = canvasTexture(renderer, paintDirt, 8, 256);
  moundTex.repeat.set(1, 1.5);
  const dirtMat = new THREE.MeshStandardMaterial({ map: moundTex, roughness: 1 });
  const rnd = mulberry32(11);
  for (let i = 0; i < 6; i++) {
    const x = -230 + rnd() * 80, z = -100 + rnd() * 120;
    ramp(x, z, rnd() * Math.PI * 2, 8 + rnd() * 6, 8, dirtMat, Surface.Dirt);
  }

  // Rocks (solid: drive round them) and bushes (soft, visual) scattered over the rally ground and its
  // scrub edge, one instanced draw each.
  {
    const rockGeo = new THREE.IcosahedronGeometry(1, 1);
    const pos = rockGeo.getAttribute('position') as THREE.BufferAttribute;
    const jr = mulberry32(5);
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) * (0.75 + jr() * 0.5), pos.getY(i) * (0.55 + jr() * 0.35), pos.getZ(i) * (0.75 + jr() * 0.5));
    rockGeo.computeVertexNormals();
    const bushGeo = new THREE.IcosahedronGeometry(1, 1);
    const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), 40);
    const bushes = new THREE.InstancedMesh(bushGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), 70);
    const m = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new THREE.Vector3(), pp = new THREE.Vector3(), col = new THREE.Color();
    const rr = mulberry32(31);
    // Keep the middle of the rally ground (x -230..-150) open for driving.
    const spot = () => {
      for (;;) {
        const x = -275 + rr() * 170, z = -165 + rr() * 250;
        const inside = x > -260 && x < -120 && z > -130 && z < 50;
        if (!inside || rr() < 0.35) return [x, z];
      }
    };
    for (let i = 0; i < 40; i++) {
      const [x, z] = spot();
      const s = 0.35 + rr() * rr() * 1.4;
      qq.setFromEuler(euler.set(rr() * 0.4, rr() * 6.28, rr() * 0.4));
      m.compose(pp.set(x, s * 0.25, z), qq, sc.set(s, s, s));
      rocks.setMatrixAt(i, m);
      rocks.setColorAt(i, col.setHSL(0.08, 0.08 + rr() * 0.08, 0.45 + rr() * 0.2));
      if (s > 0.6) sim.addBox([s * 0.7, s * 0.4, s * 0.7], [x, s * 0.2, z], undefined, Surface.Dirt);
    }
    for (let i = 0; i < 70; i++) {
      const [x, z] = spot();
      const s = 0.5 + rr() * 0.9;
      m.compose(pp.set(x, s * 0.45, z), qq.identity(), sc.set(s * (1 + rr() * 0.4), s * 0.8, s));
      bushes.setMatrixAt(i, m);
      bushes.setColorAt(i, col.setHSL(0.2 + rr() * 0.08, 0.35 + rr() * 0.2, 0.18 + rr() * 0.12));
    }
    rocks.castShadow = bushes.castShadow = true;
    rocks.receiveShadow = bushes.receiveShadow = true;
    scene.add(rocks, bushes);
  }

  // Delhi-style speed breakers across the boulevard.
  const breakerMat = new THREE.MeshStandardMaterial({ color: 0xe8d24a, roughness: 0.7 });
  for (const z of [150, 300, 450]) {
    addSolid({ half: [12, 0.06, 0.35], pos: [0, 0.06, z] }, breakerMat, Surface.BrokenRoad, false);
  }

  // City-block grid: 40 m blocks, 18 m streets, one instanced mesh.
  const blocks: Box[] = [];
  const brnd = mulberry32(42);
  for (let gx = -4; gx <= 4; gx++) {
    for (let gz = 0; gz < 8; gz++) {
      if (gx === 0) continue; // keep a straight boulevard down the middle
      const h = 6 + brnd() * brnd() * 34;
      blocks.push({ half: [20, h / 2, 20], pos: [gx * 58, h / 2, 180 + gz * 58] });
    }
  }
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const blockMat = new THREE.MeshStandardMaterial({ color: 0xc9a88a, roughness: 0.85 });
  const inst = new THREE.InstancedMesh(unit, blockMat, blocks.length);
  const mtx = new THREE.Matrix4();
  const color = new THREE.Color();
  blocks.forEach((b, i) => {
    mtx.makeScale(b.half[0] * 2, b.half[1] * 2, b.half[2] * 2).setPosition(...b.pos);
    inst.setMatrixAt(i, mtx);
    inst.setColorAt(i, color.setHSL(0.07 + brnd() * 0.06, 0.25 + brnd() * 0.2, 0.55 + brnd() * 0.2));
    sim.addBox(b.half, b.pos);
  });
  inst.castShadow = inst.receiveShadow = true;
  scene.add(inst);

  sim.setSpawn(0, 1.2, 0, 0);
  sim.resetCar();
}
