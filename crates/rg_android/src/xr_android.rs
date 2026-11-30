// SPDX-License-Identifier: AGPL-3.0-or-later
// VR headsets on Android (Meta Quest 3 / 3S / Pro, other OpenXR headsets):
// the engine's rg.xr "vr" mode with OpenXR, on the game thread and in the
// app's own GLES 3 context (GlCtx.java; the context only, no window). The
// Khronos loader (libopenxr_loader.so, from the loader AAR in
// android/app/build.gradle) finds the headset's runtime. Included by jni.rs's
// crates (lib.rs), like jni.rs. See crates/rg_engine/src/xr.rs and docs/vr.md.
//
//   xrStart(activity)  makes the instance, session, eye swapchains and the
//                      controllers' actions; false when there is no headset
//   xrFrame(dt)        one headset frame: the eyes' poses and the
//                      controllers to the engine, the game's frame, the 2D
//                      view into the panel's texture, each eye into its
//                      swapchain image; 1 drawn, 0 waiting (not shown), -1 the
//                      headset ended the app
//   xrStop()           lets go of everything
//   mirrorWant()       (any thread) someone watches: copy the left eye small,
//                      a few times a second, for mirrorTake (rg.remote's
//                      view.mjpg, Remote.java)
//   mirrorTake()       (any thread) the newest copy: 8 bytes width and height
//                      (big-endian i32s), then RGBA rows from the top; null
//                      when there is no new one

#[cfg(target_os = "android")]
mod quest {
    use super::*;
    use jni::objects::{GlobalRef, JObject};
    use openxr as xr;
    use std::ffi::c_void;

    #[link(name = "EGL")]
    extern "C" {
        fn eglGetCurrentDisplay() -> *mut c_void;
        fn eglGetCurrentContext() -> *mut c_void;
        fn eglQueryContext(dpy: *mut c_void, ctx: *mut c_void, attr: i32, value: *mut i32) -> u32;
        fn eglChooseConfig(dpy: *mut c_void, attrs: *const i32, configs: *mut *mut c_void, size: i32, n: *mut i32) -> u32;
    }
    extern "C" {
        fn __system_property_get(name: *const u8, value: *mut u8) -> i32;
    }
    /// an integer system property (`adb shell setprop <name> N`), else `default`
    fn prop_int(name: &[u8], default: i32) -> i32 {
        let mut v = [0u8; 92];
        let n = unsafe { __system_property_get(name.as_ptr(), v.as_mut_ptr()) };
        if n <= 0 {
            return default;
        }
        std::str::from_utf8(&v[..n as usize]).ok().and_then(|s| s.trim().parse::<i32>().ok()).unwrap_or(default)
    }
    /// samples a pixel in the eyes: 4, or `adb shell setprop debug.rg.xrsamples N` (0 = off)
    fn eye_samples_wanted() -> i32 {
        prop_int(b"debug.rg.xrsamples\0", 4).clamp(0, 8)
    }
    /// sRGB eye images (`adb shell setprop debug.rg.xrsrgb 0` = the old RGBA8)
    fn eye_srgb_wanted() -> bool {
        prop_int(b"debug.rg.xrsrgb\0", 1) != 0
    }
    /// fixed foveation (XR_FB_foveation): fewer pixels drawn towards the eyes'
    /// edges. 0 none … 3 high; 2 (medium), or `adb shell setprop debug.rg.xrfov N`
    fn foveation_wanted() -> i32 {
        prop_int(b"debug.rg.xrfov\0", 2).clamp(0, 3)
    }
    /// the display's refresh rate (XR_FB_display_refresh_rate): 72 Hz, or
    /// `adb shell setprop debug.rg.xrhz N` (80, 90, 120 where the headset has
    /// them; 0 leaves the runtime's choice)
    fn refresh_wanted() -> i32 {
        prop_int(b"debug.rg.xrhz\0", 72)
    }
    extern "C" {
        fn gettid() -> i32;
    }
    const GL_FRAMEBUFFER_SRGB_EXT: u32 = 0x8DB9;
    const EGL_CONFIG_ID: i32 = 0x3028;
    const EGL_NONE: i32 = 0x3038;
    const GL_RGBA8: u32 = 0x8058;
    const GL_SRGB8_ALPHA8: u32 = 0x8C43;

    const VIEW: xr::ViewConfigurationType = xr::ViewConfigurationType::PRIMARY_STEREO;

    // ---- the mirror: the left eye, small, for a watcher on another screen ----
    // While someone watches (mirrorWant within the last 1.5 s) every 18th
    // frame (4 a second at 72 Hz) the left eye's image is scaled down on the
    // GPU into a texture of its own (one blit) and read into a pixel buffer
    // with a fence; a later frame maps it once the GPU is done, so the game
    // thread never waits for the GPU. JPEG and the network are Java's
    // (Remote.java), on threads of their own.
    #[link(name = "GLESv3")]
    extern "C" {
        fn glBlitFramebuffer(sx0: i32, sy0: i32, sx1: i32, sy1: i32, dx0: i32, dy0: i32, dx1: i32, dy1: i32, mask: u32, filter: u32);
        fn glReadPixels(x: i32, y: i32, w: i32, h: i32, fmt: u32, ty: u32, px: *mut c_void);
        fn glMapBufferRange(t: u32, off: isize, len: isize, access: u32) -> *mut c_void;
        fn glUnmapBuffer(t: u32) -> u8;
        fn glFenceSync(cond: u32, flags: u32) -> *const c_void;
        fn glClientWaitSync(sync: *const c_void, flags: u32, timeout: u64) -> u32;
        fn glHint(target: u32, mode: u32);
        fn glDeleteSync(sync: *const c_void);
        fn glGenBuffers(n: i32, out: *mut u32);
        fn glDeleteBuffers(n: i32, b: *const u32);
        fn glBindBuffer(t: u32, b: u32);
        fn glBufferData(t: u32, size: isize, data: *const c_void, usage: u32);
        fn glGenTextures(n: i32, out: *mut u32);
        fn glDeleteTextures(n: i32, t: *const u32);
        fn glBindTexture(t: u32, tex: u32);
        fn glTexImage2D(t: u32, level: i32, ifmt: i32, w: i32, h: i32, border: i32, fmt: u32, ty: u32, px: *const c_void);
        fn glTexParameteri(t: u32, p: u32, v: i32);
        fn glGenFramebuffers(n: i32, out: *mut u32);
        fn glDeleteFramebuffers(n: i32, f: *const u32);
        fn glBindFramebuffer(t: u32, f: u32);
        fn glFramebufferTexture2D(t: u32, att: u32, tt: u32, tex: u32, level: i32);
    }
    const MIRROR_W: i32 = 480;
    const MIRROR_EVERY: u64 = 18;

