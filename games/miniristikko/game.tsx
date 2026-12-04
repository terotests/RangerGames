// Miniristikko: pieni kuvaristikko lapsille (1.–2. lk äidinkieli: kirjaimet ja sanat).
// Kuva on ruudussa sanan edessä, nuoli näyttää suunnan. Napauta kuvaa → kuulet sanan.
// Kirjaimet ovat reunoilla; lapsi vetää ne ruutuihin. Väärä kirjain pomppaa takaisin.
// Malli: Katso (käsi näyttää yhden sanan) -> Yhdessä (vihje hehkuu, jos odottaa) -> Itse -> Mestari.
// Muistutus vain hiljaisuuden jälkeen: 45 s ja 105 s, sitten ei enää.

import { DUR } from "lib/dur";
import { vplay, vstop, LEN } from "lib/voice";
import { PUZZLES, PZ, PW } from "lib/puzzles";

type Cell = { ch: string; r: number; c: number; filled: boolean; words: number[] };
type Tile = { ch: string; hx: number; hy: number; x: number; y: number; cell: string; col: number };

const LEVELS = [
  { name: "Kaksi sanaa", sub: "lyhyet sanat", icon: "🚗", sticker: "🐱", intro: "mr_intro1" },
  { name: "Kolme sanaa", sub: "nuoli näyttää suunnan", icon: "🚲", sticker: "🦉", intro: "mr_intro2" },
  { name: "Neljä sanaa", sub: "sanat ristiin", icon: "🎁", sticker: "🌈", intro: "mr_intro3" },
  { name: "Viisi sanaa", sub: "iso ristikko", icon: "🏰", sticker: "👑", intro: "mr_intro4" },
];
const PER_LEVEL = 3;
const PRAISE = ["mr_hienoa", "mr_oikein", "mr_mahtavaa", "mr_taitava"];
const TILE_COLORS = ["#ffd8a8", "#d0ebff", "#d3f9d8", "#ffdeeb", "#e5dbff", "#fff3bf", "#c5f6fa"];
const T = 50;        // kirjainlaatan koko
const PITCH = 56;    // laattojen väli

// ---------- tila ----------
let screen: "menu" | "intro" | "play" | "done" = "menu";
let level = 0, master = false;
let order: number[] = [];
let pi = 0, t = 0, introClock = 0;
let done: number[] = [0, 0, 0, 0];
let P: PZ = PUZZLES[0][0];
let cells: { [k: string]: Cell } = {};
let tiles: Tile[] = [];
let wordDone: boolean[] = [];
let wordWrong: number[] = [];
let S = 56, gx = 0, gy = 116;
let dragI = -1, grabX = 0, grabY = 0, dragX = 0, dragY = 0;
let flyI = -1, flyT = 0, flyX0 = 0, flyY0 = 0;
let shakeKey = "", shakeClock = 9;
let hopWord = -1, hopClock = 9, activeWord = -1, activeClock = 9;
let hintKey = "", hintTile = -1;
let solved = false, solvedClock = 0;
let idle = 0, remind = 0, hintIdle = 0;
let demo = false, demoPhase = 0, demoClock = 0, demoLetter = 0, demoTile = -1;
let guided = false;

// ---------- puhe ----------
let queue: { p: string; at: number }[] = [];
let playEnd = 0;   // milloin soiva klippi loppuu: uusi puhe ei ala sen päälle
let speakT = 0, speakEnd = 0;
function clipLen(k: string) { return (DUR[k] || 1.2) * LEN + 0.25; }
function say(...ps: string[]) {
  queue = []; let at = Math.max(speakT, playEnd + 0.1);
  for (const p of ps) { queue.push({ p, at }); at += clipLen(p); }
  speakEnd = at;
}
function quiet() { return speakT > speakEnd + 0.2; }
function wid(w: string) { return "mr_w_" + w.toLowerCase().split("ä").join("ae").split("ö").join("oe"); }

