import { defineConfig, type Connect, type Plugin } from 'vite';
import { readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { join, normalize, resolve } from 'node:path';
import { packWorld } from './src/world/packWorld';

// /api and /ws go to the multiplayer server (`npm run server`) in development.
const server = process.env.CARWALA_SERVER ?? 'http://localhost:8787';

const zip = promisify(gzip);
const brotli = promisify(brotliCompress);
const br = (b: Buffer, quality: number) =>
  brotli(b, { params: { [constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } });

/** Files worth compressing on the wire (images and audio are compressed already). */
const COMPRESSIBLE = /\.(js|mjs|css|html|json|bin|wasm|svg)$/;
/**
 * `CARWALA_PACK=inplace` (set by vercel.json) is for hosts that ignore `.br` / `.gz` copies and
 * don't compress `.bin` files themselves: the build writes no copies, and the maps, cars, people
 * and traffic `.bin` files hold brotli data under their own names, so the host must send
 * `Content-Encoding: br` for them (vercel.json does). Unset: a `.br` and a `.gz` next to each file.
 * The voice pack stays as it is: its chunks are compressed audio, fetched by byte range.
 */
const INPLACE = process.env.CARWALA_PACK === 'inplace';
const PACKED = /^\/(?:maps\/[\w-]+\/[\w.-]+|cars\/[\w.-]+|people|traffic|planes)\.bin$/;
const TYPES: Record<string, string> = { json: 'application/json', bin: 'application/octet-stream', wasm: 'application/wasm' };

/**
 * Map tiles, map data and the physics WASM sent compressed: brotli when the browser takes it
 * (about a third smaller than gzip on map tiles: Old Delhi is 48 MB raw, 17 MB gzip, 11.5 MB
 * brotli), else gzip. This matters over a phone connection or an ngrok tunnel, and Vite's own
 * servers send these files uncompressed.
 * - Dev server: compressed once per file and kept in memory (brotli at a fast level).
 * - Preview server: uses the `.br` / `.gz` files the build wrote next to each file.
 */
function compressedAssets(): Plugin {
  const cache = new Map<string, { mtime: number; body: Buffer }>();
  const ASSET = /^\/(?:maps\/[\w-]+\/[\w.-]+\.(?:bin|json)|(?:src\/sim\/generated|assets)\/[\w.-]+\.wasm)$/;
  const serve = (root: string, prebuilt: boolean): Connect.NextHandleFunction => async (req, res, next) => {
    const [url, query] = (req.url ?? '').split('?');
    // `?url` / `?import` requests are Vite's own JS module wrappers for the file, not the file.
    if (query !== undefined && /(^|&)(import|url|raw|inline)\b/.test(query)) return next();
    if (!ASSET.test(url)) return next();
    const accept = String(req.headers['accept-encoding'] ?? '');
    const enc = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
    if (!enc) return next();
    const file = normalize(join(root, url));
    if (!file.startsWith(normalize(root))) return next();
    try {
      let body: Buffer;
      if (prebuilt) body = await readFile(`${file}.${enc === 'br' ? 'br' : 'gz'}`);
      else {
        const st = await stat(file);
        const key = `${file}|${enc}`;
        let hit = cache.get(key);
        if (!hit || hit.mtime !== st.mtimeMs) {
          const raw = await readFile(file);
          hit = { mtime: st.mtimeMs, body: enc === 'br' ? await br(raw, 5) : await zip(raw, { level: 6 }) };
          cache.set(key, hit);
        }
        body = hit.body;
      }
      res.setHeader('Content-Type', TYPES[url.split('.').pop()!] ?? 'application/octet-stream');
      res.setHeader('Content-Encoding', enc);
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', prebuilt && url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.setHeader('Content-Length', body.length);
      res.end(body);
    } catch {
      next();
    }
  };
  return {
    name: 'carwala-compressed-assets',
    configureServer(s) {
      s.middlewares.use(serve(s.config.root, false));
      // Map files live in public/ but are requested from the site root.
      s.middlewares.use(serve(join(s.config.root, 'public'), false));
    },
    configurePreviewServer(s) {
      if (INPLACE) {
        // What vercel.json's headers do on Vercel.
        s.middlewares.use((req, res, next) => {
          if (PACKED.test((req.url ?? '').split('?')[0])) res.setHeader('Content-Encoding', 'br');
          next();
        });
        return;
      }
      s.middlewares.use(serve(resolve(s.config.root, s.config.build.outDir), true));
    },
  };
}

/**
 * After a production build:
 * - drops the map builder's debug pictures from dist (about 5 MB per map, never loaded by the game);
 * - writes a brotli `.br` and a gzip `.gz` next to every compressible file, so any static host
 *   (nginx `brotli_static`/`gzip_static`, Caddy `precompressed`, Netlify, Cloudflare) can send them
 *   without compressing on each request. Code gets the slowest, smallest brotli level; map tiles
 *   a slightly faster one, since there are 660 of them.
 * With `CARWALA_PACK=inplace` the `.bin` files are replaced by their brotli data instead (above).
 */
function precompress(): Plugin {
  let outDir = 'dist';
  return {
    name: 'carwala-precompress',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    async closeBundle() {
      const files: string[] = [];
      const walk = async (dir: string) => {
        for (const e of await readdir(dir, { withFileTypes: true })) {
          const p = join(dir, e.name);
          if (e.isDirectory()) await walk(p);
          else if (/\/maps\/[\w-]+\/debug[\w-]*\.svg$/.test(p)) await unlink(p);
          // The game loads the city put together from the parts (maps/delhi), never a part's own lists.
          else if (/\/maps\/(?!delhi\/)[\w-]+\/(?:manifest|world)\.json$/.test(p)) await unlink(p);
          else if (/\/maps\/delhi\/world\.json$/.test(p)) {
            // 10.9 MB of JSON: packed (src/world/packWorld.ts), then compressed like the tiles, also on hosts that take files as they are.
            const q = p.replace(/json$/, 'bin');
            await writeFile(q, packWorld(JSON.parse(await readFile(p, 'utf8'))));
            await unlink(p);
            files.push(q);
          } else if (COMPRESSIBLE.test(p)) files.push(p);
        }
      };
      // A failed build leaves no dist: stay quiet so its own error is the one shown.
      if (!(await stat(outDir).catch(() => null))) return;
      await walk(outDir);
      let raw = 0, brBytes = 0, gzBytes = 0;
      const work = files.slice();
      const one = async () => {
        for (let p = work.pop(); p; p = work.pop()) {
          const b = await readFile(p);
          if (INPLACE) {
            if (!PACKED.test(p.slice(outDir.length).replaceAll('\\', '/'))) continue;
            const packed = await br(b, p.endsWith('world.bin') ? 11 : 9);
            raw += b.length;
            brBytes += packed.length;
            await writeFile(p, packed);
            continue;
          }
          if (b.length < 1024) continue;
          const code = !p.endsWith('.bin');
          const [b1, b2] = await Promise.all([br(b, code ? 11 : 9), zip(b, { level: 9 })]);
          raw += b.length;
          brBytes += b1.length;
          gzBytes += b2.length;
          await Promise.all([writeFile(`${p}.br`, b1), writeFile(`${p}.gz`, b2)]);
        }
      };
      await Promise.all(Array.from({ length: 8 }, one));
      const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
      if (INPLACE) return console.log(`packed .bin files in place: ${mb(raw)} → brotli ${mb(brBytes)}`);
      console.log(`precompressed ${files.length} files: ${mb(raw)} → brotli ${mb(brBytes)}, gzip ${mb(gzBytes)}`);
    },
  };
}

/**
 * The page asks for the big files the start needs as soon as it opens, not when the code that wants
 * them has come down and started. (Low priority: that code goes first.)
 */
function askEarly(): Plugin {
  return {
    name: 'carwala-ask-early',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const sim = Object.keys(ctx.bundle ?? {}).find((f) => /carwala_sim.*\.wasm$/.test(f));
        if (!sim) this.warn('no physics file to ask for early');
        return ['maps/delhi/world.bin', 'maps/delhi/manifest.json', 'people.bin', 'traffic.bin', sim]
          .filter((f) => f)
          .map((f) => ({ tag: 'link', attrs: { rel: 'preload', as: 'fetch', href: `/${f}`, crossorigin: true, fetchpriority: 'low' }, injectTo: 'head' as const }));
      },
    },
  };
}

export default defineConfig({
  // Vercel serves files only: unless VITE_SERVER names a game server, the game there leaves online play out.
  define: { 'import.meta.env.VITE_NO_SERVER': JSON.stringify(process.env.VERCEL && !process.env.VITE_SERVER ? '1' : '') },
  plugins: [compressedAssets(), askEarly(), precompress()],
  server: {
    port: 5180,
    strictPort: true,
    // Lets an ngrok tunnel (`ngrok http 5180`) reach the dev server.
    allowedHosts: ['.ngrok-free.app', '.ngrok-free.dev', '.ngrok.app', '.ngrok.dev', '.ngrok.io'],
    proxy: {
      '/api': server,
      '/ws': { target: server.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    // three.js is most of the code and changes far less often than the game: its own chunk stays
    // cached across game updates.
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]/, priority: 2 },
            { name: 'vendor', test: /node_modules[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
});
