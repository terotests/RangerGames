// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What every game script runs on: CErXes evaluates this before the game.
//
// The engine calls `__frame(json)` once per frame. The argument carries the
// view's size, the time since the last frame, the input state and the
// frame's input events (each pointer event with the id of the element EVG's
// hit test found under it). Handlers registered by the previous `view()`
// get their events, then the script's `tick(dt, input)` runs, then `view()`,
// and the element tree comes back as JSON together with the commands the
// game queued for the host (sounds, vibration, saves, the 3D scene):
//
//   { tree: { t: tag, id?, cls?, a?: {attr}, s?: {style}, c?: [child] }, cmds: [[kind, name, args]] }
//
// with a text child as a plain string. A function-valued `on…` prop is kept
// here under an id (the element's own `id`, or one made up), which is how a
// tap on the screen finds its way back to it. An element without handlers
// is serialized once and its JSON kept on the object, so a scene built once
// and returned again every frame costs nothing after the first frame.
var width = 360, height = 640;
var __handlers = {};
var __ids = 0;
var __cmds = [];
var __saved = {};
var __game = "";
var __dir = "/";
var __games = [];
var __voices = {};        // lang -> { clip id: true } (the clips of the other languages than Finnish)
var __launcher = false;
// false when there is no launcher to go back to: no close button, rg.exit stays
var __menu = true;
var __app = false;
var __speech = true;      // whether this game talks by default (game.json "speech")
var __speechSet = {};     // the player's choices: game id -> true/false (settings "speech")
var __input = { keys: {}, pointer: { x: 0, y: 0, down: false }, pointers: [], time: 0 };
var __downTarget = {};
var __boxes = {};          // rg.box: last frame's laid-out boxes of the ids asked for
var __fx = [];            // celebration particles, drawn above the game
var __flash = 0;          // a full-screen glow after rg.celebrate, fading out
// The close button (an X in a corner) every game but the launcher gets. A
// game sets `rg.closeButton = "left"` to move it, or "none" to draw its own.
var __CLOSE = "__close";
var __FX_COLORS = ["#ffd166", "#ef476f", "#06d6a0", "#118ab2", "#ffffff", "#c77dff", "#f78c6b"];
var __FX_ICONS = ["⭐", "🌟", "✨", "⭐", "🎈", "🎉"];

var __LENGTH = { width: 1, height: 1, left: 1, top: 1, right: 1, bottom: 1, minWidth: 1, minHeight: 1,
  maxWidth: 1, maxHeight: 1, margin: 1, marginTop: 1, marginLeft: 1, marginRight: 1, marginBottom: 1,
  padding: 1, paddingTop: 1, paddingLeft: 1, paddingRight: 1, paddingBottom: 1, fontSize: 1,
  borderRadius: 1, borderWidth: 1, gap: 1, letterSpacing: 1, lineHeight: 0 };

// a word without its accents, for clip ids: "ä" → "a", "ó" → "o", "ñ" → "n"
var __ACCENTS = { "ä": "a", "ö": "o", "å": "a", "á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ü": "u", "ñ": "n" };
function __plain(s) {
  var o = "";
  for (var i = 0; i < s.length; i++) { var c = s.charAt(i); o += __ACCENTS[c] || c; }
  return o;
}

