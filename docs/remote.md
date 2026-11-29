# rg.remote: a page on another screen follows the game

A game can have a web page that another device opens while the game runs:
a dive instructor's laptop or tablet watching a diver in a Quest, a parent's
phone following a child's game. The page sees what the game sends and sends
commands back. No cloud service, no accounts: the app itself serves the page.

| host | how the page is reached |
|---|---|
| Android (phone, tablet, Quest) | the app is an HTTP server on the Wi-Fi: `http://<ip>:8790/<code>/` (`android/…/Remote.java`) |
| web | a `blob:` address in the same browser; the tabs talk over a BroadcastChannel (`web/js/remote.js`) |

The four-digit code is made once and kept in the app's settings, so the
address stays the same and can be bookmarked. A device on the same network
that does not know the code gets 404. The server stops when another game
starts.

## The game's side

```tsx
rg.remote.serve();                 // the game's remote/index.html (or { page: "x/y.html", port: 8790 })
function onRemote(ev) {
  if (ev.type === "state") say(ev.url);            // "serving" | "off" | "error"
  if (ev.type === "open") sendTheMap();            // a page came (ev.id)
  if (ev.type === "message") obey(ev.data);        // any JSON the page sent
}
// a few times a second, only when someone watches:
if (rg.remote.clients > 0) rg.remote.send({ depth, x, z });
```

`rg.remote.url`, `state`, `clients` and `code` hold the latest. `send` does
nothing while no page is open. Messages are JSON; keep them small. A page
that falls behind keeps only the newest 64 lines.

The page is read from the virtual directory when `serve` is called, so
dev reload (`scripts/dev.sh`) brings a changed page too (the game starts
again and serves it anew; an open page reloads itself or reconnects).

## The page's side

One self-contained HTML file (inline CSS and JS; Android serves nothing
else). It picks its transport from its own address:

```js
const ID = Math.floor(Math.random() * 1e9);
let sendRaw, onText;              // onText(text): each line the game sent
if (location.protocol === "blob:") {
  // web: the game's tab, same browser
  const ch = new BroadcastChannel("rangergames-remote");
  const hello = () => ch.postMessage({ k: "hello", c: ID });
  ch.onmessage = (e) => { if (e.data.k === "data") onText(e.data.text); if (e.data.k === "again") hello(); };
  setInterval(hello, 2000); hello();
  addEventListener("pagehide", () => ch.postMessage({ k: "bye", c: ID }));
  sendRaw = (text) => ch.postMessage({ k: "send", c: ID, text });
} else {
  // the app's server: Server-Sent Events in, POST out
  let me = 0;
  const es = new EventSource("events");
  es.addEventListener("hello", (e) => { me = +e.data; });
  es.onmessage = (e) => onText(e.data);
  sendRaw = (text) => fetch("send?c=" + me, { method: "POST", body: text });
}
const send = (obj) => sendRaw(JSON.stringify(obj));
```

`EventSource` reconnects by itself when the game restarts or the Wi-Fi
drops for a moment; the game hears `open` again and can resend what a new
page needs (a map, the settings).

## Embedded in the page

A browser build of the game opened in an iframe with `?remote=parent`
talks to the page that holds it, over postMessage: its `rg.remote.serve()`
counts the holding page as the one open page (`open` at once), `send` posts
`{ rg: "remote", text }` to it, and the page's `{ rg: "remote", text }`
messages come to the game as `message`. The game also posts
`{ rg: "remote", k: "ready" }` when it serves. DeepDiver's instructor page
uses this to draw the dive in 3D from the diver's eyes (the game's watch
mode), with a headset or with its own simulated diver.

## The game's view

A page can show what the player sees, with no work in the game:

| host | how |
|---|---|
| Android in VR (Quest) | `<img src="view.mjpg">`: the left eye, 480 px wide, 4 frames a second, as Motion JPEG. While someone watches, every 18th headset frame scales the eye down on the GPU (one blit) and reads it through a pixel buffer and a fence, so the game thread never waits for the GPU; the JPEG is made on Remote.java's thread. Nobody watching: nothing is copied. |
| web | the page posts `{ k: "view", c: ID }` on the channel at least every 1.5 s and gets `{ k: "frame", url }` (a JPEG data URL of the game's canvases) 4 times a second |

A phone or tablet app outside VR has no copy yet (view.mjpg sends nothing).

## Frame budget

The game thread only queues a line per `send`; the sockets have threads of
their own. Sending a state of a few hundred bytes four times a second costs
nothing measurable; sending every frame is wasted work for both ends.
