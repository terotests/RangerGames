import { LEVELS } from "lib/levels";

// Nalle karkuun: a 4x5 sliding block puzzle. Slide the blocks so the big
// bear (2x2) reaches the opening at the bottom and walks out.

const COLS = 4, ROWS = 5, C = 76;
const FX = 16, FY = 78, PAD = 12;          // frame top-left, frame padding
const IX = FX + PAD, IY = FY + PAD;         // board top-left
const FW = COLS * C + PAD * 2, FH = ROWS * C + PAD * 2;
const SIZE: any = { B: [2, 2], V: [1, 2], H: [2, 1], S: [1, 1] };
const GROUPS = ["Helppo", "Keskitaso", "Vaikea", "Mestari"];

type P = { t: string; x: number; y: number };

let screen = "menu";
let lvl = 0;
let pcs: P[] = [];
let moves = 0;
let hist: string[] = [];
let best: number[] = [];
let drag: any = null;
let won = false, wonT = 0, panel = false, starsNow = 0;
let hint: any = null;          // { i, x, y } the next move
let search: any = null;        // running hint search
let hintMsg = "", hintMsgT = 0;
let fx: any[] = [];
let heard = false;
let clock = 0;
let wasDown = false;

function init() {
  best = rg.load("nk_best", []);
}

function parse(s: string): P[] {
  return s.split(" ").map(w => ({ t: w[0], x: +w[1], y: +w[2] }));
}
function ser(ps: P[]) { return ps.map(p => p.x + "" + p.y).join(","); }
function unser(s: string) { s.split(",").forEach((v, i) => { pcs[i].x = +v[0]; pcs[i].y = +v[1]; }); }

function say(path: string) {
  rg.say(path);   // puhe voice/fi.json:sta (nk_*)
}

function startLevel(n: number) {
  lvl = n; pcs = parse(LEVELS[n].p); moves = 0; hist = [];
  drag = null; won = false; wonT = 0; panel = false; hint = null; search = null; hintMsg = "";
  screen = "play";
  if (!heard) { heard = true; say("nk_ohje"); }
}

// ---- rules -------------------------------------------------------------

function grid(ps: P[]) {
  const g: number[] = [];
  for (let k = 0; k < COLS * ROWS; k++) g.push(-1);
  ps.forEach((p, k) => {
    const s = SIZE[p.t];
    for (let i = 0; i < s[0]; i++) for (let j = 0; j < s[1]; j++) g[(p.y + j) * COLS + p.x + i] = k;
  });
  return g;
}
function fits(ps: P[], g: number[], k: number, x: number, y: number) {
  const s = SIZE[ps[k].t];
  if (x < 0 || y < 0 || x + s[0] > COLS || y + s[1] > ROWS) return false;
  for (let i = 0; i < s[0]; i++) for (let j = 0; j < s[1]; j++) {
    const c = g[(y + j) * COLS + x + i];
    if (c !== -1 && c !== k) return false;
  }
  return true;
}
// how many cells piece k can slide: [back, forward] along the axis
function range(k: number, axis: string) {
  const g = grid(pcs), p = pcs[k];
  const dx = axis === "x" ? 1 : 0, dy = axis === "y" ? 1 : 0;
  let lo = 0, hi = 0;
  while (fits(pcs, g, k, p.x - dx * (lo + 1), p.y - dy * (lo + 1))) lo++;
  while (fits(pcs, g, k, p.x + dx * (hi + 1), p.y + dy * (hi + 1))) hi++;
  return [lo, hi];
}
function isSolved(ps: P[]) { return ps.some(p => p.t === "B" && p.x === 1 && p.y === 3); }

// ---- hint: breadth-first search, a slice every frame -------------------

