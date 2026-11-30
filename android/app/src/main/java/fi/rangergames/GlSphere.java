// SPDX-License-Identifier: AGPL-3.0-or-later
package fi.rangergames;

import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLSurface;
import android.opengl.GLES30;
import android.util.Log;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Textured globes (draw kind 8) on the phone's GPU with the web's shader
 * (shaders/globe/globe.fs, from the engine: Engine.shader): the same picture as on the web, with real
 * heights close by and the detail pictures.
 *
 * The 2D view is a Canvas over the 3D view, so the globes are drawn in an
 * offscreen GLES 3.0 context of the game thread and read back into a bitmap
 * that the Canvas draws in its place among the other commands. Globes that
 * come one after another in the stream (a planet's ball and its detail
 * pictures) are drawn into one picture and read back once.
 */
final class GlSphere {
    private static final String TAG = "RangerGames";
    // uv 0..1 over the box, y down as on the Canvas; drawn upside down so the
    // rows read back come top row first, as a Bitmap wants them
    private static final String VS = "#version 300 es\nin vec2 a; out vec2 uv; out vec3 wpos; void main() { uv = a; wpos = vec3(0.0); gl_Position = vec4(a.x * 2.0 - 1.0, a.y * 2.0 - 1.0, 0.0, 1.0); }";
    // The edge pass before the readback: where the picture's coverage (alpha)
    // steps, between ground and sky, the pixel is blurred along the edge
    // (9 pixels, weights 1..5..1), so a step of a few pixels becomes a ramp;
    // elsewhere the pixel as it is. Cheaper than multisampling (one pass of
    // five reads a pixel), and it also smooths the steps the upscaled picture
    // would show.
    static final String EDGE_FS = "#version 300 es\nprecision mediump float; uniform sampler2D t; out vec4 o;" +
            "vec4 at(ivec2 q) { return texelFetch(t, q, 0); }" +
            "void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec4 c = at(p);" +
            "  vec2 g = vec2(at(p + ivec2(1, 0)).a - at(p - ivec2(1, 0)).a, at(p + ivec2(0, 1)).a - at(p - ivec2(0, 1)).a);" +
            "  if (max(abs(g.x), abs(g.y)) < 0.25) { o = c; return; }" +
            "  vec2 tg = normalize(vec2(-g.y, g.x)); vec4 s = c * 5.0; float w = 5.0;" +
            "  for (int i = 1; i <= 4; i++) { float k = float(5 - i); ivec2 d = ivec2(round(tg * float(i))); s += k * (at(p + d) + at(p - d)); w += 2.0 * k; }" +
            "  o = s / w; }";
    // The ground close by as a mesh (meshM 1 in the shader): rings round the
    // point under the eye at angles growing by a constant factor, spokes over
    // the side the camera looks to, each corner lifted to the ground's height
    // with the shader's own ground(). Prepended: the fragment shader's
    // functions (shape, bumps, lonlat...), see meshVs().
    // a = (ring, spoke); mgrid = (rings, spokes, first ring's angle, growth);
    // mspoke = (azimuth of the middle spoke, half the fan); mclip = (nearest
    // depth, 1 / log(farthest / nearest)); mcullM 1: keep only round the
    // window mcull (and within 0.18 rad of the point under the eye, where the
    // windows fade out), 2: leave out the inside of the hole mcull (only
    // within 0.10 rad, where the windows are whole)
    private static final String MESH_MAIN = "uniform vec4 mgrid, mcull; uniform vec2 mspoke, mclip; uniform float mcullM;\n" +
            "void main() {\n" +
            "  vec3 e = normalize(eye); vec3 E = normalize(vec3(-e.y, e.x, 0.0) + vec3(1e-6, 0.0, 0.0)); vec3 N = cross(e, E);\n" +
            "  float ang = a.x < 0.5 ? 0.0 : mgrid.z * pow(mgrid.w, a.x - 1.0);\n" +
            "  float ph = mspoke.x - mspoke.y + 2.0 * mspoke.y * a.y / mgrid.y;\n" +
            "  vec3 dir = cos(ang) * e + sin(ang) * (cos(ph) * E + sin(ph) * N);\n" +
            // a corner farther than a cell from the window (or inside the hole by more) is left out: its triangles lie wholly outside
            "  bool cut = false;\n" +
            "  if (mcullM > 0.5) { float cell = 1.5 * max(ang, mgrid.z) * max(mgrid.w - 1.0, 2.0 * mspoke.y / mgrid.y) + 1e-5;\n" +
            "    vec2 w = lonlat(dir); float mu = cell / 6.2831853 / max(0.02, sqrt(1.0 - dir.z * dir.z)), mv = cell / 3.1415927;\n" +
            "    float uw = w.x;\n" +
            "    if (mcullM < 1.5) { if (uw < mcull.x - mu) uw += 1.0; else if (uw > mcull.z + mu) uw -= 1.0;\n" +
            "      cut = uw < mcull.x - mu || uw > mcull.z + mu || w.y < mcull.y - mv || w.y > mcull.w + mv || ang - cell > 0.18; }\n" +
            "    else { if (uw < mcull.x) uw += 1.0; else if (uw > mcull.z) uw -= 1.0;\n" +
            "      cut = uw > mcull.x + mu && uw < mcull.z - mu && w.y > mcull.y + mv && w.y < mcull.w - mv && ang + cell < 0.10; } }\n" +
            // the corners slide over the ground as the eye moves: bumps shorter than two cells would jump from frame to
            // frame (the ground "flowed" on rough ground towards the horizon), so they fade out by the cell's size
            // (the shading still has them all)
            "  float cs = max(ang, mgrid.z) * max(mgrid.w - 1.0, 2.0 * mspoke.y / mgrid.y);\n" +
            "  float nw = clamp(log2(1.0 / (hfreq * 4.0 * cs)) / log2(2.03) + 1.0, 1.0, 9.0);\n" +
            "  float h = groundF(dir, min(octsAF(length(dir - eye) / focal), nw));\n" +
            "  wpos = dir * h; uv = vec2(0.0);\n" +
            "  vec3 rel = wpos - eye; vec3 v = vec3(dot(rel, rgt), dot(rel, upv), dot(rel, fwd));\n" +
            "  float cx = ((view.x * 0.5 - box.x) * v.z + focal * v.x) / box.z * 2.0 - v.z;\n" +
            "  float cy = ((view.y * 0.5 - box.y) * v.z - focal * v.y) / box.w * 2.0 - v.z;\n" +
            // depth by the log of the distance: from metres to the horizon in 24 bits
            "  float zl = log(max(v.z, mclip.x) / mclip.x) * mclip.y;\n" +
            "  gl_Position = cut ? vec4(0.0, 0.0, 2.0, 1.0) : vec4(cx, cy, (zl * 2.0 - 1.0) * v.z, v.z);\n" +
            "}\n";
    private static final int RINGS = 96, SPOKES = 160;
    private static final String[] MNAMES = {"mgrid", "mspoke", "mclip", "mcull", "mcullM"};
    private static final int MGRID = 0, MSPOKE = 1, MCLIP = 2, MCULL = 3, MCULLM = 4;
    private static final String[] NAMES = {"tex", "ltex", "eye", "rgt", "upv", "fwd", "sun", "airc", "box", "view", "focal", "night", "lit", "win", "useWin", "air", "lgain", "useL", "relief", "htex", "gtex", "useH", "hlo", "hhi", "hamp", "nearM", "hrel", "hfreq", "crat", "mapAz", "mapK", "useHole", "hole", "lite", "meshM", "dtex", "useD", "rctex", "ratex", "useR", "rIn", "rOut", "flowA", "flowPh", "vinfo", "vtx", "vamp", "hot", "hotk", "star", "spots", "eyeL", "eyeK", "dust", "glint", "seaG", "scat", "smie", "rego", "lod", "dbgOff", "useCut", "cut"};
    private static final int TEX = 0, LTEX = 1, EYE = 2, RGT = 3, UPV = 4, FWD = 5, SUN = 6, AIRC = 7, BOX = 8, VIEW = 9, FOCAL = 10, NIGHT = 11, LIT = 12, WIN = 13, USEWIN = 14, AIR = 15, LGAIN = 16, USEL = 17, RELIEF = 18, HTEX = 19, GTEX = 20, USEH = 21, HLO = 22, HHI = 23, HAMP = 24, NEARM = 25, HREL = 26, HFREQ = 27, CRAT = 28, MAPAZ = 29, MAPK = 30, USEHOLE = 31, HOLE = 32, LITE = 33, MESHM = 34, DTEX = 35, USED = 36, RCTEX = 37, RATEX = 38, USER = 39, RIN = 40, ROUT = 41, FLOWA = 42, FLOWPH = 43, VINFO = 44, VTX = 45, VAMP = 46, HOT = 47, HOTK = 48, STAR = 49, SPOTS = 50, EYEL = 51, EYEK = 52, DUST = 53, GLINT = 54, SEAG = 55, SCAT = 56, SMIE = 57, REGO = 58, LODU = 59, DBGOFF = 60, USECUT = 61, CUT = 62;
    /** the pictures on the GPU, the least recently used dropped past this many bytes */
    private static final long TEXTURE_BUDGET = 160L * 1024 * 1024;

