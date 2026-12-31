# How the code fits together

A map for finding your way. The reasons behind the details are in comments beside the code.

## The big picture

```mermaid
flowchart TD
  main[main.ts<br/>loading screen] --> Game[game/Game.ts<br/>owns everything, runs the frame]
  Game --> Setup[game/setup.ts<br/>menus, garage, events, weapons, water]
  Game --> Sim[sim/SimBridge.ts<br/>the physics, in WebAssembly]
  Game --> World[world/delhi<br/>roads, streets, trains]
  Game --> City[city<br/>traffic, people, gangs]
  Game --> Env[env<br/>sky, rain, water]
  Game --> Render[render<br/>picture, effects]
  Setup --> UI[ui<br/>menus, maps, HUD]
  Setup --> Rules[game/Progression.ts<br/>events and money]
  City --> Graph[(RoadGraph<br/>where the roads are)]
  World --> Graph
  UI --> Graph
```

`Game` builds the parts and hands them what they need. Parts that would otherwise be welded into `Game` (weapons, wading, the airport) add themselves through `game.hooks` in `setup.ts`. Start there when you add a feature.

## One frame

1. **Input** (`input/Input.ts`) turns keys, pad and touch into one set of controls.
2. **Physics** (`core/FixedLoop.ts`, `sim/SimBridge.ts`) takes as many steps of 1/120 s as the time that passed calls for. The picture shows a point between the last two steps.
3. **The city moves**: traffic, then people, then gangs. Each decides, moves, and writes its instances for the graphics card.
4. **The world streams**: `DelhiWorld` loads the 256 m squares around the car in a worker and drops the ones behind it.
5. **Sky, water, camera, HUD**, then `render/Post.ts` draws it.

## Folders

| Folder | What lives there | Start reading at |
| --- | --- | --- |
| `src/game` | The frame, saves, events, stunts, weapons, driving in water | `Game.ts`, `Progression.ts` |
| `src/city` | Everyone who isn't the player | `Traffic.ts`, `Crowd.ts`, `Gangs.ts` |
| `src/world` | The map: which parts there are, the airport, places to go | `City.ts` |
| `src/world/delhi` | Roads, streets, trains, tolls, ramps, materials | `RoadGraph.ts`, `DelhiWorld.ts` |
| `src/cars` | The catalogue, bodies, wheels, upgrades | `catalog.ts`, `CarModel.ts` |
| `src/car` | The player's car on screen: body, cabin, driver's seat | `CarView.ts` |
| `src/env` | Sky, weather, lakes and rivers | `Environment.ts`, `WaterMap.ts` |
| `src/render` | Renderer, picture quality, smoke, skid marks | `createRenderer.ts`, `Post.ts` |
| `src/ui` | Menus, garage, HUD, radar and big map | `Menu.ts`, `Garage.ts`, `BigMap.ts` |
| `src/lang` | The words of the menus in other languages; the English in the code is the key | `lang.ts`, `hi.ts` |
| `src/net` | Online rooms, other players' cars | `Net.ts` |
| `src/circuit` | Buddh International Circuit: road, colliders, stands, pits, pit crews | `Circuit.ts`, `Track.ts` |
| `src/race` | Circuit races: rules, tyres, weather, computer drivers, pit stops, menus, effects, mirror | `RaceSession.ts`, `types.ts` |
| `src/race/link` | Who else is in the race: alone (`local.ts`) or online (`online.ts`), behind one interface | `types.ts` |
| `src/audio`, `src/input`, `src/camera`, `src/core` | What they say | |
| `crates/carwala-sim` | Physics, in Rust: tyres, suspension, engine | `src/sim.rs` |
| `crates/carwala-server` | Online server, in Rust | `src/main.rs` |
| `scripts` | Builders (map, cars, people, voices) and checks | `check.ts` |

## The city's people

Three systems share the road graph and the player's position, and each is split the same way: rules, numbers and types, and parts.

| | Rules | Types and tuning | Parts |
| --- | --- | --- | --- |
| **Traffic** | `Traffic.ts` | `trafficTypes.ts` | `trafficPath.ts` (curves and speeds), `contacts.ts` (crashes), `vehicles.ts` (drawing), `animals.ts` and `herd.ts` |
| **People** | `Crowd.ts` | `crowdTypes.ts` | `crowdLogic.ts` (gait, injuries), `CrowdFights.ts`, `social.ts` (what they do with each other), `manners.ts` (what they make of the player), `gestures.ts` (hands), `people.ts` (drawing) |
| **Gangs** | `Gangs.ts` | `gangTypes.ts` | `GangCars.ts`, `gangMeshes.ts` |

**A scene** in `social.ts` is a small play: `begin` finds a place and a cast, `run` moves it from stage to stage, and `end` sends everyone on their way. A car, a shot or a fight breaks it off through `drop`. To add one, give it a line in `KINDS`, places in `stand`, and a method with its stages. `ask` (a stranger asking the way) is a short one to copy.

**A reaction to the player** goes in `manners.ts`. Look at the people near the car a few times a second, pick a few by age and temper, and use `social.do` or `social.stop`.

## Events

`events.ts` lists them, `Progression.ts` runs them: countdown, clock, checkpoints, prize. Kinds with a plot of their own (`Kidnap.ts`, `GangChase.ts`) implement the small `Job` interface in `job.ts`, and `Progression` doesn't need to know what they do. A new kind of event is a new `Job`.

## Water

`WaterMap` knows where water is, how deep, and which way it flows. `Shallows` is the simple answer for everyone but the player: how deep is it here, does he stop at the bank, how far down does this vehicle sit. `wade.ts` floats the player's car, and `Wading.ts` does the splashes, sound and nitro.

## Rules that keep it fast

- Draw many things as one: instanced meshes, or one compacted mesh per material.
- Take turns: `(frame + slot) & 7` looks at an eighth of the people each frame.
- Allocate up front. Rubbish collection shows up as a stutter.
- Swap what is far off for something simpler (`cars/distant.ts`, `world/delhi/FarCity.ts`).
- Prepare shaders on the loading screen (`render/wake.ts`).
