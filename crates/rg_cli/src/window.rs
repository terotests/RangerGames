// SPDX-License-Identifier: AGPL-3.0-or-later
//! `rg run <games dir> [game]`: a game in a window of its own on this
//! computer, painted with the engine's GL renderer (rg_gl) as on the phone:
//! ANGLE on Metal on a Mac, Mesa on Linux (X11). Mouse, touch and keys go to
//! the game; a saved file goes in at once (the dev reload of scripts/dev.sh:
//! code starts the game again with its rg.onHot state, style.css restyles,
//! pictures are uploaded again). `--device` also runs scripts/dev.sh, so the
//! same saves reach a phone or a Quest on adb.
//!
//! Sound, speech and vibration are not played here (as in `rg shot`).

use crate::shot::{egl_fn, EglDisplay, Font, ShotHost, EGL_NONE};
use rg_engine::Engine;
use rg_gl::gl;
use std::collections::HashMap;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant, SystemTime};
use winit::application::ApplicationHandler;
use winit::dpi::{LogicalSize, PhysicalPosition};
use winit::event::{ElementState, MouseButton, TouchPhase, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{Key, ModifiersState, NamedKey};
use winit::raw_window_handle::{HasDisplayHandle, HasWindowHandle, RawDisplayHandle, RawWindowHandle};
use winit::window::{Window, WindowId};

pub struct RunOpts {
    pub games: String,
    pub game: String,
    pub size: Option<(f64, f64)>,
    pub zoom: f64,
    pub saves: Vec<(String, String)>,
    pub samples: i32,
    pub device: bool,
    pub fps: bool,
}

pub fn usage() -> &'static str {
    "rg run <games dir> [game] [--size WxH] [--zoom Z] [--set k=json]… [--msaa N] [--device] [--fps]\n\
     \x20 a game in a window (no game: the launcher); saves reload it at once.\n\
     \x20 Keys in the window: Ctrl/Cmd+R starts the game again, Esc is the phone's back.\n\
     rg run <games dir> <game> <frames> [--tap x,y@frame]… [--key k@frame]…\n\
     \x20 headless: prints what each frame drew (as before)"
}

pub fn parse(args: &[String]) -> Result<RunOpts, String> {
    if args.is_empty() {
        return Err(usage().into());
    }
    let mut o = RunOpts { games: args[0].clone(), game: String::new(), size: None, zoom: 1.0, saves: vec![], samples: 4, device: false, fps: false };
    let mut i = 1;
    while i < args.len() {
        let a = args[i].as_str();
        let val = |i: usize| args.get(i + 1).cloned().ok_or_else(|| format!("{} needs a value\n\n{}", a, usage()));
        match a {
            "--size" => {
                let v = val(i)?;
                let (w, h) = v.split_once('x').ok_or("--size WxH")?;
                o.size = Some((w.parse().map_err(|_| "--size WxH")?, h.parse().map_err(|_| "--size WxH")?));
                i += 2;
            }
            "--zoom" => {
                o.zoom = val(i)?.parse().map_err(|_| "--zoom Z")?;
                i += 2;
            }
            "--set" => {
                let v = val(i)?;
                let (k, j) = v.split_once('=').ok_or("--set key=json")?;
                o.saves.push((k.to_string(), j.to_string()));
                i += 2;
            }
            "--msaa" => {
                o.samples = val(i)?.parse().map_err(|_| "--msaa N")?;
                i += 2;
            }
            "--device" => {
                o.device = true;
                i += 1;
            }
            "--fps" => {
                o.fps = true;
                i += 1;
            }
            _ if a.starts_with("--") => return Err(format!("rg run: unknown option {}\n\n{}", a, usage())),
            _ => {
                o.game = a.to_string();
                i += 1;
            }
        }
    }
    Ok(o)
}

// ---- EGL on a window ----

struct WinGl {
    /// macOS: the CAMetalLayer (its scale and size follow the window)
    layer: *mut c_void,
    display: EglDisplay,
    surface: *mut c_void,
    swap: unsafe extern "C" fn(EglDisplay, *mut c_void) -> u32,
    renderer: String,
}

