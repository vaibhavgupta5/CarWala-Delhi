//! Carwala multiplayer server.
//!
//! HTTP API: accounts (name + bearer token, no email), the server-side coin
//! ledger, leaderboards and ghost replays. WebSocket `/ws`: free-roam rooms
//! with 15 Hz state relay and synchronised online races. Every claim from a
//! client goes through `validate` first.
//!
//! Rooms: private rooms have a 5-character code (`POST /api/rooms/new`, then
//! `/ws?code=K7MPQ`) and belong to one map (zone); the first player in is the
//! host, who can kick, and hosting passes on when they leave. An empty private
//! room is kept for ten minutes so a reload doesn't lose it. Quick play
//! (`/ws?zone=starter`) puts you in the public room of that map. The host also
//! sets the room's time of day and weather (`sky`), which everyone else follows.
//!
//! Every room has a mode: free roam (race whenever someone starts one), or a race
//! session (`mode=race` on rooms/new or quick play): the host picks the track
//! (`track`), everyone readies up (`ready`) and the race starts when all are ready
//! (or the host starts it early). Places earn points (10, 8, 6, 5, 4, 3, 2, 1);
//! the others get 45 s after the first finish before they're out (DNF).
//!
//! Run: `cargo run --release -p carwala-server` (listens on :8787, data in
//! ./server-data/). Vite proxies /api and /ws to it in development.

mod store;
mod validate;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use store::{Ghost, Store, clean_name};
use tokio::sync::{Mutex, mpsc};

const MAX_ROOM: usize = 16;
/// How often rooms get everyone's latest state. Faster than clients send (20 Hz), so a new state
/// is never held back long; repeats are skipped client-side by their send time.
const TICK_HZ: u64 = 30;
const RACE_COUNTDOWN_MS: u64 = 6000;
const RESULT_COOLDOWN: Duration = Duration::from_secs(8);
/// An empty private room stays joinable this long.
const EMPTY_ROOM_TTL: Duration = Duration::from_secs(10 * 60);
/// Room codes: no 0/O, 1/I/L or 5/S to misread.
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRTUVWXYZ2346789";
const CODE_LEN: usize = 5;

struct Player {
    /// Account id, for moderation and future per-account limits.
    #[allow(dead_code)]
    account: u64,
    name: String,
    car: String,
    color: u32,
    tx: mpsc::UnboundedSender<Message>,
    pos: [f32; 3],
    quat: [f32; 4],
    speed: f32,
    last: Instant,
    strikes: u32,
    has_pos: bool,
    /// Their clock when they sent `pos` (ms, their own epoch).
    stamp: f64,
    /// What they're doing: "drive", "menu" or "event" (with the event's name).
    status: &'static str,
    event: String,
}

const STATUSES: [&str; 3] = ["drive", "menu", "event"];

struct Race {
    event: String,
    start_at: u64,
    /// Who lined up: connection id and name (a name stays for the results if they leave).
    entrants: Vec<(u64, String)>,
    results: Vec<(String, f64)>,
    /// The first finish starts the clock for everyone else.
    first_finish_at: Option<Instant>,
}

/// After the first driver finishes, the others have this long before they're marked DNF.
const FINISH_WINDOW: Duration = Duration::from_secs(45);
/// A race nobody finishes is called off after this long.
const RACE_MAX_MS: u64 = 15 * 60 * 1000;
/// Session points by finishing place (race sessions).
const POINTS: [u32; 8] = [10, 8, 6, 5, 4, 3, 2, 1];

/// Free roam: drive around together and race when someone starts one.
/// Race: a race lobby where the host picks the track, everyone readies up, and races
/// run back to back with points.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Mode {
    Free,
    Race,
}

impl Mode {
    fn parse(s: Option<&str>) -> Mode {
        if s == Some("race") { Mode::Race } else { Mode::Free }
    }
    fn name(self) -> &'static str {
        match self {
            Mode::Free => "free",
            Mode::Race => "race",
        }
    }
}

struct Room {
    players: HashMap<u64, Player>,
    race: Option<Race>,
    /// Which map the room drives on (`starter`, `central`, ...).
    zone: String,
    /// Private rooms have a code (also their key); public rooms don't.
    code: Option<String>,
    /// Connection id of the host (0 = nobody yet).
    host: u64,
    /// When the last player left (private rooms wait EMPTY_ROOM_TTL for them).
    empty_since: Option<Instant>,
    /// The host's time of day, clock speed and weather, as last sent.
    sky: Option<Sky>,
    mode: Mode,
    /// Race sessions: the event the host picked for the next race.
    track: Option<String>,
    /// Race sessions: who's ready for the next race (it starts when everyone is).
    ready: HashSet<u64>,
    /// Race sessions: points so far, by driver name.
    points: HashMap<String, u32>,
    /// How many races this session has finished.
    round: u32,
    /// The last race's results message (for people who join after it).
    last_results: Option<serde_json::Value>,
}

#[derive(Clone, Copy, Serialize)]
struct Sky {
    hours: f32,
    weather: &'static str,
    scale: f32,
}

const WEATHERS: [&str; 5] = ["clear", "haze", "dust", "rain", "fog"];

/// A sky from a client, if it makes sense.
fn clean_sky(hours: f32, weather: &str, scale: f32) -> Option<Sky> {
    let weather = *WEATHERS.iter().find(|w| **w == weather)?;
    (hours.is_finite() && (0.0..24.0).contains(&hours) && scale.is_finite() && (0.0..=120.0).contains(&scale)).then_some(Sky { hours, weather, scale })
}

