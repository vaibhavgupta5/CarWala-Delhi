/**
 * Exports every model of the game to models/<group>/<id>.glb, takes their pictures for docs/images/models/
 * and writes docs/MODELS.md.
 *
 *   node scripts/models/export.ts                      everything
 *   node scripts/models/export.ts vehicles/thar people a model, a whole group
 *   node scripts/models/export.ts --pictures           only the pictures, from the .glb files that are there
 *   node scripts/models/export.ts --sheets vehicles    only a group's contact sheet
 *   node scripts/models/export.ts --page               only docs/MODELS.md
 *
 * Needs a Chromium browser: set CHROME to its path if it isn't found. It runs without a window.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { page as writePage } from './page.ts';
import { GROUPS } from './catalogue.ts';

process.chdir(join(import.meta.dirname, '../..'));
const args = process.argv.slice(2), only = args.filter((a) => !a.startsWith('--')), flag = (n: string) => args.includes(`--${n}`);
const wanted = GROUPS.flatMap((g) => g.items.filter((i) => !only.length || only.includes(g.id) || only.includes(`${g.id}/${i.id}`)).map((i) => ({ g, i })));
if (flag('page')) (writePage(), process.exit(0));

const CHROME = process.env.CHROME ?? ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave', 'brave-browser'].find((c) => spawnSync('which', [c]).status === 0) ?? '';
if (!CHROME) throw new Error('No Chromium browser found: set CHROME to one');
const tmp = mkdtempSync(join(tmpdir(), 'models-')), port = Number(process.env.CDP_PORT ?? 9384);

// ---- The dev server (or one that is running: BASE) ----
let base = process.env.BASE ?? '', stop = async () => {};
if (!base) {
  const { createServer } = await import('vite'), s = await createServer({ server: { port: 5290, hmr: false }, cacheDir: process.env.VITE_CACHE ?? join(tmp, 'vite'), logLevel: 'error' });
  await s.listen();
  base = `http://localhost:${s.config.server.port}`;
  stop = () => s.close();
}

// ---- A browser, spoken to over its debugging port ----
const chrome = spawn(CHROME, ['--headless=new', '--mute-audio', `--remote-debugging-port=${port}`, `--user-data-dir=${join(tmp, 'profile')}`, '--use-angle=default', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' });
for (const q of ['SIGTERM', 'SIGINT'] as const) process.on(q, () => (chrome.kill(), process.exit(1)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let ws: WebSocket | null = null;
for (let i = 0; i < 60 && !ws; i++) {
  await sleep(250);
  const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null) as { type: string; webSocketDebuggerUrl: string }[] | null, t = list?.find((q) => q.type === 'page');
  if (t) ws = new WebSocket(t.webSocketDebuggerUrl);
}
if (!ws) throw new Error('the browser did not start');
await new Promise((r) => ws!.addEventListener('open', r, { once: true }));
let n = 0, over = false;
ws.addEventListener('close', () => { if (!over) (console.error('the browser went away'), process.exit(1)); });
const waiting = new Map<number, (v: { result?: any; error?: { message: string } }) => void>(); // eslint-disable-line @typescript-eslint/no-explicit-any
ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id) (waiting.get(m.id)?.(m), waiting.delete(m.id));
  else if (m.method === 'Runtime.exceptionThrown') console.error('page:', m.params.exceptionDetails.exception?.description?.slice(0, 400));
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.error('page:', m.params.args.map((a: { value?: string; description?: string }) => a.value ?? a.description).join(' ').slice(0, 400));
});
const send = (method: string, params = {}) => new Promise<any>((ok, no) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const id = ++n;
  waiting.set(id, (m) => (m.error ? no(new Error(m.error.message)) : ok(m.result)));
  ws!.send(JSON.stringify({ id, method, params }));
});
const run = async (expression: string) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};

let monuments = '';
/** Opens the studio page. */
async function open() {
  await send('Page.navigate', { url: `${base}/scripts/models/studio.html` });
  for (let i = 0; i < 240 && !(await run('!!window.studio').catch(() => false)); i++) await sleep(250);
  await run('studio.ready.then(() => 1)');
  if (monuments) await run(`studio.setMonuments(${monuments})`);
}
/** Runs something in it; if the dev server reloaded the page meanwhile (a file was saved), once more. */
const studio = async (what: string) => {
  try {
    return await run(what);
  } catch (e) {
    if (!/navigated|studio is not defined|context was destroyed/i.test((e as Error).message)) throw e;
    await open();
    return run(what);
  }
};

