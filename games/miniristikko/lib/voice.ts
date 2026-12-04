// Puhe RangerGamesissa: klipit renderöidään voice/fi.json:n teksteistä (rg.say).
// Sliqtly Gamesin ladattava versio (game.json "replaces": "miniristikko") korvaa
// tämän tiedoston omilla Google-äänen klipeillä.
export const LEN = 1.3;   // lib/dur.ts on mitattu Google-klipeistä; muut äänet ovat hitaampia
export function vplay(id: string) { rg.say(id, { queue: true }); }
export function vstop() { rg.stopSay(); }
