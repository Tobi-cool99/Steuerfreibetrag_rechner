# Freibetrag-Rechner

Web-App, mit der du ETFs, Aktien und andere Investments mit Gewinn/Verlust einträgst. Sie berechnet, wie du den **Sparer-Pauschbetrag** (1.000 € / 2.000 €) bestmöglich ausnutzt.

## Funktionen

- **Realisierte Erträge** des Jahres erfassen (Verkäufe, Ausschüttungen, Zinsen, Dividenden, Vorabpauschale)
- **Depot-Positionen** mit Stück, Ø-Einstand und aktuellem Kurs
- **CSV-Import** von Broker-Exporten (Transaktionen/Sparplan oder Depotbestand): Spalten werden automatisch erkannt, Käufe werden als FIFO-Tranchen gespeichert, Verkäufe und Ausschüttungen des Steuerjahres landen bei den realisierten Erträgen
- **Teilfreistellung** automatisch (Aktien-ETF 30 %, Mischfonds 15 %, Immobilienfonds 60/80 %), auch für Verluste
- **Verlusttöpfe**: Aktienverluste nur gegen Aktiengewinne, allgemeiner Topf gegen alles, inkl. Verlustvorträge
- **Empfehlung Gewinnmitnahme**: wie viele Stück welcher Position du verkaufen und direkt zurückkaufen solltest, um den Rest-Freibetrag zu füllen (ganze Stück oder Bruchstücke, exakt nach FIFO bei importierten Tranchen, Sicherheitspuffer, Ordergebühren)
- **Empfehlung Verlustrealisierung**: wenn der Freibetrag schon überschritten ist
- Abgeltungsteuer + Soli + optionale Kirchensteuer
- Daten lokal im Browser, Export/Import als JSON

## Nutzung

`index.html` im Browser öffnen, kein Build nötig.

## Tests

```bash
npm test
```

Rechenkern (`calc.js`) und CSV-Importer (`importer.js`) sind mit `node:test` abgedeckt (`test/`).

> Vereinfachte Berechnung, keine Steuerberatung.
