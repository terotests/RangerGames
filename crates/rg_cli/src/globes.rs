// SPDX-License-Identifier: AGPL-3.0-or-later
//! Globes (draw kind 8) for `rg shot`: the same shader the web and the phone
//! use (shaders/globe/globe.fs from Ranger3D, assembled by rg_shader with
//! RG_DEPTH), a ray cast for each pixel of the globe's box, as the web's
//! painter (web/js/painter.js `Spheres`) does it, into a texture of ours that
//! rg_gl lays in the frame at the globes' place.
//!
//! Left out here (as yet): a game's own surface shader (rg.shader kind
//! "surface"; the engine's look is drawn), and the phone's mesh for the
//! ground close by (the web's ray is drawn instead). Liquid splats (kind 10)
//! are not drawn.

use rg_gl::gl;
use std::collections::HashMap;

const HEADER: usize = 23;
const VS: &str = "#version 300 es\nlayout(location = 0) in vec2 a; out vec2 uv; out vec3 wpos; void main() { uv = a; wpos = vec3(0.0); gl_Position = vec4(a.x * 2.0 - 1.0, 1.0 - a.y * 2.0, 0.0, 1.0); }";

const UNIFORMS: [&str; 61] = [
    "tex", "ltex", "eye", "rgt", "upv", "fwd", "sun", "airc", "box", "view", "focal", "night", "lit", "win", "useWin", "air", "lgain", "useL", "relief", "htex", "gtex", "useH", "hlo", "hhi", "hamp", "nearM", "hrel",
    "hfreq", "crat", "mapAz", "mapK", "useHole", "hole", "dtex", "useD", "rctex", "ratex", "useR", "rIn", "rOut", "flowA", "flowPh", "vinfo", "vtx", "vamp", "hot", "hotk", "star", "spots", "eyeL", "eyeK", "dust",
    "glint", "seaG", "scat", "smie", "rego", "lod", "rg_time", "useCut", "cut",
];

pub struct GlobePainter {
    prog: u32,
    u: HashMap<&'static str, i32>,
    vamp: [i32; 4],
    vao: u32,
    vbo: u32,
    fbo: u32,
    tex: u32,
    depth: u32,
    size: (i32, i32),
    /// pictures by path: texture, or 0 when it does not decode
    pics: HashMap<(String, bool, bool), u32>,
    /// why it cannot draw (told once)
    pub error: String,
}

/// A picture's pixels (straight RGBA, rows from the top), from the files.
pub type Decode<'a> = dyn Fn(&str) -> Option<(u32, u32, Vec<u8>)> + 'a;

impl GlobePainter {
    pub fn new() -> GlobePainter {
        let mut g = GlobePainter { prog: 0, u: HashMap::new(), vamp: [-1; 4], vao: 0, vbo: 0, fbo: 0, tex: 0, depth: 0, size: (0, 0), pics: HashMap::new(), error: String::new() };
        match rg_shader::assemble_builtin("globe/globe.fs", "RG_DEPTH=1") {
            Ok(fs) => match link(VS, &fs.src) {
                Ok(p) => {
                    g.prog = p;
                    for n in UNIFORMS.iter() {
                        g.u.insert(n, gl::uniform_location(p, n));
                    }
                    for i in 0..4 {
                        g.vamp[i] = gl::uniform_location(p, &format!("vamp[{}]", i));
                    }
                }
                Err(e) => g.error = format!("globe shader: {}", e),
            },
            Err(e) => g.error = format!("globe shader: {}", e),
        }
        if g.prog != 0 {
            g.vao = gl::create_vertex_array();
            gl::bind_vertex_array(g.vao);
            g.vbo = gl::create_buffer();
            gl::bind_buffer(gl::ARRAY_BUFFER, g.vbo);
            let q: [f32; 12] = [0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0, 1.0];
            let b: Vec<u8> = q.iter().flat_map(|f| f.to_le_bytes()).collect();
            gl::buffer_data(gl::ARRAY_BUFFER, &b, gl::STATIC_DRAW);
            gl::enable_attrib(0);
            gl::attrib_pointer(0, 2, gl::FLOAT, false, 8, 0);
            gl::bind_vertex_array(0);
        }
        g
    }

