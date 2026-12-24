//! Live-tunable car parameters and presets.
//!
//! `PARAMS` is the single source of truth: the browser builds its tuning
//! panel from `params_json()`, and reads/writes values by index.

use crate::ride::{self, Ride};
use crate::tire::Compound;
use crate::vehicle::{CarParams, Diff, Drive};

pub enum Kind {
    Float,
    Bool,
    Choice(&'static [&'static str]),
}

pub struct ParamDef {
    pub key: &'static str,
    pub label: &'static str,
    pub group: &'static str,
    pub min: f32,
    pub max: f32,
    pub step: f32,
    pub kind: Kind,
    pub get: fn(&CarParams) -> f32,
    pub set: fn(&mut CarParams, f32),
}

macro_rules! float {
    ($key:literal, $label:literal, $group:literal, $min:expr, $max:expr, $step:expr, $($field:ident).+) => {
        ParamDef {
            key: $key, label: $label, group: $group, min: $min, max: $max, step: $step, kind: Kind::Float,
            get: |p| p.$($field).+,
            set: |p, v| p.$($field).+ = v,
        }
    };
}

macro_rules! boolean {
    ($key:literal, $label:literal, $group:literal, $field:ident) => {
        ParamDef {
            key: $key, label: $label, group: $group, min: 0.0, max: 1.0, step: 1.0, kind: Kind::Bool,
            get: |p| if p.$field { 1.0 } else { 0.0 },
            set: |p, v| p.$field = v >= 0.5,
        }
    };
}

pub const COMPOUNDS: &[&str] = &["Street", "Racing", "Drift", "Rally", "Off-road"];
const DRIVES: &[&str] = &["FWD", "RWD", "AWD"];
const RIDES: &[&str] = &["Car", "Two-wheeler", "Three-wheeler"];
const DIFFS: &[&str] = &["Open", "Limited-slip", "Locked"];

pub static PARAMS: &[ParamDef] = &[
    // Assists
    boolean!("abs", "ABS", "Assists", abs),
    boolean!("tc", "Traction control", "Assists", tc),
    boolean!("esc", "Stability control", "Assists", esc),
    float!("countersteer", "Countersteer assist", "Assists", 0.0, 1.0, 0.05, countersteer_assist),
    float!("air_stabilize", "In-air stabiliser", "Assists", 0.0, 6.0, 0.1, air_stabilize),
    boolean!("manual", "Manual gearbox", "Assists", manual),
    // Tires
    ParamDef {
        key: "compound", label: "Compound", group: "Tires", min: 0.0, max: 4.0, step: 1.0,
        kind: Kind::Choice(COMPOUNDS),
        get: |p| p.compound as u8 as f32,
        set: |p, v| p.compound = Compound::from_index(v.round() as u32),
    },
    float!("grip", "Grip scale", "Tires", 0.5, 1.5, 0.01, grip_scale),
    float!("rear_grip", "Rear grip scale", "Tires", 0.5, 1.3, 0.01, rear_grip_scale),
    // Engine
    float!("torque", "Peak torque (N·m)", "Engine", 100.0, 700.0, 5.0, peak_torque),
    float!("redline", "Redline (rpm)", "Engine", 5000.0, 9500.0, 100.0, redline_rpm),
    float!("engine_brake", "Engine braking (N·m)", "Engine", 0.0, 120.0, 1.0, engine_brake),
    float!("engine_inertia", "Engine inertia (kg·m²)", "Engine", 0.05, 0.5, 0.01, engine_inertia),
    // Drivetrain
    ParamDef {
        key: "drive", label: "Layout", group: "Drivetrain", min: 0.0, max: 2.0, step: 1.0,
        kind: Kind::Choice(DRIVES),
        get: |p| p.drive as u8 as f32,
        set: |p, v| {
            p.drive = match v.round() as i32 {
                0 => Drive::Fwd,
                2 => Drive::Awd,
                _ => Drive::Rwd,
            }
        },
    },
    ParamDef {
        key: "diff", label: "Differential", group: "Drivetrain", min: 0.0, max: 2.0, step: 1.0,
        kind: Kind::Choice(DIFFS),
        get: |p| p.diff as u8 as f32,
        set: |p, v| {
            p.diff = match v.round() as i32 {
                0 => Diff::Open,
                2 => Diff::Locked,
                _ => Diff::Lsd,
            }
        },
    },
    float!("lsd_lock", "LSD lock", "Drivetrain", 0.0, 1.0, 0.05, lsd_lock),
    float!("awd_front", "AWD front share", "Drivetrain", 0.0, 1.0, 0.05, awd_front_share),
    float!("final_drive", "Final drive", "Drivetrain", 2.5, 5.5, 0.05, final_drive),
    float!("shift_time", "Shift time (s)", "Drivetrain", 0.05, 0.6, 0.01, shift_time),
    // Steering
    ParamDef {
        key: "max_steer", label: "Steering lock (°)", group: "Steering", min: 15.0, max: 55.0, step: 0.5,
        kind: Kind::Float,
        get: |p| p.max_steer.to_degrees(),
        set: |p, v| p.max_steer = v.to_radians(),
    },
    float!("hs_steer", "High-speed lock", "Steering", 0.15, 1.0, 0.01, high_speed_steer_factor),
    float!("steer_rate", "Steering speed (rad/s)", "Steering", 1.0, 10.0, 0.1, steer_rate),
    // Suspension
    float!("spring_f", "Spring front (N/m)", "Suspension", 10_000.0, 90_000.0, 500.0, spring_front),
    float!("spring_r", "Spring rear (N/m)", "Suspension", 10_000.0, 90_000.0, 500.0, spring_rear),
    float!("damp_bump", "Bump damping", "Suspension", 500.0, 8_000.0, 50.0, damp_bump),
    float!("damp_rebound", "Rebound damping", "Suspension", 500.0, 9_000.0, 50.0, damp_rebound),
    float!("arb_f", "Anti-roll front (N/m)", "Suspension", 0.0, 40_000.0, 250.0, arb_front),
    float!("arb_r", "Anti-roll rear (N/m)", "Suspension", 0.0, 40_000.0, 250.0, arb_rear),
    // Brakes
    float!("brake", "Brake torque (N·m)", "Brakes", 1_000.0, 10_000.0, 50.0, brake_torque),
    float!("brake_bias", "Brake bias (front)", "Brakes", 0.3, 0.85, 0.01, brake_bias),
    float!("handbrake", "Handbrake (N·m)", "Brakes", 0.0, 5_000.0, 50.0, handbrake_torque),
    // Chassis and aero
    float!("mass", "Mass (kg)", "Chassis", 700.0, 2_500.0, 10.0, mass),
    float!("com_y", "Centre of mass height", "Chassis", -0.4, 0.2, 0.01, com_offset.y),
    float!("roll_influence", "Roll influence", "Chassis", 0.0, 1.0, 0.01, roll_influence),
    float!("drag", "Drag area (CdA)", "Chassis", 0.3, 1.2, 0.01, drag_cda),
    float!("downforce", "Downforce (ClA)", "Chassis", 0.0, 3.0, 0.05, downforce_cla),
    // Appended (not grouped above) so existing parameter indices stay put.
    float!("steer_assist", "Steering assist", "Assists", 0.0, 1.0, 0.05, steer_assist),
    float!("yaw_assist", "Yaw stability", "Assists", 0.0, 1.0, 0.05, yaw_assist),
    float!("drift_assist", "Drift assist", "Assists", 0.0, 1.0, 0.05, drift_assist),
    // Set it before `sim_set_car_dims`, which lays the wheels out for it.
    ParamDef {
        key: "ride_kind", label: "Wheels", group: "Chassis", min: 0.0, max: 2.0, step: 1.0,
        kind: Kind::Choice(RIDES),
        get: |p| p.ride as u8 as f32,
        set: |p, v| {
            ride::set_ride(p, match v.round() as i32 {
                1 => Ride::Bike,
                2 => Ride::Trike,
                _ => Ride::Car,
            })
        },
    },
];

