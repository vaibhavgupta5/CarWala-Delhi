# Engineering notes

How the game works in detail, and the log of what changed and why. The [README](../README.md) is the short version.

## Stack

| Layer | Choice |
| --- | --- |
| Simulation | Rust → WebAssembly (`crates/carwala-sim`): Rapier 3D, custom tyre and vehicle model, fixed 120 Hz step, interpolated for rendering; frame times within 12% of the display's refresh interval count as exactly one interval (the rounding is paid back, so game time keeps to real time), and the chase camera follows the car's height on a damped spring so suspension chatter doesn't shake the view |
| Rendering | three.js `WebGPURenderer` with WebGL2 fallback (`?webgl` forces it); TSL sky; ambient occlusion (GTAO) on High/Ultra; bloom and grade; anti-aliasing setting: Sharp (SMAA + light sharpen, default) or Smooth (temporal AA + sharpen); world textures painted at 2× with 16× anisotropic filtering; dynamic resolution never below 80% (65% once ambient occlusion is off), and if that still can't hold the frame rate, ambient occlusion switches off until the quality setting changes. If frames still miss the display's refresh most of the time, the game steps down to a steady half-rate cadence (every second refresh, e.g. a smooth 30 fps on 60 Hz) rather than juddering between 60 and 30, and tries full rate again later. Draw calls are kept down: each car is compacted at build time (identical wheel parts become one instanced draw each; static parts are baked into one mesh per material, plain untextured parts sharing a vertex-coloured material per finish; the shadow pass draws a single position-only silhouette), so a car costs about 38 draws instead of 70 and 3 shadow draws instead of 14; city blocks beyond ~230 m (~340 m at night) swap to a single flat-coloured stand-in, and blocks and traffic cast shadows through simplified silhouettes on a shadow-only layer, street props are culled by distance (signs and AC units past ~120 m, trees past ~260 m), the city wall is chunked so off-screen stretches are culled, crowd and traffic upload only the instances in use, and the car's reflection probe skips people, traffic and street furniture and sees the flat block stand-ins instead of full buildings |
| Map | Node pipeline (`scripts/map`): OpenStreetMap → road graph, roads, buildings, landmarks and props → 256 m binary tiles, streamed at runtime |
| App | TypeScript + Vite, Web Audio, IndexedDB saves |
| Server | Rust (`crates/carwala-server`): axum + tokio, WebSocket rooms, JSON-file store |

### Controller vibration

Rumble comes from the car's physics, the way racing games do it (`src/input/Haptics.ts`): every vibration has a cause, and a smooth road at a steady speed is silent, so the signals that matter stand out.

| What you feel | Where | Strength from |
| --- | --- | --- |
| Crash, knock against traffic, people, carts, poles | heavy motor | the car's change of speed in the hit |
| Landing a jump | heavy motor | vertical speed at touchdown |
| Pothole, kerb edge (suspension hits its bump stop) | heavy motor | how fast the spring compresses |
| Kerb ridges | light motor | pulses at the rate the ridges pass the tyres; a buzz at speed |
| Dirt and broken road | light motor (and heavy on broken road) | speed; nothing when stopped |
| Wheelspin | right trigger | slip past the tyre's grip |
| Locking wheels, ABS working | left trigger | lock slip; ABS chatters on and off |
| Tyres sliding sideways | light motor | slip past the grip limit |
| Traction control, gear change, rev limiter | right trigger / light motor | short click on a shift, firmer under load; stutter at the limiter |
| Nitro, a metro passing overhead | heavy motor | a faint hum |

Trigger rumble needs an Xbox-type controller in Chrome or Edge; on other pads those signals move to the light motor. Strength is under Pause → Settings → Controller (Off, Light, Normal, Strong; changing it plays a short sample). Vibration stops whenever the game is paused, a menu is open, the tab is hidden, or you switch to the keyboard.

## What's in the game

- **Cars:** sixteen cars, from the Naruti 800 starter and the Naruti Omni (a cab-over microvan with a sliding door) to the Bamborghini Huracán. They include India's five best-sellers of 2025: Naruti Dzire, Byundai Creta, Bata Nexon, Naruti Wagon R and Naruti Ertiga. The Nahindra Thar (round lamps in chrome bezels, seven-slot grille, square off-road bumpers, flat-sided hard top, spare wheel on the tailgate) and the Royota Fortuner (big chrome-framed grille, long flat bonnet, seven-seater body) are the off-roaders. Each car has its own body form (how square its plan and cross-section are), so the Thar and the 800 are boxy and the Huracán is a wedge. Their side profiles were measured off CarDekho side-view photos, scaled by published length and height, and each has its own face: the Creta's full-width LED band and split low lamps, the Nexon's high DRL strips and connected V tail bar, the Wagon R's tall-boy box, and the Ertiga's chrome wings and wrap-round tails. Names are the real model's name with the brand's first letter changed, parody-style (still close to real trademarks, so check before publishing). The bodies are original designs, not replicas, but each is sized like a real car in its segment: length, width, height, wheelbase, track, tyre size and ground clearance come from published specs, and the side profile (overhangs, windscreen base and rake, beltline, roof length, rear glass) from side-view blueprints or estimates built around those specs. The reference segment is noted on each car in `src/cars/catalog.ts`. For now every car is unlocked from the start (`UNLOCK_ALL_CARS`). Each is built procedurally as a smooth lofted body with flared wheel arches (fender humps on low cars), a glass cabin with a right-hand-drive interior, and a front and rear face drawn from its reference model's design cues (`src/cars/faces.ts`): headlamp shape and projectors, DRL graphic (L, C "sting", Y, triple bar, full-width or split LED band), split low-mounted main lamps, grille type (slats, upright chrome slats, shark nose, blanked-off EV, honeycomb with a red pinstripe), intakes, tail-lamp layout (stacked verticals, Z, wrap-round, triple bars on a black panel, full-width light bars), plus cladding, roof rails, fender and bonnet vents, side scoops and spoilers where the real car has them. There are no badges or logos. Each also has door shut-lines, mirrors, handles, exhausts (none on the EV), wipers, a shark-fin antenna, a high-mounted brake light and Indian number plates. Wheels have lettered tyres, multi-piece rims with lug nuts, drilled brake discs and calipers. On High and Ultra a reflection probe follows your car, so the paint, glass and chrome reflect the actual street around you.
- **Two- and three-wheelers:** the Koyal Enfield Classic 350 (teardrop tank, round lamp in a chrome nacelle, finned single, crossed-spoke wheels, sprung saddle, long silencer, helmeted rider) leans into corners by the balanced-turn angle (tan φ = v·ω/g), pivoting on its tyres. The Gajaj RE Compact CNG auto (green tub, yellow canopy, single front wheel, bench seat, khaki-uniformed driver) tops out near 60 km/h and can lift a wheel in a fast turn. Both thump like a single-cylinder.
- **Car glass and lights:** the windscreen is clear laminated glass (faint green) with a black ceramic frit border and a sun band, so the driver shows through it; side and rear glass take the car's tint. Brake lamps fade up with the high-mounted stop lamp; reversing lamps and red reflectors sit in the rear bumper; amber indicators front, side and rear blink in slow turns, and hazards come on after a big crash.
- **Metro and railways:** OSM rail lines and stations are built into each map. Six-car metro trains (four types, in their line's colour), 12-coach trains behind a locomotive, goods trains and a white express run between stops, dwell, reverse at line ends, sound their horns and block the track physically; some sidings hold a parked rake. The minimap draws the lines (underground ones dashed), station roundels and moving trains. Stop near a metro station and press F to ride to another station for the Delhi Metro fare.
- **Ramps:** steel kickers (diamond plate, hazard chevrons) on wide roads, different per zone and marked on the minimap; traffic steers round them, and airtime pays. Placement keeps the run-up, the ramp and the landing clear of what you could hit: the road is dead straight from 12 m behind to 36 m past it, with 28 m of road behind and 45 m ahead before a junction. It stays 60 m inside the city wall, and clear of spawn points, event starts and checkpoints, rail and metro lines and station entrances. On narrow roads it hugs the side with open footpath, so no shop awning, balcony or AC unit is in the flight path.
- **Street furniture:** lamp posts, utility poles and young trees lean when nudged and snap when hit hard enough (lamps ~7 m/s, poles ~11 m/s, trees ~9 m/s). The car loses the momentum the post absorbed; the post falls as a rigid rod, bounces and stays lying on the road as an obstacle, with sparks, splinters or leaves and the right clang or crack.
- **Menus:** Asphalt-style: slanted neon tiles on the title screen, and a full-screen showroom garage. Opening the garage hides the city and stands the car on a turntable in a dark studio (light ring, softbox, wall panels picked up in the paint). Cars shows a class badge (D, C, B, A, S), rating, stat bars and real kerb weight, with a carousel of side-view silhouettes filtered by All, Cars, Bikes and Autos. Looks works like a customise screen: a bar of parts along the bottom (paint, finish, rims, rim colour, spoiler, stripes, stance, tint, underglow, plate), option tiles drawn for each part (rim styles in your rim colour, finish chips, spoiler profiles, tint film, underglow, an editable HSRP plate), and the camera flies to the part you're changing (low on the front wheel for rims, behind the boot for the spoiler, at the plate). Bikes and autos take paint and finish. Arrow keys walk the parts and the carousel.
- **Map edge:** each map is ringed by a red-sandstone city wall in the style of Shahjahanabad's: battered plinth, coursed ashlar, a crenellated parapet and octagonal bastions every couple of hundred metres with a domed chhatri whose lamp lights at night. It is solid, so nobody drives off the map, and it is the only thing at the edge: you can drive right up to it (the bastions' colliders follow their octagonal bases, so you slide off them rather than wedging in a corner).
- **Driving:** the Arcade preset steers quicker (faster rack, more lock kept at speed, stickier tyres: about 0.85 g in a 110 km/h corner), and keyboard steering reaches full lock in about 0.2 s. Automatic shift points follow each car's redline. Exhaust smoke is a faint wisp only when revved hard; damaged cars smoke from the bonnet.
- **Sound:** recorded CC0 clips (`public/audio`, sources in `public/audio/CREDITS.md`): an engine loop re-pitched to each car's firing frequency (3-, 4-, 8- and 10-cylinder, silent motor whine on the EV) with the synth on top for character, tyre squeal, the horn (pitched per car), crashes scaled by impact, gear-shift clunks, turbo blow-off and exhaust crackle on lift-off, the nitro whoosh and a recorded Indian street-traffic bed. NPC voices run louder than the engine, and the engine and street noise drop back while someone speaks.
- **Garage** (Pause → Garage): buy cars and fit eight performance parts (engine, turbo, nitro, gearbox, suspension, brakes, tyres, weight) plus a tyre compound. Each part changes real simulation parameters. You can also set paint and finish, rims, spoilers, stripes, ride height, tint, underglow and the plate. Crashes dent the body and cost engine power; pay to repair.
- **City:** traffic (cars, autos, e-rickshaws, 12 m low-floor buses, mini-trucks, commuter bikes, cycle rickshaws, handcarts and chaat stalls, all baked by `scripts/traffic`) keeps loosely to the left, squeezes past on the right, honks when blocked and stops dead for cows. Street animals are modelled on real breeds: Hariana/Sahiwal-type zebu cows (hump, dewlap, drooping ears, short horns, tail switch) that stand about and amble, and Indian pariah dogs (erect ears, sickle tail) that lie around and trot off. Vendors: fruit thelas (wooden flatbed on spoked wheels, red cloth, stepped produce pyramids, greens, bananas, a tarazu, a striped umbrella, the thelawala pushing) and golgappa carts parked at the kerb with their vendor. Pedestrians (men in shirts and trousers or kurta-pyjama, Sikh men in turbans, women in kurtas or sarees with the pallu over the shoulder, schoolchildren in uniform, elderly people with grey hair, a stoop and sometimes a walking stick, a range of skin tones, varied in height and build, with jointed knees and elbows: knees fold through each stride, arms swing with bent elbows, the limping and the elderly walk differently, and heads turn to watch a passing car or an accident) crowd the streets the way Delhi does: a few hundred people around you at midday, densest in built-up bazaar lanes and thinnest in parks, many walking or standing in groups of families and friends, thinning out at night and in the rain. They cross anywhere. Hits follow momentum: the car loses speed in proportion to what it hit (a person barely slows it, a cow takes about a quarter, a bus stops it), light vehicles, carts and animals are knocked away, spun by an off-centre hit and tipped over, and people are thrown the way accident reconstructions describe (wrapped over a low bonnet, pushed forward by a tall SUV front or onto a child), tumble in 3D with flailing limbs, land with a thud and a puff of dust (chappals flying off), slide, come to rest sprawled face-up or face-down, then get up through a kneel and limp away while bystanders stop and stare. A bump at walking pace just shoves them back, stumbling, and some come after you. Nobody gets thrown through a wall, and NPC vehicles keep out of buildings. Wreck a thela or a golgappa cart and its owner chases you. NPC barks are in Hinglish, with subtitles naming who's shouting (auto wala, bus conductor, aunty, uncle ji…). Each character has its own voice. The pools are large, a line said lately isn't picked again for a while, and lines can be opened with an interjection (arre, oye, abe…) or closed with a tag (hadd hai!, chal nikal!) from the same register; snapping a pole or tree gets its own reactions. Every line is pre-recorded in two Indian Hindi neural voices, Pratham (male) and Priyamvada (female), from Piper (`public/voices`, regenerate with `scripts/voices/build-voices.py`; the voices are CC BY-NC-SA 4.0, so non-commercial use only), and played from where the speaker stands, each character pitched and paced a little differently. If a clip can't load, the line (written in Devanagari) is spoken by Google Translate's free web text-to-speech in a Hindi voice, pitched per character and placed where they stand; this sends the line text, and nothing else, to Google, and Settings → Online voices turns it off. Offline, or with that setting off, the game uses the browser's Indian voice (hi-IN or en-IN) when one is installed (Edge and Chrome have one), and otherwise (Firefox, Brave and Zen on Linux have none) the line is shown as a subtitle only: it is never read by a non-Indian voice or a synthesiser. The engine dips while someone talks. Settings → Street language picks Clean, Dilli (rude: abe, saale, kamine, ullu ke patthe) or Full gaali (18+, the default): strong Delhi road-rage abuse such as bhenchod, madarchod, chutiya, bhosdike and harami, spoken in Hindi like the rest. Slurs aimed at groups (caste, religion, region, sexuality, women or sex work, disability) are left out on purpose.
- **Streets:** trees have leaf-card crowns and textured bark; facades, shutters, paving, asphalt and roofs have relief (normal) maps derived from their painted textures, so mortar, window reveals and paving stones catch the sun.
- **Bazaars:** shopfronts come from a 32-shop atlas. Each shop has a flex or painted-tin signboard with its name in Devanagari and English, a product line and a "Mob." number; names are generic family and trade names, not real brands. Inside are goods suited to the trade (sweets counters, saree racks, steel utensils, sacks of grain and spice, jewellery cases) lit by tube lights. Shutters are open, half-open or closed, with rust, padlocks and posters. Signs and interiors glow at night.
- **Street depth:** tin and tarp awnings over the shops, a chhajja ledge at every floor line, and split-AC units on street-facing walls. Facades carry soot streaks, peeling plaster, meter boxes and the odd line of laundry.
- **Roads:** fine-aggregate bitumen with repair patches and tar-sealed cracks. Grey interlocking pavers on the footpaths with paan stains and broken blocks. Decals add a dust band along each kerb, 560 mm manhole covers, patched potholes and oil drips. Proportions follow IRC:35 and Old Delhi references.

