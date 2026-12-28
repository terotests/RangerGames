# 3D with three.js's names

A game writes its 3D world with **three.js's names, the way React Three Fiber
does**: JSX under `<scene3d>` in `view()`, and a `THREE` object for what code
needs (loading glTF models, playing their animations, raycasting). The
engine draws it in Rust under the 2D view, depth-tested with WebGL on the
web and GLES on Android, or as sorted polygons where there is no GPU (the
Sliqtly Games screenshot tool, `?nogl`). This is the same split as M-Files'
`<scene3d>` (terotests/MFilesAPI), and the geometries come from RangerThree
(terotests/RangerThree, three.js's API in strict Rust), so
`<sphereGeometry args={[1, 32, 16]} />` has three.js's own vertices.

The older `rg.three("add", …)` commands keep working; a game may use both.
The two are separate scenes with a camera each (set `rg.three("camera", …)`
to the same place as the JSX camera), and the `rg.three` scene is drawn first,
so its solid objects stay behind the JSX world's. Its see-through objects
(`opacity` under 1: a light beam, a flame) are drawn after the JSX world and
add their colour to it, so a beam in front of a `<primitive>` lights it.
A see-through object with `layer: -1` is a backdrop: its light is added at the
far end, before the JSX world, so everything else is drawn over it (a glow, a
nebula, rays behind the figures).

Depth of field: `rg.three("add" | "set", { id, blur })` draws an object out
of focus. `blur` is how soft, in thousandths of a radian on the screen (the
blur's sigma: 2 is a little, 6 a lot; the same angle on a phone and in a
headset). The engine has no lens: the game says what is out of focus, e.g.
`blur = 4.5 * (1 - focus / distance) ** 2` for things behind what the camera
is focused on. Only the blurred objects cost: each level of them (objects
about as soft as each other, at most four) is painted into a small picture
the size of its box on the screen, coarser the softer it is, blurred there
and laid over the scene; the rest of the frame is drawn as before, with its
smooth edges. Sharp objects in front of a blurred one stay in front. For
solid objects on a host that paints with GL (phone, tablet, Quest, the web
by default, not with `?gl=0`); elsewhere, in the side-by-side stereo and for see-through
objects it is ignored and the object is sharp. Planets and the 2D view are
not blurred. Code: scene3d.rs `btris`, `Ranger3D crates/rg_gl/src/blur.rs`.

A name in the world: `rg.three("add", { id, shape: "label", text, x, y, z,
size: 14, color, opacity, align: "center" | "left" | "right", dx, dy, weight })`
draws `text` where (x, y, z) falls in the view, facing the viewer and the
same size on the screen whatever the distance (`set` changes text, place
and look; `visible: false` hides it). In VR each eye draws it at its place
(1.4× bigger), so a planet's name sits next to the planet when the head turns.

Code: `Ranger3D crates/rg3d/src/fiber.rs` (the world), `gltf.rs` (models, skins,
clips), `js/three.js` (`THREE`, serialization, taps, orbit controls).
Demo: `games/nappulasota`. Tests: `crates/rg_engine/tests/three_world.rs`.

## The world

```tsx
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const gltf = new GLTFLoader().loadSync("models/soldier.glb");   // or .load(url, onLoad)
const knight = gltf.scene;
const mixer = new THREE.AnimationMixer(knight);
mixer.clipAction("Idle").play();

function tick(dt) { mixer.update(dt); }

function view() {
  return (
    <div class="screen">
      <scene3d>
        <color attach="background" args={["#9fd3ff"]} />
        <fog attach="fog" args={["#9fd3ff", 14, 40]} />
        <perspectiveCamera position={[0, 6, 8]} fov={45} lookAt={[0, 0, 0]} />
        <orbitControls target={[0, 0, 0]} minDistance={4} maxDistance={16} maxPolarAngle={1.3} />
        <hemisphereLight args={["#ffffff", "#8a6e4b", 0.6]} />
        <directionalLight position={[3, 7, 4]} intensity={1.1} />
        <mesh name="a1" position={[0, -0.1, 0]} onClick={(e) => pick(e.object.name, e.point)}>
          <boxGeometry args={[1, 0.2, 1]} />
          <meshLambertMaterial color="#e9d3a6" />
        </mesh>
        <primitive object={knight} position={[0, 0, 0]} rotation={[0, Math.PI, 0]} scale={0.7}
          onClick={() => select()} />
      </scene3d>
      <div class="hud">…2D on top…</div>
    </div>
  );
}
```

| element | props |
| --- | --- |
| `scene3d` | `background` (a colour, as a shortcut) |
| `color attach="background"` | `args={[colour]}` |
| `fog attach="fog"` | `args={[colour, near, far]}` |
| `perspectiveCamera` | `position`, `fov` (75), `near`, `far`, `lookAt={[x, y, z]}`, `up`, `rotation`; the first one (or `makeDefault`) is the camera. Without one: React Three Fiber's default, fov 75 at `[0, 0, 5]` |
| `orbitControls` | drei's names: `target`, `minDistance`, `maxDistance`, `minPolarAngle`, `maxPolarAngle`, `minAzimuthAngle`, `maxAzimuthAngle`, `enableRotate`, `enableZoom`, `rotateSpeed`, `zoomSpeed`, `autoRotate`, `autoRotateSpeed`, `enabled`. One finger turns, two fingers or the wheel zoom. `rg.orbit.reset()` goes back to the camera's props, `rg.orbit.state()` gives `{target, radius, theta, phi}` |
| `ambientLight`, `directionalLight`, `pointLight`, `hemisphereLight` | `color` / `skyColor` + `groundColor`, `intensity`, `position`, `target` (directional), `distance`, `decay` (point), or three.js's constructor `args` |
| `spotLight` | `color`, `intensity`, `position`, `target`, `angle` (the cone's half angle, radians), `penumbra` (0…1: the share of the cone that fades out), `distance`, `decay` (0: the same at any distance), or `args` |
| `group` | a transform for its children |
| `mesh` | a `…Geometry` child and a `…Material` child (no geometry: a 1 × 1 × 1 box) |
| `primitive` | `object={gltf.scene}` (or a `.clone()` of it): a glTF model with its animation |

Every object: `name`, `position`, `rotation` (radians, `[x, y, z, order?]`),
`quaternion`, `scale` (number or `[x, y, z]`), the dashed forms
(`position-x`, `rotation-y`, `scale-z`), `visible`, `renderOrder` (without
a depth buffer lower orders are drawn first: give a big floor `-1`).

Geometries (three.js's constructor `args` and defaults): `box`, `plane`,
`sphere`, `cylinder`, `cone`, `circle`, `ring`, `torus`, `torusKnot`,
`capsule`, `tetrahedron`, `octahedron`, `icosahedron`, `dodecahedron`
(`…Geometry`).

### Your own geometry (BufferGeometry)

A shape the built-in geometries can't make (a road with its curves, a
ribbon, terrain) is three.js's `BufferGeometry`: corners (`position`, x y z
each), optional `normal` and `color` (r g b in linear light, or r g b a),
and an optional `index` (three corners a triangle; without it every three
corners are one). The engine keeps the arrays: they are sent once, and again
only after `setAttribute`, `setIndex` or `attribute.needsUpdate = true`.
Without normals the engine makes smooth ones (the faces around a corner,
weighted by area); `computeVertexNormals()` does the same in the game.
Corner colours show with `vertexColors` on the material (times its `color`).

```tsx
import * as THREE from "three";
const geo = new THREE.BufferGeometry();
geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 0, 1.5, 0], 3));
geo.setAttribute("color", new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1], 3));

// in view():
<mesh geometry={geo}><meshBasicMaterial vertexColors side={THREE.DoubleSide} /></mesh>
```

React Three Fiber's form works too (one geometry per `position` array,
sent once):

