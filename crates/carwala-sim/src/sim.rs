use std::collections::HashMap;
use crate::params::{self, PARAMS};
use crate::ride::{self, Ride};
use crate::tire::Surface;
use crate::vehicle::{CarParams, DriverInput, Vehicle};
use rapier3d::prelude::*;

/// Layout of the state buffer the browser reads after every step.
/// Header fields, then `WHEEL_STRIDE` floats per wheel (FL, FR, RL, RR).
/// Must match `src/sim/SimBridge.ts`.
pub mod idx {
    pub const POS: usize = 0; // xyz
    pub const QUAT: usize = 3; // xyzw
    pub const STEER: usize = 7;
    pub const SPEED: usize = 8; // forward, m/s
    pub const RPM: usize = 9;
    pub const GEAR: usize = 10; // -1 reverse
    pub const THROTTLE: usize = 11;
    pub const BRAKE: usize = 12;
    pub const CONTACTS: usize = 13;
    pub const TC: usize = 14;
    pub const ABS: usize = 15;
    pub const ESC: usize = 16;
    pub const MANUAL: usize = 17;
    pub const BODY_SLIP: usize = 18; // rad
    pub const YAW_RATE: usize = 19; // rad/s
    pub const ENGINE_LOAD: usize = 20; // engine torque / peak
    pub const SHIFTING: usize = 21;
    pub const HANDBRAKE: usize = 22;
    pub const IMPACT: usize = 23; // horizontal Δv of the last step beyond what tires can do, m/s
    pub const WHEELS: usize = 24;
    pub const WHEEL_STRIDE: usize = 12;
    // Per-wheel offsets
    pub const W_SUSP: usize = 0;
    pub const W_SPIN: usize = 1;
    pub const W_OMEGA: usize = 2;
    pub const W_LOAD: usize = 3;
    pub const W_SLIP_RATIO: usize = 4;
    pub const W_SLIP_ANGLE: usize = 5;
    pub const W_FX: usize = 6;
    pub const W_FY: usize = 7;
    pub const W_SURFACE: usize = 8;
    pub const W_CONTACT: usize = 9;
    pub const W_SLIP_NORM: usize = 10;
    // The spare 12th float of the first two wheels: two- and three-wheelers' lean and falls.
    pub const LEAN: usize = WHEELS + 11; // roll, rad, + = leaning right
    pub const DOWN: usize = WHEELS + WHEEL_STRIDE + 11; // 0 riding, 1 down, 2 being picked up
}

pub const STATE_LEN: usize = idx::WHEELS + 4 * idx::WHEEL_STRIDE;

/// Static car description for building the visual model. Layout:
/// 0..3 chassis half extents, 3..15 wheel mounts (FL, FR, RL, RR as xyz),
/// 15 wheel radius, 16 suspension rest length.
pub const CAR_INFO_LEN: usize = 17;

/// A static the client can remove: a parentless collider (trimesh) or a fixed body (box).
enum Static {
    Collider(ColliderHandle),
    Body(RigidBodyHandle),
}

pub struct Sim {
    pub world: PhysicsWorld,
    pub car: Vehicle,
    pub input: DriverInput,
    pub dt: f32,
    pub tick: u64,
    pub spawn: (Vector, f32),
    pub state: [f32; STATE_LEN],
    pub car_info: [f32; CAR_INFO_LEN],
    pub params_json: String,
    ground: ColliderHandle,
    /// Streamed static geometry, by the id handed to the client.
    statics: HashMap<u32, Static>,
    next_static: u32,
    /// Kinematic NPC vehicles (traffic, carts, animals) the car can hit.
    npcs: HashMap<u32, RigidBodyHandle>,
    next_npc: u32,
    impact: f32,
}

impl Sim {
    pub fn new(dt: f32) -> Self {
        Self::with_params(dt, CarParams::default())
    }

    pub fn with_params(dt: f32, params: CarParams) -> Self {
        let mut world = PhysicsWorld::new();
        world.integration_parameters.dt = dt;
        // Push overlapping bodies apart at 1 m/s at most (default 3): a chassis that does reach
        // the ground or a wall is eased out instead of popped into the air.
        world.integration_parameters.normalized_max_corrective_velocity = 1.0;
        // Ground: an 8 km asphalt slab whose top face is y = 0 (wide enough for a map and the
        // part of the next one that joins it across a seam).
        let (_, ground) = world.insert(
            RigidBodyBuilder::fixed().translation(Vector::new(0.0, -0.5, 0.0)),
            ColliderBuilder::cuboid(4000.0, 0.5, 4000.0).friction(1.0),
        );
        let spawn = (Vector::new(0.0, 1.2, 0.0), 0.0);
        let car = Vehicle::spawn(&mut world, params, spawn.0, spawn.1);
        let mut sim = Self {
            world,
            car,
            input: DriverInput::default(),
            dt,
            tick: 0,
            spawn,
            state: [0.0; STATE_LEN],
            car_info: [0.0; CAR_INFO_LEN],
            params_json: params::params_json(),
            ground,
            statics: HashMap::new(),
            next_static: 1,
            npcs: HashMap::new(),
            next_npc: 1,
            impact: 0.0,
        };
        sim.write_car_info();
        sim.write_state();
        sim
    }

