import * as THREE from 'three/webgpu';
import type { Game } from '../game/Game';
import type { Progression } from '../game/Progression';
import { fmt } from '../game/Progression';
import type { EventDef } from '../game/events';
import { S } from '../sim/SimBridge';
import { VisualCar } from './VisualCar';
import { WEATHER_KINDS, type WeatherKind } from '../env/Environment';
import { carById } from '../cars/catalog';
import { ZONES } from '../world/zones';
import { addSnap, drawDelay, followRate, pathAt, SEND_HZ, type Snap } from './interp';

/** A room's time of day, clock speed and weather, as the host sends it. */
interface Sky {
  hours: number;
  weather: string;
  scale: number;
}

/**
 * Remote cars are drawn this far in the past (plus their measured network jitter) so there are
 * nearly always two snapshots to blend between.
 */
/** Past the newest snapshot, keep the car going along its last velocity for up to this long. */


interface Remote {
  id: number;
  name: string;
  car: VisualCar;
  snaps: Snap[];
  label: HTMLDivElement;
  simId: number;
  speed: number;
  /** Their colour on the maps and name tag. */
  color: string;
  carId: string;
  status: PlayerStatus;
  event: string;
  /** Our clock minus theirs, at the fastest delivery seen (drifts up slowly to follow clock drift). */
  off?: number;
  /** Smoothed delivery jitter (ms): how much later than the fastest a state usually arrives. */
  jitter: number;
  /** What's drawn, eased towards the interpolated pose so timing noise doesn't show as shake. */
  shown?: { p: THREE.Vector3; q: THREE.Quaternion };
}

export type PlayerStatus = 'drive' | 'menu' | 'event';

/** One row of the player list. */
export interface PlayerRow {
  id: number;
  name: string;
  me: boolean;
  host: boolean;
  color: string;
  car: string;
  status: string;
  /** Metres from you (0 for yourself, -1 when unknown). */
  dist: number;
}

/** Free roam: drive together, race whenever. Race: a lobby that runs race after race with points. */
export type SessionMode = 'free' | 'race';

/** A race's results, as the server sends them. */
export interface RaceResults {
  event: string;
  list: { name: string; time: number }[];
  dnf: string[];
  done: boolean;
  standings: { name: string; points: number }[];
  round: number;
}

/** A live public session, from GET /api/rooms. */
export interface LiveRoom {
  name: string;
  zone: string;
  mode: SessionMode;
  players: number;
  names: string[];
  full: boolean;
  racing: boolean;
}

export const zoneName = (id: string) => ZONES.find((z) => z.id === id)?.name ?? id;

/** Driver colours: picked by connection id so everyone sees the same colour for the same driver. */
/** (No orange or red: those are events and PIN codes on the maps.) */
const DRIVER_COLORS = ['#3d8bff', '#2ad17a', '#ff5fa2', '#b98bff', '#25d0e6', '#c6e83a'];

export interface Account {
  id: number;
  name: string;
  token: string;
}

export interface BoardEntry {
  name: string;
  time: number;
  car: string;
}

export interface GhostData {
  name: string;
  time: number;
  car: string;
  color: number;
  samples: [number, number, number, number][];
}

export interface RoomInfo {
  code: string;
  zone: string;
  players: string[];
  full: boolean;
  racing: boolean;
}

/** Where to connect: a private room's code, or a map's public room (quick play). */
type Target = { code: string } | { zone: string; mode?: SessionMode };

/** "zone:central" or "zone:central:race" (a public session to join after a reload). */
const parseZoneTarget = (s: string) => {
  const [, zone, mode] = s.split(':');
  return { zone, mode: (mode === 'race' ? 'race' : 'free') as SessionMode };
};

/** Room codes as typed: "k7m-pq" → "K7MPQ". */
export const normalCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

/**
 * Online play: account (stored token, no email or password), WebSocket room
 * with interpolated remote cars that you can bump into, chat, synchronised
 * room races, and the leaderboard/ghost API. Single player never needs it.
 *
 * Rooms: create one and share its 5-character code (or the invite link,
 * `?room=CODE`); a code for a room on another map loads that map first. You
 * arrive next to the other drivers. The first in is the host, who can kick.
 */
