// Jouluvalot: draw a wire from each Christmas bulb to the bulb of the same colour.
// Wires may not cross, and every square must be used. Drag with a finger.
import { LEVELS } from "lib/levels";

type Screen = "menu" | "game";
let screen: Screen = "menu";

const COLORS = ["#ff3b3b", "#2fd15a", "#3d8bff", "#ffd21f", "#ff8a1c", "#b663ff", "#ff5fb4"];
const LIGHT = ["#ffb3b3", "#b6f5c6", "#bcd6ff", "#fff1a8", "#ffd0a0", "#e3c4ff", "#ffc4e4"];
const DARK = ["#8f1515", "#137a31", "#1a4aa3", "#9a7a00", "#a24b00", "#5f2a9e", "#a02466"];

const BOARD = 336;
const BX = 12;
let BY = 110;

let lvl = 0;
let N = 4;
let cell = 84;
let lampAt: number[] = [];        // colour of the lamp in a cell, -1 none
let ends: number[][] = [];        // ends[c] = [a, b]
let paths: number[][] = [];       // paths[c] = cells from one lamp
let owner: number[] = [];         // which colour's wire is in a cell, -1 none
let drawing = -1;                 // colour being drawn
let wasDown = false;
let lastCell = -1;
let done: number[] = [];          // finished level numbers
let won = false, wonClock = 0;
let litClock = 0;                 // time for twinkle
let flash: number[] = [];         // per colour: just connected glow 0..1
let hintsUsed = 0;
let emptyPulse = 0;               // >0: empty squares blink
let fillSaid = false;
let toast = "", toastT = 0;
let tapFx: { x: number; y: number; t: number }[] = [];
let snow: { x: number; y: number; s: number; v: number }[] = [];
let notes: { t: number; n: number; len: number }[] = [];
let introSaid = false;
let demoT = 0;                    // level 1 hand demo time, -1 = off

function init() {
  rg.closeButton = "none";
  done = rg.load("done", []);
  introSaid = rg.load("intro", false);
  for (let i = 0; i < 22; i++) {
    snow.push({ x: Math.random() * width, y: Math.random() * height, s: 3 + Math.random() * 5, v: 12 + Math.random() * 26 });
  }
}

function say(file: string) {
  rg.say(file);   // puhe voice/fi.json:sta (jv_*); uusi puhe katkaisee edellisen
}

function play(seq: number[], step: number, len: number) {
  for (let i = 0; i < seq.length; i++) notes.push({ t: i * step, n: seq[i], len: len });
}

function startLevel(i: number) {
  lvl = i;
  const L = LEVELS[i];
  N = L.n;
  cell = BOARD / N;
  lampAt = []; owner = [];
  for (let k = 0; k < N * N; k++) { lampAt.push(-1); owner.push(-1); }
  ends = []; paths = []; flash = [];
  for (let c = 0; c < L.p.length; c++) {
    const p = L.p[c];
    ends.push([p[0], p[p.length - 1]]);
    lampAt[p[0]] = c; lampAt[p[p.length - 1]] = c;
    paths.push([]); flash.push(0);
  }
  drawing = -1; lastCell = -1;
  won = false; wonClock = 0; hintsUsed = 0; emptyPulse = 0; fillSaid = false;
  toast = ""; toastT = 0;
  demoT = i === 0 ? 0 : -1;
  screen = "game";
  rg.sound("whoosh", { volume: 0.5 });
  if (i === 0 && !introSaid) {
    introSaid = true;
    rg.save("intro", true);
    say("jv_ohje");
  }
}

function connected(c: number) {
  const p = paths[c];
  if (p.length < 2) return false;
  const a = p[0], b = p[p.length - 1];
  return (a === ends[c][0] && b === ends[c][1]) || (a === ends[c][1] && b === ends[c][0]);
}

function rebuildOwner() {
  for (let k = 0; k < N * N; k++) owner[k] = -1;
  for (let c = 0; c < paths.length; c++) for (const k of paths[c]) owner[k] = c;
}

