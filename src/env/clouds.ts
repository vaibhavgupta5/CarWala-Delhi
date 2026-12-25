import * as THREE from 'three/webgpu';

const N = 512;

/**
 * The clouds' shape as one repeating picture (made once, at start): heaped, billowy noise, evened out
 * so that a value v means "v of the sky is thinner than this". The sky reads it a few times instead of
 * working the noise out for every pixel of every frame.
 */
export function cloudTexture() {
  // Gradient noise on a lattice that repeats after `p` cells.
  const perm = new Uint8Array(512);
  let s = 90217;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1)), t = perm[i];
    perm[i] = perm[j];
    perm[j] = t;
  }
  for (let i = 0; i < 256; i++) perm[256 + i] = perm[i];
  const gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    gx[i] = Math.cos((i / 256) * Math.PI * 2);
    gy[i] = Math.sin((i / 256) * Math.PI * 2);
  }
  const out = new Float32Array(N * N);
  let amp = 1;
  for (const p of [4, 8, 16, 32, 64, 128]) {
    const step = p / N;
    for (let y = 0, o = 0; y < N; y++) {
      const fy = y * step, y0 = Math.floor(fy), ty = fy - y0, y1 = (y0 + 1) % p, v = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
      for (let x = 0; x < N; x++, o++) {
        const fx = x * step, x0 = Math.floor(fx), tx = fx - x0, x1 = (x0 + 1) % p, u = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
        const a = perm[perm[x0] + y0], b = perm[perm[x1] + y0], c = perm[perm[x0] + y1], d = perm[perm[x1] + y1];
        const na = gx[a] * tx + gy[a] * ty, nb = gx[b] * (tx - 1) + gy[b] * ty;
        const nc = gx[c] * tx + gy[c] * (ty - 1), nd = gx[d] * (tx - 1) + gy[d] * (ty - 1);
        const top = na + (nb - na) * u, n = top + (nc + (nd - nc) * u - top) * v;
        // The big shapes are plain noise; the small ones are creased (|n|), which heaps them up like cauliflower.
        out[o] += amp * (p < 16 ? n : 0.32 - Math.abs(n) * 1.5);
      }
    }
    amp *= p < 16 ? 0.62 : 0.52;
  }
  // Evened out by rank.
  let lo = Infinity, hi = -Infinity;
  for (const v of out) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const B = 4096, bins = new Uint32Array(B), k = (B - 1) / (hi - lo);
  for (const v of out) bins[((v - lo) * k) | 0]++;
  const rank = new Uint8Array(B);
  for (let i = 0, sum = 0; i < B; i++) {
    sum += bins[i];
    rank[i] = Math.round((sum / out.length) * 255);
  }
  const px = new Uint8Array(N * N);
  for (let i = 0; i < px.length; i++) px[i] = rank[((out[i] - lo) * k) | 0];
  const t = new THREE.DataTexture(px, N, N, THREE.RedFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
