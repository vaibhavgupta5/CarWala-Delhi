<!-- Written by scripts/models/page.ts. Edit scripts/models/catalogue.ts, models-intro.md or models-outro.md instead. -->
# 3D models

123 models from the game as plain `.glb` files (54 MB in all), ready for Blender, Unity, Godot, three.js or anything else that reads glTF 2.0. Each picture was rendered from the file it sits next to.

- [Vehicles you can drive](#vehicles-you-can-drive) (22)
- [Garage parts](#garage-parts) (10)
- [City traffic](#city-traffic) (14)
- [People](#people) (10)
- [Animals](#animals) (6)
- [Street furniture](#street-furniture) (18)
- [Trains](#trains) (13)
- [Landmarks](#landmarks) (26)
- [Planes](#planes) (4)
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

## Vehicles you can drive

The player's garage: full bodies with cabins, lamps, plates, wheels on their own axles and a driver you can delete.

<img src="images/models/vehicles.webp" alt="Vehicles you can drive: all 22 models" width="100%">

| Picture | Model | Triangles | Length × width × height (m) | File |
| --- | --- | ---: | --- | --- |
| <a href="images/models/vehicles/chhotu.webp"><img src="images/models/vehicles/chhotu.webp" alt="Naruti 800" width="260"></a> | **Naruti 800**<br>The small 1980s hatchback that put India on wheels | 94,830 | 3.4 × 1.6 × 1.4 | [chhotu.glb](../models/vehicles/chhotu.glb)<br>1.2 MB |
| <a href="images/models/vehicles/tuktuk.webp"><img src="images/models/vehicles/tuktuk.webp" alt="Gajaj RE Compact" width="260"></a> | **Gajaj RE Compact**<br>The green and yellow CNG auto rickshaw | 57,656 | 2.7 × 1.5 × 1.7 | [tuktuk.glb](../models/vehicles/tuktuk.glb)<br>1.0 MB |
| <a href="images/models/vehicles/bullet.webp"><img src="images/models/vehicles/bullet.webp" alt="Koyal Enfield Classic 350" width="260"></a> | **Koyal Enfield Classic 350**<br>The thumping single-cylinder classic motorcycle, with a rider | 58,040 | 2.1 × 0.80 × 1.9 | [bullet.glb](../models/vehicles/bullet.glb)<br>1.3 MB |
| <a href="images/models/vehicles/dabba.webp"><img src="images/models/vehicles/dabba.webp" alt="Naruti Omni" width="260"></a> | **Naruti Omni**<br>The boxy sliding-door van | 98,271 | 3.4 × 1.7 × 1.6 | [dabba.glb](../models/vehicles/dabba.glb)<br>1.2 MB |
| <a href="images/models/vehicles/wagonr.webp"><img src="images/models/vehicles/wagonr.webp" alt="Naruti Wagon R" width="260"></a> | **Naruti Wagon R**<br>The tall family hatchback | 100,184 | 3.7 × 1.9 × 1.7 | [wagonr.glb](../models/vehicles/wagonr.glb)<br>1.3 MB |
| <a href="images/models/vehicles/dzire.webp"><img src="images/models/vehicles/dzire.webp" alt="Naruti Dzire" width="260"></a> | **Naruti Dzire**<br>The compact sedan every cab company runs | 108,802 | 4.0 × 1.9 × 1.5 | [dzire.glb](../models/vehicles/dzire.glb)<br>1.3 MB |
| <a href="images/models/vehicles/bijli.webp"><img src="images/models/vehicles/bijli.webp" alt="Bata Tiago EV" width="260"></a> | **Bata Tiago EV**<br>The small electric hatchback | 104,439 | 3.8 × 1.9 × 1.9 | [bijli.glb](../models/vehicles/bijli.glb)<br>1.3 MB |
| <a href="images/models/vehicles/ertiga.webp"><img src="images/models/vehicles/ertiga.webp" alt="Naruti Ertiga" width="260"></a> | **Naruti Ertiga**<br>The seven-seat people carrier | 125,967 | 4.4 × 2.1 × 1.9 | [ertiga.glb](../models/vehicles/ertiga.glb)<br>1.5 MB |
| <a href="images/models/vehicles/badshah.webp"><img src="images/models/vehicles/badshah.webp" alt="Gonda City" width="260"></a> | **Gonda City**<br>The mid-size sedan | 121,459 | 4.6 × 2.0 × 1.5 | [badshah.glb](../models/vehicles/badshah.glb)<br>1.5 MB |
| <a href="images/models/vehicles/nexon.webp"><img src="images/models/vehicles/nexon.webp" alt="Bata Nexon" width="260"></a> | **Bata Nexon**<br>The compact SUV with the sloping roof | 109,610 | 4.0 × 2.0 × 1.6 | [nexon.glb](../models/vehicles/nexon.glb)<br>1.3 MB |
| <a href="images/models/vehicles/creta.webp"><img src="images/models/vehicles/creta.webp" alt="Byundai Creta" width="260"></a> | **Byundai Creta**<br>The mid-size SUV | 116,307 | 4.4 × 1.9 × 1.6 | [creta.glb](../models/vehicles/creta.glb)<br>1.4 MB |
| <a href="images/models/vehicles/shera.webp"><img src="images/models/vehicles/shera.webp" alt="Nahindra Scorpio-N" width="260"></a> | **Nahindra Scorpio-N**<br>The big body-on-frame SUV | 124,724 | 4.7 × 2.1 × 1.9 | [shera.glb](../models/vehicles/shera.glb)<br>1.5 MB |
| <a href="images/models/vehicles/thar.webp"><img src="images/models/vehicles/thar.webp" alt="Nahindra Thar" width="260"></a> | **Nahindra Thar**<br>The three-door off-roader | 103,003 | 4.0 × 2.0 × 1.8 | [thar.glb](../models/vehicles/thar.glb)<br>1.3 MB |
| <a href="images/models/vehicles/fortuner.webp"><img src="images/models/vehicles/fortuner.webp" alt="Royota Fortuner" width="260"></a> | **Royota Fortuner**<br>The large ladder-frame SUV | 116,885 | 4.8 × 2.1 × 1.8 | [fortuner.glb](../models/vehicles/fortuner.glb)<br>1.5 MB |
| <a href="images/models/vehicles/toofan.webp"><img src="images/models/vehicles/toofan.webp" alt="Wolkswagen Polo GTI" width="260"></a> | **Wolkswagen Polo GTI**<br>The hot hatchback | 123,610 | 4.1 × 1.9 × 1.6 | [toofan.glb](../models/vehicles/toofan.glb)<br>1.5 MB |
| <a href="images/models/vehicles/kitsune.webp"><img src="images/models/vehicles/kitsune.webp" alt="Royota GR86" width="260"></a> | **Royota GR86**<br>The rear-drive sports coupe | 86,425 | 4.3 × 2.0 × 1.3 | [kitsune.glb](../models/vehicles/kitsune.glb)<br>1.1 MB |
| <a href="images/models/vehicles/aandhi.webp"><img src="images/models/vehicles/aandhi.webp" alt="Gord Mustang GT" width="260"></a> | **Gord Mustang GT**<br>The V8 muscle car | 99,462 | 4.8 × 2.1 × 1.4 | [aandhi.glb](../models/vehicles/aandhi.glb)<br>1.3 MB |
| <a href="images/models/vehicles/raftaar.webp"><img src="images/models/vehicles/raftaar.webp" alt="Bamborghini Huracán" width="260"></a> | **Bamborghini Huracán**<br>The mid-engined V10 supercar | 100,655 | 4.5 × 2.1 × 1.2 | [raftaar.glb](../models/vehicles/raftaar.glb)<br>1.3 MB |
| <a href="images/models/vehicles/armado.webp"><img src="images/models/vehicles/armado.webp" alt="Nahindra Armado" width="260"></a> | **Nahindra Armado**<br>The light armoured vehicle with a roof gun; turret and gun are separate nodes | 87,019 | 4.7 × 2.1 × 3.5 | [armado.glb](../models/vehicles/armado.glb)<br>1.8 MB |
| <a href="images/models/vehicles/beast.webp"><img src="images/models/vehicles/beast.webp" alt="Badillac The Beast" width="260"></a> | **Badillac The Beast**<br>The armoured presidential limousine | 118,598 | 7.0 × 2.5 × 1.9 | [beast.glb](../models/vehicles/beast.glb)<br>1.5 MB |
| <a href="images/models/vehicles/f1.webp"><img src="images/models/vehicles/f1.webp" alt="Gerrari SF-25" width="260"></a> | **Gerrari SF-25**<br>The 2025 single-seater | 60,505 | 5.3 × 2.0 × 1.1 | [f1.glb](../models/vehicles/f1.glb)<br>1.1 MB |
| <a href="images/models/vehicles/arjun.webp"><img src="images/models/vehicles/arjun.webp" alt="BRDO Arjun Mk1A" width="260"></a> | **BRDO Arjun Mk1A**<br>The main battle tank; turret, gun and running gear are separate nodes | 89,737 | 11.0 × 3.9 × 4.5 | [arjun.glb](../models/vehicles/arjun.glb)<br>4.3 MB |

## Garage parts

Wheels and rear aero from the garage, on their own. Wheels turn round x, with the outer face towards +x; they stand on the ground, so their hub is half their height up. The spoilers are shaped to the hatchback they were taken from (vehicles/toofan.glb).

<img src="images/models/parts.webp" alt="Garage parts: all 10 models" width="100%">

| Model | Triangles | Length × width × height (m) | File |
| --- | ---: | --- | --- |
| **Mesh wheel**<br>Crossed thin spokes, with tyre and brake disc | 4,920 | 0.64 × 0.22 × 0.64 | [rim-mesh.glb](../models/parts/rim-mesh.glb)<br>184 KB |
| **Steel wheel**<br>Plain pressed steel wheel | 4,808 | 0.64 × 0.22 × 0.64 | [rim-steelie.glb](../models/parts/rim-steelie.glb)<br>141 KB |
| **Turbine wheel**<br>Swept-blade wheel | 4,568 | 0.64 × 0.22 × 0.64 | [rim-turbine.glb](../models/parts/rim-turbine.glb)<br>159 KB |
| **Split-spoke wheel**<br>Paired-spoke alloy | 4,480 | 0.64 × 0.22 × 0.64 | [rim-split-spoke.glb](../models/parts/rim-split-spoke.glb)<br>152 KB |
| **Five-spoke wheel**<br>Classic five-spoke alloy | 4,260 | 0.64 × 0.22 × 0.64 | [rim-five-spoke.glb](../models/parts/rim-five-spoke.glb)<br>134 KB |
| **Lip spoiler**<br>Low lip for the roof edge | 246 | 0.14 × 1.1 × 0.12 | [spoiler-lip.glb](../models/parts/spoiler-lip.glb)<br>13 KB |
| **Ducktail**<br>Upswept ducktail | 416 | 0.24 × 1.2 × 0.18 | [spoiler-ducktail.glb](../models/parts/spoiler-ducktail.glb)<br>22 KB |
| **Swan-neck GT wing**<br>Wing hung from above on swan-neck mounts | 1,660 | 0.38 × 1.2 × 0.23 | [spoiler-gt-wing.glb](../models/parts/spoiler-gt-wing.glb)<br>36 KB |
| **Pedestal wing**<br>Wing on two pedestals | 788 | 0.38 × 1.2 × 0.19 | [spoiler-pedestal.glb](../models/parts/spoiler-pedestal.glb)<br>21 KB |
| **SUV bull bar and lamp rack**<br>Steel bull bar, side steps and roof lamps, sized for vehicles/fortuner.glb | 892 | 3.5 × 2.0 × 1.7 | [gang-suv-kit.glb](../models/parts/gang-suv-kit.glb)<br>28 KB |

## City traffic

Light models for filling a street. Change the colour of the "paint" material to repaint one.

<img src="images/models/traffic.webp" alt="City traffic: all 14 models" width="100%">

| Picture | Model | Triangles | Length × width × height (m) | File |
| --- | --- | ---: | --- | --- |
|  | **Sedan**<br>The Dzire, simplified | 4,511 | 4.0 × 1.9 × 1.5 | [car.glb](../models/traffic/car.glb)<br>187 KB |
|  | **Yellow taxi**<br>The same sedan in taxi yellow | 4,511 | 4.0 × 1.9 × 1.5 | [taxi.glb](../models/traffic/taxi.glb)<br>187 KB |
|  | **Hatchback**<br>The Wagon R, simplified | 4,548 | 3.7 × 1.9 × 1.7 | [hatch.glb](../models/traffic/hatch.glb)<br>202 KB |
|  | **SUV**<br>The Creta, simplified | 4,576 | 4.4 × 1.9 × 1.6 | [suv.glb](../models/traffic/suv.glb)<br>187 KB |
|  | **People carrier**<br>The Ertiga, simplified | 4,487 | 4.4 × 2.1 × 1.7 | [mpv.glb](../models/traffic/mpv.glb)<br>191 KB |
|  | **Van**<br>The Omni, simplified | 4,426 | 3.4 × 1.7 × 1.6 | [van.glb](../models/traffic/van.glb)<br>192 KB |
| <a href="images/models/traffic/auto.webp"><img src="images/models/traffic/auto.webp" alt="Auto rickshaw" width="260"></a> | **Auto rickshaw**<br>Three-wheeler with its driver | 2,998 | 2.7 × 1.4 × 1.7 | [auto.glb](../models/traffic/auto.glb)<br>109 KB |
| <a href="images/models/traffic/erick.webp"><img src="images/models/traffic/erick.webp" alt="E-rickshaw" width="260"></a> | **E-rickshaw**<br>Battery rickshaw with its driver and passengers | 3,000 | 2.8 × 1.1 × 1.8 | [erick.glb](../models/traffic/erick.glb)<br>116 KB |
| <a href="images/models/traffic/bus.webp"><img src="images/models/traffic/bus.webp" alt="City bus" width="260"></a> | **City bus**<br>Low-floor Delhi city bus | 4,497 | 12.0 × 3.0 × 3.2 | [bus.glb](../models/traffic/bus.glb)<br>177 KB |
|  | **Tempo**<br>Small goods carrier | 2,997 | 3.8 × 1.7 × 1.8 | [tempo.glb](../models/traffic/tempo.glb)<br>105 KB |
|  | **Motorcycle**<br>Commuter motorcycle and rider | 2,496 | 1.9 × 0.70 × 1.8 | [bike.glb](../models/traffic/bike.glb)<br>102 KB |
| <a href="images/models/traffic/cyclerick.webp"><img src="images/models/traffic/cyclerick.webp" alt="Cycle rickshaw" width="260"></a> | **Cycle rickshaw**<br>Pedal rickshaw with its puller | 2,495 | 2.5 × 1.1 × 1.9 | [cyclerick.glb](../models/traffic/cyclerick.glb)<br>91 KB |
| <a href="images/models/traffic/thela.webp"><img src="images/models/traffic/thela.webp" alt="Vegetable cart" width="260"></a> | **Vegetable cart**<br>Hand cart loaded with vegetables, and its vendor | 2,494 | 2.7 × 1.1 × 1.8 | [thela.glb](../models/traffic/thela.glb)<br>93 KB |
| <a href="images/models/traffic/chaat.webp"><img src="images/models/traffic/chaat.webp" alt="Chaat cart" width="260"></a> | **Chaat cart**<br>Street food cart, and its vendor | 2,491 | 2.0 × 2.0 × 2.1 | [chaat.glb](../models/traffic/chaat.glb)<br>89 KB |

## People

Rigged with a 13-bone skeleton (hips, spine, head, arms, legs, feet), arms at the sides. No animations are included. Skin, face, top, bottom, hair, accent and shoes are separate materials sharing one small picture for shades and folds, so clothes can be recoloured (the skin and hair of the face are in its picture).

<img src="images/models/people.webp" alt="People: all 10 models" width="100%">

| Picture | Model | Triangles | Length × width × height (m) | File |
| --- | --- | ---: | --- | --- |
|  | **Man**<br>Shirt and trousers | 2,092 | 0.28 × 0.44 × 1.7 | [man.glb](../models/people/man.glb)<br>187 KB |
|  | **Man in kurta**<br>Kurta pyjama | 2,123 | 0.31 × 0.44 × 1.7 | [kurta.glb](../models/people/kurta.glb)<br>197 KB |
|  | **Woman in salwar kameez**<br>Salwar kameez with a dupatta | 2,468 | 0.32 × 0.43 × 1.7 | [salwar.glb](../models/people/salwar.glb)<br>229 KB |
| <a href="images/models/people/saree.webp"><img src="images/models/people/saree.webp" alt="Woman in saree" width="260"></a> | **Woman in saree**<br>Draped saree and blouse | 2,565 | 0.40 × 0.41 × 1.7 | [saree.glb](../models/people/saree.glb)<br>215 KB |
| <a href="images/models/people/sikh.webp"><img src="images/models/people/sikh.webp" alt="Sikh man" width="260"></a> | **Sikh man**<br>Turban and beard | 2,310 | 0.30 × 0.45 × 1.8 | [sikh.glb](../models/people/sikh.glb)<br>181 KB |
|  | **Old man**<br>Kurta, white hair and glasses | 2,102 | 0.59 × 0.44 × 1.7 | [elder.glb](../models/people/elder.glb)<br>189 KB |
| <a href="images/models/people/gang-boss.webp"><img src="images/models/people/gang-boss.webp" alt="Gang boss" width="260"></a> | **Gang boss**<br>Dinner suit, scarf and gold pistol | 2,447 | 0.33 × 0.51 × 1.7 | [gang-boss.glb](../models/people/gang-boss.glb)<br>199 KB |
|  | **Gangster in a suit**<br>Dinner suit and pistol | 2,274 | 0.32 × 0.51 × 1.7 | [gang-suit.glb](../models/people/gang-suit.glb)<br>191 KB |
| <a href="images/models/people/gang-street.webp"><img src="images/models/people/gang-street.webp" alt="Street gangster" width="260"></a> | **Street gangster**<br>Vest and dhoti, with a lathi | 2,468 | 0.33 × 0.47 × 2.0 | [gang-street.glb](../models/people/gang-street.glb)<br>194 KB |
|  | **Street gangster with a headband**<br>Vest and dhoti, with a country pistol | 2,395 | 0.33 × 0.47 × 1.7 | [gang-band.glb](../models/people/gang-band.glb)<br>186 KB |

## Animals

Street animals in a standing pose, coats painted into a texture. They have no skeleton.

<img src="images/models/animals.webp" alt="Animals: all 6 models" width="100%">

| Picture | Model | Triangles | Length × width × height (m) | File |
| --- | --- | ---: | --- | --- |
| <a href="images/models/animals/cow-zebu.webp"><img src="images/models/animals/cow-zebu.webp" alt="White zebu cow" width="260"></a> | **White zebu cow**<br>The humped street cow of north India | 2,761 | 2.2 × 0.61 × 1.7 | [cow-zebu.glb](../models/animals/cow-zebu.glb)<br>208 KB |
|  | **Patched cow**<br>The same cow with a patched coat | 2,761 | 2.2 × 0.61 × 1.7 | [cow-patched.glb](../models/animals/cow-patched.glb)<br>267 KB |
|  | **Grey zebu cow**<br>Darker over the hump, neck and knees | 2,761 | 2.2 × 0.61 × 1.7 | [cow-grey.glb](../models/animals/cow-grey.glb)<br>205 KB |
| <a href="images/models/animals/dog-indie.webp"><img src="images/models/animals/dog-indie.webp" alt="Street dog" width="260"></a> | **Street dog**<br>The Indian pariah dog | 1,578 | 0.84 × 0.19 × 0.73 | [dog-indie.glb](../models/animals/dog-indie.glb)<br>146 KB |
|  | **Patched street dog**<br>Tan and white coat | 1,578 | 0.84 × 0.19 × 0.73 | [dog-patched.glb](../models/animals/dog-patched.glb)<br>193 KB |
|  | **Black and tan dog**<br>Dark coat with tan legs | 1,578 | 0.84 × 0.19 × 0.73 | [dog-black.glb](../models/animals/dog-black.glb)<br>159 KB |

## Street furniture

What lines the roads. Sizes are real.

<img src="images/models/props.webp" alt="Street furniture: all 18 models" width="100%">

| Picture | Model | Triangles | Length × width × height (m) | File |
| --- | --- | ---: | --- | --- |
| <a href="images/models/props/tree.webp"><img src="images/models/props/tree.webp" alt="Tree" width="260"></a> | **Tree**<br>Street tree with leaf cards | 826 | 8.9 × 9.2 × 10.5 | [tree.glb](../models/props/tree.glb)<br>318 KB |
|  | **Shrub**<br>Hedge or median planting | 88 | 1.5 × 1.4 × 1.2 | [shrub.glb](../models/props/shrub.glb)<br>255 KB |
|  | **Rock**<br>Boulder; sink it into the ground a little | 80 | 1.3 × 1.2 × 0.92 | [rock.glb](../models/props/rock.glb)<br>12 KB |
|  | **Tree guard**<br>Iron cage that protects a young tree | 24 | 0.84 × 0.84 × 1.4 | [guard.glb](../models/props/guard.glb)<br>3 KB |
|  | **Street light**<br>Single-arm street light | 100 | 2.4 × 0.40 × 9.2 | [streetlight.glb](../models/props/streetlight.glb)<br>5 KB |
|  | **Electricity pole**<br>Concrete pole with cross-arms | 254 | 0.81 × 1.5 × 8.0 | [pole.glb](../models/props/pole.glb)<br>14 KB |
|  | **Traffic signal**<br>Post, head and lenses | 158 | 0.41 × 0.60 × 3.7 | [signal.glb](../models/props/signal.glb)<br>19 KB |
|  | **Bollard**<br>Footpath bollard | 40 | 0.20 × 0.20 × 0.83 | [bollard.glb](../models/props/bollard.glb)<br>12 KB |
|  | **Traffic police booth**<br>Traffic police cabin with a striped umbrella | 64 | 3.0 × 3.0 × 3.3 | [booth.glb](../models/props/booth.glb)<br>14 KB |
| <a href="images/models/props/stall.webp"><img src="images/models/props/stall.webp" alt="Chai stall" width="260"></a> | **Chai stall**<br>Tea stall under a tarpaulin | 298 | 2.4 × 3.1 × 2.4 | [stall.glb](../models/props/stall.glb)<br>25 KB |
|  | **Shop awning**<br>Corrugated sheet over a shop front | 4 | 0.98 × 1.0 × 0.44 | [awning.glb](../models/props/awning.glb)<br>7 KB |
|  | **AC outdoor unit**<br>Split-AC outdoor unit | 36 | 0.38 × 0.80 × 0.59 | [ac.glb](../models/props/ac.glb)<br>8 KB |
|  | **Water tank**<br>Black rooftop water tank | 40 | 1.1 × 1.1 × 1.3 | [tank.glb](../models/props/tank.glb)<br>2 KB |
| <a href="images/models/props/ramp.webp"><img src="images/models/props/ramp.webp" alt="Stunt ramp" width="260"></a> | **Stunt ramp**<br>Steel jump ramp with hazard bands | 356 | 13.2 × 3.3 × 1.4 | [ramp.glb](../models/props/ramp.glb)<br>27 KB |
| <a href="images/models/props/metro-entrance.webp"><img src="images/models/props/metro-entrance.webp" alt="Metro entrance" width="260"></a> | **Metro entrance**<br>Stairwell, canopy and board | 160 | 7.8 × 4.0 × 3.5 | [metro-entrance.glb](../models/props/metro-entrance.glb)<br>24 KB |
|  | **Metro sign**<br>Station sign on a pole | 48 | 0.16 × 2.2 × 4.6 | [metro-sign.glb](../models/props/metro-sign.glb)<br>15 KB |
|  | **City wall**<br>Stretch of sandstone wall | 1,380 | 7.4 × 40.0 × 15.0 | [city-wall.glb](../models/props/city-wall.glb)<br>127 KB |
| <a href="images/models/props/city-wall-bastion.webp"><img src="images/models/props/city-wall-bastion.webp" alt="Wall bastion" width="260"></a> | **Wall bastion**<br>Octagonal bastion with a domed pavilion | 452 | 19.8 × 19.8 × 23.1 | [city-wall-bastion.glb](../models/props/city-wall-bastion.glb)<br>74 KB |

## Trains

Rolling stock of the metro and the main line, at real size. Each car is one mesh with one painted picture; the lamps and lit signs are in a second one.

<img src="images/models/trains.webp" alt="Trains: all 13 models" width="100%">

| Picture | Model | Triangles | Length × width × height (m) | File |
| --- | --- | ---: | --- | --- |
| <a href="images/models/trains/metro-cab.webp"><img src="images/models/trains/metro-cab.webp" alt="Metro driving car" width="260"></a> | **Metro driving car**<br>Steel end car of the Blue, Yellow and Red Lines, 21.3 m | 1,722 | 21.6 × 3.3 × 5.0 | [metro-cab.glb](../models/trains/metro-cab.glb)<br>243 KB |
| <a href="images/models/trains/metro.webp"><img src="images/models/trains/metro.webp" alt="Metro car" width="260"></a> | **Metro car**<br>Middle car with four doors a side | 1,156 | 21.5 × 3.3 × 4.0 | [metro.glb](../models/trains/metro.glb)<br>189 KB |
|  | **Metro driving car, Violet Line**<br>The later steel type, with one wide windscreen | 1,706 | 21.6 × 3.3 × 5.0 | [metro-cab-violet.glb](../models/trains/metro-cab-violet.glb)<br>239 KB |
|  | **Metro driving car, Magenta Line**<br>The driverless type with a black mask | 1,706 | 21.6 × 3.3 × 5.0 | [metro-cab-magenta.glb](../models/trains/metro-cab-magenta.glb)<br>246 KB |
|  | **Airport line driving car**<br>White, with a dark window band and red arcs | 1,706 | 21.6 × 3.3 × 5.0 | [metro-cab-airport.glb](../models/trains/metro-cab-airport.glb)<br>239 KB |
| <a href="images/models/trains/loco.webp"><img src="images/models/trains/loco.webp" alt="Electric locomotive" width="260"></a> | **Electric locomotive**<br>Six-axle main-line locomotive with two pantographs | 2,668 | 20.3 × 3.2 × 5.0 | [loco.glb](../models/trains/loco.glb)<br>262 KB |
| <a href="images/models/trains/coach.webp"><img src="images/models/trains/coach.webp" alt="Railway coach" width="260"></a> | **Railway coach**<br>Air-conditioned main-line coach, red over grey | 1,374 | 23.6 × 3.2 × 4.1 | [coach.glb](../models/trains/coach.glb)<br>195 KB |
|  | **Generator car**<br>The louvred car at the end of a coach train | 1,404 | 23.6 × 3.2 × 4.3 | [power-car.glb](../models/trains/power-car.glb)<br>186 KB |
|  | **Express driving car**<br>White and blue self-propelled express | 1,360 | 20.3 × 3.2 × 5.0 | [express-cab.glb](../models/trains/express-cab.glb)<br>190 KB |
|  | **Express car**<br>Middle car of the express | 1,024 | 23.6 × 3.2 × 4.0 | [express.glb](../models/trains/express.glb)<br>159 KB |
|  | **Open wagons**<br>A pair of open wagons with coal | 1,624 | 23.6 × 3.3 × 3.3 | [open-wagon.glb](../models/trains/open-wagon.glb)<br>165 KB |
|  | **Tank wagons**<br>A pair of oil tank wagons | 1,884 | 23.6 × 3.0 × 4.1 | [tank-wagon.glb](../models/trains/tank-wagon.glb)<br>158 KB |
|  | **Guard's van**<br>A wagon and the guard's van that ends a goods train | 1,620 | 23.6 × 3.3 × 3.8 | [guard-van.glb](../models/trains/guard-van.glb)<br>178 KB |

## Landmarks

Delhi's monuments at real size, built on their OpenStreetMap footprints. The front faces +z.

<img src="images/models/landmarks.webp" alt="Landmarks: all 26 models" width="100%">

| Picture | Model | Triangles | Length × width × height (m) | File |
| --- | --- | ---: | --- | --- |
| <a href="images/models/landmarks/lahori-gate.webp"><img src="images/models/landmarks/lahori-gate.webp" alt="Lahori Gate, Red Fort" width="260"></a> | **Lahori Gate, Red Fort**<br>The main gate of the Red Fort | 6,169 | 21.9 × 50.3 × 35.2 | [lahori-gate.glb](../models/landmarks/lahori-gate.glb)<br>559 KB |
| <a href="images/models/landmarks/red-fort-wall.webp"><img src="images/models/landmarks/red-fort-wall.webp" alt="Red Fort wall" width="260"></a> | **Red Fort wall**<br>A stretch of the fort wall with two towers | 1,694 | 19.8 × 67.8 × 29.9 | [red-fort-wall.glb](../models/landmarks/red-fort-wall.glb)<br>346 KB |
| <a href="images/models/landmarks/jama-masjid.webp"><img src="images/models/landmarks/jama-masjid.webp" alt="Jama Masjid" width="260"></a> | **Jama Masjid**<br>Shah Jahan's congregational mosque | 25,107 | 145.1 × 161.5 × 53.0 | [jama-masjid.glb](../models/landmarks/jama-masjid.glb)<br>1.7 MB |
| <a href="images/models/landmarks/india-gate.webp"><img src="images/models/landmarks/india-gate.webp" alt="India Gate" width="260"></a> | **India Gate**<br>The war memorial arch | 866 | 17.8 × 27.3 × 42.0 | [india-gate.glb](../models/landmarks/india-gate.glb)<br>213 KB |
| <a href="images/models/landmarks/india-gate-canopy.webp"><img src="images/models/landmarks/india-gate-canopy.webp" alt="India Gate canopy" width="260"></a> | **India Gate canopy**<br>The sandstone canopy behind the arch | 1,418 | 16.0 × 16.0 × 23.2 | [india-gate-canopy.glb](../models/landmarks/india-gate-canopy.glb)<br>231 KB |
| <a href="images/models/landmarks/humayuns-tomb.webp"><img src="images/models/landmarks/humayuns-tomb.webp" alt="Humayun's Tomb" width="260"></a> | **Humayun's Tomb**<br>The Mughal garden tomb of 1570 | 13,452 | 110.2 × 96.2 × 47.5 | [humayuns-tomb.glb](../models/landmarks/humayuns-tomb.glb)<br>1.1 MB |
| <a href="images/models/landmarks/gurdwara-sis-ganj.webp"><img src="images/models/landmarks/gurdwara-sis-ganj.webp" alt="Gurdwara Sis Ganj Sahib" width="260"></a> | **Gurdwara Sis Ganj Sahib**<br>The gurdwara in Chandni Chowk | 6,759 | 37.9 × 79.7 × 33.4 | [gurdwara-sis-ganj.glb](../models/landmarks/gurdwara-sis-ganj.glb)<br>445 KB |
| <a href="images/models/landmarks/gurdwara-bangla-sahib.webp"><img src="images/models/landmarks/gurdwara-bangla-sahib.webp" alt="Gurdwara Bangla Sahib" width="260"></a> | **Gurdwara Bangla Sahib**<br>The gurdwara near Connaught Place | 10,336 | 45.7 × 39.0 × 34.2 | [gurdwara-bangla-sahib.glb](../models/landmarks/gurdwara-bangla-sahib.glb)<br>618 KB |
| <a href="images/models/landmarks/city-gate.webp"><img src="images/models/landmarks/city-gate.webp" alt="City gate" width="260"></a> | **City gate**<br>The gates of Old Delhi: Ajmeri, Turkman and Delhi Gate share this shape | 1,532 | 14.4 × 18.2 × 14.1 | [city-gate.glb](../models/landmarks/city-gate.glb)<br>350 KB |
| <a href="images/models/landmarks/samrat-yantra.webp"><img src="images/models/landmarks/samrat-yantra.webp" alt="Samrat Yantra" width="260"></a> | **Samrat Yantra**<br>The giant sundial of Jantar Mantar | 372 | 27.4 × 27.4 × 21.8 | [samrat-yantra.glb](../models/landmarks/samrat-yantra.glb)<br>132 KB |
| <a href="images/models/landmarks/ram-yantra.webp"><img src="images/models/landmarks/ram-yantra.webp" alt="Ram Yantra" width="260"></a> | **Ram Yantra**<br>One of Jantar Mantar's pair of pillared drums | 632 | 17.3 × 17.3 × 7.8 | [ram-yantra.glb](../models/landmarks/ram-yantra.glb)<br>133 KB |
| <a href="images/models/landmarks/jai-prakash-yantra.webp"><img src="images/models/landmarks/jai-prakash-yantra.webp" alt="Jai Prakash Yantra" width="260"></a> | **Jai Prakash Yantra**<br>One of Jantar Mantar's pair of bowls | 444 | 9.8 × 9.8 × 2.6 | [jai-prakash-yantra.glb](../models/landmarks/jai-prakash-yantra.glb)<br>202 KB |
| <a href="images/models/landmarks/misra-yantra.webp"><img src="images/models/landmarks/misra-yantra.webp" alt="Misra Yantra" width="260"></a> | **Misra Yantra**<br>The heart-shaped instrument of Jantar Mantar | 260 | 10.0 × 12.5 × 7.8 | [misra-yantra.glb](../models/landmarks/misra-yantra.glb)<br>122 KB |
| <a href="images/models/landmarks/muhammad-shah-tomb.webp"><img src="images/models/landmarks/muhammad-shah-tomb.webp" alt="Tomb of Muhammad Shah Sayyid" width="260"></a> | **Tomb of Muhammad Shah Sayyid**<br>Octagonal tomb in Lodhi Garden | 6,288 | 23.8 × 23.8 × 20.9 | [muhammad-shah-tomb.glb](../models/landmarks/muhammad-shah-tomb.glb)<br>538 KB |
| <a href="images/models/landmarks/sikandar-lodi-tomb.webp"><img src="images/models/landmarks/sikandar-lodi-tomb.webp" alt="Tomb of Sikandar Lodi" width="260"></a> | **Tomb of Sikandar Lodi**<br>Octagonal tomb in Lodhi Garden | 3,616 | 22.8 × 22.8 × 20.6 | [sikandar-lodi-tomb.glb](../models/landmarks/sikandar-lodi-tomb.glb)<br>397 KB |
| <a href="images/models/landmarks/isa-khan-tomb.webp"><img src="images/models/landmarks/isa-khan-tomb.webp" alt="Isa Khan's Tomb" width="260"></a> | **Isa Khan's Tomb**<br>Octagonal tomb beside Humayun's Tomb | 6,400 | 25.5 × 25.5 × 21.5 | [isa-khan-tomb.glb](../models/landmarks/isa-khan-tomb.glb)<br>545 KB |
| <a href="images/models/landmarks/sabz-burj.webp"><img src="images/models/landmarks/sabz-burj.webp" alt="Sabz Burj" width="260"></a> | **Sabz Burj**<br>The tiled tomb on the Nizamuddin roundabout | 1,948 | 15.7 × 15.7 × 22.3 | [sabz-burj.glb](../models/landmarks/sabz-burj.glb)<br>450 KB |
| <a href="images/models/landmarks/shisha-gumbad.webp"><img src="images/models/landmarks/shisha-gumbad.webp" alt="Shisha Gumbad" width="260"></a> | **Shisha Gumbad**<br>Square tomb in Lodhi Garden | 2,382 | 16.2 × 16.2 × 19.1 | [shisha-gumbad.glb](../models/landmarks/shisha-gumbad.glb)<br>316 KB |
| <a href="images/models/landmarks/bara-gumbad.webp"><img src="images/models/landmarks/bara-gumbad.webp" alt="Bara Gumbad" width="260"></a> | **Bara Gumbad**<br>Domed gateway with its mosque and guest house | 4,695 | 45.5 × 46.7 × 26.5 | [bara-gumbad.glb](../models/landmarks/bara-gumbad.glb)<br>537 KB |
| <a href="images/models/landmarks/firoz-shah-tomb.webp"><img src="images/models/landmarks/firoz-shah-tomb.webp" alt="Firoz Shah Tughlaq's Tomb" width="260"></a> | **Firoz Shah Tughlaq's Tomb**<br>The tomb at Hauz Khas | 1,392 | 15.6 × 15.6 × 19.9 | [firoz-shah-tomb.glb](../models/landmarks/firoz-shah-tomb.glb)<br>264 KB |
| <a href="images/models/landmarks/hauz-khas-madrasa.webp"><img src="images/models/landmarks/hauz-khas-madrasa.webp" alt="Hauz Khas Madrasa" width="260"></a> | **Hauz Khas Madrasa**<br>The two wings of the college by the tank | 6,818 | 96.3 × 115.4 × 15.0 | [hauz-khas-madrasa.glb](../models/landmarks/hauz-khas-madrasa.glb)<br>600 KB |
| <a href="images/models/landmarks/fatehpuri-masjid.webp"><img src="images/models/landmarks/fatehpuri-masjid.webp" alt="Fatehpuri Masjid" width="260"></a> | **Fatehpuri Masjid**<br>The mosque at the west end of Chandni Chowk | 4,549 | 83.0 × 74.4 × 27.7 | [fatehpuri-masjid.glb](../models/landmarks/fatehpuri-masjid.glb)<br>584 KB |
| <a href="images/models/landmarks/war-memorial.webp"><img src="images/models/landmarks/war-memorial.webp" alt="National War Memorial" width="260"></a> | **National War Memorial**<br>Obelisk, flame and rings of name walls | 1,256 | 55.5 × 55.5 × 16.1 | [war-memorial.glb](../models/landmarks/war-memorial.glb)<br>234 KB |
| <a href="images/models/landmarks/old-parliament.webp"><img src="images/models/landmarks/old-parliament.webp" alt="Old Parliament House" width="260"></a> | **Old Parliament House**<br>The round, colonnaded house of 1927 | 2,848 | 173.8 × 173.8 × 29.8 | [old-parliament.glb](../models/landmarks/old-parliament.glb)<br>279 KB |
| <a href="images/models/landmarks/new-parliament.webp"><img src="images/models/landmarks/new-parliament.webp" alt="New Parliament House" width="260"></a> | **New Parliament House**<br>The three-cornered house of 2023 | 1,090 | 194.8 × 169.9 × 39.7 | [new-parliament.glb](../models/landmarks/new-parliament.glb)<br>180 KB |
| <a href="images/models/landmarks/connaught-place.webp"><img src="images/models/landmarks/connaught-place.webp" alt="Connaught Place colonnade" width="260"></a> | **Connaught Place colonnade**<br>The white verandahs round the Inner Circle | 3,678 | 328.4 × 339.4 × 9.3 | [connaught-place.glb](../models/landmarks/connaught-place.glb)<br>319 KB |

## Planes

The planes at the airport, on their wheels. They are based on ["Jet airplane" by weirdybeardyman](https://opengameart.org/content/jet-airplane) from OpenGameArt (CC0), reshaped and repainted by [build-planes.ts](../scripts/planes/build-planes.ts). The airlines are fictional. More paint schemes for the same texture layout are in [liveries.jpg](../models/planes/liveries.jpg).

<img src="images/models/planes.webp" alt="Planes: all 4 models" width="100%">

| Picture | Model | Triangles | Length × width × height (m) | File |
| --- | --- | ---: | --- | --- |
| <a href="images/models/planes/narrow-body.webp"><img src="images/models/planes/narrow-body.webp" alt="Narrow-body airliner" width="260"></a> | **Narrow-body airliner**<br>Single-aisle jet with winglets | 4,518 | 38.0 × 35.2 × 10.5 | [narrow-body.glb](../models/planes/narrow-body.glb)<br>235 KB |
| <a href="images/models/planes/wide-body.webp"><img src="images/models/planes/wide-body.webp" alt="Wide-body airliner" width="260"></a> | **Wide-body airliner**<br>Long-haul twin | 5,510 | 63.9 × 58.2 × 15.7 | [wide-body.glb](../models/planes/wide-body.glb)<br>273 KB |
| <a href="images/models/planes/business-jet.webp"><img src="images/models/planes/business-jet.webp" alt="Business jet" width="260"></a> | **Business jet**<br>Small jet with its engines at the tail | 4,506 | 18.0 × 17.3 × 4.9 | [business-jet.glb](../models/planes/business-jet.glb)<br>233 KB |
| <a href="images/models/planes/passenger-jet-original.webp"><img src="images/models/planes/passenger-jet-original.webp" alt="Jet airplane" width="260"></a> | **Jet airplane**<br>The original model the others start from | 4,052 | 19.9 × 15.5 × 5.9 | [passenger-jet-original.glb](../models/planes/passenger-jet-original.glb)<br>149 KB |

## Using a model

**three.js**

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const { scene: car } = await new GLTFLoader().loadAsync('thar.glb');
scene.add(car);
car.getObjectByName('wheel_fl').rotation.x += 0.1; // roll a wheel
```

Metal and glass need something to reflect: set `scene.environment`.

**Blender**: File > Import > glTF 2.0. Blender turns the model to its own Z-up axes. To edit the two mirrored halves as one, select them, then Object > Relations > Make Single User > Object & Data, apply the scale and join them.

**Unity**: add the package `com.unity.cloud.gltfast` in the Package Manager, then drop the file into `Assets`. The model faces Unity's forward, +Z.

**Godot 4**: drop the file into the project; it opens as a scene. Godot's own forward is -Z, so turn the model half a turn if you move it with `-basis.z`.

**If a model looks white or flat**, your program is ignoring vertex colours. Traffic, people and landmarks multiply the material's colour by the `COLOR_0` attribute. In Blender, add a Color Attribute node and mix it into Base Color (Multiply).

## Regenerating the files

The models are built by the game's own code, so they are exported from it rather than drawn by hand:

```bash
npm install
CHROME=/path/to/chrome node scripts/models/export.ts            # everything
CHROME=/path/to/chrome node scripts/models/export.ts vehicles   # one group
CHROME=/path/to/chrome node scripts/models/export.ts vehicles/thar --no-pictures
node scripts/models/export.ts --page                            # only this page
```

`CHROME` is any Chrome, Chromium or Brave. Node 23.6 or newer runs the script directly. Every file is loaded back with three.js' `GLTFLoader` and checked (triangles, bounds, numbers, materials) before its picture is taken.

| File | What it does |
| --- | --- |
| [`scripts/models/catalogue.ts`](../scripts/models/catalogue.ts) | The list of models, their names and notes |
| [`scripts/models/builders.ts`](../scripts/models/builders.ts) | Builds each one with the game's code |
| [`scripts/models/tidy.ts`](../scripts/models/tidy.ts), [`bake.ts`](../scripts/models/bake.ts) | Turn game materials into plain glTF ones |
| [`scripts/models/studio.ts`](../scripts/models/studio.ts) | Exports, checks and photographs, in the browser |
| [`scripts/models/export.ts`](../scripts/models/export.ts) | Starts the browser and saves the files |