    fn u(&self, n: &str) -> i32 {
        *self.u.get(n).unwrap_or(&-1)
    }

    fn f(&self, n: &str, v: &[f32]) {
        let l = self.u(n);
        if l >= 0 {
            gl::uniformn(l, v);
        }
    }

    fn i(&self, n: &str, v: i32) {
        let l = self.u(n);
        if l >= 0 {
            gl::uniform1i(l, v);
        }
    }

    /// The picture at `path` as a texture (0: it does not decode); `clamp`:
    /// edges clamped (a detail window), `flat`: no smaller levels (heights).
    fn picture(&mut self, path: &str, clamp: bool, flat: bool, decode: &Decode) -> u32 {
        let key = (path.to_string(), clamp, flat);
        if let Some(t) = self.pics.get(&key) {
            return *t;
        }
        let t = match decode(path) {
            Some((w, h, px)) => {
                let t = gl::create_texture();
                gl::bind_texture(gl::TEXTURE_2D, t);
                gl::tex_image(w as i32, h as i32, Some(&px));
                if !flat {
                    gl::generate_mipmap(gl::TEXTURE_2D);
                }
                gl::tex_parameter(gl::TEXTURE_MIN_FILTER, (if flat { gl::LINEAR } else { gl::LINEAR_MIPMAP_LINEAR }) as i32);
                gl::tex_parameter(gl::TEXTURE_MAG_FILTER, gl::LINEAR as i32);
                gl::tex_parameter(gl::TEXTURE_WRAP_S, (if clamp { gl::CLAMP_TO_EDGE } else { gl::REPEAT }) as i32);
                gl::tex_parameter(gl::TEXTURE_WRAP_T, gl::CLAMP_TO_EDGE as i32);
                t
            }
            None => 0,
        };
        self.pics.insert(key, t);
        t
    }

    fn target(&mut self, w: i32, h: i32) -> bool {
        if self.size == (w, h) && self.fbo != 0 {
            return true;
        }
        if self.fbo != 0 {
            gl::delete_framebuffer(self.fbo);
            gl::delete_texture(self.tex);
            gl::delete_renderbuffer(self.depth);
        }
        self.fbo = gl::create_framebuffer();
        gl::bind_framebuffer(self.fbo);
        self.tex = gl::create_texture();
        gl::bind_texture(gl::TEXTURE_2D, self.tex);
        gl::tex_image(w, h, None);
        gl::tex_parameter(gl::TEXTURE_MIN_FILTER, gl::LINEAR as i32);
        gl::tex_parameter(gl::TEXTURE_MAG_FILTER, gl::LINEAR as i32);
        gl::tex_parameter(gl::TEXTURE_WRAP_S, gl::CLAMP_TO_EDGE as i32);
        gl::tex_parameter(gl::TEXTURE_WRAP_T, gl::CLAMP_TO_EDGE as i32);
        gl::framebuffer_texture(self.tex);
        self.depth = gl::create_depth_stencil(w, h);
        gl::attach_depth_stencil(self.depth);
        let ok = gl::framebuffer_ok();
        gl::bind_framebuffer(0);
        self.size = (w, h);
        if !ok {
            self.error = "globe framebuffer not complete".into();
        }
        ok
    }

