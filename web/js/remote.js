// SPDX-License-Identifier: AGPL-3.0-or-later
//
// rg.remote on the web: the game's page (e.g. a dive instructor's view) opens
// in another tab of the same browser from a blob: address, and the two talk
// over a BroadcastChannel. On Android the app serves the same page over the
// Wi-Fi instead (android/…/Remote.java); both give the engine the same events
// ({type: "state" | "open" | "leave" | "data"}, see rg.remote in
// crates/rg_engine/src/js/runtime.js), so a page made for the headset can be
// tried on one computer. The page's side is in docs/remote.md.
//
// Embedded (?remote=parent in an iframe): the page that holds the iframe is
// the one watching page, over postMessage. The instructor's page uses this to
// draw the dive in 3D with the browser build of the same game.
(function (global) {
  "use strict";
  var CHANNEL = "rangergames-remote";
  var PING_MS = 2000, DEAD_MS = 7000;

  function RgRemote(emit, read) {
    this.emit = emit;           // emit(event): to the engine
    this.read = read;           // read(path): a file of the virtual directory, or null
    this.url = "";
    this.on = false;
    this.pages = {};            // id -> last seen
    this.ch = null;
    var self = this;
    this.parent = global.parent && global.parent !== global && /[?&]remote=parent(&|$)/.test(global.location.search);
    if (this.parent) {
      global.addEventListener("message", function (e) {
        var d = e.data;
        if (e.source !== global.parent || !d || d.rg !== "remote" || !self.on) return;
        if (typeof d.text === "string") self.emit({ type: "data", from: 1, text: d.text });
      });
    } else if (typeof BroadcastChannel !== "undefined") {
      this.ch = new BroadcastChannel(CHANNEL);
      this.ch.onmessage = function (e) { self.receive(e.data); };
      setInterval(function () { self.ping(); }, PING_MS);
    }
  }

  // a command from the game: ["remote", op, args]
  RgRemote.prototype.command = function (op, a) {
    a = a || {};
    if (op === "serve" && this.parent) {
      // the holding page is the one page, open from the start
      var was = this.on;
      this.on = true;
      this.emit({ type: "state", state: "serving", url: "", code: "parent", port: 0 });
      if (!was) this.emit({ type: "open", id: 1, clients: 1 });
      global.parent.postMessage({ rg: "remote", k: "ready" }, "*");
      return;
    }
    if (op === "send" && this.parent) {
      if (this.on) global.parent.postMessage({ rg: "remote", text: String(a.text) }, "*");
      return;
    }
    if (op === "stop" && this.parent) {
      if (this.on) { this.on = false; this.emit({ type: "leave", id: 1, clients: 0 }); this.emit({ type: "state", state: "off" }); }
      return;
    }
    if (op === "serve") {
      if (!this.ch) { this.emit({ type: "state", state: "error", reason: "no-network" }); return; }
      // the page is read once the engine's call that asked for it has returned
      var self = this;
      setTimeout(function () { self.serve(a); }, 0);
    } else if (op === "send") {
      if (this.on && this.ch) this.ch.postMessage({ k: "data", text: String(a.text) });
    } else if (op === "stop") {
      if (!this.on) return;
      this.on = false;
      for (var id in this.pages) this.emit({ type: "leave", id: +id, clients: 0 });
      this.pages = {};
      this.emit({ type: "state", state: "off" });
    }
  };

  RgRemote.prototype.serve = function (a) {
    var bytes = this.read(String(a.page || ""));
    var html = bytes || new TextEncoder().encode("<!doctype html><title>?</title>no page");
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    this.on = true;
    this.emit({ type: "state", state: "serving", url: this.url, code: "web", port: 0 });
    // pages left open from the last start come back
    this.ch.postMessage({ k: "again" });
  };

  // after the host painted a frame (host.js frameTime): while a page asks for
  // the view, 4 times a second, the visible canvases scaled into one JPEG,
  // in the same task as the painting (a WebGL canvas is still readable then)
  RgRemote.prototype.afterPaint = function (layers, view, dpr) {
    if (!this.on || !this.viewWanted || Date.now() - this.viewWanted > 1500) return;
    var now = Date.now();
    if (now - (this.viewAt || 0) < 250) return;
    this.viewAt = now;
    // the game's part of the canvases (the page round it, e.g. the phone frame, left out)
    var k = dpr || 1, v = view || { scale: 1, x: 0, y: 0, w: 0, h: 0 };
    var sx = v.x * k, sy = v.y * k, sw = v.w * v.scale * k, sh = v.h * v.scale * k;
    if (!(sw > 0 && sh > 0)) return;
    var w = 480, h = Math.max(1, Math.round(w * sh / sw));
    var c = this.viewCanvas || (this.viewCanvas = document.createElement("canvas"));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    var g = c.getContext("2d");
    g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
    for (var j = 0; j < layers.length; j++) {
      var l = layers[j];
      if (l && l.width > 0 && l.style.visibility !== "hidden") { try { g.drawImage(l, sx, sy, sw, sh, 0, 0, w, h); } catch (e) { } }
    }
    try { this.ch.postMessage({ k: "frame", url: c.toDataURL("image/jpeg", 0.7) }); } catch (e) { }
  };

  RgRemote.prototype.count = function () { return Object.keys(this.pages).length; };

  RgRemote.prototype.receive = function (m) {
    if (!m || !this.on || !m.c) return;
    // the page shows the game's view (on Android: view.mjpg, the headset's eye)
    if (m.k === "view") { this.viewWanted = Date.now(); return; }
    var known = !!this.pages[m.c];
    this.pages[m.c] = Date.now();
    if (!known) this.emit({ type: "open", id: m.c, clients: this.count() });
    if (m.k === "send") this.emit({ type: "data", from: m.c, text: String(m.text) });
    else if (m.k === "bye") this.drop(m.c);
  };

  RgRemote.prototype.drop = function (id) {
    if (!this.pages[id]) return;
    delete this.pages[id];
    this.emit({ type: "leave", id: id, clients: this.count() });
  };

  RgRemote.prototype.ping = function () {
    var now = Date.now();
    for (var id in this.pages) if (now - this.pages[id] > DEAD_MS) this.drop(+id);
  };

  global.RgRemote = RgRemote;
})(typeof window !== "undefined" ? window : this);
