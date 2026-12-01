// SPDX-License-Identifier: AGPL-3.0-or-later
//! `rg shot`: a game run headless to a moment and that frame painted with the
//! engine's own GL renderer (crates/rg_gl: the shaders, clouds, blur, shadows
//! and meshes the phone, the Quest and the web's ?gl=1 draw) into a PNG.
//!
//! GL ES 3 comes from libEGL + libGLESv2 opened at run time: Mesa (llvmpipe,
//! software) in the cloud and on a Raspberry Pi, ANGLE (Metal, the real GPU)
//! on a Mac, from an installed Chrome. An offscreen pbuffer is the surface.
//!
//! Pictures (PNG, JPEG, WebP) are decoded here and text is written with a
//! system font (fontdue); globes with the engine's globe shader (globes.rs,
//! as the web paints them); liquid splats are left out.

use rg_engine::Engine;
use rg_gl::gl;
use std::collections::HashMap;
use std::ffi::c_void;

// ---- EGL ----

pub(crate) type EglDisplay = *mut c_void;
pub(crate) const EGL_NONE: i32 = 0x3038;

pub(crate) struct Egl {
    display: EglDisplay,
    pub vendor: String,
    pub renderer: String,
    pub samples: i32,
}

pub(crate) unsafe fn egl_fn<T>(name: &str) -> Result<T, String> {
    let p = gl::sys::egl_sym(name);
    if p.is_null() {
        return Err(format!("EGL function missing: {}", name));
    }
    Ok(std::mem::transmute_copy::<*const c_void, T>(&p))
}

impl Egl {
    /// A GL ES 3 context current on a `w` × `h` pbuffer (`samples` a pixel if it can).
    pub(crate) fn new(w: i32, h: i32, samples: i32) -> Result<Egl, String> {
        gl::sys::load()?;
        unsafe {
            let get_display: unsafe extern "C" fn(*mut c_void) -> EglDisplay = egl_fn("eglGetDisplay")?;
            let initialize: unsafe extern "C" fn(EglDisplay, *mut i32, *mut i32) -> u32 = egl_fn("eglInitialize")?;
            let choose: unsafe extern "C" fn(EglDisplay, *const i32, *mut *mut c_void, i32, *mut i32) -> u32 = egl_fn("eglChooseConfig")?;
            let bind_api: unsafe extern "C" fn(u32) -> u32 = egl_fn("eglBindAPI")?;
            let create_ctx: unsafe extern "C" fn(EglDisplay, *mut c_void, *mut c_void, *const i32) -> *mut c_void = egl_fn("eglCreateContext")?;
            let create_pb: unsafe extern "C" fn(EglDisplay, *mut c_void, *const i32) -> *mut c_void = egl_fn("eglCreatePbufferSurface")?;
            let make_current: unsafe extern "C" fn(EglDisplay, *mut c_void, *mut c_void, *mut c_void) -> u32 = egl_fn("eglMakeCurrent")?;
            let get_error: unsafe extern "C" fn() -> i32 = egl_fn("eglGetError")?;

            // the default display; Mesa without a window system: its surfaceless one
            let mut display = get_display(std::ptr::null_mut());
            let (mut major, mut minor) = (0, 0);
            if display.is_null() || initialize(display, &mut major, &mut minor) == 0 {
                let get_platform: Result<unsafe extern "C" fn(u32, *mut c_void, *const isize) -> EglDisplay, _> = egl_fn("eglGetPlatformDisplay");
                let Ok(get_platform) = get_platform else { return Err("EGL: no display".into()) };
                display = get_platform(0x31DD, std::ptr::null_mut(), [EGL_NONE as isize].as_ptr()); // EGL_PLATFORM_SURFACELESS_MESA
                if display.is_null() || initialize(display, &mut major, &mut minor) == 0 {
                    return Err(format!("EGL: eglInitialize failed (0x{:x})", get_error()));
                }
            }
            bind_api(0x30A0); // EGL_OPENGL_ES_API
            let mut config: *mut c_void = std::ptr::null_mut();
            let mut n = 0;
            let mut got_samples = 0;
            for s in [samples, 0] {
                let attrs = [
                    0x3033, 0x0001, // SURFACE_TYPE: PBUFFER
                    0x3040, 0x0040, // RENDERABLE_TYPE: OPENGL_ES3
                    0x3024, 8, 0x3023, 8, 0x3022, 8, 0x3021, 8, // RGBA
                    0x3025, 24, 0x3026, 8, // depth, stencil
                    0x3032, (s > 1) as i32, 0x3031, if s > 1 { s } else { 0 }, // sample buffers, samples
                    EGL_NONE,
                ];
                if choose(display, attrs.as_ptr(), &mut config, 1, &mut n) != 0 && n > 0 {
                    got_samples = if s > 1 { s } else { 0 };
                    break;
                }
            }
            if n == 0 {
                return Err(format!("EGL: no GL ES 3 pbuffer config (0x{:x})", get_error()));
            }
            let ctx = create_ctx(display, config, std::ptr::null_mut(), [0x3098, 3, EGL_NONE].as_ptr());
            if ctx.is_null() {
                return Err(format!("EGL: no GL ES 3 context (0x{:x})", get_error()));
            }
            let surf = create_pb(display, config, [0x3057, w, 0x3056, h, EGL_NONE].as_ptr());
            if surf.is_null() {
                return Err(format!("EGL: no {}x{} pbuffer (0x{:x})", w, h, get_error()));
            }
            if make_current(display, surf, surf, ctx) == 0 {
                return Err(format!("EGL: eglMakeCurrent failed (0x{:x})", get_error()));
            }
            let s = |name: u32| {
                let p = gl::sys::glGetString(name);
                if p.is_null() {
                    String::new()
                } else {
                    std::ffi::CStr::from_ptr(p as *const std::ffi::c_char).to_string_lossy().into_owned()
                }
            };
            Ok(Egl { display, vendor: s(0x1F00), renderer: s(0x1F01), samples: got_samples })
        }
    }
}

/// A multisampled framebuffer of our own that the renderer paints into
/// (Mesa's surfaceless pbuffers paint nothing with samples), resolved into a
/// plain one for reading.
pub(crate) struct Target {
    pub(crate) ms_fb: u32,
    rbs: [u32; 2],
    fb: u32,
    tex: u32,
}

