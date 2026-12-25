// Module hooks for scripts/traffic-sim.ts: resolves the game's extensionless imports to .ts files,
// compiles TypeScript the strip-only loader can't run (constructor parameter properties) with the
// bundler's own TypeScript transform (rolldown, from Vite), and swaps the NPC models (src/city/meshes.ts, which pulls in every car
// model) for plain boxes (unless globalThis.realMeshes is set).
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { transformSync } from 'rolldown/experimental';
import { fileURLToPath, pathToFileURL } from 'node:url';

const stub = new URL('./traffic-sim-meshes.ts', import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) {
    // Race rivals (scripts/race-bots.ts): no car models.
    if (ctx.parentURL?.includes('/src/game/RaceBots') && (spec === '../net/VisualCar' || spec === '../car/CarView' || spec === '../city/Gangs')) return { url: new URL('./race-bots-stub.ts', import.meta.url).href, shortCircuit: true, format: 'module' };
    if (spec.endsWith('.wasm?url')) return { url: `data:text/javascript,export default ''`, shortCircuit: true, format: 'module' };
    if (ctx.parentURL?.includes('/src/city/') && (spec === './meshes' || spec === './meshes.ts') && !globalThis.realMeshes) return { url: stub, shortCircuit: true, format: 'module' };
    if ((spec.startsWith('./') || spec.startsWith('../')) && !/\.[cm]?[jt]s$/.test(spec) && ctx.parentURL) {
      const p = fileURLToPath(new URL(spec, ctx.parentURL));
      if (existsSync(`${p}.ts`)) return { url: pathToFileURL(`${p}.ts`).href, shortCircuit: true, format: 'module' };
      if (existsSync(`${p}/index.ts`)) return { url: pathToFileURL(`${p}/index.ts`).href, shortCircuit: true, format: 'module' };
    }
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    if (!url.startsWith('file:') || !url.endsWith('.ts')) return next(url, ctx);
    const src = readFileSync(fileURLToPath(url), 'utf8');
    const out = transformSync(fileURLToPath(url), src, { lang: 'ts' });
    if (out.errors?.length) throw new Error(`${url}: ${out.errors.map((e) => e.message).join('; ')}`);
    return { format: 'module', source: out.code, shortCircuit: true };
  },
});