var __seed = 12345;
// sound handles: rg.sound and rg.music number each sound they start
var __soundH = 0;
function __play(kind, name, opts) {
  var o = { h: ++__soundH };
  if (opts) for (var k in opts) o[k] = opts[k];
  __cmds.push([kind, __file(name), o]);
  return o.h;
}
function __soundCtl(op, h, opts) {
  var o = { h: h === undefined || h === null ? 0 : Number(h) || 0 };
  if (opts) for (var k in opts) o[k] = opts[k];
  __cmds.push(["soundctl", op, o]);
}
// A sound file named from the game's folder ("sounds/hop.wav") is read from
// the virtual directory as /games/<id>/sounds/hop.wav, as rg.asset does for
// pictures; a built-in effect's name ("jump") and an absolute path stay.
function __file(name) {
  var n = String(name);
  if (n.charAt(0) === "/" || (n.indexOf("/") < 0 && n.indexOf(".") < 0)) return n;
  return __dir + "/" + n;
}
var rg = {
  // sounds: a built-in effect's name ("jump", "coin", "click", "win",
  // "lose", "pop", "hit", "tick", "whoosh", "note") or a file in the game's
  // folder ("sounds/hop.wav"); opts: { volume, pitch, freq, loop (the file
  // plays again and again), fade (seconds from silence up to volume) }.
  // Returns the sound's handle for rg.stopSound, rg.soundVolume,
  // rg.pauseSound and rg.resumeSound (they control files and music; a
  // built-in effect is too short to need it).
  sound: function (name, opts) { return __play("sound", name, opts); },
  // stops sound h (rg.sound's or rg.music's handle), or every sound and the
  // music when h is left out; opts: { fade } seconds down to silence first
  stopSound: function (h, opts) { __soundCtl("stop", h, opts); },
  // sound h's volume (0..1, as opts.volume), reached in opts.fade seconds
  soundVolume: function (h, volume, opts) {
    var o = { volume: Number(volume) };
    if (opts && opts.fade) o.fade = opts.fade;
    __soundCtl("volume", h, o);
  },
  // sound h's speed and pitch together (1: as recorded, 2: an octave up),
  // reached in opts.fade seconds: an engine's loop follows its rpm
  soundPitch: function (h, pitch, opts) {
    var o = { pitch: Number(pitch) > 0 ? Number(pitch) : 1 };
    if (opts && opts.fade) o.fade = opts.fade;
    __soundCtl("pitch", h, o);
  },
  // holds sound h (all when left out) where it is; rg.resumeSound goes on
  pauseSound: function (h) { __soundCtl("pause", h, null); },
  resumeSound: function (h) { __soundCtl("resume", h, null); },
  // speech: voice clips rendered by crates/rg_voice from voice/fi.json (Finnish)
  // and voice/<lang>/*.json (English "en", Spanish "es") into /games/_voice/<lang>.
  // rg.say("hyva"), or a list said one after another: rg.say(["valitse", "punainen"]).
  // The language: "en:apple" in the id, or opts.lang, or else rg.lang when the
  // game sets one (default Finnish). An id that language has no clip for is
  // said in Finnish, so a game can move to another language clip by clip.
  // A new say cuts the one playing unless opts.queue; opts: { volume, queue,
  // lang }. rg.say([]) or rg.stopSay() is quiet.
  say: function (ids, opts) {
    var list = [], a = Array.isArray(ids) ? ids : [ids];
    if (a.length && !rg.speechOn()) return;
    var lang = (opts && opts.lang) || rg.lang || "fi";
    for (var i = 0; i < a.length; i++) {
      if (a[i] === undefined || a[i] === null || a[i] === "") continue;
      var id = String(a[i]);
      list.push(id.charAt(0) === "/" ? id : rg.voiceFile(id, lang));
    }
    var o = { list: list };
    if (opts) for (var k in opts) if (k !== "lang") o[k] = opts[k];
    __cmds.push(["say", list.length ? list[0] : "", o]);
  },
  // the file of a clip: "apple" (in `lang`) or "en:apple"; Finnish when the
  // language has no such clip
  voiceFile: function (id, lang) {
    var c = id.indexOf(":");
    if (c > 0 && c < 4) { lang = id.slice(0, c); id = id.slice(c + 1); }
    if (lang && lang !== "fi" && !rg.hasVoice(id, lang)) lang = "fi";
    return "/games/_voice/" + (lang || "fi") + "/" + id + ".wav";
  },
  // whether `lang` ("en", "es") has a clip `id` (Finnish: always true)
  hasVoice: function (id, lang) {
    if (!lang || lang === "fi") return true;
    var v = __voices[lang];
    return !!(v && v[id]);
  },
  stopSay: function () { rg.say([]); },
  // What lays out and draws the games: "evg" (EVG directly) or "dom"
  // (RangerDOM: a real DOM and CSS, docs/rangerdom.md), where the host has
  // both (rg.renderers). rg.setRenderer(r) keeps the choice for every game
  // and starts the running game again with it.
  renderer: "evg",
  renderers: ["evg"],
  setRenderer: function (r) {
    r = String(r);
    if (rg.renderers.indexOf(r) < 0 || r === rg.renderer) return;
    __cmds.push(["setting", "renderer", r]);
  },
  // How the phone paints: "gl" (everything with GLES 3, one surface) or
  // "canvas" (Android's 2D canvas, the old way), where it can do both
  // (rg.paints). rg.setPaint(p) keeps the choice; the app starts again with it.
  paint: "canvas",
  paints: [],
  setPaint: function (p) {
    p = String(p);
    if (rg.paints.indexOf(p) < 0 || p === rg.paint) return;
    __cmds.push(["setting", "paint", p]);
  },
  // Whether game `id` (this game when left out) talks: the player's choice in
  // the launcher's settings, else the game's default (game.json "speech",
  // true when missing). rg.setSpeech(id, on) keeps the choice for that game.
  speechOn: function (id) {
    id = id || __game;
    if (__speechSet[id] === true || __speechSet[id] === false) return __speechSet[id];
    if (id === __game) return __speech;
    for (var i = 0; i < __games.length; i++) if (__games[i].id === id) return __games[i].speech !== false;
    return true;
  },
  setSpeech: function (id, on) {
    __speechSet[String(id)] = !!on;
    __cmds.push(["setting", "speech", __speechSet]);
  },
  // the clip id of a number (0–100), a letter ("Ä" → "kirjain_ae", "Ñ" →
  // "kirjain_enye") or a word ("Ratón" → "sana_raton"), in any language
  sayId: {
    number: function (n) { return n >= 0 && n <= 100 ? "n" + Math.round(n) : ""; },
    letter: function (c) {
      var l = String(c).toLowerCase();
      return "kirjain_" + (l === "ä" ? "ae" : l === "ö" ? "oe" : l === "ñ" ? "enye" : __plain(l));
    },
    word: function (w) { return "sana_" + __plain(String(w).toLowerCase()).split(" ").join("_"); }
  },
  // The language every game uses: "fi", "en" or "es", chosen with the flags
  // in the launcher and kept for all games. rg.setLang("en") changes it.
  // rg.t("Valitse!", "Choose!", "¡Elige!") gives the text in the current
  // language (Finnish when the others are missing); rg.t({ fi, en, es }) too.
  lang: "fi",
  langs: ["fi", "en", "es"],
  flags: { fi: "🇫🇮", en: "🇬🇧", es: "🇪🇸" },
  setLang: function (l) {
    l = String(l);
    if (rg.langs.indexOf(l) < 0 || l === rg.lang) return;
    rg.lang = l;
    __cmds.push(["setting", "lang", l]);
  },
  t: function (fi, en, es) {
    if (fi !== null && typeof fi === "object") { var o = fi; fi = o.fi; en = o.en; es = o.es; }
    var v = rg.lang === "en" ? en : rg.lang === "es" ? es : fi;
    return v === undefined || v === null ? fi : v;
  },
  // music: a built-in tune ("happy", "calm", "chase") or a sound file,
  // played over and over (opts.loop false: once); opts: { volume, fade }.
  // One music at a time: new music stops the old. Returns its handle.
  music: function (name, opts) { return __play("music", name, opts); },
  // opts: { fade } seconds down to silence first
  stopMusic: function (opts) { __cmds.push(["stop", "music", opts && opts.fade ? { fade: opts.fade } : null]); },
  // a vibration in milliseconds, or a pattern [on, off, on, …]
  vibrate: function (ms) { __cmds.push(["vibrate", "", ms === undefined ? 30 : ms]); },
  // puts text on the clipboard (call it from a tap: a browser allows it
  // only then)
  copy: function (text) { __cmds.push(["copy", "", String(text)]); },
  // the web build opens another page of the same site ("/games/p/..."), as a
  // link does; elsewhere nothing happens
  open: function (path) { __cmds.push(["open", "", String(path)]); },
  save: function (key, value) {
    __saved[key] = value;
    __cmds.push(["save", String(key), value === undefined ? null : value]);
  },
  load: function (key, fallback) { return Object.prototype.hasOwnProperty.call(__saved, key) ? __saved[key] : fallback; },
  launch: function (id) { __cmds.push(["launch", String(id), null]); },
  exit: function () { if (__launcher) rg.quit(); else if (!__menu) return; else __cmds.push(["launch", "", null]); },
  // closes the app (Android); the web page stays
  quit: function () { __cmds.push(["quit", "", null]); },
  // a phone sensor on or off: "location" (GPS; the game gets onLocation(fix)
  // with { lat, lon, accuracy, speed, bearing, altitude, time }) or
  // "heading" (the compass; onHeading(deg), 0 = the phone's top points north)
  // or "mic" (the microphone's loudness, no recording and no network: about 20
  // times a second onMic({ db, talk }), db = loudness in dBFS, -100…0, talk =
  // true while the phone itself speaks or plays a sound, so a game can ignore
  // its own voice) or "orient" (the phone's whole turn, for looking around by
  // turning it: up to 60 times a second onOrient(m, t), m = 9 numbers, the rows
  // are the screen's right, up and out-of-screen axes in the world, x east,
  // y north, z up; t = the reading's own time in ms, for steps between readings).
  // Failures come as onSensor("error", { sensor, reason }).
  // a photo with the phone's camera: it goes to the phone's photo folder and
  // a small copy to "/save/photos/<id>.jpg" (thumbnail "<id>_t.jpg", for
  // <img src>); then onPhoto({ id, ok, path, thumb, w, h, reason }). id: letters,
  // digits, - and _. rg.deletePhoto(id) forgets the copies (the gallery keeps it).
  camera: function (id) { __cmds.push(["camera", String(id), null]); },
  deletePhoto: function (id) { __cmds.push(["photo-delete", String(id), null]); },
  sensor: function (name, on) { __cmds.push(["sensor", String(name), on !== false]); },
  title: function (t) { __cmds.push(["title", String(t), null]); },
  // the 3D layer (three.js on the web): rg.three("add", { id, shape, … })
  sim: function (op, args) { __cmds.push(["sim", String(op), args === undefined ? null : args]); },
  simState: null,
  // whether the host draws real heights on rg.three("planet") (`height`): the
  // ground's shape close by; a game stands on that ground only when true
  terrain: false,
  // VR (docs/vr.md): rg.xr.enter("vr" | "stereo", opts) puts the game's 3D
  // around the player: "vr" in a headset (Meta Quest: the app itself or the
  // Quest browser), "stereo" on a phone in a cardboard viewer (the phone's
  // turn looks around). The game camera is where the head is; the 2D view
  // floats as a panel the controllers point at (their trigger taps it).
  // opts: { scale (game units a metre, 1), rig ("yaw": the camera's heading
  // is ahead | "full": its whole turn, a cockpit | "fixed"), panel (false, or
  // { visible, distance, size (its longer side, m), drop, follow }), fov (stereo, degrees), ipd,
  // stereo (the eyes' distance against the real one: 1; 0 flat; more makes a
  // huge world look like a model) }. Planets, stars and particle runs show
  // in the eyes too.
  // rg.xr.state: { mode, running, vr, headset, head: { position, quaternion },
  // hands: [{ hand, position, quaternion, ray: { origin, direction }, trigger,
  // squeeze, stick: [x, y], a, b, menu, onPanel }] }, every frame. Events come
  // to onXR(e): { type: "start" | "end" | "error" | "button", mode, hand,
  // button, down, reason }. A trigger that misses the panel taps the 3D object
  // it points at (onClick, as a finger would).
  xr: {
    state: { mode: "", running: false, vr: false, headset: false, head: null, hands: [] },
    enter: function (mode, opts) {
      var a = {};
      if (opts && typeof opts === "object") for (var k in opts) a[k] = opts[k];
      a.mode = mode === "stereo" ? "stereo" : "vr";
      __cmds.push(["xr", "enter", a]);
    },
    exit: function () { __cmds.push(["xr", "exit", null]); },
    recenter: function () { __cmds.push(["xr", "recenter", null]); },
    set: function (opts) { __cmds.push(["xr", "set", opts || {}]); },
    // a controller's buzz: hand "left" | "right" | "both", strength 0…1, ms
    pulse: function (hand, strength, ms) { __cmds.push(["xr", "pulse", { hand: hand || "both", strength: strength === undefined ? 0.6 : +strength, ms: ms === undefined ? 60 : +ms }]); },
    // whether this device can show a headset session (else "stereo" only)
    supported: function () { return { vr: !!rg.xr.state.vr, stereo: true }; }
  },
  three: function (op, args) { __cmds.push(["three", String(op), args === undefined ? null : args]); },
  // a shader of the game's own: GLSL functions in a file of its folder, wrapped
  // by the engine (kind "liquid": vec4 liquid(Fluid f), for shape "splats"
  // with material: { shader: name, u: { ... } }); see shaders/README.md
  shader: function (name, opts) { __cmds.push(["shader", String(name), opts || {}]); },
  // a path in the game's folder, for <img src>
  asset: function (path) { return path.charAt(0) === "/" ? path : __dir + "/" + path; },
  games: function () { return __games; },
  // Downloadable games (the launcher's ⚙️ → Lataa pelejä): the list of games
  // the admin accepted on Sliqtly Games, installed into the app to play
  // offline. rg.store.available: this host can install (the phone app, the
  // web build). catalog() asks for the list, install(entry) installs one of
  // its entries, remove(id) takes an installed game away. Answers come to
  // onStore(ev): {type: "catalog", games: [...]}, {type: "progress", id,
  // done, total}, {type: "installed", id, version}, {type: "removed", id},
  // {type: "error", id?, reason: "offline" | "http" | "bad-pack" | "too-big"
  // | "no-base" | "storage", status?}. rg.games() is up to date before
  // onStore hears of an install; an installed game's rg.games() entry has
  // store: {id, version, kind, extends, source}.
  store: {
    available: false,
    url: "https://sliqtly.com/games/catalog.json",
    catalog: function () { __cmds.push(["store", "catalog", { url: rg.store.url }]); },
    install: function (g) {
      __cmds.push(["store", "install", { id: String(g.id), pack: String(g.pack), version: +g.version || 1, name: String(g.name || g.id),
        kind: g.kind === "addon" ? "addon" : "game", "extends": g["extends"] ? String(g["extends"]) : "", bytes: +g.bytes || 0, source: rg.store.url }]);
    },
    remove: function (id) { __cmds.push(["store", "remove", { id: String(id) }]); }
  },
  // seeded random numbers, the same on every platform
  // (rg_core's Rng: Park and Miller's minimal standard generator)
  seed: function (n) { __seed = Math.floor(n) % 2147483647; if (__seed < 0) __seed += 2147483647; if (__seed === 0) __seed = 1; },
  random: function () { __seed = (__seed * 48271) % 2147483647; return __seed / 2147483647; },
  range: function (lo, hi) { return lo + Math.floor(rg.random() * (hi - lo + 1)); },
  pick: function (arr) { return arr[Math.floor(rg.random() * arr.length)]; },
  shuffle: function (arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rg.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  },
  clamp: function (v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; },
  lerp: function (a, b, t) { return a + (b - a) * t; },
  ease: {
    out: function (t) { return 1 - (1 - t) * (1 - t); },
    inOut: function (t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; },
    back: function (t) { var c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    bounce: function (t) {
      var n = 7.5625, d = 2.75;
      if (t < 1 / d) return n * t * t;
      if (t < 2 / d) { t -= 1.5 / d; return n * t * t + 0.75; }
      if (t < 2.5 / d) { t -= 2.25 / d; return n * t * t + 0.9375; }
      t -= 2.625 / d; return n * t * t + 0.984375;
    }
  },
  // rectangles overlap: {x, y, w, h}
  // where the close button sits: "right" (the default), "left" or "none"
  closeButton: "right",
  // Celebration: stars and confetti burst from (x, y), the screen glows and
  // a cheerful sound plays. opts: { count, sound (false = silent), big }.
  // Made for success moments that a child who cannot read yet still sees.
  celebrate: function (x, y, opts) {
    opts = opts || {};
    if (x === undefined) { x = width / 2; y = height / 2; }
    var big = !!opts.big;
    var n = opts.count || (big ? 46 : 22);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, sp = (big ? 160 : 110) + Math.random() * (big ? 320 : 220);
      var icon = i % 3 === 0;
      __fx.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (big ? 260 : 160), t: 0,
        life: 1.1 + Math.random() * (big ? 0.9 : 0.5), rot: Math.random() * 360, vr: (Math.random() - 0.5) * 720,
        s: icon ? 18 + Math.random() * (big ? 26 : 14) : 6 + Math.random() * 7,
        icon: icon ? __FX_ICONS[i % __FX_ICONS.length] : "", c: __FX_COLORS[i % __FX_COLORS.length] });
    }
    if (big) {
      // confetti from the top edge as well
      for (var k = 0; k < 30; k++) __fx.push({ x: Math.random() * width, y: -20 - Math.random() * 120, vx: (Math.random() - 0.5) * 60,
        vy: 60 + Math.random() * 120, t: 0, life: 2.6, rot: Math.random() * 360, vr: (Math.random() - 0.5) * 400,
        s: 7 + Math.random() * 6, icon: "", c: __FX_COLORS[k % __FX_COLORS.length], slow: true });
    }
    if (__fx.length > 220) __fx.splice(0, __fx.length - 220);
    __flash = big ? 0.5 : 0.25;
    if (opts.sound !== false) rg.sound(big ? "win" : "star");
    rg.vibrate(big ? [30, 40, 60] : 25);
  },
  // the laid-out box {x, y, w, h} of the element with this id in the last
  // frame, or null (the first frame it is asked for); asking measures it
  // again for the next frame
  box: function (id) {
    __cmds.push(["measure", String(id), null]);
    return __boxes[id] || null;
  },
  hit: function (a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }
};