    /// Adds a static box and returns an id for `remove_static`.
    pub fn add_static_box(&mut self, half: Vector, pos: Vector, rot: Rotation, surface: Surface) -> u32 {
        let (body, _) = self.world.insert(
            RigidBodyBuilder::fixed().pose(Pose::from_parts(pos, rot.normalize())),
            ColliderBuilder::cuboid(half.x, half.y, half.z).friction(0.8).user_data(surface as u128),
        );
        let id = self.next_static;
        self.next_static += 1;
        self.statics.insert(id, Static::Body(body));
        id
    }

    /// Surface of the base ground slab (y = 0) wherever nothing else covers it.
    pub fn set_ground_surface(&mut self, surface: Surface) {
        if let Some(c) = self.world.colliders.get_mut(self.ground) {
            c.user_data = surface as u128;
        }
    }

    /// Adds a static triangle mesh (a streamed map tile's solids) and returns an
    /// id for `remove_static`, or 0 if the mesh is empty or invalid.
    pub fn add_static_trimesh(&mut self, vertices: Vec<Vector>, indices: Vec<[u32; 3]>, surface: Surface) -> u32 {
        self.add_static_trimesh_ex(vertices, indices, surface, false)
    }

    /// As `add_static_trimesh`; `smooth` is for closed, outward-wound props a car drives on and
    /// scrapes along (stunt ramps): contacts on the edges between their triangles are fixed up so
    /// the chassis glides over them instead of catching, and friction is low so a car sliding
    /// along a side isn't spun round.
    pub fn add_static_trimesh_ex(&mut self, vertices: Vec<Vector>, indices: Vec<[u32; 3]>, surface: Surface, smooth: bool) -> u32 {
        if indices.is_empty() {
            return 0;
        }
        let flags = if smooth {
            TriMeshFlags::DELETE_DEGENERATE_TRIANGLES | TriMeshFlags::FIX_INTERNAL_EDGES
        } else {
            TriMeshFlags::DELETE_DEGENERATE_TRIANGLES
        };
        let Ok(builder) = ColliderBuilder::trimesh_with_flags(vertices, indices, flags) else {
            return 0;
        };
        let friction = if smooth { 0.3 } else { 0.8 };
        let handle = self.world.insert_collider(builder.friction(friction).user_data(surface as u128), None);
        let id = self.next_static;
        self.next_static += 1;
        self.statics.insert(id, Static::Collider(handle));
        id
    }

    pub fn remove_static(&mut self, id: u32) -> bool {
        match self.statics.remove(&id) {
            Some(Static::Collider(h)) => self.world.remove_collider(h).is_some(),
            Some(Static::Body(h)) => self.world.remove_body(h).is_some(),
            None => false,
        }
    }

    /// Moves the world's origin: shifts the car (keeping its motion), every static the client
    /// added, the NPCs and the spawn point by `d`. The base ground slab stays put (it is flat and
    /// wide). Used when the car drives across into the next map, whose coordinates are shifted.
    pub fn shift_origin(&mut self, d: Vector) {
        if let Some(b) = self.world.bodies.get_mut(self.car.body) {
            let t = b.translation();
            b.set_translation(t + d, true);
        }
        self.car.ride_shift(d);
        for st in self.statics.values() {
            match st {
                Static::Collider(h) => {
                    if let Some(c) = self.world.colliders.get_mut(*h) {
                        let t = c.translation();
                        c.set_translation(t + d);
                    }
                }
                Static::Body(h) => {
                    if let Some(b) = self.world.bodies.get_mut(*h) {
                        let t = b.translation();
                        b.set_translation(t + d, false);
                    }
                }
            }
        }
        for h in self.npcs.values() {
            if let Some(b) = self.world.bodies.get_mut(*h) {
                let t = b.translation();
                b.set_translation(t + d, false);
                b.set_next_kinematic_translation(t + d);
            }
        }
        self.spawn.0 += d;
        self.write_state();
    }

    pub fn set_spawn(&mut self, pos: Vector, yaw: f32) {
        self.spawn = (pos, yaw);
    }

    pub fn reset_car(&mut self) {
        let (pos, yaw) = self.spawn;
        self.car.reset(&mut self.world, pos, yaw);
        self.write_state();
    }

    pub fn shift(&mut self, dir: i32) {
        self.car.pending_shift = dir.signum();
    }

    pub fn param(&self, i: usize) -> f32 {
        PARAMS.get(i).map(|d| (d.get)(&self.car.params)).unwrap_or(f32::NAN)
    }

    pub fn set_param(&mut self, i: usize, v: f32) {
        if let Some(d) = PARAMS.get(i) {
            let min = if self.car.params.ride == Ride::Car { None } else { ride::param_min(d.key) }.unwrap_or(d.min);
            (d.set)(&mut self.car.params, v.clamp(min, d.max));
            self.car.params_changed(&mut self.world);
        }
    }

