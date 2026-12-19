// Mattipulmat: mate-in-one chess puzzles for beginners. Seven levels by the
// piece that gives mate (queen, rook, queen with a helper, knight, bishop,
// pawn, everything). Every position is White to move with one mating move
// (lib/puzzles.ts); the rules come from lib/chess.ts, so any move that mates
// is accepted. A wrong move is played, explained (the king escapes, a piece
// takes yours, a piece steps in between, no check, stalemate) and taken back.

import { Game, newGame, legalMoves, make, unmake, inCheck, from, to, promo, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING } from "lib/chess";
import { LEVELS } from "lib/puzzles";

const SQ = 42;
const LETTER = ["", "p", "n", "b", "r", "q", "k"];
const NAMES = ["", "sk_sotilas", "sk_ratsu", "sk_lahetti", "sk_torni", "sk_kuningatar", "sk_kuningas"];
// clip lengths in seconds, measured from the Google TTS clips; the repo voice
// (voice/fi.json) speaks slower, so dur() stretches them a little
const DUR: { [id: string]: number } = {
  mt_ohje: 1.8, mt_matti: 1.4, mt_pakoon: 3.1, mt_lyo: 2.9, mt_valiin: 3.3, mt_ei_uhkaa: 2.2,
  mt_patti: 5.5, mt_mika_matti: 5.4, mt_valmis: 3.3, sk_kuningas: 1.3, sk_kuningatar: 1.6,
  sk_torni: 1.4, sk_ratsu: 1.2, sk_lahetti: 1.4, sk_sotilas: 1.2, sk_korotus: 3.5,
};
function dur(id: string) { return (DUR[id] || 2) * 1.3; }

type Screen = "menu" | "play";
type Phase = "think" | "wrong" | "solved";

let screen: Screen = "menu";
let lv = 0, idx = 0;
let g: Game = newGame("4k3/8/8/8/8/8/8/4K3 w - - 0 1");
let legal: number[] = [];
let mateMove = 0;                    // the solution, for hints
let phase: Phase = "think";
let sel = -1;
let targets: number[] = [];
let promoMoves: number[] = [];
let anim: { piece: number; f: number; t: number; k: number } | null = null;
let after = "";                      // what to do when the animation ends: "judge"
let lastMv = 0;
let why = "";                        // the wrong move's reason: pakoon, lyo, valiin, ei_uhkaa, patti
let marks: number[] = [];            // squares shown after a wrong move
let markFrom = -1;                   // the black piece that answers
let wrongT = 0;
let mistakes = 0, hints = 0;
let stars: { [k: string]: number } = rg.load("stars", {});
let seenIntro = rg.load("intro", false);
let intro = false;
let levelDone = false;
let said = 0;                        // piece kinds named this session (bits)
let saidOhje = false;
let idle = 0, remind = 0;
let T = 0;
let playEnd = 0, queued = "";

// --- speech -------------------------------------------------------------------

function sayNow(id: string) {
  rg.stopSay();
  queued = "";
  rg.say(id);
  playEnd = T + dur(id);
}
function say(id: string) {
  if (T < playEnd) { queued = id; return; }
  sayNow(id);
}

// --- puzzles ------------------------------------------------------------------

function key(l: number, i: number) { return LEVELS[l].id + ":" + i; }
function levelStars(l: number) { let n = 0; for (let i = 0; i < LEVELS[l].fens.length; i++) n += stars[key(l, i)] || 0; return n; }

function matesAfter(m: number) {
  if (!make(g, m)) return false;
  const mate = inCheck(g, g.side) && legalMoves(g).length === 0;
  unmake(g);
  return mate;
}

function load(l: number, i: number) {
  lv = l; idx = i;
  g = newGame(LEVELS[l].fens[i] + " w - - 0 1");
  legal = legalMoves(g);
  mateMove = 0;
  for (const m of legal) if (matesAfter(m)) { mateMove = m; break; }
  phase = "think"; sel = -1; targets = []; promoMoves = []; anim = null; after = "";
  lastMv = 0; why = ""; marks = []; markFrom = -1; mistakes = 0; hints = 0; levelDone = false;
  idle = 0; remind = 0;
}

function openLevel(l: number) {
  let i = 0;
  while (i < LEVELS[l].fens.length - 1 && stars[key(l, i)]) i++;
  if (stars[key(l, i)]) i = 0;
  load(l, i);
  screen = "play";
  rg.sound("click");
  if (!seenIntro) { intro = true; sayNow("mt_mika_matti"); }
  else if (!saidOhje) { saidOhje = true; say("mt_ohje"); }
}