function key(ps: P[]) {
  const g = grid(ps);
  let s = "";
  for (let k = 0; k < g.length; k++) s += g[k] < 0 ? "." : ps[g[k]].t;
  return s;
}
function startHint() {
  if (won || search) return;
  hint = null;
  const root = pcs.map(p => ({ t: p.t, x: p.x, y: p.y }));
  const seen: any = {};
  seen[key(root)] = 1;
  search = { q: [{ ps: root, f: null }], at: 0, seen, n: 1 };
  hintMsg = "Mietin…"; hintMsgT = 99;
}
function stepHint() {
  const S = search;
  let budget = 250;
  while (budget-- > 0 && S.at < S.q.length) {
    const node = S.q[S.at++];
    const ps = node.ps, g = grid(ps);
    for (let k = 0; k < ps.length; k++) {
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (let d = 0; d < 4; d++) {
        for (let n = 1; ; n++) {
          const nx = ps[k].x + dirs[d][0] * n, ny = ps[k].y + dirs[d][1] * n;
          if (!fits(ps, g, k, nx, ny)) break;
          const np = ps.map(p => ({ t: p.t, x: p.x, y: p.y }));
          np[k].x = nx; np[k].y = ny;
          const kk = key(np);
          if (S.seen[kk]) continue;
          S.seen[kk] = 1; S.n++;
          const f = node.f || { i: k, x: nx, y: ny };
          if (isSolved(np)) { hint = f; search = null; hintMsg = ""; return; }
          S.q.push({ ps: np, f });
        }
      }
    }
    S.q[S.at - 1] = null;
  }
  if (S.at >= S.q.length || S.n > 150000) { search = null; hintMsg = "En löytänyt vihjettä"; hintMsgT = 2; }
}

// ---- moving ------------------------------------------------------------

function pieceDown(k: number, e: any) {
  if (won || drag) return;
  drag = { k, px: e.x, py: e.y, axis: "", off: 0, lo: 0, hi: 0, x0: pcs[k].x, y0: pcs[k].y, before: ser(pcs), far: 0 };
}

function tick(dt: number, input: any) {
  clock += dt;
  fx = fx.filter(f => (f.t += dt) < 0.4);
  if (input.pointer.down && !wasDown) addFx(input.pointer.x, input.pointer.y);
  wasDown = input.pointer.down;
  if (hintMsgT > 0 && hintMsgT < 90) { hintMsgT -= dt; if (hintMsgT <= 0) hintMsg = ""; }
  if (search) stepHint();
  if (screen !== "play") return;
  if (won) {
    wonT += dt;
    if (wonT > 1.0 && !panel) panel = true;
    return;
  }
  if (!drag) return;
  const ptr = input.pointer;
  const p = pcs[drag.k];
  const dx = ptr.x - drag.px, dy = ptr.y - drag.py;
  drag.far = Math.max(drag.far, Math.abs(dx), Math.abs(dy));
  if (ptr.down) {
    if (drag.axis === "") {
      if (Math.max(Math.abs(dx), Math.abs(dy)) > 8) setAxis(Math.abs(dx) > Math.abs(dy) ? "x" : "y");
    }
    if (drag.axis !== "") {
      const along = drag.axis === "x" ? dx : dy, across = drag.axis === "x" ? dy : dx;
      drag.off = rg.clamp(along, -drag.lo * C, drag.hi * C);
      // turning a corner: settle on the nearest cell and slide the other way
      const cell = Math.round(drag.off / C);
      if (Math.abs(across) > C * 0.4 && Math.abs(drag.off - cell * C) < C * 0.22) {
        const other = drag.axis === "x" ? "y" : "x";
        if (drag.axis === "x") { p.x += cell; drag.px += cell * C; } else { p.y += cell; drag.py += cell * C; }
        drag.off = 0;
        if (cell !== 0) rg.sound("tick", { volume: 0.4 });
        setAxis(other);
      }
    }
    return;
  }
  // let go
  if (drag.axis !== "") {
    const cell = Math.round(drag.off / C);
    if (drag.axis === "x") p.x += cell; else p.y += cell;
  }
  if (drag.far < 10 && p.x === drag.x0 && p.y === drag.y0) tapMove(drag.k);
  if (p.x !== drag.x0 || p.y !== drag.y0) {
    moves++; hist.push(drag.before); hint = null; search = null; hintMsg = "";
    rg.sound("click"); rg.vibrate(15);
    if (isSolved(pcs)) win();
  }
  drag = null;
}

function setAxis(a: string) {
  drag.axis = a;
  const r = range(drag.k, a);
  drag.lo = r[0]; drag.hi = r[1];
}

// a tap on a block that can go only one way moves it one step
function tapMove(k: number) {
  const g = grid(pcs), p = pcs[k];
  const ok = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(d => fits(pcs, g, k, p.x + d[0], p.y + d[1]));
  if (ok.length === 1) { p.x += ok[0][0]; p.y += ok[0][1]; }
  else rg.sound("tick", { volume: 0.3 });
}