/// The native window EGL wants: X11 a Window id, ANGLE on a Mac the view's CALayer.
fn native_window(w: &Window) -> Result<(*mut c_void, *mut c_void), String> {
    let dh = w.display_handle().map_err(|e| e.to_string())?.as_raw();
    let wh = w.window_handle().map_err(|e| e.to_string())?.as_raw();
    let display: *mut c_void = match dh {
        RawDisplayHandle::Xlib(h) => h.display.map(|p| p.as_ptr()).unwrap_or(std::ptr::null_mut()),
        _ => std::ptr::null_mut(), // EGL_DEFAULT_DISPLAY
    };
    let window: *mut c_void = match wh {
        RawWindowHandle::Xlib(h) => h.window as usize as *mut c_void,
        RawWindowHandle::Xcb(h) => h.window.get() as usize as *mut c_void,
        #[cfg(target_os = "macos")]
        RawWindowHandle::AppKit(h) => unsafe { mac::metal_layer(h.ns_view.as_ptr(), w.scale_factor()) },
        RawWindowHandle::Win32(h) => h.hwnd.get() as *mut c_void,
        other => return Err(format!("rg run: no EGL for this window system ({:?}); on Linux run under X11 (or XWayland)", other)),
    };
    Ok((display, window))
}

/// A CAMetalLayer of our own as the view's layer (a layer-hosting view, as
/// wgpu and MoltenVK do), given to ANGLE, which draws into it directly. A
/// view-backed layer (setWantsLayer alone) stays AppKit's: it painted the
/// window's grey over ANGLE's sublayer.
#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::{c_char, c_void};
    #[link(name = "objc")]
    extern "C" {
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
    }
    #[link(name = "QuartzCore", kind = "framework")]
    extern "C" {}

    unsafe fn send() -> *const () {
        objc_msgSend as *const ()
    }

    pub unsafe fn metal_layer(view: *mut c_void, scale: f64) -> *mut c_void {
        let id: unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void = std::mem::transmute(send());
        let set_id: unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) = std::mem::transmute(send());
        let set_bool: unsafe extern "C" fn(*mut c_void, *mut c_void, bool) = std::mem::transmute(send());
        let cls = objc_getClass(c"CAMetalLayer".as_ptr());
        let layer = id(id(cls, sel_registerName(c"alloc".as_ptr())), sel_registerName(c"init".as_ptr()));
        set_scale(layer, scale);
        set_id(view, sel_registerName(c"setLayer:".as_ptr()), layer);
        set_bool(view, sel_registerName(c"setWantsLayer:".as_ptr()), true);
        layer
    }

    pub unsafe fn set_scale(layer: *mut c_void, scale: f64) {
        let set_f64: unsafe extern "C" fn(*mut c_void, *mut c_void, f64) = std::mem::transmute(send());
        set_f64(layer, sel_registerName(c"setContentsScale:".as_ptr()), scale);
    }

    /// The layer's pixels (CGSize: two doubles, passed as two f64 on arm64 and x86_64).
    pub unsafe fn set_drawable_size(layer: *mut c_void, w: f64, h: f64) {
        let set_size: unsafe extern "C" fn(*mut c_void, *mut c_void, f64, f64) = std::mem::transmute(send());
        set_size(layer, sel_registerName(c"setDrawableSize:".as_ptr()), w, h);
    }
}