// --- moves --------------------------------------------------------------------

function tap(sq: number) {
  idle = 0; remind = 0;
  if (screen !== "play" || intro || anim || phase !== "think" || promoMoves.length) return;
  if (sel >= 0 && targets.indexOf(sq) >= 0) {
    const ms = legal.filter((m) => from(m) === sel && to(m) === sq);
    if (ms.length > 1) { promoMoves = ms; sayNow("sk_korotus"); rg.sound("star"); return; }
    doMove(ms[0]);
    return;
  }
  const p = g.b[sq];
  if (p > 0 && sq !== sel) {
    sel = sq;
    targets = legal.filter((m) => from(m) === sq).map((m) => to(m));
    rg.sound("click");
    const kind = Math.abs(p);
    if (!(said & (1 << kind))) { said |= 1 << kind; say(NAMES[kind]); }
    return;
  }
  if (p < 0) { rg.sound("tick"); rg.vibrate(10); }   // black's pieces are not ours
  sel = -1; targets = [];
}

function doMove(m: number) {
  const f = from(m), t = to(m);
  const piece = promo(m) ? promo(m) : g.b[f];
  const capture = g.b[t] !== 0;
  make(g, m);
  lastMv = m;
  anim = { piece, f, t, k: 0 };
  after = "judge";
  sel = -1; targets = []; promoMoves = [];
  rg.sound("pop", { pitch: capture ? 0.75 : 1 });
  rg.vibrate(capture ? 30 : 12);
}

function judge() {
  const replies = legalMoves(g);
  const check = inCheck(g, -1);
  if (check && !replies.length) {
    phase = "solved";
    const s = Math.max(1, 3 - mistakes - hints);
    const k = key(lv, idx);
    if (!stars[k] || stars[k] < s) { stars[k] = s; rg.save("stars", stars); }
    rg.celebrate(width / 2, 250, { big: true });
    rg.sound("win");
    rg.vibrate([60, 40, 160]);
    sayNow("mt_matti");
    return;
  }
  mistakes++;
  phase = "wrong"; wrongT = 0; marks = []; markFrom = -1;
  rg.sound("wrong");
  if (!check && !replies.length) { why = "patti"; }
  else if (!check) { why = "ei_uhkaa"; }
  else {
    const at = to(lastMv);
    const runs = replies.filter((r) => from(r) === g.bk && to(r) !== at);
    const takes = replies.filter((r) => to(r) === at);
    if (runs.length) { why = "pakoon"; marks = runs.map((r) => to(r)); markFrom = g.bk; }
    else if (takes.length) { why = "lyo"; markFrom = from(takes[0]); marks = [at]; }
    else { why = "valiin"; marks = replies.map((r) => to(r)); markFrom = from(replies[0]); }
  }
  sayNow("mt_" + why);
}

function takeBackWrong() {
  unmake(g);
  legal = legalMoves(g);
  phase = "think"; why = ""; marks = []; markFrom = -1; lastMv = 0;
  idle = 0; remind = 0;
  rg.sound("whoosh");
}

function hint() {
  if (phase !== "think" || anim || !mateMove) return;
  idle = 0; remind = 0;
  hints = Math.min(2, hints + 1);
  sel = from(mateMove);
  targets = legal.filter((m) => from(m) === sel).map((m) => to(m));
  rg.sound("star");
}

function next() {
  if (idx + 1 < LEVELS[lv].fens.length) { load(lv, idx + 1); rg.sound("click"); return; }
  levelDone = true;
  rg.celebrate(width / 2, 300, { big: true });
  sayNow("mt_valmis");
}

function tick(dt: number) {
  T += dt;
  if (queued && T >= playEnd + 0.15) { const q = queued; queued = ""; sayNow(q); }
  if (anim) {
    anim.k += dt / 0.22;
    if (anim.k >= 1) { anim = null; if (after === "judge") { after = ""; judge(); } }
  }
  if (phase === "wrong") {
    wrongT += dt;
    if (wrongT > Math.max(2.6, dur("mt_" + why) + 0.9)) takeBackWrong();
  }
  if (screen === "play" && phase === "think" && !intro && !anim) {
    idle += dt;
    if ((remind === 0 && idle > 45) || (remind === 1 && idle > 105)) { remind++; say("mt_ohje"); }
  }
}

