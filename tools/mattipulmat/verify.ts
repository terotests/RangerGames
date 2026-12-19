import { newGame, legalMoves, make, unmake, inCheck } from "/tmp/mp/chess.ts";
import { LEVELS } from "/tmp/mpgame/lib/puzzles.ts";
let n = 0, bad = 0;
for (const L of LEVELS) for (const f of L.fens) { n++; const g = newGame(f + " w - - 0 1"); let mates = 0;
  for (const m of legalMoves(g)) { make(g, m); if (inCheck(g, -1) && legalMoves(g).length === 0) mates++; unmake(g); }
  if (!mates || inCheck(g, -1)) { bad++; console.log("BAD", f); } }
console.log(n, "puzzles,", bad, "bad");
