# VR: rg.xr

A game's 3D world (`<scene3d>` or `rg.three`) can be shown around the player:

- **"vr"**: in a headset. On a Meta Quest (3, 3S, Pro, 2) the Android app
  runs in VR itself (OpenXR), and the web version runs in the Quest browser
  (WebXR). A desktop browser with a headset or the WebXR emulator works too.
- **"stereo"**: a phone in a cardboard viewer. The picture is drawn twice side
  by side and turning the phone looks around (`rg.sensor("orient")`).

The game camera is where the head is. The game's 2D view (its `view()`)
floats in front as a **panel**; the controllers' rays point at it and the
trigger taps it like a finger. A trigger pointed past the panel clicks the 3D
object it hits (`onClick` on a mesh, the same raycast as a tap).

When a game is not in VR, a headset still shows it: the panel in an empty
room (sky and floor), so every game plays in the Quest app.

## The API

```js
rg.xr.enter("vr", { scale: 1, rig: "yaw", panel: { distance: 1.3, size: 1.0 } });
rg.xr.enter("stereo", { fov: 85, panel: false });
rg.xr.exit();
rg.xr.recenter();             // "ahead" is where the head looks now
rg.xr.set({ panel: false });  // options while in VR
rg.xr.pulse("right", 0.6, 60); // a controller's buzz: hand, strength 0…1, ms
rg.xr.supported();            // { vr, stereo }

function onXR(e) {
  // e.type: "start" | "end" | "error" | "button"
  // e.mode, e.hand ("left" | "right"), e.button ("trigger", "squeeze",
  // "stick", "a", "b", "menu"), e.down, e.reason
}
```

Options:

| option | meaning |
| --- | --- |
| `scale` | game units in a metre (1: one unit is one metre) |
| `rig` | `"yaw"` (default): the camera's heading is ahead, the floor stays level; `"full"`: its whole turn (a cockpit that rolls); `"fixed"`: the camera's place only |
| `panel` | `false`, or `{ visible, distance (m), size (its longer side, m), drop (m below the eyes), follow (true: it comes back in front when the head turns away), hand (`"left"` or `"right"`: the panel is worn on the back of that wrist and read like a watch, `""`: it floats ahead again), offset (on a wrist: `[out from the back of the hand, towards the elbow, towards the thumb]` in m from the grip, default `[0.03, 0.07, 0]`), curve (true: bent round the player, a slice of an upright cylinder of radius `distance`, so that its edges face them as its middle does; `size` is then the arc) }` |
| `fov` | stereo: the field of view in degrees |
| `ipd` | stereo: the distance between the eyes in metres (0.063) |
| `stereo` | how far apart the eyes are against the real ones (1). 0: no depth; 1000: a world in kilometres looks like a model in metres. The head still moves `scale` units a metre |

`rg.xr.state`, updated every frame:

```js
{ mode: "vr" | "stereo" | "", running, vr /* a headset is there */, headset /* drawn in one now */,
  head: { position, quaternion },
  hands: [{ hand, position, quaternion, ray: { origin, direction },
            trigger, squeeze, stick: [x, y], a, b, menu, onPanel }] }
```

Positions are in the game's world (the camera's place plus the head's offset
times `scale`). `games/vrtesti` (hidden in the launcher; `?game=vrtesti`) is
a small test: balls around the player to pop with the trigger.

The near plane is 0.05 game units. A world in kilometres at `scale: 0.001`
cuts away everything nearer than 50 m: set `rg.three("camera", { near: 0.0001 })`
(10 cm) while things are at arm's length, and back to 0.05 for the far views
(a closer near plane leaves less depth precision far away).

## How it is drawn

`Ranger3D crates/rg3d/src/xr.rs` holds the tracking (eyes, head, controllers,
recentring, the panel). Each headset frame the host sends the eyes' poses and
fields of view and the controllers (`Engine::xr_input`), the engine runs the
game's frame, then the host paints the frame's 2D view into the panel's
texture (`rg_gl::Renderer::render_panel`) and each eye
(`Engine::xr_eye` → `Renderer::render_eye`): the 3D world depth-tested, the
panel, then the controllers' rays over everything.

