// Tests du moteur : node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const E = require('../engine.js');
const X = require('../exemple.js');
const { compatPlan } = require('./compat.js');

const proche = (a, b, tol, msg) => {
  assert.ok(Math.abs(a - b) <= tol, `${msg} : ${a} au lieu de ${b} (écart ${a - b})`);
};
const serie = (a, b, tol, msg) => a.forEach((v, i) => proche(v, b[i], tol, `${msg} [${i}]`));

function coherence(r, label) {
  const { bilan, pf } = r.annuel;
  // Le bilan est équilibré chaque année
  bilan.ecart.forEach((e, y) => proche(e, 0, 1e-4, `${label} : actif - passif, année ${y + 1}`));
  // L'excédent cumulé du plan de financement égale la variation de trésorerie
  pf.excedentCumule.forEach((v, y) => proche(v, bilan.tresorerie[y] - r.plan.tresorerie.initial, 1e-4, `${label} : plan de financement, année ${y + 1}`));
  // Le solde de fin de mois enchaîne sur le solde de début du mois suivant
  for (let m = 1; m < E.N; m++) assert.strictEqual(r.mensuel.soldeDebut[m], r.mensuel.soldeFin[m - 1]);
}

test("l'exemple est cohérent et reproduit le récit du guide FISY", () => {
  const r = E.compute(X.exemple());
  coherence(r, 'exemple');
  const rn = r.annuel.cr.resultatNet;
  assert.ok(rn[0] < 0, 'perte en année 1');
  assert.ok(rn.slice(1).every(v => v > 0), 'bénéfice à partir de l’année 2');
  assert.ok(r.synthese.minTreso > 0, 'trésorerie toujours positive');
});

test('un plan vide donne des états nuls mais équilibrés', () => {
  const r = E.compute(E.newPlan());
  coherence(r, 'plan vide');
});

test('un plan partiel ou ancien est complété sans erreur', () => {
  const r = E.compute({ nom: 'Partiel', activites: [{ nom: 'A', prix: '12,5', commandes: [10, 10] }] });
  coherence(r, 'plan partiel');
  assert.strictEqual(r.plan.activites[0].commandes.length, E.N);
});

test('les plans aléatoires restent équilibrés dans les deux modes de calcul', () => {
  let graine = 42;
  const alea = () => ((graine = (graine * 16807) % 2147483647) / 2147483647);
  const serieAlea = (p, max) => E.zeros().map(() => (alea() < p ? Math.round(alea() * max) : 0));
  for (let k = 0; k < 40; k++) {
    const p = compatPlan();
    p.params.interets = k % 2 ? 'exact' : 'fisy';
    p.params.amortissement = k % 3 ? 'prorata' : 'annuel';
    p.activites.forEach(a => {
      a.commandes = serieAlea(0.8, 3000);
      a.delaiLivraison = Math.floor(alea() * 3);
      a.delaiPaiement = Math.floor(alea() * 3);
      a.acompte = alea() < 0.5 ? 0 : alea();
      a.acompteAchat = alea() < 0.5 ? 0 : alea();
      a.delaiPaiementAchat = Math.floor(alea() * 3);
    });
    p.tresorerie.pretCT = serieAlea(0.05, 40000);
    p.tresorerie.pretLT = serieAlea(0.05, 80000);
    p.tresorerie.stocks = serieAlea(0.5, 5000).map(v => v - 2000);
    p.investissements.forEach(x => (x.montants = serieAlea(0.1, 9000)));
    p.personnel.push({ poste: 'Stagiaire', type: 'stagiaire', salaires: [7000, 7000, 7000, 7000, 7000], effectifs: serieAlea(0.5, 2) });
    coherence(E.compute(p), `plan aléatoire ${k}`);
  }
});

test("l'emprunt suit la formule PMT et son tableau d'amortissement", () => {
  const recus = E.zeros();
  recus[0] = 50000;
  const e = E.emprunt(recus, 0.04, 60);
  proche(e.paiements[0], 920.83, 0.01, 'mensualité');
  const paye = e.paiements.reduce((a, b) => a + b, 0);
  const interets = e.interets.reduce((a, b) => a + b, 0);
  proche(paye - interets, 50000, 1e-6, 'capital remboursé');
});

