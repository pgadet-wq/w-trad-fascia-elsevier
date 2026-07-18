import os
import asyncio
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
        # Sauvegarder les fichiers dans data/
        os.makedirs("data\\en", exist_ok=True)
        os.makedirs("data\\fr", exist_ok=True)
        with open(f"data\\en\\{en_file.name}", "wb") as f:
            f.write(en_file.getbuffer())
        with open(f"data\\fr\\{fr_file.name}", "wb") as f:
            f.write(fr_file.getbuffer())
        st.success(f"Fichiers chargés : {en_file.name} (EN) et {fr_file.name} (FR)")

        if st.button("🔍 Lancer l'analyse"):
            with st.spinner("Analyse en cours..."):
                orchestrator = RelectureOrchestrator(api_key=api_key)
                result = asyncio.run(
                    orchestrator.analyze_document(
                        f"data\\en\\{en_file.name}",
                        f"data\\fr\\{fr_file.name}",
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
    categories = st.multiselect(
        "Catégories",
        options=list(set([i['cat'] for i in items])),
        default=["corruptions", "contresens", "terminologie"]
    )
    statuses = st.multiselect(
        "Statuts",
        options=list(set([i['status'] for i in items])),
        default=["pending", "validated", "modified"]
    )

    # Filtrer les items
    filtered_items = [
        item for item in items
        if item['cat'] in categories and item['status'] in statuses
    ]

    # Affichage des items
    st.subheader(f"📋 Liste des items ({len(filtered_items)})")
    for item in filtered_items:
        with st.expander(f"{item['id']} | {item['cat']} | {item['sev']} | {item['status']}"):
            st.markdown(f"**EN:** {item['en']}")
            st.markdown(f"**FR actuel:** `{item['anchor']}`" if item.get('anchor') else "*Aucune ancre*")

            if item['cat'] != 'arbitrage':
                new_fr = st.text_input(
                    "Correction FR",
                    value=item.get('fr', ''),
                    key=f"fr_{item['id']}"
                )
                if st.button("✅ Valider", key=f"validate_{item['id']}"):
                    result = RelectureOrchestrator(api_key=api_key).validate_item(
                        result, item['id'], "validated", new_anchor=item.get('anchor'), new_fr=new_fr
                    )
                    st.session_state.result = result
                    st.rerun()
            else:
                st.markdown(f"**Décision:** {item.get('chosen', item.get('reco', ''))}")

            st.markdown(f"**Note:** {item['note']}")

    # Export
    st.subheader("📤 Export")
    col1, col2, col3, col4 = st.columns(4)
    if col1.button("Exporter Word corrigé"):
        output_path = "exports\\corrigé.docx"
        RelectureOrchestrator(api_key=api_key).export_corrected_docx(result, output_path)
        with open(output_path, "rb") as f:
            st.download_button(
                label="⬇ Télécharger Word corrigé",
                data=f,
                file_name="corrigé.docx",
                mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            )
    if col2.button("Exporter rapport HTML"):
        output_path = "exports\\rapport.html"
        RelectureOrchestrator(api_key=api_key).export_report(result, output_path)
        with open(output_path, "rb") as f:
            st.download_button(
                label="⬇ Télécharger rapport HTML",
                data=f,
                file_name="rapport.html",
                mime="text/html"
            )
    if col3.button("Exporter TMX"):
        output_path = "exports\\memoire.tmx"
        RelectureOrchestrator(api_key=api_key).export_tmx(result, output_path)
        with open(output_path, "rb") as f:
            st.download_button(
                label="⬇ Télécharger TMX",
                data=f,
                file_name="memoire.tmx",
                mime="application/xml"
            )
    if col4.button("Exporter glossaire CSV"):
        output_path = "exports\\glossaire.csv"
        RelectureOrchestrator(api_key=api_key).export_glossary(result, output_path)
        with open(output_path, "rb") as f:
            st.download_button(
                label="⬇ Télécharger glossaire CSV",
                data=f,
                file_name="glossaire.csv",
                mime="text/csv"
            )
else:
    st.info("👆 Chargez des fichiers EN et FR pour commencer l'analyse.")
