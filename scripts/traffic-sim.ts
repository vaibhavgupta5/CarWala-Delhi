/**
 * Runs the real traffic (src/city/Traffic.ts) headless in a made-up city and checks what the
 * player would see: jumps, cars in walls, cars appearing or vanishing in view, steady numbers,
 * rough drivers, crashes and road rage, and the drive across a seam into the next map.
 *
 * Run: node --import ./scripts/traffic-sim-hooks.mjs scripts/traffic-sim.ts [--map central] [old.ts]
 *
 * (The hooks compile the game's TypeScript and swap the NPC models for boxes of the same size.)
 * Pass the path of an older Traffic.ts to run it through the same drive for comparison.
 * With --map, it runs on a real built map (public/maps/<zone>/world.json) instead: the player
 * drives a random route along its main roads for 6 minutes (no seam).
 *
 * The city: two maps of 6×6 junctions 90 m apart that meet on a seam. Roads have a kink in the
 * middle (polyline corners), a main road each way (12 m), lanes (8 m), a gali (4.4 m), a one-way,
 * dead ends against a wall, and solid buildings on every block up to the footpaths. The player
 * laps four blocks for 4 minutes, then drives north across the seam (the game's handover:
 * setGraph with the shift), then parks for a minute. The camera follows 7 m behind, 3 m up.
 */
import * as THREE from 'three/webgpu';
import { readFileSync } from 'node:fs';
import { RoadGraph, type Edge, type RawEdge, type WorldJson } from '../src/world/delhi/RoadGraph.ts';

const args = process.argv.slice(2);
const mapAt = args.indexOf('--map');
const mapZone = mapAt >= 0 ? args.splice(mapAt, 2)[1] : null;
const oldPath = args[0];
const { Traffic } = (await import(oldPath ? new URL(oldPath, `file://${process.cwd()}/`).href : '../src/city/Traffic.ts')) as typeof import('../src/city/Traffic.ts');

const SP = 90, N = 6, SEAM = 480;
const hwCol = (i: number) => (i === 2 ? 6 : i === 4 ? 2.2 : i === 0 || i === 5 ? 3 : 4);

/** A map: grid from z0, stubs to a seam on one side, dead ends west into a wall. */
function world(z0: number, seamAt: number, stubFrom: 'top' | 'bottom'): WorldJson {
  const nodes: [number, number, number][] = [];
  const edges: RawEdge[] = [];
  const id = (i: number, j: number) => j * N + i;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) nodes.push([i * SP, z0 + j * SP, 0]);
  const road = (a: number, b: number, hw: number, oneway = false) => {
    const [ax, az] = nodes[a], [bx, bz] = nodes[b];
    // A kink in the middle: the centre line is a polyline, as on a real map.
    const mx = (ax + bx) / 2 + (az !== bz ? ((a + b) % 2 ? 2 : -2) : 0), mz = (az + bz) / 2 + (ax !== bx ? ((a + b) % 2 ? 2 : -2) : 0);
    edges.push({ a, b, pts: [ax, az, mx, mz, bx, bz], y: [0, 0, 0], w: hw, l: hw >= 6 ? 4 : 2, o: oneway ? 1 : 0, r: hw >= 6 ? 3 : hw < 2.5 ? 1 : 2, c: 'road', n: '', sl: 2.5, sr: 2.5, p: 0 });
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N - 1; i++) road(id(i, j), id(i + 1, j), hwCol(j));
  for (let i = 0; i < N; i++) for (let j = 0; j < N - 1; j++) road(id(i, j), id(i, j + 1), hwCol(i), i === 3);
  // Stubs out to the seam (the road goes on in the other map).
  for (let i = 0; i < N; i++) {
    const j = stubFrom === 'top' ? N - 1 : 0;
    nodes.push([i * SP, seamAt, 0]);
    road(id(i, j), nodes.length - 1, hwCol(i));
  }
  // Dead ends west, 40 m, ending 2 m short of a wall.
  const blds: number[][] = [];
  for (const j of [1, 3]) {
    nodes.push([-40, z0 + j * SP, 0]);
    road(id(0, j), nodes.length - 1, 3);
    blds.push([-42, z0 + j * SP - 20, -60, z0 + j * SP - 20, -60, z0 + j * SP + 20, -42, z0 + j * SP + 20]);
  }
  // Blocks: solid up to the footpaths.
  for (let j = 0; j < N - 1; j++)
    for (let i = 0; i < N - 1; i++) {
      const x0 = i * SP + hwCol(i) + 2.5, x1 = (i + 1) * SP - hwCol(i + 1) - 2.5;
      const zA = z0 + j * SP + hwCol(j) + 2.5, zB = z0 + (j + 1) * SP - hwCol(j + 1) - 2.5;
      blds.push([x0, zA, x1, zA, x1, zB, x0, zB]);
    }
  const counts = Uint8Array.from(blds.map((b) => b.length / 2));
  const heights = Uint8Array.from(blds.map(() => 12));
  const coords = Int16Array.from(blds.flat().map((v) => Math.round(v * 4)));
  const b64 = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
  return {
    version: 1, bounds: [-60, z0 - 30, 500, z0 + 500], nodes, edges, areas: [], places: [],
    buildings: { count: blds.length, counts: b64(counts), heights: b64(heights), coords: b64(coords) },
  } as unknown as WorldJson;
}