impl Target {
    pub(crate) fn new(w: i32, h: i32, samples: i32) -> Option<Target> {
        if samples <= 1 {
            return None;
        }
        unsafe {
            let ms_fb = gl::create_framebuffer();
            gl::bind_framebuffer(ms_fb);
            let mut rbs = [0u32; 2];
            gl::sys::glGenRenderbuffers(2, rbs.as_mut_ptr());
            gl::sys::glBindRenderbuffer(gl::RENDERBUFFER, rbs[0]);
            gl::sys::glRenderbufferStorageMultisample(gl::RENDERBUFFER, samples, gl::RGBA8, w, h);
            gl::sys::glFramebufferRenderbuffer(gl::FRAMEBUFFER, gl::COLOR_ATTACHMENT0, gl::RENDERBUFFER, rbs[0]);
            gl::sys::glBindRenderbuffer(gl::RENDERBUFFER, rbs[1]);
            gl::sys::glRenderbufferStorageMultisample(gl::RENDERBUFFER, samples, gl::DEPTH24_STENCIL8, w, h);
            gl::sys::glFramebufferRenderbuffer(gl::FRAMEBUFFER, gl::DEPTH_STENCIL_ATTACHMENT, gl::RENDERBUFFER, rbs[1]);
            let ok = gl::framebuffer_ok();
            let fb = gl::create_framebuffer();
            gl::bind_framebuffer(fb);
            let tex = gl::create_texture();
            gl::bind_texture(gl::TEXTURE_2D, tex);
            gl::tex_image(w, h, None);
            gl::framebuffer_texture(tex);
            let ok = ok && gl::framebuffer_ok();
            gl::bind_framebuffer(0);
            if !ok {
                return None;
            }
            Some(Target { ms_fb, rbs, fb, tex })
        }
    }
}

/// The frame's pixels (RGBA, rows from the bottom).
pub(crate) fn read_frame(t: &Option<Target>, w: i32, h: i32) -> Vec<u8> {
    match t {
        None => {
            gl::bind_framebuffer(0);
            gl::read_pixels(w, h)
        }
        Some(t) => unsafe {
            gl::sys::glBindFramebuffer(0x8CA8, t.ms_fb); // READ_FRAMEBUFFER
            gl::sys::glBindFramebuffer(0x8CA9, t.fb); // DRAW_FRAMEBUFFER
            gl::sys::glBlitFramebuffer(0, 0, w, h, 0, 0, w, h, gl::COLOR_BUFFER_BIT, 0x2600);
            gl::bind_framebuffer(t.fb);
            let px = gl::read_pixels(w, h);
            gl::bind_framebuffer(0);
            px
        },
    }
}

fn mv_frame(q: &rg_engine::XrEyeFrame) -> rg_gl::MvEyeFrame<'_> {
    rg_gl::MvEyeFrame { units: q.units, tris: &q.tris, panel: q.panel.as_deref(), over: &q.over, gdraws: &q.gdraws, genv: &q.genv, env: &q.menv, cam: q.cam }
}

/// Two layers of a texture array drawn in one multiview pass (OVR_multiview2,
/// one sample a pixel), as the Quest app's swapchain, and a framebuffer of
/// each layer for reading it back.
struct MvTarget {
    fbo: u32,
    layers: [u32; 2],
    color: u32,
    depth: u32,
}

impl MvTarget {
    fn new(w: i32, h: i32) -> Option<MvTarget> {
        let color = gl::create_texture_array(w, h, 2, gl::RGBA8);
        let depth = gl::create_texture_array(w, h, 2, gl::DEPTH24_STENCIL8);
        let attach = |base: i32, n: i32| -> (u32, bool) {
            let f = gl::create_framebuffer();
            gl::bind_framebuffer(f);
            let a = gl::framebuffer_multiview(gl::COLOR_ATTACHMENT0, color, 0, base, n);
            let b = gl::framebuffer_multiview(gl::DEPTH_STENCIL_ATTACHMENT, depth, 0, base, n);
            (f, a && b && gl::framebuffer_ok())
        };
        let (fbo, a) = attach(0, 2);
        let (l0, b) = attach(0, 1);
        let (l1, c) = attach(1, 1);
        gl::bind_framebuffer(0);
        let t = MvTarget { fbo, layers: [l0, l1], color, depth };
        if a && b && c { Some(t) } else { None }
    }
}

impl Drop for MvTarget {
    fn drop(&mut self) {
        for f in [self.fbo, self.layers[0], self.layers[1]] {
            gl::delete_framebuffer(f);
        }
        gl::delete_texture(self.color);
        gl::delete_texture(self.depth);
    }
}

impl Drop for Target {
    fn drop(&mut self) {
        gl::delete_framebuffer(self.ms_fb);
        gl::delete_framebuffer(self.fb);
        gl::delete_texture(self.tex);
        unsafe { gl::sys::glDeleteRenderbuffers(2, self.rbs.as_ptr()) };
    }
}

impl Drop for Egl {
    fn drop(&mut self) {
        unsafe {
            if let Ok(term) = egl_fn::<unsafe extern "C" fn(EglDisplay) -> u32>("eglTerminate") {
                term(self.display);
            }
        }
    }
}

// ---- the renderer's host: pictures and text ----

/// The fonts text is written with: a regular and a bold one, then
/// fallbacks for symbols (✕ ★ ♥ …), then a colour emoji font (its PNG glyphs:
/// Noto Color Emoji's CBDT, Apple Color Emoji's sbix).
pub(crate) struct Font {
    pub regular: Option<fontdue::Font>,
    pub bold: Option<fontdue::Font>,
    fallback: Vec<fontdue::Font>,
    emoji: Option<Vec<u8>>,
}

fn load_font(env: &str, paths: &[&str]) -> Option<fontdue::Font> {
    let mut all: Vec<String> = Vec::new();
    if let Ok(p) = std::env::var(env) {
        all.push(p);
    }
    all.extend(paths.iter().map(|s| s.to_string()));
    for p in all {
        if let Ok(b) = std::fs::read(&p) {
            if let Ok(f) = fontdue::Font::from_bytes(b, fontdue::FontSettings::default()) {
                return Some(f);
            }
        }
    }
    None
}

/// One character's glyph: from a fontdue font (`None`: the run's own), or an emoji's picture.
enum Glyph<'f> {
    Mono(&'f fontdue::Font, char),
    Emoji(ttf_parser::GlyphId),
    Skip,
}