    /// Draws the globes of stream commands `from..to` (`px` device pixels a
    /// game unit, `view` the game's width and height in units) into our
    /// texture; None when there is nothing to show.
    pub fn paint(&mut self, nums: &[f32], strings: &[String], from: usize, to: usize, px: f32, view: (f32, f32), decode: &Decode) -> Option<rg_gl::Globes> {
        if self.prog == 0 || nums.get(from).copied() != Some(8.0) {
            return None;
        }
        let to = to.min(nums.len());
        // the box round them all, inside the game's area
        let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
        let mut i = from;
        while i + HEADER <= to {
            let (x, y, w, h) = (nums[i + 1], nums[i + 2], nums[i + 3], nums[i + 4]);
            if w > 0.0 && h > 0.0 {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x + w);
                y1 = y1.max(y + h);
            }
            i += HEADER + nums[i + 22] as usize;
        }
        x0 = x0.max(0.0);
        y0 = y0.max(0.0);
        x1 = x1.min(view.0);
        y1 = y1.min(view.1);
        if !(x1 > x0 && y1 > y0) {
            return None;
        }
        let cw = (((x1 - x0) * px).ceil() as i32).clamp(1, 4096);
        let ch = (((y1 - y0) * px).ceil() as i32).clamp(1, 4096);
        let ky = ch as f32 / (y1 - y0);
        if !self.target(cw, ch) {
            return None;
        }
        let k = cw as f32 / (x1 - x0);
        let s = |n: f32| -> Option<&String> { if n >= 0.0 { strings.get(n as usize) } else { None } };
        gl::bind_framebuffer(self.fbo);
        gl::viewport(0, 0, cw, ch);
        gl::disable(gl::SCISSOR_TEST);
        gl::clear_color(0.0, 0.0, 0.0, 0.0);
        gl::clear_depth(1.0);
        gl::depth_mask(true);
        gl::color_mask(true);
        gl::clear(gl::COLOR_BUFFER_BIT | gl::DEPTH_BUFFER_BIT);
        gl::enable(gl::BLEND);
        gl::blend_func(gl::ONE, gl::ONE_MINUS_SRC_ALPHA);
        gl::enable(gl::DEPTH_TEST);
        gl::depth_func(gl::LEQUAL);
        gl::use_program(self.prog);
        gl::bind_vertex_array(self.vao);
        let mut drawn = 0;
        let mut i = from;
        while i + HEADER <= to {
            let nx = nums[i + 22] as usize;
            let mut e = i + HEADER;
            let next = e + nx;
            let flags = nums[i + 17] as u32;
            for (bit, n) in [(1u32, 4usize), (4, 7), (64, 4), (1024, 4)] {
                if flags & bit != 0 {
                    e += n;
                }
            }
            let (x, y, w, h) = (nums[i + 1], nums[i + 2], nums[i + 3], nums[i + 4]);
            let (s0, s1, s2, ls) = (nums[i + 18], nums[i + 19], nums[i + 20], nums[i + 21]);
            let lod = nums[i + 12];
            i = next;
            let Some(src) = s(s0) else { continue };
            if nx < 20 || w <= 0.0 || h <= 0.0 || next > to {
                continue;
            }
            let plen = [128usize, 124, 116, 80, 72, 48, 44, 40, 32, 24, 20].into_iter().find(|l| nx >= *l).unwrap_or(20);
            let p = &nums[e..e + plen];
            let w32 = p.len() >= 32;
            let w4 = if w32 { p[24] > 0.5 } else { p.len() >= 24 };
            let base = self.picture(src, w4, false, decode);
            if base == 0 {
                continue;
            }
            // the height pictures "shading|shape(|window heights)"
            let hn: Vec<String> = if p.len() >= 40 { s(s2).map(|v| v.split('|').map(|x| x.to_string()).collect()).unwrap_or_default() } else { vec![] };
            let (ht, gt) = if hn.len() >= 2 { (self.picture(&hn[0], false, false, decode), self.picture(&hn[1], false, true, decode)) } else { (0, 0) };
            let w40 = ht != 0 && gt != 0;
            let dt = if w40 && w4 && hn.len() > 2 { self.picture(&hn[2], true, false, decode) } else { 0 };
            let lt = s(s1).map(|l| self.picture(l, false, false, decode)).unwrap_or(0);
            let rn: Vec<String> = if p.len() >= 44 && p[42] > 0.5 { s(ls).map(|v| v.split('|').map(|x| x.to_string()).collect()).unwrap_or_default() } else { vec![] };
            let (rc, ra) = if !rn.is_empty() { (self.picture(&rn[0], true, false, decode), self.picture(rn.get(1).unwrap_or(&rn[0]), true, false, decode)) } else { (0, 0) };
            let wr = rc != 0 && ra != 0;
            // its part of the picture, in whole pixels (rows from the top, as the shader's uv)
            let vx = ((x - x0) * k).round() as i32;
            let vy = ((y - y0) * ky).round() as i32;
            let vw = (((x + w - x0) * k).round() as i32 - vx).max(1);
            let vh = (((y + h - y0) * ky).round() as i32 - vy).max(1);
            gl::viewport(vx, ch - vy - vh, vw, vh);
            let (bx, by, bw, bh) = (x0 + vx as f32 / k, y0 + vy as f32 / ky, vw as f32 / k, vh as f32 / ky);
            for (unit, t, name) in [(0, base, "tex"), (1, lt, "ltex"), (2, ht, "htex"), (3, gt, "gtex"), (4, dt, "dtex"), (5, rc, "rctex"), (6, ra, "ratex")] {
                gl::active_texture(gl::TEXTURE0 + unit);
                gl::bind_texture(gl::TEXTURE_2D, t);
                self.i(name, unit as i32);
            }
            gl::active_texture(gl::TEXTURE0);
            let z = 0.0f32;
            self.f("useL", &[if lt != 0 { 1.0 } else { 0.0 }]);
            self.f("air", &[if w32 { p[25] } else { z }]);
            self.f("airc", &if w32 { [p[26], p[27], p[28]] } else { [z; 3] });
            self.f("lgain", &[if w32 { p[29] } else { z }]);
            self.f("relief", &[if w32 { p[30] } else { z }]);
            self.f("useD", &[if dt != 0 { 1.0 } else { 0.0 }]);
            self.f("useR", &[if wr { 1.0 } else { 0.0 }]);
            self.f("rIn", &[if wr { p[40] } else { z }]);
            self.f("rOut", &[if wr { p[41] } else { 1.0 }]);
            let wf = p.len() >= 48 && !w4;
            self.f("flowA", &[if wf { p[44] } else { z }]);
            self.f("flowPh", &[if wf { p[45] } else { z }]);
            let wv = p.len() >= 72 && !w4;
            self.f("vinfo", &if wv { [p[48], p[49], p[50], p[51]] } else { [z; 4] });
            if wv {
                let mut vt = [0f32; 16];
                for a in 0..4 {
                    for b in 0..4 {
                        vt[a * 4 + b] = p[52 + a * 5 + b];
                    }
                    if self.vamp[a] >= 0 {
                        gl::uniformn(self.vamp[a], &[p[56 + a * 5]]);
                    }
                }
                let l = self.u("vtx");
                if l >= 0 {
                    gl::uniform4fv(l, &vt);
                }
            }
            let wh = p.len() >= 80 && !w4;
            self.f("hot", &if wh { [p[72], p[73], p[74], p[75]] } else { [z, z, 1.0, z] });
            self.f("hotk", &if wh { [p[76], p[77]] } else { [z; 2] });
            let ws = p.len() >= 116 && !w4;
            self.f("star", &if ws { [p[80], p[81], p[82], p[83]] } else { [z; 4] });
            if ws {
                let l = self.u("spots");
                if l >= 0 {
                    gl::uniform4fv(l, &p[84..116]);
                }
            }
            self.f("useH", &[if w40 { 1.0 } else { 0.0 }]);
            let g40 = |j: usize, d: f32| if w40 { p[j] } else { d };
            self.f("hlo", &[g40(32, z)]);
            self.f("hhi", &[g40(33, z)]);
            self.f("hamp", &[g40(34, z)]);
            self.f("nearM", &[g40(35, z)]);
            self.f("hrel", &[g40(36, z)]);
            self.f("hfreq", &[g40(37, 1.0)]);
            self.f("crat", &[g40(38, z)]);
            self.f("mapAz", &[if w40 && w4 { p[31] } else { z }]);
            self.f("mapK", &[if w40 && w4 { p[39] } else { z }]);
            let ho = w40 && !w4 && p[35] > 0.5 && (p[20] != 0.0 || p[21] != 0.0 || p[22] != 1.0 || p[23] != 1.0);
            self.f("useHole", &[if ho { 1.0 } else { 0.0 }]);
            self.f("hole", &if ho { [p[20], p[21], p[22], p[23]] } else { [z; 4] });
            let wc = w4 && w40 && p.len() >= 132;
            self.f("useCut", &[if wc { 1.0 } else { 0.0 }]);
            self.f("cut", &[z; 4]);
            self.f("eye", &[p[0], p[1], p[2]]);
            let w124 = p.len() >= 124;
            self.f("eyeL", &if w124 { [p[116], p[117], p[118]] } else { [z; 3] });
            let (ex, ey, ez) = (p[0] as f64, p[1] as f64, p[2] as f64);
            self.f("eyeK", &[(ex * ex + ey * ey + ez * ez - 1.0) as f32]);
            self.f("dust", &[if w124 { p[120] } else { z }]);
            self.f("glint", &[if w124 { p[121] } else { z }]);
            self.f("seaG", &[if w124 { p[122] } else { z }]);
            self.f("scat", &[if w124 { p[119] } else { z }]);
            self.f("smie", &[if w124 { p[123] } else { 1.0 }]);
            self.f("rego", &[if p.len() >= 128 { p[124] } else { z }]);
            self.f("lod", &[(lod - 1.0).max(0.0)]);
            self.f("rgt", &[p[3], p[4], p[5]]);
            self.f("upv", &[p[6], p[7], p[8]]);
            self.f("fwd", &[p[9], p[10], p[11]]);
            self.f("sun", &[p[12], p[13], p[14]]);
            self.f("focal", &[p[15]]);
            self.f("view", &[p[16], p[17]]);
            self.f("night", &[p[18]]);
            self.f("lit", &[p[19]]);
            self.f("useWin", &[if w4 { 1.0 } else { 0.0 }]);
            self.f("win", &if w4 { [p[20], p[21], p[22], p[23]] } else { [z, z, 1.0, 1.0] });
            self.f("box", &[bx, by, bw, bh]);
            gl::draw_arrays(gl::TRIANGLES, 0, 6);
            drawn += 1;
        }
        gl::bind_vertex_array(0);
        gl::disable(gl::DEPTH_TEST);
        gl::bind_framebuffer(0);
        if drawn == 0 {
            return None;
        }
        // rows from the top were drawn from the framebuffer's top down: the picture's first row is the texture's top
        Some(rg_gl::Globes { tex: self.tex, x: x0, y: y0, w: x1 - x0, h: y1 - y0, u1: 1.0, v1: 1.0, flip: true })
    }
}