- web: `web/js/xr.js` (WebXR, `XRWebGLLayer`), with the WebGL2 painter
  (the web default; not with `?gl=0`).
- Android: `crates/rg_android/src/xr_android.rs` (OpenXR through the Khronos
  loader, `org.khronos.openxr:openxr_loader_for_android` in
  `android/app/build.gradle`) and `XrActivity.java`. `MainActivity` starts
  `XrActivity` when the device is a headset.
- stereo: inside the engine (both eyes into one triangle list, each cut to its
  half of the screen), so it works on every host.

A scene with planets, stars or baked particle runs (`rg.three` `planet`,
`space`, `splats`) is drawn per eye as a whole draw stream
(`Engine::xr_eye` fills `xr_draw`, `Scene3d::render_eye_stream`): the host
paints it like a frame, globes and splats with its own painters, into the
eye's rectangle (`rg_gl::EyeStream`). Its view is symmetric around the eye
(`Eye::symmetric`, so the middle is at w/2, h/2 as the globe painter wants);
the eye's own part of it is `xr_view`. Positions stay in f64 up to the
projection, relative to the eye, so real distances (a planet 10⁸ units away)
keep their precision.

Solid meshes are drawn on the GPU (rg_gl, `Scene3d::gdraws`): their corners
go to a buffer once, and each eye gets one draw an object, with its matrix
from its own units to the world minus the eye worked out in f64 (exact at
Solar Pilot's scale too). `shaders/mesh/gmesh.vs` lights and projects each
corner as the CPU does the other faces (the water, caustics, lamps, fog,
the surface seen from below), so a game's mesh() hook gets the same values
either way. Objects of one shape (a school's fish, the same rock or coral many times) share one buffer (`Scene3d::shared_gmesh`, by the corners' hash), and the host draws those with the same program, picture and uniforms as one instanced draw: each object's matrices are per-instance attributes (gmesh.vs locations 6…12) in one buffer a frame. See-through and out-of-focus objects, and smooth meshes lit per
pixel on a flat screen, stay on the CPU. `adb shell setprop debug.rg.gpumesh 0`
(the web: `?gpumesh=0`) draws everything on the CPU as before, for comparing.
`cargo run --release -p rg_engine --example bench_gpu -- deepdiver
"1@5;450,240@40;PageDown@120"` times a game's frames both ways (W=640 H=360
for DeepDiver): the dive went from 33 to 13 ms a frame on a desktop.

Both eyes in one pass (OVR_multiview2): on the Quest the two eyes are one
swapchain image of two layers, and when an eye has nothing of its own (no
draw stream, blur, clouds or CPU meshes of the old path) one pass paints
both: the GPU objects are drawn once per frame with `gl_ViewID_OVR` choosing
the eye's matrices, lights and camera offset, the CPU triangles of both eyes
are one buffer of which each view keeps its own half, and the panel is drawn
once. Otherwise each eye is painted into its layer as before. The web
version still paints the eyes one by one; `rg_xr_eyes_mv` (glabi.rs) is the
same pass for a texture array, used to compare the two in a browser.
Off by default since 2026-12-01: on the Quest 3 an eye painted on its own
into a layer of the two-layer image (any scene with planets, blur or clouds)
showed only what is drawn without depth (the planets); the rockets, ships and
other meshes were lost, and rg shot --vr (Mesa) does not show it.
`adb shell setprop debug.rg.multiview 1` turns it on to test; the log says
`VR: both eyes in one pass (multiview)` when it is on.