impl WinGl {
    fn new(w: &Window, samples: i32) -> Result<WinGl, String> {
        gl::sys::load()?;
        let (native_display, native_window) = native_window(w)?;
        unsafe {
            let get_display: unsafe extern "C" fn(*mut c_void) -> EglDisplay = egl_fn("eglGetDisplay")?;
            let initialize: unsafe extern "C" fn(EglDisplay, *mut i32, *mut i32) -> u32 = egl_fn("eglInitialize")?;
            let choose: unsafe extern "C" fn(EglDisplay, *const i32, *mut *mut c_void, i32, *mut i32) -> u32 = egl_fn("eglChooseConfig")?;
            let bind_api: unsafe extern "C" fn(u32) -> u32 = egl_fn("eglBindAPI")?;
            let create_ctx: unsafe extern "C" fn(EglDisplay, *mut c_void, *mut c_void, *const i32) -> *mut c_void = egl_fn("eglCreateContext")?;
            let create_win: unsafe extern "C" fn(EglDisplay, *mut c_void, *mut c_void, *const i32) -> *mut c_void = egl_fn("eglCreateWindowSurface")?;
            let make_current: unsafe extern "C" fn(EglDisplay, *mut c_void, *mut c_void, *mut c_void) -> u32 = egl_fn("eglMakeCurrent")?;
            let interval: unsafe extern "C" fn(EglDisplay, i32) -> u32 = egl_fn("eglSwapInterval")?;
            let get_error: unsafe extern "C" fn() -> i32 = egl_fn("eglGetError")?;
            let swap: unsafe extern "C" fn(EglDisplay, *mut c_void) -> u32 = egl_fn("eglSwapBuffers")?;

            // macOS: ANGLE's Metal backend, which draws into our CAMetalLayer (its
            // default there is OpenGL-on-Metal, whose CGL surface did not show)
            let mut display: EglDisplay = std::ptr::null_mut();
            #[cfg(target_os = "macos")]
            if let Ok(get_platform) = egl_fn::<unsafe extern "C" fn(u32, *mut c_void, *const isize) -> EglDisplay>("eglGetPlatformDisplay") {
                // EGL_PLATFORM_ANGLE_ANGLE, EGL_PLATFORM_ANGLE_TYPE_ANGLE: METAL
                display = get_platform(0x3202, std::ptr::null_mut(), [0x3203, 0x3489, EGL_NONE as isize].as_ptr());
                let (mut a, mut b) = (0, 0);
                if !display.is_null() && initialize(display, &mut a, &mut b) == 0 {
                    display = std::ptr::null_mut();
                }
            }
            if display.is_null() {
                display = get_display(native_display);
            }
            let (mut major, mut minor) = (0, 0);
            if display.is_null() || initialize(display, &mut major, &mut minor) == 0 {
                return Err(format!("EGL: eglInitialize failed (0x{:x})", get_error()));
            }
            bind_api(0x30A0); // EGL_OPENGL_ES_API
            let ctx_attrs = [0x3098, 3, EGL_NONE];
            // a window config with samples if it makes a surface, else without
            for s in [samples, 0] {
                let attrs = [
                    0x3033, 0x0004, // SURFACE_TYPE: WINDOW
                    0x3040, 0x0040, // RENDERABLE_TYPE: OPENGL_ES3
                    0x3024, 8, 0x3023, 8, 0x3022, 8, 0x3021, 8, // RGBA
                    0x3025, 24, 0x3026, 8, // depth, stencil
                    0x3032, (s > 1) as i32, 0x3031, if s > 1 { s } else { 0 },
                    EGL_NONE,
                ];
                let mut configs = [std::ptr::null_mut::<c_void>(); 32];
                let mut n = 0;
                if choose(display, attrs.as_ptr(), configs.as_mut_ptr(), 32, &mut n) == 0 || n == 0 {
                    continue;
                }
                for &config in &configs[..n as usize] {
                    let surface = create_win(display, config, native_window, [EGL_NONE].as_ptr());
                    if surface.is_null() {
                        continue;
                    }
                    let ctx = create_ctx(display, config, std::ptr::null_mut(), ctx_attrs.as_ptr());
                    if ctx.is_null() || make_current(display, surface, surface, ctx) == 0 {
                        continue;
                    }
                    interval(display, 1);
                    let p = gl::sys::glGetString(0x1F01);
                    let renderer = if p.is_null() { String::new() } else { std::ffi::CStr::from_ptr(p as *const std::ffi::c_char).to_string_lossy().into_owned() };
                    let renderer = if s > 1 { format!("{}, MSAA {}", renderer, s) } else { renderer };
                    return Ok(WinGl { layer: native_window, display, surface, swap, renderer });
                }
            }
            Err(format!("EGL: no GL ES 3 window surface (0x{:x})", get_error()))
        }
    }

    /// The window's pixels changed (macOS: the layer's scale and drawable follow).
    fn resized(&self, _w: u32, _h: u32, _scale: f64) {
        #[cfg(target_os = "macos")]
        unsafe {
            mac::set_scale(self.layer, _scale);
            mac::set_drawable_size(self.layer, _w as f64, _h as f64);
        }
    }

    fn present(&self) {
        unsafe {
            (self.swap)(self.display, self.surface);
        }
    }
}

// ---- watching the files ----

fn scan(root: &Path, dir: &Path, out: &mut HashMap<PathBuf, SystemTime>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.filter_map(|e| e.ok()) {
        let name = e.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let p = e.path();
        let Ok(md) = e.metadata() else { continue };
        if md.is_dir() {
            scan(root, &p, out);
        } else if let Ok(t) = md.modified() {
            out.insert(p, t);
        }
    }
}

