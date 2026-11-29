// SPDX-License-Identifier: AGPL-3.0-or-later
// The page paints with WebGL2 through crates/rg_gl (?gl=1): GL calls are
// imports of module "gl", pictures, text runs and globes of module "rghost"
// (web/js/glhost.js answers both). Shared with crates/rg_web_dom.

mod rghost {
    #[link(wasm_import_module = "rghost")]
    extern "C" {
        pub fn image(p: *const u8, n: usize) -> i32;
        pub fn text_measure(tp: *const u8, tn: usize, fp: *const u8, fl: usize, wp: *const u8, wn: usize, italic: i32, size: f32, spacing: f32, out: *mut f32) -> i32;
        pub fn text_draw(tp: *const u8, tn: usize, fp: *const u8, fl: usize, wp: *const u8, wn: usize, italic: i32, size: f32, spacing: f32,
            r: i32, g: i32, b: i32, pad: i32, x: i32, y: i32, w: i32, h: i32) -> i32;
        pub fn globes(from: usize, to: usize, px: f32, out: *mut f32) -> i32;
    }
}

struct WebGlHost;

impl rg_gl::Host for WebGlHost {
    fn image(&mut self, path: &str) -> rg_gl::Img {
        let r = unsafe { rghost::image(path.as_ptr(), path.len()) };
        match r {
            -1 => rg_gl::Img::Pending,
            r if r < 0 => rg_gl::Img::Failed,
            r => rg_gl::Img::Ready((r as u32) >> 16, (r as u32) & 0xffff),
        }
    }
    fn text_measure(&mut self, run: &rg_gl::TextRun) -> Option<(f32, f32, f32)> {
        let mut out = [0f32; 3];
        let ok = unsafe {
            rghost::text_measure(run.text.as_ptr(), run.text.len(), run.family.as_ptr(), run.family.len(), run.weight.as_ptr(), run.weight.len(),
                run.italic as i32, run.size, run.spacing, out.as_mut_ptr())
        };
        if ok != 0 { Some((out[0], out[1], out[2])) } else { None }
    }
    fn text_draw(&mut self, run: &rg_gl::TextRun, x: i32, y: i32, w: i32, h: i32) -> bool {
        unsafe {
            rghost::text_draw(run.text.as_ptr(), run.text.len(), run.family.as_ptr(), run.family.len(), run.weight.as_ptr(), run.weight.len(),
                run.italic as i32, run.size, run.spacing, run.rgb[0] as i32, run.rgb[1] as i32, run.rgb[2] as i32, run.pad, x, y, w, h) != 0
        }
    }
    fn globes(&mut self, _nums: &[f32], _strings: &[String], from: usize, to: usize, px: f32) -> Option<rg_gl::Globes> {
        let mut o = [0f32; 8];
        if unsafe { rghost::globes(from, to, px, o.as_mut_ptr()) } == 0 {
            return None;
        }
        Some(rg_gl::Globes { tex: o[0] as u32, x: o[1], y: o[2], w: o[3], h: o[4], u1: o[5], v1: o[6], flip: o[7] > 0.5 })
    }
}

thread_local! {
    static GL: RefCell<rg_gl::Renderer> = RefCell::new(rg_gl::Renderer::new());
}

/// on: the page paints everything with rg_gl (3D as triangles placed by layer commands)
#[no_mangle]
pub extern "C" fn rg_gl_all(on: i32) {
    with(|e| {
        e.gl_all = on != 0;
        e.gl3d = on != 0 || e.gl3d;
    })
}

/// on (1, the default): meshes are drawn on the GPU (scene3d.rs `gdraws`);
/// 0: face by face on the CPU (the page's ?gpumesh=0, for comparing)
#[no_mangle]
pub extern "C" fn rg_gpu_meshes(on: i32) {
    with(|e| e.gpu_meshes = on != 0)
}

