const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../importer.js');
const C = require('../calc.js');

const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

test('Zahlenformate', () => {
  assert.equal(I.parseNumber('1.234,56'), 1234.56);
  assert.equal(I.parseNumber('1,234.56'), 1234.56);
  assert.equal(I.parseNumber('-12,5 €'), -12.5);
  assert.equal(I.parseNumber('0.123456'), 0.123456);
  assert.equal(I.parseNumber('(50,00)'), -50);
});

test('Datumsformate', () => {
  assert.equal(I.parseDate('15.03.2026').toISOString().slice(0, 10), '2026-03-15');
  assert.equal(I.parseDate('2026-03-15T10:00:00Z').toISOString().slice(0, 10), '2026-03-15');
});

test('CSV mit Semikolon und Anführungszeichen', () => {
  const { delim, rows } = I.parseCSV('﻿Datum;Name;Betrag\n01.02.2026;"iShares; Core";"1.000,00"\n');
  assert.equal(delim, ';');
  assert.deepEqual(rows[1], ['01.02.2026', 'iShares; Core', '1.000,00']);
});

const SPARPLAN = `Datum;Typ;Wertpapier;ISIN;Stück;Kurs;Betrag;Gebühr
01.02.2025;Sparplan;iShares Core MSCI World UCITS ETF;IE00B4L5Y983;2;80,00;160,00;0
01.03.2025;Sparplan;iShares Core MSCI World UCITS ETF;IE00B4L5Y983;2;90,00;180,00;0
01.04.2025;Sparplan;iShares Core MSCI World UCITS ETF;IE00B4L5Y983;2;100,00;200,00;0
15.05.2026;Verkauf;iShares Core MSCI World UCITS ETF;IE00B4L5Y983;1;110,00;110,00;1,00
20.06.2026;Ausschüttung;Vanguard FTSE All-World;IE00B3RBWM25;;;25,50;
01.07.2026;Einzahlung;;;;;500,00;
10.07.2026;Kauf;Apple Inc.;US0378331005;3;150,00;450,00;1,00`;

test('Spaltenzuordnung wird erraten', () => {
  const { rows } = I.parseCSV(SPARPLAN);
  const m = I.guessMapping(rows[0]);
  assert.equal(m.mode, 'tx');
  assert.equal(rows[0][m.date], 'Datum');
  assert.equal(rows[0][m.type], 'Typ');
  assert.equal(rows[0][m.name], 'Wertpapier');
  assert.equal(rows[0][m.qty], 'Stück');
  assert.equal(rows[0][m.price], 'Kurs');
  assert.equal(rows[0][m.amount], 'Betrag');
  assert.equal(rows[0][m.fee], 'Gebühr');
});

test('Sparplan → FIFO-Tranchen und realisierte Erträge', () => {
  const { rows } = I.parseCSV(SPARPLAN);
  const r = I.build(rows.slice(1), I.guessMapping(rows[0]), 2026);
  const world = r.positions.find((p) => p.isin === 'IE00B4L5Y983');
  assert.equal(world.qty, 5);
  // FIFO: 1 Stück aus erster Tranche (80) verkauft
  assert.deepEqual(world.lots.map((l) => [l.qty, l.price]), [[1, 80], [2, 90], [2, 100]]);
  assert.equal(world.type, 'aktienetf');
  const apple = r.positions.find((p) => p.isin === 'US0378331005');
  assert.equal(apple.type, 'aktie');
  near(apple.avg, 150 + 1 / 3); // Gebühr erhöht Einstand
  const sale = r.realized.find((x) => x.kind === 'sale');
  near(sale.amount, 110 - 1 - 80);
  const inc = r.realized.find((x) => x.kind === 'income');
  near(inc.amount, 25.5);
  assert.ok(r.warnings.some((w) => /ignoriert/.test(w)));
});

test('Depotbestand-CSV', () => {
  const csv = 'Name,ISIN,Anzahl,Einstandskurs,Aktueller Kurs\nMSCI World ETF,IE00B4L5Y983,10.5,80.12,101.30\n';
  const { rows } = I.parseCSV(csv);
  const m = I.guessMapping(rows[0]);
  assert.equal(m.mode, 'bestand');
  const r = I.build(rows.slice(1), m, 2026);
  assert.equal(r.positions[0].qty, 10.5);
  near(r.positions[0].avg, 80.12);
  near(r.positions[0].price, 101.3);
});

test('FIFO-Gewinnplan nutzt älteste (günstigste) Tranchen zuerst', () => {
  const p = { id: 'x', type: 'aktie', price: 100, lots: [{ qty: 10, price: 50 }, { qty: 10, price: 95 }] };
  // Ø-Kurs wäre 72,5 → mit Ø 36 Stück; FIFO: erste 10 Stück = 500 €, dann 5 €/Stück → 20 Stück = 550 €
  near(C.gainAt(p, 20), 550);
  const plan = C.planGains({ veranlagung: 'einzel' }, [], [p]);
  assert.equal(plan.steps[0].units, 20);
  near(plan.after.fbUsed, 550);
});

test('FIFO-Gewinnplan stoppt in einer Tranche', () => {
  const p = { id: 'x', type: 'aktie', price: 100, lots: [{ qty: 30, price: 50 }, { qty: 10, price: 60 }] };
  const plan = C.planGains({ veranlagung: 'einzel' }, [], [p]);
  assert.equal(plan.steps[0].units, 20); // 20 × 50 € = 1000 €
  near(plan.after.fbUsed, 1000);
});

test('FIFO-Verlustplan', () => {
  const p = { id: 'x', type: 'sonstfonds', price: 40, lots: [{ qty: 10, price: 50 }, { qty: 10, price: 30 }] };
  const plan = C.planLosses({ veranlagung: 'einzel' }, [{ type: 'zinsdiv', amount: 1050 }], [p]);
  assert.equal(plan.steps[0].units, 5); // 5 × −10 € = −50 €
  assert.ok(plan.after.taxableIncome <= C.EPS);
});

test('Unlesbares Datum wird gemeldet statt still verworfen', () => {
  const { rows } = I.parseCSV('Datum;Typ;Name;Betrag\n15,03,2026;Ausschüttung;ETF;10\n');
  const r = I.build(rows.slice(1), I.guessMapping(rows[0]), 2026);
  assert.ok(r.warnings.some((w) => /unlesbarem Datum/.test(w)));
});
