// SPDX-License-Identifier: AGPL-3.0-or-later
//! `rg rec`: a scripted demo video. A script (JSON) lists clips; each clip
//! starts the game afresh (with its own saved values, so it can jump straight
//! to a scene), runs it headless at fixed 60 fps steps, feeds it the clip's
//! inputs (keys, taps, drags, JavaScript run in the game, camera tracks whose
//! numbers are eased between key frames) and paints the frames of its window
//! with the engine's GL renderer, as `rg shot` does. The frames go to FFmpeg
//! (H.264 MP4) one after another, with fades between the clips and titles
//! written over them, or to PNG files (`--frames dir`).
//!
//! The run is deterministic (fixed steps, seeded rg.random): the same script
//! makes the same video. Sound is not recorded.

use crate::shot::{read_frame, Egl, Font, ShotHost, Target};
use rg_core::json::{self, Json};
use rg_engine::Engine;
use rg_gl::gl;
use std::collections::HashMap;
use std::io::Write;
use std::process::{Command, Stdio};

pub fn usage() -> &'static str {
    "rg rec <games dir> <game> <script.json> [--out demo.mp4] [--frames dir] [--size WxH]\n\
     \x20      [--dpr D] [--fps N] [--crf N] [--only i[,j…]] [--sheet file.png]\n\
     \x20 records the clips of a demo script as one video (FFmpeg, H.264); see docs/cli.md#rg-rec"
}

/// One input at a game-time moment (seconds from the clip's start of the game).
enum Ev {
    Key { t: f64, key: String, hold: f64 },
    Tap { t: f64, x: f64, y: f64 },
    Drag { t: f64, from: (f64, f64), to: (f64, f64), dur: f64 },
    Js { t: f64, src: String },
}

/// Numbers eased between key frames and written into a JavaScript template
/// each frame: `{"js": "yaw=$yaw; pos=$pos", "keys": [[0, {"yaw": 0, "pos": [0,1,2]}], [4, {...}]]}`.
struct Track {
    js: String,
    keys: Vec<(f64, Vec<(String, Vec<f64>)>)>,
    linear: bool,
}

struct Clip {
    game: String,
    title: String,
    sub: String,
    saves: Vec<(String, String)>,
    from: f64,
    len: f64,
    events: Vec<Ev>,
    tracks: Vec<Track>,
    /// JavaScript run once a frame while recording (t = the game time in seconds)
    each: String,
    /// seconds into the clip when the title comes up
    title_at: f64,
}

pub struct Opts {
    games: String,
    game: String,
    script: String,
    out: String,
    frames_dir: String,
    size: Option<(f64, f64)>,
    dpr: Option<f64>,
    fps: Option<f64>,
    crf: u32,
    only: Vec<usize>,
    sheet: String,
}

pub fn parse(args: &[String]) -> Result<Opts, String> {
    if args.len() < 3 {
        return Err(usage().into());
    }
    let mut o = Opts {
        games: args[0].clone(),
        game: args[1].clone(),
        script: args[2].clone(),
        out: String::new(),
        frames_dir: String::new(),
        size: None,
        dpr: None,
        fps: None,
        crf: 20,
        only: vec![],
        sheet: String::new(),
    };
    let mut i = 3;
    let val = |i: usize| args.get(i + 1).cloned().ok_or_else(|| format!("{} needs a value", args[i]));
    while i < args.len() {
        match args[i].as_str() {
            "--out" | "-o" => o.out = val(i)?,
            "--frames" => o.frames_dir = val(i)?,
            "--size" => {
                let v = val(i)?;
                let (a, b) = v.split_once('x').ok_or("--size WxH")?;
                o.size = Some((a.parse().map_err(|_| "--size WxH")?, b.parse().map_err(|_| "--size WxH")?));
            }
            "--dpr" => o.dpr = Some(val(i)?.parse().map_err(|_| "--dpr: a number")?),
            "--fps" => o.fps = Some(val(i)?.parse().map_err(|_| "--fps: a number")?),
            "--crf" => o.crf = val(i)?.parse().map_err(|_| "--crf: a number")?,
            "--only" => o.only = val(i)?.split(',').filter_map(|s| s.trim().parse().ok()).collect(),
            "--sheet" => o.sheet = val(i)?,
            a => return Err(format!("rg rec: unknown option {}\n{}", a, usage())),
        }
        i += 2;
    }
    if o.out.is_empty() {
        o.out = format!("{}-demo.mp4", o.game);
    }
    Ok(o)
}

