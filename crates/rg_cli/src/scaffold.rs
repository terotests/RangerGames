// SPDX-License-Identifier: AGPL-3.0-or-later
//! `rg new <games dir> <id> [name]`: a game folder that runs at once — a small
//! 3D scene under a 2D layer — and the notes an AI agent reads first
//! (AGENTS.md, with CLAUDE.md pointing at it): how the game is built and the
//! loop to check it (rg check, rg shot, rg compare).

use std::path::Path;

const GAME_TSX: &str = r##"// __NAME__: a ball on a turntable under a 2D score. Tap to make it jump.
// The 3D is the engine's own rg.three scene (docs/three.md), drawn under
// view()'s HTML-like element tree, which the game's style.css lays out.

let t = 0;
let jumps = 0;
let vy = 0;
let y = 0.5;

function setup() {
  rg.three("clear");
  rg.three("scene", { background: ["#7fc8f8", "#e8f6ff"], fog: [12, 40], fogColor: "#e8f6ff", ground: { y: 0, color: "#8fd694" } });
  rg.three("camera", { x: 0, y: 3, z: 7, lookAt: [0, 0.6, 0], fov: 50 });
  rg.three("light", { id: "sun", type: "directional", x: 3, y: 6, z: 2, intensity: 0.7 });
  rg.three("light", { id: "sky", type: "ambient", intensity: 0.45 });
  rg.three("add", { id: "table", shape: "cylinder", size: [3, 0.3, 3], color: "#f4a261", y: 0.15 });
  rg.three("add", { id: "ball", shape: "sphere", size: [1, 1, 1], color: "#e63946", y: 0.8 });
}
setup();

function tick(dt: number) {
  t += dt;
  vy -= 18 * dt;
  y = Math.max(0.5, y + vy * dt);
  if (y === 0.5) vy = 0;
  rg.three("set", { id: "table", ry: t * 0.6 });
  rg.three("set", { id: "ball", x: Math.cos(t * 0.6) * 1, z: Math.sin(t * 0.6) * 1, y: y + 0.3 });
}

function onPointerDown(x: number, py: number) {
  if (y === 0.5) {
    vy = 8;
    jumps++;
    rg.sound("click");
    rg.vibrate(20);
  }
}

function view() {
  return (
    <div className="screen">
      <div className="top">
        <div className="title">__NAME__</div>
        <div className="score">{jumps}</div>
      </div>
      <div className="hint">{rg.t("Napauta, niin pallo hyppää", "Tap to make the ball jump", "Toca para que la pelota salte")}</div>
    </div>
  );
}
"##;

const STYLE: &str = r##".screen { width: 100%; height: 100%; justify-content: space-between; }
.top { flex-direction: row; justify-content: space-between; align-items: center; padding: 16px; }
.title { font-size: 26px; font-weight: 700; color: #1d3557; }
.score { min-width: 56px; height: 56px; border-radius: 28px; background-color: #ffffff; color: #e63946; font-size: 28px; font-weight: 700; align-items: center; justify-content: center; }
.hint { margin: 24px; padding: 12px; border-radius: 14px; background-color: rgba(255,255,255,0.8); color: #1d3557; font-size: 18px; text-align: center; }
"##;

const AGENTS: &str = r##"# __NAME__ (`__ID__`): notes for AI agents

A RangerGames game: TSX run by the engine's own script engine (CErXes, not a
browser), laid out with `style.css` by EVG (flexbox; every div is a flex
column), 3D through `rg.three(...)`. It runs the same on an old Android phone
(native, no WebView), a Quest, the web and here headless.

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
rg check games __ID__                    # starts it, 3 s of taps; errors with the source line
rg shot games __ID__ --at 2 --out /tmp/a.png              # the frame at 2 s as the phone's GL draws it
rg shot games __ID__ --at 0.5,1,2,4 --sheet --out /tmp/s.png   # several moments in one picture
rg shot games __ID__ --at 3 --tap 180,400@1 --set level=2 # input and rg.load("level") values
rg compare /tmp/a.png /tmp/b.png --out /tmp/diff.png      # what changed between two runs
rg run games __ID__                      # play it in a window on this computer; a save reloads it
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
"##;

const CLAUDE: &str = "See AGENTS.md: it holds this game's notes and the check → shot → compare loop.\n";

pub fn new_game(args: &[String]) -> i32 {
    if args.len() < 2 {
        eprintln!("rg new <games dir> <id> [name]");
        return 2;
    }
    let id = &args[1];
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_') {
        eprintln!("rg new: the id is the folder name: a–z, 0–9, - and _");
        return 2;
    }
    let name = args.get(2).cloned().unwrap_or_else(|| {
        let mut c = id.chars();
        c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
    });
    let dir = Path::new(&args[0]).join(id);
    if dir.exists() {
        eprintln!("rg new: {} is there already", dir.display());
        return 1;
    }
    let fill = |s: &str| s.replace("__NAME__", &name).replace("__ID__", id);
    let json = format!(
        "{{ \"name\": {:?}, \"description\": \"\", \"icon\": \"🎲\", \"color\": \"#457b9d\", \"players\": \"1\", \"width\": 360, \"speech\": false }}\n",
        name
    );
    let files: [(&str, String); 5] = [
        ("game.json", json),
        ("game.tsx", fill(GAME_TSX)),
        ("style.css", STYLE.to_string()),
        ("AGENTS.md", fill(AGENTS)),
        ("CLAUDE.md", CLAUDE.to_string()),
    ];
    if let Err(e) = std::fs::create_dir_all(&dir) {
        eprintln!("{}: {}", dir.display(), e);
        return 1;
    }
    for (f, body) in files.iter() {
        if let Err(e) = std::fs::write(dir.join(f), body) {
            eprintln!("{}: {}", f, e);
            return 1;
        }
        println!("  {}/{}", dir.display(), f);
    }
    println!("next: rg check {} {}   and   rg shot {} {} --at 2", args[0], id, args[0], id);
    0
}
