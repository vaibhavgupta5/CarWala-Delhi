/** A canvas that swallows everything: the car code draws its textures on load, and the baker only wants the shapes. */
const ctx: any = new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' || k === 'createImageData' ? (...a: number[]) => ({ data: new Uint8ClampedArray(4 * (a.at(-2) ?? 1) * (a.at(-1) ?? 1)) }) : () => ctx), set: () => true });
(globalThis as any).document ??= { createElement: () => ({ getContext: () => ctx, width: 1, height: 1, style: {} }) };
export {};