impl Font {
    pub fn new() -> Font {
        let regular = load_font(
            "RG_FONT",
            &[
                "/System/Library/Fonts/Supplemental/Arial.ttf",
                "/Library/Fonts/Arial.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
                "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
                "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
                "/usr/share/fonts/TTF/DejaVuSans.ttf",
            ],
        );
        let bold = load_font(
            "RG_FONT_BOLD",
            &[
                "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
                "/Library/Fonts/Arial Bold.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
                "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
                "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
            ],
        );
        let fallback = [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/freefont/FreeSerif.ttf",
            "/System/Library/Fonts/Apple Symbols.ttf",
            "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
            "/Library/Fonts/Arial Unicode.ttf",
        ]
        .iter()
        .filter_map(|p| load_font("RG_FONT_FALLBACK", &[p]))
        .collect();
        let emoji = [
            std::env::var("RG_FONT_EMOJI").unwrap_or_default(),
            "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf".into(),
            "/System/Library/Fonts/Apple Color Emoji.ttc".into(),
        ]
        .iter()
        .filter(|p| !p.is_empty())
        .find_map(|p| std::fs::read(p).ok().filter(|b| ttf_parser::Face::parse(b, 0).is_ok()));
        Font { regular, bold, fallback, emoji }
    }
    fn pick(&self, weight: &str) -> Option<&fontdue::Font> {
        let bold = matches!(weight, "bold" | "bolder" | "600" | "700" | "800" | "900");
        if bold {
            self.bold.as_ref().or(self.regular.as_ref())
        } else {
            self.regular.as_ref().or(self.bold.as_ref())
        }
    }
    fn emoji_face(&self) -> Option<ttf_parser::Face<'_>> {
        ttf_parser::Face::parse(self.emoji.as_ref()?, 0).ok()
    }
    /// Each character's glyph: the run's font, else an emoji, else a fallback font.
    fn glyphs<'f>(&'f self, main: &'f fontdue::Font, text: &str, emoji: &Option<ttf_parser::Face>) -> Vec<Glyph<'f>> {
        text.chars()
            .map(|ch| {
                // joiners and variation selectors: part of an emoji sequence, not drawn
                if matches!(ch as u32, 0x200D | 0xFE0E | 0xFE0F | 0x1F3FB..=0x1F3FF) {
                    return Glyph::Skip;
                }
                // a flag's regional indicators: their letters (pairs are not shaped into flags)
                if (0x1F1E6..=0x1F1FF).contains(&(ch as u32)) {
                    let letter = char::from_u32('A' as u32 + ch as u32 - 0x1F1E6).unwrap_or('?');
                    return Glyph::Mono(main, letter);
                }
                let wide = ch as u32 >= 0x1F000 || matches!(ch as u32, 0x2600..=0x27BF | 0x2B00..=0x2BFF);
                if main.lookup_glyph_index(ch) != 0 && !(wide && ch as u32 >= 0x1F000) {
                    return Glyph::Mono(main, ch);
                }
                if let Some(f) = emoji {
                    if let Some(g) = f.glyph_index(ch) {
                        return Glyph::Emoji(g);
                    }
                }
                if main.lookup_glyph_index(ch) != 0 {
                    return Glyph::Mono(main, ch);
                }
                for f in self.fallback.iter() {
                    if f.lookup_glyph_index(ch) != 0 {
                        return Glyph::Mono(f, ch);
                    }
                }
                Glyph::Mono(main, ch)
            })
            .collect()
    }
}

/// An emoji's advance at `size` px.
fn emoji_advance(face: &ttf_parser::Face, g: ttf_parser::GlyphId, size: f32) -> f32 {
    let upem = face.units_per_em() as f32;
    face.glyph_hor_advance(g).map(|a| a as f32 / upem * size).unwrap_or(size * 1.2)
}

pub(crate) struct ShotHost<'a> {
    pub files: &'a rg_core::vfs::Vfs,
    pub font: &'a Font,
    /// pictures that did not decode (said once)
    pub bad: &'a mut HashMap<String, bool>,
}

fn premultiply(px: &mut [u8]) {
    for p in px.chunks_exact_mut(4) {
        let a = p[3] as u32;
        if a < 255 {
            p[0] = ((p[0] as u32 * a + 127) / 255) as u8;
            p[1] = ((p[1] as u32 * a + 127) / 255) as u8;
            p[2] = ((p[2] as u32 * a + 127) / 255) as u8;
        }
    }
}

/// RGBA, rows from the top.
pub fn decode_image(b: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    if b.starts_with(&[0x89, b'P', b'N', b'G']) {
        let mut d = png::Decoder::new(std::io::Cursor::new(b));
        d.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16 | png::Transformations::ALPHA);
        let mut r = d.read_info().ok()?;
        let mut buf = vec![0; r.output_buffer_size()];
        let info = r.next_frame(&mut buf).ok()?;
        buf.truncate(info.buffer_size());
        let (w, h) = (info.width, info.height);
        let px = match info.color_type {
            png::ColorType::Rgba => buf,
            png::ColorType::GrayscaleAlpha => buf.chunks_exact(2).flat_map(|c| [c[0], c[0], c[0], c[1]]).collect(),
            png::ColorType::Rgb => buf.chunks_exact(3).flat_map(|c| [c[0], c[1], c[2], 255]).collect(),
            png::ColorType::Grayscale => buf.iter().flat_map(|&g| [g, g, g, 255]).collect(),
            _ => return None,
        };
        Some((w, h, px))
    } else if b.starts_with(&[0xff, 0xd8]) {
        let mut d = jpeg_decoder::Decoder::new(std::io::Cursor::new(b));
        let px = d.decode().ok()?;
        let info = d.info()?;
        let (w, h) = (info.width as u32, info.height as u32);
        let px = match info.pixel_format {
            jpeg_decoder::PixelFormat::RGB24 => px.chunks_exact(3).flat_map(|c| [c[0], c[1], c[2], 255]).collect(),
            jpeg_decoder::PixelFormat::L8 => px.iter().flat_map(|&g| [g, g, g, 255]).collect(),
            _ => return None,
        };
        Some((w, h, px))
    } else if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        let mut d = image_webp::WebPDecoder::new(std::io::Cursor::new(b)).ok()?;
        let (w, h) = d.dimensions();
        let mut buf = vec![0; d.output_buffer_size()?];
        d.read_image(&mut buf).ok()?;
        let px = if d.has_alpha() { buf } else { buf.chunks_exact(3).flat_map(|c| [c[0], c[1], c[2], 255]).collect() };
        Some((w, h, px))
    } else {
        None
    }
}

