import asyncio
import os
from typing import Optional
from agents.document_parser import parse_docx
from agents.rule_based_detector import run_deterministic_detection, load_glossary
from agents.semantic_analyzer import SemanticAnalyzer
from agents.correction_manager import CorrectionManager
from agents.exporter import Exporter
from agents.project_memory import ProjectMemory
from config import config

class RelectureOrchestrator:
    def __init__(self, api_key: Optional[str] = None):
        self.api_key = api_key or config.MISTRAL_API_KEY
        self.memory = ProjectMemory()
        self.glossary = load_glossary()
        self.analyzer = SemanticAnalyzer(api_key=self.api_key)
        self.manager = CorrectionManager()
        self.exporter = Exporter()

    async def analyze_document(
        self,
        en_file_path: str,
        fr_file_path: str,
        use_ia: bool = True,
        num_passes: int = 2
    ):
        print("📄 Parsing des documents...")
        en_paragraphs, en_xml = parse_docx(en_file_path)
        fr_paragraphs, fr_xml = parse_docx(fr_file_path)
        print(f"   - EN : {len(en_paragraphs)} paragraphes")
        print(f"   - FR : {len(fr_paragraphs)} paragraphes")

        print("🔍 Détection déterministe...")
        deterministic_items = run_deterministic_detection(
            en_paragraphs, fr_paragraphs, self.glossary
        )
        print(f"   - {len(deterministic_items)} problèmes détectés")
        items = deterministic_items

        if use_ia and self.api_key:
            print("🧠 Analyse sémantique...")
            semantic_items = await self.analyzer.run_semantic_analysis(
                en_paragraphs, fr_paragraphs, self.glossary, num_passes
            )
            items.extend(semantic_items)
            print(f"   - {len(semantic_items)} problèmes détectés par l'IA")
        elif use_ia and not self.api_key:
            print("❌ IA demandée mais AUCUNE clé API trouvée "
                  "(config.MISTRAL_API_KEY est vide). Vérifiez que le fichier .env "
                  "existe à la racine, n'est pas nommé '.env.txt', et contient "
                  "MISTRAL_API_KEY=...")
        else:
            print("⚠️ Analyse sémantique désactivée (use_ia=False).")

        print("💾 Application de la mémoire projet...")
        memory_items = self.memory.apply_memory(fr_paragraphs)
        items.extend(memory_items)
        print(f"   - {len(memory_items)} items ajoutés depuis la mémoire")

        print("🔄 Fusion des résultats...")
        unique_items = self._deduplicate_items(items)
        print(f"   - {len(unique_items)} items uniques")

        return {
            "en_paragraphs": en_paragraphs,
            "fr_paragraphs": fr_paragraphs,
            "en_xml": en_xml,
            "fr_xml": fr_xml,
            "items": unique_items,
            "glossary": self.glossary
        }

    def _deduplicate_items(self, items):
        seen = set()
        unique_items = []
        for item in items:
            anchor = item.get('anchor', '').strip().lower()
            if anchor:
                # Deux corrections partageant la même ancre + catégorie sont des
                # doublons : on ne garde que la première.
                key = ('anchor', anchor, item.get('cat'))
            else:
                # Sans ancre (items déterministes d'alignement, anglicismes,
                # cohérence...), on NE PEUT PAS les considérer comme doublons :
                # on les distingue par leur id/note pour ne pas les fusionner à tort.
                key = ('noanchor', item.get('id'), item.get('note', ''), item.get('cat'))
            if key not in seen:
                seen.add(key)
                unique_items.append(item)
        return unique_items

    def validate_item(self, result, item_id: str, status: str, new_anchor: str = None, new_fr: str = None):
        result['items'] = self.manager.validate_item(
            result['items'], item_id, status, new_anchor, new_fr
        )
        return result

    def extend_anchor(self, result, item_id: str, direction: str):
        result['items'] = self.manager.extend_anchor(
            result['items'], item_id, direction, result['fr_paragraphs']
        )
        return result

    def add_manual_correction(self, result, selected_text: str, correction: str, note: str = ""):
        result['items'] = self.manager.add_manual_correction(
            result['items'], result['fr_paragraphs'], selected_text, correction, note
        )
        return result

    def save_memory(self, result):
        stats = self.memory.remember_corrections(result['items'])
        print(f"💾 Mémoire mise à jour : {stats}")
        return stats

    def export_corrected_docx(self, result, output_path: str):
        to_apply = [
            item for item in result['items']
            if item.get('apply', False) and item.get('anchor') and item['status'] in ['validated', 'modified']
        ]
        if not to_apply:
            print("⚠️ Aucune correction validée à appliquer.")
            return
        docx_bytes = self.exporter.generate_corrected_docx(
            fr_file_path="data\\fr\\test.docx",  # À adapter
            fr_xml=result['fr_xml'],
            corrections=to_apply
        )
        self.exporter.save_docx(docx_bytes, output_path)
        print(f"✅ Word corrigé généré : {output_path}")

    def export_report(self, result, output_path: str):
        html = self.exporter.generate_report_html(
            result['items'],
            os.path.basename(result.get('en_file', '')),
            os.path.basename(result.get('fr_file', ''))
        )
        self.exporter.save_report(html, output_path)
        print(f"✅ Rapport HTML exporté : {output_path}")

    def export_json(self, result, output_path: str):
        json_str = self.exporter.generate_json_report(
            result['items'],
            os.path.basename(result.get('en_file', '')),
            os.path.basename(result.get('fr_file', ''))
        )
        self.exporter.save_json(json_str, output_path)
        print(f"✅ Rapport JSON exporté : {output_path}")

    def export_tmx(self, result, output_path: str):
        tmx_str = self.exporter.generate_tmx(
            result['en_paragraphs'], result['fr_paragraphs']
        )
        self.exporter.save_tmx(tmx_str, output_path)
        print(f"✅ TMX exporté : {output_path}")

    def export_glossary(self, result, output_path: str):
        csv_str = self.exporter.generate_glossary_csv(
            result['items'], result['glossary']
        )
        self.exporter.save_csv(csv_str, output_path)
        print(f"✅ Glossaire CSV exporté : {output_path}")

async def main():
    orchestrator = RelectureOrchestrator(api_key=config.MISTRAL_API_KEY)

    # Exemple : analyser un document
    result = await orchestrator.analyze_document(
        en_file_path="data\\en\\test.docx",
        fr_file_path="data\\fr\\test.docx",
        use_ia=True
    )

    # Afficher les items détectés
    print(f"\n📊 {len(result['items'])} items détectés :")
    for item in result['items'][:5]:
        print(f"  - {item['id']} [{item['cat']}] {item['sev']}: {item['note']}")

    # Valider le premier item (exemple)
    if result['items']:
        first_item_id = result['items'][0]['id']
        result = orchestrator.validate_item(result, first_item_id, "validated")

    # Exporter le rapport
    orchestrator.export_report(result, "exports\\rapport_final.html")
    orchestrator.export_json(result, "exports\\rapport_final.json")

    # Sauvegarder la mémoire
    orchestrator.save_memory(result)

if __name__ == "__main__":
    asyncio.run(main())