fn nums(j: &Json) -> Option<Vec<f64>> {
    match j {
        Json::Num(n) => Some(vec![*n]),
        Json::Arr(a) => a.iter().map(|x| if let Json::Num(n) = x { Some(*n) } else { None }).collect(),
        _ => None,
    }
}

fn pair(j: &Json, what: &str) -> Result<(f64, f64), String> {
    match nums(j) {
        Some(v) if v.len() >= 2 => Ok((v[0], v[1])),
        _ => Err(format!("{}: [x, y]", what)),
    }
}

fn clips_of(script: &Json, game: &str) -> Result<Vec<Clip>, String> {
    let mut out = vec![];
    for (ci, c) in script.get("clips").items().iter().enumerate() {
        let at = |s: &str| format!("clip {}: {}", ci, s);
        let mut saves = vec![];
        for m in c.get("set").members() {
            saves.push((m.key.to_string(), m.value.write().to_string()));
        }
        let mut events = vec![];
        for e in c.get("events").items() {
            let t = e.get("t").as_num(0.0);
            if e.has("key") {
                events.push(Ev::Key { t, key: e.get("key").as_str().to_string(), hold: e.get("hold").as_num(0.1) });
            } else if e.has("tap") {
                let (x, y) = pair(&e.get("tap"), &at("tap"))?;
                events.push(Ev::Tap { t, x, y });
            } else if e.has("drag") {
                let d = nums(&e.get("drag")).filter(|v| v.len() == 4).ok_or_else(|| at("drag: [x0, y0, x1, y1]"))?;
                events.push(Ev::Drag { t, from: (d[0], d[1]), to: (d[2], d[3]), dur: e.get("dur").as_num(0.5).max(1.0 / 60.0) });
            } else if e.has("js") {
                events.push(Ev::Js { t, src: e.get("js").as_str().to_string() });
            } else {
                return Err(at("an event needs key, tap, drag or js"));
            }
        }
        let mut tracks = vec![];
        let mut tr = c.get("tracks").items();
        if c.has("track") {
            tr.push(c.get("track"));
        }
        for t in tr {
            let mut keys = vec![];
            for k in t.get("keys").items() {
                let kv = k.items();
                if kv.len() != 2 {
                    return Err(at("track keys: [[t, {name: number or [numbers]}], …]"));
                }
                let mut vals = vec![];
                for m in kv[1].members() {
                    vals.push((m.key.to_string(), nums(&m.value).ok_or_else(|| at(&format!("track value {}: a number or [numbers]", m.key)))?));
                }
                keys.push((kv[0].as_num(0.0), vals));
            }
            keys.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
            if keys.is_empty() {
                return Err(at("a track without keys"));
            }
            tracks.push(Track { js: t.get("js").as_str().to_string(), keys, linear: t.get("ease").as_str() == "linear" });
        }
        let len = c.get("len").as_num(0.0);
        if len <= 0.0 {
            return Err(at("len (seconds) is needed"));
        }
        out.push(Clip {
            game: if c.has("game") { c.get("game").as_str().to_string() } else { game.to_string() },
            title: c.get("title").as_str().to_string(),
            sub: c.get("sub").as_str().to_string(),
            saves,
            from: c.get("from").as_num(0.0),
            len,
            events,
            tracks,
            each: c.get("each").as_str().to_string(),
            title_at: c.get("titleAt").as_num(0.0),
        });
    }
    if out.is_empty() {
        return Err("the script has no clips ({\"clips\": [{\"len\": 4, …}]})".into());
    }
    Ok(out)
}

fn fmt_num(v: f64) -> String {
    let s = format!("{:.5}", v);
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" { "0".into() } else { s.to_string() }
}