thread_local! {
    static PAINTER: std::cell::RefCell<Option<GlobePainter>> = const { std::cell::RefCell::new(None) };
    static VIEW: std::cell::Cell<(f32, f32)> = const { std::cell::Cell::new((f32::MAX, f32::MAX)) };
}

/// The game's area in units for the globes painted next (they are cut to it).
pub fn set_view(w: f32, h: f32) {
    VIEW.with(|v| v.set((w, h)));
}

/// `GlobePainter::paint` with this thread's painter (made on the first call,
/// in the GL context that is current).
pub fn paint(nums: &[f32], strings: &[String], from: usize, to: usize, px: f32, decode: &Decode) -> Option<rg_gl::Globes> {
    PAINTER.with(|p| {
        let mut p = p.borrow_mut();
        let g = p.get_or_insert_with(|| {
            let g = GlobePainter::new();
            if !g.error.is_empty() {
                eprintln!("rg shot: {}", g.error);
            }
            g
        });
        g.paint(nums, strings, from, to, px, VIEW.with(|v| v.get()), decode)
    })
}

fn link(vs: &str, fs: &str) -> Result<u32, String> {
    let p = gl::create_program();
    for (kind, src) in [(gl::VERTEX_SHADER, vs), (gl::FRAGMENT_SHADER, fs)] {
        let s = gl::create_shader(kind);
        gl::shader_source(s, src);
        gl::compile_shader(s);
        if !gl::shader_ok(s) {
            return Err(gl::shader_log(s));
        }
        gl::attach_shader(p, s);
    }
    gl::link_program(p);
    if !gl::program_ok(p) {
        return Err(gl::program_log(p));
    }
    Ok(p)
}
