# Game-like menus

How to make menus, buttons and result panels look like a game's rather than a
web form's, with only what the engine's layout (EVG) really paints. Everything
here is checked with `rg shot` (GL as on the phone, web and Quest).

![Three styles](screenshots/valikkomallit.png)

The example game [`docs/menus/valikkomallit`](menus/valikkomallit) has all
three styles above. Copy pieces from it:

```sh
rg check docs/menus valikkomallit
rg shot docs/menus valikkomallit --size 1100x560 --at 0.5 --out /tmp/m.png
rg shot docs/menus valikkomallit --at 0.5 --set Q='{"style":1}' --out /tmp/wood.png   # one style, phone size
```

## What EVG paints (and what it does not)

| Works | CSS |
|---|---|
| Two-stop gradient | `gradient-from: #a6e86a; gradient-to: #34a82a;` (`gradient-dir: 1` = left → right; default top → bottom) |
| Border | `border-width: 3px; border-color: #ffffff;` |
| Shadow / glow | `shadow-color`, `shadow-radius`, `shadow-offset-x`, `shadow-offset-y` |
| Solid "lip" under a button | `shadow-radius: 0px; shadow-offset-y: 6px; shadow-color: <darker>` |
| Rounded box | `border-radius` |
| Press feedback | inline `transform: "scale(0.92)"` |
| Absolute child | `position: absolute` with `left`/`top`/`width` in px or `%`, relative to the parent's content box |
| Picture background | `background-image: img/wood.png` (clipped to the rounded box) |

| Does not work | Do this instead |
|---|---|
| `box-shadow`, `text-shadow`, `border-bottom: …` | `shadow-*` properties; text shadow = a second, darker copy of the text (below) |
| `linear-gradient(...)` in `background` | `gradient-from` / `gradient-to` |
| Descendant selectors (`.panel .title`) | one class per element, or size and colours inline in `style={{ }}` |
| Negative `top`/`margin` to push a ribbon over a panel's edge | a wrapper; the panel gets `margin-top`, the ribbon is absolute at `top: 0` (below). A parent's padding moves its absolute children too |
| `font-weight: 900` on every host | `font-weight: bold` |

Later siblings paint over earlier ones: put the ribbon, badges and ✕ after the
panel in the tree.

## The pieces

**Button: gradient + white rim + lip + gloss + text shadow.** This one change
does most of the work:

```tsx
const T = (s: string, size = 24, fg = "#ffffff", sh = "rgba(0,25,40,0.7)") => <div className="tx">
  <div className="tsh" style={{ fontSize: size, color: sh, top: Math.max(2, Math.round(size / 10)) }}>{s}</div>
  <div className="tfg" style={{ fontSize: size, color: fg }}>{s}</div></div>;
const Btn = (id: string, cls: string, label: string, act: () => void, size = 22) =>
  <div className={"gb " + cls} id={id} onClick={act}><div className="gloss" />{T(label, size)}</div>;
```

```css
.tx { align-items: center; }
.tsh { position: absolute; left: 0px; top: 3px; width: 100%; text-align: center; font-weight: bold; }
.tfg { text-align: center; font-weight: bold; }
.gb { width: 230px; height: 58px; margin-top: 14px; border-radius: 22px; border-width: 3px; border-color: #ffffff;
  align-items: center; justify-content: center; shadow-radius: 0px; shadow-offset-y: 6px; }
.gloss { position: absolute; left: 6%; top: 4px; width: 88%; height: 36%; border-radius: 12px; background-color: rgba(255,255,255,0.32); }
.green  { gradient-from: #3ea82a; gradient-to: #146b14; shadow-color: #0b450b; }
.orange { gradient-from: #ffad3a; gradient-to: #e0680a; shadow-color: #8e4006; }
.blue   { gradient-from: #52b4f5; gradient-to: #1a64c8; shadow-color: #123f82; }
.red    { gradient-from: #ff7a66; gradient-to: #c8301f; shadow-color: #7a1a10; }
```

