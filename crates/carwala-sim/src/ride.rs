//! Two- and three-wheelers.
//!
//! Both run on the same wheel, tyre and engine code as cars (`vehicle.rs`), with the wheels laid
//! out for real: the bike's two pairs sit on its centre line (one front, one rear contact), the
//! auto-rickshaw's front pair does (one front wheel, two at the back). What a car doesn't need is
//! here:
//!
//! - **Bike**: the chassis really leans. The rider picks a lean angle from the handlebar and the
//!   speed, the lean is eased towards it, and at speed the *lean* steers the front wheel (at a
//!   crawl the bar does). Balance never runs out in normal riding; a hard crash knocks it down.
//! - **Trike**: top-heavy, so a fast tight turn lifts the inside rear wheel. The driver balances
//!   it there; holding it for too long at speed runs out of balance and it goes over.
//! - **Falls**: down, sliding and tumbling as a loose body, then picked up onto the wheels again.

use crate::vehicle::{CarParams, Vehicle, FL, RL};
use rapier3d::prelude::*;

const G: f32 = 9.81;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ride {
    Car = 0,
    Bike = 1,
    Trike = 2,
}

/// Most a bike leans, rad (41°).
const LEAN_MAX: f32 = 0.716;
/// A collision that takes this much off a bike's speed in an instant (m/s) puts it down.
const BIKE_FALL_DV: f32 = 10.0;
/// Past this tilt (rad) it's going over whatever the rider does.
const BIKE_FALL_TILT: f32 = 1.15;
const TRIKE_FALL_TILT: f32 = 0.95;
/// Seconds the auto stays balanced on two wheels in an all-out turn before it goes over.
const TRIKE_BALANCE: f32 = 2.6;
/// The angle it is balanced at, rad (17°).
const TRIKE_TWO_WHEEL: f32 = 0.3;
/// Lifting a fallen ride back onto its wheels takes this long, s.
const PICKUP: f32 = 0.5;

/// Runtime state of a two- or three-wheeler (unused by cars).
#[derive(Clone, Copy, Debug, Default)]
pub struct RideState {
    /// Down after a crash: seconds since the fall. 0 = riding.
    pub down: f32,
    /// Being picked up: 0..1. 0 = not yet.
    pub pickup: f32,
    /// Seconds spent slow while down.
    slow: f32,
    from: Option<Pose>,
    to: Option<Pose>,
    /// Roll angle, + = leaning right (left side up), and the angle the rider is after.
    pub lean: f32,
    pub lean_want: f32,
    /// Steering the lean calls for (rad, + = right), without the counter-steer flick.
    steer: f32,
    /// Friction the tyres had last step (μ over all wheels on the ground).
    mu: f32,
    /// Which way the ride is travelling (rad about +Y) and how fast that turns, smoothed.
    course: f32,
    course_rate: f32,
    /// Seconds left in which a standing start can lift the front wheel.
    launch: f32,
    /// Trike: 0 = balanced .. 1 = nothing left to hold it up.
    pub over: f32,
    /// Velocity lost to collisions over the last few hundredths of a second, m/s (fades).
    knock: Vector,
}

impl RideState {
    pub fn is_down(&self) -> bool {
        self.down > 0.0
    }
}

/// Selects the kind of vehicle: sets the parts of the car description the tuning parameters
/// don't reach (gearbox, wheel and flywheel weight, weight distribution).
pub fn set_ride(p: &mut CarParams, ride: Ride) {
    let d = CarParams::default();
    p.ride = ride;
    p.gear_ratios = d.gear_ratios;
    p.reverse_ratio = d.reverse_ratio;
    p.launch_rpm = d.launch_rpm;
    p.peak_torque_rpm = d.peak_torque_rpm;
    p.wheel_inertia = d.wheel_inertia;
    p.com_offset.z = d.com_offset.z;
    match ride {
        Ride::Car => {}
        Ride::Bike => {
            // Five speeds, 350 single: ~20:1 overall in first, ~6:1 in top.
            p.gear_ratios = vec![4.0, 2.6, 1.9, 1.5, 1.24];
            p.reverse_ratio = 3.0;
            p.launch_rpm = 3400.0;
            p.peak_torque_rpm = 4000.0;
            p.wheel_inertia = 0.3;
            p.com_offset.z = -0.03;
        }
        Ride::Trike => {
            p.gear_ratios = vec![4.4, 2.5, 1.62, 1.16];
            p.reverse_ratio = 4.2;
            p.launch_rpm = 2600.0;
            p.peak_torque_rpm = 3000.0;
            p.wheel_inertia = 0.16;
            // The passengers, the engine and the driver's back all sit behind the middle.
            p.com_offset.z = -0.3;
        }
    }
}

