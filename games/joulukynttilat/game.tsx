// Joulukynttilät: a Lights Out style puzzle. Tapping a candle lights or
// snuffs it and the candles next to it (up, down, left, right). Light them all.
// Every level is made by pressing k cells of an all-lit board, and accepted only
// when the shortest solution really is k presses, so it is always solvable.

type Screen = "menu" | "game";
let screen: Screen = "menu";

// [grid size, presses needed]
const LEVELS = [
  [3, 1], [3, 2], [3, 2], [3, 3], [3, 4],
  [4, 3], [4, 4], [4, 5], [4, 6],
  [5, 5], [5, 6], [5, 7], [5, 8], [5, 9], [5, 10],
];

let level = 0;
let N = 3;
let lit: boolean[] = [];
let startLit: boolean[] = [];
let best = 0;              // shortest solution of this level
let taps = 0;
let usedHint = false;
let hintIdx = -1;
let over = false, overClock = 0;
let gotStars = 0;
let clock = 0;
let idle = 0, remind = 0, nudge = 0;
let flame: number[] = [];  // 0..1 drawn flame size per cell
let press: number[] = [];  // tap squash timer per cell
let smoke: number[] = [];  // smoke puff timer per cell
let stars: number[] = [];  // saved stars per level
let introSaid = false;

// snow
const SN = 28;
let sx: number[] = [], sy: number[] = [], sv: number[] = [], sr: number[] = [];

const BOARD = 340;
const PAD = 10;

function init() {
  rg.closeButton = "none";
  stars = rg.load("kj_stars", []);
  for (let i = 0; i < SN; i++) {
    sx.push(Math.random() * 360);
    sy.push(Math.random() * 800);
    sv.push(12 + Math.random() * 26);
    sr.push(2 + Math.floor(Math.random() * 4));
  }
}

function unlocked() {
  let u = 0;
  while (u < LEVELS.length && (stars[u] || 0) > 0) u++;
  return Math.min(u, LEVELS.length - 1);
}

// ---------- puzzle maths ----------

function nbMask(i: number) {
  const r = Math.floor(i / N), c = i % N;
  let m = 1 << i;
  if (r > 0) m |= 1 << (i - N);
  if (r < N - 1) m |= 1 << (i + N);
  if (c > 0) m |= 1 << (i - 1);
  if (c < N - 1) m |= 1 << (i + 1);
  return m;
}

function bits(x: number) {
  let n = 0;
  while (x) { x &= x - 1; n++; }
  return n;
}