/// Paints the last frame into the page's WebGL2 canvas (width × height
/// pixels, `dpr` pixels per CSS pixel); 1 when it worked.
#[no_mangle]
pub extern "C" fn rg_gl_frame(width: i32, height: i32, dpr: f64, r: f32, g: f32, b: f32) -> i32 {
    with(|e| {
        GL.with(|gl| {
            let mut gl = gl.borrow_mut();
            let v = rg_gl::View { scale: e.scale as f32, x: e.off_x as f32, y: e.off_y as f32, w: e.ui.width as f32, h: e.ui.height as f32, density: dpr as f32, width, height };
            gl.meshes.set(&e.scene.mtris, &e.scene.mbatches, &e.scene.menv);
            gl.meshes.set_gpu(&e.scene.mgpu);
            gl.meshes.set_gdraws(&e.scene.gdraws, &e.scene.genv);
            gl.blur.set(&e.scene.btris, &e.scene.blurs);
            gl.clouds.set(&e.scene.cloudv);
            gl.render(&mut WebGlHost, &e.draw.nums, &e.draw.strings, &e.scene.tris, &e.scene.ptris, &e.scene.plights, &v, [r, g, b, 1.0]);
            gl.ok() as i32
        })
    })
}

/// The renderer's numbers for the debug line (into the result: rg_result_ptr/len).
#[no_mangle]
pub extern "C" fn rg_gl_stats() -> usize {
    let s = GL.with(|gl| gl.borrow().stats());
    let n = s.len();
    RESULT.with(|b| *b.borrow_mut() = s.into_bytes());
    n
}

// ---- VR (crates/rg_engine/src/xr.rs, web/js/xr.js) ----

/// The headset's frame from WebXR (JSON, see xr.rs `Xr::input`), before rg_frame.
#[no_mangle]
pub unsafe extern "C" fn rg_xr_input(p: *const u8, n: usize) {
    let data = text(p, n);
    with(|e| e.xr_input(&data));
}

/// How many eyes to draw this frame (0: no headset frame).
#[no_mangle]
pub extern "C" fn rg_xr_eyes() -> i32 {
    with(|e| e.xr_eyes() as i32)
}

/// Paints the frame's draw stream (the 2D view) into the panel's texture,
/// `width` × `height` pixels. 1 when it worked.
#[no_mangle]
pub extern "C" fn rg_xr_panel(width: i32, height: i32) -> i32 {
    with(|e| {
        GL.with(|gl| {
            let mut gl = gl.borrow_mut();
            let (gw, gh) = (e.ui.width.max(1.0), e.ui.height.max(1.0));
            let v = rg_gl::View { scale: 1.0, x: 0.0, y: 0.0, w: gw as f32, h: gh as f32, density: width as f32 / gw as f32, width, height };
            gl.render_panel(&mut WebGlHost, &e.draw.nums, &e.draw.strings, &e.scene.tris, &v) as i32
        })
    })
}

/// Draws eye `i` (after the panel): 0 none, 1 its triangles, 2 a whole
/// draw stream (planets, stars): then rg_xr_draw_ptr/len is the stream, its
/// strings are in the result (NUL separated) and rg_xr_view(0…4) its view for
/// an eye `width` pixels wide (scale, x, y, w, h), for glhost.js's globes.
#[no_mangle]
pub extern "C" fn rg_xr_prepare(i: i32, width: i32) -> i32 {
    with(|e| {
        if !e.xr_eye(i.max(0) as usize) {
            return 0;
        }
        match e.xr_eye_view(width) {
            Some(v) => {
                XR_VIEW.with(|c| c.set(v));
                RESULT.with(|b| *b.borrow_mut() = e.xr_draw.strings_joined().into_bytes());
                2
            }
            None => 1,
        }
    })
}

thread_local! {
    static XR_VIEW: std::cell::Cell<[f32; 5]> = const { std::cell::Cell::new([1.0, 0.0, 0.0, 1.0, 1.0]) };
}

#[no_mangle]
pub extern "C" fn rg_xr_view(k: i32) -> f32 {
    XR_VIEW.with(|c| c.get()[(k.clamp(0, 4)) as usize])
}

