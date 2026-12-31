// A fixed world for the CLI's runs (rg shot, rec, test, check): the engine
// evaluates this after runtime.js when Engine::fixed_world is on. The phone
// and the web never load it.
//
// - Math.random: seeded (the same Lehmer generator as rg.random), so a game
//   that still uses it draws the same picture every run.
// - Date.now() and new Date(): a fixed date plus the game's own clock
//   (__input.time), not the wall clock. Each call moves at least 1 ms on, so
//   a time-budget loop (`while (Date.now() - t0 < ms)`, the chess AIs) ends
//   after a fixed number of rounds and gives the same move every run.
function __rgFixedWorld(seed, base) {
  var s = Math.floor(seed) % 2147483647;
  if (s <= 0) s += 2147483646;
  Math.random = function () {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
  // a small seed's first numbers are near 0: step past them
  for (var i = 0; i < 4; i++) Math.random();
  var last = -1;
  function now() {
    var t = base + Math.floor(__input.time * 1000);
    if (t <= last) t = last + 1;
    last = t;
    return t;
  }
  var RealDate = Date;
  function FixedDate(a, b, c, d, e, f, g) {
    var n = arguments.length;
    if (!(this instanceof FixedDate)) return new RealDate(now()).toString();
    if (n === 0) return new RealDate(now());
    if (n === 1) return new RealDate(a);
    if (n === 2) return new RealDate(a, b);
    if (n === 3) return new RealDate(a, b, c);
    if (n === 4) return new RealDate(a, b, c, d);
    if (n === 5) return new RealDate(a, b, c, d, e);
    if (n === 6) return new RealDate(a, b, c, d, e, f);
    return new RealDate(a, b, c, d, e, f, g);
  }
  FixedDate.now = now;
  FixedDate.UTC = RealDate.UTC;
  FixedDate.parse = RealDate.parse;
  FixedDate.prototype = RealDate.prototype;
  globalThis.Date = FixedDate;
}
