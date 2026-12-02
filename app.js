/* UI-Logik des Freibetrag-Rechners. Rechenkern: calc.js (FBCalc). */
(function () {
  'use strict';
  const C = window.FBCalc;
  const KEY = 'fb-rechner-v1';
  const YEAR = new Date().getFullYear();

  const DEFAULT = () => ({
    settings: { veranlagung: 'einzel', kist: 0, fbAnderweitig: 0, vortragAllg: 0, vortragAktien: 0,
      gebuehr: 0, puffer: 0, bruchstuecke: false },
    realized: [],
    positions: [],
  });

  // ---------- Hilfsfunktionen ----------
  const $ = (sel, el = document) => el.querySelector(sel);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const eurFmt = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  const eur = (x) => eurFmt.format(Math.abs(x) < 0.005 ? 0 : x);
  const numFmt = (x, d = 3) => new Intl.NumberFormat('de-DE', { maximumFractionDigits: d }).format(x);
  const pct = (x) => new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 3 }).format(x);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cls = (x) => (x > 0.005 ? 'pos' : x < -0.005 ? 'neg' : '');

  /** Akzeptiert "1.234,56", "1234,56" und "1234.56". */
  function parseNum(v) {
    if (typeof v === 'number') return v;
    let s = String(v || '').trim().replace(/\s|€/g, '');
    if (!s) return 0;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : 0;
  }
  const showNum = (n) => (n ? String(n).replace('.', ',') : '');

  // ---------- Zustand ----------
  let state;
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw);
        return { ...DEFAULT(), ...d, settings: { ...DEFAULT().settings, ...(d.settings || {}) } };
      }
    } catch (e) { /* ignorieren */ }
    return DEFAULT();
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignorieren */ } }

  const typeOptions = (sel, includeRealizedOnly) => Object.entries(C.TYPES)
    .filter(([, t]) => includeRealizedOnly || !t.realizedOnly)
    .map(([k, t]) => {
      const tfs = t.tfs ? ` – TFS ${Math.round(t.tfs * 100)} %` : '';
      return `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(t.label)}${tfs}</option>`;
    }).join('');

  // ---------- Einstellungen ----------
  function renderSettings() {
    document.querySelectorAll('#settings [data-s]').forEach((el) => {
      const v = state.settings[el.dataset.s];
      if (el.type === 'checkbox') el.checked = !!v;
      else if (el.tagName === 'SELECT') el.value = String(v);
      else el.value = showNum(v);
    });
  }
  $('#settings').addEventListener('input', (ev) => {
    const el = ev.target; const k = el.dataset.s; if (!k) return;
    state.settings[k] = el.type === 'checkbox' ? el.checked
      : el.tagName === 'SELECT' ? (k === 'kist' ? parseFloat(el.value) : el.value)
      : parseNum(el.value);
    update();
  });

  // ---------- Tabellen ----------
  function realizedRow(r) {
    return `<tr data-id="${r.id}">
      <td><input data-f="name" value="${esc(r.name)}" placeholder="z. B. Ausschüttung Vanguard FTSE"></td>
      <td><select data-f="type">${typeOptions(r.type, true)}</select></td>
      <td><input data-f="amount" inputmode="decimal" value="${showNum(r.amount)}" placeholder="0,00"></td>
      <td class="num" data-c="taxable"></td>
      <td><button class="del" title="Entfernen" aria-label="Entfernen">×</button></td></tr>`;
  }
  function positionRow(p) {
    const fifo = Array.isArray(p.lots) && p.lots.length > 0;
    const n = (f, ph, ro, extra = '') => `<input class="n${extra}" data-f="${f}" inputmode="decimal" value="${showNum(ro ? +(+p[f]).toFixed(4) : p[f])}" placeholder="${ph}"${ro ? ' readonly title="Aus CSV-Import (FIFO). Zum Bearbeiten FIFO-Markierung entfernen."' : ''}>`;
    const tag = fifo ? `<button class="tag tagbtn" data-unlock title="FIFO-Tranchen verwerfen und manuell bearbeiten">FIFO · ${p.lots.length} Tranche${p.lots.length === 1 ? '' : 'n'} ✕</button>` : '';
    return `<tr data-id="${p.id}">
      <td><input data-f="name" value="${esc(p.name)}" placeholder="z. B. MSCI World">${tag}</td>
      <td><select data-f="type">${typeOptions(p.type, false)}</select></td>
      <td>${n('qty', '0', fifo)}</td><td>${n('avg', '0,00', fifo)}</td><td>${n('price', '0,00', false, p.priceCheck ? ' check' : '')}</td>
      <td class="num" data-c="value"></td><td class="num" data-c="gv"></td><td class="num" data-c="taxable"></td>
      <td><button class="del" title="Entfernen" aria-label="Entfernen">×</button></td></tr>`;
  }

  function renderTables() {
    const rb = $('#realized tbody');
    rb.innerHTML = state.realized.length ? state.realized.map(realizedRow).join('')
      : '<tr><td colspan="5" class="empty">Noch nichts realisiert – oder einfach leer lassen.</td></tr>';
    const pb = $('#positions tbody');
    pb.innerHTML = state.positions.length ? state.positions.map(positionRow).join('')
      : '<tr><td colspan="9" class="empty">Füge deine ETFs und Aktien hinzu.</td></tr>';
  }

  function bindTable(tableId, listKey) {
    const tb = $(`#${tableId} tbody`);
    tb.addEventListener('input', (ev) => {
      const tr = ev.target.closest('tr[data-id]'); const f = ev.target.dataset.f;
      if (!tr || !f) return;
      const item = state[listKey].find((x) => x.id === tr.dataset.id); if (!item) return;
      if (ev.target.readOnly) return;
      item[f] = (f === 'name' || f === 'type') ? ev.target.value : parseNum(ev.target.value);
      if (f === 'price' && item.priceCheck) { delete item.priceCheck; ev.target.classList.remove('check'); }
      update();
    });
    tb.addEventListener('click', (ev) => {
      const tr = ev.target.closest('tr[data-id]');
      if (tr && ev.target.closest('[data-unlock]')) {
        const item = state[listKey].find((x) => x.id === tr.dataset.id);
        if (item) { item.qty = C.qtyOf(item); item.avg = item.qty ? C.costOf(item) / item.qty : 0; delete item.lots; }
        renderTables(); update(); return;
      }
      if (!ev.target.classList.contains('del')) return;
      state[listKey] = state[listKey].filter((x) => x.id !== tr.dataset.id);
      renderTables(); update();
    });
  }
  bindTable('realized', 'realized');
  bindTable('positions', 'positions');

  document.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.add;
    if (k === 'realized') state.realized.push({ id: uid(), name: '', type: 'aktienetf', amount: 0 });
    else state.positions.push({ id: uid(), name: '', type: 'aktienetf', qty: 0, avg: 0, price: 0 });
    renderTables(); update();
    const rows = document.querySelectorAll(`#${k} tbody tr`);
    const first = rows[rows.length - 1]?.querySelector('input'); if (first) first.focus();
  }));

  function updateComputedCells() {
    let sumR = 0;
    for (const r of state.realized) {
      const tr = $(`#realized tr[data-id="${r.id}"]`); if (!tr) continue;
      const t = C.taxablePart(r.type, r.amount); sumR += t;
      const c = $('[data-c=taxable]', tr); c.textContent = eur(t); c.className = 'num ' + cls(t);
    }
    $('#realizedSum').textContent = state.realized.length ? `Σ steuerpfl. ${eur(sumR)}` : '';

    let sumV = 0, sumG = 0;
    for (const p of state.positions) {
      const tr = $(`#positions tr[data-id="${p.id}"]`); if (!tr) continue;
      const q = C.qtyOf(p), value = q * p.price, gv = value - C.costOf(p), t = C.taxablePart(p.type, gv);
      sumV += value; sumG += gv;
      $('[data-c=value]', tr).textContent = eur(value);
      const g = $('[data-c=gv]', tr); g.textContent = eur(gv); g.className = 'num ' + cls(gv);
      const tx = $('[data-c=taxable]', tr); tx.textContent = eur(t); tx.className = 'num ' + cls(t);
    }
    $('#posSum').textContent = state.positions.length ? `Depot ${eur(sumV)} · G/V ${eur(sumG)}` : '';
    const nCheck = state.positions.filter((p) => p.priceCheck).length;
    const pc = $('#priceCheck');
    pc.hidden = !nCheck;
    pc.innerHTML = nCheck ? `<strong>Bitte aktuelle Kurse eintragen (${nCheck} markiert)</strong>Aus der CSV wurde der letzte Kauf-/Verkaufskurs übernommen – für die Empfehlung brauchst du den heutigen Kurs.` : '';
  }

  // ---------- Ergebnis ----------
  function renderResult() {
    const s = state.settings;
    const gains = C.planGains(s, state.realized, state.positions);
    const losses = C.planLosses(s, state.realized, state.positions);
    const b = gains.base;
    const rate = C.taxRate(s.kist);
    const fbTotal = C.pauschbetrag(s);
    const other = Math.min(fbTotal, Math.max(0, s.fbAnderweitig || 0));
    const w = (x) => `${Math.max(0, Math.min(100, (x / fbTotal) * 100))}%`;

    let h = `<h2>Ergebnis ${YEAR}</h2>
      <div class="kpis">
        <div class="kpi"><div class="l">Pauschbetrag hier verfügbar</div><div class="v">${eur(b.fb)}</div></div>
        <div class="kpi"><div class="l">Bereits genutzt</div><div class="v">${eur(b.fbUsed)}</div></div>
        <div class="kpi"><div class="l">Noch frei</div><div class="v ${b.fbRemaining > 0.005 ? 'pos' : ''}">${eur(b.fbRemaining)}</div></div>
        <div class="kpi"><div class="l">Steuer bisher (${pct(rate)})</div><div class="v ${b.tax.total > 0.005 ? 'neg' : ''}">${eur(b.tax.total)}</div></div>
      </div>
      <div class="bar" role="img" aria-label="Auslastung Pauschbetrag">
        <div style="width:${w(other)};background:var(--muted);opacity:.45"></div>
        <div style="width:${w(b.fbUsed)};background:var(--seg-used)"></div>
        <div style="width:${w(gains.fbGain)};background:var(--seg-plan)"></div>
      </div>
      <div class="legend">
        ${other ? '<span><i style="background:var(--muted);opacity:.45"></i>andere Banken</span>' : ''}
        <span><i style="background:var(--seg-used)"></i>bereits genutzt</span>
        <span><i style="background:var(--seg-plan)"></i>durch Empfehlung</span>
        <span><i style="background:var(--seg-free)"></i>frei</span>
      </div>`;

    if (b.aktRest > 0.005 || b.allgRest > 0.005) {
      h += `<div class="callout info"><strong>Offene Verlusttöpfe</strong>
        ${b.allgRest > 0.005 ? `Allgemein: ${eur(b.allgRest)}. ` : ''}${b.aktRest > 0.005 ? `Aktien: ${eur(b.aktRest)}. ` : ''}
        Verluste werden <em>vor</em> dem Pauschbetrag verrechnet – um den Freibetrag zu nutzen, müssen zuerst diese Verluste mit Gewinnen „aufgefüllt“ werden. Das ist im Plan berücksichtigt.</div>`;
    }

    // Gewinne mitnehmen
    if (gains.steps.length) {
      const extraFill = gains.steps.reduce((a, x) => a + x.taxableGain, 0) - gains.fbGain;
      h += `<h3>Empfehlung: Gewinne steuerfrei realisieren</h3>
        <p class="hint" style="margin:0 0 8px">Verkaufen und direkt wieder kaufen. Der Einstandskurs steigt, künftige Steuer sinkt um ca. <strong>${eur(gains.futureTaxSaved)}</strong>.</p>
        <div class="tbl-wrap"><table>
        <thead><tr><th>Position</th><th class="num">Stück verkaufen</th><th class="num">Verkaufswert</th><th class="num">Gewinn</th><th class="num">steuerpfl.</th><th class="num">neuer Ø-Einstand</th></tr></thead><tbody>
        ${gains.steps.map((x) => `<tr><td>${esc(x.name) || '<em>ohne Name</em>'}${x.all ? ' <span class="tag">komplett</span>' : ''}</td>
          <td class="num"><strong>${numFmt(x.units)}</strong></td><td class="num">${eur(x.saleValue)}</td>
          <td class="num pos">${eur(x.gain)}</td><td class="num">${eur(x.taxableGain)}</td><td class="num">${eur(x.newAvg)}</td></tr>`).join('')}
        </tbody></table></div>`;
      if (extraFill > 0.5) h += `<p class="hint" style="margin-top:8px">Davon ${eur(extraFill)} zum Verrechnen mit offenen Verlusten.</p>`;
      if (gains.fees > 0) {
        h += gains.net > 0
          ? `<div class="callout good"><strong>Lohnt sich: +${eur(gains.net)}</strong>Künftige Steuerersparnis ${eur(gains.futureTaxSaved)} minus ${gains.steps.length * 2} Orders à ${eur(s.gebuehr)} = ${eur(gains.fees)}.</div>`
          : `<div class="callout warn"><strong>Lohnt sich kaum: ${eur(gains.net)}</strong>Gebühren (${eur(gains.fees)}) fressen die Ersparnis (${eur(gains.futureTaxSaved)}). Evtl. nur die größte Position nutzen oder Broker ohne Gebühren.</div>`;
      }
      const leftover = gains.after.fbRemaining;
      if (leftover > 1) h += `<p class="hint" style="margin-top:8px">Rest ${eur(leftover)} bleibt frei (ganze Stück${s.puffer ? ' / Puffer' : ''} oder nicht genug Gewinne im Depot).</p>`;
    } else if (b.fbRemaining > 0.005) {
      h += `<div class="callout warn"><strong>Noch ${eur(b.fbRemaining)} frei – aber keine Position im Plus</strong>Trage Positionen mit Buchgewinn ein, um den Freibetrag zu nutzen.</div>`;
    } else if (b.taxableIncome <= 0.005) {
      h += `<div class="callout good"><strong>Pauschbetrag ist voll ausgeschöpft 👍</strong>Weitere Gewinne würden versteuert.</div>`;
    }

    // Verluste realisieren
    if (b.taxableIncome > 0.005) {
      h += `<div class="callout bad"><strong>Pauschbetrag überschritten um ${eur(b.taxableIncome)}</strong>
        Abgeltungsteuer ${eur(b.tax.est)} + Soli ${eur(b.tax.soli)}${b.tax.kist ? ` + KiSt ${eur(b.tax.kist)}` : ''} = ${eur(b.tax.total)}.</div>`;
      if (losses.steps.length) {
        h += `<h3>Option: Verluste realisieren (Steuer stunden)</h3>
          <p class="hint" style="margin:0 0 8px">Verlustpositionen verkaufen &amp; zurückkaufen senkt die Steuer dieses Jahr um <strong>${eur(losses.taxSaved)}</strong>. Der Einstand sinkt dafür – es ist eine Stundung, kein endgültiger Gewinn.</p>
          <div class="tbl-wrap"><table>
          <thead><tr><th>Position</th><th class="num">Stück verkaufen</th><th class="num">Verkaufswert</th><th class="num">Verlust</th><th class="num">Steuer gespart</th></tr></thead><tbody>
          ${losses.steps.map((x) => `<tr><td>${esc(x.name) || '<em>ohne Name</em>'}${x.all ? ' <span class="tag">komplett</span>' : ''}</td>
            <td class="num"><strong>${numFmt(x.units)}</strong></td><td class="num">${eur(x.saleValue)}</td>
            <td class="num neg">${eur(-x.loss)}</td><td class="num pos">${eur(x.taxSaved)}</td></tr>`).join('')}
          </tbody></table></div>`;
      }
    }

    h += `<h3>Gut zu wissen</h3><ul class="tips">
      <li><strong>Timing:</strong> Verkäufe müssen noch ${YEAR} abgerechnet werden – nicht bis zum letzten Handelstag warten.</li>
      <li><strong>Verkauf &amp; Rückkauf</strong> am selben Tag ist in Deutschland erlaubt. Spread und Gebühren mitdenken.</li>
      <li><strong>FIFO:</strong> Die Bank verkauft die ältesten Anteile zuerst. Sind die günstiger als dein Ø-Kurs, fällt der Gewinn höher aus → Sicherheitspuffer setzen.</li>
      <li><strong>Freistellungsauftrag</strong> muss bei der Bank in passender Höhe erteilt sein, sonst wird trotzdem Steuer einbehalten (zurück nur über die Steuererklärung).</li>
      <li><strong>Vorabpauschale</strong> für ${YEAR} wird erst im Januar ${YEAR + 1} fällig und zählt zum Freibetrag des neuen Jahres.</li>
      <li>Verluste aus Einzelaktien lassen sich nur mit Aktiengewinnen verrechnen; ETF-Verluste mit allem.</li>
    </ul>`;

    $('#result').innerHTML = h;
  }

  function update() { save(); updateComputedCells(); renderResult(); }

  // ---------- CSV-Import ----------
  const I = window.FBImport;
  let csv = null; // { header, rows, map, preview }

  function csvLoad(text) {
    const { rows } = I.parseCSV(text);
    if (rows.length < 2) { csvMsg('Keine Datenzeilen gefunden.'); return; }
    csv = { header: rows[0], rows: rows.slice(1), map: I.guessMapping(rows[0]), year: YEAR, types: {} };
    renderCsvMapping(); csvPreview();
  }
  function csvMsg(t) { const el = $('#csvPanel'); el.hidden = false; el.innerHTML = `<div class="callout warn">${esc(t)}</div>`; }

  function renderCsvMapping() {
    const opts = (sel) => '<option value="-1">— keine —</option>' + csv.header.map((h, i) =>
      `<option value="${i}"${i === sel ? ' selected' : ''}>${esc(h || `Spalte ${i + 1}`)}</option>`).join('');
    const fields = I.FIELDS.filter(([k]) => csv.map.mode === 'tx' ? k !== 'cur' : !['date', 'type', 'fee'].includes(k));
    $('#csvPanel').hidden = false;
    $('#csvPanel').innerHTML = `
      <div class="grid" style="margin-top:14px">
        <label>Inhalt der Datei
          <select id="csvMode"><option value="tx"${csv.map.mode === 'tx' ? ' selected' : ''}>Transaktionen (Käufe, Sparplan, Verkäufe …)</option>
          <option value="bestand"${csv.map.mode === 'bestand' ? ' selected' : ''}>Depotbestand (eine Zeile je Position)</option></select></label>
        ${csv.map.mode === 'tx' ? `<label>Steuerjahr<input id="csvYear" inputmode="numeric" value="${csv.year}"></label>` : ''}
        ${fields.map(([k, label]) => `<label>${esc(label)}<select data-map="${k}">${opts(csv.map[k])}</select></label>`).join('')}
      </div>
      <p class="hint" style="margin:10px 0 0">${csv.rows.length} Zeilen erkannt. Spalten sind automatisch zugeordnet – bei Bedarf korrigieren.</p>
      <div id="csvPreview"></div>`;
  }

  function csvPreview() {
    const r = I.build(csv.rows, csv.map, csv.year);
    r.positions.forEach((p) => {
      const ex = findExisting(p);
      if (!csv.types[p.key]) csv.types[p.key] = ex ? ex.type : p.type;
    });
    csv.result = r;
    const inc = r.realized.filter((x) => x.kind === 'income'), sales = r.realized.filter((x) => x.kind === 'sale');
    const sum = (a) => a.reduce((t, x) => t + x.amount, 0);
    $('#csvPreview').innerHTML = `
      ${r.warnings.length ? `<div class="callout warn"><strong>Hinweise</strong>${r.warnings.slice(0, 6).map(esc).join('<br>')}${r.warnings.length > 6 ? `<br>… und ${r.warnings.length - 6} weitere` : ''}</div>` : ''}
      <h3>Vorschau: ${r.positions.length} Position${r.positions.length === 1 ? '' : 'en'}</h3>
      ${r.positions.length ? `<div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Art</th><th class="num">Stück</th><th class="num">Ø Einstand</th><th class="num">Tranchen</th><th class="num">Kurs</th></tr></thead><tbody>
        ${r.positions.map((p) => `<tr><td>${esc(p.name)}${findExisting(p) ? ' <span class="tag">aktualisiert</span>' : ''}<div class="sub">${esc(p.isin || '')}</div></td>
          <td><select data-ptype="${esc(p.key)}">${typeOptions(csv.types[p.key], false)}</select></td>
          <td class="num">${numFmt(p.qty, 4)}</td><td class="num">${eur(p.avg)}</td><td class="num">${p.lots.length}</td>
          <td class="num">${p.price ? eur(p.price) : '–'}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="hint">Keine Positionen erkannt – Spaltenzuordnung prüfen.</p>'}
      ${csv.map.mode === 'tx' ? `<label class="check" style="margin-top:12px"><input type="checkbox" id="csvRealized" ${r.realized.length ? 'checked' : 'disabled'}>
        Realisierte Erträge ${csv.year} übernehmen: ${sales.length} Verkäufe (${eur(sum(sales))}), ${inc.length} Ausschüttungen/Zinsen (${eur(sum(inc))})</label>
        <p class="hint" style="margin:4px 0 0">Ersetzt früher importierte Einträge. Manuell eingetragene bleiben – Doppelungen ggf. löschen.</p>` : ''}
      <div class="btn-row"><button class="primary" id="csvApply"${r.positions.length || r.realized.length ? '' : ' disabled'}>Übernehmen</button><button id="csvCancel">Abbrechen</button></div>`;
  }

  function findExisting(p) {
    return state.positions.find((x) => (p.isin && x.isin && x.isin.toUpperCase() === p.isin.toUpperCase())
      || (x.name && p.name && x.name.trim().toLowerCase() === p.name.trim().toLowerCase()));
  }

  function csvApply() {
    const r = csv.result;
    const typeByKey = {};
    for (const p of r.positions) {
      const type = csv.types[p.key] || p.type;
      typeByKey[p.key] = type;
      const ex = findExisting(p);
      const keepPrice = ex && +ex.price > 0 && !p.priceFromCsv;
      const np = {
        id: ex ? ex.id : uid(), name: (ex && ex.name) || p.name, isin: p.isin, type,
        qty: p.qty, avg: p.avg, price: keepPrice ? ex.price : p.price,
      };
      if (csv.map.mode === 'tx') np.lots = p.lots;
      if (!keepPrice && !p.priceFromCsv) np.priceCheck = true;
      if (ex) state.positions[state.positions.indexOf(ex)] = np; else state.positions.push(np);
    }
    const box = $('#csvRealized');
    if (box && box.checked) {
      state.realized = state.realized.filter((x) => x.src !== 'csv');
      const fmtD = (d) => (d ? d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'UTC' }) : '');
      for (const x of r.realized) {
        const t = typeByKey[x.key] || I.guessType(x.name);
        const type = x.kind === 'income' && (t === 'aktie' || t === 'sonstige') ? 'zinsdiv' : t;
        state.realized.push({ id: uid(), src: 'csv', type, amount: Math.round(x.amount * 100) / 100,
          name: `${x.kind === 'sale' ? 'Verkauf' : 'Ertrag'} ${x.name} ${fmtD(x.date)}`.trim() });
      }
    }
    if (r.positions.some((p) => Math.abs(p.qty - Math.round(p.qty)) > 1e-6)) { state.settings.bruchstuecke = true; renderSettings(); }
    csvClose();
    renderTables(); update();
    $('#positions').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function csvClose() { csv = null; $('#csvPanel').hidden = true; $('#csvPanel').innerHTML = ''; $('#csvText').value = ''; }

  $('#csvFileBtn').addEventListener('click', () => $('#csvFile').click());
  $('#csvFile').addEventListener('change', async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    const buf = await f.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf); // ältere Excel-/Bank-Exporte
    csvLoad(text); ev.target.value = '';
  });
  $('#csvPasteBtn').addEventListener('click', () => {
    const t = $('#csvText').value.trim();
    if (t) csvLoad(t); else { $('#csvText').hidden = false; $('#csvText').focus(); }
  });
  $('#csvPanel').addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.id === 'csvMode') { csv.map.mode = el.value; renderCsvMapping(); csvPreview(); }
    else if (el.id === 'csvYear') { csv.year = parseInt(el.value, 10) || YEAR; csvPreview(); }
    else if (el.dataset.map) { csv.map[el.dataset.map] = parseInt(el.value, 10); csv.types = {}; csvPreview(); }
    else if (el.dataset.ptype) csv.types[el.dataset.ptype] = el.value;
  });
  $('#csvPanel').addEventListener('click', (ev) => {
    if (ev.target.id === 'csvApply') csvApply();
    if (ev.target.id === 'csvCancel') csvClose();
  });

  // ---------- Import / Export ----------
  $('#btnExport').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `freibetrag-${YEAR}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#btnImport').addEventListener('click', () => $('#fileImport').click());
  $('#fileImport').addEventListener('change', async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      state = { ...DEFAULT(), ...d, settings: { ...DEFAULT().settings, ...(d.settings || {}) } };
      state.realized = (state.realized || []).map((x) => ({ ...x, id: x.id || uid() }));
      state.positions = (state.positions || []).map((x) => ({ ...x, id: x.id || uid() }));
      renderAll();
    } catch (e) { $('#btnImport').textContent = 'Datei ungültig'; setTimeout(() => { $('#btnImport').textContent = 'Import'; }, 2500); }
    ev.target.value = '';
  });
  /** Zweistufige Bestätigung ohne confirm() (funktioniert auch in Sandboxes). */
  function armed(btn, question, action, needed = () => true) {
    const label = btn.textContent; let timer = null;
    btn.addEventListener('click', () => {
      if (!needed() || btn.dataset.armed) {
        clearTimeout(timer); delete btn.dataset.armed; btn.textContent = label; action(); return;
      }
      btn.dataset.armed = '1'; btn.textContent = question;
      timer = setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; }, 4000);
    });
  }
  const hasData = () => state.realized.length > 0 || state.positions.length > 0;
  armed($('#btnReset'), 'Wirklich alles löschen?', () => { state = DEFAULT(); renderAll(); });
  armed($('#btnDemo'), 'Eingaben ersetzen?', loadDemo, hasData);
  $('#btnCopy').addEventListener('click', async () => {
    const b = $('#btnCopy'), old = b.textContent;
    try { await navigator.clipboard.writeText(JSON.stringify(state)); b.textContent = 'Kopiert ✓'; }
    catch (e) { b.textContent = 'Kopieren nicht möglich'; }
    setTimeout(() => { b.textContent = old; }, 2000);
  });

  function loadDemo() {
    state = DEFAULT();
    state.realized = [
      { id: uid(), name: 'Ausschüttungen Vanguard FTSE All-World', type: 'aktienetf', amount: 310 },
      { id: uid(), name: 'Vorabpauschale (Jan.)', type: 'aktienetf', amount: 95 },
      { id: uid(), name: 'Tagesgeld-Zinsen', type: 'zinsdiv', amount: 180 },
      { id: uid(), name: 'Verkauf Einzelaktie XY', type: 'aktie', amount: -120 },
    ];
    state.positions = [
      { id: uid(), name: 'MSCI World', type: 'aktienetf', qty: 120, avg: 82.5, price: 112.4 },
      { id: uid(), name: 'Emerging Markets', type: 'aktienetf', qty: 300, avg: 31.2, price: 33.9 },
      { id: uid(), name: 'Global Aggregate Bond', type: 'sonstfonds', qty: 150, avg: 5.6, price: 5.1 },
      { id: uid(), name: 'Einzelaktie ABC', type: 'aktie', qty: 25, avg: 40, price: 46 },
    ];
    renderAll();
  }

  function renderAll() { renderSettings(); renderTables(); update(); }

  let firstVisit = true;
  try { firstVisit = localStorage.getItem(KEY) === null; } catch (e) { /* ignorieren */ }
  state = load();
  if (firstVisit) loadDemo(); else renderAll();
})();
