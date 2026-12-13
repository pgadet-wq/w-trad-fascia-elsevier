"""Produit les valeurs de référence FISY pour les tests du moteur.

Usage :
    node tests/compat.js > /tmp/plan.json
    python3 tests/fisy_reference.py FISY-ESSENTIEL.xlsx /tmp/plan.json tests/fisy_reference.json

Le script recopie le plan dans les onglets de saisie du classeur FISY Essentiel
(https://github.com/Emanuel-Allely/Fisy), fait recalculer le classeur par
LibreOffice en mode headless, puis extrait les états financiers calculés.
Dépendances : openpyxl, LibreOffice (soffice).
"""
import datetime
import json
import os
import shutil
import subprocess
import sys
import tempfile

import openpyxl

MOIS = 60


def col(c):
    return openpyxl.utils.get_column_letter(c)


def remplir(wb, plan):
    cfg = wb["Config"]
    an, mo = (int(x) for x in plan["debut"].split("-"))
    cfg["C7"] = datetime.datetime(an, mo, 1)
    acts = plan["activites"]
    assert len(acts) <= 12
    for i, a in enumerate(acts):
        r = 14 + i
        cfg[f"B{r}"] = a["nom"]
        cfg[f"C{r}"] = a["prix"]
        cfg[f"D{r}"] = a["delaiLivraison"]
        cfg[f"E{r}"] = a["delaiPaiement"]
        cfg[f"F{r}"] = a["acompte"]
        r = 32 + i
        cfg[f"C{r}"] = a["cout"]
        cfg[f"D{r}"] = a["delaiLivraisonAchat"]
        cfg[f"E{r}"] = a["delaiPaiementAchat"]
        cfg[f"F{r}"] = a["acompteAchat"]
        r = 79 + i
        cfg[f"C{r}"] = a["tvaAchat"]
        cfg[f"D{r}"] = a["tvaVente"]
    ordre = ["deplacements", "honoraires", "marketing", "locaux", "telephonie",
             "assurance", "fournitures", "informatique", "banque", "divers"]
    par_id = {c["id"]: c for c in plan["chargesExternes"]}
    for i, k in enumerate(ordre):
        cfg[f"C{55 + i}"] = par_id[k]["fixe"]
        cfg[f"D{55 + i}"] = par_id[k]["variable"]
    p = plan["params"]
    cfg["C70"] = p["chargesPatronales"]
    cfg["C72"] = p["gratification"]
    cfg["C92"] = p["tvaGenerique"]
    cfg["C99"] = p["pretCT"]["taux"]
    cfg["D99"] = p["pretLT"]["taux"]
    cfg["C101"] = p["pretCT"]["duree"]
    cfg["D101"] = p["pretLT"]["duree"]

    # Personnel : lignes 10-11 pour les TNS, 12-29 pour les salariés
    pers = wb["Personnel"]
    tns = [x for x in plan["personnel"] if x["type"] == "tns"]
    sal = [x for x in plan["personnel"] if x["type"] != "tns"]
    assert len(tns) <= 2 and len(sal) <= 18
    lignes = list(zip(range(10, 12), tns)) + list(zip(range(12, 30), sal))
    for r, x in lignes:
        pers[f"B{r}"] = x["poste"]
        e = x["effectifs"]
        pers.cell(r, 3, x["salaires"][0])
        for m in range(12):
            pers.cell(r, 4 + m, e[m])
        pers.cell(r, 17, x["salaires"][1])
        for m in range(12):
            pers.cell(r, 18 + m, e[12 + m])
        for y, c0 in ((2, 31), (3, 35), (4, 39)):
            pers.cell(r, c0, x["salaires"][y])
            pers.cell(r, c0 + 1, sum(e[y * 12:y * 12 + 6]) / 6)
            pers.cell(r, c0 + 2, sum(e[y * 12 + 6:y * 12 + 12]) / 6)

    ce = wb["Charges externes"]
    assert len(plan["autresCharges"]) <= 10
    for i, c in enumerate(plan["autresCharges"]):
        r = 19 + i
        ce[f"B{r}"] = c["poste"]
        for m in range(MOIS):
            ce.cell(r, 9 + m, c["montants"][m])

    inv = wb["Investissements"]

    def ligne_invest(r, montants, duree, cb):
        for m in range(12):
            inv.cell(r, 3 + m, montants[m])
        for m in range(12):
            inv.cell(r, 16 + m, montants[12 + m])
        for y, c0 in ((2, 29), (3, 32), (4, 35)):
            inv.cell(r, c0, sum(montants[y * 12:y * 12 + 6]))
            inv.cell(r, c0 + 1, sum(montants[y * 12 + 6:y * 12 + 12]))
        inv.cell(r, 39, duree)
        inv.cell(r, 45, bool(cb))

    ligne_invest(9, plan["apports"]["montants"], plan["apports"]["duree"], False)
    assert len(plan["investissements"]) <= 18
    for i, x in enumerate(plan["investissements"]):
        inv.cell(10 + i, 2, x["nom"])
        ligne_invest(10 + i, x["montants"], x["duree"] if not x["creditBail"] else 3, x["creditBail"])

    cmd = wb["Commandes"]
    for i, a in enumerate(acts):
        for m in range(MOIS):
            cmd.cell(9 + i, 3 + m, a["commandes"][m])

    tr = wb["Trésorerie"]
    t = plan["tresorerie"]
    tr["C10"] = t["initial"]

    def ligne(r, valeurs):
        for m in range(MOIS):
            tr.cell(r, 3 + m, valeurs[m])

    ligne(20, t["capitalFondateurs"])
    ligne(21, t["capitalInvestisseurs"])
    ligne(22, t["pretCT"])
    ligne(23, t["pretLT"])
    ligne(45, t["stocks"])
    for k, r0 in (("subventions", 25), ("comptesCourants", 30), ("avances", 35)):
        assert len(t[k]) <= 4
        for i, s in enumerate(t[k]):
            ligne(r0 + i, s["montants"])
            if k == "comptesCourants":
                ligne(59 + i, s["remboursements"])
            if k == "avances":
                ligne(64 + i, s["remboursements"])


