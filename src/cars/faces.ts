/**
 * Per-car front and rear "faces": the lamp graphics, grille and body details
 * that make each car read as its reference model at a glance. Shapes and
 * placements follow published photos and spec notes (headlamp shape and size,
 * grille type, DRL and tail-lamp graphics, vents, cladding); no badges or logos.
 *
 * Sizes are fractions of the car's width (W) unless marked m (metres).
 */
export interface Face {
  head: {
    /** rect: upright rectangle; slim: thin swept LED unit; round: round reflector. */
    kind: 'rect' | 'slim' | 'round';
    /** Centre, fraction of W from the middle. */
    x: number;
    /** Width (fraction of W) and height (m). */
    w: number;
    h: number;
    /** Outer end raised (rad): swept-back lamps. */
    tilt?: number;
    /** Daytime-running-light graphic. */
    drl: 'none' | 'bar' | 'L' | 'C' | 'Y' | 'triple';
    /** Projector lenses per lamp (0: plain reflector). */
    proj: number;
    chromeRing?: boolean;
    /** Main lamps dropped this far (m) below the usual line: split lamps low in the bumper. */
    dy?: number;
    /** LED band high on the nose: full-width bar (Creta-style) or two strips joined in the middle (Nexon-style). */
    topBar?: 'full' | 'split';
  };
  grille: {
    /** slats: horizontal bars; upright: vertical chrome slats; shark: big forward-leaning trapezoid; closed: blanked (EV); mesh / honeycomb. */
    kind: 'slats' | 'upright' | 'shark' | 'closed' | 'mesh' | 'honeycomb' | 'slots' | 'none';
    w: number;
    /** m */
    h: number;
    /** Chrome bar across the top joining the lamps. */
    chromeBar?: boolean;
    /** Chrome surround framing the whole grille. */
    chromeFrame?: boolean;
    /** Colour pinstripe through the grille (hot hatch). */
    stripe?: number;
  };
  intake: {
    kind: 'mesh' | 'honeycomb' | 'trapezoid' | 'none';
    w: number;
    /** m */
    h: number;
    /** Separate outer intakes at the bumper corners (supercar air curtains). */
    corners?: boolean;
    /** Coloured accent line in the bumper (EV blue). */
    accent?: number;
  };
  tail: {
    /** vertical: tall narrow corner lamps; rect: horizontal; wrap: wraps round the corner; triple: three vertical bars; z: Z-kinked; thin: slim strip; y: Y graphic. */
    kind: 'vertical' | 'rect' | 'wrap' | 'triple' | 'z' | 'thin' | 'y';
    x: number;
    w: number;
    /** m */
    h: number;
    /** Gloss-black panel joining the lamps. */
    panel?: boolean;
    /** Full-width light bar. */
    bar?: boolean;
    /** Chrome strip across the boot lid. */
    chrome?: boolean;
  };
  extras: {
    cladding?: boolean;
    roofRails?: boolean;
    fenderVent?: boolean;
    hoodVents?: boolean;
    sideScoops?: boolean;
    roofSpoiler?: boolean;
    ducktail?: boolean;
    rearMesh?: boolean;
    /** Spare wheel on the tailgate. */
    spareWheel?: boolean;
    /** Chunky black bumpers with a silver skid plate (off-roader). */
    offroadBumpers?: boolean;
  };
}