// Cut colour c's wire so that it ends just before cell k.
function cutAt(c: number, k: number) {
  const i = paths[c].indexOf(k);
  if (i >= 0) {
    const was = connected(c);
    paths[c] = paths[c].slice(0, i);
    if (paths[c].length === 1) paths[c] = [];
    if (was) rg.sound("tick", { volume: 0.4 });
  }
}

function cellAt(x: number, y: number) {
  const cx = Math.floor((x - BX) / cell), cy = Math.floor((y - BY) / cell);
  if (cx < 0 || cy < 0 || cx >= N || cy >= N) return -1;
  return cy * N + cx;
}

function press(k: number) {
  if (k < 0) return;
  demoT = -1;
  const lc = lampAt[k];
  if (lc >= 0) {
    paths[lc] = [k];
    drawing = lc;
  } else if (owner[k] >= 0) {
    const c = owner[k];
    const i = paths[c].indexOf(k);
    paths[c] = paths[c].slice(0, i + 1);
    drawing = c;
  } else {
    drawing = -1;
    rg.sound("tick", { volume: 0.25 });
    return;
  }
  lastCell = k;
  rebuildOwner();
  rg.sound("note", { note: 72 + (drawing % 5) * 2, len: 0.06, wave: "sine", volume: 0.35 });
}

function stepTo(k: number) {
  const c = drawing;
  const p = paths[c];
  const head = p[p.length - 1];
  if (k === head) return;
  // back along own wire
  const j = p.indexOf(k);
  if (j >= 0) {
    paths[c] = p.slice(0, j + 1);
    rebuildOwner();
    return;
  }
  if (connected(c)) return;                       // finished: only backing up
  if (lampAt[k] >= 0 && lampAt[k] !== c) return;  // another colour's bulb
  const o = owner[k];
  if (o >= 0 && o !== c) cutAt(o, k);
  p.push(k);
  rebuildOwner();
  if (connected(c)) {
    flash[c] = 1;
    rg.vibrate(30);
    play([72, 76, 79, 84], 0.07, 0.12);
  } else {
    rg.sound("note", { note: 60 + (p.length % 12) + 12, len: 0.04, wave: "triangle", volume: 0.25 });
  }
}

function moveTo(k: number) {
  if (drawing < 0 || k < 0) return;
  // walk one square at a time so a fast finger does not jump over squares
  let guard = 0;
  while (guard++ < 20) {
    const p = paths[drawing];
    const head = p[p.length - 1];
    if (head === k) break;
    const hr = Math.floor(head / N), hc = head % N;
    const kr = Math.floor(k / N), kc = k % N;
    let nxt = head;
    if (Math.abs(kr - hr) >= Math.abs(kc - hc)) nxt = head + (kr > hr ? N : -N);
    else nxt = head + (kc > hc ? 1 : -1);
    const before = p.length;
    const headBefore = head;
    stepTo(nxt);
    const p2 = paths[drawing];
    if (p2[p2.length - 1] === headBefore && p2.length === before) break; // blocked
  }
}

function release() {
  if (drawing < 0) return;
  drawing = -1;
  checkWin();
}

function allConnected() {
  for (let c = 0; c < paths.length; c++) if (!connected(c)) return false;
  return true;
}

function filled() {
  for (let k = 0; k < N * N; k++) if (owner[k] < 0) return false;
  return true;
}

function checkWin() {
  if (won || !allConnected()) return;
  if (!filled()) {
    emptyPulse = 2.5;
    showToast("Täytä vielä tyhjät ruudut");
    if (!fillSaid) { fillSaid = true; say("jv_tayta"); }
    return;
  }
  won = true; wonClock = 0;
  if (done.indexOf(lvl) < 0) { done.push(lvl); rg.save("done", done); }
  rg.vibrate([40, 60, 40, 60, 80]);
  rg.celebrate(width / 2, BY + BOARD / 2, { big: true });
  play([67, 72, 76, 79, 84, 79, 84, 88], 0.11, 0.18);
  say("jv_hienoa");
}

function showToast(t: string) { toast = t; toastT = 2.6; }