### Controller, map and garage (Dec 2026)

- Any controller works, including generic USB/2.4 GHz pads the browser doesn't recognise (such as the GameSir T3 Lite in its default mode): they are remapped to the standard layout. The controls card switches to the controller's layout, named, as soon as it connects, and the on-screen Gear up / Gearbox / Gear down / Map buttons show the controller buttons (RB, D-pad down, LB, View). Shifting in automatic takes over the gearbox, as on the HUD.
- Vibration needs a controller the system gives rumble to (XInput / Xbox mode on Linux); generic HID pads have none.
- The controls card is compact (two columns, top right, at most ~40% of the screen height).
- Fast travel is on the big map only (Map button, Tab or View): a list of spots in this part of Delhi, highlighted on the map, plus the other parts of Delhi.
- The engine is off in the garage: no idle drone under the menus, and the street outside is a murmur.

### Skyline, streets and metro (Dec 2026)

- **Monuments on the skyline**: the map build also writes the Red Fort walls and gates, Jama Masjid, India Gate and the canopy as small always-loaded `s_*.bin` tiles (`skyline` in the manifest). They draw wherever their own tile is far away or not loaded, with a gentler haze than the streets, so the domes, minarets and fort walls stand above the rooftops from across the map. The camera now sees 2.2 km.
- **Speed breakers**: yellow-and-black humps across lanes and side roads, on junction approaches and every ~120 m along long lanes (up to 140 per zone, seeded per zone, `StreetFeatures.ts`). The car bumps over them; they keep clear of ramps and spawn points.
- **Metro entrances**: the metro stays underground where the real one is. Its street entrances (OpenStreetMap `subway_entrance`) now show: a steel canopy over a stairwell with a red METRO board and the gate's name where the footpath is wide enough, otherwise a METRO sign on a pole above the shop boards. Press F there to ride, as before.
- **Flyovers**: only real ones. Approach ramps tagged in OSM as separate ways named after the flyover (or as embankments) now climb with the deck, so flyovers like Shivaji Flyover rise properly instead of lying flat. Named flyovers are labelled on the map in blue. Roundabouts come from OSM as before.
- **Ramps**: up to 70 per zone (one per ~420 m of suitable road, at least 140 m apart). After the full-size jumps, small 0.8 m kickers go on the old city's shorter blocks (Old Delhi: 16, up from 8).
- **Crowd**: the default is about half of before (210 people at midday on the default Pedestrians slider, which still goes to 1.6×).


### Ramps, PIN codes, big map and street talk (Dec 2026)

- **Two-sided ramps**: every ramp is a hump with a short flat top, so you can jump it from either end (both directions launch the car about 2.9 m on the big ones). Three sizes: 1.35 m, 0.8 m and 0.55 m. Placement checks the landing room on both sides.
- **More fast travel**: each zone has 9–14 named spots (Old Delhi: Old Delhi Railway Station, Gurdwara Sis Ganj, Fatehpuri Masjid, Lal Jain Mandir, Salimgarh, Delhi/Turkman/Ajmeri Gate, Kamala Market…), set per zone in `EXTRA_SPOTS` in `build-map.ts` and found by their OpenStreetMap names. The map also labels more places (monuments, markets, malls, museums, stations, big parks) in grey once you zoom in.
- **PIN codes**: the big map's travel panel has a PIN box and this map's PIN codes (`src/world/pincodes.ts`: 110001, 110002, 110003, 110006, 110011, 110013, 110014, 110016, 110017, 110029, 110049, 110066). Each sits where OSM's postcode-tagged buildings cluster, on the nearest road, and shows as a red pin with its code. A PIN on another map loads that map and puts you there.
- **Big map**: open-world style: area name, time, weather and money across the top; a legend on the right with each layer's icon and count (click a row to hide or show it, remembered); event icons by kind (sprint, circuit, time trial, rush, delivery); during an event every checkpoint is numbered and joined by a dashed race line, the next one pulsing; hover anything for a card; zoom and centre-on-me buttons, a scale bar and a north arrow.
- **Street talk**: about 40 more gaali lines across every situation (hits, near misses, honks, blocking, people, animals, stalls, wrong way, speeding, smashing street stuff), plus more openers and tags. Every line has a Piper voice clip in both voices (183 clips). `build-voices.py` now also records the `MORE` pairs. A line with a clip plays exactly as recorded, without an extra opener or tag.

### Area names and a playtest pass (Dec 2026)

- **Area names**: drive into a neighbourhood and its name slides in at the bottom right in big neon-pink italic letters, then fades (`src/ui/AreaTitle.ts`). Neighbourhoods are OpenStreetMap's place names (Chandni Chowk, Ballimaran, Chawri Bazaar, Daryaganj, Connaught Place, Lodhi Colony, Hauz Khas…), fetched with `node scripts/map/fetch-areas.ts <zone>` into `data/osm/<zone>.areas.json` and written into each map's manifest as `areas`. Near a landmark (Red Fort, Jama Masjid, India Gate) its name wins. A 45 m margin stops it flickering on a border. It also shows when you first drive out of the menu and after fast travel.
- **Fixes from playing through**:
  - The menu and pause no longer leave the car in reverse (they held the foot brake, which selects reverse when stopped; now the handbrake).
  - The menu and pause camera stays over the open street, at full distance, instead of swinging through shopfronts, awnings and trees.
  - Back on Events, Settings, Controls and Save data now sits in a footer that stays in view on long lists.
  - Events show distance in km past 1 km, gold times without `.00`, and "Not raced yet" instead of a bare dash.
  - Volume, Traffic and Pedestrians sliders show their value.
  - Key names read ↑ ↓ ← → and L Shift (the arrows used to show as "L" and "R", which looked like the Reset key).
  - Restart event comes before Quit event in the pause menu, and Quit is marked red.
  - Location toasts no longer show over the title menu, and not twice when a spot is named after its area.
  - The big map's legend folds away (folded by default on small screens).
  - With no server, ghost downloads stop retrying for a minute instead of erroring on every event start.

### Multiplayer rooms and a map-streaming fix (Dec 2026)

- **Room codes** (`crates/carwala-server/src/main.rs`, `src/net/Net.ts`, `src/net/OnlinePanel.ts`):
  - **Create room** makes a private room on the map you're on and gives you a 5-character code (no 0/O, 1/I/L or 5/S, so it's easy to read out). Copy the code or the invite link from the room screen.
  - **Join with a code** takes it in any case, with or without dashes. Opening an invite link (`?room=CODE`) does the same, and asks for a driver name first if you have none.
  - A room belongs to one map. Joining a room on another map loads that map first, then joins.
  - **Quick play** joins the public room of the current map (overflow rooms past 16 drivers). Only public rooms are listed by `GET /api/rooms`; private codes are never listed.
  - You arrive on the road just behind the host, facing their way. **Go to** next to any driver from the room screen.
  - The first driver in is the **host** and can **Remove** a driver. When the host leaves, hosting passes to whoever has been in longest.
  - An empty private room stays open for 10 minutes, so a reload or a dropped connection doesn't lose it. A reload puts you back in the room you were in (that tab only), and a dropped connection retries a few times. Leaving on purpose, or being removed, doesn't.
  - **Race the room**: everyone lines up on a starting grid (two abreast, rows behind the line) and the countdown runs to the server's start time.
  - In a room, a badge at the top shows the code and driver count (click it for the room screen, hidden during events), and **Y** opens a chat line.
  - A minimised tab or phone keeps sending its parked car's position once a second, so it doesn't vanish from the room.
  - **Shared time and weather**: the host's clock, clock speed and weather are the room's. Everyone else snaps to them on joining and follows after that (the clock is corrected only when it drifts by more than a couple of in-game minutes, and weather changes blend in as usual). Their own weather setting and weather cycle pause while they're in the room and come back when they leave. A new host carries on from the sky everyone already has. The server keeps the last sky so newcomers get it in the welcome message (`{"t":"sky","hours","weather","scale"}`, host only, checked by the server).
  - API: `POST /api/rooms/new {zone}` (signed in) → `{code, zone}`; `GET /api/rooms/{code}` → map, drivers, full; WebSocket `/ws?token=…&code=CODE` or `&zone=starter`.
- **Fast travel and the big map no longer leave the map half loaded**:
  - Tile loading used to finish against the car's old position, so the streaming loop unloaded the new tiles straight away. That's why you saw buildings but no roads. Each wait now carries its own spot, and streaming stays centred there until the car arrives.
  - Vite now serves map tiles gzip-compressed (`gzipMaps` in `vite.config.ts`: 157 KB → 51 KB a tile), which matters over a tunnel or a phone connection.
  - A "Travelling to …" notice shows while a far jump is loading.
  - The big map lays out properly on phones.

### Loading splash and drivers on the map (Dec 2026)

- **Loading splash**: a poster of Delhi in place of the plain loading text.
  - The scene: a striped retro sun behind India Gate, with Jama Masjid, Qutub Minar, the Red Fort wall, the Lotus Temple and the Pitampura TV tower in silhouette. Kites in the sky, palms, power lines, and a car and an auto-rickshaw on a neon road. Over it go a halftone print texture, a big tilted outlined CARWALA logo, the map's name, rotating tips, a spinner and a progress bar that moves with each loading step.
  - It's drawn in SVG straight in `index.html`, so it shows before any script downloads. `src/ui/Splash.ts` adds the tips and progress.
  - The colours follow the map being loaded: Old Delhi at dusk (pink and orange), Central Delhi at night (neon blue), Lodhi Road in the golden morning, Hauz Khas in green and gold.
  - Portrait phones get a taller crop that keeps the car and Jama Masjid in view, with the logo in the extra sky. Reduced-motion settings stop the animation.
- **Other drivers on the maps** (online rooms):
  - Every driver gets a colour, the same on everyone's screen, used for their name tag, minimap and big-map markers.
  - On the minimap: their heading and name. When they're off the radar, a white-ringed marker with their initial sits on the edge, pointing their way.
  - On the big map: a bigger arrow with a name pill (and "host"). Hovering shows how far away they are; clicking drops you on the road right behind them.
  - The big map's fast-travel list starts with "Drivers in room CODE", nearest first, with distances. Hovering centres the map on them; clicking travels.
  - Travelling to a driver is blocked during an event ("Finish or quit the event first"). A reload puts you back in the room where you were, rather than pulling you to the host.
  - The map tooltip flips to stay on screen near the right and bottom edges.
