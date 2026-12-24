//! Anti-cheat plausibility checks. The client simulates its own car, so the
//! server can't trust positions or times outright; instead it checks that
//! what it is told is physically possible for any car in the game.

/// Fastest any car can go (Raftaar GT flat out with nitro, plus margin), m/s.
pub const MAX_SPEED: f32 = 105.0;
/// Best possible average over a whole event: city routes have junctions,
/// traffic and turns, so even a perfect run in the fastest car stays well
/// under this (gold times assume ~15 m/s).
pub const MAX_AVG_SPEED: f64 = 38.0;
/// Hardest plausible horizontal acceleration (crashes produce spikes, so be generous), m/s².
pub const MAX_ACCEL: f32 = 60.0;

#[derive(Debug, PartialEq)]
pub enum Verdict {
    Ok,
    Reject(&'static str),
}

/// Checks a race replay: samples of [t, x, z, yaw] at roughly 10 Hz.
/// `claimed` is the reported time, `length` the event's route length (m).
pub fn check_replay(samples: &[[f32; 4]], claimed: f64, length: f64) -> Verdict {
    if !(claimed.is_finite() && claimed > 1.0 && claimed < 3600.0) {
        return Verdict::Reject("bad time");
    }
    if samples.len() < 4 {
        return Verdict::Reject("replay too short");
    }
    if samples.len() > 40_000 {
        return Verdict::Reject("replay too long");
    }
    let mut dist = 0.0f64;
    let mut prev_v = {
        let (a, b) = (samples[0], samples[1]);
        ((b[1] - a[1]).powi(2) + (b[2] - a[2]).powi(2)).sqrt() / (b[0] - a[0]).max(1e-3)
    };
    for w in samples.windows(2) {
        let (a, b) = (w[0], w[1]);
        if b.iter().any(|v| !v.is_finite()) {
            return Verdict::Reject("non-finite sample");
        }
        let dt = b[0] - a[0];
        if dt <= 0.0 {
            return Verdict::Reject("time goes backwards");
        }
        if dt > 2.0 {
            return Verdict::Reject("gap in replay");
        }
        let d = ((b[1] - a[1]).powi(2) + (b[2] - a[2]).powi(2)).sqrt();
        let v = d / dt;
        if v > MAX_SPEED {
            return Verdict::Reject("too fast (teleport?)");
        }
        if dt > 0.05 && (v - prev_v).abs() / dt > MAX_ACCEL * 3.0 && v > 20.0 {
            return Verdict::Reject("impossible acceleration");
        }
        prev_v = v;
        dist += d as f64;
    }
    let last = samples[samples.len() - 1][0] as f64;
    if (last - claimed).abs() > 1.0 {
        return Verdict::Reject("time does not match replay");
    }
    // Shortcuts across rooftops aren't possible, so the car must have
    // covered most of the route (rush events may be driven in any order).
    if length > 0.0 && dist < length * 0.6 {
        return Verdict::Reject("route not driven");
    }
    if dist / claimed > MAX_AVG_SPEED || (length > 0.0 && length / claimed > MAX_AVG_SPEED) {
        return Verdict::Reject("faster than any car");
    }
    Verdict::Ok
}

/// Checks a live position update against the previous one.
pub fn check_move(prev: [f32; 3], next: [f32; 3], dt: f32) -> bool {
    let d = ((next[0] - prev[0]).powi(2) + (next[2] - prev[2]).powi(2)).sqrt();
    // Allow resets (R key) to jump to a nearby road.
    d <= MAX_SPEED * dt.max(0.05) + 60.0 && next.iter().all(|v| v.is_finite() && v.abs() < 50_000.0)
}

/// Most coins an event can pay out, from its length (matches the client's formula with margin).
pub fn reward_cap(length: f64) -> i64 {
    ((length * 0.9 * 1.3 / 50.0).round() * 50.0 * 2.0 * 1.05) as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(n: usize, speed: f32) -> Vec<[f32; 4]> {
        (0..n).map(|i| [i as f32 * 0.1, i as f32 * 0.1 * speed, 0.0, 0.0]).collect()
    }

    #[test]
    fn honest_replay_passes() {
        let s = line(600, 20.0); // 60 s at 20 m/s = 1.2 km
        assert_eq!(check_replay(&s, 59.9, 1150.0), Verdict::Ok);
    }

    #[test]
    fn teleport_rejected() {
        let mut s = line(100, 20.0);
        s[50][1] += 500.0;
        assert_ne!(check_replay(&s, 9.9, 150.0), Verdict::Ok);
    }

    #[test]
    fn time_mismatch_rejected() {
        let s = line(600, 20.0);
        assert_eq!(check_replay(&s, 30.0, 1150.0), Verdict::Reject("time does not match replay"));
    }

    #[test]
    fn short_route_rejected() {
        let s = line(100, 20.0); // 200 m
        assert_eq!(check_replay(&s, 9.9, 2000.0), Verdict::Reject("route not driven"));
    }

    #[test]
    fn speed_hack_rejected() {
        // 60 m/s average all the way: under top speed, but no city run averages that.
        // Already moving at the start, so only the average gives it away.
        let s = line(200, 60.0);
        assert_eq!(check_replay(&s, 19.9, 1150.0), Verdict::Reject("faster than any car"));
    }

    #[test]
    fn moves() {
        assert!(check_move([0.0; 3], [5.0, 0.0, 0.0], 0.066));
        assert!(!check_move([0.0; 3], [500.0, 0.0, 0.0], 0.066));
    }
}