```tsx
<mesh>
  <bufferGeometry>
    <bufferAttribute attach="attributes-position" args={[positions, 3]} />
    <bufferAttribute attach="index" args={[indices, 1]} />
  </bufferGeometry>
  <meshStandardMaterial color="#3366ff" />
</mesh>
```

Build big shapes in pieces (a road in 100-unit chunks) and put in the view
only the pieces near the camera; `geo.dispose()` frees one that is not
needed again. Taps reach these meshes like any other.

Materials: `meshStandardMaterial`, `meshLambertMaterial`,
`meshPhongMaterial` (lit), `meshBasicMaterial` (unlit), `meshNormalMaterial`;
props `color`, `emissive`, `emissiveIntensity`, `side` (`THREE.DoubleSide`),
`flatShading`. Colours: `"#rrggbb"`, `"#rgb"`, names, `0xrrggbb`, `rgb()`,
`hsl()`, `[r, g, b]`. Lighting is Lambert, per corner, with three.js's
colour management (sRGB colours lit in linear light); there are no textures,
shadows or transparency (but see Toon shading below).

**`spotLit`**: a drawing has no faces to turn towards a light, so a spot light
shows it only when asked to. `spotLit={0.5}` on a `<primitive>` (a figure of
drawings) or on a mesh's material (a floor, confetti) makes every colour of it
`colour × (0.5 + the spot lights there)`: half bright by itself, and each spot
light's cone adds its colour where it falls, whichever way the faces look.
The triangles are cut smaller where the light changes (down to about 12
pixels), so a cone's edge is smooth over big flat fills. It costs triangles:
a figure in a beam is drawn with a few thousand more.