// Two or more phones together (rg.net). The host's transport carries lines
// of text: Bluetooth (RFCOMM) between Android phones, and on the web a
// BroadcastChannel between tabs of the same browser, so it can be tried with
// two tabs (web/kaksi.html). The phones are connected once, in the
// launcher's settings (⚙️ → Kaksi puhelinta): one hosts (rg.net.host()),
// the others look for it (rg.net.find(), then rg.net.join(peer.id) for one
// of rg.net.peers). Up to 7 guests on Bluetooth. The link stays up from game
// to game, and a guest follows the host: when the host starts a game, or
// goes back to the menu, the guests do too.
// rg.net.send(data) sends any JSON value: from the host to every guest (or
// to one: send(data, peerId)), from a guest to the host. Messages are
// wrapped with the game's id, so a phone in another game never gets them.
// The game hears everything in onNet(ev):
//   { type: "state", state }   "off" | "hosting" | "searching" | "connecting" | "connected" | "error"
//                              (with ev.reason on an error: "no-bluetooth", "bluetooth-off",
//                              "permission", "connect-failed", "busy")
//   { type: "peers", peers }   the phones found: [{ id, name, paired }]
//   { type: "join", peer }     a phone is in this game now ({ id, name, game })
//   { type: "leave", peer }    a phone left this game, or the link broke
//   { type: "other-game", peer, game }  a linked phone is in another game
//   { type: "message", from, data }
// rg.net.links are the linked phones (each with the game it is in) and
// rg.net.here() those in this game. rg.net.available is false when the host
// has no way to connect (no Bluetooth); rg.net.kind is "bluetooth" or "web".
// Invites: rg.net.invite() in a two-player game asks a paired phone or
// tablet that has RangerGames on the screen to come and play; it shows
// "Kaveri haluaa pelata: <game>" with yes and no (drawn by the engine, in
// whatever game it is in), and a yes opens the game there. Nothing happens
// when no such device answers. The game hears
//   { type: "invite", state: "sent" | "accepted" | "declined" | "none" }
// and then "join" as above; this phone leads (rg.net.role "host"), the other
// is the guest. rg.net.session is the game the two agreed on; the link ends
// when either leaves it. rg.net.cancelInvite() takes an invite back (when
// the player starts something else). An invite link does not make the other
// follow this one's games.
// A page on another screen follows the game (rg.remote): an instructor's
// laptop or tablet on the same Wi-Fi watches a diver in a headset and sends
// instructions. rg.remote.serve({ page }) has the host serve the game's page
// (default "remote/index.html" in the game's folder) at rg.remote.url: on
// Android a small HTTP server in the app (port 8790, a four-digit code in
// the path that stays the same from start to start, android/…/Remote.java),
// on the web a blob: page in the same browser that talks over a
// BroadcastChannel (web/js/remote.js). The page's side is in docs/remote.md.
// rg.remote.send(data) sends any JSON
// value to every open page; keep it small and a few times a second: the
// host keeps only the newest lines for a page that falls behind.
// The game hears onRemote(ev):
//   { type: "state", state, url }  "serving" | "off" | "error" (ev.reason)
//   { type: "open", id }  { type: "leave", id }  a page came or went
//   { type: "message", from, data }   what a page sent
// rg.remote.clients is how many pages are open. The server stops when
// another game starts.
var __remoteWait = true;   // true until __start; the options of a serve() made before it
rg.remote = {
  state: "off", url: "", code: "", clients: 0, reason: "",
  serve: function (opts) {
    opts = opts || {};
    // called from the game's top level: the game's id comes with __start
    if (__remoteWait) { __remoteWait = opts; return; }
    var page = String(opts.page || "remote/index.html");
    if (page.charAt(0) !== "/") page = "/games/" + __game + "/" + page;
    __cmds.push(["remote", "serve", { page: page, port: opts.port || 8790 }]);
  },
  send: function (data) { if (rg.remote.clients > 0) __cmds.push(["remote", "send", { text: JSON.stringify(data) }]); },
  stop: function () { __cmds.push(["remote", "stop", null]); }
};
function __remoteEvent(ev) {
  if (!ev) return;
  var out = null;
  if (ev.type === "state") {
    rg.remote.state = String(ev.state || "off"); rg.remote.reason = ev.reason || "";
    rg.remote.url = ev.url || (rg.remote.state === "off" ? "" : rg.remote.url);
    rg.remote.code = ev.code || rg.remote.code;
    if (rg.remote.state !== "serving") rg.remote.clients = 0;
    out = { type: "state", state: rg.remote.state, url: rg.remote.url, reason: rg.remote.reason };
  } else if (ev.type === "open" || ev.type === "leave") {
    rg.remote.clients = ev.clients || 0;
    out = { type: ev.type, id: ev.id };
  } else if (ev.type === "data") {
    var d = null;
    try { d = JSON.parse(ev.text); } catch (err) { d = ev.text; }
    out = { type: "message", from: ev.from, data: d };
  }
  if (out && typeof onRemote === "function") onRemote(out);
}

