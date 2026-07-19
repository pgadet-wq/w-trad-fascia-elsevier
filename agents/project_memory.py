import json
import os
from typing import Dict, List
from config import config

class ProjectMemory:
    def __init__(self, memory_path: str = None):
        self.memory_path = memory_path or config.MEMORY_PATH
        self.memory = self._load_memory()

    def _load_memory(self) -> Dict:
        if os.path.exists(self.memory_path):
            with open(self.memory_path, 'r', encoding='utf-8') as f:
                return json.load(f)
        return {"rules": [], "choices": []}

    def _save_memory(self):
        os.makedirs(os.path.dirname(self.memory_path), exist_ok=True)
        with open(self.memory_path, 'w', encoding='utf-8') as f:
            json.dump(self.memory, f, indent=2, ensure_ascii=False)

    def remember_corrections(self, items: List[Dict]) -> Dict:
        added_rules = 0
        added_choices = 0
        updated_rules = 0

        for item in items:
            if item['status'] not in ['validated', 'modified']:
                continue

            if item['cat'] == 'arbitrage':
                en = item.get('en', '').strip()
                chosen = item.get('chosen', '').strip()
                if not en or not chosen:
                    continue
                existing = next((c for c in self.memory['choices'] if c['en'].lower() == en.lower()), None)
                if existing:
                    existing.update({
                        'chosen': chosen,
                        'optA': item.get('optA'),
                        'optB': item.get('optB'),
                        'reco': item.get('reco'),
                        'note': item.get('note')
                    })
                    updated_rules += 1
                else:
                    self.memory['choices'].append({
                        'en': en, 'chosen': chosen,
                        'optA': item.get('optA'),
                        'optB': item.get('optB'),
                        'reco': item.get('reco'),
                        'note': item.get('note')
                    })
                    added_choices += 1

            elif item.get('apply', False) and item.get('anchor'):
                anchor = item['anchor'].strip()
                fr = item['fr'].strip()
                if not anchor or not fr or anchor.lower() == fr.lower():
                    continue
                existing = next((r for r in self.memory['rules'] if r['anchor'].lower() == anchor.lower()), None)
                if existing:
                    existing.update({
                        'fr': fr, 'all': item.get('all', False),
                        'cat': item['cat'], 'en': item.get('en'),
                        'note': item.get('note')
                    })
                    updated_rules += 1
                else:
                    self.memory['rules'].append({
                        'anchor': anchor, 'fr': fr, 'all': item.get('all', False),
                        'cat': item['cat'], 'en': item.get('en'),
                        'note': item.get('note')
                    })
                    added_rules += 1

        self._save_memory()
        return {
            'added_rules': added_rules,
            'added_choices': added_choices,
            'updated_rules': updated_rules
        }

    def apply_memory(self, fr_paragraphs: List[Dict]) -> List[Dict]:
        new_items = []
        fr_text = "\n".join([p['text'] for p in fr_paragraphs])

        for i, rule in enumerate(self.memory['rules']):
            anchor = rule['anchor']
            if anchor not in fr_text:
                continue
            exists = any(
                item.get('anchor', '').lower() == anchor.lower() and item['cat'] == rule['cat']
                for item in new_items
            )
            if exists:
                continue
            new_item = {
                "id": f"MEM-{i+1:03d}", "cat": rule['cat'], "src": "memoire",
                "sev": "important", "en": rule.get('en', "(mémoire projet)"),
                "anchor": anchor, "fr": rule['fr'], "all": rule.get('all', False),
                "note": f"{rule.get('note', '')} · ↩ Report automatique depuis la mémoire projet.",
                "status": "validated", "apply": True, "para": None
            }
            for j, para in enumerate(fr_paragraphs):
                if anchor in para['text']:
                    new_item['para'] = j
                    break
            new_items.append(new_item)

        for i, choice in enumerate(self.memory['choices']):
            en = choice['en']
            exists = any(
                item['cat'] == 'arbitrage' and item.get('en', '').lower() == en.lower()
                for item in new_items
            )
            if exists:
                continue
            new_items.append({
                "id": f"MEMA-{i+1:03d}", "cat": "arbitrage", "src": "memoire",
                "sev": "arbitrage", "en": en,
                "optA": choice.get('optA'), "optB": choice.get('optB'),
                "reco": choice.get('reco', choice['chosen']),
                "note": f"{choice.get('note', '')} · ↩ Décision mémorisée.",
                "status": "validated", "chosen": choice['chosen'], "apply": False
            })
        return new_items

    def clear_memory(self):
        self.memory = {"rules": [], "choices": []}
        self._save_memory()
