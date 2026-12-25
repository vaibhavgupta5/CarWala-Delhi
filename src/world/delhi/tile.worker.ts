/// <reference lib="webworker" />
import { buffersOf, packStreets, parseTile } from './tileFormat';

/** Fetches, parses and packs map tiles off the main thread; the buffers are transferred, not copied. */
self.onmessage = async (e: MessageEvent<{ key: string; url: string; at: [number, number]; roles: number[] }>) => {
  const { key, url, at, roles } = e.data;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const data = packStreets(parseTile(key, await res.arrayBuffer(), at), roles);
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, data }, buffersOf(data));
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: false, key, error: String(err) });
  }
};