function win() {
  won = true; wonT = 0;
  const m = LEVELS[lvl].min;
  starsNow = moves <= m ? 3 : moves <= Math.ceil(m * 1.5) + 2 ? 2 : 1;
  if (!best[lvl] || moves < best[lvl]) { best[lvl] = moves; rg.save("nk_best", best); }
  rg.sound("whoosh");
  say(rg.pick(["nk_voitto1", "nk_voitto2", "nk_voitto3"]));
}

function undo() {
  if (won || hist.length === 0) return;
  unser(hist.pop() as string); moves--; hint = null; search = null; hintMsg = "";
  rg.sound("pop");
}
function restart() { if (!won) startLevel(lvl); rg.sound("pop"); }

function addFx(x: number, y: number) { fx.push({ x, y, t: 0 }); }

function onBack() {
  if (screen === "play") { screen = "menu"; drag = null; search = null; } else rg.exit();
}

function starsOf(n: number) {
  const b = best[n];
  if (!b) return 0;
  const m = LEVELS[n].min;
  return b <= m ? 3 : b <= Math.ceil(m * 1.5) + 2 ? 2 : 1;
}

// ---- drawing -----------------------------------------------------------

function Bear(props: any) {
  const s = props.s; // size in px
  const k = s / 146;
  const c = (x: number, y: number, w: number, h: number, cls: string) =>
    <div className={cls} style={{ left: x * k, top: y * k, width: w * k, height: h * k, borderRadius: (Math.min(w, h) / 2) * k }} />;
  return (
    <div className="bearface" style={{ width: s, height: s }}>
      {c(6, 6, 42, 42, "ear")}
      {c(98, 6, 42, 42, "ear")}
      {c(17, 17, 20, 20, "earin")}
      {c(109, 17, 20, 20, "earin")}
      {c(22, 20, 102, 104, "head")}
      {c(44, 58, 16, 18, "eye")}
      {c(86, 58, 16, 18, "eye")}
      {c(48, 61, 6, 6, "glint")}
      {c(90, 61, 6, 6, "glint")}
      {c(46, 78, 54, 40, "muzzle")}
      {c(62, 82, 22, 15, "nose")}
      {c(66, 101, 14, 8, "mouth")}
      {c(26, 82, 16, 10, "cheek")}
      {c(104, 82, 16, 10, "cheek")}
    </div>
  );
}

function Piece(props: any) {
  const p: P = props.p, k = props.k;
  const s = SIZE[p.t];
  let x = IX + p.x * C, y = IY + p.y * C;
  if (drag && drag.k === k && drag.axis !== "") { if (drag.axis === "x") x += drag.off; else y += drag.off; }
  let op = 1;
  if (won && p.t === "B") {
    const t = rg.clamp(wonT / 1.1, 0, 1);
    y += rg.ease.inOut(t) * C * 1.5;
    if (wonT > 0.85) return null;
  }
  const w = s[0] * C - 6, h = s[1] * C - 6;
  const held = drag && drag.k === k;
  const hinted = hint && hint.i === k;
  const pulse = hinted ? 1 + 0.04 * Math.sin(clock * 8) : 1;
  const cls = "piece p" + p.t + (held ? " held" : "") + (hinted ? " hinted" : "");
  return (
    <div className={cls} onPointerDown={(e: any) => pieceDown(k, e)}
      style={{ left: x + 3, top: y + 3, width: w, height: h, opacity: op, transform: "scale(" + (held ? 1.03 : pulse) + ")" }}>
      {p.t === "B" ? <Bear s={w - 6} /> : null}
      {p.t === "V" ? <div className="grooveV" style={{ height: h - 36 }} /> : null}
      {p.t === "H" ? <div className="grooveH" style={{ width: w - 36 }} /> : null}
      {p.t === "S" ? <div className="dot"><div className="dotin" /></div> : null}
    </div>
  );
}

function Ghost() {
  if (!hint) return null;
  const s = SIZE[pcs[hint.i].t];
  return <div className="ghost" style={{ left: IX + hint.x * C + 3, top: IY + hint.y * C + 3, width: s[0] * C - 6, height: s[1] * C - 6 }} />;
}

