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
    const n = (f, ph) => `<input class="n" data-f="${f}" inputmode="decimal" value="${showNum(p[f])}" placeholder="${ph}">`;
    return `<tr data-id="${p.id}">
      <td><input data-f="name" value="${esc(p.name)}" placeholder="z. B. MSCI World"></td>
      <td><select data-f="type">${typeOptions(p.type, false)}</select></td>
      <td>${n('qty', '0')}</td><td>${n('avg', '0,00')}</td><td>${n('price', '0,00')}</td>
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
      item[f] = (f === 'name' || f === 'type') ? ev.target.value : parseNum(ev.target.value);
      update();
    });
    tb.addEventListener('click', (ev) => {
      if (!ev.target.classList.contains('del')) return;
      const tr = ev.target.closest('tr[data-id]');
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
      const value = p.qty * p.price, gv = p.qty * (p.price - p.avg), t = C.taxablePart(p.type, gv);
      sumV += value; sumG += gv;
      $('[data-c=value]', tr).textContent = eur(value);
      const g = $('[data-c=gv]', tr); g.textContent = eur(gv); g.className = 'num ' + cls(gv);
      const tx = $('[data-c=taxable]', tr); tx.textContent = eur(t); tx.className = 'num ' + cls(t);
    }
    $('#posSum').textContent = state.positions.length ? `Depot ${eur(sumV)} · G/V ${eur(sumG)}` : '';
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