    pub fn set_param_by_key(&mut self, key: &str, v: f32) {
        if let Some(i) = params::index_of(key) {
            self.set_param(i, v);
        }
    }

    pub fn apply_preset(&mut self, id: u32) {
        params::apply_preset(&mut self.car.params, id);
        self.car.params_changed(&mut self.world);
    }

    /// Advances exactly one fixed step.
    pub fn step(&mut self) {
        let v0 = self.car_linvel();
        self.car.pre_step(&mut self.world, self.input, self.dt);
        self.world.step();
        // Tires can change velocity by at most ~2 g per step; anything well
        // beyond that in the horizontal plane is a collision.
        let dv = self.car_linvel() - v0;
        let horiz = Vector::new(dv.x, 0.0, dv.z).length();
        self.impact = (horiz - 25.0 * self.dt).max(0.0);
        if self.car.params.ride != Ride::Car {
            let hit = if self.impact > 0.0 { Vector::new(dv.x, 0.0, dv.z) } else { Vector::ZERO };
            self.car.ride_after_step(&mut self.world, hit, self.dt);
        }
        self.tick += 1;
        self.write_state();
    }

    /// The car's linear velocity (m/s, world frame).
    pub fn car_velocity(&self) -> Vector {
        self.car_linvel()
    }

    /// Applies an impulse (N·s, world frame) to the car at a world point: hits on
    /// things the game resolves itself (people, bikes, carts, animals).
    pub fn apply_car_impulse(&mut self, impulse: Vector, point: Vector) {
        if let Some(b) = self.world.bodies.get_mut(self.car.body) {
            b.apply_impulse_at_point(impulse, point, true);
        }
        self.car.ride_shoved(&mut self.world, impulse / self.car.params.mass);
    }

    /// The first thing a ray from `origin` along `dir` (unit length) hits within `max` m, ignoring
    /// the player's car: (distance, surface normal). The ground, streamed statics and NPC boxes
    /// all count. Used for gunfire and line-of-sight checks.
    pub fn raycast(&self, origin: Vector, dir: Vector, max: f32) -> Option<(f32, Vector)> {
        let filter = QueryFilter::default().exclude_rigid_body(self.car.body).exclude_sensors();
        let qp = self.world.query_pipeline_with_filter(filter);
        let ray = Ray::new(origin, dir);
        qp.cast_ray_and_get_normal(&ray, max, true).map(|(_, hit)| (hit.time_of_impact, hit.normal))
    }

    fn car_linvel(&self) -> Vector {
        self.world.bodies.get(self.car.body).map(|b| b.linvel()).unwrap_or(Vector::ZERO)
    }

    /// Adds a kinematic box (an NPC vehicle) and returns its id.
    pub fn add_npc(&mut self, half: Vector) -> u32 {
        let (body, _) = self.world.insert(
            RigidBodyBuilder::kinematic_position_based().translation(Vector::new(0.0, -50.0, 0.0)),
            ColliderBuilder::cuboid(half.x, half.y, half.z).translation(Vector::new(0.0, half.y, 0.0)).friction(0.5),
        );
        let id = self.next_npc;
        self.next_npc += 1;
        self.npcs.insert(id, body);
        id
    }

    pub fn remove_npc(&mut self, id: u32) -> bool {
        match self.npcs.remove(&id) {
            Some(h) => self.world.remove_body(h).is_some(),
            None => false,
        }
    }

    /// Moves an NPC to a pose for the next step (base of the box at `pos`).
    pub fn set_npc_pose(&mut self, id: u32, pos: Vector, yaw: f32) {
        if let Some(b) = self.npcs.get(&id).and_then(|h| self.world.bodies.get_mut(*h)) {
            b.set_next_kinematic_position(Pose::from_parts(pos, Rotation::from_rotation_y(yaw)));
        }
    }

    /// Engine output multiplier (nitro × damage) and road wetness.
    pub fn set_conditions(&mut self, power_scale: f32, wetness: f32) {
        self.car.power_scale = power_scale.clamp(0.0, 3.0);
        self.car.wetness = wetness.clamp(0.0, 1.0);
    }

    /// Changes the car's body size and wheel layout (a different car model):
    /// rebuilds the chassis at its current pose.
    pub fn set_car_dims(&mut self, half: Vector, wheelbase_front: f32, wheelbase_rear: f32, track: f32, mount_y: f32, wheel_radius: f32) {
        let p = &mut self.car.params;
        p.half_extents = half;
        // A bike's wheel pairs share its centre line; so does an auto's front pair.
        let (tf, tr) = ride::half_tracks(p.ride, track);
        p.wheel_mounts = [
            Vector::new(tf, mount_y, wheelbase_front),
            Vector::new(-tf, mount_y, wheelbase_front),
            Vector::new(tr, mount_y, -wheelbase_rear),
            Vector::new(-tr, mount_y, -wheelbase_rear),
        ];
        p.wheel_radius = wheel_radius;
        let params = p.clone();
        let (power, wet) = (self.car.power_scale, self.car.wetness);
        let pose = self.world.bodies.get(self.car.body).map(|b| *b.position());
        self.world.remove_body(self.car.body);
        let (pos, yaw) = match pose {
            Some(p) => {
                let f = p.rotation * Vector::Z;
                (p.translation + Vector::new(0.0, 0.3, 0.0), f.x.atan2(f.z))
            }
            None => self.spawn,
        };
        self.car = Vehicle::spawn(&mut self.world, params, pos, yaw);
        self.car.power_scale = power;
        self.car.wetness = wet;
        self.write_car_info();
        self.write_state();
    }

