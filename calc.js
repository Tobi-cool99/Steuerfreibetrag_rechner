/*
 * Rechenkern für den Freibetrags-Rechner.
 * Läuft im Browser (window.FBCalc) und in Node (module.exports) – dadurch testbar.
 *
 * Vereinfachtes deutsches Modell (Stand 2026):
 *  - Sparer-Pauschbetrag 1.000 € (Einzel) / 2.000 € (Zusammenveranlagung)
 *  - Abgeltungsteuer 25 % + Soli 5,5 % (+ optional Kirchensteuer 8/9 %)
 *  - Teilfreistellung für Investmentfonds (auch auf Verluste)
 *  - Zwei Verlusttöpfe: Aktienverluste nur gegen Aktiengewinne,
 *    allgemeiner Topf gegen alles. Verlustverrechnung vor dem Pauschbetrag.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FBCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TYPES = {
    aktienetf:   { label: 'Aktien-ETF / Aktienfonds',          tfs: 0.30, topf: 'allg' },
    mischfonds:  { label: 'Mischfonds (≥ 25 % Aktien)',         tfs: 0.15, topf: 'allg' },
    immofonds:   { label: 'Immobilienfonds',                    tfs: 0.60, topf: 'allg' },
    immoausland: { label: 'Immobilienfonds (Auslandsfokus)',    tfs: 0.80, topf: 'allg' },
    sonstfonds:  { label: 'Sonstiger Fonds/ETF (Anleihen, Geldmarkt …)', tfs: 0, topf: 'allg' },
    aktie:       { label: 'Einzelaktie',                        tfs: 0,    topf: 'aktien' },
    sonstige:    { label: 'Anleihe, Zertifikat, Derivat …',     tfs: 0,    topf: 'allg' },
    zinsdiv:     { label: 'Zinsen / Dividenden (Einzelaktien)', tfs: 0,    topf: 'allg', realizedOnly: true },
  };

  const EPS = 0.005;

  const num = (x) => (Number.isFinite(+x) ? +x : 0);
  const pos = (x) => Math.max(0, num(x));

  function typeOf(t) { return TYPES[t] || TYPES.sonstige; }

  /** Steuerpflichtiger Anteil eines Ertrags/Verlusts nach Teilfreistellung. */
  function taxablePart(type, amount) {
    return num(amount) * (1 - typeOf(type).tfs);
  }

  /** Abgeltungsteuer inkl. Soli und ggf. Kirchensteuer (k = 0, 0.08, 0.09). */
  function taxOn(income, kist) {
    if (!(income > 0)) return { est: 0, soli: 0, kist: 0, total: 0 };
    const k = num(kist);
    const est = income / (4 + k); // § 32d Abs. 1 EStG, ohne Quellensteuer
    const soli = est * 0.055;
    const ks = est * k;
    return { est, soli, kist: ks, total: est + soli + ks };
  }

  function taxRate(kist) { return taxOn(1, kist).total; }

  function pauschbetrag(s) { return s && s.veranlagung === 'zusammen' ? 2000 : 1000; }

  function freibetragVerfuegbar(s) {
    return Math.max(0, pauschbetrag(s) - pos(s.fbAnderweitig));
  }

  /** Verrechnet alle realisierten Posten eines Jahres. */
  function summarize(entries, s) {
    let aktG = 0, aktV = 0, allg = 0;
    for (const e of entries) {
      const v = taxablePart(e.type, e.amount);
      if (typeOf(e.type).topf === 'aktien') {
        if (v >= 0) aktG += v; else aktV -= v;
      } else {
        allg += v;
      }
    }
    const aktNet = aktG - aktV - pos(s.vortragAktien);
    const aktRest = Math.max(0, -aktNet);           // Aktienverlusttopf (Vortrag ins nächste Jahr)
    const sum = Math.max(0, aktNet) + allg - pos(s.vortragAllg);
    const allgRest = Math.max(0, -sum);             // allgemeiner Verlusttopf
    const income = Math.max(0, sum);                // Kapitalerträge nach Verlustverrechnung
    const fb = freibetragVerfuegbar(s);
    const fbUsed = Math.min(fb, income);
    const taxableIncome = income - fbUsed;
    return {
      aktG, aktV, allg, aktRest, allgRest, income,
      fb, fbUsed, fbRemaining: fb - fbUsed,
      taxableIncome, tax: taxOn(taxableIncome, s.kist),
    };
  }

  const decimals = (s) => (s.bruchstuecke ? 3 : 0);
  const floorTo = (x, d) => { const f = 10 ** d; return Math.floor(x * f + 1e-9) / f; };
  const ceilTo = (x, d) => { const f = 10 ** d; return Math.ceil(x * f - 1e-9) / f; };

  /** Größtes u in [0, max] mit pred(u) (pred monoton: true → false). */
  function searchMax(max, d, pred) {
    if (pred(max)) return max;
    let lo = 0, hi = max;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (pred(mid)) lo = mid; else hi = mid;
    }
    return floorTo(lo, d);
  }

  /** Kleinstes u in [0, max] mit pred(u) (pred monoton: false → true, pred(max) = true). */
  function searchMin(max, d, pred) {
    let lo = 0, hi = max;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (pred(mid)) hi = mid; else lo = mid;
    }
    return Math.min(max, ceilTo(hi, d));
  }

  function validPositions(positions) {
    return positions.filter((p) =>
      num(p.qty) > 0 && num(p.price) > 0 && TYPES[p.type] && !TYPES[p.type].realizedOnly);
  }

  /**
   * Gewinnmitnahme-Plan: welche Positionen (teil)verkaufen und direkt
   * zurückkaufen, damit der restliche Pauschbetrag genau ausgeschöpft wird.
   */
  function planGains(s, realized, positions) {
    const base = summarize(realized, s);
    // Sicherheitspuffer reduziert nur das Planungsziel
    const sPlan = Object.assign({}, s, { fbAnderweitig: pos(s.fbAnderweitig) + pos(s.puffer) });
    const d = decimals(s);

    const cands = validPositions(positions)
      .filter((p) => num(p.price) > num(p.avg))
      .map((p) => {
        const g = num(p.price) - num(p.avg);
        return { p, g, score: (g * (1 - typeOf(p.type).tfs)) / num(p.price) };
      });

    cands.sort((a, b) => {
      // Offene Aktienverluste können nur Aktiengewinne aufnehmen → Einzelaktien zuerst
      if (base.aktRest > EPS) {
        const ax = a.p.type === 'aktie', bx = b.p.type === 'aktie';
        if (ax !== bx) return ax ? -1 : 1;
      }
      return b.score - a.score; // wenig Verkaufsvolumen pro € Freibetrag
    });

    const extra = [];
    const steps = [];
    let cur = summarize(realized, sPlan);
    for (const c of cands) {
      const qty = num(c.p.qty);
      const sim = (u) => summarize(realized.concat(extra, [{ type: c.p.type, amount: u * c.g }]), sPlan);
      const u = searchMax(qty, d, (x) => sim(x).taxableIncome <= EPS);
      if (!(u > 0)) continue;
      const amount = u * c.g;
      extra.push({ type: c.p.type, amount });
      const next = summarize(realized.concat(extra), sPlan);
      steps.push({
        id: c.p.id, name: c.p.name, type: c.p.type,
        units: u, all: u >= qty,
        saleValue: u * num(c.p.price),
        gain: amount,
        taxableGain: taxablePart(c.p.type, amount),
        fbUsed: next.fbUsed - cur.fbUsed,
        newAvg: ((qty - u) * num(c.p.avg) + u * num(c.p.price)) / qty,
      });
      cur = next;
    }

    const after = summarize(realized.concat(extra), s);
    const fbGain = after.fbUsed - base.fbUsed;
    const orders = steps.length * 2; // Verkauf + Rückkauf
    const fees = orders * pos(s.gebuehr);
    const futureTaxSaved = fbGain * taxRate(s.kist);
    return { base, after, steps, fbGain, fees, futureTaxSaved, net: futureTaxSaved - fees };
  }

  /**
   * Verlustrealisierung: Ist der Freibetrag überschritten, Verlustpositionen
   * so weit verkaufen, dass keine Steuer mehr anfällt.
   */
  function planLosses(s, realized, positions) {
    const base = summarize(realized, s);
    const d = decimals(s);
    const steps = [];
    if (base.taxableIncome <= EPS) return { base, after: base, steps, taxSaved: 0, fees: 0 };

    const cands = validPositions(positions)
      .filter((p) => num(p.price) < num(p.avg))
      .map((p) => {
        const l = num(p.avg) - num(p.price);
        return { p, l, score: (l * (1 - typeOf(p.type).tfs)) / num(p.price) };
      })
      .sort((a, b) => b.score - a.score);

    const extra = [];
    let cur = base;
    for (const c of cands) {
      if (cur.taxableIncome <= EPS) break;
      const qty = num(c.p.qty);
      const sim = (u) => summarize(realized.concat(extra, [{ type: c.p.type, amount: -u * c.l }]), s);
      const all = sim(qty);
      if (all.taxableIncome >= cur.taxableIncome - EPS) continue; // z. B. Aktienverlust ohne Aktiengewinn
      const u = all.taxableIncome <= EPS ? searchMin(qty, d, (x) => sim(x).taxableIncome <= EPS) : qty;
      if (!(u > 0)) continue;
      extra.push({ type: c.p.type, amount: -u * c.l });
      const next = summarize(realized.concat(extra), s);
      steps.push({
        id: c.p.id, name: c.p.name, type: c.p.type,
        units: u, all: u >= qty,
        saleValue: u * num(c.p.price),
        loss: u * c.l,
        taxableLoss: taxablePart(c.p.type, u * c.l),
        taxSaved: cur.tax.total - next.tax.total,
      });
      cur = next;
    }
    const fees = steps.length * 2 * pos(s.gebuehr);
    return { base, after: cur, steps, taxSaved: base.tax.total - cur.tax.total, fees };
  }

  return {
    TYPES, EPS, taxablePart, taxOn, taxRate, pauschbetrag, freibetragVerfuegbar,
    summarize, planGains, planLosses,
  };
});