// ---------- ristikko ----------
function key(r: number, c: number) { return r + "," + c; }
function wordCells(w: PW) { const out: string[] = []; for (let i = 0; i < w.w.length; i++) out.push(key(w.r + (w.d ? i : 0), w.c + (w.d ? 0 : i))); return out; }
function clueRC(w: PW) { return w.d ? [w.r - 1, w.c] : [w.r, w.c - 1]; }
function cellXY(k: string) { const c = cells[k]; return { x: gx + c.c * S, y: gy + c.r * S }; }

function layout() {
  const avail = height - gy - 3 * PITCH - 16;
  S = Math.floor(Math.min(62, 330 / P.w, avail / P.h));
  gx = Math.round((width - S * P.w) / 2);
}

function makeSlots(n: number) {
  const gh = S * P.h, gw = S * P.w;
  const cols = Math.floor((width - 8) / PITCH);
  const x0 = (width - cols * PITCH) / 2 + (PITCH - T) / 2;
  const rowAt = (y: number) => { const r: { x: number; y: number }[] = []; for (let i = 0; i < cols; i++) r.push({ x: x0 + i * PITCH, y: y }); return r; };
  const yb = gy + gh + 12;
  const bottom1 = rowAt(yb), bottom2 = rowAt(yb + PITCH), bottom3 = rowAt(yb + 2 * PITCH);
  const sides: { x: number; y: number }[] = [];
  if (gx >= T + 6) {
    const cy = Math.max(1, Math.floor(gh / PITCH));
    for (let i = 0; i < cy; i++) {
      const y = gy + i * PITCH + (gh - cy * PITCH) / 2 + (PITCH - T) / 2;
      sides.push({ x: gx / 2 - T / 2, y: y });
      sides.push({ x: gx + gw + (width - gx - gw) / 2 - T / 2, y: y });
    }
  }
  const top = rowAt(60);
  const fit3 = yb + 2 * PITCH + T <= height - 4;
  const all = fit3 ? bottom1.concat(sides, bottom2, bottom3, top) : bottom1.concat(sides, bottom2, top, bottom3);
  return all.slice(0, n);
}

function startPuzzle() {
  P = PUZZLES[level][order[pi]];
  layout();
  cells = {};
  for (let wi = 0; wi < P.words.length; wi++) {
    const w = P.words[wi];
    const ks = wordCells(w);
    for (let i = 0; i < ks.length; i++) {
      const k = ks[i];
      if (!cells[k]) cells[k] = { ch: w.w[i], r: w.r + (w.d ? i : 0), c: w.c + (w.d ? 0 : i), filled: false, words: [] };
      cells[k].words.push(wi);
    }
  }
  const letters: string[] = [];
  for (const k in cells) letters.push(cells[k].ch);
  const mixed = rg.shuffle(letters.slice());
  const slots = makeSlots(mixed.length);
  tiles = [];
  for (let i = 0; i < mixed.length; i++) {
    const s = slots[i] || { x: 10 + (i % 6) * PITCH, y: height - T - 10 };
    tiles.push({ ch: mixed[i], hx: s.x, hy: s.y, x: s.x, y: s.y, cell: "", col: i % TILE_COLORS.length });
  }
  wordDone = P.words.map(() => false);
  wordWrong = P.words.map(() => 0);
  dragI = -1; flyI = -1; solved = false; solvedClock = 0;
  hintKey = ""; hintTile = -1; idle = 0; remind = 0; hintIdle = 0;
  hopWord = -1; activeWord = -1; shakeKey = "";
  demo = !master && level === 0 && pi === 0;
  guided = !master && !demo && (level === 0 || (level === 1 && pi === 0));
  demoPhase = 0; demoClock = 0; demoLetter = 0; demoTile = -1;
  const pre: string[] = [];
  if (master && pi === 0) pre.push("mr_mestari");
  else if (demo) pre.push("mr_katso");
  if (pre.length) say(...pre);
  rg.sound("whoosh", { pitch: 0.8, volume: 0.5 });
}

