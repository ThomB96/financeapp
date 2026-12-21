# Huishoudboekje

Inzicht in de inkomsten en uitgaven van twee partners. Het is een statische web-app zonder server en zonder dependencies. Alle data staat in één versleuteld bestand dat jullie zelf delen via OneDrive, iCloud of Dropbox.

## Functies (fase 1)

- Versleuteld databestand (`.hhb`): AES-256-GCM, sleutel via PBKDF2-SHA256 (600.000 iteraties)
- Import van ING (CSV, NL/EN) en ABN AMRO (TXT/TAB), met herkenning van dubbele transacties bij overlappende exports
- Handmatige invoer van transacties
- Categorieën met regels; een handmatige keuze wordt onthouden als regel
- Overboekingen tussen eigen rekeningen (ook naar sparen) tellen niet als inkomen of uitgave
- Overzicht per maand of jaar: inkomsten, uitgaven, spaarquote, uitgaven per categorie, trend over 12 maanden
- Verdeling naar rato van netto-inkomen: inleg op de gezamenlijke rekening plus gedeelde uitgaven van eigen rekeningen
- Automatisch vergrendelen na inactiviteit

## Lokaal draaien

```bash
python3 -m http.server 8000
```

Open daarna http://localhost:8000. De tests staan op http://localhost:8000/tests/.

## Publiceren op GitHub Pages

1. Maak een nieuwe repository op GitHub en push deze map ernaartoe.
2. Ga naar Settings → Pages → Build and deployment → Source: **Deploy from a branch**, kies `main` en `/ (root)`.
3. De app staat na een minuut op `https://<gebruikersnaam>.github.io/<repo>/`.

Er is geen buildstap en geen GitHub Action nodig. GitHub serveert de bestanden zoals ze in de repo staan.

## Beveiliging: checklist

- [ ] **Tweestapsverificatie** aan op je GitHub-account, liefst met een passkey of security key. Een overgenomen account is het grootste risico: daarmee kan iemand de app aanpassen zodat het wachtwoord wordt meegestuurd.
- [ ] Geen andere mensen met schrijfrechten op de repo.
- [ ] Nooit bankexports of `.hhb`-bestanden committen. `.gitignore` blokkeert `*.csv`, `*.tab`, `*.txt`, `*.json` en `*.hhb`.
- [ ] Een sterk, uniek wachtwoord (wachtzin van 4 of meer woorden) in een gedeelde wachtwoordmanager. **Wachtwoord kwijt betekent data kwijt.**
- [ ] Het `.hhb`-bestand alleen met je partner delen, nooit via een openbare link.
- [ ] Bekijk de wijzigingen (`git diff`) voordat je iets pusht dat je niet zelf hebt geschreven.

Wat al in de code zit:

- **Nul dependencies:** geen npm, geen CDN, geen externe scripts.
- **Content-Security-Policy** in `index.html`: alleen eigen scripts, geen verbindingen naar buiten (`connect-src 'none'`), en Trusted Types tegen script-injectie.
- Tekst uit bankbestanden wordt alleen via `textContent` getoond, nooit als HTML.
- `noindex`, zodat zoekmachines de pagina niet opnemen.

## Werken op de telefoon

- **Chrome of Edge op desktop:** opent het bestand in je OneDrive-map en schrijft er direct naar terug.
- **Safari en iPhone:** je kiest het bestand via "Bestaand bestand openen". Bij "Opslaan" wordt een nieuwe versie gedownload, die je zelf terugzet in de gedeelde map. Voor bekijken prima, voor veel invoeren omslachtig. Zie fase 2+.

## Bestandsstructuur

```
index.html        app-schil + CSP
css/style.css     opmaak (responsief)
js/app.js         schermen en interactie
js/crypto.js      versleuteling (WebCrypto)
js/storage.js     bestand openen/opslaan
js/csv.js         ING/ABN-import, dubbelcheck
js/model.js       datamodel, categorieën, regels
js/finance.js     overzichten en verdeling naar rato
js/demo.js        fictieve voorbeelddata
tests/            browsertests
```

## Volgende fases

- **Fase 2:** budgetten per categorie; AI-categorisatie als fallback via Claude (alleen omschrijving en tegenpartij, API-key lokaal in de browser, CSP opent alleen `api.anthropic.com`).
- **Fase 3:** spaardoelen, herkenning van vaste lasten met saldoprognose, vermogensoverzicht.
