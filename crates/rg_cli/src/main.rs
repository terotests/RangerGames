// SPDX-License-Identifier: AGPL-3.0-or-later
//! rg_cli: the engine without a screen.
//!
//!   rg_cli pack <dir> <out.rgpk>          a folder as a pack (for the web and Android hosts)
//!   rg run <games dir> [game]              the game in a window (GL), saves reload it
//!   rg_cli run <games dir> <game> <frames> [--tap x,y@frame]… [--key k@frame]…
//!                                         runs a game headless and prints what it drew
//!   rg_cli test <games dir> [frames]      runs every game with taps all over the screen;
//!                                         fails when a script throws
//!   rg_cli shaders <dir> [defines]       every built-in shader stage (shaders/) assembled, one file each
//!   rg_cli shot <games dir> <game> --at S --out f.png   a frame painted with the
//!                                         engine's GL renderer (EGL: Mesa / ANGLE), frame times
//!   rg_cli check <games dir> [game…]      starts each game and runs it a few seconds;
//!                                         script errors with the source line shown
//!   rg_cli compare a.png b.png [--out d.png]  how much two pictures differ
//!   rg_cli new <games dir> <id> [name]    a new game folder, with AGENTS.md / CLAUDE.md
//!   RG_LANG=en|es before either: the games in English or Spanish
//!
//! The same program is built as `rg` (docs/cli.md).

mod scaffold;
mod rec;
mod globes;
mod shot;
mod window;

use rg_core::vfs::Vfs;
use rg_engine::Engine;
use std::path::Path;

fn add_dir(vfs: &mut Vfs, root: &Path, dir: &Path, prefix: &str) {
    let mut entries: Vec<_> = match std::fs::read_dir(dir) {
        Ok(rd) => rd.filter_map(|e| e.ok()).collect(),
        Err(_) => return,
    };
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let p = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if p.is_dir() {
            add_dir(vfs, root, &p, prefix);
        } else if let Ok(data) = std::fs::read(&p) {
            let rel = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            vfs.add(&format!("{}/{}", prefix, rel), data);
        }
    }
}

fn engine_for(games: &str) -> Engine {
    let mut e = Engine::new();
    let root = Path::new(games);
    add_dir(&mut e.vfs, root, root, "/games");
    // RG_LANG=en|es runs the games in that language (as the launcher's flags do)
    if let Ok(lang) = std::env::var("RG_LANG") {
        e.vfs.write_text("/save/_settings.json", &format!("{{\"lang\":\"{}\"}}", lang));
    }
    // RG_SIZE=WxH: another screen (the tablet: 800x1340)
    let (w, h) = std::env::var("RG_SIZE")
        .ok()
        .and_then(|v| v.split_once('x').map(|(a, b)| (a.parse().unwrap_or(360.0), b.parse().unwrap_or(640.0))))
        .unwrap_or((360.0, 640.0));
    e.resize(w, h);
    // a fixed world (rg_engine js/fixed.js): Math.random seeded, Date.now and
    // new Date() on the game's clock from 2026-06-15 12:00 UTC, so a shot,
    // a recording or a test gives the same result every run. RG_DATE=YYYY-MM-DD
    // starts the clock on another day (noon UTC); RG_FIXED=0 keeps the real ones.
    e.fixed_world = std::env::var("RG_FIXED").map(|v| v != "0").unwrap_or(true);
    if let Some(ms) = std::env::var("RG_DATE").ok().and_then(|d| date_ms(&d)) {
        e.fixed_date = ms;
    }
    // RG_GL=1: as the Android and web hosts that paint everything with GL
    // (the 3D's triangles and layers made as there)
    if std::env::var("RG_GL").is_ok() {
        e.gl3d = true;
        e.gl_all = true;
    }
    e
}

/// "YYYY-MM-DD" as ms since 1970 at 12:00 UTC (days_from_civil).
fn date_ms(d: &str) -> Option<f64> {
    let p: Vec<i64> = d.split('-').map(|x| x.parse().ok()).collect::<Option<Vec<i64>>>()?;
    if p.len() != 3 || p[1] < 1 || p[1] > 12 || p[2] < 1 || p[2] > 31 {
        return None;
    }
    let (y, m, day) = (if p[1] <= 2 { p[0] - 1 } else { p[0] }, p[1], p[2]);
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some((days * 86400000 + 12 * 3600000) as f64)
}

