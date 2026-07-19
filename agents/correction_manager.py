from typing import List, Dict, Optional

class CorrectionManager:
    @staticmethod
    def validate_item(items: List[Dict], item_id: str, status: str, new_anchor: Optional[str] = None, new_fr: Optional[str] = None) -> List[Dict]:
        updated_items = []
        for item in items:
            if item['id'] == item_id:
                item['status'] = status
                if new_anchor is not None:
                    item['anchor'] = new_anchor
                if new_fr is not None:
                    item['fr'] = new_fr
                if status in ['validated', 'modified'] and item.get('anchor'):
                    item['apply'] = True
            updated_items.append(item)
        return updated_items

    @staticmethod
    def extend_anchor(items: List[Dict], item_id: str, direction: str, fr_paragraphs: List[Dict]) -> List[Dict]:
        updated_items = []
        for item in items:
            if item['id'] != item_id:
                updated_items.append(item)
                continue
            anchor = item.get('anchor', '')
            if not anchor:
                updated_items.append(item)
                continue
            for para in fr_paragraphs:
                if anchor in para['text']:
                    text = para['text']
                    idx = text.find(anchor)
                    if direction == 'before':
                        before_text = text[:idx]
                        words = before_text.split()
                        if words:
                            last_word = words[-1]
                            item['anchor'] = f"{last_word} {anchor}"
                    elif direction == 'after':
                        after_text = text[idx + len(anchor):]
                        words = after_text.split()
                        if words:
                            first_word = words[0]
                            item['anchor'] = f"{anchor} {first_word}"
                    break
            updated_items.append(item)
        return updated_items

    @staticmethod
    def locate_item(item_id: str, items: List[Dict], fr_paragraphs: List[Dict]) -> Dict:
        for item in items:
            if item['id'] == item_id:
                anchor = item.get('anchor', '')
                if not anchor:
                    return {"found": False, "paragraph_index": None, "positions": []}
                positions = []
                for i, para in enumerate(fr_paragraphs):
                    if anchor in para['text']:
                        start = para['text'].find(anchor)
                        end = start + len(anchor)
                        positions.append({"paragraph": i, "start": start, "end": end})
                return {
                    "found": len(positions) > 0,
                    "paragraph_index": positions[0]['paragraph'] if positions else None,
                    "positions": positions
                }
        return {"found": False}

    @staticmethod
    def add_manual_correction(items: List[Dict], fr_paragraphs: List[Dict], selected_text: str, correction: str, note: str = "") -> List[Dict]:
        man_ids = [i['id'] for i in items if i['id'].startswith('MAN-')]
        next_id = max([int(i.split('-')[1]) for i in man_ids] + [0]) + 1
        item_id = f"MAN-{next_id:02d}"
        new_item = {
            "id": item_id, "cat": "manuel", "src": "manuel", "sev": "important",
            "en": "(correction manuelle)", "anchor": selected_text, "fr": correction,
            "note": note or "Correction manuelle.", "status": "pending", "apply": True, "para": None
        }
        for i, para in enumerate(fr_paragraphs):
            if selected_text in para['text']:
                new_item['para'] = i
                break
        return items + [new_item]

    @staticmethod
    def get_items_by_category(items: List[Dict], category: str) -> List[Dict]:
        return [item for item in items if item['cat'] == category]

    @staticmethod
    def get_items_by_status(items: List[Dict], status: str) -> List[Dict]:
        return [item for item in items if item['status'] == status]

    @staticmethod
    def count_items_by_severity(items: List[Dict]) -> Dict[str, int]:
        counts = {s: 0 for s in ["bloquant", "critique", "important", "moyen", "faible", "arbitrage"]}
        for item in items:
            sev = item.get('sev', 'moyen')
            if sev in counts:
                counts[sev] += 1
        return counts
