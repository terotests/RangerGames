// Breadth-first search over piece positions. A move slides one piece any distance.
// pieces: [row, col, len, h]; pos[i] = col for horizontal, row for vertical pieces.
// Returns the optimal list of moves [[piece, newPos], ...] or null.
export function solve(pieces: number[][], pos: number[]): number[][] | null {
  const n = pieces.length;
  const key = (s: number[]) => { let k = 0; for (let i = 0; i < s.length; i++) k = k * 5 + s[i]; return k; };
  const startK = key(pos);
  const prev = new Map<number, any>();
  prev.set(startK, null);
  let front: number[][] = [pos.slice()];
  let goal: number[] | null = null;
  const g: number[] = [];
  for (let k = 0; k < 36; k++) g.push(0);
  if (pos[0] === 4) return [];
  while (front.length > 0 && !goal) {
    const next: number[][] = [];
    for (let f = 0; f < front.length && !goal; f++) {
      const s = front[f];
      const sk = key(s);
      for (let k = 0; k < 36; k++) g[k] = 0;
      for (let i = 0; i < n; i++) {
        const q = pieces[i];
        for (let k = 0; k < q[2]; k++) {
          const r = q[3] ? q[0] : s[i] + k, c = q[3] ? s[i] + k : q[1];
          g[r * 6 + c] = 1;
        }
      }
      for (let i = 0; i < n && !goal; i++) {
        const q = pieces[i];
        for (let dir = -1; dir <= 1; dir += 2) {
          let v = s[i];
          while (true) {
            v += dir;
            if (v < 0 || v + q[2] > 6) break;
            const cell = dir < 0 ? v : v + q[2] - 1;
            const r = q[3] ? q[0] : cell, c = q[3] ? cell : q[1];
            if (g[r * 6 + c]) break;
            const t = s.slice(); t[i] = v;
            const k = key(t);
            if (!prev.has(k)) {
              prev.set(k, { from: sk, piece: i, to: v });
              if (i === 0 && v === 4) { goal = t; break; }
              next.push(t);
            }
          }
          if (goal) break;
        }
      }
    }
    front = next;
  }
  if (!goal) return null;
  const path: number[][] = [];
  let k = key(goal);
  while (k !== startK) {
    const e = prev.get(k);
    path.unshift([e.piece, e.to]);
    k = e.from;
  }
  return path;
}
