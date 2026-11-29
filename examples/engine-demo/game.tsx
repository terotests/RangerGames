// Moottoridemo: the RangerGames 3D engine features on WebGL.
// Shadows (scene shadows), normal maps (normalMap / normalScale), GPU particles
// (shape "particles", field and stream) and instancing (many copies of one mesh).
// Only objects drawn on the GPU cast shadows: on a flat screen "smooth" objects are lit per pixel
// on the CPU, so the pillars, ring and ball here are faceted.
let t = 0, yaw = 0.6, pitch = 0.42, dist = 13, spin = true;
let shadows = true, bumps = true, parts = true;
let drag: any = null, frames = 0, fpsT = 0, fps = 0;
const CRATES = 96;

function quad(s: number, rep: number) {
  return { verts: [-s,0,s, s,0,s, s,0,-s, -s,0,-s], tris: [0,1,2, 0,2,3], uvs: [0,rep, rep,rep, rep,0, 0,0] };
}
// a cube of 24 corners so every face has its own uvs (normal maps need them)
function cube(h: number) {
  const f = [[0,0,1],[0,0,-1],[1,0,0],[-1,0,0],[0,1,0],[0,-1,0]];
  const verts: number[] = [], tris: number[] = [], uvs: number[] = [];
  for (const n of f) {
    const u = n[1] !== 0 ? [1,0,0] : [-n[2],0,n[0]];
    const v = [n[1]*u[2]-n[2]*u[1], n[2]*u[0]-n[0]*u[2], n[0]*u[1]-n[1]*u[0]];
    const b = verts.length / 3;
    for (const [a, c] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
      for (let k = 0; k < 3; k++) verts.push(h * (n[k] + a * u[k] + c * v[k]));
      uvs.push((a + 1) / 2, (1 - c) / 2);
    }
    tris.push(b, b+1, b+2, b, b+2, b+3);
  }
  return { verts, tris, uvs };
}

function nm(file: string) { return bumps ? file : ""; }

function build() {
  rg.three("clear");
  rg.three("scene", { background: ["#7fb6e6", "#dcecf7"], fog: [18, 40], fogColor: "#dcecf7",
    shadows: shadows ? { size: 18, res: 1024 } : false });
  rg.three("light", { id: "sun", type: "directional", x: -4, y: 7, z: 2.5, intensity: 0.85 });
  rg.three("light", { id: "ambient", type: "ambient", intensity: 0.35 });
  rg.three("light", { id: "lamp", type: "point", x: 3, y: 0.6, z: 0, intensity: 1.4, range: 4, color: "#ffa040" });
  rg.three("add", Object.assign({ id: "floor", shape: "mesh", color: "#ffffff", texture: "img/tiles.png",
    normalMap: nm("img/tiles_n.png"), normalScale: 1.2 }, quad(9, 6)));
  // pillars and an arch that throw shadows
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * Math.PI * 2;
    rg.three("add", { id: "p" + k, shape: "cylinder", size: [0.35, 0.4, 3], color: "#e8e0d0",
      x: 5 * Math.cos(a), y: 1.5, z: 5 * Math.sin(a) });
  }
  rg.three("add", { id: "ring", shape: "torus", size: [1.3, 0.25], color: "#e04a3a", shiny: 0.6, x: 0, y: 2.2, z: 0 });
  rg.three("add", { id: "ball", shape: "sphere", size: [0.6], color: "#3a7be0", shiny: 0.8, x: -2, y: 1, z: 2 });
  rg.three("add", Object.assign({ id: "block", color: "#a0a8b0", shape: "mesh", x: 2.5, y: 0.8, z: -2.5, ry: 0.4,
    normalMap: nm("img/rivets_n.png"), normalScale: 1.5 }, cube(0.8)));
  // instancing: many copies of the same riveted cube share one draw
  const c = cube(0.18);
  for (let i = 0; i < CRATES; i++) {
    const a = i / CRATES * Math.PI * 2, r = 7.2 + 0.5 * Math.sin(i * 1.7);
    rg.three("add", Object.assign({ id: "c" + i, shape: "mesh", color: i % 3 ? "#c89048" : "#6a9e58",
      x: r * Math.cos(a), y: 0.18, z: r * Math.sin(a), ry: i, normalMap: nm("img/rivets_n.png") }, c));
  }
  // GPU particles: drifting dust over the whole yard and a fountain from the ring
  rg.three("add", { id: "dust", shape: "particles", count: 4000, box: [18, 6, 18], v: [0.15, -0.12, 0.05],
    size: [0.02, 0.05], color: "#ffffff", alpha: 0.7, sway: 0.15, swayHz: 0.25, x: 0, y: 3, z: 0, visible: parts });
  rg.three("add", { id: "jet", shape: "particles", mode: "stream", count: 1200, dir: [0, 1, 0], spread: 0.22,
    speed: [3, 4.2], g: [0, -4, 0], life: [1.4, 1.9], size: [0.06, 0.02], color: "#bfe8ff", colorEnd: "#3080ff",
    blend: "add", x: 0, y: 0.1, z: 0, visible: parts });
  rg.three("add", { id: "sparks", shape: "particles", mode: "stream", count: 500, dir: [0, 1, 0], spread: 0.6,
    speed: [1, 2], g: [0, -2, 0], life: [0.6, 1.0], size: [0.05, 0.01], color: "#ffe080", colorEnd: "#ff3000",
    blend: "add", x: 3, y: 0.6, z: 0, visible: parts });
  camera();
}

