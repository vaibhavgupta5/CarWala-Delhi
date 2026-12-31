/**
 * Does a change make the game slower? Compares this folder with another copy of the game (main, in CI).
 *
 *   node scripts/perf-compare.ts ../main            everything (first, in both: CARWALA_PACK=inplace npm run build:web)
 *   node scripts/perf-compare.ts ../main size cpu   only these parts: size, cpu, draw
 *
 * - size: what a player downloads before the game starts (code, styles, physics), compressed, and the whole build.
 * - cpu:  milliseconds per frame the crowd and the traffic take, and what they leave for the garbage collector. The
 *         same seeded runs in both copies, in turns, so a busy machine slows both.
 * - draw: draw calls, triangles, meshes and textures at fixed places, in a real browser.
 *
 * It does not measure the frame rate. CI has no graphics card, so a number from there would mean nothing: press F3 in
 * the game for that. But more to draw, more to compute and more to download is what makes it drop.
 *
 * Leaves with an error if something grew past its limit below. The table also goes to the pull request's summary.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

/** How much more than main is too much (a part of it), and how much is not worth a word whatever the part. */
const LIMITS = {
  size: { most: 0.03, least: 5 }, // (kB)
  build: { most: 0.03, least: 1 }, // (MB)
  cpu: { most: 0.2, least: 0.05 }, // (ms: shared machines differ by a tenth from run to run)
  garbage: { most: 0.25, least: 1 }, // (kB per frame)
  draw: { most: 0.05, least: 8 },
  triangles: { most: 0.08, least: 10 }, // (thousands; the same version differs by up to 5% from one visit to the next)
  memory: { most: 0.05, least: 10 }, // (meshes, textures)
};
type Limit = keyof typeof LIMITS;
/** Vercel's free plan takes no more than 100 MB from the command line: past this the site can no longer be put live. */
const CAP = 99;
interface Row { what: string; unit: string; main: number; now: number; limit: Limit }

const [mainDir, ...parts] = process.argv.slice(2);
if (!mainDir || !existsSync(join(mainDir, 'package.json'))) {
  console.log('Which copy to compare with? node scripts/perf-compare.ts ../main');
  process.exit(2);
}
const MAIN = resolve(mainDir), NOW = process.cwd();
const wants = (part: string) => !parts.length || parts.includes(part);
const rows: Row[] = [];
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

// ---- Size
function sizes(dir: string) {
  const dist = join(dir, 'dist');
  if (!existsSync(dist)) throw new Error(`${dist} is missing: run npm run build:web there first`);
  let first = 0, all = 0;
  for (const f of readdirSync(dist, { recursive: true, encoding: 'utf8' })) {
    const path = join(dist, f), s = statSync(path);
    if (!s.isFile()) continue;
    all += s.size;
    if (/\.(js|css|wasm)$/.test(f)) first += gzipSync(readFileSync(path)).length;
  }
  return { first: first / 1000, all: all / 1e6 };
}
if (wants('size')) {
  const a = sizes(MAIN), b = sizes(NOW);
  rows.push({ what: 'Code, styles and physics, compressed', unit: 'kB', main: a.first, now: b.first, limit: 'size' });
  rows.push({ what: 'Whole build', unit: 'MB', main: a.all, now: b.all, limit: 'build' });
}

// ---- Work per frame
const run = (dir: string, args: string[]) =>
  new Promise<string>((done) => {
    const p = spawn(process.execPath, args, { cwd: dir });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', () => done(out));
  });
