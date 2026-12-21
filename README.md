# RangerGames

Pelimoottori ja lasten pelejä puhelimeen, selaimeen ja työpöydälle (myös
Raspberry Pi). Moottori on Rustia: pelien logiikka on TSX:ää, jonka
**CErXes** ajaa, ruutu asetellaan **EVG**:llä HTML + CSS -tyyliin, ja
moottorin alustasta riippumaton ydin on kirjoitettu **Rangerin Rust-osajoukolla**,
joten Ranger kääntää sen myös muille kohteille (JS, C++, Go, Python …).

Pohjana on Rangerin `gallery/game_engine`-moottorin ajatukset (logiikka kerran,
ohut alusta-host, retained UI EVG:llä, TSX-pelit), ei sen koodi 1:1.

```text
 alusta (web / Android / CLI) ──syöte──► Engine::frame
                                            │  CErXes: tick(dt, input), view()  (pelin game.tsx)
                                            │  → elementtipuu (JSX) + komennot (ääni, värinä, tallennus, 3D)
                                            │  EVG: CSS-kaskadi, layout, display list, osumatesti
 alusta ◄── piirtovirta (f32 + merkkijonot), komennot ──┘
```

## Kuvia peleistä

Kuvat on otettu web-versiosta. Kaikki pelit kuvauksineen ovat tiedostossa [games/README.md](games/README.md). Pelejä voi kokeilla selaimessa: [playground](https://terotests.github.io/RangerGames/playground.html).

<table>
<tr><td align="center"><img src="docs/screenshots/haamujahti.png" width="180"><br><b>Haamujahti</b></td><td align="center"><img src="docs/screenshots/muutto.png" width="180"><br><b>Muuttolintu</b></td><td align="center"><img src="docs/screenshots/luut.png" width="180"><br><b>Kenen luut?</b></td><td align="center"><img src="docs/screenshots/korkeasaari.png" width="180"><br><b>Korkeasaari</b></td></tr>
<tr><td align="center"><img src="docs/screenshots/vuodenajat.png" width="180"><br><b>Vuodenajat</b></td><td align="center"><img src="docs/screenshots/kielipelit.png" width="180"><br><b>Kielipelit</b></td><td align="center"><img src="docs/screenshots/pallopolku.png" width="180"><br><b>Pallopolku</b></td><td align="center"><img src="docs/screenshots/kopteri.png" width="180"><br><b>Kopterilento</b></td></tr>
<tr><td align="center"><img src="docs/screenshots/pupu.png" width="180"><br><b>Pupu hyppii</b></td><td align="center"><img src="docs/screenshots/laskupeli.png" width="180"><br><b>Laskupeli</b></td><td align="center"><img src="docs/screenshots/aakkoset.png" width="180"><br><b>Aakkoset</b></td><td align="center"><img src="docs/screenshots/launcher.png" width="180"><br><b>Pelivalikko</b></td></tr>
</table>

## Hakemistot

| Polku | Mitä |
| --- | --- |
| `.deps/Ranger3D` | 3D-ydin omassa repossaan [terotests/Ranger3D](https://github.com/terotests/Ranger3D): `rg_core`, `rg_shader` + `shaders/`, `rg_gl`, `rg_three`, `rg3d` (scene3d, fiber, glTF, pallot, partikkelit …). Moottorin 3D-muutokset tehdään sinne ja `scripts/setup.sh`:n `R3D_REV` nostetaan. |
| `.deps/Ranger3D/crates/rg_core` | Ydin Rangerin Rust-osajoukolla (`use ranger::prelude::*`): virtuaalinen resurssihakemisto (VFS, `.rgpk`-paketit, kirjoitettava `/save`), JSON, syöte (kosketus/hiiri/näppäimet), host-komennot, siemenellinen satunnaislukugeneraattori. Kääntyy cargolla **ja** `rgrc`:llä. |
| `crates/rg_evg` | EVG (Rangerin `lib/evg`) Rust-craten muodossa: `build.rs` kääntää sen `rgrc`:llä. |
| `crates/rg_engine` | Moottori: CErXes + EVG + rg_core. Pelin ajonaikainen API (`js/runtime.js`), UI-puu → EVG, piirtovirta (`draw.rs`). |
| `crates/rg_web` | Moottori WebAssemblynä (`wasm32-wasip1`, C ABI) selaimelle. |
| `crates/rg_android` | Moottori natiivina kirjastona (NDK, JNI) Android-sovellukselle: ei WebViewiä eikä WebAssemblyä, toimii vanhoillakin puhelimilla. |
| `crates/rg_web_dom` | Moottori RangerDOM-renderöijällä (oikea DOM ja CSS, ks. [docs/rangerdom.md](docs/rangerdom.md)): webin ja puhelimen oletusmoottori, EVG valittavissa asetuksista. Oma Cargo-työtila. |
| `crates/rg_cli` | Moottori ilman ruutua: `pack`, `run`, `test` (CI ajaa kaikki pelit). |
| `crates/chimera`, `crates/rg_voice` | Puhesyntetisaattori (CHIMERA, MIT) ja suomen ääntäminen; renderöi `voice/fi.json`:n klipit `rg.say`:lle. |
| `web/` | Selain-host: canvas-maalari, WebAudio-äänet (syntetisoidut efektit ja pikku melodiat), värinä, tallennus localStorageen, Three.js-kerros, PWA. |
| `android/` | Android-sovellus natiivisti: Java-host piirtää moottorin piirtovirran Canvasille (`Painter`), syntetisoi äänet AudioTrackilla (`Sound`), värinä, tallennukset ja Takaisin-nappi. |
| `games/` | Pelit: kukin oma kansio (`game.json`, `game.tsx`, `style.css`, kuvat, äänet). |

## Pelit

| Peli | Mitä |
| --- | --- |
| `pupu` – **Pupu hyppii** | Hyppelypeli: pupu pomppii pilviltä toisille, porkkanoita, jouset, särkyvät ja liikkuvat pilvet, taivas muuttuu illaksi ja yöksi. Pienille sopiva: kolme sydäntä, putoamisesta pelastuspilvi, reunat ovat seiniä. Ohjaus: pupu hyppää sormen kohdalle, napautus riittää (tai nuolinäppäimet). |
| `ristinolla` – **Ristinolla** | Kaverin kanssa samalla puhelimella, puhelinta vastaan (helppo vastustaja, jonka lapsi voi voittaa) tai kahdella puhelimella Bluetoothin kautta (puhelimet yhdistetään käynnistimen ⚙️-asetuksista, ja peli alkaa, kun molemmat ovat Ristinollassa). |
| `nappulasota` – **Nappulasota** | Shakkia 3D-lelusotilailla oikealla 8 × 8 -laudalla ja kaikilla säännöillä (Shakin `lib/chess.ts`): nappula kävelee ruutuunsa, lyönnissä se heilauttaa miekkaa ja vastustaja kaatuu. Puhelinta vastaan neljällä tasolla (Harjoittelu on lapselle voitettava), kaksi pelaajaa, vihje ja peruutus, sekä 14 shakkipulmaa (matti yhdellä tai kahdella siirrolla, tarkistettu testissä). Kirjoitettu three.js:n nimillä (`<scene3d>`, glTF-mallit, `AnimationMixer`, `onClick`), ks. [docs/three.md](docs/three.md). Nappulamallit ovat omia, piirretty koodilla (`tools/three/make-soldier.mjs`). |
| `laskupeli` – **Laskupeli** | Opetuspeli: hedelmien laskeminen, plussa 1–5, plussa 1–10, miinus; tähdet ja ennätykset. |
| `nappikisa` – **Nappikisa** | Kaksinpeli: puhelin pöydällä pelaajien välissä, kumpi napauttaa ensin kun valo vaihtuu vihreäksi. Yläpuoli on käännetty vastapuolen pelaajalle. |
| `haamujahti` – **Haamujahti** | 3D-labyrintti (raycasting EVG:llä): ammu haamut taikatähdillä, avaa lukitut ovet laskutehtävillä, kolme kerrosta ja lopussa Mörkö. Ohjaus: nuolinapit ja tähtinappi (tai nuolinäppäimet ja välilyönti). |
| `navi` – **Kotiin** | Lapsen kävelynavigaattori: puhelimen GPS näyttää paikan Tampereen kartalla, iso nuoli ja reittiviiva ohjaavat isän, äidin, koulun tai päiväkodin luo, värinä ennen käännöstä ja juhlat perillä. Toimii ilman nettiä: kartta (kuvatiilet) ja kävelyverkko tulevat pelin mukana (`tools/navi/build.py` Tampere Taxi Driverin kartasta), reitti lasketaan puhelimessa. Kotien paikat asetetaan puhelimessa (pidä ⚙️ painettuna) tai git-ignoroidussa `games/navi/places.local.js`:ssä, ei koskaan repoon. |
| `luut` – **Kenen luut?** | Oikea valokuva eläimen pääkallosta tai luurangosta ja neljä eläintä vaihtoehdoiksi (eläinten kuvat ja nimet, nimi sanotaan ääneen). 44 eläintä, 109 luukuvaa. Kierroksen alussa väärät vaihtoehdot ovat eri eläinryhmistä, lopussa samasta (kissa vai koira), mutta toistensa näköisiä (kissa/leijona/tiikeri, koira/susi/kettu …) ei koskaan näytetä yhdessä. Kaikki kuvat Wikimedia Commonsista (CC0 / public domain / CC BY / CC BY-SA): tekijä ja lisenssi näkyvät kuvan alla ja pelin Kuvat-sivulla, lista `games/luut/CREDITS.md`. Kuvat haetaan `tools/luut/fetch_commons.py`:llä ja rakennetaan `tools/luut/build.py`:llä (valinnat `tools/luut/pick.json`). |
| `ruokinta` – **Nälkäiset eläimet** | Eskarilaisten ruokintapeli: ruoka raahataan tai napautetaan eläimelle. Tasot Mitä syön?, Kuka syö? ja Ruokintakierros. 24 eläintä ja 17 ruokaa; `tools/ruokinta/data.json` kertoo, mitä kukin syö ja mikä olisi kiistanalaista (ei koskaan vaihtoehtona). Eläinkuvat Kenen luut? -pelistä, ruokakuvat Wikimedia Commonsista (`tools/ruokinta/fetch_commons.py`, valinnat `pick.json`, rakennus `build.py`), luu on oma piirros. Tekijät `games/ruokinta/CREDITS.md`. |
| `raha` – **Rahakauppa** | Rahankäytön alkeet 2. luokalle: Tunnista rahat (myös kumpi kasa on enemmän), Laske rahat, Maksa tasan, Vaihtorahat, Kumpi halvempi? (ja riittävätkö rahat) ja Ostoslista (budjetti ja paljonko jää). Jokainen taso mukautuu kolmeen portaaseen (10 €, 50 €, 100 € senttien kanssa). Kolikot ja setelit ovat omia piirroksia oikeissa väreissä ja kokosuhteissa (`tools/raha/art.js`, `render.js`); summalogiikan testi `tests/raha.ts`. |
| `kopteri` – **Kopterilento** | Maantietoa helikopterilla. Tampere ylhäältä: etsi Näsinneula, tuomiokirkko, rautatieasema, Tammerkoski … (kotien paikat eivät ole mukana). Maapallo: ensin mantereet (jokaisella oma väri ja muoto tehtäväkortissa, joten lukutaitoa ei tarvita), sitten tutut maat, lisää maita ja vaikeat maat. Pallo pyörii kopterin alla, löydöstä pisteitä (nopeasta enemmän), ja hetken päästä nuoli näyttää suunnan (❓ heti). Ohjaus: pidä sormea sinne, minne haluat lentää (tai nuolinäppäimet), ➕/➖ zoomaa. Tampereen kartta ulottuu 500 m kopterin lentoalueen yli, joten reunaa ei näy (`tools/kopteri/build_town.py` Tampere Taxi Driverin aineistosta). Maiden rajat: Natural Earth (public domain), `tools/kopteri/build.py`. |
| `vuodenajat` – **Vuodenajat** | Suomen eläinten vuosi yhdessä maisemassa (metsänreuna ja järvi pohjaan asti): talvi- ja kesäturkit (jänis, kärppä, riekko), talvipesät (karhu, siili, mäyrä, sammakko, orava), ruokavarastot (orava, närhi), muuttolinnut, onkiminen veneestä kesällä ja pilkkiminen talvella (made kutee jään alla). Ohjeet puhutaan, joten lukutaitoa ei tarvita. Kuvat ovat omia piirroksia (`tools/vuodenajat/art.js` → `render.js`), kalat Onkipelistä; puheet `tools/vuodenajat/voice.js` → `voice/fi.json`. |
| `muutto` – **Muuttolintu** | Vuodenajat ja aurinko muuttolinnun silmin. Valitse laji (laulujoutsen ⇄ Tanska, kurki ⇄ Etiopia, haarapääsky ⇄ Etelä-Afrikka, lapintiira ⇄ Etelämanner) ja lennä keväällä Suomeen pesimään, ruoki poikaset ja lennä syksyllä takaisin. Vuosi kulkee nopeasti lentäessä: maapallolla lumi sulaa ja tulee, kevään vihreä ja syksyn ruska kulkevat leveyspiirejä pitkin, ja valaistus on keskipäivä linnun kohdalla, joten talven puoleinen napa on pimeässä. Pieni ikkuna näyttää maapallon kiertämässä aurinkoa akseli aina samaan suuntaan kallellaan (napauta: aurinko selitetään ääneen). Pisteet näyttävät lajin oikean reitin, ruoka matkalla antaa voimia, lumessa tulee kylmä. Ohjaus kuin Kopterilennossa. `tools/muutto/build.py`. |
| `vipu` – **Vipuvaaka** | Tiedepeli: vaaka tasapainotetaan punnuksilla (lisää tai siirrä) ja kaatamalla vettä ämpäriin. Opitaan vipuvarsi, vääntö = paino × etäisyys: nuolet näyttävät kummankin puolen väännön ja laskut kirjoitetaan auki. |
| `lamppu` – **Lamppulabra** | Sähköoppia: valitse paristo (1,5 V, 4,5 V, 9 V) ja vastus (1–100 Ω, oikeat värikoodit). Mitä pienempi vastus, sitä kirkkaammin lamppu palaa; yli 9 W:lla lamppu poksahtaa ja muuttuu mustaksi. Ohmin laki I = U / (R + 6 Ω) näkyy mittarissa. Löydettävänä yövalo, kirkas valo ja "melkein poksahti". |
| `peilit` – **Valopeilit** | Valo-oppia peileillä: valo ohjataan kukalle, aurinkopaneelille, kissalle, liskolle tai pyykille (mutta ei pöllölle) heijastuslain avulla. Peilit kääntyvät 22,5° askelin, puolipeili jakaa säteen, ja valitun peilin tulo- ja heijastuskulma näytetään. Tasojen ratkeavuus ja vähin peilimäärä tarkistetaan `node tools/peilit/solve.ts`:llä (CI ajaa sen). |
| `varjo` – **Varjopalat** | Varjopalapeli: kuvion varjo seinällä, palat siirretään, käännetään (90°) ja peilataan varjon päälle. Sinnepäin riittää: lähelle pudotettu pala asettuu paikalleen, ja kuva hyväksytään, kun palat ovat suunnilleen oikeissa kohdissa oikein päin tai täyttävät varjon. 13 helppoa kuviota (2–7 palaa) ja 7 vaikeaa tangramkuviota (kaikki 7 palaa, 45° kierrot, varjossa ei saumoja), 💡-vihje, puhe. Vaikeiden kuvioiden ratkaisija `tools/varjo/tile.py`. Säännön testi `tests/varjo.ts`. |
| `magneetti` – **Magneettipaja** | Fysiikkapeli: magneetin punainen tai sininen napa vetää rautaa ja terästä, hylkii tai vetää toisia magneetteja ja kuljettaa kuulan esteiden läpi. Opitaan vetovoima, hylkiminen ja mitkä aineet ovat magneettisia. Oma 2D-fysiikkamoottori pelin kansiossa (`lib/fysiikka.ts`). |
| `lampolabra` – **Lämpölabra** | Sulata jää: jääpalikat (jää, lumi, ikijää, kuivajää) ja niihin jäätyneet aarteet. Lämmittimiä on yhdeksän, ja jokaisella on oma tehonsa (tulitikku 50 W … retkikeitin 2500 W); kämmen jäätyy, jos sillä lämmittää liian kauan. Sulava jää halkeaa ja romahtaa pelin omalla 2D-fysiikalla (`games/lampolabra/lib/physics.ts`, laatikot, kitka, pinot). Opitaan lämpötila, olomuodot ja lämmön siirtyminen (johtuminen, kuljettuminen, säteily). |
| `vesiputket` – **Vesiputket** | Vesi- ja hiekkasimulaatio: kaiva tunneleita, rakenna putkia ja kaada hiekkaa, niin vesi tai hiekka menee perille (kukat, nuotio, ankan allas, hiekkalaatikko). Säiliössä on rajallisesti vettä. Kuusi tasoa ja vapaa leikki. |
| `painovoima` – **Painovoimalento** | Avaruuslento 3D:nä Auringon, Merkuriuksen, Venuksen, Maan, Kuun, Marsin ja Jupiterin välillä. Lähellä taivaankappale vetää rakettia puoleensa omalla painovoimallaan (oikea pintapainovoima, putoaminen vähän nopeutettuna; Kuussa leijutaan, Jupiterissa tarvitaan ⚡-tehoja), ja pinnalta raketti pomppaa kuin kumipallo. Käy jokaisella. Planeetat ovat moottorin globe (`rg.three("planet", …)`): sama kuin Muuttolinnun maapallo, mutta paikallaan 3D-näkymässä perspektiivissä ja Auringon valaisemana; ne ovat paljon todellista isompia ja lähempänä toisiaan. Ohjaus: vasen puoli ohjaa (tai nuolet), 🔥 työntää, ⚡ tehot, 🛑 jarru. |
| `vesilabra` – **Vesilabra** | Tiedepeli: vesi ja hiekka putkistossa. Vesi virtaa, painuu kasaan ja nousee U-putken toiseen haaraan samalle korkeudelle (yhteydessä olevat astiat), hiekka valuu kasoiksi, uppoaa veteen ja kastuu, hyrrät pyörivät, kun vesi tai hiekka putoaa niiden siivillä. Hiekkalaatikossa kaadetaan sormella vettä tai hiekkaa, piirretään seiniä ja lisätään hyrriä; kentissä avataan venttiilejä, käännetään putkia, annetaan hyrrän nostaa portti, täytetään kaksi astiaa viivoihin ja tukitaan kuoppa hiekalla. Simulaatio on moottorissa (`Ranger3D crates/rg3d/src/fluid.rs`, `rg.sim`). |
| `launcher` | Pelivalikko. |

## Aloitus

```sh
bash scripts/setup.sh          # Ranger (+ EVG) ja ComponentEngine (CErXes) hakemistoon .deps/
rustup target add wasm32-wasip1
bash scripts/build-web.sh      # → dist/web
python3 -m http.server -d dist/web 8000   # avaa http://localhost:8000  (?game=pupu, ?debug)
# playground: http://localhost:8000/playground.html – pelit Android-puhelimen
# kehyksessä puhelimen omalla ruutukoolla (Huawei P20: 360 × 720), pelivalitsin,
# hiiri sormena, ◁ takaisin, ○ valikko, värinä näkyy puhelimen tärinänä
# kaksi puhelinta: http://localhost:8000/kaksi.html – kaksi ruutua
# vierekkäin, jotka pelaavat yhdessä kuin kaksi puhelinta Bluetoothilla (rg.net)
```

Testit:

```sh
cargo test -p rg_core -p rg_engine
cargo run --release -p rg_cli -- test games          # jokainen peli ajetaan ilman ruutua
cargo run --release -p rg_cli -- run games pupu 120 --tap 180,300@5
TARGETS="es6 cpp go python" bash scripts/check-ranger.sh   # rg_core Rangerin osajoukossa + JS-pariteetti
```

### Android (vanha puhelin)

`scripts/build-android.sh` kopioi web-buildin sovelluksen assetteihin ja
kääntää APK:n (vaatii Android SDK:n ja gradlen). Helpoimmin APK syntyy
GitHub Actionsissa: CI:n `android`-jobi tallentaa sen artefaktiksi
**RangerGames-apk**. Asennus: `adb install -r app-release.apk`, tai kopioi
tiedosto puhelimeen ja avaa se (salli kerran "asenna tuntemattomia
sovelluksia").

- `minSdk 24` (Android 7.0). WebView tarvitsee WebAssemblyn (Chrome 57+);
  päivitä *Android System WebView* Play Kaupasta, jos peli ei käynnisty.
- Fontti ja three.js kopioidaan buildissa sovelluksen mukaan, joten pelit
  toimivat ilman verkkoa.
- Toinen tapa: avaa GitHub Pages -osoite puhelimen Chromessa ja valitse
  "Lisää aloitusnäyttöön" (PWA, toimii myös offline).

## Pelin tekeminen

```text
games/oma/
  game.json    { "name": "Oma peli", "icon": "🚀", "color": "#118ab2", "players": "1", "width": 360 }
  game.tsx     tick(dt, input), view() — ja halutessa init, onKeyDown, onPointerDown, onBack
  style.css    EVG:n CSS (flex, position: absolute, border-radius, linear-gradient, varjo, transform …)
  lib/x.ts     import { … } from "lib/x"
  kuvat/a.png  <img src={rg.asset("kuvat/a.png")} />
```

`game.json`: `width` + `height` = kiinteä koko (letterbox), pelkkä `width` =
leveys kiinteä ja korkeus ruudun muodon mukaan, ei kumpaakaan = ruudun
koko CSS-pikseleinä. Pelkällä `width`:llä korkeus on vähintään `minHeight` (oletus 640):
leveällä ruudulla (tabletti, vaaka-asento) peli näytetään koko korkeudella ja
reunoille jää palkit, eikä alaosa leikkaudu pois. `"minHeight": 0` poistaa rajan.

Playgroundissa (`playground.html`) laitevalikossa on puhelinten lisäksi
tabletteja (7" ja 10" Android, iPad mini, iPad, iPad Pro); ⟲-napilla tabletin
voi kääntää vaaka-asentoon. `?device=ipad&orient=land` avaa saman näkymän linkistä.

Ajonaikainen API (`crates/rg_engine/src/js/runtime.js`):

| | |
| --- | --- |
| `width`, `height` | pelin koko |
| `input.keys`, `input.pointer`, `input.pointers` | syötteen tila (`tick(dt, input)`) |
| `onClick`, `onPointerDown`, `onPointerUp` JSX-elementeissä | napautukset (EVG:n osumatesti) |
| `onWheel(dy, {dx, dy, x, y})` | hiiren rulla / kosketuslevyn kahden sormen veto (vain selaimessa), pelin pikseleinä |
| `rg.box(id)` | elementin asettelun laatikko `{x, y, w, h}` edellisestä framesta (tai `null` ensimmäisellä kerralla), esim. vieritettävän sisällön korkeus |
| `rg.sound(nimi, {volume, pitch, radio, queue, static, lowpass, highpass})` | efektit `jump coin click tick pop hit lose win whoosh star wrong note`, tai äänitiedosto pelin kansiosta; `pitch` < 1 madaltaa ja hidastaa (0.8 = matalampi ääni); `static: 0..1` kohinaa äänen alle; `lowpass`/`highpass` (Hz) suodattavat; `radio: true` soittaa tiedoston radiopuheena (kohinaa alkuun, kapea kaista, rahinaa, klikkaus loppuun; vain verkossa); `queue: true` odottaa, että edelliset jonossa soitetut äänet ovat loppuneet (puhe puheen perään); `loop: true` soittaa tiedostoa uudelleen ja uudelleen; `fade` (s) nostaa äänen hiljaisuudesta. Palauttaa äänen kahvan |
| `rg.stopSound(kahva?, {fade})`, `rg.soundVolume(kahva, volume, {fade})`, `rg.pauseSound(kahva?)`, `rg.resumeSound(kahva?)` | pysäyttää (`fade`-sekunnin hiipumisella), muuttaa voimakkuutta (liukuen `fade`-sekunnissa), pitää tauolla ja jatkaa rg.soundin tai rg.musicin palauttamaa ääntä; ilman kahvaa kaikkia ääniä ja musiikkia. Pelin vaihtuessa sen äänet pysähtyvät |
| `rg.soundPitch(kahva, pitch, {fade})` | soivan äänen nopeus ja sävelkorkeus (1 = sellaisenaan, 2 = oktaavi ylös), liukuen `fade`-sekunnissa: esim. moottorin silmukka seuraa kierroksia |
| `rg.say(id \| [id, …], {queue, volume})`, `rg.stopSay()` | suomenkielinen puhe: valmiit klipit `voice/fi.json`:sta, lista sanotaan peräkkäin (`rg.say(["valitse", "punainen"])`). `rg.sayId.number(7)`, `rg.sayId.letter("Ä")`, `rg.sayId.word("Pöllö")` antavat klipin id:n |
| `rg.speechOn(id?)`, `rg.setSpeech(id, on)` | puhuuko peli: pelaajan valinta käynnistimen ⚙️-asetuksista, muuten `game.json`:n `"speech"` (oletus `true`; `false` = hiljainen, ellei puhetta laiteta päälle). Kun puhe on pois, `rg.say` ei sano mitään |
| `rg.music("happy" \| "calm" \| "chase" \| tiedosto, {volume, fade, loop})`, `rg.stopMusic({fade})` | taustamusiikki, soi silmukkana (`loop: false`: kerran); uusi musiikki pysäyttää edellisen; palauttaa kahvan |
| `rg.vibrate(ms \| [kuvio])` | värinä |
| `rg.copy(teksti)` | teksti leikepöydälle (napautuksesta) |
| `rg.save(avain, arvo)`, `rg.load(avain, oletus)` | tallennus (`/save/<peli>.json` → localStorage / Android) |
| `<scene3d>`, `THREE` | 3D three.js:n nimillä kuten React Three Fiberissä: `<mesh>`, `<boxGeometry args>`, `<meshStandardMaterial>`, valot, kamera, `<orbitControls>`, glTF-mallit (`GLTFLoader`, `<primitive object>`), luurankoanimaatio (`AnimationMixer`, `crossFadeTo`, markerit), napautus meshiin (`onClick`) ja `rg.raycast(x, y)`. Ks. [docs/three.md](docs/three.md) ja `games/nappulasota` |
| `rg.three(op, args)` | 3D-kerros (three.js): `scene camera light add set remove clear`; `globe` piirtää karttapallon (maiden ääriviivat ortografisena pallona, leikkaus horisontissa Rustissa, ks. `Ranger3D crates/rg3d/src/globe.rs`) |
| `rg.sim(op, args)`, `rg.simState` | vesi ja hiekka soluruudukossa (Rustissa, `Ranger3D crates/rg3d/src/fluid.rs`): `init rect line circle pour erase wheel valve pipe source drain zone remove clearFluid clear`; `rg.simState` kertoo hyrrien kulman ja nopeuden, vyöhykkeiden vesimäärän ja pinnan korkeuden sekä kaivojen nielemän määrän |
| `rg.random()`, `rg.range()`, `rg.pick()`, `rg.shuffle()` | siemenellinen satunnaisuus (sama kaikilla alustoilla kuin rg_core:n `Rng`) |
| `rg.ease.*`, `rg.lerp`, `rg.clamp`, `rg.hit(a, b)` | apufunktiot |
| `rg.launch(id)`, `rg.exit()` | pelistä toiseen / valikkoon |
| `rg.net.host({max})`, `rg.net.find()`, `rg.net.join(id)`, `rg.net.send(data, to?)`, `rg.net.close()` | moninpeli usealla puhelimella: Androidissa Bluetooth (RFCOMM, ei nettiä eikä SIM-korttia, isäntä + enintään 7 vierasta, `android/…/Bluetooth.java`), selaimessa BroadcastChannel välilehtien välillä (`web/js/net.js`, `kaksi.html`). Tapahtumat `onNet(ev)`: `state`, `peers`, `join`, `leave`, `message`, `other-game`. Tila: `rg.net.state`, `role`, `peers`, `links`, `available`, `kind`. Puhelimet yhdistetään kerran käynnistimen ⚙️-asetuksista; yhteys säilyy pelistä toiseen ja vieras seuraa isäntää peliin ja takaisin valikkoon. Viestit kulkevat vain saman pelin puhelimille (`rg.net.here()`). Esimerkki: Ristinolla (isäntä pitää pelin tilan ja lähettää sen vieraalle) |
| `rg.net.invite()`, `rg.net.cancelInvite()`, `rg.net.session` | kaksinpelikutsu: pariliitetty laite, jossa RangerGames on ruudulla, saa moottorin piirtämän ponnahduksen "Kaveri haluaa pelata: Shakki" (kyllä/ei) missä pelissä tahansa; kyllä avaa saman pelin. Kutsuja on `role` "host". Ei ⚙️-yhdistämistä eikä löytämisnäkymää: sovellus kuuntelee Bluetoothia aina ruudulla ollessaan (aula) ja kutsu yhdistää pariliitettyihin laitteisiin. `onNet`: `{type: "invite", state: "sent" \| "accepted" \| "declined" \| "none"}`, sitten `join`. Yhteys päättyy, kun jompikumpi lähtee pelistä; kutsulinkki ei vie toista muihin peleihin. Shakki, Kanada-malja, Mansepoli ja Hesapoli kutsuvat avattaessa |
| `rg.remote.serve({page})`, `rg.remote.send(data)`, `rg.remote.stop()` | toisen laitteen selain seuraa peliä ja ohjaa sitä (esim. sukelluskouluttaja läppärillä, sukeltaja Questissa): Androidissa sovellus on HTTP-palvelin lähiverkossa (`http://<ip>:8790/<koodi>/`, `android/…/Remote.java`), selaimessa sivu aukeaa toiseen välilehteen (`web/js/remote.js`). Tapahtumat `onRemote(ev)`: `state`, `open`, `leave`, `message`. Tila: `rg.remote.url`, `state`, `clients`. Ohje: `docs/remote.md` |

## Puhe (suomeksi)

Pelit puhuvat, jotta lukutaidoton lapsi pystyy pelaamaan: ohjeet, kehut,
numerot, värit, kirjainten nimet ja Aakkosten kuvasanat. Puhe syntetisoidaan
**CHIMERA**-puhesyntetisaattorilla (Jameson Hodge, MIT,
[chimera-vocal-synth](https://github.com/jamesondh/chimera-vocal-synth)):
se mallintaa fysikaalisesti ilmatiet (keuhkot, äänihuulet, ääntöväylä, huulet,
nenä). Moottori on mukana sellaisenaan (`crates/chimera`), ja
`crates/rg_voice` lisää suomen ääntämissäännöt (kirjoitus → IPA:
kaksoiskirjain = pitkä äänne, `ng` = ŋː, paino ensitavulla, numerot sanoiksi).

Klipit renderöidään etukäteen, joten vanha puhelin vain soittaa ne:

```sh
cargo run --release -p rg_voice -- build voice/fi.json games/_voice/fi   # build-skriptit tekevät tämän
cargo run --release -p rg_voice -- say "Hyvä, osaat!" koe.wav female 215 0.9   # kokeile lausetta
cargo run --release -p rg_voice -- ipa "Käänny vasemmalle."                    # näytä ääntämys
```

**Neuroverkkoäänet.** Lopulliset klipit renderöi Chatterbox Multilingual
(Resemble AI, MIT) Macilla: `tools/chatterbox/render.py` (suomi, englanti,
espanja; noin minuutti klippiä kohden, joten se ajetaan erikseen tunteja ja
jatkaa siitä mihin jäi). Valmiit klipit ovat `.deps/voice-clips/chatterbox/<kieli>/`
(ei repossa), ja `rg_voice build` käyttää niitä aina, kun klipin teksti vastaa
listaa. Puuttuvat suomen klipit sanoo Piper (`fi_FI-harri-medium`, CC0;
`"engine": "piper"` `voice/fi.json`:ssa, `scripts/setup-piper.sh` asentaa sen
`.deps/piper`iin), englannin `en_US-ljspeech-medium` ja espanjan
`es_ES-davefx-medium`; Piperin puuttuessa CHIMERA.

Uusi klippi = rivi `voice/fi.json`:iin (`"id": "teksti"`, tai
`{ "text": …, "rate": 0.8, "f0": 240, "body": "child" }`). Äänen asetukset (`voice` tai klippikohtaisesti): `body`, `f0`,
`rate`, `accent` (painollisen tavun sävelnousu), `breathiness`, `drift`,
`roughness`, `tension`, `vibrato` (senttiä), samat kuin CHIMERA-sovelluksen
säätimet. Suomen äänteiden kestot tulevat `rg_voice`:sta (CHIMERAn englannin
Klatt-säännöt lyhentävät painottomat vokaalit liikaa). `rg_voice/src/prosody.rs`
muokkaa CHIMERAn suunnitelmaa suomeksi ennen renderöintiä: klusiilit p/t/k ilman
englannin aspiraatiota, a/ä/o/u/ö suomen vokaalilaaduiksi (CHIMERAn kalibroitujen
vokaalien sekoituksina, formantit mitattu), k:n ja h:n viereiset lyhyet vokaalit
eivät huku, ja sävelkulku on suomalainen: jokaisen sanan ensitavu nousee ja
laskee, aksentit porrastuvat alaspäin, lause loppuu laskuun (myös kysymykset),
huutolause on isompi ja pilkku jättää äänen ylös. Mittaukset:
`cargo run --release -p rg_voice --example fi_lab -- vowels | pitch "Hyvä!" | seg "Kuka."`.
CHIMERA renderöi 48 kHz:llä kuten omassa CLI:ssään (ilmatien
hila ja kalibrointi riippuvat näytetaajuudesta); klipit ovat 24 kHz 16-bittisiä
WAVeja, jotka web-host ja Androidin `Sound.java` purkavat itse.

## Mitä on korjattu Rangerin/EVG:n puolelta (paikattu tässä, ei upstreamissa)

`crates/rg_evg/build.rs` paikkaa Rangerin Rust-kirjoittimen tuottamaa EVG-koodia:

1. `EVGLayout::layout` lainasi samaa `RefCell`iä kahdesti (`&mut … borrow_mut()` kahdessa argumentissa) → paniikki joka layoutissa.
2. Elementin oletusväri oli *asetettu* musta, joten `color` ei periytynyt lapsille.

Lisäksi `rg_engine` antaa tekstiajoille periytyvän fonttikoon ennen layoutia
(EVG mittasi leveyttä hakevan laatikon tekstin oletuskoolla 14 px).
Nämä kannattaa korjata myös Rangeriin ja EVG:hen.

## Aineistot

- Maiden rajat (Kopterilento, Muuttolintu, Painovoimalento): [Natural Earth](https://www.naturalearthdata.com/) 1:110m, public domain.
- Tampereen kartta (Kotiin, Kopterilento): © OpenStreetMap-tekijät (ODbL), Tampereen kaupunki / Maanmittauslaitos (CC BY 4.0), Tampere Taxi Driverin aineiston kautta.

## Lisenssi

AGPL-3.0-or-later (CErXes on AGPL). `rg_evg` on MIT kuten EVG.
