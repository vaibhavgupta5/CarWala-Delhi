/** Map files asked for early (while the engine and the street textures are still being set up), by URL. */
const early = new Map<string, Promise<unknown>>();

async function get(url: string) {
  // (The built game has the roads as a .bin, which the build stores compressed; see vite.config.ts.)
  const res = await fetch(import.meta.env.PROD ? url.replace('world.json', 'world.bin') : url);
  if (!res.ok) throw new Error(`${url}: ${res.status} (run \`npm run map\`)`);
  return (await res.json()) as unknown;
}

/** Starts fetching a map's manifest and roads, for `mapJson` to pick up. */
export function prefetchMap(zone: string) {
  for (const f of ['manifest', 'world']) {
    const url = `/maps/${zone}/${f}.json`;
    const p = get(url);
    p.catch(() => early.delete(url)); // asked for again (and reported) when it is needed
    early.set(url, p);
  }
}

/** A map file, from the early fetch if there was one. */
export function mapJson<T>(url: string): Promise<T> {
  const p = early.get(url);
  early.delete(url);
  return (p ?? get(url)) as Promise<T>;
}
