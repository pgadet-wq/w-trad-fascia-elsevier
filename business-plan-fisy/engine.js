/*
 * Moteur de calcul du prévisionnel financier, au format FISY Essentiel.
 *
 * Reprend la logique des onglets de FISY (https://github.com/Emanuel-Allely/Fisy, licence CC0) :
 * Config, Personnel, Charges externes, Investissements, Commandes, Trésorerie
 * -> Comptes de résultats, Plan de financement, Bilans, Trésorerie mensuelle, BFR, TVA.
 *
 * Horizon : 5 ans, 60 mois. Tous les montants sont en euros HT, sauf la TVA.
 * Fonctionne dans le navigateur (window.FisyEngine) et sous Node (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FisyEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const N = 60;
  const Y = 5;

  // ---------- utilitaires ----------
  const zeros = () => new Array(N).fill(0);
  const num = v => {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    const x = parseFloat(v);
    return isFinite(x) ? x : 0;
  };
  const arr = a => {
    const r = zeros();
    if (Array.isArray(a)) for (let i = 0; i < N; i++) r[i] = num(a[i]);
    return r;
  };
  const clamp01 = x => Math.min(1, Math.max(0, num(x)));
  const yearOf = m => Math.floor(m / 12);
  const yearSum = a => {
    const r = new Array(Y).fill(0);
    for (let m = 0; m < N; m++) r[yearOf(m)] += a[m];
    return r;
  };
  const endOfYear = a => [0, 1, 2, 3, 4].map(y => a[y * 12 + 11]);
  const add = (...as) => {
    const r = zeros();
    for (const a of as) for (let i = 0; i < N; i++) r[i] += a[i];
    return r;
  };
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const scale = (a, k) => a.map(v => v * k);
  const cumsum = a => {
    let s = 0;
    return a.map(v => (s += v));
  };
  const addY = (...as) => {
    const r = new Array(Y).fill(0);
    for (const a of as) for (let i = 0; i < Y; i++) r[i] += a[i];
    return r;
  };
  const pmt = (r, n, pv) => {
    if (n <= 0 || pv === 0) return 0;
    if (r === 0) return pv / n;
    return (pv * r) / (1 - Math.pow(1 + r, -n));
  };
  const clone = o => JSON.parse(JSON.stringify(o));

  // ---------- valeurs par défaut ----------
  // Valeurs indicatives (droit français, 2025-2026). FISY d'origine : millésime 2018.
  function defaultParams() {
    return {
      chargesPatronales: 0.43,
      chargesSalariales: 0.22,
      gratification: 669.9, // 4,35 € x 154 h (2025)
      tvaGenerique: 0.2,
      pretCT: { taux: 0.045, duree: 36 },
      pretLT: { taux: 0.04, duree: 60 },
      is: { tauxReduit: 0.15, seuil: 42500, taux: 0.25 },
      taxes: {
        apprentissage: 0.0068,
        formation: [
          { sous: 11, taux: 0.0055 },
          { sous: null, taux: 0.01 }
        ],
        peec: { seuil: 50, taux: 0.0045 },
        c3s: { seuil: 19000000, abattement: 19000000, taux: 0.0016 },
        cfe: { forfait: 200, taux: 0.2726 },
        cvae: [
          { des: 500000, taux: 0.0009 },
          { des: 3000000, taux: 0.0026 },
          { des: 10000000, taux: 0.0028 }
        ]
      },
      // 'exact' : tableau d'amortissement réel ; 'fisy' : approximation FISY par le taux actuariel
      interets: 'exact',
      // 'prorata' : amortissement au mois près ; 'annuel' : année pleine dès l'acquisition (FISY)
      amortissement: 'prorata'
    };
  }

  // Paramètres du classeur FISY Essentiel d'origine (millésime 2018), pour comparer avec un fichier FISY.
  function fisyParams() {
    const p = defaultParams();
    p.gratification = 577.5;
    p.pretCT = { taux: 0.02, duree: 36 };
    p.pretLT = { taux: 0.04, duree: 60 };
    p.is = { tauxReduit: 0.15, seuil: 38120, taux: 1 / 3 };
    p.taxes = {
      apprentissage: 0.0068,
      formation: [
        { sous: 10, taux: 0.0055 },
        { sous: 20, taux: 0.0105 },
        { sous: null, taux: 0.016 }
      ],
      peec: { seuil: 20, taux: 0.0045 },
      c3s: { seuil: 760000, abattement: 0, taux: 0.0016 },
      cfe: { forfait: 200, taux: 0.2726 },
      cvae: [
        { des: 500000, taux: 0.005 },
        { des: 3000000, taux: 0.014 },
        { des: 10000000, taux: 0.015 }
      ]
    };
    p.interets = 'fisy';
    p.amortissement = 'annuel';
    return p;
  }

  function defaultChargesExternes() {
    return [
      { id: 'deplacements', poste: 'Frais de déplacement', fixe: 2000, variable: 0.02, base: 'ca' },
      { id: 'honoraires', poste: 'Honoraires', fixe: 5000, variable: 200, base: 'effectif' },
      { id: 'marketing', poste: 'Marketing', fixe: 10000, variable: 0.03, base: 'ca' },
      { id: 'locaux', poste: 'Locaux', fixe: 1500, variable: 1500, base: 'effectif' },
      { id: 'telephonie', poste: 'Téléphonie', fixe: 1500, variable: 200, base: 'effectif' },
      { id: 'assurance', poste: 'Assurance', fixe: 5000, variable: 0.02, base: 'ca' },
      { id: 'fournitures', poste: 'Fournitures', fixe: 500, variable: 200, base: 'effectif' },
      { id: 'informatique', poste: 'Informatique', fixe: 1000, variable: 200, base: 'effectif' },
      { id: 'banque', poste: 'Frais bancaires', fixe: 500, variable: 0.005, base: 'ca' },
      { id: 'divers', poste: 'Divers', fixe: 0, variable: 0, base: 'ca' }
    ];
  }

  function newActivite(nom) {
    return {
      nom: nom || 'Nouvelle activité',
      prix: 0, delaiLivraison: 0, delaiPaiement: 0, acompte: 0, tvaVente: 0.2,
      cout: 0, delaiLivraisonAchat: 0, delaiPaiementAchat: 0, acompteAchat: 0, tvaAchat: 0.2,
      commandes: zeros()
    };
  }

  function debutParDefaut() {
    const d = new Date();
    const y = d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear();
    const m = d.getMonth() === 11 ? 1 : d.getMonth() + 2;
    return y + '-' + String(m).padStart(2, '0');
  }

  function newPlan(nom) {
    return {
      v: 1,
      nom: nom || 'Nouveau prévisionnel',
      debut: debutParDefaut(),
      activites: [newActivite('Activité 1')],
      chargesExternes: defaultChargesExternes(),
      autresCharges: [],
      personnel: [
        { poste: 'Dirigeant', type: 'tns', salaires: [0, 0, 0, 0, 0], effectifs: zeros() }
      ],
      investissements: [],
      apports: { montants: zeros(), duree: 0 },
      tresorerie: {
        initial: 0,
        capitalFondateurs: zeros(),
        capitalInvestisseurs: zeros(),
        pretCT: zeros(),
        pretLT: zeros(),
        stocks: zeros(),
        subventions: [],
        comptesCourants: [],
        avances: []
      },
      params: defaultParams()
    };
  }

  // Complète un plan partiel (import, ancienne version) avec les valeurs par défaut.
  function normalize(p) {
    const base = newPlan();
    const out = Object.assign(base, clone(p || {}));
    const dp = defaultParams();
    out.params = Object.assign(dp, out.params || {});
    out.params.pretCT = Object.assign(dp.pretCT, (p && p.params && p.params.pretCT) || {});
    out.params.pretLT = Object.assign(dp.pretLT, (p && p.params && p.params.pretLT) || {});
    out.params.is = Object.assign(dp.is, (p && p.params && p.params.is) || {});
    out.params.taxes = Object.assign(dp.taxes, (p && p.params && p.params.taxes) || {});
    out.activites = (out.activites || []).map(a => Object.assign(newActivite(), a, { commandes: arr(a.commandes) }));
    out.chargesExternes = Array.isArray(out.chargesExternes) ? out.chargesExternes : defaultChargesExternes();
    out.autresCharges = (out.autresCharges || []).map(c => ({ poste: c.poste || '', montants: arr(c.montants) }));
    out.personnel = (out.personnel || []).map(x => ({
      poste: x.poste || '',
      type: ['tns', 'salarie', 'stagiaire'].includes(x.type) ? x.type : 'salarie',
      salaires: [0, 1, 2, 3, 4].map(i => num((x.salaires || [])[i])),
      effectifs: arr(x.effectifs)
    }));
    out.investissements = (out.investissements || []).map(x => ({
      nom: x.nom || '', montants: arr(x.montants), duree: num(x.duree), creditBail: !!x.creditBail
    }));
    out.apports = { montants: arr(out.apports && out.apports.montants), duree: num(out.apports && out.apports.duree) };
    const t = Object.assign(base.tresorerie, out.tresorerie || {});
    ['capitalFondateurs', 'capitalInvestisseurs', 'pretCT', 'pretLT', 'stocks'].forEach(k => (t[k] = arr(t[k])));
    t.initial = num(t.initial);
    t.subventions = (t.subventions || []).map(s => ({ nom: s.nom || '', montants: arr(s.montants) }));
    t.comptesCourants = (t.comptesCourants || []).map(s => ({ nom: s.nom || '', montants: arr(s.montants), remboursements: arr(s.remboursements) }));
    t.avances = (t.avances || []).map(s => ({ nom: s.nom || '', montants: arr(s.montants), remboursements: arr(s.remboursements) }));
    out.tresorerie = t;
    if (!/^\d{4}-\d{2}$/.test(out.debut || '')) out.debut = debutParDefaut();
    return out;
  }

  // ---------- calculs ----------
  function tierSous(tiers, x) {
    for (const t of tiers || []) if (t.sous === null || t.sous === undefined || x < num(t.sous)) return num(t.taux);
    return 0;
  }
  function tierDes(tiers, x) {
    let r = 0;
    for (const t of tiers || []) if (x >= num(t.des)) r = num(t.taux);
    return r;
  }

  // Échéancier d'un emprunt : chaque tranche reçue au mois k est remboursée par mensualités
  // constantes à partir du mois k, sur `duree` mois (comme la formule PMT de FISY).
  function emprunt(recus, taux, duree) {
    const r = num(taux) / 12;
    const n = Math.max(0, Math.round(num(duree)));
    const paiements = zeros();
    const interets = zeros();
    for (let k = 0; k < N; k++) {
      const P = recus[k];
      if (!P) continue;
      const p = pmt(r, n, P);
      let B = P;
      for (let j = 0; j < n && k + j < N; j++) {
        const i = B * r;
        paiements[k + j] += p;
        interets[k + j] += i;
        B -= p - i;
      }
    }
    // Taux actuariel FISY : intérêts totaux / capital emprunté
    const ta = n > 0 ? (pmt(r, n, 10) * n - 10) / 10 : 0;
    return { paiements, interets, tauxActuariel: ta };
  }

  function compute(input) {
    const plan = normalize(input);
    const P = plan.params;
    const T = plan.tresorerie;

    // --- Commandes, chiffre d'affaires, charges variables ---
    const parActivite = plan.activites.map(a => {
      const cmd = arr(a.commandes);
      const prix = num(a.prix), cout = num(a.cout);
      const dV = Math.max(0, Math.round(num(a.delaiLivraison) + num(a.delaiPaiement)));
      const dA = Math.max(0, Math.round(num(a.delaiLivraisonAchat) + num(a.delaiPaiementAchat)));
      const acV = clamp01(a.acompte), acA = clamp01(a.acompteAchat);
      const ca = cmd.map(q => q * prix);
      const caEnc = cmd.map((q, m) => (acV * q + (m >= dV ? cmd[m - dV] : 0) * (1 - acV)) * prix);
      const cv = cmd.map(q => q * cout);
      const cvDec = cmd.map((q, m) => (acA * q + (m >= dA ? cmd[m - dA] : 0) * (1 - acA)) * cout);
      return {
        nom: a.nom, cmd, ca, caEnc, cv, cvDec,
        tvaCollectee: scale(caEnc, num(a.tvaVente)),
        tvaDeductible: scale(cvDec, num(a.tvaAchat))
      };
    });
    const sumAct = k => add(...parActivite.map(x => x[k]), zeros());
    const ca = sumAct('ca'), caEnc = sumAct('caEnc'), cv = sumAct('cv'), cvDec = sumAct('cvDec');
    const caAn = yearSum(ca), caEncAn = yearSum(caEnc), cvAn = yearSum(cv);

    // --- Personnel ---
    const brut = zeros(), chargesPat = zeros(), effTotal = zeros();
    const parPoste = plan.personnel.map(x => {
      const b = zeros(), c = zeros();
      for (let m = 0; m < N; m++) {
        const eff = x.effectifs[m];
        b[m] = (x.salaires[yearOf(m)] * eff) / 12;
        if (x.type === 'tns') c[m] = 0;
        else if (x.type === 'stagiaire') c[m] = eff > 0 && b[m] / eff <= num(P.gratification) ? 0 : num(P.chargesPatronales) * b[m];
        else c[m] = num(P.chargesPatronales) * b[m];
        brut[m] += b[m];
        chargesPat[m] += c[m];
        effTotal[m] += eff;
      }
      return { poste: x.poste, type: x.type, brut: b, charges: c, etp: yearSum(x.effectifs).map(v => v / 12) };
    });
    const personnel = add(brut, chargesPat);
    const etpAn = yearSum(effTotal).map(v => v / 12);
    const masseBruteAn = yearSum(brut);

    // --- Charges externes ---
    const chargesAuto = plan.chargesExternes.map(c => {
      const an = [0, 1, 2, 3, 4].map(y => num(c.fixe) + num(c.variable) * (c.base === 'effectif' ? etpAn[y] : caEncAn[y]));
      const mens = zeros();
      for (let m = 0; m < N; m++) mens[m] = an[yearOf(m)] / 12;
      return { id: c.id, poste: c.poste, annuel: an, mensuel: mens };
    });
    const chargesPerso = plan.autresCharges.map(c => ({ poste: c.poste, mensuel: arr(c.montants), annuel: yearSum(arr(c.montants)) }));
    const chargesExt = add(...chargesAuto.map(c => c.mensuel), ...chargesPerso.map(c => c.mensuel), zeros());
    const locaux = chargesAuto.find(c => c.id === 'locaux');
    const locauxAn = locaux ? locaux.annuel : [0, 0, 0, 0, 0];

    // --- Investissements ---
    const invest = zeros(), creditBail = zeros();
    const dotM = zeros();
    let dotAnFisy = [0, 0, 0, 0, 0];
    const lignesAmort = plan.investissements.filter(x => !x.creditBail).map(x => ({ montants: x.montants, duree: x.duree }));
    plan.investissements.forEach(x => {
      for (let m = 0; m < N; m++) (x.creditBail ? creditBail : invest)[m] += x.montants[m];
    });
    const apports = plan.apports.montants;
    lignesAmort.push({ montants: apports, duree: plan.apports.duree });
    lignesAmort.forEach(l => {
      const d = num(l.duree);
      if (d <= 0) return;
      // FISY : dotation annuelle = somme des investissements des d dernières années / d
      const an = yearSum(l.montants);
      dotAnFisy = dotAnFisy.map((v, y) => {
        let s = 0;
        for (let j = 0; j < d && y - j >= 0; j++) s += an[y - j] / d;
        return v + s;
      });
      // Prorata temporis, au mois près
      const nm = Math.round(d * 12);
      for (let k = 0; k < N; k++) {
        if (!l.montants[k]) continue;
        for (let j = 0; j < nm && k + j < N; j++) dotM[k + j] += l.montants[k] / nm;
      }
    });
    const dotAn = P.amortissement === 'annuel' ? dotAnFisy : yearSum(dotM);

    // --- Financements ---
    const subv = add(...T.subventions.map(s => s.montants), zeros());
    const cc = add(...T.comptesCourants.map(s => s.montants), zeros());
    const ccRemb = add(...T.comptesCourants.map(s => s.remboursements), zeros());
    const av = add(...T.avances.map(s => s.montants), zeros());
    const avRemb = add(...T.avances.map(s => s.remboursements), zeros());
    const ect = emprunt(T.pretCT, P.pretCT.taux, P.pretCT.duree);
    const elt = emprunt(T.pretLT, P.pretLT.taux, P.pretLT.duree);
    const paiementsPrets = add(ect.paiements, elt.paiements);
    const interetsAn = P.interets === 'fisy'
      ? addY(yearSum(ect.paiements).map(v => v * (1 - 1 / (1 + ect.tauxActuariel))),
             yearSum(elt.paiements).map(v => v * (1 - 1 / (1 + elt.tauxActuariel))))
      : yearSum(add(ect.interets, elt.interets));

    // --- Compte de résultat (partie 1, avant impôts et taxes) ---
    const extAn = addY(yearSum(chargesExt), yearSum(creditBail));
    const mbAn = caAn.map((v, i) => v - cvAn[i]);
    const vaAn = mbAn.map((v, i) => v - extAn[i]);

    // --- Impôts et taxes ---
    const tx = P.taxes;
    const taxes = {
      apprentissage: masseBruteAn.map(m => num(tx.apprentissage) * m),
      formation: masseBruteAn.map((m, y) => tierSous(tx.formation, etpAn[y]) * m),
      peec: masseBruteAn.map((m, y) => (etpAn[y] >= num(tx.peec.seuil) ? num(tx.peec.taux) * m : 0)),
      c3s: caAn.map(c => (c >= num(tx.c3s.seuil) ? num(tx.c3s.taux) * Math.max(0, c - num(tx.c3s.abattement)) : 0)),
      cfe: locauxAn.map(l => num(tx.cfe.forfait) + (l * num(tx.cfe.taux)) / 10),
      cvae: caAn.map((c, y) => tierDes(tx.cvae, c) * Math.max(0, vaAn[y]))
    };
    const impotsAn = addY(taxes.apprentissage, taxes.formation, taxes.peec, taxes.c3s, taxes.cfe, taxes.cvae);

    // --- Compte de résultat (suite) ---
    const subvAn = yearSum(subv);
    const persAn = yearSum(personnel);
    const ebeAn = vaAn.map((v, i) => v + subvAn[i] - impotsAn[i] - persAn[i]);
    const rexAn = ebeAn.map((v, i) => v - dotAn[i]);
    const rcAn = rexAn.map((v, i) => v - interetsAn[i]);
    const reports = [0, 0, 0, 0, 0];
    for (let y = 1; y < Y; y++) {
      const s = rcAn[y - 1] + reports[y - 1];
      reports[y] = s < 0 ? s : 0;
    }
    const isP = P.is;
    const isAn = rcAn.map((v, y) => {
      const b = v + reports[y];
      if (b <= 0) return 0;
      const s = num(isP.seuil);
      return b < s ? b * num(isP.tauxReduit) : s * num(isP.tauxReduit) + (b - s) * num(isP.taux);
    });
    const rnAn = rcAn.map((v, i) => v - isAn[i]);

    // IS : solde de N-1 + acomptes de 25 % aux 3e, 6e, 9e et 12e mois de l'exercice suivant
    const isPaye = zeros();
    for (let y = 1; y < Y; y++) {
      const b = y * 12;
      isPaye[b + 2] += isAn[y - 1] - (y >= 2 ? isAn[y - 2] : 0) + 0.25 * isAn[y - 1];
      isPaye[b + 5] += 0.25 * isAn[y - 1];
      isPaye[b + 8] += 0.25 * isAn[y - 1];
      isPaye[b + 11] += 0.25 * isAn[y - 1];
    }
    const taxesMens = zeros();
    for (let m = 0; m < N; m++) taxesMens[m] = impotsAn[yearOf(m)] / 12;
    const impotsDecaisses = add(taxesMens, isPaye);

    // --- TVA ---
    const tvaCollectee = add(...parActivite.map(x => x.tvaCollectee), zeros());
    const tvaDeductible = add(...parActivite.map(x => x.tvaDeductible), scale(add(invest, creditBail, chargesExt), num(P.tvaGenerique)));
    const tvaReversee = zeros(), rembTva = zeros();
    for (let m = 1; m < N; m++) {
      tvaReversee[m] = tvaCollectee[m - 1];
      rembTva[m] = tvaDeductible[m - 1];
    }

    // --- Trésorerie mensuelle ---
    const enc = {
      caEnc, tvaCollectee, rembTva,
      capitalFondateurs: T.capitalFondateurs, capitalInvestisseurs: T.capitalInvestisseurs,
      pretCT: T.pretCT, pretLT: T.pretLT, subventions: subv, comptesCourants: cc, avances: av
    };
    const dec = {
      stocks: T.stocks, achats: cvDec, chargesExternes: chargesExt, tvaDeductible, tvaReversee,
      personnel, impots: impotsDecaisses, investissements: invest, creditBail,
      rembCT: ect.paiements, rembLT: elt.paiements, rembComptesCourants: ccRemb, rembAvances: avRemb
    };
    const totalEnc = add(...Object.values(enc));
    const totalDec = add(...Object.values(dec));
    const soldeDebut = zeros(), soldeFin = zeros();
    for (let m = 0; m < N; m++) {
      soldeDebut[m] = m === 0 ? T.initial : soldeFin[m - 1];
      soldeFin[m] = soldeDebut[m] + totalEnc[m] - totalDec[m];
    }

    // --- BFR ---
    const creancesClients = cumsum(sub(ca, caEnc));
    const dettesFournisseurs = cumsum(sub(cv, cvDec));
    const stocksCumul = cumsum(T.stocks);
    const bfr = creancesClients.map((v, m) => v - dettesFournisseurs[m] + tvaDeductible[m] - tvaCollectee[m] + stocksCumul[m]);

    // --- Plan de financement ---
    const bfrFin = endOfYear(bfr);
    const cafAn = rnAn.map((v, i) => v + dotAn[i] - subvAn[i]);
    const isPayeAn = yearSum(isPaye);
    const pf = {
      varBfr: bfrFin.map((v, y) => v - (y ? bfrFin[y - 1] : 0)),
      investissement: yearSum(invest),
      apportNature: yearSum(apports),
      creditBail: yearSum(creditBail),
      rembPrets: yearSum(paiementsPrets).map((v, i) => v - interetsAn[i]),
      rembComptesCourants: yearSum(ccRemb),
      rembAvances: yearSum(avRemb),
      cafNegative: cafAn.map(v => (v < 0 ? -v : 0)),
      capitalFondateurs: yearSum(T.capitalFondateurs),
      capitalInvestisseurs: yearSum(T.capitalInvestisseurs),
      comptesCourants: yearSum(cc),
      pretCT: yearSum(T.pretCT),
      pretLT: yearSum(T.pretLT),
      avances: yearSum(av),
      subventions: subvAn,
      cafPositive: cafAn.map(v => (v > 0 ? v : 0)),
      detteIS: isAn.map((v, i) => v - isPayeAn[i])
    };
    pf.totalEmplois = addY(pf.varBfr, pf.investissement, pf.apportNature, pf.creditBail, pf.rembPrets, pf.rembComptesCourants, pf.rembAvances, pf.cafNegative);
    pf.quasiFondsPropres = addY(pf.capitalFondateurs, pf.capitalInvestisseurs, pf.apportNature, pf.comptesCourants);
    pf.totalRessources = addY(pf.quasiFondsPropres, pf.pretCT, pf.pretLT, pf.creditBail, pf.avances, pf.subventions, pf.cafPositive, pf.detteIS);
    pf.excedent = pf.totalRessources.map((v, i) => v - pf.totalEmplois[i]);
    pf.excedentDebut = [0, 0, 0, 0, 0];
    pf.excedentCumule = [0, 0, 0, 0, 0];
    for (let y = 0; y < Y; y++) {
      pf.excedentDebut[y] = y ? pf.excedentCumule[y - 1] : 0;
      pf.excedentCumule[y] = pf.excedentDebut[y] + pf.excedent[y];
    }

    // --- Bilans (fin d'année) ---
    const cumY = a => {
      let s = 0;
      return a.map(v => (s += v));
    };
    const immoBrut = cumY(addY(pf.investissement, pf.apportNature));
    const amortCumul = cumY(dotAn);
    const pretsRestants = endOfYear(cumsum(sub(add(T.pretCT, T.pretLT, av), add(paiementsPrets, avRemb))))
      .map((v, y) => v + cumY(interetsAn)[y]);
    const bilan = {
      immoBrut,
      amortissements: amortCumul,
      immoNet: immoBrut.map((v, i) => v - amortCumul[i]),
      stocks: endOfYear(stocksCumul),
      creancesClients: endOfYear(creancesClients),
      creancesTVA: endOfYear(tvaDeductible),
      tresorerie: endOfYear(soldeFin),
      capital: cumY(addY(pf.capitalFondateurs, pf.capitalInvestisseurs, pf.apportNature)),
      comptesCourants: cumY(pf.comptesCourants.map((v, i) => v - pf.rembComptesCourants[i])),
      reserves: cumY(rnAn).map(v => v + T.initial),
      prets: pretsRestants,
      dettesFournisseurs: endOfYear(dettesFournisseurs),
      detteTVA: endOfYear(tvaCollectee),
      detteFiscale: cumY(isAn).map((v, i) => v - cumY(isPayeAn)[i])
    };
    bilan.actifImmobilise = bilan.immoNet;
    bilan.actifCirculant = addY(bilan.stocks, bilan.creancesClients, bilan.creancesTVA, bilan.tresorerie);
    bilan.totalActif = addY(bilan.actifImmobilise, bilan.actifCirculant);
    bilan.capitauxPropres = addY(bilan.capital, bilan.comptesCourants, bilan.reserves);
    bilan.dettes = addY(bilan.prets, bilan.dettesFournisseurs, bilan.detteTVA, bilan.detteFiscale);
    bilan.totalPassif = addY(bilan.capitauxPropres, bilan.dettes);
    bilan.ecart = bilan.totalActif.map((v, i) => v - bilan.totalPassif[i]);

    // --- Compte de résultat ---
    const pct = a => a.map((v, i) => (caAn[i] ? v / caAn[i] : 0));
    const cr = {
      ca: caAn, achats: cvAn, margeBrute: mbAn, chargesExternes: extAn, valeurAjoutee: vaAn,
      impotsTaxes: impotsAn, subventions: subvAn, personnel: persAn, ebe: ebeAn,
      dotations: dotAn, resultatExploitation: rexAn, chargesFinancieres: interetsAn,
      resultatCourant: rcAn, reportsDeficitaires: reports, is: isAn, resultatNet: rnAn,
      pctMargeBrute: pct(mbAn), pctVA: pct(vaAn), pctEBE: pct(ebeAn), pctREx: pct(rexAn), pctRC: pct(rcAn), pctRN: pct(rnAn)
    };

    // --- Synthèse ---
    const chargesFixes = addY(extAn, impotsAn, persAn, dotAn, interetsAn).map((v, i) => v - subvAn[i]);
    const pointMort = caAn.map((c, i) => (c && mbAn[i] / c ? chargesFixes[i] / (mbAn[i] / c) : 0));
    let minTreso = Infinity, moisMin = 0;
    soldeFin.forEach((v, m) => {
      if (v < minTreso) { minTreso = v; moisMin = m; }
    });
    const premierNegatif = soldeFin.findIndex(v => v < -0.005);

    return {
      plan,
      mois: N,
      activites: parActivite,
      postes: parPoste,
      chargesAuto, chargesPerso,
      mensuel: {
        ca, caEnc, cv, cvDec, brut, chargesPatronales: chargesPat, personnel, effectif: effTotal,
        chargesExternes: chargesExt, investissements: invest, creditBail, apports,
        dotations: dotM, impots: impotsDecaisses, isPaye,
        tvaCollectee, tvaDeductible, tvaReversee, rembTva,
        interets: add(ect.interets, elt.interets), paiementsPrets,
        enc, dec, totalEnc, totalDec, soldeDebut, soldeFin,
        creancesClients, dettesFournisseurs, stocks: stocksCumul, bfr
      },
      annuel: { cr, pf, bilan, taxes, etp: etpAn, masseBrute: masseBruteAn, caEncaisse: caEncAn, pointMort, chargesFixes, caf: cafAn, bfrMax: [0, 1, 2, 3, 4].map(y => Math.max(...bfr.slice(y * 12, y * 12 + 12))) },
      synthese: { minTreso, moisMin, premierNegatif, tresoFin: soldeFin[N - 1] }
    };
  }

  return { N, compute, normalize, newPlan, newActivite, defaultParams, fisyParams, defaultChargesExternes, emprunt, zeros, yearSum, clone };
});
