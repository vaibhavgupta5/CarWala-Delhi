//! Drives the two- and three-wheelers (and a small car for reference) through a set of
//! manoeuvres on flat ground and prints the numbers: pace, turning circle, roll and wheel lift
//! in a hard turn, handbrake, kerbs, a ramp and a crash.
//! Run: cargo run --release --example rides_probe [bike|auto|car]
use carwala_sim::{Sim, Surface};
use rapier3d::prelude::{Pose, Rotation, Vector};

const DT: f32 = 1.0 / 120.0;

/// Sets a sim up the way `applyCar` (src/cars/upgrades.ts) does for a stock car on the arcade preset.
fn setup(kind: &str) -> Sim {
    let mut sim = Sim::new(DT);
    // (length, width, wheelbase, track, wheel radius, front bias, power, params)
    let (l, w, wb, track, r, fb, power, params): (f32, f32, f32, f32, f32, f32, f32, Vec<(&str, f32)>) = match kind {
        "bike" => (2.145, 0.785, 1.39, 0.0, 0.33, 0.5, 1.0, vec![
            ("mass", 270.0), ("torque", 40.0), ("redline", 6000.0), ("drive", 1.0), ("final_drive", 5.0), ("grip", 1.04), ("drag", 0.62),
            ("downforce", 0.0), ("brake", 900.0), ("handbrake", 320.0), ("spring_f", 5600.0), ("spring_r", 6200.0), ("com_y", -0.07),
            ("arb_f", 0.0), ("arb_r", 0.0), ("engine_inertia", 0.012), ("engine_brake", 7.0), ("max_steer", 34.0),
        ]),
        "auto" => (2.635, 1.3, 2.0, 1.15, 0.225, 0.51, 1.0, vec![
            ("mass", 460.0), ("torque", 18.0), ("redline", 4300.0), ("drive", 1.0), ("final_drive", 5.5), ("grip", 0.84), ("drag", 1.2),
            ("downforce", 0.0), ("brake", 520.0), ("handbrake", 260.0), ("spring_f", 6000.0), ("spring_r", 12500.0), ("com_y", 0.05),
            ("arb_f", 0.0), ("arb_r", 600.0), ("engine_inertia", 0.01), ("engine_brake", 4.0), ("max_steer", 38.0),
        ]),
        _ => (3.335, 1.44, 2.175, 1.25, 0.28, 0.5, 1.0, vec![("mass", 800.0), ("torque", 120.0)]),
    };
    let overrides: Vec<(String, f32)> = std::env::var("P").ok().map(|s| {
        s.split(',').filter(|x| !x.is_empty()).map(|kv| {
            let mut it = kv.split('=');
            (it.next().unwrap().to_string(), it.next().unwrap().parse().unwrap())
        }).collect()
    }).unwrap_or_default();
    let ride = match kind { "bike" => 1.0, "auto" => 2.0, _ => 0.0 };
    sim.set_param_by_key("ride_kind", ride);
    sim.set_car_dims(Vector::new(w / 2.0 - 0.08, 0.32, l / 2.0 - 0.12), wb * fb, wb * (1.0 - fb), track / 2.0, -0.12, r);
    sim.apply_preset(0);
    let mut p: Vec<(String, f32)> = params.iter().map(|(k, v)| (k.to_string(), *v)).collect();
    p.push(("steer_rate".into(), 4.5));
    p.push(("hs_steer".into(), 0.38));
    p.push(("shift_time".into(), 0.25));
    for (k, v) in p.iter_mut() {
        if k == "grip" {
            *v = (*v * 1.15).min(1.5);
        }
    }
    if !p.iter().any(|(k, _)| k == "grip") {
        p.push(("grip".into(), 1.15));
    }
    for (k, v) in p.iter().chain(overrides.iter()) {
        sim.set_param_by_key(k, *v);
    }
    sim.set_conditions(power, 0.0);
    sim.reset_car();
    for _ in 0..120 {
        sim.step();
    }
    sim
}