var __net = { links: {} };
rg.net = {
  available: false,
  kind: "",
  state: "off",
  reason: "",
  role: "",          // "host" or "guest" once hosting or joining
  name: "",          // this phone's name as the others see it
  peers: [],         // phones found by find()
  links: [],         // linked phones: [{ id, name, game }]
  // opts: { max } guests (1–7, default 7)
  host: function (opts) {
    rg.net.role = "host";
    __cmds.push(["net", "host", { game: __game, max: (opts && opts.max) || 7 }]);
  },
  find: function () { rg.net.role = "guest"; rg.net.peers = []; __cmds.push(["net", "find", { game: __game }]); },
  join: function (id) { rg.net.role = "guest"; __cmds.push(["net", "join", { id: String(id), game: __game }]); },
  send: function (data, to) {
    var text = JSON.stringify({ g: __game, d: data === undefined ? null : data });
    __cmds.push(["net", "send", to === undefined ? { text: text } : { text: text, to: String(to) }]);
  },
  close: function () { __cmds.push(["net", "close", null]); },
  connected: function () { return rg.net.links.length > 0; },
  here: function () { return rg.net.links.filter(function (l) { return l.game === __game; }); },
  session: "",       // the game an accepted invite is for
  // asks a paired device to play this game (sent once the host has said what is up)
  invite: function () {
    if (__launcher) return;
    __inv.want = true;
    if (__inv.info) __inviteGo();
  },
  cancelInvite: function () {
    __inv.want = false;
    if (!__inv.out) return;
    __inv.out = null;
    var l = rg.net.links[0];
    if (l && l.via && !rg.net.session) { __netSend(l.id, { $: "inv-x" }); __inv.closeAt = Date.now() + 1200; }
  }
};

