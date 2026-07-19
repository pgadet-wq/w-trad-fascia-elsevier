# app/streamlit_app.py
import sys
import os
import asyncio

# ===== CORRECTION ROBUSTE DU PYTHONPATH =====
project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
if project_root not in sys.path:
    sys.path.insert(0, project_root)
# ============================================

import streamlit as st
from scripts.main import RelectureOrchestrator
from agents.document_parser import parse_docx
from agents.exporter import Exporter

# Configuration de la page
st.set_page_config(
    page_title="Atelier de relecture EN → FR",
    page_icon="📖",
    layout="wide",
    initial_sidebar_state="expanded"
)

# Titre
st.title("📖 Atelier de relecture comparative EN → FR")
st.markdown("**Outil d'analyse et de correction de traductions médicales (Fascia Ostéo)**")

# Initialisation de l'orchestrateur
if 'orchestrator' not in st.session_state:
    st.session_state.orchestrator = RelectureOrchestrator()

# Barre latérale
with st.sidebar:
    st.header("⚙️ Configuration")
    use_ia = st.checkbox("Utiliser l'analyse sémantique (IA)", value=True)
    num_passes = st.slider("Nombre de passes IA", 1, 2, 2)
    api_key = st.text_input("Clé API Mistral", type="password", value=os.getenv("MISTRAL_API_KEY", ""))

    st.header("📁 Fichiers")
    en_file = st.file_uploader("Fichier EN (original)", type=["docx"])
    fr_file = st.file_uploader("Fichier FR (traduction)", type=["docx"])

    if en_file and fr_file:
        os.makedirs(os.path.join(project_root, "data", "en"), exist_ok=True)
        os.makedirs(os.path.join(project_root, "data", "fr"), exist_ok=True)
        en_path = os.path.join(project_root, "data", "en", en_file.name)
        fr_path = os.path.join(project_root, "data", "fr", fr_file.name)
        with open(en_path, "wb") as f:
            f.write(en_file.getbuffer())
        with open(fr_path, "wb") as f:
            f.write(fr_file.getbuffer())
        st.success(f"Fichiers chargés : {en_file.name} (EN) et {fr_file.name} (FR)")

        if st.button("🔍 Lancer l'analyse"):
            with st.spinner("Analyse en cours..."):
                orchestrator = RelectureOrchestrator(api_key=api_key)
                result = asyncio.run(
                    orchestrator.analyze_document(
                        en_path,
                        fr_path,
                        use_ia=use_ia,
                        num_passes=num_passes
                    )
                )
                st.session_state.result = result
                st.rerun()

