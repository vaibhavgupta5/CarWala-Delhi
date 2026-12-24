import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SimBridge } from '../../sim/SimBridge';
import type { Edge, RoadGraph } from './RoadGraph';

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * Speed breakers, Delhi style: a steep hump right across the road, painted in yellow and
 * black bands. They sit on the approaches to junctions on lanes and side roads, and every
 * so often along long residential stretches. Placement is seeded by the zone, so they are
 * in the same places every visit. One merged mesh, one static collider.
 */
export class SpeedBreakers {
  readonly root = new THREE.Group();
  readonly list: { x: number; z: number }[] = [];

  constructor(graph: RoadGraph, sim: SimBridge, zone: string, avoid: { x: number; z: number; r: number }[] = []) {
    this.root.name = 'speed-breakers';
    let seed = 0;
    for (const ch of zone) seed = (seed * 31 + ch.charCodeAt(0)) | 0;
    const rnd = mulberry32(seed ^ 0xb0b);
    const tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 }, tmp2 = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    // Lanes and side roads with cars on them; not flyovers or ramps up to them.
    const cands = graph.edges.filter((e) => !e.pedestrian && e.rank >= 1 && e.rank <= 3 && e.len >= 40 && e.cls !== 'service' && e.cls !== 'footway' && !Array.from(e.ys).some((y) => Math.abs(y) > 0.4));
    const [bx0, bz0, bx1, bz1] = graph.bounds;
    const L = 2.2, H = 0.085;
    const pos: number[] = [], uv: number[] = [], nrm: number[] = [], idx: number[] = [];
    const cpos: number[] = [], cidx: number[] = [];
    const place = (e: Edge, s: number) => {
      if (s < 6 || s > e.len - 6) return;
      graph.sample(e, s - 3, tmp);
      graph.sample(e, s + 3, tmp2);
      if (tmp.dx * tmp2.dx + tmp.dz * tmp2.dz < 0.98) return; // only where the road is straight
      graph.sample(e, s, tmp);
      if (tmp.x < bx0 + 40 || tmp.x > bx1 - 40 || tmp.z < bz0 + 40 || tmp.z > bz1 - 40) return;
      for (const a of avoid) if ((tmp.x - a.x) ** 2 + (tmp.z - a.z) ** 2 < a.r * a.r) return;
      for (const b of this.list) if ((tmp.x - b.x) ** 2 + (tmp.z - b.z) ** 2 < 30 * 30) return;
      this.list.push({ x: tmp.x, z: tmp.z });
      // Across the whole carriageway, a little into the gutter on each side.
      const hw = e.halfW + 0.15, y0 = tmp.y + 0.03;
      const ax = tmp.dx, az = tmp.dz, px = tmp.dz, pz = -tmp.dx; // along, across (right)
      const N = 10, base = pos.length / 3, cbase = cpos.length / 3;
      for (let i = 0; i <= N; i++) {
        const u = i / N, along = (u - 0.5) * L;
        const h = H * Math.pow(Math.sin(Math.PI * u), 1.4);
        // Slope of the hump along the road, for the normal.
        const du = 1e-3, h2 = H * Math.pow(Math.sin(Math.PI * Math.min(1, u + du)), 1.4);
        const slope = (h2 - h) / (du * L);
        const nl = Math.hypot(slope, 1);
        for (const side of [-1, 1]) {
          const x = tmp.x + ax * along + px * hw * side, z = tmp.z + az * along + pz * hw * side;
          pos.push(x, y0 + h, z);
          nrm.push((-slope * ax) / nl, 1 / nl, (-slope * az) / nl);
          uv.push(((side + 1) / 2) * hw * 2, u);
          cpos.push(x, y0 + h, z);
        }
        if (i < N) {
          const a = base + i * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
          const c = cbase + i * 2;
          cidx.push(c, c + 2, c + 1, c + 1, c + 2, c + 3);
        }
      }
    };
    for (let i = cands.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [cands[i], cands[j]] = [cands[j], cands[i]];
    }
    for (const e of cands) {
      if (this.list.length >= 140) break;
      // Junction approaches: about one road in three gets a breaker near one or both ends.
      if (rnd() < 0.35) place(e, 9 + rnd() * 4);
      if (rnd() < 0.35) place(e, e.len - 9 - rnd() * 4);
      // Long lanes: one every ~120 m in between.
      if (e.rank <= 1 && e.len > 160) for (let s = 70 + rnd() * 30; s < e.len - 60; s += 110 + rnd() * 40) place(e, s);
    }
    if (!idx.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const stripes = canvasTexture(128, 16, (g) => {
      // Yellow and black bands, 50 cm each (u = metres across the road), scuffed by tyres.
      g.fillStyle = '#e8b81c';
      g.fillRect(0, 0, 64, 16);
      g.fillStyle = '#1d1d1d';
      g.fillRect(64, 0, 64, 16);
      for (let i = 0; i < 260; i++) {
        g.fillStyle = `rgba(70,66,60,${0.08 + Math.random() * 0.18})`;
        g.fillRect(Math.random() * 128, Math.random() * 16, 2 + Math.random() * 6, 1 + Math.random() * 2);
      }
    });
    stripes.wrapS = stripes.wrapT = THREE.RepeatWrapping;
    stripes.repeat.set(1, 1);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.root.add(mesh);
    sim.addTrimesh(new Float32Array(cpos), new Uint32Array(cidx), 0);
  }
}

