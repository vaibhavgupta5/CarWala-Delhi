# Carwala — Delhi Open-World Racing (Browser)

Plan v1 · 17 Dec 2026 · Single-player first, multiplayer only after single-player is "perfect".

---

## 1. What the big games use, and what the browser allows

| Game | Engine / language | Physics |
|---|---|---|
| Forza Horizon | ForzaTech, in-house C++ (native) | Custom tire model, very high-rate physics |
| Need for Speed (recent) | Frostbite, C++ (native) | Arcade-leaning custom |
| Assetto Corsa / BeamNG | In-house C++ (BeamNG adds Lua + soft-body) | Sim-grade |
| Slow Roads (browser) | three.js + WebGL, custom minimal physics | Hand-written, "every shortcut" |
| M/DRIVE, NightClub Drift (browser) | three.js (WebGPU) + Rapier | Raycast vehicle |
| Drift Hunters / Madalin (browser) | Unity WebGL (C# → WASM) | Unity/PhysX |

**What this tells us:** the AAA games use C++ because they ship native binaries. In a browser, the
code you write runs as either JavaScript or WebAssembly (WASM). Both C++ and Rust compile to WASM,
so the real question is which ecosystem is better *for the web*.

### Honest ceiling on graphics
Forza-level visuals at 60 fps across a whole dense city is not achievable in a browser on typical
hardware. What *is* achievable: a hero car that looks close to Forza (clear-coat paint, real
reflections, good lighting), with a city that is dense but cheaper per object. The plan aims for
"looks great on the car and the street you're on, scales down gracefully everywhere else".

## 2. Chosen stack

| Layer | Choice | Why |
|---|---|---|
| Simulation core | **Rust → WASM** (`carwala-sim` crate) | Vehicle physics, collisions, later traffic AI. Rust over C++ because the best physics engine for the web (Rapier) is native Rust, `wasm-bindgen` is the most mature WASM toolchain, and **the same crate runs natively on the multiplayer server** to validate cars and replay races. |
| Physics engine | **Rapier 3D** (native Rust, SIMD WASM build, deterministic mode) | Stable, deterministic across platforms, proven for browser raycast vehicles. Our own tire/drivetrain model sits on top. |
| Rendering | **three.js `WebGPURenderer`** (auto-falls back to WebGL2) + TSL shaders | Largest ecosystem, WebGPU now shipping in Chrome/Edge/Safari/Firefox (Firefox Linux/Android still partial → WebGL2 fallback covers it). |
| Game code, UI, audio | **TypeScript**, Vite, HTML/CSS overlay (Preact if menus grow), Web Audio | Fast iteration; UI in DOM is cheaper than in-canvas UI. |
| Background work | Web Workers | Map tile meshing, traffic AI, asset decoding off the main thread. |
| Assets | glTF + meshopt/Draco, KTX2 (Basis) textures, streamed tiles | Small downloads, GPU-compressed textures. |
| Map data | OpenStreetMap (Overpass extract) → offline build pipeline | Real street layout. ODbL licence: credit "© OpenStreetMap contributors" in-game. |
| Save (single-player) | IndexedDB, with export/import of the save file | No login needed. |
| Multiplayer (later) | Rust server (tokio) over **WebTransport** datagrams, WebSocket fallback | WebTransport is Baseline 2026; unreliable datagrams suit car positions. |

**Rejected:** Unity WebGL (large download, slow start, weak on mobile); Bevy/full-Rust
rendering (big WASM, slow iteration, weaker web asset streaming); Babylon.js (a valid
alternative, kept as plan B if three.js's WebGPU path disappoints).

### Performance budget (the rule everything is measured against)
- 60 fps on a mid-range laptop iGPU at "Medium"; 30 fps floor on "Low" for phones.
- Frame: physics ≤ 2 ms (120 Hz fixed step, interpolated render), game logic ≤ 2 ms, render ≤ 10 ms.
- ≤ ~1,500 draw calls (instancing + merged tiles); zero allocations inside the game loop.
- First drive within ~15 MB download; everything else streams.
- Dynamic resolution scaling to hold frame rate; Low / Medium / High / Ultra presets.

## 3. Things to decide before we build (flagged)

1. **Car designs — "rename slightly" won't protect us.** Car makers enforce trademarks *and*
   trade dress (the shape of the car itself). A renamed but recognisable car is still
   infringing, which is why every racing game pays for licences. Recommendation: original cars
   designed in the spirit of real segments (Indian hatchback, sedan, SUV, muscle, rally, JDM-style).
   Real manufacturer blueprints should not be used.
2. **Taj Mahal is in Agra, ~200 km from Delhi.** Options: (a) a later "Yamuna Expressway to Agra"
   region; (b) swap for Delhi landmarks (India Gate, Qutub Minar, Lotus Temple, Jama Masjid).
3. **NPC abuse "Delhi style".** Fine in a game, but it affects age rating and store listings.
   Done: a three-level Street language setting (Clean / Dilli / Full gaali 18+, default gaali); group slurs excluded.
4. **Login vs no login.** Single-player saves locally, no login. Multiplayer needs accounts, because a
   local coin balance is trivially editable. Local saves get migrated on first login.
5. **Dev coin cheat** exists only in development builds (stripped from production at build time).

## 4. Phases

Each phase ends with an exit test. We don't move on until it passes.

### Status (December 2026)

All phases have a working first version. The gaps below are what is still missing against each phase's full scope; none of the exit tests that need human playtesters or real low-end devices have been run yet.

| Phase | Built | Not yet |
| --- | --- | --- |
| 0–1 | Rust/WASM sim, 120 Hz fixed loop, full vehicle model, tuning panel, audio | — |
| 2 | OSM pipeline, 256 m streamed tiles, Red Fort, Lahori Gate, Jama Masjid, street furniture and overhead wires | Elevated metro viaducts |
| 3 | Clear-coat/metallic/matte/pearl/chrome paint, sun from Delhi's latitude, custom sky with clouds and stars, shadows, bloom, colour grade, SMAA with a light sharpen by default or temporal AA (setting), ground-truth ambient occlusion (High/Ultra), 2× canvas textures with 16× anisotropy, quality presets, dynamic resolution (floor 80%), packed crowd instances | Motion blur, cascaded shadows |
| 4 | Traffic of 10 vehicle kinds with loose lanes, overtaking, junction yielding, honking, cows; instanced pedestrians, jaywalking, dodging; Hinglish barks with Clean/Dilli/Full gaali levels and subtitles; per-character voices (Google Translate web TTS in Hindi, pitched per character, with an Online voices toggle; then the Indian browser voice; then a positional formant synthesiser), engine ducking under speech; traffic cars lofted from the player-car bodies and sized to real segments (hatch, compact sedan, compact SUV, MPV, microvan), lofted autos, e-rickshaws, low-floor buses and bikes with riders; pedestrians with shaped torsos and faces, shirt-trousers, kurta-pyjama, turbans and women's kurtas, skin tones and swinging arms; sarees, schoolchildren, elderly with stoop and stick; zebu cows and pariah dogs from breed measurements; fruit thelas and golgappa carts with vendors; momentum-based hits (mass-ratio speed loss, knock, spin, tip-over, pedestrian wrap/forward throw and slide from reconstruction data); thelawala chases | Vertex-animation crowds, recorded voice lines, licensed exact-profile blueprints |
| 5 | Time scale, clear/haze/dust/rain/fog, wet grip in the sim, rain, night lighting and lamps, weather/time change traffic and crowds | Puddle reflections |
| 6 | 9 cars with one-letter-off real names (original bodies, not replicas) sized and profiled from their real references (published specs plus side-view blueprints), incl. the Naruti Omni microvan, all unlocked for now (lofted bodies with arch flares, cabin interiors, per-model faces from each reference car's lamp, grille and tail-lamp cues with no logos, lens lamps, detailed wheels and brakes, shader stripes and shut-lines, live street reflections on High+), paint/finish/rims/spoilers/stripes/ride height/underglow/tint/plate, 8 performance parts plus tyre compounds that change sim parameters, dents and power loss, repairs | Free-form vinyls, full body kits |
| 7 | Coins (pickups, events, near-miss/drift/air bonuses), sprint/circuit/time trial/checkpoint rush/parcel delivery, GTA-style minimap and big map with GPS, route painted on the road as animated chevrons, IndexedDB save with export/import, dev-only coin code | — |
| 8 | Title/pause menus, settings, remappable keys, colour-blind HUD, subtitles, touch controls, perf overlay | Device profiling, playtests, 1-hour soak |
| 9 | Rust server (axum/tokio): name+token accounts, server-side coin ledger, rooms over WebSocket, plausibility checks, interpolated remote cars you can bump | WebTransport, re-simulating with the shared sim on the server, migrating local saves |
| 10 | Room races with server-timed results, leaderboards, ghost replays (local and world best), replay validation | Regional servers |
| 11 | Central Delhi zone: Connaught Place, Janpath, Kartavya Path, India Gate and canopy | Ring Road beyond Old Delhi, Agra / Yamuna Expressway |

### Phase 0 — Foundation
- Repo: Vite + TypeScript app, `carwala-sim` Rust crate built with `wasm-pack`, shared memory
  buffer for car transforms (no per-frame JS↔WASM object churn).
- three.js WebGPU renderer with WebGL2 fallback, fixed-timestep loop with interpolation.
- Perf overlay: fps, frame time split (sim / logic / render), draw calls, memory.
- **Exit:** a box-car drives on a flat test plane at a steady 60 fps; perf overlay works on Chrome + Firefox.

### Phase 1 — Driving feel (the most important phase)
- Raycast suspension (spring, damper, anti-roll bars), weight transfer.
- Tire model: simplified Pacejka with slip ratio + slip angle, per-surface grip (asphalt, wet,
  dirt, broken road, kerb).
- Drivetrain: torque curve, clutch, gearbox (auto/manual), differential, handbrake for drifts.
- Assists: ABS, traction control, stability control (all toggleable).
- Cameras: chase (with smoothing and speed FOV), bumper, hood, cinematic.
- Input: keyboard, gamepad (with analogue steering curves); touch later.
- Engine audio from RPM-layered samples, tire squeal, horn.
- Live tuning panel to tweak every number while driving.
- **Exit:** a test track that feels good with both arcade and sim-leaning presets; drift,
  grip and rally tires feel clearly different.

### Phase 2 — Delhi map pipeline (starter zone)
- Starter zone ~2×2 km: Chandni Chowk, Red Fort, Jama Masjid, Daryaganj, Netaji Subhash Marg.
- Offline pipeline (Node/Rust script): Overpass extract → road graph with lane counts →
  road meshes with markings, footpaths, kerbs, dividers → building footprints extruded with
  Delhi facade kits (shop shutters, signage, balconies, overhead wires) → 256 m tiles as glTF.
- Runtime: tiles stream in/out by distance in a Worker, with colliders and LOD.
- Hand-built hero landmarks: Red Fort walls and Lahori Gate, Jama Masjid.
- Elevated metro viaducts only where the real line is elevated (Chandni Chowk's station is underground).
- **Exit:** drive the whole starter zone with no hitches while streaming, at budget.

### Phase 3 — Graphics realism
- Car paint: clear-coat, metallic flakes, matte, pearl/chameleon; per-car reflection probe.
- Sun position from Delhi's real latitude and in-game time; physical sky; cascaded shadows.
- Post: TAA, GTAO, bloom, motion blur, AgX tone mapping, colour grading.
- Quality presets + dynamic resolution.
- **Exit:** side-by-side screenshots approved; 60 fps on Medium still holds.

### Phase 4 — Living city
- Traffic AI on the lane graph: cars, autos, e-rickshaws, buses, two-wheelers, cycle rickshaws,
  cows, thelawalas. Delhi behaviour: loose lanes, gap-taking, honking, sudden stops.
- Pedestrians: GPU-instanced crowds with vertex-animation textures; dense around markets.
- Simulation LOD: full physics near the player, cheap kinematic agents far away.
- NPC reactions: honk back, shout barks (Hindi/Hinglish voice lines, Street language setting), chase if you hit a thela.
- **Exit:** Chandni Chowk feels crowded and chaotic at peak hour, and still holds budget.

### Phase 5 — Weather and time of day
- Configurable time scale (1 real minute = N in-game hours).
- Weather: clear, smog/haze (Delhi signature), dust, monsoon rain (wet roads, puddle reflections,
  lower grip), winter fog (short visibility, headlights matter).
- Weather and time change traffic density and grip.
- **Exit:** a full day/weather cycle runs smoothly; wet roads clearly change handling.

### Phase 6 — Cars and garage
- 6–8 original cars across segments.
- Visual: paint, finishes, vinyls/decals, wheels, body kits, spoilers, ride height, underglow.
- Performance: engine, turbo, nitro, gearbox, suspension, brakes, tires (rally / drift /
  off-road / racing), weight reduction. Each part changes real sim parameters, not just a stat bar.
- Durability: damage model (visual dents + performance loss), repair cost.
- **Exit:** two players' builds of the same car feel noticeably different on the same route.

### Phase 7 — Progression and events
- Coins: collectibles at map checkpoints, race payouts, stunt/near-miss bonuses.
- Events: sprint, circuit, time trial, checkpoint rush, "deliver the parcel through Chandni Chowk".
- Minimap, GPS route along the road graph, event markers.
- Local save in IndexedDB + export/import.
- Dev-only coin cheat via a hidden key combo, compiled out of production.
- **Exit:** a new player can go from starter car to a fully upgraded car through gameplay alone.

### Phase 8 — Single-player polish gate
- Profiling pass on low-end laptops and phones; load-time optimisation; settings menu;
  remappable controls; accessibility (colour-blind HUD, subtitles).
- Bug bash and playtests.
- **Exit ("perfect" gate):** frame budget held on target devices, no crashes over a 1-hour
  session, playtesters rate driving feel and city ≥ agreed bar. Multiplayer starts only after this.

### Phase 9 — Multiplayer foundations
- Accounts and login; server-side coin ledger; migration of local saves.
- Rust server using the same `carwala-sim` crate; WebTransport + WebSocket fallback.
- Rooms/lobbies; each client simulates its own car, sends inputs + state; server validates with
  the shared sim; remote cars interpolated/extrapolated.
- **Exit:** 8 players free-roam in the starter zone with smooth remote cars on 100 ms ping.

### Phase 10 — Multiplayer modes
- Online races, free-roam meetups, leaderboards, ghost replays, anti-cheat, regional servers.

### Phase 11 — Expansion
- More Delhi: Connaught Place, India Gate and Rajpath/Kartavya Path, Ring Road, Lutyens' Delhi.
- Optional Agra region via the Yamuna Expressway (Taj Mahal).

## 5. Sources
- [Web game engines in 2026: PlayCanvas vs Three.js vs Babylon.js vs Unity WebGL](https://app.cinevva.com/blog/2026-06-09-web-game-engines-2026-comparison)
- [Slow Roads case study (web.dev)](https://web.dev/case-studies/slow-roads)
- [M/DRIVE — three.js arcade racer with Rapier](https://discourse.threejs.org/t/m-drive-a-three-js-arcade-racer-with-rapier-physics-nitro-and-cinematic-stunts/96147.md)
- [NightClub: Drift & Speed (three.js, WebGPU)](https://discourse.threejs.org/t/nightclub-drift-speed-a-night-drift-game-in-the-browser-webgpu-ghosts-leaderboards/97236)
- [Rapier vs Box2D vs Jolt benchmark](https://godot.rapier.rs/blog/v0-35-0)
- [WebGPU supported in major browsers (web.dev)](https://web.dev/blog/webgpu-supported-major-browsers)
- [WebTransport API (MDN)](https://developer.mozilla.org/docs/Web/API/WebTransport_API)
- [Tokyo city streaming in three.js from OSM](https://github.com/jeantimex/tokyo/wiki)
- [three-map-terrain (OSM buildings and roads)](https://discourse.threejs.org/t/three-map-terrain-real-world-3d-terrain-with-openstreetmap-buildings-roads-and-bridges/95771)
- [Streets.GL](https://github.com/strandedkitty/streets-gl)

## Streetscape realism (Dec 2026)
- [x] Shop atlas: 32 bilingual signboards, trade-specific interiors, shutter states, night glow (`src/world/delhi/materials.ts`).
- [x] Instanced awnings, chhajja ledges and AC units on street-facing walls (`scripts/map/buildings.ts`, `src/world/delhi/props.ts`, PROP 5–7). AC units and ledges cast no shadows (measured cost was ~14% with shadows on).
- [x] Road grime decal material (MAT.grime): kerb dust bands, manholes, patches and potholes, oil (`scripts/map/roads.ts`).
- [ ] Next: hoardings on roofs, street-name boards, dense wire nests in the narrow lanes, rickshaw stands.


## India's best-sellers (Dec 2026)

- Added the CY2025 top five by wholesale units (Autocar India / Autocar Pro): Dzire 2.14 lakh, Creta 2.01, Nexon 2.01, Wagon R 1.94, Ertiga 1.92.
  Ids `dzire`, `creta`, `nexon`, `wagonr`, `ertiga`; names follow the swapped-first-letter scheme; prices slot between ₹12,000 and ₹35,000.
- Dimensions, wheelbase, tyres, kerb weight and power from published specs; side profiles measured in the browser off CarDekho side-view
  photos (pixels scaled by length and height; perspective makes them ±3–5 cm). No paid blueprints exist for the 2024 Dzire, 2023 Nexon or 2019+ Wagon R.
- Faces: new `head.dy` (split, low main lamps) and `head.topBar` ('full' | 'split') LED bands; tail `bar` is now a full-width segmented light bar;
  the grille chrome bar follows the nose curve.
- Next: per-car acceleration check with a fixed-step harness (browser timer runs are too noisy), Swift / Brezza / Punch if wanted.
