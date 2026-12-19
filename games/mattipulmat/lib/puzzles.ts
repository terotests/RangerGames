// Mattipulmat: the puzzles. Every position is White to move and has exactly
// one move that mates (checked with lib/chess.ts when they were made; the
// game accepts any mating move anyway).

export type Level = { id: string; piece: string; name: string; desc: string; fens: string[] };

export const LEVELS: Level[] = [
  { id: "queen", piece: "q", name: "Kuningatar", desc: "Vie kuningatar oikeaan ruutuun", fens: [
    "8/5K1k/8/8/8/Q7/8/8", // Qh3#
    "4k3/8/4K3/8/8/8/8/6Q1", // Qg8#
    "8/8/k1K5/8/8/8/8/7Q", // Qa1#
    "8/8/5K1k/8/8/8/8/Q7", // Qh1#
    "1k6/8/1K6/8/8/8/8/3Q4", // Qd8#
    "3k4/8/3K4/8/8/Q7/8/8", // Qa8#
    "5k2/8/5K2/8/8/8/8/1Q6", // Qb8#
    "8/k1K5/8/5Q2/8/8/8/8", // Qa5#
  ] },
  { id: "rook", piece: "r", name: "Torni", desc: "Torni reunalla ja takarivillä", fens: [
    "5K1k/8/8/8/8/8/8/4R3", // Rh1#
    "8/5K1k/8/8/8/8/4R3/8", // Rh2#
    "8/k1K5/8/5R2/8/8/8/8", // Ra5#
    "k1K5/8/8/8/6R1/8/8/8", // Ra4#
    "2k5/1ppp4/8/8/4R3/8/K7/8", // Re8#
    "6k1/5ppp/8/8/2R5/8/8/3K4", // Rc8#
    "4k3/3ppp2/8/8/1R6/8/8/6K1", // Rb8#
    "3k4/2ppp3/8/8/8/8/2K5/7R", // Rh8#
  ] },
  { id: "support", piece: "q", name: "Apuri", desc: "Kuningatar ja kaveri yhdessä", fens: [
    "8/8/kp6/8/2NQ4/2K5/8/8", // Qxb6#
    "k7/B7/8/8/1Q6/8/8/1K6", // Qb8#
    "1k6/1Bp5/8/8/8/8/Q7/5K2", // Qa8#
    "8/k7/p7/2N5/8/8/8/1Q1K4", // Qb7#
    "5N1k/4Q3/8/8/8/8/8/6K1", // Qh7#
    "6k1/6Bp/3Q4/8/8/7K/8/8", // Qf8#
    "2k5/Q7/8/4B3/8/2K5/8/8", // Qc7#
    "8/4N3/7k/8/8/6Q1/6K1/8", // Qg6#
  ] },
  { id: "knight", piece: "n", name: "Ratsu", desc: "Ratsu hyppää yli muiden", fens: [
    "kr6/qp6/N7/8/8/7K/8/8", // Nc7#
    "6bk/6pr/8/8/7N/8/3K4/8", // Ng6#
    "kr6/pp6/4N3/8/8/6K1/8/8", // Nc7#
    "kbN5/rb6/8/8/8/7K/8/8", // Nb6#
    "8/7r/6rk/6pp/7N/8/3K4/8", // Nf5#
    "1qk5/1p1p4/4N3/8/N7/3K4/8/8", // Nb6#
    "6nk/6pq/7N/8/8/2N5/8/3K4", // Nf7#
    "3k1N2/2pnp3/3N4/8/8/5K2/8/8", // Ne6#
  ] },
  { id: "bishop", piece: "b", name: "Lähetti", desc: "Lähetti kulkee vinosti", fens: [
    "k1K5/pp6/8/8/8/5B2/8/8", // Bxb7#
    "4bk1K/5pp1/8/8/8/8/8/6B1", // Bc5#
    "kb6/p7/8/B7/8/8/4B3/2K5", // Bf3#
    "7k/5Kbn/8/4B1N1/8/8/8/8", // Bxg7#
    "6nk/6b1/6K1/B3B3/8/8/8/8", // Bxg7#
    "5Bbk/6np/7K/7R/8/8/8/8", // Bxg7#
    "5kn1/3Q4/8/8/8/2BK4/8/8", // Bg7#
  ] },
  { id: "pawn", piece: "p", name: "Sotilas", desc: "Sotilas muuttuu kuningattareksi", fens: [
    "3k4/P2p4/3P4/8/2K5/8/8/8", // a8=Q#
    "k7/p1PR4/8/8/2K5/8/8/8", // c8=Q#
    "1k6/pp1P4/3P4/8/8/8/5K2/8", // d8=Q#
    "8/2N4P/6pk/6rp/8/8/K7/8", // h8=Q#
    "8/4QP1k/6p1/8/8/7K/8/8", // f8=Q#
    "Rnk5/Pn1p4/8/8/8/8/8/4K3", // axb8=Q#
    "krQ5/pp6/2P5/8/5K2/8/8/8", // cxb7#
    "6k1/4Pp2/7Q/8/8/2K5/8/8", // e8=Q#
  ] },
  { id: "master", piece: "k", name: "Mestari", desc: "Monta nappulaa laudalla", fens: [
    "knB5/b3pp2/N7/8/8/8/8/K7", // Nc7#
    "1q1k4/R7/6p1/8/8/Q7/8/2K5", // Qf8#
    "1k1N4/5Q2/8/qnpN4/8/8/8/7K", // Qb7#
    "8/k3b3/1RqQ4/7p/8/8/7K/5N2", // Qb8#
    "q7/4r1B1/k7/2Q5/3B4/8/3K4/8", // Qb6#
    "3r1k1q/8/8/p3Np1Q/8/8/6K1/R7", // Qf7#
    "5r2/7p/1pp4k/4Q3/8/2N4N/3K4/8", // Qg5#
  ] },
];