fn print_log(e: &mut Engine) {
    for l in e.log.drain(..) {
        println!("  log: {}", l);
    }
}

fn run(args: &[String]) -> i32 {
    if args.len() < 2 {
        eprintln!("rg_cli run <games dir> <game> [frames]");
        return 2;
    }
    let mut e = engine_for(&args[0]);
    let mut frames = 60;
    let mut taps: Vec<(f64, f64, usize)> = Vec::new();
    let mut keys: Vec<(String, usize)> = Vec::new();
    let mut i = 2;
    while i < args.len() {
        if args[i] == "--tap" && i + 1 < args.len() {
            let (xy, f) = args[i + 1].split_once('@').unwrap_or((&args[i + 1], "1"));
            let (x, y) = xy.split_once(',').unwrap_or(("0", "0"));
            taps.push((x.parse().unwrap_or(0.0), y.parse().unwrap_or(0.0), f.parse().unwrap_or(1)));
            i += 2;
        } else if args[i] == "--key" && i + 1 < args.len() {
            let (k, f) = args[i + 1].split_once('@').unwrap_or((&args[i + 1], "1"));
            keys.push((k.to_string(), f.parse().unwrap_or(1)));
            i += 2;
        } else {
            frames = args[i].parse().unwrap_or(60);
            i += 1;
        }
    }
    if let Err(err) = e.start(&args[1]) {
        print_log(&mut e);
        eprintln!("start: {}", err);
        return 1;
    }
    // RG_NORETAIN: every changed frame through the full path (the reference
    // the paint-only frames are checked against)
    e.ui.retain = std::env::var("RG_NORETAIN").is_err();
    // RG_RETAINCHECK: each paint-only frame is drawn the full way too and
    // compared (the count of differing frames is printed)
    e.ui.check = std::env::var("RG_RETAINCHECK").is_ok();
    // RG_PROF=n: CErXes's profiler from frame n on; its table (RG_PROF_TOP rows, 40) at the end
    let prof_from: usize = std::env::var("RG_PROF").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    let t0 = std::time::Instant::now();
    let mut status = 0;
    for f in 1..=frames {
        if prof_from > 0 && f == prof_from {
            e.js_prof(true);
        }
        for (x, y, at) in taps.iter() {
            if *at == f {
                let (sx, sy) = (x * e.scale + e.off_x, y * e.scale + e.off_y);
                e.pointer(0, 1, sx, sy);
                e.pointer(2, 1, sx, sy);
            }
        }
        for (k, at) in keys.iter() {
            if *at == f {
                e.key(true, k);
            }
            if *at + 6 == f {
                e.key(false, k);
            }
        }
        if let Err(err) = e.frame(1000.0 / 60.0) {
            eprintln!("frame {}: {}", f, err);
            status = 1;
            break;
        }
        for c in e.take_host_commands() {
            println!("  frame {}: {} {} {}", f, c.kind, c.name, c.args.write());
        }
        print_log(&mut e);
    }
    let ms = t0.elapsed().as_secs_f64() * 1000.0;
    let g = e.game.clone().map(|g| g.id).unwrap_or_default();
    println!(
        "{}: {} frames, {:.2} ms a frame, last frame {} draw commands, {} strings, {} paint-only frames, {} path-only layouts",
        g,
        frames,
        ms / frames as f64,
        e.draw.count,
        e.draw.strings.len(),
        e.ui.paint_frames,
        e.ui.layout_frames
    );
    if prof_from > 0 {
        e.js_prof(false);
        println!("  self ms   incl ms  function (from frame {})", prof_from);
        for (s, i, name) in e.js_prof_report(std::env::var("RG_PROF_TOP").ok().and_then(|v| v.parse().ok()).unwrap_or(40)) {
            println!("{:9.1} {:9.1}  {}", s, i, name);
        }
    }
    if e.ui.check {
        println!("retain check: {} of {} kept frames differ from the full path", e.ui.check_bad, e.ui.paint_frames + e.ui.layout_frames);
        if e.ui.check_bad > 0 {
            status = 1;
        }
    }
    if std::env::var("RG_DUMP").is_ok() {
        dump(&e);
    }
    status
}