export class Net {
  account: Account | null = null;
  coins = 0;
  room = '';
  /** The private room's code (null in a public room or offline). */
  code: string | null = null;
  /** The map the room drives on. */
  zone = '';
  hostId = 0;
  /** Free roam or a race session. */
  mode: SessionMode = 'free';
  /** Race sessions: the next race's event id (picked by the host). */
  track = '';
  /** Race sessions: who's ready for the next race. */
  ready = new Set<number>();
  /** Race sessions: points so far. */
  standings: { name: string; points: number }[] = [];
  /** The last finished race in this room. */
  lastResults: RaceResults | null = null;
  /** Races finished in this room. */
  round = 0;
  /** The race going on now (you may not be in it if you joined late). */
  racing: { event: string; startAt: number; entrants: number[] } | null = null;
  /** When a running race closes (after the first finish), in performance.now() ms. */
  closesAt = 0;
  /** An invite (link or a code typed before signing in) waiting to be joined. */
  invite: string | null = null;
  /** Last error from joining (shown on the Online screen). */
  lastError = '';
  /** The code last typed on the Online screen (kept when it re-renders). */
  typedCode = '';
  status: 'offline' | 'connecting' | 'online' = 'offline';
  /** Opens the Online screen (set by setup). */
  openPanel: () => void = () => {};
  remotes = new Map<number, Remote>();
  onChange: () => void = () => {};
  chat: { from: string; text: string; at: number }[] = [];
  /** Called on every chat line (the Online screen appends it). */
  onChat: () => void = () => {};
  /** Round trip to the server in ms (0 = not measured yet). */
  ping = 0;
  private sentStatus = '';
  /** Seconds left to show the in-game player list after someone joins. */
  private lobbyFlash = 0;
  private lobbyOpen = false;
  private lobbyEl: HTMLDivElement;
  private lobbyTimer = 0;
  private ws: WebSocket | null = null;
  /** Your connection id in the room. */
  myConn = 0;
  private clockOffset = 0;
  private sendTimer = 0;
  private labels: HTMLDivElement;
  private chatEl: HTMLDivElement;
  private v = new THREE.Vector3();
  private qa = new THREE.Quaternion();
  private qb = new THREE.Quaternion();
  private pathBuf = [0, 0, 0];
  private poseBuf = new Float32Array(16 * 5);
  private pendingRace: { event: EventDef; startAt: number } | null = null;
  private target: Target | null = null;
  /** True when we closed the socket ourselves (no reconnect). */
  private leaving = false;
  private retries = 0;
  /** Until when (performance.now) to jump beside a friend once their position arrives after joining. */
  private arriveUntil = 0;
  private lastSent = 0;
  private arrive = true;
  private badge: HTMLButtonElement;
  private chatInput: HTMLInputElement;