    fn write_car_info(&mut self) {
        let p = &self.car.params;
        let i = &mut self.car_info;
        i[0..3].copy_from_slice(&p.half_extents.to_array());
        for (w, m) in p.wheel_mounts.iter().enumerate() {
            i[3 + w * 3..6 + w * 3].copy_from_slice(&m.to_array());
        }
        i[15] = p.wheel_radius;
        i[16] = p.susp_rest;
    }

    pub fn write_state(&mut self) {
        use idx::*;
        let Some(body) = self.world.bodies.get(self.car.body) else { return };
        let pose = body.position();
        let c = &self.car;
        let s = &mut self.state;
        let flag = |b: bool| if b { 1.0 } else { 0.0 };
        s[POS..POS + 3].copy_from_slice(&pose.translation.to_array());
        s[QUAT..QUAT + 4].copy_from_slice(&pose.rotation.to_array());
        s[STEER] = c.steer_angle;
        s[SPEED] = c.forward_speed;
        s[RPM] = c.rpm;
        s[GEAR] = c.gear as f32;
        s[THROTTLE] = c.applied_throttle;
        s[BRAKE] = c.applied_brake;
        s[CONTACTS] = c.wheels.iter().filter(|w| w.contact).count() as f32;
        s[TC] = flag(c.tc_active);
        s[ABS] = flag(c.abs_active);
        s[ESC] = flag(c.esc_active);
        s[MANUAL] = flag(c.params.manual);
        s[BODY_SLIP] = c.body_slip;
        s[YAW_RATE] = c.yaw_rate;
        s[ENGINE_LOAD] = c.engine_load;
        s[SHIFTING] = flag(c.shifting);
        s[HANDBRAKE] = flag(c.handbrake);
        s[IMPACT] = self.impact;
        for (i, w) in c.wheels.iter().enumerate() {
            let b = WHEELS + i * WHEEL_STRIDE;
            s[b + W_SUSP] = w.susp_len;
            s[b + W_SPIN] = w.spin;
            s[b + W_OMEGA] = w.omega;
            s[b + W_LOAD] = w.load;
            s[b + W_SLIP_RATIO] = w.slip_ratio;
            s[b + W_SLIP_ANGLE] = w.slip_angle;
            s[b + W_FX] = w.fx;
            s[b + W_FY] = w.fy;
            s[b + W_SURFACE] = w.surface as u8 as f32;
            s[b + W_CONTACT] = flag(w.contact);
            s[b + W_SLIP_NORM] = w.slip_norm;
        }
        s[LEAN] = c.ride.lean;
        s[DOWN] = if !c.ride.is_down() { 0.0 } else if c.ride.pickup > 0.0 { 2.0 } else { 1.0 };
    }
}

#[cfg(test)]
mod tests {
    use super::idx::*;
    use super::*;
    use crate::tire::Compound;

    const DT: f32 = 1.0 / 120.0;

    fn run(sim: &mut Sim, seconds: f32) {
        for _ in 0..(seconds / DT).round() as usize {
            sim.step();
        }
    }

    fn kmh(sim: &Sim) -> f32 {
        sim.state[SPEED] * 3.6
    }

    fn pitch_deg(sim: &Sim) -> f32 {
        let q = Rotation::from_array([sim.state[3], sim.state[4], sim.state[5], sim.state[6]]);
        (q * Vector::Z).y.asin().to_degrees()
    }

    /// Holds a target speed with a simple P controller on the pedals.
    fn hold_speed(sim: &mut Sim, target_kmh: f32) {
        let err = target_kmh - kmh(sim);
        sim.input.throttle = (err * 0.15).clamp(0.0, 1.0);
        sim.input.brake = (-err * 0.1).clamp(0.0, 1.0);
    }

    fn get_up_to(sim: &mut Sim, target_kmh: f32) {
        for _ in 0..(30.0 / DT) as usize {
            hold_speed(sim, target_kmh);
            sim.step();
            if (kmh(sim) - target_kmh).abs() < 1.0 {
                break;
            }
        }
        for _ in 0..60 {
            hold_speed(sim, target_kmh);
            sim.step();
        }
    }

