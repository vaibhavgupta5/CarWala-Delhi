//! Tire model: combined slip on a magic-formula-style curve.
//!
//! Longitudinal slip ratio κ and slip angle α are normalised by their peak
//! values and combined into one slip magnitude. Grip rises to the peak, then
//! falls toward a sliding level. Because both directions share one budget, a
//! spinning or locked tire loses cornering grip: that is what makes power
//! oversteer, handbrake turns and lift-off drifts happen without scripting.

/// Road surface under a wheel. Stored in each collider's `user_data`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Surface {
    Asphalt = 0,
    WetAsphalt = 1,
    Dirt = 2,
    BrokenRoad = 3,
    Kerb = 4,
}

pub const SURFACE_COUNT: usize = 5;

impl Surface {
    pub fn from_u128(v: u128) -> Self {
        match v {
            1 => Self::WetAsphalt,
            2 => Self::Dirt,
            3 => Self::BrokenRoad,
            4 => Self::Kerb,
            _ => Self::Asphalt,
        }
    }

    /// Rolling resistance relative to smooth asphalt (loose and rough ground
    /// soaks up more energy).
    pub fn rolling_factor(self) -> f32 {
        match self {
            Self::Dirt => 4.0,
            Self::BrokenRoad => 2.5,
            Self::Kerb => 1.3,
            _ => 1.0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Compound {
    Street = 0,
    Racing = 1,
    Drift = 2,
    Rally = 3,
    Offroad = 4,
}

pub const COMPOUND_COUNT: usize = 5;

impl Compound {
    pub fn from_index(i: u32) -> Self {
        match i {
            1 => Self::Racing,
            2 => Self::Drift,
            3 => Self::Rally,
            4 => Self::Offroad,
            _ => Self::Street,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Street => "Street",
            Self::Racing => "Racing",
            Self::Drift => "Drift",
            Self::Rally => "Rally",
            Self::Offroad => "Off-road",
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct TireSpec {
    /// Peak friction coefficient on dry asphalt.
    pub mu: f32,
    /// Slip ratio at peak longitudinal grip.
    pub peak_slip_ratio: f32,
    /// Slip angle (rad) at peak lateral grip.
    pub peak_slip_angle: f32,
    /// Fraction of peak grip left when fully sliding.
    pub slide_grip: f32,
    /// How far past the peak (in normalised slip) grip takes to fall to `slide_grip`.
    pub falloff: f32,
    /// Grip multiplier per surface, indexed by `Surface as usize`.
    pub surface_grip: [f32; SURFACE_COUNT],
}

impl TireSpec {
    pub fn for_compound(c: Compound) -> Self {
        //                         asphalt wet   dirt  broken kerb
        match c {
            // Balanced road tire.
            Compound::Street => Self {
                mu: 1.05,
                peak_slip_ratio: 0.10,
                peak_slip_angle: 0.15,
                slide_grip: 0.80,
                falloff: 1.4,
                surface_grip: [1.0, 0.72, 0.58, 0.85, 0.92],
            },
            // Sticky and sharp: lots of grip, punishing once it lets go.
            Compound::Racing => Self {
                mu: 1.32,
                peak_slip_ratio: 0.08,
                peak_slip_angle: 0.12,
                slide_grip: 0.68,
                falloff: 0.9,
                surface_grip: [1.0, 0.60, 0.45, 0.78, 0.95],
            },
            // Hard, progressive: less peak grip, holds a slide almost flat.
            Compound::Drift => Self {
                mu: 0.95,
                peak_slip_ratio: 0.12,
                peak_slip_angle: 0.21,
                slide_grip: 0.93,
                falloff: 2.5,
                surface_grip: [1.0, 0.70, 0.55, 0.85, 0.92],
            },
            // Gravel tread: gives up some tarmac grip, much better on dirt.
            Compound::Rally => Self {
                mu: 0.98,
                peak_slip_ratio: 0.14,
                peak_slip_angle: 0.19,
                slide_grip: 0.86,
                falloff: 2.0,
                surface_grip: [1.0, 0.78, 0.90, 0.95, 0.92],
            },
            // Knobbly: weakest on tarmac, best on rough ground.
            Compound::Offroad => Self {
                mu: 0.88,
                peak_slip_ratio: 0.16,
                peak_slip_angle: 0.22,
                slide_grip: 0.88,
                falloff: 2.2,
                surface_grip: [1.0, 0.75, 1.0, 1.05, 0.9],
            },
        }
    }
}

/// Normalised grip curve: 0 at s = 0, 1 at s = 1 (the peak, with zero slope),
/// then easing down to `slide_grip`.
#[inline]
pub fn grip_curve(s: f32, slide_grip: f32, falloff: f32) -> f32 {
    if s <= 1.0 {
        s * (2.0 - s)
    } else {
        let t = ((s - 1.0) / falloff).min(1.0);
        // Smoothstep so the curve doesn't kink where it flattens out.
        let t = t * t * (3.0 - 2.0 * t);
        1.0 + (slide_grip - 1.0) * t
    }
}

/// Combined-slip tire forces.
///
/// `kappa`: slip ratio (+ = wheel spinning faster than the ground).
/// `alpha`: slip angle (rad), positive when the contact patch slides left.
/// `max_force`: μ·Fz for this tire on this surface.
/// Returns (Fx along the tire heading, Fy to the tire's left, normalised slip).
#[inline]
pub fn combined_force(spec: &TireSpec, kappa: f32, alpha: f32, max_force: f32) -> (f32, f32, f32) {
    let sx = kappa / spec.peak_slip_ratio;
    let sy = alpha / spec.peak_slip_angle;
    let s = (sx * sx + sy * sy).sqrt();
    if s < 1e-6 || max_force <= 0.0 {
        return (0.0, 0.0, s);
    }
    let f = max_force * grip_curve(s, spec.slide_grip, spec.falloff);
    (f * sx / s, -f * sy / s, s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn curve_peaks_at_one() {
        assert!((grip_curve(1.0, 0.8, 1.5) - 1.0).abs() < 1e-6);
        assert!(grip_curve(0.9, 0.8, 1.5) < 1.0);
        assert!(grip_curve(1.1, 0.8, 1.5) < 1.0);
        assert!((grip_curve(10.0, 0.8, 1.5) - 0.8).abs() < 1e-6);
    }

    #[test]
    fn spinning_tire_loses_cornering_grip() {
        let spec = TireSpec::for_compound(Compound::Street);
        let alpha = spec.peak_slip_angle;
        let (_, fy_rolling, _) = combined_force(&spec, 0.0, alpha, 5000.0);
        let (_, fy_spinning, _) = combined_force(&spec, 0.5, alpha, 5000.0);
        assert!(fy_spinning.abs() < fy_rolling.abs() * 0.5, "{fy_spinning} vs {fy_rolling}");
    }

    #[test]
    fn lateral_force_opposes_slide() {
        let spec = TireSpec::for_compound(Compound::Street);
        // Contact patch sliding left (alpha > 0) must be pushed right (Fy < 0).
        let (_, fy, _) = combined_force(&spec, 0.0, 0.05, 5000.0);
        assert!(fy < 0.0);
    }
}