impl rg_gl::Host for ShotHost<'_> {
    fn image(&mut self, path: &str) -> rg_gl::Img {
        let p = path.split('?').next().unwrap_or(path);
        let bytes = if self.files.exists(p) { self.files.read(p) } else { std::fs::read(p).unwrap_or_default() };
        match decode_image(&bytes) {
            Some((w, h, mut px)) => {
                premultiply(&mut px);
                gl::tex_image(w as i32, h as i32, Some(&px));
                rg_gl::Img::Ready(w, h)
            }
            None => {
                if self.bad.insert(p.to_string(), true).is_none() {
                    eprintln!("rg shot: picture {} not read (PNG, JPEG and WebP are)", p);
                }
                rg_gl::Img::Failed
            }
        }
    }
    fn text_measure(&mut self, run: &rg_gl::TextRun) -> Option<(f32, f32, f32)> {
        let f = self.font.pick(run.weight)?;
        let lm = f.horizontal_line_metrics(run.size)?;
        let emoji = self.font.emoji_face();
        let mut w = 0.0;
        for g in self.font.glyphs(f, run.text, &emoji) {
            w += match g {
                Glyph::Mono(font, ch) => font.metrics(ch, run.size).advance_width + run.spacing,
                Glyph::Emoji(id) => emoji_advance(emoji.as_ref().unwrap(), id, run.size) + run.spacing,
                Glyph::Skip => 0.0,
            };
        }
        Some((w, -lm.ascent, -lm.descent))
    }
    fn text_draw(&mut self, run: &rg_gl::TextRun, x: i32, y: i32, w: i32, h: i32) -> bool {
        let Some(f) = self.font.pick(run.weight) else { return false };
        let Some(lm) = f.horizontal_line_metrics(run.size) else { return false };
        let (w, h) = (w.max(1), h.max(1));
        let mut px = vec![0u8; (w * h * 4) as usize];
        let base = run.pad as f32 + lm.ascent;
        let mut pen = run.pad as f32;
        // italic: a slant of the bitmap's rows
        let slant = if run.italic { 0.2 } else { 0.0 };
        let emoji = self.font.emoji_face();
        // a premultiplied pixel over what is there
        let mut put = |px: &mut Vec<u8>, x: i32, y: i32, c: [u32; 4]| {
            if x < 0 || y < 0 || x >= w || y >= h || c[3] == 0 {
                return;
            }
            let o = ((y * w + x) * 4) as usize;
            for k in 0..4 {
                px[o + k] = (c[k] + px[o + k] as u32 * (255 - c[3]) / 255).min(255) as u8;
            }
        };
        for g in self.font.glyphs(f, run.text, &emoji) {
            match g {
                Glyph::Skip => {}
                Glyph::Mono(font, ch) => {
                    let (m, bmp) = font.rasterize(ch, run.size);
                    let gx = (pen + m.xmin as f32).round() as i32;
                    let gy = (base - m.height as f32 - m.ymin as f32).round() as i32;
                    for j in 0..m.height as i32 {
                        let shift = (slant * (m.height as i32 - j) as f32) as i32;
                        for i in 0..m.width as i32 {
                            let a = bmp[(j * m.width as i32 + i) as usize] as u32;
                            put(&mut px, gx + i + shift, gy + j, [run.rgb[0] as u32 * a / 255, run.rgb[1] as u32 * a / 255, run.rgb[2] as u32 * a / 255, a]);
                        }
                    }
                    pen += m.advance_width + run.spacing;
                }
                Glyph::Emoji(id) => {
                    let face = emoji.as_ref().unwrap();
                    let adv = emoji_advance(face, id, run.size);
                    let pic = face.glyph_raster_image(id, (run.size * 2.0) as u16).and_then(|r| decode_image(r.data));
                    if let Some((iw, ih, ipx)) = pic {
                        // the picture fills the line's height (ascent + descent), centred on the advance
                        let th = (lm.ascent - lm.descent).max(1.0);
                        let tw = th * iw as f32 / ih.max(1) as f32;
                        let ox = pen + (adv - tw) / 2.0;
                        let oy = base - lm.ascent;
                        for j in 0..th.ceil() as i32 {
                            for i in 0..tw.ceil() as i32 {
                                let sx = ((i as f32 + 0.5) / tw * iw as f32) as u32;
                                let sy = ((j as f32 + 0.5) / th * ih as f32) as u32;
                                if sx >= iw || sy >= ih {
                                    continue;
                                }
                                let o = ((sy * iw + sx) * 4) as usize;
                                let a = ipx[o + 3] as u32;
                                put(&mut px, (ox + i as f32) as i32, (oy + j as f32) as i32, [ipx[o] as u32 * a / 255, ipx[o + 1] as u32 * a / 255, ipx[o + 2] as u32 * a / 255, a]);
                            }
                        }
                    }
                    pen += adv + run.spacing;
                }
            }
        }
        gl::tex_sub_image(x, y, w, h, &px);
        true
    }
    fn globes(&mut self, nums: &[f32], strings: &[String], from: usize, to: usize, px: f32) -> Option<rg_gl::Globes> {
        let files = self.files;
        let decode = |path: &str| -> Option<(u32, u32, Vec<u8>)> {
            let p = path.split('?').next().unwrap_or(path);
            let bytes = if files.exists(p) { files.read(p) } else { std::fs::read(p).unwrap_or_default() };
            decode_image(&bytes)
        };
        crate::globes::paint(nums, strings, from, to, px, &decode)
    }
}

// ---- PNG out ----

/// RGBA rows from the top into a PNG file.
pub fn write_png(path: &str, w: u32, h: u32, rgba: &[u8]) -> Result<(), String> {
    let f = std::fs::File::create(path).map_err(|e| format!("{}: {}", path, e))?;
    let mut enc = png::Encoder::new(std::io::BufWriter::new(f), w, h);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    let mut wr = enc.write_header().map_err(|e| e.to_string())?;
    wr.write_image_data(rgba).map_err(|e| e.to_string())
}

pub fn read_png(path: &str) -> Result<(u32, u32, Vec<u8>), String> {
    let b = std::fs::read(path).map_err(|e| format!("{}: {}", path, e))?;
    decode_image(&b).ok_or_else(|| format!("{}: not a picture", path))
}

// ---- the command ----

pub struct Opts {
    pub games: String,
    pub game: String,
    /// seconds of game time to take pictures at (fixed 60 fps steps)
    pub at: Vec<f64>,
    pub out: String,
    /// the screen in dp (the game's width × height when it has both)
    pub size: Option<(f64, f64)>,
    pub dpr: f64,
    pub taps: Vec<(f64, f64, f64)>,
    pub keys: Vec<(String, f64)>,
    pub saves: Vec<(String, String)>,
    pub sheet: bool,
    pub samples: i32,
    /// paint every frame (not only the pictures'), as a phone does: GPU state that builds up
    pub every_frame: bool,
    pub background: [f32; 3],
    /// frames to time the GL frame over at the last moment
    pub bench: usize,
    pub json: bool,
    /// a Quest's two eyes (simulated headset), painted as its app paints them, side by side
    pub vr: bool,
    /// print how each 3D mesh is drawn and why not on the GPU path ([R3D] lines)
    pub paths: bool,
    /// meshes face by face on the CPU (the web's ?gpumesh=0, the phone's debug.rg.gpumesh 0), to compare
    pub no_gpu_meshes: bool,
}

/// A Quest-like headset: each eye's field of view as OpenXR gives it
/// (tangents left, right, up, down; the eyes mirror each other) and the eyes 64 mm apart.
const VR_TAN: [f64; 4] = [1.0, 0.84, 0.95, 1.15];
const VR_IPD: f64 = 0.064;