    #[test]
    fn raycast_hits_walls_and_ground_but_not_the_car() {
        let mut sim = Sim::new(DT);
        sim.set_spawn(Vector::new(0.0, 1.2, 0.0), 0.0);
        sim.reset_car();
        sim.add_static_box(Vector::new(2.0, 2.0, 0.5), Vector::new(0.0, 2.0, 30.0), Rotation::IDENTITY, Surface::Asphalt);
        run(&mut sim, 0.5);
        // From above the car, straight ahead: the wall's near face at z = 29.5.
        let (t, n) = sim.raycast(Vector::new(0.0, 2.5, 0.0), Vector::Z, 100.0).expect("wall");
        assert!((t - 29.5).abs() < 0.05, "t = {t}");
        assert!(n.z < -0.9, "normal {n:?}");
        // Straight down through the car: the car is ignored, the ground (y = 0) is hit.
        let (t, n) = sim.raycast(Vector::new(0.0, 5.0, 0.0), -Vector::Y, 20.0).expect("ground");
        assert!((t - 5.0).abs() < 0.05, "t = {t}");
        assert!(n.y > 0.9);
        // Up into the sky: nothing.
        assert!(sim.raycast(Vector::new(0.0, 5.0, 0.0), Vector::Y, 100.0).is_none());
    }

    #[test]
    fn params_json_is_well_formed() {
        let json = params::params_json();
        assert!(json.starts_with('[') && json.ends_with(']'));
        assert_eq!(json.matches("\"key\"").count(), PARAMS.len());
        for d in PARAMS {
            assert!(!d.label.contains('"') && !d.key.contains('"'));
        }
    }

    #[test]
    fn param_round_trip() {
        let mut sim = Sim::new(DT);
        for (i, d) in PARAMS.iter().enumerate() {
            let v = (d.min + d.max) * 0.5;
            let v = if d.step >= 1.0 { v.round() } else { v };
            sim.set_param(i, v);
            assert!((sim.param(i) - v).abs() < 1e-3, "{} -> {}", d.key, sim.param(i));
        }
    }

    #[test]
    fn settles_on_four_wheels() {
        let mut sim = Sim::new(DT);
        run(&mut sim, 3.0);
        assert_eq!(sim.state[CONTACTS], 4.0, "all wheels on the ground");
        let y = sim.state[1];
        assert!(y > 0.4 && y < 1.0, "ride height {y}");
        assert!(sim.state[SPEED].abs() < 0.05, "car at rest, speed {}", sim.state[SPEED]);
        assert!(sim.state[RPM] > 700.0 && sim.state[RPM] < 1200.0, "idling at {}", sim.state[RPM]);
    }

    #[test]
    fn accelerates_and_shifts() {
        let mut sim = Sim::new(DT);
        run(&mut sim, 1.0);
        sim.input.throttle = 1.0;
        let mut t = 0.0;
        while kmh(&sim) < 100.0 && t < 20.0 {
            sim.step();
            t += DT;
        }
        run(&mut sim, 6.0);
        println!("full throttle: 0-100 km/h in {t:.1} s, {:.0} km/h 6 s later in gear {}", kmh(&sim), sim.state[GEAR]);
        // A 290 N·m, 1.2 t rear-drive street car: roughly 6-8 s to 100.
        assert!(t > 5.0 && t < 8.0, "0-100 in {t:.1} s");
        assert!(sim.state[GEAR] >= 4.0, "gear {}", sim.state[GEAR]);
        assert_eq!(sim.state[CONTACTS], 4.0, "still upright");
    }

    #[test]
    fn streamed_trimesh_supports_the_car_and_can_be_removed() {
        let mut sim = Sim::new(DT);
        // 20 m square deck at y = 1, two triangles.
        let v = [(-10.0, -10.0), (10.0, -10.0), (10.0, 10.0), (-10.0, 10.0)]
            .map(|(x, z)| Vector::new(x, 1.0, z))
            .to_vec();
        let id = sim.add_static_trimesh(v, vec![[0, 2, 1], [0, 3, 2]], Surface::Dirt);
        assert!(id > 0);
        sim.set_spawn(Vector::new(0.0, 2.3, 0.0), 0.0);
        sim.reset_car();
        run(&mut sim, 2.0);
        let on_deck = sim.state[1];
        assert_eq!(sim.state[CONTACTS], 4.0);
        assert_eq!(sim.state[idx::WHEELS + idx::W_SURFACE], Surface::Dirt as u32 as f32, "deck surface");
        assert!(sim.remove_static(id) && !sim.remove_static(id));
        run(&mut sim, 2.0);
        println!("trimesh deck: rode at y {on_deck:.2}, after removal {:.2}", sim.state[1]);
        assert!((on_deck - sim.state[1] - 1.0).abs() < 0.05, "dropped onto the ground");
    }

    #[test]
    fn launch_does_not_depend_on_time_parked() {
        // Regression: a fully settled car ignored the throttle for ~0.6 s.
        let launch = |parked: f32| {
            let mut sim = Sim::new(DT);
            run(&mut sim, parked);
            sim.input.throttle = 1.0;
            run(&mut sim, 0.5);
            kmh(&sim)
        };
        let (a, b, c) = (launch(1.0), launch(2.0), launch(5.0));
        println!("0.5 s after launch: {a:.1} / {b:.1} / {c:.1} km/h (parked 1 / 2 / 5 s)");
        assert!(a > 4.0 && (a - b).abs() < 1.0 && (a - c).abs() < 1.0);
    }

