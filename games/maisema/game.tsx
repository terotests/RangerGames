// Maisema: a realistic landscape (tea rows on a hill, a path to a shelter,
// forested mountains, mist, a low sun) built in nine steps with the engine's
// existing parts. Tap to go to the next step; the step can also be set with
// `rg shot games maisema --set step=4`. The recipe is the skill
// .claude/skills/landscape/SKILL.md; the reusable parts are lib/landscape.ts
// and shaders/land.glsl.
import { makeTerrain, groundMesh, canopyMesh, scatter, addShelter, smoothPath, fbm, ridged, noise2, smoothstep, distToPath } from "lib/landscape";

const STEPS = ["Maasto", "Rivit", "Pensasrivit", "Lehdet", "Metsä", "Maja", "Valo", "Sumu", "Auringonvalo"];
const STEPS_EN = ["Terrain", "Rows", "Hedges", "Leaves", "Forest", "Shelter", "Relight", "Fog", "Sunlight"];
let step = Number(rg.load("step", 9));
const still = !!rg.load("still", false);
const DRIFT = rg.load("drift", [-150, 60]);   // where the gaps in the cloud are (metres)

// ---- the land (metres; x east, z towards the camera, y up) -------------------

// the plan of the path, from the bottom of the slope to the shelter
const PATH = smoothPath([[-34, 230], [-22, 160], [-2, 118], [-14, 76], [6, 36], [22, -6], [14, -44]], 3);
const SHELTER = [14, -44];

// forest: the mountains behind and a few copses in the folds of the tea hill
function backForestAt(x: number, z: number): number {
  return smoothstep(-128, -165, z + fbm(x * 0.01, 0, 41, 3) * 30);
}
function forestAt(x: number, z: number): number {
  const back = backForestAt(x, z);
  const copse = smoothstep(0.66, 0.74, noise2(x * 0.018, z * 0.018, 77) + fbm(x * 0.05, z * 0.05, 78, 2) * 0.15) * smoothstep(-40, 40, -Math.abs(x) + 200);
  const nearPath = 1 - smoothstep(6, 14, distToPath(PATH, x, z));
  return Math.max(back, copse * (1 - nearPath));
}

// the ground under everything (no canopy)
function groundAt(x: number, z: number): number {
  const rise = smoothstep(240, -180, z) * 62;                        // the land climbs away
  const spurs = fbm(x * 0.009 + 3, z * 0.007, 1, 4) * 22;            // spurs and folds of the hill
  const sway = Math.sin(x * 0.018 + z * 0.006) * 6;
  const mtn = smoothstep(-150, -330, z) * (30 + (fbm(x * 0.006, z * 0.007, 5, 4) * 0.5 + 0.5) * 120 + ridged(x * 0.004, z * 0.005, 6, 2) * 40);
  const bumps = fbm(x * 0.04, z * 0.04, 9, 3) * 1.6;
  return rise + spurs + sway + mtn + bumps;
}

// the canopy: forest raises the surface by the trees' height, lumpy crowns
function canopyAt(x: number, z: number, f: number): number {
  if (f <= 0) return 0;
  const lumps = 0.6 + 0.4 * noise2(x * 0.11, z * 0.11, 12) + 0.25 * noise2(x * 0.3, z * 0.3, 13);
  return f * 14 * lumps - 1.5;   // under the ground at its thin edge, so the edge trees hide the seam
}

let built = false;
let canopy: any = null;
let ground: any = null;
let trees: number[][][] = [];

function build() {
  ground = makeTerrain(-340, -440, 680, 200, groundAt);
  const g = groundMesh(ground, {
    rowRise: 0.24, blur: 3, path: PATH,
    masks: (x: number, z: number, y: number, s: number) => {
      const f = forestAt(x, z);
      const crop = smoothstep(0.03, 0.08, s) * smoothstep(-150, -120, z) * (1 - smoothstep(170, 200, z));
      return [f, crop, 0];
    },
  });
  rg.shader("land", { src: "shaders/land.glsl", kind: "mesh" });
  rg.three("add", { id: "land", shape: "mesh", smooth: true, verts: g.verts, tris: g.tris, uvs: g.uvs, colors: g.colors,
    color: "#ffffff", material: { shader: "land", u: { stage: 1, canopy: 0, sun: [0.5, 0.8, 0.3] } } });
  const c = canopyMesh(ground, backForestAt, canopyAt);
  canopy = { id: "canopy", shape: "mesh", smooth: true, verts: c.verts, tris: c.tris, color: "#ffffff",
    material: { shader: "land", u: { stage: 5, canopy: 1, sun: [0.5, 0.8, 0.3] } } };
  // the forest edge: real trees where the canopy meets open ground (the
  // canopy shell stands for the trees behind them)
  trees = scatter(ground, {
    spacing: 7, seed: 5, kinds: 3, scale: [0.8, 1.25], max: 900,
    tints: ["#ffffff", "#e8f0d8", "#f4ffe0", "#d8e4c8"],
    want: (x: number, z: number) => {
      const f = forestAt(x, z);
      if (f < 0.35) return 0;
      const b = backForestAt(x, z);
      if (b < 0.3) return smoothstep(0.35, 0.6, f);                 // a copse on the tea hill: all trees
      const deep = backForestAt(x, z - 30) * backForestAt(x + 25, z) * backForestAt(x - 25, z) * backForestAt(x, z + 30);
      return (1 - deep * 0.97) * smoothstep(0.35, 0.6, f);        // the mountain forest: its edge
    },
  });
  for (const list of trees) for (const p of list) p[1] = groundAt(p[0], p[2]) - 0.4;
  built = true;
}