    #[derive(Default)]
    struct Mirror {
        fbo: u32,
        tex: u32,
        pbo: [u32; 2],
        fence: [usize; 2],
        size: [(i32, i32); 2],
        w: i32,
        h: i32,
        srgb: bool,
        frames: u64,
        next: usize,
    }

    impl Mirror {
        /// a copy the GPU has finished: to the watchers
        fn collect(&mut self) {
            for k in 0..2 {
                if self.fence[k] == 0 {
                    continue;
                }
                let f = self.fence[k] as *const c_void;
                let r = unsafe { glClientWaitSync(f, 0, 0) };
                // ALREADY_SIGNALED, CONDITION_SATISFIED
                if r != 0x911A && r != 0x911C {
                    continue;
                }
                unsafe { glDeleteSync(f) };
                self.fence[k] = 0;
                let (w, h) = self.size[k];
                let n = (w * h * 4) as usize;
                unsafe {
                    glBindBuffer(0x88EB, self.pbo[k]); // PIXEL_PACK_BUFFER
                    let p = glMapBufferRange(0x88EB, 0, n as isize, 0x0001); // MAP_READ_BIT
                    if !p.is_null() {
                        let mut out = Vec::with_capacity(8 + n);
                        out.extend_from_slice(&w.to_be_bytes());
                        out.extend_from_slice(&h.to_be_bytes());
                        out.extend_from_slice(std::slice::from_raw_parts(p as *const u8, n));
                        glUnmapBuffer(0x88EB);
                        if let Ok(mut m) = super::MIRROR.lock() {
                            m.frame = Some(out);
                        }
                    }
                    glBindBuffer(0x88EB, 0);
                }
            }
        }

        /// whether this frame copies an eye (someone watches, and it is time)
        fn due(&mut self) -> bool {
            self.frames += 1;
            if self.frames % MIRROR_EVERY != 0 {
                return false;
            }
            super::MIRROR.lock().map(|m| m.wanted.map(|t| t.elapsed().as_millis() < 1500).unwrap_or(false)).unwrap_or(false)
        }

        /// the eye's framebuffer (w × h of it drawn) scaled into the mirror and
        /// read into a pixel buffer, top row first
        fn capture(&mut self, eye_fbo: u32, w: i32, h: i32, srgb: bool) {
            let k = self.next;
            if self.fence[k] != 0 {
                return; // the GPU is still on the last one
            }
            let (mw, mh) = (MIRROR_W, ((MIRROR_W as i64 * h as i64 / w.max(1) as i64) as i32).max(1));
            unsafe {
                if self.fbo == 0 {
                    glGenFramebuffers(1, &mut self.fbo);
                    glGenBuffers(2, self.pbo.as_mut_ptr());
                }
                if self.tex == 0 || (mw, mh) != (self.w, self.h) || srgb != self.srgb {
                    if self.tex != 0 {
                        glDeleteTextures(1, &self.tex);
                    }
                    glGenTextures(1, &mut self.tex);
                    glBindTexture(0x0DE1, self.tex);
                    // the eye's own kind, so that the blit moves the bytes unchanged
                    let ifmt = if srgb { GL_SRGB8_ALPHA8 } else { GL_RGBA8 } as i32;
                    glTexImage2D(0x0DE1, 0, ifmt, mw, mh, 0, 0x1908, 0x1401, std::ptr::null());
                    glTexParameteri(0x0DE1, 0x2801, 0x2601); // MIN_FILTER LINEAR
                    glTexParameteri(0x0DE1, 0x2800, 0x2601);
                    glBindTexture(0x0DE1, 0);
                    glBindFramebuffer(0x8D40, self.fbo);
                    glFramebufferTexture2D(0x8D40, 0x8CE0, 0x0DE1, self.tex, 0);
                    for b in self.pbo {
                        glBindBuffer(0x88EB, b);
                        glBufferData(0x88EB, (mw * mh * 4) as isize, std::ptr::null(), 0x88E1); // STREAM_READ
                    }
                    glBindBuffer(0x88EB, 0);
                    self.w = mw;
                    self.h = mh;
                    self.srgb = srgb;
                }
                // flipped on the way: row 0 of the mirror is the top of the view
                glBindFramebuffer(0x8CA8, eye_fbo); // READ
                glBindFramebuffer(0x8CA9, self.fbo); // DRAW
                glBlitFramebuffer(0, 0, w, h, 0, mh, mw, 0, 0x4000, 0x2601);
                glBindFramebuffer(0x8CA8, self.fbo);
                glBindBuffer(0x88EB, self.pbo[k]);
                glReadPixels(0, 0, mw, mh, 0x1908, 0x1401, std::ptr::null_mut());
                glBindBuffer(0x88EB, 0);
                glBindFramebuffer(0x8D40, 0);
                self.fence[k] = glFenceSync(0x9117, 0) as usize; // SYNC_GPU_COMMANDS_COMPLETE
            }
            self.size[k] = (mw, mh);
            self.next = 1 - k;
        }

        fn free(&mut self) {
            unsafe {
                for k in 0..2 {
                    if self.fence[k] != 0 {
                        glDeleteSync(self.fence[k] as *const c_void);
                    }
                }
                if self.fbo != 0 {
                    glDeleteFramebuffers(1, &self.fbo);
                    glDeleteBuffers(2, self.pbo.as_ptr());
                }
                if self.tex != 0 {
                    glDeleteTextures(1, &self.tex);
                }
            }
        }
    }

    /// Both eyes in one swapchain of two layers, drawn in one pass
    /// (OVR_multiview2): each image's framebuffer of both layers, and of each
    /// layer alone (for an eye that needs a pass of its own: planets, depth
    /// of field, clouds), one depth texture array for all.
    struct Multiview {
        chain: xr::Swapchain<xr::OpenGlEs>,
        fbos: Vec<u32>,
        layers: Vec<[u32; 2]>,
        depth: u32,
        w: i32,
        h: i32,
    }

    struct Eye {
        chain: xr::Swapchain<xr::OpenGlEs>,
        fbos: Vec<u32>,
        depth: u32,
        w: i32,
        h: i32,
    }

    struct Hand {
        side: &'static str,
        path: xr::Path,
        aim: xr::Space,
        grip: xr::Space,
    }

    struct Actions {
        set: xr::ActionSet,
        aim: xr::Action<xr::Posef>,
        trigger: xr::Action<f32>,
        squeeze: xr::Action<f32>,
        stick: xr::Action<xr::Vector2f>,
        stick_click: xr::Action<bool>,
        a: xr::Action<bool>,
        b: xr::Action<bool>,
        menu: xr::Action<bool>,
        buzz: xr::Action<xr::Haptic>,
    }

