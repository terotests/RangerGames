// landscape.ts: realistic landscapes from the engine's existing parts, in the
// order an artist builds one (the skill .claude/skills/landscape/SKILL.md):
//
//   1 terrain   a height function → one smooth mesh (shape "mesh", smooth)
//   2 rows      a field laid over it: row phase (u) and path distance (v) as
//               the mesh's uvs, masks (forest, crop, bare) as its colours
//   3 hedges    the landscape shader (shaders/land.glsl) turns the row phase
//               into a relief per pixel: bumped normal + shade in the grooves
//   4 leaves    the same shader gives the surface its material (leaves, soil,
//               grass, forest floor) with noise at two scales
//   5 forest    shape "tree" with many places where the forest mask is high
//   6 shelter   a landmark from boxes, cylinders and roofs at the path's end
//   7 relight   one low sun + sky fill + shadows + ACES tonemap
//   8 fog       height fog (exp2 + falloff) and a low cloud layer as mist
//   9 sunlight  cloud shadows (patches of sun), bloom and light shafts
//
// Nothing here is game-specific: copy this file (and shaders/land.glsl) into
// a game and call buildLandscape() with your own height function and masks.
// Everything is deterministic (own hash noise, no Math.random).

export type Vec3 = [number, number, number];

// ---- noise -----------------------------------------------------------------

function hash(ix: number, iz: number, seed: number): number {
  let h = (ix * 374761393 + iz * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h & 0xffffff) / 0xffffff;
}

