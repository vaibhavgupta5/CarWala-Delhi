# Putting Carwala online

Written 24 December 2026. Prices and limits were read that day from the pages listed under [Sources](#sources).

## Short version

1. **Put the game on Vercel Hobby (free).** It is a plain static site there. No Rust is needed on Vercel.
2. **Put the multiplayer server on Fly.io's Free plan, in Singapore.** Vercel can't run it. It needs a credit card on file. If you don't want to give a card, use Railway's Free plan instead (step B2).
3. **Launch in that order.** The game is fully playable alone with no server; the Online screen just says "Server offline". You can add multiplayer days later.
4. **Nothing blocks the first deploy:** the physics file Vercel needs (`src/sim/generated/carwala_sim.wasm`) and the deploy files are in git. Start at step A2.
5. **The free limit that matters is 100 GB of downloads a month.** That is about 9,000 people who open the game and drive a little, or about 1,600 who explore every map.

## What goes where

| Part | Where | Why |
| --- | --- | --- |
| The game: page, code, maps, cars, sounds | Vercel Hobby | Static files, served from locations near the player |
| Accounts, leaderboards, rooms (`crates/carwala-server`) | Fly.io (or Railway) | One Rust program that stays running, holds the rooms in memory and saves to one JSON file on a disk |
| The link between them | `VITE_SERVER`, set in Vercel | Built into the game's code, so changing it needs a redeploy |

Why the server can't go on Vercel: Vercel Functions do accept WebSockets now, on every plan, but a connection closes when the function reaches its time limit (300 seconds on Hobby), players in one room can land on different copies of the program, and there is no disk that keeps the JSON file. It would mean rewriting the server around an outside database.

## The numbers

### Vercel Hobby limits against this project

| Limit | Hobby | Carwala |
| --- | --- | --- |
| Data sent to players | 100 GB a month | See the next table |
| Requests | 1,000,000 a month | About 105 for a first visit with a short drive |
| Build time | 45 minutes | 47 seconds on this laptop. Allow a few minutes: Vercel gives 2 processors |
| Build machine | 2 processors, 8 GB memory, 64 GB disk | Fine |
| Output files | No upper limit | 1,240 files, 89 MB |
| Upload with the Vercel command line | **100 MB** | The project is about 300 MB, **so deploy from GitHub, or build first and upload only the result** (see A2b) |
| Deployments | 100 a day, one build at a time | Fine |

The 100 MB limit is written only for command-line uploads. The docs give no size limit for GitHub deployments, which clone the repository (last 10 commits). The first deploy will confirm it.

**Past a limit:** Hobby has no overage bill. Vercel can pause the site (players see a 503 `DEPLOYMENT_PAUSED` page). You usually wait 30 days, and it **does not come back on its own**: you have to press Resume Project.

### What one player downloads

Vercel compresses JSON, JavaScript and WASM by itself, but its list does not include `application/octet-stream`, which is what our `.bin` maps are. Left alone, maps would go out at full size. So on Vercel the build stores the `.bin` files already compressed (brotli), and `vercel.json` tells browsers so.

| Download | As set up here | If `.bin` went out uncompressed |
| --- | --- | --- |
| First visit, up to the start screen (measured) | 8.8 MB | about 18 MB |
| All of Old Delhi | 12.8 MB | 54 MB |
| All of Central Delhi | 7.9 MB | 36 MB |
| All of Lodhi Road and Nizamuddin | 15.9 MB | 67 MB |
| All of Hauz Khas and Green Park | 12.8 MB | 53 MB |
| Each car seen up close | 0.3 to 0.4 MB | 0.5 to 0.8 MB |
| HD voices (optional) | 15.5 MB | 15.5 MB |

Maps load block by block, within 460 m of the car, so most people download only part of each map.

### New players that fit in 100 GB a month

| What they do | Each | Players a month |
| --- | --- | --- |
| Open the game and drive a little (measured) | 10.6 MB | about 9,400 |
| See all of Old Delhi | about 19 MB | about 5,200 |
| See all four maps and every car | about 62 MB | about 1,600 |
| The same, plus HD voices | about 78 MB | about 1,300 |

The last three are estimates from file sizes, and all of this shifts a little whenever maps or cars are rebuilt. People coming back mostly reuse what their browser saved. Your own test visits count too.

## Part A: the game on Vercel

These files are ready: `vercel.json` (all build settings and headers), `npm run build:web` (a build without Rust), and the `CARWALA_PACK=inplace` switch in `vite.config.ts`. A normal `npm run build` behaves as before.

### A1. The physics file (already done)

Vercel has no Rust, so the built physics file `src/sim/generated/carwala_sim.wasm` is kept in git, even though its folder is in `.gitignore`.

Whenever you change anything in `crates/carwala-sim`, run `npm run wasm` and commit the new `.wasm` too. When you change map data, run `npm run map` and commit `public/maps`. Vercel rebuilds neither.

### A2. Create the project

1. Sign in at vercel.com with the GitHub account that owns the repository, on the Hobby plan.
2. **Add New → Project**, then import `CarWala-Delhi`.
3. Check these settings. `vercel.json` fills in most of them:

| Setting | Value |
| --- | --- |
| Framework Preset | Vite |
| Root Directory | `./` (leave as it is) |
| Build Command | `CARWALA_PACK=inplace npm run build:web` (from `vercel.json`) |
| Output Directory | `dist` (from `vercel.json`) |
| Install Command | `npm ci` (from `vercel.json`) |
| Environment Variables | None for now. `VITE_SERVER` comes in step B3 |

4. Press **Deploy**.
5. In **Settings → Build and Deployment**, set **Node.js Version** to `24.x` or `26.x` (the check here used 26).

If the build stops with an error about `./generated/carwala_sim.wasm`, that file is missing from the commit (step A1).

Every push to `main` now updates the live site. Pushes to other branches make private preview links.

### A2b. Or deploy from the command line

Works without connecting GitHub. The built site is about 90 MB, under the 100 MB limit. Run it in a **separate copy** of the project,
because the build runs `npm ci`, which replaces `node_modules`:

```bash
vercel pull --yes --environment=production
```

```bash
vercel build --prod --yes
```

```bash
vercel deploy --prebuilt --prod --yes
```

### A3. Check it works

Replace the address with yours. Use the live address, because preview links ask for a Vercel login.

```bash
curl -s -o /dev/null -D - -H 'Accept-Encoding: br' https://YOUR-SITE.vercel.app/maps/starter/t_3_0.bin
```

You want `200`, `content-encoding: br` **exactly once**, and `content-length: 105616` or close to it (the size changes if the map is rebuilt). Then, in a private browser window:

- the game loads and you can drive, and buildings appear;
- there is no **Online** button (it appears once part B is done and `VITE_SERVER` is set);
- the HD voices download starts, pauses and resumes.

**This header check matters.** It is the one part that could not be tested without deploying. Some people have reported Vercel compressing already-compressed files a second time (`br, br`). Those reports are mostly about `.wasm` and `.js`, which are on Vercel's list; `.bin` is not. If you do see `br, br`, or the map doesn't load:

1. In `vercel.json`, change `buildCommand` to `npm run build:web`, and delete the three `headers` blocks that set `Content-Encoding`. Change both together; one without the other breaks the maps.
2. Push. The game works again, but each player costs about four times the map data.
3. The lasting fix is to unpack the maps in the game itself (gzip the tiles and use the browser's `DecompressionStream` in `src/world/delhi/tile.worker.ts` and the other `.bin` loaders), so it no longer depends on the host.

### Two things not to add

- **No "send everything to index.html" rewrite**, though Vercel's Vite page suggests one for apps with several pages. The game has one page. With the rewrite, `/api/health` would answer with a web page and the game would think a server is there.
- **No long cache time on `.bin` files.** Their names don't change between versions, so a player could get old maps with new code. `vercel.json` gives long caching only to `/assets` (names change with the content), and one week to sounds, voices and fonts.

## Part B: the multiplayer server

### Where to run it

| Host | Cost | Good | Catch |
| --- | --- | --- | --- |
| **Fly.io Free plan** (recommended) | $0 up to $5 of usage a month. Always on in Singapore: $2.78 + $0.15 for a 1 GB disk | Singapore is its nearest region to Delhi. Disk, HTTPS and WebSockets included. Can stop itself when nobody is connected | Needs a card. **Past $5 the whole month is billed**, from the first cent. No Mumbai region |
| **Railway Free plan** | $0 with $5 of usage a month, no card. Then $5 a month (Hobby) | No card, so no surprise bill: it stops when the $5 is used up. 0.5 GB disk included | Can't choose the region on Free, so it may be far from India and feel laggy. Sleeps after 5 to 10 quiet minutes, and the first request after that can fail |
| **Oracle Cloud Always Free** | $0 | A whole small machine, 10 TB of traffic, regions in Mumbai and Hyderabad | You look after a Linux server, HTTPS and a domain yourself. Oracle may take back machines that sit idle, and this server is nearly always idle |

Render's free plan is out: it has no disk, so every account and record would be lost at each restart.

The server itself is tiny: 9 MB of memory in a test with 16 drivers. **What it uses is traffic**, because each driver is sent everyone's position 30 times a second:

| Room | Server sends, per hour of play | Hours a month before Fly's $5 runs out |
| --- | --- | --- |
| 2 drivers | 0.08 GB | about 640 |
| 4 drivers | 0.3 GB | about 170 |
| 16 drivers (full) | 4.6 GB | about 11 |

(At $0.04 per GB from Singapore, after paying for an always-on machine and disk.)

### B1. Fly.io, step by step

You do the sign-up and enter the card yourself.

1. Install the `fly` command from https://docs.fly.io/flyctl/install, then run `fly auth signup`. Add a card on the Billing page and stay on the **Free** plan.
2. Create `crates/carwala-server/Dockerfile`:

```dockerfile
FROM rust:1-slim-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

FROM debian:bookworm-slim
COPY --from=build /src/target/release/carwala-server /usr/local/bin/carwala-server
ENV PORT=8080 CARWALA_DATA=/data/db.json
EXPOSE 8080
CMD ["carwala-server"]
```

3. Create `crates/carwala-server/.dockerignore` with one line: `target`
4. Create `crates/carwala-server/fly.toml`. The app name must be unique on Fly, so pick your own:

```toml
app = "YOUR-APP-NAME"
primary_region = "sin"

[mounts]
  source = "carwala_data"
  destination = "/data"

[http_service]
  internal_port = 8080
  force_https = true
  auto_stop_machines = "stop"
  auto_start_machines = true
  min_machines_running = 0

  [http_service.concurrency]
    type = "connections"
    soft_limit = 200
    hard_limit = 250

[[vm]]
  size = "shared-cpu-1x"
  memory = "256mb"
```

5. From `crates/carwala-server`, run:

```bash
fly apps create YOUR-APP-NAME
fly volumes create carwala_data --size 1 --region sin
fly deploy --ha=false
```

**Always use `--ha=false`.** Without it Fly makes two machines, and players would be split between two servers that don't know about each other.

6. Check it: `curl https://YOUR-APP-NAME.fly.dev/api/health` should answer `{"ok":true,...}`.

The Dockerfile and `fly.toml` have not been run; building them needs downloads that were outside this check.

### B2. Or Railway, without a card

1. Create the Dockerfile and `.dockerignore` from step B1.
2. At railway.com: **New Project → Deploy from GitHub repo**, and set **Root Directory** to `crates/carwala-server`.
3. Add a **Volume** mounted at `/data`.
4. Add these variables: `PORT=8080`, `CARWALA_DATA=/data/db.json`, `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=10`. The last one gives the server time to save; the default is 0 seconds.
5. Under **Settings → Networking**, generate a domain, then check `/api/health` as above.

### B3. Connect the game to the server

1. In Vercel: **Settings → Environment Variables**. Add `VITE_SERVER` = `https://YOUR-APP-NAME.fly.dev`, with `https://` and **no slash at the end**. Tick Production, and Preview if you want it there.
2. Go to **Deployments → ⋯ → Redeploy**. The address is built into the code, so nothing changes until you do.
3. Open the site in two different browsers, go **Online → Quick play** in both, and check that each sees the other car. Then make a private room and open its invite link.
4. Finish an event, run `fly apps restart YOUR-APP-NAME`, and check the leaderboard still has your time. That proves the disk works.

The browser talks to the server directly, so multiplayer uses none of Vercel's 100 GB. Because the page is https, the game opens the room over `wss://` by itself.

**Changed in the server for this** (`crates/carwala-server/src/main.rs`):

- It already allowed other sites, but with a wildcard that, by the web standard, does not cover the `Authorization` header the game sends. It now names the headers.
- It now also saves when a host stops it with SIGTERM. Before, only Ctrl-C did that, and up to 5 seconds of results could be lost.

### B4. Backups

Everything is in one file. Copy it now and then, and before every server update:

```bash
curl https://YOUR-APP-NAME.fly.dev/api/health   # wakes the machine if it is asleep
fly ssh sftp get /data/db.json carwala-backup.json
```

Fly also takes a daily snapshot of the disk and keeps it for 5 days. If the file is ever damaged, the server starts with an **empty** one and saves over it, so your own copy is what counts.

## Going back to an earlier version

- **Game:** in the Vercel project, press **Instant Rollback**. Hobby can go back only to the version right before. For anything older, `git revert` the bad commit and push. After a rollback, new pushes don't go live until you undo it: press **Manage** on the production tile and promote a deployment.
- **Server:** `fly releases --image` lists earlier versions; run `fly deploy --ha=false --image THE-OLD-IMAGE`. The data stays on the disk.
- **Turn multiplayer off:** delete `VITE_SERVER` in Vercel and redeploy. Single player carries on.

## What to watch

| Look at | How often | Act when |
| --- | --- | --- |
| Vercel → Usage → Fast Data Transfer | Weekly, and daily after sharing a link widely | Past 70 GB before the 20th |
| Fly → Billing | Weekly | Past $3 before mid-month: stop the server with `fly scale count 0` before it reaches $5 (`fly deploy --ha=false` brings it back) |
| Size of `db.json` | Monthly | Past about 50 MB. The whole file is rewritten every time something changes |

If bots use up your transfer, turn on Vercel's **Bot Protection** under **Firewall**. It is free on every plan.

### If it outgrows the free plan

In the order I would do them:

1. **Move the maps to Cloudflare R2.** Downloads from R2 are free, with 10 GB of storage and 10 million reads a month included. The maps are most of what a player downloads. It needs:
   - your own domain on Cloudflare (R2's free test address is rate-limited);
   - the packed files from `dist/maps`, uploaded with `Content-Encoding: br`, and the bucket set to allow your site's address;
   - a small code change: a `VITE_MAPS` address put in front of `/maps/` in `src/world/ZoneLinks.ts` (`openZone`), `src/world/delhi/DelhiWorld.ts` (`load`) and `src/ui/Minimap.ts` (three fetches). Don't use a Vercel rewrite for this: the data would still pass through Vercel and count.
2. **Or move the whole game to Cloudflare Pages.** Static requests there are free and unlimited, up to 20,000 files of 25 MB each, and we have 1,240 files with the largest at 2.6 MB. Test the compressed `.bin` headers there first.
3. **Vercel Pro** is $20 a month. You need it anyway if the game ever makes money, but see the voices below.
4. **Server:** paying Fly or Railway about $5 a month comes first. After that, cut the traffic (send positions less often, or in a compact format) before buying anything bigger.

## Decide before going public

- [ ] **Keep it non-commercial, or change two things.** Vercel Hobby is only for "personal or non-commercial use", and the Hindi voices (`public/voices`, `public/voicepack`) are CC BY-NC-SA 4.0: no ads, sales or paid extras. To earn money you need both Vercel Pro and different voices.
- [ ] **Show the voice credit in the game.** That licence asks for credit, and today it is only in the README. One line on the title or Settings screen is enough: Piper voices Pratham and Priyamvada, CC BY-NC-SA 4.0.
- [ ] **Street language.** The default is "Full gaali (18+)". For a public link, consider starting on Clean or Dilli, or asking age first.
- [ ] **Strangers and chat.** Quick play puts strangers in one room with open chat, and there is no report button or word filter. Private rooms only is the safe way to start.
- [ ] **Open sign-up.** Anyone can create accounts with no limit on how many. Fine among friends; add a limit per address before sharing widely.
- [ ] **Online voices.** If a voice clip fails to load, the line's text goes to Google Translate's free web voice, which has no public agreement behind it. Consider having that off by default.
- [ ] **Licence.** The repository is public but has no licence file, so nobody knows what they may reuse.

## What was tested here

A clean copy of the last commit, plus the deploy files and the `.wasm` from step A1, was built with `npm ci` and the exact build command above, with Rust blocked.

- **Build:** passed in 47 seconds; 1,240 files, 89 MB. Without the `.wasm` it fails.
- **Files:** `npx vite preview` served the page, and a map tile, a car, the people and the traffic unpacked to exactly the original bytes.
- **Headers:** a small local server that applies the rules in `vercel.json` gave the right header for every `.bin` file.
- **Playing alone:** that build, served with those rules and no server, loaded and drove in a real browser with no failed map tiles.
- **Split setup:** a build with `VITE_SERVER` pointing at the server on another address showed "Server offline" while the server was blocked, then signed in and joined a public room once it was reachable.
- **Server:** its 14 tests pass, and it saves on SIGTERM.
- **On Vercel:** deployed from the command line (A2b); map files arrive compressed once and intact, and the live game loads and drives.
- **Not tested:** Fly or Railway themselves.

## Sources

All read 24 December 2026.

- Vercel: [Hobby plan](https://vercel.com/docs/plans/hobby), [limits](https://vercel.com/docs/limits), [fair use](https://vercel.com/docs/limits/fair-use-guidelines), [paused sites](https://vercel.com/docs/errors/deployment_paused), [compression](https://vercel.com/docs/how-vercel-cdn-works/compression), [caching](https://vercel.com/docs/caching/cdn-cache), [vercel.json](https://vercel.com/docs/project-configuration/vercel-json), [builds](https://vercel.com/docs/builds), [build image](https://vercel.com/docs/builds/build-image), [Git](https://vercel.com/docs/git), [WebSockets](https://vercel.com/docs/functions/websockets), [Vite](https://vercel.com/docs/frameworks/frontend/vite), [rollback](https://vercel.com/docs/instant-rollback), [bot protection](https://vercel.com/docs/bot-management), [terms](https://vercel.com/legal/terms)
- Double compression reports: [Vercel community thread](https://community.vercel.com/t/breaking-change-pre-compressed-assets-re-compressed-at-the-edge/18744)
- Fly.io: [prices](https://docs.fly.io/about/pricing), [Singapore price](https://fly.io/pricing.md), [Free plan](https://docs.fly.io/about/free-plan), [regions](https://docs.fly.io/reference/regions), [disks](https://docs.fly.io/volumes/overview)
- Railway: [Free plan](https://docs.railway.com/pricing/free-plan), [plans](https://docs.railway.com/pricing/plans), [sleeping](https://docs.railway.com/reference/app-sleeping), [stopping](https://docs.railway.com/reference/deployments)
- Others: [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), [Oracle regions](https://docs.oracle.com/en-us/iaas/Content/General/Concepts/regions.htm), [Render free](https://render.com/docs/free), [Cloudflare R2 prices](https://developers.cloudflare.com/r2/pricing/), [R2 public access](https://developers.cloudflare.com/r2/buckets/public-buckets/), [Pages limits](https://developers.cloudflare.com/pages/platform/limits/), [Pages requests](https://developers.cloudflare.com/pages/functions/pricing/)
