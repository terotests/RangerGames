// Pukin reki jumissa: a Christmas sliding-block puzzle on a 6x6 board.
// Drag reindeer and gift piles along their own direction so the sleigh can leave
// through the opening on the right of row 3.
import { LEVELS } from "lib/levels";
import { OPT } from "lib/opt";
import { solve } from "lib/solver";

type Screen = "menu" | "game";
let screen: Screen = "menu";

const CELL = 48;          // board cell in px
const FR = 10;            // frame thickness
const BW = CELL * 6 + FR * 2;
const BX = 16;            // board left
const BY = 96;            // board top
const EXIT_ROW = 2;

let lvl = 0;
let pieces: number[][] = [];   // [row, col, len, h]
let pos: number[] = [];        // logical position (col or row)
let disp: number[] = [];       // drawn position (float, animates)
let kinds: string[] = [];
let undo: number[][] = [];
let moves = 0;
let won = false, wonClock = 0, wonStars = 0, newBest = false;
let best: any = {};

// dragging
let drag = -1;
let dragStart = 0;        // pointer coordinate along the axis at start
let dragPos0 = 0;
let dragMin = 0, dragMax = 0;
let dragMoved = false;

// feedback
let wiggle = -1, wiggleT = 0;
let pressFx: any[] = [];          // { x, y, t }
let btnPress = "", btnPressT = 0;

// hint
let hint: number[] | null = null; // [piece, newPos]
let hintClock = 0;
let autoHint = false;

// speech
let introPlayed = false;
let praiseIdx = 0;
let clock = 0;

function init() {
  rg.closeButton = "none";
  best = rg.load("best", {});
}

function say(path: string) {
  rg.say(path);   // puhe voice/fi.json:sta (pk_*)
}

// "reki", "poro" or a gift pile "g:" + its colour letter
const GIFT = ["r", "g", "b", "p"];
function kindFor(i: number, q: number[]) {
  if (i === 0) return "reki";
  if (q[2] === 2 && i % 2 === 1) return "poro";
  return "g:" + GIFT[Math.floor(i / 2) % 4];
}

function start(n: number) {
  lvl = n;
  pieces = LEVELS[n];
  pos = []; disp = []; kinds = [];
  for (let i = 0; i < pieces.length; i++) {
    const q = pieces[i];
    const p = q[3] ? q[1] : q[0];
    pos.push(p); disp.push(p);
    kinds.push(kindFor(i, q));
  }
  undo = []; moves = 0;
  won = false; wonClock = 0; newBest = false;
  drag = -1; hint = null; wiggle = -1;
  autoHint = n === 0;
  if (autoHint) showHint();
  screen = "game";
  rg.sound("whoosh");
  if (n === 0 && !introPlayed) { introPlayed = true; say("pk_ohje"); }
}

function grid(except: number) {
  const g: number[] = [];
  for (let k = 0; k < 36; k++) g.push(-1);
  for (let i = 0; i < pieces.length; i++) {
    if (i === except) continue;
    const q = pieces[i];
    for (let k = 0; k < q[2]; k++) {
      const r = q[3] ? q[0] : pos[i] + k, c = q[3] ? pos[i] + k : q[1];
      g[r * 6 + c] = i;
    }
  }
  return g;
}

function range(i: number) {
  const q = pieces[i];
  const g = grid(i);
  let lo = pos[i], hi = pos[i];
  const free = (v: number) => {
    const r = q[3] ? q[0] : v, c = q[3] ? v : q[1];
    return g[r * 6 + c] < 0;
  };
  while (lo - 1 >= 0 && free(lo - 1)) lo--;
  while (hi + q[2] < 6 && free(hi + q[2])) hi++;
  return [lo, hi];
}

function pieceAt(x: number, y: number) {
  const c = Math.floor((x - BX - FR) / CELL);
  const r = Math.floor((y - BY - FR) / CELL);
  if (r < 0 || c < 0 || r > 5 || c > 5) return -1;
  for (let i = 0; i < pieces.length; i++) {
    const q = pieces[i];
    for (let k = 0; k < q[2]; k++) {
      const rr = q[3] ? q[0] : pos[i] + k, cc = q[3] ? pos[i] + k : q[1];
      if (rr === r && cc === c) return i;
    }
  }
  return -1;
}

function showHint() {
  const path = solve(pieces, pos);
  hint = path && path.length > 0 ? path[0] : null;
  hintClock = 0;
}

function onPointerDown(x: number, y: number) {
  pressFx.push({ x: x, y: y, t: 0 });
  if (screen !== "game" || won) return;
  const i = pieceAt(x, y);
  if (i < 0) return;
  const q = pieces[i];
  drag = i;
  dragStart = q[3] ? x : y;
  dragPos0 = pos[i];
  const r2 = range(i);
  dragMin = r2[0]; dragMax = r2[1];
  dragMoved = false;
  rg.vibrate(8);
}

