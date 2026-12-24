# Car models

Each car is one spec, `specs/<id>.ts` (ids in `src/cars/catalog.ts`), traced from drawings and photos of the
real car. `node scripts/cars/build-cars.ts <id>` turns it into `public/cars/<id>.bin` (the car you drive) and
`<id>.far.bin` (the same car for traffic). At run time `src/cars/baked.ts` loads them and `src/cars/realCar.ts`
adds paint, glass, lamps, wheels, driver, plates and whatever was fitted in the garage. `specs/chhotu.ts` is the
worked example; `engine.ts`, `parts.ts` and `common.ts` document every call.

## Coordinates

Metres. `s` runs back from the front bumper (0) to the rear bumper (L), `y` up from the ground, `x` out from the
centre line. Only the left half (x >= 0) is modelled and mirrored; `{ single: true }` adds something once.
Outlines are drawn in a view: `side` [s, y], `front`/`rear` [x, y], `top` [s, x].

## Order of work

1. **Meta**: real length, width (without mirrors), height, front overhang `fo`, wheelbase, plates, driver, wheel.
2. **Solids**: usually `body` (up to the belt line), `cab` (glasshouse and roof) and separate plastic bumpers.
   A solid is a rounded intersection of `top(x, s)`, `side(y, s)`, `front(x, y)`, `rear(x, y)`, `bottom(x, s)`:
   the numbers you read off the views. `stack` builds a side surface from one curve per height.
   Get silhouette, tumblehome, shoulder and nose/tail plan curvature right before adding any detail.
3. **Arches**, then **glass** (`window`), **creases**, **panel gaps**, then face, tail, sides, cowl, inside.
4. `open` the body under the cabin, `lining` the pillars and doors, `cabin` the seats and dashboard.

## Things that bite

- Surfaces must be continuous: a step in `top`/`bottom`/`side` tears the mesh. Use `curve`.
- Two solids that nearly coincide make a ragged join: sink one 5 cm into the other.
- `cut` acts on every material unless `from` is given. Later cuts can hit walls made by earlier ones.
- `lamp` cuts `paint` only by default. A lamp that wraps round a corner needs an outline per view.
- `lathe` profiles run from the middle outwards and then face along `look`.
- A crease needs a `corner` level in the side surface at the same height and a `crease` call along it.
- Fittings inside a lamp must sit between its lens and its bowl (`depth`).
- Regions (materials): paint gloss trim rubber gap mesh housing liner lining dash seat under soot · chrome silver
  bowl exhaust dark · glass screen lens lensRed lensAmber lensDark mirror · head drl tail stop reverse ind reflector.
  `x@spoiler` / `x@bumper` disappears when the garage fits a spoiler / bumper kit.
  `x@near` (grille ribs, honeycomb) is left out of the traffic model and the shadow.
- Budget: about 80,000 triangles near, 4,000 far, 700 KB.
- The far body comes from `far.ts`: all surfaces are reduced in one piece, so glass, frames and paint keep meeting.
- Coloured patches on a wheel's face (Tiago EV) are `inlay` in the wheel's description.