#[no_mangle]
pub extern "C" fn rg_xr_draw_ptr() -> *const f32 {
    with(|e| e.xr_draw.nums.as_ptr())
}

#[no_mangle]
pub extern "C" fn rg_xr_draw_len() -> usize {
    with(|e| e.xr_draw.nums.len())
}

/// Paints eye `i` (rg_xr_prepare first) into framebuffer `fbo` (a handle of
/// glhost.js; 0: the canvas) at x, y, w, h pixels (WebXR's viewport), over r, g, b.
#[no_mangle]
pub extern "C" fn rg_xr_eye(i: i32, fbo: u32, x: i32, y: i32, w: i32, h: i32, r: f32, g: f32, b: f32) -> i32 {
    with(|e| {
        let (uw, uh) = e.xr_eye_size(i.max(0) as usize);
        let mut host = WebGlHost;
        GL.with(|gl| {
            let mut gl = gl.borrow_mut();
            gl.meshes.set(&e.scene.mtris, &e.scene.mbatches, &e.scene.menv);
            gl.meshes.set_gpu(&e.scene.mgpu);
            gl.meshes.set_gdraws(&e.scene.gdraws, &e.scene.genv);
            gl.upload_mesh_pictures(&mut host);
            let stream = e.xr_eye_view(w).map(|v| rg_gl::EyeStream {
                host: &mut host,
                nums: &e.xr_draw.nums,
                strings: &e.xr_draw.strings,
                view: rg_gl::View { scale: v[0], x: v[1], y: v[2], w: v[3], h: v[4], density: 1.0, width: w, height: h },
            });
            gl.blur.set(&e.scene.btris, &e.scene.blurs);
            gl.clouds.set(&e.scene.cloudv);
            gl.render_eye(fbo, [x, y, w, h], (uw as f32, uh as f32), &e.scene.tris, e.xr_panel.as_deref(), &e.xr_over, [r, g, b, 1.0], stream);
            gl.ok() as i32
        })
    })
}

fn mv_frame(q: &rg_engine::XrEyeFrame) -> rg_gl::MvEyeFrame<'_> {
    rg_gl::MvEyeFrame { units: q.units, tris: &q.tris, panel: q.panel.as_deref(), over: &q.over, gdraws: &q.gdraws, genv: &q.genv, env: &q.menv, cam: q.cam }
}

/// Paints both eyes in one pass (OVR_multiview2) into `fbo`, a framebuffer
/// of two views (a texture array's layers; a handle of glhost.js), at x, y,
/// w, h pixels, over r, g, b: 1 painted, 0 not (no multiview here, or an
/// eye needs rg_xr_eye of its own: then rg_xr_prepare and rg_xr_eye each).
#[no_mangle]
pub extern "C" fn rg_xr_eyes_mv(fbo: u32, x: i32, y: i32, w: i32, h: i32, r: f32, g: f32, b: f32) -> i32 {
    with(|e| {
        if e.xr_eyes() < 2 || !GL.with(|gl| gl.borrow_mut().multiview_ok()) {
            return 0;
        }
        let Some(a) = e.xr_eye_multiview(0) else { return 0 };
        let Some(c) = e.xr_eye_multiview(1) else { return 0 };
        GL.with(|gl| {
            let mut gl = gl.borrow_mut();
            gl.upload_gdraw_pictures(&mut WebGlHost, &[&a.gdraws, &c.gdraws]);
            gl.render_eyes_multiview(fbo, [x, y, w, h], &[mv_frame(&a), mv_frame(&c)], [r, g, b, 1.0]);
            1
        })
    })
}

/// Dev reload: a picture changed in the VFS, its texture is uploaded again when next drawn.
#[no_mangle]
pub unsafe extern "C" fn rg_gl_forget(p: *const u8, n: usize) {
    let path = text(p, n);
    GL.with(|gl| gl.borrow_mut().forget(&path));
}