fn vr_views() -> String {
    let h = VR_IPD / 2.0;
    let [l, r, u, d] = VR_TAN;
    format!(
        r#"{{"views":[{{"p":[{},1.6,0],"q":[0,0,0,1],"t":[{},{},{},{}]}},{{"p":[{},1.6,0],"q":[0,0,0,1],"t":[{},{},{},{}]}}],"head":{{"p":[0,1.6,0],"q":[0,0,0,1]}},"hands":[]}}"#,
        -h, l, r, u, d, h, r, l, u, d
    )
}

/// Both eyes painted as the Quest app paints them (rg_android xr_android.rs
/// `frame_multiview`): the decision for one multiview pass is made as there
/// (`Engine::xr_eye_multiview`), then each eye is painted on its own as
/// `eye_pass` does (the same picture; a GL without OVR_multiview2 has no other
/// way). Returns the two eyes side by side (rows from the top) and what the
/// Quest would do.
#[allow(clippy::too_many_arguments)]
fn paint_eyes(e: &mut Engine, renderer: &mut rg_gl::Renderer, target: &Option<Target>, ew: i32, eh: i32, font: &Font, bad: &mut HashMap<String, bool>, bg: [f32; 3]) -> (Vec<u8>, String) {
    let mv_gl = renderer.multiview_ok();
    let a = e.xr_eye_multiview(0);
    let c = e.xr_eye_multiview(1);
    let quest = if a.is_some() && c.is_some() {
        "one multiview pass".to_string()
    } else {
        format!("each eye on its own: {}", e.xr_mv_why)
    };
    let row = (ew * 4) as usize;
    let mut out = vec![0u8; row * 2 * eh as usize];
    let put = |out: &mut Vec<u8>, i: usize, px: &[u8]| {
        for y in 0..eh as usize {
            let src = &px[(eh as usize - 1 - y) * row..(eh as usize - y) * row];
            let d = y * row * 2 + i * row;
            out[d..d + row].copy_from_slice(src);
        }
    };
    // the Quest's one pass, as it paints it, when this GL has OVR_multiview2 (Mesa does)
    if let (Some(a), Some(c), true) = (a.as_ref(), c.as_ref(), mv_gl) {
        if let Some(mv) = MvTarget::new(ew, eh) {
            let mut host = ShotHost { files: &e.vfs, font, bad: &mut *bad };
            renderer.upload_gdraw_pictures(&mut host, &[&a.gdraws, &c.gdraws]);
            renderer.render_eyes_multiview(mv.fbo, [0, 0, ew, eh], &[mv_frame(a), mv_frame(c)], [bg[0], bg[1], bg[2], 1.0]);
            gl::finish();
            for i in 0..2 {
                gl::bind_framebuffer(mv.layers[i]);
                let px = gl::read_pixels(ew, eh);
                put(&mut out, i, &px);
            }
            gl::bind_framebuffer(0);
            for a in out.chunks_exact_mut(4) {
                a[3] = 255;
            }
            return (out, quest);
        }
    }
    let quest = if mv_gl || a.is_none() || c.is_none() { quest } else { format!("{} (this GL has no OVR_multiview2: eyes painted one by one here)", quest) };
    let fbo = target.as_ref().map(|t| t.ms_fb).unwrap_or(0);
    for i in 0..2 {
        if !e.xr_eye(i) {
            continue;
        }
        let (uw, uh) = e.xr_eye_size(i);
        let mut host = ShotHost { files: &e.vfs, font, bad: &mut *bad };
        renderer.meshes.set(&e.scene.mtris, &e.scene.mbatches, &e.scene.menv);
        renderer.meshes.set_gpu(&e.scene.mgpu);
        renderer.meshes.set_gdraws(&e.scene.gdraws, &e.scene.genv);
        renderer.upload_mesh_pictures(&mut host);
        if let Some(v) = e.xr_eye_view(ew) {
            crate::globes::set_view(v[3], v[4]);
        }
        let stream = e.xr_eye_view(ew).map(|v| rg_gl::EyeStream {
            host: &mut host,
            nums: &e.xr_draw.nums,
            strings: &e.xr_draw.strings,
            view: rg_gl::View { scale: v[0], x: v[1], y: v[2], w: v[3], h: v[4], density: 1.0, width: ew, height: eh },
        });
        renderer.blur.set(&e.scene.btris, &e.scene.blurs);
        renderer.clouds.set(&e.scene.cloudv);
        renderer.render_eye(fbo, [0, 0, ew, eh], (uw as f32, uh as f32), &e.scene.tris, e.xr_panel.as_deref(), &e.xr_over, [bg[0], bg[1], bg[2], 1.0], stream);
        gl::finish();
        let px = read_frame(target, ew, eh);
        put(&mut out, i, &px);
    }
    for a in out.chunks_exact_mut(4) {
        a[3] = 255;
    }
    (out, quest)
}

pub fn usage() -> &'static str {
    "rg shot <games dir> <game> [--at S[,S…]] [--out file.png] [--size WxH] [--dpr D]\n\
     \x20      [--tap x,y@S]… [--key K@S]… [--set key=json]… [--sheet] [--msaa N]\n\
     \x20      [--every-frame] [--bench N] [--bg #rrggbb] [--json] [--vr] [--paths] [--no-gpu-meshes]\n\
     \x20 runs the game headless at 60 fps steps to each moment S (seconds) and paints\n\
     \x20 that frame with the engine's GL renderer into a PNG; prints frame times\n\
     \x20 --vr: a simulated Quest; both eyes side by side, and whether the Quest paints\n\
     \x20      them in one multiview pass or why not\n\
     \x20 --paths: how each 3D mesh is drawn and why not on the GPU path ([R3D] lines)\n\
     \x20 --no-gpu-meshes: meshes face by face on the CPU (to compare with the GPU path)"
}

fn hex_color(s: &str) -> Option<[f32; 3]> {
    let s = s.trim_start_matches('#');
    if s.len() != 6 {
        return None;
    }
    let c = |i: usize| u8::from_str_radix(&s[i..i + 2], 16).ok().map(|v| v as f32 / 255.0);
    Some([c(0)?, c(2)?, c(4)?])
}