impl Room {
    fn new(zone: &str, code: Option<String>, mode: Mode) -> Room {
        Room {
            players: HashMap::new(), race: None, zone: zone.into(), code, host: 0, empty_since: Some(Instant::now()), sky: None,
            mode, track: None, ready: HashSet::new(), points: HashMap::new(), round: 0, last_results: None,
        }
    }

    /// Lines everyone in the room up for `event`; returns the message that starts it.
    fn start_race(&mut self, event: &str, by: &str) -> serde_json::Value {
        let start_at = now_ms() + RACE_COUNTDOWN_MS;
        let event: String = event.chars().filter(|c| !c.is_control()).take(40).collect();
        let entrants: Vec<(u64, String)> = self.players.iter().map(|(id, p)| (*id, p.name.clone())).collect();
        let ids: Vec<u64> = entrants.iter().map(|e| e.0).collect();
        self.race = Some(Race { event: event.clone(), start_at, entrants, results: vec![], first_finish_at: None });
        self.ready.clear();
        json!({ "t": "race", "event": event, "startAt": start_at, "now": now_ms(), "by": by, "entrants": ids })
    }

    /// Race sessions: starts the next race once everyone in the room is ready.
    fn maybe_autostart(&mut self) -> Option<serde_json::Value> {
        if self.mode != Mode::Race || self.race.is_some() || self.players.is_empty() {
            return None;
        }
        let track = self.track.clone()?;
        if !self.players.keys().all(|id| self.ready.contains(id)) {
            return None;
        }
        // No starter's name: everyone readied up.
        Some(self.start_race(&track, ""))
    }

    /// Every entrant still in the room has finished.
    fn race_done(&self) -> bool {
        self.race.as_ref().is_some_and(|race| {
            race.entrants.iter().filter(|(id, _)| self.players.contains_key(id)).all(|(_, n)| race.results.iter().any(|(r, _)| r == n))
        })
    }

    /// Ends the race: points by place in race sessions, nothing for those who didn't finish.
    fn close_race(&mut self) -> Option<serde_json::Value> {
        let race = self.race.take()?;
        let dnf: Vec<&String> = race.entrants.iter().map(|(_, n)| n).filter(|n| !race.results.iter().any(|(r, _)| r == *n)).collect();
        if self.mode == Mode::Race {
            for (i, (n, _)) in race.results.iter().enumerate() {
                *self.points.entry(n.clone()).or_default() += POINTS.get(i).copied().unwrap_or(0);
            }
            for n in &dnf {
                self.points.entry((*n).clone()).or_default();
            }
            self.ready.clear();
        }
        self.round += 1;
        let list: Vec<_> = race.results.iter().map(|(n, t)| json!({ "name": n, "time": t })).collect();
        let v = json!({
            "t": "results", "event": race.event, "list": list, "dnf": dnf, "done": true,
            "standings": self.standings(), "round": self.round, "mode": self.mode.name(),
        });
        self.last_results = Some(v.clone());
        Some(v)
    }

    /// Race-session points, most first.
    fn standings(&self) -> Vec<serde_json::Value> {
        let mut s: Vec<(&String, &u32)> = self.points.iter().collect();
        s.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0)));
        s.into_iter().map(|(n, p)| json!({ "name": n, "points": p })).collect()
    }

    /// Someone left or was removed: the race may be over now, or everyone left may be ready.
    fn after_leave(&mut self, conn: u64) -> Vec<serde_json::Value> {
        self.ready.remove(&conn);
        let mut out = vec![];
        if self.race.is_some() && self.race_done() {
            out.extend(self.close_race());
        }
        out.extend(self.maybe_autostart());
        out
    }

    fn send_all(&self, v: &serde_json::Value) {
        let text = v.to_string();
        for p in self.players.values() {
            let _ = p.tx.send(Message::Text(text.clone().into()));
        }
    }
}

/// A zone id from a client: lowercase letters and digits, short.
fn clean_zone(z: &str) -> Option<String> {
    let z = z.trim().to_ascii_lowercase();
    (!z.is_empty() && z.len() <= 16 && z.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())).then_some(z)
}

/// A room code as typed: upper case, letters and digits only.
fn clean_code(c: &str) -> Option<String> {
    let c: String = c.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect();
    (c.len() == CODE_LEN).then_some(c)
}

fn new_code(rooms: &HashMap<String, Room>) -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    loop {
        let c: String = (0..CODE_LEN).map(|_| CODE_ALPHABET[rng.gen_range(0..CODE_ALPHABET.len())] as char).collect();
        if !rooms.contains_key(&c) {
            return c;
        }
    }
}

struct App {
    store: Mutex<Store>,
    rooms: Mutex<HashMap<String, Room>>,
    next_conn: AtomicU64,
    last_result: Mutex<HashMap<u64, Instant>>,
}

type Shared = Arc<App>;

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn err(code: StatusCode, msg: &str) -> Response {
    (code, Json(json!({ "error": msg }))).into_response()
}

fn bearer(h: &HeaderMap) -> Option<String> {
    h.get("authorization")?.to_str().ok()?.strip_prefix("Bearer ").map(str::to_string)
}