function startLevel(lv: number) {
  level = lv; master = done[lv] >= 1;
  const idx: number[] = [];
  for (let i = 0; i < PUZZLES[lv].length; i++) idx.push(i);
  if (!master && lv === 0) order = [0].concat(rg.shuffle(idx.slice(1)).slice(0, PER_LEVEL - 1));
  else order = rg.shuffle(idx).slice(0, PER_LEVEL);
  pi = 0;
  if (master) { screen = "play"; startPuzzle(); }
  else { screen = "intro"; introClock = 0; say(LEVELS[lv].intro); }
  rg.sound("whoosh");
}

function nextPuzzle() { pi++; if (pi >= PER_LEVEL) { finishLevel(); return; } startPuzzle(); }
function finishLevel() {
  done[level] = master ? 2 : Math.max(1, done[level]);
  rg.save("done", done);
  screen = "done"; introClock = 0;
  rg.celebrate(width / 2, 240, { big: true });
  say(master && level === LEVELS.length - 1 ? "mr_mestarivalmis" : "mr_tasovalmis");
}

function init() { done = rg.load("done", [0, 0, 0, 0]); }

function onBack() {
  if (screen === "menu") { rg.exit(); return; }
  stopVoice(); screen = "menu"; rg.sound("click");
}

// ---------- kirjaimen pudotus ----------
function nearestCell(x: number, y: number) {
  let best = "", bd = 1e9;
  for (const k in cells) {
    const c = cells[k]; if (c.filled) continue;
    const p = cellXY(k);
    const dx = p.x + S / 2 - x, dy = p.y + S / 2 - y;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = k; }
  }
  return bd <= (S * 0.8) * (S * 0.8) ? best : "";
}

function place(i: number, k: string) {
  const tl = tiles[i], c = cells[k];
  tl.cell = k; c.filled = true;
  if (hintKey === k || hintTile === i) { hintKey = ""; hintTile = -1; }
  rg.sound("pop", { pitch: 0.9 + (tl.ch.charCodeAt(0) % 12) * 0.03 });
  rg.vibrate(15);
  let newly = -1;
  for (const wi of c.words) {
    if (wordDone[wi]) continue;
    let all = true;
    for (const kk of wordCells(P.words[wi])) if (!cells[kk].filled) all = false;
    if (all) { wordDone[wi] = true; newly = wi; hopWord = wi; hopClock = 0; }
  }
  let left = 0; for (const kk in cells) if (!cells[kk].filled) left++;
  if (left === 0) {
    solved = true; solvedClock = 0;
    const p = cellXY(k);
    rg.celebrate(p.x + S / 2, p.y + S / 2, { big: true });
    const last = newly >= 0 ? [wid(P.words[newly].w)] : [];
    say(...last.concat([pi === PER_LEVEL - 1 ? rg.pick(PRAISE) : "mr_valmis"]));
  } else if (newly >= 0) {
    const p = cellXY(k);
    rg.celebrate(p.x + S / 2, p.y + S / 2, {});
    rg.sound("coin");
    if (demo) say(wid(P.words[newly].w), "mr_sinun");
    else say(wid(P.words[newly].w));
  }
}

function drop(i: number) {
  const tl = tiles[i];
  const k = nearestCell(tl.x + T / 2, tl.y + T / 2);
  if (k && cells[k].ch === tl.ch) { place(i, k); return; }
  flyI = i; flyT = 0; flyX0 = tl.x; flyY0 = tl.y;
  if (k) {
    shakeKey = k; shakeClock = 0;
    rg.sound("wrong", { volume: 0.4 });
    const wi = cells[k].words[0];
    wordWrong[wi]++;
    if (wordWrong[wi] >= 2 && !hintKey) {
      // kahden virheen jälkeen: oikea laatta hehkuu ja sana kuuluu uudestaan
      setHint(k);
      say("mr_kuuntele", wid(P.words[wi].w));
      wordWrong[wi] = 0;
    }
  }
}