    private EGLDisplay display = EGL14.EGL_NO_DISPLAY;
    private EGLContext context = EGL14.EGL_NO_CONTEXT;
    private EGLSurface surface = EGL14.EGL_NO_SURFACE;
    private int prog, vbo, fbo, target, maxTex = 2048;
    private int fbW, fbH, depth;
    // drawn 4 samples a pixel (msFbo), then resolved into fbo: the mesh's edge at the horizon smooth
    private int msFbo, msColor, msDepth, samples, maxSamples, msW, msH;
    /** samples a pixel wanted: adb shell setprop debug.rg.glmsaa 0, 2 or 4 (0 by default: the shader fades the horizon band to black instead, 2 costs ~4 ms) */
    int msaa = 0;
    /** the edge pass on (adb shell setprop debug.rg.gledge 0: off, for comparing) */
    boolean edge = true;
    /** the shader's cheaper ground: 2 (default) without the fine bumps, 1 with their slope towards the sun only (+10 ms at 5 km on the test tablet), 0 everything, adb shell setprop debug.rg.gllite */
    float lite = 2;
    /** parts of the ground close by left out, for measuring (globe.fs dbgOff bits): adb shell setprop debug.rg.gloff, 0 by default */
    int gloff = 0;
    // the edge pass: its program, and the picture it writes (read back instead of fbo's)
    private int progEdge, fbo2, target2, f2W, f2H;
    private final int[] u = new int[NAMES.length];
    // the mesh program (its own uniform locations), its grid and triangles; 0 when it did not build
    private int progMesh, meshVbo, meshIbo, meshCount;
    private final int[] um = new int[NAMES.length], mu = new int[MNAMES.length];
    boolean ok;
    /** the mesh close by in use (adb shell setprop debug.rg.glmesh 0: rays instead, for comparing) */
    boolean meshOn = true;
    /** set by Painter while a detail picture of the batch is still decoding: the ball leaves no hole for it */
    boolean noHole;

    private static final class Tex {
        int id;
        long bytes;
        // the frame that last drew with it: never dropped in that frame or the one before
        long used;
    }
    private long frameNo;

    private long texBytes;
    private final LinkedHashMap<String, Tex> textures = new LinkedHashMap<>(32, 0.75f, true);

    private ByteBuffer pixels = ByteBuffer.allocateDirect(4);
    private int stN, stFrames;

    /** the end of a frame (for the pictures-a-frame count in the log) */
    void frameDone() {
        stFrames++;
        frameNo++;
    }
    private long stPx, stDraw, stRead, stCopy;
    // the read pictures go round a ring, as in Painter: the hardware canvas
    // reads a bitmap later, on its own thread
    private final Bitmap[] ring = new Bitmap[4];
    private int ringNext;

    /**
     * In the context the app paints everything with (GlCtx, current on this
     * thread): no context of its own, and endTexture() leaves the picture in a
     * texture for that painting, with no reading back.
     */
    private boolean shared;

    boolean initShared(AssetManager assets) {
        shared = true;
        return init(assets);
    }