// Shortest set of presses that lights every candle (GF(2) elimination,
// free variables tried exhaustively: at most 4 of them on these boards).
function solve(state: boolean[]): number[] | null {
  const n = N * N;
  const rhs = 1 << n;
  const rows: number[] = [];
  for (let i = 0; i < n; i++) rows.push(nbMask(i) | (state[i] ? 0 : rhs));
  const piv: number[] = [];
  let r = 0;
  for (let c = 0; c < n && r < n; c++) {
    let p = -1;
    for (let q = r; q < n; q++) if (rows[q] & (1 << c)) { p = q; break; }
    if (p < 0) continue;
    const t = rows[p]; rows[p] = rows[r]; rows[r] = t;
    for (let q = 0; q < n; q++) if (q !== r && (rows[q] & (1 << c))) rows[q] ^= rows[r];
    piv.push(c);
    r++;
  }
  for (let q = r; q < n; q++) if (rows[q] & rhs) return null;
  const isPiv: boolean[] = [];
  for (let k = 0; k < piv.length; k++) isPiv[piv[k]] = true;
  const free: number[] = [];
  for (let c = 0; c < n; c++) if (!isPiv[c]) free.push(c);
  let bestX = -1, bestW = 99;
  for (let m = 0; m < (1 << free.length); m++) {
    let x = 0;
    for (let f = 0; f < free.length; f++) if (m & (1 << f)) x |= 1 << free[f];
    const fx = x;
    for (let k = 0; k < piv.length; k++) {
      const v = ((rows[k] & rhs) ? 1 : 0) ^ (bits(rows[k] & fx) & 1);
      if (v) x |= 1 << piv[k];
    }
    const w = bits(x);
    if (w < bestW) { bestW = w; bestX = x; }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (bestX & (1 << i)) out.push(i);
  return out;
}

let seed = 1;
function rnd() {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}

function makeLevel(li: number) {
  N = LEVELS[li][0];
  const k = LEVELS[li][1];
  const n = N * N;
  if (li === 0) {
    // first level: one tap in the middle
    lit = []; for (let i = 0; i < n; i++) lit.push(true);
    const m = nbMask(4);
    for (let i = 0; i < n; i++) if (m & (1 << i)) lit[i] = false;
    best = 1;
    return;
  }
  seed = 7919 * (li + 1) + 13;
  for (let tries = 0; tries < 500; tries++) {
    lit = []; for (let i = 0; i < n; i++) lit.push(true);
    const picked: number[] = [];
    while (picked.length < k) {
      const c = Math.floor(rnd() * n);
      if (picked.indexOf(c) < 0) picked.push(c);
    }
    for (let p = 0; p < picked.length; p++) {
      const m = nbMask(picked[p]);
      for (let i = 0; i < n; i++) if (m & (1 << i)) lit[i] = !lit[i];
    }
    const sol = solve(lit);
    let dark = 0;
    for (let i = 0; i < n; i++) if (!lit[i]) dark++;
    if (sol && sol.length === k && dark >= 2) { best = k; return; }
  }
  best = solve(lit).length;
}

function stopVoice() {
  rg.stopSay();
}

function startLevel(li: number) {
  level = li;
  makeLevel(li);
  startLit = lit.slice();
  resetBoard();
  screen = "game";
  rg.sound("whoosh");
  if (li === 0) {
    hintIdx = 4;              // show where to tap on the very first level
    if (!introSaid) { introSaid = true; rg.say("jk_ohje"); }
  }
}

function resetBoard() {
  lit = startLit.slice();
  flame = []; press = []; smoke = [];
  for (let i = 0; i < N * N; i++) { flame.push(lit[i] ? 1 : 0); press.push(0); smoke.push(0); }
  taps = 0; usedHint = false; hintIdx = -1;
  over = false; overClock = 0;
  idle = 0; remind = 0; nudge = 0;
}

function allLit() {
  for (let i = 0; i < N * N; i++) if (!lit[i]) return false;
  return true;
}

function tapCandle(i: number) {
  press[i] = 0.16;
  if (over) return;
  idle = 0; remind = 0;
  const m = nbMask(i);
  let on = 0;
  for (let j = 0; j < N * N; j++) {
    if (m & (1 << j)) {
      lit[j] = !lit[j];
      if (lit[j]) on++; else smoke[j] = 0.7;
    }
  }
  taps++;
  if (hintIdx === i || hintIdx >= 0) hintIdx = -1;
  rg.sound("note", { note: on >= 2 ? 84 : 72, len: 0.18, wave: "sine", volume: 0.5 });
  rg.vibrate(12);
  if (allLit()) win();
}

function win() {
  over = true; overClock = 0;
  gotStars = taps <= best ? 3 : taps <= best + 4 ? 2 : 1;
  if (usedHint && level > 0) gotStars = Math.min(gotStars, 2);
  if ((stars[level] || 0) < gotStars) {
    stars[level] = gotStars;
    rg.save("kj_stars", stars);
  }
  stopVoice();
  rg.vibrate([40, 60, 40]);
  rg.celebrate(width / 2, boardTop() + BOARD / 2, { big: true });
  rg.say(level % 2 === 0 ? "jk_hienoa" : "jk_upeaa");
}

function showHint() {
  press[100] = 0;
  if (over) return;
  idle = 0; remind = 0; nudge = 0;
  const sol = solve(lit);
  if (sol && sol.length > 0) {
    hintIdx = sol[0];
    usedHint = true;
    rg.sound("star", { volume: 0.6 });
  }
}

function toMenu() {
  stopVoice();
  screen = "menu";
  rg.sound("click");
}

function onBack() {
  if (screen === "game") toMenu();
  else rg.exit();
}

function tick(dt: number) {
  clock += dt;
  for (let i = 0; i < SN; i++) {
    sy[i] += sv[i] * dt;
    sx[i] += Math.sin(clock * 0.8 + i) * 8 * dt;
    if (sy[i] > height + 10) { sy[i] = -10; sx[i] = Math.random() * width; }
  }
  if (screen !== "game") return;
  for (let i = 0; i < N * N; i++) {
    const target = lit[i] ? 1 : 0;
    const sp = lit[i] ? 6 : 10;
    if (flame[i] < target) flame[i] = Math.min(target, flame[i] + dt * sp);
    else if (flame[i] > target) flame[i] = Math.max(target, flame[i] - dt * sp);
    if (press[i] > 0) press[i] = Math.max(0, press[i] - dt);
    if (smoke[i] > 0) smoke[i] = Math.max(0, smoke[i] - dt);
  }
  if (over) { overClock += dt; return; }
  idle += dt;
  if ((remind === 0 && idle > 45) || (remind === 1 && idle > 105)) {
    remind++;
    nudge = 2;
    rg.sound("tick", { volume: 0.4 });
  }
  if (nudge > 0) nudge = Math.max(0, nudge - dt);
}

function boardTop() {
  return Math.max(118, Math.floor((height - BOARD) / 2) - 6);
}

// ---------- drawing ----------

const WAX = ["#d62839", "#f6efe1", "#2f8f5b", "#e9b949"];
const WAX_D = ["#a4161a", "#d8ccb4", "#1f6b42", "#c38f1c"];

function Snow() {
  const out = [];
  for (let i = 0; i < SN; i++) {
    out.push(<div className="flake" style={{ left: sx[i], top: sy[i], width: sr[i], height: sr[i], borderRadius: sr[i] }} />);
  }
  return out;
}

function Candle(i: number, s: number, x: number, y: number) {
  const f = flame[i];
  const kind = (Math.floor(i / N) + i) % 4;
  const hJit = 0.9 + ((i * 37) % 7) / 40;
  const bw = s * 0.27, bh = s * 0.44 * hJit;
  const base = y + s * 0.86;
  const bodyTop = base - bh;
  const cx = x + s / 2;
  const sq = press[i] > 0 ? 0.92 : 1;
  const out = [];
  const cellCls = lit[i] ? "cell on" : "cell";
  out.push(<div className={cellCls} id={"c" + i}
    style={{ left: x + 3, top: y + 3, width: s - 6, height: s - 6, borderRadius: s * 0.16, transform: "scale(" + sq + ")" }}
    onPointerDown={() => tapCandle(i)} />);
  if (f > 0.02) {
    const g = s * 0.95, g2 = s * 0.5;
    const gy = bodyTop - s * 0.14;
    out.push(<div className="glow" style={{ left: cx - g / 2, top: gy - g / 2, width: g, height: g, borderRadius: g / 2, opacity: 0.12 * f }} />);
    out.push(<div className="glow" style={{ left: cx - g2 / 2, top: gy - g2 / 2, width: g2, height: g2, borderRadius: g2 / 2, opacity: 0.18 * f }} />);
  }
  // saucer
  const sw = s * 0.6, sh = s * 0.11;
  out.push(<div className="saucer" style={{ left: cx - sw / 2, top: base - sh * 0.45, width: sw, height: sh, borderRadius: sh / 2 }} />);
  // body
  out.push(<div className="body" style={{ left: cx - bw / 2, top: bodyTop, width: bw, height: bh, borderRadius: s * 0.05,
    background: "linear-gradient(90deg, " + WAX_D[kind] + " 0%, " + WAX[kind] + " 35%, " + WAX[kind] + " 60%, " + WAX_D[kind] + " 100%)" }} />);
  // wax drip
  out.push(<div style={{ position: "absolute", left: cx + bw * 0.08, top: bodyTop, width: bw * 0.22, height: bh * 0.28, borderRadius: bw * 0.11, backgroundColor: WAX[kind] }} />);
  // wick
  const ww = Math.max(2, s * 0.025), wh = s * 0.06;
  out.push(<div className="wick" style={{ left: cx - ww / 2, top: bodyTop - wh, width: ww, height: wh }} />);
  if (f > 0.02) {
    const fl = 1 + 0.07 * Math.sin(clock * 9 + i * 1.7) + 0.04 * Math.sin(clock * 23 + i);
    const fw = s * 0.15 * f, fh = s * 0.27 * f * fl;
    const fy = bodyTop - wh * 0.6 - fh;
    const tilt = 4 * Math.sin(clock * 5 + i * 2.3);
    out.push(<div className="flame" style={{ left: cx - fw / 2, top: fy, width: fw, height: fh, borderRadius: fw / 2, transform: "rotate(" + tilt + "deg)" }} />);
    const iw = fw * 0.55, ih = fh * 0.5;
    out.push(<div className="flamein" style={{ left: cx - iw / 2, top: fy + fh - ih - fh * 0.06, width: iw, height: ih, borderRadius: iw / 2 }} />);
  }
  if (smoke[i] > 0) {
    const t = 1 - smoke[i] / 0.7;
    const d = s * (0.08 + 0.12 * t);
    out.push(<div className="smoke" style={{ left: cx - d / 2 + Math.sin(t * 6) * s * 0.04, top: bodyTop - wh - s * 0.1 - t * s * 0.25, width: d, height: d, borderRadius: d / 2, opacity: 0.55 * (1 - t) }} />);
  }
  if (hintIdx === i) {
    const p = 1 + 0.08 * Math.sin(clock * 6);
    out.push(<div className="hint" style={{ left: x + 2, top: y + 2, width: s - 4, height: s - 4, borderRadius: s * 0.18, transform: "scale(" + p + ")" }} />);
  }
  return out;
}

function StarRow(n: number, size: number) {
  const out = [];
  for (let k = 0; k < 3; k++) {
    out.push(<div style={{ width: size + 2, fontSize: size, opacity: k < n ? 1 : 0.25 }}>{"⭐"}</div>);
  }
  return <div className="row">{out}</div>;
}

function MenuCandles() {
  const out = [];
  const colors = [0, 1, 2, 3, 0];
  for (let k = 0; k < 5; k++) {
    const kind = colors[k];
    const x = 30 + k * 52;
    const fl = 1 + 0.07 * Math.sin(clock * 9 + k * 1.7);
    out.push(<div className="glow" style={{ left: x - 18, top: 0, width: 56, height: 56, borderRadius: 28, opacity: 0.12 }} />);
    out.push(<div className="glow" style={{ left: x - 4, top: 14, width: 28, height: 28, borderRadius: 14, opacity: 0.2 }} />);
    out.push(<div className="flame" style={{ left: x + 4, top: 14 + (1 - fl) * 26, width: 12, height: 26 * fl, borderRadius: 6 }} />);
    out.push(<div className="flamein" style={{ left: x + 7, top: 28, width: 6, height: 11, borderRadius: 3 }} />);
    out.push(<div style={{ position: "absolute", left: x, top: 42, width: 20, height: 44, borderRadius: 3,
      background: "linear-gradient(90deg, " + WAX_D[kind] + " 0%, " + WAX[kind] + " 40%, " + WAX_D[kind] + " 100%)" }} />);
  }
  return <div className="menucandles">{out}</div>;
}

function Menu() {
  const u = unlocked();
  const rows = [];
  for (let r = 0; r < 3; r++) {
    const btns = [];
    for (let c = 0; c < 5; c++) {
      const li = r * 5 + c;
      const open = li <= u;
      const s = stars[li] || 0;
      const g = LEVELS[li][0];
      btns.push(
        <div className={open ? "lvl g" + g : "lvl locked"} id={"l" + (li + 1)}
             onClick={() => { if (open) startLevel(li); else rg.sound("tick", { volume: 0.4 }); }}>
          <div className="lnum">{open ? String(li + 1) : "🔒"}</div>
          {open ? StarRow(s, 11) : <div className="lsize">{g + "×" + g}</div>}
        </div>);
    }
    rows.push(<div className="lrow">{btns}</div>);
  }
  return (
    <div className="screen">
      {Snow()}
      <div className="menu">
        <div className="title">Joulukynttilät</div>
        <div className="subtitle">Sytytä kaikki kynttilät!</div>
        {MenuCandles()}
        <div className="table" />
        <div className="howto">Napautus sytyttää tai sammuttaa kynttilän ja sen naapurit.</div>
        {rows}
        <div className="legend">
          <div className="legitem g3">3×3</div>
          <div className="legitem g4">4×4</div>
          <div className="legitem g5">5×5</div>
        </div>
      </div>
    </div>
  );
}

function Game() {
  const top = boardTop();
  const left = (width - BOARD) / 2;
  const inner = BOARD - PAD * 2;
  const s = inner / N;
  let litCount = 0;
  for (let i = 0; i < N * N; i++) if (lit[i]) litCount++;
  const warm = litCount / (N * N);
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    const r = Math.floor(i / N), c = i % N;
    const parts = Candle(i, s, PAD + c * s, PAD + r * s);
    for (let p = 0; p < parts.length; p++) cells.push(parts[p]);
  }
  const ui = [
    <div className="warm" style={{ width: width, height: height, opacity: 0.22 * warm }} />,
    ...Snow(),
    <div className="top">
      <div className="back" id="back" onClick={toMenu}>◀</div>
      <div className="pill">
        <div className="plabel">Taso</div>
        <div className="pval">{String(level + 1)}</div>
      </div>
      <div className="pill">
        <div className="plabel">Napautukset</div>
        <div className="pval">{String(taps)}</div>
      </div>
    </div>,
    <div className="litbar" style={{ left: left, top: top - 34, width: BOARD }}>
      <div className="littext">{"🕯️ " + litCount + " / " + (N * N) + " palaa"}</div>
    </div>,
    <div className="board" style={{ left: left, top: top }}>{cells}</div>,
  ];
  const by = top + BOARD + 18;
  const nudgeS = nudge > 0 ? 1 + 0.1 * Math.sin(nudge * 18) : 1;
  ui.push(<div className="tool" id="reset" style={{ left: width / 2 - 150, top: by, transform: "scale(" + (press[101] > 0 ? 0.92 : 1) + ")" }}
    onClick={() => { if (!over) { resetBoard(); rg.sound("whoosh"); } }}>↺ Alusta</div>);
  ui.push(<div className="tool hintbtn" id="hint" style={{ left: width / 2 + 6, top: by, transform: "scale(" + nudgeS + ")" }}
    onClick={showHint}>💡 Vihje</div>);
  if (level === 0 && !over) {
    ui.push(<div className="tip" style={{ left: 20, top: by + 66, width: width - 40 }}>Napauta keskimmäistä kynttilää!</div>);
  }
  if (over && overClock > 1.1) {
    const last = level >= LEVELS.length - 1;
    ui.push(<div className="dim" style={{ width: width, height: height }} />);
    ui.push(
      <div className="panel" style={{ left: (width - 300) / 2, top: Math.max(70, height / 2 - 180) }}>
        <div className="ptitle">Kaikki palavat!</div>
        {StarRow(gotStars, 40)}
        <div className="pline">{taps + (taps === 1 ? " napautus" : " napautusta")}</div>
        <div className="pline small">{taps <= best ? "Lyhin mahdollinen reitti!" : "Lyhimmillään " + best + (best === 1 ? " napautus" : " napautusta")}</div>
        {last ? <div className="pline">Kaikki tasot tehty! 🎄</div> :
          <div className="pbtn" id="next" onClick={() => { stopVoice(); startLevel(level + 1); }}>Seuraava ▶</div>}
        <div className="pbtn alt" id="again" onClick={() => { stopVoice(); startLevel(level); }}>↺ Uudestaan</div>
        <div className="pbtn alt" id="menu" onClick={toMenu}>Tasot</div>
      </div>);
  }
  return <div className="screen">{ui}</div>;
}

function view() {
  if (screen === "menu") return Menu();
  return Game();
}
