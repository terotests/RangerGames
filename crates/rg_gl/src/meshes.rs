// SPDX-License-Identifier: AGPL-3.0-or-later
//! Meshes drawn through a game's mesh() hook (rg.shader kind "mesh"): the
//! engine projects and lights the corners (rg_engine scene3d.rs `mtris`),
//! this compiles `shaders/mesh/mesh.vs` with the hook's `mesh/mesh.fs` (from
//! rg_shader, the game's file in it) and draws each batch with its uniforms,
//! depth-tested with the scene's other triangles. A hook that does not
//! compile is told in the game's log, and its faces take the engine's own
//! `mesh/mesh.glsl` (the colour worked out at the corners). A batch with a
//! picture (rg.three `texture`) has it bound as `rg_tex`, repeating, with
//! mipmaps.
//!
//! Meshes drawn on the GPU (rg_shader gpu.rs, scene3d.rs `gdraws`): each
//! mesh's corners go into a buffer once (kept by its id, let go when no frame
//! has used it for a while), and each object is one draw with its matrix;
//! `shaders/mesh/gmesh.vs` lights and projects the corners, with the hook's
//! mesh.fs or plain.fs after it. Back faces are culled (a double mesh brings
//! its back faces as their own triangles).

use crate::gl;
use rg_shader::gpu::{GDraw, GHEAD, GLIGHT, GLIGHTS, GSTRIDE};
use std::collections::HashMap;

/// Floats a corner (scene3d.rs `MSTRIDE`).
pub const STRIDE: usize = 27;

/// The shared uniforms in the order of scene3d.rs `menv`, with their sizes.
const ENV: [(&str, usize); 12] = [
    ("rg_eye", 3), ("rg_time", 1), ("rg_water", 1), ("rg_surface", 1), ("rg_wcolor", 3), ("rg_absorb", 3),
    ("rg_scatter", 1), ("rg_sun", 3), ("rg_suncol", 3), ("rg_sky", 3), ("rg_caustics", 1), ("rg_cscale", 1),
];

struct Prog {
    id: u32,
    xf: i32,
    tex: i32,
    textured: i32,
    env: Vec<i32>,
    u: HashMap<String, i32>,
}

/// A program for meshes on the GPU: gmesh.vs with a hook's mesh.fs or plain.fs.
struct GProg {
    id: u32,
    xf: i32,
    tex: i32,
    textured: i32,
    env: Vec<i32>,
    u: HashMap<String, i32>,
    /// rg_m0 rg_m1 rg_m2 rg_mt rg_n0 rg_n1 rg_n2 rg_mat rg_uvk
    obj: [i32; 9],
    /// rg_vr rg_vu rg_vf rg_proj rg_depth rg_fog rg_fogc rg_l rg_nl
    frame: [i32; 9],
}

/// A mesh's corners on the GPU.
struct GBuf {
    vao: u32,
    vbo: u32,
    count: i32,
    /// the last `draw` that used it
    used: u64,
    /// the engine's mesh: once the engine has let it go (an object removed, a
    /// mesh made anew each frame), so does the GPU
    mesh: std::rc::Weak<rg_shader::gpu::GMesh>,
}

/// Draws a buffer may go unused before it is let go (two a frame in VR: ~5 s).
const KEEP: u64 = 720;

/// One frame's hooked meshes and the programs compiled for them.
#[derive(Default)]
pub struct Meshes {
    tris: Vec<f32>,
    batches: Vec<(String, String, usize, usize, String)>,
    env: Vec<f32>,
    /// by rg_shader key ("" the engine's own hook); None: it did not compile
    progs: HashMap<String, Option<Prog>>,
    vao: u32,
    vbo: u32,
    /// pictures set up for meshes (repeat, mipmaps): path and texture
    prepared: HashMap<String, u32>,
    /// the frame's (the eye's) meshes on the GPU and what they share (gpu.rs `GENV`)
    gdraws: Vec<GDraw>,
    genv: Vec<f32>,
    /// by "plain" or "hook:" + rg_shader key; None: it did not compile
    gprogs: HashMap<String, Option<GProg>>,
    gbufs: HashMap<u64, GBuf>,
    calls_made: u64,
}

fn compile(fs_path: &str) -> Result<u32, String> {
    compile_with("mesh/mesh.vs", fs_path)
}