- **Scrollbars**: every scrolling panel (menus, Online, Events, the big map's lists, the garage) has the same slim game-style bar: a squared accent-coloured thumb (yellow, cyan on the map) on a faint rail with a centre line, cyan while dragged. Chrome, Edge and Safari get the full look; Firefox gets a thin bar in the same colours.

### Online lobby and player list (Dec 2026)

- **Online screen** redone as a game lobby: dark squared panels, a big CARWALA ONLINE header with your initial, wallet and signal bars (ping), and Play / Leaderboards tabs. Rows light up white on hover.
- **Join a session**: type your driver name, then the room code in five big boxes. Typing, pasting or autofill spreads across the boxes, lower case is fixed, Backspace and the arrow keys move between them, and Enter goes from the name to the code to Join. No separate sign-up: the first join makes your profile under that name. Typing a different name later renames it (`POST /api/rename`; leaderboard times keep the old name). Next to it: Create private session, Quick play, and Rejoin for the last room (up to 10 minutes).
- **Invite links** open straight on this screen with the code filled in and the cursor in the name field.
- **Live now**: the public sessions going on, with each map's drivers, a fill meter out of 16, a Racing tag, and Join (or Travel & join for another map). It refreshes every 5 seconds and counts everyone online, private sessions included; private codes and their drivers are never listed. `GET /api/rooms` now returns `{rooms, online, privateRooms}`.
- **In a session**: the code in big boxes with Copy code and Copy invite link, then a **Players** table: position, colour, name, HOST and YOU tags, car, what they're doing (Driving, In menus, Racing · event name) and how far away, with Go to (and Remove for the host). Beside it: the room's chat (fills in live, starts fresh in each room), Race the room, and Leave session. On a phone the rows become compact cards.
- **In-game player list**: press **L** while driving for a small list at the top right: room, map, count, and each driver with what they're doing and their distance. It also pops up for 4 seconds when someone joins.
- Each client reports what it's doing with a new `status` message, which the server checks and passes to the room only when it changes.

### Map edge fix and a Garage button (Dec 2026)

- **Cars no longer stop short of the map edge.** The map build added an invisible 8 m wall 25 m inside each map's bounds, left over from before the visible city wall existed. Cars hit it in the middle of roads and pavements, about 30 m before the wall, with people walking on past it, and could wedge against it. The map build no longer makes it (`scripts/map/build-map.ts`), and all four maps are rebuilt; the visible wall's own colliders keep everyone in.
- **Bastion colliders** are now octagons matching the towers' bases, not 15 m squares, so a car meets the wall and a bastion at open angles and slides out, rather than wedging in a right-angled pocket.
- **Garage button** on screen under Map, with its own key, **V** (D-pad left on a controller; rebindable in Controls). It opens the full garage from anywhere while driving, as the pause menu's Garage does; during an event it says to finish or quit first.


### Free roam and race sessions (Dec 2026)

- **Pick a mode when you start a session.** On the Online screen, under "or start one", two cards: **Free roam** (drive the city together, chat, start a race whenever you like; how rooms always worked) and **Race** (a race lobby). Create private session and Quick play both use the mode picked. "Live now" tags every public session Free roam or Race and joins it in that mode. Joining by code or invite link takes the room's own mode.
- **Race sessions** open on a race lobby card (and come back to it after each race):
  - The host picks the next track from the map's events (the nearest one is picked to start); everyone else sees its name and kind.
  - Everyone presses **Ready up**; a meter shows how many are ready, and the race starts on its own the moment everyone is. The host can also **Start now** with whoever is there.
  - Places score 10, 8, 6, 5, 4, 3, 2, 1 points. When the first driver finishes, the others get a "45 s left" warning; anyone still out when it runs out is DNF (no points) and their event ends.
  - After each race the lobby shows the last race's results (with DNFs) and the session standings, and readiness resets for the next one.
  - The Players table shows Ready / Not ready instead of what people are doing; the room badge reads "Race · CODE · 1/3 ready"; L's list says "Race · Room CODE".
  - Someone who joins mid-race waits for the next one. A driver leaving mid-race can end it if everyone left has finished. If the host leaves, the next host keeps the track (or picks one).
- Server: rooms have a `mode` (`POST /api/rooms/new {zone, mode}`, `/ws?zone=…&mode=race`; public race sessions are keyed `race:<zone>`). New messages `track {event}` (host) and `ready {on}`; `race` carries the entrants; final `results` carry `dnf`, `standings` and `round`. Unit tests cover ready-up starts, points, DNFs and a driver leaving mid-race.

### Poster-themed menus and the Metro announcer (Dec 2026)

- **Title screen and garage** use the loading poster's look and colours, which change with the map you're on (Old Delhi dusk pink, Central Delhi neon blue, Lodhi Road morning gold, Hauz Khas green). They get a sky-coloured wash over the live street or showroom, the print halftone and vignette, the tilted, outlined gradient logo with a striped retro sun behind it, the map name, and ink-dark tiles and cards with a zone-coloured edge and hard poster shadows. The Drive tile and buy buttons use the logo's hot gradient. The colours are `--t-*` variables on `body[data-zone]`, set alongside the splash (`Splash.setZone`). Phones get a two-column tile layout that fits a 375 px screen.
- **Metro announcer:** a ride now plays a three-note chime, then "Agla station … hai. Darwaze baayi/daayi taraf khulenge. Kripya darwazon se hatkar khade hon." in Hindi and "Next station is … Doors will open on the left/right. Please mind the gap." in English, like the real trains. The board shows both lines and lights up the one being spoken; the door side is picked at random, and the voice and board agree. Any key or a click skips the ride. All 18 stations on the maps are voiced in Piper's Priyamvada (72 clips, about 3 MB, in `public/voices/metro`), with a band-limited PA sound and a short carriage echo. The English lines are written in Devanagari, so it's the same voice with an Indian English accent. Regenerate them with `scripts/voices/build-metro.py <dir with hi_IN-priyamvada-medium.onnx>`, which also writes `src/ui/metroClips.ts`. Like the street voices, these are CC BY-NC-SA 4.0, so non-commercial use only. A station with no clips rides in silence for 3.2 s, as before.
- **Location above the minimap:** the neighbourhood or landmark you're in (the same name the big area title announces) now stays above the minimap in small heavy italic lettering, with the time and a weather tag in the map's colour under it. Outside every named area it shows the map's name (Old Delhi…). The big area title still slides in when you enter a new area, as before.
- **Big map, pause-map style:** hovering a place in the fast-travel list (or a PIN code, or a driver in your room) now drops a pin on it with its name and distance on a card, pulsing rings and a dotted line from your car, and the map glides there so the pin sits in the part of the screen the list leaves free. Moving off the row clears it. The map itself got a pause-menu frame: a full-width top bar (a white MAP tag, the area in heavy italics, time, weather and money on the right), the land laid on a deep blue sea with a soft shadow and swell lines, a vignette, flat square-cornered panels with list rows that go white under the pointer and section banners in the map's colour, a ring-and-ticks map cursor, and button prompts along the bottom right (Waypoint, Clear, Pan, Zoom, Back).
- **Ajmeri Gate and the other city gates:** Ajmeri Gate was built but hidden: generated buildings were allowed within 2 m of it, so shops walled it in on every side, and fast travel left you on Lal Kuan Bazar facing away from it. The map builder now keeps generated buildings 14 m back from the city gates (fort gates keep the old 2 m), so they stand in an open square you can see from the roads around them. Turkman Gate, which OpenStreetMap tags only `historic=yes`, is now built as a gate instead of a plain block. Fast travel to a named place (`EXTRA_SPOTS`) now starts on a road 25–90 m short of it, heading towards it, so it's in front of you when you arrive (this also found start points for Sunder Nursery and JLN Stadium, which used to be dropped). Gates, forts, mosques, temples, gurdwaras, tombs and the like among the fast-travel spots are landmarks now, so the area title and the location above the minimap name them when you're close. All four maps were rebuilt.
- **Every fast-travel spot checked:** all 48 spots in the four maps were driven to and looked at. How a start point is picked now (`spawnFacing` / `faceOr` in `build-map.ts`):
  - It looks for the place's own outline (the building before its grounds, so the JLN Stadium start faces the stadium rather than its car park) and counts it as seen only if at least a third of it within 35° of straight ahead is in clear view. Buildings 6 m or taller block the view; so do tall walls close in front, within eight times their height.
  - It takes the best view among the nearest few hundred candidates, on any road, named or not: unnamed roads used to be skipped, which lost several spots.
  - For an ordinary place it uses a street before a 2.5 m service lane or car park at the same distance; for a monument it uses whichever view is best (Jama Masjid starts in the lane facing its steps).
  - Monuments must be ahead of the car (within about 50°); parks may be off to one side.
  - Set `SPOT_DEBUG=1` when running `npm run map` to log the outline each spot uses. The build log prints `ok` or `BLOCKED` and the distance for every spot.
- **Humayun's Tomb is built**: OpenStreetMap has only its 3 m plinth, so the map showed a flat red slab. `emitMughalTomb` (`landmarks.ts`) now builds an arcaded plinth, a chamfered red-sandstone mausoleum with marble-framed portals, corner chhatris and a white marble dome on a high drum. No road sees into its walled garden, so fast travel puts you on the lawn inside the west gate, with the tomb 130 m ahead.
- **Other fast-travel fixes**:
  - India Gate starts 170 m down Kartavya Path instead of 280 m, so the arch isn't lost in haze.
  - Chawri Bazar was added.
  - A parcel delivery could start exactly on the first fast-travel spot, its marker standing over the car; deliveries now start 60 m or more from it.
  - Shop awnings now stop 0.4 m short of the carriageway, so narrow lanes (Hauz Khas Village) no longer get a tin roof the camera sits under.
  - Nizamuddin Dargah and Chausath Khamba are reached only by footpaths through the basti, so their spots start on the nearest road, 57–71 m away.

### Drive across the maps (Dec 2026)

- **Old Delhi, Central Delhi and Lodhi Road are joined:** drive from Chandni Chowk down to Connaught Place and on to Lodhi Garden with no loading screen. The maps are still built separately (`npm run map`); they now meet on two lines of latitude, called seams: 28.6383° N between Old Delhi and Central Delhi, and 28.6062° N between Central Delhi and Lodhi Road. Each line was picked where no road runs along it. As you cross, the area name, minimap, title-screen colours (`body[data-zone]`), events, coins, traffic and people switch to the new map. Your save remembers which map you're on.
- **How the maps meet (`scripts/map/zones.ts`, `build-map.ts`):**
  - `SEAMS` lists each seam. Joined zones share one scale latitude (`JOINED_SCALE`) and keep their projection origin, so one map's coordinates are the other's plus a fixed offset.
  - Each zone fetches OSM data 0.0012° past its seams (`fetchBox`). That way both sides see the same junctions near the line.
  - The builder cuts roads, ground, props and colliders exactly on the line (`setSeamClip` / `ClipPlane` in `mesh.ts`). Buildings, gates and walled compounds are never cut: each goes whole to the map that holds its centre.
  - Spawn points, places, areas and the road graph stop at the line. A road cut there ends in a dead-end node, and traffic drives off at those nodes instead of turning back (`RoadGraph.markSeams`).
  - The manifest lists each seam under `links`: the neighbour, where the line is, the stretch of it that is open, the neighbour's offset and its bounds in this map's coordinates. The city wall goes round this map and its neighbours (`Boundary` and `outline`), with a gap where they meet.
  - `fetch-osm.ts --merge` adds newly fetched elements to an existing `data/osm/<zone>.json`.
- **In the game (`src/world/ZoneLinks.ts`):**
  - Within about 650 m of an open seam, the neighbour opens in the background. Its manifest and road graph load, and its rail, ramps, speed breakers, metro entrances and wall are built one per frame. Its minimap picture is drawn about 1.5 ms per frame, then cut into 512 px tiles that go to the GPU one per frame (one zone-sized picture, some 60 MB, stalled the first frame that drew it). Its new shaders compile ahead of time (`compileAsync`).
  - The neighbour sits at its offset and streams tiles round the car in its own coordinates. Its colliders go into the sim through a translating view (`SimBridge.framed`), and the tiles share the driven map's materials, so they need no new shaders.
  - Once the car is 3 m past the line, `Game.enterZone` hands over:
    - The sim's origin moves to the new map (`sim_shift_origin`: the car keeps its speed; colliders and NPCs move with it).
    - The two maps swap roles. Traffic and people near you carry over onto the new map's roads.
    - The minimap, walls, trains, area titles, events and coins switch to the new map.
  - The map you left stays loaded until you are about 950 m from the seam, so turning back costs nothing. Only the map you're on and the one you're heading for are ever in memory.
  - Until the neighbour has loaded around the crossing point, an orange barrier closes the seam and a toast says "Loading …". With a normal connection you never see it.
  - The seam is also closed during an event, in a private room and in a race session ("Finish or quit the event to drive on", "Room CODE stays on this map"). In a public free-roam session you move to the new map's public session when you cross.
  - Fast travel works as before. Spots and PIN codes on this map are instant; the other maps still load with a reload.
- **Events kept their routes:** events are picked at random from the road graph, so the wider maps would have changed every route and orphaned its records and ghosts. `src/game/events.frozen.json` keeps each map's events as they were before the seams, rescaled to the shared projection. To rebuild it, run `node scripts/map/freeze-events.ts data/backup-2026-12-20/maps` (the maps as they were, kept with their OSM data in `data/backup-2026-12-20/`).
- **What moved:**
  - Daily coins have new ids on the three joined maps, so they all come back once.
  - Ramps and speed breakers are placed afresh.
  - A few spots shifted a little with the new map data: Khan Market (144 m, now facing the other way), National Museum (64 m) and Sunder Nursery (4 m).
  - The wider Old Delhi map gained an Ambedkar Stadium spot.
- **South Delhi (Hauz Khas) is still separate.** It starts about 1.8 km south of Lodhi Road, so you reach it by fast travel. Joining it later would take three steps:
  1. Close the gap, either by extending Lodhi Road's bbox south to Hauz Khas's north edge (or Hauz Khas's north to Lodhi's south), or by adding a strip zone between them.
  2. Give the zones on that seam `scaleLat: JOINED_SCALE`. This changes Hauz Khas's scale slightly; rerun `freeze-events.ts` against the old builds first so its events keep their routes.
  3. Add a `SEAMS` entry, run `fetch-osm.ts <zone> --merge` for the zones that grew, then `npm run map`. Nothing in the game needs to change: a new seam shows up in the manifests' `links`.

### Flyovers you can drive onto (Dec 2026)

- **On-ramps start on the road.** Flyover elevations come per OpenStreetMap node, climbing from the node where the ramp meets the street. The deck, though, only starts where the junction is cut back, up to 30 m further on, and by then it was a metre or so up. The wheels missed that lip, so the car drove in under the deck and into the first pier. Now a ramp end that meets the ground stays flat through the junction, then climbs at 10.4% until it joins the flyover's own 6.5% profile, resampled every 4 m (`groundRampEnds` in `scripts/map/roads.ts`).
- **Wider decks.** OSM rarely tags a flyover's lanes, so a one-way carriageway got one lane and a 4.5 m deck. Flyovers and their named approaches (tertiary and up) now default to two lanes each way, with a metre of shoulder: at least 8 m one-way and 15 m two-way. A flyover's two carriageways are separate ways in OSM, sometimes only 8–10 m apart, so each deck is narrowed to keep 0.4 m clear of the one beside it, and neither parapet stands in the other's lanes (`separateDecks`). Traffic gets the extra lanes too.

### Waypoints, roadside trees, traffic and frame rate (Dec 2026)

- **Waypoints you can see.** A waypoint set on the big map now snaps to the nearest road, so the route reaches it and "You have arrived" comes when you get there. Before, a click on a block left it among the buildings. A purple light column with a ring on the road marks the spot (`RoutePath.beacon`), and the radar shows a ★ that stays on its rim when the waypoint is out of range. Event routes keep their own gold beacon.
- **No trees in the road.** Roadside trees were placed from their own road only, so some stood on the road next to them, at junctions, on slip roads or under a flyover. Park trees were checked against buildings only. Now `npm run map` drops any tree within a road's half-width plus 1 m, decks included (`furniture.ts`, `SegmentGrid.forEachNear`). The build log reports how many were dropped as `treesOnRoad`: 206 / 860 / 751 / 355 for Old Delhi, Central, Lodhi and South.
- **Lighter traffic.** The base count is 100 vehicles at 1× density, down from 140. Rush hour, night and weather still scale it, and the Traffic slider under Settings still goes from 0 to 1.6×.
- **Fewer triangles.** Each tree's inner canopy (hidden behind its leaf cards, but also drawn into the sun's shadow map) dropped from 900 to 400 triangles. A street view on Low went from about 1.07 M to 0.84 M triangles a frame.
- **High by default** (was Medium). Saves still on Medium move to High once; after that they keep whatever the player picks.

