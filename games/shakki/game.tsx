// Shakki: chess with all the rules (castling, en passant, promotion, check,
// mate, stalemate and draws). Two players on one phone, on two phones or
// tablets (rg.net: opening the game invites a paired one nearby; the one
// that invited plays White and keeps the game, the other sends its moves
// and can touch the board only on its own turn), or against the phone on
// three levels. Tapping a piece shows where it can go and says
// its name; the phone thinks a little on every frame (lib/chess.ts), so an
// old phone keeps drawing while it thinks. A game in progress is saved and
// can be continued.

import {
  Game, Level, Status, Thinker, newGame, legalMoves, status, play, takeBack, inCheck,
  startThink, stepThink, think, from, to, promo, flag, EP, CASTLE, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING,
} from "lib/chess";

type Screen = "menu" | "level" | "play";

const SQ = 42;                       // a square in pixels
const BOARD = SQ * 8;
const NAMES = ["", "sk_sotilas", "sk_ratsu", "sk_lahetti", "sk_torni", "sk_kuningatar", "sk_kuningas"];
const LETTER = ["", "p", "n", "b", "r", "q", "k"];
const BUDGET = [0, 400, 4000, 25000]; // nodes the phone may look at per move

let screen: Screen = "menu";
let vsPhone = false;
let level: Level = rg.load("level", 1);
let humanSide = rg.load("side", 1);  // 1 White, -1 Black (against the phone)
let g: Game = newGame();
let legal: number[] = [];
let st: Status = "";
let sel = -1;                        // the selected square
let targets: number[] = [];          // where the selected piece can go
let promoMoves: number[] = [];       // a pawn reached the end: pick a piece
let hint = 0;                        // a hint move, shown blinking
let anim: { piece: number; f: number; t: number; k: number } | null = null;
let thinker: Thinker | null = null;
let thinkWait = 0;
let over = false;
let overClock = 0;
let saidPiece = 0;              // the piece kinds named this game (bits): each is named once
let t = 0;
// two devices (rg.net): net is on while the friend's device plays this game
let net = false;
let netNote = "";                    // the menu's line about the invite / the friend
let mySide = 1;                      // this device's pieces in a net game

rg.seed(Math.floor(Date.now() % 100000) + 1);

function img(p: number) { return rg.asset("img/" + (p > 0 ? "w" : "b") + LETTER[Math.abs(p)] + ".png"); }
function flipped() { return (vsPhone || net) && humanSide < 0; }
function phoneTurn() { return vsPhone && g.side !== humanSide; }
// dragging a piece (besides tap the piece, tap the square): the square it
// started from, where the finger is, whether it has moved; skipClick eats
// the tap that ends a drag (or the one that started it with a selection)
let drag: { sq: number; x: number; y: number; moved: boolean } | null = null;
let skipClick = false;
// a net game: the friend's turn (this device waits and cannot touch the board)
function friendTurn() { return net && g.side !== mySide; }
function lastMove() { return g.hist.length ? g.hist[g.hist.length - 1].m : 0; }

// --- saving -------------------------------------------------------------------

function moveList(): number[] { return g.hist.map((u) => u.m); }

function saveGame() {
  if (net) return;
  rg.save("game", over ? null : { vsPhone, level, humanSide, moves: moveList() });
}

function savedGame(): { vsPhone: boolean; level: Level; humanSide: number; moves: number[] } | null {
  const s = rg.load("game", null);
  return s && s.moves && s.moves.length ? s : null;
}

// --- the game -------------------------------------------------------------------

function refresh() {
  legal = legalMoves(g);
  st = status(g);
  over = st === "mate" || st === "stalemate" || st === "fifty" || st === "repetition" || st === "material";
  sel = -1; targets = []; promoMoves = []; hint = 0;
}

function startGame(phone: boolean, moves?: number[]) {
  if (!net) rg.net.cancelInvite();
  vsPhone = phone;
  g = newGame();
  if (moves) for (const m of moves) play(g, m);
  refresh();
  screen = "play";
  anim = null; thinker = null; thinkWait = 0; overClock = 0; saidPiece = 0;
  rg.sound("click");
  if (moves && moves.length) return;
  if (vsPhone) rg.say(humanSide > 0 ? "sk_sinun_vuorosi" : "sk_puhelin_aloittaa");
  else rg.say("sk_valkoisen_vuoro");
  saveGame();
}