const A = mapZone ? new RoadGraph(JSON.parse(readFileSync(`public/maps/${mapZone}/world.json`, 'utf8'))) : new RoadGraph(world(0, SEAM, 'top'));
if (!mapZone) A.markSeams([{ at: SEAM, span: [-10, 460] }]);
// B in its own coordinates: seam at z = 0, grid from 30. B + (0, SEAM) = A's coordinates.
const B = new RoadGraph(world(30, 0, 'bottom'));
B.markSeams([{ at: 0, span: [-10, 460] }]);

// ---- The game around the traffic.
let npcs = 0;
const sim = {
  addNpc: () => ++npcs,
  removeNpc: () => {},
  setNpcPoses: () => {},
} as unknown as ConstructorParameters<typeof Traffic>[1];
let crashes = 0, honks = 0;
const t = new Traffic(A, sim, {
  honk: () => honks++, bark: () => {}, nearMiss: () => {}, thelaChase: () => {}, carImpulse: () => {}, crash: () => crashes++,
});
const isNew = 'setView' in t;
type Spot = { x: number; z: number; yaw: number };
const rages: { at: number; spots: Spot[] }[] = [];
let badSpot = 0;
let primary = A, other: RoadGraph = B, frame = { x: 0, z: SEAM };
if (isNew && !mapZone) t.neighbour = () => ({ graph: other, frame });
if (isNew) {
  t.onRoadRage = (spots: Spot[]) => {
    rages.push({ at: time, spots });
    for (const s of spots) if (primary.inBuilding(s.x, s.z) || other.inBuilding(s.x - frame.x, s.z - frame.z)) badSpot++;
  };
}
const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 2200);

// ---- What the player sees: the same test as the game's (view, then building footprints between).
const frustum = new THREE.Frustum(), m4 = new THREE.Matrix4(), sph = new THREE.Sphere(new THREE.Vector3(), 2);
function visible(x: number, z: number, maxD = 200) {
  sph.center.set(x, 1, z);
  if (!frustum.intersectsSphere(sph)) return false;
  const dx = x - cam.position.x, dz = z - cam.position.z, d = Math.hypot(dx, dz);
  if (d > maxD) return false;
  for (let s = 8; s < d - 5; s += 2.5) {
    const px = cam.position.x + (dx * s) / d, pz = cam.position.z + (dz * s) / d;
    // Whichever map the point is on.
    if (primary.inBuilding(px, pz) || other.inBuilding(px - frame.x, pz - frame.z)) return false;
  }
  return true;
}
function cornersIn(a: { x: number; z: number; yaw: number; half: number[]; g?: RoadGraph; offX?: number; offZ?: number }) {
  const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), l = a.half[2] * 0.85, w = a.half[0] * 0.85;
  const g = a.g ?? primary, ox = a.offX ?? 0, oz = a.offZ ?? 0;
  let n = 0;
  for (const u of [1, -1]) for (const v of [1, -1]) if (g.inBuilding(a.x + fx * l * u + fz * w * v - ox, a.z + fz * l * u - fx * w * v - oz)) n++;
  return n;
}