/// A thread that looks at the games folder 4 times a second and sends the
/// files that changed or appeared.
fn watch(root: PathBuf) -> mpsc::Receiver<Vec<PathBuf>> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut seen = HashMap::new();
        scan(&root, &root, &mut seen);
        loop {
            std::thread::sleep(Duration::from_millis(250));
            let mut now = HashMap::new();
            scan(&root, &root, &mut now);
            let changed: Vec<PathBuf> = now.iter().filter(|(p, t)| seen.get(*p) != Some(t)).map(|(p, _)| p.clone()).collect();
            seen = now;
            if !changed.is_empty() && tx.send(changed).is_err() {
                return;
            }
        }
    });
    rx
}

// ---- the window ----

struct App {
    o: RunOpts,
    e: Engine,
    font: Font,
    bad: HashMap<String, bool>,
    window: Option<Window>,
    gl: Option<WinGl>,
    renderer: rg_gl::Renderer,
    files: mpsc::Receiver<Vec<PathBuf>>,
    root: PathBuf,
    last: Instant,
    mods: ModifiersState,
    mouse: PhysicalPosition<f64>,
    down: bool,
    frames: (Instant, u32, f64),
    status: i32,
    /// the error last shown (a broken game fails every frame: said once)
    said: String,
}

impl App {
    fn say_error(&mut self, err: &str) {
        if err != self.said {
            self.said = err.to_string();
            eprintln!("{}", crate::explain_error(&self.o.games, &self.o.game, err));
        }
    }

    fn print_log(&mut self) {
        for l in self.e.log.drain(..) {
            // the engine's timing lines (every half second): --fps shows them
            if l.starts_with("perf ") && !self.o.fps {
                continue;
            }
            println!("  log: {}", l);
        }
    }

    fn start(&mut self) {
        let id = self.o.game.clone();
        if let Err(err) = self.e.start(&id) {
            self.print_log();
            self.say_error(&err);
        } else {
            self.print_log();
        }
    }

    /// The window's size in dp (its logical size over --zoom).
    /// The engine and the GL surface to the window's size now.
    fn sync_size(&mut self) {
        let (dw, dh, _) = self.dp_size();
        self.e.resize(dw, dh);
        let w = self.window.as_ref().unwrap();
        let p = w.inner_size();
        if let Some(g) = &self.gl {
            g.resized(p.width, p.height, w.scale_factor());
        }
    }

    fn dp_size(&self) -> (f64, f64, f64) {
        let w = self.window.as_ref().unwrap();
        let s = w.scale_factor() * self.o.zoom;
        let p = w.inner_size();
        (p.width as f64 / s, p.height as f64 / s, s)
    }

    fn files_changed(&mut self, changed: Vec<PathBuf>) {
        let mut paths = Vec::new();
        for p in changed {
            let Ok(rel) = p.strip_prefix(&self.root) else { continue };
            let Ok(data) = std::fs::read(&p) else { continue };
            let vpath = format!("/games/{}", rel.to_string_lossy().replace('\\', "/"));
            self.e.vfs.add(&vpath, data);
            self.renderer.forget(&vpath);
            self.bad.remove(&vpath);
            paths.push(vpath);
        }
        if paths.is_empty() {
            return;
        }
        let failed_before = self.e.game.is_none() || !self.e.error.is_empty();
        let what = self.e.dev_changed(&paths);
        // a game that did not start (a typo): try again with the new files
        if what == 0 && failed_before {
            self.start();
        }
        self.print_log();
        let names = paths.iter().map(|p| p.rsplit('/').next().unwrap_or(p)).collect::<Vec<_>>().join(", ");
        if !self.e.error.is_empty() {
            let err = self.e.error.clone();
            println!("rg run: {}: error", names);
            self.say_error(&err);
            return;
        }
        self.said.clear();
        let said = match what {
            2 => "game started again",
            1 => "restyled",
            _ => "files put",
        };
        println!("rg run: {}: {}", names, said);
    }

