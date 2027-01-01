---
name: landscape
description: Build a realistic 3D landscape (hills, crop rows or fields, a path, forest, a landmark, mist, a low sun) for a RangerGames game with the engine's existing parts, step by step like an artist's breakdown, checking each step with rg shot. Use when a game needs a natural outdoor scene, terrain, fields, forest, valleys or mountains.
---

# Realistic landscapes

A landscape is built in nine steps, each one a layer over the last, and each
step is looked at as a real GL frame before the next (`rg shot`). No engine
change is needed: everything is `rg.three` (docs/three.md) plus one mesh
shader of the game's own.

Working example: `games/maisema` (tea rows on a hill, a path to a pavilion,
forested mountains in mist). Copy its two reusable files into a new game:

- `games/maisema/lib/landscape.ts`: noise (`noise2`, `fbm`, `ridged`),
  `makeTerrain`, `blurred`, `smoothPath`, `sideOfPath`, `groundMesh`,
  `canopyMesh`, `scatter` (tree places), `addShelter`.
- `games/maisema/shaders/land.glsl`: the ground per pixel (rows, hedge relief,
  leaves, soil, path, forest floor, canopy, cloud gaps).

Tap through the steps in the game, or render them all:

```sh
.claude/skills/landscape/strip.sh maisema /tmp/strip.png        # 1..9 side by side
rg shot games maisema --at 0.2 --set step=4 --set still=true --out /tmp/s4.png
```

Give your game the same `step` switch (`rg.load("step", 9)`): it is how you
see what each layer adds, and the finished game simply starts at the last one.

## The steps

| # | step | what | parts |
|---|---|---|---|
| 1 | Terrain | a height function in metres, sampled on a grid → one smooth mesh, lit in plain clay | `makeTerrain(x0, z0, size, n, h)`, `shape: "mesh", smooth: true` |
| 2 | Rows | the plan laid over the ground: crop rows along the contours, the path, where forest goes | mesh `uvs` = (row phase, signed metres to the path), triangle `colors` = masks |
| 3 | Hedges | the rows become relief: a rounded cap across each row, a dark groove between | `land.glsl`: normal tilted across the rows, groove AO |
| 4 | Leaves | materials: leaves (young yellow-green on the crests), soil, grass, path dirt | `land.glsl`, albedo in linear light, noise at two scales |
| 5 | Forest | a canopy shell over the far forest + real trees only along its edges and in copses | `canopyMesh`, `scatter` → `shape: "tree"` with `places` |
| 6 | Shelter | one landmark at the end of the path, to give the size | `addShelter` (cylinders + a cone) |
| 7 | Relight | one low warm sun from the side, cool sky fill, shadows, filmic tone | `light`, `scene { shadows, post: { tonemap: "aces" } }` |
| 8 | Fog | air thicker low down, mist on the mountains | `scene { fog: { type: "exp2", height, falloff } }`, `rg.three("clouds")` |
| 9 | Sunlight | broken cloud: the sun reaches only patches; bloom, shafts | `land.glsl` `u_clouds` gaps, `post: { bloom, shafts, vignette }` |

### 1 Terrain

Write the height as a function of (x, z) in metres (x east, z towards the
camera, y up) from a few layers: a big rise, folds (`fbm` at ~0.008/m), a
sway, mountains behind (`fbm` + a little `ridged`; all-`ridged` looks like
spikes), and small bumps. 200 × 200 cells over ~700 m is ~40k corners: fine on
the phone's GPU and built in the script in a few seconds (do it once in
setup). Clay look: the shader's stage 1 (albedo 0.55), neutral light from
above.

### 2 Rows, path and masks: fields carried by the mesh

The mesh carries data for the shader, not colours:

- `uvs[0]` = row phase: the smoothed height / `rowRise` (metres of height a
  row). Rows then follow the contours; their spacing on the ground is
  rowRise / slope (0.24 m on a 0.13 slope ≈ 1.8 m rows). Smooth the heights
  first (`blurred`, 3 cells, 2 passes) or rows wobble with every bump.
- `uvs[1]` = **signed** distance to the path (`sideOfPath`). A signed
  distance interpolates exactly across a coarse cell, so a 2 m path on 3.4 m
  cells stays whole; an unsigned one breaks into dashes. Past the path's ends
  the sign stays +, or a false zero line runs out of the end.
- triangle `colors` (0xrrggbb) with `smooth: true` are averaged at the
  corners and arrive as `m.base`: r = forest, g = crop, b = bare. Keep the
  object's `color` white.

### 3–4 The shader (land.glsl)

The hook keeps the engine's light, shadow and fog and swaps only the
albedo: `c = albedo * m.dk * shade + (m.col - m.base * m.dk)` (the second
part is the fog the engine added). Rows: `fract(phase)` gives the place
across a row, `fwidth(phase)` how many rows a pixel holds; where rows get
finer than ~0.3 a pixel, fade to their mean colour, or they shimmer. The
normal is tilted across the rows along the surface gradient of the phase
(`surf_grad`, as `bumped()` in mesh.fs does), and only the sun's share of the
light follows it. Path: `abs(uv.y) < ~1 m`, a worn verge round it.

### 5 Forest: a canopy shell, trees at its edge

Thousands of `shape: "tree"` trees are too many for a phone. Draw the far
forest as a second mesh, the ground raised by the crowns' height (lumpy
noise, ~14 m, 1.5 m under the ground at its thin edge), shaded by the same
shader with `canopy: 1` (crown bumps, dark gaps). Real trees go only where the
forest meets open ground and in small copses (`scatter`: a jittered grid, a
`want` function, a few kinds and seeds sharing meshes, `detail: "medium"`,
≤ 900 places). Place each tree on the ground without the canopy.

### 7–9 Light, air, sun

- Relight: sun at ~25° from the side (from behind the hill puts the whole
  slope in shade), colour #fff0d8; ambient #a9bdd6 ~0.45; `shadows: { size:
  420, res: 2048, depth: 700 }` to cover the trees; `tonemap: "aces"`.
- Fog: `exp2`, density ~0.003, `height` at the valley floor, `falloff` 0.02.
  Mist: a cloud layer whose **base is above the camera** and below the
  mountain tops (here 125–210 m, camera at 100 m): it wraps the ridges. A
  camera inside the layer sees only grey.
- Sunlight: the cloud layer's own shadows land hundreds of metres away under
  a low sun and are hard to aim; the shader's `u_clouds` (0.85) darkens the
  sun's share outside gaps of a large noise field, `u_drift` moves the gaps
  (pick one that puts a patch near the subject). Raise the sun (3.0) and
  `exposure` so the gaps glow; `bloom`, `shafts`, a little `vignette`.

## Gotchas

- **A uniform an object leaves out keeps the last object's value** when two
  objects share a game shader: give every object every uniform (`canopy: 0`
  on the ground, or the ground is shaded as canopy).
- `lib/noise.glsl` `vnoise` is −1..1 (land.glsl has `n01` for 0..1).
- Trees use the engine's own shader: the shader's cloud gaps do not darken
  them (keep trees few where the gaps matter, or match with light).
- Cloud GL in the cloud is llvmpipe: trust the picture, not the times. Not
  yet measured on the phone or the Quest; if slow, lower the grid (160),
  tree `max`, `shadows.res`, clouds `res`.
- A new kind of landscape (rice terraces, vineyard, pine forest, desert):
  keep the steps, change the height function, the row rule and the
  materials; look at each step before the next.