### Smoother rivals and an easier Online screen (Dec 2026)

- **Other players' cars no longer stutter.** Each client sent 15 times a second and the server relayed on its own 15 Hz tick. The two ticks drift apart, so some relays repeated a state (the car stopped for a frame) and the next jumped. Positions were also stamped with when they arrived and joined with straight lines. Now:
  - Clients send 20 times a second, stamped with their own clock (`c` in the `state` message). The send timer carries its remainder, so sends stay evenly spaced at 60 fps (a reset rounded 20 Hz down to every 4th frame). The server relays at 30 Hz with that stamp (element 9 of each `states` row).
  - Repeats are dropped. States are placed by when they were sent, mapped onto our clock from the fastest delivery so far, so network jitter doesn't become speeding up and slowing down.
  - The car follows a Hermite curve through the states and keeps going for up to 250 ms if the next one is late. It's drawn 60 ms in the past plus how late states have been arriving lately, then eased onto the curve.
  - The code lives in `src/net/interp.ts`. `node scripts/net-smooth.ts` (part of `npm test`) replays a car over a bumpy network (40 ms plus random delay, 2% spikes of 150 ms) through it. Drawn speed varies ±1.8 m/s around a steady 25 m/s (it was ±22.9, with the car stalled on a quarter of frames), and the car is drawn about 70 ms closer to where it really is. With a server older than this, a client still works, just less smoothly.
- **Online screen, simpler:** your driver name and the mode (Free roam / Race) sit in one strip at the top, set once. Under it are three choices, each one click from driving:
  - **Quick play:** the public session on this map, with how many are in it.
  - **Play with friends:** creates a private room and opens it with the code.
  - **Join a friend:** five boxes. It joins as soon as the fifth character is typed or pasted, and pasting an invite link works too. Opening an invite link puts this card first, filled in. A room you left in the last 10 minutes gets a Rejoin button.

  Below them, the public sessions on now, each with a Join button. In your own room, "Copy invite link" is the main button, with a tip while you're alone. Errors say what to fix (no name: "Pick a driver name first"). The panel uses the map's poster colours, like the other menus. The three cards stack on screens under 720 px.

### All of Delhi on the big map, and PIN codes that work (Dec 2026)

- **One stitched map.** The big map (Tab) now shows all four maps in their true places: Old Delhi, Central Delhi and Lodhi Road joined at their seams, and Hauz Khas 1.8 km south-west of Lodhi Road, with the unmapped gap marked "Not mapped". The ⊞ button zooms out to the whole city. The wheel now zooms towards the pointer. The map you're driving is outlined in teal, and each map's name shows on a tag when zoomed out.
  - Other maps' roads, parks, railways and metro lines, place names, monuments, metro stations, fast-travel spots and PIN points all show and can be hovered.
  - Click a » spot or a ⌖ PIN to go there. On another map this reloads into it, at that spot. Clicking another map's streets zooms to that map.
  - The other maps load the first time the big map opens: their `manifest.json`, then one `world.json` at a time. Their pictures (0.5 px/m, plus a quarter-size one for zoomed far out) are drawn a few milliseconds at a time in idle moments and kept, so opening the map doesn't stall. Close in, the map you're on still uses its full-detail picture, and only the tiles on screen are drawn.
  - Positions come from each map's projection (`lat0`, `lon0`, scale) in `src/ui/delhiMap.ts`. For joined maps, this matches the seam offsets in the manifests to the centimetre.
- **PIN codes fixed.** Breaks found and fixed:
  - After you travelled by PIN, the hidden PIN box (or a list button) could keep the keyboard, so keys went to it instead of the car. Closing the map now drops focus.
  - Tab inside the box moved focus instead of closing the map. Escape did nothing. The box accepted letters, and only showed this map's PINs.
  - Arriving on another map by PIN first loaded your last spot, then jumped. The game now starts at the PIN.
  - The "not found" toast listed all twelve PINs. It now names the two closest.
- **Easier PIN entry.** With the map open, type digits anywhere and they go into the PIN box. The box takes digits only and suggests matching PINs as you type: this map's first, the others tagged with their map. Arrow keys pick one and Enter goes. Six digits that match a PIN go by themselves after half a second. Every PIN the game has is listed, not only this map's. Code: `src/world/pincodes.ts`, `pinBox` in `src/ui/Minimap.ts`, and the styles in `src/ui/bigmap.css`.
- **Checks:** `node scripts/bigmap-check.ts` (282 checks) covers:
  - PIN typing, lookup and messages;
  - that every manifest has its PINs, near their post offices;
  - that the seam offsets match and the maps meet without overlapping, with Hauz Khas in its gap;
  - the screen ↔ map maths and hit-testing.

### An F1 car and an army gun truck (Dec 2026)

Two new vehicles in the garage, under Cars. Both are built in code from real dimensions; the bodies and liveries are our own designs, not copies.

- **Gerrari SF-25 (F1 car), ₹3,00,000, class S.** Built to the 2022–25 rules: 5.63 m long, 2.0 m wide, 0.95 m tall, 3.6 m wheelbase, 18-inch wheels with 720 mm tyres (305 mm wide at the front, 405 mm at the rear), 800 kg with the driver.
  - Halo, raised nose, front wing with four elements and endplates, undercut sidepods, a shark-fin engine cover, a rear wing with DRS flap and beam wing, floor and diffuser, wishbone suspension, wheel covers, and a driver in a helmet.
  - Livery: the paint is the body colour. Stripes pick the accent: carbon, a centre stripe, or twin pinstripes. The stripe colour also paints the wing endplates, halo and helmet. The default is blue with saffron.
  - Driving: 0–100 km/h in 3.3 s, 0–200 in 6.6 s, about 345 km/h flat out, 100–0 in 17 m, 2.7 g of grip at 150 km/h. The floor sits 7 cm off the road and drops to about 1 cm at top speed as downforce pushes it down. The physics body rides higher, so speed breakers and the stunt ramps don't stop it.
- **Nahindra Armado (army patrol truck), ₹85,000, class A.** An armoured 4x4 in the spirit of the Indian Army's light specialist vehicles: 4.4 × 1.96 × 1.98 m, about 2.5 t, 318/80 R17 tyres (0.94 m tall), about 0.45 m off the ground. The 2.85 m wheelbase is our estimate.
  - A ring mount on the roof with a heavy machine gun, gun shield and gunner. They turn to face where the camera looks. The gun is for show and doesn't fire.
  - Also: a grille guard, snorkel, whip antenna, spare wheel and jerry cans on the back, black fender flares, and an army stencil number from the plate text.
  - Paint: matte olive. Stripes pick the camouflage: plain, woodland or desert.
  - Driving: heavy, soft and slow to turn, with 4x4 and off-road tyres. 0–100 km/h in 12 s, about 170 km/h flat out.
- Both are ready to drive while every car is unlocked. With `UNLOCK_ALL_CARS` off, you buy them at the prices above. Each costs about as many draw calls as the other cars, with a third of the triangles.
- Code: `src/cars/models/` (`f1.ts`, `gunTruck.ts`, and the shared parts in `kit.ts`), hooked in from `buildCar` in `src/cars/CarModel.ts`.

### Lamps off the lanes, a real metro viaduct, and cleaner seams (Dec 2026)
- **Street lights and poles stay out of the lanes.** 632 lamp posts and electricity poles stood inside a carriageway, many of them under or on flyovers. Now each post checks every road near it, at its own height, and moves up to 6 m along the kerb to a clear spot or is left out. Flyover decks get their own lamps on the parapets, every 30 m on both sides (1,019 across the four maps).
- **Flyover piers.** 21 piers stood in a lane under the deck. They now shift sideways or narrow to fit a median. Where a road is too wide for that, a portal frame goes up instead: a column on each side and a beam under the deck (10 in Lodhi Road).
- **Elevated metro like the Delhi Metro's.**
  - The deck runs 12.5 m up, on a U-girder 5.2 m wide and 1.9 m deep, with 1.15 m parapets.
  - Single octagonal piers with a hammerhead cap stand every 27 m, only on a median or the roadside, shifted up to 12 m to find one. Twin tracks share one deck and one row of piers.
  - Ramps climb from the tunnel mouth at 3.5% inside their own walled trough. A portal now moves back down the line when its ramp would meet a road.
  - Before, the Blue Line west of Rajiv Chowk came out 0.7–6.4 m above Panchkuian Road and Bangla Sahib Road. Now it surfaces at (596, 1465) in Central and is at full height before it reaches the road.
  - No metro station sits on an elevated section of any map, so there is no raised concourse.
