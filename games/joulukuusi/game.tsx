// Sytytä joulukuusi: turn the wire pieces until every lamp gets power from the battery.
// Each lamp on the board is one light on the Christmas tree above it; when all are lit,
// the star on top shines.
import { make, rot, powered, levelSpec, LEVELS, Puzzle } from "lib/gen";

type Screen = "menu" | "game";
let screen: Screen = "menu";

const COLORS = ["#ff4d5e", "#ffd23f", "#4dabff", "#5ee36a", "#ff7ad9", "#ff9f1c"];
// light spots on the tree picture (180 x 200), top to bottom
const SLOTS = [[78, 60], [102, 56], [62, 95], [90, 98], [118, 101], [45, 137], [68, 135], [90, 133],
  [112, 131], [135, 129], [35, 160], [57, 162], [79, 163], [101, 165], [123, 166], [145, 168]];
const TREE_W = 180, TREE_H = 200;

let level = 0;
let done = 0;            // levels finished (saved)
let P: Puzzle = null as any;
let turns: number[] = []; // turns per cell, only grows (pieces always turn clockwise)
let ang: number[] = [];   // drawn angle per cell
let press: number[] = []; // tap feedback timer per cell
let on: boolean[] = [];
let lampSlot: number[] = [];  // lamp index -> tree spot
let lampPop: number[] = [];   // lamp index -> pop timer when it lights
let lampWas: boolean[] = [];
let won = false, wonT = 0;
let tapped = false;       // first tap made on this level (tutorial hand)
let idle = 0, remind = 0, hintPulse = 0;
let hintCell = -1, hintT = 0;
let clock = 0;
let tune: number[][] = []; // [note, time] queued
let tuneT = 0;
let flakes: number[][] = [];

function init() {
  rg.closeButton = "none";
  done = rg.load("kuusiDone", 0);
  for (let i = 0; i < 22; i++) {
    flakes.push([rg.random() * 360, rg.random() * 800, 2 + rg.random() * 3, 10 + rg.random() * 18]);
  }
}

function startLevel(l: number) {
  level = l;
  P = make(level);
  const n = P.n;
  turns = P.turn.slice();
  ang = turns.map((t) => t * 90);
  press = turns.map(() => 0);
  const k = P.lamps.length;
  lampSlot = [];
  lampPop = [];
  lampWas = [];
  for (let j = 0; j < k; j++) {
    lampSlot.push(Math.floor(((j + 0.5) * SLOTS.length) / k));
    lampPop.push(0);
    lampWas.push(false);
  }
  won = false; wonT = 0; tapped = false;
  idle = 0; remind = 0; hintPulse = 0; hintCell = -1; hintT = 0;
  tune = [];
  screen = "game";
  refresh(true);
  rg.sound("whoosh");
}

function masks() { return P.base.map((m, i) => rot(m, turns[i])); }

function refresh(quiet: boolean) {
  on = powered(P.n, masks(), P.src);
  let litCount = 0;
  for (let j = 0; j < P.lamps.length; j++) {
    const lit = on[P.lamps[j]];
    if (lit) litCount++;
    if (lit && !lampWas[j]) {
      lampPop[j] = 0.5;
      if (!quiet) rg.sound("note", { note: 76 + litCount * 2, len: 0.16, wave: "sine", volume: 0.6 });
    }
    lampWas[j] = lit;
  }
  if (!quiet && litCount === P.lamps.length && !won) win();
}

function litCount() {
  let c = 0;
  for (const cell of P.lamps) if (on[cell]) c++;
  return c;
}

function tapCell(c: number) {
  press[c] = 0.18;
  idle = 0; remind = 0;
  if (won) return;
  tapped = true;
  turns[c]++;
  rg.sound("click", { pitch: 0.9 + rg.random() * 0.2, volume: 0.7 });
  rg.vibrate(10);
  refresh(false);
}

function win() {
  won = true; wonT = 0;
  if (level + 1 > done) { done = level + 1; rg.save("kuusiDone", done); }
  // Jingle Bells (folk tune, public domain)
  const mel = [[76, 0], [76, 0.22], [76, 0.44], [76, 0.8], [76, 1.02], [76, 1.24],
    [76, 1.6], [79, 1.82], [72, 2.04], [74, 2.26], [76, 2.5]];
  tune = mel.map((m) => [m[0], m[1] + 0.5]);
  tuneT = 0;
  rg.vibrate([40, 60, 40]);
}

