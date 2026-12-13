# Prévisionnel financier au format FISY

Cet outil construit un prévisionnel financier sur cinq ans.
Il reprend la structure du modèle Excel FISY Essentiel.
FISY est diffusé sous licence CC0 par Rémi Berthier : https://github.com/Emanuel-Allely/Fisy

L'outil est une page web autonome.
Il ne demande ni installation ni compilation.
Les calculs se font dans le navigateur.

## Ouvrir l'outil

Ouvrez `index.html` dans un navigateur récent.
Les fichiers `engine.js`, `exemple.js` et `app.js` doivent rester dans le même dossier.
L'outil s'ouvre sur l'exemple du guide FISY : un site de vente de chaussettes et de cravates.
Le bouton « partez d'un prévisionnel vierge » ouvre un plan vide.

Vos prévisionnels sont enregistrés dans le navigateur.
Publié comme artefact Claude, l'outil les enregistre aussi dans votre espace personnel.
Le bouton « Prévisionnels et export » gère plusieurs prévisionnels.
Il exporte un classeur Excel et une sauvegarde JSON.
La sauvegarde JSON se réimporte dans l'outil.

## Onglets

Les onglets de saisie suivent ceux de FISY Essentiel.

| Onglet | Contenu |
|---|---|
| Projet et activités | Nom, date de démarrage, activités avec prix, coût variable, délais, acomptes et TVA |
| Personnel | Postes TNS, salariés et stagiaires, salaire annuel par année, effectif par mois |
| Charges externes | Charges calculées (fixe + part variable sur le CA encaissé ou l'effectif) et charges saisies mois par mois |
| Investissements | Investissements, crédit-bail et apports en nature, avec leur durée d'amortissement |
| Commandes | Unités commandées par activité et par mois |
| Financements | Trésorerie initiale, capital, prêts bancaires, subventions, comptes courants, avances remboursables, stocks |
| Hypothèses avancées | Taux de charges sociales, TVA, prêts, IS, taxes, modes de calcul |

Les onglets de résultats sont :

- la synthèse, avec les indicateurs clés et deux graphiques ;
- le compte de résultat annuel ;
- le plan de financement ;
- les bilans ;
- la trésorerie mensuelle sur 60 mois.

Les grilles mensuelles affichent une année à la fois.
Le bouton « Remplir » génère une série avec un taux de croissance mensuel par année.
Un bloc copié depuis un tableur se colle directement dans une grille.
Ctrl+Z annule une modification. Ctrl+Y la rétablit.

## Méthodes de calcul

Le moteur reprend la logique de FISY Essentiel.

- Le chiffre d'affaires est constaté au mois de la commande.
- L'encaissement suit l'acompte, puis le solde après le délai de livraison et le délai de paiement.
- Les achats variables suivent le même schéma.
- La TVA collectée est calculée sur les encaissements.
- La TVA est reversée ou remboursée le mois suivant.
- L'impôt sur les sociétés tient compte du report des déficits.
- L'IS est payé l'année suivante : solde et premier acompte au mois 3, puis acomptes aux mois 6, 9 et 12.
- Les taxes couvrent la taxe d'apprentissage, la formation continue, la PEEC, la C3S, la CFE et la CVAE.
- Le BFR regroupe les créances clients, les dettes fournisseurs, la TVA en attente et les stocks.
- Le point mort est égal aux charges fixes divisées par le taux de marge sur coûts variables.

### Écarts avec FISY

Les réglages par défaut diffèrent de FISY sur quatre points.

- Les intérêts d'emprunt suivent le tableau d'amortissement exact. FISY utilise une approximation.
- Les amortissements sont calculés au prorata des mois. FISY compte une année pleine dès l'année d'acquisition.
- Les taux par défaut sont indicatifs pour 2025-2026. FISY utilise des taux de 2018.
- La règle des stagiaires s'applique à la gratification par personne.

Le bouton « Paramètres d'origine de FISY (2018) » des hypothèses avancées rétablit les méthodes et les taux de FISY.

Les taux fiscaux et sociaux restent indicatifs.
Vérifiez-les avec votre expert-comptable avant tout usage officiel.
Les spécificités de FISY Innovation et FISY Starter ne sont pas couvertes.
C'est le cas du crédit d'impôt recherche et du statut JEI.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Page, styles et boîtes de dialogue |
| `engine.js` | Moteur de calcul, sans dépendance, utilisable aussi sous Node.js |
| `exemple.js` | Prévisionnel d'exemple |
| `app.js` | Interface, sauvegarde, import et export |
| `tests/engine.test.js` | Tests du moteur |
| `tests/compat.js` | Plan de test en réglages FISY |
| `tests/fisy_reference.py` | Génère la référence à partir du classeur FISY |
| `tests/fisy_reference.json` | Valeurs calculées par FISY Essentiel |

L'export Excel charge la bibliothèque SheetJS depuis cdnjs au premier usage.

## Tests

Les tests demandent Node.js 18 ou plus.

```bash
node --test tests/engine.test.js
```

Les tests vérifient l'équilibre des bilans sur l'exemple, sur un plan vide et sur 40 plans aléatoires.
Ils comparent aussi le moteur à FISY Essentiel.
La référence vient du classeur `FISY-ESSENTIEL.xlsx`, rempli avec le plan de `tests/compat.js` puis recalculé par LibreOffice.
Chaque ligne du compte de résultat, du plan de financement, des bilans, des impôts et de la trésorerie mensuelle concorde à 0,05 € près.

Pour régénérer la référence, il faut Python 3, openpyxl, LibreOffice et une copie du dépôt FISY.

```bash
node tests/compat.js > /tmp/plan-compat.json
```

```bash
python3 tests/fisy_reference.py /chemin/vers/Fisy/FISY-ESSENTIEL.xlsx /tmp/plan-compat.json tests/fisy_reference.json
```

## Licence

FISY est placé dans le domaine public (CC0).
Cet outil en reprend la structure et les règles de calcul.