    fn frame(&mut self) {
        while let Ok(changed) = self.files.try_recv() {
            self.files_changed(changed);
        }
        let now = Instant::now();
        let dt = (now - self.last).as_secs_f64() * 1000.0;
        self.last = now;
        let t0 = Instant::now();
        if let Err(err) = self.e.frame(dt.clamp(1.0, 50.0)) {
            self.print_log();
            self.say_error(&err);
        }
        let engine_ms = t0.elapsed().as_secs_f64() * 1000.0;
        for c in self.e.take_host_commands() {
            if c.kind == "title" {
                if let Some(w) = &self.window {
                    w.set_title(&format!("rg · {}", c.name));
                }
            }
        }
        self.print_log();
        let (_, _, s) = self.dp_size();
        let p = self.window.as_ref().unwrap().inner_size();
        let e = &self.e;
        let v = rg_gl::View { scale: e.scale as f32, x: e.off_x as f32, y: e.off_y as f32, w: e.ui.width as f32, h: e.ui.height as f32, density: s as f32, width: p.width as i32, height: p.height as i32 };
        self.renderer.meshes.set(&e.scene.mtris, &e.scene.mbatches, &e.scene.menv);
        self.renderer.meshes.set_gpu(&e.scene.mgpu);
        self.renderer.meshes.set_gdraws(&e.scene.gdraws, &e.scene.genv);
        self.renderer.blur.set(&e.scene.btris, &e.scene.blurs);
        self.renderer.clouds.set(&e.scene.cloudv);
        let mut host = ShotHost { files: &e.vfs, font: &self.font, bad: &mut self.bad };
        self.renderer.render(&mut host, &e.draw.nums, &e.draw.strings, &e.scene.tris, &e.scene.ptris, &e.scene.plights, &v, [0.0, 0.0, 0.0, 1.0]);
        if let Some(g) = &self.gl {
            g.present();
        }
        // at most 120 frames a second when the swap does not wait for the screen
        let spent = now.elapsed();
        if spent < Duration::from_micros(8300) {
            std::thread::sleep(Duration::from_micros(8300) - spent);
        }
        if self.o.fps {
            self.frames.1 += 1;
            self.frames.2 += engine_ms;
            let span = self.frames.0.elapsed().as_secs_f64();
            if span >= 2.0 {
                println!("rg run: {:.0} fps, engine {:.2} ms a frame", self.frames.1 as f64 / span, self.frames.2 / self.frames.1 as f64);
                self.frames = (Instant::now(), 0, 0.0);
            }
        }
    }

    fn pointer(&mut self, kind: i32, id: i64, pos: PhysicalPosition<f64>) {
        let s = self.window.as_ref().unwrap().scale_factor() * self.o.zoom;
        self.e.pointer(kind, id, pos.x / s, pos.y / s);
    }
}

/// The web's KeyboardEvent.key names the games read.
fn key_name(k: &Key) -> Option<String> {
    match k {
        Key::Character(c) => Some(c.to_string()),
        Key::Named(NamedKey::Space) => Some(" ".into()),
        Key::Named(n) => Some(format!("{:?}", n)),
        _ => None,
    }
}

impl ApplicationHandler for App {
    fn resumed(&mut self, el: &ActiveEventLoop) {
        if self.window.is_some() {
            return;
        }
        // the game's own size (as rg shot), else a phone's
        let (w, h) = self.o.size.unwrap_or_else(|| match &self.e.game {
            Some(g) if g.width > 0.0 && g.height > 0.0 => (g.width, g.height),
            Some(g) if g.width > 0.0 => (g.width, (g.width * 16.0 / 9.0).round()),
            _ => (360.0, 640.0),
        });
        let title = match &self.e.game {
            Some(g) if !g.name.is_empty() => format!("rg · {}", g.name),
            _ => "rg".to_string(),
        };
        let attrs = Window::default_attributes().with_title(title).with_inner_size(LogicalSize::new(w * self.o.zoom, h * self.o.zoom));
        let window = match el.create_window(attrs) {
            Ok(w) => w,
            Err(err) => {
                eprintln!("rg run: no window: {}", err);
                self.status = 1;
                el.exit();
                return;
            }
        };
        self.window = Some(window);
        match WinGl::new(self.window.as_ref().unwrap(), self.o.samples) {
            Ok(g) => {
                println!("rg run: GL {}", g.renderer);
                self.gl = Some(g);
            }
            Err(err) => {
                eprintln!("rg run: {}", err);
                eprintln!("  Linux: apt install libegl1 libgles2 libegl-mesa0 libgl1-mesa-dri;  macOS: an app with ANGLE (VS Code, Cursor, the Android emulator; Chrome before v157), or RG_GLES_DIR=<folder with libEGL.dylib + libGLESv2.dylib>");
                self.status = 1;
                el.exit();
                return;
            }
        }
        self.sync_size();
        self.last = Instant::now();
        self.window.as_ref().unwrap().request_redraw();
    }

