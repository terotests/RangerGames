// Three game-like menu styles drawn only with what EVG paints (see docs/menus.md):
// two-stop gradients, borders, blur-free shadows as a "lip", a gloss strip and
// a text shadow made of a second, darker copy of the text.

// Text with a drop shadow. EVG has no text-shadow and matches no descendant
// selectors, so size and colours go inline.
const T = (s: string, size = 24, fg = "#ffffff", sh = "rgba(0,40,70,0.45)") => <div className="tx">
  <div className="tsh" style={{ fontSize: size, color: sh, top: Math.max(2, Math.round(size / 10)) }}>{s}</div>
  <div className="tfg" style={{ fontSize: size, color: fg }}>{s}</div></div>;

// A pressable button: gradient + white rim + lip (shadow-offset-y, radius 0) + gloss strip.
let pressed = "", pressT = 0;
const Btn = (id: string, cls: string, label: string, size = 22, fg = "#ffffff", sh = "rgba(0,40,70,0.45)") =>
  <div className={"gb " + cls} id={id} style={pressed === id ? { transform: "scale(0.92)" } : {}}
       onClick={() => { pressed = id; pressT = 0.18; rg.sound("click"); }}>
    <div className="gloss" />{T(label, size, fg, sh)}</div>;

// Ribbon over the panel's top edge: a wrapper with padding-top, the ribbon drawn after the panel.
const Panel = (cls: string, title: string, kids: any, w = 300) =>
  <div className="pwrap" style={{ width: w }}>
    <div className={"panel " + cls} style={{ width: w }}>{kids}</div>
    <div className={"ribbon " + cls} style={{ left: (w - 200) / 2 }}><div className="rgloss" />{T(title, 24)}</div>
    <div className={"xbtn " + cls} style={{ left: w - 46 }}><div className="xgloss" />{T("✕", 22)}</div>
  </div>;

const Q = rg.load("Q", { style: -1 });
function tick(dt: number) { pressT -= dt; if (pressT <= 0) pressed = ""; }

function Glossy() {
  return Panel("cream", "Asetukset", [
    <div className="row"><div className="lab">🎵 Musiikki</div><div className="toggle on"><div className="knob" /></div></div>,
    <div className="row"><div className="lab">🔊 Äänet</div><div className="toggle"><div className="knob" /></div></div>,
    Btn("g1", "green", "▶ Pelaa", 26),
    Btn("g2", "orange", "Taso 2"),
    Btn("g3", "blue", "Valikko"),
  ]);
}
function Wood() {
  return Panel("wood", "Tauko", [
    <div className="plank" style={{ top: 70 }} />, <div className="plank" style={{ top: 140 }} />, <div className="plank" style={{ top: 210 }} />,
    Btn("w1", "gold", "JATKA", 24, "#5a2e00", "rgba(255,240,180,0.7)"),
    Btn("w2", "gold", "ALUSTA", 24, "#5a2e00", "rgba(255,240,180,0.7)"),
    Btn("w3", "gold", "LOPETA", 24, "#5a2e00", "rgba(255,240,180,0.7)"),
    <div className="stars">{T("★ ★ ☆", 34, "#ffd23f", "#8a5a00")}</div>,
  ]);
}
function Space() {
  return Panel("glass", "Valikko", [
    <div className="bar"><div className="barfill" style={{ width: 150 }} /></div>,
    Btn("s1", "violet", "Pelaa", 24),
    Btn("s2", "violet", "Kauppa", 24),
    Btn("s3", "violet", "Asetukset", 24),
    <div className="yesno">{Btn("s4", "okgreen small", "✓", 30)}{Btn("s5", "nored small", "✕", 30)}</div>,
  ]);
}
function view() {
  const all = [Glossy(), Wood(), Space()];
  const one = Q.style >= 0 ? [all[Q.style]] : all;
  return <div className={Q.style === 2 ? "screen night" : "screen"}>
    {Q.style < 0 ? <div className="dots">{[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) =>
      <div className="dot" style={{ left: (i * 97) % width, top: (i * 61) % 120 }} />)}</div> : null}
    <div className="rowall">{one}</div>
  </div>;
}
