/// <reference lib="webworker" />
import { parseTile } from './tileFormat';

/** Fetches and parses map tiles off the main thread; the buffer is transferred, not copied. */
self.onmessage = async (e: MessageEvent<{ key: string; url: string; at: [number, number] }>) => {
  const { key, url, at } = e.data;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const data = parseTile(key, await res.arrayBuffer(), at);
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, data }, [data.buffer]);
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: false, key, error: String(err) });
  }
};