```tsx
<spotLight position={[-5, 5, 2]} target={[0, 1, 0]} angle={0.17} penumbra={0.5} intensity={1.3} decay={0} color="#ff4fa8" />
<primitive object={model} spotLit={0.5} />
<mesh><planeGeometry args={[4, 4]} /><meshBasicMaterial color="#8f86c8" spotLit={0.2} /></mesh>
```

## Clouds

`rg.three("clouds", { ... })` puts a layer of clouds with thickness over the
ground: cumulus with flat bases and billowing tops, lit by the sun, shading
themselves and the ground under them, good from below, from inside and from
above. `rg.three("clouds", false)` takes it away. Every key is optional and a
later call changes only the keys it names.

```ts
rg.three("clouds", {
  origin: [0, 0, 0], up: [0, 1, 0], east: [1, 0, 0], // the ground point the layer is fixed to (world)
  radius: 6371000,          // the ground's radius in metres (0: flat)
  base: 750, top: 2150,     // the clouds' bottom and top, metres above the ground
  cover: 0.27,              // how much of the sky is under cloud, 0..1
  density: 0.02, scale: 1,  // how thick the cloud is; the size of the clouds
  sun: [0.8, 0.6, 0],       // the way to the sun (default: the space sun or the directional light)
  sunColor: [1.25, 1.2, 1.1], sky: [0.62, 0.68, 0.78], ground: [0.6, 0.62, 0.66],
  haze: [0.68, 0.77, 0.9], hazeDistance: 38000,
  shadow: 0.5,              // how dark the clouds' shadows on the ground are
  range: 70000,             // how far the clouds are drawn
  split: 100,               // mist nearer than this is laid over everything (the camera's subject fades into a cloud)
  high: { height: 9200, amount: 0.3 },  // a thin ice sheet above
  drift: [0, 0],            // the clouds' shift over the ground, metres (wind: grow it in tick)
  spots: [[x, z, r, amount]],  // up to 4: more (or, negative, less) cloud round a place (metres east and south of origin)
  opacity: 1, visible: true,
  res: 0.5, steps: 72,      // the cost: the picture's size against the screen and the samples a ray (VR: 0.3, 48)
});
```

A unit of the world is a metre here. The clouds are marched once a frame
(once an eye) into a small picture before the frame is drawn and laid over
the solid objects at the clouds' own depth, so a mesh in front hides a cloud
and one behind is covered; see-through objects are drawn after them. Only on
the GL painters (Android, Quest, web by default); elsewhere the call does
nothing. The noise is worked out when the first layer is drawn (about half a
second once). Code: Ranger3D crates/rg3d/src/clouds.rs, Ranger3D crates/rg_gl/src/clouds.rs,
shaders/clouds/.

## Trees

`shape: "tree"` grows a tree with leaves, bark and shadow (a port of EZ-Tree,
MIT; Ranger3D crates/rg3d/src/tree.rs). No files are needed:

```js
rg.three("scene", { wind: { x: 1, z: 0.3, strength: 0.5 } });   // or a number, 0..1
rg.three("add", { id: "t", shape: "tree", preset: "birch", seed: 3, height: 12 });
rg.three("add", { id: "forest", shape: "tree", preset: "spruce",  // one object, many trees
  places: [[0, 0, -10, 0, 1], [6, 0, -14, 2, 0.8, "#ffe0c0"]] });  // x, y, z, turn, scale, tint
```

| option | |
| --- | --- |
| `preset` | `birch`, `maple`, `scots_pine`, `spruce`, `oak`, `ash`, `aspen`, `pine`, `bush`; EZ-Tree's own by size: `oak_small`, `oak_medium`, `oak_large` (also ash, aspen, pine), `bush_1`..`bush_3` |
| `seed` | another tree of the same kind |
| `height` | in the scene's units |
| `leaves` | `false` for a bare tree, or a share of the leaves (0.5) |
| `leafColor`, `barkColor` | e.g. `leafColor: "#d9731c"` for autumn |
| `leaf`, `bark` | another kind's picture; `leafTexture`, `barkTexture`: the game's own |
| `options` | EZ-Tree's settings over the preset's (JSON from its editor) |
| `wind` | how much this object moves (1) |
| `detail` | the finest level used: `high`, `medium`, `low` |

Trees far off are drawn in coarser levels by their size on the screen, and
trees of the same kind, seed and settings share their mesh: use a few seeds
with many `places` for a forest. Growing one takes a moment, so add trees when
the scene starts. EZ-Tree's trellis is not there.

## Level of detail

Everything is drawn live every frame, in the form its size on the screen
calls for (Ranger3D crates/rg3d/src/lod.rs). No pictures are kept in between.

An object made with `rg.three("add", …)` can have coarser forms. Each one
is drawn once the object is less than `px` units across on the screen
(its bounding ball's diameter; a unit is about a CSS pixel):

```ts
rg.three("add", { id: "lm", shape: "mesh", verts, tris, colors,
  lod: [
    { px: 80, shape: "mesh", verts: v2, tris: t2, colors: c2 }, // fewer faces
    { px: 12, shape: "box", size: [1, 0.8, 1], color: "#c8a040" },
    { px: 2, hide: true },                                     // too small to see
  ] });
rg.three("add", { id: "ball", shape: "sphere", size: [1], detail: "auto" }); // 48, 24, 12, 6 segments
rg.three("add", { id: "s", shape: "sphere", size: [1], lod: [{ px: 40, detail: 8 }] }); // the same shape, fewer segments
```

A form changes only once the size has passed its limit by `lodMargin`
(0.15 = 15 %, per object), so an object at a limit does not flick between
two forms. `detail: "auto"` works on `sphere`, `cylinder` and `cone`.

A big mesh need not go through the script: `src` names a baked mesh file in the
game's folder, and a lod entry can take another of the file's meshes by `part`:

```js
rg.three("add", { id: "rock", shape: "mesh", src: "rocks/eros.rgm", smooth: true,
  lod: [{ px: 900, part: 1 }, { px: 110, part: 2 }] });
```

The file (little endian): `RGM1`, u32 the count of meshes; each mesh: u32 corners,
u32 triangles, the corners x, y, z (f32), the triangles' corners (u16 when the mesh
has at most 65 536 corners, else u32), a colour r, g, b (u8) a triangle.

`RGM2` is the same with each mesh's **horizons** after its colours, 16 bytes a
corner: a smooth mesh then shadows itself from the strongest directional light
(a crater's rim on its floor, one lobe of a rock on the other), whichever way the
light or the mesh turns. For a corner, `up` is the way from the mesh's middle out
through it; the 16 directions go round `up` from east = y × up (the mesh's x at
the poles) towards north = up × east; a byte is how high the mesh itself stands
that way, from -90° (0) to 90° (255) over the plane across `up`. The sun reaches
the corner when it is above that; the edge is soft over about 7°. The shadow is
worked out at the corners (as fine as the mesh), also where the host lights
other meshes a pixel, and a `material` hook gets it in `sun` and `col`. It fits
meshes that are round their middle and scaled the same on every axis.

Planets are drawn before the shapes, without depth of their own; on a GL host each ball's front is also written into the depth buffer (invisible faces in the scene's triangles), so a shape behind a planet is hidden and one in front of it is not (a ring or an orbit line through a planet).