fn rot(sim: &Sim) -> Rotation {
    *sim.world.bodies.get(sim.car.body).unwrap().rotation()
}
fn kmh(sim: &Sim) -> f32 {
    sim.state[8] * 3.6
}
/// + = left side up.
fn roll(sim: &Sim) -> f32 {
    (rot(sim) * Vector::X).y.clamp(-1.0, 1.0).asin().to_degrees()
}
/// + = nose up.
fn pitch(sim: &Sim) -> f32 {
    (rot(sim) * Vector::Z).y.clamp(-1.0, 1.0).asin().to_degrees()
}
fn upright(sim: &Sim) -> f32 {
    (rot(sim) * Vector::Y).y
}
fn contacts(sim: &Sim) -> [bool; 4] {
    let mut c = [false; 4];
    for (i, w) in sim.car.wheels.iter().enumerate() {
        c[i] = w.contact;
    }
    c
}
fn hold(sim: &mut Sim, target: f32) {
    let err = target - kmh(sim);
    sim.input.throttle = (err * 0.6 + 0.15).clamp(0.0, 1.0);
    sim.input.brake = (-err * 0.1).clamp(0.0, 1.0);
}
fn get_up_to(sim: &mut Sim, target: f32) {
    for _ in 0..(30.0 / DT) as usize {
        hold(sim, target);
        sim.step();
        if (kmh(sim) - target).abs() < 1.0 {
            break;
        }
    }
    for _ in 0..60 {
        hold(sim, target);
        sim.step();
    }
}
fn heading(sim: &Sim) -> f32 {
    let f = rot(sim) * Vector::Z;
    f.x.atan2(f.z)
}
fn down(sim: &Sim) -> bool {
    sim.car.ride.is_down()
}