pub fn parse(args: &[String]) -> Result<Opts, String> {
    if args.len() < 2 {
        return Err(usage().into());
    }
    let mut o = Opts {
        games: args[0].clone(),
        game: args[1].clone(),
        at: vec![2.0],
        out: String::new(),
        size: None,
        dpr: 1.0,
        taps: vec![],
        keys: vec![],
        saves: vec![],
        sheet: false,
        samples: 4,
        every_frame: false,
        background: [0.0; 3],
        bench: 0,
        json: false,
        vr: false,
        paths: false,
        no_gpu_meshes: false,
    };
    let mut i = 2;
    let val = |i: usize| args.get(i + 1).cloned().ok_or_else(|| format!("{} needs a value", args[i]));
    while i < args.len() {
        match args[i].as_str() {
            "--at" => {
                o.at = val(i)?.split(',').map(|s| s.trim().parse::<f64>().map_err(|_| format!("--at: not seconds: {}", s))).collect::<Result<_, _>>()?;
                i += 2;
            }
            "--out" | "-o" => {
                o.out = val(i)?;
                i += 2;
            }
            "--size" => {
                let v = val(i)?;
                let (a, b) = v.split_once('x').ok_or("--size WxH")?;
                o.size = Some((a.parse().map_err(|_| "--size WxH")?, b.parse().map_err(|_| "--size WxH")?));
                i += 2;
            }
            "--dpr" => {
                o.dpr = val(i)?.parse().map_err(|_| "--dpr: a number")?;
                i += 2;
            }
            "--tap" => {
                let v = val(i)?;
                let (xy, t) = v.split_once('@').ok_or("--tap x,y@seconds")?;
                let (x, y) = xy.split_once(',').ok_or("--tap x,y@seconds")?;
                o.taps.push((x.parse().map_err(|_| "--tap x")?, y.parse().map_err(|_| "--tap y")?, t.parse().map_err(|_| "--tap seconds")?));
                i += 2;
            }
            "--key" => {
                let v = val(i)?;
                let (k, t) = v.rsplit_once('@').ok_or("--key K@seconds")?;
                o.keys.push((k.to_string(), t.parse().map_err(|_| "--key seconds")?));
                i += 2;
            }
            "--set" => {
                let v = val(i)?;
                let (k, j) = v.split_once('=').ok_or("--set key=json")?;
                // a bare word is a string
                let looks_json = matches!(j.chars().next(), Some('{' | '[' | '"' | '-' | '0'..='9')) || matches!(j, "true" | "false" | "null");
                let j = if looks_json { j.to_string() } else { format!("{:?}", j) };
                o.saves.push((k.to_string(), j));
                i += 2;
            }
            "--sheet" => {
                o.sheet = true;
                i += 1;
            }
            "--msaa" => {
                o.samples = val(i)?.parse().map_err(|_| "--msaa N")?;
                i += 2;
            }
            "--every-frame" => {
                o.every_frame = true;
                i += 1;
            }
            "--bench" => {
                o.bench = val(i)?.parse().map_err(|_| "--bench N")?;
                i += 2;
            }
            "--bg" => {
                o.background = hex_color(&val(i)?).ok_or("--bg #rrggbb")?;
                i += 2;
            }
            "--json" => {
                o.json = true;
                i += 1;
            }
            "--vr" => {
                o.vr = true;
                i += 1;
            }
            "--paths" => {
                o.paths = true;
                i += 1;
            }
            "--no-gpu-meshes" => {
                o.no_gpu_meshes = true;
                i += 1;
            }
            a => return Err(format!("rg shot: unknown option {}\n{}", a, usage())),
        }
    }
    if o.out.is_empty() {
        o.out = format!("{}.png", o.game);
    }
    o.at.sort_by(|a, b| a.partial_cmp(b).unwrap());
    Ok(o)
}

struct Stat {
    v: Vec<f64>,
}
impl Stat {
    fn avg(&self) -> f64 {
        if self.v.is_empty() { 0.0 } else { self.v.iter().sum::<f64>() / self.v.len() as f64 }
    }
    fn max(&self) -> f64 {
        self.v.iter().cloned().fold(0.0, f64::max)
    }
}

fn out_name(base: &str, t: f64, many: bool) -> String {
    if !many {
        return base.to_string();
    }
    let stem = base.strip_suffix(".png").unwrap_or(base);
    format!("{}-{:06.2}s.png", stem, t)
}