function finishDrag() {
  const i = drag;
  drag = -1;
  const np = Math.round(rg.clamp(disp[i], dragMin, dragMax));
  if (np !== pos[i]) {
    undo.push(pos.slice());
    pos[i] = np;
    moves++;
    rg.sound("click", { pitch: 0.9 + rg.random() * 0.2 });
    rg.vibrate(15);
    if (autoHint) showHint(); else hint = null;
    if (i === 0 && np === 4) win();
  } else if (!dragMoved) {
    wiggle = i; wiggleT = 0.3;
    rg.sound("tick", { volume: 0.5 });
  }
}

function win() {
  won = true; wonClock = 0; hint = null;
  const opt = OPT[lvl];
  wonStars = moves <= opt ? 3 : moves <= opt + Math.max(3, Math.floor(opt / 2)) ? 2 : 1;
  const prevB = best["l" + lvl];
  if (!prevB || moves < prevB) { best["l" + lvl] = moves; newBest = !!prevB; rg.save("best", best); }
  rg.sound("whoosh");
  rg.vibrate([30, 50, 30]);
}

function starsFor(n: number) {
  const b = best["l" + n];
  if (!b) return 0;
  const opt = OPT[n];
  return b <= opt ? 3 : b <= opt + Math.max(3, Math.floor(opt / 2)) ? 2 : 1;
}

function press(id: string) { btnPress = id; btnPressT = 0.18; }

function doUndo() {
  press("undo");
  if (won || undo.length === 0) { rg.sound("tick", { volume: 0.4 }); return; }
  pos = undo.pop();
  moves = Math.max(0, moves - 1);
  rg.sound("pop");
  hint = null;
  if (autoHint) showHint();
}

function doReset() {
  press("reset");
  if (won) return;
  start(lvl);
}

function doHint() {
  press("hint");
  if (won) return;
  showHint();
  rg.sound("star", { volume: 0.6 });
}

function onBack() {
  if (screen === "game") { screen = "menu"; rg.sound("click"); }
  else rg.exit();
}

function onKeyDown(key: string) {
  if (screen === "game" && (key === "z" || key === "Backspace")) doUndo();
}

function tick(dt: number, input) {
  clock += dt;
  for (let k = pressFx.length - 1; k >= 0; k--) { pressFx[k].t += dt; if (pressFx[k].t > 0.4) pressFx.splice(k, 1); }
  if (btnPressT > 0) btnPressT = Math.max(0, btnPressT - dt);
  if (wiggleT > 0) wiggleT = Math.max(0, wiggleT - dt);
  hintClock += dt;
  if (screen !== "game") return;

  const p = input.pointer;
  if (drag >= 0) {
    if (p && p.down) {
      const q = pieces[drag];
      const cur = q[3] ? p.x : p.y;
      const d = (cur - dragStart) / CELL;
      if (Math.abs(d) > 0.15) dragMoved = true;
      disp[drag] = rg.clamp(dragPos0 + d, dragMin, dragMax);
    } else {
      finishDrag();
    }
  }

  const k = Math.min(1, dt * 18);
  for (let i = 0; i < pos.length; i++) {
    if (i === drag) continue;
    if (won && i === 0) continue;
    disp[i] += (pos[i] - disp[i]) * k;
    if (Math.abs(pos[i] - disp[i]) < 0.01) disp[i] = pos[i];
  }
  if (won) {
    const before = wonClock;
    wonClock += dt;
    // the sleigh drives out through the opening
    const t = Math.max(0, wonClock - 0.15);
    disp[0] = 4 + t * t * 14;
    if (before <= 0.75 && wonClock > 0.75) {
      rg.celebrate(width / 2, BY + BW / 2, { big: true });
      say("pk_kehu" + (praiseIdx % 3));
      praiseIdx++;
    }
  }
}

// ---------- view ----------

const SNOW = [[22, 30], [80, 60], [140, 20], [200, 52], [260, 28], [330, 66], [40, 470], [110, 520], [300, 500], [180, 600], [60, 610], [330, 590], [250, 450]];

function Sky() {
  const flakes = SNOW.map((s, i) => {
    const y = (s[1] + clock * (8 + (i % 4) * 3)) % (height + 20) - 10;
    const x = s[0] + Math.sin(clock * 0.8 + i) * 6;
    return <div className="flake" style={{ left: x, top: y, opacity: 0.5 + (i % 3) * 0.2 }} />;
  });
  return <div className="sky" style={{ width: width, height: height }}>{flakes}</div>;
}