Real ground close by (a planet with `height`, draw.rs `sphere`, 80 numbers):
the 32-bit eye of a sphere command is only to about 6e-8 radii (10 cm on the
Moon), so two eyes 6.4 cm apart came out 0 to 15 cm apart and the ground's
depth swam. The engine sends the eye's remainder past its 32 bits, and the
shader casts its rays from it and takes a point's height over the ball without
the eye's 1 (`altY` in web/js/painter.js); the hosts take |eye|² - 1 in 64
bits. `globe.rs` tests it in 32-bit sums: 6.4 cm apart to a micrometre, the
height of a point 3 m ahead off by 0.00001 cm instead of 3 cm.

A planet can also have light that changes with the eye, so the two eyes see
the ground a little differently, as real ground (rg.three `planet`, each 0…1):

- `dust`: regolith's light: Lommel-Seeliger instead of Lambert, and the
  opposition surge, a bright halo round the point opposite the sun (the shadow
  of the player's head), which moves with the head.
- `glint`: close by (up to about 1e-4 radii) grains that glitter, small facets
  that shine towards the half way between the sun and each eye: each eye sees
  its own.
- `seaGlint`: the sun mirrored on the sea (the picture's dark blue).

They work without a headset too (the halo and glints follow the camera).

Not yet in VR:

- the map globe (`rg.three("globe")`, flat on the screen).
- the panel is drawn over the world without depth (a 3D object in front of it
  does not hide it).
- stereo has no lens distortion correction.

## Trying it on a Meta Quest 3S

Once (on the phone app *Meta Horizon*): Menu → Devices → the headset →
Headset settings → Developer mode on. This needs a Meta developer account
(free, developers.meta.com) with the same Meta account.

The web version: open `https://<the site>/?game=vrtesti` in the Quest
browser, press **VR**, allow the immersive session.

The Android app (from the Mac):

```sh
# the headset on USB-C; allow USB debugging in the headset when it asks
adb devices
adb install -r RangerGames.apk            # the same full APK as the phone's
adb shell am start -n fi.rangergames/.MainActivity
adb logcat -s RangerGames                 # "VR on", or "VR: …" telling why not
```

The app is in the headset's library under *Unknown sources*. It starts in VR
(XrActivity). To run it flat as a 2D window instead:

```sh
adb shell am start -n fi.rangergames/.MainActivity --ez flat true
```

On a Quest the app also asks the runtime, where it has the extension, for
fixed foveation on the eyes (fewer pixels towards their edges), 72 Hz,
sustained high CPU and GPU levels and the game thread as the renderer; the
log line `VR: renderer thread SUCCESS, cpu sustained high …` says what it got.
The web version asks the browser for the same foveation and 72 Hz. To try
other settings (they apply the next time the app starts):

```sh
adb shell setprop debug.rg.xrfov 3        # foveation 0 none … 3 high (2)
adb shell setprop debug.rg.xrhz 90        # 72 (default), 80, 90, 120; 0 the runtime's
adb shell setprop debug.rg.xrsamples 0    # MSAA samples in the eyes (4)
adb shell setprop debug.rg.multiview 1    # both eyes in one pass, experimental (0)
```

Controllers: the trigger taps the panel or clicks a 3D object, the stick
press, A/B and X/Y come to `onXR` as buttons, the Meta button recentres (the
system's own).

## An app of one game

The same code builds a headset app of its own, beside RangerGames (fixes go to both):

    RG_APP_ID=fi.rangergames.solarpilot RG_APP_NAME="Solar Pilot" \
    RG_GAMES=/path/to/folder-with-the-game RG_APP_START=solarpilot \
      scripts/build-android.sh

The game takes the launcher's place (Back closes the app, no ✕). With an
`"xr"` block in its game.json, e.g. `"xr": { "mode": "vr", "scale": 0.001 }`
(rg.xr.enter's options), it opens straight in VR on a headset; on a phone
it starts flat. A single game in RangerGames starts with
`adb shell am start -n fi.rangergames/.MainActivity --es game vrtesti`.

On a headset the controllers also work in games made for phones: a stick is
the arrow keys, A / X, the grip and the trigger pointed away from the panel are
Space, B / Y is Back (onBack, else
rg.exit), and the trigger taps the panel. A one-game app shows a ✕ that
closes it.