function doMove(m: number) {
  const f = from(m), tt = to(m);
  const piece = g.b[f];
  const capture = g.b[tt] !== 0 || flag(m) === EP;
  const mover = g.side;
  play(g, m);
  anim = { piece: promo(m) ? promo(m) * mover : piece, f, t: tt, k: 0 };
  refresh();
  saveGame();
  rg.sound("pop", { pitch: capture ? 0.75 : mover > 0 ? 1 : 1.2 });
  rg.vibrate(capture ? 30 : 12);
  if (over) {
    overClock = 0;
    if (st === "mate") {
      const winner = mover;
      if (net && winner !== mySide) rg.sound("lose");
      else if (vsPhone && winner !== humanSide) { rg.sound("lose"); rg.say("sk_matti_puhelin"); }
      else {
        rg.celebrate(width / 2, height * 0.45, { big: true });
        rg.say(vsPhone ? "sk_matti_voitit" : winner > 0 ? "sk_matti_valkoinen" : "sk_matti_musta");
      }
      rg.vibrate([60, 40, 160]);
    } else {
      rg.sound("wrong");
      rg.say(st === "stalemate" ? "sk_patti" : st === "repetition" ? "sk_toisto" : "sk_tasapeli");
    }
    return;
  }
  if (st === "check") { rg.say("sk_shakki"); rg.vibrate([40, 30, 40]); }
  else if (flag(m) === CASTLE) rg.say("sk_linnoitus");
  else if (flag(m) === EP) rg.say("sk_ohesta");
}

function tap(sq: number) {
  if (screen !== "play" || over || anim || phoneTurn() || friendTurn() || promoMoves.length) return;
  if (sel >= 0 && targets.indexOf(sq) >= 0) {
    const ms = legal.filter((m) => from(m) === sel && to(m) === sq);
    if (ms.length > 1) { promoMoves = ms; rg.say("sk_korotus"); rg.sound("star"); return; }
    myMove(ms[0]);
    return;
  }
  const p = g.b[sq];
  if (p * g.side > 0 && sq !== sel) {
    sel = sq;
    targets = legal.filter((m) => from(m) === sq).map((m) => to(m));
    hint = 0;
    if (!targets.length && inCheck(g, g.side)) { rg.sound("wrong"); rg.say("sk_kuningas_vaarassa"); return; }
    rg.sound("click");
    const kind = Math.abs(p);
    if (!(saidPiece & (1 << kind))) { saidPiece |= 1 << kind; rg.say(NAMES[kind]); }
    return;
  }
  if (sel >= 0) rg.sound("tick");
  sel = -1; targets = [];
}

// a finger down on a square: one's own piece can be dragged to where it can go
function dragStart(sq: number, info: any) {
  skipClick = false;
  drag = null;
  if (screen !== "play" || over || anim || phoneTurn() || friendTurn() || promoMoves.length) return;
  if (g.b[sq] * g.side <= 0) return;
  if (sq !== sel) { tap(sq); skipClick = true; }
  if (sel === sq) drag = { sq, x: info.x, y: info.y, moved: false };
}

// the square under a point on the screen (-1: off the board)
function squareUnder(x: number, y: number): number {
  const b = rg.box("board");
  if (!b) return -1;
  const col = Math.floor((x - b.x) / SQ), row = Math.floor((y - b.y) / SQ);
  if (col < 0 || col > 7 || row < 0 || row > 7) return -1;
  return squareAt(row, col);
}

function onPointerUp(x: number, y: number) {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (!d.moved) return;
  skipClick = true;
  const to = squareUnder(x, y);
  if (to >= 0 && to !== d.sq && targets.indexOf(to) >= 0) tap(to);
  else rg.sound("tick");
}

function tapSquare(sq: number) {
  if (skipClick) { skipClick = false; return; }
  tap(sq);
}

function choosePromo(kind: number) {
  const m = promoMoves.filter((x) => promo(x) === kind)[0];
  promoMoves = [];
  if (m) { rg.sound("star"); myMove(m); }
}

// a move made on this device: in a net game the host plays it and sends the
// game to the guest; the guest sends it to the host, which checks it (its
// turn, a legal move) and answers with the game
function myMove(m: number) {
  if (!net) { doMove(m); return; }
  if (rg.net.role === "host") { doMove(m); sendGame(); }
  else { sel = -1; targets = []; hint = 0; rg.net.send({ t: "mv", m, n: g.hist.length }); }
}

