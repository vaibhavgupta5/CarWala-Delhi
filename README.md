<p align="center">
  <img src="docs/images/game/hero.webp" alt="A supercar firing its nitro down a wet Chandni Chowk at night" width="100%">
</p>

<h1 align="center">Carwala</h1>

<p align="center">
  <b>An open-world driving game set in the real streets of Delhi, running in your browser.</b>
</p>

<p align="center">
  <a href="https://github.com/vaibhavgupta5/CarWala-Delhi/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/vaibhavgupta5/CarWala-Delhi/ci.yml?branch=main&style=flat-square&label=checks" alt="Status of the automatic checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-MIT-2ea44f?style=flat-square" alt="code: MIT"></a>
  <a href="models/LICENSE.txt"><img src="https://img.shields.io/badge/3D%20models-CC%20BY%204.0-2ea44f?style=flat-square" alt="3D models: CC BY 4.0"></a>
  <a href="https://threejs.org"><img src="https://img.shields.io/badge/three.js-WebGPU-000000?style=flat-square&logo=threedotjs&logoColor=white" alt="three.js: WebGPU"></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-7-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript: 7"></a>
  <a href="https://rapier.rs"><img src="https://img.shields.io/badge/Rust-WebAssembly-b7410e?style=flat-square&logo=rust&logoColor=white" alt="Rust: WebAssembly"></a>
</p>

<h3 align="center">
  <a href="https://carwala-delhi.vercel.app">▶ Play now</a> ·
  <a href="#trailer">Trailer</a> ·
  <a href="docs/MODELS.md">3D models</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</h3>

Carwala rebuilds Delhi from OpenStreetMap and lets you drive across it without a loading screen: about 1,950 km of road and more than 100,000 buildings, on one map about 20 km wide and 14 km deep. The game, its physics, its map tools and all 123 of its 3D models are in this repository, free to study, change and reuse.

There is nothing to install and no login. Play on a laptop, computer or tablet, with a keyboard, a controller or on-screen pedals. On a phone you get a page with a button to share the link.

## Trailer

<p align="center">
  <a href="docs/trailer.mp4?raw=true"><img src="docs/images/game/trailer.webp" alt="Highlights from the trailer: driving through Delhi, the map, landmarks, the car collection, the tank and a race" width="100%"></a>
</p>

<p align="center">
  <b><a href="docs/trailer.mp4?raw=true">Get the full trailer with sound</a></b> (79 seconds, 720p, 13 MB)<br>
  <sub>Filmed in the game. Some shots are staged, and the swearing is beeped.</sub>