function hint() {
  if (won) return;
  // lay the first colour that is not yet on its correct route
  const sol = LEVELS[lvl].p;
  for (let c = 0; c < sol.length; c++) {
    const s = sol[c];
    const p = paths[c];
    let same = p.length === s.length;
    if (same) for (let i = 0; i < s.length; i++) if (p[i] !== s[i]) { same = false; break; }
    if (same) continue;
    for (let d = 0; d < sol.length; d++) {
      if (d === c) continue;
      for (const k of s) if (paths[d].indexOf(k) >= 0) cutAt(d, k);
    }
    paths[c] = s.slice();
    rebuildOwner();
    flash[c] = 1;
    hintsUsed++;
    rg.sound("star");
    checkWin();
    return;
  }
}

function resetLevel() {
  for (let c = 0; c < paths.length; c++) paths[c] = [];
  rebuildOwner();
  rg.sound("whoosh", { volume: 0.4 });
}

function tick(dt: number, input) {
  litClock += dt;
  if (toastT > 0) toastT -= dt;
  if (emptyPulse > 0) emptyPulse -= dt;
  for (let c = 0; c < flash.length; c++) if (flash[c] > 0) flash[c] = Math.max(0, flash[c] - dt * 1.5);
  for (const f of snow) {
    f.y += f.v * dt;
    f.x += Math.sin(litClock * 0.8 + f.s) * 6 * dt;
    if (f.y > height + 10) { f.y = -10; f.x = Math.random() * width; }
  }
  for (let i = notes.length - 1; i >= 0; i--) {
    notes[i].t -= dt;
    if (notes[i].t <= 0) {
      rg.sound("note", { note: notes[i].n, len: notes[i].len, wave: "sine", volume: 0.4 });
      notes.splice(i, 1);
    }
  }
  for (let i = tapFx.length - 1; i >= 0; i--) {
    tapFx[i].t += dt;
    if (tapFx[i].t > 0.4) tapFx.splice(i, 1);
  }
  if (won) wonClock += dt;
  if (demoT >= 0) demoT += dt;

  const p = input.pointer;
  const down = p && p.down;
  if (down && !wasDown) {
    tapFx.push({ x: p.x, y: p.y, t: 0 });
    if (screen === "game" && !won) {
      const k = cellAt(p.x, p.y);
      if (k >= 0) press(k);
    }
  } else if (down && wasDown) {
    if (screen === "game" && drawing >= 0) {
      const k = cellAt(p.x, p.y);
      if (k >= 0 && k !== lastCell) { lastCell = k; moveTo(k); }
    }
  } else if (!down && wasDown) {
    if (screen === "game") release();
  }
  wasDown = !!down;
}

function onBack() {
  if (screen === "game") { screen = "menu"; return; }
  rg.exit();
}

// ---------- drawing ----------

function cx(k: number) { return BX + (k % N) * cell + cell / 2; }
function cy(k: number) { return BY + Math.floor(k / N) * cell + cell / 2; }

function Bulb(props: { x: number; y: number; size: number; c: number; on: boolean }) {
  const s = props.size, c = props.c;
  const tw = 0.75 + 0.25 * Math.sin(litClock * 5 + c * 1.7);
  const els: any[] = [];
  if (props.on) {
    const h = s * 1.9;
    els.push(<div className="halo" style={{ left: props.x - h / 2, top: props.y - h / 2 + s * 0.08, width: h, height: h, borderRadius: h / 2, backgroundColor: COLORS[c], opacity: 0.28 * tw }} />);
  }
  const bw = s * 0.72, bh = s * 0.86;
  const top = props.y - bh / 2 + s * 0.12;
  els.push(<div className="cap" style={{ left: props.x - s * 0.2, top: top - s * 0.22, width: s * 0.4, height: s * 0.28, borderRadius: s * 0.06 }} />);
  els.push(<div className="glass" style={{
    left: props.x - bw / 2, top: top, width: bw, height: bh, borderRadius: bw / 2,
    background: props.on
      ? "linear-gradient(160deg, " + LIGHT[c] + " 0%, " + COLORS[c] + " 55%, " + DARK[c] + " 100%)"
      : "linear-gradient(160deg, " + COLORS[c] + " 0%, " + DARK[c] + " 100%)",
    borderColor: DARK[c],
  }} />);
  els.push(<div className="shine" style={{ left: props.x - bw * 0.28, top: top + bh * 0.14, width: bw * 0.18, height: bh * 0.3, borderRadius: bw * 0.09, opacity: props.on ? 0.85 : 0.5 }} />);
  return els;
}

