/**
 * Render layers. Layer 0 is everything the player sees. The others hold cheap stand-ins
 * that only special cameras enable.
 */
/** Merged shadow casters of the streamed city tiles (the sun's shadow camera). */
export const SHADOW_LAYER = 1;
/** Merged, flat-coloured city tiles for the car's reflection probe. */
export const REFLECT_LAYER = 2;