/// Ctrl-C, or the SIGTERM that hosts and containers send to stop a program.
async fn stop_signal() {
    #[cfg(unix)]
    if let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
        return;
    }
    let _ = tokio::signal::ctrl_c().await;
}

#[tokio::main]
async fn main() {
    let path = std::env::var("CARWALA_DATA").unwrap_or_else(|_| "server-data/db.json".into());
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8787);
    let app: Shared = Arc::new(App {
        store: Mutex::new(Store::load(path.into()).await),
        rooms: Mutex::new(HashMap::new()),
        next_conn: AtomicU64::new(1),
        last_result: Mutex::new(HashMap::new()),
    });

    // Persist every few seconds when dirty.
    {
        let app = app.clone();
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_secs(5));
            loop {
                iv.tick().await;
                app.store.lock().await.save().await;
            }
        });
    }
    // Relay positions to every room at a fixed rate.
    {
        let app = app.clone();
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_millis(1000 / TICK_HZ));
            loop {
                iv.tick().await;
                tick(&app).await;
            }
        });
    }

    let router = Router::new()
        .route("/api/health", get(|| async { Json(json!({ "ok": true, "time": now_ms() })) }))
        .route("/api/register", post(register))
        .route("/api/me", get(me))
        .route("/api/rename", post(rename))
        .route("/api/board/{event}", get(board))
        .route("/api/ghost/{event}", get(ghost))
        .route("/api/result", post(result))
        .route("/api/rooms", get(rooms))
        .route("/api/rooms/new", post(new_room))
        .route("/api/rooms/{code}", get(room_info))
        .route("/ws", get(ws))
        // The page may be on another address (a static host). `*` doesn't cover Authorization in the
        // CORS standard, so the headers the game sends are named.
        .layer(
            tower_http::cors::CorsLayer::permissive()
                .allow_headers([axum::http::header::AUTHORIZATION, axum::http::header::CONTENT_TYPE])
                .max_age(Duration::from_secs(3600)),
        )
        .with_state(app.clone());

    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await.expect("bind");
    println!("carwala-server listening on :{port}");
    let shutdown = {
        let app = app.clone();
        async move {
            stop_signal().await;
            let mut s = app.store.lock().await;
            s.dirty = true;
            s.save().await;
            println!("saved, bye");
        }
    };
    axum::serve(listener, router).with_graceful_shutdown(shutdown).await.expect("serve");
}

#[derive(Deserialize)]
struct RegisterReq {
    name: String,
}

async fn register(State(app): State<Shared>, Json(req): Json<RegisterReq>) -> Response {
    let Some(name) = clean_name(&req.name) else { return err(StatusCode::BAD_REQUEST, "name must be 2–20 letters or digits") };
    let mut s = app.store.lock().await;
    let (acc, token) = s.register(name);
    Json(json!({ "id": acc.id, "name": acc.name, "token": token, "coins": s.accounts[&acc.id].coins })).into_response()
}

async fn me(State(app): State<Shared>, h: HeaderMap) -> Response {
    let s = app.store.lock().await;
    match bearer(&h).and_then(|t| s.auth(&t).cloned()) {
        Some(a) => Json(json!({ "id": a.id, "name": a.name, "coins": a.coins })).into_response(),
        None => err(StatusCode::UNAUTHORIZED, "unknown token"),
    }
}

/// Changes your driver name (2–20 letters or digits). Leaderboard entries keep the name they were set with.
async fn rename(State(app): State<Shared>, h: HeaderMap, Json(req): Json<RegisterReq>) -> Response {
    let Some(name) = clean_name(&req.name) else { return err(StatusCode::BAD_REQUEST, "name must be 2–20 letters or digits") };
    let mut s = app.store.lock().await;
    let Some(id) = bearer(&h).and_then(|t| s.auth(&t).map(|a| a.id)) else { return err(StatusCode::UNAUTHORIZED, "unknown token") };
    if let Some(a) = s.accounts.get_mut(&id) {
        a.name = name.clone();
    }
    s.dirty = true;
    Json(json!({ "id": id, "name": name })).into_response()
}

async fn board(State(app): State<Shared>, Path(event): Path<String>) -> Response {
    let s = app.store.lock().await;
    let list: Vec<_> = s.boards.get(&event).map(|b| b.iter().take(20).map(|e| json!({ "name": e.name, "time": e.time, "car": e.car })).collect()).unwrap_or_default();
    Json(list).into_response()
}

async fn ghost(State(app): State<Shared>, Path(event): Path<String>) -> Response {
    let s = app.store.lock().await;
    match s.ghosts.get(&event) {
        Some(g) => Json(g.clone()).into_response(),
        None => err(StatusCode::NOT_FOUND, "no ghost yet"),
    }
}

#[derive(Deserialize)]
struct ResultReq {
    event: String,
    time: f64,
    length: f64,
    car: String,
    color: u32,
    reward: i64,
    samples: Vec<[f32; 4]>,
}