const KINDS = [
  { preset: "oak_medium", height: 15, leafColor: "#3f6b2a" },
  { preset: "ash_medium", height: 17, leafColor: "#4a7530" },
  { preset: "aspen_medium", height: 14, leafColor: "#5a7f2c" },
];

// ---- the steps ---------------------------------------------------------------

function show(s: number) {
  step = Math.max(1, Math.min(9, s));
  // every uniform on every object: a uniform an object leaves out keeps the last object's value
  rg.three("set", { id: "land", material: { shader: "land", u: { stage: step, canopy: 0, sun: sunDir(), clouds: step >= 9 ? 0.85 : 0, drift: DRIFT } } });
  if (step >= 5) { canopy.material.u = { stage: step, canopy: 1, sun: sunDir(), clouds: step >= 9 ? 0.85 : 0, drift: DRIFT }; rg.three("add", canopy); } else rg.three("remove", { id: "canopy" });
  for (let k = 0; k < KINDS.length; k++) {
    rg.three(step >= 5 ? "add" : "remove", { id: "trees" + k, shape: "tree", ...KINDS[k], seed: k + 2,
      detail: "medium", places: trees[k] });
  }
  if (step >= 6) addShelter("shelter", SHELTER[0], groundAt(SHELTER[0], SHELTER[1]) - 0.2, SHELTER[1], 2.2);
  else for (const id of ["_floor", "_roof", "_cap", "_post0", "_post1", "_post2", "_post3", "_post4", "_post5"]) rg.three("remove", { id: "shelter" + id });
  light();
}

function sunDir(): number[] {
  // before the relight: a flat studio light from above; after: a low sun from the back right
  const d = step < 7 ? [0.35, 0.9, 0.25] : [0.8, 0.42, -0.35];
  const l = Math.hypot(d[0], d[1], d[2]);
  return [d[0] / l, d[1] / l, d[2] / l];
}

function light() {
  const sd = sunDir();
  const D = 400;
  if (step < 7) {
    rg.three("scene", { background: ["#c9d2d8", "#eef1f2"], fog: false, post: false, shadows: false, wind: 0.15 });
    rg.three("light", { id: "sun", type: "directional", x: sd[0] * D, y: sd[1] * D, z: sd[2] * D, color: "#ffffff", intensity: 0.75 });
    rg.three("light", { id: "ambient", type: "ambient", color: "#ffffff", intensity: 0.55 });
    rg.three("clouds", false);
    return;
  }
  // 7 relight: a low warm sun behind the hill, cool sky fill, shadows, filmic tone
  const sunI = step >= 9 ? 3.0 : 1.5;
  rg.three("light", { id: "sun", type: "directional", x: sd[0] * D, y: sd[1] * D, z: sd[2] * D, color: "#fff0d8", intensity: sunI });
  rg.three("light", { id: "ambient", type: "ambient", color: "#a9bdd6", intensity: step >= 8 ? 0.5 : 0.42 });
  const sc: any = {
    background: step >= 8 ? ["#8fa2b0", "#d6dcdb"] : ["#6f93b8", "#cfdde6"],
    shadows: { size: 420, res: 2048, depth: 700, bias: 0.0015 },
    post: { tonemap: "aces", exposure: step >= 9 ? 1.15 : 1.0 },
    wind: 0.2,
  };
  if (step >= 8) {
    // 8 fog: air that thickens in the valleys (exp2 with height falloff) + mist in the folds
    sc.fog = { type: "exp2", density: step >= 9 ? 0.0026 : 0.0034, height: 60, falloff: 0.018 };
    sc.fogColor = "#b9c4c6";
    rg.three("clouds", {
      origin: [0, 0, 0], radius: 0, base: 125, top: 210, cover: step >= 9 ? 0.6 : 0.5, density: 0.03, scale: 0.06, res: 1,
      spots: step >= 9 ? [[10, 80, 110, -1], [60, -30, 60, -0.7]] : [],
      sun: sd, sunColor: [1.3, 1.22, 1.08], sky: [0.55, 0.62, 0.7], ground: [0.3, 0.36, 0.3],
      haze: [0.7, 0.76, 0.78], hazeDistance: 900, shadow: 0.3, range: 1500, split: 30,
      high: { height: 900, amount: 0 }, drift: [0, 0],
    });
  } else {
    sc.fog = false;
    rg.three("clouds", false);
  }
  if (step >= 9) {
    // 9 sunlight: broken cloud lets patches of sun through (the clouds' shadows), bloom and shafts
    sc.post = { tonemap: "aces", exposure: 1.15, bloom: { intensity: 0.35, threshold: 0.9 }, shafts: { intensity: 0.35, decay: 0.93 }, vignette: 0.25 };
  }
  rg.three("scene", sc);
}

// ---- the camera: a slow drift up the path ------------------------------------

let t = 0;
function camera() {
  const a = still ? 0 : Math.sin(t * 0.05) * 0.5;
  rg.three("camera", { x: 24 + a * 30, y: 100, z: 178, lookAt: [2, 58, -40], fov: 54, near: 0.5 });
}

function setup() {
  rg.three("clear");
  build();
  camera();
  show(step);
}
setup();

function tick(dt: number) {
  t += dt;
  camera();
}

function onPointerDown(x: number, y: number) {
  show(step >= 9 ? 1 : step + 1);
  rg.sound("click");
}

function view() {
  const i = step - 1;
  return (
    <div className="screen">
      <div className="top">
        <div className="title">{step + ". " + rg.t(STEPS[i], STEPS_EN[i], STEPS_EN[i])}</div>
      </div>
      <div className="hint">{rg.t("Napauta: seuraava vaihe", "Tap: next step", "Toca: siguiente paso")}</div>
    </div>
  );
}