function hint() {
  idle = 0; remind = 0;
  if (won) return;
  const m = masks();
  const n = P.n;
  let best = -1;
  for (let c = 0; c < n * n; c++) {
    if (m[c] === P.base[c]) continue;
    if (best < 0) best = c;
    // prefer a wrong piece right next to the lit part
    const r = Math.floor(c / n), col = c % n;
    const near = (r > 0 && on[c - n]) || (r < n - 1 && on[c + n]) || (col > 0 && on[c - 1]) || (col < n - 1 && on[c + 1]);
    if (near) { best = c; break; }
  }
  if (best < 0) return;
  let k = 1;
  while (rot(P.base[best], turns[best] + k) !== P.base[best]) k++;
  turns[best] += k;
  hintCell = best; hintT = 1.2;
  press[best] = 0.18;
  tapped = true;
  rg.sound("star", { volume: 0.6 });
  refresh(false);
}

function tick(dt: number, input) {
  clock += dt;
  for (const f of flakes) {
    f[1] += f[3] * dt;
    f[0] += Math.sin(clock * 0.8 + f[3]) * 6 * dt;
    if (f[1] > height + 10) { f[1] = -10; f[0] = rg.random() * width; }
  }
  if (screen !== "game") return;
  const a = Math.min(1, dt * 16);
  for (let i = 0; i < ang.length; i++) {
    const target = turns[i] * 90;
    ang[i] += (target - ang[i]) * a;
    if (Math.abs(target - ang[i]) < 0.5) ang[i] = target;
    if (press[i] > 0) press[i] = Math.max(0, press[i] - dt);
  }
  for (let j = 0; j < lampPop.length; j++) if (lampPop[j] > 0) lampPop[j] = Math.max(0, lampPop[j] - dt);
  if (hintT > 0) hintT = Math.max(0, hintT - dt);
  if (hintPulse > 0) hintPulse = Math.max(0, hintPulse - dt);
  if (won) {
    wonT += dt;
    tuneT += dt;
    while (tune.length > 0 && tune[0][1] <= tuneT) {
      rg.sound("note", { note: tune[0][0], len: 0.2, wave: "triangle", volume: 0.7 });
      tune.shift();
    }
    if (wonT - dt < 0.35 && wonT >= 0.35) rg.celebrate(width / 2, treeTop() + 24, { big: true });
  } else {
    idle += dt;
    // nudge with the hint button: once at 45 s, once more at 105 s, then never
    if ((remind === 0 && idle > 45) || (remind === 1 && idle > 105)) { remind++; hintPulse = 3; }
  }
}

function onBack() {
  if (screen === "game") { screen = "menu"; return; }
  rg.exit();
}

// ---------- layout ----------

function extra() { return Math.max(0, height - 640); }
function treeTop() { return 58 + extra() * 0.25; }
function cellSize() { const n = P.n; return n === 3 ? 84 : n === 4 ? 70 : n === 5 ? 60 : 52; }
function gridTop() {
  const s = cellSize() * P.n + 16;
  const top = treeTop() + TREE_H + 6;
  const room = height - top - 8;
  return top + Math.max(0, (room - s) / 2);
}

function Snow() {
  return flakes.map((f, i) => (
    <div key={"f" + i} className="flake" style={{ left: f[0], top: f[1], width: f[2], height: f[2], borderRadius: f[2] }} />
  ));
}

