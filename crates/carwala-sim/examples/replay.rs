//! Replays a call log recorded by `TRACE=path node scripts/handling.ts` natively, so a
//! WASM `unreachable` (a panic) shows its message and backtrace.
//! Run: cargo run --release --example replay -- path/to/replay.json
use carwala_sim::{Sim, Surface};
use rapier3d::prelude::{Rotation, Vector};

fn main() {
    let path = std::env::args().nth(1).expect("replay.json path");
    let text = std::fs::read_to_string(path).unwrap();
    let mut sim: Option<Sim> = None;
    // Tiny JSON-ish parser: the log is an array of arrays of a name then numbers (or number arrays).
    let calls = parse(&text);
    for (n, c) in calls.iter().enumerate() {
        let name = c.0.as_str();
        let a = &c.1;
        let s = sim.get_or_insert_with(|| Sim::new(1.0 / 120.0));
        match name {
            "sim_init" => sim = Some(Sim::new(a[0][0])),
            "sim_set_car_dims" => s.set_car_dims(Vector::new(a[0][0], a[1][0], a[2][0]), a[3][0], a[4][0], a[5][0], a[6][0], a[7][0]),
            "sim_param_set" => s.set_param(a[0][0] as usize, a[1][0]),
            "sim_apply_preset" => s.apply_preset(a[0][0] as u32),
            "sim_set_conditions" => s.set_conditions(a[0][0], a[1][0]),
            "sim_set_spawn" => s.set_spawn(Vector::new(a[0][0], a[1][0], a[2][0]), a[3][0]),
            "sim_reset_car" => s.reset_car(),
            "sim_add_box" => {
                s.add_static_box(
                    Vector::new(a[0][0], a[1][0], a[2][0]),
                    Vector::new(a[3][0], a[4][0], a[5][0]),
                    Rotation::from_xyzw(a[6][0], a[7][0], a[8][0], a[9][0]),
                    Surface::from_u128(a[10][0] as u128),
                );
            }
            "trimesh" => {
                let v = a[0].chunks(3).map(|p| Vector::new(p[0], p[1], p[2])).collect();
                let i = a[1].chunks(3).map(|t| [t[0] as u32, t[1] as u32, t[2] as u32]).collect();
                s.add_static_trimesh(v, i, Surface::from_u128(a[2][0] as u128));
            }
            "sim_set_input" => {
                s.input.throttle = a[0][0];
                s.input.brake = a[1][0];
                s.input.steer = a[2][0];
                s.input.handbrake = a[3][0] != 0.0;
            }
            "sim_step" => {
                s.step();
                if n + 1 == calls.len() || n % 50 == 0 {
                    eprintln!("step {n}: pos {:?}", &s.state[0..3]);
                }
            }
            _ => eprintln!("skip {name}"),
        }
    }
    println!("replayed {} calls without a panic", calls.len());
}

fn parse(s: &str) -> Vec<(String, Vec<Vec<f32>>)> {
    let mut out = Vec::new();
    let b = s.as_bytes();
    let mut i = 1; // past the outer [
    while i < b.len() {
        while i < b.len() && b[i] != b'[' {
            i += 1;
        }
        if i >= b.len() {
            break;
        }
        i += 1; // into the call
        // name
        while b[i] != b'"' {
            i += 1;
        }
        let start = i + 1;
        i = start;
        while b[i] != b'"' {
            i += 1;
        }
        let name = s[start..i].to_string();
        i += 1;
        let mut args = Vec::new();
        loop {
            while b[i] == b',' || b[i] == b' ' {
                i += 1;
            }
            if b[i] == b']' {
                i += 1;
                break;
            }
            if b[i] == b'[' {
                i += 1;
                let mut arr = Vec::new();
                loop {
                    while b[i] == b',' || b[i] == b' ' {
                        i += 1;
                    }
                    if b[i] == b']' {
                        i += 1;
                        break;
                    }
                    let st = i;
                    while b[i] != b',' && b[i] != b']' {
                        i += 1;
                    }
                    arr.push(s[st..i].trim().parse::<f32>().unwrap());
                }
                args.push(arr);
            } else {
                let st = i;
                while b[i] != b',' && b[i] != b']' {
                    i += 1;
                }
                let t = s[st..i].trim();
                args.push(vec![match t {
                    "true" => 1.0,
                    "false" => 0.0,
                    _ => t.parse::<f32>().unwrap_or_else(|_| panic!("bad number {t:?} at {st}")),
                }]);
            }
        }
        out.push((name, args));
    }
    out
}