    pub(super) struct Quest {
        _activity: GlobalRef,
        instance: xr::Instance,
        session: xr::Session<xr::OpenGlEs>,
        waiter: xr::FrameWaiter,
        stream: xr::FrameStream<xr::OpenGlEs>,
        space: xr::Space,
        head: xr::Space,
        blend: xr::EnvironmentBlendMode,
        eyes: Vec<Eye>,
        /// both eyes in one pass instead of `eyes` (`adb shell setprop debug.rg.multiview 0`: off)
        mv: Option<Multiview>,
        /// the eye images are sRGB: write the painter's colours unconverted
        srgb: bool,
        act: Actions,
        hands: Vec<Hand>,
        running: bool,
        events: xr::EventDataBuffer,
        last: Option<xr::Time>,
        mirror: Mirror,
    }

    fn err<E: std::fmt::Display>(what: &str) -> impl FnOnce(E) -> String + '_ {
        move |e| format!("{}: {}", what, e)
    }

    /// The current EGL context's display, config and context (GlCtx.java made it current).
    fn egl() -> Result<(*mut c_void, *mut c_void, *mut c_void), String> {
        unsafe {
            let dpy = eglGetCurrentDisplay();
            let ctx = eglGetCurrentContext();
            if dpy.is_null() || ctx.is_null() {
                return Err("no current EGL context".into());
            }
            let mut id = 0;
            eglQueryContext(dpy, ctx, EGL_CONFIG_ID, &mut id);
            let attrs = [EGL_CONFIG_ID, id, EGL_NONE];
            let mut cfg: *mut c_void = std::ptr::null_mut();
            let mut n = 0;
            if eglChooseConfig(dpy, attrs.as_ptr(), &mut cfg, 1, &mut n) == 0 || n < 1 {
                return Err("the context's EGL config".into());
            }
            Ok((dpy, cfg, ctx))
        }
    }

    fn pose_json(l: &xr::SpaceLocation) -> String {
        let ok = xr::SpaceLocationFlags::POSITION_VALID | xr::SpaceLocationFlags::ORIENTATION_VALID;
        if !l.location_flags.contains(ok) {
            return "null".into();
        }
        let (p, q) = (l.pose.position, l.pose.orientation);
        format!(r#"{{"p":[{},{},{}],"q":[{},{},{},{}]}}"#, p.x, p.y, p.z, q.x, q.y, q.z, q.w)
    }

    impl Quest {
        pub(super) fn srgb_eyes(&self) -> bool {
            self.srgb
        }

        pub(super) fn start(env: &mut JNIEnv, activity: &JObject) -> Result<Quest, String> {
            let vm = env.get_java_vm().map_err(err("JavaVM"))?;
            let activity = env.new_global_ref(activity).map_err(err("activity"))?;
            let platform = unsafe { xr::AndroidPlatformInfo::new(vm.get_java_vm_pointer() as *mut c_void, activity.as_obj().as_raw() as *mut c_void) };
            let entry = unsafe { xr::Entry::load(&platform) }.map_err(err("OpenXR loader"))?;
            let have = entry.enumerate_extensions().map_err(err("extensions"))?;
            if !have.khr_opengl_es_enable {
                return Err("the runtime has no XR_KHR_opengl_es_enable".into());
            }
            let mut exts = xr::ExtensionSet::default();
            exts.khr_opengl_es_enable = true;
            exts.khr_android_create_instance = have.khr_android_create_instance;
            // Quest: foveation, the refresh rate, performance levels and the thread hints (`tune`)
            exts.fb_swapchain_update_state = have.fb_swapchain_update_state;
            exts.fb_foveation = have.fb_foveation && have.fb_swapchain_update_state;
            exts.fb_foveation_configuration = have.fb_foveation_configuration && exts.fb_foveation;
            exts.fb_display_refresh_rate = have.fb_display_refresh_rate;
            exts.ext_performance_settings = have.ext_performance_settings;
            exts.khr_android_thread_settings = have.khr_android_thread_settings;
            let app = xr::ApplicationInfo { application_name: "RangerGames", application_version: 1, engine_name: "RangerGames", engine_version: 1, api_version: xr::Version::new(1, 0, 0) };
            let instance = entry.create_instance(&app, &exts, &[], &platform).map_err(err("instance"))?;
            let system = instance.system(xr::FormFactor::HEAD_MOUNTED_DISPLAY).map_err(err("no headset"))?;
            // the spec asks for the requirements before the session
            instance.graphics_requirements::<xr::OpenGlEs>(system).map_err(err("GLES requirements"))?;
            let (display, config, context) = egl()?;
            let (session, waiter, stream) = unsafe { instance.create_session::<xr::OpenGlEs>(system, &xr::opengles::SessionCreateInfo::Android { display, config, context }) }.map_err(err("session"))?;
            let blend = instance.enumerate_environment_blend_modes(system, VIEW).ok().and_then(|m| m.first().copied()).unwrap_or(xr::EnvironmentBlendMode::OPAQUE);
            // the floor at y 0 (the engine recentres on the head anyway)
            let kinds = session.enumerate_reference_spaces().unwrap_or_default();
            let kind = [xr::ReferenceSpaceType::LOCAL_FLOOR, xr::ReferenceSpaceType::STAGE].into_iter().find(|k| kinds.contains(k)).unwrap_or(xr::ReferenceSpaceType::LOCAL);
            let space = session.create_reference_space(kind, xr::Posef::IDENTITY).map_err(err("space"))?;
            let head = session.create_reference_space(xr::ReferenceSpaceType::VIEW, xr::Posef::IDENTITY).map_err(err("view space"))?;

            // an eye's images: sRGB, so that the compositor shows them as they
            // are (it takes a UNORM image for linear light and encodes it again:
            // space turned grey-blue, everything washed out). The painter's
            // colours are sRGB already, so the GPU's own linear→sRGB conversion
            // is turned off while drawing the eyes (EXT_sRGB_write_control).
            // Without the extension: RGBA8 as before.
            let formats = session.enumerate_swapchain_formats().unwrap_or_default();
            let srgb = eye_srgb_wanted() && formats.contains(&GL_SRGB8_ALPHA8) && rg_gl::gl::has_extension("GL_EXT_sRGB_write_control");
            let order = if srgb { [GL_SRGB8_ALPHA8, GL_RGBA8] } else { [GL_RGBA8, GL_SRGB8_ALPHA8] };
            let format = order.into_iter().find(|f| formats.contains(f)).or(formats.first().copied()).ok_or("no swapchain format")?;
            let srgb = srgb && format == GL_SRGB8_ALPHA8;
            let mut eyes = Vec::new();
            // the eyes draw with 4 samples a pixel where the GPU can (Quest: on
            // the chip, resolved as each tile is written): smooth edges on the
            // ships and shapes against space; the swapchain images stay 1 sample
            let samples = rg_gl::gl::ms_samples(eye_samples_wanted());
            let vcv = instance.enumerate_view_configuration_views(system, VIEW).map_err(err("views"))?;
            let mut mv = None;
            if vcv.len() == 2
                && vcv[0].recommended_image_rect_width == vcv[1].recommended_image_rect_width
                && vcv[0].recommended_image_rect_height == vcv[1].recommended_image_rect_height
                && prop_int(b"debug.rg.multiview\0", 1) != 0
                && rg_gl::gl::has_extension("GL_OVR_multiview2")
                && (samples < 2 || rg_gl::gl::has_extension("GL_OVR_multiview_multisampled_render_to_texture"))
            {
                let (w, h) = (vcv[0].recommended_image_rect_width, vcv[0].recommended_image_rect_height);
                let chain = session
                    .create_swapchain(&xr::SwapchainCreateInfo {
                        create_flags: xr::SwapchainCreateFlags::EMPTY,
                        usage_flags: xr::SwapchainUsageFlags::COLOR_ATTACHMENT | xr::SwapchainUsageFlags::SAMPLED,
                        format,
                        sample_count: 1,
                        width: w,
                        height: h,
                        face_count: 1,
                        array_size: 2,
                        mip_count: 1,
                    })
                    .map_err(err("swapchain"))?;
                let images = chain.enumerate_images().map_err(err("swapchain images"))?;
                let depth = rg_gl::gl::create_texture_array(w as i32, h as i32, 2, rg_gl::gl::DEPTH24_STENCIL8);
                let (mut fbos, mut layers, mut ok) = (Vec::new(), Vec::new(), true);
                let attach = |img: u32, base: i32, n: i32| -> (u32, bool) {
                    let f = rg_gl::gl::create_framebuffer();
                    rg_gl::gl::bind_framebuffer(f);
                    let a = rg_gl::gl::framebuffer_multiview(rg_gl::gl::COLOR_ATTACHMENT0, img, samples, base, n);
                    let b = rg_gl::gl::framebuffer_multiview(rg_gl::gl::DEPTH_STENCIL_ATTACHMENT, depth, samples, base, n);
                    (f, a && b && rg_gl::gl::framebuffer_ok())
                };
                for img in images {
                    let (f, a) = attach(img, 0, 2);
                    let (l0, b) = attach(img, 0, 1);
                    let (l1, c) = attach(img, 1, 1);
                    ok &= a && b && c;
                    fbos.push(f);
                    layers.push([l0, l1]);
                }
                rg_gl::gl::bind_framebuffer(0);
                if ok {
                    xr_log(&format!("VR: both eyes in one pass (multiview), {} x {}, {} samples", w, h, samples));
                    // a test of the right eye's saw-teeth: setprop debug.rg.mvdirect 1 draws
                    // straight into the picture, no tiles (GL_QCOM_binning_control)
                    let qcom = rg_gl::gl::has_extension("GL_QCOM_binning_control");
                    if prop_int(b"debug.rg.mvdirect\0", 0) != 0 {
                        if qcom {
                            unsafe { glHint(0x8FB0, 0x8FB3) };
                        }
                        xr_log(&format!("VR: no tiles (mvdirect) {}", if qcom { "on" } else { "not available" }));
                    }
                    mv = Some(Multiview { chain, fbos, layers, depth, w: w as i32, h: h as i32 });
                } else {
                    xr_log("VR: multiview framebuffers not complete, each eye on its own");
                    for f in fbos.iter().chain(layers.iter().flatten()) {
                        rg_gl::gl::delete_framebuffer(*f);
                    }
                    rg_gl::gl::delete_texture(depth);
                }
            }
            for v in vcv.into_iter().filter(|_| mv.is_none()) {
                let (w, h) = (v.recommended_image_rect_width, v.recommended_image_rect_height);
                let chain = session
                    .create_swapchain(&xr::SwapchainCreateInfo {
                        create_flags: xr::SwapchainCreateFlags::EMPTY,
                        usage_flags: xr::SwapchainUsageFlags::COLOR_ATTACHMENT | xr::SwapchainUsageFlags::SAMPLED,
                        format,
                        sample_count: 1,
                        width: w,
                        height: h,
                        face_count: 1,
                        array_size: 1,
                        mip_count: 1,
                    })
                    .map_err(err("swapchain"))?;
                let images = chain.enumerate_images().map_err(err("swapchain images"))?;
                let mut fbos = Vec::new();
                let mut depth = 0;
                for img in images {
                    let f = rg_gl::gl::create_framebuffer();
                    rg_gl::gl::bind_framebuffer(f);
                    if samples > 1 {
                        rg_gl::gl::framebuffer_texture_ms(img, samples);
                    } else {
                        rg_gl::gl::framebuffer_texture(img);
                    }
                    if depth == 0 {
                        depth = if samples > 1 { rg_gl::gl::create_depth_stencil_ms(w as i32, h as i32, samples) } else { rg_gl::gl::create_depth_stencil(w as i32, h as i32) };
                    } else {
                        rg_gl::gl::attach_depth_stencil(depth);
                    }
                    if !rg_gl::gl::framebuffer_ok() {
                        return Err("an eye's framebuffer is not complete".into());
                    }
                    fbos.push(f);
                }
                rg_gl::gl::bind_framebuffer(0);
                eyes.push(Eye { chain, fbos, depth, w: w as i32, h: h as i32 });
            }

            // the controllers: Touch (Quest), and the simple profile of any headset
            let path = |s: &str| instance.string_to_path(s).map_err(err("path"));
            let (left, right) = (path("/user/hand/left")?, path("/user/hand/right")?);
            let set = instance.create_action_set("rg", "RangerGames", 0).map_err(err("action set"))?;
            let both = [left, right];
            let act = Actions {
                aim: set.create_action("aim", "Aim", &both).map_err(err("action"))?,
                trigger: set.create_action("trigger", "Trigger", &both).map_err(err("action"))?,
                squeeze: set.create_action("squeeze", "Squeeze", &both).map_err(err("action"))?,
                stick: set.create_action("stick", "Stick", &both).map_err(err("action"))?,
                stick_click: set.create_action("stick_click", "Stick press", &both).map_err(err("action"))?,
                a: set.create_action("a", "A / X", &both).map_err(err("action"))?,
                b: set.create_action("b", "B / Y", &both).map_err(err("action"))?,
                menu: set.create_action("menu", "Menu", &both).map_err(err("action"))?,
                buzz: set.create_action("buzz", "Buzz", &both).map_err(err("action"))?,
                set,
            };
            let grip_action: xr::Action<xr::Posef> = act.set.create_action("grip", "Grip", &both).map_err(err("action"))?;
            let mut touch = Vec::new();
            for side in ["left", "right"] {
                let h = |s: &str| path(&format!("/user/hand/{}/{}", side, s));
                touch.push(xr::Binding::new(&act.aim, h("input/aim/pose")?));
                touch.push(xr::Binding::new(&grip_action, h("input/grip/pose")?));
                touch.push(xr::Binding::new(&act.trigger, h("input/trigger/value")?));
                touch.push(xr::Binding::new(&act.squeeze, h("input/squeeze/value")?));
                touch.push(xr::Binding::new(&act.stick, h("input/thumbstick")?));
                touch.push(xr::Binding::new(&act.stick_click, h("input/thumbstick/click")?));
                let (a, b) = if side == "left" { ("input/x/click", "input/y/click") } else { ("input/a/click", "input/b/click") };
                touch.push(xr::Binding::new(&act.a, h(a)?));
                touch.push(xr::Binding::new(&act.b, h(b)?));
                touch.push(xr::Binding::new(&act.buzz, h("output/haptic")?));
            }
            touch.push(xr::Binding::new(&act.menu, path("/user/hand/left/input/menu/click")?));
            instance.suggest_interaction_profile_bindings(path("/interaction_profiles/oculus/touch_controller")?, &touch).map_err(err("Touch bindings"))?;
            let mut simple = Vec::new();
            for side in ["left", "right"] {
                let h = |s: &str| path(&format!("/user/hand/{}/{}", side, s));
                simple.push(xr::Binding::new(&act.aim, h("input/aim/pose")?));
                simple.push(xr::Binding::new(&grip_action, h("input/grip/pose")?));
                simple.push(xr::Binding::new(&act.trigger, h("input/select/click")?));
                simple.push(xr::Binding::new(&act.menu, h("input/menu/click")?));
                simple.push(xr::Binding::new(&act.buzz, h("output/haptic")?));
            }
            // a runtime without the simple profile still has Touch
            let _ = instance.suggest_interaction_profile_bindings(path("/interaction_profiles/khr/simple_controller")?, &simple);
            session.attach_action_sets(&[&act.set]).map_err(err("attach actions"))?;
            let mut hands = Vec::new();
            for (side, p) in [("left", left), ("right", right)] {
                hands.push(Hand {
                    side,
                    path: p,
                    aim: act.aim.create_space(&session, p, xr::Posef::IDENTITY).map_err(err("aim space"))?,
                    grip: grip_action.create_space(&session, p, xr::Posef::IDENTITY).map_err(err("grip space"))?,
                });
            }
            let q = Quest { _activity: activity, instance, session, waiter, stream, space, head, blend, eyes, mv, srgb, act, hands, running: false, events: xr::EventDataBuffer::new(), last: None, mirror: Mirror::default() };
            q.tune();
            Ok(q)
        }

        /// What a Quest runtime offers beyond the core, each where it has it (a
        /// headset without one goes on without): fixed foveation on the eyes'
        /// swapchains, the refresh rate, sustained high CPU and GPU levels, and
        /// this thread marked as the renderer (it runs the game and draws). The
        /// choices go to the log.
        fn tune(&self) {
            let exts = self.instance.exts();
            let sess = self.session.as_raw();
            let mut said: Vec<String> = Vec::new();
            if let Some(ts) = exts.khr_android_thread_settings {
                let r = unsafe { (ts.set_android_application_thread)(sess, xr::sys::AndroidThreadTypeKHR::RENDERER_MAIN, gettid() as u32) };
                said.push(format!("renderer thread {:?}", r));
            }
            if let Some(ps) = exts.ext_performance_settings {
                for (name, d) in [("cpu", xr::sys::PerfSettingsDomainEXT::CPU), ("gpu", xr::sys::PerfSettingsDomainEXT::GPU)] {
                    let r = unsafe { (ps.perf_settings_set_performance_level)(sess, d, xr::sys::PerfSettingsLevelEXT::SUSTAINED_HIGH) };
                    said.push(format!("{} sustained high {:?}", name, r));
                }
            }
            if let (Some(rr), hz) = (exts.fb_display_refresh_rate, refresh_wanted()) {
                let mut n = 0u32;
                let mut rates = [0f32; 16];
                let ok = unsafe { (rr.enumerate_display_refresh_rates)(sess, 0, &mut n, std::ptr::null_mut()) } == xr::sys::Result::SUCCESS
                    && unsafe { (rr.enumerate_display_refresh_rates)(sess, (n as usize).min(16) as u32, &mut n, rates.as_mut_ptr()) } == xr::sys::Result::SUCCESS;
                let rates = &rates[..(n as usize).min(16)];
                // the nearest the headset has
                if let (true, true, Some(&r)) = (ok, hz > 0, rates.iter().min_by(|a, b| (**a - hz as f32).abs().partial_cmp(&(**b - hz as f32).abs()).unwrap_or(std::cmp::Ordering::Equal))) {
                    let res = unsafe { (rr.request_display_refresh_rate)(sess, r) };
                    said.push(format!("{} Hz of {:?}: {:?}", r, rates, res));
                }
            }
            let level = foveation_wanted();
            if let (Some(fv), Some(up), true) = (exts.fb_foveation, exts.fb_swapchain_update_state, level > 0) {
                let mut lv = xr::sys::FoveationLevelProfileCreateInfoFB {
                    ty: xr::sys::FoveationLevelProfileCreateInfoFB::TYPE,
                    next: std::ptr::null_mut(),
                    level: xr::sys::FoveationLevelFB::from_raw(level),
                    vertical_offset: 0.0,
                    dynamic: xr::sys::FoveationDynamicFB::DISABLED,
                };
                let info = xr::sys::FoveationProfileCreateInfoFB { ty: xr::sys::FoveationProfileCreateInfoFB::TYPE, next: &mut lv as *mut _ as *mut c_void };
                let mut profile = <xr::sys::FoveationProfileFB as xr::sys::Handle>::NULL;
                let r = unsafe { (fv.create_foveation_profile)(sess, &info, &mut profile) };
                if r == xr::sys::Result::SUCCESS {
                    for chain in self.eyes.iter().map(|e| &e.chain).chain(self.mv.iter().map(|m| &m.chain)) {
                        let st = xr::sys::SwapchainStateFoveationFB {
                            ty: xr::sys::SwapchainStateFoveationFB::TYPE,
                            next: std::ptr::null_mut(),
                            flags: xr::sys::SwapchainStateFoveationFlagsFB::EMPTY,
                            profile,
                        };
                        let u = unsafe { (up.update_swapchain)(chain.as_raw(), &st as *const _ as *const xr::sys::SwapchainStateBaseHeaderFB) };
                        said.push(format!("foveation {} {:?}", level, u));
                    }
                    // (the swapchains keep the level; the profile is not needed after)
                    unsafe { (fv.destroy_foveation_profile)(profile) };
                } else {
                    said.push(format!("foveation profile {:?}", r));
                }
            }
            if !said.is_empty() {
                xr_log(&said.join(", "));
            }
        }

        /// The session's state changes; false when the app should end.
        fn poll(&mut self) -> Result<bool, String> {
            while let Some(ev) = self.instance.poll_event(&mut self.events).map_err(err("events"))? {
                match ev {
                    xr::Event::SessionStateChanged(e) => match e.state() {
                        xr::SessionState::READY => {
                            self.session.begin(VIEW).map_err(err("begin"))?;
                            self.running = true;
                        }
                        xr::SessionState::STOPPING => {
                            let _ = self.session.end();
                            self.running = false;
                        }
                        xr::SessionState::EXITING | xr::SessionState::LOSS_PENDING => return Ok(false),
                        _ => {}
                    },
                    xr::Event::InstanceLossPending(_) => return Ok(false),
                    _ => {}
                }
            }
            Ok(true)
        }

        fn hands_json(&self, t: xr::Time) -> String {
            let s = &self.session;
            let mut out = Vec::new();
            for h in &self.hands {
                if !self.act.aim.is_active(s, h.path).unwrap_or(false) {
                    continue;
                }
                let aim = h.aim.locate(&self.space, t).map(|l| pose_json(&l)).unwrap_or_else(|_| "null".into());
                if aim == "null" {
                    continue;
                }
                let grip = h.grip.locate(&self.space, t).map(|l| pose_json(&l)).unwrap_or_else(|_| "null".into());
                let f = |a: &xr::Action<f32>| a.state(s, h.path).map(|v| v.current_state).unwrap_or(0.0);
                let b = |a: &xr::Action<bool>| if a.state(s, h.path).map(|v| v.current_state).unwrap_or(false) { 1.0 } else { 0.0 };
                let st = self.act.stick.state(s, h.path).map(|v| v.current_state).unwrap_or(xr::Vector2f { x: 0.0, y: 0.0 });
                // the stick as WebXR gives it: y down
                out.push(format!(
                    r#"{{"side":"{}","aim":{},"grip":{},"buttons":[{},{},{},{},{},{}],"stick":[{},{}]}}"#,
                    h.side,
                    aim,
                    grip,
                    f(&self.act.trigger),
                    f(&self.act.squeeze),
                    b(&self.act.stick_click),
                    b(&self.act.a),
                    b(&self.act.b),
                    b(&self.act.menu),
                    st.x,
                    -st.y
                ));
            }
            format!("[{}]", out.join(","))
        }

        /// The game's rg.xr.pulse calls (taken out of the commands the app gets).
        fn pulses(&self, cmds: &mut Vec<rg_core::host::HostCommand>) {
            cmds.retain(|c| {
                if c.kind != "xr" || c.name != "pulse" {
                    return true;
                }
                let hand = c.args.get("hand").as_str();
                let k = c.args.get("strength").as_num(0.6).clamp(0.0, 1.0) as f32;
                let ms = c.args.get("ms").as_num(60.0).clamp(1.0, 2000.0);
                let vib = xr::HapticVibration::new().amplitude(k).frequency(xr::FREQUENCY_UNSPECIFIED).duration(xr::Duration::from_nanos((ms * 1e6) as i64));
                for h in &self.hands {
                    if hand.is_empty() || hand == "both" || hand == h.side {
                        let _ = self.act.buzz.apply_feedback(&self.session, h.path, &vib);
                    }
                }
                false
            });
        }

        pub(super) fn frame(&mut self, env: &mut JNIEnv) -> Result<i32, String> {
            if !self.poll()? {
                return Ok(-1);
            }
            if !self.running {
                return Ok(0);
            }
            let fs = self.waiter.wait().map_err(err("wait"))?;
            self.stream.begin().map_err(err("begin frame"))?;
            let t = fs.predicted_display_time;
            if !fs.should_render {
                self.stream.end(t, self.blend, &[]).map_err(err("end frame"))?;
                return Ok(0);
            }
            let dt = match self.last {
                Some(l) => ((t.as_nanos() - l.as_nanos()) as f64 / 1e6).clamp(0.0, 100.0),
                None => 11.1,
            };
            self.last = Some(t);
            // a copy of an eye the GPU has finished, to the watchers
            self.mirror.collect();
            let mirror_now = self.mirror.due();
            let _ = self.session.sync_actions(&[(&self.act.set).into()]);
            let (vflags, views) = self.session.locate_views(VIEW, t, &self.space).map_err(err("views"))?;
            // no tracking for this frame (the headset just put on, the room not found
            // yet): the views' turns are not unit quaternions, and the runtime refuses a
            // frame that carries them ("the supplied pose was invalid"), which ended
            // the VR view. Such a frame shows nothing and the game waits for the next.
            let turned = |v: &xr::View| {
                let q = v.pose.orientation;
                let n = q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w;
                let p = v.pose.position;
                n.is_finite() && (n - 1.0).abs() < 0.01 && p.x.is_finite() && p.y.is_finite() && p.z.is_finite()
            };
            if !vflags.contains(xr::ViewStateFlags::ORIENTATION_VALID) || !views.iter().all(turned) {
                self.stream.end(t, self.blend, &[]).map_err(err("end frame"))?;
                return Ok(0);
            }
            let head = self.head.locate(&self.space, t).map(|l| pose_json(&l)).unwrap_or_else(|_| "null".into());
            let vs: Vec<String> = views
                .iter()
                .map(|v| {
                    let (p, q, f) = (v.pose.position, v.pose.orientation, v.fov);
                    format!(
                        r#"{{"p":[{},{},{}],"q":[{},{},{},{}],"t":[{},{},{},{}]}}"#,
                        p.x, p.y, p.z, q.x, q.y, q.z, q.w,
                        (-f.angle_left).tan(), f.angle_right.tan(), f.angle_up.tan(), (-f.angle_down).tan()
                    )
                })
                .collect();
            let input = format!(r#"{{"views":[{}],"head":{},"hands":{}}}"#, vs.join(","), head, self.hands_json(t));
            // the game's frame, as Engine.frame does it, the buzzes taken out
            // meshes on the GPU unless `adb shell setprop debug.rg.gpumesh 0` (to compare)
            let gpu_meshes = prop_int(b"debug.rg.gpumesh\0", 1) != 0;
            let mut cmds = with(|e| {
                e.gpu_meshes = gpu_meshes;
                e.xr_input(&input);
                let _ = e.frame(dt);
                e.take_host_commands()
            });
            self.pulses(&mut cmds);
            with(|e| {
                e.commands.extend(cmds);
                publish(e);
            });
            // the panel: the game's 2D view, about 2.5 pixels a game unit
            {
                let mut host = JniGlHost { env: &mut *env, strings: None };
                with_ref(|e| {
                    let (gw, gh) = (e.ui.width.max(1.0), e.ui.height.max(1.0));
                    let k = (2048.0 / gw.max(gh)).min(2.5);
                    let (w, h) = ((gw * k).round() as i32, (gh * k).round() as i32);
                    let v = rg_gl::View { scale: 1.0, x: 0.0, y: 0.0, w: gw as f32, h: gh as f32, density: w as f32 / gw as f32, width: w, height: h };
                    GL.with(|gl| gl.borrow_mut().render_panel(&mut host, &e.draw.nums, &e.draw.strings, &e.scene.tris, &v));
                });
            }
            if self.mv.is_some() {
                return self.frame_multiview(env, t, &views, mirror_now);
            }
            let n = with(|e| e.xr_eyes()).min(views.len()).min(self.eyes.len());
            let rects: Vec<(i32, i32)> = (0..n).map(|i| eye_rect(views[i].fov, self.eyes[i].w, self.eyes[i].h)).collect();
            for i in 0..n {
                let eye = &mut self.eyes[i];
                let idx = eye.chain.acquire_image().map_err(err("acquire"))? as usize;
                eye.chain.wait_image(xr::Duration::INFINITE).map_err(err("wait image"))?;
                let (fbo, (w, h)) = (eye.fbos[idx], rects[i]);
                if eye_pass(env, i, fbo, w, h, self.srgb) && i == 0 && mirror_now {
                    self.mirror.capture(fbo, w, h, self.srgb);
                }
                eye.chain.release_image().map_err(err("release"))?;
            }
            if n == 0 {
                self.stream.end(t, self.blend, &[]).map_err(err("end frame"))?;
                return Ok(1);
            }
            let pv: Vec<xr::CompositionLayerProjectionView<xr::OpenGlEs>> = (0..n)
                .map(|i| {
                    let e = &self.eyes[i];
                    xr::CompositionLayerProjectionView::new().pose(views[i].pose).fov(views[i].fov).sub_image(
                        xr::SwapchainSubImage::new()
                            .swapchain(&e.chain)
                            .image_array_index(0)
                            .image_rect(xr::Rect2Di { offset: xr::Offset2Di { x: 0, y: 0 }, extent: xr::Extent2Di { width: rects[i].0, height: rects[i].1 } }),
                    )
                })
                .collect();
            let layer = xr::CompositionLayerProjection::new().space(&self.space).views(&pv);
            self.stream.end(t, self.blend, &[&layer]).map_err(err("end frame"))?;
            Ok(1)
        }
        /// Both eyes into one two-layer image: in one pass when the eyes allow it
        /// (OVR_multiview2), otherwise each eye into its own layer.
        fn frame_multiview(&mut self, env: &mut JNIEnv, t: xr::Time, views: &[xr::View], mirror_now: bool) -> Result<i32, String> {
            let Quest { mv, stream, mirror, srgb, blend, space, .. } = self;
            let (srgb, blend) = (*srgb, *blend);
            let Some(mv) = mv.as_mut() else { return Ok(0) };
            let n = with(|e| e.xr_eyes()).min(views.len()).min(2);
            if n == 0 {
                stream.end(t, blend, &[]).map_err(err("end frame"))?;
                return Ok(1);
            }
            let rects: Vec<(i32, i32)> = (0..n).map(|i| eye_rect(views[i].fov, mv.w, mv.h)).collect();
            let idx = mv.chain.acquire_image().map_err(err("acquire"))? as usize;
            mv.chain.wait_image(xr::Duration::INFINITE).map_err(err("wait image"))?;
            let one = n == 2 && rects[0] == rects[1] && GL.with(|gl| gl.borrow_mut().multiview_ok());
            // finding the right eye's saw-teeth: setprop debug.rg.mvskip <bits> leaves out of the
            // multiview pass 1 the triangles, 2 the panel, 4 what is over it, 8 the GPU
            // particles, 16 the meshes with a shader hook, 32 the other GPU meshes; 64 paints
            // each eye on its own into its layer instead
            let skip = prop_int(b"debug.rg.mvskip\0", 0);
            let pair = if one && skip & 64 == 0 { with(|e| e.xr_eye_multiview(0).zip(e.xr_eye_multiview(1))) } else { None };
            if let Some((mut a, mut c)) = pair {
                if skip != 0 {
                    for q in [&mut a, &mut c] {
                        if skip & 1 != 0 {
                            q.tris.clear();
                        }
                        if skip & 2 != 0 {
                            q.panel = None;
                        }
                        if skip & 4 != 0 {
                            q.over.clear();
                        }
                        q.gdraws.retain(|d| {
                            let bit = if d.parts.is_some() { 8 } else if d.hook { 16 } else { 32 };
                            skip & bit == 0
                        });
                    }
                }
                let (fbo, (w, h)) = (mv.fbos[idx], rects[0]);
                if srgb {
                    rg_gl::gl::disable(GL_FRAMEBUFFER_SRGB_EXT);
                }
                let mut host = JniGlHost { env: &mut *env, strings: None };
                GL.with(|gl| {
                    let mut gl = gl.borrow_mut();
                    gl.upload_gdraw_pictures(&mut host, &[&a.gdraws, &c.gdraws]);
                    gl.render_eyes_multiview(fbo, [0, 0, w, h], &[mv_frame(&a), mv_frame(&c)], [0.0, 0.0, 0.0, 1.0]);
                });
                finish_eye(fbo, srgb);
                if mirror_now {
                    mirror.capture(mv.layers[idx][0], w, h, srgb);
                }
            } else {
                for i in 0..n {
                    let (fbo, (w, h)) = (mv.layers[idx][i], rects[i]);
                    if eye_pass(env, i, fbo, w, h, srgb) && i == 0 && mirror_now {
                        mirror.capture(fbo, w, h, srgb);
                    }
                }
            }
            mv.chain.release_image().map_err(err("release"))?;
            let pv: Vec<xr::CompositionLayerProjectionView<xr::OpenGlEs>> = (0..n)
                .map(|i| {
                    xr::CompositionLayerProjectionView::new().pose(views[i].pose).fov(views[i].fov).sub_image(
                        xr::SwapchainSubImage::new()
                            .swapchain(&mv.chain)
                            .image_array_index(i as u32)
                            .image_rect(xr::Rect2Di { offset: xr::Offset2Di { x: 0, y: 0 }, extent: xr::Extent2Di { width: rects[i].0, height: rects[i].1 } }),
                    )
                })
                .collect();
            let layer = xr::CompositionLayerProjection::new().space(&*space).views(&pv);
            stream.end(t, blend, &[&layer]).map_err(err("end frame"))?;
            Ok(1)
        }
    }

    /// One eye painted on its own into `fbo` (w × h): false when the eye shows nothing.
    fn eye_pass(env: &mut JNIEnv, i: usize, fbo: u32, w: i32, h: i32, srgb: bool) -> bool {
        if !with(|e| e.xr_eye(i)) {
            return false;
        }
        if srgb {
            rg_gl::gl::disable(GL_FRAMEBUFFER_SRGB_EXT);
        }
        // read only while painting: the host's globes read files (Engine.read)
        let mut host = JniGlHost { env: &mut *env, strings: None };
        with_ref(|e| {
            let (uw, uh) = e.xr_eye_size(i);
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
                gl.render_eye(fbo, [0, 0, w, h], (uw as f32, uh as f32), &e.scene.tris, e.xr_panel.as_deref(), &e.xr_over, [0.0, 0.0, 0.0, 1.0], stream)
            });
        });
        finish_eye(fbo, srgb);
        true
    }

    /// The samples are averaged into the image as the framebuffer is left.
    fn finish_eye(fbo: u32, srgb: bool) {
        rg_gl::gl::bind_framebuffer(fbo);
        rg_gl::gl::discard_depth_stencil();
        rg_gl::gl::bind_framebuffer(0);
        if srgb {
            rg_gl::gl::enable(GL_FRAMEBUFFER_SRGB_EXT);
        }
    }

    /// Each eye's part of a w × h image with square pixels for its field of
    /// view (the painter has one scale for x and y).
    fn eye_rect(f: xr::Fovf, w: i32, h: i32) -> (i32, i32) {
        let a = ((f.angle_up.tan() - f.angle_down.tan()) / (f.angle_right.tan() - f.angle_left.tan())).max(1e-3) as f64;
        let eh = (w as f64 * a).round() as i32;
        if eh <= h { (w, eh.max(1)) } else { (((h as f64 / a).round() as i32).max(1), h) }
    }

    fn mv_frame(q: &rg_engine::XrEyeFrame) -> rg_gl::MvEyeFrame<'_> {
        rg_gl::MvEyeFrame { units: q.units, tris: &q.tris, panel: q.panel.as_deref(), over: &q.over, gdraws: &q.gdraws, genv: &q.genv, env: &q.menv, cam: q.cam }
    }

    impl Drop for Quest {
        fn drop(&mut self) {
            self.mirror.free();
            if let Some(m) = &self.mv {
                for f in m.fbos.iter().chain(m.layers.iter().flatten()) {
                    rg_gl::gl::delete_framebuffer(*f);
                }
                rg_gl::gl::delete_texture(m.depth);
            }
            for e in &self.eyes {
                for f in &e.fbos {
                    rg_gl::gl::delete_framebuffer(*f);
                }
                rg_gl::gl::delete_renderbuffer(e.depth);
            }
        }
    }
}