// invites: out = this phone's own invite { t0, sent }; inn = one to answer
// { from, game, name, t0 }; closeAt: a link to close after its last message
var __inv = { want: false, info: false, out: null, inn: null, closeAt: 0 };
var __INV = "__inv", __INV_YES = "__inv_yes", __INV_NO = "__inv_no";
var INV_WAIT = 45000;

function __netSend(id, m) { __cmds.push(["net", "send", { to: String(id), text: JSON.stringify(m) }]); }

function __inviteGo() {
  __inv.want = false;
  if (!rg.net.available || rg.net.session === __game || rg.net.here().length || __inv.out) return;
  var ls = rg.net.links;
  if (ls.length) {
    // a link that is up: an invite link (send now); a settings link brings the other along by itself
    if (!ls[0].via) return;
    __netSend(ls[0].id, { $: "inv", g: __game, n: rg.net.name });
    __inv.out = { t0: Date.now(), sent: true };
  } else {
    __cmds.push(["net", "reach", { game: __game }]);
    __inv.out = { t0: Date.now(), sent: false };
  }
}

function __invEvent(state, peer) {
  if (typeof onNet === "function") onNet({ type: "invite", state: state, peer: peer || null });
}

// the answer on this phone's popup
function __invAnswer(yes) {
  var v = __inv.inn;
  if (!v) return;
  __inv.inn = null;
  rg.sound("click");
  if (!yes) { __netSend(v.from, { $: "inv-no" }); __inv.closeAt = Date.now() + 1500; return; }
  __netSend(v.from, { $: "inv-ok", g: v.game });
  __cmds.push(["net", "session", { game: v.game }]);
  rg.net.session = v.game;
  if (v.game !== __game) rg.launch(v.game);
}

// once a frame: invites that wait too long end
function __invFrame() {
  var now = Date.now();
  if (__inv.inn && now - __inv.inn.t0 > INV_WAIT - 5000) __invAnswer(false);
  if (__inv.out && now - __inv.out.t0 > INV_WAIT) { __inv.out = null; __cmds.push(["net", "close", null]); __invEvent("declined"); }
  if (__inv.closeAt && now > __inv.closeAt) {
    __inv.closeAt = 0;
    // only a link that is still an unanswered invite's
    if (!rg.net.session && !__inv.out && !__inv.inn && rg.net.links.length && rg.net.links[0].via) __cmds.push(["net", "close", null]);
  }
}

function __gameName(id) {
  for (var i = 0; i < __games.length; i++) {
    var g = __games[i];
    if (g.id !== id) continue;
    var tr = g.i18n && g.i18n[rg.lang];
    return { name: (tr && tr.name) || g.name || id, icon: g.icon || "🎲", color: g.color || "#3a86ff" };
  }
  return { name: id, icon: "🎲", color: "#3a86ff" };
}

// the popup: "Kaveri haluaa pelata: Shakki", yes / no
function __invPopup() {
  var v = __inv.inn, gn = __gameName(v.game);
  var w = Math.min(320, width - 32);
  var btn = function (id, label, bg) {
    return { t: "div", id: id, s: { width: (w / 2 - 24) + "px", height: "56px", borderRadius: "16px", backgroundColor: bg,
      alignItems: "center", justifyContent: "center", marginLeft: "6px", marginRight: "6px" },
      c: [{ t: "div", s: { fontSize: "22px", fontWeight: "700", color: "#ffffff" }, c: [label] }] };
  };
  return { t: "div", id: __INV, s: { position: "absolute", left: "0px", top: "0px", width: "100%", height: "100%",
    backgroundColor: "rgba(10,12,30,0.55)", alignItems: "center", justifyContent: "center" },
    c: [{ t: "div", s: { width: w + "px", borderRadius: "22px", backgroundColor: "#ffffff", borderWidth: "4px", borderColor: gn.color,
      alignItems: "center", paddingTop: "18px", paddingBottom: "18px" },
      c: [
        { t: "div", s: { fontSize: "44px" }, c: ["📱 " + gn.icon] },
        { t: "div", s: { fontSize: "19px", color: "#333355", marginTop: "6px" }, c: [rg.t("Kaveri haluaa pelata", "A friend wants to play", "Un amigo quiere jugar")] },
        { t: "div", s: { fontSize: "28px", fontWeight: "700", color: "#1d1d3a", marginTop: "4px", marginBottom: "16px" }, c: [gn.name] },
        { t: "div", s: { flexDirection: "row", justifyContent: "center" }, c: [
          btn(__INV_YES, "✔ " + rg.t("Kyllä", "Yes", "Sí"), "#2a9d4f"),
          btn(__INV_NO, "✖ " + rg.t("Ei", "No", "No"), "#8d99ae")
        ] }
      ] }] };
}

