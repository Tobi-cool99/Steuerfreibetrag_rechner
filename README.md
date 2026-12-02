# Freibetrag-Rechner

Web-App, mit der du ETFs, Aktien und andere Investments mit Gewinn/Verlust einträgst. Sie berechnet, wie du den **Sparer-Pauschbetrag** (1.000 € / 2.000 €) bestmöglich ausnutzt.

## Funktionen

- **Realisierte Erträge** des Jahres erfassen (Verkäufe, Ausschüttungen, Zinsen, Dividenden, Vorabpauschale)
- **Depot-Positionen** mit Stück, Ø-Einstand und aktuellem Kurs
- **Teilfreistellung** automatisch (Aktien-ETF 30 %, Mischfonds 15 %, Immobilienfonds 60/80 %), auch für Verluste
- **Verlusttöpfe**: Aktienverluste nur gegen Aktiengewinne, allgemeiner Topf gegen alles, inkl. Verlustvorträge
- **Empfehlung Gewinnmitnahme**: wie viele Stück welcher Position du verkaufen und direkt zurückkaufen solltest, um den Rest-Freibetrag zu füllen (ganze Stück oder Bruchstücke, Sicherheitspuffer, Ordergebühren)
- **Empfehlung Verlustrealisierung**: wenn der Freibetrag schon überschritten ist
- Abgeltungsteuer + Soli + optionale Kirchensteuer
- Daten lokal im Browser, Export/Import als JSON

## Nutzung

`index.html` im Browser öffnen, kein Build nötig.

## Tests

```bash
npm test
```

Der Rechenkern steckt in `calc.js` und ist mit `node:test` abgedeckt (`test/calc.test.js`).

> Vereinfachte Berechnung, keine Steuerberatung.