function Tree(x: number, y: number, lights: boolean) {
  const out = [];
  TreeShape(out, x, y);
  const allOn = screen === "menu" || won;
  if (lights) {
    for (let j = 0; j < lampSlot.length; j++) {
      const s = SLOTS[lampSlot[j]];
      const lit = on[P.lamps[j]] || won;
      const col = COLORS[j % COLORS.length];
      const cx = x + s[0], cy = y + s[1];
      if (lit) {
        let tw = 1;
        if (won) tw = 0.65 + 0.35 * Math.sin(clock * 5 + j * 1.7);
        const pop = lampPop[j] > 0 ? 1 + lampPop[j] * 1.6 : 1;
        const h = 26 * pop;
        out.push(<div key={"h" + j} style={{ position: "absolute", left: cx - h / 2, top: cy - h / 2, width: h, height: h, borderRadius: h, backgroundColor: col, opacity: 0.35 * tw }} />);
        out.push(<div key={"b" + j} style={{ position: "absolute", left: cx - 7, top: cy - 7, width: 14, height: 14, borderRadius: 7, backgroundColor: col }} />);
        out.push(<div key={"s" + j} style={{ position: "absolute", left: cx - 4, top: cy - 5, width: 4, height: 4, borderRadius: 2, backgroundColor: "#ffffff", opacity: 0.8 }} />);
      } else {
        out.push(<div key={"b" + j} style={{ position: "absolute", left: cx - 6, top: cy - 6, width: 12, height: 12, borderRadius: 6, backgroundColor: "#2b3346", border: "2px solid " + col, opacity: 0.85 }} />);
      }
    }
    if (won && wonT > 0.4) {
      // the whole tree lights up: the spots no lamp used get lights too
      for (let i = 0; i < SLOTS.length; i++) {
        if (lampSlot.indexOf(i) >= 0) continue;
        const s = SLOTS[i];
        const col = COLORS[(i * 5) % COLORS.length];
        const tw = 0.6 + 0.4 * Math.sin(clock * 4 + i * 2.1);
        const cx = x + s[0], cy = y + s[1];
        out.push(<div key={"xh" + i} style={{ position: "absolute", left: cx - 11, top: cy - 11, width: 22, height: 22, borderRadius: 11, backgroundColor: col, opacity: 0.3 * tw }} />);
        out.push(<div key={"xb" + i} style={{ position: "absolute", left: cx - 6, top: cy - 6, width: 12, height: 12, borderRadius: 6, backgroundColor: col }} />);
      }
    }
  } else if (allOn) {
    for (let j = 0; j < 10; j++) {
      const s = SLOTS[Math.floor(((j + 0.5) * SLOTS.length) / 10)];
      const col = COLORS[j % COLORS.length];
      const tw = 0.6 + 0.4 * Math.sin(clock * 3 + j * 1.3);
      const cx = x + s[0], cy = y + s[1];
      out.push(<div key={"h" + j} style={{ position: "absolute", left: cx - 12, top: cy - 12, width: 24, height: 24, borderRadius: 12, backgroundColor: col, opacity: 0.3 * tw }} />);
      out.push(<div key={"b" + j} style={{ position: "absolute", left: cx - 6, top: cy - 6, width: 12, height: 12, borderRadius: 6, backgroundColor: col }} />);
    }
  }
  const starOn = screen === "menu" ? 1 : won ? Math.min(1, wonT / 0.4) : 0;
  const sp = won && wonT < 0.8 ? 1 + 0.5 * Math.sin(Math.min(1, wonT / 0.8) * Math.PI) : 1;
  const ss = 48 * sp;
  if (starOn > 0) {
    const hs = 74 * sp + 6 * Math.sin(clock * 4);
    out.push(<div key="shalo" style={{ position: "absolute", left: x + 90 - hs / 2, top: y + 20 - hs / 2, width: hs, height: hs, borderRadius: hs / 2, backgroundColor: "#ffd23f", opacity: 0.3 * starOn }} />);
  }
  const fs = 40 * sp;
  out.push(<div key="star" className="star" style={{ left: x + 90 - fs * 0.6, top: y + 20 - fs * 0.62, width: fs * 1.2, height: fs * 1.24, fontSize: fs, opacity: 0.35 + 0.65 * starOn }}>⭐</div>);
  return out;
}

const TIERS = [[22, 70, 40], [48, 110, 60], [80, 145, 76], [112, 176, 88]];

// A triangle from a rotated square clipped by its box; cx = apex x, w = base width, h = height.
// clipL/clipW keep only part of it (the shaded right half).
function Tri(out, key: string, cx: number, y: number, w: number, h: number, col: string, clipL: number, clipW: number) {
  const side = h * Math.SQRT2;
  out.push(
    <div key={key} style={{ position: "absolute", left: cx - w / 2 + clipL, top: y, width: clipW, height: h, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: w / 2 - side / 2 - clipL, top: h - side / 2, width: side, height: side, backgroundColor: col, transform: "scaleX(" + (w / (2 * h)) + ") rotate(45deg)" }} />
    </div>
  );
}

