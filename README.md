# Spoje UK web

**Spojení, jízdní řády, MHD a živá mapa autobusů v Ústí nad Labem a Ústeckém kraji.**

### 🌐 [spojeuk.duckdns.org](https://spojeuk.duckdns.org/)

[📱 Aplikace pro Android](https://github.com/Vasik96/spojeuk)

Webová verze Spoje UK pro všechna zařízení mimo Android: **aplikace** (`/`) s hledáním spojení a živou mapou vozidel; při prvním otevření ukáže uvítací dialog. Funguje i jako PWA (přidání na plochu, hledání offline).

Bez závislostí: stačí **Node 22.5+**, žádné `npm install`, žádný build krok.

```bash
cd web
npm run data     # stáhne jízdní řády z release Vasik96/spojeuk-data → public/data/timetable.json
npm start        # http://localhost:8080
npm run dev      # totéž, ale polohy vozidel se počítají z jízdního řádu (když není dostupný živý zdroj)
npm test
```

Při prvním startu bez dat se jízdní řády a trasy stáhnou samy. Server kontroluje aktualizace každých 12 h při požadavku na stránku nebo API (`DATA_REFRESH_H=0` vypne).

## Jak je to postavené

| Část | Soubor | Co dělá |
|---|---|---|
| Data | `lib/build-timetable.mjs` | GTFS (autobusy + vlaky) → kompaktní JSON (~4 MB, ~0,4 MB po kompresi). Stejná logika jako `GtfsImporter` v appce, včetně párování nádraží |
| Hledání | `public/js/planner.js` | RAPTOR, přestupy ≥ 120 s, pěšky do 250 m. Běží v prohlížeči, tedy offline |
| Napovídání | `public/js/suggest.js` | používání → vzdálenost → zbytek |
| Logika spojení | `public/js/journey-logic.js` | aktuální jízda pro Mapu, ohrožený přestup, hledání podle příjezdu (stejná pravidla jako appka) |
| Živá vozidla | `lib/hub.mjs`, `public/js/live.js` | server čte sloučená vozidla ze `spoje-feed` (`/api/vehicles`), klient je páruje se spoji |
| Vozidla mimo oblast | `lib/trip-lookup.mjs` | `GET /api/vehicle-trip`: spoj, zastávky a tvar trasy z celostátního jízdního řádu (`data/timetable.sqlite` + tvary tras, stahuje `npm run data`), párování jako v appce |
| Zastávky mimo kraj | `lib/stop-service.mjs` | `GET /api/stops`, `/api/stop-departures`: zastávky a odjezdy na mapě z celostátního jízdního řádu; `GET /api/stop-search` pro napovídání. Spojení odtud web nehledá (prohlížeč má jen jízdní řád kraje), napovídání u nich odkáže na Android appku |
| Vozidla na mapě | `public/js/vehicle-layer.js` | canvas nad mapou: tečky / štítky, barvy podle druhu, prolínání, plynulý pohyb, filtr |
| Mapa | `public/js/map.js` | vlastní engine (dlaždice, značky, čáry, pinch/drag), bez knihoven |
| Server | `server.mjs` | statické soubory (brotli/gzip, CSP) + `GET /api/vehicles`, `GET /api/health` |

## Konfigurace (proměnné prostředí)

| Proměnná | Výchozí | Význam |
|---|---|---|
| `PORT`, `HOST` | `8080`, `0.0.0.0` | kde poslouchat |
| `SERVER_BASE` | `http://37.46.211.70:8787` | vlastní `spoje-feed` server (API v2), odkud se čte `/api/vehicles` |
| `MOCK` | – | `1` = polohy z jízdního řádu (vývoj) |
| `POLL_MODE` | – | `loop` = server se na polohy ptá stále na pozadí; jinak jen při požadavku |
| `DATA_REFRESH_H` | `12` | interval kontroly jízdních řádů a tras v hodinách |
| `GTFS_BASE_URL` | release `gtfs` | odkud brát GTFS |

Mapa běží na MapLibre GL JS (stejný engine jako Android appka, v `public/vendor/`). Styl je CARTO Voyager (světlý) a Dark Matter (tmavý, zesvětlený jako `softenDark()` v appce). API klíč CARTO dej serveru do `CARTO_API_KEY` (stejná hodnota jako v Androidu v `local.properties`); do kódu ani do gitu se nedává. Klíč se prohlížeči posílá v adrese stylu, proto ho v CARTO omez na svou doménu. Bez klíče, nebo když CARTO styl selže, použije se OpenFreeMap (Positron, v tmavém režimu přebarvený). API adresa se mění v `public/js/config.js` (`API_BASE`).

## Nasazení

Nasazení přes Docker včetně aktualizace dat: viz [DEPLOY.md](DEPLOY.md). Lokálně stačí `npm run data && npm start`.