pub fn index_of(key: &str) -> Option<usize> {
    PARAMS.iter().position(|d| d.key == key)
}

/// Parameter metadata for the tuning panel. Hand-built (no serde): every
/// string here is a compile-time literal without quotes or backslashes.
pub fn params_json() -> String {
    let mut s = String::from("[");
    for (i, d) in PARAMS.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        let kind = match d.kind {
            Kind::Float => "\"float\"".to_string(),
            Kind::Bool => "\"bool\"".to_string(),
            Kind::Choice(opts) => {
                let list: Vec<String> = opts.iter().map(|o| format!("\"{o}\"")).collect();
                format!("[{}]", list.join(","))
            }
        };
        s.push_str(&format!(
            "{{\"key\":\"{}\",\"label\":\"{}\",\"group\":\"{}\",\"min\":{},\"max\":{},\"step\":{},\"kind\":{}}}",
            d.key, d.label, d.group, d.min, d.max, d.step, kind
        ));
    }
    s.push(']');
    s
}

pub const PRESETS: &[&str] = &["Arcade", "Simulation", "Drift"];

/// Driving-style presets. They only touch assists and setup, so the same car
/// can be flipped between them while driving.
pub fn apply_preset(p: &mut CarParams, id: u32) {
    let base = CarParams::default();
    match id {
        // Simulation: no assists, quicker and less filtered steering.
        1 => {
            p.abs = false;
            p.tc = false;
            p.esc = false;
            p.countersteer_assist = 0.0;
            p.air_stabilize = 0.0;
            p.steer_assist = 0.0;
            p.yaw_assist = 0.0;
            p.drift_assist = 0.0;
            p.high_speed_steer_factor = 0.6;
            p.steer_rate = 7.0;
            p.compound = base.compound;
            p.rear_grip_scale = 1.0;
            p.diff = base.diff;
            p.lsd_lock = base.lsd_lock;
            p.max_steer = base.max_steer;
        }
        // Drift: hard tires, locked diff, more lock, a little rear-grip bias.
        2 => {
            p.abs = true;
            p.tc = false;
            p.esc = false;
            p.countersteer_assist = 0.3;
            p.air_stabilize = 2.5;
            // Enough lock to hold an angle; only a hint of yaw damping.
            p.steer_assist = 0.3;
            p.yaw_assist = 0.25;
            p.drift_assist = 1.0;
            p.high_speed_steer_factor = 0.55;
            p.steer_rate = 5.0;
            p.compound = Compound::Drift;
            p.rear_grip_scale = 0.92;
            p.diff = Diff::Locked;
            p.max_steer = 48f32.to_radians();
        }
        // Arcade (default): all assists on, filtered steering.
        _ => {
            p.abs = true;
            p.tc = true;
            p.esc = true;
            p.countersteer_assist = base.countersteer_assist;
            p.air_stabilize = base.air_stabilize;
            p.steer_assist = base.steer_assist;
            p.yaw_assist = base.yaw_assist;
            p.drift_assist = base.drift_assist;
            p.high_speed_steer_factor = base.high_speed_steer_factor;
            p.steer_rate = base.steer_rate;
            p.compound = base.compound;
            p.rear_grip_scale = 1.0;
            p.diff = base.diff;
            p.lsd_lock = base.lsd_lock;
            p.max_steer = base.max_steer;
        }
    }
}