/**
 * Street entrances to the underground metro, where OpenStreetMap has them: granite parapets
 * round a stairwell going down, a steel canopy, and a red METRO board with the station's
 * name over the way in. They stand on the footpath beside the nearest road, lengthwise
 * along it. Each is a static box collider.
 */
export class MetroEntrances {
  readonly root = new THREE.Group();
  private groups: THREE.Group[] = [];

  constructor(graph: RoadGraph, sim: SimBridge, entrances: { name: string; x: number; z: number }[]) {
    this.root.name = 'metro-entrances';
    const W = 3.4, L = 7.2, wallH = 1.05, roofY = 3.3;
    const granite = new THREE.MeshStandardMaterial({ color: 0x8d8780, roughness: 0.7 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x9ea4aa, roughness: 0.35, metalness: 0.8 });
    const roof = new THREE.MeshStandardMaterial({ color: 0xcfd6dc, roughness: 0.4, metalness: 0.3 });
    const stairs = new THREE.MeshStandardMaterial({
      roughness: 0.8,
      map: canvasTexture(64, 256, (g) => {
        // Steps going down into the dark: lit treads at the top, fading out.
        for (let i = 0; i < 16; i++) {
          const k = 1 - i / 16;
          g.fillStyle = `rgb(${40 + 120 * k},${40 + 118 * k},${42 + 112 * k})`;
          g.fillRect(0, i * 16, 64, 12);
          g.fillStyle = `rgb(${25 + 60 * k},${25 + 60 * k},${28 + 60 * k})`;
          g.fillRect(0, i * 16 + 12, 64, 4);
        }
      }),
    });
    // Shared parts, in the entrance's frame (x across, z along the road, the way in at +z).
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const walls = mergeGeometries([
      box(0.28, wallH, L, -W / 2 + 0.14, wallH / 2, 0),
      box(0.28, wallH, L, W / 2 - 0.14, wallH / 2, 0),
      box(W, wallH, 0.28, 0, wallH / 2, -L / 2 + 0.14),
    ])!;
    const frame = mergeGeometries([
      ...[-1, 1].flatMap((sx) => [-1, 0, 1].map((k) => box(0.14, roofY, 0.14, sx * (W / 2 - 0.14), roofY / 2, k * (L / 2 - 0.3)))),
      box(W + 0.4, 0.12, 0.12, 0, roofY, L / 2 + 0.1),
      box(W + 0.4, 0.12, 0.12, 0, roofY, -L / 2 - 0.1),
    ])!;
    const roofGeo = box(W + 0.6, 0.16, L + 0.6, 0, roofY + 0.14, 0);
    const pit = new THREE.PlaneGeometry(W - 0.56, L - 0.4).rotateX(-Math.PI / 2).translate(0, 0.04, 0.1);
    const tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    const signs = new Map<string, THREE.Material>();
    const signFor = (name: string) => {
      let m = signs.get(name);
      if (!m) {
        const tex = canvasTexture(512, 96, (g) => {
          g.fillStyle = '#c8102e';
          g.fillRect(0, 0, 512, 96);
          g.fillStyle = '#fff';
          g.font = '900 46px system-ui, sans-serif';
          g.textBaseline = 'middle';
          g.fillText('METRO', 18, 50);
          const label = name || 'Metro station';
          let size = 34;
          g.font = `700 ${size}px system-ui, sans-serif`;
          while (g.measureText(label).width > 300 && size > 16) g.font = `700 ${--size}px system-ui, sans-serif`;
          g.fillRect(186, 16, 3, 64);
          g.fillText(label, 202, 50);
        });
        m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.35 });
        signs.set(name, m);
      }
      return m;
    };
    const signGeo = new THREE.PlaneGeometry(W + 0.4, 0.62).translate(0, roofY - 0.25, L / 2 + 0.17);
    const signBack = new THREE.BoxGeometry(W + 0.4, 0.66, 0.1).translate(0, roofY - 0.25, L / 2 + 0.1);
    // Above the shop boards. Where the footpath is too narrow for the canopy (most of the old city), the way in is
    // through a building front: a METRO sign on a pole at the kerb marks it.
    const post = new THREE.CylinderGeometry(0.07, 0.08, 4.6, 8).translate(0, 2.3, 0);
    const pylonBack = new THREE.BoxGeometry(2.2, 0.48, 0.08).translate(0, 4.4, 0);
    const pylonFront = new THREE.PlaneGeometry(2.14, 0.42).translate(0, 4.4, 0.045);
    const pylonRear = new THREE.PlaneGeometry(2.14, 0.42).rotateY(Math.PI).translate(0, 4.4, -0.045);
    for (const en of entrances) {
      const near = graph.nearest(en.x, en.z, 30, (e) => !e.pedestrian && e.cls !== 'footway');
      if (!near) continue;
      const e = near.edge;
      graph.sample(e, near.s, tmp);
      const dir = near.s < e.len / 2 ? -1 : 1;
      const yaw = Math.atan2(tmp.dx * dir, tmp.dz * dir);
      // Footpath room beyond the kerb on each side; the entrance's own side first.
      const pref: 1 | -1 = near.lat >= 0 ? 1 : -1;
      const room = (sd: 1 | -1) => graph.walkway(e, near.s, sd) - e.halfW;
      const side = room(pref) >= 2.4 || room(-pref as 1 | -1) < 2.4 ? pref : (-pref as 1 | -1);
      const free = room(side);
      const g = new THREE.Group();
      const put = (lat: number) => {
        const x = tmp.x + tmp.dz * lat * side, z = tmp.z - tmp.dx * lat * side;
        g.position.set(x, tmp.y, z);
        g.rotation.y = yaw;
        return [x, z] as const;
      };
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow: boolean) => {
        const m = new THREE.Mesh(geo, mat);
        m.castShadow = shadow;
        m.receiveShadow = true;
        g.add(m);
      };
      if (free >= 2.4) {
        const w = Math.min(W, free - 0.2);
        const [x, z] = put(e.halfW + 0.25 + w / 2);
        g.scale.x = w / W;
        for (const [geo, mat, shadow] of [[walls, granite, true], [frame, steel, true], [roofGeo, roof, true], [pit, stairs, false], [signBack, steel, false], [signGeo, signFor(en.name), false]] as const) add(geo, mat, shadow);
        sim.addBox([w / 2 + 0.2, roofY / 2, L / 2 + 0.2], [x, tmp.y + roofY / 2, z], [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
      } else {
        // Sign facing along the road, on a pole at the back of the kerb.
        const [x, z] = put(e.halfW + Math.min(0.5, Math.max(0.2, free * 0.5)));
        g.rotation.y = yaw;
        const sign = signFor(en.name);
        add(post, steel, true);
        add(pylonBack, steel, false);
        add(pylonFront, sign, false);
        add(pylonRear, sign, false);
        sim.addBox([0.1, 1.8, 0.1], [x, tmp.y + 1.8, z]);
      }
      g.updateMatrixWorld(true);
      this.root.add(g);
      this.groups.push(g);
    }
  }

  /** Only the ones near the car draw. */
  update(x: number, z: number) {
    for (const g of this.groups) g.visible = (g.position.x - x) ** 2 + (g.position.z - z) ** 2 < 320 * 320;
  }
}