function __netLinks() {
  var a = [];
  for (var k in __net.links) a.push(__net.links[k]);
  rg.net.links = a;
}

// tells a linked phone which game this one is in (r: an answer, not answered again)
function __netHello(id, answer) {
  var m = { $: "hello", g: __game, n: rg.net.name, h: rg.net.role === "host" ? 1 : 0, l: __launcher ? 1 : 0 };
  if (answer) m.r = 1;
  __cmds.push(["net", "send", { to: String(id), text: JSON.stringify(m) }]);
}

function __netEvent(ev) {
  if (!ev || typeof ev !== "object") return;
  var out = null;
  if (ev.type === "info") {
    // at the start of every game: what the host can do and the links still up
    rg.net.available = !!ev.available; rg.net.kind = ev.kind || ""; rg.net.name = ev.name || rg.net.name;
    rg.net.state = ev.state || "off"; rg.net.role = ev.role || "";
    __net.links = {};
    var ls = ev.links || [];
    var invLink = false;
    for (var i = 0; i < ls.length; i++) {
      __net.links[ls[i].id] = { id: String(ls[i].id), name: ls[i].name || "", game: "", host: false, via: ls[i].via || "" };
      if (ls[i].via) invLink = true;
    }
    __netLinks();
    // an invite's link lasts while both are in the game it was for
    rg.net.session = ev.session || "";
    if (invLink && rg.net.session !== __game) {
      rg.net.session = "";
      __net.links = {}; __netLinks();
      __cmds.push(["net", "close", null]);
    } else {
      for (var j = 0; j < ls.length; j++) __netHello(ls[j].id, false);
    }
    __inv.info = true;
    if (__inv.want) __inviteGo();
    return;
  } else if (ev.type === "state") {
    rg.net.state = String(ev.state); rg.net.reason = ev.reason || "";
    if (ev.state === "off" || ev.state === "error") {
      __net.links = {}; __netLinks(); if (ev.state === "off") rg.net.role = "";
      rg.net.session = ""; __inv.inn = null;
      // nobody answered the invite (no paired device with the app on the screen)
      if (__inv.out) { __inv.out = null; __invEvent(ev.reason === "no-friend" ? "none" : "declined"); }
    }
    out = { type: "state", state: rg.net.state, reason: rg.net.reason };
  } else if (ev.type === "peers") {
    rg.net.peers = ev.peers || [];
    out = { type: "peers", peers: rg.net.peers };
  } else if (ev.type === "open") {
    // a link is up: say which game this phone is in; "join" comes with the answer
    var p0 = ev.peer || {};
    if (ev.role) rg.net.role = ev.role;
    __net.links[p0.id] = { id: String(p0.id), name: p0.name || "", game: "", host: false, via: p0.via || "" };
    __netLinks();
    __netHello(p0.id, false);
    // this phone reached a friend for its invite: ask now
    if (p0.via === "reach" && __inv.out && !__inv.out.sent) {
      __netSend(p0.id, { $: "inv", g: __game, n: rg.net.name });
      __inv.out.sent = true;
      __invEvent("sent", __net.links[p0.id]);
    }
    return;
  } else if (ev.type === "leave") {
    var p1 = ev.peer || {}, had = __net.links[p1.id];
    delete __net.links[p1.id]; __netLinks();
    if (__inv.inn && __inv.inn.from === p1.id) __inv.inn = null;
    if (!rg.net.links.length) rg.net.session = "";
    if (__inv.out && !rg.net.links.length) { __inv.out = null; __invEvent("declined"); }
    if (had) out = { type: "leave", peer: had };
  } else if (ev.type === "data") {
    var m = null;
    try { m = JSON.parse(ev.text); } catch (err) { m = null; }
    if (!m || typeof m !== "object") return;
    var l = __net.links[ev.from];
    if (m.$ === "hello") {
      if (!l) return;
      if (!m.r) __netHello(ev.from, true);
      var was = l.game;
      l.game = String(m.g || ""); l.host = !!m.h; if (m.n) l.name = String(m.n);
      __netLinks();
      // a guest goes where its host goes (not on an invite's link: there the
      // other only asks, and the link ends when either leaves the game)
      if (l.via && rg.net.session && was === rg.net.session && l.game !== rg.net.session) {
        rg.net.session = "";
        __cmds.push(["net", "close", null]);
      } else if (l.host && rg.net.role === "guest" && l.game !== __game && !l.via) {
        if (m.l) { if (!__launcher) rg.exit(); }
        else rg.launch(l.game);
      }
      if (l.game === __game && was !== __game) out = { type: "join", peer: l };
      else if (l.game !== __game && was === __game) out = { type: "leave", peer: l };
      else if (l.game !== __game) out = { type: "other-game", peer: l, game: l.game };
    } else if (m.$ === "inv") {
      if (!l) return;
      // busy: playing with someone, or another invite on the screen
      if (__inv.inn || __inv.out || rg.net.session || rg.net.links.length > 1) { __netSend(ev.from, { $: "inv-no", busy: 1 }); return; }
      __inv.inn = { from: String(ev.from), game: String(m.g || ""), name: String(m.n || l.name || ""), t0: Date.now() };
      rg.sound("note");
      rg.vibrate([40, 60, 40]);
      out = { type: "invite", state: "asked", peer: l, game: __inv.inn.game };
    } else if (m.$ === "inv-x") {
      if (__inv.inn && __inv.inn.from === String(ev.from)) __inv.inn = null;
      return;
    } else if (m.$ === "inv-ok") {
      if (!__inv.out) return;
      __inv.out = null;
      __cmds.push(["net", "session", { game: __game }]);
      rg.net.session = __game;
      out = { type: "invite", state: "accepted", peer: l || null };
    } else if (m.$ === "inv-no") {
      if (!__inv.out) return;
      __inv.out = null;
      __cmds.push(["net", "close", null]);
      out = { type: "invite", state: "declined", peer: l || null };
    } else if (m.g === __game) {
      out = { type: "message", from: String(ev.from), data: m.d };
    }
  }
  if (out && typeof onNet === "function") onNet(out);
}

