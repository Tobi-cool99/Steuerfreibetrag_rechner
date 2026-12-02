const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../calc.js');

const S = (o = {}) => Object.assign({ veranlagung: 'einzel', kist: 0, bruchstuecke: false }, o);
const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

test('Teilfreistellung Aktien-ETF 30 %', () => {
  near(C.taxablePart('aktienetf', 1000), 700);
  near(C.taxablePart('aktienetf', -1000), -700);
  near(C.taxablePart('aktie', 1000), 1000);
});

test('Steuersatz 26,375 % bzw. mit KiSt 9 %', () => {
  near(C.taxRate(0), 0.26375, 1e-9);
  near(C.taxRate(0.09), 0.27995, 1e-4);
});

test('Pauschbetrag einzeln / zusammen / anderweitig genutzt', () => {
  assert.equal(C.freibetragVerfuegbar(S()), 1000);
  assert.equal(C.freibetragVerfuegbar(S({ veranlagung: 'zusammen' })), 2000);
  assert.equal(C.freibetragVerfuegbar(S({ fbAnderweitig: 300 })), 700);
});

test('Aktienverluste verrechnen nur mit Aktiengewinnen', () => {
  const r = C.summarize([
    { type: 'aktie', amount: -500 },
    { type: 'aktienetf', amount: 1000 }, // 700 steuerpflichtig
  ], S());
  near(r.aktRest, 500);
  near(r.income, 700);
  near(r.fbRemaining, 300);
});

test('Allgemeine Verluste verrechnen auch mit Aktiengewinnen', () => {
  const r = C.summarize([
    { type: 'aktie', amount: 800 },
    { type: 'sonstige', amount: -300 },
  ], S());
  near(r.income, 500);
});

test('Gewinnplan schöpft Freibetrag aus, ohne ihn zu überschreiten', () => {
  const pos = [{ id: 'a', name: 'World', type: 'aktienetf', qty: 100, avg: 80, price: 100 }];
  const plan = C.planGains(S(), [{ type: 'zinsdiv', amount: 200 }], pos);
  // Rest 800 € steuerpfl. → 800 / 0,7 = 1142,86 € roh → 57,14 Stück → 57 Stück
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].units, 57);
  assert.ok(plan.after.taxableIncome <= C.EPS);
  near(plan.after.fbUsed, 200 + 57 * 20 * 0.7);
});

test('Gewinnplan mit Bruchstücken trifft Freibetrag fast exakt', () => {
  const pos = [{ id: 'a', type: 'aktienetf', qty: 100, avg: 80, price: 100 }];
  const plan = C.planGains(S({ bruchstuecke: true }), [], pos);
  near(plan.after.fbUsed, 1000, 0.1);
  assert.ok(plan.after.taxableIncome <= C.EPS);
});

test('Gewinnplan nutzt mehrere Positionen', () => {
  const pos = [
    { id: 'a', type: 'aktienetf', qty: 100, avg: 80, price: 100 }, // 14 € steuerpfl./Stück
    { id: 'b', type: 'aktie', qty: 50, avg: 10, price: 20 },        // max 500 €
  ];
  const plan = C.planGains(S(), [], pos);
  assert.equal(plan.steps.length, 2);
  assert.equal(plan.steps[0].id, 'b'); // höherer Gewinnanteil je € Verkauf zuerst
  assert.ok(plan.after.fbUsed >= 985 && plan.after.fbUsed <= 1000);
});

test('Sicherheitspuffer wird freigehalten', () => {
  const pos = [{ id: 'a', type: 'aktie', qty: 1000, avg: 10, price: 11 }];
  const plan = C.planGains(S({ puffer: 50 }), [], pos);
  near(plan.after.fbUsed, 950);
});

test('Kein Gewinnplan, wenn Freibetrag schon voll', () => {
  const pos = [{ id: 'a', type: 'aktie', qty: 1000, avg: 10, price: 11 }];
  const plan = C.planGains(S(), [{ type: 'zinsdiv', amount: 1500 }], pos);
  assert.equal(plan.steps.length, 0);
});

test('Verlustplan senkt Steuer auf 0', () => {
  const realized = [{ type: 'zinsdiv', amount: 1500 }]; // 500 über FB
  const pos = [{ id: 'l', type: 'aktienetf', qty: 100, avg: 50, price: 40 }]; // -7 steuerpfl./Stück
  const plan = C.planLosses(S(), realized, pos);
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].units, 72); // 500/7 = 71,4 → 72
  assert.ok(plan.after.taxableIncome <= C.EPS);
  near(plan.taxSaved, 500 * 0.26375);
});

test('Einzelaktien-Verlust hilft nicht gegen Zinsen', () => {
  const plan = C.planLosses(S(), [{ type: 'zinsdiv', amount: 1500 }],
    [{ id: 'l', type: 'aktie', qty: 100, avg: 50, price: 40 }]);
  assert.equal(plan.steps.length, 0);
});

test('Offener Aktienverlust wird vorrangig mit Aktiengewinn gefüllt', () => {
  const pos = [
    { id: 'etf', type: 'aktienetf', qty: 1000, avg: 10, price: 20 },
    { id: 'akt', type: 'aktie', qty: 1000, avg: 10, price: 11 },
  ];
  const plan = C.planGains(S(), [{ type: 'aktie', amount: -300 }], pos);
  assert.equal(plan.steps[0].id, 'akt');
  assert.equal(plan.steps[0].units, 1000);
  assert.ok(plan.after.fbUsed >= 993 && plan.after.fbUsed <= 1000); // ganze Stück → kleiner Rest
  near(plan.after.aktRest, 0);
});
