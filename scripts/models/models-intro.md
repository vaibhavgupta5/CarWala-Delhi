<!-- Written by scripts/models/page.ts. Edit scripts/models/catalogue.ts, models-intro.md or models-outro.md instead. -->
# 3D models

{{COUNT}} models from the game as plain `.glb` files ({{SIZE}} in all), ready for Blender, Unity, Godot, three.js or anything else that reads glTF 2.0. Each picture was rendered from the file it sits next to.

{{TOC}}
- [Using a model](#using-a-model)
- [Regenerating the files](#regenerating-the-files)

## What to expect

- **Units** are metres and sizes are real. **+Y is up, +Z is forward**, and +X is the model's left.
- **The origin** is on the ground, in the middle of the model. The SUV kit is the exception: it floats where it sits on the car.
- **Materials** are ordinary glTF metal/rough materials with plain names (`paint`, `glass`, `tyre`). No extensions are needed to open a file, apart from what the plane files bring.
- **Nodes** have names you can search for: `body`, `driver`, `turret`, `gun` and the wheels `wheel_fl`, `wheel_fr`, `wheel_rl`, `wheel_rr`, which turn on their own axles. The motorcycle uses only `wheel_fl` and `wheel_rl`, and the auto rickshaw's front wheel is `wheel_fl`; the tank's wheels and tracks are in `running_gear`. The steering wheel is part of the body.
- **Mirrored halves.** Most vehicles are symmetrical, so one half is stored once and shown twice: `body_half_l` and `body_half_r` share a mesh, the second with a scale of -1 on x. Whatever is not symmetrical is in `body_mesh`.
- Names on the vehicles are parodies. The shapes are modelled on real vehicles, whose names and trademarks belong to their owners.

The models are under [CC BY 4.0](../models/LICENSE.txt): use them anywhere, commercial work included, and [give credit](../models/README.md).