/// The track's JavaScript at time `t`: each $name the eased value (an array as [a,b,c]).
fn track_js(tr: &Track, t: f64) -> Option<String> {
    if t < tr.keys[0].0 {
        return None;
    }
    let i = tr.keys.iter().rposition(|k| k.0 <= t).unwrap_or(0);
    let a = &tr.keys[i];
    let b = tr.keys.get(i + 1).unwrap_or(a);
    let mut u = if b.0 > a.0 { ((t - a.0) / (b.0 - a.0)).clamp(0.0, 1.0) } else { 0.0 };
    if !tr.linear {
        u = u * u * (3.0 - 2.0 * u);
    }
    let mut names: Vec<&(String, Vec<f64>)> = a.1.iter().collect();
    // longest names first, so $pos does not eat $posX
    names.sort_by(|x, y| y.0.len().cmp(&x.0.len()));
    let mut js = tr.js.clone();
    for (name, va) in names {
        let vb = b.1.iter().find(|(n, _)| n == name).map(|x| &x.1).unwrap_or(va);
        let v: Vec<String> = va.iter().enumerate().map(|(k, x)| fmt_num(x + (vb.get(k).unwrap_or(x) - x) * u)).collect();
        let s = if v.len() == 1 { v[0].clone() } else { format!("[{}]", v.join(",")) };
        js = js.replace(&format!("${}", name), &s);
    }
    Some(js)
}

/// White text with a soft dark shadow over `px` (RGBA, rows from the top), `alpha` 0–1.
fn write_text(px: &mut [u8], w: i32, h: i32, f: &fontdue::Font, text: &str, size: f32, x: i32, base: i32, alpha: f32) {
    let mut pen = x as f32;
    let mut glyphs = vec![];
    for ch in text.chars() {
        let (m, bmp) = f.rasterize(ch, size);
        glyphs.push((pen + m.xmin as f32, m, bmp));
        pen += f.metrics(ch, size).advance_width;
    }
    let shadow = (size / 14.0).max(1.0) as i32;
    for pass in 0..2 {
        let (dx, dy, c, k) = if pass == 0 { (shadow, shadow, 0.0f32, 0.6f32) } else { (0, 0, 255.0f32, 1.0f32) };
        for (gx, m, bmp) in glyphs.iter() {
            let ox = gx.round() as i32 + dx;
            let oy = base - m.height as i32 - m.ymin + dy;
            for j in 0..m.height as i32 {
                for i in 0..m.width as i32 {
                    let (px_x, px_y) = (ox + i, oy + j);
                    if px_x < 0 || px_y < 0 || px_x >= w || px_y >= h {
                        continue;
                    }
                    let a = bmp[(j * m.width as i32 + i) as usize] as f32 / 255.0 * alpha * k;
                    if a <= 0.0 {
                        continue;
                    }
                    let o = ((px_y * w + px_x) * 4) as usize;
                    for q in 0..3 {
                        px[o + q] = (px[o + q] as f32 * (1.0 - a) + c * a) as u8;
                    }
                }
            }
        }
    }
}

/// A darker band under the titles so that they read over a bright sea.
fn shade_band(px: &mut [u8], w: i32, h: i32, y0: i32, y1: i32, alpha: f32) {
    for y in y0.max(0)..y1.min(h) {
        // strongest at the bottom, fading up
        let k = alpha * 0.45 * ((y - y0) as f32 / (y1 - y0).max(1) as f32);
        for x in 0..w {
            let o = ((y * w + x) * 4) as usize;
            for q in 0..3 {
                px[o + q] = (px[o + q] as f32 * (1.0 - k)) as u8;
            }
        }
    }
}

struct Sink {
    ffmpeg: Option<std::process::Child>,
    dir: String,
    n: usize,
}

impl Sink {
    fn put(&mut self, px: &[u8], w: u32, h: u32) -> Result<(), String> {
        if let Some(ff) = self.ffmpeg.as_mut() {
            ff.stdin.as_mut().unwrap().write_all(px).map_err(|e| format!("ffmpeg: {}", e))?;
        } else {
            crate::shot::write_png(&format!("{}/{:05}.png", self.dir, self.n), w, h, px)?;
        }
        self.n += 1;
        Ok(())
    }
}