    fn window_event(&mut self, el: &ActiveEventLoop, _id: WindowId, ev: WindowEvent) {
        match ev {
            WindowEvent::CloseRequested => el.exit(),
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                if self.window.is_some() {
                    self.sync_size();
                }
            }
            WindowEvent::RedrawRequested => {
                if self.gl.is_some() {
                    self.frame();
                }
                if let Some(w) = &self.window {
                    w.request_redraw();
                }
            }
            WindowEvent::ModifiersChanged(m) => self.mods = m.state(),
            WindowEvent::CursorMoved { position, .. } => {
                self.mouse = position;
                if self.down {
                    self.pointer(1, 1, position);
                }
            }
            WindowEvent::MouseInput { state, button: MouseButton::Left, .. } => {
                let down = state == ElementState::Pressed;
                if down != self.down {
                    self.down = down;
                    self.pointer(if down { 0 } else { 2 }, 1, self.mouse);
                }
            }
            WindowEvent::Touch(t) => {
                let kind = match t.phase {
                    TouchPhase::Started => 0,
                    TouchPhase::Moved => 1,
                    _ => 2,
                };
                self.pointer(kind, 100 + t.id as i64, t.location);
            }
            WindowEvent::KeyboardInput { event, .. } => {
                let down = event.state == ElementState::Pressed;
                let cmd = self.mods.control_key() || self.mods.super_key();
                if cmd && down && matches!(&event.logical_key, Key::Character(c) if c.eq_ignore_ascii_case("r")) {
                    let _ = self.e.reload();
                    self.print_log();
                    println!("rg run: game started again");
                    return;
                }
                if cmd && down && matches!(&event.logical_key, Key::Character(c) if c.eq_ignore_ascii_case("q") || c.eq_ignore_ascii_case("w")) {
                    el.exit();
                    return;
                }
                if event.repeat && down {
                    return;
                }
                if let Some(k) = key_name(&event.logical_key) {
                    self.e.key(down, &k);
                }
            }
            _ => {}
        }
    }

    fn about_to_wait(&mut self, _el: &ActiveEventLoop) {
        if let Some(w) = &self.window {
            w.request_redraw();
        }
    }
}

pub fn run(o: RunOpts, mut e: Engine) -> i32 {
    if !o.saves.is_empty() && !o.game.is_empty() {
        let body: Vec<String> = o.saves.iter().map(|(k, v)| format!("{:?}:{}", k, v)).collect();
        e.vfs.write_text(&format!("/save/{}.json", o.game), &format!("{{{}}}", body.join(",")));
    }
    e.gl3d = true;
    e.gl_all = true;
    let root = PathBuf::from(&o.games);
    let root = root.canonicalize().unwrap_or(root);
    // scripts/dev.sh alongside: the same saves to a phone or a Quest on adb
    let mut device = None;
    if o.device {
        if Path::new("scripts/dev.sh").exists() {
            let mut c = std::process::Command::new("bash");
            c.arg("scripts/dev.sh");
            if !o.game.is_empty() {
                c.arg(root.join(&o.game)).arg("--game").arg(&o.game);
            } else {
                c.arg(&root);
            }
            match c.spawn() {
                Ok(child) => device = Some(child),
                Err(err) => eprintln!("rg run: scripts/dev.sh did not start: {}", err),
            }
        } else {
            eprintln!("rg run: --device needs scripts/dev.sh (run rg in the RangerGames folder)");
        }
    }
    let font = Font::new();
    if font.regular.is_none() {
        eprintln!("rg run: no font found (set RG_FONT=<a .ttf>): text left out");
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    let event_loop = {
        use winit::platform::x11::EventLoopBuilderExtX11;
        EventLoop::builder().with_x11().build()
    };
    #[cfg(not(all(unix, not(target_os = "macos"))))]
    let event_loop = EventLoop::new();
    let event_loop = match event_loop {
        Ok(l) => l,
        Err(err) => {
            eprintln!("rg run: no window system: {} (in the cloud: xvfb-run rg run …, or rg shot)", err);
            return 1;
        }
    };
    event_loop.set_control_flow(ControlFlow::Poll);
    let files = watch(root.clone());
    let mut app = App {
        o,
        e,
        font,
        bad: HashMap::new(),
        window: None,
        gl: None,
        renderer: rg_gl::Renderer::new(),
        files,
        root,
        last: Instant::now(),
        mods: ModifiersState::empty(),
        mouse: PhysicalPosition::new(0.0, 0.0),
        down: false,
        frames: (Instant::now(), 0, 0.0),
        status: 0,
        said: String::new(),
    };
    app.start();
    if let Err(err) = event_loop.run_app(&mut app) {
        eprintln!("rg run: {}", err);
        app.status = 1;
    }
    if let Some(mut c) = device {
        let _ = c.kill();
    }
    app.status
}