// Appends n's serialized form to out; answers whether it registered a handler.
function __ser(n, out) {
  if (n === null || n === undefined || n === true || n === false) return false;
  if (Array.isArray(n)) {
    var any = false;
    for (var i = 0; i < n.length; i++) if (__ser(n[i], out)) any = true;
    return any;
  }
  if (typeof n !== "object") { out.push(String(n)); return false; }
  if (typeof n.type !== "string") return false;
  // the 3D world (three.js's names, three.js): kept out of the 2D layout
  if (n.type === "scene3d") { __scene3d = __ser3(n); return true; }
  if (n.__s !== undefined && !(n.__s.id && __animStyle[n.__s.id])) { out.push(n.__s); return false; }
  var handlers = false;
  var e = { t: n.type };
  var p = n.props || {};
  for (var k in p) {
    var v = p[k];
    if (v === null || v === undefined || v === false || k === "key" || k === "children") continue;
    if (typeof v === "function") {
      if (k.slice(0, 2) !== "on") continue;
      if (!e.id) e.id = p.id ? String(p.id) : "__h" + (__ids++);
      __handlers[e.id + ":" + k.slice(2).toLowerCase()] = v;
      handlers = true;
    } else if (k === "className" || k === "class") {
      e.cls = String(v);
    } else if (k === "id") {
      e.id = String(v);
    } else if (k === "style" && typeof v === "object") {
      var s = {};
      for (var sk in v) {
        var sv = v[sk];
        if (sv === null || sv === undefined || sv === false) continue;
        s[sk] = typeof sv === "number" && __LENGTH[sk] ? sv + "px" : String(sv);
      }
      e.s = s;
    } else {
      if (!e.a) e.a = {};
      e.a[k] = String(v);
    }
  }
  // rg.animate("#id", …): this frame's animated style over the element's own
  if (e.id && typeof __animStyle === "object" && __animStyle[e.id]) {
    var as = __animStyle[e.id];
    if (!e.s) e.s = {};
    for (var ak in as) e.s[ak] = as[ak];
    handlers = true;
  }
  var kids = n.children || [];
  if (kids.length) {
    e.c = [];
    for (var j = 0; j < kids.length; j++) if (__ser(kids[j], e.c)) handlers = true;
  }
  if (!handlers) Object.defineProperty(n, "__s", { value: e, enumerable: false });
  out.push(e);
  return handlers;
}

function __handler(id, type) {
  return id ? __handlers[id + ":" + type] : undefined;
}

// One frame: arg is the engine's JSON (size, time, input, events…); the
// answer is { tree, cmds, scene3d? }, which the engine reads from the value
// itself (Script::call_json). __frame gives it as text for older hosts.
function __frame(arg) {
  return JSON.stringify(__frameObj(arg));
}

function __frameObj(arg) {
  var a = JSON.parse(arg);
  width = a.w;
  height = a.h;
  // the animations (anim.js): their values and events, before the game's own code
  if (typeof __animFrame === "function") __animFrame(a);
  __input.keys = a.input.keys;
  __input.pointer = a.input.pointer;
  __input.pointers = a.input.pointers;
  __input.time = a.time;
  rg.simState = a.sim === undefined ? null : a.sim;
  if (a.xr) {
    var xev = a.xr.events || [];
    delete a.xr.events;
    rg.xr.state = a.xr;
    for (var xi = 0; xi < xev.length; xi++) if (typeof onXR === "function") onXR(xev[xi]);
  }
  __boxes = a.boxes || {};
  var ev = a.events;
  for (var i = 0; i < ev.length; i++) {
    var e = ev[i];
    // the RangerDOM renderer names the page's node under the finger (js/dom.js)
    if (typeof __rgDom === "object" && typeof e.id === "string" && e.id.slice(0, 5) === "#dom:") e.id = __rgDom.target(e.id.slice(5));
    var info = { x: e.x, y: e.y, id: e.id, pointer: e.pointer };
    var h3 = e.hit && e.hit.id ? e.hit : null;   // the 3D object (with a handler) under the finger
    if (e.hit) info.hit = __hitEvent(e.hit, e);
    if (e.type === "keydown") { if (typeof onKeyDown === "function") onKeyDown(e.key, __input); }
    else if (e.type === "keyup") { if (typeof onKeyUp === "function") onKeyUp(e.key, __input); }
    else if (e.type === "sensor") {
      var data = null;
      try { data = JSON.parse(e.id || "null"); } catch (err) { data = null; }
      if (e.key === "location" && typeof onLocation === "function") onLocation(data);
      else if (e.key === "heading" && typeof onHeading === "function") onHeading(data && data.deg);
      else if (e.key === "mic") { if (typeof onMic === "function" && data) onMic(data); }
      else if (e.key === "orient") { if (typeof onOrient === "function" && data && data.m) onOrient(data.m, data.t); }
      else if (e.key === "photo" && typeof onPhoto === "function") onPhoto(data);
      else if (e.key === "net") __netEvent(data);
      else if (e.key === "remote") __remoteEvent(data);
      else if (e.key === "store") {
        if (data && data._games) { __games = data._games; delete data._games; }
        if (typeof onStore === "function" && data) onStore(data);
      }
      else if (e.key === "wheel") { if (data) __orbitWheel(data.dy); if (typeof onWheel === "function" && data) onWheel(data.dy, data); }
      else if (typeof onSensor === "function") onSensor(e.key, data);
    }
    else if (e.type === "back") { if (typeof onBack === "function") { onBack(); } else { rg.exit(); } }
    else if (e.type === "pointerdown") {
      __downTarget[e.pointer] = e.id;
      if (e.id === __CLOSE) continue;
      if (__inv.inn) continue;   // the invite popup covers the game
      var hd = __handler(e.id, "pointerdown");
      if (hd) { hd(info); continue; }
      __orbitDown(e);
      __down3d[e.pointer] = h3 ? h3.id : undefined;
      var hd3 = h3 ? __handler(h3.id, "pointerdown") : undefined;
      if (hd3) hd3(info.hit);
      else if (typeof onPointerDown === "function") onPointerDown(e.x, e.y, info);
    } else if (e.type === "pointerup") {
      if (e.id === __CLOSE) { if (__downTarget[e.pointer] === __CLOSE) __close(); __downTarget[e.pointer] = undefined; continue; }
      if (__inv.inn) {
        if ((e.id === __INV_YES || e.id === __INV_NO) && __downTarget[e.pointer] === e.id) __invAnswer(e.id === __INV_YES);
        __downTarget[e.pointer] = undefined;
        continue;
      }
      // a drag that turned the orbit camera is not a tap
      info.dragged = __orbitUp(e);
      var hu = __handler(e.id, "pointerup");
      var down3 = __down3d[e.pointer];
      __down3d[e.pointer] = undefined;
      var hu3 = !hu && h3 ? __handler(h3.id, "pointerup") : undefined;
      var hc3 = !hu && h3 && !info.dragged && down3 === h3.id ? __handler(h3.id, "click") : undefined;
      if (hu) hu(info);
      else if (hu3 || hc3) { if (hu3) hu3(info.hit); if (hc3) hc3(info.hit); }
      else if (typeof onPointerUp === "function") onPointerUp(e.x, e.y, info);
      // a tap: down and up on the same element
      if (e.id && __downTarget[e.pointer] === e.id) {
        var hc = __handler(e.id, "click");
        if (hc) hc(info);
      }
      __downTarget[e.pointer] = undefined;
    }
  }
  __orbitFrame(a.dt);
  __invFrame();
  if (typeof tick === "function") tick(a.dt, __input);
  __handlers = {};
  __ids = 0;
  __fxStep(a.dt);
  var out = [];
  __scene3d = null;
  __orbit.seen = null;
  __ser(typeof view === "function" ? view() : null, out);
  // <orbitControls> applies from the next frame on (the camera may come first in the tree)
  if (!__orbit.seen) { __orbit.st = null; __orbit.drag = null; }
  __orbit.cfg = __orbit.seen;
  var over = __overlay();
  var tree = out.length === 1 && over.length === 0 ? out[0] : { t: "div", s: { width: "100%", height: "100%" }, c: out.concat(over) };
  var cmds = __cmds;
  __cmds = [];
  // the RangerDOM renderer: the tree goes into the document, not to the engine
  if (typeof __rgDom === "object") { __rgDom.apply(tree); tree = null; }
  return __scene3d ? { tree: tree, cmds: cmds, scene3d: __scene3d } : { tree: tree, cmds: cmds };
}