function pieceBox(i: number) {
  const q = pieces[i];
  const len = q[2];
  const col = q[3] ? disp[i] : q[1];
  const row = q[3] ? q[0] : disp[i];
  const x = BX + FR + col * CELL;
  const y = BY + FR + row * CELL;
  const w = q[3] ? len * CELL : CELL;
  const h = q[3] ? CELL : len * CELL;
  return { x: x, y: y, w: w, h: h };
}

function Piece(i: number) {
  const b = pieceBox(i);
  const q = pieces[i];
  let dx = 0, dy = 0;
  if (wiggle === i && wiggleT > 0) {
    const s = Math.sin(wiggleT * 60) * 3 * (wiggleT / 0.3);
    if (q[3]) dx = s; else dy = s;
  }
  const k = kinds[i];
  const pile = k.slice(0, 2) === "g:";
  const cls = "piece" + (drag === i ? " held" : "") + (q[3] ? " row" : "") + (pile ? " pile " + k[2] : "");
  let inner;
  if (pile) {
    // one gift per cell on a shared tray, so the pile reads as one piece
    inner = [];
    for (let c = 0; c < q[2]; c++) {
      inner.push(<img src={rg.asset("img/lahja_" + k[2] + ".png")} style={{ width: CELL - 8, height: CELL - 8 }} />);
    }
  } else {
    const f = k === "poro" && !q[3] ? "poro_v" : k;
    inner = <img src={rg.asset("img/" + f + ".png")} style={{ width: b.w - 2, height: b.h - 2 }} />;
  }
  return (
    <div className={cls} style={{ left: b.x + 1 + dx, top: b.y + 1 + dy, width: b.w - 2, height: b.h - 2 }}>
      {inner}
    </div>
  );
}

function HintMarks() {
  if (!hint || won || drag >= 0) return [];
  const i = hint[0];
  const q = pieces[i];
  const b = pieceBox(i);
  const tcol = q[3] ? hint[1] : q[1];
  const trow = q[3] ? q[0] : hint[1];
  const tx = BX + FR + tcol * CELL, ty = BY + FR + trow * CELL;
  const pulse = 0.55 + 0.45 * Math.sin(hintClock * 6);
  // the hand moves from the piece toward its target
  const t = (hintClock % 1.4) / 1.4;
  const e = rg.ease.inOut(Math.min(1, t * 1.3));
  const hx = b.x + b.w / 2 + (tx - b.x) * e - 10;
  const hy = b.y + b.h / 2 + (ty - b.y) * e - 4;
  return [
    <div className="ghost" style={{ left: tx + 2, top: ty + 2, width: b.w - 4, height: b.h - 4, opacity: pulse * 0.8 }} />,
    <div className="hintring" style={{ left: b.x - 2, top: b.y - 2, width: b.w + 4, height: b.h + 4, opacity: pulse }} />,
    <div className="hand" style={{ left: hx, top: hy }}>👆</div>,
  ];
}

function Board() {
  const out = [<div className="frame" style={{ left: BX, top: BY, width: BW, height: BW }} />];
  for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) {
    out.push(<div className={(r + c) % 2 ? "cell b" : "cell"} style={{ left: BX + FR + c * CELL, top: BY + FR + r * CELL }} />);
  }
  const ey = BY + FR + EXIT_ROW * CELL;
  const arrowA = 0.5 + 0.5 * Math.sin(clock * 4);
  out.push(<div className="exit" style={{ left: BX + BW - FR - 2, top: ey, width: FR + 2, height: CELL }} />);
  out.push(<div className="arrow" style={{ left: BX + BW + 4, top: ey + 2, opacity: arrowA }}>{"›"}</div>);
  return out;
}

function Btn(id: string, label: string, icon: string, onClick: any, x: number, y: number, w: number, extra?: string) {
  const s = btnPress === id && btnPressT > 0 ? 0.9 : 1;
  return (
    <div className={"btn" + (extra ? " " + extra : "")} onClick={onClick}
      style={{ left: x, top: y, width: w, transform: "scale(" + s + ")" }}>
      <div className="bicon">{icon}</div>
      <div className="blabel">{label}</div>
    </div>
  );
}

function Stars(n: number) {
  const out = [];
  for (let k = 0; k < 3; k++) out.push(<div className={"bigstar" + (k < n ? " on" : "")}>★</div>);
  return <div className="starrow">{out}</div>;
}

