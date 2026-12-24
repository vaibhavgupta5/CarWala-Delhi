/**
 * Replays another player's car over a bumpy network through the real smoothing code
 * (src/net/interp.ts) and measures how steady it looks, frame by frame, against the old way.
 *
 * Run: node scripts/net-smooth.ts
 *
 * The other car drives a circle at a steady 25 m/s, so the ideal drawn speed is 25 m/s every
 * frame. The sender runs at 60 fps and sends on the game's timer; the network adds 40 ms plus
 * random delay with occasional 150 ms spikes, and delivers in order (it's a websocket); the
 * server relays the latest state on its own tick; we draw at 60 fps.
 */
import { addSnap, drawDelay, followRate, pathAt, SEND_HZ, type Track } from '../src/net/interp.ts';

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const R = 80, SPEED = 25; // m, m/s
const truth = (ms: number) => {
  const a = (ms / 1000) * SPEED / R;
  return [Math.cos(a) * R, 0, Math.sin(a) * R];
};
const lag = () => 40 + -Math.log(1 - rnd()) * 15 + (rnd() < 0.02 ? 150 : 0);

interface Msg { at: number; s: number[] }
/** One run: when the sender sends, the server tick, and how we file and draw states. */
function run(opts: { sendHz: number; carryTimer: boolean; serverHz: number; stamp: boolean }, draw: (frames: number[], msgs: Msg[]) => number[][]) {
  const DUR = 60_000;
  const senderClock = 123_456; // their performance.now() is offset from ours
  // Sender: 60 fps frames, game send timer.
  const sends: { t: number; s: number[] }[] = [];
  let timer = 0;
  for (let t = 0; t < DUR; t += 1000 / 60 + (rnd() - 0.5) * 2) {
    timer -= 1 / 60;
    if (timer <= 0) {
      timer = opts.carryTimer ? timer + 1 / opts.sendHz : 1 / opts.sendHz;
      if (timer <= 0) timer = 1 / opts.sendHz;
      const p = truth(t);
      sends.push({ t, s: [1, p[0], p[1], p[2], 0, 0, 0, 1, SPEED, opts.stamp ? Math.round(t + senderClock) : 0] });
    }
  }
  // Up to the server, in order.
  let prev = 0;
  const atServer = sends.map((m) => ({ at: (prev = Math.max(prev, m.t + lag())), s: m.s }));
  // Server tick relays the latest it has; down to us, in order.
  const msgs: Msg[] = [];
  let j = -1;
  prev = 0;
  for (let t = 7; t < DUR + 1000; t += 1000 / opts.serverHz) {
    while (j + 1 < atServer.length && atServer[j + 1].at <= t) j++;
    if (j >= 0) msgs.push({ at: (prev = Math.max(prev, t + lag())), s: atServer[j].s });
  }
  const frames: number[] = [];
  for (let t = 2000; t < DUR - 1000; t += 1000 / 60 + (rnd() - 0.5) * 1.5) frames.push(t);
  return { frames, drawn: draw(frames, msgs) };
}

/** Today's code: send-time spacing, repeats dropped, Hermite curve, easing. */
const current = (frames: number[], msgs: Msg[]) => {
  const r: Track = { snaps: [], jitter: 0 };
  const out: number[][] = [];
  let shown: number[] | null = null, k = 0, last = frames[0];
  const pos = [0, 0, 0];
  for (const now of frames) {
    while (k < msgs.length && msgs[k].at <= now) addSnap(r, msgs[k].at, msgs[k++].s);
    if (r.snaps.length) {
      pathAt(r.snaps, now - drawDelay(r), pos);
      const e = followRate((now - last) / 1000);
      if (!shown) shown = [...pos];
      else for (let i = 0; i < 3; i++) shown[i] += (pos[i] - shown[i]) * e;
      out.push([...shown]);
    }
    last = now;
  }
  return out;
};

/** The old code: arrival-time stamps, repeats kept, straight lines, 120 ms behind, stops at the last state. */
const old = (frames: number[], msgs: Msg[]) => {
  const sn: { t: number; p: number[] }[] = [];
  const out: number[][] = [];
  let k = 0;
  for (const now of frames) {
    while (k < msgs.length && msgs[k].at <= now) { const m = msgs[k++]; sn.push({ t: m.at, p: [m.s[1], m.s[2], m.s[3]] }); if (sn.length > 30) sn.shift(); }
    if (!sn.length) continue;
    const t = now - 120;
    let i = sn.length - 1;
    while (i > 0 && sn[i - 1].t > t) i--;
    if (i === 0 || t >= sn[sn.length - 1].t) { out.push([...sn[Math.max(0, i === 0 ? 0 : sn.length - 1)].p]); continue; }
    const a = sn[i - 1], b = sn[i], f = Math.min(1, (t - a.t) / (b.t - a.t || 1));
    out.push(a.p.map((v, c) => v + (b.p[c] - v) * f));
  }
  return out;
};

function report(name: string, { frames, drawn }: { frames: number[]; drawn: number[][] }) {
  const off = frames.length - drawn.length;
  const sp: number[] = [];
  for (let i = 1; i < drawn.length; i++) {
    const dt = (frames[i + off] - frames[i + off - 1]) / 1000;
    sp.push(Math.hypot(drawn[i][0] - drawn[i - 1][0], drawn[i][2] - drawn[i - 1][2]) / dt);
  }
  const mean = sp.reduce((a, b) => a + b, 0) / sp.length;
  const sd = Math.sqrt(sp.reduce((a, b) => a + (b - mean) ** 2, 0) / sp.length);
  const stalls = sp.filter((v) => v < SPEED * 0.3).length;
  const hitches = sp.filter((v) => Math.abs(v - SPEED) > SPEED * 0.2).length;
  // How far behind the real car the drawn one is, in ms of driving.
  let behind = 0;
  for (let i = 0; i < drawn.length; i++) {
    const t = frames[i + off], p = truth(t), a = Math.atan2(drawn[i][2], drawn[i][0]), b = Math.atan2(p[2], p[0]);
    behind += ((((b - a) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) * R / SPEED * 1000;
  }
  console.log(`${name.padEnd(34)} speed ${mean.toFixed(1)} ± ${sd.toFixed(1)} m/s · frames off by >20%: ${(100 * hitches / sp.length).toFixed(1)}% · stalled frames: ${(100 * stalls / sp.length).toFixed(1)}% · drawn ${Math.round(behind / drawn.length)} ms behind`);
  return { sd, hitches: hitches / sp.length };
}

seed = 7;
const before = report('Before (15 Hz, arrival times, lines)', run({ sendHz: 15, carryTimer: false, serverHz: 15, stamp: false }, old));
seed = 7;
const after = report('Now (20 Hz, send times, curve)', run({ sendHz: SEND_HZ, carryTimer: true, serverHz: 30, stamp: true }, current));
seed = 7;
report('Now, against an old server', run({ sendHz: SEND_HZ, carryTimer: true, serverHz: 15, stamp: false }, current));
if (after.sd > before.sd / 3 || after.hitches > 0.03) {
  console.error('Remote cars are not smooth enough.');
  process.exit(1);
}