function TreeShape(out, x: number, y: number) {
  out.push(<div key="trunk" style={{ position: "absolute", left: x + 78, top: y + 168, width: 24, height: 28, borderRadius: 3, backgroundColor: "#6e4222" }} />);
  out.push(<div key="trunk2" style={{ position: "absolute", left: x + 91, top: y + 168, width: 11, height: 28, backgroundColor: "#5a341a" }} />);
  for (let i = TIERS.length - 1; i >= 0; i--) {
    const t = TIERS[i];
    const h = t[1] - t[0], w = t[2] * 2;
    Tri(out, "t" + i, x + 90, y + t[0], w, h, "#22803f", 0, w);
    Tri(out, "d" + i, x + 90, y + t[0], w, h, "#196a33", w / 2, w / 2);
    const k = 5 + i * 2;
    for (let j = 0; j <= k; j++) {
      const sx = x + 90 - t[2] + (2 * t[2] * j) / k;
      out.push(<div key={"sn" + i + "_" + j} style={{ position: "absolute", left: sx - 7, top: y + t[1] - 5, width: 14, height: 9, borderRadius: 5, backgroundColor: "#eef6ff" }} />);
    }
  }
}

function Arm(d: number, S: number, w: number, color: string, key: string, op: number) {
  const h = S / 2 + w / 2;
  let st;
  if (d === 0) st = { left: (S - w) / 2, top: 0, width: w, height: h };
  else if (d === 1) st = { left: S / 2 - w / 2, top: (S - w) / 2, width: h, height: w };
  else if (d === 2) st = { left: (S - w) / 2, top: S / 2 - w / 2, width: w, height: h };
  else st = { left: 0, top: (S - w) / 2, width: h, height: w };
  st.position = "absolute";
  st.backgroundColor = color;
  st.borderRadius = w / 2;
  st.opacity = op;
  return <div key={key} style={st} />;
}

function Cell(c: number, S: number, gx: number, gy: number) {
  const n = P.n;
  const r = Math.floor(c / n), col = c % n;
  const lit = on[c] || won;
  const w = Math.round(S * 0.2);
  const base = P.base[c];
  const wire = lit ? "#ffd23f" : "#6b7799";
  const arms = [];
  for (let d = 0; d < 4; d++) {
    if (!(base & (1 << d))) continue;
    if (lit) arms.push(Arm(d, S, w + 8, "#ffd23f", "g" + d, 0.25));
  }
  for (let d = 0; d < 4; d++) {
    if (!(base & (1 << d))) continue;
    arms.push(Arm(d, S, w, wire, "a" + d, 1));
  }
  const kn = w * 1.5;
  arms.push(<div key="k" style={{ position: "absolute", left: (S - kn) / 2, top: (S - kn) / 2, width: kn, height: kn, borderRadius: kn / 2, backgroundColor: wire }} />);

  const lampJ = P.lamps.indexOf(c);
  const top = [];
  if (c === P.src) {
    const b = S * 0.56;
    top.push(<div key="src" className="src" style={{ left: (S - b) / 2, top: (S - b) / 2, width: b, height: b, borderRadius: b * 0.22 }}>
      <div className="bolt" style={{ fontSize: b * 0.62 }}>⚡</div>
    </div>);
  } else if (lampJ >= 0) {
    const col = COLORS[lampJ % COLORS.length];
    const b = S * 0.46;
    if (lit) {
      const pop = lampPop[lampJ] > 0 ? 1 + lampPop[lampJ] * 0.8 : 1;
      const h = S * 0.86 * pop;
      top.push(<div key="lh" style={{ position: "absolute", left: (S - h) / 2, top: (S - h) / 2, width: h, height: h, borderRadius: h / 2, backgroundColor: col, opacity: 0.35 }} />);
      top.push(<div key="lb" style={{ position: "absolute", left: (S - b) / 2, top: (S - b) / 2, width: b, height: b, borderRadius: b / 2, backgroundColor: col }} />);
      top.push(<div key="ls" style={{ position: "absolute", left: S / 2 - b * 0.28, top: S / 2 - b * 0.3, width: b * 0.26, height: b * 0.26, borderRadius: b, backgroundColor: "#ffffff", opacity: 0.85 }} />);
    } else {
      top.push(<div key="lb" style={{ position: "absolute", left: (S - b) / 2, top: (S - b) / 2, width: b, height: b, borderRadius: b / 2, backgroundColor: "#2b3346", border: "3px solid " + col }} />);
    }
  }

  const pr = press[c] > 0 ? 1 - 0.1 * (press[c] / 0.18) : 1;
  const hintRing = hintCell === c && hintT > 0;
  return (
    <div key={"c" + c} style={{ position: "absolute", left: gx + col * S, top: gy + r * S, width: S, height: S, transform: "scale(" + pr + ")" }}
      onClick={() => tapCell(c)}>
      <div className={lit ? "tile tilelit" : "tile"} style={{ left: 2, top: 2, width: S - 4, height: S - 4 }} />
      <div style={{ position: "absolute", left: 0, top: 0, width: S, height: S, transform: "rotate(" + ang[c] + "deg)" }}>
        {arms}
        {top}
      </div>
      {hintRing ? <div className="ring" style={{ left: 0, top: 0, width: S - 6, height: S - 6, opacity: Math.min(1, hintT * 2) }} /> : null}
    </div>
  );
}

