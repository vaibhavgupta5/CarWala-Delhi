/**
 * The carved bands of the monuments' trim sheet (painted by monumentTextures.ts, used by
 * scripts/map/landmarks*.ts). One picture, 1024 x 2048: every band runs the full width and repeats
 * along it, so a frieze, a row of niches or a dome's gores of any length take one quad a wall.
 *
 * `y`, `h`: rows of the picture. `m`: metres along the wall that the full width covers at the band's
 * natural size; `r`: metres of height at that size. Colours: `tint` bands are pale stone and take the
 * vertex colour; the others are painted in their own colours.
 */
export const SHEET_W = 1024, SHEET_H = 2048;
const B = <T extends Record<string, [h: number, m: number, r: number]>>(t: T) => {
  let y = 0;
  const out = {} as Record<keyof T, { y: number; h: number; m: number; r: number }>;
  for (const k in t) {
    out[k] = { y, h: t[k][0], m: t[k][1], r: t[k][2] };
    y += t[k][0];
  }
  if (y > SHEET_H) throw new Error(`trim sheet is ${y - SHEET_H} rows too tall`);
  return out;
};
export const BAND = B({
  /** White marble panels of black calligraphy, framed in red sandstone (Jama Masjid's frieze): 2 panels. */
  callig: [128, 9, 1.5],
  /** Scrolling leaves and flowers in relief. Tint. */
  scroll: [64, 5, 0.32],
  /** Lotus petals. Tint. */
  lotus: [64, 5, 0.35],
  /** Red sandstone inlaid with white marble stars and panels (Humayun's Tomb). */
  star: [96, 8, 0.8],
  /** Pierced screen of hexagons. Tint. */
  jali: [96, 6, 0.6],
  /** Four blind cusped niches in panelled frames. Tint. */
  niche: [224, 10, 3],
  /** Four arched openings outlined in white marble, on red sandstone. */
  arcade: [224, 16, 5],
  /** Corbels under the eaves, with the shade between them. Tint. */
  bracket: [64, 6, 0.6],
  /** Sunk rectangular panels with moulded borders. Tint. */
  panel: [160, 12, 2],
  /** Red sandstone flutes with white marble fillets: 8 a width. */
  flute: [32, 4, 0.2],
  /** Marble gores with thin black ribs, foot to tip: 4 a width. */
  gores: [160, 8, 9],
  /** Old plastered dome, blackened by the rains, foot to tip. Tint. */
  oldDome: [160, 20, 9],
  /** Glazed tiles: cobalt, turquoise, yellow and white. */
  tile: [128, 5, 1],
  /** Limewash with damp under the coping and dirt at the foot. Tint. */
  limewash: [160, 16, 8],
  /** Four arched windows with shutters, on dressed stone. Tint. */
  window: [160, 12, 3.4],
  /** Eight single pictures: see CELL. */
  cells: [128, 0, 0],
});
export type Band = keyof typeof BAND;
/** Columns of the last band (each 1/8 of the width). */
export const CELL = { rosette: 0, disc: 1, wreath: 2, star: 3, flag: 4, board: 5, /* board is two wide */ khanda: 7 } as const;
/** Rows left out at a band's edges, so that its neighbours don't bleed in. */
const INSET = 3;
/** v at the foot and at the top of a band. */
export const vOf = (b: Band): [number, number] => [1 - (BAND[b].y + BAND[b].h - INSET) / SHEET_H, 1 - (BAND[b].y + INSET) / SHEET_H];