function Fx() {
  return fx.map(f => {
    const r = 14 + f.t * 60;
    return <div className="ring" style={{ left: f.x - r, top: f.y - r, width: r * 2, height: r * 2, borderRadius: r, opacity: 1 - f.t / 0.4 }} />;
  });
}

function Stars(props: any) {
  const n = props.n;
  return <div className={"stars " + (props.cls || "")}>{(n >= 1 ? "★" : "☆") + (n >= 2 ? "★" : "☆") + (n >= 3 ? "★" : "☆")}</div>;
}

function playView() {
  const L = LEVELS[lvl];
  const exitY = FY + FH;
  const bottom = exitY + 34;
  return (
    <div className="screen">
      <div className="topbar">
        <div className="btn small" onClick={() => { screen = "menu"; search = null; }}>☰</div>
        <div className="tinfo">
          <div className="tlevel">{"Taso " + (lvl + 1) + " · " + GROUPS[Math.floor(lvl / 6)]}</div>
          <div className="tmoves">{"Siirrot " + moves + "   ·   vähintään " + L.min}</div>
        </div>
        <Stars n={starsOf(lvl)} cls="tstars" />
      </div>
      <div className="frame" style={{ left: FX, top: FY, width: FW, height: FH }} />
      <div className="floor" style={{ left: IX, top: IY, width: COLS * C, height: ROWS * C }} />
      <div className="exit" style={{ left: IX + C, top: exitY - PAD, width: C * 2, height: PAD + 30 }}>
        <div className="exittext">{"▼  ULOS  ▼"}</div>
      </div>
      <Ghost />
      {pcs.map((p, k) => <Piece p={p} k={k} />)}
      <div className="buttons" style={{ top: bottom + 8 }}>
        <div className={"btn" + (hist.length ? "" : " dim")} onClick={undo}>↶ Peru</div>
        <div className="btn" onClick={restart}>⟲ Alusta</div>
        <div className={"btn" + (search ? " dim" : "")} onClick={startHint}>💡 Vihje</div>
      </div>
      {hintMsg !== "" ? <div className="toast" style={{ top: bottom - 30 }}>{hintMsg}</div> : null}
      {panel ? winPanel() : null}
      {Fx()}
    </div>
  );
}

function winPanel() {
  const last = lvl >= LEVELS.length - 1;
  return (
    <div className="shade" style={{ height: height }}>
      <div className="panel">
        <Bear s={96} />
        <div className="ptitle">Nalle pääsi ulos!</div>
        <Stars n={starsNow} cls="pstars" />
        <div className="ptext">{moves + " siirtoa"}</div>
        <div className="ptext2">{starsNow === 3 ? "Paras mahdollinen!" : "Pääsee " + LEVELS[lvl].min + " siirrolla"}</div>
        <div className="prow">
          <div className="btn pbtn" onClick={() => startLevel(lvl)}>⟲ Uudestaan</div>
          {last ? <div className="btn go pbtn" onClick={() => { screen = "menu"; }}>☰ Tasot</div>
            : <div className="btn go pbtn" onClick={() => startLevel(lvl + 1)}>Seuraava ▶</div>}
        </div>
      </div>
    </div>
  );
}

function menuView() {
  let next = 0;
  while (next < LEVELS.length - 1 && best[next]) next++;
  return (
    <div className="screen menu">
      <div className="mtop">
        <Bear s={78} />
        <div className="mtitlecol">
          <div className="mtitle">Nalle karkuun</div>
          <div className="msub">Liu'uta palikoita.</div>
          <div className="msub">Auta nalle ulos aukosta!</div>
        </div>
      </div>
      {GROUPS.map((g, gi) => (
        <div className="group">
          <div className="glabel">{g}</div>
          <div className="grow">
            {[0, 1, 2, 3, 4, 5].map(j => {
              const n = gi * 6 + j;
              return (
                <div className={"tile" + (n === next ? " next" : "") + (best[n] ? " done" : "")} onClick={() => startLevel(n)}>
                  <div className="tnum">{"" + (n + 1)}</div>
                  <Stars n={starsOf(n)} cls="tilestars" />
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {Fx()}
    </div>
  );
}

function view() {
  return screen === "play" ? playView() : menuView();
}