async fn result(State(app): State<Shared>, h: HeaderMap, Json(req): Json<ResultReq>) -> Response {
    let Some(token) = bearer(&h) else { return err(StatusCode::UNAUTHORIZED, "sign in first") };
    let account = {
        let s = app.store.lock().await;
        match s.auth(&token) {
            Some(a) => a.id,
            None => return err(StatusCode::UNAUTHORIZED, "unknown token"),
        }
    };
    {
        let mut last = app.last_result.lock().await;
        if last.get(&account).is_some_and(|t| t.elapsed() < RESULT_COOLDOWN) {
            return err(StatusCode::TOO_MANY_REQUESTS, "slow down");
        }
        last.insert(account, Instant::now());
    }
    if req.event.len() > 40 || req.car.len() > 20 {
        return err(StatusCode::BAD_REQUEST, "bad request");
    }
    if let validate::Verdict::Reject(why) = validate::check_replay(&req.samples, req.time, req.length) {
        return Json(json!({ "ok": false, "reason": why })).into_response();
    }
    let mut s = app.store.lock().await;
    let (rank, improved, first) = s.submit(&req.event, account, req.time, &req.car);
    // Pay the full prize for a first finish and a fifth of it for a new
    // personal best, always capped by what the route could earn.
    let mut paid = 0;
    if improved {
        let full = req.reward.clamp(0, validate::reward_cap(req.length));
        paid = if first { full } else { full / 5 };
        s.credit(account, paid, &format!("event {}", req.event));
    }
    let best = s.ghosts.get(&req.event).is_none_or(|g| req.time < g.time);
    if best {
        let name = s.accounts[&account].name.clone();
        s.ghosts.insert(req.event.clone(), Ghost { name, time: req.time, car: req.car, color: req.color, samples: req.samples });
        s.dirty = true;
    }
    let coins = s.accounts[&account].coins;
    Json(json!({ "ok": true, "rank": rank, "improved": improved, "paid": paid, "coins": coins, "record": best })).into_response()
}

/// Live sessions: public rooms with their drivers, and how many people are online in all (private
/// rooms count towards that, but their codes and drivers are never listed).
async fn rooms(State(app): State<Shared>) -> Response {
    let rooms = app.rooms.lock().await;
    let list: Vec<_> = rooms
        .iter()
        .filter(|(_, r)| r.code.is_none() && !r.players.is_empty())
        .map(|(k, r)| {
            let names: Vec<&str> = r.players.values().map(|p| p.name.as_str()).collect();
            json!({ "name": k, "zone": r.zone, "mode": r.mode.name(), "players": r.players.len(), "names": names, "full": r.players.len() >= MAX_ROOM, "racing": r.race.is_some() })
        })
        .collect();
    let online: usize = rooms.values().map(|r| r.players.len()).sum();
    let private = rooms.values().filter(|r| r.code.is_some() && !r.players.is_empty()).count();
    Json(json!({ "rooms": list, "online": online, "privateRooms": private })).into_response()
}

#[derive(Deserialize)]
struct NewRoomReq {
    zone: String,
    /// "free" (default) or "race".
    mode: Option<String>,
}

/// Makes a private room on a map and returns its code.
async fn new_room(State(app): State<Shared>, h: HeaderMap, Json(req): Json<NewRoomReq>) -> Response {
    let signed_in = match bearer(&h) {
        Some(t) => app.store.lock().await.auth(&t).is_some(),
        None => false,
    };
    if !signed_in {
        return err(StatusCode::UNAUTHORIZED, "sign in first");
    }
    let Some(zone) = clean_zone(&req.zone) else { return err(StatusCode::BAD_REQUEST, "unknown map") };
    let mut rooms = app.rooms.lock().await;
    // Keep the room table small: a few thousand codes at most.
    if rooms.len() > 5000 {
        return err(StatusCode::SERVICE_UNAVAILABLE, "too many rooms, try again later");
    }
    let code = new_code(&rooms);
    let mode = Mode::parse(req.mode.as_deref());
    rooms.insert(code.clone(), Room::new(&zone, Some(code.clone()), mode));
    Json(json!({ "code": code, "zone": zone, "mode": mode.name() })).into_response()
}

/// What a code leads to, before joining: its map and who is in it.
async fn room_info(State(app): State<Shared>, Path(code): Path<String>) -> Response {
    let Some(code) = clean_code(&code) else { return err(StatusCode::BAD_REQUEST, "a room code has 5 letters and digits") };
    let rooms = app.rooms.lock().await;
    match rooms.get(&code) {
        Some(r) => Json(json!({
            "code": code, "zone": r.zone, "players": r.players.values().map(|p| p.name.as_str()).collect::<Vec<_>>(),
            "full": r.players.len() >= MAX_ROOM, "racing": r.race.is_some(), "mode": r.mode.name(),
        }))
        .into_response(),
        None => err(StatusCode::NOT_FOUND, "no room with that code"),
    }
}

#[derive(Deserialize)]
struct WsQuery {
    token: String,
    /// A private room's code...
    code: Option<String>,
    /// ...or the map whose public room to join (quick play).
    zone: Option<String>,
    /// With `zone`: "free" (default) or "race".
    mode: Option<String>,
}

async fn ws(State(app): State<Shared>, Query(q): Query<WsQuery>, upgrade: WebSocketUpgrade) -> Response {
    let acc = app.store.lock().await.auth(&q.token).cloned();
    let Some(acc) = acc else { return err(StatusCode::UNAUTHORIZED, "unknown token") };
    let want = match (q.code.as_deref().map(clean_code), q.zone.as_deref().and_then(clean_zone)) {
        (Some(Some(code)), _) => Join::Code(code),
        (Some(None), _) => Join::Bad,
        (None, Some(zone)) => Join::Public(zone, Mode::parse(q.mode.as_deref())),
        (None, None) => Join::Public("starter".into(), Mode::Free),
    };
    upgrade.max_message_size(64 * 1024).on_upgrade(move |socket| session(app, socket, acc, want))
}

