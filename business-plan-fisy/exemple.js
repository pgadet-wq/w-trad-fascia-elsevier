/*
 * Prévisionnel d'exemple, inspiré du cas présenté dans le guide FISY :
 * une boutique en ligne de chaussettes et de cravates.
 * Les montants sont fictifs et servent à illustrer l'outil.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.FisyExemple = factory(root.FisyEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  function exemple() {
    const p = E.newPlan('Exemple : e-commerce de chaussettes et cravates');
    p.exemple = true;
    p.debut = '2027-01';

    // Croissance mensuelle des commandes : 20 % en année 1, 10 % en année 2, puis 3 %, 2 %, 2 %
    const croissance = [0.2, 0.1, 0.03, 0.02, 0.02];
    const serie = depart => {
      const r = E.zeros();
      let v = depart;
      for (let m = 0; m < E.N; m++) {
        r[m] = Math.round(v);
        v *= 1 + (croissance[Math.floor((m + 1) / 12)] || 0);
      }
      return r;
    };
    const chaussettes = Object.assign(E.newActivite('Chaussettes (lot de 2)'), { prix: 20, cout: 7, commandes: serie(200) });
    const cravates = Object.assign(E.newActivite('Cravates'), { prix: 30, cout: 10, commandes: serie(100) });
    p.activites = [chaussettes, cravates];
    const commandes = chaussettes.commandes.map((v, m) => v + cravates.commandes[m]);

    p.autresCharges = [
      { poste: 'Sous-traitance du site (année 1)', montants: E.zeros().map((_, m) => (m < 12 ? 2000 : 0)) },
      { poste: 'Publicité en ligne (4 € par commande)', montants: commandes.map(c => 4 * c) }
    ];

    const tout = v => E.zeros().map(() => v);
    const depuis = (debut, v) => E.zeros().map((_, m) => (m >= debut ? v : 0));
    p.personnel = [
      { poste: 'Dirigeant', type: 'tns', salaires: [30000, 40000, 50000, 60000, 60000], effectifs: tout(1) },
      { poste: 'Responsable marketing', type: 'salarie', salaires: [36000, 38000, 40000, 42000, 44000], effectifs: depuis(3, 1) },
      { poste: 'Responsable logistique', type: 'salarie', salaires: [32000, 34000, 36000, 38000, 40000], effectifs: depuis(6, 1) },
      { poste: 'Responsable informatique', type: 'salarie', salaires: [42000, 44000, 46000, 48000, 50000], effectifs: depuis(12, 1) },
      // 10 commandes traitées par heure, 8 h par jour, 20 jours par mois
      { poste: 'Techniciens logistique', type: 'salarie', salaires: [24000, 24000, 24000, 24000, 24000], effectifs: commandes.map(c => Math.ceil(c / 1600)) }
    ];

    const au = (m, v) => E.zeros().map((_, i) => (i === m ? v : 0));
    p.investissements = [
      { nom: 'Création du site e-commerce', montants: au(0, 15000), duree: 3, creditBail: false },
      { nom: 'Supports de communication', montants: au(0, 5000), duree: 3, creditBail: false },
      { nom: 'Référencement naturel', montants: au(1, 4000), duree: 3, creditBail: false },
      { nom: 'Prestations juridiques', montants: au(0, 2000), duree: 3, creditBail: false }
    ];

    // Stock moyen équivalent à 30 % des achats du mois
    const achats = chaussettes.commandes.map((v, m) => v * 7 + cravates.commandes[m] * 10);
    const niveau = achats.map(a => 0.3 * a);
    p.tresorerie.capitalFondateurs = au(0, 50000);
    p.tresorerie.capitalInvestisseurs = au(7, 100000);
    p.tresorerie.pretLT = au(2, 50000);
    p.tresorerie.stocks = niveau.map((v, m) => Math.round(v - (m ? niveau[m - 1] : 0)));
    p.tresorerie.comptesCourants = [
      { nom: "Prêt d'honneur", montants: au(2, 50000), remboursements: E.zeros().map((_, m) => (m >= 24 ? 50000 / 36 : 0)) }
    ];
    return p;
  }

  return { exemple };
});