const refPath = path.join(__dirname, 'fisy_reference.json');
test('le moteur reproduit le classeur FISY Essentiel recalculé (mode compatible)', { skip: !fs.existsSync(refPath) }, () => {
  const ref = JSON.parse(fs.readFileSync(refPath, 'utf8'));
  const r = E.compute(compatPlan());
  const { cr, pf, bilan, taxes } = r.annuel;
  const tol = 0.05;
  const lignesCR = {
    9: cr.ca, 11: cr.achats, 12: cr.margeBrute, 15: cr.chargesExternes, 16: cr.valeurAjoutee,
    19: cr.impotsTaxes, 20: cr.subventions, 21: cr.personnel, 22: cr.ebe, 25: cr.dotations,
    26: cr.resultatExploitation, 29: cr.chargesFinancieres, 30: cr.resultatCourant,
    33: cr.reportsDeficitaires, 34: cr.is, 35: cr.resultatNet
  };
  for (const [l, v] of Object.entries(lignesCR)) serie(v, ref.cr[l], tol, `compte de résultat, ligne ${l}`);
  const lignesImpots = { 8: taxes.apprentissage, 9: taxes.formation, 10: taxes.peec, 11: taxes.c3s, 12: taxes.cfe, 13: taxes.cvae };
  for (const [l, v] of Object.entries(lignesImpots)) serie(v, ref.impots[l], tol, `impôts et taxes, ligne ${l}`);
  const lignesPF = {
    10: pf.varBfr, 11: pf.investissement, 12: pf.apportNature, 13: pf.creditBail, 14: pf.rembPrets,
    15: pf.rembComptesCourants, 16: pf.rembAvances, 17: pf.cafNegative, 18: pf.totalEmplois,
    21: pf.capitalFondateurs, 22: pf.capitalInvestisseurs, 23: pf.apportNature, 24: pf.comptesCourants,
    25: pf.quasiFondsPropres, 26: pf.pretCT, 27: pf.pretLT, 28: pf.creditBail, 29: pf.avances,
    30: pf.subventions, 31: pf.cafPositive, 32: pf.detteIS, 33: pf.totalRessources, 35: pf.excedent, 37: pf.excedentCumule
  };
  for (const [l, v] of Object.entries(lignesPF)) serie(v, ref.pf[l], tol, `plan de financement, ligne ${l}`);
  const lignesBilan = {
    11: bilan.immoBrut, 12: bilan.amortissements, 13: bilan.immoNet, 16: bilan.stocks, 17: bilan.creancesClients,
    18: bilan.creancesTVA, 19: bilan.tresorerie, 20: bilan.actifCirculant, 21: bilan.totalActif,
    25: bilan.capital, 26: bilan.comptesCourants, 27: bilan.reserves, 28: bilan.capitauxPropres,
    30: bilan.prets, 31: bilan.dettesFournisseurs, 32: bilan.detteTVA, 33: bilan.detteFiscale,
    34: bilan.dettes, 35: bilan.totalPassif
  };
  for (const [l, v] of Object.entries(lignesBilan)) serie(v, ref.bilan[l], tol, `bilan, ligne ${l}`);
  serie(r.annuel.pointMort, ref.pointMort, tol, 'point mort');
  const m = r.mensuel;
  const lignesTreso = {
    15: m.caEnc, 16: m.tvaCollectee, 17: m.rembTva, 40: m.totalEnc, 46: m.cvDec, 47: m.chargesExternes,
    48: m.tvaDeductible, 49: m.tvaReversee, 50: m.personnel, 51: m.impots, 54: m.investissements,
    55: m.creditBail, 56: m.dec.rembCT, 57: m.dec.rembLT, 69: m.totalDec, 71: m.soldeFin
  };
  for (const [l, v] of Object.entries(lignesTreso)) serie(v, ref.tresorerie[l], tol, `trésorerie, ligne ${l}`);
});
