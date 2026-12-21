# Huishoudboekje

Inzicht in de inkomsten en uitgaven van twee partners. Het is een statische web-app zonder server en zonder dependencies. Alle data staat in één versleuteld bestand dat jullie zelf delen via OneDrive, iCloud of Dropbox.

## Functies

**Basis**
- Versleuteld databestand (`.hhb`): AES-256-GCM, sleutel via PBKDF2-SHA256 (600.000 iteraties)
- Import van ING (CSV, NL/EN) en ABN AMRO (TXT/TAB), met herkenning van dubbele transacties bij overlappende exports
- Handmatige invoer van transacties
- Categorieën met regels; een handmatige keuze wordt onthouden als regel
- Overboekingen tussen eigen rekeningen (ook naar sparen) tellen niet als inkomen of uitgave
- Overzicht per maand of jaar: inkomsten, uitgaven, spaarquote, uitgaven per categorie, trend over 12 maanden
- Verdeling naar rato van netto-inkomen: inleg op de gezamenlijke rekening plus gedeelde uitgaven van eigen rekeningen
- Automatisch vergrendelen na inactiviteit

**Slim**
- **Opgevallen:** een feed met wat aandacht verdient. Een budget dat overschreden wordt of dreigt te worden, een abonnement dat duurder is geworden, een nieuw terugkerend bedrag, een mogelijk dubbele afschrijving, een salaris dat later is dan normaal, een saldo dat onder je grens dreigt te komen, uitschieters per categorie, de spaarquote, een openstaande verrekening, doelen die achterlopen en verouderde imports. Weggeklikte meldingen blijven weg.
- **Lopende maand:** "op weg naar" in plaats van een vals tekort vóór de salarisdag, met wat nog verwacht wordt en wat je per dag vrij kunt besteden.
- **Budgetten:** voorstellen op basis van de mediaan van de laatste 6 maanden. Per categorie zie je het verbruik, de verwachting aan het eind van de maand (vaste lasten plus je uitgaventempo), een tempostreep voor de dag van de maand en het bedrag per dag dat je nog kunt uitgeven.
- **Vaste lasten en abonnementen:** de app herkent terugkerende inkomsten en uitgaven (wekelijks tot jaarlijks), ook als het bedrag wisselt. Hij ziet prijswijzigingen en abonnementen die gestopt zijn.
- **Vooruit:** een saldoprognose voor 30 tot 90 dagen per rekening, met het laagste punt en de posten die het veroorzaken. Daarnaast een agenda voor de komende 31 dagen.
- **Spaardoelen:** het maandbedrag dat nodig is om op tijd klaar te zijn, de verwachte einddatum in het huidige tempo, en voor gezamenlijke doelen de verdeling naar rato. Een doel kan aan een spaarrekening gekoppeld zijn of handmatig bijgehouden worden.
- **Vermogen:** rekeningen, beleggingen (met import van een DeGiro-portefeuille-CSV), pensioen, woning en schulden. Je ziet het verloop over 12 maanden en de verdeling per persoon.
- **Maand afsluiten:** samen in vijf stappen controleren, bespreken en verrekenen. De verrekening leg je vast, zodat het openstaande saldo goed doorloopt.
- **Transacties:** notities, tags (bijvoorbeeld `#vakantie-italie` met een totaaloverzicht) en splitsen over meerdere categorieën.
- **Saldo uit bankexport:** het saldo na de laatste mutatie wordt bij de import overgenomen.
- **Claude (optioneel):** categorievoorstellen voor transacties die de regels niet herkennen, vragen stellen over jullie geldzaken en een samenvatting bij het afsluiten van de maand. Er gaan alleen gemaskeerde omschrijvingen of totalen naar Claude, met "Partner A/B" in plaats van namen.
- **Installeerbaar (PWA):** zet de app op het beginscherm; hij werkt ook offline. Er wordt nooit data gecachet.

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
- **Content-Security-Policy** in `index.html`: alleen eigen scripts, als enige verbinding naar buiten `api.anthropic.com` (alleen gebruikt als je Claude aanzet), en Trusted Types tegen script-injectie.
- De Claude-API-sleutel staat in het versleutelde bestand, niet los in de browser. Zet een maandlimiet op de sleutel in de Claude Console.
- Tekst uit bankbestanden wordt alleen via `textContent` getoond, nooit als HTML.
- `noindex`, zodat zoekmachines de pagina niet opnemen.

## Werken op de telefoon

- **Chrome of Edge op desktop:** opent het bestand in je OneDrive-map en schrijft er direct naar terug.
- **Safari en iPhone:** je kiest het bestand via "Bestaand bestand openen". Bij "Opslaan" wordt een nieuwe versie gedownload, die je zelf terugzet in de gedeelde map. Voor bekijken prima, voor veel invoeren omslachtig.
- **Op het beginscherm:** in Safari via Deel → Zet op beginscherm. Daarna opent hij als een eigen app.

## Bestandsstructuur

```
index.html        app-schil + CSP
css/style.css     opmaak (responsief)
manifest.webmanifest, sw.js, icons/   installeerbare app
js/app.js         schil, overzicht, transacties, import, instellingen
js/ui.js          gedeelde staat en bouwstenen
js/views/         budget, vooruit, doelen, vermogen, maand afsluiten, inzichten, Claude
js/crypto.js      versleuteling (WebCrypto)
js/storage.js     bestand openen/opslaan
js/csv.js         ING/ABN/DeGiro-import, dubbelcheck, saldo's
js/model.js       datamodel, migratie, categorieën, regels
js/finance.js     overzichten en verdeling naar rato
js/recurring.js   herkenning vaste lasten en abonnementen
js/forecast.js    saldoprognose
js/budget.js      budgetten en voorstellen
js/goals.js       spaardoelen
js/networth.js    vermogen
js/insights.js    slimme meldingen en maandverwachting
js/ai.js          Claude-koppeling (optioneel)
js/demo.js        fictieve voorbeelddata
tests/            browsertests
```
