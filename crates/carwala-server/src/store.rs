//! Persistent state: accounts, the coin ledger, leaderboards and ghosts.
//! Kept in memory and written to a JSON file (atomically) every few seconds
//! when something changed. Fine for a single server and thousands of players;
//! swap for a database when it outgrows that.

use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone)]
pub struct Account {
    pub id: u64,
    pub name: String,
    /// SHA-256 of the bearer token; the token itself is never stored.
    pub token_hash: String,
    pub coins: i64,
    pub created: u64,
}

/// One entry of the coin ledger: every change to a balance is recorded.
#[derive(Serialize, Deserialize, Clone)]
pub struct LedgerEntry {
    pub account: u64,
    pub delta: i64,
    pub reason: String,
    pub at: u64,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Score {
    pub account: u64,
    pub name: String,
    pub time: f64,
    pub car: String,
    pub at: u64,
}

/// A replay: samples of [t, x, z, yaw] at ~10 Hz.
#[derive(Serialize, Deserialize, Clone)]
pub struct Ghost {
    pub name: String,
    pub time: f64,
    pub car: String,
    pub color: u32,
    pub samples: Vec<[f32; 4]>,
}

#[derive(Serialize, Deserialize, Default)]
pub struct Store {
    pub next_id: u64,
    pub accounts: HashMap<u64, Account>,
    pub ledger: Vec<LedgerEntry>,
    /// Best time per account per event, sorted fastest first.
    pub boards: HashMap<String, Vec<Score>>,
    /// The best ghost for each event.
    pub ghosts: HashMap<String, Ghost>,
    #[serde(skip)]
    pub by_token: HashMap<String, u64>,
    #[serde(skip)]
    pub dirty: bool,
    #[serde(skip)]
    pub path: PathBuf,
}

pub fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn hash_token(token: &str) -> String {
    let mut h = Sha256::new();
    h.update(token.as_bytes());
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// Names: 2–20 letters, digits, spaces, _ or -.
pub fn clean_name(name: &str) -> Option<String> {
    let n: String = name.trim().chars().filter(|c| c.is_alphanumeric() || *c == ' ' || *c == '_' || *c == '-').take(20).collect();
    let n = n.trim().to_string();
    (n.chars().count() >= 2).then_some(n)
}

const LEADERBOARD_SIZE: usize = 100;

impl Store {
    pub async fn load(path: PathBuf) -> Store {
        let mut s: Store = match tokio::fs::read(&path).await {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(_) => Store::default(),
        };
        s.path = path;
        s.next_id = s.next_id.max(1);
        s.by_token = s.accounts.values().map(|a| (a.token_hash.clone(), a.id)).collect();
        s
    }

    pub async fn save(&mut self) {
        if !self.dirty {
            return;
        }
        self.dirty = false;
        let Ok(bytes) = serde_json::to_vec(self) else { return };
        if let Some(dir) = self.path.parent() {
            let _ = tokio::fs::create_dir_all(dir).await;
        }
        let tmp = self.path.with_extension("tmp");
        if tokio::fs::write(&tmp, bytes).await.is_ok() {
            let _ = tokio::fs::rename(&tmp, &self.path).await;
        }
    }

    /// Creates an account and returns it with its (only ever shown once) token.
    pub fn register(&mut self, name: String) -> (Account, String) {
        let mut raw = [0u8; 24];
        rand::thread_rng().fill_bytes(&mut raw);
        let token: String = raw.iter().map(|b| format!("{b:02x}")).collect();
        let id = self.next_id;
        self.next_id += 1;
        let acc = Account { id, name, token_hash: hash_token(&token), coins: 0, created: now() };
        self.by_token.insert(acc.token_hash.clone(), id);
        self.accounts.insert(id, acc.clone());
        self.credit(id, 1000, "welcome bonus");
        (self.accounts[&id].clone(), token)
    }

    pub fn auth(&self, token: &str) -> Option<&Account> {
        self.by_token.get(&hash_token(token)).and_then(|id| self.accounts.get(id))
    }

    /// Changes a balance through the ledger. Balances never go negative.
    pub fn credit(&mut self, account: u64, delta: i64, reason: &str) -> Option<i64> {
        let acc = self.accounts.get_mut(&account)?;
        if acc.coins + delta < 0 {
            return None;
        }
        acc.coins += delta;
        let coins = acc.coins;
        self.ledger.push(LedgerEntry { account, delta, reason: reason.to_string(), at: now() });
        self.dirty = true;
        Some(coins)
    }

    /// Records a time; returns the player's rank (1-based), whether it beat
    /// their best, and whether it was their first finish of this event.
    pub fn submit(&mut self, event: &str, account: u64, time: f64, car: &str) -> (usize, bool, bool) {
        let name = self.accounts.get(&account).map(|a| a.name.clone()).unwrap_or_default();
        let board = self.boards.entry(event.to_string()).or_default();
        let mut improved = true;
        let first = !board.iter().any(|s| s.account == account);
        if let Some(i) = board.iter().position(|s| s.account == account) {
            if board[i].time <= time {
                improved = false;
            } else {
                board.remove(i);
            }
        }
        if improved {
            board.push(Score { account, name, time, car: car.to_string(), at: now() });
            board.sort_by(|a, b| a.time.total_cmp(&b.time));
            board.truncate(LEADERBOARD_SIZE);
            self.dirty = true;
        }
        let rank = board.iter().position(|s| s.account == account).map(|i| i + 1).unwrap_or(0);
        (rank, improved, first)
    }
}