    #[test]
    fn brakes_to_a_stop_then_reverses() {
        let mut sim = Sim::new(DT);
        sim.input.throttle = 1.0;
        run(&mut sim, 4.0);
        sim.input.throttle = 0.0;
        sim.input.brake = 1.0;
        run(&mut sim, 6.0);
        assert_eq!(sim.state[GEAR], -1.0, "in reverse");
        assert!(sim.state[SPEED] < -1.0, "rolling backwards, speed {}", sim.state[SPEED]);
    }

    #[test]
    fn brake_while_rolling_backwards_slows_down() {
        // E.g. after a handbrake spin: moving backwards in a forward gear.
        let mut sim = Sim::new(DT);
        run(&mut sim, 1.0);
        let body = sim.world.bodies.get_mut(sim.car.body).unwrap();
        let back = -(*body.rotation() * Vector::Z) * 15.0;
        body.set_linvel(back, true);
        sim.input.brake = 1.0;
        let mut slowest = f32::MAX;
        for _ in 0..(3.0 / DT) as usize {
            sim.step();
            let v = sim.world.bodies.get(sim.car.body).unwrap().linvel().length();
            if sim.state[GEAR] < 0.0 {
                // Reverse may only engage once the car has actually stopped.
                assert!(slowest < 0.7, "reverse engaged at {slowest:.1} m/s");
                break;
            }
            slowest = slowest.min(v);
        }
        assert!(slowest < 0.7, "brakes never stopped the car (slowest {slowest:.1} m/s)");
    }

    #[test]
    fn brake_while_sliding_sideways_does_not_reverse() {
        // Mid-spin: fast sideways slide, almost no forward speed.
        let mut sim = Sim::new(DT);
        run(&mut sim, 1.0);
        let body = sim.world.bodies.get_mut(sim.car.body).unwrap();
        let side = (*body.rotation() * Vector::X) * 15.0;
        body.set_linvel(side, true);
        sim.input.brake = 1.0;
        for _ in 0..120 {
            sim.step();
            assert_eq!(sim.state[GEAR], 1.0, "reverse engaged while sliding");
        }
    }

    #[test]
    fn steers_right_without_rolling_over() {
        let mut sim = Sim::new(DT);
        sim.input.throttle = 1.0;
        run(&mut sim, 3.0);
        let x0 = sim.state[0];
        sim.input.throttle = 0.5;
        sim.input.steer = 1.0;
        run(&mut sim, 2.0);
        // +X is left, so turning right moves the car toward -X.
        assert!(sim.state[0] < x0 - 3.0, "moved right: x {} -> {}", x0, sim.state[0]);
        let q = Rotation::from_array([sim.state[3], sim.state[4], sim.state[5], sim.state[6]]);
        assert!((q * Vector::Y).y > 0.7, "upright");
    }

    /// Hard landing: 4 m up, 8 m/s down, 90 km/h forward, 11.5° nose-down.
    /// Returns (pitch at touchdown, max |pitch| afterwards, longest spell with
    /// a wheel off the ground) over the 2 s after first touchdown.
    fn landing(sim: &mut Sim) -> (f32, f32, f32) {
        run(sim, 1.0);
        let body = sim.world.bodies.get_mut(sim.car.body).unwrap();
        body.set_position(Pose::from_parts(Vector::new(0.0, 4.0, 0.0), Rotation::from_rotation_x(0.2)), true);
        body.set_linvel(Vector::new(0.0, -8.0, 25.0), true);
        sim.input.throttle = 0.3;
        // Step first: the contact count in `state` is stale until the next step.
        loop {
            sim.step();
            if sim.state[CONTACTS] > 0.0 {
                break;
            }
        }
        let touchdown = pitch_deg(sim).abs();
        let (mut max_pitch, mut air, mut max_air) = (0.0f32, 0.0f32, 0.0f32);
        for k in 0..240 {
            sim.step();
            max_pitch = max_pitch.max(pitch_deg(sim).abs());
            air = if sim.state[CONTACTS] < 4.0 { air + DT } else { 0.0 };
            max_air = max_air.max(air);
        }
        (touchdown, max_pitch, max_air)
    }

    #[test]
    fn lands_a_jump_without_bucking() {
        let (touchdown, pitch, air) = landing(&mut Sim::new(DT));
        println!("landing: touchdown {touchdown:.1}°, max after {pitch:.1}°, wheel-off spell {air:.2}s");
        // The suspension must absorb the hit, not throw the car into a buck.
        assert!(pitch < touchdown + 1.0, "bucked to {pitch:.1}° (touched down at {touchdown:.1}°)");
        assert!(air < 0.5, "wheels off for {air:.2}s after landing");
    }

