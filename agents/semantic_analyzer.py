# agents/semantic_analyzer.py
import json
import re
import requests
from typing import List, Dict
from config import config

class SemanticAnalyzer:
    def __init__(self, api_key: str = None):
        self.api_key = api_key or config.MISTRAL_API_KEY
        self.base_url = "https://api.mistral.ai/v1"
        # Compteur d'ID PERSISTANT entre les batches et les passes, sinon chaque
        # batch repart à IA-001 et provoque des IDs dupliqués (crash Streamlit).
        self._id_counter = 1

    def build_prompt(
        self,
        en_paragraphs: List[str],
        fr_paragraphs: List[str],
        glossary: Dict[str, List[str]] = None,
        pass_number: int = 1
    ) -> str:
        """Construit le prompt pour Mistral (inchangé)"""
        pairs = []
        for i, (en, fr) in enumerate(zip(en_paragraphs, fr_paragraphs)):
            pairs.append(f"§{i+1}\nEN: {en}\nFR: {fr}")
        pairs_str = "\n\n---\n".join(pairs)

        glossary_block = ""
        if glossary:
            glossary_lines = []
            for en, fr_terms in glossary.items():
                glossary_lines.append(f"- {en} → {', '.join(fr_terms)}")
            glossary_block = "\n\n**GLOSSAIRE DE RÉFÉRENCE** (à respecter) :\n" + "\n".join(glossary_lines)

        pass_note = ""
        if pass_number >= 2:
            pass_note = """
            **SECONDE PASSE** : Relecture fine.
            Concentre-toi sur les modalités (may/might/could), négations, nuances subtiles.
            """

        return f"""Tu es un **réviseur médical expert** pour l'ouvrage « Fascia: The Tensional Network of the Human Body ».
        **TÂCHE** : Comparer chaque paire EN/FR et **repérer UNIQUEMENT les vrais problèmes de traduction**.
        **CATÉGORIES** (choisis la plus adaptée) :
        - **contresens** : Le FR dit l'inverse ou autre chose que l'EN.
        - **terminologie** : Terme technique mal traduit (ex: `fascia` → `aponévrose`).
        - **nomenclature** : Nom anatomique incorrect.
        - **registre** : Langage trop familier, anglicisme, ou sur-traduction.
        - **unites** : Unité non convertie (ex: pouces → cm).
        - **arbitrage** : Double forme à trancher (ex: `patella` vs `rotule`).

        **RÈGLES PROJET (À RESPECTER ABSOLUMENT)** :
        1. **fascia = fascia** (JAMAIS "aponévrose").
        2. **stiffness → raideur**.
        3. **strain (fascial) → contrainte**.
        4. **loading → mise en charge / sollicitation**.
        5. **compliance (biomécanique) → compliance**.
        6. **release → relâchement / libération**.
        7. **trigger point → point gâchette**.
        8. **Élever le registre** : "backache" → "lombalgie", "stroke" → "AVC".
        9. **Préserver les modalités** (may/might/could) et les **négations**.
        10. **Unités SI** : 1 pouce = 2,54 cm.

        {glossary_block}

        **FORMAT DE SORTIE** (OBLIGATOIRE) :
        Réponds **UNIQUEMENT** en **JSONL** (1 objet JSON par ligne).
        Chaque ligne doit être un objet JSON valide avec ces champs :
        ```json
        {{
          "cat": "contresens|terminologie|nomenclature|registre|unites|arbitrage",
          "sev": "bloquant|critique|important|moyen|faible|arbitrage",
          "en": "extrait EN court",
          "anchor": "texte FR EXACT à remplacer (inclure les mots voisins si nécessaire)",
          "fr": "correction FR proposée (si applicable)",
          "note": "justification brève"
        }}
        ```
        **RÈGLES POUR L'ANCHOR** :
        - L'anchor doit inclure tous les mots voisins (articles, prépositions) qui doivent aussi changer.
        - Si signalement sans remplacement, mets `"anchor": ""`.
        - Ne pas émettre de ligne pour une paire correcte.

        {pass_note}
        **PAIRES À ANALYSER** :
        ---
        {pairs_str}
        ---
        """

    def parse_jsonl(self, text: str) -> List[Dict]:
        items = []
        for line in text.split('\n'):
            line = line.strip().replace('```json', '').replace('```', '').strip()
            if not line:
                continue
            try:
                item = json.loads(line)
                if all(k in item for k in ['cat', 'sev', 'en', 'note']):
                    # ID globalement unique (compteur d'instance persistant).
                    # On écrase un éventuel 'id' fourni par le modèle pour
                    # garantir l'unicité côté application.
                    item['id'] = f"IA-{self._id_counter:03d}"
                    self._id_counter += 1
                    item.setdefault('anchor', '')
                    item.setdefault('fr', '')
                    item.setdefault('src', 'ia')
                    item.setdefault('status', 'pending')
                    item.setdefault('apply', bool(item.get('anchor')))
                    items.append(item)
            except json.JSONDecodeError:
                continue
        return items

    async def analyze_batch(
        self,
        en_paragraphs: List[str],
        fr_paragraphs: List[str],
        glossary: Dict[str, List[str]] = None,
        pass_number: int = 1
    ) -> List[Dict]:
        """Appel direct à l'API REST de Mistral"""
        if not self.api_key:
            raise ValueError("Aucune clé API Mistral configurée. Ajoutez MISTRAL_API_KEY dans .env")

        prompt = self.build_prompt(en_paragraphs, fr_paragraphs, glossary, pass_number)
        payload = {
            "model": config.MODEL,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": config.TEMPERATURE,
            "max_tokens": config.MAX_TOKENS
        }
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.api_key}"
        }

        try:
            response = requests.post(
                f"{self.base_url}/chat/completions",
                headers=headers,
                json=payload,
                timeout=120  # Timeout de 2 minutes
            )
            response.raise_for_status()
            response_text = response.json()["choices"][0]["message"]["content"]
            return self.parse_jsonl(response_text)
        except requests.exceptions.HTTPError as e:
            # Rend l'erreur explicite au lieu de la masquer (ex: 401 clé invalide,
            # 422 modèle inconnu, 429 quota dépassé).
            status = e.response.status_code if e.response is not None else "?"
            body = e.response.text[:500] if e.response is not None else ""
            hints = {
                401: "Clé API Mistral invalide/expirée (vérifiez MISTRAL_API_KEY, sans préfixe 'xMistral-').",
                403: "Accès refusé (compte sans facturation active ou clé sans droits).",
                422: f"Requête invalide — vérifiez le nom du modèle (MODEL='{config.MODEL}', attendu p.ex. 'mistral-large-latest').",
                429: "Quota / rate limit dépassé, réessayez plus tard.",
            }
            hint = hints.get(status, "")
            raise RuntimeError(
                f"Erreur API Mistral (HTTP {status}). {hint}\nRéponse: {body}"
            ) from e
        except requests.exceptions.RequestException as e:
            # Erreur réseau (timeout, DNS, proxy/pare-feu bloquant api.mistral.ai...).
            raise RuntimeError(f"Erreur réseau vers l'API Mistral : {e}") from e

    async def run_semantic_analysis(
        self,
        en_paragraphs: List[Dict],
        fr_paragraphs: List[Dict],
        glossary: Dict[str, List[str]] = None,
        num_passes: int = 2
    ) -> List[Dict]:
        """Exécute l'analyse sémantique en 1 ou 2 passes"""
        self._id_counter = 1  # repart à 1 à chaque analyse complète
        en_texts = [p['text'] for p in en_paragraphs]
        fr_texts = [p['text'] for p in fr_paragraphs]
        all_items = []
        batch_size = config.BATCH_SIZE

        for pass_number in range(1, num_passes + 1):
            print(f"🧠 Analyse sémantique - Passe {pass_number}/{num_passes}")
            for i in range(0, len(en_texts), batch_size):
                batch_en = en_texts[i:i + batch_size]
                batch_fr = fr_texts[i:i + batch_size]
                if not batch_en or not batch_fr:
                    continue
                items = await self.analyze_batch(batch_en, batch_fr, glossary, pass_number)
                all_items.extend(items)
        return all_items