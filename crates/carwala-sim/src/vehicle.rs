//! Raycast vehicle on top of a Rapier rigid body.
//!
//! Per physics step: suspension raycasts, spring/damper/anti-roll forces,
//! engine + clutch + gearbox + differential torque, then each wheel's spin is
//! integrated in sub-steps against the combined-slip tire model (see
//! `tire.rs`). Driver assists (ABS, TC, ESC, countersteer, in-air stabiliser)
//! sit on top and can all be switched off for a pure simulation.
//!
//! Conventions: +Y up, +Z forward, +X left (right-handed). Positive steer
//! input means "turn right", which is a negative rotation about +Y. Wheel
//! spin ω > 0 rolls the car forward.

use crate::ride::{self, Ride, RideInput, RideState};
use crate::tire::{combined_force, Compound, Surface, TireSpec};
use rapier3d::prelude::*;

pub const FL: usize = 0;
pub const FR: usize = 1;
pub const RL: usize = 2;
pub const RR: usize = 3;

const TAU: f32 = std::f32::consts::TAU;
/// Wheel/tire sub-steps per physics step.
const SUBSTEPS: usize = 4;
/// Below these speeds slip ratio and slip angle use a fixed denominator, so
/// the tire behaves like a stiff damper instead of dividing by ~0.
const SLIP_V_MIN: f32 = 1.0;
const ALPHA_V_MIN: f32 = 2.0;
/// Suspension rays start this far above each hard point, so ground that has come up past the
/// hard point (a hard landing, a ramp lip at speed) still reads as a fully compressed wheel
/// instead of a missed ray and the chassis slamming into it.
const PROBE_UP: f32 = 0.3;
/// Extra contact probes along the wheel's heading, as fractions of the radius: the wheel feels a
/// kerb or a ramp lip as it rolls onto it, rather than the instant its centre passes over it.
const PROBES: [f32; 3] = [0.0, 0.6, -0.6];
/// How fast a sudden rise of the ground under a wheel (a kerb face, a step) is taken up, 1/s:
/// a tyre wraps round an edge over a few hundredths of a second instead of in one physics step.
const STEP_TAKEUP: f32 = 45.0;

