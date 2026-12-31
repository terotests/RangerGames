# rg: the engine from the command line

**For the most dev speed, read [Fast loop](#fast-loop) below.**

`rg` (crates/rg_cli, also built as `rg_cli`) runs games without a screen. It
is made for the loop an AI agent (or a person) works in: change the code,
check it, look at the real frame, compare.

```sh
scripts/setup.sh && cargo build --release -p rg_cli   # → target/release/rg
```

| Command | What it does |
|---|---|
| `rg new <games dir> <id> [name]` | A new game that runs at once (3D scene + 2D layer), with `AGENTS.md` and `CLAUDE.md` for agents. |
| `rg check <games dir> [game…]` | Starts each game and runs it 3 s with taps. A syntax error shows its line with context; a run-time error lists the source lines that name the missing thing. |
| `rg shot <games dir> <game> …` | Runs the game headless to a moment and paints that frame with the engine's own GL renderer into a PNG; prints frame times. |
| `rg rec <games dir> <game> <script.json>` | A scripted demo video: clips with inputs, JavaScript and eased camera tracks, painted like `rg shot`, encoded by FFmpeg into an MP4 with fades and titles. |
| `rg compare a.png b.png [--out diff.png]` | Percent of changed pixels, the changed area, a diff picture. `--max-percent P` fails above P (a regression check). |
| `rg run <games dir> [game]` | The game in a window of its own (real GL, as on the phone), mouse/touch/keys; a saved file reloads it at once. `--device` also sends the saves to a phone or Quest. |
| `rg run <games dir> <game> <frames>`, `rg test`, `rg pack`, `rg shaders` | As before: the draw stream as text, all games with random taps, packs, shader sources. |

## rg shot

```sh
rg shot games pallopolku --at 2 --out /tmp/a.png
rg shot games pallopolku --at 0.5,1,2,4 --sheet --out /tmp/s.png   # four moments in one picture
rg shot games kauppa --at 3 --tap 180,400@1 --key ArrowUp@2        # input at given seconds
rg shot games mygame --at 5 --set view=street --set level=3        # values the game reads with rg.load(key)
rg shot games mygame --at 5 --bench 120 --json                     # frame times, machine readable
rg shot games mygame --at 5 --paths                                # how each 3D mesh is drawn, and why
rg shot games mygame --at 5 --vr                                   # a Quest's two eyes, multiview or why not
```

- Time advances in fixed 1/60 s steps and `rg.random` is seeded, so the same
  command gives the same picture.
- The CLI's runs (`shot`, `rec`, `test`, `check`, `run` with a frame count)
  also fix the rest of the world: `Math.random` is seeded and `Date.now()` /
  `new Date()` read the game's own clock from 2026-06-15 12:00 UTC (a Monday),
  each call at least 1 ms after the last, so a time-budget loop ends after a
  fixed number of rounds. `RG_DATE=2027-01-01` starts on another day,
  `RG_FIXED=0` keeps the real clock and randomness. The `rg run` window and
  the devices always use the real ones. `rg check` prints a `note:` with the
  lines that read them.
- The frame is painted by `rg_gl` (from Ranger3D) exactly as on the phone,
  the Quest and the web (by default; `?gl=0` is the old Canvas painter): shaders, meshes, normal maps, shadows,
  clouds, particles, blur. Pictures (PNG, JPEG, WebP) and text (a system font,
  colour emoji from Noto Color Emoji / Apple Color Emoji) are drawn here.
  Globes are painted with the engine's globe shader (globe.fs, a ray a
  pixel, as the web paints them; a game's own surface shader and the
  phone's mesh for the ground close by are not used). Liquid splats are
  left out.
- `--no-gpu-meshes`: meshes face by face on the CPU (the web's `?gpumesh=0`,
  the phone's `debug.rg.gpumesh 0`), to compare with the GPU path.
- `--size WxH` (dp; default the game's own size), `--dpr D` (pixels per dp),
  `--msaa N` (4; 0 = none), `--bg #rrggbb`, `--every-frame` (paint every
  frame, not only the pictures' and the two before each).
- Times printed: the engine's CPU time a frame (script, layout, 3D), the GL
  frame (build + submit, and until the GPU is done). `--bench N` paints N more
  frames after the last moment and gives fps.

### Draw paths: --paths and --vr

The engine draws an rg.three mesh on one of several paths, and some of them
leave things out without an error. `--paths` prints, for the frame, every mesh
that is not on the GPU path (`gdraws`) and why, and what of its look the path
leaves out (`LOST=`):

```
[R3D] rg.three meshes: 2 GPU, 0 GPU-hook, 0 CPU-hook, 1 blur, 1 see-through, 0 CPU
[R3D] mesh=pad path=blur why=out of focus (blur) LOST=its picture, normal map and hook (drawn plain)
[R3D] mesh=glass path=see-through why=see-through (opacity below 1)
```

Paths: `gpu-hook` (a hooked mesh kept on the GPU, mesh_gpu.vs), `cpu-hook`
(a hooked mesh lit on the CPU; `not-mesh-gpu=` says why), `blur` (out of
focus), `see-through`, `cpu` (faces lit on the CPU), and `gpu` only when a
GPU mesh's look is not all drawn (a picture on a mesh without uvs).

`--vr` runs the game in a simulated Quest (both eyes' fields of view as
OpenXR gives them, 64 mm apart; a game without game.json `"xr"` goes into VR
as if its VR button were pressed) and paints both eyes side by side as the
Quest app does: one multiview pass (OVR_multiview2, which Mesa has too) when
the eyes allow it, otherwise each eye on its own, and says which and why:

```
1.00s Quest: each eye on its own: out of focus (blur): pad
```

A blurred, cloudy or CPU-lit hooked mesh, or a draw stream (planets, stars,
a globe), ends the one pass for the whole view.

The same `[R3D]` lines are written to the log when they change (never every
frame) by `rg run`, by a dev session (`scripts/dev.sh`, after the first file
sent) and on the Quest with `adb shell setprop debug.rg.paths 1` (logcat).
A normal run notes nothing.

## rg rec

```sh
rg rec games deepdiver demo.json --out demo.mp4          # H.264 MP4 (ffmpeg on the PATH, FFMPEG= names another)
rg rec games deepdiver demo.json --frames /tmp/f         # PNG frames instead
rg rec games deepdiver demo.json --only 2,3 --fps 2      # two clips, two frames a second: a quick look
```

A demo script lists clips. Each clip starts the game afresh (its own saved
values), runs it at fixed 1/60 s steps from game time 0 and records from
`from` for `len` seconds; the clips follow each other in one video, faded in
and out (`fade` seconds). The same script gives the same video.

```json
{
  "size": [1280, 720], "dpr": 1, "fps": 30, "fade": 0.5, "titleTime": 3,
  "clips": [
    { "title": "Reef", "sub": "6–11 m", "titleAt": 0,
      "set": { "Q": { "level": 2 } },
      "from": 4, "len": 6,
      "events": [
        { "t": 0.2, "js": "startDive()" },
        { "t": 1, "key": "ArrowUp", "hold": 2 },
        { "t": 2, "tap": [320, 400] },
        { "t": 3, "drag": [100, 300, 400, 300], "dur": 0.8 }
      ],
      "track": { "js": "pos = $pos; yaw = $yaw", "ease": "smooth",
                 "keys": [[4, { "pos": [0, -5, 10], "yaw": 0 }], [10, { "pos": [0, -8, 0], "yaw": 1.2 }]] },
      "each": "if (t > 6) pitch += (0.5 - pitch) * 0.05" }
  ]
}
```

- Times (`t`, track keys) are game seconds from the start of the game, as in
  `rg shot --at`; `titleAt` is seconds into the recorded part.
- `js` runs in the game's script with its top-level names in scope (what
  `rg.load` switches cannot reach: a camera, a scene, hiding the HUD by
  replacing the view function). `track` (or `tracks: [...]`) writes eased
  numbers (a number or an array) into its `js` each frame from its first key
  on; `each` runs every frame while recording, with `t`.
- Titles are written over the picture (white, bold, a soft shade under
  them, bottom left). Sound is not recorded.
- Liquid splats and glowing sprites (look "glow") are drawn as small squares
  by the GL path, as in `rg shot`; hide them in a demo.

## rg run

```sh
rg run games pallopolku                 # the game in a window
rg run games                            # the launcher
rg run games mygame --set Q='{"level":3}' --zoom 1.5 --fps
rg run games mygame --device            # + scripts/dev.sh: the same saves to the phone/Quest on adb
```

- The window is the game's size (game.json width/height, else a phone's
  360 × 640 dp); resize it freely, `--size WxH` and `--zoom Z` set it.
- Painted by rg_gl like `rg shot` (ANGLE/Metal on a Mac, Mesa on Linux X11),
  with MSAA 4 (`--msaa N`). The mouse is a finger (drag = move), touch screens
  give their touches, keys go to the game with the web's names (`ArrowUp`,
  `" "`, `a`), Esc is the phone's back. Ctrl/Cmd+R starts the game again,
  Ctrl/Cmd+Q closes.
- **Saves reload at once** (the folder is looked at 4 times a second), as
  `scripts/dev.sh` does on the phone (docs/dev-reload.md): `.tsx/.ts/.js`,
  `game.json` and texts start the game again with what it gave to `rg.onHot`;
  `style.css` alone restyles it in place; pictures are uploaded again. A
  syntax error shows on the window and in the terminal with its line; the
  next save starts the game again.
- `console.log` and errors come to the terminal; `--fps` prints fps and the
  engine's time a frame every 2 s.
- Not here: sound, speech, vibration (use `--device` and the phone).
- In the cloud there is no screen: `rg shot`, or `xvfb-run rg run …`.

### Where the GL comes from

libEGL and libGLESv2 are opened at run time (crates/rg_gl `native`):

- **Linux / cloud / Raspberry Pi:** Mesa. `apt install libegl1 libgles2 libegl-mesa0 libgl1-mesa-dri`
  (and `fonts-noto-color-emoji` for emoji). Without a GPU this is llvmpipe:
  the picture is right, the GL times are not a phone's.
- **macOS:** ANGLE on Metal, the Mac's real GPU, taken from an installed app
  that ships it: VS Code, Cursor or Claude (Electron), the Android emulator, or
  Chrome before v157 (newer Chrome no longer has libEGL/libGLESv2); or
  `RG_GLES_DIR=<folder with libEGL.dylib and libGLESv2.dylib>`. These times are
  real GPU times. Measured on an M4 MacBook Air: the hazy city test scene
  (1280 × 660, textures, normal maps, shadows, particles) 278 fps (engine
  0.84 ms + GL 2.76 ms); the first run after a boot spends ~5 s warming Metal up.

`RG_FONT`, `RG_FONT_BOLD`, `RG_FONT_EMOJI` choose other fonts.

## Fast loop

1. **One change, one check, one look.** After each edit `rg check`, then
   `rg shot` of the moment the change is about, and look at the PNG (under a
   second for a phone game; ~1 s for a 3D city on a Mac, 3 s in the cloud).
2. **Jump straight to the scene.** Give the game switches it reads with
   `rg.load` (`const Q = rg.load("Q", {})`: level, camera, freeze …) and use
   `--set Q='{"level":3}'` instead of tapping through menus. They cost nothing
   on the phone.
3. **`--sheet` for anything that moves**: a single still hides timing bugs.
4. **`rg compare` before and after** a refactor or a Ranger3D bump: 0 % is the proof.
5. **Determinism:** fixed 1/60 s steps and seeded `rg.random`; use `rg.random`
   (not `Math.random`) and the game's `dt` (not the clock). The CLI fixes
   `Math.random` and `Date` too, but a device does not (`rg check` notes them).
6. **Times:** cloud GL is llvmpipe (picture right, GL times not); measure on a
   Mac with `--bench 120`, or on the phone.
7. **Finish on a device:** sound, speech, vibration and touch feel are not in
   the CLI (`scripts/dev.sh` hot-reloads onto the phone, docs/dev-reload.md).