enum Join {
    Code(String),
    Public(String, Mode),
    Bad,
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum ClientMsg {
    /// `c`: the sender's clock (ms) when it sent this, relayed so others can space the states
    /// by when they happened rather than when they arrived.
    State { p: [f32; 3], q: [f32; 4], v: f32, car: String, color: u32, #[serde(default)] c: f64 },
    Chat { text: String },
    Race { event: String },
    Finish { event: String, time: f64 },
    /// Race sessions, host only: the next race's event.
    Track { event: String },
    /// Race sessions: ready (or not) for the next race.
    Ready { on: bool },
    Ping { c: f64 },
    /// Host only: remove a player from the room.
    Kick { id: u64 },
    /// Host only: the room's time of day, clock speed and weather.
    Sky { hours: f32, weather: String, scale: f32 },
    /// What you're doing now (shown in everyone's player list).
    Status { s: String, ev: Option<String> },
}

#[derive(Serialize)]
struct PeerInfo<'a> {
    id: u64,
    name: &'a str,
    car: &'a str,
    color: u32,
    status: &'a str,
    event: &'a str,
}

fn send(tx: &mpsc::UnboundedSender<Message>, v: serde_json::Value) {
    let _ = tx.send(Message::Text(v.to_string().into()));
}

async fn broadcast(app: &App, room: &str, v: serde_json::Value, except: Option<u64>) {
    let rooms = app.rooms.lock().await;
    if let Some(r) = rooms.get(room) {
        let text = v.to_string();
        for (id, p) in &r.players {
            if Some(*id) != except {
                let _ = p.tx.send(Message::Text(text.clone().into()));
            }
        }
    }
}

async fn session(app: Shared, socket: WebSocket, acc: store::Account, want: Join) {
    let conn = app.next_conn.fetch_add(1, Ordering::Relaxed);
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();
    let writer = tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            if sink.send(m).await.is_err() {
                break;
            }
        }
    });

    // Join: a private room by its code, or the public room of a map (with overflow rooms when full).
    let room: String;
    {
        let mut rooms = app.rooms.lock().await;
        let refuse = |code: &str, msg: &str| {
            send(&tx, json!({ "t": "error", "code": code, "msg": msg }));
        };
        match &want {
            Join::Bad => {
                refuse("bad_code", "A room code has 5 letters and digits.");
                drop(rooms);
                tokio::time::sleep(Duration::from_millis(200)).await;
                writer.abort();
                return;
            }
            Join::Code(code) => {
                match rooms.get(code) {
                    None => refuse("no_room", "No room with that code. It may have closed."),
                    Some(r) if r.players.len() >= MAX_ROOM => refuse("full", "That room is full (16 drivers)."),
                    Some(_) => {}
                }
                if rooms.get(code).is_none_or(|r| r.players.len() >= MAX_ROOM) {
                    drop(rooms);
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    writer.abort();
                    return;
                }
                room = code.clone();
            }
            Join::Public(zone, mode) => {
                let base = format!("{}:{zone}", if *mode == Mode::Race { "race" } else { "public" });
                let mut key = base.clone();
                let mut n = 1;
                while rooms.get(&key).is_some_and(|r| r.players.len() >= MAX_ROOM) {
                    n += 1;
                    key = format!("{base}:{n}");
                }
                rooms.entry(key.clone()).or_insert_with(|| Room::new(zone, None, *mode));
                room = key;
            }
        }
        let r = rooms.get_mut(&room).expect("room exists");
        r.empty_since = None;
        if r.host == 0 || !r.players.contains_key(&r.host) {
            r.host = conn;
        }
        let peers: Vec<_> = r.players.iter().map(|(id, p)| PeerInfo { id: *id, name: &p.name, car: &p.car, color: p.color, status: p.status, event: &p.event }).collect();
        send(&tx, json!({
            "t": "welcome", "id": conn, "name": acc.name, "room": room, "code": r.code, "zone": r.zone, "host": r.host, "sky": r.sky,
            "players": peers, "coins": acc.coins, "now": now_ms(),
            "mode": r.mode.name(), "track": r.track, "ready": r.ready.iter().collect::<Vec<_>>(), "standings": r.standings(),
            "round": r.round, "results": r.last_results,
            "race": r.race.as_ref().map(|rc| json!({ "event": rc.event, "startAt": rc.start_at, "entrants": rc.entrants.iter().map(|e| e.0).collect::<Vec<_>>() })),
        }));
        r.players.insert(conn, Player {
            account: acc.id, name: acc.name.clone(), car: "chhotu".into(), color: 0xd9d4c7, tx: tx.clone(),
            pos: [0.0; 3], quat: [0.0, 0.0, 0.0, 1.0], speed: 0.0, last: Instant::now(), strikes: 0, has_pos: false, stamp: 0.0,
            status: "drive", event: String::new(),
        });
    }
    broadcast(&app, &room, json!({ "t": "join", "id": conn, "name": acc.name, "car": "chhotu", "color": 0xd9d4c7 }), Some(conn)).await;

    while let Some(Ok(msg)) = stream.next().await {
        let Message::Text(text) = msg else {
            if matches!(msg, Message::Close(_)) {
                break;
            }
            continue;
        };
        let Ok(m) = serde_json::from_str::<ClientMsg>(&text) else { continue };
        match m {
            ClientMsg::State { p, q, v, car, color, c } => {
                let mut rooms = app.rooms.lock().await;
                let Some(r) = rooms.get_mut(&room) else { continue };
                let Some(pl) = r.players.get_mut(&conn) else { continue };
                let dt = pl.last.elapsed().as_secs_f32();
                if !p.iter().chain(q.iter()).all(|v| v.is_finite()) {
                    continue;
                }
                // Resets and event starts jump the car, so one jump is only a
                // strike; a stream of impossible moves (speed hacks) gets kicked.
                if pl.has_pos && !validate::check_move(pl.pos, p, dt) {
                    pl.strikes += 10;
                    if pl.strikes > 60 {
                        send(&pl.tx, json!({ "t": "error", "msg": "kicked: impossible movement" }));
                        break;
                    }
                } else {
                    pl.strikes = pl.strikes.saturating_sub(1);
                }
                let changed = pl.car != car || pl.color != color;
                pl.pos = p;
                pl.quat = q;
                pl.speed = v.clamp(-200.0, 200.0);
                pl.stamp = if c.is_finite() { c } else { 0.0 };
                pl.last = Instant::now();
                pl.has_pos = true;
                if changed && car.len() <= 20 {
                    pl.car = car.clone();
                    pl.color = color;
                    let v = json!({ "t": "look", "id": conn, "car": car, "color": color }).to_string();
                    for (id, o) in &r.players {
                        if *id != conn {
                            let _ = o.tx.send(Message::Text(v.clone().into()));
                        }
                    }
                }
            }
            ClientMsg::Chat { text } => {
                let text: String = text.chars().filter(|c| !c.is_control()).take(140).collect();
                if !text.trim().is_empty() {
                    broadcast(&app, &room, json!({ "t": "chat", "from": acc.name, "text": text }), None).await;
                }
            }
            ClientMsg::Race { event } => {
                let mut rooms = app.rooms.lock().await;
                let Some(r) = rooms.get_mut(&room) else { continue };
                // Race sessions: only the host starts one early ("Start now").
                if r.race.is_some() || (r.mode == Mode::Race && r.host != conn) || event.trim().is_empty() {
                    continue;
                }
                if r.mode == Mode::Race {
                    r.track = Some(event.chars().take(40).collect());
                }
                let v = r.start_race(&event, &acc.name);
                r.send_all(&v);
            }
            ClientMsg::Track { event } => {
                let mut rooms = app.rooms.lock().await;
                let Some(r) = rooms.get_mut(&room) else { continue };
                let event: String = event.chars().filter(|c| !c.is_control()).take(40).collect();
                if r.mode != Mode::Race || r.host != conn || r.race.is_some() || event.trim().is_empty() || r.track.as_deref() == Some(&event) {
                    continue;
                }
                r.track = Some(event.clone());
                r.ready.clear();
                r.send_all(&json!({ "t": "track", "event": event, "by": acc.name }));
            }
            ClientMsg::Ready { on } => {
                let mut rooms = app.rooms.lock().await;
                let Some(r) = rooms.get_mut(&room) else { continue };
                if r.mode != Mode::Race || r.race.is_some() || r.ready.contains(&conn) == on {
                    continue;
                }
                if on {
                    r.ready.insert(conn);
                } else {
                    r.ready.remove(&conn);
                }
                r.send_all(&json!({ "t": "ready", "id": conn, "on": on }));
                if let Some(v) = r.maybe_autostart() {
                    r.send_all(&v);
                }
            }
            ClientMsg::Finish { event, time } => {
                let mut rooms = app.rooms.lock().await;
                let Some(r) = rooms.get_mut(&room) else { continue };
                let Some(race) = r.race.as_mut() else { continue };
                if race.event != event || !race.entrants.iter().any(|e| e.0 == conn) || race.results.iter().any(|(n, _)| *n == acc.name) {
                    continue;
                }
                // The server knows when the race started: the claimed time
                // can't be much shorter than what really elapsed.
                let elapsed = (now_ms().saturating_sub(race.start_at)) as f64 / 1000.0;
                let time = if time < elapsed - 2.5 || !time.is_finite() { elapsed } else { time.min(elapsed + 1.0) };
                race.results.push((acc.name.clone(), time));
                race.results.sort_by(|a, b| a.1.total_cmp(&b.1));
                race.first_finish_at.get_or_insert_with(Instant::now);
                if r.race_done() {
                    if let Some(v) = r.close_race() {
                        r.send_all(&v);
                    }
                } else {
                    // Someone's in: the rest have FINISH_WINDOW to cross the line.
                    let race = r.race.as_ref().expect("still racing");
                    let list: Vec<_> = race.results.iter().map(|(n, t)| json!({ "name": n, "time": t })).collect();
                    let left = race.first_finish_at.map_or(0, |t| FINISH_WINDOW.saturating_sub(t.elapsed()).as_millis() as u64);
                    r.send_all(&json!({ "t": "results", "event": event, "list": list, "done": false, "closesIn": left }));
                }
            }
            ClientMsg::Ping { c } => send(&tx, json!({ "t": "pong", "c": c, "s": now_ms() })),
            ClientMsg::Sky { hours, weather, scale } => {
                let mut rooms = app.rooms.lock().await;
                let Some(r) = rooms.get_mut(&room) else { continue };
                let Some(sky) = clean_sky(hours, &weather, scale) else { continue };
                if r.host != conn {
                    continue;
                }
                r.sky = Some(sky);
                let v = json!({ "t": "sky", "hours": sky.hours, "weather": sky.weather, "scale": sky.scale }).to_string();
                for (id, o) in &r.players {
                    if *id != conn {
                        let _ = o.tx.send(Message::Text(v.clone().into()));
                    }
                }
            }
            ClientMsg::Status { s, ev } => {
                let Some(st) = STATUSES.iter().find(|x| **x == s) else { continue };
                let ev: String = if *st == "event" { ev.unwrap_or_default().chars().filter(|c| !c.is_control()).take(40).collect() } else { String::new() };
                let mut rooms = app.rooms.lock().await;
                let Some(r) = rooms.get_mut(&room) else { continue };
                let Some(pl) = r.players.get_mut(&conn) else { continue };
                if pl.status == *st && pl.event == ev {
                    continue;
                }
                pl.status = st;
                pl.event = ev.clone();
                let v = json!({ "t": "status", "id": conn, "s": st, "ev": ev }).to_string();
                for (id, o) in &r.players {
                    if *id != conn {
                        let _ = o.tx.send(Message::Text(v.clone().into()));
                    }
                }
            }
            ClientMsg::Kick { id } => {
                let mut rooms = app.rooms.lock().await;
                let Some(r) = rooms.get_mut(&room) else { continue };
                if r.host != conn || id == conn {
                    continue;
                }
                if let Some(p) = r.players.remove(&id) {
                    send(&p.tx, json!({ "t": "kicked", "msg": "The host removed you from the room." }));
                    r.send_all(&json!({ "t": "leave", "id": id, "kicked": true }));
                    for v in r.after_leave(id) {
                        r.send_all(&v);
                    }
                }
            }
        }
        // Kicked (or the room is gone): stop reading this connection.
        if !app.rooms.lock().await.get(&room).is_some_and(|r| r.players.contains_key(&conn)) {
            break;
        }
    }

    // Leave: hosting passes to whoever has been in longest; an empty private room waits for its players.
    let mut new_host = None;
    let mut after = vec![];
    {
        let mut rooms = app.rooms.lock().await;
        if let Some(r) = rooms.get_mut(&room) {
            r.players.remove(&conn);
            if r.players.is_empty() {
                r.host = 0;
                r.race = None;
                r.ready.clear();
                if r.code.is_some() {
                    r.empty_since = Some(Instant::now());
                } else {
                    rooms.remove(&room);
                }
            } else {
                if r.host == conn {
                    r.host = *r.players.keys().min().expect("not empty");
                    new_host = Some(r.host);
                }
                after = r.after_leave(conn);
            }
        }
    }
    broadcast(&app, &room, json!({ "t": "leave", "id": conn }), None).await;
    if let Some(h) = new_host {
        broadcast(&app, &room, json!({ "t": "host", "id": h }), None).await;
    }
    for v in after {
        broadcast(&app, &room, v, None).await;
    }
    writer.abort();
}