export const FACES: Record<string, Face> = {
  // 800-class: small upright rectangular lamps at grille level, thin black slat grille between, tall vertical tail lamps.
  chhotu: {
    head: { kind: 'rect', x: 0.34, w: 0.17, h: 0.11, drl: 'none', proj: 0, chromeRing: true },
    grille: { kind: 'slats', w: 0.4, h: 0.09 },
    intake: { kind: 'none', w: 0, h: 0 },
    tail: { kind: 'vertical', x: 0.4, w: 0.07, h: 0.2 },
    extras: {},
  },
  // Omni-class: flat face, small rectangular lamps with a slatted black panel between; low vertical tail lamps.
  dabba: {
    head: { kind: 'rect', x: 0.34, w: 0.16, h: 0.1, drl: 'none', proj: 0, chromeRing: true },
    grille: { kind: 'slats', w: 0.42, h: 0.1 },
    intake: { kind: 'none', w: 0, h: 0 },
    tail: { kind: 'vertical', x: 0.41, w: 0.05, h: 0.26 },
    extras: {},
  },
  // Tiago EV-class: swept lamps, blanked-off grille with a blue accent, wrap-round tail lamps, roof spoiler.
  bijli: {
    head: { kind: 'slim', x: 0.31, w: 0.24, h: 0.065, tilt: 0.12, drl: 'bar', proj: 1 },
    grille: { kind: 'closed', w: 0.34, h: 0.07 },
    intake: { kind: 'mesh', w: 0.46, h: 0.08, accent: 0x1f7bff },
    tail: { kind: 'wrap', x: 0.37, w: 0.2, h: 0.09 },
    extras: { roofSpoiler: true },
  },
  // City-class: thick chrome bar along the grille top flowing into slim LED lamps, L DRL, Z wrap-round tails, chrome boot strip.
  badshah: {
    head: { kind: 'slim', x: 0.32, w: 0.25, h: 0.06, tilt: 0.1, drl: 'L', proj: 3 },
    grille: { kind: 'mesh', w: 0.36, h: 0.11, chromeBar: true },
    intake: { kind: 'mesh', w: 0.5, h: 0.07 },
    tail: { kind: 'z', x: 0.36, w: 0.22, h: 0.07, chrome: true },
    extras: {},
  },
  // Scorpio-N-class: upright six-slat chrome grille, twin-barrel lamps, C "sting" DRLs dropping to the fogs, cladding, rails, tall stacked tails.
  shera: {
    head: { kind: 'rect', x: 0.33, w: 0.22, h: 0.1, drl: 'C', proj: 2 },
    grille: { kind: 'upright', w: 0.34, h: 0.24 },
    intake: { kind: 'mesh', w: 0.5, h: 0.09 },
    tail: { kind: 'vertical', x: 0.43, w: 0.06, h: 0.34 },
    extras: { cladding: true, roofRails: true },
  },
  // Thar-class: round lamps in chrome rings, body-colour panel with seven vertical slots, square fogs,
  // black off-road bumpers, small square tail lamps at the corners, spare wheel on the tailgate.
  thar: {
    head: { kind: 'round', x: 0.33, w: 0.145, h: 0.25, drl: 'none', proj: 1, chromeRing: true },
    grille: { kind: 'slots', w: 0.42, h: 0.22 },
    intake: { kind: 'mesh', w: 0.3, h: 0.06 },
    tail: { kind: 'vertical', x: 0.42, w: 0.07, h: 0.16 },
    extras: { cladding: true, spareWheel: true, offroadBumpers: true },
  },
  // Fortuner-class: slim swept lamps with a C DRL, big two-tier chrome-framed grille, wide lower intake with
  // fog surrounds, wrap-round tails joined by a chrome strip, roof rails, cladding.
  fortuner: {
    head: { kind: 'slim', x: 0.34, w: 0.24, h: 0.08, tilt: 0.12, drl: 'bar', proj: 2 },
    grille: { kind: 'slats', w: 0.44, h: 0.2, chromeBar: true, chromeFrame: true },
    intake: { kind: 'trapezoid', w: 0.6, h: 0.13 },
    tail: { kind: 'wrap', x: 0.39, w: 0.17, h: 0.1, chrome: true },
    extras: { cladding: true, roofRails: true, roofSpoiler: true },
  },
  // Polo GTI-class: slim lamps joined by a thin honeycomb grille with a red stripe, big honeycomb lower intake, roof spoiler.
  toofan: {
    head: { kind: 'slim', x: 0.32, w: 0.24, h: 0.06, tilt: 0.06, drl: 'bar', proj: 1 },
    grille: { kind: 'honeycomb', w: 0.36, h: 0.06, stripe: 0xd0021b },
    intake: { kind: 'honeycomb', w: 0.56, h: 0.13 },
    tail: { kind: 'rect', x: 0.35, w: 0.22, h: 0.07 },
    extras: { roofSpoiler: true },
  },
  // GR86-class: slim lamps with an L graphic, wide low trapezoid mesh grille, fender vents, ducktail, slim 3D tails.
  kitsune: {
    head: { kind: 'slim', x: 0.33, w: 0.24, h: 0.05, tilt: 0.14, drl: 'L', proj: 2 },
    grille: { kind: 'none', w: 0, h: 0 },
    intake: { kind: 'trapezoid', w: 0.56, h: 0.15 },
    tail: { kind: 'thin', x: 0.35, w: 0.24, h: 0.06 },
    extras: { fenderVent: true, ducktail: true },
  },
  // Mustang-class: slim angular lamps with three vertical LED bars, big shark-nose grille, bonnet vents, triple-bar tails on a black panel.
  aandhi: {
    head: { kind: 'slim', x: 0.33, w: 0.22, h: 0.055, tilt: 0.1, drl: 'triple', proj: 1 },
    grille: { kind: 'shark', w: 0.46, h: 0.2 },
    intake: { kind: 'mesh', w: 0.4, h: 0.06 },
    tail: { kind: 'triple', x: 0.33, w: 0.2, h: 0.1, panel: true },
    extras: { hoodVents: true },
  },
  // Dzire-class: slim swept lamps with a row of LED cubes, big trapezoid grille of horizontal slats under a chrome bar, corner fogs, horizontal tails joined by chrome, boot-lip spoiler.
  dzire: {
    head: { kind: 'slim', x: 0.33, w: 0.25, h: 0.06, tilt: 0.12, drl: 'bar', proj: 3 },
    grille: { kind: 'slats', w: 0.42, h: 0.13, chromeBar: true },
    intake: { kind: 'mesh', w: 0.42, h: 0.06 },
    tail: { kind: 'rect', x: 0.36, w: 0.22, h: 0.075, chrome: true },
    extras: { ducktail: true },
  },
  // Creta-class: full-width LED band with inverted-L ends above a big slatted grille, square quad-LED lamps low in the corners, silver skid plate, full-width tail bar, cladding, rails.
  creta: {
    head: { kind: 'rect', x: 0.36, w: 0.15, h: 0.08, drl: 'none', proj: 2, dy: 0.14, topBar: 'full' },
    grille: { kind: 'slats', w: 0.5, h: 0.2 },
    intake: { kind: 'trapezoid', w: 0.4, h: 0.08 },
    tail: { kind: 'thin', x: 0.38, w: 0.2, h: 0.05, bar: true },
    extras: { cladding: true, roofRails: true, roofSpoiler: true },
  },
  // Nexon-class: slim LED strips high on the bonnet edge joined in the middle, projectors low in wide intake-like brackets, big lower mesh, connected V-graphic tails, cladding, rails.
  nexon: {
    head: { kind: 'rect', x: 0.35, w: 0.17, h: 0.09, drl: 'none', proj: 1, dy: 0.15, topBar: 'split' },
    grille: { kind: 'none', w: 0, h: 0 },
    intake: { kind: 'mesh', w: 0.5, h: 0.12 },
    tail: { kind: 'y', x: 0.37, w: 0.2, h: 0.05, bar: true },
    extras: { cladding: true, roofRails: true, roofSpoiler: true },
  },
  // Wagon R-class: tall upright face, big rectangular lamps meeting a slim grille with a chrome bar, tall vertical tails high in the D-pillar.
  wagonr: {
    head: { kind: 'rect', x: 0.32, w: 0.21, h: 0.13, drl: 'none', proj: 0 },
    grille: { kind: 'slats', w: 0.34, h: 0.08, chromeBar: true },
    intake: { kind: 'mesh', w: 0.4, h: 0.07 },
    tail: { kind: 'vertical', x: 0.385, w: 0.065, h: 0.34 },
    extras: {},
  },
  // Ertiga-class: swept projector lamps, chrome "winged" slatted grille, wrap-round L tails joined by a chrome bar, roof spoiler.
  ertiga: {
    head: { kind: 'slim', x: 0.33, w: 0.25, h: 0.08, tilt: 0.14, drl: 'none', proj: 1 },
    grille: { kind: 'slats', w: 0.38, h: 0.12, chromeBar: true },
    intake: { kind: 'mesh', w: 0.46, h: 0.07 },
    tail: { kind: 'wrap', x: 0.38, w: 0.18, h: 0.1, chrome: true },
    extras: { roofSpoiler: true },
  },
  // Huracán-class: thin angular lamps with a Y DRL, big trapezoid corner intakes, side scoops, thin Y tails, rear mesh, high twin exhausts.
  raftaar: {
    head: { kind: 'slim', x: 0.33, w: 0.26, h: 0.04, tilt: 0.16, drl: 'Y', proj: 0 },
    grille: { kind: 'none', w: 0, h: 0 },
    intake: { kind: 'trapezoid', w: 0.3, h: 0.09, corners: true },
    tail: { kind: 'y', x: 0.34, w: 0.22, h: 0.045 },
    extras: { sideScoops: true, rearMesh: true },
  },
};