function viewGame() {
  const n = P.n;
  const S = cellSize();
  const gw = S * n;
  const gx = (width - gw) / 2;
  const gy = gridTop() + 8;
  const cells = [];
  for (let c = 0; c < n * n; c++) cells.push(Cell(c, S, gx, gy));

  let hand = null;
  if (level === 0 && !tapped && !won) {
    const m = masks();
    let c = -1;
    for (let i = 0; i < n * n; i++) if (m[i] !== P.base[i]) { c = i; break; }
    if (c >= 0) {
      const bob = Math.sin(clock * 5) * 6;
      hand = <div className="hand" style={{ left: gx + (c % n) * S + S * 0.45, top: gy + Math.floor(c / n) * S + S * 0.5 + bob }}>👆</div>;
    }
  }

  const k = P.lamps.length;
  const lc = litCount();
  const hp = hintPulse > 0 ? 1 + 0.12 * Math.sin(clock * 10) : 1;
  const tx = (width - TREE_W) / 2;

  let panel = null;
  if (won && wonT > 1.4) {
    const last = level + 1 >= LEVELS.length;
    panel = (
      <div className="panel" style={{ left: (width - 300) / 2, top: gy + gw / 2 - 90 }}>
        <div className="ptitle">Kuusi loistaa!</div>
        <div className="psub">{"Taso " + (level + 1) + " valmis"}</div>
        <div className="pbtn pnext" onClick={() => startLevel(level + 1)}>
          <div className="pbtntext">{last && level + 1 === LEVELS.length ? "Lisää kuusia ▶" : "Seuraava ▶"}</div>
        </div>
        <div className="pbtn pmenu" onClick={() => { screen = "menu"; }}>
          <div className="pbtntext">Valikko</div>
        </div>
      </div>
    );
  }

  return (
    <div className="screen">
      {Snow()}
      <div className="top">
        <div className="back" onClick={() => { screen = "menu"; }}>‹</div>
        <div className="info">
          <div className="lvl">{"Taso " + (level + 1)}</div>
          <div className="lamps">{lc + " / " + k + " valoa"}</div>
        </div>
        <div className={hintPulse > 0 ? "hintbtn hintpulse" : "hintbtn"} style={{ transform: "scale(" + hp + ")" }} onClick={hint}>
          <div className="hinttext">💡</div>
        </div>
      </div>
      {Tree(tx, treeTop(), true)}
      <div className="board" style={{ left: gx - 8, top: gy - 8, width: gw + 16, height: gw + 16 }} />
      {cells}
      {hand}
      {panel}
    </div>
  );
}

function viewMenu() {
  const rows = [];
  for (let r = 0; r < 2; r++) {
    const btns = [];
    for (let i = r * 5; i < r * 5 + 5; i++) {
      const isDone = i < done;
      const next = i === Math.min(done, LEVELS.length - 1);
      const sp = levelSpec(i);
      btns.push(
        <div key={"l" + i} className={isDone ? "lb lbdone" : next ? "lb lbnext" : "lb"} onClick={() => startLevel(i)}>
          <div className="lbnum">{"" + (i + 1)}</div>
          <div className="lbsize">{isDone ? "⭐" : sp.n + "×" + sp.n}</div>
        </div>
      );
    }
    rows.push(<div key={"r" + r} className="lrow">{btns}</div>);
  }
  const tx = (width - TREE_W) / 2;
  const ty = 96 + extra() * 0.15;
  const playLevel = done;
  return (
    <div className="screen">
      {Snow()}
      <div className="mtitle" style={{ top: 28 + extra() * 0.1 }}><div className="mtitletext">Sytytä joulukuusi</div></div>
      {Tree(tx, ty, false)}
      <div className="mcol" style={{ top: ty + TREE_H + 14 }}>
        <div className="play" onClick={() => startLevel(playLevel)}>
          <div className="playtext">{"Pelaa · taso " + (playLevel + 1)}</div>
        </div>
        {rows}
      </div>
    </div>
  );
}

function view() {
  if (screen === "game") return viewGame();
  return viewMenu();
}