fn compile_with(vs_path: &str, fs_path: &str) -> Result<u32, String> {
    let vs = rg_shader::stage(vs_path, "")?;
    let fs = rg_shader::stage(fs_path, "")?;
    let p = gl::create_program();
    for (kind, src, path) in [(gl::VERTEX_SHADER, &vs.src, vs_path), (gl::FRAGMENT_SHADER, &fs.src, fs_path)] {
        let s = gl::create_shader(kind);
        gl::shader_source(s, src);
        gl::compile_shader(s);
        if !gl::shader_ok(s) {
            let log = gl::shader_log(s);
            return Err(if log.is_empty() { format!("{}: does not compile", path) } else { rg_shader::explain(path, "", &log) });
        }
        gl::attach_shader(p, s);
    }
    gl::link_program(p);
    if !gl::program_ok(p) {
        return Err(format!("{}: {}", fs_path, gl::program_log(p)));
    }
    Ok(p)
}

/// "a=1;b=2,3" into names and numbers.
fn parse_uniforms(text: &str) -> Vec<(&str, Vec<f32>)> {
    text.split(';')
        .filter_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            let nums: Vec<f32> = v.split(',').filter_map(|x| x.trim().parse().ok()).collect();
            if k.is_empty() || nums.is_empty() || nums.len() > 4 {
                return None;
            }
            Some((k.trim(), nums))
        })
        .collect()
}

impl Meshes {
    /// The frame's (or the eye's) hooked meshes: scene3d.rs `mtris`, `mbatches` and `menv`.
    pub fn set(&mut self, tris: &[f32], batches: &[(String, String, usize, usize, String)], env: &[f32]) {
        self.tris.clear();
        self.tris.extend_from_slice(tris);
        self.batches.clear();
        self.batches.extend_from_slice(batches);
        self.env.clear();
        self.env.extend_from_slice(env);
    }

    /// The frame's (or the eye's) meshes on the GPU: scene3d.rs `gdraws` and `genv`.
    pub fn set_gpu(&mut self, draws: &[GDraw], genv: &[f32]) {
        self.gdraws.clear();
        self.gdraws.extend_from_slice(draws);
        self.genv.clear();
        self.genv.extend_from_slice(genv);
    }

    pub fn is_empty(&self) -> bool {
        (self.tris.len() < STRIDE * 3 || self.batches.is_empty()) && self.gdraws.is_empty()
    }

    /// The GL context was lost: forget every handle.
    pub fn reset(&mut self) {
        self.progs.clear();
        self.prepared.clear();
        self.gprogs.clear();
        self.gbufs.clear();
        self.vao = 0;
        self.vbo = 0;
    }

    /// Meshes kept on the GPU (buffers) and their corners, for stats.
    pub fn gpu_kept(&self) -> (usize, usize) {
        (self.gbufs.len(), self.gbufs.values().map(|b| b.count as usize).sum())
    }

    fn gprog(&mut self, key: &str) -> Option<&GProg> {
        if !self.gprogs.contains_key(key) {
            let fs = match key.strip_prefix("hook:") {
                Some("") => "mesh/mesh.fs".to_string(),
                Some(k) => format!("game:{}", k),
                None => "mesh/plain.fs".to_string(),
            };
            let made = match compile_with("mesh/gmesh.vs", &fs) {
                Ok(id) => {
                    let loc = |n: &str| gl::uniform_location(id, n);
                    let env = ENV.iter().map(|(name, _)| loc(name)).collect();
                    let obj = ["rg_m0", "rg_m1", "rg_m2", "rg_mt", "rg_n0", "rg_n1", "rg_n2", "rg_mat", "rg_uvk"].map(loc);
                    let frame = ["rg_vr", "rg_vu", "rg_vf", "rg_proj", "rg_depth", "rg_fog", "rg_fogc", "rg_l", "rg_nl"].map(loc);
                    Some(GProg { id, xf: loc("xf"), tex: loc("rg_tex"), textured: loc("rg_textured"), env, u: HashMap::new(), obj, frame })
                }
                Err(e) => {
                    rg_shader::report(&e);
                    None
                }
            };
            self.gprogs.insert(key.to_string(), made);
        }
        self.gprogs.get(key).and_then(|p| p.as_ref())
    }

