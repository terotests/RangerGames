# RangerGames: notes for AI agents

Read `CLAUDE.md` (Finnish: what may go to GitHub, privacy, phone builds) first.

## The loop: use the `rg` CLI

`scripts/setup.sh && cargo build --release -p rg_cli` gives `target/release/rg`.
It runs any game headless and paints real frames with the phone's own GL
renderer, so you can see your change in under a second instead of building an
APK or driving a browser. Details and options: [docs/cli.md](docs/cli.md).

```sh
rg check games <game>                               # errors with the source line
rg shot games <game> --at 2 --out /tmp/a.png         # the frame at 2 s + frame times
rg shot games <game> --at 0.5,1,2,4 --sheet --out /tmp/s.png   # motion at one look
rg shot games <game> --at 3 --set Q='{"level":3}'    # jump to a scene (game reads rg.load("Q"))
rg rec games <game> demo.json --out demo.mp4         # a scripted demo video (docs/cli.md#rg-rec)
rg compare /tmp/a.png /tmp/b.png --out /tmp/d.png    # what changed
rg new games <id> "Name"                             # a new game with its own AGENTS.md
rg run games <game>                                  # play it in a window; saves reload it (people, on a Mac)
```

Fast-loop rules (docs/cli.md#fast-loop): one change → `rg check` → `rg shot`
→ look at the PNG; scene switches via `rg.load` + `--set`; `--sheet` for
motion; `rg compare` around refactors and Ranger3D bumps; `rg.random` and `dt`
only (deterministic). Cloud GL is software: trust its pictures, not its GL
times; measure on a Mac (`--bench 120`) or the phone.

Cloud needs `apt install libegl1 libgles2 libegl-mesa0 libgl1-mesa-dri fonts-noto-color-emoji`.

## Where things are

- `games/<id>/`: game.json, game.tsx, style.css (API: crates/rg_engine/src/js/runtime.js, 3D: docs/three.md).
- Engine 3D, shaders, GL renderer: github.com/terotests/Ranger3D (`.deps/Ranger3D`, pinned by `R3D_REV` in scripts/setup.sh); changes go there as PRs.
- Menus, buttons, result panels: [docs/menus.md](docs/menus.md): what EVG paints (gradients, rims, lips,
  gloss, text shadow) and three game-like styles with an example game. Read it before making any menu.
- Realistic outdoor scenes (terrain, rows, forest, mist, sun): the skill `.claude/skills/landscape/SKILL.md`, example `games/maisema`.
- Whole-suite checks: `rg test games 600`, `cargo test -p rg_engine`.