/// The last frame's draw stream, one command a line.
fn dump(e: &Engine) {
    let n = &e.draw.nums;
    let mut i = 0;
    while i < n.len() {
        let s0 = n[i + 18] as i32;
        let text = if s0 >= 0 { e.draw.strings[s0 as usize].as_str() } else { "" };
        println!(
            "k{} x{:.0} y{:.0} w{:.0} h{:.0} rgba({},{},{},{:.2}) t{} rot{} {}",
            n[i], n[i + 1], n[i + 2], n[i + 3], n[i + 4], n[i + 5], n[i + 6], n[i + 7], n[i + 8], n[i + 13], n[i + 14], text
        );
        // a path's points (RG_DUMP=pts)
        if (n[i] == 6.0 || n[i] == 7.0) && std::env::var("RG_DUMP").map(|v| v == "pts").unwrap_or(false) && n[i + 17] as u32 & 1 == 0 {
            let e0 = i + rg_engine::draw::HEADER;
            let np = n[e0] as usize;
            let pts: Vec<String> = n[e0 + 1..e0 + 1 + np].iter().map(|v| format!("{:.1}", v)).collect();
            let ne = n[e0 + 1 + np] as usize;
            let ends: Vec<String> = n[e0 + 2 + np..e0 + 2 + np + ne].iter().map(|v| format!("{}", v)).collect();
            println!("  pts {} ends {}", pts.join(","), ends.join(","));
        }
        i += rg_engine::draw::HEADER + n[i + 22] as usize;
    }
}

fn test(args: &[String]) -> i32 {
    if args.is_empty() {
        eprintln!("rg_cli test <games dir> [frames]");
        return 2;
    }
    let frames: usize = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(240);
    let probe = engine_for(&args[0]);
    let mut failed = 0;
    let games = probe.games();
    for g in games.iter() {
        let mut e = engine_for(&args[0]);
        // each kept frame is drawn the full way too; any difference fails.
        // RG_NOCHECK leaves that out (to time the kept frames), RG_NORETAIN
        // draws every changed frame the full way (the time to compare with)
        e.ui.retain = std::env::var("RG_NORETAIN").is_err();
        e.ui.check = e.ui.retain && std::env::var("RG_NOCHECK").is_err();
        let t0 = std::time::Instant::now();
        let mut ok = e.start(&g.id).is_ok();
        let mut why = e.error.clone();
        let mut drawn = 0;
        let mut f = 0;
        while ok && f < frames {
            f += 1;
            // taps over a grid of the screen, and the arrow keys and space
            if f % 7 == 0 {
                let k = f / 7;
                let x = ((k * 37) % 10) as f64 / 10.0 * e.ui.width + 18.0;
                let y = ((k * 53) % 10) as f64 / 10.0 * e.ui.height + 18.0;
                let (sx, sy) = (x * e.scale + e.off_x, y * e.scale + e.off_y);
                e.pointer(0, 1, sx, sy);
                e.pointer(2, 1, sx, sy);
            }
            if f % 11 == 0 {
                let key = ["ArrowLeft", "ArrowRight", "ArrowUp", " ", "Enter"][(f / 11) % 5];
                e.key(true, key);
                e.key(false, key);
            }
            if let Err(err) = e.frame(1000.0 / 60.0) {
                ok = false;
                why = err;
            }
            // a test stays in the game it tests
            if e.game.as_ref().map(|x| x.id != g.id).unwrap_or(true) {
                let _ = e.start(&g.id);
            }
            drawn = drawn.max(e.draw.count);
            e.take_host_commands();
            e.log.clear();
        }
        let ms = t0.elapsed().as_secs_f64() * 1000.0 / (f.max(1)) as f64;
        if ok && e.ui.check_bad > 0 {
            ok = false;
            why = format!("{} of {} kept frames differ from the full path", e.ui.check_bad, e.ui.paint_frames + e.ui.layout_frames);
        }
        if ok && drawn > 0 {
            println!("ok    {:<14} {} frames, {:.2} ms a frame, up to {} draw commands, {} paint-only, {} path layouts", g.id, f, ms, drawn, e.ui.paint_frames, e.ui.layout_frames);
        } else {
            failed += 1;
            println!("FAIL  {:<14} {}", g.id, if why.is_empty() { "nothing drawn".to_string() } else { why });
        }
    }
    println!("{} games, {} failed", games.len(), failed);
    if failed > 0 || games.is_empty() {
        1
    } else {
        0
    }
}

