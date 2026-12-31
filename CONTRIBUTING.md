# Contributing to Carwala

Fixes, new cars, new neighbourhoods, better manners for the auto drivers: all welcome. This page gets you from a fresh copy to a pull request. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows how the code fits together.

## Set up

You need [Node.js](https://nodejs.org) 23.6 or newer. For the physics or the server you also need [Rust](https://rustup.rs).

```bash
git clone --depth 1 https://github.com/vaibhavgupta5/CarWala-Delhi.git
cd CarWala-Delhi
npm install
npx vite
```

`--depth 1` downloads only the latest commit on `main`. It leaves out older commit history and other branches, and cuts the download from ~280 MB to ~160 MB. You can still branch, commit, and open pull requests from a shallow clone. To fetch the full history later for `git log` or `git blame`, run `git fetch --unshallow`.

Open http://localhost:5180. That is all for work on the game itself: the built physics and the city are in the repository.

If you change the physics (`crates/carwala-sim`), run `rustup target add wasm32-unknown-unknown` once, then `npm run dev` instead of `npx vite`. It compiles the physics first.

## Pick something to work on

1. Look through the [open issues](https://github.com/vaibhavgupta5/CarWala-Delhi/issues). [`good first issue`](https://github.com/vaibhavgupta5/CarWala-Delhi/labels/good%20first%20issue) needs no knowledge of the rest of the code.
2. Comment on the one you want and wait to be assigned, so two people don't do the same work. Take one at a time.
3. Stuck, or out of time? Say so on the issue. Someone will help or take over.

| Label | What to expect |
| --- | --- |
| `easy` | One or two files, or only words |
| `medium` | A small feature or fix, with some reading first |
| `hard` | Touches several parts, or needs measuring |

Found something that isn't listed? Open an issue with one of the [templates](https://github.com/vaibhavgupta5/CarWala-Delhi/issues/new/choose).

## Before you send it

| Command | What it does | Needs Rust |
| --- | --- | --- |
| `npm run typecheck` | TypeScript, strict, no unused names | no |
| `npm run check` | The game's own checks, side by side: crowds, traffic, water, maps (about a minute) | no |
| `npm run check -- people` | Only one group, or one check by name (`npm run check -- --list` shows them) | no |
| `npm test` | Physics and server tests | yes |

The checks run the real traffic, crowd and physics without a screen, with fixed random numbers, so a failure can be repeated. Run the script itself (`node scripts/social-check.ts`) to see what it measured.

If you change something that is drawn or runs every frame, press <kbd>F3</kbd> and compare the frame rate before and after, in the same place, one right after the other. Put both numbers in the pull request.

Every pull request is also compared with `main` on GitHub: the size of the download, the work the crowd and traffic do each frame, and how much is drawn at four places in the city. If something grew too much, the `performance` check fails and its summary shows which number. It can't measure the frame rate, because GitHub's machines have no graphics card, so your <kbd>F3</kbd> numbers still matter.

Once a pull request is merged and the checks pass on `main`, the [live game](https://carwala-delhi.vercel.app) updates by itself.

## Good first changes

| I want to | Start in |
| --- | --- |
| Add a place the dice can send you to | `src/world/lucky.ts`: one line, with a reason to go |
| Add a line people say | `src/city/barkLines.ts`, then `node scripts/voice-check.ts` |
| Change how people greet, haggle, or react to the player | `src/city/social.ts`, `src/city/manners.ts`, `src/city/gestures.ts` |
| Change how a kind of vehicle drives in traffic | the `BEHAVIOUR` table in `src/city/trafficTypes.ts` |
| Tune the gangs | the numbers at the top of `src/city/gangTypes.ts` |
| Change how a vehicle takes to water | `src/game/wade.ts`, then `npm run check -- water` |
| Add a race | `src/game/events.ts`, or `scripts/city-events.ts` for a route placed by hand |
| Add a car | [scripts/cars/README.md](scripts/cars/README.md), then `src/cars/catalog.ts` |
| Add a neighbourhood | [Build the city](README.md#build-the-city-from-openstreetmap) |

## How the code is written

- **One job per file.** When a file grows a second job, split it. The pattern: the rules in `Thing.ts`, its types and tuning numbers in `thingTypes.ts`, and a self-contained part in a class of its own that is given its owner (`Gangs` has `GangCars`, `Crowd` has `CrowdFights`, `Social` has `Manners`).
- **Say why, not what.** Comments explain the reason, or the trap somebody fell into. Units go in the comment: `(m)`, `(s)`, `(m/s)`.
- **Numbers have names.** A tuning number is a constant at the top with one line on what it does.
- **Nothing new per frame.** No objects, arrays or closures in code that runs every frame: reuse a field. Look at a slice of a long list each frame rather than all of it.
- **Keep maths free of three.js** where you can (`crowdLogic.ts`, `trafficPath.ts`, `wade.ts`), so a script can check it.
- **Files the checks load** are read by plain Node, which only strips types: no `enum`, and no `constructor(private x: X)`.

## House rules

- Vehicles carry parody names (a real name with its first letters changed) and no logos.
- No police, and no story missions. New ways to play go in the Events menu.
- Only add sounds, textures or data you may share, and add them to the credits in the README.

## Pull requests

1. For anything large, open an issue first, so nobody builds the same thing twice.
2. Keep to one subject. Moving code and changing what it does are two pull requests.
3. Say what a player will notice, and add a picture if it can be seen.
4. If you found something out the hard way, say so in a comment beside the code.

Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

Your code is published under the [MIT licence](LICENSE), and models under [CC BY 4.0](models/LICENSE.txt).