// dev reload (scripts/dev.sh): rg.onHot(fn) gives the state to keep, the
// game started again from the new files finds it in rg.hot (null otherwise)
rg.hot = null;
var __hotFn = null;
rg.onHot = function (fn) { __hotFn = fn; };
function __hotSave() {
  if (typeof __hotFn !== "function") return "null";
  var v = __hotFn();
  return v === undefined ? "null" : JSON.stringify(v);
}

function __close() {
  rg.sound("click");
  if (typeof onClose === "function") { if (onClose() === false) return; }
  rg.exit();
}

function __fxStep(dt) {
  if (__flash > 0) __flash = Math.max(0, __flash - dt);
  if (!__fx.length) return;
  var keep = [];
  for (var i = 0; i < __fx.length; i++) {
    var p = __fx[i];
    p.t += dt;
    if (p.t >= p.life) continue;
    p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
    if (p.slow) p.vx += Math.sin(p.t * 4 + p.rot) * 30 * dt; else { p.vy += 520 * dt; p.vx *= 1 - dt * 0.8; }
    keep.push(p);
  }
  __fx = keep;
}

// what the engine draws above the game: the celebration and the close button
function __overlay() {
  var o = [];
  if (__flash > 0) o.push({ t: "div", s: { position: "absolute", left: "0px", top: "0px", width: "100%", height: "100%",
    backgroundColor: "#fff6c2", opacity: String(__flash * 0.6) } });
  for (var i = 0; i < __fx.length; i++) {
    var p = __fx[i];
    var fade = p.t > p.life - 0.35 ? (p.life - p.t) / 0.35 : 1;
    if (p.icon) o.push({ t: "div", s: { position: "absolute", left: (p.x - p.s / 2) + "px", top: (p.y - p.s / 2) + "px",
      fontSize: p.s + "px", opacity: String(fade), transform: "rotate(" + Math.round(p.rot) + "deg)" }, c: [p.icon] });
    else o.push({ t: "div", s: { position: "absolute", left: (p.x - p.s / 2) + "px", top: (p.y - p.s / 4) + "px",
      width: p.s + "px", height: (p.s / 2) + "px", borderRadius: "2px", backgroundColor: p.c, opacity: String(fade),
      transform: "rotate(" + Math.round(p.rot) + "deg)" } });
  }
  if ((!__launcher || __app) && __menu && rg.closeButton !== "none") {
    var left = rg.closeButton === "left";
    var pos = { position: "absolute", top: "8px", width: "40px", height: "40px", borderRadius: "20px",
      backgroundColor: "rgba(0,0,0,0.35)", borderWidth: "2px", borderColor: "rgba(255,255,255,0.85)",
      alignItems: "center", justifyContent: "center" };
    if (left) pos.left = "8px"; else pos.left = (width - 48) + "px";
    o.push({ t: "div", id: __CLOSE, s: pos, c: [{ t: "div", s: { fontSize: "22px", fontWeight: "700", color: "#ffffff" }, c: ["✕"] }] });
  }
  if (__inv.inn) o.push(__invPopup());
  return o;
}

// the settings (the language) before the game's own script runs, so its
// top-level constants can use rg.t and rg.lang
function __settings(st) {
  st = st || {};
  rg.lang = rg.langs.indexOf(st.lang) >= 0 ? st.lang : "fi";
  __speechSet = {};
  if (st.speech && typeof st.speech === "object") for (var k in st.speech) __speechSet[k] = !!st.speech[k];
}

function __start(arg) {
  var a = JSON.parse(arg);
  width = a.w;
  height = a.h;
  __game = a.game;
  __dir = a.dir;
  __saved = a.saved || {};
  __settings(a.settings);
  __games = a.games || [];
  __voices = {};
  var vs = a.voices || {};
  for (var vl in vs) { var m = {}; for (var vi = 0; vi < vs[vl].length; vi++) m[vs[vl][vi]] = true; __voices[vl] = m; }
  __launcher = !!a.launcher;
  __menu = a.menu !== false;
  __app = !!a.app;
  __net.links = {};
  rg.net.peers = []; rg.net.links = []; rg.net.reason = ""; rg.net.session = "";
  __inv.want = false; __inv.info = false; __inv.out = null; __inv.inn = null; __inv.closeAt = 0;
  rg.remote.state = "off"; rg.remote.url = ""; rg.remote.clients = 0; rg.remote.reason = "";
  var rw = __remoteWait;
  __remoteWait = false;
  if (rw && rw !== true) rg.remote.serve(rw);
  __speech = a.speech !== false;
  rg.renderers = a.renderers || ["evg"];
  rg.store.available = !!a.store;
  rg.renderer = a.renderer || "evg";
  rg.paints = a.paints || [];
  rg.paint = a.paint || "canvas";
  rg.terrain = !!a.terrain;
  rg.detail = !!a.detail;
  rg.seed(a.seed || 1);
  if (typeof init === "function") init();
  var cmds = __cmds;
  __cmds = [];
  return JSON.stringify(cmds);
}