  constructor(readonly game: Game, private prog: Progression, readonly base = '') {
    try {
      const raw = localStorage.getItem('carwala.account');
      if (raw) this.account = JSON.parse(raw);
    } catch {
      /* ignore */
    }
    this.labels = document.createElement('div');
    this.labels.className = 'net-labels';
    this.chatEl = document.createElement('div');
    this.chatEl.className = 'net-chat';
    // Room badge: code and driver count; opens the Online screen.
    this.badge = document.createElement('button');
    this.badge.className = 'net-room hidden';
    this.badge.title = 'Room: players, chat, races (Online)';
    this.badge.onclick = () => this.openPanel();
    // Y opens a chat line while in a room (T is the dev tuning panel).
    this.chatInput = Object.assign(document.createElement('input'), { className: 'net-say hidden', maxLength: 140, placeholder: 'Say something… (Enter to send, Esc to cancel)' });
    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        if (this.chatInput.value.trim()) this.say(this.chatInput.value.trim());
        this.closeChat();
      } else if (e.key === 'Escape') this.closeChat();
    });
    this.chatInput.addEventListener('keyup', (e) => e.stopPropagation());
    this.chatInput.addEventListener('blur', () => this.closeChat());
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyY' || this.status !== 'online' || e.repeat || this.game.paused) return;
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return;
      e.preventDefault();
      this.chatInput.classList.remove('hidden');
      this.chatInput.value = '';
      this.chatInput.focus();
    });
    document.body.append(this.labels, this.chatEl, this.badge, this.chatInput);
    game.hooks.frame.push((dt) => this.update(dt));
    prog.onFinish = (e, t) => this.onFinish(e, t);
    // A backgrounded tab (minimised phone) runs no frames: keep sending the parked car's
    // position from a timer so it stays in the room instead of vanishing.
    setInterval(() => {
      if (this.status === 'online' && performance.now() - this.lastSent > 900) this.sendState();
      this.shareSky();
      this.sendStatus();
      if (this.status === 'online' && ++this.pingTick % 5 === 0) this.send({ t: 'ping', c: performance.now() });
    }, 1000);
    // L: the player list while driving (also shown for a moment when someone joins).
    this.lobbyEl = Object.assign(document.createElement('div'), { className: 'net-lobby hidden' });
    document.body.append(this.lobbyEl);
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyL' || e.repeat || this.status !== 'online') return;
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return;
      this.lobbyOpen = !this.lobbyOpen;
      this.lobbyFlash = 0;
      this.renderLobby();
    });
    // An invite link (?room=CODE) or a room waiting after a map switch.
    const fromUrl = normalCode(new URLSearchParams(location.search).get('room') ?? '');
    if (fromUrl.length === 5) {
      this.invite = fromUrl;
      const u = new URL(location.href);
      u.searchParams.delete('room');
      history.replaceState(null, '', u);
    }
    const pending = localStorage.getItem('carwala.pendingRoom');
    // (A code, or zone:<id> for a public session on another map.)
    if (pending) {
      localStorage.removeItem('carwala.pendingRoom');
      this.invite = pending;
    }
  }

  /** After the game has loaded: join a waiting invite (or ask for a name first). */
  start() {
    // A reload while in a room: go back in (this tab only; leaving on purpose clears it).
    const again = sessionStorage.getItem('carwala.room');
    if (!this.invite && again && this.account) {
      if (again.startsWith('zone:')) this.connect({ zone: this.game.zone, mode: parseZoneTarget(again).mode }, false);
      else void this.joinCode(again, false);
      return;
    }
    if (!this.invite) return;
    if (this.invite.startsWith('zone:')) {
      const { mode } = parseZoneTarget(this.invite);
      this.invite = null;
      if (this.account) this.quickPlay(mode);
      return;
    }
    if (this.account) void this.joinCode(this.invite);
    else this.openPanel();
  }

  private closeChat() {
    this.chatInput.classList.add('hidden');
    this.chatInput.blur();
  }

  /** The invite link for the current room. */
  inviteLink(code = this.code ?? '') {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('room', code);
    return u.toString();
  }

  get myId() {
    return this.myConn;
  }

  get isHost() {
    return this.status === 'online' && this.hostId === this.myConn;
  }

  /** A room's map and drivers, before joining (null: no such room). */
  async roomInfo(code: string): Promise<RoomInfo | null> {
    try {
      return await this.api<RoomInfo>(`/rooms/${encodeURIComponent(normalCode(code))}`);
    } catch {
      return null;
    }
  }

  /** Makes a private room on this map and joins it. */
  async createRoom(mode: SessionMode = 'free') {
    this.lastError = '';
    const r = await this.api<{ code: string; zone: string }>('/rooms/new', { zone: this.game.zone, mode });
    this.connect({ code: r.code });
    return r.code;
  }

  /** Joins a room by code; a room on another map loads that map first, then joins. */
  /** `arrive`: put you beside the others once in (not when coming back after a reload). */
  async joinCode(input: string, arrive = true) {
    const code = normalCode(input);
    this.lastError = '';
    if (code.length !== 5) {
      this.lastError = 'A room code has 5 letters and digits.';
      this.onChange();
      return false;
    }
    const info = await this.roomInfo(code);
    if (!info) {
      sessionStorage.removeItem('carwala.room');
      this.lastError = `No room ${code}. It may have closed: ask for a new code.`;
      this.invite = null;
      this.onChange();
      return false;
    }
    if (info.full) {
      this.lastError = `Room ${code} is full.`;
      this.onChange();
      return false;
    }
    this.invite = null;
    if (info.zone !== this.game.zone) {
      // The room drives on another map: load it, then join.
      this.game.hud.toast(`Room ${code} is on another map: loading it…`, 10);
      localStorage.setItem('carwala.pendingRoom', code);
      this.game.save.data.zone = info.zone;
      await this.game.save.flush();
      location.reload();
      return true;
    }
    this.disconnect();
    this.connect({ code }, arrive);
    return true;
  }

  /** Quick play: the public free-roam or race session of this map. */
  quickPlay(mode: SessionMode = 'free') {
    this.disconnect();
    this.connect({ zone: this.game.zone, mode });
  }

  /**
   * The car drove across into the next map (Game.enterZone). A public free-roam session moves to
   * that map's public session; private rooms and race sessions keep you on theirs (seamLock).
   */
  zoneChanged() {
    if (this.status !== 'offline' && !this.code && this.mode === 'free') this.quickPlay('free');
  }

  /** Race sessions, host: the next race's event. */
  setTrack(id: string) {
    if (id !== this.track) this.send({ t: 'track', event: id });
  }

  /** Race sessions: ready (or not) for the next race. */
  setReady(on: boolean) {
    this.send({ t: 'ready', on });
  }

  get isReady() {
    return this.ready.has(this.myConn);
  }

  /** Race sessions, host: start the next race now, ready or not. */
  startNow() {
    if (this.track) this.send({ t: 'race', event: this.track });
  }

  kick(id: number) {
    this.send({ t: 'kick', id });
  }

  /** Teleports onto the road just behind another driver, facing their way. */
  async goTo(id: number) {
    if (this.prog.active) {
      this.game.hud.toast('Finish or quit the event first', 2.5);
      return true;
    }
    const r = this.remotes.get(id);
    const sn = r?.snaps[r.snaps.length - 1];
    if (!r || !sn) return false;
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...sn.q));
    const yaw = Math.atan2(fwd.x, fwd.z);
    const g = this.game;
    const bx = sn.p[0] - fwd.x * 12, bz = sn.p[2] - fwd.z * 12;
    const n = g.graph.nearest(bx, bz, 40) ?? g.graph.nearest(sn.p[0], sn.p[2], 60);
    if (!n) {
      await g.teleport(bx, sn.p[1] + 1, bz, yaw, r.name);
      return true;
    }
    const smp = g.graph.sample(n.edge, n.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
    // Face along the road, the way the friend is going.
    let ry = Math.atan2(smp.dx, smp.dz);
    if (smp.dx * fwd.x + smp.dz * fwd.z < 0) ry += Math.PI;
    await g.teleport(smp.x, smp.y + 0.6, smp.z, ry, r.name);
    g.hud.toast(`Next to ${r.name}`);
    return true;
  }

  private headers() {
    return { 'content-type': 'application/json', ...(this.account ? { authorization: `Bearer ${this.account.token}` } : {}) };
  }

  private async api<T>(path: string, body?: unknown): Promise<T> {
    const r = await fetch(`${this.base}/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: this.headers(),
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
    return j as T;
  }

  /** When the server last answered (for drawing the Online screen without waiting). */
  private upAt = 0;

  /** The server answered in the last few seconds. */
  get recentlyUp() {
    return this.status === 'online' || performance.now() - this.upAt < 15_000;
  }

  async serverUp() {
    // A build for a host with no game server (see vite.config.ts) needn't ask.
    if (import.meta.env.VITE_NO_SERVER) return false;
    try {
      await this.api('/health');
      this.upAt = performance.now();
      return true;
    } catch {
      return false;
    }
  }

  async register(name: string) {
    const r = await this.api<{ id: number; name: string; token: string; coins: number }>('/register', { name });
    this.account = { id: r.id, name: r.name, token: r.token };
    this.coins = r.coins;
    localStorage.setItem('carwala.account', JSON.stringify(this.account));
    this.onChange();
  }

  async refresh() {
    if (!this.account) return;
    const r = await this.api<{ coins: number; name: string }>('/me');
    // Only a real change notifies (the Online screen refreshes on onChange and calls this).
    if (r.coins === this.coins) return;
    this.coins = r.coins;
    this.onChange();
  }

  signOut() {
    this.disconnect();
    this.account = null;
    localStorage.removeItem('carwala.account');
    this.onChange();
  }

  board(event: string) {
    return this.api<BoardEntry[]>(`/board/${encodeURIComponent(event)}`);
  }

  /** No server: skip ghost downloads for a minute instead of failing on every event start. */
  private ghostOffUntil = 0;

  async ghost(event: string): Promise<GhostData | null> {
    if (Date.now() < this.ghostOffUntil) return null;
    try {
      return await this.api<GhostData>(`/ghost/${encodeURIComponent(event)}`);
    } catch {
      this.ghostOffUntil = Date.now() + 60_000;
      return null;
    }
  }

  connect(target: Target, arrive = true) {
    this.arrive = arrive;
    if (!this.account || this.ws) return;
    this.target = target;
    this.leaving = false;
    this.status = 'connecting';
    this.onChange();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const host = this.base ? new URL(this.base).host : location.host;
    const q = 'code' in target ? `code=${encodeURIComponent(target.code)}` : `zone=${encodeURIComponent(target.zone)}${target.mode === 'race' ? '&mode=race' : ''}`;
    const ws = new WebSocket(`${proto}://${host}/ws?token=${encodeURIComponent(this.account.token)}&${q}`);
    this.ws = ws;
    ws.onmessage = (e) => this.onMessage(JSON.parse(e.data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      const was = this.status;
      this.status = 'offline';
      this.clearRemotes();
      this.ownSky();
      // A dropped connection (phone signal, server restart): try the same room again a few times.
      if (!this.leaving && was === 'online' && this.target && this.retries < 4) {
        this.retries++;
        this.game.hud.toast('Connection lost: rejoining…', 3);
        const t = this.target;
        setTimeout(() => !this.ws && !this.leaving && this.connect(t, false), 1500 * this.retries);
      } else if (!this.leaving) {
        if (was === 'online') this.game.hud.toast('Disconnected');
        this.code = null;
        this.target = null;
      }
      this.onChange();
    };
    ws.onopen = () => {
      for (let i = 0; i < 3; i++) setTimeout(() => this.send({ t: 'ping', c: performance.now() }), i * 400);
    };
  }

  /** Leaves the room on purpose (no reconnect). */
  disconnect() {
    this.leaving = true;
    sessionStorage.removeItem('carwala.room');
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    if (ws) {
      this.status = 'offline';
      this.clearRemotes();
    }
    this.ownSky();
    this.code = null;
    this.target = null;
    this.onChange();
  }

  private send(m: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  say(text: string) {
    this.send({ t: 'chat', text });
  }

  /** Starts a race for everyone in the room (whoever asks first). */
  proposeRace(e: EventDef) {
    this.send({ t: 'race', event: e.id });
  }

  private serverNow() {
    return Date.now() + this.clockOffset;
  }

  private onMessage(m: Record<string, unknown>) {
    switch (m.t) {
      case 'welcome': {
        this.myConn = m.id as number;
        this.room = m.room as string;
        this.code = (m.code as string | null) ?? null;
        this.zone = m.zone as string;
        this.hostId = m.host as number;
        this.coins = m.coins as number;
        this.mode = m.mode === 'race' ? 'race' : 'free';
        this.track = (m.track as string | null) ?? '';
        this.ready = new Set((m.ready as number[] | undefined) ?? []);
        this.standings = (m.standings as RaceResults['standings'] | undefined) ?? [];
        this.lastResults = (m.results as RaceResults | null) ?? null;
        this.round = (m.round as number | undefined) ?? 0;
        this.racing = (m.race as Net['racing']) ?? null;
        this.closesAt = 0;
        this.status = 'online';
        this.retries = 0;
        // The host sets the room's time and weather; everyone else follows it.
        if (this.isHost) {
          this.ownSky();
          this.shareSky(true);
        } else this.followSky(m.sky as Sky | null, true);

        this.lastError = '';
        this.clockOffset = (m.now as number) - Date.now();
        const others = m.players as { id: number; name: string; car: string; color: number; status?: PlayerStatus; event?: string }[];
        for (const p of others) this.addRemote(p.id, p.name, p.car, p.color, p.status, p.event);
        this.sentStatus = '';
        this.lobbyFlash = 4;
        // A fresh room starts with a fresh chat (a reconnect to the same one keeps it).
        if (this.chatRoom !== `${m.code ?? ''}|${m.zone}`) {
          this.chat = [];
          this.chatEl.replaceChildren();
          this.chatRoom = `${m.code ?? ''}|${m.zone}`;
        }
        // Arrive beside the others once their positions come in.
        this.arriveUntil = others.length && this.arrive ? performance.now() + 15_000 : 0;
        if (this.code) localStorage.setItem('carwala.lastRoom', JSON.stringify({ code: this.code, at: Date.now() }));
        sessionStorage.setItem('carwala.room', this.code ?? `zone:${this.zone}:${this.mode}`);
        // A new race session: the host picks the nearest event to start with.
        if (this.mode === 'race' && this.isHost && !this.track) this.setTrack(this.prog.list()[0]?.id ?? '');
        // Race sessions open on their lobby (track, ready up, standings).
        if (this.mode === 'race' && !this.prog.active) window.setTimeout(() => this.status === 'online' && !this.prog.active && this.openPanel(), 300);
        this.game.hud.toast(this.code ? `Room ${this.code} · ${others.length ? `${others.length + 1} drivers` : 'share the code to invite friends'}` : `Online: ${others.length + 1} drivers on this map`, 3);
        this.onChange();
        break;
      }
      case 'sky':
        if (!this.isHost) this.followSky(m as unknown as Sky, false);
        break;
      case 'host':
        this.hostId = m.id as number;
        // The new host carries on from the sky everyone already has.
        if (this.isHost) {
          this.ownSky();
          this.shareSky(true);
        } else this.game.roomSky = true;
        if (this.mode === 'race' && this.isHost && !this.track) this.setTrack(this.prog.list()[0]?.id ?? '');
        if (this.hostId === this.myConn) this.pushChat('', 'You are the host now');
        else {
          const r = this.remotes.get(this.hostId);
          if (r) this.pushChat('', `${r.name} is the host now`);
        }
        this.onChange();
        break;
      case 'kicked':
        this.disconnect();
        this.game.hud.toast(String(m.msg), 4);
        break;
      case 'join':
        this.addRemote(m.id as number, m.name as string, m.car as string, m.color as number);
        this.pushChat('', `${m.name} joined`);
        this.lobbyFlash = 4;
        this.onChange();
        break;
      case 'leave': {
        const r = this.remotes.get(m.id as number);
        if (r) this.pushChat('', `${r.name} ${m.kicked ? 'was removed' : 'left'}`);
        this.removeRemote(m.id as number);
        this.ready.delete(m.id as number);
        this.onChange();
        break;
      }
      case 'look': {
        const r = this.remotes.get(m.id as number);
        if (r) {
          r.car.set(m.car as string, m.color as number);
          r.carId = m.car as string;
        }
        break;
      }
      case 'status': {
        const r = this.remotes.get(m.id as number);
        if (r) {
          r.status = m.s as PlayerStatus;
          r.event = (m.ev as string) ?? '';
          this.onChange();
        }
        break;
      }
      case 'states': {
        const now = performance.now();
        for (const s of m.s as number[][]) {
          if (s[0] === this.myConn) continue;
          const r = this.remotes.get(s[0]);
          if (!r) continue;
          addSnap(r, now, s);
        }
        if (this.arriveUntil && now > this.arriveUntil) this.arriveUntil = 0;
        if (this.arriveUntil) {
          // Just joined: drive in beside the host (or whoever is there).
          const friend = this.remotes.get(this.hostId)?.snaps.length ? this.hostId : [...this.remotes.values()].find((r) => r.snaps.length)?.id;
          if (friend !== undefined) {
            this.arriveUntil = 0;
            if (!this.prog.active) void this.goTo(friend);
          }
        }
        break;
      }
      case 'pong': {
        const rtt = performance.now() - (m.c as number);
        this.ping = Math.round(rtt);
        this.clockOffset = (m.s as number) + rtt / 2 - Date.now();
        break;
      }
      case 'chat':
        this.pushChat(m.from as string, m.text as string);
        break;
      case 'race': {
        const entrants = (m.entrants as number[] | undefined) ?? [this.myConn, ...this.remotes.keys()];
        this.racing = { event: m.event as string, startAt: m.startAt as number, entrants };
        this.ready.clear();
        this.closesAt = 0;
        const e = this.prog.events.find((x) => x.id === m.event);
        this.onChange();
        if (!e || !entrants.includes(this.myConn)) break;
        this.pendingRace = { event: e, startAt: m.startAt as number };
        this.pushChat('', m.by ? `${m.by} started a race: ${e.name}` : `Everyone's ready: ${e.name}`);
        // Line up now; the countdown is aligned to the server's start time.
        this.game.menuClose?.();
        // Grid slot: everyone sorts the entrants' ids the same way.
        const ids = [...entrants].sort((a, b) => a - b);
        void this.prog.startEvent(e, Math.max(0, ids.indexOf(this.myConn))).then(() => this.prog.syncCountdown((this.pendingRace!.startAt - this.serverNow()) / 1000));
        break;
      }
      case 'results': {
        const res = m as unknown as RaceResults & { closesIn?: number };
        const lines = res.list.map((r, i) => `${i + 1}. ${r.name} ${fmt(r.time)}`).join('  ');
        if (!res.done) {
          // Someone's home: the rest have a little while to finish.
          if (!this.closesAt) {
            this.closesAt = performance.now() + (res.closesIn ?? 45_000);
            const first = res.list[0]?.name;
            if (this.pendingRace) this.game.hud.toast(`${first} has finished: ${Math.round((res.closesIn ?? 45_000) / 1000)} s left`, 3);
          }
          this.onChange();
          break;
        }
        this.racing = null;
        this.closesAt = 0;
        this.lastResults = res;
        this.standings = res.standings ?? [];
        this.round = res.round ?? this.round;
        this.ready.clear();
        this.pushChat('', `Results: ${lines || 'nobody finished'}${res.dnf?.length ? `  · DNF: ${res.dnf.join(', ')}` : ''}`);
        // Still out on the track when it closed: you're out (DNF).
        if (this.pendingRace && this.pendingRace.event.id === res.event && this.prog.active?.id === res.event) {
          this.pendingRace = null;
          this.prog.abandon();
          this.game.hud.toast("Time's up: did not finish", 3);
        }
        this.pendingRace = null;
        // Race sessions go back to the lobby (results, standings, ready up for the next one).
        if (this.mode === 'race') {
          window.setTimeout(() => {
            if (this.status !== 'online' || this.mode !== 'race') return;
            this.prog.dismissResult();
            if (!this.prog.active) this.openPanel();
          }, 4000);
        }
        this.onChange();
        break;
      }
      case 'track': {
        this.track = m.event as string;
        this.ready.clear();
        const e = this.prog.events.find((x) => x.id === m.event);
        if (e) this.pushChat('', `Next race: ${e.name}`);
        this.onChange();
        break;
      }
      case 'ready':
        if (m.on) this.ready.add(m.id as number);
        else this.ready.delete(m.id as number);
        this.onChange();
        break;
      case 'error':
        // Refused (no such room, full, bad code): don't retry.
        this.leaving = true;
        sessionStorage.removeItem('carwala.room');
        this.lastError = String(m.msg);
        this.code = null;
        this.target = null;
        this.game.hud.toast(String(m.msg), 4);
        this.onChange();
        break;
    }
  }

  private pushChat(from: string, text: string) {
    this.chat.push({ from, text, at: Date.now() });
    if (this.chat.length > 40) this.chat.shift();
    this.onChat();
    this.chatEl.replaceChildren(
      ...this.chat.slice(-6).map((c) => {
        const d = document.createElement('div');
        if (c.from) {
          const b = document.createElement('b');
          b.textContent = `${c.from}: `;
          d.append(b);
        } else d.className = 'sys';
        d.append(c.text);
        return d;
      }),
    );
    this.chatEl.classList.add('show');
    clearTimeout(this.chatTimer);
    this.chatTimer = window.setTimeout(() => this.chatEl.classList.remove('show'), 9000);
  }

  private chatTimer = 0;

  private addRemote(id: number, name: string, car: string, color: number, status: PlayerStatus = 'drive', event = '') {
    if (id === this.myConn || this.remotes.has(id)) return;
    const vc = new VisualCar(car, color);
    vc.root.visible = false;
    this.game.scene.add(vc.root);
    const label = document.createElement('div');
    label.className = 'net-label';
    label.textContent = name;
    const tint = DRIVER_COLORS[id % DRIVER_COLORS.length];
    label.style.background = tint;
    // Hidden until their first position arrives.
    label.style.display = 'none';
    this.labels.append(label);
    this.remotes.set(id, { id, name, car: vc, snaps: [], jitter: 0, label, simId: 0, speed: 0, color: tint, carId: car, status, event });
  }

  private removeRemote(id: number) {
    const r = this.remotes.get(id);
    if (!r) return;
    this.game.scene.remove(r.car.root);
    r.car.dispose();
    r.label.remove();
    if (r.simId) this.game.sim.removeNpc(r.simId);
    this.remotes.delete(id);
  }

  private clearRemotes() {
    for (const id of [...this.remotes.keys()]) this.removeRemote(id);
    this.game.minimap.remotes = [];
  }

  private onFinish(e: EventDef, time: number) {
    // Online room race: report to the room.
    if (this.pendingRace?.event.id === e.id) {
      this.send({ t: 'finish', event: e.id, time });
      this.pendingRace = null;
    }
    // Leaderboard: submit with the replay for validation.
    if (!this.account) return;
    const d = this.game.save.data;
    const samples = this.prog.samples;
    const medal = time <= e.medals[0] ? 0 : time <= e.medals[1] ? 1 : time <= e.medals[2] ? 2 : 2;
    this.api<{ ok: boolean; rank?: number; paid?: number; coins?: number; reason?: string; record?: boolean }>('/result', {
      event: e.id, time, length: e.length, car: d.current, color: d.owned[d.current].look.color, reward: e.reward[medal], samples,
    })
      .then((r) => {
        if (!r.ok) {
          this.game.hud.toast(`Online time not accepted: ${r.reason}`);
          return;
        }
        this.coins = r.coins ?? this.coins;
        this.game.hud.toast(`Online rank #${r.rank}${r.record ? ' · world record!' : ''}${r.paid ? ` · +₹${r.paid} online` : ''}`);
        this.onChange();
      })
      .catch(() => {});
  }

  private pingTick = 0;
  private chatRoom = '';

  /** Tells the room what you're doing (driving, in menus, or which event), when it changes. */
  private sendStatus() {
    if (this.status !== 'online') return;
    const s: PlayerStatus = this.prog.active ? 'event' : this.game.paused ? 'menu' : 'drive';
    const ev = this.prog.active?.name ?? '';
    const key = `${s}|${ev}`;
    if (key === this.sentStatus) return;
    this.sentStatus = key;
    this.send({ t: 'status', s, ev });
  }

  /** Everyone in the room, you first, then by distance. */
  players(): PlayerRow[] {
    if (this.status !== 'online' || !this.account) return [];
    const p = this.game.car.position;
    // In a race session's lobby, what matters is who's ready.
    const lobby = this.mode === 'race' && !this.racing;
    const label = (id: number, s: PlayerStatus, ev: string) =>
      s === 'event' ? `Racing · ${ev}` : lobby ? (this.ready.has(id) ? 'Ready' : 'Not ready') : this.racing ? 'Waiting' : s === 'menu' ? 'In menus' : 'Driving';
    const mine: PlayerStatus = this.prog.active ? 'event' : this.game.paused ? 'menu' : 'drive';
    const me: PlayerRow = {
      id: this.myConn, name: this.account.name, me: true, host: this.isHost, color: DRIVER_COLORS[this.myConn % DRIVER_COLORS.length],
      car: carById(this.game.save.data.current).name, status: label(this.myConn, mine, this.prog.active?.name ?? ''), dist: 0,
    };
    const others = [...this.remotes.values()].map((r): PlayerRow => {
      const sn = r.snaps[r.snaps.length - 1];
      return {
        id: r.id, name: r.name, me: false, host: r.id === this.hostId, color: r.color, car: carById(r.carId).name,
        status: label(r.id, r.status, r.event), dist: sn ? Math.hypot(sn.p[0] - p.x, sn.p[2] - p.z) : -1,
      };
    });
    others.sort((a, b) => (a.dist < 0 ? 1e9 : a.dist) - (b.dist < 0 ? 1e9 : b.dist));
    return [me, ...others];
  }

  /** The in-game player list (L). */
  private renderLobby() {
    const show = this.status === 'online' && !this.game.paused && (this.lobbyOpen || this.lobbyFlash > 0);
    this.lobbyEl.classList.toggle('hidden', !show);
    if (!show) return;
    const rows = this.players();
    const head = document.createElement('div');
    head.className = 'nl-head';
    head.innerHTML = `<b>${this.mode === 'race' ? 'Race · ' : ''}${this.code ? `Room ${this.code}` : 'Public session'}</b><span>${zoneName(this.zone)} · ${rows.length}/16</span>`;
    const list = rows.map((r, i) => {
      const d = document.createElement('div');
      d.className = 'nl-row' + (r.me ? ' me' : '');
      d.style.setProperty('--c', r.color);
      const dist = r.me ? '' : r.dist < 0 ? '–' : r.dist < 1000 ? `${Math.round(r.dist)} m` : `${(r.dist / 1000).toFixed(1)} km`;
      d.innerHTML = `<i>${i + 1}</i><b></b><span class="nl-st"></span><em>${dist}</em>`;
      d.querySelector('b')!.textContent = r.name + (r.host ? ' ★' : '');
      d.querySelector('.nl-st')!.textContent = r.status;
      return d;
    });
    const foot = document.createElement('div');
    foot.className = 'nl-foot';
    foot.textContent = this.lobbyOpen ? 'L to hide · Esc → Online for more' : 'L for the player list';
    this.lobbyEl.replaceChildren(head, ...list, foot);
  }

  /** Changes your driver name (not while in a room). */
  async rename(name: string) {
    const r = await this.api<{ name: string }>('/rename', { name });
    if (this.account) {
      this.account = { ...this.account, name: r.name };
      localStorage.setItem('carwala.account', JSON.stringify(this.account));
    }
    this.onChange();
  }

  /** Signs up, or renames, so you drive under the name typed. */
  async ensureName(name: string) {
    const n = name.trim();
    if (!this.account) await this.register(n);
    else if (n && n !== this.account.name) await this.rename(n);
  }

  /** Live public sessions and how many drivers are online. */
  async live() {
    return this.api<{ rooms: LiveRoom[]; online: number; privateRooms: number }>('/rooms');
  }

  /** Joins a map's public session; another map loads first. */
  async joinPublic(zone: string, mode: SessionMode = 'free') {
    if (zone !== this.game.zone) {
      this.game.hud.toast(`Loading ${zoneName(zone)}…`, 10);
      localStorage.setItem('carwala.pendingRoom', `zone:${zone}:${mode}`);
      this.game.save.data.zone = zone;
      await this.game.save.flush();
      location.reload();
      return;
    }
    this.quickPlay(mode);
  }

  private lastSky = 0;
  private lastSkyWeather = '';

  /** Host: send the room's time and weather every few seconds, and at once when the weather changes. */
  private shareSky(force = false) {
    if (!this.isHost) return;
    const e = this.game.env.state;
    if (!force && e.weather === this.lastSkyWeather && performance.now() - this.lastSky < 5000) return;
    this.lastSky = performance.now();
    this.lastSkyWeather = e.weather;
    this.send({ t: 'sky', hours: e.hours, weather: e.weather, scale: e.timeScale });
  }

  /** Not host: follow the room's sky (snap on joining, blend the weather after). */
  private followSky(sky: Sky | null | undefined, instant: boolean) {
    const g = this.game;
    g.roomSky = true;
    if (!sky || !WEATHER_KINDS.includes(sky.weather as WeatherKind)) return;
    const e = g.env.state;
    // Only correct the clock when it has drifted (a couple of in-game minutes), so it doesn't stutter.
    let d = Math.abs(e.hours - sky.hours);
    d = Math.min(d, 24 - d);
    if (d > 0.04) e.hours = sky.hours;
    e.timeScale = sky.scale;
    if (e.weather !== sky.weather || instant) g.env.setWeather(sky.weather as WeatherKind, instant);
  }

  /** Hosting, or out of a room: back to your own clock speed and weather settings. */
  private ownSky() {
    if (!this.game.roomSky) return;
    this.game.roomSky = false;
    this.game.applySettings();
  }

  private sendState() {
    const s = this.game.sim.curr;
    const d = this.game.save.data;
    this.lastSent = performance.now();
    this.send({
      t: 'state', p: [s[S.pos], s[S.pos + 1], s[S.pos + 2]], q: [s[S.quat], s[S.quat + 1], s[S.quat + 2], s[S.quat + 3]],
      v: s[S.speed], car: d.current, color: d.owned[d.current].look.color, c: Math.round(performance.now()),
    });
  }

  /** Where a remote car was at time t, with its rotation and speed. */
  private poseAt(sn: Snap[], t: number, outP: THREE.Vector3, outQ: THREE.Quaternion): number {
    const { a, b, f } = pathAt(sn, t, this.pathBuf);
    outP.set(this.pathBuf[0], this.pathBuf[1], this.pathBuf[2]);
    this.qa.set(...sn[a].q);
    this.qb.set(...sn[b].q);
    outQ.copy(this.qa.slerp(this.qb, f));
    return sn[a].v + (sn[b].v - sn[a].v) * f;
  }

  private update(dt: number) {
    const g = this.game;
    // Room badge.
    this.lobbyTimer -= dt;
    if (this.lobbyFlash > 0) this.lobbyFlash -= dt;
    if (this.lobbyTimer <= 0 || (this.lobbyFlash <= 0 && !this.lobbyOpen && !this.lobbyEl.classList.contains('hidden'))) {
      this.lobbyTimer = 0.5;
      this.renderLobby();
    }
    // Hidden during events: the event timer sits in the same spot.
    const showBadge = this.status !== 'offline' && !this.prog.active;
    this.badge.classList.toggle('hidden', !showBadge);
    if (showBadge) {
      const n = this.remotes.size + 1;
      const where = this.code ? `Room ${this.code}` : 'Public room';
      const txt = this.status === 'connecting' ? 'Connecting…'
        : this.mode === 'race'
          ? `Race · ${this.code ?? 'public'} · ${this.racing ? 'race on' : `${[...this.ready].filter((id) => id === this.myConn || this.remotes.has(id)).length}/${n} ready`}`
          : `${where} · ${n} driver${n > 1 ? 's' : ''}${this.isHost && this.code ? ' · host' : ''}`;
      if (this.badge.textContent !== txt) this.badge.textContent = txt;
    }
    // Send our state.
    if (this.status === 'online') {
      this.sendTimer -= dt;
      if (this.sendTimer <= 0) {
        // Carry the remainder so sends stay evenly spaced (a reset would round 20 Hz down to
        // every 4th frame at 60 fps); after a stall, start over rather than catch up.
        this.sendTimer += 1 / SEND_HZ;
        if (this.sendTimer <= 0) this.sendTimer = 1 / SEND_HZ;
        this.sendState();
      }
    }
    if (!this.remotes.size) return;
    // Interpolate remotes a little in the past (more for those on a jittery connection).
    const now = performance.now();
    const ease = followRate(dt);
    const cam = g.camera;
    const w = innerWidth, h = innerHeight;
    const dots = [];
    let k = 0;
    const p = g.car.position;
    for (const r of this.remotes.values()) {
      const sn = r.snaps;
      if (!sn.length) continue;
      const t = now - drawDelay(r);
      r.speed = this.poseAt(sn, t, this.v, this.qa);
      // Ease the drawn car onto the curve (snap across jumps), so leftover timing noise doesn't shake it.
      if (!r.shown || r.shown.p.distanceTo(this.v) > 12) r.shown = { p: this.v.clone(), q: this.qa.clone() };
      else {
        r.shown.p.lerp(this.v, ease);
        r.shown.q.slerp(this.qa, ease);
      }
      this.v.copy(r.shown.p);
      this.qa.copy(r.shown.q);
      r.car.root.position.copy(this.v);
      r.car.root.quaternion.copy(this.qa);
      r.car.root.visible = true;
      r.car.update(dt, r.speed, g.env.lampsOn, g.camera.position);
      // Name tag.
      const sp = this.v.clone().setY(this.v.y + 1.8).project(cam);
      const dist = this.v.distanceTo(p);
      const vis = sp.z < 1 && dist < 250;
      r.label.style.display = vis ? '' : 'none';
      if (vis) r.label.style.transform = `translate(${((sp.x + 1) / 2) * w}px, ${((1 - sp.y) / 2) * h}px) translate(-50%, -100%)`;
      // Physics proxy so you can bump into each other.
      if (!r.simId && dist < 40) r.simId = g.sim.addNpc(0.85, 0.55, 2.0);
      else if (r.simId && dist > 48) {
        g.sim.removeNpc(r.simId);
        r.simId = 0;
      }
      if (r.simId && k < 16) {
        const yaw = Math.atan2(2 * (this.qa.w * this.qa.y + this.qa.x * this.qa.z), 1 - 2 * (this.qa.y ** 2 + this.qa.z ** 2));
        this.poseBuf.set([r.simId, this.v.x, this.v.y - 0.45, this.v.z, yaw], k * 5);
        k++;
      }
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.qa);
      dots.push({ id: r.id, x: this.v.x, z: this.v.z, yaw: Math.atan2(fwd.x, fwd.z), color: r.color, name: r.name, host: r.id === this.hostId });
    }
    if (k) g.sim.setNpcPoses(this.poseBuf, k);
    g.minimap.remotes = dots;
  }
}