</p>

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [How to play](#how-to-play): [controls](#controls), [street races](#street-races), [circuit races](#circuit-races)
- [3D models](#3d-models)
- [How it works](#how-it-works): [project structure](#project-structure), [performance](#performance)
- [Build the city from OpenStreetMap](#build-the-city-from-openstreetmap)
- [Multiplayer and hosting](#multiplayer-and-hosting)
- [Contributing](#contributing)
- [Licence and credits](#licence-and-credits)

## Features

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/images/game/india-gate.webp" alt="A supercar in front of India Gate at dusk" width="100%"><br>
<b>A real city</b><br>
Streets, buildings and monuments stand where they stand in Delhi. The Red Fort, Jama Masjid, India Gate, Humayun's Tomb, Jantar Mantar and more are modelled one by one.
</td>
<td width="50%" valign="top">
<img src="docs/images/game/chandni-chowk.webp" alt="Driving through Chandni Chowk with the game's display on" width="100%"><br>
<b>Traffic that behaves like traffic</b><br>
It overtakes, honks, squeezes through and makes way when you horn. People, cows and street dogs share the road.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/images/game/garage.webp" alt="The garage with a sports coupe on show" width="100%"><br>
<b>22 vehicles and a garage</b><br>
From an auto rickshaw to a tank. Tune the engine and tyres, then change paint, wheels, livery, spoilers, stance, tint, underglow, horn and number plate.
</td>
<td width="50%" valign="top">
<img src="docs/images/game/driver-seat.webp" alt="The view from the driver's seat" width="100%"><br>
<b>A driver's seat in every one of them</b><br>
Live dials, a working mirror, hands on the wheel, and wipers when it rains.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/images/game/race.webp" alt="A street race against rivals" width="100%"><br>
<b>96 street events</b><br>
Sprints, circuits, time trials, checkpoint rushes, deliveries, old-film Omni kidnappings and gang chases, on Easy, Medium or Hard.
</td>
<td width="50%" valign="top">
<img src="docs/images/game/circuit.webp" alt="The grid at Buddh International Circuit" width="100%"><br>
<b>A real race circuit</b><br>
All 5.1 km of Buddh International Circuit: up to ten cars, tyres that heat up and wear out, pit stops, changing weather, and crashes that take the bonnet off.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/images/game/airport-plane.webp" alt="A hatchback beside an airliner at the airport" width="100%"><br>
<b>An airport you can drive around</b><br>
Park next to an airliner on the apron among fuel trucks and baggage carts, or drive past the taxis at Terminal 3.
</td>
<td width="50%" valign="top">
<img src="docs/images/game/runway-run.webp" alt="A speed run on the runway at 177 km/h" width="100%"><br>
<b>A runway to find your top speed</b><br>
The board times 0-100, 0-200 and the quarter mile, and keeps your top speed.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/images/game/rain.webp" alt="A supercar in the rain at night in Chandni Chowk" width="100%"><br>
<b>Day, night and weather</b><br>
The sun sets, the shops light up and the roads turn wet and slippery. It can also haze over, fog up or blow dust.
</td>
<td width="50%" valign="top">
<img src="docs/images/game/tank.webp" alt="The tank on the lawns by the Red Fort" width="100%"><br>
<b>And some trouble</b><br>
Armed gangs on foot and in black SUVs, a gun truck with a heavy machine gun, and a tank that flattens cars and fires its cannon.
</td>
</tr>
</table>

<details>
<summary><b>More about the city and its people</b></summary>

- **The map:** Old Delhi's bazaars, the Yamuna and its ghats, Connaught Place and India Gate, Lodhi Road, South Extension, Hauz Khas, the NH-48 expressway and Indira Gandhi Airport are joined into one city.
- **Street life:** autos, buses, cows, food carts and crowds fill the roads. Toll plazas take their fee, and the barriers come down when a train is due.
- **Voices:** people have 620 things to shout at you in Hindi, and don't repeat themselves.
- **Manners:** on the footpath people greet each other, haggle, queue for chai, take selfies, ask the way and help someone up. They thank you for letting them cross, hold their ears if you lean on the horn, and crowd round a car worth a photo.
- **Water:** lakes and the river are real water. Cars splash in, float, drift with the current and drive out again. With nitro they skim along on their own bow wave, and they skip off the surface after a jump. A long run on the water pays by the metre.
- **Dirt:** off the road, tyres raise dust and leave tracks, or throw mud when it rains.
- **Gangs:** they also chase and shoot at each other. Flashes light the road, bullets ricochet and leave holes, brass bounces on the tarmac, and the guns are real recordings.
- **The dice:** roll it on the big map and it takes you somewhere worth seeing: a monument, a ghat, the runway, a stunt ramp.

</details>

## Quick start

You need [Node.js](https://nodejs.org) 23.6 or newer. The built physics and the city are already in the repository, so a shallow clone is enough to run the game:

```bash
git clone --depth 1 https://github.com/vaibhavgupta5/CarWala-Delhi.git
cd CarWala-Delhi
npm install
npx vite
```

`--depth 1` downloads only the latest commit on `main`. It leaves out older commit history and other branches, and cuts the download from ~280 MB to ~160 MB. To fetch the full history later, run `git fetch --unshallow`.

Then open http://localhost:5180.

### Work on the physics

The physics is written in Rust. To change it, install [Rust](https://rustup.rs), add the WebAssembly target once, and start the game with `npm run dev`, which compiles the physics first:

```bash
rustup target add wasm32-unknown-unknown
npm run dev
```

### Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Build the physics (and any part of the city that is missing), then start the development server |
| `npm run build` | The same, then type-check and write the finished game to `dist/` |
| `npm run build:web` | Type-check and build from the physics and maps already in the repository; no Rust needed |
| `npm test` | Physics tests, server tests, and a check of the built WebAssembly |
| `npm run check` | The game's own checks: crowds, traffic, water and maps, without a screen |
| `npm run typecheck` | TypeScript only |
| `npm run server` | Start the multiplayer server |

Add `?track` to the address for an empty test ground with every physics setting on sliders, or `?webgl` to force WebGL 2.

## How to play

Drive anywhere, earn money from events and stunts, and spend it in the garage. Events are on the big map (<kbd>Tab</kbd>).

### Controls

| Action | Keyboard | Controller |
| --- | --- | --- |
| Accelerate, brake and reverse | <kbd>W</kbd> <kbd>S</kbd> or <kbd>↑</kbd> <kbd>↓</kbd> | RT, LT |
| Steer | <kbd>A</kbd> <kbd>D</kbd> or <kbd>←</kbd> <kbd>→</kbd> | Left stick |
| Handbrake | <kbd>Space</kbd> | A |
| Nitro (standard on the GR86, Mustang, Huracán and F1 car; other cars fit it in the garage) | <kbd>Shift</kbd> | B |
| Horn | <kbd>H</kbd> | L3 |
| Look back | <kbd>B</kbd> | R3 |
| Mirror, in circuit races | <kbd>G</kbd> | D-pad down |
| Change camera | <kbd>C</kbd> | X |
| Driving assists: Arcade, Simulation, Drift | <kbd>P</kbd> | |
| Put the car back on the road | <kbd>R</kbd> | Y |
| Map: click to set a route or travel, <kbd>R</kbd> to roll the dice | <kbd>Tab</kbd> | View |
| Garage | <kbd>V</kbd> | D-pad left |
| Start an event, use the metro | <kbd>Enter</kbd> or <kbd>F</kbd> | D-pad up |
| Fire (gun truck and tank) | Left mouse button or <kbd>X</kbd> | RB |
| Tank: missile, machine gun | <kbd>Z</kbd>, right mouse button | D-pad right, LB |
| Pause | <kbd>Esc</kbd> | Menu |
| Controls card, mute, performance figures | <kbd>F1</kbd>, <kbd>M</kbd>, <kbd>F3</kbd> | |

Gears change by themselves. The driving keys can be changed under **Pause → Controls**.

### Street races

You race against computer rivals or against the clock. Rivals have names and driving styles: they defend, use nitro and crack under pressure.

- **Finding the way:** arrow boards mark the junctions, the GPS line follows the race route, and an arrow points to the next checkpoint. The game warns you when you go the wrong way or miss one.
- **Live standings:** you see your position, the gaps in seconds, and your splits against your best time.
- **Nitro and slipstream:** overtakes and close passes fill up the nitro. Tuck in behind a rival for a slipstream.
- **Stuck?** <kbd>R</kbd> puts the car back on the road. In a race it costs 3 seconds.
- **At the finish:** the results list what earned you money. <kbd>Enter</kbd> starts the next race, <kbd>R</kbd> is a rematch.
- **Omni kidnappings:** grab the builder, then shake off his black Fortuner.
- **Gang chases:** you and your mates run a black Fortuner off the road.

Some races are worth a look for the place alone: laps of Terminal 3, a drag race on the airport runway, and long runs on the Ring Road and NH-48.

### Circuit races

Buddh International Circuit is not on the city map. Open it from the title menu, or as **Circuit race** when you play online.

- **The room:** 1 to 20 laps, up to ten cars, computer drivers of three levels in the empty places. Cars can crash into each other or pass through as ghosts. Damage is full, light or off: crashes and fire make a car slower and harder to hold, but it always drives. The host picks the time of day and the weather, which can change in mid-race.
- **Your car:** any of the 22 vehicles. All are at full tune, so you choose only the paint, the number and the tyres.
- **Tyres:** soft is quick and short-lived, hard is slow and lasts, medium lies between. Intermediates are for a damp track and wets for standing water. They need heat to grip, lose it when they overheat, but never burst.
- **Driving help:** on **Easy**, the default, the car slows down for corners and for cars ahead, helps you turn and keeps you on the road. Arrows on the road show the way: green to go, amber to ease off, red to brake. **Brakes only** leaves the steering to you, **Off** leaves you everything. Change it in the race lobby or in Settings.
- **Pit stops:** press <kbd>P</kbd> to stop on this lap. On Easy the car then drives in by itself; otherwise follow the green lane. Choose the next set on the way with <kbd>1</kbd> to <kbd>5</kbd> or <kbd>Q</kbd> <kbd>E</kbd>. The crew changes the wheels and repairs the car.
- **Rules:** jump starts, track limits, pit lane speed and flags all count, as time penalties.
- **Mirror:** on by default; <kbd>G</kbd> switches it off and on.
- **Off the track:** grass and gravel slow you down, but you can always drive out. <kbd>R</kbd> puts you back on the track.
- **Lost the page?** Load it again within 45 seconds and your car is still there, with the same tyres and damage.

## 3D models

Every 3D model made for the game is also in this repository as a standard `.glb`, with real sizes in metres, named parts and plain materials. Drop one into Blender, Unity, Godot or three.js.

**[See the full catalogue of 123 models, with pictures, sizes and downloads](docs/MODELS.md)**

|   |   |   |   |
| :---: | :---: | :---: | :---: |
| <a href="models/vehicles/chhotu.glb"><img src="docs/images/models/vehicles/chhotu.webp" alt="Naruti 800" width="200"></a><br>Naruti 800 | <a href="models/vehicles/tuktuk.glb"><img src="docs/images/models/vehicles/tuktuk.webp" alt="Gajaj RE Compact" width="200"></a><br>Gajaj RE Compact | <a href="models/vehicles/bullet.glb"><img src="docs/images/models/vehicles/bullet.webp" alt="Koyal Enfield Classic 350" width="200"></a><br>Koyal Enfield Classic 350 | <a href="models/vehicles/dabba.glb"><img src="docs/images/models/vehicles/dabba.webp" alt="Naruti Omni" width="200"></a><br>Naruti Omni |
| <a href="models/vehicles/wagonr.glb"><img src="docs/images/models/vehicles/wagonr.webp" alt="Naruti Wagon R" width="200"></a><br>Naruti Wagon R | <a href="models/vehicles/dzire.glb"><img src="docs/images/models/vehicles/dzire.webp" alt="Naruti Dzire" width="200"></a><br>Naruti Dzire | <a href="models/vehicles/bijli.glb"><img src="docs/images/models/vehicles/bijli.webp" alt="Bata Tiago EV" width="200"></a><br>Bata Tiago EV | <a href="models/vehicles/ertiga.glb"><img src="docs/images/models/vehicles/ertiga.webp" alt="Naruti Ertiga" width="200"></a><br>Naruti Ertiga |
| <a href="models/vehicles/badshah.glb"><img src="docs/images/models/vehicles/badshah.webp" alt="Gonda City" width="200"></a><br>Gonda City | <a href="models/vehicles/nexon.glb"><img src="docs/images/models/vehicles/nexon.webp" alt="Bata Nexon" width="200"></a><br>Bata Nexon | <a href="models/vehicles/creta.glb"><img src="docs/images/models/vehicles/creta.webp" alt="Byundai Creta" width="200"></a><br>Byundai Creta | <a href="models/vehicles/shera.glb"><img src="docs/images/models/vehicles/shera.webp" alt="Nahindra Scorpio-N" width="200"></a><br>Nahindra Scorpio-N |
| <a href="models/vehicles/thar.glb"><img src="docs/images/models/vehicles/thar.webp" alt="Nahindra Thar" width="200"></a><br>Nahindra Thar | <a href="models/vehicles/fortuner.glb"><img src="docs/images/models/vehicles/fortuner.webp" alt="Royota Fortuner" width="200"></a><br>Royota Fortuner | <a href="models/vehicles/toofan.glb"><img src="docs/images/models/vehicles/toofan.webp" alt="Wolkswagen Polo GTI" width="200"></a><br>Wolkswagen Polo GTI | <a href="models/vehicles/kitsune.glb"><img src="docs/images/models/vehicles/kitsune.webp" alt="Royota GR86" width="200"></a><br>Royota GR86 |
| <a href="models/vehicles/aandhi.glb"><img src="docs/images/models/vehicles/aandhi.webp" alt="Gord Mustang GT" width="200"></a><br>Gord Mustang GT | <a href="models/vehicles/raftaar.glb"><img src="docs/images/models/vehicles/raftaar.webp" alt="Bamborghini Huracán" width="200"></a><br>Bamborghini Huracán | <a href="models/vehicles/armado.glb"><img src="docs/images/models/vehicles/armado.webp" alt="Nahindra Armado" width="200"></a><br>Nahindra Armado | <a href="models/vehicles/beast.glb"><img src="docs/images/models/vehicles/beast.webp" alt="Badillac The Beast" width="200"></a><br>Badillac The Beast |
| <a href="models/vehicles/f1.glb"><img src="docs/images/models/vehicles/f1.webp" alt="Gerrari SF-25" width="200"></a><br>Gerrari SF-25 | <a href="models/vehicles/arjun.glb"><img src="docs/images/models/vehicles/arjun.webp" alt="BRDO Arjun Mk1A" width="200"></a><br>BRDO Arjun Mk1A |   |   |

<p align="center">
  <a href="docs/MODELS.md#landmarks"><img src="docs/images/models/landmarks.webp" alt="Models of Delhi's monuments" width="49%"></a>
  <a href="docs/MODELS.md#city-traffic"><img src="docs/images/models/traffic.webp" alt="Models of city traffic" width="49%"></a>
  <a href="docs/MODELS.md#people"><img src="docs/images/models/people.webp" alt="Models of people" width="49%"></a>
  <a href="docs/MODELS.md#street-furniture"><img src="docs/images/models/props.webp" alt="Models of street furniture" width="49%"></a>
</p>

There are also planes, trains, animals and garage parts. Vehicle names are parodies: the shapes are modelled on real vehicles, and the real names and trademarks belong to their owners.

## How it works

```mermaid
flowchart LR
  OSM[(OpenStreetMap extracts<br/>data/osm)] -->|scripts/map| Tiles[(256 m tiles<br/>public/maps)]
  Specs[Vehicle and people specs<br/>scripts/cars, traffic, people] --> Meshes[(Packed meshes<br/>public)]
  subgraph Browser
    Game[Game<br/>TypeScript] <-->|controls in, car state out| Sim[Physics<br/>Rust to WebAssembly]
    Game --> Render[three.js<br/>WebGPU or WebGL 2]
  end
  Tiles -->|streamed around the car| Game
  Meshes --> Game
  Game <-->|WebSocket| Server[Rooms, races, leaderboards<br/>Rust server]
```

| Part | Built with | What to know |
| --- | --- | --- |
| Physics | Rust, [Rapier](https://rapier.rs) 3D, WebAssembly | Its own tyre and vehicle model, stepped 120 times a second whatever the frame rate |
| Picture | [three.js](https://threejs.org) on WebGPU, or WebGL 2 | The sky, wet roads and materials are written in three's shading language |
| City | OpenStreetMap, Node.js scripts | Cut into 256-metre squares: the ones around the car are loaded, the ones behind it are dropped |
| Vehicles | TypeScript | Generated by code from measured side profiles, so they can also be exported as clean models |
| Game and menus | TypeScript, [Vite](https://vite.dev) | Saves stay in your browser |
| Multiplayer | Rust, [axum](https://github.com/tokio-rs/axum), WebSockets | One small server program with one data file |

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) is a guide to the code: what each part does and how a frame is made.

### Project structure

| Folder | Contents |
| --- | --- |
| `src/` | The game: `game` (rules, races, saves), `city` (traffic, people, gangs), `world` (map streaming), `cars` and `car`, `render`, `env` (sky and weather), `ui`, `net`, `audio` |
| `crates/carwala-sim/` | Physics, in Rust |
| `crates/carwala-server/` | Multiplayer server, in Rust |
| `scripts/map/` | OpenStreetMap to map tiles |
| `scripts/cars/`, `scripts/traffic/`, `scripts/people/` | Build the vehicles and people |
| `scripts/models/` | Export every model as `.glb`, with its picture |
| `data/osm/` | The OpenStreetMap extracts the city and the circuit are built from |
| `public/` | What the game downloads: maps, meshes, sounds, fonts |
| `models/` | The exported models. Not part of the game's build |
| `docs/` | Model catalogue, guide to the code, pictures, trailer |

### Performance

The game starts on the highest picture quality and adjusts itself to the machine:

- the resolution drops a little when frames run late, and comes back when there is room;
- if that isn't enough, ambient occlusion and some street clutter go, and as a last resort it holds a steady half rate;
- distant blocks, cars and people swap to simple stand-ins;
- shaders are prepared on the loading screen, so new things don't stutter in.

If it still feels slow, choose Medium or Low under Pause → Settings → Graphics. <kbd>F3</kbd> shows the frame rate.

## Build the city from OpenStreetMap

The extracts are in `data/osm/`, so building the map needs no download. The city is built in seven parts, then joined, which takes about ten minutes:

```bash
npm run map
```

To take a newer copy of one part from the public Overpass servers and rebuild it:

```bash
npm run map:fetch central
npm run map:zone central
npm run map:merge
```

The parts and their corners are in [`scripts/map/zones.ts`](scripts/map/zones.ts), and their names for the player in [`src/world/zones.ts`](src/world/zones.ts). To add your own neighbourhood, give it an entry in both, then fetch it, build it and merge. Roads, buildings, parks and railways come from the data; well-known monuments are modelled in [`scripts/map/landmarks.ts`](scripts/map/landmarks.ts) and its neighbours.

## Multiplayer and hosting

The server runs free roam rooms for up to 16 drivers and circuit races for up to 10. It also keeps leaderboards with ghosts, and turns away impossible lap times.

```bash
npm run server
```

It listens on port 8787 (`PORT` changes that) and keeps its data in one JSON file, `server-data/db.json` (`CARWALA_DATA` changes that). The development server passes `/api` and `/ws` on to it. In the game, choose **Play online**, then create a room and share its five-character code.

> [!NOTE]
> The public copy of the game has no multiplayer server yet, so it offers single-player only. To play with friends, run the server yourself.

To put your own copy online:

1. Build the game with `npm run build:web` and host the `dist` folder on any static host. `vercel.json` is set up for Vercel.
2. Run the server on a host that keeps a program running and its connections open.
3. Give the server's address to the build as `VITE_SERVER=https://your-server.example`, without a slash at the end. On Vercel, a build without one hides the online menu.

## Contributing

Bug reports, fixes, new vehicles and new neighbourhoods are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, good first changes and the few house rules, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows how the code fits together. You don't need Rust to work on the game itself.

Before you send a pull request, run `npm run typecheck` and `npm run check`. For anything drawn on screen, compare the frame rate before and after (<kbd>F3</kbd>) and say what you measured.

## Licence and credits

- **Code:** [MIT](LICENSE). Use it for anything, as long as you keep the copyright notice.
- **3D models:** [CC BY 4.0](models/LICENSE.txt), for everything in `models/` and the game's packed copies (`public/cars`, `public/people.bin`, `public/traffic.bin`, `public/planes.bin`). Use them in any project, commercial ones too, and give credit:

  > "Carwala models" by Vaibhav Gupta, https://github.com/vaibhavgupta5/CarWala-Delhi, CC BY 4.0

These parts come from others and keep their own terms:

| Part | Source | Terms |
| --- | --- | --- |
| Map data (`data/osm`, `public/maps`, `public/circuits`) | © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors | Open Database License (ODbL) |
| Hindi voices (`public/voices`, `public/voicepack`) | Made with the Piper voices Pratham and Priyamvada, from [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) | CC BY-NC-SA 4.0: **non-commercial use only**, shared under the same terms |
| People (`public/people.bin`, `models/people`) | Bodies, clothes, hair and skins based on [MakeHuman](https://github.com/makehumancommunity/makehuman) community assets | CC0 |
| Sound effects | Freesound recordings, listed in [public/audio/CREDITS.md](public/audio/CREDITS.md) | CC0 |
| Menu music | "The Last Laugh" by AberrantRealities, from Pixabay | Pixabay Content License: for use in the game, not as a separate track |
| Trailer (`docs/trailer.mp4`) | Filmed in the game, with the voices, sounds, music and map data listed here | Those terms apply, so **non-commercial use only** |
| Fonts (`public/fonts`) | Barlow Condensed, Saira Stencil One, Noto Sans Devanagari | SIL Open Font License 1.1 |
| Planes (`models/planes`) | Based on ["Jet airplane"](https://opengameart.org/content/jet-airplane) by weirdybeardyman, from OpenGameArt; reshaped and repainted. The airlines are fictional | CC0 for the original (`passenger-jet-original.glb`), CC BY 4.0 for the others |

The landmark models stand on footprints taken from OpenStreetMap, so credit it when you reuse them.

Vehicles are modelled on real ones under changed names, with no logos. Their real names and trademarks belong to their owners. This is a fan project and is not connected to any maker, person or place shown.
