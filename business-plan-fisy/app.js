/* Interface du prévisionnel financier au format FISY. Dépend de engine.js et exemple.js. */
{
  'use strict';
  const E = window.FisyEngine;
  const EX = window.FisyExemple;
  const N = E.N;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const range = n => Array.from({ length: n }, (_, i) => i);
  const Y5 = range(5);

  // ---------- formats ----------
  const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
  const nf2 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
  const r0 = v => { const x = Math.round(v || 0); return x === 0 ? 0 : x; };
  const eur = v => nf0.format(r0(v));
  const keur = v => {
    const a = Math.abs(v || 0);
    if (a >= 1e6) return nf2.format(v / 1e6) + ' M€';
    if (a >= 1e4) return nf0.format(r0(v / 1000)) + ' k€';
    return eur(v) + ' €';
  };
  const pc = v => nf1.format((v || 0) * 100) + ' %';
  const cls = v => (v < -0.5 ? ' class="neg"' : '');
  const fnum = v => String(+(+v || 0).toFixed(4)).replace('.', ',');
  const parseNum = s => {
    const x = parseFloat(String(s).replace(/[\s  €%]/g, '').replace(',', '.'));
    return isFinite(x) ? x : 0;
  };
  const moisFmt = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' });
  const moisLong = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });

  // ---------- état ----------
  let plan = null;
  let planId = '';
  let result = null;
  let year = 0;
  let dirty = false;
  let lastSave = '';
  let history = [];
  let future = [];
  let before = null;
  let fillBase = '';
  let downloads = null;
  const inClaude = !!(window.claude && window.claude.use);
  const store = { col: null, ready: false, writing: false, pending: new Set(), failed: false };

  const dateMois = m => {
    const [y, mo] = plan.debut.split('-').map(Number);
    return new Date(y, mo - 1 + m, 1);
  };
  const lblMois = m => moisFmt.format(dateMois(m));
  const lblMoisLong = m => moisLong.format(dateMois(m));
  const anLbl = y => 'Année ' + (y + 1);
  const anSpan = y => lblMois(y * 12) + ' – ' + lblMois(y * 12 + 11);
  const newId = () => 'p-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  // ---------- chemins dans le plan ----------
  const getP = k => k.split('.').reduce((o, x) => (o == null ? o : o[x]), plan);
  const setP = (k, v) => {
    const ks = k.split('.');
    let o = plan;
    for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    o[ks[ks.length - 1]] = v;
  };
  const sumYear = base => {
    const a = getP(base) || [];
    let s = 0;
    for (let m = year * 12; m < year * 12 + 12; m++) s += +a[m] || 0;
    return s;
  };

  // ---------- champs ----------
  const fid = k => 'f-' + k.replace(/\./g, '-');
  function show(v, t) {
    if (t === 't' || t === 's' || t === 'm') return v ?? '';
    if (t === 'g') return v ? fnum(v) : '';
    if (t === 'p') return fnum(Math.round((v || 0) * 1e6) / 1e4);
    return fnum(v);
  }
  function inp(k, t, o = {}) {
    const typ = t === 'm' ? 'month' : 'text';
    const im = t === 't' || t === 'm' ? '' : ' inputmode="decimal" autocomplete="off"';
    const c = o.cls || (t === 't' ? 'txt' : t === 'g' ? 'cell' : 'num');
    return `<input type="${typ}" id="${fid(k)}" data-k="${k}" data-t="${t}"${o.r ? ' data-r="1"' : ''}${im} class="${c}" value="${esc(show(getP(k), t))}" aria-label="${esc(o.label || '')}"${o.ph ? ` placeholder="${esc(o.ph)}"` : ''}>`;
  }
  const unit = (k, t, u, label) => `<span class="unit">${inp(k, t, { label })}<span>${u}</span></span>`;
  const chk = (k, label) => `<input type="checkbox" id="${fid(k)}" data-k="${k}" data-t="b"${getP(k) ? ' checked' : ''} aria-label="${esc(label)}">`;
  const sel = (k, opts, label, r) => {
    const v = String(getP(k));
    return `<select id="${fid(k)}" data-k="${k}" data-t="s"${r ? ' data-r="1"' : ''} aria-label="${esc(label)}">${opts.map(([val, txt]) => `<option value="${esc(val)}"${String(val) === v ? ' selected' : ''}>${esc(txt)}</option>`).join('')}</select>`;
  };
  const del = (k, label) => `<button type="button" class="del" data-act="del" data-k="${k}" aria-label="Supprimer ${esc(label)}">Supprimer</button>`;
  const live = (key, html) => `<span data-live="${key}">${html}</span>`;
  const field = (label, html) => `<label>${esc(label)}${html}</label>`;

  function yearBar() {
    return `<div class="years" role="group" aria-label="Année affichée">${Y5.map(y => `<button type="button" data-act="year" data-y="${y}" aria-pressed="${y === year}">${anLbl(y)}<small>${anSpan(y)}</small></button>`).join('')}</div>`;
  }

  // Grille mensuelle : une ligne par série de 60 mois, 12 mois visibles à la fois
  function grid(id, rows, title) {
    const m0 = year * 12;
    const head = `<tr><th class="lab">${esc(title)}</th>${range(12).map(i => `<th>${lblMois(m0 + i)}</th>`).join('')}<th>Total ${anLbl(year).toLowerCase()}</th></tr>`;
    const body = rows.map(r => `<tr data-base="${r.base}"><td class="lab"><div class="lc"><span>${r.label}</span><button type="button" class="mini" data-act="fill" data-base="${r.base}" data-label="${esc(r.lab)}" aria-label="Remplir la ligne ${esc(r.lab)}">Remplir</button></div></td>${range(12).map(i => `<td>${inp(`${r.base}.${m0 + i}`, 'g', { label: `${r.lab}, ${lblMois(m0 + i)}` })}</td>`).join('')}<td class="tot" data-sum="${r.base}">${eur(sumYear(r.base))}</td></tr>`).join('');
    return `<div class="scroll"><table class="grid" id="${id}"><thead>${head}</thead><tbody>${body || `<tr><td class="lab" colspan="14">Aucune ligne pour l'instant.</td></tr>`}</tbody></table></div>`;
  }

  // ---------- tableaux de résultats ----------
  const anHead = () => Y5.map(anLbl);
  function specCR() {
    const c = result.annuel.cr;
    return {
      id: 'cr', sheet: 'Compte de résultat', title: 'Compte de résultat prévisionnel (€ HT)', head: anHead(), rows: [
        { l: "Chiffre d'affaires (CA)", v: c.ca, c: 'tot' },
        { l: 'Achats et charges de production', v: c.achats },
        { l: 'Marge brute', v: c.margeBrute, c: 'tot' },
        { l: 'en % du CA', v: c.pctMargeBrute, f: 'pct', c: 'pct' },
        { l: 'Charges externes', v: c.chargesExternes },
        { l: 'Valeur ajoutée (VA)', v: c.valeurAjoutee, c: 'tot' },
        { l: 'en % du CA', v: c.pctVA, f: 'pct', c: 'pct' },
        { l: 'Impôts et taxes', v: c.impotsTaxes },
        { l: "Subventions d'exploitation", v: c.subventions },
        { l: 'Charges de personnel', v: c.personnel },
        { l: "Excédent brut d'exploitation (EBE)", v: c.ebe, c: 'tot' },
        { l: 'en % du CA', v: c.pctEBE, f: 'pct', c: 'pct' },
        { l: 'Dotations aux amortissements', v: c.dotations },
        { l: "Résultat d'exploitation", v: c.resultatExploitation, c: 'tot' },
        { l: 'en % du CA', v: c.pctREx, f: 'pct', c: 'pct' },
        { l: 'Charges financières', v: c.chargesFinancieres },
        { l: 'Résultat courant avant impôt', v: c.resultatCourant, c: 'tot' },
        { l: 'en % du CA', v: c.pctRC, f: 'pct', c: 'pct' },
        { l: 'Reports déficitaires', v: c.reportsDeficitaires },
        { l: 'Impôt sur les sociétés (IS)', v: c.is },
        { l: 'Résultat net', v: c.resultatNet, c: 'tot big' },
        { l: 'en % du CA', v: c.pctRN, f: 'pct', c: 'pct' }
      ]
    };
  }
  function specPF() {
    const p = result.annuel.pf;
    return {
      id: 'pf', sheet: 'Plan de financement', title: 'Plan de financement (€)', head: anHead(), rows: [
        { l: 'Emplois', c: 'sec' },
        { l: 'Variation du besoin en fonds de roulement', v: p.varBfr },
        { l: 'Investissements', v: p.investissement },
        { l: 'Investissements par apport en nature', v: p.apportNature },
        { l: 'Investissements en crédit-bail', v: p.creditBail },
        { l: 'Remboursement des prêts bancaires', v: p.rembPrets },
        { l: 'Remboursement des comptes courants', v: p.rembComptesCourants },
        { l: 'Remboursement des avances remboursables', v: p.rembAvances },
        { l: "Capacité d'autofinancement négative", v: p.cafNegative },
        { l: 'Total des emplois', v: p.totalEmplois, c: 'tot' },
        { l: 'Ressources', c: 'sec' },
        { l: 'Capital des fondateurs', v: p.capitalFondateurs },
        { l: 'Capital des investisseurs', v: p.capitalInvestisseurs },
        { l: 'Apports en nature', v: p.apportNature },
        { l: "Comptes courants d'associés", v: p.comptesCourants },
        { l: 'Total des (quasi) fonds propres', v: p.quasiFondsPropres, c: 'tot' },
        { l: 'Prêts bancaires court terme', v: p.pretCT },
        { l: 'Prêts bancaires moyen et long terme', v: p.pretLT },
        { l: 'Crédit-bail', v: p.creditBail },
        { l: 'Avances et prêts remboursables', v: p.avances },
        { l: 'Subventions', v: p.subventions },
        { l: "Capacité d'autofinancement positive", v: p.cafPositive },
        { l: "Dette d'impôt sur les sociétés", v: p.detteIS },
        { l: 'Total des ressources', v: p.totalRessources, c: 'tot' },
        { l: 'Solde', c: 'sec' },
        { l: 'Excédent de la période (ressources − emplois)', v: p.excedent },
        { l: 'Excédent en début de période', v: p.excedentDebut },
        { l: 'Excédent cumulé', v: p.excedentCumule, c: 'tot big' }
      ]
    };
  }
  function specBilan() {
    const b = result.annuel.bilan;
    return {
      id: 'bilan', sheet: 'Bilans', title: "Bilans prévisionnels en fin d'année (€)", head: anHead(), rows: [
        { l: 'Actif', c: 'sec' },
        { l: 'Immobilisations brutes', v: b.immoBrut },
        { l: 'Amortissements cumulés', v: b.amortissements },
        { l: 'Total actif immobilisé (net)', v: b.actifImmobilise, c: 'tot' },
        { l: 'Stocks', v: b.stocks },
        { l: 'Créances clients', v: b.creancesClients },
        { l: 'Créances de TVA', v: b.creancesTVA },
        { l: 'Trésorerie', v: b.tresorerie },
        { l: 'Total actif circulant', v: b.actifCirculant, c: 'tot' },
        { l: 'Total actif', v: b.totalActif, c: 'tot big' },
        { l: 'Passif', c: 'sec' },
        { l: 'Capital', v: b.capital },
        { l: "Comptes courants d'associés", v: b.comptesCourants },
        { l: 'Réserves et résultats', v: b.reserves },
        { l: 'Total capitaux propres', v: b.capitauxPropres, c: 'tot' },
        { l: 'Prêts et avances', v: b.prets },
        { l: 'Dettes fournisseurs', v: b.dettesFournisseurs },
        { l: 'Dette de TVA', v: b.detteTVA },
        { l: 'Dette fiscale (IS)', v: b.detteFiscale },
        { l: 'Total dettes', v: b.dettes, c: 'tot' },
        { l: 'Total passif', v: b.totalPassif, c: 'tot big' }
      ]
    };
  }
  function specSynth() {
    const a = result.annuel, c = a.cr;
    return {
      id: 'synth', sheet: 'Synthèse', title: 'Synthèse sur cinq ans', head: anHead(), rows: [
        { l: "Chiffre d'affaires", v: c.ca, c: 'tot' },
        { l: 'Croissance du CA', v: c.ca.map((v, y) => (y && c.ca[y - 1] ? v / c.ca[y - 1] - 1 : 0)), f: 'pct', c: 'pct' },
        { l: 'Taux de marge brute', v: c.pctMargeBrute, f: 'pct', c: 'pct' },
        { l: 'Point mort (CA minimum)', v: a.pointMort },
        { l: "Excédent brut d'exploitation", v: c.ebe },
        { l: 'Résultat net', v: c.resultatNet, c: 'tot' },
        { l: "Capacité d'autofinancement", v: a.caf },
        { l: 'Besoin en fonds de roulement maximal', v: a.bfrMax },
        { l: "Trésorerie en fin d'année", v: a.bilan.tresorerie, c: 'tot' },
        { l: 'Effectif moyen (ETP)', v: a.etp, f: 'dec' }
      ]
    };
  }
  function specTreso(all) {
    const m = result.mensuel, e = m.enc, d = m.dec;
    const ms = all ? range(N) : range(12).map(i => year * 12 + i);
    const pick = a => ms.map(i => a[i]);
    const rows = [
      { l: 'Solde en début de mois', v: m.soldeDebut, c: 'tot', agg: 'first' },
      { l: 'Encaissements', c: 'sec' },
      { l: "Chiffre d'affaires encaissé (HT)", v: e.caEnc },
      { l: 'TVA encaissée', v: e.tvaCollectee },
      { l: 'Remboursement de TVA', v: e.rembTva },
      { l: 'Capital des fondateurs', v: e.capitalFondateurs },
      { l: 'Capital des investisseurs', v: e.capitalInvestisseurs },
      { l: 'Prêts bancaires court terme', v: e.pretCT },
      { l: 'Prêts bancaires moyen et long terme', v: e.pretLT },
      { l: 'Subventions', v: e.subventions },
      { l: "Comptes courants d'associés", v: e.comptesCourants },
      { l: 'Avances remboursables', v: e.avances },
      { l: 'Total des encaissements', v: m.totalEnc, c: 'tot' },
      { l: 'Décaissements', c: 'sec' },
      { l: 'Variation de stocks', v: d.stocks },
      { l: 'Achats et services décaissés', v: d.achats },
      { l: 'Charges externes', v: d.chargesExternes },
      { l: 'TVA décaissée', v: d.tvaDeductible },
      { l: "TVA reversée à l'État", v: d.tvaReversee },
      { l: 'Charges de personnel', v: d.personnel },
      { l: 'Impôts, taxes et IS', v: d.impots },
      { l: 'Investissements', v: d.investissements },
      { l: 'Loyers de crédit-bail', v: d.creditBail },
      { l: 'Remboursement des prêts court terme', v: d.rembCT },
      { l: 'Remboursement des prêts moyen et long terme', v: d.rembLT },
      { l: 'Remboursement des comptes courants', v: d.rembComptesCourants },
      { l: 'Remboursement des avances', v: d.rembAvances },
      { l: 'Total des décaissements', v: m.totalDec, c: 'tot' },
      { l: 'Solde en fin de mois', v: m.soldeFin, c: 'tot big', agg: 'last' },
      { l: 'Pour information', c: 'sec' },
      { l: 'Besoin en fonds de roulement', v: m.bfr, agg: 'last' }
    ].map(r => {
      if (!r.v) return r;
      const v = pick(r.v);
      if (!all) v.push(r.agg === 'first' ? v[0] : r.agg === 'last' ? v[v.length - 1] : v.reduce((x, y) => x + y, 0));
      return Object.assign({}, r, { v });
    });
    return { id: 'treso', sheet: 'Trésorerie mensuelle', title: 'Plan de trésorerie mensuel (€)', head: all ? ms.map(lblMois) : ms.map(lblMois).concat('Total ' + anLbl(year).toLowerCase()), rows };
  }
  const tables = {};
  const cell = (v, f) => (f === 'pct' ? pc(v) : f === 'dec' ? nf1.format(v || 0) : eur(v));
  function table(s, copy = true) {
    tables[s.id] = s;
    const head = `<tr><th class="lab"></th>${s.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>`;
    const body = s.rows.map(r => (r.v
      ? `<tr class="${r.c || ''}"><th class="lab" scope="row">${esc(r.l)}</th>${r.v.map(v => `<td${r.f === 'pct' ? '' : cls(v)}>${cell(v, r.f)}</td>`).join('')}</tr>`
      : `<tr class="sec"><th colspan="${s.head.length + 1}">${esc(r.l)}</th></tr>`)).join('');
    return `<div class="tbar"><h3>${esc(s.title)}</h3>${copy ? `<button type="button" class="mini" data-act="copy" data-id="${s.id}">Copier le tableau</button>` : ''}</div><div class="scroll"><table class="st" id="t-${s.id}"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  }
  function tsv(s) {
    const lines = [['', ...s.head].join('\t')];
    for (const r of s.rows) {
      if (!r.v) { lines.push(r.l); continue; }
      lines.push([r.l, ...r.v.map(v => (r.f === 'pct' ? nf1.format((v || 0) * 100).replace(/\s/g, '') + '%' : r.f === 'dec' ? String(Math.round((v || 0) * 10) / 10).replace('.', ',') : String(r0(v))))].join('\t'));
    }
    return lines.join('\n');
  }

  // ---------- graphiques ----------
  function ticks(min, max, n) {
    if (min === max) { max = min + 1; }
    const raw = (max - min) / n;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw);
    const t = [];
    for (let v = Math.floor(min / step) * step; v <= max + step * 0.5; v += step) t.push(Math.abs(v) < step / 1e6 ? 0 : v);
    if (t[t.length - 1] < max) t.push(t[t.length - 1] + step);
    return t;
  }
  const short = v => {
    const a = Math.abs(v);
    if (a >= 1e6) return nf1.format(v / 1e6) + ' M';
    if (a >= 1e3) return nf0.format(v / 1e3) + ' k';
    return nf0.format(v);
  };
  function chartAnnuel(svg) {
    if (!svg || !result) return;
    const W = svg.clientWidth || 600, H = svg.clientHeight || 290;
    const c = result.annuel.cr, pm = result.annuel.pointMort, rn = c.resultatNet;
    const dmin = Math.min(0, ...rn, ...c.ca), dmax = Math.max(1, ...c.ca, ...pm, ...rn);
    const t0 = ticks(dmin, dmax, 4);
    const hi = t0[t0.length - 1], lo = dmin < 0 ? dmin - (hi - dmin) * 0.06 : 0;
    const t = t0.filter(v => v >= lo);
    const pl = 48, pr = 8, pt = 26, pb = 30;
    const y = v => pt + ((hi - v) / (hi - lo)) * (H - pt - pb);
    const gw = (W - pl - pr) / 5, bw = Math.max(8, Math.min(44, gw * 0.3));
    let s = t.map(v => `<line class="${v === 0 ? 'zero' : 'ax'}" x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`).join('');
    Y5.forEach(i => {
      const x0 = pl + gw * i + gw / 2;
      const yc = y(c.ca[i]), yr = y(rn[i]), y0 = y(0);
      s += `<rect x="${x0 - bw - 2}" y="${Math.min(yc, y0)}" width="${bw}" height="${Math.max(1, Math.abs(y0 - yc))}" fill="var(--teal)"><title>CA ${anLbl(i)} : ${eur(c.ca[i])} €</title></rect>`;
      s += `<rect x="${x0 + 2}" y="${Math.min(yr, y0)}" width="${bw}" height="${Math.max(1, Math.abs(y0 - yr))}" fill="${rn[i] < 0 ? 'var(--claret)' : 'var(--ink)'}"><title>Résultat net ${anLbl(i)} : ${eur(rn[i])} €</title></rect>`;
      if (pm[i]) s += `<line x1="${x0 - bw - 8}" x2="${x0 + 2}" y1="${y(pm[i])}" y2="${y(pm[i])}" stroke="var(--ink)" stroke-width="3" stroke-dasharray="5 3"><title>Point mort ${anLbl(i)} : ${eur(pm[i])} €</title></line>`;
      s += `<text x="${x0}" y="${H - 8}" text-anchor="middle">${anLbl(i)}</text>`;
      if (gw > 90) s += `<text x="${x0 - bw / 2 - 2}" y="${Math.min(yc, y0, pm[i] ? y(pm[i]) : Infinity) - 6}" text-anchor="middle" font-weight="700">${short(c.ca[i])}</text>`;
    });
    const lab = (x, yy, txt, anchor) => `<text x="${x}" y="${yy}" text-anchor="${anchor}" font-size="13">${txt}</text>`;
    s += lab(pl + 2, 14, W > 520 ? 'Chiffre d’affaires (bleu), résultat net (sombre, rouge si perte), point mort (tirets)' : 'CA (bleu), résultat net, point mort (tirets)', 'start');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = s;
  }
  function chartTreso(svg) {
    if (!svg || !result) return;
    const W = svg.clientWidth || 600, H = svg.clientHeight || 290;
    const m = result.mensuel, sf = m.soldeFin, bf = m.bfr;
    const dmin = Math.min(0, ...sf, ...bf), dmax = Math.max(1, ...sf, ...bf);
    const t0 = ticks(dmin, dmax, 4);
    const hi = t0[t0.length - 1], lo = dmin < 0 ? dmin - (hi - dmin) * 0.06 : 0;
    const t = t0.filter(v => v >= lo);
    const pl = 48, pr = 80, pt = 26, pb = 30;
    const x = i => pl + (i / (N - 1)) * (W - pl - pr);
    const y = v => pt + ((hi - v) / (hi - lo)) * (H - pt - pb);
    const path = a => a.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
    let s = t.map(v => `<line class="${v === 0 ? 'zero' : 'ax'}" x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`).join('');
    Y5.forEach(i => { s += `<text x="${x(i * 12)}" y="${H - 8}">${anLbl(i)}</text>`; });
    s += `<path d="${path(sf)}L${x(N - 1)} ${y(0)}L${x(0)} ${y(0)}Z" fill="var(--tealfill)"/>`;
    s += `<path d="${path(sf)}" fill="none" stroke="var(--teal)" stroke-width="2.5"/>`;
    s += `<path d="${path(bf)}" fill="none" stroke="var(--claret)" stroke-width="2"/>`;
    let ya = y(sf[N - 1]), yb = y(bf[N - 1]);
    if (Math.abs(ya - yb) < 16) { if (ya < yb) { ya -= 8; yb += 8; } else { ya += 8; yb -= 8; } }
    s += `<text x="${W - pr + 6}" y="${ya + 4}" font-weight="700" fill="var(--teal)">Trésorerie</text><text x="${W - pr + 6}" y="${yb + 4}" font-weight="700" fill="var(--claret)">BFR</text>`;
    const sy = result.synthese, xm = x(sy.moisMin), ym = y(sy.minTreso);
    s += `<circle cx="${xm}" cy="${ym}" r="5" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/>`;
    const right = xm < W / 2;
    const yl = ym > (H - pb) * 0.6 ? ym - 22 : ym + 22;
    s += `<text x="${xm + (right ? 8 : -8)}" y="${yl}" text-anchor="${right ? 'start' : 'end'}" font-weight="700" stroke="var(--bg)" stroke-width="5" stroke-linejoin="round" paint-order="stroke">Plus bas : ${keur(sy.minTreso)} (${lblMois(sy.moisMin)})</text>`;
    s += `<text x="${pl + 2}" y="14">Trésorerie en fin de mois et besoin en fonds de roulement</text>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = s;
  }
  const drawCharts = () => { chartAnnuel($('#ch-an')); chartTreso($('#ch-tr')); };
  const chartObserver = new ResizeObserver(() => drawCharts());

  // ---------- calculs vivants dans les onglets de saisie ----------
  const LIVE = {
    solde: i => pc(1 - (+plan.activites[i].acompte || 0)),
    soldeA: i => pc(1 - (+plan.activites[i].acompteAchat || 0)),
    nom: i => esc(plan.activites[i].nom),
    marge: i => {
      const a = plan.activites[i], m = (+a.prix || 0) - (+a.cout || 0);
      return `${eur(m)} € (${a.prix ? pc(m / a.prix) : '–'})`;
    },
    cext: (i, y) => eur(result.chargesAuto[i] ? result.chargesAuto[i].annuel[y] : 0),
    cextTot: y => eur(result.annuel.cr.chargesExternes[y]),
    etpPoste: (i, y) => nf1.format(result.postes[i] ? result.postes[i].etp[y] : 0),
    inv: (i, y) => eur(E.yearSum(plan.investissements[i].montants)[y]),
    app: y => eur(E.yearSum(plan.apports.montants)[y])
  };
  const liveTables = {
    pers: () => {
      const m = result.mensuel;
      const rows = [
        ['Effectif moyen (ETP)', result.annuel.etp.map(v => nf1.format(v))],
        ['Salaires bruts', E.yearSum(m.brut).map(eur)],
        ['Charges patronales', E.yearSum(m.chargesPatronales).map(eur)],
        ['Total des charges de personnel', result.annuel.cr.personnel.map(eur)]
      ];
      return rows.map(([l, v], i) => `<tr${i === 3 ? ' class="foot"' : ''}><th class="lab">${l}</th>${v.map(x => `<td>${x}</td>`).join('')}</tr>`).join('');
    },
    cmd: () => {
      const a = result.activites;
      const rows = a.map(x => [`${esc(x.nom)} : unités`, E.yearSum(x.cmd).map(eur)]).concat(a.map(x => [`${esc(x.nom)} : CA HT`, E.yearSum(x.ca).map(eur)]));
      rows.push(["Chiffre d'affaires total HT", result.annuel.cr.ca.map(eur), 1]);
      rows.push(["Chiffre d'affaires encaissé HT", result.annuel.caEncaisse.map(eur)]);
      return rows.map(([l, v, f]) => `<tr${f ? ' class="foot"' : ''}><th class="lab">${l}</th>${v.map(x => `<td>${x}</td>`).join('')}</tr>`).join('');
    },
    inv: () => {
      const a = result.annuel;
      return [
        ['Investissements (hors crédit-bail)', a.pf.investissement],
        ['Apports en nature', a.pf.apportNature],
        ['Loyers de crédit-bail', a.pf.creditBail],
        ['Dotations aux amortissements', a.cr.dotations]
      ].map(([l, v]) => `<tr><th class="lab">${l}</th>${v.map(x => `<td>${eur(x)}</td>`).join('')}</tr>`).join('');
    },
    prets: () => {
      const m = result.mensuel, a = result.annuel;
      return [
        ['Prêts reçus', E.yearSum(m.enc.pretCT).map((v, y) => v + E.yearSum(m.enc.pretLT)[y])],
        ['Mensualités payées', E.yearSum(m.paiementsPrets)],
        ['dont intérêts', a.cr.chargesFinancieres],
        ['Capital restant dû en fin d’année (prêts et avances)', a.bilan.prets]
      ].map(([l, v]) => `<tr><th class="lab">${l}</th>${v.map(x => `<td>${eur(x)}</td>`).join('')}</tr>`).join('');
    },
    taxes: () => {
      const t = result.annuel.taxes;
      return [
        ["Taxe d'apprentissage", t.apprentissage], ['Formation professionnelle continue', t.formation],
        ['Participation à l’effort de construction', t.peec], ['Contribution sociale de solidarité (C3S)', t.c3s],
        ['Cotisation foncière des entreprises (CFE)', t.cfe], ['Cotisation sur la valeur ajoutée (CVAE)', t.cvae],
        ['Total des impôts et taxes', result.annuel.cr.impotsTaxes, 1], ['Impôt sur les sociétés', result.annuel.cr.is]
      ].map(([l, v, f]) => `<tr${f ? ' class="foot"' : ''}><th class="lab">${l}</th>${v.map(x => `<td>${eur(x)}</td>`).join('')}</tr>`).join('');
    }
  };
  const yHead = () => `<tr><th class="lab"></th>${Y5.map(y => `<th>${anLbl(y)}</th>`).join('')}</tr>`;
  const liveTable = key => `<div class="scroll"><table class="edit"><thead>${yHead()}</thead><tbody data-livet="${key}">${liveTables[key]()}</tbody></table></div>`;

  // ---------- vues ----------
  const VIEWS = [
    { id: 'projet', label: 'Projet et activités', g: 'Saisie' },
    { id: 'personnel', label: 'Personnel' },
    { id: 'charges', label: 'Charges externes' },
    { id: 'investissements', label: 'Investissements' },
    { id: 'commandes', label: 'Commandes' },
    { id: 'financements', label: 'Financements' },
    { id: 'hypotheses', label: 'Hypothèses avancées' },
    { id: 'synthese', label: 'Synthèse', g: 'Résultats' },
    { id: 'resultat', label: 'Compte de résultat' },
    { id: 'plan-financement', label: 'Plan de financement' },
    { id: 'bilans', label: 'Bilans' },
    { id: 'tresorerie', label: 'Trésorerie mensuelle' }
  ];
  const currentView = () => {
    const h = location.hash.slice(1);
    return VIEWS.some(v => v.id === h) ? h : 'synthese';
  };

  const V = {};
  V.projet = () => {
    const A = plan.activites;
    const rowsV = A.map((a, i) => `<tr><td class="lab">${inp(`activites.${i}.nom`, 't', { label: `Nom de l'activité ${i + 1}` })}</td>
      <td>${inp(`activites.${i}.prix`, 'n', { label: `Prix unitaire, ${a.nom}` })}</td>
      <td>${inp(`activites.${i}.delaiLivraison`, 'n', { label: `Délai de livraison, ${a.nom}` })}</td>
      <td>${inp(`activites.${i}.delaiPaiement`, 'n', { label: `Délai de paiement client, ${a.nom}` })}</td>
      <td>${inp(`activites.${i}.acompte`, 'p', { label: `Acompte client, ${a.nom}` })}</td>
      <td>${live('solde:' + i, LIVE.solde(i))}</td>
      <td>${inp(`activites.${i}.tvaVente`, 'p', { label: `TVA sur les ventes, ${a.nom}` })}</td>
      <td>${A.length > 1 ? del(`activites.${i}`, a.nom) : ''}</td></tr>`).join('');
    const rowsA = A.map((a, i) => `<tr><td class="lab">${live('nom:' + i, LIVE.nom(i))}</td>
      <td>${inp(`activites.${i}.cout`, 'n', { label: `Coût unitaire, ${a.nom}` })}</td>
      <td>${inp(`activites.${i}.delaiLivraisonAchat`, 'n', { label: `Délai de livraison fournisseur, ${a.nom}` })}</td>
      <td>${inp(`activites.${i}.delaiPaiementAchat`, 'n', { label: `Délai de paiement fournisseur, ${a.nom}` })}</td>
      <td>${inp(`activites.${i}.acompteAchat`, 'p', { label: `Acompte fournisseur, ${a.nom}` })}</td>
      <td>${live('soldeA:' + i, LIVE.soldeA(i))}</td>
      <td>${inp(`activites.${i}.tvaAchat`, 'p', { label: `TVA sur les achats, ${a.nom}` })}</td>
      <td>${live('marge:' + i, LIVE.marge(i))}</td></tr>`).join('');
    return `<h2>Projet et activités</h2>
      <p class="lead">Point de départ du prévisionnel, comme l'onglet « Config » de FISY : la date de démarrage, puis vos sources de revenus et les coûts variables de chacune.</p>
      <div class="fields">
        ${field('Nom du prévisionnel', inp('nom', 't', { label: 'Nom du prévisionnel' }))}
        ${field("Démarrage de l'activité (mois 1)", inp('debut', 'm', { label: "Mois de démarrage", r: 1, cls: 'txt' }))}
      </div>
      <h3>Chiffre d'affaires par activité</h3>
      <p class="hint">Le prix est hors taxes, par unité commandée. Le client paie l'acompte à la commande et le solde après le délai de livraison et le délai de paiement.</p>
      <div class="scroll"><table class="edit"><thead><tr><th class="lab">Activité</th><th>Prix unitaire HT (€)</th><th>Délai de livraison (mois)</th><th>Délai de paiement (mois)</th><th>Acompte (%)</th><th>Solde</th><th>TVA (%)</th><th></th></tr></thead><tbody>${rowsV}</tbody></table></div>
      <div class="btns">${A.length < 12 ? `<button type="button" data-act="add-activite">Ajouter une activité</button>` : '<span class="hint">12 activités au maximum, comme dans FISY.</span>'}</div>
      <h3>Charges variables par activité</h3>
      <p class="hint">Achats de matières et sous-traitance nécessaires pour livrer une unité, avec vos conditions fournisseurs.</p>
      <div class="scroll"><table class="edit"><thead><tr><th class="lab">Activité</th><th>Coût unitaire HT (€)</th><th>Délai de livraison (mois)</th><th>Délai de paiement (mois)</th><th>Acompte (%)</th><th>Solde</th><th>TVA (%)</th><th>Marge unitaire</th></tr></thead><tbody>${rowsA}</tbody></table></div>`;
  };

  V.personnel = () => {
    const P = plan.personnel;
    const types = [['tns', 'Dirigeant non salarié (TNS)'], ['salarie', 'Salarié'], ['stagiaire', 'Stagiaire']];
    const rows = P.map((x, i) => `<tr><td class="lab">${inp(`personnel.${i}.poste`, 't', { label: `Intitulé du poste ${i + 1}` })}</td>
      <td>${sel(`personnel.${i}.type`, types, `Statut, ${x.poste}`)}</td>
      ${Y5.map(y => `<td>${inp(`personnel.${i}.salaires.${y}`, 'n', { label: `Salaire brut annuel ${anLbl(y)}, ${x.poste}` })}</td>`).join('')}
      <td>${del(`personnel.${i}`, x.poste)}</td></tr>`).join('');
    const g = P.map((x, i) => ({ base: `personnel.${i}.effectifs`, label: esc(x.poste || 'Poste ' + (i + 1)), lab: x.poste || 'Poste ' + (i + 1) }));
    return `<h2>Personnel</h2>
      <p class="lead">Les postes, leur salaire brut annuel et l'effectif mois par mois. Les charges patronales s'ajoutent automatiquement aux salariés (${pc(plan.params.chargesPatronales)}, modifiable dans les hypothèses avancées). Pour un dirigeant non salarié, indiquez directement la rémunération chargée.</p>
      <h3>Postes et salaires bruts annuels (€)</h3>
      <div class="scroll"><table class="edit"><thead><tr><th class="lab">Poste</th><th>Statut</th>${Y5.map(y => `<th>${anLbl(y)}</th>`).join('')}<th></th></tr></thead><tbody>${rows || '<tr><td class="lab" colspan="8">Aucun poste.</td></tr>'}</tbody></table></div>
      <div class="btns"><button type="button" data-act="add-poste">Ajouter un poste</button></div>
      <h3>Effectifs mensuels (en équivalents temps plein)</h3>
      <p class="hint">Un mi-temps compte pour 0,5. Regroupez sur une ligne les personnes qui occupent le même poste.</p>
      ${yearBar()}${grid('g-pers', g, 'Poste')}
      <h3>Charges de personnel par année (€)</h3>${liveTable('pers')}`;
  };

  V.charges = () => {
    const C = plan.chargesExternes;
    const rows = C.map((c, i) => `<tr><td class="lab">${inp(`chargesExternes.${i}.poste`, 't', { label: `Poste de charge ${i + 1}` })}</td>
      <td>${inp(`chargesExternes.${i}.fixe`, 'n', { label: `Montant fixe annuel, ${c.poste}` })}</td>
      <td>${c.base === 'effectif' ? inp(`chargesExternes.${i}.variable`, 'n', { label: `Montant par ETP, ${c.poste}` }) : inp(`chargesExternes.${i}.variable`, 'p', { label: `Pourcentage du CA, ${c.poste}` })}</td>
      <td>${sel(`chargesExternes.${i}.base`, [['ca', '% du CA encaissé'], ['effectif', '€ par ETP et par an']], `Base de calcul, ${c.poste}`, true)}</td>
      ${Y5.map(y => `<td>${live(`cext:${i}:${y}`, LIVE.cext(i, y))}</td>`).join('')}
      <td>${del(`chargesExternes.${i}`, c.poste)}</td></tr>`).join('');
    const g = plan.autresCharges.map((c, i) => ({ base: `autresCharges.${i}.montants`, label: inp(`autresCharges.${i}.poste`, 't', { label: `Intitulé de la charge ${i + 1}` }) + del(`autresCharges.${i}`, c.poste), lab: c.poste || 'Charge ' + (i + 1) }));
    return `<h2>Charges externes</h2>
      <p class="lead">Les frais généraux de l'entreprise. Une première série se calcule chaque année à partir d'un forfait fixe et d'une part variable, liée au chiffre d'affaires encaissé ou à l'effectif. Ajoutez ensuite vos charges spécifiques mois par mois.</p>
      <h3>Charges calculées automatiquement</h3>
      <div class="scroll"><table class="edit"><thead><tr><th class="lab">Poste</th><th>Fixe annuel (€)</th><th>Part variable</th><th>Base de la part variable</th>${Y5.map(y => `<th>${anLbl(y)}</th>`).join('')}<th></th></tr></thead><tbody>${rows}
      <tr class="foot"><th class="lab" colspan="4">Total des charges externes (avec charges spécifiques et crédit-bail)</th>${Y5.map(y => `<td>${live('cextTot:' + y, LIVE.cextTot(y))}</td>`).join('')}<td></td></tr></tbody></table></div>
      <div class="btns"><button type="button" data-act="add-cext">Ajouter un poste calculé</button></div>
      <h3>Charges spécifiques, mois par mois (€ HT)</h3>
      <p class="hint">Sous-traitance, publicité, abonnements… Le bouton « Remplir » répète un montant ou le fait croître chaque mois. Vous pouvez aussi coller une ligne copiée depuis un tableur.</p>
      ${yearBar()}${grid('g-ch', g, 'Charge')}
      <div class="btns"><button type="button" data-act="add-charge">Ajouter une charge</button></div>`;
  };

  V.investissements = () => {
    const I = plan.investissements;
    const rows = I.map((x, i) => `<tr><td class="lab">${inp(`investissements.${i}.nom`, 't', { label: `Intitulé de l'investissement ${i + 1}` })}</td>
      <td>${inp(`investissements.${i}.duree`, 'n', { label: `Durée d'amortissement, ${x.nom}` })}</td>
      <td>${chk(`investissements.${i}.creditBail`, `Financé en crédit-bail, ${x.nom}`)}</td>
      ${Y5.map(y => `<td>${live(`inv:${i}:${y}`, LIVE.inv(i, y))}</td>`).join('')}
      <td>${del(`investissements.${i}`, x.nom)}</td></tr>`).join('');
    const apport = `<tr><td class="lab">Apports en nature</td><td>${inp('apports.duree', 'n', { label: "Durée d'amortissement des apports en nature" })}</td><td></td>${Y5.map(y => `<td>${live('app:' + y, LIVE.app(y))}</td>`).join('')}<td></td></tr>`;
    const g = I.map((x, i) => ({ base: `investissements.${i}.montants`, label: esc(x.nom || 'Investissement ' + (i + 1)) + (x.creditBail ? ' <small>(loyers)</small>' : ''), lab: x.nom || 'Investissement ' + (i + 1) }));
    g.push({ base: 'apports.montants', label: 'Apports en nature', lab: 'Apports en nature' });
    return `<h2>Investissements</h2>
      <p class="lead">Les dépenses durables, amorties sur plusieurs années : site, matériel, aménagements, frais juridiques… Indiquez le montant HT au mois de la dépense et la durée d'amortissement (0 si non amortissable).</p>
      <p class="hint">En crédit-bail, saisissez les loyers mensuels : ils comptent en charges externes et ne sont pas amortis. Les apports en nature entrent au capital.</p>
      <h3>Lignes d'investissement</h3>
      <div class="scroll"><table class="edit"><thead><tr><th class="lab">Intitulé</th><th>Amortissement (années)</th><th>Crédit-bail</th>${Y5.map(y => `<th>${anLbl(y)} (€)</th>`).join('')}<th></th></tr></thead><tbody>${rows}${apport}</tbody></table></div>
      <div class="btns"><button type="button" data-act="add-invest">Ajouter un investissement</button></div>
      <h3>Montants mensuels (€ HT)</h3>
      ${yearBar()}${grid('g-inv', g, 'Investissement')}
      <h3>Effet sur les comptes (€)</h3>${liveTable('inv')}`;
  };

  V.commandes = () => {
    const g = plan.activites.map((a, i) => ({ base: `activites.${i}.commandes`, label: esc(a.nom), lab: a.nom }));
    return `<h2>Commandes</h2>
      <p class="lead">Le nombre d'unités commandées chaque mois, par activité. Attention : il s'agit de commandes, pas de paiements. Le chiffre d'affaires, les encaissements et les achats en découlent, selon les prix et délais de l'onglet « Projet et activités ».</p>
      <p class="hint">Le bouton « Remplir » construit une série à partir d'un volume de départ et d'un taux de croissance mensuel par année.</p>
      ${yearBar()}${grid('g-cmd', g, 'Activité')}
      <h3>Volumes et chiffre d'affaires par année</h3>${liveTable('cmd')}`;
  };

  V.financements = () => {
    const T = plan.tresorerie;
    const g = [
      { base: 'tresorerie.capitalFondateurs', label: 'Capital des fondateurs', lab: 'Capital des fondateurs' },
      { base: 'tresorerie.capitalInvestisseurs', label: 'Capital des investisseurs', lab: 'Capital des investisseurs' },
      { base: 'tresorerie.pretCT', label: 'Prêts bancaires court terme', lab: 'Prêts bancaires court terme' },
      { base: 'tresorerie.pretLT', label: 'Prêts bancaires moyen et long terme', lab: 'Prêts bancaires moyen et long terme' }
    ];
    const named = (k, i, s, what) => inp(`tresorerie.${k}.${i}.nom`, 't', { label: `Intitulé, ${what} ${i + 1}` }) + del(`tresorerie.${k}.${i}`, s.nom || what);
    T.subventions.forEach((s, i) => g.push({ base: `tresorerie.subventions.${i}.montants`, label: named('subventions', i, s, 'subvention'), lab: s.nom || 'Subvention ' + (i + 1) }));
    T.comptesCourants.forEach((s, i) => g.push({ base: `tresorerie.comptesCourants.${i}.montants`, label: named('comptesCourants', i, s, 'compte courant'), lab: s.nom || 'Compte courant ' + (i + 1) }));
    T.avances.forEach((s, i) => g.push({ base: `tresorerie.avances.${i}.montants`, label: named('avances', i, s, 'avance remboursable'), lab: s.nom || 'Avance ' + (i + 1) }));
    const r = [];
    T.comptesCourants.forEach((s, i) => r.push({ base: `tresorerie.comptesCourants.${i}.remboursements`, label: 'Remboursement : ' + esc(s.nom || 'compte courant ' + (i + 1)), lab: 'Remboursement ' + (s.nom || 'compte courant ' + (i + 1)) }));
    T.avances.forEach((s, i) => r.push({ base: `tresorerie.avances.${i}.remboursements`, label: 'Remboursement : ' + esc(s.nom || 'avance ' + (i + 1)), lab: 'Remboursement ' + (s.nom || 'avance ' + (i + 1)) }));
    return `<h2>Financements et trésorerie</h2>
      <p class="lead">Les ressources du projet, comme dans l'onglet « Trésorerie » de FISY : capital, prêts, subventions, comptes courants et avances remboursables, au mois où l'argent arrive. Les mensualités des prêts bancaires se calculent seules.</p>
      <div class="fields">${field('Trésorerie au démarrage (€)', inp('tresorerie.initial', 'n', { label: 'Trésorerie au démarrage' }))}</div>
      <h3>Apports et financements reçus (€)</h3>
      ${yearBar()}${grid('g-fin', g, 'Financement')}
      <div class="btns"><button type="button" data-act="add-subv">Ajouter une subvention</button><button type="button" data-act="add-cc">Ajouter un compte courant ou prêt d'honneur</button><button type="button" data-act="add-av">Ajouter une avance remboursable</button></div>
      <h3>Remboursements à prévoir (€)</h3>
      <p class="hint">Comptes courants et avances se remboursent selon votre échéancier. Les prêts bancaires suivent les taux et durées des hypothèses avancées.</p>
      ${grid('g-remb', r, 'Remboursement')}
      <h3>Variation de stocks (€)</h3>
      <p class="hint">Montant du stock acheté (positif) ou consommé (négatif) dans le mois.</p>
      ${grid('g-stk', [{ base: 'tresorerie.stocks', label: 'Variation de stocks', lab: 'Variation de stocks' }], 'Stocks')}
      <h3>Prêts bancaires et avances (€)</h3>${liveTable('prets')}`;
  };

  V.hypotheses = () => {
    const P = plan.params, tx = P.taxes;
    const pct = (k, label) => field(label, unit(k, 'p', '%', label));
    const eurf = (k, label, u = '€') => field(label, unit(k, 'n', u, label));
    const form = tx.formation.map((t, i) => (t.sous === null || t.sous === undefined
      ? pct(`params.taxes.formation.${i}.taux`, 'Formation : au-delà, taux de la masse salariale')
      : field(`Formation : seuil ${i + 1} (ETP)`, unit(`params.taxes.formation.${i}.sous`, 'n', 'ETP', `Seuil ${i + 1} de la formation continue`)) + pct(`params.taxes.formation.${i}.taux`, `Formation : taux sous ce seuil`))).join('');
    const cvae = tx.cvae.map((t, i) => eurf(`params.taxes.cvae.${i}.des`, `CVAE : à partir d'un CA de`) + pct(`params.taxes.cvae.${i}.taux`, 'CVAE : taux appliqué à la valeur ajoutée')).join('');
    return `<h2>Hypothèses avancées</h2>
      <p class="lead">La « configuration avancée » de FISY. Les valeurs par défaut reprennent les règles françaises en vigueur en 2025-2026, de façon simplifiée. Vérifiez-les avec votre expert-comptable.</p>
      <div class="btns"><button type="button" data-act="preset-defaut">Valeurs par défaut actuelles</button><button type="button" data-act="preset-fisy">Paramètres d'origine de FISY (2018)</button></div>
      <h3>Personnel</h3>
      <div class="fields">${pct('params.chargesPatronales', 'Charges patronales (% du brut)')}${eurf('params.gratification', 'Gratification minimale de stage', '€ / mois')}</div>
      <p class="hint">Un stagiaire payé au plus la gratification minimale ne génère pas de charges patronales.</p>
      <h3>TVA</h3>
      <div class="fields">${pct('params.tvaGenerique', 'TVA sur investissements et charges externes')}</div>
      <p class="hint">Les taux de TVA propres à chaque activité se règlent dans l'onglet « Projet et activités ». La TVA est encaissée et reversée le mois suivant.</p>
      <h3>Prêts bancaires</h3>
      <div class="fields">${pct('params.pretCT.taux', 'Taux annuel, court terme')}${eurf('params.pretCT.duree', 'Durée, court terme', 'mois')}${pct('params.pretLT.taux', 'Taux annuel, moyen et long terme')}${eurf('params.pretLT.duree', 'Durée, moyen et long terme', 'mois')}</div>
      <h3>Impôt sur les sociétés</h3>
      <div class="fields">${pct('params.is.tauxReduit', 'Taux réduit')}${eurf('params.is.seuil', 'Jusqu’à un bénéfice de')}${pct('params.is.taux', 'Taux normal au-delà')}</div>
      <p class="hint">L'impôt d'une année se paie l'année suivante : solde au 3e mois, puis quatre acomptes de 25 %. Les pertes se reportent sur les bénéfices suivants.</p>
      <h3>Impôts et taxes</h3>
      <div class="fields">${pct('params.taxes.apprentissage', "Taxe d'apprentissage (% de la masse salariale)")}${form}
      ${eurf('params.taxes.peec.seuil', 'Effort de construction : à partir de', 'ETP')}${pct('params.taxes.peec.taux', 'Effort de construction : taux')}
      ${eurf('params.taxes.c3s.seuil', 'C3S : à partir d’un CA de')}${eurf('params.taxes.c3s.abattement', 'C3S : abattement sur le CA')}${pct('params.taxes.c3s.taux', 'C3S : taux')}
      ${eurf('params.taxes.cfe.forfait', 'CFE : montant minimal')}${pct('params.taxes.cfe.taux', 'CFE : taux sur la valeur locative (loyer / 10)')}
      ${cvae}</div>
      <h3>Méthodes de calcul</h3>
      <div class="fields">
        ${field('Intérêts des emprunts', sel('params.interets', [['exact', "Tableau d'amortissement réel"], ['fisy', 'Approximation FISY (taux actuariel)']], 'Méthode des intérêts'))}
        ${field('Amortissement des investissements', sel('params.amortissement', [['prorata', 'Au prorata, mois par mois'], ['annuel', 'Année pleine dès l’achat (FISY)']], "Méthode d'amortissement"))}
      </div>
      <h3>Impôts et taxes calculés (€)</h3>${liveTable('taxes')}`;
  };

  function constat() {
    const c = result.annuel.cr, s = result.synthese, rn = c.resultatNet;
    if (c.ca.every(v => !v)) return "Commencez par vos activités et vos commandes : le prévisionnel se construit à mesure de la saisie.";
    const p = rn.findIndex(v => v > 0.5);
    let a;
    if (p === 0) a = `Bénéfice dès l’année 1 (${keur(rn[0])})`;
    else if (p > 0) a = `Perte de ${keur(-rn[0])} en année 1, bénéfice dès l’année ${p + 1}`;
    else a = `Aucun bénéfice sur cinq ans (${keur(rn[4])} en année 5)`;
    const b = s.premierNegatif < 0 ? 'trésorerie toujours positive' : `trésorerie négative dès ${lblMoisLong(s.premierNegatif)} : il manque ${keur(-s.minTreso)} au plus bas`;
    return a + ', ' + b + '.';
  }
  V.synthese = () => {
    const a = result.annuel, c = a.cr, s = result.synthese;
    const cumul = c.resultatNet.reduce((x, y) => x + y, 0);
    const couv = a.pointMort[0] ? c.ca[0] / a.pointMort[0] : 0;
    const k = [
      [keur(c.ca[4]), `Chiffre d'affaires en année 5, contre ${keur(c.ca[0])} en année 1`, c.ca[4]],
      [keur(cumul), 'Résultat net cumulé sur cinq ans', cumul],
      [keur(s.minTreso), `Trésorerie au plus bas, en ${lblMoisLong(s.moisMin)}`, s.minTreso],
      [a.pointMort[0] ? pc(couv) : '–', `du point mort couvert par le CA de l'année 1 (point mort : ${keur(a.pointMort[0])})`, couv - 1]
    ];
    return `<h2>${esc(constat())}</h2>
      <div class="kpis">${k.map(([v, l, n]) => `<div><b${cls(n)}>${v}</b><span>${esc(l)}</span></div>`).join('')}</div>
      <div class="charts">
        <svg class="chart" id="ch-an" role="img" aria-label="Chiffre d'affaires, point mort et résultat net par année"></svg>
        <svg class="chart" id="ch-tr" role="img" aria-label="Trésorerie et besoin en fonds de roulement, mois par mois"></svg>
      </div>
      ${table(specSynth())}
      <p class="hint">Le point mort est le chiffre d'affaires qui couvre toutes les charges fixes. Visez un CA supérieur au point mort à court ou moyen terme. La trésorerie doit rester positive chaque mois. Un BFR positif qui grandit est un besoin de financement ; négatif, il finance l'activité.</p>`;
  };
  V.resultat = () => `<h2>Compte de résultat</h2><p class="lead">Calculé à partir des commandes, des charges, du personnel et des investissements. Le chiffre d'affaires est compté au mois de la commande.</p>${table(specCR())}`;
  V['plan-financement'] = () => `<h2>Plan de financement</h2><p class="lead">Les besoins durables du projet (emplois) face aux ressources mobilisées. L'excédent cumulé correspond à la variation de trésorerie depuis le démarrage.</p>${table(specPF())}`;
  V.bilans = () => {
    const ok = result.annuel.bilan.ecart.every(e => Math.abs(e) < 1);
    return `<h2>Bilans</h2><p class="lead">Situation patrimoniale en fin de chaque année.${ok ? ' Actif et passif sont équilibrés.' : ' Attention : actif et passif ne sont pas équilibrés.'}</p>${table(specBilan())}`;
  };
  V.tresorerie = () => `<h2>Trésorerie mensuelle</h2><p class="lead">Tous les encaissements et décaissements, mois par mois, TVA comprise. « Copier le tableau » copie l'année affichée ; l'export Excel contient les 60 mois.</p>${yearBar()}${table(specTreso(false))}`;

  // ---------- rendu ----------
  function renderTabs() {
    const cur = currentView();
    const link = v => `<a href="#${v.id}"${v.id === cur ? ' aria-current="page"' : ''}>${esc(v.label)}</a>`;
    const i = VIEWS.findIndex(v => v.id === 'synthese');
    $('#tabs').innerHTML = `<div class="grp"><span>Saisie</span>${VIEWS.slice(0, i).map(link).join('')}</div><div class="grp"><span>Résultats</span>${VIEWS.slice(i).map(link).join('')}</div>`;
  }
  function renderPulse() {
    const c = result.annuel.cr, s = result.synthese;
    const k = [
      ["Chiffre d'affaires, année 1", keur(c.ca[0]), c.ca[0]],
      ['Résultat net, année 1', keur(c.resultatNet[0]), c.resultatNet[0]],
      ['Trésorerie au plus bas', `${keur(s.minTreso)} · ${lblMois(s.moisMin)}`, s.minTreso],
      ['Résultat net, année 5', keur(c.resultatNet[4]), c.resultatNet[4]]
    ];
    $('#pulse').innerHTML = k.map(([l, v, n]) => `<div><b${cls(n)}>${v}</b><span>${esc(l)}</span></div>`).join('');
    $('#plan-nom').textContent = plan.nom || 'Prévisionnel sans nom';
    const ex = $('#exnote');
    ex.hidden = !plan.exemple;
    if (plan.exemple) ex.innerHTML = `Données d'exemple, inspirées du cas du guide FISY. Modifiez-les librement ou <button type="button" data-act="new">partez d'un prévisionnel vierge</button>`;
  }
  function renderView() {
    const v = currentView();
    const el = $('#view');
    el.innerHTML = V[v]();
    chartObserver.disconnect();
    const a = $('#ch-an'), t = $('#ch-tr');
    if (a) { chartObserver.observe(a); chartObserver.observe(t); drawCharts(); }
  }
  function render() {
    result = E.compute(plan);
    renderTabs();
    renderPulse();
    renderView();
    renderUndo();
    renderStatus();
  }
  // Recalcul sans reconstruire les champs (le focus reste en place)
  function refresh() {
    result = E.compute(plan);
    renderPulse();
    $$('[data-sum]').forEach(td => (td.textContent = eur(sumYear(td.dataset.sum))));
    $$('[data-live]').forEach(el => {
      const [f, ...args] = el.dataset.live.split(':');
      if (LIVE[f]) el.innerHTML = LIVE[f](...args.map(Number));
    });
    $$('[data-livet]').forEach(el => (el.innerHTML = liveTables[el.dataset.livet]()));
  }
  let rafId = 0;
  const scheduleRefresh = () => { cancelAnimationFrame(rafId); rafId = requestAnimationFrame(refresh); };

  // ---------- historique ----------
  const snap = () => JSON.stringify(plan);
  function pushHistory(s) {
    history.push(s || snap());
    if (history.length > 80) history.shift();
    future = [];
    renderUndo();
  }
  function renderUndo() {
    $('#b-undo').disabled = !history.length;
    $('#b-redo').disabled = !future.length;
  }
  function undo() {
    if (!history.length) return;
    future.push(snap());
    plan = JSON.parse(history.pop());
    changed(true);
  }
  function redo() {
    if (!future.length) return;
    history.push(snap());
    plan = JSON.parse(future.pop());
    changed(true);
  }

  // ---------- enregistrement ----------
  const LS_PLANS = 'fisy.plans.v1', LS_CUR = 'fisy.courant.v1';
  function lsGet(k, def) {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; }
  }
  let saveTimer = 0;
  function changed(full) {
    dirty = true;
    if (full) render(); else scheduleRefresh();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, 700);
    renderStatus();
    renderUndo();
  }
  function persist() {
    if (!dirty) return;
    const all = lsGet(LS_PLANS, {});
    all[planId] = { nom: plan.nom, maj: Date.now(), plan };
    const ok = lsSet(LS_PLANS, all);
    lsSet(LS_CUR, planId);
    dirty = false;
    lastSave = ok ? 'local' : '';
    queueDb(planId);
    renderStatus();
  }
  function renderStatus() {
    let t;
    if (dirty) t = 'Modifications en cours…';
    else if (store.col && store.ready && lastSave) t = 'Enregistré dans votre espace Claude et dans ce navigateur';
    else if (lastSave === 'local') t = 'Enregistré dans ce navigateur';
    else if (plan && plan.exemple) t = 'Exemple : il sera enregistré dès votre première modification';
    else t = 'Non enregistré : exportez une sauvegarde';
    $('#status').textContent = t;
    const info = $('#store-info');
    if (info) info.textContent = store.col
      ? 'Vos prévisionnels sont enregistrés dans votre espace privé de cette page, visible de vous seul, et dans ce navigateur.'
      : 'Vos prévisionnels sont enregistrés dans ce navigateur. Exportez une sauvegarde pour les conserver ailleurs.';
  }
  function queueDb(id) {
    if (!store.col) return;
    store.pending.add(id);
    pump();
  }
  async function pump() {
    if (store.writing || !store.col) return;
    const id = store.pending.values().next().value;
    if (!id) return;
    store.pending.delete(id);
    store.writing = true;
    const x = lsGet(LS_PLANS, {})[id];
    try {
      if (x) await store.col.doc(id).set({ nom: x.nom || '', maj: x.maj || Date.now(), plan: x.plan });
      else await store.col.doc(id).delete();
    } catch (e) {
      if (e && e.code === 'unavailable') {
        store.pending.add(id);
        await new Promise(r => setTimeout(r, 1500 + Math.random() * 1500));
      } else {
        store.col = null;
        toast("L'enregistrement dans votre espace Claude a échoué : le prévisionnel reste enregistré dans ce navigateur.");
      }
    }
    store.writing = false;
    renderStatus();
    pump();
  }
  async function connectDb() {
    if (!inClaude) return;
    try {
      const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      if (!db || !user) return;
      const uid = await user.id();
      if (!uid) return;
      const col = db.collection('data/users/' + uid);
      let first = true;
      col.onSnapshot(s => {
        if (s.metadata && s.metadata.fromCache) return;
        const remote = {};
        s.docs.forEach(d => { const x = d.data(); if (x && x.plan) remote[d.id] = x; });
        const local = lsGet(LS_PLANS, {});
        let reload = false;
        for (const [id, x] of Object.entries(remote)) {
          if (!local[id] || (x.maj || 0) > (local[id].maj || 0)) {
            local[id] = { nom: x.nom, maj: x.maj, plan: x.plan };
            if (id === planId && !dirty) reload = true;
          }
        }
        lsSet(LS_PLANS, local);
        if (first) {
          first = false;
          store.col = col;
          store.ready = true;
          for (const [id, x] of Object.entries(local)) if (!remote[id] || (x.maj || 0) > (remote[id].maj || 0)) queueDb(id);
          if (!local[planId] && plan.exemple && !dirty && Object.keys(local).length) {
            const recent = Object.entries(local).sort((a, b) => (b[1].maj || 0) - (a[1].maj || 0))[0];
            openPlan(recent[0], recent[1].plan);
            return;
          }
        }
        if (reload) { plan = E.normalize(local[planId].plan); render(); }
        renderStatus();
      }, () => { store.col = null; renderStatus(); });
    } catch (e) { /* hors connexion : le navigateur suffit */ }
  }

  // ---------- gestion des prévisionnels ----------
  function openPlan(id, p, opts = {}) {
    persist();
    planId = id;
    plan = E.normalize(p);
    history = [];
    future = [];
    dirty = !!opts.save;
    lastSave = opts.save ? '' : (lsGet(LS_PLANS, {})[id] ? 'local' : '');
    if (!plan.exemple) lsSet(LS_CUR, id);
    render();
    if (opts.save) persist();
  }
  function refreshPlanList() {
    const all = lsGet(LS_PLANS, {});
    const items = Object.entries(all).sort((a, b) => (b[1].maj || 0) - (a[1].maj || 0));
    if (!all[planId]) items.unshift([planId, { nom: plan.nom + (plan.exemple ? ' (non enregistré)' : '') }]);
    $('#plan-select').innerHTML = items.map(([id, x]) => `<option value="${esc(id)}"${id === planId ? ' selected' : ''}>${esc(x.nom || 'Sans nom')}</option>`).join('');
  }

  // ---------- remplissage ----------
  function openFill(base, label) {
    fillBase = base;
    $('#fill-title').textContent = 'Remplir : ' + label;
    const opts = range(N).map(m => `<option value="${m}">${lblMois(m)} (mois ${m + 1})</option>`).join('');
    $('#fill-from').innerHTML = opts;
    $('#fill-to').innerHTML = opts;
    $('#fill-from').value = String(year * 12);
    $('#fill-to').value = String(N - 1);
    const a = getP(base);
    $('#fill-v').value = fnum(a[year * 12] || 0);
    $('#fill-g').innerHTML = Y5.map(y => `<label>${anLbl(y)}<input id="fill-g${y}" inputmode="decimal" value="0" autocomplete="off"></label>`).join('');
    $('#fill-round').checked = /commandes|effectifs/.test(base);
    $('#dlg-fill').showModal();
  }
  function applyFill(zero) {
    const a = getP(fillBase);
    pushHistory();
    if (zero) a.fill(0);
    else {
      const from = +$('#fill-from').value, to = +$('#fill-to').value;
      const g = Y5.map(y => parseNum($(`#fill-g${y}`).value) / 100);
      const round = $('#fill-round').checked;
      let v = parseNum($('#fill-v').value);
      for (let m = Math.min(from, to); m <= Math.max(from, to); m++) {
        if (m > Math.min(from, to)) v *= 1 + g[Math.floor(m / 12)];
        a[m] = round ? Math.round(v) : Math.round(v * 100) / 100;
      }
    }
    $('#dlg-fill').close();
    changed(true);
  }

  // ---------- exports ----------
  const slug = () => (plan.nom || 'previsionnel').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60) || 'previsionnel';
  async function saveFile(name, data) {
    if (inClaude) {
      if (!downloads) { toast('Le téléchargement est indisponible ici : utilisez « Copier ».'); return; }
      try { await downloads.save({ filename: name, data }); toast('Fichier prêt : ' + name); }
      catch (e) { if (!e || e.code !== 'declined') toast('Téléchargement impossible : ' + ((e && e.message) || 'erreur')); }
      return;
    }
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  function loadScript(src) {
    return new Promise((ok, ko) => {
      if (window.XLSX) return ok();
      const s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = () => ko(new Error('chargement de la bibliothèque Excel impossible'));
      document.head.append(s);
    });
  }
  async function exportXlsx() {
    toast('Préparation du classeur…');
    try { await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'); }
    catch (e) { toast('Export Excel indisponible hors connexion : utilisez « Copier le tableau ».'); return; }
    const X = window.XLSX;
    const wb = X.utils.book_new();
    for (const s of [specSynth(), specCR(), specPF(), specBilan(), specTreso(true)]) {
      const aoa = [[s.title + ' · ' + (plan.nom || '')], [], ['', ...s.head]];
      s.rows.forEach(r => aoa.push(r.v ? [r.l, ...r.v.map(v => (r.f === 'pct' ? Math.round((v || 0) * 10000) / 10000 : r.f === 'dec' ? Math.round((v || 0) * 10) / 10 : r0(v)))] : [r.l]));
      const ws = X.utils.aoa_to_sheet(aoa);
      s.rows.forEach((r, i) => {
        if (!r.v) return;
        r.v.forEach((_, j) => {
          const c = ws[X.utils.encode_cell({ r: i + 3, c: j + 1 })];
          if (c) c.z = r.f === 'pct' ? '0.0%' : r.f === 'dec' ? '0.0' : '#,##0';
        });
      });
      ws['!cols'] = [{ wch: 46 }, ...s.head.map(() => ({ wch: 13 }))];
      X.utils.book_append_sheet(wb, ws, s.sheet.slice(0, 31));
    }
    const buf = X.write(wb, { type: 'array', bookType: 'xlsx' });
    await saveFile(slug() + '.xlsx', new Blob([buf]));
  }
  const exportJson = () => saveFile(slug() + '.json', JSON.stringify(plan, null, 1));
  async function copyText(txt, msg) {
    try { await navigator.clipboard.writeText(txt); toast(msg); }
    catch (e) { toast('Copie refusée par le navigateur.'); }
  }
  async function importPlan() {
    let txt = $('#import-text').value.trim();
    const f = $('#import-file').files[0];
    if (!txt && f) txt = await f.text();
    if (!txt) { toast('Choisissez un fichier ou collez une sauvegarde.'); return; }
    let p;
    try { p = JSON.parse(txt); } catch (e) { toast("Ce contenu n'est pas une sauvegarde valide (JSON)."); return; }
    if (!p || typeof p !== 'object' || !Array.isArray(p.activites)) { toast('Sauvegarde non reconnue : il manque les activités.'); return; }
    delete p.exemple;
    openPlan(newId(), p, { save: true });
    $('#import-text').value = '';
    $('#import-file').value = '';
    $('#dlg-file').close();
    toast('Prévisionnel importé : ' + plan.nom);
  }

  let toastTimer = 0;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), 3200);
  }

  // ---------- collage depuis un tableur ----------
  function pasteGrid(e) {
    const el = e.target;
    if (!el.matches || !el.matches('input.cell')) return;
    const txt = (e.clipboardData || window.clipboardData).getData('text');
    if (!/[\t\n]/.test(txt.trim())) return;
    e.preventDefault();
    pushHistory();
    const rows = txt.replace(/\r/g, '').replace(/\n$/, '').split('\n').map(l => l.split('\t'));
    const m0 = +el.dataset.k.split('.').pop();
    let tr = el.closest('tr');
    for (const cols of rows) {
      if (!tr) break;
      const base = tr.dataset.base;
      if (base) cols.forEach((c, j) => { if (m0 + j < N) getP(base)[m0 + j] = parseNum(c); });
      tr = tr.nextElementSibling;
    }
    changed(true);
    toast('Valeurs collées');
  }

  // ---------- événements ----------
  const view = $('#view');
  document.addEventListener('focusin', e => { if (e.target.dataset && e.target.dataset.k) before = snap(); });
  document.addEventListener('input', e => {
    const el = e.target, k = el.dataset && el.dataset.k;
    if (!k) return;
    const t = el.dataset.t;
    let v;
    if (t === 'b') v = el.checked;
    else if (t === 't' || t === 's') v = el.value;
    else if (t === 'm') { if (!/^\d{4}-\d{2}$/.test(el.value)) return; v = el.value; }
    else { v = parseNum(el.value); if (t === 'p') v /= 100; }
    setP(k, v);
    changed(false);
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'plan-select') {
      const all = lsGet(LS_PLANS, {});
      if (all[el.value]) { openPlan(el.value, all[el.value].plan); $('#dlg-file').close(); }
      return;
    }
    if (!el.dataset || !el.dataset.k) return;
    const now = snap();
    if (before && before !== now) { pushHistory(before); before = now; }
    if (el.dataset.r || el.dataset.t === 'b' || el.dataset.t === 's') render();
    else if (el.dataset.t !== 't' && el.dataset.t !== 'm') el.value = show(getP(el.dataset.k), el.dataset.t);
  });
  view.addEventListener('paste', pasteGrid);
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); document.activeElement.blur(); undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); document.activeElement.blur(); redo(); }
  });
  let delArmed = false;
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const add = (path, item) => { pushHistory(); getP(path).push(item); changed(true); };
    switch (act) {
      case 'year': year = +b.dataset.y; renderView(); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'del': {
        const ks = b.dataset.k.split('.');
        const i = +ks.pop();
        pushHistory();
        getP(ks.join('.')).splice(i, 1);
        changed(true);
        break;
      }
      case 'add-activite': add('activites', E.newActivite('Activité ' + (plan.activites.length + 1))); break;
      case 'add-poste': add('personnel', { poste: 'Nouveau poste', type: 'salarie', salaires: [0, 0, 0, 0, 0], effectifs: E.zeros() }); break;
      case 'add-cext': add('chargesExternes', { id: 'c-' + Date.now().toString(36), poste: 'Nouveau poste', fixe: 0, variable: 0, base: 'ca' }); break;
      case 'add-charge': add('autresCharges', { poste: 'Nouvelle charge', montants: E.zeros() }); break;
      case 'add-invest': add('investissements', { nom: 'Nouvel investissement', montants: E.zeros(), duree: 3, creditBail: false }); break;
      case 'add-subv': add('tresorerie.subventions', { nom: 'Subvention', montants: E.zeros() }); break;
      case 'add-cc': add('tresorerie.comptesCourants', { nom: 'Compte courant', montants: E.zeros(), remboursements: E.zeros() }); break;
      case 'add-av': add('tresorerie.avances', { nom: 'Avance remboursable', montants: E.zeros(), remboursements: E.zeros() }); break;
      case 'fill': openFill(b.dataset.base, b.dataset.label); break;
      case 'fill-apply': applyFill(false); break;
      case 'fill-zero': applyFill(true); break;
      case 'copy': copyText(tsv(tables[b.dataset.id]), 'Tableau copié : collez-le dans votre tableur ou votre business plan.'); break;
      case 'preset-defaut': pushHistory(); plan.params = E.defaultParams(); changed(true); toast('Valeurs par défaut rétablies'); break;
      case 'preset-fisy': pushHistory(); plan.params = E.fisyParams(); changed(true); toast("Paramètres d'origine de FISY appliqués"); break;
      case 'file': refreshPlanList(); delArmed = false; $('#b-delete').textContent = 'Supprimer'; renderStatus(); $('#dlg-file').showModal(); break;
      case 'new': $('#dlg-file').open && $('#dlg-file').close(); openPlan(newId(), E.newPlan(), { save: true }); location.hash = 'projet'; toast('Nouveau prévisionnel créé'); break;
      case 'example': $('#dlg-file').close(); openPlan(newId(), EX.exemple()); location.hash = 'synthese'; break;
      case 'dup': {
        const p = JSON.parse(snap());
        p.nom = (p.nom || 'Prévisionnel') + ' (copie)';
        delete p.exemple;
        $('#dlg-file').close();
        openPlan(newId(), p, { save: true });
        toast('Copie créée');
        break;
      }
      case 'delete-plan': {
        if (!delArmed) { delArmed = true; b.textContent = 'Confirmer la suppression'; break; }
        const all = lsGet(LS_PLANS, {});
        delete all[planId];
        lsSet(LS_PLANS, all);
        queueDb(planId);
        dirty = false;
        const rest = Object.entries(all).sort((x, y) => (y[1].maj || 0) - (x[1].maj || 0));
        $('#dlg-file').close();
        if (rest.length) openPlan(rest[0][0], rest[0][1].plan); else openPlan(newId(), EX.exemple());
        toast('Prévisionnel supprimé');
        break;
      }
      case 'export-xlsx': exportXlsx(); break;
      case 'export-json': exportJson(); break;
      case 'copy-json': copyText(JSON.stringify(plan), 'Sauvegarde copiée'); break;
      case 'import': importPlan(); break;
    }
  });
  window.addEventListener('hashchange', () => { renderTabs(); renderView(); window.scrollTo({ top: 0 }); });

  // ---------- démarrage ----------
  function start(data) {
    const all = lsGet(LS_PLANS, {});
    const cur = lsGet(LS_CUR, '');
    if (data && data.plan) { planId = data.planId || newId(); plan = E.normalize(data.plan); }
    else if (cur && all[cur]) { planId = cur; plan = E.normalize(all[cur].plan); lastSave = 'local'; }
    else { planId = newId(); plan = E.normalize(EX.exemple()); }
    render();
    if (window.claude && window.claude.hot && window.claude.hot.snapshot) window.claude.hot.snapshot(() => ({ plan, planId }));
    if (inClaude) {
      window.claude.use('downloads').then(d => {
        downloads = d;
        if (!d) { $('#b-xlsx').hidden = true; $('#b-json').hidden = true; }
      }).catch(() => {});
      connectDb();
    }
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
}
