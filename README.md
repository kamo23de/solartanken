# solartanken
Web-App zur Bestimmung der optimalen Zeit der nächsten Stromtanke des eAutos

**Live:** https://kamo23de.github.io/solartanken/

## Was die App macht

- Lädt die Day-Ahead-Börsenstrompreise (EPEX Spot, Gebotszone DE-LU) für heute und – sobald veröffentlicht, meist ab ca. 13 Uhr – für morgen.
  Quelle ist die API von [Energy-Charts](https://energy-charts.info) (Fraunhofer ISE, 15-Minuten-Werte), ersatzweise [aWATTar](https://www.awattar.de).
- Zeigt die Preise als Balkendiagramm und hebt das günstigste zusammenhängende Ladefenster grün hervor.
- Gibt Ladestart, Ladedauer und Gesamtkosten der Ladung aus (plus Ladeende, Energiemenge, Ø-Preis und Vergleich mit „sofort laden“).

### Eingaben

| Feld | Standard | Bedeutung |
|---|---|---|
| Aktueller Ladezustand | 30 % | Start-SoC |
| Ziel-Ladezustand | 90 % | Ziel-SoC |
| Ladeleistung Wallbox | 11 kW | konstante Ladeleistung |
| Fahrzeug | Manuell | Marke/Modell aus [Open EV Data](https://github.com/KilowattApp/open-ev-data); setzt die nutzbare Akkukapazität und begrenzt die Ladeleistung auf die max. AC-Leistung des Autos |
| Akkukapazität (netto) | 69 kWh | bei „Manuell“ frei einstellbar; nötig, um aus dem SoC die Energiemenge zu berechnen |
| Basispreis Tarif | 20 ct/kWh | fixer Anteil, auf den der Börsenpreis addiert wird |
| Ladeverluste | 10 % | Energie aus dem Netz = Energie in den Akku / (1 − Verluste) |
| Fertig bis | – | optional: späteste Uhrzeit, zu der die Ladung fertig sein muss |
| MwSt. auf Börsenpreis | an | Börsenpreise sind netto; bei den meisten dynamischen Tarifen kommt 19 % MwSt. dazu |

Endpreis je Zeitabschnitt = Basispreis + Börsenpreis (× 1,19 bei MwSt.).
Eingaben werden lokal im Browser (localStorage) gespeichert.

### Berechnung

Ladedauer = Energie aus dem Netz / Ladeleistung. Gesucht wird das zusammenhängende Fenster dieser Länge
zwischen „jetzt“ und dem Ende der bekannten Preise (bzw. „Fertig bis“) mit den geringsten Gesamtkosten.
Angebrochene Viertelstunden/Stunden werden anteilig gerechnet. Weil der Preis abschnittsweise konstant ist,
liegt das Optimum immer dort, wo Start oder Ende auf eine Abschnittsgrenze fällt – diese Kandidaten werden alle geprüft.

## Fahrzeugdaten

`data/ev-models.json` ist ein verkleinerter Auszug aus **Open EV Data** (https://github.com/KilowattApp/open-ev-data),
lizenziert unter MIT mit Namensnennung (siehe `data/OPEN-EV-DATA-LICENSE`). Aktualisieren mit:

```bash
python3 scripts/build-ev-data.py
```

## Entwicklung

Reine statische Seite ohne Build-Schritt (Chart.js liegt unter `vendor/`).

```bash
python3 -m http.server 8000   # dann http://localhost:8000 öffnen
npm test                      # Unit-Tests der Rechenlogik (Node ≥ 20)
```

**Als App auf iPhone/iPad:** Seite in Safari öffnen → Teilen → „Zum Home-Bildschirm“. Die App startet dann im Vollbild mit eigenem Icon, funktioniert offline mit den zuletzt geladenen Preisen und passt das Layout an iPhone (Empfehlung oben, Kurzinfo-Leiste beim Scrollen) und iPad (zweispaltig) an.

Deployment: Der Workflow `.github/workflows/pages.yml` veröffentlicht `main` automatisch auf GitHub Pages
(Einstellung *Settings → Pages → Source: GitHub Actions*).
