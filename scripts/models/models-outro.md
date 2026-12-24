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
