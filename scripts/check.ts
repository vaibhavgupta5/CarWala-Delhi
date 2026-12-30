/**
 * Runs the game's headless checks side by side and says which failed.
 *
 *   npm run check                 the ones a pull request needs (about a minute and a half)
 *   npm run check -- people water only those whose name or group matches
 *   npm run check -- --all        the long ones too (race rivals, whole circuit races, level crossings: several minutes more)
 *   npm run check -- --list       what there is
 *
 * Each check is a script of its own (scripts/<name>.ts) that puts together the real parts of the game without a
 * screen, drives them with a fixed seed, and leaves with an error if something is not as it should be. To look
 * into a failure run that script by itself: it prints what it measured.
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

interface Check {
  name: string;
  args?: string[];
  /** Needs the module hooks: the vehicles' models swapped for boxes. */
  boxes?: boolean;
  /** What it is about, for picking. */
  group: string;
  what: string;
  long?: boolean;
}

const CHECKS: Check[] = [
  { name: 'crowd-sim', group: 'people', what: 'the crowd on four maps: nobody pops up, walks through walls or in the road' },
  { name: 'crowd-check', group: 'people', what: 'walking, falling, injuries, street fights' },
  { name: 'social-check', group: 'people', what: 'what people do with each other and make of the player' },
  { name: 'voice-check', group: 'people', what: 'what people say: every line sound, none too often, the city not too talkative' },
  { name: 'traffic-sim', boxes: true, group: 'traffic', what: 'traffic in a made-up city keeps moving and off the walls' },
  { name: 'traffic-smooth', group: 'traffic', what: 'vehicles turn corners without a jerk' },
  { name: 'traffic-block', boxes: true, group: 'traffic', what: 'traffic gets round things left in the road' },
  { name: 'traffic-crash', boxes: true, group: 'traffic', what: 'crashes between vehicles' },
  { name: 'traffic-ram', boxes: true, group: 'traffic', what: 'the player into the traffic' },
  { name: 'water-check', group: 'water', what: 'every vehicle floats and gets out of a flowing river' },
  { name: 'bigmap-check', group: 'map', what: 'search, fast travel and the dice land on a road' },
  { name: 'pack-check', group: 'map', what: 'the packed road file holds what world.json does' },
  { name: 'words-check', group: 'words', what: 'translations: none left over from a text that changed, no value lost' },
  { name: 'net-smooth', group: 'online', what: 'other players move smoothly over a bad connection' },
  { name: 'race-bots', boxes: true, group: 'races', what: 'rivals finish races and the gangs chase', long: true },
  { name: 'crossings-check', group: 'traffic', what: 'traffic obeys level crossings and tolls', long: true },
  { name: 'circuit/check', group: 'circuit', what: 'the race circuit: lap, grid, pits, racing line' },
  { name: 'circuit/drive', group: 'circuit', what: 'real physics round the lap: no holes, jolts or soft walls' },
  { name: 'race-session-check', boxes: true, group: 'circuit', what: 'whole circuit races: rules, bots, pit stops, damage', long: true },
  { name: 'race-physics-check', group: 'circuit', what: 'race tyres, wear and weather: the right tyre wins', long: true },
  { name: 'circuit/crew-check', group: 'circuit', what: 'the pit crew: limbs, joints, feet and hands in every stop', long: true },
  { name: 'race-keys-check', boxes: true, group: 'circuit', what: 'race cars can be driven on a keyboard', long: true },
  { name: 'race-casual-check', boxes: true, group: 'circuit', what: 'a beginner gets round with the driving help', long: true },
  { name: 'race-net-check', group: 'online', what: 'ten drivers race over a bad connection (build the server first)', long: true },
  { name: 'crossing-walkers', group: 'people', what: 'people on foot at the level crossings', long: true },
];

const args = process.argv.slice(2), all = args.includes('--all'), want = args.filter((a) => !a.startsWith('--'));
const list = CHECKS.filter((c) => (want.length ? want.some((w) => c.name === w || ((all || !c.long) && (c.name.includes(w) || c.group === w))) : all || !c.long));
if (args.includes('--list') || !list.length) {
  for (const c of CHECKS) console.log(`${c.name.padEnd(17)}${c.group.padEnd(9)}${c.what}${c.long ? ' (long)' : ''}`);
  process.exit(list.length ? 0 : 1);
}

const run = (c: Check) =>
  new Promise<{ c: Check; ok: boolean; out: string; s: number }>((done) => {
    const t = Date.now(), p = spawn(process.execPath, [...(c.boxes ? ['--import', './scripts/traffic-sim-hooks.mjs'] : []), `scripts/${c.name}.ts`, ...(c.args ?? [])], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => done({ c, ok: code === 0, out, s: (Date.now() - t) / 1000 }));
  });

// Half the machine: some of them measure time, and crowd-sim starts processes of its own.
let failed = 0, next = 0;
await Promise.all(
  Array.from({ length: Math.min(list.length, Math.max(1, availableParallelism() >> 2)) }, async () => {
    while (next < list.length) {
      const r = await run(list[next++]);
      console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.c.name.padEnd(17)}${r.s.toFixed(0).padStart(4)} s  ${r.c.what}`);
      if (r.ok) continue;
      failed++;
      const bad = r.out.split('\n').filter((l) => /fail|error/i.test(l));
      for (const l of (bad.length ? bad : r.out.trim().split('\n').slice(-12)).slice(0, 15)) console.log(`       ${l.trim()}`);
    }
  }),
);
console.log(failed ? `\n${failed} of ${list.length} checks failed` : `\nall ${list.length} checks passed`);
process.exit(failed ? 1 : 0);
