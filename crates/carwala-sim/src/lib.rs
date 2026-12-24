//! Carwala simulation core.
//!
//! Plain Rust, no browser types: the same code runs as WASM in the game
//! client and natively on the future multiplayer server.

pub mod params;
pub mod ride;
pub mod sim;
pub mod tire;
pub mod vehicle;

#[cfg(target_arch = "wasm32")]
mod wasm_api;

pub use ride::Ride;
pub use sim::{Sim, CAR_INFO_LEN, STATE_LEN};
pub use tire::{Compound, Surface};
pub use vehicle::{CarParams, Diff, Drive, DriverInput, Vehicle};