pub fn run(o: &Opts, engine_for: &dyn Fn(&str) -> Engine) -> i32 {
    let text = match std::fs::read_to_string(&o.script) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("rg rec: {}: {}", o.script, e);
            return 2;
        }
    };
    let script = json::parse(&text);
    if !script.has("clips") {
        eprintln!("rg rec: {}: not a demo script (no \"clips\")", o.script);
        return 2;
    }
    let clips = match clips_of(&script, &o.game) {
        Ok(c) => c,
        Err(m) => {
            eprintln!("rg rec: {}", m);
            return 2;
        }
    };
    let size = o.size.or_else(|| nums(&script.get("size")).filter(|v| v.len() == 2).map(|v| (v[0], v[1]))).unwrap_or((1280.0, 720.0));
    let dpr = o.dpr.unwrap_or(script.get("dpr").as_num(1.0));
    let fps = o.fps.unwrap_or(script.get("fps").as_num(30.0)).clamp(1.0, 60.0);
    let fade = script.get("fade").as_num(0.4);
    let samples = script.get("msaa").as_num(4.0) as i32;
    let title_s = script.get("titleTime").as_num(3.0);
    let bg = [0.0f32, 0.0, 0.0];
    let (pw, ph) = ((size.0 * dpr).round() as i32 & !1, (size.1 * dpr).round() as i32 & !1);

    let egl = match Egl::new(pw, ph, 0) {
        Ok(g) => g,
        Err(err) => {
            eprintln!("rg rec: {}", err);
            return 1;
        }
    };
    let font = Font::new();
    let title_font = font.bold.as_ref().or(font.regular.as_ref());

    let mut sink = Sink { ffmpeg: None, dir: o.frames_dir.clone(), n: 0 };
    if o.frames_dir.is_empty() {
        let ff = std::env::var("FFMPEG").unwrap_or_else(|_| "ffmpeg".into());
        let child = Command::new(&ff)
            .args(["-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", &format!("{}x{}", pw, ph), "-r", &fmt_num(fps), "-i", "-"])
            .args(["-c:v", "libx264", "-preset", "slow", "-crf", &o.crf.to_string(), "-pix_fmt", "yuv420p", "-movflags", "+faststart", &o.out])
            .stdin(Stdio::piped())
            .spawn();
        match child {
            Ok(c) => sink.ffmpeg = Some(c),
            Err(e) => {
                eprintln!("rg rec: cannot start {} ({}); install FFmpeg or use --frames <dir>", ff, e);
                return 1;
            }
        }
    } else {
        std::fs::create_dir_all(&o.frames_dir).ok();
    }

    let dt = 1000.0 / 60.0;
    let step = 60.0 / fps; // engine steps a video frame
    let mut status = 0;
    let mut sheet: Vec<(f64, String, Vec<u8>)> = vec![];
    let t_all = std::time::Instant::now();
    for (ci, c) in clips.iter().enumerate() {
        if !o.only.is_empty() && !o.only.contains(&ci) {
            continue;
        }
        let t_clip = std::time::Instant::now();
        let mut e = engine_for(&c.game);
        if !c.saves.is_empty() {
            let body: Vec<String> = c.saves.iter().map(|(k, v)| format!("{:?}:{}", k, v)).collect();
            e.vfs.write_text(&format!("/save/{}.json", c.game), &format!("{{{}}}", body.join(",")));
        }
        e.gl3d = true;
        e.gl_all = true;
        if let Err(err) = e.start(&c.game) {
            eprintln!("clip {}: {}", ci, crate::explain_error(&o.games, &c.game, &err));
            status = 1;
            break;
        }
        e.resize(size.0, size.1);
        let mut renderer = rg_gl::Renderer::new();
        let target = Target::new(pw, ph, samples);
        if let Some(t) = &target {
            renderer.fbo = t.ms_fb;
        }
        let mut bad = HashMap::new();
        let to_frame = |s: f64| (s * 60.0).round() as i64;
        let first = to_frame(c.from).max(1);
        let last = to_frame(c.from + c.len);
        let mut next_shot = first as f64;
        let mut shots = 0usize;
        let mut drags: Vec<(i64, i64, (f64, f64), (f64, f64), i64)> = vec![]; // start, end, from, to, id
        for (k, ev) in c.events.iter().enumerate() {
            if let Ev::Drag { t, from, to, dur } = ev {
                drags.push((to_frame(*t), to_frame(t + dur), *from, *to, 10 + k as i64));
            }
        }
        for f in 1..=last {
            let now = f as f64 / 60.0;
            for ev in c.events.iter() {
                match ev {
                    Ev::Key { t, key, hold } => {
                        if to_frame(*t) == f {
                            e.key(true, key);
                        }
                        if to_frame(*t) + to_frame(*hold).max(1) == f {
                            e.key(false, key);
                        }
                    }
                    Ev::Tap { t, x, y } if to_frame(*t) == f => {
                        let (sx, sy) = (x * e.scale + e.off_x, y * e.scale + e.off_y);
                        e.pointer(0, 1, sx, sy);
                        e.pointer(2, 1, sx, sy);
                    }
                    Ev::Js { t, src } if to_frame(*t) == f => {
                        if let Err(err) = e.eval(src) {
                            eprintln!("clip {} js at {:.2}s: {}", ci, now, err);
                        }
                    }
                    _ => {}
                }
            }
            for (a, b, p, q, id) in drags.iter() {
                if f >= *a && f <= *b {
                    let u = (f - a) as f64 / (b - a).max(1) as f64;
                    let (x, y) = (p.0 + (q.0 - p.0) * u, p.1 + (q.1 - p.1) * u);
                    let (sx, sy) = (x * e.scale + e.off_x, y * e.scale + e.off_y);
                    e.pointer(if f == *a { 0 } else if f == *b { 2 } else { 1 }, *id, sx, sy);
                }
            }
            for tr in c.tracks.iter() {
                if let Some(js) = track_js(tr, now) {
                    if let Err(err) = e.eval(&js) {
                        eprintln!("clip {} track at {:.2}s: {}", ci, now, err);
                    }
                }
            }
            if !c.each.is_empty() && f >= first {
                if let Err(err) = e.eval(&format!("(function(t){{{}}})({})", c.each, fmt_num(now))) {
                    eprintln!("clip {} each at {:.2}s: {}", ci, now, err);
                }
            }
            if let Err(err) = e.frame(dt) {
                for l in e.log.drain(..) {
                    eprintln!("  log: {}", l);
                }
                eprintln!("clip {} frame {} ({:.2} s): {}", ci, f, now, crate::explain_error(&o.games, &c.game, &err));
                status = 1;
                break;
            }
            e.take_host_commands();
            e.log.clear();
            let shoot = f >= first && f < last && (f as f64) >= next_shot - 1e-6;
            let warm = !shoot && f >= first - 2 && f < first;
            if !(shoot || warm) {
                continue;
            }
            let v = rg_gl::View { scale: e.scale as f32, x: e.off_x as f32, y: e.off_y as f32, w: e.ui.width as f32, h: e.ui.height as f32, density: dpr as f32, width: pw, height: ph };
            renderer.meshes.set(&e.scene.mtris, &e.scene.mbatches, &e.scene.menv);
            renderer.meshes.set_gpu(&e.scene.mgpu);
            renderer.meshes.set_gdraws(&e.scene.gdraws, &e.scene.genv);
            renderer.blur.set(&e.scene.btris, &e.scene.blurs);
            renderer.clouds.set(&e.scene.cloudv);
            let mut host = ShotHost { files: &e.vfs, font: &font, bad: &mut bad };
            renderer.render(&mut host, &e.draw.nums, &e.draw.strings, &e.scene.tris, &e.scene.ptris, &e.scene.plights, &v, [bg[0], bg[1], bg[2], 1.0]);
            if !shoot {
                gl::finish();
                continue;
            }
            next_shot += step;
            let raw = read_frame(&target, pw, ph);
            let row = (pw * 4) as usize;
            let mut px = vec![0u8; raw.len()];
            for y in 0..ph as usize {
                px[y * row..(y + 1) * row].copy_from_slice(&raw[(ph as usize - 1 - y) * row..(ph as usize - y) * row]);
            }
            // time into the clip, for fades and titles
            let ct = (f - first) as f64 / 60.0;
            if let Some(tf) = title_font {
                let tt = ct - c.title_at;
                if !c.title.is_empty() && tt >= 0.0 && tt < title_s {
                    let a = (tt / 0.4).min(1.0).min(((title_s - tt) / 0.5).min(1.0)) as f32;
                    let s = ph as f32 / 18.0;
                    let x = (ph as f32 * 0.06) as i32;
                    let base = ph - (ph as f32 * if c.sub.is_empty() { 0.07 } else { 0.12 }) as i32;
                    shade_band(&mut px, pw, ph, ph - (ph as f32 * 0.32) as i32, ph, a);
                    write_text(&mut px, pw, ph, tf, &c.title, s, x, base, a);
                    if !c.sub.is_empty() {
                        if let Some(sf) = font.regular.as_ref() {
                            write_text(&mut px, pw, ph, sf, &c.sub, s * 0.6, x, base + (s * 1.0) as i32, a * 0.9);
                        }
                    }
                }
            }
            let k = if fade > 0.0 { ((ct + 1.0 / fps) / fade).min((c.len - ct) / fade).clamp(0.0, 1.0) } else { 1.0 };
            for p in px.chunks_exact_mut(4) {
                if k < 1.0 {
                    for q in 0..3 {
                        p[q] = (p[q] as f64 * k) as u8;
                    }
                }
                p[3] = 255;
            }
            if !o.sheet.is_empty() && shots == ((c.len * fps) as usize) / 2 {
                sheet.push((ci as f64, format!("{}", ci), px.clone()));
            }
            if let Err(err) = sink.put(&px, pw as u32, ph as u32) {
                eprintln!("rg rec: {}", err);
                status = 1;
                break;
            }
            shots += 1;
        }
        if !renderer.ok() || !renderer.error.is_empty() {
            eprintln!("rg rec: clip {}: renderer: {}", ci, renderer.error);
        }
        println!("  clip {} {:?}: {} frames ({:.1} s) in {:.1} s", ci, c.title, shots, shots as f64 / fps, t_clip.elapsed().as_secs_f64());
        if status != 0 {
            break;
        }
    }
    if let Some(mut ff) = sink.ffmpeg.take() {
        drop(ff.stdin.take());
        match ff.wait() {
            Ok(s) if s.success() => {}
            _ => {
                eprintln!("rg rec: ffmpeg failed");
                status = 1;
            }
        }
    }
    if !o.sheet.is_empty() && !sheet.is_empty() {
        let s = crate::shot::sheet_of(&sheet, pw as u32, ph as u32);
        crate::shot::write_png(&o.sheet, s.0, s.1, &s.2).ok();
    }
    let what = if o.frames_dir.is_empty() { o.out.clone() } else { format!("{}/*.png", o.frames_dir) };
    println!("{} → {}", o.game, what);
    println!("  GL: {} / {}, {}x{} px, {} fps, {} frames ({:.1} s video) in {:.1} s", egl.vendor, egl.renderer, pw, ph, fmt_num(fps), sink.n, sink.n as f64 / fps, t_all.elapsed().as_secs_f64());
    status
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracks_ease_and_fill_in() {
        let s = json::parse(r#"{"clips":[{"len":2,"track":{"js":"cam($pos,$yaw)","keys":[[1,{"pos":[0,0,0],"yaw":0}],[3,{"pos":[2,4,6],"yaw":1}]]}}]}"#);
        let c = clips_of(&s, "g").unwrap();
        let tr = &c[0].tracks[0];
        assert_eq!(track_js(tr, 0.5), None);
        assert_eq!(track_js(tr, 1.0).unwrap(), "cam([0,0,0],0)");
        assert_eq!(track_js(tr, 2.0).unwrap(), "cam([1,2,3],0.5)");
        assert_eq!(track_js(tr, 9.0).unwrap(), "cam([2,4,6],1)");
    }

    #[test]
    fn bad_scripts_say_why() {
        assert!(clips_of(&json::parse(r#"{"clips":[{}]}"#), "g").err().unwrap().contains("len"));
        assert!(clips_of(&json::parse(r#"{"clips":[{"len":1,"events":[{"t":1}]}]}"#), "g").err().unwrap().contains("key, tap"));
    }
}