#[derive(Clone, Copy, Debug, Default)]
pub struct DriverInput {
    /// 0..1
    pub throttle: f32,
    /// 0..1 (in automatic, also reverses when stopped)
    pub brake: f32,
    /// -1..1, positive = right
    pub steer: f32,
    pub handbrake: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Drive {
    Fwd = 0,
    Rwd = 1,
    Awd = 2,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Diff {
    Open = 0,
    Lsd = 1,
    Locked = 2,
}

#[derive(Clone, Debug)]
pub struct CarParams {
    /// Car, two-wheeler or three-wheeler (see `ride.rs`).
    pub ride: Ride,
    // Chassis
    pub mass: f32,
    /// Chassis collider half extents (x = half width, y = half height, z = half length).
    pub half_extents: Vector,
    /// Centre of mass relative to the chassis centre. Low = stable.
    pub com_offset: Vector,
    /// Suspension hard points in chassis space, order FL, FR, RL, RR.
    pub wheel_mounts: [Vector; 4],
    pub wheel_radius: f32,
    pub wheel_inertia: f32,
    /// 0 = tire forces act at the contact patch, 1 = at the centre-of-mass height.
    pub roll_influence: f32,

    // Suspension
    pub susp_rest: f32,
    pub spring_front: f32,
    pub spring_rear: f32,
    pub damp_bump: f32,
    pub damp_rebound: f32,
    pub arb_front: f32,
    pub arb_rear: f32,

    // Steering
    pub max_steer: f32,
    /// Steering lock at high speed as a fraction of `max_steer`.
    pub high_speed_steer_factor: f32,
    /// Steering rate limit, rad/s.
    pub steer_rate: f32,

    // Tires
    pub compound: Compound,
    pub grip_scale: f32,
    pub rear_grip_scale: f32,

    // Engine
    pub peak_torque: f32,
    pub peak_torque_rpm: f32,
    pub idle_rpm: f32,
    pub redline_rpm: f32,
    /// Engine + flywheel inertia, kg·m².
    pub engine_inertia: f32,
    /// Engine braking torque at redline with the throttle closed, N·m.
    pub engine_brake: f32,
    /// Engine speed the clutch slips at when launching from a stop.
    pub launch_rpm: f32,

    // Drivetrain
    pub drive: Drive,
    pub diff: Diff,
    /// Limited-slip lock, 0 = open .. 1 = nearly locked.
    pub lsd_lock: f32,
    /// AWD torque share sent to the front axle.
    pub awd_front_share: f32,
    pub gear_ratios: Vec<f32>,
    pub reverse_ratio: f32,
    pub final_drive: f32,
    pub drivetrain_efficiency: f32,
    pub upshift_rpm: f32,
    pub downshift_rpm: f32,
    pub shift_time: f32,
    pub manual: bool,

    // Brakes
    /// Total brake torque at full pedal (N·m), split by `brake_bias` front.
    pub brake_torque: f32,
    pub brake_bias: f32,
    /// Handbrake torque per rear wheel, N·m.
    pub handbrake_torque: f32,

    // Aero and losses
    pub drag_cda: f32,
    pub downforce_cla: f32,
    /// Rolling resistance coefficient on asphalt (force = c·Fz).
    pub rolling_resistance: f32,

    // Assists
    pub abs: bool,
    pub tc: bool,
    pub esc: bool,
    /// Arcade assist: steer toward the direction of travel when sliding (0..1).
    pub countersteer_assist: f32,
    /// Arcade assist: damping (1/s) of pitch/roll spin while airborne; it also levels the car
    /// out in a long jump so it lands on its wheels.
    pub air_stabilize: f32,
    /// Arcade assist 0..1: at speed, keeps the steering lock near what the front tyres can use
    /// (so a full-lock keyboard tap turns the car hard instead of scrubbing or snapping the rear).
    pub steer_assist: f32,
    /// Arcade assist 0..1: bleeds off yaw beyond what the steering asks for (a quiet stability
    /// aid: no brakes, no power cut). Off while the handbrake is held, so slides still happen.
    pub yaw_assist: f32,
    /// Arcade assist 0..1: drift assist. A handbrake kick at speed (or, with ESC off, a power
    /// slide) starts a drift; while it lasts ESC and the yaw assist stand down, traction control
    /// lets the rears spin, and the car is eased towards a drift angle set by the steering
    /// (into the turn = more angle, countersteer = less), with a guard against spinning out.
    pub drift_assist: f32,
}

impl Default for CarParams {
    /// A front-engine, rear-drive 1.2 t street car on street tires, arcade assists.
    fn default() -> Self {
        let (x, y, zf, zr) = (0.78, -0.12, 1.32, -1.28);
        Self {
            ride: Ride::Car,
            mass: 1200.0,
            half_extents: Vector::new(0.9, 0.32, 2.1),
            com_offset: Vector::new(0.0, -0.22, 0.05),
            wheel_mounts: [
                Vector::new(x, y, zf),
                Vector::new(-x, y, zf),
                Vector::new(x, y, zr),
                Vector::new(-x, y, zr),
            ],
            wheel_radius: 0.33,
            wheel_inertia: 1.1,
            roll_influence: 0.45,

            susp_rest: 0.32,
            spring_front: 34_000.0,
            spring_rear: 30_000.0,
            // Damping ratio ~0.45 in bump, ~0.7 in rebound for this car; every other car is
            // scaled to the same ratios (see `damper_scale`).
            damp_bump: 2_900.0,
            damp_rebound: 4_400.0,
            arb_front: 9_000.0,
            arb_rear: 5_000.0,

            max_steer: 34f32.to_radians(),
            high_speed_steer_factor: 0.3,
            steer_rate: 3.2,

            compound: Compound::Street,
            grip_scale: 1.0,
            rear_grip_scale: 1.0,

            peak_torque: 290.0,
            peak_torque_rpm: 4200.0,
            idle_rpm: 900.0,
            redline_rpm: 7000.0,
            engine_inertia: 0.16,
            engine_brake: 45.0,
            launch_rpm: 3600.0,

            drive: Drive::Rwd,
            diff: Diff::Lsd,
            lsd_lock: 0.35,
            awd_front_share: 0.4,
            gear_ratios: vec![3.4, 2.1, 1.5, 1.15, 0.94, 0.79],
            reverse_ratio: 3.2,
            final_drive: 4.1,
            drivetrain_efficiency: 0.85,
            upshift_rpm: 6500.0,
            downshift_rpm: 2900.0,
            shift_time: 0.25,
            manual: false,

            brake_torque: 5_200.0,
            brake_bias: 0.64,
            handbrake_torque: 1_800.0,

            drag_cda: 0.68,
            downforce_cla: 0.25,
            rolling_resistance: 0.013,

            abs: true,
            tc: true,
            esc: true,
            countersteer_assist: 0.5,
            air_stabilize: 2.5,
            steer_assist: 1.0,
            yaw_assist: 1.0,
            drift_assist: 1.0,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct WheelState {
    pub contact: bool,
    pub surface: Surface,
    /// Current spring length (0 = fully compressed, `susp_rest` = fully extended).
    pub susp_len: f32,
    pub compression: f32,
    /// Vertical load on the tire, N.
    pub load: f32,
    /// Accumulated rolling angle, wrapped to [0, 2π).
    pub spin: f32,
    /// Wheel angular speed, rad/s (+ = rolling forward).
    pub omega: f32,
    pub slip_ratio: f32,
    pub slip_angle: f32,
    /// Tire forces in the tire frame, N (x along heading, y to the left).
    pub fx: f32,
    pub fy: f32,
    /// Combined slip normalised to the peak (1 = at the limit, >1 = sliding).
    pub slip_norm: f32,
    abs_scale: f32,
    /// Ground rise not yet taken up by the tyre (m), see `STEP_TAKEUP`.
    step: f32,
    /// Raw spring length last step (m), and whether it had ground then.
    prev_len: f32,
    prev_rise: f32,
    prev_contact: bool,
}

impl Default for WheelState {
    fn default() -> Self {
        Self {
            contact: false,
            surface: Surface::Asphalt,
            susp_len: 0.0,
            compression: 0.0,
            load: 0.0,
            spin: 0.0,
            omega: 0.0,
            slip_ratio: 0.0,
            slip_angle: 0.0,
            fx: 0.0,
            fy: 0.0,
            slip_norm: 0.0,
            abs_scale: 1.0,
            step: 0.0,
            prev_len: 0.0,
            prev_rise: 0.0,
            prev_contact: false,
        }
    }
}

impl WheelState {
    /// Off the ground and out of gear: hangs at `len` and runs down.
    pub(crate) fn coast(&mut self, dt: f32, len: f32) {
        let omega = self.omega * (-1.2 * dt).exp();
        *self = WheelState {
            susp_len: self.susp_len + (len - self.susp_len) * (dt * 6.0).min(1.0),
            spin: (self.spin + omega * dt).rem_euclid(TAU),
            omega,
            ..Default::default()
        };
    }
}

pub struct Vehicle {
    pub body: RigidBodyHandle,
    pub params: CarParams,
    pub tire: TireSpec,
    pub wheels: [WheelState; 4],
    /// Front road-wheel angle, rad (negative = right).
    pub steer_angle: f32,
    /// 1.. forward gears, -1 reverse.
    pub gear: i32,
    pub rpm: f32,
    /// Signed speed along the car's forward axis, m/s.
    pub forward_speed: f32,
    /// Body slip angle (rad): direction of travel relative to heading, + = left.
    pub body_slip: f32,
    /// Yaw rate (rad/s), + = turning left.
    pub yaw_rate: f32,
    pub applied_throttle: f32,
    pub applied_brake: f32,
    /// Engine torque output as a fraction of peak (-ve = engine braking).
    pub engine_load: f32,
    pub shifting: bool,
    pub handbrake: bool,
    pub tc_active: bool,
    pub abs_active: bool,
    pub esc_active: bool,
    /// Gear change requested by the driver (manual mode): +1 up, -1 down.
    pub pending_shift: i32,
    /// Engine output multiplier set by the game (nitro boost × damage).
    pub power_scale: f32,
    /// Road wetness 0..1: blends paved surfaces towards wet grip.
    pub wetness: f32,
    shift_timer: f32,
    tc_scale: f32,
    /// Seconds with every wheel off the ground.
    air_time: f32,
    /// 0..1: the yaw assist fades out while the handbrake is held and back in after.
    yaw_assist_fade: f32,
    /// 0..1 while drifting (see `CarParams::drift_assist`); fades out over ~0.4 s when the slide ends.
    pub drift: f32,
    /// Which way the drift turns: +1 left, −1 right, 0 none.
    pub drift_dir: f32,
    /// Seconds off the throttle in a drift (lifting for a moment ends it).
    drift_lift: f32,
    /// Seconds since the handbrake kick was released.
    drift_age: f32,
    drift_prev_angle: f32,
    /// Balance, lean and falls of two- and three-wheelers.
    pub ride: RideState,
}

impl Vehicle {
    pub fn spawn(world: &mut PhysicsWorld, params: CarParams, position: Vector, yaw: f32) -> Self {
        let he = params.half_extents;
        let body = RigidBodyBuilder::dynamic()
            .pose(Pose::from_parts(position, Rotation::from_rotation_y(yaw)))
            .additional_mass_properties(mass_properties(&params))
            .angular_damping(0.4)
            .ccd_enabled(true)
            .can_sleep(false);
        let collider = chassis_collider(&params)
            .density(0.0)
            // Low, min-combined friction: a car scraping a wall, a ramp side or another car slides
            // along it instead of snagging and being spun round.
            .friction(0.25)
            .friction_combine_rule(CoefficientCombineRule::Min);
        let (handle, _) = world.insert(body, collider);
        let _ = he;
        let tire = TireSpec::for_compound(params.compound);
        let mut v = Self {
            body: handle,
            rpm: params.idle_rpm,
            params,
            tire,
            wheels: [WheelState::default(); 4],
            steer_angle: 0.0,
            gear: 1,
            forward_speed: 0.0,
            body_slip: 0.0,
            yaw_rate: 0.0,
            applied_throttle: 0.0,
            applied_brake: 0.0,
            engine_load: 0.0,
            power_scale: 1.0,
            wetness: 0.0,
            shifting: false,
            handbrake: false,
            tc_active: false,
            abs_active: false,
            esc_active: false,
            pending_shift: 0,
            shift_timer: 0.0,
            tc_scale: 1.0,
            air_time: 0.0,
            yaw_assist_fade: 1.0,
            drift: 0.0,
            drift_dir: 0.0,
            drift_lift: 0.0,
            drift_age: 0.0,
            drift_prev_angle: 0.0,
            ride: RideState::default(),
        };
        v.reset_wheels();
        v
    }

    fn reset_wheels(&mut self) {
        for w in &mut self.wheels {
            *w = WheelState { susp_len: self.params.susp_rest, ..Default::default() };
        }
    }

    /// Re-derive anything cached from `params` (call after changing them).
    pub fn params_changed(&mut self, world: &mut PhysicsWorld) {
        self.tire = TireSpec::for_compound(self.params.compound);
        if let Some(b) = world.bodies.get_mut(self.body) {
            b.set_additional_mass_properties(mass_properties(&self.params), true);
        }
        self.gear = self.gear.min(self.params.gear_ratios.len() as i32);
    }

    pub fn reset(&mut self, world: &mut PhysicsWorld, position: Vector, yaw: f32) {
        if let Some(b) = world.bodies.get_mut(self.body) {
            b.set_position(Pose::from_parts(position, Rotation::from_rotation_y(yaw)), true);
            b.set_linvel(Vector::ZERO, true);
            b.set_angvel(Vector::ZERO, true);
        }
        self.gear = 1;
        self.steer_angle = 0.0;
        self.rpm = self.params.idle_rpm;
        self.shift_timer = 0.0;
        self.tc_scale = 1.0;
        self.air_time = 0.0;
        self.yaw_assist_fade = 1.0;
        self.drift = 0.0;
        self.drift_dir = 0.0;
        self.drift_lift = 0.0;
        self.ride_restore(world);
        self.reset_wheels();
    }

    fn gear_ratio(&self) -> f32 {
        if self.gear < 0 {
            -self.params.reverse_ratio
        } else {
            self.params.gear_ratios[(self.gear - 1) as usize]
        }
    }

    fn driven(&self) -> [bool; 4] {
        match self.params.drive {
            Drive::Fwd => [true, true, false, false],
            Drive::Rwd => [false, false, true, true],
            Drive::Awd => [true; 4],
        }
    }

    /// Computes suspension, drivetrain and tire forces and applies them as
    /// impulses for one fixed step of length `dt`. Call before `world.step()`.
    pub fn pre_step(&mut self, world: &mut PhysicsWorld, input: DriverInput, dt: f32) {
        let kind = self.params.ride;
        if kind != Ride::Car && self.ride_down(world, dt) {
            return;
        }
        let Some(body) = world.bodies.get(self.body) else { return };
        let pose = *body.position();
        let rot = pose.rotation;
        let up = rot * Vector::Y;
        let fwd = rot * Vector::Z;
        let left = rot * Vector::X;
        let com = body.center_of_mass();
        let linvel = body.linvel();
        let speed = linvel.length();
        self.forward_speed = linvel.dot(fwd);
        self.yaw_rate = body.angvel().dot(up);
        self.body_slip = if speed > 1.0 { linvel.dot(left).atan2(self.forward_speed.abs()) } else { 0.0 };
        self.handbrake = input.handbrake;
        let driven = self.driven();
        let driven_count = driven.iter().filter(|d| **d).count() as f32;

        let n_gears = self.params.gear_ratios.len() as i32;
        // A NaN from the client (a glitching gamepad axis) would poison the rigid body.
        let finite = |v: f32| if v.is_finite() { v } else { 0.0 };
        let mut throttle = finite(input.throttle).clamp(0.0, 1.0);
        let mut brake = finite(input.brake).clamp(0.0, 1.0);
        let steer_in = finite(input.steer).clamp(-1.0, 1.0);

        // ---- Gear selection ----
        let stopped = speed < 0.6;
        if self.params.manual {
            let shift = std::mem::take(&mut self.pending_shift);
            if self.shift_timer <= 0.0 {
                if shift > 0 {
                    if self.gear < 0 {
                        self.gear = 1;
                    } else if self.gear < n_gears {
                        self.gear += 1;
                        self.shift_timer = self.params.shift_time;
                    }
                } else if shift < 0 {
                    if self.gear > 1 {
                        self.gear -= 1;
                        self.shift_timer = self.params.shift_time;
                    } else if self.gear == 1 && stopped {
                        self.gear = -1;
                    }
                }
            }
        } else {
            self.pending_shift = 0;
            // Arcade reverse on the brake pedal, only once truly stopped (total
            // speed: mid-spin the car slides sideways with ~0 forward speed).
            if self.gear > 0 && brake > 0.1 && throttle < 0.05 && stopped {
                self.gear = -1;
            } else if self.gear < 0 && throttle > 0.05 && stopped {
                self.gear = 1;
            }
            if self.gear < 0 {
                std::mem::swap(&mut throttle, &mut brake);
            }
        }

        // ---- Automatic gearbox ----
        let driven_omega = (0..4).filter(|&i| driven[i]).map(|i| self.wheels[i].omega).sum::<f32>() / driven_count;
        let to_rpm = 60.0 / TAU;
        self.shift_timer = (self.shift_timer - dt).max(0.0);
        if !self.params.manual && self.gear > 0 && self.shift_timer <= 0.0 {
            // Shift on road speed, not wheel speed: wheelspin must not trigger an
            // upshift (it would then grip, bog, downshift and hunt between gears).
            let road_omega = self.forward_speed / self.params.wheel_radius;
            let rpm_now = (road_omega * self.gear_ratio() * self.params.final_drive).abs() * to_rpm;
            // Shift points follow the redline: low-revving diesels (4600 rpm) would
            // otherwise sit on the limiter in first gear.
            let up = self.params.upshift_rpm.min(self.params.redline_rpm - 250.0);
            let down = self.params.downshift_rpm.min(up * 0.55);
            if rpm_now > up && self.gear < n_gears {
                self.gear += 1;
                self.shift_timer = self.params.shift_time;
            } else if rpm_now < down && self.gear > 1 {
                self.gear -= 1;
                self.shift_timer = self.params.shift_time;
            }
        }

        // ---- Engine and clutch ----
        let total_ratio = self.gear_ratio() * self.params.final_drive;
        let p = &self.params;
        let coupled_rpm = (driven_omega * total_ratio).abs() * to_rpm;
        self.shifting = self.shift_timer > 0.0;
        // The clutch slips to keep the engine above stall, and on a launch it
        // keeps slipping until the wheels catch up with the revving engine.
        let slip_until = if throttle > 0.05 { self.rpm.min(p.launch_rpm) - 100.0 } else { 0.0 };
        let slipping = coupled_rpm < (p.idle_rpm * 1.4).max(slip_until);
        let target_rpm = if slipping {
            coupled_rpm.max(p.idle_rpm + throttle * (p.launch_rpm - p.idle_rpm))
        } else {
            coupled_rpm
        };
        if slipping || self.shifting {
            self.rpm += (target_rpm - self.rpm) * (1.0 - (-dt * 14.0).exp());
        } else {
            self.rpm = target_rpm;
        }
        self.rpm = self.rpm.clamp(p.idle_rpm * 0.8, p.redline_rpm + 300.0);

        // ---- Drift state (arcade drift assist) ----
        // Heavy and high-downforce cars hold less angle (an F1 car or an armoured truck can be
        // kicked sideways but doesn't hang there like a coupe).
        let driftable = ((1.0 / (1.0 + 0.22 * p.downforce_cla)) * (1.0 - ((p.mass - 1_700.0) / 2_000.0).clamp(0.0, 0.4))).clamp(0.4, 1.0);
        let fwd_ok = self.gear > 0 && self.forward_speed > 5.0;
        // Two- and three-wheelers slide their own way (see `ride_control`).
        let drift_assist = if kind == Ride::Car { p.drift_assist } else { 0.0 };
        let was_dir = self.drift_dir;
        if drift_assist > 0.0 && input.handbrake && fwd_ok && speed > 9.0 {
            if self.drift_dir == 0.0 {
                // The way the driver steers, else the way the car is already turning.
                self.drift_dir = if steer_in.abs() > 0.15 {
                    -steer_in.signum()
                } else if self.yaw_rate.abs() > 0.08 {
                    self.yaw_rate.signum()
                } else {
                    0.0
                };
            }
            if self.drift_dir != 0.0 {
                self.drift = 1.0;
                self.drift_lift = 0.0;
                self.drift_age = 0.0;
            }
        } else if drift_assist > 0.0 && !p.esc && fwd_ok && speed > 10.0 && throttle > 0.5 && self.drift == 0.0
            && self.body_slip.abs() > 0.2 && self.yaw_rate * self.body_slip < 0.0
        {
            // Assists off: a slide the throttle started is a drift too.
            self.drift_dir = self.yaw_rate.signum();
            self.drift = 1.0;
            self.drift_age = 1.0;
        }
        // Drift angle: how far the tail is out, + = into the drift's turn.
        let drift_angle = -self.body_slip * self.drift_dir;
        if self.drift_dir != was_dir {
            self.drift_prev_angle = drift_angle;
        }
        let drift_rate = (drift_angle - self.drift_prev_angle) / dt.max(1e-4);
        self.drift_prev_angle = drift_angle;
        if self.drift > 0.0 && !input.handbrake {
            // Lifting off, or countersteering hard, for a moment ends it.
            let into = -steer_in * self.drift_dir;
            // (Hands off with a light foot counts as lifting: the car straightens up.)
            let lifting = throttle < 0.35 || into < -0.5 || (into < 0.1 && throttle < 0.6);
            self.drift_lift = if lifting { self.drift_lift + dt } else { 0.0 };
            // Just after the kick the tail is still swinging out (slowly, on a front-driver).
            self.drift_age += dt;
            let swinging = self.drift_age < 0.45 && drift_angle > -0.05;
            let holding = fwd_ok && speed > 5.0 && (drift_angle > 0.07 || swinging) && drift_angle < 1.6 && self.drift_lift < 0.6;
            self.drift = if holding { (self.drift + dt * 4.0).min(1.0) } else { (self.drift - dt * 2.5).max(0.0) };
        }
        if self.drift <= 0.0 {
            self.drift = 0.0;
            self.drift_dir = 0.0;
            self.drift_lift = 0.0;
        }
        let drift_k = self.drift * drift_assist;

        // ---- ESC: brake the outer front wheel when the rear steps out ----
        // Stands down in a drift the driver started.
        let mut esc_brake = [0.0f32; 4];
        let mut esc_throttle = 1.0;
        self.esc_active = false;
        if p.esc && kind == Ride::Car && drift_k < 0.99 && speed > 5.0 && self.yaw_rate * self.body_slip < 0.0 {
            let excess = (self.body_slip.abs() - 0.10) * (1.0 - drift_k);
            if excess > 0.0 {
                let outer_front = if self.yaw_rate > 0.0 { FR } else { FL };
                esc_brake[outer_front] = (excess * 9_000.0).min(1_600.0);
                // Trims the power, never kills it: the car keeps pulling out of the slide.
                esc_throttle = (1.0 - excess * 3.0).clamp(0.55, 1.0);
                self.esc_active = true;
            }
        }

        let engine_torque = if self.shifting || self.rpm > p.redline_rpm {
            0.0
        } else if throttle > 0.02 {
            torque_curve(p, self.rpm) * throttle * self.tc_scale * esc_throttle * self.power_scale
        } else if !slipping {
            -p.engine_brake * (self.rpm / p.redline_rpm)
        } else {
            0.0
        };
        self.engine_load = engine_torque / p.peak_torque;
        self.applied_throttle = throttle;
        self.applied_brake = brake;
        let axle_torque = engine_torque * total_ratio * p.drivetrain_efficiency;
        // With the clutch engaged the engine's inertia is felt at the wheels.
        let reflected =
            if slipping || self.shifting { 0.0 } else { p.engine_inertia * total_ratio * total_ratio / driven_count };

        // ---- Steering: speed-sensitive lock, countersteer assist, rate limit ----
        let wheelbase = (p.wheel_mounts[FL].z - p.wheel_mounts[RL].z).max(0.8);
        let mu = self.tire.mu * p.grip_scale;
        let lock = p.max_steer * lerp(1.0, p.high_speed_steer_factor, (speed / 38.0).clamp(0.0, 1.0));
        let slide = (self.body_slip.abs() - 0.04).max(0.0).copysign(self.body_slip);
        let assist = if speed > 3.0 { slide * p.countersteer_assist } else { 0.0 };
        let mut target = (-steer_in * lock + assist).clamp(-p.max_steer, p.max_steer);
        if p.steer_assist > 0.0 && self.forward_speed > 6.0 {
            // Slip-angle steering: keep the front wheels within their peak slip angle of the way
            // the front axle is actually travelling. More lock than that only scrubs the fronts
            // (and then grips again with a snap); and when the rear steps out, the travel
            // direction swings and the wheels follow it: the car countersteers itself.
            let front_arm = p.wheel_mounts[FL].z - p.com_offset.z;
            let v_lat = linvel.dot(left) + self.yaw_rate * front_arm;
            let travel = v_lat.atan2(self.forward_speed);
            let lim = self.tire.peak_slip_angle * 1.1;
            let limited = target.clamp(travel - lim, travel + lim);
            // Fades in from 6 to 12 m/s: parking and tight junctions keep the full lock.
            let k = p.steer_assist * ((self.forward_speed - 6.0) / 6.0).clamp(0.0, 1.0);
            target = lerp(target, limited, k);
        }
        // The rack also slows down at speed (assisted only), so a keyboard tap at 120 km/h eases
        // the car over instead of flicking it.
        let rate = p.steer_rate * lerp(1.0, 0.55, p.steer_assist * ((speed - 8.0) / 30.0).clamp(0.0, 1.0));
        let ride_in = RideInput { steer: steer_in, throttle, brake, handbrake: input.handbrake, dt };
        let (mut target, mut max_delta) = (target, rate * dt);
        if kind == Ride::Bike {
            target = self.bike_steer(body, &ride_in);
            // The bar follows the lean; only the hand on it at a crawl has a rate.
            max_delta = 7.0 * dt;
        }
        if kind == Ride::Trike {
            // Round a junction the driver keeps all three wheels down; only from ~30 km/h does a
            // hard pull on the bar ask for more than that.
            let lat = 9.81 * lerp(0.55, 1.1, ((self.forward_speed - 7.5) / 3.0).clamp(0.0, 1.0));
            let most = (lat * wheelbase / (speed * speed).max(0.5)).atan();
            target = target.clamp(-most, most);
        }
        let p = &self.params;
        self.steer_angle += (target - self.steer_angle).clamp(-max_delta, max_delta);

        // ---- Suspension probes ----
        // Each wheel casts a few rays straight down (along the chassis' up): one under the hub and
        // two ahead of and behind it, offset along the heading. A ray at offset d finds ground the
        // wheel's circle would touch, so the hub can sit no lower than that hit plus the half-chord
        // √(r² − d²) above it; the highest such limit is the spring length. All rays start
        // `PROBE_UP` above the hard point.
        let filter = QueryFilter::default().exclude_rigid_body(self.body).exclude_sensors();
        let qp = world.query_pipeline_with_filter(filter);
        let r = p.wheel_radius;
        // (spring length (may be < 0: ground above the hard point), normal, surface)
        let mut hits: [Option<(f32, Vector, Surface)>; 4] = [None; 4];
        for (i, mount) in p.wheel_mounts.iter().enumerate() {
            let hard = pose.transform_point(*mount);
            let mut best: Option<(f32, Vector, Surface)> = None;
            for (k, f) in PROBES.iter().enumerate() {
                let d = f * r;
                let chord = (r * r - d * d).sqrt();
                let ray = Ray::new(hard + fwd * d + up * PROBE_UP, -up);
                let Some((h, hit)) = qp.cast_ray_and_get_normal(&ray, PROBE_UP + p.susp_rest + chord, true) else { continue };
                // Offset rays only count on ground the hub ray can't see (a lip or kerb ahead):
                // on a flat road or a smooth slope the hub ray decides.
                let len = hit.time_of_impact - PROBE_UP - chord;
                // Ground well above the fully compressed wheel is a wall or a ramp's side, not
                // a step a tyre can climb (a kerb is): the body meets it instead.
                if len < -0.6 * r {
                    continue;
                }
                let better = match best {
                    None => true,
                    Some((b, ..)) => len < b - if k == 0 { 0.0 } else { 0.004 },
                };
                if better {
                    let surface = world.colliders.get(h).map(|c| Surface::from_u128(c.user_data & 0xff)).unwrap_or(Surface::Asphalt);
                    // A ray fired from inside a solid reports a zero normal.
                    let n = if hit.normal.length_squared() > 0.5 { hit.normal } else { up };
                    best = Some((len, n, surface));
                }
            }
            hits[i] = best;
        }

        // ---- Springs, dampers, bump stops, anti-roll bars ----
        // Dampers scale with each corner's spring and mass, so every car has the damping ratio the
        // default one has (a 2.1 t SUV on stiff springs doesn't float and bounce; a 700 kg auto
        // on soft ones isn't stuck to the road).
        let corner_masses = ride::corner_masses(p);
        let ride_damping = ride::damping(kind);
        let mut fz = [0.0f32; 4];
        let mut contact_at = [Vector::ZERO; 4];
        for i in 0..4 {
            let corner_mass = corner_masses[i];
            let w = &mut self.wheels[i];
            let Some((raw_len, normal, surface)) = hits[i] else {
                w.contact = false;
                w.prev_contact = false;
                w.prev_rise = 0.0;
                w.step = 0.0;
                w.susp_len = (w.susp_len + dt * 2.5).min(p.susp_rest);
                w.compression = p.susp_rest - w.susp_len;
                continue;
            };
            // Shaft speed: how fast the hard point closes on the ground plane along the strut,
            // from its velocity, not a frame-to-frame difference (which spikes on the first
            // contact frame). Measured against the ground's normal, so a pitched car driving fast
            // over flat ground doesn't read its forward speed as suspension movement.
            let hard = pose.transform_point(p.wheel_mounts[i]);
            let comp_vel = -body.velocity_at_point(hard).dot(normal) / up.dot(normal).max(0.3);
            // A sudden jump in how fast the ground rises under the wheel (a kerb face, a step, the
            // lip of a ramp) is taken up over a few hundredths of a second. A steady climb (a
            // slope) rises the same amount every step and is followed exactly.
            let rise = if w.prev_contact { (w.prev_len - raw_len) - comp_vel * dt } else { 0.0 };
            let jump = rise - w.prev_rise;
            if jump > 0.008 {
                w.step += jump;
            }
            w.prev_rise = rise.max(0.0);
            w.step = (w.step * (-STEP_TAKEUP * dt).exp()).min(0.25);
            w.prev_len = raw_len;
            w.prev_contact = true;
            let len = raw_len + w.step;
            if len > p.susp_rest {
                // The probe ahead found ground the hub can't reach yet.
                w.contact = false;
                w.susp_len = p.susp_rest;
                w.compression = 0.0;
                hits[i] = None;
                continue;
            }
            w.contact = true;
            w.surface = surface;
            let compression = p.susp_rest - len; // > susp_rest: past the bump stop
            w.susp_len = len.max(0.0);
            w.compression = compression.min(p.susp_rest);
            contact_at[i] = hard - up * (w.susp_len + r);
            let spring = if i < RL { p.spring_front } else { p.spring_rear };
            let dscale = if kind == Ride::Car {
                damper_scale(spring, corner_mass)
            } else {
                (spring * corner_mass).sqrt() / (32_000.0f32 * 300.0).sqrt() * ride_damping
            };
            let travel = compression / p.susp_rest;
            let damper = if comp_vel > 0.0 {
                digressive_damper(p.damp_bump * dscale, 0.3, comp_vel)
            } else {
                // Rebound gets much stiffer deep in the travel (a hydraulic rebound stop): after a
                // landing or a ramp the springs let the body back up instead of throwing it.
                let deep = 1.0 + 2.5 * ((travel - 0.45) / 0.55).clamp(0.0, 1.0).powi(2);
                digressive_damper(p.damp_rebound * dscale * deep, 0.7 + 0.3 * (deep - 1.0) / 2.5, comp_vel)
            };
            // Progressive bump stop over the last 20% of travel. Rubber has high hysteresis: it
            // pushes back far less on the way out than it took in.
            let bump_depth = (travel - 0.8).clamp(0.0, 0.2);
            // Sized by the corner's mass (~12 g at full travel), not the spring: a stiffly sprung
            // light car would otherwise land on a bump stop that throws it back up.
            let bump_spring = (bump_depth * 5.0).powi(2) * corner_mass * 120.0;
            let elastic = spring * compression.min(p.susp_rest * 1.3) + if comp_vel > 0.0 { bump_spring } else { bump_spring * 0.2 };
            let mut viscous = damper + if comp_vel > 0.0 { comp_vel * p.damp_bump * dscale * 1.5 * bump_depth * 5.0 } else { 0.0 };
            // Near the end of travel the wheel stops the corner instead of bouncing it: an
            // inelastic catch that takes out a growing share of the closing speed each step, so
            // a hard landing ends on the bump stops, not on the chassis.
            let catch = ((travel - 0.85) / 0.15).clamp(0.0, 1.0);
            if catch > 0.0 && comp_vel > 0.0 {
                viscous += 0.6 * catch * corner_mass * comp_vel / dt;
            }
            // Damping only ever slows the shaft: in one step it may at most stop the corner's
            // closing speed, never throw it back the other way (that would be a bounce).
            if comp_vel > 0.0 {
                viscous = viscous.min((corner_mass * comp_vel / dt - elastic).max(0.0));
            }
            fz[i] = elastic + viscous;
        }
        for (l, r, k) in [(FL, FR, p.arb_front), (RL, RR, p.arb_rear)] {
            let f = k * (self.wheels[l].compression - self.wheels[r].compression);
            if self.wheels[l].contact {
                fz[l] += f;
            }
            if self.wheels[r].contact {
                fz[r] -= f;
            }
        }

        // ---- Brake torque and tire frame per wheel ----
        let mut brake_t = [0.0f32; 4];
        // (heading on the ground, left on the ground, v_long, v_lat, μ·Fz)
        // A bike whose back wheel has come up under braking eases the front brake.
        let stoppie = kind == Ride::Bike && hits[RL].is_none() && hits[FL].is_some();
        let mut frame = [(Vector::ZERO, Vector::ZERO, 0.0f32, 0.0f32, 0.0f32); 4];
        for i in 0..4 {
            let bias = if i < RL { p.brake_bias } else { 1.0 - p.brake_bias };
            brake_t[i] = brake * p.brake_torque * bias * 0.5 + esc_brake[i];
            if stoppie {
                brake_t[i] *= 0.4;
            }
            if input.handbrake && i >= RL {
                brake_t[i] = brake_t[i].max(p.handbrake_torque);
            }
            // At a crawl the handbrake parks the car: the fronts help so it stops, not slides.
            if input.handbrake && i < RL && speed < 4.0 {
                brake_t[i] = brake_t[i].max(p.handbrake_torque * 0.4 * (1.0 - speed / 4.0));
            }
            fz[i] = fz[i].max(0.0);
            self.wheels[i].load = fz[i];
            let Some((_, normal, surface)) = hits[i] else { continue };
            let contact = contact_at[i];
            let steer = if i < RL { self.steer_angle } else { 0.0 };
            let heading = Rotation::from_axis_angle(up, steer) * fwd;
            let dir = (heading - normal * heading.dot(normal)).normalize_or_zero();
            let side = normal.cross(dir);
            let v = body.velocity_at_point(contact);
            let axle_grip = if i < RL { 1.0 } else { p.rear_grip_scale };
            let sg = self.tire.surface_grip;
            let surf_grip = match surface {
                Surface::Asphalt | Surface::Kerb => lerp(sg[surface as usize], sg[Surface::WetAsphalt as usize], self.wetness),
                Surface::WetAsphalt => sg[Surface::WetAsphalt as usize] * (1.0 - 0.1 * self.wetness),
                _ => sg[surface as usize] * (1.0 - 0.22 * self.wetness),
            };
            let max_force = self.tire.mu * p.grip_scale * axle_grip * surf_grip * fz[i];
            frame[i] = (dir, side, v.dot(dir), v.dot(side), max_force);
        }

        if kind != Ride::Car {
            let grip: f32 = frame.iter().map(|f| f.4).sum();
            self.ride_grip(grip, fz.iter().sum());
        }
        let p = &self.params;

        // ---- Wheel spin against the tire: sub-stepped, implicit ----
        let h = dt / SUBSTEPS as f32;
        let mut fx_sum = [0.0f32; 4];
        let mut fy_sum = [0.0f32; 4];
        let mut drive_t = [0.0f32; 4];
        let mut abs_hit = false;
        for _ in 0..SUBSTEPS {
            split_drive_torque(p, &self.wheels, axle_torque, h, &mut drive_t);
            for i in 0..4 {
                let w = &mut self.wheels[i];
                let inertia = p.wheel_inertia + if driven[i] { reflected } else { 0.0 };
                let (_, _, v_long, v_lat, max_force) = frame[i];
                let tb = brake_t[i] * w.abs_scale;
                let mut omega = w.omega;
                if !w.contact {
                    omega += h * drive_t[i] / inertia;
                    omega *= 1.0 - h * 0.5; // bearing drag
                } else {
                    let alpha = v_lat.atan2(v_long.abs().max(ALPHA_V_MIN));
                    let den = v_long.abs().max((omega * r).abs()).max(SLIP_V_MIN);
                    // Secant stiffness of the tire around the current slip keeps the
                    // implicit solve consistent with the non-linear curve.
                    let k0 = (omega * r - v_long) / den;
                    let initial = 2.0 * max_force / self.tire.peak_slip_ratio;
                    let (fx0, _, _) = combined_force(&self.tire, k0, alpha, max_force);
                    let stiff = if k0.abs() > 1e-4 { (fx0 / k0).clamp(0.0, initial) } else { initial };
                    let c = h * r * stiff / (inertia * den);
                    omega = (omega + h * drive_t[i] / inertia + c * v_long) / (1.0 + c * r);
                }
                // Brakes: friction torque that can stop, but never reverse, the wheel.
                let db = tb * h / inertia;
                omega = if omega.abs() <= db { 0.0 } else { omega - omega.signum() * db };
                w.omega = omega;
                if !w.contact {
                    w.slip_ratio = 0.0;
                    w.slip_angle = 0.0;
                    w.slip_norm = 0.0;
                    continue;
                }
                let alpha = v_lat.atan2(v_long.abs().max(ALPHA_V_MIN));
                let den = v_long.abs().max((omega * r).abs()).max(SLIP_V_MIN);
                let kappa = (omega * r - v_long) / den;
                let (fx, fy, s) = combined_force(&self.tire, kappa, alpha, max_force);
                fx_sum[i] += fx;
                fy_sum[i] += fy;
                w.slip_ratio = kappa;
                w.slip_angle = alpha;
                w.slip_norm = s;
                // ABS: release a wheel that is locking, re-apply once it rolls again.
                // (slip is measured against the direction of travel, so this also
                // works when rolling backwards)
                let locking = kappa * v_long.signum() < -self.tire.peak_slip_ratio * 1.15;
                // The bike's ABS is on the front wheel only: a hard stop skids the rear a little.
                let abs = if kind == Ride::Bike { i < RL } else { p.abs };
                if abs && tb > 0.0 && brake > 0.05 && locking {
                    w.abs_scale = (w.abs_scale - h * 35.0).max(0.1);
                    abs_hit = true;
                } else {
                    w.abs_scale = (w.abs_scale + h * 12.0).min(1.0);
                }
            }
        }
        self.abs_active = abs_hit;

        // ---- Traction control: trim torque while driven wheels over-spin ----
        // Aims for slip just past the grip peak, cutting harder the further over it is.
        let worst_spin = (0..4)
            .filter(|&i| driven[i] && self.wheels[i].contact)
            .map(|i| self.wheels[i].slip_ratio * total_ratio.signum() / self.tire.peak_slip_ratio)
            .fold(0.0f32, f32::max);
        // In a drift the rears may spin well past the peak: that wheelspin is what holds the slide.
        let excess = worst_spin - (1.25 + 2.5 * drift_k);
        if p.tc && excess > 0.0 && throttle > 0.1 && !self.shifting {
            self.tc_scale = (self.tc_scale - dt * (2.0 + 12.0 * excess)).max(0.35);
            self.tc_active = true;
        } else {
            self.tc_scale = (self.tc_scale + dt * 3.0).min(1.0);
            self.tc_active = false;
        }

        // ---- Apply forces ----
        // Roll-over guard (with the yaw assist): once a tall car has rolled past ~6° on the road,
        // its tyres' sideways push is moved up towards the centre of mass, so it loses the
        // leverage to tip further: it lifts a wheel and drops back instead of flipping.
        let roll = left.y.clamp(-1.0, 1.0).asin(); // + = left side up
        let tip_guard = p.yaw_assist * ((roll.abs() - 0.1) / 0.12).clamp(0.0, 1.0) * 0.9;
        let (mut roll_influence, mut hold) = (p.roll_influence.max(tip_guard), p.yaw_assist);
        let (grip_front, grip_rear) = (hits[FL].is_some(), hits[RL].is_some() || hits[RR].is_some());
        match kind {
            Ride::Car => {}
            // Only pitch is left to it: the rider takes care of roll.
            Ride::Bike => roll_influence = 0.5,
            // The tyres' push at the road tips it for real; on two wheels the driver balances
            // it, whatever the assists, for as long as he can hold it.
            Ride::Trike => {
                hold = self.trike_hold(roll, dt);
                roll_influence = 0.0;
            }
        }
        let p = &self.params;
        let mut impulses: [Option<(Vector, Vector)>; 8] = [None; 8];
        for i in 0..4 {
            let w = &mut self.wheels[i];
            w.spin = (w.spin + w.omega * dt).rem_euclid(TAU);
            let Some((_, normal, surface)) = hits[i] else {
                w.fx = 0.0;
                w.fy = 0.0;
                continue;
            };
            let contact = contact_at[i];
            let (dir, side, v_long, v_lat, _) = frame[i];
            let corner_mass = corner_masses[i];
            // Rolling resistance ∝ load, faded in at walking pace so a parked car rests.
            let rolling = p.rolling_resistance * surface.rolling_factor() * fz[i] * (v_long / 0.5).tanh();
            let mut fx = fx_sum[i] / SUBSTEPS as f32 - rolling;
            let mut fy = fy_sum[i] / SUBSTEPS as f32;
            // A resisting force never pushes harder than it takes to stop the motion
            // this step (keeps a parked or crawling car from jittering). Drive force
            // is exempt: at rest, noise in v_long would otherwise cancel it.
            let stop_long = v_long.abs() * corner_mass / dt;
            let driving = drive_t[i] * fx > 0.0;
            if fx * v_long < 0.0 && !driving {
                fx = fx.clamp(-stop_long, stop_long);
            }
            let stop_lat = v_lat.abs() * corner_mass / dt;
            fy = fy.clamp(-stop_lat, stop_lat);
            w.fx = fx;
            w.fy = fy;
            let rel = contact - com;
            let tire_point = contact - up * rel.dot(up) * roll_influence;
            impulses[i * 2] = Some((normal * fz[i] * dt, contact));
            impulses[i * 2 + 1] = Some(((dir * fx + side * fy) * dt, tire_point));
        }

        let air = 0.5 * 1.2;
        let drag = -linvel * speed * air * p.drag_cda;
        let downforce = -up * air * p.downforce_cla * self.forward_speed * self.forward_speed;
        let all_air = hits.iter().all(Option::is_none);
        let grounded = hits.iter().filter(|h| h.is_some()).count();
        self.air_time = if all_air { self.air_time + dt } else { 0.0 };
        let air_stabilize = if kind == Ride::Car { p.air_stabilize } else { p.air_stabilize.max(2.5) };
        // Yaw assist: the yaw rate the steering asks for (bicycle model, capped by grip); any
        // rotation beyond it is bled off. It only ever slows the car's rotation, never adds to it.
        self.yaw_assist_fade = if input.handbrake { 0.0 } else { (self.yaw_assist_fade + dt * 1.6).min(1.0) };
        let yaw_gain = if kind == Ride::Bike { 0.0 } else { p.yaw_assist } * self.yaw_assist_fade * (1.0 - drift_k) * if grounded >= 2 && speed > 4.0 { 5.0 } else { 0.0 };
        let yaw_target = {
            let ideal = self.forward_speed * self.steer_angle.tan() / wheelbase;
            let cap = mu * 9.81 / speed.max(1.0);
            ideal.clamp(-cap, cap)
        };

        let body = world.bodies.get_mut(self.body).unwrap();
        let mut roll_torque = 0.0;
        for imp in impulses.iter().flatten() {
            body.apply_impulse_at_point(imp.0, imp.1, true);
            roll_torque += (imp.1 - com).cross(imp.0).dot(fwd);
        }
        body.apply_impulse((drag + downforce) * dt, true);

        if yaw_gain > 0.0 {
            let w = body.angvel();
            let wy = w.dot(up);
            let excess = wy - yaw_target;
            if wy * excess > 0.0 {
                body.set_angvel(w - up * excess * (1.0 - (-yaw_gain * dt).exp()), true);
            }
        }

        // Drift assist: eases the car towards the drift angle the steering and throttle ask for
        // (steering into the turn on full throttle ~31°, half into it ~18°, wheel centred ~3°:
        // the car straightens up) as a yaw acceleration, capped well below what the tyres do,
        // so the throttle and the wheel still drive the slide.
        // Past ~60° (higher while the handbrake pivots it round a hairpin) a guard pulls the
        // tail back instead of letting it spin.
        if drift_k > 0.0 && grounded >= 2 && speed > 5.0 {
            let into = (-steer_in * self.drift_dir).clamp(-1.0, 1.0);
            let guard = if input.handbrake { 1.45 } else { 0.5 + 0.55 * driftable };
            let mut acc = 0.0;
            if !input.handbrake {
                let target = driftable * (0.05 + 0.40 * into.max(0.0) + 0.2 * (throttle - 0.5) * into.max(0.0)).max(0.0);
                acc += 5.0 * (target - drift_angle) - 2.2 * drift_rate;
            }
            if drift_angle > guard {
                acc -= 14.0 * (drift_angle - guard) + 2.0 * drift_rate.max(0.0);
            }
            let acc = acc.clamp(-7.0, 7.0) * drift_k;
            let w = body.angvel();
            body.set_angvel(w + up * (self.drift_dir * acc * dt), true);
        }

        // ...and its roll rate away from upright is damped, so a kerb or a flick doesn't throw
        // it over either. Not in the air (the air stabilizer handles that).
        let over = roll.abs() - 0.12;
        if kind != Ride::Bike && hold > 0.0 && grounded >= 1 && over > 0.0 && roll.abs() < 1.2 {
            let w = body.angvel();
            // Spin about the heading: positive lifts the left side (+X turns towards +Y).
            let wr = w.dot(fwd);
            if wr * roll > 0.0 {
                let k = hold * (over / 0.12).min(1.0);
                body.set_angvel(w - fwd * wr * (1.0 - (-10.0 * k * dt).exp()), true);
            }
        }

        if kind != Ride::Car {
            let up_on_two = kind == Ride::Trike && roll.abs() > 0.15 && if roll > 0.0 { hits[RL].is_none() } else { hits[RR].is_none() };
            self.ride_control(body, &ride_in, roll_torque, (grip_front, grip_rear), if up_on_two { hold } else { 0.0 });
        }

        // In the air: bleed off pitch/roll spin (yaw is left alone) and, in a real jump (not
        // a hop over a bump), turn the car level so it lands on its wheels.
        if all_air && air_stabilize > 0.0 {
            let w = body.angvel();
            let yaw = up * w.dot(up);
            let keep = (-air_stabilize * dt).exp();
            let level = ((self.air_time - 0.12) * 4.0).clamp(0.0, 1.0) * air_stabilize * 1.1;
            // Rotation axis and angle from the car's up to world up (pitch and roll only).
            let axis = up.cross(Vector::Y);
            let s = axis.length();
            let want = if s > 1e-4 { axis * (s.asin().min(0.9) * level / s) } else { Vector::ZERO };
            body.set_angvel(yaw + want + (w - yaw - want) * keep, true);
        }
    }
}

/// Splits axle torque between driven wheels through the differential(s).
fn split_drive_torque(p: &CarParams, wheels: &[WheelState; 4], total: f32, h: f32, out: &mut [f32; 4]) {
    *out = [0.0; 4];
    let (front, rear) = match p.drive {
        Drive::Fwd => (Some(total), None),
        Drive::Rwd => (None, Some(total)),
        Drive::Awd => (Some(total * p.awd_front_share), Some(total * (1.0 - p.awd_front_share))),
    };
    for (l, r, t) in [(FL, FR, front), (RL, RR, rear)] {
        // An undriven axle has no differential: its wheels turn freely.
        let Some(t) = t else { continue };
        let dw = wheels[l].omega - wheels[r].omega;
        // The most coupling torque that can't overshoot equal speeds in one sub-step.
        let max_couple = p.wheel_inertia / (2.0 * h) * dw.abs();
        let transfer = match p.diff {
            Diff::Open => 0.0,
            // Clutch-pack LSD: locks up to a fraction of input torque, plus preload.
            Diff::Lsd => {
                let cap = (t.abs() + 40.0) * p.lsd_lock;
                (dw * 250.0 * p.lsd_lock).clamp(-cap, cap).clamp(-max_couple, max_couple)
            }
            Diff::Locked => max_couple.copysign(dw),
        };
        out[l] = t * 0.5 - transfer;
        out[r] = t * 0.5 + transfer;
    }
}

/// Chassis collision shape: the body box with its plan-view corners cut, and the underside
/// rising from just outside each axle to the bumpers (approach and departure angles), so the
/// nose slides up a ramp or over a kerb instead of digging in, and glancing hits slide off.
fn chassis_collider(p: &CarParams) -> ColliderBuilder {
    if p.ride == Ride::Bike {
        return ride::bike_collider(p);
    }
    let he = p.half_extents;
    let (x, y, z) = (he.x, he.y, he.z);
    let c = (x * 0.25).min(0.2);
    // An auto's floor sits higher: up on two wheels, its edge must clear the road.
    let floor = if p.ride == Ride::Trike { -y + 0.12 } else { -y };
    let zf = (p.wheel_mounts[FL].z + p.wheel_radius * 0.6).min(z - 0.05);
    let zr = (p.wheel_mounts[RL].z - p.wheel_radius * 0.6).max(-z + 0.05);
    // ~24° from the axle to the bumper, at most 90% of the body's height.
    let lift_f = ((z - zf) * 0.45).min(y * 1.8);
    let lift_r = ((zr + z) * 0.4).min(y * 1.8);
    let mut pts: Vec<Vector> = Vec::with_capacity(20);
    for sx in [-1.0, 1.0] {
        for sz in [-1.0f32, 1.0] {
            pts.push(Vector::new(sx * (x - c), y, sz * z));
            pts.push(Vector::new(sx * x, y, sz * (z - c)));
            let lift = if sz > 0.0 { lift_f } else { lift_r };
            pts.push(Vector::new(sx * (x - c), floor + lift, sz * z));
            pts.push(Vector::new(sx * x, floor + lift * 0.85, sz * (z - c)));
        }
        pts.push(Vector::new(sx * x, floor, zf));
        pts.push(Vector::new(sx * x, floor, zr));
    }
    if p.ride == Ride::Trike {
        // The canopy: what it lands on when it goes over.
        for (rx, rz) in [(-1.0, 0.3), (1.0, 0.3), (-1.0, -0.92), (1.0, -0.92)] {
            pts.push(Vector::new(rx * (x - 0.06), y + 0.8, rz * z));
        }
    }
    ColliderBuilder::convex_hull(&pts).unwrap_or_else(|| ColliderBuilder::cuboid(x, y, z))
}

/// Damper rate multiplier giving a corner the default car's damping ratio (ζ ∝ c / √(k·m)).
#[inline]
fn damper_scale(spring: f32, corner_mass: f32) -> f32 {
    ((spring * corner_mass).sqrt() / (32_000.0f32 * 300.0).sqrt()).clamp(0.5, 2.0)
}

fn mass_properties(p: &CarParams) -> MassProperties {
    let he = p.half_extents;
    let m = p.mass;
    let (w, h, l) = (he.x * 2.0, he.y * 2.0 + 0.6, he.z * 2.0);
    let inertia = Vector::new(m * (h * h + l * l) / 12.0, m * (w * w + l * l) / 12.0, m * (w * w + h * h) / 12.0);
    MassProperties::new(p.com_offset, m, inertia)
}

/// Piecewise-linear torque curve: 55% at idle, peak, 82% at redline.
fn torque_curve(p: &CarParams, rpm: f32) -> f32 {
    let f = if rpm <= p.idle_rpm {
        0.55
    } else if rpm <= p.peak_torque_rpm {
        lerp(0.55, 1.0, (rpm - p.idle_rpm) / (p.peak_torque_rpm - p.idle_rpm))
    } else {
        lerp(1.0, 0.82, ((rpm - p.peak_torque_rpm) / (p.redline_rpm - p.peak_torque_rpm)).min(1.0))
    };
    p.peak_torque * f
}

/// Real dampers are digressive: full rate at low shaft speed (body control),
/// a much flatter slope above the knee (so landings and kerbs don't kick).
#[inline]
fn digressive_damper(c: f32, high_speed_slope: f32, v: f32) -> f32 {
    const KNEE: f32 = 0.12;
    let a = v.abs();
    let f = if a <= KNEE { c * a } else { c * KNEE + c * high_speed_slope * (a - KNEE) };
    f.copysign(v)
}

#[inline]
fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