function setHint(k: string) {
  hintKey = k; hintTile = -1;
  for (let j = 0; j < tiles.length; j++) if (!tiles[j].cell && tiles[j].ch === cells[k].ch) { hintTile = j; break; }
}

function nextEmpty() {
  for (let wi = 0; wi < P.words.length; wi++) {
    if (wordDone[wi]) continue;
    for (const k of wordCells(P.words[wi])) if (!cells[k].filled) return k;
  }
  return "";
}

function tapClue(wi: number) {
  if (demo && !wordDone[0]) return;
  idle = 0; remind = 0;
  activeWord = wi; activeClock = 0;
  say(wid(P.words[wi].w));
}

// ---------- ruutu ----------
function tick(dt: number, input?: any) {
  tapFx(dt, input);
  if (dt > 0.05) dt = 0.05;
  t += dt; speakT += dt; introClock += dt; shakeClock += dt; hopClock += dt; activeClock += dt;
  while (queue.length && queue[0].at <= speakT) { vplay(queue[0].p); playEnd = speakT + clipLen(queue[0].p) - 0.2; queue.shift(); }
  if (screen !== "play") return;
  if (flyI >= 0) {
    flyT += dt / 0.3;
    const tl = tiles[flyI], p = rg.ease.out(Math.min(1, flyT));
    tl.x = flyX0 + (tl.hx - flyX0) * p; tl.y = flyY0 + (tl.hy - flyY0) * p;
    if (flyT >= 1) flyI = -1;
  }
  if (dragI >= 0) {
    const p = input && input.pointer;
    const tl = tiles[dragI];
    if (p && p.down) { tl.x = p.x - grabX; tl.y = p.y - grabY; }
    else { const i = dragI; dragI = -1; drop(i); }
    idle = 0; remind = 0; hintIdle = 0;
    return;
  }
  if (solved) { solvedClock += dt; if (solvedClock > 0.9 && quiet()) nextPuzzle(); return; }
  if (demo && !wordDone[0]) { demoTick(dt); return; }
  idle += dt; hintIdle += dt;
  if (guided && !hintKey && quiet() && hintIdle > 8) { const k = nextEmpty(); if (k) setHint(k); hintIdle = 0; }
  if (quiet() && ((remind === 0 && idle > 45) || (remind === 1 && idle > 105))) { remind++; say("mr_q"); }
}

// Näytös: käsi napauttaa kuvaa (sana kuuluu), sitten vie ensimmäisen sanan kirjaimet yksi kerrallaan.
function demoTick(dt: number) {
  if (!quiet() && demoPhase !== 1) return;
  demoClock += dt;
  const w = P.words[0];
  if (demoPhase === 0) { if (demoClock > 1.0) { demoPhase = 1; demoClock = 0; activeWord = 0; activeClock = 0; say(wid(w.w)); rg.sound("click"); } return; }
  if (demoPhase === 1) { if (demoClock > 1.4 && quiet()) { demoPhase = 2; demoClock = 0; } return; }
  const k = wordCells(w)[demoLetter];
  if (demoTile < 0) { for (let j = 0; j < tiles.length; j++) if (!tiles[j].cell && tiles[j].ch === cells[k].ch) { demoTile = j; break; } demoClock = 0; }
  const tl = tiles[demoTile];
  const c = cellXY(k);
  if (demoClock > 0.5) {
    const p = rg.ease.inOut(Math.min(1, (demoClock - 0.5) / 0.7));
    tl.x = tl.hx + (c.x + (S - T) / 2 - tl.hx) * p; tl.y = tl.hy + (c.y + (S - T) / 2 - tl.hy) * p;
  }
  if (demoClock > 1.35) { place(demoTile, k); demoTile = -1; demoLetter++; demoClock = 0; if (demoLetter >= w.w.length) demoPhase = 3; }
}

function canDrag() { return screen === "play" && !solved && !(demo && !wordDone[0]); }