function wires() {
  const out: any[] = [];
  const w = Math.max(8, cell * 0.26);
  for (let c = 0; c < paths.length; c++) {
    const p = paths[c];
    const on = connected(c);
    const col = on ? COLORS[c] : DARK[c];
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[i], b = p[i + 1];
      const x1 = Math.min(cx(a), cx(b)), x2 = Math.max(cx(a), cx(b));
      const y1 = Math.min(cy(a), cy(b)), y2 = Math.max(cy(a), cy(b));
      out.push(<div className="wire" style={{ left: x1 - w / 2, top: y1 - w / 2, width: x2 - x1 + w, height: y2 - y1 + w, borderRadius: w / 2, backgroundColor: col }} />);
    }
    if (on) {
      for (let i = 1; i + 1 < p.length; i++) {
        const k = p[i];
        const tw = 0.55 + 0.45 * Math.sin(litClock * 4 + i * 1.3 + c);
        const d = w * 1.25;
        out.push(<div className="mini" style={{ left: cx(k) - d, top: cy(k) - d, width: d * 2, height: d * 2, borderRadius: d, backgroundColor: COLORS[c], opacity: 0.22 * tw + flash[c] * 0.3 }} />);
        out.push(<div className="mini" style={{ left: cx(k) - w * 0.45, top: cy(k) - w * 0.45, width: w * 0.9, height: w * 0.9, borderRadius: w * 0.45, backgroundColor: LIGHT[c], opacity: 0.6 + 0.4 * tw }} />);
      }
    } else if (p.length > 0 && drawing === c) {
      const k = p[p.length - 1];
      const d = cell * 0.36;
      out.push(<div className="head" style={{ left: cx(k) - d, top: cy(k) - d, width: d * 2, height: d * 2, borderRadius: d, borderColor: COLORS[c] }} />);
    }
  }
  return out;
}

function boardView() {
  const els: any[] = [];
  for (let k = 0; k < N * N; k++) {
    const o = owner[k];
    let bg = "#14284a";
    if (o >= 0) bg = connected(o) ? "#1f3a60" : "#1a3154";
    if (o < 0 && emptyPulse > 0) bg = Math.sin(emptyPulse * 12) > 0 ? "#3a5f96" : "#14284a";
    els.push(<div className="sq" style={{ left: BX + (k % N) * cell + 2, top: BY + Math.floor(k / N) * cell + 2, width: cell - 4, height: cell - 4, borderRadius: Math.min(12, cell * 0.16), backgroundColor: bg }} />);
  }
  for (const e of wires()) els.push(e);
  for (let c = 0; c < ends.length; c++) {
    const on = connected(c);
    for (const k of ends[c]) for (const e of Bulb({ x: cx(k), y: cy(k), size: cell * 0.7, c: c, on: on })) els.push(e);
  }
  return els;
}

function demoHand() {
  if (demoT < 0 || lvl !== 0) return [];
  const s = LEVELS[0].p[0];
  const per = 0.45;
  const total = per * (s.length - 1);
  const t = (demoT % (total + 1.6)) - 0.6;
  if (t < 0) return [];
  const f = Math.min(t / per, s.length - 1.001);
  const i = Math.floor(f), u = f - i;
  const j = Math.min(i + 1, s.length - 1);
  const x = cx(s[i]) + (cx(s[j]) - cx(s[i])) * u;
  const y = cy(s[i]) + (cy(s[j]) - cy(s[i])) * u;
  return [
    <div className="handdot" style={{ left: x - 22, top: y - 22 }} />,
    <div className="hand" style={{ left: x - 6, top: y - 4 }}>{"👆"}</div>,
  ];
}

function snowView() {
  return snow.map((f) => <div className="flake" style={{ left: f.x, top: f.y, width: f.s, height: f.s, borderRadius: f.s / 2 }} />);
}

function garland(y: number, n: number) {
  const els: any[] = [];
  els.push(<div className="cord" style={{ left: 0, top: y, width: width, height: 3 }} />);
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * width / n;
    const c = i % COLORS.length;
    const on = Math.sin(litClock * 3 + i * 0.9) > -0.3;
    for (const e of Bulb({ x: x, y: y + 14 + (i % 2) * 4, size: 26, c: c, on: on })) els.push(e);
  }
  return els;
}

