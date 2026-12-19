// Sytytä joulukuusi: level generation and wiring.
// A cell's wires are a 4-bit mask: N=1, E=2, S=4, W=8. Turning clockwise shifts the bits.
// Every level is a random spanning tree grown from the power source, so the solved
// state exists by construction; the leaves (cells with one wire) are the lamps.

export const DR = [-1, 0, 1, 0];
export const DC = [0, 1, 0, -1];

export function rot(m: number, r: number): number {
  r = ((r % 4) + 4) % 4;
  for (let i = 0; i < r; i++) m = ((m << 1) | (m >> 3)) & 15;
  return m;
}

export function bits(m: number): number {
  return (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
}

function rng(seed: number) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// n = grid size, lo..hi = number of lamps, mix = how many pieces start turned (0 = all random)
export const LEVELS = [
  { n: 3, lo: 2, hi: 3, mix: 3 },
  { n: 3, lo: 3, hi: 4, mix: 0 },
  { n: 4, lo: 3, hi: 5, mix: 0 },
  { n: 4, lo: 4, hi: 6, mix: 0 },
  { n: 4, lo: 5, hi: 7, mix: 0 },
  { n: 5, lo: 5, hi: 8, mix: 0 },
  { n: 5, lo: 6, hi: 9, mix: 0 },
  { n: 5, lo: 7, hi: 10, mix: 0 },
  { n: 6, lo: 8, hi: 12, mix: 0 },
  { n: 6, lo: 9, hi: 14, mix: 0 },
];

export function levelSpec(level: number) {
  if (level < LEVELS.length) return LEVELS[level];
  return { n: 6, lo: 9, hi: 15, mix: 0 };
}

export type Puzzle = {
  n: number;
  src: number;
  base: number[];   // solved masks
  turn: number[];   // starting turns per cell (current mask = rot(base, turn))
  lamps: number[];  // lamp cells, top to bottom
};

export function make(level: number): Puzzle {
  const sp = levelSpec(level);
  const n = sp.n;
  for (let att = 0; att < 500; att++) {
    const R = rng(level * 7919 + att * 104729 + 17);
    const base: number[] = [];
    const seen: boolean[] = [];
    for (let i = 0; i < n * n; i++) { base.push(0); seen.push(false); }
    const src = Math.floor(n / 2) * n + Math.floor((n - 1) / 2);
    seen[src] = true;
    const front: number[][] = [];
    const add = (c: number) => { for (let d = 0; d < 4; d++) front.push([c, d]); };
    add(src);
    let cnt = 1;
    while (cnt < n * n && front.length > 0) {
      const k = R() < 0.35 ? front.length - 1 : Math.floor(R() * front.length);
      const c = front[k][0], d = front[k][1];
      front.splice(k, 1);
      const r = Math.floor(c / n) + DR[d], col = (c % n) + DC[d];
      if (r < 0 || col < 0 || r >= n || col >= n) continue;
      const o = r * n + col;
      if (seen[o]) continue;
      if (bits(base[c]) >= 3 && R() < 0.85) continue; // few four-way crosses
      base[c] |= 1 << d;
      base[o] |= 1 << ((d + 2) % 4);
      seen[o] = true;
      cnt++;
      add(o);
    }
    if (cnt < n * n) continue;
    const lamps: number[] = [];
    for (let i = 0; i < n * n; i++) if (i !== src && bits(base[i]) === 1) lamps.push(i);
    if (lamps.length < sp.lo || lamps.length > sp.hi) continue;

    // scramble
    const turn: number[] = [];
    for (let i = 0; i < n * n; i++) turn.push(0);
    const turnable: number[] = [];
    for (let i = 0; i < n * n; i++) if (base[i] !== 15) turnable.push(i);
    if (sp.mix > 0) {
      const pool = turnable.slice();
      for (let k = 0; k < sp.mix && pool.length > 0; k++) {
        const j = Math.floor(R() * pool.length);
        const c = pool[j];
        pool.splice(j, 1);
        let t = 1 + Math.floor(R() * 3);
        if (rot(base[c], t) === base[c]) t = 1; // straight piece: one turn changes it
        turn[c] = t;
      }
    } else {
      for (const c of turnable) turn[c] = Math.floor(R() * 4);
    }
    let wrong = 0;
    for (let i = 0; i < n * n; i++) if (rot(base[i], turn[i]) !== base[i]) wrong++;
    if (wrong < Math.min(sp.mix > 0 ? sp.mix : n * n, Math.ceil(turnable.length * 0.6))) continue;
    const masks = base.map((m, i) => rot(m, turn[i]));
    const p = powered(n, masks, src);
    if (lamps.every((c) => p[c])) continue;
    return { n, src, base, turn, lamps };
  }
  throw new Error("no level " + level);
}

// Which cells get power: wires must meet from both sides.
export function powered(n: number, masks: number[], src: number): boolean[] {
  const on: boolean[] = [];
  for (let i = 0; i < n * n; i++) on.push(false);
  on[src] = true;
  const stack = [src];
  while (stack.length > 0) {
    const c = stack.pop() as number;
    const r = Math.floor(c / n), col = c % n;
    for (let d = 0; d < 4; d++) {
      if (!(masks[c] & (1 << d))) continue;
      const nr = r + DR[d], nc = col + DC[d];
      if (nr < 0 || nc < 0 || nr >= n || nc >= n) continue;
      const o = nr * n + nc;
      if (on[o]) continue;
      if (!(masks[o] & (1 << ((d + 2) % 4)))) continue;
      on[o] = true;
      stack.push(o);
    }
  }
  return on;
}