- **Mainline railways.** In Old Delhi, 22 points of track sat less than 5 m above a road, at Kela Ghat, Ring Road, MG Marg and the Loha Pul approach. The line now rises at up to 4% onto embankment or viaduct where a road passes under it (233 raised crossings, 39 portal frames). Short bridges over lanes are level crossings.
- **Checks.** `node scripts/map/check-structures.ts` checks every map for posts in lanes, piers in lanes, track too low over a road, and metro at grade. It found 683 problems before and finds 0 now. `node scripts/map/check-seams.ts` checks each seam for roads that don't meet, height or width steps, geometry past the line, overlapping buildings, and rail gaps; it passes.
- **Seams.** Rail lines are now cut at a seam, as roads are. The neighbouring map's trains run and show on its side of the line, so trains don't appear twice or vanish when you cross. Generated buildings stop at the line rather than reaching into the neighbour's side.

### Gunsmith garage and one menu system (Dec 2026)

- **Build screen.** The garage works like a weapon gunsmith now. The car sits on the turntable, performance parts are listed down the left, style parts down the right, and the car's ratings sit underneath. Pointing at a part draws a line to it on the car, and opening a part moves the camera to it.
- **Fewer steps.** Each performance part has a one-tap button for its next level. **Max out** shows the total cost and fits everything at once. Inside a part, the first press picks an option and shows its effect, and the second press (or **Buy & fit**) buys it. Levels you bought once refit for free.
- **Ratings with deltas.** Top speed, acceleration, handling, braking and nitro are shown as bars. A part's gain shows in green and its cost in red before you pay for it.
- **New body parts.** Spoilers are now a lip, a ducktail, a swan-neck GT wing or a pedestal wing. Each is shaped to the car and sits on the boot lid, or on the roof edge on hatchbacks and SUVs. There are also front and rear bumper kits (splitter and diffuser), side skirts, and four horns. The F1 car and the gun truck only show the parts they actually have. On those two, the livery choice picks the F1 stripes or the truck's camouflage.
- **One look for every menu.** Pause, settings, events, controls, save data, Online, toasts, the controls card and the tuning panel all use the same panel. Each has a header with a close button, a scrolling body and a footer with Back. They share the same sizes, buttons, switches, sliders and focus ring. Esc or B goes back one step. LB/RB switch tabs and the d-pad or arrow keys move between buttons. On phones the panels go full width, and the garage shows the car at the top with a scrolling sheet of parts below it.

### Monuments rebuilt to the real buildings (Dec 2026)

28 monuments across the four maps are now modelled on the real buildings, in red sandstone, white marble, buff stone or plaster as the originals are. Sizes come from published dimensions, fitted to the OpenStreetMap outlines.
- **Old Delhi.**
  - **Red Fort, Lahori Gate.** A 21 m gatehouse between half-octagonal towers, each 23.5 m tall with a marble-domed kiosk on top. It has a marble-framed arch, three tiers of niches, merlons, a screen of seven white chhatris and two slender minarets. The fort's Delhi Gate is built the same way.
  - **Jama Masjid.** A courtyard about 100 m across, raised 5.5 m (the real plinth is about 10 m, lowered here so the stairs reach the street), with its ablution tank (17 × 15 m). The prayer hall has a central arch and arcades. There are three striped marble domes and two 40 m minarets, each with three balconies and a kiosk on top. Arcaded cloisters, and three gatehouses with stairs.
  - **Gurdwara Sis Ganj Sahib.** Three storeys of white marble arcades on the Chandni Chowk front, a golden dome and corner kiosks, and the Nishan Sahib flagpole.
  - **Delhi, Turkman and Ajmeri Gates.** Stone city gates with red trim, a 12.5 m parapet and merlons.
- **Central Delhi.**
  - **India Gate.** 42 m tall, with a 9.1 m wide arch on a red Bharatpur stone base. It has the cornice, the attic with INDIA in raised letters, stepped stages and a shallow bowl on top, and the eternal-flame plinth under the arch.
  - **The canopy east of it.** A 22 m canopy on four clusters of columns with a domed top, and the Netaji statue.
  - **Gurdwara Bangla Sahib.** Two storeys of marble arcades, a golden onion dome and gilded kiosks.
  - **Jantar Mantar.** The Samrat Yantra (a 21 m gnomon on a 35 m base with its stairs and its two quadrants), the two Ram Yantra cylinders, the two Jai Prakash bowls and the Misra Yantra.
- **Lodhi Road.**
  - **Humayun's Tomb.** 47 m to the gold finial. It stands on an 8 m terrace (17 arched cells to a side) and has a chamfered square body with tall arched entrances, four corner kiosks and a white marble double dome.
  - **The gateways of Humayun's Tomb and Bu Halima's garden.** These were built as Red Fort towers before. Now they are 15 m Mughal gatehouses with arches on both faces and chhatris.
  - **Lodhi Garden and Nizamuddin.** The octagonal tombs of Muhammad Shah Sayyid and Isa Khan have verandas and chhatris, and Sikandar Lodi's tomb is the plain kind. Sabz Burj has its blue-tiled drum and turquoise dome. Shisha Gumbad has its blue tile band. Bara Gumbad stands with its three-domed mosque.
- **Hauz Khas.** Firoz Shah Tughlaq's square domed tomb, and the two madrasa wings: long arcaded halls with domed kiosks.
- **Roads and frame rate.** Colliders stay off the roads: gate piers and outlines that overlapped a carriageway are pulled back. The build log lists each monument's triangle count and flags any collider that overlaps a road; none does now.
  - Further away you see a simpler copy, at 10–45% of the triangles.
  - The largest are Jama Masjid (about 17,400 triangles) and Humayun's Tomb (about 9,800). The busiest Old Delhi tile has about 23,000.
