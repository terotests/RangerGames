import { newGame, legalMoves, make, unmake, inCheck, from, to, promo, nameOf, san, KING } from "/tmp/mp/chess.ts";
let seed = Number(process.argv[2] || 1);
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
function ri(a: number, b: number) { return a + Math.floor(rnd() * (b - a + 1)); }
type P = { [sq: string]: string };
function fen(p: P) {
  let s = "";
  for (let r = 7; r >= 0; r--) { let e = 0; for (let f = 0; f < 8; f++) { const c = p[r * 16 + f]; if (!c) { e++; continue; } if (e) { s += e; e = 0; } s += c; } if (e) s += e; if (r) s += "/"; }
  return s + " w - - 0 1";
}
function free(p: P, sq: number) { return !(sq & 0x88) && !p[sq]; }
function put(p: P, c: string, sqs: number[]) { for (let i = 0; i < 40; i++) { const sq = sqs[ri(0, sqs.length - 1)]; if (free(p, sq) && !(c.toLowerCase() === "p" && ((sq >> 4) === 0 || (sq >> 4) === 7))) { p[sq] = c; return true; } } return false; }
function all() { const a: number[] = []; for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) a.push(r * 16 + f); return a; }
function near(sq: number, d: number) { return all().filter(s => Math.max(Math.abs((s >> 4) - (sq >> 4)), Math.abs((s & 7) - (sq & 7))) <= d); }
const ALL = all();
// black king placement: edge-ish on upper half
function bk(edgeOnly: boolean) {
  const c = ALL.filter(s => (s >> 4) >= 5 && (!edgeOnly || (s >> 4) === 7 || (s & 7) === 0 || (s & 7) === 7));
  return c[ri(0, c.length - 1)];
}
function analyse(f: string) {
  const g = newGame(f);
  if (inCheck(g, -1)) return null;          // black already in check: illegal with white to move
  if (inCheck(g, 1)) return null;
  const ms = legalMoves(g);
  const mates: number[] = []; let checks = 0;
  for (const m of ms) {
    make(g, m);
    if (inCheck(g, g.side)) { checks++; if (legalMoves(g).length === 0) mates.push(m); }
    unmake(g);
  }
  const pairs = new Set(mates.map(m => from(m) + "-" + to(m)));
  // black must have a legal move now (not a stalemate-looking position)
  g.side = -1; const bm = legalMoves(g).length; g.side = 1;
  return { g, ms: ms.length, mates, pairs: pairs.size, checks, bm };
}
const THEMES: { [k: string]: () => P } = {
  queen() { const p: P = {}; const k = bk(true); p[k] = "k"; put(p, "K", near(k, 3)); put(p, "Q", ALL); return p; },
  rook() {
    const p: P = {}; const k = bk(true); p[k] = "k";
    if (rnd() < 0.6 && (k >> 4) === 7) { // back rank: pawns in front
      for (const d of [-1, 0, 1]) { const s = k - 16 + d; if (!(s & 0x88) && rnd() < 0.85) p[s] = "p"; }
      put(p, "K", ALL.filter(s => (s >> 4) <= 2)); put(p, "R", ALL.filter(s => (s >> 4) <= 4)); if (rnd() < 0.4) put(p, "P", ALL.filter(s => (s >> 4) >= 1 && (s >> 4) <= 3));
    } else { put(p, "K", near(k, 2)); put(p, "R", ALL); if (rnd() < 0.3) put(p, "R", ALL); }
    return p;
  },
  support() {
    const p: P = {}; const k = bk(false); p[k] = "k";
    for (let i = ri(0, 3); i > 0; i--) put(p, "p", near(k, 1).filter(s => (s >> 4) <= (k >> 4)));
    put(p, "K", ALL.filter(s => (s >> 4) <= 2)); put(p, "Q", ALL);
    put(p, ["P", "N", "B"][ri(0, 2)], near(k, 3));
    return p;
  },
  knight() {
    const p: P = {}; const k = bk(true); p[k] = "k";
    for (let i = ri(2, 4); i > 0; i--) put(p, ["p", "p", "r", "b", "n", "q"][ri(0, 5)], near(k, 1));
    put(p, "K", ALL.filter(s => (s >> 4) <= 2)); put(p, "N", near(k, 4));
    if (rnd() < 0.5) put(p, ["B", "R", "N", "P"][ri(0, 3)], ALL);
    return p;
  },
  bishop() {
    const p: P = {}; const k = bk(true); p[k] = "k";
    for (let i = ri(2, 4); i > 0; i--) put(p, ["p", "p", "p", "r", "n", "b"][ri(0, 5)], near(k, 1));
    if (rnd() < 0.5) put(p, "K", near(k, 2)); else put(p, "K", ALL.filter(s => (s >> 4) <= 2));
    put(p, "B", ALL);
    if (rnd() < 0.7) put(p, ["N", "P", "R", "B"][ri(0, 3)], near(k, 3));
    return p;
  },
  pawn() {
    const p: P = {}; const k = bk(false); p[k] = "k";
    for (let i = ri(1, 3); i > 0; i--) put(p, ["p", "p", "r", "b", "n"][ri(0, 4)], near(k, 1));
    put(p, "K", ALL.filter(s => (s >> 4) <= 3)); put(p, "P", near(k, 2).filter(s => (s >> 4) < (k >> 4) || (s >> 4) === 6));
    put(p, ["P", "R", "B", "N", "Q"][ri(0, 4)], ALL);
    return p;
  },
  master() {
    const p: P = {}; const k = bk(false); p[k] = "k";
    for (let i = ri(2, 4); i > 0; i--) put(p, ["p", "p", "p", "r", "b", "n", "q"][ri(0, 6)], ALL.filter(s => (s >> 4) >= 4));
    put(p, "K", ALL.filter(s => (s >> 4) <= 1));
    for (let i = ri(2, 3); i > 0; i--) put(p, ["P", "R", "B", "N", "Q"][ri(0, 4)], ALL);
    return p;
  },
};
const WANT: { [k: string]: string } = { queen: "Q", rook: "R", support: "Q", knight: "N", bishop: "B", pawn: "P", master: "" };
const theme = process.argv[3];
const out: any[] = []; const seen = new Set<string>();
for (let i = 0; i < Number(process.argv[4]||400000) && out.length < 400; i++) {
  const p = THEMES[theme]();
  if (!Object.values(p).includes("K")) continue;
  const f = fen(p); if (seen.has(f)) continue; seen.add(f);
  const a = analyse(f); if (!a || a.pairs !== 1 || a.bm === 0) continue;
  const m = a.mates[0]; const piece = a.g.b[from(m)];
  const letter = " PNBRQK"[Math.abs(piece)];
  if (WANT[theme] && letter !== WANT[theme]) continue;
  if (theme === "support") { const t = to(m), kk = a.g.bk; if (Math.max(Math.abs((t >> 4) - (kk >> 4)), Math.abs((t & 7) - (kk & 7))) !== 1) continue; }
  if (theme === "pawn" && rnd() < 0.5 && !promo(m)) {} // keep both
  out.push({ fen: f, sol: nameOf(from(m)) + nameOf(to(m)) + (promo(m) ? "q" : ""), san: san(a.g, m), checks: a.checks, ms: a.ms, n: Object.keys(p).length });
}
console.log(JSON.stringify(out));