function GameView() {
  const order = [];
  for (let i = 0; i < pieces.length; i++) if (i !== drag) order.push(i);
  if (drag >= 0) order.push(drag);
  const b = best["l" + lvl];
  const by = BY + BW + 18;
  const kids = [
    <Sky />,
    <div className="hud" style={{ left: 0, top: 18, width: width }}>
      <div className="title">{"Taso " + (lvl + 1) + " / " + LEVELS.length}</div>
      <div className="sub">{"Siirrot " + moves + (b ? "   ·   paras " + b : "")}</div>
    </div>,
  ];
  for (const e of Board()) kids.push(e);
  for (const i of order) kids.push(Piece(i));
  for (const e of HintMarks()) kids.push(e);
  kids.push(Btn("undo", "Peru", "↶", doUndo, 16, by, 100));
  kids.push(Btn("hint", "Vihje", "💡", doHint, 130, by, 100, "hintbtn"));
  kids.push(Btn("reset", "Alusta", "⟳", doReset, 244, by, 100));
  kids.push(Btn("menu", "Tasot", "☰", () => { press("menu"); screen = "menu"; rg.sound("click"); }, 130, by + 74, 100, "small"));
  if (won && wonClock > 0.9) {
    const a = Math.min(1, (wonClock - 0.9) * 4);
    const pw = 300, ph = 250;
    const px = (width - pw) / 2, py = BY + 40;
    const last = lvl >= LEVELS.length - 1;
    kids.push(<div className="dim" style={{ width: width, height: height, opacity: a * 0.55 }} />);
    kids.push(
      <div className="panel" style={{ left: px, top: py + (1 - a) * 30, width: pw, height: ph, opacity: a }}>
        <div className="ptitle">{last ? "Kaikki tasot tehty!" : "Pukki pääsi matkaan!"}</div>
        {Stars(wonStars)}
        <div className="pinfo">{moves + " siirtoa" + (newBest ? " · uusi ennätys!" : "")}</div>
        <div className="prow">
          <div className="pbtn alt" onClick={() => { press("again"); start(lvl); }}
            style={{ transform: "scale(" + (btnPress === "again" && btnPressT > 0 ? 0.9 : 1) + ")" }}>⟳ Uudelleen</div>
          <div className="pbtn" onClick={() => { press("next"); if (last) screen = "menu"; else start(lvl + 1); }}
            style={{ transform: "scale(" + (btnPress === "next" && btnPressT > 0 ? 0.9 : 1) + ")" }}>{last ? "Tasot" : "Seuraava ▶"}</div>
        </div>
      </div>
    );
  }
  return kids;
}

function MenuView() {
  const cols = 5, tw = 58, gap = 8;
  const x0 = (width - (cols * tw + (cols - 1) * gap)) / 2;
  const y0 = 200;
  const bob = Math.sin(clock * 2) * 3;
  const kids = [
    <Sky />,
    <div className="mtitle" style={{ left: 0, top: 30, width: width }}>Pukin reki jumissa</div>,
    <img className="mlogo" src={rg.asset("img/reki.png")} style={{ left: width / 2 - 70, top: 78 + bob, width: 140, height: 70 }} />,
    <div className="mhelp" style={{ left: 0, top: 158, width: width }}>Vedä poroja ja lahjoja. Auta reki ulos!</div>,
    <div className="legend" style={{ left: 0, top: y0 + 4 * (tw + 18) + 4, width: width }}>
      <div className="lg e">helppo</div><div className="lg m">keski</div><div className="lg h">vaikea</div><div className="lg x">mestari</div>
    </div>,
  ];
  for (let n = 0; n < LEVELS.length; n++) {
    const c = n % cols, r = Math.floor(n / cols);
    const st = starsFor(n);
    const s = btnPress === "lv" + n && btnPressT > 0 ? 0.88 : 1;
    const band = n < 5 ? "e" : n < 10 ? "m" : n < 15 ? "h" : "x";
    const lv = n;
    kids.push(
      <div className={"lvl " + band + (st ? " done" : "")} onClick={() => { press("lv" + lv); start(lv); }}
        style={{ left: x0 + c * (tw + gap), top: y0 + r * (tw + 18), transform: "scale(" + s + ")" }}>
        <div className="lnum">{"" + (n + 1)}</div>
        <div className="lstars">{st ? "★★★".slice(0, st) + "☆☆☆".slice(0, 3 - st) : " "}</div>
      </div>
    );
  }
  return kids;
}

function FxLayer() {
  return pressFx.map((f) => {
    const a = 1 - f.t / 0.4;
    const r = 14 + f.t * 60;
    return <div className="tapfx" style={{ left: f.x - r, top: f.y - r, width: r * 2, height: r * 2, opacity: a * 0.7, borderRadius: r }} />;
  });
}

function view() {
  const body = screen === "menu" ? MenuView() : GameView();
  return <div className="screen" style={{ width: width, height: height }}>{body}{FxLayer()}</div>;
}
