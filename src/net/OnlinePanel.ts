import { normalCode, zoneName, type Net, type LiveRoom, type SessionMode } from './Net';
import { WORLD } from '../world/zones';
import type { Menu } from '../ui/Menu';
import type { Progression } from '../game/Progression';
import { fmt } from '../game/Progression';
import { EVENT_LABELS } from '../game/events';
import { h, rupees } from '../ui/dom';

/** Which tab the Online screen shows (kept while it re-renders). */
let tab: 'session' | 'boards' = 'session';
/** The mode picked for a new session (kept while the screen re-renders). */
let pickMode: SessionMode = 'free';

const MODES: { id: SessionMode; name: string; text: string }[] = [
  { id: 'free', name: 'Free roam', text: 'Drive the city together. Chat, explore, and start a race whenever you like.' },
  { id: 'race', name: 'Race', text: 'A race lobby: the host picks the track, everyone readies up, races run back to back for points.' },
];

/** Copies text; says so on the button for a moment. */
function copyButton(label: string, text: () => string, primary = false) {
  const b = h(`button.ol-btn${primary ? '.primary' : '.ghost'}`, {}, label) as HTMLButtonElement;
  b.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text());
      b.textContent = 'Copied ✓';
    } catch {
      // No clipboard (plain http on a phone): show it for a manual copy instead.
      prompt('Copy this:', text());
    }
    setTimeout(() => (b.textContent = label), 1500);
  };
  return b;
}

/** Keys typed in a field shouldn't drive the car or close the menu. */
const keep = <T extends HTMLElement>(el: T) => {
  el.addEventListener('keydown', (e) => e.stopPropagation());
  el.addEventListener('keyup', (e) => e.stopPropagation());
  return el;
};

/** Five boxes for a room code: type, paste or backspace across them. */
function codeBoxes(initial: string, onEnter: () => void, onChange: (v: string) => void = () => {}) {
  const wrap = h('div.ol-code-in', { role: 'group', ariaLabel: 'Room code' });
  const boxes = Array.from({ length: 5 }, (_, i) =>
    h('input.ol-box', { autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, ariaLabel: `Code letter ${i + 1}`, value: initial[i] ?? '' }) as HTMLInputElement);
  const fill = (text: string, from: number) => {
    // A pasted invite link: take the code out of it.
    const link = /[?&#](?:room|code|join)=([A-Za-z0-9]{5})/.exec(text);
    const c = normalCode(link ? link[1] : text);
    for (let k = 0; k < c.length && from + k < 5; k++) boxes[from + k].value = c[k];
    boxes[Math.min(4, from + c.length)].focus();
    onChange(boxes.map((b) => b.value).join(''));
  };
  boxes.forEach((b, i) => {
    b.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') onEnter();
      else if (e.key === 'Backspace' && !b.value && i > 0) {
        boxes[i - 1].value = '';
        boxes[i - 1].focus();
        e.preventDefault();
      } else if (e.key === 'ArrowLeft' && i > 0) boxes[i - 1].focus();
      else if (e.key === 'ArrowRight' && i < 4) boxes[i + 1].focus();
    });
    b.addEventListener('keyup', (e) => e.stopPropagation());
    b.addEventListener('input', () => {
      const v = normalCode(b.value);
      if (v.length > 1) return fill(v, i);
      b.value = v;
      if (v && i < 4) boxes[i + 1].focus();
      onChange(boxes.map((x) => x.value).join(''));
    });
    b.addEventListener('paste', (e) => {
      e.preventDefault();
      fill(e.clipboardData?.getData('text') ?? '', i);
    });
    b.addEventListener('focus', () => b.select());
  });
  wrap.append(...boxes);
  return {
    el: wrap,
    value: () => boxes.map((b) => b.value).join(''),
    focus: () => (boxes.find((b) => !b.value) ?? boxes[4]).focus(),
  };
}

/** Signal bars for the round trip to the server. */
function pingBars(ms: number) {
  const level = !ms ? 0 : ms < 80 ? 4 : ms < 150 ? 3 : ms < 250 ? 2 : 1;
  return h('span.ol-ping', { title: ms ? `${ms} ms to the server` : 'Measuring…' },
    ...[1, 2, 3, 4].map((n) => h(`i${n <= level ? '.on' : ''}`)), h('em', {}, ms ? `${ms} ms` : ''));
}

