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

  // ---------- Positionen mit FIFO-Tranchen ----------
  // Eine Position hat entweder `lots` ([{qty, price}], älteste zuerst) oder qty + avg.

  function lotsOf(p) {
    if (Array.isArray(p.lots) && p.lots.length) {
      return p.lots.filter((l) => num(l.qty) > 0).map((l) => ({ qty: num(l.qty), price: num(l.price) }));
    }
    return num(p.qty) > 0 ? [{ qty: num(p.qty), price: num(p.avg) }] : [];
  }
  function qtyOf(p) { return lotsOf(p).reduce((a, l) => a + l.qty, 0); }
  function costOf(p) { return lotsOf(p).reduce((a, l) => a + l.qty * l.price, 0); }

  /** Gewinn (roh) beim Verkauf von u Stück nach FIFO. */
  function gainAt(p, u) {
    const price = num(p.price);
    let g = 0, left = u;
    for (const l of lotsOf(p)) {
      if (left <= 1e-12) break;
      const t = Math.min(left, l.qty);
      g += t * (price - l.price);
      left -= t;
    }
    return g;
  }

  /** Lineare Abschnitte der FIFO-Gewinnkurve G(u). */
  function segments(p) {
    const price = num(p.price);
    let u0 = 0, g0 = 0;
    return lotsOf(p).map((l) => {
      const seg = { u0, g0, q: l.qty, slope: price - l.price };
      u0 += l.qty; g0 += l.qty * seg.slope;
      return seg;
    });
  }

  /** Extremwerte der Gewinnkurve an den Tranchengrenzen. */
  function extremes(p) {
    let gMax = 0, uMax = 0, gMin = 0, uMin = 0;
    for (const s of segments(p)) {
      const u = s.u0 + s.q, g = s.g0 + s.q * s.slope;
      if (g > gMax) { gMax = g; uMax = u; }
      if (g < gMin) { gMin = g; uMin = u; }
    }
    return { gMax, uMax, gMin, uMin };
  }

  /** Größtes u mit G(u) ≤ A. */
  function maxUnitsAtMost(p, A, d) {
    const total = qtyOf(p);
    let best = 0;
    for (const s of segments(p)) {
      const gEnd = s.g0 + s.q * s.slope;
      if (s.g0 <= A + 1e-9) {
        best = Math.max(best, s.slope <= 0 ? s.u0 + s.q : s.u0 + Math.min(s.q, (A - s.g0) / s.slope));
      } else if (gEnd <= A + 1e-9) {
        best = Math.max(best, s.u0 + s.q);
      }
    }
    if (best >= total - 1e-9) return total;
    let u = floorTo(best, d);
    const step = 10 ** -d;
    for (let i = 0; i < 10000 && u > 0 && gainAt(p, u) > A + 1e-6; i++) u = floorTo(u - step, d);
    return Math.max(0, u);
  }

  /** Kleinstes u mit G(u) ≤ A (A < 0), oder null. */
  function minUnitsAtMost(p, A, d) {
    const total = qtyOf(p);
    let found = null;
    for (const s of segments(p)) {
      if (s.g0 <= A + 1e-9) { found = s.u0; break; }
      if (s.slope < 0 && s.g0 + s.q * s.slope <= A + 1e-9) { found = s.u0 + (A - s.g0) / s.slope; break; }
    }
    if (found === null) return null;
    let u = Math.min(total, ceilTo(found, d));
    const step = 10 ** -d;
    for (let i = 0; i < 10000 && u < total && gainAt(p, u) > A + 1e-6; i++) u = Math.min(total, ceilTo(u + step, d));
    return u;
  }

  /** Größtes a in [lo, hi] mit pred(a); pred(lo) = true, monoton true → false. */
  function searchAmount(lo, hi, pred) {
    if (pred(hi)) return hi;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (pred(mid)) lo = mid; else hi = mid;
    }
    return lo;
  }

  function validPositions(positions) {
    return positions.filter((p) =>
      qtyOf(p) > 0 && num(p.price) > 0 && TYPES[p.type] && !TYPES[p.type].realizedOnly);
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
      .map((p) => {
        const ex = extremes(p);
        return { p, ex, score: (ex.gMax * (1 - typeOf(p.type).tfs)) / (ex.uMax * num(p.price) || 1) };
      })
      .filter((c) => c.ex.gMax > EPS);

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
      const p = c.p;
      const ok = (a) => summarize(realized.concat(extra, [{ type: p.type, amount: a }]), sPlan).taxableIncome <= EPS;
      if (!ok(0)) break;
      const A = searchAmount(0, c.ex.gMax, ok);
      const u = maxUnitsAtMost(p, A, d);
      const amount = gainAt(p, u);
      if (!(u > 0) || amount <= EPS) continue;
      extra.push({ type: p.type, amount });
      const next = summarize(realized.concat(extra), sPlan);
      const qty = qtyOf(p);
      steps.push({
        id: p.id, name: p.name, type: p.type,
        units: u, all: u >= qty - 1e-9,
        saleValue: u * num(p.price),
        gain: amount,
        taxableGain: taxablePart(p.type, amount),
        fbUsed: next.fbUsed - cur.fbUsed,
        newAvg: (costOf(p) + amount) / qty,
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
      .map((p) => {
        const ex = extremes(p);
        return { p, ex, score: (-ex.gMin * (1 - typeOf(p.type).tfs)) / (ex.uMin * num(p.price) || 1) };
      })
      .filter((c) => c.ex.gMin < -EPS)
      .sort((a, b) => b.score - a.score);

    const extra = [];
    let cur = base;
    for (const c of cands) {
      if (cur.taxableIncome <= EPS) break;
      const p = c.p;
      const sim = (a) => summarize(realized.concat(extra, [{ type: p.type, amount: a }]), s).taxableIncome;
      const all = sim(c.ex.gMin);
      if (all >= cur.taxableIncome - EPS) continue; // z. B. Aktienverlust ohne Aktiengewinn
      let u;
      if (all <= EPS) {
        const A = searchAmount(c.ex.gMin, 0, (a) => sim(a) <= EPS);
        u = minUnitsAtMost(p, A, d);
      } else {
        u = c.ex.uMin;
      }
      if (!(u > 0)) continue;
      const amount = gainAt(p, u);
      extra.push({ type: p.type, amount });
      const next = summarize(realized.concat(extra), s);
      steps.push({
        id: p.id, name: p.name, type: p.type,
        units: u, all: u >= qtyOf(p) - 1e-9,
        saleValue: u * num(p.price),
        loss: -amount,
        taxableLoss: taxablePart(p.type, -amount),
        taxSaved: cur.tax.total - next.tax.total,
      });
      cur = next;
    }
    const fees = steps.length * 2 * pos(s.gebuehr);
    return { base, after: cur, steps, taxSaved: base.tax.total - cur.tax.total, fees };
  }

  return {
    TYPES, EPS, taxablePart, taxOn, taxRate, pauschbetrag, freibetragVerfuegbar,
    summarize, planGains, planLosses, lotsOf, qtyOf, costOf, gainAt,
  };
});