    /// Straight-line stop from 100 km/h. Returns (distance m, max front lock-up).
    fn stop_from_100(abs: bool) -> (f32, f32) {
        let mut sim = Sim::new(DT);
        sim.set_param_by_key("abs", if abs { 1.0 } else { 0.0 });
        get_up_to(&mut sim, 100.0);
        let z0 = sim.state[2];
        sim.input.throttle = 0.0;
        sim.input.brake = 1.0;
        let mut lock: f32 = 0.0;
        while sim.state[SPEED] > 0.3 {
            sim.step();
            lock = lock.max(-sim.state[WHEELS + W_SLIP_RATIO]);
        }
        (sim.state[2] - z0, lock)
    }

    #[test]
    fn abs_stops_short_without_locking() {
        let (d_abs, lock_abs) = stop_from_100(true);
        let (d_raw, lock_raw) = stop_from_100(false);
        println!("100-0: ABS {d_abs:.1} m (max slip {lock_abs:.2}), no ABS {d_raw:.1} m (max slip {lock_raw:.2})");
        assert!(d_abs < 45.0, "ABS stop {d_abs:.1} m");
        assert!(lock_abs < 0.5, "ABS let the wheel lock ({lock_abs:.2})");
        assert!(lock_raw > 0.9, "full brake without ABS should lock the fronts ({lock_raw:.2})");
        assert!(d_abs < d_raw, "ABS {d_abs:.1} m vs locked {d_raw:.1} m");
    }

    fn launch_wheelspin(tc: bool) -> (f32, f32) {
        let mut sim = Sim::new(DT);
        sim.set_param_by_key("tc", if tc { 1.0 } else { 0.0 });
        run(&mut sim, 1.0);
        sim.input.throttle = 1.0;
        let mut spin_time = 0.0;
        for _ in 0..(3.0 / DT) as usize {
            sim.step();
            if sim.state[WHEELS + 2 * WHEEL_STRIDE + W_SLIP_RATIO] > 0.25 {
                spin_time += DT;
            }
        }
        (spin_time, kmh(&sim))
    }

    #[test]
    fn traction_control_limits_wheelspin() {
        let (spin_tc, v_tc) = launch_wheelspin(true);
        let (spin_raw, v_raw) = launch_wheelspin(false);
        println!("launch: TC {spin_tc:.2}s heavy spin -> {v_tc:.0} km/h, no TC {spin_raw:.2}s -> {v_raw:.0} km/h");
        assert!(spin_raw > 0.3, "a 290 N·m RWD launch should spin the rears without TC");
        assert!(spin_tc < spin_raw * 0.5, "TC {spin_tc:.2}s vs {spin_raw:.2}s");
    }

    /// Skidpad: best steady lateral acceleration (g) at 60 km/h, no assists.
    /// Tries several steering amounts and keeps the best run in which the
    /// car stayed in control (body slip under 8°). Lateral acceleration is
    /// measured from the change in velocity perpendicular to the path.
    fn cornering_g(compound: Compound, surface: Surface) -> f32 {
        let mut best: f32 = 0.0;
        for steer in [0.08, 0.12, 0.16, 0.2, 0.25, 0.3, 0.4] {
            let mut sim = Sim::new(DT);
            sim.apply_preset(1);
            sim.set_param_by_key("compound", compound as u8 as f32);
            if surface != Surface::Asphalt {
                let half = Vector::new(400.0, 0.05, 400.0);
                sim.add_static_box(half, Vector::ZERO, Rotation::IDENTITY, surface);
                sim.set_spawn(Vector::new(0.0, 1.3, -300.0), 0.0);
                sim.reset_car();
            }
            get_up_to(&mut sim, 60.0);
            sim.input.steer = steer;
            let n = (3.0 / DT) as usize;
            let (mut sum, mut count, mut stable) = (0.0, 0, true);
            let mut prev = sim.world.bodies.get(sim.car.body).unwrap().linvel();
            for k in 0..n {
                hold_speed(&mut sim, 60.0);
                sim.step();
                let v = sim.world.bodies.get(sim.car.body).unwrap().linvel();
                if k > n / 2 {
                    let a = (v - prev) / DT;
                    let dir = v.normalize_or_zero();
                    sum += (a - dir * a.dot(dir)).length() / 9.81;
                    count += 1;
                    stable &= sim.state[BODY_SLIP].abs() < 0.14;
                }
                prev = v;
            }
            if stable {
                best = best.max(sum / count as f32);
            }
        }
        best
    }

    /// Full lock at speed with the arcade assists: (peak yaw rate / settled yaw rate, peak roll °).
    fn step_steer(sim: &mut Sim, kmh: f32) -> (f32, f32) {
        get_up_to(sim, kmh);
        sim.input.steer = 1.0;
        let (mut peak, mut roll, mut late, mut n) = (0.0f32, 0.0f32, 0.0f32, 0);
        for k in 0..(3.0 / DT) as usize {
            hold_speed(sim, kmh);
            sim.step();
            let w = sim.state[YAW_RATE].abs();
            peak = peak.max(w);
            let rot = sim.world.bodies.get(sim.car.body).unwrap().rotation();
            roll = roll.max((rot * Vector::X).y.abs().asin().to_degrees());
            if k as f32 * DT > 2.0 {
                late += w;
                n += 1;
            }
        }
        (peak / (late / n as f32).max(1e-3), roll)
    }