/** Sets a row's driver colour (--c). */
const tint = (el: HTMLElement, c: string) => (el.style.setProperty('--c', c), el);

const fmtDist = (m: number) => (m < 0 ? '–' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

/**
 * The Online screen, laid out like a game lobby.
 * - Not in a room: a join card (driver name, a five-box room code, Join; or create a private
 *   session, or quick play) beside "Live now": the public sessions going on, with their drivers.
 * - In a room: the session card (code, invite link), every driver with their colour, car, what
 *   they're doing and how far away (go to them; the host can remove), chat and a room race.
 * - Leaderboards on their own tab.
 */
export function onlinePanel(net: Net, menu: Menu, prog: Progression) {
  const panel = h('div.ui-panel.lg.online', { role: 'dialog', ariaLabel: 'Online' });
  const body = h('div.ol-body', {}, h('div.ol-wait', {}, 'Connecting to Carwala Online…'));
  const rerender = () => menu.screen === 'online' && menu.show('online');

  // Header: title, you, wallet, connection.
  const me = net.account;
  // Same shell as every other menu screen: title, subtitle, the driver's chip, close.
  const head = h('header.ui-head.ol-head', {},
    h('h2.ui-title', {}, 'Online'),
    h('span.ui-sub', {}, net.status === 'online' ? 'Rooms, quick play, friends' : 'Rooms, quick play, leaderboards'),
    me
      ? h('div.ol-me', {},
          h('span.ol-avatar', {}, me.name.charAt(0).toUpperCase()),
          h('div', {}, h('b', {}, me.name), h('small', {}, rupees(net.coins), ' online wallet')),
          ...(net.status === 'online' ? [pingBars(net.ping)] : []),
          h('button.ol-btn.ghost.small', { title: 'Forget this profile on this device', onclick: () => { net.signOut(); rerender(); } }, 'Sign out'))
      : h('div.ol-me', {}, h('small', {}, 'Not signed in')),
    h('button.ui-close', { onclick: () => menu.goHome(), title: 'Back (Esc)', ariaLabel: 'Back', html: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' }),
  );
  const tabs = h('div.ol-tabs', {}, h('div.ui-seg', { role: 'tablist' },
    ...(['session', 'boards'] as const).map((t) => h(`button${tab === t ? '.on' : ''}`, { role: 'tab', ariaSelected: String(tab === t), onclick: () => { tab = t; rerender(); } },
      t === 'session' ? (net.status === 'online' ? 'Session' : 'Play') : 'Leaderboards'))));
  // No footer Back: the header's close button, Esc or B goes back, as on every other screen.
  panel.append(head, tabs, body);

  const fill = (up: boolean) => {
    if (!up) {
      body.replaceChildren(h('div.ol-card', {},
        h('h3', {}, 'Server offline'),
        h('p', {}, 'Carwala Online is not reachable. Single player works without it.'),
        ...(import.meta.env.DEV ? [h('p.hint', { html: 'Run it locally with <code>npm run server</code>, then come back here.' })] : [])));
      return;
    }
    if (net.account) void net.refresh().catch(() => {});
    if (tab === 'boards') body.replaceChildren(boards(net, prog));
    else if (net.status === 'online') body.replaceChildren(inRoom(net, menu, prog, rerender));
    else if (net.status === 'connecting') body.replaceChildren(h('div.ol-wait', {}, 'Joining…'));
    else body.replaceChildren(lobby(net, menu));
  };
  // Draw straight away when the server answered a moment ago (re-renders keep their scroll position).
  if (net.recentlyUp) fill(true);
  else void net.serverUp().then(fill);
  return panel;
}

/**
 * Not in a room. Three choices side by side, each one click from playing:
 * - Quick play: straight into the public session on this map.
 * - Play with friends: makes a private room and drops you in with its code to share.
 * - Join a friend: five boxes for their code; it joins as soon as the fifth character lands
 *   (typed or pasted, a whole invite link works too).
 * Your driver name and the mode (free roam or race) sit in one strip above, set once. Below,
 * the public sessions going on right now, each one click to join.
 */
function lobby(net: Net, menu: Menu) {
  const err = h('div.ol-err', { role: 'alert' }, net.lastError);
  const zone = WORLD.name;
  const name = keep(h('input.ol-input.ol-name-in', {
    placeholder: 'Your driver name', maxLength: 20, ariaLabel: 'Driver name',
    value: net.account?.name ?? menu.gameSettings.playerName ?? '',
  }) as HTMLInputElement);
  /** Makes sure you have a profile under the typed name, then runs `go`. */
  const withName = async (go: () => Promise<unknown> | unknown) => {
    const n = name.value.trim();
    if (n.length < 2) {
      err.textContent = 'Pick a driver name first: 2–20 letters or digits.';
      name.focus();
      return;
    }
    root.classList.add('busy');
    try {
      await net.ensureName(n);
      menu.gameSettings.playerName = n;
      err.textContent = '';
      await go();
    } catch (e) {
      err.textContent = (e as Error).message;
    } finally {
      root.classList.remove('busy');
    }
  };

  // Mode: one switch for Quick play and Play with friends.
  const modeBar = h('div.ol-seg', { role: 'radiogroup', ariaLabel: 'Mode' });
  const quickSub = h('small');
  const friendsSub = h('small');
  const quickCount = h('span.ol-live-n');
  const paintModes = () => {
    modeBar.replaceChildren(...MODES.map((m) => h(`button${pickMode === m.id ? '.on' : ''}`, {
      role: 'radio', ariaChecked: String(pickMode === m.id), title: m.text,
      onclick: () => { pickMode = m.id; paintModes(); },
    }, m.name)));
    const what = pickMode === 'race' ? 'race lobby' : 'free roam';
    quickSub.textContent = `The public ${what} on ${zone}. Strangers welcome.`;
    friendsSub.textContent = pickMode === 'race'
      ? 'A private race lobby. You pick the tracks; send friends the code.'
      : 'A private room just for your crew. Send them the code.';
  };
  paintModes();

  // Join a friend: the code boxes join by themselves once all five are filled.
  const invited = net.invite && !net.invite.startsWith('zone:') ? net.invite : null;
  const join = (c: string) => withName(async () => {
    net.typedCode = c;
    if (c.length !== 5) {
      err.textContent = 'A room code is 5 letters and digits.';
      code.focus();
      return;
    }
    err.textContent = `Looking for room ${c}…`;
    if (await net.joinCode(c)) menu.show(null);
    else err.textContent = net.lastError;
  });
  let lastTried = '';
  const code = codeBoxes(invited ?? net.typedCode, () => void join(code.value()), (v) => {
    if (v.length === 5 && v !== lastTried) {
      lastTried = v;
      void join(v);
    }
  });
  name.addEventListener('keydown', (e) => e.key === 'Enter' && code.focus());

  let recent: string | null = null;
  try {
    const last = JSON.parse(localStorage.getItem('carwala.lastRoom') ?? 'null') as { code: string; at: number } | null;
    if (last && Date.now() - last.at < 10 * 60 * 1000) recent = last.code;
  } catch { /* ignore */ }

  const quick = h('button.ol-pick.quick', {
    onclick: () => withName(() => { net.quickPlay(pickMode); menu.show(pickMode === 'race' ? 'online' : null); }),
  }, h('span.ol-pick-k', {}, 'Fastest'), h('b', {}, 'Quick play'), quickSub, h('span.ol-pick-go', {}, 'Drive in', quickCount));
  const friends = h('button.ol-pick.friends', {
    onclick: () => withName(async () => { await net.createRoom(pickMode); menu.show('online'); }),
  }, h('span.ol-pick-k', {}, 'Private'), h('b', {}, 'Play with friends'), friendsSub, h('span.ol-pick-go', {}, 'Create room'));
  const joinTile = h(`div.ol-pick.join${invited ? '.invited' : ''}`, {},
    h('span.ol-pick-k', {}, invited ? 'You’re invited' : 'Have a code?'),
    h('b', {}, invited ? `Join room ${invited}` : 'Join a friend'),
    code.el,
    h('div.ol-row', {},
      h('button.ol-btn.primary', { onclick: () => void join(code.value()) }, 'Join'),
      ...(recent && recent !== invited ? [h('button.ol-btn.ghost', { title: 'The room you were in a few minutes ago', onclick: () => void join(recent!) }, `Rejoin ${recent}`)] : [])),
    h('small', {}, 'Paste a code or an invite link.'));

  const who = h('div.ol-who', {},
    h('label.ol-who-name', {}, h('span', {}, 'Driving as'), name),
    h('div.ol-who-mode', {}, h('span', {}, 'Mode'), modeBar));

  // Live now: refreshed every few seconds while this screen is open.
  const liveList = h('div.ol-live-list', {}, h('div.ol-wait', {}, 'Looking for sessions…'));
  const liveCount = h('small');
  const renderLive = (rooms: LiveRoom[], online: number, priv: number) => {
    liveCount.textContent = `${online} driver${online === 1 ? '' : 's'} online${priv ? ` · ${priv} in private rooms` : ''}`;
    const here = rooms.find((r) => r.zone === WORLD.id && r.mode === pickMode);
    quickCount.textContent = here ? ` · ${here.players} here` : '';
    if (!rooms.length) {
      liveList.replaceChildren(h('div.ol-empty', {}, 'No public sessions right now. Quick play starts one, and the next driver lands in it.'));
      return;
    }
    liveList.replaceChildren(...rooms.map((r) => h('div.ol-live', {},
      h('div.ol-live-txt', {},
        h('b', {}, zoneName(r.zone), h(`span.ol-tag.mode.${r.mode}`, {}, r.mode === 'race' ? 'Race' : 'Free roam'), r.racing ? h('span.ol-tag', {}, 'Racing') : null),
        h('small', {}, r.names.slice(0, 5).join(', ') + (r.names.length > 5 ? ` +${r.names.length - 5}` : ''))),
      h('span.ol-meter', { title: `${r.players} of 16 drivers` }, h('i', { style: { width: `${(r.players / 16) * 100}%` } }), h('em', {}, `${r.players}/16`)),
      h('button.ol-btn.small', { disabled: r.full, onclick: () => withName(async () => { await net.joinPublic(r.zone, r.mode); menu.show(r.mode === 'race' ? 'online' : null); }) }, r.full ? 'Full' : r.zone === WORLD.id ? 'Join' : 'Travel & join'))));
  };
  let started = false;
  const poll = async () => {
    if (started && !liveList.isConnected) return;
    started = true;
    try {
      const l = await net.live();
      renderLive(l.rooms, l.online, l.privateRooms);
    } catch {
      liveList.replaceChildren(h('div.ol-empty', {}, 'Couldn’t load the live sessions. They’ll show up on the next refresh.'));
    }
    setTimeout(() => liveList.isConnected && void poll(), 5000);
  };
  void poll();
  const live = h('div.ol-card.live', {}, h('h3', {}, 'Live now', liveCount), liveList);

  const picks = h('div.ol-picks', {}, ...(invited ? [joinTile, quick, friends] : [quick, friends, joinTile]));
  const root = h('div.ol-lobby', {}, who, err, picks, live);
  setTimeout(() => (name.value.trim().length < 2 ? name.focus() : invited ? code.focus() : undefined), 50);
  return root;
}

/** In a room: session card, the drivers, chat and a room race. */
function inRoom(net: Net, menu: Menu, prog: Progression, rerender: () => void) {
  const rows = net.players();
  const alone = rows.length < 2;
  const session = h(`div.ol-card.session${net.code && alone ? '.share' : ''}`, {},
    h('h3', {}, net.code ? 'Your room' : `Public ${net.mode === 'race' ? 'race lobby' : 'session'}`,
      h('small', {}, `${net.mode === 'race' ? 'Race' : 'Free roam'} · ${zoneName(net.zone)}`)),
    net.code
      ? h('div.ol-code', { ariaLabel: `Room code ${net.code}` }, ...net.code.split('').map((c) => h('span', {}, c)))
      : h('div.ol-public', {}, zoneName(net.zone)),
    ...(net.code ? [
      h('div.ol-row', {}, copyButton('Copy invite link', () => net.inviteLink(), true), copyButton('Copy code', () => net.code ?? '')),
      ...(alone ? [h('p.ol-share-tip', {}, 'Send the link to your friends: it opens Carwala straight into this room. Or they press Online and type the code.')] : []),
    ] : []),
    h('p.hint', {}, net.isHost ? 'You’re the host: you set the time of day and weather, and can remove drivers.' : 'Time of day and weather follow the host.'),
  );

  const table = h('div.ol-roster', { role: 'table' },
    h('div.ol-rhead', { role: 'row' }, h('span', {}, '#'), h('span', {}, 'Driver'), h('span', {}, 'Car'), h('span', {}, 'Doing'), h('span', {}, 'Away'), h('span')),
    ...rows.map((r, i) => tint(h(`div.ol-r${r.me ? '.me' : ''}`, { role: 'row' },
      h('span.ol-n', {}, String(i + 1)),
      h('span.ol-name', {}, h('i', {}, r.name.charAt(0).toUpperCase()), h('b', {}, r.name),
        ...(r.host ? [h('em.ol-host', {}, 'Host')] : []), ...(r.me ? [h('em.ol-you', {}, 'You')] : [])),
      h('span.ol-car', {}, r.car),
      h('span.ol-doing', {}, r.status),
      h('span.ol-away', {}, r.me ? '' : fmtDist(r.dist)),
      h('span.ol-acts', {},
        ...(r.me ? [] : [h('button.ol-btn.small', { onclick: async () => { menu.show(null); if (!(await net.goTo(r.id))) net.game.hud.toast(`${r.name} hasn't started driving yet`); } }, 'Go to')]),
        ...(!r.me && net.isHost && net.code ? [h('button.ol-btn.small.danger', { onclick: () => net.kick(r.id) }, 'Remove')] : []))), r.color)));
  const players = h('div.ol-card.players', {},
    h('h3', {}, 'Players ', h('small', {}, `${rows.length}/16`)),
    table,
    ...(rows.length < 2 ? [h('p.hint', {}, net.code ? 'Nobody else yet. They’ll appear here as they join.' : 'Nobody else here yet.')] : []),
    h('p.hint', {}, 'While driving: L shows this list, Y opens chat.'));

  // Chat: the room's recent lines, and a line to type in.
  const log = h('div.ol-chat-log');
  const fillLog = () => {
    log.replaceChildren(...(net.chat.length
      ? net.chat.map((c) => h(`div${c.from ? '' : '.sys'}`, {}, ...(c.from ? [h('b', {}, `${c.from}: `)] : []), c.text))
      : [h('div.sys', {}, 'No messages yet.')]));
    log.scrollTop = log.scrollHeight;
  };
  fillLog();
  net.onChat = () => (log.isConnected ? fillLog() : (net.onChat = () => {}));
  const say = keep(h('input.ol-input', { placeholder: 'Say something…', maxLength: 140 }) as HTMLInputElement);
  const send = () => {
    if (say.value.trim()) net.say(say.value.trim());
    say.value = '';
  };
  say.addEventListener('keydown', (e) => e.key === 'Enter' && send());
  const evSel = keep(h('select.ol-input', {}, ...prog.list().map((e) => h('option', { value: e.id }, `${e.name} (${EVENT_LABELS[e.kind]})`))) as HTMLSelectElement);
  const side = h('div.ol-card.chat', {},
    h('h3', {}, 'Chat'),
    log,
    h('div.ol-row', {}, say, h('button.ol-btn', { onclick: send }, 'Send')),
    ...(net.mode === 'free' ? [
      h('h3', {}, 'Race the room'),
      h('div.ol-row', {}, evSel, h('button.ol-btn.primary', { onclick: () => { const e = prog.events.find((x) => x.id === evSel.value); if (e) { net.proposeRace(e); menu.show(null); } } }, 'Start')),
      h('p.hint', {}, 'Everyone lines up on a starting grid and the countdown runs together.'),
    ] : []),
    h('button.ol-btn.danger', { onclick: () => { net.disconnect(); rerender(); } }, 'Leave session'));

  const right = net.mode === 'race' ? h('div.ol-col', {}, raceLobby(net, menu, prog), side) : side;
  return h('div.ol-grid.room', {}, h('div.ol-col', {}, session, players), right);
}

/** Race sessions: the next track, ready up, and how the session stands. */
function raceLobby(net: Net, menu: Menu, prog: Progression) {
  const ev = (id: string) => prog.events.find((e) => e.id === id);
  const n = net.players().length;
  const readyN = net.players().filter((p) => net.ready.has(p.id)).length;
  const card = h('div.ol-card.race', {}, h('h3', {}, 'Race lobby ', h('small', {}, `Race ${net.round + 1}`)));

  if (net.racing) {
    const e = ev(net.racing.event);
    const inIt = net.racing.entrants.includes(net.myConn);
    const left = net.closesAt ? Math.max(0, Math.round((net.closesAt - performance.now()) / 1000)) : 0;
    card.append(
      h('div.ol-raceon', {}, h('small', {}, 'Race on'), h('b', {}, e?.name ?? net.racing.event)),
      h('p.hint', {}, inIt
        ? (left ? `The first driver is home: ${left} s left to finish.` : 'You’re in this one. Back to the track!')
        : 'You joined mid-race: you’re in the next one. Drive around or watch the chat for results.'),
      ...(inIt ? [h('button.ol-btn.primary', { onclick: () => menu.show(null) }, 'Back to the race')] : []),
    );
  } else {
    const e = ev(net.track);
    const pick = net.isHost
      ? keep(h('select.ol-input', { ariaLabel: 'Next track', onchange: (x: Event) => net.setTrack((x.target as HTMLSelectElement).value) },
          ...prog.list().map((o) => h('option', { value: o.id, selected: o.id === net.track }, `${o.name} (${EVENT_LABELS[o.kind]})`))) as HTMLSelectElement)
      : h('div.ol-track', {}, e ? h('b', {}, e.name) : h('b', {}, 'The host is picking a track…'), e ? h('small', {}, EVENT_LABELS[e.kind]) : null);
    const ready = net.isReady;
    card.append(
      h('label.ol-label', {}, net.isHost ? 'Next track (you pick)' : 'Next track'),
      pick,
      h('div.ol-readybar', {},
        h('span.ol-meter', { title: `${readyN} of ${n} ready` }, h('i', { style: { width: `${n ? (readyN / n) * 100 : 0}%` } }), h('em', {}, `${readyN}/${n} ready`))),
      h(`button.ol-btn.big.ready${ready ? '.on' : '.primary'}`, { disabled: !net.track, onclick: () => net.setReady(!ready) }, ready ? 'Ready ✓  (tap to cancel)' : 'Ready up'),
      ...(net.isHost ? [h('button.ol-btn.ghost', { disabled: !net.track, onclick: () => { net.startNow(); } }, 'Start now (host)')] : []),
      h('p.hint', {}, 'The race starts as soon as everyone is ready. Places score 10, 8, 6, 5, 4, 3, 2, 1 points; after the first finish the rest have 45 seconds.'),
    );
  }

  const res = net.lastResults;
  if (res) {
    const re = ev(res.event);
    card.append(h('label.ol-label', {}, `Last race · ${re?.name ?? res.event}`),
      h('div.ol-results', {},
        ...res.list.map((r, i) => h(`div${r.name === net.account?.name ? '.me' : ''}`, {}, h('i', {}, String(i + 1)), h('b', {}, r.name), h('em', {}, fmt(r.time)))),
        ...res.dnf.map((name) => h(`div.dnf${name === net.account?.name ? '.me' : ''}`, {}, h('i', {}, '–'), h('b', {}, name), h('em', {}, 'DNF')))));
  }
  if (net.standings.length) {
    card.append(h('label.ol-label', {}, 'Session standings'),
      h('div.ol-results.points', {},
        ...net.standings.map((r, i) => h(`div${r.name === net.account?.name ? '.me' : ''}`, {}, h('i', {}, String(i + 1)), h('b', {}, r.name), h('em', {}, `${r.points} pts`)))));
  }
  return card;
}

/** Leaderboards tab. */
function boards(net: Net, prog: Progression) {
  const list = h('div.ol-board');
  const show = async (id: string) => {
    list.replaceChildren(h('div.ol-wait', {}, 'Loading…'));
    try {
      const rows = await net.board(id);
      list.replaceChildren(rows.length
        ? h('div.ol-roster', {}, ...rows.map((r, i) => h(`div.ol-r${r.name === net.account?.name ? '.me' : ''}`, {},
            h('span.ol-n', {}, String(i + 1)), h('span.ol-name', {}, h('b', {}, r.name)), h('span.ol-car', {}, r.car), h('span.ol-away.mono', {}, fmt(r.time)))))
        : h('div.ol-empty', {}, 'No times yet. Be the first.'));
    } catch {
      list.replaceChildren(h('div.ol-empty', {}, 'Could not load the leaderboard.'));
    }
  };
  const sel = keep(h('select.ol-input', { onchange: (e: Event) => void show((e.target as HTMLSelectElement).value) }, ...prog.events.map((e) => h('option', { value: e.id }, e.name))) as HTMLSelectElement);
  queueMicrotask(() => void show(sel.value));
  return h('div.ol-card', {}, h('h3', {}, 'Leaderboards'), sel, list,
    h('p.hint', {}, 'Finish an event while signed in to post your time. Times come with a replay that the server checks; the fastest replay becomes the ghost everyone races.'));
}
