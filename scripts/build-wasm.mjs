// Builds the Rust simulation crate to WASM and copies it where Vite imports it from.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const crate = join(root, 'crates', 'carwala-sim');
// The file is committed (Vercel can't build Rust), so keep this machine's folder names out of its panic messages.
const rustflags = `target.wasm32-unknown-unknown.rustflags=[${JSON.stringify(`--remap-path-prefix=${homedir()}=~`)}]`;
execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '--config', rustflags], {
  cwd: crate,
  stdio: 'inherit',
});
const src = join(crate, 'target', 'wasm32-unknown-unknown', 'release', 'carwala_sim.wasm');
const dst = join(root, 'src', 'sim', 'generated', 'carwala_sim.wasm');
mkdirSync(dirname(dst), { recursive: true });
copyFileSync(src, dst);
console.log(`carwala_sim.wasm → src/sim/generated (${(statSync(dst).size / 1024).toFixed(0)} KiB)`);