    /// Binds a batch's picture (set up once: repeat, mipmaps) and tells the
    /// program whether there is one.
    fn bind_picture(&mut self, pic: &str, pics: &HashMap<String, u32>, texl: i32, texdl: i32) {
        let tex = if pic.is_empty() { None } else { pics.get(pic).copied() };
        if let Some(t) = tex {
            gl::active_texture(gl::TEXTURE0);
            gl::bind_texture(gl::TEXTURE_2D, t);
            if self.prepared.get(pic) != Some(&t) {
                gl::tex_parameter(gl::TEXTURE_WRAP_S, gl::REPEAT);
                gl::tex_parameter(gl::TEXTURE_WRAP_T, gl::REPEAT);
                gl::tex_parameter(gl::TEXTURE_MIN_FILTER, gl::LINEAR_MIPMAP_LINEAR);
                gl::generate_mipmap();
                self.prepared.insert(pic.to_string(), t);
            }
            gl::uniform1i(texl, 0);
        }
        gl::uniform1f(texdl, if tex.is_some() { 1.0 } else { 0.0 });
    }

    /// The meshes on the GPU (see the module's doc); returns the draw calls.
    fn draw_gpu(&mut self, xf: [f32; 4], pics: &HashMap<String, u32>) -> u32 {
        if self.gdraws.is_empty() || self.genv.len() < GHEAD {
            return 0;
        }
        self.calls_made += 1;
        let now = self.calls_made;
        let draws = std::mem::take(&mut self.gdraws);
        let genv = std::mem::take(&mut self.genv);
        let env = std::mem::take(&mut self.env);
        let nl = (genv[20] as usize).min(GLIGHTS).min((genv.len() - GHEAD) / GLIGHT);
        gl::enable(gl::CULL_FACE);
        let mut calls = 0;
        // (the programs whose frame uniforms are set in this call)
        let mut ready: Vec<String> = Vec::new();
        for d in draws.iter() {
            let buf = self.gbufs.entry(d.mesh.id).or_insert_with(|| {
                let vao = gl::create_vertex_array();
                gl::bind_vertex_array(vao);
                let vbo = gl::create_buffer();
                gl::bind_buffer(gl::ARRAY_BUFFER, vbo);
                let n = d.mesh.data.len() / GSTRIDE * GSTRIDE;
                let b = unsafe { std::slice::from_raw_parts(d.mesh.data.as_ptr() as *const u8, n * 4) };
                gl::buffer_data(gl::ARRAY_BUFFER, b, gl::STATIC_DRAW);
                // place | normal | light's point | colour | uv | sun, unlit
                for (i, size, off) in [(0u32, 3, 0usize), (1, 3, 12), (2, 3, 24), (3, 3, 36), (4, 2, 48), (5, 2, 56)] {
                    gl::enable_attrib(i);
                    gl::attrib_pointer(i, size, gl::FLOAT, false, (GSTRIDE * 4) as i32, off);
                }
                GBuf { vao, vbo, count: (n / GSTRIDE) as i32, used: 0, mesh: std::rc::Rc::downgrade(&d.mesh) }
            });
            buf.used = now;
            let (vao, count) = (buf.vao, buf.count);
            if count == 0 {
                continue;
            }
            let mut key = if d.hook { format!("hook:{}", d.key) } else { "plain".to_string() };
            if self.gprog(&key).is_none() && d.hook {
                // the game's hook did not compile: the engine's own
                key = "hook:".to_string();
            }
            let Some(p) = self.gprog(&key) else { continue };
            let (id, xfl, texl, texdl, obj, fr, locs) = (p.id, p.xf, p.tex, p.textured, p.obj, p.frame, p.env.clone());
            gl::use_program(id);
            if !ready.contains(&key) {
                ready.push(key.clone());
                gl::uniform4f(xfl, xf[0], xf[1], xf[2], xf[3]);
                for k in 0..3 {
                    gl::uniformn(fr[k], &genv[k * 3..k * 3 + 3]);
                }
                gl::uniform4f(fr[3], genv[9], genv[10], genv[11], 0.0);
                gl::uniform4f(fr[4], genv[12], genv[13], 0.0, 0.0);
                gl::uniform4f(fr[5], genv[14], genv[15], genv[16], 0.0);
                gl::uniformn(fr[6], &genv[17..20]);
                if nl > 0 {
                    gl::uniform4fv(fr[7], &genv[GHEAD..GHEAD + nl * GLIGHT]);
                }
                gl::uniform1i(fr[8], nl as i32);
                let mut at = 0;
                for ((_, size), l) in ENV.iter().zip(locs.iter()) {
                    if at + size <= env.len() {
                        gl::uniformn(*l, &env[at..at + size]);
                    }
                    at += size;
                }
            }
            for k in 0..4 {
                gl::uniformn(obj[k], &d.m[k * 3..k * 3 + 3]);
            }
            for k in 0..3 {
                gl::uniformn(obj[4 + k], &d.n[k * 3..k * 3 + 3]);
            }
            gl::uniform4f(obj[7], d.mat[0], d.mat[1], d.mat[2], d.mat[3]);
            gl::uniformn(obj[8], &d.uv);
            if d.hook {
                self.bind_picture(&d.texture, pics, texl, texdl);
                for (name, nums) in parse_uniforms(&d.uniforms) {
                    let p = self.gprogs.get_mut(&key).and_then(|p| p.as_mut()).unwrap();
                    let l = *p.u.entry(name.to_string()).or_insert_with(|| gl::uniform_location(id, &format!("u_{}", name)));
                    gl::uniformn(l, &nums);
                }
            }
            gl::bind_vertex_array(vao);
            gl::draw_arrays(gl::TRIANGLES, 0, count);
            calls += 1;
        }
        gl::disable(gl::CULL_FACE);
        // meshes the engine let go, or no frame has drawn for a while: off the GPU
        self.gdraws = draws;
        let old: Vec<u64> = self.gbufs.iter().filter(|(_, b)| b.used + KEEP < now || b.mesh.strong_count() == 0).map(|(k, _)| *k).collect();
        for k in old {
            if let Some(b) = self.gbufs.remove(&k) {
                gl::delete_buffer(b.vbo);
                gl::delete_vertex_array(b.vao);
            }
        }
        self.genv = genv;
        self.env = env;
        calls
    }