/** Value noise 0..1, smooth. */
export function noise2(x: number, z: number, seed: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, seed), b = hash(ix + 1, iz, seed);
  const c = hash(ix, iz + 1, seed), d = hash(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/** Fractal noise -1..1 (octaves of noise2, each half as strong). */
export function fbm(x: number, z: number, seed: number, octaves: number): number {
  let s = 0, a = 1, f = 1, n = 0;
  for (let i = 0; i < octaves; i++) {
    s += (noise2(x * f, z * f, seed + i * 17) * 2 - 1) * a;
    n += a; a *= 0.5; f *= 2.03;
  }
  return s / n;
}

/** Ridged noise 0..1: sharp crests (mountain ridges). */
export function ridged(x: number, z: number, seed: number, octaves: number): number {
  let s = 0, a = 1, f = 1, n = 0;
  for (let i = 0; i < octaves; i++) {
    const v = 1 - Math.abs(noise2(x * f, z * f, seed + i * 31) * 2 - 1);
    s += v * v * a; n += a; a *= 0.5; f *= 2.1;
  }
  return s / n;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ---- 1 terrain ---------------------------------------------------------------

export type Terrain = {
  x0: number; z0: number; size: number; n: number; cell: number;
  h: number[];                       // (n+1)*(n+1) heights, row by row from z0
  at: (x: number, z: number) => number;        // height, bilinear
  slope: (x: number, z: number) => number;     // |gradient|
};

/** Samples `height(x, z)` on an (n+1)² grid over a square `size` wide from (x0, z0). */
export function makeTerrain(x0: number, z0: number, size: number, n: number,
    height: (x: number, z: number) => number): Terrain {
  const cell = size / n, h: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) h.push(height(x0 + i * cell, z0 + j * cell));
  const at = (x: number, z: number) => {
    const fx = Math.max(0, Math.min(n - 1e-6, (x - x0) / cell)), fz = Math.max(0, Math.min(n - 1e-6, (z - z0) / cell));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, w = n + 1;
    const a = h[j * w + i], b = h[j * w + i + 1], c = h[(j + 1) * w + i], d = h[(j + 1) * w + i + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const slope = (x: number, z: number) => {
    const e = cell;
    const gx = (at(x + e, z) - at(x - e, z)) / (2 * e), gz = (at(x, z + e) - at(x, z - e)) / (2 * e);
    return Math.sqrt(gx * gx + gz * gz);
  };
  return { x0, z0, size, n, cell, h, at, slope };
}

/** A box blur of the heights, `r` cells, `passes` times (for the row field). */
export function blurred(t: Terrain, r: number, passes: number): number[] {
  const w = t.n + 1;
  let a = t.h.slice();
  for (let p = 0; p < passes; p++) {
    const b: number[] = new Array(a.length);
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {   // along x
      let s = 0, c = 0;
      for (let k = -r; k <= r; k++) { const ii = i + k; if (ii >= 0 && ii < w) { s += a[j * w + ii]; c++; } }
      b[j * w + i] = s / c;
    }
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {   // along z
      let s = 0, c = 0;
      for (let k = -r; k <= r; k++) { const jj = j + k; if (jj >= 0 && jj < w) { s += b[jj * w + i]; c++; } }
      a[j * w + i] = s / c;
    }
  }
  return a;
}

// ---- 2 rows and paths ----------------------------------------------------------

/** A path as a polyline over the ground: points [x, z], smoothed (Chaikin). */
export function smoothPath(pts: number[][], rounds: number): number[][] {
  let p = pts;
  for (let r = 0; r < rounds; r++) {
    const q: number[][] = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      q.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}

/** Metres to the path, signed by the side (left −, right +): a signed distance
 *  interpolates exactly across a coarse grid, so a path narrower than a cell
 *  still shows whole in the shader (abs(v) < half width). */
export function sideOfPath(path: number[][], x: number, z: number): number {
  let best = 1e9, side = 1;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = dx * dx + dz * dz;
    let t = l > 0 ? ((x - a[0]) * dx + (z - a[1]) * dz) / l : 0;
    t = Math.max(0, Math.min(1, t));
    const ex = x - (a[0] + dx * t), ez = z - (a[1] + dz * t);
    const d = ex * ex + ez * ez;
    // past the path's ends the side is always +: no false zero line out of its ends
    if (d < best) { best = d; side = t <= 0 || t >= 1 ? 1 : dx * ez - dz * ex >= 0 ? 1 : -1; }
  }
  return Math.sqrt(best) * side;
}

export function distToPath(path: number[][], x: number, z: number): number {
  let best = 1e9;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = dx * dx + dz * dz;
    let t = l > 0 ? ((x - a[0]) * dx + (z - a[1]) * dz) / l : 0;
    t = Math.max(0, Math.min(1, t));
    const ex = a[0] + dx * t - x, ez = a[1] + dz * t - z;
    const d = ex * ex + ez * ez;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// ---- the ground mesh -------------------------------------------------------------

export type Masks = (x: number, z: number, y: number, slope: number) => Vec3;   // [forest, crop, bare] 0..1

/**
 * The terrain as one smooth mesh for rg.three("add", { shape: "mesh", ... }).
 * uvs: u = row phase (rows run along the contours of the smoothed ground,
 * one row a unit of u), v = metres to the path, signed by side (sideOfPath).
 * colours (a triangle, averaged at its corners by `smooth`): the masks as
 * r = forest floor, g = crop rows, b = bare ground.
 */
export function groundMesh(t: Terrain, o: { rowRise: number; blur?: number; path?: number[][]; masks: Masks }) {
  const w = t.n + 1, verts: number[] = [], uvs: number[] = [], tris: number[] = [], colors: number[] = [];
  const hs = blurred(t, o.blur || 3, 2);
  const m: Vec3[] = [];
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const x = t.x0 + i * t.cell, z = t.z0 + j * t.cell, y = t.h[j * w + i];
    verts.push(x, y, z);
    const d = o.path ? sideOfPath(o.path, x, z) : 99;
    uvs.push(hs[j * w + i] / o.rowRise, Math.max(-99, Math.min(d, 99)));
    m.push(o.masks(x, z, y, t.slope(x, z)));
  }
  const c8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let j = 0; j < t.n; j++) for (let i = 0; i < t.n; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    tris.push(a, c, b, b, c, d);                     // counter-clockwise from above (+y)
    const k1 = [a, c, b], k2 = [b, c, d];
    for (const k of [k1, k2]) {
      const r = (m[k[0]][0] + m[k[1]][0] + m[k[2]][0]) / 3;
      const g = (m[k[0]][1] + m[k[1]][1] + m[k[2]][1]) / 3;
      const bb = (m[k[0]][2] + m[k[1]][2] + m[k[2]][2]) / 3;
      colors.push(c8(r) * 65536 + c8(g) * 256 + c8(bb));
    }
  }
  return { verts, tris, uvs, colors };
}

/**
 * 5 forest, far part: a canopy shell over the ground where `forest(x, z)` is
 * over 0.05: the ground raised by `top(x, z, f)` (the crowns' height, lumpy).
 * Drawn with the same shader and its `canopy` uniform set; real trees go
 * only along its edges (scatter), so a mountain of forest costs one mesh.
 */
export function canopyMesh(t: Terrain, forest: (x: number, z: number) => number,
    top: (x: number, z: number, f: number) => number) {
  const w = t.n + 1, verts: number[] = [], tris: number[] = [], fs: number[] = [];
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const x = t.x0 + i * t.cell, z = t.z0 + j * t.cell, f = forest(x, z);
    fs.push(f);
    verts.push(x, t.h[j * w + i] + top(x, z, f), z);
  }
  for (let j = 0; j < t.n; j++) for (let i = 0; i < t.n; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    if (fs[a] + fs[b] + fs[c] + fs[d] >= 0.2) tris.push(a, c, b, b, c, d);
  }
  return { verts, tris };
}

// ---- 5 forest -------------------------------------------------------------------

/**
 * Tree places on a jittered grid where `want(x, z)` (0..1) is high:
 * returns [[x, y, z, turn, scale, tint], ...] per kind, round-robin by noise.
 */
export function scatter(t: Terrain, o: { spacing: number; want: (x: number, z: number) => number;
    kinds: number; seed: number; scale: [number, number]; tints?: string[]; max?: number }): number[][][] {
  const out: any[][][] = [];
  for (let k = 0; k < o.kinds; k++) out.push([]);
  let count = 0;
  const s = o.spacing;
  for (let z = t.z0 + s / 2; z < t.z0 + t.size; z += s) for (let x = t.x0 + s / 2; x < t.x0 + t.size; x += s) {
    const jx = x + (hash(Math.round(x), Math.round(z), o.seed) - 0.5) * s * 0.9;
    const jz = z + (hash(Math.round(z), Math.round(x), o.seed + 1) - 0.5) * s * 0.9;
    const w = o.want(jx, jz);
    if (w <= 0 || hash(Math.round(jx * 3), Math.round(jz * 3), o.seed + 2) > w) continue;
    const k = Math.floor(noise2(jx * 0.02, jz * 0.02, o.seed + 3) * o.kinds * 0.999 + hash(Math.round(jx), 7, o.seed) * 0.6) % o.kinds;
    const sc = o.scale[0] + (o.scale[1] - o.scale[0]) * hash(Math.round(jx * 5), Math.round(jz * 5), o.seed + 4);
    const p: any[] = [jx, t.at(jx, jz) - 0.3, jz, hash(Math.round(jz * 7), 3, o.seed) * 6.28, sc];
    if (o.tints) p.push(o.tints[Math.floor(hash(Math.round(jx * 11), Math.round(jz * 11), o.seed + 5) * o.tints.length) % o.tints.length]);
    out[k].push(p);
    if (o.max && ++count >= o.max) return out;
  }
  return out;
}

// ---- 6 shelter ------------------------------------------------------------------

/** A small round pavilion (posts, a conical roof): a landmark on the path. */
export function addShelter(id: string, x: number, y: number, z: number, s: number) {
  const posts = 6, r = 1.6 * s;
  rg.three("add", { id: id + "_floor", shape: "cylinder", size: [r * 2.3, 0.35 * s, r * 2.3], detail: 20, color: "#9a8f7e", x, y: y + 0.1, z });
  for (let i = 0; i < posts; i++) {
    const a = (i / posts) * Math.PI * 2;
    rg.three("add", { id: id + "_post" + i, shape: "cylinder", size: [0.16 * s, 2.3 * s, 0.16 * s], detail: 8, color: "#4a3626",
      x: x + Math.cos(a) * r, y: y + 1.35 * s, z: z + Math.sin(a) * r });
  }
  rg.three("add", { id: id + "_roof", shape: "cone", size: [r * 2.7, 1.9 * s, r * 2.7], detail: 24, color: "#d9d2c4", x, y: y + 3.35 * s, z });
  rg.three("add", { id: id + "_cap", shape: "sphere", size: [0.35 * s], color: "#5a4a3a", x, y: y + 4.35 * s, z });
}