const SIMS: { args: string[]; read: { what: string; unit: string; re: RegExp; limit: Limit }[] }[] = [
  {
    args: ['scripts/crowd-sim.ts', 'central', '1'],
    read: [
      { what: 'Crowd', unit: 'ms a frame', re: /crowd\.update: ([0-9.]+) ms/, limit: 'cpu' },
      { what: 'Crowd, garbage', unit: 'kB a frame', re: /allocates[^0-9]*([0-9.]+) kB/i, limit: 'garbage' },
    ],
  },
  {
    args: ['--import', './scripts/traffic-sim-hooks.mjs', 'scripts/traffic-sim.ts'],
    read: [{ what: 'Traffic', unit: 'ms a frame', re: /update ([0-9.]+) ms\/frame/, limit: 'cpu' }],
  },
];
if (wants('cpu'))
  for (const { args, read } of SIMS) {
    const got: Record<string, string[]> = { [MAIN]: [], [NOW]: [] };
    // (In turns, and mirrored: neither copy always runs on the warmer machine.)
    for (const dir of [MAIN, NOW, NOW, MAIN, MAIN, NOW]) got[dir].push(await run(dir, args));
    for (const { what, unit, re, limit } of read) {
      const of = (dir: string) => got[dir].map((o) => Number(o.match(re)?.[1])).filter(Number.isFinite);
      const a = of(MAIN), b = of(NOW);
      if (a.length && b.length) rows.push({ what, unit, main: median(a), now: median(b), limit });
      else console.log(`(${what}: no number in what the script printed)`);
    }
  }

// ---- What is drawn
/** Fixed places to stand (fast-travel spots, by name). */
const PLACES = ['India Gate', 'Chandni Chowk', 'Connaught Place', 'Terminal 3'];

/** A browser without a window (a tiny one: a processor draws it, and as much is drawn whatever the size), spoken to over its debugging port: `js` runs in the page, and may wait. */
async function browser(url: string) {
  const exe = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/opt/brave-bin/brave'].find((p) => p && existsSync(p));
  if (!exe) throw new Error('no Chrome found: set CHROME to its path');
  const profile = mkdtempSync(join(tmpdir(), 'carwala-perf-'));
  const p = spawn(exe, ['--headless=new', '--mute-audio', '--no-first-run', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const until = async <T>(f: () => T | Promise<T>, s: number, what: string): Promise<NonNullable<T>> => {
    for (const end = Date.now() + s * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
      const v = await Promise.resolve().then(f).catch(() => null);
      if (v) return v;
    }
    throw new Error(`waited ${s} s for ${what}`);
  };
  const port = await until(() => readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0], 30, 'the browser');
  const tab = await until(async () => ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]).find((t) => t.type === 'page'), 20, 'its tab');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const waiting = new Map<number, (m: { result?: { result?: { value?: unknown }; exceptionDetails?: { exception?: { description?: string }; text: string } } }) => void>();
  ws.addEventListener('message', (e) => { const m = JSON.parse(String(e.data)); waiting.get(m.id)?.(m); waiting.delete(m.id); });
  const send = (method: string, params: object) => new Promise<Parameters<NonNullable<ReturnType<typeof waiting.get>>>[0]>((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expression: string) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result?.result?.value;
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 180, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  return {
    js, until,
    async close() { ws.close(); const gone = new Promise((r) => p.once('close', r)); p.kill(); await gone; rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); },
  };
}