    #[test]
    fn arcade_steering_does_not_snap() {
        let mut sim = Sim::new(DT);
        sim.apply_preset(0);
        let (overshoot, roll) = step_steer(&mut sim, 80.0);
        println!("arcade step steer at 80: yaw overshoot {overshoot:.2}, roll {roll:.1}°");
        assert!(overshoot < 1.5, "yaw overshoot {overshoot:.2}");
    }

    #[test]
    fn tall_narrow_car_tips_but_does_not_roll_over() {
        let mut sim = Sim::new(DT);
        sim.apply_preset(0);
        // The auto-rickshaw's layout as the game sets it up: a 0.98 m track, light, soft and
        // with its centre of mass up high.
        sim.set_car_dims(Vector::new(0.57, 0.32, 1.2), 1.02, 0.98, 0.49, -0.12, 0.225);
        for (k, v) in [("com_y", 0.2), ("mass", 700.0), ("grip", 0.97), ("arb_f", 2000.0), ("arb_r", 2000.0), ("spring_f", 14000.0), ("spring_r", 18000.0)] {
            sim.set_param_by_key(k, v);
        }
        sim.reset_car();
        let (_, roll) = step_steer(&mut sim, 60.0);
        println!("tall car full lock at 60: peak roll {roll:.1}°, speed {:.0} km/h", sim.state[SPEED] * 3.6);
        assert!(roll < 25.0, "rolled {roll:.1}°");
    }

    #[test]
    fn compounds_feel_different() {
        let street = cornering_g(Compound::Street, Surface::Asphalt);
        let racing = cornering_g(Compound::Racing, Surface::Asphalt);
        let drift = cornering_g(Compound::Drift, Surface::Asphalt);
        println!("asphalt cornering: racing {racing:.2} g, street {street:.2} g, drift {drift:.2} g");
        assert!(racing > street * 1.1, "racing {racing:.2} vs street {street:.2}");
        assert!(street > drift, "street {street:.2} vs drift {drift:.2}");
    }

    #[test]
    fn rally_tires_win_on_dirt() {
        let rally = cornering_g(Compound::Rally, Surface::Dirt);
        let racing = cornering_g(Compound::Racing, Surface::Dirt);
        println!("dirt cornering: rally {rally:.2} g, racing {racing:.2} g");
        assert!(rally > racing * 1.25, "rally {rally:.2} vs racing {racing:.2}");
    }

    #[test]
    fn manual_gearbox_shifts_on_request() {
        let mut sim = Sim::new(DT);
        sim.set_param_by_key("manual", 1.0);
        run(&mut sim, 0.5);
        sim.input.throttle = 1.0;
        run(&mut sim, 3.0);
        assert_eq!(sim.state[GEAR], 1.0, "manual never auto-shifts");
        sim.shift(1);
        run(&mut sim, 0.5);
        assert_eq!(sim.state[GEAR], 2.0);
    }

    #[test]
    fn deterministic_replay() {
        let drive = |sim: &mut Sim| {
            for t in 0..1200 {
                sim.input.throttle = if t < 600 { 1.0 } else { 0.3 };
                sim.input.steer = ((t as f32) * 0.01).sin();
                sim.input.handbrake = (500..560).contains(&t);
                sim.step();
            }
            sim.state
        };
        let a = drive(&mut Sim::new(DT));
        let b = drive(&mut Sim::new(DT));
        assert_eq!(a, b);
    }

    /// Driving across into the next map: shifting the origin moves the car and the statics
    /// together, keeps the car's speed and leaves it on the road (the shifted box under it).
    #[test]
    fn shift_origin_keeps_the_car_moving_on_the_shifted_road() {
        let mut sim = Sim::new(DT);
        // A raised "road" deck the car drives on, which moves with the shift.
        let road = sim.add_static_box(Vector::new(30.0, 0.25, 600.0), Vector::new(0.0, 0.25, 0.0), Rotation::IDENTITY, Surface::Asphalt);
        sim.set_spawn(Vector::new(0.0, 1.8, -500.0), 0.0);
        sim.reset_car();
        get_up_to(&mut sim, 60.0);
        let before = kmh(&sim);
        let (x0, y0, z0) = (sim.state[POS], sim.state[POS + 1], sim.state[POS + 2]);
        let d = Vector::new(1320.0, 0.0, -3241.0);
        sim.shift_origin(d);
        assert!((sim.state[POS] - (x0 + d.x)).abs() < 1e-2 && (sim.state[POS + 2] - (z0 + d.z)).abs() < 1e-2);
        assert!((kmh(&sim) - before).abs() < 0.5, "speed kept: {before} -> {}", kmh(&sim));
        for _ in 0..(1.0 / DT) as usize {
            hold_speed(&mut sim, 60.0);
            sim.step();
        }
        // Still riding on the deck (0.5 m up), not dropped to the ground slab.
        assert!((sim.state[POS + 1] - y0).abs() < 0.1, "height {y0} -> {}", sim.state[POS + 1]);
        assert!(sim.remove_static(road));
    }
}