fn pack(args: &[String]) -> i32 {
    if args.len() < 2 {
        eprintln!("rg_cli pack <dir> <out.rgpk>");
        return 2;
    }
    let mut vfs = Vfs::new();
    let root = Path::new(&args[0]);
    add_dir(&mut vfs, root, root, "/p");
    let bytes = vfs.pack("/p");
    if let Err(e) = std::fs::write(&args[1], &bytes) {
        eprintln!("{}: {}", args[1], e);
        return 1;
    }
    println!("{}: {} files, {} bytes", args[1], vfs.walk("/p").len(), bytes.len());
    0
}

/// `rg_cli shaders <dir> [defines]`: every built-in stage (shaders/*.vs, *.fs)
/// assembled as a host gets it, one file each, for tests/shaders-compile.mjs.
fn shaders(args: &[String]) -> i32 {
    let Some(dir) = args.first() else {
        eprintln!("usage: rg_cli shaders <dir> [defines]");
        return 2;
    };
    let defs = args.get(1).map(|s| s.as_str()).unwrap_or("RG_YS=1.0");
    let mut bad = 0;
    for p in rg_shader::names() {
        if !(p.ends_with(".vs") || p.ends_with(".fs")) {
            continue;
        }
        match rg_shader::assemble_builtin(p, defs) {
            Ok(b) => {
                let out = Path::new(dir).join(p);
                std::fs::create_dir_all(out.parent().unwrap()).ok();
                std::fs::write(&out, b.src).expect("write");
                println!("{}", out.display());
            }
            Err(e) => {
                eprintln!("{}", e);
                bad += 1;
            }
        }
    }
    if bad > 0 { 1 } else { 0 }
}

const HELP: &str = "rg: the RangerGames engine from the command line (docs/cli.md)

  rg new <games dir> <id> [name]     a new game: game.json, game.tsx, style.css, AGENTS.md, CLAUDE.md
  rg check <games dir> [game…]       start each game, run it 3 s with taps; errors with the source line
  rg shot <games dir> <game> [--at S[,S…]] [--out f.png] [--sheet] [--set key=json] [--tap x,y@S]
                                     a real GL frame (shaders, clouds, blur, shadows) as a PNG + frame times
  rg rec <games dir> <game> <script.json> [--out demo.mp4] [--frames dir]
                                     a scripted demo video: clips, inputs, camera tracks → MP4
  rg compare <a.png> <b.png> [--out diff.png]   how much two pictures differ
  rg run <games dir> [game] [--size WxH] [--zoom Z] [--set key=json] [--device] [--fps]
                                     the game in a window (GL as on the phone); a saved file reloads it
  rg run <games dir> <game> <frames> what a game drew, as text (host commands, log)
  rg test <games dir> [frames]       every game with taps all over; fails when a script throws
  rg pack <dir> <out.rgpk>           a folder as a pack (web, Android)

  rg shot --help for its options";