function onBack() {
  if (screen === "play") { screen = "menu"; rg.sound("click"); } else rg.exit();
}

// --- drawing --------------------------------------------------------------------

function img(p: number) { return rg.asset("img/" + (p > 0 ? "w" : "b") + LETTER[Math.abs(p)] + ".png"); }

function Board() {
  const blink = Math.floor(T * 3) % 2 === 0;
  const showHintTo = hints >= 2 && phase === "think" && mateMove;
  const mated = phase === "solved" ? g.bk : -1;
  const checked = phase === "wrong" && inCheck(g, -1) ? g.bk : -1;
  const cells = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = (7 - row) * 16 + col;
      const light = (row + col) % 2 === 0;
      let cls = light ? "sq light" : "sq dark";
      if (lastMv && (sq === from(lastMv) || sq === to(lastMv))) cls += light ? " lastl" : " lastd";
      if (sq === sel) cls += hints && blink && phase === "think" ? " hint" : " sel";
      if (showHintTo && blink && sq === to(mateMove)) cls += " hint";
      if (sq === markFrom) cls += " answer";
      const kids = [];
      if (sq === mated) kids.push(<div className="danger mate" />);
      else if (sq === checked) kids.push(<div className="danger" />);
      const p = g.b[sq];
      const moving = anim && anim.t === sq;
      if (p && !moving) kids.push(<img className="piece" src={img(p)} />);
      if (targets.indexOf(sq) >= 0) kids.push(p ? <div className="ring" /> : <div className="dot" />);
      if (marks.indexOf(sq) >= 0) kids.push(<div className={why === "pakoon" ? "escape" : "block"} />);
      if (col === 0) kids.push(<div className={light ? "coord rank cd" : "coord rank cl"}>{String(8 - row)}</div>);
      if (row === 7) kids.push(<div className={light ? "coord file cd" : "coord file cl"}>{"abcdefgh"[col]}</div>);
      cells.push(<div className={cls} id={"s" + sq} style={{ left: col * SQ, top: row * SQ }} onClick={() => tap(sq)}>{kids}</div>);
    }
  }
  if (anim) {
    const r0 = 7 - (anim.f >> 4), c0 = anim.f & 7, r1 = 7 - (anim.t >> 4), c1 = anim.t & 7;
    const k = rg.ease.inOut(Math.min(1, anim.k));
    cells.push(<img className="piece" src={img(anim.piece)}
      style={{ left: rg.lerp(c0, c1, k) * SQ, top: rg.lerp(r0, r1, k) * SQ - Math.sin(k * Math.PI) * 6 }} />);
  }
  return <div className="board">{cells}</div>;
}

const WHY: { [k: string]: string } = {
  pakoon: "Shakki, mutta kuningas pääsee pakoon vihreisiin ruutuihin.",
  lyo: "Shakki, mutta musta voi lyödä nappulasi.",
  valiin: "Shakki, mutta musta voi laittaa nappulan väliin.",
  ei_uhkaa: "Tämä siirto ei uhkaa kuningasta.",
  patti: "Patti! Kuningas ei ole uhattuna eikä voi liikkua: tasapeli.",
};

function message() {
  if (phase === "solved") return "Matti! " + "⭐".repeat(stars[key(lv, idx)] || 1);
  if (phase === "wrong") return WHY[why];
  if (hints >= 2) return "Vie nappula vilkkuvaan ruutuun.";
  if (hints === 1) return "Tällä nappulalla saat matin.";
  if (sel >= 0) return "Mihin ruutuun?";
  return "Valkoinen siirtää. Tee matti!";
}

function Dots() {
  const n = LEVELS[lv].fens.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = stars[key(lv, i)] || 0;
    let cls = s ? "pdot done" : "pdot";
    if (i === idx) cls += " now";
    out.push(<div className={cls} id={"p" + i} onClick={() => { if (!anim && phase !== "wrong") { load(lv, i); rg.sound("click"); } }}>{String(i + 1)}</div>);
  }
  return <div className="dots">{out}</div>;
}

