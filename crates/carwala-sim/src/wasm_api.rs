//! Raw C-ABI exports for the browser. Everything is numbers in and pointers
//! to fixed buffers out, so the client needs no generated JS glue and nothing
//! is allocated per frame.

use crate::params::PARAMS;
use crate::sim::{Sim, CAR_INFO_LEN, STATE_LEN};
use crate::tire::Surface;
use rapier3d::prelude::{Rotation, Vector};
use std::cell::RefCell;

std::thread_local! {
    static SIM: RefCell<Option<Box<Sim>>> = const { RefCell::new(None) };
}

fn with<R>(f: impl FnOnce(&mut Sim) -> R) -> R {
    SIM.with(|s| f(s.borrow_mut().as_mut().expect("sim_init not called")))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_init(dt: f32) {
    SIM.with(|s| *s.borrow_mut() = Some(Box::new(Sim::new(dt))));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_state_len() -> u32 {
    STATE_LEN as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_car_info_len() -> u32 {
    CAR_INFO_LEN as u32
}

/// Stable for the life of the sim (the Sim is boxed and never moved).
#[unsafe(no_mangle)]
pub extern "C" fn sim_state_ptr() -> *const f32 {
    with(|s| s.state.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_car_info_ptr() -> *const f32 {
    with(|s| s.car_info.as_ptr())
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn sim_add_box(
    hx: f32, hy: f32, hz: f32, x: f32, y: f32, z: f32, qx: f32, qy: f32, qz: f32, qw: f32, surface: u32,
) -> u32 {
    with(|s| {
        s.add_static_box(
            Vector::new(hx, hy, hz),
            Vector::new(x, y, z),
            Rotation::from_xyzw(qx, qy, qz, qw),
            Surface::from_u128(surface as u128),
        )
    })
}

/// Shifts the world's origin by (dx, dy, dz): the car keeps its motion (see `Sim::shift_origin`).
#[unsafe(no_mangle)]
pub extern "C" fn sim_shift_origin(dx: f32, dy: f32, dz: f32) {
    with(|s| s.shift_origin(Vector::new(dx, dy, dz)));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_spawn(x: f32, y: f32, z: f32, yaw: f32) {
    with(|s| s.set_spawn(Vector::new(x, y, z), yaw));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_reset_car() {
    with(|s| s.reset_car());
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_input(throttle: f32, brake: f32, steer: f32, handbrake: u32) {
    with(|s| {
        s.input.throttle = throttle;
        s.input.brake = brake;
        s.input.steer = steer;
        s.input.handbrake = handbrake != 0;
    });
}

/// Manual gearbox: +1 shift up, -1 shift down.
#[unsafe(no_mangle)]
pub extern "C" fn sim_shift(dir: i32) {
    with(|s| s.shift(dir));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_step() {
    with(|s| s.step());
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_params_json_ptr() -> *const u8 {
    with(|s| s.params_json.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_params_json_len() -> u32 {
    with(|s| s.params_json.len() as u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_param_count() -> u32 {
    PARAMS.len() as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_param_get(i: u32) -> f32 {
    with(|s| s.param(i as usize))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_param_set(i: u32, v: f32) {
    with(|s| s.set_param(i as usize, v));
}

/// 0 Arcade, 1 Simulation, 2 Drift.
#[unsafe(no_mangle)]
pub extern "C" fn sim_apply_preset(id: u32) {
    with(|s| s.apply_preset(id));
}

std::thread_local! {
    /// Shared upload buffer for bulk data (mesh colliders), in 32-bit words so
    /// JS can view it as Float32Array / Uint32Array. JS asks for a size, writes
    /// into the returned pointer, then calls the consuming function.
    static SCRATCH: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
}

/// Returns a 4-byte aligned pointer to at least `bytes` of scratch memory.
/// May grow WASM memory, so JS must rebuild its views after calling this.
#[unsafe(no_mangle)]
pub extern "C" fn sim_scratch(bytes: u32) -> *mut u32 {
    SCRATCH.with(|s| {
        let mut s = s.borrow_mut();
        let words = (bytes as usize).div_ceil(4);
        if s.len() < words {
            s.resize(words, 0);
        }
        s.as_mut_ptr()
    })
}

/// Adds a static triangle mesh read from scratch: `n_verts` × xyz f32, then
/// `n_tris` × 3 u32 indices. Returns an id for `sim_remove_static` (0 = rejected).
/// `surface`: the low byte is the `Surface`; bit 8 (0x100) marks a smooth prop (see
/// `Sim::add_static_trimesh_ex`).
#[unsafe(no_mangle)]
pub extern "C" fn sim_add_trimesh(n_verts: u32, n_tris: u32, surface: u32) -> u32 {
    let (vertices, indices) = SCRATCH.with(|s| {
        let s = s.borrow();
        let floats = n_verts as usize * 3;
        if s.len() < floats + n_tris as usize * 3 {
            return (Vec::new(), Vec::new());
        }
        let f = |i: usize| f32::from_bits(s[i]);
        let vertices = (0..n_verts as usize).map(|v| Vector::new(f(v * 3), f(v * 3 + 1), f(v * 3 + 2))).collect();
        let indices = (0..n_tris as usize)
            .map(|t| [s[floats + t * 3], s[floats + t * 3 + 1], s[floats + t * 3 + 2]])
            .filter(|t| t.iter().all(|&i| i < n_verts))
            .collect();
        (vertices, indices)
    });
    with(|s| s.add_static_trimesh_ex(vertices, indices, Surface::from_u128((surface & 0xff) as u128), surface & 0x100 != 0))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_remove_static(id: u32) -> u32 {
    with(|s| s.remove_static(id) as u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_ground_surface(surface: u32) {
    with(|s| s.set_ground_surface(Surface::from_u128(surface as u128)));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_add_npc(hx: f32, hy: f32, hz: f32) -> u32 {
    with(|s| s.add_npc(Vector::new(hx, hy, hz)))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_remove_npc(id: u32) -> u32 {
    with(|s| s.remove_npc(id) as u32)
}

/// Poses for `n` NPCs from the scratch buffer: [id, x, y, z, yaw] as f32 each.
#[unsafe(no_mangle)]
pub extern "C" fn sim_set_npc_poses(n: u32) {
    let data: Vec<f32> = SCRATCH.with(|b| b.borrow().iter().take(n as usize * 5).map(|w| f32::from_bits(*w)).collect());
    with(|s| {
        for c in data.chunks_exact(5) {
            s.set_npc_pose(c[0] as u32, Vector::new(c[1], c[2], c[3]), c[4]);
        }
    })
}

/// One component (0 x, 1 y, 2 z) of the car's velocity.
#[unsafe(no_mangle)]
pub extern "C" fn sim_car_velocity(axis: u32) -> f32 {
    with(|s| {
        let v = s.car_velocity();
        [v.x, v.y, v.z][axis.min(2) as usize]
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_apply_car_impulse(ix: f32, iy: f32, iz: f32, px: f32, py: f32, pz: f32) {
    with(|s| s.apply_car_impulse(Vector::new(ix, iy, iz), Vector::new(px, py, pz)))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_conditions(power_scale: f32, wetness: f32) {
    with(|s| s.set_conditions(power_scale, wetness))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_car_dims(hx: f32, hy: f32, hz: f32, wb_front: f32, wb_rear: f32, track: f32, mount_y: f32, wheel_radius: f32) {
    with(|s| s.set_car_dims(Vector::new(hx, hy, hz), wb_front, wb_rear, track, mount_y, wheel_radius))
}

/// Distance along a ray (unit `d`) to the first static, ground or NPC it hits within `max` m,
/// ignoring the player's car; −1 if nothing. The hit's normal is then in `sim_ray_normal`.
#[unsafe(no_mangle)]
pub extern "C" fn sim_raycast(ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32, max: f32) -> f32 {
    with(|s| match s.raycast(Vector::new(ox, oy, oz), Vector::new(dx, dy, dz), max) {
        Some((t, n)) => {
            RAY_NORMAL.with(|r| *r.borrow_mut() = [n.x, n.y, n.z]);
            t
        }
        None => -1.0,
    })
}

std::thread_local! {
    static RAY_NORMAL: RefCell<[f32; 3]> = const { RefCell::new([0.0, 1.0, 0.0]) };
}

/// One component (0 x, 1 y, 2 z) of the last `sim_raycast` hit's surface normal.
#[unsafe(no_mangle)]
pub extern "C" fn sim_ray_normal(axis: u32) -> f32 {
    RAY_NORMAL.with(|r| r.borrow()[axis.min(2) as usize])
}
