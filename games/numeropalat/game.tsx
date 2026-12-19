// Numeropalat: classic sliding number puzzle (3x3, 4x4, 5x5).
// Tap a tile in the same row or column as the hole: it (and the tiles between) slide.

type Screen = "menu" | "game";
let screen: Screen = "menu";

const SIZES = [3, 4, 5];
const NAMES = ["Helppo", "Klassinen", "Vaikea"];

let N = 4;
let tiles: number[] = [];          // tiles[r*N+c] = number, 0 = hole
let ax: number[] = [];             // drawn position per number (cell units)
let ay: number[] = [];
let moves = 0;
let time = 0;
let running = false;
let over = false, overClock = 0;
let newBest = false;
let bumpV = 0, bumpT = 0;          // tapped tile that cannot move: small shake

const BOARD = 328;                 // outer frame size in px
const PAD = 10;                    // frame thickness
const GAP = 4;

function init() {
  rg.closeButton = "none";
}

function bestKey(n: number) { return "best" + n; }

function fmt(t: number) {
  const s = Math.floor(t);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ":" + (r < 10 ? "0" : "") + r;
}

function solved() {
  for (let i = 0; i < N * N - 1; i++) if (tiles[i] !== i + 1) return false;
  return tiles[N * N - 1] === 0;
}

function holeIdx() { return tiles.indexOf(0); }

// Shuffle by random legal moves from the solved board: always solvable.
function shuffle() {
  tiles = [];
  for (let i = 1; i < N * N; i++) tiles.push(i);
  tiles.push(0);
  const steps = N === 3 ? 120 : N === 4 ? 300 : 500;
  let prev = -1;
  for (let k = 0; k < steps || solved(); k++) {
    const h = holeIdx();
    const hr = Math.floor(h / N), hc = h % N;
    const opts: number[] = [];
    if (hr > 0) opts.push(h - N);
    if (hr < N - 1) opts.push(h + N);
    if (hc > 0) opts.push(h - 1);
    if (hc < N - 1) opts.push(h + 1);
    const cand = opts.filter((o) => o !== prev);
    const o = cand[Math.floor(Math.random() * cand.length)];
    tiles[h] = tiles[o];
    tiles[o] = 0;
    prev = h;
  }
}

function start(n: number) {
  N = n;
  shuffle();
  ax = []; ay = [];
  for (let i = 0; i < N * N; i++) {
    const v = tiles[i];
    ax[v] = i % N;
    ay[v] = Math.floor(i / N);
  }
  moves = 0; time = 0; running = false;
  over = false; overClock = 0; newBest = false;
  screen = "game";
  rg.sound("whoosh");
}

// Slide the tile at index i (and those between it and the hole) toward the hole.
function tapTile(i: number) {
  if (over) return;
  const h = holeIdx();
  const r = Math.floor(i / N), c = i % N;
  const hr = Math.floor(h / N), hc = h % N;
  let step = 0;
  if (r === hr && c !== hc) step = c < hc ? -1 : 1;
  else if (c === hc && r !== hr) step = r < hr ? -N : N;
  else {
    bumpV = tiles[i]; bumpT = 0.25;
    rg.sound("tick", { volume: 0.4 });
    return;
  }
  // walk from the hole toward the tapped tile, pulling each tile into the hole
  let cur = h;
  while (cur !== i) {
    const nxt = cur + step;
    tiles[cur] = tiles[nxt];
    tiles[nxt] = 0;
    cur = nxt;
    moves++;
  }
  running = true;
  rg.sound("click", { pitch: 0.9 + Math.random() * 0.2 });
  rg.vibrate(12);
  if (solved()) win();
}

function win() {
  over = true; overClock = 0; running = false;
  const best = rg.load(bestKey(N), null);
  if (!best || moves < best.moves || (moves === best.moves && time < best.time)) {
    rg.save(bestKey(N), { moves: moves, time: Math.floor(time) });
    newBest = true;
  }
  rg.vibrate([40, 60, 40]);
  rg.celebrate(width / 2, boardTop() + BOARD / 2, { big: true });
}

function keyMove(dr: number, dc: number) {
  // arrow = direction the tile moves; the tile is on the opposite side of the hole
  const h = holeIdx();
  const hr = Math.floor(h / N), hc = h % N;
  const r = hr - dr, c = hc - dc;
  if (r < 0 || c < 0 || r >= N || c >= N) return;
  tapTile(r * N + c);
}

function onKeyDown(key: string) {
  if (screen !== "game") return;
  if (key === "ArrowLeft") keyMove(0, -1);
  else if (key === "ArrowRight") keyMove(0, 1);
  else if (key === "ArrowUp") keyMove(-1, 0);
  else if (key === "ArrowDown") keyMove(1, 0);
}

function onBack() {
  if (screen === "game") { screen = "menu"; rg.sound("click"); }
  else rg.exit();
}