function Promotion() {
  return (
    <div className="veil">
      <div className="panel">
        <div className="ptitle">Mikä nappula tulee tilalle?</div>
        <div className="prow">
          {[QUEEN, ROOK, BISHOP, KNIGHT].map((k) => (
            <div className="pick" id={"promo" + k} onClick={() => { const m = promoMoves.filter((x) => promo(x) === k)[0]; if (m) doMove(m); }}><img className="pickimg" src={img(k)} /></div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Intro() {
  return (
    <div className="veil">
      <div className="panel">
        <div className="introrow">
          <img className="introimg" src={img(QUEEN)} />
          <div className="introarrow">→</div>
          <img className="introimg" src={img(-KING)} />
        </div>
        <div className="ptitle">Mikä on matti?</div>
        <div className="ptext">Musta kuningas on uhattuna,</div>
        <div className="ptext">eikä se pääse mitenkään pakoon.</div>
        <div className="ptext gap">Siirrä valkoista nappulaa niin, että tulee matti.</div>
        <div className="btn ok" id="ok" onClick={() => { intro = false; seenIntro = true; rg.save("intro", true); saidOhje = true; idle = 0; sayNow("mt_ohje"); }}>Selvä!</div>
      </div>
    </div>
  );
}

function LevelDone() {
  const total = LEVELS[lv].fens.length * 3;
  const nextLv = lv + 1 < LEVELS.length ? lv + 1 : -1;
  return (
    <div className="veil">
      <div className="panel">
        <div className="bigicon">🏆</div>
        <div className="ptitle">{LEVELS[lv].name + ": valmis!"}</div>
        <div className="ptext">{"⭐ " + levelStars(lv) + " / " + total}</div>
        {nextLv >= 0 ? <div className="btn ok" id="nextlevel" onClick={() => openLevel(nextLv)}>{"Seuraava: " + LEVELS[nextLv].name}</div> : null}
        <div className="btn alt" id="levels" onClick={() => { screen = "menu"; levelDone = false; rg.sound("click"); }}>Tasot</div>
      </div>
    </div>
  );
}

function Play() {
  const L = LEVELS[lv];
  const msgCls = phase === "solved" ? "msg good" : phase === "wrong" ? "msg bad" : "msg";
  return (
    <div className="screen">
      <div className="top">
        <div className="back" id="menu" onClick={() => { screen = "menu"; rg.sound("click"); }}>← Tasot</div>
        <img className="topimg" src={img(L.piece === "p" ? PAWN : L.piece === "n" ? KNIGHT : L.piece === "b" ? BISHOP : L.piece === "r" ? ROOK : L.piece === "k" ? KING : QUEEN)} />
        <div className="toptitle">{L.name}</div>
      </div>
      {Dots()}
      <div className="frame">{Board()}</div>
      <div className={msgCls}>{message()}</div>
      {phase === "solved" ?
        <div className="btn ok" id="next" onClick={() => next()}>{idx + 1 < L.fens.length ? "Seuraava pulma →" : "Valmis! 🏆"}</div> :
        <div className="tools">
          <div className={phase === "think" ? "tool" : "tool off"} id="hint" onClick={() => hint()}>💡 Vihje</div>
          {phase === "wrong" ? <div className="tool" id="retry" onClick={() => takeBackWrong()}>↶ Yritä uudelleen</div> : null}
        </div>}
      {promoMoves.length ? Promotion() : null}
      {intro ? Intro() : null}
      {levelDone ? LevelDone() : null}
    </div>
  );
}

function Menu() {
  const cards = LEVELS.map((L, l) => {
    const n = levelStars(l), total = L.fens.length * 3;
    const kind = L.piece === "p" ? PAWN : L.piece === "n" ? KNIGHT : L.piece === "b" ? BISHOP : L.piece === "r" ? ROOK : L.piece === "k" ? KING : QUEEN;
    return (
      <div className={n >= total ? "card full" : "card"} id={"level" + l} onClick={() => openLevel(l)}>
        <div className="cardicon"><img className="cardimg" src={img(kind)} /></div>
        <div className="cardtext">
          <div className="cardname">{(l + 1) + ". " + L.name}</div>
          <div className="carddesc">{L.desc}</div>
        </div>
        <div className="cardstars">{"⭐" + n}</div>
      </div>
    );
  });
  return (
    <div className="screen menu">
      <div className="title">Mattipulmat</div>
      <div className="sub">Tee matti yhdellä siirrolla</div>
      <div className="what" id="what" onClick={() => { intro = false; sayNow("mt_mika_matti"); }}>🔊 Mikä on matti?</div>
      {cards}
    </div>
  );
}

function view() {
  return screen === "menu" ? Menu() : Play();
}