Colour rule: gradient from a light tint to the base colour, lip = the base
colour about 40 % darker. Green = go/play, blue = menu/settings, orange =
level/choice, red = back/close/no. One big main button (Play), the rest smaller.

**Panel with a ribbon title and a round ✕:**

```tsx
<div className="pwrap" style={{ width: 300 }}>
  <div className="panel cream" style={{ width: 300 }}>{buttons}</div>
  <div className="ribbon" style={{ left: 50 }}>{T("Asetukset", 24)}</div>
  <div className="xbtn" style={{ left: 254 }}>{T("✕", 22)}</div>
</div>
```

```css
.pwrap { align-items: center; }
.panel { margin-top: 26px; padding: 44px 20px 24px 20px; border-radius: 30px; border-width: 6px; align-items: center;
  shadow-color: rgba(0,0,0,0.45); shadow-radius: 12px; shadow-offset-y: 8px; }
.panel.cream { gradient-from: #fff8e4; gradient-to: #f2deb0; border-color: #2a8fd8; }
.ribbon { position: absolute; top: 0px; width: 200px; height: 54px; border-radius: 20px; border-width: 4px; border-color: #ffffff;
  gradient-from: #8fd3ff; gradient-to: #2a8fd8; shadow-color: #1a4f9a; shadow-radius: 0px; shadow-offset-y: 5px;
  align-items: center; justify-content: center; }
```

**Inset box** for numbers and results inside a panel: a slightly darker shade
of the panel with a thin border (`background-color: #ecd59f; border-width: 2px; border-color: #d4b06a;`).
Labels in the panel's dark brown, values in the frame's blue. Put each row's emoji in its own fixed-width box (30 px): emoji draw at different widths, and an emoji glued to the label makes the labels zigzag.

**Toggle, progress bar, stars**: see the example game (`.toggle`, `.bar`, `★ ★ ☆` with `T`).

## The three styles

1. **Glossy cartoon** (cream card, blue frame, candy buttons): most games, kids' learning games.
2. **Wood and gold** (brown gradient planks, gold frame and buttons, dark brown text on gold): adventure, pirates, jungle, board games.
3. **Space glass** (deep blue panel, cyan rim, cyan glow with `shadow-offset-y: 0`, violet buttons): space and sci-fi.

Pick one per game and use it on every screen: start menu, pause, results.

## Rules for a good menu

- The game's world stays visible: draw the menu over the 3D scene or the board,
  not on a blank page. Put the title on top and the panel at the bottom where
  thumbs reach it.
- The title is a plaque (gradient, white rim, lip) with big bold text, not bare text.
- Contrast: white text needs a dark enough button (green ends at `#146b14`, blue at `#1a64c8`)
  and a strong text shadow (`rgba(0,25,40,0.7)`), 2–3 px down. Big score numbers get no offset
  shadow (it looks smeared): one solid dark colour on a light panel, gold on a dark one.
- Big touch targets: at least 56 px high; the main button 64–70 px.
- Every tap shows: scale the pressed element to ~0.92 for 0.18 s.
- Results panel: big score with a gold text shadow, an inset with the numbers,
  a ⭐ line for a new record, then the green "Again" and a smaller blue "Menu".
- Keep the engine's ✕ (top right) free, or put small round buttons (music)
  as badges on the panel's corner.
- Check portrait 360 × 640 and landscape 800 × 480 with `rg shot --size`.

## Example: Delfiiniloikka

![Delfiiniloikka](screenshots/delfiiniloikka-valikot.png)

Sliqtly Games `g37dc90206725` (not in this repository): the menu and results
panel use the glossy cartoon style with a pink plaque title.

## Games in Sliqtly Games

A Sliqtly game can be checked here with the real GL too: its play link serves
the pack at `https://sliqtly.com/games/p/<token>/game.rgpk`. Unpack it (format:
`RGPK1`, file count, then name / size / bytes for each file) into a folder and
run `rg shot <folder> <game id>`.