function fxView() {
  return tapFx.map((f) => {
    const r = 14 + f.t * 60;
    return <div className="tapfx" style={{ left: f.x - r, top: f.y - r, width: r * 2, height: r * 2, borderRadius: r, opacity: 1 - f.t / 0.4 }} />;
  });
}

function menuView() {
  const rows: any[] = [];
  const per = 5;
  for (let r = 0; r * per < LEVELS.length; r++) {
    const btns: any[] = [];
    for (let i = r * per; i < Math.min(LEVELS.length, (r + 1) * per); i++) {
      const ok = done.indexOf(i) >= 0;
      const n = LEVELS[i].n;
      const lvlIdx = i;
      btns.push(
        <div className={"lv" + (ok ? " ok" : "") + " s" + n} onClick={() => startLevel(lvlIdx)}>
          <div className="lvnum">{"" + (i + 1)}</div>
          <div className="lvsize">{ok ? "★" : n + "×" + n}</div>
        </div>
      );
    }
    rows.push(<div className="lvrow">{btns}</div>);
  }
  return (
    <div className="screen">
      {snowView()}
      {garland(0, 9)}
      <div className="menubody">
        <div className="title">Jouluvalot</div>
        <div className="sub">Yhdistä samanväriset lamput</div>
        <div className="levels">{rows}</div>
        <div className="note">{done.length + " / " + LEVELS.length + " kuusenvaloa syttynyt"}</div>
      </div>
      {fxView()}
    </div>
  );
}

function gameView() {
  BY = Math.max(96, Math.floor((height - BOARD) / 2) - 10);
  let left = 0;
  for (let c = 0; c < paths.length; c++) if (!connected(c)) left++;
  const els: any[] = [];
  for (const e of snowView()) els.push(e);
  els.push(
    <div className="bar">
      <div className="btn small" onClick={() => { screen = "menu"; rg.sound("click"); }}>{"←"}</div>
      <div className="bartitle">
        <div className="lvtitle">{"Taso " + (lvl + 1)}</div>
        <div className="lvinfo">{won ? "Kaikki valot palavat!" : left === 0 ? "Täytä tyhjät ruudut" : "Johtoja puuttuu: " + left}</div>
      </div>
      <div className="btn small" onClick={() => hint()}>{"💡"}</div>
    </div>
  );
  els.push(<div className="frame" style={{ left: BX - 6, top: BY - 6, width: BOARD + 12, height: BOARD + 12 }} />);
  for (const e of boardView()) els.push(e);
  for (const e of demoHand()) els.push(e);
  if (demoT >= 0) els.push(<div className="katso" style={{ left: width / 2 - 80, top: BY - 40 }}>{"👀 Katso ensin"}</div>);
  if (!won) {
    els.push(
      <div className="bottom" style={{ top: BY + BOARD + 22 }}>
        <div className="btn wide" onClick={() => resetLevel()}>{"↺ Alusta"}</div>
      </div>
    );
  }
  if (toastT > 0 && !won) {
    els.push(<div className="toast" style={{ top: BY + BOARD / 2 - 30, opacity: Math.min(1, toastT * 2) }}>{toast}</div>);
  }
  if (won && wonClock > 0.8) {
    const last = lvl + 1 >= LEVELS.length;
    const row: any[] = [<div className="btn" onClick={() => { screen = "menu"; rg.sound("click"); }}>{"Tasot"}</div>];
    if (!last) row.push(<div className="btn go" onClick={() => startLevel(lvl + 1)}>{"Seuraava →"}</div>);
    els.push(
      <div className="panel" style={{ top: BY + BOARD + 12 }}>
        <div className="paneltitle">{hintsUsed === 0 ? "★ Valot syttyivät! ★" : "Valot syttyivät!"}</div>
        <div className="panelrow">{row}</div>
      </div>
    );
  }
  for (const e of fxView()) els.push(e);
  return <div className="screen">{els}</div>;
}

function view() {
  return screen === "menu" ? menuView() : gameView();
}