/// An engine error with the line of the game's source it points at, when it
/// names one (\"game.tsx:12:5\", \"line 12\").
pub fn explain_error(games: &str, game: &str, err: &str) -> String {
    let mut out = err.to_string();
    let dir = Path::new(games).join(game);
    // file:line(:col)
    let mut found: Option<(String, usize, usize)> = None;
    for word in err.split(|c: char| c.is_whitespace() || c == '(' || c == ')' || c == ',') {
        let parts: Vec<&str> = word.split(':').collect();
        if parts.len() >= 2 {
            let file = parts[0].trim_start_matches('/');
            let file = file.strip_prefix(&format!("games/{}/", game)).unwrap_or(file);
            if let Ok(line) = parts[1].parse::<usize>() {
                let col = parts.get(2).and_then(|c| c.parse::<usize>().ok()).unwrap_or(0);
                if dir.join(file).is_file() {
                    found = Some((file.to_string(), line, col));
                    break;
                }
            }
        }
    }
    if found.is_none() {
        // "line N" (and "column M") in the message: the game's main file
        let lw: Vec<&str> = err.split(|c: char| !c.is_alphanumeric()).collect();
        for i in 0..lw.len().saturating_sub(1) {
            if lw[i] == "line" {
                if let Ok(line) = lw[i + 1].parse::<usize>() {
                    let col = (i + 2..lw.len().saturating_sub(1)).find(|&j| lw[j] == "column" || lw[j] == "col").and_then(|j| lw[j + 1].parse().ok()).unwrap_or(0);
                    found = Some(("game.tsx".to_string(), line, col));
                    break;
                }
            }
        }
    }
    if found.is_none() {
        // a run-time error has no place (CErXes keeps none): the lines of
        // the game's sources that name what it is about
        let mut word = String::new();
        if let Some(i) = err.find(" is not defined") {
            word = err[..i].rsplit(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$')).next().unwrap_or("").to_string();
        } else if let Some(i) = err.find(" is not a function") {
            word = err[..i].rsplit(|c: char| c.is_whitespace() || c == ':').next().unwrap_or("").to_string();
        } else if let Some(i) = err.find("(reading '") {
            let rest = &err[i + 10..];
            word = format!(".{}", rest.split('\'').next().unwrap_or(""));
        }
        if !word.is_empty() && word != "." {
            let mut hits = Vec::new();
            let mut files = Vec::new();
            fn walk(d: &Path, out: &mut Vec<std::path::PathBuf>) {
                if let Ok(rd) = std::fs::read_dir(d) {
                    for e in rd.flatten() {
                        let p = e.path();
                        if p.is_dir() {
                            walk(&p, out);
                        } else if matches!(p.extension().and_then(|x| x.to_str()), Some("tsx" | "ts" | "js")) {
                            out.push(p);
                        }
                    }
                }
            }
            walk(&dir, &mut files);
            files.sort();
            let is_id = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
            for f in files.iter() {
                let Ok(src) = std::fs::read_to_string(f) else { continue };
                for (n, l) in src.lines().enumerate() {
                    let mut from = 0;
                    while let Some(i) = l[from..].find(word.as_str()) {
                        let at = from + i;
                        let before = l[..at].chars().last();
                        let after = l[at + word.len()..].chars().next();
                        if !before.map(|c| is_id(c) && !word.starts_with('.')).unwrap_or(false) && !after.map(is_id).unwrap_or(false) {
                            hits.push(format!("{:5} | {}  ({})", n + 1, l.trim(), f.strip_prefix(&dir).unwrap_or(f).display()));
                            break;
                        }
                        from = at + word.len();
                    }
                }
            }
            if !hits.is_empty() {
                out.push_str(&format!("\n  lines naming `{}`:", word.trim_start_matches('.')));
                for h in hits.iter().take(6) {
                    out.push_str(&format!("\n{}", h));
                }
                if hits.len() > 6 {
                    out.push_str(&format!("\n      … {} more", hits.len() - 6));
                }
            }
        }
    }
    if let Some((file, line, col)) = found {
        if let Ok(src) = std::fs::read_to_string(dir.join(&file)) {
            let lines: Vec<&str> = src.lines().collect();
            if line >= 1 && line <= lines.len() {
                out.push_str(&format!("\n  --> {}/{}:{}{}", dir.display(), file, line, if col > 0 { format!(":{}", col) } else { String::new() }));
                for l in line.saturating_sub(2).max(1)..=(line + 1).min(lines.len()) {
                    out.push_str(&format!("\n{:5} | {}", l, lines[l - 1]));
                    if l == line && col > 0 {
                        out.push_str(&format!("\n      | {}^", " ".repeat(col - 1)));
                    }
                }
            }
        }
    }
    out
}

/// `rg check <games dir> [game…]`: each game started and run 3 s with taps
/// over its screen and a few keys; a script error fails it, shown with its line.
fn check(args: &[String]) -> i32 {
    if args.is_empty() {
        eprintln!("rg check <games dir> [game…]");
        return 2;
    }
    let probe = engine_for(&args[0]);
    let ids: Vec<String> = if args.len() > 1 { args[1..].to_vec() } else { probe.games().iter().map(|g| g.id.clone()).collect() };
    let mut failed = 0;
    for id in ids.iter() {
        let mut e = engine_for(&args[0]);
        if let Err(err) = e.start(id) {
            failed += 1;
            for l in e.log.drain(..) {
                println!("  log: {}", l);
            }
            println!("FAIL  {}: {}", id, explain_error(&args[0], id, &err));
            continue;
        }
        let mut bad = None;
        let mut logs = Vec::new();
        for f in 1..=180usize {
            if f % 20 == 0 {
                let k = f / 20;
                let x = ((k * 37) % 10) as f64 / 10.0 * e.ui.width + 18.0;
                let y = ((k * 53) % 10) as f64 / 10.0 * e.ui.height + 18.0;
                let (sx, sy) = (x * e.scale + e.off_x, y * e.scale + e.off_y);
                e.pointer(0, 1, sx, sy);
                e.pointer(2, 1, sx, sy);
            }
            if let Err(err) = e.frame(1000.0 / 60.0) {
                bad = Some(format!("frame {} ({:.2} s): {}", f, f as f64 / 60.0, explain_error(&args[0], id, &err)));
                break;
            }
            e.take_host_commands();
            logs.extend(e.log.drain(..));
            if e.game.as_ref().map(|x| &x.id != id).unwrap_or(true) {
                break; // the game closed itself (a tap on ✕)
            }
        }
        let warn: Vec<&String> = logs.iter().filter(|l| l.contains("rror") || l.contains("arning") || l.contains("not found")).collect();
        match bad {
            Some(m) => {
                failed += 1;
                println!("FAIL  {}: {}", id, m);
            }
            None => println!("ok    {} ({} draw commands){}", id, e.draw.count, if warn.is_empty() { String::new() } else { format!(", {} warnings", warn.len()) }),
        }
        for w in warn.iter().take(5) {
            println!("  log: {}", w);
        }
        if let Some(info) = probe.games().iter().find(|g| &g.id == id) {
            let wall = wall_world(&e, &info.dir);
            if !wall.is_empty() {
                println!("  note: {} (rg shot/rec/test fix them; on the phone they differ every run: rg.random and dt do not)", wall.join(", "));
            }
        }
    }
    if failed > 0 { 1 } else { 0 }
}

/// Where a game reads the wall clock or unseeded randomness: "Math.random
/// game.tsx:12". The CLI's fixed world makes those runs repeatable; on a
/// device they are not, so a test that passes here can differ there.
fn wall_world(e: &Engine, dir: &str) -> Vec<String> {
    let mut found = Vec::new();
    for p in e.vfs.walk(dir) {
        if ![".ts", ".tsx", ".js", ".jsx"].iter().any(|x| p.ends_with(x)) {
            continue;
        }
        let rel = p[dir.len() + 1..].to_string();
        for (i, line) in e.vfs.read_text(&p).lines().enumerate() {
            let code = line.split("//").next().unwrap_or("");
            for what in ["Math.random", "Date.now", "new Date("] {
                if code.contains(what) && found.len() < 6 {
                    found.push(format!("{} {}:{}", what.trim_end_matches('('), rel, i + 1));
                }
            }
        }
    }
    found
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match args.first().map(|s| s.as_str()) {
        Some("pack") => pack(&args[1..]),
        // a frame count, --tap or --key: headless, the draw stream as text (as before)
        Some("run") if args[1..].iter().skip(2).any(|a| a.parse::<usize>().is_ok() || a == "--tap" || a == "--key" || a == "--text") => {
            let a: Vec<String> = args[1..].iter().filter(|a| *a != "--text").cloned().collect();
            run(&a)
        }
        Some("run") => match window::parse(&args[1..]) {
            Ok(o) => {
                let mut e = engine_for(&o.games);
                // the window is played by a person: the real clock and randomness
                e.fixed_world = false;
                window::run(o, e)
            }
            Err(m) => {
                eprintln!("{}", m);
                2
            }
        },
        Some("test") => test(&args[1..]),
        Some("shaders") => shaders(&args[1..]),
        Some("shot") => match shot::parse(&args[1..]) {
            Ok(o) => {
                let e = engine_for(&o.games);
                shot::run(&o, e)
            }
            Err(m) => {
                eprintln!("{}", m);
                2
            }
        },
        Some("rec") => match rec::parse(&args[1..]) {
            Ok(o) => rec::run(&o, &|_game: &str| engine_for(&args[1])),
            Err(m) => {
                eprintln!("{}", m);
                2
            }
        },
        Some("check") => check(&args[1..]),
        Some("compare") => shot::compare(&args[1..]),
        Some("new") => scaffold::new_game(&args[1..]),
        Some("help") | Some("--help") | Some("-h") | None => {
            println!("{}", HELP);
            0
        }
        Some(c) => {
            eprintln!("rg: unknown command {}\n\n{}", c, HELP);
            2
        }
    };
    std::process::exit(code);
}