/// the mirror between the game thread (which copies an eye) and Remote.java's
/// threads (which ask for it and take it)
#[cfg(target_os = "android")]
struct MirrorShared {
    wanted: Option<std::time::Instant>,
    frame: Option<Vec<u8>>,
}
#[cfg(target_os = "android")]
static MIRROR: std::sync::Mutex<MirrorShared> = std::sync::Mutex::new(MirrorShared { wanted: None, frame: None });

/// Someone watches the headset's view (any thread): the eye is copied for 1.5 s.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_fi_rangergames_Engine_mirrorWant(_env: JNIEnv, _c: JClass) {
    if let Ok(mut m) = MIRROR.lock() {
        m.wanted = Some(std::time::Instant::now());
    }
}

/// The newest copy of the eye (any thread), or null: width, height, RGBA.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_fi_rangergames_Engine_mirrorTake<'a>(env: JNIEnv<'a>, _c: JClass) -> jni::sys::jbyteArray {
    let f = MIRROR.lock().ok().and_then(|mut m| m.frame.take());
    match f {
        Some(b) => env.byte_array_from_slice(&b).map(|a| a.into_raw()).unwrap_or(std::ptr::null_mut()),
        None => std::ptr::null_mut(),
    }
}

#[cfg(target_os = "android")]
thread_local! {
    static QUEST: RefCell<Option<quest::Quest>> = const { RefCell::new(None) };
}

