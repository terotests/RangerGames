# Maisema (`maisema`): notes for AI agents

A RangerGames game: TSX run by the engine's own script engine (CErXes, not a
browser), laid out with `style.css` by EVG (flexbox; every div is a flex
column), 3D through `rg.three(...)`. It runs the same on an old Android phone
(native, no WebView), a Quest, the web and here headless.

## This game

The example of the landscape skill (`.claude/skills/landscape/SKILL.md`): nine build
steps (`--set step=1..9`, tap in the game), `lib/landscape.ts` and `shaders/land.glsl`
are the reusable parts. `--set still=true` stops the camera drift, `--set drift=[x,z]`
moves the sun patches.

## Files

- `game.json`: name, icon, colour, `width` (and `height` for a fixed landscape
  size, e.g. 1280 × 660), `i18n`.
- `game.tsx`: global functions the engine calls: `tick(dt)` (seconds) each
  frame, `view()` returning the element tree, `onPointerDown/Move/Up(x, y)`,
  `onKeyDown(key)`. `width` and `height` are the screen in dp.
- `style.css`: classes for `view()`. `lib/*.ts` for more code, `img/`, `sounds/`.

## API (crates/rg_engine/src/js/runtime.js has all of it)

`rg.three(op, args)` 3D (docs/three.md: scene, camera, light, add/set/remove,
meshes, particles, clouds, blur), `rg.sound`, `rg.music`, `rg.say(clipIds)`,
`rg.vibrate(ms)`, `rg.save(k, v)` / `rg.load(k, fallback)`, `rg.random()`
(seeded, deterministic), `rg.t(fi, en, es)`, `rg.celebrate(x, y)`.

## The loop: change → check → look

Run from the repository root (`cargo build --release -p rg_cli` once makes
`target/release/rg`):

```sh
rg check games maisema                    # starts it, 3 s of taps; errors with the source line
rg shot games maisema --at 2 --out /tmp/a.png              # the frame at 2 s as the phone's GL draws it
rg shot games maisema --at 0.5,1,2,4 --sheet --out /tmp/s.png   # several moments in one picture
rg shot games maisema --at 3 --tap 180,400@1 --set level=2 # input and rg.load("level") values
rg compare /tmp/a.png /tmp/b.png --out /tmp/diff.png      # what changed between two runs
rg run games maisema                      # play it in a window on this computer; a save reloads it
```

Fast-loop rules (the repository's docs/cli.md#fast-loop):

1. One change, one check, one look: `rg check`, then `rg shot` of the moment
   the change is about, then look at the PNG. A shot takes under a second.
2. Jump straight to a scene: read switches with `const Q = rg.load("Q", {})`
   (level, camera, freeze) and pass `--set Q='{"level":3}'` instead of tapping
   through menus.
3. `--sheet` for anything that moves; `rg compare` before/after a refactor.
4. Only `rg.random` (seeded) and `dt` (not Math.random or the clock), so a run
   is the same every time.
5. Finish on a phone: sound, speech, vibration and touch feel are not in the CLI.

Look at the PNG after every visual change. Time is fixed 60 fps steps and
`rg.random` is seeded, so the same command gives the same picture. In the
cloud the GL is software (Mesa llvmpipe): the picture is right, the GL times
are not a phone's; `--bench 60` on a Mac gives real GPU times.

## Rules

- Kids' games: big touch targets, readable without reading where possible,
  speech for instructions; do not repeat prompts.
- Menus and buttons in a game-like style (gradient, white rim, lip, gloss,
  text shadow): the repository's docs/menus.md. EVG has no box-shadow,
  text-shadow or descendant selectors.
- Nothing private (real names, faces, home locations) in a game that goes to Git.
- Other people's pictures only with CC0 / PD / CC BY(-SA), credited in CREDITS.md.