// ---------- näkymät ----------
function TopBar() {
  const dots = [];
  for (let i = 0; i < PER_LEVEL; i++) dots.push(<div className={i < pi || (i === pi && solved) ? "dot don" : (i === pi ? "dot dnow" : "dot")}>{i < pi || (i === pi && solved) ? "★" : ""}</div>);
  return <div className="top">
    <div className="back" id="back" onClick={() => onBack()}>‹</div>
    <div className="dots">{dots}</div>
    <div className="lvl">{demo && !wordDone[0] ? "👀" : (master ? "👑" : LEVELS[level].icon)}</div>
  </div>;
}

function Grid() {
  const kids: any[] = [];
  for (let wi = 0; wi < P.words.length; wi++) {
    const w = P.words[wi];
    const rc = clueRC(w);
    const hop = hopWord === wi && hopClock < 0.5 ? -Math.sin(hopClock / 0.5 * Math.PI) * 8 : 0;
    const act = activeWord === wi && activeClock < 1.2;
    kids.push(<div className={wordDone[wi] ? "clue cdone" : (act ? "clue cact" : "clue")} id={"clue" + wi}
      style={{ left: rc[1] * S + 2, top: rc[0] * S + 2 + hop, width: S - 4, height: S - 4, borderRadius: S * 0.18 }}
      onClick={() => tapClue(wi)}>
      <div style={{ fontSize: S * 0.5 }}>{w.pic}</div>
      <div className="arrow" style={w.d ? { left: S / 2 - 11, top: S - 18 } : { left: S - 18, top: S / 2 - 12 }}>{w.d ? "▼" : "▶"}</div>
    </div>);
  }
  for (const k in cells) {
    const c = cells[k];
    let cls = "cell";
    let green = false;
    for (const wi of c.words) if (wordDone[wi]) green = true;
    if (green) cls = "cell cgreen";
    else if (activeWord >= 0 && activeClock < 1.2 && c.words.indexOf(activeWord) >= 0) cls = "cell chl";
    if (hintKey === k) cls = cls + " chint";
    const sh = shakeKey === k && shakeClock < 0.45 ? Math.sin(shakeClock * 45) * 5 : 0;
    const pulse = hintKey === k ? 1 + Math.sin(t * 7) * 0.05 : 1;
    kids.push(<div className={cls} style={{ left: c.c * S + 2 + sh, top: c.r * S + 2, width: S - 4, height: S - 4, borderRadius: S * 0.12, transform: "scale(" + pulse.toFixed(3) + ")" }}>
      {c.filled ? <div className="cl" style={{ fontSize: S * 0.56 }}>{c.ch}</div> : null}
    </div>);
  }
  return <div style={{ position: "absolute", left: gx, top: gy, width: S * P.w, height: S * P.h }}>{kids}</div>;
}

function TileView(i: number) {
  const tl = tiles[i];
  const lift = dragI === i || demoTile === i;
  const glow = hintTile === i;
  const sc = lift ? 1.15 : (glow ? 1 + Math.sin(t * 7) * 0.08 : 1);
  return <div className={glow ? "tile thint" : "tile"} id={"tile" + i}
    style={{ left: tl.x, top: tl.y, backgroundColor: TILE_COLORS[tl.col], transform: "scale(" + sc.toFixed(3) + ")" }}
    onPointerDown={(e: any) => { if (canDrag() && flyI !== i && !tl.cell) { dragI = i; grabX = e.x - tl.x; grabY = e.y - tl.y; idle = 0; remind = 0; rg.sound("tick", { volume: 0.4 }); } }}>
    <div className="tl">{tl.ch}</div>
  </div>;
}

function Tiles() {
  const out: any[] = [];
  for (let i = 0; i < tiles.length; i++) if (!tiles[i].cell && i !== dragI && i !== demoTile) out.push(TileView(i));
  if (demoTile >= 0) out.push(TileView(demoTile));
  if (dragI >= 0) out.push(TileView(dragI));
  return out;
}