/// Lower limit of a tuning parameter for two- and three-wheelers: a 200 kg bike needs far smaller
/// numbers than the lightest car. None = the same limit as cars.
pub fn param_min(key: &str) -> Option<f32> {
    Some(match key {
        "mass" => 120.0,
        "torque" => 5.0,
        "redline" => 3500.0,
        "engine_inertia" => 0.004,
        "spring_f" | "spring_r" => 2_000.0,
        "brake" => 200.0,
        "engine_brake" => 0.0,
        _ => return None,
    })
}

/// Half track at the front and rear for a half track of `t`.
pub fn half_tracks(ride: Ride, t: f32) -> (f32, f32) {
    match ride {
        Ride::Car => (t, t),
        Ride::Bike => (0.0, 0.0),
        Ride::Trike => (0.0, t),
    }
}

/// Mass resting on each wheel, FL FR RL RR.
pub fn corner_masses(p: &CarParams) -> [f32; 4] {
    if p.ride == Ride::Car {
        return [p.mass / 4.0; 4];
    }
    let (zf, zr) = (p.wheel_mounts[FL].z, p.wheel_mounts[RL].z);
    let front = ((p.com_offset.z - zr) / (zf - zr).max(0.1)).clamp(0.1, 0.9);
    let (f, r) = (p.mass * front * 0.5, p.mass * (1.0 - front) * 0.5);
    [f, f, r, r]
}

/// How soft the dampers are against a car's: a bike a little, the auto bounces.
pub fn damping(ride: Ride) -> f32 {
    match ride {
        Ride::Car => 1.0,
        Ride::Bike => 0.85,
        Ride::Trike => 0.5,
    }
}

/// The bike's collision shape: narrow at the bottom so it can lean, wide at the handlebar and
/// the footpegs, which is also what it comes to rest on when it's lying on its side.
pub fn bike_collider(p: &CarParams) -> ColliderBuilder {
    let he = p.half_extents;
    let (y, z) = (he.y, he.z);
    let mut pts = Vec::with_capacity(16);
    for sx in [-1.0f32, 1.0] {
        pts.push(Vector::new(sx * 0.07, -y, z * 0.45));
        pts.push(Vector::new(sx * 0.07, -y, -z * 0.45));
        // Footpegs, handlebar, tail.
        pts.push(Vector::new(sx * 0.17, -y + 0.06, -0.05));
        pts.push(Vector::new(sx * (he.x + 0.05), y + 0.12, z * 0.36));
        pts.push(Vector::new(sx * 0.13, y - 0.02, -z));
        pts.push(Vector::new(sx * 0.07, 0.05, z));
        pts.push(Vector::new(sx * 0.07, -y + 0.22, z));
        pts.push(Vector::new(sx * 0.07, -y + 0.22, -z));
    }
    ColliderBuilder::convex_hull(&pts).unwrap_or_else(|| ColliderBuilder::cuboid(he.x * 0.5, y, z))
}