// ---- two devices (rg.net) -----------------------------------------------------
function sendGame() { rg.net.send({ t: "st", moves: moveList(), side: -mySide }); }

function startNet() {
  net = true; mySide = 1; humanSide = 1; netNote = "";
  startGame(false);
  sendGame();
}

// the guest: the host's game, the last move played with its animation
function gotGame(moves: number[], side: number) {
  const fresh = !net || screen !== "play";
  net = true; mySide = side; humanSide = side; netNote = "";
  const have = moveList();
  const next = moves.length === have.length + 1 && have.every((m, i) => moves[i] === m);
  if (next && !fresh) { doMove(moves[moves.length - 1]); return; }
  g = newGame();
  for (const m of moves) play(g, m);
  refresh();
  screen = "play";
  anim = null; thinker = null; overClock = 0;
  vsPhone = false;
  if (fresh) rg.sound("click");
}

function onNet(ev: any) {
  if (ev.type === "invite") {
    if (ev.state === "sent") netNote = rg.t("Kutsu lähti kaverille…", "Invite sent to your friend…", "Invitación enviada…");
    else if (ev.state === "declined") netNote = rg.t("Kaveri ei voi nyt pelata.", "Your friend can't play now.", "Tu amigo no puede jugar ahora.");
    else if (ev.state === "accepted") netNote = rg.t("Kaveri tulee!", "Your friend is coming!", "¡Tu amigo viene!");
    // nobody answered: said only when the invite was asked with the button
    else if (ev.state === "none") netNote = netNote ? rg.t("Kaveria ei löytynyt. Onko toinen laite auki ja pariliitetty?", "No friend found. Is the other device on and paired?", "No se encontró a nadie. ¿Está el otro aparato encendido y emparejado?") : "";
  } else if (ev.type === "join") {
    if (rg.net.role === "host" && !net) startNet();
    else if (rg.net.role === "host") sendGame();
  } else if (ev.type === "leave") {
    if (net) {
      net = false; screen = "menu"; humanSide = 1;
      netNote = rg.t("Kaveri lopetti pelin.", "Your friend left the game.", "Tu amigo salió.");
      rg.sound("lose");
    }
  } else if (ev.type === "message") {
    const d = ev.data || {};
    if (d.t === "st" && rg.net.role !== "host") gotGame(d.moves || [], d.side || -1);
    else if (d.t === "mv" && rg.net.role === "host" && net) {
      // only the guest's own turn, only a legal move, only for this position
      if (g.side === -mySide && d.n === g.hist.length && legal.indexOf(d.m) >= 0 && !over) doMove(d.m);
      sendGame();
    } else if (d.t === "new" && rg.net.role === "host" && net && over) startNet();
  }
}

// the game ended for both, or this device leaves a net game
function leaveNet() {
  if (!net) return;
  net = false; humanSide = 1;
  rg.net.close();
}

function newNetGame() {
  if (rg.net.role === "host") startNet(); else { rg.net.send({ t: "new" }); rg.sound("click"); }
}

function init() { rg.net.invite(); }

function undo() {
  if (!g.hist.length || net) return;
  anim = null; thinker = null; thinkWait = 0;
  takeBack(g);
  // against the phone back to the player's own turn
  while (vsPhone && g.hist.length && g.side !== humanSide) takeBack(g);
  refresh();
  saveGame();
  rg.sound("whoosh");
}

function showHint() {
  if (over || phoneTurn() || friendTurn() || anim) return;
  hint = think(g, 2, rg.random, 3000);
  sel = from(hint);
  targets = legal.filter((m) => from(m) === sel).map((m) => to(m));
  rg.sound("star");
}

function tick(dt: number, input: any) {
  t += dt;
  if (drag && input && input.pointer) {
    const pp = input.pointer;
    if (Math.abs(pp.x - drag.x) + Math.abs(pp.y - drag.y) > 8) drag.moved = true;
    if (drag.moved) { drag.x = pp.x; drag.y = pp.y; } // until then x/y stay where the press began
    if (!pp.down) onPointerUp(pp.x, pp.y);
  }
  if (anim) { anim.k += dt / 0.2; if (anim.k >= 1) anim = null; }
  if (over) overClock += dt;
  if (screen === "play" && !over && !anim && phoneTurn()) {
    if (!thinker) {
      thinkWait += dt;
      if (thinkWait > 0.35) thinker = startThink(g, level, BUDGET[level]);
    } else if (stepThink(g, thinker, rg.random, 18)) {
      const m = thinker.result;
      thinker = null; thinkWait = 0;
      doMove(m);
    }
  }
}

