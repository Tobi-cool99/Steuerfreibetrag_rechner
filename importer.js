/*
 * CSV-Import für Broker-Exporte (Transaktionen oder Depotbestand).
 * Läuft im Browser (window.FBImport) und in Node (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FBImport = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Zahl aus deutschem oder englischem Format ("1.234,56", "1,234.56", "-12,5 €"). */
  function parseNumber(v) {
    if (typeof v === 'number') return v;
    let s = String(v == null ? '' : v).trim().replace(/[\s €$£%]|EUR|USD/gi, '');
    if (!s) return NaN;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
    if (lc >= 0 && ld >= 0) {
      s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (lc >= 0) {
      s = s.replace(/,/g, (m, i) => (i === lc ? '.' : ''));
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? (neg ? -n : n) : NaN;
  }

  /** Datum aus ISO, deutschem (TT.MM.JJJJ) oder TT/MM/JJJJ-Format. */
  function parseDate(v) {
    const s = String(v || '').trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
    m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})/);
    if (m) {
      let y = +m[3]; if (y < 100) y += 2000;
      return new Date(Date.UTC(y, m[2] - 1, +m[1]));
    }
    return null;
  }

  function detectDelimiter(text) {
    const line = (text.split(/\r?\n/).find((l) => l.trim()) || '');
    const counts = [';', ',', '\t', '|'].map((d) => [d, line.split(d).length - 1]);
    counts.sort((a, b) => b[1] - a[1]);
    return counts[0][1] > 0 ? counts[0][0] : ';';
  }

  /** CSV-Parser mit Anführungszeichen-Unterstützung. */
  function parseCSV(text, delim) {
    text = String(text || '').replace(/^﻿/, '');
    delim = delim || detectDelimiter(text);
    const rows = [];
    let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
        } else field += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return { delim, rows: rows.filter((r) => r.some((f) => f.trim() !== '')) };
  }

  // Je Feld: Muster in absteigender Priorität (erstes Muster, das eine freie Spalte trifft, gewinnt)
  const FIELDS = [
    ['date',   'Datum',             [/^datum$|^date$/, /schlusstag|handelstag|buchungstag|valuta/, /datum|date|zeit|time/]],
    ['isin',   'ISIN / WKN',        [/isin/, /wkn/, /symbol|ticker/]],
    ['fee',    'Gebühr',            [/geb(ü|ue)hr|fee/, /provision|commission|kosten/]],
    ['cur',    'Kurs aktuell',      [/(aktuell|current|market|markt|letzter|last).*(kurs|preis|price)|(kurs|preis|price).*(aktuell|current)/]],
    ['qty',    'Stück',             [/st(ü|ue)ck|anzahl|menge|shares|quantity|qty|nominal|anteile|units/]],
    ['price',  'Kurs / Einstand',   [/einstand|kaufkurs|avg|durchschnitt/, /kurs|preis|price/]],
    ['amount', 'Betrag',            [/betrag|amount/, /summe|total|gesamt/, /^wert$|^value$|wert \(|wert in/]],
    ['type',   'Typ / Transaktion', [/^(typ|type|art)$/, /transaktion|transaction|vorgang|buchungsart|aktion|action|ordertyp|kategorie|category/]],
    ['name',   'Name',              [/^name$|bezeichnung|wertpapier/, /name|titel|instrument|security|produkt|asset|description/]],
  ];

  /** Rät die Spaltenzuordnung aus der Kopfzeile. */
  function guessMapping(header) {
    const h = header.map((x) => String(x || '').trim().toLowerCase());
    const used = new Set();
    const map = {};
    for (const [key, , patterns] of FIELDS) {
      map[key] = -1;
      for (const re of patterns) {
        const i = h.findIndex((x, j) => !used.has(j) && re.test(x));
        if (i >= 0) { map[key] = i; used.add(i); break; }
      }
    }
    map.mode = map.date >= 0 || map.type >= 0 ? 'tx' : 'bestand';
    return map;
  }

  function classify(typeStr, qty) {
    const t = String(typeStr || '').toLowerCase();
    if (/vorab/.test(t)) return 'income';
    if (/dividend|aussch(ü|ue)tt|distribution|ertrag|zins|interest|coupon|kupon/.test(t)) return 'income';
    if (/verkauf|sell|sale|abgang|ausbuchung|ver(ä|ae)u(ß|ss)erung/.test(t)) return 'sell';
    if (/kauf|buy|spar|saving|purchase|zugang|einbuchung|einlieferung/.test(t)) return 'buy';
    if (t.trim()) return 'skip';
    return qty < 0 ? 'sell' : 'buy';
  }

  /** Sinnvolle Standard-Art aus dem Namen raten (vom Nutzer änderbar). */
  function guessType(name, isin) {
    const n = String(name || '').toLowerCase();
    if (/bond|anleihe|treasury|aggregate|govt|government|corporate|geldmarkt|money market|overnight|€str|estr|renten|t-bill|floating|cash/.test(n)) return 'sonstfonds';
    if (/multi.?asset|mischfonds|allocation|balanced/.test(n)) return 'mischfonds';
    if (/\betc\b|xetra-gold|physical gold|physisches gold/.test(n)) return 'sonstige';
    if (/etf|ucits|msci|ftse|s&p|stoxx|nasdaq|\bdax\b|index|ishares|vanguard|xtrackers|amundi|spdr|lyxor|invesco|wisdomtree|vaneck|fonds|fund/.test(n)) return 'aktienetf';
    if (/^(ie|lu)/i.test(String(isin || ''))) return 'aktienetf';
    return 'aktie';
  }

  const cell = (r, i) => (i >= 0 && i < r.length ? String(r[i]).trim() : '');
  const keyOf = (isin, name) => (isin ? isin.toUpperCase() : String(name || '').trim().toLowerCase());

  /**
   * Baut Positionen (mit FIFO-Tranchen) und realisierte Erträge des Steuerjahres.
   * rows: Datenzeilen ohne Kopfzeile.
   */
  function build(rows, map, year) {
    const warnings = [];
    const pos = new Map();
    const realized = [];
    const get = (k) => {
      if (!pos.has(k.key)) pos.set(k.key, { key: k.key, name: k.name, isin: k.isin, lots: [], lastPrice: 0, curPrice: 0, buys: 0 });
      const p = pos.get(k.key);
      if (!p.name && k.name) p.name = k.name;
      return p;
    };

    if (map.mode === 'bestand') {
      rows.forEach((r, i) => {
        const name = cell(r, map.name), isin = cell(r, map.isin);
        const qty = parseNumber(cell(r, map.qty));
        let avg = parseNumber(cell(r, map.price));
        if (!(avg > 0) && map.amount >= 0) avg = parseNumber(cell(r, map.amount)) / qty;
        if (!(name || isin) || !(qty > 0)) { warnings.push(`Zeile ${i + 2} übersprungen (Name/Stück fehlt).`); return; }
        const p = get({ key: keyOf(isin, name), name, isin });
        p.lots.push({ qty, price: avg > 0 ? avg : 0 });
        const cur = parseNumber(cell(r, map.cur));
        if (cur > 0) p.curPrice = cur;
      });
    } else {
      const txs = [];
      let skipped = 0, badDates = 0;
      rows.forEach((r, i) => {
        const name = cell(r, map.name), isin = cell(r, map.isin);
        const rawQty = parseNumber(cell(r, map.qty));
        const kind = classify(cell(r, map.type), rawQty);
        if (kind === 'skip') { skipped++; return; }
        const qty = Math.abs(rawQty) || 0;
        const amount = Math.abs(parseNumber(cell(r, map.amount))) || 0;
        let price = Math.abs(parseNumber(cell(r, map.price))) || 0;
        if (!(price > 0) && qty > 0 && amount > 0) price = amount / qty;
        const fee = Math.abs(parseNumber(cell(r, map.fee))) || 0;
        const date = map.date >= 0 ? parseDate(cell(r, map.date)) : null;
        if (!(name || isin)) { warnings.push(`Zeile ${i + 2}: kein Name/ISIN – übersprungen.`); return; }
        if (map.date >= 0 && !date) { badDates++; return; }
        if (kind !== 'income' && !(qty > 0 && price > 0)) { warnings.push(`Zeile ${i + 2}: Stück oder Kurs fehlt – übersprungen.`); return; }
        txs.push({ i, name, isin, kind, qty, price, amount: amount || qty * price, fee, date });
      });
      if (badDates) warnings.push(`${badDates} Zeile(n) mit unlesbarem Datum übersprungen – Datumsspalte prüfen.`);
      if (skipped) warnings.push(`${skipped} Zeile(n) ohne Kauf/Verkauf/Ertrag ignoriert (z. B. Einzahlungen, Steuern).`);

      const anyDate = txs.some((t) => t.date);
      txs.sort((a, b) => ((a.date ? a.date.getTime() : 0) - (b.date ? b.date.getTime() : 0)) || a.i - b.i);
      const inYear = (t) => (t.date ? t.date.getUTCFullYear() === year : !anyDate);

      for (const t of txs) {
        const p = get({ key: keyOf(t.isin, t.name), name: t.name, isin: t.isin });
        if (t.kind === 'buy') {
          p.lots.push({ qty: t.qty, price: (t.qty * t.price + t.fee) / t.qty });
          p.lastPrice = t.price; p.buys++;
        } else if (t.kind === 'sell') {
          let left = t.qty, cost = 0;
          while (left > 1e-9 && p.lots.length) {
            const l = p.lots[0], take = Math.min(left, l.qty);
            cost += take * l.price; l.qty -= take; left -= take;
            if (l.qty <= 1e-9) p.lots.shift();
          }
          if (left > 1e-9) warnings.push(`${p.name || p.isin}: Verkauf von mehr Stück als gekauft (fehlen ältere Käufe im Export?).`);
          p.lastPrice = t.price;
          if (inYear(t)) realized.push({ key: p.key, name: p.name || p.isin, kind: 'sale', amount: t.qty * t.price - t.fee - cost - (left > 1e-9 ? left * t.price : 0), date: t.date });
        } else if (inYear(t)) {
          realized.push({ key: p.key, name: p.name || p.isin, kind: 'income', amount: t.amount, date: t.date });
        }
      }
    }

    const positions = [...pos.values()]
      .map((p) => {
        const lots = p.lots.filter((l) => l.qty > 1e-9).map((l) => ({ qty: +l.qty.toFixed(6), price: l.price }));
        const qty = lots.reduce((a, l) => a + l.qty, 0);
        const cost = lots.reduce((a, l) => a + l.qty * l.price, 0);
        return {
          key: p.key, name: p.name || p.isin, isin: p.isin, lots, qty, avg: qty ? cost / qty : 0,
          price: p.curPrice || p.lastPrice || 0, priceFromCsv: !!p.curPrice,
          type: guessType(p.name, p.isin),
        };
      })
      .filter((p) => p.qty > 1e-9);

    return { positions, realized, warnings };
  }

  return { parseNumber, parseDate, detectDelimiter, parseCSV, guessMapping, classify, guessType, build, FIELDS };
});