const save = (f: string, s: string) => (mkdirSync(dirname(f), { recursive: true }), writeFileSync(f, Buffer.from(s, 'base64')));
const INDEX = 'models/models.json';
type Info = { file: string; bytes: number; triangles: number; vertices: number; size: [number, number, number]; materials: string[]; nodes: string[]; bones: number };
const index: Record<string, Info> = existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, 'utf8')) : {};
for (const k of Object.keys(index)) if (!GROUPS.some((g) => g.items.some((i) => `${g.id}/${i.id}` === k))) delete index[k];
let failed = 0;
try {
  await send('Runtime.enable');
  await send('Page.enable');
  await open();
  if (!flag('pictures') && !flag('sheets')) {
    if (wanted.some((w) => w.g.id === 'landmarks')) {
      const f = join(tmp, 'landmarks.json'), r = spawnSync(process.execPath, ['scripts/models/landmarks.ts', f], { encoding: 'utf8' });
      if (r.status) throw new Error(r.stderr);
      monuments = readFileSync(f, 'utf8');
      await run(`studio.setMonuments(${monuments})`);
    }
    for (const { g, i } of wanted) {
      if (g.given) continue;
      const file = `models/${g.id}/${i.id}.glb`;
      try {
        const r = await studio(`studio.make(${JSON.stringify(g.id)}, ${JSON.stringify(i.id)})`);
        save(file, r.glb);
        const size = r.max.map((v: number, k: number) => Math.round((v - r.min[k]) * 100) / 100), bytes = Buffer.from(r.glb, 'base64').length;
        index[`${g.id}/${i.id}`] = { file, bytes, triangles: r.tris, vertices: r.verts, size, materials: r.materials, nodes: r.nodes.filter((q: string) => !/^(mesh_|AuxScene)/.test(q)), bones: r.bones };
        writeFileSync(INDEX, `${JSON.stringify(Object.fromEntries(Object.entries(index).sort()), null, 1)}\n`);
        console.log(`${file}  ${r.tris} triangles, ${size.join(' x ')} m, ${(bytes / 1024).toFixed(0)} KB, ${r.materials.length} materials${r.required.length ? `, needs ${r.required}` : ''}${r.bad.length ? `  PROBLEM: ${r.bad.join('; ')}` : ''}`);
        if (r.bad.length) failed++;
      } catch (e) {
        failed++;
        console.error(`${file}  FAILED: ${(e as Error).message.slice(0, 500)}`);
      }
    }
  }
  if (!flag('no-pictures')) {
    const VIEW: Record<string, object> = JSON.parse(readFileSync(join(import.meta.dirname, 'views.json'), 'utf8'));
    const glb = (g: string, i: string) => `${JSON.stringify(readFileSync(`models/${g}/${i}.glb`).toString('base64'))}`;
    if (!flag('sheets')) for (const { g, i } of wanted) {
      if (g.singles && !g.singles.includes(i.id)) continue;
      if (!existsSync(`models/${g.id}/${i.id}.glb`)) continue;
      const o = { w: 1200, h: 750, ...VIEW[g.id], ...VIEW[`${g.id}/${i.id}`] };
      save(`docs/images/models/${g.id}/${i.id}.webp`, await studio(`studio.shoot(${glb(g.id, i.id)}, ${JSON.stringify(o)})`));
    }
    for (const g of GROUPS) {
      const items = g.items.filter((i) => existsSync(`models/${g.id}/${i.id}.glb`));
      if (!g.sheet || !items.length || (only.length && !only.includes(g.id))) continue;
      const cells = items.map((i) => `{ glb: ${glb(g.id, i.id)}, name: ${JSON.stringify(i.name)}, ...${JSON.stringify({ ...VIEW[g.id], ...VIEW[`${g.id}/${i.id}`] })} }`);
      save(`docs/images/models/${g.id}.webp`, await studio(`studio.sheet([${cells}], ${g.sheet}, { w: ${g.sheet > 4 ? 360 : g.sheet > 2 ? 440 : 700}, h: ${g.id === 'people' ? 460 : g.sheet > 4 ? 250 : g.sheet > 2 ? 300 : 320} })`));
    }
  }
  writePage();
} finally {
  over = true;
  ws.close();
  chrome.kill();
  await stop();
  await sleep(300);
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'done');
process.exit(failed ? 1 : 0);
