# rg: the engine from the command line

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
| `rg run`, `rg test`, `rg pack`, `rg shaders` | As before: the draw stream as text, all games with random taps, packs, shader sources. |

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
  the Quest and the web's `?gl=1`: shaders, meshes, normal maps, shadows,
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

### Where the GL comes from

libEGL and libGLESv2 are opened at run time (crates/rg_gl `native`):

- **Linux / cloud / Raspberry Pi:** Mesa. `apt install libegl1 libgles2 libegl-mesa0 libgl1-mesa-dri`
  (and `fonts-noto-color-emoji` for emoji). Without a GPU this is llvmpipe:
  the picture is right, the GL times are not a phone's.
- **macOS:** ANGLE on Metal, the Mac's real GPU, taken from an installed Google
  Chrome (or Chromium, VS Code; or `RG_GLES_DIR=<folder with libEGL.dylib and libGLESv2.dylib>`).
  These times are real GPU times.

`RG_FONT`, `RG_FONT_BOLD`, `RG_FONT_EMOJI` choose other fonts.