function onBack() {
  if (screen === "play") { leaveNet(); screen = "menu"; rg.sound("click"); }
  else if (screen === "level") { screen = "menu"; rg.sound("click"); }
  else rg.exit();
}

// --- drawing ---------------------------------------------------------------------

function squareAt(row: number, col: number) {
  return flipped() ? row * 16 + (7 - col) : (7 - row) * 16 + col;
}
function rowCol(sq: number) {
  const r = sq >> 4, f = sq & 7;
  return flipped() ? [r, 7 - f] : [7 - r, f];
}

function Board() {
  const lm = lastMove();
  const kingSq = st === "check" || st === "mate" ? (g.side > 0 ? g.wk : g.bk) : -1;
  const blink = Math.floor(t * 3) % 2 === 0;
  const cells = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = squareAt(row, col);
      const light = (row + col) % 2 === 0;
      let cls = light ? "sq light" : "sq dark";
      if (lm && (sq === from(lm) || sq === to(lm))) cls += light ? " lastl" : " lastd";
      if (sq === sel) cls += " sel";
      if (hint && blink && (sq === from(hint) || sq === to(hint))) cls += " hint";
      const kids = [];
      if (sq === kingSq) kids.push(<div className={st === "mate" ? "danger mate" : "danger"} />);
      const p = g.b[sq];
      const moving = anim && anim.t === sq;
      const dragged = drag && drag.moved && drag.sq === sq;
      if (p && !moving && !dragged) kids.push(<img className="piece" src={img(p)} />);
      if (drag && drag.moved && targets.indexOf(sq) >= 0 && squareUnder(drag.x, drag.y) === sq) cls += " over";
      if (targets.indexOf(sq) >= 0) kids.push(p ? <div className="ring" /> : <div className="dot" />);
      if (col === 0) kids.push(<div className={light ? "coord rank cd" : "coord rank cl"}>{String((sq >> 4) + 1)}</div>);
      if (row === 7) kids.push(<div className={light ? "coord file cd" : "coord file cl"}>{"abcdefgh"[sq & 7]}</div>);
      cells.push(<div className={cls} id={"s" + sq} style={{ left: col * SQ, top: row * SQ }} onPointerDown={(info: any) => dragStart(sq, info)} onClick={() => tapSquare(sq)}>{kids}</div>);
    }
  }
  if (anim) {
    const [r0, c0] = rowCol(anim.f), [r1, c1] = rowCol(anim.t);
    const k = rg.ease.inOut(Math.min(1, anim.k));
    const lift = Math.sin(k * Math.PI) * 6;
    cells.push(<img className="piece flying" src={img(anim.piece)}
      style={{ left: rg.lerp(c0, c1, k) * SQ, top: rg.lerp(r0, r1, k) * SQ - lift }} />);
  }
  // the dragged piece follows the finger, a little bigger and above it
  const bb = rg.box("board");
  if (drag && drag.moved && bb && g.b[drag.sq]) {
    const z = SQ * 1.3;
    cells.push(<img className="piece flying" src={img(g.b[drag.sq])}
      style={{ left: drag.x - bb.x - z / 2, top: drag.y - bb.y - z * 0.8, width: z, height: z }} />);
  }
  return <div className="board" id="board">{cells}</div>;
}

// the pieces a side has taken, small
function Taken(side: number) {
  const out = [];
  for (const u of g.hist) if (u.cap && u.cap * side < 0) out.push(u.cap);
  out.sort((a, b) => Math.abs(b) - Math.abs(a));
  return <div className="taken">{out.map((p) => <img className="mini" src={img(p)} />)}</div>;
}

function who(side: number) {
  if (net) return side === mySide ? rg.t("Sinä", "You", "Tú") : rg.t("Kaveri", "Friend", "Amigo");
  if (vsPhone) {
    if (side === humanSide) return rg.t("Sinä", "You", "Tú");
    return rg.t("Puhelin", "Phone", "Teléfono") + " " + ["", "🙂", "😐", "😎"][level];
  }
  return side > 0 ? rg.t("Valkoinen", "White", "Blancas") : rg.t("Musta", "Black", "Negras");
}