async function drawn(dir: string, port: number) {
  // (The development server: a finished build keeps `window.carwala` to itself.)
  const server: ChildProcess = spawn(process.execPath, [join(dir, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort'], { cwd: dir, stdio: 'ignore' });
  let b: Awaited<ReturnType<typeof browser>> | null = null;
  try {
    for (let i = 0; i < 40 && !(await fetch(`http://localhost:${port}/`).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 250));
    b = await browser(`http://localhost:${port}/?webgl`);
    const { js, until } = b;
    await until(() => js('!!window.carwala?.menu'), 240, 'the game');
    // An empty city at a fixed hour, at full resolution: what is left to count is the same every time.
    await js(`Object.assign(carwala.save.data.settings, { quality: 'high', dynamicRes: false, weather: 'clear', timeScale: 0, trafficDensity: 0, crowdDensity: 0 }), carwala.game.applySettings()`);
    const out: { place: string; draws: number; triangles: number; meshes: number; textures: number }[] = [];
    for (const place of PLACES) {
      const got = await js(`(${count})(${JSON.stringify(place)})`) as { draws: number; triangles: number; meshes: number; textures: number } | string;
      if (typeof got === 'string') console.log(`(${place}: ${got})`);
      else out.push({ place, ...got });
    }
    return out;
  } finally {
    await b?.close();
    server.kill();
  }
}

/** Runs in the page: stands at a place until nothing more loads, then counts what a frame draws. */
const count = String(async (place: string) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { game, renderer } = (window as any).carwala;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const s = game.world.spawns.find((p: { name: string }) => p.name === place);
  if (!s) return `no such place; there are ${game.world.spawns.map((p: { name: string }) => p.name).join(', ')}`;
  // The camera stands still behind the spot. (The menu's own goes slowly round the car: a different view every time.)
  const cam = game.camera, post = game.post, draw = post.still ?? post.render, fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
  post.still = draw;
  cam.position.set(s.x - fx * 8, s.y + 2.5, s.z - fz * 8);
  cam.lookAt(s.x + fx * 20, s.y + 1, s.z + fz * 20);
  const at = cam.position.clone(), way = cam.quaternion.clone();
  post.render = () => { cam.position.copy(at); cam.quaternion.copy(way); cam.updateMatrixWorld(); return draw.call(post); };
  await game.teleport(s.x, s.y, s.z, s.yaw, place);
  let still = 0, last = '';
  for (const end = performance.now() + 90_000; still < 4; ) {
    if (performance.now() > end) return 'still loading after 90 s';
    await wait(500);
    const { loaded, pending, fetching } = game.world.stats, now = `${loaded}`;
    still = !pending && !fetching && now === last ? still + 1 : 0;
    last = now;
  }
  // The least of some frames: now and then one draws the shadows afresh as well.
  let draws = Infinity, triangles = Infinity;
  const { render, memory } = renderer.info;
  for (let i = 0; i < 12; i++) {
    await new Promise(requestAnimationFrame);
    if (!render.drawCalls) continue;
    draws = Math.min(draws, render.drawCalls);
    triangles = Math.min(triangles, render.triangles);
  }
  return { draws, triangles, meshes: memory.geometries, textures: memory.textures };
});

if (wants('draw')) {
  const a = await drawn(MAIN, 5291), b = await drawn(NOW, 5292);
  for (const m of a) {
    const n = b.find((x) => x.place === m.place);
    if (!n) continue;
    rows.push({ what: `${m.place}: draw calls`, unit: '', main: m.draws, now: n.draws, limit: 'draw' });
    rows.push({ what: `${m.place}: triangles`, unit: 'thousand', main: m.triangles / 1000, now: n.triangles / 1000, limit: 'triangles' });
    rows.push({ what: `${m.place}: meshes and textures in memory`, unit: '', main: m.meshes + m.textures, now: n.meshes + n.textures, limit: 'memory' });
  }
}

// ---- The verdict
const say = (n: number) => (n >= 100 ? Math.round(n).toLocaleString('en') : n.toFixed(n < 10 ? 2 : 1));
let failed = 0;
const lines = rows.map((r) => {
  const more = r.now - r.main, part = r.main ? more / r.main : 0, { most, least } = LIMITS[r.limit];
  const bad = (more > least && part > most) || (r.limit === 'build' && r.now > CAP && more > 0);
  if (bad) failed++;
  return `| ${bad ? '❌' : '✅'} | ${r.what} | ${say(r.main)} ${r.unit} | ${say(r.now)} ${r.unit} | ${part >= 0 ? '+' : ''}${(part * 100).toFixed(1)}% | +${Math.round(most * 100)}%${r.limit === 'build' ? `, ${CAP} MB` : ''} |`;
});
const table = ['| | What | main | This change | Difference | Limit |', '| --- | --- | --- | --- | --- | --- |', ...lines].join('\n');
const verdict = failed ? `**${failed} of ${rows.length} grew too much.** If that is worth it, say why in the pull request.` : `**Nothing got heavier than it may.** (${rows.length} numbers)`;
console.log(`${table}\n\n${verdict.replaceAll('*', '')}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Is the game heavier?\n\n${table}\n\n${verdict}\n\nNot the frame rate: CI has no graphics card. For anything drawn, please add F3 numbers from before and after.\n`);
process.exit(failed || !rows.length ? 1 : 0);
