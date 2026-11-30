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
```

- Time advances in fixed 1/60 s steps and `rg.random` is seeded, so the same
  command gives the same picture.
- The frame is painted by `rg_gl` (from Ranger3D) exactly as on the phone,
  the Quest and the web (by default; `?gl=0` is the old Canvas painter): shaders, meshes, normal maps, shadows,
  clouds, particles, blur. Pictures (PNG, JPEG, WebP) and text (a system font,
  colour emoji from Noto Color Emoji / Apple Color Emoji) are drawn here.
  Globes and liquid splats (painted by the web's and Android's own painters)
  are left out.
- `--size WxH` (dp; default the game's own size), `--dpr D` (pixels per dp),
  `--msaa N` (4; 0 = none), `--bg #rrggbb`, `--every-frame` (paint every
  frame, not only the pictures' and the two before each).
- Times printed: the engine's CPU time a frame (script, layout, 3D), the GL
  frame (build + submit, and until the GPU is done). `--bench N` paints N more
  frames after the last moment and gives fps.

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
   (not `Math.random`) and the game's `dt` (not the clock).
6. **Times:** cloud GL is llvmpipe (picture right, GL times not); measure on a
   Mac with `--bench 120`, or on the phone.
7. **Finish on a device:** sound, speech, vibration and touch feel are not in
   the CLI (`scripts/dev.sh` hot-reloads onto the phone, docs/dev-reload.md).
