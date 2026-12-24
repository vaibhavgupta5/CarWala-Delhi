// Checks the WASM ABI the browser uses: loads the built module in Node and drives it.
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const bytes = readFileSync(new URL('../src/sim/generated/carwala_sim.wasm', import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const ex = instance.exports;
const DT = 1 / 120;
ex.sim_init(DT);
assert.equal(ex.sim_state_len(), 72, 'STATE_LEN matches src/sim/SimBridge.ts');
assert.equal(ex.sim_car_info_len(), 17, 'CAR_INFO_LEN matches src/sim/SimBridge.ts');
const state = () => new Float32Array(ex.memory.buffer, ex.sim_state_ptr(), 72);
const SPEED = 8, CONTACTS = 13;
const run = (s) => { for (let i = 0; i < s / DT; i++) ex.sim_step(); };

ex.sim_add_box(5, 1, 1, 0, 1, 40, 0, 0, 0, 1, 0); // asphalt wall, face at z = 39
run(2);
assert.equal(state()[CONTACTS], 4, 'all four wheels on the ground');
ex.sim_set_input(1, 0, 0, 0);
run(3);
const kmh = state()[SPEED] * 3.6;
assert.ok(kmh > 40, `accelerates (${kmh.toFixed(1)} km/h after 3 s)`);
run(4);
const stoppedAt = state()[2];
assert.ok(stoppedAt < 40, `wall stops the car (z = ${stoppedAt.toFixed(1)})`);
ex.sim_reset_car();
assert.ok(Math.abs(state()[2]) < 0.01, 'reset returns to spawn');
console.log(`sim smoke OK: ${kmh.toFixed(1)} km/h after 3 s, wall at z=39 stopped the car at z=${stoppedAt.toFixed(1)}`);

// Tuning parameters: metadata parses and values round-trip.
const json = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ex.sim_params_json_ptr(), ex.sim_params_json_len()));
const params = JSON.parse(json);
assert.equal(params.length, ex.sim_param_count(), 'param metadata matches count');
const mass = params.findIndex((p) => p.key === 'mass');
ex.sim_param_set(mass, 1500);
assert.equal(ex.sim_param_get(mass), 1500, 'param set/get');
console.log(`params OK: ${params.length} tunables in ${new Set(params.map((p) => p.group)).size} groups`);