function tick(dt: number) {
  if (screen !== "game") return;
  if (running) time += dt;
  if (over) overClock += dt;
  if (bumpT > 0) bumpT = Math.max(0, bumpT - dt);
  const k = Math.min(1, dt * 20);
  for (let i = 0; i < N * N; i++) {
    const v = tiles[i];
    const tx = i % N, ty = Math.floor(i / N);
    ax[v] += (tx - ax[v]) * k;
    ay[v] += (ty - ay[v]) * k;
    if (Math.abs(tx - ax[v]) < 0.002) ax[v] = tx;
    if (Math.abs(ty - ay[v]) < 0.002) ay[v] = ty;
  }
}

function boardTop() {
  const t = Math.floor((height - BOARD) / 2) - 10;
  return Math.max(96, t);
}

// ---------- views ----------

function MiniBoard() {
  const kids = [];
  const cell = 34;
  for (let i = 0; i < 15; i++) {
    const v = i + 1;
    const r = Math.floor(i / 4), c = i % 4;
    kids.push(
      <div className={v % 2 === 1 ? "mtile red" : "mtile white"}
           style={{ left: 6 + c * (cell + 3), top: 6 + r * (cell + 3) }}>{String(v)}</div>);
  }
  return <div className="miniframe">{kids}</div>;
}

function Menu() {
  const btns = [];
  for (let i = 0; i < SIZES.length; i++) {
    const n = SIZES[i];
    const best = rg.load(bestKey(n), null);
    btns.push(
      <div className={"btn b" + i} id={"size" + n} onClick={() => start(n)}>
        <div className="btnrow">
          <div className="btnsize">{n + " × " + n}</div>
          <div className="btnname">{NAMES[i]}</div>
        </div>
        <div className="btnbest">{best ? "🏆 " + best.moves + " siirtoa · " + fmt(best.time) : "Ei vielä ratkaistu"}</div>
      </div>);
  }
  return (
    <div className="screen menu">
      <div className="title">Numeropalat</div>
      <div className="subtitle">Järjestä numerot oikeaan järjestykseen</div>
      {MiniBoard()}
      {btns}
    </div>
  );
}

function Game() {
  const inner = BOARD - PAD * 2;
  const cell = (inner - GAP * (N + 1)) / N;
  const fs = Math.floor(cell * (N === 5 ? 0.46 : 0.5));
  const top = boardTop();
  const kids = [];
  for (let i = 0; i < N * N; i++) {
    const v = tiles[i];
    if (v === 0) continue;
    let x = GAP + ax[v] * (cell + GAP);
    const y = GAP + ay[v] * (cell + GAP);
    if (v === bumpV && bumpT > 0) x += Math.sin(bumpT * 60) * 3;
    const red = v % 2 === 1;
    kids.push(
      <div className={red ? "tile red" : "tile white"} id={"t" + v}
           style={{ left: x, top: y, width: cell, height: cell, borderRadius: Math.floor(cell * 0.12) }}
           onClick={() => tapTile(tiles.indexOf(v))}>
        <div className="num" style={{ fontSize: fs }}>{String(v)}</div>
      </div>);
  }
  const ui = [
    <div className="top">
      <div className="back" id="back" onClick={() => { screen = "menu"; rg.sound("click"); }}>◀</div>
      <div className="pill">
        <div className="plabel">Siirrot</div>
        <div className="pval">{String(moves)}</div>
      </div>
      <div className="pill">
        <div className="plabel">Aika</div>
        <div className="pval">{fmt(time)}</div>
      </div>
    </div>,
    <div className="frame" style={{ left: (width - BOARD) / 2, top: top }}>
      <div className="well">{kids}</div>
    </div>,
    <div className="shufbtn" id="shuffle" style={{ left: (width - 220) / 2, top: top + BOARD + 22 }}
         onClick={() => start(N)}>🔀 Sekoita uudelleen</div>,
  ];
  if (over && overClock > 1.0) {
    const best = rg.load(bestKey(N), null);
    ui.push(<div className="dim" style={{ width: width, height: height }} />);
    ui.push(
      <div className="panel" style={{ left: (width - 290) / 2, top: Math.max(80, height / 2 - 170) }}>
        <div className="ptitle">Valmis! 🎉</div>
        <div className="pline">{moves + " siirtoa · " + fmt(time)}</div>
        <div className="pline small">{newBest ? "🏆 Uusi ennätys!" : "Ennätys: " + best.moves + " siirtoa · " + fmt(best.time)}</div>
        <div className="pbtn" id="again" onClick={() => start(N)}>Uudestaan!</div>
        <div className="pbtn alt" id="menu" onClick={() => { screen = "menu"; rg.sound("click"); }}>← Valikko</div>
      </div>);
  }
  return <div className="screen game">{ui}</div>;
}

function view() {
  if (screen === "menu") return Menu();
  return Game();
}