fn main() {
    let kind = std::env::args().nth(1).unwrap_or_else(|| "bike".into());
    println!("== {kind} ==");

    // Pace: 0-60, top speed, wheelie (nose-up pitch, front wheels off).
    {
        let mut sim = setup(&kind);
        sim.input.throttle = 1.0;
        let mut t40 = f32::NAN;
        let (mut t60, mut t, mut max_pitch, mut front_air) = (f32::NAN, 0.0, 0.0f32, 0.0f32);
        let mut prev = 0.0;
        let mut top_t = 0.0;
        while t < 40.0 {
            sim.step();
            t += DT;
            if t40.is_nan() && kmh(&sim) >= 40.0 {
                t40 = t;
            }
            if t60.is_nan() && kmh(&sim) >= 60.0 {
                t60 = t;
            }
            max_pitch = max_pitch.max(pitch(&sim));
            let c = contacts(&sim);
            if !c[0] && !c[1] {
                front_air += DT;
            }
            if kmh(&sim) > prev + 0.05 {
                prev = kmh(&sim);
                top_t = t;
            }
        }
        println!("pace: 0-40 {t40:.1}s, 0-60 {t60:.1}s, top {:.0} km/h (reached ~{top_t:.0}s), launch pitch max {max_pitch:.1}°, front wheel off {front_air:.2}s", kmh(&sim));
    }
    // Braking from 60: distance, nose-down pitch, rear lift.
    {
        let mut sim = setup(&kind);
        get_up_to(&mut sim, 60.0);
        let z0 = sim.state[2];
        let x0 = sim.state[0];
        sim.input.throttle = 0.0;
        sim.input.brake = 1.0;
        let (mut min_pitch, mut rear_air, mut t) = (0.0f32, 0.0f32, 0.0f32);
        while kmh(&sim) > 0.5 && t < 10.0 {
            sim.step();
            t += DT;
            min_pitch = min_pitch.min(pitch(&sim));
            let c = contacts(&sim);
            if !c[2] && !c[3] {
                rear_air += DT;
            }
        }
        let d = ((sim.state[2] - z0).powi(2) + (sim.state[0] - x0).powi(2)).sqrt();
        println!("brake 60-0: {d:.1} m in {t:.1}s, nose-down {min_pitch:.1}°, rear wheel off {rear_air:.2}s");
    }
    // Turning circle at a crawl (full lock).
    for v in [10.0, 20.0] {
        let mut sim = setup(&kind);
        get_up_to(&mut sim, v);
        let (mut sum, mut n) = (0.0, 0);
        for k in 0..(6.0 / DT) as usize {
            hold(&mut sim, v);
            sim.input.steer = 1.0;
            sim.step();
            if k as f32 * DT > 3.0 {
                sum += (sim.state[8] / sim.state[19].abs().max(1e-3)).abs();
                n += 1;
            }
        }
        println!("full lock at {v} km/h: radius {:.1} m (turning circle Ø {:.1} m), roll {:.1}°", sum / n as f32, 2.0 * sum / n as f32, roll(&sim));
    }
    // Step steer: full lock / half lock at speed.
    for (v, st) in [(30.0, 1.0), (45.0, 1.0), (55.0, 1.0), (60.0, 0.5), (80.0, 1.0), (100.0, 0.6), (100.0, 1.0)] {
        let mut sim = setup(&kind);
        get_up_to(&mut sim, v);
        if kmh(&sim) < v - 3.0 {
            continue;
        }
        let (mut max_roll, mut lift, mut max_lat, mut max_slip, mut flipped) = (0.0f32, 0.0f32, 0.0f32, 0.0f32, false);
        let mut min_up = 1.0f32;
        let (mut lat, mut pc) = (0.0f32, heading(&sim));
        for _ in 0..(3.0 / DT) as usize {
            hold(&mut sim, v);
            sim.input.steer = st;
            sim.step();
            max_roll = max_roll.max(roll(&sim).abs());
            let c = contacts(&sim);
            if c.iter().filter(|x| **x).count() < 4 && c.iter().any(|x| *x) {
                lift += DT;
            }
            let h = sim.car_velocity(); let c = h.x.atan2(h.z); let mut dc = c - pc; if dc > 3.14 { dc -= 6.2832 } if dc < -3.14 { dc += 6.2832 } pc = c; lat += (h.length() * dc / DT / 9.81 - lat) * 0.06; max_lat = max_lat.max(lat.abs());
            max_slip = max_slip.max(sim.state[18].abs().to_degrees());
            min_up = min_up.min(upright(&sim));
            if upright(&sim) < 0.3 || down(&sim) {
                flipped = true;
            }
        }
        println!(
            "steer {st} at {v} km/h: roll {max_roll:.1}°, wheel lifted {lift:.2}s, lat {max_lat:.2} g, slip {max_slip:.1}°, end {:.0} km/h{}",
            kmh(&sim),
            if flipped { "  ** DOWN **" } else { "" }
        );
    }
    // The auto on two wheels: full lock held at speed, on the gas; when does it go over?
    for (v, st, secs) in [(25.0, 1.0, 4.0), (35.0, 1.0, 4.0), (45.0, 0.5, 4.0), (45.0, 1.0, 1.0), (50.0, 1.0, 5.0), (54.0, 0.6, 5.0)] {
        let mut sim = setup(&kind);
        get_up_to(&mut sim, v);
        let v0 = kmh(&sim);
        let (mut line, mut inside, mut fell) = (String::new(), 0.0, f32::NAN);
        for k in 0..(6.0 / DT) as usize {
            let t = k as f32 * DT;
            sim.input.throttle = 1.0;
            sim.input.brake = 0.0;
            sim.input.steer = if t < secs { st } else { 0.0 };
            sim.step();
            if !contacts(&sim)[3] && !down(&sim) {
                inside += DT;
            }
            if fell.is_nan() && down(&sim) {
                fell = t;
            }
            if k % 36 == 0 {
                line += &format!("{:.0}/{:.0} ", roll(&sim), kmh(&sim));
            }
        }
        println!("hold steer {st} for {secs}s at {v0:.0}: inside rear up {inside:.2}s, fell at {fell:.1}s | roll/kmh every 0.3s: {line}");
    }
    // Slalom: ±full lock, 1.6 s period, at 45 km/h.
    {
        let mut sim = setup(&kind);
        get_up_to(&mut sim, 45.0);
        let (mut max_roll, mut flipped) = (0.0f32, false);
        let mut t = 0.0f32;
        for _ in 0..(6.0 / DT) as usize {
            hold(&mut sim, 45.0);
            sim.input.steer = if (t / 0.8) as i32 % 2 == 0 { 1.0 } else { -1.0 };
            sim.step();
            t += DT;
            max_roll = max_roll.max(roll(&sim).abs());
            flipped |= upright(&sim) < 0.3 || down(&sim);
        }
        println!("slalom at 45: roll {max_roll:.1}°{}", if flipped { "  ** DOWN **" } else { "" });
    }
    // Handbrake turn at 50 km/h.
    {
        let mut sim = setup(&kind);
        get_up_to(&mut sim, 50.0);
        let h0 = heading(&sim);
        let (mut max_slip, mut max_roll, mut flipped) = (0.0f32, 0.0f32, false);
        for k in 0..(2.5 / DT) as usize {
            let t = k as f32 * DT;
            sim.input.throttle = 0.5;
            sim.input.brake = 0.0;
            sim.input.handbrake = t < 1.0;
            sim.input.steer = if t < 1.0 { 0.6 } else { 0.2 };
            sim.step();
            max_slip = max_slip.max(sim.state[18].abs().to_degrees());
            max_roll = max_roll.max(roll(&sim).abs());
            flipped |= upright(&sim) < 0.3 || down(&sim);
        }
        let mut dh = (heading(&sim) - h0).to_degrees();
        if dh > 180.0 { dh -= 360.0 }
        if dh < -180.0 { dh += 360.0 }
        println!("handbrake at 50: max slip {max_slip:.0}°, heading change {dh:.0}°, roll {max_roll:.1}°, end {:.0} km/h, end slip {:.0}°{}", kmh(&sim), sim.state[18].to_degrees(), if flipped { "  ** DOWN **" } else { "" });
    }
    // Kerb: a 15 cm step taken at 25° at 30 km/h (one side first).
    {
        let mut sim = setup(&kind);
        get_up_to(&mut sim, 30.0);
        let (x, z, h) = (sim.state[0], sim.state[2], heading(&sim));
        let (fx, fz) = (h.sin(), h.cos());
        let a = h + 25f32.to_radians();
        // A long box whose near edge lies 6 m ahead, angled 25° off square.
        let c = Vector::new(x + fx * 6.0 + a.sin() * 0.0, 0.0, z + fz * 6.0);
        let along = Vector::new((a + std::f32::consts::FRAC_PI_2).sin(), 0.0, (a + std::f32::consts::FRAC_PI_2).cos());
        let normal = Vector::new(a.sin(), 0.0, a.cos());
        let centre = c + normal * 5.0;
        let yaw = along.x.atan2(along.z);
        sim.add_static_box(Vector::new(30.0, 0.075, 5.0), centre, Rotation::from_rotation_y(yaw - std::f32::consts::FRAC_PI_2), Surface::Kerb);
        let (mut max_roll, mut max_pitch, mut flipped) = (0.0f32, 0.0f32, false);
        for _ in 0..(2.5 / DT) as usize {
            hold(&mut sim, 30.0);
            sim.step();
            max_roll = max_roll.max(roll(&sim).abs());
            max_pitch = max_pitch.max(pitch(&sim).abs());
            flipped |= upright(&sim) < 0.3 || down(&sim);
        }
        println!("kerb 15 cm at 25° at 30: roll {max_roll:.1}°, pitch {max_pitch:.1}°, y {:.2}, end {:.0} km/h{}", sim.state[1], kmh(&sim), if flipped { "  ** DOWN **" } else { "" });
    }
    // Ramp: 4 m long, 14°, at 60 km/h.
    {
        let mut sim = setup(&kind);
        get_up_to(&mut sim, 60.0);
        let (x, z, h) = (sim.state[0], sim.state[2], heading(&sim));
        let (fx, fz) = (h.sin(), h.cos());
        let ang = 14f32.to_radians();
        let half_len = 2.0;
        let centre = Vector::new(x + fx * 12.0, half_len * ang.sin() - 0.25 * ang.cos(), z + fz * 12.0);
        let r = Rotation::from_rotation_y(h) * Rotation::from_rotation_x(-ang);
        sim.add_static_box(Vector::new(2.0, 0.25, half_len), centre, r, Surface::Asphalt);
        let (mut air, mut max_air, mut max_roll, mut max_pitch, mut flipped) = (0.0f32, 0.0f32, 0.0f32, 0.0f32, false);
        let mut landed_flat = true;
        for _ in 0..(4.0 / DT) as usize {
            sim.input.throttle = 0.4;
            sim.input.brake = 0.0;
            sim.step();
            let c = contacts(&sim);
            air = if c.iter().all(|x| !x) { air + DT } else { 0.0 };
            max_air = max_air.max(air);
            max_roll = max_roll.max(roll(&sim).abs());
            max_pitch = max_pitch.max(pitch(&sim).abs());
            if upright(&sim) < 0.3 || down(&sim) {
                flipped = true;
                landed_flat = false;
            }
        }
        println!("ramp 14° at 60: air {max_air:.2}s, roll {max_roll:.1}°, pitch {max_pitch:.1}°, end {:.0} km/h{}", kmh(&sim), if !landed_flat { "  ** DOWN **" } else { "" });
    }
    // Crash: square into a wall at 50 km/h, and a 30° glance.
    for (v, ang) in [(50.0f32, 0.0f32), (50.0, 30.0), (25.0, 0.0)] {
        let mut sim = setup(&kind);
        get_up_to(&mut sim, v);
        let (x, z, h) = (sim.state[0], sim.state[2], heading(&sim));
        let (fx, fz) = (h.sin(), h.cos());
        let wall_h = h + ang.to_radians();
        let centre = Vector::new(x + fx * 8.0, 1.0, z + fz * 8.0);
        sim.add_static_box(Vector::new(10.0, 1.0, 0.3), centre, Rotation::from_rotation_y(wall_h), Surface::Asphalt);
        let (mut peak, mut flipped, mut max_roll) = (0.0f32, false, 0.0f32);
        for _ in 0..(3.0 / DT) as usize {
            sim.input.throttle = if peak > 0.0 { 0.0 } else { 0.6 };
            sim.step();
            peak = peak.max(sim.state[23]);
            max_roll = max_roll.max(roll(&sim).abs());
            flipped |= upright(&sim) < 0.3 || down(&sim);
        }
        println!("crash {ang}° at {v}: impact Δv {peak:.1} m/s, roll {max_roll:.1}°, upright {:.2}{}", upright(&sim), if flipped { "  ** DOWN **" } else { "" });
    }
    let _ = Pose::IDENTITY;
}