// ---- The drive.
const DT = 1 / 60;
let time = 0;
/** Player pose at time t (s) in the current map's coordinates; and when the handover happens. */
const LAP = [[90, 90], [270, 90], [270, 270], [90, 270]] as const;
/** On a real map: a random drive along the bigger roads, 2 m left of the centre line. */
const drive = { e: null as Edge | null, s: 0, dir: 1, yaw: 0 };
function roamAt(dt: number) {
  const g = A, v = 12;
  if (!drive.e) {
    const big = g.edges.filter((e) => e.rank >= 2 && !e.pedestrian && e.cls !== 'footway' && e.len > 60);
    drive.e = big[Math.floor(big.length / 3)];
    drive.s = drive.e.len / 2;
    drive.dir = 1;
  }
  drive.s += v * dt;
  while (drive.s > drive.e.len) {
    const over = drive.s - drive.e.len;
    const node = drive.dir > 0 ? drive.e.b : drive.e.a;
    const opts = g.adj[node].map((i) => g.edges[i]).filter((e) => e !== drive.e && !e.pedestrian && e.cls !== 'footway' && e.rank >= 1 && (!e.oneway || e.a === node));
    const next = opts.length ? opts.sort((a, b) => b.rank - a.rank)[Math.floor(Math.random() * Math.min(2, opts.length))] : drive.e;
    drive.dir = next === drive.e ? -drive.dir : next.a === node ? 1 : -1;
    drive.e = next;
    drive.s = over;
  }
  const t = g.sample(drive.e, drive.dir > 0 ? drive.s : drive.e.len - drive.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
  const fx = t.dx * drive.dir, fz = t.dz * drive.dir;
  const yaw = Math.atan2(fx, fz);
  drive.yaw += Math.atan2(Math.sin(yaw - drive.yaw), Math.cos(yaw - drive.yaw)) * Math.min(1, dt * 4);
  return { x: t.x + fz * 2, z: t.z - fx * 2, yaw: drive.yaw, v };
}

function playerAt(tt: number): { x: number; z: number; yaw: number; v: number } {
  if (mapZone) return roamAt(DT);
  const v = 12;
  if (tt < 240) {
    // Laps of four blocks, 2 m left of the centre line, keeping left.
    let d = (tt * v) % 720;
    for (let k = 0; k < 4; k++) {
      const [ax, az] = LAP[k], [bx, bz] = LAP[(k + 1) % 4];
      const L = Math.hypot(bx - ax, bz - az);
      if (d <= L) {
        const fx = (bx - ax) / L, fz = (bz - az) / L;
        return { x: ax + fx * d + fz * 2, z: az + fz * d - fx * 2, yaw: Math.atan2(fx, fz), v };
      }
      d -= L;
    }
  }
  if (tt < 240 + 60) {
    // North up the main road (x = 180) from z = 200 across the seam into B.
    const z = 200 + (tt - 240) * v;
    return { x: 180 + 2, z, yaw: 0, v };
  }
  return { x: 182, z: 200 + 60 * v, yaw: 0, v: 0 };
}

interface Seen { x: number; z: number; speed: number; yaw: number; knock: number; vis: boolean; g: unknown }
let last = new Map<number, Seen>();
let jumps = 0, jumpsSeen = 0, worstSeen = 0, worstJump = 0, yawSnaps = 0, frames = 0, agentFrames = 0, inWall = 0, popIn = 0, popInFar = 0, popOut = 0, spawned = 0;
let crossed = false, onB = 0, transfers = 0, minCount = Infinity, sumCount = 0, countFrames = 0, ms = 0, mean = 0, meanSeen = new Set<number>();
let rageStopped = 0, rageMoving = 0, stuckLong = 0;
const stillFor = new Map<number, number>();
let handoverJump = 0;
for (let f = 0; f < 60 * 360; f++) {
  time = f * DT;
  let p = playerAt(time);
  let shifted = false;
  if (!mapZone && !crossed && p.z > SEAM + 3) {
    // The game's handover: the sim's origin moves to B, the maps swap roles.
    crossed = shifted = true;
    t.setGraph(B, { x: 0, z: -SEAM }, p.x, p.z - SEAM);
    primary = B;
    other = A;
    frame = { x: 0, z: -SEAM };
    last = new Map([...last].map(([k, s]) => [k, { ...s, z: s.z - SEAM }]));
  }
  if (crossed) p = { ...p, z: p.z - SEAM };
  const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  cam.position.set(p.x - fx * 7, 3, p.z - fz * 7);
  cam.lookAt(p.x + fx * 10, 1, p.z + fz * 10);
  cam.updateMatrixWorld();
  m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  frustum.setFromProjectionMatrix(m4);
  if (isNew) t.setView(cam);
  // The player rams something now and then (road rage, knocks).
  if (f % (60 * 25) === 0 && f > 0) {
    let best: { x: number; z: number } | null = null, bd = 1e9;
    for (const a of t.agents) {
      const d = Math.hypot(a.x - p.x, a.z - p.z);
      if (d < bd && d > 4 && (a.kind === 'car' || a.kind === 'hatch')) { bd = d; best = a; }
    }
    if (best && bd < 40) t.playerImpact(best.x - 2, best.z, 6);
  }
  const t0 = performance.now();
  t.update(DT, p.x, p.z, p.yaw, p.v, 10, 'clear');
  ms += performance.now() - t0;
  frames++;
  const now = new Map<number, Seen>();
  for (const a of t.agents) {
    const vis = visible(a.x, a.z);
    const s: Seen = { x: a.x, z: a.z, speed: a.speed, yaw: a.yaw, knock: a.knock, vis, g: (a as { g?: unknown }).g };
    now.set(a.id, s);
    agentFrames++;
    if ((a as { mean?: boolean }).mean && !meanSeen.has(a.id)) { meanSeen.add(a.id); mean++; }
    const prev = last.get(a.id);
    if (!prev) {
      spawned++;
      if (time > 3) {
        if (vis) popIn++;
        else if (visible(a.x, a.z, 270)) popInFar++;
      }
    } else if (a.knock <= 0 && prev.knock <= 0) {
      const step = Math.hypot(a.x - prev.x, a.z - prev.z);
      const err = step - Math.max(a.speed, prev.speed) * DT * 1.6;
      // (Not counting light vehicles the player's car is shoving.)
      if (err > 0.25 && Math.hypot(a.x - p.x, a.z - p.z) > 6) {
        jumps++;
        if (vis && prev.vis) {
          jumpsSeen++;
          worstSeen = Math.max(worstSeen, err);
        }
        if (shifted) handoverJump = Math.max(handoverJump, err);
      }
      worstJump = Math.max(worstJump, err);
      if (Math.abs(Math.atan2(Math.sin(a.yaw - prev.yaw), Math.cos(a.yaw - prev.yaw))) > 0.2) yawSnaps++;
      if (prev.g !== s.g) transfers++;
    }
    if (a.knock <= 0 && cornersIn(a) > 0) inWall++;
    if ((a as { g?: unknown }).g === B) onB++;
    // Road rage: the two cars stand still with the doors open while it lasts.
    if ((a as { rage?: number }).rage! > 0) {
      if (a.speed < 0.05) rageStopped++;
      else rageMoving++;
    }
    // Stuck: standing for a minute for no reason (not a cow, a cart, a wreck or a row).
    const why = ['cow', 'dog', 'chaat', 'thela'].includes(a.kind) || (a as { crashed?: boolean }).crashed || a.stun > 0;
    const st = a.speed < 0.1 && !why ? (stillFor.get(a.id) ?? 0) + DT : 0;
    stillFor.set(a.id, st);
    if (st > 60 && st - DT <= 60) stuckLong++;
  }
  for (const [id, s] of last) if (!now.has(id) && s.vis && time > 3) popOut++;
  last = now;
  if (time > 10) {
    minCount = Math.min(minCount, t.agents.length);
    sumCount += t.agents.length;
    countFrames++;
  }
}

const pct = (n: number, d: number) => `${((100 * n) / Math.max(1, d)).toFixed(2)}%`;
console.log(`${oldPath ? 'OLD ' + oldPath : 'NEW src/city/Traffic.ts'}: 6 min at 60 fps ${mapZone ? `on the ${mapZone} map, roaming its roads` : '(4 min laps, 1 min across the seam, 1 min parked)'}`);
console.log(`  vehicles: ${spawned} spawned, ${(sumCount / countFrames).toFixed(0)} on average (fewest ${minCount}), update ${(ms / frames).toFixed(2)} ms/frame`);
console.log(`  jumps (moved >0.25 m more than its speed in a frame): ${jumpsSeen} in view (worst ${worstSeen.toFixed(2)} m), ${jumps} in all ${agentFrames} vehicle-frames (worst ${worstJump.toFixed(2)} m)`);
console.log(`  heading snaps (>11° in one frame, not knocked): ${yawSnaps}`);
console.log(`  footprint in a building (not knocked): ${pct(inWall, agentFrames)} of vehicle-frames (${inWall})`);
console.log(`  appeared in plain view (<200 m, line of sight): ${popIn}; in view 200-270 m: ${popInFar}; vanished in plain view: ${popOut}`);
if (isNew) {
  console.log(`  rough drivers: ${mean} of ${spawned} (${pct(mean, spawned)} of all; only cars, autos, bikes and tempos can be)`);
  console.log(`  crashes: ${crashes}; road rage: ${rages.length} (${rages.map((r) => `${r.spots.length} at ${r.at.toFixed(0)} s`).join(', ')})`);
  console.log(`  during a row: stopped ${rageStopped} vehicle-frames, moving ${rageMoving}; fighter spots inside buildings: ${badSpot}`);
  if (!mapZone) console.log(`  across the seam: ${transfers} vehicles drove from one map's roads onto the other's; vehicle-frames on B's roads ${onB}; worst jump at the handover ${handoverJump.toFixed(2)} m`);
}
console.log(`  standing still a minute for no reason: ${stuckLong}`);
console.log(`  honks: ${honks}`);