function camera() {
  const cy = 0.8;
  rg.three("camera", { x: dist * Math.cos(pitch) * Math.sin(yaw), y: cy + dist * Math.sin(pitch),
    z: dist * Math.cos(pitch) * Math.cos(yaw), lookAt: [0, cy, 0], fov: 55 });
}

function init() { build(); }

function tick(dt: number, input: any) {
  t += dt; frames++; fpsT += dt;
  if (fpsT >= 1) { fps = Math.round(frames / fpsT); frames = 0; fpsT = 0; }
  const p = input.pointer;
  if (p && p.down && p.y < height - 70) {
    if (drag) { yaw -= (p.x - drag.x) * 0.008; pitch = rg.clamp(pitch + (p.y - drag.y) * 0.006, 0.08, 1.3); }
    drag = { x: p.x, y: p.y };
  } else drag = null;
  if (spin && !drag) yaw += dt * 0.12;
  camera();
  rg.three("set", { id: "ball", y: 1 + 0.8 * Math.abs(Math.sin(t * 1.6)) });
  rg.three("set", { id: "ring", ry: t * 0.5, rx: 0.3 * Math.sin(t * 0.7) });
  const la = t * 0.6, lx = 3 * Math.cos(la), lz = 3 * Math.sin(la);
  rg.three("light", { id: "lamp", type: "point", x: lx, y: 0.6, z: lz, intensity: 1.4, range: 4, color: "#ffa040" });
  rg.three("set", { id: "sparks", x: lx, z: lz });
}

function toggle(name: string) {
  if (name === "shadows") { shadows = !shadows; rg.three("scene", { shadows: shadows ? { size: 18, res: 1024 } : false }); }
  if (name === "bumps") {
    bumps = !bumps;
    rg.three("set", { id: "floor", normalMap: nm("img/tiles_n.png") });
    rg.three("set", { id: "block", normalMap: nm("img/rivets_n.png") });
    for (let i = 0; i < CRATES; i++) rg.three("set", { id: "c" + i, normalMap: nm("img/rivets_n.png") });
  }
  if (name === "parts") { parts = !parts; for (const id of ["dust", "jet", "sparks"]) rg.three("set", { id, visible: parts }); }
  if (name === "spin") spin = !spin;
  rg.sound("click");
}

function btn(name: string, label: string, on: boolean) {
  return <div className={on ? "btn on" : "btn"} onClick={() => toggle(name)}><div className="t">{label}</div></div>;
}

function view() {
  return (
    <div className="screen">
      <div className="info">
        <div className="l">{"Moottoridemo  " + fps + " FPS"}</div>
        <div className="l">Varjot, kohokartat, GPU-hiukkaset, instanssit</div>
        <div className="l">Vedä: käännä kameraa</div>
      </div>
      <div className="bar">
        {btn("shadows", "Varjot", shadows)}
        {btn("bumps", "Kohokartat", bumps)}
        {btn("parts", "Hiukkaset", parts)}
        {btn("spin", "Pyöritys", spin)}
      </div>
    </div>
  );
}