- Code: `scripts/map/landmarks.ts` (forts, gates, Jama Masjid, India Gate, Humayun's Tomb), `landmarks-heritage.ts` (gurdwaras, Jantar Mantar, the Lodhi and Hauz Khas tombs) and `landmarks-kit.ts` (shared arches, domes, kiosks and the build report).

### Pedestrians that walk like people, and street fights (Dec 2026)

People used to pop into view in the middle of the street, slide along with their feet skating, turn on the spot and drift into the road. Now:
- **No pop-in.** New people appear where the camera can't see them: out of frame, or behind a building (checked with a line of sight from the camera). In plain view they only appear more than 70 m away (50 m if the streets have thinned out). Everyone fades in and out over 0.55 s with a dithered fade, and their shadows fade with them. People leave only when out of sight, or by fading, and everyone fades out with distance between 134 and 150 m. Hand detail fades over 38–46 m instead of switching off. The crowd stays at 205–214 of its 210 target while driving. It used to dip to 163 when a busy block dropped out of range all at once: new people were tried anywhere on the map, and 19 of 20 tries were too far away to use. Now they are tried only on streets within reach, from a list rebuilt a slice at a time.
- **Feet stay planted.** Stride length and step rate now come from how fast each person is actually moving. The foot on the ground stays still, the knee bends, the hips dip, and runners have a moment with both feet off the ground. Foot slip went from 79% of walking speed on average (168% when jogging) to 0–1%.
- **Walking.** Corners are rounded over up to 4 m, and turning is eased. People step round poles, parked and slow cars and each other, and slide along walls instead of through them. They only cross the road on purpose: they wait at the kerb, look both ways (up to 6 s if cars are coming), then cross briskly. Anyone left standing in the road after jumping out of your way steps back up onto the footpath (walkers on the carriageway: 1.3% before, 0.01% now). Dodging the player starts after a reaction time of 0.12–0.34 s (longer for children and the old).
- **Street fights.** About one every 2–3 minutes in the day, never at night or in rain, 20–70 m from you and in view. The first comes after about 40 s, and there are 75–150 s between fights. Two people square up shouting, shove and point, then trade punches and wild swings with staggers. Someone pulls them apart, and they walk off in opposite directions. Fights start where people are about, so a crowd can gather. Up to 9 passers-by gather in a loose ring, a few at a time: some film on their phones, some shout, and one tries to break it up. Lines are in Hindi. Women fighters have women's voices, and their lines change to the feminine form ("main dekhti hoon", and "dikhati hai" when the other fighter is a woman too). These women's forms are recorded in the female voices too (`scripts/voices/lines.py` applies the same rules as the game). A honk within 75 m, or driving at them, scatters everyone.
- **Road rage.** When two AI cars crash, both drivers get out and fight by the road, with onlookers. If you hit them, the driver rants at you. They get back in their cars within the 22 s the traffic holds them (about 13–14 s in tests).
- **Checks.** `node scripts/crowd-check.ts` tests the walk cycle, line of sight, the fight timing over a simulated 30 minutes, and the break-up rules. `node scripts/crowd-sim.ts` runs the real crowd on every map, with 3 seeds each, with a car and a chase camera. `node scripts/crowd-sim.ts central 7` runs one map and one seed. Every random number comes from the seed, so a failing run repeats exactly. Each run counts:
  - people popping into view: 0 on all four maps;
  - people inside buildings: 0;
  - walkers on the carriageway when not crossing: 0.01%.

  It also runs a street fight, a honk that breaks one up, and road rage.
- **No hitches.** Part of the crowd's work is now spread over frames: looking for a spot for a fight takes 12 people a frame, and onlookers are asked 5 at a time. Every number field starts as a fraction (`D0`), and every pose is drawn once while loading. Before this, V8, the browser's JavaScript engine, recompiled the crowd's code mid-game: the first time someone was knocked down, or the first fight. That cost 3–6 ms frames, several in a row.
  - The machine was busy during the timing runs. Each run was repeated 3 times, and a frame only counts as slow if it was slow every time.
  - Worst `crowd.update` frame: 11.6 ms before, 3.7 ms now.
  - Frames over 2 ms in four 4-minute runs: 639 before, 217 now (lodhi 116 → 0, central 79 → 8). Most of the rest are on the south map.
  - Average: 0.73 → 0.64 ms.
  - It still allocates about 130 KB a frame, the same as before.
- Code: `src/city/Crowd.ts`, `src/city/crowdLogic.ts` (the walk cycle and fight rules, testable without three.js), `src/city/Barks.ts` (fight lines and voices), `standingNear()` in `src/world/delhi/Breakables.ts` (the posts people step round), wired in `src/game/Game.ts`.

### Traffic that drives smoothly, stays off walls, and has rough drivers (Dec 2026)

AI cars used to jump sideways at junctions, swing round on the spot, appear in plain view, and sometimes slide into buildings. Now:
- **Smooth driving.** Each car follows a smoothed curve through every junction and every bend in a road, instead of corner to corner. It faces along that curve and slows in time for the turn, about 13 m/s for a gentle bend and 4–5 m/s for a right angle. Following, queueing and pulling away use a standard car-following model, so there are no sudden stops or starts. Dead ends get a proper U-turn arc. In a 6-minute test drive, per-frame jumps of more than 0.25 m dropped from 421 to about 10, and none were in view (71 before). Sudden heading flips of more than 11° in one frame dropped from 586 to under 10.
- **No driving through walls.** A car's corners are checked against building footprints at junctions and in tight lanes, and the car is steered away. After a crash it rejoins the road it's nearest to. Cars drive on across a map seam onto the next map's roads. Cars inside a building: 0 in the test city.
- **No pop-in.** Cars appear and leave only where the camera can't see them: out of frame, behind a building, or beyond 235 m. Cars appearing in plain view within 200 m: 0 (27 before on the test city, 137 on the Lodhi map). Traffic holds its target (115 vehicles in the rush-hour test: 100 base × 1.15), where it used to fall to 5 after crossing a seam.
- **Rough drivers.** About 6–8% of cars, autos, bikes and tempos speed, weave, tailgate, pass on either side, honk constantly, jump junctions and cut in. Now and then one doesn't brake, hits the car ahead or crosses a junction into someone (at most once every 20–45 s, and only where you can see it), or spins out on a corner. Wrecks stop with hazard lights blinking for 6–12 s.
- **Road rage.** After a crash between AI cars, or when you hit one hard, the drivers sometimes get out and argue (at most one row every 45 s, within 140 m of you). Both cars stay stopped with hazards on and the driver's door open for 22 s, then drive off. If the driver's side is against a wall, they get out on the other side.
- **Things in the road.** Cars used to drive straight through a ramp when there was no room either side. Now a car brakes for a ramp in its line as it would for a stopped car. It goes round on whichever side fits, into the other half of a two-way road only when nothing is coming, and otherwise waits behind it. Beside a ramp it holds its line. Cars go round a crashed or broken-down car, a row, a stall, a cow or your parked car, or wait behind it. They no longer pull out past a standing queue on a narrow road. One-way roads that end in a dead end at the edge of a map are never entered, so cars no longer jam there turning round. In `scripts/traffic-block.ts`, the old code overlapped the obstacles in 201 vehicle-frames (by up to 2.2 m) and the crashed car in 11,882. Now it's 0 in 21 of 22 runs; the other run had 28 vehicle-frames, at most 0.18 m. Cars standing still for a minute on the central map dropped from 11 to 0–1.
- **Head-on in a narrow lane.** When two vehicles face each other nose to nose for 3 s, one gives way. They both pick the same one: whoever has more room behind, else the lower id. It backs up smoothly at up to 1.6 m/s, over to its kerb if that's clear, and never into a car, ramp or wall behind. It waits for the other to pass, then goes on. Anyone queued behind it backs up too, so even a boxed-in car can get out of the way. If a jam lasts 15 s and neither car is in view, one is quietly removed; that never happens in view. In `scripts/traffic-block.ts` (which now fails on any jam over 20 s), the longest jam was 15 s in 12 runs at six times game density, and 10 s in 12 runs at game density (`--density 0.05`).
- **Cost.** Traffic takes 0.3–0.7 ms of CPU a frame in the tests; cars far away and out of view update every other frame. Hazard lights and open doors are 2 extra instanced draw calls, drawn only while in use.
- **Checks.** `node scripts/traffic-smooth.ts` tests the path and speed maths: largest step 0.004 m, slip angle under 1.1°, a 90° turn reached at 5.1 m/s. `node --import ./scripts/traffic-sim-hooks.mjs scripts/traffic-sim.ts [--map central]` runs the real traffic for 6 minutes on a test city with a seam, or on a built map, and counts jumps, cars in walls, pop-ins, rough drivers, crashes and rows.
- Code: `src/city/Traffic.ts`, `src/city/trafficPath.ts` (path and speed maths), wired in `src/game/Game.ts`.

### Smoother ramps, nitro flames, friendlier handling (Dec 2026)

Ramps used to stop cars dead, and some cars flipped on them or on kerbs. Handling could snap round on you. Now:
- **Ramps.** Before, at 90 km/h 18 of 20 cars stopped dead at the lip: the body's flat front corner dug into the slope. Now every car flies 25–40 m and lands nose-level, with almost no bounce (most under 0.02 s off the ground).
  - The body has a sloped underside, so it slides up the slope instead of catching on it. Each wheel also feels the ground just ahead of and behind it, so it rolls onto a lip like a tyre would.
  - Ramps sit flat on sloping roads, so neither end sticks up.
  - Driving at one with one side on and one side off used to flip 4 cars; now none flip. The sides are solid: hit one square-on and you stop.
  - Ramps are only placed where a bus still has room to pass, so traffic steers round them instead of through them.
- **Landings and kerbs.** Dampers can slow the springs but never throw the car back up, and the bump stops are sized to each car's weight.
  - Kerb strikes used to lift a wheel for 0.30 s on average; now it's 0.17 s. The auto-rickshaw used to roll over on a 9 cm kerb; now it leans about 2°.
- **Handling (arcade mode).** The front wheels are never steered past the angle where they grip best, measured against where the car is actually going. So turning in doesn't scrub the tyres and then snap, and when the tail slides the wheels turn into the slide by themselves.
  - Steering also turns more slowly at speed. A gentle yaw assist eases off any spin beyond what the steering asks for. Tall cars lift a wheel in a hard turn and settle back down instead of rolling over.
  - Simulation mode turns all of this off. Drift mode keeps a little.
  - On all 20 cars, the yaw overshoot on a sudden full turn went from 1.58 to 1.40 on average. The worst slide in the slalom went from 20.5° to 10°. A fast lane change settles in 0.39 s instead of 0.74 s. Nothing spins or rolls over.
  - Each car keeps its feel: the GR86 and the Enfield still slide the most, and the F1 grips hardest at 1.96 g.
  - The F1's springs are softer (85/80 → 34/32 kN/m). Before, they barely compressed at rest, so after a landing or a speed bump the car hopped off the road for about 0.3 s. Now it sits on its springs and stays down (under 0.04 s off the ground). It still grips at 1.95 g and the floor still rides 5 cm off the road.
- **Nitro flames.** While nitro is on, each tailpipe (two on muscle and super cars) shows a flickering blue flame with orange tips that stretches with speed. Letting go of the nitro, or lifting off the throttle at high revs, fires a few orange backfire pops.
  - It costs one instanced draw call, and only while it's showing. Its shader compiles with the rest of the scene at start, so the first boost doesn't stutter.
  - No other nitro effect (field-of-view kick, sound, HUD) was found to cause a frame drop.
- **Checks.** `node scripts/handling.ts [--car id] [--json out]` runs every car in the catalogue through the WASM sim, in about 30 s. The tests are step steer, slalom, a lane change at 120 km/h, braking, speed bumps, a kerb strike, a handbrake turn, and four ramp runs. It flags cars that spin, snap, wobble, bounce or flip. `cargo test` adds checks that the steering doesn't snap and that a tall car doesn't roll over.
- Code: `crates/carwala-sim/src/vehicle.rs` (suspension, wheel probes, assists), `sim.rs` (smooth colliders), `src/world/delhi/rampShape.ts` and `Ramps.ts`, `src/car/CarView.ts` (flames).

### Smaller downloads and binaries (Dec 2026)

- **Compressed on the wire:** map tiles, map data and the physics WASM go out brotli-compressed when the browser accepts it, else gzip. Brotli is about a third smaller than gzip on map tiles (Old Delhi: 48 MB raw, 17 MB gzip, 11.5 MB brotli).
  - The dev server compresses each file once and keeps it in memory.
  - `vite preview` sends the `.br` / `.gz` files the build writes (`vite.config.ts`, `compressedAssets`).
  - Vite's own `?url` / `?import` requests pass through untouched.
- **Precompressed build:** `npm run build` writes a `.br` and a `.gz` next to every JS, CSS, HTML, JSON, map tile and WASM file. Any static host that serves precompressed files can use them as they are: nginx `brotli_static`/`gzip_static`, Caddy `precompressed`, Netlify, Cloudflare.
  - The whole game is 182 MB raw, 64 MB gzip and 43 MB brotli.
  - The map builder's debug SVGs (about 5 MB per map) are no longer copied into `dist`.
- **Code split:**
  - three.js is its own chunk (968 kB, 285 kB gzip). It stays cached when only the game changes.
  - The tuning panel and lil-gui load only when used (dev builds and `?track`).
  - The game's own code is 627 kB (225 kB gzip).
- **Physics WASM:** it stays at `opt-level = 3` with LTO and SIMD.
  - `opt-level = "s"` saves only 80 kB after brotli (531 → 450 kB) but steps the physics about 40% slower (about 14 → 21 µs a step); `"z"` is twice as slow.
  - Running `wasm-opt -O3` from binaryen would shave a little more, but it isn't installed here.
- **Server binary:** the release build now uses fat LTO, one codegen unit and strips symbols: 3.5 MB → 1.85 MB. All 14 tests pass.
- **Nitro HUD:** the bar now touches the DOM only when its level or on/off state changes, instead of every frame while boosting.

### Final check fixes (Dec 2026)

- **Big map:** the other three maps are fetched and drawn in idle time about 8 s into a drive, so the stitched view (⊞) is ready when first opened instead of showing "Loading map…". Stunt-ramp wedges are hidden when zoomed out that far. The travel panel is wider and its zone badges shorter, so PIN place names no longer get cut off.
- **Area title:** a teleport or fast travel clears the old area's big neon name straight away.
- **Favicon:** an inline SVG icon in `index.html`, so browsers stop requesting a missing `/favicon.ico`.
- **Traffic test:** `scripts/traffic-block.ts --seed N` replays a run exactly.

### Garage, races, rain, drifts and street detail (Dec 2026)

- **Garage:** reworked part lists with a live preview and "Buy & fit"; smoother keyboard and controller navigation; the horn plays when you pick one; underglow is now a soft light pool on the road instead of a flat sheet; the F1 car and the Armado get their own wheel choices; prices about 30% lower.
- **Damage and repair:** cars take less damage per hit. Past 70% a repair card appears (hold K, D-pad right, or click). If the car is stuck off the road, a button puts it back on the nearest road.
- **Gun truck:** the Nahindra Armado fires its roof gun (hold the left mouse button or X, RB on a controller), with barrel heat, tracers and hits that knock traffic about. People nearby run.
- **Events and races:** each event shows a drawing of its route. You can race bots on Easy, Medium or Hard; the car is held on the grid until GO (jumping the start costs you), and live standings show while you race. The controls card steps aside while the standings are up.
- **Bonuses:** money for jumps (by height, distance and landing) and for driving fast.
- **Rain:** streaks lit by street lights, splashes, wet road reflections, gusts, lightning and rain sound. Drops on the lens in the chase camera are light and clear.
- **Streets:** 30 roundabouts with railings, grass, flowers and a fountain, statue or planter in the middle; junctions with stop lines, signals, green road-name boards, police booths and chai stalls; paver footpaths with painted kerbs; dirt tracks at the Lodhi golf course and Deer Park.
- **Maps:** the minimap shows how far the waypoint is. The big map joins all four maps with the roads between them, and at a map edge a banner points the way to the next map.
- **Handbrake drifts and tyre marks:** the handbrake kicks the rear out for a holdable slide; tyres leave marks that fade, and smoke when they spin (only a wisp when standing still).
- **HD voices:** an optional 15 MB download on the home screen (pause, resume, remove in Settings). Six street characters, all Hindi voices. The built-in voices stay as they were.
- **Menu music:** "The Last Laugh" by AberrantRealities, from Pixabay (credit in `public/audio/CREDITS.md`). It starts on the first click and stops once you drive.
- **Also:** a game cursor that hides while driving, more rough drivers (22% of traffic), no black frame on the splash.
- **Frame rate:** fewer per-frame allocations in train posing, the city wall's battlements hidden beyond 420 m with fewer sides.

### Karol Bagh workshop garage and cleaner menus (Dec 2026)

- **Garage:** the car stands on a steel turntable in a Karol Bagh workshop (`src/render/Showroom.ts`, `src/ui/garage.css`).
  The car is lit like the street at noon, whatever the hour or weather outside, so its paint looks the same in the
  garage and on the road.
- **Build page:** performance parts on the left (the yellow price tag fits the next level in one press), looks on the
  right (‹ › swaps paint, wheels, spoiler and so on in one press, free). Pressing a row still opens its full list.
- **Menus:** every screen shares one shell: title, subtitle, close button, tabs in one style. There is no Back button;
  the close button, Esc or B on a controller goes back.
- **Fonts:** Barlow Condensed and Saira Stencil One, both SIL Open Font License, self-hosted in `public/fonts` with
  their licences, plus a few Noto Sans Devanagari glyphs for the shop's sign.
- **Controls card:** hidden until you press F1 or the HUD's Controls button.
- **Hitting pedestrians** no longer costs money.
- **Cheat:** with the pause menu open, type `paisaboltahai` for ₹5,00,000.
- **Military tab:** the showroom lists the Armado gun truck and the Arjun tank under Military. The tank's build page only
  offers what a tank has: tracks instead of tyres, camouflage, hull number.
- **Tab icon:** `public/favicon.svg` (plus `apple-touch-icon.png` for home screens).

### Gangsters, a tank, real crashes, faster loading (Dec 2026)

- **Gangsters** (`src/city/Gangs.ts`): men in black suits and street toughs in dhoti and banyan roam on foot, armed. They go
  for each other, for passers-by and for you. A gang drives a black SUV that rams and chases. ₹100 for each man knocked out,
  ₹300 for the SUV. One fight can cost you at most 7% damage, and they keep away while you race.
- **Guns** (`src/game/Weapons.ts`, `Blast.ts`): the gun truck's rounds hit people, who fall the way they were hit.
- **Arjun tank:** main gun on LMB / X / RB, homing missile on Z / D-pad right, machine gun on RMB / LB. It flattens cars and
  young trees; full-grown trees stop it.
- **Bikes and autos** (`crates/carwala-sim/src/ride.rs`): the bike leans up to 41° and throws its rider in a hard crash (119 km/h
  flat out). The auto (57 km/h) lifts onto two wheels when cornered too hard, and can tip over.
- **Crashes:** traffic, race rivals and the player share momentum by weight. Ramming a standing hatchback shoves it down the
  road; a bus barely moves. Rivals no longer pass through other cars.
- **Loading:** most shaders are now ready before the splash goes away (4 still build after it, down from 23), so the freeze
  just after loading is about half as long. Ramp finding is 6 to 11 times faster.
- **Red Fort:** the bastions stand clear of the road.

### Cars rebuilt from the real ones (Dec 2026)

- Every car has a traced spec in `scripts/cars/specs`, drawn from photos and dimensions of the real model:
  see [scripts/cars/README.md](../scripts/cars/README.md). `node scripts/cars/build-cars.ts <id>` builds it.
- Lamps have real insides behind clear lenses, and grilles, seals, panel gaps, wipers, mirrors and cabins are modelled.
  The first wheel choice in the garage, **Factory**, is the car's own wheel design.
- No logos or badges, and the names stay one letter off.
- `public/cars/<id>.bin` loads when a car is needed; `<id>.far.bin` is the light version that traffic uses.
- The garage draws at 1.5 times the resolution, so thin lines stay clean.

### Steadier frame rate, easier-to-spot gangsters (Dec 2026)

- **No shader builds while driving** (`src/render/wake.ts`, `DelhiWorld.swatches`): under the splash, one object of every
  kind is drawn once, hidden and off-camera things included. Rain, gangs, gunfire and new kinds of building used to freeze
  the picture for 50 to 800 ms the first time they came into view.
- **Uploads:** three.js sent each changed uniform on its own. They are now joined into one upload per object
  (`joinUploads` in `src/render/createRenderer.ts`): 920 calls a frame down to 236.
- **Trains** out of view, or more than 900 m away, are not drawn. The radar redraws about 30 times a second.
- **Slow machines** (`Post.trim`): when a lower resolution isn't enough, far street detail is thinned first, then part of
  the crowd and traffic. They come back after a calm spell, and later each time they turn out to be too much.
- **Gangsters:** groups of three to six, up to two by day and three at night, mostly on the road ahead. A skull marks each
  boss and the SUV, amber, or red and beating once they are after you. They show on the radar, and three low drums play
  when they turn on you.
- **Sky last** (`Environment.buildSky`): the clouds used to be computed for the whole screen and then covered by
  buildings, about a fifth of a modest graphics chip's frame. The dome is now drawn last, at the far plane.
- **Headlight beams** (`BeamNode` in `createRenderer.ts`) are only worked out where their light falls, not on every pixel
  at noon with the lamps off.
- **Resolution** drops to where it is needed in one step (each change rebuilds the frame's buffers), may go down to half
  once the street is thinned out, and is remembered between visits (`carwala:pace` in local storage).
- Measured on a Ryzen 7 5700U laptop **on battery** (graphics chip held at 200 MHz), 1600×900, Medium, WebGL2, a 30-second
  drive: 21 fps before this round; 57 and 34 fps in two runs after. On mains power everything has more room.

### Street life rebuilt, for less (Dec 2026)

Everything is modelled by scripts from photos of the real thing, baked to one file and drawn at three levels of detail.

| | Rebuild | File |
|---|---|---|
| People and gangsters | `node scripts/people/fetch-people.ts` once (300 MB, needs `unzip`), then `scripts/people/bake-people.ts` | `public/people.bin` |
| Traffic | `node --import ./scripts/traffic-sim-hooks.mjs scripts/traffic/build-traffic.ts` | `public/traffic.bin` |

- Run the traffic one again after `scripts/cars/build-cars.ts`: traffic cars are made from the player cars' bodies.
- **People:** five bodies (kurta, shirt and trousers, saree, salwar suit, schoolchild) with faces and hands. About 210
  people cost 14 draws and 33,000 to 39,000 triangles (21 and 249,000 or more before).
- **Gangsters:** dinner suits or banyan and dhoti, 6 draws for eleven men (33 before).
- **Traffic:** 300 to 4,700 triangles a vehicle by distance, only what is in view. A normal street costs about 14,000
  triangles (720,000 before). Animals (`src/city/animals.ts`, `herd.ts`) are zebu cows, bulls and pariah dogs.
- **Distant cars** (`src/cars/distant.ts`): race rivals, other players and the gang SUV switch to a simple body past 30 m.
- **Getting unstuck:** a cow walks on after a car has waited beside it for four seconds, and a vehicle wedged across a
  lane swings round when it is shoved, so a race is no longer held up behind either.
- **Distant blocks** near Gurdwara Sis Ganj no longer show as black walls (the stand-ins had empty normals).

### The Beast, fewer hitches, real smoke (Dec 2026)

- **Badillac The Beast** (`scripts/cars/specs/beast.ts`): an armoured presidential limousine, 7.02 m long, measured off
  photos of the real one. Bullets and sticks bounce off, crashes do about a fifth of what they do to a Fortuner, and
  traffic feels its nine tonnes (`armour` and `kerb` in `catalog.ts`; the Arjun tank uses them too). Game fiction: the real one
  is slow, this does 0-100 in 3.8 s. It never turns up as a race rival.
- **Money button:** Settings, top right, adds ₹5,00,000. Typing `paisaboltahai` in the pause menu still works.
- **Hitches:** rain noise, the garage room and the gang's SUV are now made in small pieces or while the car stands still;
  knocking over a lamp or tree takes 1-2 ms instead of up to 0.3 s. The longest frame in a drive was 83 ms (317 before).
- **Damage smoke** is soft puffs that thicken and darken with damage and trail behind a moving car.
- **Rivals** push a stopped queue along, are held by the kerb after a big hit (within 1.7 m of the road in the usual test,
  3.7 m at worst, 5 m before) and park at the side after the finish.

### Driver's seat, gang races, a faster High (Dec 2026)

- **Driver's seat** (`src/car/Cabin.ts`, `src/car/Seat.ts`): one more stop on the camera key, after Far, in all 22 vehicles. The
  wheel turns with your hands on it, the dials are live, the mirror is painted from the traffic behind (no second render) and
  wipers run in rain. The bike and auto look over the handlebars, the F1 out from under its halo, the tank from the hatch.
  The windscreen fills at least half the picture (F1: 42%); prompts and subtitles move off the dials.
- **Gang races:** about three in ten bot races have one or two black gang Fortuners (skull tag on the event card). They barge
  after a red-skull warning and block on Medium and Hard; their hits cost at most 6% damage a race, and winning pays 15% more
  for each. Rivals of all kinds also keep a whole car's width off walls, shove or back out when boxed in, and no longer have
  traffic appear on top of them. `gangCars` in `src/game/events.ts` picks the races; test them with `scripts/race-bots.ts --gang`.
- **High is cheaper to draw:** standing objects skip the renderer's per-frame
  checks (`skipStill` in `src/render/createRenderer.ts`), car reflections and hidden tyre smoke cost less, and ambient occlusion
  and multisampled edges are dropped sooner on slow machines. With those off, the same frozen street
  draws 18-36% faster than before. The steady 30 fps mode now only
  starts under about 40 fps, and leaves again more readily.
- **Cars:** clean windows and doors at a distance (`scripts/cars/far.ts` simplifies glass, frame and paint as one piece), a soft
  shadow instead of a dark rectangle underneath, a smooth Fortuner tailgate, recessed Thar headlamps, blue Tiago EV wheel
  inlays, fuller Scorpio-N headlamps.
- **People:** arms fold properly, kurtas and saris follow the knees, white clothes stay white far away, and gunmen lean out from
  inside the Fortuner.
- **Going online:** [DEPLOY.md](../DEPLOY.md) is the plan for the free Vercel Hobby plan plus a small server elsewhere.
  `npm run build:web` builds without Rust.

### First-time player pass (Dec 2026)

- **First drive:** one hint at a time (`src/ui/Coach.ts`), each gone once done: drive, steer, brake, handbrake, map, pause.
  Shown once per save, with a cross to skip. A new save opens in clear weather, and the start line it loads on keeps quiet
  until the car has moved off.
- **Races:** Enter (or a tap) at a race flag opens that race with the rival picker; Enter again starts it. Start buttons stay
  in view on short screens, and closing the panel goes back to the road.
- **Short windows and phones:** every panel, the map and the garage fit a 630 px tall window. On phones: pedals, steering
  arrows and a row of buttons for horn, reset, camera, garage, map and pause; held upright, it asks to turn the phone.
- **Camera:** ducks under shop awnings instead of ending up inside them, and ignores blockers that pass in a blink.
- **HUD:** a Menu button under Controls; gear up/down only show with the manual gearbox.
- **Online** appears in the menus only when a game server answers. Vercel builds without `VITE_SERVER` never ask
  (`VITE_NO_SERVER` in `vite.config.ts`).

### Deep test: every flow, every device (Dec 2026)

- **Pause means pause.** The race countdown, clock, rivals, traffic and gangs stop behind the pause menu, the big map and a
  hidden tab, and the car keeps its speed (`Game.frozen`). Online rooms keep running. Hiding the tab also saves.
- **Travel and events:** fast travel, PIN codes and the metro wait until an event is finished or quit; a second trip started
  before the first has loaded wins; a rush's stops count in any order; delivery damage adds up, so a repair can't win the bonus back.
- **Controller and keys:** the big map (D-pad list, right stick, LB/RB, X/Y) and the metro panel work without a mouse. Binding a
  key that is taken swaps the two; K, X, Z, Y and L stay with the game. Prompts name the key or button really in use.
- **Phones:** pinch to zoom the map, buttons for the tank's machine gun and missile, 44 px touch targets.
- **Overlaps:** payouts, chat, notices, hints and subtitles stack instead of covering the damage card, race clock or weapon bar.
  Narrow windows get icon buttons and a smaller radar.
- **Save data:** a damaged save no longer stops the game from starting; deleting takes two presses and clears race records too.
- **Memory:** streets, cars and rivals taken away now also free three.js' draw records (`src/render/retire.ts`). Six fast
  travels and six car changes used to grow them from 1,864 to 2,598; now they stay around 1,000.
- **Less wasted work:** the street isn't drawn under the big map, the race display changes only when it has something new, and a
  volume change no longer rebuilds the picture's effects. Map files start downloading while the engine is still being set up.

### One Delhi: a single city, highways and the airport (Dec 2026)

This replaces everything above about separate maps, map borders and PIN codes: there is one map, and the PIN search is gone.

- **Seven parts, one city.** Old Delhi, Central Delhi, Lodhi Road and Hauz Khas are joined by three new parts: the
  Ring Road and South Extension (`link`), the NH-48 expressway with Dhaula Kuan and Mahipalpur (`highway`), and Indira
  Gandhi Airport (`airport`). Together 18.8 × 14.1 km with 1,933 km of road.
- **Built apart, joined once.** Each part is still built by itself (`scripts/map/build-map.ts`), so a change to one takes a
  minute or two. `scripts/map/merge.ts` then writes one road graph and one manifest (`public/maps/delhi`). Roads cut by a
  line between two parts are tied back into one, so traffic, routes and races don't know the line is there.
- **Only what is near is loaded.** Streets still come in 256 m tiles within 460 m of the car, so the larger city costs
  no more to draw. What grows is the road graph, which is read once at the start.
- **Checks.** `check-seams.ts` drives every line between parts and wants each road, rail line and footpath to meet its other
  half in place, height and width. `check-structures.ts` looks for posts, piers and metro decks in or too low over a road.
- **Far from the middle.** Graphics chips place things to about a millimetre 11 km out, which would make a dashboard
  tremble, so the cabin's place on screen is worked out on the processor (`contextNode` in `src/car/Cabin.ts`). The
  physics ground is one 24 km slab.
- **Light.** Ambient occlusion has a cheaper level that Medium uses and that High and Ultra fall back to before giving it
  up. Standing water shows moving caustics that brighten the road's own colour, so they follow the sun, the lamps and the
  shadows. Nitro flames, fire and blasts are brighter than white, so the bloom pass makes them glow.

### Both maps: planes, places and the whole of Delhi (Dec 2026)

- **Radar.** Planes show where they stand, and in yellow once they are in the air (from 2.5 km off on the rim). A plane on
  the rim points to the airport from anywhere else in the city. The four nearest fast-travel places are starred: named when
  they are on the radar, otherwise on the rim, the nearest with its name and distance.
- **Big map.** It opens on all of Delhi as one square (`squareOf` in `src/ui/delhiMap.ts`). Land with nothing built is grey
  and says so in its widest open part (`openSpace`). Trains, ramps and parked planes appear as you zoom in. Opening the map
  loads the airport's planes, so they can be seen on it from the other side of the city.

### A city that looks like Delhi: sky, air, water and streets (Dec 2026)

- **One air for everything** (`src/env/Air.ts`): the sky's horizon, the haze on the streets and the far city share one colour per
  direction, warm toward a low sun, so distance melts into the sky. Haze thins with height. Its values sit in the render uniform
  group: a plain material's own uniforms are only sent when the material changes, which left old haze on far walls at dusk.
- **Clouds from a picture** (`src/env/clouds.ts`): the noise is worked out once, at start, instead of for every sky pixel of every
  frame; the sky reads it a few times for shape, sunlit edges, dark bellies and high streaks.
- **The far city** (`src/world/delhi/FarCity.ts`, `farGround.ts`): blocks and trees from the outlines the radar already has, a square
  kilometre per draw, made a millisecond or so a frame. A block steps aside in the vertex shader while its tile stands there in full. Parks,
  water and roads past the loaded streets come from one painted picture.
- **Water** (`src/env/Water.ts`): ripples, murky green seen from above, a mirror at a slant. It writes an alpha of 0, by which
  the picture pass (`Post.ts`) knows where to mirror the banks and buildings.
- **Ground, walls, trees**: the open ground was one 22 m picture stretched under the whole city; it is now trodden earth and old concrete at
  4.5-6 m, drifting in tone. House fronts have framed windows, glass, curtains, shutters and sills. Leaves carry their own shade.
- **Shadows** reach 100 m on Ultra, mostly ahead of the car, and move in whole steps of the map so that edges don't crawl.
- **Resolution** drops only if it helps: when fewer pixels leave the frame time as it was, the processor is what's slow, and the sharp
  picture comes back (`Post.adapt`).
- **Damage** (`src/game/damage.ts`, shared with `scripts/race-bots.ts`): knocks under about 10 km/h cost nothing, a flat-out smash at most
  8%, and scraping along a wall counts once every half second, not every frame.

### Flyovers, railway crossings, tolls and a busy airport (Dec 2026)

- **Flyovers** (`scripts/map/roads.ts`). Junctions on a slope were flat polygons, which left steps, holes and open edges. They now
  follow the decks' slope and curve, carry side walls wherever a car could fall, and ramps keep clear of the lanes they pass.
- **`check-flyovers.ts`** probes every lane of every raised road against the solid triangles a car drives on: steps, holes, open sides,
  low decks, blocked lanes. It went from 777 faults to 4 harmless ones, which are listed in `KNOWN`; anything else fails. The older checks read road data only
  and saw none of this.
- **Ramp mouths** (`roads.ts`, `streets.ts`). `Edge.bare` marks an arm at the foot of a ramp, or at a junction that is only a ramp's fork or merge:
  no zebra, stop line, arrows or signal there. Lane and edge lines run on through the junction, a painted nose parts a slip road from the ramp,
  and the side walls start with yellow and black paint. A ramp that comes down onto a real crossing keeps its stop line and signal.
- **Flyovers that leave the map** (`src/world/delhi/roadEnds.ts`). A few decks run into the city wall. The road graph is searched for them at load:
  a striped barrier and a "Road ends" board stand at the deck's end, and a "No way through" board stands at the foot of the ramp, unless that ramp
  also leads somewhere inside the city.
- **Railway bridges** (`areas.ts`). A track stays up over a street wherever OSM has a rail bridge, even if its approach would touch the ground up to 1.5 m
  (`TOUCHDOWN`) short of it. Before, a deck 0.2 m lower nearby could drop 21 tracks into the streets. `check-structures.ts` has a
  `rail-on-road` rule for it: a track may cross a road on the level only at an OSM crossing or a listed place.
- **Level crossings** (`src/world/delhi/Crossings.ts`) are found from the map: a drivable road and a mainline track, both at street level. The
  warning starts 17 s (`NOTICE` in `Rail.ts`) before the train. Booms have no collider, so nobody can be shut in. Trains stop at stations, never across a road.
- **Tolls** (`Toll.ts`): Rajokri on NH-48 and Bijwasan on the Dwarka Expressway. Slow down and the boom opens for a fee; events are free.
  `scripts/crossings-check.ts` runs five minutes of traffic at every crossing and toll.
- **Airport** (`scripts/map/airport-town.ts`, `src/world/AirportLife.ts`, `airportGear.ts`): Aerocity and Terminal 1 are built from all mapped streets and
  buildings, not only those near a main road. Forecourts and stands get their cars, people and ground vehicles near the player only. The terminal's lit
  and dark glass sits at two fixed spots of the brick facade picture (`materials.ts`): move them and the terminals change.
- **Trains** (`src/world/delhi/trainModels.ts`): every kind shares one painted atlas and one material, and cars are instanced, so a whole train takes about
  4 draws with shadows (18 before) and half the triangles; past the near distance a car is 74 triangles. Tracks that double back on themselves at
  a switch in OSM are cut there (`unfolded` in `Rail.ts`), so a train no longer folds in two.
- **Monuments, second round** (`scripts/map/landmarks*.ts`, `src/world/delhi/monumentBands.ts`, `monumentTextures.ts`): carved bands, niches, calligraphy and
  inlay come from one painted carving sheet, and old rubble has a stone of its own, so more detail costs about one more draw a tile. At night the stone is floodlit
  by its own glow; there are no extra lights. New: Fatehpuri Masjid, both Parliament Houses, the National War Memorial and Connaught Place's
  colonnade. The Red Fort's gate forecourts keep the height OSM gives them, so the gates show over them.
- **Between the booms** (`Crossings.ts`, `Traffic.ts`): a crossing tells the traffic every stretch of road between its booms, whichever road it belongs to. Nothing
  appears there, and nothing turns back among the tracks. `crossings-check.ts` takes a place's name, minutes and `--seed`.

### Dirt and dust (Dec 2026)

- **What counts as loose ground.** Parks and tracks are `Surface.Dirt`; everything between the streets is the sim's base slab, `Surface.BrokenRoad`.
  Both now look, sound and mark like earth. Grip did not change.
- **Open ground** (`materials.ts` `earth`). Painted as a height field first and lit from it, so clods and stones stand up; `normalFrom` adds the live light.
  Old concrete shows only in places, with earth blown over it.
- **Road edges.** Column 0 of the grime atlas is a ragged drift of earth, solid at the tarmac's edge, so the road does not end in a line. No map rebuild and no extra draws.
- **Off the tyres** (`SkidMarks.ts` `throwUp`). Dust grows with speed and slip, clods fly from a spinning or sliding wheel, and rain turns dust off and leaves mud.
  Everything goes through the sprite and debris pools of `Blast.ts`. The old tyre smoke was 120 lit spheres (42,000 triangles); it is gone.
- **Tracks.** Tyres that only roll over earth leave tracks too, with quads 0.9 m long so the ring buffer lasts, and print them on the road for 22 m after it.

### Less work per draw (Dec 2026)

- `src/render/fastDraw.ts` skips the lookups three.js repeats for every draw: 13-14 % fewer processor instructions a frame on the game thread, same picture.
  It patches three's internals (r187), so check it whenever three is updated.
- Mark an object `still` if only slow changes affect it: it is prepared in full every 16th draw. `fixed(group)` freezes the matrices of a group whose
  parts never move. Add parts to the group itself, not deeper down, or their places are not worked out.
- What is left is mostly the number of draws (about 30 µs each, some 190 a frame on Ultra).

### People from a real body (Dec 2026)

- Bodies, clothes, hair and skins are baked from MakeHuman's CC0 assets; `people.bin` (0.9 MB) now also holds two pictures (cloth and faces).
  Still one material for everybody and three levels of detail: a street of people costs as many triangles as before, one seen from right inside it 5-6 % more.
- `onFoot()` in `crowdLogic.ts` closes flyover ramps, their approaches and footpath stretches across them to walkers.
- `makeSpace()` in `Crowd.ts` keeps people 62 cm apart: 1-2 pairs inside each other at a time (brushing past in narrow lanes), 7-10 before.
  `scripts/crowd-sim.ts` counts them. Its car has its own random numbers, so old and new crowds can be compared on the same route.

### Old and new, side by side (25 Dec 2026)

Commit 5f09f92 against the round after it, on the charger, Ultra, 1330x631, WebGL2, a 14 s drive through Chandni Chowk and Connaught Place, two runs of each in turn:

| | Before | After |
| --- | --- | --- |
| Frames per second | 44.7 | 43.8 |
| Script per frame (median) | 12.2 ms | 10.8 ms |
| Start to menu (dev server) | 12.2 s | 14.1 s |
| Textures | 439 MB | 599 MB |

The runs differ among themselves by 3 to 7 fps. The longer start is the bigger pictures (sky, ground, monuments, trains) going to the graphics chip.

### Loading sooner, barriers that open again (Dec 2026)

- **WebGPU start.** An instanced geometry whose `instanceCount` is still `Infinity` when three compiles it stops WebGPU ("drawIndexed ... Value is infinite").
  The airport did that, so the game never left the loading screen there. Give every `InstancedBufferGeometry` a count when it is made.
- **Order of the start** (`main.ts`, `Game.load`). The save, the city file and the car are asked for at once. The build adds preload links for the city's roads,
  tile list, people, traffic and physics (`askEarly` in `vite.config.ts`); the menu track waits for them. Street shaders compile during the download, from
  small swatches of each material (`DelhiWorld.swatches`).
- **Packed roads** (`packWorld.ts`). The build ships `world.json` as `world.bin`: differences, split by byte, so it compresses to 1.5 MB instead of 2.3 MB.
  `scripts/pack-check.ts` proves nothing is lost.
- **The rest behind the menu** (`Game.warmRest`, `Post.warmRest`). Only what the first view needs is compiled before the menu; the rest follows behind it,
  or two at a time if the player drives off at once. The garage is built only while a menu is open.
- **A trap in three r187.** `compileAsync` puts back the render target it was called with after each pipeline. Frames drawn meanwhile then go to an
  off-screen target and the screen is black. `Post.compile` puts the real one back; go through it, and never run two at once.
- **Signalman** (`Rail.signal`). A mainline train leaves its station only if it comes over every road together with another train, or at least 45 s apart
  from it. Barriers used to stay down for up to 178 s when trains followed each other; now 53 s at most, 30 to 43 s as a rule.
- **People at the barriers** (`Crowd.setRails`). They wait before the boom, also round a corner, are not shoved past it, and run if caught between the
  booms. No fights start near the tracks. `scripts/crossing-walkers.ts` counts people in front of a train: none now, 171 in the same eight minutes without the rule.
- **Races.** None with rivals goes over the tracks; `crossings-check.ts` fails if one ever does.

Start to menu, commit 8b1bf6c against this round, production builds at 20 Mbit/s, WebGL2, in turn, the laptop charging: 22.0 and 21.8 s before, 20.1 and 18.8 s after.
With a full battery (faster chips): 16.2 to 16.5 s before, 12.4 to 14.0 s after. WebGPU: did not start before, 12.5 s now.

### Search, tolls, camera, heavy vehicles, phones (26 Dec 2026)

- **Search on the big map.** `findAll` in `delhiMap.ts` looks through areas, fast travel spots, tolls, monuments, metro stations, events, streets and
  the 406 colonies, markets, parks, hospitals and colleges of `places.json` (`scripts/map/search-index.ts`, run by the map build). It knows short names (CP, T3)
  and forgives a slip of the finger; `notBuilt` names well-known parts of Delhi that are not in the game. Anything found can be travelled to:
  `startNear` (`world/spots.ts`) puts the car in the left lane of the nearest proper street.
- **Fast travel onto flyovers.** `settleSpots` takes the height from the road itself; two spots used to start inside the deck, and the car fell through.
- **Chase camera.** Its place is eased relative to the car, not in the world: easing towards a place that runs away left it behind by speed / 12
  (4.6 m at 200 km/h). It now stays 6.2 to 6.5 m behind from standstill to 280 km/h, with a small bounded pull when accelerating.
- **Heavy vehicles** (`sweeps`, `plough` in `contacts.ts`). The physics' car weighs 2.5 t at most and other vehicles are walls to it, so the tank bounced off a hatchback.
  From 5 t up, and against anything four times lighter, the other vehicle has no box: the blow is worked out from the real weights.
- **Phones** (`public/phone.html`). The first script in `index.html` sends phones there before the game is fetched. Tablets play.

### Water that moves (26 Dec 2026)

- `env/WaterMap.ts` tells where there is water and how deep, from the map's outlines (made in idle time behind the title). `env/WaterSim.ts` is a small wave
  equation (192 x 192 over 48 m round the car) that sleeps when nothing moves; its height and slope go into `env/Water.ts` and the mirror in `Post.ts`.
- `game/Wading.ts` (rules in `wade.ts`) sinks and tips the drawn car (the physics' ground stays flat), slows it, soaks its tyres, and makes wake, spray, foam and sound.
  Shells and bullets splash (`Blast.water`). Traffic, people and other players' cars make ripples too, but that was never seen in a test.
- `scripts/water-check.ts`: no road is under water, and all 22 vehicles get out again, forwards and backwards.

### Airport roads and dry grass (26 Dec 2026)

- `world/delhi/groundNodes.ts` shades asphalt, airfield tarmac, concrete and grass: grain, wheel tracks, joints, touchdown rubber, worn paint, dry patches. One small noise
  picture made at the start, no downloads. Road tiles carry codes in their corner colours (which lane, how kept).
- Wear and patches used to be baked into a picture that repeats every 8 m, and the runway had no picture at all. That was the "plastic".
- After changing the map scripts: `node scripts/map/build-map.ts airport`, the same with `highway`, then `node scripts/map/merge.ts`.

### What people do with each other (26 Dec 2026)

- `city/social.ts` runs 13 kinds of scene (chat, meeting, haggling, waiting for the bus, photo, selfie, sitting, hailing an auto, stall, cart, police, gathering, helping up)
  with `city/gestures.ts`. The crowd keeps the last word: whoever is hit, runs or fights is out of the scene at once. About 0.2 to 0.3 ms a frame.
- `scripts/social-check.ts` watches the scenes; its count of rides hailed is down to chance.

### This round against commit e21f6e1

WebGPU, Ultra, 1280 x 720, on the charger, two runs each in turn, driving off from Chandni Chowk, Connaught Place, Terminal 3 and Hauz Khas:
51.4 and 51.7 fps before, 58.4 and 57.3 after (the last one with the picture at 80 %).
