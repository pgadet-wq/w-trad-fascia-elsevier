/*
 * Variante de l'exemple compatible avec la saisie de FISY Essentiel :
 * - paramètres FISY d'origine (taux 2018, approximation des intérêts, amortissement en année pleine) ;
 * - effectifs des années 3 à 5 constants par semestre (FISY les saisit par semestre).
 * Sert à comparer le moteur au classeur Excel recalculé par LibreOffice.
 */
const E = require('../engine.js');
const X = require('../exemple.js');

const fisyParams = E.fisyParams;

function compatPlan() {
  const p = X.exemple();
  p.params = fisyParams();
  p.debut = '2018-01';
  for (const x of p.personnel) {
    for (let s = 4; s < 10; s++) {
      const sl = x.effectifs.slice(s * 6, s * 6 + 6);
      const moy = sl.reduce((a, b) => a + b, 0) / 6;
      for (let m = s * 6; m < s * 6 + 6; m++) x.effectifs[m] = moy;
    }
  }
  // Quelques cas supplémentaires pour couvrir le modèle : délais, acompte, crédit-bail,
  // apport en nature, prêt court terme, subvention, avance remboursable.
  p.activites[1].delaiLivraison = 1;
  p.activites[1].delaiPaiement = 1;
  p.activites[1].acompte = 0.3;
  p.activites[0].delaiPaiementAchat = 1;
  p.activites[0].tvaVente = 0.2;
  p.activites[1].tvaAchat = 0.055;
  const au = (m, v) => E.zeros().map((_, i) => (i === m ? v : 0));
  p.investissements.push({ nom: 'Véhicule en crédit-bail', montants: E.zeros().map((_, m) => (m >= 3 && m < 24 ? 450 : 0)), duree: 0, creditBail: true });
  p.investissements.push({ nom: 'Matériel', montants: au(14, 12000), duree: 5, creditBail: false });
  p.apports = { montants: au(0, 8000), duree: 4 };
  p.tresorerie.initial = 1500;
  p.tresorerie.pretCT = au(5, 20000);
  p.tresorerie.subventions = [{ nom: 'Subvention régionale', montants: au(4, 15000) }];
  p.tresorerie.avances = [{ nom: 'Avance remboursable', montants: au(6, 30000), remboursements: E.zeros().map((_, m) => (m >= 30 ? 1000 : 0)) }];
  return p;
}

module.exports = { compatPlan, fisyParams };

if (require.main === module) {
  // node tests/compat.js > plan.json
  process.stdout.write(JSON.stringify(compatPlan()));
}