Planets (`rg.three("planet", …)`) are cast a ray a pixel, so they have no
triangles to drop. Their level instead follows their size smoothly: 0 at
96 units of radius and over, 1 more each halving of the size. The globe
shader fades its costly parts out over ranges of it (the O'Neil air to
the plain glow, the sea's glint and the hot cap's fine veins from 2 to 3,
the picture's relief from 2.5 to 3.5), so nothing pops in or out. The
phone draws a globe's picture at the screen's own pixels up to 250000
pixels and with about that many past it (down to half the screen's
pixels), without steps.

## Taps (raycasting)

As in React Three Fiber, a mesh or primitive with `onClick`, `onPointerDown`
or `onPointerUp` gets the tap when it is the nearest thing under the finger
and no 2D element with a handler is there. A handler on a `group` catches
taps on its children. The event:

```js
{ object: { name, id }, point: Vector3, distance, normal: Vector3, x, y, pointer }
```

A drag that turned the orbit camera is not a click. A game's own
`onPointerDown(x, y, info)` / `onPointerUp` get `info.hit` (the same event)
when the tap was on 3D but no 3D handler took it, and `info.dragged` on
pointer up.

Anywhere in code:

```js
const hit = rg.raycast(x, y);          // { id, name, distance, point: [x, y, z], normal } | null
const all = rg.raycast(x, y, true);    // every object under the point, nearest first
const r = new THREE.Raycaster();
r.setFromCamera(new THREE.Vector2(ndcX, ndcY));   // or r.setFromScreen(x, y) in game units
r.intersectObjects(["a1", "a2"]);      // three.js's intersections: { distance, point, object: { name }, face: { normal } }
const p = rg.project([x, y, z]);       // where a world point is on the screen: { x, y, depth } | null
```

Raycasts see the world as it was drawn in the last frame.

## glTF models and animation

`new GLTFLoader().load(url, onLoad, onProgress, onError)`, `loadAsync(url)`
or `loadSync(url)` read a `.glb` (or a `.gltf` with embedded or neighbouring
buffers) from the game's folder at once. `gltf.scene` is the model,
`gltf.animations` its clips (`{ name, duration }`); `model.clone()` gives
another copy with its own mixer.

Read: triangle meshes, node hierarchy, skins (up to 4 bones a corner),
`COLOR_0`, materials' `baseColorFactor` / `emissiveFactor` / `doubleSided`,
`KHR_materials_unlit` (the colours are drawn as they are, unlit: for models
whose light is baked into their vertex colours), and animation channels for translation, rotation and scale (STEP, LINEAR,
CUBICSPLINE). Not read: textures (a textured model shows its base colour),
morph targets, cameras and lights in the file. Keep models low-poly
(hundreds of triangles): the posing and skinning run on the phone's CPU.
A model that stands still (no clip playing, the same place) under a still
camera is not posed, lit or projected again: the engine keeps its last
drawing, so many models are cheap as long as few of them move. Leave an
idle model without a clip (stop `Idle`) when a game has many of them.
A model whose bounding sphere (taken from its rest pose, half again larger
for a skinned one) is wholly outside the camera's view is skipped before it
is posed.
`cargo run --release -p rg_engine --example bench3d -- <game> gl` times a
game's frames.

`THREE.AnimationMixer` and `AnimationAction` follow three.js:

```js
const mixer = new THREE.AnimationMixer(model);
const walk = mixer.clipAction("Walk");                 // a name or a clip
const attack = mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, "Attack"));
attack.setLoop(THREE.LoopOnce, 1);
attack.clampWhenFinished = true;
attack.reset().play();
attack.crossFadeFrom(walk, 0.2);                       // or walk.crossFadeTo(attack, 0.2)
mixer.addEventListener("finished", (e) => …e.action…);
mixer.addEventListener("loop", (e) => …);
mixer.update(dt);                                      // in tick(dt)
```

Also `stop`, `fadeIn`, `fadeOut`, `setEffectiveWeight`, `getEffectiveWeight`,
`setEffectiveTimeScale`, `setDuration`, `paused`, `time`, `timeScale`,
`LoopRepeat`, `LoopPingPong`, `stopAllAction`, `existingAction`.

**Animation events** (a RangerGames addition; three.js has none):
`action.addMarker("sword_hit", 0.45)` makes the mixer send
`{ type: "marker", name, time, action }` when the action plays past 0.45 s:

```js
attack.addMarker("sword_hit", 0.45);
mixer.addEventListener("marker", (e) => {
  if (e.name === "sword_hit") { rg.sound("hit"); enemyMixer.clipAction("Hit").reset().play(); }
});
```

## THREE

`Vector2`, `Vector3` (the common methods), `MathUtils`, `Clock`,
`GLTFLoader`, `AnimationClip`, `AnimationMixer`, `AnimationAction`,
`Raycaster`, `BufferGeometry`, `BufferAttribute`, `Float32BufferAttribute`,
`Uint16BufferAttribute`, `Uint32BufferAttribute`, `LoopOnce`, `LoopRepeat`, `LoopPingPong`, `FrontSide`,
`BackSide`, `DoubleSide`. `import * as THREE from "three"` and
`import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"` work, and
`THREE` is also a global.

## Toon shading

A cartoon look, the way a toon shader draws it, on any mesh or model:
`<meshToonMaterial>` (three.js's name), `toon` on a mesh's material, or
`toon` on a `<primitive>`:

```tsx
<primitive object={cat} toon={{ bands: 3, outline: 2.2, outlineColor: "#1d1528",
  shadowColor: "#8c74d8", rim: 0.8, rimColor: "#4b3478" }} />
<mesh><sphereGeometry /><meshToonMaterial color="#cfc3e6" outline={1.5} /></mesh>
```

| prop | what |
| --- | --- |
| `bands` | 2, 3 (default) or 4 even light bands; or `edges` (n·l where a band ends, up to 3) and `levels` (how much of the key light each band gets) |
| `shadowColor` | tints the fill light (ambient and hemisphere) that the shadow band is lit by |
| `specular`, `specularColor` | a highlight where n·h is at least this (0.9–0.97: metal, eyes, gems) |
| `rim`, `rimColor` | rim light where 1 − n·v is at least this (0.8: a thin edge) |
| `outline`, `outlineColor` | the outline, units wide (about CSS pixels) whatever the distance; 0 / false: none |
| `lit` | false: the colours drawn flat (ink, glow), outline kept |

The strongest directional light is the key light that the bands cut; the
ambient and hemisphere lights are a flat fill under it (point lights are
left out). Every edge (band, highlight, rim) is cut through the triangles
on the CPU, so each piece is one flat colour and the edges stay sharp
however big the triangles are; it works the same on the web, the phone's
GL and the painter (no GPU). The outline is an inverted hull: the
corners pushed out along their normals and the faces that then look away
drawn behind the surface, so models want smooth normals (shared corners)
and no inner part close under an outer one (its hull would show through).

A glTF part's material can carry its own settings in `extras.toon` (same
fields), over the primitive's: fur, fabric, metal, gems and the face's ink
of one model each drawn their way. `writeGlb` (`tools/three/glb.mjs`) writes them
(`writeGlb({ meshes: [{ …, extras: { toon: {…} } }] })`); the Character
Studio (`games/hahmostudio`) shows a cat built this way, whose face is drawn as 2D
shapes laid on the head (lines and fills, `lit: false`, no outline) moved by
face bones for its expressions. The cat's data and its build script are
kept in the private Trade Frontier repository (`characters/cat/make-cat.mjs`
writes `games/hahmostudio/models/` here); the studio says so when the model
is missing.

## Making a model

`tools/three/make-soldier.mjs` draws the Nappulasota pieces (a toy soldier
with a different hat and weapon for each chess piece) in code and writes
them as skinned, animated `.glb` files: a small glTF writer that is a
starting point for other original models. `tools/three/glb.mjs` is the shared writer the
Matka Marsiin models use: `make-astronaut.mjs` (skinned crew with 12 clips)
and `make-iss.mjs` (the space station's modules with baked lighting, written
unlit, plus `games/marsiin/lib/station.ts`: free space, hatches and spots). Models made with Blender and
exported as glTF binary work as well; use only our own or CC0 / CC BY
models and list the authors in `CREDITS.md`.