# Affichage des résultats
if 'result' in st.session_state:
    result = st.session_state.result
    items = result['items']

    # ===== DOUBLE SÉCURITÉ : VÉRIFIE ET CORRIGE LES ITEMS =====
    for i, item in enumerate(items):
        if 'id' not in item:
            item['id'] = f"FALLBACK-{i:03d}"
        if 'cat' not in item:
            item['cat'] = "inconnu"
        if 'sev' not in item:
            item['sev'] = "moyen"
        if 'status' not in item:
            item['status'] = "pending"
        if 'en' not in item:
            item['en'] = "(pas de texte EN)"
        if 'note' not in item:
            item['note'] = ""
    # ========================================================

    # Statistiques
    counts = Exporter.count_items_by_severity(items)
    col1, col2, col3, col4, col5, col6 = st.columns(6)
    col1.metric("Total", len(items))
    col2.metric("Bloquant", counts['bloquant'])
    col3.metric("Critique", counts['critique'])
    col4.metric("Important", counts['important'])
    col5.metric("Moyen", counts['moyen'])
    col6.metric("Faible", counts['faible'])

    # Filtres
    st.subheader("🔍 Filtres")

    # Catégories
    available_categories = list(set([i.get('cat', 'inconnu') for i in items]))
    default_categories = [c for c in ["corruptions", "contresens", "terminologie"] if c in available_categories]
    if not default_categories and available_categories:
        default_categories = [available_categories[0]]

    categories = st.multiselect(
        "Catégories",
        options=available_categories,
        default=default_categories
    )

    # Statuts
    available_statuses = list(set([i.get('status', 'pending') for i in items]))
    default_statuses = [s for s in ["pending", "validated", "modified", "rejected"] if s in available_statuses]
    if not default_statuses and available_statuses:
        default_statuses = [available_statuses[0]]

    statuses = st.multiselect(
        "Statuts",
        options=available_statuses,
        default=default_statuses
    )

    # Filtrer les items
    filtered_items = [
        item for item in items
        if item.get('cat') in categories and item.get('status') in statuses
    ]

    # Affichage des items
    st.subheader(f"📋 Liste des items ({len(filtered_items)})")
    for idx, item in enumerate(filtered_items):
        # L'index garantit une clé de widget unique même si deux items
        # partagent le même id (sécurité anti-collision).
        widget_key = f"{item.get('id', 'unknown')}_{idx}"
        with st.expander(f"{item.get('id', 'N/A')} | {item.get('cat', 'N/A')} | {item.get('sev', 'N/A')} | {item.get('status', 'N/A')}"):
            st.markdown(f"**EN:** {item.get('en', 'N/A')}")
            st.markdown(f"**FR actuel:** `{item.get('anchor', 'N/A')}`" if item.get('anchor') else "*Aucune ancre*")

            if item.get('cat') != 'arbitrage':
                new_fr = st.text_input(
                    "Correction FR",
                    value=item.get('fr', ''),
                    key=f"fr_{widget_key}"
                )
                if st.button("✅ Valider", key=f"validate_{widget_key}"):
                    result = st.session_state.orchestrator.validate_item(
                        result, item.get('id'), "validated", new_anchor=item.get('anchor'), new_fr=new_fr
                    )
                    st.session_state.result = result
                    st.rerun()
            else:
                st.markdown(f"**Décision:** {item.get('chosen', item.get('reco', 'N/A'))}")

            st.markdown(f"**Note:** {item.get('note', 'N/A')}")

    # Export
    st.subheader("📤 Export")
    col1, col2, col3, col4 = st.columns(4)
    if col1.button("Exporter Word corrigé"):
        output_path = os.path.join(project_root, "exports", "corrigé.docx")
        st.session_state.orchestrator.export_corrected_docx(result, output_path)
        with open(output_path, "rb") as f:
            st.download_button(
                label="⬇ Télécharger Word corrigé",
                data=f,
                file_name="corrigé.docx",
                mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            )
    if col2.button("Exporter rapport HTML"):
        output_path = os.path.join(project_root, "exports", "rapport.html")
        st.session_state.orchestrator.export_report(result, output_path)
        with open(output_path, "rb") as f:
            st.download_button(
                label="⬇ Télécharger rapport HTML",
                data=f,
                file_name="rapport.html",
                mime="text/html"
            )
    if col3.button("Exporter TMX"):
        output_path = os.path.join(project_root, "exports", "memoire.tmx")
        st.session_state.orchestrator.export_tmx(result, output_path)
        with open(output_path, "rb") as f:
            st.download_button(
                label="⬇ Télécharger TMX",
                data=f,
                file_name="memoire.tmx",
                mime="application/xml"
            )
    if col4.button("Exporter glossaire CSV"):
        output_path = os.path.join(project_root, "exports", "glossaire.csv")
        st.session_state.orchestrator.export_glossary(result, output_path)
        with open(output_path, "rb") as f:
            st.download_button(
                label="⬇ Télécharger glossaire CSV",
                data=f,
                file_name="glossaire.csv",
                mime="text/csv"
            )

    # Sauvegarde de la mémoire
    if st.button("💾 Sauvegarder la mémoire projet"):
        stats = st.session_state.orchestrator.save_memory(result)
        st.success(f"Mémoire mise à jour : {stats}")

else:
    st.info("👆 Chargez des fichiers EN et FR pour commencer l'analyse.")