pub fn run(o: &Opts, mut e: Engine) -> i32 {
    // saved values the game reads with rg.load(key)
    if !o.saves.is_empty() {
        let body: Vec<String> = o.saves.iter().map(|(k, v)| format!("{:?}:{}", k, v)).collect();
        e.vfs.write_text(&format!("/save/{}.json", o.game), &format!("{{{}}}", body.join(",")));
    }
    e.gl3d = true;
    e.gl_all = true;
    e.diag_paths = o.paths || o.vr;
    e.gpu_meshes = !o.no_gpu_meshes;
    if o.vr {
        e.xr_input(r#"{"event":"caps","vr":true,"always":true}"#);
    }
    if let Err(err) = e.start(&o.game) {
        for l in e.log.drain(..) {
            eprintln!("  log: {}", l);
        }
        eprintln!("{}", crate::explain_error(&o.games, &o.game, &err));
        return 1;
    }
    // the screen: --size, else the game's own size, else a phone's
    let (sw, sh) = o.size.unwrap_or_else(|| {
        let g = e.game.as_ref().unwrap();
        if g.width > 0.0 && g.height > 0.0 {
            (g.width, g.height)
        } else if g.width > 0.0 {
            (g.width, (g.width * 16.0 / 9.0).round())
        } else {
            (360.0, 640.0)
        }
    });
    e.resize(sw, sh);
    // --vr: each eye 640 dp wide, as tall as its field of view
    let (ew, eh) = {
        let w = (640.0 * o.dpr).round();
        (w as i32, (w * (VR_TAN[2] + VR_TAN[3]) / (VR_TAN[0] + VR_TAN[1])).round() as i32)
    };
    let (pw, ph) = if o.vr { (ew * 2, eh) } else { ((sw * o.dpr).round() as i32, (sh * o.dpr).round() as i32) };
    let egl = match Egl::new(pw, ph, 0) {
        Ok(g) => g,
        Err(err) => {
            eprintln!("rg shot: {}", err);
            eprintln!("  Linux: apt install libegl1 libgles2 libegl-mesa0 libgl1-mesa-dri;  macOS: an app with ANGLE (VS Code, Cursor, the Android emulator; Chrome before v157), or RG_GLES_DIR=<folder with libEGL.dylib + libGLESv2.dylib>");
            return 1;
        }
    };
    let font = Font::new();
    if font.regular.is_none() {
        eprintln!("rg shot: no font found (set RG_FONT=<a .ttf>): text left out");
    }
    let mut renderer = rg_gl::Renderer::new();
    let target = if o.vr { Target::new(ew, eh, o.samples) } else { Target::new(pw, ph, o.samples) };
    let samples = if target.is_some() { o.samples } else { 0 };
    if let Some(t) = &target {
        renderer.fbo = t.ms_fb;
    }
    let mut bad = HashMap::new();
    let dt = 1000.0 / 60.0;
    let to_frame = |s: f64| (s * 60.0).round().max(1.0) as usize;
    let last = to_frame(*o.at.last().unwrap());
    let shots: Vec<usize> = o.at.iter().map(|s| to_frame(*s)).collect();
    let many = o.at.len() > 1;
    let mut engine_ms = Stat { v: vec![] };
    let mut gl_ms = Stat { v: vec![] };
    let mut gpu_ms = Stat { v: vec![] };
    let mut status = 0;
    let mut pics: Vec<(f64, String, Vec<u8>)> = Vec::new();
    let paint = |e: &Engine, renderer: &mut rg_gl::Renderer, bad: &mut HashMap<String, bool>| -> (f64, f64) {
        let v = rg_gl::View { scale: e.scale as f32, x: e.off_x as f32, y: e.off_y as f32, w: e.ui.width as f32, h: e.ui.height as f32, density: o.dpr as f32, width: pw, height: ph };
        let t0 = std::time::Instant::now();
        renderer.meshes.set(&e.scene.mtris, &e.scene.mbatches, &e.scene.menv);
        renderer.meshes.set_gpu(&e.scene.mgpu);
        renderer.meshes.set_gdraws(&e.scene.gdraws, &e.scene.genv);
        renderer.blur.set(&e.scene.btris, &e.scene.blurs);
        renderer.clouds.set(&e.scene.cloudv);
        crate::globes::set_view(e.ui.width as f32, e.ui.height as f32);
        let mut host = ShotHost { files: &e.vfs, font: &font, bad };
        let bg = o.background;
        renderer.render(&mut host, &e.draw.nums, &e.draw.strings, &e.scene.tris, &e.scene.ptris, &e.scene.plights, &v, [bg[0], bg[1], bg[2], 1.0]);
        let cpu = t0.elapsed().as_secs_f64() * 1000.0;
        gl::finish();
        (cpu, t0.elapsed().as_secs_f64() * 1000.0)
    };
    let t_run = std::time::Instant::now();
    let mut ran = 0;
    for f in 1..=last {
        let now = f as f64 / 60.0;
        for (x, y, at) in o.taps.iter() {
            if to_frame(*at) == f {
                let (sx, sy) = (x * e.scale + e.off_x, y * e.scale + e.off_y);
                e.pointer(0, 1, sx, sy);
                e.pointer(2, 1, sx, sy);
            }
        }
        for (k, at) in o.keys.iter() {
            if to_frame(*at) == f {
                e.key(true, k);
            }
            if to_frame(*at) + 6 == f {
                e.key(false, k);
            }
        }
        if o.vr {
            e.xr_input(&vr_views());
        }
        let t0 = std::time::Instant::now();
        if let Err(err) = e.frame(dt) {
            for l in e.log.drain(..) {
                eprintln!("  log: {}", l);
            }
            eprintln!("frame {} ({:.2} s): {}", f, now, crate::explain_error(&o.games, &o.game, &err));
            status = 1;
            break;
        }
        engine_ms.v.push(t0.elapsed().as_secs_f64() * 1000.0);
        ran = f;
        // a game without game.json "xr" goes into VR as if its VR button were pressed
        if o.vr && f == 1 && !e.xr.immersive() {
            let _ = e.eval("rg.xr.enter('vr', { panel: false })");
        }
        e.take_host_commands();
        for l in e.log.drain(..) {
            println!("  log {:.2}s: {}", now, l);
        }
        let shoot = shots.contains(&f);
        // the two frames before a picture are painted too: pictures uploaded, GPU buffers warm
        let warm = shots.iter().any(|s| f + 2 >= *s && f < *s);
        if o.vr && (o.every_frame || shoot || warm) {
            let t0 = std::time::Instant::now();
            let (px, quest) = paint_eyes(&mut e, &mut renderer, &target, ew, eh, &font, &mut bad, o.background);
            for l in e.log.drain(..) {
                println!("  log {:.2}s: {}", now, l);
            }
            if shoot {
                gl_ms.v.push(t0.elapsed().as_secs_f64() * 1000.0);
                println!("  {:.2}s Quest: {}", now, quest);
                let name = out_name(&o.out, now, many);
                if !o.sheet || !many {
                    if let Err(err) = write_png(&name, pw as u32, ph as u32, &px) {
                        eprintln!("{}", err);
                        status = 1;
                    }
                }
                pics.push((now, name, px));
            }
            continue;
        }
        if o.every_frame || shoot || warm {
            let (c, g) = paint(&e, &mut renderer, &mut bad);
            if shoot || o.every_frame {
                gl_ms.v.push(c);
                gpu_ms.v.push(g);
            }
        }
        if shoot && o.paths {
            for l in e.render_report(None).lines() {
                println!("  {:.2}s {}", now, l);
            }
        }
        if shoot {
            let mut px = read_frame(&target, pw, ph);
            // GL's rows are from the bottom
            let row = (pw * 4) as usize;
            let mut flipped = vec![0u8; px.len()];
            for y in 0..ph as usize {
                flipped[y * row..(y + 1) * row].copy_from_slice(&px[(ph as usize - 1 - y) * row..(ph as usize - y) * row]);
            }
            px = flipped;
            for a in px.chunks_exact_mut(4) {
                a[3] = 255;
            }
            let name = out_name(&o.out, now, many);
            if !o.sheet || !many {
                if let Err(err) = write_png(&name, pw as u32, ph as u32, &px) {
                    eprintln!("{}", err);
                    status = 1;
                }
            }
            pics.push((now, name, px));
        }
    }
    let run_s = t_run.elapsed().as_secs_f64();
    // --bench N: the last moment's frame painted N more times (engine stepped each time)
    let mut bench_gpu = Stat { v: vec![] };
    let mut bench_engine = Stat { v: vec![] };
    for _ in 0..o.bench {
        let t0 = std::time::Instant::now();
        if e.frame(dt).is_err() {
            break;
        }
        bench_engine.v.push(t0.elapsed().as_secs_f64() * 1000.0);
        e.take_host_commands();
        e.log.clear();
        let (_c, g) = paint(&e, &mut renderer, &mut bad);
        bench_gpu.v.push(g);
    }
    if o.sheet && many && !pics.is_empty() {
        let sheet = sheet_of(&pics, pw as u32, ph as u32);
        if let Err(err) = write_png(&o.out, sheet.0, sheet.1, &sheet.2) {
            eprintln!("{}", err);
            status = 1;
        }
    }
    if !renderer.ok() || !renderer.error.is_empty() {
        eprintln!("rg shot: renderer: {}", renderer.error);
        status = 1;
    }
    let stats = renderer.stats();
    let files: Vec<String> = if o.sheet && many { vec![o.out.clone()] } else { pics.iter().map(|p| p.1.clone()).collect() };
    if o.json {
        let q = |s: &str| format!("{:?}", s);
        println!(
            "{{\"game\":{},\"gl\":{},\"msaa\":{},\"size\":[{},{}],\"files\":[{}],\"frames\":{},\"run_s\":{:.2},\"engine_ms\":{{\"avg\":{:.3},\"max\":{:.3}}},\"gl_cpu_ms\":{:.3},\"gl_gpu_ms\":{:.3},\"bench\":{{\"n\":{},\"engine_ms\":{:.3},\"frame_ms\":{:.3},\"frame_max_ms\":{:.3}}},\"stats\":{}}}",
            q(&o.game),
            q(&format!("{} / {}", egl.vendor, egl.renderer)),
            samples,
            pw,
            ph,
            files.iter().map(|f| q(f)).collect::<Vec<_>>().join(","),
            ran,
            run_s,
            engine_ms.avg(),
            engine_ms.max(),
            gl_ms.avg(),
            gpu_ms.avg(),
            bench_gpu.v.len(),
            bench_engine.avg(),
            bench_gpu.avg(),
            bench_gpu.max(),
            q(&stats)
        );
    } else {
        println!("{} → {}", o.game, files.join(", "));
        println!("  GL: {} / {}, {}x{} px, msaa {}", egl.vendor, egl.renderer, pw, ph, samples);
        println!("  {} frames ({:.1} s game time) in {:.2} s", ran, ran as f64 / 60.0, run_s);
        println!("  engine (script + layout + 3D, CPU): {:.2} ms a frame avg, {:.2} ms max", engine_ms.avg(), engine_ms.max());
        println!("  GL frame: {:.2} ms to build + submit, {:.2} ms until the GPU is done", gl_ms.avg(), gpu_ms.avg());
        if !bench_gpu.v.is_empty() {
            println!(
                "  bench {} frames: engine {:.2} ms + GL {:.2} ms avg ({:.2} max) → {:.0} fps",
                bench_gpu.v.len(),
                bench_engine.avg(),
                bench_gpu.avg(),
                bench_gpu.max(),
                1000.0 / (bench_engine.avg() + bench_gpu.avg()).max(1e-3)
            );
        }
        println!("  renderer: {}", stats.replace('\n', " | "));
        if egl.renderer.contains("llvmpipe") || egl.renderer.contains("SwiftShader") {
            println!("  (software GL: the picture is right, the GL times are not a phone's or a GPU's)");
        }
    }
    status
}

/// The pictures side by side (up to 4 a row), each labelled by its moment
/// with a thin bar; the sheet is shrunk so that it stays under 2400 px wide.
pub(crate) fn sheet_of(pics: &[(f64, String, Vec<u8>)], w: u32, h: u32) -> (u32, u32, Vec<u8>) {
    let n = pics.len() as u32;
    let cols = n.min(4);
    let rows = n.div_ceil(cols);
    let k = ((2400.0 / (w * cols) as f64).min(1.0) * 1000.0) as u32; // per mille
    let (cw, ch) = ((w * k / 1000).max(1), (h * k / 1000).max(1));
    let gap = 4;
    let (sw, sh) = (cols * cw + (cols + 1) * gap, rows * ch + (rows + 1) * gap);
    let mut out = vec![40u8; (sw * sh * 4) as usize];
    for p in out.chunks_exact_mut(4) {
        p[3] = 255;
    }
    for (i, (_t, _n, px)) in pics.iter().enumerate() {
        let (c, r) = (i as u32 % cols, i as u32 / cols);
        let (ox, oy) = (gap + c * (cw + gap), gap + r * (ch + gap));
        for y in 0..ch {
            for x in 0..cw {
                let (sx, sy) = (x * w / cw, y * h / ch);
                let s = ((sy * w + sx) * 4) as usize;
                let d = (((oy + y) * sw + ox + x) * 4) as usize;
                out[d..d + 4].copy_from_slice(&px[s..s + 4]);
            }
        }
        // a progress bar along the top: how far into the run this picture is
        let frac = (i as f64 + 1.0) / pics.len() as f64;
        for y in 0..3 {
            for x in 0..((cw as f64 * frac) as u32) {
                let d = (((oy + y) * sw + ox + x) * 4) as usize;
                out[d..d + 4].copy_from_slice(&[255, 200, 0, 255]);
            }
        }
    }
    (sw, sh, out)
}

/// `rg compare a.png b.png [--out diff.png] [--tolerance N]`: how much two
/// pictures differ; the diff picture shows changed pixels red over a grey copy.
pub fn compare(args: &[String]) -> i32 {
    if args.len() < 2 {
        eprintln!("rg compare <a.png> <b.png> [--out diff.png] [--tolerance 8] [--max-percent P]");
        return 2;
    }
    let mut out = String::new();
    let mut tol = 8i32;
    let mut max_pct: Option<f64> = None;
    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--out" | "-o" => out = args.get(i + 1).cloned().unwrap_or_default(),
            "--tolerance" => tol = args.get(i + 1).and_then(|s| s.parse().ok()).unwrap_or(8),
            "--max-percent" => max_pct = args.get(i + 1).and_then(|s| s.parse().ok()),
            a => {
                eprintln!("rg compare: unknown option {}", a);
                return 2;
            }
        }
        i += 2;
    }
    let (a, b) = match (read_png(&args[0]), read_png(&args[1])) {
        (Ok(a), Ok(b)) => (a, b),
        (Err(e), _) | (_, Err(e)) => {
            eprintln!("{}", e);
            return 2;
        }
    };
    if a.0 != b.0 || a.1 != b.1 {
        println!("different sizes: {}x{} and {}x{}", a.0, a.1, b.0, b.1);
        return 1;
    }
    let (w, h) = (a.0, a.1);
    let mut diff = vec![0u8; (w * h * 4) as usize];
    let (mut n, mut maxd, mut sum) = (0u64, 0i32, 0f64);
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0u32, 0u32);
    for y in 0..h {
        for x in 0..w {
            let o = ((y * w + x) * 4) as usize;
            let d = (0..3).map(|c| (a.2[o + c] as i32 - b.2[o + c] as i32).abs()).max().unwrap();
            sum += d as f64;
            maxd = maxd.max(d);
            let g = ((a.2[o] as u32 + a.2[o + 1] as u32 + a.2[o + 2] as u32) / 6) as u8;
            if d > tol {
                n += 1;
                diff[o..o + 4].copy_from_slice(&[255, (60 + g / 2).min(255), 60, 255]);
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x);
                y1 = y1.max(y);
            } else {
                diff[o..o + 4].copy_from_slice(&[g, g, g, 255]);
            }
        }
    }
    let pct = 100.0 * n as f64 / (w * h) as f64;
    println!("{:.3} % of pixels differ (> {} of 255), max {}, mean {:.2}", pct, tol, maxd, sum / (w * h) as f64);
    if n > 0 {
        println!("  changed area: x {}..{}, y {}..{} (pixels)", x0, x1, y0, y1);
    }
    if !out.is_empty() {
        if let Err(e) = write_png(&out, w, h, &diff) {
            eprintln!("{}", e);
            return 2;
        }
        println!("  diff: {}", out);
    }
    match max_pct {
        Some(m) if pct > m => 1,
        _ => 0,
    }
}