    /** Makes the context current on this thread; false (and ok false) when the phone has no GLES 3.0. */
    boolean init(AssetManager assets) {
        try {
            String fs = Engine.shader("globe/globe.fs", "");
            if (fs == null) throw new IllegalStateException("no globe shader");
            if (!shared) {
            display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
            int[] ver = new int[2];
            if (!EGL14.eglInitialize(display, ver, 0, ver, 1)) throw new IllegalStateException("eglInitialize");
            int[] attrs = {EGL14.EGL_RENDERABLE_TYPE, 0x40 /* EGL_OPENGL_ES3_BIT_KHR */, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
                    EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8, EGL14.EGL_NONE};
            EGLConfig[] cfg = new EGLConfig[1];
            int[] nc = new int[1];
            if (!EGL14.eglChooseConfig(display, attrs, 0, cfg, 0, 1, nc, 0) || nc[0] < 1) throw new IllegalStateException("no GLES 3 config");
            context = EGL14.eglCreateContext(display, cfg[0], EGL14.EGL_NO_CONTEXT, new int[] {EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE}, 0);
            if (context == EGL14.EGL_NO_CONTEXT) throw new IllegalStateException("eglCreateContext");
            surface = EGL14.eglCreatePbufferSurface(display, cfg[0], new int[] {EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE}, 0);
            if (!EGL14.eglMakeCurrent(display, surface, surface, context)) throw new IllegalStateException("eglMakeCurrent");
            }
            prog = linkRay(fs, u);
            int[] st = new int[1];
            int[] ids = new int[1];
            GLES30.glGenBuffers(1, ids, 0);
            vbo = ids[0];
            GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo);
            float[] quad = {0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1};
            FloatBuffer fb = ByteBuffer.allocateDirect(quad.length * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
            fb.put(quad).position(0);
            GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, quad.length * 4, fb, GLES30.GL_STATIC_DRAW);
            GLES30.glEnableVertexAttribArray(0);
            GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 0, 0);
            GLES30.glGenFramebuffers(1, ids, 0);
            fbo = ids[0];
            GLES30.glGenRenderbuffers(1, ids, 0);
            depth = ids[0];
            GLES30.glGetIntegerv(GLES30.GL_MAX_SAMPLES, ids, 0);
            maxSamples = ids[0];
            samples = Math.min(msaa, maxSamples);
            if (maxSamples > 1) {
                int[] m = new int[3];
                GLES30.glGenFramebuffers(1, m, 0);
                GLES30.glGenRenderbuffers(2, m, 1);
                msFbo = m[0];
                msColor = m[1];
                msDepth = m[2];
            }
            GLES30.glGenTextures(1, ids, 0);
            target = ids[0];
            GLES30.glGetIntegerv(GLES30.GL_MAX_TEXTURE_SIZE, ids, 0);
            maxTex = Math.min(4096, Math.max(2048, ids[0]));
            GLES30.glUseProgram(prog);
            try {
                progEdge = GLES30.glCreateProgram();
                GLES30.glAttachShader(progEdge, shader(GLES30.GL_VERTEX_SHADER, VS));
                GLES30.glAttachShader(progEdge, shader(GLES30.GL_FRAGMENT_SHADER, EDGE_FS));
                GLES30.glBindAttribLocation(progEdge, 0, "a");
                GLES30.glLinkProgram(progEdge);
                GLES30.glGetProgramiv(progEdge, GLES30.GL_LINK_STATUS, st, 0);
                if (st[0] == 0) throw new IllegalStateException(GLES30.glGetProgramInfoLog(progEdge));
                GLES30.glUseProgram(progEdge);
                GLES30.glUniform1i(GLES30.glGetUniformLocation(progEdge, "t"), 4);
                int[] e2 = new int[2];
                GLES30.glGenFramebuffers(1, e2, 0);
                GLES30.glGenTextures(1, e2, 1);
                fbo2 = e2[0];
                target2 = e2[1];
                GLES30.glUseProgram(prog);
            } catch (Throwable t) {
                Log.w(TAG, "GL globes: no edge pass: " + t.getMessage());
                progEdge = 0;
            }
            try {
                buildMesh(fs);
            } catch (Throwable t) {
                Log.w(TAG, "GL globes: no mesh close by (rays instead): " + t.getMessage());
                progMesh = 0;
            }
            base = new Progs();
            base.prog = prog;
            base.progMesh = progMesh;
            System.arraycopy(u, 0, base.u, 0, u.length);
            System.arraycopy(um, 0, base.um, 0, um.length);
            System.arraycopy(mu, 0, base.mu, 0, mu.length);
            ok = GLES30.glGetError() == GLES30.GL_NO_ERROR;
            Log.i(TAG, "GL globes: " + (ok ? "on" : "GL error") + ", " + GLES30.glGetString(GLES30.GL_RENDERER) + ", max texture " + maxTex + (progMesh != 0 ? ", mesh close by" : ""));
        } catch (Throwable t) {
            Log.w(TAG, "GL globes off (software globes): " + t.getMessage());
            ok = false;
        }
        return ok;
    }

    /** The ray program of a globe stage: linked, its uniforms' locations in L, its samplers on their units. */
    private static int linkRay(String fs, int[] L) {
        int pr = GLES30.glCreateProgram();
        GLES30.glAttachShader(pr, shader(GLES30.GL_VERTEX_SHADER, VS));
        GLES30.glAttachShader(pr, shader(GLES30.GL_FRAGMENT_SHADER, fs));
        GLES30.glBindAttribLocation(pr, 0, "a");
        GLES30.glLinkProgram(pr);
        int[] st = new int[1];
        GLES30.glGetProgramiv(pr, GLES30.GL_LINK_STATUS, st, 0);
        if (st[0] == 0) throw new IllegalStateException("link: " + GLES30.glGetProgramInfoLog(pr));
        for (int k = 0; k < NAMES.length; k++) L[k] = GLES30.glGetUniformLocation(pr, NAMES[k]);
        GLES30.glUseProgram(pr);
        GLES30.glUniform1i(L[TEX], 0);
        GLES30.glUniform1i(L[LTEX], 1);
        GLES30.glUniform1i(L[HTEX], 2);
        GLES30.glUniform1i(L[GTEX], 3);
        // a detail window's own heights on unit 5 (4 is the edge pass's)
        GLES30.glUniform1i(L[DTEX], 5);
        // the shader's cheaper rays close by (fewer steps, no finest bumps), for a phone's GPU
        GLES30.glUniform1f(L[LITE], 1);
        return pr;
    }

    /** The mesh program of a globe stage (meshVs + the stage), its locations in L and M. */
    private static int linkMesh(String fs, int[] L, int[] M) {
        int pr = GLES30.glCreateProgram();
        GLES30.glAttachShader(pr, shader(GLES30.GL_VERTEX_SHADER, meshVs(fs)));
        GLES30.glAttachShader(pr, shader(GLES30.GL_FRAGMENT_SHADER, fs));
        GLES30.glBindAttribLocation(pr, 0, "a");
        GLES30.glLinkProgram(pr);
        int[] st = new int[1];
        GLES30.glGetProgramiv(pr, GLES30.GL_LINK_STATUS, st, 0);
        if (st[0] == 0) throw new IllegalStateException("mesh link: " + GLES30.glGetProgramInfoLog(pr));
        for (int k = 0; k < NAMES.length; k++) L[k] = GLES30.glGetUniformLocation(pr, NAMES[k]);
        for (int k = 0; k < MNAMES.length; k++) M[k] = GLES30.glGetUniformLocation(pr, MNAMES[k]);
        GLES30.glUseProgram(pr);
        GLES30.glUniform1i(L[TEX], 0);
        GLES30.glUniform1i(L[LTEX], 1);
        GLES30.glUniform1i(L[HTEX], 2);
        GLES30.glUniform1i(L[GTEX], 3);
        GLES30.glUniform1i(L[DTEX], 5);
        GLES30.glUniform1f(L[LITE], 1);
        GLES30.glUniform1f(L[MESHM], 1);
        return pr;
    }

    /** a globe stage's programs and their uniforms' locations: the engine's own (base) or a game's */
    private static final class Progs {
        int prog, progMesh;
        final int[] u = new int[NAMES.length], um = new int[NAMES.length], mu = new int[MNAMES.length];
    }
    private Progs base;
    private final HashMap<String, Progs> games = new HashMap<>();
    // the next draw's game surface shader (rg.shader kind "surface"): its key ("" none), uniforms, time
    private String gameKey = "", gameUnis = "";
    private float gameTime;

    /** A game's surface shader for the next draw (Painter, from the header's slots 9-11). */
    void game(String key, String unis, float time) {
        gameKey = key == null ? "" : key;
        gameUnis = unis == null ? "" : unis;
        gameTime = time;
    }

    /** a game's globe stage built once by key; null (and its error in the game's log) when it fails */
    private Progs gameProgs(String key) {
        if (games.containsKey(key)) return games.get(key);
        // an older version of the same shader (rg.shader again with a changed file): dropped
        String name = key.contains("#") ? key.substring(0, key.indexOf('#') + 1) : key;
        for (Iterator<Map.Entry<String, Progs>> it = games.entrySet().iterator(); it.hasNext(); ) {
            Map.Entry<String, Progs> e = it.next();
            if (e.getKey().startsWith(name) && e.getValue() != null) {
                GLES30.glDeleteProgram(e.getValue().prog);
                if (e.getValue().progMesh != 0) GLES30.glDeleteProgram(e.getValue().progMesh);
                it.remove();
            }
        }
        String path = "game:" + key;
        Progs g = null;
        String fs = Engine.shader(path, "");
        if (fs != null) {
            int f = GLES30.glCreateShader(GLES30.GL_FRAGMENT_SHADER);
            GLES30.glShaderSource(f, fs);
            GLES30.glCompileShader(f);
            int[] st = new int[1];
            GLES30.glGetShaderiv(f, GLES30.GL_COMPILE_STATUS, st, 0);
            if (st[0] == 0) {
                Log.w(TAG, Engine.shaderError(path, "", GLES30.glGetShaderInfoLog(f)));
            } else {
                try {
                    g = new Progs();
                    g.prog = linkRay(fs, g.u);
                    if (base.progMesh != 0) {
                        try {
                            g.progMesh = linkMesh(fs, g.um, g.mu);
                        } catch (Throwable t) {
                            Log.w(TAG, "GL globes: shader " + key + ": no mesh close by: " + t.getMessage());
                        }
                    }
                } catch (Throwable t) {
                    Log.w(TAG, "GL globes: shader " + key + ": " + t.getMessage());
                    g = null;
                }
            }
            GLES30.glDeleteShader(f);
        }
        games.put(key, g);
        return g;
    }

    /** The programs of the next draw: a game's (when it built, with a mesh where the engine's has one) or the engine's. */
    private void useProgs() {
        Progs g = base;
        if (!gameKey.isEmpty()) {
            Progs q = gameProgs(gameKey);
            if (q != null && (q.progMesh != 0 || base.progMesh == 0)) g = q;
        }
        prog = g.prog;
        progMesh = g.progMesh;
        System.arraycopy(g.u, 0, u, 0, u.length);
        System.arraycopy(g.um, 0, um, 0, um.length);
        System.arraycopy(g.mu, 0, mu, 0, mu.length);
    }

    /** a game shader's time and uniforms (u_ + name) on the program in use */
    private void gameUniforms(int pr) {
        if (gameKey.isEmpty() || base == null || pr == base.prog || pr == base.progMesh) return;
        GLES30.glUniform1f(GLES30.glGetUniformLocation(pr, "rg_time"), gameTime);
        GlSplats.uniforms(pr, gameUnis);
    }

    /** The mesh's vertex shader: the fragment shader's declarations and functions, then MESH_MAIN. */
    static String meshVs(String fs) {
        // RG_MESH_VS: the stage leaves out its library and a game's hook (they may use fwidth)
        fs = fs.replaceFirst("#version 300 es\n", "#version 300 es\n#define RG_MESH_VS\n");
        String pre = fs.substring(0, fs.indexOf("void main()"));
        pre = pre.replace("in vec2 uv;", "in vec2 a; out vec2 uv;").replace("in vec3 wpos;", "out vec3 wpos;").replace("out vec4 o;", "");
        return pre + "\n" + MESH_MAIN;
    }

    private void buildMesh(String fs) {
        progMesh = linkMesh(fs, um, mu);
        int cols = SPOKES + 1;
        float[] grid = new float[RINGS * cols * 2];
        for (int i = 0, k = 0; i < RINGS; i++) {
            for (int j = 0; j < cols; j++) {
                grid[k++] = i;
                grid[k++] = j;
            }
        }
        short[] idx = new short[(RINGS - 1) * SPOKES * 6];
        int n = 0;
        for (int i = 0; i < RINGS - 1; i++) {
            for (int j = 0; j < SPOKES; j++) {
                int a = i * cols + j, b = a + 1, c = a + cols, d = c + 1;
                idx[n++] = (short) a; idx[n++] = (short) c; idx[n++] = (short) b;
                idx[n++] = (short) b; idx[n++] = (short) c; idx[n++] = (short) d;
            }
        }
        meshCount = n;
        int[] ids = new int[2];
        GLES30.glGenBuffers(2, ids, 0);
        meshVbo = ids[0];
        meshIbo = ids[1];
        FloatBuffer gb = ByteBuffer.allocateDirect(grid.length * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
        gb.put(grid).position(0);
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, meshVbo);
        GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, grid.length * 4, gb, GLES30.GL_STATIC_DRAW);
        java.nio.ShortBuffer ib = ByteBuffer.allocateDirect(idx.length * 2).order(ByteOrder.nativeOrder()).asShortBuffer();
        ib.put(idx).position(0);
        GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, meshIbo);
        GLES30.glBufferData(GLES30.GL_ELEMENT_ARRAY_BUFFER, idx.length * 2, ib, GLES30.GL_STATIC_DRAW);
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo);
        GLES30.glUseProgram(prog);
    }

    private static int shader(int kind, String src) {
        int s = GLES30.glCreateShader(kind);
        GLES30.glShaderSource(s, src);
        GLES30.glCompileShader(s);
        int[] st = new int[1];
        GLES30.glGetShaderiv(s, GLES30.GL_COMPILE_STATUS, st, 0);
        if (st[0] == 0) throw new IllegalStateException("shader: " + GLES30.glGetShaderInfoLog(s));
        return s;
    }

    /** A picture of the virtual directory as a texture, decoded and sent once (null when it does not decode). */
    private Tex texture(String src, boolean clamp, boolean flat) {
        return texture(src, clamp, flat, false);
    }

    /**
     * height: a height picture (16 bits as red * 256 + green), sent as one
     * float channel so that the GPU blends and shrinks the heights, not their
     * bytes: blending the bytes with the GPU's 8-bit weights made the
     * relief's slopes shimmer as the camera moved. The shader's dec() reads
     * red * 65280 / 65535 + green * 255 / 65535, so red holds h * 65535 / 65280.
     */
    private Tex texture(String src, boolean clamp, boolean flat, boolean height) {
        return texture(src, clamp, flat, height, clamp);
    }

    /** later: decoded on the other thread, null until ready (a detail picture, or one the globe shows well without) */
    private Tex texture(String src, boolean clamp, boolean flat, boolean height, boolean later) {
        String key = src + (clamp ? "|c" : "") + (flat ? "|f" : "") + (height ? "|h" : "");
        Tex t = textures.get(key);
        if (t != null) {
            t.used = frameNo;
            return t;
        }
        // a detail picture (clamped) is decoded on another thread: until it is ready the ball's own picture shows
        // (decoding one on this thread stopped the frame for ~22 ms on the test tablet);
        // so are the night lights and the heights' pictures: four 2048×1024 of them
        // at once stopped a frame ~0.35 s on the tablet when Earth came near
        java.util.concurrent.Future<Object[]> f = pending.get(key);
        if (!later && f != null) {
            // started on the other thread while it was small: wait for it rather than decode it twice
            pending.remove(key);
            Object[] d;
            try {
                d = f.get();
            } catch (Exception e) {
                d = null;
            }
            if (d == null) return null;
            return upload(key, (Integer) d[0], (Integer) d[1], (ByteBuffer) d[2], clamp, flat, height);
        }
        if (later) {
            if (f == null) {
                byte[] bytes = src.startsWith("/") ? Engine.read(src) : null;
                if (bytes == null) return null;
                pending.put(key, decoder.submit(() -> decode(bytes)));
                return null;
            }
            // one decoded picture sent to the GPU a frame, so they do not all land in one
            if (!f.isDone() || laterSent == frameNo) return null;
            laterSent = frameNo;
            pending.remove(key);
            Object[] d;
            try {
                d = f.get();
            } catch (Exception e) {
                d = null;
            }
            if (d == null) return null;
            return upload(key, (Integer) d[0], (Integer) d[1], (ByteBuffer) d[2], clamp, flat, height);
        }
        byte[] bytes = src.startsWith("/") ? Engine.read(src) : null;
        if (bytes == null) return null;
        Object[] d = decode(bytes);
        if (d == null) return null;
        return upload(key, (Integer) d[0], (Integer) d[1], (ByteBuffer) d[2], clamp, flat, height);
    }

    /** whether the picture is on the GPU (a detail picture may still be decoding); starts it if not */
    boolean ready(String src) {
        return texture(src, true, false) != null;
    }

    /** the same for a detail window's own heights */
    boolean readyHeights(String src) {
        return texture(src, true, false, true) != null;
    }

    private final java.util.concurrent.ExecutorService decoder = java.util.concurrent.Executors.newSingleThreadExecutor();
    /** the frame the last decoded picture went to the GPU in */
    private long laterSent = -1;
    private final HashMap<String, java.util.concurrent.Future<Object[]>> pending = new HashMap<>();

    /** A picture's bytes to RGBA pixels: {width, height, pixels}, or null. Any thread. */
    private Object[] decode(byte[] bytes) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        // heights are numbers in the colours: not multiplied by alpha
        o.inPremultiplied = false;
        o.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap b = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
        if (b == null) return null;
        if (b.getWidth() > maxTex || b.getHeight() > maxTex) {
            float k = Math.min((float) maxTex / b.getWidth(), (float) maxTex / b.getHeight());
            Bitmap sb = Bitmap.createScaledBitmap(b, Math.max(1, (int) (b.getWidth() * k)), Math.max(1, (int) (b.getHeight() * k)), true);
            b.recycle();
            b = sb;
        }
        if (b.getConfig() != Bitmap.Config.ARGB_8888) {
            Bitmap cb = b.copy(Bitmap.Config.ARGB_8888, false);
            b.recycle();
            b = cb;
        }
        int w = b.getWidth(), h = b.getHeight();
        ByteBuffer px = ByteBuffer.allocateDirect(w * h * 4).order(ByteOrder.nativeOrder());
        b.copyPixelsToBuffer(px);
        b.recycle();
        px.position(0);
        return new Object[] {w, h, px};
    }

    private Tex upload(String key, int w, int h, ByteBuffer px, boolean clamp, boolean flat, boolean height) {
        Tex t;
        int[] ids = new int[1];
        GLES30.glGenTextures(1, ids, 0);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, ids[0]);
        GLES30.glPixelStorei(GLES30.GL_UNPACK_ALIGNMENT, 1);
        if (height) {
            float[] lv = new float[w * h];
            for (int i = 0; i < w * h; i++) lv[i] = ((px.get(i * 4) & 255) * 256 + (px.get(i * 4 + 1) & 255)) / 65280f;
            // the smaller levels by hand (glGenerateMipmap may refuse a half-float texture)
            int lw = w, lh = h;
            for (int level = 0; ; level++) {
                FloatBuffer hf = ByteBuffer.allocateDirect(lw * lh * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
                hf.put(lv, 0, lw * lh).position(0);
                GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, level, GLES30.GL_R16F, lw, lh, 0, GLES30.GL_RED, GLES30.GL_FLOAT, hf);
                if (lw == 1 && lh == 1) break;
                int nw = Math.max(1, lw / 2), nh = Math.max(1, lh / 2);
                float[] nv = new float[nw * nh];
                for (int y = 0; y < nh; y++) {
                    for (int x = 0; x < nw; x++) {
                        int x0 = Math.min(lw - 1, x * 2), x1 = Math.min(lw - 1, x * 2 + 1), y0 = Math.min(lh - 1, y * 2), y1 = Math.min(lh - 1, y * 2 + 1);
                        nv[y * nw + x] = (lv[y0 * lw + x0] + lv[y0 * lw + x1] + lv[y1 * lw + x0] + lv[y1 * lw + x1]) * 0.25f;
                    }
                }
                lv = nv;
                lw = nw;
                lh = nh;
            }
            flat = false;
        } else {
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA, w, h, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, px);
        }
        // flat: no smaller levels (the ground's shape is read bilinearly, as the game reads it)
        if (!flat && !height) GLES30.glGenerateMipmap(GLES30.GL_TEXTURE_2D);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, flat ? GLES30.GL_LINEAR : GLES30.GL_LINEAR_MIPMAP_LINEAR);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, clamp ? GLES30.GL_CLAMP_TO_EDGE : GLES30.GL_REPEAT);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE);
        t = new Tex();
        t.id = ids[0];
        t.bytes = (long) w * h * (flat ? 4 : 5);
        t.used = frameNo;
        texBytes += t.bytes;
        textures.put(key, t);
        return t;
    }

    /** frames a texture stays after it was last drawn (~2–4 s), while the textures stay under 1.5 × the budget */
    private static final long KEEP_FRAMES = 180;
    /** a globe at most this many pixels across has its main picture decoded on the other thread */
    private static final float SMALL_PX = 96;

    /**
     * between pictures: drops the least recently used textures past the budget,
     * but never one drawn in the last KEEP_FRAMES frames: the Moon's eight detail
     * pictures with its own maps can pass the budget, and dropping one in use
     * decoded it again and again (the ground under the ship stayed blurry); a
     * globe left out for a frame or two (culled) and dropped was decoded again
     * on this thread (a 2048×1024 JPEG, 19–38 ms) every few seconds in the
     * Apollo 11 launch on the tablet
     */
    private void evict() {
        if (texBytes <= TEXTURE_BUDGET) return;
        evict(TEXTURE_BUDGET, KEEP_FRAMES);
        // past 1.5 × the budget only this frame's and the last one's stay
        if (texBytes > TEXTURE_BUDGET * 3 / 2) evict(TEXTURE_BUDGET * 3 / 2, 1);
    }

    /** the least recently used textures not drawn in the last keep frames, until bytes or less */
    private void evict(long bytes, long keep) {
        Iterator<Map.Entry<String, Tex>> it = textures.entrySet().iterator();
        while (texBytes > bytes && it.hasNext()) {
            Map.Entry<String, Tex> e = it.next();
            if (e.getValue().used + keep >= frameNo) continue;
            GLES30.glDeleteTextures(1, new int[] {e.getValue().id}, 0);
            texBytes -= e.getValue().bytes;
            it.remove();
        }
    }

    private void target(int w, int h) {
        if (w <= fbW && h <= fbH) return;
        fbW = Math.max(w, fbW);
        fbH = Math.max(h, fbH);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, target);
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA, fbW, fbH, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_NEAREST);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_NEAREST);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE);
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo);
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, target, 0);
        // depth for the mesh close by (its hills cover each other)
        GLES30.glBindRenderbuffer(GLES30.GL_RENDERBUFFER, depth);
        GLES30.glRenderbufferStorage(GLES30.GL_RENDERBUFFER, GLES30.GL_DEPTH_COMPONENT24, fbW, fbH);
        GLES30.glFramebufferRenderbuffer(GLES30.GL_FRAMEBUFFER, GLES30.GL_DEPTH_ATTACHMENT, GLES30.GL_RENDERBUFFER, depth);
    }

    /** the edge pass's picture at least w × h */
    private void target2(int w, int h) {
        if (w <= f2W && h <= f2H) return;
        f2W = Math.max(w, f2W);
        f2H = Math.max(h, f2H);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, target2);
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA, f2W, f2H, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_NEAREST);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_NEAREST);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE);
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo2);
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, target2, 0);
        if (GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER) != GLES30.GL_FRAMEBUFFER_COMPLETE) {
            Log.w(TAG, "GL globes: no edge pass (framebuffer)");
            progEdge = 0;
        }
    }

    /** the multisampled target at least w × h (when the phone has it) */
    private void msTarget(int w, int h) {
        if (w <= msW && h <= msH) return;
        msW = Math.max(w, msW);
        msH = Math.max(h, msH);
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, msFbo);
        GLES30.glBindRenderbuffer(GLES30.GL_RENDERBUFFER, msColor);
        GLES30.glRenderbufferStorageMultisample(GLES30.GL_RENDERBUFFER, samples, GLES30.GL_RGBA8, msW, msH);
        GLES30.glFramebufferRenderbuffer(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_RENDERBUFFER, msColor);
        GLES30.glBindRenderbuffer(GLES30.GL_RENDERBUFFER, msDepth);
        GLES30.glRenderbufferStorageMultisample(GLES30.GL_RENDERBUFFER, samples, GLES30.GL_DEPTH_COMPONENT24, msW, msH);
        GLES30.glFramebufferRenderbuffer(GLES30.GL_FRAMEBUFFER, GLES30.GL_DEPTH_ATTACHMENT, GLES30.GL_RENDERBUFFER, msDepth);
        if (GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER) != GLES30.GL_FRAMEBUFFER_COMPLETE) {
            Log.w(TAG, "GL globes: no multisampling");
            samples = 0;
            maxSamples = 0;
        }
    }

    private boolean ms;

    // the batch being drawn: its box in game units and pixels per unit
    private float bx, by, bw, bh, bk;
    private int bpw, bph;

    /** this context current on this thread (GlSplats draws in it too) */
    void current() {
        if (!shared) EGL14.eglMakeCurrent(display, surface, surface, context);
    }

    /** Starts a picture covering x, y, w, h (game units) at k pixels per unit. */
    void begin(float x, float y, float w, float h, float k) {
        k = Math.min(k, maxTex / Math.max(w, h));
        bx = x;
        by = y;
        bw = w;
        bh = h;
        bk = k;
        bpw = Math.max(1, Math.round(w * k));
        bph = Math.max(1, Math.round(h * k));
        if (!shared) EGL14.eglMakeCurrent(display, surface, surface, context);
        // one row and column more, left clear: the smoothed bitmap reads past its edge
        target(bpw + 1, bph + 1);
        int want = Math.min(msaa, maxSamples);
        if (want != samples && msFbo != 0) {
            // another number of samples: the target again
            samples = want;
            msW = msH = 0;
        }
        ms = samples > 1 && msFbo != 0;
        if (ms) msTarget(bpw + 1, bph + 1);
        ms = ms && samples > 1;
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, ms ? msFbo : fbo);
        GLES30.glViewport(0, 0, bpw, bph);
        GLES30.glDisable(GLES30.GL_SCISSOR_TEST);
        GLES30.glClearColor(0, 0, 0, 0);
        GLES30.glClearDepthf(1);
        GLES30.glDepthMask(true);
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT | GLES30.GL_DEPTH_BUFFER_BIT);
        GLES30.glDisable(GLES30.GL_DEPTH_TEST);
        GLES30.glEnable(GLES30.GL_SCISSOR_TEST);
        GLES30.glScissor(0, 0, bpw, bph);
        GLES30.glEnable(GLES30.GL_BLEND);
        GLES30.glBlendFunc(GLES30.GL_ONE, GLES30.GL_ONE_MINUS_SRC_ALPHA);
        GLES30.glUseProgram(prog);
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo);
        GLES30.glEnableVertexAttribArray(0);
        GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 0, 0);
    }

    /**
     * One globe into the picture, as painter.js Spheres.draw; p from at: the
     * extra numbers (nx of them); hs, gs: the heights' shading and shape
     * pictures or null; ds: a detail window's own heights or null. False when
     * its main picture does not load.
     */
    /** the level of detail of the next draw (draw.rs spheres_lod: header slot 12 - 1, 0 in full); Painter sets it */
    float lod;
    /** the rings' pictures "colour|opacity" of the next draw (44 numbers), or null; Painter sets it */
    String rings;
    private boolean ringOn;

    // the extra numbers' count of the globe being drawn (uniforms() reads the band flow from 48, the storms from 72)
    private int flowNx;
    private final float[] vtx = new float[16], vamp = new float[4], spots = new float[32];

    boolean draw(String src, String lsrc, String hs, String gs, String ds, float x, float y, float w, float h, float[] p, int at, int nx, float gnd) {
        flowNx = nx;
        useProgs();
        boolean w32 = nx >= 32;
        boolean w4 = w32 ? p[at + 24] > 0.5f : nx >= 24;
        // a small globe (a planet far off) waits for its picture from the other thread
        // rather than stopping the frame to decode it (a 2048×1024 JPEG, 19–78 ms
        // on the tablet): it shows a few frames later, where a dot is not missed
        boolean small = Math.max(w, h) * bk < SMALL_PX;
        Tex tx = texture(src, w4, false, false, w4 || small);
        if (tx == null) return false;
        Tex lt = w32 && lsrc != null && !lsrc.isEmpty() ? texture(lsrc, false, false, false, true) : null;
        Tex ht = null, gt = null;
        if (nx >= 40 && hs != null && gs != null) {
            ht = texture(hs, false, false, true, true);
            gt = texture(gs, false, true, false, true);
            if (ht == null || gt == null) ht = gt = null;
        }
        boolean w40 = ht != null;
        // the window's heights (decoded on the other thread, as its picture; until then the ball's shape)
        Tex dt = w40 && w4 && ds != null ? texture(ds, true, false, true) : null;
        // a window without its own heights would show other ground than the ball beside it: left out until they arrive
        if (w40 && w4 && ds != null && dt == null) return false;
        // the rings (decoded on the other thread; until then none)
        Tex rc = null, ra = null;
        if (nx >= 44 && p[at + 42] > 0.5f && rings != null && !rings.isEmpty()) {
            String[] rn = rings.split("\\|");
            rc = texture(rn[0], true, false);
            ra = texture(rn.length > 1 ? rn[1] : rn[0], true, false);
        }
        ringOn = rc != null && ra != null;
        GLES30.glActiveTexture(GLES30.GL_TEXTURE6);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, ringOn ? rc.id : 0);
        GLES30.glActiveTexture(GLES30.GL_TEXTURE7);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, ringOn ? ra.id : 0);
        GLES30.glActiveTexture(GLES30.GL_TEXTURE5);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, dt != null ? dt.id : 0);
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tx.id);
        GLES30.glActiveTexture(GLES30.GL_TEXTURE1);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, lt != null ? lt.id : 0);
        GLES30.glActiveTexture(GLES30.GL_TEXTURE2);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, w40 ? ht.id : 0);
        GLES30.glActiveTexture(GLES30.GL_TEXTURE3);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, w40 ? gt.id : 0);
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0);
        boolean ho = !noHole && w40 && !w4 && p[at + 35] > 0.5f && (p[at + 20] != 0 || p[at + 21] != 0 || p[at + 22] != 1 || p[at + 23] != 1);
        // this globe's box inside the picture (pixels, y up in GL)
        int vx = Math.round((x - bx) * bk), vy = Math.round((y - by) * bk);
        int vw = Math.max(1, Math.round(w * bk)), vh = Math.max(1, Math.round(h * bk));
        GLES30.glViewport(vx, vy, vw, vh);
        // the shader gets the box the whole pixels cover, so each pixel's ray is where the pixel is shown
        // (rounding it to the picture's pixels moved a small far globe by up to a pixel, frame by frame)
        x = bx + vx / bk;
        y = by + vy / bk;
        w = vw / bk;
        h = vh / bk;
        boolean mesh = w40 && p[at + 35] > 0.5f && progMesh != 0 && meshOn;
        if (!mesh || !w4) {
            // the ball with a ray for each pixel, or close by only the air round the mesh
            GLES30.glUseProgram(prog);
            gameUniforms(prog);
            uniforms(u, p, at, w32, w4, w40, lt != null, ho, x, y, w, h);
            GLES30.glUniform1f(u[USED], dt != null ? 1 : 0);
            GLES30.glUniform1f(u[MESHM], mesh ? 2 : 0);
            GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo);
            GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 0, 0);
            GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 6);
        }
        if (mesh) {
            GLES30.glUseProgram(progMesh);
            gameUniforms(progMesh);
            GLES30.glUniform1f(um[USED], dt != null ? 1 : 0);
            meshDraw(p, at, w4, ho, w32, w40, lt != null, x, y, w, h, gnd);
        }
        return true;
    }

    private void uniforms(int[] L, float[] p, int at, boolean w32, boolean w4, boolean w40, boolean useL, boolean ho, float x, float y, float w, float h) {
        GLES30.glUniform1f(L[USEL], useL ? 1 : 0);
        GLES30.glUniform1f(L[LITE], lite);
        GLES30.glUniform1f(L[DBGOFF], gloff);
        GLES30.glUniform1f(L[AIR], w32 ? p[at + 25] : 0);
        GLES30.glUniform3f(L[AIRC], w32 ? p[at + 26] : 0, w32 ? p[at + 27] : 0, w32 ? p[at + 28] : 0);
        GLES30.glUniform1f(L[LGAIN], w32 ? p[at + 29] : 0);
        GLES30.glUniform1f(L[RELIEF], w32 ? p[at + 30] : 0);
        GLES30.glUniform1f(L[USEH], w40 ? 1 : 0);
        GLES30.glUniform1f(L[HLO], w40 ? p[at + 32] : 0);
        GLES30.glUniform1f(L[HHI], w40 ? p[at + 33] : 0);
        GLES30.glUniform1f(L[HAMP], w40 ? p[at + 34] : 0);
        GLES30.glUniform1f(L[NEARM], w40 ? p[at + 35] : 0);
        GLES30.glUniform1f(L[HREL], w40 ? p[at + 36] : 0);
        GLES30.glUniform1f(L[HFREQ], w40 ? p[at + 37] : 1);
        GLES30.glUniform1f(L[CRAT], w40 ? p[at + 38] : 0);
        GLES30.glUniform1f(L[MAPAZ], w40 && w4 ? p[at + 31] : 0);
        GLES30.glUniform1f(L[MAPK], w40 && w4 ? p[at + 39] : 0);
        GLES30.glUniform1f(L[USEHOLE], ho ? 1 : 0);
        GLES30.glUniform4f(L[HOLE], ho ? p[at + 20] : 0, ho ? p[at + 21] : 0, ho ? p[at + 22] : 0, ho ? p[at + 23] : 0);
        // a window under a later one (132 numbers): the later one's window, left out here (not while a picture
        // of the batch is still decoding: the later one may not be drawn yet)
        boolean wc = !noHole && w4 && w40 && flowNx >= 132;
        GLES30.glUniform1f(L[USECUT], wc ? 1 : 0);
        GLES30.glUniform4f(L[CUT], wc ? p[at + 128] : 0, wc ? p[at + 129] : 0, wc ? p[at + 130] : 0, wc ? p[at + 131] : 0);
        GLES30.glUniform3f(L[EYE], p[at], p[at + 1], p[at + 2]);
        // the eye's remainder and the light that changes with the eye (124 numbers, painter.js), |eye|² - 1 in 64 bits
        boolean w124 = flowNx >= 124;
        GLES30.glUniform3f(L[EYEL], w124 ? p[at + 116] : 0, w124 ? p[at + 117] : 0, w124 ? p[at + 118] : 0);
        double ex = p[at], ey = p[at + 1], ez = p[at + 2];
        GLES30.glUniform1f(L[EYEK], (float) (ex * ex + ey * ey + ez * ez - 1.0));
        GLES30.glUniform1f(L[DUST], w124 ? p[at + 120] : 0);
        GLES30.glUniform1f(L[GLINT], w124 ? p[at + 121] : 0);
        GLES30.glUniform1f(L[SEAG], w124 ? p[at + 122] : 0);
        // the air lit after O'Neil (shaders/lib/scatter.glsl): the sun's strength (0: the glow) and the dust
        GLES30.glUniform1f(L[SCAT], w124 ? p[at + 119] : 0);
        GLES30.glUniform1f(L[SMIE], w124 ? p[at + 123] : 1);
        // close by, the regolith's small pits (128 numbers, painter.js)
        GLES30.glUniform1f(L[REGO], flowNx >= 128 ? p[at + 124] : 0);
        GLES30.glUniform1f(L[LODU], lod);
        GLES30.glUniform3f(L[RGT], p[at + 3], p[at + 4], p[at + 5]);
        GLES30.glUniform3f(L[UPV], p[at + 6], p[at + 7], p[at + 8]);
        GLES30.glUniform3f(L[FWD], p[at + 9], p[at + 10], p[at + 11]);
        GLES30.glUniform3f(L[SUN], p[at + 12], p[at + 13], p[at + 14]);
        GLES30.glUniform1f(L[FOCAL], p[at + 15]);
        GLES30.glUniform2f(L[VIEW], p[at + 16], p[at + 17]);
        GLES30.glUniform1f(L[NIGHT], p[at + 18]);
        GLES30.glUniform1f(L[LIT], p[at + 19]);
        GLES30.glUniform1f(L[USEWIN], w4 ? 1 : 0);
        GLES30.glUniform4f(L[WIN], w4 ? p[at + 20] : 0, w4 ? p[at + 21] : 0, w4 ? p[at + 22] : 1, w4 ? p[at + 23] : 1);
        GLES30.glUniform4f(L[BOX], x, y, w, h);
        GLES30.glUniform1i(L[RCTEX], 6);
        GLES30.glUniform1i(L[RATEX], 7);
        GLES30.glUniform1f(L[USER], ringOn ? 1 : 0);
        GLES30.glUniform1f(L[RIN], ringOn ? p[at + 40] : 0);
        GLES30.glUniform1f(L[ROUT], ringOn ? p[at + 41] : 1);
        // the cloud bands' drift (48 numbers), not in a detail window
        boolean flowOn = flowNx >= 48 && !w4;
        GLES30.glUniform1f(L[FLOWA], flowOn ? p[at + 44] : 0);
        GLES30.glUniform1f(L[FLOWPH], flowOn ? p[at + 45] : 0);
        // the hot cap (124 numbers, painter.js), not in a detail window
        boolean hOn = flowNx >= 80 && !w4;
        GLES30.glUniform4f(L[HOT], hOn ? p[at + 72] : 0, hOn ? p[at + 73] : 0, hOn ? p[at + 74] : 1, hOn ? p[at + 75] : 0);
        GLES30.glUniform2f(L[HOTK], hOn ? p[at + 76] : 0, hOn ? p[at + 77] : 0);
        // a star's surface (116 numbers, painter.js): granules, limb darkening, sunspots
        boolean sOn = flowNx >= 116 && !w4;
        GLES30.glUniform4f(L[STAR], sOn ? p[at + 80] : 0, sOn ? p[at + 81] : 0, sOn ? p[at + 82] : 0, sOn ? p[at + 83] : 0);
        if (sOn) {
            System.arraycopy(p, at + 84, spots, 0, 32);
            GLES30.glUniform4fv(L[SPOTS], 8, spots, 0);
        }
        // the clouds morphing and their storms (72 numbers, painter.js)
        boolean vOn = flowNx >= 72 && !w4;
        GLES30.glUniform4f(L[VINFO], vOn ? p[at + 48] : 0, vOn ? p[at + 49] : 0, vOn ? p[at + 50] : 0, vOn ? p[at + 51] : 0);
        if (vOn) {
            for (int i = 0; i < 4; i++) {
                for (int j = 0; j < 4; j++) vtx[i * 4 + j] = p[at + 52 + i * 5 + j];
                vamp[i] = p[at + 56 + i * 5];
            }
            GLES30.glUniform4fv(L[VTX], 4, vtx, 0);
            GLES30.glUniform1fv(L[VAMP], 4, vamp, 0);
        }
    }

    /**
     * The ground close by as a mesh, as Terrain.java lays it out: gnd is the
     * ground's distance from the centre under the eye (radii).
     */
    private void meshDraw(float[] p, int at, boolean w4, boolean ho, boolean w32, boolean w40, boolean useL, float x, float y, float w, float h, float gnd) {
        double ex = p[at], ey = p[at + 1], ez = p[at + 2];
        double el = Math.sqrt(ex * ex + ey * ey + ez * ez);
        double cx = ex / el, cy = ey / el, cz = ez / el;
        double ax0 = -cy, ay0 = cx, al = Math.sqrt(ax0 * ax0 + ay0 * ay0);
        if (al < 1e-6) { ax0 = 1; ay0 = 0; al = 1; }
        ax0 /= al;
        ay0 /= al;
        double bx0 = -cz * ay0, by0 = cz * ax0, bz0 = cx * ay0 - cy * ax0;
        double hhi = p[at + 33], amp = p[at + 34], freq = Math.max(p[at + 37], 1e-9), crat = p[at + 38];
        double top = 1 + hhi + 2 * amp + 0.05 * crat / freq;
        double alt = Math.max(el - gnd, 1e-7);
        double reach = Math.min(0.6, Math.acos(Math.min(1, 1 / Math.max(el, 1))) + Math.acos(Math.min(1, 1 / top)) + 0.002);
        double a0 = Math.max(alt * 0.15, 2e-7);
        if (reach <= a0 * 2) reach = a0 * 2;
        double g = Math.pow(reach / a0, 1.0 / (RINGS - 2));
        // the spokes: the side the camera looks to (all round when it looks down)
        double fx = p[at + 9], fy = p[at + 10], fz = p[at + 11];
        double fd = fx * cx + fy * cy + fz * cz;
        double ffx = fx - cx * fd, ffy = fy - cy * fd, ffz = fz - cz * fd;
        double fl = Math.sqrt(ffx * ffx + ffy * ffy + ffz * ffz);
        double az = Math.atan2(ffx * bx0 + ffy * by0 + ffz * bz0, ffx * ax0 + ffy * ay0);
        // the fan's half width from the view's diagonal (a tall portrait view sees farther up and down than across), and all
        // round when the lower edge of the view reaches past the point under the eye: with the width alone the ground behind
        // the nadir was missing at the bottom of a tablet's portrait view when the camera looked steeply down
        double diag = Math.atan(Math.hypot(p[at + 16], p[at + 17]) * 0.5 / p[at + 15]);
        double down = Math.asin(Math.max(-1, Math.min(1, -fd)));
        double half = fl < 0.3 || -fd > 0.85 || down + diag > Math.PI / 2 - 0.15 ? Math.PI : Math.min(Math.PI, diag + 1.0);
        double near = Math.max(alt * 0.2, 1e-8), far = 2.5 * reach + alt;
        GLES30.glUseProgram(progMesh);
        uniforms(um, p, at, w32, w4, w40, useL, ho, x, y, w, h);
        GLES30.glUniform4f(mu[MGRID], RINGS, SPOKES, (float) a0, (float) g);
        GLES30.glUniform2f(mu[MSPOKE], (float) az, (float) half);
        GLES30.glUniform2f(mu[MCLIP], (float) near, (float) (1 / Math.log(far / near)));
        if (w4) {
            GLES30.glUniform1f(mu[MCULLM], 1);
            GLES30.glUniform4f(mu[MCULL], p[at + 20], p[at + 21], p[at + 22], p[at + 23]);
        } else if (ho) {
            GLES30.glUniform1f(mu[MCULLM], 2);
            GLES30.glUniform4f(mu[MCULL], p[at + 20], p[at + 21], p[at + 22], p[at + 23]);
        } else {
            GLES30.glUniform1f(mu[MCULLM], 0);
        }
        GLES30.glEnable(GLES30.GL_DEPTH_TEST);
        GLES30.glDepthFunc(GLES30.GL_LEQUAL);
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, meshVbo);
        GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 0, 0);
        GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, meshIbo);
        GLES30.glDrawElements(GLES30.GL_TRIANGLES, meshCount, GLES30.GL_UNSIGNED_SHORT, 0);
        GLES30.glDisable(GLES30.GL_DEPTH_TEST);
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo);
    }

    // the texture endTexture() left the picture in, its size and framebuffer
    private int outTex, outW, outH, outFbo;

    /**
     * The shared context's end of a picture: the samples resolved and the
     * edge pass drawn, the picture left in a texture (its first row the
     * picture's top, premultiplied); 0 on a GL error.
     */
    int endTexture() {
        if (ms) {
            GLES30.glDisable(GLES30.GL_SCISSOR_TEST);
            GLES30.glBindFramebuffer(GLES30.GL_READ_FRAMEBUFFER, msFbo);
            GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, fbo);
            GLES30.glBlitFramebuffer(0, 0, bpw + 1, bph + 1, 0, 0, bpw + 1, bph + 1, GLES30.GL_COLOR_BUFFER_BIT, GLES30.GL_NEAREST);
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo);
        }
        if (edge && progEdge != 0) target2(bpw + 1, bph + 1);
        if (edge && progEdge != 0) {
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo2);
            GLES30.glViewport(0, 0, bpw + 1, bph + 1);
            GLES30.glDisable(GLES30.GL_SCISSOR_TEST);
            GLES30.glDisable(GLES30.GL_BLEND);
            GLES30.glDisable(GLES30.GL_DEPTH_TEST);
            GLES30.glUseProgram(progEdge);
            GLES30.glActiveTexture(GLES30.GL_TEXTURE4);
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, target);
            GLES30.glActiveTexture(GLES30.GL_TEXTURE0);
            GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo);
            GLES30.glEnableVertexAttribArray(0);
            GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 0, 0);
            GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 6);
            outTex = target2;
            outW = f2W;
            outH = f2H;
            outFbo = fbo2;
        } else {
            outTex = target;
            outW = fbW;
            outH = fbH;
            outFbo = fbo;
        }
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0);
        // drawn scaled on the screen: smoothed (the edge pass reads texels, so this does not change it)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, outTex);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR);
        int err = GLES30.glGetError();
        if (err != GLES30.GL_NO_ERROR) {
            Log.w(TAG, "GL globes: error " + err + ", globes off from now on");
            ok = false;
            return 0;
        }
        if (++stN == 120) {
            Log.i(TAG, String.format(java.util.Locale.ROOT, "GL globes (shared): %d px, %.1f pictures a frame", (long) bpw * bph, stN / (float) Math.max(1, stFrames)));
            stN = 0;
            stFrames = 0;
        }
        evict();
        return outTex;
    }

    /** the texture's size: the picture covers width() / texWidth() of it across */
    int texWidth() {
        return outW;
    }

    int texHeight() {
        return outH;
    }

    /**
     * The last picture copied into texture `tex` (made when 0) for keeping
     * (a far globe drawn again only when it changes); returns its id.
     */
    int keep(int tex) {
        if (tex == 0) {
            int[] id = new int[1];
            GLES30.glGenTextures(1, id, 0);
            tex = id[0];
        }
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, outFbo);
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tex);
        GLES30.glCopyTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA, 0, 0, bpw + 1, bph + 1, 0);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE);
        return tex;
    }

    /** Reads the picture back; null on a GL error (then the globes are left to the software path). */
    Bitmap end() {
        int slot = ringNext;
        ringNext = (ringNext + 1) % ring.length;
        Bitmap bm = ring[slot];
        if (bm == null || bm.getWidth() < bpw + 1 || bm.getHeight() < bph + 1 || bm.getWidth() > bpw * 5 / 4 + 64) {
            // no recycle(): an earlier frame may still be drawing the old one
            bm = Bitmap.createBitmap(bpw + bpw / 8 + 16, bph + bph / 8 + 16, Bitmap.Config.ARGB_8888);
            ring[slot] = bm;
        }
        int bytes = bm.getRowBytes() * bm.getHeight();
        if (pixels.capacity() < bytes) pixels = ByteBuffer.allocateDirect(bytes).order(ByteOrder.nativeOrder());
        pixels.position(0);
        GLES30.glPixelStorei(GLES30.GL_PACK_ALIGNMENT, 4);
        GLES30.glPixelStorei(GLES30.GL_PACK_ROW_LENGTH, bm.getRowBytes() / 4);
        long t0 = System.nanoTime();
        if (ms) {
            // the samples into one pixel each
            GLES30.glDisable(GLES30.GL_SCISSOR_TEST);
            GLES30.glBindFramebuffer(GLES30.GL_READ_FRAMEBUFFER, msFbo);
            GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, fbo);
            GLES30.glBlitFramebuffer(0, 0, bpw + 1, bph + 1, 0, 0, bpw + 1, bph + 1, GLES30.GL_COLOR_BUFFER_BIT, GLES30.GL_NEAREST);
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo);
        }
        if (edge && progEdge != 0) {
            // the edge pass: fbo's picture (unit 4) into fbo2, which is read back
            target2(bpw + 1, bph + 1);
        }
        if (edge && progEdge != 0) {
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo2);
            GLES30.glViewport(0, 0, bpw + 1, bph + 1);
            GLES30.glDisable(GLES30.GL_SCISSOR_TEST);
            GLES30.glDisable(GLES30.GL_BLEND);
            GLES30.glDisable(GLES30.GL_DEPTH_TEST);
            GLES30.glUseProgram(progEdge);
            GLES30.glActiveTexture(GLES30.GL_TEXTURE4);
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, target);
            GLES30.glActiveTexture(GLES30.GL_TEXTURE0);
            GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo);
            GLES30.glEnableVertexAttribArray(0);
            GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 0, 0);
            GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 6);
        }
        GLES30.glFinish();
        long t1 = System.nanoTime();
        GLES30.glReadPixels(0, 0, bpw + 1, bph + 1, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, pixels);
        long t2 = System.nanoTime();
        GLES30.glPixelStorei(GLES30.GL_PACK_ROW_LENGTH, 0);
        int err = GLES30.glGetError();
        if (err != GLES30.GL_NO_ERROR) {
            Log.w(TAG, "GL globes: error " + err + ", software globes from now on");
            ok = false;
            return null;
        }
        pixels.position(0);
        pixels.limit(bytes);
        bm.copyPixelsFromBuffer(pixels);
        pixels.limit(pixels.capacity());
        long t3 = System.nanoTime();
        // where the time goes, every 60 pictures (logcat RangerGames)
        stDraw += t1 - t0;
        stRead += t2 - t1;
        stCopy += t3 - t2;
        stPx += (long) bpw * bph;
        if (++stN == 60) {
            Log.i(TAG, String.format(java.util.Locale.ROOT, "GL globes: %d px, gpu %.1f ms, read %.1f ms, copy %.1f ms, %.1f pictures a frame",
                    stPx / stN, stDraw / 1e6 / stN, stRead / 1e6 / stN, stCopy / 1e6 / stN, stN / (float) Math.max(1, stFrames)));
            stN = 0;
            stFrames = 0;
            stPx = stDraw = stRead = stCopy = 0;
        }
        evict();
        return bm;
    }

    /** pixels per game unit of the last picture: it covers width() / scale() units from its corner */
    float scale() {
        return bk;
    }

    /** the size of the last picture in pixels */
    int width() {
        return bpw;
    }

    int height() {
        return bph;
    }
}