fn smooth(x: f32) -> f32 {
    let t = x.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// What the ride's rider needs to know about this step.
pub struct RideInput {
    pub steer: f32,
    pub throttle: f32,
    pub brake: f32,
    pub handbrake: bool,
    pub dt: f32,
}

impl Vehicle {
    /// Bike: picks the lean, and the bar angle that goes with it. Returns the front wheel's
    /// target angle (rad, negative = right).
    pub(crate) fn bike_steer(&mut self, body: &RigidBody, i: &RideInput) -> f32 {
        let rot = *body.rotation();
        let (left, fwd) = (rot * Vector::X, rot * Vector::Z);
        let p = &self.params;
        let r = &mut self.ride;
        let v = self.forward_speed;
        let wb = (p.wheel_mounts[FL].z - p.wheel_mounts[RL].z).max(0.5);
        let mu = if r.mu > 0.05 { r.mu } else { self.tire.mu * p.grip_scale };
        // As far over as the road's grip allows (wet and dirt: more upright), a little less
        // on the brakes, which need some of that grip.
        let max = (0.88 * mu).atan().min(LEAN_MAX) * (1.0 - 0.3 * i.brake) * if i.handbrake { 0.6 } else { 1.0 };
        // Slowly, the lean is whatever full use of the bar asks for; faster, the bar asks for a
        // share of the full lean.
        let bar = i.steer.abs() * p.max_steer;
        let crawl = (v * v * bar.tan() / (wb * G)).atan();
        r.lean_want = if self.gear > 0 { crawl.min(i.steer.abs() * max).copysign(i.steer) } else { 0.0 };
        r.lean = left.y.clamp(-1.0, 1.0).asin();
        // The turn the current lean is balanced for: tan φ = v²/(g·R), δ = wheelbase / R.
        let from_lean = (wb * G * r.lean.tan() / (v * v).max(1.0)).atan();
        let k = smooth((v.abs() - 3.0) / 3.5);
        r.steer = (i.steer * p.max_steer * (1.0 - k) + from_lean * k).clamp(-p.max_steer, p.max_steer);
        // Counter-steer: the bar flicks the other way while the bike falls into the turn.
        let roll_rate = body.angvel().dot(fwd);
        let flick = 0.05 * (roll_rate / 2.5).clamp(-1.0, 1.0) * smooth((v - 7.0) / 6.0);
        -(r.steer - flick).clamp(-p.max_steer, p.max_steer)
    }

    /// Called with the tyres' friction budget (Σ μ·Fz and Σ Fz) every step.
    pub(crate) fn ride_grip(&mut self, max_force: f32, load: f32) {
        if load > 50.0 {
            self.ride.mu = max_force / load;
        }
    }

    /// Bike and trike: the rider's part, after the wheel forces are on the body. `roll_torque` is
    /// what those forces put about the heading; `balance` is how well (0..1) the auto's driver holds
    /// it on two wheels right now (0: it's on three).
    pub(crate) fn ride_control(&mut self, body: &mut RigidBody, i: &RideInput, roll_torque: f32, (front, rear): (bool, bool), balance: f32) {
        let rot = *body.rotation();
        let (up, fwd, left) = (rot * Vector::Y, rot * Vector::Z, rot * Vector::X);
        let (dt, v) = (i.dt, self.forward_speed);
        let bike = self.params.ride == Ride::Bike;
        let vel = body.linvel();
        let flat = Vector::new(vel.x, 0.0, vel.z).length();
        let grounded = front || rear;

        // How fast the path itself is turning.
        let course = vel.x.atan2(vel.z);
        let mut dc = course - self.ride.course;
        dc -= (dc / std::f32::consts::TAU).round() * std::f32::consts::TAU;
        self.ride.course = course;
        let rate = if flat > 2.0 { (dc / dt).clamp(-6.0, 6.0) } else { 0.0 };
        self.ride.course_rate += (rate - self.ride.course_rate) * (1.0 - (-25.0 * dt).exp());

        let mut w = body.angvel();
        if bike {
            // Balance: gravity and the tyres' sideways push cancel out about the wheels' line for
            // a rider who gets the lean right; this one does, so only the lean he's after counts.
            // (A torque about the heading leaves the bike's path alone.)
            if grounded {
                body.apply_torque_impulse(-fwd * roll_torque, true);
                w = body.angvel();
                let k = 9.0 - 3.0 * smooth((v - 12.0) / 22.0);
                let acc = (k * k * (self.ride.lean_want - self.ride.lean) - 1.8 * k * w.dot(fwd)).clamp(-32.0, 32.0);
                w += fwd * (acc * dt);
            }
            // Clutch dumped at a standstill (or nitro at low speed): the front comes up for a
            // moment and floats down again.
            let still = v.abs() < 0.8;
            if still && self.gear > 0 {
                self.ride.launch = 1.3;
            } else {
                self.ride.launch = (self.ride.launch - dt).max(0.0);
            }
            let go = i.throttle > 0.9 && !still && rear && v > 0.0 && self.ride.lean.abs() < 0.2;
            let aim: f32 = if go && self.ride.launch > 0.0 && v < 10.0 {
                0.27
            } else if go && self.power_scale > 1.2 && v < 17.0 {
                0.22
            } else {
                0.0
            };
            let pitch = fwd.y.clamp(-1.0, 1.0).asin();
            if aim > 0.0 && pitch < aim {
                let acc = (70.0 * (aim - pitch) + 9.0 * w.dot(left)).clamp(0.0, 26.0);
                w -= left * (acc * dt);
            }
        }

        if balance > 0.0 && grounded {
            // On two wheels: balanced there while the turn keeps pushing that way, let down
            // smoothly once it eases or he steers the other way.
            body.apply_torque_impulse(-fwd * (roll_torque * balance), true);
            w = body.angvel();
            let roll = self.ride.lean;
            let push = smooth((v * self.yaw_rate * roll.signum() - 3.5) / 2.5);
            let want = TRIKE_TWO_WHEEL.copysign(roll) * push;
            let acc = (36.0 * (want - roll) - 9.0 * w.dot(fwd)).clamp(-14.0, 14.0);
            w += fwd * (acc * balance * dt);
        }

        // Heading: the front wheel's turn is followed without the tail sliding about. On the
        // handbrake the locked rear steps out to an angle set by the bar, and is held there.
        if front && rear && flat > 2.5 && v > 0.0 {
            let slip = self.body_slip; // + = travelling to the left of the heading
            let wy = w.dot(up);
            let slide = i.handbrake && v > 3.5;
            let (want, gain) = if slide {
                let angle = i.steer * if bike { 0.45 } else { 0.55 } * smooth((v - 3.5) / 5.0);
                (self.ride.course_rate - 4.5 * (angle - slip), 9.0)
            } else if bike {
                let wb = (self.params.wheel_mounts[FL].z - self.params.wheel_mounts[RL].z).max(0.5);
                let cap = self.ride.mu.max(0.2) * G / v.max(1.0);
                let turn = (-v * self.ride.steer.tan() / wb).clamp(-cap, cap);
                // Out of line (a slide just ended, a patch of dirt): brought back in, not snapped.
                let out = (slip.abs() - 0.09).max(0.0).copysign(slip);
                (turn + 4.0 * out, 10.0)
            } else {
                (wy, 0.0)
            };
            w += up * ((want.clamp(-3.5, 3.5) - wy) * (1.0 - (-gain * dt).exp()));
        }
        body.set_angvel(w, true);
    }

    /// Trike: how much of the driver's balancing act is left (1 = all of it). Runs down while it
    /// is up on two wheels in a hard turn at speed, comes back as soon as it eases off.
    pub(crate) fn trike_hold(&mut self, roll: f32, dt: f32) -> f32 {
        // Sideways push towards the side it is leaning to.
        let lat = self.forward_speed * self.yaw_rate * roll.signum();
        let pushing = roll.abs() > 0.17 && self.forward_speed > 11.4 && lat > 4.5;
        let r = &mut self.ride;
        r.lean = roll;
        r.over = if pushing { r.over + dt / TRIKE_BALANCE } else { r.over - dt / 0.7 }.clamp(0.0, 1.0);
        // Falling already: there's no catching it.
        if roll.abs() > 0.6 {
            r.over = 1.0;
        }
        1.0 - smooth((r.over - 0.45) / 0.55)
    }

    /// After the physics step: collisions (velocity change `dv` beyond what tyres can do, 0 if
    /// none) and tilt decide whether the ride goes down.
    pub fn ride_after_step(&mut self, world: &mut PhysicsWorld, dv: Vector, dt: f32) {
        if self.params.ride == Ride::Car || self.ride.is_down() {
            return;
        }
        let Some(b) = world.bodies.get(self.body) else { return };
        let up = *b.rotation() * Vector::Y;
        // A crash is spread over a few steps: add them up, forgetting quickly.
        self.ride.knock = self.ride.knock * (-14.0 * dt).exp() + dv;
        let knock = self.ride.knock.length();
        let touching = self.wheels.iter().any(|w| w.contact) || dv.length() > 0.0;
        let tilt = up.y.clamp(-1.0, 1.0).acos();
        let bike = self.params.ride == Ride::Bike;
        let too_far = if bike { BIKE_FALL_TILT } else { TRIKE_FALL_TILT };
        if (bike && knock > BIKE_FALL_DV) || (tilt > too_far && touching) || tilt > 1.6 {
            self.fall(world, knock);
        }
    }

    /// A hit the game worked out itself (a rocket, a shove): `dv` is the velocity change.
    pub fn ride_shoved(&mut self, world: &mut PhysicsWorld, dv: Vector) {
        if self.params.ride == Ride::Bike && !self.ride.is_down() && Vector::new(dv.x, 0.0, dv.z).length() > BIKE_FALL_DV {
            self.ride.knock = dv;
            self.fall(world, dv.length());
        }
    }

    fn fall(&mut self, world: &mut PhysicsWorld, knock: f32) {
        let push = self.ride.knock;
        let lean = self.ride.lean;
        self.ride = RideState { down: 1e-3, lean, ..Default::default() };
        self.steer_angle = 0.0;
        self.drift = 0.0;
        self.drift_dir = 0.0;
        let bike = self.params.ride == Ride::Bike;
        let Some(b) = world.bodies.get_mut(self.body) else { return };
        let rot = *b.rotation();
        let (left, fwd) = (rot * Vector::X, rot * Vector::Z);
        if bike {
            // Over to the side it was struck from or was leaning to; a head-on hit also throws
            // the tail up.
            let side = push.dot(left);
            let s = if side.abs() > 1.0 { side.signum() } else if lean.abs() > 0.05 { lean.signum() } else { -1.0 };
            let hard = (knock / 12.0).clamp(0.3, 1.0);
            let nose = (-push.dot(fwd) / 12.0).clamp(-0.5, 1.0);
            let w = b.angvel() + fwd * (s * (2.6 + 1.6 * hard)) + left * (1.8 * nose) + Vector::Y * (s * -1.6 * hard);
            b.set_angvel(w, true);
            let v = b.linvel();
            b.set_linvel(v + Vector::Y * (0.9 * hard), true);
        } else {
            b.set_angvel(b.angvel() + fwd * (lean.signum() * 1.2), true);
        }
        b.set_angular_damping(1.4);
        let colliders: Vec<_> = b.colliders().to_vec();
        for c in colliders {
            if let Some(c) = world.colliders.get_mut(c) {
                c.set_friction(0.55);
            }
        }
    }

    /// While down: no engine, no tyres, just the loose body; then onto the wheels again. Returns
    /// true while it lasts (the normal step is skipped).
    pub(crate) fn ride_down(&mut self, world: &mut PhysicsWorld, dt: f32) -> bool {
        if !self.ride.is_down() {
            return false;
        }
        self.ride.down += dt;
        let ground = self.params.susp_rest * 0.62 + self.params.wheel_radius - self.params.wheel_mounts[RL].y;
        let Some(b) = world.bodies.get(self.body) else { return true };
        let pose = *b.position();
        let v = b.linvel();
        let fwd = pose.rotation * Vector::Z;
        self.forward_speed = v.dot(fwd);
        self.yaw_rate = b.angvel().y;
        self.body_slip = 0.0;
        self.applied_throttle = 0.0;
        self.applied_brake = 0.0;
        self.engine_load = 0.0;
        self.handbrake = false;
        self.shifting = false;
        self.tc_active = false;
        self.abs_active = false;
        self.esc_active = false;
        self.pending_shift = 0;
        self.gear = 1;
        self.rpm += (self.params.idle_rpm - self.rpm) * (1.0 - (-3.0 * dt).exp());
        self.ride.lean = (pose.rotation * Vector::X).y.clamp(-1.0, 1.0).asin();
        for w in &mut self.wheels {
            w.coast(dt, self.params.susp_rest * 0.8);
        }
        if self.ride.to.is_none() {
            if v.length() < 1.6 {
                self.ride.slow += dt;
            }
            if self.ride.slow < 0.5 && self.ride.down < 5.0 || self.ride.down < 1.35 {
                return true;
            }
            // Where it lies, on the ground under it, facing the way it points.
            let com = b.center_of_mass();
            let filter = QueryFilter::default().exclude_rigid_body(self.body).exclude_sensors();
            let ray = Ray::new(com + Vector::Y * 0.6, -Vector::Y);
            let y = world
                .query_pipeline_with_filter(filter)
                .cast_ray(&ray, 6.0, true)
                .map(|(_, t)| com.y + 0.6 - t)
                .unwrap_or(com.y - 0.3);
            // (Lying on its nose or tail: the wheels' side tells the heading.)
            let f = if Vector::new(fwd.x, 0.0, fwd.z).length() > 0.2 { fwd } else { pose.rotation * Vector::Y * -fwd.y.signum() };
            self.ride.from = Some(pose);
            self.ride.to = Some(Pose::from_parts(Vector::new(com.x, y + ground, com.z), Rotation::from_rotation_y(f.x.atan2(f.z))));
        }
        let (Some(from), Some(to)) = (self.ride.from, self.ride.to) else { return true };
        self.ride.pickup = (self.ride.pickup + dt / PICKUP).min(1.0);
        let k = smooth(self.ride.pickup);
        let at = Pose::from_parts(from.translation.lerp(to.translation, k), from.rotation.slerp(to.rotation, k));
        let done = self.ride.pickup >= 1.0;
        let b = world.bodies.get_mut(self.body).unwrap();
        b.set_position(at, true);
        b.set_linvel(Vector::ZERO, true);
        b.set_angvel(Vector::ZERO, true);
        if done {
            self.ride_restore(world);
        }
        true
    }

    /// Back to riding: clears a fall and the loose body's settings.
    pub(crate) fn ride_restore(&mut self, world: &mut PhysicsWorld) {
        if self.params.ride == Ride::Car {
            return;
        }
        let was_down = self.ride.is_down();
        self.ride = RideState::default();
        if !was_down {
            return;
        }
        let Some(b) = world.bodies.get_mut(self.body) else { return };
        b.set_angular_damping(0.4);
        let colliders: Vec<_> = b.colliders().to_vec();
        for c in colliders {
            if let Some(c) = world.colliders.get_mut(c) {
                c.set_friction(0.25);
            }
        }
    }

    /// The world's origin moved by `d` while it was being picked up.
    pub(crate) fn ride_shift(&mut self, d: Vector) {
        for p in [&mut self.ride.from, &mut self.ride.to].into_iter().flatten() {
            p.translation += d;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sim::{idx, Sim};
    use crate::tire::Surface;

    const DT: f32 = 1.0 / 120.0;

    /// The Enfield and the auto as `applyCar` sets them up (src/cars/catalog.ts, arcade preset).
    fn ride(kind: Ride) -> Sim {
        let mut sim = Sim::new(DT);
        sim.set_param_by_key("ride_kind", kind as u8 as f32);
        let params: &[(&str, f32)] = if kind == Ride::Bike {
            sim.set_car_dims(Vector::new(0.3125, 0.32, 0.9525), 0.695, 0.695, 0.0, -0.12, 0.33);
            &[
                ("mass", 270.0), ("torque", 40.0), ("redline", 6000.0), ("final_drive", 5.0), ("grip", 1.196), ("drag", 0.62), ("downforce", 0.0),
                ("brake", 900.0), ("handbrake", 320.0), ("spring_f", 5600.0), ("spring_r", 6200.0), ("com_y", -0.07), ("arb_f", 0.0), ("arb_r", 0.0),
                ("engine_inertia", 0.012), ("engine_brake", 7.0), ("max_steer", 34.0),
            ]
        } else {
            sim.set_car_dims(Vector::new(0.57, 0.32, 1.1975), 1.02, 0.98, 0.575, -0.12, 0.225);
            &[
                ("mass", 460.0), ("torque", 18.0), ("redline", 4300.0), ("final_drive", 5.5), ("grip", 0.966), ("drag", 1.2), ("downforce", 0.0),
                ("brake", 520.0), ("handbrake", 260.0), ("spring_f", 6000.0), ("spring_r", 12500.0), ("com_y", 0.05), ("arb_f", 0.0), ("arb_r", 600.0),
                ("engine_inertia", 0.01), ("engine_brake", 4.0), ("max_steer", 38.0),
            ]
        };
        sim.apply_preset(0);
        for (k, v) in params {
            sim.set_param_by_key(k, *v);
            assert_eq!(sim.param(crate::params::index_of(k).unwrap()), *v, "{k} is not clamped");
        }
        sim.reset_car();
        run(&mut sim, 1.0, |_, _| {});
        sim
    }

    fn run(sim: &mut Sim, secs: f32, mut each: impl FnMut(&mut Sim, f32)) {
        for k in 0..(secs / DT).round() as usize {
            each(sim, k as f32 * DT);
            sim.step();
        }
    }

    fn kmh(sim: &Sim) -> f32 {
        sim.state[idx::SPEED] * 3.6
    }

    fn hold(sim: &mut Sim, v: f32) {
        let err = v - kmh(sim);
        sim.input.throttle = (err * 0.6 + 0.15).clamp(0.0, 1.0);
        sim.input.brake = (-err * 0.1).clamp(0.0, 1.0);
    }

    fn up_to(sim: &mut Sim, v: f32) {
        sim.input.steer = 0.0;
        run(sim, 40.0, |s, _| hold(s, v));
        assert!((kmh(sim) - v).abs() < 3.0, "reached {} of {v}", kmh(sim));
    }

    /// Roll, degrees, + = leaning right.
    fn lean(sim: &Sim) -> f32 {
        sim.state[idx::LEAN].to_degrees()
    }

    #[test]
    fn bike_leans_into_corners_and_stays_up() {
        for v in [15.0, 30.0, 50.0, 80.0, 105.0] {
            for steer in [-1.0, -0.4, 0.4, 1.0] {
                let mut sim = ride(Ride::Bike);
                up_to(&mut sim, v);
                let mut peak = 0.0f32;
                run(&mut sim, 3.0, |s, _| {
                    hold(s, v);
                    s.input.steer = steer;
                    peak = peak.max(lean(s).abs());
                    assert!(!s.car.ride.is_down());
                });
                assert!(lean(&sim) * steer > 5.0, "leans into the turn: {:.0}° at {v} steer {steer}", lean(&sim));
                assert!(peak < 45.0, "peak lean {peak:.0}°");
                assert!(sim.state[idx::YAW_RATE] * steer < 0.0, "turns the way it's steered");
                assert!(sim.state[idx::BODY_SLIP].abs() < 0.2, "no slide: {:.2}", sim.state[idx::BODY_SLIP]);
                sim.input.steer = 0.0;
                run(&mut sim, 1.0, |s, _| hold(s, v));
                assert!(lean(&sim).abs() < 2.0, "back upright: {:.1}°", lean(&sim));
            }
        }
    }

    #[test]
    fn bike_survives_weaving_braking_kerbs_and_wet() {
        let mut sim = ride(Ride::Bike);
        sim.set_conditions(1.0, 1.0);
        for z in 1..40 {
            sim.add_static_box(Vector::new(200.0, 0.06, 1.0), Vector::new(0.0, 0.0, z as f32 * 25.0), Rotation::IDENTITY, Surface::Kerb);
        }
        run(&mut sim, 40.0, |s, t| {
            s.input.throttle = if t % 6.0 < 4.5 { 1.0 } else { 0.0 };
            s.input.brake = 1.0 - s.input.throttle;
            s.input.steer = (t * 2.3).sin().signum() * if t % 9.0 > 5.0 { 1.0 } else { 0.4 };
            s.input.handbrake = t % 7.0 > 6.4;
            assert!(!s.car.ride.is_down(), "fell at {t:.1}s, {:.0} km/h, lean {:.0}°", kmh(s), lean(s));
        });
    }

    #[test]
    fn bike_handbrake_slides_under_control() {
        let mut sim = ride(Ride::Bike);
        up_to(&mut sim, 55.0);
        let mut slip = 0.0f32;
        run(&mut sim, 1.2, |s, _| {
            s.input.throttle = 0.0;
            s.input.handbrake = true;
            s.input.steer = 0.8;
            slip = slip.max(s.state[idx::BODY_SLIP].abs().to_degrees());
        });
        sim.input.handbrake = false;
        sim.input.steer = 0.0;
        run(&mut sim, 1.0, |s, _| s.input.throttle = 0.5);
        assert!(slip > 12.0 && slip < 40.0, "slid {slip:.0}°");
        assert!(sim.state[idx::BODY_SLIP].abs().to_degrees() < 4.0 && !sim.car.ride.is_down() && kmh(&sim) > 10.0);
    }

    /// Rides into a wall; returns (fell, back up and riding).
    fn crash(v: f32) -> (bool, bool) {
        let mut sim = ride(Ride::Bike);
        up_to(&mut sim, v);
        let z = sim.state[2];
        sim.add_static_box(Vector::new(30.0, 2.0, 0.5), Vector::new(0.0, 2.0, z + 8.0), Rotation::IDENTITY, Surface::Asphalt);
        let mut fell = false;
        run(&mut sim, 9.0, |s, _| {
            s.input.throttle = if s.state[idx::IMPACT] > 0.0 || fell { 0.0 } else { 0.4 };
            fell |= s.state[idx::DOWN] > 0.0;
        });
        sim.input.throttle = 0.0;
        sim.input.brake = 1.0;
        run(&mut sim, 1.5, |_, _| {});
        (fell, sim.state[idx::DOWN] == 0.0 && lean(&sim).abs() < 3.0 && sim.state[idx::SPEED] < -0.5)
    }

    #[test]
    fn bike_falls_only_in_a_hard_crash_and_gets_up_again() {
        assert_eq!(crash(15.0), (false, true));
        assert_eq!(crash(55.0), (true, true));
    }

    #[test]
    fn auto_corners_flat_in_town_and_lifts_a_wheel_when_pushed() {
        // Junctions at town speed, full lock: three wheels down.
        let mut sim = ride(Ride::Trike);
        up_to(&mut sim, 22.0);
        let mut roll = 0.0f32;
        run(&mut sim, 4.0, |s, _| {
            hold(s, 22.0);
            s.input.steer = 1.0;
            roll = roll.max(lean(s).abs());
        });
        assert!(roll < 13.0 && lean(&sim) < 0.0, "rolls out of the turn a bit: {roll:.0}°");
        // The same at 45: up on two wheels for a good while, and down again.
        up_to(&mut sim, 45.0);
        let (mut up, mut roll) = (0.0, 0.0f32);
        run(&mut sim, 1.6, |s, _| {
            hold(s, 45.0);
            s.input.steer = 1.0;
            roll = roll.max(lean(s).abs());
            if !s.car.wheels[crate::vehicle::RR].contact {
                up += DT;
            }
        });
        println!("auto at 45, full lock: roll {roll:.0}°, inside wheel up {up:.1} s");
        assert!(up > 0.6 && roll > 14.0 && !sim.car.ride.is_down());
        sim.input.steer = 0.0;
        run(&mut sim, 1.5, |s, _| hold(s, 40.0));
        assert!(lean(&sim).abs() < 3.0 && !sim.car.ride.is_down());
    }

    #[test]
    fn auto_swings_over_when_the_lock_is_reversed() {
        let mut sim = ride(Ride::Trike);
        up_to(&mut sim, 45.0);
        let dir = |sim: &mut Sim, steer: f32| {
            run(sim, 0.8, |s, _| {
                hold(s, 45.0);
                s.input.steer = steer;
            });
            lean(sim)
        };
        // Right, then left: it leans out of each turn, never balanced on the wrong side.
        let (right, back) = (dir(&mut sim, 1.0), dir(&mut sim, -1.0));
        assert!(right < -10.0 && back > 8.0, "right {right:.0}°, then left {back:.0}°");
        assert!(!sim.car.ride.is_down());
    }

    #[test]
    fn auto_does_not_tip_in_city_driving_but_can_be_overdone() {
        // Lane changes and corners, never flat out on full lock.
        let mut sim = ride(Ride::Trike);
        run(&mut sim, 60.0, |s, t| {
            let corner = t % 12.0 > 9.0;
            hold(s, if corner { 25.0 } else { 45.0 });
            s.input.steer = if corner { 1.0 } else { (t * 1.6).sin() * 0.5 };
            assert!(!s.car.ride.is_down(), "tipped at {t:.1}s, {:.0} km/h", kmh(s));
        });
        let mut sim = ride(Ride::Trike);
        up_to(&mut sim, 54.0);
        let mut fell = f32::NAN;
        run(&mut sim, 4.0, |s, t| {
            s.input.throttle = 1.0;
            s.input.brake = 0.0;
            s.input.steer = 0.7;
            if s.car.ride.is_down() && fell.is_nan() {
                fell = t;
            }
        });
        println!("auto flat out into a hard turn: over after {fell:.1} s");
        assert!(fell > 0.9, "went over at {fell}");
        sim.input.steer = 0.0;
        run(&mut sim, 7.0, |_, _| {});
        assert!(!sim.car.ride.is_down() && lean(&sim).abs() < 4.0, "back on its wheels");
    }

    #[test]
    fn switching_back_to_a_car_restores_it() {
        let mut sim = ride(Ride::Trike);
        sim.set_param_by_key("ride_kind", 0.0);
        let (a, d) = (&sim.car.params, CarParams::default());
        assert_eq!((&a.gear_ratios, a.wheel_inertia, a.com_offset.z, a.launch_rpm), (&d.gear_ratios, d.wheel_inertia, d.com_offset.z, d.launch_rpm));
        sim.set_param_by_key("mass", 300.0);
        assert_eq!(sim.car.params.mass, 700.0, "cars keep their limits");
    }
}