    fn prog(&mut self, key: &str) -> Option<&Prog> {
        if !self.progs.contains_key(key) {
            let path = if key.is_empty() { "mesh/mesh.fs".to_string() } else { format!("game:{}", key) };
            let made = match compile(&path) {
                Ok(id) => {
                    let mut env = Vec::new();
                    for (name, _) in ENV.iter() {
                        env.push(gl::uniform_location(id, name));
                    }
                    Some(Prog { id, xf: gl::uniform_location(id, "xf"), tex: gl::uniform_location(id, "rg_tex"), textured: gl::uniform_location(id, "rg_textured"), env, u: HashMap::new() })
                }
                Err(e) => {
                    rg_shader::report(&e);
                    None
                }
            };
            self.progs.insert(key.to_string(), made);
        }
        self.progs.get(key).and_then(|p| p.as_ref())
    }

    /// The pictures this frame's batches use (each once).
    pub fn pictures(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for pic in self.batches.iter().map(|b| &b.4).chain(self.gdraws.iter().filter(|d| d.hook).map(|d| &d.texture)) {
            if !pic.is_empty() && !out.contains(pic) {
                out.push(pic.clone());
            }
        }
        out
    }

    /// Draws the meshes with depth testing on (the caller's state); `xf` maps
    /// the game's units to clip space (as the triangles'); `pics`: the
    /// batches' pictures as textures (`pictures`; one not there yet is drawn
    /// without). Returns the draw calls.
    pub fn draw(&mut self, xf: [f32; 4], pics: &HashMap<String, u32>) -> u32 {
        let gpu = self.draw_gpu(xf, pics);
        if self.tris.len() < STRIDE * 3 || self.batches.is_empty() {
            return gpu;
        }
        if self.vao == 0 {
            self.vao = gl::create_vertex_array();
            gl::bind_vertex_array(self.vao);
            self.vbo = gl::create_buffer();
            gl::bind_buffer(gl::ARRAY_BUFFER, self.vbo);
            // x y depth viewz | world | normal | colour | base | rest | sun
            // | uv | dk
            let at: [(u32, i32, usize); 9] = [(0, 4, 0), (1, 3, 16), (2, 3, 28), (3, 3, 40), (4, 3, 52), (5, 3, 64), (6, 3, 76), (7, 2, 88), (8, 3, 96)];
            for (i, n, off) in at {
                gl::enable_attrib(i);
                gl::attrib_pointer(i, n, gl::FLOAT, false, (STRIDE * 4) as i32, off);
            }
        }
        gl::bind_vertex_array(self.vao);
        gl::bind_buffer(gl::ARRAY_BUFFER, self.vbo);
        let n = self.tris.len() / STRIDE * STRIDE;
        let tb = unsafe { std::slice::from_raw_parts(self.tris.as_ptr() as *const u8, n * 4) };
        gl::buffer_data(gl::ARRAY_BUFFER, tb, gl::STREAM_DRAW);
        let corners = n / STRIDE;
        let batches = std::mem::take(&mut self.batches);
        let env = std::mem::take(&mut self.env);
        let mut calls = 0;
        for (key, uniforms, first, count, pic) in batches.iter() {
            let (first, count) = (*first, (*count).min(corners.saturating_sub(*first)));
            if count == 0 {
                continue;
            }
            // the game's hook, else the engine's own
            let key = if self.prog(key).is_some() { key.as_str() } else { "" };
            let Some(p) = self.prog(key) else { continue };
            let (id, xfl, texl, texdl) = (p.id, p.xf, p.tex, p.textured);
            let locs = p.env.clone();
            gl::use_program(id);
            gl::uniform4f(xfl, xf[0], xf[1], xf[2], xf[3]);
            self.bind_picture(pic, pics, texl, texdl);
            let mut at = 0;
            for ((_, size), l) in ENV.iter().zip(locs.iter()) {
                if at + size <= env.len() {
                    gl::uniformn(*l, &env[at..at + size]);
                }
                at += size;
            }
            for (name, nums) in parse_uniforms(uniforms) {
                let p = self.progs.get_mut(key).and_then(|p| p.as_mut()).unwrap();
                let l = *p.u.entry(name.to_string()).or_insert_with(|| gl::uniform_location(id, &format!("u_{}", name)));
                gl::uniformn(l, &nums);
            }
            gl::draw_arrays(gl::TRIANGLES, first as i32, count as i32);
            calls += 1;
        }
        self.batches = batches;
        self.env = env;
        calls + gpu
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uniforms_parse() {
        let u = parse_uniforms("glow=1.5;tint=1,0.5,0.25;bad;=2;x=");
        assert_eq!(u, vec![("glow", vec![1.5]), ("tint", vec![1.0, 0.5, 0.25])]);
    }

    #[test]
    fn draws_a_batch_and_falls_back() {
        let mut m = Meshes::default();
        assert_eq!(m.draw([1.0; 4], &HashMap::new()), 0);
        m.set(&[0.0; STRIDE * 3], &[("nosuch#0".to_string(), "a=1".to_string(), 0, 3, String::new())], &[0.0; 24]);
        // (the test GL compiles nothing; the unknown key takes the engine's own hook)
        assert_eq!(m.draw([1.0; 4], &HashMap::new()), 1);
        // a picture: asked for once, bound when there
        m.set(&[0.0; STRIDE * 6], &[("".to_string(), String::new(), 0, 3, "/g/a.png".to_string()), ("".to_string(), String::new(), 3, 3, "/g/a.png".to_string())], &[0.0; 24]);
        assert_eq!(m.pictures(), vec!["/g/a.png".to_string()]);
        let pics: HashMap<String, u32> = [("/g/a.png".to_string(), 7u32)].into_iter().collect();
        assert_eq!(m.draw([1.0; 4], &pics), 2);
        assert_eq!(m.prepared.get("/g/a.png"), Some(&7));
    }

    #[test]
    fn gpu_meshes_stay_while_the_engine_keeps_them() {
        use rg_shader::gpu::{GDraw, GMesh, GENV};
        use std::rc::Rc;
        let mut m = Meshes::default();
        let draw = |mesh: &Rc<GMesh>| GDraw { mesh: mesh.clone(), m: [0.0; 12], n: [0.0; 9], mat: [0.0; 4], hook: false, key: String::new(), uniforms: String::new(), texture: String::new(), uv: [1.0, 1.0] };
        let a = Rc::new(GMesh { id: 1, data: vec![0.0; GSTRIDE * 3] });
        let b = Rc::new(GMesh { id: 2, data: vec![0.0; GSTRIDE * 6] });
        m.set_gpu(&[draw(&a), draw(&b)], &[0.0; GENV]);
        assert_eq!(m.draw([1.0; 4], &HashMap::new()), 2);
        assert_eq!(m.gpu_kept(), (2, 9));
        // b made anew (an animated mesh): the old one goes as soon as nobody has it
        drop(b);
        let c = Rc::new(GMesh { id: 3, data: vec![0.0; GSTRIDE * 6] });
        m.set_gpu(&[draw(&a), draw(&c)], &[0.0; GENV]);
        assert_eq!(m.draw([1.0; 4], &HashMap::new()), 2);
        assert_eq!(m.gpu_kept(), (2, 9));
        assert!(m.gbufs.contains_key(&3) && !m.gbufs.contains_key(&2));
    }
}