function Player(side: number, top: boolean) {
  const active = !over && g.side === side;
  return (
    <div className={(top ? "player top" : "player") + (active ? " active" : "")}>
      <img className="badge" src={img(side * KING)} />
      <div className={active ? "pname on" : "pname"}>{who(side)}</div>
      {Taken(side)}
    </div>
  );
}

function statusText() {
  if (st === "mate") {
    const winner = -g.side;
    if (net) return winner === mySide ? rg.t("Shakkimatti! Voitit! 🎉", "Checkmate! You won! 🎉", "¡Jaque mate! ¡Ganaste! 🎉") : rg.t("Shakkimatti. Kaveri voitti.", "Checkmate. Your friend won.", "Jaque mate. Ganó tu amigo.");
    if (vsPhone) return winner === humanSide ? rg.t("Shakkimatti! Voitit! 🎉", "Checkmate! You won! 🎉", "¡Jaque mate! ¡Ganaste! 🎉") : rg.t("Shakkimatti. Puhelin voitti.", "Checkmate. The phone won.", "Jaque mate. Ganó el teléfono.");
    return rg.t("Shakkimatti! ", "Checkmate! ", "¡Jaque mate! ") + who(winner) + rg.t(" voitti! 🎉", " wins! 🎉", " gana! 🎉");
  }
  if (st === "stalemate") return rg.t("Patti: tasapeli", "Stalemate: a draw", "Ahogado: tablas");
  if (st === "repetition") return rg.t("Sama asema 3 kertaa: tasapeli", "Same position 3 times: draw", "Misma posición 3 veces: tablas");
  if (st === "fifty") return rg.t("50 siirtoa ilman lyöntiä: tasapeli", "50 moves without a capture: draw", "50 jugadas sin capturas: tablas");
  if (st === "material") return rg.t("Kumpikaan ei voi voittaa: tasapeli", "Nobody can win: draw", "Nadie puede ganar: tablas");
  if (phoneTurn()) return rg.t("Puhelin miettii", "The phone is thinking", "El teléfono piensa") + ".".repeat(1 + (Math.floor(t * 3) % 3));
  const check = st === "check" ? rg.t("Shakki! ", "Check! ", "¡Jaque! ") : "";
  if (net) return check + (friendTurn() ? rg.t("Kaverin vuoro", "Your friend's turn", "Turno de tu amigo") : rg.t("Sinun vuorosi", "Your turn", "Te toca"));
  if (vsPhone) return check + rg.t("Sinun vuorosi", "Your turn", "Te toca");
  return check + (g.side > 0 ? rg.t("Valkoisen vuoro", "White's turn", "Turno de las blancas") : rg.t("Mustan vuoro", "Black's turn", "Turno de las negras"));
}

function Promotion() {
  const side = g.side;
  return (
    <div className="veil">
      <div className="panel">
        <div className="ptitle">{rg.t("Mikä nappula tulee tilalle?", "Which piece will it become?", "¿En qué pieza se convierte?")}</div>
        <div className="prow">
          {[QUEEN, ROOK, BISHOP, KNIGHT].map((k) => (
            <div className="pick" id={"promo" + k} onClick={() => choosePromo(k)}><img className="pickimg" src={img(k * side)} /></div>
          ))}
        </div>
      </div>
    </div>
  );
}

function GameOver() {
  const win = st === "mate" && (net ? -g.side === mySide : !vsPhone || -g.side === humanSide);
  return (
    <div className="veil">
      <div className="panel">
        <div className="bigicon">{st === "mate" ? (win ? "🏆" : "🤖") : "🤝"}</div>
        <div className="ptitle">{statusText()}</div>
        <div className="btn again" id="again" onClick={() => net ? newNetGame() : startGame(vsPhone)}>{rg.t("Uusi peli", "New game", "Nueva partida")}</div>
        <div className="btn alt small" id="look" onClick={() => { overClock = -1e9; rg.sound("click"); }}>{rg.t("Katso lautaa", "Look at the board", "Ver el tablero")}</div>
      </div>
    </div>
  );
}

