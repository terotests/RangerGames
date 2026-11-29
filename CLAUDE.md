# Ohjeet AI-avustajille (Claude ym.)

## Mitä saa viedä GitHubiin

- **Yleiset pelit saa viedä**, esimerkiksi Haamujahti, Pallopolku, Pupu hyppii, Laskupeli, Aakkoset, Kirjainpallot, Onkipeli, Avaruusretki ja Sanaseikkailu.
- **Mitään yksityistä ei saa viedä.** Tällaisia ovat perhekuvat, lasten tai muiden ihmisten oikeat nimet ja kasvot, kotiosoitteet tai kotien tarkat koordinaatit, koulun tai päiväkodin yhdistäminen tiettyyn lapseen ja muu henkilökohtainen tieto.
  - Peli, jossa on yksityistä sisältöä, pidetään vain paikallisesti. Esimerkiksi `games/kolmarden` (perhekuvat) ei kuulu repoon.
  - Liikenneretki (`games/tampere`) on poistettu reposta ja sivustolta henkilökohtaisen tiedon takia; sitä ei viedä takaisin.
  - Karttapeli Kotiin (`games/navi`) saa olla repossa, kunhan siinä ei ole mitään yksityistä. Kotien paikat ovat vain git-ignoroiduissa `games/*/places.local.js`-tiedostoissa, eivät koskaan repossa.
- Jos et ole varma, kysy ennen commitia. Tarkista `git diff --cached --stat` ennen jokaista committia.
- Muiden tekemiä kuvia saa käyttää vain, jos lisenssi on CC0, PD, CC BY tai CC BY-SA. Merkitse tekijät `CREDITS.md`-tiedostoon.

## Muuta

- Teron Macilta ei pushata, koska se avaa Keychain-kyselyn. Tero pushaa itse.
- Puhelimeen asennetaan aina täysi build, jossa ovat kaikki pelit (`scripts/build-android.sh`), ei koskaan suodatettua testiversiota.
- Moottorin 3D-ydin ja yhteinen ydin (`rg_core`, `rg_shader` + `shaders/`, `rg_gl`, `rg_three`, `rg3d`: scene3d, fiber, glTF, pallot, partikkelit, pilvet, XR …) ovat repossa [terotests/Ranger3D](https://github.com/terotests/Ranger3D) (2026-11-29 alkaen). Muutokset niihin tehdään PR:nä Ranger3D:hen, ja sitten RangerGamesin `scripts/setup.sh`:n `R3D_REV` nostetaan. Paikallisesti voi työskennellä molemmissa: `RANGER3D_DIR=../Ranger3D scripts/setup.sh`.
- Pelin kehityksessä käytä `rg`-CLI:tä (`AGENTS.md`, `docs/cli.md`): muutos → `rg check` → `rg shot` → katso PNG. Se piirtää oikean GL-ruudun alle sekunnissa, joten APK-buildia tai selainta ei tarvita jokaiseen kokeiluun.