#[cfg(target_os = "android")]
fn xr_log(e: &str) {
    LOG.with(|b| {
        let mut b = b.borrow_mut();
        if !b.is_empty() {
            b.push('\n');
        }
        b.push_str("VR: ");
        b.push_str(e);
    });
}

/// Starts OpenXR in the current GL context (the game thread's); false when
/// there is no headset (Engine.log() says why).
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_fi_rangergames_Engine_xrStart(mut env: JNIEnv, _c: JClass, activity: jni::objects::JObject) -> jboolean {
    match quest::Quest::start(&mut env, &activity) {
        Ok(q) => {
            xr_log(if q.srgb_eyes() { "eyes sRGB (write conversion off)" } else { "eyes RGBA8" });
            QUEST.with(|s| *s.borrow_mut() = Some(q));
            // the game shows in the headset from the start: a panel in a room
            with(|e| e.xr_input(r#"{"event":"caps","vr":true,"always":true}"#));
            1
        }
        Err(e) => {
            xr_log(&e);
            0
        }
    }
}

/// One headset frame (the game's frame in it): 1 drawn, 0 waiting, -1 the end.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_fi_rangergames_Engine_xrFrame(mut env: JNIEnv, _c: JClass) -> jint {
    let taken = QUEST.with(|s| s.borrow_mut().take());
    let Some(mut q) = taken else { return -1 };
    let r = match q.frame(&mut env) {
        Ok(r) => r,
        Err(e) => {
            xr_log(&e);
            -1
        }
    };
    QUEST.with(|s| *s.borrow_mut() = Some(q));
    r
}

#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_fi_rangergames_Engine_xrStop(_env: JNIEnv, _c: JClass) {
    QUEST.with(|s| s.borrow_mut().take());
}