function Play() {
  const top = flipped() ? 1 : -1;
  const showOver = over && overClock > 1.2;
  const statusCls = st === "check" ? "status check" : over ? "status done" : "status";
  return (
    <div className="screen">
      {Player(top, true)}
      <div className="frame">{Board()}</div>
      {Player(-top, false)}
      <div className={statusCls}>{statusText()}</div>
      <div className="tools">
        <div className="tool" id="menu" onClick={() => { leaveNet(); screen = "menu"; rg.sound("click"); }}>{rg.t("← Valikko", "← Menu", "← Menú")}</div>
        {net ? null : <div className={g.hist.length ? "tool" : "tool off"} id="undo" onClick={() => undo()}>{rg.t("↶ Peru", "↶ Undo", "↶ Deshacer")}</div>}
        <div className={over || phoneTurn() || friendTurn() ? "tool off" : "tool"} id="hint" onClick={() => showHint()}>{rg.t("💡 Vihje", "💡 Hint", "💡 Pista")}</div>
      </div>
      {over && overClock < 0 ? <div className="tool newgame" id="new" onClick={() => net ? newNetGame() : startGame(vsPhone)}>{rg.t("Uusi peli", "New game", "Nueva partida")}</div> : null}
      {promoMoves.length ? Promotion() : null}
      {showOver ? GameOver() : null}
    </div>
  );
}

function Menu() {
  const bob = Math.sin(t * 2.5) * 5;
  const saved = savedGame();
  return (
    <div className="screen menu">
      <div className="title">{rg.t("Shakki", "Chess", "Ajedrez")}</div>
      <div className="hero" style={{ marginTop: bob }}>
        <img className="heroimg" src={img(KNIGHT)} />
        <img className="heroimg big" src={img(KING)} />
        <img className="heroimg" src={img(-QUEEN)} />
      </div>
      {saved ? <div className="btn cont" id="continue" onClick={() => { level = saved.level; humanSide = saved.humanSide; startGame(saved.vsPhone, saved.moves); }}>▶ {rg.t("Jatka peliä", "Continue", "Continuar")}</div> : null}
      <div className="btn" id="vsfriend" onClick={() => { humanSide = 1; startGame(false); }}>👫 {rg.t("Kaksi pelaajaa", "Two players", "Dos jugadores")}</div>
      <div className="btn alt" id="vsphone" onClick={() => { screen = "level"; rg.sound("click"); }}>📱 {rg.t("Puhelinta vastaan", "Against the phone", "Contra el teléfono")}</div>
      {rg.net.available && !rg.net.connected() ? <div className="btn alt" id="invite" onClick={() => { rg.sound("click"); netNote = rg.t("Etsitään kaveria…", "Looking for your friend…", "Buscando a tu amigo…"); rg.net.invite(); }}>📱📱 {rg.t("Kutsu kaveri", "Invite a friend", "Invitar a un amigo")}</div> : null}
      {netNote ? <div className="netnote">{netNote}</div> : null}
      <div className="btn back" id="exit" onClick={() => rg.exit()}>{rg.t("← Pelivalikkoon", "← Games", "← Juegos")}</div>
    </div>
  );
}

function LevelMenu() {
  const lv = (n: Level, icon: string, name: string, cls: string) => (
    <div className={"btn " + cls} id={"level" + n} onClick={() => { level = n; rg.save("level", n); startGame(true); }}>{icon + " " + name}</div>
  );
  return (
    <div className="screen menu">
      <div className="subtitle">{rg.t("Kuinka vaikea?", "How hard?", "¿Qué tan difícil?")}</div>
      {lv(1, "🙂", rg.t("Helppo", "Easy", "Fácil"), "easy")}
      {lv(2, "😐", rg.t("Keskitaso", "Medium", "Medio"), "medium")}
      {lv(3, "😎", rg.t("Vaikea", "Hard", "Difícil"), "hard")}
      <div className="sidepick">
        <div className="sidelabel">{rg.t("Sinun nappulasi:", "Your pieces:", "Tus piezas:")}</div>
        <div className={humanSide > 0 ? "side on" : "side"} id="white" onClick={() => { humanSide = 1; rg.save("side", 1); rg.sound("click"); }}><img className="sideimg" src={img(PAWN)} /></div>
        <div className={humanSide < 0 ? "side on" : "side"} id="black" onClick={() => { humanSide = -1; rg.save("side", -1); rg.sound("click"); }}><img className="sideimg" src={img(-PAWN)} /></div>
      </div>
      <div className="btn back" id="back" onClick={() => { screen = "menu"; rg.sound("click"); }}>{rg.t("← Takaisin", "← Back", "← Atrás")}</div>
    </div>
  );
}

function view() {
  if (screen === "menu") return Menu();
  if (screen === "level") return LevelMenu();
  return Play();
}