/// Sends every room its players' latest states.
async fn tick(app: &App) {
    let mut rooms = app.rooms.lock().await;
    rooms.retain(|_, r| !r.players.is_empty() || r.empty_since.is_none_or(|t| t.elapsed() < EMPTY_ROOM_TTL));
    // Races close FINISH_WINDOW after the first finish (the rest are DNF), or when nobody finishes at all.
    for r in rooms.values_mut() {
        let over = r.race.as_ref().is_some_and(|rc| rc.first_finish_at.is_some_and(|t| t.elapsed() >= FINISH_WINDOW) || now_ms() > rc.start_at + RACE_MAX_MS);
        if over {
            if let Some(v) = r.close_race() {
                r.send_all(&v);
            }
        }
    }
    for r in rooms.values() {
        if r.players.len() < 2 {
            continue;
        }
        let states: Vec<_> = r
            .players
            .iter()
            .filter(|(_, p)| p.has_pos && p.last.elapsed() < Duration::from_secs(5))
            .map(|(id, p)| {
                let r2 = |v: f32| (v * 100.0).round() / 100.0;
                let r4 = |v: f32| (v * 10000.0).round() / 10000.0;
                json!([id, r2(p.pos[0]), r2(p.pos[1]), r2(p.pos[2]), r4(p.quat[0]), r4(p.quat[1]), r4(p.quat[2]), r4(p.quat[3]), r2(p.speed), p.stamp.round()])
            })
            .collect();
        let text = json!({ "t": "states", "s": states, "ts": now_ms() }).to_string();
        for p in r.players.values() {
            let _ = p.tx.send(Message::Text(text.clone().into()));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_use_the_unambiguous_alphabet() {
        let mut rooms = HashMap::new();
        for _ in 0..500 {
            let c = new_code(&rooms);
            assert_eq!(c.len(), CODE_LEN);
            assert!(c.bytes().all(|b| CODE_ALPHABET.contains(&b)), "{c}");
            assert!(!c.contains(['0', 'O', '1', 'I', 'L', '5', 'S']), "{c}");
            assert!(!rooms.contains_key(&c), "duplicate {c}");
            rooms.insert(c.clone(), Room::new("starter", Some(c), Mode::Free));
        }
    }

    #[test]
    fn typed_codes_are_normalised() {
        assert_eq!(clean_code("k7m-pq").as_deref(), Some("K7MPQ"));
        assert_eq!(clean_code(" qq8z4 ").as_deref(), Some("QQ8Z4"));
        assert_eq!(clean_code("ABCD"), None);
        assert_eq!(clean_code("ABCDEF"), None);
    }

    #[test]
    fn zones_are_plain_ids() {
        assert_eq!(clean_zone("Central").as_deref(), Some("central"));
        assert_eq!(clean_zone("../etc"), None);
        assert_eq!(clean_zone(""), None);
        assert_eq!(clean_zone("averyveryverylongzone"), None);
    }

    fn player(name: &str) -> Player {
        let (tx, _rx) = mpsc::unbounded_channel();
        Player {
            account: 0, name: name.into(), car: "chhotu".into(), color: 0, tx, pos: [0.0; 3], quat: [0.0, 0.0, 0.0, 1.0],
            speed: 0.0, last: Instant::now(), strikes: 0, has_pos: false, stamp: 0.0, status: "drive", event: String::new(),
        }
    }

    fn race_room(names: &[&str]) -> Room {
        let mut r = Room::new("starter", Some("K7MPQ".into()), Mode::Race);
        for (i, n) in names.iter().enumerate() {
            r.players.insert(i as u64 + 1, player(n));
        }
        r.host = 1;
        r
    }

    fn finish(r: &mut Room, name: &str, t: f64) {
        let race = r.race.as_mut().unwrap();
        race.results.push((name.into(), t));
        race.results.sort_by(|a, b| a.1.total_cmp(&b.1));
    }

    #[test]
    fn race_starts_when_everyone_is_ready() {
        let mut r = race_room(&["Asha", "Bunty"]);
        r.ready.insert(1);
        r.ready.insert(2);
        assert!(r.maybe_autostart().is_none(), "no track picked yet");
        r.track = Some("lahori".into());
        r.ready.remove(&2);
        assert!(r.maybe_autostart().is_none(), "Bunty isn't ready");
        r.ready.insert(2);
        let v = r.maybe_autostart().expect("starts");
        assert_eq!(v["event"], "lahori");
        assert!(r.ready.is_empty() && r.race.is_some());
        // Free roam rooms never start on their own.
        let mut f = Room::new("starter", None, Mode::Free);
        f.players.insert(1, player("Asha"));
        f.track = Some("lahori".into());
        f.ready.insert(1);
        assert!(f.maybe_autostart().is_none());
    }

    #[test]
    fn places_earn_points_and_dnf_earns_none() {
        let mut r = race_room(&["Asha", "Bunty", "Chintu"]);
        r.start_race("lahori", "Asha");
        finish(&mut r, "Bunty", 61.0);
        assert!(!r.race_done());
        finish(&mut r, "Asha", 64.5);
        let v = r.close_race().unwrap();
        assert_eq!(v["dnf"], json!(["Chintu"]));
        assert_eq!(v["round"], 1);
        assert_eq!(r.points["Bunty"], 10);
        assert_eq!(r.points["Asha"], 8);
        assert_eq!(r.points["Chintu"], 0);
        assert_eq!(v["standings"][0]["name"], "Bunty");
        // Second race: Asha wins and draws level on 18.
        r.start_race("lahori", "Asha");
        finish(&mut r, "Asha", 60.0);
        finish(&mut r, "Bunty", 62.0);
        finish(&mut r, "Chintu", 70.0);
        assert!(r.race_done());
        let v = r.close_race().unwrap();
        assert_eq!((r.points["Asha"], r.points["Bunty"], r.points["Chintu"]), (18, 18, 6));
        assert_eq!(v["standings"][0]["name"], "Asha", "ties go by name");
    }

    #[test]
    fn leaving_mid_race_can_end_it() {
        let mut r = race_room(&["Asha", "Bunty"]);
        r.start_race("lahori", "Asha");
        finish(&mut r, "Asha", 60.0);
        r.players.remove(&2);
        let out = r.after_leave(2);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["dnf"], json!(["Bunty"]));
        assert!(r.race.is_none());
    }

    #[test]
    fn skies_are_checked() {
        assert!(clean_sky(18.5, "rain", 1.0).is_some());
        assert!(clean_sky(24.0, "rain", 1.0).is_none());
        assert!(clean_sky(f32::NAN, "rain", 1.0).is_none());
        assert!(clean_sky(9.0, "snow", 1.0).is_none());
        assert!(clean_sky(9.0, "clear", 1000.0).is_none());
    }

    #[tokio::test]
    async fn empty_private_rooms_wait_then_go() {
        let app = App {
            store: Mutex::new(Store::default()),
            rooms: Mutex::new(HashMap::new()),
            next_conn: AtomicU64::new(1),
            last_result: Mutex::new(HashMap::new()),
        };
        {
            let mut rooms = app.rooms.lock().await;
            rooms.insert("FRESH".into(), Room::new("starter", Some("FRESH".into()), Mode::Free));
            let mut old = Room::new("starter", Some("STALE".into()), Mode::Free);
            old.empty_since = Instant::now().checked_sub(EMPTY_ROOM_TTL + Duration::from_secs(1));
            rooms.insert("STALE".into(), old);
        }
        tick(&app).await;
        let rooms = app.rooms.lock().await;
        assert!(rooms.contains_key("FRESH"));
        assert!(!rooms.contains_key("STALE"));
    }
}