function Hand() {
  if (!demo || wordDone[0] || !(quiet() || demoPhase === 1)) return null;
  let x = 0, y = 0;
  const w = P.words[0], rc = clueRC(w);
  const cx = gx + rc[1] * S + S / 2, cy = gy + rc[0] * S + S / 2;
  if (demoPhase <= 1) {
    const p = demoPhase === 0 ? rg.ease.out(Math.min(1, demoClock / 0.8)) : 1;
    x = width / 2 + (cx - width / 2) * p; y = height - 120 + (cy - height + 120) * p;
    if (demoPhase === 1 && demoClock < 0.3) y += 6;
  } else if (demoTile >= 0) {
    const tl = tiles[demoTile];
    x = tl.x + T / 2; y = tl.y + T / 2;
    if (demoClock < 0.5) {
      const k = wordCells(w)[Math.max(0, demoLetter - 1)];
      const c = cellXY(k);
      const p = rg.ease.inOut(demoClock / 0.5);
      const sx = demoLetter === 0 ? cx : c.x + S / 2, sy = demoLetter === 0 ? cy : c.y + S / 2;
      x = sx + (x - sx) * p; y = sy + (y - sy) * p;
    }
  } else return null;
  return <div className="hand" style={{ left: x - 12, top: y - 4 }}>👆</div>;
}

function Play() {
  return <div className="screen">
    {TopBar()}
    {Grid()}
    {Tiles()}
    {Hand()}
  </div>;
}

function Intro() {
  const lv = LEVELS[level];
  const ready = introClock > 1.2;
  const sample = PUZZLES[level][0].words;
  const pics = [];
  for (let i = 0; i < sample.length; i++) {
    const show = introClock > 0.6 + i * 0.4;
    pics.push(<div className={show ? "ipic" : "ipic ihide"}><div style={{ fontSize: 34 }}>{sample[i].pic}</div></div>);
  }
  return <div className="screen intro">
    <div className="ititle">{lv.name}</div>
    <div className="bigic" style={{ transform: "scale(" + (1 + Math.sin(introClock * 3) * 0.06).toFixed(2) + ")" }}>{lv.icon}</div>
    <div className="irow">{pics}</div>
    <div className="introbtns">
      <div className="say" id="again" onClick={() => say(lv.intro)}>🔊</div>
      <div className={ready ? "go" : "go goff"} id="go" onClick={() => { if (ready) { stopVoice(); screen = "play"; startPuzzle(); } }}>Jatka ▶</div>
    </div>
  </div>;
}

function Done() {
  const lv = LEVELS[level];
  const album = [];
  for (let i = 0; i < LEVELS.length; i++) album.push(<div className={done[i] ? "stk" : "stk soff"}>{done[i] ? (done[i] === 2 ? "👑" : LEVELS[i].sticker) : "?"}</div>);
  const s = 1 + Math.max(0, 1 - introClock) * 0.8;
  return <div className="screen intro">
    <div className="ititle">{master ? "Mestari! 👑" : "Taso valmis!"}</div>
    <div className="bigstk" style={{ transform: "scale(" + s.toFixed(2) + ") rotate(" + Math.round(Math.sin(t * 2) * 8) + "deg)" }}>{lv.sticker}</div>
    <div className="album">{album}</div>
    {level < LEVELS.length - 1 ? <div className="go" id="next" onClick={() => { stopVoice(); startLevel(level + 1); }}>Seuraava ▶</div> : null}
    <div className="go gagain" id="again2" onClick={() => { stopVoice(); startLevel(level); }}>Uudestaan</div>
    <div className="go gback" id="tomenu" onClick={() => { stopVoice(); screen = "menu"; rg.sound("click"); }}>Tasot</div>
  </div>;
}