def recalculer(src, dst_dir):
    profil = tempfile.mkdtemp()
    subprocess.run(
        ["soffice", f"-env:UserInstallation=file://{profil}", "--headless", "--calc",
         "--convert-to", "xlsx:Calc MS Excel 2007 XML", "--outdir", dst_dir, src],
        check=True, capture_output=True, timeout=300)
    shutil.rmtree(profil, ignore_errors=True)
    return os.path.join(dst_dir, os.path.basename(src))


def extraire(path):
    wb = openpyxl.load_workbook(path, data_only=True)

    def lignes(feuille, rows, c0=3, n=5):
        ws = wb[feuille]
        return {str(r): [ws.cell(r, c0 + i).value or 0 for i in range(n)] for r in rows}

    tr = wb["Trésorerie"]
    return {
        "cr": lignes("Comptes de résultats", [9, 11, 12, 15, 16, 19, 20, 21, 22, 25, 26, 29, 30, 33, 34, 35]),
        "pf": lignes("Plan de financement", list(range(10, 19)) + list(range(21, 34)) + [35, 37]),
        "bilan": lignes("Bilans", [11, 12, 13, 16, 17, 18, 19, 20, 21, 25, 26, 27, 28, 30, 31, 32, 33, 34, 35]),
        "impots": lignes("Impôts et taxes", [8, 9, 10, 11, 12, 13, 14]),
        "pointMort": [wb["Synthèse"].cell(24, 4 + i).value or 0 for i in range(5)],
        "tresorerie": {str(r): [tr.cell(r, 3 + m).value or 0 for m in range(MOIS)] for r in [15, 16, 17, 40, 46, 47, 48, 49, 50, 51, 54, 55, 56, 57, 69, 71]},
    }


def main():
    xlsx, plan_json, sortie = sys.argv[1:4]
    plan = json.load(open(plan_json))
    tmp = tempfile.mkdtemp()
    rempli = os.path.join(tmp, "fisy-rempli.xlsx")
    wb = openpyxl.load_workbook(xlsx)
    remplir(wb, plan)
    wb.save(rempli)
    out = os.path.join(tmp, "out")
    os.makedirs(out)
    calc = recalculer(rempli, out)
    ref = extraire(calc)
    with open(sortie, "w") as f:
        json.dump(ref, f, indent=1)
    shutil.rmtree(tmp, ignore_errors=True)
    print("CA :", ref["cr"]["9"])
    print("Résultat net :", ref["cr"]["35"])
    print("Trésorerie fin d'année :", ref["bilan"]["19"])


if __name__ == "__main__":
    main()