function Menu() {
  let rec = 0; while (rec < LEVELS.length - 1 && done[rec]) rec++;
  const tiles = [];
  for (let i = 0; i < LEVELS.length; i++) {
    const lv = LEVELS[i];
    const glow = i === rec && !done[i];
    tiles.push(<div className={glow ? "lt ltglow" : (done[i] ? "lt ldone" : "lt")} id={"lv" + i}
      style={glow ? { transform: "scale(" + (1 + Math.sin(t * 4) * 0.03).toFixed(3) + ")" } : {}}
      onClick={() => startLevel(i)}>
      <div className="lticon">{lv.icon}</div>
      <div className="lttxt">
        <div className="ltname">{(i + 1) + ". " + lv.name}</div>
        <div className="ltsub">{lv.sub}</div>
      </div>
      <div className="ltst">{done[i] === 2 ? "👑" : (done[i] ? lv.sticker : "")}</div>
    </div>);
  }
  return <div className="screen menu">
    <div className="title">Miniristikko</div>
    <div className="ops">1.–2. lk · Äidinkieli · OPS: kirjaimet ja sanat</div>
    <div className="logo">{MiniLogo()}</div>
    {tiles}
  </div>;
}

// pieni koristeristikko valikkoon: 🐱 KISSA vaakaan ja 🚗 AUTO pystyyn (yhteinen A)
function MiniLogo() {
  const out: any[] = [];
  const s = 32;
  const across = "KISSA", down = "AUTO";
  const ph = (t * 2) % 11;
  out.push(<div className="lclue" style={{ left: 0, top: s, width: s - 3, height: s - 3 }}><div style={{ fontSize: 17 }}>🐱</div></div>);
  out.push(<div className="lclue" style={{ left: 5 * s, top: 0, width: s - 3, height: s - 3 }}><div style={{ fontSize: 17 }}>🚗</div></div>);
  for (let i = 0; i < 5; i++) out.push(<div className="lcell" style={{ left: (i + 1) * s, top: s, width: s - 3, height: s - 3 }}>{ph > i + 1 ? <div className="lch">{across[i]}</div> : null}</div>);
  for (let i = 1; i < 4; i++) out.push(<div className="lcell" style={{ left: 5 * s, top: (i + 1) * s, width: s - 3, height: s - 3 }}>{ph > 5 + i ? <div className="lch">{down[i]}</div> : null}</div>);
  return <div style={{ width: 6 * s, height: 5 * s }}>{out}</div>;
}

function viewGame() {
  if (screen === "menu") return Menu();
  if (screen === "intro") return Intro();
  if (screen === "done") return Done();
  return Play();
}

// ---------- napautusvaste: rengas sormen kohdalle; näytöksen aikana "Katso ensin" ----------
let fxClock = 0, fxT = -9, fxX = 0, fxY = 0, fxWas = false;
function tapFx(dt: number, input: any) {
  fxClock += Math.min(dt, 0.05);
  const p = input && input.pointer;
  const d = !!(p && p.down);
  if (d && !fxWas) { fxT = fxClock; fxX = p.x; fxY = p.y; }
  fxWas = d;
}
function stopVoice() { vstop(); queue = []; playEnd = speakT; speakEnd = speakT - 1; }
function FxLayer() {
  const kids: any[] = [];
  const a = fxClock - fxT;
  if (a < 0.4) { const r = 16 + a * 70; kids.push(<div style={{ position: "absolute", left: fxX - r, top: fxY - r, width: r * 2, height: r * 2, borderRadius: r, borderWidth: 4, borderColor: "#ffd43b", backgroundColor: "rgba(255,212,59,0.25)", opacity: (1 - a / 0.4).toFixed(2) }}></div>); }
  if (screen === "play" && demo && !wordDone[0]) kids.push(<div style={{ position: "absolute", top: 9, left: width / 2 - 75, width: 150, height: 36, borderRadius: 18, backgroundColor: "#ffffff", borderWidth: 3, borderColor: "#fab005", alignItems: "center", justifyContent: "center", transform: "scale(" + (1 + Math.max(0, 0.3 - a) * 0.5).toFixed(2) + ")" }}><div style={{ color: "#d9480f", fontSize: 17, fontWeight: 700 }}>👀 Katso ensin</div></div>);
  return kids;
}

function view() { return <div style={{ width: width, height: height }}>{viewGame()}{FxLayer()}</div>; }
